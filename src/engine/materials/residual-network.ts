type Edge = { to: number; capacity: number; reverse: number };

/** Integral flow with paired residual edges. */
export class ResidualNetwork {
  private readonly edges: Edge[][] = [];

  node(): number {
    return this.edges.push([]) - 1;
  }

  connect(from: number, to: number, capacity = 1) {
    const out = this.edges[from]!, incoming = this.edges[to]!;
    const edge = { to, capacity, reverse: incoming.length };
    out.push(edge);
    incoming.push({ to: from, capacity: 0, reverse: out.length - 1 });
    return edge;
  }

  private reverse(edge: Edge) {
    return this.edges[edge.to]![edge.reverse]!;
  }

  disconnect(edge: Edge) {
    edge.capacity = this.reverse(edge).capacity = 0;
  }

  /** Push the entire bottleneck along a shortest path, or return zero if blocked. */
  augment(source: number, sink: number): number {
    const queue = [source];
    const parent = new Array<Edge | undefined>(this.edges.length);
    for (const from of queue) {
      for (const edge of this.edges[from]!) {
        if (!edge.capacity || edge.to === source || parent[edge.to]) continue;
        parent[edge.to] = edge;
        if (edge.to === sink) {
          let amount = Infinity;
          for (let current = sink; current !== source;) {
            const step = parent[current]!;
            amount = Math.min(amount, step.capacity);
            current = this.reverse(step).to;
          }
          for (let current = sink; current !== source;) {
            const step = parent[current]!;
            const back = this.reverse(step);
            step.capacity -= amount;
            back.capacity += amount;
            current = back.to;
          }
          return amount;
        }
        queue.push(edge.to);
      }
    }
    return 0;
  }

  /** Traverse positive residual edges backwards once. */
  reaching(target: number): boolean[] {
    const queue = [target];
    const seen = new Array<boolean>(this.edges.length).fill(false);
    seen[target] = true;
    for (const from of queue) {
      for (const edge of this.edges[from]!) {
        if (seen[edge.to] || !this.reverse(edge).capacity) continue;
        seen[edge.to] = true;
        queue.push(edge.to);
      }
    }
    return seen;
  }
}
