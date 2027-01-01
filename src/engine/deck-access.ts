import type { DeckAccessResult } from "../domain/deck-access.js";
import type { PlayingGameState } from "../domain/state.js";
import type { EventCause, EventGroupDraft, OperationResult } from "../domain/timeline.js";
import { shuffleDeck } from "./deck-shuffle.js";
import { createOperationResult } from "./timeline.js";

export class DeckAccessAccumulator {
  readonly #dirtyPlayerIds = new Set<0 | 1>();

  record(result: DeckAccessResult | undefined): void {
    for (const access of result?.accesses ?? []) {
      if (access.mode === "randomized") this.#dirtyPlayerIds.add(access.playerId);
    }
  }

  get hasPendingShuffle(): boolean {
    return this.#dirtyPlayerIds.size > 0;
  }

  flush(
    state: PlayingGameState,
    cause: EventCause,
  ): OperationResult<PlayingGameState> {
    let value = state;
    const eventGroups: EventGroupDraft[] = [];
    for (const playerId of [...this.#dirtyPlayerIds].sort((left, right) => left - right)) {
      const result = shuffleDeck(value, playerId, cause);
      value = result.value;
      eventGroups.push(...result.eventGroups);
    }
    this.#dirtyPlayerIds.clear();
    return createOperationResult(value, eventGroups);
  }
}
