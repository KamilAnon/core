import type { ChainReference } from "../../domain/chain.js";
import { gainAfterActivation, liveMonsterStatInputs } from "../../domain/monster-stat.js";
import { bindStatEquipment } from "../equip.js";
import { commitTimingPointDrafts } from "../timeline.js";
import { monsterSlots, withMonsterAt } from "../../domain/monster-zones.js";
import { getOpponentPlayerId, type PlayingGameState, type PlayerId } from "../../domain/state.js";
import { statZoneDependencies } from "../../domain/stat-zone-count.js";
import type { DomainEventDraft, EventGroupDraft, GameTimeline } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";
import { replacePlayer } from "../rules/shared.js";

/** A new arrival or a new face-up interval cannot inherit an earlier activation. */
export function changedSinceActivation(instanceId: string, ref: ChainReference, timeline: GameTimeline | undefined,
  end: number, segments: readonly (readonly EventGroupDraft[])[] = []) {
  const changed = (e: DomainEventDraft) =>
    (e.type === "card_moved" || e.type === "battle_position_changed" && (e.from === "face_down_defense" || e.to === "face_down_defense")) &&
    e.card.instanceId === instanceId;
  return segments.some(groups => groups.some(g => g.events.some(changed))) ||
    timeline?.timingPoints.some(p => p.timingPointId >= ref.activationEvent.timingPointId && p.timingPointId <= end &&
      p.eventGroups.some(g => g.events.some(changed)));
}

export function applyOpponentGains(context: RuleContext, state: PlayingGameState, activation: ChainReference,
  actor: PlayerId, timeline: GameTimeline | undefined, segments: readonly (readonly EventGroupDraft[])[],
  equipGroups: readonly EventGroupDraft[]) {
  if (!statZoneDependencies(context.cardsById).activation) return { state };
  const playerId = getOpponentPlayerId(actor);
  const priorSegments = segments.slice(0, -1).filter(groups => groups.length > 0);
  const point = (timeline?.timingPoints.at(-1)?.timingPointId ?? -1) + 1 + priorSegments.length;
  // Equipment on this same link already affects the threshold. Only preview the binding here.
  const view = timeline && equipGroups.length ? bindStatEquipment(context.cardsById, state,
    commitTimingPointDrafts(timeline, [
      ...priorSegments.map(eventGroups => ({ closedBy: "effect_resolution_segment_completed" as const, eventGroups })),
      { closedBy: "effect_resolution_completed", eventGroups: equipGroups },
    ])) : state;
  let players = state.players;
  const gains = [];
  const originals = monsterSlots(state.players[playerId]);
  for (const [zoneIndex, monster] of monsterSlots(view.players[playerId]).entries()) {
    if (!monster || monster.position === "face_down_defense") continue;
    const definition = context.cardsById.get(monster.definitionId);
    if (definition?.cardType !== "monster" || !definition.statPerOpponentActivation ||
        changedSinceActivation(monster.instanceId, activation, timeline, Infinity, segments)) continue;
    const gain = gainAfterActivation(definition, activation, point, monster.statModifiers ?? [],
      liveMonsterStatInputs(context.cardsById, monster, view.players, playerId, state.battleContinuation));
    if (!gain) continue;
    gains.push({ playerId, zoneIndex, ...gain.change });
    players = replacePlayer(players, withMonsterAt(players[playerId], zoneIndex, { ...originals[zoneIndex]!, statModifiers: gain.modifiers }));
  }
  return gains.length ? { state: { ...state, players }, gains } : { state };
}
