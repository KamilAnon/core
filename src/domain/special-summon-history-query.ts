import { z } from "zod";
import { playerIdSchema } from "./input.js";
import { specialSummonProhibitionSchema } from "./influence.js";

export const specialSummonHistoryQuerySchema = z.strictObject({
  performingPlayerId: playerIdSchema,
  turnNumber: z.number().int().positive(),
  fromZones: specialSummonProhibitionSchema.shape.fromZones,
  aggregate: z.enum(["exists", "not_exists"]),
});
export type SpecialSummonHistoryQuery = z.infer<typeof specialSummonHistoryQuerySchema>;
export type SpecialSummonHistoryQueryResult = { readonly aggregate: "exists" | "not_exists"; readonly value: boolean };
