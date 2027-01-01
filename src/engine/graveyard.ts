import type { CardDefinition } from "../domain/card.js";
import type { RuleContext } from "./rules/context.js";
import type { CardZone } from "../domain/card-filter.js";
import type { ChainReference } from "../domain/chain.js";
import { cardObjectIdOf } from "../domain/card-object.js";
import type { CardInstance, PlayerId, Players } from "../domain/state.js";
import type { EventCause, OperationResult } from "../domain/timeline.js";
import {
  cardMovedEvent,
  moveCardObjects, xyzCleanupEvents,
  type CardObjectDestination,
  type CardMovementCause,
  type CardMovementMethod,
} from "./card-movement.js";
import { isPendulumMonster } from "./pendulum-zone.js";
import { createEventGroup, createOperationResult } from "./timeline.js";

export function redirectsFaceUpSelfToDeckTop(definition: CardDefinition | undefined): boolean {
  return definition?.cardType === "monster" && !!definition.effects?.some(effect =>
    "effectType" in effect && effect.effectType === "unclassified" &&
    effect.ruleAction.type === "redirect_face_up_self_to_deck_top");
}

/** Only called for a remaining graveyard destination. This rule belongs to the
 * face-up card itself, even while equipped or its monster effects are negated. */
export function graveyardDestination(players: Players, card: CardInstance, zone: CardZone,
  context?: Pick<RuleContext, "cardsById">): CardObjectDestination {
  const playerId = card.ownerId;
  const faceUp = zone === "monster_zone"
    ? "position" in card && card.position !== "face_down_defense"
    : (zone === "spell_trap_zone" || zone === "field_zone") &&
      (!("presentation" in card) || card.presentation !== "face_down");
  if (faceUp && redirectsFaceUpSelfToDeckTop(context?.cardsById.get(card.definitionId)))
    return { playerId, zone: "deck", zoneIndex: 0 };
  return { playerId, zone: "graveyard", zoneIndex: players[playerId].graveyard.length };
}

export function pendulumFieldDestination(players: Players, card: CardInstance, zone: CardZone,
  context?: Pick<RuleContext, "cardsById">): CardObjectDestination | undefined {
  const scale = zone === "spell_trap_zone" && "pendulumZone" in card && card.pendulumZone === "resolved";
  if ((zone === "monster_zone" || scale) && isPendulumMonster(context?.cardsById.get(card.definitionId)))
    return { playerId: card.ownerId, zone: "extra_deck",
      zoneIndex: (players[card.ownerId].extraDeck ?? []).length, presentation: "face_up" };
}

export interface CardSentToGraveyard {
  readonly card: CardInstance;
  readonly graveIdentityNegated?: true;
  readonly banishMaterial?: boolean;
  readonly banishDiscard?: boolean;
  readonly banishDestroyed?: boolean;
  readonly redirectDestroyed?: "deck" | "extra_deck";
  readonly previousControllerId: PlayerId;
  readonly previousZone: "hand" | "extra_deck" | "monster_zone" | "spell_trap_zone" | "field_zone";
  readonly previousZoneIndex: number;
}

/**
 * Routes cards to their owners and applies simultaneous-send ordering per owner:
 * cards on the owner's field first, then cards on the opponent's field. Within
 * each side, monster-zone cards precede spell/trap-zone cards, and cards in the
 * same zone type are ordered by their previous zone index.
 */
export function routeCardsToOwnersGraveyards(
  players: Players,
  entries: readonly CardSentToGraveyard[],
  cause: EventCause,
  semantics: {
    readonly method: CardMovementMethod;
    readonly cause: CardMovementCause;
    readonly negatedCardActivation?: ChainReference;
  },
  context?: Pick<RuleContext, "cardsById">,
): OperationResult<Players> {
  const sortedEntriesForOwner = (ownerId: PlayerId): readonly CardSentToGraveyard[] =>
    [...entries]
      .filter(({ card }) => card.ownerId === ownerId)
      .sort((left, right) => {
        const leftControllerOrder = left.previousControllerId === ownerId ? 0 : 1;
        const rightControllerOrder = right.previousControllerId === ownerId ? 0 : 1;
        return leftControllerOrder - rightControllerOrder ||
          zoneOrder(left.previousZone) - zoneOrder(right.previousZone) ||
          left.previousZoneIndex - right.previousZoneIndex;
      });
  const owner0Entries = sortedEntriesForOwner(0);
  const owner1Entries = sortedEntriesForOwner(1);
  const sortedEntries = [...owner0Entries, ...owner1Entries];

  const { players: value, movements, cleanups } = moveCardObjects(players, sortedEntries.map(entry => ({
    source: { objectId: cardObjectIdOf(entry.card), playerId: entry.previousControllerId,
      zone: entry.previousZone, zoneIndex: entry.previousZoneIndex },
    ...(entry.redirectDestroyed && { resetProperSummonState: true as const }),
    destination: current => {
      const playerId = entry.card.ownerId;
      const onLeave = "banishOnLeave" in entry.card && entry.card.banishOnLeave;
      const tribute = semantics.method === "tribute" && semantics.cause === "summon_procedure";
      const banishPayment = semantics.cause === "summon_procedure" &&
        ((semantics.method === "discard" && entry.banishDiscard) || (semantics.method === "move" && entry.banishMaterial));
      if (banishPayment || (tribute && onLeave) || (semantics.method === "destroy" && (entry.banishDestroyed || onLeave)))
        return { playerId, zone: "banished", zoneIndex: current[playerId].banishedCards.length,
          presentation: "face_up", banishReason: tribute || banishPayment ? "summon_procedure"
            : semantics.cause === "battle" ? "battle" : "effect_resolution" };
      if (entry.redirectDestroyed === "deck") return { playerId, zone: "deck", zoneIndex: current[playerId].deck.length };
      if (entry.redirectDestroyed === "extra_deck") return { playerId, zone: "extra_deck",
        zoneIndex: (current[playerId].extraDeck ?? []).length, presentation: "face_down" };
      if ((semantics.method === "destroy" && semantics.cause === "effect_resolution") ||
          ("inputType" in cause && cause.inputType === "link_summon")) {
        const redirected = pendulumFieldDestination(current, entry.card, entry.previousZone, context);
        if (redirected) return redirected;
      }
      const destination = graveyardDestination(current, entry.card, entry.previousZone, context);
      return destination.zone === "graveyard" && entry.graveIdentityNegated
        ? { ...destination, graveIdentityNegated: true as const } : destination;
    },
  })));
  if (sortedEntries.length === 0) return createOperationResult(value);
  return createOperationResult(value, [createEventGroup([...movements.map((movement) => cardMovedEvent({
    ...((movement.toObject.zone === "deck" || movement.toObject.zone === "extra_deck") && { disclosure: { type: "public" as const } }),
    movement, cause, method: semantics.method, movementCause: semantics.cause,
    ...(semantics.negatedCardActivation === undefined ? {} : { negatedCardActivation: semantics.negatedCardActivation }),
  })), ...xyzCleanupEvents(cleanups)])]);
}

function zoneOrder(
  zone: CardSentToGraveyard["previousZone"],
): number {
  if (zone === "monster_zone") return 0;
  if (zone === "spell_trap_zone") return 1;
  if (zone === "field_zone") return 2;
  return zone === "hand" ? 3 : 4;
}
