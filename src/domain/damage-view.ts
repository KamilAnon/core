import { z } from "zod";
import { battleCalculationSchema, damageTimingSchema } from "./damage-step.js";
import { timingEventReferenceSchema } from "./event-reference.js";
const playerId = z.union([z.literal(0), z.literal(1)]);
export const publicBattleDestructionSchema = z.strictObject({ instanceId: z.string().min(1), playerId, ownerId: playerId });
const { combatants: _combatants, ...publicCalculatedShape } = battleCalculationSchema.options[2].shape;
export const publicBattleCalculatedSchema = z.strictObject({ ...publicCalculatedShape,
  pendingDestruction: z.array(publicBattleDestructionSchema).readonly() });
export const publicBattleCalculationSchema = z.discriminatedUnion("status", [
  battleCalculationSchema.options[0], battleCalculationSchema.options[1], publicBattleCalculatedSchema,
]);
export const damageViewSchema = z.strictObject({
  declaration: timingEventReferenceSchema, timing: damageTimingSchema, attackingPlayerId: playerId, currentResponderId: playerId,
  attackerZoneIndex: z.number().int().nonnegative().nullable(),
  target: z.discriminatedUnion("type", [z.strictObject({ type: z.literal("player"), playerId }),
    z.strictObject({ type: z.literal("monster"), playerId, zoneIndex: z.number().int().nonnegative().nullable() })]),
  calculation: publicBattleCalculationSchema,
});
