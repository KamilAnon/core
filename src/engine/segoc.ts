import { isSameCardObject } from "../domain/card-object.js";
import type { PlayerId, PlayingGameState } from "../domain/state.js";
import { isPrivateTriggerEligibility, type TriggerEligibility, type TriggerTimingLayer } from "../domain/trigger.js";
import { decisionTimeTriggerCandidates } from "./trigger-eligibility.js";
import type { RuleContext } from "./rules/context.js";

export const SEGOC_LAYERS: readonly TriggerTimingLayer[] = [
  "turn_player_mandatory", "non_turn_player_mandatory",
  "turn_player_optional", "non_turn_player_optional",
];

export function isAttackDeclarationTiming(state: PlayingGameState): boolean {
  const declaration = state.attackContext?.declaration;
  const source = state.triggerTiming?.sourceEvent;
  return declaration !== undefined && source !== undefined &&
    declaration.timingPointId === source.timingPointId &&
    declaration.eventGroupId === source.eventGroupId && declaration.eventId === source.eventId;
}

export function layerPlayer(layer: TriggerTimingLayer, turnPlayer: PlayerId): PlayerId {
  return layer.startsWith("turn_player") ? turnPlayer : turnPlayer === 0 ? 1 : 0;
}

export function advanceSegoc(context: RuleContext, state: PlayingGameState): PlayingGameState {
  const timing = state.triggerTiming;
  if (timing === undefined) return state;
  const start = timing.layer === "hidden_optional" ? SEGOC_LAYERS.length : SEGOC_LAYERS.indexOf(timing.layer) + 1;
  for (const layer of SEGOC_LAYERS.slice(start)) {
    const currentPlayerId = layerPlayer(layer, state.activePlayerId);
    const liveCandidates = decisionTimeTriggerCandidates(context, state, timing.candidates);
    const remainingCandidateIds = layerCandidates(liveCandidates, layer, state.activePlayerId)
      .map(({ eligibilityId }) => eligibilityId);
    return { ...state, priorityPlayerId: currentPlayerId,
      triggerTiming: { ...timing, candidates: liveCandidates, layer, currentPlayerId, remainingCandidateIds } };
  }
  if (timing.layer !== "hidden_optional") {
    const priorityExchange = state.chainLifecycle?.status === "chain_building"
      ? state.chainLifecycle.priorityExchange : { currentResponderId: state.activePlayerId, passedPlayerIds: [] };
    const candidates = decisionTimeTriggerCandidates(context, state, timing.candidates);
    return { ...state, priorityPlayerId: priorityExchange.currentResponderId, triggerTiming: {
      ...timing, layer: "hidden_optional", currentPlayerId: priorityExchange.currentResponderId,
      priorityExchange, candidates, remainingCandidateIds: candidates.filter((candidate) =>
        isPrivateTriggerEligibility(candidate) && !candidate.mandatory).map((candidate) => candidate.eligibilityId),
    } };
  }
  const { triggerTiming: _timing, ...withoutTiming } = state;
  const rest = state.triggerScope?.scopeId === timing.scopeId
    ? (({ triggerScope: _scope, ...remaining }) => remaining)(withoutTiming) : withoutTiming;
  return { ...rest, priorityPlayerId: state.chainLifecycle?.status === "chain_building"
    ? state.chainLifecycle.priorityExchange.currentResponderId : state.activePlayerId };
}

export function layerCandidates(
  candidates: readonly TriggerEligibility[], layer: TriggerTimingLayer, turnPlayer: PlayerId,
): readonly TriggerEligibility[] {
  if (layer === "hidden_optional") return candidates.filter((candidate) =>
    isPrivateTriggerEligibility(candidate) && !candidate.mandatory);
  const mandatory = layer.endsWith("mandatory");
  const playerId = layerPlayer(layer, turnPlayer);
  return candidates.filter((candidate) => !isPrivateTriggerEligibility(candidate) && candidate.mandatory === mandatory && candidate.controllerId === playerId);
}

/** Alternatives consume the same opportunity on this object only, never on another copy. */
export function consumeMonsterTrigger(context: RuleContext, timing: NonNullable<PlayingGameState["triggerTiming"]>) {
  const selected = timing.candidates.find(c => c.eligibilityId === timing.pendingTriggerSelection);
  if (!selected) return timing; // A quick effect may respond during the hidden optional layer.
  const definition = context.cardsById.get(selected.acquiredDefinitionId ?? selected.sourceCard.definitionId);
  const effects = definition?.cardType === "monster" ? definition.effects : undefined;
  const effect = effects?.find(e => e.effectId === selected.effectId);
  const group = effect && "activationChoiceGroup" in effect && effect.activationChoiceGroup;
  const consumed = new Set([selected.effectId]);
  if (group) for (const member of effects ?? []) {
    if ("activationChoiceGroup" in member && member.activationChoiceGroup === group) consumed.add(member.effectId);
  }
  const candidates = timing.candidates.filter(c =>
    c.acquiredDefinitionId !== selected.acquiredDefinitionId || !isSameCardObject(c.sourceCard, selected.sourceCard) || !consumed.has(c.effectId));
  const remaining = new Set(candidates.map(c => c.eligibilityId));
  return { ...timing, pendingTriggerSelection: undefined, candidates,
    remainingCandidateIds: timing.remainingCandidateIds.filter(id => remaining.has(id)) };
}
