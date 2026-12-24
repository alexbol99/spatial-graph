import { describe, expect, it } from 'vitest';
import { ShiftMode, SpatialGraph } from '../index.js';
import type { Point2D, Segment2D } from '../index.js';

type Data = { id?: string; side?: string };

const graphOf = (segments: Array<[Point2D, Point2D, Data?]>, precision: number | null = null) => {
  const graph = new SpatialGraph<{}, Data>({ coordinatePrecision: precision });
  for (const [a, b, data] of segments) {
    graph.addEdge([a, b], data ?? {});
  }
  return graph;
};

const segments = (graph: SpatialGraph<{}, Data>) =>
  graph
    .getEdgeSegments()
    .map((segment) => segment.map((point) => [...point]))
    .sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));

const close = (point: Point2D | undefined, expected: Point2D) => {
  expect(point?.[0]).toBeCloseTo(expected[0], 9);
  expect(point?.[1]).toBeCloseTo(expected[1], 9);
};

const target = (moves: ReadonlyArray<readonly [Point2D, Point2D]>, from: Point2D) =>
  moves.find(([source]) => source[0] === from[0] && source[1] === from[1])?.[1];

describe('planShift', () => {
  it('slides nodes along square outside lines, so they only stretch', () => {
    const graph = graphOf([
      [
        [0, 0],
        [0, 200],
      ],
      [
        [0, 200],
        [0, 2000],
      ],
      [
        [1000, 0],
        [1000, 200],
      ],
      [
        [1000, 200],
        [1000, 2000],
      ],
      [[0, 200], [1000, 200], { id: 'rung' }],
    ]);
    const plan = graph.planShift([
      [
        [
          [0, 200],
          [1000, 200],
        ],
      ],
    ]);

    expect(plan.chains[0]!.normal).toEqual([0, 1]);
    expect(plan.nodes.map(({ motion }) => motion)).toEqual(['slide', 'slide']);
    expect(plan.nodes[0]!.along).toHaveLength(2);
    expect(graph.revision).toBe(plan.revision); // Planning changes nothing.

    const report = graph.shiftEdges(plan, 100);
    expect(report.moved).toHaveLength(2);
    expect(
      graph.getEdge([
        [0, 300],
        [1000, 300],
      ])?.attributes.id,
    ).toBe('rung');
    expect(
      graph.hasEdge([
        [0, 0],
        [0, 300],
      ]),
    ).toBe(true);
    expect(
      graph.hasEdge([
        [0, 300],
        [0, 2000],
      ]),
    ).toBe(true);
  });

  it('slides a node along a slanted outside line, keeping its direction', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [-100, -100],
        [0, 0],
      ],
      [
        [100, 0],
        [100, -100],
      ],
    ]);
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]);
    const slanted = plan.nodes.find(({ node }) => node.key === '0,0')!;

    expect(slanted.motion).toBe('slide');
    close(slanted.direction!, [1, 1]); // Normal component 1 per unit offset.
    const moves = plan.movesAt(10);
    close(target(moves, [0, 0]), [10, 10]);
    close(target(moves, [100, 0]), [100, 10]);
  });

  it('moves straight across when the outside line runs nearly along the chain', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [0, 0],
        [-100, -10],
      ],
    ]);
    const node = graph.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]).nodes[0]!;
    expect(node.motion).toBe('across');
    expect(node.direction).toEqual([0, 1]);

    // A lower minAcross lets it slide.
    const loose = graph.planShift(
      [
        [
          [
            [0, 0],
            [100, 0],
          ],
        ],
      ],
      { minAcross: 0.05 },
    ).nodes[0]!;
    expect(loose.motion).toBe('slide');
    close(loose.direction!, [10, 1]);
  });

  it('slides a junction node only when its outside lines lie on one line', () => {
    const straight = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [0, 0],
        [-100, -100],
      ],
      [
        [0, 0],
        [100, 100],
      ],
    ]);
    const through = straight.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]).nodes[0]!;
    expect(through.motion).toBe('slide');
    close(through.direction!, [1, 1]);

    const bent = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [0, 0],
        [0, -100],
      ],
      [
        [0, 0],
        [-100, -100],
      ],
    ]);
    const fork = bent.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]).nodes[0]!;
    expect(fork.motion).toBe('across');
    expect(fork.along).toEqual([]);
  });

  it('keeps chain length with ShiftMode.KEEP_LENGTH, keeping angles by default', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [-100, -100],
        [0, 0],
      ],
      [
        [100, 0],
        [150, -100],
      ],
    ]);
    const chain: Segment2D[][] = [
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ];
    expect(graph.planShift(chain).mode).toBe(ShiftMode.KEEP_ANGLE);
    expect(graph.planShift(chain).nodes.map(({ motion }) => motion)).toEqual(['slide', 'slide']);

    const calls: string[] = [];
    const plan = graph.planShift(chain, {
      mode: ShiftMode.KEEP_LENGTH,
      slideAlong: () => {
        calls.push('called');
        return true;
      },
    });
    expect(plan.mode).toBe('keep-length');
    expect(calls).toEqual([]); // slideAlong applies to KEEP_ANGLE only.
    expect(plan.nodes.map(({ motion, along }) => [motion, along.length])).toEqual([
      ['across', 0],
      ['across', 0],
    ]);

    graph.shiftEdges(chain, 10, { mode: ShiftMode.KEEP_LENGTH });
    expect(
      graph.getEdgeLength([
        [0, 10],
        [100, 10],
      ]),
    ).toBe(100);
    expect(
      graph.hasEdge([
        [-100, -100],
        [0, 10],
      ]),
    ).toBe(true);
    expect(
      graph.hasEdge([
        [100, 10],
        [150, -100],
      ]),
    ).toBe(true);
    expect(() => graph.planShift(chain, { mode: 'keep' as never })).toThrow(RangeError);
  });

  it('copies straight across with KEEP_LENGTH, without extensions', () => {
    const graph = graphOf([
      [
        [0, 0],
        [0, 600],
      ],
      [
        [0, 600],
        [1000, 900],
      ],
      [
        [1000, 0],
        [0, 0],
      ],
    ]);
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [0, 600],
          ],
        ],
      ],
      300,
      {
        tolerance: 1,
        mode: ShiftMode.KEEP_LENGTH,
      },
    );
    expect(result.edges[0]!.endpoints).toEqual([
      [-300, 0],
      [-300, 600],
    ]);
    expect(result.extensions).toEqual([]);
  });

  it('moves straight across when slideAlong rejects an outside edge', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [[0, 0], [-100, -100], { id: 'curve' }],
    ]);
    const seen: string[] = [];
    const node = graph.planShift(
      [
        [
          [
            [0, 0],
            [100, 0],
          ],
        ],
      ],
      {
        slideAlong: (edge) => {
          seen.push(edge.attributes.id ?? '');
          expect(() => graph.addNode([5, 5])).toThrow(/inside a graph callback/);
          return edge.attributes.id !== 'curve';
        },
      },
    ).nodes[0]!;
    expect(seen).toEqual(['curve']);
    expect(node.motion).toBe('across');
  });

  it('puts a node two crossing chains share where both moved lines cross', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [0, 0],
        [0, 100],
      ],
    ]);
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
      [
        [
          [0, 0],
          [0, 100],
        ],
      ],
    ]);
    const corner = plan.nodes.find(({ node }) => node.key === '0,0')!;

    expect(plan.chains.map(({ normal }) => normal)).toEqual([
      [0, 1],
      [-1, 0],
    ]);
    expect(corner.motion).toBe('corner');
    expect(corner.corner).toEqual([0, 1]);
    expect(plan.offsetsFor([3, 4])).toEqual([4, -3]);

    const moves = plan.movesAt([10, 5]);
    close(target(moves, [0, 0]), [-5, 10]);
    close(target(moves, [100, 0]), [100, 10]);
    close(target(moves, [0, 100]), [-5, 100]);

    // With one chain still, the corner slides along the other chain's line.
    close(target(plan.movesAt([10, 0]), [0, 0]), [0, 10]);
    expect(target(plan.movesAt([0, 0]), [0, 0])).toBeUndefined();
  });

  it('moves a node parallel chains share once, with the first chain', () => {
    const graph = graphOf([
      [
        [0, 0],
        [50, 0],
      ],
      [
        [50, 0],
        [100, 0],
      ],
      [
        [50, 0],
        [0, -50],
      ],
    ]);
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [50, 0],
        ],
      ],
      [
        [
          [50, 0],
          [100, 0],
        ],
      ],
    ]);
    const shared = plan.nodes.find(({ node }) => node.key === '50,0')!;

    // The other chain's edge is not an outside line, so the node slides along the slanted one.
    expect(shared.chains).toEqual([0, 1]);
    expect(shared.motion).toBe('slide');
    expect(shared.along.map((edge) => edge.endpoints)).toEqual([
      [
        [50, 0],
        [0, -50],
      ],
    ]);
    close(target(plan.movesAt([10, 10]), [50, 0]), [60, 10]);
    close(target(plan.movesAt([10, 20]), [50, 0]), [60, 10]);
  });

  it('orders a chain from its first given edge and validates it before planning', () => {
    const graph = graphOf([
      [
        [20, 0],
        [10, 0],
      ],
      [
        [0, 0],
        [10, 0],
      ],
      [
        [10, 0],
        [10, 10],
      ],
    ]);
    const chain = graph.planShift([
      [
        [
          [20, 0],
          [10, 0],
        ],
        [
          [0, 0],
          [10, 0],
        ],
      ],
    ]).chains[0]!;
    expect(chain.nodes.map(({ key }) => key)).toEqual(['20,0', '10,0', '0,0']);
    expect(chain.normal).toEqual([0, -1]);

    const edge: Segment2D = [
      [0, 0],
      [10, 0],
    ];
    expect(() => graph.planShift([])).toThrow(TypeError);
    expect(() => graph.planShift([[]])).toThrow(TypeError);
    expect(() =>
      graph.planShift([
        [
          [
            [5, 5],
            [6, 6],
          ],
        ],
      ]),
    ).toThrow(/does not exist/);
    expect(() => graph.planShift([[edge], [edge]])).toThrow(/twice/);
    expect(() =>
      graph.planShift([
        [
          edge,
          [
            [20, 0],
            [10, 0],
          ],
          [
            [10, 0],
            [10, 10],
          ],
        ],
      ]),
    ).toThrow(/simple path/);
    expect(() => graph.planShift([[edge]], { minAcross: 2 })).toThrow(RangeError);
    expect(() => graph.planShift([[edge]], { parallelTolerance: -1 })).toThrow(RangeError);
    const plan = graph.planShift([[edge]]);
    expect(() => plan.movesAt([1, 2])).toThrow(RangeError);
    expect(() => plan.movesAt(Number.NaN)).toThrow(RangeError);
  });

  it('quantizes shifted nodes at precision 0 and keeps plans exact', () => {
    const graph = graphOf(
      [
        [
          [0, 0],
          [100, 0],
        ],
        [
          [0, 0],
          [-100, -300],
        ],
      ],
      0,
    );
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]);
    close(target(plan.movesAt(10), [0, 0]), [10 / 3, 10]);

    const before = graph.revision;
    graph.shiftEdges(plan, 10);
    expect(graph.revision).toBe(before + 1);
    // The slanted edge keeps its direction and only changes length.
    expect(segments(graph)).toEqual([
      [
        [3, 10],
        [-100, -300],
      ],
      [
        [3, 10],
        [100, 10],
      ],
    ]);
  });

  it('applies one plan to fresh copies, frame after frame', () => {
    const graph = graphOf([
      [
        [0, 0],
        [100, 0],
      ],
      [
        [0, 0],
        [0, -100],
      ],
    ]);
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [100, 0],
        ],
      ],
    ]);
    for (const offset of [5, 20, -10]) {
      const draft = graph.copy();
      draft.shiftEdges(plan, offset);
      expect(
        draft.hasEdge([
          [0, offset],
          [100, offset],
        ]),
      ).toBe(true);
    }
    expect(
      graph.hasEdge([
        [0, 0],
        [100, 0],
      ]),
    ).toBe(true);

    graph.shiftEdges(plan, 5);
    expect(() => graph.shiftEdges(plan, 5)).toThrow(/does not exist/);
    expect(() => graph.shiftEdges({} as never, 5)).toThrow(TypeError);
  });

  it('merges coinciding edges under the move conflict policy', () => {
    // Shifting the rung onto a parallel edge merges the two.
    const graph = graphOf([
      [[0, 0], [100, 0], { id: 'rung' }],
      [
        [0, 0],
        [0, 10],
      ],
      [
        [100, 0],
        [100, 10],
      ],
      [[0, 10], [100, 10], { id: 'top' }],
    ]);
    const report = graph.shiftEdges(
      [
        [
          [
            [0, 0],
            [100, 0],
          ],
        ],
      ],
      10,
      {
        mergeEdgeAttributes: (winner, incoming) => ({ id: `${winner.id}+${incoming.id}` }),
      },
    );
    expect(report.mergedNodes).toBe(2);
    expect(report.collapsedEdges).toBe(2);
    expect(
      graph.getEdge([
        [0, 10],
        [100, 10],
      ])?.attributes.id,
    ).toBe('top+rung');
  });
});

