import type { CardInstance, MonsterInstance } from "../../domain/state.js";
import { declaresSelfTrapImmunity } from "../../domain/monster-properties.js";
import { monsterDeclarations } from "../rules/monster-acquisition.js";
import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { EventCause } from "../../domain/timeline.js";
import type { RuleContext } from "../rules/context.js";

export function blocksOtherSpellTrap(context: Pick<RuleContext, "cardsById">,
  grantedBy: CardObjectId | undefined, source: CardObjectId & { definitionId: number }) {
  if (!grantedBy || isSameCardObject(grantedBy, source)) return false;
  const type = context.cardsById.get(source.definitionId)?.cardType;
  return type === "spell" || type === "trap";
}

export function blocksOtherEffect(card: CardObjectId & { otherEffectImmunity?: true | undefined }, cause: EventCause) {
  return card.otherEffectImmunity && "source" in cause && cause.source === "effect_resolution" &&
    !isSameCardObject(card, cause.sourceCard);
}

type Host = CardInstance & Partial<MonsterInstance>;

type ImmunityContext = Pick<RuleContext, "cardsById" | "fieldSpellTrapImmunity" | "opponentMonsterTargeting">;

export function blocksDeclaredImmunity(context: ImmunityContext | undefined, card: Host, cause: EventCause) {
  return !!context && "source" in cause && cause.source === "effect_resolution" &&
    blocksDeclaredSource(context, card, cause.sourceCard);
}

export function blocksDeclaredSource(context: ImmunityContext, card: Host, source: CardInstance) {
  if (!card.position || card.position === "face_down_defense") return false;
  const origin = context.cardsById.get(source.definitionId);
  const trap = origin?.cardType === "trap";
  if ((trap || origin?.cardType === "spell") && context.fieldSpellTrapImmunity?.(card)) return true;
  if (card.targetNegation) return false;
  const targeting = context.opponentMonsterTargeting?.(card);
  if (!trap && !targeting) return false;
  const declarations = monsterDeclarations(context.cardsById, card);
  if (trap && declarations.some(def => declaresSelfTrapImmunity(def, origin))) return true;
  return !!targeting && declarations.some(definition => definition?.effects?.some(effect =>
    "influence" in effect && (effect.influence.type === "self_opponent_activated_effect_immunity" ||
      (targeting === "untargeted" && card.properlySummonedBy === "link_summon" &&
        effect.influence.type === "link_summoned_opponent_non_target_immunity"))));
}

export function blocksSpellTrapResolution(context: ImmunityContext | undefined, card: Host, cause: EventCause) {
  return blocksDeclaredImmunity(context, card, cause) ||
    context && "source" in cause && cause.source === "effect_resolution" &&
    blocksOtherSpellTrap(context, card.spellTrapImmunity, cause.sourceCard);
}

export function blocksResolution(context: ImmunityContext | undefined, card: Host, cause: EventCause) {
  return blocksOtherEffect(card, cause) || blocksSpellTrapResolution(context, card, cause);
}
