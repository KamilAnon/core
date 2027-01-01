import { drawAfterProcedure } from "./effects/summon-draw.js";
import { rememberBoundary, replayDeltas, replayMonsters, type ReplayMonsterBaseline, type ReplayMonsterDelta } from "./replay-monster-stats.js";
export type { ReplayMonsterBaseline, ReplayMonsterDelta, ReplayMonsterStats } from "./replay-monster-stats.js";
import { returnBanishedMonsters } from "./rules/return-banished-monsters.js";
import { recordPhaseTriggerFacts } from "./phase-trigger-eligibility.js";
import { needsPostReplacementChoice } from "./available-actions/linked-resolution-choices.js";
import { deckReturnObligation, returnEndPhaseBatch } from "./rules/end-phase-deck-return.js";
import { responseProhibition } from "./responded-source.js";
import { indexCardDefinitions } from "../domain/card-index.js";
import { exchangeWindow, openControllerChoice } from "./effects/exchange-window.js";
import { expireSpell, spellExpiryObligation } from "./rules/spell-expiry.js";
import { expireAcquisition, acquisitionObligation } from "./rules/monster-acquisition.js";
import { controlObligation, returnControl } from "./rules/temporary-control.js";
import { advanceFusionPrefix } from "./effects/material-preview.js";
import { clearOnMonsterArrival } from "./effects/modify-monster-stat.js";
import { FlipChoiceRequired } from "./effects/flip-choice.js";
import { ReplacementRequired, resumeResolutionDecision } from "./effects/counter-replacement.js";
import { applyCounterNegations } from "./effects/counter-negation.js";
import { collectProcedureSummons, collectRuleMoves } from "./effects/continuous-counter-placement.js";
import { advancePaidActivation } from "./paid-activation.js";
import { enumerateActivationsAndActions, pendingWindow } from "./available-actions/coordinator.js";
import { currentPendingEffect, pendingResolutionBindings } from "./pending-effect.js";
import { confirmsHand } from "./effects/card-selection.js";
import { nextResolutionStep, type SummonScenes } from "./effects/resolve-effect.js";
import { meetsActivationCondition } from "./activation-condition.js";
import { assertMonsterStats } from "./monster-stat-validation.js";
import { locateMonsterObject, monsterSlots } from "../domain/monster-zones.js";
import type { ConfirmFusion, MaterialChoices, MaterialDraft } from "../domain/material-decision.js";
import { getDecisionForPlayer, queryMaterialChoicesForPlayer, rejectRawFusionAnswer,
  resolveFusionAnswer, type PlayerDecision } from "./material-decision.js";
