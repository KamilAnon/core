import { isCounterReplacement } from "../domain/card-counters.js";
import { locateFieldSource } from "./responded-source.js";
import { protectedFromEffect } from "./rules/continuous-influence.js";
import { locateCardObject } from "./card-movement.js";
import { isSameCardObject } from "../domain/card-object.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import type { DomainEvent, GameTimeline, TimingPoint } from "../domain/timeline.js";
import { bindHistoryActivationDefinition, bindHistoryChainReference, sameHistoryIdentity as same } from "./history-binding.js";
import type { RuleContext } from "./rules/context.js";

type Movement = Extract<DomainEvent, { readonly type: "card_moved" }>;

function assertSuccessor(movement: Movement, events: readonly DomainEvent[], after: GameState) {
  let location = movement.toObject;
  for (const event of events.slice(events.indexOf(movement) + 1)) {
    if (event.type !== "card_moved" || event.fromObject.objectId.instanceId !== location.objectId.instanceId) continue;
    if (!isSameCardObject(event.fromObject.objectId, location.objectId) || event.fromObject.zone !== location.zone ||
        event.toObject.objectId.instanceId !== location.objectId.instanceId ||
        event.toObject.objectId.zoneVersion !== location.objectId.zoneVersion + 1 || !same(event.card, movement.card))
      throw new Error("Broken movement after negated source destruction");
    location = event.toObject;
  }
  if (location.zone === "disappeared" || !locateCardObject(after.players, location) ||
      ([0, 1] as const).some(playerId =>
        movement.fromObject.zone !== "xyz_material" && locateCardObject(after.players, { ...movement.fromObject, playerId })))
    throw new Error("Negated source destruction and successor state disagree");
}

