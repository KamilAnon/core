import { isReceivedDamageCondition } from "../domain/card.js";
import { isSummonSuccess, respondsToSummon, summonBatch } from "./summon-success.js";
import { isSameCardObject } from "../domain/card-object.js";
import { sourcePaymentZone } from "../domain/monster-effect-location.js";
import { assertMovementPayments } from "./activation-payment-history.js";
import { matchesBattleEndTrigger } from "./damage-end-trigger.js";
import { afterCalculationOpening } from "./battle-flip-trigger.js";
import { isBattleEndTriggerEffect, isBattleDamageTimingEffect } from "../domain/battle-damage-trigger-contract.js";
import { matchesTriggerEventPredicate } from "./trigger-event-predicate.js";
import { isDeclarationCardActivationEffect, bindsAttackTarget, allowsTriggeringAttacker } from "../domain/attack-trigger-contract.js";
import { flattenTimeline, type DomainEvent, type GameTimeline } from "../domain/timeline.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import { bindHistoryActivationDefinition, historyEventAt, sameHistoryIdentity, type ActivationEvent } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

export function triggeringAttackAt(timeline: GameTimeline, reference: TimingEventReference) {
  const event = historyEventAt(timeline, reference);
  if (event.type !== "attack_declared") throw new Error("Trigger binding requires an actual attack declaration");
  return event;
}

function unchangedUntilPayment(timeline: GameTimeline, activation: ActivationEvent,
  interval: readonly DomainEvent[], banishesSource: boolean) {
  const moves = interval.filter(e => e.type === "card_moved" && e.card.instanceId === activation.card.instanceId);
  if (!banishesSource) return moves.length === 0;
  const move = moves[0];
  return moves.length === 1 && move?.type === "card_moved" && move.movementCause === "effect_cost" &&
    move.fromObject.zone === "graveyard" && move.fromObject.playerId === activation.playerId &&
    isSameCardObject(move.fromObject.objectId, activation.card) && move.toObject.zone === "banished" &&
    sameHistoryIdentity(move.cause, activation.cause) &&
    timeline.timingPoints.some(point => point.closedBy === "effect_activated" &&
      point.eventGroups.some(group => group.events.includes(activation)) &&
      point.eventGroups.some(group => group.events.includes(move)));
}

