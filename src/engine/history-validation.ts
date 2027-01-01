import { fieldColumn } from "../domain/column-negation.js";
import { retainsTrapType } from "../domain/monster-properties.js";
import { isPendulumMonster, isPendulumSlot } from "./pendulum-zone.js";
import { battleEndSources } from "./damage-end-trigger.js";
import { matchesSummonMethod } from "./rules/summon-eligibility.js";
import { summonBatch, summonCondition } from "./summon-success.js";
import { isMonsterZoneIndex, mainMonsterSlotCount, monsterSlots } from "../domain/monster-zones.js";
import { matchesCounterNegation } from "../domain/counter-negation.js";
import { assertContinuousPlacements } from "./effects/continuous-counter-placement.js";
import { assertSpellActivationPlacements } from "./effects/spell-activation-counters.js";
import { removalAmount } from "./effects/remove-all-counters.js";
import { isCounterReplacement, recipientCounterType, placementAmount, qualifiesForCounter, requiresCounterQualification } from "../domain/card-counters.js";
import { matchesDestroyTargetLocation } from "./card-filter.js";
import { assertLinkedSelections } from "./linked-selection-validation.js";
import { assertSimultaneousHistory, assertUnmarkedAction } from "./simultaneous-history.js";
import { assertQuotaResponsibilities } from "./card-activation-validation.js";
import { canChangeMassPosition } from "./effects/mass-position-eligibility.js";
import { assertActivationPayments } from "./activation-payment-history.js";
import { assertXyzProvenance } from "./xyz-summon-validation.js";
import { assertXyzMaterialFlow } from "./xyz-material-validation.js";
import { assertMonsterStats } from "./monster-stat-validation.js";
import { assertEffectUsageHistory } from "./effect-usage-history.js";
import type { GameState } from "../domain/state.js";
import { assertNegatedSourceHistory } from "./negated-source-validation.js";
import { declaresDeckBanishment, resolutionActionsOf, type ResolutionAction } from "../domain/card.js";
import { isSameCardObject } from "../domain/card-object.js";
import { assertLifePointFinish } from "./life-point-validation.js";
import { assertDamageHistory } from "./damage-validation.js";
import { assertTriggerEventBinding } from "./trigger-event-binding.js";
import { assertAttackHistory } from "./attack-validation.js";
import { assertSpecialSummonHistoryFacts } from "./special-summon-history-query.js";
import { assertPlayerInfluenceHistory } from "./player-influence-validation.js";
import type { ChainReference } from "../domain/chain.js";
import { flattenTimeline, gameTimelineSchema, isContinuousCounterCause, type GameTimeline, type DomainEvent } from "../domain/timeline.js";
import type { RuleContext } from "./rules/context.js";
import { assertActivationNegationHistory } from "./activation-history.js";
import { bindHistoryActivationDefinition, bindHistoryChainReference, historyEventAt, isActivationEvent, originalMonsterTarget, resolutionTargetsAt, sameHistoryIdentity as same } from "./history-binding.js";

function trackDestruction(producers: readonly ResolutionAction[]) {
  return producers.length > 1 || producers.some(a => a.actionType === "destroy" &&
    (a.resultID !== undefined || a.source.type === "responded_effect_source" || a.source.type === "equipped_monster" ||
     a.source.type === "triggering_summons"));
}

/** Validate declared card identities anywhere in state/history without comparing their locations. */
export function assertKnownCardDefinitions(context: Pick<RuleContext, "cardsById">, value: unknown): void {
  if (Array.isArray(value)) { value.forEach(v => assertKnownCardDefinitions(context, v)); return; }
  if (!value || typeof value !== "object") return;
  const object = value as Record<string, unknown>;
  for (const key of ["definitionId", "effectDefinitionId", "cardDefinitionId"])
    if (typeof object[key] === "number" && !context.cardsById.has(object[key])) throw new Error(`Unknown ${key}: ${object[key]}`);
  Object.values(object).forEach(v => assertKnownCardDefinitions(context, v));
}
export function assertValidHistory(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline, state?: GameState): void {
  gameTimelineSchema.parse(timeline);
  assertHistorySemantics(context, timeline, state);
}

