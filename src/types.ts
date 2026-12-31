import type { SpatialNode } from './SpatialNode.js';
import type { SpatialEdge } from './SpatialEdge.js';

/** Planar Cartesian coordinates; a coordinate value does not imply membership. */
export type Point2D = readonly [x: number, y: number];
export type Vector2D = readonly [x: number, y: number];
export type Segment2D = readonly [start: Point2D, end: Point2D];
/** null preserves coordinates; 0..15 quantizes decimal places. */
export type CoordinatePrecision = number | null;
export type NodeType = 'isolated' | 'stub' | 'intermediate' | 'corner' | 'junction';
export interface NodeAttributes {
  label?: string;
  [name: string]: unknown;
}
export interface EdgeAttributes {
  label?: string;
  [name: string]: unknown;
}
export type NodeInput<N extends object = NodeAttributes> = Point2D | SpatialNode<N>;
/** Indexed nearest-node query; exclusions resolve by canonical coordinates, not metadata identity. */
export interface NearestNodeOptions<N extends object = NodeAttributes> {
  /** Coordinates or retained snapshots to exclude; absent nodes are ignored. */
  excludeNodes?: readonly NodeInput<N>[];
  /** Use the exact reference scan instead of the spatial index. */
  scan?: boolean;
}
/** Synchronous traversal visitor; true skips expansion of this node, not the whole traversal. */
export type TraversalCallback<N extends object = NodeAttributes> = (
  node: SpatialNode<N>,
  depth: number,
) => boolean | void;
/**
 * Synchronous edge-walk visitor. `from` and `to` give the walking direction; `depth` counts edges
 * on the current walk before this one. True stops expansion past `to`, not the whole walk.
 */
export type WalkEdgesCallback<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> = (
  edge: SpatialEdge<N, E>,
  from: SpatialNode<N>,
  to: SpatialNode<N>,
  depth: number,
) => boolean | void;
/** Where a left-turn edge walk starts and which direction its first turn is measured from. */
export interface WalkEdgesOptions<N extends object = NodeAttributes> {
  /** Start of the walk in its component; missing starts and other components use their first node. */
  start?: NodeInput<N>;
  /** Nonzero incoming direction for the first turn; defaults to [1, 0]. */
  heading?: Vector2D;
}
export type EdgeInput<N extends object = NodeAttributes, E extends object = EdgeAttributes> =
  | Segment2D
  | SpatialEdge<N, E>;
/** Required attribute fields require an explicit argument. */
export type AttributeArgs<T extends object> = {} extends T ? [attributes?: T] : [attributes: T];
/** Respect a declared label's string type; null removal requires an optional field. */
export type LabelInput<T extends object> = 'label' extends keyof T
  ?
      | (string extends T[Extract<'label', keyof T>]
          ? string
          : Extract<T[Extract<'label', keyof T>], string>)
      | (undefined extends T[Extract<'label', keyof T>] ? null : never)
  : string | null;
export interface SpatialGraphConfig<N extends object, E extends object> {
  coordinatePrecision?: CoordinatePrecision;
  positionTolerance?: number;
  straightAngleToleranceDeg?: number;
  createNodeAttributes?: () => N;
  cloneNodeAttributes?: (attributes: N) => N;
  cloneEdgeAttributes?: (attributes: E) => E;
}
/** Required node fields need a factory for implicit edge endpoints and split nodes. */
export type SpatialGraphOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> = SpatialGraphConfig<N, E> & ({} extends N ? {} : { createNodeAttributes: () => N });
export type ConstructorArgs<N extends object, E extends object> = {} extends N
  ? [options?: SpatialGraphOptions<N, E>]
  : [options: SpatialGraphOptions<N, E>];
export type GraphologyImportOptions<N extends object, E extends object> = SpatialGraphOptions<
  N,
  E
> & {
  mapNodeAttributes?: (attributes: Record<string, unknown>) => N;
  mapEdgeAttributes?: (attributes: Record<string, unknown>) => E;
};
export type GraphologyImportArgs<N extends object, E extends object> = {} extends N
  ? [options?: GraphologyImportOptions<N, E>]
  : [options: GraphologyImportOptions<N, E>];
