import { monsterObservers } from "./rules/monster-acquisition.js";
import { collectReceivedDamage } from "./when-trigger.js";
import { monsterAt } from "../domain/monster-zones.js";
import { isEventTriggerMonsterEffect, isReceivedDamageCondition } from "../domain/card.js";
import type { PlayingGameState } from "../domain/state.js";
import type { GameTimeline } from "../domain/timeline.js";
import type { TimingEventReference } from "../domain/timing-window.js";
import { historyEventAt, sameHistoryIdentity } from "./history-binding.js";
import { matchesTriggerEventPredicate } from "./trigger-event-predicate.js";
import { addTriggerEligibility, createRuleActionTriggerScope, recordTriggerEventReference } from "./trigger-scope.js";
import type { RuleContext } from "./rules/context.js";

function isFlipOrBattleDamageTrigger(condition: { readonly type: string }) {
  return condition.type === "self_destroyed_opponent_after_calculation" ||
    condition.type === "self_flipped" || condition.type === "self_dealt_battle_damage";
}

export function bindsFlipOrDamageEvent(condition: { readonly type: string }) {
  return isFlipOrBattleDamageTrigger(condition) || isReceivedDamageCondition(condition) ||
    condition.type === "self_summoned_by_damage_effect";
}

/** Flip and actual damage share one after-calculation trigger window. */
export function collectAfterCalculationTriggers(context: RuleContext, state: PlayingGameState, timeline: GameTimeline) {
  const damage = state.battleContinuation;
  if (damage?.timing !== "after_calculation") throw new Error("Delayed trigger collection requires after-calculation entry");
  const entries = timeline.timingPoints.flatMap(p => p.eventGroups.flatMap(g => g.events.map(event => ({ event,
    reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: event.eventId } }))));
  const start = entries.find(({ event }) => event.type === "damage_timing_started" && event.timing === "after_calculation" &&
    sameHistoryIdentity(event.declaration, damage.declaration));
  if (!start) throw new Error("Delayed trigger collection requires its committed opening fact");
  let scope = recordTriggerEventReference(createRuleActionTriggerScope(`battle-flip:${start.reference.timingPointId}`), start.reference);
  for (const { event, reference } of entries) {
    if (event.type === "damage_inflicted" && event.damageType === "battle" &&
        "source" in event.cause && event.cause.source === "battle" && sameHistoryIdentity(event.cause.declaration, damage.declaration))
      scope = collectReceivedDamage(context.cardsById, state.players[event.playerId], scope, event, reference);
    const combatants = event.type === "battle_damage_calculated" && sameHistoryIdentity(event.declaration, damage.declaration)
      ? event.result.combatants : undefined;
    const participants = combatants ? [combatants.attacker, ...(combatants.target.type === "monster" ? [combatants.target] : [])]
      : event.type === "battle_position_changed" && event.reason === "battle_flip" &&
        "source" in event.cause && event.cause.source === "battle" && sameHistoryIdentity(event.cause.declaration, damage.declaration)
        ? [{ card: event.card, controllerId: event.playerId, zoneIndex: event.zoneIndex }] : [];
    for (const participant of participants) {
      const { controllerId, card, zoneIndex } = participant;
      const source = monsterAt(state.players[controllerId], zoneIndex);
      if (!source || source.position === "face_down_defense") continue;
      for (const { effect, memberId, origin } of monsterObservers(context.cardsById, source)) {
        if (!isEventTriggerMonsterEffect(effect) || !isFlipOrBattleDamageTrigger(effect.triggerCondition) ||
            !matchesTriggerEventPredicate(effect.triggerCondition, event, { sourceCard: source, controllerId })) continue;
        scope = addTriggerEligibility(scope, { eligibilityId: `${scope.scopeId}:${source.instanceId}:${source.zoneVersion}:${memberId}`,
          scopeId: scope.scopeId, controllerId, sourceType: "monster_effect", ...origin, sourceZone: "monster_zone",
          sourceCard: card, effectId: effect.effectId, matchedEvents: [reference], mandatory: !effect.optional,
          ...(effect.optional ? { timingPolicy: "when_optional" as const, continuity: "continuous" as const }
            : { timingPolicy: "occasion" as const }) });
      }
    }
  }
  return scope;
}

/** The triggering event and the later opening have distinct references. */
export function afterCalculationOpening(timeline: GameTimeline, reference: TimingEventReference) {
  const fact = historyEventAt(timeline, reference);
  if (fact.type !== "battle_damage_calculated" && !(fact.type === "damage_inflicted" && fact.damageType === "battle") &&
      (fact.type !== "battle_position_changed" || fact.reason !== "battle_flip")) return undefined;
  if (!("source" in fact.cause) || fact.cause.source !== "battle") throw new Error("Battle trigger requires its battle cause");
  const declaration = fact.type === "battle_damage_calculated" ? fact.declaration : fact.cause.declaration;
  for (const p of timeline.timingPoints) for (const g of p.eventGroups) for (const event of g.events) {
    if (event.type === "damage_timing_started" && event.timing === "after_calculation" &&
        sameHistoryIdentity(event.declaration, declaration)) return { event,
      reference: { timingPointId: p.timingPointId, eventGroupId: g.eventGroupId, eventId: event.eventId } };
  }
  throw new Error("Delayed trigger requires its actual after-calculation opening");
}
