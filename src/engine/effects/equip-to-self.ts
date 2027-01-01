import type { ResolutionAction } from "../../domain/card.js";
import type { EffectTargetReference } from "./target.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { hostEquipmentLimitReached } from "../../domain/equip.js";
import { locateMonsterObject } from "../../domain/monster-zones.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import type { EventCause } from "../../domain/timeline.js";
import { cardMovedEvent, moveCardObject, xyzCleanupEvents } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function equipMonster(state: PlayingGameState, action: Extract<ResolutionAction, { actionType: "equip_to_self" | "equip_self_to_target" }>,
  playerId: PlayerId, source: CardObjectId | undefined, effectId: number | undefined,
  target: EffectTargetReference | undefined, cause: EventCause, actionPath: readonly [number, number]) {
  const { actionType, source: { targetID: targetId } } = action;
  const selfEquip = actionType === "equip_self_to_target";
  const selected = target && locateMonsterObject(state.players, target.card);
  const activator = source && locateMonsterObject(state.players, source);
  const host = selfEquip ? selected : activator;
  const equipment = selfEquip ? activator : selected;
  const zoneIndex = state.players[playerId].spellTrapZone.indexOf(null);
  if (!effectId || !host || host.monster.position === "face_down_defense" ||
      !activator || activator.playerId !== playerId || !selected || selected.playerId !== target.playerId ||
      !equipment || equipment.monster.position === "face_down_defense" ||
      equipment.monster.token || isSameCardObject(equipment.monster, host.monster) || zoneIndex < 0 ||
      !selfEquip && hostEquipmentLimitReached(state.equipRelations, host.monster, effectId, action.allowMultiple)) {
    return createOperationResult(state, [createEventGroup([{ type: "effect_not_applied", cause, actionType,
      targetId, reason: !activator ? "source_missing" : !selected ? "target_missing" : zoneIndex < 0 ? "no_available_zone" : "no_eligible_cards" }])]);
  }

  const moved = moveCardObject(state.players,
    { playerId: equipment.playerId, zoneIndex: equipment.zoneIndex, zone: "monster_zone", objectId: cardObjectIdOf(equipment.monster) },
    { playerId, zone: "spell_trap_zone", zoneIndex, presentation: "face_up" });
  const relation = { source: moved.movement.toObject.objectId, monster: cardObjectIdOf(host.monster),
    ...(selfEquip ? { sourceEffectId: effectId } : { hostEffectId: effectId }) };
  return createOperationResult({ ...state, players: moved.players, equipRelations: [...state.equipRelations ?? [], relation] }, [
    createEventGroup([
      cardMovedEvent({ movement: moved.movement, cause, method: "move", movementCause: "effect_resolution" }),
      ...xyzCleanupEvents(moved.cleanups),
      { type: "equip_changed", cause, outcome: "equipped", ...relation, ...(!selfEquip && { hostActionPath: actionPath }) },
    ]),
  ]);
}