import { assertRespondedSourceDelta } from "./responded-source-validation.js";
import { assertEquipDelta, bindStatEquipment } from "./equip.js";
import { assertEffectSourceSendCostDelta } from "./effect-source-send-cost-validation.js";
import { assertMonsterTributeDelta } from "./monster-tribute-validation.js";
import { assertLifePointDelta } from "./life-point-validation.js";
import { assertNegatedSourceDelta } from "./negated-source-validation.js";
import { assertBattlePositionDelta } from "./battle-position-validation.js";
import { collectBattleEndTriggers } from "./damage-end-trigger.js";
import { createRuleActionTriggerScope } from "./trigger-scope.js";
import { collectAfterCalculationTriggers } from "./battle-flip-trigger.js";
import { advanceDamageTiming, answerBattleMaterial } from "./rules/advance-damage-timing.js";
import { assertDamageDelta } from "./damage-validation.js";
import { declineAttack, reselectAttackTarget, bindAttackReselection } from "./rules/attack-replay.js";
import { assertAttackTriggerDelta } from "./trigger-event-binding.js";
import { assessAttack } from "./rules/attack-assessment.js";
import { bindAttackReplayCondition, bindDeclaredAttack, bindDamageRequest, requestDamageEntry, confirmDamageEntry, terminateAttack, attackCause } from "./rules/attack-lifecycle.js";
import { assertAttackDelta } from "./attack-validation.js";
import { assertRitualSummonFacts } from "./ritual-summon-validation.js";
import { assertXyzDelta } from "./xyz-summon-validation.js";
import { assertSynchroDelta } from "./synchro-summon-validation.js";
import { assertProperSummonDelta } from "./proper-summon-delta.js";
import { bindActivationOathInfluences } from "./player-influences.js";
import { specialSummonHistoryQuerySchema, type SpecialSummonHistoryQuery, type SpecialSummonHistoryQueryResult } from "../domain/special-summon-history-query.js";
import { assertExtraDeckSummonFacts, evaluateSpecialSummonHistoryQuery } from "./special-summon-history-query.js";
import { assertInfluenceProvenance, assertPlayerInfluenceDelta } from "./player-influence-validation.js";
import type { ExecutionOptions } from "../domain/execution-options.js";
export type { ExecutionOptions } from "../domain/execution-options.js";
import { activationHistoryQuerySchema, type ActivationHistoryQuery, type ActivationHistoryQueryResult } from "../domain/activation-history-query.js";
import { evaluateActivationHistoryQuery } from "./activation-history-query.js";
import { assertKnownCardDefinitions } from "./history-validation.js";
import type { PlayerView } from "../domain/player-view.js";
import type { PlayerTimeline } from "../domain/player-timeline.js";
import { projectPlayerView } from "./player-view.js";
import { projectTimeline } from "./player-timeline.js";
import type { DuelState } from "../domain/duel-state.js";
import { assertValidDuel } from "./snapshot-validation.js";
import { assertBattleStepDelta, assertActivationContextDelta, assertCardActivationDelta } from "./transition-validation.js";
import { resolutionActionsOf, isActivatedMonsterEffect, trapIndependentEffectById, type CardDatabase, type CardDefinition } from "../domain/card.js";
import type { CardFilter, CardInState } from "../domain/card-filter.js";
import { resolutionAnswersSchema, type PlayerInput } from "../domain/input.js";
import { type GameState, type MandatoryPhaseActionWindow, type PlayerId, type PlayerState, type PlayingGameState } from "../domain/state.js";
import { processEndPhaseRecovery, recoveryObligation } from "./rules/end-phase-recovery.js";
import { standbyMaintenanceObligation, processStandbyMaintenance } from "./rules/standby-maintenance.js";
import { processEndPhaseDestruction, destructionObligation } from "./rules/end-phase-destruction.js";
import { mandatoryPhaseActionKind } from "./mandatory-phase-action.js";
import { appendTimingPoints, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import type { EventCause, TimingPointDraft } from "../domain/timeline.js";
import type { OperationResult, TimingBoundaryReason } from "../domain/timeline.js";
import { fiveMonsterZoneRuleset, type Ruleset } from "../domain/ruleset.js";
import { GameRuleError } from "./errors.js";
import { filterCards } from "./card-filter.js";
import {
  getAvailableActions,
  getAvailableActionsForPlayer,
  resolvePlayerAction,
  type PlayerAction,
  type PlayerActionsResult,
} from "./available-actions.js";
import {
  cardEventReference, commitTimingPointDrafts,
  createEventGroup,
  createRuleTimingBuilder,
  eventCause,
} from "./timeline.js";
import { startPriorityExchange } from "./priority-exchange.js";
import { declareMonsterAttack } from "./rules/attack-monster.js";
import { declarePlayerAttack } from "./rules/attack-player.js";
import { applyActivateSpellRule } from "./rules/activate-spell.js";
import { applyActivateContinuousSpellEffectRule } from "./rules/activate-continuous-spell-effect.js";
import { applyActivateTrapRule } from "./rules/activate-trap.js";
import { applyActivateTrapEffectRule } from "./rules/activate-continuous-trap-effect.js";
import { applyChangePositionRule, validateManualPositionChange } from "./rules/change-position.js";
import { withExecutionOptions, type RuleContext } from "./rules/context.js";
import { applyEndTurnRule } from "./rules/end-turn.js";
import { endCurrentTurn } from "./rules/turn.js";
import { applyAdjustHandRule, requiredHandDiscards } from "./rules/adjust-hand.js";
import { applyPassRule } from "./rules/pass.js";
import { beginPendulum, completePendulum, pendulumOrigins } from "./rules/pendulum-summon.js";
import { withSummonOrigin } from "./card-movement.js";
import { waitingForSummonResponse } from "./rules/summon-eligibility.js";
import { offerOpponentResponse, offerSummonResponse } from "./rules/summon-response.js";
import { applySummonMonsterRule, interruptFieldSummon, completeGeminiSummon, completeNormalSummon } from "./rules/summon-monster.js";
import { completeExtraProcedure } from "./rules/extra-procedure.js";
import { applyXyzSummonRule } from "./rules/xyz-summon.js";
import { applyLinkSummonRule } from "./rules/link-summon.js";
import { applyContactSummonRule } from "./rules/contact-summon.js";
import { applySynchroSummonRule } from "./rules/synchro-summon.js";
import { beginHandProcedure, completeHandProcedure } from "./rules/special-summon-monster.js";
import { applySetSpellTrapRule } from "./rules/set-spell-trap.js";
import { applySetFieldSpellRule } from "./rules/set-field-spell.js";
import { applyActivateMonsterEffectRule } from "./rules/activate-monster-effect.js";
import { bindPendingEffectActivation } from "./pending-effect.js";
import { applyResolvePendingEffectRule } from "./rules/resolve-pending-effect.js";
import { applyChainPassRule } from "./rules/chain-pass.js";
import { appendChain, createInitialChainLifecycle, stateBuildingChain } from "./chain.js";
import { commitOpeningPostActionQuickTiming } from "./quick-timing.js";
import { collectDamageBattleTimingTriggers, collectAttackSelectionTriggers, collectActivationForOccasionTriggers, collectMonsterActivationForOccasionTriggers, commitOpeningOccasionTriggerTiming } from "./occasion-trigger.js";
import { collectWhenTriggers, collectChainWhenTriggers, collectRuleActionWhenTriggers } from "./when-trigger.js";
import { breakOptionalWhenContinuity } from "./trigger-scope.js";
import { decisionTimeTriggerCandidates, decisionTimeTriggerEligibilities } from "./trigger-eligibility.js";
import { applySelectTriggerEffectRule } from "./rules/select-trigger-effect.js";
import { bindCardActivationReservations } from "./rules/card-name-card-activation-usage.js";
import { advanceSegoc, consumeMonsterTrigger, isAttackDeclarationTiming } from "./segoc.js";

interface PrivateTransitionResult {
  readonly beforeSummonEffects?: PlayingGameState;
  readonly state: GameState;
  readonly timingPoints: readonly TimingPoint[];
}

export interface TransitionOptions extends ExecutionOptions {
  readonly captureMonsterStats?: boolean;
}

export interface TransitionResult {
  readonly monsterStatDeltas?: readonly ReplayMonsterDelta[];
  readonly duel: DuelState;
  readonly timingPoints: readonly TimingPoint[];
}

function validatedSuccessor(context: RuleContext, duel: DuelState): DuelState {
  const parsed = assertValidDuel(context, duel);
  // The schema supplies an empty extra deck for legacy scenes. Preserve the
  // original omission so both execution modes return the same state shape.
  const player = (id: PlayerId) => {
    if (duel.state.players[id].extraDeck !== undefined) return parsed.state.players[id];
    const { extraDeck: _, ...legacy } = parsed.state.players[id];
    return legacy;
  };
  return { state: { ...parsed.state, players: { 0: player(0), 1: player(1) } }, timeline: parsed.timeline };
}

/** The sole complete successor is committed here; callers only replace it. */
function commitDuelTransition(
  context: RuleContext, duel: DuelState, input: PlayerInput, inputAudited = false,
): TransitionResult {
  if (!inputAudited && context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  if (duel.state.status === "playing" && duel.state.immediateTribute && input.type !== "summon_monster")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Complete the immediate Tribute Summon first");
  if (duel.state.status === "playing" && duel.state.immediateSynchro && input.type !== "synchro_summon")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Complete the immediate Synchro Summon first");
  if (duel.exchangePrefix || input.type === "resolve_pending_effect") {
    const exchange = exchangeWindow(context, duel)?.advance(input);
    if (exchange?.staged) {
      if (context.executionOptions?.fullValidation) assertValidDuel(context, exchange.staged);
      return { duel: exchange.staged, timingPoints: [] };
    }
    if (exchange) ({ duel, input } = exchange);
    else if (duel.exchangePrefix) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Missing exchange window");
  }
  const stagedPrefix = advanceFusionPrefix(context, duel, input);
  if (stagedPrefix) {
    if (context.executionOptions?.fullValidation) assertValidDuel(context, stagedPrefix);
    return { duel: stagedPrefix, timingPoints: [] };
  }
  const answeringReplacement = !!duel.counterReplacement;
  ({ context, duel, input } = resumeResolutionDecision(context, duel, input));
  if (answeringReplacement && duel.state.status === "playing" && input.type === "resolve_pending_effect" &&
      needsPostReplacementChoice(context, duel.state, duel.timeline, input.resolution)) {
    const staged = openControllerChoice(context, { ...duel, afterReplacement: { resolution: resolutionAnswersSchema.parse(input.resolution),
      answers: context.counterReplacementAnswers!, orders: context.flipChoices ?? [] } });
    if (context.executionOptions?.fullValidation) assertValidDuel(context, staged);
    return { duel: staged, timingPoints: [] };
  }
  const activation = advancePaidActivation(context, duel, input, enumerateActivationsAndActions);
  if (activation?.pending) {
    if (context.executionOptions?.fullValidation) assertValidDuel(context, activation.pending);
    return { duel: activation.pending, timingPoints: [] };
  }
  if (activation) ({ context, duel, input } = activation);
  const scenes: SummonScenes = new Map();
  let transition: PrivateTransitionResult;
  try {
    transition = transitionWithTimeline(withExecutionOptions(context), duel.state, input, duel.timeline, scenes);
  } catch (error) {
    if (!(error instanceof ReplacementRequired || error instanceof FlipChoiceRequired) || duel.state.status !== "playing" ||
        input.type !== "resolve_pending_effect") throw error;
    // Do not lock a malformed or incomplete resolution merely because a controller
    // decision occurred before the rest of its submitted choices were read.
    const pending = duel.state.pendingEffectResolution!;
    if (!context.counterReplacementAnswers) {
      const { effect, currentChain } = currentPendingEffect(context, duel.state, pending, duel.timeline);
      const { resolvingState, args } = pendingResolutionBindings(duel.state, pending, effect, currentChain, duel.timeline);
      if (nextResolutionStep(context, resolvingState, effect, pending.activatingPlayerId, ...args(input.resolution)))
        throw new GameRuleError("INVALID_EFFECT_SELECTION", "Missing resolution choices");
    }
    const selected = resolutionAnswersSchema.safeParse(input.resolution);
    if (!selected.success) throw new GameRuleError("INVALID_EFFECT_SELECTION", "Invalid resolution choices");
    const locked = { resolution: selected.data, answers: context.counterReplacementAnswers ?? [],
      ...(context.flipChoices?.length && { orders: context.flipChoices }) };
    const staged = { state: { ...duel.state, priorityPlayerId: error.playerId }, timeline: duel.timeline,
      ...(error instanceof FlipChoiceRequired ? { flipChoice: { ...locked, kind: error.kind, offer: error.offer } }
        : { counterReplacement: { ...locked, offer: error.offer } }) };
    if (context.executionOptions?.fullValidation) assertValidDuel(context, staged);
    return { duel: staged, timingPoints: [] };
  }
  let produced = transition;
  if (input.type === "resolve_pending_effect") {
    produced = { ...transition, state: bindStatEquipment(context.cardsById, transition.state, transition.timingPoints) };
  } else if (duel.state.status === "playing" && transition.state.status === "playing") {
    produced = collectRuleMoves(context, duel.state, transition.state, transition.timingPoints);
  }
  if (produced.state.status === "playing") produced = applyCounterNegations(context,
    clearOnMonsterArrival(context, produced.state, produced.timingPoints), produced.timingPoints);
  const result = { ...produced, state: produced.state.status === "playing"
    ? bindAttackReplayCondition(recordPhaseTriggerFacts(produced.state, produced.timingPoints), produced.timingPoints) : produced.state };
  // The successor schema checks the entire joined timeline, including event numbering.
  const joined = { state: result.state, timeline: appendTimingPoints(duel.timeline, result.timingPoints) };
  const successor = context.executionOptions?.fullValidation ? validatedSuccessor(context, joined) : joined;
  if (duel.state.status === "playing") {
    for (const point of result.timingPoints) for (const group of point.eventGroups) for (const event of group.events) {
      if (event.type === "player_influence_applied")
        assertInfluenceProvenance(context, successor.timeline, event.playerId, event.influence);
      if (event.type === "trap_activated") {
        const trap = context.cardsById.get(event.card.definitionId);
        if (trap?.cardType === "trap" && trap.trapType !== "continuous" && trap.activationCondition?.type === "own_face_up_race_atk" &&
            !meetsActivationCondition(context, { state: duel.state, timeline: duel.timeline }, event.playerId, trap.activationCondition))
          throw new Error("Trap activation requires the same qualifying monster at submission");
      }
    }
    assertEquipDelta(duel.state, result.timingPoints, result.state, context.cardsById);
    assertBattlePositionDelta(duel.state, result.timingPoints, result.state);
    assertMonsterTributeDelta(context, duel.state, input, result.timingPoints, result.state);
    assertEffectSourceSendCostDelta(context, duel.state, input, result.timingPoints, result.state);
    assertLifePointDelta(duel.state, result.timingPoints, result.state);
    assertDamageDelta(duel.state, result.timingPoints, result.state, context);
    assertAttackDelta(duel.state, input, result.timingPoints, result.state, context, duel.timeline);
    assertAttackTriggerDelta(context, duel.state, result.timingPoints, result.state, duel.timeline);
    assertRitualSummonFacts(context, result.timingPoints, duel.state, successor.timeline);
    const points = successor.timeline.timingPoints.slice(duel.timeline.timingPoints.length);
    const pending = duel.state.status === "playing" ? duel.state.pendingSummon : undefined;
    const before = duel.state.status === "playing" && pending?.method === "pendulum_summon" &&
      pending.members.some(m => m.sourceZone === "extra_deck")
      ? pendulumOrigins(duel.state, pending).players : duel.state.players;
    assertExtraDeckSummonFacts(context, successor.timeline, points, { before, after: result.state.players, scenes });
    // Validate the placement before summon counters and draws, preserving the opened response.
    const transaction = !transition.beforeSummonEffects ? transition.state : transition.state.status === "finished"
      ? transition.beforeSummonEffects : { ...transition.state, players: transition.beforeSummonEffects.players };
    if (input.type === "synchro_summon") assertSynchroDelta(context, duel.state, input, transition.timingPoints, transaction);
    if (input.type === "xyz_summon") assertXyzDelta(context, duel.state, input, transition.timingPoints, transaction);
    assertProperSummonDelta(duel.state, result.timingPoints, result.state);
    assertMonsterStats(context, successor.timeline, result.state, { before: duel.state, points: result.timingPoints });
    assertPlayerInfluenceDelta(duel.state, result.timingPoints, result.state);
    assertActivationContextDelta(duel.state, result.timingPoints);
    assertBattleStepDelta(duel.state, input, result.timingPoints, result.state);
    if (input.type === "resolve_pending_effect") assertRespondedSourceDelta(context, duel.state, result.timingPoints, result.state, input.resolution);
    assertNegatedSourceDelta(context, duel.state, result.timingPoints, result.state, duel.timeline);
    assertCardActivationDelta(duel.state, result.timingPoints, result.state, context);
  }
  const committed = { duel: openControllerChoice(context, successor), timingPoints: result.timingPoints };
  if (!context.replay) return committed;
  // Only the final point includes all successor processing. Earlier points use
  // their own rule boundary, before the next operation changed the board.
  const states = transition.timingPoints.map((point, index, points) => {
    if (index === points.length - 1 || points[index + 1]?.closedBy === "trigger_timing_advanced") return successor.state;
    if (point.closedBy === "priority_passed") return duel.state;
    const state = context.replay!.get(point);
    if (!state) throw new Error("Missing replay boundary for " + point.closedBy);
    return input.type === "resolve_pending_effect"
      ? bindStatEquipment(context.cardsById, state, points.slice(0, index + 1)) : state;
  });
  return { ...committed, monsterStatDeltas: replayDeltas(context.cardsById, duel.state, states, result.timingPoints) };
}

function submitPlayerAction(
  context: RuleContext, duel: DuelState, viewerId: PlayerId, action: PlayerAction | ConfirmFusion,
): TransitionResult {
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  if (action.playerId !== viewerId) {
    throw new GameRuleError("NOT_ACTIVE_PLAYER", "Player action does not belong to the viewer");
  }
  if (action.type === "confirm_fusion")
    return commitDuelTransition(context, duel, resolveFusionAnswer(context, duel, viewerId, action), true);
  if (action.type === "resolve_pending_effect") rejectRawFusionAnswer(context, duel, action);
  return commitDuelTransition(context, duel, resolvePlayerAction(context, duel, action), true);
}

function filterAuthorityCards(context: RuleContext, duel: DuelState, filter: CardFilter): readonly CardInState[] {
  if (context.executionOptions?.fullValidation) assertValidDuel(context, duel);
  return filterCards(context, duel.state, filter);
}

export interface GameEngine {
  readonly getReplayMonsterBaseline: (duel: DuelState) => ReplayMonsterBaseline;
  readonly transitionWithTimeline: (duel: DuelState, input: PlayerInput, options?: TransitionOptions) => TransitionResult;
  readonly getAvailableActions: (duel: DuelState, options?: ExecutionOptions) => readonly PlayerInput[];
  readonly getDecisionForPlayer: (duel: DuelState, viewerId: PlayerId, options?: ExecutionOptions) => PlayerDecision;
  readonly queryMaterialChoicesForPlayer: (duel: DuelState, viewerId: PlayerId, draft: MaterialDraft, options?: ExecutionOptions) => MaterialChoices;
  readonly getAvailableActionsForPlayer: (duel: DuelState, viewerId: PlayerId, options?: ExecutionOptions) => PlayerActionsResult;
  readonly transitionPlayerActionWithTimeline: (duel: DuelState, viewerId: PlayerId, action: PlayerAction | ConfirmFusion, options?: TransitionOptions) => TransitionResult;
  readonly querySpecialSummonHistory: (duel: DuelState, query: SpecialSummonHistoryQuery, options?: ExecutionOptions) => SpecialSummonHistoryQueryResult;
  readonly queryActivationHistory: (duel: DuelState, query: ActivationHistoryQuery, options?: ExecutionOptions) => ActivationHistoryQueryResult;
  readonly filterCards: (duel: DuelState, filter: CardFilter, options?: ExecutionOptions) => readonly CardInState[];
  readonly getPlayerView: (duel: DuelState, viewerId: PlayerId, options?: ExecutionOptions) => PlayerView;
  readonly getPlayerTimeline: (duel: DuelState, viewerId: PlayerId, options?: ExecutionOptions) => PlayerTimeline;
}

/** All authority operations admit the same complete duel. */
export function createGameEngine(cardDatabase: CardDatabase, ruleset: Ruleset = fiveMonsterZoneRuleset): GameEngine {
  const base = { cardsById: indexCardDefinitions(cardDatabase), ruleset };
  const context: RuleContext = { ...base, mandatoryPhaseProcessingRules: [standbyMaintenanceObligation(base), recoveryObligation, destructionObligation(base), controlObligation, acquisitionObligation, spellExpiryObligation, deckReturnObligation] };
  function run(options: TransitionOptions | undefined, submit: (call: RuleContext) => TransitionResult) {
    const call = withExecutionOptions(context, options);
    if (!options?.captureMonsterStats) return submit(call);
    const result = submit({ ...call, replay: new WeakMap() });
    return result.monsterStatDeltas ? result : { ...result, monsterStatDeltas: [] };
  }
  return {
    getReplayMonsterBaseline: duel => ({ throughTimingPointId: duel.timeline.timingPoints.at(-1)?.timingPointId ?? null,
      monsters: replayMonsters(context.cardsById, duel.state) }),
    transitionWithTimeline: (duel, input, options) => run(options, call => commitDuelTransition(call, duel, input)),
    transitionPlayerActionWithTimeline: (duel, viewerId, action, options) =>
      run(options, call => submitPlayerAction(call, duel, viewerId, action)),
    getAvailableActions: (duel, options) => getAvailableActions(withExecutionOptions(context, options), duel),
    getDecisionForPlayer: (duel, viewerId, options) => getDecisionForPlayer(withExecutionOptions(context, options), duel, viewerId),
    queryMaterialChoicesForPlayer: (duel, viewerId, draft, options) =>
      queryMaterialChoicesForPlayer(withExecutionOptions(context, options), duel, viewerId, draft),
    getAvailableActionsForPlayer: (duel, viewerId, options) => getAvailableActionsForPlayer(withExecutionOptions(context, options), duel, viewerId),
    querySpecialSummonHistory: (duel, query, options) => {
      const callContext = withExecutionOptions(context, options);
      if (options?.fullValidation) assertValidDuel(callContext, duel);
      return evaluateSpecialSummonHistoryQuery(callContext, duel.timeline, specialSummonHistoryQuerySchema.parse(query));
    },
    queryActivationHistory: (duel, query, options) => {
      const callContext = withExecutionOptions(context, options);
      if (callContext.executionOptions?.fullValidation) assertValidDuel(callContext, duel);
      const parsed = activationHistoryQuerySchema.parse(query);
      assertKnownCardDefinitions(context, parsed);
      return evaluateActivationHistoryQuery(withExecutionOptions(callContext), duel.timeline, parsed);
    },
    filterCards: (duel, filter, options) => filterAuthorityCards(withExecutionOptions(context, options), duel, filter),
    getPlayerView: (duel, viewerId, options) => {
      if (options?.fullValidation) assertValidDuel(context, duel);
      const sources = duel.exchangePrefix && exchangeWindow(context, duel)?.choice.exchangeSources;
      const choice = revealedChoice(context, duel, viewerId);
      // Keep the pending window and chain metadata while projecting the pre-answer board.
      const state = choice?.visiblePlayers ? { ...duel.state, players: choice.visiblePlayers } : duel.state;
      return projectPlayerView(state, viewerId, options, context.cardsById, sources, choice);
    },
    getPlayerTimeline: (duel, viewerId, options) => { if (options?.fullValidation) assertValidDuel(context, duel); return projectTimeline(duel.timeline, viewerId, options); },
  };
}

/** Only the live decision can expose cards, never a speculative answer branch. */
function revealedChoice(context: RuleContext, duel: DuelState, viewerId: PlayerId) {
  const state = pendingWindow(duel);
  if (!state?.pendingEffectResolution || duel.counterReplacement || duel.afterReplacement || duel.flipChoice || duel.paidActivation) return;
  const pending = state.pendingEffectResolution;
  const { effect, currentChain, effectNegated, applicationFailure, equipUnavailable } =
    currentPendingEffect(context, state, pending, duel.timeline);
  if (effectNegated || applicationFailure || equipUnavailable) return;
  const selections = resolutionActionsOf(effect).flatMap(a =>
    a.actionType === "selection" && a.selection.type === "choose_cards" ? [a.selection] : []);
  if (!selections.some(s => s.chooser !== undefined || s.disclosure === "public" || confirmsHand(s) ||
      s.candidateWindow?.type === "fixed_deck_top" && (s.revealCandidates || s.candidateWindow.reorderRemaining))) return;
  const { resolvingState, args } = pendingResolutionBindings(state, pending, effect, currentChain, duel.timeline);
  const prefix = duel.fusionPrefix?.resolution ?? duel.exchangePrefix?.resolution ?? [];
  const step = nextResolutionStep(context, resolvingState, effect, pending.activatingPlayerId, ...args(prefix));
  if (step?.status !== "choice") return;
  const input = step.options[0]?.[0];
  const publicChoice = input?.type === "choose_cards" &&
    selections.some(s => s.selectionID === input.selectionID && s.disclosure === "public");
  // A private handoff exposes the current board to the chooser alone. Other
  // viewers must not learn whether a hidden draw created any eligible cards.
  const privateChooser = duel.exchangePrefix && step.chooser === viewerId;
  return { ...step, visiblePlayers: publicChoice || privateChooser || step.confirmedHand ? step.state?.players : undefined };
}

function transitionWithTimeline(
  context: RuleContext,
  state: GameState,
  input: PlayerInput,
  timeline: GameTimeline,
  scenes: SummonScenes,
): PrivateTransitionResult {
  if (state.status === "finished") {
    throw new GameRuleError("GAME_ALREADY_FINISHED", "The game has already finished");
  }
  if (state.phaseLifecycle === "automatic") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Automatic phase processing does not accept player input");
  }
  if (input.playerId !== state.priorityPlayerId) {
    throw new GameRuleError(
      "NOT_ACTIVE_PLAYER",
      `Player ${input.playerId} does not hold priority`,
    );
  }
  const prohibited = responseProhibition(context, state);
  if (input.type !== "chain_pass" && input.type !== "pass" && (prohibited === true || prohibited?.(input))) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "This response is prohibited by the card activation");
  }
  if (state.battleContinuation?.materialReplacement && input.type !== "replace_battle_destruction")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Battle replacement is pending");
  if (!!state.banishedReturns !== (input.type === "return_banished"))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Temporary return selection does not match window");
  if (state.turnEndReturns && input.type !== "return_control")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Turn-end placement is pending");
  if (waitingForSummonResponse(state)) {
    if (input.type === "pass") {
      const other = offerOpponentResponse(context, state, timeline);
      return other ? { state: other, timingPoints: [] } : finishPendingSummon(context, state, timeline);
    }
    if (input.type !== "activate_trap" && input.type !== "activate_trap_effect" && input.type !== "activate_monster_effect")
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only Summon responses and Pass are allowed");
  }
  if (state.handAdjustment?.stage === "selection" && input.type !== "adjust_hand") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Hand adjustment requires a discard selection");
  }
  if (state.handAdjustment?.stage === "recheck") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Hand adjustment is being rechecked");
  }
  if (state.attackContext !== undefined && !["pass", "enter_damage_step", "reselect_attack_target", "decline_attack", "chain_pass", "resolve_pending_effect",
      "activate_monster_effect", "activate_spell", "activate_spell_effect", "activate_trap", "activate_trap_effect", "select_trigger_effect"].includes(input.type))
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "A pending attack must complete its response and damage entry");
  if (state.attackContext?.stage === "replay_selection" && input.type !== "reselect_attack_target" && input.type !== "decline_attack")
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Attack replay requires an explicit selection or decline");
  const mandatoryWindow = state.mandatoryPhaseActionWindow;
  const mandatoryAction = mandatoryWindow === undefined
    ? undefined : mandatoryPhaseActionKind(context, { state, timeline }, input);
  if (mandatoryWindow !== undefined) {
    const handoffPass = mandatoryWindow.stage === "turn_player_handoff" && input.type === "pass";
    if (mandatoryAction === undefined && !handoffPass) {
      throw new GameRuleError(
        "ACTION_NOT_ALLOWED_IN_PHASE",
        "Only a currently legal effect activation or registered processing action is allowed",
      );
    }
    if (!handoffPass) {
      const { mandatoryPhaseActionWindow: _window, ...actionState } = state;
      state = actionState;
    }
  }
  if (state.quickTiming !== undefined && input.type !== "pass" &&
      input.type !== "activate_monster_effect" && input.type !== "activate_spell" &&
      input.type !== "activate_trap" && input.type !== "activate_trap_effect") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only quick effects and Pass are allowed in post-action quick timing");
  }
  if (state.triggerTiming !== undefined && input.type !== "select_trigger_effect" && input.type !== "pass" && input.type !== "activate_monster_effect" &&
      input.type !== "activate_spell_effect" && input.type !== "activate_trap_effect" &&
      !(state.triggerTiming.layer === "hidden_optional" && state.triggerTiming.pendingTriggerSelection === undefined &&
        (input.type === "activate_spell" || input.type === "activate_trap"))) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only eligible trigger effects and Pass are allowed during SEGOC");
  }
  if (state.triggerTiming?.layer.endsWith("mandatory") &&
      state.triggerTiming.remainingCandidateIds.length > 0 && input.type === "pass") {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Mandatory trigger layers cannot be passed");
  }

  let nextState: GameState;
  let directTimingPoints: readonly TimingPointDraft[];
  switch (input.type) {
    case "activate_trap_effect": {
      const building = state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle : undefined;
      const result = applyActivateTrapEffectRule(context, state, input, timeline);
      let committed = commitTimingPointDrafts(timeline, result.status === "finished"
        ? result.timingPoints : consumeMandatoryWindow(
          result.timingPoints, mandatoryWindow, mandatoryAction, eventCause(input),
        ));
      if (result.status === "finished") return { state: result.state, timingPoints: committed };
      const bound = bindPendingEffectActivation(result.pending, committed);
      if (bound.effectType !== "trap") throw new Error("Trap activation produced a non-Trap continuation");
      const lifecycle = building === undefined
        ? createInitialChainLifecycle(resumeOpenPhase(state, mandatoryWindow), bound,
            trapEffectSpellSpeed(context, bound))
        : appendChain(building, bound, trapEffectSpellSpeed(context, bound));
      const activationReference = findCommittedEventReference(committed, "trap_effect_activated");
      const stateAfterActivation = state.triggerTiming === undefined
        ? collectPendingMaterials(context, state, result.state, timeline, lifecycle.sequenceId)
        : omitConsumedTriggerScope(result.state);
      const collected = collectActivationForOccasionTriggers(
        state, stateAfterActivation, context.cardsById, lifecycle.sequenceId, input.playerId,
        "trap_effect_activated", activationReference,
      );
      const chainState = stateBuildingChain(collectActivationMovementTriggers(
        context.cardsById, collected, committed, timeline, lifecycle.sequenceId,
      ), lifecycle);
      const triggerState = state.triggerTiming === undefined ? chainState : {
        ...chainState,
        priorityPlayerId: state.triggerTiming.currentPlayerId,
        triggerTiming: { ...state.triggerTiming,
          pendingTriggerSelection: undefined,
          remainingCandidateIds: state.triggerTiming.remainingCandidateIds.filter((id) =>
            id !== state.triggerTiming!.pendingTriggerSelection),
          candidates: state.triggerTiming.candidates.filter((candidate) => !(
            candidate.controllerId === input.playerId && candidate.sourceType === "trap_effect" &&
            candidate.sourceCard.instanceId === input.cardInstanceId && candidate.effectId === input.effectId
          )),
        },
      };
      return continueSegocAfterActivation(context, triggerState, eventCause(input), timeline, committed);
    }
    case "activate_spell_effect": {
      const building = state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle : undefined;
      const result = applyActivateContinuousSpellEffectRule(context, state, input, timeline);
      let committed = commitTimingPointDrafts(timeline, result.status === "finished"
        ? result.timingPoints : consumeMandatoryWindow(
          result.timingPoints, mandatoryWindow, mandatoryAction, eventCause(input),
        ));
      if (result.status === "finished") return { state: result.state, timingPoints: committed };
      const bound = bindPendingEffectActivation(result.pending, committed);
      const lifecycle = building === undefined
        ? createInitialChainLifecycle(resumeOpenPhase(state, mandatoryWindow), bound, 1)
        : appendChain(building, bound, 1);
      const activationReference = findCommittedEventReference(committed, "spell_effect_activated");
      const activated = bindActivationOathInfluences(result.state, committed);
      const stateAfterActivation = state.triggerTiming === undefined
        ? activated : omitConsumedTriggerScope(activated);
      const collected = collectActivationForOccasionTriggers(
        state, stateAfterActivation, context.cardsById, lifecycle.sequenceId, input.playerId,
        "spell_effect_activated", activationReference,
      );
      const chainState = stateBuildingChain(collectActivationMovementTriggers(
        context.cardsById, collected, committed, timeline, lifecycle.sequenceId,
      ), lifecycle);
      const triggerState = state.triggerTiming === undefined ? chainState : {
        ...chainState,
        priorityPlayerId: state.triggerTiming.currentPlayerId,
        triggerTiming: { ...state.triggerTiming,
          pendingTriggerSelection: undefined,
          remainingCandidateIds: state.triggerTiming.remainingCandidateIds.filter((id) =>
            id !== state.triggerTiming!.pendingTriggerSelection),
          candidates: state.triggerTiming.candidates.filter((candidate) => !(
            candidate.controllerId === input.playerId && candidate.sourceType === "spell_effect" &&
            candidate.sourceCard.instanceId === input.cardInstanceId && candidate.effectId === input.effectId
          )),
        },
      };
      return continueSegocAfterActivation(
        context, triggerState, eventCause(input), timeline, committed,
      );
    }
    case "activate_monster_effect": {
      const building = state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle
        : undefined;
      if (building !== undefined && state.triggerTiming === undefined) {
        const source = [...state.players[input.playerId].hand, ...state.players[input.playerId].graveyard,
          ...monsterSlots(state.players[input.playerId]).filter((card) => card !== null)]
          .find(({ instanceId }) => instanceId === input.monsterId);
        const definition = source === undefined ? undefined : context.cardsById.get(input.acquiredDefinitionId ?? source.definitionId);
        const effect = definition?.cardType === "monster" && definition.monsterTraits.includes("effect")
          ? (definition.effects ?? []).find(({ effectId }) => effectId === input.effectId)
          : undefined;
        if (effect === undefined || !isActivatedMonsterEffect(effect) ||
            effect.activationType !== "quick" || effect.spellSpeed < building.chains.at(-1)!.spellSpeed) {
          throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Effect cannot respond to the current Chain");
        }
      }
      if (state.quickTiming !== undefined) {
        const source = [...state.players[input.playerId].hand, ...state.players[input.playerId].graveyard,
          ...monsterSlots(state.players[input.playerId]).filter((card) => card !== null)]
          .find(({ instanceId }) => instanceId === input.monsterId);
        const definition = source === undefined ? undefined : context.cardsById.get(input.acquiredDefinitionId ?? source.definitionId);
        const effect = definition?.cardType === "monster" && definition.monsterTraits.includes("effect")
          ? (definition.effects ?? []).find(({ effectId }) => effectId === input.effectId) : undefined;
        if (effect === undefined || !isActivatedMonsterEffect(effect) ||
            effect.activationType !== "quick" || effect.spellSpeed < 2) {
          throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Only Spell Speed 2 effects are allowed in quick timing");
        }
      }
      const result = applyActivateMonsterEffectRule(context, state, input, timeline);
      const committed = commitTimingPointDrafts(timeline, result.status === "finished"
        ? result.timingPoints : consumeMandatoryWindow(
          result.timingPoints, mandatoryWindow, mandatoryAction, eventCause(input),
        ));
      if (result.status === "finished") return { state: result.state, timingPoints: committed };
      const bound = bindPendingEffectActivation(result.pending, committed);
      if (bound.effectType !== "monster") {
        throw new Error("Monster activation produced a non-monster continuation");
      }
      const lifecycle = building === undefined
        ? createInitialChainLifecycle(resumeOpenPhase(state, mandatoryWindow, result.phasePassCancelled), bound,
            monsterEffectSpellSpeed(context, bound))
        : appendChain(building, bound, monsterEffectSpellSpeed(context, bound));
      const activationReference = findCommittedEventReference(committed, "monster_effect_activated");
      const activated = bindActivationOathInfluences(result.state, committed);
      const stateAfterActivation = state.triggerTiming === undefined
        ? collectPendingMaterials(context, state, activated, timeline, lifecycle.sequenceId)
        : omitConsumedTriggerScope(activated);
      const collected = collectMonsterActivationForOccasionTriggers(
        state, stateAfterActivation, context.cardsById, lifecycle.sequenceId, input.playerId, activationReference,
      );
      const chainState = stateBuildingChain(collectActivationMovementTriggers(
        context.cardsById, collected, committed, timeline, lifecycle.sequenceId,
      ), lifecycle);
      const triggerState = state.triggerTiming === undefined ? chainState : {
          ...chainState,
          priorityPlayerId: state.triggerTiming.currentPlayerId,
          triggerTiming: consumeMonsterTrigger(context, state.triggerTiming),
        };
      return continueSegocAfterActivation(
        context, triggerState, eventCause(input), timeline, committed,
      );
    }
    case "activate_spell": {
      const building = state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle
        : undefined;
      const result = applyActivateSpellRule(context, { state, timeline }, input);
      const committed = commitTimingPointDrafts(timeline, result.status === "finished"
        ? result.timingPoints : consumeMandatoryWindow(
          result.timingPoints, mandatoryWindow, mandatoryAction, eventCause(input),
        ));
      if (result.status === "finished") return { state: result.state, timingPoints: committed };
      const bound = bindPendingEffectActivation(result.pending, committed);
      const lifecycle = building === undefined
        ? createInitialChainLifecycle(resumeOpenPhase(state, mandatoryWindow), bound, result.spellSpeed)
        : appendChain(building, bound, 2);
      const activationReference = findCommittedEventReference(committed, "spell_activated");
      const reserved = bindActivationOathInfluences(bindCardActivationReservations(result.state, committed), committed);
      const collected = collectActivationForOccasionTriggers(
        state, state.triggerTiming === undefined ? reserved : omitConsumedTriggerScope(reserved), context.cardsById, lifecycle.sequenceId, input.playerId,
        "spell_activated", activationReference,
      );
      return continueSegocAfterActivation(context, stateBuildingChain(collectActivationMovementTriggers(
        context.cardsById, collected, committed, timeline, lifecycle.sequenceId,
      ), lifecycle),
        eventCause(input), timeline, committed);
    }
    case "activate_trap": {
      const building = state.chainLifecycle?.status === "chain_building"
        ? state.chainLifecycle : undefined;
      const result = applyActivateTrapRule(context, { state, timeline }, input);
      const committed = commitTimingPointDrafts(timeline, result.status === "finished"
        ? result.timingPoints : consumeMandatoryWindow(
          result.timingPoints, mandatoryWindow, mandatoryAction, eventCause(input),
        ));
      if (result.status === "finished") return { state: result.state, timingPoints: committed };
      const bound = bindPendingEffectActivation(result.pending, committed);
      const lifecycle = building === undefined
        ? createInitialChainLifecycle(resumeOpenPhase(state, mandatoryWindow), bound, result.spellSpeed)
        : appendChain(building, bound, result.spellSpeed);
      const activationReference = findCommittedEventReference(committed, "trap_activated");
      const activated = collectPendingMaterials(context, state, result.state, timeline, lifecycle.sequenceId);
      const reserved = bindActivationOathInfluences(bindCardActivationReservations(activated, committed), committed);
      const collected = collectActivationForOccasionTriggers(
        state, state.triggerTiming === undefined ? reserved : omitConsumedTriggerScope(reserved),
        context.cardsById, lifecycle.sequenceId, input.playerId,
        "trap_activated", activationReference,
      );
      return continueSegocAfterActivation(context, stateBuildingChain(collectActivationMovementTriggers(
        context.cardsById, collected, committed, timeline, lifecycle.sequenceId,
      ), lifecycle),
        eventCause(input), timeline, committed);
    }
    case "set_spell_trap": {
      const result = applySetSpellTrapRule(context, state, input);
      const timingPoints = closeOperation(result, "action_completed");
      return commitOpeningPostActionQuickTiming(result.value, timingPoints, timeline, "card_set");
    }
    case "set_field_spell": {
      const result = applySetFieldSpellRule(context, state, input);
      return commitOpeningPostActionQuickTiming(
        result.value, result.timingPoints, timeline, "card_set",
      );
    }
    case "resolve_pending_effect": {
      const result = applyResolvePendingEffectRule(context, state, input, timeline, scenes);
      rememberBoundary(context, result.timingPoints.at(-1), result.state);
      if (state.chainLifecycle?.status === "chain_resolving" && result.state.status === "playing") {
        if (state.handAdjustment?.stage === "chain") {
          const { triggerScope: _scope, triggerTiming: _timing, ...withoutTriggers } = result.state;
          const chainContinues = result.state.chainLifecycle?.status === "chain_resolving";
          if (chainContinues) {
            nextState = withoutTriggers;
            directTimingPoints = result.timingPoints;
          } else {
            const lastEvent = result.timingPoints.at(-1)?.eventGroups.at(-1)?.events.at(-1);
            if (lastEvent?.type !== "chain_ended") {
              throw new Error("Hand adjustment Chain must end before rechecking the hand");
            }
            const checked = finishHandAdjustment(context, timeline, {
              ...withoutTriggers,
              priorityPlayerId: withoutTriggers.activePlayerId,
              handAdjustment: { ...state.handAdjustment, stage: "recheck" },
            }, lastEvent.cause, result.timingPoints);
            nextState = checked.value;
            directTimingPoints = checked.timingPoints;
          }
          break;
        }
        const collectedScope = collectSegmentedChainWhenTriggers(
          context.cardsById, state.chainLifecycle.sequenceId, result.state.triggerScope,
          result.timingPoints, result.resolutionSegmentTimingPointIndices, timeline, state, result.opponentAtDamage,
        );
        // Advancement has already skipped negated activations; only a remaining real Link is a boundary.
        const chainContinues = result.state.chainLifecycle?.status === "chain_resolving";
        const maintainedScope = collectedScope === undefined ? undefined
          : chainContinues ? breakOptionalWhenContinuity(collectedScope) : collectedScope;
        const collectedState = interruptFieldSummon(context, maintainedScope === undefined
          ? omitTriggerScope(result.state)
          : { ...result.state, triggerScope: maintainedScope }, result.timingPoints);
        if (collectedState.immediateTribute || collectedState.immediateSynchro)
          return { state: collectedState, timingPoints: commitTimingPointDrafts(timeline, result.timingPoints) };
        if (!chainContinues) {
          if (collectedState.pendingSummon)
            return finishPendingSummon(context, collectedState, timeline, result.timingPoints, state.chainLifecycle.sequenceId);
          if (collectedState.battleContinuation?.timing === "calculation" &&
              collectedState.battleContinuation.firstOpportunity === "consumed" &&
              (collectedState.triggerScope?.eligibilities.length ?? 0) === 0) {
            const progressed = advanceDamageTiming(context, collectedState);
            const drafts = [...result.timingPoints, ...progressed.timingPoints];
            return progressed.value.status === "playing"
              ? openDamageBoundary(context, progressed.value, drafts, timeline)
              : { state: progressed.value, timingPoints: commitTimingPointDrafts(timeline, drafts) };
          }
          return commitOpeningOccasionTriggerTiming(context, collectedState, result.timingPoints, timeline);
        }
        nextState = collectedState;
        directTimingPoints = result.timingPoints;
        break;
      }
      nextState = result.state;
      directTimingPoints = result.timingPoints;
      break;
    }
    case "summon_monster": {
      const result = applySummonMonsterRule(context, state, input, timeline);
      if (result.value.pendingSummon) return { state: result.value,
        timingPoints: commitTimingPointDrafts(timeline, closeOperation(result, "action_completed")) };
      nextState = result.value;
      directTimingPoints = closeOperation(result, "summon_completed");
      if (nextState.status === "playing") {
        ({ value: nextState, timingPoints: directTimingPoints } = collectProcedureSummons(context, nextState, directTimingPoints));
        if (nextState.chainLifecycle?.status === "chain_resolving") {
          const scope = collectChainWhenTriggers(context.cardsById, nextState.chainLifecycle.sequenceId,
            nextState.triggerScope, directTimingPoints, timeline, [], nextState);
          return { state: scope ? { ...nextState, triggerScope: breakOptionalWhenContinuity(scope) } : nextState,
            timingPoints: commitTimingPointDrafts(timeline, directTimingPoints) };
        }
        const scoped = collectRuleActionTriggerState(
          context, nextState, `rule-action:summon:${state.completedActionCount + 1}`,
          directTimingPoints, timeline, false,
        );
        return commitOpeningOccasionTriggerTiming(context, scoped, directTimingPoints, timeline);
      }
      break;
    }
    case "link_summon":
    case "contact_summon":
    case "xyz_summon":
    case "synchro_summon": {
      const procedureResult = input.type === "link_summon"
        ? applyLinkSummonRule(context, state, input, timeline) : input.type === "contact_summon"
        ? applyContactSummonRule(context, state, input, timeline) : input.type === "xyz_summon"
        ? applyXyzSummonRule(context, state, input, timeline) : applySynchroSummonRule(context, state, input, timeline);
      if (procedureResult.value.pendingSummon) return { state: procedureResult.value,
        timingPoints: commitTimingPointDrafts(timeline, procedureResult.timingPoints) };
      const { value, timingPoints } = drawAfterProcedure(
        collectProcedureSummons(context, procedureResult.value, procedureResult.timingPoints));
      if (value.status === "finished") return { state: value, beforeSummonEffects: procedureResult.value,
        timingPoints: commitTimingPointDrafts(timeline, timingPoints) };
      if (value.chainLifecycle?.status === "chain_resolving") {
        const scope = collectChainWhenTriggers(context.cardsById, value.chainLifecycle.sequenceId,
          value.triggerScope, timingPoints, timeline, [], value);
        return { state: scope ? { ...value, triggerScope: breakOptionalWhenContinuity(scope) } : value,
          beforeSummonEffects: procedureResult.value,
          timingPoints: commitTimingPointDrafts(timeline, timingPoints) };
      }
      const procedure = input.type === "link_summon" ? "link" : input.type === "contact_summon" ? "contact" : input.type === "xyz_summon" ? "xyz" : "synchro";
      const scoped = collectRuleActionTriggerState(context, value,
        `rule-action:${procedure}:${value.completedActionCount}`, timingPoints, timeline, false);
      const opened = scoped.triggerScope && decisionTimeTriggerEligibilities(context, scoped, scoped.triggerScope, timeline).length > 0
        ? commitOpeningOccasionTriggerTiming(context, scoped, timingPoints, timeline)
        : commitOpeningPostActionQuickTiming(omitTriggerScope(scoped), timingPoints, timeline, "monster_special_summoned");
      return value === procedureResult.value ? opened : { ...opened, beforeSummonEffects: procedureResult.value };
    }
    case "special_summon_monster":
    case "pendulum_summon": {
      const { prepared, attempt, payment } = input.type === "pendulum_summon"
        ? { ...beginPendulum(context, state, input), payment: undefined }
        : beginHandProcedure(context, state, input, timeline.timingPoints.length);
      const paymentDrafts = payment ? closeOperation(payment, "action_completed") : [];
      rememberBoundary(context, paymentDrafts.at(-1), prepared);
      const points = payment ? commitTimingPointDrafts(timeline, paymentDrafts) : [];
      const paidTimeline = payment ? { ...timeline, timingPoints: [...timeline.timingPoints, ...points] } : timeline;
      const waiting = offerSummonResponse(context, prepared, paidTimeline, attempt);
      if (waiting) return { state: waiting, timingPoints: points };
      const result = finishPendingSummon(context, { ...prepared, pendingSummon: attempt }, paidTimeline);
      return payment ? { ...result, timingPoints: [...points, ...result.timingPoints] } : result;
    }
    case "enter_damage_step": {
      const requested = requestDamageEntry(state, input.playerId, eventCause(input));
      const committed = commitTimingPointDrafts(timeline, closeOperation(requested, "damage_entry_requested"));
      return { state: bindDamageRequest(requested.value, committed), timingPoints: committed };
    }
    case "attack_monster":
      return commitAttackDeclaration(context, state, declareMonsterAttack(context, state, input, timeline), timeline);
    case "attack_player":
      return commitAttackDeclaration(context, state, declarePlayerAttack(context, state, input, timeline), timeline);
    case "return_banished": {
      const result = returnBanishedMonsters(context, { ...state,
        banishedReturns: [...state.banishedReturns!, input] }, eventCause(input));
      nextState = { ...result.value, completedActionCount: state.completedActionCount + 1 };
      directTimingPoints = result.eventGroups.length ? closeOperation(result, "action_completed") : [];
      break;
    }
    case "return_end_phase_batch":
    case "expire_spell":
    case "expire_monster_acquisition":
    case "return_control":
    case "process_standby_maintenance":
    case "process_end_phase_recovery":
    case "process_end_phase_destruction": {
      if (input.type === "return_control" && state.turnEndReturns) {
        const result = endCurrentTurn(context, { ...state, turnEndReturns: [...state.turnEndReturns, input] }, eventCause(input));
        nextState = result.value;
        directTimingPoints = result.timingPoints;
        break;
      }
      const result = input.type === "return_end_phase_batch" ? returnEndPhaseBatch(context, state, input)
        : input.type === "expire_spell" ? expireSpell(context, state, input)
        : input.type === "expire_monster_acquisition" ? expireAcquisition(state, input) : input.type === "return_control"
        ? returnControl(context, state, input) : input.type === "process_end_phase_recovery"
        ? processEndPhaseRecovery(state, input) : input.type === "process_standby_maintenance"
        ? processStandbyMaintenance(context, state, input) : processEndPhaseDestruction(context, state, input);
      directTimingPoints = consumeMandatoryWindow(closeOperation(result, "action_completed"),
        mandatoryWindow, mandatoryAction, eventCause(input));
      if (result.value.status === "finished")
        return { state: result.value, timingPoints: commitTimingPointDrafts(timeline, directTimingPoints) };
      if (input.type === "return_control" && input.zoneIndex !== undefined)
        return commitOpeningPostActionQuickTiming(result.value, directTimingPoints, timeline);
      const scoped = collectRuleActionTriggerState(context, result.value,
        `rule-action:destruction:${result.value.completedActionCount}`, directTimingPoints, timeline, false);
      return scoped.triggerScope && decisionTimeTriggerEligibilities(context, scoped, scoped.triggerScope, timeline).length > 0
        ? commitOpeningOccasionTriggerTiming(context, scoped, directTimingPoints, timeline)
        : commitOpeningPostActionQuickTiming(omitTriggerScope(scoped), directTimingPoints, timeline);
    }
    case "change_position": {
      const validated = validateManualPositionChange(state, input, context);
      const { monster, zoneIndex } = validated;
      if (monster.position === "face_down_defense") {
        const waiting = offerSummonResponse(context, state, timeline, {
          method: "flip", card: cardEventReference(monster), zoneIndex,
        });
        if (waiting) return { state: waiting, timingPoints: [] };
      }
      const result = applyChangePositionRule(context, state, input, validated);
      nextState = result.value;
      directTimingPoints = closeOperation(result, "action_completed");
      if (nextState.status === "playing") {
        const scoped = collectRuleActionTriggerState(context, nextState,
          `rule-action:position:${state.completedActionCount + 1}`, directTimingPoints, timeline, false);
        return (scoped.triggerScope?.eligibilities.length ?? 0) > 0
          ? commitOpeningOccasionTriggerTiming(context, scoped, directTimingPoints, timeline)
          : commitOpeningPostActionQuickTiming(omitTriggerScope(scoped), directTimingPoints, timeline);
      }
      break;
    }
    case "end_turn": {
      const result = applyEndTurnRule(context, state, input);
      nextState = result.value;
      directTimingPoints = result.timingPoints;
      break;
    }
    case "adjust_hand":
      {
        const result = applyAdjustHandRule(context, state, input, timeline);
        if (result.value.handAdjustment?.stage === "first_trigger") {
          const scope = collectRuleActionWhenTriggers(context.cardsById,
            `hand-adjustment:${state.turnNumber}:${state.completedActionCount}`,
            result.timingPoints, timeline, state);
          if (scope === undefined) throw new Error("Hand adjustment requires a trigger scope");
          return commitOpeningOccasionTriggerTiming(context, {
            ...result.value,
            triggerScope: { ...scope,
              eligibilities: scope.eligibilities.filter((entry) => entry.sourceZone !== "hand") },
          }, result.timingPoints, timeline);
        }
        nextState = result.value;
        directTimingPoints = result.timingPoints;
        if (result.value.handAdjustment?.stage === "recheck") {
          const checked = finishHandAdjustment(context, timeline, result.value,
            eventCause(input), result.timingPoints);
          nextState = checked.value;
          directTimingPoints = checked.timingPoints;
        }
        break;
      }
    case "pass": {
      if (state.attackContext?.stage === "damage_confirmation") {
        const attack = state.attackContext;
        const assessment = assessAttack(attack, state, context);
        if (assessment.kind === "terminate") {
          const terminated = terminateAttack(state, assessment);
          nextState = terminated.value;
          directTimingPoints = closeOperation(terminated, "attack_response_completed");
          break;
        }
        if (assessment.kind === "replay") throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Replay must be selected before damage entry");
        const entered = confirmDamageEntry(state, input.playerId, eventCause(input));
        nextState = entered.value;
        directTimingPoints = closeOperation(entered, "battle_step_transition_completed");
        if (nextState.status === "playing") {
          const scoped = { ...nextState, triggerScope: collectDamageBattleTimingTriggers(context, nextState,
            commitTimingPointDrafts(timeline, directTimingPoints)) };
          if ((scoped.triggerScope?.eligibilities.length ?? 0) > 0)
            return commitOpeningOccasionTriggerTiming(context, scoped, directTimingPoints, timeline);
          return commitOpeningPostActionQuickTiming(nextState, directTimingPoints, timeline);
        }
        break;
      }
      if (state.attackContext !== undefined && state.quickTiming === undefined && state.triggerTiming === undefined)
        throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "A continuing attack requires an explicit damage entry request");
      const result = applyPassRule(context, state, input, timeline);
      if (result.value.status === "playing" && result.value.battleContinuation !== undefined &&
          result.timingPoints.some(point => point.eventGroups.some(group => group.events.some(event => event.type === "damage_timing_started")))) {
        return openDamageBoundary(context, result.value, result.timingPoints, timeline);
      }
      if (state.triggerTiming !== undefined && state.handAdjustment === undefined &&
          !isAttackDeclarationTiming(state) &&
          result.value.status === "playing" &&
          result.value.triggerTiming === undefined &&
          (result.value.chainLifecycle === undefined || result.value.chainLifecycle.status === "idle")) {
        if (result.value.battleContinuation?.timing === "calculation" && result.value.battleContinuation.firstOpportunity === "consumed") {
          const progressed = advanceDamageTiming(context, result.value);
          const drafts = [...result.timingPoints, ...progressed.timingPoints];
          return progressed.value.status === "playing" ? openDamageBoundary(context, progressed.value, drafts, timeline)
            : { state: progressed.value, timingPoints: commitTimingPointDrafts(timeline, drafts) };
        }
        return commitOpeningPostActionQuickTiming(
          result.value, result.timingPoints, timeline, "trigger_timing_completed",
        );
      }
      nextState = result.value;
      directTimingPoints = result.timingPoints;
      break;
    }
    case "chain_pass": {
      const result = applyChainPassRule(state, input);
      nextState = result.value;
      directTimingPoints = result.timingPoints;
      break;
    }
    case "select_trigger_effect":
      nextState = applySelectTriggerEffectRule(context, state, input);
      directTimingPoints = [];
      break;
    case "replace_battle_destruction": {
      const progressed = answerBattleMaterial(context, state, input);
      return progressed.value.status === "playing"
        ? openDamageBoundary(context, progressed.value, progressed.timingPoints, timeline)
        : { state: progressed.value, timingPoints: commitTimingPointDrafts(timeline, progressed.timingPoints) };
    }
    case "reselect_attack_target": {
      const selected = reselectAttackTarget(context, state, input);
      const drafts = closeOperation(selected, "attack_target_reselected");
      const committed = commitTimingPointDrafts(timeline, drafts);
      const bound = bindAttackReselection(selected.value, committed);
      const triggerScope = collectAttackSelectionTriggers(context, state, committed);
      return triggerScope.eligibilities.length
        ? commitOpeningOccasionTriggerTiming(context, { ...bound, triggerScope }, drafts, timeline)
        : commitOpeningPostActionQuickTiming(bound, drafts, timeline, "attack_target_reselected");
    }
    case "decline_attack": {
      const declined = declineAttack(context, state, input);
      nextState = declined.value;
      directTimingPoints = closeOperation(declined, "attack_replay_declined");
      break;
    }
    default:
      return assertNever(input);
  }
  if ((input.type === "pass" || input.type === "return_control") && nextState.status === "playing" && directTimingPoints.some((point) =>
      point.eventGroups.some((group) => group.events.some((event) => event.type === "card_drawn")))) {
    const scoped = collectRuleActionTriggerState(context, nextState,
      `rule-action:draw:${nextState.turnNumber}`, directTimingPoints, timeline, false);
    if ((scoped.triggerScope?.eligibilities.length ?? 0) > 0) {
      return commitOpeningOccasionTriggerTiming(context, scoped, directTimingPoints, timeline);
    }
  }
  return {
    state: nextState,
    timingPoints: commitTimingPointDrafts(
      timeline,
      directTimingPoints,
    ),
  };
}

