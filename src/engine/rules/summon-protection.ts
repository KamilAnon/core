import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import { monsterSlots } from "../../domain/monster-zones.js";
import type { MonsterInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import { blocksDeclaredSource, blocksOtherSpellTrap } from "../effects/spell-trap-immunity.js";
import type { RuleContext } from "./context.js";
import { hasFieldProtection } from "./continuous-influence.js";

/** Effect targeting restricts the opponent. Attack targeting affects the attacker. */
export function protectedBySummon(context: Pick<RuleContext, "cardsById">, state: PlayingGameState,
  defender: PlayerId, target: CardObjectId, attacker?: MonsterInstance) {
  return monsterSlots(state.players[defender]).some(host => {
    if (!host) return false;
    const guard = host.summonProtection;
    if (!guard || host.position === "face_down_defense" || guard.playerId !== defender ||
        !isSameCardObject(guard.target, target)) return false;
    if (!attacker) return true;
    return !(attacker.otherEffectImmunity && !isSameCardObject(guard.source, attacker)) &&
      !blocksOtherSpellTrap(context, attacker.spellTrapImmunity, guard.source) &&
      !blocksDeclaredSource({ ...context, fieldSpellTrapImmunity: card =>
        hasFieldProtection(context, state, card, "spell_trap_effects") }, attacker, guard.source);
  });
}