export type EdgeInsertResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> =
  | {
      readonly status: 'added' | 'existing';
      readonly edge: SpatialEdge<N, E>;
      readonly endpoints: Segment2D;
    }
  | { readonly status: 'collapsed'; readonly edge: null; readonly endpoints: Segment2D };
export interface EdgeRecord<E extends object = EdgeAttributes> {
  endpoints: Segment2D;
  attributes: E;
}
export interface BatchInsertResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  results: EdgeInsertResult<N, E>[];
  added: number;
  existing: number;
  collapsed: number;
}
export interface ConflictOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** The first dictionary is the deterministic winner under the default policy. */
  mergeNodeAttributes?: (winner: Readonly<N>, incoming: Readonly<N>) => N;
  mergeEdgeAttributes?: (winner: Readonly<E>, incoming: Readonly<E>) => E;
}
export interface MutationReport {
  changed: boolean;
  moved: Array<{ from: string; to: string }>;
  mergedNodes: number;
  collapsedEdges: number;
  mergedEdges: number;
}
/** moveNode options: the move conflict policy plus optional snapping. */
export interface MoveNodeOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> extends ConflictOptions<N, E> {
  /**
   * Snap the target onto a nearby node or edge interior within this finite nonnegative distance,
   * using the snapPoint rules and ignoring the moving node and its own edges.
   */
  snapTolerance?: number;
}
/** Result of moveNode: the move report plus where the node ended up. */
export interface MoveNodeResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> extends MutationReport {
  /** What the target snapped to; null for a plain move or without snapTolerance. */
  snapped: 'node' | 'edge' | null;
  /** The moved node's current snapshot. */
  node: SpatialNode<N>;
  /** For an edge snap, the edge that was split, as it was before the call; otherwise null. */
  splitEdge: SpatialEdge<N, E> | null;
}
/** snapPoint options. */
export interface SnapPointOptions<N extends object = NodeAttributes> {
  /** Finite nonnegative snap radius; values below positionTolerance use positionTolerance. */
  tolerance: number;
  /** Ignore these nodes and edges incident to them; absent entries are ignored. */
  excludeNodes?: readonly NodeInput<N>[];
}
/** Where a point snaps: an existing node, or a point on an edge interior. */
export type SnapResult<N extends object = NodeAttributes, E extends object = EdgeAttributes> =
  | {
      readonly kind: 'node';
      readonly node: SpatialNode<N>;
      /** Distance from the query point to the node. */
      readonly distance: number;
    }
  | {
      readonly kind: 'edge';
      readonly edge: SpatialEdge<N, E>;
      /** Canonical point where a split would place the node. */
      readonly point: Point2D;
      /** Parameter of `point` along `edge.endpoints`, between 0 and 1. */
      readonly t: number;
      /** Distance from the query point to `point`. */
      readonly distance: number;
    };
/** Options for removeNode(s)/removeEdge(s). */
export interface RemoveOptions {
  /**
   * Also remove nodes that this call left with degree 0. Nodes that were already
   * isolated before the call, such as ones created with addNode, are kept.
   */
  pruneIsolated?: boolean;
}
/** Result of removeNodes/removeEdges with `pruneIsolated: true`. */
export interface RemovalReport {
  /** Requested nodes or edges that existed and were removed. */
  removed: number;
  /** Nodes removed because this call left them isolated. */
  pruned: number;
}
export interface SplitOptions<N extends object = NodeAttributes, E extends object = EdgeAttributes>
  extends ConflictOptions<N, E> {
  splitAttributes?: (edge: SpatialEdge<N, E>, endpoints: Segment2D, index: 0 | 1) => E;
}
export interface SplitResult<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  changed: boolean;
  reason?: 'missing' | 'endpoint';
  node: SpatialNode<N> | null;
  removed: SpatialEdge<N, E> | null;
  edges: SpatialEdge<N, E>[];
}
export interface JoinOptions<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  joinAttributes?: (first: SpatialEdge<N, E>, second: SpatialEdge<N, E>) => E;
}
export interface JoinResult<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  changed: boolean;
  reason?: 'missing' | 'degree' | 'bend' | 'connected';
  edge: SpatialEdge<N, E> | null;
}
/**
 * Indexed nearest-edge query. Every criterion applies equally to the index and the reference scan;
 * an edge must pass all of them. Node and edge exclusions resolve by canonical coordinates.
 */
