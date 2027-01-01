import { controlLifetime, controlRestrictions } from "./temporary-control.js";
import { counterTypeSchema, counterAmountSchema, countersSchema } from "./card-counters.js";
import { allowsSpellTrapSourceSend, allowsSourceSendCost, monsterEffectAllowsActivationLocation, sourcePaymentZone, type MonsterEffectLocation } from "./monster-effect-location.js";
import { attackingAtkSchema, statAxisSchema, statAmount, statReadTarget } from "./monster-stat.js";
import { triggeringDestroyedMonsterSourceSchema, triggeringSummonsSourceSchema, dieResultSchema, discardedDifferentNameSchema, equippedMonsterSourceSchema, respondedEffectSourceSchema, negatedActivationSourceSchema } from "./effect-ir-primitives.js";
export { discardedDifferentNameSchema };
import { controllerBattleDestructionConditionSchema, equippedBattleDestructionConditionSchema, selfBattledDamageStepEndConditionSchema, isBattleDamageTimingEffect, controllerBattleDamageTimingConditionSchema, triggeringBattleOpponentSourceSchema, selfBattleDamageTimingConditionSchema } from "./battle-damage-trigger-contract.js";
import { numericComparisonOperatorSchema, swappedNumericComparisonOperator } from "./numeric-comparison.js";
import { bindsAttackTarget, allowsTriggeringAttacker, isDeclarationCardActivationEffect, opponentAttackDeclaredConditionSchema, triggeringAttackerSourceSchema, spellTrapSendToGraveCostSchema } from "./attack-trigger-contract.js";
import { influenceDurationSchema, effectPlayerInfluenceOperationSchema, sourceBoundInfluenceOperationSchema } from "./influence.js";
import { z } from "zod";
import { activationOathsSchema } from "./activation-oath.js";
import { lifePointsSchema, mainPhaseSchema, zoneEmptySchema, counterTrapActivationConditionSchema, spellActivationConditionSchema, trapActivationConditionSchema } from "./activation-condition.js";
import { battleStepSchema } from "./battle-step.js";
import { rulesetPhaseSchema } from "./ruleset.js";

import { cardFieldIdSchema } from "./card-field.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { effectMatchersSchema } from "./effect-matcher.js";
import { effectIdentitySchema, effectIdSchema } from "./effect-id.js";
import { cardFilterTemplateSchema, cardZoneSchema, choiceFilterSchema, isDestructibleZone, checkTargetVisibility, requiresFaceUpMonster, contextualCardFilterSchema, discardFilterSchema, type CardFilterCondition, type CardFilterTemplate } from "./card-filter.js";
import { allFaceUpMonstersSchema, opponentFieldSurplusSchema, otherOwnFieldCardsSchema, synchroMaterialGroupSourceSchema, ownDeckSurplusSchema, effectCardSourceSchema, effectCardDestinationSchema, effectResolutionDependencySchema, effectResolutionResultIdSchema } from "./effect-ir-primitives.js";
import { validateEffectIrReferences, type EffectIrReferences } from "./effect-ir-references.js";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { immediateTributeSchema } from "./normal-summon.js";
import { monsterRaceSchema } from "./monster-race.js";
import { groupedFusionRecipeSchema, materialKeySchema, materialRecipeSchema, materialUseSchema } from "./material-recipe.js";
import { specialSummonSourceSchema, summonAttackBanSchema, monsterLevelSchema, monsterStatSchema, printedMonsterStatSchema, monsterTraitSchema, type MonsterTrait } from "./monster-properties.js";
export { monsterTraitSchema, type MonsterTrait };
export type { MonsterAttribute } from "./monster-attribute.js";
export type { MonsterRace } from "./monster-race.js";

const fieldIdsSchema = z.array(cardFieldIdSchema).superRefine((fieldIds, context) => {
  const seen = new Set<string>();
  fieldIds.forEach((fieldId, index) => {
    if (seen.has(fieldId)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate card field ID: ${fieldId}`,
        path: [index],
      });
    }
    seen.add(fieldId);
  });
});
const cardFieldsSchema = fieldIdsSchema.default([]).readonly();

const mentionedCardIdsSchema = z.array(cardDefinitionIdSchema).superRefine((cardIds, context) => {
  const seen = new Set<number>();
  cardIds.forEach((cardId, index) => {
    if (seen.has(cardId)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate mentioned card ID: ${cardId}`,
        path: [index],
      });
    }
    seen.add(cardId);
  });
}).default([]).readonly();

const cardIdentitySchema = {
  id: cardDefinitionIdSchema,
  name: z.string().min(1),
  // "instead" replaces the printed identity, "also" retains both original names.
  ruleName: z.strictObject({ mode: z.enum(["instead", "also"]), nameId: cardDefinitionIdSchema }).optional(),
  cardFields: cardFieldsSchema,
  mentionedCardIds: mentionedCardIdsSchema,
  mentionedMonsterTraits: z.array(monsterTraitSchema).readonly().optional(),
  counterLimits: countersSchema.optional(),
} as const;

const monsterDefinitionFields = {
  ...cardIdentitySchema,
  cardType: z.literal("monster"),
  attribute: monsterAttributeSchema,
  race: monsterRaceSchema,
  atk: printedMonsterStatSchema,
  def: printedMonsterStatSchema,
} as const;

const monsterTraitsSchema = z.array(monsterTraitSchema).superRefine((traits, context) => {
  const seen = new Set<string>();
  traits.forEach((trait, index) => {
    if (seen.has(trait)) context.addIssue({
      code: "custom", message: `Duplicate monster trait: ${trait}`, path: [index],
    });
    seen.add(trait);
  });
}).readonly();

const resolutionDependencyFields = {
  requires: z.union([effectResolutionDependencySchema, dieResultSchema]).optional(),
} as const;

const destroyActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("destroy"),
  resultID: effectResolutionResultIdSchema.optional(),
  requireContinuousType: z.enum(["spell", "trap"]).optional(),
  requireEquipped: z.literal(true).optional(),
  requireEquipSource: z.literal(true).optional(),
  requiredTargetController: z.enum(["self", "opponent"]).optional(),
  requiredTargetPosition: z.enum(["defense", "face_up"]).optional(),
  // Both targeting and destruction compare the current values of the same two objects.
  requiredTargetStat: z.strictObject({
    targetAxis: z.enum(["atk", "def"]), operator: numericComparisonOperatorSchema,
    sourceAxis: z.enum(["atk", "def"]),
  }).optional(),
  source: z.discriminatedUnion("type", [effectCardSourceSchema.options[0], effectCardSourceSchema.options[1], effectCardSourceSchema.options[2],
    effectCardSourceSchema.options[4].extend({
      filter: contextualCardFilterSchema, attackedThisTurn: z.literal(true).optional(),
    }).superRefine(checkTargetVisibility),
    triggeringBattleOpponentSourceSchema, triggeringSummonsSourceSchema, negatedActivationSourceSchema, respondedEffectSourceSchema, equippedMonsterSourceSchema]),
  destination: effectCardDestinationSchema.options[0].extend({ zone: z.enum(["graveyard", "banished"]) }),
}).superRefine((action, context) => {
  if (action.destination.zone === "banished" && action.source.type !== "triggering_summons" && action.source.type !== "matching")
    context.addIssue({ code: "custom", message: "Destruction to banishment requires matching cards or a summon batch" });
  const { source, requireContinuousType, requireEquipped, requireEquipSource } = action;
  if (action.requiredTargetController && source.type !== "target")
    context.addIssue({ code: "custom", path: ["requiredTargetController"], message: "Controller check requires a target" });
  if (!requireContinuousType && !requireEquipped && !requireEquipSource) {
    // Ordinary matching actions retain the default filter visibility rules.
    if (source.type === "matching") {
      const parsed = effectCardSourceSchema.options[4].safeParse({ type: source.type, filter: source.filter });
      if (!parsed.success) for (const issue of parsed.error.issues)
        context.addIssue({ code: "custom", path: ["source", ...issue.path], message: issue.message });
    }
    return;
  }
  if (source.type !== "matching") {
    context.addIssue({ code: "custom", path: ["source"], message: "Relation filters require matching destruction" });
    return;
  }
  // An equip relation currently links an Equip Spell to a monster. Neither endpoint is a Continuous card.
  if (requireEquipped && requireEquipSource || requireContinuousType && (requireEquipped || requireEquipSource))
    context.addIssue({ code: "custom", path: [requireContinuousType ? "requireContinuousType" : "requireEquipSource"],
      message: "Destruction requires incompatible card types or equip endpoints" });
  const path = ["source", "filter", "anyOf"];
  if (!source.filter.anyOf.length)
    context.addIssue({ code: "custom", path, message: "Missing public destruction scope" });
  source.filter.anyOf.forEach((branch, i) => {
    const visible = requireEquipped ? requiresFaceUpMonster(branch) :
      branch.allOf.some(p => p.type === "location" && !p.negated && p.zone === "spell_trap_zone") &&
      branch.allOf.some(excludesSetCards);
    if (!visible) context.addIssue({ code: "custom", path: [...path, i],
      message: requireEquipped ? "Expected face-up monsters" : "Expected face-up Spell/Trap Zone cards" });
  });
});

const fixedAmountSchema = z.number().int().positive();
const countScope = z.enum(["self", "opponent", "both"]);
const countFields = { scope: countScope, multiplier: fixedAmountSchema };
const lifePointAmountSchema = z.union([fixedAmountSchema, z.strictObject({
  type: z.literal("returned_to_hand_count"), recipient: countScope, multiplier: fixedAmountSchema,
}), z.strictObject({
  type: z.literal("removed_counter_count"), multiplier: fixedAmountSchema,
}), z.strictObject({
  type: z.literal("confirmed_count"), multiplier: fixedAmountSchema,
}), z.strictObject({
  type: z.enum(["face_up_effect_monster_count", "field_monster_count", "field_card_count", "field_spell_trap_count", "hand_count",
    "hand_and_field_card_count", "graveyard_card_count", "face_up_extra_pendulum_count", "banished_card_count", "graveyard_spell_count"]),
  ...countFields,
}), z.strictObject({
  type: z.enum(["counter_count", "counter_holder_count", "counter_qualified_card_count"]),
  ...countFields,
  counterType: counterTypeSchema,
  effectSource: z.enum(["only", "exclude"]).optional(),
}), z.strictObject({
  type: z.literal("face_up_non_token_normal_monster_count"),
  // The original declaration counts the controller's monsters when scope is omitted.
  scope: countScope.optional(),
  multiplier: fixedAmountSchema,
}), z.strictObject({
  type: z.literal("face_up_field_monster_count"),
  ...countFields,
  fieldId: cardFieldIdSchema,
}), z.strictObject({
  type: z.literal("face_up_attribute_monster_count"),
  ...countFields,
  attribute: monsterAttributeSchema,
}), z.strictObject({
  type: z.enum(["graveyard_monster_race_count", "face_up_race_monster_count"]),
  ...countFields,
  race: monsterRaceSchema,
}), z.strictObject({ type: z.literal("declaring_attacker_atk") })]);

const statResultAmount = z.strictObject({
  type: z.literal("stat_result"), axis: statAxisSchema, quantity: z.enum(["specified", "actual"]),
});

const damageActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("damage"),
  targetPlayer: z.strictObject({
    type: z.literal("player"),
    relativePlayer: z.enum(["self", "opponent"]),
  }),
  amount: z.union([lifePointAmountSchema, statResultAmount, z.strictObject({ type: z.literal("destroyed_atk_total") }),
    z.strictObject({ type: z.literal("destroyed_opponent_original_atk") }),
    z.strictObject({ type: z.literal("triggering_damage") })]),
});

const drawActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("draw"),
  source: effectCardSourceSchema.options[3].extend({
    player: z.strictObject({ type: z.literal("relative_player"), relativePlayer: z.enum(["self", "opponent"]) }),
  }),
  destination: effectCardDestinationSchema.options[1].extend({ zone: z.literal("hand") }),
}).superRefine((action, context) => {
  if (action.source.player.relativePlayer !== action.destination.relativePlayer) {
    context.addIssue({ code: "custom", message: "Draw source and destination must name the same player",
      path: ["destination", "relativePlayer"] });
  }
});

const sendToGraveFields = {
  ...resolutionDependencyFields,
  actionType: z.literal("send_to_grave"),
  resultID: effectResolutionResultIdSchema.optional(),
  activationRequirement: z.strictObject({
    type: z.literal("deck_has_at_least"), relativePlayer: z.literal("self"),
    count: z.number().int().positive(),
  }).optional(),
} as const;
const ownerGraveyardDestinationSchema = effectCardDestinationSchema.options[0].extend({ zone: z.literal("graveyard") });
const sendToGraveActionSchema = z.union([
  z.strictObject({
    ...sendToGraveFields,
    method: z.literal("tribute"),
    source: allFaceUpMonstersSchema,
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    ...sendToGraveFields,
    source: z.union([otherOwnFieldCardsSchema, effectCardSourceSchema.options[0]]),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    ...sendToGraveFields,
    method: z.literal("tribute").optional(),
    source: effectCardSourceSchema.options[1],
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    ...sendToGraveFields,
    source: ownDeckSurplusSchema,
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    ...sendToGraveFields,
    source: effectCardSourceSchema.options[3].extend({ count: z.number().int().positive(),
      player: effectCardSourceSchema.options[3].shape.player.options[0] }),
    destination: ownerGraveyardDestinationSchema,
    resolutionShortfall: z.literal("all_remaining"),
  }),
  z.strictObject({
    ...sendToGraveFields,
    source: effectCardSourceSchema.options[3].extend({ count: z.number().int().positive(),
      player: effectCardSourceSchema.options[3].shape.player.options[1] }),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({ ...sendToGraveFields,
    method: z.literal("discard").optional(),
    source: effectCardSourceSchema.options[2].extend({ project: z.literal("opposing_column").optional() }),
    destination: ownerGraveyardDestinationSchema,
  }),
]);

const payLifePointsActionSchema = z.strictObject({
  actionType: z.literal("pay_life_points"),
  payingPlayer: z.strictObject({
    type: z.literal("player"),
    relativePlayer: z.literal("self"),
  }),
  amount: z.union([
    z.number().int().positive(),
    z.strictObject({ type: z.literal("half") }),
    z.strictObject({ type: z.literal("remaining"), value: z.number().int().positive() }),
  ]),
});
const discardActionSchema = z.strictObject({
  actionType: z.literal("discard"),
  requiresGraveyard: z.literal(true).optional(),
  card: z.union([
    z.strictObject({ type: z.literal("effect_source") }),
    z.strictObject({
      type: z.literal("hand_selection"),
      costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"),
      count: z.union([z.number().int().positive(), z.strictObject({
        equalToTargetID: z.number().int().nonnegative(),
      })]),
      filter: discardFilterSchema,
    }),
  ]),
});
const banishSourceCostActionSchema = z.strictObject({
  actionType: z.literal("banish"),
  card: z.strictObject({ type: z.literal("effect_source") }),
  presentation: z.literal("face_up"),
});

const selectionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("target"),
    target: z.strictObject({
      targetID: z.number().int().nonnegative(),
      type: z.literal("cards"),
      count: z.strictObject({
        minimum: z.number().int().positive(),
        maximum: z.number().int().positive(),
      }).refine(({ minimum, maximum }) => minimum <= maximum, {
        message: "Target minimum count must not exceed maximum count",
      }),
      filter: contextualCardFilterSchema,
      exclude: z.strictObject({ type: z.literal("effect_source") }).optional(),
      binding: z.strictObject({ type: z.enum(["declaration_attacker", "battle_opponent"]) }).optional(),
    }).superRefine(checkTargetVisibility),
  }),
  z.strictObject({
    type: z.literal("choose_zone"),
    zone: z.literal("monster_zone"),
    relativePlayer: z.literal("self"),
  }),
  z.strictObject({
    type: z.literal("choose_position"),
    options: z.tuple([
      z.literal("attack"),
      z.literal("face_up_defense"),
    ]),
  }),
  z.strictObject({
    type: z.literal("choose_cards"),
    // Relative to the activator. The candidate filter keeps its original perspective.
    chooser: z.enum(["self", "opponent"]).optional(),
    zoneQuotas: z.array(z.strictObject({
      zones: z.array(cardZoneSchema).min(1).readonly(),
      minimum: z.int().nonnegative().optional(),
      maximum: z.int().nonnegative().optional(),
    }).refine(q => q.maximum === undefined ? q.minimum !== undefined : (q.minimum ?? 0) <= q.maximum,
      "Specify a consistent zone quota")).min(1).readonly().optional(),
    highestLevel: z.literal(true).optional(),
    sameName: z.literal(true).optional(),
    distinctNames: z.literal(true).optional(),
    // Take as many different names absent from the face-up field as can be revived.
    maximumDistinctRevival: z.literal(true).optional(),
    destroyedFewerThan: z.strictObject({
      resultID: effectResolutionResultIdSchema, count: z.number().int().positive(),
    }).optional(),
    excludeDestroyedNamesFrom: effectResolutionResultIdSchema.optional(),
    levelSumFromBanishID: effectResolutionResultIdSchema.optional(),
    requireOtherContinuousTrap: z.literal(true).optional(),
    lowerAtkThanSummoned: z.literal(true).optional(),
    compareTarget: z.strictObject({
      targetID: z.number().int().nonnegative(),
      sameAttack: z.literal(true).optional(),
      sameName: z.literal(true).optional(),
      differentName: z.literal(true).optional(),
    }).refine(c => (c.sameAttack || c.sameName || c.differentName) && !(c.sameName && c.differentName),
      "Specify a consistent comparison").optional(),
    // With an upper bound, count is the minimum required choice size.
    maximumBound: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("constant"), value: z.int().nonnegative() }),
      z.strictObject({ type: z.literal("empty_main_monster_zone_count"), scope: countScope }),
      z.strictObject({ type: z.literal("counter_qualified_card_count"), scope: countScope, counterType: counterTypeSchema }),
      z.strictObject({ type: z.literal("face_up_field_monster_count"), scope: countScope,
        fieldId: z.union([cardFieldIdSchema, fieldIdsSchema.min(1).readonly()]),
        effectSource: z.literal("exclude").optional() }),
    ]).optional(),
    selectionID: z.number().int().nonnegative(),
    count: z.int().nonnegative(),
    // count remains the activation minimum. Resolution uses the actual payment.
    countFromCostID: z.int().nonnegative().optional(),
    optional: z.boolean().optional(),
    resolutionShortfall: z.union([z.literal("no_selection"), z.strictObject({
      actionType: z.literal("send_to_grave"),
      source: z.strictObject({ type: z.literal("own_hand") }),
      destination: ownerGraveyardDestinationSchema,
    })]).optional(),
    disclosure: z.enum(["public", "selecting_player_only"]),
    revealCandidates: z.literal(true).optional(),
    revealSelected: z.literal(true).optional(),
    candidateRequirement: z.strictObject({
      type: z.literal("compatible_follow_up"), selectionID: z.number().int().nonnegative(),
      comparison: z.strictObject({ property: z.literal("atk"), operator: numericComparisonOperatorSchema }),
    }).optional(),
    numericBound: z.strictObject({
      property: z.literal("atk"), operator: numericComparisonOperatorSchema,
      value: z.strictObject({ type: z.literal("resolution_result_card_property"),
        resultID: effectResolutionResultIdSchema, property: z.literal("atk") }),
    }).optional(),
    candidateWindow: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("deck_top"), countSelectionID: z.number().int().nonnegative() }),
      z.strictObject({ type: z.literal("confirmed_opponent_hand") }),
      z.strictObject({ type: z.literal("confirmed_self_hand") }),
      z.strictObject({ type: z.literal("one_per_zone_random_hand") }),
      z.strictObject({ type: z.literal("fixed_deck_top"), count: z.int().positive(),
        reorderRemaining: z.literal(true).optional() }),
    ]).optional(),
    applicability: z.strictObject({
      type: z.literal("special_summon"),
      summonMethod: z.enum(["special_summon", "fusion_summon"]),
    }).optional(),
    source: effectCardSourceSchema.options[4].extend({ filter: choiceFilterSchema }),
    exclude: z.strictObject({ type: z.literal("effect_source") }).optional(),
  }).refine(s => s.maximumBound?.type !== "constant" || s.maximumBound.value >= s.count, {
    path: ["maximumBound"], message: "Maximum cannot be below the minimum count",
  }).refine(s => s.candidateWindow?.type !== "one_per_zone_random_hand" || !s.distinctNames, {
    path: ["distinctNames"],
    message: "one_per_zone_random_hand cannot enforce distinctNames without exposing hidden name conflicts",
  }).refine(s => s.candidateWindow?.type !== "one_per_zone_random_hand" ||
    (s.count === 3 && s.optional && !s.maximumBound && !s.revealCandidates && !s.sameName &&
      s.source.filter.anyOf.every(({ allOf }) => {
        const locations = allOf.filter(p => p.type === "location");
        const location = locations[0];
        if (locations.length !== 1 || !location || location.negated || location.relativePlayer !== "opponent") return false;
        // Only the graveyard is public. Filtering hidden cards could leak their properties through the options.
        return location.zone === "graveyard" ||
          (allOf.length === 1 && ["hand", "monster_zone", "spell_trap_zone", "field_zone"].includes(location.zone));
      })),
    "Per-zone selection requires optional opponent slots with additional filters only in the graveyard",
  ).refine((selection) => !(selection.optional && selection.resolutionShortfall !== undefined), {
    message: "Optional choices cannot also declare a resolution shortfall",
  }),
  z.strictObject({
    type: z.literal("choose_player"),
    selectionID: z.number().int().nonnegative(),
    relativePlayers: z.array(z.enum(["self", "opponent"])).min(1)
      .refine(players => new Set(players).size === players.length, "Duplicate relative player").readonly(),
    condition: z.strictObject({
      type: z.literal("deck_has_at_least"), count: z.number().int().positive(),
    }),
  }),
  z.strictObject({
    type: z.literal("choose_number"),
    // Without a matching face-up card only the minimum (default branch) is available.
    alternativesIfFaceUp: contextualCardFilterSchema.optional(),
    // Zero declines. Each positive ifNumber value is also its minimum live count.
    branchesByFaceUpCount: contextualCardFilterSchema.optional(),
    selectionID: z.number().int().nonnegative(),
    minimum: z.number().int().nonnegative(),
    maximum: z.number().int().positive(),
    maximumBound: z.strictObject({
      type: z.literal("deck_size"),
      relativePlayer: z.enum(["self", "opponent"]),
    }).optional(),
  }).refine(({ minimum, maximum }) => minimum <= maximum, {
    message: "Number-selection minimum must not exceed maximum",
  }).refine(s => !s.branchesByFaceUpCount || s.minimum === 0, {
    message: "A threshold choice needs zero for declining",
  }),
]);

/** The opponent samples one instance from the controller's entire hand. */
export const randomHandDiscardActionSchema = z.strictObject({
  actionType: z.literal("random_hand_discard"),
  relativePlayer: z.enum(["self", "opponent"]).optional(),
  resultID: effectResolutionResultIdSchema,
  requires: z.never().optional(),
});

const summonDependency = z.union([effectResolutionDependencySchema, discardedDifferentNameSchema]).optional();
const selectionActionSchema = z.strictObject({
  requires: z.union([effectResolutionDependencySchema, discardedDifferentNameSchema, dieResultSchema]).optional(),
  actionType: z.literal("selection"),
  selection: selectionSchema,
});

const summonStatAxis = statAxisSchema.or(z.literal("both"));
const specialSummonActionSchema = z.strictObject({
  asGeminiSummoned: z.literal(true).optional(),
  lowerTargetLevel: z.strictObject({
    targetID: z.number().int().nonnegative(),
    amount: z.number().int().positive(),
  }).optional(),
  gainLevelFromCostID: z.number().int().nonnegative().optional(),
  banishOnLeave: z.literal(true).optional(),
  negateEffects: z.literal(true).optional(),
  cannotAttack: summonAttackBanSchema.optional(),
  destroyAtEndPhase: z.literal(true).optional(),
  protectTargetWhileFaceUp: z.number().int().nonnegative().optional(),
  destroyTargetThisEndPhase: z.number().int().nonnegative().optional(),
  simultaneousFromGraveyard: z.strictObject({
    levelGain: z.int().positive().optional(),
    destroyTogetherThisTurn: z.enum(["destroy", "destroy_and_damage_self_by_atk"]).optional(),
  }).optional(),
  linkDestruction: z.literal(true).optional(),
  simultaneousFromHandAndGraveyard: z.strictObject({ sameLevel: z.literal(true),
    xyzSelectionID: z.int().nonnegative().optional() }).optional(),
  simultaneousFromHand: z.strictObject({ returnToDeckThisTurn: z.literal(true).optional() }).optional(),
  simultaneousFromDeck: z.strictObject({
    destroyTogetherThisTurn: z.literal(true).optional(),
    includeSourceFromHand: z.literal(true).optional(),
  }).optional(),
  statChange: z.union([
    z.strictObject({ axis: summonStatAxis, operation: z.literal("add"), amount: z.number().int().positive(),
      ifReturnedCost: z.strictObject({ costID: z.number().int().nonnegative(), attribute: monsterAttributeSchema }) }),
    z.strictObject({ axis: summonStatAxis, operation: z.enum(["halve_current", "double_current"]) }),
    z.strictObject({ axis: summonStatAxis, operation: z.literal("set_current"), amount: z.number().int().nonnegative() }),
  ]).optional(),
  requires: summonDependency,
  actionType: z.literal("special_summon"),
  ignoreNormalSummonableMonsterConditions: z.literal(true).optional(),
  ignoreFusionRevivalConditions: z.literal(true).optional(),
  ignoreRitualRevivalConditions: z.literal(true).optional(),
  resultID: effectResolutionResultIdSchema.optional(),
  summonMethod: z.enum(["special_summon", "fusion_summon"]).optional(),
  destination: effectCardDestinationSchema.options[1].extend({ relativePlayer: z.literal("self"), zone: z.literal("monster_zone") }),
  source: z.discriminatedUnion("type", [
    synchroMaterialGroupSourceSchema,
    triggeringDestroyedMonsterSourceSchema,
    z.strictObject({ type: z.literal("effect_source") }),
    z.strictObject({
      type: z.literal("target"),
      targetID: z.number().int().nonnegative(),
    }),
    z.strictObject({
      type: z.literal("selection"),
      selectionID: z.number().int().nonnegative(),
    }),
  ]),
  steps: z.tuple([
    z.strictObject({
      stepType: z.literal("choose_zone"),
      zone: z.literal("monster_zone"),
      relativePlayer: z.literal("self"),
    }),
    z.strictObject({
      stepType: z.literal("choose_position"),
      options: z.union([
        z.tuple([z.literal("attack"), z.literal("face_up_defense")]),
        z.tuple([z.literal("face_up_defense")]),
        z.tuple([z.literal("attack")]),
      ]),
    }),
    z.strictObject({
      stepType: z.literal("special_summon"),
    }),
  ]),
});

const addToHandActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("add_to_hand"),
  prohibitAddedCardEffectsUntilTurnEnd: z.literal(true).optional(),
  resultID: effectResolutionResultIdSchema.optional(),
  source: effectCardSourceSchema.options[2],
  destination: effectCardDestinationSchema.options[1].extend({ zone: z.literal("hand") }),
});

const returnToOwnerHandActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("return_to_owner_hand"),
  requiredTargetController: z.enum(["self", "opponent"]).optional(),
  requiredTargetPosition: z.literal("face_up").optional(),
  resultID: effectResolutionResultIdSchema.optional(),
  sourceRequirement: z.literal("current_monster_zone").optional(),
  source: z.union([effectCardSourceSchema.options[0], effectCardSourceSchema.options[1],
    z.strictObject({ type: z.literal("matching"), filter: contextualCardFilterSchema }).superRefine(checkTargetVisibility), triggeringAttackerSourceSchema, triggeringBattleOpponentSourceSchema]),
  destination: effectCardDestinationSchema.options[0].extend({ zone: z.literal("hand") }),
});

const returnToOwnerGraveyardActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("return_to_owner_graveyard"),
  source: effectCardSourceSchema.options[1],
  destination: ownerGraveyardDestinationSchema,
});

