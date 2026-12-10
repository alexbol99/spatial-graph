import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { Point2D } from '../index.js';

// A dragged spur [d, anchor] next to a horizontal wall from [0, 0] to [10, 0].
const setup = (dragged: Point2D = [5, 3]) => {
  const graph = new SpatialGraph<{ name?: string }, { layer?: string }>();
  graph.addEdge([dragged, [5, 10]], { layer: 'spur' });
  graph.addEdge(
    [
      [0, 0],
      [10, 0],
    ],
    { layer: 'wall' },
  );
  graph.mergeNodeAttributes(dragged, { name: 'dragged' });
  return graph;
};

describe('snapPoint', () => {
  it('prefers nodes, then edge interiors, and reports null out of reach', () => {
    const graph = setup();

    const node = graph.snapPoint([0.3, 0.2], { tolerance: 0.5 });
    expect(node?.kind).toBe('node');
    expect(node?.kind === 'node' && node.node.point).toEqual([0, 0]);

    const edge = graph.snapPoint([4, 0.4], { tolerance: 0.5 });
    expect(edge).toMatchObject({ kind: 'edge', point: [4, 0], t: 0.4 });
    expect(edge?.distance).toBeCloseTo(0.4);
    expect(edge?.kind === 'edge' && edge.edge.attributes.layer).toBe('wall');

    expect(graph.snapPoint([4, 2], { tolerance: 0.5 })).toBeNull();
    expect(new SpatialGraph().snapPoint([0, 0], { tolerance: 1 })).toBeNull();
  });

  it('lets a node within tolerance win over a closer edge', () => {
    const graph = setup();
    // The wall is 0.1 away; the isolated node at [5, 0.45] is 0.35 away.
    graph.addNode([5, 0.45]);
    const hit = graph.snapPoint([5, 0.1], { tolerance: 0.4 });
    expect(hit?.kind).toBe('node');
  });

  it('turns edge hits near an endpoint into node hits on that endpoint', () => {
    const graph = setup();
    // The projection [9.7, 0] is within 0.5 of [10, 0], although the point is 0.5 from it.
    const hit = graph.snapPoint([9.7, 0.4], { tolerance: 0.5 });
    expect(hit?.kind).toBe('node');
    expect(hit?.kind === 'node' && hit.node.point).toEqual([10, 0]);
  });

  it('skips excluded nodes and their incident edges', () => {
    const graph = setup();
    expect(graph.snapPoint([5, 3], { tolerance: 0.5 })?.kind).toBe('node');
    expect(graph.snapPoint([5, 3], { tolerance: 0.5, excludeNodes: [[5, 3]] })).toBeNull();
    const dragged = graph.getNode([5, 3])!;
    expect(graph.snapPoint([5, 0.2], { tolerance: 0.5, excludeNodes: [dragged] })?.kind).toBe(
      'edge',
    );
  });

  it('uses positionTolerance as the minimum radius', () => {
    const graph = setup();
    const hit = graph.snapPoint([4, 1e-10], { tolerance: 0 });
    expect(hit?.kind).toBe('edge');
  });

  it('rejects invalid options without changing the graph', () => {
    const graph = setup();
    const revision = graph.revision;
    expect(() => graph.snapPoint([0, 0], { tolerance: -1 })).toThrow(RangeError);
    expect(() => graph.snapPoint([0, 0], { tolerance: Number.NaN })).toThrow(RangeError);
    expect(() => graph.snapPoint([0, 0], { tolerance: Infinity })).toThrow(RangeError);
    expect(() => graph.snapPoint([0, 0], null as never)).toThrow(TypeError);
    expect(() => graph.snapPoint([0, 0], { tolerance: 1, excludeNodes: [0, 0] as never })).toThrow(
      TypeError,
    );
    expect(() => graph.snapPoint([Number.NaN, 0], { tolerance: 1 })).toThrow();
    expect(graph.revision).toBe(revision);
  });

  it('reports canonical split points on a quantized graph', () => {
    const graph = new SpatialGraph({ coordinatePrecision: 0 });
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    expect(graph.snapPoint([4.4, 0.3], { tolerance: 0.5 })).toMatchObject({
      kind: 'edge',
      point: [4, 0],
      t: 0.4,
    });
    graph.addEdge([
      [0, 0],
      [10, 3],
    ]);
    // [5.5, 1.65] lies on the diagonal but rounds to [6, 2], about 0.19 off it.
    expect(() => graph.snapPoint([5.5, 1.65], { tolerance: 0.1 })).toThrow(/rounds off/);
    expect(() => graph.moveNode([10, 0], [5.5, 1.65], { snapTolerance: 0.1 })).toThrow(
      /rounds off/,
    );
    expect(graph.edgeCount).toBe(2);
  });
});

