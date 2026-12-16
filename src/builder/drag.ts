/**
 * Drag to reorder with pointer events, so mouse, pen and touch share one path (no dependency). The handle sets
 * `touch-action: none` (styles.css), which stops the browser from scrolling while a finger drags it.
 *
 * Geometry is measured once at pointerdown, in page coordinates, so autoscroll during a drag does not invalidate it.
 * A drop is reported as (list, index in that list without the dragged row): exactly the `to` of moveBlock and the
 * `at` of moveItem, which insert after removing.
 */
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { dropIndex, type ListGeometry, listAt } from "./dropGeometry";

/** Pixels the pointer must travel before a release counts as a drop (pointerdown already sets a drop index). */
const MIN_TRAVEL = 4;

export type DragState = { id: string; dy: number; list: string; index: number } | null;

/** The style that makes the dragged row follow the pointer. */
export const lift = (dragging: boolean, dy: number): CSSProperties | undefined => (dragging ? { transform: `translateY(${dy}px)` } : undefined);

/**
 * `group` names the lists to measure: elements with `data-sort-list="<group>:<key>"` holding rows with `data-sort-id`.
 * Items use one group across all blocks, so an item can be dragged into another block.
 */
export function useSortDrag(group: string, onDrop: (id: string, list: string, index: number) => void) {
  const [drag, setDragState] = useState<DragState>(null);
  // The latest position, read by `end` (a state updater must stay pure: StrictMode runs it twice).
  const latest = useRef<DragState>(null);
  const setDrag = useCallback((d: DragState) => {
    latest.current = d;
    setDragState(d);
  }, []);
  /** `moved`: the pointer travelled at least MIN_TRAVEL since pointerdown; a tap on the handle never drops. */
  const session = useRef<{ id: string; row: HTMLElement; startY: number; lists: ListGeometry[]; y: number; raf: number; moved: boolean } | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const update = useCallback((clientY: number) => {
    const s = session.current;
    if (!s) return;
    s.y = clientY;
    const y = clientY + window.scrollY;
    if (Math.abs(y - s.startY) >= MIN_TRAVEL) s.moved = true;
    const list = listAt(s.lists, y);
    if (!list) return;
    setDrag({ id: s.id, dy: y - s.startY, list: list.key, index: dropIndex(list.mids, y) });
  }, [setDrag]);

  const end = useCallback((commit: boolean) => {
    const s = session.current;
    if (!s) return;
    cancelAnimationFrame(s.raf);
    session.current = null;
    const d = latest.current;
    setDrag(null);
    if (commit && d && s.moved) onDropRef.current(d.id, d.list, d.index);
  }, [setDrag]);

  // Autoscroll near the screen edges, so a long workout can be reordered on a phone.
  const tick = useCallback(() => {
    const s = session.current;
    if (!s) return;
    // The grabbed row went away (a reload after a conflict, a removal): cancel instead of scrolling on.
    if (!s.row.isConnected) return end(false);
    const edge = 72;
    const speed = s.y < edge ? -(edge - s.y) / 4 : s.y > window.innerHeight - edge ? (s.y - (window.innerHeight - edge)) / 4 : 0;
    if (speed !== 0) {
      window.scrollBy(0, speed);
      update(s.y);
    }
    s.raf = requestAnimationFrame(tick);
  }, [update, end]);

  useEffect(() => () => end(false), [end]);

  const handleProps = (id: string) => ({
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (e.button !== 0 || session.current) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const lists = [...document.querySelectorAll<HTMLElement>(`[data-sort-list^="${group}:"]`)].map((el) => {
        const r = el.getBoundingClientRect();
        const rows = [...el.querySelectorAll<HTMLElement>(":scope > [data-sort-id]")].filter((row) => row.dataset.sortId !== id);
        return {
          key: el.dataset.sortList!.slice(group.length + 1),
          top: r.top + window.scrollY,
          bottom: r.bottom + window.scrollY,
          mids: rows.map((row) => {
            const rr = row.getBoundingClientRect();
            return rr.top + window.scrollY + rr.height / 2;
          }),
        };
      });
      const row = e.currentTarget.closest<HTMLElement>("[data-sort-id]") ?? e.currentTarget;
      session.current = { id, row, startY: e.clientY + window.scrollY, lists, y: e.clientY, raf: 0, moved: false };
      session.current.raf = requestAnimationFrame(tick);
      update(e.clientY);
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      if (session.current?.id === id) update(e.clientY);
    },
    onPointerUp() {
      if (session.current?.id === id) end(true);
    },
    onPointerCancel() {
      if (session.current?.id === id) end(false);
    },
    // Capture lost without a pointerup (the handle unmounted, the browser took the gesture): cancel, stop autoscroll.
    onLostPointerCapture() {
      if (session.current?.id === id) end(false);
    },
  });

  return { drag, handleProps };
}
