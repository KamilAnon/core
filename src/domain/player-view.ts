import { monsterAttributeSchema } from "./monster-attribute.js";
import { attackingAtkSchema } from "./monster-stat.js";
import { effectIdentitySchema } from "./effect-id.js";
import { levelGainSchema } from "./monster-properties.js";
import { targetNegationSchema } from "./target-negation.js";
import { fieldNegationSchema } from "./chain.js";
import { controlTermSchema } from "./temporary-control.js";
import { counterNegationSchema } from "./card-counters.js";
import { countersSchema } from "./card-counters.js";
import { spellSpeedSchema } from "./spell-speed.js";
import { damageViewSchema } from "./damage-view.js";
import { timingEventReferenceSchema } from "./event-reference.js";
import { battleStepSchema } from "./battle-step.js";
import { playerInfluenceViewSchema } from "./player-influence-view.js";
import { z } from "zod";

import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { playerIdSchema } from "./input.js";
import { banishReasonSchema } from "./banish.js";
import { gameOptionsSchema } from "./game-options.js";

const cardInstanceIdSchema = z.string().min(1);

/** A card whose authority identity may be disclosed to the viewer. */
export const visibleCardSchema = z.strictObject({
  visibility: z.literal("visible"),
  instanceId: cardInstanceIdSchema,
  definitionId: cardDefinitionIdSchema,
  currentNameId: cardDefinitionIdSchema.optional(),
  ownerId: playerIdSchema,
});

export const actionVisibleCardSchema = visibleCardSchema.extend({
  location: z.strictObject({
    playerId: playerIdSchema,
    zone: z.enum(["deck", "extra_deck", "hand", "monster_zone", "spell_trap_zone", "field_zone", "graveyard", "banished"]),
  }),
});

/** An occupied card slot with no stable identity or owner information. */
export const hiddenCardSlotSchema = z.strictObject({
  visibility: z.literal("hidden"),
});

/** A hidden ordered zone represented only by its publicly observable size. */
export const hiddenZoneSummarySchema = z.strictObject({
  count: z.number().int().nonnegative(),
});

const publicMaterials = z.array(visibleCardSchema).min(1).readonly().optional();

export const visibleMonsterCardSchema = visibleCardSchema.extend({
  targetNegation: targetNegationSchema.optional(),
  manualPositionLocked: z.literal(true).optional(),
  temporaryControl: controlTermSchema.optional(),
  xyzMaterials: publicMaterials,
  counters: countersSchema.optional(),
  counterGuards: countersSchema.optional(),
  turnAttribute: monsterAttributeSchema.optional(),
  levelGain: levelGainSchema.optional(),
  banishOnLeave: z.union([z.literal(true), z.literal("this_turn")]).optional(),
  cannotAttack: z.literal(true).optional(),
  attackingAtkThisTurn: attackingAtkSchema.optional(),
  directAttackThisTurn: z.literal(true).optional(),
  otherEffectImmunity: z.literal(true).optional(),
  spellTrapImmunity: z.literal(true).optional(),
  attackLimitThisTurn: z.int().nonnegative().optional(),
  doubleAttackThisTurn: z.literal(true).optional(),
  destructionProtectionThisTurn: z.literal(true).optional(),
  battleProtectionUsedThisTurn: z.literal(true).optional(),
  token: z.literal(true).optional(),
  cannotTributeForNormalSummon: z.literal(true).optional(),
  endPhaseDamagePlayer: z.union([z.literal(0), z.literal(1)]).optional(),
  endPhaseTargetDestructions: z.number().int().positive().optional(),
  endPhaseDeckBatch: z.string().min(1).optional(),
  endPhaseBatch: z.string().min(1).optional(),
  endPhaseDestruction: z.number().int().nonnegative().optional(),
  currentAtk: z.number().int().nonnegative().optional(),
  currentDef: z.number().int().nonnegative().optional(),
  geminiSummoned: z.literal(true).optional(),
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
});