function commitAttackDeclaration(context: RuleContext, before: PlayingGameState,
  declaration: OperationResult<PlayingGameState>, timeline: GameTimeline): PrivateTransitionResult {
  const drafts = closeOperation(declaration, "attack_declared");
  const committed = commitTimingPointDrafts(timeline, drafts);
  const bound = bindDeclaredAttack(declaration.value, committed, context);
  const triggerScope = collectAttackSelectionTriggers(context, before, committed);
  return commitOpeningOccasionTriggerTiming(context, { ...bound, triggerScope }, drafts, timeline);
}

function finishHandAdjustment(
  context: RuleContext,
  timeline: GameTimeline,
  state: PlayingGameState,
  cause: EventCause,
  preceding: readonly TimingPointDraft[],
): { readonly value: GameState; readonly timingPoints: readonly TimingPointDraft[] } {
  const adjustment = state.handAdjustment;
  if (adjustment?.stage !== "recheck") throw new Error("Hand adjustment recheck is required");
  const discardCount = requiredHandDiscards(context, state, timeline, preceding);
  if (discardCount > 0) {
    const last = preceding.at(-1);
    if (last === undefined) throw new Error("Hand adjustment recheck requires an observable boundary");
    return { value: { ...state, handAdjustment: { ...adjustment,
      stage: "selection", discardCount } },
      timingPoints: [...preceding.slice(0, -1), { ...last,
        eventGroups: [...last.eventGroups, createEventGroup([{
          type: "hand_adjustment_window_opened", cause,
          playerId: state.activePlayerId, discardCount, initial: false,
        }])] }],
    };
  }
  rememberBoundary(context, preceding.at(-1), state);
  const { handAdjustment: _adjustment, ...ready } = state;
  const ended = endCurrentTurn(context, ready, cause);
  return { value: ended.value,
    timingPoints: [...preceding, ...ended.timingPoints] };
}

