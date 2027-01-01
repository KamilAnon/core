import { isSameCardObject, type CardObjectId } from "../../domain/card-object.js";
import type { MaterialGroup, MaterialKey, MaterialWhere } from "../../domain/material-recipe.js";
import type { MaterialCandidate, MaterialQuery } from "./selection-contract.js";

function matches(card: MaterialCandidate, where: MaterialWhere): boolean {
  // An equipped card keeps its name but cannot fill a monster requirement.
  if (card.zone === "spell_trap_zone")
    return where.currentNameId === (card.currentNameId ?? card.definitionId) &&
      Object.keys(where).every(key => key === "currentNameId");
  if (where.tuner && where.tuner !== "any" && card.monsterTraits.includes("tuner") !== (where.tuner === "required"))
    return false;
  const attack = card.currentAtk ?? card.atk;
  return (!where.zone || card.zone === where.zone) &&
    (where.definitionId === undefined || card.definitionId === where.definitionId) &&
    (where.currentNameId === undefined || (card.currentNameId ?? card.definitionId) === where.currentNameId) &&
    (!where.attributes || where.attributes.includes(card.attribute)) &&
    (!where.race || card.race === where.race) &&
    (!where.fieldId || card.cardFields.includes(where.fieldId)) &&
    (!where.traitsAll || where.traitsAll.every(trait => card.monsterTraits.includes(trait))) &&
    (where.level === undefined || card.level === where.level) &&
    (where.levelMin === undefined || card.level !== undefined && card.level >= where.levelMin) &&
    (where.atkMax === undefined || attack !== "?" && attack <= where.atkMax) &&
    (where.originalAtk === undefined || (card.originalAtk ?? card.atk) === where.originalAtk) &&
    (where.originalDef === undefined || card.def === where.originalDef) &&
    (!where.position || card.position === where.position);
}

// Substitution applies only to the assigned tuner slot. Other filters and set constraints see the actual card.
function eligible(card: MaterialCandidate, group: MaterialGroup, namedTunerInField: MaterialQuery["namedTunerInField"]) {
  const { where, includes } = group;
  const field = card.use && !("forbidden" in card.use) && card.use.onlySubstituteTunerFieldId;
  if (!field) return matches(card, where);
  if (where.tuner !== "required") return false;
  const { definitionId, ...rest } = where;
  if (definitionId === undefined) {
    // A mandatory inclusion identifies the sole tuner. Its filters still apply to the actual card.
    const requiredField = group.min === 1 && group.max === 1 && includes?.min === 1 && includes.where.fieldId === field;
    return (where.fieldId === field || requiredField) && matches(card, where);
  }
  return namedTunerInField?.(definitionId, field, where.namedTunerFieldId) && matches(card, rest);
}

export function attributes(card: MaterialCandidate) {
  return card.currentAttributes ?? [card.attribute];
}

// A material belongs to every equality bucket its current attributes allow.
// The remaining tuple keys must still match in that same bucket.
function equalityKeys(pool: MaterialQuery["pool"], keys: readonly MaterialKey[]) {
  const others = keys.filter(key => key !== "attribute");
  return pool.map(card => {
    const tuple = others.map(key => value(card, key)).join("/");
    return keys.includes("attribute") ? attributes(card).map(attr => tuple + "/" + attr) : [tuple];
  });
}

function value(card: MaterialCandidate, key: MaterialKey) {
  return key === "name" ? card.currentNameId ?? card.definitionId : card[key];
}

function rank(pool: MaterialQuery["pool"], key: MaterialKey) {
  const ranks = new Map<string | number, number>();
  return pool.map(card => {
    const raw = value(card, key);
    if (!ranks.has(raw)) ranks.set(raw, ranks.size);
    return ranks.get(raw)!;
  });
}

const capacity = (groups: readonly MaterialGroup[]) => groups.reduce((n, g) => n + (g.max ?? Infinity), 0);

function masks(pool: MaterialQuery["pool"], picked: readonly CardObjectId[], requireOneOf?: readonly CardObjectId[]) {
  const index = new Map(pool.map((card, i) => [card.id.instanceId, i]));
  if (index.size !== pool.length) return;
  const selected = pool.map(() => false);
  for (const id of picked) {
    const i = index.get(id.instanceId);
    if (i === undefined || selected[i] || !isSameCardObject(pool[i]!.id, id)) return;
    selected[i] = true;
  }
  if (!requireOneOf) return { selected, required: undefined };
  const required = pool.map(() => false);
  for (const id of requireOneOf) {
    const i = index.get(id.instanceId);
    if (i !== undefined && isSameCardObject(pool[i]!.id, id)) required[i] = true;
  }
  if (required.some(Boolean)) return { selected, required };
}

/** Distinguish malformed picks from a valid prefix that cannot be completed. */
export function pickedMembers<T extends MaterialCandidate>({ recipe, pool, picked }: MaterialQuery<T>) {
  if (!picked.length) return [];
  if (!recipe.alternatives.some(b => capacity(b.groups) >= picked.length)) return;
  const mask = masks(pool, picked)?.selected;
  return mask && pool.filter((_, i) => mask[i]);
}

export function prepare({ recipe, pool, picked, requireOneOf, namedTunerInField }: MaterialQuery) {
  if (picked.length > pool.length) return;
  const viable = recipe.alternatives.map(({ groups, constraints }) => ({
    min: groups.reduce((n, g) => n + Math.max(g.min, g.includes?.min ?? 0), 0),
    max: capacity(groups),
    sameAttribute: constraints?.some(c => c.key === "attribute") ?? false,
    groups,
  })).filter(b => b.min <= pool.length && b.max >= picked.length);
  if (!viable.length) return;

  const membership = masks(pool, picked, requireOneOf);
  if (!membership) return;

  const indices = pool.map((_, i) => i);
  const cache: Partial<Record<MaterialKey, number[]>> = {};
  const values = (key: MaterialKey) => cache[key] ??= rank(pool, key);
  const branches = viable.map(({ groups, ...bounds }) => ({
    ...bounds,
    groups: groups.map(g => ({
      min: g.min,
      max: g.max ?? Infinity,
      eligible: indices.filter(i => eligible(pool[i]!, g, namedTunerInField)),
      same: g.same && equalityKeys(pool, g.same),
      different: g.different && values(g.different),
      includes: g.includes && { min: g.includes.min, accepts: pool.map(c => matches(c, g.includes!.where)) },
    })),
  }));
  return { ...membership, branches };
}

export type Prepared = NonNullable<ReturnType<typeof prepare>>;
export type Branch = Prepared["branches"][number];
