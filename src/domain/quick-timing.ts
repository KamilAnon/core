import { z } from "zod";

import { priorityExchangeSchema } from "./priority-exchange.js";
import { timingWindowContextSchema } from "./timing-window.js";

export const postActionQuickTimingSchema = z.strictObject({
  status: z.literal("post_action"),
  window: timingWindowContextSchema,
  priorityExchange: priorityExchangeSchema,
}).superRefine((quickTiming, context) => {
  if (quickTiming.window.windowType !== "free_timing" ||
      quickTiming.window.responsePolicy !== "open_priority_exchange" ||
      (quickTiming.window.resume !== "open_game_state" && quickTiming.window.resume !== "resume_attack")) {
    context.addIssue({ code: "custom", message: "Post-action timing requires an open free-timing window", path: ["window"] });
  }
});

export type PostActionQuickTiming = z.infer<typeof postActionQuickTimingSchema>;
