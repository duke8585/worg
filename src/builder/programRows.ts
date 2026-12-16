import type { ProgramDoc } from "../../shared/program/doc";
import type { ProgramOp } from "../../shared/program/ops";

export function programRows(doc: ProgramDoc) {
  const headings = new Map(doc.sections?.map(s => [s.from, s]));
  return doc.slots.flatMap(({ id }) => {
    const section = headings.get(id);
    return section ? [{ id: `sec:${id}`, section }, { id, section: undefined }] : [{ id, section: undefined }];
  });
}

// The pointer indexes the visible rows. Persist a divider by anchoring it to the next workout.
export function programDrop(rows: ReturnType<typeof programRows>, id: string, index: number): ProgramOp[] | null {
  const from = rows.findIndex(row => row.id === id);
  if (from < 0 || from === index) return [];
  const rest = rows.filter(row => row.id !== id);
  const section = rows[from]!.section;
  if (section) {
    const target = rest[index];
    if (!target || target.section || rest[index - 1]?.section) return null;
    const sections = rest.flatMap(row => row.section ? [row.section] : []);
    sections.push({ ...section, from: target.id });
    return [{ op: "setSections", sections }];
  }
  const to = rest.slice(0, index).filter(row => !row.section).length;
  return [{ op: "moveSlot", slotId: id, to, head: !!rest[index - 1]?.section }];
}
