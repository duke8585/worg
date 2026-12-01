/** The run list's sort orders and direction (ported from fridge-door's recipeSort). The list opens on DEFAULT_SORT, then keeps the chosen sort until the app reloads. */

/** `first` is the direction a sort starts in when picked: newest first, A first. */
export const SORTS = [
  { id: "modified", label: "Modified", first: "desc" },
  { id: "created", label: "Created", first: "desc" },
  { id: "az", label: "A-Z", first: "asc" },
] as const;
export type SortId = (typeof SORTS)[number]["id"];
export type SortDir = "asc" | "desc";
export type Sort = { id: SortId; dir: SortDir };
export const DEFAULT_SORT: Sort = { id: "modified", dir: "desc" };

/** The PublishedWorkout fields a sort reads; structural, so this module stays free of the DOM-bound store. */
type Sortable = { doc: { name: string }; createdAt: string; publishedAt: string };

const byName = (a: Sortable, b: Sortable): number => a.doc.name.localeCompare(b.doc.name, undefined, { sensitivity: "base" });
/** ISO timestamps compare as strings; oldest first. */
const byTime = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Clicking the active sort flips it; another sort starts in its own first direction. */
export function nextSort(cur: Sort, id: SortId): Sort {
  if (cur.id === id) return { id, dir: cur.dir === "asc" ? "desc" : "asc" };
  return { id, dir: SORTS.find((s) => s.id === id)!.first };
}

/**
 * Ascending order of each key; desc reverses it. "Modified" is the last publish: the card shows the published doc,
 * and an unpublished draft does not change what runs. Ties (seeded workouts share one timestamp) fall back to the name, A first.
 */
export function compareWorkouts({ id, dir }: Sort): (a: Sortable, b: Sortable) => number {
  const s = dir === "asc" ? 1 : -1;
  switch (id) {
    case "modified":
      return (a, b) => s * byTime(a.publishedAt, b.publishedAt) || byName(a, b);
    case "created":
      return (a, b) => s * byTime(a.createdAt, b.createdAt) || byName(a, b);
    case "az":
      return (a, b) => s * byName(a, b);
  }
}