export interface NearestEdgeOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** Use the exact reference scan instead of the spatial index. */
  scan?: boolean;
  /** Inclusive nonnegative search radius; null when no eligible edge is this close. */
  maxDistance?: number;
  /** Skip edges incident to these coordinates or snapshots; absent nodes are ignored. */
  excludeNodes?: readonly NodeInput<N>[];
  /** Skip these segments or snapshots in either orientation; absent edges are ignored. */
  excludeEdges?: readonly EdgeInput<N, E>[];
  /**
   * Keep only edges for which this returns true. It runs synchronously under the callback mutation
   * guard and only for candidates that pass the other criteria and would become the nearest so far.
   */
  filter?: (edge: SpatialEdge<N, E>) => boolean;
  /**
   * Nonnegative distance from the projected point to either endpoint at or under which a
   * candidate is rejected, so endpoint hits defer to nodes. 0 rejects exact endpoint projections
   * only; zero-length edges are always rejected when set.
   */
  endpointTolerance?: number;
}
export interface NearestEdgeResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  readonly edge: SpatialEdge<N, E>;
  readonly point: Point2D;
  readonly distance: number;
  readonly t: number;
  readonly clamped: boolean;
}
export interface SpatialPath<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  readonly nodes: readonly SpatialNode<N>[];
  readonly edges: readonly SpatialEdge<N, E>[];
  readonly length: number;
  readonly cost: number;
  readonly closed: boolean;
}

/** Shortest-path algorithms provided by graphology-shortest-path. */
export enum PathAlgorithm {
  Dijkstra = 'dijkstra',
  AStar = 'astar',
}

