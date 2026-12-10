import { describe, expect, it } from 'vitest';
import { SpatialEdge, SpatialGraph, SpatialNode } from '../index.js';
import type {
  Point2D,
  Segment2D,
  TraversalCallback,
  Vector2D,
  WalkEdgesCallback,
  WalkEdgesOptions,
} from '../index.js';

const build = () => {
  const graph = new SpatialGraph();
  graph.addEdges([
    {
      endpoints: [
        [0, 0],
        [1, 0],
      ],
      attributes: {},
    },
    {
      endpoints: [
        [0, 0],
        [0, 1],
      ],
      attributes: {},
    },
    {
      endpoints: [
        [1, 0],
        [2, 0],
      ],
      attributes: {},
    },
    {
      endpoints: [
        [0, 1],
        [0, 2],
      ],
      attributes: {},
    },
    {
      endpoints: [
        [10, 0],
        [11, 0],
      ],
      attributes: {},
    },
  ]);
  graph.addNode([99, 99], { label: 'isolated' });
  return graph;
};

describe('Graphology traversal wrappers', () => {
  it('visits all components with BFS/DFS order and depth reset at roots', () => {
    const graph = build();
    const before = graph.export();
    const revision = graph.revision;
    const breadth: Array<[Point2D, number]> = [];
    const depthFirst: Array<[Point2D, number]> = [];
    const retained: SpatialNode[] = [];
    graph.bfs((node, depth) => {
      expect(node).toBeInstanceOf(SpatialNode);
      expect(Object.isFrozen(node.attributes)).toBe(true);
      breadth.push([node.point, depth]);
      retained.push(node);
    });
    graph.dfs((node, depth) => {
      depthFirst.push([node.point, depth]);
    });
    expect(breadth).toEqual([
      [[0, 0], 0],
      [[1, 0], 1],
      [[0, 1], 1],
      [[2, 0], 2],
      [[0, 2], 2],
      [[10, 0], 0],
      [[11, 0], 1],
      [[99, 99], 0],
    ]);
    expect(depthFirst).toEqual([
      [[0, 0], 0],
      [[0, 1], 1],
      [[0, 2], 2],
      [[1, 0], 1],
      [[2, 0], 2],
      [[10, 0], 0],
      [[11, 0], 1],
      [[99, 99], 0],
    ]);
    expect(retained.at(-1)!.attributes.label).toBe('isolated');
    expect(graph.export()).toEqual(before);
    expect(graph.revision).toBe(revision);
    graph.moveNode([99, 99], [100, 100]);
    expect(retained.at(-1)!.point).toEqual([99, 99]);
  });

  it.each(['bfsFromNode', 'dfsFromNode'] as const)(
    '%s visits only reachable nodes and accepts snapshots',
    (method) => {
      const graph = build();
      graph.addEdge([
        [2, 0],
        [0, 2],
      ]); // A cycle must not revisit nodes.
      const visited: SpatialNode[] = [];
      graph[method](graph.getNode([0, 0])!, (node) => {
        visited.push(node);
      });
      expect(visited).toHaveLength(5);
      expect(new Set(visited.map((node) => node.key)).size).toBe(5);
      expect(visited.every((node) => node.point[0] < 10)).toBe(true);
      const isolated: Array<[Point2D, number]> = [];
      graph[method]([99, 99], (node, depth) => {
        isolated.push([node.point, depth]);
      });
      expect(isolated).toEqual([[[99, 99], 0]]);
    },
  );

  it.each(['bfsFromNode', 'dfsFromNode'] as const)(
    '%s prunes expansion without cancelling already queued branches',
    (method) => {
      const graph = build();
      const visited: Point2D[] = [];
      graph[method]([0, 0], (node) => {
        visited.push(node.point);
        return node.equals(graph.getNode([1, 0])!);
      });
      expect(visited).toHaveLength(4);
      expect(visited).toContainEqual([0, 2]);
      expect(visited).not.toContainEqual([2, 0]);
      const rootOnly: Point2D[] = [];
      graph[method]([0, 0], (node) => {
        rootOnly.push(node.point);
        return true;
      });
      expect(rootOnly).toEqual([[0, 0]]);
    },
  );

  it.each(['bfs', 'dfs'] as const)(
    '%s starts new roots for nodes left unseen by pruning',
    (method) => {
      const graph = build();
      const depths: number[] = [];
      graph[method]((_node, depth) => {
        depths.push(depth);
        return true;
      });
      expect(depths).toEqual(Array(graph.nodeCount).fill(0));
    },
  );

  it('performs no visits for empty graphs or missing starts, and validates inputs', () => {
    const graph = new SpatialGraph();
    const unexpected: TraversalCallback = () => {
      throw new Error('Unexpected visit');
    };
    graph.bfs(unexpected);
    graph.dfs(unexpected);
    graph.bfsFromNode([0, 0], unexpected);
    graph.dfsFromNode([0, 0], unexpected);
    graph.addNode([1, 1]);
    graph.bfsFromNode([0, 0], unexpected);
    graph.dfsFromNode([0, 0], unexpected);
    expect(() => graph.bfsFromNode([NaN, 0], unexpected)).toThrow(/finite/);
    expect(() => graph.dfsFromNode([Infinity, 0], unexpected)).toThrow(/finite/);
    const invalid = null as unknown as TraversalCallback;
    expect(() => graph.bfs(invalid)).toThrow(/callback must be a function/);
    expect(() => graph.dfs(invalid)).toThrow(/callback must be a function/);
    expect(() => graph.bfsFromNode([0, 0], invalid)).toThrow(/callback must be a function/);
    expect(() => graph.dfsFromNode([0, 0], invalid)).toThrow(/callback must be a function/);
  });

  it.each(['bfs', 'dfs', 'bfsFromNode', 'dfsFromNode'] as const)(
    '%s rejects callback mutation/reentrancy and releases the guard after failure',
    (method) => {
      const graph = build();
      const run = (callback: TraversalCallback) => {
        if (method === 'bfs' || method === 'dfs') {
          graph[method](callback);
        } else {
          graph[method]([0, 0], callback);
        }
      };
      const before = graph.export();
      const revision = graph.revision;
      expect(() =>
        run(() => {
          graph.moveNode([0, 0], [5, 5]);
        }),
      ).toThrow(/graph callback/);
      expect(() =>
        run(() => {
          graph.dfs(() => {});
        }),
      ).toThrow(/graph callback/);
      expect(() =>
        run(() => {
          throw new Error('Visitor failed');
        }),
      ).toThrow('Visitor failed');
      expect(graph.export()).toEqual(before);
      expect(graph.revision).toBe(revision);
      let count = 0;
      run(() => {
        count++;
      });
      expect(count).toBeGreaterThan(0);
      expect(graph.removeNode([99, 99])).toBe(true);
    },
  );
});

