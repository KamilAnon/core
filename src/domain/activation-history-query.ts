import { z } from "zod";
import { playerIdSchema } from "./input.js";
import { rulesetPhaseSchema } from "./ruleset.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardObjectIdSchema } from "./card-object.js";
import { declaredCardTypeSchema, effectIdSchema } from "./effect-id.js";

export const activationHistoryPredicateSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("activating_player"), relativePlayer: z.enum(["self", "opponent"]) }),
  z.strictObject({ type: z.literal("turn_player"), relativePlayer: z.enum(["self", "opponent"]) }),
  z.strictObject({ type: z.literal("phase"), phases: z.array(rulesetPhaseSchema).min(1).readonly() }),
  z.strictObject({ type: z.literal("effect_type"), effectType: z.enum(["monster", "spell", "trap"]) }),
  z.strictObject({ type: z.literal("activation_kind"), activationKind: z.enum(["card_activation", "effect_activation"]) }),
  z.strictObject({ type: z.literal("activation_location"), zone: z.enum(["hand", "monster_zone", "spell_trap_zone", "field_zone", "graveyard", "banished"]) }),
  z.strictObject({ type: z.literal("source_definition"), cardDefinitionId: cardDefinitionIdSchema }),
  z.strictObject({ type: z.literal("source_object"), objectId: cardObjectIdSchema }),
  z.strictObject({ type: z.literal("printed_effect_id"), printedEffectId: effectIdSchema }),
  z.strictObject({ type: z.literal("declared_card_type"), cardType: declaredCardTypeSchema }),
  z.strictObject({ type: z.literal("effect_id"), effectId: effectIdSchema }),
  z.strictObject({ type: z.literal("has_effect_member"), hasEffectMember: z.boolean() }),
]);
export const activationHistoryResultPolicySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("occurred") }),
  z.strictObject({ type: z.literal("not_activation_negated"),
    pending: z.enum(["include", "exclude"]), terminated: z.enum(["include", "exclude"]) }),
]);
export const activationHistoryQuerySchema = z.strictObject({
  relativeToPlayerId: playerIdSchema,
  scope: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("turn"), turnNumber: z.number().int().positive() }),
    z.strictObject({ type: z.literal("duel") }),
  ]),
  allOf: z.array(activationHistoryPredicateSchema).readonly(),
  resultPolicy: activationHistoryResultPolicySchema,
  aggregate: z.enum(["exists", "not_exists", "count"]),
});
export const activationHistoryQueryResultSchema = z.discriminatedUnion("aggregate", [
  z.strictObject({ aggregate: z.literal("exists"), value: z.boolean() }),
  z.strictObject({ aggregate: z.literal("not_exists"), value: z.boolean() }),
  z.strictObject({ aggregate: z.literal("count"), value: z.number().int().nonnegative() }),
]);
export type ActivationHistoryPredicate = z.infer<typeof activationHistoryPredicateSchema>;
export type ActivationHistoryResultPolicy = z.infer<typeof activationHistoryResultPolicySchema>;
export type ActivationHistoryQuery = z.infer<typeof activationHistoryQuerySchema>;
export type ActivationHistoryQueryResult = z.infer<typeof activationHistoryQueryResultSchema>;