/** Both entry points validate the timeline structure before checking the same facts. */
export function assertHistorySemantics(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline, state?: GameState): void {
  assertKnownCardDefinitions(context, timeline);
  const events = flattenTimeline(timeline);
  assertXyzMaterialFlow(timeline.timingPoints, undefined, state?.players, undefined, state?.status === "playing" ? state.pendingSummon : undefined);
  assertBattleStepHistory(timeline);
  assertAttackHistory(timeline, context);
  assertDamageHistory(timeline, context);
  assertEffectUsageHistory(context, timeline, events, state);
  assertLifePointFinish(timeline.timingPoints, state);
  const producersByEvent = assertSimultaneousHistory(context, timeline);
  const pendingDestructions = new Map<string, Extract<DomainEvent, { type: "card_destroyed" }>>();
  const substitutions = new Map<string, number | "terminal">();
  const links = new Map<string, ChainReference>();
  const key = (ref: Pick<ChainReference, "sequenceId" | "chainNumber">) => `${ref.sequenceId}:${ref.chainNumber}`;
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) {
    assertSpellActivationPlacements(context, timeline, group.events);
    assertContinuousPlacements(context, group.events);
    for (const e of group.events) {
      if (e.type !== "counters_removed" || !isCounterReplacement(e)) continue;
      if (group.events.some(other => other !== e &&
          (other.type === "card_destroyed" || other.type === "counters_removed" && isCounterReplacement(other)) &&
          isSameCardObject(other.card, e.card) && producersByEvent.get(other) === producersByEvent.get(e)))
        throw new Error("Duplicate destruction or replacement of the same object");
    }
    for (const event of group.events) {
      if (event.type === "damage_inflicted" && event.redirectedBy) {
        const guard = context.cardsById.get(event.redirectedBy.definitionId);
        if (event.damageType !== "effect" || event.playerId === event.redirectedBy.playerId ||
            !("source" in event.cause) || event.cause.source !== "effect_resolution" ||
            event.cause.activatingPlayerId !== event.playerId ||
            guard?.cardType !== "monster" || !guard.redirectOpponentEffectDamageInAttackPosition)
          throw new Error("Invalid effect damage redirection");
      }
      if (event.type === "counters_removed" && event.substitute) {
        const payer = context.cardsById.get(event.card.definitionId);
        const expectedZone = payer?.cardType === "monster" ? "monster_zone" :
          payer?.cardType === "spell" && payer.spellType === "field" ? "field_zone" : "spell_trap_zone";
        const player = state?.players[event.playerId];
        const activation = point.eventGroups.flatMap(g => g.events).find(isActivationEvent);
        // A cost that pays the final LP ends the duel without creating an activation.
        const terminalCost = !activation && point.eventGroups.some(g =>
          g.events.some(e => e.type === "game_finished" && e.reason === "life_points_zero"));
        const turn = activation?.activationContext.turnNumber ?? (terminalCost ? "terminal" : undefined);
        const key = JSON.stringify([event.card.instanceId, event.card.zoneVersion]);
        if (!turn || !("inputType" in event.cause) || event.cause.inputType !== "activate_monster_effect" ||
            event.zone !== expectedZone || event.playerId !== event.cause.playerId ||
            (event.zone === "field_zone" && event.zoneIndex !== 0) ||
            (event.zone === "monster_zone" && player && !isMonsterZoneIndex(mainMonsterSlotCount(player), event.zoneIndex)) ||
            (event.zone === "spell_trap_zone" && player && event.zoneIndex >= player.spellTrapZone.length) ||
            !payer || !("substituteCounterCost" in payer) || payer.substituteCounterCost !== event.counterType ||
            substitutions.get(key) === turn)
          throw new Error("Invalid or repeated counter substitution");
        substitutions.set(key, turn);
      }
      if (event.type !== "counters_removed" || !("source" in event.cause) || event.cause.source !== "rule") continue;
      if (event.cause.rule === "substitute_destruction" && event.placementReplacement) continue;
      if (["counter_depletion", "targeted_self_destruction"].includes(event.cause.rule) && isCounterReplacement(event)) continue;
      if (event.cause.rule === "turn_end_influence_expiry") {
        const definition = context.cardsById.get(event.card.definitionId);
        if (event.zone !== "monster_zone" || event.after !== 0 || !definition ||
            qualifiesForCounter(definition, "monster_zone", event.counterType) ||
            !point.eventGroups.some(g => g.events.some(e => e.type === "player_influence_expired" &&
              e.playerId === event.playerId && same(e.cause, event.cause) &&
              e.influence.operation.type === "grant_monster_counter_qualification" &&
              e.influence.operation.counterType === event.counterType)))
          throw new Error("Counter clearance requires the loss of its grant");
        continue;
      }
      const resolution = group.events.find(e => e.type === "chain_resolved")?.cause;
      const source = resolution && "source" in resolution && resolution.source === "effect_resolution" &&
        context.cardsById.get(resolution.sourceCard.definitionId);
      if (event.cause.rule !== "counter_qualification_negated" || event.zone !== "monster_zone" ||
          event.playerId !== event.cause.playerId || event.after !== 0 || !requiresCounterQualification(event.counterType) ||
          (event.counterNegation ? !matchesCounterNegation(context.cardsById, event.counterNegation, event.card.definitionId) :
            !source || source.cardType === "monster" || !source.effects.some(e =>
              "influence" in e && e.influence.type === "negate_monster_counter_qualification")))
        throw new Error("Counter clearance requires a qualification-negating source");
    }
    const activated = group.events.find(e => e.type === "spell_activated" || e.type === "trap_activated");
    const immediate = group.events.filter(e => e.type === "counters_placed").filter(e => "inputType" in e.cause);
    const definition = activated && context.cardsById.get(activated.card.definitionId);
    const initial = definition && "activationCounters" in definition ? definition.activationCounters : undefined;
    if (immediate.length !== Object.keys(initial ?? {}).length || immediate.some((event, i) =>
        !activated || !same(event.cause, activated.cause) || !same(event.card, activated.card) ||
        event.playerId !== activated.playerId || event.zone !== activated.sourceZone || event.zoneIndex !== activated.zoneIndex ||
        event.targetId !== undefined || event.before !== 0 || initial?.[event.counterType] !== event.amount ||
        immediate.findIndex(other => other.counterType === event.counterType) !== i))
      throw new Error("Counter placement must match the card activation");
    if (group.events.some(e => e.type === "counters_removed" && "inputType" in e.cause && !isCounterReplacement(e)) &&
        !point.eventGroups.some(g => g.events.some(isActivationEvent)) &&
        !point.eventGroups.some(g => g.events.some(e => e.type === "game_finished" && e.reason === "life_points_zero")))
      throw new Error("Counter payment requires its activation");
    if (point.closedBy === "effect_activated" &&
        group.events.some(e => e.type === "card_moved" && e.movementCause === "effect_cost") &&
        !point.eventGroups.some(g => g.events.some(isActivationEvent)))
      throw new Error("Movement cost requires its activation");
    for (const event of group.events) {
      if (isActivationEvent(event)) {
        const { definition, effect, procedure } = bindHistoryActivationDefinition(context, event);
        const members = group.events.filter(e => e.type === "chain_added");
        if (members.length !== 1)
          throw new Error("Historical activation requires its unique same-group member");
        assertActivationPayments(context, point, event, procedure,
          { events, member: members[0]!, equipActivation: event.type === "spell_activated" &&
            definition.cardType === "spell" && definition.spellType === "equip" });
        assertTriggerEventBinding(context, timeline, event);
        if (effect && "resolution" in effect) assertLinkedSelections(context, resolutionActionsOf(effect),
          { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId }, events, producersByEvent, timeline);
        for (const related of group.events) {
          if (related.type === "source_effect_usage_consumed" || related.type === "card_name_effect_usage_consumed" ||
              related.type === "phase_trigger_usage_consumed" || related.type === "card_name_card_activation_reserved") {
            if (related.turnNumber !== event.activationContext.turnNumber ||
                (related.type === "phase_trigger_usage_consumed" && related.phase !== event.activationContext.phase))
              throw new Error("Activation quota fact differs from its frozen context");
          }
        }
      }
      if (event.type !== "chain_added") continue;
      const activations = group.events.filter(isActivationEvent);
      if (activations.length !== 1) throw new Error("Chain member requires exactly one activation in its group");
      const reference = { sequenceId: event.sequenceId, chainNumber: event.chainNumber,
        activationEvent: { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: activations[0]!.eventId } };
      bindHistoryChainReference(timeline, reference);
      if (links.has(key(reference))) throw new Error("Duplicate Chain member");
      links.set(key(reference), reference);
    }
  }
  const memberRef = (event: Pick<ChainReference, "sequenceId" | "chainNumber">) => {
    const ref = links.get(key(event));
    if (!ref) throw new Error("Missing exact Chain member");
    return ref;
  };
  // Only compare explicitly supplied facts within the same Chain, never the current scene.
  const contexts = new Map<string, NonNullable<ReturnType<typeof bindHistoryChainReference>["event"]["activationContext"]>>();
  for (const reference of links.values()) {
    const event = bindHistoryChainReference(timeline, reference).event;
    const first = contexts.get(reference.sequenceId);
    if (first && (first.turnNumber !== event.activationContext.turnNumber || first.phase !== event.activationContext.phase ||
        first.turnPlayerId !== event.activationContext.turnPlayerId ||
        first.battleStep !== event.activationContext.battleStep || first.damageTiming !== event.activationContext.damageTiming)) throw new Error("Chain activations must share their frozen context");
    contexts.set(reference.sequenceId, event.activationContext);
  }
  if (state?.status === "playing") for (const player of [state.players[0], state.players[1]]) {
    for (const card of [...monsterSlots(player), ...player.spellTrapZone, player.fieldZone]) {
      if (!card) continue;
      const turn = substitutions.get(JSON.stringify([card.instanceId, card.zoneVersion]));
      if (turn !== card.counterSubstitutionTurn) throw new Error("Counter substitution turn differs from payment history");
    }
  }
  const depleted = new Map<string, Extract<DomainEvent, { type: "counters_removed" }>>();
  const paidDepleted = new Map<string, Extract<DomainEvent, { type: "counters_removed" }>>();
  const damageLinks: Extract<DomainEvent["cause"], { source: "effect_resolution" }>[] = [];
  let calculated: Extract<DomainEvent, { type: "battle_damage_calculated" }> | undefined;
  let inDamage = false;
  let resolvedCause: DomainEvent["cause"] | undefined;
  const results = new Set<string>();
  const ended = new Set<string>();
  let terminal = false;
  for (const event of events) {
    if (terminal && (event.type === "chain_resolved" || event.type === "chain_added" || isActivationEvent(event) ||
        event.type === "chain_activation_skipped" || event.type === "chain_activation_negated" || event.type === "chain_effect_negated"))
      throw new Error("Activation responsibility cannot occur after game finish");
    if (event.type === "game_finished") terminal = true;
    if (event.type === "counters_removed" && isCounterReplacement(event)) {
      const definition = context.cardsById.get(event.card.definitionId);
      if (event.amount !== 1 || event.successfulResultID !== undefined ||
          (event.placementReplacement ? event.replacementEffectId !== undefined :
          !definition?.effects?.some(e => e.effectId === event.replacementEffectId &&
            "influence" in e && e.influence.type === "replace_self_effect_destruction" &&
            e.influence.counterType === event.counterType)))
        throw new Error("Invalid counter destruction replacement");
    }
    if (event.type === "counters_removed" && "source" in event.cause && (event.cause.source === "battle" ||
        event.cause.source === "rule" && event.cause.rule === "substitute_destruction")) {
      if (!event.placementReplacement || event.zone !== "monster_zone")
        throw new Error("Invalid placement destruction replacement");
    } else if (event.type === "counters_removed" && "inputType" in event.cause &&
        event.cause.inputType === "process_end_phase_destruction") {
      if (!isCounterReplacement(event) || event.zone !== "monster_zone" || event.card.instanceId !== event.cause.cardInstanceId &&
          !event.cause.companions?.some(object => isSameCardObject(object, event.card)))
        throw new Error("End Phase replacement requires its summoned monster");
    } else if (event.type === "counters_removed" && isCounterReplacement(event) &&
        !("source" in event.cause && event.cause.source === "rule" && ["counter_depletion", "targeted_self_destruction"].includes(event.cause.rule))) {
      const producer = producersByEvent.get(event);
      const cause = event.cause;
      if (!("source" in cause) || cause.source !== "effect_resolution" || producer?.actionType !== "destroy")
        throw new Error("Invalid counter destruction replacement");
      const origin = producer.source;
      if (origin.type === "matching" && !matchesDestroyTargetLocation(origin.filter, cause.activatingPlayerId, event))
        throw new Error("Replacement outside destruction scope");
      if (origin.type === "target") {
        if (!resolutionTargetsAt(timeline, cause.activationEvent).some(e =>
            e.targetId === origin.targetID && same(e.card, event.card)))
          throw new Error("Replacement requires the targeted source");
      }
    } else if (event.type === "counters_removed" && !("inputType" in event.cause) && event.cause.source !== "rule") {
      const producer = producersByEvent.get(event);
      if (event.cause.source !== "effect_resolution" || !(producer?.actionType === "remove_all_counters"
          ? event.after === 0 && event.successfulResultID === undefined
          : producer?.actionType === "remove_source_counters" && isSameCardObject(event.card, event.cause.sourceCard) &&
            event.counterType === producer.counterType && event.successfulResultID === producer.resultID &&
            event.amount === removalAmount(event.before, producer.quantity)))
        throw new Error("Counter removal must match its declared action");
    }
    // Payment destruction follows its simultaneous removal group, before targeting or activation.
    const cause = event.cause;
    const depletionFact = "source" in cause && cause.source === "rule" && cause.rule === "counter_depletion";
    if (!depletionFact && event.type !== "counters_removed") paidDepleted.clear();
    if (event.type === "counters_removed" && !isCounterReplacement(event) &&
        ("inputType" in event.cause || event.cause.source === "effect_resolution")) {
      const definition = context.cardsById.get(event.card.definitionId);
      if (event.after === 0 && definition && "destroyOnCounterDepletion" in definition &&
          definition.destroyOnCounterDepletion === event.counterType)
        ("inputType" in event.cause ? paidDepleted : depleted).set(event.card.instanceId, event);
    }
    if (event.type === "damage_timing_started" && event.timing === "start") inDamage = true;
    if (event.type === "battle_damage_calculated") calculated = event;
    if (event.type === "damage_timing_ended" && event.timing === "after_calculation" ||
        event.type === "battle_damage_calculation_skipped") {
      inDamage = false;
      calculated = undefined;
      damageLinks.length = 0;
    }
    if (event.type === "chain_resolved") {
      resolvedCause = event.cause;
      if (inDamage && !calculated && "source" in resolvedCause && resolvedCause.source === "effect_resolution")
        damageLinks.push(resolvedCause);
    }
    if (event.type === "chain_ended") {
      depleted.clear();
      resolvedCause = undefined;
    }
    if ("source" in cause && cause.source === "rule" && cause.rule === "targeted_self_destruction") {
      if (event.type === "card_destroyed" || event.type === "counters_removed") {
        const location = event.type === "card_destroyed" ? event.location : event;
        let selected = resolvedCause && "source" in resolvedCause && resolvedCause.source === "effect_resolution"
          ? originalMonsterTarget(timeline, resolvedCause.activationEvent, cause.host) : undefined;
        const pair = calculated?.result.combatants;
        if (!resolvedCause && pair && (isSameCardObject(pair.attacker.card, cause.host) ||
            pair.target.type === "monster" && isSameCardObject(pair.target.card, cause.host))) {
          selected = damageLinks.map(link => originalMonsterTarget(timeline, link.activationEvent, cause.host))
            .find(target => target && target.location.presentation !== "face_down");
        }
        if (!selected || selected.location.presentation === "face_down" || !same(event.card, selected.card) ||
            location.zone !== "monster_zone" || location.playerId !== cause.playerId ||
            !context.cardsById.get(event.card.definitionId)?.effects?.some(e => e.effectId === cause.effectId &&
              "influence" in e && e.influence.type === "destroy_self_after_targeted_link") ||
            (event.type === "card_destroyed" ? event.reason !== "effect" : !isCounterReplacement(event)))
          throw new Error("Invalid targeted self-destruction source");
        if (event.type === "card_destroyed") pendingDestructions.set(event.card.instanceId, event);
      } else if (event.type === "card_moved" && event.method === "destroy" && event.movementCause === "effect_resolution" &&
          same(pendingDestructions.get(event.card.instanceId)?.cause, cause) &&
          isSameCardObject(cause.host, event.fromObject.objectId)) {
        pendingDestructions.delete(event.card.instanceId);
      } else throw new Error("Unexpected targeted self-destruction event");
    }
    if (depletionFact) {
      if (event.type === "card_destroyed" || event.type === "counters_removed") {
        const location = event.type === "card_destroyed" ? event.location : event;
        const paid = paidDepleted.get(event.card.instanceId);
        const removed = paid ?? depleted.get(event.card.instanceId);
        if (paid && !paid.substitute && event.type === "counters_removed" && !event.placementReplacement)
          throw new Error("Invalid payment depletion replacement");
        if (!removed || (!paid && !same(removed.cause, resolvedCause)) || !same(removed.card, event.card) ||
            (paid && (paid.playerId !== location.playerId || paid.zone !== location.zone ||
              paid.zoneIndex !== location.zoneIndex)) ||
            event.type === "card_destroyed" && event.reason !== "effect" || location.playerId !== cause.playerId)
          throw new Error("Invalid counter depletion responsibility");
        (paid ? paidDepleted : depleted).delete(event.card.instanceId);
        if (event.type === "card_destroyed") pendingDestructions.set(event.card.instanceId, event);
      } else if (event.type === "card_moved" && event.method === "destroy" &&
          event.movementCause === "effect_resolution" && event.toObject.zone === "graveyard") {
        const destroyed = pendingDestructions.get(event.card.instanceId);
        if (!destroyed || !same(destroyed.cause, event.cause) ||
            !isSameCardObject(destroyed.card, event.fromObject.objectId))
          throw new Error("Missing counter depletion destruction");
        pendingDestructions.delete(event.card.instanceId);
      } else throw new Error("Unexpected counter depletion fact");
    }
    if (event.type === "counters_placed" && !("inputType" in event.cause) && !isContinuousCounterCause(event.cause)) {
      const producer = producersByEvent.get(event);
      const cause = event.cause;
      const recipient = context.cardsById.get(event.card.definitionId);
      if (producer?.actionType !== "place_counter") throw new Error("Missing counter placement action");
      const amount = producer.amount;
      const requested = typeof amount === "number" ? amount : events.slice(0, events.indexOf(event)).filter(e => {
        if (e.type !== "card_destroyed" || !same(e.cause, cause)) return false;
        const destruction = producersByEvent.get(e);
        return destruction?.actionType === "destroy" && destruction.resultID === amount.resultID;
      }).length;
      if (!requested ||
          (typeof producer.counterType === "string" ? producer.counterType : recipientCounterType(recipient)) !== event.counterType ||
          placementAmount(recipient?.counterLimits, event.counterType, event.before, requested,
            "limit" in producer ? producer.limit : undefined) !== event.amount ||
          !("source" in cause) || cause.source !== "effect_resolution")
        throw new Error("Counter placement must match its declared action");
      if (producer.source.type === "own_monsters") {
        if (event.targetId !== undefined || event.zone !== "monster_zone" || event.playerId !== cause.activatingPlayerId)
          throw new Error("Counter placement requires an allied monster");
      } else if (producer.source.type === "effect_source") {
        if (event.targetId !== undefined || !same(cause.sourceCard, event.card))
          throw new Error("Counter placement must match the source occurrence");
      } else if (producer.source.type === "triggering_battle_opponent") {
        const activation = historyEventAt(timeline, cause.activationEvent);
        const opponent = activation.type === "monster_effect_activated" && activation.triggerEvent
          ? battleEndSources(timeline, activation.triggerEvent).find(s => isSameCardObject(s.sourceCard, activation.card))?.opponent
          : undefined;
        if (event.targetId !== undefined || event.zone !== "monster_zone" || !opponent || !same(opponent.card, event.card))
          throw new Error("Counter placement must match the battle opponent");
      } else if (producer.source.type === "summoned_monster") {
        if (event.targetId !== undefined || !events.slice(0, events.indexOf(event)).some(e =>
          e.type === "card_moved" && e.successfulResultID === producer.requires?.resultID &&
          e.toObject.zone === "monster_zone" && same(e.cause, cause) && isSameCardObject(e.toObject.objectId, event.card)))
          throw new Error("Counter placement must match the summoned occurrence");
      } else {
        if (producer.source.targetID !== event.targetId ||
            !resolutionTargetsAt(timeline, cause.activationEvent).some(e =>
              e.targetId === event.targetId && same(e.card, event.card)))
          throw new Error("Counter placement must match the selected occurrence");
      }
    }
    if (event.type === "effect_not_applied" && event.actionType === "equip_spell" &&
        (!("source" in event.cause) || event.cause.source !== "effect_resolution"))
      throw new Error("Missing equip source requires a resolution cause");
    if ("source" in event.cause && event.cause.source === "effect_resolution") {
      const cause = event.cause;
      const source = historyEventAt(timeline, cause.activationEvent);
      if (!isActivationEvent(source) || !same(source.card, event.cause.sourceCard) || source.playerId !== event.cause.activatingPlayerId ||
          events.indexOf(source) >= events.indexOf(event) || ![...links.values()].some(ref => same(ref.activationEvent, cause.activationEvent)))
        throw new Error("Effect resolution cause must bind its exact earlier activation");
      const { effect, definition } = bindHistoryActivationDefinition(context, source);
      if (effect && "resolution" in effect && !producersByEvent.has(event)) assertUnmarkedAction(event, effect.resolution);
      if (event.type === "card_destroyed" && event.negatedSummon) {
        const link = [...links.values()].find(r => same(r.activationEvent, cause.activationEvent));
        if (link?.chainNumber !== 1 || !effect || !("summonNegation" in effect) ||
            !effect.summonNegation || !matchesSummonMethod(effect.summonNegation, event.negatedSummon) || event.reason !== "effect")
          throw Error("Summon destruction requires its first-link negation branch");
      } else if (effect && "resolution" in effect && (event.type === "card_destroyed" && event.reason === "effect" ||
          event.type === "effect_not_applied" && event.actionType === "destroy")) {
        const producers = resolutionActionsOf(effect).filter(a => a.actionType === "destroy");
        const producer = producersByEvent.get(event) ?? (producers.length === 1 ? producers[0] : undefined);
        if (producer?.actionType !== "destroy") throw new Error("Missing destruction action attribution");
        const origin = producer.source;
        if (origin.type === "responded_effect_source" || origin.type === "equipped_monster") {
          if (event.type === "effect_not_applied" && (event.targetId !== undefined ||
              (event.reason !== "source_missing" && event.reason !== "no_eligible_cards")))
            throw new Error("Invalid unavailable destruction source");
          if (origin.type === "responded_effect_source") {
            const link = [...links.values()].find(r => same(r.activationEvent, cause.activationEvent))!;
            const prior = memberRef({ sequenceId: link.sequenceId, chainNumber: link.chainNumber - 1 });
            const original = bindHistoryChainReference(timeline, prior).event;
            if (event.type === "card_destroyed" && (!same(event.card, original.card) ||
                event.location.zone !== original.sourceZone))
              throw new Error("Destruction must identify the directly answered field object");
          } else if (event.type === "card_destroyed") {
            // Even an initial relation with no setup history must release the
            // same two endpoints when this destruction takes the monster away.
            const release = events.find(e => e.type === "equip_changed" && isSameCardObject(e.source, source.card) &&
              (e.outcome === "target_lost" || e.outcome === "source_lost"));
            if (release?.type !== "equip_changed" || !isSameCardObject(release.monster, event.card) ||
                events.indexOf(release) <= events.indexOf(event) || event.location.zone !== "monster_zone")
              throw new Error("Destruction must identify the equipped monster of this source");
          }
        } else if (origin.type === "target") {
          const selected = resolutionTargetsAt(timeline, cause.activationEvent).filter(e => e.targetId === origin.targetID);
          if (event.type === "card_destroyed" ? !selected.some(e => same(e.card, event.card) ||
              e.location.playerId === event.location.playerId && retainsTrapType(context.cardsById.get(e.card.definitionId)) &&
              same({ ...e.card, zoneVersion: e.card.zoneVersion + 1 }, event.card) &&
              (e.location.zone === "spell_trap_zone" && event.location.zone === "monster_zone" &&
                events.some(m => m.type === "monster_special_summoned" && m.sourceZone === "spell_trap_zone" &&
                  same(m.card, event.card)) ||
               e.location.zone === "monster_zone" && event.location.zone === "spell_trap_zone" &&
                events.some(m => m.type === "card_moved" && m.fromObject.zone === "monster_zone" &&
                  m.toObject.zone === "spell_trap_zone" && isSameCardObject(m.fromObject.objectId, e.card) &&
                  isSameCardObject(m.toObject.objectId, event.card)))) :
              event.targetId !== origin.targetID && (event.targetId !== undefined || selected?.length))
            throw new Error("Destruction must match its declared source and frozen target");
        } else if (event.type === "effect_not_applied") {
          if (event.targetId !== undefined) throw new Error("Unexpected target for non-targeted destruction");
        } else if (origin.type === "triggering_summons") {
          const condition = summonCondition(effect);
          if (!("triggerEvent" in source) || !source.triggerEvent || !condition ||
              event.location.zone !== "monster_zone" || !summonBatch(timeline, source.triggerEvent, condition).members
                .some(member => same(member.card, event.card) && (!condition.summoningPlayer ||
                  (member.playerId === source.playerId) === (condition.summoningPlayer === "self"))))
            throw Error("Destruction must belong to the triggering summon batch");
        } else if (origin.type === "matching" &&
            (producer.requireContinuousType || producer.requireEquipped || producer.requireEquipSource)) {
          const card = context.cardsById.get(event.card.definitionId);
          if (!matchesDestroyTargetLocation(origin.filter, source.playerId, event.location) ||
              event.location.presentation === "face_down" ||
              (producer.requireEquipped && card?.cardType !== "monster") ||
              (producer.requireEquipSource && !events.some(e => e.type === "equip_changed" &&
                e.outcome === "source_lost" && isSameCardObject(e.source, event.card))) ||
              (producer.requireContinuousType === "spell" && !(card?.cardType === "spell" && card.spellType === "continuous")) ||
              (producer.requireContinuousType === "trap" && !(card?.cardType === "trap" && card.trapType === "continuous")))
            throw new Error("Destruction contradicts the declared matching scope");
        }
      }
      // Both procedure negation and ordinary destruction must pair with their own movement.
      if (event.type === "card_destroyed" && event.reason === "effect" && effect && "resolution" in effect &&
          trackDestruction(resolutionActionsOf(effect).filter(a => a.actionType === "destroy"))) {
        if (pendingDestructions.has(event.card.instanceId)) throw new Error("Duplicate destruction");
        pendingDestructions.set(event.card.instanceId, event);
      }
      if (event.type === "card_moved" && event.method === "destroy" && event.movementCause === "effect_resolution" &&
          effect && "resolution" in effect && trackDestruction(resolutionActionsOf(effect).filter(a => a.actionType === "destroy"))) {
        const destroyed = pendingDestructions.get(event.card.instanceId);
        const producer = destroyed?.negatedSummon ? undefined : producersByEvent.get(event) ?? resolutionActionsOf(effect).find(a => a.actionType === "destroy");
        if (producer?.actionType === "destroy" && producer.destination.zone === "banished" &&
            event.toObject.zone !== "banished" && event.toObject.zone !== "disappeared")
          throw Error("Destroyed member must be banished");
        const pendulumRedirect = event.toObject.zone === "extra_deck" && event.toObject.presentation === "face_up" &&
          !destroyed?.negatedSummon && (destroyed?.location.zone === "monster_zone" ||
            destroyed?.location.zone === "spell_trap_zone" && destroyed.location.presentation === "face_up" &&
            isPendulumSlot(destroyed.location.zoneIndex)) &&
          isPendulumMonster(context.cardsById.get(destroyed.card.definitionId));
        if (!destroyed || !same(destroyed.cause, cause) || !isSameCardObject(destroyed.card, event.fromObject.objectId) ||
            producersByEvent.get(destroyed) !== producersByEvent.get(event) ||
            event.toObject.playerId !== destroyed.card.ownerId ||
            !(pendulumRedirect || event.toObject.zone === "graveyard" || destroyed.location.zone === "monster_zone" &&
              (event.toObject.zone === "banished" && event.toObject.presentation === "face_up" ||
                event.toObject.zone === "disappeared" && producer?.actionType === "destroy" && producer.source.type === "triggering_summons")))
          throw new Error("Destruction movement must belong to its original action and owner");
        pendingDestructions.delete(event.card.instanceId);
      }
      if (event.type === "effect_not_applied" && event.actionType === "equip_spell" &&
          (source.type !== "spell_effect_activated" || definition.cardType !== "spell" ||
           definition.spellType !== "equip" || event.reason !== "source_location_mismatch"))
        throw new Error("Missing equip source requires an independent Equip Spell effect");
      if (effect && "resolution" in effect && (event.type === "battle_position_changed" ||
          (event.type === "effect_not_applied" && event.actionType === "set_battle_position"))) {
        const path = event.positionActionPath;
        const positions = resolutionActionsOf(effect).filter(a => a.actionType === "set_battle_position");
        const action = path ? effect.resolution[path[0]]?.actions[path[1]] :
          positions.length === 1 ? positions[0] : undefined;
        if (action?.actionType !== "set_battle_position")
          throw new Error("Mass position or other position event must identify its declared action");
        if (event.type === "battle_position_changed" && Boolean(event.suppressFlipTriggers) !==
            ("suppressFlipTriggers" in action && Boolean(action.suppressFlipTriggers)))
          throw new Error("Flip trigger suppression must match the declared position action");
        if ("scope" in action) {
          if (event.type === "battle_position_changed") {
            const candidate = { card: { ...event.card, position: event.from }, playerId: event.playerId, zoneIndex: event.zoneIndex };
            if (event.reason !== "effect" || event.to !== (action.position === "toggle" ?
                event.from === "attack" ? "face_up_defense" : "attack" : action.position) ||
                !canChangeMassPosition(context, source.playerId, action, candidate))
              throw new Error("Mass position must match the declared filter, direction and player scope");
          } else if (event.reason !== "no_eligible_cards" || event.targetId !== undefined) {
            throw new Error("Mass position can only miss an empty set");
          }
        } else if ("source" in action) {
          if (event.type === "battle_position_changed" ?
            !isSameCardObject(event.card, source.card) || event.to !== "face_up_defense" ||
            event.from !== "attack" || event.reason !== "effect" :
            event.targetId !== undefined || !["already_in_position", "source_missing", "source_location_mismatch"].includes(event.reason))
            throw new Error("Self position fact requires its frozen field source");
        } else if (path) {
          // Relabelling an out-of-scope mass change as the adjacent targeted action must not bypass validation.
          const target = resolutionTargetsAt(timeline, cause.activationEvent).find(e => e.targetId === action.targets.targetID);
          if (target?.type !== "target_selected" || (event.type === "battle_position_changed" ?
            !same(target.card, event.card) || event.reason !== "effect" || event.to === event.from ||
            event.to !== (action.position === "toggle" ? event.from === "attack" ? "face_up_defense" : "attack" : action.position) :
            event.targetId !== target.targetId || !["target_missing", "already_in_position"].includes(event.reason)))
            throw new Error("Targeted position fact must match its declared action and selected object");
        }
      }
    }
    if (event.type === "chain_added") {
      if (ended.has(event.sequenceId)) throw new Error("Cannot add to a closed Chain");
      if (event.chainNumber === 1 ? event.respondsToChainNumber !== undefined : event.respondsToChainNumber !== event.chainNumber - 1)
        throw new Error("Chain response must identify its previous member");
      if (event.chainNumber > 1) {
        const previous = bindHistoryChainReference(timeline, memberRef({ ...event, chainNumber: event.chainNumber - 1 }));
        if (events.indexOf(previous.member) >= events.indexOf(event)) throw new Error("Chain response precedes its target");
      }
    }
    if (event.type === "chain_resolved" || event.type === "chain_activation_skipped") {
      const ref = event.type === "chain_resolved" ? memberRef(event) : event.target;
      bindHistoryChainReference(timeline, ref);
      if (results.has(key(ref))) throw new Error("Duplicate or conflicting Chain result");
      results.add(key(ref));
      if (event.type === "chain_resolved" && (!("source" in event.cause) || event.cause.source !== "effect_resolution" || !same(ref.activationEvent, event.cause.activationEvent)))
        throw new Error("Chain result cause must bind its own activation");
    }
    if (event.type === "chain_resolution_started") {
      memberRef({ ...event, chainNumber: event.startingChainNumber });
      if (events.some(e => e.type === event.type && e.sequenceId === event.sequenceId && e !== event && events.indexOf(e) < events.indexOf(event)))
        throw new Error("Duplicate Chain resolution start");
    }
    if (event.type === "chain_ended") {
      const members = [...links.values()].filter(r => r.sequenceId === event.sequenceId);
      if (ended.has(event.sequenceId) || members.length !== event.chainCount || members.some(r => !results.has(key(r))) ||
          members.some((_, i) => !links.has(key({ sequenceId: event.sequenceId, chainNumber: i + 1 }))))
        throw new Error("Closed Chain requires its actual members and results");
      ended.add(event.sequenceId);
    }
    if (event.type === "chain_effect_negated" || event.type === "chain_activation_negated") {
      if (events.some(e => (e.type === "chain_effect_negated" || e.type === "chain_activation_negated") && e.type !== event.type && same(e.target, event.target)))
        throw new Error("Conflicting activation and effect negation facts");
      const source = bindHistoryChainReference(timeline, event.source);
      const target = bindHistoryChainReference(timeline, event.target);
      if (events.indexOf(target.member) >= events.indexOf(event)) throw new Error("Negation precedes its target activation");
      const declaration = bindHistoryActivationDefinition(context, source.event).effect;
      const actionType = event.type === "chain_effect_negated" ? "negate_effect" : "negate_activation";
      if (!declaration || !("resolution" in declaration) || !declaration.resolution.some(s => s.actions.some(a => a.actionType === actionType)) ||
          source.member.respondsToChainNumber !== event.target.chainNumber || !("source" in event.cause) ||
          event.cause.source !== "effect_resolution" || !same(event.cause.activationEvent, event.source.activationEvent) ||
          events.filter(e => e.type === event.type && same(e.target, event.target)).length !== 1)
        throw new Error("Negation history must bind its actual responsibility and direct response");
      const completion = events.find(e => e.type === "chain_resolved" && key(e) === key(event.target));
      if (event.type === "chain_effect_negated" && completion && (completion.type !== "chain_resolved" || completion.outcome !== "effect_negated" || !same(completion.negationSource, event.source) || events.indexOf(completion) <= events.indexOf(event)))
        throw new Error("Effect negation must match the target completion");
    }
    if (event.type === "chain_resolved" && event.targetRedirection) {
      const { target, replacement } = event.targetRedirection;
      const { event: responder } = bindHistoryChainReference(timeline, memberRef(event));
      const { procedure } = bindHistoryActivationDefinition(context, responder);
      if (event.outcome === "effect_negated" || event.chainNumber !== target.chainNumber + 1 ||
          target.sequenceId !== event.sequenceId || !same(memberRef(target), target) ||
          responder.type !== "monster_effect_activated" || !same(responder.card, replacement.card) ||
          !procedure?.resolution.some(s => s.actions.some(a => a.actionType === "redirect_single_target_to_self")))
        throw Error("Redirection requires a direct monster response to this Link");
    }
    if (event.type === "chain_resolved" && event.targetNegation) {
      const activation = "source" in event.cause && event.cause.source === "effect_resolution"
        ? historyEventAt(timeline, event.cause.activationEvent) : undefined;
      const spellTrap = !event.targetNegation.viaTargeting && event.targetNegation.lifetime === "until_turn_end" &&
        (activation?.type === "spell_activated" || activation?.type === "spell_effect_activated" ||
          activation?.type === "trap_activated" || activation?.type === "trap_effect_activated") &&
        (activation.sourceZone === "spell_trap_zone" || activation.sourceZone === "field_zone");
      if (!spellTrap && (activation?.type !== "monster_effect_activated" ||
          (!event.targetNegation.viaTargeting && activation.sourceZone !== "monster_zone")))
        throw new Error("Invalid activation for target negation");
      continue;
    }
    if (event.type === "chain_resolved" && event.fieldNegation) {
      const { definitionId, effectId } = event.fieldNegation;
      const effect = context.cardsById.get(definitionId)?.effects?.find(e => e.effectId === effectId);
      const activation = "source" in event.cause && event.cause.source === "effect_resolution"
        ? historyEventAt(timeline, event.cause.activationEvent) : undefined;
      const type = effect && "influence" in effect ? effect.influence.type : undefined;
      const monster = (type === "negate_field_activated_monster_effects" || type === "negate_deck_summoned_monster_effects") &&
        activation?.type === "monster_effect_activated" && activation.sourceZone === "monster_zone";
      const pendulum = type === "negate_field_activated_pendulum_effects" &&
        (activation?.type === "spell_activated" || activation?.type === "spell_effect_activated") &&
        activation.sourceZone === "spell_trap_zone" && isPendulumMonster(context.cardsById.get(activation.card.definitionId));
      const fieldSpell =
        (activation?.type === "spell_activated" || activation?.type === "spell_effect_activated") &&
        (activation.sourceZone === "spell_trap_zone" || activation.sourceZone === "field_zone");
      const spell = fieldSpell && (type === "negate_field_activated_spell_effects" ||
        type === "negate_opponent_field_spell_and_send_self_to_grave" && activation.playerId !== event.fieldNegation.playerId);
      const recovery = type === "negate_banished_monster_mandatory_graveyard_recovery" &&
        activation?.type === "monster_effect_activated" && activation.sourceZone === "banished";
      const nameNegation = effect && "resolution" in effect && declaresDeckBanishment(effect) &&
        activation && isActivationEvent(activation);
      const turnTrap = effect && "resolution" in effect && resolutionActionsOf(effect)
        .some(action => action.actionType === "negate_other_field_activated_trap_effects");
      const trap = (type === "negate_other_field_trap_effects" || turnTrap) &&
        (activation?.type === "trap_activated" || activation?.type === "trap_effect_activated") &&
        activation.sourceZone === "spell_trap_zone";
      const column = effect && "resolution" in effect && resolutionActionsOf(effect)
        .some(action => action.actionType === "negate_column_spell_trap_effects") &&
        (fieldSpell || activation?.type === "trap_activated" || activation?.type === "trap_effect_activated") &&
        activation.sourceZone === "spell_trap_zone" && event.fieldNegation.zone === "spell_trap_zone" &&
        fieldColumn(activation.playerId, activation.zoneIndex) === fieldColumn(event.fieldNegation.playerId, event.fieldNegation.zoneIndex);
      if (!nameNegation && !monster && !pendulum && !spell && !recovery && !trap && !column)
        throw new Error("Field negation requires a matching influence and field activation");
    } else if (event.type === "chain_resolved" && event.counterNegation) {
      if (!("source" in event.cause) || event.cause.source !== "effect_resolution" ||
          !matchesCounterNegation(context.cardsById, event.counterNegation, event.cause.sourceCard.definitionId) ||
          historyEventAt(timeline, event.cause.activationEvent).type !== "monster_effect_activated")
        throw new Error("Counter negation requires a matching influence and monster activation");
    } else if (event.type === "chain_resolved" && event.outcome === "effect_negated" && !events.some(e => e.type === "chain_effect_negated" && key(e.target) === key(event) && same(e.source, event.negationSource)))
      throw new Error("Effect-negated completion requires its negation fact");
  }
  assertNegatedSourceHistory(context, timeline);
  assertSpecialSummonHistoryFacts(context, timeline);
  assertXyzProvenance(events, state?.players);
  assertPlayerInfluenceHistory(context, timeline);
  assertMonsterStats(context, timeline, state);
  assertActivationNegationHistory(timeline);
  assertCardActivationHistoryFacts(context, timeline);
  if (pendingDestructions.size) throw new Error("Missing destruction movement");
}

