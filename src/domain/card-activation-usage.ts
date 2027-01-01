import { z } from "zod";
import { chainReferenceSchema } from "./chain.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardInstanceIdSchema, zoneVersionSchema } from "./card-object.js";
import { playerIdSchema } from "./input.js";

export const activationUsageCardSchema = z.strictObject({
  instanceId: cardInstanceIdSchema, zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema, ownerId: playerIdSchema,
});
export const cardActivationReferenceDraftSchema = z.union([
  chainReferenceSchema,
  z.strictObject({ sequenceId: z.string().min(1), chainNumber: z.number().int().positive(),
    continuationId: z.string().min(1), activationType: z.enum(["spell_activated", "trap_activated"]) }),
]);
export const cardActivationReservationSchema = z.strictObject({
  activation: chainReferenceSchema, card: activationUsageCardSchema,
});
export const cardNameCardActivationTurnUsageSchema = z.strictObject({
  turnNumber: z.number().int().positive(), playerId: playerIdSchema,
  cardDefinitionId: cardDefinitionIdSchema,
  maximumActivationsPerTurn: z.number().int().positive(),
  consumedCount: z.number().int().nonnegative(),
  reservations: z.array(cardActivationReservationSchema).readonly(),
}).superRefine((entry, context) => {
  if (entry.consumedCount + entry.reservations.length > entry.maximumActivationsPerTurn)
    context.addIssue({ code: "custom", message: "Activation quota exceeded" });
  const keys = new Set<string>();
  for (const reservation of entry.reservations) {
    const key = JSON.stringify(reservation.activation);
    if (keys.has(key) || reservation.card.definitionId !== entry.cardDefinitionId)
      context.addIssue({ code: "custom", message: "Duplicate or mismatched activation reservation" });
    keys.add(key);
  }
});
export const cardActivationUsageEventShape = {
  playerId: playerIdSchema, turnNumber: z.number().int().positive(),
  cardDefinitionId: cardDefinitionIdSchema, activation: chainReferenceSchema,
  maximumActivationsPerTurn: z.number().int().positive(),
  consumedCountAfter: z.number().int().nonnegative(),
  reservedCountAfter: z.number().int().nonnegative(),
};
export function validateCardActivationUsageEvent(event: {
  card: { definitionId: number }; cardDefinitionId: number;
  consumedCountAfter: number; reservedCountAfter: number; maximumActivationsPerTurn: number;
}, context: z.RefinementCtx): void {
  if (event.card.definitionId !== event.cardDefinitionId ||
      event.consumedCountAfter + event.reservedCountAfter > event.maximumActivationsPerTurn)
    context.addIssue({ code: "custom", message: "Invalid activation quota summary or identity" });
}
export type CardNameCardActivationTurnUsage = z.infer<typeof cardNameCardActivationTurnUsageSchema>;

export type CardActivationReferenceDraft = z.infer<typeof cardActivationReferenceDraftSchema>;
