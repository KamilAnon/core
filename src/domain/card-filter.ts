import { counterTypeSchema, type CounterHost } from "./card-counters.js";
import { monsterTraitSchema } from "./monster-properties.js";
import { z } from "zod";
import { numericComparisonOperatorSchema, type NumericComparisonOperator } from "./numeric-comparison.js";

import { cardDefinitionIdSchema } from "./card-definition-id.js";

import { cardFieldIdSchema, type CardFieldId } from "./card-field.js";
import type { CardDefinition, spellTypeOf, TrapCardDefinition } from "./card.js";
import { monsterAttributeSchema, type MonsterAttribute } from "./monster-attribute.js";
import { monsterRaceSchema, type MonsterRace } from "./monster-race.js";
import type { BanishedPresentation, CardInstance, PlayerId } from "./state.js";

export type RelativePlayer = "self" | "opponent";
export const cardZoneSchema = z.enum([
  "deck",
  "extra_deck",
  "monster_zone",
  "spell_trap_zone",
  "field_zone",
  "hand",
  "graveyard",
  "banished",
]);
export type CardZone = z.infer<typeof cardZoneSchema>;

export function isDestructibleZone(zone: CardZone) {
  return zone === "hand" || zone === "monster_zone" || zone === "spell_trap_zone" || zone === "field_zone";
}

export type CardFilterCondition =
  | {
      readonly type: "monster_position";
      readonly position: "attack" | "face_up_defense" | "face_down_defense";
      readonly negated: boolean;
    }
  | {
      readonly type: "monster_trait";
      readonly basis?: "original" | "current" | undefined;
      readonly trait: import("./card.js").MonsterTrait;
      readonly negated: boolean;
    }
  | {
      readonly type: "extra_deck_presentation";
      readonly presentation: "face_up" | "face_down";
      readonly negated: boolean;
    }
  | {
      readonly type: "location";
      readonly relativePlayer: RelativePlayer;
      readonly zone: CardZone;
      readonly negated: boolean;
    }
  | {
      readonly type: "card_type";
      readonly cardType: CardDefinition["cardType"];
      readonly negated: boolean;
    }
  | {
      readonly type: "card_name";
      readonly basis: "current" | "original";
      readonly cardId: CardDefinition["id"];
      readonly negated: boolean;
    }
  | {
      readonly type: "card_id";
      readonly cardId: CardDefinition["id"];
      readonly negated: boolean;
    }
  | {
      readonly type: "card_field";
      readonly fieldId: CardFieldId;
      readonly negated: boolean;
    }
  | { readonly type: "special_summoned"; readonly negated: boolean }
  | { readonly type: "normal_summoned"; readonly negated: boolean }
  | { readonly type: "monster_trait_mention"; readonly trait: import("./card.js").MonsterTrait; readonly negated: boolean }
  | { readonly type: "declared_die_effect"; readonly negated: boolean }
  | {
      readonly type: "card_name_mention";
      readonly cardId: CardDefinition["id"];
      readonly negated: boolean;
    }
  | {
      /** Rule concept covering face-down field cards across distinct zone models. */
      readonly type: "set_card";
      readonly negated: boolean;
    }
  | { readonly type: "has_even_pendulum_scale"; readonly negated: boolean }
  | {
      /** Strictly between both readable scales of the filter's perspective player. */
      readonly type: "level_between_pendulum_scales";
      readonly negated: boolean;
    }
  | {
      /** Occupies a Pendulum Zone, including during activation. */
      readonly type: "pendulum_zone_card";
      readonly negated: boolean;
    }
  | {
      /** Rule concept covering face-up cards in field zones only. */
      readonly type: "face_up_card";
      readonly negated: boolean;
    }
  | {
      /** Presentation of a card specifically while it is banished. */
      readonly type: "banished_presentation";
      readonly presentation: BanishedPresentation;
      readonly negated: boolean;
    }
  | {
      readonly type: "trap_type";
      readonly trapType: TrapCardDefinition["trapType"];
      readonly negated: boolean;
    }
  | {
      readonly type: "spell_type";
      readonly spellType: ReturnType<typeof spellTypeOf>;
      readonly negated: boolean;
    }
  | {
      readonly type: "monster_attribute";
      readonly attribute: MonsterAttribute;
      readonly negated: boolean;
    }
  | {
      readonly type: "monster_race";
      readonly race: MonsterRace;
      readonly negated: boolean;
    }
  | {
      readonly type: "counter_self_placement";
      readonly counterType: string;
      readonly negated: boolean;
    }
  | {
      readonly type: "counter_count";
      readonly counterType: string;
      readonly operator: NumericComparisonOperator;
      readonly value: number;
      readonly negated: boolean;
    }
  | {
      readonly type: "numeric";
      readonly property: "level" | "rank" | "link_rating" | "atk" | "def";
      readonly operator: NumericComparisonOperator;
      readonly value: number;
      readonly negated: boolean;
    };

