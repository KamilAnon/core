import type { PlayerId } from "./state.js";

export type DeckAccessMode = "ordered" | "randomized";

export interface DeckAccess {
  readonly mode: DeckAccessMode;
  readonly playerId: PlayerId;
}

export interface DeckAccessResult {
  readonly accesses: readonly DeckAccess[];
}

export const NO_DECK_ACCESS: DeckAccessResult = Object.freeze({ accesses: Object.freeze([]) });

export function deckAccess(
  mode: DeckAccessMode,
  playerIds: Iterable<PlayerId>,
): DeckAccessResult {
  return {
    accesses: [...new Set(playerIds)].sort((left, right) => left - right)
      .map((playerId) => ({ mode, playerId })),
  };
}

export function mergeDeckAccessResults(
  results: Iterable<DeckAccessResult>,
): DeckAccessResult {
  const modesByPlayer = new Map<PlayerId, DeckAccessMode>();
  for (const { accesses } of results) {
    for (const access of accesses) {
      if (access.mode === "randomized" || !modesByPlayer.has(access.playerId)) {
        modesByPlayer.set(access.playerId, access.mode);
      }
    }
  }
  return {
    accesses: [...modesByPlayer].sort(([left], [right]) => left - right)
      .map(([playerId, mode]) => ({ playerId, mode })),
  };
}
