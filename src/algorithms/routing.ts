import type { AbstractGraph } from 'graphology-types';
import { astar, dijkstra, edgePathFromNodePath } from 'graphology-shortest-path';
import { MinHeap } from '../internal/heap.js';
import { PathAlgorithm } from '../types.js';

function assertFiniteCost(cost: number): void {
  if (!Number.isFinite(cost)) {
    throw new RangeError('Route cost overflowed; reduce edge costs or coordinate scale.');
  }
}

/** Delegate pathfinding to Graphology; adapt closed edges and validate the resulting cost. */
export function shortestPath(
  graph: AbstractGraph,
  start: string,
  goal: string,
  costs: ReadonlyMap<string, number | null>,
  algorithm: PathAlgorithm = PathAlgorithm.Dijkstra,
  heuristics: ReadonlyMap<string, number> = new Map(),
): { nodes: string[]; edges: string[]; cost: number } | null {
  // Graphology's weight getter coerces null to 1. Remove closed edges from a
  // copy rather than passing null through or mutating the original adjacency.
  const closedEdges = [...costs].filter(([, cost]) => cost === null).map(([edge]) => edge);
  const searchGraph = closedEdges.length > 0 ? graph.copy() : graph;

  for (const edge of closedEdges) {
    searchGraph.dropEdge(edge);
  }

  const getCost = (edge: string): number => costs.get(edge)!;
  const nodes: string[] | null =
    algorithm === PathAlgorithm.AStar
      ? astar.bidirectional(searchGraph, start, goal, getCost, (node) => heuristics.get(node) ?? 0)
      : dijkstra.bidirectional(searchGraph, start, goal, getCost);

  // Upstream declarations omit null even though both functions return it.
  if (!nodes) {
    return null;
  }

  const edges = edgePathFromNodePath(searchGraph, nodes);
  const cost = edges.reduce((sum, edge) => sum + getCost(edge), 0);

  assertFiniteCost(cost);

  return { nodes, edges, cost };
}

export interface TreeStep {
  /** Total cost to the source, including the source's starting cost. */
  cost: number;
  source: string;
  /** Next node and the edge to it on the way to the source; null at the source itself. */
  next: string | null;
  edge: string | null;
}

/**
 * Dijkstra from many sources at once, each with its starting cost; null-cost edges are closed.
 * Steps come in order of cost. Equal costs go to the source listed first, then to the step found
 * first. Graphology's single-source search stores a whole path per node and takes one start.
 */
export function shortestPathTree(
  graph: AbstractGraph,
  sources: ReadonlyMap<string, number>,
  costs: ReadonlyMap<string, number | null>,
): Map<string, TreeStep> {
  const ranks = new Map([...sources.keys()].map((source, index) => [source, index]));
  const best = new Map<string, TreeStep>();
  const settled = new Map<string, TreeStep>();
  const heap = new MinHeap<{ node: string; step: TreeStep }>();

  const offer = (node: string, step: TreeStep): void => {
    const known = best.get(node);
    const rank = ranks.get(step.source)!;

    if (
      known === undefined ||
      step.cost < known.cost ||
      (step.cost === known.cost && rank < ranks.get(known.source)!)
    ) {
      best.set(node, step);
      heap.push({ node, step }, step.cost, rank);
    }
  };

  for (const [source, cost] of sources) {
    offer(source, { cost, source, next: null, edge: null });
  }

  while (heap.size > 0) {
    const { node, step } = heap.pop()!.value;

    if (best.get(node) !== step) {
      continue; // Improved after this entry was queued.
    }

    assertFiniteCost(step.cost);
    settled.set(node, step);

    for (const edge of graph.edges(node)) {
      const cost = costs.get(edge)!;

      if (cost !== null) {
        offer(graph.opposite(node, edge), {
          cost: step.cost + cost,
          source: step.source,
          next: node,
          edge,
        });
      }
    }
  }

  return settled;
}