function consumeMandatoryWindow(
  drafts: readonly TimingPointDraft[],
  window: MandatoryPhaseActionWindow | undefined,
  actionKind: "activation" | "processing" | undefined,
  cause: EventCause,
): readonly TimingPointDraft[] {
  if (window === undefined || actionKind === undefined) return drafts;
  const last = drafts.at(-1);
  if (last === undefined) throw new Error("Mandatory phase action requires an observable timing point");
  const lastGroup = last.eventGroups.at(-1);
  if (lastGroup === undefined) throw new Error("Mandatory phase action requires an observable event group");
  // Activation rules receive the state with the mandatory window already removed.
  const cancellation = window.battleStep !== undefined && actionKind === "activation" ? [createEventGroup([{
    type: "progression_cancelled", cause, progression: window.progression,
    battleStep: window.battleStep, reason: "action_activated",
  }])] : [];
  return [...drafts.slice(0, -1), {
    ...last,
    eventGroups: [...last.eventGroups.slice(0, -1), ...cancellation, createEventGroup([
      ...lastGroup.events,
      {
        type: "mandatory_phase_action_window_consumed",
        cause,
        progression: window.progression,
      responsiblePlayerId: window.responsiblePlayerId,
      stage: window.stage,
        actionKind,
        resume: window.resume,
        ...(window.battleStep === undefined ? {} : { battleStep: window.battleStep }),
      },
    ])],
  }];
}