export function assertCardActivationHistoryFacts(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline): void {
  assertQuotaResponsibilities(context, timeline.timingPoints);
  const counts = new Map<string, { consumed: number; reserved: number }>();
  let turn: number | undefined;
  for (const event of flattenTimeline(timeline)) {
    if (event.type === "turn_started") turn = event.turnNumber;
    if (event.type !== "card_name_card_activation_reserved" && event.type !== "card_name_card_activation_consumed" &&
        event.type !== "card_name_card_activation_released") continue;
    if (turn !== undefined && event.turnNumber !== turn) throw new Error("Quota fact outside its turn");
    // Without a turn boundary a completed local Chain may precede an independent scene.
    // Within a Chain all reservations are explicit. A supplied turn start fixes the baseline at zero.
    const id = JSON.stringify([event.turnNumber, event.playerId, event.cardDefinitionId,
      turn === undefined ? event.activation.sequenceId : null]);
    const count = counts.get(id) ?? { consumed: turn === undefined ? event.consumedCountAfter : 0, reserved: 0 };
    count.reserved += event.type === "card_name_card_activation_reserved" ? 1 : -1;
    if (event.type === "card_name_card_activation_consumed") count.consumed++;
    if (count.consumed !== event.consumedCountAfter || count.reserved !== event.reservedCountAfter ||
        count.consumed + count.reserved > event.maximumActivationsPerTurn)
      throw new Error("Quota summary disagrees with successive activations");
    counts.set(id, count);
  }
}