export interface PathOptions<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** Dijkstra by default; use the exported PathAlgorithm members. */
  algorithm?: PathAlgorithm;
  /** null closes the edge; zero is a valid cost. */
  cost?: (edge: SpatialEdge<N, E>) => number | null;
  /** Finite, nonnegative, admissible, zero at the goal. Nodes may reopen. */
  heuristic?: (node: SpatialNode<N>, goal: SpatialNode<N>) => number;
}
/** A source of getShortestPathTree with a starting cost. */
export interface PathSource<N extends object = NodeAttributes> {
  node: NodeInput<N>;
  /** Finite nonnegative cost added to every path to this source; null or Infinity leaves it out. Default 0. */
  cost?: number | null;
}
/** getShortestPathTree options. */
export type ShortestPathTreeOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> = Pick<PathOptions<N, E>, 'cost'>;
/** How one node reaches its cheapest source. */
export interface ShortestPathTreeEntry<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  readonly node: SpatialNode<N>;
  /** Cost of the path plus the starting cost of `source`. */
  readonly cost: number;
  /** Next node on the way to the source; null when this node is its own source. */
  readonly next: SpatialNode<N> | null;
  /** The edge from this node to `next`; null when this node is its own source. */
  readonly edge: SpatialEdge<N, E> | null;
  /** The source this node leads to. */
  readonly source: SpatialNode<N>;
}
/** Result of getShortestPathTree: the graph as it was at the call. */
export interface ShortestPathTree<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** Every node that reaches a source, cheapest first. */
  readonly entries: readonly ShortestPathTreeEntry<N, E>[];
  /** Entry of a node; null when it is absent or reaches no source. @throws For invalid coordinates. */
  get(node: NodeInput<N>): ShortestPathTreeEntry<N, E> | null;
  /**
   * Path from a node to its source; null when the node is absent or reaches no source. Its `cost`
   * is the sum of its edge costs, without the starting cost of the source.
   * @throws For invalid coordinates.
   */
  pathFrom(node: NodeInput<N>): SpatialPath<N, E> | null;
}
/** Options for queries about which edges hold the graph together. */
export interface ConnectivityOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** True closes the edge: it is neither crossed nor returned. Runs under the callback guard. */
  closed?: (edge: SpatialEdge<N, E>) => boolean;
}
/** A target of getTwoWayReach or getDeadEnds that counts as more than one way. */
export interface TwoWayTarget<N extends object = NodeAttributes> {
  node: NodeInput<N>;
  /** Separate ways this target offers, a nonnegative integer; 0 leaves it out. Default 1. */
  ways?: number;
}
/** Result of getTwoWayReach: the graph as it was at the call. */
export interface TwoWayReach<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** Nodes with two ways to the targets that share no edge, in graph order. */
  readonly nodes: readonly SpatialNode<N>[];
  /** Open edges between such nodes, in graph order. */
  readonly edges: readonly SpatialEdge<N, E>[];
  /** Whether `nodes` holds this node; constant time. @throws For invalid coordinates. */
  hasNode(node: NodeInput<N>): boolean;
  /** Whether `edges` holds this edge, in either orientation; constant time. @throws For invalid coordinates. */
  hasEdge(edge: EdgeInput<N, E>): boolean;
}
/** A farthest point of a dead end, with the walk back to its opening. */
export interface DeadEndTip<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** 'end' for a closed end; 'loop' for the deepest point of a loop with one way in. */
  readonly kind: 'end' | 'loop';
  /** Exact position. A loop tip inside an edge is not a node of the graph. */
  readonly point: Point2D;
  /** The node at `point`; null inside an edge. */
  readonly node: SpatialNode<N> | null;
  /** The edge the tip lies on, and the first one of the walk back. */
  readonly edge: SpatialEdge<N, E>;
  /** Length of the walk back. */
  readonly distance: number;
  /** The walk back, from `point` to the opening. */
  readonly points: readonly Point2D[];
  /** Edges of the walk back; a tip inside an edge walks only part of the first. */
  readonly edges: readonly SpatialEdge<N, E>[];
}
/** Result of getDeadEnds: one connected group of edges with a single way out. */
export interface DeadEnd<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** Where the dead end opens: its one two-way node, or the only target when none is two-way. */
  readonly opening: SpatialNode<N>;
  /** Whether a second way opens at `opening`; false when it is a lone one-way target. */
  readonly secondWay: boolean;
  /** The dead end's edges. */
  readonly edges: readonly SpatialEdge<N, E>[];
  /** Tips, deepest first; never empty. */
  readonly tips: readonly DeadEndTip<N, E>[];
}
export interface RouteResult<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  readonly from: NearestEdgeResult<N, E>;
  readonly to: NearestEdgeResult<N, E>;
  readonly points: readonly Point2D[];
  readonly length: number;
  readonly cost: number;
}
export interface SpatialGraphJSON<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  schema: 'spatial-graph';
  version: 2;
  options: {
    coordinatePrecision: CoordinatePrecision;
    positionTolerance: number;
    straightAngleToleranceDeg: number;
  };
  attributes: Record<string, unknown>;
  nodes: Array<{ key: string; point: Point2D; attributes: N }>;
  edges: Array<{ key: string; source: string; target: string; attributes: E }>;
}
export type IntersectionResult =
  | { type: 'none' }
  | { type: 'point'; point: Point2D }
  | { type: 'overlap'; endpoints: Segment2D };
export interface PlanarizeResult {
  changed: boolean;
  intersections: number;
  overlaps: number;
  unresolved: Point2D[];
}
export interface NearbyMergeResult extends MutationReport {
  clusters: string[][];
  maxDisplacement: number;
}
export interface GeoJSONFeature {
  type: 'Feature';
  properties: Record<string, unknown> | null;
  geometry: { type: 'Point' | 'LineString' | 'MultiLineString'; coordinates: unknown };
}
export interface GeoJSONCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}
/** Stroke insertion options; required edge fields require attributes. */
export type PolylineOptions<E extends object = EdgeAttributes> = {
  /** Snap and contact radius; values below the graph positionTolerance use that instead. */
  tolerance: number;
  /** Add a closing run from the last vertex back to the first. */
  closed?: boolean;
} & ({} extends E ? { attributes?: E } : { attributes: E });
export interface PolylineSplit<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** The pre-existing edge as it was before the call. */
  readonly removed: SpatialEdge<N, E>;
  /** Its current pieces, ordered from the removed edge's first endpoint. */
  readonly edges: readonly SpatialEdge<N, E>[];
}
export interface PolylineInsertResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** Edges this call added, in stroke order; runs along existing edges reuse them. */
  readonly edges: SpatialEdge<N, E>[];
  /** Pre-existing edges this call split. */
  readonly splits: PolylineSplit<N, E>[];
  /** Distinct nodes where the stroke meets the pre-existing network. */
  readonly joins: number;
  /** Runs skipped because both ends snapped to the same node. */
  readonly collapsed: number;
}
/** One chain of a shift plan; a list of edges given in any order that form one simple path. */
export type ShiftChainInput<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> = readonly EdgeInput<N, E>[];
/**
 * How shifted chains treat the lines joined to them. KEEP_ANGLE (default): nodes slide along
 * those lines, which keep their direction and change length. KEEP_LENGTH: nodes move straight
 * across, so the chains keep their length and the joined lines turn.
 */
