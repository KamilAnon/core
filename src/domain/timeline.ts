import { destroyedMonsterSchema } from "./trigger.js";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { monsterRaceSchema } from "./monster-race.js";
import { levelGainSchema, specialSummonSourceSchema } from "./monster-properties.js";
import { targetNegationSchema } from "./target-negation.js";
import { controlChangeFields, temporaryControlSchema } from "./temporary-control.js";
import { counterNegationSchema, countersSchema, placementFields, removalFields } from "./card-counters.js";
import { dieFaceSchema, effectResolutionResultIdSchema } from "./effect-ir-primitives.js";
import { lifePointPaymentFields, validLifePointPayment } from "./life-point-payment.js";
import { attackingAtkSchema, opponentStatGainsSchema, monsterStatModifierSchema, setsOriginal, statComponentReferenceSchema } from "./monster-stat.js";
import { spellSpeedSchema } from "./spell-speed.js";
import { damageCombatantsSchema } from "./battle-combatants.js";
import { damageTimingSchema, battleCalculationSchema, pendingBattleDestructionSchema } from "./damage-step.js";
import { defenderSnapshotSchema } from "./attack-context.js";
import { cardObjectIdSchema, isSameCardObject } from "./card-object.js";
import { battleStepSchema } from "./battle-step.js";
import { matchesInfluenceRecipient, activationOathInfluenceDraftSchema, playerInfluenceStateSchema } from "./influence.js";
import type { ExecutionOptions } from "./execution-options.js";
import { properSummonStateSchema, validProperSummonDestination } from "./proper-summon-state.js";
import { z } from "zod";
import { cardActivationUsageEventShape, cardActivationReferenceDraftSchema, validateCardActivationUsageEvent } from "./card-activation-usage.js";
import { redirectedTargetSchema } from "./pending-effect.js";
import { chainReferenceSchema, fieldNegationSchema, validateChainResolvedNegation } from "./chain.js";

import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { effectIdentitySchema, effectIdSchema, resolutionActionPathSchema } from "./effect-id.js";
import { playerIdSchema } from "./input.js";
import { timingEventReferenceSchema } from "./timing-window.js";
import { zoneVersionSchema } from "./card-object.js";
import type { DeckAccessResult } from "./deck-access.js";
import { cardMovementCauseSchema, cardMovementMethodSchema, validRandomHandDiscard } from "./card-movement-semantics.js";
import { normalSummonProvenanceSchema } from "./normal-summon.js";
import { rulesetPhaseSchema } from "./ruleset.js";

/** Frozen at the activation responsibility boundary; never inferred from later state. */
export const activationContextSchema = z.strictObject({
  turnNumber: z.number().int().positive(),
  phase: rulesetPhaseSchema,
  turnPlayerId: playerIdSchema,
  battleStep: battleStepSchema.optional(),
  damageTiming: damageTimingSchema.optional(),
}).refine(context => context.battleStep === undefined || context.phase === "battle",
  "Battle step belongs only to battle activations").refine(context => context.damageTiming === undefined || context.battleStep === "damage", "Damage timing belongs only to damage");
export type ActivationContext = z.infer<typeof activationContextSchema>;

const cardReferenceSchema = z.strictObject({
  instanceId: z.string().min(1),
  zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema,
  ownerId: playerIdSchema,
});
const stableCardReferenceSchema = cardReferenceSchema.omit({ zoneVersion: true });

const cardLocationSchema = z.strictObject({
  playerId: playerIdSchema,
  zone: z.enum(["deck", "extra_deck", "hand", "monster_zone", "spell_trap_zone", "field_zone", "graveyard", "banished"]),
  zoneIndex: z.number().int().nonnegative(),
  presentation: z.enum(["face_up", "face_down"]).optional(),
});
const cardObjectLocationSchema = cardLocationSchema.extend({
  objectId: z.strictObject({
    instanceId: z.string().min(1),
    zoneVersion: zoneVersionSchema,
  }),
});

const playerInputEventCauseSchema = z.strictObject({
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
  cardInstanceId: z.string().min(1).optional(),
  originalTarget: z.literal(true).optional(),
  companions: z.array(cardObjectIdSchema).min(1).readonly().optional(),
  effectId: effectIdSchema.optional(),
});

const xyzCauseSchema = z.strictObject({
  inputType: z.literal("xyz_summon"), playerId: playerIdSchema,
  turnNumber: z.number().int().positive(), target: cardObjectIdSchema,
});
export const temporaryBanishCauseSchema = z.strictObject({ source: z.literal("rule"), rule: z.literal("temporary_banish_during_effect"),
    playerId: playerIdSchema, turnNumber: z.number().int().positive(), host: cardObjectIdSchema,
    definitionId: cardDefinitionIdSchema });
export const continuousCounterCauseSchema = z.strictObject({
  source: z.literal("rule"), rule: z.enum(["field_to_grave_counter", "destroyed_card_counters", "battle_flip_counter", "flip_summon_counter", "own_monster_set_counter", "summon_counter", "spell_activation_counter"]),
  playerId: playerIdSchema, turnNumber: z.number().int().positive(), effectId: effectIdSchema,
});
export function isContinuousCounterCause(cause: EventCause): cause is z.infer<typeof continuousCounterCauseSchema> {
  return "source" in cause && cause.source === "rule" &&
    (cause.rule === "field_to_grave_counter" || cause.rule === "destroyed_card_counters" ||
      cause.rule === "own_monster_set_counter" || cause.rule === "flip_summon_counter" || cause.rule === "battle_flip_counter" || cause.rule === "summon_counter" || cause.rule === "spell_activation_counter");
}
export const linkedDestructionCauseSchema = z.strictObject({
  source: z.literal("rule"), rule: z.enum(["linked_destruction", "continuous_target_lost"]), playerId: playerIdSchema, host: cardObjectIdSchema,
});
export const targetedDestructionCauseSchema = z.strictObject({
  source: z.literal("rule"), rule: z.literal("targeted_self_destruction"),
  playerId: playerIdSchema, host: cardObjectIdSchema, effectId: effectIdSchema,
});
export const substituteDestructionCauseSchema = z.strictObject({
  source: z.literal("rule"), rule: z.literal("substitute_destruction"),
  playerId: playerIdSchema, host: cardObjectIdSchema, effectId: effectIdSchema,
});

export function isSubstituteDestruction(cause: EventCause) {
  return "source" in cause && cause.source === "rule" && cause.rule === "substitute_destruction";
}

export const effectResolutionCauseSchema = z.strictObject({
  source: z.literal("effect_resolution"),
  activationEvent: timingEventReferenceSchema,
  activatingPlayerId: playerIdSchema,
  sourceCard: cardReferenceSchema,
});
// Zod tries branches in order. Ordinary player inputs dominate long timelines.
const eventCauseSchema = z.union([
  playerInputEventCauseSchema,
  xyzCauseSchema,
  targetedDestructionCauseSchema,
  linkedDestructionCauseSchema,
  substituteDestructionCauseSchema,
  continuousCounterCauseSchema,
  temporaryBanishCauseSchema,
  z.strictObject({ source: z.literal("rule"), rule: z.literal("xyz_material_cleanup"),
    playerId: playerIdSchema, host: cardObjectIdSchema }),
  z.strictObject({ source: z.literal("battle"), declaration: timingEventReferenceSchema, playerId: playerIdSchema }),
  z.strictObject({ inputType: z.literal("link_summon"), playerId: playerIdSchema, turnNumber: z.number().int().positive(),
    target: cardObjectIdSchema, materials: z.array(cardObjectIdSchema).min(1).readonly() }),
  z.strictObject({ inputType: z.literal("contact_summon"), playerId: playerIdSchema, turnNumber: z.number().int().positive(),
    target: cardObjectIdSchema, materials: z.array(cardObjectIdSchema).min(2).readonly() }),
  z.strictObject({ inputType: z.literal("synchro_summon"), playerId: playerIdSchema,
    turnNumber: z.number().int().positive(), target: cardObjectIdSchema }),
  effectResolutionCauseSchema,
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

type EventCauseSchema = z.ZodUnion<typeof eventCauseSchema.options>;
const eventDraftEnvelopeSchema: { readonly cause: EventCauseSchema } = { cause: eventCauseSchema };

const cardEventDisclosureSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("public") }),
  z.strictObject({
    type: z.literal("selecting_player_only"),
    selectingPlayerId: playerIdSchema,
  }),
]);

const playerInfluenceAppliedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("player_influence_applied"),
  playerId: playerIdSchema, influence: z.union([playerInfluenceStateSchema, activationOathInfluenceDraftSchema]),
}).refine(e => matchesInfluenceRecipient(e.playerId, e.influence.provenance) &&
  (e.influence.provenance.type === "effect_resolution"
    ? "source" in e.cause && e.cause.source === "effect_resolution" && e.cause.activatingPlayerId === e.influence.provenance.activatingPlayerId
    : "inputType" in e.cause && (e.cause.inputType === "activate_trap" || e.cause.inputType === "activate_spell" ||
      e.cause.inputType === "activate_spell_effect" || e.cause.inputType === "activate_monster_effect") && e.cause.playerId === e.playerId),
  { message: "Influence application requires its lifecycle responsibility and player" });
const playerInfluenceRevokedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("player_influence_revoked"),
  playerId: playerIdSchema, influence: playerInfluenceStateSchema,
  reason: z.literal("activation_negated"), negationSource: chainReferenceSchema,
}).refine(e => e.influence.provenance.type === "activation_oath" &&
  e.playerId === e.influence.provenance.activatingPlayerId &&
  "source" in e.cause && e.cause.source === "effect_resolution" &&
  e.cause.activationEvent.timingPointId === e.negationSource.activationEvent.timingPointId &&
  e.cause.activationEvent.eventGroupId === e.negationSource.activationEvent.eventGroupId &&
  e.cause.activationEvent.eventId === e.negationSource.activationEvent.eventId,
  { message: "Oath revocation requires its actual negation responsibility" });
const playerInfluenceExpiredDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("player_influence_expired"),
  playerId: playerIdSchema, influence: playerInfluenceStateSchema,
}).refine(e => "source" in e.cause && e.cause.source === "rule" && e.cause.rule === "turn_end_influence_expiry" &&
  matchesInfluenceRecipient(e.playerId, e.influence.provenance) &&
  e.cause.turnNumber === e.influence.lifetime.turnNumber,
  { message: "Influence expiry requires its actual turn-end responsibility" });

const cardMovedCommonShape = {
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_moved"),
  controlEnded: z.literal("left_field").optional(),
  endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(),
  levelGain: levelGainSchema.optional(),
  fromPendulumZone: z.literal(true).optional(),
  transferredCounters: countersSchema.optional(),
  card: stableCardReferenceSchema,
  fromObject: z.union([cardObjectLocationSchema, z.strictObject({
    zone: z.literal("xyz_material"), playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
    objectId: cardObjectLocationSchema.shape.objectId, host: cardObjectIdSchema, materialIndex: z.number().int().nonnegative(),
    presentation: z.never().optional(),
  })]),
  toObject: z.union([cardObjectLocationSchema, cardObjectLocationSchema.extend({ zone: z.literal("disappeared") })]),
  disclosure: cardEventDisclosureSchema.optional(),
} as const;
const cardMovedDraftSchema = z.strictObject({
  successfulResultID: effectResolutionResultIdSchema.optional(),
  ...cardMovedCommonShape,
  method: cardMovementMethodSchema,
  movementCause: cardMovementCauseSchema,
  randomlySelectedBy: playerIdSchema.optional(),
  negatedCardActivation: chainReferenceSchema.optional(),
  // fromObject records physical storage. A pending Summon has no zone of origin for effects.
  fromPendingSummon: z.literal(true).optional(),
  properSummonState: properSummonStateSchema.optional(),
}).refine(validRandomHandDiscard, { message: "Random hand discard requires opponent selection from the activating player’s hand" })
  .refine(e => {
    const { fromObject: from, toObject: to, cause } = e;
    const cleanup = "source" in cause && cause.source === "rule" && cause.rule === "xyz_material_cleanup";
    if (from.zone !== "xyz_material") return !cleanup;
    const validCause = isSubstituteDestruction(cause)
      ? cause.playerId === from.playerId && isSameCardObject(cause.host, from.host) && e.movementCause === "effect_resolution"
      : cleanup
      ? cause.playerId === from.playerId && isSameCardObject(cause.host, from.host) && e.movementCause === "rule"
      : "inputType" in cause && (cause.inputType === "activate_spell" || cause.inputType === "activate_trap" || cause.inputType === "activate_monster_effect") &&
        cause.playerId === from.playerId &&
        !!cause.cardInstanceId && e.movementCause === "effect_cost";
    return validCause && from.host.instanceId !== e.card.instanceId && e.method === "move" &&
      !e.disclosure && !to.presentation && to.zone === "graveyard" && to.playerId === e.card.ownerId &&
      from.objectId.instanceId === e.card.instanceId && to.objectId.instanceId === e.card.instanceId &&
      to.objectId.zoneVersion === from.objectId.zoneVersion + 1 &&
      (!e.properSummonState || e.properSummonState.reason === "carried_across_zone_change");
  }, "Invalid Xyz material cleanup")
  .refine(validProperSummonDestination, { message: "Invalid proper summon movement destination" }).refine(event => event.negatedCardActivation === undefined || (
  event.method === "move" && event.movementCause === "rule" &&
  (event.fromObject.zone === "spell_trap_zone" || event.fromObject.zone === "field_zone") &&
  event.toObject.zone === "graveyard"
), { message: "Negated card activation cleanup must be a rule move from its stored slot to the graveyard" });
const cardDrawnDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_drawn"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  deckIndex: z.number().int().nonnegative(),
});
export const equipOutcomeSchema = z.enum([
  "equipped", "source_lost", "target_lost", "source_unavailable", "target_unavailable", "activation_negated",
]);
const equipChangedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("equip_changed"), outcome: equipOutcomeSchema,
  hostEffectId: effectIdSchema.optional(),
  hostActionPath: resolutionActionPathSchema.optional(),
  sourceEffectId: effectIdSchema.optional(),
  source: cardObjectIdSchema, monster: cardObjectIdSchema,
});
const cardDestroyedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_destroyed"),
  negatedSummon: z.enum(["normal", "flip", "special_summon_monster", "link_summon", "contact_summon", "synchro_summon", "xyz_summon", "pendulum_summon"]).optional(),
  card: cardReferenceSchema,
  location: cardLocationSchema,
  reason: z.enum(["effect", "battle", "rule"]),
});
const monsterNormalSummonedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("monster_normal_summoned"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense"]),
  summonProvenance: normalSummonProvenanceSchema.optional(),
});
const monsterSetDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("monster_set"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  position: z.literal("face_down_defense"),
  summonProvenance: normalSummonProvenanceSchema.optional(),
});
const xyzMaterialAttachedDraftSchema = z.strictObject({
  type: z.literal("xyz_material_attached"), responsePending: z.literal(true).optional(), controlEnded: z.literal("left_field").optional(), endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(), ...eventDraftEnvelopeSchema,
  card: cardReferenceSchema, fromObject: cardObjectLocationSchema.extend({
    zone: z.literal("monster_zone"), presentation: z.literal("face_up"),
  }),
  material: cardReferenceSchema.extend({
    properlySummonedBy: z.enum(["contact_summon", "fusion_summon", "synchro_summon", "ritual_summon"]).optional(),
  }),
  materialIndex: z.number().int().nonnegative(),
  changedRace: monsterRaceSchema.optional(),
  levelGain: levelGainSchema.optional(),
  originalPosition: z.enum(["attack", "face_up_defense"]), level: z.number().int().min(1).max(12),
  target: cardReferenceSchema, extraDeckIndex: z.number().int().nonnegative(), host: cardObjectIdSchema,
  zoneIndex: z.number().int().nonnegative(), position: z.enum(["attack", "face_up_defense"]),
}).refine(e => "inputType" in e.cause && e.cause.inputType === "xyz_summon" &&
  isSameCardObject(e.fromObject.objectId, e.card) && e.fromObject.playerId === e.cause.playerId &&
  e.material.instanceId === e.card.instanceId && e.material.ownerId === e.card.ownerId &&
  e.material.definitionId === e.card.definitionId && e.material.zoneVersion === e.card.zoneVersion + 1 &&
  e.card.instanceId !== e.host.instanceId && e.host.instanceId === e.target.instanceId &&
  e.host.zoneVersion === e.target.zoneVersion + 1 && isSameCardObject(e.target, e.cause.target) &&
  e.target.ownerId === e.cause.playerId, "Invalid Xyz attachment");
const synchroMaterialsUsedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("synchro_materials_used"), responsePending: z.literal(true).optional(),
  afterEffect: z.strictObject({ turnPlayerId: playerIdSchema, chainContinues: z.boolean() }).optional(),
  target: cardReferenceSchema, extraDeckIndex: z.number().int().nonnegative(),
  zoneIndex: z.number().int().nonnegative(), position: z.enum(["attack", "face_up_defense"]),
  materials: z.array(z.strictObject({
    card: cardReferenceSchema, zoneIndex: z.number().int().nonnegative(),
    position: z.enum(["attack", "face_up_defense"]), level: z.number().int().positive(), tuner: z.boolean(),
    levelGain: levelGainSchema.optional(),
    materialAttributes: z.array(monsterAttributeSchema).min(1).readonly().optional(),
    materialAtk: z.number().int().nonnegative().optional(),
    materialOriginalAtk: z.number().int().nonnegative().optional(),
    banishOnLeave: z.literal(true).optional(),
  })),
});
const monsterSpecialSummonedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("monster_special_summoned"),
  procedureTurnNumber: z.number().int().positive().optional(),
  deckSummonSources: z.array(cardObjectIdSchema).min(1).readonly().optional(),
  additionalPendulum: z.literal(true).optional(),
  statModifiers: z.array(monsterStatModifierSchema).min(1).max(3).readonly().optional(),
  card: cardReferenceSchema,
  sourcePlayerId: playerIdSchema,
  sourceZone: specialSummonSourceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense"]),
  summonMethod: z.enum(["link_summon", "special_summon", "fusion_summon", "ritual_summon", "synchro_summon", "xyz_summon"]).optional(),
});
const spellActivatedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("spell_activated"),
  triggerEvent: timingEventReferenceSchema.optional(),
  declaredNameId: cardDefinitionIdSchema.optional(),
  activationContext: activationContextSchema,
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "field_zone"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema.optional(),
});
const spellEffectActivatedDraftSchema = z.strictObject({
  triggerEvent: timingEventReferenceSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("spell_effect_activated"),
  declaredNameId: cardDefinitionIdSchema.optional(),
  activationContext: activationContextSchema,
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "field_zone", "graveyard"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema,
});
const trapActivatedDraftSchema = z.strictObject({
  triggerEvent: timingEventReferenceSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("trap_activated"),
  activationContext: activationContextSchema,
  sourceZone: z.literal("spell_trap_zone"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema.optional(),
});
const trapEffectActivatedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("trap_effect_activated"),
  activationContext: activationContextSchema,
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  sourceZone: z.enum(["spell_trap_zone", "graveyard", "banished"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema,
});
const cardSetDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_set"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zone: z.enum(["spell_trap_zone", "field_zone"]),
  zoneIndex: z.number().int().nonnegative(),
  setAtTurnNumber: z.number().int().positive(),
});
const monsterEffectActivatedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("monster_effect_activated"),
  destroyedMonster: destroyedMonsterSchema.optional(),
  declaredNameId: cardDefinitionIdSchema.optional(),
  declaredAttribute: monsterAttributeSchema.optional(),
  acquiredDefinitionId: cardDefinitionIdSchema.optional(),
  effectIdentity: effectIdentitySchema.optional(),
  triggerEvent: timingEventReferenceSchema.optional(),
  activationContext: activationContextSchema,
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  sourceZone: z.enum(["hand", "monster_zone", "spell_trap_zone", "graveyard", "banished"]),
  zoneIndex: z.number().int().nonnegative(),
  effectId: effectIdSchema,
});
const sourceEffectUsageConsumedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("source_effect_usage_consumed"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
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
const cardNameEffectUsageConsumedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_name_effect_usage_consumed"),
  card: cardReferenceSchema,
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
const cardActivationReservedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_reserved"), card: cardReferenceSchema,
  activation: cardActivationReferenceDraftSchema,
}).superRefine(validateCardActivationUsageEvent);
const cardActivationConsumedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_consumed"), card: cardReferenceSchema,
}).superRefine(validateCardActivationUsageEvent);
const cardActivationReleasedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, ...cardActivationUsageEventShape,
  type: z.literal("card_name_card_activation_released"), card: cardReferenceSchema,
}).superRefine(validateCardActivationUsageEvent);
const phaseTriggerUsageConsumedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("phase_trigger_usage_consumed"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  phase: rulesetPhaseSchema,
  effectId: effectIdSchema,
});
const sourceEffectUsageResetDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("source_effect_usage_reset"),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  clearedUsages: z.array(z.strictObject({
    usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
    uses: z.number().int().positive(),
  })).min(1).readonly(),
});
const targetSelectedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("target_selected"),
  destinationZoneIndex: z.int().nonnegative().optional(),
  targetId: z.number().int().nonnegative(),
  card: cardReferenceSchema,
  location: cardLocationSchema,
});
const cardSelectedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("card_selected"),
  comparisonAtk: z.number().int().nonnegative().optional(),
  materialNameId: cardDefinitionIdSchema.optional(),
  materialAttributes: z.array(monsterAttributeSchema).min(1).readonly().optional(),
  materialAtk: z.number().int().nonnegative().optional(),
  materialOriginalAtk: z.number().int().nonnegative().optional(),
  selectionId: z.number().int().nonnegative(),
  card: cardReferenceSchema,
  location: cardLocationSchema,
  disclosure: cardEventDisclosureSchema,
});
const cardsRevealedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("cards_revealed"),
  playerId: playerIdSchema,
  zone: z.enum(["hand", "deck", "extra_deck", "graveyard"]),
  cards: z.array(cardReferenceSchema).min(1).readonly(),
});
const playerSelectedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("player_selected"),
  selectionId: z.number().int().nonnegative(),
  selectingPlayerId: playerIdSchema, selectedPlayerId: playerIdSchema,
});
const numberSelectedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("number_selected"),
  selectionId: z.number().int().nonnegative(),
  selectingPlayerId: playerIdSchema,
  value: z.number().int().nonnegative(),
});
const dieRolledDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("die_rolled"),
  playerId: playerIdSchema, face: dieFaceSchema, successfulResultID: effectResolutionResultIdSchema.optional(),
});
const deckShuffledDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("deck_shuffled"),
  playerId: playerIdSchema,
  randomProtocolVersion: z.literal("shuffle-permutation-v1"),
  deckSize: z.number().int().nonnegative(),
  preDeckFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  permutation: z.array(z.number().int().nonnegative()).readonly(),
}).superRefine((event, context) => {
  if (event.permutation.length !== event.deckSize ||
      new Set(event.permutation).size !== event.deckSize ||
      event.permutation.some((index) => index >= event.deckSize)) {
    context.addIssue({
      code: "custom",
      path: ["permutation"],
      message: "Shuffle permutation must contain each pre-shuffle index exactly once",
    });
  }
});
const damageInflictedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("damage_inflicted"),
  redirectedBy: z.strictObject({ playerId: playerIdSchema, definitionId: cardDefinitionIdSchema }).optional(),
  playerId: playerIdSchema,
  amount: z.number().int().positive(),
  previousLifePoints: z.number().int(),
  newLifePoints: z.number().int(),
  damageType: z.enum(["effect", "battle"]),
});
const lifePointsPaidDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("life_points_paid"),
  playerId: playerIdSchema,
  ...lifePointPaymentFields,
}).refine(validLifePointPayment, "Invalid Life Point payment");
const lifePointsRecoveredDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("life_points_recovered"),
  successfulResultID: effectResolutionResultIdSchema.optional(),
  playerId: playerIdSchema, amount: z.number().int().positive(),
  previousLifePoints: z.number().int().nonnegative(), newLifePoints: z.number().int().positive(),
});
const battleStepStartedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("battle_step_started"),
  turnNumber: z.number().int().positive(), turnPlayerId: playerIdSchema,
  phase: z.literal("battle"), step: battleStepSchema,
});
const battleStepEndedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("battle_step_ended"),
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

