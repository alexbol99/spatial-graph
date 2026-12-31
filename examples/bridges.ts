import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';
import type { SpatialEdge } from '@flatten-js/spatial-graph';

// A square loop with a tail of two edges.
const graph = new SpatialGraph();
graph.addPolyline(
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ],
  { tolerance: 0, closed: true, attributes: { name: 'loop' } },
);
graph.addPolyline(
  [
    [10, 0],
    [20, 0],
    [30, 0],
  ],
  { tolerance: 0, attributes: { name: 'tail' } },
);

// Removing a bridge disconnects its component; edges on a loop are never bridges.
const bridges = graph.getBridges(); // the two tail edges

// Closed edges count as absent, so the rest of an opened loop turns into bridges.
const shut = graph.getEdge([
  [0, 0],
  [10, 0],
]);
const closed = (edge: SpatialEdge) => shut !== null && edge.equals(shut);
const withoutOne = graph.getBridges({ closed }); // three loop edges and the tail

assert.deepEqual(
  bridges.map((edge) => edge.attributes.name),
  ['tail', 'tail'],
);
assert.equal(withoutOne.length, 5);
assert.ok(!withoutOne.some(closed));

// The query never changes the graph; removing a bridge does what it says.
assert.equal(graph.getConnectedComponents().length, 1);
graph.removeEdge(bridges[0]!);
assert.equal(graph.getConnectedComponents().length, 2);

// Callbacks run under the mutation guard.
assert.throws(() => graph.getBridges({ closed: (edge) => graph.removeEdge(edge) }), /callback/);