const returnToOwnerDeckActionSchema = z.strictObject({
  ...resolutionDependencyFields,
  actionType: z.literal("return_to_owner_deck"),
  resultID: effectResolutionResultIdSchema.optional(),
  resultIncludesExtraDeck: z.literal(true).optional(),
  source: z.union([
    effectCardSourceSchema.options[0],
    effectCardSourceSchema.options[1].extend({ requireAll: z.literal(true).optional() }),
    effectCardSourceSchema.options[2],
  ]),
  destination: z.strictObject({ type: z.literal("owner_deck"), placement: z.enum(["top", "bottom"]).optional() }),
  activationRequirement: z.literal("target_exists_before_cost").optional(),
}).refine(action => (action.source.type === "target") === (action.activationRequirement !== undefined),
  { message: "Only a targeted return requires target existence before cost", path: ["activationRequirement"] });

const banishActionSchema = z.strictObject({
  reserveZoneUntilReturn: z.union([z.literal(true), z.literal("next_self_standby")]).optional(),
  returnImmediately: z.literal(true).optional(),
  returnAtEndPhase: z.literal(true).optional(),
  ...resolutionDependencyFields,
  actionType: z.literal("banish"),
  returnAtBattlePhaseEnd: z.literal(true).optional(),
  resultID: effectResolutionResultIdSchema.optional(),
  acquireNameAndEffectsUntilEndPhase: z.literal(true).optional(),
  thenBanishSameNameFrom: z.literal("opponent_hand_and_deck").optional(),
  destination: effectCardDestinationSchema.options[0].extend({ zone: z.literal("banished") }),
  source: z.discriminatedUnion("type", [
    triggeringSummonsSourceSchema,
    opponentFieldSurplusSchema,
    z.strictObject({ type: z.literal("effect_source"), requireFaceUp: z.literal(true).optional() }),
    z.strictObject({
      type: z.literal("target"),
      requireAll: z.literal(true).optional(),
      withMonsterSource: z.literal(true).optional(),
      withGraveyardSource: z.literal(true).optional(),
      targetID: z.number().int().nonnegative(),
    }),
    z.strictObject({
      type: z.literal("selection"),
      selectionID: z.number().int().nonnegative(),
    }),
  ]),
  presentation: z.enum(["face_up", "face_down"]).optional().transform(
    (presentation) => presentation ?? "face_up",
  ),
});

const targetBattlePositionActionSchema = z.strictObject({
  resultID: effectResolutionResultIdSchema.optional(),
  ...resolutionDependencyFields,
  actionType: z.literal("set_battle_position"),
  targets: z.strictObject({
    type: z.literal("target"),
    targetID: z.number().int().nonnegative(),
  }),
  requiredTargetPosition: z.literal("face_up").optional(),
  position: z.enum(["attack", "face_up_defense", "face_down_defense", "toggle"]),
});

const setBattlePositionActionSchema = z.union([
  targetBattlePositionActionSchema,
  z.strictObject({
    ...resolutionDependencyFields,
    actionType: z.literal("set_battle_position"),
    scope: z.literal("all_face_down_monsters"),
    position: z.enum(["attack", "face_up_defense"]),
    suppressFlipTriggers: z.boolean().optional(),
    allowEmpty: z.boolean().optional(),
  }),
  z.strictObject({
    ...resolutionDependencyFields,
    actionType: z.literal("set_battle_position"),
    scope: z.enum(["self_face_up_monsters", "opponent_face_up_monsters", "all_face_up_monsters",
      "opponent_face_up_defense_monsters", "all_face_up_attack_monsters"]),
    filter: contextualCardFilterSchema.optional(),
    position: z.enum(["toggle", "attack", "face_up_defense"]),
  }),
  z.strictObject({
    ...resolutionDependencyFields,
    actionType: z.literal("set_battle_position"),
    source: z.strictObject({ type: z.literal("effect_source") }),
    position: z.literal("face_up_defense"),
  }),
]);

const monsterTributeCostSchema = z.strictObject({
  actionType: z.literal("tribute"),
  card: z.strictObject({ type: z.literal("monster_zone_selection"), costID: z.number().int().nonnegative(),
    count: z.union([z.literal(1), z.literal(2)]), normalSummoned: z.literal(true).optional(), faceUpMinLevel: monsterLevelSchema.optional(),
    faceUpLevel: monsterLevelSchema.optional(), trait: monsterTraitSchema.optional(),
    attribute: monsterAttributeSchema.optional(), race: monsterRaceSchema.optional(), nonTokenNormal: z.literal(true).optional(),
    atkMax: monsterStatSchema.optional(),
    faceUpOnly: z.literal(true).optional(), faceUpDefinitionId: cardDefinitionIdSchema.optional(),
    fieldId: cardFieldIdSchema.optional(), excludeSource: z.literal(true).optional(),
    excludeSourceDefinition: z.literal(true).optional() }),
});

const revealSourceCostSchema = z.strictObject({ actionType: z.literal("reveal"),
  card: z.strictObject({ type: z.literal("effect_source") }) });

const deckTopCostCardSchema = z.strictObject({
  type: z.literal("deck_top"), relativePlayer: z.literal("self"), count: z.number().int().positive(),
});

