import { applySummonDraws } from "../effects/summon-draw.js";
import { trapSuppressionEffect } from "../../domain/trap-suppression.js";
import { resolutionContinuation } from "../../domain/chain.js";
import type { ResolutionSegment } from "../../domain/card.js";
import { immediateTributeWindow } from "../available-actions/summon-actions.js";
import { getSynchroSolutions } from "./synchro-summon.js";
import { summonCondition } from "../summon-success.js";
import { observeAttackState } from "./attack-eligibility.js";
import { counterReplacementResolver } from "../effects/counter-replacement.js";
import { applyOpponentGains } from "../effects/opponent-stat-gain.js";
import { collectAfterMoves } from "../effects/continuous-counter-placement.js";
import { collectSpellActivationCounters } from "../effects/spell-activation-counters.js";
import { destroyTargetedMonsters } from "../effects/targeted-self-destruction.js";
import { destroyDepletedSources } from "../effects/counter-depletion.js";
import { assertPaidContinuation } from "../activation-payment-history.js";
import { bindsFlipOrDamageEvent } from "../battle-flip-trigger.js";
import { matchesEquipTarget, settleEquipment } from "../equip.js";
import { frozenEquipTarget } from "../../domain/equip.js";
import { isBattleEndTriggerEffect, isBattleDamageTimingEffect } from "../../domain/battle-damage-trigger-contract.js";
import { isDeclarationCardActivationEffect, bindsAttackTarget, allowsTriggeringAttacker } from "../../domain/attack-trigger-contract.js";
import { assertTriggerEventBinding, damageBattleTimingAt } from "../trigger-event-binding.js";
import { clearNegatedStatModifiers } from "../effects/modify-monster-stat.js";
import { clearNegatedCounters } from "../effects/counter-negation.js";
import type { GameTimeline, DomainEventDraft } from "../../domain/timeline.js";
import { advanceBattleStep } from "./advance-battle-step.js";
import { closeDeclarationWindow, terminateAttack } from "./attack-lifecycle.js";
import { assertContinuationHistoryIdentity, sameHistoryIdentity } from "../history-binding.js";
import type { ResolvePendingEffectInput } from "../../domain/input.js";
import type { GameState, PlayerState, PlayingGameState } from "../../domain/state.js";
import type { EventCause, TimingPointDraft } from "../../domain/timeline.js";
import { resolveEffect, type EffectResolution, type SummonScenes } from "../effects/resolve-effect.js";
import { GameRuleError } from "../errors.js";
import { routeCardsToOwnersGraveyards } from "../graveyard.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import { createRuleTimingBuilder } from "../timeline.js";
import type { RuleContext } from "./context.js";
import { continueCurrentPhase, finishForZeroLifePoints } from "./shared.js";
import { currentPendingEffect, currentPendingChain, pendingResolutionBindings } from "../pending-effect.js";
import { completeCardActivation, hasCardActivationReservation } from "./card-name-card-activation-usage.js";
import { createEventGroup } from "../timeline.js";

export interface PendingEffectResolutionResult {
  readonly opponentAtDamage?: PlayerState;
  readonly state: GameState;
  readonly timingPoints: readonly TimingPointDraft[];
  /** Trigger collection boundaries. Null marks an eventless step. Declined optional tails are omitted. */
  readonly resolutionSegmentTimingPointIndices: readonly (number | null)[];
}

function optionalChoiceOnly(segment: ResolutionSegment): boolean {
  const [first, ...consumers] = segment.actions;
  if (first?.actionType !== "selection" || first.selection.type !== "choose_cards" || !first.selection.optional)
    return false;
  const id = first.selection.selectionID;
  return consumers.every(a => "source" in a && a.source.type === "selection" && a.source.selectionID === id);
}

