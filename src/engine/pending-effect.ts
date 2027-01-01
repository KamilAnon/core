import { columnNegation } from "../domain/column-negation.js";
import { protectsActivation, spellTrapTargetNegation } from "./effects/negation-protection.js";
import { pendulumEffectById, isPendulumActivation, pendulumActivationEffect } from "./pendulum-zone.js";
import { hasNoOtherCardsInHandOrOnField, meetsEmptyZoneCondition } from "./activation-condition.js";
import { hasDifferentNameMember } from "./rules/field-member.js";
import { nextResolutionStep } from "./effects/resolve-effect.js";
import { getCardSelectionCandidates } from "./effects/card-selection.js";
import { discardedSource } from "./effects/discarded-source.js";
import { isBattleEndTriggerEffect } from "../domain/battle-damage-trigger-contract.js";
import { matchesBattleEndSource } from "./damage-end-trigger.js";
import { nonTunerCount } from "./synchro-material-count.js";
import { bindCounterDraws, bindSynchroDraws, usesSynchroDraw } from "./effects/draw-requirements.js";
import { battlePairAt, battleParticipantAt } from "./battle-participant.js";
import { summonCondition, summonBatch } from "./summon-success.js";
import { locateMonsterObject } from "../domain/monster-zones.js";
import { blocksResolution } from "./effects/spell-trap-immunity.js";
import { hasFieldProtection, consumingSpellNegation, fieldActivationNegation, fieldNegationSource, fieldTrapNegation, monsterCounterNegation } from "./rules/continuous-influence.js";
import { isDeclarationCardActivationEffect, bindsAttackTarget, allowsTriggeringAttacker } from "../domain/attack-trigger-contract.js";
import { triggeringAttackAt, triggeringBattleOpponentReference, triggeringAttackerReference } from "./trigger-event-binding.js";
import type { ResolutionEffectAction } from "../domain/input.js";
import type { EventCause } from "../domain/timeline.js";
import type { ActivatedMonsterEffect, CardDefinition, SpellEffect, SpellTrapIndependentEffect, TrapIndependentEffect } from "../domain/card.js";
import { resolutionContinuation } from "../domain/chain.js";
import type { TargetNegation } from "../domain/target-negation.js";
import type { EffectTargetsById } from "./effects/target.js";
import { originalNameNegation } from "../domain/original-name.js";
import { declaresAttribute, declaresDeckBanishment, declaresNormalSummonBan, resolutionActionsOf, materialSummonOf, spellTrapCardActivationEffect, spellEffectForActivation,
  spellIndependentEffectById, trapEffectForActivation, trapIndependentEffectById } from "../domain/card.js";
import { currentEquipTarget } from "./equip.js";
import { equippedMonster } from "../domain/equip.js";
import { damageBehindSummon } from "./trigger-event-predicate.js";
import { assertContinuationHistoryIdentity, bindHistoryChainReference, historyEventAt } from "./history-binding.js";
import { isNegatedCardActivationSource } from "../domain/chain.js";
import { chainLifecycleSchema, type Chain } from "../domain/chain.js";
import type {
  PendingEffectResolution,
  PendingEffectResolutionDraft,
} from "../domain/pending-effect.js";
import { pendingEffectResolutionSchema } from "../domain/pending-effect.js";
import { getOpponentPlayerId, type PlayingGameState } from "../domain/state.js";
import type { GameTimeline, TimingPoint } from "../domain/timeline.js";
import { cardObjectIdOf, isSameCardObject } from "../domain/card-object.js";
import type { RuleContext } from "./rules/context.js";

