import { z } from "zod";
import { oathOperationSchema } from "./influence.js";

/** Non-effect admission and lifecycle declaration; array position is oathIndex. */
export const activationOathSchema = z.strictObject({
  type: z.literal("turn_action_exclusion"), relativePlayer: z.literal("self"),
  scope: z.literal("current_turn"), operation: oathOperationSchema,
  lifetime: z.strictObject({ type: z.literal("until_turn_end") }),
  revocationPolicy: z.literal("on_activation_negated"),
});
export const activationOathsSchema = z.array(activationOathSchema).min(1).superRefine((oaths, context) => {
  const keys = oaths.map(oath => JSON.stringify(oath));
  if (new Set(keys).size !== keys.length)
    context.addIssue({ code: "custom", message: "Duplicate activation oath declaration" });
}).readonly();
export type ActivationOath = z.infer<typeof activationOathSchema>;
