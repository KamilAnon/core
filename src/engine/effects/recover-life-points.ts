import type { PlayerId, Players } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function recoverLifePoints(players: Players, playerId: PlayerId, amount: number): Players {
  return { ...players, [playerId]: { ...players[playerId], lifePoints: players[playerId].lifePoints + amount } };
}

export function recoverLifePointsWithEvent(players: Players, playerId: PlayerId, amount: number,
  cause: EventCause): OperationResult<Players> {
  const previousLifePoints = players[playerId].lifePoints;
  const value = recoverLifePoints(players, playerId, amount);
  return createOperationResult(value, [createEventGroup([{ type: "life_points_recovered", cause,
    playerId, amount, previousLifePoints, newLifePoints: previousLifePoints + amount }])]);
}
