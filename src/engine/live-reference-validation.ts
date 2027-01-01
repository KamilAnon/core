import { pendulumEffectById } from "./pendulum-zone.js";
import { usesSynchroDraw } from "./effects/draw-requirements.js";
import { isPendulumActivation } from "./pendulum-zone.js";
import { handMaterialCount } from "./fusion-material-selection.js";
import { nonTunerCount } from "./synchro-material-count.js";
import { summonBatch, isSummonSuccess, respondsToSummon } from "./summon-success.js";
import { assertPaidContinuation } from "./activation-payment-history.js";
import { isSameCardObject } from "../domain/card-object.js";
import { monsterSlots } from "../domain/monster-zones.js";
import { equipEffectCompletion } from "../domain/equip.js";
import { monsterEffectAllowsActivationLocation } from "../domain/monster-effect-location.js";
import { matchesBattleEndTrigger } from "./damage-end-trigger.js";
import { assertDamageLiveReferences } from "./damage-validation.js";
import { isDeclarationCardActivationEffect } from "../domain/attack-trigger-contract.js";
import { assertTriggerEventBinding } from "./trigger-event-binding.js";
import { assertAttackLiveReferences } from "./attack-validation.js";
import type { PlayingGameState } from "../domain/state.js";
import type { GameTimeline } from "../domain/timeline.js";
import { flattenTimeline } from "../domain/timeline.js";
import type { RuleContext } from "./rules/context.js";
import { assertContinuationHistoryIdentity, bindHistoryActivationDefinition, bindHistoryChainReference, historyEventAt, sameHistoryIdentity as same } from "./history-binding.js";
import { assertValidChainLifecycle } from "./chain.js";
import { assertValidPendingEffectResolution } from "./pending-effect.js";
import { matchesTriggerEventPredicate } from "./trigger-event-predicate.js";

