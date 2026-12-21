import { Line, Point, Vector } from '@flatten-js/core';
import type { Point2D, Vector2D } from '../types.js';

/** Geometry of slide moves, on @flatten-js/core values. */

export interface ShiftLimits {
  minAcross: number;
  parallelTolerance: number;
}

export const DEFAULT_MIN_ACROSS = 0.25;
export const DEFAULT_PARALLEL_TOLERANCE = 0.02;

const tuple = (vector: Vector): Vector2D =>
  Object.freeze([vector.x === 0 ? 0 : vector.x, vector.y === 0 ? 0 : vector.y] as const);

const toVector = ([x, y]: Vector2D): Vector => new Vector(x, y);

const toPoint = ([x, y]: Point2D): Point => new Point(x, y);

/** Unit normal to the left of the line from `start` to `end`; null when they coincide. */
export function chainNormal(start: Point2D, end: Point2D): Vector2D | null {
  const direction = new Vector(toPoint(start), toPoint(end));
  return direction.length === 0 ? null : tuple(direction.normalize().rotate90CCW());
}

/** Whether two nonzero directions lie on one line, within |sin| `tolerance`. */
export function onOneLine(a: Vector2D, b: Vector2D, tolerance: number): boolean {
  return Math.abs(toVector(a).normalize().cross(toVector(b).normalize())) <= tolerance;
}

/**
 * How a node at `from` moves per unit offset of a chain with unit `normal`: along its outside
 * line (towards the `far` ends of its outside edges), so the line keeps its direction, or straight
 * across when those edges do not lie on one line or their line runs within `minAcross` of the chain.
 */
export function slideDirection(
  normal: Vector2D,
  from: Point2D,
  far: readonly Point2D[],
  limits: ShiftLimits,
): { direction: Vector2D; slides: boolean } {
  const across = { direction: normal, slides: false };
  const ways = far.map((point) => new Vector(toPoint(from), toPoint(point)).normalize());
  const [first, ...rest] = ways;

  if (!first) {
    return across;
  }

  const cos = first.dot(toVector(normal));

  if (
    Math.abs(cos) < limits.minAcross ||
    rest.some((way) => Math.abs(first.cross(way)) > limits.parallelTolerance)
  ) {
    return across;
  }
  return { direction: tuple(first.multiply(1 / cos)), slides: true };
}

/** `point` moved `offset` along `direction`. */
export function moveAlong(point: Point2D, direction: Vector2D, offset: number): Point2D {
  const moved = toPoint(point).translate(toVector(direction).multiply(offset));
  return [moved.x, moved.y];
}

/** The component of `vector` along the unit `normal`. */
export function offsetAlong(vector: Vector2D, normal: Vector2D): number {
  return toVector(vector).dot(toVector(normal));
}

/**
 * Where a point on two chain lines goes when each line moves along its unit normal by its own
 * offset: the crossing of the two moved lines; null when they are parallel.
 */
export function crossingAt(
  point: Point2D,
  first: { normal: Vector2D; offset: number },
  second: { normal: Vector2D; offset: number },
): Point2D | null {
  const moved = (line: { normal: Vector2D; offset: number }) =>
    new Line(toPoint(point), toVector(line.normal)).translate(
      toVector(line.normal).multiply(line.offset),
    );
  const [hit] = moved(first).intersect(moved(second));
  return hit ? [hit.x, hit.y] : null;
}

/** Where a point lies along the line from `from` through `to`, in units of that distance. */
export function along(from: Point2D, to: Point2D, point: Point2D): number {
  const direction = new Vector(toPoint(from), toPoint(to));
  return new Vector(toPoint(from), toPoint(point)).dot(direction) / direction.dot(direction);
}
