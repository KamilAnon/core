import { monsterAttributeSchema } from "./monster-attribute.js";
import { effectResolutionCauseSchema } from "./timeline.js";
import { specialSummonSourceSchema, summonAttackBanSchema, levelGainSchema } from "./monster-properties.js";
import { targetNegationSchema } from "./target-negation.js";
import { temporaryControlSchema } from "./temporary-control.js";
import { counterCount, counterTypeSchema, countersSchema, validCounterGuards } from "./card-counters.js";
import { attackingAtkSchema, monsterStatModifierSchema, statEquipmentSchema } from "./monster-stat.js";
import { equipRelationSchema, faceUpEquipSource, hasFaceUpEquipMonster } from "./equip.js";
import { assertDamageStateBindings } from "./damage-state-contract.js";
import { attackContextSchema } from "./attack-context.js";
import { battleStepSchema, battleContinuationSchema } from "./battle-step.js";
import { influenceEndTurn, matchesInfluenceRecipient, playerInfluenceStateSchema } from "./influence.js";
import { z } from "zod";
import { cardNameCardActivationTurnUsageSchema } from "./card-activation-usage.js";

import { isSameCardObject, cardObjectIdSchema, cardInstanceIdSchema, zoneVersionSchema } from "./card-object.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { chainLifecycleSchema, fieldNegationSchema } from "./chain.js";
import { playerIdSchema, returnBanishedInputSchema, returnControlInputSchema } from "./input.js";
import { pendingEffectResolutionSchema } from "./pending-effect.js";
import { postActionQuickTimingSchema } from "./quick-timing.js";
import { randomStateSchema } from "./random-state.js";
import { rulesetPhaseSchema } from "./ruleset.js";
import { locateMonsterObject, monsterLayoutError } from "./monster-zones.js";
import { matchesLifePointResult, type Players, type GameState } from "./state.js";
import { triggerProcessingScopeSchema, triggerTimingSchema } from "./trigger.js";
import { banishReasonSchema } from "./banish.js";
import { gameOptionsSchema } from "./game-options.js";
import { immediateTributeSchema, normalSummonProvenanceSchema } from "./normal-summon.js";
import { effectIdSchema } from "./effect-id.js";

