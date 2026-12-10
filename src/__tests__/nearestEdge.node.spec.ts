import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { NearestEdgeOptions, Point2D } from '../index.js';

const both = <N extends object, E extends object>(
  graph: SpatialGraph<N, E>,
  point: Point2D,
  options: NearestEdgeOptions<N, E>,
) => {
  const indexed = graph.findNearestEdge(point, options);
  const scanned = graph.findNearestEdge(point, { ...options, scan: true });
  expect(indexed?.edge.key).toBe(scanned?.edge.key);
  expect(indexed?.distance).toBe(scanned?.distance);
  return indexed;
};

describe('nearest edge options', () => {
  it('skips edges incident to excluded nodes, by coordinates or snapshot', () => {
    const graph = new SpatialGraph();
    const dragged = graph.addNode([5, 1]);
    graph.addEdge([dragged.point, [5, 10]]);
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    expect(both(graph, [5, 2], {})?.edge.endpoints).toEqual([
      [5, 1],
      [5, 10],
    ]);
    for (const excluded of [dragged, dragged.point]) {
      const hit = both(graph, [5, 2], { excludeNodes: [excluded] });
      expect(hit?.point).toEqual([5, 0]);
      expect(hit?.distance).toBe(2);
    }
  });

  it('skips excluded edges in either orientation and ignores absent entries', () => {
    const graph = new SpatialGraph();
    const near = graph.addEdge([
      [0, 1],
      [10, 1],
    ]).edge!;
    graph.addEdge([
      [0, 5],
      [10, 5],
    ]);
    for (const excluded of [near, [near.endpoints[1], near.endpoints[0]] as const]) {
      expect(
        both(graph, [5, 0], {
          excludeEdges: [
            excluded,
            [
              [99, 99],
              [100, 100],
            ],
          ],
        })?.point,
      ).toEqual([5, 5]);
    }
  });

  it('returns null beyond an inclusive maxDistance', () => {
    const graph = new SpatialGraph();
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    expect(both(graph, [5, 3], { maxDistance: 3 })?.distance).toBe(3);
    expect(both(graph, [5, 3], { maxDistance: 2.9 })).toBeNull();
    expect(both(graph, [5, 0], { maxDistance: 0 })?.distance).toBe(0);
    expect(both(new SpatialGraph(), [0, 0], { maxDistance: 1 })).toBeNull();
  });

  it('defers endpoint projections to nodes with endpointTolerance', () => {
    const graph = new SpatialGraph();
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    graph.addEdge([
      [0, 5],
      [10, -5],
    ]);
    expect(both(graph, [0, 0.5], {})?.t).toBe(0);
    const interior = both(graph, [0, 0.5], { endpointTolerance: 0.1 });
    expect(interior?.edge.endpoints).toEqual([
      [0, 5],
      [10, -5],
    ]);
    expect(interior?.clamped).toBe(false);
    expect(interior!.t).toBeGreaterThan(0);
    expect(interior!.t).toBeLessThan(1);
    expect(both(graph, [0, 0.5], { endpointTolerance: 0 })?.edge.endpoints).toEqual([
      [0, 5],
      [10, -5],
    ]);
    expect(both(graph, [20, 0], { endpointTolerance: 0 })).toBeNull();
  });

  it('calls filter with snapshots, combines with other options, and guards mutation', () => {
    const graph = new SpatialGraph<{}, { kind?: string }>();
    graph.addEdge(
      [
        [0, 1],
        [10, 1],
      ],
      { kind: 'wall' },
    );
    graph.addEdge(
      [
        [0, 3],
        [10, 3],
      ],
      { kind: 'door' },
    );
    graph.addEdge(
      [
        [0, 9],
        [10, 9],
      ],
      { kind: 'wall' },
    );
    const seen: string[] = [];
    const hit = both(graph, [5, 0], {
      filter: (edge) => {
        seen.push(edge.attributes.kind!);
        return edge.attributes.kind === 'wall';
      },
      excludeEdges: [
        [
          [0, 1],
          [10, 1],
        ],
      ],
    });
    expect(hit?.point).toEqual([5, 9]);
    expect(seen).toContain('door');
    expect(both(graph, [5, 0], { filter: () => false })).toBeNull();
    const calls: string[] = [];
    graph.findNearestEdge([5, 0], {
      maxDistance: 2,
      filter: (edge) => {
        calls.push(edge.key);
        return true;
      },
    });
    expect(calls).toHaveLength(1);
    expect(
      both(graph, [5, 0], { filter: (edge) => edge.attributes.kind === 'wall', maxDistance: 5 })
        ?.point,
    ).toEqual([5, 1]);
    expect(() =>
      graph.findNearestEdge([5, 0], {
        filter: () => {
          graph.addNode([50, 50]);
          return true;
        },
      }),
    ).toThrow(/inside a graph callback/);
    expect(graph.hasNode([50, 50])).toBe(false);
    expect(graph.findNearestEdge([5, 0])?.point).toEqual([5, 1]);
    // Read-only queries stay available inside traversal callbacks.
    graph.bfs((node) => {
      expect(graph.findNearestEdge(node.point, { maxDistance: 0 })?.distance).toBe(0);
    });
  });

  it('keeps insertion-order ties among accepted edges', () => {
    const graph = new SpatialGraph();
    const keys = [1, -1, 2, -2].map(
      (y) =>
        graph.addEdge([
          [-5, y * 3],
          [5, y * 3],
        ]).edge!.key,
    );
    graph.addEdge([
      [-5, 3],
      [-5, -3],
    ]);
    expect(both(graph, [0, 0], { excludeEdges: [graph.getEdges()[0]!] })?.edge.key).toBe(keys[1]);
  });

  it('rejects invalid options before searching', () => {
    const graph = new SpatialGraph();
    graph.addEdge([
      [0, 0],
      [1, 0],
    ]);
    for (const name of ['maxDistance', 'endpointTolerance'] as const) {
      expect(() => graph.findNearestEdge([0, 0], { [name]: -1 })).toThrow(RangeError);
      expect(() => graph.findNearestEdge([0, 0], { [name]: NaN })).toThrow(RangeError);
    }
    expect(() =>
      graph.findNearestEdge([0, 0], { filter: 'wall' as unknown as () => boolean }),
    ).toThrow(TypeError);
    expect(() =>
      graph.findNearestEdge([0, 0], { excludeNodes: [0, 0] as unknown as Point2D[] }),
    ).toThrow(TypeError);
    expect(() => graph.findNearestEdge([0, 0], { excludeEdges: {} as unknown as [] })).toThrow(
      TypeError,
    );
    expect(() => graph.findNearestEdge([0, 0], { excludeNodes: [[Infinity, 0]] })).toThrow(
      /finite/,
    );
  });

  it('matches the reference scan for every option after geometry edits', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: -30, max: 30 }), fc.integer({ min: -30, max: 30 })), {
          minLength: 3,
          maxLength: 30,
        }),
        fc.double({ min: 0, max: 40, noNaN: true }),
        fc.double({ min: 0, max: 3, noNaN: true }),
        (points, maxDistance, endpointTolerance) => {
          const graph = new SpatialGraph();
          for (let i = 1; i < points.length; i++) {
            graph.addEdge([points[i - 1]!, points[i]!]);
          }
          const compare = () => {
            const nodes = graph.getNodes();
            const edges = graph.getEdges();
            const options: NearestEdgeOptions[] = [
              { maxDistance },
              { endpointTolerance },
              { excludeNodes: nodes.filter((_, index) => index % 3 === 0) },
              { excludeEdges: edges.filter((_, index) => index % 2 === 0) },
              { filter: (edge) => edge.length > 5 },
              {
                maxDistance,
                endpointTolerance,
                excludeNodes: nodes.slice(0, 2),
                excludeEdges: edges.slice(-2),
                filter: (edge) => edge.endpoints[0][0] % 2 === 0,
              },
            ];
            for (const point of [
              [0, 0],
              [100, -20],
              [-5, 15],
            ] as const) {
              for (const option of options) {
                both(graph, point, option);
              }
            }
          };
          compare();
          const first = graph.getNodes()[0];
          if (first) {
            graph.moveNode(first, [70, 70]);
          }
          compare();
        },
      ),
    );
  });
});
