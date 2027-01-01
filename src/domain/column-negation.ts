import { isSameCardObject, type CardObjectId } from "./card-object.js";
import type { PlayerId, PlayerState } from "./state.js";

type Board = Readonly<Record<PlayerId, Pick<PlayerState, "columnNegationsThisTurn">>>;

export function fieldColumn(playerId: PlayerId, zoneIndex: number) {
  return playerId === 0 ? zoneIndex : 4 - zoneIndex;
}

// The activation slot survives cleanup. Later occupants are different objects.
export function columnNegation(players: Board, playerId: PlayerId, zoneIndex: number, card: CardObjectId) {
  if (zoneIndex >= 5) return;
  for (const id of [0, 1] as const) {
    const entry = players[id].columnNegationsThisTurn?.find(({ source, sourceObjectId }) =>
      fieldColumn(source.playerId, source.zoneIndex) === fieldColumn(playerId, zoneIndex) &&
      !isSameCardObject(sourceObjectId, card));
    if (entry) return entry.source;
  }
}
