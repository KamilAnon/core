import { declaredNameForbidsEffect } from "./continuous-influence.js";
import { paymentTargetContext } from "../effects/deck-cost-targets.js";
import { lacksCounterRequirements } from "../effects/counter-requirements.js";
import { matchingDestructionRequirementsAreMet } from "../effects/matching-destruction-eligibility.js";
import { massPositionFailure } from "../effects/mass-position-eligibility.js";
import { damageStepAllowsEffectActivation } from "../damage-effect-eligibility.js";
import { cancelDamageEntry } from "./attack-lifecycle.js";
import { cancelBattleProgression, freezeActivationContext } from "./activation-context.js";
import { trapIndependentEffectById } from "../../domain/card.js";
import { declaredDrawRequirementsAreMet, declaredMillRequirementsAreMet } from "../effects/draw-requirements.js";
import type { ActivateTrapEffectInput } from "../../domain/input.js";
import type { PendingEffectResolutionDraft } from "../../domain/pending-effect.js";
import { waitingForSummonResponse } from "./summon-eligibility.js";
import { continuousTrapQuickEligible } from "./trap-activation.js";
import { getOpponentPlayerId, type GameState, type PlayingGameState } from "../../domain/state.js";
import { isSentToGraveyard } from "../trigger-event-predicate.js";
import type { GameTimeline, TimingPointDraft } from "../../domain/timeline.js";
import { cardObjectIdOf, isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { applyActivationProcedures } from "../effects/apply-activation-procedures.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { assertCostSelectionStructure, assertTargetSelectionStructure } from "../effects/activation-preparation.js";
import { preCostTargetRequirementsAreMet, spellTrapTargetGroups } from "../effects/target.js";
import { resolutionChoiceRequirementsAreMet } from "../effects/card-selection.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { assertEffectTurnUsageAvailable, consumeEffectTurnUsage } from "./effect-turn-usage.js";
import { continuousTrapTriggerIsActionable } from "../trigger-eligibility.js";

// A graveyard object in the initial snapshot has no recorded send this turn.
function sentThisTurn(timeline: GameTimeline, source: CardObjectId): boolean {
  for (let i = timeline.timingPoints.length - 1; i >= 0; i--) {
    const point = timeline.timingPoints[i]!;
    for (const group of point.eventGroups) {
      for (const event of group.events) {
        if (event.type === "turn_started") return false;
        if (event.type === "card_moved" && isSameCardObject(event.toObject.objectId, source))
          return isSentToGraveyard(event);
      }
    }
  }
  return false;
}

export function applyActivateTrapEffectRule(
  context: RuleContext,
  state: PlayingGameState,
  input: ActivateTrapEffectInput,
  timeline: GameTimeline,
): { readonly status: "pending"; readonly state: PlayingGameState;
  readonly pending: PendingEffectResolutionDraft; readonly timingPoints: readonly TimingPointDraft[] } |
  { readonly status: "finished"; readonly state: GameState;
    readonly timingPoints: readonly TimingPointDraft[] } {
  const player = state.players[input.playerId];
  const opponent = state.players[getOpponentPlayerId(input.playerId)];
  const field = opponent.spellTrapZone.some(card =>
    card?.presentation === "face_up" && card.instanceId === input.cardInstanceId) ? opponent : player;
  const fieldIndex = field.spellTrapZone.findIndex((card) => card?.instanceId === input.cardInstanceId);
  const graveyardIndex = player.graveyard.findIndex((card) => card.instanceId === input.cardInstanceId);
  const banishedIndex = player.banishedCards.findIndex(({ card, presentation }) =>
    presentation === "face_up" && card.instanceId === input.cardInstanceId);
  const sourceZone = fieldIndex >= 0 ? "spell_trap_zone" as const
    : graveyardIndex >= 0 ? "graveyard" as const
    : banishedIndex >= 0 ? "banished" as const : undefined;
  const zoneIndex = fieldIndex >= 0 ? fieldIndex
    : graveyardIndex >= 0 ? graveyardIndex : banishedIndex;
  const source = sourceZone === "spell_trap_zone" ? field.spellTrapZone[zoneIndex]
    : sourceZone === "graveyard" ? player.graveyard[zoneIndex]
    : sourceZone === "banished" ? player.banishedCards[zoneIndex]?.card : undefined;
  if (sourceZone === undefined || source === undefined || source === null) {
    throw new GameRuleError("CARD_NOT_SPELL", "Trap effect source is not in a supported location");
  }
  if (declaredNameForbidsEffect(context, state, source.definitionId, sourceZone)) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "A name declaration prohibits this effect");
  }
  const definition = context.cardsById.get(source.definitionId);
  if (definition?.cardType !== "trap") {
    throw new GameRuleError("CARD_NOT_SPELL", "Source is not a Trap with an independent effect");
  }
  const effect = trapIndependentEffectById(definition, input.effectId);
  if (effect === undefined) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", `Unknown Trap effect: ${input.effectId}`);
  }
  if (field !== player && !("usableByEitherPlayer" in effect && effect.usableByEitherPlayer)) {
    throw new GameRuleError("CARD_NOT_SPELL", "Only the controller may use this Trap effect");
  }
  if (!damageStepAllowsEffectActivation(state, effect)) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Effect is not permitted in the Damage Step");
  }
  const activationLocation = "activationLocation" in effect
    ? effect.activationLocation : "spell_trap_zone";
  if (activationLocation !== sourceZone) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", `Unknown Trap effect: ${input.effectId}`);
  }
  if (sourceZone === "spell_trap_zone" &&
      (definition.trapType !== "continuous" || !("presentation" in source) ||
       !("continuousCardActivation" in source) || source.presentation !== "face_up" ||
       source.continuousCardActivation !== "resolved")) {
    throw new GameRuleError("CARD_NOT_SPELL", "Continuous Trap source is not active and face-up");
  }
  if (effect.activationType === "trigger") {
    const eligibility = state.triggerTiming?.candidates.find((candidate) =>
      candidate.controllerId === input.playerId && candidate.sourceType === "trap_effect" &&
      candidate.sourceCard.instanceId === source.instanceId &&
      candidate.sourceCard.zoneVersion === source.zoneVersion && candidate.effectId === effect.effectId
    );
    if (state.quickTiming !== undefined ||
        state.triggerTiming?.currentPlayerId !== input.playerId ||
        eligibility === undefined || state.triggerTiming.pendingTriggerSelection !== eligibility.eligibilityId ||
        !continuousTrapTriggerIsActionable(context, state, eligibility)) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trap trigger requires a current SEGOC eligibility");
    }
  } else {
    if (state.chainLifecycle?.status === "chain_resolving" || (state.triggerTiming !== undefined &&
        (state.triggerTiming.layer !== "hidden_optional" || state.triggerTiming.pendingTriggerSelection !== undefined))) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Continuous Trap effects require a legal quick-effect window");
    }
    if ("activationLocation" in effect ? waitingForSummonResponse(state)
      : !continuousTrapQuickEligible(context, state, input.playerId, effect, source))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Continuous Trap effect conditions are not met");
    if ("graveyardTiming" in effect && effect.graveyardTiming) {
      const { turn, exceptTurnSentToGraveyard } = effect.graveyardTiming;
      if (turn && turn !== "either" && (turn === "self") !== (state.activePlayerId === input.playerId))
        throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Wrong turn player for this Trap effect");
      if (exceptTurnSentToGraveyard && sentThisTurn(timeline, source))
        throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Trap sent to the graveyard this turn");
    }
    const latestSpeed = state.chainLifecycle?.status === "chain_building"
      ? state.chainLifecycle.chains.at(-1)?.spellSpeed : undefined;
    if (latestSpeed !== undefined && latestSpeed > 2) {
      throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "Continuous Trap effect speed cannot respond to the current Chain");
    }
  }
  assertEffectTurnUsageAvailable(state, source, definition, effect, input.playerId);
  // Trigger eligibility was already rechecked above, including optional resolution requirements.
  if (effect.activationType !== "trigger") {
    if (!preCostTargetRequirementsAreMet(context, state, input.playerId, effect, source))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Required target group is incomplete before cost payment");
    if (lacksCounterRequirements(context, state, input.playerId, effect, source))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Counter requirements are not met");
    if (!matchingDestructionRequirementsAreMet(context, state, effect, input.playerId))
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "The destroy action has no card it can currently affect");
    const positionFailure = massPositionFailure(context, state, input.playerId, effect);
    if (positionFailure) throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", positionFailure);
    if (!declaredMillRequirementsAreMet(state, effect, input.playerId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "The Deck does not meet the send-to-grave requirements");
    }
    if (!declaredDrawRequirementsAreMet(state, effect, input.playerId)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Trap effect draws exceed the available cards");
    }
    if (!resolutionChoiceRequirementsAreMet(context, state, input.playerId, { card: source }, effect)) {
      throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Continuous Trap effect has no legal mandatory resolution choice");
    }
  }
  assertCostSelectionStructure(effect, input.effectSelection);
  const cause = eventCause(input);
  const builder = createRuleTimingBuilder();
  const costResult = applyEffectCosts(
    context, state, input.playerId, effect, source, input.effectSelection.cost, cause,
  );
  // The availability check must not restore a mandatory group using still-private deck cards.
  const targeting = paymentTargetContext(context, state, input.playerId, source.instanceId, effect);
  const groups = spellTrapTargetGroups(targeting, costResult.state, input.playerId, effect, source);
  const proceduresEffect = { ...effect, activation: groups.map(group => group.procedure) };
  assertTargetSelectionStructure(proceduresEffect, input.effectSelection);
  costResult.eventGroups.forEach((group) => builder.appendEventGroup(group));
  if (costResult.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { status: "finished", state: costResult.state, timingPoints: builder.takeClosedTimingPoints() };
  }
  const procedures = applyActivationProcedures(
    context, costResult.state, input.playerId, proceduresEffect, source,
    input.effectSelection.activation, cause,
  );
  procedures.eventGroups.forEach((group) => builder.appendEventGroup(group));
  const continuationId = `trap-effect:${source.instanceId}:${effect.effectId}:${state.completedActionCount + 1}`;
  const building = state.chainLifecycle?.status === "chain_building" ? state.chainLifecycle : undefined;
  const sequenceId = building?.sequenceId ?? `chain:${continuationId}`;
  const chainNumber = (building?.chains.length ?? 0) + 1;
  const usage = consumeEffectTurnUsage(costResult.state, source, definition, effect, input.playerId, cause, state);
  cancelBattleProgression(state, eventCause(input)).forEach(group => builder.appendEventGroup(group));
  const attackActivation = cancelDamageEntry(usage.state, eventCause(input));
  builder.appendOperation(attackActivation);
  builder.appendEventGroup(createEventGroup([{
    type: "trap_effect_activated", activationContext: freezeActivationContext(state), cause, card: { ...cardObjectIdOf(source),
      definitionId: source.definitionId, ownerId: source.ownerId },
    playerId: input.playerId, sourceZone, zoneIndex, effectId: effect.effectId,
  }, ...usage.eventGroups.flatMap(({ events }) => events),
  ...(chainNumber === 1 ? [{ type: "chain_started" as const, cause, sequenceId }] : []),
  { type: "chain_added", cause, sequenceId, chainNumber, playerId: input.playerId,
    spellSpeed: effect.spellSpeed,
    ...(chainNumber > 1 ? { respondsToChainNumber: chainNumber - 1 } : {}) }]));
  builder.closeTimingPoint("effect_activated");
  return { status: "pending", state: attackActivation.value, timingPoints: builder.takeClosedTimingPoints(), pending: {
    continuationId, effectType: "trap", activationKind: "effect_activation", effectId: effect.effectId,
    activatingPlayerId: input.playerId,
    sourceCard: { ...cardObjectIdOf(source), definitionId: source.definitionId, ownerId: source.ownerId },
    sourceZone, sourceZoneIndex: zoneIndex,
    completionStrategy: sourceZone === "graveyard" || sourceZone === "banished"
      ? "none" : "preserve_continuous_trap",
    effectDefinitionId: definition.id,
    ...(costResult.paidCards.length && { paidCards: costResult.paidCards }),
    targetsById: [...procedures.targetsById].map(([targetId, targets]) => ({ targetId, targets })),
    returnPriorityToActivePlayer: state.priorityPlayerId !== state.activePlayerId &&
      state.pendingProgression !== null,
    ...(state.battleStep === undefined ? {} : { battleStepAtActivation: state.battleStep }),
      ...(state.battleContinuation === undefined ? {} : { damageResume: { declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing } }),
      ...(state.attackContext === undefined ? {} : { attackResume: { kind: "attack" as const, declaration: state.attackContext.declaration } }),
      pendingProgressionAtActivation: state.pendingProgression,
    activationEvent: undefined,
  } };
}
