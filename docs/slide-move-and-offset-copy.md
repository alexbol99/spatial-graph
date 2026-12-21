# Slide-move, offset copy and edge direction (2.2)

Repository-only design note for the 2.2 additions. Consumer guidance lives in
[README.md](../README.md) and [llms.txt](../llms.txt); runnable contracts in
[shift-edges.ts](../examples/shift-edges.ts), [copy-edges.ts](../examples/copy-edges.ts)
and [edge-direction.ts](../examples/edge-direction.ts).

## Motivation

An interactive network editor (the first consumer is a floor-plan corridor graph)
implemented three generic operations in application code with hand-written
vector maths: moving a straight run of edges square to itself so the lines joined
to it only stretch, drawing a copy of a run beside it by dragging, and joining
edges whose direction-dependent metadata ("left"/"right" of source to target) silently
flipped. They depend only on graph topology and planar geometry, so they belong
here, with geometry on `@flatten-js/core`.

## Slide-move

`planShift` splits the operation into a plan and its application. The plan is
worked out once from the coordinates at planning time: per node, a direction
per unit offset (or, for a corner, the two chains whose moved lines meet there).
A drag only scales it, so every frame is a pure function of the start state and
the offset; frames are applied to a fresh copy of the start state. Applying goes
through `moveNodes`, so merges, collapses and the conflict policy are the ones
already documented and tested.

`mode` chooses between keeping angles and keeping length. `ShiftMode.KEEP_ANGLE`
(the default) applies the rules below. `ShiftMode.KEEP_LENGTH` is the plain
straight move: every node moves along its chain normal, so chains keep their
length and the joined lines turn; corners still go to the crossing of the moved
chain lines, which is what a straight move gives. `ShiftMode` is an `as const`
object plus a string union type of its values, exported from the package root.

Rules under KEEP_ANGLE, in the order they are checked for each node:

1. In two chains whose normals are not parallel (|sin| above `parallelTolerance`):
   `corner`, the crossing of the two moved chain lines (Flatten `Line.intersect`).
   With both offsets zero the node stays put, so float noise cannot move it.
2. Outside edges are the node's edges that belong to no chain of the plan. None,
   any rejected by `slideAlong`, edges not on one line, or a line within
   `minAcross` of the chain: `across`, along the chain normal.
3. Otherwise `slide`, along the first outside edge, scaled so the normal
   component is 1. Opposite outside edges through the node count as one line.

Nodes shared by parallel chains move once, with the first chain listed. Chains
are simple paths given in any order; the first given edge's source-to-target
direction fixes the path order and the normal's sign, so callers control it.
`offsetsFor(vector)` covers the common drag case without caller vector maths.

Defaults `minAcross = 0.25` and `parallelTolerance = 0.02` come from the
consumer's tuned values. They are public behavior.

## Offset copy

A copy lands where slide-move would put each node; straight-across copying left
slanted joins open. The copy reuses the `addPolyline` noding core (now a private
multi-stroke routine), so copy runs, extensions and the splits they cause commit
in one plan and one revision. At chain ends that slide outward past the end of
their outside line, a new edge continues that line to the copy end; inward
landings split the line through ordinary vertex snapping. Interior nodes are not
extended. Metadata comes from callbacks called once per added edge, so pieces
of a run split by a crossing can get distinct identities. Edges split by the copy
keep their attributes on both pieces, as `addPolyline` already does; a split
callback for those is a possible follow-up.

Copy edges keep the direction of the edges they copy; extensions continue their
line's direction.

`addPolyline` vertex snapping now keeps a vertex that already lies on an edge
within `positionTolerance` instead of replacing it by its float projection,
which could otherwise produce keys such as `300.00000000000006,0` at exact
precision.

## Edge direction

Edges are undirected for topology, but each keeps a stored source-to-target
order. Before 2.2, `joinNode` built the joined edge in neighbor order, so it
could run against the edge whose metadata won, and a snapping `moveNode`
stored the second half of a split edge reversed. Now:

- joined edges keep the direction of the winning (first) edge, or of an existing
  neighbor edge, and `joinAttributes` receives the joined edge's endpoints;
- every edge merge keeps the winner's direction, and `mergeEdgeAttributes`
  receives `{ endpoints, reversed }`;
- split halves keep the original direction everywhere.

The callback additions are backward compatible. The orientation change of
joined edges is observable for callers who relied on the old, undocumented
neighbor order.
