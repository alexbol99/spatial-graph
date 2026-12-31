import type { AbstractGraph } from 'graphology-types';
import { connectedComponents } from 'graphology-components';
import {
  bfs as graphologyBfs,
  bfsFromNode as graphologyBfsFromNode,
  dfs as graphologyDfs,
  dfsFromNode as graphologyDfsFromNode,
} from 'graphology-traversal';
import { Point, Segment } from '@flatten-js/core';
import { canonicalPoint, pointKey, validatePrecision, parseKey } from './internal/coordinates.js';
import { createStorage, edgeSnapshot, nodeSnapshot } from './internal/storage.js';
import type { StoredEdge, StoredNode } from './internal/storage.js';
import { emptyPlan, mergeData, planMoves } from './internal/mutations.js';
import type { MutationPlan, PlannedEdge } from './internal/mutations.js';
import { SpatialIndex, bounds } from './internal/spatialIndex.js';
import { toGraphology as detachedGraphology } from './adapters/graphology.js';
import { SpatialNode } from './SpatialNode.js';
import { SpatialEdge } from './SpatialEdge.js';
import {
  angleDegrees,
  compareKeys,
  copyData,
  distance,
  freezePoint,
  interpolate,
  pairKey,
  pointOf,
  validateAngle,
  validateSegment,
  validateTolerance,
  vector,
} from './utils/geometry.js';
import { projectPoint } from './utils/projection.js';
import { intersectSegments } from './utils/intersection.js';
import { decompose, leftTurnNeighbors, walkLeftTurn } from './algorithms/traversal.js';
import { shortestPath, shortestPathTree } from './algorithms/routing.js';
import { findBridges, twoWayNodes } from './algorithms/connectivity.js';
import { deadEndTips, edgeGroups } from './algorithms/deadEnds.js';
import type { KeyTip } from './algorithms/deadEnds.js';
import type { TreeStep } from './algorithms/routing.js';
import {
  DEFAULT_MIN_ACROSS,
  DEFAULT_PARALLEL_TOLERANCE,
  along,
  chainNormal,
  crossingAt,
  moveAlong,
  offsetAlong,
  onOneLine,
  slideDirection,
} from './algorithms/shift.js';
import { stepOff } from './algorithms/reroute.js';
import type { OutsideLine, StepOff } from './algorithms/reroute.js';
import type { ShiftLimits } from './algorithms/shift.js';
import { PathAlgorithm, ShiftMode } from './types.js';
import { nearestKey } from './algorithms/nearest.js';
import { classifyNode } from './algorithms/classification.js';
import { decodeGraphJSON, decodeLegacyJSON } from './adapters/serialization.js';
import { decodeGraphology } from './adapters/graphology.js';
import { decodeGeoJSON, encodeGeoJSON } from './adapters/geojson.js';
import { flattenSegments } from './adapters/flatten.js';
import type {
  AttributeArgs,
  BatchInsertResult,
  ConflictOptions,
  ConnectivityOptions,
  ConstructorArgs,
  CopyEdgesOptions,
  CopyEdgesResult,
  DeadEnd,
  DeadEndTip,
  EdgeAttributes,
  EdgeInput,
  EdgeInsertResult,
  EdgeRecord,
  GeoJSONCollection,
  GraphologyImportArgs,
  JoinOptions,
  JoinResult,
  LabelInput,
  MoveNodeOptions,
  MoveNodeResult,
  MutationReport,
  NearestEdgeOptions,
  NearestEdgeResult,
  NearestNodeOptions,
  NearbyMergeResult,
  NodeAttributes,
  NodeInput,
  NodeType,
  PathOptions,
  PathSource,
  PlanarizeResult,
  Point2D,
  PolylineInsertResult,
  PolylineOptions,
  PolylineSplit,
  RemovalReport,
  RemoveOptions,
  RerouteEdgesOptions,
  RerouteEdgesResult,
  ReroutedEnd,
  RouteResult,
  Segment2D,
  SnapPointOptions,
  ShiftChain,
  ShiftChainInput,
  ShiftEdgesOptions,
  ShiftOptions,
  ShiftPlan,
  ShiftPlanNode,
  ShortestPathTree,
  ShortestPathTreeEntry,
  ShortestPathTreeOptions,
  SnapResult,
  SpatialGraphConfig,
  SpatialGraphJSON,
  SpatialPath,
  SplitOptions,
  SplitResult,
  Vector2D,
  TraversalCallback,
  TwoWayReach,
  TwoWayTarget,
  WalkEdgesCallback,
  WalkEdgesOptions,
} from './types.js';