export function assertTriggerEventBinding(context: Pick<RuleContext, "cardsById">,
  timeline: GameTimeline, activation: ActivationEvent,
  pending?: import("../domain/pending-effect.js").PendingEffectResolution): void {
  const { effect, definition } = bindHistoryActivationDefinition(context, activation);
  const summonSpell = activation.type === "spell_activated" && "summonResponse" in definition && !!definition.summonResponse;
  const flip = effect !== undefined && "triggerCondition" in effect && effect.triggerCondition.type === "self_flipped";
  const calculatedOutcome = effect !== undefined && "triggerCondition" in effect && (effect.triggerCondition.type === "self_dealt_battle_damage" ||
      effect.triggerCondition.type === "self_destroyed_opponent_after_calculation");
  const received = effect !== undefined && "triggerCondition" in effect && isReceivedDamageCondition(effect.triggerCondition);
  const linkedSummon = effect !== undefined && "triggerCondition" in effect && effect.triggerCondition.type === "self_summoned_by_damage_effect";
  const summonTrap = activation.type === "trap_activated" && effect && "activationKind" in effect && respondsToSummon(effect);
  const opponentSummon = effect && "triggerCondition" in effect && effect.triggerCondition.type === "opponent_normal_or_special_summoned";
  const normalSummon = effect && "triggerCondition" in effect && effect.triggerCondition.type === "own_normal_summon";
  const ownAttack = effect && "triggerCondition" in effect && bindsAttackTarget(effect.triggerCondition);
  const expected = summonSpell || opponentSummon || ownAttack || normalSummon || summonTrap || linkedSummon || received || flip || calculatedOutcome || effect !== undefined && ("activationType" in effect && (allowsTriggeringAttacker(effect) || isBattleDamageTimingEffect(effect) || isBattleEndTriggerEffect(effect)) ||
    activation.type === "trap_activated" && "activationKind" in effect && isDeclarationCardActivationEffect(effect));
  const binding = activation.type === "monster_effect_activated" || activation.type === "trap_activated" ||
    activation.type === "spell_effect_activated" || activation.type === "spell_activated" ? activation.triggerEvent : undefined;
  if (expected !== (binding !== undefined)) throw new Error("Trigger binding must match its declared consumer");
  if (binding === undefined) return;
  if (summonSpell) {
    const event = historyEventAt(timeline, binding);
    const events = flattenTimeline(timeline);
    if (event.type !== "monster_special_summoned" || event.playerId !== activation.playerId ||
        events.indexOf(event) >= events.indexOf(activation) ||
        summonBatch(timeline, binding, { type: "summon_success" }).members.length !== 1)
      throw Error("Spell must respond to its controller's single Special Summon");
    return;
  }
  if (opponentSummon) {
    const event = historyEventAt(timeline, binding);
    const events = flattenTimeline(timeline);
    if (activation.type !== "monster_effect_activated" || activation.sourceZone !== "monster_zone" ||
        events.indexOf(event) >= events.indexOf(activation) ||
        !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: activation.card, controllerId: activation.playerId }))
      throw Error("Monster must respond to an earlier opposing Normal or Special Summon");
    return;
  }
  if (normalSummon) {
    const event = historyEventAt(timeline, binding);
    if (activation.type !== "spell_effect_activated" || !matchesTriggerEventPredicate(effect.triggerCondition, event,
        { sourceCard: activation.card, controllerId: activation.playerId, cardsById: context.cardsById }))
      throw new Error("Spell must bind the matching Normal Summon");
    return;
  }
  if (summonTrap) {
    const event = historyEventAt(timeline, binding);
    const events = flattenTimeline(timeline);
    if (!isSummonSuccess(event) || events.indexOf(event) >= events.indexOf(activation))
      throw Error("Trap must respond to an earlier successful summon");
    return;
  }
  if (effect !== undefined && "activationType" in effect && isBattleEndTriggerEffect(effect)) {
    const end = damageBattleTimingAt(timeline, binding);
    const declaration = triggeringAttackAt(timeline, end.declaration);
    const events = flattenTimeline(timeline), startIndex = events.indexOf(end), activationIndex = events.indexOf(activation);
    const source = matchesBattleEndTrigger(context, timeline, binding, activation.card, activation.playerId, activation.sourceZone, effect);
    if (!source || end.timing !== "end" || startIndex < 0 || startIndex >= activationIndex ||
        declaration.turnNumber !== activation.activationContext.turnNumber || activation.activationContext.damageTiming !== "end" ||
        activation.activationContext.battleStep !== "damage" ||
        events.slice(startIndex + 1, activationIndex).some(e => e.type === "chain_ended" || e.type === "damage_timing_ended" && sameHistoryIdentity(e.declaration, end.declaration)))
      throw new Error("Battle-end activation requires its exact open end and calculated source route");
    const arrived = historyEventAt(timeline, source.movement ?? source.calculated);
    if (!unchangedUntilPayment(timeline, activation, events.slice(events.indexOf(arrived) + 1, activationIndex),
        effect.cost.some(c => sourcePaymentZone(c) === "graveyard")))
      throw new Error("Battle-end source must remain the calculated or battle-destroyed object");
    return;
  }
  if (linkedSummon) {
    const summon = historyEventAt(timeline, binding);
    if (activation.sourceZone !== "monster_zone" || !matchesTriggerEventPredicate(effect.triggerCondition, summon,
        { sourceCard: activation.card, controllerId: activation.playerId, timeline }))
      throw new Error("Mandatory trigger requires this monster's own damage-triggered summon");
    return;
  }
  if (received || flip || calculatedOutcome) {
    const fact = historyEventAt(timeline, binding);
    const events = flattenTimeline(timeline);
    if (received) {
      if (activation.sourceZone !== "hand" || events.indexOf(fact) >= events.indexOf(activation) ||
          !matchesTriggerEventPredicate(effect.triggerCondition, fact, { sourceCard: activation.card, controllerId: activation.playerId }))
        throw new Error("Hand trigger requires actual opponent damage to its controller");
    } else if (calculatedOutcome) {
      const combatants = fact.type === "battle_damage_calculated" ? fact.result.combatants : undefined;
      const source = combatants?.attacker.controllerId === activation.playerId ? combatants.attacker
        : combatants?.target.type === "monster" ? combatants.target : undefined;
      if (!source || source.controllerId !== activation.playerId || !sameHistoryIdentity(source.card, activation.card) ||
          activation.sourceZone !== "monster_zone" || source.zoneIndex !== activation.zoneIndex ||
          !matchesTriggerEventPredicate(effect.triggerCondition, fact, { sourceCard: activation.card, controllerId: activation.playerId }))
        throw new Error(effect.triggerCondition.type === "self_dealt_battle_damage"
          ? "Battle damage trigger requires the actual dealing combatant"
          : "Battle destruction trigger requires the combatant that destroyed its opponent");
    } else if (fact.type !== "battle_position_changed" || fact.from !== "face_down_defense" || fact.to === "face_down_defense" ||
        fact.playerId !== activation.playerId || !sameHistoryIdentity(fact.card, activation.card) ||
        activation.sourceZone !== "monster_zone" || fact.zoneIndex !== activation.zoneIndex ||
        events.indexOf(fact) >= events.indexOf(activation)) throw new Error("Flip trigger requires its earlier exact flip fact");
    const opening = afterCalculationOpening(timeline, binding);
    if (opening && (activation.activationContext.damageTiming !== "after_calculation" ||
        activation.activationContext.battleStep !== "damage" || events.indexOf(opening.event) <= events.indexOf(fact) ||
        events.indexOf(opening.event) >= events.indexOf(activation) ||
        events.slice(events.indexOf(opening.event) + 1, events.indexOf(activation)).some(e => e.type === "chain_ended" ||
          e.type === "damage_timing_ended" && sameHistoryIdentity(e.declaration, opening.event.declaration))))
      throw new Error("Delayed battle trigger activation must follow its open after-calculation boundary");
    return;
  }
  if (effect !== undefined && "activationType" in effect && isBattleDamageTimingEffect(effect)) {
    const start = damageBattleTimingAt(timeline, binding);
    const declaration = triggeringAttackAt(timeline, start.declaration);
    const events = flattenTimeline(timeline);
    if (!("triggerCondition" in effect) || !matchesTriggerEventPredicate(effect.triggerCondition, start,
          { sourceCard: activation.card, controllerId: activation.playerId, cardsById: context.cardsById }) ||
        declaration.turnNumber !== activation.activationContext.turnNumber ||
        activation.activationContext.battleStep !== "damage" || activation.activationContext.damageTiming !== start.timing ||
        events.indexOf(start) < 0 || events.indexOf(start) >= events.indexOf(activation) ||
        events.slice(events.indexOf(start) + 1, events.indexOf(activation)).some(e => e.type === "chain_ended" ||
          e.type === "damage_timing_ended" && sameHistoryIdentity(e.declaration, start.declaration)))
      throw new Error("Damage trigger binding requires its earlier open explicit timing fact");
    if ("triggerCondition" in effect && effect.triggerCondition.type === "controller_battle_damage_timing") {
      if (activation.sourceZone !== "graveyard" || !unchangedUntilPayment(timeline, activation,
          events.slice(events.indexOf(start) + 1, events.indexOf(activation)),
          effect.cost.some(c => sourcePaymentZone(c) === "graveyard")))
        throw new Error("Controller battle trigger requires its unchanged event-time graveyard source");
      return;
    }
    const combatants = start.combatants!;
    const source = combatants.attacker.controllerId === activation.playerId ? combatants.attacker :
      combatants.target.type === "monster" ? combatants.target : undefined;
    if (!source || !sameHistoryIdentity(source.card, activation.card) || source.zoneIndex !== activation.zoneIndex ||
        activation.sourceZone !== "monster_zone") throw new Error("Damage trigger source must match its frozen combatant");
    return;
  }
  const declaration = triggeringAttackAt(timeline, binding);
  const events = flattenTimeline(timeline);
  if ((ownAttack ? !matchesTriggerEventPredicate(effect.triggerCondition, declaration,
        { sourceCard: activation.card, controllerId: activation.playerId }) : declaration.playerId === activation.playerId) ||
      declaration.turnNumber !== activation.activationContext.turnNumber ||
      activation.activationContext.phase !== "battle" || activation.activationContext.battleStep !== "battle" ||
      events.indexOf(declaration) >= events.indexOf(activation) || events.indexOf(declaration) < 0 ||
      events.slice(events.indexOf(declaration), events.indexOf(activation)).some(e =>
        e.type === "attack_declared" && e !== declaration || e.type === "attack_declaration_window_closed"))
    throw new Error("Trigger binding must identify the earlier open declaration");
  const bound = activation.type === "trap_activated" && effect && "activation" in effect
    ? effect.activation.filter(a => a.selection.target.binding?.type === "declaration_attacker") : [];
  if (bound.length) {
    const point = timeline.timingPoints.find(p => p.eventGroups.some(g => g.events.includes(activation)));
    if (!point || point.closedBy !== "effect_activated" || !effect || !("cost" in effect))
      throw new Error("Missing declaration activation");
    const selections = point.eventGroups.flatMap(group => group.events).filter(event => event.type === "target_selected");
    const location = { playerId: declaration.playerId, zone: "monster_zone", zoneIndex: declaration.zoneIndex };
    for (const { selection: { target } } of bound) {
      const selected = selections.find(event => event.targetId === target.targetID);
      if (!selected || !sameHistoryIdentity(selected.cause, activation.cause) ||
          !sameHistoryIdentity(selected.card, declaration.attacker) || !sameHistoryIdentity(selected.location, location))
        throw new Error("Declaration target must select the exact attacking object before Trap activation");
    }
    assertMovementPayments(context, point, activation, effect, pending);
  }
}