/** A loop 1000 wide and 600 high; `left` runs up from the bottom run to the top run. */
const loop = (top: Point2D = [0, 600]) =>
  graphOf([
    [[0, 0], top, { id: 'left' }],
    [top, [1000, 600], { id: 'top' }],
    [[1000, 600], [1000, 0], { id: 'right' }],
    [[1000, 0], [0, 0], { id: 'bottom' }],
  ]);

describe('copyEdges', () => {
  it('copies a chain outward and carries the lines it ends on straight on', () => {
    const graph = loop();
    const before = graph.revision;
    const left: Segment2D = [
      [0, 0],
      [0, 600],
    ];
    const result = graph.copyEdges([[left]], 300, { tolerance: 1 });

    expect(graph.revision).toBe(before + 1);
    expect(result.edges.map((edge) => edge.endpoints)).toEqual([
      [
        [-300, 0],
        [-300, 600],
      ],
    ]);
    expect(result.edges[0]!.attributes.id).toBe('left');
    // Extensions take their lines' metadata.
    expect(result.extensions.map((edge) => [edge.endpoints, edge.attributes.id])).toEqual([
      [
        [
          [0, 0],
          [-300, 0],
        ],
        'bottom',
      ],
      [
        [
          [-300, 600],
          [0, 600],
        ],
        'top',
      ],
    ]);
    expect(graph.getNodeDegree([0, 0])).toBe(3);
    expect(graph.getNodeDegree([-300, 0])).toBe(2);
    expect(graph.getEdge(left)?.attributes.id).toBe('left'); // The original stays.
  });

  it('copies a chain inward onto the lines it lands on, splitting them', () => {
    const graph = loop();
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [0, 600],
          ],
        ],
      ],
      -300,
      { tolerance: 1 },
    );

    expect(result.extensions).toEqual([]);
    expect(result.splits.map(({ removed }) => removed.attributes.id).sort()).toEqual([
      'bottom',
      'top',
    ]);
    expect(graph.getNodeDegree([300, 0])).toBe(3);
    expect(graph.getNodeDegree([300, 600])).toBe(3);
    expect(result.joins).toBe(2);
  });

  it('closes a slanted join by sliding the copy end along the slanted line', () => {
    const graph = loop([0, 600]);
    graph.moveNode([1000, 600], [1000, 900]);
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [0, 600],
          ],
        ],
      ],
      300,
      { tolerance: 1 },
    );

    expect(result.edges[0]!.endpoints).toEqual([
      [-300, 0],
      [-300, 510],
    ]);
    expect(result.extensions[1]!.endpoints).toEqual([
      [-300, 510],
      [0, 600],
    ]);
    expect(graph.getNodeDegree([-300, 510])).toBe(2);
  });

  it('gives every new copy edge its own metadata through copyAttributes', () => {
    const graph = graphOf([
      [[0, 0], [100, 0], { id: 'a', side: 'left' }],
      [[50, 5], [50, 20], { id: 'cross' }],
    ]);
    let next = 0;
    const calls: Segment2D[] = [];
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [100, 0],
          ],
        ],
      ],
      10,
      {
        tolerance: 0.5,
        copyAttributes: (edge, endpoints) => {
          calls.push(endpoints);
          expect(edge.attributes.id).toBe('a');
          return { ...edge.attributes, id: `copy-${next++}` };
        },
      },
    );

    // The crossing splits the copy run into two pieces, each with a fresh id.
    expect(calls).toEqual([
      [
        [0, 10],
        [50, 10],
      ],
      [
        [50, 10],
        [100, 10],
      ],
    ]);
    expect(result.edges.map((edge) => edge.attributes)).toEqual([
      { id: 'copy-0', side: 'left' },
      { id: 'copy-1', side: 'left' },
    ]);
    expect(result.splits[0]!.removed.attributes.id).toBe('cross');
  });

  it('stores each copied edge in the endpoint order of the edge it copies', () => {
    const graph = graphOf([
      [[0, 0], [50, 0], { side: 'left' }],
      [[100, 0], [50, 0], { side: 'right' }],
    ]);
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [50, 0],
          ],
          [
            [100, 0],
            [50, 0],
          ],
        ],
      ],
      10,
      { tolerance: 0.5 },
    );
    expect(result.edges.map((edge) => [edge.endpoints, edge.attributes.side])).toEqual([
      [
        [
          [0, 10],
          [50, 10],
        ],
        'left',
      ],
      [
        [
          [100, 10],
          [50, 10],
        ],
        'right',
      ],
    ]);
  });

  it('takes extension metadata from extendAttributes', () => {
    const graph = loop();
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [0, 600],
          ],
        ],
      ],
      300,
      {
        tolerance: 1,
        extendAttributes: (edge, endpoints) => ({
          id: `${edge.attributes.id}-ext`,
          side: JSON.stringify(endpoints),
        }),
      },
    );
    expect(result.extensions.map((edge) => edge.attributes)).toEqual([
      { id: 'bottom-ext', side: '[[0,0],[-300,0]]' },
      { id: 'top-ext', side: '[[-300,600],[0,600]]' },
    ]);
  });

  it('copies at precision 0 onto rounded landing points', () => {
    const graph = graphOf(
      [
        [
          [0, 0],
          [100, 0],
        ],
        [
          [0, 0],
          [-100, -300],
        ],
        [
          [100, 0],
          [100, -100],
        ],
      ],
      0,
    );
    const result = graph.copyEdges(
      [
        [
          [
            [0, 0],
            [100, 0],
          ],
        ],
      ],
      -10,
      { tolerance: 1 },
    );

    // [0,0] slides to [-10/3, -10], which rounds onto the slanted line within tolerance.
    expect(result.edges[0]!.endpoints).toEqual([
      [-3, -10],
      [100, -10],
    ]);
    expect(result.splits).toHaveLength(2);
    expect(graph.getNodeDegree([-3, -10])).toBe(3);
  });

  it('validates before mutation and leaves the graph unchanged on failure', () => {
    const graph = loop();
    const before = graph.revision;
    const left: Segment2D = [
      [0, 0],
      [0, 600],
    ];
    expect(() => graph.copyEdges([[left]], 300, {} as never)).toThrow(RangeError);
    expect(() => graph.copyEdges([[left]], 300, { tolerance: -1 })).toThrow(RangeError);
    expect(() =>
      graph.copyEdges([[left]], 300, { tolerance: 1, copyAttributes: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      graph.copyEdges([[left]], 300, { tolerance: 1, copyAttributes: () => null as never }),
    ).toThrow(TypeError);
    expect(() =>
      graph.copyEdges([[left]], 300, {
        tolerance: 1,
        copyAttributes: () => {
          graph.addNode([1, 1]);
          return {};
        },
      }),
    ).toThrow(/inside a graph callback/);
    expect(graph.revision).toBe(before);
    expect(graph.edgeCount).toBe(4);
  });

  it('reuses one plan for copies on drafts', () => {
    const graph = loop();
    const plan = graph.planShift([
      [
        [
          [0, 0],
          [0, 600],
        ],
      ],
    ]);
    const draft = graph.copy();
    draft.copyEdges(plan, -300, { tolerance: 1 });
    expect(draft.edgeCount).toBe(7);
    expect(graph.edgeCount).toBe(4);
  });

  it('moves lines shorter than the default tolerance of core', () => {
    const tiny = 1e-7;
    const run: Segment2D = [
      [0, 3 * tiny],
      [5 * tiny, 3 * tiny],
    ];
    const graph = graphOf([
      [[0, 0], run[0]],
      [run[0], run[1]],
      [run[1], [6 * tiny, 0]],
    ]);
    graph.shiftEdges([[run]], tiny, { mode: ShiftMode.KEEP_LENGTH });
    expect(graph.edgeCount).toBe(3);
    const moved = graph.getNodePoints().filter(([, y]) => y > 0);
    expect(moved).toHaveLength(2);
    for (const [, y] of moved) {
      expect(y / tiny).toBeCloseTo(4);
    }
  });
});
