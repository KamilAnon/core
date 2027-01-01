import { publicEffectIdentity } from "../../domain/effect-id.js";
import { draftActivationOaths } from "../player-influences.js";
import { meetsActivationOaths } from "../activation-oaths.js";
import { bindsFlipOrDamageEvent } from "../battle-flip-trigger.js";
import { matchesBattleEndTrigger } from "../damage-end-trigger.js";
import { historyEventAt } from "../history-binding.js";
import { isBattleEndTriggerEffect, isBattleDamageTimingEffect } from "../../domain/battle-damage-trigger-contract.js";
import { matchesTriggerEventPredicate } from "../trigger-event-predicate.js";
import { bindsAttackTarget, allowsTriggeringAttacker } from "../../domain/attack-trigger-contract.js";
import type { GameTimeline } from "../../domain/timeline.js";
import { damageBattleTimingAt, triggeringAttackAt } from "../trigger-event-binding.js";
import { sameHistoryIdentity } from "../history-binding.js";
import { cancelDamageEntry } from "./attack-lifecycle.js";
import { cancelBattleProgression, freezeActivationContext } from "./activation-context.js";
import type { ActivateMonsterEffectInput, EffectSelection } from "../../domain/input.js";
import type { PendingEffectResolutionDraft } from "../../domain/pending-effect.js";
import type { GameState, PlayingGameState } from "../../domain/state.js";
import type { TimingPointDraft } from "../../domain/timeline.js";
import { monsterTargetProcedures } from "../effects/target.js";
import { applyActivationProcedures } from "../effects/apply-activation-procedures.js";
import { applyEffectCosts } from "../effects/apply-effect-costs.js";
import { assertActivationSelectionStructure } from "../effects/activation-preparation.js";
import { enumerateMonsterEffectActivationSelections } from "../effects/monster-effect-selections.js";
import { GameRuleError } from "../errors.js";
import { createEventGroup, createRuleTimingBuilder, eventCause } from "../timeline.js";
import {
  validateMonsterEffectActivation,
} from "./monster-effect-activation.js";
import type { RuleContext } from "./context.js";
import { consumeEffectTurnUsage } from "./effect-turn-usage.js";
import { validateNameDeclaration } from "./name-declaration.js";
import { declaresAttribute, declaresNormalSummonBan, isPhaseTriggerMonsterEffect } from "../../domain/card.js";
import { optionalPhasePassEligible } from "../phase-trigger-eligibility.js";
import { consumePhaseTriggerUsage } from "./phase-trigger-usage.js";

export type MonsterEffectActivationResult =
  | { readonly status: "pending"; readonly state: PlayingGameState;
      readonly phasePassCancelled: boolean; readonly pending: PendingEffectResolutionDraft; readonly timingPoints: readonly TimingPointDraft[] }
  | { readonly status: "finished"; readonly state: GameState;
      readonly timingPoints: readonly TimingPointDraft[] };

