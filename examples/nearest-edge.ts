import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Snap a dragged node onto another edge, ignoring its own edges and endpoint hits.
const graph = new SpatialGraph<{}, { layer?: string }>();
const dragged = graph.addNode([5, 1]);
graph.addEdge([dragged.point, [5, 10]]);
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { layer: 'walls' },
);
const snap = graph.findNearestEdge(dragged.point, {
  excludeNodes: [dragged],
  maxDistance: 2,
  endpointTolerance: 0.5,
  filter: (edge) => edge.attributes.layer === 'walls',
});

assert.ok(snap);
assert.deepEqual(snap.point, [5, 0]);
assert.equal(snap.distance, 1);
// Without the exclusion, the dragged node's own edge is at distance zero.
assert.equal(graph.findNearestEdge(dragged.point)?.distance, 0);

// Past maxDistance, or only near an endpoint, the answer is null: snap to a node instead.
assert.equal(graph.findNearestEdge([5, 3], { excludeNodes: [dragged], maxDistance: 2 }), null);
const nearEnd = [10.2, 0.1] as const;
assert.equal(graph.findNearestEdge(nearEnd, { excludeNodes: [dragged] })?.t, 1);
assert.equal(
  graph.findNearestEdge(nearEnd, { excludeNodes: [dragged], endpointTolerance: 0.5 }),
  null,
);
assert.deepEqual(graph.findNearestNode(nearEnd, { excludeNodes: [dragged] })?.point, [10, 0]);

// Excluded edges match in either orientation; scan applies the same options.
const options = {
  excludeEdges: [
    [
      [10, 0],
      [0, 0],
    ],
  ] as const,
};
assert.equal(graph.findNearestEdge([5, -1], options)?.edge.endpoints[1][1], 10);
assert.equal(
  graph.findNearestEdge([5, -1], options)?.edge.key,
  graph.findNearestEdge([5, -1], { ...options, scan: true })?.edge.key,
);
