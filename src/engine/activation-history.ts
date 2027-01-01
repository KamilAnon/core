import type { ChainReference } from "../domain/chain.js";
import type { PlayingGameState } from "../domain/state.js";
import { flattenTimeline, type GameTimeline } from "../domain/timeline.js";

import { sameHistoryIdentity as same } from "./history-binding.js";
/** Audit responsibility facts, including sequences already removed from the live state. */
export function assertActivationNegationHistory(timeline: GameTimeline): void {
  const events = flattenTimeline(timeline);
  const at = (ref: ChainReference) => timeline.timingPoints.find(p => p.timingPointId === ref.activationEvent.timingPointId)
    ?.eventGroups.find(g => g.eventGroupId === ref.activationEvent.eventGroupId)
    ?.events.find(e => e.eventId === ref.activationEvent.eventId);
  const validReference = (ref: ChainReference) => timeline.timingPoints.find(p => p.timingPointId === ref.activationEvent.timingPointId)
    ?.eventGroups.find(g => g.eventGroupId === ref.activationEvent.eventGroupId)?.events.some(e =>
      e.type === "chain_added" && e.sequenceId === ref.sequenceId && e.chainNumber === ref.chainNumber);
  const negations = events.filter(e => e.type === "chain_activation_negated");
  const skips = events.filter(e => e.type === "chain_activation_skipped");
  for (const event of [...negations, ...skips]) {
    const target = at(event.target);
    const source = at(event.source);
    if (!validReference(event.target) || !validReference(event.source) || !target || !source || !["monster_effect_activated", "spell_effect_activated", "trap_effect_activated", "spell_activated", "trap_activated"].includes(target.type) ||
        !("source" in event.cause) || event.cause.source !== "effect_resolution" ||
        !same(event.cause.activationEvent, event.source.activationEvent) ||
        !("playerId" in source) || source.playerId !== event.cause.activatingPlayerId) {
      throw new Error("Activation negation history identity invariant violated");
    }
    const facts = negations.filter(e => same(e.target, event.target) && same(e.source, event.source));
    const skipped = skips.filter(e => same(e.target, event.target) && same(e.source, event.source));
    if (facts.length !== 1 || skipped.length !== 1 || events.indexOf(facts[0]!) >= events.indexOf(skipped[0]!) || events.some(e => e.type === "chain_resolved" &&
        e.sequenceId === event.target.sequenceId && e.chainNumber === event.target.chainNumber)) {
      throw new Error("Negated activation must have one skip and no target resolution");
    }
    const start = timeline.timingPoints.findIndex(p => p.eventGroups.some(g => g.events.includes(facts[0]!)));
    const end = timeline.timingPoints.findIndex(p => p.eventGroups.some(g => g.events.includes(skipped[0]!)));
    const point = timeline.timingPoints[end];
    if (timeline.timingPoints.slice(start, end).some(p => p.closedBy !== "effect_resolution_segment_completed"))
      throw new Error("Negation cannot span separate Link resolutions");
    const pointEvents = point?.eventGroups.flatMap(g => g.events) ?? [];
    const completion = pointEvents.find(e => e.type === "chain_resolved" && e.sequenceId === event.source.sequenceId &&
      e.chainNumber === event.source.chainNumber && e.outcome === "applied");
    if (!completion || events.indexOf(facts[0]!) >= events.indexOf(completion) || events.indexOf(completion) >= events.indexOf(skipped[0]!)) {
      throw new Error("Skip must share its actual source completion timing point");
    }
  }
  const movements = events.filter(e => e.type === "card_moved");
  for (const movement of movements) {
    const ref = movement.negatedCardActivation;
    if (ref === undefined) continue;
    const original = at(ref);
    const negation = negations.find(e => same(e.target, ref));
    const point = timeline.timingPoints.find(p => p.eventGroups.some(g => g.events.includes(movement)));
    if (!original || (original.type !== "spell_activated" && original.type !== "trap_activated") ||
        !negation || original.card.instanceId !== movement.fromObject.objectId.instanceId ||
        original.card.zoneVersion !== movement.fromObject.objectId.zoneVersion ||
        original.playerId !== movement.fromObject.playerId || original.card.ownerId !== movement.toObject.playerId ||
        (original.type === "spell_activated" ? original.sourceZone : "spell_trap_zone") !== movement.fromObject.zone ||
        original.zoneIndex !== movement.fromObject.zoneIndex ||
        movement.card.definitionId !== original.card.definitionId || movement.card.ownerId !== original.card.ownerId ||
        movement.toObject.objectId.instanceId !== original.card.instanceId ||
        movement.toObject.objectId.zoneVersion !== original.card.zoneVersion + 1 ||
        events.indexOf(movement) <= events.indexOf(negation) ||
        !point?.eventGroups.some(g => g.events.some(e => e.type === "chain_ended" && e.sequenceId === ref.sequenceId)) ||
        !("source" in movement.cause) || movement.cause.source !== "effect_resolution" ||
        !point.eventGroups.some(g => g.events.some(e => e.type === "chain_resolved" && e.sequenceId === ref.sequenceId &&
          same(movement.cause, e.cause)))) {
      throw new Error("Negated card cleanup must bind its exact rejected activation and Chain completion");
    }
  }
  for (const negation of negations) {
    const original = at(negation.target);
    if (!original || (original.type !== "spell_activated" && original.type !== "trap_activated")) continue;
    const ended = events.some(e => e.type === "chain_ended" && e.sequenceId === negation.target.sequenceId);
    const moved = movements.filter(e => e.fromObject.objectId.instanceId === original.card.instanceId &&
      e.fromObject.objectId.zoneVersion === original.card.zoneVersion && events.indexOf(e) > events.indexOf(original));
    if (moved.length > 1 || (ended && moved.length !== 1) || moved.some(e =>
      events.indexOf(e) > events.indexOf(negation) && !same(e.negatedCardActivation, negation.target) &&
      !(e.method === "destroy" && e.movementCause === "effect_resolution" && same(e.cause, negation.cause) &&
        events.some(fact => fact.type === "card_destroyed" && same(fact.card, original.card) &&
          same(fact.cause, negation.cause) && events.indexOf(fact) > events.indexOf(negation) && events.indexOf(fact) < events.indexOf(e))))) {
      throw new Error("Rejected card source must have exactly one original movement and no duplicate cleanup");
    }
  }
}

export function assertValidActivationHistory(state: PlayingGameState, timeline: GameTimeline): void {
  assertActivationNegationHistory(timeline);
  assertActiveActivationOutcomes(state, timeline);
}

export function assertActiveActivationOutcomes(state: PlayingGameState, timeline: GameTimeline): void {
  const negations = flattenTimeline(timeline).filter(e => e.type === "chain_activation_negated");
  const lifecycle = state.chainLifecycle;
  if (lifecycle && lifecycle.status !== "idle") for (const chain of lifecycle.chains) {
    const fact = negations.find(e => e.target.sequenceId === chain.sequenceId && e.target.chainNumber === chain.chainNumber);
    if ((fact !== undefined) !== (chain.activationNegation !== undefined) ||
        (fact && !same(fact.source, chain.activationNegation?.source)) ||
        (fact && chain.resolutionStatus !== "activation_negated")) throw new Error("Activation outcome must match its history");
  }
}