/** The declaration's full reference is the only authoritative attacker identity. */
export function triggeringAttackerReference(timeline: GameTimeline, reference: TimingEventReference) {
  const declaration = triggeringAttackAt(timeline, reference);
  return { card: declaration.attacker, playerId: declaration.playerId, zone: "monster_zone" as const,
    zoneIndex: declaration.zoneIndex };
}

/** Both execution modes audit the new binding against the actual selected eligibility. */
export function assertAttackTriggerDelta(context: RuleContext,
  before: import("../domain/state.js").PlayingGameState,
  points: readonly import("../domain/timeline.js").TimingPoint[],
  after: import("../domain/state.js").GameState, prior: GameTimeline): void {
  const timeline = { ...prior, timingPoints: [...prior.timingPoints, ...points] };
  for (const activation of flattenTimeline({ ...prior, timingPoints: points })) {
    if (activation.type === "spell_activated" && activation.triggerEvent) {
      assertTriggerEventBinding(context, timeline, activation);
      const timing = before.triggerTiming;
      if (!timing?.candidates.some(c => c.sourceType === "spell_card_activation" &&
          timing.remainingCandidateIds.includes(c.eligibilityId) && c.controllerId === activation.playerId &&
          c.sourceCard.instanceId === activation.card.instanceId && c.effectId === activation.effectId &&
          sameHistoryIdentity(c.matchedEvents[0], activation.triggerEvent)))
        throw Error("Spell binding differs from its selected eligibility");
    }
    if (activation.type !== "monster_effect_activated" && activation.type !== "trap_activated" &&
        activation.type !== "spell_effect_activated") continue;
    assertTriggerEventBinding(context, timeline, activation);
    if (activation.triggerEvent === undefined) continue;
    const delayedOpening = afterCalculationOpening(timeline, activation.triggerEvent);
    if (delayedOpening && (before.battleContinuation?.timing !== "after_calculation" ||
        !sameHistoryIdentity(before.battleContinuation.declaration, delayedOpening.event.declaration) ||
        !sameHistoryIdentity(before.triggerTiming?.sourceEvent, delayedOpening.reference)))
      throw new Error("Delayed battle trigger selection must preserve its separate opening reference");
    if (activation.type === "trap_activated" && (before.triggerTiming?.layer !== "hidden_optional" ||
        before.triggerTiming.currentPlayerId !== activation.playerId ||
        !isSummonSuccess(historyEventAt(timeline, activation.triggerEvent)) && before.attackContext?.stage !== "declaration_response"))
      throw new Error("Trap binding requires the current private responder");
    const selected = before.triggerTiming?.candidates.find(c => activation.type === "trap_activated"
      ? c.sourceType === "trap_card_activation" && c.controllerId === activation.playerId &&
        c.effectId === activation.effectId && sameHistoryIdentity(c.sourceCard, activation.card) &&
        before.triggerTiming!.remainingCandidateIds.includes(c.eligibilityId)
      : c.eligibilityId === before.triggerTiming?.pendingTriggerSelection);
    if (!selected || selected.scopeId !== before.triggerTiming?.scopeId ||
        selected.controllerId !== activation.playerId || selected.effectId !== activation.effectId ||
        !sameHistoryIdentity(selected.sourceCard, activation.card) ||
        !sameHistoryIdentity(selected.matchedEvents.at(-1), activation.triggerEvent) ||
        !(delayedOpening || ["battle_position_changed", "damage_inflicted", "monster_special_summoned", "monster_normal_summoned"].includes(historyEventAt(timeline, activation.triggerEvent).type) ? true :
          historyEventAt(timeline, activation.triggerEvent).type === "damage_timing_started"
          ? before.battleContinuation?.timing === damageBattleTimingAt(timeline, activation.triggerEvent).timing &&
            sameHistoryIdentity(before.battleContinuation.declaration, damageBattleTimingAt(timeline, activation.triggerEvent).declaration) &&
            sameHistoryIdentity(before.triggerTiming?.sourceEvent, activation.triggerEvent)
          : sameHistoryIdentity(before.attackContext?.declaration, activation.triggerEvent)))
      throw new Error("Activation binding differs from its selected attack eligibility");
  }
  if (after.status !== "playing") return;
  const lifecycle = after.chainLifecycle;
  for (const pending of [...(lifecycle && lifecycle.status !== "idle" ? lifecycle.chains.map(c => c.continuation) : []),
    ...(after.pendingEffectResolution ? [after.pendingEffectResolution] : [])]) {
    if (pending.effectType !== "monster" && (pending.effectType !== "trap" || pending.activationKind !== "card_activation")) continue;
    const event = historyEventAt(timeline, pending.activationEvent);
    if (event.type !== "monster_effect_activated" && event.type !== "trap_activated") throw new Error("Unexpected bound activation type");
    assertTriggerEventBinding(context, timeline, event, pending);
    if (event.triggerEvent === undefined && pending.triggerEvent === undefined) continue;
    const opening = pending.triggerEvent && afterCalculationOpening(timeline, pending.triggerEvent);
    if (opening && !sameHistoryIdentity(pending.damageResume, { declaration: opening.event.declaration, timing: "after_calculation" }))
      throw new Error("Delayed battle trigger continuation must resume its after-calculation boundary");
    if (!sameHistoryIdentity(event.triggerEvent, pending.triggerEvent) ||
        !(opening || pending.triggerEvent !== undefined && ["battle_position_changed", "damage_inflicted", "monster_special_summoned", "monster_normal_summoned"].includes(historyEventAt(timeline, pending.triggerEvent).type) ? true :
          pending.triggerEvent !== undefined && historyEventAt(timeline, pending.triggerEvent).type === "damage_timing_started"
          ? after.battleContinuation?.timing === damageBattleTimingAt(timeline, pending.triggerEvent!).timing &&
            sameHistoryIdentity(after.battleContinuation.declaration, damageBattleTimingAt(timeline, pending.triggerEvent!).declaration) &&
            sameHistoryIdentity(pending.damageResume, { declaration: after.battleContinuation.declaration, timing: after.battleContinuation.timing })
          : sameHistoryIdentity(after.attackContext?.declaration, pending.triggerEvent)))
      throw new Error("Live continuation must preserve its original attack trigger binding");
  }
}