export const ShiftMode = {
  KEEP_ANGLE: 'keep-angle',
  KEEP_LENGTH: 'keep-length',
} as const;
export type ShiftMode = (typeof ShiftMode)[keyof typeof ShiftMode];
/** Options that decide how each node of a shifted chain moves. */
export interface ShiftOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /**
   * ShiftMode.KEEP_ANGLE (default) slides nodes along their outside lines; ShiftMode.KEEP_LENGTH
   * moves every node straight across. Corners shared by two chains go where both moved lines
   * cross in either mode.
   */
  mode?: ShiftMode;
  /**
   * KEEP_ANGLE only. Smallest |cos| of the angle between a node's outside line and its chain's
   * normal for the node to slide along that line; a line running closer to the chain makes it move straight
   * across instead. In [0, 1]; default 0.25.
   */
  minAcross?: number;
  /**
   * Largest |sin| of the angle between two directions that still count as one straight line: a
   * node's outside edges, or the normals of two chains that share a node. In [0, 1]; default 0.02.
   */
  parallelTolerance?: number;
  /**
   * KEEP_ANGLE only. Whether a node may slide along this outside edge (e.g. not along a curve
   * the caller refits). When it returns false for any outside edge of a node, that node moves
   * straight across. Runs synchronously under the callback guard.
   */
  slideAlong?: (edge: SpatialEdge<N, E>) => boolean;
}
/** How a planned node moves: along its outside line, straight across, or to where two moved chains cross. */
export type ShiftMotion = 'slide' | 'across' | 'corner';
/** A chain of a shift plan, ordered so that its first given edge runs source to target. */
export interface ShiftChain<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** The chain's edges in path order. */
  readonly edges: readonly SpatialEdge<N, E>[];
  /** The chain's nodes in path order, one more than its edges. */
  readonly nodes: readonly SpatialNode<N>[];
  /**
   * Unit normal, to the left of the line from the first node to the last; a positive offset moves
   * the chain this way. The chain is treated as the straight line through its end nodes.
   */
  readonly normal: Vector2D;
}
/** How one node of a shift plan moves. */
export interface ShiftPlanNode<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** The node as it was when planned. */
  readonly node: SpatialNode<N>;
  /** Indices into the plan's chains of every chain holding this node, in input order. */
  readonly chains: readonly number[];
  readonly motion: ShiftMotion;
  /**
   * Displacement per unit offset of the node's first chain; its component along that chain's
   * normal is 1. null for a corner, which depends on two offsets.
   */
  readonly direction: Vector2D | null;
  /** For 'corner', the two chains whose moved lines cross at the node's new position. */
  readonly corner: readonly [number, number] | null;
  /** For 'slide', the outside edges the node slides along, all on one straight line; else []. */
  readonly along: readonly SpatialEdge<N, E>[];
}
/**
 * A nonmutating plan to move straight chains square to themselves, worked out once from the
 * coordinates at planning time. Apply it to that graph state, or to a copy of it.
 */
