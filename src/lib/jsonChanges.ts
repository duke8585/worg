import { diffLines } from "diff";

export type DiffLine = { old: number | null; next: number | null; text: string };

export function jsonChanges(original: unknown, effective: unknown) {
  const format = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const parts = diffLines(format(original), format(effective));
  let old = 0;
  let next = 0;
  const changed = parts.some(p => p.added || p.removed);
  const groups: { folded: boolean; lines: DiffLine[] }[] = [];
  parts.forEach((part, i) => {
    const lines = part.value.slice(0, -1).split("\n").map(text => ({
      old: part.added ? null : ++old,
      next: part.removed ? null : ++next,
      text,
    }));
    const start = i === 0 ? 0 : 3;
    const end = lines.length - (i === parts.length - 1 ? 0 : 3);
    if (changed && !part.added && !part.removed && end - start > 2) {
      if (start) groups.push({ folded: false, lines: lines.slice(0, start) });
      groups.push({ folded: true, lines: lines.slice(start, end) });
      if (end < lines.length) groups.push({ folded: false, lines: lines.slice(end) });
    } else groups.push({ folded: false, lines });
  });
  return { changed, groups };
}
