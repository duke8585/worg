/**
 * Doc -> Program. Separate from program.ts because it goes through the registry, and kind modules import
 * program.ts's helpers: keeping both in one file made "import a kind module first" evaluate the registry
 * before that kind existed.
 */
import type { Library } from "../exercise";
import { compileBlock, kindLabel } from "../kinds/registry";
import type { WorkoutDoc } from "../workout/doc";
import type { Program, Segment } from "./program";

/** Compiles every block through its kind module (via registry.compileBlock). Pure. */
export function compileProgram(doc: WorkoutDoc, lib: Library): Program {
  const program: Program = { blocks: [], segments: [] };
  for (const block of doc.blocks) {
    const segs = compileBlock(block, lib);
    // An empty block (draft) compiles to [] and is skipped; the runner only plays published revisions anyway.
    if (segs.length === 0) continue;
    // The overview's Start button confirms the first block; every later block waits for a tap, its inside runs through.
    const waits = program.blocks.length > 0;
    program.blocks.push({ blockId: block.id, title: block.title ?? kindLabel(block.kind), firstSegment: program.segments.length, segmentCount: segs.length });
    program.segments.push(...segs.map((s, n) => (waits && n === 0 ? waitForTap(s) : s)));
  }
  return program;
}

/** A segment with a clock waits for a tap; a no-clock reps segment already waits for "Done". */
const waitForTap = (seg: Segment): Segment => ("start" in seg ? { ...seg, start: "tap" } : seg);
