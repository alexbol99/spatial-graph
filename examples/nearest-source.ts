import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// A street with a depot at each end.
const graph = new SpatialGraph();
graph.addPolyline(
  [
    [0, 0],
    [10, 0],
    [20, 0],
    [30, 0],
    [40, 0],
  ],
  { tolerance: 0 },
);

// One search from all depots gives every node its nearest one.
const tree = graph.getShortestPathTree([
  [0, 0],
  [40, 0],
]);
const entry = tree.get([30, 0]); // null when absent or unreachable
if (entry) {
  entry.cost; // 10
  entry.next?.point; // [40, 0], the next node on the way
  entry.source.point; // [40, 0], the depot it leads to
}
const path = tree.pathFrom([10, 0]); // SpatialPath from the node to its depot

// A starting cost of 25 at the right depot moves the border between the two.
const delayed = graph.getShortestPathTree([[0, 0], { node: [40, 0], cost: 25 }]);
const total = delayed.get([30, 0])?.cost; // 30, now from [0, 0]

assert.ok(entry);
assert.equal(entry.cost, 10);
assert.deepEqual(entry.next?.point, [40, 0]);
assert.deepEqual(entry.source.point, [40, 0]);
assert.deepEqual(
  path?.nodes.map((node) => node.point),
  [
    [10, 0],
    [0, 0],
  ],
);
assert.equal(total, 30);
assert.deepEqual(delayed.get([30, 0])?.source.point, [0, 0]);

// The entry's cost holds the starting cost; the path's cost is that of its edges.
assert.equal(delayed.get([40, 0])?.cost, 25);
assert.equal(delayed.pathFrom([40, 0])?.cost, 0);

// Entries come cheapest first; equal costs go to the source listed first.
assert.deepEqual(
  tree.entries.map((item) => item.cost),
  [0, 0, 10, 10, 20],
);
assert.deepEqual(tree.get([20, 0])?.source.point, [0, 0]);

// `cost` works as in getShortestPath: null closes an edge.
const blocked = graph.getShortestPathTree([[0, 0]], {
  cost: (edge) => (edge.midpoint[0] === 25 ? null : edge.length),
});
assert.equal(blocked.entries.length, 3);
assert.equal(blocked.get([30, 0]), null);
assert.equal(blocked.pathFrom([30, 0]), null);
