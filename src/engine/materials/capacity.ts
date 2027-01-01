import type { Branch, Prepared } from "./prepare.js";
import { ResidualNetwork } from "./residual-network.js";
import type { MaterialQuery, MaterialResult } from "./selection-contract.js";

type Category = { groups: number[]; required: boolean; members: number[]; picked: number };

function classify({ groups }: Branch, { selected, required }: Prepared) {
  const options = selected.map((): number[] => []);
  groups.forEach(({ eligible }, g) => {
    for (const i of eligible) options[i]!.push(g);
  });
  const classes = new Map<string, Category>();
  for (const [i, seats] of options.entries()) {
    if (!seats.length) {
      if (selected[i]) return;
      continue;
    }
    const hit = required?.[i] ?? false;
    // Ordered, comma-separated integers, with no limit on the number of groups.
    const key = Number(hit) + ":" + seats.join(",");
    let category = classes.get(key);
    if (!category) {
      category = { groups: seats, required: hit, members: [], picked: 0 };
      classes.set(key, category);
    }
    category.members.push(i);
    if (selected[i]) category.picked++;
  }
  return [...classes.values()];
}

/** Balance lower bounds via a temporary source and sink. Only the surplus above
 * each lower bound can ever return along its reverse edge. */
function balance(graph: ResidualNetwork, net: number[]) {
  const start = graph.node(), end = graph.node();
  const temporary = [];
  let remaining = 0;
  for (const [node, amount] of net.entries()) {
    if (amount > 0) {
      temporary.push(graph.connect(start, node, amount));
      remaining += amount;
    } else if (amount < 0) temporary.push(graph.connect(node, end, -amount));
  }
  while (remaining) {
    const sent = graph.augment(start, end);
    if (!sent) return false;
    remaining -= sent;
  }
  for (const edge of temporary) graph.disconnect(edge);
  return true;
}

function feasible({ groups }: Branch, classes: Category[], { selected, required }: Prepared,
  exact: boolean, next?: boolean[]) {
  const graph = new ResidualNetwork();
  const net: number[] = [];
  function bound(from: number, to: number, min: number, max: number) {
    net[from] = (net[from] ?? 0) - min;
    net[to] = (net[to] ?? 0) + min;
    graph.connect(from, to, max - min);
  }

  const source = graph.node(), sink = graph.node();
  graph.connect(sink, source, selected.length);
  const entry = required ? graph.node() : source;
  const limit = (c: Category) => exact ? c.picked : c.members.length;
  if (required) {
    const available = classes.reduce((n, c) => n + (c.required ? limit(c) : 0), 0);
    if (!available) return false;
    bound(source, entry, 1, available);
  }
  const targets = groups.map(g => {
    const target = graph.node();
    bound(target, sink, g.min, Math.min(g.max, selected.length));
    return target;
  });
  const nodes = classes.map(c => {
    const node = graph.node();
    bound(c.required ? entry : source, node, c.picked, limit(c));
    for (const g of c.groups) graph.connect(node, targets[g]!, limit(c));
    return node;
  });
  if (!balance(graph, net)) return false;
  if (!next) return true;

  // A used surplus gives a direct reverse edge. Otherwise a path back to
  // the class's own entry closes a cycle that admits one more member.
  const optional = graph.reaching(source);
  const mandatory = required && graph.reaching(entry);
  classes.forEach((c, i) => {
    if (!(c.required ? mandatory! : optional)[nodes[i]!]) return;
    for (const member of c.members) if (!selected[member]) next[member] = true;
  });
  return true;
}

export function solveCapacity(input: MaterialQuery, prepared: Prepared,
  mode: "exists" | "exact" | "query"): MaterialResult {
  const next = mode === "query" ? prepared.selected.map(() => false) : undefined;
  let possible = false, canFinish = false;
  for (const branch of prepared.branches) {
    const enough = input.picked.length >= branch.min;
    if (mode === "exact" && !enough) continue;
    const classes = classify(branch, prepared);
    if (!classes) continue;
    if (mode !== "exact") {
      if (!feasible(branch, classes, prepared, false, next)) continue;
      possible = true;
      if (mode === "exists") break;
    }
    if (enough && !canFinish && feasible(branch, classes, prepared, true)) {
      canFinish = possible = true;
      if (mode === "exact") break;
    }
  }
  return { possible, canFinish, next: next ? input.pool.filter((_, i) => next[i]).map(c => c.id) : [] };
}
