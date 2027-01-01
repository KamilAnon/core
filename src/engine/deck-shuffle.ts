import { GameRuleError } from "./errors.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../domain/state.js";
import { createHash } from "node:crypto";
import {
  nextRandomInteger,
  type RandomState,
} from "../domain/random-state.js";
import type { DomainEventDraft, EventCause, OperationResult } from "../domain/timeline.js";
import { getGameOptions } from "../domain/game-options.js";
import { createEventGroup, createOperationResult } from "./timeline.js";

export const SHUFFLE_RANDOM_PROTOCOL_VERSION = "shuffle-permutation-v1" as const;

export interface ShufflePermutationResult {
  readonly permutation: readonly number[];
  readonly randomState: RandomState;
}

export type RecordedShuffleOutcome = Extract<DomainEventDraft, { type: "deck_shuffled" }>;

export function generateShufflePermutation(
  deckSize: number,
  randomState: RandomState,
): ShufflePermutationResult {
  if (!Number.isInteger(deckSize) || deckSize < 0) {
    throw new RangeError("Deck size must be a non-negative integer");
  }
  const permutation = Array.from({ length: deckSize }, (_, index) => index);
  let nextState = randomState;
  for (let index = deckSize - 1; index > 0; index -= 1) {
    const step = nextRandomInteger(nextState, index + 1);
    nextState = step.randomState;
    const swapIndex = step.value;
    [permutation[index], permutation[swapIndex]] = [
      permutation[swapIndex]!,
      permutation[index]!,
    ];
  }
  return { permutation, randomState: nextState };
}

export function applyShufflePermutation<T>(
  deck: readonly T[],
  permutation: readonly number[],
): readonly T[] {
  if (permutation.length !== deck.length ||
      new Set(permutation).size !== deck.length ||
      permutation.some((index) => !Number.isInteger(index) || index < 0 || index >= deck.length)) {
    throw new RangeError("Shuffle permutation must cover the current deck exactly once");
  }
  return permutation.map((sourceIndex) => deck[sourceIndex]!);
}

export function fingerprintDeck(deck: readonly CardInstance[]): string {
  const hash = createHash("sha256");
  for (const card of deck) {
    hash.update(`${card.instanceId.length}:${card.instanceId}:${card.zoneVersion};`);
  }
  return hash.digest("hex");
}

export function shuffleDeck(
  state: PlayingGameState,
  playerId: PlayerId,
  cause: EventCause,
): OperationResult<PlayingGameState> {
  const deck = state.players[playerId].deck;
  const generated = getGameOptions(state.gameOptions).shuffleMode === "identity"
    ? {
        permutation: Array.from({ length: deck.length }, (_, index) => index),
        randomState: state.randomState,
      }
    : generateShufflePermutation(deck.length, state.randomState);
  const shuffledDeck: readonly CardInstance[] = applyShufflePermutation(
    deck,
    generated.permutation,
  );
  const value: PlayingGameState = {
    ...state,
    randomState: generated.randomState,
    players: {
      ...state.players,
      [playerId]: { ...state.players[playerId], deck: shuffledDeck },
    },
  };
  return createOperationResult(value, [createEventGroup([{
    type: "deck_shuffled",
    cause,
    playerId,
    randomProtocolVersion: SHUFFLE_RANDOM_PROTOCOL_VERSION,
    deckSize: deck.length,
    preDeckFingerprint: fingerprintDeck(deck),
    permutation: generated.permutation,
  }])]);
}

/** Applies a private authority recording as the historical random decision without using PRNG. */
export function applyRecordedDeckShuffle(
  state: PlayingGameState,
  outcome: RecordedShuffleOutcome,
): OperationResult<PlayingGameState> {
  const deck = state.players[outcome.playerId].deck;
  if (outcome.randomProtocolVersion !== SHUFFLE_RANDOM_PROTOCOL_VERSION ||
      outcome.deckSize !== deck.length || outcome.preDeckFingerprint !== fingerprintDeck(deck)) {
    throw new RangeError("Recorded shuffle outcome is incompatible with the current deck");
  }
  const shuffledDeck = applyShufflePermutation(deck, outcome.permutation);
  return createOperationResult({
    ...state,
    players: {
      ...state.players,
      [outcome.playerId]: {
        ...state.players[outcome.playerId],
        deck: shuffledDeck,
      },
    },
  }, [createEventGroup([outcome])]);
}

/** Keep selected slots stable for the subsequent movement. The others retain
 * their zone versions and close up in the chosen order as those cards leave. */
export function orderInspectedCards(state: PlayingGameState, playerId: PlayerId, count: number,
  selected: readonly string[], order: readonly string[] | undefined): PlayingGameState {
  const player = state.players[playerId];
  const top = player.deck.slice(0, count);
  const remaining = new Map(top.filter(c => !selected.includes(c.instanceId)).map(c => [c.instanceId, c]));
  if (!order || order.length !== remaining.size || new Set(order).size !== order.length ||
      order.some(id => !remaining.has(id)))
    throw new GameRuleError("INVALID_EFFECT_SELECTION", "Order every unselected inspected card exactly once");
  let index = 0;
  const ordered = top.map(c => remaining.has(c.instanceId) ? remaining.get(order[index++]!)! : c);
  return { ...state, players: { ...state.players,
    [playerId]: { ...player, deck: [...ordered, ...player.deck.slice(count)] } } };
}
