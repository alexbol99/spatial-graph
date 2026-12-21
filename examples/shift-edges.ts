import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Move a straight run of edges square to itself; the lines joined to it only stretch.
const graph = new SpatialGraph<{}, { id: string }>({ coordinatePrecision: 0 });
graph.addEdges([
  {
    endpoints: [
      [0, 0],
      [500, 0],
    ],
    attributes: { id: 'run-a' },
  },
  {
    endpoints: [
      [500, 0],
      [1000, 0],
    ],
    attributes: { id: 'run-b' },
  },
  {
    endpoints: [
      [0, 0],
      [-300, -400],
    ],
    attributes: { id: 'slanted' },
  },
  {
    endpoints: [
      [500, 0],
      [500, -400],
    ],
    attributes: { id: 'branch' },
  },
  {
    endpoints: [
      [1000, 0],
      [1000, -400],
    ],
    attributes: { id: 'square' },
  },
]);
const run = [
  [
    [0, 0],
    [500, 0],
  ],
  [
    [500, 0],
    [1000, 0],
  ],
] as const;

// Plan once from the current coordinates; planning changes nothing.
const plan = graph.planShift([run]);
plan.chains[0]?.normal; // [0, 1]: left of the first edge's direction
plan.nodes.map(({ mode }) => mode); // ['slide', 'slide', 'slide']

// Each drag frame scales the same plan on a fresh copy of the start state.
const draft = graph.copy();
draft.moveNodes(plan.movesAt(plan.offsetsFor([40, 120]))); // only the part across the run counts

// Or plan and apply in one call. The slanted line slides, keeping its direction.
const report = graph.shiftEdges([run], 120);
graph.getEdgeBetween([-300, -400], [90, 120])?.attributes.id; // 'slanted'

assert.deepEqual(plan.chains[0]?.normal, [0, 1]);
assert.deepEqual(
  plan.nodes.map(({ mode }) => mode),
  ['slide', 'slide', 'slide'],
);
assert.equal(draft.getEdgeBetween([90, 120], [500, 120])?.attributes.id, 'run-a');
assert.equal(report.moved.length, 3);
assert.equal(
  graph.getEdge([
    [0, 0],
    [500, 0],
  ]),
  null,
);
assert.equal(graph.getEdgeBetween([90, 120], [500, 120])?.attributes.id, 'run-a');
assert.equal(graph.getEdgeBetween([-300, -400], [90, 120])?.attributes.id, 'slanted');
assert.equal(graph.getEdgeBetween([500, -400], [500, 120])?.attributes.id, 'branch');
assert.equal(graph.getEdgeBetween([1000, -400], [1000, 120])?.attributes.id, 'square');

// Two runs moved at once: the node they share goes where both moved lines cross.
const corner = new SpatialGraph();
corner.addEdges([
  {
    endpoints: [
      [0, 0],
      [100, 0],
    ],
    attributes: {},
  },
  {
    endpoints: [
      [0, 0],
      [0, 100],
    ],
    attributes: {},
  },
]);
const both = corner.planShift([
  [
    [
      [0, 0],
      [100, 0],
    ],
  ],
  [
    [
      [0, 0],
      [0, 100],
    ],
  ],
]);
const offsets = both.offsetsFor([-5, 10]); // [10, 5]: normals are [0, 1] and [-1, 0]
corner.shiftEdges(both, offsets);

assert.deepEqual(offsets, [10, 5]);
assert.equal(both.nodes[0]?.mode, 'corner');
assert.ok(
  corner.hasEdge([
    [-5, 10],
    [100, 10],
  ]),
);
assert.ok(
  corner.hasEdge([
    [-5, 10],
    [-5, 100],
  ]),
);