export function applyResolvePendingEffectRule(
  context: RuleContext,
  state: PlayingGameState,
  input: ResolvePendingEffectInput,
  timeline?: GameTimeline,
  scenes?: SummonScenes,
): PendingEffectResolutionResult {
  const pending = state.pendingEffectResolution;
  if (pending === undefined) {
    throw new GameRuleError("ACTION_NOT_ALLOWED_IN_PHASE", "No effect is waiting for resolution");
  }
  if (input.playerId !== pending.activatingPlayerId) {
    throw new GameRuleError("NOT_ACTIVE_PLAYER", "Only the activating player can continue resolution");
  }
  if (input.continuationId !== pending.continuationId) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Effect continuation is stale or invalid");
  }
  const { effect, currentChain, applicationFailure, effectNegated, consumingNegation, counterNegation, targetNegation, fieldNegation, equipUnavailable } = currentPendingEffect(context, state, pending, timeline);
  if (timeline) assertPaidContinuation(context, effect, pending, timeline);
  const summons = summonCondition(effect);
  const declarationTrap = pending.effectType === "trap" && "activationKind" in effect && isDeclarationCardActivationEffect(effect);
  if ((pending.effectType === "monster" || pending.effectType === "trap") && (pending.triggerEvent !== undefined ||
      ("triggerCondition" in effect && bindsAttackTarget(effect.triggerCondition)) ||
      ("activationType" in effect && (allowsTriggeringAttacker(effect) || isBattleDamageTimingEffect(effect) || isBattleEndTriggerEffect(effect))) ||
      declarationTrap || summons)) {
    if (!timeline || !pending.triggerEvent || !(summons || "triggerCondition" in effect && bindsFlipOrDamageEvent(effect.triggerCondition) ? true :
        "activationType" in effect && (isBattleDamageTimingEffect(effect) || isBattleEndTriggerEffect(effect))
        ? state.battleContinuation?.timing === damageBattleTimingAt(timeline, pending.triggerEvent).timing && sameHistoryIdentity(
          damageBattleTimingAt(timeline, pending.triggerEvent).declaration, state.battleContinuation.declaration)
        : sameHistoryIdentity(pending.triggerEvent, state.attackContext?.declaration)))
      throw new Error("Trigger continuation requires the original event and its timing context");
    assertTriggerEventBinding(context, timeline, assertContinuationHistoryIdentity(pending, timeline), pending);
  }
  // Activation-negated links are skipped. Effect negation still commits the attack oath.
  const { resolvingState: base, cause, args } = pendingResolutionBindings(state, pending, effect, currentChain, timeline);
  let resolvingState = "prohibitSelfAttackThisTurn" in effect && effect.prohibitSelfAttackThisTurn &&
      !base.attackOathSources?.some(source => isSameCardObject(source, pending.sourceCard))
    ? { ...base, attackOathSources: [...(base.attackOathSources ?? []), cardObjectIdOf(pending.sourceCard)] }
    : base;
  if ("attackOnlyTargetThisTurn" in effect && effect.attackOnlyTargetThisTurn !== undefined) {
    const target = (currentChain ? resolutionContinuation(currentChain) : pending).targetsById.find(t => t.targetId === effect.attackOnlyTargetThisTurn)?.targets[0];
    if (!target) throw new Error("Missing exclusive attack target");
    resolvingState = { ...resolvingState,
      exclusiveAttackTargets: [...(base.exclusiveAttackTargets ?? []), cardObjectIdOf(target.card)] };
  }
  if (effectNegated && input.resolution.length !== 0) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "A negated effect accepts no resolution choices");
  }
  if (applicationFailure && input.resolution.length !== 0) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "An inapplicable effect accepts no resolution choices");
  }
  if (pending.effectType === "monster" && pending.triggerEvent !== undefined && timeline === undefined)
    throw new Error("Trigger resolution requires authoritative history");
  if (equipUnavailable && input.resolution.length)
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "An unavailable Equip accepts no resolution choices");
  const replace = counterReplacementResolver(context);
  // Negating a single link does not prevent a successful card activation from
  // establishing its continuous target relation. Keep the original segment slots,
  // but omit one-shot actions and their simultaneous group indices.
  const continuous = currentChain?.effectNegation && !applicationFailure &&
      pending.effectType !== "monster" && pending.activationKind === "card_activation"
    ? effect.resolution.map(({ actions, ifNumber }) => ({
        ifNumber, actions: actions.filter(a => a.actionType === "negate_monster_effects" &&
          a.lifetime.type === "while_targeted"),
      }))
    : undefined;
  const resolution: EffectResolution = equipUnavailable || (effectNegated && !continuous?.some(s => s.actions.length))
    ? { status: "playing", state: resolvingState, specialSummonOutcomes: [], banishOutcomes: [], segmentEventGroups: [] }
    : !applicationFailure
      ? resolveEffect(
        context, resolvingState, continuous ? { ...effect, resolution: continuous } : effect, pending.activatingPlayerId,
        ...args(input.resolution), scenes, replace,
      )
    : {
        status: "playing" as const,
        state: resolvingState,
        specialSummonOutcomes: [],
        banishOutcomes: [],
        segmentEventGroups: [[createEventGroup([{
          type: "effect_not_applied" as const,
          cause,
          actionType: pending.effectType === "monster" ? "monster_effect" as const
            : applicationFailure === "condition_not_met" ? "spell_effect" as const
            : pending.effectType === "trap" ? "continuous_trap" as const
            : pending.effectType === "spell" && pending.completionStrategy === "preserve_equip_spell"
              ? "equip_spell" as const : "continuous_spell" as const,
          reason: applicationFailure,
        }])]],
      };
  if (state.chainLifecycle?.status === "chain_resolving") {
    const completed = completeChainResolutionStep(context, state, resolution, pending, cause,
      { counterNegation, targetNegation, fieldNegation, consumingNegation }, replace, timeline);
    // Chain bookkeeping still closes the link. An unperformed optional follow-up
    // does not interrupt a "when" trigger from the last actual operation.
    const boundaries = completed.resolutionSegmentTimingPointIndices;
    let omitted = 0;
    while (boundaries.at(-1 - omitted) === null) {
      const tail = effect.resolution.at(-1 - omitted);
      if (!tail || !optionalChoiceOnly(tail)) break;
      omitted++;
    }
    const step = omitted ? { ...completed, resolutionSegmentTimingPointIndices: boundaries.slice(0, -omitted) } : completed;
    if (!effectNegated && !applicationFailure && pending.effectType === "spell" &&
        pending.activationKind !== "effect_activation" && step.state.status === "playing") {
      const choice = immediateTributeWindow(context, step.state, pending.activatingPlayerId,
        context.cardsById.get(pending.effectDefinitionId), pending.effectId);
      if (choice) return { ...step, state: choice };
    }
    if (!effectNegated && !applicationFailure && "afterResolution" in effect && effect.afterResolution &&
        step.state.status === "playing") {
      const playerId = pending.activatingPlayerId;
      const choice = { ...step.state, priorityPlayerId: playerId,
        immediateSynchro: { playerId, source: cardObjectIdOf(pending.sourceCard) } };
      if (getSynchroSolutions(context, choice).length) return { ...step, state: choice };
    }
    return resolution.opponentAtDamage ? { ...step, opponentAtDamage: resolution.opponentAtDamage } : step;
  }
  if (resolution.status === "finished") {
    const builder = createRuleTimingBuilder(context);
    const segmentPointIndices = appendResolutionSegments(context, builder, resolution.segmentEventGroups);
    builder.closeTimingPoint("effect_resolution_completed");
    return { state: resolution.state, timingPoints: builder.takeClosedTimingPoints(),
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }
  const equip = completeEquip(context, resolution.state, pending, cause);
  const completion = (pending.effectType === "spell" || pending.effectType === "trap") &&
      pending.completionStrategy === "send_non_continuous_spell_trap_to_grave"
    ? sendPendingNonContinuousSpellTrapToGrave(resolution.state, pending, cause)
    : { value: equip.value.players, eventGroups: equip.eventGroups };
  const { pendingEffectResolution: _resolvedPending, ...stateWithoutPending } = equip.value;
  const returnPriority = pending.returnPriorityToActivePlayer;
  const priorityState = returnPriority
    ? { ...stateWithoutPending, priorityPlayerId: state.activePlayerId, pendingProgression: null }
    : stateWithoutPending;
  const completionGroups = [...completion.eventGroups];
  const completedState = collectAfterMoves(context, continueCurrentPhase(priorityState, completion.value), completionGroups);
  const finished = finishForZeroLifePoints(completedState, completedState.players, cause);
  const nextState: GameState = finished?.value ?? completedState;
  const builder = createRuleTimingBuilder(context);
  const segmentPointIndices = appendResolutionSegments(context, builder, resolution.segmentEventGroups);
  completionGroups.forEach(group => builder.appendEventGroup(group));
  if (returnPriority && pending.battleStepAtActivation === undefined) {
    if (pending.pendingProgressionAtActivation === null) {
      throw new Error("Opponent quick-effect continuation lost its progression context");
    }
    builder.appendEventGroup({ events: [{
      type: "progression_cancelled", cause,
      progression: pending.pendingProgressionAtActivation,
      reason: "quick_effect_resolved",
    }] });
    builder.appendEventGroup({ events: [{
      type: "priority_changed", cause,
      fromPlayerId: pending.activatingPlayerId,
      toPlayerId: state.activePlayerId,
      reason: "quick_effect_resolved",
    }] });
  }
  if (finished !== null) builder.appendOperation(finished);
  builder.closeTimingPoint("effect_resolution_completed");
  return { state: nextState, timingPoints: builder.takeClosedTimingPoints(),
    resolutionSegmentTimingPointIndices: segmentPointIndices };
}

