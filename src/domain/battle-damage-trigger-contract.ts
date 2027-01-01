import { effectIdSchema } from "./effect-id.js";
import { z } from "zod";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { cardFieldIdSchema } from "./card-field.js";

export const selfBattleDamageTimingConditionSchema = z.strictObject({
  type: z.literal("self_battle_damage_timing"),
  timing: z.enum(["start", "before_calculation"]),
  role: z.enum(["either", "attacker", "defender"]),
  opponentAttribute: z.strictObject({ attribute: monsterAttributeSchema, negated: z.boolean() }).optional(),
  opponentMatchesEquippedAttributeOfEffect: effectIdSchema.optional(),
  opponentPosition: z.enum(["attack", "face_up_defense", "face_down_defense", "defense"]).optional(),
}).refine(c => c.opponentPosition !== "face_down_defense" || (c.timing === "start" && c.role === "attacker"), {
  path: ["opponentPosition"], message: "face_down_defense requires the attacker at damage step start"
});

export const controllerBattleDamageTimingConditionSchema = z.strictObject({
  type: z.literal("controller_battle_damage_timing"),
  timing: z.literal("calculation"),
  cardFieldId: cardFieldIdSchema,
});

export const triggeringBattleOpponentSourceSchema = z.strictObject({ type: z.literal("triggering_battle_opponent") });
export function isBattleDamageTimingEffect(effect: {
  readonly activationType?: string | undefined;
  readonly activationLocation?: string | undefined;
  readonly spellSpeed?: number | undefined;
  readonly triggerCondition?: { readonly type: string } | undefined;
}): boolean {
  return effect.activationType === "trigger" && effect.spellSpeed === 1 &&
    (effect.activationLocation === "monster_zone" && effect.triggerCondition?.type === "self_battle_damage_timing" ||
      effect.activationLocation === "graveyard" && effect.triggerCondition?.type === "controller_battle_damage_timing");
}

export const selfBattledDamageStepEndConditionSchema = z.strictObject({
  type: z.literal("self_battled_damage_step_end"),
  attackerOnly: z.literal(true).optional(),
  destroyedOpponent: z.union([z.literal(true), z.literal("to_graveyard")]).optional(),
});

export const controllerBattleDestructionConditionSchema = z.strictObject({
  type: z.literal("controller_monster_destroyed_opponent_by_battle"),
  fieldId: cardFieldIdSchema,
});

export const equippedBattleDestructionConditionSchema = z.strictObject({
  type: z.literal("equipped_monster_destroyed_opponent_to_graveyard"),
});

export function isBattleEndTriggerEffect(effect: {
  readonly activationType?: string | undefined;
  readonly triggerCondition?: { readonly type: string } | undefined;
}): boolean {
  return effect.activationType === "trigger" && (effect.triggerCondition?.type === "self_battled_damage_step_end" ||
    effect.triggerCondition?.type === "controller_monster_destroyed_opponent_by_battle" ||
    effect.triggerCondition?.type === "equipped_monster_destroyed_opponent_to_graveyard");
}
