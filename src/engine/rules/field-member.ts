import { monsterSlots } from "../../domain/monster-zones.js";
import type { PlayerState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";

export function hasDifferentNameMember(context: RuleContext, player: PlayerState, definitionId: number, fieldId: string) {
  return monsterSlots(player).some(member => member && member.position !== "face_down_defense" &&
    member.definitionId !== definitionId &&
    context.cardsById.get(member.definitionId)?.cardFields?.includes(fieldId));
}
