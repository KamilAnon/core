import type { CardObjectId } from "../../domain/card-object.js";
import { projectMaterialChoices } from "../../domain/material-choices.js";
import { solveCapacity } from "./capacity.js";
import { fixedNetwork, solveFixed } from "./fixed.js";
import { prepare, type Prepared } from "./prepare.js";
import { matchSet, subsets } from "./search.js";
import type { MaterialCandidate, MaterialQuery, MaterialResult } from "./selection-contract.js";

export { pickedMembers } from "./prepare.js";

// The fixed and capacity strategies overlap on independent exact counts.
type Strategy = "auto" | "flow" | "capacity" | "search";

function networkFor(input: MaterialQuery, prepared: Prepared, strategy: Strategy) {
  if (strategy === "search") return;
  if (!input.accepts && input.recipe.exactLevelSum === undefined &&
      input.recipe.irredundantLevelThreshold === undefined && !input.pool.some(c => c.use)) {
    const fixed = strategy !== "capacity" && fixedNetwork(prepared);
    if (fixed) return fixed;
    if (strategy !== "flow" && prepared.branches.every(b => !b.sameAttribute &&
        b.groups.every(g => !g.same && !g.different && !g.includes))) return "capacity" as const;
  }
  if (strategy !== "auto") throw new Error("Cannot prove these material constraints by " + strategy);
}

/** Project complete solutions for one target. Keep the complete object (including any valid placements). */
export function querySolutions<S, T extends Pick<MaterialCandidate, "id">>(
  solutions: Iterable<S>, picked: readonly CardObjectId[], members: (solution: S) => readonly T[],
  order: (member: T) => number,
) {
  const { complete, ...result } = projectMaterialChoices(solutions, picked, members, order);
  return { ...result, complete: complete[0] };
}

function* search<T extends MaterialCandidate>(input: MaterialQuery<T>, prepared: Prepared) {
  for (const indices of subsets(input, prepared)) {
    const members = matchSet(input, prepared, indices);
    if (members) yield members;
  }
}

export function exists(input: MaterialQuery, strategy: Strategy = "auto"): boolean {
  const prepared = prepare(input);
  if (!prepared) return false;
  const network = networkFor(input, prepared, strategy);
  if (network === "capacity") return solveCapacity(input, prepared, "exists").possible;
  return network ? solveFixed(network, prepared, input, false, strategy !== "flow").possible
    : !search(input, prepared).next().done;
}

export function query(input: MaterialQuery, strategy: Strategy = "auto"): MaterialResult {
  const prepared = prepare(input);
  if (!prepared) return { possible: false, canFinish: false, next: [] };
  const network = networkFor(input, prepared, strategy);
  if (network === "capacity") return solveCapacity(input, prepared, "query");
  if (network) return solveFixed(network, prepared, input, true, strategy !== "flow");
  const { possible, canFinish, next } = querySolutions(search(input, prepared), input.picked,
    set => set, member => input.pool.indexOf(member));
  return { possible, canFinish, next };
}

export function validateExact(input: MaterialQuery, strategy: Strategy = "auto"): boolean {
  const prepared = prepare(input);
  if (!prepared) return false;
  const network = networkFor(input, prepared, strategy);
  if (network === "capacity") return solveCapacity(input, prepared, "exact").canFinish;
  if (network) return input.picked.length === prepared.branches[0]!.min &&
    solveFixed(network, prepared, input, false, strategy !== "flow").canFinish;
  const indices = prepared.selected.flatMap((selected, i) => selected ? [i] : []);
  return matchSet(input, prepared, indices) !== undefined;
}

/** Stream complete sets with their source facts. Use exists or validateExact to avoid listing alternatives. */
export function* enumerate<T extends MaterialCandidate>(input: MaterialQuery<T>, strategy: Strategy = "auto") {
  const prepared = prepare(input);
  if (!prepared) return;
  const network = networkFor(input, prepared, strategy);
  if (!network) {
    yield* search(input, prepared);
    return;
  }
  for (const indices of subsets(input, prepared)) {
    const members = indices.map(i => input.pool[i]!);
    const selected = input.pool.map(() => false);
    for (const i of indices) selected[i] = true;
    const exact = { ...input, picked: members.map(m => m.id) };
    const checked = network === "capacity"
      ? solveCapacity(exact, { ...prepared, selected }, "exact")
      : solveFixed(network, { ...prepared, selected }, exact, false, strategy !== "flow");
    if (checked.canFinish) yield members;
  }
}
