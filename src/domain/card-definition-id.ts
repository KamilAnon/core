import { z } from "zod";

export const cardDefinitionIdSchema = z.number().int().positive().max(99_999_999);

export type CardDefinitionId = z.infer<typeof cardDefinitionIdSchema>;