export function assertValidLiveReferences(context: Pick<RuleContext, "cardsById">, state: PlayingGameState, timeline: GameTimeline): void {
  assertAttackLiveReferences(state, timeline, context);
  assertDamageLiveReferences(state, timeline);
  assertValidChainLifecycle(state, timeline);
  assertValidPendingEffectResolution(state, timeline);
  const lifecycle = state.chainLifecycle;
  const chains = lifecycle && lifecycle.status !== "idle" ? lifecycle.chains : [];
  for (const pending of [...chains.map(c => c.continuation), ...(state.pendingEffectResolution ? [state.pendingEffectResolution] : [])]) {
    const event = assertContinuationHistoryIdentity(pending, timeline);
    const { procedure } = bindHistoryActivationDefinition(context, event);
    if (procedure) assertPaidContinuation(context, procedure, pending, timeline);
    if (pending.sourceZone === "monster_zone") {
      const field = monsterSlots(state.players[pending.activatingPlayerId]);
      // A frozen activation survives removal. A surviving object cannot change its address.
      const current = field.findIndex(c => c && isSameCardObject(c, pending.sourceCard));
      if (pending.sourceZoneIndex >= field.length || (current !== -1 && current !== pending.sourceZoneIndex))
        throw new Error("Invalid monster activation address");
    }
    if (pending.effectType === "spell") {
      const definition = context.cardsById.get(pending.effectDefinitionId);
      if ((definition?.cardType === "monster" || pending.completionStrategy === "preserve_pendulum_spell") &&
          !isPendulumActivation(definition, pending))
        throw new Error("Invalid Pendulum card activation");
      const equip = definition?.cardType === "spell" && definition.spellType === "equip";
      const strategy = pending.activationKind === "card_activation" ? "resolve_equip_spell" :
        equip ? equipEffectCompletion(definition, pending.sourceZone, pending.effectId) : undefined;
      if (equip ? pending.completionStrategy !== strategy :
          (pending.sourceZone === "spell_trap_zone" && pending.completionStrategy === "none") ||
          pending.completionStrategy === "preserve_equip_spell" || pending.completionStrategy === "resolve_equip_spell")
        throw new Error("Equip completion strategy must match the activated declaration");
    }
    assertTriggerEventBinding(context, timeline, event, pending);
  }
  const activeQuota = chains.length ? flattenTimeline(timeline)
    .filter(e => e.type === "card_name_card_activation_reserved" || e.type === "card_name_card_activation_consumed" ||
      e.type === "card_name_card_activation_released")
    .filter(e => e.activation.sequenceId === chains[0]!.sequenceId) : [];
  // Only an active Chain binds the current ledger. Completed local Chains are independent.
  const latest = new Map(activeQuota.map(e => [`${e.playerId}:${e.cardDefinitionId}`, e]));
  for (const event of latest.values()) {
    const entry = state.cardNameCardActivationTurnUsages?.find(e => e.cardDefinitionId === event.cardDefinitionId &&
      e.playerId === event.playerId && e.turnNumber === event.turnNumber);
    if (!entry || event.consumedCountAfter !== entry.consumedCount || event.reservedCountAfter !== entry.reservations.length)
      throw new Error("Active quota summary disagrees with its current ledger");
  }
  for (const entry of state.cardNameCardActivationTurnUsages ?? []) {
    const definition = context.cardsById.get(entry.cardDefinitionId);
    if (!definition || definition.cardType === "monster" || definition.cardActivationLimit?.maximumActivationsPerTurn !== entry.maximumActivationsPerTurn)
      throw new Error("Current quota must match its card declaration");
    for (const reservation of entry.reservations) {
      const original = bindHistoryChainReference(timeline, reservation.activation).event;
      const chain = chains.find(c => c.sequenceId === reservation.activation.sequenceId && c.chainNumber === reservation.activation.chainNumber && same(c.activationEvent, reservation.activation.activationEvent));
      const facts = activeQuota.filter(e => e.type === "card_name_card_activation_reserved" && same(e.activation, reservation.activation) && e.playerId === entry.playerId && e.turnNumber === entry.turnNumber && same(e.card, reservation.card));
      if (!chain || chain.resolutionStatus !== "pending" || !same(original.card, reservation.card) || original.playerId !== entry.playerId || facts.length !== 1)
        throw new Error("Active reservation requires its exact pending Link and original reserve");
    }
  }
  for (const chain of chains) {
    const pending = chain.continuation;
    const definition = context.cardsById.get(pending.effectDefinitionId)!;
    if (definition.cardType !== "monster" && definition.cardActivationLimit && pending.effectType !== "monster" && pending.activationKind === "card_activation" && chain.resolutionStatus === "pending" &&
        !(state.cardNameCardActivationTurnUsages ?? []).some(e => e.reservations.some(r => r.activation.sequenceId === chain.sequenceId && r.activation.chainNumber === chain.chainNumber && same(r.activation.activationEvent, chain.activationEvent))))
      throw new Error("Limited pending card activation requires an exact reservation");
  }
  for (const window of [state.quickTiming?.window, lifecycle && lifecycle.status !== "idle" ? lifecycle.window : undefined]) {
    if (!window) continue;
    for (const id of window.sourceTimingPointIds) if (!timeline.timingPoints.some(p => p.timingPointId === id)) throw new Error("Missing live window timing point");
    window.sourceEvents.forEach(ref => historyEventAt(timeline, ref));
  }
  const scope = state.triggerScope;
  scope?.eventReferences.forEach(ref => historyEventAt(timeline, ref));
  if (scope?.type === "chain_sequence" && !flattenTimeline(timeline).some(e => e.type === "chain_added" && e.sequenceId === scope.sequenceId))
    throw new Error("Trigger scope requires its actual Chain members");
  if (state.triggerTiming) {
    const boundary = historyEventAt(timeline, state.triggerTiming.sourceEvent);
    if (boundary.type === "attack_declared" && (state.attackContext?.stage !== "declaration_response" ||
        !same(state.attackContext.declaration, state.triggerTiming.sourceEvent)))
      throw new Error("Attack trigger confirmation requires its current open declaration");
  }
  for (const eligibility of [...(scope?.eligibilities ?? []), ...(state.triggerTiming?.candidates ?? [])]) {
    if (eligibility.scopeId !== scope?.scopeId && eligibility.scopeId !== state.triggerTiming?.scopeId) throw new Error("Trigger eligibility requires its matching scope");
    eligibility.matchedEvents.forEach(ref => {
      historyEventAt(timeline, ref);
      if (scope?.scopeId === eligibility.scopeId && !scope.eventReferences.some(r => same(r, ref))) throw new Error("Trigger match must belong to its scope");
    });
    const definition = context.cardsById.get(eligibility.acquiredDefinitionId ?? eligibility.sourceCard.definitionId);
    const effect = eligibility.sourceType === "spell_effect" && definition?.cardType === "monster"
      ? pendulumEffectById(definition, eligibility.effectId)
      : definition?.effects?.find(e => "effectId" in e && e.effectId === eligibility.effectId);
    if (eligibility.sourceType === "spell_effect" &&
        (eligibility.sourceZone === "graveyard" || definition?.cardType === "spell" && definition.spellType === "equip")) {
      const ref = eligibility.matchedEvents[0]!;
      const move = historyEventAt(timeline, ref);
      const group = timeline.timingPoints.find(p => p.timingPointId === ref.timingPointId)
        ?.eventGroups.find(g => g.eventGroupId === ref.eventGroupId);
      if (definition?.cardType !== "spell" ||
          !effect || !("activationType" in effect) || effect.activationType !== "trigger" ||
          !group || !("triggerCondition" in effect) || !("activationLocation" in effect) || effect.activationLocation !== "graveyard" || eligibility.sourceZone !== "graveyard" ||
          eligibility.mandatory !== !effect.optional || eligibility.timingPolicy !== "occasion" || eligibility.matchedEvents.length !== 1 ||
          move.type !== "card_moved" || move.card.ownerId !== eligibility.controllerId ||
          !same(eligibility.sourceCard, { ...move.toObject.objectId,
            ownerId: move.card.ownerId, definitionId: move.card.definitionId }) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, move, {
            sourceCard: move.fromObject.objectId, controllerId: eligibility.controllerId, groupEvents: group.events,
          })) throw new Error(definition?.cardType === "spell" && definition.spellType === "equip"
            ? "Equip trigger requires its established source and exact graveyard movement"
            : "Spell trigger requires its exact graveyard movement");
    }
    if (eligibility.sourceType === "spell_card_activation") {
      const ref = eligibility.matchedEvents[0]!;
      const event = historyEventAt(timeline, ref);
      if (definition?.cardType !== "spell" || !("summonResponse" in definition && definition.summonResponse) ||
          !effect || !("activationKind" in effect) || effect.activationKind !== "card_activation" ||
          event.type !== "monster_special_summoned" || event.playerId !== eligibility.controllerId ||
          summonBatch(timeline, ref, { type: "summon_success" }).members.length !== 1)
        throw Error("Spell response requires a single Special Summon");
      continue;
    }
    if (eligibility.sourceType === "trap_card_activation") {
      const reference = eligibility.matchedEvents[0];
      const event = reference === undefined ? undefined : historyEventAt(timeline, reference);
      if (effect && "activationKind" in effect && respondsToSummon(effect)) {
        if (!event || !isSummonSuccess(event) || definition?.cardType !== "trap" || definition.trapType !== "normal")
          throw Error("Summon response requires a successful summon");
        continue;
      }
      if (!effect || !("activationKind" in effect) || !isDeclarationCardActivationEffect(effect) ||
          definition?.cardType !== "trap" || definition.trapType !== "normal" ||
          eligibility.sourceZone !== "spell_trap_zone" || eligibility.mandatory ||
          eligibility.matchedEvents.length !== 1 || event?.type !== "attack_declared" ||
          event.playerId === eligibility.controllerId || state.attackContext?.stage !== "declaration_response" ||
          !same(state.attackContext.declaration, reference) || !same(state.triggerTiming?.sourceEvent, reference))
        throw new Error("Private card eligibility requires its exact declared opposing attack");
      continue;
    }
    if (!effect || !("activationType" in effect) || effect.activationType !== "trigger") throw new Error("Trigger eligibility requires its actual declared effect");
    if ("triggerCondition" in effect && (effect.triggerCondition.type === "special_summoned_from_own_graveyard" ||
        effect.triggerCondition.type === "opponent_special_summoned" ||
        effect.triggerCondition.type === "opponent_normal_or_special_summoned")) {
      const event = historyEventAt(timeline, eligibility.matchedEvents[0]!);
      if (eligibility.matchedEvents.length !== 1 || !monsterEffectAllowsActivationLocation(effect, eligibility.sourceZone) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, event, {
            sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId,
          })) throw Error("Trigger requires the declared summon and source location");
    }
    if ("triggerCondition" in effect && effect.triggerCondition.type === "pendulum_summoned") {
      const event = historyEventAt(timeline, eligibility.matchedEvents[0]!);
      if (eligibility.sourceZone !== "spell_trap_zone" || eligibility.mandatory !== !effect.optional ||
          eligibility.matchedEvents.length !== 1 || !matchesTriggerEventPredicate(effect.triggerCondition, event, {
            sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId,
          })) throw Error("Pendulum trigger requires a successful Pendulum Summon");
    }
    if ("triggerCondition" in effect && effect.triggerCondition.type === "own_normal_summon") {
      const event = historyEventAt(timeline, eligibility.matchedEvents[0]!);
      if (eligibility.matchedEvents.length !== 1 || event.type !== "monster_normal_summoned" ||
          !same(event.card, eligibility.summonedMonster) || !matchesTriggerEventPredicate(effect.triggerCondition, event, {
            sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId, cardsById: context.cardsById,
          })) throw Error("Spell trigger must bind the observed Normal Summon");
    }
    if (effect.activation.some(a => a.selection.target.limitBy === "fusion_hand_material_count")) {
      const success = historyEventAt(timeline, eligibility.matchedEvents[0]!);
      if (success.type !== "monster_special_summoned" || success.summonMethod !== "fusion_summon" ||
          !same(success.card, eligibility.sourceCard) ||
          eligibility.fusionHandMaterialCount !== handMaterialCount(success.card, timeline.timingPoints))
        throw new Error("Hand material count must match this Fusion Summon");
    }
    if (effect.activation.some(a => a.selection.target.limitBy === "synchro_non_tuner_count") || usesSynchroDraw(effect)) {
      const success = historyEventAt(timeline, eligibility.matchedEvents[0]!);
      if (success.type !== "monster_special_summoned" || success.summonMethod !== "synchro_summon" ||
          !same(success.card, eligibility.sourceCard) ||
          eligibility.synchroNonTunerCount !== nonTunerCount(success.card, timeline.timingPoints))
        throw new Error("Non-Tuner count must match this Synchro Summon's materials");
    }
    if ("triggerCondition" in effect && ("asSynchroMaterial" in effect.triggerCondition ||
        "asFusionMaterial" in effect.triggerCondition)) {
      const synchro = "asSynchroMaterial" in effect.triggerCondition;
      const ref = eligibility.matchedEvents[0];
      const move = ref && historyEventAt(timeline, ref);
      const point = timeline.timingPoints.find(p => p.timingPointId === ref?.timingPointId);
      if (eligibility.sourceType !== "monster_effect" || eligibility.sourceZone !== "graveyard" ||
          eligibility.mandatory || eligibility.timingPolicy !== "occasion" || eligibility.matchedEvents.length !== 1 ||
          point?.closedBy !== (synchro ? "synchro_materials_completed" : "effect_resolution_segment_completed") ||
          move?.type !== "card_moved" ||
          move.toObject.playerId !== eligibility.controllerId ||
          !same(eligibility.sourceCard, { ...move.card, ...move.toObject.objectId }) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, move, {
            sourceCard: move.fromObject.objectId, controllerId: eligibility.controllerId,
            point, pointOpening: point.eventGroups[0]?.events[0],
          })) throw Error("Trigger requires its own material sent to the graveyard");
    }
    if ("triggerCondition" in effect && (effect.triggerCondition.type === "self_dealt_battle_damage" ||
      effect.triggerCondition.type === "self_destroyed_opponent_after_calculation")) {
      const reference = eligibility.matchedEvents[0];
      const event = reference && historyEventAt(timeline, reference);
      if (eligibility.mandatory !== !effect.optional || eligibility.timingPolicy !== (effect.optional ? "when_optional" : "occasion") ||
          eligibility.sourceZone !== "monster_zone" || eligibility.matchedEvents.length !== 1 || event?.type !== "battle_damage_calculated" ||
          state.battleContinuation?.timing !== "after_calculation" || !same(event.declaration, state.battleContinuation.declaration) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, event, {
            sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId,
          })) throw new Error("Battle trigger requires the matching calculation outcome");
    }
    if ("triggerCondition" in effect && (effect.triggerCondition.type === "controller_monster_destroyed_opponent_by_battle" ||
        effect.triggerCondition.type === "self_battled_damage_step_end" ||
        effect.triggerCondition.type === "equipped_monster_destroyed_opponent_to_graveyard")) {
      const reference = eligibility.matchedEvents[0];
      const end = reference && historyEventAt(timeline, reference);
      if (eligibility.mandatory !== !effect.optional ||
          eligibility.timingPolicy !== (effect.optional ? "when_optional" : "occasion") ||
          !monsterEffectAllowsActivationLocation(effect, eligibility.sourceZone) ||
          !reference || eligibility.matchedEvents.length !== 1 || end?.type !== "damage_timing_started" || end.timing !== "end" ||
          state.battleContinuation?.timing !== "end" || !same(end.declaration, state.battleContinuation.declaration) ||
          !same(reference, state.triggerTiming?.sourceEvent ?? scope?.eventReferences[0]) ||
          !matchesBattleEndTrigger(context, timeline, reference, eligibility.sourceCard, eligibility.controllerId, eligibility.sourceZone, effect))
        throw new Error("Battle-end eligibility requires its exact calculated and end closure");
    }
    for (const reference of eligibility.matchedEvents) {
      const event = historyEventAt(timeline, reference);
      if ("triggerCondition" in effect && (effect.triggerCondition.type === "monster_left_field" ||
          effect.triggerCondition.type === "counter_threshold_crossed") &&
          (eligibility.sourceType !== "trap_effect" || eligibility.sourceZone !== "spell_trap_zone" ||
           eligibility.mandatory !== !effect.optional || eligibility.timingPolicy !== "occasion" ||
           !matchesTriggerEventPredicate(effect.triggerCondition, event, {
             sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId,
           }))) throw new Error(effect.triggerCondition.type === "monster_left_field"
             ? "Counter trigger requires a matching monster departure"
             : "Counter trigger requires a matching threshold crossing");
      if (event.type === "xyz_material_attached")
        throw new Error("Attachment cannot supply trigger eligibility");
      if (event.type === "card_moved" && event.fromObject.zone === "xyz_material" &&
          (eligibility.sourceType !== "monster_effect" || eligibility.sourceZone !== "graveyard" ||
            eligibility.matchedEvents.length !== 1 || eligibility.controllerId !== event.card.ownerId ||
            eligibility.mandatory !== !effect.optional || !("triggerCondition" in effect) ||
            eligibility.timingPolicy !== (effect.optional && effect.triggerTiming === "when" ? "when_optional" : "occasion") ||
            effect.triggerCondition.type !== "self_moved" || !("activationLocation" in effect) || effect.activationLocation !== "graveyard" ||
            !same(eligibility.sourceCard, { ...event.card, ...event.toObject.objectId }) ||
            !matchesTriggerEventPredicate(effect.triggerCondition, event, {
              sourceCard: event.fromObject.objectId, controllerId: eligibility.controllerId,
            }))) throw new Error("Xyz material trigger must bind its own graveyard occurrence");
      if ((event.type === "attack_declared" || event.type === "attack_target_reselected") && (!("triggerCondition" in effect) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, event, {
            sourceCard: eligibility.sourceCard, controllerId: eligibility.controllerId,
          }))) throw new Error("Attack trigger eligibility must match its actual declared source and event");
    }
  }
}
