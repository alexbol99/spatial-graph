import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SpatialGraph } from '../index.js';
import type { DeadEnd, NodeInput, Point2D, SpatialEdge, TwoWayTarget } from '../index.js';

const build = (...lines: readonly Point2D[][]) => {
  const graph = new SpatialGraph();
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      graph.addEdge([line[i - 1]!, line[i]!]);
    }
  }
  return graph;
};

/** Tips as [kind, point, distance]. */
const tips = (end: DeadEnd | undefined) =>
  end?.tips.map(({ kind, point, distance }) => [kind, [...point], distance]);

// A line between two targets at its ends.
const line: Point2D[] = [
  [0, 0],
  [10, 0],
  [20, 0],
];
const targets: Point2D[] = [
  [0, 0],
  [20, 0],
];
const spur: Point2D[] = [
  [10, 0],
  [10, 5],
];
/** A 4 by 4 loop whose only way in is [10, 5]. */
const loop: Point2D[] = [
  [10, 5],
  [14, 5],
  [14, 9],
  [10, 9],
  [10, 5],
];

describe('getDeadEnds', () => {
  it('finds nothing on a chain between two targets', () => {
    expect(build(line).getDeadEnds(targets)).toEqual([]);
  });

  it('describes a simple spur', () => {
    const graph = build(line, spur, [
      [10, 5],
      [12, 5],
    ]);
    const revision = graph.revision;
    const [end, ...rest] = graph.getDeadEnds(targets);
    expect(rest).toEqual([]);
    expect(end!.opening.point).toEqual([10, 0]);
    expect(end!.secondWay).toBe(true);
    expect(end!.edges.map((edge) => edge.length)).toEqual([5, 2]);
    expect(tips(end)).toEqual([['end', [12, 5], 7]]);

    const tip = end!.tips[0]!;
    expect(tip.node!.point).toEqual([12, 5]);
    expect(tip.edge).toBe(tip.edges[0]);
    expect(tip.points).toEqual([
      [12, 5],
      [10, 5],
      [10, 0],
    ]);
    expect(tip.edges.map((edge) => edge.length)).toEqual([2, 5]);
    expect(graph.revision).toBe(revision);
  });

  it('returns every tip of a fork, deepest first and ties in graph order', () => {
    const graph = build(
      line,
      spur,
      [
        [10, 5],
        [12, 5],
      ],
      [
        [10, 5],
        [10, 9],
      ],
      [
        [10, 5],
        [8, 5],
      ],
    );
    const ends = graph.getDeadEnds(targets);
    expect(ends).toHaveLength(1);
    expect(tips(ends[0])).toEqual([
      ['end', [10, 9], 9],
      ['end', [12, 5], 7],
      ['end', [8, 5], 7],
    ]);
  });

  it('separates spurs that meet only at a two-way node', () => {
    const ends = build(line, spur, [
      [10, 0],
      [10, -3],
    ]).getDeadEnds(targets);
    expect(ends.map(tips)).toEqual([[['end', [10, 5], 5]], [['end', [10, -3], 3]]]);
    expect(ends.every((end) => end.opening.point[0] === 10)).toBe(true);
  });

  it('finds the deepest point of a loop with one way in, at a node', () => {
    const [end] = build(line, spur, loop).getDeadEnds(targets);
    expect(end!.edges).toHaveLength(5);
    expect(tips(end)).toEqual([['loop', [14, 9], 13]]);
    expect(end!.tips[0]!.node!.point).toEqual([14, 9]);
    expect(end!.tips[0]!.points).toHaveLength(4);
  });

  it('finds the deepest point of a loop inside an edge', () => {
    // A right triangle: 3 + 4 + 5 around, so 6 from the way in, 2 or 3 along the far edge.
    const graph = build(line, spur, [
      [10, 5],
      [13, 5],
      [13, 9],
      [10, 5],
    ]);
    const [end] = graph.getDeadEnds(targets);
    expect(tips(end)).toEqual([['loop', [13, 8], 11]]);
    const tip = end!.tips[0]!;
    expect(tip.node).toBeNull();
    expect(tip.edge.endpoints).toEqual([
      [13, 5],
      [13, 9],
    ]);
    expect(tip.points).toEqual([
      [13, 8],
      [13, 5],
      [10, 5],
      [10, 0],
    ]);
    expect(tip.edges).toHaveLength(3);
    expect(graph.hasNode([13, 8])).toBe(false);
  });

  it('drops the loop tip when a spur on the loop is at least as deep', () => {
    const spurOf = (length: number): Point2D[] => [
      [14, 5],
      [14 + length, 5],
    ];
    const at = (length: number) =>
      tips(build(line, spur, loop, spurOf(length)).getDeadEnds(targets)[0]);
    expect(at(1)).toEqual([
      ['loop', [14, 9], 13],
      ['end', [15, 5], 10],
    ]);
    expect(at(4)).toEqual([['end', [18, 5], 13]]);
    expect(at(6)).toEqual([['end', [20, 5], 15]]);
  });

  it('opens at the target when it is the only way out', () => {
    const tree = build(line, spur);
    const [end, ...rest] = tree.getDeadEnds([[10, 0]]);
    expect(rest).toEqual([]);
    expect(end!.opening.point).toEqual([10, 0]);
    expect(end!.secondWay).toBe(false);
    expect(tips(end)).toEqual([
      ['end', [0, 0], 10],
      ['end', [20, 0], 10],
      ['end', [10, 5], 5],
    ]);
    // A target at a closed end is the opening, not a tip.
    expect(tips(tree.getDeadEnds([[0, 0]])[0])).toEqual([
      ['end', [20, 0], 20],
      ['end', [10, 5], 15],
    ]);
    // A loop back to a one-way target is no second way.
    expect(tips(build(loop).getDeadEnds([[10, 5]])[0])).toEqual([['loop', [14, 9], 8]]);
  });

  it('opens every spur at a target with two ways', () => {
    const ends = build(line, spur, loop).getDeadEnds([{ node: [10, 0], ways: 2 }]);
    expect(ends.map((end) => [end.secondWay, end.edges.length])).toEqual([
      [true, 1],
      [true, 1],
      [true, 5],
    ]);
    expect(build(loop).getDeadEnds([{ node: [10, 5], ways: 2 }])).toEqual([]);
  });

  it('leaves out what reaches no target and treats parts separately', () => {
    const apart: Point2D[] = [
      [100, 0],
      [110, 0],
    ];
    const graph = build(line, spur, apart);
    graph.addNode([500, 0]);
    expect(graph.getDeadEnds(targets)).toHaveLength(1);
    const ends = graph.getDeadEnds([...targets, [100, 0], [500, 0], [999, 0]]);
    expect(ends.map((end) => [end.opening.point[0], end.secondWay])).toEqual([
      [10, true],
      [100, false],
    ]);
    for (const none of [[], [[999, 0]], [{ node: [0, 0], ways: 0 }]] as NodeInput[][]) {
      expect(graph.getDeadEnds(none)).toEqual([]);
    }
  });

  it('takes closed edges as absent', () => {
    const graph = build(line, spur, loop);
    const shut = graph.getEdgeBetween([14, 9], [10, 9])!;
    const [end] = graph.getDeadEnds(targets, { closed: (edge) => edge.equals(shut) });
    expect(end!.edges).toHaveLength(4);
    expect(tips(end)).toEqual([
      ['end', [14, 9], 13],
      ['end', [10, 9], 9],
    ]);
  });

  it('handles a long chain, freezes results and guards callbacks', () => {
    const graph = build(Array.from({ length: 10_000 }, (_, i): Point2D => [i, 0]));
    const [end] = graph.getDeadEnds([[0, 0]]);
    expect(end!.tips[0]!.distance).toBe(9999);
    expect(end!.tips[0]!.edges).toHaveLength(9999);
    expect(Object.isFrozen(end) && Object.isFrozen(end!.tips[0]!.points)).toBe(true);
    expect(() => graph.getDeadEnds([{ node: [0, 0], ways: -1 }])).toThrow(RangeError);
    expect(() => graph.getDeadEnds([[0, 0]], { closed: (edge) => graph.removeEdge(edge) })).toThrow(
      /callback/,
    );
  });

  it('matches brute force', () => {
    const at = (i: number): Point2D => [(i % 4) * 3, Math.floor(i / 4) * 2];
    const pair = fc.tuple(fc.nat(15), fc.nat(15)).filter(([a, b]) => a !== b);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(pair, fc.nat(9)), { maxLength: 22 }),
        fc.array(fc.record({ node: fc.nat(15), ways: fc.nat(2) }), { maxLength: 3 }),
        (edges, chosen) => {
          const graph = new SpatialGraph();
          for (const [[a, b], tag] of edges) {
            graph.addEdge([at(a), at(b)], { closed: tag === 0 });
          }
          const closed = (edge: SpatialEdge) => edge.attributes.closed === true;
          const given = chosen.map(({ node, ways }): TwoWayTarget => ({ node: at(node), ways }));
          const exits = given.filter(({ node, ways }) => ways !== 0 && graph.hasNode(node));
          const walk = (a: NodeInput, b: NodeInput) =>
            graph.getShortestPath(a, b, {
              cost: (edge) => (closed(edge) ? null : edge.length),
            })?.cost ?? Infinity;
          const nearest = (from: NodeInput, to: readonly NodeInput[]) =>
            Math.min(...to.map((node) => walk(from, node)));

          // Which edges: open, not two-way, and connected to a target.
          const reach = graph.getTwoWayReach(given, { closed });
          const expected = graph.getEdges().filter(
            (edge) =>
              !closed(edge) &&
              !reach.hasEdge(edge) &&
              nearest(
                edge.source,
                exits.map(({ node }) => node),
              ) < Infinity,
          );
          const ends = graph.getDeadEnds(given, { closed });
          const keys = ends.flatMap((end) => end.edges.map(({ key }) => key));
          expect(keys.toSorted()).toEqual(expected.map(({ key }) => key).sort());

          // Maximal groups: no two share a node other than their opening.
          const innerKeys = ends.flatMap((end) => [
            ...new Set(
              end.edges
                .flatMap(({ source, target }) => [source.key, target.key])
                .filter((key) => key !== end.opening.key),
            ),
          ]);
          expect(new Set(innerKeys).size).toBe(innerKeys.length);

          for (const end of ends) {
            const { opening } = end;
            expect(end.secondWay).toBe(reach.hasNode(opening));
            if (!end.secondWay) {
              expect(exits.some(({ node }) => graph.getNode(node)!.equals(opening))).toBe(true);
            }

            // One group: no other two-way node, connected without passing a two-way opening.
            const nodes = new Map(
              end.edges.flatMap(({ source, target }) =>
                [source, target].map((node) => [node.key, node] as const),
              ),
            );
            const inner = [...nodes.values()].filter((node) => !node.equals(opening));
            expect(inner.some((node) => reach.hasNode(node))).toBe(false);
            const own = new Set(end.edges.map(({ key }) => key));
            if (end.secondWay) {
              const joined = (node: NodeInput) =>
                graph.getShortestPath(inner[0]!, node, {
                  cost: (edge) =>
                    own.has(edge.key) && !edge.otherEnd(opening) ? edge.length : null,
                });
              expect(inner.every((node) => joined(node))).toBe(true);
            }

            // Closed ends: one open edge, at the walked distance to the opening.
            const closedEnds = inner.filter(
              (node) => graph.getIncidentEdges(node).filter((edge) => !closed(edge)).length === 1,
            );
            const found = end.tips.filter(({ kind }) => kind === 'end');
            expect(found.map(({ node }) => node!.key).sort()).toEqual(
              closedEnds.map(({ key }) => key).sort(),
            );

            // Depth of any point of an edge, the shorter way round.
            const depth = ({ source, target, length }: SpatialEdge, along: number) =>
              Math.min(walk(source, opening) + along, walk(target, opening) + length - along);
            for (const tip of end.tips) {
              const { edge, points } = tip;
              const along = Math.hypot(
                tip.point[0] - edge.endpoints[0][0],
                tip.point[1] - edge.endpoints[0][1],
              );
              expect(tip.distance).toBeCloseTo(depth(edge, along), 9);
              const walked = points
                .slice(1)
                .reduce(
                  (sum, [x, y], i) => sum + Math.hypot(x - points[i]![0], y - points[i]![1]),
                  0,
                );
              expect(walked).toBeCloseTo(tip.distance, 9);
              expect(points.at(-1)).toEqual(opening.point);
              expect(tip.edges).toHaveLength(points.length - 1);
            }

            // Nothing in the dead end is deeper than its first tip.
            const deepest = Math.max(
              ...end.edges.flatMap((edge) =>
                Array.from({ length: 21 }, (_, i) => depth(edge, (edge.length * i) / 20)),
              ),
            );
            expect(deepest).toBeLessThanOrEqual(end.tips[0]!.distance + 1e-8);
            const distances = end.tips.map((tip) => tip.distance);
            expect(distances).toEqual(distances.toSorted((a, b) => b - a));
          }
        },
      ),
      { numRuns: 400 },
    );
  });
});
