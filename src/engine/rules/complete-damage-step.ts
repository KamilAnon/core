import { clearAttackStat } from "./attack-lifecycle.js";
import { expireStatEffects } from "./shared.js";
import type { GameState } from "../../domain/state.js";
import type { TimelineTransitionResult } from "../../domain/timeline.js";
import { createEventGroup, createRuleTimingBuilder } from "../timeline.js";

/** Called by a completed response window, never by arbitrary transition dispatch. */
export function completeDamageStep(state: GameState): TimelineTransitionResult<GameState> {
  if (state.status !== "playing" || state.battleContinuation === undefined || state.battleContinuation.timing !== "end" ||
      state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle" ||
      state.pendingEffectResolution !== undefined || state.triggerTiming !== undefined ||
      (state.triggerScope?.eligibilities.length ?? 0) > 0 || state.quickTiming !== undefined)
    return { value: state, timingPoints: [] };
  if (state.phase !== "battle" || state.battleStep !== "damage")
    throw new Error("Damage completion requires its current position");
  const fields = { turnNumber: state.turnNumber, turnPlayerId: state.activePlayerId, phase: "battle" as const,
    cause: { source: "rule" as const, rule: "complete_damage_step" as const,
      playerId: state.activePlayerId, turnNumber: state.turnNumber } };
  const expiry = expireStatEffects(state, fields.cause);
  const { battleContinuation: _continuation, triggerScope: _scope, ...rest } = clearAttackStat(expiry.value);
  const builder = createRuleTimingBuilder();
  if (expiry.eventGroups.length) builder.appendOperation(expiry);
  builder.appendEventGroup(createEventGroup([{ type: "damage_timing_ended", declaration: state.battleContinuation.declaration, timing: "end", cause: fields.cause }]));
  builder.appendEventGroup(createEventGroup([{ ...fields, type: "battle_step_ended", step: "damage", next: "battle" }]));
  builder.appendEventGroup(createEventGroup([{ ...fields, type: "battle_step_started", step: "battle" }]));
  builder.closeTimingPoint("battle_step_transition_completed");
  return { value: { ...rest, battleStep: "battle", priorityPlayerId: state.activePlayerId, pendingProgression: null },
    timingPoints: builder.takeClosedTimingPoints() };
}
