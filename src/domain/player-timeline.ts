import { monsterAttributeSchema } from "./monster-attribute.js";
import { levelGainSchema, specialSummonSourceSchema } from "./monster-properties.js";
import { normalSummonResourceSchema, selfTributeOptionSchema } from "./normal-summon.js";
import { targetNegationSchema } from "./target-negation.js";
import { controlChangeFields, controlTermSchema } from "./temporary-control.js";
import { counterNegationSchema, countersSchema, placementFields, removalFields } from "./card-counters.js";
import { attackingAtkSchema, opponentStatGainsSchema, statPhaseDeadlineSchema, statAxisSchema, statOperationSchema } from "./monster-stat.js";
import { lifePointPaymentFields, validLifePointPayment } from "./life-point-payment.js";
import { spellSpeedSchema } from "./spell-speed.js";
import { publicBattleDestructionSchema, publicBattleCalculatedSchema } from "./damage-view.js";
import { damageTimingSchema, battleCalculationSchema } from "./damage-step.js";
import { battleStepSchema } from "./battle-step.js";
import { playerInfluenceViewSchema } from "./player-influence-view.js";
import { properSummonStateSchema, validProperSummonDestination } from "./proper-summon-state.js";
import { z } from "zod";
import { cardActivationUsageEventShape, validateCardActivationUsageEvent } from "./card-activation-usage.js";
import { chainReferenceSchema, fieldNegationSchema, validateChainResolvedNegation } from "./chain.js";

import { dieFaceSchema } from "./effect-ir-primitives.js";
import { effectIdentitySchema, effectIdSchema } from "./effect-id.js";
import { playerIdSchema } from "./input.js";
import { hiddenCardSlotSchema, visibleCardSchema } from "./player-view.js";
import { targetedDestructionCauseSchema, linkedDestructionCauseSchema, substituteDestructionCauseSchema, temporaryBanishCauseSchema, continuousCounterCauseSchema, positionActionPathSchema, equipOutcomeSchema, activationContextSchema, timingBoundaryReasonSchema } from "./timeline.js";
import { timingEventReferenceSchema } from "./timing-window.js";
import { zoneVersionSchema } from "./card-object.js";
import { cardMovementCauseSchema, cardMovementMethodSchema, validRandomHandDiscard } from "./card-movement-semantics.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { rulesetPhaseSchema } from "./ruleset.js";

const playerSummonInfluenceSourceSchema = z.strictObject({
  sourceDefinitionId: cardDefinitionIdSchema,
  effectId: effectIdSchema,
});
const playerNormalSummonProvenanceSchema = z.strictObject({
  resource: normalSummonResourceSchema,
  form: z.enum(["summon", "set"]),
  tributeOption: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("standard") }),
    selfTributeOptionSchema,
    z.strictObject({ type: z.literal("continuous_effect"),
      ...playerSummonInfluenceSourceSchema.shape }),
  ]),
  positionPermission: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("default") }),
    z.strictObject({ type: z.literal("continuous_effect"),
      ...playerSummonInfluenceSourceSchema.shape }),
  ]),
});

export const playerEventCardSchema = z.union([
  visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  hiddenCardSlotSchema,
]);

export const playerEventLocationSchema = z.union([
  z.strictObject({
    playerId: playerIdSchema,
    zone: z.enum(["deck", "hand"]),
  }),
  z.strictObject({
    playerId: playerIdSchema,
    zone: z.literal("extra_deck"),
    presentation: z.enum(["face_up", "face_down"]).optional(),
  }),
  z.strictObject({
    playerId: playerIdSchema,
    zone: z.enum(["monster_zone", "spell_trap_zone", "field_zone", "graveyard", "banished", "extra_deck", "disappeared"]),
    zoneIndex: z.number().int().nonnegative(),
    presentation: z.enum(["face_up", "face_down"]).optional(),
  }),
]);
const playerEventObjectLocationSchema = z.union([
  ...playerEventLocationSchema.options.map((schema) => schema.extend({
    objectId: z.strictObject({
      instanceId: z.string().min(1),
      zoneVersion: zoneVersionSchema,
    }).optional(),
  })),
]);

const playerInputCauseSchema = z.strictObject({
  inputType: z.enum([
    "activate_spell",
    "activate_spell_effect",
    "activate_trap",
    "activate_trap_effect",
    "set_spell_trap",
    "set_field_spell",
    "resolve_pending_effect",
    "activate_monster_effect",
    "special_summon_monster",
    "pendulum_summon",
    "summon_monster",
    "attack_monster",
    "process_standby_maintenance",
    "attack_player",
    "enter_damage_step",
    "reselect_attack_target",
    "decline_attack",
    "return_end_phase_batch", "expire_spell", "expire_monster_acquisition", "process_end_phase_recovery", "process_end_phase_destruction", "return_banished", "return_control", "change_position",
    "end_turn",
    "adjust_hand",
    "pass",
    "chain_pass",
    "select_trigger_effect",
  ]),
  playerId: playerIdSchema,
  card: playerEventCardSchema.optional(),
  originalTarget: z.literal(true).optional(),
  effectId: effectIdSchema.optional(),
});

