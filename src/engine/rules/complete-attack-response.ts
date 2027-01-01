import type { RuleContext } from "./context.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { TimelineTransitionResult } from "../../domain/timeline.js";
import { createRuleTimingBuilder } from "../timeline.js";
import { assessAttack } from "./attack-assessment.js";
import { closeDeclarationWindow, terminateAttack, openAttackReplaySelection } from "./attack-lifecycle.js";

/** Called only by the completed fast-effect exchange after all actual attached responsibilities. */
export function completeAttackResponse(context: Pick<RuleContext, "cardsById">, state: PlayingGameState): TimelineTransitionResult<PlayingGameState> {
  if (state.attackContext === undefined || state.quickTiming !== undefined || state.triggerTiming !== undefined ||
      state.pendingEffectResolution !== undefined || (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle") ||
      (state.triggerScope?.eligibilities.length ?? 0) > 0) return { value: state, timingPoints: [] };
  if (state.attackContext.stage === "replay_selection") return { value: state, timingPoints: [] };
  if (state.attackContext.stage === "damage_confirmation") throw new Error("A request cannot complete a response exchange");
  const closed = closeDeclarationWindow(state, "passed");
  const assessment = assessAttack(closed.value.attackContext!, closed.value, context);
  const result = assessment.kind === "terminate" ? terminateAttack(closed.value, assessment) : assessment.kind === "replay" ? openAttackReplaySelection(closed.value) : closed;
  const builder = createRuleTimingBuilder();
  builder.appendOperation(closed);
  if (assessment.kind !== "continue") builder.appendOperation(result);
  if (closed.eventGroups.length > 0 || assessment.kind !== "continue") builder.closeTimingPoint("attack_response_completed");
  return { value: { ...result.value, priorityPlayerId: state.activePlayerId }, timingPoints: builder.takeClosedTimingPoints() };
}
