/**
 * Doc -> Program. Separate from program.ts because it goes through the registry, and kind modules import
 * program.ts's helpers: keeping both in one file made "import a kind module first" evaluate the registry
 * before that kind existed.
 */
import type { Library } from "../exercise";
import { compileBlock, kindLabel } from "../kinds/registry";
import type { WorkoutDoc } from "../workout/doc";
import { countdownCues, type Program, type Segment } from "./program";

const READY_SECONDS = 15;

/** Compiles every block through its kind module (via registry.compileBlock). Pure. */
export function compileProgram(doc: WorkoutDoc, lib: Library): Program {
  const program: Program = { blocks: [], segments: [] };
  for (const block of doc.blocks) {
    const segs = compileBlock(block, lib);
    // An empty block (draft) compiles to [] and is skipped; the runner only plays published revisions anyway.
    if (segs.length === 0) continue;
    // The overview's Start button starts the first block; every later block opens with a get-ready countdown, its inside runs through.
    const all = program.blocks.length > 0 ? [ready(segs[0]!), ...segs] : segs;
    program.blocks.push({ blockId: block.id, title: block.title ?? kindLabel(block.kind), firstSegment: program.segments.length, segmentCount: all.length });
    program.segments.push(...all);
  }
  return program;
}

/** Time to get into position before a block; it starts the block by itself, the runner's "Start now" skips it. */
const ready = (first: Segment): Segment => ({
  blockId: first.blockId,
  role: "ready",
  heading: "Get ready",
  lines: [],
  clock: { type: "countdown", seconds: READY_SECONDS },
  start: "auto",
  end: "clock",
  cues: countdownCues(READY_SECONDS, false),
});