function completeChainResolutionStep(
  context: RuleContext,
  originalState: PlayingGameState,
  resolution: EffectResolution,
  pending: NonNullable<PlayingGameState["pendingEffectResolution"]>,
  cause: EventCause,
  { counterNegation, targetNegation, fieldNegation, consumingNegation }: Pick<ReturnType<typeof currentPendingEffect>, "consumingNegation" | "counterNegation" | "targetNegation" | "fieldNegation">,
  replace: ReturnType<typeof counterReplacementResolver>, timeline?: GameTimeline,
): PendingEffectResolutionResult {
  const originalLifecycle = originalState.chainLifecycle;
  const lifecycle = resolution.status === "playing" ? resolution.state.chainLifecycle : originalLifecycle;
  currentPendingChain(originalState);
  if (originalLifecycle?.status !== "chain_resolving" || lifecycle?.status !== "chain_resolving" ||
      lifecycle.sequenceId !== originalLifecycle.sequenceId || lifecycle.currentChainNumber !== originalLifecycle.currentChainNumber ||
      lifecycle.chains.length !== originalLifecycle.chains.length ||
      lifecycle.chains.some((chain, index) => {
        const original = originalLifecycle.chains[index];
        return original === undefined || chain.resolutionStatus !== original.resolutionStatus ||
          JSON.stringify(chain.continuation) !== JSON.stringify(original.continuation) ||
          JSON.stringify(chain.respondsTo) !== JSON.stringify(original.respondsTo) ||
          (index >= lifecycle.currentChainNumber - 1 && JSON.stringify(chain) !== JSON.stringify(original));
      })) throw new Error("Latest Chain lifecycle invariant violated");
  if (lifecycle?.status !== "chain_resolving") throw new Error("Chain resolution invariant violated");
  const currentIndex = lifecycle.currentChainNumber - 1;
  const current = lifecycle.chains[currentIndex];
  if (current?.continuation.continuationId !== pending.continuationId) {
    throw new Error("Current Chain continuation invariant violated");
  }
  const builder = createRuleTimingBuilder(context);
  if (lifecycle.currentChainNumber === lifecycle.chains.length) {
    builder.appendEventGroup({ events: [{
      type: "chain_resolution_started", cause, sequenceId: lifecycle.sequenceId,
      startingChainNumber: lifecycle.currentChainNumber,
    }] });
  }
  const segmentPointIndices = appendResolutionSegments(context, builder, resolution.segmentEventGroups);
  if (resolution.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { state: resolution.state, timingPoints: builder.takeClosedTimingPoints(),
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }
  const activation = { sequenceId: current.sequenceId, chainNumber: current.chainNumber, activationEvent: current.activationEvent };
  const consumed = hasCardActivationReservation(resolution.state, activation)
    ? completeCardActivation(resolution.state, activation, "consume", cause) : { value: resolution.state, eventGroups: [] };
  const equip = completeEquip(context, consumed.value, resolutionContinuation(current), cause);
  const equipGroups = [...equip.eventGroups];
  const equipped = collectAfterMoves(context, equip.value, equipGroups);
  equipGroups.forEach(group => builder.appendEventGroup(group));
  const established = markPersistentCardActivationResolved(context, equipped, pending);
  const establishedEquip = equipGroups.some(group => group.events.some(event =>
    event.type === "equip_changed" && event.outcome === "equipped"));
  const afterSuppression = (established === equipped && !establishedEquip) ||
    (pending.effectType === "trap" && fieldNegation) ? established :
    clearNegatedStatModifiers(context, established, pending.sourceCard.definitionId);
  const counterEvents: DomainEventDraft[] = [];
  let afterClearance = established === consumed.value ? established :
    clearNegatedCounters(context, afterSuppression, pending.sourceCard, counterEvents);
  // Negated activations skip this step entirely. A negated effect still resolves its link.
  if (pending.effectType === "spell" && pending.activationKind === "card_activation")
    afterClearance = collectSpellActivationCounters(context, originalState, afterClearance, counterEvents);
  const notApplied = equip.failed || resolution.segmentEventGroups.flat().flatMap(({ events }) => events)
    .some(({ type }) => type === "effect_not_applied");
  const negationApplied = resolution.segmentEventGroups.some(groups => groups.some(group =>
    group.events.some(event => event.type === "chain_activation_negated" || event.type === "chain_effect_negated")));
  const suppression = { ...(targetNegation && { targetNegation }), ...(counterNegation && { counterNegation }), ...(fieldNegation && { fieldNegation }) };
  const outcome = current.effectNegation || counterNegation || targetNegation || fieldNegation ? "effect_negated" as const
    : notApplied && !negationApplied ? "not_applied" as const : "applied" as const;
  const resolvedChains = lifecycle.chains.map((chain, index) => index === currentIndex
    ? { ...chain, resolutionStatus: outcome, ...suppression }
    : chain);
  const replacement = lifecycle.chains[currentIndex - 1]?.redirectedTarget;
  const boosted = applyOpponentGains(context, afterClearance, activation, current.activatingPlayerId, timeline, resolution.segmentEventGroups, equipGroups);
  builder.appendEventGroup({ events: [{
    ...(replacement && current.respondsTo && { targetRedirection: { target: current.respondsTo, replacement } }),
    ...(boosted.gains && { opponentStatGains: boosted.gains }),
    type: "chain_resolved", cause, sequenceId: lifecycle.sequenceId,
    chainNumber: lifecycle.currentChainNumber,
    outcome,
    ...suppression,
    ...(current.effectNegation === undefined ? {} : { negationSource: current.effectNegation.source }),
  }, ...consumed.eventGroups.flatMap(g => g.events), ...counterEvents] });

  // A continuous card takes effect after its actions, even when it has no resolution segments.
  let observed = boosted.state;
  if (consumingNegation) {
    const { playerId, zone, zoneIndex } = consumingNegation;
    const player = observed.players[playerId];
    const card = zone === "field_zone" ? player.fieldZone : player.spellTrapZone[zoneIndex];
    if (!card || card.definitionId !== consumingNegation.definitionId) throw new Error("Missing spell negation source");
    const sent = routeCardsToOwnersGraveyards(observed.players,
      [{ card, previousControllerId: playerId, previousZone: zone, previousZoneIndex: zoneIndex }],
      { source: "rule", rule: "spell_effect_negation", playerId, turnNumber: observed.turnNumber },
      { method: "move", cause: "effect_resolution" }, context);
    const groups = [...sent.eventGroups];
    observed = collectAfterMoves(context, settleEquipment({ ...observed, players: sent.value }, groups, context, observed), groups);
    groups.forEach(group => builder.appendEventGroup(group));
  }
  if (established !== equipped && observed.attackContext) {
    const replay = observeAttackState(observed, cause, { context, before: equipped });
    builder.appendOperation(replay);
    observed = replay.value;
  }
  const depletion = destroyDepletedSources(context, observed, resolution.segmentEventGroups, replace);
  const depletionGroups = [...depletion.eventGroups];
  const afterDepletion = collectAfterMoves(context, depletion.value, depletionGroups);
  depletionGroups.forEach(group => builder.appendEventGroup(group));
  // Only links that actually resolve reach here. A redirect leaves the original designation intact.
  const aftermath = destroyTargetedMonsters(context, afterDepletion, current.continuation, timeline, replace);
  const aftermathGroups = [...aftermath.eventGroups];
  const settled = collectAfterMoves(context, aftermath.value, aftermathGroups);
  aftermathGroups.forEach(group => builder.appendEventGroup(group));
  const finished = finishForZeroLifePoints(settled, settled.players, cause);
  if (finished !== null) {
    builder.appendOperation(finished);
    builder.closeTimingPoint("effect_resolution_completed");
    return { state: finished.value, timingPoints: builder.takeClosedTimingPoints(),
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }

  const draws = applySummonDraws(originalState, settled, resolution.segmentEventGroups.flat());
  draws.eventGroups.forEach(group => builder.appendEventGroup(group));
  const activatedState = draws.value;
  if (activatedState.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { state: activatedState, timingPoints: builder.takeClosedTimingPoints(),
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }

  let nextNumber = lifecycle.currentChainNumber - 1;
  while (nextNumber > 0) {
    const skipped = resolvedChains[nextNumber - 1];
    if (skipped?.activationNegation === undefined) break;
    if (skipped.activationNegation.source.chainNumber !== current.chainNumber ||
        skipped.resolutionStatus !== "pending") throw new Error("Skip must belong to the actual negation source");
    resolvedChains[nextNumber - 1] = { ...skipped, resolutionStatus: "activation_negated" };
    builder.appendEventGroup(createEventGroup([{
      type: "chain_activation_skipped", cause, source: skipped.activationNegation.source,
      target: { sequenceId: skipped.sequenceId, chainNumber: skipped.chainNumber, activationEvent: skipped.activationEvent },
    }]));
    const monster = frozenEquipTarget(skipped.continuation, context.cardsById);
    if (monster) builder.appendEventGroup(createEventGroup([{
      type: "equip_changed", outcome: "activation_negated", monster,
      source: cardObjectIdOf(skipped.continuation.sourceCard),
      cause: { source: "effect_resolution", activationEvent: skipped.activationEvent,
        activatingPlayerId: skipped.continuation.activatingPlayerId, sourceCard: skipped.continuation.sourceCard },
    }]));
    nextNumber -= 1;
  }
  if (nextNumber > 0) {
    const next = resolvedChains[nextNumber - 1];
    if (next === undefined) throw new Error("Next Chain continuation invariant violated");
    const { pendingEffectResolution: _pending, ...withoutPending } = activatedState;
    const value: PlayingGameState = {
      ...withoutPending,
      priorityPlayerId: next.activatingPlayerId,
      completedActionCount: originalState.completedActionCount + 1,
      pendingEffectResolution: next.continuation,
      chainLifecycle: {
        ...lifecycle,
        chains: resolvedChains,
        currentChainNumber: nextNumber,
      },
    };
    builder.closeTimingPoint("effect_resolution_completed");
    return { state: value, timingPoints: builder.takeClosedTimingPoints(),
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }

  let players = activatedState.players;
  const cleanupGroups = [] as import("../../domain/timeline.js").EventGroupDraft[];
  for (const chain of resolvedChains) {
    const spellTrap = chain.continuation;
    if (spellTrap.effectType !== "spell" && spellTrap.effectType !== "trap") continue;
    const negatedCardActivation = chain.activationNegation !== undefined && spellTrap.activationKind === "card_activation"
      ? { sequenceId: chain.sequenceId, chainNumber: chain.chainNumber, activationEvent: chain.activationEvent } : undefined;
    if (negatedCardActivation === undefined && spellTrap.completionStrategy !== "send_non_continuous_spell_trap_to_grave") continue;
    const sourcePlayer = players[spellTrap.activatingPlayerId];
    const currentSource = spellTrap.sourceZone === "field_zone" ? sourcePlayer.fieldZone
      : sourcePlayer.spellTrapZone[spellTrap.sourceZoneIndex];
    if (currentSource === null || currentSource === undefined ||
        !isSameCardObject(currentSource, cardObjectIdOf(spellTrap.sourceCard))) {
      continue;
    }
    if (spellTrap.completionStrategy === "resolve_equip_spell" && currentSource.presentation === "face_down") continue;
    const sourceCard = currentSource;
    const cleanup = routeCardsToOwnersGraveyards(
      players,
      [{ card: sourceCard, previousControllerId: spellTrap.activatingPlayerId,
        previousZone: spellTrap.sourceZone === "field_zone" ? "field_zone" : "spell_trap_zone",
        previousZoneIndex: spellTrap.sourceZoneIndex }],
      cause,
      { method: "move", cause: "rule", ...(negatedCardActivation === undefined ? {} : { negatedCardActivation }) },
    );
    const groups = [...cleanup.eventGroups];
    players = collectAfterMoves(context, { ...activatedState, players: cleanup.value }, groups).players;
    cleanupGroups.push(...groups);
  }
  cleanupGroups.forEach((group) => builder.appendEventGroup(group));
  const firstContinuation = resolvedChains[0]?.continuation;
  if (firstContinuation?.returnPriorityToActivePlayer && firstContinuation.battleStepAtActivation === undefined) {
    if (firstContinuation.pendingProgressionAtActivation === null) {
      throw new Error("Opponent quick-effect Chain lost its progression context");
    }
    builder.appendEventGroup({ events: [{
      type: "progression_cancelled", cause,
      progression: firstContinuation.pendingProgressionAtActivation,
      reason: "quick_effect_resolved",
    }] });
    builder.appendEventGroup({ events: [{
      type: "priority_changed", cause,
      fromPlayerId: firstContinuation.activatingPlayerId,
      toPlayerId: originalState.activePlayerId,
      reason: "quick_effect_resolved",
    }] });
  }
  builder.appendEventGroup({ events: [{
    type: "chain_ended", cause, sequenceId: lifecycle.sequenceId,
    chainCount: lifecycle.chains.length,
  }] });
  const { pendingEffectResolution: _pending, chainLifecycle: _chain, ...withoutChain } = activatedState;
  if (lifecycle.resumeState.battleStep !== originalState.battleStep ||
      activatedState.battleStep !== originalState.battleStep)
    throw new Error("Chain completion must restore the original battle step");
  if (!sameHistoryIdentity(lifecycle.resumeState.damageResume, activatedState.battleContinuation === undefined ? undefined : { declaration: activatedState.battleContinuation.declaration, timing: activatedState.battleContinuation.timing }))
    throw new Error("Chain completion must preserve its exact damage timing");
  if (lifecycle.resumeState.attackResume !== undefined &&
      !sameHistoryIdentity(lifecycle.resumeState.attackResume.declaration, activatedState.attackContext?.declaration))
    throw new Error("Chain completion must resume the current declared attack");
  const restored: PlayingGameState = {
    ...withoutChain,
    players,
    priorityPlayerId: lifecycle.resumeState.priorityPlayerId,
    pendingProgression: lifecycle.resumeState.pendingProgression,
    completedActionCount: originalState.completedActionCount + 1,
  };
  const closedAttack = closeDeclarationWindow(restored, "chain_completed");
  builder.appendOperation(closedAttack);
  const { pendingBattleEnd, ...resumed } = closedAttack.value;
  if (pendingBattleEnd) {
    const ended = resumed.attackContext
      ? terminateAttack(resumed, { kind: "terminate", reason: "battle_phase_ended" }) : undefined;
    if (ended) builder.appendOperation(ended);
    builder.closeTimingPoint("effect_resolution_completed", ended?.value ?? resumed);
    const next = advanceBattleStep(context, ended?.value ?? resumed, pendingBattleEnd);
    return { state: next.value,
      timingPoints: [...builder.takeClosedTimingPoints(), ...next.timingPoints],
      resolutionSegmentTimingPointIndices: segmentPointIndices };
  }
  builder.closeTimingPoint("effect_resolution_completed");
  return { state: closedAttack.value, timingPoints: builder.takeClosedTimingPoints(),
    resolutionSegmentTimingPointIndices: segmentPointIndices };
}

function appendResolutionSegments(
  context: RuleContext,
  builder: ReturnType<typeof createRuleTimingBuilder>,
  segments: EffectResolution["segmentEventGroups"],
): readonly (number | null)[] {
  const pointIndices: (number | null)[] = [];
  let closedPointCount = 0;
  segments.forEach((eventGroups, segmentIndex) => {
    eventGroups.forEach((group) => builder.appendEventGroup(group));
    pointIndices.push(eventGroups.length === 0 ? null : closedPointCount);
    if (eventGroups.length > 0 && segmentIndex < segments.length - 1) {
      builder.closeTimingPoint("effect_resolution_segment_completed", context.replay?.get(eventGroups));
      closedPointCount += 1;
    }
  });
  return pointIndices;
}

function markPersistentCardActivationResolved(
  context: RuleContext,
  state: PlayingGameState,
  pending: NonNullable<PlayingGameState["pendingEffectResolution"]>,
): PlayingGameState {
  const pendulum = pending.completionStrategy === "preserve_pendulum_spell";
  if (!pendulum && pending.completionStrategy !== "preserve_continuous_spell" &&
      pending.completionStrategy !== "preserve_field_spell" &&
      pending.completionStrategy !== "preserve_continuous_trap") return state;
  const player = state.players[pending.activatingPlayerId];
  const source = pending.sourceZone === "field_zone"
    ? player.fieldZone : player.spellTrapZone[pending.sourceZoneIndex];
  if (source === null || source === undefined || source.presentation !== "face_up" ||
      !isSameCardObject(source, cardObjectIdOf(pending.sourceCard))) return state;
  const resolved = pendulum ? { ...source, pendulumZone: "resolved" as const }
    : { ...source, continuousCardActivation: "resolved" as const,
      ...(source.continuousCardActivation === "pending" && trapSuppressionEffect(context.cardsById.get(source.definitionId)) &&
        { trapSuppressionOrder: state.completedActionCount + 1 }) };
  return { ...state, players: { ...state.players, [pending.activatingPlayerId]: { ...player,
    ...(pending.sourceZone === "field_zone"
      ? { fieldZone: resolved }
      : { spellTrapZone: player.spellTrapZone.map((card, index) => index === pending.sourceZoneIndex
        ? resolved : card) }),
  } } };
}

function sendPendingNonContinuousSpellTrapToGrave(
  state: PlayingGameState,
  pending: Extract<NonNullable<PlayingGameState["pendingEffectResolution"]>,
    { effectType: "spell" | "trap" }>,
  cause: EventCause,
) {
  const sourcePlayer = state.players[pending.activatingPlayerId];
  const sourceCard = sourcePlayer.spellTrapZone[pending.sourceZoneIndex];
  if (sourceCard === undefined || sourceCard === null) {
    throw new Error("Pending spell/trap source is missing from its spell/trap zone");
  }
  if (!isSameCardObject(sourceCard, cardObjectIdOf(pending.sourceCard))) {
    throw new Error("Pending spell/trap source object no longer matches its continuation");
  }
  return routeCardsToOwnersGraveyards(
    state.players,
    [{ card: sourceCard, previousControllerId: pending.activatingPlayerId,
      previousZone: "spell_trap_zone", previousZoneIndex: pending.sourceZoneIndex }],
    cause,
    { method: "move", cause: "rule" },
  );
}

// Equip is a card activation procedure, even when the Link's effect was negated.
function completeEquip(
  context: RuleContext, state: PlayingGameState,
  pending: NonNullable<PlayingGameState["pendingEffectResolution"]>, cause: EventCause,
) {
  if (pending.effectType !== "spell" || pending.completionStrategy !== "resolve_equip_spell")
    return { value: state, eventGroups: [], failed: false };
  const monster = frozenEquipTarget(pending, context.cardsById);
  if (!monster) throw new Error("Equip activation requires one frozen monster");
  const source = cardObjectIdOf(pending.sourceCard);
  const fact = (outcome: "source_unavailable" | "target_unavailable" | "equipped") =>
    createEventGroup([{ type: "equip_changed", source, monster, cause, outcome }]);
  const current = state.players[pending.activatingPlayerId].spellTrapZone[pending.sourceZoneIndex];
  if (!current || !isSameCardObject(current, source) || current.presentation === "face_down")
    return { value: state, eventGroups: [fact("source_unavailable")], failed: true };
  if (!matchesEquipTarget(state, pending, monster, context.cardsById)) {
    const sent = routeCardsToOwnersGraveyards(state.players,
      [{ card: current, previousControllerId: pending.activatingPlayerId,
        previousZone: "spell_trap_zone", previousZoneIndex: pending.sourceZoneIndex }],
      cause, { method: "move", cause: "rule" });
    return { value: { ...state, players: sent.value }, eventGroups: [fact("target_unavailable"), ...sent.eventGroups], failed: true };
  }
  return { value: { ...state, equipRelations: [...state.equipRelations ?? [], { source, monster }] },
    eventGroups: [fact("equipped")], failed: false };
}
