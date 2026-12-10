import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';
import type { Point2D } from '@flatten-js/spatial-graph';

// A unit square with a tail at [1, 0].
const graph = new SpatialGraph();
graph.addEdge([
  [0, 0],
  [1, 0],
]);
graph.addEdge([
  [1, 0],
  [1, 1],
]);
graph.addEdge([
  [1, 1],
  [0, 1],
]);
graph.addEdge([
  [0, 1],
  [0, 0],
]);
graph.addEdge([
  [1, 0],
  [2, 0],
]);

// Number edges in walking order: each edge once, smallest counterclockwise turn first.
const labels: string[] = [];
graph.walkEdges(
  (_edge, from, to, depth) => {
    labels.push(`${labels.length + 1}: ${from.point} -> ${to.point} (depth ${depth})`);
  },
  { start: [0, 0], heading: [1, 0] },
);

// Returning true stops the walk past `to`; edges reachable only through it stay unvisited.
const pruned: Point2D[] = [];
graph.walkEdges((_edge, _from, to) => {
  pruned.push(to.point);
  return to.point[0] === 1 && to.point[1] === 0;
});

assert.deepEqual(labels, [
  '1: 0,0 -> 1,0 (depth 0)',
  '2: 1,0 -> 2,0 (depth 1)',
  '3: 1,0 -> 1,1 (depth 1)',
  '4: 1,1 -> 0,1 (depth 2)',
  '5: 0,1 -> 0,0 (depth 3)',
]);
assert.deepEqual(pruned, [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, 0],
]);
assert.equal(pruned.length, graph.edgeCount - 1);
assert.throws(
  () =>
    graph.walkEdges(() => {
      graph.clear();
    }),
  /graph callback/,
);
