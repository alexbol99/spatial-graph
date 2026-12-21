import { describe, expect, it } from 'vitest';
import { SpatialGraph } from '../index.js';
import type { EdgeMerge, Segment2D } from '../index.js';

type Data = { side?: string; id?: string };

describe('direction of joined and merged edges', () => {
  it('joinNode keeps the direction of the edge whose metadata wins', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [100, 0],
        [0, 0],
      ],
      { side: 'L' },
    );
    graph.addEdge(
      [
        [100, 0],
        [200, 0],
      ],
      { side: 'R' },
    );
    const result = graph.joinNode([100, 0]);

    // The winning edge ran right to left, so the joined edge does too.
    expect(result.edge?.endpoints).toEqual([
      [200, 0],
      [0, 0],
    ]);
    expect(result.edge?.attributes.side).toBe('L');
  });

  it('joinAttributes receives the joined edge as stored', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [0, 0],
        [100, 0],
      ],
      { side: 'left' },
    );
    graph.addEdge(
      [
        [200, 0],
        [100, 0],
      ],
      { side: 'right' },
    );
    const seen: Segment2D[] = [];
    const result = graph.joinNode([100, 0], {
      joinAttributes: (first, second, endpoints) => {
        seen.push(endpoints);
        expect(first.endpoints[0]).toEqual([0, 0]);
        // `second` runs against the joined edge, so its side flips.
        const flipped = second.attributes.side === 'right' ? 'left' : 'right';
        return { side: first.attributes.side === flipped ? flipped : 'mixed' };
      },
    });
    expect(seen).toEqual([
      [
        [0, 0],
        [200, 0],
      ],
    ]);
    expect(result.edge?.endpoints).toEqual(seen[0]);
    expect(result.edge?.attributes.side).toBe('left');
  });

  it('collapseDegree2Node keeps an existing neighbor edge as stored', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [10, 0],
        [0, 0],
      ],
      { id: 'base' },
    );
    graph.addEdge([
      [0, 0],
      [5, 5],
    ]);
    graph.addEdge([
      [5, 5],
      [10, 0],
    ]);
    let seen: Segment2D | undefined;
    const result = graph.collapseDegree2Node([5, 5], {
      joinAttributes: (_first, _second, endpoints) => {
        seen = endpoints;
        return { id: 'joined' };
      },
    });
    expect(seen).toEqual([
      [10, 0],
      [0, 0],
    ]);
    expect(result.edge?.endpoints).toEqual(seen);
    expect(result.edge?.attributes.id).toBe('base');
  });

  it('moveNodes tells mergeEdgeAttributes that the incoming edge ran the other way', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [0, 0],
        [10, 0],
      ],
      { side: 'left' },
    );
    graph.addEdge(
      [
        [10, 5],
        [0, 0],
      ],
      { side: 'left' },
    );
    graph.addEdge([
      [10, 0],
      [20, 0],
    ]);
    const merges: EdgeMerge[] = [];
    graph.mergeNodeInto([10, 5], [10, 0], {
      mergeEdgeAttributes: (winner, incoming, merge) => {
        merges.push(merge);
        return merge.reversed && incoming.side !== winner.side ? winner : { side: 'both' };
      },
    });
    expect(merges).toEqual([
      {
        endpoints: [
          [0, 0],
          [10, 0],
        ],
        reversed: true,
      },
    ]);
    expect(graph.getEdge(merges[0]!.endpoints)?.endpoints).toEqual(merges[0]!.endpoints);
    expect(graph.getEdgeAttributes(merges[0]!.endpoints)?.side).toBe('both');
  });

  it('moveNode onto an edge keeps both halves and the moved edges in their directions', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [0, 0],
        [10, 0],
      ],
      { id: 'wall' },
    );
    graph.addEdge(
      [
        [4, 3],
        [4, 9],
      ],
      { id: 'spur' },
    );
    graph.moveNode([4, 3], [4, 0.2], { snapTolerance: 0.5 });
    const ends = (id: string) =>
      graph
        .getEdges()
        .filter((edge) => edge.attributes.id === id)
        .map((edge) => edge.endpoints);
    expect(ends('wall')).toEqual([
      [
        [0, 0],
        [4, 0],
      ],
      [
        [4, 0],
        [10, 0],
      ],
    ]);
    expect(ends('spur')).toEqual([
      [
        [4, 0],
        [4, 9],
      ],
    ]);
  });

  it('moveNode onto an edge reports a reversed incoming edge', () => {
    const graph = new SpatialGraph<{}, Data>();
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
        [4, 3],
      ],
      { id: 'up' },
    );
    graph.addEdge(
      [
        [4, 3],
        [10, 0],
      ],
      { id: 'down' },
    );
    const merges: EdgeMerge[] = [];
    graph.moveNode([4, 3], [4, 0.2], {
      snapTolerance: 0.5,
      mergeEdgeAttributes: (winner, _incoming, merge) => {
        merges.push(merge);
        return winner;
      },
    });
    expect(merges.map(({ reversed }) => reversed)).toEqual([false, false]);
    expect(merges.map(({ endpoints }) => endpoints)).toEqual([
      [
        [0, 0],
        [4, 0],
      ],
      [
        [4, 0],
        [10, 0],
      ],
    ]);
  });

  it('splitEdge and union report an existing edge as the survivor', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge([
      [0, 0],
      [10, 0],
    ]);
    graph.addEdge(
      [
        [5, 0],
        [0, 0],
      ],
      { id: 'short' },
    );
    const merges: EdgeMerge[] = [];
    const record = (winner: Readonly<Data>, _incoming: Readonly<Data>, merge: EdgeMerge) => {
      merges.push(merge);
      return { ...winner };
    };
    graph.splitEdge(
      [
        [0, 0],
        [10, 0],
      ],
      [5, 0],
      { mergeEdgeAttributes: record },
    );
    expect(merges).toEqual([
      {
        endpoints: [
          [5, 0],
          [0, 0],
        ],
        reversed: true,
      },
    ]);

    const other = new SpatialGraph<{}, Data>();
    other.addEdge([
      [10, 0],
      [5, 0],
    ]);
    graph.union(other, { mergeEdgeAttributes: record });
    expect(merges[1]).toEqual({
      endpoints: [
        [5, 0],
        [10, 0],
      ],
      reversed: true,
    });
    expect(graph.getEdge(merges[1]!.endpoints)?.endpoints).toEqual(merges[1]!.endpoints);
  });

  it('keeps two-argument callbacks working', () => {
    const graph = new SpatialGraph<{}, Data>();
    graph.addEdge(
      [
        [0, 0],
        [10, 0],
      ],
      { id: 'a' },
    );
    graph.addEdge(
      [
        [10, 0],
        [20, 0],
      ],
      { id: 'b' },
    );
    const result = graph.joinNode([10, 0], {
      joinAttributes: (first, second) => ({ id: `${first.attributes.id}${second.attributes.id}` }),
    });
    expect(result.edge?.attributes.id).toBe('ab');
  });
});
