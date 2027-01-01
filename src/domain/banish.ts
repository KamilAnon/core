import { z } from "zod";
import type { CardMovementCause } from "./card-movement-semantics.js";

/** The rule layer responsible for moving a card into the banished collection. */
export const banishReasonSchema = z.enum([
  "rule",
  "battle",
  "effect_cost",
  "effect_resolution",
  "summon_procedure",
]);

export type BanishReason = z.infer<typeof banishReasonSchema>;

export function movementCauseForBanishReason(reason: BanishReason): Extract<
  CardMovementCause,
  "rule" | "battle" | "effect_cost" | "effect_resolution" | "summon_procedure"
> {
  return reason;
}