export interface CardFilterClause {
  readonly allOf: readonly CardFilterCondition[];
}

export interface CardFilter {
  readonly perspectivePlayerId: PlayerId;
  readonly anyOf: readonly CardFilterClause[];
}

export interface CardFilterTemplate {
  readonly anyOf: readonly CardFilterClause[];
}

export interface CardInState {
  readonly card: CardInstance & CounterHost;
  readonly playerId: PlayerId;
  readonly zone: CardZone;
  readonly zoneIndex: number;
  /** Present only while the card is in the banished collection. */
  readonly banishedPresentation?: BanishedPresentation | undefined;
  readonly extraDeckPresentation?: "face_up" | "face_down" | undefined;
}

export const cardFilterConditionSchema: z.ZodType<CardFilterCondition> =
  z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("monster_position"),
      position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("location"),
      relativePlayer: z.enum(["self", "opponent"]),
      zone: cardZoneSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("monster_trait"),
      basis: z.enum(["original", "current"]).optional(),
      trait: z.enum(["normal", "effect", "toon", "gemini", "ritual", "tuner", "fusion", "synchro", "xyz", "link", "pendulum"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("extra_deck_presentation"),
      presentation: z.enum(["face_up", "face_down"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("card_type"),
      cardType: z.enum(["monster", "spell", "trap"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("card_name"),
      basis: z.enum(["current", "original"]),
      cardId: cardDefinitionIdSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("card_id"),
      cardId: cardDefinitionIdSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("card_field"),
      fieldId: cardFieldIdSchema,
      negated: z.boolean(),
    }),
    z.strictObject({ type: z.literal("special_summoned"), negated: z.boolean() }),
    z.strictObject({ type: z.literal("normal_summoned"), negated: z.boolean() }),
    z.strictObject({ type: z.literal("monster_trait_mention"), trait: monsterTraitSchema, negated: z.boolean() }),
    z.strictObject({ type: z.literal("declared_die_effect"), negated: z.boolean() }),
    z.strictObject({
      type: z.literal("card_name_mention"),
      cardId: cardDefinitionIdSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("set_card"),
      negated: z.boolean(),
    }),
    z.strictObject({ type: z.literal("has_even_pendulum_scale"), negated: z.boolean() }),
    z.strictObject({
      type: z.literal("level_between_pendulum_scales"),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("pendulum_zone_card"),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("face_up_card"),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("banished_presentation"),
      presentation: z.enum(["face_up", "face_down"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("trap_type"),
      trapType: z.enum(["normal", "continuous", "counter"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("spell_type"),
      spellType: z.enum(["normal", "quick_play", "continuous", "field", "equip", "ritual"]),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("monster_attribute"),
      attribute: monsterAttributeSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("monster_race"),
      race: monsterRaceSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("counter_self_placement"),
      counterType: counterTypeSchema,
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("counter_count"),
      counterType: counterTypeSchema,
      operator: numericComparisonOperatorSchema,
      value: z.number().int().nonnegative(),
      negated: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("numeric"),
      property: z.enum(["level", "rank", "link_rating", "atk", "def"]),
      operator: numericComparisonOperatorSchema,
      value: z.number().int().nonnegative(),
      negated: z.boolean(),
    }),
  ]);

// A monster slot holds a MonsterInstance even when set. Other zones do
// not by themselves identify the card type. Undefined means still unknown.
export function publicTargetTypeMatch(zone: CardZone, condition: CardFilterCondition): boolean | undefined {
  if (condition.type !== "card_type" || zone !== "monster_zone") return undefined;
  return (condition.cardType === "monster") !== condition.negated;
}

// These conditions may need the definition after public facts are applied.
export function readsCardDefinition(condition: CardFilterCondition): boolean {
  switch (condition.type) {
    case "location": case "counter_count": case "pendulum_zone_card": case "face_up_card": case "set_card": case "monster_position":
    case "banished_presentation": case "extra_deck_presentation":
      return false;
    default:
      return true;
  }
}

// For each potentially private zone, can its hidden presentation pass the
// public conditions? A negative atom only excludes the presentations it names.
const hiddenZones = ["deck", "hand", "extra_deck", "monster_zone", "spell_trap_zone", "field_zone", "banished"] as const;

function matchesHiddenOpponent(zone: typeof hiddenZones[number], condition: CardFilterCondition): boolean {
  switch (condition.type) {
    case "location": return condition.relativePlayer === "opponent" && condition.zone === zone;
    case "pendulum_zone_card": case "face_up_card": return false;
    case "set_card": return zone === "monster_zone" || zone === "spell_trap_zone" || zone === "field_zone";
    case "monster_position": return zone === "monster_zone" && condition.position === "face_down_defense";
    case "banished_presentation": return zone === "banished" && condition.presentation === "face_down";
    case "extra_deck_presentation": return zone === "extra_deck" && condition.presentation === "face_down";
    default: return false;
  }
}

export function checkTargetVisibility(
  target: { filter: CardFilterTemplate; binding?: { type: "declaration_attacker" | "battle_opponent" } | undefined },
  context: z.RefinementCtx,
): void {
  if (target.binding?.type === "declaration_attacker") return;
  target.filter.anyOf.forEach(({ allOf }, branch) => {
    // A counter comparison, even negated, is defined only on face-up field cards.
    if (!allOf.some(readsCardDefinition) || allOf.some(c => c.type === "counter_count")) return;
    for (const zone of hiddenZones) {
      const facts = allOf.map(c => readsCardDefinition(c)
        ? publicTargetTypeMatch(zone, c)
        : matchesHiddenOpponent(zone, c) !== c.negated);
      if (facts.includes(false)) continue;
      const index = facts.indexOf(undefined);
      if (index < 0) continue;
      context.addIssue({ code: "custom", path: ["filter", "anyOf", branch, "allOf", index],
        message: "Target condition could read a hidden opposing card definition in this branch" });
      return;
    }
  });
}

export function requiresOwnGraveyard(clause: CardFilterClause): boolean {
  return clause.allOf.some((condition) =>
    (condition.type === "trap_type" || condition.type === "spell_type") && condition.negated,
  );
}

export function hasMonsterAttributeCondition(clause: CardFilterClause): boolean {
  return clause.allOf.some((condition) => condition.type === "monster_attribute");
}

export function requiresFaceUpMonster(clause: CardFilterClause): boolean {
  return clause.allOf.some(c => c.type === "location" && c.zone === "monster_zone" && !c.negated) &&
    clause.allOf.some(c =>
      // Counter comparisons reject non-public cards before applying negation.
      c.type === "counter_count" ||
      (c.type === "face_up_card" && !c.negated) || (c.type === "set_card" && c.negated) ||
      (c.type === "monster_position" && (c.position === "face_down_defense") === c.negated));
}

export function requiresOwnDeckOrGraveyard(clause: CardFilterClause): boolean {
  return clause.allOf.some((condition) =>
    (condition.type === "numeric" && (condition.property === "atk" || condition.property === "def") && !requiresFaceUpMonster(clause)) ||
    ((condition.type === "spell_type" || condition.type === "trap_type") && !condition.negated),
  );
}

function hasOwnLocation(clause: CardFilterClause, zone: CardZone): boolean {
  return clause.allOf.some((condition) =>
    condition.type === "location" && condition.relativePlayer === "self" &&
    condition.zone === zone && !condition.negated,
  );
}

const rawClauseSchema = z.strictObject({
  allOf: z.array(cardFilterConditionSchema),
});

// The containing target or face-up monster action supplies its own visibility check.
export const contextualCardFilterSchema: z.ZodType<CardFilterTemplate> = z.strictObject({
  anyOf: z.array(rawClauseSchema),
});

const cardFilterClauseSchema = rawClauseSchema.refine((clause) => !requiresOwnGraveyard(clause) || hasOwnLocation(clause, "graveyard"), {
  message: "negated spell_type or trap_type requires a positive self graveyard location in the same clause",
}).refine((clause) =>
  !requiresOwnDeckOrGraveyard(clause) || hasOwnLocation(clause, "deck") || hasOwnLocation(clause, "graveyard"), {
  message: "spell/trap type or printed stat requires own deck or graveyard, unless filtering stats of face-up monsters",
}).refine((clause) =>
  !hasMonsterAttributeCondition(clause) || requiresFaceUpMonster(clause) || hasOwnLocation(clause, "hand") ||
  hasOwnLocation(clause, "deck") || hasOwnLocation(clause, "graveyard"), {
  message: "monster_attribute requires a face-up monster zone filter or a positive self hand, deck or graveyard location in the same clause",
});

// Only resolution choices can gate a branch on a live field identity.
export const choiceFilterSchema: z.ZodType<{
  readonly anyOf: readonly (CardFilterClause & { readonly whenFaceUpCardId?: number | undefined })[];
}> = z.strictObject({
  anyOf: z.array(cardFilterClauseSchema.safeExtend({ whenFaceUpCardId: cardDefinitionIdSchema.optional() })),
});

export const cardFilterSchema: z.ZodType<CardFilter> = z.strictObject({
  perspectivePlayerId: z.union([z.literal(0), z.literal(1)]),
  anyOf: z.array(cardFilterClauseSchema),
});

export const cardFilterTemplateSchema: z.ZodType<CardFilterTemplate> = z.strictObject({
  anyOf: z.array(cardFilterClauseSchema),
});

// The hand exception is a complete single clause, never an atom shared across alternatives.
export function isHandAttackLimit(filter: CardFilterTemplate): boolean {
  const clause = filter.anyOf[0];
  if (!clause || filter.anyOf.length !== 1 || !hasOwnLocation(clause, "hand")) return false;
  const types = new Set(clause.allOf.map(atom => atom.type));
  return types.size === clause.allOf.length && types.has("card_type") && types.has("numeric") &&
    clause.allOf.every(atom => !atom.negated && (
      atom.type === "location" || (atom.type === "card_type" && atom.cardType === "monster") ||
      (atom.type === "numeric" && atom.property === "atk" && atom.operator === "lte") ||
      atom.type === "monster_race" || (atom.type === "monster_trait" && atom.trait === "tuner")
    ));
}

export const discardFilterSchema: z.ZodType<CardFilterTemplate> = z.union([
  cardFilterTemplateSchema,
  z.strictObject({ anyOf: z.array(rawClauseSchema) }).refine(isHandAttackLimit),
]).superRefine(({ anyOf }, context) => {
  if (!anyOf.length) context.addIssue({ code: "custom", path: ["anyOf"],
    message: "A discard requires at least one hand filter branch" });
  anyOf.forEach((clause, index) => {
    if (!hasOwnLocation(clause, "hand") || clause.allOf.some(c => c.type === "location" &&
        (c.relativePlayer === "self" && c.zone === "hand") === c.negated)) {
      context.addIssue({ code: "custom", path: ["anyOf", index, "allOf"],
        message: "Each discard branch must require the paying player's hand without conflicting locations" });
    }
  });
});

export function instantiateCardFilter(
  template: CardFilterTemplate,
  perspectivePlayerId: PlayerId,
): CardFilter {
  return { perspectivePlayerId, anyOf: template.anyOf };
}
