import { advanceBattleStep } from "./advance-battle-step.js";
import { returnBanishedMonsters } from "./return-banished-monsters.js";
import { expirePhaseStats } from "./shared.js";
import { requiredHandDiscards } from "./adjust-hand.js";
import { completeAttackResponse } from "./complete-attack-response.js";
import { advanceDamageTiming } from "./advance-damage-timing.js";
import { applyChainPassRule } from "./chain-pass.js";
import type { PassInput } from "../../domain/input.js";
import { getOpponentPlayerId, type GameState, type PlayingGameState } from "../../domain/state.js";
import type { GameTimeline, EventCause, EventGroupDraft, TimelineTransitionResult } from "../../domain/timeline.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import { endCurrentTurn } from "./turn.js";
import type { RuleContext } from "./context.js";
import { canAdvancePhase, planPhaseProgression } from "./phase-navigation.js";
import { passPriorityExchange } from "../priority-exchange.js";
import { advanceSegoc, isAttackDeclarationTiming } from "../segoc.js";
import { GameRuleError } from "../errors.js";
import { queryMandatoryPhaseObligations } from "../mandatory-phase-action.js";

export function applyPassRule(
  context: RuleContext,
  state: PlayingGameState,
  input: PassInput,
  timeline?: GameTimeline,
): TimelineTransitionResult<GameState> {
  if (state.triggerTiming !== undefined) return passTriggerTiming(context, state, input);
  if (state.quickTiming !== undefined) return passQuickTiming(context, state, input);
  if (state.mandatoryPhaseActionWindow !== undefined) {
    return passMandatoryPhaseHandoff(context, state, input);
  }
  if (state.battleStep === "damage") throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Damage Pass requires an active response window");
  if (input.playerId === state.activePlayerId) {
    const progression = state.phase === "battle" && state.battleStep !== "end"
      ? "next_battle_step" as const : "next_phase" as const;
    if (progression === "next_phase" && !canAdvancePhase(state, planPhaseProgression(context.ruleset, state, "next_phase").destination))
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Cannot enter the Battle Phase this turn");
    const opponentId = getOpponentPlayerId(state.activePlayerId);
    const builder = createRuleTimingBuilder();
    builder.appendEventGroup(createEventGroup([{
      type: "priority_passed", cause: eventCause(input), playerId: input.playerId,
      toPlayerId: opponentId, progression, ...battleContext(state),
    }]));
    builder.closeTimingPoint("priority_passed");
    return {
      value: {
        ...state,
        priorityPlayerId: opponentId,
        pendingProgression: progression,
        completedActionCount: state.completedActionCount + 1,
      },
      timingPoints: builder.takeClosedTimingPoints(),
    };
  }

  const progression = state.pendingProgression;
  if (progression === null) throw new Error("Opponent pass requires pending progression");
  const cause = eventCause(input);
  const activeObligations = queryMandatoryPhaseObligations(context, state, state.activePlayerId);
  const opponentId = getOpponentPlayerId(state.activePlayerId);
  const responsiblePlayerId = activeObligations.length > 0
    ? state.activePlayerId
    : queryMandatoryPhaseObligations(context, state, opponentId).length > 0
      ? opponentId
      : undefined;
  if (responsiblePlayerId !== undefined) {
    const obligations = responsiblePlayerId === state.activePlayerId
      ? activeObligations : queryMandatoryPhaseObligations(context, state, responsiblePlayerId);
    const stage = responsiblePlayerId === state.activePlayerId
      ? "responsible_action" as const : "turn_player_handoff" as const;
    const priorityPlayerId = state.activePlayerId;
    const builder = createRuleTimingBuilder();
    builder.appendEventGroup(createEventGroup([{
      type: "priority_passed", cause, playerId: input.playerId,
      toPlayerId: priorityPlayerId, progression, ...battleContext(state),
    }]));
    builder.appendEventGroup(createEventGroup([{
      type: "mandatory_phase_action_window_opened", cause, progression, ...battleContext(state),
      responsiblePlayerId, priorityPlayerId, stage,
      obligationKinds: [...new Set(obligations.map(({ kind }) => kind))],
    }]));
    builder.closeTimingPoint("priority_passed");
    return {
      value: {
        ...state,
        priorityPlayerId,
        pendingProgression: null,
        mandatoryPhaseActionWindow: { progression, responsiblePlayerId, stage,
          resume: state.phase === "battle" ? "open_battle_step" : "open_phase", ...battleContext(state) },
        completedActionCount: state.completedActionCount + 1,
      },
      timingPoints: builder.takeClosedTimingPoints(),
    };
  }
  const confirmationGroups: readonly EventGroupDraft[] = [
    createEventGroup([{
      type: "priority_passed", cause, playerId: input.playerId,
      toPlayerId: state.activePlayerId, progression, ...battleContext(state),
    }]),
    createEventGroup([{ type: "progression_confirmed", cause, progression, ...battleContext(state) }]),
  ];
  const ready: PlayingGameState = {
    ...state,
    priorityPlayerId: state.activePlayerId,
    pendingProgression: null,
  };
  const advanced = advancePhaseProgression(context, ready, cause, progression, timeline);
  const [first, ...remaining] = advanced.timingPoints;
  const builder = createRuleTimingBuilder();
  confirmationGroups.forEach((group) => builder.appendEventGroup(group));
  if (first !== undefined) first.eventGroups.forEach((group) => builder.appendEventGroup(group));
  builder.closeTimingPoint(first?.closedBy ?? "phase_transition_completed");
  const [confirmed] = builder.takeClosedTimingPoints();
  return {
    value: advanced.value,
    timingPoints: [{ ...first, ...confirmed! }, ...remaining],
  };
}