export const hiddenMonsterSlotSchema = hiddenCardSlotSchema.extend({
  manualPositionLocked: z.literal(true).optional(),
  temporaryControl: controlTermSchema.optional(),
  xyzMaterials: publicMaterials,
  position: z.literal("face_down_defense"),
});

export const publicMonsterZoneSlotSchema = z.union([
  z.null(),
  visibleMonsterCardSchema,
  hiddenMonsterSlotSchema,
]);

export const publicSpellTrapZoneSlotSchema = z.union([
  z.null(),
  visibleCardSchema.extend({ presentation: z.enum(["face_up", "face_down"]),
    targetNegation: targetNegationSchema.optional(),
    declaredNameId: cardDefinitionIdSchema.optional(),
    counters: countersSchema.optional(),
    counterGuards: countersSchema.optional(),
    banishOnLeave: z.union([z.literal(true), z.literal("this_turn")]).optional(),
    opponentTurnsRemaining: z.int().nonnegative().optional(),
    currentPendulumScale: z.number().int().nonnegative().optional(),
    pendulumZone: z.enum(["pending", "resolved"]).optional(),
    equippedTo: z.strictObject({ playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative() }).optional(),
  }),
  hiddenCardSlotSchema.extend({ presentation: z.literal("face_down") }),
]);

export const privateHandSchema = z.array(visibleCardSchema).readonly();
export const publicMonsterZoneSchema = z.array(publicMonsterZoneSlotSchema).readonly();
export const publicSpellTrapZoneSchema = z.array(publicSpellTrapZoneSlotSchema).readonly();
export const publicFieldZoneSchema = publicSpellTrapZoneSlotSchema;
export const publicGraveyardSchema = z.array(visibleCardSchema).readonly();
export const publicBanishedCardSchema = z.union([
  visibleCardSchema.extend({
    presentation: z.enum(["face_up", "face_down"]),
    banishReason: banishReasonSchema,
  }),
  hiddenCardSlotSchema.extend({
    presentation: z.literal("face_down"),
    banishReason: banishReasonSchema,
  }),
]);
export const publicBanishedCardsSchema = z.array(publicBanishedCardSchema).readonly();
export const publicExtraDeckCardSchema = z.union([
  visibleCardSchema.extend({ presentation: z.enum(["face_up", "face_down"]) }),
  hiddenCardSlotSchema.extend({ presentation: z.literal("face_down") }),
]);
export const publicExtraDeckSchema = z.array(publicExtraDeckCardSchema).readonly();

export const playerViewPlayerSchema = z.strictObject({
  currentInfluences: z.array(playerInfluenceViewSchema).default([]).readonly(),
  extraDeckSpecialSummonAllowed: z.boolean().default(true),
  id: playerIdSchema,
  lifePoints: z.number().int(),
  deck: hiddenZoneSummarySchema,
  extraDeck: publicExtraDeckSchema,
  hand: hiddenZoneSummarySchema,
  monsterZone: publicMonsterZoneSchema,
  extraMonster: z.strictObject({
    slot: z.enum(["A", "B"]),
    monster: z.union([visibleMonsterCardSchema, hiddenMonsterSlotSchema]),
    other: z.union([visibleMonsterCardSchema, hiddenMonsterSlotSchema]).optional(),
  }).optional(),
  spellTrapZone: publicSpellTrapZoneSchema,
  fieldZone: publicFieldZoneSchema.optional(),
  graveyard: publicGraveyardSchema,
  banishedCards: publicBanishedCardsSchema,
});

const playerViewPlayersSchema = z.strictObject({
  0: playerViewPlayerSchema,
  1: playerViewPlayerSchema,
});

const viewerPrivateStateSchema = z.strictObject({
  playerId: playerIdSchema,
  hand: privateHandSchema,
});