/** Check supplied step sequences internally; a local history may begin mid-step. */
function assertBattleStepHistory(timeline: GameTimeline): void {
  let current: Extract<DomainEvent, { type: "battle_step_started" }> | undefined;
  let destination: Extract<DomainEvent, { type: "battle_step_ended" }> | undefined;
  let terminal = false;
  for (const point of timeline.timingPoints) for (const group of point.eventGroups) for (const event of group.events) {
    if (event.type === "game_finished") terminal = true;
    if (event.type === "phase_started" && event.phase !== "battle" && destination?.next === "next_phase") {
      if (destination.nextPhase !== event.phase) throw new Error("Battle exit disagrees with its next phase");
      destination = undefined;
    }
    if (event.type !== "battle_step_started" && event.type !== "battle_step_ended") continue;
    if (terminal) throw new Error("Battle step fact cannot follow game finish");
    const damageEntry = event.type === "battle_step_ended" ? event.next === "damage" : event.step === "damage";
    const damageReturn = event.type === "battle_step_ended" ? event.step === "damage" : destination?.step === "damage";
    const cause = event.cause;
    if (damageEntry && (!("inputType" in cause) || (cause.inputType !== "attack_monster" && cause.inputType !== "attack_player" && !(cause.inputType === "pass" && point.eventGroups.some(g => g.events.some(e => e.type === "damage_entry_confirmed"))))))
      throw new Error("Historical damage entry requires an attack cause");
    if (damageReturn && (!("source" in cause) || cause.source !== "rule" || cause.rule !== "complete_damage_step" ||
        cause.playerId !== event.turnPlayerId || cause.turnNumber !== event.turnNumber))
      throw new Error("Historical damage return requires its rule cause");
    if (event.type === "battle_step_started") {
      if (current || (destination && (destination.next === "next_phase" || destination.next !== event.step ||
          destination.turnNumber !== event.turnNumber || destination.turnPlayerId !== event.turnPlayerId)))
        throw new Error("Battle step history has duplicate or out-of-order entry");
      current = event; destination = undefined;
    } else {
      if (destination || (current && (current.step !== event.step || current.turnNumber !== event.turnNumber || current.turnPlayerId !== event.turnPlayerId)))
        throw new Error("Battle step history completion mismatches its entry");
      current = undefined; destination = event;
    }
  }
}
