import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';
import type { Point2D } from '@flatten-js/spatial-graph';

// A line between two depots, with a forked spur and a loop on a stem.
const graph = new SpatialGraph();
const lines: Point2D[][] = [
  [
    [0, 0],
    [10, 0],
    [20, 0],
    [30, 0],
  ],
  [
    [10, 0],
    [10, 5],
    [10, 9],
  ],
  [
    [10, 5],
    [12, 5],
  ],
  [
    [20, 0],
    [20, 5],
    [23, 5],
    [23, 9],
    [20, 5],
  ],
];
for (const points of lines) {
  graph.addPolyline(points, { tolerance: 0 });
}

const [spur, loop] = graph.getDeadEnds([
  [0, 0],
  [30, 0],
]);
if (spur && loop) {
  spur.opening.point; // [10, 0], where a second way opens
  spur.tips.map((tip) => tip.distance); // [9, 7], every closed end, deepest first
  const [deepest] = loop.tips; // kind 'loop': the loop has no closed end
  deepest?.point; // [23, 8], inside an edge, so deepest.node is null
  deepest?.points; // the walk back: [23, 8], [23, 5], [20, 5], [20, 0]
}

// With a single one-way target nothing is two-way: one dead end, which opens at the target.
const [all] = graph.getDeadEnds([[0, 0]]); // all.secondWay is false

assert.ok(spur && loop && all);
assert.deepEqual(spur.opening.point, [10, 0]);
assert.equal(spur.secondWay, true);
assert.deepEqual(
  spur.tips.map((tip) => [tip.kind, tip.distance]),
  [
    ['end', 9],
    ['end', 7],
  ],
);
assert.equal(loop.edges.length, 4);
assert.equal(loop.tips.length, 1);
const tip = loop.tips[0]!;
assert.equal(tip.kind, 'loop');
assert.equal(tip.node, null);
assert.equal(tip.distance, 11);
assert.deepEqual(tip.points, [
  [23, 8],
  [23, 5],
  [20, 5],
  [20, 0],
]);
assert.equal(graph.hasNode([23, 8]), false); // A result only: the edge is not split.
assert.deepEqual(all.opening.point, [0, 0]);
assert.equal(all.secondWay, false);
assert.equal(all.edges.length, graph.edgeCount);

// Length limits are the caller's: here, dead ends deeper than 10.
const long = [spur, loop].filter((end) => end.tips[0]!.distance > 10);
assert.deepEqual(long, [loop]);

// Without a target in the graph there is nothing to lead back to.
assert.deepEqual(graph.getDeadEnds([[99, 99]]), []);
