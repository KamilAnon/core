import { cardFilterTemplateSchema } from "./card-filter.js";
import { z } from "zod";
import { activationHistoryPredicateSchema, activationHistoryResultPolicySchema } from "./activation-history-query.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardFieldIdSchema } from "./card-field.js";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { monsterLevelSchema, monsterTraitSchema } from "./monster-properties.js";
import { monsterRaceSchema } from "./monster-race.js";
import { numericComparisonOperatorSchema } from "./numeric-comparison.js";

/** Card author syntax binds the turn and player only at activation time. */
export const activationHistoryConditionSchema = z.strictObject({
  type: z.literal("activation_history"),
  scope: z.literal("current_turn"),
  allOf: z.array(activationHistoryPredicateSchema).readonly(),
  aggregate: z.literal("not_exists").optional(),
  resultPolicy: activationHistoryResultPolicySchema,
});

const zoneCardCountSchema = z.strictObject({
  type: z.literal("zone_card_count"),
  minimum: z.int().positive(),
});

const deckCountSchema = zoneCardCountSchema.extend({ zone: z.literal("deck") });
const graveyardCountSchema = zoneCardCountSchema.extend({ zone: z.literal("graveyard") });
const banishedCountSchema = zoneCardCountSchema.extend({
  zone: z.literal("banished"),
  requireEmptyGraveyard: z.literal(true).optional(),
});

const graveyardAttributeCountSchema = zoneCardCountSchema.extend({
  zone: z.literal("graveyard"),
  monsterAttribute: monsterAttributeSchema,
});

const opponentHandCountSchema = zoneCardCountSchema.extend({
  zone: z.literal("hand"),
  relativePlayer: z.literal("opponent"),
});

const fieldMonsterCountSchema = zoneCardCountSchema.extend({
  zone: z.literal("monster_zone"),
  scope: z.literal("both"),
});

const opponentAttackPositionCountSchema = z.strictObject({
  type: z.literal("opponent_attack_position_count"),
  minimum: z.int().positive(),
});

export const zoneEmptySchema = z.strictObject({
  type: z.literal("zone_empty"),
  zone: z.enum(["monster_zone", "main_monster_zone", "hand", "pendulum_zone", "spell_trap_and_field"]),
});

export const lifePointsSchema = z.strictObject({
  type: z.literal("life_points"),
  relativePlayer: z.enum(["self", "opponent"]),
  operator: numericComparisonOperatorSchema,
  value: z.int().nonnegative(),
});

const lifePointDeficitSchema = z.strictObject({
  type: z.literal("life_point_deficit"),
  minimum: z.int().positive(),
});

const ownFaceUpMonster = z.strictObject({
  type: z.literal("own_face_up_monster_exists"),
  minimum: z.number().int().min(2).max(5).optional(),
});

const ownFaceUpMonsterExistsSchema = z.union([
  ownFaceUpMonster.extend({ cardId: cardDefinitionIdSchema }),
  ownFaceUpMonster.extend({ fieldId: cardFieldIdSchema }),
]);

const exactMonster = ownFaceUpMonster.omit({ minimum: true }).extend({ exact: z.int().positive() });
const trapMonsterCondition = z.union([
  ownFaceUpMonsterExistsSchema,
  exactMonster.extend({ cardId: cardDefinitionIdSchema }),
  exactMonster.extend({ fieldId: cardFieldIdSchema }),
]);

const ownFaceUpRaceAtkSchema = z.strictObject({
  type: z.literal("own_face_up_race_atk"),
  race: monsterRaceSchema,
  minimumAtk: z.int().nonnegative(),
});

