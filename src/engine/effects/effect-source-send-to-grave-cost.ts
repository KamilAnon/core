import { allowsSpellTrapSourceSend, allowsSourceSendCost, monsterEffectAllowsActivationLocation, type MonsterEffectLocation } from "../../domain/monster-effect-location.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { CardInstance, PlayingGameState, PlayerId } from "../../domain/state.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject, xyzCleanupEvents } from "../card-movement.js";
import { graveyardDestination } from "../graveyard.js";
import type { RuleContext } from "../rules/context.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

function sourceSendLocation(state: PlayingGameState, playerId: PlayerId, source: CardInstance, effect: MonsterEffectLocation) {
  const player = state.players[playerId];
  if (allowsSpellTrapSourceSend(effect)) {
    const zoneIndex = player.spellTrapZone.findIndex(card => card && isSameCardObject(card, source));
    const card = player.spellTrapZone[zoneIndex];
    return card && !card.banishOnLeave && card.presentation === "face_up" ? { zone: "spell_trap_zone" as const, zoneIndex, card } : undefined;
  }
  if (!allowsSourceSendCost(effect)) return;
  const slots = monsterSlots(player);
  const fieldIndex = slots.findIndex(card => card && isSameCardObject(card, source));
  if (fieldIndex >= 0 && monsterEffectAllowsActivationLocation(effect, "monster_zone")) return { zone: "monster_zone" as const, zoneIndex: fieldIndex, card: slots[fieldIndex]! };
  if (!monsterEffectAllowsActivationLocation(effect, "hand") || source.ownerId !== playerId) return;
  const index = player.hand.findIndex(card => isSameCardObject(card, source));
  if (index >= 0) return { zone: "hand" as const, zoneIndex: index, card: player.hand[index]! };
}

/** Preview and submission use the same operation on their respective cost states. */
export function tryPayEffectSourceSendToGraveCost(context: RuleContext, state: PlayingGameState, playerId: PlayerId,
  source: CardInstance, effect: MonsterEffectLocation, cause: EventCause) {
  const location = sourceSendLocation(state, playerId, source, effect);
  if (!location || location.zone === "monster_zone" && (location.card.banishOnLeave || location.card.token)) return;
  const { card, zone, zoneIndex } = location;
  const destination = graveyardDestination(state.players, card, zone, context);
  if (destination.zone !== "graveyard") return;
  const movement = moveCardObject(state.players,
    { objectId: cardObjectIdOf(card), playerId, zone, zoneIndex }, destination);
  return createOperationResult({ ...state, players: movement.players }, [createEventGroup([cardMovedEvent({
    movement: movement.movement, cause, method: "move", movementCause: "effect_cost", disclosure: { type: "public" },
  }), ...xyzCleanupEvents(movement.cleanups)])]);
}
