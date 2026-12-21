import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Fields such as 'left'/'right' depend on an edge's source-to-target direction.
type Side = 'left' | 'right';
const graph = new SpatialGraph<{}, { side: Side }>();
graph.addEdge(
  [
    [100, 0],
    [0, 0],
  ],
  { side: 'left' },
);
graph.addEdge(
  [
    [100, 0],
    [200, 0],
  ],
  { side: 'right' },
);

// A joined edge keeps the direction of the edge whose metadata wins (the first one).
const joined = graph.joinNode([100, 0]);
joined.edge?.endpoints; // [[200, 0], [0, 0]]: still running right to left
joined.edge?.attributes.side; // 'left'

// joinAttributes also receives the joined edge as stored, to read each side against it.
graph.addEdges([
  {
    endpoints: [
      [300, 0],
      [400, 0],
    ],
    attributes: { side: 'left' },
  },
  {
    endpoints: [
      [500, 0],
      [400, 0],
    ],
    attributes: { side: 'right' }, // the same side, seen running the other way
  },
]);
const flip = (side: Side): Side => (side === 'left' ? 'right' : 'left');
const sides: Side[] = [];
const straight = graph.joinNode([400, 0], {
  joinAttributes: (first, second, endpoints) => {
    const along = (edge: typeof first) =>
      edge.source.key === graph.getNodeKey(endpoints[0]) ||
      edge.target.key === graph.getNodeKey(endpoints[1]);
    for (const edge of [first, second]) {
      sides.push(along(edge) ? edge.attributes.side : flip(edge.attributes.side));
    }
    return { side: sides[0]! };
  },
});

// Edge merges report whether the incoming edge ran against the survivor.
const merges: boolean[] = [];
graph.addEdge(
  [
    [0, 0],
    [200, 50],
  ],
  { side: 'left' },
);
graph.mergeNodeInto([200, 50], [200, 0], {
  mergeEdgeAttributes: (winner, _incoming, merge) => {
    merges.push(merge.reversed);
    return { ...winner };
  },
});

assert.deepEqual(joined.edge?.endpoints, [
  [200, 0],
  [0, 0],
]);
assert.equal(joined.edge?.attributes.side, 'left');
assert.deepEqual(sides, ['left', 'left']); // Both edges agree once read along the joined edge.
assert.deepEqual(straight.edge?.endpoints, [
  [300, 0],
  [500, 0],
]);
assert.deepEqual(merges, [true]);
