import { currentMonsterName } from "./rules/continuous-influence.js";
import { summonableNamesakes } from "./effects/namesake-summon.js";
import { isSummonSuccess, eligibleSummons, summonBatch, type SummonEligibility } from "./summon-success.js";
import type { PlayingDuelState } from "../domain/duel-state.js";
import type { CardInstance, PlayerId } from "../domain/state.js";
import { isSameCardObject } from "../domain/card-object.js";
import { historyEventAt, sameHistoryIdentity } from "./history-binding.js";
import { declarationCardSourceIsLive } from "./trigger-eligibility.js";
import type { RuleContext } from "./rules/context.js";

/** Read only the frozen current response opportunity; history never creates one. */
export function declarationCardResponseEligibility(context: RuleContext, duel: PlayingDuelState,
  playerId: PlayerId, source: CardInstance, effectId: number, summon?: SummonEligibility,
  spellResponse?: { requireSummonableNamesake?: true | undefined }) {
  const state = duel.state;
  const timing = state.triggerTiming;
  if (timing?.layer !== "hidden_optional" ||
      timing.pendingTriggerSelection !== undefined || timing.currentPlayerId !== playerId ||
      state.priorityPlayerId !== playerId || timing.priorityExchange?.currentResponderId !== playerId ||
      state.chainLifecycle?.status === "chain_resolving" ||
      !summon && (state.attackContext?.stage !== "declaration_response" || !sameHistoryIdentity(timing.sourceEvent, state.attackContext.declaration))) return undefined;
  const matches = timing.candidates.filter(candidate => candidate.sourceType ===
    (spellResponse ? "spell_card_activation" : "trap_card_activation") &&
    candidate.scopeId === timing.scopeId && candidate.controllerId === playerId && candidate.effectId === effectId &&
    timing.remainingCandidateIds.includes(candidate.eligibilityId) && isSameCardObject(candidate.sourceCard, source) &&
    (summon || sameHistoryIdentity(candidate.matchedEvents, [timing.sourceEvent])) &&
    declarationCardSourceIsLive(context, state, candidate));
  if (matches.length !== 1) return undefined;
  const event = historyEventAt(duel.timeline, matches[0]!.matchedEvents[0]!);
  if (summon) {
    if (!isSummonSuccess(event)) return undefined;
    if (!summon.summoningPlayer && summon.minimumAtk === undefined && summon.maximumAtk === undefined) return matches[0];
    const batch = summonBatch(duel.timeline, matches[0]!.matchedEvents[0]!, summon);
    const [live] = eligibleSummons(context, state.players, playerId, batch);
    if (!live) return undefined;
    if (spellResponse?.requireSummonableNamesake) {
      if (live.card.position === "face_down_defense") return undefined;
      const name = currentMonsterName(context, state, live.playerId, live.card);
      if (!summonableNamesakes(context, state, playerId, name).length) return undefined;
    }
    return matches[0];
  }
  return event.type === "attack_declared" && event.playerId !== playerId ? matches[0] : undefined;
}
