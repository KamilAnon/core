import { monsterSlots } from "../../domain/monster-zones.js";
import type {
  BanishedPresentation,
  CardInstance,
  PlayerId,
  Players,
} from "../../domain/state.js";
import { cardObjectIdOf, isSameCardObject } from "../../domain/card-object.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { movementCauseForBanishReason, type BanishReason } from "../../domain/banish.js";
import { GameRuleError } from "../errors.js";
import { cardMovedEvent, moveCardObjects, xyzCleanupEvents } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";
import { deckAccess, NO_DECK_ACCESS, type DeckAccessMode } from "../../domain/deck-access.js";

export interface CardToBanish {
  readonly card: CardInstance;
  readonly sourcePlayerId: PlayerId;
  readonly sourceZone: "deck" | "extra_deck" | "hand" | "graveyard" | "monster_zone" | "spell_trap_zone" | "field_zone";
  readonly sourceZoneIndex: number;
  readonly presentation: BanishedPresentation;
  readonly banishReason: BanishReason;
  readonly returnAtBattlePhaseEnd?: boolean;
  readonly reserveFor?: { source: import("../../domain/card-object.js").CardObjectId } | { standbyPlayerId: PlayerId };
  readonly returnImmediately?: boolean;
  readonly returnAtEndPhase?: boolean;
}

/**
 * Atomically moves cards from graveyards to their owners' ordered banished collections.
 * Event order is deterministic while every move in the returned group is simultaneous.
 */
export function banishCards(
  players: Players,
  cards: readonly CardToBanish[],
  perspectivePlayerId: PlayerId,
  cause: EventCause,
  deckAccessMode: DeckAccessMode = "randomized",
): OperationResult<Players> {
  const ids = cards.map(({ card }) => card.instanceId);
  if (new Set(ids).size !== ids.length) {
    throw new GameRuleError(
      "DUPLICATE_CARD_SELECTION",
      "The same card instance cannot be banished more than once",
    );
  }
  const redirected = new Set<CardToBanish>();
  for (const entry of cards) {
    const source = entry.sourceZone === "deck" ? players[entry.sourcePlayerId].deck
      : entry.sourceZone === "extra_deck"
        ? (players[entry.sourcePlayerId].extraDeck ?? []).map(({ card }) => card)
      : entry.sourceZone === "hand" ? players[entry.sourcePlayerId].hand
      : entry.sourceZone === "graveyard" ? players[entry.sourcePlayerId].graveyard
      : entry.sourceZone === "monster_zone" ? monsterSlots(players[entry.sourcePlayerId])
      : entry.sourceZone === "spell_trap_zone" ? players[entry.sourcePlayerId].spellTrapZone
      : [players[entry.sourcePlayerId].fieldZone ?? null];
    const actual = source[entry.sourceZoneIndex];
    if (actual === undefined || actual === null || !isSameCardObject(actual, cardObjectIdOf(entry.card))) {
      throw new GameRuleError(
        "BANISH_CARD_NOT_IN_SOURCE",
        `Card is not at the expected source location: ${entry.card.instanceId}`,
      );
    }
    if ("banishOnLeave" in actual && actual.banishOnLeave) redirected.add(entry);
  }

  const sorted = [...cards].sort((left, right) => {
    const leftPlayerOrder = left.sourcePlayerId === perspectivePlayerId ? 0 : 1;
    const rightPlayerOrder = right.sourcePlayerId === perspectivePlayerId ? 0 : 1;
    return leftPlayerOrder - rightPlayerOrder || left.sourceZoneIndex - right.sourceZoneIndex;
  });
  // A prior leave-field banish moves the card without scheduling a return.
  const willReturn = (entry: CardToBanish) =>
    (entry.reserveFor || entry.returnImmediately || entry.returnAtEndPhase || entry.returnAtBattlePhaseEnd) &&
    !redirected.has(entry);
  const returning = sorted.filter(entry => entry.returnAtEndPhase && willReturn(entry));
  const returnGroup = returning.length > 1 ? JSON.stringify(returning.map(e => cardObjectIdOf(e.card))) : undefined;
  const { players: value, movements, cleanups } = moveCardObjects(players, sorted.map(entry => ({
    source: { objectId: cardObjectIdOf(entry.card), playerId: entry.sourcePlayerId,
      zone: entry.sourceZone, zoneIndex: entry.sourceZoneIndex },
    destination: current => ({ playerId: entry.card.ownerId, zone: "banished",
      zoneIndex: current[entry.card.ownerId].banishedCards.length,
      presentation: entry.presentation, banishReason: entry.banishReason,
      ...(willReturn(entry) && {
        endPhaseReturn: returnDetails(players, entry, entry.returnAtEndPhase ? returnGroup : undefined),
      }) }),
  })));
  if (sorted.length === 0) return createOperationResult(value, [], NO_DECK_ACCESS);

  const accessedDecks = [...new Set(sorted.filter(({ sourceZone }) => sourceZone === "deck")
    .map(({ sourcePlayerId }) => sourcePlayerId))];
  return createOperationResult(value, [createEventGroup([...movements.map((movement, index) => {
    const { presentation, banishReason } = sorted[index]!;
    return cardMovedEvent({
      movement,
      cause,
      method: "move",
      movementCause: movementCauseForBanishReason(banishReason),
      ...(movement.fromObject.zone === "extra_deck" &&
          movement.fromObject.extraDeckPresentation !== undefined
        ? { fromPresentation: movement.fromObject.extraDeckPresentation } : {}),
      toPresentation: presentation,
    });
  }), ...xyzCleanupEvents(cleanups)])], accessedDecks.length > 0 ? deckAccess(deckAccessMode, accessedDecks) : NO_DECK_ACCESS);
}

function returnDetails(players: Players, entry: CardToBanish, returnGroup?: string) {
  const monster = monsterSlots(players[entry.sourcePlayerId])[entry.sourceZoneIndex]!;
  const standbyControl = entry.reserveFor && "standbyPlayerId" in entry.reserveFor &&
    monster.temporaryControl?.lifetime.type !== "while_targeted";
  return { playerId: entry.sourcePlayerId, position: monster.position,
    ...(entry.reserveFor && { reservation: { ...entry.reserveFor, zoneIndex: entry.sourceZoneIndex } }),
    ...(returnGroup && { returnGroup }),
    ...((entry.returnImmediately || standbyControl) && monster.temporaryControl &&
      { endedControl: monster.temporaryControl }),
    ...(entry.returnAtBattlePhaseEnd && { battlePhase: true as const }),
    ...(monster.specialSummoned && { specialSummoned: monster.specialSummoned }),
    ...(monster.specialSummonedFrom && { specialSummonedFrom: monster.specialSummonedFrom }),
    ...(monster.linkSummonedFrom && { linkSummonedFrom: monster.linkSummonedFrom }),
    ...(monster.normalSummonProvenance && { normalSummonProvenance: monster.normalSummonProvenance }) };
}