const phaseSchema = z.enum(["draw", "standby", "main1", "battle", "main2", "end"]);
const phaseStartedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("phase_started"),
  playerId: playerIdSchema,
  phase: phaseSchema,
});
const phaseEndedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("phase_ended"),
  playerId: playerIdSchema,
  phase: phaseSchema,
});
const phaseSkippedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("phase_skipped"),
  playerId: playerIdSchema,
  phase: phaseSchema,
  reason: z.enum(["first_turn_rule", "end_turn_request"]),
});
const phaseAutomaticProcessedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("phase_automatic_processed"),
  playerId: playerIdSchema,
  phase: phaseSchema,
  outcome: z.enum(["completed", "skipped"]),
  reason: z.enum(["draw_completed", "first_turn_no_draw", "no_automatic_action"]),
});
const progressionSchema = z.enum(["next_phase", "end_turn", "next_battle_step"]);
const priorityPassedDraftSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("priority_passed"),
  playerId: playerIdSchema,
  toPlayerId: playerIdSchema,
  progression: progressionSchema,
});
const chainResponsePassedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("chain_response_passed"),
  sequenceId: z.string().min(1),
  chainNumber: z.number().int().positive(),
  playerId: playerIdSchema,
  toPlayerId: playerIdSchema,
});
const chainStartedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_started"),
  sequenceId: z.string().min(1),
});
const chainAddedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_added"),
  sequenceId: z.string().min(1), chainNumber: z.number().int().positive(),
  playerId: playerIdSchema, spellSpeed: spellSpeedSchema,
  respondsToChainNumber: z.number().int().positive().optional(),
});
const chainResolutionStartedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_resolution_started"),
  sequenceId: z.string().min(1), startingChainNumber: z.number().int().positive(),
});
const chainResolvedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_resolved"),
  targetRedirection: z.strictObject({ target: chainReferenceSchema, replacement: redirectedTargetSchema }).optional(),
  opponentStatGains: opponentStatGainsSchema.optional(),
  sequenceId: z.string().min(1), chainNumber: z.number().int().positive(),
  outcome: z.enum(["applied", "not_applied", "effect_negated"]),
  counterNegation: counterNegationSchema.optional(),
  fieldNegation: fieldNegationSchema.optional(),
  targetNegation: targetNegationSchema.optional(),
  negationSource: chainReferenceSchema.optional(),
}).superRefine(validateChainResolvedNegation);
const chainEffectNegatedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_effect_negated"),
  target: chainReferenceSchema, source: chainReferenceSchema,
}).superRefine((event, refinement) => {
  if (event.target.sequenceId !== event.source.sequenceId || event.source.chainNumber !== event.target.chainNumber + 1) {
    refinement.addIssue({ code: "custom", message: "Negation event must bind a direct response" });
  }
});
const chainActivationNegatedDraftSchema = z.strictObject({
  successfulResultID: effectResolutionResultIdSchema.optional(),
  ...eventDraftEnvelopeSchema, type: z.literal("chain_activation_negated"),
  target: chainReferenceSchema, source: chainReferenceSchema,
}).refine(event => event.target.sequenceId === event.source.sequenceId &&
  event.source.chainNumber === event.target.chainNumber + 1);
const chainActivationSkippedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_activation_skipped"),
  target: chainReferenceSchema, source: chainReferenceSchema,
}).refine(event => event.target.sequenceId === event.source.sequenceId &&
  event.source.chainNumber === event.target.chainNumber + 1);
const chainEndedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("chain_ended"),
  sequenceId: z.string().min(1), chainCount: z.number().int().positive(),
});
const handAdjustmentWindowOpenedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("hand_adjustment_window_opened"),
  playerId: playerIdSchema,
  discardCount: z.number().int().positive(),
  initial: z.boolean(),
});
const handAdjustmentCompletedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("hand_adjustment_completed"),
  playerId: playerIdSchema,
  discardCount: z.number().int().positive(),
  initial: z.boolean(),
});
const progressionConfirmedDraftSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("progression_confirmed"),
  progression: progressionSchema,
});
const mandatoryPhaseActionWindowOpenedDraftSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("mandatory_phase_action_window_opened"),
  progression: progressionSchema,
  responsiblePlayerId: playerIdSchema,
  priorityPlayerId: playerIdSchema,
  stage: z.enum(["turn_player_handoff", "responsible_action"]),
  obligationKinds: z.array(z.enum(["activation", "processing"])).min(1).max(2).superRefine(
    (kinds, context) => {
      if (new Set(kinds).size !== kinds.length) {
        context.addIssue({ code: "custom", message: "Obligation kinds must be unique" });
      }
    },
  ).readonly(),
});
const mandatoryPhaseActionWindowConsumedDraftSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("mandatory_phase_action_window_consumed"),
  progression: progressionSchema,
  responsiblePlayerId: playerIdSchema,
  stage: z.enum(["turn_player_handoff", "responsible_action"]),
  actionKind: z.enum(["activation", "processing"]),
  resume: z.enum(["open_phase", "open_battle_step"]),
});
const progressionCancelledDraftSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  ...eventDraftEnvelopeSchema,
  type: z.literal("progression_cancelled"),
  progression: progressionSchema,
  reason: z.enum(["quick_effect_resolved", "action_activated"]),
});
const priorityChangedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("priority_changed"),
  fromPlayerId: playerIdSchema,
  toPlayerId: playerIdSchema,
  reason: z.literal("quick_effect_resolved"),
});
const quickTimingOpenedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("quick_timing_opened"),
  sourceTimingPointId: z.number().int().nonnegative(),
  windowType: z.literal("post_action"), firstResponderId: playerIdSchema,
});
const quickTimingPassedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("quick_timing_passed"),
  playerId: playerIdSchema, toPlayerId: playerIdSchema,
  exchangeCompleted: z.boolean(),
});
const quickTimingClosedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("quick_timing_closed"),
  resume: z.enum(["open_game_state", "resume_attack"]), priorityPlayerId: playerIdSchema,
});
const triggerTimingOpenedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("trigger_timing_opened"),
  scopeId: z.string().min(1), currentPlayerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingPassedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("trigger_timing_passed"),
  scopeId: z.string().min(1), playerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingExhaustedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("trigger_timing_exhausted"),
  scopeId: z.string().min(1), playerId: playerIdSchema,
  layer: z.enum([
    "turn_player_mandatory", "non_turn_player_mandatory",
    "turn_player_optional", "non_turn_player_optional", "hidden_optional",
  ]),
});
const triggerTimingCompletedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("trigger_timing_completed"),
  scopeId: z.string().min(1), triggerCount: z.number().int().nonnegative(),
  next: z.enum(["chain_response", "fast_effect_exchange", "hand_adjustment"]),
});
const turnStartedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("turn_started"),
  previousPlayerId: playerIdSchema,
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  phase: z.enum(["draw", "standby", "main1", "battle", "main2", "end"]),
});
const turnEndedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("turn_ended"),
  playerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
});
const gameFinishedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("game_finished"),
  outcome: z.enum(["win", "draw"]),
  winnerId: playerIdSchema.optional(),
  loserId: playerIdSchema.optional(),
  reason: z.enum(["life_points_zero", "deck_out"]),
});
/** Disambiguates effects containing multiple position actions, including skipped dependencies. */
export const positionActionPathSchema = z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).readonly();
const effectNotAppliedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("effect_not_applied"),
  statFailure: z.strictObject({ actionPath: positionActionPathSchema, card: cardReferenceSchema.optional(),
    zoneIndex: z.int().nonnegative().optional() }).optional(),
  positionActionPath: positionActionPathSchema.optional(),
  actionType: z.enum(["send_to_grave", "random_hand_discard", "selection", "special_summon", "ritual_summon", "fusion_summon_with_materials", "banish", "destroy", "modify_monster_stat", "grant_attacking_atk", "grant_direct_attack", "grant_destruction_protection", "grant_other_effect_immunity", "grant_spell_trap_immunity", "grant_double_attack", "lower_level", "raise_level", "grant_banish_on_leave", "set_level_from_die", "set_self_declared_attribute", "set_self_level_from_grave_target", "negate_monster_effects", "negate_activation", "negate_effect", "negate_card_effects", "negate_targeting_monster_effects", "place_counter", "equip_to_self", "equip_self_to_target", "remove_all_counters", "remove_source_counters", "gain_control", "exchange_control", "set_battle_position", "return_to_owner_hand", "return_to_owner_deck", "return_to_owner_graveyard", "continuous_spell", "continuous_trap", "equip_spell", "spell_effect", "monster_effect"]),
  targetId: z.number().int().nonnegative().optional(),
  reason: z.enum(["target_missing", "source_missing", "no_available_zone", "summon_not_allowed", "no_eligible_cards", "no_eligible_players", "targets_missing", "already_in_position", "source_location_mismatch", "condition_not_met"]),
});
const monsterStatExpiredDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_stat_expired"),
  card: cardReferenceSchema, playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  modifier: monsterStatModifierSchema,
}).refine(e => "source" in e.cause && e.cause.source === "rule" && (
  e.cause.rule === "phase_stat_expiry" && e.modifier.lifetime.type === "until_phase" &&
    e.cause.playerId === e.modifier.lifetime.playerId ||
  e.cause.rule === "complete_damage_step" && e.modifier.lifetime.type === "until_damage_step_end" ||
  e.cause.rule === "advance_damage_timing" && e.modifier.lifetime.type === "until_calculation_end" ||
  e.cause.rule === "turn_end_influence_expiry" && e.modifier.lifetime.type === "until_turn_end" &&
    e.cause.turnNumber === e.modifier.lifetime.turnNumber), "Stat expiry requires its actual responsibility");
