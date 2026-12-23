# Slide-move and offset copy (2.2)

Repository-only design note for the 2.2 additions. Consumer guidance lives in
[README.md](../README.md) and [llms.txt](../llms.txt); runnable contracts in
[shift-edges.ts](../examples/shift-edges.ts) and
[copy-edges.ts](../examples/copy-edges.ts).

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

`addPolyline` vertex snapping now keeps a vertex that already lies on an edge
within `positionTolerance` instead of replacing it by its float projection,
which could otherwise produce keys such as `300.00000000000006,0` at exact
precision.

## Edge direction: deliberately not part of 2.2

The consumer also stores side-dependent metadata ("left"/"right" of source to
target), and joins can store the joined edge in the other order. A fix that made
edits keep and report a source-to-target direction was drafted (issue #40) and
withdrawn: it would make direction an implicit contract of an undirected graph.
The stored endpoint order stays an implementation detail, as in 2.1. Callers
that need side-dependent data keep their own reference direction in edge
metadata, which survives splits, joins and merges because pieces of a straight
line share it. First-class oriented edges would be a separate feature with its
own design (joins of disagreeing pieces, opposite-edge conflicts, reversal,
one-way routing, serialization); see the directed-edges step in #5.

## Reroute (2.3)

`shiftEdges` is a list of node moves, so every edge at a moved node goes along. When
one segment of a longer line moves, the line past it must not. `rerouteEdges` (#42)
applies the same plan per edge end instead. It is a method and not a `ShiftMode`
because a plan's `movesAt` can only describe nodes that move whole.

The rules for one chain end are pure (`src/algorithms/reroute.ts`): slide while there
is one straight outside line, step off when there is not, and go on from the far node
when the slide passes it. The last rule keeps a repeated edit reversible: dragging a
segment off a junction and back uses the connector up and merges into the junction.

The edit runs on a copy of the graph with the existing moves and polyline noding, and
the copy's storage replaces the original at the end. That gives one revision and no
partial state when a callback throws, at the cost of O(graph) per call. A local plan
is possible later without changing the API.

Nodes left with one straight line through them are reported (`passed`), not joined:
whether two edges may become one depends on their metadata.
