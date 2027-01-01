import { z } from "zod";
import { monsterRaceSchema } from "./monster-race.js";

import { cardDefinitionIdSchema, type CardDefinitionId } from "./card-definition-id.js";
import { cardObjectIdSchema, type CardObjectId } from "./card-object.js";
import { effectIdSchema, type EffectId } from "./effect-id.js";

export const immediateTributeSchema = z.strictObject({
  race: monsterRaceSchema.optional(),
  allowOpponent: z.boolean().optional(),
}).readonly();
export type ImmediateTribute = z.infer<typeof immediateTributeSchema>;

export const normalSummonResourceSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("default") }),
  z.strictObject({ type: z.literal("after_effect") }),
  // Ordinal among this player's public additional summon grants, never a private object ID.
  z.strictObject({ type: z.literal("additional"), sourceDefinitionId: cardDefinitionIdSchema,
    grantIndex: z.number().int().nonnegative() }),
]);
export type NormalSummonResource = z.infer<typeof normalSummonResourceSchema>;

export const normalSummonFormSchema = z.enum(["summon", "set"]);
export type NormalSummonForm = z.infer<typeof normalSummonFormSchema>;

const continuousEffectSourceSchema = z.strictObject({
  sourceObjectId: cardObjectIdSchema,
  sourceDefinitionId: cardDefinitionIdSchema,
  effectId: effectIdSchema,
});
export interface ContinuousEffectSource {
  readonly sourceObjectId: CardObjectId;
  readonly sourceDefinitionId: CardDefinitionId;
  readonly effectId: EffectId;
}

export const selfTributeOptionSchema = z.strictObject({ type: z.literal("self_effect"), effectId: effectIdSchema });

export const normalSummonTributeOptionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("standard") }),
  selfTributeOptionSchema,
  z.strictObject({ type: z.literal("continuous_effect"), ...continuousEffectSourceSchema.shape }),
]);
export type NormalSummonTributeOption = z.infer<typeof normalSummonTributeOptionSchema>;

export const normalSummonPositionPermissionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("default") }),
  z.strictObject({ type: z.literal("continuous_effect"), ...continuousEffectSourceSchema.shape }),
]);
export type NormalSummonPositionPermission = z.infer<typeof normalSummonPositionPermissionSchema>;

export const normalSummonProvenanceSchema = z.strictObject({
  resource: normalSummonResourceSchema,
  form: normalSummonFormSchema,
  tributeOption: normalSummonTributeOptionSchema,
  positionPermission: normalSummonPositionPermissionSchema,
});
export type NormalSummonProvenance = z.infer<typeof normalSummonProvenanceSchema>;
