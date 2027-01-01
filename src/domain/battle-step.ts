import { z } from "zod";
import { rulesetPhaseSchema } from "./ruleset.js";

export const battleStepSchema = z.enum(["start", "battle", "damage", "end"]);
export type BattleStep = z.infer<typeof battleStepSchema>;
export const progressionScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("phase"), phase: rulesetPhaseSchema }),
  z.strictObject({ kind: z.literal("battle_step"), step: battleStepSchema }),
]);
export type ProgressionScope = z.infer<typeof progressionScopeSchema>;
export const nextBattleStepIntentSchema = z.strictObject({
  progression: z.literal("next_battle_step"),
  from: z.enum(["start", "battle"]),
  to: z.enum(["battle", "end"]),
}).refine(({ from, to }) => from === "start" ? to === "battle" : to === "end",
  "Battle steps must advance in order");

export { damageContinuationSchema as battleContinuationSchema } from "./damage-step.js";
import { damageContinuationSchema as battleContinuationSchema } from "./damage-step.js";
export type BattleContinuation = z.infer<typeof battleContinuationSchema>;
