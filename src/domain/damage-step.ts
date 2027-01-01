import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { damageCombatantsSchema } from "./battle-combatants.js";
import { z } from "zod";
import { attackTargetSchema } from "./attack-context.js";
import { cardObjectIdSchema, isSameCardObject } from "./card-object.js";
import { timingEventReferenceSchema } from "./event-reference.js";

const playerId = z.union([z.literal(0), z.literal(1)]);
export const damageTimingSchema = z.enum(["start", "before_calculation", "calculation", "after_calculation", "end"]);
export type DamageTiming = z.infer<typeof damageTimingSchema>;
export const damageResumeSchema = z.strictObject({ declaration: timingEventReferenceSchema, timing: damageTimingSchema });
export const pendingBattleDestructionSchema = z.strictObject({
  card: cardObjectIdSchema, playerId, ownerId: playerId,
  negateGraveIdentity: z.literal(true).optional(),
  currentNameId: cardDefinitionIdSchema.optional(),
  current: z.strictObject({ atk: z.number().int().nonnegative(), def: z.number().int().nonnegative().optional() }),
});
export const battleCalculationSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("not_calculated") }),
  z.strictObject({ status: z.literal("skipped"), reason: z.enum(["attacker_missing", "attacker_not_in_attack_position", "target_missing"]) }),
  z.strictObject({ status: z.literal("calculated"), combatants: damageCombatantsSchema.optional(),
    comparison: z.literal("original").optional(), attackerAtk: z.number().nonnegative(),
    targetValue: z.number().nonnegative().optional(), targetPosition: z.enum(["attack", "face_up_defense"]).optional(),
    damage: z.strictObject({ playerId, amount: z.number().nonnegative() }).nullable(),
    pendingDestruction: z.array(pendingBattleDestructionSchema),
  }).refine(result => (result.targetValue === undefined) === (result.targetPosition === undefined), "Target comparison fields must agree"),
]);
export const firstTimingChainSchema = z.strictObject({
  sequenceId: z.string().min(1), activationEvent: timingEventReferenceSchema,
});
export type FirstTimingChain = z.infer<typeof firstTimingChainSchema>;
export const damageContinuationSchema = z.strictObject({
  kind: z.literal("complete_damage_step"), declaration: timingEventReferenceSchema,
  playerId, attacker: cardObjectIdSchema, target: attackTargetSchema,
  timing: damageTimingSchema, calculation: battleCalculationSchema,
  comparison: z.literal("original").optional(),
  // Presence protects both objects in this declaration. Entries also prevent player damage.
  protectedBattlePlayers: z.array(playerId).max(2).optional(),
  deferredTargetDestruction: z.array(cardObjectIdSchema).max(2).optional(),
  returnToDeck: z.array(cardObjectIdSchema).optional(),
  firstOpportunity: z.enum(["not_opened", "open", "consumed"]),
  firstTimingChain: firstTimingChainSchema.optional(),
  materialReplacement: z.strictObject({
    host: cardObjectIdSchema,
    substitutes: z.array(cardObjectIdSchema).optional(),
    allowMaterial: z.boolean().optional(),
    answers: z.array(z.strictObject({ substitute: cardObjectIdSchema.optional(), host: cardObjectIdSchema, materialIndex: z.number().int().nonnegative().nullable() })).max(1),
  }).optional(),
}).superRefine((damage, context) => {
  if (damage.deferredTargetDestruction?.some((card, index, pending) =>
      damage.calculation.status !== "not_calculated" || pending.slice(0, index).some(other => isSameCardObject(other, card)) ||
      !(isSameCardObject(card, damage.attacker) || damage.target.type === "monster" && isSameCardObject(card, damage.target.card))))
    context.addIssue({ code: "custom", message: "Deferred self-destruction requires unique combatants awaiting calculation" });
  if (damage.returnToDeck) {
    const pending = damage.calculation.status === "calculated" ? damage.calculation.pendingDestruction : [];
    if (damage.returnToDeck.some(card => !pending.some(entry => isSameCardObject(entry.card, card))))
      context.addIssue({ code: "custom", message: "Battle redirection requires pending destruction" });
  }
  if (damage.materialReplacement && damage.timing !== "calculation")
    context.addIssue({ code: "custom", message: "Replacement belongs to damage calculation" });
  if (damage.comparison && damage.target.type !== "monster" ||
      damage.calculation.status === "calculated" && damage.calculation.comparison !== damage.comparison)
    context.addIssue({ code: "custom", message: "Original comparison must match this monster battle" });
  if (damage.firstTimingChain !== undefined && damage.firstOpportunity !== "consumed")
    context.addIssue({ code: "custom", message: "First timing Chain requires consumed opportunity" });
  if (damage.playerId === damage.target.playerId)
    context.addIssue({ code: "custom", message: "Damage target must belong to the defender" });
  if (["start", "before_calculation", "calculation"].includes(damage.timing) && damage.calculation.status !== "not_calculated" ||
      ["after_calculation", "end"].includes(damage.timing) && damage.calculation.status === "not_calculated")
    context.addIssue({ code: "custom", message: "Calculation state must match timing" });
  if (damage.calculation.status === "calculated") {
    const objects = damage.calculation.pendingDestruction;
    if (objects.some((entry, index) => objects.slice(0, index).some(other => isSameCardObject(entry.card, other.card)) ||
        !(entry.playerId === damage.playerId && isSameCardObject(entry.card, damage.attacker) ||
          damage.target.type === "monster" && entry.playerId === damage.target.playerId && isSameCardObject(entry.card, damage.target.card))))
      context.addIssue({ code: "custom", message: "Pending destruction must uniquely bind combatants" });
  }
});
export type DamageContinuation = z.infer<typeof damageContinuationSchema>;
export type BattleCalculation = z.infer<typeof battleCalculationSchema>;