export const publicChainLifecycleSchema = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal("chain_building"),
    sequenceId: z.string().min(1),
    chains: z.array(z.strictObject({
      chainNumber: z.number().int().positive(),
      activatingPlayerId: playerIdSchema,
      spellSpeed: spellSpeedSchema,
      sourceCard: visibleCardSchema,
      effectIdentity: effectIdentitySchema.optional(),
      resolutionStatus: z.literal("pending"),
    })).min(1).readonly(),
    currentResponderId: playerIdSchema,
  }),
  z.strictObject({
    status: z.literal("chain_resolving"),
    sequenceId: z.string().min(1),
    chains: z.array(z.strictObject({
      chainNumber: z.number().int().positive(),
      activatingPlayerId: playerIdSchema,
      spellSpeed: spellSpeedSchema,
      sourceCard: visibleCardSchema,
      effectIdentity: effectIdentitySchema.optional(),
      resolutionStatus: z.enum(["pending", "applied", "not_applied", "effect_negated", "activation_negated"]),
      activationNegation: z.strictObject({ sourceChainNumber: z.number().int().positive() }).optional(),
      counterNegation: counterNegationSchema.optional(),
      fieldNegation: fieldNegationSchema.optional(),
      targetNegation: targetNegationSchema.optional(),
      effectNegation: z.strictObject({ sourceChainNumber: z.number().int().positive() }).optional(),
    })).min(1).readonly(),
    currentChainNumber: z.number().int().positive(),
  }),
]);

const playerViewCommonShape = {
  schemaVersion: z.literal(1),
  viewerId: playerIdSchema,
  ruleset: z.strictObject({
    id: z.string().min(1),
    version: z.number().int().positive(),
  }),
  gameOptions: gameOptionsSchema,
  players: playerViewPlayersSchema,
  private: viewerPrivateStateSchema,
  completedActionCount: z.number().int().nonnegative(),
} as const;

const playingPlayerViewSchema = z.strictObject({
  ...playerViewCommonShape,
  status: z.literal("playing"),
  activePlayerId: playerIdSchema,
  priorityPlayerId: playerIdSchema,
  pendingProgression: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
  turnNumber: z.number().int().positive(),
  phase: z.enum(["draw", "standby", "main1", "battle", "main2", "end"]),
  battleStep: battleStepSchema.nullable().default(null),
  phaseLifecycle: z.enum(["automatic", "open"]),
  damage: damageViewSchema.nullable().optional(),
  attack: z.strictObject({
    stage: z.enum(["declaration_response", "continuing", "replay_selection", "damage_confirmation"]),
    declaration: timingEventReferenceSchema,
    request: timingEventReferenceSchema.optional(),
    attackingPlayerId: playerIdSchema,
    currentResponderId: playerIdSchema,
    attackerZoneIndex: z.number().int().nonnegative().nullable(),
    target: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("player"), playerId: playerIdSchema }),
      z.strictObject({ type: z.literal("monster"), playerId: playerIdSchema, zoneIndex: z.number().int().nonnegative().nullable() }),
    ]),
    eligibilityLost: z.boolean(),
    replayRequired: z.boolean().optional(),
  }).nullable().optional(),
  confirmedOpponentHand: z.array(visibleCardSchema).readonly().optional(),
  revealedDeckCards: z.array(visibleCardSchema).min(1).readonly().optional(),
  exchangeSources: z.array(z.strictObject({ playerId: playerIdSchema, zoneIndex: z.int().nonnegative() })).length(2).readonly().optional(),
  choosingBanishedReturns: z.literal(true).optional(),
  choosingTurnEndReturns: z.literal(true).optional(),
  handAdjustment: z.strictObject({
    stage: z.enum(["selection", "first_trigger", "chain", "recheck"]),
    discardCount: z.number().int().nonnegative(),
    initial: z.boolean(),
  }).nullable().optional(),
  mandatoryPhaseActionWindow: z.strictObject({
    battleStep: battleStepSchema.optional(),
    progression: z.enum(["next_phase", "end_turn", "next_battle_step"]),
    responsiblePlayerId: playerIdSchema,
    stage: z.enum(["turn_player_handoff", "responsible_action"]),
    resume: z.enum(["open_phase", "open_battle_step"]),
  }).nullable().optional(),
  pendingSummon: z.union([z.strictObject({
    method: z.literal("pendulum_summon"), playerId: playerIdSchema,
    additionalPendulum: z.literal(true).optional(),
    members: z.array(z.strictObject({ definitionId: cardDefinitionIdSchema, zoneIndex: z.number().int().nonnegative(),
      position: z.enum(["attack", "face_up_defense"]) })).min(1).max(6).readonly(),
  }), z.strictObject({
    method: z.enum(["normal", "flip", "special_summon_monster", "link_summon", "contact_summon", "synchro_summon", "xyz_summon"]),
    definitionId: cardDefinitionIdSchema,
    zoneIndex: z.number().int().nonnegative(),
    playerId: playerIdSchema,
  })]).optional(),
  quickTiming: z.strictObject({
    status: z.literal("post_action"),
    sourceTimingPointIds: z.array(z.number().int().nonnegative()).min(1).readonly(),
    currentResponderId: playerIdSchema,
  }).nullable().optional(),
  triggerTiming: z.strictObject({
    layer: z.enum([
      "turn_player_mandatory", "non_turn_player_mandatory",
      "turn_player_optional", "non_turn_player_optional", "hidden_optional",
    ]),
    currentPlayerId: playerIdSchema,
    pendingTriggerEligibilityId: z.string().min(1).nullable(),
  }).nullable().optional(),
  chain: publicChainLifecycleSchema.nullable().optional(),
}).refine(view => view.damage == null || view.battleStep === "damage", "Damage view requires current damage position").refine(view => (view.phase === "battle") === (view.battleStep !== null) &&
  (view.mandatoryPhaseActionWindow == null ||
   (view.mandatoryPhaseActionWindow.battleStep ?? null) === view.battleStep),
  "Player battle position and obligation context must agree");

