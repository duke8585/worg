/** Pure geometry for drag to reorder (drag.ts): which list and which index a pointer position means. */
export type ListGeometry = { key: string; top: number; bottom: number; /** midpoints of the rows, dragged row excluded */ mids: number[] };

/** Rows whose midpoint is above `y`: the insert index among the remaining rows. */
export const dropIndex = (mids: readonly number[], y: number): number => mids.filter((m) => m < y).length;

/** The list under `y`, else the nearest one (dragging past the last block still lands in it). */
export function listAt(lists: readonly ListGeometry[], y: number): ListGeometry | undefined {
  let best: ListGeometry | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const l of lists) {
    const distance = y < l.top ? l.top - y : y > l.bottom ? y - l.bottom : 0;
    if (distance < bestDistance) {
      best = l;
      bestDistance = distance;
    }
  }
  return best;
}