/** Optional nonnegative number; NaN, negatives and non-numbers throw. */
function nonnegativeOption<T extends number | null>(
  value: unknown,
  name: string,
  fallback: T,
): number | T {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative number.`);
  }
  return value;
}

/** One stroke of a noded insertion; run i joins points i and i + 1. */
interface PolylineStroke<E extends object> {
  points: readonly Point2D[];
  closed: boolean;
  /** Metadata for one new piece of run `run`, given as stored, source then target. */
  attributes: (endpoints: Segment2D, run: number) => E;
  /** Whether run `run`'s pieces are stored end to start. */
  reversed?: (run: number) => boolean;
}

/** Optional number in [0, 1]. */
function unitOption(value: unknown, name: string, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !(value >= 0 && value <= 1)) {
    throw new RangeError(`${name} must be a number from 0 to 1.`);
  }
  return value;
}

/** Records from a list that mixes them with bare nodes; those become `{ node }`. */
function nodeRecords<N extends object, T extends { node: NodeInput<N> }>(
  list: readonly (NodeInput<N> | T)[],
  name: string,
): Array<Pick<T, 'node'> & Partial<T>> {
  if (!Array.isArray(list)) {
    throw new TypeError(`${name} must be an array of nodes or { node, ... } records.`);
  }
  return list.map((item) =>
    Array.isArray(item) || item instanceof SpatialNode ? { node: item } : item,
  );
}

/** Chains to plan from, or a plan made by planShift. */
type ShiftSource<N extends object, E extends object> =
  | readonly ShiftChainInput<N, E>[]
  | ShiftPlan<N, E>;

/** The plan node with this key. */
function planNode<N extends object, E extends object>(
  plan: ShiftPlan<N, E>,
  key: string,
): SpatialNode<N> {
  return plan.nodes.find(({ node }) => node.key === key)!.node;
}

/** Plans made by planShift, recognized when applied, with the limits they were made with. */
const shiftPlans = new WeakMap<object, ShiftLimits>();

const VIRTUAL_SOURCE_KEY = '@from';
const VIRTUAL_TARGET_KEY = '@to';

/** A 2D, undirected, simple graph. Coordinates identify nodes; results are immutable snapshots. */
export class SpatialGraph<N extends object = NodeAttributes, E extends object = EdgeAttributes> {
  #graph: AbstractGraph<StoredNode<N>, StoredEdge<E>>;
  #nodeIndex = new SpatialIndex();
  #edgeIndex = new SpatialIndex();
  #busy = false;
  private edgeSequence = 0;
  private currentRevision = 0;
  private nodeCopies?: WeakMap<N, N>;
  private edgeCopies?: WeakMap<E, E>;
  private config: SpatialGraphConfig<N, E>;
  readonly coordinatePrecision: number | null;
  readonly positionTolerance: number;
  readonly straightAngleToleranceDeg: number;

  /**
   * Create an empty graph.
   * @throws For invalid options, precision, tolerances or callback types.
   */
  constructor(...args: ConstructorArgs<NoInfer<N>, NoInfer<E>>) {
    this.config = args[0] === undefined ? {} : copyData(args[0]);
    for (const name of [
      'createNodeAttributes',
      'cloneNodeAttributes',
      'cloneEdgeAttributes',
    ] as const) {
      if (this.config[name] !== undefined && typeof this.config[name] !== 'function') {
        throw new TypeError(
          `${name} must be a function; pass a metadata factory or clone callback.`,
        );
      }
    }
    this.coordinatePrecision = this.config.coordinatePrecision ?? null;
    this.positionTolerance = this.config.positionTolerance ?? 1e-9;
    this.straightAngleToleranceDeg = this.config.straightAngleToleranceDeg ?? 1e-7;
    validatePrecision(this.coordinatePrecision);
    validateTolerance(this.positionTolerance);
    validateAngle(this.straightAngleToleranceDeg);
    Object.defineProperties(this, {
      coordinatePrecision: { writable: false },
      positionTolerance: { writable: false },
      straightAngleToleranceDeg: { writable: false },
    });
    this.#graph = createStorage<N, E>();
  }

  /** Number of current nodes. */
  get nodeCount(): number {
    return this.#graph.order;
  }

  /** Number of current edges. */
  get edgeCount(): number {
    return this.#graph.size;
  }

  /** Changes after each committed operation; retained snapshots remain unchanged. */
  get revision(): number {
    return this.currentRevision;
  }

  private guarded<T>(operation: () => T): T {
    if (this.#busy) {
      throw new Error(
        'Cannot mutate or start another operation inside a graph callback; finish the current operation first.',
      );
    }
    this.#busy = true;
    this.nodeCopies = new WeakMap();
    this.edgeCopies = new WeakMap();
    try {
      return operation();
    } finally {
      this.#busy = false;
      this.nodeCopies = undefined;
      this.edgeCopies = undefined;
    }
  }

  private callback<T>(operation: () => T): T {
    const busy = this.#busy;
    this.#busy = true;
    try {
      return operation();
    } finally {
      this.#busy = busy;
    }
  }

  private cloneNode = (data: N): N =>
    copyData(
      this.config.cloneNodeAttributes
        ? this.callback(() => this.config.cloneNodeAttributes!(copyData(data)))
        : data,
    );

  private cloneEdge = (data: E): E =>
    copyData(
      this.config.cloneEdgeAttributes
        ? this.callback(() => this.config.cloneEdgeAttributes!(copyData(data)))
        : data,
    );

  private snapshotNodeCopy = (data: N): N => {
    const copy = this.nodeCopies?.get(data) ?? this.cloneNode(data);
    this.nodeCopies?.set(data, copy);
    return copy;
  };

  private snapshotEdgeCopy = (data: E): E => {
    const copy = this.edgeCopies?.get(data) ?? this.cloneEdge(data);
    this.edgeCopies?.set(data, copy);
    return copy;
  };

  private newNodeData(): N {
    // ConstructorArgs requires a factory when {} does not satisfy N.
    return this.cloneNode(
      this.config.createNodeAttributes
        ? this.callback(this.config.createNodeAttributes)
        : ({} as N),
    );
  }

  private canonical(point: Point2D): Point2D {
    return canonicalPoint(point, this.coordinatePrecision);
  }

  private pointOfInput(node: NodeInput<N>): Point2D {
    return node instanceof SpatialNode ? node.point : node;
  }

  private keyOf(node: NodeInput<N>): string {
    return this.getNodeKey(this.pointOfInput(node));
  }

  private segmentOf(edge: EdgeInput<N, E>): Segment2D {
    return edge instanceof SpatialEdge ? edge.endpoints : edge;
  }

  private edgeKey(edge: EdgeInput<N, E>): string | undefined {
    const [a, b] = this.segmentOf(edge).map((point) => this.getNodeKey(point)) as [string, string];
    return this.#graph.hasNode(a) && this.#graph.hasNode(b) ? this.#graph.edge(a, b) : undefined;
  }

  private segment(key: string): Segment2D {
    return this.#graph
      .extremities(key)
      .map((node) => pointOf(this.#graph.getNodeAttributes(node))) as unknown as Segment2D;
  }

  private nodeSnapshot(key: string, cache?: Map<string, SpatialNode<N>>): SpatialNode<N> {
    return nodeSnapshot(
      this.#graph,
      key,
      this.straightAngleToleranceDeg,
      cache,
      this.snapshotNodeCopy,
    );
  }

  private edgeSnapshot(key: string, cache?: Map<string, SpatialNode<N>>): SpatialEdge<N, E> {
    return edgeSnapshot(
      this.#graph,
      key,
      this.straightAngleToleranceDeg,
      cache,
      this.snapshotNodeCopy,
      this.snapshotEdgeCopy,
    );
  }

  private nextEdgeKey(reserved: Set<string> = new Set()): string {
    let key: string;
    do {
      key = `e${this.edgeSequence++}`;
    } while (this.#graph.hasEdge(key) || reserved.has(key));
    return key;
  }

  private apply(plan: MutationPlan<N, E>): void {
    // Clone hooks for returned snapshots run before storage commits.
    for (const record of plan.nodes.values()) {
      this.snapshotNodeCopy(record.data);
    }
    for (const edge of plan.edges) {
      this.snapshotEdgeCopy(edge.data);
      for (const node of [edge.source, edge.target]) {
        this.snapshotNodeCopy((plan.nodes.get(node) ?? this.#graph.getNodeAttributes(node)).data);
      }
    }

    const reserved = new Set(
      plan.edges.flatMap((edge) => (edge.key === undefined ? [] : [edge.key])),
    );
    for (const key of new Set([
      ...plan.removeEdges,
      ...plan.removeNodes.flatMap((node) => this.#graph.edges(node)),
    ])) {
      this.#edgeIndex.remove(key);
      if (this.#graph.hasEdge(key)) {
        this.#graph.dropEdge(key);
      }
    }
    for (const key of plan.removeNodes) {
      this.#nodeIndex.remove(key);
      this.#graph.dropNode(key);
    }
    for (const [key, record] of plan.nodes) {
      if (this.#graph.hasNode(key)) {
        this.#graph.replaceNodeAttributes(key, record);
      } else {
        this.#graph.addNode(key, record);
      }
      this.#nodeIndex.set(key, bounds([pointOf(record), pointOf(record)]));
    }
    for (const edge of plan.edges) {
      const existing = this.#graph.edge(edge.source, edge.target);

      if (existing !== undefined) {
        this.#graph.replaceEdgeAttributes(existing, { data: edge.data });
      } else {
        const key = edge.key ?? this.nextEdgeKey(reserved);
        this.#graph.addUndirectedEdgeWithKey(key, edge.source, edge.target, { data: edge.data });
        this.#edgeIndex.set(key, bounds(this.segment(key)));
      }
    }
    if (
      plan.removeNodes.length ||
      plan.removeEdges.length ||
      plan.nodes.size ||
      plan.edges.length
    ) {
      this.currentRevision++;
    }
  }

  /** Canonical coordinate key. @throws For non-finite or unquantizable coordinates. */
  getNodeKey(point: Point2D): string {
    return pointKey(this.canonical(point));
  }

  /**
   * Current node at the input's canonical position, or null when absent.
   * @throws For invalid coordinates/options.
   */
  getNode(node: NodeInput<N>): SpatialNode<N> | null {
    const key = this.keyOf(node);
    return this.#graph.hasNode(key) ? this.nodeSnapshot(key) : null;
  }

  /**
   * Current node by canonical key, or null when absent.
   * @throws For malformed/noncanonical keys.
   */
  getNodeByKey(key: string): SpatialNode<N> | null {
    if (this.getNodeKey(parseKey(key)) !== key) {
      throw new Error('Node key is not canonical; obtain it with getNodeKey(point).');
    }

    return this.#graph.hasNode(key) ? this.nodeSnapshot(key) : null;
  }

  /** Membership at a canonical position. @throws For invalid coordinates/options. */
  hasNode(node: NodeInput<N>): boolean {
    return this.#graph.hasNode(this.keyOf(node));
  }

  /** Upsert a node; supplied attributes win. @throws For invalid coordinates/metadata. */
  addNode(point: Point2D, ...args: AttributeArgs<N>): SpatialNode<N> {
    return this.guarded(() => {
      const canonical = this.canonical(point);
      const key = pointKey(canonical);
      const data = this.cloneNode((args[0] ?? {}) as N);
      const plan = emptyPlan<N, E>();
      plan.nodes.set(key, {
        x: canonical[0],
        y: canonical[1],
        data: this.#graph.hasNode(key)
          ? { ...this.#graph.getNodeAttributes(key).data, ...data }
          : data,
      });
      this.apply(plan);
      return this.nodeSnapshot(key);
    });
  }

  /** Snapshots of all current nodes in insertion order. */
  getNodes(): SpatialNode<N>[] {
    return this.#graph.nodes().map((key) => this.nodeSnapshot(key));
  }

  /** Coordinates of all nodes, without topology materialization. */
  getNodePoints(): Point2D[] {
    return this.#graph
      .nodes()
      .map((key) => freezePoint(pointOf(this.#graph.getNodeAttributes(key))));
  }

  /** Neighbors in insertion order; [] when absent. @throws For invalid coordinates/options. */
  getNeighbors(node: NodeInput<N>): SpatialNode<N>[] {
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return [];
    }

    return this.#graph.neighbors(key).map((key) => this.nodeSnapshot(key));
  }

  /**
   * Edges incident to the node, in the same Graphology adjacency order as getNeighbors;
   * [] when the node is absent. Node snapshots are shared within the result.
   * @throws For invalid coordinates/options.
   */
  getIncidentEdges(node: NodeInput<N>): SpatialEdge<N, E>[] {
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return [];
    }

    const cache = new Map<string, SpatialNode<N>>();
    return this.#graph.edges(key).map((edge) => this.edgeSnapshot(edge, cache));
  }

  /** Classification now; null when absent. @throws For invalid coordinates/options. */
  getNodeType(node: NodeInput<N>): NodeType | null {
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return null;
    }

    return classifyNode(this.#graph, key, this.straightAngleToleranceDeg);
  }

  /** Current degree; null when absent. @throws For invalid coordinates/options. */
  getNodeDegree(node: NodeInput<N>): number | null {
    const key = this.keyOf(node);
    return this.#graph.hasNode(key) ? this.#graph.degree(key) : null;
  }

  /** Nodes with the specified current classification. */
  getNodesByType(type: NodeType): SpatialNode<N>[] {
    return this.getNodes().filter((node) => node.type === type);
  }

  /** Current junctions. */
  getJunctions(): SpatialNode<N>[] {
    return this.getNodesByType('junction');
  }

  /** Current dead ends. */
  getStubs(): SpatialNode<N>[] {
    return this.getNodesByType('stub');
  }

  /** Current copied node metadata; null when absent. @throws For invalid coordinates/options. */
  getNodeAttributes(node: NodeInput<N>): Readonly<N> | null {
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return null;
    }

    const attributes = this.#graph.getNodeAttributes(key).data;
    return Object.freeze(this.cloneNode(attributes));
  }

  /**
   * Merge into an existing node; null when absent. No implicit node creation.
   * @throws For invalid coordinates/options.
   */
  mergeNodeAttributes(node: NodeInput<N>, attributes: Partial<N>): SpatialNode<N> | null {
    return this.guarded(() => {
      const key = this.keyOf(node);

      if (!this.#graph.hasNode(key)) {
        return null;
      }

      const record = this.#graph.getNodeAttributes(key);
      const data = this.cloneNode({ ...record.data, ...copyData(attributes) });
      this.snapshotNodeCopy(data);
      this.#graph.replaceNodeAttributes(key, { ...record, data });
      this.currentRevision++;
      return this.nodeSnapshot(key);
    });
  }

  /**
   * Remove a node and its incident edges; false when absent. With
   * `pruneIsolated`, neighbors left without edges are removed too.
   * @throws For invalid coordinates/options.
   */
  removeNode(node: NodeInput<N>, options: RemoveOptions = {}): boolean {
    return this.removeNodeReport([node], options).removed > 0;
  }

  /**
   * Remove nodes and their incident edges atomically; returns the number of
   * existing nodes removed. With `pruneIsolated: true`, also removes neighbors
   * this call left with degree 0 and returns a {@link RemovalReport}.
   * @throws For invalid coordinates.
   */
  removeNodes(nodes: readonly NodeInput<N>[]): number;

  removeNodes(
    nodes: readonly NodeInput<N>[],
    options: RemoveOptions & { pruneIsolated: true },
  ): RemovalReport;

  removeNodes(nodes: readonly NodeInput<N>[], options?: RemoveOptions): number | RemovalReport;

  removeNodes(nodes: readonly NodeInput<N>[], options: RemoveOptions = {}): number | RemovalReport {
    const report = this.removeNodeReport(nodes, options);
    return options.pruneIsolated ? report : report.removed;
  }

  private removeNodeReport(nodes: readonly NodeInput<N>[], options: RemoveOptions): RemovalReport {
    return this.guarded(() => {
      const keys = [...new Set(nodes.map((node) => this.keyOf(node)))].filter((key) =>
        this.#graph.hasNode(key),
      );
      const plan = emptyPlan<N, E>();
      plan.removeNodes = keys;
      return this.applyRemoval(plan, options);
    });
  }

  /**
   * Remove a dead end; false for missing/non-stub nodes.
   * @throws For invalid coordinates/options.
   */
  removeStubNode(node: NodeInput<N>): boolean {
    return this.getNodeDegree(node) === 1 && this.removeNode(node);
  }

  private insert(records: readonly EdgeRecord<E>[]): BatchInsertResult<N, E> {
    const plan = emptyPlan<N, E>();
    const known = new Set<string>();
    const prepared = records.map(({ endpoints, attributes }) => {
      const segment: Segment2D = [
        freezePoint(this.canonical(endpoints[0])),
        freezePoint(this.canonical(endpoints[1])),
      ];
      validateSegment(segment);
      return { endpoints: segment, attributes: this.cloneEdge(attributes) };
    });
    const statuses: Array<'added' | 'existing' | 'collapsed'> = [];

    for (const { endpoints, attributes } of prepared) {
      const [a, b] = endpoints.map(pointKey) as [string, string];
      const pair = pairKey(a, b);

      if (a === b) {
        statuses.push('collapsed');
        continue;
      }
      if (
        known.has(pair) ||
        (this.#graph.hasNode(a) && this.#graph.hasNode(b) && this.#graph.hasEdge(a, b))
      ) {
        statuses.push('existing');
        continue;
      }
      known.add(pair);
      for (const point of endpoints) {
        const key = pointKey(point);

        if (!this.#graph.hasNode(key) && !plan.nodes.has(key)) {
          plan.nodes.set(key, { x: point[0], y: point[1], data: this.newNodeData() });
        }
      }
      plan.edges.push({ source: a, target: b, data: attributes });
      statuses.push('added');
    }
    // Existing inputs are also returned; materialize their clone hooks before committing the batch.
    for (const { endpoints } of prepared) {
      const key = this.edgeKey(endpoints);

      if (key !== undefined) {
        this.edgeSnapshot(key);
      }
    }
    this.apply(plan);
    const results = prepared.map(
      ({ endpoints }, index): EdgeInsertResult<N, E> =>
        statuses[index] === 'collapsed'
          ? { status: 'collapsed', edge: null, endpoints }
          : {
              status: statuses[index] as 'added' | 'existing',
              edge: this.getEdge(endpoints)!,
              endpoints,
            },
    );
    return {
      results,
      added: statuses.filter((s) => s === 'added').length,
      existing: statuses.filter((s) => s === 'existing').length,
      collapsed: statuses.filter((s) => s === 'collapsed').length,
    };
  }

  /**
   * Insert an edge and missing endpoints; reports added/existing/collapsed.
   * @throws Before mutation for invalid inputs.
   */
  addEdge(endpoints: Segment2D, ...args: AttributeArgs<E>): EdgeInsertResult<N, E> {
    return this.guarded(
      () => this.insert([{ endpoints, attributes: (args[0] ?? {}) as E }]).results[0]!,
    );
  }

  /**
   * Atomic batch insertion; reports every input in order.
   * @throws Before mutation for invalid inputs.
   */
  addEdges(records: readonly EdgeRecord<E>[]): BatchInsertResult<N, E> {
    return this.guarded(() => this.insert(records));
  }

  /**
   * Insert a stroke noded locally against the current network in one transaction and one
   * revision. Each vertex snaps to the nearest node within `tolerance`, else onto the nearest
   * edge within it (splitting that edge; projections within tolerance of an edge end snap to that
   * end node). Each run is then split where it crosses or touches existing edges, nodes and its
   * own earlier runs. Crossings within tolerance of a run end or of each other merge into one
   * node, so existing edges may bend by up to `tolerance`. Collinear overlaps reuse the existing
   * edge and keep its attributes; edges outside the stroke's reach are never touched. Bent pieces
   * are then noded exactly against each other and nearby edges, so no crossing is left behind.
   * @throws Before mutation for fewer than two points, invalid coordinates, tolerance or
   * attributes, or when a snapped point rounds farther than `tolerance` off its edge.
   */
  addPolyline(points: readonly Point2D[], options: PolylineOptions<E>): PolylineInsertResult<N, E> {
    return this.guarded(() => {
      if (!Array.isArray(points) || points.length < 2) {
        throw new RangeError('A polyline needs at least two points; use addNode for one point.');
      }
      if (options === null || typeof options !== 'object') {
        throw new TypeError('addPolyline options must be an object with a tolerance.');
      }
      validateTolerance(options.tolerance);
      if (options.closed !== undefined && typeof options.closed !== 'boolean') {
        throw new TypeError('closed must be a boolean.');
      }
      for (const point of points) {
        this.canonical(point);
      }

      const attributes = this.cloneEdge((options.attributes ?? {}) as E);
      const result = this.polyline(
        [{ points, closed: options.closed ?? false, attributes: () => this.cloneEdge(attributes) }],
        options.tolerance,
      );
      return {
        edges: result.edges[0]!,
        splits: result.splits,
        joins: result.joins,
        collapsed: result.collapsed,
      };
    });
  }

  /**
   * Insert strokes noded locally against the current network and each other, as one plan.
   * Each run's pieces get metadata from its stroke and are stored in run order, or end to start
   * when the stroke says so. Callers validate points and tolerance first.
   */
  private polyline(
    strokes: readonly PolylineStroke<E>[],
    requestedTolerance: number,
  ): {
    edges: SpatialEdge<N, E>[][];
    splits: PolylineSplit<N, E>[];
    joins: number;
    collapsed: number;
  } {
    const tolerance = Math.max(requestedTolerance, this.positionTolerance);
    const registry = new Map<string, Point2D>();
    const edgeCuts = new Map<string, Point2D[]>();
    const runs: Array<Segment2D | null> = [];
    const runCuts: Point2D[][] = [];
    const runOwners: Array<{ stroke: number; run: number }> = [];

    const register = (point: Point2D): Point2D => {
      const key = pointKey(point);
      const known = registry.get(key);

      if (known) {
        return known;
      }
      registry.set(key, point);
      return point;
    };

    // Merge only into a stroke point that still lies on every segment of the contact.
    const nearestRegistered = (point: Point2D, segments: readonly Segment2D[]): Point2D | null => {
      let best: Point2D | null = null;
      let bestDistance = Infinity;

      for (const candidate of registry.values()) {
        const d = distance(point, candidate);

        if (
          d <= tolerance &&
          d < bestDistance &&
          segments.every((segment) => projectPoint(candidate, segment).distance <= tolerance)
        ) {
          best = candidate;
          bestDistance = d;
        }
      }
      return best;
    };

    const existingNode = (point: Point2D): Point2D | null => {
      const key = this.getNodeKey(point);
      return this.#graph.hasNode(key) ? pointOf(this.#graph.getNodeAttributes(key)) : null;
    };

    const onSegments = (raw: Point2D, segments: readonly Segment2D[]): Point2D => {
      const point = freezePoint(this.canonical(raw));

      if (segments.some((segment) => projectPoint(point, segment).distance > tolerance)) {
        throw new Error(
          'A polyline contact rounds off its edge; increase tolerance or coordinatePrecision.',
        );
      }
      return point;
    };

    // Existing nodes keep their identity; other contacts merge into stroke points nearby.
    const resolve = (raw: Point2D, segments: readonly Segment2D[]): Point2D =>
      register(existingNode(raw) ?? nearestRegistered(raw, segments) ?? onSegments(raw, segments));

    const edgeCutList = (key: string): Point2D[] => {
      const list = edgeCuts.get(key) ?? [];
      edgeCuts.set(key, list);
      return list;
    };

    // A contact cuts a segment only where it lies on it within tolerance.
    const cutOn = (segment: Segment2D, cuts: Point2D[], point: Point2D): void => {
      if (projectPoint(point, segment).distance <= tolerance) {
        cuts.push(point);
      }
    };

    const nodesNear = (box: Segment2D) =>
      this.#nodeIndex
        .search(bounds(box, tolerance))
        .map((key) => pointOf(this.#graph.getNodeAttributes(key)));

    // 1. Snap vertices: nodes win over edges; edge hits near an end snap to that end.
    strokes.forEach(({ points, closed }, stroke) => {
      const vertices: Point2D[] = [];
      for (const raw of points) {
        let node: Point2D | null = null;
        let best = Infinity;

        for (const candidate of [...nodesNear([raw, raw]), ...registry.values()]) {
          const d = distance(raw, candidate);

          if (d <= tolerance && d < best) {
            node = candidate;
            best = d;
          }
        }
        if (!node) {
          const candidates = [
            ...this.#edgeIndex
              .search(bounds([raw, raw], tolerance))
              .map((key) => ({ segment: this.segment(key), cuts: () => edgeCutList(key) })),
            ...runs.flatMap((run, index) =>
              run ? [{ segment: run, cuts: () => runCuts[index]! }] : [],
            ),
          ]
            .map((candidate) => ({
              ...candidate,
              projection: projectPoint(raw, candidate.segment),
            }))
            .filter(({ projection }) => projection.distance <= tolerance);
          const hit = candidates.reduce<(typeof candidates)[number] | null>(
            (best, candidate) =>
              !best || candidate.projection.distance < best.projection.distance ? candidate : best,
            null,
          );

          if (hit) {
            // A vertex already on the edge stays put rather than taking a rounded projection.
            const placed = this.canonical(raw);
            const projected =
              projectPoint(placed, hit.segment).distance <= this.positionTolerance
                ? placed
                : hit.projection.point;
            const end = hit.segment.find((point) => distance(point, projected) <= tolerance);
            node = register(end ?? existingNode(projected) ?? onSegments(projected, [hit.segment]));
            hit.cuts().push(node);
          }
        }
        const vertex = register(node ?? existingNode(raw) ?? freezePoint(this.canonical(raw)));
        if (vertices.length) {
          const start = vertices.at(-1)!;
          const collapsed = pointKey(start) === pointKey(vertex);
          runs.push(collapsed ? null : [start, vertex]);
          runCuts.push([]);
          runOwners.push({ stroke, run: vertices.length - 1 });
        }
        vertices.push(vertex);
      }
      if (closed && pointKey(vertices[0]!) !== pointKey(vertices.at(-1)!)) {
        runs.push([vertices.at(-1)!, vertices[0]!]);
        runCuts.push([]);
        runOwners.push({ stroke, run: vertices.length - 1 });
      }
    });

    // 2. Node each run against existing edges and nodes, then against earlier runs.
    runs.forEach((run, index) => {
      if (!run) {
        return;
      }

      const contacts = (other: Segment2D) => {
        const result = intersectSegments(run, other, tolerance);

        if (result.type === 'none') {
          return [];
        }
        // Parametric slack can extrapolate near-parallel lines; keep only real contacts.
        return (result.type === 'point' ? [result.point] : [...result.endpoints])
          .filter((raw) =>
            [run, other].every((segment) => projectPoint(raw, segment).distance <= tolerance),
          )
          .map((raw) => resolve(raw, [run, other]));
      };

      for (const key of this.#edgeIndex.search(bounds(run, tolerance))) {
        const other = this.segment(key);

        for (const point of contacts(other)) {
          cutOn(other, edgeCutList(key), point);
          cutOn(run, runCuts[index]!, point);
        }
      }
      for (const point of nodesNear(run)) {
        if (
          projectPoint(point, run).distance <= tolerance &&
          run.every((end) => distance(end, point) > tolerance)
        ) {
          runCuts[index]!.push(register(point));
        }
      }
      for (let earlier = 0; earlier < index; earlier++) {
        const other = runs[earlier];

        if (other) {
          for (const point of contacts(other)) {
            cutOn(other, runCuts[earlier]!, point);
            cutOn(run, runCuts[index]!, point);
          }
        }
      }
    });

    // Stroke points within tolerance of a segment's interior cut it too, so coincident runs
    // and edges share every node.
    for (const point of registry.values()) {
      const inside = (segment: Segment2D) =>
        segment.every((end) => distance(end, point) > tolerance);

      for (const key of this.#edgeIndex.search(bounds([point, point], tolerance))) {
        const segment = this.segment(key);

        if (inside(segment)) {
          cutOn(segment, edgeCutList(key), point);
        }
      }
      runs.forEach((run, index) => {
        if (run && inside(run)) {
          cutOn(run, runCuts[index]!, point);
        }
      });
    }

    // 3. Order each segment's cuts into a chain of points.
    const chainOf = (segment: Segment2D, cuts: readonly Point2D[]): Point2D[] => {
      const ends = new Set(segment.map(pointKey));
      const inner = new Map(
        cuts.filter((point) => !ends.has(pointKey(point))).map((point) => [pointKey(point), point]),
      );
      return [
        segment[0],
        ...[...inner.values()].sort(
          (x, y) => projectPoint(x, segment).t - projectPoint(y, segment).t,
        ),
        segment[1],
      ];
    };
    const edgeChains = new Map<string, Point2D[]>();
    for (const [key, cuts] of edgeCuts) {
      edgeChains.set(key, chainOf(this.segment(key), cuts));
    }
    const runChains = runs.map((run, index) => (run ? chainOf(run, runCuts[index]!) : null));

    // 4. Merged contacts bend pieces by up to tolerance, so node the bent pieces exactly
    // against each other and nearby edges until no crossing remains.
    const exact = this.positionTolerance;
    const exactPoint = (raw: Point2D, segments: readonly Segment2D[]): Point2D => {
      const near = [...nodesNear([raw, raw]), ...registry.values()].find(
        (candidate) => distance(candidate, raw) <= exact,
      );
      return register(near ?? existingNode(raw) ?? onSegments(raw, segments));
    };
    const hasEnd = (segment: Segment2D, point: Point2D): boolean =>
      segment.some((end) => pointKey(end) === pointKey(point));
    for (let pass = 0; pass < 16; pass++) {
      type Piece = { chain: Point2D[]; index: number; segment: Segment2D; fresh: boolean };
      const all: Piece[] = [];
      const collect = (chain: Point2D[], original: Segment2D | null) => {
        for (let index = 0; index + 1 < chain.length; index++) {
          const segment: Segment2D = [chain[index]!, chain[index + 1]!];
          const fresh =
            original === null ||
            segment.some((point) => projectPoint(point, original).distance > exact);
          all.push({ chain, index, segment, fresh });
        }
      };
      for (const [key, chain] of edgeChains) {
        collect(chain, this.segment(key));
      }
      for (const chain of runChains) {
        if (chain) {
          collect(chain, null);
        }
      }

      const inserts = new Map<Point2D[], Map<number, Point2D[]>>();
      const insert = (piece: Piece, point: Point2D): boolean => {
        if (hasEnd(piece.segment, point)) {
          return false;
        }
        const byIndex = inserts.get(piece.chain) ?? new Map<number, Point2D[]>();
        inserts.set(piece.chain, byIndex);
        byIndex.set(piece.index, [...(byIndex.get(piece.index) ?? []), point]);
        return true;
      };
      const node = (first: Piece, second: Piece) => {
        const segments = [first.segment, second.segment];
        const cut = (raw: Point2D): boolean => {
          if (segments.some((segment) => projectPoint(raw, segment).distance > exact)) {
            return false;
          }
          const point = exactPoint(raw, segments);
          const cutFirst = insert(first, point);
          const cutSecond = insert(second, point);
          return cutFirst || cutSecond;
        };

        // Merged contacts leave many pieces almost on one line, where a computed crossing is an
        // arbitrary point of the overlap and each one makes new slivers to cross. Cut at existing
        // ends first; a pair needs a new point only when it has no end in common.
        const cutAtEnds = segments.flat().filter(cut).length > 0;
        if (cutAtEnds || first.segment.some((end) => hasEnd(second.segment, end))) {
          return;
        }
        const result = intersectSegments(first.segment, second.segment, exact);

        if (result.type === 'point') {
          cut(result.point);
        }
      };

      all.forEach((first, i) => {
        for (const second of all.slice(i + 1)) {
          if (first.fresh || second.fresh) {
            node(first, second);
          }
        }
        if (!first.fresh) {
          return;
        }
        for (const key of this.#edgeIndex.search(bounds(first.segment, exact))) {
          if (!edgeChains.has(key)) {
            const chain = [...this.segment(key)];
            node(first, { chain, index: 0, segment: this.segment(key), fresh: false });
            if (inserts.has(chain)) {
              edgeChains.set(key, chain);
            }
          }
        }
      });
      if (!inserts.size) {
        break;
      }
      for (const [chain, byIndex] of inserts) {
        for (const index of [...byIndex.keys()].sort((x, y) => y - x)) {
          const [start, end] = [chain[index]!, chain[index + 1]!];
          const points = [...new Map(byIndex.get(index)!.map((p) => [pointKey(p), p])).values()];
          chain.splice(
            index + 1,
            0,
            ...points.sort(
              (x, y) => projectPoint(x, [start, end]).t - projectPoint(y, [start, end]).t,
            ),
          );
        }
      }
    }
    const piecesOf = (chain: readonly Point2D[]): Segment2D[] =>
      chain.slice(1).map((point, i): Segment2D => [chain[i]!, point]);

    const plan = emptyPlan<N, E>();
    const removed = new Set<string>();
    const planned = new Map<string, PlannedEdge<E> & { endpoints: Segment2D }>();
    const splits: Array<{ key: string; removed: SpatialEdge<N, E>; parts: Segment2D[] }> = [];
    const splitNodes = new Set<string>();

    const stored = (source: string, target: string): string | undefined => {
      if (!this.#graph.hasNode(source) || !this.#graph.hasNode(target)) {
        return undefined;
      }
      const key = this.#graph.edge(source, target);
      return key !== undefined && !removed.has(key) ? key : undefined;
    };

    for (const key of [...edgeChains.keys()].sort(compareKeys)) {
      const parts = piecesOf(edgeChains.get(key)!);

      if (parts.length > 1) {
        removed.add(key);
        splits.push({ key, removed: this.edgeSnapshot(key), parts });
        for (const part of parts.slice(1)) {
          splitNodes.add(pointKey(part[0]));
        }
      }
    }
    for (const { key, parts } of splits) {
      const data = this.#graph.getEdgeAttributes(key).data;

      for (const part of parts) {
        validateSegment(part);
        const [source, target] = part.map(pointKey) as [string, string];
        const pair = pairKey(source, target);
        const existing = stored(source, target);

        const winner =
          planned.get(pair)?.data ??
          (existing === undefined ? undefined : this.#graph.getEdgeAttributes(existing).data);
        const incoming = this.cloneEdge(data);
        planned.set(pair, {
          key: existing,
          source,
          target,
          data: winner === undefined ? incoming : mergeData(winner, incoming),
          endpoints: part,
        });
      }
    }

    const added: Segment2D[][] = strokes.map(() => []);
    const strokeNodes = new Set<string>();
    runChains.forEach((chain, index) => {
      if (!chain) {
        return;
      }
      const owner = runOwners[index]!;
      const stroke = strokes[owner.stroke]!;
      const reversed = stroke.reversed?.(owner.run) ?? false;
      for (const piece of piecesOf(chain)) {
        const part: Segment2D = reversed ? [piece[1], piece[0]] : piece;
        const [source, target] = part.map(pointKey) as [string, string];
        const pair = pairKey(source, target);
        strokeNodes.add(source);
        strokeNodes.add(target);

        if (source === target || planned.has(pair) || stored(source, target) !== undefined) {
          continue;
        }
        validateSegment(part);
        planned.set(pair, {
          source,
          target,
          data: this.cloneEdge(stroke.attributes(part, owner.run)),
          endpoints: part,
        });
        added[owner.stroke]!.push(part);
      }
    });

    for (const { endpoints } of planned.values()) {
      for (const point of endpoints) {
        const key = pointKey(point);

        if (!this.#graph.hasNode(key) && !plan.nodes.has(key)) {
          plan.nodes.set(key, { x: point[0], y: point[1], data: this.newNodeData() });
        }
      }
    }
    const joins = [...strokeNodes].filter(
      (key) => splitNodes.has(key) || this.#graph.hasNode(key),
    ).length;
    plan.removeEdges = [...removed];
    plan.edges = [...planned.values()].map(({ key, source, target, data }) => ({
      key,
      source,
      target,
      data,
    }));
    this.apply(plan);

    return {
      edges: added.map((parts) => parts.map((part) => this.getEdge(part)!)),
      splits: splits.map(({ removed: edge, parts }) => ({
        removed: edge,
        edges: parts.map((part) => this.getEdge(part)!),
      })),
      joins,
      collapsed: runs.filter((run) => run === null).length,
    };
  }

  /** Current edge by endpoints; null when absent. @throws For invalid coordinates/options. */
  getEdge(edge: EdgeInput<N, E>): SpatialEdge<N, E> | null {
    const key = this.edgeKey(edge);
    return key === undefined ? null : this.edgeSnapshot(key);
  }

  /**
   * Current edge between two positions; null when absent.
   * @throws For invalid coordinates/options.
   */
  getEdgeBetween(a: NodeInput<N>, b: NodeInput<N>): SpatialEdge<N, E> | null {
    return this.getEdge([this.pointOfInput(a), this.pointOfInput(b)]);
  }

  /**
   * Whether an edge exists between the canonical endpoints.
   * @throws For invalid coordinates/options.
   */
  hasEdge(edge: EdgeInput<N, E>): boolean {
    return this.edgeKey(edge) !== undefined;
  }

  /** Current edges in insertion order, sharing node snapshots within the result. */
  getEdges(): SpatialEdge<N, E>[] {
    const cache = new Map<string, SpatialNode<N>>();
    return this.#graph.edges().map((key) => this.edgeSnapshot(key, cache));
  }

  /** Current canonical edge geometry, without classification materialization. */
  getEdgeSegments(): Segment2D[] {
    return this.#graph
      .edges()
      .map((key) => Object.freeze(this.segment(key).map(freezePoint)) as unknown as Segment2D);
  }

  /**
   * Current midpoint without grid rounding; null when absent.
   * @throws For invalid coordinates/options.
   */
  getEdgeMidpoint(edge: EdgeInput<N, E>): Point2D | null {
    return this.getEdge(edge)?.midpoint ?? null;
  }

  /**
   * Current geometric length independent of metadata; null when absent.
   * @throws For invalid coordinates/options.
   */
  getEdgeLength(edge: EdgeInput<N, E>): number | null {
    const key = this.edgeKey(edge);
    return key === undefined ? null : distance(...this.segment(key));
  }

  /** Copied current edge metadata; null when absent. @throws For invalid coordinates/options. */
  getEdgeAttributes(edge: EdgeInput<N, E>): Readonly<E> | null {
    const key = this.edgeKey(edge);

    if (key === undefined) {
      return null;
    }

    const attributes = this.#graph.getEdgeAttributes(key).data;
    return Object.freeze(this.cloneEdge(attributes));
  }

  /** Merge into an existing edge; null when absent. @throws For invalid coordinates/options. */
  mergeEdgeAttributes(edge: EdgeInput<N, E>, attributes: Partial<E>): SpatialEdge<N, E> | null {
    return this.guarded(() => {
      const key = this.edgeKey(edge);

      if (key === undefined) {
        return null;
      }

      const data = this.cloneEdge({
        ...this.#graph.getEdgeAttributes(key).data,
        ...copyData(attributes),
      });
      this.snapshotEdgeCopy(data);
      for (const node of this.#graph.extremities(key)) {
        this.snapshotNodeCopy(this.#graph.getNodeAttributes(node).data);
      }
      this.#graph.replaceEdgeAttributes(key, { data });
      this.currentRevision++;
      return this.edgeSnapshot(key);
    });
  }

  /**
   * Remove an edge, leaving endpoints unless `pruneIsolated` is set and the
   * edge was their last one; false when absent.
   * @throws For invalid coordinates/options.
   */
  removeEdge(edge: EdgeInput<N, E>, options: RemoveOptions = {}): boolean {
    return this.removeEdgeReport([edge], options).removed > 0;
  }

  /**
   * Remove edges atomically; returns the number of existing edges removed. With
   * `pruneIsolated: true`, also removes endpoints this call left with degree 0
   * and returns a {@link RemovalReport}.
   * @throws For invalid coordinates.
   */
  removeEdges(edges: readonly EdgeInput<N, E>[]): number;

  removeEdges(
    edges: readonly EdgeInput<N, E>[],
    options: RemoveOptions & { pruneIsolated: true },
  ): RemovalReport;

  removeEdges(edges: readonly EdgeInput<N, E>[], options?: RemoveOptions): number | RemovalReport;

  removeEdges(
    edges: readonly EdgeInput<N, E>[],
    options: RemoveOptions = {},
  ): number | RemovalReport {
    const report = this.removeEdgeReport(edges, options);
    return options.pruneIsolated ? report : report.removed;
  }

  private removeEdgeReport(
    edges: readonly EdgeInput<N, E>[],
    options: RemoveOptions,
  ): RemovalReport {
    return this.guarded(() => {
      const plan = emptyPlan<N, E>();
      plan.removeEdges = [
        ...new Set(
          edges.map((edge) => this.edgeKey(edge)).filter((key): key is string => key !== undefined),
        ),
      ];
      return this.applyRemoval(plan, options);
    });
  }

  /** Apply a removal-only plan, optionally adding endpoints it leaves isolated. */
  private applyRemoval(plan: MutationPlan<N, E>, options: RemoveOptions): RemovalReport {
    if (options.pruneIsolated !== undefined && typeof options.pruneIsolated !== 'boolean') {
      throw new TypeError('pruneIsolated must be a boolean.');
    }

    const removed = plan.removeNodes.length + plan.removeEdges.length;
    let pruned = 0;

    if (options.pruneIsolated) {
      const removedNodes = new Set(plan.removeNodes);
      const removedEdges = new Set([
        ...plan.removeEdges,
        ...plan.removeNodes.flatMap((node) => this.#graph.edges(node)),
      ]);
      const orphans = new Set<string>();

      for (const edge of removedEdges) {
        for (const node of this.#graph.extremities(edge)) {
          if (
            !removedNodes.has(node) &&
            this.#graph.edges(node).every((incident) => removedEdges.has(incident))
          ) {
            orphans.add(node);
          }
        }
      }
      pruned = orphans.size;
      plan.removeNodes = [...plan.removeNodes, ...orphans];
    }
    this.apply(plan);
    return { removed, pruned };
  }

  /** Clear all nodes and edges; graph metadata and coordinate policy remain. */
  clear(): void {
    this.guarded(() => {
      if (this.nodeCount) {
        this.#graph.clear();
        this.#nodeIndex.clear();
        this.#edgeIndex.clear();
        this.currentRevision++;
      }
    });
  }

  /**
   * Move simultaneously, removing/recreating positions.
   * @throws Before mutation for missing sources or conflicting destinations.
   */
  moveNodes(
    moves: readonly (readonly [NodeInput<N>, Point2D])[],
    options: ConflictOptions<N, E> = {},
  ): MutationReport {
    return this.guarded(() => this.move(moves, options));
  }

  private move(
    moves: readonly (readonly [NodeInput<N>, Point2D])[],
    options: ConflictOptions<N, E>,
  ): MutationReport {
    const destinations = new Map<string, Point2D>();

    for (const [source, target] of moves) {
      const key = this.keyOf(source);
      const point = this.canonical(target);

      if (!this.#graph.hasNode(key)) {
        throw new Error('Move source does not exist; addNode first or check hasNode.');
      }

      const previous = destinations.get(key);

      if (previous && pointKey(previous) !== pointKey(point)) {
        throw new Error('One source has conflicting destinations; provide one target per node.');
      }
      destinations.set(key, point);
    }
    for (const [key, point] of destinations) {
      if (key === pointKey(point)) {
        destinations.delete(key);
      }
    }

    const { plan, report } = planMoves(this.#graph, destinations, options);
    this.apply(plan);
    return report;
  }

  /**
   * Move one node; coordinates define identity. With `snapTolerance`, the target first snaps as
   * snapPoint does, ignoring the moving node and its own edges: onto the nearest node within
   * tolerance (merging into it), else onto the nearest edge interior within it (splitting that
   * edge and moving the node onto the split point), else the node moves to the target unchanged.
   * The whole drop is one transaction and one revision. Split halves keep the original edge's
   * attributes; the moved node keeps its own, and edges that then coincide with a half merge
   * into it under the conflict policy. `node` is the moved node's current snapshot.
   * @throws Before mutation if the source is missing, input or snapTolerance is invalid, or a
   * snapped edge point rounds farther than the tolerance off its edge.
   */
  moveNode(
    node: NodeInput<N>,
    target: Point2D,
    options: MoveNodeOptions<N, E> = {},
  ): MoveNodeResult<N, E> {
    return this.guarded(() => {
      const key = this.keyOf(node);
      canonicalPoint(target, null);
      const snapTolerance = nonnegativeOption(options.snapTolerance, 'snapTolerance', null);

      if (snapTolerance !== null && !Number.isFinite(snapTolerance)) {
        throw new RangeError('snapTolerance must be finite.');
      }
      if (!this.#graph.hasNode(key)) {
        throw new Error('Move source does not exist; addNode first or check hasNode.');
      }

      const hit = snapTolerance === null ? null : this.snap(target, snapTolerance, new Set([key]));

      if (hit?.kind === 'edge') {
        const removed = this.edgeSnapshot(hit.key);
        const report = this.moveOntoEdge(key, hit.key, hit.point, options);
        return {
          ...report,
          snapped: 'edge',
          node: this.nodeSnapshot(pointKey(hit.point)),
          splitEdge: removed,
        };
      }

      const destination = hit ? pointOf(this.#graph.getNodeAttributes(hit.key)) : target;
      const report = this.move([[node, destination]], options);
      return {
        ...report,
        snapped: hit ? 'node' : null,
        node: this.nodeSnapshot(this.getNodeKey(destination)),
        splitEdge: null,
      };
    });
  }

  /** Split edgeKey at point and move node onto it as one plan; validates before mutation. */
  private moveOntoEdge(
    nodeKey: string,
    edgeKey: string,
    point: Point2D,
    options: ConflictOptions<N, E>,
  ): MutationReport {
    const target = pointKey(point);
    const [a, b] = this.#graph.extremities(edgeKey) as [string, string];
    const segment = this.segment(edgeKey);
    const edgeData = this.#graph.getEdgeAttributes(edgeKey).data;
    const plan = emptyPlan<N, E>();
    const report: MutationReport = {
      changed: true,
      moved: [{ from: nodeKey, to: target }],
      mergedNodes: 0,
      collapsedEdges: 0,
      mergedEdges: 0,
    };

    // The split point is a new node, so the moved node keeps its attributes there.
    plan.removeNodes = [nodeKey];
    plan.removeEdges = [edgeKey];
    plan.nodes.set(target, {
      x: point[0],
      y: point[1],
      data: copyData(this.#graph.getNodeAttributes(nodeKey).data),
    });

    const byPair = new Map<string, PlannedEdge<E>>();
    for (const [source, end] of [
      [a, segment[0]],
      [b, segment[1]],
    ] as const) {
      validateSegment([end, point]);
      byPair.set(pairKey(source, target), {
        source,
        target,
        data: this.cloneEdge(edgeData),
      });
    }

    const incident = this.#graph
      .edges(nodeKey)
      .sort((x, y) =>
        compareKeys(pairKey(...this.#graph.extremities(x)), pairKey(...this.#graph.extremities(y))),
      );
    for (const key of incident) {
      const other = this.#graph.opposite(nodeKey, key);
      validateSegment([pointOf(this.#graph.getNodeAttributes(other)), point]);
      const pair = pairKey(other, target);
      const incoming = this.#graph.getEdgeAttributes(key).data;
      const winner = byPair.get(pair);

      if (winner) {
        byPair.set(pair, {
          ...winner,
          data: mergeData(winner.data, incoming, options.mergeEdgeAttributes),
        });
        report.mergedEdges++;
      } else {
        byPair.set(pair, { key, source: other, target, data: copyData(incoming) });
      }
    }
    plan.edges = [...byPair.values()];
    this.apply(plan);
    return report;
  }

  /** Merge source into target using the move conflict policy. @throws If source is missing. */
  mergeNodeInto(
    source: NodeInput<N>,
    target: NodeInput<N>,
    options: ConflictOptions<N, E> = {},
  ): MutationReport {
    return this.moveNodes([[source, this.pointOfInput(target)]], options);
  }

  /**
   * Split only on the exact and canonical segment; missing/endpoint splits are no-ops.
   * @throws For off-edge points or invalid callback data before mutation.
   */
  splitEdge(
    input: EdgeInput<N, E>,
    point: Point2D,
    options: SplitOptions<N, E> = {},
  ): SplitResult<N, E> {
    return this.guarded(() => {
      canonicalPoint(point, null);
      const key = this.edgeKey(input);

      if (key === undefined) {
        return { changed: false, reason: 'missing', node: null, removed: null, edges: [] };
      }

      const segment = this.segment(key);
      const canonical = this.canonical(point);
      const nodeKey = pointKey(canonical);

      if (
        projectPoint(point, segment).distance > this.positionTolerance ||
        projectPoint(canonical, segment).distance > this.positionTolerance
      ) {
        throw new Error(
          'Split point is off the edge or moves off it after quantization; use an on-edge point or adjust precision/positionTolerance.',
        );
      }

      const edge = this.edgeSnapshot(key);

      if (this.#graph.extremities(key).includes(nodeKey)) {
        return {
          changed: false,
          reason: 'endpoint',
          node: this.nodeSnapshot(nodeKey),
          removed: null,
          edges: [edge],
        };
      }

      const plan = emptyPlan<N, E>();
      plan.removeEdges = [key];
      if (!this.#graph.hasNode(nodeKey)) {
        plan.nodes.set(nodeKey, { x: canonical[0], y: canonical[1], data: this.newNodeData() });
      }

      const parts: Segment2D[] = [
        [segment[0], canonical],
        [canonical, segment[1]],
      ];
      parts.forEach((endpoints, index) => {
        validateSegment(endpoints);
        const [source, target] = endpoints.map(pointKey) as [string, string];
        const existing =
          this.#graph.hasNode(source) && this.#graph.hasNode(target)
            ? this.#graph.edge(source, target)
            : undefined;
        const data = this.cloneEdge(
          options.splitAttributes
            ? options.splitAttributes(edge, endpoints, index as 0 | 1)
            : this.#graph.getEdgeAttributes(key).data,
        );
        plan.edges.push({
          key: existing,
          source,
          target,
          data:
            existing === undefined
              ? data
              : mergeData(
                  this.#graph.getEdgeAttributes(existing).data,
                  data,
                  options.mergeEdgeAttributes,
                ),
        });
      });
      this.apply(plan);
      return {
        changed: true,
        node: this.nodeSnapshot(nodeKey),
        removed: edge,
        edges: parts.map((part) => this.getEdge(part)!),
      };
    });
  }

  private join(
    node: NodeInput<N>,
    options: JoinOptions<N, E>,
    allowBend: boolean,
  ): JoinResult<N, E> {
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return { changed: false, reason: 'missing', edge: null };
    }
    if (this.#graph.degree(key) !== 2) {
      return { changed: false, reason: 'degree', edge: null };
    }
    if (!allowBend && this.nodeSnapshot(key).type !== 'intermediate') {
      return { changed: false, reason: 'bend', edge: null };
    }

    const [a, b] = this.#graph.neighbors(key) as [string, string];

    if (!allowBend && this.#graph.hasEdge(a, b)) {
      return {
        changed: false,
        reason: 'connected',
        edge: this.edgeSnapshot(this.#graph.edge(a, b)!),
      };
    }

    const incident = this.#graph
      .edges(key)
      .sort((x, y) =>
        compareKeys(pairKey(...this.#graph.extremities(x)), pairKey(...this.#graph.extremities(y))),
      );
    const [first, second] = incident.map((edge) => this.edgeSnapshot(edge)) as [
      SpatialEdge<N, E>,
      SpatialEdge<N, E>,
    ];
    const data = this.cloneEdge(
      options.joinAttributes
        ? options.joinAttributes(first, second)
        : mergeData(first.attributes as E, second.attributes as E),
    );
    validateSegment([
      pointOf(this.#graph.getNodeAttributes(a)),
      pointOf(this.#graph.getNodeAttributes(b)),
    ]);
    const existing = this.#graph.edge(a, b);
    const plan = emptyPlan<N, E>();
    plan.removeNodes = [key];
    plan.edges.push({
      key: existing,
      source: a,
      target: b,
      data:
        existing === undefined
          ? data
          : mergeData(this.#graph.getEdgeAttributes(existing).data, data),
    });
    this.apply(plan);
    return {
      changed: true,
      edge: this.getEdgeBetween(
        pointOf(this.#graph.getNodeAttributes(a)),
        pointOf(this.#graph.getNodeAttributes(b)),
      ),
    };
  }

  /**
   * Join a straight degree-2 node; reports why unsafe joins are skipped.
   * @throws For invalid coordinates/options.
   */
  joinNode(node: NodeInput<N>, options: JoinOptions<N, E> = {}): JoinResult<N, E> {
    return this.guarded(() => this.join(node, options, false));
  }

  /**
   * Explicitly replace a degree-2 bend/triangle by a direct neighbor edge.
   * @throws For invalid coordinates/options.
   */
  collapseDegree2Node(node: NodeInput<N>, options: JoinOptions<N, E> = {}): JoinResult<N, E> {
    return this.guarded(() => this.join(node, options, true));
  }

  /**
   * Plan moving straight chains of edges square to themselves, without changing the graph. Each
   * chain is a list of edges, in any order, that forms one simple path; it is treated as the
   * straight line through its end nodes, and its normal points left of the direction in which
   * its first given edge runs source to target. With `mode: ShiftMode.KEEP_LENGTH` every node
   * moves straight across, so chains keep their length. With ShiftMode.KEEP_ANGLE (the default)
   * each chain node slides along the line joined to it from outside every chain (its outside
   * edges), so that line keeps its direction and only changes length. It moves straight across
   * instead when it has no outside edges, when they do
   * not lie on one line within `parallelTolerance`, when their line runs within `minAcross` of
   * the chain, or when `slideAlong` rejects one of them. A node two non-parallel chains share
   * goes to where both moved lines cross; one shared by parallel chains moves once, with the
   * first chain listed. The plan is worked out once; scale it with `movesAt` and apply it with
   * moveNodes, shiftEdges or copyEdges to this graph state or a copy of it.
   * @throws For an empty list, missing or repeated edges, a chain that is not one simple path,
   * invalid options, or a failing `slideAlong`.
   */
  planShift(
    chains: readonly ShiftChainInput<N, E>[],
    options: ShiftOptions<N, E> = {},
  ): ShiftPlan<N, E> {
    if (options === null || typeof options !== 'object') {
      throw new TypeError('planShift options must be an object.');
    }
    const limits = {
      minAcross: unitOption(options.minAcross, 'minAcross', DEFAULT_MIN_ACROSS),
      parallelTolerance: unitOption(
        options.parallelTolerance,
        'parallelTolerance',
        DEFAULT_PARALLEL_TOLERANCE,
      ),
    };
    const slideAlong = options.slideAlong;
    if (slideAlong !== undefined && typeof slideAlong !== 'function') {
      throw new TypeError('slideAlong must be a function; pass (edge) => boolean.');
    }
    const mode = options.mode ?? ShiftMode.KEEP_ANGLE;
    if (!(Object.values(ShiftMode) as unknown[]).includes(mode)) {
      throw new RangeError('mode must be ShiftMode.KEEP_ANGLE or ShiftMode.KEEP_LENGTH.');
    }
    if (!Array.isArray(chains) || chains.length === 0) {
      throw new TypeError('chains must be a nonempty array of edge arrays.');
    }

    const used = new Set<string>();
    const paths = chains.map((chain) => this.chainPath(chain, used));
    const cache = new Map<string, SpatialNode<N>>();
    const pointAt = (key: string) => pointOf(this.#graph.getNodeAttributes(key));
    const planned: ShiftChain<N, E>[] = paths.map(({ edges, nodes }) =>
      Object.freeze({
        edges: Object.freeze(edges.map((key) => this.edgeSnapshot(key, cache))),
        nodes: Object.freeze(nodes.map((key) => this.nodeSnapshot(key, cache))),
        // Path ends are distinct nodes, so the normal exists.
        normal: chainNormal(pointAt(nodes[0]!), pointAt(nodes.at(-1)!))!,
      }),
    );

    const owners = new Map<string, number[]>();
    paths.forEach(({ nodes }, index) => {
      for (const key of nodes) {
        owners.set(key, [...(owners.get(key) ?? []), index]);
      }
    });
    const nodes: ShiftPlanNode<N, E>[] = [...owners].map(([key, chainIndices]) => {
      const node = this.nodeSnapshot(key, cache);
      const first = chainIndices[0]!;
      const normal = planned[first]!.normal;
      const crossing = chainIndices.find(
        (index) => !onOneLine(planned[index]!.normal, normal, limits.parallelTolerance),
      );
      const entry = { node, chains: Object.freeze(chainIndices) };

      if (crossing !== undefined) {
        return Object.freeze({
          ...entry,
          motion: 'corner' as const,
          direction: null,
          corner: Object.freeze([first, crossing] as const),
          along: Object.freeze([]),
        });
      }

      const outside = this.#graph.edges(key).filter((edge) => !used.has(edge));
      const sliding =
        mode === ShiftMode.KEEP_ANGLE &&
        (slideAlong === undefined ||
          outside.every((edge) =>
            Boolean(this.callback(() => slideAlong(this.edgeSnapshot(edge, cache)))),
          ));
      const { direction, slides } = sliding
        ? slideDirection(
            normal,
            node.point,
            outside.map((edge) => pointAt(this.#graph.opposite(key, edge))),
            limits,
          )
        : { direction: normal, slides: false };
      return Object.freeze({
        ...entry,
        motion: slides ? ('slide' as const) : ('across' as const),
        direction,
        corner: null,
        along: Object.freeze(slides ? outside.map((edge) => this.edgeSnapshot(edge, cache)) : []),
      });
    });

    const offsetList = (offsets: number | readonly number[]): number[] => {
      const list = typeof offsets === 'number' ? planned.map(() => offsets) : offsets;
      if (!Array.isArray(list) || list.length !== planned.length) {
        throw new RangeError('Pass one offset, or one offset per chain.');
      }
      if (list.some((offset) => typeof offset !== 'number' || !Number.isFinite(offset))) {
        throw new RangeError('Offsets must be finite numbers.');
      }
      return [...list];
    };
    const plan: ShiftPlan<N, E> = Object.freeze({
      revision: this.currentRevision,
      mode,
      chains: Object.freeze(planned),
      nodes: Object.freeze(nodes),
      offsetsFor: (vector: Vector2D) => {
        canonicalPoint(vector, null);
        return planned.map(({ normal }) => offsetAlong(vector, normal));
      },
      movesAt: (offsets: number | readonly number[]) => {
        const list = offsetList(offsets);
        return nodes.flatMap(({ node, chains: indices, direction, corner }) => {
          const from = node.point;
          let to: Point2D;

          if (corner) {
            const [i, j] = corner;
            if (list[i] === 0 && list[j] === 0) {
              return [];
            }
            const first = { normal: planned[i]!.normal, offset: list[i]! };
            to =
              crossingAt(from, first, { normal: planned[j]!.normal, offset: list[j]! }) ??
              moveAlong(from, first.normal, first.offset);
          } else {
            to = moveAlong(from, direction!, list[indices[0]!]!);
          }
          return to[0] === from[0] && to[1] === from[1]
            ? []
            : [Object.freeze([from, freezePoint(to)] as const)];
        });
      },
    });
    shiftPlans.set(plan, limits);
    return plan;
  }

  /** Order one chain's edges into a simple path whose first given edge runs source to target. */
  private chainPath(
    chain: ShiftChainInput<N, E>,
    used: Set<string>,
  ): { edges: string[]; nodes: string[] } {
    if (!Array.isArray(chain) || chain.length === 0) {
      throw new TypeError('Each chain must be a nonempty array of edges.');
    }
    const keys = chain.map((edge) => {
      const key = this.edgeKey(edge);
      if (key === undefined) {
        throw new Error('Chain edge does not exist; pass current edges or snapshots.');
      }
      if (used.has(key)) {
        throw new Error('An edge appears twice in the chains; list each edge in one chain once.');
      }
      used.add(key);
      return key;
    });
    const incident = new Map<string, string[]>();
    for (const key of keys) {
      for (const node of this.#graph.extremities(key)) {
        incident.set(node, [...(incident.get(node) ?? []), key]);
      }
    }
    const ends = [...incident].filter(([, edges]) => edges.length === 1).map(([node]) => node);
    const notPath = new Error(
      'A chain must be one simple path of edges; split branched, closed or disconnected runs into separate chains.',
    );
    if (ends.length !== 2 || [...incident.values()].some((edges) => edges.length > 2)) {
      throw notPath;
    }

    const nodes = [ends[0]!];
    const edges: string[] = [];
    for (;;) {
      const next = incident.get(nodes.at(-1)!)!.find((edge) => edge !== edges.at(-1));
      if (next === undefined) {
        break;
      }
      edges.push(next);
      nodes.push(this.#graph.opposite(nodes.at(-1)!, next));
    }
    if (edges.length !== keys.length) {
      throw notPath;
    }
    if (this.#graph.source(keys[0]!) !== nodes[edges.indexOf(keys[0]!)]) {
      nodes.reverse();
      edges.reverse();
    }
    return { edges, nodes };
  }

  private resolvePlan(source: ShiftSource<N, E>, options: ShiftOptions<N, E>): ShiftPlan<N, E> {
    if (Array.isArray(source)) {
      return this.planShift(source, options);
    }
    if (!shiftPlans.has(source as object)) {
      throw new TypeError('Pass an array of edge chains or a plan from planShift.');
    }
    return source as ShiftPlan<N, E>;
  }

  /**
   * Move straight chains square to themselves in one transaction: planShift (or the given plan)
   * scaled by `offsets`, applied with moveNodes and its conflict policy. A plan's own options
   * stand; the shift options are used only to plan from chains.
   * @throws Before mutation for invalid chains, plans, offsets or options, and for plan nodes
   * missing from this graph.
   */
  shiftEdges(
    source: ShiftSource<N, E>,
    offsets: number | readonly number[],
    options: ShiftEdgesOptions<N, E> = {},
  ): MutationReport {
    return this.guarded(() => {
      const plan = this.resolvePlan(source, options);
      return this.move(plan.movesAt(offsets), options);
    });
  }

  /**
   * Move straight chains square to themselves and leave the lines they join where they are: one
   * transaction and one revision. A chain end with one straight outside line slides along it, as in
   * shiftEdges. An end whose outside lines are not one line, or run on along the chain, leaves its
   * node to them and steps off along the outside line that leads that way, splitting it where the
   * end lands on it or carried on by a new connector; without such a line the connector runs square
   * to the chain. An end that slides past the far node of its line goes on from there by the same
   * rules. Inner chain nodes move as in shiftEdges. Chain edges and the edges that stay keep their
   * keys and metadata; a node left behind keeps its metadata and the end gets new node metadata.
   * Needs a KEEP_ANGLE plan; a plan's own options stand. Works on a copy of the graph, so the cost
   * grows with its size.
   * @throws Before mutation for invalid chains, plans, offsets, options, callbacks or callback
   * results, for plan nodes or edges missing from this graph, and when a contact rounds off its edge.
   */
  rerouteEdges(
    source: ShiftSource<N, E>,
    offsets: number | readonly number[],
    options: RerouteEdgesOptions<N, E> = {},
  ): RerouteEdgesResult<N, E> {
    return this.guarded(() => {
      if (options === null || typeof options !== 'object') {
        throw new TypeError('rerouteEdges options must be an object.');
      }
      const tolerance = options.tolerance ?? 0;
      if (typeof tolerance !== 'number') {
        throw new RangeError('tolerance must be a finite nonnegative number.');
      }
      validateTolerance(tolerance);
      const { connectAttributes } = options;
      if (connectAttributes !== undefined && typeof connectAttributes !== 'function') {
        throw new TypeError(
          'connectAttributes must be a function; pass (edge, endpoints, lines) => attributes.',
        );
      }
      const plan = this.resolvePlan(source, options);
      if (plan.mode !== ShiftMode.KEEP_ANGLE) {
        throw new RangeError('rerouteEdges needs a plan made with ShiftMode.KEEP_ANGLE.');
      }

      const moves = plan.movesAt(offsets);
      const steps = this.planSteps(plan, offsets, Math.max(tolerance, this.positionTolerance));
      const stepping = new Set(steps.map(({ node }) => node));
      const whole = moves.filter(([from]) => !stepping.has(this.getNodeKey(from)));
      if (!whole.length && !steps.length) {
        return { changed: false, moved: [], ends: [], connectors: [], splits: [], passed: [] };
      }

      const before = new Map(
        steps.flatMap(({ lines }) => lines).map((line) => [line, this.edgeSnapshot(line)]),
      );
      const spent = new Map(
        steps.flatMap((step) =>
          step.spent === null ? [] : [[step.spent, this.edgeSnapshot(step.spent)] as const],
        ),
      );
      const draft = this.cloneGraph('all');
      draft.edgeSequence = this.edgeSequence;
      draft.leaveNodes(steps, whole, options);
      const { edges, splits } = draft.polyline(
        steps
          .filter(({ joint, to }) => joint !== this.getNodeKey(to))
          .map(({ jointPoint, to, lead, lines }) => ({
            points: [jointPoint, to],
            closed: false,
            attributes: (endpoints) => {
              const joined = lines.map((line) => before.get(line)!);
              const edge = lead === null ? null : before.get(lead)!;
              return connectAttributes
                ? this.callback(() => connectAttributes(edge, endpoints, joined))
                : ((edge ?? joined[0]!).attributes as E);
            },
          })),
        0,
      );

      this.#graph = draft.#graph;
      this.#nodeIndex = draft.#nodeIndex;
      this.#edgeIndex = draft.#edgeIndex;
      this.edgeSequence = draft.edgeSequence;
      this.currentRevision++;

      const placed = (point: Point2D) => freezePoint(this.canonical(point));
      const chainEdges = plan.chains.flatMap((chain) => chain.edges);
      const ends = steps.flatMap(({ node, spent: line, jointPoint, to }): ReroutedEnd<N, E>[] => {
        const from = planNode(plan, node);
        return [
          ...chainEdges
            .filter((edge) => edge.otherEnd(from))
            .map((edge) => ({ edge, from: from.point, to: placed(to) })),
          ...(line === null
            ? []
            : [{ edge: spent.get(line)!, from: from.point, to: placed(jointPoint) }]),
        ];
      });
      return {
        changed: true,
        moved: whole.map(([from, to]) => Object.freeze([from, placed(to)] as const)),
        ends,
        connectors: edges.flat(),
        splits,
        passed: steps
          .filter(({ node, kept }) => kept.length > 0 && this.#graph.hasNode(node))
          .map(({ node }) => this.nodeSnapshot(node))
          .filter(({ type }) => type === 'intermediate'),
      };
    });
  }

  /** The chain ends of a plan that leave their nodes when it is applied at these offsets. */
  private planSteps(
    plan: ShiftPlan<N, E>,
    offsets: number | readonly number[],
    tolerance: number,
  ): StepOff[] {
    const missing = () =>
      new Error(
        'Plan edge does not exist; apply a plan to the graph state it was made from or a copy of it.',
      );
    const moving = new Set(
      plan.chains.flatMap(({ edges }) =>
        edges.map((edge) => {
          const key = this.edgeKey(edge);
          if (key === undefined) {
            throw missing();
          }
          return key;
        }),
      ),
    );
    const linesAt = (node: string): OutsideLine[] =>
      this.#graph
        .edges(node)
        .filter((edge) => !moving.has(edge))
        .map((edge) => {
          const far = this.#graph.opposite(node, edge);
          return { edge, far, farPoint: pointOf(this.#graph.getNodeAttributes(far)) };
        });
    const limits = shiftPlans.get(plan)!;

    return plan.nodes.flatMap(({ node, chains, motion }) => {
      const index = chains[0]!;
      const { nodes, normal } = plan.chains[index]!;
      const offset = typeof offsets === 'number' ? offsets : offsets[index]!;
      const isEnd = [nodes[0], nodes.at(-1)].some((end) => end?.key === node.key);

      if (!isEnd || chains.length > 1 || motion === 'corner' || offset === 0) {
        return [];
      }
      const sign = Math.sign(offset);
      const step = stepOff({
        node: this.getNodeKey(node.point),
        point: node.point,
        way: [normal[0] * sign, normal[1] * sign],
        distance: Math.abs(offset),
        slides: motion === 'slide',
        tolerance,
        limits,
        linesAt,
      });
      return step ? [step] : [];
    });
  }

  /**
   * Move chain ends off their nodes together with the whole-node moves, leaving the kept edges in
   * place under their own keys. Runs on a draft: the graph is inconsistent between the steps.
   */
  private leaveNodes(
    steps: readonly StepOff[],
    whole: ReadonlyArray<readonly [Point2D, Point2D]>,
    options: ConflictOptions<N, E>,
  ): void {
    const targets = new Map(whole.map(([from, to]) => [this.getNodeKey(from), this.canonical(to)]));
    for (const { node, kept, to } of steps) {
      if (!kept.length) {
        targets.set(node, this.canonical(to));
      }
    }
    const back = emptyPlan<N, E>();
    const off = emptyPlan<N, E>();
    const keptEdges = new Set(steps.flatMap(({ kept }) => kept));
    for (const key of keptEdges) {
      const [source, target] = this.#graph.extremities(key).map((node) => {
        const point = targets.get(node);
        return point ? pointKey(point) : node;
      }) as [string, string];
      if (source !== target) {
        back.edges.push({ key, source, target, data: this.#graph.getEdgeAttributes(key).data });
      }
    }
    off.removeEdges = [
      ...keptEdges,
      ...steps.flatMap(({ spent }) => (spent === null ? [] : [spent])),
    ];
    for (const { node, kept } of steps) {
      if (kept.length) {
        const record = this.#graph.getNodeAttributes(node);
        back.nodes.set(node, { ...record });
        off.nodes.set(node, { ...record, data: this.newNodeData() });
      }
    }
    this.apply(off);
    this.move(
      [...whole, ...steps.map(({ node, to }) => [this.nodeSnapshot(node), to] as const)],
      options,
    );
    this.apply(back);
  }

  /**
   * Add a copy of straight chains where shiftEdges would move them, leaving the originals in
   * place: one transaction and one revision. Copy nodes land where the plan moves the chain nodes,
   * and the copy is noded into the network as addPolyline nodes a stroke within `tolerance`, so a
   * copy end that lands on an outside line splits it there. Where a copy's chain end slides
   * outward past the end of its outside line, that line is carried straight on to the copy end by a
   * new edge. `copyAttributes` and `extendAttributes` give their metadata, once per edge added. A plan's own options stand; the shift options are used only to plan from chains.
   * @throws Before mutation for invalid chains, plans, offsets, tolerance, callbacks or callback
   * results, for plan nodes missing from this graph, and when a contact rounds off its edge.
   */
  copyEdges(
    source: ShiftSource<N, E>,
    offsets: number | readonly number[],
    options: CopyEdgesOptions<N, E>,
  ): CopyEdgesResult<N, E> {
    return this.guarded(() => {
      if (options === null || typeof options !== 'object') {
        throw new TypeError('copyEdges options must be an object with a tolerance.');
      }
      if (typeof options.tolerance !== 'number') {
        throw new RangeError('tolerance must be a finite nonnegative number.');
      }
      validateTolerance(options.tolerance);
      const { copyAttributes, extendAttributes } = options;
      for (const [name, callback] of [
        ['copyAttributes', copyAttributes],
        ['extendAttributes', extendAttributes],
      ] as const) {
        if (callback !== undefined && typeof callback !== 'function') {
          throw new TypeError(`${name} must be a function; pass (edge, endpoints) => attributes.`);
        }
      }

      const plan = this.resolvePlan(source, options);
      const keyOf = (node: SpatialNode<N>) => this.getNodeKey(node.point);
      const landing = new Map(plan.nodes.map(({ node }) => [keyOf(node), node.point]));
      for (const [from, to] of plan.movesAt(offsets)) {
        this.canonical(to);
        landing.set(this.getNodeKey(from), to);
      }
      for (const { node } of plan.nodes) {
        if (!this.#graph.hasNode(keyOf(node))) {
          throw new Error(
            'Plan node does not exist; apply a plan to the graph state it was made from or a copy of it.',
          );
        }
      }

      const copies: PolylineStroke<E>[] = plan.chains.map(({ edges, nodes }) => ({
        points: nodes.map((node) => landing.get(keyOf(node))!),
        closed: false,
        attributes: (endpoints, run) =>
          copyAttributes ? copyAttributes(edges[run]!, endpoints) : (edges[run]!.attributes as E),
        reversed: (run) => edges[run]!.source.key !== nodes[run]!.key,
      }));

      // Carry an outside line straight on where a chain end slides outward past the line's end.
      const tolerance = Math.max(options.tolerance, this.positionTolerance);
      const extensions: PolylineStroke<E>[] = [];
      const carried = new Set<string>();
      for (const { nodes } of plan.chains) {
        for (const end of [nodes[0]!, nodes.at(-1)!]) {
          const entry = plan.nodes.find(({ node }) => node.key === end.key)!;
          const to = landing.get(keyOf(end))!;
          const line = entry.along[0];
          if (
            entry.motion !== 'slide' ||
            !line ||
            carried.has(end.key) ||
            distance(end.point, to) <= tolerance ||
            entry.along.some((edge) => along(end.point, edge.otherEnd(end)!.point, to) > 0)
          ) {
            continue;
          }
          carried.add(end.key);
          const forward = line.target.key === end.key;
          extensions.push({
            points: [end.point, to],
            closed: false,
            attributes: (endpoints) =>
              extendAttributes ? extendAttributes(line, endpoints) : (line.attributes as E),
            reversed: () => !forward,
          });
        }
      }

      const result = this.polyline([...copies, ...extensions], options.tolerance);
      return {
        edges: result.edges.slice(0, copies.length).flat(),
        extensions: result.edges.slice(copies.length).flat(),
        splits: result.splits,
        joins: result.joins,
        collapsed: result.collapsed,
      };
    });
  }

  /**
   * Indexed exact nearest eligible node; null when none remain. Exclusions accept coordinates
   * or snapshots and resolve against this graph's precision; absent nodes are ignored.
   * Equal-distance ties follow insertion order. Pass scan to compare the reference algorithm.
   * @throws For invalid query coordinates or exclusion inputs.
   */
  findNearestNode(point: Point2D, options: NearestNodeOptions<N> = {}): SpatialNode<N> | null {
    canonicalPoint(point, null);
    if (options.excludeNodes !== undefined && !Array.isArray(options.excludeNodes)) {
      throw new TypeError('excludeNodes must be an array of coordinates or node snapshots.');
    }
    const excluded = new Set(options.excludeNodes?.map((node) => this.keyOf(node)));

    const evaluate = (key: string) => distance(point, pointOf(this.#graph.getNodeAttributes(key)));

    const key = options.scan
      ? nearestKey(
          this.#graph.nodes().filter((key) => !excluded.has(key)),
          evaluate,
        )
      : this.#nodeIndex.nearestPoint(point, evaluate, excluded);
    return key === null ? null : this.nodeSnapshot(key);
  }

  /**
   * Indexed exact nearest eligible segment/projection; null when no edge passes every option.
   * Geometry is never snapped to the grid. Exclusions accept coordinates or snapshots, resolve
   * against this graph's precision and ignore absent entries. maxDistance is inclusive.
   * endpointTolerance rejects projections at or within that distance of either endpoint.
   * filter receives snapshots under the callback guard. Equal-distance ties follow insertion order.
   * Pass scan to compare the reference algorithm with the same options.
   * @throws For invalid coordinates/options, filter failure, or mutation inside filter.
   */
  findNearestEdge(
    point: Point2D,
    options: NearestEdgeOptions<N, E> = {},
  ): NearestEdgeResult<N, E> | null {
    canonicalPoint(point, null);
    const maxDistance = nonnegativeOption(options.maxDistance, 'maxDistance', Infinity);
    const endpointTolerance = nonnegativeOption(
      options.endpointTolerance,
      'endpointTolerance',
      null,
    );
    const filter = options.filter;
    if (filter !== undefined && typeof filter !== 'function') {
      throw new TypeError('filter must be a function; pass (edge) => boolean.');
    }
    for (const name of ['excludeNodes', 'excludeEdges'] as const) {
      if (options[name] !== undefined && !Array.isArray(options[name])) {
        throw new TypeError(`${name} must be an array of coordinates or snapshots.`);
      }
    }
    const excludedNodes = new Set(options.excludeNodes?.map((node) => this.keyOf(node)));
    const excludedEdges = new Set<string | undefined>(
      options.excludeEdges?.map((edge) => this.edgeKey(edge)),
    );

    const evaluate = (key: string) => projectPoint(point, this.segment(key)).distance;
    const accept = (key: string): boolean => {
      if (excludedEdges.has(key)) {
        return false;
      }
      const [source, target] = this.#graph.extremities(key);
      if (excludedNodes.has(source) || excludedNodes.has(target)) {
        return false;
      }
      if (endpointTolerance !== null) {
        const segment = this.segment(key);
        const projected = projectPoint(point, segment).point;
        if (
          distance(projected, segment[0]) <= endpointTolerance ||
          distance(projected, segment[1]) <= endpointTolerance
        ) {
          return false;
        }
      }
      return filter === undefined || Boolean(this.callback(() => filter(this.edgeSnapshot(key))));
    };

    const key = options.scan
      ? nearestKey(this.#graph.edges(), evaluate, accept, maxDistance)
      : this.#edgeIndex.nearest(point, evaluate, accept, maxDistance);
    if (key === null) {
      return null;
    }

    const projection = projectPoint(point, this.segment(key));
    return { edge: this.edgeSnapshot(key), ...projection, point: freezePoint(projection.point) };
  }

  /**
   * Where a point would snap, without changing the graph; moveNode with snapTolerance uses the
   * same rules. The nearest node within `tolerance` wins; else the nearest edge within it, unless
   * its projection lies within `tolerance` of an endpoint, which counts as a node hit on the
   * nearer endpoint. An edge hit reports the canonical point where a split would place the node,
   * its parameter `t` along `edge.endpoints`, and the distance to it. `excludeNodes` also skips
   * edges incident to those nodes. Tolerances below positionTolerance use positionTolerance.
   * Returns null when nothing is within reach.
   * @throws For invalid coordinates/options, or when an edge point rounds farther than the
   * tolerance off its edge on a quantized graph.
   */
  snapPoint(point: Point2D, options: SnapPointOptions<N>): SnapResult<N, E> | null {
    canonicalPoint(point, null);
    if (options === null || typeof options !== 'object') {
      throw new TypeError('snapPoint options must be an object with a tolerance.');
    }
    if (typeof options.tolerance !== 'number') {
      throw new RangeError('tolerance must be a finite nonnegative number.');
    }
    validateTolerance(options.tolerance);
    if (options.excludeNodes !== undefined && !Array.isArray(options.excludeNodes)) {
      throw new TypeError('excludeNodes must be an array of coordinates or node snapshots.');
    }

    const excluded = new Set(options.excludeNodes?.map((node) => this.keyOf(node)));
    const hit = this.snap(point, options.tolerance, excluded);

    if (hit === null) {
      return null;
    }
    if (hit.kind === 'node') {
      return Object.freeze({
        kind: 'node',
        node: this.nodeSnapshot(hit.key),
        distance: hit.distance,
      });
    }
    return Object.freeze({
      kind: 'edge',
      edge: this.edgeSnapshot(hit.key),
      point: hit.point,
      t: hit.t,
      distance: hit.distance,
    });
  }

  private snap(
    point: Point2D,
    requested: number,
    excluded: ReadonlySet<string>,
  ):
    | { kind: 'node'; key: string; distance: number }
    | { kind: 'edge'; key: string; point: Point2D; t: number; distance: number }
    | null {
    const tolerance = Math.max(requested, this.positionTolerance);
    const nodeAt = (key: string) => {
      const found = distance(point, pointOf(this.#graph.getNodeAttributes(key)));
      return { kind: 'node' as const, key, distance: found };
    };

    const nearestNode = this.#nodeIndex.nearestPoint(
      point,
      (key) => distance(point, pointOf(this.#graph.getNodeAttributes(key))),
      excluded,
    );
    if (nearestNode !== null) {
      const hit = nodeAt(nearestNode);

      if (hit.distance <= tolerance) {
        return hit;
      }
    }

    const edge = this.#edgeIndex.nearest(
      point,
      (key) => projectPoint(point, this.segment(key)).distance,
      (key) => this.#graph.extremities(key).every((node) => !excluded.has(node)),
      tolerance,
    );
    if (edge === null) {
      return null;
    }

    const segment = this.segment(edge);
    const projected = projectPoint(point, segment).point;
    const [source, target] = this.#graph.extremities(edge) as [string, string];
    const ends = [
      { key: source, gap: distance(projected, segment[0]) },
      { key: target, gap: distance(projected, segment[1]) },
    ].filter(({ gap }) => gap <= tolerance);

    if (ends.length) {
      return nodeAt(ends.reduce((best, end) => (end.gap < best.gap ? end : best)).key);
    }

    const canonical = freezePoint(this.canonical(projected));
    const key = pointKey(canonical);

    if (this.#graph.hasNode(key)) {
      return excluded.has(key) ? null : nodeAt(key);
    }

    const placed = projectPoint(canonical, segment);
    if (placed.distance > tolerance) {
      throw new Error(
        'A snapped edge point rounds off its edge; increase the tolerance or coordinatePrecision.',
      );
    }
    return {
      kind: 'edge',
      key: edge,
      point: canonical,
      t: placed.t,
      distance: distance(point, canonical),
    };
  }

  /** Graphology DFS component snapshots, including isolated nodes; [] for an empty graph. */
  getConnectedComponents(): SpatialNode<N>[][] {
    return connectedComponents(this.#graph).map((keys) =>
      keys.map((key) => this.nodeSnapshot(key)),
    );
  }

  private traversalVisitor(callback: TraversalCallback<N>) {
    if (typeof callback !== 'function') {
      throw new TypeError('Traversal callback must be a function; pass (node, depth) => { ... }.');
    }

    return (key: string, _attributes: StoredNode<N>, depth: number) =>
      callback(this.nodeSnapshot(key), depth);
  }

  /**
   * Graphology BFS over all nodes, including isolated nodes; no visits for an empty graph.
   * Depth resets to zero at each traversal root. Returning true skips this node's expansion.
   * @throws For an invalid callback, callback failure, or mutation/nested traversal in callbacks.
   */
  bfs(callback: TraversalCallback<N>): void {
    this.guarded(() => graphologyBfs(this.#graph, this.traversalVisitor(callback)));
  }

  /**
   * Graphology BFS from a node at depth zero; no visits when the start node is missing.
   * Depth counts hops from the start. Returning true skips this node's expansion.
   * @throws For invalid coordinates/callbacks, callback failure, or mutation/nested traversal in callbacks.
   */
  bfsFromNode(node: NodeInput<N>, callback: TraversalCallback<N>): void {
    this.guarded(() => {
      const visit = this.traversalVisitor(callback);
      const key = this.keyOf(node);

      if (this.#graph.hasNode(key)) {
        graphologyBfsFromNode(this.#graph, key, visit);
      }
    });
  }

  /**
   * Graphology DFS over all nodes, including isolated nodes; no visits for an empty graph.
   * Depth is discovery depth, reset at each root. Returning true skips this node's expansion.
   * @throws For an invalid callback, callback failure, or mutation/nested traversal in callbacks.
   */
  dfs(callback: TraversalCallback<N>): void {
    this.guarded(() => graphologyDfs(this.#graph, this.traversalVisitor(callback)));
  }

  /**
   * Graphology DFS from a node at depth zero; no visits when the start node is missing.
   * Depth is discovery depth, not minimum hops. Returning true skips this node's expansion.
   * @throws For invalid coordinates/callbacks, callback failure, or mutation/nested traversal in callbacks.
   */
  dfsFromNode(node: NodeInput<N>, callback: TraversalCallback<N>): void {
    this.guarded(() => {
      const visit = this.traversalVisitor(callback);
      const key = this.keyOf(node);

      if (this.#graph.hasNode(key)) {
        graphologyDfsFromNode(this.#graph, key, visit);
      }
    });
  }

  private path(
    nodes: readonly string[],
    edges: readonly string[],
    cost?: number,
  ): SpatialPath<N, E> {
    const cache = new Map<string, SpatialNode<N>>();
    const snapshots = edges.map((key) => this.edgeSnapshot(key, cache));
    const length = snapshots.reduce((sum, edge) => sum + edge.length, 0);
    return {
      nodes: nodes.map((key) => this.nodeSnapshot(key, cache)),
      edges: snapshots,
      length,
      cost: cost ?? length,
      closed: nodes.length > 1 && nodes[0] === nodes.at(-1),
    };
  }

  /** Maximal chains and cycles covering each edge exactly once. */
  findPaths(): SpatialPath<N, E>[] {
    return decompose(this.#graph).map((path) => this.path(path.nodes, path.edges));
  }

  /**
   * Edge-once chains/cycles within an induced subset; degrees are measured within it.
   * @throws For invalid coordinates/options.
   */
  findTerminalPaths(subset?: readonly NodeInput<N>[]): SpatialPath<N, E>[] {
    const keys = subset && new Set(subset.map((node) => this.keyOf(node)));
    return decompose(this.#graph, keys).map((path) => this.path(path.nodes, path.edges));
  }

  /** Validated cost of every edge, its length by default; null for a closed edge. */
  private edgeCosts(
    costOf: PathOptions<N, E>['cost'],
    cache?: Map<string, SpatialNode<N>>,
  ): Map<string, number | null> {
    const costs = new Map<string, number | null>();

    for (const key of this.#graph.edges()) {
      const cost = costOf ? costOf(this.edgeSnapshot(key, cache)) : distance(...this.segment(key));
      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) {
        throw new RangeError('Edge cost must be finite and nonnegative, or null to close an edge.');
      }
      costs.set(key, cost);
    }

    return costs;
  }

  /**
   * Graphology Dijkstra or reopening A*. Missing/disconnected endpoints return null.
   * Uses private adjacency directly unless null-cost edges require a filtered copy.
   * @throws For invalid costs/heuristics, overflowing total cost or mutation from callbacks.
   */
  getShortestPath(
    a: NodeInput<N>,
    b: NodeInput<N>,
    options: PathOptions<N, E> = {},
  ): SpatialPath<N, E> | null {
    return this.guarded(() => {
      const start = this.keyOf(a);
      const goal = this.keyOf(b);
      const algorithm = options.algorithm ?? PathAlgorithm.Dijkstra;

      if (!this.#graph.hasNode(start) || !this.#graph.hasNode(goal)) {
        return null;
      }
      if (algorithm !== PathAlgorithm.Dijkstra && algorithm !== PathAlgorithm.AStar) {
        throw new Error('Unknown algorithm; choose PathAlgorithm.Dijkstra or PathAlgorithm.AStar.');
      }
      if (options.heuristic && algorithm !== PathAlgorithm.AStar) {
        throw new Error('A heuristic requires algorithm: PathAlgorithm.AStar.');
      }

      const costs = this.edgeCosts(options.cost);
      const heuristics = new Map<string, number>();
      const goalNode = this.nodeSnapshot(goal);

      for (const key of this.#graph.nodes()) {
        let heuristic = 0;

        if (algorithm === PathAlgorithm.AStar) {
          if (options.heuristic) {
            heuristic = options.heuristic(this.nodeSnapshot(key), goalNode);
          } else if (!options.cost) {
            heuristic = distance(pointOf(this.#graph.getNodeAttributes(key)), goalNode.point);
          }
        }

        if (!Number.isFinite(heuristic) || heuristic < 0 || (key === goal && heuristic !== 0)) {
          throw new RangeError(
            'Heuristic must be finite, nonnegative, and zero at the destination.',
          );
        }
        heuristics.set(key, heuristic);
      }

      const result = shortestPath(this.#graph, start, goal, costs, algorithm, heuristics);
      return result && this.path(result.nodes, result.edges, result.cost);
    });
  }

  /**
   * Cheapest path from every node to the nearest of many sources, found in one Dijkstra search.
   * `cost` works as in getShortestPath: edge length by default, null closes the edge. A source
   * given as `{ node, cost }` starts at that cost, so a source can also lead to a cheaper one.
   * Sources missing from the graph are ignored; a repeated one keeps its lowest cost. Equal costs
   * go to the source listed first, then to the path found first, which follows insertion order.
   * The result does not follow later edits; its lookups return null for unreachable nodes.
   * @throws For invalid coordinates or costs, an overflowing total cost, or mutation from callbacks.
   */
  getShortestPathTree(
    sources: readonly (NodeInput<N> | PathSource<N>)[],
    options: ShortestPathTreeOptions<N, E> = {},
  ): ShortestPathTree<N, E> {
    return this.guarded(() => {
      const starts = new Map<string, number>();

      for (const { node, cost = 0 } of nodeRecords<N, PathSource<N>>(sources, 'sources')) {
        const key = this.keyOf(node);

        if (cost !== null && (typeof cost !== 'number' || !(cost >= 0))) {
          throw new RangeError(
            'Starting cost must be nonnegative, or null or Infinity to leave the source out.',
          );
        }
        if (cost !== null && cost !== Infinity && this.#graph.hasNode(key)) {
          starts.set(key, Math.min(cost, starts.get(key) ?? Infinity));
        }
      }

      const cache = new Map<string, SpatialNode<N>>();
      const costs = this.edgeCosts(options.cost, cache);
      const entries = new Map<string, ShortestPathTreeEntry<N, E>>();

      for (const [key, step] of shortestPathTree(this.#graph, starts, costs)) {
        entries.set(
          key,
          Object.freeze({
            node: this.nodeSnapshot(key, cache),
            cost: step.cost,
            next: step.next === null ? null : this.nodeSnapshot(step.next, cache),
            edge: step.edge === null ? null : this.edgeSnapshot(step.edge, cache),
            source: this.nodeSnapshot(step.source, cache),
          }),
        );
      }

      return Object.freeze({
        entries: Object.freeze([...entries.values()]),
        get: (node: NodeInput<N>) => entries.get(this.keyOf(node)) ?? null,
        pathFrom: (node: NodeInput<N>) => {
          let entry = entries.get(this.keyOf(node));

          if (!entry) {
            return null;
          }

          const nodes = [entry.node];
          const edges: SpatialEdge<N, E>[] = [];
          let length = 0;
          let cost = 0;

          while (entry.next && entry.edge) {
            nodes.push(entry.next);
            edges.push(entry.edge);
            length += entry.edge.length;
            cost += costs.get(entry.edge.key)!;
            entry = entries.get(entry.next.key)!;
          }

          return { nodes, edges, length, cost, closed: false };
        },
      });
    });
  }

  /** Keys of the edges that `closed` leaves open, in graph order. */
  private openEdges(
    closed: ConnectivityOptions<N, E>['closed'],
    cache: Map<string, SpatialNode<N>>,
  ): string[] {
    if (closed === undefined) {
      return this.#graph.edges();
    }
    if (typeof closed !== 'function') {
      throw new TypeError('closed must be a function; pass (edge) => boolean.');
    }
    return this.#graph.edges().filter((key) => !closed(this.edgeSnapshot(key, cache)));
  }

  /**
   * Bridges: edges whose removal disconnects their component, in graph order; [] when every edge
   * is on a cycle. Covers all components in O(V+E). Edges for which `closed` returns true count
   * as absent: they are neither crossed nor returned.
   * @throws For an invalid or failing `closed`, or mutation inside it.
   */
  getBridges(options: ConnectivityOptions<N, E> = {}): SpatialEdge<N, E>[] {
    return this.guarded(() => {
      const cache = new Map<string, SpatialNode<N>>();
      const open = this.openEdges(options.closed, cache);
      return findBridges(this.#graph, open).map((key) => this.edgeSnapshot(key, cache));
    });
  }

  /** Ways per target in the graph; a repeated target keeps its largest. */
  private targetWays(targets: readonly (NodeInput<N> | TwoWayTarget<N>)[]): Map<string, number> {
    const ways = new Map<string, number>();

    for (const { node, ways: count = 1 } of nodeRecords<N, TwoWayTarget<N>>(targets, 'targets')) {
      const key = this.keyOf(node);

      if (!Number.isInteger(count) || count < 0) {
        throw new RangeError('ways must be a nonnegative integer.');
      }
      if (this.#graph.hasNode(key)) {
        ways.set(key, Math.max(count, ways.get(key) ?? 0));
      }
    }

    return ways;
  }

  /**
   * Nodes and edges with two ways to the targets that share no edge, in O(V+E). Each target is
   * one way out, or `ways` of them when given as `{ node, ways }`. A loop back to a single
   * one-way target is therefore no second way: two targets are needed, or one with `ways` of 2 or
   * more, which is itself two-way along with every loop through it. An edge qualifies when it is
   * open and both its ends qualify. Targets missing from the graph are
   * ignored; one listed more than once counts once, with its largest `ways`. Without targets the
   * result is empty. The result does not follow later edits.
   * @throws For invalid coordinates or `ways`, an invalid or failing `closed`, or mutation inside it.
   */
  getTwoWayReach(
    targets: readonly (NodeInput<N> | TwoWayTarget<N>)[],
    options: ConnectivityOptions<N, E> = {},
  ): TwoWayReach<N, E> {
    return this.guarded(() => {
      const ways = this.targetWays(targets);
      const cache = new Map<string, SpatialNode<N>>();
      const open = this.openEdges(options.closed, cache);
      const nodes = twoWayNodes(this.#graph, open, ways);
      const edges = new Map<string, SpatialEdge<N, E>>();

      for (const key of open) {
        const [source, target] = this.#graph.extremities(key);
        if (nodes.has(source) && nodes.has(target)) {
          edges.set(pairKey(source, target), this.edgeSnapshot(key, cache));
        }
      }

      return Object.freeze({
        nodes: Object.freeze(
          this.#graph
            .nodes()
            .filter((key) => nodes.has(key))
            .map((key) => this.nodeSnapshot(key, cache)),
        ),
        edges: Object.freeze([...edges.values()]),
        hasNode: (node: NodeInput<N>) => nodes.has(this.keyOf(node)),
        hasEdge: (edge: EdgeInput<N, E>) => {
          const [a, b] = this.segmentOf(edge);
          return edges.has(pairKey(this.getNodeKey(a), this.getNodeKey(b)));
        },
      });
    });
  }

  /**
   * Dead ends: connected groups of open edges that reach a target but have only one way out, as
   * getTwoWayReach decides with the same `targets` and `closed`. Groups that meet only at a
   * two-way node are separate. Each has one `opening`, the two-way node it hangs from. Where no
   * node is two-way, because the only target there is a one-way one, all edges connected to
   * that target form one dead end that opens at the target, with `secondWay: false`.
   *
   * Tips are every closed end (a node with one open edge, other than the opening), deepest first.
   * If the point farthest from the opening is deeper than all of them by more than
   * positionTolerance, it lies on a loop with one way in, possibly inside an edge, and comes
   * first with kind 'loop'. Distances are edge lengths. Equal tips and the dead ends themselves
   * follow graph order. Edges cut off from every target are left out, and targets missing from
   * the graph are ignored; [] when there is no dead end. The graph is not changed.
   * @throws For invalid coordinates or `ways`, an invalid or failing `closed`, or mutation inside it.
   */
  getDeadEnds(
    targets: readonly (NodeInput<N> | TwoWayTarget<N>)[],
    options: ConnectivityOptions<N, E> = {},
  ): DeadEnd<N, E>[] {
    return this.guarded(() => {
      const ways = this.targetWays(targets);
      const cache = new Map<string, SpatialNode<N>>();
      const open = this.openEdges(options.closed, cache);
      const twoWay = twoWayNodes(this.#graph, open, ways);

      // Search only one-way edges. A target that is not two-way is alone in its component.
      const lengths = new Map<string, number | null>(this.#graph.edges().map((key) => [key, null]));
      const oneWay = open.filter((key) =>
        this.#graph.extremities(key).some((node) => !twoWay.has(node)),
      );
      for (const key of oneWay) {
        lengths.set(key, distance(...this.segment(key)));
      }
      const starts = new Map([...twoWay].map((key) => [key, 0]));
      for (const [key, count] of ways) {
        if (count > 0) {
          starts.set(key, 0);
        }
      }
      const steps = shortestPathTree(this.#graph, starts, lengths);
      const reached = oneWay.filter((key) => steps.has(this.#graph.source(key)));

      return edgeGroups(this.#graph, reached, twoWay).map((keys) => {
        const tips = deadEndTips(this.#graph, keys, steps, lengths, this.positionTolerance);
        const inside = this.#graph.extremities(keys[0]!).find((node) => !twoWay.has(node))!;
        const opening = steps.get(inside)!.source;
        return Object.freeze({
          opening: this.nodeSnapshot(opening, cache),
          secondWay: twoWay.has(opening),
          edges: Object.freeze(keys.map((key) => this.edgeSnapshot(key, cache))),
          tips: Object.freeze(tips.map((tip) => this.deadEndTip(tip, steps, cache))),
        });
      });
    });
  }

  /** Follow a tip's walk back; both ways back from inside an edge are equally long. */
  private deadEndTip(
    tip: KeyTip,
    steps: ReadonlyMap<string, TreeStep>,
    cache: Map<string, SpatialNode<N>>,
  ): DeadEndTip<N, E> {
    const points: Point2D[] = [];
    const edges: SpatialEdge<N, E>[] = [];
    let key = tip.node;

    if (key === null) {
      const edge = this.edgeSnapshot(tip.edge, cache);
      points.push(freezePoint(interpolate(edge.endpoints, tip.offset / edge.length)));
      edges.push(edge);
      key = edge.source.key;
    }

    while (key !== null) {
      const step: TreeStep = steps.get(key)!;
      points.push(this.nodeSnapshot(key, cache).point);
      if (step.edge !== null) {
        edges.push(this.edgeSnapshot(step.edge, cache));
      }
      key = step.next;
    }

    return Object.freeze({
      kind: tip.kind,
      point: points[0]!,
      node: tip.node === null ? null : this.nodeSnapshot(tip.node, cache),
      edge: edges[0]!,
      distance: tip.distance,
      points: Object.freeze(points),
      edges: Object.freeze(edges),
    });
  }

  /**
   * Length of a valid graph walk; null when a node/edge is absent, zero for an empty walk.
   * @throws For invalid coordinates/options.
   */
  getPathLength(nodes: readonly NodeInput<N>[]): number | null {
    const keys = nodes.map((node) => this.keyOf(node));

    if (keys.some((key) => !this.#graph.hasNode(key))) {
      return null;
    }

    let length = 0;

    for (let i = 1; i < keys.length; i++) {
      if (keys[i] === keys[i - 1]) {
        continue;
      }

      const edge = this.#graph.edge(keys[i - 1], keys[i]);

      if (edge === undefined) {
        return null;
      }
      length += distance(...this.segment(edge));
    }

    return length;
  }

  /** Longest edge in a snapshot path; null for no edges. */
  getLongestEdge(path: SpatialPath<N, E>): SpatialEdge<N, E> | null {
    return path.edges.reduce<SpatialEdge<N, E> | null>(
      (winner, edge) => (!winner || edge.length > winner.length ? edge : winner),
      null,
    );
  }

  /**
   * Whether any incident directions are orthogonal within tolerance; false when missing.
   * @throws For invalid tolerance.
   */
  hasOrthogonalEdges(node: NodeInput<N>, tolerance = 1e-7): boolean {
    validateAngle(tolerance);
    const current = this.getNode(node);

    if (!current) {
      return false;
    }

    const neighbors = this.getNeighbors(current);
    return neighbors.some((a, i) =>
      neighbors
        .slice(i + 1)
        .some(
          (b) =>
            Math.abs(
              angleDegrees(vector(current.point, a.point), vector(current.point, b.point)) - 90,
            ) <= tolerance,
        ),
    );
  }

  /** Current nodes with orthogonal incident directions. */
  getNodesWithOrthogonalEdges(tolerance = 1e-7): SpatialNode<N>[] {
    validateAngle(tolerance);
    return this.getNodes().filter((node) => this.hasOrthogonalEdges(node, tolerance));
  }

  /**
   * Neighbors ordered by counterclockwise turn from a direction vector; [] when missing.
   * @throws For invalid/zero direction.
   */
  getNeighborsByLeftTurn(node: NodeInput<N>, incoming: Vector2D): SpatialNode<N>[] {
    validateDirection(incoming);
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return [];
    }

    return leftTurnNeighbors(this.#graph, key, incoming, this.storedPoint).map((neighbor) =>
      this.nodeSnapshot(neighbor),
    );
  }

  /**
   * Incident edges ordered like getNeighborsByLeftTurn, by the far endpoint's
   * counterclockwise turn from a direction vector; [] when missing.
   * @throws For invalid/zero direction or invalid coordinates/options.
   */
  getEdgesByLeftTurn(node: NodeInput<N>, incoming: Vector2D): SpatialEdge<N, E>[] {
    validateDirection(incoming);
    const key = this.keyOf(node);

    if (!this.#graph.hasNode(key)) {
      return [];
    }

    const cache = new Map<string, SpatialNode<N>>();
    return leftTurnNeighbors(this.#graph, key, incoming, this.storedPoint).map((neighbor) =>
      this.edgeSnapshot(this.#graph.edge(key, neighbor)!, cache),
    );
  }

  private storedPoint = (key: string): Point2D => pointOf(this.#graph.getNodeAttributes(key));

  /**
   * Depth-first walk visiting each edge once, taking the first unvisited edge in
   * `getNeighborsByLeftTurn` order at every node. Components follow `getConnectedComponents()`;
   * each starts at `options.start` when it is in that component, otherwise at its first node.
   * The first turn is measured from `options.heading` (default `[1, 0]`), later turns from the
   * walking direction. Returning true stops expansion past `to`; edges reachable only through it
   * are not visited. No visits for a graph without edges.
   * @throws For an invalid callback, start or zero heading, callback failure, or mutation/nested
   * traversal in callbacks.
   */
  walkEdges(callback: WalkEdgesCallback<N, E>, options: WalkEdgesOptions<N> = {}): void {
    this.guarded(() => {
      if (typeof callback !== 'function') {
        throw new TypeError(
          'Walk callback must be a function; pass (edge, from, to, depth) => { ... }.',
        );
      }
      const heading = options.heading ?? [1, 0];
      validateDirection(heading);
      const start = options.start === undefined ? undefined : this.keyOf(options.start);
      const cache = new Map<string, SpatialNode<N>>();
      const visited = new Set<string>();
      const visit = (edge: string, from: string, to: string, depth: number) =>
        callback(
          this.edgeSnapshot(edge, cache),
          this.nodeSnapshot(from, cache),
          this.nodeSnapshot(to, cache),
          depth,
        );

      for (const component of connectedComponents(this.#graph)) {
        const root = start !== undefined && component.includes(start) ? start : component[0]!;
        walkLeftTurn(this.#graph, root, heading, visited, this.storedPoint, visit);
      }
    });
  }

  /**
   * Nonmutating geometric route between nearest projections; null if empty, disconnected, or beyond
   * maxSnapDistance. Searches a temporary Graphology copy with exact projection nodes.
   * @throws For invalid coordinates/options.
   */
  route(
    fromPoint: Point2D,
    toPoint: Point2D,
    options: {
      maxSnapDistance?: number;
    } = {},
  ): RouteResult<N, E> | null {
    return this.guarded(() => {
      const maximum = options.maxSnapDistance ?? Infinity;

      if (Number.isNaN(maximum) || maximum < 0) {
        throw new RangeError('maxSnapDistance must be nonnegative.');
      }

      const from = this.findNearestEdge(fromPoint);
      const to = this.findNearestEdge(toPoint);

      if (!from || !to || from.distance > maximum || to.distance > maximum) {
        return null;
      }

      const query = this.#graph.copy();
      const costs = new Map(query.edges().map((key) => [key, distance(...this.segment(key))]));
      const virtualEdgeAttributes = query.getEdgeAttributes(from.edge.key);

      const link = (a: string, b: string, cost: number): void => {
        const existing = query.edge(a, b);
        const key = existing ?? query.addUndirectedEdge(a, b, virtualEdgeAttributes);
        costs.set(key, Math.min(cost, costs.get(key) ?? Infinity));
      };

      const attach = (projection: NearestEdgeResult<N, E>, virtual: string): string => {
        const edge = projection.edge;

        if (projection.t === 0) {
          return edge.source.key;
        }
        if (projection.t === 1) {
          return edge.target.key;
        }

        const source = query.getNodeAttributes(edge.source.key);
        query.addNode(virtual, { ...source, x: projection.point[0], y: projection.point[1] });
        link(virtual, edge.source.key, projection.t * edge.length);
        link(virtual, edge.target.key, (1 - projection.t) * edge.length);
        return virtual;
      };

      const start = attach(from, VIRTUAL_SOURCE_KEY);
      const goal = attach(to, VIRTUAL_TARGET_KEY);

      if (from.edge.equals(to.edge) && start !== goal) {
        link(start, goal, distance(from.point, to.point));
      }

      const result = shortestPath(query, start, goal, costs);

      if (!result) {
        return null;
      }

      return {
        from,
        to,
        points: Object.freeze(
          result.nodes.map((key) => freezePoint(pointOf(query.getNodeAttributes(key)))),
        ),
        length: result.cost,
        cost: result.cost,
      };
    });
  }

  /**
   * Split crossings/T-junctions and overlaps atomically. Unrepresentable grid intersections return
   * unresolved points without mutation.
   * Candidate bounds include positionTolerance; geometry is checked before planning cuts.
   */
  planarize(options: ConflictOptions<N, E> = {}): PlanarizeResult {
    return this.guarded(() => {
      const keys = this.#graph.edges();
      const cuts = new Map(keys.map((key) => [key, [...this.segment(key)] as Point2D[]]));
      const unresolved: Point2D[] = [];
      const seen = new Set<string>();
      const intersectionPoints = new Set<string>();
      let overlaps = 0;

      for (const first of keys) {
        for (const second of this.#edgeIndex.search(
          bounds(this.segment(first), this.positionTolerance),
        )) {
          if (first === second) {
            continue;
          }

          const pair = pairKey(first, second);

          if (seen.has(pair)) {
            continue;
          }
          seen.add(pair);
          const result = intersectSegments(
            this.segment(first),
            this.segment(second),
            this.positionTolerance,
          );
          if (result.type === 'none') {
            continue;
          }
          if (result.type === 'overlap') {
            overlaps++;
          }
          for (const point of result.type === 'point' ? [result.point] : result.endpoints) {
            const canonical = this.canonical(point);

            if (
              [first, second].some(
                (key) =>
                  projectPoint(canonical, this.segment(key)).distance > this.positionTolerance,
              )
            ) {
              unresolved.push(freezePoint(point));
              continue;
            }
            intersectionPoints.add(pointKey(canonical));
            cuts.get(first)!.push(canonical);
            cuts.get(second)!.push(canonical);
          }
        }
      }
      if (unresolved.length) {
        return { changed: false, intersections: intersectionPoints.size, overlaps, unresolved };
      }
      for (const key of keys) {
        const unique = new Map(cuts.get(key)!.map((point) => [pointKey(point), point]));
        cuts.set(
          key,
          [...unique.values()].sort(
            (a, b) => projectPoint(a, this.segment(key)).t - projectPoint(b, this.segment(key)).t,
          ),
        );
      }
      if (![...cuts.values()].some((points) => points.length > 2) && !overlaps) {
        return {
          changed: false,
          intersections: intersectionPoints.size,
          overlaps: 0,
          unresolved: [],
        };
      }

      const plan = emptyPlan<N, E>();
      plan.removeEdges = keys;
      const pieces = new Map<
        string,
        {
          key?: string;
          source: string;
          target: string;
          data: E;
        }
      >();
      for (const key of keys.sort((a, b) =>
        compareKeys(pairKey(...this.#graph.extremities(a)), pairKey(...this.#graph.extremities(b))),
      )) {
        const points = cuts.get(key)!;

        for (const point of points) {
          const node = pointKey(point);

          if (!this.#graph.hasNode(node) && !plan.nodes.has(node)) {
            plan.nodes.set(node, { x: point[0], y: point[1], data: this.newNodeData() });
          }
        }
        for (let i = 1; i < points.length; i++) {
          const source = pointKey(points[i - 1]!);
          const target = pointKey(points[i]!);

          if (source === target) {
            continue;
          }
          validateSegment([points[i - 1]!, points[i]!]);
          const pair = pairKey(source, target);
          const winner = pieces.get(pair);
          const data = this.cloneEdge(this.#graph.getEdgeAttributes(key).data);
          pieces.set(
            pair,
            winner
              ? { ...winner, data: mergeData(winner.data, data, options.mergeEdgeAttributes) }
              : { key: points.length === 2 ? key : undefined, source, target, data },
          );
        }
      }
      plan.edges = [...pieces.values()];
      this.apply(plan);
      return { changed: true, intersections: intersectionPoints.size, overlaps, unresolved: [] };
    });
  }

  /**
   * Merge transitive within-tolerance clusters into the smallest canonical key; displacement may
   * exceed tolerance.
   */
  mergeNearbyNodes(tolerance: number, options: ConflictOptions<N, E> = {}): NearbyMergeResult {
    return this.guarded(() => {
      validateTolerance(tolerance);
      const keys = this.#graph.nodes();
      const parent = new Map(keys.map((key) => [key, key]));

      const root = (key: string): string => {
        let cursor = key;

        while (parent.get(cursor) !== cursor) {
          cursor = parent.get(cursor)!;
        }

        return cursor;
      };

      for (const key of keys) {
        const p = pointOf(this.#graph.getNodeAttributes(key));

        for (const other of this.#nodeIndex.search({
          minX: p[0] - tolerance,
          minY: p[1] - tolerance,
          maxX: p[0] + tolerance,
          maxY: p[1] + tolerance,
        })) {
          if (distance(p, pointOf(this.#graph.getNodeAttributes(other))) <= tolerance) {
            const a = root(key);
            const b = root(other);
            parent.set(a < b ? b : a, a < b ? a : b);
          }
        }
      }

      const groups = new Map<string, string[]>();

      for (const key of keys) {
        const representative = root(key);
        const group = groups.get(representative) ?? [];
        group.push(key);
        groups.set(representative, group);
      }

      const clusters = [...groups.values()]
        .filter((group) => group.length > 1)
        .map((group) => group.sort());
      const moves = new Map<string, Point2D>();
      let maxDisplacement = 0;

      for (const group of clusters) {
        const point = pointOf(this.#graph.getNodeAttributes(group[0]!));

        for (const key of group.slice(1)) {
          moves.set(key, point);
          maxDisplacement = Math.max(
            maxDisplacement,
            distance(point, pointOf(this.#graph.getNodeAttributes(key))),
          );
        }
      }

      const { plan, report } = planMoves(this.#graph, moves, options);
      this.apply(plan);
      return { ...report, clusters, maxDisplacement };
    });
  }

  /** Copied graph metadata; nested values follow the shallow-copy convention. */
  getGraphAttributes(): Readonly<Record<string, unknown>> {
    return Object.freeze(copyData(this.#graph.getAttributes()));
  }

  /** A graph metadata value; undefined when absent. */
  getGraphAttribute(name: string): unknown {
    return this.#graph.getAttribute(name);
  }

  /** Set graph metadata, preserving spatial storage invariants. */
  setGraphAttribute(name: string, value: unknown): void {
    this.guarded(() => {
      this.#graph.replaceAttributes({ ...this.#graph.getAttributes(), [name]: value });
      this.currentRevision++;
    });
  }

  /** Replace graph metadata with a copied dictionary. */
  replaceGraphAttributes(attributes: Record<string, unknown>): void {
    this.guarded(() => {
      this.#graph.replaceAttributes(copyData(attributes));
      this.currentRevision++;
    });
  }

  /** String label, or null for a missing/unlabeled node. */
  getNodeLabel(node: NodeInput<N>): string | null {
    const label = (this.getNodeAttributes(node) as Record<string, unknown> | null)?.label;
    return typeof label === 'string' ? label : null;
  }

  /** Set/remove a label on an existing node; false when absent. */
  setNodeLabel(node: NodeInput<N>, label: LabelInput<N>): boolean {
    return this.guarded(() => {
      const key = this.keyOf(node);

      if (!this.#graph.hasNode(key)) {
        return false;
      }
      if (label !== null && typeof label !== 'string') {
        throw new TypeError('Label must be a string or null to remove it.');
      }

      const record = this.#graph.getNodeAttributes(key);
      const data = this.cloneNode(record.data) as N & {
        label?: string;
      };
      if (label === null) {
        delete data.label;
      } else {
        data.label = label;
      }
      this.#graph.replaceNodeAttributes(key, { ...record, data });
      this.currentRevision++;
      return true;
    });
  }

  /** String label, or null for a missing/unlabeled edge. */
  getEdgeLabel(edge: EdgeInput<N, E>): string | null {
    const label = (this.getEdgeAttributes(edge) as Record<string, unknown> | null)?.label;
    return typeof label === 'string' ? label : null;
  }

  /** Set/remove an existing edge's label; false when absent. */
  setEdgeLabel(edge: EdgeInput<N, E>, label: LabelInput<E>): boolean {
    return this.guarded(() => {
      const key = this.edgeKey(edge);

      if (key === undefined) {
        return false;
      }
      if (label !== null && typeof label !== 'string') {
        throw new TypeError('Label must be a string or null to remove it.');
      }

      const data = this.cloneEdge(this.#graph.getEdgeAttributes(key).data) as E & {
        label?: string;
      };
      if (label === null) {
        delete data.label;
      } else {
        data.label = label;
      }
      this.#graph.replaceEdgeAttributes(key, { data });
      this.currentRevision++;
      return true;
    });
  }

  private emptyGraph(): SpatialGraph<N, E> {
    return new SpatialGraph<N, E>(...([this.config] as ConstructorArgs<N, E>));
  }

  private cloneGraph(mode: 'all' | 'nodes' | 'none'): SpatialGraph<N, E> {
    const graph = this.emptyGraph();
    const plan = emptyPlan<N, E>();
    graph.#graph.replaceAttributes(copyData(this.#graph.getAttributes()));
    if (mode !== 'none') {
      for (const key of this.#graph.nodes()) {
        const record = this.#graph.getNodeAttributes(key);
        plan.nodes.set(key, { ...record, data: this.cloneNode(record.data) });
      }
    }
    if (mode === 'all') {
      for (const key of this.#graph.edges()) {
        const [source, target] = this.#graph.extremities(key);
        plan.edges.push({
          key,
          source,
          target,
          data: this.cloneEdge(this.#graph.getEdgeAttributes(key).data),
        });
      }
    }
    graph.apply(plan);
    return graph;
  }

  /** Independent graph with the same options/metadata but no nodes or edges. */
  nullCopy(): SpatialGraph<N, E> {
    return this.guarded(() => this.cloneGraph('none'));
  }

  /** Independent graph containing the nodes/options/metadata, without edges. */
  emptyCopy(): SpatialGraph<N, E> {
    return this.guarded(() => this.cloneGraph('nodes'));
  }

  /**
   * Independent graph preserving keys, options and metadata (shallow unless clone hooks are
   * configured).
   */
  copy(): SpatialGraph<N, E> {
    return this.guarded(() => this.cloneGraph('all'));
  }

  /** Edge-filtered subgraph preserving metadata/policy; optionally retain isolated nodes. */
  getSubgraph(
    predicate: (edge: SpatialEdge<N, E>) => boolean,
    options: {
      includeIsolated?: boolean;
    } = {},
  ): SpatialGraph<N, E> {
    return this.guarded(() => {
      const graph = this.cloneGraph('none');
      const plan = emptyPlan<N, E>();

      for (const key of this.#graph.edges()) {
        if (predicate(this.edgeSnapshot(key))) {
          const [source, target] = this.#graph.extremities(key);

          for (const node of [source, target]) {
            const record = this.#graph.getNodeAttributes(node);
            plan.nodes.set(node, { ...record, data: this.cloneNode(record.data) });
          }
          plan.edges.push({
            key,
            source,
            target,
            data: this.cloneEdge(this.#graph.getEdgeAttributes(key).data),
          });
        }
      }
      if (options.includeIsolated) {
        for (const key of this.#graph.nodes()) {
          if (this.#graph.degree(key) === 0) {
            const record = this.#graph.getNodeAttributes(key);
            plan.nodes.set(key, { ...record, data: this.cloneNode(record.data) });
          }
        }
      }
      graph.apply(plan);
      return graph;
    });
  }

  /**
   * Merge another graph; existing metadata wins.
   * @throws For differing policies unless renormalize is explicit.
   */
  union(
    other: SpatialGraph<N, E>,
    options: ConflictOptions<N, E> & {
      renormalize?: boolean;
    } = {},
  ): MutationReport {
    return this.guarded(() => this.mergeGraph(other, options));
  }

  private mergeGraph(
    other: SpatialGraph<N, E>,
    options: ConflictOptions<N, E> & {
      renormalize?: boolean;
    },
  ): MutationReport {
    if (
      !options.renormalize &&
      (other.coordinatePrecision !== this.coordinatePrecision ||
        other.positionTolerance !== this.positionTolerance ||
        other.straightAngleToleranceDeg !== this.straightAngleToleranceDeg)
    ) {
      throw new Error(
        'Graph policies differ; use matching options or union(other, {renormalize: true}).',
      );
    }

    const plan = emptyPlan<N, E>();
    const report: MutationReport = {
      changed: false,
      moved: [],
      mergedNodes: 0,
      collapsedEdges: 0,
      mergedEdges: 0,
    };
    for (const node of other.getNodes().sort((a, b) => compareKeys(a.key, b.key))) {
      const point = this.canonical(node.point);
      const key = pointKey(point);
      const incoming = this.cloneNode(node.attributes as N);
      const winner =
        plan.nodes.get(key) ??
        (this.#graph.hasNode(key) ? this.#graph.getNodeAttributes(key) : undefined);
      plan.nodes.set(key, {
        x: point[0],
        y: point[1],
        data: winner ? mergeData(winner.data, incoming, options.mergeNodeAttributes) : incoming,
      });
      if (winner) {
        report.mergedNodes++;
      }
    }

    const edges = new Map<
      string,
      {
        key?: string;
        source: string;
        target: string;
        data: E;
      }
    >();
    for (const edge of other
      .getEdges()
      .sort((a, b) =>
        compareKeys(pairKey(a.source.key, a.target.key), pairKey(b.source.key, b.target.key)),
      )) {
      const [source, target] = edge.endpoints.map((point) => this.getNodeKey(point)) as [
        string,
        string,
      ];
      if (source === target) {
        report.collapsedEdges++;
        continue;
      }
      validateSegment([pointOf(plan.nodes.get(source)!), pointOf(plan.nodes.get(target)!)]);
      const pair = pairKey(source, target);
      const incoming = this.cloneEdge(edge.attributes as E);
      const existing =
        this.#graph.hasNode(source) && this.#graph.hasNode(target)
          ? this.#graph.edge(source, target)
          : undefined;
      const winner =
        edges.get(pair) ??
        (existing === undefined
          ? undefined
          : { key: existing, source, target, data: this.#graph.getEdgeAttributes(existing).data });
      edges.set(
        pair,
        winner
          ? { ...winner, data: mergeData(winner.data, incoming, options.mergeEdgeAttributes) }
          : { source, target, data: incoming },
      );
      if (winner) {
        report.mergedEdges++;
      }
    }

    const currentAttributes = this.#graph.getAttributes();
    const attributes = {
      ...copyData(other.#graph.getAttributes()),
      ...copyData(currentAttributes),
    };
    const metadataChanged = Object.keys(attributes).some(
      (key) => !Object.hasOwn(currentAttributes, key),
    );
    plan.edges = [...edges.values()];
    this.apply(plan);
    this.#graph.replaceAttributes(attributes);
    report.changed = plan.nodes.size > 0 || plan.edges.length > 0 || metadataChanged;
    if (metadataChanged && !plan.nodes.size && !plan.edges.length) {
      this.currentRevision++;
    }

    return report;
  }

  /** Versioned spatial envelope. Metadata must be JSON-compatible for lossless JSON.stringify. */
  export(): SpatialGraphJSON<N, E> {
    return {
      schema: 'spatial-graph',
      version: 2,
      options: {
        coordinatePrecision: this.coordinatePrecision,
        positionTolerance: this.positionTolerance,
        straightAngleToleranceDeg: this.straightAngleToleranceDeg,
      },
      attributes: copyData(this.#graph.getAttributes()),
      nodes: this.#graph.nodes().map((key) => ({
        key,
        point: freezePoint(pointOf(this.#graph.getNodeAttributes(key))),
        attributes: this.cloneNode(this.#graph.getNodeAttributes(key).data),
      })),
      edges: this.#graph.edges().map((key) => ({
        key,
        source: this.#graph.source(key),
        target: this.#graph.target(key),
        attributes: this.cloneEdge(this.#graph.getEdgeAttributes(key).data),
      })),
    };
  }

  /**
   * Replace or merge a fully validated spatial envelope.
   * @throws Before mutation for invalid data/policy.
   */
  import(
    data: unknown,
    options: {
      merge?: boolean;
    } = {},
  ): void {
    this.guarded(() => {
      const decoded = decodeGraphJSON<N, E>(data);

      if (
        decoded.options.coordinatePrecision !== this.coordinatePrecision ||
        decoded.options.positionTolerance !== this.positionTolerance ||
        decoded.options.straightAngleToleranceDeg !== this.straightAngleToleranceDeg
      ) {
        throw new Error(
          'Serialized policy differs; use SpatialGraph.fromJSON to restore its policy.',
        );
      }

      const incoming = this.emptyGraph();
      incoming.load(decoded);
      if (options.merge) {
        this.mergeGraph(incoming, {});
        return;
      }
      this.#graph = incoming.#graph;
      this.#nodeIndex = incoming.#nodeIndex;
      this.#edgeIndex = incoming.#edgeIndex;
      this.currentRevision++;
    });
  }

  private load(data: SpatialGraphJSON<N, E>): void {
    const plan = emptyPlan<N, E>();

    for (const node of data.nodes) {
      plan.nodes.set(node.key, {
        x: node.point[0],
        y: node.point[1],
        data: this.cloneNode(node.attributes),
      });
    }
    for (const edge of data.edges) {
      plan.edges.push({
        key: edge.key,
        source: edge.source,
        target: edge.target,
        data: this.cloneEdge(edge.attributes),
      });
    }
    this.apply(plan);
    this.#graph.replaceAttributes(copyData(data.attributes));
  }

  /**
   * Restore a validated detached graph with its serialized coordinate policy.
   * Metadata types default to NodeAttributes/EdgeAttributes; specify custom types explicitly.
   */
  static fromJSON<N extends object = NodeAttributes, E extends object = EdgeAttributes>(
    data: unknown,
    ...args: ConstructorArgs<NoInfer<N>, NoInfer<E>>
  ): SpatialGraph<N, E> {
    const decoded = decodeGraphJSON<N, E>(data);
    const graph = new SpatialGraph<N, E>(
      ...([{ ...args[0], ...decoded.options }] as ConstructorArgs<N, E>),
    );
    graph.load(decoded);
    return graph;
  }

  /**
   * Import a legacy coordinate-keyed Graphology export with explicit precision; preserves user
   * weight as data.
   */
  static fromLegacyJSON(
    data: unknown,
    options: {
      coordinatePrecision: number | null;
      positionTolerance?: number;
    },
  ) {
    const decoded = decodeLegacyJSON(data, options);
    return { graph: SpatialGraph.fromJSON(decoded.data), report: decoded.report };
  }

  /** Detached Graphology graph with top-level geometry and nested data. */
  toGraphology(): AbstractGraph<
    {
      x: number;
      y: number;
      data: N;
    },
    {
      length: number;
      data: E;
    }
  > {
    return detachedGraphology(this.#graph, this.cloneNode, this.cloneEdge);
  }

  /**
   * Validate/import a detached Graphology adapter. Directed, multi, loops, and inconsistent
   * geometry throw.
   * Metadata types default to NodeAttributes/EdgeAttributes; specify custom types explicitly.
   */
  static fromGraphology<N extends object = NodeAttributes, E extends object = EdgeAttributes>(
    graph: AbstractGraph,
    ...args: GraphologyImportArgs<NoInfer<N>, NoInfer<E>>
  ): SpatialGraph<N, E> {
    const config = args[0] ?? {};
    return SpatialGraph.fromJSON<N, E>(
      decodeGraphology<N, E>(graph, config),
      ...(args as ConstructorArgs<N, E>),
    );
  }

  /** Independent Flatten points; empty for no nodes. */
  getFlattenPoints(): Point[] {
    return this.getNodePoints().map((point) => new Point(...point));
  }

  /** Independent Flatten segments; empty for no edges. */
  getFlattenSegments(): Segment[] {
    return this.getEdgeSegments().map(([a, b]) => new Segment(new Point(...a), new Point(...b)));
  }

  /** Explicit Flatten segment insertion. @throws For arcs/unsupported shapes before mutation. */
  addFlattenSegment(shape: Segment, ...args: AttributeArgs<E>): EdgeInsertResult<N, E> {
    return this.addEdges(flattenSegments([{ shape, attributes: (args[0] ?? {}) as E }]))
      .results[0]!;
  }

  /** Explicit Flatten batch adapter; rejects unsupported shapes atomically. */
  addFlattenSegments(
    records: readonly {
      shape: unknown;
      attributes: E;
    }[],
  ): BatchInsertResult<N, E> {
    return this.addEdges(flattenSegments(records));
  }

  /** Explicit Flatten removal; false when absent. */
  removeFlattenSegment(segment: Segment): boolean {
    return this.removeEdge(flattenSegments([{ shape: segment, attributes: {} }])[0]!.endpoints);
  }

  /**
   * Per-edge LineStrings and isolated Points with user metadata. Cartesian length remains planar.
   */
  toGeoJSON(): GeoJSONCollection {
    return encodeGeoJSON(this.export());
  }

  /**
   * Import Point/LineString/MultiLineString features; unsupported/extra-dimensional geometry throws
   * atomically.
   */
  static fromGeoJSON(
    data: unknown,
    options: {
      coordinatePrecision?: number | null;
      dropExtraDimensions?: boolean;
      onReport?: (report: BatchInsertResult) => void;
    } = {},
  ): SpatialGraph {
    const decoded = decodeGeoJSON(data, options);
    const graph = new SpatialGraph({ coordinatePrecision: options.coordinatePrecision });
    const report = graph.addEdges(decoded.edges);

    for (const node of decoded.nodes) {
      graph.addNode(node.point, node.attributes);
    }
    options.onReport?.(report);
    return graph;
  }

  /** Build a proximity/visibility graph using a caller's rule on canonical coordinates. */
  static fromPoints(
    points: readonly Point2D[],
    options: {
      connect: (a: Point2D, b: Point2D) => boolean;
      coordinatePrecision?: number | null;
      edgeAttributes?: (a: Point2D, b: Point2D) => EdgeAttributes;
    },
  ): SpatialGraph {
    const graph = new SpatialGraph({ coordinatePrecision: options.coordinatePrecision });

    for (const point of points) {
      graph.addNode(point);
    }

    const canonical = graph.getNodePoints();
    const records: EdgeRecord[] = [];

    for (let i = 0; i < canonical.length; i++) {
      for (let j = i + 1; j < canonical.length; j++) {
        const a = canonical[i]!;
        const b = canonical[j]!;

        if (options.connect(a, b)) {
          records.push({ endpoints: [a, b], attributes: options.edgeAttributes?.(a, b) ?? {} });
        }
      }
    }
    graph.addEdges(records);
    return graph;
  }
}

function validateDirection(direction: Vector2D): void {
  canonicalPoint(direction, null);
  if (Math.hypot(...direction) === 0) {
    throw new Error('Incoming direction must be nonzero; pass a direction vector.');
  }
}