function collectPendingMaterials(context: RuleContext, before: PlayingGameState, after: PlayingGameState,
  timeline: GameTimeline, sequenceId: string) {
  if (!before.pendingSummon || !waitingForSummonResponse(before)) return after;
  // A response to the immediate procedure starts a new Chain before triggers can be offered.
  if (after.triggerScope?.type === "chain_sequence")
    after = { ...after, triggerScope: { ...breakOptionalWhenContinuity(after.triggerScope),
      type: "chain_sequence", sequenceId } };
  const start = pendingMaterialStart(before.pendingSummon);
  return start === undefined ? after : collectActivationMovementTriggers(context.cardsById, after,
    timeline.timingPoints.slice(start), { ...timeline, timingPoints: timeline.timingPoints.slice(0, start) }, sequenceId);
}

function pendingMaterialStart(attempt: NonNullable<PlayingGameState["pendingSummon"]>) {
  if (attempt.method === "special_summon_monster") return attempt.paymentPoint;
  return attempt.method === "normal" ? attempt.tributePoint : "materialPoint" in attempt ? attempt.materialPoint : undefined;
}

function finishPendingSummon(context: RuleContext, state: PlayingGameState, timeline: GameTimeline,
  prefix: readonly TimingPointDraft[] = [], sequenceId?: string): PrivateTransitionResult {
  const { pendingSummon: attempt, ...rest } = state;
  if (!attempt) throw Error("Missing pending Summon");
  const playerId = state.activePlayerId;
  const resumed = { ...rest, priorityPlayerId: playerId };
  const complete = () => {
    if (attempt.method === "flip") {
      const { playerId: controller, zoneIndex, monster } = locateMonsterObject(resumed.players, attempt.card)!;
      const player = resumed.players[controller];
      return applyChangePositionRule(context, resumed, {
        type: "change_position", playerId, monsterId: attempt.card.instanceId,
      }, { player, zoneIndex, monster: { ...monster, position: "face_down_defense" } });
    }
    if (attempt.method === "special_summon_monster") return completeHandProcedure(context, resumed, attempt);
    if (attempt.method === "pendulum_summon") return completePendulum(resumed, attempt);
    if (attempt.method !== "normal") return completeExtraProcedure(context, resumed, attempt);
    if (attempt.handIndex === undefined) return completeGeminiSummon(context, resumed, attempt);
    const origin = withSummonOrigin(resumed.players, playerId, attempt.card, attempt.handIndex);
    return completeNormalSummon(context, { ...resumed, players: origin.players }, {
      type: "summon_monster", playerId, cardInstanceId: attempt.card.instanceId,
      zoneIndex: attempt.zoneIndex, position: attempt.position, tributeIds: [],
    }, attempt.card, origin.zoneIndex, attempt.provenance);
  };
  const completed = complete();
  const result = drawAfterProcedure(collectProcedureSummons(context, completed.value,
    closeOperation(completed, attempt.method === "flip" ? "action_completed" : "summon_completed")));
  const success = result.timingPoints;
  const drafts = [...prefix, ...success];
  if (result.value.status === "finished") return { state: result.value, timingPoints: commitTimingPointDrafts(timeline, drafts) };
  const start = pendingMaterialStart(attempt);
  const scope = sequenceId
    ? collectChainWhenTriggers(context.cardsById, sequenceId, state.triggerScope, success, timeline, prefix, result.value)
    : collectRuleActionTriggerState(context, result.value, `rule-action:summon:${result.value.completedActionCount}`,
      start === undefined ? success : [...timeline.timingPoints.slice(start), ...success],
      start === undefined ? timeline : { ...timeline, timingPoints: timeline.timingPoints.slice(0, start) }, false).triggerScope;
  if (attempt.method !== "normal" && attempt.method !== "flip" && (!scope || !decisionTimeTriggerEligibilities(context, result.value, scope, timeline).length))
    return commitOpeningPostActionQuickTiming(omitTriggerScope(result.value), drafts, timeline, "monster_special_summoned");
  if (attempt.method === "flip" && !scope?.eligibilities.length)
    return commitOpeningPostActionQuickTiming(omitTriggerScope(result.value), drafts, timeline);
  return commitOpeningOccasionTriggerTiming(context, scope ? { ...result.value, triggerScope: scope } : result.value, drafts, timeline);
}

