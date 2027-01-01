import { monsterSlots } from "../../domain/monster-zones.js";
import type { CardInstance, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";

export function conflictsWithFaceUpName(
  context: RuleContext, state: PlayingGameState, card: CardInstance, receivingPlayerId: 0 | 1,
) {
  const definition = context.cardsById.get(card.definitionId);
  if (definition?.cardType !== "monster" || !definition.uniqueFaceUpName) return false;
  const same = (other: CardInstance) => other.instanceId !== card.instanceId &&
    other.definitionId === card.definitionId;
  const fields = definition.uniqueFaceUpName === "controller"
    ? [state.players[receivingPlayerId]] : Object.values(state.players);
  return fields.some(player =>
    monsterSlots(player).some(c => c && c.position !== "face_down_defense" && same(c)) ||
    player.spellTrapZone.some(c => c?.presentation === "face_up" && same(c)) ||
    player.fieldZone?.presentation === "face_up" && same(player.fieldZone));
}
