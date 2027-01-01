import { z } from "zod";
import { timingEventReferenceSchema } from "./event-reference.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";

const sourceSchema = z.strictObject({
  viaTargeting: z.literal(true).optional(),
  definitionId: cardDefinitionIdSchema,
  activationEvent: timingEventReferenceSchema,
  lifetime: z.enum(["until_turn_end", "while_face_up", "while_targeted"]),
  cannotAttack: z.literal(true).optional(),
  turnNumber: z.number().int().positive(),
});
// A linked source keeps its own restrictions while a second source follows
// an activation off the field until the end of the turn.
export const targetNegationSchema = sourceSchema.extend({
  turnNegation: sourceSchema.extend({ lifetime: z.literal("until_turn_end") }).optional(),
});
export type TargetNegation = z.infer<typeof targetNegationSchema>;
