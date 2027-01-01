import { indexCardDefinitions } from "../domain/card-index.js";
import type { Dirent } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ZodError } from "zod";

import type { CardDatabase } from "../domain/card.js";
import type { Ruleset } from "../domain/ruleset.js";
import { assertLegalDeckConfiguration } from "../engine/setup.js";
import { deckSetEntrySchema, parseDeckConfiguration, type DeckSetEntry } from "../domain/deck.js";

export interface LoadedDeckSetEntry extends DeckSetEntry {
  readonly fileName: string;
  readonly sourceUrl: URL;
}

function contextualError(directory: URL, source: URL | undefined, cause: unknown): Error {
  const context = `Deck set ${directory.href}${source === undefined ? "" : ` file ${source.href}`}`;
  if (cause instanceof ZodError) {
    const error = new ZodError(cause.issues.map(issue => ({ ...issue, message: `${context}: ${issue.message}` })));
    Object.defineProperty(error, "cause", { value: cause });
    return error;
  }
  return new Error(`${context}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
}

function fileNames(entries: Dirent[]): string[] {
  return entries.filter(entry => entry.isFile() && entry.name.endsWith(".json"))
    .map(entry => entry.name).sort();
}

function sourceUrl(directory: URL, fileName: string): URL {
  return pathToFileURL(join(fileURLToPath(directory), fileName));
}

function parseEntry(text: string, fileName: string, sourceUrl: URL): LoadedDeckSetEntry {
  return { ...deckSetEntrySchema.parse(JSON.parse(text) as unknown), fileName, sourceUrl };
}

async function readDeckSet(directory: URL, validate: (entry: LoadedDeckSetEntry) => void): Promise<readonly LoadedDeckSetEntry[]> {
  let names: string[];
  try { names = fileNames(await readdir(directory, { withFileTypes: true })); }
  catch (cause) { throw contextualError(directory, undefined, cause); }
  const entries: LoadedDeckSetEntry[] = [];
  for (const fileName of names) {
    const source = sourceUrl(directory, fileName);
    try {
      const entry = parseEntry(await readFile(source, "utf8"), fileName, source);
      validate(entry);
      entries.push(entry);
    }
    catch (cause) { throw contextualError(directory, source, cause); }
  }
  return entries;
}

function validator(directory: URL, database: CardDatabase, rulesets: readonly Ruleset[]) {
  const registry = new Map<string, Ruleset>();
  for (const ruleset of rulesets) {
    if (registry.has(ruleset.id)) {
      throw contextualError(directory, undefined, new Error(`Duplicate Ruleset.id: ${ruleset.id}`));
    }
    registry.set(ruleset.id, ruleset);
  }
  const cardsById = indexCardDefinitions(database);
  return (entry: LoadedDeckSetEntry): void => {
    const ruleset = registry.get(entry.ruleId);
    if (ruleset === undefined) throw new Error(`Unknown ruleId: ${entry.ruleId}`);
    for (const [field, playerId] of [["deckA", 0], ["deckB", 1]] as const) {
      try {
        const deck = parseDeckConfiguration(entry[field], ruleset);
        assertLegalDeckConfiguration(deck, playerId, cardsById);
      } catch (cause) {
        if (cause instanceof ZodError) {
          const error = new ZodError(cause.issues.map(issue => ({ ...issue, path: [field, ...issue.path], message: `ruleId ${entry.ruleId}: ${issue.message}` })));
          Object.defineProperty(error, "cause", { value: cause });
          throw error;
        }
        throw new Error(`${field} ruleId ${entry.ruleId}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
      }
    }
  };
}

export async function loadDeckSet(directory: URL, database: CardDatabase, rulesets: readonly Ruleset[]): Promise<readonly LoadedDeckSetEntry[]> {
  return readDeckSet(directory, validator(directory, database, rulesets));
}