const costActionSchema = z.union([
  monsterTributeCostSchema,
  z.strictObject({
    actionType: z.literal("send_to_grave"),
    card: z.strictObject({
      type: z.literal("deck_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1), filter: contextualCardFilterSchema,
    }),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({ actionType: z.literal("tribute"), card: z.strictObject({ type: z.literal("effect_source") }) }),
  z.strictObject({ actionType: z.literal("tribute"), card: equippedMonsterSourceSchema }),
  revealSourceCostSchema,
  z.strictObject({ actionType: z.literal("reveal"),
    card: z.strictObject({ type: z.literal("hand_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1), filter: contextualCardFilterSchema }),
  }),
  payLifePointsActionSchema,
  z.strictObject({ actionType: z.literal("remove_counter"),
    card: z.strictObject({ type: z.literal("counter_scope"), costID: z.number().int().nonnegative(), scope: countScope }),
    counterType: counterTypeSchema, amount: z.literal("all") }),
  z.strictObject({ actionType: z.literal("remove_counter"),
    card: z.strictObject({ type: z.literal("counter_selection"), costID: z.number().int().nonnegative(), scope: countScope }),
    counterType: counterTypeSchema, amount: counterAmountSchema }),
  z.strictObject({ actionType: z.literal("remove_counter"), card: z.strictObject({ type: z.literal("effect_source") }),
    counterType: counterTypeSchema, amount: counterAmountSchema }),
  discardActionSchema,
  spellTrapSendToGraveCostSchema,
  z.strictObject({
    actionType: z.literal("send_to_grave"),
    card: z.strictObject({
      type: z.literal("hand_or_field_selection"),
      costID: z.number().int().nonnegative(), relativePlayer: z.literal("self"),
      count: z.literal([1, "up_to_opponent_effect_monsters"]),
    }).or(z.strictObject({
      type: z.literal("controlled_monster_selection"),
      costID: z.number().int().nonnegative(), relativePlayer: z.literal("self"), count: z.literal(1),
    })),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    actionType: z.literal("send_to_grave"),
    card: z.strictObject({ type: z.literal("xyz_material_selection"), host: z.literal("effect_source").optional(), costID: z.number().int().nonnegative(), count: z.literal(1) }),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({
    actionType: z.literal("send_to_grave"),
    card: z.strictObject({
      type: z.literal("hand_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1), cardType: z.enum(["monster", "spell", "any"]),
      race: monsterRaceSchema.optional(), withSource: z.literal(true).optional(),
    }).refine(card => !card.race || card.cardType === "monster", "Race requires a monster payment"),
    destination: ownerGraveyardDestinationSchema,
  }),
  z.strictObject({ actionType: z.literal("send_to_grave"),
    card: z.strictObject({ type: z.literal("effect_source") }),
    destination: ownerGraveyardDestinationSchema }),
  z.strictObject({ actionType: z.literal("send_to_grave"),
    card: deckTopCostCardSchema, destination: ownerGraveyardDestinationSchema }),
  z.strictObject({
    actionType: z.literal("return_to_owner_hand"),
    card: z.strictObject({
      type: z.literal("controlled_monster_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1),
    }).or(z.strictObject({
      type: z.literal("face_up_field_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1), monsterOnly: z.literal(true).optional(),
    })),
  }),
  z.strictObject({
    actionType: z.literal("return_to_owner_deck"),
    card: z.strictObject({
      type: z.literal("hand_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.literal(1),
    }),
    destination: z.strictObject({ type: z.literal("owner_deck"), placement: z.literal("top") }),
  }),
  banishSourceCostActionSchema,
  z.strictObject({
    actionType: z.literal("banish"),
    card: z.strictObject({
      type: z.literal("hand_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.number().int().positive(),
      cardType: z.literal("monster"), race: monsterRaceSchema.optional(), attribute: monsterAttributeSchema.optional(),
    }),
    presentation: z.literal("face_up"),
  }),
  z.strictObject({
    actionType: z.literal("banish"),
    card: z.strictObject({
      type: z.literal("graveyard_selection"), costID: z.number().int().nonnegative(),
      relativePlayer: z.literal("self"), count: z.number().int().positive(),
      // count and filters apply to the chosen cards in addition to the source.
      withSource: z.literal(true).optional(),
      currentNameIds: z.array(cardDefinitionIdSchema).min(1).readonly().optional(),
      fieldId: cardFieldIdSchema.optional(),
      cardTypes: z.array(z.enum(["monster", "spell", "trap"])).min(1).readonly().optional(),
      attribute: monsterAttributeSchema.optional(),
      race: monsterRaceSchema.optional(), excludeSource: z.literal(true).optional(),
    }),
    presentation: z.literal("face_up"),
  }),
  z.strictObject({
    actionType: z.literal("banish"),
    card: deckTopCostCardSchema,
    presentation: z.literal("face_down"),
  }),
]);

const activationActionSchema = z.strictObject({
  actionType: z.literal("selection"),
  selection: z.strictObject({
    type: z.literal("target"),
    target: z.strictObject({
      distribution: z.enum(["one_per_controller", "includes_self"]).optional(),
      limitBy: z.enum(["synchro_non_tuner_count", "fusion_hand_material_count"]).optional(),
      sameLevel: z.literal(true).optional(),
      sameLevelAsHandCostID: z.int().nonnegative().optional(),
      targetID: z.number().int().nonnegative(),
      type: z.literal("cards"),
      count: z.strictObject({
        minimum: z.number().int().positive(),
        maximum: z.number().int().positive(),
      }).refine(({ minimum, maximum }) => minimum <= maximum, {
        message: "Target minimum count must not exceed maximum count",
      }),
      filter: contextualCardFilterSchema,
      exclude: z.strictObject({ type: z.literal("effect_source") }).optional(),
      binding: z.strictObject({ type: z.enum(["declaration_attacker", "battle_opponent"]) }).optional(),
    }).superRefine(checkTargetVisibility),
  }),
});

export const fusionMaterialZones = {
  hand: ["hand"],
  hand_or_field: ["hand", "monster_zone"],
  hand_field_or_deck: ["hand", "monster_zone", "deck"],
  both_fields: ["monster_zone"],
  field_or_graveyard: ["monster_zone", "graveyard"],
  banished: ["banished"],
} as const;

const handFusionActionSchema = z.strictObject({
  actionType: z.literal("fusion_summon_with_materials"),
  gainOriginalAtk: z.literal(true).optional(),
  materialSource: z.enum(["hand", "hand_or_field", "hand_field_or_deck", "field_or_graveyard", "banished", "both_fields"]),
  materialDestination: z.enum(["banished", "deck"]).optional(),
  optional: z.literal(true).optional(),
  requireOpponentMonster: z.literal(true).optional(),
  fusionMonsterFieldId: cardFieldIdSchema.optional(),
  fusionMonsterRaces: z.array(monsterRaceSchema).min(1).readonly().optional(),
  fusionMonsterAttributes: z.array(monsterAttributeSchema).min(1).readonly().optional(),
  requiresSynchroMaterial: z.literal(true).optional(),
  requires: summonDependency,
  resultID: effectResolutionResultIdSchema.optional(),
}).refine(action => action.materialSource !== "field_or_graveyard" || action.materialDestination !== undefined,
  { path: ["materialDestination"], message: "Graveyard materials need a destination outside the Graveyard" })
  .refine(action => action.materialSource !== "hand_field_or_deck" || action.materialDestination !== "deck",
    { path: ["materialDestination"], message: "Deck materials must leave the Deck" })
  .refine(action => action.materialSource !== "banished" || action.materialDestination !== "banished",
    { path: ["materialDestination"], message: "Banished materials must leave banishment" });

const ritualSummonActionSchema = z.strictObject({
  actionType: z.literal("ritual_summon"),
  ritualMonsterSource: z.enum(["hand", "hand_or_graveyard"]).optional(),
  ritualMonsterFilter: z.strictObject({
    cardIds: z.array(cardDefinitionIdSchema).min(1)
      .refine(ids => new Set(ids).size === ids.length, "Duplicate Ritual Monster ID").readonly().optional(),
    attribute: monsterAttributeSchema.optional(),
    race: monsterRaceSchema.optional(),
    trait: monsterTraitSchema.optional(),
  }).refine(filter => filter.cardIds !== undefined || filter.attribute !== undefined ||
    filter.race !== undefined || filter.trait !== undefined,
    "Expected at least one Ritual Monster condition").optional(),
  ritualMaterialSource: z.enum(["field", "hand_or_field", "deck"]).optional(),
  ritualMaterialFilter: z.strictObject({
    attribute: monsterAttributeSchema.optional(),
    race: monsterRaceSchema.optional(),
    trait: z.literal("normal").optional(),
  }).refine(filter => filter.attribute !== undefined || filter.race !== undefined || filter.trait !== undefined,
    "Expected at least one Ritual Material condition").optional(),
  levelRequirement: z.enum(["at_least", "exact"]).optional(),
  requires: summonDependency,
  resultID: effectResolutionResultIdSchema.optional(),
});

const targetSourceSchema = z.strictObject({ type: z.literal("target"), targetID: z.number().int().nonnegative() });
const targetOrSelfSchema = z.union([targetSourceSchema, z.strictObject({ type: z.literal("effect_source") })]);
const whileFaceUp = z.strictObject({ type: z.literal("while_face_up") });
const untilTurnEnd = z.strictObject({ type: z.literal("until_turn_end") });
const otherAxisAmount = z.strictObject({
  type: z.literal("other_axis"), purpose: z.enum(["current", "original"]),
});
const targetStatAmount = otherAxisAmount.extend({
  type: z.literal("target_stat"), targetID: targetSourceSchema.shape.targetID, axis: statAxisSchema,
});
const statAction = {
  resultID: effectResolutionResultIdSchema.optional(),
  actionType: z.literal("modify_monster_stat"),
  source: targetOrSelfSchema.or(effectCardSourceSchema.options[2]).or(z.strictObject({ type: z.literal("controller_battle_monster") }))
    .or(z.strictObject({ type: z.literal("declared_attack_target") }))
    .or(z.strictObject({ type: z.literal("counter_payment_hosts"), costID: z.number().int().nonnegative() }))
    .or(z.strictObject({ type: z.literal("opponent_face_up_monsters") })).or(triggeringSummonsSourceSchema),
  ...resolutionDependencyFields,
  lifetime: z.union([untilTurnEnd, whileFaceUp,
    z.strictObject({ type: z.literal("until_calculation_end") }),
    z.strictObject({ type: z.literal("until_damage_step_end") }),
    z.strictObject({ type: z.literal("until_phase"), phase: rulesetPhaseSchema, boundary: z.enum(["start", "end"]),
      relativePlayer: z.enum(["self", "opponent"]) })]),
};

// Dispatch single-shape actions by their literal tag. The remaining actions
// share a tag across strict variants and still need full union matching.
const singleShapeResolutionActionSchema = z.discriminatedUnion("actionType", [
  z.strictObject({ actionType: z.literal("raise_level"), source: targetSourceSchema,
    amount: z.int().positive(), lifetime: z.union([untilTurnEnd, z.strictObject({ type: z.literal("permanent") })]),
    ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("lower_level"), source: effectCardSourceSchema.options[2],
    amount: z.int().positive(), lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_self_declared_attribute"), lifetime: untilTurnEnd,
    ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_self_level_from_grave_target"), source: targetSourceSchema,
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_level_from_die"), source: targetSourceSchema,
    lifetime: untilTurnEnd, requires: dieResultSchema }),
  z.strictObject({ actionType: z.literal("grant_destruction_protection"), source: targetSourceSchema,
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_other_effect_immunity"), source: targetSourceSchema,
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_spell_trap_immunity"), source: targetSourceSchema,
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_banish_on_leave"), duration: z.literal("this_turn").optional(), source: targetSourceSchema, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_double_attack"), source: targetSourceSchema,
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_attack_limit_from_revealed_tuners"),
    count: z.int().positive(), lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_attacking_atk"), source: z.strictObject({ type: z.literal("effect_source") }),
    delta: attackingAtkSchema, lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_direct_attack"), source: z.strictObject({ type: z.literal("effect_source") }),
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_spell_trap"),
    destinationPlayer: z.enum(["self", "opponent"]).optional(),
    optional: z.strictObject({ selectionID: z.int().nonnegative() }), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_trap_monster_effects"), source: targetSourceSchema,
    ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_column_spell_trap_effects"),
    requireSetActivation: z.literal(true).optional(), lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("banish_declared_name_and_negate"),
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_other_field_activated_trap_effects"),
    lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_targeting_monster_effects"),
    source: targetSourceSchema, lifetime: untilTurnEnd, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_card_effects"), source: targetSourceSchema,
    lifetime: untilTurnEnd, resultID: effectResolutionResultIdSchema.optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_monster_effects"),
    source: z.union([targetSourceSchema, effectCardSourceSchema.options[2]]),
    lifetime: z.union([whileFaceUp, untilTurnEnd.extend({ canOverlapLinkedNegation: z.literal(true).optional() }),
      z.strictObject({ type: z.literal("while_targeted"),
        cannotAttack: z.literal(true).optional(), destroySourceWhenDestroyed: z.literal(true).optional() })]),
    resultID: effectResolutionResultIdSchema.optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("exchange_control"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("equip_self_to_target"), source: targetSourceSchema,
    atk: z.number().int().optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("equip_to_self"), source: targetSourceSchema, allowMultiple: z.literal(true).optional(),
    atk: z.number().int().optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("gain_control"), source: z.union([targetSourceSchema, effectCardSourceSchema.options[2]]),
    requiredTargetPosition: z.literal("face_up").optional(),
    optional: z.strictObject({ selectionID: z.int().nonnegative(), minimumGraveyardSpells: z.int().positive().optional() }).optional(),
    restrictions: controlRestrictions.optional(),
    lifetime: z.union([controlLifetime, z.strictObject({ type: z.literal("permanent") })]), ...resolutionDependencyFields })
    .refine(a => !a.restrictions || a.lifetime.type !== "permanent", "Control restrictions require a return deadline"),
  z.strictObject({ actionType: z.literal("redirect_battle_opponent_to_deck"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("grant_follow_up_attack"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("protect_battle_pair"),
    preventDamageTo: z.enum(["self", "opponent"]).optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("compare_original_stats"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("remove_source_counters"), counterType: counterTypeSchema,
    quantity: z.union([z.literal("all"), z.strictObject({ exact: counterAmountSchema }),
      z.strictObject({ upTo: counterAmountSchema })]),
    resultID: effectResolutionResultIdSchema.optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_in_pendulum_zone"), source: targetSourceSchema, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_face_up_from_deck"), resultID: effectResolutionResultIdSchema.optional(),
    source: effectCardSourceSchema.options[2], ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("set_from_deck"), resultID: effectResolutionResultIdSchema.optional(),
    source: effectCardSourceSchema.options[2], ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_in_source_pendulum_zone"),
    source: effectCardSourceSchema.options[2], ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("replace_field_and_transfer_counters"),
    source: effectCardSourceSchema.options[2], counterType: counterTypeSchema, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("remove_all_counters"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("apply_player_influence"),
    targetPlayer: z.strictObject({ type: z.literal("relative_player"), relativePlayer: z.enum(["self", "opponent"]) }),
    operation: effectPlayerInfluenceOperationSchema, lifetime: z.strictObject({ type: influenceDurationSchema }),
    ...resolutionDependencyFields,
  }),
  z.strictObject({ actionType: z.literal("end_battle_phase"), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_attack"), targetID: targetSourceSchema.shape.targetID.optional(),
    resultID: effectResolutionResultIdSchema.optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("negate_activation"),
    requireNextDecrease: z.literal(true).optional(),
    resultID: effectResolutionResultIdSchema.optional(),
    effect: z.strictObject({ type: z.literal("responded_effect") }),
    ...resolutionDependencyFields,
  }),
  z.strictObject({ actionType: z.literal("redirect_single_target_to_self"),
    fieldId: cardFieldIdSchema.optional(), requires: z.never().optional() }),
  z.strictObject({ actionType: z.literal("negate_effect"),
    effect: z.strictObject({ type: z.literal("responded_effect") }),
    requires: z.never().optional(),
  }),
  z.strictObject({ actionType: z.literal("recover_life_points"), amount: lifePointAmountSchema,
    atEndPhase: z.enum(["mandatory", "optional"]).optional(),
    resultID: effectResolutionResultIdSchema.optional(),
    ...resolutionDependencyFields,
    targetPlayer: z.strictObject({
      type: z.literal("player"),
      relativePlayer: z.enum(["self", "opponent"]),
    }) }),
  z.strictObject({ actionType: z.literal("confirm_cards"), resultID: effectResolutionResultIdSchema,
    filter: cardFilterTemplateSchema.refine(filter => filter.anyOf.every(branch => branch.allOf.some(c =>
      c.type === "location" && !c.negated && (c.zone === "hand" || c.zone === "graveyard"))),
    "Each confirmation branch must specify a hand or graveyard"),
    ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("discard_all_hands"), resultID: effectResolutionResultIdSchema,
    requires: z.never().optional() }),
  z.strictObject({ actionType: z.literal("optional_draw_per_destruction"),
    selectionID: z.int().nonnegative(), requires: effectResolutionDependencySchema }),
  z.strictObject({ actionType: z.literal("draw_to_hand_size"), players: z.enum(["self", "opponent", "both"]),
    handSize: z.int().positive(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("draw_per_discard"), requires: effectResolutionDependencySchema }),
  z.strictObject({ actionType: z.literal("roll_die"), resultID: effectResolutionResultIdSchema,
    ...resolutionDependencyFields }),
  randomHandDiscardActionSchema,
  selectionActionSchema,
  destroyActionSchema,
  damageActionSchema,
  drawActionSchema,
  z.strictObject({
    actionType: z.literal("summon_token"),
    definitionId: cardDefinitionIdSchema,
    ...resolutionDependencyFields,
    relativePlayer: z.enum(["self", "opponent"]).optional(),
    atkAndDef: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("triggering_damage") }),
      z.strictObject({ type: z.literal("tribute_result"), resultID: effectResolutionResultIdSchema }),
    ]),
  }),
  z.strictObject({
    actionType: z.literal("summon_token_pair"),
    noTributeSummonOnCreationTurn: z.literal(true).optional(),
    requires: z.never().optional(),
    definitionId: cardDefinitionIdSchema,
    position: z.enum(["attack", "face_up_defense"]),
  }),
  z.strictObject({
    actionType: z.literal("summon_namesakes"),
    groups: z.array(z.strictObject({
      relativePlayer: z.enum(["self", "opponent"]),
      reference: z.enum(["triggering_summon", "choose_face_up"]),
      position: z.enum(["attack", "face_up_defense", "face_up"]),
    })).min(1).max(2).refine(groups => new Set(groups.map(g => g.relativePlayer)).size === groups.length),
    requires: z.never().optional(),
  }),
  specialSummonActionSchema,
  ritualSummonActionSchema,
  handFusionActionSchema,
  addToHandActionSchema,
  returnToOwnerHandActionSchema,
  returnToOwnerDeckActionSchema,
  returnToOwnerGraveyardActionSchema,
  banishActionSchema,
]);

const placementBenefits = {
  grantDestructionReplacement: z.literal(true).optional(),
  setLevelWhilePresent: z.strictObject({ minimumLevel: z.int().positive(), level: z.int().positive() }).optional(),
};
const placementQuantitySchema = counterAmountSchema.or(z.strictObject({
  type: z.literal("destroyed_count"), resultID: effectResolutionResultIdSchema,
}));

const resolutionActionSchema = z.union([
  z.strictObject({ actionType: z.literal("return_banished_by_source"), ...resolutionDependencyFields }),
  singleShapeResolutionActionSchema,
  z.strictObject({ actionType: z.literal("fusion_summon_revealed_name"), linkDestruction: z.literal(true).optional(), ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("reveal_fusion_send_materials"), ...resolutionDependencyFields }),
  sendToGraveActionSchema,
  setBattlePositionActionSchema,
  z.strictObject({ actionType: z.literal("move_to_adjacent_main_zone"), source: targetSourceSchema,
    ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_counter"),
    source: z.strictObject({ type: z.literal("own_monsters") }),
    counterType: counterTypeSchema.or(z.strictObject({ type: z.literal("recipient_use") })),
    ...placementBenefits,
    amount: placementQuantitySchema, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_counter"),
    source: triggeringBattleOpponentSourceSchema, limit: counterAmountSchema.optional(),
    ...placementBenefits,
    counterType: counterTypeSchema, amount: placementQuantitySchema, ...resolutionDependencyFields }),
  z.strictObject({ actionType: z.literal("place_counter"),
    source: targetOrSelfSchema.or(z.strictObject({ type: z.literal("summoned_monster") })),
    ...placementBenefits,
    counterType: counterTypeSchema, amount: placementQuantitySchema, ...resolutionDependencyFields }),
  z.strictObject({ ...statAction, axis: z.literal("both"), operation: z.literal("add"),
    fullDecrease: z.enum(["resolution", "both"]), amount: z.number().int().negative() }),
  z.strictObject({ ...statAction, axis: statAxisSchema, operation: z.literal("add"),
    fullDecrease: z.enum(["activation", "resolution", "both"]).optional(),
    amount: z.union([z.number().int().refine(amount => amount !== 0, "Stat change must be nonzero"),
      otherAxisAmount.extend({ subtract: z.boolean().optional() }), targetStatAmount.extend({ subtract: z.boolean().optional() }),
      statResultAmount.extend({ subtract: z.boolean().optional() }),
      z.strictObject({ type: z.literal("battle_opponent_atk") }),
      z.strictObject({ type: z.literal("other_member_atk_sum"), fieldId: cardFieldIdSchema }),
      z.strictObject({ type: z.literal("controller_atk_sum"), maxLevel: z.number().int().positive() })]) }),
  z.strictObject({ ...statAction, source: z.strictObject({ type: z.literal("battle_pair") }),
    axis: z.literal("atk"), operation: z.literal("set_current"), amount: z.strictObject({ type: z.literal("battle_opponent_atk") }) }),
  z.strictObject({ ...statAction, axis: statAxisSchema, operation: z.literal("set_original"), amount: monsterStatSchema }),
  z.strictObject({ ...statAction, axis: z.literal("both"), operation: z.literal("set_current"), amount: monsterStatSchema }),
  z.strictObject({ ...statAction, axis: statAxisSchema, operation: z.literal("set_current"),
    amount: z.union([z.number().int().nonnegative(), otherAxisAmount, targetStatAmount, statResultAmount, z.strictObject({ type: z.literal("effect_source_atk") })]) }),
  z.strictObject({ ...statAction, axis: statAxisSchema, operation: z.enum(["halve_current", "double_current"]) }),
  z.strictObject({ ...statAction, axis: z.literal("both"), operation: z.enum(["halve_current", "swap_current"]) }),
  z.strictObject({ ...statAction, axis: z.literal("atk"), operation: z.literal("halve_original"), lifetime: untilTurnEnd }),
]);

// Extended shapes retain interface names. Export them so consumers can also
// emit declarations for inferred values such as spellEffectSchema.shape.cost.
export interface ResolutionActionUnion extends z.ZodUnion<typeof resolutionActionSchema.options> {}
const segmentBase = z.strictObject({
  ifNumber: z.strictObject({ selectionID: z.int().nonnegative(), value: z.int().nonnegative() }).optional(),
  actions: z.array<ResolutionActionUnion>(resolutionActionSchema).min(1).readonly(),
  simultaneousActions: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).readonly().optional(),
});

const resolutionSegmentSchema = segmentBase.superRefine((segment, context) => {
  if (!segment.simultaneousActions) return;
  const [first, last] = segment.simultaneousActions;
  if (first >= last || last >= segment.actions.length)
    context.addIssue({ code: "custom", path: ["simultaneousActions"],
      message: "Expected an increasing inclusive range within this segment" });
});

export interface ResolutionSegmentObject extends z.ZodObject<typeof resolutionSegmentSchema.shape, z.core.$strict> {}
export function requiresFaceUpChange(resolution: readonly ResolutionSegment[], targetID: number, required?: string) {
  return required !== undefined && resolution.some(segment => segment.actions.some(producer =>
    producer.actionType === "set_battle_position" && "targets" in producer &&
    producer.resultID === required && producer.targets.targetID === targetID &&
    producer.position !== "face_down_defense"));
}

const requiredResolution = z.array<ResolutionSegmentObject>(resolutionSegmentSchema).min(1).readonly();
const usageGroupIdSchema = z.string().regex(/^[a-z][a-z0-9_-]*$/);
const cardNameEffectTurnLimitSchema = z.strictObject({
  scope: z.literal("card_name_effect_usage"),
  usageGroupId: usageGroupIdSchema,
  maximumUsesPerTurn: z.number().int().positive(),
});

export interface CostActionUnion extends z.ZodUnion<typeof costActionSchema.options> {}
export interface ActivationActionObject extends z.ZodObject<typeof activationActionSchema.shape, z.core.$strict> {}
const activatedEffectSchema = z.strictObject({
  cost: z.array<CostActionUnion>(costActionSchema).readonly(),
  activation: z.array<ActivationActionObject>(activationActionSchema).readonly(),
  resolution: z.array<ResolutionSegmentObject>(resolutionSegmentSchema).readonly(),
  turnLimit: cardNameEffectTurnLimitSchema.optional(),
});

// A return moves an object from a declared public zone. Every alternative
// must identify its own location, without contradictory side or zone atoms.
function validReturnSource(filter: CardFilterTemplate,
  action: "return_to_owner_hand" | "return_to_owner_deck" | "return_to_owner_graveyard", monsterOnly = false): boolean {
  return filter.anyOf.length > 0 && filter.anyOf.every(({ allOf }) => {
    const location = allOf.find(c => c.type === "location" && !c.negated);
    if (location?.type !== "location") return false;
    const zone = location.zone;
    if (monsterOnly && zone !== "monster_zone") return false;
    if (action === "return_to_owner_graveyard") {
      if (zone !== "banished") return false;
    } else if (zone === "banished") {
      // Return movements disclose the source publicly.
      if (action !== "return_to_owner_hand" || !allOf.some(c => c.type === "banished_presentation" &&
          (c.presentation === "face_up") !== c.negated)) return false;
    } else if (zone !== "monster_zone" && zone !== "spell_trap_zone" && zone !== "field_zone" && zone !== "graveyard") return false;
    return allOf.every(c => c.type !== "location" ||
      (c.zone === zone && c.relativePlayer === location.relativePlayer) !== c.negated);
  });
}

export function isMandatorySetDestruction(
  effect: Pick<SpellEffect, "resolution"> & { triggerCondition?: { type: string } | undefined; optional?: boolean | undefined },
  target: TargetSelection["target"],
): boolean {
  return effect.triggerCondition?.type === "self_flipped" && effect.optional === false &&
    target.filter.anyOf.length > 0 && target.filter.anyOf.every(({ allOf }) =>
      allOf.some(p => p.type === "set_card" && !p.negated) &&
      allOf.some(p => p.type === "location" && !p.negated && (p.zone === "spell_trap_zone" || p.zone === "field_zone"))) &&
    resolutionActionsOf(effect).some(action => action.actionType === "destroy" &&
      action.source.type === "target" && action.source.targetID === target.targetID);
}

function isUnrestrictedHand(filter: CardFilterTemplate): boolean {
  return filter.anyOf.length > 0 && filter.anyOf.every(({ allOf }) =>
    allOf.length === 1 && allOf[0]?.type === "location" && !allOf[0].negated &&
    allOf[0].relativePlayer === "self" && allOf[0].zone === "hand");
}

// Both exclude set cards, but only face_up_card requires an explicit face-up presentation.
function excludesSetCards(condition: CardFilterCondition): boolean {
  return condition.type === "face_up_card" && !condition.negated || condition.type === "set_card" && condition.negated;
}

function validateActivatedEffect(
  effect: Pick<z.infer<typeof activatedEffectSchema>, "cost" | "activation" | "resolution"> & MonsterEffectLocation & {
    activationTiming?: { battlingMonster?: object | undefined } | undefined;
    activationEligibility?: { type: string; condition?: unknown; matchers?: readonly import("./effect-matcher.js").EffectMatcher[] } | undefined;
    activationKind?: string | undefined; optional?: boolean | undefined; spellSpeed?: number | undefined;
    turnLimit?: z.infer<typeof activatedEffectTurnLimitSchema> | undefined;
    phaseCondition?: { turn: string; phase: string } | undefined;
    triggerTiming?: string | undefined; triggerCondition?: { type: string; targetID?: number; targetAtk?: string | undefined } | undefined;
  },
  context: z.RefinementCtx,
  sourceKind?: "quick_play" | "ritual" | "normal" | "standard_spell" | "equip_activation" | "equip" | "normal_trap",
): void {
  const kind = sourceKind === "standard_spell" ? undefined : sourceKind;
  const equip = kind === "equip";
  const spellZoneIgnition = effect.activationKind === "effect_activation" && effect.activationType === "ignition" &&
    (effect.activationLocation ?? "spell_trap_zone") === "spell_trap_zone";
  if (effect.triggerCondition?.type === "own_non_effect_monster_destroyed" &&
      !effect.activation.some(a => a.selection.target.targetID === effect.triggerCondition?.targetID))
    context.addIssue({ code: "custom", path: ["triggerCondition", "targetID"],
      message: "Destroyed monster binding requires a declared target" });
  const ownSummon = effect.triggerCondition?.type === "self_special_summoned" &&
    "summonMethod" in effect.triggerCondition ? effect.triggerCondition.summonMethod : undefined;
  const ownSynchro = ownSummon === "synchro_summon";
  effect.activation.forEach(({ selection: { target } }, index) => {
    if (target.limitBy === "synchro_non_tuner_count" && !ownSynchro ||
        target.limitBy === "fusion_hand_material_count" && ownSummon !== "fusion_summon")
      context.addIssue({ code: "custom", path: ["activation", index, "selection", "target", "limitBy"],
        message: "A material count needs the corresponding summon of the source" });
    const costID = target.sameLevelAsHandCostID;
    if (costID !== undefined && (effect.activationType !== "ignition" ||
        !effect.cost.some(c => c.actionType === "send_to_grave" && c.card.type === "hand_selection" &&
          c.card.cardType === "monster" && c.card.costID === costID) ||
        !target.filter.anyOf.length || !target.filter.anyOf.every(requiresFaceUpMonster)))
      context.addIssue({ code: "custom", path: ["activation", index, "selection", "target", "sameLevelAsHandCostID"],
        message: "Level matching requires an ignition effect, a monster sent from hand and face-up monster targets" });
    const trapResponse = kind === "normal_trap" && effect.activationKind === "card_activation" &&
      effect.activationEligibility?.type === "event_response";
    if (target.binding?.type === "declaration_attacker" && ((!trapResponse && !allowsTriggeringAttacker(effect)) ||
        target.count.minimum !== 1 || target.count.maximum !== 1 ||
        !target.filter.anyOf.every(branch => branch.allOf.some(p => p.type === "location" && !p.negated &&
          p.relativePlayer === "opponent" && p.zone === "monster_zone")))) {
      context.addIssue({ code: "custom", path: ["activation", index, "selection", "target", "binding"],
        message: "Declaration attacker requires an attack declaration response targeting one opposing monster" });
    }
  });
  effect.resolution.forEach((segment, s) => segment.actions.forEach((action, a) => {
    if (action.actionType === "draw" && typeof action.source.count !== "number" &&
        action.source.count.type === "synchro_non_tuner_count" && !ownSynchro)
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a, "source", "count"],
        message: "A material count needs the source's Synchro Summon event" });
    if (action.actionType === "draw" && typeof action.source.count !== "number" &&
        action.source.count.type === "source_counter_count" && !spellZoneIgnition)
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a, "source", "count"],
        message: "Source counter draws require an ignition effect in the Spell/Trap Zone" });
    if (action.actionType === "selection" && action.selection.type === "choose_cards" &&
        action.selection.lowerAtkThanSummoned && effect.triggerCondition?.type !== "own_normal_summon")
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a],
        message: "Comparing with the summoned monster requires its summon event" });
    if (action.actionType === "summon_token" && action.atkAndDef.type === "triggering_damage" &&
        effect.triggerCondition?.type !== "self_summoned_by_damage_effect")
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a],
        message: "Token stats require damage behind the triggering Special Summon" });
    if (action.actionType === "set_self_declared_attribute" &&
        (effect.activationKind !== undefined || !monsterEffectAllowsActivationLocation(effect, "monster_zone")))
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a],
        message: "A self attribute declaration needs a monster in the Monster Zone" });
    if (action.actionType === "summon_token_pair" &&
        (effect.activationType === undefined || effect.activationKind !== undefined))
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a],
        message: "Token generation requires a monster effect" });
    if (action.actionType === "fusion_summon_with_materials" && sourceKind !== "normal" && sourceKind !== "quick_play" &&
        !(!effect.activationKind && (effect.activationType === "quick" ||
          effect.activationType === "ignition" && monsterEffectAllowsActivationLocation(effect, "monster_zone"))) ||
        action.actionType === "ritual_summon" && sourceKind !== "ritual")
      context.addIssue({ code: "custom", path: ["resolution", s, "actions", a],
        message: "Expected Fusion by monster Quick Effect, field monster ignition or Normal/Quick-Play Spell, or Ritual by Ritual Spell" });
  }));
  // Only automatic movements reserve an object. Selected payments compete
  // for resources at payment time, including when the source is a candidate.
  const costIds = new Set<number>();
  let movesSource = false;
  let movesEquipped = false;
  effect.cost.forEach((cost, index) => {
    if (!("card" in cost)) return;
    const path = ["cost", index, "card"];
    if ("costID" in cost.card) {
      if (costIds.has(cost.card.costID)) context.addIssue({ code: "custom", path: [...path, "costID"],
        message: `Duplicate cost ID: ${cost.card.costID}` });
      costIds.add(cost.card.costID);
    }
    if (cost.actionType === "discard" && cost.card.type === "hand_selection" && typeof cost.card.count !== "number") {
      const { equalToTargetID } = cost.card.count;
      if (!effect.activation.some(a => a.selection.target.targetID === equalToTargetID))
        context.addIssue({ code: "custom", path: [...path, "count"], message: "Unknown equal-count discard target" });
    }
    if (cost.card.type === "equipped_monster") {
      if (movesEquipped || !equip || effect.activationLocation === "graveyard")
        context.addIssue({ code: "custom", path, message: "Requires an available field Equip relationship" });
      movesEquipped = true;
    }
    const location = sourcePaymentZone(cost, effect);
    if (cost.card.type !== "effect_source" && !location) return;
    // A standalone effect fragment has no activation zone until bound to a source.
    const boundSource = effect.activationKind !== undefined || effect.activationType !== undefined;
    const validLocation = location
      ? monsterEffectAllowsActivationLocation(effect, location) &&
        (location !== "monster_zone" || effect.activationKind === undefined)
      : (effect.activationKind === undefined && allowsSourceSendCost(effect)) ||
        (allowsSpellTrapSourceSend(effect) && cost.actionType === "send_to_grave");
    if (movesSource || (boundSource && !validLocation)) {
      context.addIssue({ code: "custom", path,
        message: `Source ${cost.actionType} requires an available object in ${location ?? "hand or monster_zone"}` });
    }
    if (cost.actionType !== "reveal" && cost.actionType !== "remove_counter") movesSource = true;
  });
  if (kind !== "equip_activation" && !("summonNegation" in effect && effect.summonNegation) &&
      !effect.resolution.length && effect.cost.some(c => c.actionType === "tribute" ||
      c.actionType === "remove_counter" || ("card" in c && (c.card.type === "deck_top" || c.card.type === "xyz_material_selection"))))
    context.addIssue({ code: "custom", path: ["resolution"], message: "A paid activation needs a declared effect" });
  const numbers = new Set<number>();
  effect.resolution.forEach((segment, index) => {
    if (segment.ifNumber && !numbers.has(segment.ifNumber.selectionID))
      context.addIssue({ code: "custom", path: ["resolution", index, "ifNumber"],
        message: "A numeric branch requires a preceding number selection" });
    for (const action of segment.actions)
      if (action.actionType === "selection" && action.selection.type === "choose_number")
        numbers.add(action.selection.selectionID);
  });
  // Temporary relationship nodes are derived from the executable declarations, never cached.
  const references: EffectIrReferences = {
    activationTargets: effect.activation.map(action => ({ targetID: action.selection.target.targetID })),
    resolutionSegments: effect.resolution.map(segment => ({ actions: segment.actions.map(action => {
      if ((action.actionType === "damage" || action.actionType === "recover_life_points") &&
          typeof action.amount !== "number" && action.amount.type === "declaring_attacker_atk" &&
          !isDeclarationCardActivationEffect(effect) && !allowsTriggeringAttacker(effect)) {
        context.addIssue({ code: "custom", message: "Attacker ATK requires an attack declaration" });
      }
      if (action.actionType === "damage" && typeof action.amount !== "number" &&
          action.amount.type === "destroyed_opponent_original_atk" &&
          effect.triggerCondition?.type !== "equipped_monster_destroyed_opponent_to_graveyard" &&
          !(effect.triggerCondition?.type === "self_battled_damage_step_end" &&
            "destroyedOpponent" in effect.triggerCondition && effect.triggerCondition.destroyedOpponent))
        context.addIssue({ code: "custom", message: "Original ATK requires a battle-destroyed opponent" });
      if (action.actionType === "damage" && typeof action.amount !== "number" && action.amount.type === "triggering_damage" &&
          effect.triggerCondition?.type !== "self_summoned_by_damage_effect")
        context.addIssue({ code: "custom", message: "Triggering damage requires a linked Special Summon" });
      if (action.actionType === "special_summon" && action.source.type === "triggering_destroyed_monster" &&
          effect.triggerCondition?.type !== "own_face_up_monster_destroyed_to_graveyard_by_opponent_effect")
        context.addIssue({ code: "custom", message: "Revival requires the destroyed monster from a destruction trigger" });
      if ("source" in action && action.source.type === "triggering_summons" &&
          effect.triggerCondition?.type !== "opponent_normal_or_special_summoned" &&
          (kind !== "normal_trap" || effect.activationEligibility?.type !== "summon_success"))
        context.addIssue({ code: "custom", message: "Summon batch requires summon success eligibility" });
      if ("source" in action && action.source.type === "triggering_attacker" &&
          (action.actionType !== "return_to_owner_hand" || !allowsTriggeringAttacker(effect))) {
        context.addIssue({ code: "custom", message: "Triggering attacker requires an opposing public optional when attack trigger" });
      }
      if ("source" in action && action.source.type === "triggering_battle_opponent" &&
          !(action.actionType === "place_counter" && effect.triggerCondition?.type === "self_battled_damage_step_end") &&
          (!isBattleDamageTimingEffect(effect) || effect.triggerCondition?.type !== "self_battle_damage_timing" ||
            (action.actionType !== "return_to_owner_hand" && action.actionType !== "destroy"))) {
        context.addIssue({ code: "custom", message: "Battle opponent requires an explicit monster battle-damage trigger" });
      }
      if (action.actionType === "set_battle_position" && "source" in action &&
          (effect.activationLocation !== "monster_zone" || effect.activationType === undefined)) {
        context.addIssue({ code: "custom", message: "Self position requires a field monster effect" });
      }
      const uses: EffectIrReferences["resolutionSegments"][number]["actions"][number]["uses"][number][] = [];
      if ("source" in action) {
        const source = action.source;
        if (source.type === "negated_activation_source") {
          uses.push({ kind: "negated_activation", reference: source, path: ["source", "resultID"] });
        } else if (source.type === "target" || source.type === "selection" || source.type === "effect_source" || source.type === "triggering_attacker" || source.type === "triggering_battle_opponent") {
          uses.push({ kind: "card", reference: source,
            path: source.type === "target" ? ["source", "targetID"] : ["source", "selectionID"] });
        } else if (source.type === "deck_top") {
          uses.push({ kind: "player", reference: source.player, path: ["source", "player", "selectionID"] });
        }
      }
      if (action.actionType === "negate_attack" && action.targetID !== undefined)
        uses.push({ kind: "card", reference: { type: "target", targetID: action.targetID }, path: ["targetID"] });
      if (action.actionType === "place_counter" && typeof action.amount !== "number")
        uses.push({ kind: "destruction", reference: { resultID: action.amount.resultID }, path: ["amount", "resultID"] });
      if (action.actionType === "selection" && action.selection.type === "choose_cards" && action.selection.compareTarget)
        uses.push({ kind: "card", reference: { type: "target", targetID: action.selection.compareTarget.targetID },
          path: ["selection", "compareTarget", "targetID"] });
      if (action.actionType === "special_summon" && action.lowerTargetLevel)
        uses.push({ kind: "card", reference: { type: "target", targetID: action.lowerTargetLevel.targetID },
          path: ["lowerTargetLevel", "targetID"] });
      if (action.actionType === "special_summon" && action.protectTargetWhileFaceUp !== undefined)
        uses.push({ kind: "card", reference: { type: "target", targetID: action.protectTargetWhileFaceUp },
          path: ["protectTargetWhileFaceUp"] });
      if (action.actionType === "special_summon" && action.destroyTargetThisEndPhase !== undefined)
        uses.push({ kind: "card", reference: { type: "target", targetID: action.destroyTargetThisEndPhase },
          path: ["destroyTargetThisEndPhase"] });
      const read = action.actionType === "modify_monster_stat" && statReadTarget(action);
      if (read) uses.push({ kind: "card", reference: { type: "target", targetID: read.targetID }, path: ["amount", "targetID"] });
      if (action.actionType === "set_battle_position" && "targets" in action) uses.push({
        kind: "card", reference: action.targets, path: ["targets", "targetID"],
      });
      if (action.actionType === "selection" && action.selection.type === "choose_cards" &&
          action.selection.candidateWindow?.type === "deck_top") uses.push({ kind: "number",
        reference: { selectionID: action.selection.candidateWindow.countSelectionID },
        path: ["selection", "candidateWindow", "countSelectionID"],
      });
      if (action.actionType === "selection" && action.selection.type === "choose_cards") {
        if (action.selection.candidateRequirement !== undefined) uses.push({ kind: "follow_up",
          reference: { selectionID: action.selection.candidateRequirement.selectionID },
          path: ["selection", "candidateRequirement", "selectionID"] });
        if (action.selection.destroyedFewerThan) uses.push({ kind: "destruction",
          reference: { resultID: action.selection.destroyedFewerThan.resultID },
          path: ["selection", "destroyedFewerThan", "resultID"] });
        if (action.selection.excludeDestroyedNamesFrom !== undefined) uses.push({ kind: "destruction",
          reference: { resultID: action.selection.excludeDestroyedNamesFrom },
          path: ["selection", "excludeDestroyedNamesFrom"] });
        if (action.selection.levelSumFromBanishID !== undefined) uses.push({ kind: "card_property",
          reference: { resultID: action.selection.levelSumFromBanishID },
          path: ["selection", "levelSumFromBanishID"] });
        if (action.selection.numericBound !== undefined) uses.push({ kind: "card_property",
          reference: { resultID: action.selection.numericBound.value.resultID },
          path: ["selection", "numericBound", "value", "resultID"] });
      }
      if (action.actionType === "optional_draw_per_destruction") uses.push({
        kind: "destruction", reference: action.requires, path: ["requires", "resultID"],
      });
      else if (action.actionType === "draw_per_discard") uses.push({
        kind: "discard_counts", reference: action.requires, path: ["requires", "resultID"],
      });
      else if (action.requires?.type === "die_result") uses.push({
        kind: "die_result", reference: action.requires, path: ["requires", "resultID"],
      });
      else if (action.requires?.type === "discarded_different_name") uses.push({
        kind: "discarded_card", reference: action.requires, path: ["requires", "resultID"],
      });
      else if (action.requires !== undefined) uses.push({ kind: "success", reference: action.requires,
        path: ["requires", "resultID"] });
      return {
        ...(action.actionType === "selection" && "selectionID" in action.selection ? {
          selectionDeclaration: { selectionID: action.selection.selectionID,
            kind: action.selection.type === "choose_cards" ? "card_selection" as const
              : action.selection.type === "choose_player" ? "player_selection" as const : "number_selection" as const },
        } : {}),
        ...("resultID" in action && action.resultID !== undefined ? { resultID: action.resultID } : {}),
        ...(action.actionType === "destroy" && action.resultID !== undefined ? { resultKind: "destruction" as const } : {}),
        ...(action.actionType === "roll_die" ? { resultKind: "die_result" as const } : {}),
        ...(action.actionType === "discard_all_hands" ? { resultKind: "discard_counts" as const } : {}),
        ...(action.actionType === "random_hand_discard" ? { resultKind: "discarded_card" as const } : {}),
        ...(action.actionType === "negate_activation" && action.resultID !== undefined ? { resultKind: "negated_activation" as const } : {}),
        uses,
      };
    }) })),
  };
  const actualPath = (path: readonly (string | number)[]): (string | number)[] =>
    path[0] === "activationTargets"
      ? ["activation", path[1]!, "selection", "target", ...path.slice(2)]
      : path.map(part => part === "resolutionSegments" ? "resolution"
        : part === "selectionDeclaration" ? "selection" : part);
  for (const issue of validateEffectIrReferences(references)) {
    const path = actualPath(issue.path);
    context.addIssue({ code: "custom", message: `Effect IR ${issue.namespace} ${issue.id}: ${issue.code}`,
      path, params: { ...issue, path,
        ...(issue.producerPath === undefined ? {} : { producerPath: actualPath(issue.producerPath) }),
      },
    });
  }

  // Business constraints stay with the operation schemas, separately from pure relationships.
  const targets = new Map(effect.activation.map(action =>
    [action.selection.target.targetID, action.selection.target] as const));
  const selections = new Map(effect.resolution.flatMap(segment => segment.actions.flatMap(action =>
    action.actionType === "selection" && "selectionID" in action.selection
      ? [[action.selection.selectionID, action.selection] as const] : [])));
  const orderedActions = effect.resolution.flatMap((segment, s) => segment.actions.map((action, a) => ({ action, path: ["resolution", s, "actions", a] })));
  const reservedChoices = new Set(selections.keys());
  // Both negation operations claim the same pending Link. Once negated,
  // it cannot receive another activation/effect negation.
  let claimsResponse = false;
  for (const node of orderedActions) {
    const action = node.action;
    if (action.actionType === "summon_token" && action.atkAndDef.type === "tribute_result") {
      const id = action.atkAndDef.resultID;
      if (!orderedActions.slice(0, orderedActions.indexOf(node)).some(n => n.action.actionType === "send_to_grave" &&
          n.action.source.type === "all_face_up_monsters" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: [...node.path, "atkAndDef", "resultID"],
          message: "Token stats require a previous field tribute result" });
    }
    if (action.actionType === "damage" && typeof action.amount !== "number" && action.amount.type === "destroyed_atk_total") {
      const id = action.requires?.resultID;
      if (!id || !orderedActions.some(n => n.action.actionType === "destroy" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: [...node.path, "amount"],
          message: "Destroyed ATK total requires a destruction result" });
    }
    if ((action.actionType === "damage" || action.actionType === "recover_life_points") &&
        typeof action.amount !== "number" && action.amount.type === "confirmed_count") {
      const id = action.requires?.resultID;
      if (!id || !orderedActions.some(n => n.action.actionType === "confirm_cards" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: [...node.path, "amount"],
          message: "Confirmed card count requires a confirmation result" });
    }
    if ((action.actionType === "damage" || action.actionType === "recover_life_points") &&
        typeof action.amount !== "number" && action.amount.type === "returned_to_hand_count") {
      const id = action.requires?.resultID;
      if (!id || !orderedActions.some(n => n.action.actionType === "return_to_owner_hand" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: [...node.path, "amount"],
          message: "Returned card count requires a return-to-hand result" });
    }
    if ((action.actionType === "damage" || action.actionType === "recover_life_points") &&
        typeof action.amount !== "number" && action.amount.type === "removed_counter_count") {
      const id = action.requires?.resultID;
      if (!id || !orderedActions.some(n => n.action.actionType === "remove_source_counters" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: [...node.path, "amount"],
          message: "Removed counter count requires a successful removal result" });
    }
    if ((action.actionType === "damage" || action.actionType === "modify_monster_stat") &&
        "amount" in action && typeof action.amount !== "number" && action.amount.type === "stat_result") {
      const id = action.requires?.resultID;
      const producer = id && orderedActions.find(n => "resultID" in n.action && n.action.resultID === id)?.action;
      const tributeTotal = producer && producer.actionType === "send_to_grave" &&
        producer.source.type === "all_face_up_monsters" && action.amount.quantity === "actual";
      if (!tributeTotal && (!producer || producer.actionType !== "modify_monster_stat" ||
          (producer.axis !== "both" && producer.axis !== action.amount.axis) ||
          (action.amount.quantity === "specified" && producer.operation !== "add")))
        context.addIssue({ code: "custom", path: [...node.path, "amount"],
          message: "Stat result requires a matching axis and a declared delta for specified amounts" });
    }
    if (action.actionType === "modify_monster_stat" && action.operation === "add" && action.fullDecrease &&
        (typeof action.amount !== "number" || action.amount >= 0))
      context.addIssue({ code: "custom", path: [...node.path, "fullDecrease"],
        message: "A full decrease requires a fixed negative delta" });
    if (action.actionType === "place_counter" && action.source.type === "summoned_monster") {
      const id = action.requires?.resultID;
      if (!id || !orderedActions.some(n => n.action.actionType === "special_summon" && n.action.resultID === id))
        context.addIssue({ code: "custom", path: node.path, message: "Placement requires a successful special summon result" });
    }
    if (action.actionType === "equip_to_self" || action.actionType === "equip_self_to_target") {
      const target = targets.get(action.source.targetID);
      if (!effect.activationType || effect.activationKind || !monsterEffectAllowsActivationLocation(effect, "monster_zone") ||
          target?.count.maximum !== 1 || target.count.minimum !== 1 || !target.filter.anyOf.every(requiresFaceUpMonster))
        context.addIssue({ code: "custom", path: node.path, message: "Monster equipment requires a field monster and one face-up monster target" });
    }
    if (action.actionType === "place_counter" && action.source.type === "target") {
      const target = targets.get(action.source.targetID);
      if (!target?.filter.anyOf.length || !target.filter.anyOf.every(branch =>
        requiresFaceUpMonster(branch) || branch.allOf.some(c => c.type === "face_up_card" && !c.negated) ||
        branch.allOf.some(c => c.type === "set_card" && c.negated) &&
          branch.allOf.some(c => c.type === "location" && !c.negated &&
            (c.zone === "spell_trap_zone" || c.zone === "field_zone"))))
        context.addIssue({ code: "custom", path: node.path, message: "Counters require a face-up field target in every branch" });
    }
    if (action.actionType === "modify_monster_stat" &&
        (action.source.type === "controller_battle_monster" || statAmount(action)?.type === "battle_opponent_atk") &&
        !effect.activationTiming?.battlingMonster &&
        !(action.source.type === "battle_pair" && effect.activationEligibility?.type === "damage_timing" &&
          typeof effect.activationEligibility.condition === "object"))
      context.addIssue({ code: "custom", path: [...node.path, "source"],
        message: "A battle participant requires a battling monster condition" });
    if (action.actionType === "protect_battle_pair" &&
        !(effect.activationEligibility?.type === "damage_timing" && typeof effect.activationEligibility.condition === "object"))
      context.addIssue({ code: "custom", path: node.path, message: "Battle pair protection requires a monster battle" });
    if (action.actionType === "selection" && action.selection.type === "choose_cards" &&
        action.selection.countFromCostID !== undefined) {
      const choice = action.selection;
      if (choice.count !== 1 || choice.maximumBound || choice.maximumDistinctRevival ||
          !effect.cost.some(c => c.actionType === "send_to_grave" && c.card.type === "hand_or_field_selection" &&
            c.card.count !== 1 && c.card.costID === choice.countFromCostID))
        context.addIssue({ code: "custom", path: [...node.path, "selection", "countFromCostID"],
          message: "Paid count requires a matching send cost, minimum one and no other count bound" });
    }
    if (action.actionType === "modify_monster_stat" && action.source.type === "counter_payment_hosts") {
      const { costID } = action.source;
      if (!effect.cost.some(c => c.actionType === "remove_counter" && "costID" in c.card && c.card.costID === costID))
        context.addIssue({ code: "custom", path: [...node.path, "source", "costID"],
          message: "Counter hosts require a matching counter payment" });
    }
    if (action.actionType === "modify_monster_stat" && action.source.type === "declared_attack_target" &&
        !bindsAttackTarget(effect.triggerCondition))
      context.addIssue({ code: "custom", path: [...node.path, "source"],
        message: "A declared attack target requires a monster attack declaration" });
    if ((action.actionType === "set_attack_limit_from_revealed_tuners" ||
        action.actionType === "grant_attacking_atk" || action.actionType === "grant_direct_attack" || action.actionType === "modify_monster_stat" &&
        (action.source.type === "effect_source" || statAmount(action)?.type === "effect_source_atk")) &&
        (effect.activationKind || !monsterEffectAllowsActivationLocation(effect, "monster_zone")))
      context.addIssue({ code: "custom", path: [...node.path, "source"],
        message: "Self stat changes and attack effects require a Monster Zone effect" });
    const reading = action.actionType === "modify_monster_stat" && statReadTarget(action);
    if (reading) {
      const target = targets.get(reading.targetID);
      if (!target || target.count.minimum !== 1 || target.count.maximum !== 1 ||
          !target.filter.anyOf.length || !target.filter.anyOf.every(requiresFaceUpMonster))
        context.addIssue({ code: "custom", path: [...node.path, "amount", "targetID"],
          message: "A stat reading requires exactly one face-up monster" });
    }
    const materialGroup = action.actionType === "special_summon" && action.source.type === "synchro_material_group"
      ? action.source : undefined;
    const optional = action.actionType === "gain_control" || action.actionType === "set_spell_trap"
      ? action.optional : action.actionType === "optional_draw_per_destruction" ? action : materialGroup;
    if (optional) {
      const path = action.actionType === "optional_draw_per_destruction"
        ? node.path : [...node.path, materialGroup ? "source" : "optional"];
      if (reservedChoices.has(optional.selectionID))
        context.addIssue({ code: "custom", path: [...path, "selectionID"],
          message: "Optional action requires a unique selection ID" });
      reservedChoices.add(optional.selectionID);
    }
    if (materialGroup && action.actionType === "special_summon") {
      const id = action.requires?.type === "action_succeeded" && action.requires.resultID;
      const send = id && orderedActions.find(n => n.action.actionType === "send_to_grave" && n.action.resultID === id)?.action;
      const target = send && send.actionType === "send_to_grave" && send.source.type === "target" && targets.get(send.source.targetID);
      if (!target || target.count.minimum !== 1 || target.count.maximum !== 1 || !action.simultaneousFromGraveyard)
        context.addIssue({ code: "custom", path: node.path,
          message: "Synchro material group revival requires a successful single target send and simultaneous revival" });
    }
    if (action.actionType === "set_self_level_from_grave_target" || action.actionType === "negate_targeting_monster_effects") {
      const target = targets.get(action.source.targetID);
      if (!target || target.count.minimum !== 1 || target.count.maximum !== 1)
        context.addIssue({ code: "custom", path: node.path, message: "Action requires one target" });
    }
    if (action.actionType === "negate_card_effects" || action.actionType === "negate_trap_monster_effects" ||
        action.actionType === "negate_monster_effects" || action.actionType === "grant_destruction_protection" ||
        action.actionType === "grant_other_effect_immunity" || action.actionType === "grant_spell_trap_immunity" || action.actionType === "grant_double_attack" ||
        action.actionType === "raise_level" || action.actionType === "lower_level" || action.actionType === "grant_banish_on_leave" || action.actionType === "set_level_from_die") {
      if (action.source.type === "selection") {
        const choice = selections.get(action.source.selectionID);
        if (choice?.type !== "choose_cards" || action.actionType !== "negate_monster_effects" &&
            (choice.count !== 1 || choice.maximumBound || choice.countFromCostID !== undefined))
          context.addIssue({ code: "custom", path: node.path, message: "Action requires a single-card choice" });
      } else {
        const target = targets.get(action.source.targetID);
        if (!target || target.count.minimum !== 1 || target.count.maximum !== 1 ||
            !target.filter.anyOf.length || !target.filter.anyOf.every(branch =>
              requiresFaceUpMonster(branch) || (action.actionType === "negate_card_effects" ||
              action.actionType === "grant_banish_on_leave" && action.duration === "this_turn") &&
              branch.allOf.some(excludesSetCards) &&
              branch.allOf.some(c => c.type === "location" && !c.negated &&
                (c.zone === "spell_trap_zone" || c.zone === "field_zone"))))
          context.addIssue({ code: "custom", path: node.path, message: "Action requires one eligible face-up target" });
      }
    }
    if (action.actionType === "modify_monster_stat" && action.source.type === "target") {
      const targetID = action.source.targetID;
      const target = targets.get(targetID);
      const turnsFaceUp = requiresFaceUpChange(effect.resolution, targetID, action.requires?.resultID);
      if (!target || !target.filter.anyOf.length || !target.filter.anyOf.every(branch =>
        requiresFaceUpMonster(branch) || turnsFaceUp && branch.allOf.some(p =>
          p.type === "location" && !p.negated && p.zone === "monster_zone"))) {
        context.addIssue({ code: "custom", path: node.path,
          message: "Stat change requires face-up monsters at targeting or a successful change to face-up position" });
      }
    }
    if (action.actionType === "redirect_single_target_to_self" &&
        (effect.activationEligibility?.type !== "condition_response" || effect.activationType !== "quick" ||
        !monsterEffectAllowsActivationLocation(effect, "monster_zone") || effect.activationKind))
      context.addIssue({ code: "custom", path: node.path, message: "Redirection requires a direct field monster response" });
    if (action.actionType === "negate_activation" || action.actionType === "negate_effect") {
      if (claimsResponse) context.addIssue({ code: "custom", path: node.path,
        message: "The same pending Link cannot be negated twice" });
      claimsResponse = true;
    }
    if (action.actionType === "destroy" && action.source.type === "responded_effect_source" &&
        effect.activationEligibility?.type !== "condition_response")
      context.addIssue({ code: "custom", path: [...node.path, "source"],
        message: "Responded source destruction requires a direct response" });
    if (action.actionType === "destroy" && action.source.type === "equipped_monster" &&
        (!equip || effect.activationLocation === "graveyard"))
      context.addIssue({ code: "custom", path: [...node.path, "source"],
        message: "Equipped monster destruction requires a field Equip relationship" });
    if (action.actionType === "destroy" && action.source.type === "matching") {
      action.source.filter.anyOf.forEach(({ allOf }, branch) => {
        if (allOf.some(p => p.type === "location" && !p.negated && !isDestructibleZone(p.zone)))
          context.addIssue({ code: "custom", path: [...node.path, "source", "filter", "anyOf", branch],
            message: "Matching destruction requires a destructible location" });
      });
    }
    if (action.actionType === "destroy" && action.source.type === "negated_activation_source") {
      const matchers = effect.activationEligibility?.matchers;
      if (action.requires?.resultID !== action.source.resultID || effect.activationEligibility?.type !== "condition_response" ||
          matchers === undefined || !matchers.every(matcher =>
            ((matcher.allOf.some(p => p.type === "effect_type" && p.effectType === "monster") &&
              matcher.allOf.some(p => p.type === "activation_kind" && p.activationKind === "effect_activation")) ||
             (matcher.allOf.some(p => p.type === "effect_type" && (p.effectType === "spell" || p.effectType === "trap")) &&
              matcher.allOf.some(p => p.type === "activation_kind"))))) {
        context.addIssue({ code: "custom", path: node.path,
          message: "Negated activation source destruction requires its success and explicit effect type and activation kind in every response matcher" });
      }
    }
    if (action.actionType !== "selection" || action.selection.type !== "choose_cards") continue;
    const choice = action.selection;
    if (choice.distinctNames && choice.sameName && choice.count > 1)
      context.addIssue({ code: "custom", message: "A group cannot require both same and distinct names" });
    if (choice.maximumDistinctRevival && (choice.count !== 1 || choice.maximumBound || choice.sameName ||
        choice.optional || choice.candidateWindow || choice.resolutionShortfall ||
        !choice.source.filter.anyOf.every(b => b.allOf.some(c => c.type === "location" && !c.negated &&
          c.zone === "graveyard" && c.relativePlayer === "self")) ||
        !orderedActions.some(({ action: consumer }) => consumer.actionType === "special_summon" &&
          consumer.simultaneousFromGraveyard && consumer.source.type === "selection" &&
          consumer.source.selectionID === choice.selectionID)))
      context.addIssue({ code: "custom", path: node.path,
        message: "Maximum distinct revival requires a mandatory own Graveyard selection for simultaneous revival" });
    if (choice.levelSumFromBanishID !== undefined && !orderedActions.some(({ action: producer }) =>
        producer.actionType === "banish" && producer.resultID === choice.levelSumFromBanishID &&
        producer.source.type === "target" && producer.source.withGraveyardSource))
      context.addIssue({ code: "custom", path: node.path, message: "Level sum requires a paired banishment result" });
    const relation = choice.candidateRequirement;
    const bound = choice.numericBound;
    if (relation === undefined && bound === undefined) continue;
    // The comparison describes one moved card and one compatible candidate.
    const single = (selection: typeof choice) => selection.count === 1 && !selection.maximumBound && selection.countFromCostID === undefined;
    let valid = single(choice);
    let producerPath: readonly (string | number)[] | undefined;
    if (relation !== undefined) {
      const follow = orderedActions.find(n => n.action.actionType === "selection" &&
        n.action.selection.type === "choose_cards" && n.action.selection.selectionID === relation.selectionID);
      const followChoice = follow?.action.actionType === "selection" && follow.action.selection.type === "choose_cards" ? follow.action.selection : undefined;
      const consumed = orderedActions.some(({ action }) => "source" in action &&
        action.source.type === "selection" && action.source.selectionID === relation.selectionID);
      producerPath = follow?.path;
      // The bound checks the precise result producer below. Never infer a producer
      // from the next action, or a consumer from a particular movement method.
      const send = orderedActions.find(({ action }) => "resultID" in action &&
        action.resultID !== undefined && action.resultID === followChoice?.numericBound?.value.resultID)?.action;
      valid &&= bound === undefined && consumed && send?.actionType === "send_to_grave" &&
        send.source.type === "selection" && send.source.selectionID === choice.selectionID;
    }
    if (bound !== undefined) {
      const producer = orderedActions.find(n => "resultID" in n.action && n.action.resultID === bound.value.resultID);
      const movement = producer?.action;
      producerPath = producer?.path;
      valid &&= relation === undefined && action.requires?.resultID === bound.value.resultID;
      if (movement?.actionType === "return_to_owner_hand" && movement.source.type === "target") {
        const target = targets.get(movement.source.targetID);
        valid &&= target?.count.minimum === 1 && target.count.maximum === 1;
      } else {
        const beforeChoice = movement?.actionType === "send_to_grave" && movement.source.type === "selection"
          ? selections.get(movement.source.selectionID) : undefined;
        valid &&= beforeChoice?.type === "choose_cards" && single(beforeChoice) &&
          beforeChoice.candidateRequirement?.selectionID === choice.selectionID &&
          bound.operator === swappedNumericComparisonOperator[beforeChoice.candidateRequirement.comparison.operator];
      }
    }
    if (!valid) context.addIssue({ code: "custom", message: "Linked single-card choice must bind its movement result",
      path: [...node.path, "selection", relation === undefined ? "numericBound" : "candidateRequirement"],
      params: { producerPath } });
  }
  effect.resolution.forEach((segment, segmentIndex) => segment.actions.forEach((action, actionIndex) => {
    const path = ["resolution", segmentIndex, "actions", actionIndex];
    if ((action.actionType === "negate_effect" || action.actionType === "negate_activation") && (effect.activationEligibility?.type !== "condition_response" ||
        (effect.activationType !== "quick" && effect.activationKind !== "card_activation"))) {
      context.addIssue({ code: "custom", message: "Effect negation requires direct condition-response eligibility", path });
    }
    if (action.actionType === "negate_activation" && action.requireNextDecrease) {
      const next = segment.actions[actionIndex + 1];
      if (next?.actionType !== "modify_monster_stat" || next.operation !== "add" ||
          (next.fullDecrease !== "resolution" && next.fullDecrease !== "both") ||
          next.source.type !== "effect_source" || next.requires)
        context.addIssue({ code: "custom", message: "Guarded negation requires an immediate unconditional full self decrease at resolution", path });
    }
    if (action.actionType === "special_summon" && action.gainLevelFromCostID !== undefined &&
        (!effect.activationType || action.source.type !== "effect_source" ||
          !effect.cost.some(c => c.actionType === "banish" &&
            (c.card.type === "graveyard_selection" || c.card.type === "hand_selection") &&
            c.card.count === 1 && c.card.costID === action.gainLevelFromCostID)))
      context.addIssue({ code: "custom", path, message: "Self Summon Level gain requires a single card banished as cost from the hand or Graveyard" });
    if (action.actionType === "special_summon" && action.statChange?.operation === "add") {
      const { costID } = action.statChange.ifReturnedCost;
      if (!effect.activationType || action.source.type !== "effect_source" ||
          !effect.cost.some(c => c.actionType === "return_to_owner_hand" && c.card.costID === costID))
        context.addIssue({ code: "custom", path, message: "Conditional self Summon gain requires a field return cost" });
    }
    const exceptions = action.actionType === "special_summon" ? [
      action.ignoreNormalSummonableMonsterConditions, action.ignoreFusionRevivalConditions, action.ignoreRitualRevivalConditions,
    ].filter(Boolean).length : 0;
    if (action.actionType === "special_summon" && exceptions) {
      if (exceptions > 1) {
        context.addIssue({ code: "custom", path, message: "Special Summon condition exceptions are mutually exclusive" });
      }
      const source = action.source;
      if (source.type === "effect_source" || action.summonMethod === "fusion_summon") {
        context.addIssue({ code: "custom", path, message: "Ignoring conditions requires an ordinary target or selection summon" });
      } else if (source.type === "selection") {
        const selection = selections.get(source.selectionID);
        const consumers = orderedActions.filter(({ action: other }) => other.actionType === "special_summon" &&
          other.source.type === "selection" && other.source.selectionID === source.selectionID);
        if (consumers.length !== 1 || selection?.type !== "choose_cards" ||
            selection.applicability?.summonMethod === "fusion_summon") {
          context.addIssue({ code: "custom", path, message: "Ignoring conditions requires one matching selection summon" });
        }
      }
    }
    if (action.actionType === "return_to_owner_hand" && action.source.type === "matching") {
      if (!validReturnSource(action.source.filter, action.actionType, !!action.sourceRequirement)) {
        context.addIssue({ code: "custom", path: [...path, "source", "filter"],
          message: "Matching return requires a compatible field, graveyard or face-up banished location in every branch" });
      }
    }
    if ((action.actionType === "return_to_owner_graveyard" || action.actionType === "return_to_owner_deck" ||
        action.actionType === "return_to_owner_hand") && action.source.type === "target") {
      const target = targets.get(action.source.targetID);
      if (!target || !validReturnSource(target.filter, action.actionType,
          action.actionType === "return_to_owner_hand" && !!action.sourceRequirement)) {
        context.addIssue({ code: "custom", path: [...path, "source", "targetID"],
          message: "Return requires compatible locations in every branch of its target group" });
      }
    }
    const originals = action.actionType === "special_summon"
      ? [action.protectTargetWhileFaceUp, action.destroyTargetThisEndPhase, action.lowerTargetLevel?.targetID]
      : action.actionType === "selection" && action.selection.type === "choose_cards" ? [action.selection.compareTarget?.targetID] : [];
    for (const original of originals) {
      if (original === undefined) continue;
      const target = targets.get(original);
      if (!target || target.count.minimum !== 1 || target.count.maximum !== 1 ||
          !target.filter.anyOf.length || !target.filter.anyOf.every(requiresFaceUpMonster))
        context.addIssue({ code: "custom", path, message: "Expected one face-up monster target" });
    }
    if (action.actionType === "place_in_pendulum_zone") {
      const target = targets.get(action.source.targetID);
      if (target?.count.minimum !== 1 || target.count.maximum !== 1 || !target.filter.anyOf.length ||
          !target.filter.anyOf.every(branch => requiresFaceUpMonster(branch) && branch.allOf.some(c =>
            c.type === "monster_trait" && c.trait === "pendulum" && !c.negated)))
        context.addIssue({ code: "custom", path, message: "Expected one face-up Pendulum monster target" });
    }
    const singleTarget = action.actionType === "move_to_adjacent_main_zone" ? action.source
      : action.actionType === "set_battle_position" && "targets" in action ? action.targets
      : action.actionType === "special_summon" && action.source.type === "target" && !action.simultaneousFromGraveyard
        ? action.source : undefined;
    if (action.actionType === "banish" && (action.returnImmediately || action.reserveZoneUntilReturn) &&
        (action.returnImmediately && action.reserveZoneUntilReturn || action.returnAtEndPhase || action.returnAtBattlePhaseEnd ||
          (action.source.type === "target" && action.source.withGraveyardSource)))
      context.addIssue({ code: "custom", path, message: "Temporary return requires monster targets and a single return time" });
    if (action.actionType === "banish" && (action.returnAtEndPhase || action.returnImmediately || action.reserveZoneUntilReturn) &&
        (action.presentation !== "face_up" || action.source.type !== "target" ||
          !targets.get(action.source.targetID)?.filter.anyOf.every(({ allOf }) => allOf.some(p =>
            p.type === "location" && !p.negated && p.zone === "monster_zone"))))
      context.addIssue({ code: "custom", path, message: "Temporary banishment requires monster zone targets and default face-up presentation" });
    if (action.actionType === "banish" && action.source.type === "target" && action.source.withMonsterSource &&
        action.source.withGraveyardSource)
      context.addIssue({ code: "custom", path, message: "The source cannot occupy two zones" });
    if (action.actionType === "banish" && action.returnAtBattlePhaseEnd &&
        (action.returnAtEndPhase || action.source.type !== "target" || action.source.withGraveyardSource ||
          !targets.get(action.source.targetID)?.filter.anyOf.every(branch => branch.allOf.some(c =>
            c.type === "location" && c.zone === "monster_zone" && !c.negated))))
      context.addIssue({ code: "custom", path, message: "Battle Phase return requires monster zone targets and a single return time" });
    if (action.actionType === "banish" && action.source.type === "target" && action.source.withGraveyardSource) {
      const target = targets.get(action.source.targetID);
      if (target?.count.minimum !== 1 || target.count.maximum !== 1)
        context.addIssue({ code: "custom", path, message: "Paired banishment requires one target" });
    }
    if (action.actionType === "banish" && action.source.type === "effect_source" &&
        (effect.activationType === undefined || effect.activationKind || !monsterEffectAllowsActivationLocation(effect, "monster_zone")))
      context.addIssue({ code: "custom", path, message: "Self banishment requires a Monster Zone effect" });
    if (action.actionType === "send_to_grave" && action.source.type === "effect_source" &&
        (effect.activationType === undefined || (effect.activationKind !== undefined &&
          !["spell_trap_zone", "field_zone"].includes(effect.activationLocation ?? "spell_trap_zone"))))
      context.addIssue({ code: "custom", path,
        message: "Self-send requires a monster effect or an independent on-field Spell/Trap effect" });
    if (action.actionType === "send_to_grave" && "method" in action && action.method === "discard") {
      const choice = selections.get(action.source.selectionID);
      if (action.source.project || choice?.type !== "choose_cards" || choice.source.filter.anyOf.some(branch =>
          !branch.allOf.some(p => p.type === "location" && p.zone === "hand" && !p.negated)))
        context.addIssue({ code: "custom", path, message: "Discard requires a hand selection" });
    }
    if (action.actionType === "negate_monster_effects" && action.lifetime.type === "while_targeted" && action.source.type !== "target")
      context.addIssue({ code: "custom", path, message: "Continuous targeting requires a target reference" });
    if (action.actionType === "special_summon" && action.linkDestruction &&
        (action.simultaneousFromHandAndGraveyard || action.simultaneousFromHand || action.simultaneousFromDeck || action.simultaneousFromGraveyard))
      context.addIssue({ code: "custom", path, message: "Destruction link needs a single summoned monster" });
    if (action.actionType === "special_summon" && action.simultaneousFromGraveyard) {
      const target = action.source.type === "target" && targets.get(action.source.targetID);
      const fixedGroup = target && target.count.minimum === target.count.maximum && target.count.minimum >= 2 &&
        target.filter.anyOf.every(b => b.allOf.some(c => c.type === "location" && c.zone === "graveyard" && !c.negated));
      const selected = action.source.type === "selection" && selections.get(action.source.selectionID);
      const distinctGroup = selected && selected.type === "choose_cards" && selected.maximumDistinctRevival;
      if ((!fixedGroup && !distinctGroup && action.source.type !== "synchro_material_group") || action.simultaneousFromDeck ||
          action.summonMethod === "fusion_summon" || action.resultID || action.statChange ||
          action.destroyAtEndPhase && action.simultaneousFromGraveyard.destroyTogetherThisTurn)
        context.addIssue({ code: "custom", path, message: "Batch revival requires a graveyard group and no single-card result or setting" });
    }
    if ((action.actionType === "destroy" || action.actionType === "banish" || action.actionType === "send_to_grave") && action.source.type === "target") {
      const target = targets.get(action.source.targetID);
      if (action.actionType === "send_to_grave" && "method" in action && action.method === "tribute" &&
          target?.filter.anyOf.some(({ allOf }) => !allOf.some(p =>
            p.type === "location" && !p.negated && p.zone === "monster_zone")))
        context.addIssue({ code: "custom", path, message: "Targeted tribute requires monster zone targets" });
      // Targeted destruction and sending to the graveyard relocate field objects. Targeted banishment
      // additionally accepts the graveyard, never private deck or hand slots.
      if (target?.filter.anyOf.some(({ allOf }) => !allOf.some(p => p.type === "location" && !p.negated &&
          (p.zone === "monster_zone" || p.zone === "spell_trap_zone" || p.zone === "field_zone" ||
           (action.actionType === "banish" && p.zone === "graveyard")))))
        context.addIssue({ code: "custom", path, message: "Targeted movement requires a supported source zone" });
    }
    if (action.actionType === "destroy" && action.requiredTargetStat) {
      const target = action.source.type === "target" ? targets.get(action.source.targetID) : undefined;
      if (!target?.filter.anyOf.every(requiresFaceUpMonster))
        context.addIssue({ code: "custom", path: [...path, "requiredTargetStat"],
          message: "Current stat comparison requires face-up monster targets" });
    }
    if (action.actionType === "return_to_owner_hand" && action.requiredTargetController) {
      const target = action.source.type === "target" ? targets.get(action.source.targetID) : undefined;
      if (!target?.filter.anyOf.every(({ allOf }) => allOf.some(c => c.type === "location" && !c.negated &&
          (c.zone === "monster_zone" || c.zone === "spell_trap_zone" || c.zone === "field_zone"))))
        context.addIssue({ code: "custom", path: [...path, "requiredTargetController"],
          message: "Controller check requires field targets" });
    }
    if ((action.actionType === "destroy" || action.actionType === "return_to_owner_hand") && action.requiredTargetPosition) {
      const target = action.source.type === "target" ? targets.get(action.source.targetID) : undefined;
      if (!target?.filter.anyOf.length || !target.filter.anyOf.every(branch =>
        action.requiredTargetPosition === "face_up" ? requiresFaceUpMonster(branch) ||
          branch.allOf.some(p => p.type === "location" && !p.negated &&
            (p.zone === "spell_trap_zone" || p.zone === "field_zone")) &&
          branch.allOf.some(excludesSetCards) :
          branch.allOf.some(p => p.type === "location" && !p.negated && p.zone === "monster_zone") &&
          branch.allOf.some(p => p.type === "monster_position" && (p.position === "attack") === p.negated ||
            p.type === "set_card" && !p.negated || p.type === "face_up_card" && p.negated)))
        context.addIssue({ code: "custom", path: [...path, "requiredTargetPosition"],
          message: "Every target branch must require cards in the declared position" });
    }
    if (singleTarget !== undefined) {
      const target = targets.get(singleTarget.targetID);
      if (target !== undefined && (target.count.minimum !== 1 || target.count.maximum !== 1)) {
        const label = action.actionType === "special_summon" ? "Special Summon"
          : action.actionType === "move_to_adjacent_main_zone" ? "Relocation" : "Battle-position";
        context.addIssue({ code: "custom", message: `${label} target must reference exactly one card: ${singleTarget.targetID}`,
          path: [...path, action.actionType === "set_battle_position" ? "targets" : "source", "targetID"] });
      }
    }
    if (action.actionType === "special_summon" && action.simultaneousFromHandAndGraveyard) {
      const selected = action.source.type === "selection" && selections.get(action.source.selectionID);
      if (!selected || selected.type !== "choose_cards" || selected.count !== 2 || selected.maximumBound ||
          action.simultaneousFromHand || action.simultaneousFromDeck || action.simultaneousFromGraveyard ||
          action.summonMethod === "fusion_summon" || action.statChange)
        context.addIssue({ code: "custom", path, message: "Hand and graveyard summon requires a fixed pair and no other batch origin" });
    } else if (action.actionType === "special_summon" && action.simultaneousFromHand) {
      const selected = action.source.type === "selection" && selections.get(action.source.selectionID);
      if (!selected || selected.type !== "choose_cards" || action.simultaneousFromDeck || action.simultaneousFromGraveyard ||
          action.summonMethod === "fusion_summon" || action.statChange)
        context.addIssue({ code: "custom", path, message: "Hand batch requires a card selection without a single-card setting" });
    } else if (action.actionType === "special_summon" && action.simultaneousFromDeck) {
      const selected = action.source.type === "selection" && selections.get(action.source.selectionID);
      if (!selected || selected.type !== "choose_cards" ||
          action.summonMethod === "fusion_summon" || action.statChange ||
          action.destroyAtEndPhase && action.simultaneousFromDeck.destroyTogetherThisTurn)
        context.addIssue({ code: "custom", path, message: "Batch summon requires a card selection and no single-card setting" });
    } else if ((action.actionType === "special_summon" ||
        action.actionType === "set_from_deck" || action.actionType === "place_face_up_from_deck" ||
        action.actionType === "place_in_source_pendulum_zone" ||
        action.actionType === "replace_field_and_transfer_counters") && action.source.type === "selection") {
      const selection = selections.get(action.source.selectionID);
      const label = action.actionType === "special_summon" ? "Special Summon"
        : action.actionType === "place_face_up_from_deck" ? "Face-up placement from Deck"
        : action.actionType === "set_from_deck" ? "Set from Deck"
        : action.actionType === "place_in_source_pendulum_zone" ? "Pendulum placement" : "Field replacement";
      if (selection?.type === "choose_cards" && (selection.count !== 1 || selection.maximumBound || selection.countFromCostID !== undefined)) context.addIssue({ code: "custom",
        message: `${label} selection must reference a single-card choice: ${action.source.selectionID}`,
        path: [...path, "source", "selectionID"] });
    }
  }));
  effect.activation.forEach(({ selection: { target } }, index) => {
    if (target.distribution !== "one_per_controller") return;
    if (!(target.count.minimum === 2 && target.count.maximum === 2 &&
        ["self", "opponent"].every(side => target.filter.anyOf.some(({ allOf }) =>
          allOf.some(p => p.type === "location" && !p.negated && p.relativePlayer === side)))))
      context.addIssue({ code: "custom", path: ["activation", index, "selection", "target", "distribution"],
        message: "One target per controller requires a pair spanning both sides" });
  });
}

