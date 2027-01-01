import type { CardDefinition } from "../../domain/card.js";
import type { ChainReference } from "../../domain/chain.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { DomainEventDraft, EventCause, TimingPoint } from "../../domain/timeline.js";
import type { CardNameCardActivationTurnUsage } from "../../domain/card-activation-usage.js";
import { GameRuleError } from "../errors.js";
import { cardEventReference, createEventGroup, createOperationResult } from "../timeline.js";

export type ActivationLimit = { readonly scope: "card_name_card_activation"; readonly maximumActivationsPerTurn: number };
const sameReference = (a: ChainReference, b: ChainReference) => a.sequenceId === b.sequenceId && a.chainNumber === b.chainNumber &&
  a.activationEvent.timingPointId === b.activationEvent.timingPointId && a.activationEvent.eventGroupId === b.activationEvent.eventGroupId &&
  a.activationEvent.eventId === b.activationEvent.eventId;
export function activationUsage(state: PlayingGameState, playerId: PlayerId, definitionId: number) {
  return (state.cardNameCardActivationTurnUsages ?? []).find(entry => entry.turnNumber === state.turnNumber &&
    entry.playerId === playerId && entry.cardDefinitionId === definitionId);
}
export function assertCardActivationAvailable(state: PlayingGameState, playerId: PlayerId, definition: CardDefinition): void {
  const limit = definition.cardType === "monster" ? undefined : definition.cardActivationLimit;
  if (limit === undefined) return;
  const entry = activationUsage(state, playerId, definition.id);
  if ((entry?.consumedCount ?? 0) + (entry?.reservations.length ?? 0) >= limit.maximumActivationsPerTurn)
    throw new GameRuleError("CARD_ACTIVATION_TURN_LIMIT_REACHED", "Card-name card activation turn limit reached");
}
function replaceUsage(state: PlayingGameState, entry: CardNameCardActivationTurnUsage): PlayingGameState {
  return { ...state, cardNameCardActivationTurnUsages: [
    ...(state.cardNameCardActivationTurnUsages ?? []).filter(e => !(e.turnNumber === entry.turnNumber &&
      e.playerId === entry.playerId && e.cardDefinitionId === entry.cardDefinitionId)), entry,
  ] };
}
function summary(entry: CardNameCardActivationTurnUsage) {
  return { playerId: entry.playerId, turnNumber: entry.turnNumber, cardDefinitionId: entry.cardDefinitionId,
    maximumActivationsPerTurn: entry.maximumActivationsPerTurn, consumedCountAfter: entry.consumedCount,
    reservedCountAfter: entry.reservations.length };
}
export function reserveCardActivation(state: PlayingGameState, playerId: PlayerId, card: CardInstance,
  limit: ActivationLimit, activation: ChainReference, cause: EventCause) {
  const old = activationUsage(state, playerId, card.definitionId);
  if ((old?.consumedCount ?? 0) + (old?.reservations.length ?? 0) >= limit.maximumActivationsPerTurn ||
      (state.cardNameCardActivationTurnUsages ?? []).some(e => e.reservations.some(r => sameReference(r.activation, activation))))
    throw new GameRuleError("CARD_ACTIVATION_TURN_LIMIT_REACHED", "No unique activation slot available");
  const entry: CardNameCardActivationTurnUsage = { turnNumber: state.turnNumber, playerId, cardDefinitionId: card.definitionId,
    maximumActivationsPerTurn: limit.maximumActivationsPerTurn, consumedCount: old?.consumedCount ?? 0,
    reservations: [...(old?.reservations ?? []), { activation, card: cardEventReference(card) }] };
  return createOperationResult(replaceUsage(state, entry), [createEventGroup([{
    type: "card_name_card_activation_reserved", cause, card: cardEventReference(card), activation, ...summary(entry),
  }])]);
}
/** Responsibility draft; commit binds exactly the specified new activation, never a timeline tail. */
export function draftCardActivationReservation(state: PlayingGameState, playerId: PlayerId, definition: CardDefinition,
  card: CardInstance, reference: { sequenceId: string; chainNumber: number; continuationId: string;
    activationType: "spell_activated" | "trap_activated" }, cause: EventCause): readonly DomainEventDraft[] {
  if (definition.cardType === "monster" || definition.cardActivationLimit === undefined) return [];
  assertCardActivationAvailable(state, playerId, definition);
  const entry = activationUsage(state, playerId, definition.id);
  return [{ type: "card_name_card_activation_reserved", card: cardEventReference(card), activation: reference, cause,
    playerId, turnNumber: state.turnNumber, cardDefinitionId: definition.id,
    maximumActivationsPerTurn: definition.cardActivationLimit.maximumActivationsPerTurn,
    consumedCountAfter: entry?.consumedCount ?? 0, reservedCountAfter: (entry?.reservations.length ?? 0) + 1 }];
}
export function bindCardActivationReservations(state: PlayingGameState, points: readonly TimingPoint[]): PlayingGameState {
  let result = state;
  for (const event of points.flatMap(p => p.eventGroups.flatMap(g => g.events))) {
    if (event.type !== "card_name_card_activation_reserved") continue;
    const reserved = reserveCardActivation(result, event.playerId, event.card,
      { scope: "card_name_card_activation", maximumActivationsPerTurn: event.maximumActivationsPerTurn }, event.activation, event.cause);
    const entry = activationUsage(reserved.value, event.playerId, event.cardDefinitionId)!;
    if (entry.consumedCount !== event.consumedCountAfter || entry.reservations.length !== event.reservedCountAfter)
      throw new Error("Committed reservation and state summary disagree");
    result = reserved.value;
  }
  return result;
}
export function completeCardActivation(state: PlayingGameState, activation: ChainReference, outcome: "consume" | "release", cause: EventCause) {
  const entries = state.cardNameCardActivationTurnUsages ?? [];
  const old = entries.find(e => e.reservations.some(r => sameReference(r.activation, activation)));
  if (old === undefined) throw new Error("No exact pending card activation reservation");
  const reservation = old.reservations.find(r => sameReference(r.activation, activation))!;
  const entry = { ...old, consumedCount: old.consumedCount + (outcome === "consume" ? 1 : 0),
    reservations: old.reservations.filter(r => !sameReference(r.activation, activation)) };
  return createOperationResult(replaceUsage(state, entry), [createEventGroup([{
    type: outcome === "consume" ? "card_name_card_activation_consumed" : "card_name_card_activation_released",
    cause, activation, card: reservation.card, ...summary(entry),
  }])]);
}
export function hasCardActivationReservation(state: PlayingGameState, activation: ChainReference): boolean {
  return (state.cardNameCardActivationTurnUsages ?? []).some(e => e.reservations.some(r => sameReference(r.activation, activation)));
}
