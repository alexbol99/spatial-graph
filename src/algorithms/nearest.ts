import type { Point2D, Segment2D } from '../types.js';
import { distance } from '../utils/geometry.js';
import { projectPoint } from '../utils/projection.js';

/**
 * Exact scan reference, preserving iteration order for equal-distance ties. accept runs only for
 * a key that would become the new winner; values beyond limit are never accepted.
 */
export function nearestKey(
  keys: Iterable<string>,
  evaluate: (key: string) => number,
  accept: (key: string) => boolean = () => true,
  limit = Infinity,
): string | null {
  let winner: string | null = null;
  let best = limit;
  for (const key of keys) {
    const value = evaluate(key);
    const improves = winner === null ? value <= best : value < best;
    if (improves && accept(key)) {
      winner = key;
      best = value;
    }
  }
  return winner;
}

export const nodeDistance = (point: Point2D, candidate: Point2D): number =>
  distance(point, candidate);

export const edgeDistance = (point: Point2D, candidate: Segment2D): number =>
  projectPoint(point, candidate).distance;