export const cardInstanceSchema = z.strictObject({
  instanceId: cardInstanceIdSchema,
  zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema,
  currentNameId: cardDefinitionIdSchema.optional(),
  ownerId: playerIdSchema,
  properlySummonedBy: z.enum(["link_summon", "contact_summon", "fusion_summon", "ritual_summon", "synchro_summon", "xyz_summon"]).optional(),
});
export const monsterInstanceSchema = cardInstanceSchema.extend({
  counterSubstitutionTurn: z.number().int().positive().optional(),
  counters: countersSchema.optional(),
  counterGuards: countersSchema.optional(),
  xyzMaterials: z.array(cardInstanceSchema).min(1).readonly().optional(),
  fieldStatCycle: z.number().int().positive().optional(),
  turnAttribute: monsterAttributeSchema.optional(),
  levelGain: levelGainSchema.optional(),
  counterLevelChanges: z.array(z.strictObject({
    counterType: counterTypeSchema, delta: levelGainSchema, turnLevelGain: levelGainSchema.optional(),
  })).min(1).readonly().optional(),
  acquiredDefinitionId: cardDefinitionIdSchema.optional(),
  turnLevelGain: levelGainSchema.optional(),
  banishOnLeave: z.union([z.literal(true), z.literal("this_turn")]).optional(),
  cannotAttack: summonAttackBanSchema.optional(),
  attackingAtkThisTurn: attackingAtkSchema.optional(),
  directAttackThisTurn: z.literal(true).optional(),
  otherEffectImmunity: z.literal(true).optional(),
  summonProtection: z.strictObject({
    playerId: playerIdSchema, target: cardObjectIdSchema, source: cardInstanceSchema,
  }).optional(),
  deckSummonSources: z.array(cardObjectIdSchema).min(1).readonly().optional(),
  spellTrapImmunity: cardObjectIdSchema.optional(),
  attackLimitThisTurn: z.int().nonnegative().optional(),
  doubleAttackThisTurn: z.literal(true).optional(),
  destructionProtectionThisTurn: z.literal(true).optional(),
  battleProtectionUsedThisTurn: z.literal(true).optional(),
  targetNegation: targetNegationSchema.optional(),
  manualPositionStart: z.strictObject({
    summons: z.int().nonnegative(), attacks: z.int().nonnegative(), changes: z.int().nonnegative(),
  }).optional(),
  manualPositionLocked: z.literal(true).optional(),
  temporaryControl: temporaryControlSchema.optional(),
  token: z.literal(true).optional(),
  noTributeSummonOnCreationTurn: z.literal(true).optional(),
  endPhaseDamagePlayer: z.union([z.literal(0), z.literal(1)]).optional(),
  endPhaseTargetDestructions: z.number().int().positive().optional(),
  endPhaseDeckBatch: z.string().min(1).optional(),
  endPhaseBatch: z.string().min(1).optional(),
  endPhaseDestruction: z.number().int().nonnegative().optional(),
  sameNameFusionMaterial: z.literal(true).optional(),
  fusionMaterialCount: z.number().int().min(2).optional(),
  synchroMaterialCount: z.number().int().min(2).max(7).optional(),
  replacedSynchroOriginal: z.enum(["atk", "def", "both"]).optional(),
  attackStatPoint: z.number().int().nonnegative().optional(),
  statEquipment: z.array(statEquipmentSchema).min(1).readonly().optional(),
  statModifiers: z.array(monsterStatModifierSchema).min(1).readonly().optional(),
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
  specialSummoned: z.literal(true).optional(),
  specialSummonedFrom: specialSummonSourceSchema.optional(),
  linkSummonedFrom: z.literal("extra_deck").optional(),
  linkSummonMaterials: z.array(cardObjectIdSchema).min(1).readonly().optional(),
  linkSummonTurnNumber: z.number().int().positive().optional(),
  geminiSummoned: z.literal(true).optional(),
  normalSummonProvenance: normalSummonProvenanceSchema.optional(),
}).refine(card => !card.noTributeSummonOnCreationTurn || card.token, "Creation restriction requires a token")
  .refine(card => !card.endPhaseBatch || card.endPhaseDestruction === 0, "Batch destruction must be pending")
  .refine(card => card.endPhaseDamagePlayer === undefined || !!card.endPhaseBatch, "Delayed damage requires a destruction batch")
  .refine(card => !card.counterLevelChanges || card.counterLevelChanges.every(change =>
    counterCount(card, change.counterType) > 0), "Counter level change requires matching stock")
  .refine(validCounterGuards, "Guard exceeds stock").refine(card => (!card.counters && !card.levelGain && !card.turnAttribute && !card.turnLevelGain && !card.acquiredDefinitionId && !card.banishOnLeave && !card.cannotAttack && !card.deckSummonSources && !card.summonProtection && card.endPhaseDestruction === undefined && !card.endPhaseTargetDestructions) || card.position !== "face_down_defense", "Set monsters cannot retain counters or summon restrictions");
export const spellTrapInstanceSchema = cardInstanceSchema.extend({
  targetNegation: targetNegationSchema.optional(),
  banishOnLeave: z.union([z.literal(true), z.literal("this_turn")]).optional(),
  counterSubstitutionTurn: z.number().int().positive().optional(),
  counters: countersSchema.optional(),
  counterGuards: countersSchema.optional(),
  presentation: z.enum(["face_up", "face_down"]).optional(),
  setAtTurnNumber: z.number().int().positive().optional(),
  declaredNameId: cardDefinitionIdSchema.optional(),
  revealedFusionNameId: cardDefinitionIdSchema.optional(),
  opponentTurnsRemaining: z.int().nonnegative().optional(),
  lastMaintenanceTurn: z.int().positive().optional(),
  standbyPhasesSinceActivation: z.number().int().nonnegative().optional(),
  pendulumScaleOverride: z.number().int().nonnegative().optional(),
  pendulumZone: z.enum(["pending", "resolved"]).optional(),
  trapSuppressionOrder: z.number().int().positive().optional(),
  continuousCardActivation: z.enum(["pending", "resolved"]).optional(),
}).refine(card => card.pendulumScaleOverride === undefined || card.pendulumZone === "resolved",
  "A scale override requires a resolved Pendulum Zone card")
  .refine(card => !card.targetNegation || card.presentation !== "face_down" && card.targetNegation.lifetime === "until_turn_end",
    "Spell/Trap negation requires a face-up card and a turn deadline")
  .refine(validCounterGuards, "Guard exceeds stock").refine(card => !card.counters || card.presentation !== "face_down", "Set cards cannot hold counters");