export function bindPendingEffectActivation(
  pending: PendingEffectResolutionDraft,
  committedTimingPoints: readonly TimingPoint[],
): PendingEffectResolution {
  const activationPoint = committedTimingPoints.at(-1);
  const activationGroup = activationPoint?.eventGroups.at(-1);
  const activationEvent = activationGroup?.events.find(({ type }) =>
    pending.effectType === "spell" ? pending.activationKind === "effect_activation"
      ? type === "spell_effect_activated" : type === "spell_activated"
      : pending.effectType === "trap" ? pending.activationKind === "effect_activation"
        ? type === "trap_effect_activated" : type === "trap_activated"
      : type === "monster_effect_activated"
  );
  const matchesPending = pending.effectType === "spell"
    ? pending.activationKind === "effect_activation"
      ? activationEvent?.type === "spell_effect_activated" &&
        activationEvent.card.instanceId === pending.sourceCard.instanceId &&
        activationEvent.playerId === pending.activatingPlayerId &&
        activationEvent.sourceZone === pending.sourceZone &&
        activationEvent.zoneIndex === pending.sourceZoneIndex && activationEvent.effectId === pending.effectId
      : activationEvent?.type === "spell_activated" &&
      activationEvent.card.instanceId === pending.sourceCard.instanceId &&
      activationEvent.playerId === pending.activatingPlayerId &&
      activationEvent.sourceZone === pending.sourceZone &&
      activationEvent.zoneIndex === pending.sourceZoneIndex && activationEvent.effectId === pending.effectId
    : pending.effectType === "trap"
    ? pending.activationKind === "effect_activation"
      ? activationEvent?.type === "trap_effect_activated" &&
        activationEvent.card.instanceId === pending.sourceCard.instanceId &&
        activationEvent.playerId === pending.activatingPlayerId &&
        activationEvent.sourceZone === pending.sourceZone &&
        activationEvent.zoneIndex === pending.sourceZoneIndex &&
        activationEvent.effectId === pending.effectId
      : activationEvent?.type === "trap_activated" &&
      activationEvent.card.instanceId === pending.sourceCard.instanceId &&
      activationEvent.playerId === pending.activatingPlayerId &&
      activationEvent.zoneIndex === pending.sourceZoneIndex &&
      activationEvent.effectId === pending.effectId
    : activationEvent?.type === "monster_effect_activated" &&
      activationEvent.card.instanceId === pending.sourceCard.instanceId &&
      activationEvent.playerId === pending.activatingPlayerId &&
      activationEvent.zoneIndex === pending.sourceZoneIndex &&
      activationEvent.effectId === pending.effectId;
  if (activationPoint?.closedBy !== "effect_activated" ||
      activationGroup === undefined || activationEvent === undefined || !matchesPending) {
    throw new Error("Pending effect activation timing-point invariant violated");
  }
  if (!("activationContext" in activationEvent) ||
      pending.battleStepAtActivation !== activationEvent.activationContext.battleStep)
    throw new Error("Pending battle step must match frozen activation context");
  return pendingEffectResolutionSchema.parse({
    ...pending,
    activationEvent: {
      timingPointId: activationPoint.timingPointId,
      eventGroupId: activationGroup.eventGroupId,
      eventId: activationEvent.eventId,
    },
  });
}

export function assertValidPendingEffectResolution(
  state: PlayingGameState,
  timeline: GameTimeline,
): void {
  const pending = state.pendingEffectResolution;
  if (pending === undefined) return;
  pendingEffectResolutionSchema.parse(pending);
  if (pending.battleStepAtActivation !== state.battleStep)
    throw new Error("Pending continuation lost its battle step");

  const progressionOwner = state.chainLifecycle?.status === "chain_resolving"
    ? state.chainLifecycle.chains[0]?.continuation : pending;
  const preservesOpponentWindow = progressionOwner?.returnPriorityToActivePlayer &&
    state.pendingProgression === progressionOwner.pendingProgressionAtActivation;
  if (state.priorityPlayerId !== (state.immediateTribute?.playerId ?? state.immediateSynchro?.playerId ?? pending.activatingPlayerId) ||
      (state.pendingProgression !== null && !preservesOpponentWindow)) {
    throw new Error("Pending effect resolution requires unopposed activating-player priority");
  }
  assertContinuationHistoryIdentity(pending, timeline);
  const sourcePoint = timeline.timingPoints.find(
    ({ timingPointId }) => timingPointId === pending.activationEvent.timingPointId,
  );
  if (sourcePoint?.closedBy !== "effect_activated") {
    throw new Error("Pending effect activation must belong to an effect-activated timing point");
  }
}