const spellConditions = [
  z.strictObject({ type: z.literal("own_monster_destroyed_opponent_after_calculation"),
    filter: cardFilterTemplateSchema }),
  z.strictObject({ type: z.literal("own_face_up_die_effect_exists") }),
  z.strictObject({
    type: z.literal("own_face_up_monsters_all_present"),
    cardIds: z.array(cardDefinitionIdSchema).min(2).refine(ids => new Set(ids).size === ids.length),
  }),
  z.strictObject({ type: z.literal("own_face_up_equip_spell_exists"), fieldId: cardFieldIdSchema }),
  z.strictObject({ type: z.literal("opponent_monster_zone_full") }),
  z.strictObject({ type: z.literal("no_other_cards_on_field") }),
  activationHistoryConditionSchema, lifePointDeficitSchema, lifePointsSchema,
] as const;

const counterOnlyConditions = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("no_monster_in_own_graveyard") }),
  z.strictObject({ type: z.literal("battle_phase") }),
  z.strictObject({ type: z.literal("damage_step") }),
  z.strictObject({ type: z.literal("own_face_up_same_level_pair") }),
]);

const singleMonster = ownFaceUpMonster.omit({ minimum: true });
const levelTraitMonster = singleMonster.extend({ trait: monsterTraitSchema, minimumLevel: monsterLevelSchema });
export const counterTrapActivationConditionSchema = z.union([
  counterOnlyConditions, levelTraitMonster,
  singleMonster.extend({ cardId: cardDefinitionIdSchema }),
  singleMonster.extend({ fieldId: cardFieldIdSchema }),
]);

const noTrapInOwnGraveyard = z.strictObject({
  type: z.literal("no_trap_in_own_graveyard"),
});

const distinctChainNames = z.strictObject({ type: z.literal("chain_distinct_card_names"), minimumLinks: z.int().positive() });

const distinctMatchingNames = z.strictObject({
  type: z.literal("matching_distinct_card_names"),
  filter: cardFilterTemplateSchema,
  minimum: z.int().positive(),
});

export const mainPhaseSchema = z.strictObject({ type: z.literal("main_phase") });

const trapTimingConditions = [
  z.strictObject({ type: z.literal("battle_phase_end") }),
  z.strictObject({ type: z.literal("opponent_has_more_field_cards") }),
  z.strictObject({ type: z.literal("matching_cards"), filter: cardFilterTemplateSchema }),
  z.strictObject({ type: z.literal("no_matching_cards"), filter: cardFilterTemplateSchema }),
  distinctMatchingNames,
  distinctChainNames,
  z.strictObject({ type: z.literal("opponent_turn") }),
  mainPhaseSchema,
  z.strictObject({ type: z.literal("self_main_phase") }),
] as const;

const trapConditionAtom = z.union([
  trapMonsterCondition,
  ...trapTimingConditions, noTrapInOwnGraveyard, ownFaceUpRaceAtkSchema,
  opponentAttackPositionCountSchema,
  lifePointsSchema,
  lifePointDeficitSchema,
  zoneEmptySchema,
  graveyardCountSchema,
  opponentHandCountSchema,
  fieldMonsterCountSchema,
]);
const trapConjunction = z.strictObject({
  type: z.literal("all_of"),
  conditions: z.array(trapConditionAtom).min(1).readonly(),
});
export const trapActivationConditionSchema = z.union([trapConditionAtom, trapConjunction]);

export const activationConditionSchema = z.union([
  trapActivationConditionSchema, counterOnlyConditions, levelTraitMonster, graveyardAttributeCountSchema,
  ...spellConditions, deckCountSchema, banishedCountSchema,
]);
export const spellActivationConditionSchema = z.union([
  distinctChainNames, distinctMatchingNames, deckCountSchema,
  graveyardAttributeCountSchema,
  ownFaceUpMonsterExistsSchema,
  z.discriminatedUnion("type", [
    ...spellConditions, zoneEmptySchema.extend({ zone: z.enum(["monster_zone", "main_monster_zone", "pendulum_zone"]) }),
    banishedCountSchema,
  ]),
]);
export type ActivationCondition = z.infer<typeof activationConditionSchema>;
