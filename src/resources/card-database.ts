import { indexCardDefinitions } from "../domain/card-index.js";
import { readFile } from "node:fs/promises";
import { ZodError } from "zod";

import {
  cardDefinitionSchema, monsterCardDefinitionSchema, spellCardDefinitionSchema, trapCardDefinitionSchema,
  type CardDatabase, type CardDefinition,
} from "../domain/card.js";
import { cardDatabaseManifestSchema, cardDefinitionFileName } from "../domain/card-database-manifest.js";

function withContext<T>(context: string, operation: () => T): T {
  try {
    return operation();
  } catch (cause) {
    throw contextualError(context, cause);
  }
}

function contextualError(context: string, cause: unknown): Error {
  if (cause instanceof ZodError) {
    const error = new ZodError(cause.issues.map((issue) => ({ ...issue, message: `${context}: ${issue.message}` })));
    Object.defineProperty(error, "cause", { value: cause });
    return error;
  }
  return new Error(`${context}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
}

function parseManifest(text: string, url: URL): number[] {
  return withContext(`Card database manifest ${url.href}`, () =>
    cardDatabaseManifestSchema.parse(JSON.parse(text) as unknown));
}

function definitionUrl(manifestUrl: URL, id: number): URL {
  return new URL(`definitions/${cardDefinitionFileName(id)}`, manifestUrl);
}

function definitionContext(manifestUrl: URL, index: number, id: number, url: URL): string {
  return `Card database manifest ${manifestUrl.href} member[${index}] card ${id} file ${url.href}`;
}

// The three branches require distinct literal card types. Keep the original union
// for failures so callers receive the same issues, including nested field paths.
function parseCard(raw: unknown): CardDefinition {
  if (raw !== null && typeof raw === "object" && "cardType" in raw) {
    const schema = raw.cardType === "monster" ? monsterCardDefinitionSchema
      : raw.cardType === "spell" ? spellCardDefinitionSchema
      : raw.cardType === "trap" ? trapCardDefinitionSchema : undefined;
    const result = schema?.safeParse(raw);
    if (result?.success) return result.data;
  }
  return cardDefinitionSchema.parse(raw);
}

function parseDefinition(text: string, expectedId: number) {
  const raw: unknown = JSON.parse(text);
  const card = parseCard(raw);
  if (card.id !== expectedId) {
    throw new ZodError([{ code: "custom", path: ["id"], message: `Expected ID ${expectedId}, received ${card.id}` }]);
  }
  return card;
}

async function readDefinitions(manifestUrl: URL) {
  let manifestText: string;
  try {
    manifestText = await readFile(manifestUrl, "utf8");
  } catch (cause) {
    throw contextualError(`Card database manifest ${manifestUrl.href}`, cause);
  }
  const ids = parseManifest(manifestText, manifestUrl);
  const cards: ReturnType<typeof parseDefinition>[] = [];
  // Read in manifest order so failures have the same position as the manifest entry.
  for (const [index, id] of ids.entries()) {
    const url = definitionUrl(manifestUrl, id);
    try {
      cards.push(parseDefinition(await readFile(url, "utf8"), id));
    } catch (cause) {
      throw contextualError(definitionContext(manifestUrl, index, id, url), cause);
    }
  }
  return cards;
}

function validateDefinitions(cards: CardDatabase): CardDatabase {
  indexCardDefinitions(cards);
  return cards;
}

export async function loadCardDatabase(manifestUrl: URL): Promise<CardDatabase> {
  return validateDefinitions(await readDefinitions(manifestUrl));
}
