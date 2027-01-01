import { effectIdSchema } from "./effect-id.js";
import { z } from "zod";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { zoneVersionSchema } from "./card-object.js";
const playerId = z.union([z.literal(0), z.literal(1)]);
const battleCardReferenceSchema = z.strictObject({
  instanceId: z.string().min(1), zoneVersion: zoneVersionSchema,
  definitionId: cardDefinitionIdSchema, ownerId: playerId,
});
const damageCombatantSchema = z.strictObject({
  card: battleCardReferenceSchema, controllerId: playerId,
  normalMonster: z.literal(true).optional(),
  hostEquipment: z.array(z.strictObject({ effectId: effectIdSchema, definitionId: cardDefinitionIdSchema })).optional(),
  zoneIndex: z.number().int().nonnegative(),
  position: z.enum(["attack", "face_up_defense", "face_down_defense"]),
});
export const damageCombatantsSchema = z.strictObject({
  attacker: damageCombatantSchema,
  target: z.discriminatedUnion("type", [
    damageCombatantSchema.extend({ type: z.literal("monster") }),
    z.strictObject({ type: z.literal("player"), playerId: playerId }),
  ]),
}).refine(({ attacker, target }) => attacker.controllerId !==
  (target.type === "monster" ? target.controllerId : target.playerId), "Combatants must be opponents");

export type DamageCombatants = z.infer<typeof damageCombatantsSchema>;