const finishedPlayerViewSchema = z.strictObject({
  ...playerViewCommonShape,
  status: z.literal("finished"),
  result: z.discriminatedUnion("outcome", [
    z.strictObject({
      outcome: z.literal("win"),
      winnerId: playerIdSchema,
      loserId: playerIdSchema,
      reason: z.enum(["life_points_zero", "deck_out"]),
    }),
    z.strictObject({
      outcome: z.literal("draw"),
      reason: z.enum(["life_points_zero", "deck_out"]),
    }),
  ]),
});

/** A schema-validated, viewer-specific projection. Never accepted as authority state. */
export const playerViewSchema = z.discriminatedUnion("status", [
  playingPlayerViewSchema,
  finishedPlayerViewSchema,
]).readonly().superRefine((view, context) => {
  if (view.private.playerId !== view.viewerId) {
    context.addIssue({
      code: "custom",
      message: "Private state must belong to the viewer",
      path: ["private", "playerId"],
    });
  }
  if (view.players[0].id !== 0 || view.players[1].id !== 1) {
    context.addIssue({
      code: "custom",
      message: "Player view entries must match their record keys",
      path: ["players"],
    });
  }
});

export type VisibleCard = z.infer<typeof visibleCardSchema>;
export type HiddenCardSlot = z.infer<typeof hiddenCardSlotSchema>;
export type HiddenZoneSummary = z.infer<typeof hiddenZoneSummarySchema>;
export type VisibleMonsterCard = z.infer<typeof visibleMonsterCardSchema>;
export type HiddenMonsterSlot = z.infer<typeof hiddenMonsterSlotSchema>;
export type PublicMonsterZoneSlot = z.infer<typeof publicMonsterZoneSlotSchema>;
export type PublicSpellTrapZoneSlot = z.infer<typeof publicSpellTrapZoneSlotSchema>;
export type PublicBanishedCard = z.infer<typeof publicBanishedCardSchema>;
export type PublicExtraDeckCard = z.infer<typeof publicExtraDeckCardSchema>;
export type PlayerViewPlayer = z.infer<typeof playerViewPlayerSchema>;
type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer Item)[]
    ? readonly DeepReadonly<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
      : T;

export type PlayerView = DeepReadonly<z.infer<typeof playerViewSchema>>;
