import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile, readdir } from "node:fs/promises";

import { rulesetSchema, type Ruleset } from "../domain/ruleset.js";

const RULESET_DIRECTORY_URL = new URL("../../rulesets/", import.meta.url);

export interface NamedRulesetOption {
  readonly name: string;
  readonly ruleset: Ruleset;
}

async function readJson(url: URL): Promise<unknown> {
  return JSON.parse(await readFile(url, "utf8")) as unknown;
}

export async function loadRulesetOptions(
  directoryUrl: URL = RULESET_DIRECTORY_URL,
): Promise<readonly NamedRulesetOption[]> {
  const entries = await readdir(directoryUrl, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .sort((left, right) => left.name.localeCompare(right.name));
  return Promise.all(files.map(async ({ name }) => {
    const ruleset = rulesetSchema.parse(await readJson(pathToFileURL(join(fileURLToPath(directoryUrl), name))));
    return {
      name: name.slice(0, -".json".length),
      ruleset,
    };
  }));
}
