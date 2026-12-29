import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { NodeInput, Point2D, Segment2D, SpatialEdge, SpatialNode } from '../index.js';

const build = (...lines: readonly Point2D[][]) => {
  const graph = new SpatialGraph();
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      graph.addEdge([line[i - 1]!, line[i]!]);
    }
  }
  return graph;
};

const segment = (edge: SpatialEdge) => JSON.stringify(edge.endpoints);
const segments = (edges: readonly SpatialEdge[]) => edges.map(segment).sort();
const text = (...endpoints: Segment2D[]) => endpoints.map((ends) => JSON.stringify(ends)).sort();
const points = (nodes: readonly SpatialNode[]) => nodes.map(({ point }) => point.join()).sort();

const square: Point2D[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
];
const farSquare = square.map(([x, y]): Point2D => [x + 3, y]);
const stem: Segment2D = [
  [1, 0],
  [3, 0],
];
const chainLength = 10_000;
const chain = Array.from({ length: chainLength }, (_, i): Point2D => [i, 0]);

/** Random sparse networks on a 4x4 grid, some edges closed. */
const network = fc.record({
  edges: fc.uniqueArray(
    fc
      .tuple(fc.nat(15), fc.nat(15), fc.integer({ min: 0, max: 9 }))
      .filter(([a, b]) => a !== b)
      .map(([a, b, tag]) => ({ a: Math.min(a, b), b: Math.max(a, b), closed: tag === 0 })),
    { maxLength: 24, selector: ({ a, b }) => `${a}-${b}` },
  ),
  targets: fc.array(fc.record({ node: fc.nat(15), ways: fc.nat(3) }), { maxLength: 4 }),
});
const at = (i: number): Point2D => [i % 4, Math.floor(i / 4)];

/** Nodes reached from `start` over `links`, leaving out link number `without`. */
const reach = (start: number, links: ReadonlyArray<readonly [number, number]>, without: number) => {
  const seen = new Set([start]);
  let size = 0;
  while (size !== seen.size) {
    size = seen.size;
    links.forEach(([a, b], i) => {
      if (i !== without && (seen.has(a) || seen.has(b))) {
        seen.add(a).add(b);
      }
    });
  }
  return seen;
};

const materialize = (edges: readonly { a: number; b: number; closed: boolean }[]) => {
  const graph = new SpatialGraph();
  for (let i = 0; i < 16; i++) {
    graph.addNode(at(i));
  }
  for (const { a, b, closed } of edges) {
    graph.addEdge([at(a), at(b)], { closed });
  }
  return graph;
};
const closed = (edge: SpatialEdge) => edge.attributes.closed === true;

describe('getBridges', () => {
  it('returns every edge of a tree and none of a cycle', () => {
    const tree = build(
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
      [
        [1, 0],
        [1, 1],
      ],
    );
    expect(tree.getBridges()).toEqual(tree.getEdges());
    expect(build(square).getBridges()).toEqual([]);
    expect(new SpatialGraph().getBridges()).toEqual([]);
  });

  it('finds the link between two cycles, in every component', () => {
    const apart: Segment2D = [
      [50, 50],
      [60, 50],
    ];
    const graph = build(square, farSquare, [...stem], [...apart]);
    graph.addNode([99, 99]);
    const revision = graph.revision;
    expect(segments(graph.getBridges())).toEqual(text(stem, apart));
    expect(graph.revision).toBe(revision);
  });

  it('neither crosses nor returns closed edges', () => {
    const graph = build(square);
    const shut = graph.getEdge([
      [0, 0],
      [1, 0],
    ])!;
    const bridges = graph.getBridges({ closed: (edge) => edge.equals(shut) });
    expect(bridges).toHaveLength(3);
    expect(bridges.some((edge) => edge.equals(shut))).toBe(false);
  });

  it('handles a long chain without recursion', () => {
    expect(build(chain).getBridges()).toHaveLength(chainLength - 1);
  });

  it('validates `closed` and guards it against mutation', () => {
    const graph = build(square);
    expect(() => graph.getBridges({ closed: true as never })).toThrow(TypeError);
    expect(() =>
      graph.getBridges({
        closed: (edge) => graph.removeEdge(edge),
      }),
    ).toThrow(/callback/);
    expect(graph.edgeCount).toBe(4);
  });

  it('matches removing each edge and counting components', () => {
    fc.assert(
      fc.property(network, ({ edges }) => {
        const graph = materialize(edges);
        const open = edges.filter((edge) => !edge.closed);
        const links = open.map(({ a, b }) => [a, b] as const);
        const expected = open
          .filter(({ a, b }, i) => !reach(a, links, i).has(b))
          .map(({ a, b }) => JSON.stringify([at(a), at(b)]))
          .sort();
        expect(segments(graph.getBridges({ closed }))).toEqual(expected);
      }),
      { numRuns: 500 },
    );
  });
});