// Replay checks the exact live final halves and any field ATK bonus during calculation.
function matchesCurrentSetting(amount: number, after: number, axis: "atk" | "def") {
  if (axis === "atk" && after > amount) return true;
  while (amount > after && amount > 1) amount = Math.round(amount / 2);
  return amount === after;
}
const directAttackPermissionDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("direct_attack_permission"),
  card: cardReferenceSchema, turnNumber: z.number().int().positive(), change: z.enum(["applied", "turn_ended"]),
});
const attackingAtkDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("attacking_atk"), delta: attackingAtkSchema,
});
const acquisitionDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_acquisition"),
  card: cardReferenceSchema, acquiredDefinitionId: cardDefinitionIdSchema, change: z.enum(["applied", "expired"]),
});
const attributeOverrideDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_attribute_override"),
  card: cardReferenceSchema, attribute: monsterAttributeSchema, change: z.enum(["applied", "turn_ended"]),
});
const levelChangedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_level_changed"),
  card: cardReferenceSchema, delta: levelGainSchema,
});
const destructionProtectionDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("destruction_protection"), change: z.enum(["applied", "consumed", "turn_ended"]),
});
const otherEffectImmunityDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("other_effect_immunity"),
});
const spellTrapImmunityDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("spell_trap_immunity"),
});
const attackLimitDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("attack_limit"), limit: z.int().nonnegative(),
});
const banishOnLeaveGrantedDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("banish_on_leave_granted"), change: z.literal("applied"),
});
const doubleAttackPermissionDraftSchema = directAttackPermissionDraftSchema.extend({
  type: z.literal("double_attack_permission"),
});
const spellTrapNegationDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, successfulResultID: effectResolutionResultIdSchema.optional(),
  type: z.literal("spell_trap_negation"), card: cardReferenceSchema,
  negation: targetNegationSchema, change: z.enum(["applied", "turn_ended"]),
});
const monsterNegationDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_negation"),
  successfulResultID: effectResolutionResultIdSchema.optional(),
  card: cardReferenceSchema, negation: targetNegationSchema,
  otherNegation: targetNegationSchema.optional(),
  change: z.enum(["applied", "turn_ended", "link_ended"]),
});
const monsterStatAppliedDraftSchema = z.strictObject({
  successfulResultID: effectResolutionResultIdSchema.optional(),
  ...eventDraftEnvelopeSchema, type: z.literal("monster_stat_applied"),
  card: cardReferenceSchema, playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative(),
  targetId: z.number().int().nonnegative().optional(), modifier: monsterStatModifierSchema,
  before: z.number().int().nonnegative(), after: z.number().int().nonnegative(),
  readValue: z.number().int().nonnegative(), replaced: z.array(statComponentReferenceSchema).readonly(),
}).refine(({ cause, modifier, before, after: visible, readValue, replaced }) => {
  // ATK settings can be doubled again during battle. Replay checks the live opponent.
  const after = modifier.axis === "atk" && modifier.operation !== "add" && visible === 2 * modifier.amount
    ? modifier.amount : visible;
  if (!("source" in cause) || cause.source !== "effect_resolution" || replaced.some(r => r.axis !== modifier.axis))
    return false;
  // A live maximum can immediately restore either axis. The host audit verifies the source.
  const matchesSetting = () => visible === before || matchesCurrentSetting(modifier.amount, after, modifier.axis);
  if (modifier.operation === "swap_current") return readValue === modifier.amount && matchesSetting();
  if (modifier.fromEffectSourceAtk || modifier.fromBattleOpponentAtk || modifier.fromControllerAtkSum || modifier.fromOtherMemberAtkSum || modifier.fromStatResult || modifier.otherAxis || modifier.readTargetId !== undefined) {
    if (Math.abs(modifier.amount) !== readValue) return false;
  } else if (!setsOriginal(modifier.operation) && readValue !== before) return false;
  // Original settings retain deltas. The replay checks both the prior base and resulting current stat.
  if (modifier.operation === "set_original") return true;
  if (modifier.operation === "double_current") return modifier.amount === readValue * 2 && matchesSetting();
  if (modifier.operation === "set_current") return matchesSetting();
  if (modifier.operation !== "add") return modifier.amount === Math.round(readValue / 2) &&
    (modifier.operation === "halve_original" || matchesSetting());
  // A zero floor or a final halving can reduce the visible change. The host
  // audit replays the live sources and checks the exact resulting value.
  if (modifier.axis === "atk" && before % 2 === 0 && after % 2 === 0) {
    const doubled = Math.max(0, before + 2 * modifier.amount);
    if (after === doubled || before === 0 && after <= doubled) return !replaced.length;
  }
  const limit = Math.max(0, before + modifier.amount);
  return !replaced.length && after >= Math.min(before, limit) && after <= Math.max(before, limit);
}, "Stat change requires an effect resolution and consistent values");
const countersRemovedDraftSchema = z.strictObject({
  successfulResultID: effectResolutionResultIdSchema.optional(),
  ...eventDraftEnvelopeSchema, ...removalFields, card: cardReferenceSchema, playerId: playerIdSchema,
}).refine(e => e.before - e.amount === e.after, "Counter removal must account for the exact decrease");
const countersPlacedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, ...placementFields, card: cardReferenceSchema, playerId: playerIdSchema,
  targetId: z.number().int().nonnegative().optional(),
}).refine(e => e.before + e.amount === e.after, "Counter placement must account for the exact increase");
const controlChangedSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, ...controlChangeFields,
  card: cardReferenceSchema, playerId: playerIdSchema,
  term: temporaryControlSchema.optional(),
}).refine(e => (e.reason === "exchange" || e.reason === "permanent") === !e.term, "Only temporary transfers have a return term");
const monsterRelocatedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema, type: z.literal("monster_relocated"),
  card: cardReferenceSchema, playerId: playerIdSchema,
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  fromZoneIndex: z.int().nonnegative(), toZoneIndex: z.int().nonnegative(),
});
const battlePositionChangedDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  handLimitLast: z.literal(true).optional(),
  type: z.literal("battle_position_changed"),
  suppressFlipTriggers: z.literal(true).optional(),
  successfulResultID: effectResolutionResultIdSchema.optional(),
  endedNegation: targetNegationSchema.optional(), clearedCounters: countersSchema.optional(),
  positionActionPath: positionActionPathSchema.optional(),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  from: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  to: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  reason: z.enum(["manual", "battle_flip", "defense_after_attack", "effect"]),
});
const attackDeclaredDraftSchema = z.strictObject({
  ...eventDraftEnvelopeSchema,
  type: z.literal("attack_declared"),
  targetHasXyzMaterials: z.literal(true).optional(),
  targetAtkHigher: z.literal(true).optional(),
  defenderSnapshot: defenderSnapshotSchema.optional(),
  attackOpportunityConsumed: z.literal(true).optional(),
  turnNumber: z.number().int().positive().optional(),
  attacker: cardReferenceSchema,
  playerId: playerIdSchema,
  zoneIndex: z.number().int().nonnegative(),
  target: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("monster"),
      presentation: z.enum(["face_up", "face_down"]).optional(),
      card: cardReferenceSchema,
      playerId: playerIdSchema,
      zoneIndex: z.number().int().nonnegative(),
    }),
    z.strictObject({ type: z.literal("player"), playerId: playerIdSchema }),
  ]),
});

