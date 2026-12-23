import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { Point2D, Segment2D } from '../index.js';

const graphOf = (...segments: Segment2D[]) => {
  const graph = new SpatialGraph();
  graph.addEdges(segments.map((endpoints) => ({ endpoints, attributes: { kind: 'old' } })));
  return graph;
};

const sorted = (segments: readonly Segment2D[]) =>
  segments
    .map((segment) => [...segment].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
    .sort((a, b) => a[0]![0] - b[0]![0] || a[0]![1] - b[0]![1] || a[1]![0] - b[1]![0]);

describe('addPolyline', () => {
  it('splits a crossed edge and leaves distant edges untouched in one revision', () => {
    const graph = graphOf(
      [
        [0, 0],
        [10, 0],
      ],
      [
        [100, 100],
        [110, 100],
      ],
    );
    const far = graph.getEdge([
      [100, 100],
      [110, 100],
    ])!;
    const revision = graph.revision;
    const result = graph.addPolyline(
      [
        [5, -5],
        [5, 5],
      ],
      { tolerance: 0.5, attributes: { kind: 'new' } },
    );

    expect(graph.revision).toBe(revision + 1);
    expect(result.edges.map((edge) => edge.endpoints)).toEqual([
      [
        [5, -5],
        [5, 0],
      ],
      [
        [5, 0],
        [5, 5],
      ],
    ]);
    expect(result.edges.every((edge) => edge.attributes.kind === 'new')).toBe(true);
    expect(result.joins).toBe(1);
    expect(result.collapsed).toBe(0);
    expect(result.splits).toHaveLength(1);
    expect(result.splits[0]!.removed.endpoints).toEqual([
      [0, 0],
      [10, 0],
    ]);
    expect(result.splits[0]!.edges.map((edge) => edge.endpoints)).toEqual([
      [
        [0, 0],
        [5, 0],
      ],
      [
        [5, 0],
        [10, 0],
      ],
    ]);
    expect(result.splits[0]!.edges.every((edge) => edge.attributes.kind === 'old')).toBe(true);
    expect(graph.getNodeType([5, 0])).toBe('junction');
    expect(graph.getEdge(far)?.key).toBe(far.key);
  });

  it('snaps vertices to nodes first, then onto edges, and edge hits near an end to that end', () => {
    const graph = graphOf([
      [0, 0],
      [10, 0],
    ]);
    const result = graph.addPolyline(
      [
        [0.1, 0.1],
        [4, 3],
        [4, 0.2],
        [9.7, 0.45],
      ],
      { tolerance: 0.5 },
    );

    expect(sorted(result.edges.map((edge) => edge.endpoints))).toEqual(
      sorted([
        [
          [0, 0],
          [4, 3],
        ],
        [
          [4, 3],
          [4, 0],
        ],
      ]),
    );
    expect(result.splits).toHaveLength(1);
    expect(result.joins).toBe(3);
    expect(graph.hasNode([9.7, 0])).toBe(false);
    // The last run lies along the split half [4,0]-[10,0]: it is reused, not duplicated.
    expect(graph.edgeCount).toBe(4);
  });

  it('nodes a stroke against its own earlier runs', () => {
    const graph = new SpatialGraph();
    const result = graph.addPolyline(
      [
        [0, 0],
        [10, 10],
        [10, 0],
        [0, 10],
      ],
      { tolerance: 0.1 },
    );

    expect(result.edges).toHaveLength(5);
    expect(result.joins).toBe(0);
    expect(result.splits).toEqual([]);
    expect(graph.getNodeDegree([5, 5])).toBe(4);
  });

  it('closes a stroke and reports collapsed runs', () => {
    const graph = new SpatialGraph();
    const closed = graph.addPolyline(
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
      ],
      { tolerance: 0.1, closed: true },
    );
    expect(closed.edges).toHaveLength(4);
    expect(graph.findPaths()[0]?.closed).toBe(true);

    const collapsed = new SpatialGraph().addPolyline(
      [
        [0, 0],
        [0.1, 0],
        [5, 0],
      ],
      { tolerance: 0.5 },
    );
    expect(collapsed.collapsed).toBe(1);
    expect(collapsed.edges.map((edge) => edge.endpoints)).toEqual([
      [
        [0, 0],
        [5, 0],
      ],
    ]);
  });

  it('reuses collinear overlaps and keeps the existing attributes', () => {
    const graph = graphOf([
      [0, 0],
      [10, 0],
    ]);
    const result = graph.addPolyline(
      [
        [5, 0],
        [15, 0],
      ],
      { tolerance: 0.1, attributes: { kind: 'new' } },
    );

    expect(result.edges.map((edge) => [edge.endpoints, edge.attributes.kind])).toEqual([
      [
        [
          [10, 0],
          [15, 0],
        ],
        'new',
      ],
    ]);
    expect(
      graph.getEdge([
        [5, 0],
        [10, 0],
      ])?.attributes.kind,
    ).toBe('old');
    expect(graph.edgeCount).toBe(3);
    expect(result.joins).toBe(2);
  });

  it('merges crossings within tolerance of each other or of a run end', () => {
    const graph = graphOf(
      [
        [5, -5],
        [5, 5],
      ],
      [
        [5.1, -5],
        [5.1, 5],
      ],
      [
        [9.9, -5],
        [9.9, 5],
      ],
    );
    const result = graph.addPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { tolerance: 0.5 },
    );

    // Both nearby crossings share one node; [10,0] snaps onto the edge at x=9.9.
    expect(result.edges).toHaveLength(2);
    const [first, second] = result.edges.map((edge) => edge.endpoints);
    expect(first![0]).toEqual([0, 0]);
    expect(first![1][0]).toBeCloseTo(5);
    expect(second![1]).toEqual([9.9, 0]);
    expect(graph.getNodeDegree(first![1])).toBe(6);
    expect(result.splits).toHaveLength(3);
    expect(result.joins).toBe(2);
  });

  it('assigns one node to a crossing of overlapping edges', () => {
    const graph = graphOf(
      [
        [3, 2],
        [0, 2],
      ],
      [
        [0, 2],
        [2, 2],
      ],
    );
    const result = graph.addPolyline(
      [
        [0, 4],
        [1, 0],
      ],
      { tolerance: 1e-9 },
    );

    expect(result.edges).toHaveLength(2);
    const crossing = result.edges[0]!.endpoints[1];
    expect(crossing[1]).toBeCloseTo(2);
    // The two existing edges overlap on [0,2]-crossing, so their shared piece merges.
    expect(graph.getNodeDegree(crossing)).toBe(5);
    expect(graph.getNodes().filter((node) => Math.abs(node.point[1] - 2) < 1e-6)).toHaveLength(4);
  });

  it('is a no-op along existing edges and rejects invalid input before mutation', () => {
    const graph = graphOf([
      [0, 0],
      [10, 0],
    ]);
    const revision = graph.revision;
    const along = graph.addPolyline(
      [
        [0, 0],
        [10, 0],
      ],
      { tolerance: 0.1 },
    );
    expect(along).toEqual({ edges: [], splits: [], joins: 2, collapsed: 0 });
    expect(graph.revision).toBe(revision);

    const invalid: Array<() => unknown> = [
      () => graph.addPolyline([[0, 0]], { tolerance: 1 }),
      () =>
        graph.addPolyline(
          [
            [0, 0],
            [1, 1],
          ],
          { tolerance: -1 },
        ),
      () =>
        graph.addPolyline(
          [
            [0, 0],
            [Number.NaN, 1],
          ],
          { tolerance: 1 },
        ),
      () =>
        graph.addPolyline(
          [
            [5, -5],
            [5, 5],
          ],
          { tolerance: 1, closed: 'yes' as unknown as boolean },
        ),
    ];
    for (const call of invalid) {
      expect(call).toThrow();
    }
    expect(graph.revision).toBe(revision);
    expect(graph.edgeCount).toBe(1);
  });

  it('throws before mutation when a contact rounds off its edge on a coarse grid', () => {
    const graph = new SpatialGraph({ coordinatePrecision: 0 });
    graph.addEdge([
      [0, 0],
      [3, 1],
    ]);
    const revision = graph.revision;
    const stroke: Point2D[] = [
      [1, -2],
      [2, 3],
    ];
    expect(() => graph.addPolyline(stroke, { tolerance: 0.01 })).toThrow(/rounds off/);
    expect(graph.revision).toBe(revision);
    expect(graph.addPolyline(stroke, { tolerance: 1 }).splits).toHaveLength(1);
  });

  it('requires attributes when edge fields are required', () => {
    const graph = new SpatialGraph<{}, { kind: string }>();
    const stroke: Point2D[] = [
      [0, 0],
      [1, 0],
    ];
    // @ts-expect-error kind is required
    expect(() => graph.addPolyline(stroke, { tolerance: 0 })).not.toThrow();
    const result = graph.addPolyline(
      [
        [0, 1],
        [1, 1],
      ],
      { tolerance: 0, attributes: { kind: 'wire' } },
    );
    expect(result.edges[0]!.attributes.kind).toBe('wire');
  });

  it('settles when merged contacts leave many pieces almost on one line', () => {
    // Exact coordinates from a failing property run: rounding them hides the slivers.
    const a: Point2D = [12.98, 11.89];
    const b: Point2D = [12.262500466272924, 9.605330432079576];
    const c: Point2D = [12.087394320612919, 9.047755599846406];
    const d: Point2D = [11.95392216031818, 8.622752142065789];
    const e: Point2D = [11.71547528753497, 7.863487099782407];
    const f: Point2D = [11.66574572583152, 7.70513770593721];
    const graph = graphOf(
      [a, b],
      [b, d],
      [d, e],
      [e, f],
      [f, [10.7, 4.63]],
      [f, [18.22, 11.32]],
      [
        [18.22, 11.32],
        [18.65, 17.82],
      ],
      [[18.65, 17.82], a],
      [a, c],
      [c, e],
      [f, d],
      [d, c],
      [c, b],
    );
    const before = new Set(graph.getNodes().map((node) => node.key));
    const revision = graph.revision;
    const stroke: Point2D[] = [
      [13.1, 6.37],
      [1.89, 16.6],
      [8.72, 2.15],
      [18.79, 19.63],
      [13.01, 5.45],
      [17.42, 19.18],
    ];
    graph.addPolyline(stroke, { tolerance: 2, attributes: {} });

    expect(graph.revision).toBe(revision + 1);
    // Two free stroke vertices and at most one contact per run: no nodes from sliver crossings.
    expect(graph.getNodes().filter((node) => !before.has(node.key)).length).toBeLessThanOrEqual(7);
    expect(graph.planarize().changed).toBe(false);
  });

  it('leaves nothing for planarize to fix after successive strokes', () => {
    const coordinate = fc.integer({ min: 0, max: 2000 }).map((value) => value / 100);
    const point = fc.tuple(coordinate, coordinate) as fc.Arbitrary<Point2D>;
    const strokes = fc.array(fc.array(point, { minLength: 2, maxLength: 6 }), {
      minLength: 1,
      maxLength: 4,
    });

    for (const tolerance of [1e-6, 0.3, 2]) {
      fc.assert(
        fc.property(strokes, (input) => {
          const graph = new SpatialGraph();

          for (const stroke of input) {
            graph.addPolyline(stroke, { tolerance });
          }
          expect(graph.planarize().changed).toBe(false);
        }),
        { numRuns: 200 },
      );
    }
  });
});

describe('addPolyline vertices on edges', () => {
  it('keeps a vertex that already lies on an edge instead of its rounded projection', () => {
    const graph = graphOf([
      [1000, 0],
      [0, 0],
    ]);
    const result = graph.addPolyline(
      [
        [300, 0],
        [300, 600],
      ],
      { tolerance: 1 },
    );
    expect(result.edges[0]!.endpoints).toEqual([
      [300, 0],
      [300, 600],
    ]);
    expect(graph.getNodeDegree([300, 0])).toBe(3);
  });
});