function resumeOpenPhase(
  state: PlayingGameState,
  window: MandatoryPhaseActionWindow | undefined,
  phasePassCancelled = false,
): PlayingGameState {
  return window === undefined && !phasePassCancelled ? state : {
    ...state,
    priorityPlayerId: state.activePlayerId,
    pendingProgression: null,
  };
}

function collectActivationMovementTriggers(
  cardsById: ReadonlyMap<CardDefinition["id"], CardDefinition>,
  state: PlayingGameState,
  points: readonly TimingPoint[],
  timeline: GameTimeline,
  sequenceId: string,
): PlayingGameState {
  const scope = collectChainWhenTriggers(
    cardsById, sequenceId, state.triggerScope, points, timeline, [], state,
  );
  return scope === undefined ? state : { ...state, triggerScope: scope };
}

function collectSegmentedChainWhenTriggers(
  cardsById: ReadonlyMap<CardDefinition["id"], CardDefinition>,
  sequenceId: string,
  initialScope: import("../domain/trigger.js").TriggerProcessingScope | undefined,
  drafts: readonly TimingPointDraft[],
  segmentPointIndices: readonly (number | null)[],
  timeline: GameTimeline,
  beforeLink: PlayingGameState,
  opponentAtDamage?: PlayerState,
) {
  let scope = initialScope;
  let nextPointIndex = 0;
  segmentPointIndices.forEach((pointIndex, segmentIndex) => {
    if (pointIndex !== null) {
      if (pointIndex < nextPointIndex || pointIndex >= drafts.length) {
        throw new Error("Resolution segment timing-point index invariant violated");
      }
      scope = collectChainWhenTriggers(
        cardsById, sequenceId, scope, drafts.slice(nextPointIndex, pointIndex + 1),
        timeline, drafts.slice(0, nextPointIndex), beforeLink,
        // Earlier segments cannot supply an optional "when" opportunity.
        segmentIndex === segmentPointIndices.length - 1 ? opponentAtDamage : undefined,
      );
      nextPointIndex = pointIndex + 1;
    }
    if (segmentIndex < segmentPointIndices.length - 1 && scope !== undefined) {
      scope = breakOptionalWhenContinuity(scope);
    }
  });
  if (nextPointIndex < drafts.length) {
    scope = collectChainWhenTriggers(
      cardsById, sequenceId, scope, drafts.slice(nextPointIndex),
      timeline, drafts.slice(0, nextPointIndex), beforeLink,
    );
  }
  return scope;
}

