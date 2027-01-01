import { validLifePointPayment } from "../domain/life-point-payment.js";
import { matchesLifePointResult, type GameState, type PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type DomainEvent, type TimingPoint } from "../domain/timeline.js";

/** Match the declaration to its intended player. LP deltas always use the actual recipient. */
export function declaredLifePointRecipient(event: Extract<DomainEvent, { type: "damage_inflicted" | "life_points_recovered" }>) {
  return event.type === "damage_inflicted" && event.redirectedBy ? event.redirectedBy.playerId : event.playerId;
}

export function assertLifePointDelta(before: PlayingGameState, points: readonly TimingPoint[], after: GameState): void {
  assertLifePointFinish(points, after);
  const lp = { 0: before.players[0].lifePoints, 1: before.players[1].lifePoints };
  for (const event of flattenTimeline({ schemaVersion: 4, timingPoints: points })) {
    if (event.type !== "life_points_paid" && event.type !== "damage_inflicted" && event.type !== "life_points_recovered") continue;
    if (event.previousLifePoints !== lp[event.playerId] ||
        event.type === "damage_inflicted" && event.newLifePoints !== Math.max(0, event.previousLifePoints - event.amount) ||
        event.type === "life_points_paid" && !validLifePointPayment(event))
      throw new Error("Life Point fact differs from its ordered payment state");
    lp[event.playerId] = event.newLifePoints;
  }
  if (lp[0] !== after.players[0].lifePoints || lp[1] !== after.players[1].lifePoints)
    throw new Error("Life Point state differs from its responsibility facts");
}

/** Only players still at zero after the whole event group interrupt resolution. */
export function trackZeroLifePoints(zero: Set<number>, event: DomainEvent): void {
  if (event.type === "damage_inflicted" && event.newLifePoints === 0) zero.add(event.playerId);
  if (event.type === "life_points_recovered" && event.newLifePoints > 0) zero.delete(event.playerId);
}

/** A lethal group may contain several hits. Later groups may close the link, but cannot deal damage. */
export function assertLifePointFinish(points: readonly TimingPoint[], state?: GameState): void {
  let finished = false;
  let lethal = false;
  for (const point of points) for (const group of point.eventGroups) {
    const zero = new Set<number>();
    for (const event of group.events) {
      if (event.type === "damage_inflicted" && (finished || lethal)) throw new Error("Damage after terminal group");
      trackZeroLifePoints(zero, event);
      if (event.type !== "game_finished") continue;
      if (finished) throw new Error("Duplicate game finish");
      finished = true;
      if (state && (state.status !== "finished" ||
          !matchesLifePointResult(state.players, event) || !matchesLifePointResult(state.players, state.result)))
        throw new Error("Game finish differs from zero Life Points");
    }
    lethal ||= zero.size > 0;
  }
  if (lethal && !finished) throw new Error("Lethal damage requires a game finish");
}