export const playerEventCauseSchema = z.union([
  continuousCounterCauseSchema,
  temporaryBanishCauseSchema,
  targetedDestructionCauseSchema,
  linkedDestructionCauseSchema,
  substituteDestructionCauseSchema,
  z.strictObject({ source: z.literal("rule"), rule: z.literal("xyz_material_cleanup"), playerId: playerIdSchema }),
  z.strictObject({ inputType: z.literal("xyz_summon"), playerId: playerIdSchema, turnNumber: z.number().int().positive() }),
  z.strictObject({ source: z.literal("battle"), declaration: timingEventReferenceSchema, playerId: playerIdSchema }),
  playerInputCauseSchema,
  z.strictObject({ inputType: z.literal("link_summon"), playerId: playerIdSchema, turnNumber: z.number().int().positive() }),
  z.strictObject({ inputType: z.literal("contact_summon"), playerId: playerIdSchema, turnNumber: z.number().int().positive() }),
  z.strictObject({ inputType: z.literal("synchro_summon"), playerId: playerIdSchema,
    turnNumber: z.number().int().positive() }),
  z.strictObject({
    source: z.literal("effect_resolution"),
    activationEvent: timingEventReferenceSchema.optional(),
    activatingPlayerId: playerIdSchema,
    sourceCard: playerEventCardSchema,
  }),
  z.strictObject({
    source: z.literal("setup"),
    setupType: z.enum(["initial_shuffle", "initial_draw", "game_start"]),
  }),
  z.strictObject({
    source: z.literal("rule"),
    rule: z.enum(["counter_qualification_negated", "counter_depletion", "spell_effect_negation", "turn_start_draw", "phase_automatic_processing", "phase_stat_expiry", "turn_end_influence_expiry", "complete_damage_step", "advance_damage_timing", "equip_release", "control_zone_unavailable", "control_link_lost", "unique_face_up_name", "face_up_presence", "negated_summon_cleanup", "graveyard_destruction_replacement"]),
    playerId: playerIdSchema,
    turnNumber: z.number().int().positive(),
  }),
]);

type PlayerEventCauseSchema = z.ZodUnion<typeof playerEventCauseSchema.options>;
const envelope: {
  readonly eventId: z.ZodNumber;
  readonly cause: PlayerEventCauseSchema;
} = {
  eventId: z.number().int().nonnegative(),
  cause: playerEventCauseSchema,
};