function omitTriggerScope(state: import("../domain/state.js").PlayingGameState): import("../domain/state.js").PlayingGameState {
  const { triggerScope: _triggerScope, ...next } = state;
  return next;
}

function collectRuleActionTriggerState(
  context: RuleContext,
  state: import("../domain/state.js").PlayingGameState,
  actionId: string,
  drafts: readonly TimingPointDraft[],
  timeline: GameTimeline,
  breakContinuity: boolean,
): import("../domain/state.js").PlayingGameState {
  // A procedure immediately following a Link shares the pending trigger opportunities.
  const collected = state.triggerScope && (drafts[0]?.closedBy === "synchro_materials_completed" || drafts[0]?.closedBy === "summon_completed")
    ? collectWhenTriggers(context.cardsById, breakOptionalWhenContinuity(state.triggerScope), drafts, timeline, [], state)
    : collectRuleActionWhenTriggers(context.cardsById, actionId, drafts, timeline, state);
  if (collected === undefined) return state;
  return {
    ...state,
    triggerScope: breakContinuity ? breakOptionalWhenContinuity(collected) : collected,
  };
}

function omitConsumedTriggerScope(state: import("../domain/state.js").PlayingGameState) {
  if (state.triggerScope?.scopeId !== state.triggerTiming?.scopeId) return state;
  return omitTriggerScope(state);
}

