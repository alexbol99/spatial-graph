# @flatten-js/spatial-graph

[![npm version](https://img.shields.io/npm/v/@flatten-js/spatial-graph.svg)](https://www.npmjs.com/package/@flatten-js/spatial-graph)

A 2D graph for routing, drawings, and line networks. Crossings become connected
nodes only when you explicitly split edges, insert with `addPolyline()` or call
`planarize()`. Nodes occupy canonical `[x, y]` coordinates; edges are straight
segments. SpatialGraph owns a private Graphology graph and mutable RBush indexes.
Queries return immutable `SpatialNode` and `SpatialEdge` snapshots.

This guide describes the 3.0 pre-release. It has the 2.x API (the breaking 2.0
redesign plus the additive 2.1, 2.2, 2.3 and 2.4 features; the 2.4 features need
3.0.0-alpha.3 or later) and needs `@flatten-js/core` 2.x.
Check the installed package version before applying these recipes to an older
project; see the migration sections below.

## Agent and documentation entry points

For agents using an **installed package**, start with [llms.txt](llms.txt), then
this README and the shipped `dist/index.d.ts` (ESM) or `dist/index.d.cts` (CJS).
Only the package root is a supported import; `src` and internal helpers are not
published. For repository work, read [AGENTS.md](AGENTS.md); [CLAUDE.md](CLAUDE.md)
imports that same guidance. Follow the task-based [examples guide](examples/README.md)
for executable contracts and the [agent-readiness audit](docs/agent-readiness-audit.md)
for findings and validation scope. Repository-only links require a source checkout.

## Install

```sh
npm install @flatten-js/spatial-graph@next @flatten-js/core@next
```

ESM and CommonJS are supported, with declarations for both. Node.js 22+ is
required. Raw TypeScript examples require Node.js 22.18+. `@flatten-js/core` 2.x
is a peer for geometry and explicit conversions; 1.x is not supported. Both are
pre-releases under the `next` tag. For core 1.x, install spatial-graph 2.x:
`npm install @flatten-js/spatial-graph @flatten-js/core`. Graphology and RBush are internal runtime
dependencies; SpatialGraph does not extend Graphology.

## Usage

<!-- example: snapshots.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Coordinates identify nodes; queries return values captured at the time of query.
const graph = new SpatialGraph();
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { label: 'link' },
);
graph.addEdge([
  [10, 0],
  [10, 10],
]);

const node = graph.getNode([10, 0]);
const edge = graph.getEdgeBetween([0, 0], [10, 0]);
if (node && edge) {
  node.type; // 'corner'
  edge.midpoint; // [5, 0]
  edge.length; // 10
  graph.moveNode(node, [12, 0]);
  node.point; // retained snapshot: [10, 0]
  graph.getNode([10, 0]); // null
  graph.getNode([12, 0]); // fetch the current snapshot
}
```

`Point2D` and `Segment2D` describe geometry. `NodeInput` and `EdgeInput` also
accept snapshots: the graph resolves their coordinates against current
membership. Snapshots have no graph reference; old `.type`, `.degree`, and
attributes remain readable after edits. Fetch again for current state.

## Coordinates and identity

Exact finite coordinates are the default. Configure `coordinatePrecision: 0`
to preserve the 1.x integer grid, or an integer from 0 to 15 for decimal
quantization. Quantization uses JavaScript `Math.round` (ties toward positive
infinity), normalizes negative zero, and rejects scaled coordinates outside the
safe integer range. It is a graph-local policy, preserved by copies and imports.

One canonical position identifies one node within a graph. `node.equals(other)`
compares canonical keys; `node.distanceTo(other)` measures Euclidean distance.
Removing and recreating at the same position compares equal. Cross-graph
comparisons are outside this contract. A move removes/recreates the node or
merges it into an occupied destination; old snapshots do not follow the move.
Edge equality compares undirected endpoint positions, independent of storage key.

`positionTolerance` defaults to `1e-9` graph units and controls geometric
containment. `straightAngleToleranceDeg` defaults to `1e-7` degrees. They do not
change equality. Classification is `isolated` (degree 0), `stub` (1),
`intermediate` (straight degree 2), `corner` (bent degree 2), or `junction` (3+).
Geometry is Cartesian, including when importing GeoJSON.

Removing a node or edge keeps endpoints that lose their last edge as isolated
nodes. Pass `{ pruneIsolated: true }` to `removeNode(s)` or `removeEdge(s)` to
also remove the nodes that call orphaned; isolated nodes that existed before it,
such as ones created with `addNode`, stay. With the option, `removeNodes` and
`removeEdges` return `{ removed, pruned }` instead of a count.

## Metadata and snapshots

Geometry belongs to the library. User fields such as `x`, `type`, `id`, `length`
and `weight` remain ordinary metadata: they cannot override geometry or routing.
Coordinate tuples, snapshots, and attribute dictionaries are frozen at runtime.
Attributes are shallow copies; nested values remain shared by default. Configure
`cloneNodeAttributes`/`cloneEdgeAttributes` for nested isolation. Hooks must return
object dictionaries. Mutation from operation callbacks throws.

<!-- example: metadata.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

interface NodeData {
  name: string;
}
interface EdgeData {
  width: number;
  weight?: number;
  label?: 'main' | 'secondary';
}

// Edges and splits create nodes implicitly, so required node fields need a factory.
const graph = new SpatialGraph<NodeData, EdgeData>({
  createNodeAttributes: () => ({ name: '' }),
});
const inserted = graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { width: 3, weight: 999 },
);
if (inserted.status !== 'collapsed') {
  const width: number = inserted.edge.attributes.width;
  graph.mergeEdgeAttributes(inserted.edge, { width: width + 1 });
  graph.setEdgeLabel(inserted.edge, 'main');
}
```

Required node fields require a factory for implicit endpoints and split nodes;
required edge/node attribute arguments cannot be omitted. Graph metadata has
separate `getGraphAttribute`, `setGraphAttribute`, `getGraphAttributes`, and
`replaceGraphAttributes` methods. Label setters update existing elements only;
`null` removes an optional label; generic required labels cannot be removed.

## Edits and conflict policy

`addNode` upserts metadata, with supplied values winning. `addEdge` reports
`added`, `existing`, or `collapsed`; duplicate insertions keep existing metadata,
and collapsed inputs create no nodes. `addEdges` accepts records with
`endpoints` and `attributes`, validates the whole batch, and reports each input
in order, plus counts.

Moves are simultaneous, including swaps and chains. Invalid sources or
conflicting targets for one source reject the entire operation. For merges,
stationary destination metadata wins; otherwise the smallest canonical source
key wins conflicting fields. Edge conflicts use canonical original endpoint
pairs. Nonconflicting metadata is combined. `moveNodes`, `mergeNodeInto`, and
`union` accept custom conflict callbacks and report merged/collapsed elements.
Callbacks receive copied top-level dictionaries during planning.

`splitEdge` validates both the proposed point and its canonical insertion
position against the segment before deleting anything. Endpoint and missing
splits are reported no-ops. Metadata is copied to both pieces; IDs are never
rewritten automatically. Use `splitAttributes` for application identity rules.
Existing replacement edges win conflicts by default.

`joinNode` requires a straight degree-2 node and no existing edge between its
neighbors. It reports why a join is skipped. `collapseDegree2Node` explicitly
allows changing a bend or collapsing a triangle. `joinAttributes` customizes
metadata reconciliation; the default preserves the smallest original endpoint
pair's conflicting fields. These operations report the resulting edge.

## Recipes

Each snippet below creates its own graph and is checked against a matching
[asserting example](examples/README.md). Examples run against source in the test
suite and against `dist` in release validation. Assertions following each snippet
in the example record the expected result.

**Route and measure**

<!-- example: routing.ts -->

```ts
import { PathAlgorithm, SpatialGraph } from '@flatten-js/spatial-graph';

// Two alternatives: a short direct edge and a longer, cheaper detour.
const graph = new SpatialGraph();
graph.addEdges([
  {
    endpoints: [
      [0, 0],
      [20, 0],
    ],
    attributes: { fare: 10 },
  },
  {
    endpoints: [
      [0, 0],
      [0, 10],
    ],
    attributes: { fare: 1 },
  },
  {
    endpoints: [
      [0, 10],
      [20, 10],
    ],
    attributes: { fare: 1 },
  },
  {
    endpoints: [
      [20, 10],
      [20, 0],
    ],
    attributes: { fare: 1 },
  },
]);
const path = graph.getShortestPath([0, 0], [20, 0], { algorithm: PathAlgorithm.AStar });
const length = path?.length; // 20; missing/disconnected endpoints yield null.
```

`PathAlgorithm.Dijkstra` is the default; select A* with `PathAlgorithm.AStar`.
Both delegate to `graphology-shortest-path` through a spatial result adapter. A cost callback returns a finite nonnegative number or
`null` to close an edge; zero is valid. A* defaults to Euclidean distance for
length routing and zero for custom costs. A supplied heuristic must be
admissible, finite, nonnegative, and zero at the destination; the implementation
supports reopening. Closed edges are removed from a temporary Graphology copy
because upstream weight getters coerce `null` to a default weight; routes without
closed edges use the private graph directly. Missing/disconnected endpoints return `null`. A route from
an existing node to itself has one node and no edges.

`route(fromPoint, toPoint, {maxSnapDistance})` virtually attaches exact nearest
projections and returns traversal `points`, `length`, `cost`, and both snap
results. It uses geometric cost and leaves the graph/revision unchanged. Its
length is the network distance between projections; add `from.distance` and `to.distance`
yourself if your application includes the access legs. Virtual routing uses a
temporary Graphology copy with projection nodes, adding O(V+E) time and space
per query before the search.

**Find the nearest of many sources (2.4)**

<!-- example: nearest-source.ts -->

```ts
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
```

`getShortestPathTree(sources, { cost })` runs one Dijkstra search from all sources.
`entries` lists `{ node, cost, next, edge, source }` for every node that reaches a
source, cheapest first; `get(node)` finds one and `pathFrom(node)` gives the whole
`SpatialPath` from the node to its source. Both return `null` for absent and unreachable
nodes. `cost` works as in `getShortestPath`. A source given as `{ node, cost }` starts at
that finite nonnegative cost; `null` or `Infinity` leaves it out. An entry's `cost`
includes the starting cost, a path's `cost` does not. A source may itself lead to a
cheaper one. Equal costs go to the source listed first, then to the path found first.
Missing sources are ignored; a repeated one keeps its lowest cost. The result describes
the graph as it was at the call.

**Find bridges (2.4)**

<!-- example: bridges.ts -->

```ts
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
```

`getBridges()` returns the edges whose removal disconnects their component, over all
components in O(V+E). An edge for which `closed` returns true counts as absent: it is
neither crossed nor returned. To share a routing `cost` callback, pass
`closed: (edge) => cost(edge) === null`.

**Find what has two ways out (2.4)**

<!-- example: two-way-reach.ts -->

```ts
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
```

`getTwoWayReach(targets, { closed })` returns the nodes and edges with two ways to the
targets that share no edge, so they still reach a target when any one edge fails. Each
target is one way out: a loop back to a single target is not a second way. Pass
`{ node, ways: 2 }` for a target with two separate ways out; it is then two-way itself,
and so is a loop back to it. The ways may share nodes. A repeated target counts once,
with its largest `ways`; targets missing from the graph are ignored, and no targets
give an empty result. `nodes` and `edges` are snapshots in graph order; `hasNode` and
`hasEdge` take constant time and describe the graph as it was at the call.

**Find dead ends (2.4)**

<!-- example: dead-ends.ts -->

```ts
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
```

`getDeadEnds(targets, { closed })` groups the open edges that reach a target but have
one way out only; `targets`, `ways` and `closed` work as in `getTwoWayReach`. Edges
connected through nodes that are not two-way form one dead end, so two spurs that meet
only at a two-way node are two. Each dead end has one `opening`: the two-way node it
hangs from. Where the only target is a one-way one, no node is two-way: everything
connected to it is one dead end that opens at the target, with `secondWay: false`.
Edges cut off from every target are left out.

`tips` holds every closed end (`kind: 'end'`), deepest first, each with its `distance`
in edge lengths and the walk back as `points` and `edges`. If the farthest point of the
dead end lies on a loop with one way in and is deeper than every closed end, it comes
first with `kind: 'loop'`. It may lie inside an edge: `node` is then `null`, `point` is
exact, and only part of the first walked edge counts. A dead end has at most one loop
tip. The graph is not changed; length limits and which tip matters are the caller's
decision.

**Snap and connect**

<!-- example: snap-and-connect.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Split first to make the projection a connected graph node, then add the spur.
const graph = new SpatialGraph();
graph.addEdge([
  [0, 0],
  [20, 0],
]);
const site = [4, 3] as const;
const nearest = graph.findNearestEdge(site);
if (nearest) {
  graph.splitEdge(nearest.edge, nearest.point);
  graph.addEdge([site, nearest.point]);
}
```

Nearest results contain `edge`, exact `point`, `distance`, parameter `t`, and
`clamped`. The parameter follows the returned edge's source-to-target
orientation. An exactly perpendicular endpoint foot is not clamped. RBush uses
bounding-box lower bounds and exact segment distances, preserving insertion
order for ties. `{scan: true}` selects the reference scan for comparison.
Empty graphs return `null`. The example uses exact coordinates: on a quantized
graph, a projection may round off its segment and `splitEdge` will throw before
mutation. See [precision.ts](examples/precision.ts). Index entries update with
every geometry mutation; metadata edits leave them unchanged.

**Nearest edge with snapping options (2.1)**

<!-- example: nearest-edge.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Snap a dragged node onto another edge, ignoring its own edges and endpoint hits.
const graph = new SpatialGraph<{}, { layer?: string }>();
const dragged = graph.addNode([5, 1]);
graph.addEdge([dragged.point, [5, 10]]);
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { layer: 'walls' },
);
const snap = graph.findNearestEdge(dragged.point, {
  excludeNodes: [dragged],
  maxDistance: 2,
  endpointTolerance: 0.5,
  filter: (edge) => edge.attributes.layer === 'walls',
});
```

Here `snap.point` is `[5, 0]`; without `excludeNodes`, the dragged node's own edge
would win at distance zero. An edge must pass every option. `excludeNodes` skips
edges incident to those nodes and `excludeEdges` skips segments in either
orientation; both accept coordinates or snapshots, use the graph's canonical
precision and ignore absent entries. `maxDistance` is inclusive: nothing that close
returns `null`. `endpointTolerance` rejects a projection at or within that distance
of either endpoint, so the caller can snap to the node with `findNearestNode`
instead; `0` rejects exact endpoint projections only. `filter` receives edge
snapshots synchronously under the mutation guard, and only for candidates that
pass the other options and would be the nearest so far. The index stops at the
best accepted distance, so rejected edges do not cost a full scan. `{ scan: true }`
applies the same options to the reference scan. Invalid options throw before the
search. See [nearest-edge.ts](examples/nearest-edge.ts).

**Nearest node with exclusions (2.0.1)**

<!-- example: nearest-node.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

const graph = new SpatialGraph();
const moving = graph.addNode([0, 0]);
graph.addNode([20, 0]);
const target = [5, 0] as const;
const nearest = graph.findNearestNode(target, { excludeNodes: [moving] });
```

Here `nearest` is the node at `[20, 0]`, even though the excluded node is closer.
`excludeNodes` accepts a readonly array of coordinate tuples or node snapshots;
absent entries are ignored, and an empty or fully excluded graph returns `null`.
Exclusions use the graph's canonical precision; a retained snapshot excludes its
old coordinates, not a stable metadata identity after movement. Query coordinates
remain exact and invalid coordinates/exclusions throw without changing the graph.

Node lookup uses `rbush-knn` with an exclusion filter and bounded exact-distance
refinement to preserve insertion-order ties and extreme-coordinate correctness.
`{ scan: true }` applies the same exclusions using the reference scan. Edge
queries keep their exact segment-distance search; nearest bounding boxes are not a
substitute for nearest segments. See [nearest-node.ts](examples/nearest-node.ts).

**Draw a stroke (locally noded) (2.1)**

<!-- example: draw-stroke.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Draw a stroke into an existing network: only the edges it touches are split.
const graph = new SpatialGraph<{}, { layer: string }>();
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { layer: 'base' },
);
graph.addEdge(
  [
    [0, 50],
    [10, 60],
  ],
  { layer: 'base' },
); // far away and crossing nothing: never touched
const revision = graph.revision;
const result = graph.addPolyline(
  [
    [0.2, 0.1], // within tolerance of node [0, 0]: snaps to it
    [5, 5],
    [5, -5], // the run crosses the base edge at [5, 0]
  ],
  { tolerance: 0.5, attributes: { layer: 'sketch' } },
);
```

`addPolyline(points, { tolerance, attributes?, closed? })` inserts a drawn stroke in
one transaction and one revision, touching only edges within reach of the stroke.
Each vertex snaps to the nearest node within `tolerance`, else onto the nearest
edge (an edge hit within tolerance of an end snaps to that end). Each run is
then split where it crosses or touches existing edges, existing nodes and the
stroke's own earlier runs; crossings within tolerance of a run end or of each other
share one node, so existing edges can bend by up to `tolerance`. Collinear overlaps
reuse the existing edge and keep its attributes. The result reports `edges` added
(in stroke order), `splits` (each removed edge snapshot with its current pieces,
for carrying caller metadata onto them), `joins` (distinct nodes where the stroke
meets the pre-existing network) and `collapsed` runs skipped because both ends
snapped to one node. A tolerance below the graph's `positionTolerance` uses that
instead. On a quantized graph, a contact that rounds farther than `tolerance` off
its edge throws before mutation. Pieces bent by merged contacts are noded again
exactly against each other and nearby edges, so the stroke leaves no crossing for
`planarize()`. See [draw-stroke.ts](examples/draw-stroke.ts).

**Drop a dragged node with snapping (2.1)**

<!-- example: drop-node.ts -->

```ts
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
```

`moveNode(node, target, { snapTolerance })` covers the three ways an editor drag
ends, as one transaction with one `revision` bump: the node merges into a node
within tolerance, or the nearest edge within tolerance is split and the node
moves onto the split point (`snapped: 'edge'`), or it simply moves
(`snapped: null`). The moving node and its own edges never attract it. Nodes win
over edges, and an edge hit whose projection is within tolerance of an endpoint
counts as a hit on that endpoint node. The split halves keep the original edge's
attributes and the moved node keeps its own; an edge of the moved node that then
coincides with a half merges into it under `mergeEdgeAttributes`. The result
adds `node` (the moved node's current snapshot) and `splitEdge` (the edge that
was split, as it was) to the usual move report. `snapPoint(point, { tolerance,
excludeNodes })` answers the same question without moving anything, for hover
feedback; an edge hit reports the canonical `point` where the node would land,
its `t` along `edge.endpoints`, and the `distance`. Tolerances below
`positionTolerance` use it instead. On a quantized graph, a split point that
rounds farther than the tolerance off its edge throws before mutation. See
[drop-node.ts](examples/drop-node.ts).

**Shift straight runs square to themselves (2.2)**

<!-- example: shift-edges.ts -->

```ts
import { ShiftMode, SpatialGraph } from '@flatten-js/spatial-graph';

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
plan.nodes.map(({ motion }) => motion); // ['slide', 'slide', 'slide']

// Each drag frame scales the same plan on a fresh copy of the start state.
const draft = graph.copy();
draft.moveNodes(plan.movesAt(plan.offsetsFor([40, 120]))); // only the part across the run counts

// Or plan and apply in one call. The slanted line slides, keeping its direction.
const report = graph.shiftEdges([run], 120);
graph.getEdgeBetween([-300, -400], [90, 120])?.attributes.id; // 'slanted'

// KEEP_LENGTH (the old straight move): the run keeps its length and joined lines turn.
const straight = graph.copy();
straight.shiftEdges(
  [
    [
      [
        [90, 120],
        [500, 120],
      ],
      [
        [500, 120],
        [1000, 120],
      ],
    ],
  ],
  30,
  {
    mode: ShiftMode.KEEP_LENGTH,
  },
);
straight.getEdgeBetween([-300, -400], [90, 150])?.attributes.id; // 'slanted', now steeper
```

`planShift(chains, options)` works out, without changing anything, how each node
of one or more straight chains moves when the chains move square to themselves.
A chain is a list of edges, in any order, that forms one simple path; it is
treated as the straight line through its end nodes, and its unit `normal` points
left of the direction its first given edge runs. `mode` picks how the lines
joined to it behave: `ShiftMode.KEEP_ANGLE` (the default) keeps their angle,
`ShiftMode.KEEP_LENGTH` keeps the chain's length and moves every node straight
across, so joined lines turn. Under KEEP_ANGLE each chain node slides along the
line joined to it from outside every chain, so that line keeps its direction and
only changes length (`motion: 'slide'`, with the edges in `along`). It moves
straight across instead (`'across'`) when it has no outside edges, when they do
not lie on one line within `parallelTolerance` (|sin|, default 0.02), when their
line runs within `minAcross` of the chain (|cos| against the normal, default
0.25), or when `slideAlong(edge)` returns false for one of them; those three
options apply to KEEP_ANGLE only. A node shared by
two non-parallel chains goes to where both moved lines cross (`'corner'`); one
shared by parallel chains moves once, with the first chain listed.
`plan.movesAt(offsets)` scales the plan by one offset, or one per chain, into
`[from, to]` pairs for `moveNodes`, which quantizes them. `plan.offsetsFor(vector)`
takes the part of a drag vector across each chain. The plan stays tied to the
coordinates it was made from: for a drag, plan once and apply each frame to a
fresh `copy()` of the start state. `shiftEdges(chainsOrPlan, offsets, options)`
plans (unless given a plan) and moves in one transaction under the usual
conflict policy. See [shift-edges.ts](examples/shift-edges.ts).

**Move a segment and leave its junctions in place (2.3)**

<!-- example: reroute-edges.ts -->

```ts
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
```

`shiftEdges` moves whole nodes, so every edge at a moved node goes along.
`rerouteEdges(chainsOrPlan, offsets, options)` applies the same plan but lets the
chain's ends leave the lines they join: one transaction, one revision. An end with
one straight outside line slides along it, as in `shiftEdges`. At a junction, or
where the line only goes on, the node stays and the end steps off along the outside
line that leads that way: it splits that line where it lands on it (`splits`), or a
new edge connects it (`connectors`). Without such a line the connector runs square to
the chain. An end that slides past the far node of its line goes on from there by the
same rules. Inner chain nodes move as in `shiftEdges`. Edges that move or stay keep
their keys and metadata; `connectAttributes(edge, endpoints, lines)` gives connectors
theirs: `edge` is the line a connector carries on, or null when it runs square, and
`lines` are all outside edges at the joint. The default copies `edge`, else the first line. `ends` tells where each edge's end went,
and `passed` lists nodes left with one straight line through them, for `joinNode`.
It needs a `KEEP_ANGLE` plan, and copies the graph once per call. See
[reroute-edges.ts](examples/reroute-edges.ts).

**Copy a run beside itself (2.2)**

<!-- example: copy-edges.ts -->

```ts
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
```

`copyEdges(chainsOrPlan, offsets, { tolerance })` adds a copy of the chains where
`shiftEdges` would move them and leaves the originals: one transaction, one
revision. The copy is noded into the network as `addPolyline` nodes a stroke, so
a copy end that lands on an outside line splits it there. Where a chain end
slides outward past the end of its outside line, that line is carried straight
on to the copy end by a new edge, reported in `extensions`.
`copyAttributes(edge, endpoints)` gives each new copy edge its
metadata, once per edge added, so a run split by a crossing gets a call per piece;
use it for fresh IDs. `extendAttributes(edge, endpoints)` does the same for
extensions and defaults to the outside line's metadata. With `ShiftMode.KEEP_LENGTH`
the copy moves straight across and no lines are extended. Edges the copy splits
keep their attributes on both pieces, as in `addPolyline`. See
[copy-edges.ts](examples/copy-edges.ts).

**Planarize crossings**

<!-- example: planarize.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Geometric crossings alone do not create adjacency. Planarize splits ALL cuts.
const graph = new SpatialGraph();
graph.addEdges([
  {
    endpoints: [
      [0, 0],
      [10, 10],
    ],
    attributes: {},
  },
  {
    endpoints: [
      [0, 10],
      [10, 0],
    ],
    attributes: {},
  },
  {
    endpoints: [
      [0, 2],
      [10, 2],
    ],
    attributes: {},
  },
]);
const disconnected = graph.getShortestPath([0, 0], [0, 2]); // null
const report = graph.planarize();
```

Planarization is atomic and idempotent for representable intersections. Under a
fixed grid, unrepresentable intersections are reported in `unresolved` without
changing the graph. Overlap pieces use deterministic metadata merging.
Candidate searches include `positionTolerance`: an endpoint within that distance
of another edge may be used as their shared junction.
`mergeNearbyNodes(tolerance)` forms transitive distance clusters and chooses the
smallest canonical key as representative; its `maxDisplacement` may exceed the
tolerance. Grid quantization and proximity clustering are different operations.

**Save and load**

<!-- example: save-and-load.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';

// Spatial JSON is the persistence format: geometry, keys, policies, and metadata.
const graph = new SpatialGraph({ coordinatePrecision: 0 });
graph.addEdge(
  [
    [0, 0],
    [10, 0],
  ],
  { name: 'first' },
);
graph.addEdge(
  [
    [10, 0],
    [10, 10],
  ],
  { name: 'second' },
);
graph.setNodeLabel([0, 0], 'origin');
graph.setGraphAttribute('name', 'network');
const restored = SpatialGraph.fromJSON(JSON.parse(JSON.stringify(graph.export())));
```

The spatial envelope has schema `spatial-graph`, version `2`, explicit geometry,
options, graph metadata, node records, and keyed edge records. Metadata must be
JSON-compatible for lossless JSON serialization. Factories and clone hooks are
not serialized; supply them again when restoring a typed graph. `import(data)` replaces the
graph after full validation; `{merge: true}` uses the union policy and requires
matching options. `fromLegacyJSON(data, {coordinatePrecision: 0})` explicitly
imports legacy Graphology exports and returns `{graph, report}` with node/edge
collision and collapse counts. Legacy `weight` remains user metadata.

## Interoperability

`toGraphology()` copies adjacency and element metadata in O(V+E); nodes have
`x`, `y`, `data`, and edges have derived `length`, `data`. It is detached and
becomes stale after edits. Nested metadata remains shared unless clone hooks
isolate it. It currently omits graph-level metadata and does not carry spatial
policies or factories. Pass policies to `fromGraphology` and copy graph metadata
explicitly if needed; use spatial JSON for full persistence. Built-in routing
accesses the private graph directly, so it requires no export.
`fromGraphology` rejects directed/multi/looped graphs, invalid coordinates, and
normalization collisions. Its optional `mapNodeAttributes`/`mapEdgeAttributes`
callbacks adapt flat metadata; default import expects nested `data`.

`fromGraphology` and `fromJSON` default to `NodeAttributes`/`EdgeAttributes`;
policy options do not become metadata types. Supply explicit generics for custom
metadata schemas, as with the constructor. Required node fields still require
an endpoint factory. The [save-and-load example](examples/save-and-load.ts)
imports with policy options without explicit default generics.

`addFlattenSegment`, `addFlattenSegments`, `removeFlattenSegment`,
`getFlattenPoints`, and `getFlattenSegments` are explicit adapters. Straight
Multilines expand into segments; arcs, rays and lines are rejected before batch
insertion. Shapes from another loaded copy of core 2.x are accepted; shapes built by
core 1.x are rejected. Snapshots expose `toFlattenPoint`/`toFlattenSegment` conversions.

`fromGeoJSON` imports Point, LineString and MultiLineString features. Properties
become user metadata; extra dimensions throw unless `dropExtraDimensions` is
explicit. `toGeoJSON` exports one feature per edge and isolated Points. It
preserves edge metadata; metadata on connected nodes is preserved in spatial
JSON, not represented in line-only GeoJSON exports.
Supply `onReport` to receive the insertion report, including segments collapsed
by the selected coordinate precision.

## Traversal

`bfs(callback)` and `dfs(callback)` visit the whole graph, including isolated
nodes. `bfsFromNode(node, callback)` and `dfsFromNode(node, callback)` visit only
nodes reached from a tuple or snapshot; a missing start makes no visits. All
four return `void` and delegate to `graphology-traversal` on private adjacency.

Visitors receive `(SpatialNode, depth)`, with metadata on `node.attributes`.
BFS depth counts hops through the explored graph; DFS depth is discovery depth,
not minimum distance. Each traversal root starts at depth zero. Returning `true`
skips expansion of the current node; it does not cancel the traversal or visits
already queued. Whole-graph traversal may later start a new root among nodes
left unseen by pruning. Visitors must be synchronous and cannot mutate the graph
or start nested traversals. Ordinary reads such as `getNode()` are allowed.
Direction-mode options are omitted because SpatialGraph is undirected.

<!-- example: traversal.ts -->

```ts
import { SpatialGraph } from '@flatten-js/spatial-graph';
import type { Point2D } from '@flatten-js/spatial-graph';

const graph = new SpatialGraph();
graph.addEdge([
  [0, 0],
  [1, 0],
]);
graph.addEdge([
  [0, 0],
  [0, 1],
]);
graph.addEdge([
  [1, 0],
  [2, 0],
]);
graph.addNode([99, 99]); // Isolated nodes are included by whole-graph traversals.

const breadth: Array<[Point2D, number]> = [];
graph.bfsFromNode([0, 0], (node, depth) => {
  breadth.push([node.point, depth]);
  return depth >= 1; // Skip expansion here; other queued nodes are still visited.
});
const depthFirst: Point2D[] = [];
graph.dfsFromNode(graph.getNode([0, 0])!, (node) => {
  depthFirst.push(node.point);
});
let breadthCount = 0;
let depthCount = 0;
graph.bfs(() => {
  breadthCount++;
});
graph.dfs(() => {
  depthCount++;
});
```

## Walking edges (2.1)

`getIncidentEdges(node)` returns the edges that meet at a node, in the same
Graphology adjacency order as `getNeighbors(node)`, and `[]` for a missing node.
`edge.otherEnd(node)` returns the endpoint that is not `node`, or `null` when
`node` is neither endpoint. It compares stored positions without consulting a
graph, so snapshots retained across an edit still resolve against each other;
point tuples must match an endpoint's canonical coordinates exactly.
`getEdgesByLeftTurn(node, incoming)` returns incident edges in the same order as
`getNeighborsByLeftTurn`. Refetch after edits: incident order may change.

<!-- example: edge-walk.ts -->

```ts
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
```

`walkEdges(callback, { start, heading })` runs the whole walk and visits each edge
once, depth first. At each node it takes the first unvisited edge in
`getNeighborsByLeftTurn` order measured from the walking direction (smallest
counterclockwise turn first: straight ahead, then left, then right), and
backtracks when none is left. Components follow `getConnectedComponents()` order;
each starts at `start` when it is in that component, otherwise at its first node.
The first turn is measured from `heading` (default `[1, 0]`). Visitors receive
`(SpatialEdge, from, to, depth)`, where `from`/`to` give the walking direction and
`depth` counts edges on the current walk before this one. Returning `true` stops
expansion past `to`; edges reachable only through it stay unvisited. The usual
mutation guard applies.

<!-- example: left-turn-walk.ts -->

```ts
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
```

## API groups

`getConnectedComponents()` calls `graphology-components` directly on private
adjacency. It returns snapshot groups in Graphology's DFS discovery order,
includes isolated nodes, and returns `[]` for an empty graph. Node order within
a component differs from the previous BFS traversal; do not use it as a route.

| Task | Methods |
| --- | --- |
| Membership and geometry | `getNode`, `getNodeByKey`, `getNodeKey`, `getEdge`, `getEdgeBetween`, `hasNode`, `hasEdge`, `getNodeType`, `getNodeDegree`, `getEdgeMidpoint`, `getEdgeLength` |
| Collections | `getNodes`, `getEdges`, `getNodePoints`, `getEdgeSegments`, `getNeighbors`, `getIncidentEdges`, `getNodesByType`, `getJunctions`, `getStubs`, `getConnectedComponents` |
| Metadata | `getNodeAttributes`, `getEdgeAttributes`, `mergeNodeAttributes`, `mergeEdgeAttributes`, node/edge label getters/setters, graph attribute methods |
| Edits | `addNode`, `addEdge`, `addEdges`, `addPolyline`, `removeNode(s)`, `removeEdge(s)`, `removeStubNode`, `clear`, `moveNode(s)`, `mergeNodeInto`, `splitEdge`, `joinNode`, `collapseDegree2Node`, `union`, `shiftEdges`, `rerouteEdges`, `copyEdges` |
| Traversal | `bfs`, `bfsFromNode`, `dfs`, `dfsFromNode`, `walkEdges` |
| Algorithms | `planShift`, `findNearestNode`, `findNearestEdge`, `snapPoint`, `getShortestPath`, `getShortestPathTree`, `route`, `getBridges`, `getTwoWayReach`, `getDeadEnds`, `getPathLength`, `getLongestEdge`, `findPaths`, `findTerminalPaths`, `planarize`, `mergeNearbyNodes`, orthogonality/left-turn queries (`getNeighborsByLeftTurn`, `getEdgesByLeftTurn`) |
| Copies and adapters | `copy`, `emptyCopy`, `nullCopy`, `getSubgraph`, `export`, `import`, `fromJSON`, `fromLegacyJSON`, Graphology/Flatten/GeoJSON methods, `fromPoints` |

Missing node/edge geometry and metadata queries return `null`; neighbor queries
return `[]` and membership predicates return `false`. Single removals return
`false` when absent; batch removals return a count, including `0`, or a
`RemovalReport` (`{ removed, pruned }`) with `pruneIsolated: true`. Missing graph
attributes return `undefined`. Edit methods such as split/join/move return reports,
not elements; `addEdge` returns a discriminated insertion result. Invalid
coordinates, options, off-edge splits and missing move sources throw actionable errors before mutation. `nodeCount`, `edgeCount`, and
`revision` are read-only properties. Revision counts committed operations.
Label setters respect generic metadata types: required string labels cannot be
removed with `null`, and literal label unions retain their allowed values.

## Migration from 2.x to 3.0

The spatial-graph API is unchanged; the core peer moves from 1.x to 2.x.

- Upgrade `@flatten-js/core` to 2.x in the same step. Its
  [migration guide](https://github.com/alexbol99/flatten-js/blob/next/MIGRATION.md)
  lists what changes in your own geometry code.
- The Flatten adapters throw a `TypeError` for shapes built by core 1.x. Shapes from
  another loaded copy of core 2.x are accepted.
- `shiftEdges`, `copyEdges` and `rerouteEdges` work on lines shorter than about 1e-6,
  where they threw "Zero division".
- Errors that core throws in your own geometry code have a `code`; check them with core's
  `isFlattenError(error)`. Errors thrown by spatial-graph itself have no code.

## Migration from 1.x to 2.0

2.0 is a coordinated breaking change. `NxPoint`/`NxEdge` become
`Point2D`/`Segment2D`. Collection queries return snapshots; use
`getNodePoints`/`getEdgeSegments` for tuples. Replace inherited Graphology calls
with spatial operations or a detached adapter. Set `coordinatePrecision: 0`
when migrating integer-grid consumers. Routing options use the exported
`PathAlgorithm` enum rather than string literals. `weight` no longer means geometric length.
Connected-component node order now follows Graphology DFS rather than BFS;
consumers assigning labels from traversal order may number nodes differently.
The detailed migration table is in [the refactoring audit](docs/library-refactoring-audit.md#72-naming-and-migration-table).

## Development and releasing

```sh
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm check:package
pnpm check:examples
pnpm check:consumers
pnpm exec playwright install chromium
pnpm check:browser
```

Releases are tag-driven through GitHub Actions and npm trusted publishing.
Update the package version, commit it, then push a matching `vX.Y.Z` tag when
ready to release. A version with a pre-release part, such as `3.0.0-alpha.0`, is
published under the npm tag `next`; others go to `latest`. The release workflow validates types, tests, build, package
format, examples, ESM/CJS consumers, and the Chromium smoke test. Do not publish
locally.
CI also checks ESM/CJS generic type consumers, Graphology 0.26, and a
Chromium smoke test of the bundled package. Browser testing covers graph edits,
indexed queries, routing, serialization, and Flatten/Graphology conversions;
it is not a cross-browser matrix. Type-consumer fixtures use `skipLibCheck`
because the current upstream interval-tree declarations use extensionless
imports under NodeNext.

## License

MIT. Bundled RBush (MIT) and quickselect (ISC) notices are included in the build.
The package exports no Graphology or geometry-helper internals.
