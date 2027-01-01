import { monsterTraitSchema } from "./monster-properties.js";
import { contextualCardFilterSchema } from "./card-filter.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardFieldIdSchema } from "./card-field.js";
import { counterAmountSchema, counterTypeSchema, requiresCounterQualification } from "./card-counters.js";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { monsterRaceSchema } from "./monster-race.js";
import { z } from "zod";
import { chainReferenceSchema } from "./chain.js";
import { cardActivationReferenceDraftSchema, activationUsageCardSchema } from "./card-activation-usage.js";
import { playerIdSchema } from "./input.js";

/** Shared operation catalogue with strict lifecycle subsets. */
const tributeOptionSchema = z.strictObject({
  type: z.literal("provide_normal_summon_tribute_option"), summonForm: z.literal("summon"),
  monsterLevel: z.number().int().min(1).max(12), requiredTributes: z.union([z.literal(0), z.literal(1), z.literal(2)]),
});
export const sourceBoundInfluenceOperationSchema = z.discriminatedUnion("type", [
  tributeOptionSchema,
  z.strictObject({ type: z.literal("protect_field_monsters"),
    race: monsterRaceSchema.optional(), maximumLevel: z.number().int().positive().optional(),
    excludeName: cardDefinitionIdSchema.optional(),
    against: z.array(z.enum(["battle_destruction", "spell_trap_effects"])).min(1).readonly(),
  }),
  z.strictObject({ type: z.literal("prohibit_self_control_change") }),
  z.strictObject({ type: z.literal("self_trap_immunity"),
    trapType: z.enum(["normal", "continuous", "counter"]).optional(),
    anyField: z.array(cardFieldIdSchema).min(1).readonly().optional(),
  }),
  z.strictObject({ type: z.literal("self_opponent_activated_effect_immunity") }),
  z.strictObject({ type: z.literal("link_summoned_opponent_non_target_immunity") }),
  z.strictObject({ type: z.literal("negate_grave_identity_after_battle"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("set_face_up_monster_race"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("set_face_up_monster_attribute"), attribute: monsterAttributeSchema }),
  z.strictObject({ type: z.literal("provide_additional_normal_summon") }),
  z.strictObject({ type: z.literal("destroy_self_after_targeted_link") }),
  z.strictObject({ type: z.literal("change_self_attribute"), mode: z.enum(["replace", "add"]), attribute: monsterAttributeSchema }),
  z.strictObject({ type: z.literal("treat_self_as_normal_on_field_and_in_graveyard") }),
  z.strictObject({ type: z.literal("treat_field_gemini_as_gemini_summoned") }),
  z.strictObject({ type: z.literal("protect_normal_summon"), printedTrait: monsterTraitSchema,
    afterGeminiSummon: z.literal(true).optional() }),
  z.strictObject({ type: z.literal("change_self_name_in_graveyard"), cardId: cardDefinitionIdSchema }),
  z.strictObject({ type: z.literal("change_self_name"), afterGeminiSummon: z.literal(true).optional(), cardId: cardDefinitionIdSchema }),
  z.strictObject({ type: z.literal("prohibit_self_synchro_material") }),
  z.strictObject({ type: z.literal("prohibit_self_tribute"), except: z.literal("normal_summon").optional() }),
  z.strictObject({ type: z.literal("prohibit_declared_name_entry") }),
  z.strictObject({ type: z.literal("negate_continuous_spell_influences") }),
  z.strictObject({ type: z.literal("negate_other_field_trap_effects") }),
  z.strictObject({ type: z.literal("prohibit_field_return_to_deck") }),
  z.strictObject({ type: z.literal("prohibit_both_special_summons") }),
  z.strictObject({ type: z.literal("prohibit_normal_summon_of_existing_race") }),
  z.strictObject({ type: z.literal("limit_special_summon_outside_attribute"),
    attribute: monsterAttributeSchema, whileFaceUpCardId: cardDefinitionIdSchema }),
  z.strictObject({ type: z.literal("limit_face_up_monsters"), mode: z.enum(["one_per_race", "single_attribute", "single_race"]) }),
  z.strictObject({ type: z.literal("limit_opponent_normal_summon_by_monster_count") }),
  z.strictObject({ type: z.literal("require_spell_set_until_next_own_turn") }),
  z.strictObject({ type: z.literal("prohibit_opponent_graveyard_banishment") }),
  z.strictObject({ type: z.literal("prohibit_graveyard_banishment") }),
  z.strictObject({ type: z.literal("prohibit_field_temporary_banishment") }),
  z.strictObject({ type: z.literal("restrict_graveyard_to_hand") }),
  z.strictObject({ type: z.literal("exclude_graveyard_from_namesake_summons") }),
  z.strictObject({ type: z.literal("negate_banished_monster_mandatory_graveyard_recovery") }),
  z.strictObject({ type: z.literal("negate_trap_link_destruction") }),
  z.strictObject({ type: z.literal("detach_material_instead_of_effect_destruction"),
    scope: z.literal("controlled_monster").optional() }),
  z.strictObject({ type: z.literal("destroy_equipped_monster_instead") }),
  z.strictObject({ type: z.literal("destroy_other_instead"), fieldId: cardFieldIdSchema }),
  z.strictObject({ type: z.literal("negate_deck_summoned_monster_effects") }),
  z.strictObject({ type: z.literal("prohibit_deck_summoned_attacks") }),
  z.strictObject({ type: z.literal("negate_field_activated_monster_effects"),
    activatingPlayer: z.enum(["self", "opponent"]).optional(), counterType: counterTypeSchema.optional() }),
  z.strictObject({ type: z.literal("negate_field_activated_pendulum_effects") }),
  z.strictObject({ type: z.literal("negate_field_activated_spell_effects") }),
  z.strictObject({ type: z.literal("negate_opponent_field_spell_and_send_self_to_grave") }),
  z.strictObject({ type: z.literal("negate_field_monster_influences") }),
  z.strictObject({ type: z.literal("negate_monster_effects_with_counter"),
    counterType: counterTypeSchema, excludeSameName: z.boolean().optional() }),
  z.strictObject({ type: z.literal("place_counters_on_summon"), fieldId: cardFieldIdSchema,
    counterType: counterTypeSchema, amount: counterAmountSchema }),
  z.strictObject({ type: z.literal("place_counter_on_other_flip_summon"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("place_counter_on_other_battle_flip"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("place_counter_on_own_monster_turned_face_down"), counterType: counterTypeSchema }),
  z.strictObject({
    type: z.enum(["protect_self_from_opponent_with_counter", "protect_self_with_counter"]),
    counterType: counterTypeSchema, minimum: counterAmountSchema,
    against: z.array(z.enum(["targeting", "effect_destruction"])).min(1).readonly(),
  }),
  z.strictObject({ type: z.literal("replace_self_effect_destruction"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("negate_monster_stat_effects"), race: monsterRaceSchema.optional() }),
  z.strictObject({ type: z.literal("place_counter_per_field_card_sent_to_grave"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("place_counters_from_destroyed_cards"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("place_counter_per_spell_activation"), counterType: counterTypeSchema }),
  z.strictObject({ type: z.literal("negate_monster_counter_qualification") }),
  z.strictObject({
    type: z.literal("protect_other_own_cards_from_opponent"), fieldId: cardFieldIdSchema,
    against: z.array(z.enum(["targeting", "effect_destruction"])).min(1).readonly(),
  }),
  z.strictObject({ type: z.literal("protect_own_spell_traps_from_effect_destruction") }),
  z.strictObject({ type: z.literal("protect_same_attribute_monsters_from_opponent_targeting") }),
  z.strictObject({ type: z.literal("protect_own_set_spell_traps_from_opponent_targeting") }),
  z.strictObject({
    type: z.literal("protect_own_monsters_from_counter_placement"),
    sourceType: z.enum(["spell", "trap", "monster"]),
  }),
  z.strictObject({
    type: z.literal("prohibit_monster_effect_activation"),
    fromZones: z.union([
      z.literal("all"),
      z.array(z.enum(["hand", "monster_zone", "graveyard", "banished"])).min(1).readonly(),
    ]),
  }),
  z.strictObject({ type: z.literal("grant_piercing_effect"), originalRace: monsterRaceSchema,
    minimumLevel: z.int().positive() }),
  z.strictObject({ type: z.literal("grant_piercing_by_race"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("prevent_battle_damage_while_controlling_monster") }),
  z.strictObject({ type: z.literal("prevent_battle_damage_by_race"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("double_defense_battle_damage_by_race"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("banish_instead_of_field_payment_to_grave") }),
  z.strictObject({ type: z.literal("banish_instead_of_presence_to_grave") }),
  z.strictObject({ type: z.literal("negate_trap_field_payment_redirects") }),
  z.strictObject({ type: z.literal("banish_instead_of_deck_to_grave") }),
  z.strictObject({ type: z.literal("banish_instead_of_hand_summon_to_grave") }),
  z.strictObject({ type: z.literal("banish_discard_cost_instead_of_grave") }),
  z.strictObject({ type: z.literal("prohibit_non_draw_deck_to_hand") }),
  z.strictObject({ type: z.literal("remove_both_hand_limits") }),
  z.strictObject({ type: z.literal("set_opponent_hand_limit"), limit: z.int().nonnegative() }),
  z.strictObject({ type: z.literal("prohibit_both_attacks_at_or_above_atk"), minimum: z.number().int().nonnegative() }),
  z.strictObject({ type: z.literal("prohibit_opponent_attack_by_race"), race: monsterRaceSchema }),
  z.strictObject({ type: z.literal("prohibit_opponent_attack_by_monster_count"), minimum: z.number().int().positive() }),
]);
export const specialSummonProhibitionSchema = z.strictObject({
  type: z.literal("prohibit_special_summon"), fromZones: z.union([z.literal("all"), z.tuple([z.literal("extra_deck")]).readonly()]),
});
export const summonOathOperationSchema = specialSummonProhibitionSchema.extend({
  except: z.literal("own_fusion").optional(),
});
export const extraDeckRestrictionSchema = z.strictObject({
  type: z.literal("restrict_extra_deck_summon"),
  allow: z.union([z.strictObject({ trait: monsterTraitSchema }), z.strictObject({ fieldId: cardFieldIdSchema })]),
});
export const linkSummonProhibitionSchema = z.strictObject({
  type: z.literal("prohibit_link_summon"), minimumRating: z.int().positive(),
});
export const pendulumProhibitionSchema = z.strictObject({ type: z.literal("prohibit_pendulum_summon") });
export const battlePhaseProhibitionSchema = z.strictObject({ type: z.literal("prohibit_battle_phase") });
export const attackFieldRestrictionSchema = z.strictObject({ type: z.literal("restrict_attack_to_field"), fieldId: cardFieldIdSchema });
export const oathOperationSchema = z.discriminatedUnion("type", [
  summonOathOperationSchema, pendulumProhibitionSchema, battlePhaseProhibitionSchema,
  attackFieldRestrictionSchema,
]);
export const directAttackProhibitionSchema = z.strictObject({ type: z.literal("prohibit_direct_attack") });
export const attackProhibitionSchema = z.strictObject({ type: z.literal("prohibit_attack_declaration") });
export const counterGrantSchema = z.strictObject({
  type: z.literal("grant_monster_counter_qualification"),
  counterType: counterTypeSchema.refine(requiresCounterQualification, "Only qualified kinds need a grant"),
});
export const activationProhibitionSchema = z.strictObject({
  type: z.literal("prohibit_activation"), cardType: z.enum(["monster", "spell", "trap"]),
});
export const raceSummonProtectionSchema = z.strictObject({
  type: z.literal("protect_normal_summon_by_race"), race: monsterRaceSchema,
});
export const normalSummonCeilingSchema = z.strictObject({
  type: z.literal("raise_normal_summon_ceiling"), maximum: z.number().int().min(2),
});
export const additionalSummonSchema = z.strictObject({
  type: z.literal("grant_additional_summon"), filter: contextualCardFilterSchema,
});
export const additionalPendulumSchema = additionalSummonSchema.extend({
  type: z.literal("grant_additional_pendulum_summon"),
});
const declaredSummonBan = z.strictObject({ type: z.literal("prohibit_declared_name_normal_summon") });
export const declaredSummonBanSchema = declaredSummonBan.extend({ declaredNameId: cardDefinitionIdSchema });
export const summonDrawSchema = z.strictObject({
  type: z.literal("draw_on_opponent_special_summon"), count: z.int().positive(),
});
export const effectPlayerInfluenceOperationSchema = z.discriminatedUnion("type", [
  summonDrawSchema,
  declaredSummonBan, raceSummonProtectionSchema, normalSummonCeilingSchema, additionalSummonSchema, additionalPendulumSchema,
  specialSummonProhibitionSchema, extraDeckRestrictionSchema, linkSummonProhibitionSchema, pendulumProhibitionSchema, battlePhaseProhibitionSchema, attackProhibitionSchema, directAttackProhibitionSchema,
  counterGrantSchema, activationProhibitionSchema,
]);
export const addedCardProhibitionSchema = z.strictObject({
  type: z.literal("prohibit_added_card_effect_activation"),
  definitionIds: z.array(cardDefinitionIdSchema).min(1).readonly(),
  disclosure: z.enum(["public", "selecting_player_only"]),
});
export const playerInfluenceOperationSchema = z.discriminatedUnion("type", [
  summonDrawSchema,
  declaredSummonBanSchema, raceSummonProtectionSchema, normalSummonCeilingSchema, additionalSummonSchema, additionalPendulumSchema, extraDeckRestrictionSchema, linkSummonProhibitionSchema, oathOperationSchema, attackProhibitionSchema, directAttackProhibitionSchema, counterGrantSchema, addedCardProhibitionSchema, activationProhibitionSchema,
]);
/** Only oaths fix the recipient intrinsically. Effect recipients are checked against the bound declaration. */
export function matchesInfluenceRecipient(playerId: 0 | 1,
  provenance: Pick<PlayerInfluenceProvenance, "type" | "activatingPlayerId">) {
  return provenance.type === "effect_resolution" || playerId === provenance.activatingPlayerId;
}
export const influenceOperationSchema = z.discriminatedUnion("type", [sourceBoundInfluenceOperationSchema, playerInfluenceOperationSchema]);
export const influenceDurationSchema = z.enum(["until_turn_end", "until_opponent_turn_end"]);
export function influenceEndTurn(duration: z.infer<typeof influenceDurationSchema>, turnNumber: number,
  turnPlayerId: 0 | 1, activatingPlayerId: 0 | 1) {
  return duration === "until_opponent_turn_end" && turnPlayerId === activatingPlayerId ? turnNumber + 1 : turnNumber;
}
export const playerInfluenceLifetimeSchema = z.strictObject({
  type: influenceDurationSchema, turnNumber: z.number().int().positive(),
});
const provenanceShape = { activation: chainReferenceSchema,
  activatingPlayerId: playerIdSchema, sourceCard: activationUsageCardSchema };
export const effectResolutionInfluenceProvenanceSchema = z.strictObject({
  ...provenanceShape, type: z.literal("effect_resolution"),
  actionPath: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).readonly(),
});
export const activationOathProvenanceSchema = z.strictObject({
  ...provenanceShape, type: z.literal("activation_oath"), oathIndex: z.number().int().nonnegative(),
  revocationPolicy: z.literal("on_activation_negated"),
});
export const playerInfluenceProvenanceSchema = z.discriminatedUnion("type", [
  effectResolutionInfluenceProvenanceSchema, activationOathProvenanceSchema,
]);
/** Pending identity exists only inside a responsibility draft, never authority state. */
const oathActivationReferenceDraftSchema = z.union([
  cardActivationReferenceDraftSchema,
  cardActivationReferenceDraftSchema.options[1].extend({ activationType: z.enum(["monster_effect_activated", "spell_effect_activated"]) }),
]);
export type OathActivationReferenceDraft = z.infer<typeof oathActivationReferenceDraftSchema>;
export const activationOathInfluenceDraftSchema = z.strictObject({
  operation: oathOperationSchema, lifetime: playerInfluenceLifetimeSchema.extend({ type: z.literal("until_turn_end") }),
  provenance: activationOathProvenanceSchema.extend({ activation: oathActivationReferenceDraftSchema }),
});
export const playerInfluenceStateSchema = z.strictObject({
  influenceId: z.string().min(1), operation: playerInfluenceOperationSchema,
  lifetime: playerInfluenceLifetimeSchema, provenance: playerInfluenceProvenanceSchema,
}).refine(i => i.provenance.type === "activation_oath"
  ? i.lifetime.type === "until_turn_end" && (i.operation.type === "prohibit_special_summon" ||
      i.operation.type === "prohibit_pendulum_summon" || i.operation.type === "prohibit_battle_phase" ||
      i.operation.type === "restrict_attack_to_field")
  : i.operation.type !== "restrict_attack_to_field" && !(i.operation.type === "prohibit_special_summon" && i.operation.except));
export type InfluenceOperation = z.infer<typeof influenceOperationSchema>;
export type PlayerInfluenceOperation = z.infer<typeof playerInfluenceOperationSchema>;
export type PlayerInfluenceState = z.infer<typeof playerInfluenceStateSchema>;
export type PlayerInfluenceProvenance = z.infer<typeof playerInfluenceProvenanceSchema>;
