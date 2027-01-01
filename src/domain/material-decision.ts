import { actionVisibleCardSchema } from "./player-view.js";
import { z } from "zod";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardObjectIdSchema } from "./card-object.js";
import { resolutionAnswersSchema, materialPrefixChoiceSchema, playerIdSchema } from "./input.js";

export const materialOfferSchema = z.strictObject({
  continuationId: z.string().min(1),
  target: cardObjectIdSchema,
  previous: resolutionAnswersSchema.optional(),
  hasFollowUp: z.literal(true).optional(),
  prefix: materialPrefixChoiceSchema.optional(),
});
const baseDraft = z.strictObject({
  offer: materialOfferSchema,
  picked: z.array(cardObjectIdSchema).readonly(),
});
const landingSchema = z.strictObject({
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense"]),
});
export const materialDraftSchema = z.union([
  baseDraft.extend({ landing: landingSchema.optional() }),
  z.strictObject({
    type: z.literal("synchro_summon"),
    target: cardObjectIdSchema,
    picked: baseDraft.shape.picked,
  }),
]);
export const materialChoicesSchema = z.strictObject({
  picked: baseDraft.shape.picked,
  next: z.array(cardObjectIdSchema).readonly(),
  canFinish: z.boolean(),
  landings: z.array(landingSchema).readonly(),
  cards: z.array(actionVisibleCardSchema).readonly().optional(),
  continuations: z.array(resolutionAnswersSchema).readonly().optional(),
  followUp: z.array(z.strictObject({
    offer: materialOfferSchema, definitionId: cardDefinitionIdSchema,
  })).readonly().optional(),
});
export const confirmFusionSchema = baseDraft.extend({
  type: z.literal("confirm_fusion"),
  suffix: resolutionAnswersSchema.optional(),
  picked: z.array(cardObjectIdSchema).min(2).readonly(),
  playerId: playerIdSchema,
  landing: landingSchema,
});
export type MaterialOffer = z.infer<typeof materialOfferSchema>;
export type MaterialDraft = z.infer<typeof materialDraftSchema>;
export type MaterialChoices = z.infer<typeof materialChoicesSchema>;
export type ConfirmFusion = z.infer<typeof confirmFusionSchema>;
