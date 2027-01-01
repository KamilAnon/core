import type { CardDefinition } from "./card.js";
import { z } from "zod";

export const specialSummonSourceSchema = z.enum(["hand", "deck", "extra_deck", "graveyard", "banished", "spell_trap_zone", "token"]);
export type SpecialSummonSource = z.infer<typeof specialSummonSourceSchema>;

export function isLinkMonster(definition: CardDefinition | undefined): boolean {
  return definition?.cardType === "monster" && definition.monsterTraits.includes("link");
}

export function declaresSelfTrapImmunity(definition: CardDefinition | undefined, source: CardDefinition | undefined) {
  if (source?.cardType !== "trap") return false;
  return definition?.cardType === "monster" && !!definition.effects?.some(
    effect => "influence" in effect && effect.influence.type === "self_trap_immunity" &&
      (!effect.influence.trapType || source.trapType === effect.influence.trapType) &&
      (!effect.influence.anyField || effect.influence.anyField.some(field => source.cardFields?.includes(field))));
}

/** true lasts while face up. A turn-limited ban can expire sooner. */
export const summonAttackBanSchema = z.literal([true, "this_turn"]);
export type SummonAttackBan = z.infer<typeof summonAttackBanSchema>;

export const levelGainSchema = z.number().int().refine(n => n !== 0);
export const monsterLevelSchema = z.number().int().min(1).max(12);
export const monsterStatSchema = z.number().int().nonnegative();
export const printedMonsterStatSchema = z.union([monsterStatSchema, z.literal("?")]);
export type PrintedMonsterStat = z.infer<typeof printedMonsterStatSchema>;

/** Only for an existing axis whose on-field value may be read. */
export function fieldBaseStat(mark: PrintedMonsterStat | undefined): number {
  if (mark === undefined) throw Error("Missing printed monster stat");
  return mark === "?" ? 0 : mark;
}

export const monsterTraitSchema = z.enum([
  "normal", "effect", "flip", "toon", "spirit", "gemini", "ritual", "special_summon_only", "tuner",
  "fusion", "synchro", "xyz", "link", "pendulum",
]);
export type MonsterTrait = z.infer<typeof monsterTraitSchema>;

/** Only use this projection for a Monster Zone object or its own summon. */
export function monsterZoneDefinition(definition: CardDefinition | undefined): CardDefinition | undefined {
  if (definition?.cardType !== "trap" || definition.trapType === "counter" || !definition.normalMonsterForm) return definition;
  const { id, name, cardFields, mentionedCardIds, normalMonsterForm } = definition;
  return { id, name, cardFields: cardFields ?? [], mentionedCardIds: mentionedCardIds ?? [], cardType: "monster", monsterTraits: ["normal"], ...normalMonsterForm };
}

/** By default a Continuous Trap keeps its Trap identity in its declared monster form. */
export function retainsTrapType(definition: CardDefinition | undefined): boolean {
  return definition?.cardType === "trap" && definition.trapType === "continuous" &&
    definition.retainsTrapType !== false && !!definition.normalMonsterForm;
}