/** Reconcile the frozen activation with each consumer at its own execution point. */
export function assertNegatedSourceHistory(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  points: readonly TimingPoint[] = timeline.timingPoints, delta?: { before: PlayingGameState; after: GameState }): void {
  const rows = points.flatMap(point => point.eventGroups.flatMap(group =>
    group.events.map((event, i) => ({ point, event, path: group.actionPaths?.[i] }))));
  const events = rows.map(r => r.event);
  for (const { event: negation, point: start } of rows) {
    if (negation.type !== "chain_activation_negated") continue;
    const source = bindHistoryChainReference(timeline, negation.source);
    const target = bindHistoryChainReference(timeline, negation.target).event;
    const effect = bindHistoryActivationDefinition(context, source.event).effect;
    if (!effect || !("resolution" in effect)) continue;
    const actions = effect.resolution.flatMap((s, segment) => s.actions.map((action, index) => ({ action, segment, index })));
    const destroys = actions.filter(({ action }) => action.actionType === "destroy");
    const consumers = destroys.filter(({ action }) => action.actionType === "destroy" && action.source.type === "negated_activation_source");
    if (!consumers.length) continue;
    const producer = actions.find(({ action }) => action.actionType === "negate_activation" &&
      action.resultID !== undefined && action.resultID === negation.successfulResultID);
    if (!producer || source.member.respondsToChainNumber !== negation.target.chainNumber ||
        negation.source.sequenceId !== negation.target.sequenceId || !("source" in negation.cause) ||
        negation.cause.source !== "effect_resolution" || !same(negation.cause.activationEvent, negation.source.activationEvent) ||
        !same(negation.cause.sourceCard, source.event.card) || negation.cause.activatingPlayerId !== source.event.playerId)
      throw new Error("Invalid negated activation result or direct response");
    const facts = rows.filter(r => same(r.event.cause, negation.cause));
    const completion = facts.find(({ event: e }) => e.type === "chain_resolved" && e.outcome === "applied" &&
      e.chainNumber === negation.source.chainNumber && e.sequenceId === negation.source.sequenceId);
    const skips = facts.filter(({ event: e }) => e.type === "chain_activation_skipped" &&
      same(e.source, negation.source) && same(e.target, negation.target));
    if (!completion || skips.length !== 1 || skips[0]?.point !== completion.point ||
        events.indexOf(skips[0].event) <= events.indexOf(completion.event))
      throw new Error("Missing negation completion or matching skip");
    const present = !delta || ([0, 1] as const).some(playerId => locateCardObject(delta.before.players, {
      objectId: target.card, playerId, zone: target.sourceZone, zoneIndex: target.zoneIndex,
    }));
    let previous: DomainEvent = negation;
    let previousPoint = start;
    let previousSegment = producer.segment;
    // Multiple destroy actions carry explicit action paths. A single
    // unmarked destruction has one possible producer for this activation.
    for (const { action, segment, index } of consumers) {
      if (action.actionType !== "destroy" || action.source.type !== "negated_activation_source" ||
          action.source.resultID !== negation.successfulResultID) throw new Error("Wrong negation result");
      const step = facts.filter(r => r.path ? same(r.path, [segment, index]) : destroys.length === 1);
      const outcomes = step.filter(({ event: e }) => e.type === "card_destroyed" ||
        e.type === "counters_removed" && isCounterReplacement(e) ||
        e.type === "effect_not_applied" && e.actionType === "destroy");
      const moves = step.filter(({ event: e }) => e.type === "card_moved" && e.method === "destroy" && e.movementCause === "effect_resolution");
      const result = outcomes[0];
      if (outcomes.length !== 1 || !result || events.indexOf(previous) >= events.indexOf(result.event) ||
          events.indexOf(result.event) >= events.indexOf(completion.event) ||
          (segment === previousSegment) !== (result.point === previousPoint))
        throw new Error("Negated source requires one ordered result at its declared step");
      previous = result.event;
      previousPoint = result.point;
      previousSegment = segment;
      const departed = !present || events.slice(0, events.indexOf(result.event)).some(e =>
        e.type === "card_moved" && isSameCardObject(e.fromObject.objectId, target.card));
      const failure = departed ? "source_missing" : !destructibleZone(target.sourceZone) ? "source_location_mismatch" : undefined;
      if (failure) {
        if (moves.length || result.event.type !== "effect_not_applied" ||
            result.event.reason !== failure || result.event.targetId !== undefined)
          throw new Error("Negated source failure differs from its location at destruction");
        continue;
      }
      const destruction = result.event;
      if (destruction.type === "counters_removed" && isCounterReplacement(destruction)) {
        if (moves.length || !same(destruction.card, target.card) || destruction.zone !== target.sourceZone)
          throw new Error("Replacement must preserve the negated source");
        continue;
      }
      if (destruction.type === "effect_not_applied" && destruction.reason === "no_eligible_cards" &&
          destruction.targetId === undefined && !moves.length && target.type !== "spell_activated" &&
          target.type !== "trap_activated" && target.sourceZone !== "hand") {
        const definition = context.cardsById.get(target.card.definitionId);
        if (target.sourceZone === "monster_zone" && definition?.effects?.some(e => "influence" in e &&
            (e.influence.type === "protect_self_from_opponent_with_counter" || e.influence.type === "protect_self_with_counter") &&
            e.influence.against.includes("effect_destruction"))) continue;
        // Full history lacks a board snapshot. Require a matching declaration there,
        // and check the actual protecting source when committing the transition.
        if (delta) {
          const member = locateFieldSource(delta.before, target.card);
          if (member && protectedFromEffect(context, delta.before, source.event.playerId, member, "effect_destruction")) continue;
        } else if (definition?.cardFields?.length && [...context.cardsById.values()].some(card =>
            card.effects?.some(e => "influence" in e && e.influence.type === "protect_other_own_cards_from_opponent" &&
              e.influence.against.includes("effect_destruction") && definition.cardFields?.includes(e.influence.fieldId)))) continue;
      }
      const movement = moves[0]?.event;
      if (destruction.type !== "card_destroyed" || !same(destruction.card, target.card) ||
          destruction.location.zone !== target.sourceZone || destruction.reason !== "effect" ||
          moves.length !== 1 || movement?.type !== "card_moved" || moves[0]?.point !== result.point ||
          !isSameCardObject(movement.fromObject.objectId, target.card) || movement.fromObject.zone !== target.sourceZone ||
          movement.fromObject.playerId !== destruction.location.playerId || movement.fromObject.zoneIndex !== destruction.location.zoneIndex ||
          movement.toObject.zone !== "graveyard" || movement.toObject.playerId !== target.card.ownerId ||
          movement.toObject.objectId.instanceId !== target.card.instanceId ||
          movement.toObject.objectId.zoneVersion !== target.card.zoneVersion + 1 ||
          !same(movement.card, { instanceId: target.card.instanceId, definitionId: target.card.definitionId, ownerId: target.card.ownerId }) ||
          events.indexOf(destruction) >= events.indexOf(movement) || events.indexOf(movement) >= events.indexOf(completion.event))
        throw new Error("Negated source movement must destroy its frozen original object to its owner");
      previous = movement;
      if (delta) assertSuccessor(movement, events, delta.after);
    }
  }
}

export function assertNegatedSourceDelta(context: Pick<RuleContext, "cardsById">, before: PlayingGameState,
  points: readonly TimingPoint[], after: GameState, prior: GameTimeline): void {
  const timeline = { ...prior, timingPoints: [...prior.timingPoints, ...points] };
  assertNegatedSourceHistory(context, timeline, points, { before, after });
}
function destructibleZone(zone: string): boolean {
  return ["hand", "monster_zone", "spell_trap_zone", "field_zone"].includes(zone);
}
