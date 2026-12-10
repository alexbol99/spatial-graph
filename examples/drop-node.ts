import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Drop a dragged node: merge into a nearby node, join a nearby edge, or just move.
const graph = new SpatialGraph<{}, { layer?: string }>();
graph.addEdge(
  [
    [5, 3],
    [5, 10],
  ],
  { layer: 'spur' },
);
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { layer: 'wall' },
);
const preview = graph.snapPoint([4, 0.3], { tolerance: 0.5, excludeNodes: [[5, 3]] });
const before = graph.revision;
const drop = graph.moveNode([5, 3], [4, 0.3], { snapTolerance: 0.5 });

assert.ok(preview?.kind === 'edge'); // Preview without mutating.
assert.deepEqual(preview.point, [4, 0]);
assert.equal(drop.snapped, 'edge');
assert.deepEqual(drop.node.point, [4, 0]);
assert.equal(drop.node.type, 'junction');
assert.equal(graph.revision, before + 1); // Split and move are one transaction.

// The split edge is reported as it was; its halves keep its attributes.
assert.equal(drop.splitEdge?.attributes.layer, 'wall');
assert.equal(graph.getEdge(drop.splitEdge), null);
assert.equal(
  graph.getEdge([
    [0, 0],
    [4, 0],
  ])?.attributes.layer,
  'wall',
);
assert.equal(
  graph.getEdge([
    [4, 0],
    [5, 10],
  ])?.attributes.layer,
  'spur',
);

// A node within reach wins over edges, and the dragged node merges into it.
const merged = graph.moveNode([4, 0], [9.8, 0.3], { snapTolerance: 0.5 });
assert.equal(merged.snapped, 'node');
assert.deepEqual(merged.node.point, [10, 0]);
assert.equal(merged.mergedNodes, 1);

// Nothing within reach: a plain move. The node's own edges never attract it.
const plain = graph.moveNode([10, 0], [10, 4], { snapTolerance: 0.5 });
assert.equal(plain.snapped, null);
assert.deepEqual(plain.node.point, [10, 4]);
assert.equal(graph.snapPoint([20, 20], { tolerance: 0.5 }), null);
