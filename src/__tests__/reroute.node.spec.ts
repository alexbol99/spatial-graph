import { describe, expect, it, vi } from 'vitest';
import { ShiftMode, SpatialGraph } from '../index.js';
import type { Point2D, RerouteEdgesOptions } from '../index.js';

type Data = { id: string };
type Line = readonly [Point2D, Point2D, string];

const RUN: Line = [[0, 0], [800, 0], 'run'];
const ON: Line = [[800, 0], [1600, 0], 'on'];
const UP: Line = [[800, 0], [800, 600], 'up'];

const graphOf = (...lines: Line[]) => {
  const graph = new SpatialGraph<{ label?: string }, Data>({
    coordinatePrecision: 0,
    positionTolerance: Math.SQRT1_2 + 1e-9,
  });
  graph.addEdges(lines.map(([a, b, id]) => ({ endpoints: [a, b], attributes: { id } })));
  return graph;
};
type Graph = ReturnType<typeof graphOf>;

const byText = (a: string, b: string) => a.localeCompare(b);
const linesOf = (graph: Graph) =>
  graph
    .getEdges()
    .map(({ endpoints, attributes }) => {
      const ends = endpoints.map((point) => point.join()).sort(byText);
      return `${ends.join(' ')} ${attributes.id}`;
    })
    .sort(byText);
const lines = (...expected: string[]) => expected.sort(byText);

const run = (graph: Graph) => graph.getEdges().find(({ attributes }) => attributes.id === 'run')!;

/** Moves the run by `up`, whichever way it is stored. */
const reroute = (
  graph: Graph,
  up: number,
  options?: RerouteEdgesOptions<{ label?: string }, Data>,
) => {
  const plan = graph.planShift([[run(graph)]]);
  return graph.rerouteEdges(plan, plan.offsetsFor([0, up]), options);
};

