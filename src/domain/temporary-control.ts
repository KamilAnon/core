import { z } from "zod";
import { cardObjectIdSchema } from "./card-object.js";

export const controlLifetime = z.strictObject({ type: z.enum(["until_end_phase", "until_turn_end", "while_targeted"]) });
export const controlRestrictions = z.strictObject({
  cannotActivateEffects: z.literal(true).optional(),
  cannotAttack: z.literal(true).optional(),
  cannotTribute: z.literal(true).optional(),
}).refine(value => value.cannotActivateEffects || value.cannotAttack || value.cannotTribute, "Expected a control restriction");
export const controlTermSchema = z.strictObject({
  restrictions: controlRestrictions.optional(),
  lifetime: controlLifetime,
  turnNumber: z.number().int().positive(),
  returnTo: z.union([z.literal(0), z.literal(1)]),
});
export const temporaryControlSchema = controlTermSchema.extend({ source: cardObjectIdSchema });
export type TemporaryControl = z.infer<typeof temporaryControlSchema>;

export const controlChangeFields = {
  type: z.literal("monster_control_changed"),
  fromZoneIndex: z.number().int().nonnegative(),
  zoneIndex: z.number().int().nonnegative(),
  reason: z.enum(["effect", "permanent", "exchange", "end_phase", "turn_end", "link_lost", "banish_return"]),
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
};
