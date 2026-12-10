import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';
import type { Point2D, SpatialNode, Vector2D } from '@flatten-js/spatial-graph';

// A junction at the origin with three branches; [0, 1] continues to [0, 2].
const graph = new SpatialGraph();
graph.addEdges([
  {
    endpoints: [
      [0, 0],
      [1, 0],
    ],
    attributes: { name: 'east' },
  },
  {
    endpoints: [
      [0, 0],
      [0, 1],
    ],
    attributes: { name: 'north' },
  },
  {
    endpoints: [
      [-1, 0],
      [0, 0],
    ],
    attributes: { name: 'west' },
  },
  {
    endpoints: [
      [0, 1],
      [0, 2],
    ],
    attributes: { name: 'north-2' },
  },
]);

// Edges meeting at a node, in getNeighbors order; [] for a missing node.
const junction = graph.getNode([0, 0])!;
const incident = graph.getIncidentEdges(junction);
const names = incident.map((edge) => edge.attributes.name);
const missing = graph.getIncidentEdges([9, 9]);

// The far end of an edge seen from one endpoint, regardless of stored orientation.
const west = incident.find((edge) => edge.attributes.name === 'west')!;
const westEnd = west.otherEnd(junction)?.point; // [-1, 0]; null for a non-endpoint.

// Walk north from [0, 0], taking the first edge counterclockwise from the heading.
const walk: Point2D[] = [junction.point];
let previous = junction;
let current: SpatialNode | undefined = graph.getNode([0, 1])!;
while (current) {
  const at: SpatialNode = current;
  const from: SpatialNode = previous;
  walk.push(at.point);
  const heading: Vector2D = [at.point[0] - from.point[0], at.point[1] - from.point[1]];
  current = graph
    .getEdgesByLeftTurn(at, heading)
    .map((edge) => edge.otherEnd(at)!)
    .find((node) => !node.equals(from)); // undefined at a dead end
  previous = at;
}

assert.deepEqual(names, ['east', 'north', 'west']);
assert.deepEqual(missing, []);
assert.deepEqual(westEnd, [-1, 0]);
assert.equal(west.otherEnd([5, 5]), null);
assert.deepEqual(walk, [
  [0, 0],
  [0, 1],
  [0, 2],
]);

// Retained snapshots resolve against each other by stored position after a move;
// refetch to see the current far end. Incident order may change after an edit.
const north = incident[1]!; // taken before the move
graph.moveNode([0, 1], [0, 5]);
const refreshed = graph
  .getIncidentEdges(junction)
  .find((edge) => edge.attributes.name === 'north')!;
assert.deepEqual(north.otherEnd(junction)?.point, [0, 1]);
assert.deepEqual(refreshed.otherEnd(junction)?.point, [0, 5]);
assert.deepEqual(graph.getIncidentEdges([0, 1]), []);