describe('moveNode with snapTolerance', () => {
  it('merges into a nearby node in one revision', () => {
    const graph = setup();
    const revision = graph.revision;
    const result = graph.moveNode([5, 3], [10.2, 0.1], { snapTolerance: 0.5 });

    expect(result.snapped).toBe('node');
    expect(result.node.point).toEqual([10, 0]);
    expect(result.node.attributes.name).toBe('dragged');
    expect(result.mergedNodes).toBe(1);
    expect(result.splitEdge).toBeNull();
    expect(graph.revision).toBe(revision + 1);
    expect(
      graph.hasEdge([
        [10, 0],
        [5, 10],
      ]),
    ).toBe(true);
  });

  it('splits a nearby edge and joins the node to it in one revision', () => {
    const graph = setup();
    const revision = graph.revision;
    const wall = graph.getEdge([
      [0, 0],
      [10, 0],
    ])!;
    const result = graph.moveNode([5, 3], [4, 0.3], { snapTolerance: 0.5 });

    expect(result).toMatchObject({
      changed: true,
      snapped: 'edge',
      moved: [{ from: graph.getNodeKey([5, 3]), to: graph.getNodeKey([4, 0]) }],
      mergedNodes: 0,
      mergedEdges: 0,
      collapsedEdges: 0,
    });
    expect(result.node.point).toEqual([4, 0]);
    expect(result.node.attributes.name).toBe('dragged');
    expect(result.node.type).toBe('junction');
    expect(result.splitEdge?.key).toBe(wall.key);
    expect(graph.revision).toBe(revision + 1);
    expect(graph.getEdge(wall)).toBeNull();
    expect(
      graph.getEdge([
        [0, 0],
        [4, 0],
      ])?.attributes.layer,
    ).toBe('wall');
    expect(
      graph.getEdge([
        [4, 0],
        [10, 0],
      ])?.attributes.layer,
    ).toBe('wall');
    expect(
      graph.getEdge([
        [4, 0],
        [5, 10],
      ])?.attributes.layer,
    ).toBe('spur');
    expect(graph.hasNode([5, 3])).toBe(false);
    expect(graph.edgeCount).toBe(3);
    expect(graph.findNearestEdge([4, -1])?.edge.endpoints).toBeDefined();
  });

  it('merges the moved edge into a coinciding split half', () => {
    const graph = new SpatialGraph<{}, { id?: string }>();
    graph.addEdge(
      [
        [0, 0],
        [10, 0],
      ],
      { id: 'wall' },
    );
    graph.addEdge(
      [
        [0, 0],
        [3, 3],
      ],
      { id: 'brace' },
    );
    const result = graph.moveNode([3, 3], [3, 0.2], {
      snapTolerance: 0.5,
      mergeEdgeAttributes: (winner, incoming) => ({ id: `${winner.id}+${incoming.id}` }),
    });

    expect(result.snapped).toBe('edge');
    expect(result.mergedEdges).toBe(1);
    expect(graph.edgeCount).toBe(2);
    expect(
      graph.getEdge([
        [0, 0],
        [3, 0],
      ])?.attributes.id,
    ).toBe('wall+brace');
    expect(
      graph.getEdge([
        [3, 0],
        [10, 0],
      ])?.attributes.id,
    ).toBe('wall');
  });

  it('ignores its own edges and moves plainly when nothing is in reach', () => {
    const graph = setup();
    // [5, 3.3] lies on the dragged node's own spur; that edge is ignored.
    const result = graph.moveNode([5, 3], [5, 3.3], { snapTolerance: 0.5 });
    expect(result.snapped).toBeNull();
    expect(result.node.point).toEqual([5, 3.3]);
    expect(result.splitEdge).toBeNull();
    expect(result.changed).toBe(true);
  });

  it('returns the node snapshot for plain moves and no-ops', () => {
    const graph = setup();
    const plain = graph.moveNode([5, 3], [5, 2]);
    expect(plain).toMatchObject({ changed: true, snapped: null, splitEdge: null });
    expect(plain.node.point).toEqual([5, 2]);

    const revision = graph.revision;
    const same = graph.moveNode([5, 2], [5, 2], { snapTolerance: 0.1 });
    expect(same.changed).toBe(false);
    expect(same.node.point).toEqual([5, 2]);
    expect(graph.revision).toBe(revision);
  });

  it('validates before mutation', () => {
    const graph = setup();
    const revision = graph.revision;
    expect(() => graph.moveNode([1, 1], [4, 0], { snapTolerance: 1 })).toThrow(/does not exist/);
    expect(() => graph.moveNode([5, 3], [4, 0], { snapTolerance: -1 })).toThrow(RangeError);
    expect(() => graph.moveNode([5, 3], [4, 0], { snapTolerance: Infinity })).toThrow(RangeError);
    expect(() =>
      graph.moveNode([5, 3], [4, 0.2], {
        snapTolerance: 0.5,
        mergeEdgeAttributes: () => {
          throw new Error('unused');
        },
      }),
    ).not.toThrow();
    expect(graph.revision).toBe(revision + 1);
  });

  it('leaves the graph untouched when an edge-merge callback throws', () => {
    const graph = new SpatialGraph();
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    graph.addEdge([
      [0, 0],
      [3, 3],
    ]);
    const before = graph.export();
    const revision = graph.revision;
    expect(() =>
      graph.moveNode([3, 3], [3, 0.2], {
        snapTolerance: 0.5,
        mergeEdgeAttributes: () => {
          throw new Error('boom');
        },
      }),
    ).toThrow('boom');
    expect(graph.export()).toEqual(before);
    expect(graph.revision).toBe(revision);
  });

  it('matches the composed split + merge result', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.double({ min: -0.4, max: 0.4, noNaN: true }),
        fc.integer({ min: -3, max: 3 }),
        (x, dy, ax) => {
          const build = () => {
            const graph = new SpatialGraph();
            graph.addEdge([
              [0, 0],
              [10, 0],
            ]);
            graph.addEdge([
              [x + 0.5, 5],
              [ax, 8],
            ]);
            return graph;
          };
          const atomic = build();
          const result = atomic.moveNode([x + 0.5, 5], [x + 0.5, dy], { snapTolerance: 0.45 });

          const composed = build();
          const hit = composed.snapPoint([x + 0.5, dy], {
            tolerance: 0.45,
            excludeNodes: [[x + 0.5, 5]],
          });
          expect(hit?.kind).toBe(result.snapped);
          if (hit?.kind === 'edge') {
            composed.splitEdge(hit.edge, hit.point);
            composed.mergeNodeInto([x + 0.5, 5], hit.point);
          } else if (hit?.kind === 'node') {
            composed.mergeNodeInto([x + 0.5, 5], hit.node);
          } else {
            composed.moveNode([x + 0.5, 5], [x + 0.5, dy]);
          }
          const pairs = (graph: SpatialGraph) =>
            graph
              .getEdges()
              .map((edge) =>
                edge.endpoints
                  .map((p) => p.join(','))
                  .sort()
                  .join(' '),
              )
              .sort();
          expect(pairs(atomic)).toEqual(pairs(composed));
        },
      ),
    );
  });
});
