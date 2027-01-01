import type { GameState, PlayerId, Players } from "../../domain/state.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { deckAccess } from "../../domain/deck-access.js";
import type {
  CardEventDisclosure,
  EventCause,
  OperationResult,
} from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardMovedEvent, locateCardObject, moveCardObject, type CardMovementFact } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import { locateMonsterObject } from "../../domain/monster-zones.js";
import { blocksOtherSpellTrap } from "./spell-trap-immunity.js";
import { activeContinuousEffects, hasContinuousInfluence } from "../rules/continuous-influence.js";
import type { RuleContext } from "../rules/context.js";
import { returnsToExtraDeck } from "./source-return-planning.js";
import type { EffectCardSelectionReference } from "./card-selection.js";

/** Applies only to add_to_hand, never to draws or other deck selections. */
export function eligibleHandSelections(context: Pick<RuleContext, "cardsById">, state: GameState,
  cards: readonly EffectCardSelectionReference[], resolvingSource?: CardObjectId) {
  cards = cards.filter(card => card.zone !== "banished" || card.banishedPresentation === "face_up");
  if (state.status !== "playing") return cards;
  // A higher link can protect the activating monster after activation, before the choice.
  if (resolvingSource && cards.some(card => card.zone === "graveyard")) {
    const live = locateMonsterObject(state.players, resolvingSource)?.monster;
    for (const id of [0, 1] as const) {
      for (const { effect, source } of activeContinuousEffects(context, state, id)) {
        if (effect.influence.type !== "restrict_graveyard_to_hand") continue;
        if (live && (live.otherEffectImmunity && !isSameCardObject(live, source) ||
            blocksOtherSpellTrap(context, live.spellTrapImmunity, source))) continue;
        cards = cards.filter(card => card.zone !== "graveyard");
      }
    }
  }
  if (!cards.some(card => card.zone === "deck")) return cards;
  for (const playerId of [0, 1] as const) {
    if (hasContinuousInfluence(context, state, playerId, op => op.type === "prohibit_non_draw_deck_to_hand"))
      return cards.filter(card => card.zone !== "deck");
  }
  return cards;
}

/** Shared by linked previews and resolution. A selected Xyz returns to its owner's Extra Deck. */
export function moveHandSelection(context: Pick<RuleContext, "cardsById">, players: Players,
  receivingPlayerId: PlayerId, selected: EffectCardSelectionReference) {
  const { card, playerId, zone, zoneIndex } = selected;
  const extra = (zone === "graveyard" || zone === "banished") &&
    returnsToExtraDeck(context.cardsById.get(card.definitionId), zone === "banished" ? "return" : "add_to_hand");
  return moveCardObject(players, { objectId: cardObjectIdOf(card), playerId, zone, zoneIndex }, extra
    ? { playerId: card.ownerId, zone: "extra_deck", zoneIndex: players[card.ownerId].extraDeck?.length ?? 0,
        presentation: "face_down" }
    : { playerId: receivingPlayerId, zone: "hand", zoneIndex: players[receivingPlayerId].hand.length },
    extra ? { resetProperSummonState: true } : undefined);
}

export function addSelectedCardsToHand(
  context: Pick<RuleContext, "cardsById">,
  players: Players,
  receivingPlayerId: PlayerId,
  selectedCards: readonly EffectCardSelectionReference[],
  cause: EventCause,
  disclosure: CardEventDisclosure,
  deckMode: "randomized" | "ordered" = "randomized",
): OperationResult<Players> {
  const selectedIds = new Set<string>();
  for (const selected of selectedCards) {
    if (selected.zone !== "deck" && selected.zone !== "graveyard" && selected.zone !== "banished") {
      throw new GameRuleError(
        "SELECTED_CARD_NOT_IN_EXPECTED_LOCATION",
        `Selected card is not in a deck, graveyard or banishment: ${selected.card.instanceId}`,
      );
    }
    const current = locateCardObject(players, {
      objectId: cardObjectIdOf(selected.card), playerId: selected.playerId,
      zone: selected.zone, zoneIndex: selected.zoneIndex,
    });
    if (current === undefined || (current.zone === "banished" && current.banishedPresentation !== "face_up") ||
        !isSameCardObject(current.card, cardObjectIdOf(selected.card)) ||
        selectedIds.has(current.card.instanceId)) {
      throw new GameRuleError(
        "SELECTED_CARD_NOT_IN_EXPECTED_LOCATION",
        `Selected card is no longer at its expected source object: ${selected.card.instanceId}`,
      );
    }
    selectedIds.add(current.card.instanceId);
  }

  let value = players;
  const movements: CardMovementFact[] = [];
  for (const selected of selectedCards) {
    const result = moveHandSelection(context, value, receivingPlayerId, selected);
    value = result.players;
    movements.push(result.movement);
  }

  return createOperationResult(value, movements.length === 0 ? [] : [createEventGroup(movements.map((movement) => cardMovedEvent({
    movement, cause, method: "move", movementCause: "effect_resolution", disclosure,
  })))], deckAccess(deckMode, selectedCards.filter(selected => selected.zone === "deck").map((selected) => selected.playerId)));
}
