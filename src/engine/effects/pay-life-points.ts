import type { CostAction, PayLifePointsAction } from "../../domain/card.js";
import type { PlayerId, Players } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function payLifePoints(
  players: Players,
  playerId: PlayerId,
  payment: PayLifePointsAction["amount"],
  cause: EventCause,
): OperationResult<Players> {
  const amount = evaluateLifePointPayment(players[playerId].lifePoints, payment);
  if (!Number.isInteger(amount) || amount < 0 || (amount === 0 && typeof payment === "number")) {
    throw new GameRuleError(
      "INVALID_LIFE_POINTS_PAYMENT",
      `Life Point payment must be a positive integer: ${amount}`,
    );
  }
  const player = players[playerId];
  if (player.lifePoints < amount) {
    throw new GameRuleError(
      "INSUFFICIENT_LIFE_POINTS",
      `Player ${playerId} cannot pay ${amount} Life Points from ${player.lifePoints}`,
    );
  }
  const previousLifePoints = player.lifePoints;
  const newLifePoints = previousLifePoints - amount;
  const value: Players = {
    ...players,
    [playerId]: { ...player, lifePoints: newLifePoints },
  };
  return createOperationResult(value, [createEventGroup([{
    type: "life_points_paid",
    ...(typeof payment === "object" ? { paymentKind: payment.type } : {}),
    cause,
    playerId,
    amount,
    previousLifePoints,
    newLifePoints,
  }])]);
}

/** Pure evaluation shared by admission and the actual ordered cost execution. */
export function evaluateLifePointPayment(lifePoints: number, payment: PayLifePointsAction["amount"]): number {
  if (typeof payment === "number") return payment;
  if (payment.type === "remaining") {
    if (lifePoints <= payment.value) {
      throw new GameRuleError("INSUFFICIENT_LIFE_POINTS", `Payment requires more than ${payment.value} Life Points`);
    }
    return lifePoints - payment.value;
  }
  if (lifePoints < 1) throw new GameRuleError("INSUFFICIENT_LIFE_POINTS", "Half payment requires positive Life Points");
  return Math.floor(lifePoints / 2);
}

export function assertLifePointCosts(lifePoints: number, costs: readonly CostAction[]): void {
  for (const cost of costs) {
    if (cost.actionType !== "pay_life_points") continue;
    const amount = evaluateLifePointPayment(lifePoints, cost.amount);
    if (lifePoints < amount) throw new GameRuleError("INSUFFICIENT_LIFE_POINTS", `Player cannot pay ${amount} Life Points from ${lifePoints}`);
    lifePoints -= amount;
  }
}
