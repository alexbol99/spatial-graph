import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Two supply points joined by a line, with a loop and a spur hanging off it.
const graph = new SpatialGraph();
const add = (points: [number, number][], closed = false) =>
  graph.addPolyline(points, { tolerance: 0, closed });
add([
  [0, 0],
  [10, 0],
  [20, 0],
  [30, 0],
]);
add(
  [
    [10, 0],
    [10, 10],
    [0, 10],
  ],
  true,
);
add([
  [20, 0],
  [20, 5],
]);

// What has two ways to a supply point that share no edge?
const reach = graph.getTwoWayReach([
  [0, 0],
  [30, 0],
]);
const onLine = reach.hasNode([20, 0]); // true: one way to each supply point
const onSpur = reach.hasNode([20, 5]); // false: both ways share the spur
const weak = graph.getEdges().filter((edge) => !reach.hasEdge(edge)); // the spur

// One target is one way out, so a loop back to it is not a second way ...
const single = graph.getTwoWayReach([[10, 0]]); // empty
// ... unless that target offers two separate ways itself.
const double = graph.getTwoWayReach([{ node: [10, 0], ways: 2 }]); // the loop at [10, 0]

assert.equal(onLine, true);
assert.equal(onSpur, false);
assert.deepEqual(
  weak.map((edge) => edge.endpoints),
  [
    [
      [20, 0],
      [20, 5],
    ],
  ],
);
assert.ok(reach.hasNode([10, 10])); // The loop hangs off a two-way node.
assert.equal(single.nodes.length, 0);
assert.deepEqual(double.nodes.map((node) => node.point).sort(), [
  [0, 10],
  [10, 0],
  [10, 10],
]);
assert.equal(double.edges.length, 3);

// Missing targets are ignored, and closed edges are neither crossed nor returned.
assert.equal(graph.getTwoWayReach([[99, 99]]).nodes.length, 0);
const cut = graph.getEdgeBetween([20, 0], [30, 0])!;
const partial = graph.getTwoWayReach(
  [
    [0, 0],
    [30, 0],
  ],
  { closed: (edge) => edge.equals(cut) },
);
assert.equal(partial.nodes.length, 0);

// The result describes the graph at the call; it does not follow edits.
graph.removeEdge(cut);
assert.equal(reach.hasEdge(cut), true);
