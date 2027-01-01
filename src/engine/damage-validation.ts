import { monsterAt, monsterSlots } from "../domain/monster-zones.js";
import type { RuleContext } from "./rules/context.js";
import { isSameCardObject } from "../domain/card-object.js";
import { currentDamageMonster, freezeCurrentDamageCombatants, hasActiveBattleEffect } from "./rules/damage-responsibilities.js";
import { freezeDamageCombatants } from "./rules/attack-lifecycle.js";
import { assertDamageStateBindings } from "../domain/damage-state-contract.js";
import { bindHistoryChainReference, isActivationEvent, historyEventAt } from "./history-binding.js";
import type { GameTimeline } from "../domain/timeline.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { damageContinuationSchema, damageTimingSchema } from "../domain/damage-step.js";
import { flattenTimeline, type TimingPoint } from "../domain/timeline.js";
import { sameHistoryIdentity as same } from "./history-binding.js";

type Definitions = Pick<RuleContext, "cardsById">;

/** Only the point immediately after end entry and any battle movement may carry this fact. */
function assertDefenseAfterAttack(points: readonly TimingPoint[], context?: Definitions,
  delta?: { before: PlayingGameState; after: GameState }): void {
  const timeline = { schemaVersion: 4 as const, timingPoints: points };
  let expectedIndex = -1;
  for (const [i, point] of points.entries()) {
    for (const group of point.eventGroups) for (const start of group.events) {
      if (start.type !== "damage_timing_started" || start.timing !== "end") continue;
      const index = i + (points[i + 1]?.closedBy === "battle_destruction_movement_completed" ? 2 : 1);
      const boundary = points[index];
      const present = boundary?.closedBy === "defense_after_attack_completed";
      const attack = delta ? delta.before.battleContinuation : historyEventAt(timeline, start.declaration);
      if (!attack || "type" in attack && attack.type !== "attack_declared") throw new Error("End entry needs its original attacker");
      const { playerId, attacker } = attack;
      const original = delta ? currentDamageMonster(delta.before, playerId, attacker) : undefined;
      const card = original ? { instanceId: original.instanceId, zoneVersion: original.zoneVersion,
        definitionId: original.definitionId, ownerId: original.ownerId } : "type" in attack ? attack.attacker : undefined;
      const definition = card && context?.cardsById.get(card.definitionId);
      let eligible = delta ? original?.position === "attack" : true;
      if (card && (present || definition?.cardType === "monster" && definition.defenseAfterAttack)) {
        // Inspect only this attack, newest first. Leaving the zone invalidates the
        // object even if the same instance returns later with a new version.
        let positionKnown = false;
        for (let j = index - 1; j >= (delta ? i : 0); j--) {
          const prior = points[j]!;
          if (!delta && prior.timingPointId <= start.declaration.timingPointId) break;
          for (const e of prior.eventGroups.flatMap(g => g.events).reverse()) {
            if (e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, card)) eligible = false;
            if (!positionKnown && e.type === "battle_position_changed" && isSameCardObject(e.card, card)) {
              eligible = eligible && e.to === "attack";
              positionKnown = true;
            }
          }
        }
      }
      // The live transition sees suppression after movement. Frozen history can only
      // establish that the end window opened without a separate position change.
      if (context && eligible && card && definition?.cardType === "monster" && definition.defenseAfterAttack) {
        if (delta?.after.status === "playing") eligible = hasActiveBattleEffect(context, delta.after, playerId, card);
        else if (!delta && !present && points[index - 1]?.eventGroups.some(g => g.events.some(e =>
          e.type === "quick_timing_opened" || e.type === "trigger_timing_opened"))) continue;
      }
      if (context && present !== Boolean(eligible && definition?.cardType === "monster" && definition.defenseAfterAttack))
        throw new Error("Defense after attack requires exactly the applicable declaration");
      if (!present) continue;
      expectedIndex = index;
      // The window is appended to the last automatic duty, never before movement.
      const opening = boundary.eventGroups[1]?.events[0];
      if (points[index + 1]?.closedBy === "battle_destruction_movement_completed" ||
          boundary.eventGroups.length !== 2 || boundary.eventGroups[1]?.events.length !== 1 ||
          (opening?.type !== "quick_timing_opened" && opening?.type !== "trigger_timing_opened") ||
          points.slice(i, index).some(p => p.eventGroups.some(g => g.events.some(e =>
            e.type === "quick_timing_opened" || e.type === "trigger_timing_opened"))))
        throw new Error("Defense after attack must follow movement and precede the end window");
      const fact = boundary.eventGroups[0]?.events[0];
      const zoneIndex = delta && original ? monsterSlots(delta.before.players[playerId]).indexOf(original)
        : "zoneIndex" in attack ? attack.zoneIndex : undefined;
      if (!eligible || !card || fact?.type !== "battle_position_changed" || fact.reason !== "defense_after_attack" ||
          fact.from !== "attack" || fact.to !== "face_up_defense" || fact.playerId !== playerId ||
          fact.zoneIndex !== zoneIndex || !same(fact.card, card) ||
          !same(fact.cause, { source: "battle", declaration: start.declaration, playerId }) ||
          boundary.eventGroups[0]!.events.length !== 1 ||
          delta && !same(monsterAt(delta.after.players[playerId], fact.zoneIndex), { ...original, position: "face_up_defense" }))
        throw new Error("Defense after attack must bind the surviving attacker at end entry");
    }
    if (point.closedBy === "defense_after_attack_completed" && i !== expectedIndex)
      throw new Error("Unexpected defense after attack boundary");
    for (const g of point.eventGroups) for (const e of g.events)
      if (e.type === "battle_position_changed" && e.reason === "defense_after_attack" &&
          (i !== expectedIndex || g !== point.eventGroups[0]))
        throw new Error("Unexpected defense after attack fact");
  }
}

