import type { GameState } from "../domain/state.js";
import { flattenTimeline, type GameTimeline } from "../domain/timeline.js";
import type { RuleContext } from "./rules/context.js";
import { assertValidHistory } from "./history-validation.js";
import { bindHistoryActivations, type HistoryActivationDescriptor } from "./history-activation-descriptor.js";
import { historyEventAt, sameHistoryIdentity } from "./history-binding.js";

export type HistoryActivationOutcome =
  | { readonly status: "pending" | "activation_negated" | "terminated_without_completion" }
  | { readonly status: "completed"; readonly outcome: "applied" | "not_applied" | "effect_negated" };
export interface HistoryActivationWithOutcome extends HistoryActivationDescriptor {
  readonly result: HistoryActivationOutcome;
  readonly effectNegated: boolean;
}
/** Derive a historical cut, after validating every responsibility and exact reference. */
export function bindHistoryActivationOutcomes(context: Pick<RuleContext, "cardsById" | "executionOptions">, timeline: GameTimeline, state?: GameState): readonly HistoryActivationWithOutcome[] {
  if (context.executionOptions?.fullValidation) assertValidHistory(context, timeline, state);
  const events = flattenTimeline(timeline);
  return bindHistoryActivations(context, timeline).map(descriptor => {
    const ref = descriptor.activation;
    const original = historyEventAt(timeline, ref.activationEvent);
    const completed = events.find(e => e.type === "chain_resolved" && e.sequenceId === ref.sequenceId &&
      e.chainNumber === ref.chainNumber && "source" in e.cause && e.cause.source === "effect_resolution" &&
      sameHistoryIdentity(e.cause.activationEvent, ref.activationEvent));
    const skipped = events.some(e => e.type === "chain_activation_skipped" && sameHistoryIdentity(e.target, ref));
    const effectNegated = completed?.type === "chain_resolved" && completed.outcome === "effect_negated" ||
      events.some(e => e.type === "chain_effect_negated" && sameHistoryIdentity(e.target, ref));
    const terminated = events.some(e => e.type === "game_finished" && events.indexOf(e) > events.indexOf(original));
    const result: HistoryActivationOutcome = completed?.type === "chain_resolved" ? { status: "completed", outcome: completed.outcome }
      : skipped ? { status: "activation_negated" } : terminated ? { status: "terminated_without_completion" } : { status: "pending" };
    return { ...descriptor, result, effectNegated };
  });
}
