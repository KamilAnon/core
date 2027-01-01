import { z } from "zod";
import { cardObjectIdSchema } from "./card-object.js";
import { timingEventReferenceSchema } from "./event-reference.js";

const playerId = z.union([z.literal(0), z.literal(1)]);
export const attackTargetSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("monster"), playerId, card: cardObjectIdSchema }),
  z.strictObject({ type: z.literal("player"), playerId }),
]);
export const attackResumeSchema = z.strictObject({
  kind: z.literal("attack"), declaration: timingEventReferenceSchema,
});
export type AttackResume = z.infer<typeof attackResumeSchema>;
export const defenderSnapshotSchema = z.array(cardObjectIdSchema).refine(objects =>
  objects.every((object, index) => index === 0 ||
    `${objects[index - 1]!.instanceId}:${objects[index - 1]!.zoneVersion}` < `${object.instanceId}:${object.zoneVersion}`),
  "Defender snapshot must be unique and sorted by object key");
const shared = {
  attacker: cardObjectIdSchema, playerId, target: attackTargetSchema,
  declaration: timingEventReferenceSchema, eligibilityLost: z.boolean(),
  defenderSnapshot: defenderSnapshotSchema, replayRequired: z.boolean(),
  replayCondition: timingEventReferenceSchema.optional(),
  latestReselection: timingEventReferenceSchema.optional(),
};
export const attackContextSchema = z.discriminatedUnion("stage", [
  z.strictObject({ ...shared, stage: z.literal("declaration_response") }),
  z.strictObject({ ...shared, stage: z.literal("continuing") }),
  z.strictObject({ ...shared, stage: z.literal("replay_selection") }),
  z.strictObject({ ...shared, stage: z.literal("damage_confirmation"), request: timingEventReferenceSchema }),
]).refine(attack => attack.playerId !== attack.target.playerId, "Attack target must belong to the defender")
.refine(attack => attack.replayRequired === (attack.replayCondition !== undefined), "Replay requires its exact condition reference")
.refine(attack => attack.stage !== "damage_confirmation" || !attack.replayRequired && !attack.eligibilityLost, "Damage confirmation requires a continuing qualified attack")
.refine(attack => attack.stage !== "replay_selection" || attack.replayRequired && !attack.eligibilityLost, "Selection requires a qualified replay");
export type AttackContext = z.infer<typeof attackContextSchema>;
