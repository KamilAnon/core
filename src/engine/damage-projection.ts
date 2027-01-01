import type { BattleCalculation } from "../domain/damage-step.js";

/** The live player display and public calculation event omit authority object bindings. */
export function projectBattleCalculation(calculation: Extract<BattleCalculation, { status: "calculated" }>) {
  const { combatants: _combatants, pendingDestruction, ...publicResult } = calculation;
  return { ...publicResult, pendingDestruction: pendingDestruction.map(entry => ({
    instanceId: entry.card.instanceId, playerId: entry.playerId, ownerId: entry.ownerId,
  })) };
}
