import { z } from "zod";
import { cardDefinitionIdSchema } from "./card-definition-id.js";
import { cardFieldIdSchema } from "./card-field.js";
import { monsterAttributeSchema } from "./monster-attribute.js";
import { monsterLevelSchema, monsterStatSchema, monsterTraitSchema } from "./monster-properties.js";
import { monsterRaceSchema } from "./monster-race.js";

const count = z.number().int().positive();
const unique = (values: readonly string[]) => new Set(values).size === values.length;
export const materialKeySchema = z.enum(["name", "race", "attribute"]);
export type MaterialKey = z.infer<typeof materialKeySchema>;

const trait = monsterTraitSchema.extract(["normal", "gemini", "fusion", "ritual", "synchro"]);
const conditions = z.strictObject({
  tuner: z.enum(["required", "forbidden", "any"]).optional(),
  definitionId: cardDefinitionIdSchema.optional(),
  currentNameId: cardDefinitionIdSchema.optional(),
  fieldId: cardFieldIdSchema.optional(),
  attributes: z.array(monsterAttributeSchema).min(1).refine(unique).readonly().optional(),
  race: monsterRaceSchema.optional(),
  traitsAll: z.array(trait).min(1).refine(unique).readonly().optional(),
  level: monsterLevelSchema.optional(),
  levelMin: monsterLevelSchema.optional(),
  atkMax: monsterStatSchema.optional(),
  zone: z.enum(["deck", "hand", "monster_zone", "graveyard", "banished"]).optional(),
  position: z.enum(["attack", "face_up_defense"]).optional(),
  originalAtk: monsterStatSchema.optional(),
  originalDef: monsterStatSchema.optional(),
});
// Describes the named tuner when its definition is absent. fieldId filters the actual material.
const where = conditions.omit({ zone: true, currentNameId: true }).extend({
  namedTunerFieldId: cardFieldIdSchema.optional(),
}).refine(w => !w.namedTunerFieldId || w.definitionId !== undefined,
  { path: ["namedTunerFieldId"], message: "Missing named tuner definition ID" }).readonly();
export type MaterialWhere = Readonly<z.infer<typeof conditions> & Pick<z.infer<typeof where>, "namedTunerFieldId">>;

// Only direct contradictions, independent of the database and the current pool.
function compatible(a: MaterialWhere, b: MaterialWhere, min: number, different: MaterialKey | undefined) {
  for (const key of ["definitionId", "race", "position", "originalAtk", "originalDef", "level"] as const) {
    if (a[key] !== undefined && b[key] !== undefined && a[key] !== b[key]) return false;
  }
  if (a.tuner && b.tuner && a.tuner !== "any" && b.tuner !== "any" && a.tuner !== b.tuner) return false;
  const attributes = a.attributes && b.attributes
    ? a.attributes.filter(value => b.attributes!.includes(value)) : a.attributes ?? b.attributes;
  if (attributes?.length === 0) return false;
  if (different && min > 1) {
    // A single definition also fixes race and attribute in this static model.
    if (a.definitionId !== undefined || b.definitionId !== undefined) return false;
    if (different === "race" && (a.race || b.race)) return false;
    if (different === "attribute" && attributes && attributes.length < min) return false;
  }
  const traits = new Set([...(a.traitsAll ?? []), ...(b.traitsAll ?? [])]);
  if (traits.has("normal") && traits.size > 1 ||
      [...traits].filter(t => t === "fusion" || t === "synchro" || t === "ritual").length > 1) return false;
  const level = a.level ?? b.level, atk = a.originalAtk ?? b.originalAtk;
  return (level === undefined || level >= Math.max(a.levelMin ?? 1, b.levelMin ?? 1)) &&
    (atk === undefined || atk <= Math.min(a.atkMax ?? Infinity, b.atkMax ?? Infinity));
}

// Fusion can narrow the spell's sources. Historical moves do not prove battle position.
const fusionGroup = z.strictObject({
  min: count,
  max: count.optional(),
  where: conditions.omit({ position: true }).readonly(),
}).superRefine(({ min, max, where }, context) => {
  if (max !== undefined && min > max)
    context.addIssue({ code: "custom", path: ["max"], message: "Inverted material range" });
  if (!compatible(where, {}, min, undefined))
    context.addIssue({ code: "custom", path: ["where"], message: "Incompatible conditions" });
}).readonly();