const attackEventShape = { ...eventDraftEnvelopeSchema, declaration: timingEventReferenceSchema } as const;
const attackWindowClosedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_declaration_window_closed"), reason: z.enum(["passed", "chain_completed"]) });
const attackEligibilityLostDraftSchema = z.strictObject({ ...attackEventShape,
  successfulResultID: effectResolutionResultIdSchema.optional(),
  type: z.literal("attack_eligibility_lost"), attacker: cardObjectIdSchema,
  reason: z.enum(["attacker_left", "attacker_not_in_attack_position", "attack_negated"]) });
const damageEntryRequestedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_requested"), playerId: playerIdSchema });
const damageEntryCancelledDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_cancelled"), request: timingEventReferenceSchema, reason: z.literal("effect_activated") });
const damageEntryConfirmedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_entry_confirmed"), request: timingEventReferenceSchema, playerId: playerIdSchema });
const attackReplayRequiredDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_replay_required"), defenderSnapshot: defenderSnapshotSchema,
  currentDefenders: defenderSnapshotSchema, roundStart: timingEventReferenceSchema });
const attackReplayOpenedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_replay_selection_opened"), condition: timingEventReferenceSchema });
const attackReselectedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_target_reselected"), condition: timingEventReferenceSchema,
  targetHasXyzMaterials: z.literal(true).optional(),
  playerId: playerIdSchema, target: attackDeclaredDraftSchema.shape.target,
  defenderSnapshot: defenderSnapshotSchema });
const attackTerminatedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("attack_terminated"), reason: z.enum(["attacker_ineligible", "original_target_missing", "all_targets_protected", "direct_attack_blocked", "replay_declined", "battle_phase_ended"]) });

export { damageCombatantsSchema } from "./battle-combatants.js";
const damageTimingStartedDraftSchema = z.strictObject({ ...attackEventShape,
  type: z.literal("damage_timing_started"), timing: damageTimingSchema,
  combatants: damageCombatantsSchema.optional(),
}).refine(event => event.combatants === undefined || (event.timing === "start" || event.timing === "before_calculation" || event.timing === "calculation"), "Only explicit battle timings freeze combatants");
const damageTimingEndedDraftSchema = z.strictObject({ ...attackEventShape, type: z.literal("damage_timing_ended"), timing: damageTimingSchema });
const battleDamageCalculatedDraftSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_damage_calculated"), result: battleCalculationSchema.options[2] });
const battleCalculationSkippedDraftSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_damage_calculation_skipped"), reason: battleCalculationSchema.options[1].shape.reason });
const battleDestructionDeterminedDraftSchema = z.strictObject({ ...attackEventShape, type: z.literal("battle_destruction_determined"), object: pendingBattleDestructionSchema });

export const domainEventDraftSchema = z.discriminatedUnion("type", [
  damageTimingStartedDraftSchema,
  damageTimingEndedDraftSchema,
  battleDamageCalculatedDraftSchema,
  battleCalculationSkippedDraftSchema,
  battleDestructionDeterminedDraftSchema,

  attackWindowClosedDraftSchema,
  attackEligibilityLostDraftSchema,
  damageEntryRequestedDraftSchema,
  damageEntryCancelledDraftSchema,
  damageEntryConfirmedDraftSchema,
  attackTerminatedDraftSchema,
  attackReplayRequiredDraftSchema,
  attackReplayOpenedDraftSchema,
  attackReselectedDraftSchema,

  playerInfluenceAppliedDraftSchema,
  playerInfluenceRevokedDraftSchema,
  playerInfluenceExpiredDraftSchema,
  cardMovedDraftSchema,
  cardDrawnDraftSchema,
  equipChangedDraftSchema,
  cardDestroyedDraftSchema,
  monsterNormalSummonedDraftSchema,
  monsterSetDraftSchema,
  xyzMaterialAttachedDraftSchema,
  synchroMaterialsUsedDraftSchema,
  monsterSpecialSummonedDraftSchema,
  spellActivatedDraftSchema,
  spellEffectActivatedDraftSchema,
  trapActivatedDraftSchema,
  trapEffectActivatedDraftSchema,
  cardSetDraftSchema,
  monsterEffectActivatedDraftSchema,
  sourceEffectUsageConsumedDraftSchema,
  cardNameEffectUsageConsumedDraftSchema,
  cardActivationReservedDraftSchema,
  cardActivationConsumedDraftSchema,
  cardActivationReleasedDraftSchema,
  phaseTriggerUsageConsumedDraftSchema,
  sourceEffectUsageResetDraftSchema,
  targetSelectedDraftSchema,
  cardSelectedDraftSchema,
  cardsRevealedDraftSchema,
  playerSelectedDraftSchema,
  numberSelectedDraftSchema,
  dieRolledDraftSchema,
  deckShuffledDraftSchema,
  damageInflictedDraftSchema,
  lifePointsPaidDraftSchema,
  lifePointsRecoveredDraftSchema,
  priorityPassedDraftSchema,
  chainResponsePassedDraftSchema,
  chainStartedDraftSchema,
  chainAddedDraftSchema,
  chainResolutionStartedDraftSchema,
  chainResolvedDraftSchema,
  chainEffectNegatedDraftSchema,
  chainActivationNegatedDraftSchema,
  chainActivationSkippedDraftSchema,

  chainEndedDraftSchema,
  handAdjustmentWindowOpenedDraftSchema,
  handAdjustmentCompletedDraftSchema,
  progressionConfirmedDraftSchema,
  mandatoryPhaseActionWindowOpenedDraftSchema,
  mandatoryPhaseActionWindowConsumedDraftSchema,
  progressionCancelledDraftSchema,
  priorityChangedDraftSchema,
  quickTimingOpenedDraftSchema,
  quickTimingPassedDraftSchema,
  quickTimingClosedDraftSchema,
  triggerTimingOpenedDraftSchema,
  triggerTimingPassedDraftSchema,
  triggerTimingExhaustedDraftSchema,
  triggerTimingCompletedDraftSchema,
  battleStepStartedDraftSchema,
  battleStepEndedDraftSchema,
  phaseStartedDraftSchema,
  phaseEndedDraftSchema,
  phaseSkippedDraftSchema,
  phaseAutomaticProcessedDraftSchema,
  turnStartedDraftSchema,
  turnEndedDraftSchema,
  gameFinishedDraftSchema,
  effectNotAppliedDraftSchema,
  monsterStatExpiredDraftSchema,
  directAttackPermissionDraftSchema,
  attackingAtkDraftSchema,
  acquisitionDraftSchema,
  attributeOverrideDraftSchema,
  levelChangedDraftSchema,
  destructionProtectionDraftSchema,
  otherEffectImmunityDraftSchema,
  spellTrapImmunityDraftSchema,
  attackLimitDraftSchema,
  banishOnLeaveGrantedDraftSchema,
  doubleAttackPermissionDraftSchema,
  spellTrapNegationDraftSchema,
  monsterNegationDraftSchema,
  monsterStatAppliedDraftSchema,
  countersRemovedDraftSchema,
  countersPlacedDraftSchema,
  controlChangedSchema,
  monsterRelocatedDraftSchema,
  battlePositionChangedDraftSchema,
  attackDeclaredDraftSchema,
]);

