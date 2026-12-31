import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { NodeInput, PathSource, Point2D, SpatialEdge } from '../index.js';

const line = (length: number) => {
  const graph = new SpatialGraph();
  for (let i = 1; i < length; i++) {
    graph.addEdge([
      [i - 1, 0],
      [i, 0],
    ]);
  }
  return graph;
};

describe('getShortestPathTree', () => {
  it('leads every node to its nearest source, cheapest first', () => {
    const graph = line(6);
    graph.addNode([50, 50]);
    const revision = graph.revision;
    const tree = graph.getShortestPathTree([[0, 0], graph.getNode([5, 0])!]);

    expect(tree.entries.map(({ node, cost }) => [node.point[0], cost])).toEqual([
      [0, 0],
      [5, 0],
      [1, 1],
      [4, 1],
      [2, 2],
      [3, 2],
    ]);
    const entry = tree.get([3, 0])!;
    expect(entry.next!.point).toEqual([4, 0]);
    expect(entry.edge!.otherEnd(entry.node)).toBe(entry.next);
    expect(entry.source.point).toEqual([5, 0]);

    const path = tree.pathFrom([3, 0])!;
    expect(path.nodes.map(({ point }) => point[0])).toEqual([3, 4, 5]);
    expect(path).toMatchObject({ length: 2, cost: 2, closed: false });
    expect(path.edges).toHaveLength(2);
    expect(graph.revision).toBe(revision);
  });

  it('describes a source as its own entry with a one-node path', () => {
    const tree = line(2).getShortestPathTree([{ node: [0, 0], cost: 3 }]);
    const entry = tree.get([0, 0])!;
    expect(entry).toMatchObject({ cost: 3, next: null, edge: null });
    expect(entry.source).toBe(entry.node);
    expect(tree.pathFrom([0, 0])).toMatchObject({
      nodes: [entry.node],
      edges: [],
      length: 0,
      cost: 0,
    });
  });

  it('returns null for unreachable and missing nodes, and no entries without sources', () => {
    const graph = line(3);
    graph.addNode([50, 50]);
    const tree = graph.getShortestPathTree([
      [0, 0],
      [99, 99],
    ]);
    for (const point of [
      [50, 50],
      [99, 99],
    ] as Point2D[]) {
      expect(tree.get(point)).toBeNull();
      expect(tree.pathFrom(point)).toBeNull();
    }
    expect(graph.getShortestPathTree([]).entries).toEqual([]);
    expect(graph.getShortestPathTree([[99, 99]]).entries).toEqual([]);
  });

  it('lets starting costs change the nearest source, even for a source', () => {
    const graph = line(6);
    const sources = (cost: number | null): PathSource[] => [
      { node: [0, 0], cost },
      { node: [5, 0] },
    ];
    expect(graph.getShortestPathTree(sources(0)).get([1, 0])!.source.point).toEqual([0, 0]);

    const later = graph.getShortestPathTree(sources(4)).get([1, 0])!;
    expect(later.source.point).toEqual([5, 0]);
    expect(later.cost).toBe(4);

    const beaten = graph.getShortestPathTree(sources(20)).get([0, 0])!;
    expect(beaten.source.point).toEqual([5, 0]);
    expect(beaten.cost).toBe(5);

    for (const cost of [null, Infinity]) {
      const tree = graph.getShortestPathTree(sources(cost));
      expect(tree.entries.every(({ source }) => source.point[0] === 5)).toBe(true);
    }
    const repeated = graph.getShortestPathTree([{ node: [0, 0], cost: 7 }, [0, 0]]);
    expect(repeated.get([0, 0])!.cost).toBe(0);
  });

  it('keeps the starting cost out of the path cost', () => {
    const graph = line(3);
    const tree = graph.getShortestPathTree([{ node: [0, 0], cost: 10 }], { cost: () => 2 });
    expect(tree.get([2, 0])!.cost).toBe(14);
    expect(tree.pathFrom([2, 0])).toMatchObject({ cost: 4, length: 2 });
  });

  it('gives equal costs to the source listed first', () => {
    const graph = line(5);
    const ends: NodeInput[] = [
      [0, 0],
      [4, 0],
    ];
    expect(graph.getShortestPathTree(ends).get([2, 0])!.source.point).toEqual([0, 0]);
    expect(graph.getShortestPathTree(ends.toReversed()).get([2, 0])!.source.point).toEqual([4, 0]);

    // Also through free edges, where the later source settles nodes at the same cost.
    for (const sources of [ends, ends.toReversed()]) {
      const free = graph.getShortestPathTree(sources, { cost: () => 0 });
      expect(new Set(free.entries.map(({ source }) => source.key)).size).toBe(1);
      expect(free.entries[0]!.source.point).toEqual(sources[0]);
    }
  });

  it('closes null-cost edges', () => {
    const graph = line(4);
    const tree = graph.getShortestPathTree([[0, 0]], {
      cost: (edge) => (edge.source.point[0] === 1 ? null : edge.length),
    });
    expect(tree.get([1, 0])).not.toBeNull();
    expect(tree.get([2, 0])).toBeNull();
  });

  it('keeps describing the graph at the call after edits', () => {
    const graph = line(3);
    const tree = graph.getShortestPathTree([[0, 0]]);
    graph.clear();
    expect(tree.pathFrom([2, 0])).toMatchObject({ length: 2, cost: 2 });
    expect(Object.isFrozen(tree) && Object.isFrozen(tree.entries[0])).toBe(true);
  });

  it('handles a long chain', () => {
    const tree = line(10_000).getShortestPathTree([[0, 0]]);
    expect(tree.pathFrom([9999, 0])!.cost).toBe(9999);
  });

  it('rejects invalid input, overflow and mutation from the callback', () => {
    const graph = line(4);
    expect(() => graph.getShortestPathTree(undefined as never)).toThrow(TypeError);
    for (const cost of [-1, NaN, -Infinity, '1' as never]) {
      expect(() => graph.getShortestPathTree([{ node: [0, 0], cost }])).toThrow(RangeError);
      expect(() => graph.getShortestPathTree([[0, 0]], { cost: () => cost })).toThrow(RangeError);
    }
    expect(() => graph.getShortestPathTree([[0, 0]], { cost: () => Number.MAX_VALUE })).toThrow(
      /overflow/,
    );
    expect(() =>
      graph.getShortestPathTree([[0, 0]], {
        cost: () => {
          graph.clear();
          return 1;
        },
      }),
    ).toThrow(/callback/);
  });

  it('matches getShortestPath from every node to every source', () => {
    const at = (i: number): Point2D => [i % 4, Math.floor(i / 4)];
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(15), fc.nat(15), fc.option(fc.nat(6), { freq: 8 })), {
          maxLength: 30,
        }),
        fc.uniqueArray(fc.record({ node: fc.nat(15), cost: fc.option(fc.nat(8), { freq: 8 }) }), {
          maxLength: 4,
          selector: ({ node }) => node,
        }),
        (edges, sources) => {
          const graph = new SpatialGraph();
          for (let i = 0; i < 16; i++) {
            graph.addNode(at(i));
          }
          for (const [a, b, fare] of edges) {
            graph.addEdge([at(a), at(b)], { fare });
          }
          const cost = (edge: SpatialEdge) => edge.attributes.fare as number | null;
          const tree = graph.getShortestPathTree(
            sources.map(({ node, cost }) => ({ node: at(node), cost })),
            { cost },
          );

          for (const node of graph.getNodes()) {
            let best: { cost: number; source: Point2D } | null = null;
            for (const source of sources) {
              const path = graph.getShortestPath(node, at(source.node), { cost });
              if (source.cost !== null && path && (!best || path.cost + source.cost < best.cost)) {
                best = { cost: path.cost + source.cost, source: at(source.node) };
              }
            }
            const entry = tree.get(node);
            expect(entry && { cost: entry.cost, source: entry.source.point }).toEqual(best);

            const path = tree.pathFrom(node);
            if (entry && path) {
              const start = sources.find(
                ({ node }) => graph.getNodeKey(at(node)) === entry.source.key,
              )!;
              expect(path.nodes.at(-1)).toBe(entry.source);
              expect(path.cost + start.cost!).toBe(entry.cost);
              expect(graph.getPathLength(path.nodes)).toBeCloseTo(path.length, 9);
              expect(path.edges.reduce((sum, edge) => sum + cost(edge)!, 0)).toBe(path.cost);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
