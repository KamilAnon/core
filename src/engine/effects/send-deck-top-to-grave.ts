import { cardObjectIdOf } from "../../domain/card-object.js";
import type { DeckAccessResult } from "../../domain/deck-access.js";
import { getOpponentPlayerId, type PlayerId, type Players } from "../../domain/state.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export interface OrderedDeckTopGraveResult extends OperationResult<Players> {
  readonly deckAccess: DeckAccessResult;
}

export function deckSurplus(players: Players, playerId: PlayerId): number {
  return Math.max(0, players[playerId].deck.length - players[getOpponentPlayerId(playerId)].deck.length);
}

export function sendDeckTopCardsToGrave(
  players: Players,
  playerId: PlayerId,
  count: number,
  cause: EventCause,
  redirectDeck = false,
): OrderedDeckTopGraveResult {
  return moveDeckTopToGrave(players, playerId, Math.min(count, players[playerId].deck.length), cause, "effect_resolution", redirectDeck);
}

export function payDeckTopSendToGraveCost(
  players: Players,
  playerId: PlayerId,
  count: number,
  cause: EventCause,
): OrderedDeckTopGraveResult {
  if (players[playerId].deck.length < count) {
    throw new GameRuleError("EFFECT_CANNOT_BE_APPLIED", "Insufficient cards for deck top send cost");
  }
  return moveDeckTopToGrave(players, playerId, count, cause, "effect_cost");
}

function moveDeckTopToGrave(
  players: Players,
  playerId: PlayerId,
  actualCount: number,
  cause: EventCause,
  movementCause: "effect_cost" | "effect_resolution",
  redirectDeck = false,
): OrderedDeckTopGraveResult {
  let value = players;
  const movements = [] as ReturnType<typeof moveCardObject>["movement"][];
  for (let index = 0; index < actualCount; index += 1) {
    const card = value[playerId].deck[0];
    if (card === undefined) throw new Error("Deck-top movement count invariant violated");
    const movement = moveCardObject(value, {
      objectId: cardObjectIdOf(card), playerId, zone: "deck", zoneIndex: 0,
    }, redirectDeck ? {
      playerId: card.ownerId, zone: "banished", presentation: "face_up",
      zoneIndex: value[card.ownerId].banishedCards.length, banishReason: "effect_resolution",
    } : {
      playerId: card.ownerId, zone: "graveyard",
      zoneIndex: value[card.ownerId].graveyard.length,
    });
    value = movement.players;
    movements.push(movement.movement);
  }
  return {
    ...createOperationResult(value, movements.length === 0 ? [] : [createEventGroup(
      movements.map((movement) => cardMovedEvent({
        movement, cause, method: "move", movementCause,
      })),
    )]),
    deckAccess: { accesses: actualCount === 0 ? [] : [{ playerId, mode: "ordered" }] },
  };
}
