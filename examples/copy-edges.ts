import assert from 'node:assert/strict';
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Copy a straight run beside itself, joined to the lines its ends met; the original stays.
let next = 0;
const loop = () => {
  const graph = new SpatialGraph<{}, { id: string }>({ coordinatePrecision: 0 });
  graph.addEdges([
    {
      endpoints: [
        [0, 0],
        [0, 600],
      ],
      attributes: { id: 'left' },
    },
    {
      endpoints: [
        [0, 600],
        [1000, 900],
      ],
      attributes: { id: 'top' },
    },
    {
      endpoints: [
        [1000, 900],
        [1000, 0],
      ],
      attributes: { id: 'right' },
    },
    {
      endpoints: [
        [1000, 0],
        [0, 0],
      ],
      attributes: { id: 'bottom' },
    },
  ]);
  return graph;
};
const left = [
  [
    [0, 0],
    [0, 600],
  ],
] as const;

// Outward: the copy's ends slide past the ends of the lines they met, which carry straight on.
const outside = loop();
const out = outside.copyEdges([left], 300, {
  tolerance: 1,
  copyAttributes: (edge) => ({ ...edge.attributes, id: `copy-${next++}` }),
});
out.edges.map((edge) => edge.endpoints); // [[[-300, 0], [-300, 510]]]
out.extensions.map((edge) => edge.attributes.id); // ['bottom', 'top']

// Inward: the copy's ends land on those lines and split them.
const inside = loop();
const within = inside.copyEdges([left], -300, { tolerance: 1 });
within.splits.map(({ removed }) => removed.attributes.id); // ['bottom', 'top']

assert.deepEqual(
  out.edges.map((edge) => [edge.endpoints, edge.attributes.id]),
  [
    [
      [
        [-300, 0],
        [-300, 510],
      ],
      'copy-0',
    ],
  ],
);
assert.deepEqual(
  out.extensions.map((edge) => edge.endpoints),
  [
    [
      [0, 0],
      [-300, 0],
    ],
    [
      [-300, 510],
      [0, 600],
    ],
  ],
);
assert.deepEqual(
  out.extensions.map((edge) => edge.attributes.id),
  ['bottom', 'top'],
);
assert.equal(outside.getEdge(left[0])?.attributes.id, 'left'); // The original stays.
assert.equal(outside.getNodeDegree([0, 0]), 3);
assert.deepEqual(within.splits.map(({ removed }) => removed.attributes.id).sort(), [
  'bottom',
  'top',
]);
assert.equal(within.edges[0]?.attributes.id, 'left'); // Default: the original's metadata.
assert.equal(inside.getNodeDegree([300, 0]), 3);
assert.equal(inside.getNodeDegree([300, 690]), 3);