function passMandatoryPhaseHandoff(
  context: RuleContext,
  state: PlayingGameState,
  input: PassInput,
): TimelineTransitionResult<PlayingGameState> {
  const window = state.mandatoryPhaseActionWindow;
  if (window === undefined || window.stage !== "turn_player_handoff" ||
      input.playerId !== state.activePlayerId) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE",
      "Only the turn player may Pass during mandatory phase-action handoff");
  }
  const obligations = queryMandatoryPhaseObligations(
    context, state, window.responsiblePlayerId,
  );
  if (obligations.length === 0) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE",
      "The mandatory phase-action handoff is stale");
  }
  const cause = eventCause(input);
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "priority_passed", cause, playerId: input.playerId,
    toPlayerId: window.responsiblePlayerId, progression: window.progression, ...battleContext(state),
  }]));
  builder.appendEventGroup(createEventGroup([{
    type: "mandatory_phase_action_window_opened", cause,
    progression: window.progression, ...battleContext(state),
    responsiblePlayerId: window.responsiblePlayerId,
    priorityPlayerId: window.responsiblePlayerId,
    stage: "responsible_action",
    obligationKinds: [...new Set(obligations.map(({ kind }) => kind))],
  }]));
  builder.closeTimingPoint("priority_passed");
  return {
    value: {
      ...state,
      priorityPlayerId: window.responsiblePlayerId,
      mandatoryPhaseActionWindow: { ...window, stage: "responsible_action" },
      completedActionCount: state.completedActionCount + 1,
    },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}

