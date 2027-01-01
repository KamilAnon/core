import { z } from "zod";

import { playerIdSchema } from "./input.js";

export const priorityExchangeSchema = z.strictObject({
  currentResponderId: playerIdSchema,
  passedPlayerIds: z.array(playerIdSchema).max(1).readonly(),
}).superRefine((exchange, refinement) => {
  if (new Set(exchange.passedPlayerIds).size !== exchange.passedPlayerIds.length) {
    refinement.addIssue({
      code: "custom",
      message: "A player cannot pass twice in one priority exchange",
      path: ["passedPlayerIds"],
    });
  }
  if (exchange.passedPlayerIds.includes(exchange.currentResponderId)) {
    refinement.addIssue({
      code: "custom",
      message: "The current responder cannot already have passed",
      path: ["currentResponderId"],
    });
  }
});

export type PriorityExchange = z.infer<typeof priorityExchangeSchema>;
