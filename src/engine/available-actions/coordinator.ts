import { returnBanishedMonsters } from "../rules/return-banished-monsters.js";
import { isCardActivationResponse } from "../../domain/trigger.js";
import { deckReturns } from "../rules/end-phase-deck-return.js";
import { responseProhibition } from "../responded-source.js";
import { exchangeWindow } from "../effects/exchange-window.js";
import { battleMaterialChoices } from "../rules/advance-damage-timing.js";
import { controlReturns, turnEndControls } from "../rules/temporary-control.js";
import { paymentOffers, paidTargetOptions } from "../paid-activation.js";
import { attackReplayChoices } from "../rules/attack-replay.js";
import type { PlayingGameState } from "../../domain/state.js";
import type { PlayerInput, ResolutionEffectAction } from "../../domain/input.js";
import type { DuelState } from "../../domain/duel-state.js";
import { phaseAllows } from "../rules/phase-capabilities.js";
import { canAdvancePhase, planPhaseProgression } from "../rules/phase-navigation.js";
import type { RuleContext } from "../rules/context.js";
import { availableAttacks, availableFieldSpellSets, availablePositionChanges, availableSpellTrapSets } from "./board-actions.js";
import { availableMonsterEffectActivations } from "./monster-effect-actions.js";
import { availablePendingEffectResolutions } from "./pending-effect-actions.js";
import { availableContinuousSpellEffectActivations, availableSpellActivations } from "./spell-actions.js";
import { pendulumOptions } from "../rules/pendulum-summon.js";
import { availableSpecialSummons, availableSummons, availableSynchroSummons, availableXyzSummons } from "./summon-actions.js";
import { availableTrapEffectActivations, availableTrapActivations as enumerateTrapActivations } from "./trap-actions.js";
import { decisionTimeTriggerCandidates } from "../trigger-eligibility.js";
import { standbyMaintenanceActions } from "../rules/standby-maintenance.js";
import { endPhaseRecoveries } from "../rules/end-phase-recovery.js";
import { spellExpirations } from "../rules/spell-expiry.js";
import { endPhaseDestructions } from "../rules/end-phase-destruction.js";
import { availableMandatoryPhaseActions } from "../mandatory-phase-action.js";

/** Shared priority of the resolution window, before expanding any choices. */
export function pendingWindow({ state }: DuelState) {
  if (state.status === "playing" && state.phaseLifecycle !== "automatic" &&
      state.handAdjustment?.stage !== "recheck" && state.handAdjustment?.stage !== "selection" &&
      !state.triggerTiming && state.chainLifecycle?.status !== "chain_building" &&
      !state.immediateTribute && !state.immediateSynchro && state.pendingEffectResolution) return state;
}

export function getAvailableActions(context: RuleContext, duel: DuelState,
  choiceStates?: Map<ResolutionEffectAction, PlayingGameState>): readonly PlayerInput[] {
  if (duel.afterReplacement && duel.state.status === "playing") {
    const exchange = exchangeWindow(context, duel);
    if (exchange) return exchange.inputs;
    const { answers, orders, resolution } = duel.afterReplacement;
    return availablePendingEffectResolutions({ ...context, counterReplacementAnswers: answers, flipChoices: orders ?? [] },
      duel.state, duel.timeline, choiceStates, resolution).map(a => a.type === "resolve_pending_effect"
        ? { ...a, resolution: a.resolution.slice(resolution.length) } : a);
  }
  if (duel.flipChoice && duel.state.status === "playing" && duel.state.pendingEffectResolution) {
    const { priorityPlayerId, pendingEffectResolution } = duel.state;
    const { kind, offer } = duel.flipChoice;
    return offer.map(card => ({ type: "resolve_pending_effect", playerId: priorityPlayerId,
      continuationId: pendingEffectResolution.continuationId, resolution: [], [kind]: { ...card } }));
  }
  if (duel.counterReplacement && duel.state.status === "playing" && duel.state.pendingEffectResolution) {
    const { priorityPlayerId, pendingEffectResolution } = duel.state;
    const { offer } = duel.counterReplacement;
    return [false, true].map(replace => ({ type: "resolve_pending_effect", playerId: priorityPlayerId,
      continuationId: pendingEffectResolution.continuationId, resolution: [], counterReplacement: { ...offer, replace } }));
  }
  if (duel.paidActivation) return paidTargetOptions(context, duel, enumerateActivationsAndActions).answers;
  if (duel.state.status === "finished") return [];
  return paymentOffers(context, duel.state, enumerateActivationsAndActions(context, duel, choiceStates));
}

