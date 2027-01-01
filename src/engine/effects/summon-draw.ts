import { getOpponentPlayerId, type GameState, type PlayingGameState } from "../../domain/state.js";
import type { EventGroupDraft, TimingPointDraft } from "../../domain/timeline.js";
import { drawCards } from "../draw.js";
import { finishGame } from "../rules/shared.js";

// Read the influences already active before this link. A simultaneous group can
// contain several successes for a player but gives each applicable effect one draw.
export function applySummonDraws(before: PlayingGameState, state: PlayingGameState,
  groups: readonly EventGroupDraft[]): { value: GameState; eventGroups: EventGroupDraft[] } {
  const eventGroups: EventGroupDraft[] = [];
  for (const group of groups) {
    for (const playerId of [0, 1] as const) {
      if (!group.events.some(e => e.type === "monster_special_summoned" && e.playerId !== playerId)) continue;
      for (const { operation, provenance } of before.players[playerId].currentInfluences) {
        if (operation.type !== "draw_on_opponent_special_summon" || provenance.type !== "effect_resolution") continue;
        const cause = { source: "effect_resolution" as const, activationEvent: provenance.activation.activationEvent,
          activatingPlayerId: provenance.activatingPlayerId, sourceCard: provenance.sourceCard };
        if (state.players[playerId].deck.length < operation.count) {
          const finished = finishGame(state, state.players, { outcome: "win", reason: "deck_out",
            loserId: playerId, winnerId: getOpponentPlayerId(playerId) }, cause);
          return { value: finished.value, eventGroups: [...eventGroups, ...finished.eventGroups] };
        }
        const drawn = drawCards(state.players, playerId, operation.count, cause, "effect_resolution");
        state = { ...state, players: drawn.value };
        eventGroups.push(...drawn.eventGroups);
      }
    }
  }
  return { value: state, eventGroups };
}

export function drawAfterProcedure(result: { value: PlayingGameState; timingPoints: readonly TimingPointDraft[] }) {
  const last = result.timingPoints.at(-1)!;
  const drawn = applySummonDraws(result.value, result.value, last.eventGroups);
  if (!drawn.eventGroups.length) return result;
  // The procedure already counted this action. A failed mandatory draw ends it.
  const value = drawn.value.status === "finished"
    ? { ...drawn.value, completedActionCount: result.value.completedActionCount } : drawn.value;
  return { value, timingPoints: [...result.timingPoints.slice(0, -1),
    { ...last, eventGroups: [...last.eventGroups, ...drawn.eventGroups] }] };
}