export function continuousCardSourceIsPresent(
  context: RuleContext,
  state: PlayingGameState,
  pending: NonNullable<PlayingGameState["pendingEffectResolution"]>,
): boolean {
  const definition = context.cardsById.get(pending.effectDefinitionId);
  if (pending.effectType === "trap" && pending.sourceZone === "graveyard") return true;
  const isContinuous = definition?.cardType === "spell"
    ? definition.spellType === "continuous" || definition.spellType === "field"
    : definition?.cardType === "trap" && definition.trapType === "continuous";
  const requiresEquip = pending.effectType === "spell" && pending.completionStrategy === "preserve_equip_spell" ||
    pending.effectType === "monster" && pending.sourceZone === "spell_trap_zone" && pending.triggerEvent !== undefined;
  if (!isContinuous && !requiresEquip && pending.completionStrategy !== "preserve_pendulum_spell") return true;
  const member = pending.effectType !== "monster" && pending.activationKind === "effect_activation" &&
    pending.effectId !== undefined
    ? definition?.cardType === "spell" ? spellIndependentEffectById(definition, pending.effectId)
      : definition?.cardType === "trap" ? trapIndependentEffectById(definition, pending.effectId) : undefined
    : undefined;
  if (member?.cost.some(cost => cost.actionType === "send_to_grave" && cost.card.type === "effect_source")) return true;
  const player = state.players[pending.activatingPlayerId];
  let source = pending.sourceZone === "field_zone"
    ? player.fieldZone : player.spellTrapZone[pending.sourceZoneIndex];
  // A shared quick effect keeps the original slot even when the opponent pays.
  if (member && "usableByEitherPlayer" in member && member.usableByEitherPlayer &&
      (!source || !isSameCardObject(source, pending.sourceCard))) {
    source = state.players[getOpponentPlayerId(pending.activatingPlayerId)].spellTrapZone[pending.sourceZoneIndex];
  }
  return source !== null && source !== undefined && source.presentation === "face_up" &&
    (!requiresEquip || equippedMonster(state, source) !== undefined) &&
    !isNegatedCardActivationSource(state.chainLifecycle, source) &&
    isSameCardObject(source, cardObjectIdOf(pending.sourceCard));
}

/** Validate the current identity before deciding whether its resolution is suppressed. */
export function currentPendingChain(state: PlayingGameState): Chain | undefined {
  const lifecycle = state.chainLifecycle;
  if (lifecycle?.status !== "chain_resolving") return undefined;
  chainLifecycleSchema.parse(lifecycle);
  const chain = lifecycle.chains[lifecycle.currentChainNumber - 1];
  if (chain === undefined || chain.resolutionStatus !== "pending" ||
      JSON.stringify(chain.continuation) !== JSON.stringify(state.pendingEffectResolution)) {
    throw new Error("Current Chain continuation invariant violated");
  }
  return chain;
}

// Leaving the field preserves suppression of an already activated effect.
// Turning face down clears it first, so a later departure carries no mark.
function targetNegationFor(state: PlayingGameState, pending: PendingEffectResolution, timeline?: GameTimeline) {
  const host = locateMonsterObject(state.players, pending.sourceCard);
  if (host) return host.monster.targetNegation;
  if (!timeline) return;
  for (let i = timeline.timingPoints.length - 1; i >= 0; --i) {
    const point = timeline.timingPoints[i]!;
    for (const group of point.eventGroups) for (const event of group.events) {
      if ((event.type === "card_moved" || event.type === "xyz_material_attached") &&
          isSameCardObject(event.fromObject.objectId, pending.sourceCard))
        return event.endedNegation?.lifetime === "while_targeted" ? event.endedNegation.turnNegation : event.endedNegation;
    }
  }
}

// The ward matches the original targets, but affects the monster using the effect.
function blocksTargetingNegation(context: RuleContext, state: PlayingGameState, pending: PendingEffectResolution,
  source: TargetNegation, timeline?: GameTimeline) {
  if (!timeline || pending.sourceZone !== "monster_zone") return false;
  const host = locateMonsterObject(state.players, pending.sourceCard);
  if (!host) return false;
  const origin = historyEventAt(timeline, source.activationEvent);
  if (!("activationContext" in origin)) throw new Error("Missing targeting negation activation");
  return blocksResolution({
    ...context, fieldSpellTrapImmunity: card => hasFieldProtection(context, state, card, "spell_trap_effects"),
  }, host.monster, {
    source: "effect_resolution", activationEvent: source.activationEvent,
    activatingPlayerId: origin.playerId, sourceCard: origin.card,
  });
}