export function enumerateActivationsAndActions(context: RuleContext, duel: DuelState,
  choiceStates?: Map<ResolutionEffectAction, PlayingGameState>): readonly PlayerInput[] {
  const prohibited = duel.state.status === "playing" && responseProhibition(context, duel.state);
  const inputs = enumerateCandidates(context, duel, choiceStates, prohibited === true);
  return typeof prohibited === "function" ? inputs.filter(input => !prohibited(input)) : inputs;
}

function enumerateCandidates(context: RuleContext, duel: DuelState,
  choiceStates: Map<ResolutionEffectAction, PlayingGameState> | undefined, blockAllResponses: boolean): readonly PlayerInput[] {
  const state = duel.state;
  if (state.status === "finished" || state.phaseLifecycle === "automatic") return [];
  if (state.immediateTribute) return availableSummons(context, state);
  if (state.immediateSynchro) return availableSynchroSummons(context, state);
  if (state.battleContinuation?.materialReplacement) return battleMaterialChoices(state);
  if (state.banishedReturns) return returnBanishedMonsters(context, state,
    { inputType: "return_banished", playerId: state.priorityPlayerId }).options;
  if (state.turnEndReturns) return turnEndControls(context, state).options;
  const playingDuel = { ...duel, state };
  if (state.handAdjustment?.stage === "recheck") return [];
  if (state.handAdjustment?.stage === "selection") return [{
    type: "adjust_hand", playerId: state.activePlayerId,
    cardInstanceIds: state.players[state.activePlayerId].hand
      .slice(0, state.handAdjustment.discardCount).map((card) => card.instanceId),
  }];
  // Trigger-chain assembly is not yet a Chain response window. Finish every
  // SEGOC layer before exposing Spell Speed 2 responses.
  if (state.triggerTiming !== undefined) {
    if (blockAllResponses) return [{ type: "pass", playerId: state.priorityPlayerId }];
    const liveCandidates = decisionTimeTriggerCandidates(context, state, state.triggerTiming.candidates);
    if (state.triggerTiming.pendingTriggerSelection === undefined) {
      const remaining = new Set(state.triggerTiming.remainingCandidateIds);
      const selections = liveCandidates.filter((candidate) => !isCardActivationResponse(candidate) &&
        candidate.controllerId === state.priorityPlayerId && remaining.has(candidate.eligibilityId))
        .map((candidate): PlayerInput => ({ type: "select_trigger_effect",
          playerId: state.priorityPlayerId, scopeId: state.triggerTiming!.scopeId,
          layer: state.triggerTiming!.layer, eligibilityId: candidate.eligibilityId }));
      if (state.triggerTiming.layer === "hidden_optional") {
        return [{ type: "pass", playerId: state.priorityPlayerId }, ...selections,
          ...availableMonsterEffectActivations(context, state, true),
          ...availableSpellActivations(context, playingDuel), ...availableTrapEffectActivations(context, playingDuel),
          ...enumerateTrapActivations(context, playingDuel)];
      }
      return state.triggerTiming.layer.endsWith("optional")
        ? [{ type: "pass", playerId: state.priorityPlayerId }, ...selections]
        : selections.length === 0 ? [{ type: "pass", playerId: state.priorityPlayerId }] : selections;
    }
    return [
      ...availableMonsterEffectActivations(context, state, false, true),
      ...availableContinuousSpellEffectActivations(context, state, "trigger"),
      ...availableTrapEffectActivations(context, playingDuel, true)];
  }
  if (state.chainLifecycle?.status === "chain_building") {
    const lastChain = state.chainLifecycle.chains.at(-1);
    if (lastChain === undefined) return [];
    const pass = { type: "chain_pass", playerId: state.priorityPlayerId,
      sequenceId: state.chainLifecycle.sequenceId, chainNumber: lastChain.chainNumber } as const;
    if (blockAllResponses) return [pass];
    return [pass,
      ...availableMonsterEffectActivations(context, state, true),
      ...availableSpellActivations(context, playingDuel),
      ...availableTrapEffectActivations(context, playingDuel),
      ...enumerateTrapActivations(context, playingDuel)];
  }
  if (pendingWindow(duel)) {
    const exchange = exchangeWindow(context, duel);
    if (exchange) {
      if (choiceStates && exchange.choice.state) for (const input of exchange.inputs)
        for (const answer of input.resolution) choiceStates.set(answer, exchange.choice.state);
      return exchange.inputs;
    }
    return availablePendingEffectResolutions(context, state, duel.timeline, choiceStates, duel.fusionPrefix?.resolution);
  }
  if (state.pendingSummon) {
    return [{ type: "pass", playerId: state.priorityPlayerId },
      ...availableTrapEffectActivations(context, playingDuel),
      ...availableMonsterEffectActivations(context, state, true), ...enumerateTrapActivations(context, playingDuel)];
  }
  if (state.quickTiming !== undefined) {
    return [{ type: "pass", playerId: state.priorityPlayerId },
      ...availableMonsterEffectActivations(context, state, true),
      ...availableSpellActivations(context, playingDuel),
      ...availableTrapEffectActivations(context, playingDuel),
      ...enumerateTrapActivations(context, playingDuel)];
  }
  if (state.mandatoryPhaseActionWindow !== undefined) {
    return availableMandatoryPhaseActions(context, playingDuel);
  }

  if (state.attackContext?.stage === "replay_selection") {
    const choices = attackReplayChoices(context, state, state.priorityPlayerId);
    return choices.length === 0 ? [] : [...choices, { type: "decline_attack", playerId: state.priorityPlayerId }];
  }
  if (state.attackContext !== undefined) {
    const progression: PlayerInput[] = state.attackContext.stage === "continuing"
      ? [{ type: "enter_damage_step", playerId: state.activePlayerId }]
      : state.attackContext.stage === "damage_confirmation" ? [{ type: "pass", playerId: state.priorityPlayerId }] : [];
    return [...progression, ...availableMonsterEffectActivations(context, state, true),
      ...availableSpellActivations(context, playingDuel), ...availableTrapEffectActivations(context, playingDuel),
      ...enumerateTrapActivations(context, playingDuel)];
  }
  if (state.battleStep === "damage") return [];
  const monsterEffectActions = availableMonsterEffectActivations(context, state, false, false, duel.timeline);
  const passDestination = planPhaseProgression(context.ruleset, state, "next_phase").destination;
  const actions: PlayerInput[] = state.priorityPlayerId === state.activePlayerId && !canAdvancePhase(state, passDestination)
    ? [] : [{ type: "pass", playerId: state.priorityPlayerId }];
  actions.push(...monsterEffectActions, ...controlReturns(state, state.priorityPlayerId),
    ...standbyMaintenanceActions(context, state, state.priorityPlayerId),
    ...endPhaseRecoveries(state, state.priorityPlayerId),
    ...spellExpirations(state, state.priorityPlayerId),
    ...deckReturns(state, state.priorityPlayerId), ...endPhaseDestructions(context, state, state.priorityPlayerId));
  actions.push(...availableContinuousSpellEffectActivations(context, state, "ordinary", playingDuel.timeline));
  actions.push(...availableTrapEffectActivations(context, playingDuel));
  actions.push(...availableSpellActivations(context, playingDuel));
  actions.push(...enumerateTrapActivations(context, playingDuel));
  if (state.priorityPlayerId !== state.activePlayerId) return actions;
  if (phaseAllows(state.phase, "summon")) {
    actions.push(...availableSynchroSummons(context, state));
    actions.push(...availableXyzSummons(context, state));
    for (const option of pendulumOptions(context, state)) actions.push(option);
    actions.push(...availableSpecialSummons(context, state));
    actions.push(...availableSummons(context, state));
    actions.push(...availableSpellTrapSets(context, state));
    actions.push(...availableFieldSpellSets(context, state));
    actions.push(...availablePositionChanges(context, state));
    if (context.ruleset.turn.endTurn.allowedFrom.includes(state.phase) &&
        !(state.turnNumber === 1 && passDestination === context.ruleset.turn.endTurn.destination)) {
      actions.push({ type: "end_turn", playerId: state.activePlayerId });
    }
    return actions;
  }
  if (phaseAllows(state.phase, "attack")) actions.push(...availableAttacks(context, state, playingDuel.timeline));
  return actions;
}
