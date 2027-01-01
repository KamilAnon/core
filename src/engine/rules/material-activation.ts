import { resolutionActionsOf, type SpellEffect } from "../../domain/card.js";
import { isSameCardObject } from "../../domain/card-object.js";
import type { CardInstance, PlayerId, PlayingGameState } from "../../domain/state.js";
import type { RuleContext } from "./context.js";
import { hasFieldProtection } from "./continuous-influence.js";
import { blocksDeclaredSource, blocksOtherSpellTrap } from "../effects/spell-trap-immunity.js";
import type { FusionBlocker } from "../materials/fusion.js";
import { fusionTargets } from "../effects/hand-fusion.js";
import { hasRitualSolution } from "../effects/ritual-summon.js";

// Activation requires a current solution, never a particular selection or a hidden future draw.
// Later procedures and conditional summons are re-evaluated when their steps are reached.
export function materialRequirementsMet(context: RuleContext, state: PlayingGameState,
  playerId: PlayerId, effect: Pick<SpellEffect, "resolution" | "activation">, source: CardInstance) {
  const materials = resolutionActionsOf(effect).filter(action =>
    action.actionType === "fusion_summon_with_materials" || action.actionType === "ritual_summon");
  // Target bindings are only known at resolution. Use the declared targeting mode until then.
  const blocked: FusionBlocker = (monster, controller) =>
    !!monster.otherEffectImmunity && !isSameCardObject(monster, source) ||
    blocksOtherSpellTrap(context, monster.spellTrapImmunity, source) ||
    !!blocksDeclaredSource({
      cardsById: context.cardsById,
      fieldSpellTrapImmunity: card => hasFieldProtection(context, state, card, "spell_trap_effects"),
      opponentMonsterTargeting: () => controller === playerId ? undefined : effect.activation.length ? "targeted" : "untargeted",
    }, monster, source);
  return materials.every(action => action.requires) || materials.some(action => !action.requires &&
    (action.actionType === "ritual_summon" ? hasRitualSolution(context, state, playerId, action) :
      !fusionTargets(context, state, playerId, action, blocked).next().done));
}
