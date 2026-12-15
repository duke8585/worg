/** Ids derived from names: slugs, made unique per table. */

/** Lowercase slug for ids derived from names (exercises, workouts, programs). May be empty for a name without letters or digits. */
export const slugify = (name: string, max = 70): string =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, max)
    .replace(/^-+|-+$/g, "");

/** `base`, else `base-2`, `base-3`, ... whichever is not in `taken`. */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Insert a row whose id is the free slug of `base` in `table` (exercises, workouts, programs). Two creates of the
 * same name can race for one id: the loser's INSERT fails on the primary key and it picks again (up to 3 tries).
 * Answers the id taken and what `insert` returned.
 */
export async function insertWithFreeSlug<T>(
  db: D1Database,
  table: "exercises" | "workouts" | "programs",
  base: string,
  insert: (id: string) => Promise<T>,
): Promise<{ id: string; result: T }> {
  for (let attempt = 0; ; attempt++) {
    const { results } = await db.prepare(`SELECT id FROM ${table} WHERE id = ?1 OR id LIKE ?1 || '-%'`).bind(base).all<{ id: string }>();
    const id = freeSlug(base, new Set(results.map((r) => r.id)));
    try {
      return { id, result: await insert(id) };
    } catch (e) {
      if (attempt < 2 && String(e).includes("UNIQUE constraint failed")) continue;
      throw e;
    }
  }
}
