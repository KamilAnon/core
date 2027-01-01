import { z } from "zod";

export const cardFieldIdSchema = z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);

export type CardFieldId = z.infer<typeof cardFieldIdSchema>;
