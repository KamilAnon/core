import { z } from "zod";
import { summonDrawSchema, declaredSummonBanSchema, raceSummonProtectionSchema, normalSummonCeilingSchema, extraDeckRestrictionSchema, linkSummonProhibitionSchema, pendulumProhibitionSchema, additionalSummonSchema, additionalPendulumSchema, activationProhibitionSchema, addedCardProhibitionSchema, battlePhaseProhibitionSchema, attackFieldRestrictionSchema, counterGrantSchema, summonOathOperationSchema, attackProhibitionSchema, directAttackProhibitionSchema, playerInfluenceLifetimeSchema } from "./influence.js";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { playerIdSchema } from "./input.js";
export const playerInfluenceViewSchema = z.strictObject({
  origin: z.enum(["effect_resolution", "activation_oath"]).default("effect_resolution"),
  operation: z.discriminatedUnion("type", [
    summonOathOperationSchema.extend({ fromZones: z.union([z.literal("all"), z.array(z.literal("extra_deck")).length(1).readonly()]) }),
    summonDrawSchema, declaredSummonBanSchema, raceSummonProtectionSchema, normalSummonCeilingSchema, extraDeckRestrictionSchema, linkSummonProhibitionSchema, pendulumProhibitionSchema, additionalSummonSchema, additionalPendulumSchema, battlePhaseProhibitionSchema, attackFieldRestrictionSchema, attackProhibitionSchema, directAttackProhibitionSchema, counterGrantSchema, activationProhibitionSchema,
    addedCardProhibitionSchema.extend({ definitionIds: addedCardProhibitionSchema.shape.definitionIds.optional() }),
  ]), lifetime: playerInfluenceLifetimeSchema,
  source: z.strictObject({ definitionId: cardDefinitionIdSchema, activatingPlayerId: playerIdSchema }),
});
export type PlayerInfluenceView = z.infer<typeof playerInfluenceViewSchema>;

import type { PlayerInfluenceState } from "./influence.js";
/** Current supported producers activate publicly; provenance discloses only a source summary. */
export function projectPlayerInfluence(influence: PlayerInfluenceState, viewerId?: 0 | 1): PlayerInfluenceView {
  const op = influence.operation;
  const operation = op.type === "prohibit_added_card_effect_activation" && op.disclosure !== "public" &&
      viewerId !== influence.provenance.activatingPlayerId
    ? { type: op.type, disclosure: op.disclosure } : op;
  return { origin: influence.provenance.type, operation, lifetime: influence.lifetime,
    source: { definitionId: influence.provenance.sourceCard.definitionId,
      activatingPlayerId: influence.provenance.activatingPlayerId } };
}
