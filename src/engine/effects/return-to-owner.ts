import { blocksDeclaredImmunity, blocksSpellTrapResolution } from "./spell-trap-immunity.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { deckAccess } from "../../domain/deck-access.js";
import { instantiateCardFilter, type CardFilterTemplate } from "../../domain/card-filter.js";
import { filterCards } from "../card-filter.js";
import type { Players, PlayingGameState, PlayerId } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { cardMovedEvent, locateCardObject, moveCardObjects, xyzCleanupEvents, type LocatedCardObject } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import type { RuleContext } from "../rules/context.js";
import { banishedInsteadOfReturning, locateReturningSource, returnsToExtraDeck } from "./source-return-planning.js";
import { meetsRequiredTargetPosition, type EffectTargetReference } from "./target.js";

type DeckPlacement = "top" | "bottom";

export function returnTargetToOwner(
  context: RuleContext, players: Players, binding: EffectTargetReference | readonly EffectTargetReference[],
  targetId: number, cause: EventCause,
  actionType: "return_to_owner_hand" | "return_to_owner_deck", placement?: DeckPlacement,
  controller: "original_controller" | "any_controller" = "any_controller",
  options: { requireAll?: boolean | undefined; requiredTargetPosition?: "face_up" | undefined;
    requiredControllerId?: PlayerId | undefined } = {},
): OperationResult<Players> {
  const targets = "card" in binding ? [binding] : binding;
  const present = targets.flatMap(target => {
    const located = target.zone !== "monster_zone" || controller === "original_controller"
      ? locateCardObject(players, {
        objectId: cardObjectIdOf(target.card), playerId: target.playerId, zone: target.zone, zoneIndex: target.zoneIndex,
      })
      : locateReturningSource(players, target, "current_monster_zone");
    if (!located) return [];
    if (!context.cardsById.has(located.card.definitionId)) throw new Error("Unknown return target definition");
    return [located];
  });
  const blocksReturn = actionType === "return_to_owner_hand" ? blocksSpellTrapResolution : blocksDeclaredImmunity;
  const sources = present.filter(({ card, playerId }) =>
    (options.requiredControllerId === undefined || playerId === options.requiredControllerId) &&
    !blocksReturn(context, card, cause) && meetsRequiredTargetPosition(card, options.requiredTargetPosition));
  if (!sources.length || (options.requireAll && sources.length !== targets.length)) return createOperationResult(players, [createEventGroup([{
    type: "effect_not_applied", cause, actionType, targetId,
    reason: present.length && !sources.length ? "no_eligible_cards" : targets.length === 1 ? "target_missing" : "targets_missing",
  }])]);
  return returnBatch(players, sources, cause, actionType === "return_to_owner_hand" ? "hand" : "deck", context, placement);
}

export function matchingReturnCandidates(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId, filter: CardFilterTemplate, source?: CardObjectId,
) {
  const matches = filterCards(context, state, instantiateCardFilter(filter, playerId), "target");
  return matches.filter(({ card, playerId, zone, zoneIndex }) => {
    if (zone !== "spell_trap_zone" && zone !== "field_zone") return true;
    if (source && isSameCardObject(card, source)) return false;
    // Chain-end cleanup still owns resolved higher links, but not established permanents.
    if (!state.chainLifecycle || state.chainLifecycle.status === "idle") return true;
    return !state.chainLifecycle.chains.some(chain => {
      const link = chain.continuation;
      if (link.effectType !== "spell" && link.effectType !== "trap") return false;
      return (link.completionStrategy === "send_non_continuous_spell_trap_to_grave" ||
          (chain.activationNegation !== undefined && link.activationKind === "card_activation")) &&
        link.activatingPlayerId === playerId && link.sourceZone === zone && link.sourceZoneIndex === zoneIndex &&
        isSameCardObject(card, link.sourceCard);
    });
  });
}

export function returnMatchingCardsToHand(
  context: RuleContext, state: PlayingGameState, playerId: PlayerId, filter: CardFilterTemplate, cause: EventCause,
  source?: CardObjectId,
): OperationResult<Players> {
  // Capture the field once. Resolve each destination independently.
  const matches = matchingReturnCandidates(context, state, playerId, filter, source).filter(({ card }) => !blocksDeclaredImmunity(context, card, cause));
  if (!matches.length) return createOperationResult(state.players, [createEventGroup([{
    type: "effect_not_applied", cause, actionType: "return_to_owner_hand", reason: "no_eligible_cards",
  }])]);
  return returnBatch(state.players, matches.map(({ card, playerId, zone, zoneIndex }) =>
    ({ card, playerId, zone, zoneIndex, objectId: cardObjectIdOf(card) })), cause, "hand", context);
}

export function returnLocatedCard(
  players: Players, located: LocatedCardObject, cause: EventCause, destination: "hand" | "deck",
  context?: Pick<RuleContext, "cardsById">, placement?: DeckPlacement,
): OperationResult<Players> {
  return returnBatch(players, [located], cause, destination, context, placement);
}

export function returnSelectedToDeck(
  context: RuleContext, players: Players, selected: readonly Pick<LocatedCardObject, "playerId" | "zone" | "zoneIndex" | "card">[],
  cause: EventCause, placement?: DeckPlacement,
): OperationResult<Players> {
  const sources = selected.flatMap(({ card, playerId, zone, zoneIndex }) => {
    const live = locateCardObject(players, { objectId: cardObjectIdOf(card), playerId, zone, zoneIndex });
    return live && !blocksDeclaredImmunity(context, live.card, cause) ? [live] : [];
  });
  return sources.length ? returnBatch(players, sources, cause, "deck", context, placement)
    : createOperationResult(players, []);
}

function returnBatch(players: Players, sources: readonly LocatedCardObject[], cause: EventCause, destination: "hand" | "deck",
  context?: Pick<RuleContext, "cardsById">, placement?: DeckPlacement): OperationResult<Players> {
  const batch = moveCardObjects(players, sources.map(source => {
    const playerId = source.card.ownerId;
    if (banishedInsteadOfReturning(source)) return { source, destination: current => ({
      playerId, zone: "banished", zoneIndex: current[playerId].banishedCards.length,
      presentation: "face_up", banishReason: "effect_resolution",
    }) };
    const extra = returnsToExtraDeck(context?.cardsById.get(source.card.definitionId));
    return { source, destination: current => extra
      ? { playerId, zone: "extra_deck", zoneIndex: (current[playerId].extraDeck ?? []).length, presentation: "face_down" }
      : { playerId, zone: destination, zoneIndex: placement === "top" ? 0 : current[playerId][destination].length },
      ...((extra || destination === "deck") && { resetProperSummonState: true as const }) };
  }));
  const moves = batch.movements.map(movement => {
    const located = movement.fromObject;
    const hidden = ("position" in located.card && located.card.position === "face_down_defense") ||
      ((located.zone === "spell_trap_zone" || located.zone === "field_zone") &&
        "presentation" in located.card && located.card.presentation === "face_down");
    return cardMovedEvent({ movement, cause, method: "move", movementCause: "effect_resolution",
      ...(hidden ? { fromPresentation: "face_down" } : { disclosure: { type: "public" } }) });
  });
  const decks = moves.flatMap(m => m.toObject.zone === "deck" ? [m.toObject.playerId] : []);
  return createOperationResult(batch.players, [createEventGroup([...moves, ...xyzCleanupEvents(batch.cleanups)])],
    destination === "deck" ? deckAccess(placement === undefined ? "randomized" : "ordered", decks) : undefined);
}