const playerInfluenceAppliedSchema = z.strictObject({
  ...envelope, type: z.literal("player_influence_applied"), playerId: playerIdSchema, influence: playerInfluenceViewSchema,
});
const playerInfluenceRevokedSchema = z.strictObject({
  ...envelope, type: z.literal("player_influence_revoked"), playerId: playerIdSchema, influence: playerInfluenceViewSchema,
  reason: z.literal("activation_negated"), negationSource: chainReferenceSchema,
});
const playerInfluenceExpiredSchema = z.strictObject({
  ...envelope, type: z.literal("player_influence_expired"), playerId: playerIdSchema, influence: playerInfluenceViewSchema,
});
const cardMovedSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_moved"),
  controlEnded: z.literal("left_field").optional(),
  endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(),
  transferredCounters: countersSchema.optional(),
  card: playerEventCardSchema,
  fromObject: z.union([playerEventObjectLocationSchema, z.strictObject({
    zone: z.literal("xyz_material"), playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
    materialIndex: z.number().int().nonnegative(), objectId: z.strictObject({
      instanceId: z.string().min(1), zoneVersion: zoneVersionSchema,
    }),
  })]),
  toObject: playerEventObjectLocationSchema,
  method: cardMovementMethodSchema,
  movementCause: cardMovementCauseSchema,
  randomlySelectedBy: playerIdSchema.optional(),
  negatedCardActivation: chainReferenceSchema.optional(),
  // fromObject records physical storage. A pending Summon has no zone of origin for effects.
  fromPendingSummon: z.literal(true).optional(),
  properSummonState: properSummonStateSchema.optional(),
}).refine(validRandomHandDiscard, { message: "Random hand discard requires opponent selection from the activating player’s hand" })
  .refine(e => {
    const cleanup = "source" in e.cause && e.cause.source === "rule" && e.cause.rule === "xyz_material_cleanup";
    return e.fromObject.zone === "xyz_material"
      ? "playerId" in e.cause && e.cause.playerId === e.fromObject.playerId &&
        (cleanup && e.movementCause === "rule" ||
          "source" in e.cause && e.cause.source === "rule" && e.cause.rule === "substitute_destruction" &&
          e.movementCause === "effect_resolution" || "inputType" in e.cause &&
          (e.cause.inputType === "activate_spell" || e.cause.inputType === "activate_monster_effect") && e.movementCause === "effect_cost") &&
        e.method === "move" && e.card.visibility === "visible" && e.toObject.zone === "graveyard" &&
        e.toObject.playerId === e.card.ownerId
      : !cleanup;
  }, "Invalid Xyz cleanup projection")
  .refine(validProperSummonDestination, { message: "Invalid proper summon movement destination" })
  .refine(event => event.properSummonState === undefined || event.card.visibility === "visible", { message: "Hidden movement cannot expose proper summon state" }).refine(event => event.negatedCardActivation === undefined || (
  event.method === "move" && event.movementCause === "rule" &&
  (event.fromObject.zone === "spell_trap_zone" || event.fromObject.zone === "field_zone") &&
  event.toObject.zone === "graveyard"
), { message: "Negated card activation cleanup must be a rule move from its stored slot to the graveyard" });
const cardDrawnSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_drawn"),
  card: playerEventCardSchema,
  playerId: playerIdSchema,
});
const cardDestroyedSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_destroyed"),
  negatedSummon: z.enum(["normal", "flip", "special_summon_monster", "link_summon", "contact_summon", "synchro_summon", "xyz_summon", "pendulum_summon"]).optional(),
  card: playerEventCardSchema,
  location: playerEventLocationSchema,
  reason: z.enum(["effect", "battle", "rule"]),
});
const normalSummonedSchema = z.strictObject({
  ...envelope,
  type: z.literal("monster_normal_summoned"),
  card: playerEventCardSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense"]),
  summonProvenance: playerNormalSummonProvenanceSchema.optional(),
});
const monsterSetSchema = z.strictObject({
  ...envelope, type: z.literal("monster_set"), card: playerEventCardSchema,
  playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  position: z.literal("face_down_defense"),
  summonProvenance: playerNormalSummonProvenanceSchema.optional(),
});
const specialSummonedSchema = z.strictObject({
  ...envelope,
  type: z.literal("monster_special_summoned"),
  procedureTurnNumber: z.number().int().positive().optional(),
  additionalPendulum: z.literal(true).optional(),
  statModifiers: z.array(z.strictObject({ axis: statAxisSchema, operation: statOperationSchema, amount: z.number().int() })).min(1).max(3).readonly().optional(),
  card: playerEventCardSchema,
  sourcePlayerId: playerIdSchema,
  sourceZone: specialSummonSourceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense"]),
  summonMethod: z.enum(["link_summon", "special_summon", "fusion_summon", "ritual_summon", "synchro_summon", "xyz_summon"]).optional(),
});
const spellActivatedSchema = z.strictObject({
  ...envelope,
  type: z.literal("spell_activated"),
  triggerEvent: timingEventReferenceSchema.optional(),
  declaredNameId: cardDefinitionIdSchema.optional(),
  activationContext: activationContextSchema,
  card: playerEventCardSchema,
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "field_zone"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema.optional(),
});
const spellEffectActivatedSchema = z.strictObject({
  triggerEvent: timingEventReferenceSchema.optional(),
  ...envelope, type: z.literal("spell_effect_activated"),
  declaredNameId: cardDefinitionIdSchema.optional(),
  activationContext: activationContextSchema,
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "field_zone", "graveyard"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema,
});
const trapActivatedSchema = z.strictObject({
  triggerEvent: timingEventReferenceSchema.optional(),
  ...envelope,
  type: z.literal("trap_activated"),
  activationContext: activationContextSchema,
  sourceZone: z.literal("spell_trap_zone"),
  card: playerEventCardSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema.optional(),
});
const trapEffectActivatedSchema = z.strictObject({
  ...envelope, type: z.literal("trap_effect_activated"),
  activationContext: activationContextSchema,
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "graveyard", "banished"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema,
});
const cardSetSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_set"),
  card: playerEventCardSchema,
  playerId: playerIdSchema,
  zone: z.enum(["spell_trap_zone", "field_zone"]),
  zoneIndex: z.number().int().nonnegative(),
  setAtTurnNumber: z.number().int().positive(),
});
const monsterEffectActivatedSchema = z.strictObject({
  ...envelope,
  type: z.literal("monster_effect_activated"),
  declaredNameId: cardDefinitionIdSchema.optional(),
  declaredAttribute: monsterAttributeSchema.optional(),
  acquiredDefinitionId: cardDefinitionIdSchema.optional(),
  effectIdentity: effectIdentitySchema.optional(),
  triggerEvent: timingEventReferenceSchema.optional(),
  activationContext: activationContextSchema,
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  sourceZone: z.enum(["hand", "monster_zone", "spell_trap_zone", "graveyard", "banished"]),
  zoneIndex: z.number().int().nonnegative().optional(),
  effectId: effectIdSchema,
});
const sourceEffectUsageConsumedSchema = z.strictObject({
  ...envelope,
  type: z.literal("source_effect_usage_consumed"),
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  usesAfter: z.number().int().positive(),
  maximumUsesPerTurn: z.number().int().positive(),
});
const cardNameEffectUsageConsumedSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_name_effect_usage_consumed"),
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  cardDefinitionId: cardDefinitionIdSchema,
  usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  usesAfter: z.number().int().positive(),
  maximumUsesPerTurn: z.number().int().positive(),
}).superRefine((event, context) => {
  if (event.usesAfter > event.maximumUsesPerTurn) {
    context.addIssue({
      code: "custom",
      path: ["usesAfter"],
      message: "Consumed uses cannot exceed the declared per-turn maximum",
    });
  }
});
const cardActivationReservedSchema = z.strictObject({
  ...envelope, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_reserved"), card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
}).superRefine(validateCardActivationUsageEvent);
const cardActivationConsumedSchema = z.strictObject({
  ...envelope, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_consumed"), card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
}).superRefine(validateCardActivationUsageEvent);
const cardActivationReleasedSchema = z.strictObject({
  ...envelope, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_released"), card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
}).superRefine(validateCardActivationUsageEvent);
const phaseTriggerUsageConsumedSchema = z.strictObject({
  ...envelope,
  type: z.literal("phase_trigger_usage_consumed"),
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  phase: rulesetPhaseSchema,
  effectId: effectIdSchema,
});
const sourceEffectUsageResetSchema = z.strictObject({
  ...envelope,
  type: z.literal("source_effect_usage_reset"),
  card: visibleCardSchema.extend({ zoneVersion: zoneVersionSchema }),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  clearedUsages: z.array(z.strictObject({
    usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    uses: z.number().int().positive(),
  })).min(1).readonly(),
});
const targetSelectedSchema = z.strictObject({
  ...envelope,
  type: z.literal("target_selected"),
  destinationZoneIndex: z.int().nonnegative().optional(),
  targetId: z.number().int().nonnegative(),
  card: playerEventCardSchema,
  location: playerEventLocationSchema,
});
const cardSelectedSchema = z.strictObject({
  ...envelope,
  type: z.literal("card_selected"),
  selectionId: z.number().int().nonnegative(),
  card: playerEventCardSchema,
  location: playerEventLocationSchema,
});
const cardsRevealedSchema = z.strictObject({
  ...envelope,
  type: z.literal("cards_revealed"),
  playerId: playerIdSchema,
  zone: z.enum(["hand", "deck", "extra_deck", "graveyard"]),
  cards: z.array(visibleCardSchema.extend({ zoneVersion: zoneVersionSchema })).min(1).readonly(),
});
const playerSelectedSchema = z.strictObject({
  ...envelope, type: z.literal("player_selected"),
  selectionId: z.number().int().nonnegative(),
  selectingPlayerId: playerIdSchema, selectedPlayerId: playerIdSchema,
});
const numberSelectedSchema = z.strictObject({
  ...envelope,
  type: z.literal("number_selected"),
  selectionId: z.number().int().nonnegative(),
  selectingPlayerId: playerIdSchema,
  value: z.number().int().nonnegative(),
});
const deckShuffledSchema = z.strictObject({
  ...envelope,
  type: z.literal("deck_shuffled"),
  playerId: playerIdSchema,
});
const damageInflictedSchema = z.strictObject({
  ...envelope,
  type: z.literal("damage_inflicted"),
  redirectedBy: z.strictObject({ playerId: playerIdSchema, definitionId: cardDefinitionIdSchema }).optional(),
  playerId: playerIdSchema,
  amount: z.number().int().positive(),
  previousLifePoints: z.number().int(),
  newLifePoints: z.number().int(),
  damageType: z.enum(["effect", "battle"]),
});
const lifePointsPaidSchema = z.strictObject({
  ...envelope,
  type: z.literal("life_points_paid"),
  playerId: playerIdSchema,
  ...lifePointPaymentFields,
}).refine(validLifePointPayment, "Invalid Life Point payment");
const lifePointsRecoveredSchema = z.strictObject({
  ...envelope, type: z.literal("life_points_recovered"), playerId: playerIdSchema,
  amount: z.number().int().positive(), previousLifePoints: z.number().int().nonnegative(),
  newLifePoints: z.number().int().positive(),
});
const progressionSchema = z.enum(["next_phase", "end_turn", "next_battle_step"]);
const priorityPassedSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...envelope,
  type: z.literal("priority_passed"),
  playerId: playerIdSchema,
  toPlayerId: playerIdSchema,
  progression: progressionSchema,
});
const chainResponsePassedSchema = z.strictObject({
  ...envelope,
  type: z.literal("chain_response_passed"),
  sequenceId: z.string().min(1),
  chainNumber: z.number().int().positive(),
  playerId: playerIdSchema,
  toPlayerId: playerIdSchema,
});
const chainStartedSchema = z.strictObject({ ...envelope, type: z.literal("chain_started"), sequenceId: z.string().min(1) });
const chainAddedSchema = z.strictObject({ ...envelope, type: z.literal("chain_added"),
  sequenceId: z.string().min(1), chainNumber: z.number().int().positive(), playerId: playerIdSchema,
  spellSpeed: spellSpeedSchema, respondsToChainNumber: z.number().int().positive().optional() });
