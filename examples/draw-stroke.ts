import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Draw a stroke into an existing network: only the edges it touches are split.
const graph = new SpatialGraph<{}, { layer: string }>();
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { layer: 'base' },
);
graph.addEdge(
  [
    [0, 50],
    [10, 60],
  ],
  { layer: 'base' },
); // far away and crossing nothing: never touched
const revision = graph.revision;
const result = graph.addPolyline(
  [
    [0.2, 0.1], // within tolerance of node [0, 0]: snaps to it
    [5, 5],
    [5, -5], // the run crosses the base edge at [5, 0]
  ],
  { tolerance: 0.5, attributes: { layer: 'sketch' } },
);

assert.equal(graph.revision, revision + 1); // one transaction
assert.deepEqual(
  result.edges.map((edge) => edge.endpoints),
  [
    [
      [0, 0],
      [5, 5],
    ],
    [
      [5, 5],
      [5, 0],
    ],
    [
      [5, 0],
      [5, -5],
    ],
  ],
);
assert.equal(result.joins, 2); // [0, 0] and the new crossing node [5, 0]
assert.equal(result.collapsed, 0);

// splits lets callers carry their own per-edge data onto the halves.
assert.equal(result.splits.length, 1);
const [split] = result.splits;
assert.ok(split);
assert.deepEqual(split.removed.endpoints, [
  [0, 0],
  [10, 0],
]);
assert.deepEqual(
  split.edges.map((edge) => [edge.endpoints[1], edge.attributes.layer]),
  [
    [[5, 0], 'base'],
    [[10, 0], 'base'],
  ],
);
assert.equal(graph.getNodeType([5, 0]), 'junction');
assert.equal(graph.planarize().changed, false); // nothing left to node

// A closed stroke adds the run back to its first vertex. Runs that collapse to one node
// after snapping are skipped and counted.
const loop = graph.addPolyline(
  [
    [10, 0],
    [10.1, 0],
    [10, 10],
    [5, 5],
  ],
  { tolerance: 0.5, closed: true, attributes: { layer: 'sketch' } },
);
assert.equal(loop.collapsed, 1);
assert.equal(loop.edges.length, 3); // [10,0]-[10,10], [10,10]-[5,5] and [5,5]-[10,0]
assert.equal(graph.getNodeDegree([5, 5]), 4);
