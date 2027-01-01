import { influenceEndTurn, type PlayerInfluenceState } from "../domain/influence.js";
import type { GameState, PlayingGameState } from "../domain/state.js";
import { flattenTimeline, domainEventSchema, type DomainEvent, type GameTimeline, type TimingPoint } from "../domain/timeline.js";
import { isOathActivation, bindHistoryChainReference, bindHistoryActivationDefinition, sameHistoryIdentity as same } from "./history-binding.js";
import { playerInfluenceId } from "./player-influences.js";
import type { RuleContext } from "./rules/context.js";

type InfluenceEvent = Extract<DomainEvent, { type: "player_influence_applied" | "player_influence_revoked" | "player_influence_expired" }>;
function isInfluenceEvent(event: DomainEvent): event is InfluenceEvent {
  return event.type === "player_influence_applied" || event.type === "player_influence_revoked" || event.type === "player_influence_expired";
}
export function assertInfluenceProvenance(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  playerId: 0 | 1, influence: PlayerInfluenceState): void {
  const { provenance } = influence;
  const { event } = bindHistoryChainReference(timeline, provenance.activation);
  const { effect } = bindHistoryActivationDefinition(context, event);
  let declared = false;
  if (provenance.type === "effect_resolution") {
    const [segment, action] = provenance.actionPath;
    const declaration = effect && "resolution" in effect ? effect.resolution[segment]?.actions[action] : undefined;
    if (declaration?.actionType === "add_to_hand" && declaration.prohibitAddedCardEffectsUntilTurnEnd &&
        influence.operation.type === "prohibit_added_card_effect_activation") {
      const operation = influence.operation;
      const moves = flattenTimeline(timeline).flatMap(move =>
        move.type === "card_moved" && move.toObject.zone === "hand" && move.toObject.playerId === playerId &&
        move.disclosure?.type === operation.disclosure && "source" in move.cause && move.cause.source === "effect_resolution" &&
        same(move.cause.activationEvent, provenance.activation.activationEvent) ? [move.card.definitionId] : []);
      declared = influence.lifetime.type === "until_turn_end" &&
        (declaration.destination.relativePlayer === "self" ? playerId === event.playerId : playerId !== event.playerId) &&
        operation.definitionIds.every(id => moves.includes(id));
    } else declared = declaration?.actionType === "apply_player_influence" &&
      (declaration.operation.type === "prohibit_declared_name_normal_summon"
        ? (event.type === "monster_effect_activated" || event.type === "spell_effect_activated") &&
          influence.operation.type === declaration.operation.type &&
          event.declaredNameId === influence.operation.declaredNameId
        : same(declaration.operation, influence.operation)) &&
      declaration.lifetime.type === influence.lifetime.type &&
      (declaration.targetPlayer.relativePlayer === "self" ? playerId === event.playerId : playerId !== event.playerId);
  } else {
    const oath = effect && "activationOaths" in effect ? effect.activationOaths?.[provenance.oathIndex] : undefined;
    declared = playerId === event.playerId && isOathActivation(event) && !!oath && same(oath.operation, influence.operation) &&
      oath.revocationPolicy === provenance.revocationPolicy && oath.lifetime.type === influence.lifetime.type;
  }
  if (event.playerId !== provenance.activatingPlayerId || !same(event.card, provenance.sourceCard) ||
      influenceEndTurn(influence.lifetime.type, event.activationContext.turnNumber, event.activationContext.turnPlayerId,
        event.playerId) !== influence.lifetime.turnNumber ||
      influence.influenceId !== playerInfluenceId(provenance, playerId) || !declared)
    throw new Error("Invalid player influence provenance");
}
function pointContaining(points: readonly TimingPoint[], event: DomainEvent) {
  const point = points.find(p => p.eventGroups.some(g => g.events.includes(event)));
  if (!point) throw new Error("Missing influence responsibility point");
  return point;
}
function assertApplication(event: Extract<InfluenceEvent, { type: "player_influence_applied" }>, points: readonly TimingPoint[]) {
  const { provenance } = event.influence;
  if (provenance.type === "effect_resolution") {
    if (!("source" in event.cause) || event.cause.source !== "effect_resolution" ||
        !same(event.cause.activationEvent, provenance.activation.activationEvent) ||
        !same(event.cause.sourceCard, provenance.sourceCard)) throw new Error("Invalid influence application responsibility");
    return;
  }
  const point = pointContaining(points, event);
  const ref = provenance.activation;
  const group = point.eventGroups.find(g => g.eventGroupId === ref.activationEvent.eventGroupId);
  const activation = group?.events.find(e => e.eventId === ref.activationEvent.eventId);
  const members = group?.events.filter(e => e.type === "chain_added") ?? [];
  if (point.closedBy !== "effect_activated" || point.timingPointId !== ref.activationEvent.timingPointId ||
      !group?.events.includes(event) || !isOathActivation(activation) || activation.playerId !== event.playerId ||
      !same(activation.card, provenance.sourceCard) || !same(activation.cause, event.cause) ||
      activation.activationContext.turnNumber !== event.influence.lifetime.turnNumber || members.length !== 1 ||
      members[0]!.type !== "chain_added" || members[0]!.sequenceId !== ref.sequenceId ||
      members[0]!.chainNumber !== ref.chainNumber || group.events.indexOf(members[0]!) >= group.events.indexOf(event))
    throw new Error("Oath must follow its exact same-group activation and member");
}
function assertRemoval(event: Exclude<InfluenceEvent, { type: "player_influence_applied" }>, points: readonly TimingPoint[]) {
  const point = pointContaining(points, event);
  const events = point.eventGroups.flatMap(g => g.events);
  if (event.type === "player_influence_expired") {
    const turnEnd = events.find(e => e.type === "turn_ended");
    if (!turnEnd || turnEnd.type !== "turn_ended" || turnEnd.turnNumber !== event.influence.lifetime.turnNumber ||
        !("source" in event.cause) || event.cause.source !== "rule" || event.cause.playerId !== turnEnd.playerId ||
        events.indexOf(turnEnd) <= events.indexOf(event)) throw new Error("Expiry must precede actual turn end at the same point");
    return;
  }
  const negation = events.find(e => e.type === "chain_activation_negated" &&
    same(e.target, event.influence.provenance.activation) && same(e.source, event.negationSource) && same(e.cause, event.cause));
  if (event.influence.provenance.type !== "activation_oath" || !negation || events.indexOf(negation) >= events.indexOf(event))
    throw new Error("Oath revocation must follow its actual exact activation negation at the same point");
}
export function assertPlayerInfluenceHistory(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline): void {
  const events = flattenTimeline(timeline);
  const applied = new Map<string, Extract<InfluenceEvent, { type: "player_influence_applied" }>>();
  const removed = new Set<string>();
  let terminal = false;
  for (const event of events) {
    if (event.type === "game_finished") terminal = true;
    if (!isInfluenceEvent(event)) continue;
    domainEventSchema.parse(event);
    assertInfluenceProvenance(context, timeline, event.playerId, event.influence);
    if (terminal) throw new Error("Influence fact after game finish");
    const id = event.influence.influenceId;
    if (event.type === "player_influence_applied") {
      if (applied.has(id)) throw new Error("Duplicate influence establishment");
      assertApplication(event, timeline.timingPoints);
      applied.set(id, event);
    } else {
      const origin = applied.get(id);
      if (!origin || removed.has(id) || !same(origin.influence, event.influence) || origin.playerId !== event.playerId)
        throw new Error("Removal requires its exact earlier active establishment");
      assertRemoval(event, timeline.timingPoints);
      removed.add(id);
    }
  }
  // Every declared oath belongs to the legal activation, including effects later negated.
  for (const event of events) {
    if (!isOathActivation(event)) continue;
    const { effect } = bindHistoryActivationDefinition(context, event);
    if (!effect || !("activationOaths" in effect)) continue;
    const point = pointContaining(timeline.timingPoints, event);
    const group = point.eventGroups.find(g => g.events.includes(event))!;
    for (const [oathIndex] of (effect.activationOaths ?? []).entries())
      if (group.events.filter(e => e.type === "player_influence_applied" && e.influence.provenance.type === "activation_oath" &&
          e.influence.provenance.oathIndex === oathIndex && same(e.influence.provenance.activation.activationEvent,
            { timingPointId: point.timingPointId, eventGroupId: group.eventGroupId, eventId: event.eventId })).length !== 1)
        throw new Error("Declared oath requires its unique same-group establishment");
  }
}
export function assertActiveInfluenceReference(context: Pick<RuleContext, "cardsById">, timeline: GameTimeline,
  playerId: 0 | 1, influence: PlayerInfluenceState): void {
  assertInfluenceProvenance(context, timeline, playerId, influence);
  if (influence.provenance.type !== "activation_oath") return;
  const related = flattenTimeline(timeline).filter(isInfluenceEvent).filter(e => e.influence.influenceId === influence.influenceId);
  if (related.length !== 1 || related[0]!.type !== "player_influence_applied" || related[0]!.playerId !== playerId ||
      !same(related[0]!.influence, influence)) throw new Error("Active oath requires its exact unrevoked establishment closure");
  domainEventSchema.parse(related[0]);
  assertApplication(related[0]!, timeline.timingPoints);
}
/** Fold only new facts against the actual input collections, in both execution modes. */
export function assertPlayerInfluenceDelta(before: PlayingGameState, points: readonly TimingPoint[], after: GameState): void {
  const current = { 0: [...before.players[0].currentInfluences], 1: [...before.players[1].currentInfluences] };
  let terminal = false;
  for (const event of flattenTimeline({ schemaVersion: 4, timingPoints: points })) {
    if (event.type === "game_finished") terminal = true;
    if (!isInfluenceEvent(event)) continue;
    domainEventSchema.parse(event);
    if (terminal || event.influence.influenceId !== playerInfluenceId(event.influence.provenance, event.playerId))
      throw new Error("Invalid influence transaction identity or terminal order");
    const collection = current[event.playerId];
    if (event.type === "player_influence_applied") {
      if (Object.values(current).some(c => c.some(i => i.influenceId === event.influence.influenceId)) ||
          event.influence.lifetime.turnNumber !== influenceEndTurn(event.influence.lifetime.type, before.turnNumber,
            before.activePlayerId, event.influence.provenance.activatingPlayerId))
        throw new Error("Invalid influence application delta");
      assertApplication(event, points);
      collection.push(event.influence);
    } else {
      const index = collection.findIndex(i => i.influenceId === event.influence.influenceId);
      if (index < 0 || !same(collection[index], event.influence) || event.influence.lifetime.turnNumber !== before.turnNumber)
        throw new Error("Invalid influence removal delta");
      assertRemoval(event, points);
      collection.splice(index, 1);
    }
  }
  for (const playerId of [0, 1] as const) if (!same(current[playerId], after.players[playerId].currentInfluences))
    throw new Error("Player influence state and transaction events disagree");
}