function passTriggerTiming(
  context: RuleContext,
  state: PlayingGameState,
  input: PassInput,
): TimelineTransitionResult<GameState> {
  const timing = state.triggerTiming;
  if (timing === undefined) throw new Error("Trigger timing invariant violated");
  if (timing.pendingTriggerSelection !== undefined ||
      (timing.layer.endsWith("mandatory") && timing.remainingCandidateIds.length > 0)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE",
      "The current trigger layer cannot be passed");
  }
  const cause = eventCause(input);
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "trigger_timing_passed", cause, scopeId: timing.scopeId,
    playerId: input.playerId, layer: timing.layer,
  }]));
  if (state.handAdjustment?.stage === "first_trigger" &&
      timing.layer === "non_turn_player_optional" &&
      state.chainLifecycle?.status !== "chain_building") {
    builder.appendEventGroup(createEventGroup([{
      type: "trigger_timing_completed", cause, scopeId: timing.scopeId,
      triggerCount: 0, next: "hand_adjustment",
    }]));
    builder.closeTimingPoint("priority_passed");
    const { handAdjustment: _adjustment, triggerTiming: _timing,
      triggerScope: _scope, ...ready } = state;
    const ended = endCurrentTurn(context, ready, cause);
    return { value: ended.value,
      timingPoints: [...builder.takeClosedTimingPoints(), ...ended.timingPoints] };
  }
  if (timing.layer === "hidden_optional") {
    const pass = passPriorityExchange(timing.priorityExchange!, input.playerId);
    let next = state;
    if (state.chainLifecycle?.status === "chain_building") {
      const lifecycle = state.chainLifecycle;
      const chainPass = applyChainPassRule(state, { type: "chain_pass", playerId: input.playerId,
        sequenceId: lifecycle.sequenceId, chainNumber: lifecycle.chains.at(-1)!.chainNumber });
      next = chainPass.value;
      for (const point of chainPass.timingPoints) for (const group of point.eventGroups) {
        builder.appendEventGroup(createEventGroup(group.events.map((event) => ({ ...event, cause }))));
      }
    }
    if (pass.status === "transferred") {
      builder.closeTimingPoint("priority_passed");
      return { value: { ...next, priorityPlayerId: pass.exchange.currentResponderId,
        triggerTiming: { ...timing, currentPlayerId: pass.exchange.currentResponderId, priorityExchange: pass.exchange } },
        timingPoints: builder.takeClosedTimingPoints() };
    }
    builder.appendEventGroup(createEventGroup([{ type: "trigger_timing_completed", cause,
      scopeId: timing.scopeId, triggerCount: state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle.chains.length : 0,
      next: state.chainLifecycle?.status === "chain_building" ? "chain_response" : "fast_effect_exchange" }]));
    builder.closeTimingPoint("priority_passed");
    const { triggerTiming: _timing, ...withoutTiming } = next;
    const closed = next.triggerScope?.scopeId === timing.scopeId
      ? omitTriggerScope(withoutTiming)
      : withoutTiming;
    const ready = { ...closed, priorityPlayerId: closed.chainLifecycle?.status === "chain_resolving"
      ? closed.priorityPlayerId : closed.activePlayerId };
    const completedAttack = isAttackDeclarationTiming(state) ? completeAttackResponse(context, ready)
      : { value: ready, timingPoints: [] };
    return { value: completedAttack.value,
      timingPoints: [...builder.takeClosedTimingPoints(), ...completedAttack.timingPoints] };
  }
  {
    const advanced = advanceSegoc(context, state);
    if (advanced.triggerTiming !== undefined) builder.appendEventGroup(createEventGroup([{
      type: "trigger_timing_opened", cause, scopeId: advanced.triggerTiming.scopeId,
      currentPlayerId: advanced.triggerTiming.currentPlayerId, layer: advanced.triggerTiming.layer,
    }]));
    builder.closeTimingPoint("priority_passed");
    return { value: { ...advanced, completedActionCount: state.completedActionCount +
      (timing.remainingCandidateIds.length === 0 ? 0 : 1) },
      timingPoints: builder.takeClosedTimingPoints() };
  }

}

function omitTriggerScope(state: PlayingGameState): PlayingGameState {
  const { triggerScope: _scope, ...rest } = state;
  return rest;
}

function passQuickTiming(
  context: RuleContext,
  state: PlayingGameState,
  input: PassInput,
): TimelineTransitionResult<GameState> {
  const quickTiming = state.quickTiming;
  if (quickTiming === undefined) throw new Error("Quick timing invariant violated");
  const pass = passPriorityExchange(quickTiming.priorityExchange, input.playerId);
  const completed = pass.status === "completed";
  const toPlayerId = completed ? state.activePlayerId : pass.exchange.currentResponderId;
  const cause = eventCause(input);
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "quick_timing_passed", cause, playerId: input.playerId, toPlayerId,
    exchangeCompleted: completed,
  }]));
  if (completed) builder.appendEventGroup(createEventGroup([{
    type: "quick_timing_closed", cause, resume: quickTiming.window.resume === "resume_attack" ? "resume_attack" : "open_game_state",
    priorityPlayerId: state.activePlayerId,
  }]));
  builder.closeTimingPoint("priority_passed");
  if (!completed) return {
    value: { ...state, priorityPlayerId: toPlayerId,
      quickTiming: { ...quickTiming, priorityExchange: pass.exchange },
      completedActionCount: state.completedActionCount + 1 },
    timingPoints: builder.takeClosedTimingPoints(),
  };
  const { quickTiming: _quickTiming, ...openState } = state;
  const completedStep = advanceDamageTiming(context, { ...openState, priorityPlayerId: state.activePlayerId,
    completedActionCount: state.completedActionCount + 1 });
  const attackCompleted = completedStep.value.status === "playing"
    ? completeAttackResponse(context, completedStep.value) : { value: completedStep.value, timingPoints: [] };
  return { value: attackCompleted.value,
    timingPoints: [...builder.takeClosedTimingPoints(), ...completedStep.timingPoints, ...attackCompleted.timingPoints] };
}