const fusionBranch = z.strictObject({
  groups: z.array(fusionGroup).min(1).readonly(),
}).refine(({ groups }) => groups.reduce((sum, group) => sum + group.min, 0) >= 2,
  { path: ["groups"], message: "Fusion requires at least two materials" }).readonly();

export const groupedFusionRecipeSchema = z.strictObject({
  alternatives: z.array(fusionBranch).min(1).readonly(),
}).readonly();

const group = z.strictObject({
  min: count,
  max: count.optional(),
  where,
  same: z.array(materialKeySchema).min(1).refine(unique).readonly().optional(),
  different: materialKeySchema.optional(),
  includes: z.strictObject({ min: count, where }).readonly().optional(),
}).superRefine(({ min, max, same, different, where, includes }, context) => {
  const issue = (key: string, message: string) => context.addIssue({ code: "custom", path: [key], message });
  if (max !== undefined && min > max) issue("max", "Inverted material range");
  if (max === 1 && (same || different)) issue(same ? "same" : "different", "Cannot compare a single member");
  const required = Math.max(min, includes?.min ?? 1);
  if (different && (same?.includes(different) || required > 1 && same?.includes("name")))
    issue("different", "Conflicting comparison keys");
  if (!compatible(where, {}, required, different)) issue("where", "Incompatible conditions");
  if (includes) {
    if (max !== undefined && includes.min > max) issue("includes", "More required members than slots");
    if (!compatible(where, includes.where, includes.min, different)) issue("includes", "Incompatible member conditions");
  }
}).readonly();
export type MaterialGroup = Omit<z.infer<typeof group>, "where"> & { readonly where: MaterialWhere };

const sameAttribute = z.strictObject({ kind: z.literal("same"), key: z.literal("attribute") }).readonly();
const branch = z.strictObject({
  groups: z.array(group).min(1).readonly(),
  constraints: z.array(sameAttribute).length(1).readonly().optional(),
}).superRefine(({ groups, constraints }, context) => {
  if (!constraints) return;
  let attributes = monsterAttributeSchema.options;
  for (const { where, includes, different, min } of groups) {
    for (const allowed of [where.attributes, includes?.where.attributes]) {
      if (allowed) attributes = attributes.filter(v => allowed.includes(v));
    }
    if (different === "attribute" && Math.max(min, includes?.min ?? 1) > 1) attributes = [];
  }
  if (!attributes.length) context.addIssue({ code: "custom", path: ["constraints"], message: "No common attribute" });
}).readonly();

export const materialRecipeSchema = z.strictObject({ alternatives: z.array(branch).min(1).readonly() }).readonly();
type MaterialBranch = Omit<z.infer<typeof branch>, "groups"> & { readonly groups: readonly MaterialGroup[] };
/** The procedure supplies the sum, never a field on a declared branch. */
export type MaterialRecipe = { readonly alternatives: readonly MaterialBranch[] } & (
  | { readonly exactLevelSum?: number; readonly irredundantLevelThreshold?: never }
  | { readonly exactLevelSum?: never; readonly irredundantLevelThreshold: number }
);

const target = z.strictObject({ race: monsterRaceSchema.optional(), fieldId: cardFieldIdSchema.optional() })
  .refine(f => f.race !== undefined || f.fieldId !== undefined, "Empty target restriction").readonly();
const others = z.strictObject({
  fieldId: cardFieldIdSchema.optional(),
  race: monsterRaceSchema.optional(), attribute: monsterAttributeSchema.optional(), excludeLevel: monsterLevelSchema.optional(),
}).refine(f => f.fieldId !== undefined || f.race !== undefined || f.attribute !== undefined || f.excludeLevel !== undefined, "Empty companion restriction").readonly();

export const materialUseSchema = z.union([
  z.strictObject({ forbidden: z.literal(true) }),
  z.strictObject({
    target: target.optional(), others: others.optional(),
    onlySubstituteTunerFieldId: cardFieldIdSchema.optional(),
  }).refine(f => f.target !== undefined || f.others !== undefined || f.onlySubstituteTunerFieldId !== undefined,
    "Empty material restriction"),
]).readonly();
export type MaterialUse = z.infer<typeof materialUseSchema>;
