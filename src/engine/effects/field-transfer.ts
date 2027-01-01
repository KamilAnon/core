import { entryProhibited } from "../rules/continuous-influence.js";
import { counterCount, placementAmount, qualifiesForCounter } from "../../domain/card-counters.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { deckAccess } from "../../domain/deck-access.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import type { RuleContext } from "../rules/context.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import type { EffectCardSelectionReference } from "./card-selection.js";

export function acceptsFieldTransfer(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  selected: EffectCardSelectionReference, kind: string) {
  const definition = context.cardsById.get(selected.card.definitionId);
  return !entryProhibited(context, state, selected.card.definitionId) && selected.playerId === playerId && selected.zone === "deck" &&
    definition?.cardType === "spell" && definition.spellType === "field" &&
    qualifiesForCounter(definition, "field_zone", kind);
}

export function replaceFieldAndTransfer(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  source: CardObjectId, selected: EffectCardSelectionReference, kind: string, cause: EventCause) {
  const player = state.players[playerId], old = player.fieldZone;
  if (!old || old.presentation !== "face_up" || !isSameCardObject(old, source) ||
      !acceptsFieldTransfer(context, state, playerId, selected, kind)) return;
  const zoneIndex = player.deck.findIndex(card => isSameCardObject(card, selected.card));
  if (zoneIndex < 0) return;

  const outgoing = moveCardObject(state.players,
    { objectId: cardObjectIdOf(old), playerId, zone: "field_zone", zoneIndex: 0 },
    { playerId: old.ownerId, zone: "graveyard", zoneIndex: state.players[old.ownerId].graveyard.length });
  const incoming = moveCardObject(outgoing.players,
    { objectId: cardObjectIdOf(selected.card), playerId, zone: "deck", zoneIndex },
    { playerId, zone: "field_zone", zoneIndex: 0, presentation: "face_up" });

  // Direct placement establishes the field without activating the card or applying its activation counters.
  const next = incoming.players[playerId];
  const amount = placementAmount(context.cardsById.get(selected.card.definitionId)?.counterLimits,
    kind, 0, counterCount(old, kind));
  const counters = amount ? { [kind]: amount } : undefined;
  const fieldZone = { ...next.fieldZone!, continuousCardActivation: "resolved" as const, ...(counters && { counters }) };
  const players = { ...incoming.players, [playerId]: { ...next, fieldZone } };
  return createOperationResult({ ...state, players }, [createEventGroup([
    cardMovedEvent({ movement: outgoing.movement, cause, method: "move", movementCause: "rule" }),
    { ...cardMovedEvent({ movement: incoming.movement, cause, method: "move", movementCause: "effect_resolution",
      disclosure: { type: "public" } }), ...(counters && { transferredCounters: counters }) },
  ])], deckAccess("randomized", [playerId]));
}
