import type { EffectResolutionResult } from "../../domain/effect-resolution-result.js";
import { nextRandomInteger } from "../../domain/random-state.js";
import { getOpponentPlayerId, type CardInstanceId, type PlayerId, type Players, type PlayingGameState } from "../../domain/state.js";
import { cardObjectIdOf } from "../../domain/card-object.js";
import type { EventCause, OperationResult } from "../../domain/timeline.js";
import { GameRuleError } from "../errors.js";
import { cardMovedEvent, moveCardObject } from "../card-movement.js";
import { createEventGroup, createOperationResult } from "../timeline.js";

export function discardCardFromHand(
  players: Players,
  playerId: PlayerId,
  cardInstanceId: CardInstanceId,
  cause: EventCause,
  banish = false,
): OperationResult<Players> {
  const index = players[playerId].hand.findIndex(card => card.instanceId === cardInstanceId);
  return discardAt(players, playerId, index, cause, "effect_cost", banish);
}

function moveDiscard(players: Players, playerId: PlayerId, handIndex: number, banish = false) {
  const player = players[playerId];
  const card = handIndex < 0 ? undefined : player.hand[handIndex];
  if (card === undefined) {
    throw new GameRuleError("CARD_NOT_IN_HAND", `Discard cost source is not in player ${playerId}'s hand`);
  }
  return moveCardObject(
    players,
    { objectId: cardObjectIdOf(card), playerId, zone: "hand", zoneIndex: handIndex },
    banish ? { playerId: card.ownerId, zone: "banished", zoneIndex: players[card.ownerId].banishedCards.length,
      presentation: "face_up", banishReason: "effect_cost" } :
    { playerId: card.ownerId, zone: "graveyard", zoneIndex: players[card.ownerId].graveyard.length },
  );
}

export function discardAllHands(players: Players, cause: EventCause) {
  const discardCounts = { 0: 0, 1: 0 };
  const events = [];
  for (const id of [0, 1] as const) {
    while (players[id].hand.length) {
      const result = moveDiscard(players, id, 0);
      players = result.players;
      events.push(cardMovedEvent({ movement: result.movement, cause, method: "discard", movementCause: "effect_resolution" }));
      discardCounts[id]++;
    }
  }
  return { players, discardCounts, events };
}

/** Project the sampled movement without consuming randomness or publishing events. */
export function previewHandDiscard(state: PlayingGameState, playerId: PlayerId, sample = sampleHandDiscard(state, playerId)): Players {
  return sample ? moveDiscard(state.players, playerId, sample.value).players : state.players;
}

function discardAt(
  players: Players,
  playerId: PlayerId,
  handIndex: number,
  cause: EventCause,
  movementCause: "effect_cost" | "effect_resolution",
  banish = false,
): OperationResult<Players> {
  const result = moveDiscard(players, playerId, handIndex, banish);
  const moved = cardMovedEvent({ movement: result.movement, cause, method: "discard", movementCause });
  return createOperationResult(result.players, [createEventGroup([
    movementCause === "effect_cost" ? moved : { ...moved, randomlySelectedBy: getOpponentPlayerId(playerId) },
  ])]);
}

/** Pending choices can inspect this deterministic sample without committing it. */
export function sampleHandDiscard(state: PlayingGameState, playerId: PlayerId) {
  const hand = state.players[playerId].hand;
  if (hand.length === 0) return undefined;
  const sample = nextRandomInteger(state.randomState, hand.length);
  return { ...sample, discardedCardId: hand[sample.value]!.definitionId };
}

export function discardRandomHandCard(
  state: PlayingGameState,
  actor: PlayerId,
  cause: EventCause,
  relativePlayer: "self" | "opponent" = "self",
): OperationResult<PlayingGameState> & { readonly result: EffectResolutionResult } {
  if (!("source" in cause) || cause.source !== "effect_resolution" || cause.activatingPlayerId !== actor) {
    throw new Error("Random discard requires the resolving player's activation");
  }
  const playerId = relativePlayer === "opponent" ? getOpponentPlayerId(actor) : actor;
  const sample = sampleHandDiscard(state, playerId);
  if (sample === undefined) {
    return {
      ...createOperationResult(state, [createEventGroup([{
        type: "effect_not_applied", actionType: "random_hand_discard", reason: "no_eligible_cards", cause,
      }])]),
      result: { succeeded: false },
    };
  }
  const discarded = discardAt(state.players, playerId, sample.value, cause, "effect_resolution");
  return {
    ...createOperationResult({ ...state, players: discarded.value, randomState: sample.randomState }, discarded.eventGroups),
    result: { succeeded: true, discardedCardId: sample.discardedCardId },
  };
}
