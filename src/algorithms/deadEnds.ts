import type { AbstractGraph } from 'graphology-types';
import type { TreeStep } from './routing.js';

/** A tip of a dead end, by keys. */
export interface KeyTip {
  kind: 'end' | 'loop';
  /** The tip's node; null for a point inside `edge`. */
  node: string | null;
  edge: string;
  /** Length along `edge` from its source to the tip. */
  offset: number;
  /** Walked distance to the opening. */
  distance: number;
}

/** Groups of edges connected through nodes outside `boundary`, each in the order of `edges`. */
export function edgeGroups(
  graph: AbstractGraph,
  edges: readonly string[],
  boundary: ReadonlySet<string>,
): string[][] {
  const incident = new Map<string, string[]>();
  for (const edge of edges) {
    for (const node of graph.extremities(edge)) {
      const list = incident.get(node);
      if (list) {
        list.push(edge);
      } else {
        incident.set(node, [edge]);
      }
    }
  }

  const groupOf = new Map<string, number>();
  let count = 0;

  for (const first of edges) {
    if (groupOf.has(first)) {
      continue;
    }
    const queue = [first];
    groupOf.set(first, count);

    // The array grows while it is walked.
    for (const edge of queue) {
      for (const node of graph.extremities(edge)) {
        if (boundary.has(node)) {
          continue;
        }
        for (const next of incident.get(node)!) {
          if (!groupOf.has(next)) {
            groupOf.set(next, count);
            queue.push(next);
          }
        }
      }
    }
    count++;
  }

  const groups: string[][] = Array.from({ length: count }, () => []);
  for (const edge of edges) {
    groups[groupOf.get(edge)!]!.push(edge);
  }
  return groups;
}

/**
 * Closed ends of one dead end, deepest first, after its deepest point if that lies on a loop
 * farther than every closed end by more than `tolerance`. Points within `tolerance` of an end
 * of their edge are that node, but never the opening. Not empty for a nonempty dead end.
 */
export function deadEndTips(
  graph: AbstractGraph,
  edges: readonly string[],
  steps: ReadonlyMap<string, TreeStep>,
  lengths: ReadonlyMap<string, number | null>,
  tolerance: number,
): KeyTip[] {
  const degrees = new Map<string, number>();
  for (const edge of edges) {
    for (const node of graph.extremities(edge)) {
      degrees.set(node, (degrees.get(node) ?? 0) + 1);
    }
  }

  const ends: KeyTip[] = [];
  let deepest: KeyTip | null = null;

  for (const edge of edges) {
    const [source, target] = graph.extremities(edge);
    const length = lengths.get(edge)!;
    const fromSource = steps.get(source)!.cost;
    const fromTarget = steps.get(target)!.cost;

    for (const [node, offset, distance] of [
      [source, 0, fromSource],
      [target, length, fromTarget],
    ] as const) {
      // An opening has no next node.
      if (degrees.get(node) === 1 && steps.get(node)!.next !== null) {
        ends.push({ kind: 'end', node, edge, offset, distance });
      }
    }

    // Walks from both ends of the edge meet here.
    const offset = (fromTarget - fromSource + length) / 2;
    const near = Math.min(tolerance, length / 4);
    const point: KeyTip = { kind: 'loop', node: null, edge, offset, distance: fromSource + offset };
    if (offset <= near) {
      Object.assign(point, { node: source, offset: 0, distance: fromSource });
    } else if (length - offset <= near) {
      Object.assign(point, { node: target, offset: length, distance: fromTarget });
    }
    if (deepest === null || point.distance > deepest.distance) {
      deepest = point;
    }
  }

  ends.sort((a, b) => b.distance - a.distance);
  return deepest && (!ends[0] || deepest.distance > ends[0].distance + tolerance)
    ? [deepest, ...ends]
    : ends;
}