export const spellEffectSchema = activatedEffectSchema.superRefine(validateActivatedEffect);

const spellTrapEffectIdentity = {
  effectId: effectIdSchema,
} as const;

export const continuousSpellTrapEffectSchema = z.strictObject({
  ...spellTrapEffectIdentity,
  effectType: z.literal("continuous"),
  influence: sourceBoundInfluenceOperationSchema,
});

export const conditionResponseEligibilitySchema = z.strictObject({
  type: z.literal("condition_response"),
  matchers: effectMatchersSchema,
});

const cardActivationBase = activatedEffectSchema.extend({
  ...spellTrapEffectIdentity,
  activationKind: z.literal("card_activation"),
});
export const spellTrapCardActivationEffectSchema = cardActivationBase.superRefine(validateActivatedEffect);

const monsterEffectIdentity = { effectId: effectIdSchema } as const;
export function randomHandDiscardEffectSchema(): typeof activatedMonsterEffectSchema {
  return activatedMonsterEffectSchema.superRefine((effect, context) => {
    if (!isRandomHandDiscardEffect(effect)) context.addIssue({ code: "custom", path: ["resolution"],
      message: "Expected a random hand discard" });
  });
}

const sourceObjectTurnLimitSchema = z.strictObject({
  scope: z.literal("source_object"),
  acrossZoneChanges: z.literal(true).optional(),
  whenFaceUpOnField: z.strictObject({
    cardId: cardDefinitionIdSchema,
    maximumUsesPerTurn: z.number().int().positive(),
  }).optional(),
  usageGroupId: usageGroupIdSchema,
  maximumUsesPerTurn: z.number().int().positive(),
});
const activatedEffectTurnLimitSchema = z.discriminatedUnion("scope", [
  sourceObjectTurnLimitSchema,
  cardNameEffectTurnLimitSchema,
]);
const monsterEffectTurnLimit = {
  turnLimit: activatedEffectTurnLimitSchema.optional(),
} as const;
const selfMovedToOwnerGraveyardConditionSchema = z.strictObject({
  type: z.literal("self_moved"),
  destination: z.literal("owner_graveyard"),
  movementCause: z.literal("effect_resolution").optional(),
  method: z.enum(["destroy", "discard"]).optional(),
  fromZone: z.enum(["spell_trap_zone", "hand"]).optional(),
  fromPresentation: z.literal("face_down").optional(),
  causedByOpponentEffect: z.literal(true).optional(),
});
const selfMovedToOwnerGraveyardByEffectConditionSchema = z.strictObject({
  type: z.literal("self_moved"),
  destination: z.literal("owner_graveyard"),
  movementCause: z.literal("effect_resolution"),
  method: z.literal("destroy").optional(),
  fromZone: z.literal("spell_trap_zone").optional(),
  fromPresentation: z.literal("face_down").optional(),
  causedByOpponentEffect: z.literal(true).optional(),
});
const selfMovedToOwnerGraveyardByAnyCauseConditionSchema = z.strictObject({
  type: z.literal("self_moved"),
  destination: z.literal("owner_graveyard"),
});
const selfMovedFromFieldConditionSchema = selfMovedToOwnerGraveyardByAnyCauseConditionSchema.extend({
  fromZone: z.literal("field"),
  fromPresentation: z.literal("face_up").optional(),
  method: z.literal("destroy").optional(),
  summonMethod: z.enum(["fusion_summon", "xyz_summon"]).optional(),
  causedByOpponent: z.literal(true).optional(),
});
const selfBanishedFromFieldConditionSchema = selfMovedFromFieldConditionSchema.extend({
  destination: z.literal("owner_banished"),
  toPresentation: z.literal("face_up"),
});
const selfMovedFromMonsterZoneConditionSchema = selfMovedToOwnerGraveyardByAnyCauseConditionSchema.extend({
  fromZone: z.literal("monster_zone"),
});
const selfFusionMaterialConditionSchema = selfMovedToOwnerGraveyardByAnyCauseConditionSchema.extend({
  asFusionMaterial: z.literal(true),
  fromZone: z.enum(["hand", "monster_zone", "deck"]).optional(),
});
const selfSynchroMaterialConditionSchema = selfMovedFromMonsterZoneConditionSchema.extend({
  asSynchroMaterial: z.literal(true),
});
const selfBattleDestroyedToGraveyardConditionSchema = selfMovedFromMonsterZoneConditionSchema.extend({
  movementCause: z.literal("battle"),
  method: z.literal("destroy"),
});
const selfDestroyedByOpponentConditionSchema = selfMovedToOwnerGraveyardByAnyCauseConditionSchema.extend({
  method: z.literal("destroy"),
  causedByOpponent: z.literal(true),
  fromZone: z.enum(["monster_zone", "field", "hand", "spell_trap_zone"]).optional(),
});
const selfDestroyedByOpponentEffectSchema = selfMovedToOwnerGraveyardConditionSchema.extend({
  method: z.literal("destroy"),
  causedByOpponentEffect: z.literal(true),
  fromZone: selfDestroyedByOpponentConditionSchema.shape.fromZone,
});
const selfDestroyedByOpponentEffectBanishedSchema = selfDestroyedByOpponentEffectSchema.extend({
  destination: z.literal("owner_banished"),
  toPresentation: z.literal("face_up"),
});
const selfBattleDestroyedWithCounterConditionSchema = selfBattleDestroyedToGraveyardConditionSchema.extend({
  withCounter: counterTypeSchema,
});
const selfMovedToOwnerGraveyardByDiscardConditionSchema = z.strictObject({
  type: z.literal("self_moved"),
  destination: z.literal("owner_graveyard"),
  fromZone: z.literal("hand"),
  method: z.literal("discard"),
});
const selfMovedToOwnerBanishedByEffectConditionSchema = z.strictObject({
  type: z.literal("self_moved"),
  destination: z.literal("owner_banished"),
  movementCause: z.literal("effect_resolution"),
  fromZone: z.literal("spell_trap_zone"),
  fromPresentation: z.literal("face_down"),
  toPresentation: z.literal("face_up"),
  causedByOpponentEffect: z.literal(true),
});
export const selfFlipSummonedConditionSchema = z.strictObject({ type: z.literal("self_flip_summoned") });
const selfSpecialSummonedConditionSchema = z.strictObject({
  type: z.literal("self_special_summoned"),
  summonMethod: z.enum(["synchro_summon", "fusion_summon", "link_summon"]).optional(),
  linkMaterialTraits: z.array(monsterTraitSchema).min(1).readonly().optional(),
  procedureEffectId: effectIdSchema.optional(),
});
const selfAttackTargetConditionSchema = z.strictObject({
  type: z.literal("self_selected_as_attack_target"), withoutXyzMaterials: z.literal(true).optional(),
});
const opponentDirectAttackSchema = z.strictObject({ type: z.literal("opponent_direct_attack_declared") });
const anyAttackDeclaredConditionSchema = z.strictObject({ type: z.literal("any_attack_declared") });
const selfAttackDeclaredConditionSchema = z.strictObject({
  type: z.literal("self_attack_declared"), targetAtk: z.literal("higher").optional(),
});
const atomicTriggerConditionSchema = z.union([
  z.strictObject({ type: z.literal("self_drawn") }),
  selfAttackDeclaredConditionSchema,
  z.strictObject({ type: z.literal("opponent_monster_effect_activated") }),
  z.strictObject({ type: z.literal("opponent_spell_card_activated") }),
  z.strictObject({ type: z.literal("opponent_spell_effect_activated") }),
  z.strictObject({ type: z.literal("opponent_trap_effect_activated") }),
  selfMovedToOwnerGraveyardConditionSchema,
  selfMovedFromFieldConditionSchema,
  selfMovedFromMonsterZoneConditionSchema,
  selfMovedToOwnerBanishedByEffectConditionSchema,
  selfBanishedFromFieldConditionSchema,
  z.strictObject({ type: z.literal("self_normal_summoned") }),
  selfFlipSummonedConditionSchema,
  selfSpecialSummonedConditionSchema,
  z.strictObject({ type: z.literal("self_special_summoned_from_hand") }),
]);
export const selfFlippedConditionSchema = z.strictObject({ type: z.literal("self_flipped") });
const otherSynchroSummonedConditionSchema = z.strictObject({ type: z.literal("other_synchro_summoned") });
const damageSummonConditionSchema = z.strictObject({
  type: z.literal("self_summoned_by_damage_effect"),
  effectId: effectIdSchema,
  damageType: z.enum(["effect", "battle"]),
});
const opponentFlipSummonSchema = z.strictObject({ type: z.literal("opponent_flip_summoned") });
const opponentSummonSchema = z.strictObject({ type: z.literal("opponent_normal_or_special_summoned") });
const opponentSpecialSummonSchema = z.strictObject({ type: z.literal("opponent_special_summoned") });
const ownGraveyardRevivalSchema = z.strictObject({ type: z.literal("special_summoned_from_own_graveyard") });
const graveyardBatchConditionSchema = z.strictObject({
  type: z.literal("monsters_sent_to_graveyard_together"),
  minimum: z.number().int().positive(),
});
const opponentDestructionConditionSchema = z.strictObject({
  type: z.literal("own_face_up_monster_destroyed_by_opponent_effect"),
  filter: contextualCardFilterSchema,
});
const handOccasionConditionSchema = z.union([
  z.strictObject({ type: z.literal("self_added_to_hand_except_draw") }),
  z.strictObject({ type: z.literal("own_face_up_monster_card_destroyed_by_effect") }),
  z.strictObject({ type: z.literal("own_face_up_monster_destroyed_to_graveyard_by_opponent_effect"),
    filter: contextualCardFilterSchema }),
  z.strictObject({ type: z.literal("own_non_effect_monster_destroyed"), targetID: z.int().nonnegative() }),
]);
const receivedDamageConditionSchema = z.strictObject({
  type: z.enum(["opponent_damage_on_empty_field", "received_battle_damage"]),
});
export function isReceivedDamageCondition(condition: { readonly type: string }) {
  return condition.type === "opponent_damage_on_empty_field" || condition.type === "received_battle_damage";
}
const battleDestructionConditionSchema = z.strictObject({ type: z.literal("self_destroyed_opponent_after_calculation") });
const selfDealtBattleDamageConditionSchema = z.strictObject({
  type: z.literal("self_dealt_battle_damage"),
  directAttackOnly: z.boolean().optional(),
});
const selfDirectAttackDeclaredConditionSchema = z.strictObject({ type: z.literal("self_direct_attack_declared") });
const graveyardSpecialSummonCondition = z.strictObject({ type: z.literal("self_special_summoned_from_graveyard") });
const ownMonsterDestroyedSchema = z.strictObject({ type: z.literal("own_monster_destroyed") });
const monsterLeftFieldConditionSchema = z.strictObject({
  type: z.literal("monster_left_field"),
  withCounter: counterTypeSchema,
});
// One crossing per actual change on a single card. Aggregate matches within the trigger scope.
const counterThresholdConditionSchema = z.strictObject({
  type: z.literal("counter_threshold_crossed"),
  counterType: counterTypeSchema,
  direction: z.enum(["up", "down"]),
  threshold: z.number().int().nonnegative(),
}).refine(c => c.direction === "down" || c.threshold > 0, "An upward crossing requires a positive threshold");
const ownPendulumLeftFieldSchema = z.strictObject({
  type: z.literal("own_face_up_pendulum_card_left_field"),
  fieldId: cardFieldIdSchema.optional(),
});
const ownNormalSummonSchema = z.strictObject({
  type: z.literal("own_normal_summon"),
  cardId: cardDefinitionIdSchema.optional(),
  fieldId: cardFieldIdSchema.optional(),
});
const pendulumSummonCondition = z.strictObject({ type: z.literal("pendulum_summoned") });
export const triggerConditionSchema = z.union([
  pendulumSummonCondition,
  ownNormalSummonSchema,
  ownPendulumLeftFieldSchema,
  counterThresholdConditionSchema,
  monsterLeftFieldConditionSchema,
  graveyardSpecialSummonCondition,
  selfDirectAttackDeclaredConditionSchema,
  otherSynchroSummonedConditionSchema,
  damageSummonConditionSchema,
  receivedDamageConditionSchema,
  handOccasionConditionSchema,
  ownMonsterDestroyedSchema,
  ownGraveyardRevivalSchema,
  opponentSpecialSummonSchema,
  opponentFlipSummonSchema,
  opponentSummonSchema,
  battleDestructionConditionSchema,
  selfDealtBattleDamageConditionSchema,
  z.strictObject({ type: z.literal("normal_monster_destroyed_by_battle") }),
  controllerBattleDestructionConditionSchema,
  selfBattledDamageStepEndConditionSchema,
  equippedBattleDestructionConditionSchema,
  selfFlippedConditionSchema,
  opponentDirectAttackSchema,
  opponentAttackDeclaredConditionSchema,
  anyAttackDeclaredConditionSchema,
  selfAttackTargetConditionSchema,
  selfBattleDamageTimingConditionSchema,
  controllerBattleDamageTimingConditionSchema,
  atomicTriggerConditionSchema,
  z.strictObject({ type: z.literal("any_of"),
    conditions: z.array(atomicTriggerConditionSchema).min(2).readonly() }),
]);
export const triggerActivationConditionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("controller_has_face_up_monster_with_card_field"),
    fieldId: cardFieldIdSchema,
  }),
]);

