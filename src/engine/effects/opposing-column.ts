import { fieldColumn } from "../../domain/column-negation.js";
import type { CardInState } from "../../domain/card-filter.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { GameState } from "../../domain/state.js";

// Compare the two players' mirrored fields in player 0's coordinates.
function column({ zone, zoneIndex, playerId }: CardInState): number | undefined {
  if (zone !== "monster_zone" && zone !== "spell_trap_zone") return undefined;
  if (zoneIndex >= 5) return zoneIndex === 5 ? 1 : 3;
  return fieldColumn(playerId, zoneIndex);
}

export function opposingColumn(state: GameState, anchors: readonly CardInState[]): CardInState[] {
  const result: CardInState[] = [];
  for (const playerId of [0, 1] as const) {
    const columns = new Set(anchors.filter(a => a.playerId !== playerId).map(column));
    if (!columns.size) continue;
    const player = state.players[playerId];
    for (const zone of ["monster_zone", "spell_trap_zone"] as const) {
      const slots = zone === "monster_zone" ? monsterSlots(player) : player.spellTrapZone;
      slots.forEach((card, zoneIndex) => {
        if (!card) return;
        const candidate = { playerId, zone, zoneIndex, card };
        if (columns.has(column(candidate))) result.push(candidate);
      });
    }
  }
  return result;
}
