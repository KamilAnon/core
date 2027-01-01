import type { Branch, Prepared } from "./prepare.js";
import { ResidualNetwork } from "./residual-network.js";
import type { MaterialQuery, MaterialResult } from "./selection-contract.js";

type Group = Branch["groups"][number];
type Network = { groups: Group[]; shared: number; buckets: number[][] };

// One equality group keeps the number of graphs linear in the pool size.
// Every other constraint must be proved by capacities alone.
export function fixedNetwork({ branches }: Prepared): Network | undefined {
  if (branches.length !== 1) return;
  const { groups, sameAttribute } = branches[0]!;
  if (sameAttribute || groups.some(g => g.min !== g.max || g.includes) ||
      groups.filter(g => g.same).length > 1) return;
  const shared = groups.findIndex(g => g.same);
  if (shared < 0) return { groups, shared, buckets: [[]] };
  const buckets = new Map<string, number[]>();
  const group = groups[shared]!;
  for (const i of group.eligible) for (const key of group.same![i]!) {
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(i);
  }
  return { groups, shared, buckets: [...buckets.values()] };
}

// With one group, count available values in each bucket and reject duplicate
// mandatory values. Bucket indices serve as stamps so total scan cost stays linear.
function singleGroup({ groups, shared, buckets }: Network, selected: boolean[],
  count: number, picked: number, next: boolean[] | undefined) {
  const { eligible, different: values } = groups[0]!;
  const seen = new Array<number>(selected.length), used = new Array<number>(selected.length);
  let possible = false;
  for (const [stamp, bucket] of buckets.entries()) {
    const cards = shared < 0 ? eligible : bucket;
    let distinct = 0, mandatory = 0;
    for (const i of cards) {
      const value = values?.[i] ?? i;
      if (seen[value] !== stamp) distinct++;
      seen[value] = stamp;
      if (selected[i] && used[value] !== stamp) {
        mandatory++;
        used[value] = stamp;
      }
    }
    if (distinct < count || mandatory !== picked) continue;
    possible = true;
    if (!next) return true;
    for (const i of cards) if (used[values?.[i] ?? i] !== stamp) next[i] = true;
  }
  return possible;
}

function connectGroup(graph: ResidualNetwork, cards: number[], sink: number, group: Group, eligible: number[]) {
  const target = graph.node();
  graph.connect(target, sink, group.min);
  const byValue = new Array<number>(cards.length);
  for (const i of eligible) {
    if (!group.different) {
      graph.connect(cards[i]!, target);
      continue;
    }
    const value = group.different[i]!;
    if (byValue[value] === undefined) {
      byValue[value] = graph.node();
      graph.connect(byValue[value], target);
    }
    graph.connect(cards[i]!, byValue[value]!);
  }
}

function fullFlow({ groups, shared, buckets }: Network, selected: boolean[],
  demand: number, picked: number, next: boolean[] | undefined) {
  let possible = false;
  for (const bucket of buckets) {
    const graph = new ResidualNetwork();
    const source = graph.node(), optional = graph.node(), sink = graph.node();
    // A full flow saturates the source cut, including every picked instance.
    graph.connect(source, optional, demand - picked);
    const cards = selected.map(required => {
      const node = graph.node();
      graph.connect(required ? source : optional, node);
      return node;
    });
    groups.forEach((group, i) => connectGroup(graph, cards, sink, group, i === shared ? bucket : group.eligible));
    let flow = 0;
    while (flow < demand) {
      const sent = graph.augment(source, sink);
      if (!sent) break;
      flow += sent;
    }
    if (flow < demand) continue;
    possible = true;
    if (!next) return true;
    // Used cards can reach the optional entry directly. For an unused card,
    // a path back closes a residual cycle that puts that card in a full flow.
    const reachable = graph.reaching(optional);
    cards.forEach((node, i) => {
      if (!selected[i] && reachable[node]) next[i] = true;
    });
  }
  return possible;
}

/** A forced member is itself a legal next choice, even if it fills the last slot. */
export function solveFixed(network: Network, { selected, required }: Prepared, input: MaterialQuery,
  listNext: boolean, optimizeSingle: boolean): MaterialResult {
  const picked = input.picked.length;
  const demand = network.groups.reduce((n, g) => n + g.min, 0);
  const next = listNext && picked < demand ? selected.map(() => false) : undefined;
  const solve = optimizeSingle && network.groups.length === 1 ? singleGroup : fullFlow;
  let possible = false;
  if (!required || required.some((allowed, i) => allowed && selected[i])) {
    possible = solve(network, selected, demand, picked, next);
  } else if (picked < demand) {
    for (const [i, allowed] of required.entries()) {
      if (!allowed) continue;
      const forced = selected.slice();
      forced[i] = true;
      if (!solve(network, forced, demand, picked + 1, picked + 1 < demand ? next : undefined)) continue;
      possible = true;
      if (!next) break;
      next[i] = true;
    }
  }
  return { possible, canFinish: possible && picked === demand,
    next: next ? input.pool.filter((_, i) => next[i]).map(card => card.id) : [] };
}
