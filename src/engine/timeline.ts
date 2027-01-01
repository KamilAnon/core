import { bindBoundary, rememberBoundary } from "./replay-monster-stats.js";
import type { RuleContext } from "./rules/context.js";
import type { GameState } from "../domain/state.js";
import type { CardInState } from "../domain/card-filter.js";
import type { PlayerId, PlayingGameState } from "../domain/state.js";
import { playerInfluenceId } from "./player-influences.js";
import type { OathActivationReferenceDraft } from "../domain/influence.js";
import type { ChainReference } from "../domain/chain.js";
import type { ExecutionOptions } from "../domain/execution-options.js";
import type { PlayerInput } from "../domain/input.js";
import type { CardInstance } from "../domain/state.js";
import type {
  CardEventLocation,
  DomainEventDraft,
  EventCause,
  EventGroupDraft,
  GameTimeline,
  TimingPoint,
  TimingBoundaryReason,
  TimingPointDraft,
  OperationResult,
  TimelineTransitionResult,
} from "../domain/timeline.js";
import {
  eventGroupDraftSchema,
  gameTimelineSchema,
  timingPointDraftSchema,
  timingPointSchema,
} from "../domain/timeline.js";
import type { DeckAccessResult } from "../domain/deck-access.js";

// These intermediate results own their arrays of draft groups. OperationResult
// exposes read-only groups and may carry separate deck access information.
export type DraftGroupResult<Value = PlayingGameState> = { value: Value; eventGroups: EventGroupDraft[] };
export type GroupedState<State = PlayingGameState> = { state: State; groups: EventGroupDraft[] };
export type TimedState = { state: PlayingGameState; timingPoints: readonly TimingPoint[] };

// A spread copies only the outer state. Nested fields keep their original modifiers.
export type PlayingStateCopy = { -readonly [K in keyof PlayingGameState]: PlayingGameState[K] };
export type PlayingScene<State = PlayingGameState> = { state: State; timeline: GameTimeline };

export function createEventGroup(
  events: readonly DomainEventDraft[],
): EventGroupDraft {
  return eventGroupDraftSchema.parse({ events });
}

export function cardEventReference(
  card: Pick<CardInstance, "instanceId" | "zoneVersion" | "definitionId" | "ownerId">,
) {
  return {
    instanceId: card.instanceId,
    zoneVersion: card.zoneVersion,
    definitionId: card.definitionId,
    ownerId: card.ownerId,
  };
}

/** Capture visibility at selection or destruction, before any later public move. */
export function cardEventLocation({ playerId, zone, zoneIndex, card, banishedPresentation }: CardInState): CardEventLocation {
  const location = { playerId, zone, zoneIndex };
  if (zone === "monster_zone" && "position" in card && card.position === "face_down_defense")
    return { ...location, presentation: "face_down" };
  if (zone === "banished" && banishedPresentation !== undefined)
    return { ...location, presentation: banishedPresentation };
  if ((zone === "spell_trap_zone" || zone === "field_zone") && "presentation" in card &&
      (card.presentation === "face_down" || card.presentation === "face_up"))
    return { ...location, presentation: card.presentation };
  return location;
}

export function createTimingPoint(
  eventGroups: readonly EventGroupDraft[],
  closedBy: TimingBoundaryReason,
): TimingPointDraft {
  return timingPointDraftSchema.parse({ closedBy, eventGroups });
}

export interface RuleTimingBuilder {
  readonly appendEventGroup: (group: EventGroupDraft) => void;
  readonly appendOperation: (result: OperationResult<unknown>) => void;
  readonly continueTimingPoint: () => void;
  readonly closeTimingPoint: (reason: TimingBoundaryReason, state?: GameState) => void;
  readonly takeClosedTimingPoints: () => readonly TimingPointDraft[];
}

export function createRuleTimingBuilder(context?: RuleContext): RuleTimingBuilder {
  let openGroups: EventGroupDraft[] = [];
  let closedPoints: TimingPointDraft[] = [];

  return {
    appendEventGroup(group) {
      openGroups.push(eventGroupDraftSchema.parse(group));
    },
    appendOperation(result) {
      openGroups.push(...result.eventGroups.map((group) => eventGroupDraftSchema.parse(group)));
    },
    continueTimingPoint() {
      if (openGroups.length === 0) {
        throw new Error("Cannot continue an empty rule timing point");
      }
    },
    closeTimingPoint(reason, state) {
      if (openGroups.length === 0) {
        throw new Error("Cannot close an empty rule timing point");
      }
      const point = createTimingPoint(openGroups, reason);
      if (context && state) rememberBoundary(context, point, state);
      closedPoints.push(point);
      openGroups = [];
    },
    takeClosedTimingPoints() {
      if (openGroups.length > 0) {
        throw new Error("Cannot take timing points while a non-empty rule timing point remains open");
      }
      const result = closedPoints;
      closedPoints = [];
      return result;
    },
  };
}

export function createOperationResult<Value>(
  value: Value,
  eventGroups: readonly EventGroupDraft[] = [],
  deckAccess?: DeckAccessResult,
): OperationResult<Value> {
  return { value, eventGroups, ...(deckAccess === undefined ? {} : { deckAccess }) };
}

export function combineOperationResults<Value>(
  value: Value,
  ...results: readonly OperationResult<unknown>[]
): OperationResult<Value> {
  return createOperationResult(value, results.flatMap((result) => result.eventGroups));
}

