import { Point, Vector } from '@flatten-js/core';
import type { Point2D, Vector2D } from '../types.js';
import type { ShiftLimits } from './shift.js';

/** Where the ends of shifted chains go when the lines they join stay. */

/** An edge joined to a node from outside the chains, seen from that node. */
export interface OutsideLine {
  edge: string;
  far: string;
  /** Position of the far node. */
  farPoint: Point2D;
}

export interface EndQuery {
  node: string;
  point: Point2D;
  /** Unit direction the chain moves in, and how far. */
  way: Vector2D;
  distance: number;
  /** Whether the end slides along its outside lines, which then form one straight line. */
  slides: boolean;
  /** An end that comes this near the far end of its line goes all the way there. */
  tolerance: number;
  limits: ShiftLimits;
  linesAt: (node: string) => readonly OutsideLine[];
}

/** An end that leaves its node for `to`, connected to the network again from `joint`. */
export interface StepOff {
  node: string;
  /** Edges at `node` that stay where they are. */
  kept: readonly string[];
  /** The edge the end slid along to its far node, used up; null when it stays. */
  spent: string | null;
  joint: string;
  jointPoint: Point2D;
  to: Point2D;
  /** The outside edge a connector carries on; null when it runs square to the chain. */
  lead: string | null;
  /** The outside edges at the joint. */
  lines: readonly string[];
}

interface Ray {
  line: OutsideLine;
  direction: Vector;
  /** Component along the way the chain moves. */
  across: number;
}

const toPoint = ([x, y]: Point2D) => new Point(x, y);

function raysFrom(point: Point2D, lines: readonly OutsideLine[], way: Vector2D): Ray[] {
  return lines.map((line) => {
    const direction = new Vector(toPoint(point), toPoint(line.farPoint)).normalize();
    return { line, direction, across: direction.dot(new Vector(...way)) };
  });
}

/** The line an end can follow: one on the side it moves to, else the squarest; null for none. */
function leadOf(rays: readonly Ray[], minAcross: number): Ray | null {
  const usable = rays.filter(({ across }) => Math.abs(across) >= minAcross && across !== 0);
  usable.sort(
    (a, b) => Math.sign(b.across) - Math.sign(a.across) || Math.abs(b.across) - Math.abs(a.across),
  );
  return usable[0] ?? null;
}

function stepFrom(
  joint: string,
  jointPoint: Point2D,
  lines: readonly OutsideLine[],
  query: EndQuery,
): Pick<StepOff, 'joint' | 'jointPoint' | 'to' | 'lead' | 'lines'> {
  const lead = leadOf(raysFrom(jointPoint, lines, query.way), query.limits.minAcross);
  const shift = lead
    ? lead.direction.multiply(query.distance / lead.across)
    : new Vector(...query.way).multiply(query.distance);
  const to = toPoint(jointPoint).translate(shift);
  return {
    joint,
    jointPoint,
    to: [to.x, to.y],
    lead: lead?.line.edge ?? null,
    lines: lines.map(({ edge }) => edge),
  };
}

/**
 * How a chain end leaves its node, or null when the node moves whole: it has no outside lines, or
 * it slides along one straight line without passing the far end of it.
 */
export function stepOff(query: EndQuery): StepOff | null {
  const lines = query.linesAt(query.node);

  if (!lines.length) {
    return null;
  }
  if (!query.slides) {
    const kept = lines.map(({ edge }) => edge);
    return {
      node: query.node,
      kept,
      spent: null,
      ...stepFrom(query.node, query.point, lines, query),
    };
  }

  const ahead = leadOf(raysFrom(query.point, lines, query.way), query.limits.minAcross);

  if (!ahead || ahead.across <= 0) {
    return null;
  }

  const { edge, far, farPoint } = ahead.line;
  const through = lines.length > 1;
  // A line that runs through the end stays and may lead on; the only one is used up.
  const onward = query.linesAt(far).filter((line) => through || line.edge !== edge);
  const reached = new Vector(toPoint(query.point), toPoint(farPoint)).dot(new Vector(...query.way));
  const left = query.distance - reached;

  if (!onward.length || left < -query.tolerance) {
    return null;
  }

  const stay = {
    node: query.node,
    kept: through ? lines.map((line) => line.edge) : [],
    spent: through ? null : edge,
  };
  if (left <= query.tolerance) {
    return { ...stay, joint: far, jointPoint: farPoint, to: farPoint, lead: null, lines: [] };
  }
  return { ...stay, ...stepFrom(far, farPoint, onward, { ...query, distance: left }) };
}
