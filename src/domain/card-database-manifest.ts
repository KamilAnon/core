import { z } from "zod";

import { cardDefinitionIdSchema, type CardDefinitionId } from "./card-definition-id.js";

export const cardDatabaseManifestSchema = z.array(cardDefinitionIdSchema).superRefine((ids, context) => {
  const seen = new Set<CardDefinitionId>();
  ids.forEach((id, index) => {
    if (seen.has(id)) {
      context.addIssue({ code: "custom", path: [index], message: `Duplicate card definition ID: ${id}` });
    }
    seen.add(id);
  });
});

export type CardDatabaseManifest = z.infer<typeof cardDatabaseManifestSchema>;

export function cardDefinitionFileName(id: CardDefinitionId): string {
  return `${String(cardDefinitionIdSchema.parse(id)).padStart(8, "0")}.json`;
}
