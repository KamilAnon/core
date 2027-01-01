import { isSameCardObject, type CardObjectId } from "../domain/card-object.js";
import { faceUpEquipSource } from "../domain/equip.js";
import type { PlayingGameState } from "../domain/state.js";
import type { DamageCombatants } from "../domain/battle-combatants.js";
import type { GameTimeline } from "../domain/timeline.js";

export function ownCombatant(pair: DamageCombatants, playerId: 0 | 1) {
  return pair.attacker.controllerId === playerId ? pair.attacker :
    pair.target.type === "monster" ? pair.target : undefined;
}

// Use the opening object even if a later link removed or replaced it.
function battleOpeningAt(timeline: GameTimeline, timingPointId: number) {
  for (let i = timeline.timingPoints.length - 1; i >= 0; i--) {
    const point = timeline.timingPoints[i]!;
    if (point.timingPointId >= timingPointId) continue;
    const opening = point.eventGroups.flatMap(g => g.events).find(e => e.type === "damage_timing_started");
    if (!opening) continue;
    return opening;
  }
  throw Error("Missing battle opening at activation");
}

export function battleParticipantAt(timeline: GameTimeline, timingPointId: number, playerId: 0 | 1) {
  const opening = battleOpeningAt(timeline, timingPointId);
  const participant = opening.combatants && ownCombatant(opening.combatants, playerId);
  if (participant && (opening.timing === "start" || opening.timing === "before_calculation")) return participant;
  throw Error("Missing controller's battle participant at activation");
}

export function battlePairAt(timeline: GameTimeline, timingPointId: number) {
  const { combatants, timing } = battleOpeningAt(timeline, timingPointId);
  if (!["start", "before_calculation", "calculation"].includes(timing) || combatants?.target.type !== "monster")
    throw Error("Missing battle pair");
  return [combatants.attacker, combatants.target].map(({ card, controllerId, zoneIndex }) =>
    ({ card, zone: "monster_zone" as const, playerId: controllerId, zoneIndex }));
}

// Bind the effect and equipped definition at the event, even if a later chain removes the card.
export function freezeHostEquipment(state: PlayingGameState, host: CardObjectId) {
  const hostEquipment = state.equipRelations?.flatMap(relation => {
    if (relation.hostEffectId === undefined || !isSameCardObject(relation.monster, host)) return [];
    const source = faceUpEquipSource(state.players, relation.source);
    return source ? [{ effectId: relation.hostEffectId, definitionId: source.definitionId }] : [];
  });
  return hostEquipment?.length ? { hostEquipment } : {};
}
