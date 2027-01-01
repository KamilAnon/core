import { cardObjectIdSchema } from "./card-object.js";
import { playerInputSchema, counterReplacementAnswerSchema, counterReplacementOfferSchema, resolutionAnswersSchema } from "./input.js";
import { z } from "zod";
import { gameStateSchema } from "./state-schema.js";
import { gameTimelineSchema } from "./timeline.js";
import type { PlayingGameState } from "./state.js";

const flipChoiceKind = z.enum(["uniqueNameKeep", "handLimitLast", "presenceKeep"]);
const resolutionStage = {
  resolution: resolutionAnswersSchema,
  answers: z.array(counterReplacementAnswerSchema).readonly(),
  orders: z.array(cardObjectIdSchema).readonly().optional(),
};

type ResolutionPrefix = z.ZodOptional<z.ZodObject<{
  continuationId: z.ZodString;
  resolution: typeof resolutionAnswersSchema;
}, z.core.$strict>>;

type DuelShape = {
  state: typeof gameStateSchema;
  timeline: typeof gameTimelineSchema;
  exchangePrefix: ResolutionPrefix;
  fusionPrefix: ResolutionPrefix;
  afterReplacement: z.ZodOptional<z.ZodObject<typeof resolutionStage, z.core.$strict>>;
  counterReplacement: z.ZodOptional<z.ZodObject<typeof resolutionStage & {
    offer: typeof counterReplacementOfferSchema;
  }, z.core.$strict>>;
  flipChoice: z.ZodOptional<z.ZodObject<typeof resolutionStage & {
    kind: typeof flipChoiceKind,
    offer: z.ZodReadonly<z.ZodArray<typeof cardObjectIdSchema>>;
  }, z.core.$strict>>;
  paidActivation: z.ZodOptional<z.ZodObject<{
    before: typeof gameStateSchema;
    payment: typeof playerInputSchema;
  }, z.core.$strict>>;
};

/** Current scene and explicit authority history; structural validation does not replay history. */
export const duelStateSchema: z.ZodObject<DuelShape, z.core.$strict> = z.strictObject({
  state: gameStateSchema,
  timeline: gameTimelineSchema,
  // Answers locked before previewing a private draw. The effect is still one chain link.
  exchangePrefix: z.strictObject({
    continuationId: z.string().min(1),
    resolution: resolutionAnswersSchema,
  }).optional(),
  fusionPrefix: z.strictObject({
    continuationId: z.string().min(1),
    resolution: resolutionAnswersSchema,
  }).optional(),
  // The resolver's choices stay private while each threatened controller decides.
  afterReplacement: z.strictObject(resolutionStage).optional(),
  counterReplacement: z.strictObject({
    ...resolutionStage,
    offer: counterReplacementOfferSchema,
  }).optional(),
  flipChoice: z.strictObject({
    ...resolutionStage,
    kind: flipChoiceKind,
    offer: z.array(cardObjectIdSchema).min(2).readonly(),
  }).optional(),
  // A locked payment is visible immediately. The activation timing point closes only after targeting.
  paidActivation: z.strictObject({ before: gameStateSchema, payment: playerInputSchema }).optional(),
});
export type DuelState = z.infer<typeof duelStateSchema>;
export type PlayingDuelState = Omit<DuelState, "state"> & { readonly state: PlayingGameState };
