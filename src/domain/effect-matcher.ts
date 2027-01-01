import { z } from "zod";
import { cardFieldIdSchema } from "./card-field.js";

const zoneSchema = z.enum([
  "deck", "extra_deck", "monster_zone", "spell_trap_zone", "field_zone",
  "hand", "graveyard", "banished",
]);

export const effectMatcherPredicateSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("activating_player"), relativePlayer: z.enum(["self", "opponent"]) }),
  z.strictObject({ type: z.literal("source_card_field"), fieldId: cardFieldIdSchema }),
  z.strictObject({ type: z.literal("activation_location"), zone: zoneSchema }),
  z.strictObject({ type: z.literal("effect_type"), effectType: z.enum(["monster", "spell", "trap"]) }),
  z.strictObject({ type: z.literal("activation_kind"), activationKind: z.enum(["card_activation", "effect_activation"]) }),
  z.strictObject({ type: z.literal("equip_spell_activation") }),
  z.strictObject({ type: z.literal("continuous_spell_activation") }),
  z.strictObject({ type: z.literal("continuous_trap_activation") }),
  z.strictObject({ type: z.literal("counter_trap_activation") }),
  z.strictObject({ type: z.literal("targets_responder") }),
  z.strictObject({ type: z.literal("fixed_damage_to_responder") }),
  z.strictObject({ type: z.literal("definite_field_destruction"), minResponderCards: z.number().int().positive().optional() }),
  z.strictObject({
    type: z.literal("resolution_action"),
    actionTypes: z.array(z.enum(["draw", "add_to_hand", "special_summon", "send_to_grave", "banish", "return_to_owner_hand", "return_to_owner_deck", "destroy"])).min(1).readonly(),
    source: z.strictObject({ zone: zoneSchema }).optional(),
    destination: z.strictObject({ zone: zoneSchema }).optional(),
  }),
]);
export const effectMatcherSchema = z.strictObject({
  allOf: z.array(effectMatcherPredicateSchema).min(1).readonly(),
}).refine(({ allOf }) => {
  const subtype = allOf.find(p => p.type === "equip_spell_activation" || p.type === "continuous_spell_activation" ||
    p.type === "continuous_trap_activation" || p.type === "counter_trap_activation");
  if (!subtype) return true;
  const expected = subtype.type === "equip_spell_activation" || subtype.type === "continuous_spell_activation" ? "spell" : "trap";
  return allOf.some(p => p.type === "effect_type") && allOf.some(p => p.type === "activation_kind") &&
    allOf.every(p => {
      switch (p.type) {
        case "effect_type": return p.effectType === expected;
        case "activation_kind": return p.activationKind === "card_activation";
        case "equip_spell_activation": case "continuous_spell_activation":
        case "continuous_trap_activation": case "counter_trap_activation": return p.type === subtype.type;
        default: return true;
      }
    });
}, "A single subtype requires matching effect_type and card_activation in the same matcher");
export const effectMatchersSchema = z.array(effectMatcherSchema).min(1).readonly();
export type EffectMatcher = z.infer<typeof effectMatcherSchema>;
export type EffectMatcherPredicate = z.infer<typeof effectMatcherPredicateSchema>;
