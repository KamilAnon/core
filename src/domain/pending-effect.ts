import { countersSchema } from "./card-counters.js";
import { damageResumeSchema } from "./damage-step.js";
import { attackResumeSchema } from "./attack-context.js";
import { battleStepSchema } from "./battle-step.js";
import { z } from "zod";

import { cardDefinitionIdSchema } from "./card-definition-id.js";
import type { CardDefinitionId } from "./card-definition-id.js";
import { effectIdentitySchema, effectIdSchema, type EffectId } from "./effect-id.js";
import { playerIdSchema } from "./input.js";
import { timingEventReferenceSchema } from "./timing-window.js";
import { zoneVersionSchema } from "./card-object.js";

const cardReferenceSchema = z.strictObject({
  instanceId: z.string().min(1),
  zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema,
  ownerId: playerIdSchema,
});

const targetReferenceSchema = z.strictObject({
  destinationZoneIndex: z.int().nonnegative().optional(),
  card: cardReferenceSchema,
  playerId: playerIdSchema,
  zone: z.enum([
    "deck",
    "extra_deck",
    "monster_zone",
    "spell_trap_zone",
    "field_zone",
    "hand",
    "graveyard",
    "banished",
  ]),
  zoneIndex: z.number().int().nonnegative(),
  banishedPresentation: z.enum(["face_up", "face_down"]).optional(),
  extraDeckPresentation: z.enum(["face_up", "face_down"]).optional(),
});

export const redirectedTargetSchema = targetReferenceSchema.pick({ card: true, playerId: true, zoneIndex: true })
  .extend({ zone: z.literal("monster_zone") });

const targetsByIdEntrySchema = z.strictObject({
  targetId: z.number().int().nonnegative(),
  targets: z.array(targetReferenceSchema).min(1).readonly(),
});

const pendingEffectResolutionSharedShape = {
  attackResume: attackResumeSchema.optional(),
  damageResume: damageResumeSchema.optional(),
  battleStepAtActivation: battleStepSchema.optional(),
  continuationId: z.string().min(1),
  activatingPlayerId: playerIdSchema,
  sourceCard: cardReferenceSchema,
  sourceZoneIndex: z.number().int().nonnegative(),
  effectDefinitionId: cardDefinitionIdSchema,
  paidCards: z.array(z.strictObject({ costID: z.number().int().nonnegative(), card: cardReferenceSchema })).readonly().optional(),
  targetsById: z.array(targetsByIdEntrySchema).readonly(),
} as const;

const spellPendingShape = {
  sourceCountersAtActivation: countersSchema.optional(),
  triggerEvent: timingEventReferenceSchema.optional(),
  ...pendingEffectResolutionSharedShape,
  effectType: z.literal("spell"),
  sourceZone: z.enum(["spell_trap_zone", "field_zone", "graveyard"]),
  completionStrategy: z.enum([
    "send_non_continuous_spell_trap_to_grave",
    "preserve_timed_spell",
    "preserve_pendulum_spell",
    "preserve_continuous_spell",
    "resolve_equip_spell",
    "preserve_equip_spell",
    "preserve_field_spell",
    "none",
  ]),
  returnPriorityToActivePlayer: z.boolean(),
  pendingProgressionAtActivation: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
  activationKind: z.enum(["card_activation", "effect_activation"]),
  effectId: effectIdSchema.optional(),
} as const;

const trapPendingShape = {
  triggerEvent: timingEventReferenceSchema.optional(),
  ...pendingEffectResolutionSharedShape,
  activatedFromSet: z.literal(true).optional(),
  effectType: z.literal("trap"),
  sourceZone: z.enum(["spell_trap_zone", "graveyard", "banished"]),
  completionStrategy: z.enum([
    "send_non_continuous_spell_trap_to_grave",
    "preserve_continuous_trap",
    "none",
  ]),
  returnPriorityToActivePlayer: z.boolean(),
  pendingProgressionAtActivation: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
  activationKind: z.enum(["card_activation", "effect_activation"]),
  effectId: effectIdSchema.optional(),
} as const;

const monsterPendingShape = {
  triggerEvent: timingEventReferenceSchema.optional(),
  ...pendingEffectResolutionSharedShape,
  effectType: z.literal("monster"),
  acquiredDefinitionId: cardDefinitionIdSchema.optional(),
  effectIdentity: effectIdentitySchema.optional(),
  effectId: effectIdSchema,
  sourceZone: z.enum(["hand", "monster_zone", "spell_trap_zone", "graveyard", "banished"]),
  sourcePresence: z.enum(["must_remain", "released_as_cost"]),
  completionStrategy: z.literal("none"),
  returnPriorityToActivePlayer: z.boolean(),
  pendingProgressionAtActivation: z.enum(["next_phase", "end_turn", "next_battle_step"]).nullable(),
} as const;

