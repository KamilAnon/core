import { isCardActivationResponse } from "../../domain/trigger.js";
import type { SelectTriggerEffectInput } from "../../domain/input.js";
import type { PlayingGameState } from "../../domain/state.js";
import { GameRuleError } from "../errors.js";
import { decisionTimeTriggerCandidates } from "../trigger-eligibility.js";
import { layerCandidates } from "../segoc.js";
import type { RuleContext } from "./context.js";

export function applySelectTriggerEffectRule(
  context: RuleContext, state: PlayingGameState, input: SelectTriggerEffectInput,
): PlayingGameState {
  const timing = state.triggerTiming;
  if (timing === undefined || timing.pendingTriggerSelection !== undefined ||
      input.scopeId !== timing.scopeId || input.layer !== timing.layer ||
      input.playerId !== timing.currentPlayerId) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trigger selection does not match the current layer");
  }
  const live = decisionTimeTriggerCandidates(context, state, timing.candidates);
  const remaining = new Set(timing.remainingCandidateIds);
  const candidates = layerCandidates(live, timing.layer, state.activePlayerId)
    .filter(candidate => !isCardActivationResponse(candidate) && remaining.has(candidate.eligibilityId));
  const validIds = new Set(candidates.map(({ eligibilityId }) => eligibilityId));
  if (!validIds.has(input.eligibilityId) || !candidates.some((candidate) =>
      candidate.eligibilityId === input.eligibilityId && candidate.controllerId === input.playerId)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trigger selection is not a live candidate");
  }
  return { ...state, triggerTiming: { ...timing, candidates: live,
    remainingCandidateIds: candidates.map(({ eligibilityId }) => eligibilityId),
    pendingTriggerSelection: input.eligibilityId } };
}