export interface ShiftPlan<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** The graph revision the plan was made at. */
  readonly revision: number;
  /** The mode the plan was made with. */
  readonly mode: ShiftMode;
  readonly chains: readonly ShiftChain<N, E>[];
  /** Every node of every chain once, in chain order. */
  readonly nodes: readonly ShiftPlanNode<N, E>[];
  /** One offset per chain: the part of `vector` along that chain's normal. */
  offsetsFor(vector: Vector2D): number[];
  /**
   * `[from, to]` moves for moveNodes: one offset for every chain, or one per chain. Targets are
   * exact; moveNodes quantizes them. Nodes that do not move are left out.
   * @throws For non-finite offsets or a wrong number of them.
   */
  movesAt(offsets: number | readonly number[]): Array<readonly [Point2D, Point2D]>;
}
/** shiftEdges options: how nodes move, and the move conflict policy. */
export interface ShiftEdgesOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> extends ShiftOptions<N, E>,
    ConflictOptions<N, E> {}
/** rerouteEdges options: how ends leave their nodes, and the move conflict policy. */
export interface RerouteEdgesOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> extends Omit<ShiftOptions<N, E>, 'mode'>,
    ConflictOptions<N, E> {
  /**
   * An end that comes within this distance of the far node of the line it slides along goes all
   * the way onto that node, so no sliver of the line is left. Default 0.
   */
  tolerance?: number;
  /**
   * Metadata of each edge added to connect an end again; `endpoints` is the new edge, from the
   * joint to the end. `edge` is the outside edge the connector carries on, or null when it runs
   * square to the chain; `lines` are all outside edges at the joint. Both are as before the call.
   * Defaults to a copy of the attributes of `edge`, or else of the first of `lines`.
   */
  connectAttributes?: (
    edge: SpatialEdge<N, E> | null,
    endpoints: Segment2D,
    lines: readonly SpatialEdge<N, E>[],
  ) => E;
}
/** Where one edge's end went when rerouteEdges took it off its node. */
export interface ReroutedEnd<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  /** The edge as it was before the call: a chain edge, or an outside edge used up by the end. */
  readonly edge: SpatialEdge<N, E>;
  readonly from: Point2D;
  /** Current position; for a used-up edge, its far node, where it collapsed. */
  readonly to: Point2D;
}
/** Result of rerouteEdges. */
export interface RerouteEdgesResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  readonly changed: boolean;
  /** Nodes that moved with every edge on them, from and to canonical positions. */
  readonly moved: ReadonlyArray<readonly [Point2D, Point2D]>;
  /** Edge ends that left their node; other edges there stayed or were used up. */
  readonly ends: readonly ReroutedEnd<N, E>[];
  /** Edges added to connect the ends again; connections along existing edges reuse them. */
  readonly connectors: SpatialEdge<N, E>[];
  /** Pre-existing edges the connections split, as in addPolyline. */
  readonly splits: PolylineSplit<N, E>[];
  /**
   * Nodes an end left with nothing but one straight line running through them. joinNode removes
   * them where the metadata of the two edges allows it.
   */
  readonly passed: SpatialNode<N>[];
}
/** copyEdges options. */
export interface CopyEdgesOptions<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> extends ShiftOptions<N, E> {
  /** Snap and contact radius for the copy, as in addPolyline. */
  tolerance: number;
  /**
   * Metadata of each new copy edge: `edge` is the chain edge it copies, as planned, and
   * `endpoints` the new edge, source then target. Defaults to a copy of `edge.attributes`.
   * Called once per edge added, so a copy run split by a crossing gets one call per piece.
   */
  copyAttributes?: (edge: SpatialEdge<N, E>, endpoints: Segment2D) => E;
  /**
   * Metadata of an edge that carries an outside line straight on to a copy end: `edge` is that
   * outside line, as planned. Defaults to a copy of `edge.attributes`.
   */
  extendAttributes?: (edge: SpatialEdge<N, E>, endpoints: Segment2D) => E;
}
/** Result of copyEdges. */
export interface CopyEdgesResult<
  N extends object = NodeAttributes,
  E extends object = EdgeAttributes,
> {
  /** Copy edges this call added, in chain order; runs along existing edges reuse them. */
  readonly edges: SpatialEdge<N, E>[];
  /** Edges added to carry outside lines straight on to the copy's chain ends. */
  readonly extensions: SpatialEdge<N, E>[];
  /** Pre-existing edges this call split, as in addPolyline. */
  readonly splits: PolylineSplit<N, E>[];
  /** Distinct nodes where the copy meets the pre-existing network. */
  readonly joins: number;
  /** Copy runs skipped because both ends landed on the same node. */
  readonly collapsed: number;
}
