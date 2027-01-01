import { isSameCardObject, type CardObjectId } from "./card-object.js";

/** Project one target's solutions. Each exact match can represent a different offered landing. */
export function projectMaterialChoices<S, T extends { readonly id: CardObjectId }>(
  solutions: Iterable<S>, picked: readonly CardObjectId[], members: (solution: S) => readonly T[],
  order: (member: T) => number,
) {
  const next = new Map<string, T>();
  const ids = new Set(picked.map(id => id.instanceId));
  const complete: S[] = [];
  let possible = false;
  if (ids.size === picked.length) {
    for (const solution of solutions) {
      const set = members(solution);
      if (!picked.every(id => set.some(m => isSameCardObject(m.id, id)))) continue;
      possible = true;
      if (set.length === picked.length) complete.push(solution);
      for (const m of set) if (!ids.has(m.id.instanceId)) next.set(m.id.instanceId, m);
    }
  }
  return { possible, canFinish: complete.length > 0, complete,
    next: [...next.values()].sort((a, b) => order(a) - order(b)).map(m => m.id) };
}
