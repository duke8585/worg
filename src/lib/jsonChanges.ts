// Overrides preserve block and item order, so the same array index identifies the same exercise.
export function jsonChanges(original: unknown, effective: unknown) {
  const changes: { path: string; before: unknown; after: unknown }[] = [];
  function visit(before: unknown, after: unknown, path: string) {
    if (before === after) return;
    if (before && after && typeof before === "object" && typeof after === "object" && Array.isArray(before) === Array.isArray(after)) {
      const a = before as Record<string, unknown>;
      const b = after as Record<string, unknown>;
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        visit(a[key], b[key], Array.isArray(before) ? `${path}[${key}]` : `${path}.${key}`);
      }
    } else changes.push({ path, before, after });
  }
  visit(original, effective, "workout");
  return changes;
}