const independentIgnitionSchema = activatedEffectSchema.extend({
  activationOaths: activationOathsSchema.optional(),
  ...spellTrapEffectIdentity,
  activationKind: z.literal("effect_activation"),
  activationType: z.literal("ignition"),
  activationLocation: z.enum(["spell_trap_zone", "field_zone", "graveyard"]).optional(),
  activationAndResolutionCondition: zoneEmptySchema.optional(),
  sourceCounterRequirement: z.strictObject({ counterType: counterTypeSchema, minimum: counterAmountSchema }).optional(),
  spellSpeed: z.literal(1).optional(),
  turnLimit: activatedEffectTurnLimitSchema.optional(),
});
const independentOccasionSchema = activatedEffectSchema.extend({
  ...spellTrapEffectIdentity,
  activationKind: z.literal("effect_activation"),
  activationType: z.literal("trigger"),
  spellSpeed: z.literal(1),
  triggerTiming: z.literal("occasion"),
  optional: z.boolean(),
  aggregation: z.literal("once_per_scope"),
  triggerCondition: z.union([
    z.strictObject({ type: z.enum(["opponent_spell_effect_activated", "opponent_monster_effect_activated"]) }),
    ownPendulumLeftFieldSchema,
    ownMonsterDestroyedSchema,
    pendulumSummonCondition,
  ]),
  activationCondition: triggerActivationConditionSchema.optional(),
  turnLimit: activatedEffectTurnLimitSchema.optional(),
});
const pendulumTriggerSchema = independentOccasionSchema.extend({ triggerCondition: pendulumSummonCondition });
const independentEffectBase = z.union([
  independentIgnitionSchema,
  activatedEffectSchema.extend({
    ...spellTrapEffectIdentity,
    activationKind: z.literal("effect_activation"),
    activationType: z.literal("phase_trigger"),
    activationLocation: z.enum(["spell_trap_zone", "field_zone"]).optional(),
    phaseCondition: z.discriminatedUnion("phase", [
      z.strictObject({ phase: z.literal("standby"), turn: z.literal("self"), afterActivation: z.number().int().positive() }),
      z.strictObject({ phase: z.literal("battle"), battleStep: z.literal("end"), turn: z.enum(["self", "opponent", "either"]) }),
    ]),
    spellSpeed: z.literal(1),
    optional: z.literal(false),
    turnLimit: activatedEffectTurnLimitSchema.optional(),
  }),
  activatedEffectSchema.extend({
    ...spellTrapEffectIdentity,
    activationKind: z.literal("effect_activation"),
    activationType: z.literal("trigger"),
    spellSpeed: z.literal(1),
    triggerTiming: z.enum(["when", "occasion"]),
    optional: z.literal(true),
    aggregation: z.literal("once_per_scope"),
    triggerCondition: ownNormalSummonSchema,
    turnLimit: activatedEffectTurnLimitSchema.optional(),
  }),
  independentOccasionSchema,
]);
export interface IndependentEffectUnion extends z.ZodUnion<typeof independentEffectBase.options> {}
export const spellTrapIndependentEffectSchema: IndependentEffectUnion =
  independentEffectBase.superRefine(validateActivatedEffect);

const summonNegationSchema = z.strictObject({
  methods: z.array(z.enum(["normal", "flip", "special_summon_monster", "link_summon", "contact_summon", "synchro_summon", "xyz_summon", "pendulum_summon"])).min(1).readonly(),
  summoningPlayer: z.enum(["self", "opponent", "either"]),
  monsterCount: z.number().int().positive().optional(),
  minimumLevel: monsterLevelSchema.optional(),
  resolution: z.literal("negate_and_destroy"),
});
export type SummonNegation = z.infer<typeof summonNegationSchema>;

export const continuousTrapIndependentEffectSchema = z.union([
  activatedEffectSchema.extend({
    ...spellTrapEffectIdentity,
    activationKind: z.literal("effect_activation"),
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    mayActivateWithCard: z.literal(true).optional(),
    usableByEitherPlayer: z.literal(true).optional(),
    summonNegation: summonNegationSchema.optional(),
    activationCondition: lifePointsSchema.optional(),
    activationEligibility: conditionResponseEligibilitySchema.optional(),
    turnLimit: activatedEffectTurnLimitSchema.optional(),
  }),
  activatedEffectSchema.extend({
    ...spellTrapEffectIdentity,
    activationKind: z.literal("effect_activation"),
    activationType: z.literal("trigger"),
    spellSpeed: z.literal(1),
    triggerTiming: z.literal("occasion"),
    optional: z.boolean(),
    aggregation: z.literal("once_per_scope"),
    triggerCondition: z.union([
      z.strictObject({ type: z.literal("opponent_trap_effect_activated") }),
      monsterLeftFieldConditionSchema,
      counterThresholdConditionSchema,
    ]),
    activationCondition: triggerActivationConditionSchema.optional(),
    turnLimit: activatedEffectTurnLimitSchema.optional(),
  }),
]).superRefine(validateActivatedEffect);

const graveyardTrapQuickEffectSchema = activatedEffectSchema.extend({
  graveyardTiming: z.strictObject({
    turn: z.enum(["self", "opponent", "either"]).optional(),
    exceptTurnSentToGraveyard: z.literal(true).optional(),
  }).optional(),
  ...spellTrapEffectIdentity,
  activationKind: z.literal("effect_activation"),
  activationType: z.literal("quick"),
  activationLocation: z.literal("graveyard"),
  spellSpeed: z.literal(2),
  turnLimit: activatedEffectTurnLimitSchema.optional(),
}).superRefine(validateActivatedEffect);

const graveyardTriggerBase = activatedEffectSchema.extend({
  ...spellTrapEffectIdentity,
  activationKind: z.literal("effect_activation"),
  activationType: z.literal("trigger"),
  activationLocation: z.literal("graveyard"),
  spellSpeed: z.literal(1),
  triggerTiming: z.literal("occasion"),
  optional: z.literal(true),
  aggregation: z.literal("once_per_scope"),
  turnLimit: activatedEffectTurnLimitSchema.optional(),
});
const graveyardEquipTriggerEffectSchema = graveyardTriggerBase.extend({
  optional: z.boolean(),
  triggerCondition: selfMovedToOwnerGraveyardByAnyCauseConditionSchema.extend({
    fromZone: z.literal("spell_trap_zone"),
    wasEquipped: z.literal(true),
    equippedMonsterTributed: z.literal(true).optional(),
  }),
}).superRefine(validateActivatedEffect);
type GraveyardEquipTriggerEffect = z.infer<typeof graveyardEquipTriggerEffectSchema>;

const graveyardTrapTriggerEffectSchema = graveyardTriggerBase.extend({
  triggerCondition: selfMovedToOwnerGraveyardByEffectConditionSchema,
}).superRefine(validateActivatedEffect);

const graveyardSpellTriggerEffectSchema = graveyardTriggerBase.extend({
  resolution: requiredResolution,
  optional: z.boolean(),
  triggerCondition: selfMovedToOwnerGraveyardByEffectConditionSchema,
}).superRefine(validateActivatedEffect);
type GraveyardSpellTriggerEffect = z.infer<typeof graveyardSpellTriggerEffectSchema>;

const leaveFieldTrapTriggerEffectSchema = graveyardTriggerBase.extend({
  resolution: requiredResolution,
  optional: z.literal(false),
  triggerCondition: selfMovedFromFieldConditionSchema,
}).superRefine(validateActivatedEffect);

const destroyedTrapTriggerEffectSchema = graveyardTriggerBase.extend({
  resolution: requiredResolution,
  optional: z.literal(false),
  triggerCondition: selfMovedToOwnerGraveyardByEffectConditionSchema
    .omit({ fromPresentation: true }).required(),
}).superRefine(validateActivatedEffect);

const banishedTrapTriggerEffectSchema = activatedEffectSchema.extend({
  ...spellTrapEffectIdentity,
  activationKind: z.literal("effect_activation"),
  activationType: z.literal("trigger"),
  activationLocation: z.literal("banished"),
  spellSpeed: z.literal(1),
  triggerTiming: z.literal("occasion"),
  optional: z.literal(true),
  aggregation: z.literal("once_per_scope"),
  triggerCondition: selfMovedToOwnerBanishedByEffectConditionSchema,
  turnLimit: activatedEffectTurnLimitSchema.optional(),
}).superRefine(validateActivatedEffect);

export const graveyardTrapIndependentEffectSchema = z.union([
  graveyardTrapQuickEffectSchema,
  graveyardTrapTriggerEffectSchema,
  destroyedTrapTriggerEffectSchema,
  graveyardTriggerBase.extend({
    triggerTiming: z.literal("when"),
    triggerCondition: z.strictObject({ type: z.literal("normal_monster_destroyed_by_battle") }),
  }).superRefine(validateActivatedEffect),
]);

export interface SpellTrapEffectUnion extends z.ZodUnion<readonly [
  typeof spellTrapCardActivationEffectSchema, typeof spellTrapIndependentEffectSchema, typeof continuousSpellTrapEffectSchema,
]> {}
export const spellTrapEffectMemberSchema: SpellTrapEffectUnion = z.union([
  spellTrapCardActivationEffectSchema,
  spellTrapIndependentEffectSchema,
  continuousSpellTrapEffectSchema,
]);

export interface ContinuousTrapEffectUnion extends z.ZodUnion<readonly [
  typeof spellTrapCardActivationEffectSchema, typeof continuousTrapIndependentEffectSchema,
  typeof graveyardTrapQuickEffectSchema, typeof leaveFieldTrapTriggerEffectSchema, typeof continuousSpellTrapEffectSchema,
]> {}
const continuousTrapEffectMemberSchema: ContinuousTrapEffectUnion = z.union([
  spellTrapCardActivationEffectSchema,
  continuousTrapIndependentEffectSchema,
  graveyardTrapQuickEffectSchema,
  leaveFieldTrapTriggerEffectSchema,
  continuousSpellTrapEffectSchema,
]);

type UsageLimit = z.infer<typeof activatedEffectTurnLimitSchema>;

function validateUsageGroup(
  groups: Map<string, UsageLimit>, limit: UsageLimit | undefined, index: number, context: z.RefinementCtx,
): void {
  if (!limit) return;
  const previous = groups.get(limit.usageGroupId);
  if (!previous) {
    groups.set(limit.usageGroupId, limit);
  } else if (previous.scope !== limit.scope) {
    context.addIssue({ code: "custom", path: [index, "turnLimit", "scope"],
      message: "Usage group cannot mix scopes" });
  } else if (limit.scope === "card_name_effect_usage" && previous.maximumUsesPerTurn !== limit.maximumUsesPerTurn) {
    context.addIssue({ code: "custom", path: [index, "turnLimit", "maximumUsesPerTurn"],
      message: `Card-name usage group ${limit.usageGroupId} has inconsistent maximum uses` });
  }
}

function validateSpellTrapEffects(
  effects: readonly (z.infer<typeof spellTrapEffectMemberSchema> | GraveyardEquipTriggerEffect | GraveyardSpellTriggerEffect |
    z.infer<typeof leaveFieldTrapTriggerEffectSchema> | z.infer<typeof continuousTrapIndependentEffectSchema> |
    z.infer<typeof graveyardTrapIndependentEffectSchema> |
    z.infer<typeof banishedTrapTriggerEffectSchema>)[],
  context: z.RefinementCtx,
  chooseActivation = false,
): void {
  const ids = new Set<number>();
  let cardActivationCount = 0;
  const groups = new Map<string, UsageLimit>();
  effects.forEach((effect, index) => {
    if (ids.has(effect.effectId)) {
      context.addIssue({
        code: "custom",
        message: `Duplicate Spell/Trap effect ID: ${effect.effectId}`,
        path: [index, "effectId"],
      });
    }
    ids.add(effect.effectId);
    if ("activationKind" in effect &&
        effect.activationKind === "card_activation" && ++cardActivationCount > 1 && !chooseActivation) {
      context.addIssue({
        code: "custom",
        message: "Spell/Trap cards may declare at most one card activation effect",
        path: [index, "activationKind"],
      });
    }
    if ("turnLimit" in effect) validateUsageGroup(groups, effect.turnLimit, index, context);
  });
}

export const spellTrapEffectsSchema = z.array(spellTrapEffectMemberSchema).superRefine(
  (effects, context) => {
    validateSpellTrapEffects(effects, context);
  },
).readonly();

function validateNonContinuousSpellEffects(effects: readonly SpellTrapEffectMember[], context: z.RefinementCtx, chooseActivation = false) {
  validateSpellTrapEffects(effects, context, chooseActivation);
  effects.forEach((effect, index) => {
    if (!("activationKind" in effect)) {
      context.addIssue({
        code: "custom",
        message: "Non-continuous Spell cards cannot declare continuous effects",
        path: [index, "effectType"],
      });
    } else if (effect.activationKind === "effect_activation" &&
        (!("activationLocation" in effect) || effect.activationLocation !== "graveyard")) {
      context.addIssue({
        code: "custom",
        message: "Non-continuous Spell independent effects must activate from the graveyard",
        path: [index, "activationLocation"],
      });
    }
  });
}

const nonContinuousSpellEffectsSchema = z.array(z.union([
  cardActivationBase.extend({
    activationOaths: activationOathsSchema.optional(),
    tributeSummonAfterResolution: immediateTributeSchema.optional(),
  }).superRefine((effect, context) => validateActivatedEffect(effect, context, "standard_spell")),
  spellTrapIndependentEffectSchema,
  continuousSpellTrapEffectSchema,
  graveyardSpellTriggerEffectSchema,
])).readonly();

export const continuousTrapEffectsSchema = z.array(continuousTrapEffectMemberSchema).superRefine(
  validateSpellTrapEffects,
).readonly();

export const normalTrapCardActivationEffectSchema = activatedEffectSchema.extend({
  activationOaths: activationOathsSchema.optional(),
  ...spellTrapEffectIdentity,
  activationKind: z.literal("card_activation"),
  activationEligibility: z.union([conditionResponseEligibilitySchema, z.strictObject({ type: z.literal("summon_success"),
    summoningPlayer: z.enum(["self", "opponent"]).optional(),
    minimumAtk: z.number().int().nonnegative().optional(),
    maximumAtk: z.number().int().nonnegative().optional(), }), z.strictObject({
    type: z.literal("event_response"),
    condition: opponentAttackDeclaredConditionSchema,
  })]).optional(),
}).superRefine((effect, context) => validateActivatedEffect(effect, context, "normal_trap"));

export const counterTrapCardActivationEffectSchema = activatedEffectSchema.extend({
  ...spellTrapEffectIdentity,
  activationKind: z.literal("card_activation"),
  activationEligibility: z.union([conditionResponseEligibilitySchema, z.strictObject({ type: z.literal("summon_response") })]),
  /** A procedure response can stand alone or share costs with a Chain response. */
  summonNegation: summonNegationSchema.optional(),
}).refine(effect => effect.activationEligibility.type !== "summon_response" ||
  (effect.summonNegation !== undefined && !effect.resolution.length),
  "Summon response resolution is declared by summonNegation").superRefine(validateActivatedEffect);