export function applyActivateMonsterEffectRule(
  context: RuleContext,
  state: PlayingGameState,
  input: ActivateMonsterEffectInput,
  timeline?: GameTimeline,
): MonsterEffectActivationResult {
  const validated = validateMonsterEffectActivation(context, state, input);
  if (declaresAttribute(validated.effect) !== (input.declaredAttribute !== undefined))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Expected exactly the required attribute declaration");
  const declaration = validateNameDeclaration(context, declaresNormalSummonBan(validated.effect), input.declaredNameId);
  const oaths = "activationOaths" in validated.effect ? validated.effect.activationOaths : undefined;
  if (oaths && (!timeline || !meetsActivationOaths(context, { state, timeline }, input.playerId, oaths)))
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Activation oath excludes a prior actual action this turn");
  const eligibility = state.triggerTiming?.candidates.find(c => c.eligibilityId === state.triggerTiming?.pendingTriggerSelection);
  const delayed = "triggerCondition" in validated.effect &&
    bindsFlipOrDamageEvent(validated.effect.triggerCondition);
  const ownAttack = "triggerCondition" in validated.effect &&
    bindsAttackTarget(validated.effect.triggerCondition);
  const summon = "triggerCondition" in validated.effect &&
    validated.effect.triggerCondition.type === "opponent_normal_or_special_summoned";
  const triggerEvent = delayed || summon ? eligibility?.matchedEvents.at(-1) :
    (ownAttack || allowsTriggeringAttacker(validated.effect) || isBattleDamageTimingEffect(validated.effect) || isBattleEndTriggerEffect(validated.effect)) ? eligibility?.matchedEvents[0] : undefined;
  if (ownAttack || allowsTriggeringAttacker(validated.effect)) {
    if (!timeline || !triggerEvent || eligibility?.matchedEvents.length !== 1 ||
        eligibility.scopeId !== state.triggerTiming?.scopeId || eligibility.controllerId !== input.playerId ||
        !sameHistoryIdentity(eligibility.sourceCard, { instanceId: validated.source.instanceId, zoneVersion: validated.source.zoneVersion, definitionId: validated.source.definitionId, ownerId: validated.source.ownerId }) ||
        !sameHistoryIdentity(triggerEvent, state.attackContext?.declaration) ||
        !sameHistoryIdentity(triggerEvent, state.triggerTiming?.sourceEvent) ||
        (triggeringAttackAt(timeline, triggerEvent).playerId === input.playerId) !== ownAttack)
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Trigger must bind its selected attack declaration");
  }
  if (isBattleDamageTimingEffect(validated.effect)) {
    const start = timeline && triggerEvent ? damageBattleTimingAt(timeline, triggerEvent) : undefined;
    if (!start || !eligibility || eligibility.matchedEvents.length !== 1 ||
        eligibility.scopeId !== state.triggerTiming?.scopeId || eligibility.controllerId !== input.playerId ||
        !sameHistoryIdentity(eligibility.sourceCard, { instanceId: validated.source.instanceId,
          zoneVersion: validated.source.zoneVersion, definitionId: validated.source.definitionId, ownerId: validated.source.ownerId }) ||
        !sameHistoryIdentity(triggerEvent, state.triggerTiming?.sourceEvent) ||
        state.battleContinuation?.timing !== start.timing ||
        !sameHistoryIdentity(start.declaration, state.battleContinuation.declaration) ||
        !("triggerCondition" in validated.effect) ||
        !matchesTriggerEventPredicate(validated.effect.triggerCondition, start,
          { sourceCard: validated.source, controllerId: input.playerId, cardsById: context.cardsById }))
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Trigger must bind its selected battle timing");
  }
  if (isBattleEndTriggerEffect(validated.effect)) {
    const end = timeline && triggerEvent ? historyEventAt(timeline, triggerEvent) : undefined;
    if (!timeline || !triggerEvent || end?.type !== "damage_timing_started" || end.timing !== "end" ||
        !eligibility || eligibility.matchedEvents.length !== 1 || eligibility.scopeId !== state.triggerTiming?.scopeId ||
        !sameHistoryIdentity(triggerEvent, state.triggerTiming?.sourceEvent) ||
        !sameHistoryIdentity(end.declaration, state.battleContinuation?.declaration) ||
        !matchesBattleEndTrigger(context, timeline, triggerEvent, validated.source, input.playerId, validated.sourceZone, validated.effect))
      throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Trigger must bind its selected actual battle end and source");
  }
  const legalSelections = enumerateMonsterEffectActivationSelections(
    context, state, input.playerId, validated.effect, validated.source,
  );
  if (!legalSelections.some((selection) => sameSelection(selection, input.effectSelection))) {
    throw new GameRuleError("EFFECT_SELECTION_MISMATCH", "Monster effect activation selections are not currently legal");
  }
  const costResult = applyEffectCosts(
    context, state, input.playerId, validated.effect, validated.source,
    input.effectSelection.cost, eventCause(input),
  );
  const builder = createRuleTimingBuilder();
  builder.appendOperation({ value: costResult.state, eventGroups: costResult.eventGroups });
  if (costResult.status === "finished") {
    builder.closeTimingPoint("effect_resolution_completed");
    return { status: "finished", state: costResult.state, timingPoints: builder.takeClosedTimingPoints() };
  }

  const proceduresEffect = { ...validated.effect, activation: monsterTargetProcedures(
    context, costResult.state, input.playerId, validated.effect, validated.source,
  ) };
  assertActivationSelectionStructure(proceduresEffect, input.effectSelection);
  const procedures = applyActivationProcedures(
    context, costResult.state, input.playerId, proceduresEffect, validated.source,
    input.effectSelection.activation, eventCause(input), state.attackContext?.attacker,
  );
  procedures.eventGroups.forEach((group) => builder.appendEventGroup(group));
  const usageResult = consumeEffectTurnUsage(
    costResult.state,
    validated.source,
    validated.definition,
    validated.effect,
    input.playerId,
    eventCause(input),
    state,
  );
  const phaseUsageResult = isPhaseTriggerMonsterEffect(validated.effect) && validated.effect.turnLimit === undefined
    ? consumePhaseTriggerUsage(
      usageResult.state, validated.source, validated.effect,
      input.playerId, eventCause(input),
    )
    : { state: usageResult.state, eventGroups: [] };
  const phasePassCancelled = isPhaseTriggerMonsterEffect(validated.effect) &&
    optionalPhasePassEligible(context, state, input.playerId, validated.source, validated.effect, validated.definition.id);
  if (phasePassCancelled) builder.appendEventGroup(createEventGroup([{
    type: "progression_cancelled", cause: eventCause(input), progression: "next_phase", reason: "action_activated",
  }]));
  cancelBattleProgression(state, eventCause(input)).forEach(group => builder.appendEventGroup(group));
  const attackActivation = cancelDamageEntry(phaseUsageResult.state, eventCause(input));
  builder.appendOperation(attackActivation);
  const continuationId = `monster:${validated.source.instanceId}:${validated.effect.effectId}:${state.completedActionCount + 1}`;
  const building = state.chainLifecycle?.status === "chain_building" ? state.chainLifecycle : undefined;
  const sequenceId = building?.sequenceId ?? `chain:${continuationId}`;
  const chainNumber = (building?.chains.length ?? 0) + 1;
  const { instanceId, zoneVersion, definitionId, ownerId } = validated.source;
  const card = { instanceId, zoneVersion, definitionId, ownerId };
  const acquired = input.acquiredDefinitionId === undefined ? {} : { acquiredDefinitionId: input.acquiredDefinitionId };
  builder.appendEventGroup(createEventGroup([{
    type: "monster_effect_activated", ...acquired, ...publicEffectIdentity(validated.effect), cause: eventCause(input),
    ...declaration,
    ...(input.declaredAttribute && { declaredAttribute: input.declaredAttribute }),
    ...(eligibility?.destroyedMonster && { destroyedMonster: eligibility.destroyedMonster }),
    activationContext: freezeActivationContext(state),
    ...(triggerEvent === undefined ? {} : { triggerEvent }),
    card,
    playerId: input.playerId, sourceZone: validated.sourceZone,
    zoneIndex: validated.zoneIndex, effectId: validated.effect.effectId,
  }, ...usageResult.eventGroups.flatMap((group) => group.events),
  ...phaseUsageResult.eventGroups.flatMap((group) => group.events),
  ...(building ? [] : [{ type: "chain_started" as const, cause: eventCause(input), sequenceId }]), {
    type: "chain_added" as const, cause: eventCause(input), sequenceId, chainNumber,
    playerId: input.playerId,
    spellSpeed: validated.effect.activationType === "quick" ? 2 as const : 1 as const,
    ...(building ? { respondsToChainNumber: building.chains.length } : {}),
  }, ...draftActivationOaths(attackActivation.value, input.playerId, card, oaths ?? [],
    { sequenceId, chainNumber, continuationId, activationType: "monster_effect_activated" }, eventCause(input))]));
  builder.closeTimingPoint("effect_activated");

  return {
    status: "pending",
    phasePassCancelled,
    state: phasePassCancelled ? { ...attackActivation.value, pendingProgression: null } : attackActivation.value,
    pending: {
      continuationId,
      effectType: "monster", ...acquired, ...publicEffectIdentity(validated.effect), activatingPlayerId: input.playerId,
      ...(triggerEvent === undefined ? {} : { triggerEvent }),
      sourceCard: card,
      sourceZone: validated.sourceZone, sourceZoneIndex: validated.zoneIndex,
      ...(costResult.paidCards.length && { paidCards: costResult.paidCards }),
      sourcePresence: costResult.sourcePresence,
      completionStrategy: "none", effectDefinitionId: validated.definition.id,
      effectId: validated.effect.effectId,
      targetsById: [...procedures.targetsById].map(([targetId, targets]) => ({ targetId, targets })),
      returnPriorityToActivePlayer: state.chainLifecycle?.status !== "chain_building" &&
        validated.effect.activationType === "quick" &&
        state.priorityPlayerId !== state.activePlayerId && state.pendingProgression !== null,
      ...(state.battleStep === undefined ? {} : { battleStepAtActivation: state.battleStep }),
      ...(state.battleContinuation === undefined ? {} : { damageResume: { declaration: state.battleContinuation.declaration, timing: state.battleContinuation.timing } }),
      ...(state.attackContext === undefined ? {} : { attackResume: { kind: "attack" as const, declaration: state.attackContext.declaration } }),
      pendingProgressionAtActivation: state.pendingProgression,
      activationEvent: undefined,
    },
    timingPoints: builder.takeClosedTimingPoints(),
  };
}

function sameSelection(first: EffectSelection, second: EffectSelection): boolean {
  // A tribute group is unordered. Payment steps themselves remain ordered.
  const normalize = (selection: EffectSelection) => ({ ...selection, cost: selection.cost.map(payment =>
    payment.type === "tribute" ? { ...payment, cardInstanceIds: [...payment.cardInstanceIds].sort() } : payment) });
  return sameHistoryIdentity(normalize(first), normalize(second));
}