describe('rerouteEdges', () => {
  it('steps off a junction and carries the crossing line on to the end', () => {
    const graph = graphOf(RUN, ON, UP);
    const keys = new Map(graph.getEdges().map(({ attributes, key }) => [attributes.id, key]));
    const { revision } = graph;

    const result = reroute(graph, -70);

    expect(linesOf(graph)).toEqual(
      lines('0,-70 800,-70 run', '800,-70 800,0 up', '1600,0 800,0 on', '800,0 800,600 up'),
    );
    expect(graph.revision).toBe(revision + 1);
    expect(run(graph).key).toBe(keys.get('run'));
    expect(graph.getEdgeBetween([800, 0], [1600, 0])?.key).toBe(keys.get('on'));
    expect(graph.getEdgeBetween([800, 0], [800, 600])?.key).toBe(keys.get('up'));
    expect(result.moved).toEqual([
      [
        [0, 0],
        [0, -70],
      ],
    ]);
    expect(result.ends.map(({ edge, from, to }) => [edge.attributes.id, from, to])).toEqual([
      ['run', [800, 0], [800, -70]],
    ]);
    expect(result.connectors.map(({ endpoints }) => endpoints)).toEqual([
      [
        [800, 0],
        [800, -70],
      ],
    ]);
    expect(result.passed).toEqual([]);
  });

  it('splits the crossing line when it lands on it', () => {
    const graph = graphOf(RUN, ON, UP);

    const result = reroute(graph, 70);

    expect(linesOf(graph)).toEqual(
      lines('0,70 800,70 run', '800,0 800,70 up', '1600,0 800,0 on', '800,600 800,70 up'),
    );
    expect(result.connectors).toEqual([]);
    expect(result.splits.map(({ removed }) => removed.attributes.id)).toEqual(['up']);
  });

  it('steps square off a line that only runs on', () => {
    const graph = graphOf(RUN, ON);

    reroute(graph, -70);

    expect(linesOf(graph)).toEqual(
      lines('0,-70 800,-70 run', '800,-70 800,0 on', '1600,0 800,0 on'),
    );
  });

  it('slides along the line at a corner, as shiftEdges does', () => {
    const graph = graphOf(RUN, UP);
    const shifted = graph.copy();

    const result = reroute(graph, -70);
    shifted.moveNodes([
      [
        [0, 0],
        [0, -70],
      ],
      [
        [800, 0],
        [800, -70],
      ],
    ]);

    expect(linesOf(graph)).toEqual(linesOf(shifted));
    expect(result.ends).toEqual([]);
    expect(result.moved).toHaveLength(2);
  });

  it('merges back into the junction it left, using the connector up', () => {
    const graph = graphOf(RUN, ON, UP);
    const before = linesOf(graph);
    reroute(graph, -70);

    const result = reroute(graph, 70);

    expect(linesOf(graph)).toEqual(before);
    expect(result.ends.map(({ edge, to }) => [edge.attributes.id, to])).toEqual([
      ['run', [800, 0]],
      ['up', [800, 0]],
    ]);
  });

  it('goes on past the far end of a used-up line', () => {
    const graph = graphOf(RUN, ON, UP);
    reroute(graph, -70);
    reroute(graph, 120);

    const direct = graphOf(RUN, ON, UP);
    reroute(direct, 50);

    expect(linesOf(graph)).toEqual(linesOf(direct));
  });

  it('leaves a line that runs through the end in one piece, and reports the node left on it', () => {
    const graph = graphOf(RUN, ON, UP);
    reroute(graph, 70);

    const { passed } = reroute(graph, -140);

    expect(passed.map(({ point }) => point)).toEqual([[800, 70]]);
    expect(graph.joinNode(passed[0]!).changed).toBe(true);
    const direct = graphOf(RUN, ON, UP);
    reroute(direct, -70);
    expect(linesOf(graph)).toEqual(linesOf(direct));
  });

  it('goes all the way onto a far node within tolerance', () => {
    const graph = graphOf(RUN, ON, UP);
    reroute(graph, -70);

    reroute(graph, 68, { tolerance: 2 });

    expect(graph.hasNode([800, -2])).toBe(false);
    expect(graph.getNodeDegree([800, 0])).toBe(3);
  });

  it('keeps the metadata of the junction on the junction', () => {
    const graph = graphOf(RUN, ON, UP);
    graph.setNodeLabel([800, 0], 'n1');

    reroute(graph, -70);

    expect(graph.getNodeLabel([800, 0])).toBe('n1');
    expect(graph.getNodeLabel([800, -70])).toBeNull();
  });

  it('asks connectAttributes once per added edge', () => {
    const graph = graphOf(RUN, ON, UP);
    const connectAttributes = vi.fn((edge: { attributes: Readonly<Data> } | null) => ({
      id: `${edge?.attributes.id}-connector`,
    }));

    const { connectors } = reroute(graph, -70, { connectAttributes });

    expect(connectAttributes).toHaveBeenCalledTimes(1);
    expect(connectors[0]?.attributes.id).toBe('up-connector');
  });

  it('gives connectAttributes every line at the joint when none leads the way', () => {
    const graph = graphOf(RUN, ON, [[800, 0], [1600, 40], 'fork']);

    const { connectors } = reroute(graph, -70, {
      connectAttributes: (edge, _endpoints, lines) => ({
        id: [edge?.attributes.id ?? 'none', ...lines.map((line) => line.attributes.id)].join(),
      }),
    });

    expect(connectors[0]?.attributes.id).toBe('none,on,fork');
    expect(connectors[0]?.endpoints).toEqual([
      [800, 0],
      [800, -70],
    ]);
  });

  it('moves inner nodes of a chain with the branches on them', () => {
    const graph = graphOf(
      [[0, 0], [400, 0], 'run'],
      [[400, 0], [800, 0], 'run-2'],
      [[400, 0], [400, -300], 'branch'],
      ON,
    );
    const chain = graph.getEdges().filter(({ attributes }) => attributes.id.startsWith('run'));
    const plan = graph.planShift([chain]);

    graph.rerouteEdges(plan, plan.offsetsFor([0, 50]));

    expect(graph.getEdgeBetween([400, 50], [400, -300])?.attributes.id).toBe('branch');
    expect(graph.getEdgeBetween([800, 0], [1600, 0])?.attributes.id).toBe('on');
  });

  it('changes nothing at offset 0', () => {
    const graph = graphOf(RUN, ON, UP);
    const { revision } = graph;

    expect(reroute(graph, 0).changed).toBe(false);
    expect(graph.revision).toBe(revision);
  });

  it('throws before it changes anything', () => {
    const graph = graphOf(RUN, ON, UP);
    const before = graph.export();
    const plan = graph.planShift([[run(graph)]]);
    const straight = graph.planShift([[run(graph)]], { mode: ShiftMode.KEEP_LENGTH });

    expect(() => graph.rerouteEdges(plan, Number.NaN)).toThrow(RangeError);
    expect(() => graph.rerouteEdges(plan, [1, 2])).toThrow(RangeError);
    expect(() => graph.rerouteEdges(plan, 50, { tolerance: -1 })).toThrow();
    expect(() => graph.rerouteEdges(plan, 50, { connectAttributes: 1 as never })).toThrow(
      TypeError,
    );
    expect(() => graph.rerouteEdges(straight, 50)).toThrow(/KEEP_ANGLE/);
    expect(() =>
      reroute(graph, -70, {
        connectAttributes: () => {
          throw new Error('no metadata');
        },
      }),
    ).toThrow('no metadata');
    expect(() =>
      reroute(graph, -70, {
        connectAttributes: () => {
          graph.clear();
          return { id: 'connector' };
        },
      }),
    ).toThrow(/callback/);
    expect(graph.export()).toEqual(before);

    graph.removeEdge(run(graph));
    expect(() => graph.rerouteEdges(plan, 50)).toThrow(/does not exist/);
  });

  it('keeps the network connected and noded at any angle, back and forth', () => {
    for (let degrees = 5; degrees < 176; degrees += 6) {
      const angle = (degrees * Math.PI) / 180;
      const top: Point2D = [
        Math.round(800 + 700 * Math.cos(angle)),
        Math.round(700 * Math.sin(angle)),
      ];
      for (const others of [[ON], []]) {
        for (const first of [-70, 5, 70, 200]) {
          for (const second of [35, -35, -70, -140]) {
            const graph = graphOf(RUN, [[800, 0], top, 'up'], ...others);
            reroute(graph, first);
            reroute(graph, second);

            const context = `${degrees}° ${others.length} ${first} ${second}`;
            for (const [, y] of run(graph).endpoints) {
              expect(Math.abs(y - first - second), context).toBeLessThanOrEqual(1);
            }
            expect(graph.getConnectedComponents(), context).toHaveLength(1);
            expect(graph.getStubs().length, context).toBeLessThanOrEqual(2 + others.length);
            for (const node of graph.getNodes()) {
              const near = graph.findNearestEdge(node.point, { excludeNodes: [node] });
              expect(near?.distance ?? Infinity, context).toBeGreaterThan(graph.positionTolerance);
            }
          }
        }
      }
    }
  });
});
