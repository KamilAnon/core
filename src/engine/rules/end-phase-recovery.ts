import type { PlayerInput } from "../../domain/input.js";
import type { PlayerId, PlayingGameState } from "../../domain/state.js";
import { recoverLifePointsWithEvent } from "../effects/recover-life-points.js";
import { GameRuleError } from "../errors.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { eventCause } from "../timeline.js";
import type { MandatoryPhaseProcessingRule } from "./context.js";

type Recovery = Extract<PlayerInput, { type: "process_end_phase_recovery" }>;

export function endPhaseRecoveries(state: PlayingGameState, playerId: PlayerId): Recovery[] {
  if (state.phase !== "end" || state.phaseLifecycle !== "open" || state.priorityPlayerId !== playerId ||
      state.pendingEffectResolution || state.triggerTiming || state.quickTiming || state.handAdjustment ||
      state.chainLifecycle && state.chainLifecycle.status !== "idle") return [];
  return (state.endPhaseRecoveries ?? []).flatMap((entry, index) => entry.playerId === playerId
    ? [{ type: "process_end_phase_recovery" as const, ...entry, index, turnNumber: state.turnNumber }] : []);
}

export const recoveryObligation: MandatoryPhaseProcessingRule = {
  id: "end_phase_recovery", scope: { kind: "phase", phase: "end" },
  hasObligation: (state, id) => state.phaseLifecycle === "open" &&
    !!state.endPhaseRecoveries?.some(entry => entry.playerId === id && !entry.optional),
  enumerateActions: endPhaseRecoveries,
};

export function processEndPhaseRecovery(state: PlayingGameState, input: Recovery) {
  if (!endPhaseRecoveries(state, input.playerId).some(option => sameHistoryIdentity(option, input)))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No matching End Phase recovery");
  const recovered = recoverLifePointsWithEvent(state.players, input.playerId, input.amount, eventCause(input));
  return { value: { ...state, players: recovered.value,
    endPhaseRecoveries: state.endPhaseRecoveries!.filter((_, index) => index !== input.index),
    pendingProgression: null, priorityPlayerId: state.activePlayerId,
    completedActionCount: state.completedActionCount + 1 }, eventGroups: recovered.eventGroups };
}