function advancePhaseProgression(
  context: RuleContext,
  state: PlayingGameState,
  cause: EventCause,
  intent: "next_phase" | "end_turn" | "next_battle_step",
  timeline?: GameTimeline,
): TimelineTransitionResult<GameState> {
  if (intent === "next_battle_step") {
    return advanceBattleStep(context, { ...state, completedActionCount: state.completedActionCount + 1 }, cause);
  }
  const plan = planPhaseProgression(context.ruleset, state, intent);
  if (!canAdvancePhase(state, plan.destination))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Cannot enter the Battle Phase this turn");
  if (plan.destination === null) {
    const discardCount = requiredHandDiscards(context, state, timeline);
    if (discardCount <= 0) return endCurrentTurn(context, state, cause);
    const builder = createRuleTimingBuilder();
    builder.appendEventGroup(createEventGroup([{
      type: "hand_adjustment_window_opened", cause, playerId: state.activePlayerId,
      discardCount, initial: true,
    }]));
    builder.closeTimingPoint("priority_passed");
    return { value: { ...state,
      handAdjustment: { stage: "selection", initialDiscardCompleted: false,
        chainUsed: false, discardCount },
      completedActionCount: state.completedActionCount + 1,
    }, timingPoints: builder.takeClosedTimingPoints() };
  }
  const phaseEnd = expirePhaseStats(state, "end");
  const { battleStep: _battleStep, ...withoutStep } = phaseEnd.value;
  const active = withoutStep.players[state.activePlayerId];
  const opponent = withoutStep.players[getOpponentPlayerId(state.activePlayerId)];
  const value: PlayingGameState = {
    ...withoutStep,
    ...(plan.destination === "end" && opponent.spellTrapZone.some(c => c?.opponentTurnsRemaining) && {
      players: { ...withoutStep.players, [opponent.id]: { ...opponent,
        spellTrapZone: opponent.spellTrapZone.map(c => c?.opponentTurnsRemaining
          ? { ...c, opponentTurnsRemaining: c.opponentTurnsRemaining - 1 } : c),
      } },
    }),
    ...(plan.destination === "standby" && active.spellTrapZone.some(c => c?.standbyPhasesSinceActivation !== undefined) && {
      players: { ...withoutStep.players, [state.activePlayerId]: { ...active,
        spellTrapZone: active.spellTrapZone.map(c => c?.standbyPhasesSinceActivation === undefined
          ? c : { ...c, standbyPhasesSinceActivation: c.standbyPhasesSinceActivation + 1 }),
      } },
    }),
    ...(plan.destination === "battle" ? { battleStep: "start" as const } : {}),
    phase: plan.destination,
    phaseLifecycle: "open",
    priorityPlayerId: state.activePlayerId,
    pendingProgression: null,
    completedActionCount: state.completedActionCount + 1,
  };
  const phaseStart = expirePhaseStats(value, "start");
  const events: EventGroupDraft[] = [
    ...(state.phase === "battle" ? [createEventGroup([{
      type: "battle_step_ended", cause, turnNumber: state.turnNumber,
      turnPlayerId: state.activePlayerId, phase: "battle", step: "end",
      next: "next_phase", nextPhase: plan.destination,
    }])] : []),
    ...phaseEnd.eventGroups,
    createEventGroup([{ type: "phase_ended", cause, playerId: state.activePlayerId, phase: plan.from }]),
    ...plan.skipped.map((phase) => createEventGroup([{
      type: "phase_skipped" as const, cause, playerId: state.activePlayerId,
      phase, reason: plan.skipReason,
    }])),
    ...phaseStart.eventGroups,
    createEventGroup([{ type: "phase_started", cause, playerId: state.activePlayerId, phase: plan.destination }]),
    createEventGroup([{
      type: "phase_automatic_processed", cause, playerId: state.activePlayerId,
      phase: plan.destination, outcome: "completed", reason: "no_automatic_action",
    }]),
  ];
  if (plan.destination === "battle") events.push(createEventGroup([{
    type: "battle_step_started", cause, turnNumber: state.turnNumber,
    turnPlayerId: state.activePlayerId, phase: "battle", step: "start",
  }]));
  const returned = plan.destination === "end" || plan.destination === "standby"
    ? returnBanishedMonsters(context, phaseStart.value, cause) : undefined;
  if (returned) events.push(...returned.eventGroups);
  const builder = createRuleTimingBuilder();
  events.forEach((group) => builder.appendEventGroup(group));
  builder.closeTimingPoint("phase_transition_completed");
  return { value: returned?.value ?? phaseStart.value, timingPoints: builder.takeClosedTimingPoints() };
}

function battleContext(state: PlayingGameState): { battleStep?: NonNullable<PlayingGameState["battleStep"]> } {
  return state.phase === "battle" ? { battleStep: state.battleStep! } : {};
}
