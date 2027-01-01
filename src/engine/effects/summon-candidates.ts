import { resolutionActionsOf, type SpecialSummonAction, type SpellEffect } from "../../domain/card.js";
import type { CardInState } from "../../domain/card-filter.js";
import type { GameState, PlayerId } from "../../domain/state.js";
import type { RuleContext } from "../rules/context.js";
import { specialSummonIsApplicable } from "./special-summon.js";

export type SummonCandidateReference = SpecialSummonAction["source"];

/** Apply only the summon operations that actually consume this target or selection. */
export function filterSummonCandidates(
  context: RuleContext, state: GameState, playerId: PlayerId,
  candidates: readonly CardInState[], effect: Pick<SpellEffect, "resolution"> | undefined,
  reference: SummonCandidateReference,
  applicability?: SpecialSummonAction["summonMethod"],
  effectSourceId?: number,
): readonly CardInState[] {
  if (state.status !== "playing") return candidates;
  const consumers = effect === undefined ? [] : resolutionActionsOf(effect).filter((action): action is SpecialSummonAction =>
    action.actionType === "special_summon" && sameReference(action.source, reference));
  // A matching consumer already checks applicability with its own condition policy.
  const fallback = applicability !== undefined &&
    !consumers.some(action => (action.summonMethod ?? "special_summon") === applicability);
  if (!fallback && consumers.length === 0) return candidates;
  return candidates.filter(candidate =>
    (!fallback || specialSummonIsApplicable(context, state, playerId, candidate, applicability, { effectSourceId })) &&
    consumers.every(action =>
      specialSummonIsApplicable(context, state, playerId, candidate, action.summonMethod ?? "special_summon", { ...action, effectSourceId })));
}

function sameReference(a: SummonCandidateReference, b: SummonCandidateReference): boolean {
  return a.type === "effect_source" && b.type === "effect_source" ||
    a.type === "target" && b.type === "target" && a.targetID === b.targetID ||
    a.type === "selection" && b.type === "selection" && a.selectionID === b.selectionID;
}