export type CurrentPendingEffect = {
  definition: CardDefinition | undefined;
  // Independent Spell ignition already fits monster ignition in the inferred union.
  // Preserve the branches visible after narrowing by activationKind.
  effect: SpellEffect | ActivatedMonsterEffect | TrapIndependentEffect |
    Exclude<SpellTrapIndependentEffect, ActivatedMonsterEffect>;
  material: ReturnType<typeof materialSummonOf>;
  currentChain: Chain | undefined;
  equipUnavailable: boolean;
  counterNegation: ReturnType<typeof monsterCounterNegation>;
  targetNegation: TargetNegation | undefined;
  consumingNegation: ReturnType<typeof consumingSpellNegation>;
  fieldNegation: ReturnType<typeof fieldActivationNegation>;
  effectNegated: boolean;
  applicationFailure: "source_location_mismatch" | "condition_not_met" | undefined;
};

function requiresGraveyardRecovery(context: RuleContext, state: PlayingGameState,
  pending: PendingEffectResolution, effect: CurrentPendingEffect["effect"], timeline?: GameTimeline) {
  const all = resolutionActionsOf(effect);
  if (!all.some(action => action.actionType === "add_to_hand")) return false;
  const actions = effect.resolution.flatMap(segment => {
    const gate = segment.ifNumber;
    if (!gate || !segment.actions.some(a => a.actionType === "add_to_hand" ||
      (a.actionType === "selection" && a.selection.type === "choose_cards"))) return segment.actions;
    // Only discard a branch disproved by every placement of the returning monster.
    // An unrelated decision or an unresolved random result proves nothing.
    for (const action of all) {
      if (action.actionType === "selection" && action.selection.type === "choose_number" &&
          action.selection.selectionID === gate.selectionID) break;
      if (action.actionType === "roll_die" || action.actionType === "random_hand_discard") return segment.actions;
    }
    const { resolvingState, args } = pendingResolutionBindings(state, pending, effect, currentPendingChain(state), timeline);
    const step = (prefix: readonly ResolutionEffectAction[]) =>
      nextResolutionStep(context, resolvingState, effect, pending.activatingPlayerId, ...args(prefix));
    const excludes = (choice: ReturnType<typeof step>) => choice?.status === "choice" && choice.options.length > 0 &&
      choice.options.every(([answer]) => answer?.type === "choose_number" &&
        answer.selectionID === gate.selectionID && answer.value !== gate.value);
    const first = step([]);
    if (excludes(first)) return [];
    if (first?.status === "choice" && first.options.length && first.options.every(option =>
      option[0]?.type === "choose_zone" && option[1]?.type === "choose_position" && excludes(step(option)))) return [];
    return segment.actions;
  });
  return actions.some(action => {
    if (action.actionType !== "selection" || action.selection.type !== "choose_cards") return false;
    const selection = action.selection;
    if (selection.optional || action.requires?.type === "die_result") return false;
    if (!actions.some(a => a.actionType === "add_to_hand" && a.requires?.type !== "die_result" &&
      a.source.selectionID === selection.selectionID)) return false;
    // Determine what must be recovered before the restriction hides graveyard choices.
    const candidates = getCardSelectionCandidates(context, state, pending.activatingPlayerId,
      selection, { card: pending.sourceCard }, undefined, effect, "required_recovery_check");
    return candidates.length >= selection.count && candidates.every(c => c.zone === "graveyard");
  });
}