function validatePendingEffect(
  pending: {
    readonly sourceCard: { readonly definitionId: CardDefinitionId };
    readonly effectDefinitionId: CardDefinitionId;
    readonly acquiredDefinitionId?: number | undefined;
    readonly sourceZone?: string | undefined;
    readonly targetsById: readonly z.infer<typeof targetsByIdEntrySchema>[];
    readonly effectType: "spell" | "trap" | "monster";
    readonly activationKind?: "card_activation" | "effect_activation" | undefined;
    readonly effectId?: EffectId | undefined;
  },
  context: z.RefinementCtx,
): void {
  if ((pending.acquiredDefinitionId ?? pending.sourceCard.definitionId) !== pending.effectDefinitionId ||
      pending.acquiredDefinitionId !== undefined && (pending.effectType !== "monster" || pending.sourceZone !== "monster_zone")) {
    context.addIssue({
      code: "custom",
      message: "Pending effect definition must match its source card",
      path: ["effectDefinitionId"],
    });
  }
  const targetIds = pending.targetsById.map(({ targetId }) => targetId);
  if (new Set(targetIds).size !== targetIds.length) {
    context.addIssue({
      code: "custom",
      message: "Pending effect target IDs must be unique",
      path: ["targetsById"],
    });
  }
  if ((pending.effectType === "spell" || pending.effectType === "trap") &&
      pending.activationKind === "effect_activation" &&
      pending.effectId === undefined) {
    context.addIssue({ code: "custom", message: "Independent Spell/Trap effect continuations require an effect ID" });
  }
  if (pending.effectType === "spell" && "sourceZone" in pending &&
      "completionStrategy" in pending) {
    if (pending.completionStrategy === "preserve_equip_spell" &&
        (pending.activationKind !== "effect_activation" || pending.sourceZone !== "spell_trap_zone")) {
      context.addIssue({ code: "custom", message: "Equip preservation requires an independent field effect" });
    }
    if (pending.completionStrategy === "resolve_equip_spell" &&
        (pending.activationKind !== "card_activation" ||
         pending.effectId === undefined && pending.targetsById.length !== 1 ||
         pending.targetsById[0]?.targetId !== 0 || pending.targetsById[0].targets[0]?.zone !== "monster_zone" ||
         pending.targetsById[0].targets.length !== 1)) {
      context.addIssue({ code: "custom", message: "Equip card activation requires exactly one fixed target" });
    }
    if ((pending.sourceZone === "graveyard" || pending.sourceZone === "banished") &&
        pending.completionStrategy !== "none") {
      context.addIssue({ code: "custom", message: "Graveyard Spell effects require no source completion" });
    }
    if (pending.sourceZone === "spell_trap_zone" && pending.completionStrategy === "none" && (pending.activationKind !== "effect_activation" || pending.targetsById.length !== 0)) {
      context.addIssue({ code: "custom", message: "Only non-targeting independent field Spell effects may omit source completion" });
    }
    if (pending.sourceZone === "field_zone" && pending.completionStrategy !== "preserve_field_spell") {
      context.addIssue({ code: "custom", message: "Field-zone Spell activations require Field Spell preservation" });
    }
  }
  if (pending.effectType === "trap" && "sourceZone" in pending &&
      "completionStrategy" in pending) {
    if (pending.sourceZone === "graveyard" && pending.completionStrategy !== "none") {
      context.addIssue({ code: "custom", message: "Graveyard Trap effects require no source completion" });
    }
    if (pending.sourceZone === "spell_trap_zone" && pending.completionStrategy === "none") {
      context.addIssue({ code: "custom", message: "Spell/Trap-zone Trap effects require a source completion strategy" });
    }
  }
}

export const pendingEffectResolutionDraftSchema = z.discriminatedUnion("effectType", [
  z.strictObject({ ...spellPendingShape, activationEvent: z.undefined() }),
  z.strictObject({ ...trapPendingShape, activationEvent: z.undefined() }),
  z.strictObject({ ...monsterPendingShape, activationEvent: z.undefined() }),
]).superRefine(validatePendingEffect);

export const pendingEffectResolutionSchema = z.discriminatedUnion("effectType", [
  z.strictObject({ ...spellPendingShape, activationEvent: timingEventReferenceSchema }),
  z.strictObject({ ...trapPendingShape, activationEvent: timingEventReferenceSchema }),
  z.strictObject({ ...monsterPendingShape, activationEvent: timingEventReferenceSchema }),
]).superRefine(validatePendingEffect);

export type PendingEffectResolutionDraft = z.infer<typeof pendingEffectResolutionDraftSchema>;
export type PendingEffectResolution = z.infer<typeof pendingEffectResolutionSchema>;
export type PendingEffectTargetReference = z.infer<typeof targetReferenceSchema>;
