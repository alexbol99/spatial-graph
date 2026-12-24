import { isMultiline, isSegment } from '@flatten-js/core';
import type { EdgeRecord } from '../types.js';

/**
 * Expand straight Flatten geometry only; validate every shape before graph insertion. The core
 * type checks also accept shapes of another loaded 2.x copy, where `instanceof` fails.
 */
export function flattenSegments<E extends object>(
  records: readonly { shape: unknown; attributes: E }[],
): EdgeRecord<E>[] {
  return records.flatMap(({ shape, attributes }) => {
    const segments = isMultiline(shape) ? shape.edges.map((edge) => edge.shape) : [shape];
    return segments.map((segment) => {
      if (!isSegment(segment)) {
        throw new TypeError(
          'Only @flatten-js/core 2.x Segment or straight Multiline shapes are supported; approximate arcs explicitly before insertion.',
        );
      }
      return {
        endpoints: [
          [segment.start.x, segment.start.y],
          [segment.end.x, segment.end.y],
        ],
        attributes,
      };
    });
  });
}