export function operationAsTimelineTransition<Value>(
  result: OperationResult<Value>,
  closedBy: TimingBoundaryReason,
): TimelineTransitionResult<Value> {
  if (result.eventGroups.length === 0) return { value: result.value, timingPoints: [] };
  const builder = createRuleTimingBuilder();
  builder.appendOperation(result);
  builder.closeTimingPoint(closedBy);
  return { value: result.value, timingPoints: builder.takeClosedTimingPoints() };
}

export function appendSequentialGroups(
  ...sequences: readonly (readonly EventGroupDraft[])[]
): readonly EventGroupDraft[] {
  return sequences.flat();
}

export function mergeSimultaneousGroups(
  ...groups: readonly EventGroupDraft[]
): EventGroupDraft {
  return createEventGroup(groups.flatMap((group) => group.events));
}

export function commitTimingPointDrafts(
  timeline: GameTimeline,
  drafts: readonly TimingPointDraft[],
  options?: ExecutionOptions,
): readonly TimingPoint[] {
  const firstId = (timeline.timingPoints.at(-1)?.timingPointId ?? -1) + 1;
  const bindActivation = (reference: OathActivationReferenceDraft, card: { instanceId: string; zoneVersion: number },
    playerId: PlayerId, pointIndex: number, groupIndex: number): ChainReference => {
    if (!("continuationId" in reference)) return reference;
    const point = drafts[pointIndex]!;
    const group = point.eventGroups[groupIndex]!;
    const members = group.events.filter(e => e.type === "chain_added");
    const activations = group.events.flatMap((candidate, eventIndex) =>
      candidate.type === reference.activationType && candidate.card.instanceId === card.instanceId &&
      candidate.card.zoneVersion === card.zoneVersion && candidate.playerId === playerId
        ? [{ timingPointId: firstId + pointIndex, eventGroupId: groupIndex, eventId: eventIndex }] : []);
    const kind = reference.activationType === "monster_effect_activated" ? "monster" :
      reference.activationType === "spell_effect_activated" ? "spell-effect" :
      reference.activationType === "spell_activated" ? "spell" : "trap";
    const expectedContinuation = `${kind}:${card.instanceId}:`;
    if (point.closedBy !== "effect_activated" || members.length !== 1 ||
        members[0]!.type !== "chain_added" || members[0]!.sequenceId !== reference.sequenceId ||
        members[0]!.chainNumber !== reference.chainNumber || members[0]!.playerId !== playerId ||
        activations.length !== 1 || !reference.continuationId.startsWith(expectedContinuation))
      throw new Error("Responsibility draft must identify its unique same-group activation");
    return { sequenceId: reference.sequenceId, chainNumber: reference.chainNumber, activationEvent: activations[0]! };
  };
  const bindResponsibility = (event: DomainEventDraft, pointIndex: number, groupIndex: number): DomainEventDraft => {
    if (event.type === "card_name_card_activation_reserved")
      return { ...event, activation: bindActivation(event.activation, event.card, event.playerId, pointIndex, groupIndex) };
    if (event.type === "player_influence_applied" && !("influenceId" in event.influence)) {
      const pending = event.influence;
      const provenance = { ...pending.provenance, activation: bindActivation(pending.provenance.activation,
        pending.provenance.sourceCard, event.playerId, pointIndex, groupIndex) };
      return { ...event, influence: { ...pending, provenance, influenceId: playerInfluenceId(provenance, event.playerId) } };
    }
    return event;
  };
  const committed = drafts.map((draft, pointIndex) => ({
    timingPointId: firstId + pointIndex,
    closedBy: draft.closedBy,
    eventGroups: draft.eventGroups.map((group, groupIndex) => ({
      eventGroupId: groupIndex,
      ...(group.actionPaths && { actionPaths: group.actionPaths }),
      ...(group.simultaneous && { simultaneous: group.simultaneous }),
      events: group.events.map((event, eventIndex) => ({ ...bindResponsibility(event, pointIndex, groupIndex), eventId: eventIndex })),
    })),
  }));
  const points = committed.map(point => timingPointSchema.parse(point));
  const validated = options?.fullValidation ? gameTimelineSchema.parse({
    schemaVersion: timeline.schemaVersion,
    timingPoints: [...timeline.timingPoints, ...points],
  }).timingPoints.slice(timeline.timingPoints.length) : points;
  validated.forEach((point, i) => bindBoundary(drafts[i]!, point));
  return validated;
}

export function eventCause(input: PlayerInput): EventCause {
  if (input.type === "replace_battle_destruction")
    throw new Error("Battle replacement uses the host's substitute effect cause");
  if (input.type === "link_summon" || input.type === "contact_summon" || input.type === "synchro_summon" || input.type === "xyz_summon")
    throw new Error("Extra Deck procedure requires the turn and target");
  const cardInstanceId = "cardInstanceId" in input
    ? input.cardInstanceId
    : "monsterId" in input
      ? input.monsterId
      : undefined;
  const effectId = "effectId" in input ? input.effectId : undefined;
  return {
    inputType: input.type,
    ...(input.type === "process_end_phase_destruction" && input.originalTarget && { originalTarget: input.originalTarget }),
    ...(input.type === "process_end_phase_destruction" && input.companions && { companions: input.companions }),
    playerId: input.playerId,
    ...(cardInstanceId === undefined ? {} : { cardInstanceId }),
    ...(effectId === undefined ? {} : { effectId }),
  };
}
