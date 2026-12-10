import type { AbstractGraph } from 'graphology-types';
import type { StoredNode, StoredEdge } from '../internal/storage.js';
import type { Point2D, Vector2D } from '../types.js';

export interface KeyPath {
  nodes: string[];
  edges: string[];
}

/** Maximal degree-2 chains and pure cycles, each included edge visited once. */
export function decompose<N extends object, E extends object>(
  graph: AbstractGraph<StoredNode<N>, StoredEdge<E>>,
  subset?: Set<string>,
): KeyPath[] {
  const edges = graph
    .edges()
    .filter((key) => graph.extremities(key).every((node) => !subset || subset.has(node)));
  const adjacency = new Map<string, string[]>();
  for (const key of graph.nodes()) {
    if (!subset || subset.has(key)) {
      adjacency.set(key, []);
    }
  }
  for (const edge of edges) {
    for (const node of graph.extremities(edge)) {
      adjacency.get(node)!.push(edge);
    }
  }
  const used = new Set<string>();
  const result: KeyPath[] = [];

  const walk = (start: string, firstEdge: string) => {
    const path: KeyPath = { nodes: [start], edges: [] };
    let node = start;
    let edge: string | undefined = firstEdge;
    while (edge && !used.has(edge)) {
      used.add(edge);
      path.edges.push(edge);
      node = graph.opposite(node, edge);
      path.nodes.push(node);
      const incident = adjacency.get(node)!;
      if (incident.length !== 2) {
        break;
      }
      edge = incident.find((key) => !used.has(key));
    }
    result.push(path);
  };

  for (const [node, incident] of adjacency) {
    if (incident.length !== 2) {
      for (const edge of incident) {
        if (!used.has(edge)) {
          walk(node, edge);
        }
      }
    }
  }
  for (const edge of edges) {
    if (!used.has(edge)) {
      walk(graph.source(edge), edge);
    }
  }
  return result;
}

/**
 * Neighbor keys ordered by counterclockwise turn from an incoming direction.
 * Equal turns keep Graphology adjacency order.
 */
export function leftTurnNeighbors<N extends object, E extends object>(
  graph: AbstractGraph<StoredNode<N>, StoredEdge<E>>,
  key: string,
  incoming: Vector2D,
  pointOf: (key: string) => Point2D,
): string[] {
  const center = pointOf(key);
  const heading = Math.atan2(incoming[1], incoming[0]);
  const turn = (neighbor: string) => {
    const point = pointOf(neighbor);
    const angle = Math.atan2(point[1] - center[1], point[0] - center[0]);
    return (angle - heading + 2 * Math.PI) % (2 * Math.PI);
  };
  return graph
    .neighbors(key)
    .map((neighbor) => ({ neighbor, turn: turn(neighbor) }))
    .sort((a, b) => a.turn - b.turn)
    .map(({ neighbor }) => neighbor);
}

interface WalkFrame {
  key: string;
  neighbors: string[];
  next: number;
}

/**
 * Depth-first edge walk from a root, taking the first unvisited edge in left-turn order.
 * Each edge is visited at most once across calls sharing `visited`. A visitor returning true
 * stops expansion past the reached node.
 */
export function walkLeftTurn<N extends object, E extends object>(
  graph: AbstractGraph<StoredNode<N>, StoredEdge<E>>,
  root: string,
  heading: Vector2D,
  visited: Set<string>,
  pointOf: (key: string) => Point2D,
  visit: (edge: string, from: string, to: string, depth: number) => boolean | void,
): void {
  const frame = (key: string, incoming: Vector2D): WalkFrame => ({
    key,
    neighbors: leftTurnNeighbors(graph, key, incoming, pointOf),
    next: 0,
  });
  const stack: WalkFrame[] = [frame(root, heading)];

  while (stack.length > 0) {
    const current = stack.at(-1)!;
    let edge: string | undefined;
    let to: string | undefined;

    while (current.next < current.neighbors.length) {
      const neighbor = current.neighbors[current.next++]!;
      const key = graph.edge(current.key, neighbor)!;
      if (!visited.has(key)) {
        edge = key;
        to = neighbor;
        break;
      }
    }

    if (edge === undefined || to === undefined) {
      stack.pop();
      continue;
    }

    visited.add(edge);
    if (visit(edge, current.key, to, stack.length - 1) === true) {
      continue;
    }

    const from = pointOf(current.key);
    const target = pointOf(to);
    stack.push(frame(to, [target[0] - from[0], target[1] - from[1]]));
  }
}