export function damageBattleTimingAt(timeline: GameTimeline, reference: TimingEventReference) {
  const event = historyEventAt(timeline, reference);
  if (event.type !== "damage_timing_started" || (event.timing !== "start" && event.timing !== "before_calculation" && event.timing !== "calculation" && event.timing !== "end") || event.timing !== "end" && event.combatants === undefined)
    throw new Error("Damage trigger binding requires an actual explicit battle timing with combatants");
  return event;
}

/** Frozen relation only: current field changes never select a different opponent. */
export function triggeringBattleOpponentReference(timeline: GameTimeline, reference: TimingEventReference,
  source: import("../domain/card-object.js").CardObjectId) {
  const { attacker, target } = damageBattleTimingAt(timeline, reference).combatants!;
  if (target.type !== "monster") throw new Error("Battle opponent requires a monster battle");
  const same = (card: import("../domain/card-object.js").CardObjectId) =>
    card.instanceId === source.instanceId && card.zoneVersion === source.zoneVersion;
  const opponent = same(attacker.card) ? target : same(target.card) ? attacker : undefined;
  if (!opponent) throw new Error("Source does not belong to its frozen battle");
  return { card: opponent.card, playerId: opponent.controllerId, zone: "monster_zone" as const, zoneIndex: opponent.zoneIndex };
}
