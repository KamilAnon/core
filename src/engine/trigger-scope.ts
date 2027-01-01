import type { TimingEventReference } from "../domain/timing-window.js";
import type {
  TriggerEligibility,
  TriggerProcessingScope,
} from "../domain/trigger.js";

export function createRuleActionTriggerScope(actionId: string): TriggerProcessingScope {
  return {
    scopeId: `trigger-scope:${actionId}`,
    type: "rule_action",
    actionId,
    eventReferences: [],
    eligibilities: [],
  };
}

export function recordTriggerEventReference(
  scope: TriggerProcessingScope,
  reference: TimingEventReference,
): TriggerProcessingScope {
  if (scope.eventReferences.some((candidate) => sameReference(candidate, reference))) return scope;
  return { ...scope, eventReferences: [...scope.eventReferences, reference] };
}

export function addTriggerEligibility(
  scope: TriggerProcessingScope,
  eligibility: TriggerEligibility,
): TriggerProcessingScope {
  if (eligibility.scopeId !== scope.scopeId) {
    throw new Error("Trigger eligibility must belong to its processing scope");
  }
  if (scope.eligibilities.some((candidate) => candidate.eligibilityId === eligibility.eligibilityId)) {
    return scope;
  }
  return {
    ...recordTriggerEventReference(scope, eligibility.matchedEvents[0]!),
    eligibilities: [...scope.eligibilities, eligibility],
  };
}

export function breakOptionalWhenContinuity(
  scope: TriggerProcessingScope,
): TriggerProcessingScope {
  let changed = false;
  const eligibilities = scope.eligibilities.map((eligibility) => {
    if (eligibility.timingPolicy !== "when_optional" || eligibility.continuity === "broken") {
      return eligibility;
    }
    changed = true;
    return { ...eligibility, continuity: "broken" as const };
  });
  return changed ? { ...scope, eligibilities } : scope;
}

export function liveTriggerEligibilities(
  scope: TriggerProcessingScope,
): readonly TriggerEligibility[] {
  return scope.eligibilities.filter((eligibility) =>
    eligibility.timingPolicy !== "when_optional" || eligibility.continuity === "continuous"
  );
}

function sameReference(left: TimingEventReference, right: TimingEventReference): boolean {
  return left.timingPointId === right.timingPointId &&
    left.eventGroupId === right.eventGroupId && left.eventId === right.eventId;
}
