import type { ActivationHistoryQuery, ActivationHistoryResultPolicy } from "../domain/activation-history-query.js";
import { isSameCardObject } from "../domain/card-object.js";
import { matchesFrozenActivationPredicate } from "./effect-matcher.js";
import type { HistoryActivationWithOutcome } from "./history-activation-outcome.js";

export function matchesActivationResultPolicy(candidate: HistoryActivationWithOutcome, policy: ActivationHistoryResultPolicy): boolean {
  if (policy.type === "occurred") return true;
  switch (candidate.result.status) {
    case "activation_negated": return false;
    case "completed": return true;
    case "pending": return policy.pending === "include";
    case "terminated_without_completion": return policy.terminated === "include";
  }
}
export function matchesHistoryActivation(candidate: HistoryActivationWithOutcome,
  query: Pick<ActivationHistoryQuery, "allOf" | "relativeToPlayerId" | "resultPolicy">): boolean {
  return matchesActivationResultPolicy(candidate, query.resultPolicy) && query.allOf.every(predicate => {
    switch (predicate.type) {
      case "activating_player": case "activation_location": case "effect_type": case "activation_kind":
        return matchesFrozenActivationPredicate(candidate, query.relativeToPlayerId, predicate);
      case "turn_player": return (candidate.activationContext.turnPlayerId === query.relativeToPlayerId) === (predicate.relativePlayer === "self");
      case "phase": return predicate.phases.includes(candidate.activationContext.phase);
      case "source_definition": return candidate.sourceCard.definitionId === predicate.cardDefinitionId;
      case "source_object": return isSameCardObject(candidate.sourceCard, predicate.objectId);
      case "printed_effect_id": return candidate.effectIdentity?.printedEffectId === predicate.printedEffectId;
      case "declared_card_type": return candidate.effectIdentity?.declaredCardType === predicate.cardType;
      case "effect_id": return candidate.hasEffectMember && candidate.effectId === predicate.effectId;
      case "has_effect_member": return candidate.hasEffectMember === predicate.hasEffectMember;
    }
  });
}
