import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Move one segment of a longer line; the line that goes on past it and the junction stay.
const graph = new SpatialGraph<{}, { id: string }>({ coordinatePrecision: 0 });
graph.addEdges([
  {
    endpoints: [
      [0, 0],
      [800, 0],
    ],
    attributes: { id: 'segment' },
  },
  {
    endpoints: [
      [800, 0],
      [1600, 0],
    ],
    attributes: { id: 'goes-on' },
  },
  {
    endpoints: [
      [800, 0],
      [800, 600],
    ],
    attributes: { id: 'crossing' },
  },
]);
const plan = graph.planShift([
  [
    [
      [0, 0],
      [800, 0],
    ],
  ],
]);

// Down: the crossing line is carried on by a connector to the end that left the junction.
const result = graph.rerouteEdges(plan, -70, {
  connectAttributes: (edge) => ({ id: `${edge?.attributes.id}-connector` }),
});
result.connectors.map((edge) => edge.endpoints); // [[[800, 0], [800, -70]]]
result.ends.map(({ edge, to }) => [edge.attributes.id, to]); // [['segment', [800, -70]]]
graph.getEdgeBetween([800, 0], [1600, 0])?.attributes.id; // 'goes-on', where it was

// Back past the junction: the connector is used up and the end lands on the crossing line.
const back = graph.planShift([
  [
    [
      [0, -70],
      [800, -70],
    ],
  ],
]);
const landed = graph.rerouteEdges(back, 120);
landed.splits.map(({ removed }) => removed.attributes.id); // ['crossing']

assert.deepEqual(
  result.connectors.map((edge) => edge.endpoints),
  [
    [
      [800, 0],
      [800, -70],
    ],
  ],
);
assert.equal(result.connectors[0]?.attributes.id, 'crossing-connector');
assert.deepEqual(
  result.ends.map(({ edge, to }) => [edge.attributes.id, to]),
  [['segment', [800, -70]]],
);
assert.equal(graph.getEdgeBetween([800, 0], [1600, 0])?.attributes.id, 'goes-on');
assert.deepEqual(
  landed.splits.map(({ removed }) => removed.attributes.id),
  ['crossing'],
);
assert.equal(graph.getEdgeBetween([0, 50], [800, 50])?.attributes.id, 'segment');
assert.equal(graph.hasNode([800, -70]), false);