export function currentPendingEffect(context: RuleContext, state: PlayingGameState,
  pending: PendingEffectResolution, timeline?: GameTimeline): CurrentPendingEffect {
  const definition = context.cardsById.get(pending.effectDefinitionId);
  const effect = isPendulumActivation(definition, pending)
    ? pending.effectId === undefined ? pendulumActivationEffect : pendulumEffectById(definition, pending.effectId)
    : pending.effectType === "spell"
    ? definition?.cardType === "spell"
      ? pending.activationKind === "effect_activation" && pending.effectId !== undefined
        ? spellIndependentEffectById(definition, pending.effectId)
        : spellEffectForActivation(definition, pending.effectId) : undefined
    : pending.effectType === "trap"
    ? definition?.cardType === "trap"
      ? pending.activationKind === "effect_activation"
        ? trapIndependentEffectById(definition, pending.effectId!)
        : pending.effectId === undefined
          ? trapEffectForActivation(definition)
          : spellTrapCardActivationEffect(definition.effects)?.effectId === pending.effectId
            ? spellTrapCardActivationEffect(definition.effects)
            : trapIndependentEffectById(definition, pending.effectId) : undefined
    : definition?.cardType === "monster" && definition.monsterTraits.includes("effect")
      ? (definition.effects ?? []).find(({ effectId }) => effectId === pending.effectId)
      : undefined;
  if (effect === undefined || !("resolution" in effect)) {
    throw new Error("Pending effect definition invariant violated");
  }
  const currentChain = currentPendingChain(state);
  const material = materialSummonOf(effect);
  if (material) {
    const monster = pending.effectType === "monster";
    const validSource = monster
      ? definition?.cardType === "monster" && pending.completionStrategy === "none"
      : definition?.cardType === "spell" && pending.effectDefinitionId === pending.sourceCard.definitionId &&
        pending.effectId === spellTrapCardActivationEffect(definition.effects)?.effectId &&
        pending.completionStrategy === ("destroyAfterOpponentTurns" in definition && definition.destroyAfterOpponentTurns
          ? "preserve_timed_spell" : "send_non_continuous_spell_trap_to_grave");
    if (!timeline || !currentChain || !validSource || pending.activatingPlayerId !== state.priorityPlayerId ||
        currentChain.activationNegation)
      throw new Error("Invalid pending material summon member");
    const original = assertContinuationHistoryIdentity(pending, timeline);
    if (original.type !== (monster ? "monster_effect_activated" : "spell_activated") ||
        original.activationContext.turnNumber !== state.turnNumber ||
        bindHistoryChainReference(timeline, currentChain).event !== original)
      throw new Error("Invalid original material summon activation");
  }
  // Choices and resolution both require the original Equip endpoints.
  const equipUnavailable = pending.effectType === "spell" && pending.completionStrategy === "resolve_equip_spell" &&
    !currentEquipTarget(state, pending.sourceCard, context.cardsById);
  const fieldActivation = pending.effectType === "monster" && pending.sourceZone === "monster_zone" && !currentChain?.effectNegation;
  const counterNegation = fieldActivation ? monsterCounterNegation(context, state, pending.sourceCard) : undefined;
  const protectedActivation = protectsActivation(definition, pending);
  // Check the original activation targets, including non-field monster activations.
  const targetNegation = currentChain?.effectNegation || counterNegation || protectedActivation ? undefined
    : pending.effectType === "monster"
    ? (fieldActivation ? targetNegationFor(state, pending, timeline) : undefined)
      ?? state.targetingNegations?.find(entry => entry.source.turnNumber === state.turnNumber &&
        pending.targetsById.some(({ targets }) => targets.some(t => isSameCardObject(t.card, entry.target))) &&
        !blocksTargetingNegation(context, state, pending, entry.source, timeline))?.source
    : spellTrapTargetNegation(state, pending);
  const sourcePresent = continuousCardSourceIsPresent(context, state, pending);
  const canSuppress = !protectedActivation && !targetNegation && !currentChain?.effectNegation;
  const monsterOrPendulum = fieldActivation && !counterNegation && !targetNegation
    ? fieldActivationNegation(context, state, pending.sourceCard, pending.activatingPlayerId)
    : canSuppress && sourcePresent && isPendulumActivation(definition, pending)
      ? fieldNegationSource(context, state, "negate_field_activated_pendulum_effects") : undefined;
  const fieldSpell = canSuppress && pending.effectType === "spell" &&
    (pending.sourceZone === "spell_trap_zone" || pending.sourceZone === "field_zone");
  // Field activation survives movement of the Spell itself, including payment for a higher link.
  const column = canSuppress && pending.effectType !== "monster" && pending.sourceZone === "spell_trap_zone"
    ? columnNegation(state.players, pending.activatingPlayerId, pending.sourceZoneIndex, pending.sourceCard) : undefined;
  const suppression = monsterOrPendulum ?? column ?? (fieldSpell
    ? fieldNegationSource(context, state, "negate_field_activated_spell_effects") : undefined);
  const consumingNegation = fieldSpell && !suppression
    ? consumingSpellNegation(context, state, getOpponentPlayerId(pending.activatingPlayerId)) : undefined;
  // A required recovery can suppress the whole link before its first action.
  // Check live candidates here, never during activation or after the summon.
  const recoverySource = !targetNegation && !currentChain?.effectNegation && pending.effectType === "monster" &&
    pending.sourceZone === "banished"
    ? fieldNegationSource(context, state, "negate_banished_monster_mandatory_graveyard_recovery") : undefined;
  const trapNegation = canSuppress && pending.effectType === "trap" && pending.sourceZone === "spell_trap_zone"
    ? state.trapNegationsThisTurn?.find(entry => !isSameCardObject(entry.sourceObjectId, pending.sourceCard))?.source
      ?? fieldTrapNegation(context, state, pending.sourceCard) : undefined;
  const nameNegation = canSuppress && !counterNegation
    ? originalNameNegation(context.cardsById, state.players, pending.sourceCard.definitionId) : undefined;
  const fieldNegation = suppression ?? nameNegation ?? trapNegation ?? consumingNegation ?? (recoverySource &&
    requiresGraveyardRecovery(context, state, pending, effect, timeline) ? recoverySource : undefined);
  const bound = pending.effectType === "spell" && pending.sourceCountersAtActivation
    ? bindCounterDraws(effect, { counters: pending.sourceCountersAtActivation })
    : pending.effectType === "monster" && timeline && usesSynchroDraw(effect)
      ? bindSynchroDraws(effect, nonTunerCount(pending.sourceCard, timeline.timingPoints)) : effect;
  const condition = "activationAndResolutionCondition" in effect ? effect.activationAndResolutionCondition : undefined;
  const player = state.players[pending.activatingPlayerId];
  const conditionMet = !condition || (condition.type === "zone_empty"
    ? meetsEmptyZoneCondition(context, player, condition)
    : condition.type === "controller_has_different_name_member"
    ? hasDifferentNameMember(context, player, pending.sourceCard.definitionId, condition.fieldId)
    : hasNoOtherCardsInHandOrOnField(player, pending.sourceCard));
  return { definition, effect: bound, material, currentChain, equipUnavailable, consumingNegation, counterNegation, targetNegation, fieldNegation,
    effectNegated: currentChain?.effectNegation !== undefined || !!counterNegation || !!targetNegation || !!fieldNegation,
    applicationFailure: !sourcePresent ? "source_location_mismatch"
      : conditionMet ? undefined : "condition_not_met" };
}