export interface NormalTrapEffectUnion extends z.ZodUnion<readonly [
  typeof normalTrapCardActivationEffectSchema, typeof graveyardTrapIndependentEffectSchema, typeof banishedTrapTriggerEffectSchema,
]> {}
const normalTrapEffectMemberSchema: NormalTrapEffectUnion = z.union([
  normalTrapCardActivationEffectSchema,
  graveyardTrapIndependentEffectSchema,
  banishedTrapTriggerEffectSchema,
]);
const normalTrapEffectsSchema = z.array(normalTrapEffectMemberSchema).superRefine(
  validateSpellTrapEffects,
).readonly();

export type SpellTrapEffectMember = GraveyardEquipTriggerEffect | GraveyardSpellTriggerEffect | z.infer<typeof spellTrapEffectMemberSchema> |
  z.infer<typeof continuousTrapIndependentEffectSchema> |
  z.infer<typeof normalTrapCardActivationEffectSchema> |
  z.infer<typeof counterTrapCardActivationEffectSchema>;
export type ContinuousSpellTrapEffect = z.infer<typeof continuousSpellTrapEffectSchema>;
export type SpellTrapCardActivationEffect = z.infer<typeof spellTrapCardActivationEffectSchema> |
  z.infer<typeof normalTrapCardActivationEffectSchema> |
  z.infer<typeof counterTrapCardActivationEffectSchema>;
export type SpellTrapIndependentEffect = GraveyardEquipTriggerEffect | GraveyardSpellTriggerEffect | z.infer<typeof spellTrapIndependentEffectSchema>;
export type ContinuousTrapIndependentEffect = z.infer<typeof continuousTrapIndependentEffectSchema>;
export type GraveyardTrapIndependentEffect = z.infer<typeof graveyardTrapIndependentEffectSchema> |
  z.infer<typeof leaveFieldTrapTriggerEffectSchema>;
export type BanishedTrapTriggerEffect = z.infer<typeof banishedTrapTriggerEffectSchema>;
export type TrapIndependentEffect = ContinuousTrapIndependentEffect | GraveyardTrapIndependentEffect |
  BanishedTrapTriggerEffect;

export function spellTrapCardActivationEffect(
  effects: readonly (SpellTrapEffectMember | GraveyardTrapIndependentEffect |
    BanishedTrapTriggerEffect)[],
  effectId?: number,
): SpellTrapCardActivationEffect | undefined {
  return effects.find((effect): effect is SpellTrapCardActivationEffect =>
    "activationKind" in effect && effect.activationKind === "card_activation" &&
    (effectId === undefined || effect.effectId === effectId));
}

