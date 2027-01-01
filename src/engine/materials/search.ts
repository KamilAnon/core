import { attributes, type Branch, type Prepared } from "./prepare.js";
import type { MaterialCandidate, MaterialQuery } from "./selection-contract.js";

function permitted(members: readonly MaterialCandidate[], target: MaterialQuery["target"]) {
  for (const card of members) {
    const { use } = card;
    if (!use) continue;
    if ("forbidden" in use) return false;
    if (use.target?.race && target?.race !== use.target.race ||
        use.target?.fieldId && !target?.cardFields.includes(use.target.fieldId)) return false;
    if (!use.others) continue;
    const { fieldId, race, attribute, excludeLevel } = use.others;
    for (const other of members) {
      if (other === card) continue; // The validated pool contains exactly one occurrence of each instance.
      if (fieldId && !other.cardFields.includes(fieldId) ||
          race && other.race !== race ||
          attribute && !(other.currentAttributes?.includes(attribute) ?? other.attribute === attribute) ||
          excludeLevel !== undefined && (other.level === undefined || other.level === excludeLevel)) return false;
    }
  }
  return true;
}

function assign({ groups, min, max, sameAttribute }: Branch, indices: number[], pool: MaterialQuery["pool"]) {
  if (indices.length < min || indices.length > max ||
      sameAttribute && !attributes(pool[indices[0]!]!).some(attr => indices.every(i => attributes(pool[i]!).includes(attr)))) return false;
  const seats = groups.map(group => ({ ...group, assigned: [] as number[] }));
  const choices = indices.map(i => ({ i, options: seats.filter(g => g.eligible.includes(i)) }))
    .sort((a, b) => a.options.length - b.options.length);

  function place(at: number): boolean {
    let needed = 0;
    for (const { min, max, assigned, includes } of seats) {
      const missing = includes ? includes.min - assigned.filter(i => includes.accepts[i]).length : 0;
      const free = max - assigned.length;
      if (missing > free) return false;
      needed += Math.max(0, min - assigned.length, missing);
    }
    if (needed > choices.length - at) return false;
    if (at === choices.length) return true;
    const { i, options } = choices[at]!;
    for (const { assigned, max, same, different } of options) {
      if (assigned.length === max || same && !same[i]!.some(key => assigned.every(j => same[j]!.includes(key))) ||
          different && assigned.some(j => different[j] === different[i])) continue;
      assigned.push(i);
      if (place(at + 1)) return true;
      assigned.pop();
    }
    return false;
  }
  return place(0);
}

function meetsSum(recipe: MaterialQuery["recipe"], total: number, smallest: number) {
  const threshold = recipe.irredundantLevelThreshold;
  // Removing the lowest level leaves the largest possible remainder.
  if (threshold !== undefined) return total >= threshold && total - smallest < threshold;
  return recipe.exactLevelSum === undefined || total === recipe.exactLevelSum;
}

/** Check a single set. Group assignments and alternatives are existential, never distinct outputs. */
export function matchSet<T extends MaterialCandidate>(input: MaterialQuery<T>, { branches, required }: Prepared,
  indices: number[]) {
  if (required && !indices.some(i => required[i])) return;
  const members = indices.map(i => input.pool[i]!);
  const { recipe } = input;
  if (recipe.exactLevelSum !== undefined || recipe.irredundantLevelThreshold !== undefined) {
    let sum = 0, smallest = Infinity;
    for (const card of members) {
      if (card.level === undefined) return;
      sum += card.level;
      smallest = Math.min(smallest, card.level);
    }
    if (!meetsSum(recipe, sum, smallest)) return;
  }
  if (permitted(members, input.target) && branches.some(branch => assign(branch, indices, input.pool)) &&
      (!input.accepts || input.accepts(members))) return members;
}

/** Each subset containing the picks appears once in lexicographic pool order. */
export function* subsets({ pool, recipe, picked }: MaterialQuery, { selected, branches, required }: Prepared) {
  const min = branches.reduce((n, b) => Math.min(n, b.min), Infinity);
  const max = branches.reduce((n, b) => Math.max(n, b.max), 0);
  const sum = recipe.exactLevelSum ?? recipe.irredundantLevelThreshold;
  const positive = sum !== undefined && pool.every(c => c.level === undefined || c.level > 0);
  const eligible = new Set(branches.flatMap(b => b.groups.flatMap(g => g.eligible)));
  const lastRequired = required?.lastIndexOf(true) ?? -1;
  const chosen: number[] = [];
  // Equal level prefixes can share an impossible numeric suffix. Never cache
  // a failed assignment or landing: those depend on the actual members.
  const impossible = new Set<string>();

  function* visit(start: number, remaining: number, total: number, smallest: number,
    needsRequired: boolean): Generator<number[], boolean> {
    if (chosen.length + remaining > max || chosen.length + pool.length - start < min ||
        needsRequired && start > lastRequired) return false;
    let found = !remaining && !needsRequired && chosen.length >= min && meetsSum(recipe, total, smallest);
    if (found) yield chosen.slice();
    // Any strict superset would overshoot an exact sum or contain a redundant member.
    if (chosen.length === max || positive && total >= sum) return found;
    const key = positive && [start, chosen.length, remaining, total, smallest, needsRequired].join();
    if (key && impossible.has(key)) return false;
    for (let i = start; i < pool.length; i++) {
      if (needsRequired && i > lastRequired) break;
      const level = pool[i]!.level;
      if (eligible.has(i) && (sum === undefined || level !== undefined &&
          (!positive || recipe.exactLevelSum === undefined || total + level <= sum))) {
        chosen.push(i);
        if (yield* visit(i + 1, remaining - Number(selected[i]), total + (level ?? 0),
          Math.min(smallest, level ?? Infinity), needsRequired && !required![i])) found = true;
        chosen.pop();
      }
      if (selected[i]) break; // No later sibling can include this mandatory occurrence.
    }
    if (!found && key) impossible.add(key);
    return found;
  }
  yield* visit(0, picked.length, 0, Infinity, !!required);
}
