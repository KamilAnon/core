import { monsterObservers } from "./rules/monster-acquisition.js";
import { sameHistoryIdentity } from "./history-binding.js";
import type { ProgressionScope } from "../domain/battle-step.js";
import type { PlayingDuelState } from "../domain/duel-state.js";
import type { PlayerInput } from "../domain/input.js";
import type { PlayerId, PlayingGameState } from "../domain/state.js";
import { availableMonsterEffectActivations, monsterEffectActivationInputs } from "./available-actions/monster-effect-actions.js";
import { availableContinuousSpellEffectActivations, availableSpellActivations } from "./available-actions/spell-actions.js";
import { availableTrapEffectActivations, availableTrapActivations } from "./available-actions/trap-actions.js";
import { monsterSlots } from "../domain/monster-zones.js";
import type { RuleContext } from "./rules/context.js";

export interface PhaseActivationObligation {
  readonly kind: "activation";
  readonly responsiblePlayerId: PlayerId;
  readonly sourceObjectId: {
    readonly instanceId: string;
    readonly zoneVersion: number;
  };
  readonly effectId: number;
}

export function queryPhaseActivationObligations(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  scope: ProgressionScope = { kind: "phase", phase: state.phase },
): readonly PhaseActivationObligation[] {
  if (scope.kind === "phase" ? scope.phase !== state.phase : state.phase !== "battle" || scope.step !== state.battleStep) return [];
  if (state.phaseLifecycle !== "open") return [];
  // Progression is still pending at the second pass. Check the actions the
  // responsible player would have after receiving priority, before any payment.
  const ready = { ...state, priorityPlayerId: playerId, pendingProgression: null };
  const player = state.players[playerId];
  const spellActions = (scope.kind === "phase" && state.phase === "standby") ||
    (scope.kind === "battle_step" && scope.step === "end")
    ? availableContinuousSpellEffectActivations(context, ready, "phase_trigger") : [];
  const spells = spellActions.flatMap((input): PhaseActivationObligation[] => {
    if (input.type !== "activate_spell_effect") return [];
    const source = [...player.spellTrapZone, player.fieldZone].find(c => c?.instanceId === input.cardInstanceId);
    return source ? [{ kind: "activation", responsiblePlayerId: playerId,
      sourceObjectId: { instanceId: source.instanceId, zoneVersion: source.zoneVersion }, effectId: input.effectId }] : [];
  });
  return spells.concat([...monsterSlots(player), ...player.banishedCards.filter(c => c.presentation === "face_up").map(c => c.card)].flatMap((source): readonly PhaseActivationObligation[] => {
    if (source === null || "position" in source && source.position === "face_down_defense") return [];
    return monsterObservers(context.cardsById, source).flatMap(({ effect, origin }): readonly PhaseActivationObligation[] => {
      if (!("phaseCondition" in effect) || effect.optional ||
          (scope.kind === "battle_step") !== (effect.phaseCondition.battleStep !== undefined) ||
          !monsterEffectActivationInputs(context, ready, source, effect, origin.acquiredDefinitionId).length) return [];
      return [{
        kind: "activation",
        responsiblePlayerId: playerId,
        sourceObjectId: { instanceId: source.instanceId, zoneVersion: source.zoneVersion },
        effectId: effect.effectId,
      }];
    });
  }));
}

export interface PhaseProcessingObligation {
  readonly kind: "processing";
  readonly responsiblePlayerId: PlayerId;
  readonly ruleId: string;
}

export type MandatoryPhaseObligation = PhaseActivationObligation | PhaseProcessingObligation;

export function currentProgressionScope(state: PlayingGameState): ProgressionScope {
  return state.phase === "battle" && state.battleStep !== undefined
    ? { kind: "battle_step", step: state.battleStep } : { kind: "phase", phase: state.phase };
}

function scopeMatches(rule: ProgressionScope, scope: ProgressionScope): boolean {
  return rule.kind === "phase" ? scope.kind === "phase" && rule.phase === scope.phase
    : scope.kind === "battle_step" && rule.step === scope.step;
}

export function queryMandatoryPhaseObligations(
  context: RuleContext,
  state: PlayingGameState,
  playerId: PlayerId,
  scope: ProgressionScope = currentProgressionScope(state),
): readonly MandatoryPhaseObligation[] {
  return [
    ...queryPhaseActivationObligations(context, state, playerId, scope),
    ...(context.mandatoryPhaseProcessingRules ?? []).flatMap((rule) =>
      scopeMatches(rule.scope, scope) && rule.hasObligation(state, playerId)
        ? [{ kind: "processing" as const, responsiblePlayerId: playerId, ruleId: rule.id }]
        : []),
  ];
}

export function availableMandatoryPhaseActions(
  context: RuleContext,
  duel: PlayingDuelState,
): readonly PlayerInput[] {
  const state = duel.state;
  const window = state.mandatoryPhaseActionWindow;
  if (window === undefined ||
      queryMandatoryPhaseObligations(context, state, window.responsiblePlayerId).length === 0) return [];
  const monsterActions = [
    ...availableMonsterEffectActivations(context, state, true),
    ...availableMonsterEffectActivations(context, state, false, true),
  ];
  const quickPlayActions = availableSpellActivations(context, duel).filter((action) => {
    if (action.type !== "activate_spell") return false;
    const card = state.players[action.playerId].hand.find(({ instanceId }) =>
      instanceId === action.cardInstanceId) ?? state.players[action.playerId].spellTrapZone.find((candidate) =>
      candidate?.instanceId === action.cardInstanceId);
    const definition = card === undefined || card === null ? undefined : context.cardsById.get(card.definitionId);
    return definition?.cardType === "spell" && definition.spellType === "quick_play";
  });
  const processingActions = window.stage === "turn_player_handoff" ? []
    : (context.mandatoryPhaseProcessingRules ?? []).flatMap((rule) =>
    scopeMatches(rule.scope, currentProgressionScope(state)) && rule.hasObligation(state, window.responsiblePlayerId)
      ? rule.enumerateActions(state, window.responsiblePlayerId) : []);
  return [...(window.stage === "turn_player_handoff"
    ? [{ type: "pass" as const, playerId: state.priorityPlayerId }] : []),
    ...availableContinuousSpellEffectActivations(context, state, "phase_trigger"),
    ...monsterActions, ...quickPlayActions, ...availableTrapEffectActivations(context, duel),
    ...availableTrapActivations(context, duel), ...processingActions];
}

export function mandatoryPhaseActionKind(
  context: RuleContext,
  duel: PlayingDuelState,
  input: PlayerInput,
): "activation" | "processing" | undefined {
  const state = duel.state;
  const same = (candidate: PlayerInput) => sameHistoryIdentity(candidate, input);
  const processing = state.mandatoryPhaseActionWindow?.stage === "responsible_action" &&
    (context.mandatoryPhaseProcessingRules ?? []).some((rule) =>
    scopeMatches(rule.scope, currentProgressionScope(state)) && rule.hasObligation(state, input.playerId) && rule.enumerateActions(state, input.playerId).some(same));
  if (processing) return "processing";
  return input.type !== "pass" && availableMandatoryPhaseActions(context, duel).some(same)
    ? "activation" : undefined;
}