function continueSegocAfterActivation(
  context: RuleContext,
  state: PlayingGameState,
  cause: import("../domain/timeline.js").EventCause,
  timeline: GameTimeline,
  committed: readonly TimingPoint[],
): PrivateTransitionResult {
  if (state.handAdjustment?.stage === "first_trigger" &&
      state.chainLifecycle?.status === "chain_building") {
    state = { ...state, handAdjustment: { ...state.handAdjustment,
      stage: "chain", chainUsed: true } };
  }
  const timing = state.triggerTiming;
  if (timing === undefined || timing.pendingTriggerSelection !== undefined) {
    return { state, timingPoints: committed };
  }
  if (timing.layer === "hidden_optional" && state.chainLifecycle?.status === "chain_building") {
    const priorityExchange = state.chainLifecycle.priorityExchange;
    return { state: { ...state, priorityPlayerId: priorityExchange.currentResponderId,
      triggerTiming: { ...timing, currentPlayerId: priorityExchange.currentResponderId, priorityExchange } },
      timingPoints: committed };
  }
  const liveCandidates = decisionTimeTriggerCandidates(context, state, timing.candidates);
  const liveIds = new Set(liveCandidates.map(({ eligibilityId }) => eligibilityId));
  const remainingCandidateIds = timing.remainingCandidateIds.filter((id) => liveIds.has(id));
  const current = { ...state, triggerTiming: { ...timing, candidates: liveCandidates, remainingCandidateIds } };
  if (remainingCandidateIds.length > 0) return { state: current, timingPoints: committed };

  const advanced = advanceSegoc(context, current);
  const builder = createRuleTimingBuilder();
  builder.appendEventGroup(createEventGroup([{
    type: "trigger_timing_exhausted", cause, scopeId: timing.scopeId,
    playerId: timing.currentPlayerId, layer: timing.layer,
  }]));
  if (advanced.triggerTiming !== undefined) {
    builder.appendEventGroup(createEventGroup([{
      type: "trigger_timing_opened", cause, scopeId: advanced.triggerTiming.scopeId,
      currentPlayerId: advanced.triggerTiming.currentPlayerId, layer: advanced.triggerTiming.layer,
    }]));
  } else {
    builder.appendEventGroup(createEventGroup([{
      type: "trigger_timing_completed", cause, scopeId: timing.scopeId,
      triggerCount: advanced.chainLifecycle?.status === "chain_building"
        ? advanced.chainLifecycle.chains.length : 0,
      next: advanced.chainLifecycle?.status === "chain_building"
        ? "chain_response" : "fast_effect_exchange",
    }]));
  }
  builder.closeTimingPoint("trigger_timing_advanced");
  const exhaustion = commitTimingPointDrafts(
    appendTimingPoints(timeline, committed), builder.takeClosedTimingPoints(),
  );
  return { state: advanced, timingPoints: [...committed, ...exhaustion] };
}

function findCommittedEventReference(
  points: readonly TimingPoint[],
  type: "monster_effect_activated" | "spell_activated" | "spell_effect_activated" |
    "trap_activated" | "trap_effect_activated",
): { timingPointId: number; eventGroupId: number; eventId: number } {
  for (const point of points) for (const group of point.eventGroups) {
    const event = group.events.find((candidate) => candidate.type === type);
    if (event !== undefined) return {
      timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId,
    };
  }
  throw new Error(`Committed ${type} event is missing`);
}

function monsterEffectSpellSpeed(
  context: RuleContext,
  pending: Extract<import("../domain/pending-effect.js").PendingEffectResolution, { effectType: "monster" }>,
): 1 | 2 {
  const definition = context.cardsById.get(pending.effectDefinitionId);
  const effect = definition?.cardType === "monster" && definition.monsterTraits.includes("effect")
    ? (definition.effects ?? []).find(({ effectId }) => effectId === pending.effectId)
    : undefined;
  if (effect === undefined || !isActivatedMonsterEffect(effect)) {
    throw new Error("Bound monster effect definition invariant violated");
  }
  return effect.activationType === "quick" ? 2 : 1;
}

function trapEffectSpellSpeed(
  context: RuleContext,
  pending: Extract<import("../domain/pending-effect.js").PendingEffectResolution, { effectType: "trap" }>,
): 1 | 2 {
  const definition = context.cardsById.get(pending.effectDefinitionId);
  const effect = definition?.cardType === "trap" && pending.effectId !== undefined
    ? trapIndependentEffectById(definition, pending.effectId) : undefined;
  if (effect === undefined) throw new Error("Bound Trap effect definition invariant violated");
  return effect.spellSpeed;
}

function closeOperation(
  result: OperationResult<unknown>,
  reason: TimingBoundaryReason,
): readonly TimingPointDraft[] {
  if (result.eventGroups.length === 0) return [];
  const builder = createRuleTimingBuilder();
  builder.appendOperation(result);
  builder.closeTimingPoint(reason);
  return builder.takeClosedTimingPoints();
}

function assertNever(value: never): never {
  throw new Error(`Unsupported player input: ${JSON.stringify(value)}`);
}

function openDamageBoundary(context: RuleContext, state: PlayingGameState, drafts: readonly TimingPointDraft[], timeline: GameTimeline): PrivateTransitionResult {
  const damage = state.battleContinuation;
  if (damage === undefined) throw new Error("Damage boundary requires its continuation");
  if (damage.materialReplacement) return { state, timingPoints: commitTimingPointDrafts(timeline, drafts) };
  const endScope = damage.timing === "end" ? collectRuleActionWhenTriggers(context.cardsById,
    `damage:${damage.declaration.timingPointId}:end`, drafts, timeline, state) : undefined;
  const afterScope = damage.timing === "after_calculation" ? collectAfterCalculationTriggers(context, state,
    { ...timeline, timingPoints: [...timeline.timingPoints, ...commitTimingPointDrafts(timeline, drafts)] }) : undefined;
  const end = damage.timing === "end"
    ? collectBattleEndTriggers(context, state,
        { ...timeline, timingPoints: [...timeline.timingPoints, ...commitTimingPointDrafts(timeline, drafts)] },
        endScope ?? createRuleActionTriggerScope(`damage:${damage.declaration.timingPointId}:end`)) : undefined;
  const scoped = end ? { ...end.state, triggerScope: end.triggerScope }
    : afterScope
    ? { ...state, triggerScope: collectWhenTriggers(context.cardsById, afterScope, drafts, timeline, [], state) ?? afterScope }
    : (damage.timing === "before_calculation" || damage.timing === "calculation")
    ? { ...state, triggerScope: collectDamageBattleTimingTriggers(context, state, commitTimingPointDrafts(timeline, drafts)) }
    : collectRuleActionTriggerState(context, state,
    `damage:${damage.declaration.timingPointId}:${damage.timing}`, drafts, timeline, false);
  return (scoped.triggerScope?.eligibilities.length ?? 0) > 0
    ? commitOpeningOccasionTriggerTiming(context, scoped, drafts, timeline,
      (damage.timing === "before_calculation" || damage.timing === "calculation" || damage.timing === "after_calculation" || damage.timing === "end") ? scoped.triggerScope?.eventReferences[0] : undefined)
    : commitOpeningPostActionQuickTiming(end?.state ?? state, drafts, timeline);
}