const chainResolutionStartedSchema = z.strictObject({ ...envelope, type: z.literal("chain_resolution_started"),
  sequenceId: z.string().min(1), startingChainNumber: z.number().int().positive() });
const chainResolvedSchema = z.strictObject({ ...envelope, type: z.literal("chain_resolved"),
  targetRedirection: z.strictObject({ target: chainReferenceSchema, playerId: playerIdSchema, zoneIndex: z.int().nonnegative() }).optional(),
  opponentStatGains: opponentStatGainsSchema.optional(),
  sequenceId: z.string().min(1), chainNumber: z.number().int().positive(), outcome: z.enum(["applied", "not_applied", "effect_negated"]),
  counterNegation: counterNegationSchema.optional(),
  fieldNegation: fieldNegationSchema.optional(),
  targetNegation: targetNegationSchema.optional(),
  negationSource: chainReferenceSchema.optional() }).superRefine(validateChainResolvedNegation);
const chainEffectNegatedSchema = z.strictObject({ ...envelope, type: z.literal("chain_effect_negated"),
  target: chainReferenceSchema, source: chainReferenceSchema }).superRefine((event, refinement) => {
    if (event.target.sequenceId !== event.source.sequenceId || event.source.chainNumber !== event.target.chainNumber + 1) {
      refinement.addIssue({ code: "custom", message: "Negation event must bind a direct response" });
    }
  });
const chainActivationNegatedSchema = z.strictObject({
  ...envelope, type: z.literal("chain_activation_negated"),
  target: chainReferenceSchema, source: chainReferenceSchema,
}).refine(event => event.target.sequenceId === event.source.sequenceId &&
  event.source.chainNumber === event.target.chainNumber + 1);
const chainActivationSkippedSchema = z.strictObject({
  ...envelope, type: z.literal("chain_activation_skipped"),
  target: chainReferenceSchema, source: chainReferenceSchema,
}).refine(event => event.target.sequenceId === event.source.sequenceId &&
  event.source.chainNumber === event.target.chainNumber + 1);
const chainEndedSchema = z.strictObject({ ...envelope, type: z.literal("chain_ended"),
  sequenceId: z.string().min(1), chainCount: z.number().int().positive() });