export const banishedCardSchema = z.strictObject({
  endPhaseReturn: z.strictObject({
    reservation: z.union([
      z.strictObject({ source: cardObjectIdSchema, zoneIndex: z.number().int().nonnegative() }),
      z.strictObject({ standbyPlayerId: playerIdSchema, zoneIndex: z.number().int().nonnegative() }),
    ]).optional(),
    returnGroup: z.string().min(1).optional(),
    endedControl: temporaryControlSchema.optional(),
    battlePhase: z.literal(true).optional(),
    playerId: playerIdSchema,
    position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
    normalSummonProvenance: normalSummonProvenanceSchema.optional(),
    specialSummoned: z.literal(true).optional(),
    specialSummonedFrom: specialSummonSourceSchema.optional(),
    linkSummonedFrom: z.literal("extra_deck").optional(),
  }).optional(),
  card: cardInstanceSchema,
  presentation: z.enum(["face_up", "face_down"]),
  banishReason: banishReasonSchema,
});
export const extraDeckCardSchema = z.strictObject({
  card: cardInstanceSchema,
  presentation: z.enum(["face_up", "face_down"]),
});

export const playerStateSchema = z.strictObject({
  currentInfluences: z.array(playerInfluenceStateSchema).default([]).readonly(),
  id: playerIdSchema,
  lifePoints: z.number().int().nonnegative(),
  deck: z.array(cardInstanceSchema).readonly(),
  extraDeck: z.array(extraDeckCardSchema).default([]).readonly(),
  hand: z.array(cardInstanceSchema).readonly(),
  reservedMonsterZones: z.array(z.number().int().nonnegative()).readonly().optional(),
  monsterZone: z.array(monsterInstanceSchema.nullable()).max(5).readonly(),
  extraMonster: z.strictObject({ slot: z.enum(["A", "B"]), monster: monsterInstanceSchema, other: monsterInstanceSchema.optional() }).optional(),
  originalNameNegationsThisTurn: z.array(z.strictObject({
    banishedDefinitionId: cardDefinitionIdSchema, source: fieldNegationSchema,
  })).readonly().optional(),
  columnNegationsThisTurn: z.array(z.strictObject({
    sourceObjectId: cardObjectIdSchema,
    source: fieldNegationSchema.extend({ zone: z.literal("spell_trap_zone"), zoneIndex: z.int().min(0).max(4) }),
  })).readonly().optional(),
  spellTrapZone: z.array(spellTrapInstanceSchema.nullable()).readonly(),
  fieldZone: spellTrapInstanceSchema.nullable().optional(),
  graveyard: z.array(cardInstanceSchema.extend({ graveIdentityNegated: z.literal(true).optional() })).readonly(),
  banishedCards: z.array(banishedCardSchema).readonly(),
});

const commonShape = {
  destructionLinks: z.array(z.strictObject({
    direct: z.strictObject({ destroySourceWhenDestroyed: z.literal(true).optional() }).optional(),
    control: z.literal(true).optional(), source: cardObjectIdSchema, monster: cardObjectIdSchema })).readonly().optional(),
  equipRelations: z.array(equipRelationSchema).readonly().optional(),
  ruleset: z.strictObject({ id: z.string().min(1), version: z.number().int().positive() }),
  players: z.strictObject({ 0: playerStateSchema, 1: playerStateSchema }),
  gameOptions: gameOptionsSchema.optional(),
  randomState: randomStateSchema,
  completedActionCount: z.number().int().nonnegative(),
} as const;

