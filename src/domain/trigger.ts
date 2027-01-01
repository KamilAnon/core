import { z } from "zod";

import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { effectIdSchema } from "./effect-id.js";
import { zoneVersionSchema } from "./card-object.js";
import { playerIdSchema } from "./input.js";
import { timingEventReferenceSchema } from "./timing-window.js";
import { priorityExchangeSchema } from "./priority-exchange.js";

const cardReferenceSchema = z.strictObject({
  instanceId: z.string().min(1),
  zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema,
  ownerId: playerIdSchema,
});

export const destroyedMonsterSchema = z.strictObject({
  card: cardReferenceSchema,
  position: z.enum(["attack", "face_up_defense"]),
});
export const occasionTriggerEligibilitySchema = z.strictObject({
  eligibilityId: z.string().min(1),
  scopeId: z.string().min(1),
  controllerId: playerIdSchema,
  sourceType: z.enum(["monster_effect", "spell_effect", "trap_effect", "trap_card_activation", "spell_card_activation"]),
  sourceZone: z.enum(["monster_zone", "spell_trap_zone", "graveyard", "banished", "hand"]),
  sourceCard: cardReferenceSchema,
  acquiredDefinitionId: cardDefinitionIdSchema.optional(),
  effectId: effectIdSchema,
  fusionHandMaterialCount: z.int().nonnegative().optional(),
  synchroNonTunerCount: z.int().nonnegative().optional(),
  destroyedMonster: destroyedMonsterSchema.optional(),
  destroyedMonsters: z.array(cardReferenceSchema).min(1).readonly().optional(),
  summonedMonster: cardReferenceSchema.optional(),
  matchedEvents: z.array(timingEventReferenceSchema).min(1).readonly(),
  mandatory: z.boolean(),
  timingPolicy: z.enum(["occasion", "when_optional"]).optional(),
  continuity: z.enum(["continuous", "broken"]).optional(),
}).superRefine((eligibility, context) => {
  if (isCardActivationResponse(eligibility)) {
    const hand = eligibility.sourceType === "spell_card_activation" && eligibility.sourceZone === "hand";
    if ((!hand && eligibility.sourceZone !== "spell_trap_zone") || eligibility.mandatory ||
        eligibility.timingPolicy !== "when_optional" || eligibility.matchedEvents.length !== 1)
      context.addIssue({ code: "custom", message: "Card responses require one optional event and a legal source zone" });
  }
});

export const triggerTimingLayerSchema = z.enum([
  "turn_player_mandatory",
  "non_turn_player_mandatory",
  "turn_player_optional",
  "non_turn_player_optional",
  "hidden_optional",
]);

const triggerProcessingScopeCommon = {
  scopeId: z.string().min(1),
  eventReferences: z.array(timingEventReferenceSchema).readonly(),
  eligibilities: z.array(occasionTriggerEligibilitySchema).readonly(),
} as const;

export const triggerProcessingScopeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...triggerProcessingScopeCommon,
    type: z.literal("chain_sequence"),
    sequenceId: z.string().min(1),
  }),
  z.strictObject({
    ...triggerProcessingScopeCommon,
    type: z.literal("rule_action"),
    actionId: z.string().min(1),
  }),
]);

export const triggerTimingSchema = z.strictObject({
  status: z.literal("collecting"),
  scopeId: z.string().min(1),
  sourceEvent: timingEventReferenceSchema,
  layer: triggerTimingLayerSchema,
  currentPlayerId: playerIdSchema,
  candidates: z.array(occasionTriggerEligibilitySchema).readonly(),
  remainingCandidateIds: z.array(z.string().min(1)).readonly(),
  pendingTriggerSelection: z.string().min(1).optional(),
  priorityExchange: priorityExchangeSchema.optional(),
}).superRefine((timing, context) => {
  if (timing.layer === "hidden_optional") {
    if (timing.priorityExchange === undefined ||
        timing.priorityExchange.currentResponderId !== timing.currentPlayerId) {
      context.addIssue({ code: "custom", message: "SEGOC 7 requires matching responder priority" });
    }
  } else if (timing.priorityExchange !== undefined) {
    context.addIssue({ code: "custom", message: "Public SEGOC layers do not carry response priority" });
  }
  if (timing.pendingTriggerSelection !== undefined &&
      !timing.remainingCandidateIds.includes(timing.pendingTriggerSelection)) {
    context.addIssue({ code: "custom", message: "Pending trigger must be a remaining candidate" });
  }
});

export type OccasionTriggerEligibility = z.infer<typeof occasionTriggerEligibilitySchema>;
export type TriggerEligibility = OccasionTriggerEligibility;
export type TriggerProcessingScope = z.infer<typeof triggerProcessingScopeSchema>;
export type TriggerTiming = z.infer<typeof triggerTimingSchema>;
export type TriggerTimingLayer = z.infer<typeof triggerTimingLayerSchema>;

/** Use activate_spell / activate_trap directly, never select_trigger_effect. */
export function isCardActivationResponse(eligibility: Pick<TriggerEligibility, "sourceType">): boolean {
  return eligibility.sourceType === "spell_card_activation" || eligibility.sourceType === "trap_card_activation";
}

/** Visibility belongs to the activation source, rather than its zone alone. */
export function isPrivateTriggerEligibility(eligibility: TriggerEligibility): boolean {
  return eligibility.sourceZone === "hand" || isCardActivationResponse(eligibility);
}
