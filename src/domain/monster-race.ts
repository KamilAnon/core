import { z } from "zod";
import type { CardDefinition } from "./card.js";

export const monsterRaceSchema = z.enum([
  "aqua",
  "beast",
  "beast_warrior",
  "cyberse",
  "dinosaur",
  "divine_beast",
  "dragon",
  "fairy",
  "fiend",
  "fish",
  "illusion",
  "insect",
  "machine",
  "plant",
  "psychic",
  "pyro",
  "reptile",
  "rock",
  "sea_serpent",
  "spellcaster",
  "thunder",
  "warrior",
  "winged_beast",
  "wyrm",
  "zombie",
]);

export type MonsterRace = z.infer<typeof monsterRaceSchema>;

/** Read the first field-wide race change on one active source. */
export function fieldRaceChange(definition: CardDefinition) {
  for (const effect of definition.effects ?? [])
    if ("influence" in effect && effect.influence.type === "set_face_up_monster_race") return effect.influence.race;
}