const sourceObjectTurnUsageSchema = z.strictObject({
  turnNumber: z.number().int().positive(),
  sourceObjectId: cardObjectIdSchema,
  usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  uses: z.number().int().positive(),
});
const cardNameEffectTurnUsageSchema = z.strictObject({
  turnNumber: z.number().int().positive(),
  playerId: playerIdSchema,
  cardDefinitionId: cardDefinitionIdSchema,
  usageGroupId: z.string().regex(/^[a-z][a-z0-9_-]*$/),
  uses: z.number().int().positive(),
});
const phaseTriggerUsageSchema = z.strictObject({
  turnNumber: z.number().int().positive(),
  phase: rulesetPhaseSchema,
  sourceObjectId: cardObjectIdSchema,
  effectId: effectIdSchema,
});
const phaseTriggerUsagesSchema = z.array(phaseTriggerUsageSchema).superRefine((entries, context) => {
  const keys = new Set<string>();
  entries.forEach((entry, index) => {
    const key = `${entry.turnNumber}:${entry.phase}:${entry.sourceObjectId.instanceId}:` +
      `${entry.sourceObjectId.zoneVersion}:${entry.effectId}`;
    if (keys.has(key)) context.addIssue({
      code: "custom",
      message: "Duplicate phase-trigger usage",
      path: [index],
    });
    keys.add(key);
  });
}).readonly();
const mandatoryPhaseActionWindowSchema = z.strictObject({
  battleStep: battleStepSchema.optional(),
  progression: z.enum(["next_phase", "end_turn", "next_battle_step"]),
  responsiblePlayerId: playerIdSchema,
  stage: z.enum(["turn_player_handoff", "responsible_action"]),
  resume: z.enum(["open_phase", "open_battle_step"]),
});
const handAdjustmentSchema = z.strictObject({
  stage: z.enum(["selection", "first_trigger", "chain", "recheck"]),
  initialDiscardCompleted: z.boolean(),
  chainUsed: z.boolean(),
  discardCount: z.number().int().nonnegative(),
}).superRefine((adjustment, context) => {
  if ((adjustment.stage === "selection") !== (adjustment.discardCount > 0) ||
      (adjustment.stage !== "selection" && !adjustment.initialDiscardCompleted) ||
      (adjustment.stage === "first_trigger" && adjustment.chainUsed) ||
      (adjustment.stage === "chain" && !adjustment.chainUsed) ||
      (adjustment.stage === "recheck" && !adjustment.initialDiscardCompleted) ||
      (adjustment.chainUsed && !adjustment.initialDiscardCompleted)) {
    context.addIssue({ code: "custom", message: "Invalid hand-adjustment lifecycle" });
  }
});