const square = () => {
  // Unit square with a tail at [1, 0], a second component and an isolated node.
  const graph = new SpatialGraph();
  graph.addEdges(
    [
      [
        [0, 0],
        [0, 1],
      ],
      [
        [0, 0],
        [1, 0],
      ],
      [
        [1, 0],
        [1, 1],
      ],
      [
        [1, 1],
        [0, 1],
      ],
      [
        [1, 0],
        [2, 0],
      ],
      [
        [10, 0],
        [11, 0],
      ],
    ].map((endpoints) => ({ endpoints: endpoints as unknown as Segment2D, attributes: {} })),
  );
  graph.addNode([99, 99]);
  return graph;
};

type Step = [from: Point2D, to: Point2D, depth: number];

const walk = (graph: SpatialGraph, options?: WalkEdgesOptions, prune?: (step: Step) => boolean) => {
  const steps: Step[] = [];
  graph.walkEdges((edge, from, to, depth) => {
    expect(edge).toBeInstanceOf(SpatialEdge);
    expect(graph.getEdgeBetween(from, to)?.endpoints).toEqual(edge.endpoints);
    const step: Step = [from.point, to.point, depth];
    steps.push(step);
    return prune?.(step);
  }, options);
  return steps;
};

describe('walkEdges', () => {
  it('visits every edge once in left-turn order, component by component', () => {
    const graph = square();
    expect(walk(graph)).toEqual([
      [[0, 0], [1, 0], 0],
      [[1, 0], [2, 0], 1],
      [[1, 0], [1, 1], 1],
      [[1, 1], [0, 1], 2],
      [[0, 1], [0, 0], 3],
      [[10, 0], [11, 0], 0],
    ]);
    expect(graph.getConnectedComponents().map((component) => component[0]!.point)).toEqual([
      [0, 0],
      [10, 0],
      [99, 99],
    ]);
  });

  it('matches a stack walk over getNeighborsByLeftTurn and getEdgeBetween', () => {
    // Grid with diagonals, a crossing chord and an overlapping collinear edge, so turns and ties
    // (equal turns keep adjacency order) both matter.
    const graph = new SpatialGraph();
    for (let x = 0; x < 4; x++) {
      for (let y = 0; y < 4; y++) {
        graph.addEdge([
          [x, y],
          [x + 1, y],
        ]);
        graph.addEdge([
          [x, y],
          [x, y + 1],
        ]);
        if ((x + y) % 2 === 0) {
          graph.addEdge([
            [x, y],
            [x + 1, y + 1],
          ]);
        }
      }
    }
    graph.addEdge([
      [0, 0],
      [2, 0.5],
    ]);
    graph.addEdge([
      [1, 1],
      [3, 1],
    ]);

    const reference = (start: Point2D, heading: Vector2D): Step[] => {
      const steps: Step[] = [];
      const seen = new Set<string>();
      const stack: Array<[Point2D, Vector2D]> = [[start, heading]];
      while (stack.length > 0) {
        const [node, incoming] = stack.at(-1)!;
        const next = graph.getNeighborsByLeftTurn(node, incoming).find((neighbor) => {
          const edge = graph.getEdgeBetween(node, neighbor)!;
          return !seen.has(JSON.stringify(edge.endpoints));
        });
        if (!next) {
          stack.pop();
          continue;
        }
        seen.add(JSON.stringify(graph.getEdgeBetween(node, next)!.endpoints));
        steps.push([node, next.point, stack.length - 1]);
        stack.push([next.point, [next.point[0] - node[0], next.point[1] - node[1]]]);
      }
      return steps;
    };

    for (const [start, heading] of [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [2, 2],
        [0, 1],
      ],
      [
        [4, 4],
        [-1, -1],
      ],
      [
        [1, 3],
        [3, -2],
      ],
    ] as Array<[Point2D, Vector2D]>) {
      const steps = walk(graph, { start, heading });
      expect(steps).toEqual(reference(start, heading));
      expect(steps).toHaveLength(graph.edgeCount);
      expect(new Set(steps.map(([a, b]) => JSON.stringify([a, b].sort()))).size).toBe(
        graph.edgeCount,
      );
    }
  });

  it('starts at the given node and measures the first turn from the heading', () => {
    const graph = square();
    expect(walk(graph, { start: [1, 1], heading: [0, -1] })).toEqual([
      [[1, 1], [1, 0], 0],
      [[1, 0], [2, 0], 1],
      [[1, 0], [0, 0], 1],
      [[0, 0], [0, 1], 2],
      [[0, 1], [1, 1], 3],
      [[10, 0], [11, 0], 0],
    ]);
  });

  it('accepts snapshot starts and ignores starts outside a component', () => {
    const graph = square();
    expect(walk(graph, { start: graph.getNode([11, 0])!, heading: [-1, 0] }).slice(-1)).toEqual([
      [[11, 0], [10, 0], 0],
    ]);
    expect(walk(graph, { start: [50, 50] })).toEqual(walk(graph));
  });

  it('stops expansion past a node when the callback returns true', () => {
    const graph = square();
    const steps = walk(graph, {}, ([, to]) => to[0] === 1 && to[1] === 0);
    expect(steps).toEqual([
      [[0, 0], [1, 0], 0],
      [[0, 0], [0, 1], 0],
      [[0, 1], [1, 1], 1],
      [[1, 1], [1, 0], 2],
      [[10, 0], [11, 0], 0],
    ]);
    expect(steps).toHaveLength(graph.edgeCount - 1); // [1, 0] -> [2, 0] is only reachable past [1, 0].
  });

  it('makes no visits without edges and validates inputs', () => {
    const graph = new SpatialGraph();
    const unexpected: WalkEdgesCallback = () => {
      throw new Error('Unexpected visit');
    };
    graph.walkEdges(unexpected);
    graph.addNode([1, 1]);
    graph.walkEdges(unexpected, { start: [1, 1] });
    expect(() => graph.walkEdges(null as unknown as WalkEdgesCallback)).toThrow(
      /callback must be a function/,
    );
    expect(() => graph.walkEdges(unexpected, { heading: [0, 0] })).toThrow(/nonzero/);
    expect(() => graph.walkEdges(unexpected, { heading: [NaN, 0] })).toThrow(/finite/);
    expect(() => graph.walkEdges(unexpected, { start: [Infinity, 0] })).toThrow(/finite/);
  });

  it('rejects callback mutation/reentrancy and releases the guard after failure', () => {
    const graph = square();
    const before = graph.export();
    const revision = graph.revision;
    expect(() =>
      graph.walkEdges(() => {
        graph.removeEdge([
          [0, 0],
          [1, 0],
        ]);
      }),
    ).toThrow(/graph callback/);
    expect(() =>
      graph.walkEdges(() => {
        graph.walkEdges(() => {});
      }),
    ).toThrow(/graph callback/);
    expect(() =>
      graph.walkEdges(() => {
        throw new Error('Visitor failed');
      }),
    ).toThrow('Visitor failed');
    expect(graph.export()).toEqual(before);
    expect(graph.revision).toBe(revision);
    expect(walk(graph)).toHaveLength(graph.edgeCount);
  });
});