const handAdjustmentWindowOpenedSchema = z.strictObject({
  ...envelope, type: z.literal("hand_adjustment_window_opened"),
  playerId: playerIdSchema, discardCount: z.number().int().positive(), initial: z.boolean(),
});
const handAdjustmentCompletedSchema = z.strictObject({
  ...envelope, type: z.literal("hand_adjustment_completed"),
  playerId: playerIdSchema, discardCount: z.number().int().positive(), initial: z.boolean(),
});
const progressionConfirmedSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...envelope,
  type: z.literal("progression_confirmed"),
  progression: progressionSchema,
});
const mandatoryPhaseActionWindowOpenedSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...envelope,
  type: z.literal("mandatory_phase_action_window_opened"),
  progression: progressionSchema,
  responsiblePlayerId: playerIdSchema,
  priorityPlayerId: playerIdSchema,
  stage: z.enum(["turn_player_handoff", "responsible_action"]),
  obligationKinds: z.array(z.enum(["activation", "processing"])).min(1).max(2).readonly(),
});
const mandatoryPhaseActionWindowConsumedSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...envelope,
  type: z.literal("mandatory_phase_action_window_consumed"),
  progression: progressionSchema,
  responsiblePlayerId: playerIdSchema,
  stage: z.enum(["turn_player_handoff", "responsible_action"]),
  actionKind: z.enum(["activation", "processing"]),
  resume: z.enum(["open_phase", "open_battle_step"]),
});
const progressionCancelledSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...envelope,
  type: z.literal("progression_cancelled"),
  progression: progressionSchema,
  reason: z.enum(["quick_effect_resolved", "action_activated"]),
});
const priorityChangedSchema = z.strictObject({
  ...envelope,
  type: z.literal("priority_changed"),
  fromPlayerId: playerIdSchema,
  toPlayerId: playerIdSchema,
  reason: z.literal("quick_effect_resolved"),
});
const quickTimingOpenedSchema = z.strictObject({
  ...envelope, type: z.literal("quick_timing_opened"),
  sourceTimingPointId: z.number().int().nonnegative(),
  windowType: z.literal("post_action"), firstResponderId: playerIdSchema,
});
const triggerTimingOpenedSchema = z.strictObject({
  ...envelope, type: z.literal("trigger_timing_opened"), scopeId: z.string().min(1),
  currentPlayerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingPassedSchema = z.strictObject({
  ...envelope, type: z.literal("trigger_timing_passed"), scopeId: z.string().min(1),
  playerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingExhaustedSchema = z.strictObject({
  ...envelope, type: z.literal("trigger_timing_exhausted"), scopeId: z.string().min(1),
  playerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingCompletedSchema = z.strictObject({
  ...envelope, type: z.literal("trigger_timing_completed"), scopeId: z.string().min(1),
  triggerCount: z.number().int().nonnegative(),
  next: z.enum(["chain_response", "fast_effect_exchange", "hand_adjustment"]),
});
const quickTimingPassedSchema = z.strictObject({
  ...envelope, type: z.literal("quick_timing_passed"), playerId: playerIdSchema,
  toPlayerId: playerIdSchema, exchangeCompleted: z.boolean(),
});
const quickTimingClosedSchema = z.strictObject({
  ...envelope, type: z.literal("quick_timing_closed"),
  resume: z.enum(["open_game_state", "resume_attack"]), priorityPlayerId: playerIdSchema,
});
const phaseSchema = z.enum(["draw", "standby", "main1", "battle", "main2", "end"]);
const battleStepStartedSchema = z.strictObject({
  ...envelope, type: z.literal("battle_step_started"),
  turnNumber: z.number().int().positive(), turnPlayerId: playerIdSchema,
  phase: z.literal("battle"), step: battleStepSchema,
});
const battleStepEndedSchema = z.strictObject({
  ...envelope, type: z.literal("battle_step_ended"),
  turnNumber: z.number().int().positive(), turnPlayerId: playerIdSchema,
  phase: z.literal("battle"), step: battleStepSchema,
  next: z.enum(["battle", "damage", "end", "next_phase"]),
  nextPhase: rulesetPhaseSchema.optional(),
}).refine(event => event.step === "start"
  ? event.next === "battle" && event.nextPhase === undefined
  : event.step === "battle" ? (event.next === "damage" || event.next === "end") && event.nextPhase === undefined
  : event.step === "damage" ? event.next === "battle" && event.nextPhase === undefined
  : event.next === "next_phase" && event.nextPhase !== undefined && event.nextPhase !== "battle",
  "Battle step completion must identify its adjacent destination");

const phaseStartedSchema = z.strictObject({ ...envelope, type: z.literal("phase_started"), playerId: playerIdSchema, phase: phaseSchema });
const phaseEndedSchema = z.strictObject({ ...envelope, type: z.literal("phase_ended"), playerId: playerIdSchema, phase: phaseSchema });
const phaseSkippedSchema = z.strictObject({
  ...envelope, type: z.literal("phase_skipped"), playerId: playerIdSchema, phase: phaseSchema,
  reason: z.enum(["first_turn_rule", "end_turn_request"]),
});
const phaseAutomaticProcessedSchema = z.strictObject({
  ...envelope, type: z.literal("phase_automatic_processed"), playerId: playerIdSchema, phase: phaseSchema,
  outcome: z.enum(["completed", "skipped"]),
  reason: z.enum(["draw_completed", "first_turn_no_draw", "no_automatic_action"]),
});
const turnStartedSchema = z.strictObject({
  ...envelope,
  type: z.literal("turn_started"),
  previousPlayerId: playerIdSchema,
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  phase: z.enum(["draw", "standby", "main1", "battle", "main2", "end"]),
});
const turnEndedSchema = z.strictObject({
  ...envelope,
  type: z.literal("turn_ended"),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
});
const gameFinishedSchema = z.strictObject({
  ...envelope,
  type: z.literal("game_finished"),
  outcome: z.enum(["win", "draw"]),
  winnerId: playerIdSchema.optional(),
  loserId: playerIdSchema.optional(),
  reason: z.enum(["life_points_zero", "deck_out"]),
});
const effectNotAppliedSchema = z.strictObject({
  ...envelope,
  type: z.literal("effect_not_applied"),
  positionActionPath: positionActionPathSchema.optional(),
  actionType: z.enum(["send_to_grave", "random_hand_discard", "selection", "special_summon", "ritual_summon", "fusion_summon_with_materials", "banish", "destroy", "modify_monster_stat", "grant_attacking_atk", "grant_direct_attack", "grant_destruction_protection", "grant_other_effect_immunity", "grant_spell_trap_immunity", "grant_double_attack", "lower_level", "raise_level", "grant_banish_on_leave", "set_level_from_die", "set_self_declared_attribute", "set_self_level_from_grave_target", "negate_monster_effects", "negate_activation", "negate_effect", "negate_card_effects", "negate_targeting_monster_effects", "place_counter", "equip_to_self", "equip_self_to_target", "remove_all_counters", "remove_source_counters", "gain_control", "exchange_control", "set_battle_position", "return_to_owner_hand", "return_to_owner_deck", "return_to_owner_graveyard", "continuous_spell", "continuous_trap", "equip_spell", "spell_effect", "monster_effect"]),
  targetId: z.number().int().nonnegative().optional(),
  reason: z.enum(["target_missing", "source_missing", "no_available_zone", "summon_not_allowed", "no_eligible_cards", "no_eligible_players", "targets_missing", "already_in_position", "source_location_mismatch", "condition_not_met"]),
});
const monsterStatExpiredSchema = z.strictObject({
  ...envelope, type: z.literal("monster_stat_expired"),
  card: visibleCardSchema, playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  axis: statAxisSchema, operation: statOperationSchema, amount: z.number().int(),
});
const publicResolutionCauseSchema = z.strictObject({
  source: z.literal("effect_resolution"), activatingPlayerId: playerIdSchema, sourceCard: visibleCardSchema,
});
const spellTrapNegationSchema = z.strictObject({
  ...envelope,
  type: z.literal("spell_trap_negation"), card: visibleCardSchema,
  negation: targetNegationSchema, change: z.enum(["applied", "turn_ended"]),
});
const monsterNegationSchema = z.strictObject({
  ...envelope, type: z.literal("monster_negation"),
  card: visibleCardSchema, negation: targetNegationSchema,
  change: z.enum(["applied", "turn_ended", "link_ended"]),
});
const monsterStatAppliedSchema = z.strictObject({
  ...envelope, type: z.literal("monster_stat_applied"), cause: publicResolutionCauseSchema,
  card: visibleCardSchema, playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  axis: statAxisSchema, operation: statOperationSchema, amount: z.number().int(),
  readValue: z.number().int().nonnegative(), lifetime: z.union([statPhaseDeadlineSchema,
    z.enum(["until_turn_end", "while_face_up", "until_calculation_end", "until_damage_step_end"])]),
  before: z.number().int().nonnegative(), after: z.number().int().nonnegative(),
});
const countersRemovedSchema = z.strictObject({
  ...envelope, ...removalFields, card: visibleCardSchema, playerId: playerIdSchema,
  cause: z.union([publicResolutionCauseSchema, substituteDestructionCauseSchema, targetedDestructionCauseSchema,
    z.strictObject({ source: z.literal("battle"), declaration: timingEventReferenceSchema, playerId: playerIdSchema }),
    playerInputCauseSchema.refine(c => c.inputType.startsWith("activate_") || c.inputType === "process_end_phase_destruction"),
    z.strictObject({ source: z.literal("rule"), rule: z.enum(["counter_qualification_negated", "counter_depletion", "turn_end_influence_expiry"]),
      playerId: playerIdSchema, turnNumber: z.number().int().positive() })]),
}).refine(e => e.before - e.amount === e.after, "Counter removal must account for the exact decrease");
const countersPlacedSchema = z.strictObject({
  ...envelope, ...placementFields, card: visibleCardSchema, playerId: playerIdSchema,
  cause: z.union([publicResolutionCauseSchema, continuousCounterCauseSchema, playerInputCauseSchema.refine(c =>
    c.inputType === "activate_spell" || c.inputType === "activate_trap")]),
}).refine(e => e.before + e.amount === e.after, "Counter placement must account for the exact increase");
const controlChangedSchema = z.strictObject({
  ...envelope, ...controlChangeFields,
  card: playerEventCardSchema, playerId: playerIdSchema,
  term: controlTermSchema.optional(),
}).refine(e => (e.reason === "exchange" || e.reason === "permanent") === !e.term, "Only temporary transfers have a return term");
const monsterRelocatedSchema = z.strictObject({
  ...envelope, type: z.literal("monster_relocated"),
  card: playerEventCardSchema, playerId: playerIdSchema,
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  fromZoneIndex: z.int().nonnegative(), toZoneIndex: z.int().nonnegative(),
});
const battlePositionChangedSchema = z.strictObject({
  ...envelope,
  handLimitLast: z.literal(true).optional(),
  type: z.literal("battle_position_changed"),
  suppressFlipTriggers: z.literal(true).optional(),
  endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(),
  positionActionPath: positionActionPathSchema.optional(),
  card: playerEventCardSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  from: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  to: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  reason: z.enum(["manual", "battle_flip", "defense_after_attack", "effect"]),
});
const attackDeclaredSchema = z.strictObject({
  ...envelope,
  type: z.literal("attack_declared"),
  attackOpportunityConsumed: z.literal(true).optional(),
  turnNumber: z.number().int().positive().optional(),
  attacker: playerEventCardSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  target: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("monster"),
      presentation: z.enum(["face_up", "face_down"]).optional(),
      card: playerEventCardSchema,
      playerId: playerIdSchema,
      zoneIndex: z.number().int().nonnegative(),
    }),
    z.strictObject({ type: z.literal("player"), playerId: playerIdSchema }),
  ]),
});

const attackEventShape = { ...envelope, declaration: timingEventReferenceSchema } as const;
const attackWindowClosedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_declaration_window_closed"), reason: z.enum(["passed", "chain_completed"]) });
const attackEligibilityLostDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_eligibility_lost"),
  reason: z.enum(["attacker_left", "attacker_not_in_attack_position", "attack_negated"]) });
const damageEntryRequestedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_requested"), playerId: playerIdSchema });
const damageEntryCancelledDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_cancelled"), request: timingEventReferenceSchema, reason: z.literal("effect_activated") });
const damageEntryConfirmedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_confirmed"), request: timingEventReferenceSchema, playerId: playerIdSchema });
const attackReplayRequiredSchema = z.strictObject({ ...attackEventShape, type: z.literal("attack_replay_required") });
const attackReplayOpenedSchema = z.strictObject({ ...attackEventShape, type: z.literal("attack_replay_selection_opened"), condition: timingEventReferenceSchema });
const attackReselectedSchema = z.strictObject({ ...attackEventShape, type: z.literal("attack_target_reselected"),
  condition: timingEventReferenceSchema, playerId: playerIdSchema, target: attackDeclaredSchema.shape.target });
const attackTerminatedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_terminated"), reason: z.enum(["attacker_ineligible", "original_target_missing", "all_targets_protected", "direct_attack_blocked", "replay_declined", "battle_phase_ended"]) });

const damageCombatantSchema = z.strictObject({ card: playerEventCardSchema, controllerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(), position: z.enum(["attack", "face_up_defense", "face_down_defense"]) });
const damageTimingStartedSchema = z.strictObject({ ...attackEventShape, type: z.literal("damage_timing_started"),
  timing: damageTimingSchema, combatants: z.strictObject({ attacker: damageCombatantSchema,
    target: z.discriminatedUnion("type", [damageCombatantSchema.extend({ type: z.literal("monster") }),
      z.strictObject({ type: z.literal("player"), playerId: playerIdSchema })]) }).optional(),
}).refine(event => event.combatants === undefined || (event.timing === "start" || event.timing === "before_calculation" || event.timing === "calculation"), "Only explicit battle timings freeze combatants");
const damageTimingEndedSchema = z.strictObject({ ...attackEventShape, type: z.literal("damage_timing_ended"), timing: damageTimingSchema });
const publicDestructionSchema = publicBattleDestructionSchema;
const publicCalculationSchema = publicBattleCalculatedSchema;
const damageCalculatedSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_damage_calculated"), result: publicCalculationSchema });
const damageSkippedSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_damage_calculation_skipped"), reason: battleCalculationSchema.options[1].shape.reason });
const destructionDeterminedSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_destruction_determined"), object: publicDestructionSchema });
export const playerDomainEventSchema = z.discriminatedUnion("type", [
  damageTimingStartedSchema, damageTimingEndedSchema, damageCalculatedSchema, damageSkippedSchema, destructionDeterminedSchema,
  attackWindowClosedDraftSchema,
  attackEligibilityLostDraftSchema,
  damageEntryRequestedDraftSchema,
  damageEntryCancelledDraftSchema,
  damageEntryConfirmedDraftSchema,
  attackTerminatedDraftSchema,
  attackReplayRequiredSchema,
  attackReplayOpenedSchema,
  attackReselectedSchema,

  playerInfluenceAppliedSchema,
  playerInfluenceRevokedSchema,
  playerInfluenceExpiredSchema,
  cardMovedSchema,
  z.strictObject({
    ...envelope, type: z.literal("xyz_material_attached"), controlEnded: z.literal("left_field").optional(), endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(), card: playerEventCardSchema,
    playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
    position: z.enum(["attack", "face_up_defense"]), level: z.number().int().positive(),
    materialIndex: z.number().int().nonnegative(),
  }),
  cardDrawnSchema,
  z.strictObject({
    ...envelope, type: z.literal("equip_changed"), outcome: equipOutcomeSchema,
    sourceInstanceId: z.string().optional(), monsterInstanceId: z.string().optional(),
  }),
  cardDestroyedSchema,
  normalSummonedSchema,
  monsterSetSchema,
  z.strictObject({
    ...envelope, type: z.literal("synchro_materials_used"),
    materials: z.array(z.strictObject({
      card: playerEventCardSchema, zoneIndex: z.number().int().nonnegative(),
      position: z.enum(["attack", "face_up_defense"]), level: z.number().int().positive(), tuner: z.boolean(),
    })),
  }),
  specialSummonedSchema,
  spellActivatedSchema,
  spellEffectActivatedSchema,
  trapActivatedSchema,
  trapEffectActivatedSchema,
  cardSetSchema,
  monsterEffectActivatedSchema,
  sourceEffectUsageConsumedSchema,
  cardNameEffectUsageConsumedSchema,
  cardActivationReservedSchema,
  cardActivationConsumedSchema,
  cardActivationReleasedSchema,
  phaseTriggerUsageConsumedSchema,
  sourceEffectUsageResetSchema,
  targetSelectedSchema,
  cardSelectedSchema,
  cardsRevealedSchema,
  playerSelectedSchema,
  numberSelectedSchema,
  z.strictObject({ ...envelope, type: z.literal("die_rolled"), playerId: playerIdSchema, face: dieFaceSchema }),
  deckShuffledSchema,
  damageInflictedSchema,
  lifePointsPaidSchema,
  lifePointsRecoveredSchema,
  priorityPassedSchema,
  chainResponsePassedSchema,
  chainStartedSchema,
  chainAddedSchema,
  chainResolutionStartedSchema,
  chainResolvedSchema,
  chainEffectNegatedSchema,
  chainActivationNegatedSchema,
  chainActivationSkippedSchema,

  chainEndedSchema,
  handAdjustmentWindowOpenedSchema,
  handAdjustmentCompletedSchema,
  progressionConfirmedSchema,
  mandatoryPhaseActionWindowOpenedSchema,
  mandatoryPhaseActionWindowConsumedSchema,
  progressionCancelledSchema,
  priorityChangedSchema,
  quickTimingOpenedSchema,
  quickTimingPassedSchema,
  quickTimingClosedSchema,
  triggerTimingOpenedSchema,
  triggerTimingPassedSchema,
  triggerTimingExhaustedSchema,
  triggerTimingCompletedSchema,
  battleStepStartedSchema,
  battleStepEndedSchema,
  phaseStartedSchema,
  phaseEndedSchema,
  phaseSkippedSchema,
  phaseAutomaticProcessedSchema,
  turnStartedSchema,
  turnEndedSchema,
  gameFinishedSchema,
  effectNotAppliedSchema,
  monsterStatExpiredSchema,
  z.strictObject({ ...envelope, type: z.literal("monster_acquisition"),
    card: visibleCardSchema, acquiredDefinitionId: cardDefinitionIdSchema, change: z.enum(["applied", "expired"]) }),
  z.strictObject({ ...envelope, type: z.literal("monster_attribute_override"),
    card: visibleCardSchema, attribute: monsterAttributeSchema, change: z.enum(["applied", "turn_ended"]) }),
  z.strictObject({ ...envelope, type: z.literal("monster_level_changed"),
    card: visibleCardSchema, delta: levelGainSchema }),
  z.strictObject({ ...envelope, type: z.literal("destruction_protection"),
    card: visibleCardSchema, turnNumber: z.number().int().positive(), change: z.enum(["applied", "consumed", "turn_ended"]) }),
  z.strictObject({ ...envelope, type: z.enum(["direct_attack_permission", "other_effect_immunity", "spell_trap_immunity", "double_attack_permission", "banish_on_leave_granted"]),
    card: visibleCardSchema, turnNumber: z.number().int().positive(), change: z.enum(["applied", "turn_ended"]) }),
  z.strictObject({ ...envelope, type: z.literal("attacking_atk"), delta: attackingAtkSchema,
    card: visibleCardSchema, turnNumber: z.number().int().positive(), change: z.enum(["applied", "turn_ended"]) }),
  z.strictObject({ ...envelope, type: z.literal("attack_limit"), limit: z.int().nonnegative(),
    card: visibleCardSchema, turnNumber: z.number().int().positive(), change: z.enum(["applied", "turn_ended"]) }),
  spellTrapNegationSchema,
  monsterNegationSchema,
  monsterStatAppliedSchema,
  countersRemovedSchema,
  countersPlacedSchema,
  controlChangedSchema,
  monsterRelocatedSchema,
  battlePositionChangedSchema,
  attackDeclaredSchema,
]);