/** Reconciles the actually executed timing, calculation and movement responsibilities. */
export function assertDamageDelta(before: PlayingGameState, points: readonly TimingPoint[], after: GameState, context?: Definitions): void {
  assertDefenseAfterAttack(points, context, { before, after });
  const events = flattenTimeline({ schemaVersion: 4, timingPoints: points });
  const entered = events.find(e => e.type === "damage_entry_confirmed");
  let timing = before.battleContinuation?.timing;
  let declaration = before.battleContinuation?.declaration;
  let calculation = before.battleContinuation?.calculation;
  let firstTimingChain = before.battleContinuation?.firstTimingChain;
  let firstOpportunity = before.battleContinuation?.firstOpportunity;
  let ending = false;
  let terminal = false;
  for (const event of events) {
    if (event.type === "game_finished") terminal = true;
    if (["damage_timing_started", "damage_timing_ended", "battle_damage_calculated", "battle_damage_calculation_skipped", "battle_destruction_determined"].includes(event.type)) {
      const point = points.find(p => p.eventGroups.some(g => g.events.includes(event)));
      const timingFact = event.type === "damage_timing_started" || event.type === "damage_timing_ended";
      if (timingFact ? !["damage_timing_transition_completed", "battle_step_transition_completed"].includes(point!.closedBy) : point!.closedBy !== "damage_calculation_completed")
        throw new Error("Damage fact has the wrong responsibility boundary");
      if (!timingFact && (!("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, declaration) || event.cause.playerId !== before.battleContinuation?.playerId))
        throw new Error("Calculation facts require the original battle cause");
    }
    if (event.type === "damage_timing_started") {
      if (terminal || timing !== undefined || (declaration === undefined ? event.timing !== "start" || entered === undefined : !ending))
        throw new Error("Damage entry requires its completed previous responsibility");
      if (declaration !== undefined && !same(declaration, event.declaration)) throw new Error("Damage declaration changed");
      declaration = event.declaration; timing = event.timing; ending = false;
      firstTimingChain = undefined; firstOpportunity = "open";
      if (event.timing === "start") {
        if (!same(event.combatants, freezeDamageCombatants(before))) throw new Error("Start facts must match actual entry combatants");
        calculation = { status: "not_calculated" };
      }
      if ((event.timing === "before_calculation" || event.timing === "calculation") && !same(event.combatants, freezeCurrentDamageCombatants(before)))
        throw new Error("Damage boundary facts must match actual entry combatants");
    } else if (event.type === "chain_started" && timing !== undefined && firstOpportunity === "open") {
      const point = points.find(p => p.eventGroups.some(g => g.events.includes(event)))!;
      const group = point.eventGroups.find(g => g.events.includes(event))!;
      const activation = group.events.find(isActivationEvent);
      if (activation === undefined) throw new Error("First timing Chain requires its actual activation");
      firstTimingChain = { sequenceId: event.sequenceId, activationEvent: {
        timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: activation.eventId } };
      bindHistoryChainReference({ schemaVersion: 4, timingPoints: points }, { ...firstTimingChain, chainNumber: 1 });
      firstOpportunity = "consumed";
    } else if (event.type === "damage_timing_ended") {
      if (terminal || timing !== event.timing || !same(event.declaration, declaration)) throw new Error("Damage timing completion mismatch");
      const next = events.slice(events.indexOf(event) + 1).find(e => e.type === "damage_timing_started");
      if (next?.type === "damage_timing_started" && damageTimingSchema.options.indexOf(next.timing) !== damageTimingSchema.options.indexOf(event.timing) + 1)
        throw new Error("Damage timings must advance once in order");
      timing = undefined; ending = true;
    } else if (event.type === "battle_damage_calculated" || event.type === "battle_damage_calculation_skipped") {
      if (terminal || timing !== "calculation" || calculation?.status !== "not_calculated" || !same(event.declaration, declaration))
        throw new Error("Calculation requires its unique current responsibility");
      if (event.type === "battle_damage_calculated") {
        const actual = context ? event.result.combatants : structuredClone(event.result.combatants);
        // Callers without definitions can only check object identity and board facts.
        if (actual && !context) {
          delete actual.attacker.normalMonster;
          if (actual.target.type === "monster") delete actual.target.normalMonster;
        }
        if (!actual || !same(actual, freezeCurrentDamageCombatants(before, before.battleContinuation, context)))
          throw new Error("Actual calculated combatants must match the calculation input");
      }
      calculation = event.type === "battle_damage_calculated" ? event.result : { status: "skipped", reason: event.reason };
    } else if (event.type === "battle_destruction_determined") {
      if (terminal || timing !== "calculation" || calculation?.status !== "calculated" ||
          !same(event.declaration, declaration) || !calculation.pendingDestruction.some(object => same(object, event.object)))
        throw new Error("Destruction determination requires calculation evidence");
    } else if (event.type === "damage_inflicted" && event.damageType === "battle") {
      if (timing !== "calculation" || calculation?.status !== "calculated" || calculation.damage === null ||
          calculation.damage.playerId !== event.playerId || calculation.damage.amount !== event.amount ||
          event.previousLifePoints !== before.players[event.playerId].lifePoints ||
          event.newLifePoints !== Math.max(0, event.previousLifePoints - event.amount) || after.players[event.playerId].lifePoints !== event.newLifePoints)
        throw new Error("Battle LP delta must match the actual calculation");
    } else if (event.type === "card_destroyed" && event.reason === "battle" || event.type === "card_moved" && event.movementCause === "battle") {
      if (timing !== "end" || terminal || calculation?.status !== "calculated") throw new Error("Battle movement belongs only to end entry");
      const object = event.type === "card_destroyed" ? event.card : event.fromObject.objectId;
      const playerId = event.type === "card_destroyed" ? event.location.playerId : event.fromObject.playerId;
      if (!calculation.pendingDestruction.some(entry => entry.playerId === playerId && entry.card.instanceId === object.instanceId && entry.card.zoneVersion === object.zoneVersion))
        throw new Error("Battle movement must consume a determined object");
    } else if (event.type === "battle_position_changed" && event.reason === "battle_flip") {
      const damage = before.battleContinuation;
      const target = damage?.target;
      const original = target?.type === "monster" ? monsterSlots(before.players[target.playerId]).find(c =>
        c !== null && c.instanceId === target.card.instanceId && c.zoneVersion === target.card.zoneVersion) : undefined;
      const current = monsterAt(after.players[event.playerId], event.zoneIndex);
      if (timing !== "before_calculation" || original?.position !== "face_down_defense" ||
          !same(event.card, { instanceId: original.instanceId, zoneVersion: original.zoneVersion,
            definitionId: original.definitionId, ownerId: original.ownerId }) ||
          event.from !== "face_down_defense" || event.to !== "face_up_defense" ||
          current?.position !== "face_up_defense" || current.instanceId !== original.instanceId || current.zoneVersion !== original.zoneVersion ||
          !("source" in event.cause) || event.cause.source !== "battle" || !same(event.cause.declaration, declaration))
        throw new Error("Battle flip must match the actual before-calculation object and result");
    }
  }
  if (after.status === "playing") {
    assertDamageStateBindings(after);
    if (after.battleContinuation !== undefined) {
      damageContinuationSchema.parse(after.battleContinuation);
      if (timing !== after.battleContinuation.timing || !same(declaration, after.battleContinuation.declaration) || !same(calculation, after.battleContinuation.calculation) || !same(firstTimingChain, after.battleContinuation.firstTimingChain))
        throw new Error("Damage state must match its responsibility facts");
    } else if (timing !== undefined) throw new Error("Damage continuation disappeared without completion");
  }
}

export function assertDamageLiveReferences(state: PlayingGameState, timeline: GameTimeline): void {
  assertDamageStateBindings(state);
  const damage = state.battleContinuation;
  if (damage === undefined) return;
  const event = historyEventAt(timeline, damage.declaration);
  if (event.type !== "attack_declared" || event.playerId !== damage.playerId || event.attacker.instanceId !== damage.attacker.instanceId || event.attacker.zoneVersion !== damage.attacker.zoneVersion)
    throw new Error("Damage continuation requires its exact actual declaration");
  if (damage.firstTimingChain !== undefined) {
    const bound = bindHistoryChainReference(timeline, { ...damage.firstTimingChain, chainNumber: 1 });
    const events = flattenTimeline(timeline);
    const index = events.indexOf(bound.event);
    const start = events.slice(0, index).reverse().find(e => e.type === "damage_timing_started" && same(e.declaration, damage.declaration));
    if (start?.type !== "damage_timing_started" || start.timing !== damage.timing ||
        bound.event.activationContext.damageTiming !== damage.timing ||
        events.slice(events.indexOf(start) + 1, index).some(e => e.type === "chain_started"))
      throw new Error("First timing Chain must bind the first actual sequence at its exact timing");
    const group = timeline.timingPoints.find(p => p.timingPointId === damage.firstTimingChain!.activationEvent.timingPointId)!
      .eventGroups.find(g => g.eventGroupId === damage.firstTimingChain!.activationEvent.eventGroupId)!;
    if (!group.events.some(e => e.type === "chain_started" && e.sequenceId === damage.firstTimingChain!.sequenceId))
      throw new Error("First timing Chain must bind an actual sequence start");
  }
}
export function assertDamageHistory(timeline: GameTimeline, context?: Definitions): void {
  assertDefenseAfterAttack(timeline.timingPoints, context);
  const positions = new Map<string, { timing: string | undefined; next: string | undefined; calculated: boolean }>();
  for (const event of flattenTimeline(timeline)) {
    if (event.type === "damage_timing_started") {
      const key = JSON.stringify([event.declaration.timingPointId, event.declaration.eventGroupId, event.declaration.eventId]);
      const entry = positions.get(key);
      if (entry === undefined ? event.timing !== "start" : entry.timing !== undefined || entry.next !== event.timing)
        throw new Error("Damage history must enter timings in order");
      const declaration = historyEventAt(timeline, event.declaration);
      if (declaration.type !== "attack_declared") throw new Error("Damage history requires an actual declaration");
      positions.set(key, { timing: event.timing, next: undefined, calculated: entry?.calculated ?? false });
    } else if (["damage_timing_ended", "battle_damage_calculated", "battle_damage_calculation_skipped", "battle_destruction_determined"].includes(event.type) && "declaration" in event) {
      const key = JSON.stringify([event.declaration.timingPointId, event.declaration.eventGroupId, event.declaration.eventId]);
      let entry = positions.get(key);
      // A local history may begin at an already-entered timing; only explicit
      // entries in the supplied history establish an earlier sequence boundary.
      if (entry === undefined) {
        entry = { timing: event.type === "damage_timing_ended" ? event.timing : "calculation", next: undefined, calculated: event.type === "battle_destruction_determined" || event.type === "damage_timing_ended" };
        positions.set(key, entry);
      }
      if (event.type === "damage_timing_ended") {
        if (entry.timing !== event.timing || event.timing === "calculation" && !entry.calculated) throw new Error("Damage timing closed before responsibility");
        entry.timing = undefined; entry.next = damageTimingSchema.options[damageTimingSchema.options.indexOf(event.timing) + 1];
      } else if (event.type !== "battle_destruction_determined") {
        if (entry.timing !== "calculation" || entry.calculated) throw new Error("Calculation history must occur once");
        entry.calculated = true;
      } else if (entry.timing !== "calculation" || !entry.calculated) throw new Error("Destruction history requires actual calculation");
    }
  }
}