const eventIdSchema = z.number().int().nonnegative();

export const domainEventSchema = z.discriminatedUnion("type", [
  damageTimingStartedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  damageTimingEndedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  battleDamageCalculatedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  battleCalculationSkippedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  battleDestructionDeterminedDraftSchema.safeExtend({ eventId: eventIdSchema }),

  attackWindowClosedDraftSchema.extend({ eventId: eventIdSchema }),
  attackEligibilityLostDraftSchema.extend({ eventId: eventIdSchema }),
  damageEntryRequestedDraftSchema.extend({ eventId: eventIdSchema }),
  damageEntryCancelledDraftSchema.extend({ eventId: eventIdSchema }),
  damageEntryConfirmedDraftSchema.extend({ eventId: eventIdSchema }),
  attackTerminatedDraftSchema.extend({ eventId: eventIdSchema }),
  attackReplayRequiredDraftSchema.extend({ eventId: eventIdSchema }),
  attackReplayOpenedDraftSchema.extend({ eventId: eventIdSchema }),
  attackReselectedDraftSchema.extend({ eventId: eventIdSchema }),

  playerInfluenceAppliedDraftSchema.safeExtend({ eventId: eventIdSchema, influence: playerInfluenceStateSchema }),
  playerInfluenceRevokedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  playerInfluenceExpiredDraftSchema.safeExtend({ eventId: eventIdSchema }),
  cardMovedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  cardDrawnDraftSchema.extend({ eventId: eventIdSchema }),
  equipChangedDraftSchema.extend({ eventId: eventIdSchema }),
  cardDestroyedDraftSchema.extend({ eventId: eventIdSchema }),
  monsterNormalSummonedDraftSchema.extend({ eventId: eventIdSchema }),
  monsterSetDraftSchema.extend({ eventId: eventIdSchema }),
  xyzMaterialAttachedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  synchroMaterialsUsedDraftSchema.extend({ eventId: eventIdSchema }),
  monsterSpecialSummonedDraftSchema.extend({ eventId: eventIdSchema }),
  spellActivatedDraftSchema.extend({ eventId: eventIdSchema }),
  spellEffectActivatedDraftSchema.extend({ eventId: eventIdSchema }),
  trapActivatedDraftSchema.extend({ eventId: eventIdSchema }),
  trapEffectActivatedDraftSchema.extend({ eventId: eventIdSchema }),
  cardSetDraftSchema.extend({ eventId: eventIdSchema }),
  monsterEffectActivatedDraftSchema.extend({ eventId: eventIdSchema }),
  sourceEffectUsageConsumedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  cardNameEffectUsageConsumedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  cardActivationReservedDraftSchema.safeExtend({ eventId: eventIdSchema, activation: chainReferenceSchema }),
  cardActivationConsumedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  cardActivationReleasedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  phaseTriggerUsageConsumedDraftSchema.extend({ eventId: eventIdSchema }),
  sourceEffectUsageResetDraftSchema.extend({ eventId: eventIdSchema }),
  targetSelectedDraftSchema.extend({ eventId: eventIdSchema }),
  cardSelectedDraftSchema.extend({ eventId: eventIdSchema }),
  cardsRevealedDraftSchema.extend({ eventId: eventIdSchema }),
  playerSelectedDraftSchema.extend({ eventId: eventIdSchema }),
  numberSelectedDraftSchema.extend({ eventId: eventIdSchema }),
  dieRolledDraftSchema.extend({ eventId: eventIdSchema }),
  deckShuffledDraftSchema.safeExtend({ eventId: eventIdSchema }),
  damageInflictedDraftSchema.extend({ eventId: eventIdSchema }),
  lifePointsPaidDraftSchema.safeExtend({ eventId: eventIdSchema }),
  lifePointsRecoveredDraftSchema.extend({ eventId: eventIdSchema }),
  priorityPassedDraftSchema.extend({ eventId: eventIdSchema }),
  chainResponsePassedDraftSchema.extend({ eventId: eventIdSchema }),
  chainStartedDraftSchema.extend({ eventId: eventIdSchema }),
  chainAddedDraftSchema.extend({ eventId: eventIdSchema }),
  chainResolutionStartedDraftSchema.extend({ eventId: eventIdSchema }),
  chainResolvedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  chainEffectNegatedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  chainActivationNegatedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  chainActivationSkippedDraftSchema.safeExtend({ eventId: eventIdSchema }),

  chainEndedDraftSchema.extend({ eventId: eventIdSchema }),
  handAdjustmentWindowOpenedDraftSchema.extend({ eventId: eventIdSchema }),
  handAdjustmentCompletedDraftSchema.extend({ eventId: eventIdSchema }),
  progressionConfirmedDraftSchema.extend({ eventId: eventIdSchema }),
  mandatoryPhaseActionWindowOpenedDraftSchema.extend({ eventId: eventIdSchema }),
  mandatoryPhaseActionWindowConsumedDraftSchema.extend({ eventId: eventIdSchema }),
  progressionCancelledDraftSchema.extend({ eventId: eventIdSchema }),
  priorityChangedDraftSchema.extend({ eventId: eventIdSchema }),
  quickTimingOpenedDraftSchema.extend({ eventId: eventIdSchema }),
  quickTimingPassedDraftSchema.extend({ eventId: eventIdSchema }),
  quickTimingClosedDraftSchema.extend({ eventId: eventIdSchema }),
  triggerTimingOpenedDraftSchema.extend({ eventId: eventIdSchema }),
  triggerTimingPassedDraftSchema.extend({ eventId: eventIdSchema }),
  triggerTimingExhaustedDraftSchema.extend({ eventId: eventIdSchema }),
  triggerTimingCompletedDraftSchema.extend({ eventId: eventIdSchema }),
  battleStepStartedDraftSchema.extend({ eventId: eventIdSchema }),
  battleStepEndedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  phaseStartedDraftSchema.extend({ eventId: eventIdSchema }),
  phaseEndedDraftSchema.extend({ eventId: eventIdSchema }),
  phaseSkippedDraftSchema.extend({ eventId: eventIdSchema }),
  phaseAutomaticProcessedDraftSchema.extend({ eventId: eventIdSchema }),
  turnStartedDraftSchema.extend({ eventId: eventIdSchema }),
  turnEndedDraftSchema.extend({ eventId: eventIdSchema }),
  gameFinishedDraftSchema.extend({ eventId: eventIdSchema }),
  effectNotAppliedDraftSchema.extend({ eventId: eventIdSchema }),
  monsterStatExpiredDraftSchema.safeExtend({ eventId: eventIdSchema }),
  directAttackPermissionDraftSchema.safeExtend({ eventId: eventIdSchema }),
  attackingAtkDraftSchema.safeExtend({ eventId: eventIdSchema }),
  acquisitionDraftSchema.safeExtend({ eventId: eventIdSchema }),
  attributeOverrideDraftSchema.safeExtend({ eventId: eventIdSchema }),
  levelChangedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  destructionProtectionDraftSchema.safeExtend({ eventId: eventIdSchema }),
  otherEffectImmunityDraftSchema.safeExtend({ eventId: eventIdSchema }),
  spellTrapImmunityDraftSchema.safeExtend({ eventId: eventIdSchema }),
  attackLimitDraftSchema.safeExtend({ eventId: eventIdSchema }),
  banishOnLeaveGrantedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  doubleAttackPermissionDraftSchema.safeExtend({ eventId: eventIdSchema }),
  spellTrapNegationDraftSchema.safeExtend({ eventId: eventIdSchema }),
  monsterNegationDraftSchema.safeExtend({ eventId: eventIdSchema }),
  monsterStatAppliedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  countersRemovedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  countersPlacedDraftSchema.safeExtend({ eventId: eventIdSchema }),
  controlChangedSchema.safeExtend({ eventId: eventIdSchema }),
  monsterRelocatedDraftSchema.extend({ eventId: eventIdSchema }),
  battlePositionChangedDraftSchema.extend({ eventId: eventIdSchema }),
  attackDeclaredDraftSchema.extend({ eventId: eventIdSchema }),
]);