const attempt = {
  card: cardInstanceSchema as z.ZodType<import("./state.js").CardInstance>,
  zoneIndex: z.number().int().nonnegative(),
};
const extraAttempt = {
  ...attempt,
  position: z.enum(["attack", "face_up_defense"]),
  extraDeckIndex: z.number().int().nonnegative(),
  materialPoint: z.number().int().nonnegative(),
};
export const pendingSummonSchema = z.discriminatedUnion("method", [
  z.strictObject({ ...attempt, method: z.literal("normal"),
    position: z.enum(["attack", "face_up_defense"]),
    // An in-place Gemini Summon has no reserved hand card.
    handIndex: z.number().int().nonnegative().optional(),
    provenance: normalSummonProvenanceSchema,
    tributePoint: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({ ...attempt, method: z.literal("special_summon_monster"),
    levelReduction: z.number().int().positive().optional(),
    paymentPoint: z.number().int().nonnegative().optional(),
    position: z.enum(["attack", "face_up_defense"]),
    handIndex: z.number().int().nonnegative(), effectId: effectIdSchema,
  }),
  z.strictObject({ ...attempt, method: z.literal("flip") }),
  z.strictObject({ method: z.literal("pendulum_summon"),
    additionalPendulum: z.literal(true).optional(),
    members: z.array(z.strictObject({ ...attempt, sourceZone: z.enum(["hand", "extra_deck"]), sourceIndex: z.number().int().nonnegative(),
      position: z.enum(["attack", "face_up_defense"]) })).min(1).max(6).readonly(),
  }),
  z.strictObject({ ...extraAttempt, method: z.literal("link_summon"), position: z.literal("attack"),
    materials: z.array(cardObjectIdSchema).min(1).readonly() }),
  z.strictObject({ ...extraAttempt, method: z.literal("contact_summon"), materials: z.array(cardObjectIdSchema).min(2).readonly() }),
  z.strictObject({ ...extraAttempt, method: z.literal("synchro_summon"), materialCount: z.number().int().positive() }),
  z.strictObject({ ...extraAttempt, method: z.literal("xyz_summon"), attachment: z.strictObject({
    host: cardObjectIdSchema, materials: z.array(attempt.card).min(2).readonly(),
  }) }),
]);

const playingGameStateSchema = z.strictObject({
  status: z.literal("playing"),
  ...commonShape,
  activePlayerId: playerIdSchema,
  priorityPlayerId: playerIdSchema,
  pendingProgression: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
  turnNumber: z.number().int().positive(),
  phase: rulesetPhaseSchema,
  battleStep: battleStepSchema.optional(),
  pendingBattleEnd: effectResolutionCauseSchema.optional(),
  attackContext: attackContextSchema.optional(),
  battleContinuation: battleContinuationSchema.optional(),
  phaseLifecycle: z.enum(["automatic", "open"]).optional(),
  hasSummonedThisTurn: z.boolean(),
  ordinarySummonsBeyondFirst: z.number().int().positive().optional(),
  additionalSummonUsedThisTurn: z.literal(true).optional(),
  pendulumSummonTurn: z.number().int().positive().optional(),
  additionalPendulumTurn: z.number().int().positive().optional(),
  summonedMonsterCountsThisTurn: z.tuple([z.int().nonnegative(), z.int().nonnegative()]).readonly().optional(),
  summonedMonsterIdsThisTurn: z.array(cardInstanceIdSchema).readonly(),
  followUpAttacker: cardObjectIdSchema.optional(),
  exclusiveAttackTargets: z.array(cardObjectIdSchema).readonly().optional(),
  attackOathSources: z.array(cardObjectIdSchema).readonly().optional(),
  damageStepAttackersThisTurn: z.array(cardObjectIdSchema).readonly().optional(),
  attackedMonsterIds: z.array(cardInstanceIdSchema).readonly(),
  positionChangedMonsterIdsThisTurn: z.array(cardInstanceIdSchema).readonly(),
  sourceObjectTurnUsages: z.array(sourceObjectTurnUsageSchema).readonly().optional(),
  cardNameEffectDuelUsages: z.array(cardNameEffectTurnUsageSchema.omit({ turnNumber: true, uses: true })).readonly().optional(),
  cardNameEffectTurnUsages: z.array(cardNameEffectTurnUsageSchema).readonly().optional(),
  cardNameCardActivationTurnUsages: z.array(cardNameCardActivationTurnUsageSchema).readonly().optional(),
  endPhaseRecoveries: z.array(z.strictObject({
    playerId: playerIdSchema, amount: z.number().int().positive(), optional: z.boolean(),
  })).readonly().optional(),
  selfBanishments: z.array(z.strictObject({
    sourceObjectId: cardObjectIdSchema, effectId: effectIdSchema, playerId: playerIdSchema, turnNumber: z.number().int().positive(),
    remainingPhases: z.array(rulesetPhaseSchema).readonly(),
  })).readonly().optional(),
  normalSummonedOrFlippedThisTurn: z.array(cardObjectIdSchema).readonly().optional(),
  battleParticipantsThisTurn: z.array(cardObjectIdSchema).readonly().optional(),
  battleDestroyersThisTurn: z.array(cardObjectIdSchema).readonly().optional(),
  selfNormalSummonsThisTurn: z.array(cardObjectIdSchema).readonly().optional(),
  trapNegationsThisTurn: z.array(z.strictObject({
    sourceObjectId: cardObjectIdSchema, source: fieldNegationSchema,
  })).readonly().optional(),
  targetingNegations: z.array(z.strictObject({ target: cardObjectIdSchema,
    source: targetNegationSchema.extend({ viaTargeting: z.literal(true), lifetime: z.literal("until_turn_end") }),
  })).readonly().optional(),
  tributeNegationsThisTurn: z.array(z.strictObject({
    sourceObjectId: cardObjectIdSchema, effectId: effectIdSchema,
  })).readonly().optional(),
  phaseTriggerUsages: phaseTriggerUsagesSchema.optional(),
  mandatoryPhaseActionWindow: mandatoryPhaseActionWindowSchema.optional(),
  handAdjustment: handAdjustmentSchema.optional(),
  banishedReturns: z.array(returnBanishedInputSchema).readonly().optional(),
  turnEndReturns: z.array(returnControlInputSchema).readonly().optional(),
  pendingEffectResolution: pendingEffectResolutionSchema.optional(),
  chainLifecycle: chainLifecycleSchema.optional(),
  immediateTribute: z.strictObject({ playerId: playerIdSchema, permission: immediateTributeSchema }).optional(),
  immediateSynchro: z.strictObject({ playerId: playerIdSchema, source: cardObjectIdSchema }).optional(),
  pendingSummon: pendingSummonSchema.optional(),
  quickTiming: postActionQuickTimingSchema.optional(),
  triggerScope: triggerProcessingScopeSchema.optional(),
  triggerTiming: triggerTimingSchema.optional(),
});

const finishedGameStateSchema = z.strictObject({
  status: z.literal("finished"),
  ...commonShape,
  result: z.discriminatedUnion("outcome", [
    z.strictObject({
      outcome: z.literal("win"), winnerId: playerIdSchema, loserId: playerIdSchema,
      reason: z.enum(["life_points_zero", "deck_out"]),
    }),
    z.strictObject({ outcome: z.literal("draw"), reason: z.enum(["life_points_zero", "deck_out"]) }),
  ]),
});

export const gameStateSchema: z.ZodType<GameState> = z.discriminatedUnion("status", [
  playingGameStateSchema,
  finishedGameStateSchema,
]).superRefine((state, context) => {
  const layoutError = monsterLayoutError(state.players as Players);
  if (layoutError) context.addIssue({ code: "custom", message: layoutError, path: ["players"] });
  state.destructionLinks?.forEach(({ source, monster, control, direct }, index) => {
    const host = (control || direct) && locateMonsterObject(state.players as Players, monster)?.monster;
    const term = host?.temporaryControl;
    const target = control ? term?.lifetime.type === "while_targeted" && isSameCardObject(term.source, source)
      : hasFaceUpEquipMonster(state.players, monster);
    if (!faceUpEquipSource(state.players, source) || !target || direct && (control || host?.targetNegation?.lifetime !== "while_targeted"))
      context.addIssue({ code: "custom", message: "Invalid destruction link", path: ["destructionLinks", index] });
  });
  const equipSources = new Set<string>();
  state.equipRelations?.forEach(({ source, monster }, index) => {
    if (equipSources.has(source.instanceId) || source.instanceId === monster.instanceId ||
        !faceUpEquipSource(state.players, source) || !hasFaceUpEquipMonster(state.players, monster)) {
      context.addIssue({ code: "custom", message: "Duplicate or invalid equip relation", path: ["equipRelations", index] });
    }
    equipSources.add(source.instanceId);
  });
  if (state.status === "playing") {
    const attack = state.attackContext;
    if (attack !== undefined && (state.phase !== "battle" || state.battleStep !== "battle" ||
        attack.playerId !== state.activePlayerId || state.pendingProgression !== null ||
        state.mandatoryPhaseActionWindow !== undefined || state.battleContinuation !== undefined ||
        state.phaseLifecycle === "automatic" || !state.attackedMonsterIds.includes(attack.attacker.instanceId) ||
        (attack.stage === "replay_selection" && (state.priorityPlayerId !== state.activePlayerId ||
          state.quickTiming !== undefined || state.triggerTiming !== undefined || state.pendingEffectResolution !== undefined ||
          (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"))) ||
        (attack.stage === "damage_confirmation" && (state.priorityPlayerId === state.activePlayerId ||
          state.quickTiming !== undefined || state.triggerTiming !== undefined || state.pendingEffectResolution !== undefined ||
          (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")))))
      context.addIssue({ code: "custom", message: "Attack state conflicts with current battle position or priority" });
    const resumes = [state.quickTiming?.window.attackResume, state.pendingEffectResolution?.attackResume,
      ...(state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"
        ? [state.chainLifecycle.resumeState.attackResume, ...state.chainLifecycle.chains.map(c => c.continuation.attackResume)] : [])];
    if (resumes.some(r => r !== undefined && (attack === undefined || JSON.stringify(r.declaration) !== JSON.stringify(attack.declaration))))
      context.addIssue({ code: "custom", message: "Attack resume must reference the current declaration" });
    if ((state.battleStep === "damage") !== (state.battleContinuation !== undefined) ||
        (state.battleStep === "damage" && (state.pendingProgression !== null || state.mandatoryPhaseActionWindow !== undefined)))
      context.addIssue({ code: "custom", message: "Damage position requires its exclusive completion continuation" });
    if ((state.pendingProgression === "next_battle_step" && (state.phase !== "battle" || (state.battleStep !== "start" && state.battleStep !== "battle"))) ||
        (state.phase === "battle" && state.battleStep !== "end" && state.pendingProgression === "next_phase") ||
        (state.mandatoryPhaseActionWindow !== undefined &&
          ((state.phase === "battle") !== (state.mandatoryPhaseActionWindow.resume === "open_battle_step") ||
           state.mandatoryPhaseActionWindow.battleStep !== state.battleStep)))
      context.addIssue({ code: "custom", message: "Progression and obligation resume must match current position" });
    const resume = state.chainLifecycle?.status !== "idle" ? state.chainLifecycle?.resumeState : undefined;
    if (((state.phase === "battle") !== (state.battleStep !== undefined)) ||
        (state.mandatoryPhaseActionWindow?.battleStep !== undefined &&
         state.mandatoryPhaseActionWindow.battleStep !== state.battleStep) ||
        (resume?.battleStep !== undefined && resume.battleStep !== state.battleStep) ||
        (state.pendingEffectResolution?.battleStepAtActivation !== undefined &&
         state.pendingEffectResolution.battleStepAtActivation !== state.battleStep)) {
      context.addIssue({ code: "custom", message: "Battle-step position and resume context must agree" });
    }
    try { assertDamageStateBindings(state); } catch { context.addIssue({ code: "custom", message: "Damage resume position mismatch" }); }
    const keys = new Set<string>();
    const references = new Set<string>();
    for (const entry of state.cardNameCardActivationTurnUsages ?? []) {
      const key = `${entry.playerId}:${entry.cardDefinitionId}`;
      if (entry.turnNumber !== state.turnNumber || keys.has(key))
        context.addIssue({ code: "custom", message: "Invalid activation ledger turn or duplicate key" });
      keys.add(key);
      for (const reservation of entry.reservations) {
        const reference = JSON.stringify(reservation.activation);
        const lifecycle = state.chainLifecycle;
        const link = lifecycle?.status !== "idle" ? lifecycle?.chains[reservation.activation.chainNumber - 1] : undefined;
        if (references.has(reference) || link === undefined || link.resolutionStatus !== "pending" ||
            link.activationNegation !== undefined || link.sequenceId !== reservation.activation.sequenceId ||
            JSON.stringify(link.activationEvent) !== JSON.stringify(reservation.activation.activationEvent) ||
            link.activatingPlayerId !== entry.playerId || link.continuation.effectType === "monster" ||
            link.continuation.activationKind !== "card_activation" ||
            (link.continuation.sourceCard.instanceId !== reservation.card.instanceId ||
             link.continuation.sourceCard.zoneVersion !== reservation.card.zoneVersion ||
             link.continuation.sourceCard.definitionId !== reservation.card.definitionId ||
             link.continuation.sourceCard.ownerId !== reservation.card.ownerId))
          context.addIssue({ code: "custom", message: "Invalid reserved activation Link or identity" });
        references.add(reference);
      }
    }
  }
  if (state.status === "playing" && state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle") {
    for (const chain of state.chainLifecycle.chains) {
      const pending = chain.continuation;
      if (chain.activationNegation === undefined || pending.effectType === "monster" ||
          pending.activationKind !== "card_activation") continue;
      const player = state.players[pending.activatingPlayerId];
      const source = pending.sourceZone === "field_zone" ? player.fieldZone
        : player.spellTrapZone[pending.sourceZoneIndex];
      if (source?.instanceId === pending.sourceCard.instanceId &&
          source.zoneVersion === pending.sourceCard.zoneVersion && source.continuousCardActivation === "resolved") {
        context.addIssue({ code: "custom", message: "A negated card activation cannot be an established continuous source", path: ["players", pending.activatingPlayerId] });
      }
    }
  }
  if (state.status === "playing" && state.handAdjustment !== undefined) {
    const adjustment = state.handAdjustment;
    if (state.phase !== "end" || state.pendingProgression !== null ||
        state.mandatoryPhaseActionWindow !== undefined || state.quickTiming !== undefined ||
        state.phaseLifecycle === "automatic" ||
        (adjustment.stage === "selection" &&
          (state.priorityPlayerId !== state.activePlayerId || state.triggerTiming !== undefined ||
           state.triggerScope !== undefined || state.pendingEffectResolution !== undefined ||
           (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle"))) ||
        (adjustment.stage === "first_trigger" && state.chainLifecycle !== undefined &&
          state.chainLifecycle.status !== "idle") ||
        (adjustment.stage === "chain" &&
          (state.chainLifecycle === undefined || state.chainLifecycle.status === "idle")) ||
        (adjustment.stage === "recheck" &&
          (state.priorityPlayerId !== state.activePlayerId || state.triggerTiming !== undefined ||
           state.triggerScope !== undefined || state.pendingEffectResolution !== undefined ||
           (state.chainLifecycle !== undefined && state.chainLifecycle.status !== "idle")))) {
      context.addIssue({ code: "custom", message: "Hand-adjustment state conflicts with priority state", path: ["handAdjustment"] });
    }
  }
  const influenceIds = new Set<string>();
  for (const player of Object.values(state.players)) {
    for (const influence of player.currentInfluences) {
      if (influenceIds.has(influence.influenceId) ||
          !matchesInfluenceRecipient(player.id, influence.provenance) ||
          (state.status === "playing" && influence.lifetime.turnNumber !== influenceEndTurn(
            influence.lifetime.type, state.turnNumber, state.activePlayerId, influence.provenance.activatingPlayerId)))
        context.addIssue({ code: "custom", message: "Duplicate, wrong-player or expired current influence", path: ["players", player.id, "currentInfluences"] });
      influenceIds.add(influence.influenceId);
    }
  }
  if (state.players[0].id !== 0 || state.players[1].id !== 1) {
    context.addIssue({ code: "custom", message: "Player IDs must match record keys", path: ["players"] });
  }
  if (state.status === "finished" && !matchesLifePointResult(state.players as Players, state.result))
    context.addIssue({ code: "custom", message: "Result differs from zero Life Points", path: ["result"] });
  if (state.status === "finished" && state.result.outcome === "win" &&
      state.result.winnerId === state.result.loserId) {
    context.addIssue({ code: "custom", message: "Winner and loser must differ", path: ["result"] });
  }
}).transform((state): GameState => state as GameState);
