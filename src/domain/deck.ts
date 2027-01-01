import { z } from "zod";

import { cardDefinitionIdSchema } from "./card-definition-id.js";
import type { Ruleset } from "./ruleset.js";

export const mainDeckConfigurationSchema = z.array(cardDefinitionIdSchema);

export const deckConfigurationSchema = z.strictObject({
  main: mainDeckConfigurationSchema,
  extra: mainDeckConfigurationSchema,
});

export type DeckConfiguration = z.infer<typeof deckConfigurationSchema>;

export const deckSetEntrySchema = z.strictObject({
  name: z.string().refine((value) => value.trim().length > 0, "Name must not be blank"),
  ruleId: z.string().refine((value) => value.trim().length > 0, "Rule ID must not be blank"),
  description: z.string().min(1),
  deckA: deckConfigurationSchema,
  deckB: deckConfigurationSchema,
});

export type DeckSetEntry = z.infer<typeof deckSetEntrySchema>;

export function deckConfigurationSchemaForRuleset(ruleset: Ruleset) {
  return z.strictObject({
    main: mainDeckConfigurationSchema
      .min(
        ruleset.deck.main.minCards,
        `Main deck must contain at least ${ruleset.deck.main.minCards} cards`,
      )
      .max(
        ruleset.deck.main.maxCards,
        `Main deck must contain at most ${ruleset.deck.main.maxCards} cards`,
      ),
    extra: mainDeckConfigurationSchema
      .min(
        ruleset.deck.extra.minCards,
        `Extra deck must contain at least ${ruleset.deck.extra.minCards} cards`,
      )
      .max(
        ruleset.deck.extra.maxCards,
        `Extra deck must contain at most ${ruleset.deck.extra.maxCards} cards`,
      ),
  });
}

export function parseDeckConfiguration(
  input: unknown,
  ruleset: Ruleset,
): DeckConfiguration {
  return deckConfigurationSchemaForRuleset(ruleset).parse(input);
}
