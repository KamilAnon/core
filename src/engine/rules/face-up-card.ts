import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayerState } from "../../domain/state.js";

export function controlsFaceUpCard(player: PlayerState, cardId: number): boolean {
  const { spellTrapZone, fieldZone } = player;
  return monsterSlots(player).some(card => card?.definitionId === cardId && card.position !== "face_down_defense") ||
    spellTrapZone.some(card => card?.definitionId === cardId && card.presentation === "face_up") ||
    (fieldZone?.definitionId === cardId && fieldZone.presentation === "face_up");
}
