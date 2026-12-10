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