describe('getTwoWayReach', () => {
  const lollipop = () => build(square, [...stem]);
  const end: Point2D = [3, 0];

  it('does not count a loop back to a single target as a second way', () => {
    for (const target of [end, [1, 0], [0, 1]] as Point2D[]) {
      const reach = lollipop().getTwoWayReach([target]);
      expect(reach.nodes).toEqual([]);
      expect(reach.edges).toEqual([]);
      expect(reach.hasNode(target)).toBe(false);
    }
  });

  it('counts two targets, wherever the loops between them run', () => {
    const graph = lollipop();
    const reach = graph.getTwoWayReach([end, graph.getNode([0, 1])!]);
    expect(reach.nodes).toEqual(graph.getNodes());
    expect(reach.edges).toEqual(graph.getEdges());

    const inLoop = graph.getTwoWayReach([
      [0, 0],
      [0, 1],
    ]);
    expect(points(inLoop.nodes)).toEqual(['0,0', '0,1', '1,0', '1,1']);
    expect(inLoop.hasNode(end)).toBe(false);
    expect(inLoop.hasEdge(stem)).toBe(false);
  });

  it('reaches a loop through a target with two ways, but not across a bridge', () => {
    const graph = lollipop();
    const near = graph.getTwoWayReach([{ node: [1, 0], ways: 2 }]);
    expect(points(near.nodes)).toEqual(['0,0', '0,1', '1,0', '1,1']);
    expect(near.edges).toHaveLength(4);

    const far = graph.getTwoWayReach([{ node: graph.getNode(end)!, ways: 5 }]);
    expect(points(far.nodes)).toEqual(['3,0']);
    expect(far.edges).toEqual([]);
  });

  it('covers trees between targets and leaves side branches out', () => {
    const graph = build(
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
      [
        [1, 0],
        [1, 1],
      ],
    );
    const reach = graph.getTwoWayReach([
      [0, 0],
      [2, 0],
    ]);
    expect(points(reach.nodes)).toEqual(['0,0', '1,0', '2,0']);
    expect(reach.edges).toHaveLength(2);
  });

  it('joins separate parts only through outside', () => {
    const graph = build(square, [
      [50, 0],
      [51, 0],
    ]);
    // One target in each part: each part has a single way out.
    expect(
      graph.getTwoWayReach([
        [0, 0],
        [50, 0],
      ]).nodes,
    ).toEqual([]);
    expect(
      points(
        graph.getTwoWayReach([
          [0, 0],
          [50, 0],
          [51, 0],
        ]).nodes,
      ),
    ).toEqual(['50,0', '51,0']);
  });

  it('neither crosses nor returns closed edges', () => {
    const graph = build(square);
    const shut: Segment2D = [
      [0, 0],
      [1, 0],
    ];
    const reach = graph.getTwoWayReach(
      [
        [0, 0],
        [1, 0],
      ],
      { closed: (edge) => edge.equals(graph.getEdge(shut)!) },
    );
    expect(reach.nodes).toHaveLength(4);
    expect(reach.edges).toHaveLength(3);
    expect(reach.hasEdge(shut)).toBe(false);
  });

  it('ignores missing targets, zero ways and repeats of one target', () => {
    const graph = build(square);
    for (const targets of [
      [],
      [[9, 9]],
      [
        [0, 0],
        [9, 9],
      ],
      [
        [0, 0],
        [0, 0],
      ],
      [[0, 0], { node: [1, 0], ways: 0 }],
    ] as NodeInput[][]) {
      expect(graph.getTwoWayReach(targets).nodes).toEqual([]);
    }
    expect(graph.getTwoWayReach([[0, 0], { node: [0, 0], ways: 2 }]).nodes).toHaveLength(4);
  });

  it('answers membership for tuples and snapshots as of the call', () => {
    const graph = new SpatialGraph({ coordinatePrecision: 0 });
    square.slice(1).forEach((point, i) => graph.addEdge([square[i]!, point]));
    const edge = graph.getEdges()[0]!;
    const reach = graph.getTwoWayReach([{ node: [0, 0], ways: 2 }]);
    graph.clear();
    expect(reach.hasNode([0.1, 0.9])).toBe(true);
    expect(reach.hasNode(edge.source)).toBe(true);
    expect(reach.hasEdge(edge)).toBe(true);
    expect(reach.hasEdge([edge.endpoints[1], edge.endpoints[0]])).toBe(true);
    expect(
      reach.hasEdge([
        [0, 0],
        [1, 1],
      ]),
    ).toBe(false);
    expect(Object.isFrozen(reach) && Object.isFrozen(reach.nodes)).toBe(true);
    expect(() => reach.hasNode([NaN, 0])).toThrow();
  });

  it('handles a long chain without recursion', () => {
    const reach = build(chain).getTwoWayReach([chain[0]!, chain.at(-1)!]);
    expect(reach.nodes).toHaveLength(chainLength);
    expect(reach.edges).toHaveLength(chainLength - 1);
  });

  it('rejects invalid input', () => {
    const graph = build(square);
    expect(() => graph.getTwoWayReach(undefined as never)).toThrow(TypeError);
    for (const ways of [-1, 1.5, NaN, Infinity, '2' as never]) {
      expect(() => graph.getTwoWayReach([{ node: [0, 0], ways }])).toThrow(RangeError);
    }
    expect(() => graph.getTwoWayReach([[NaN, 0]])).toThrow();
    expect(() =>
      graph.getTwoWayReach([[0, 0]], {
        closed: () => {
          graph.clear();
          return false;
        },
      }),
    ).toThrow(/callback/);
  });

  it('matches removing each link of the graph extended with an outside node', () => {
    const outside = 16;
    fc.assert(
      fc.property(network, ({ edges, targets }) => {
        const graph = materialize(edges);
        const open = edges.filter((edge) => !edge.closed);
        const ways = new Map<number, number>();
        for (const target of targets) {
          ways.set(target.node, Math.max(target.ways, ways.get(target.node) ?? 0));
        }
        const links = [
          ...open.map(({ a, b }) => [a, b] as const),
          ...[...ways].flatMap(([node, count]) =>
            Array.from({ length: count }, () => [node, outside] as const),
          ),
        ];
        // By Menger's theorem: two edge-disjoint ways, if no single link cuts the node off.
        const survivors = [...links.keys(), -1].map((i) => reach(outside, links, i));
        const nodes = Array.from({ length: 16 }, (_, i) => i).filter((i) =>
          survivors.every((seen) => seen.has(i)),
        );
        const kept = open.filter(
          ({ a, b }, i) => nodes.includes(a) && nodes.includes(b) && reach(a, links, i).has(b),
        );
        const result = graph.getTwoWayReach(
          targets.map(({ node, ways }) => ({ node: at(node), ways })),
          { closed },
        );
        expect(points(result.nodes)).toEqual(nodes.map((i) => at(i).join()).sort());
        expect(segments(result.edges)).toEqual(
          kept.map(({ a, b }) => JSON.stringify([at(a), at(b)])).sort(),
        );
      }),
      { numRuns: 500 },
    );
  });
});
