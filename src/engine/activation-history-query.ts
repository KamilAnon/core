import type { GameState } from "../domain/state.js";
import type { ActivationHistoryQuery, ActivationHistoryQueryResult } from "../domain/activation-history-query.js";
import type { GameTimeline } from "../domain/timeline.js";
import { bindHistoryActivationOutcomes } from "./history-activation-outcome.js";
import { matchesHistoryActivation } from "./history-activation-matcher.js";
import type { RuleContext } from "./rules/context.js";

/** Internal, read-only evaluator. Authority admission and query parsing belong to GameEngine. */
export function evaluateActivationHistoryQuery(context: Pick<RuleContext, "cardsById" | "executionOptions">,
  timeline: GameTimeline, query: ActivationHistoryQuery, state?: GameState): ActivationHistoryQueryResult {
  const matched = new Set<string>();
  for (const candidate of bindHistoryActivationOutcomes(context, timeline, state)) {
    if (query.scope.type === "turn" && candidate.activationContext.turnNumber !== query.scope.turnNumber) continue;
    if (matchesHistoryActivation(candidate, query)) matched.add(JSON.stringify(candidate.activation));
  }
  switch (query.aggregate) {
    case "exists": return { aggregate: "exists", value: matched.size > 0 };
    case "not_exists": return { aggregate: "not_exists", value: matched.size === 0 };
    case "count": return { aggregate: "count", value: matched.size };
  }
}