export function spellTrapIndependentEffectById(
  effects: readonly SpellTrapEffectMember[],
  effectId: number,
): SpellTrapIndependentEffect | undefined {
  return effects.find((effect): effect is SpellTrapIndependentEffect =>
    "activationKind" in effect && effect.activationKind === "effect_activation" &&
    effect.effectId === effectId);
}
const triggerEffectCommon = {
  activationOaths: activationOathsSchema.optional(),
  ...monsterEffectIdentity,
  ...monsterEffectTurnLimit,
  activationType: z.literal("trigger"),
  spellSpeed: z.literal(1),
  aggregation: z.literal("once_per_scope"),
} as const;
const optionalTriggerEffectCommon = {
  ...triggerEffectCommon,
  optional: z.literal(true),
  activationAndResolutionCondition: z.strictObject({
    type: z.literal("no_other_cards_in_hand_or_on_field"),
  }).optional(),
  optionalTriggerChainLimit: z.literal("hand_self_special_summon").optional(),
} as const;
const mandatoryTriggerEffectCommon = {
  ...triggerEffectCommon,
  optional: z.literal(false),
  triggerTiming: z.literal("occasion"),
  printedTimingTag: z.literal("when").optional(),
} as const;
const phaseTriggerEffectSchema = activatedEffectSchema.extend({
  ...monsterEffectIdentity,
  activationType: z.literal("trigger"),
  spellSpeed: z.literal(1),
  activationLocation: z.enum(["monster_zone", "graveyard", "banished"]),
  optional: z.boolean(),
  activationAndResolutionCondition: zoneEmptySchema.optional(),
  phaseCondition: z.strictObject({
    afterBattleThisTurn: z.literal(true).optional(),
    afterDestroyingMonsterByBattleThisTurn: z.literal(true).optional(),
    afterSelfNormalSummonThisTurn: effectIdSchema.optional(),
    afterNormalSummonOrFlipThisTurn: z.literal(true).optional(),
    noFaceUpSameName: z.literal(true).optional(),
    afterSelfBanishment: effectIdSchema.optional(),
    sameTurnAsBanishment: z.literal(true).optional(),
    afterSelfTributeNegation: effectIdSchema.optional(),
    turn: z.enum(["self", "opponent", "either"]),
    phase: rulesetPhaseSchema,
    sourcePosition: z.enum(["attack", "face_up_defense"]).optional(),
    sourcePositionTiming: z.enum(["activation", "activation_and_resolution"]).optional(),
    battleStep: battleStepSchema.optional(),
  }).refine(({ phase, battleStep }) => battleStep === undefined || phase === "battle",
    "Battle step requires battle phase"),
}).refine(effect => {
  const condition = effect.phaseCondition;
  if ((condition.afterSelfNormalSummonThisTurn !== undefined || condition.afterNormalSummonOrFlipThisTurn || condition.afterBattleThisTurn || condition.afterDestroyingMonsterByBattleThisTurn) && effect.activationLocation !== "monster_zone") return false;
  if (effect.activationLocation === "banished")
    return condition.afterSelfBanishment !== undefined && condition.afterSelfTributeNegation === undefined &&
      !condition.sourcePosition && !condition.sourcePositionTiming;
  if (condition.afterSelfBanishment !== undefined || condition.sameTurnAsBanishment) return false;
  if (effect.activationLocation === "graveyard")
    return effect.optional && !condition.sourcePosition && !condition.sourcePositionTiming;
  return condition.afterSelfTributeNegation === undefined &&
    (condition.sourcePositionTiming === undefined || condition.sourcePosition !== undefined);
}, "Phase conditions must match their activation zone and source position");
export const damageTimingQuickEligibilitySchema = z.union([z.strictObject({
  type: z.literal("damage_timing"), timing: z.enum(["calculation", "after_calculation"]), condition: z.literal("opponent_attacking"),
}), z.strictObject({
  type: z.literal("damage_timing"), timing: z.literal("calculation"),
  condition: z.strictObject({ type: z.literal("monster_battle"), cardFieldId: cardFieldIdSchema.optional() }),
})]);
// Keep the original flat union and branch order. Naming its parts keeps declaration
// emit from expanding every nested effect schema into each parent type.
const initialTriggerSchemas = [
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: otherSynchroSummonedConditionSchema,
    requireFaceUpAtResolution: z.literal(true).optional(),
    resolution: requiredResolution,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    resolution: requiredResolution,
    triggerCondition: damageSummonConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    resolution: requiredResolution,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: z.union([
      selfSpecialSummonedConditionSchema,
      graveyardSpecialSummonCondition,
    ]),
  }).refine(effect => {
    return (effect.triggerCondition.type === "self_special_summoned_from_graveyard") ===
        (effect.printedTimingTag === "when");
  }, "Mandatory Special Summon requires matching printed timing"),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    resolution: requiredResolution,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: z.strictObject({ type: z.literal("self_normal_summoned") }),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([selfBattledDamageStepEndConditionSchema, controllerBattleDestructionConditionSchema]),
    optionalTriggerChainLimit: z.undefined().optional(),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.undefined().optional(),
    activationLocations: z.tuple([z.literal("monster_zone"), z.literal("graveyard"), z.literal("banished")]),
    triggerTiming: z.literal("when"),
    triggerCondition: selfBattledDamageStepEndConditionSchema,
    optionalTriggerChainLimit: z.undefined().optional(),
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.undefined().optional(),
    activationLocations: z.tuple([z.literal("monster_zone"), z.literal("graveyard")]),
    triggerCondition: selfBattledDamageStepEndConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: selfBattledDamageStepEndConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("spell_trap_zone"),
    equippedByEffectId: z.number().int().positive(),
    triggerCondition: equippedBattleDestructionConditionSchema,
    resolution: requiredResolution,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    resolution: requiredResolution,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: z.strictObject({
      type: z.literal("any_of"),
      conditions: z.array(z.strictObject({
        type: z.enum(["self_normal_summoned", "self_flip_summoned", "self_special_summoned"]),
      })).min(2).refine(conditions => {
        const types = new Set(conditions.map(condition => condition.type));
        return types.size === conditions.length && types.has("self_normal_summoned");
      }).readonly(),
    }),
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: z.union([selfFlippedConditionSchema, opponentFlipSummonSchema]),
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    resolution: requiredResolution,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: selfDealtBattleDamageConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("graveyard"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([controllerBattleDamageTimingConditionSchema, opponentSpecialSummonSchema]),
    optionalTriggerChainLimit: z.undefined().optional(),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([selfBattleDamageTimingConditionSchema, battleDestructionConditionSchema, selfDealtBattleDamageConditionSchema]),
    optionalTriggerChainLimit: z.undefined().optional(),
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: z.union([selfBattleDamageTimingConditionSchema, battleDestructionConditionSchema, selfAttackTargetConditionSchema]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([opponentAttackDeclaredConditionSchema, anyAttackDeclaredConditionSchema, opponentSummonSchema]),
    optionalTriggerChainLimit: z.undefined().optional(),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("hand"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([
      opponentDirectAttackSchema, z.strictObject({ type: z.literal("self_drawn") }), receivedDamageConditionSchema, ownGraveyardRevivalSchema, opponentSpecialSummonSchema,
    ]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.undefined().optional(),
    activationLocations: z.tuple([z.literal("hand"), z.literal("graveyard")]),
    triggerTiming: z.literal("when"),
    triggerCondition: opponentSpecialSummonSchema,
  }),
] as const;
const duelLimit = {
  duelLimit: z.strictObject({
    scope: z.literal("card_name_effect_usage"),
    usageGroupId: usageGroupIdSchema,
    maximumUsesPerDuel: z.literal(1),
  }).optional(),
};
const ignitionLimits = { ...monsterEffectTurnLimit, ...duelLimit };
const differentNameMemberConditionSchema = z.strictObject({ type: z.literal("controller_has_different_name_member"), fieldId: cardFieldIdSchema });

const ignitionAndQuickSchemas = [
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...ignitionLimits,
    activationType: z.literal("ignition"),
    activationLocation: z.literal("spell_trap_zone"),
    equippedByEffectId: z.number().int().positive(),
  }),
  activatedEffectSchema.extend({
    effectIdentity: effectIdentitySchema.optional(),
    activationCondition: z.union([
      z.strictObject({ type: z.literal("self_attacked_this_turn") }),
      differentNameMemberConditionSchema,
      differentNameMemberConditionSchema.extend({ type: z.literal("controller_has_other_member") }),
    ]).optional(),
    mainPhase: z.enum(["main1", "main2"]).optional(),
    attackOnlyTargetThisTurn: targetSourceSchema.shape.targetID.optional(),
    prohibitSelfAttackThisTurn: z.literal(true).optional(),
    activationOaths: activationOathsSchema.optional(),
    ...monsterEffectIdentity,
    ...ignitionLimits,
    activationType: z.literal("ignition"),
  }).superRefine((effect, context) => {
    if (effect.attackOnlyTargetThisTurn === undefined) return;
    const target = effect.activation.find(a => a.selection.target.targetID === effect.attackOnlyTargetThisTurn)?.selection.target;
    if (!target || target.count.minimum !== 1 || target.count.maximum !== 1)
      context.addIssue({ code: "custom", path: ["attackOnlyTargetThisTurn"], message: "Expected a single declared target" });
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...ignitionLimits,
    activationType: z.literal("ignition"),
    activationLocation: z.literal("hand"),
    activationCondition: z.strictObject({
      type: z.literal("own_monsters_all_members"), fieldId: cardFieldIdSchema,
    }).optional(),
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...ignitionLimits,
    activationType: z.literal("ignition"),
    activationLocation: z.literal("graveyard"),
    activationCondition: z.strictObject({
      type: z.literal("own_face_up_monster_exists"),
      attribute: monsterAttributeSchema,
      maxLevel: z.number().int().positive(),
    }).optional(),
  }).refine(effect => !effect.cost.some(action =>
    action.actionType === "reveal" && action.card.type === "effect_source" ||
    ((action.actionType === "discard" || action.actionType === "send_to_grave") &&
      action.card.type === "effect_source")),
    { path: ["cost"], message: "A graveyard source cannot be revealed, discarded or sent to the graveyard" }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.enum(["graveyard", "monster_zone"]),
    activationEligibility: damageTimingQuickEligibilitySchema,
  }).refine(effect => effect.activationLocation === "graveyard" ||
    effect.activationEligibility.condition !== "opponent_attacking", "Opponent attack revival requires a graveyard source"),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.enum(["hand", "monster_zone", "graveyard"]),
    activationEligibility: z.strictObject({
      type: z.literal("free_timing"),
      summonedMonsterCountThisTurn: z.strictObject({
        relativePlayer: z.enum(["self", "opponent"]), minimum: z.int().positive(),
      }).optional(),
      requiresNegatedMonster: z.literal(true).optional(),
    }),
    activationAndResolutionCondition: differentNameMemberConditionSchema.optional(),
    oncePerChain: z.literal(true).optional(),
    afterResolution: z.literal("synchro_summon_with_source").optional(),
    activationTiming: z.strictObject({
      battlingMonster: z.strictObject({ cardFieldId: cardFieldIdSchema.optional(), attribute: monsterAttributeSchema.optional() }).optional(),
      turn: z.enum(["self", "opponent", "either"]),
      phases: z.array(rulesetPhaseSchema).min(1).superRefine((phases, context) => {
        if (new Set(phases).size !== phases.length) {
          context.addIssue({ code: "custom", message: "Quick-effect phases must be unique" });
        }
      }),
    }),
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.undefined().optional(),
    activationLocations: z.tuple([z.literal("hand"), z.literal("monster_zone")]).readonly(),
    activationEligibility: conditionResponseEligibilitySchema,
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.literal("hand"),
    activationEligibility: conditionResponseEligibilitySchema,
    activationCondition: zoneEmptySchema.optional(),
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.literal("monster_zone"),
    activationEligibility: z.strictObject({ type: z.literal("summon_response") }),
    summonNegation: summonNegationSchema,
    resolution: activatedEffectSchema.shape.resolution.refine(segments => !segments.length,
      "Summon response resolution is declared by summonNegation"),
  }),
  activatedEffectSchema.extend({
    ...monsterEffectIdentity,
    ...monsterEffectTurnLimit,
    activationType: z.literal("quick"),
    spellSpeed: z.literal(2),
    activationLocation: z.literal("monster_zone"),
    activationEligibility: conditionResponseEligibilitySchema,
    requireFaceUpAtResolution: z.literal(true).optional(),
  }).refine(effect => !effect.cost.some(action =>
    action.actionType === "reveal" && action.card.type === "effect_source" ||
    (action.actionType === "discard" && action.card.type === "effect_source")),
    { path: ["cost"], message: "A field response source cannot be revealed or discarded from hand" }),
] as const;
const remainingTriggerSchemas = [
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("hand"),
    triggerTiming: z.literal("occasion"),
    triggerCondition: handOccasionConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerCondition: selfAttackDeclaredConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerTiming: z.literal("occasion"),
    triggerCondition: z.union([
      z.strictObject({ type: z.literal("opponent_spell_card_activated") }),
      z.strictObject({ type: z.literal("opponent_spell_effect_activated") }),
      z.strictObject({ type: z.literal("opponent_trap_effect_activated") }),
      z.strictObject({ type: z.literal("opponent_monster_effect_activated") }),
      selfAttackDeclaredConditionSchema,
      z.strictObject({
        type: z.literal("any_of"),
        conditions: z.array(z.strictObject({
          type: z.enum(["opponent_spell_effect_activated", "opponent_trap_effect_activated"]),
        })).length(2).refine(([first, second]) => first?.type !== second?.type).readonly(),
      }),
      selfDirectAttackDeclaredConditionSchema,
      z.strictObject({ type: z.literal("any_of"), conditions: z.array(z.union([
        selfAttackDeclaredConditionSchema,
        z.strictObject({ type: z.literal("opponent_monster_effect_activated") }),
      ])).min(2).readonly() }),
    ]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("monster_zone"),
    triggerTiming: z.enum(["occasion", "when"]),
    afterGeminiSummon: z.literal(true).optional(),
    activationChoiceGroup: z.string().min(1).optional(),
    triggerCondition: z.union([
      z.strictObject({ type: z.literal("self_normal_summoned") }),
      selfFlipSummonedConditionSchema,
      selfSpecialSummonedConditionSchema,
      z.strictObject({ type: z.literal("self_special_summoned_from_hand") }),
      z.strictObject({ type: z.literal("any_of"), conditions: z.array(z.union([
        z.strictObject({ type: z.literal("self_normal_summoned") }),
      selfFlipSummonedConditionSchema,
        selfSpecialSummonedConditionSchema,
        z.strictObject({ type: z.literal("self_special_summoned_from_hand") }),
      ])).min(2).readonly() }),
    ]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("graveyard"),
    triggerTiming: z.literal("occasion"),
    triggerCondition: selfMovedToOwnerGraveyardByEffectConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("graveyard"),
    triggerTiming: z.literal("occasion"),
    triggerCondition: z.union([
      selfMovedToOwnerGraveyardByAnyCauseConditionSchema,
      selfMovedToOwnerGraveyardByDiscardConditionSchema,
      selfMovedFromFieldConditionSchema,
      selfMovedFromMonsterZoneConditionSchema,
      selfFusionMaterialConditionSchema,
      selfSynchroMaterialConditionSchema,
      selfBattleDestroyedWithCounterConditionSchema,
      opponentDestructionConditionSchema,
      graveyardBatchConditionSchema,
    ]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("graveyard"),
    triggerTiming: z.literal("when"),
    triggerCondition: z.union([
      selfMovedToOwnerGraveyardByAnyCauseConditionSchema,
      selfMovedFromFieldConditionSchema,
      selfBattleDestroyedToGraveyardConditionSchema,
    ]),
  }),
  activatedEffectSchema.extend({
    ...optionalTriggerEffectCommon,
    activationLocation: z.literal("banished"),
    triggerTiming: z.enum(["occasion", "when"]),
    triggerCondition: selfBanishedFromFieldConditionSchema,
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    resolution: requiredResolution,
    activationLocation: z.literal("graveyard"),
    triggerCondition: selfMovedToOwnerGraveyardByDiscardConditionSchema,
    printedTimingTag: z.undefined().optional(),
  }).superRefine((effect, context) => {
    effect.resolution.forEach((segment, i) => segment.actions.forEach((action, j) => {
      if (action.actionType === "special_summon" && action.source.type === "effect_source" &&
          action.summonMethod === "fusion_summon") {
        context.addIssue({ code: "custom", path: ["resolution", i, "actions", j, "summonMethod"],
          message: "The discarded source cannot be Fusion Summoned from the graveyard" });
      }
    }));
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("graveyard"),
    triggerCondition: z.union([
      selfMovedToOwnerGraveyardByAnyCauseConditionSchema,
      selfMovedFromFieldConditionSchema,
      selfBattleDestroyedToGraveyardConditionSchema,
      selfDestroyedByOpponentConditionSchema,
      selfDestroyedByOpponentEffectSchema,
    ]),
  }),
  activatedEffectSchema.extend({
    ...mandatoryTriggerEffectCommon,
    activationLocation: z.literal("banished"),
    triggerCondition: z.union([selfBanishedFromFieldConditionSchema, selfDestroyedByOpponentEffectBanishedSchema]),
  }),
  phaseTriggerEffectSchema,
] as const;
type ActivatedMonsterSchemas = readonly [
  ...typeof initialTriggerSchemas, ...typeof ignitionAndQuickSchemas, ...typeof remainingTriggerSchemas,
];
export const activatedMonsterEffectSchema: z.ZodUnion<ActivatedMonsterSchemas> = z.union([
  ...initialTriggerSchemas, ...ignitionAndQuickSchemas, ...remainingTriggerSchemas,
]).superRefine(validateActivatedEffect);

const monsterDistributionSchema = z.enum(["controller_has_no_monsters", "only_opponent_has_monsters"]);

export const unclassifiedMonsterEffectSchema = z.strictObject({
  ...monsterEffectIdentity,
  ...duelLimit,
  effectType: z.literal("unclassified"),
  ruleAction: z.union([z.strictObject({
    type: z.literal("special_summon_self"),
    source: z.literal("hand"),
    timing: z.literal("own_main_phase"),
    payHalfLifePoints: z.literal(true).optional(),
    condition: z.union([
      z.strictObject({
        type: z.literal("send_hand_monster_to_grave"),
        maxLevel: z.number().int().positive().optional(),
        lowerLevelByPayment: z.literal(true).optional(),
      }),
      z.strictObject({ type: z.literal("only_card_in_hand") }),
      z.strictObject({ type: z.literal("opponent_has_printed_chain_response") }),
      z.strictObject({ type: z.literal("banish_member_monster"), fieldId: cardFieldIdSchema }),
      z.strictObject({ type: z.literal("discard_hand_monster"), attribute: monsterAttributeSchema.optional() }),
      differentNameMemberConditionSchema,
      monsterDistributionSchema,
      z.strictObject({
        type: z.literal("controller_graveyard_monster_count"),
        count: z.number().int().nonnegative(),
        attribute: monsterAttributeSchema.optional(),
        race: monsterRaceSchema.optional(),
      }),
    ]),
    positions: z.tuple([
      z.literal("attack"),
      z.literal("face_up_defense"),
    ]),
  }), z.strictObject({
    type: z.literal("normal_summon_self_without_tribute"),
    source: z.literal("hand"),
    timing: z.literal("own_main_phase"),
    condition: monsterDistributionSchema.optional(),
    summonForm: z.enum(["summon", "set"]).optional(),
  }), z.strictObject({ type: z.literal("redirect_face_up_self_to_deck_top") })]),
});

interface MonsterEffectUnion extends z.ZodUnion<readonly [
  typeof activatedMonsterEffectSchema, typeof unclassifiedMonsterEffectSchema, typeof continuousSpellTrapEffectSchema,
]> {}
export const monsterEffectSchema: MonsterEffectUnion = z.union([
  activatedMonsterEffectSchema,
  unclassifiedMonsterEffectSchema,
  continuousSpellTrapEffectSchema,
]);

const fusionMaterialRequirementSchema = z.union([
  z.strictObject({ currentNameId: cardDefinitionIdSchema }),
  z.strictObject({ definitionId: cardDefinitionIdSchema }),
  z.strictObject({ attribute: monsterAttributeSchema }),
  z.strictObject({ race: monsterRaceSchema }),
  z.strictObject({ levelMin: monsterLevelSchema }),
  z.strictObject({ level: monsterLevelSchema }),
  z.strictObject({ fieldId: cardFieldIdSchema }),
  z.strictObject({ monsterTrait: z.enum(["normal", "tuner"]) }),
  z.strictObject({ atkMax: monsterStatSchema }),
]);
export type FusionMaterialRequirement = z.infer<typeof fusionMaterialRequirementSchema>;

export type FusionMaterialKey = z.infer<typeof materialKeySchema>;

const fusionMaterialGroupSchema = z.strictObject({
  count: z.number().int().positive(),
  filter: fusionMaterialRequirementSchema.optional(),
  same: z.array(materialKeySchema).min(1).readonly().optional(),
  different: materialKeySchema.optional(),
}).readonly();
export type FusionMaterialGroup = z.infer<typeof fusionMaterialGroupSchema>;

const fixedFusionRecipeSchema = z.array(z.union([fusionMaterialRequirementSchema, fusionMaterialGroupSchema]))
  .superRefine((recipe, context) => {
    const total = fusionMaterialCount(recipe);
    if (total < 2 || total > 5)
      context.addIssue({ code: "custom", message: "Fusion requires two through five materials" });

    let hasSame = false;
    recipe.forEach((group, index) => {
      if (!("count" in group)) return;
      const issue = (key: "same" | "different", message: string) =>
        context.addIssue({ code: "custom", path: [index, key], message });
      const { count, same, different } = group;
      if (same) {
        if (count === 1) issue("same", "Cannot compare a single material");
        if (new Set(same).size !== same.length) issue("same", "Duplicate comparison key");
        if (hasSame) issue("same", "Only one group can require common values");
        hasSame = true;
      }
      if (different) {
        if (count === 1) issue("different", "Cannot compare a single material");
        if (same?.includes(different)) issue("different", "Cannot require equal and distinct values for the same key");
      }
    });
  }).readonly();
export type FixedFusionRecipe = z.infer<typeof fixedFusionRecipeSchema>;
const fusionRecipeSchema = z.union([fixedFusionRecipeSchema, groupedFusionRecipeSchema]);
export type FusionRecipe = z.infer<typeof fusionRecipeSchema>;

export function fusionMaterialGroups(recipe: FixedFusionRecipe): readonly FusionMaterialGroup[] {
  return recipe.map(item => "count" in item ? item : { count: 1, filter: item });
}

export function fusionMaterialCount(recipe: FixedFusionRecipe): number {
  return fusionMaterialGroups(recipe).reduce((total, group) => total + group.count, 0);
}

const legacySynchroRecipeSchema = z.strictObject({
  tuner: z.strictObject({ count: z.literal(1) }).readonly(),
  others: z.strictObject({ qualification: z.literal("non_tuner"), min: z.literal(1) }).readonly(),
}).readonly();

export const groupedSynchroRecipeSchema = materialRecipeSchema.superRefine(({ alternatives }, context) => {
  alternatives.forEach(({ groups }, index) => {
    const path = ["alternatives", index, "groups"];
    if (groups.reduce((sum, g) => sum + g.min, 0) < 2 || !groups.some(g => g.where.tuner === "required"))
      context.addIssue({ code: "custom", path, message: "Require at least two materials and a Tuner group" });
    groups.forEach(({ where }, i) => {
      if (!where.tuner) context.addIssue({ code: "custom", path: [...path, i, "where", "tuner"],
        message: "Specify the Tuner condition for every Synchro group" });
    });
  });
});
const synchroRecipeSchema = z.union([legacySynchroRecipeSchema, groupedSynchroRecipeSchema]);
export type SynchroRecipe = z.infer<typeof synchroRecipeSchema>;

const xyzRecipeSchema = z.strictObject({
  level: monsterLevelSchema,
  count: z.number().int().min(2),
  attribute: monsterAttributeSchema.optional(),
  race: monsterRaceSchema.optional(),
}).refine(recipe => !recipe.attribute || !recipe.race, "Xyz materials may require an attribute or a race, not both");
export type XyzRecipe = z.infer<typeof xyzRecipeSchema>;

const statDeltaSchema = z.number().int().refine(value => value !== 0);
const statDeltaFields = {
  atk: statDeltaSchema.optional(), def: statDeltaSchema.optional(),
};
const statAdjustmentSchema = z.strictObject(statDeltaFields)
  .refine(change => change.atk !== undefined || change.def !== undefined, "Stat adjustment requires at least one stat").readonly();
const fieldStatDeltaSchema = z.strictObject({
  ...statDeltaFields, race: monsterRaceSchema.optional(), attribute: monsterAttributeSchema.optional(),
})
  .refine(rule => rule.atk !== undefined || rule.def !== undefined, "Field bonus requires at least one stat");
const statCountFilterSchema = z.strictObject({
  zone: z.enum(["graveyard", "field", "banished"]), scope: z.enum(["self", "opponent", "both"]),
  sameName: z.literal(true).optional(),
  excludeSameName: z.literal(true).optional(),
  excludeSource: z.literal(true).optional(),
  fieldId: cardFieldIdSchema.optional(),
  cardType: z.enum(["monster", "spell", "trap"]).optional(),
  race: monsterRaceSchema.optional(), attribute: monsterAttributeSchema.optional(),
}).refine(rule => !rule.cardType || rule.cardType === "monster" || !(rule.race || rule.attribute),
  "Race and attribute require monsters");
const statPerMatchingCardSchema = statCountFilterSchema.safeExtend({
  ...statDeltaFields,
  // Evaluate the whole matched group independently for each stat.
  allInPosition: z.strictObject({
    atk: z.enum(["attack", "face_up_defense"]).optional(),
    def: z.enum(["attack", "face_up_defense"]).optional(),
  }).readonly().optional(),
  // Apply the delta once at or above this count, instead of once per match.
  fixedAtLeast: z.number().int().positive().optional(),
})
  .refine(change => change.atk !== undefined || change.def !== undefined, "Count bonus requires at least one stat").readonly();
const fieldStatPerMatchingCardSchema = fieldStatDeltaSchema.safeExtend({
  count: statCountFilterSchema.readonly(),
}).readonly();

const continuousSourceFields = {
  fieldStatByRace: z.strictObject({
    races: z.array(monsterRaceSchema).min(1).readonly(),
    matching: statAdjustmentSchema,
    other: statAdjustmentSchema,
  }).readonly().optional(),
  swapOriginalStats: z.literal(true).optional(),
  destroyOnCounterDepletion: counterTypeSchema.optional(),
  fieldStatPerCounter: fieldStatDeltaSchema.safeExtend({ counterType: counterTypeSchema }).readonly().optional(),
  substituteCounterCost: counterTypeSchema.optional(),
  fieldStatPerMatchingCard: fieldStatPerMatchingCardSchema.optional(),
  fieldStatPerHandCard: fieldStatDeltaSchema.readonly().optional(),
};

export const monsterCardDefinitionSchema = z.strictObject({
  ...monsterDefinitionFields,
  def: printedMonsterStatSchema.optional(),
  token: z.literal(true).optional(),
  tokenDefinitions: z.array(z.strictObject({
    ...monsterDefinitionFields,
    token: z.literal(true),
    monsterTraits: z.tuple([z.literal("normal")]).readonly(),
    level: monsterLevelSchema,
  })).readonly().optional(),
  monsterTraits: monsterTraitsSchema,
  /** Printed response activated by this card itself, even when its text is not yet gained. */
  printedSelfChainResponseLocation: z.enum(["hand", "monster_zone"]).optional(),
  requiredNormalTributes: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  geminiSummon: z.literal(true).optional(),
  raceAfterGeminiSummon: monsterRaceSchema.optional(),
  atkGainAfterGeminiSummon: statDeltaSchema.optional(),
  pendulumEffects: z.array(z.union([pendulumTriggerSchema, independentIgnitionSchema.extend({
    otherPendulumFields: fieldIdsSchema.min(1).readonly().optional(),
    activationLocation: z.literal("spell_trap_zone").optional(),
  })]).superRefine(validateActivatedEffect)).readonly().optional(),
  cannotBeLinkMaterialOnLinkSummonTurn: z.literal(true).optional(),
  linkMaterials: z.strictObject({
    mainPhase: z.enum(["main1", "main2"]).optional(),
    specialSummonedFrom: specialSummonSourceSchema.optional(),
    normalSummoned: z.literal(true).optional(),
    race: monsterRaceSchema.optional(),
    count: z.union([z.number().int().positive(), z.strictObject({ min: z.number().int().positive() })]),
    trait: monsterTraitSchema.optional(),
    fieldId: cardFieldIdSchema.optional(),
    distinctNames: z.literal(true).optional(),
    distinctRaces: z.literal(true).optional(),
    sameAttribute: z.literal(true).optional(),
    sameLevel: z.literal(true).optional(),
  }).optional(),
  linkArrows: z.array(z.enum(["up_left", "up", "up_right", "left", "right", "down_left", "down", "down_right"]))
    .min(1).max(8).readonly().optional(),
  pendulumScale: z.number().int().nonnegative().optional(),
  continuousPendulumScale: z.strictObject({
    unlessOtherHasAnyField: fieldIdsSchema.min(1).readonly(),
    scale: z.number().int().nonnegative(),
  }).readonly().optional(),
  level: monsterLevelSchema.optional(),
  rank: z.number().int().positive().optional(),
  xyzMaterials: xyzRecipeSchema.optional(),
  fusionMaterials: fusionRecipeSchema.optional(),
  synchroMaterials: synchroRecipeSchema.optional(),
  cannotBeFusionMaterial: z.literal(true).optional(),
  synchroMaterialUse: materialUseSchema.optional(),
  statsAboveHighestOtherNameAtk: z.number().int().positive().optional(),
  /** Add the current controller's LP minus their opponent's LP to this monster's ATK. */
  atkByLifePointDifference: z.literal(true).optional(),
  atkWhileAttackingDefense: z.number().int().positive().optional(),
  doubleAtkAgainstAttribute: monsterAttributeSchema.optional(),
  halveOriginalAtkWhileAttacking: z.literal(true).optional(),
  attacksPerBattlePhase: z.union([
    z.literal(2),
    z.enum(["synchro_non_tuner_count", "fusion_material_count_vs_monsters"]),
    z.strictObject({ twiceWithFusionMaterialNameIds: z.array(cardDefinitionIdSchema).min(1).readonly() }).readonly(),
  ]).optional(),
  /** true covers Normal Summon only. */
  cannotAttackOnSummonTurn: z.literal([true, "normal_or_special"]).optional(),
  prohibitBothMonsterEffectActivations: z.literal(true).optional(),
  prohibitBothAttacksAtOrAboveAtk: z.number().int().nonnegative().optional(),
  cannotDirectAttack: z.union([z.literal(true), z.literal("without_xyz_material")]).optional(),
  canDirectAttack: z.literal(true).optional(),
  defenseAfterAttack: z.literal(true).optional(),
  doubleOpponentBattleDamage: z.literal(true).optional(),
  doubleDirectBattleDamage: z.literal(true).optional(),
  doubleBattleDamageWhenAttacked: z.literal(true).optional(),
  halveOwnBattleDamage: z.literal(true).optional(),
  preventOwnBattleDamage: z.literal(true).optional(),
  preventOwnEffectDamageWhileBattling: z.literal(true).optional(),
  redirectOpponentEffectDamageInAttackPosition: z.literal(true).optional(),
  attackTargetProtection: z.strictObject({
    race: monsterRaceSchema.optional(),
    except: z.union([z.literal("source"), z.strictObject({ nameId: cardDefinitionIdSchema }).readonly()]),
  }).readonly().optional(),
  protectOwnSetSpellTrapsFromOpponentTargeting: z.literal(true).optional(),
  preventOpponentBattleDamage: z.literal(true).optional(),
  originalPerGraveyardCard: z.strictObject({
    definitionIds: z.array(cardDefinitionIdSchema).min(1)
      .refine(ids => new Set(ids).size === ids.length, "Duplicate card identity").readonly(),
    atk: z.number().int().positive().optional(), def: z.number().int().positive().optional(),
  }).refine(rule => rule.atk !== undefined || rule.def !== undefined, "Expected a stat axis").readonly().optional(),
  zeroOpponentAtkWithSameNameFusionMaterial: z.literal(true).optional(),
  originalPerFusionMaterial: z.strictObject({
    atk: z.number().int().positive().optional(), def: z.number().int().positive().optional(),
  }).refine(rule => rule.atk !== undefined || rule.def !== undefined, "Expected a stat axis").readonly().optional(),
  originalPerSynchroMaterial: z.strictObject({
    atk: z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 7)).optional(),
    def: z.number().int().positive().max(Math.floor(Number.MAX_SAFE_INTEGER / 7)).optional(),
  }).refine(rule => rule.atk !== undefined || rule.def !== undefined, "Expected a stat axis").readonly().optional(),
  statPerOpponentActivation: z.strictObject({
    belowAtk: z.number().int().positive(), amount: z.number().int().positive(),
  }).readonly().optional(),
  statPerHandCard: statAdjustmentSchema.optional(),
  halveOtherMonsterStats: z.literal(true).optional(),
  ...continuousSourceFields,
  /** Friendly monsters gain these stats for each material currently attached to this source. */
  fieldStatPerXyzMaterial: fieldStatDeltaSchema.readonly().optional(),
  fieldStatPerEquip: fieldStatDeltaSchema.readonly().optional(),
  statPerMatchingCard: statPerMatchingCardSchema.optional(),
  statPerCounter: z.strictObject({ counterType: counterTypeSchema, ...statDeltaFields })
    .refine(rule => rule.atk !== undefined || rule.def !== undefined, "Counter change requires at least one stat").readonly().optional(),
  atkPerCounter: z.strictObject({ counterType: counterTypeSchema, amount: z.number().int().positive() }).optional(),
  atkPerEquip: statDeltaSchema.optional(),
  defPerEquip: statDeltaSchema.optional(),
  piercingBattleDamage: z.literal(true).optional(),
  replaceBattleDestructionWithMaterial: z.strictObject({ effectId: effectIdSchema }).readonly().optional(),
  preventBattleDestructionAtOrAboveOpponentAtk: z.number().int().nonnegative().optional(),
  preventBattleDestructionAtOrAboveOpponentLevel: monsterLevelSchema.optional(),
  preventFirstBattleDestructionOnOpponentTurn: z.strictObject({ fieldId: cardFieldIdSchema }).readonly().optional(),
  // true counts both fields together. "controller" limits each field independently.
  uniqueFaceUpName: z.literal([true, "controller"]).optional(),
  specialSummonRestriction: z.union([
    z.enum(["fusion_summon_only", "synchro_summon_only", "ritual_summon_only", "hand_procedure_only", "cannot_special_summon"]),
    z.strictObject({ type: z.enum(["not_from_graveyard", "not_from_deck"]) }),
    z.strictObject({ type: z.literal("by_card_effect_only"), cardId: cardDefinitionIdSchema }),
    z.strictObject({ type: z.literal("requires_face_up_card"), cardId: cardDefinitionIdSchema }),
  ]).optional(),
  extraDeckSpecialSummonRestriction: z.enum(["fusion_summon_only", "send_field_fusion_materials"]).optional(),
  effects: z.array(monsterEffectSchema).superRefine((effects, context) => {
    const ids = new Set<number>();
    const groups = new Map<string, UsageLimit>();
    effects.forEach((effect, index) => {
      if (ids.has(effect.effectId)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate monster effect ID: ${effect.effectId}`,
          path: [index, "effectId"],
        });
      }
      ids.add(effect.effectId);
      if ("equippedByEffectId" in effect && !effects.some(e => e.effectId === effect.equippedByEffectId &&
          "activationType" in e && e.resolution.some(s => s.actions.some(a => a.actionType === "equip_self_to_target"))))
        context.addIssue({ code: "custom", path: [index, "equippedByEffectId"],
          message: "Reference an effect that equips itself" });
      if ("phaseCondition" in effect && effect.phaseCondition.afterSelfBanishment !== undefined) {
        const producer = effect.phaseCondition.afterSelfBanishment;
        if (!effects.some(e => e.effectId === producer && "activationType" in e &&
            e.resolution.some(s => s.actions.some(a => a.actionType === "banish" &&
              a.source.type === "effect_source" && a.presentation === "face_up"))))
          context.addIssue({ code: "custom", path: [index, "phaseCondition", "afterSelfBanishment"],
            message: "Reference an effect that banishes itself face up" });
      }
      if ("phaseCondition" in effect && effect.phaseCondition.afterSelfNormalSummonThisTurn !== undefined) {
        const producer = effect.phaseCondition.afterSelfNormalSummonThisTurn;
        if (!effects.some(e => e.effectId === producer && "effectType" in e && e.effectType === "unclassified" &&
            e.ruleAction.type === "normal_summon_self_without_tribute"))
          context.addIssue({ code: "custom", path: [index, "phaseCondition", "afterSelfNormalSummonThisTurn"],
            message: "Reference a rule allowing this monster to be summoned without Tribute" });
      }
      if ("phaseCondition" in effect && effect.phaseCondition.afterSelfTributeNegation !== undefined) {
        const producer = effect.phaseCondition.afterSelfTributeNegation;
        if (!effects.some(e => e.effectId === producer && "activationType" in e && e.activationType === "quick" &&
            e.cost.some(c => c.actionType === "tribute" && c.card.type === "effect_source") &&
            e.resolution.some(s => s.actions.some(a => a.actionType === "negate_activation"))))
          context.addIssue({ code: "custom", path: [index, "phaseCondition", "afterSelfTributeNegation"],
            message: "Reference a Quick Effect that Tributes itself to negate an activation" });
      }
      if ("triggerCondition" in effect && effect.triggerCondition.type === "self_battle_damage_timing") {
        const producer = effect.triggerCondition.opponentMatchesEquippedAttributeOfEffect;
        if (producer !== undefined && !effects.some(e => e.effectId === producer && "resolution" in e &&
            e.resolution.some(segment => segment.actions.some(a => a.actionType === "equip_to_self"))))
          context.addIssue({ code: "custom", path: [index, "triggerCondition", "opponentMatchesEquippedAttributeOfEffect"],
            message: "Reference an effect that equips a card to this monster" });
      }
      if ("triggerCondition" in effect) {
        const trigger = effect.triggerCondition;
        const conditions = trigger.type === "any_of" ? trigger.conditions : [trigger];
        for (const [i, condition] of conditions.entries()) {
          if (!("procedureEffectId" in condition) || condition.procedureEffectId === undefined) continue;
          if (!effects.some(e => e.effectId === condition.procedureEffectId && "effectType" in e &&
              e.effectType === "unclassified" && e.ruleAction.type === "special_summon_self")) {
            context.addIssue({ code: "custom", path: [index, "triggerCondition",
              ...(trigger.type === "any_of" ? ["conditions", i] : []), "procedureEffectId"],
              message: "Reference a Special Summon procedure on this monster" });
          }
        }
      }
      if ("triggerCondition" in effect && effect.triggerCondition.type === "self_summoned_by_damage_effect") {
        const producer = effect.triggerCondition.effectId;
        if (!effects.some(e => e.effectId === producer && "triggerCondition" in e &&
            isReceivedDamageCondition(e.triggerCondition) && e.resolution.some(segment =>
              segment.actions.some(a => a.actionType === "special_summon" && a.source.type === "effect_source"))))
          context.addIssue({ code: "custom", path: [index, "triggerCondition", "effectId"],
            message: "Reference a hand damage trigger that Special Summons itself" });
      }
      if ("turnLimit" in effect) validateUsageGroup(groups, effect.turnLimit, index, context);
    });
  }).optional().readonly(),
}).superRefine((card, context) => {
  if (card.pendulumEffects) {
    if (!card.monsterTraits.includes("pendulum"))
      context.addIssue({ code: "custom", path: ["pendulumEffects"], message: "Only Pendulum monsters have Pendulum effects" });
    if (new Set(card.pendulumEffects.map(e => e.effectId)).size !== card.pendulumEffects.length)
      context.addIssue({ code: "custom", path: ["pendulumEffects"], message: "Duplicate Pendulum effect ID" });
  }
  if (card.linkMaterials) {
    const { count } = card.linkMaterials;
    if ((card.linkArrows?.length ?? 0) < (typeof count === "number" ? count : count.min))
      context.addIssue({ code: "custom", path: ["linkMaterials"], message: "Link rating must cover the minimum material count" });
  }
  if (card.linkArrows && (!card.monsterTraits.includes("link") || new Set(card.linkArrows).size !== card.linkArrows.length))
    context.addIssue({ code: "custom", path: ["linkArrows"], message: "Link arrows require a Link monster and distinct directions" });
  if (card.continuousPendulumScale && card.pendulumScale === undefined)
    context.addIssue({ code: "custom", path: ["continuousPendulumScale"], message: "A continuous scale requires a printed scale" });
  if (card.pendulumScale !== undefined && !card.monsterTraits.includes("pendulum"))
    context.addIssue({ code: "custom", path: ["pendulumScale"], message: "Only Pendulum monsters have a scale" });
  if (card.token && (card.monsterTraits.length !== 1 || !card.monsterTraits.includes("normal") ||
      !card.level))
    context.addIssue({ code: "custom", message: "Tokens require a normal monster with a Level" });
  const xyz = card.monsterTraits.includes("xyz");
  const link = card.monsterTraits.includes("link");
  if (link && !card.linkArrows)
    context.addIssue({ code: "custom", path: ["linkArrows"], message: "Link monsters require printed arrows" });
  if (link ? "def" in card : card.def === undefined)
    context.addIssue({ code: "custom", path: ["def"], message: "Only non-Link monsters have DEF" });
  if (xyz ? link || card.rank === undefined : "rank" in card)
    context.addIssue({ code: "custom", path: ["rank"], message: "Only Xyz monsters require a Rank" });
  if (xyz || link ? "level" in card : card.level === undefined)
    context.addIssue({ code: "custom", path: ["level"], message: "Monsters require a Level unless Xyz or Link" });
  if (card.xyzMaterials && (!xyz || card.monsterTraits.some(trait => trait !== "xyz" && trait !== "effect"))) {
    context.addIssue({ code: "custom", path: ["xyzMaterials"],
      message: "Xyz materials require an Xyz monster with only the optional effect trait" });
  }
  if (card.synchroMaterials && (!card.monsterTraits.includes("synchro") ||
      card.monsterTraits.some(trait => trait !== "synchro" && trait !== "effect" && trait !== "tuner"))) {
    context.addIssue({ code: "custom", path: ["synchroMaterials"],
      message: "Synchro materials require a Synchro monster with only optional effect or tuner traits" });
  }
  if (card.fusionMaterials && (!card.monsterTraits.includes("fusion") ||
      INITIAL_EXTRA_DECK_TRAITS.some(trait => trait !== "fusion" && card.monsterTraits.includes(trait)))) {
    context.addIssue({ code: "custom", path: ["fusionMaterials"],
      message: "Fusion materials require fusion as the only Extra Deck summon type" });
  }
  if (!card.monsterTraits.includes("effect")) card.effects?.forEach((effect, index) => {
    if ("influence" in effect) context.addIssue({ code: "custom", path: ["effects", index],
      message: "Continuous effects require the effect trait" });
  });
  if (card.statsAboveHighestOtherNameAtk && (!card.monsterTraits.includes("effect") || card.monsterTraits.includes("link"))) {
    context.addIssue({ code: "custom", path: ["statsAboveHighestOtherNameAtk"],
      message: "Setting both stats from the highest ATK requires an effect monster with DEF" });
  }
  if (card.atkByLifePointDifference && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["atkByLifePointDifference"],
      message: "Changing ATK by the Life Point difference requires the effect trait" });
  }
  if (card.atkWhileAttackingDefense && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["atkWhileAttackingDefense"],
      message: "Gaining ATK against a Defense Position monster requires the effect trait" });
  }
  if (card.doubleAtkAgainstAttribute && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["doubleAtkAgainstAttribute"],
      message: "Doubling ATK in battle requires the effect trait" });
  }
  if (card.halveOriginalAtkWhileAttacking && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["halveOriginalAtkWhileAttacking"],
      message: "Halving original ATK while attacking requires the effect trait" });
  }
  if (card.attacksPerBattlePhase !== undefined && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["attacksPerBattlePhase"],
      message: "Additional attacks per Battle Phase require the effect trait" });
  }
  if (card.defenseAfterAttack && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["defenseAfterAttack"],
      message: "Defense after attack requires the effect trait" });
  }
  if (card.doubleOpponentBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["doubleOpponentBattleDamage"],
      message: "Double opponent battle damage requires the effect trait" });
  }
  if (card.doubleDirectBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["doubleDirectBattleDamage"],
      message: "Double direct battle damage requires the effect trait" });
  }
  if (card.doubleBattleDamageWhenAttacked && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["doubleBattleDamageWhenAttacked"],
      message: "Doubling battle damage when attacked requires the effect trait" });
  }
  if (card.halveOwnBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["halveOwnBattleDamage"],
      message: "Halving own battle damage requires the effect trait" });
  }
  if (card.preventOwnBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["preventOwnBattleDamage"],
      message: "Own battle damage prevention requires the effect trait" });
  }
  if (card.redirectOpponentEffectDamageInAttackPosition && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["redirectOpponentEffectDamageInAttackPosition"],
      message: "Effect damage redirection requires the effect trait" });
  }
  if (card.preventOwnEffectDamageWhileBattling && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["preventOwnEffectDamageWhileBattling"],
      message: "Effect damage prevention while battling requires the effect trait" });
  }
  if (card.attackTargetProtection && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["attackTargetProtection"],
      message: "Attack target protection requires the effect trait" });
  }
  if (card.protectOwnSetSpellTrapsFromOpponentTargeting && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["protectOwnSetSpellTrapsFromOpponentTargeting"],
      message: "Target protection requires the effect trait" });
  }
  if (card.preventOpponentBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["preventOpponentBattleDamage"],
      message: "Opponent battle damage prevention requires the effect trait" });
  }
  for (const key of ["replaceBattleDestructionWithMaterial", "preventBattleDestructionAtOrAboveOpponentAtk", "preventBattleDestructionAtOrAboveOpponentLevel",
    "preventFirstBattleDestructionOnOpponentTurn"] as const) {
    if (card[key] !== undefined && !card.monsterTraits.includes("effect")) {
      context.addIssue({ code: "custom", path: [key], message: "Battle destruction protection requires the effect trait" });
    }
  }
  if (card.statPerMatchingCard && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["statPerMatchingCard"],
      message: "Stats per matching card require the effect trait" });
  }
  if (card.substituteCounterCost && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["substituteCounterCost"],
      message: "Counter substitution requires the effect trait" });
  }
  if (card.swapOriginalStats && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["swapOriginalStats"],
      message: "Original stat swap requires the effect trait" });
  }
  if (card.fieldStatPerMatchingCard && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatPerMatchingCard"],
      message: "Field count bonus requires the effect trait" });
  }
  if (card.fieldStatPerXyzMaterial && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatPerXyzMaterial"],
      message: "Field Xyz material bonus requires the effect trait" });
  }
  if (card.fieldStatPerEquip && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatPerEquip"],
      message: "Field Equip bonus requires the effect trait" });
  }
  if (card.halveOtherMonsterStats && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["halveOtherMonsterStats"],
      message: "Halving other monsters' stats requires the effect trait" });
  }
  if (card.destroyOnCounterDepletion && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["destroyOnCounterDepletion"],
      message: "Self-destruction on counter depletion requires the effect trait" });
  }
  if (card.fieldStatPerCounter && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatPerCounter"],
      message: "Field stats per counter require the effect trait" });
  }
  if (card.fieldStatByRace && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatByRace"],
      message: "Field stats by race require the effect trait" });
  }
  if (card.fieldStatPerHandCard && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["fieldStatPerHandCard"],
      message: "Field hand bonus requires the effect trait" });
  }
  const graveRule = card.originalPerGraveyardCard;
  if (graveRule && (!card.monsterTraits.includes("effect") ||
      (graveRule.def && card.monsterTraits.includes("link")) ||
      (graveRule.atk && card.originalPerSynchroMaterial?.atk) ||
      (graveRule.def && card.originalPerSynchroMaterial?.def))) {
    context.addIssue({ code: "custom", path: ["originalPerGraveyardCard"],
      message: "Graveyard-based original stats require an effect monster and a single origin per available axis" });
  }
  if (card.zeroOpponentAtkWithSameNameFusionMaterial && (!card.fusionMaterials || !card.monsterTraits.includes("effect")))
    context.addIssue({ code: "custom", path: ["zeroOpponentAtkWithSameNameFusionMaterial"],
      message: "Requires a Fusion effect monster with a material recipe" });
  if (card.originalPerFusionMaterial && (!card.fusionMaterials || !card.monsterTraits.includes("effect") ||
      (graveRule?.atk && card.originalPerFusionMaterial.atk) || (graveRule?.def && card.originalPerFusionMaterial.def))) {
    context.addIssue({ code: "custom", path: ["originalPerFusionMaterial"],
      message: "Material-based originals require a Fusion effect monster with a recipe and a single origin per axis" });
  }
  if (card.originalPerSynchroMaterial && (!card.synchroMaterials || !card.monsterTraits.includes("effect"))) {
    context.addIssue({ code: "custom", path: ["originalPerSynchroMaterial"],
      message: "Material-based original stats require a Synchro effect monster with a recipe" });
  }
  if (card.statPerOpponentActivation && (!card.monsterTraits.includes("effect") || card.monsterTraits.includes("link"))) {
    context.addIssue({ code: "custom", path: ["statPerOpponentActivation"], message: "Both stats require an Effect Monster with DEF" });
  }
  if (card.statPerHandCard && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["statPerHandCard"],
      message: "Stats per hand card require the effect trait" });
  }
  if (card.statPerCounter && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["statPerCounter"],
      message: "Stats per counter require the effect trait" });
  }
  if (card.statPerCounter && card.statPerCounter.counterType === card.atkPerCounter?.counterType) {
    context.addIssue({ code: "custom", path: ["statPerCounter", "counterType"],
      message: "Use one statPerCounter rule for both axes of the same counter type" });
  }
  if (card.atkPerCounter && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["atkPerCounter"],
      message: "ATK per counter requires the effect trait" });
  }
  for (const key of ["atkPerEquip", "defPerEquip"] as const) {
    if (card[key] !== undefined && !card.monsterTraits.includes("effect"))
      context.addIssue({ code: "custom", path: [key], message: "Stats per Equip require the effect trait" });
  }
  if (card.piercingBattleDamage && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["piercingBattleDamage"],
      message: "Piercing battle damage requires the effect trait" });
  }
  if (card.canDirectAttack && (!card.monsterTraits.includes("effect") || card.cannotDirectAttack === true)) {
    context.addIssue({ code: "custom", path: ["canDirectAttack"],
      message: "Direct attack permission requires an effect monster without an unconditional direct attack prohibition" });
  }
  if (card.cannotAttackOnSummonTurn && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["cannotAttackOnSummonTurn"],
      message: "A summon-turn attack prohibition requires the effect trait" });
  }
  if (card.prohibitBothMonsterEffectActivations && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["prohibitBothMonsterEffectActivations"],
      message: "A monster effect activation prohibition requires the effect trait" });
  }
  if (card.prohibitBothAttacksAtOrAboveAtk !== undefined && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["prohibitBothAttacksAtOrAboveAtk"],
      message: "An ATK declaration ban requires the effect trait" });
  }
  if (card.cannotDirectAttack && !card.monsterTraits.includes("effect")) {
    context.addIssue({ code: "custom", path: ["cannotDirectAttack"],
      message: "A direct attack prohibition requires the effect trait" });
  }
  if (card.extraDeckSpecialSummonRestriction === "send_field_fusion_materials" && !card.fusionMaterials)
    context.addIssue({ code: "custom", path: ["extraDeckSpecialSummonRestriction"],
      message: "Sending field Fusion materials requires a Fusion recipe" });
  if (card.specialSummonRestriction !== undefined) {
    const extra = INITIAL_EXTRA_DECK_TRAITS.some(trait => card.monsterTraits.includes(trait));
    if (card.specialSummonRestriction === "ritual_summon_only") {
      if (!card.monsterTraits.includes("ritual") || extra) {
        context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
          message: "Ritual-only Special Summons require a Main Deck Ritual monster" });
      }
    } else if (typeof card.specialSummonRestriction === "object" &&
        card.specialSummonRestriction.type === "by_card_effect_only") {
      if (extra || card.monsterTraits.includes("ritual"))
        context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
          message: "A named effect restriction requires a non-Ritual Main Deck monster" });
    } else if (card.specialSummonRestriction === "hand_procedure_only") {
      if (!card.effects?.some(effect => "effectType" in effect && effect.effectType === "unclassified" &&
          effect.ruleAction.type === "special_summon_self")) {
        context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
          message: "A hand procedure restriction requires a hand Special Summon procedure" });
      }
    } else if (card.specialSummonRestriction === "fusion_summon_only" ||
        card.specialSummonRestriction === "synchro_summon_only") {
      const trait = card.specialSummonRestriction === "fusion_summon_only" ? "fusion" : "synchro";
      if (!card.monsterTraits.includes(trait)) {
        context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
          message: `${card.specialSummonRestriction} requires the ${trait} trait` });
      }
    } else if (extra || card.monsterTraits.includes("ritual") || card.monsterTraits.includes("special_summon_only")) {
      context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
        message: "A Special Summon prohibition requires a Normal Summonable Main Deck monster" });
    }
    if (card.extraDeckSpecialSummonRestriction !== undefined) {
      context.addIssue({ code: "custom", path: ["specialSummonRestriction"],
        message: "Choose either a general or an Extra Deck Special Summon restriction" });
    }
  }
});

export const cardActivationLimitSchema = z.strictObject({
  scope: z.literal("card_name_card_activation"),
  maximumActivationsPerTurn: z.number().int().positive(),
});

const negationProtection = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("card") }),
  z.strictObject({ scope: z.literal("effects"), effectIds: z.array(effectIdSchema).min(1) }),
]).optional();

const spellActivationFields = {
  negationProtection,
  cardType: z.literal("spell"),
  cardActivationLimit: cardActivationLimitSchema.optional(),
  prohibitCardActivationResponses: z.union([z.literal(true), z.strictObject({
    type: z.literal("opponent_paid_card_types"), costID: z.int().nonnegative(),
  })]).optional(),
};

const nonContinuousSpellFields = {
  ...cardIdentitySchema,
  ...spellActivationFields,
  destroyAfterOpponentTurns: z.int().positive().optional(),
};

const nonContinuousSpellCardDefinitionSchema = z.strictObject({
  ...nonContinuousSpellFields,
  spellType: z.enum(["normal", "quick_play"]).optional(),
  effects: nonContinuousSpellEffectsSchema,
  summonResponse: z.strictObject({
    type: z.literal("own_single_special_summon"),
    maximumAtk: z.int().nonnegative().optional(),
    requireOpponentFaceUpMonster: z.literal(true).optional(),
    requireSummonableNamesake: z.literal(true).optional(),
  }).optional(),
  chooseActivation: z.literal(true).optional(),
  activationCondition: spellActivationConditionSchema.optional(),
}).superRefine((definition, context) => {
  if (definition.summonResponse && definition.spellType !== "quick_play")
    context.addIssue({ code: "custom", message: "Summon responses require a Quick-Play Spell" });
  validateNonContinuousSpellEffects(definition.effects, context, definition.chooseActivation);
  if (definition.chooseActivation && definition.effects.filter(e =>
    "activationKind" in e && e.activationKind === "card_activation").length < 2)
    context.addIssue({ code: "custom", path: ["chooseActivation"], message: "Expected multiple activation options" });
  const activation = spellTrapCardActivationEffect(definition.effects);
  if (definition.activationCondition?.type === "no_other_cards_on_field" && !activation) {
    context.addIssue({ code: "custom", path: ["activationCondition"], message: "Field condition requires a card activation" });
  }
});

const continuousSpellCardDefinitionSchema = z.strictObject({
  ...continuousSourceFields,
  ...cardIdentitySchema,
  activationCounters: countersSchema.optional(),
  ...spellActivationFields,
  spellType: z.literal("continuous"),
  effects: spellTrapEffectsSchema.default([]),
});

const fieldSpellCardDefinitionSchema = z.strictObject({
  // One face-up monster per other resolving effect, once per original name each turn.
  temporaryBanishDuringEffect: z.strictObject({
    trait: monsterTraitSchema, selectionID: z.number().int().nonnegative(),
  }).readonly().optional(),
  ...continuousSourceFields,
  raceAtkDuringCalculation: z.strictObject({ race: monsterRaceSchema, amount: z.number().int().positive() }).readonly().optional(),
  atkAgainstStrongerTarget: z.strictObject({ fieldId: cardFieldIdSchema, amount: z.number().int().positive() }).readonly().optional(),
  ...cardIdentitySchema,
  activationCounters: countersSchema.optional(),
  ...spellActivationFields,
  spellType: z.literal("field"),
  effects: spellTrapEffectsSchema.default([]),
});

const equipTargetSchema = z.strictObject({
  normalSummoned: z.literal(true).optional(),
  controller: z.enum(["self", "opponent"]).optional(),
  race: monsterRaceSchema.optional(),
  excludeRace: monsterRaceSchema.optional(),
  trait: monsterTraitSchema.optional(),
  cardId: cardDefinitionIdSchema.optional(),
  currentNameId: cardDefinitionIdSchema.optional(),
  maxLevel: z.number().int().positive().optional(),
}).refine(target => Object.values(target).some(value => value !== undefined),
  "Equip target requires at least one condition")
  .refine(target => !target.race || target.race !== target.excludeRace,
    "Equip target cannot require and exclude the same race")
  .readonly();

export function equipTargetFilter(target?: z.infer<typeof equipTargetSchema>): CardFilterTemplate {
  const players = target?.controller ? [target.controller] : ["self", "opponent"] as const;
  const conditions: CardFilterCondition[] = [{ type: "face_up_card", negated: false }];
  if (target?.normalSummoned) conditions.push({ type: "normal_summoned", negated: false });
  if (target?.race) conditions.push({ type: "monster_race", race: target.race, negated: false });
  if (target?.excludeRace) conditions.push({ type: "monster_race", race: target.excludeRace, negated: true });
  if (target?.trait) conditions.push({ type: "monster_trait", trait: target.trait, negated: false });
  if (target?.maxLevel !== undefined) conditions.push({
    type: "numeric", property: "level", operator: "lte", value: target.maxLevel, negated: false,
  });
  if (target?.currentNameId) conditions.push({ type: "card_name", basis: "current", cardId: target.currentNameId, negated: false });
  if (target?.cardId) conditions.push({ type: "card_id", cardId: target.cardId, negated: false });
  return {
    anyOf: players.map(relativePlayer => ({
      allOf: [{ type: "location", relativePlayer, zone: "monster_zone", negated: false }, ...conditions],
    })),
  };
}

const equipAddSchema = z.strictObject({
  operation: z.literal("add"),
  atk: statDeltaSchema.optional(),
  def: statDeltaSchema.optional(),
  addAtkToDefDuringCalculation: z.literal(true).optional(),
  addHalfTargetAtkDuringCalculation: z.literal(true).optional(),
}).refine(change => change.atk !== undefined || change.def !== undefined ||
  change.addAtkToDefDuringCalculation || change.addHalfTargetAtkDuringCalculation,
  "Equip requires at least one stat").readonly();

const originalAtkValue = z.number().int().nonnegative();
const originalAtkScale = z.enum(["double", "half"]);
const equipStatSchema = z.union([
  equipAddSchema,
  z.strictObject({ operation: z.literal("double_original_during_calculation") }).readonly(),
  z.strictObject({ operation: z.literal("set_original_atk_by_lp"), lower: originalAtkValue, higher: originalAtkValue }).readonly(),
  z.strictObject({ operation: z.literal("scale_original_atk_by_lp"), lower: originalAtkScale, higher: originalAtkScale }).readonly(),
]);

// The Equip procedure supplies one target even with no card activation member.
function equipProcedure(target: z.infer<typeof equipTargetSchema> | undefined, effect?: SpellEffect): SpellEffect {
  return {
    ...(effect ?? { cost: [], resolution: [] }),
    activation: [{
      actionType: "selection",
      selection: { type: "target", target: {
        type: "cards", targetID: 0, count: { minimum: 1, maximum: 1 },
        filter: equipTargetFilter(target),
      } },
    }, ...effect?.activation ?? []],
  };
}

export interface EquipSpellEffectUnion extends z.ZodUnion<readonly [
  typeof cardActivationBase, typeof independentIgnitionSchema, typeof graveyardEquipTriggerEffectSchema,
  typeof continuousSpellTrapEffectSchema,
]> {}
const equipSpellCardDefinitionSchema = z.strictObject({
  ...continuousSourceFields,
  ...cardIdentitySchema,
  ...spellActivationFields,
  spellType: z.literal("equip"),
  equipTarget: equipTargetSchema.optional(),
  equipStat: equipStatSchema.optional(),
  grantEquippedGeminiStatus: z.literal(true).optional(),
  grantEquippedPiercing: z.literal(true).optional(),
  prohibitEquippedAttackDeclaration: z.literal(true).optional(),
  effects: z.array<EquipSpellEffectUnion>(z.union([
    cardActivationBase,
    independentIgnitionSchema.superRefine((effect, context) => validateActivatedEffect(effect, context, "equip")),
    graveyardEquipTriggerEffectSchema,
    continuousSpellTrapEffectSchema,
  ])).superRefine(validateSpellTrapEffects).default([]).readonly(),
}).superRefine((definition, context) => {
  definition.effects.forEach((effect, index) => {
    if (!("activationKind" in effect) || effect.activationKind !== "card_activation") return;
    const activation = equipProcedure(definition.equipTarget, effect);
    validateActivatedEffect({ ...effect, activation: activation.activation }, {
      ...context,
      addIssue(issue) {
        if (typeof issue === "string") return context.addIssue({ code: "custom", message: issue, path: ["effects", index] });
        const path = [...(issue.path ?? [])];
        // The implicit target has no slot in the input declaration.
        if (path[0] === "activation" && typeof path[1] === "number" && path[1] > 0) path[1]--;
        context.addIssue({ ...issue, path: ["effects", index, ...path] });
      },
    }, "equip_activation");
  });
});

const materialActivationSchema = cardActivationBase.extend({ activationOaths: activationOathsSchema.optional() });
export interface MaterialSpellEffectUnion extends z.ZodUnion<readonly [
  typeof spellTrapIndependentEffectSchema, typeof graveyardSpellTriggerEffectSchema, typeof materialActivationSchema,
]> {}
function materialSpellSchema<T extends "normal" | "quick_play" | "ritual">(spellType: T) {
  const expected = spellType === "ritual" ? "ritual_summon" : "fusion_summon_with_materials";
  return z.strictObject({
    ...nonContinuousSpellFields,
    spellType: z.literal(spellType),
    activationCondition: spellActivationConditionSchema.optional(),
    effects: z.array<MaterialSpellEffectUnion>(z.union([spellTrapIndependentEffectSchema, graveyardSpellTriggerEffectSchema, materialActivationSchema.superRefine((effect, context) => {
      validateActivatedEffect(effect, context, spellType);
      if (!resolutionActionsOf(effect).some(action => action.actionType === expected)) {
        // Exclude non-fusion spells from this branch so Zod preserves the ordinary spell's issue paths.
        context.addIssue({ code: "custom", path: ["resolution"], message: "Missing material summon",
          continue: spellType === "ritual" });
      }
    })])).superRefine((effects, context) => {
      validateNonContinuousSpellEffects(effects, context);
      if (!spellTrapCardActivationEffect(effects)) {
        context.addIssue({ code: "custom", message: "Material Spell requires a card activation" });
      }
    }).readonly(),
  });
}

const ritualSpellCardDefinitionSchema = materialSpellSchema("ritual");
const handFusionSpellCardDefinitionSchema = z.union([materialSpellSchema("normal"), materialSpellSchema("quick_play")]);

export function materialSummonOf(effect: { readonly resolution: readonly ResolutionSegment[] }) {
  for (const segment of effect.resolution) {
    const summon = segment.actions.find(action =>
      action.actionType === "fusion_summon_with_materials" || action.actionType === "ritual_summon");
    if (summon) return summon;
  }
}

// Reference each branch by name to keep declaration emit within TypeScript's size limit.
export const spellCardDefinitionSchema: z.ZodUnion<readonly [
  typeof ritualSpellCardDefinitionSchema,
  typeof handFusionSpellCardDefinitionSchema,
  typeof equipSpellCardDefinitionSchema,
  typeof nonContinuousSpellCardDefinitionSchema,
  typeof continuousSpellCardDefinitionSchema,
  typeof fieldSpellCardDefinitionSchema,
]> = z.union([
  ritualSpellCardDefinitionSchema,
  handFusionSpellCardDefinitionSchema,
  equipSpellCardDefinitionSchema,
  nonContinuousSpellCardDefinitionSchema,
  continuousSpellCardDefinitionSchema,
  fieldSpellCardDefinitionSchema,
]).superRefine((definition, context) => {
  const restriction = definition.prohibitCardActivationResponses;
  if (restriction && restriction !== true && !definition.effects.some(effect =>
    "activationKind" in effect && effect.activationKind === "card_activation" &&
    effect.cost.some(cost => cost.actionType === "send_to_grave" && cost.card.type === "hand_or_field_selection" &&
      cost.card.count === "up_to_opponent_effect_monsters" && cost.card.costID === restriction.costID))) {
    context.addIssue({ code: "custom", path: ["prohibitCardActivationResponses", "costID"],
      message: "Response types require a variable hand or field send cost" });
  }
  definition.effects.forEach((effect, index) => {
    if (!("activationType" in effect) || effect.activationType !== "ignition") return;
    if (effect.activationLocation === "graveyard") {
      if (effect.sourceCounterRequirement) context.addIssue({ code: "custom", path: ["effects", index, "sourceCounterRequirement"],
        message: "Counter requirements need a field source" });
    } else if ((effect.activationLocation === "field_zone") !== (definition.spellType === "field")) {
      context.addIssue({ code: "custom", path: ["effects", index, "activationLocation"],
        message: "Field Spell ignition effects must use the field zone" });
    }
  });
});

const normalMonsterFormSchema = z.strictObject({
  level: monsterLevelSchema, attribute: monsterAttributeSchema, race: monsterRaceSchema,
  atk: z.int().nonnegative(), def: z.int().nonnegative(),
});

const graveyardFlipNegationReplacement = z.strictObject({
  effectId: effectIdSchema,
  fieldId: cardFieldIdSchema,
  turnLimit: cardNameEffectTurnLimitSchema.optional(),
}).optional();

const normalTrapCardDefinitionSchema = z.strictObject({
  ...cardIdentitySchema,
  cardType: z.literal("trap"),
  negationProtection,
  cardActivationLimit: cardActivationLimitSchema.optional(),
  trapType: z.literal("normal"),
  graveyardFlipNegationReplacement,
  activationCondition: trapActivationConditionSchema.optional(),
  handActivationCondition: trapActivationConditionSchema.optional(),
  /** Additional permission only on the turn this Trap was set. */
  setTurnActivationCondition: trapActivationConditionSchema.optional(),
  normalMonsterForm: normalMonsterFormSchema.optional(),
  effects: normalTrapEffectsSchema,
});

const continuousTrapCardDefinitionSchema = z.strictObject({
  ...continuousSourceFields,
  ...cardIdentitySchema,
  activationCounters: countersSchema.optional(),
  cardType: z.literal("trap"),
  negationProtection,
  cardActivationLimit: cardActivationLimitSchema.optional(),
  standbyMaintenanceLP: z.int().positive().optional(),
  trapType: z.literal("continuous"),
  graveyardFlipNegationReplacement,
  retainsTrapType: z.literal(false).optional(),
  activationCondition: mainPhaseSchema.optional(),
  normalMonsterForm: normalMonsterFormSchema.optional(),
  effects: continuousTrapEffectsSchema.default([]),
});

const counterTrapCardDefinitionSchema = z.strictObject({
  ...cardIdentitySchema,
  cardActivationLimit: cardActivationLimitSchema.optional(),
  cardType: z.literal("trap"),
  negationProtection,
  trapType: z.literal("counter"),
  graveyardFlipNegationReplacement,
  activationCondition: counterTrapActivationConditionSchema.optional(),
  effects: z.tuple([counterTrapCardActivationEffectSchema]).readonly(),
});

export const trapCardDefinitionSchema: z.ZodUnion<readonly [
  typeof counterTrapCardDefinitionSchema, typeof normalTrapCardDefinitionSchema, typeof continuousTrapCardDefinitionSchema,
]> = z.union([
  counterTrapCardDefinitionSchema,
  normalTrapCardDefinitionSchema,
  continuousTrapCardDefinitionSchema,
]);

export function spellTypeOf(
  definition: SpellCardDefinition,
): "normal" | "quick_play" | "continuous" | "field" | "equip" | "ritual" {
  return definition.spellType ?? "normal";
}

export function spellEffectForActivation(
  definition: SpellCardDefinition,
  effectId?: number,
): SpellEffect {
  const effect = spellTrapCardActivationEffect(definition.effects, effectId);
  if (definition.spellType === "equip") return equipProcedure(definition.equipTarget, effect);
  if (effect !== undefined) return effect;
  if (definition.spellType === "continuous" || definition.spellType === "field") {
    return { cost: [], activation: [], resolution: [] };
  }
  throw new Error("Non-continuous Spell definition has no card activation effect");
}

export function trapEffectForActivation(
  definition: TrapCardDefinition,
): SpellEffect {
  const effect = spellTrapCardActivationEffect(definition.effects);
  if (effect !== undefined) return effect;
  if (definition.trapType === "continuous") return { cost: [], activation: [], resolution: [] };
  throw new Error("Non-continuous Trap definition has no card activation effect");
}

export function continuousSpellEffectById(
  definition: SpellCardDefinition,
  effectId: number,
): ContinuousSpellEffect | undefined {
  if (definition.spellType !== "continuous") return undefined;
  return definition.effects.find((effect): effect is ContinuousSpellEffect =>
    "activationKind" in effect && effect.activationKind === "effect_activation" && effect.effectId === effectId);
}

export function spellIndependentEffectById(
  definition: SpellCardDefinition,
  effectId: number,
): SpellTrapIndependentEffect | undefined {
  return spellTrapIndependentEffectById(definition.effects, effectId);
}

export function continuousTrapEffectById(
  definition: TrapCardDefinition,
  effectId: number,
): ContinuousTrapIndependentEffect | undefined {
  if (definition.trapType !== "continuous") return undefined;
  return definition.effects.find((effect): effect is ContinuousTrapIndependentEffect =>
    !("activationLocation" in effect) && "activationKind" in effect && effect.activationKind === "effect_activation" &&
    effect.effectId === effectId);
}

export function trapIndependentEffectById(
  definition: TrapCardDefinition,
  effectId: number,
): TrapIndependentEffect | undefined {
  return definition.effects.find((effect): effect is TrapIndependentEffect =>
    "activationKind" in effect && effect.activationKind === "effect_activation" &&
    effect.effectId === effectId);
}

export function isTriggerTrapEffect(
  effect: TrapIndependentEffect,
): effect is Extract<TrapIndependentEffect, { readonly activationType: "trigger" }> {
  return effect.activationType === "trigger";
}

// Keep declaration emit from inlining every nested effect schema into the database.
export const cardDefinitionSchema: z.ZodUnion<readonly [
  typeof monsterCardDefinitionSchema,
  typeof spellCardDefinitionSchema,
  typeof trapCardDefinitionSchema,
]> = z.union([
  monsterCardDefinitionSchema,
  spellCardDefinitionSchema,
  trapCardDefinitionSchema,
]).superRefine((definition, context) => {
  if (definition.cardType !== "monster" && definition.negationProtection?.scope === "effects") {
    definition.negationProtection.effectIds.forEach((id, index) => {
      if (!definition.effects.some(e => "resolution" in e && e.effectId === id))
        context.addIssue({ code: "custom", path: ["negationProtection", "effectIds", index], message: "Unknown activated effect" });
    });
  }
  if (!(definition.cardType === "trap" && definition.trapType === "continuous" ||
      definition.cardType === "spell" && definition.spellType === "continuous") &&
      definition.effects?.some(effect => "resolution" in effect && Array.isArray(effect.resolution) &&
        effect.resolution.some(segment => segment.actions.some((action: ResolutionAction) =>
          "linkDestruction" in action && action.linkDestruction ||
          action.actionType === "negate_monster_effects" && action.lifetime.type === "while_targeted"))))
    context.addIssue({ code: "custom", path: ["effects"], message: "Destruction link requires a persistent Spell/Trap Zone source" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "destroy_self_after_targeted_link"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Targeted self-destruction requires a monster" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "change_self_name"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Changing own monster name requires a monster" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "prohibit_self_control_change"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Self control change restrictions require a monster" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "self_trap_immunity"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Self trap immunity requires a monster" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "prohibit_self_synchro_material"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Self Synchro material restrictions require a monster" });
  if (definition.cardType !== "monster" && definition.effects?.some(e =>
      "influence" in e && e.influence.type === "prohibit_self_tribute"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Self tribute restrictions require a monster" });
  if (definition.effects?.some(e => "influence" in e && (e.influence.type === "negate_continuous_spell_influences" ||
      e.influence.type === "negate_other_field_trap_effects")) &&
      !(definition.cardType === "trap" && definition.trapType === "continuous"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Spell or Trap suppression requires a Continuous Trap" });
  if (definition.effects?.some(e => "influence" in e && e.influence.type === "prohibit_declared_name_entry") &&
      !(definition.cardType === "spell" && definition.spellType === "continuous"))
    context.addIssue({ code: "custom", path: ["effects"], message: "Name declaration requires Continuous Spell activation" });
  if (definition.effects?.some(e => "resolution" in e && declaresDeckBanishment(e) &&
      (definition.cardType !== "spell" || !("activationKind" in e) || e.activationKind !== "card_activation")))
    context.addIssue({ code: "custom", path: ["effects"], message: "Deck name declaration requires Spell card activation" });
  if (definition.effects?.some(e => "resolution" in e && declaresNormalSummonBan(e) &&
      (definition.cardType !== "monster" || !("activationType" in e) || e.activationType === "trigger")))
    context.addIssue({ code: "custom", path: ["effects"], message: "Name declaration needs a manual monster activation" });
  if (!("activationCounters" in definition) || !definition.activationCounters || !definition.counterLimits) return;
  for (const [kind, amount] of Object.entries(definition.activationCounters)) {
    if (Object.hasOwn(definition.counterLimits, kind) && amount > definition.counterLimits[kind]!)
      context.addIssue({ code: "custom", path: ["activationCounters", kind],
        message: "Activation placement exceeds the card's counter limit" });
  }
});

type OptionalCardFields<T> = T extends { readonly cardFields: infer CardFields }
  ? Omit<T, "cardFields"> & { readonly cardFields?: CardFields }
  : T;
type OptionalMentionedCardIds<T> = T extends { readonly mentionedCardIds: infer MentionedCardIds }
  ? Omit<T, "mentionedCardIds"> & { readonly mentionedCardIds?: MentionedCardIds }
  : T;
type OptionalMonsterEffects<T> = T extends { readonly cardType: "monster"; readonly effects: infer Effects }
  ? Omit<T, "effects"> & { readonly effects?: Effects }
  : T;

export type CardDefinition = OptionalMonsterEffects<OptionalMentionedCardIds<
  OptionalCardFields<z.infer<typeof cardDefinitionSchema>>
>>;
export type SpellEffect = z.infer<typeof spellEffectSchema>;
export type ContinuousSpellEffect = NonNullable<Extract<SpellCardDefinition,
  { readonly spellType: "continuous" }>["effects"]>[number] extends infer Effect
    ? Extract<Effect, { readonly activationKind: "effect_activation" }>
    : never;
export type ActivatedMonsterEffect = z.infer<typeof activatedMonsterEffectSchema>;
export type TriggerCondition = z.infer<typeof opponentDestructionConditionSchema>
  | z.infer<typeof graveyardBatchConditionSchema>
  | z.infer<typeof selfBattleDestroyedToGraveyardConditionSchema>
  | z.infer<typeof selfDestroyedByOpponentConditionSchema>
  | z.infer<typeof selfDestroyedByOpponentEffectSchema>
  | z.infer<typeof selfDestroyedByOpponentEffectBanishedSchema>
  | z.infer<typeof selfFusionMaterialConditionSchema>
  | z.infer<typeof selfSynchroMaterialConditionSchema>
  | z.infer<typeof selfBattleDestroyedWithCounterConditionSchema>
  | GraveyardEquipTriggerEffect["triggerCondition"] | z.infer<typeof triggerConditionSchema>;
export type TriggerActivationCondition = z.infer<typeof triggerActivationConditionSchema>;
export type UnclassifiedMonsterEffect = z.infer<typeof unclassifiedMonsterEffectSchema>;
export type MonsterCardEffect = z.infer<typeof monsterEffectSchema>;
export type TriggerMonsterEffect = Extract<ActivatedMonsterEffect,
  { readonly activationType: "trigger" }>;
export type EventTriggerMonsterEffect = Extract<TriggerMonsterEffect,
  { readonly triggerCondition: TriggerCondition }>;
export type PhaseTriggerMonsterEffect = Extract<TriggerMonsterEffect,
  { readonly phaseCondition: unknown }>;

export function isActivatedMonsterEffect(effect: MonsterCardEffect): effect is ActivatedMonsterEffect {
  return "activationType" in effect;
}

/** Identifies the operation only. Dependencies are read from each consumer. */
export function isRandomHandDiscardEffect(effect: Pick<ActivatedMonsterEffect, "resolution">): boolean {
  return resolutionActionsOf(effect).some(action => action.actionType === "random_hand_discard");
}

export function isTriggerMonsterEffect(
  effect: MonsterCardEffect,
): effect is TriggerMonsterEffect {
  return "activationType" in effect && effect.activationType === "trigger";
}
export function isEventTriggerMonsterEffect(
  effect: MonsterCardEffect,
): effect is EventTriggerMonsterEffect {
  return isTriggerMonsterEffect(effect) && "triggerCondition" in effect;
}
export function isPhaseTriggerMonsterEffect(
  effect: MonsterCardEffect,
): effect is PhaseTriggerMonsterEffect {
  return isTriggerMonsterEffect(effect) && "phaseCondition" in effect;
}
export type CostAction = z.infer<typeof costActionSchema>;

export function hasEquippedTributeCost(effect: { readonly cost: readonly CostAction[] }): boolean {
  return effect.cost.some(c => c.actionType === "tribute" && c.card.type === "equipped_monster");
}
export type ActivationAction = z.infer<typeof activationActionSchema>;
export type ResolutionAction = z.infer<typeof resolutionActionSchema>;
export type ResolutionSegment = z.infer<typeof resolutionSegmentSchema>;
export function declaresDeckBanishment(effect: { readonly resolution: readonly ResolutionSegment[] }) {
  return resolutionActionsOf(effect).some(a => a.actionType === "banish_declared_name_and_negate");
}
export function declaresAttribute(effect: { readonly resolution: readonly ResolutionSegment[] }) {
  return resolutionActionsOf(effect).some(a => a.actionType === "set_self_declared_attribute");
}
export function declaresNormalSummonBan(effect: { readonly resolution: readonly ResolutionSegment[] }) {
  return resolutionActionsOf(effect).some(a => a.actionType === "apply_player_influence" &&
    a.operation.type === "prohibit_declared_name_normal_summon");
}

export function resolutionActionsOf(
  effect: { readonly resolution: readonly ResolutionSegment[] },
): readonly ResolutionAction[] {
  return effect.resolution.flatMap(({ actions }) => actions);
}
export type EffectAction = CostAction | ActivationAction | ResolutionAction;
export type SelectionAction = Extract<ActivationAction | ResolutionAction, { actionType: "selection" }>;
export type TargetSelection = Extract<ActivationAction, { actionType: "selection" }>["selection"];
export type SpecialSummonAction = Extract<ResolutionAction, { actionType: "special_summon" }>;
export type ChooseCardsSelection = Extract<Extract<ResolutionAction, { actionType: "selection" }>["selection"], { type: "choose_cards" }>;
export type AddToHandAction = Extract<ResolutionAction, { actionType: "add_to_hand" }>;
export type PayLifePointsAction = Extract<CostAction, { actionType: "pay_life_points" }>;
export type DiscardAction = Extract<CostAction, { actionType: "discard" }>;
export type BanishAction = Extract<ResolutionAction, { actionType: "banish" }>;
export type MonsterCardDefinition = OptionalMonsterEffects<OptionalMentionedCardIds<
  OptionalCardFields<z.infer<typeof monsterCardDefinitionSchema>>
>>;
export function hasMonsterTrait(
  definition: MonsterCardDefinition,
  trait: MonsterTrait,
): boolean {
  return definition.monsterTraits.includes(trait);
}
const INITIAL_EXTRA_DECK_TRAITS: readonly MonsterTrait[] = ["fusion", "synchro", "xyz", "link"];
export function isInitialExtraDeckMonster(definition: MonsterCardDefinition): boolean {
  return INITIAL_EXTRA_DECK_TRAITS.some((trait) => hasMonsterTrait(definition, trait));
}
export type SpellCardDefinition = OptionalMentionedCardIds<
  OptionalCardFields<z.infer<typeof spellCardDefinitionSchema>>
>;
export type TrapCardDefinition = OptionalMentionedCardIds<
  OptionalCardFields<z.infer<typeof trapCardDefinitionSchema>>
>;

export const cardDatabaseSchema: z.ZodArray<typeof cardDefinitionSchema> = z
  .array(cardDefinitionSchema)
  .superRefine((cards, context) => {
    const ids = new Set<number>();
    for (const [index, card] of cards.entries()) {
      if (ids.has(card.id)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate card id: ${card.id}`,
          path: [index, "id"],
        });
      }
      ids.add(card.id);
    }
  });

export type CardDatabase = readonly CardDefinition[];
