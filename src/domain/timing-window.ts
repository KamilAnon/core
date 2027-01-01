import { damageResumeSchema } from "./damage-step.js";
import { z } from "zod";

import { timingEventReferenceSchema } from "./event-reference.js";
import { attackResumeSchema } from "./attack-context.js";
export { timingEventReferenceSchema } from "./event-reference.js";

export const timingWindowContextSchema = z.strictObject({
  attackResume: attackResumeSchema.optional(),
  damageResume: damageResumeSchema.optional(),
  windowType: z.enum(["trigger_check", "free_timing", "chain_response"]),
  sourceTimingPointIds: z.array(z.number().int().nonnegative()).min(1).readonly(),
  sourceEvents: z.array(timingEventReferenceSchema).min(1).readonly(),
  responsePolicy: z.enum([
    "collect_only",
    "open_priority_exchange",
    "suppressed_during_chain_resolution",
  ]),
  resume: z.enum(["build_trigger_chain", "open_game_state", "continue_chain_resolution", "resume_attack"]),
}).superRefine((context, refinement) => {
  if ((context.resume === "resume_attack") !== (context.attackResume !== undefined && context.windowType === "free_timing")) {
    refinement.addIssue({ code: "custom", message: "Attack free timing requires an explicit resume reference" });
  }
  if (new Set(context.sourceTimingPointIds).size !== context.sourceTimingPointIds.length) {
    refinement.addIssue({
      code: "custom",
      message: "Source timing-point IDs must be unique",
      path: ["sourceTimingPointIds"],
    });
  }
  const allowed = new Set(context.sourceTimingPointIds);
  context.sourceEvents.forEach((event, index) => {
    if (!allowed.has(event.timingPointId)) {
      refinement.addIssue({
        code: "custom",
        message: "Every source event must belong to a declared source timing point",
        path: ["sourceEvents", index, "timingPointId"],
      });
    }
  });
});

export type TimingEventReference = z.infer<typeof timingEventReferenceSchema>;
export type TimingWindowContext = z.infer<typeof timingWindowContextSchema>;