// Authority only. Track each event's producer independently of the grouping
// decision. A rule consequence attached to the same group has no action path.
const actionPathsSchema = z.array(z.tuple([
  z.number().int().nonnegative(), z.number().int().nonnegative(),
]).readonly().nullable()).min(1).readonly();
// A single action may emit several batches or none.
const simultaneousSchema = z.strictObject({
  segmentIndex: z.number().int().nonnegative(),
  runs: z.array(z.strictObject({
    actionIndex: z.number().int().nonnegative(),
    count: z.number().int().positive(),
  })).min(1).readonly(),
});

type EventGroupShape<Event extends z.ZodType> = {
  actionPaths: z.ZodOptional<typeof actionPathsSchema>;
  simultaneous: z.ZodOptional<typeof simultaneousSchema>;
  events: z.ZodReadonly<z.ZodArray<Event>>;
};

export const eventGroupDraftSchema: z.ZodObject<EventGroupShape<typeof domainEventDraftSchema>, z.core.$strict> = z.strictObject({
  actionPaths: actionPathsSchema.optional(),
  simultaneous: simultaneousSchema.optional(),
  events: z.array(domainEventDraftSchema).min(1).readonly(),
});
export const timingBoundaryReasonSchema = z.enum([
  "setup_initial_shuffle_completed",
  "setup_initial_draw_completed",
  "turn_started",
  "phase_started",
  "phase_automatic_processing_step_completed",
  "phase_automatic_processing_completed",
  "priority_passed",
  "phase_transition_completed",
  "battle_step_transition_completed",
  "turn_ended",
  "action_completed",
  "field_replacement_completed",
  "synchro_materials_completed",
  "xyz_materials_completed",
  "summon_completed",
  "battle_completed",
  "damage_timing_transition_completed",
  "damage_calculation_completed",
  "battle_destruction_movement_completed",
  "defense_after_attack_completed",
  "attack_declared",
  "attack_response_completed",
  "attack_target_reselected",
  "attack_replay_declined",
  "damage_entry_requested",
  "effect_activated",
  "trigger_timing_advanced",
  "effect_resolution_step_completed",
  "effect_resolution_segment_completed",
  "effect_resolution_completed",
]);

type TimingPointShape<Group extends z.ZodType> = {
  closedBy: typeof timingBoundaryReasonSchema;
  eventGroups: z.ZodReadonly<z.ZodArray<Group>>;
};

export const timingPointDraftSchema: z.ZodObject<TimingPointShape<typeof eventGroupDraftSchema>, z.core.$strict> = z.strictObject({
  closedBy: timingBoundaryReasonSchema,
  eventGroups: z.array(eventGroupDraftSchema).min(1).readonly(),
});

export const eventGroupSchema: z.ZodObject<EventGroupShape<typeof domainEventSchema> & {
  eventGroupId: z.ZodNumber;
}, z.core.$strict> = z.strictObject({
  /** Zero-based position within the containing timing point. */
  eventGroupId: z.number().int().nonnegative(),
  actionPaths: actionPathsSchema.optional(),
  simultaneous: simultaneousSchema.optional(),
  events: z.array(domainEventSchema).min(1).readonly(),
});
export const timingPointSchema: z.ZodObject<TimingPointShape<typeof eventGroupSchema> & {
  timingPointId: z.ZodNumber;
}, z.core.$strict> = z.strictObject({
  /** Monotonically increasing position within one game timeline. */
  timingPointId: z.number().int().nonnegative(),
  closedBy: timingBoundaryReasonSchema,
  eventGroups: z.array(eventGroupSchema).min(1).readonly(),
});

export const gameTimelineSchema: z.ZodObject<{
  schemaVersion: z.ZodLiteral<4>;
  timingPoints: z.ZodReadonly<z.ZodArray<typeof timingPointSchema>>;
}, z.core.$strict> = z.strictObject({
  schemaVersion: z.literal(4),
  timingPoints: z.array(timingPointSchema).readonly(),
}).superRefine((timeline, context) => {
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

export type CardEventReference = z.infer<typeof cardReferenceSchema>;
export type CardEventLocation = z.infer<typeof cardLocationSchema>;
export type CardEventDisclosure = z.infer<typeof cardEventDisclosureSchema>;
export type EventCause = z.infer<typeof eventCauseSchema>;
export type DomainEventDraft = z.infer<typeof domainEventDraftSchema>;
export type EventGroupDraft = z.infer<typeof eventGroupDraftSchema>;
export type TimingBoundaryReason = z.infer<typeof timingBoundaryReasonSchema>;
export type TimingPointDraft = z.infer<typeof timingPointDraftSchema>;
export type DomainEvent = z.infer<typeof domainEventSchema>;
export type EventGroup = z.infer<typeof eventGroupSchema>;
export type TimingPoint = z.infer<typeof timingPointSchema>;
export type GameTimeline = z.infer<typeof gameTimelineSchema>;

export interface OperationResult<Value> {
  readonly value: Value;
  readonly eventGroups: readonly EventGroupDraft[];
  readonly deckAccess?: DeckAccessResult;
}

export interface TimelineTransitionResult<Value> {
  readonly value: Value;
  readonly timingPoints: readonly TimingPointDraft[];
}

export function flattenTimeline(timeline: GameTimeline): readonly DomainEvent[] {
  return timeline.timingPoints.flatMap((point) =>
    point.eventGroups.flatMap((group) => group.events)
  );
}

export function eventsAtTimingPoint(
  timeline: GameTimeline,
  timingPointId: number,
): readonly DomainEvent[] {
  const point = timeline.timingPoints.find(
    (candidate) => candidate.timingPointId === timingPointId,
  );
  return point?.eventGroups.flatMap((group) => group.events) ?? [];
}

export function eventsInGroup(
  timeline: GameTimeline,
  timingPointId: number,
  eventGroupId: number,
): readonly DomainEvent[] {
  const point = timeline.timingPoints.find(
    (candidate) => candidate.timingPointId === timingPointId,
  );
  return point?.eventGroups.find(
    (candidate) => candidate.eventGroupId === eventGroupId,
  )?.events ?? [];
}

export function appendTimingPoints(
  timeline: GameTimeline,
  timingPoints: readonly TimingPoint[],
  options?: ExecutionOptions,
): GameTimeline {
  const result: GameTimeline = {
    schemaVersion: timeline.schemaVersion,
    timingPoints: [...timeline.timingPoints, ...timingPoints],
  };
  return options?.fullValidation ? gameTimelineSchema.parse(result) : result;
}