export const playerEventGroupSchema: z.ZodObject<{
  eventGroupId: z.ZodNumber;
  events: z.ZodReadonly<z.ZodArray<typeof playerDomainEventSchema>>;
}, z.core.$strict> = z.strictObject({
  eventGroupId: z.number().int().nonnegative(),
  events: z.array(playerDomainEventSchema).min(1).readonly(),
});
export const playerTimingPointSchema: z.ZodObject<{
  timingPointId: z.ZodNumber;
  closedBy: typeof timingBoundaryReasonSchema;
  eventGroups: z.ZodReadonly<z.ZodArray<typeof playerEventGroupSchema>>;
}, z.core.$strict> = z.strictObject({
  timingPointId: z.number().int().nonnegative(),
  closedBy: timingBoundaryReasonSchema,
  eventGroups: z.array(playerEventGroupSchema).min(1).readonly(),
});

export const playerTimelineSchema: z.ZodReadonly<z.ZodObject<{
  schemaVersion: z.ZodLiteral<4>;
  viewerId: typeof playerIdSchema;
  timingPoints: z.ZodReadonly<z.ZodArray<typeof playerTimingPointSchema>>;
}, z.core.$strict>> = z.strictObject({
  schemaVersion: z.literal(4),
  viewerId: playerIdSchema,
  timingPoints: z.array(playerTimingPointSchema).readonly(),
}).readonly().superRefine((timeline, context) => {
  let previousTimingPointId = -1;
  timeline.timingPoints.forEach((point, pointIndex) => {
    if (point.timingPointId <= previousTimingPointId) {
      context.addIssue({
        code: "custom",
        message: "Timing-point IDs must be strictly increasing",
        path: ["timingPoints", pointIndex, "timingPointId"],
      });
    }
    previousTimingPointId = point.timingPointId;
    point.eventGroups.forEach((group, groupIndex) => {
      if (group.eventGroupId !== groupIndex) {
        context.addIssue({
          code: "custom",
          message: "Event-group IDs must match their zero-based position",
          path: ["timingPoints", pointIndex, "eventGroups", groupIndex, "eventGroupId"],
        });
      }
      group.events.forEach((event, eventIndex) => {
        if (event.eventId !== eventIndex) {
          context.addIssue({
            code: "custom",
            message: "Event IDs must match their zero-based position",
            path: [
              "timingPoints", pointIndex, "eventGroups", groupIndex, "events", eventIndex,
              "eventId",
            ],
          });
        }
      });
    });
  });
});

export type PlayerEventCard = z.infer<typeof playerEventCardSchema>;
export type PlayerEventLocation = z.infer<typeof playerEventLocationSchema>;
export type PlayerEventCause = z.infer<typeof playerEventCauseSchema>;
export type PlayerDomainEvent = z.infer<typeof playerDomainEventSchema>;
export type PlayerTimeline = z.infer<typeof playerTimelineSchema>;