/** Stop before simulating mutually exclusive private draws for a Fusion offer. */
export function needsFusionPrefix(effect: ReturnType<typeof currentPendingEffect>["effect"],
  answers: readonly ResolutionEffectAction[]) {
  const material = materialSummonOf(effect);
  if (material?.actionType !== "fusion_summon_with_materials") return false;
  const actions = resolutionActionsOf(effect);
  const prefix = actions.slice(0, actions.indexOf(material));
  // Commit the search before projecting the new hand and offering the optional summon.
  if (material.optional && prefix.some(a => {
    if (a.actionType !== "selection" || a.selection.type !== "choose_cards") return false;
    const { selectionID } = a.selection;
    return !answers.some(c => c.type === "choose_cards" && c.selectionID === selectionID);
  })) return true;
  const lastDraw = prefix.map(a => a.actionType).lastIndexOf("draw");
  return prefix.some((action, i) => {
    if (i >= lastDraw || action.actionType !== "selection" || action.selection.type !== "choose_player") return false;
    const { selectionID } = action.selection;
    return !answers.some(a => a.type === "choose_player" && a.selectionID === selectionID);
  });
}

/** Resolution and choice previews must see the same frozen source, targets and trigger. */
export function pendingResolutionBindings(state: PlayingGameState, pending: PendingEffectResolution,
  effect: ReturnType<typeof currentPendingEffect>["effect"], currentChain: Chain | undefined, timeline?: GameTimeline) {
  const declarationTrap = pending.effectType === "trap" && "activationKind" in effect && isDeclarationCardActivationEffect(effect);
  const cause: EventCause = {
    source: "effect_resolution",
    activationEvent: pending.activationEvent,
    activatingPlayerId: pending.activatingPlayerId,
    sourceCard: pending.sourceCard,
  };
  const targetsById: EffectTargetsById = new Map(
    (currentChain ? resolutionContinuation(currentChain) : pending).targetsById.map(({ targetId, targets }) => [targetId, targets]),
  );
  const { pendingEffectResolution: _pending, ...resolvingState } = state;
  const triggeringAttacker = (declarationTrap ||
      (pending.effectType === "monster" && "activationType" in effect && allowsTriggeringAttacker(effect))) && pending.triggerEvent !== undefined
    ? triggeringAttackerReference(timeline!, pending.triggerEvent) : undefined;
  const declaredTarget = pending.triggerEvent && timeline && "triggerCondition" in effect &&
    bindsAttackTarget(effect.triggerCondition) ? triggeringAttackAt(timeline, pending.triggerEvent).target : undefined;
  const triggeringBattleOpponent = pending.effectType === "monster" && pending.triggerEvent && timeline &&
    "triggerCondition" in effect
    ? declaredTarget?.type === "monster"
      ? { card: declaredTarget.card, zone: "monster_zone" as const, zoneIndex: declaredTarget.zoneIndex, playerId: declaredTarget.playerId }
      : effect.triggerCondition.type === "self_battle_damage_timing"
      ? triggeringBattleOpponentReference(timeline, pending.triggerEvent, pending.sourceCard)
      : isBattleEndTriggerEffect(effect)
        ? matchesBattleEndSource(timeline, pending.triggerEvent, pending.sourceCard, pending.activatingPlayerId,
            pending.sourceZone, effect)?.opponent : undefined
    : undefined;
  const triggeringDamage = pending.effectType === "monster" && pending.triggerEvent && timeline &&
    "triggerCondition" in effect && effect.triggerCondition.type === "self_summoned_by_damage_effect"
    ? damageBehindSummon(timeline, historyEventAt(timeline, pending.triggerEvent), effect.triggerCondition) : undefined;
  const summon = pending.effectType === "spell" && pending.triggerEvent && timeline
    ? historyEventAt(timeline, pending.triggerEvent) : undefined;
  const condition = summonCondition(effect);
  const discarded = pending.effectType === "monster" && pending.sourcePresence === "released_as_cost" &&
    pending.sourceZone === "hand" ? discardedSource(effect, pending.sourceCard,
      timeline?.timingPoints.find(p => p.timingPointId === pending.activationEvent.timingPointId)?.eventGroups) : undefined;
  const activation = timeline && (declaresAttribute(effect) || declaresDeckBanishment(effect) || declaresNormalSummonBan(effect) || ("triggerCondition" in effect &&
    effect.triggerCondition.type === "own_face_up_monster_destroyed_to_graveyard_by_opponent_effect"))
    ? historyEventAt(timeline, pending.activationEvent) : undefined;
  const args = (input: readonly ResolutionEffectAction[]) => [
    targetsById, input, cause,
    { card: pending.sourceCard, playerId: pending.activatingPlayerId,
      ...(activation?.type === "monster_effect_activated" && activation.declaredAttribute &&
        { declaredAttribute: activation.declaredAttribute }),
      ...(activation?.type === "monster_effect_activated" && activation.destroyedMonster &&
        { destroyedMonster: activation.destroyedMonster }),
      ...((activation?.type === "monster_effect_activated" || activation?.type === "spell_effect_activated" || activation?.type === "spell_activated") &&
        activation.declaredNameId !== undefined &&
        { declaredNameId: activation.declaredNameId }),
      ...(effect.resolution.some(segment => segment.actions.some(a =>
        a.actionType === "protect_battle_pair" || a.actionType === "modify_monster_stat" && a.source.type === "battle_pair")) && {
        battlePair: battlePairAt(timeline!, pending.activationEvent.timingPointId) }),
      ...("activationTiming" in effect && effect.activationTiming.battlingMonster && {
        battleMonster: battleParticipantAt(timeline!, pending.activationEvent.timingPointId, pending.activatingPlayerId).card }),
      ...((summon?.type === "monster_normal_summoned" || summon?.type === "monster_special_summoned") &&
        { summonedMonster: summon.card }),
      zone: pending.sourceZone, zoneIndex: pending.sourceZoneIndex, ...discarded,
      ...(pending.sourceZone === "banished" && { banishedPresentation: "face_up" as const }) },
    currentChain === undefined ? undefined : {
      sequenceId: currentChain.sequenceId,
      chainNumber: currentChain.chainNumber,
      activationEvent: currentChain.activationEvent,
    },
    triggeringAttacker,
    triggeringBattleOpponent,
    triggeringDamage?.amount,
    pending.triggerEvent && timeline && condition
      ? summonBatch(timeline, pending.triggerEvent, condition) : undefined,
    timeline?.timingPoints,
  ] as const;
  return { resolvingState, cause, args };
}
