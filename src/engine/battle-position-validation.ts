import { isPendingFlip } from "./rules/summon-eligibility.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { GameState } from "../domain/state.js";
import { flattenTimeline, type TimingPoint } from "../domain/timeline.js";

/** Reconcile retained field objects with position facts in this atomic transaction. */
export function assertBattlePositionDelta(before: GameState, points: readonly TimingPoint[], after: GameState): void {
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  const remaining = ([0, 1] as const).flatMap(p => monsterSlots(after.players[p]));
  for (const id of [0, 1] as const) for (const [zoneIndex, card] of monsterSlots(before.players[id]).entries()) {
    if (!card) continue;
    // A Flip Summon reveals immediately, but commits its manual event only on success.
    let pending = before.status === "playing" && isPendingFlip(before, card);
    const revealing = !pending && after.status === "playing" && isPendingFlip(after, card) &&
      after.activePlayerId === id && after.pendingSummon?.method === "flip" && after.pendingSummon.zoneIndex === zoneIndex;
    let position = revealing && card.position === "face_down_defense" ? "attack" : card.position;
    for (const event of events) {
      if (event.type !== "battle_position_changed" || !isSameCardObject(event.card, card)) continue;
      if (pending && position === "attack" && event.reason === "manual" && event.to === "attack") {
        position = "face_down_defense";
        pending = false;
      }
      if (event.playerId !== id || event.zoneIndex !== zoneIndex || event.from !== position || event.from === event.to)
        throw new Error("Position fact differs from its current object");
      position = event.to;
    }
    const retained = remaining.find(c => c !== null && isSameCardObject(c, card));
    if (retained && retained.position !== position) throw new Error("Position state and transaction facts disagree");
  }
}
