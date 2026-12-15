/**
 * Doc -> Timeline. Separate from timeline.ts because it goes through the registry, and kind modules import
 * timeline.ts's helpers: keeping both in one file made "import a kind module first" evaluate the registry
 * before that kind existed.
 */
import type { Library } from "../exercise";
import { compileBlock, kindLabel } from "../kinds/registry";
import type { WorkoutDoc } from "../workout/doc";
import { countdownCues, type Timeline, type Segment } from "./timeline";

export const DEFAULT_READY_SECONDS = 15;

/** Compiles every block through its kind module (via registry.compileBlock). Pure. `readySeconds` 0 means no get-ready countdown anywhere. */
export function compileTimeline(doc: WorkoutDoc, lib: Library, readySeconds: number): Timeline {
  const timeline: Timeline = { blocks: [], segments: [] };
  for (const block of doc.blocks) {
    const segs = compileBlock(block, lib);
    // An empty block (draft) compiles to [] and is skipped; the runner only plays published revisions anyway.
    if (segs.length === 0) continue;
    // Every block opens with a get-ready countdown (the overview's Start tap begins the first one), its inside runs through.
    const all = readySeconds > 0 ? [ready(segs[0]!, readySeconds), ...segs] : segs;
    timeline.blocks.push({ blockId: block.id, title: block.title ?? kindLabel(block.kind), heading: segs[0]!.heading, firstSegment: timeline.segments.length, segmentCount: all.length });
    timeline.segments.push(...all);
  }
  return timeline;
}

/** Time to get into position before a block; it starts the block by itself, the runner's "Start now" skips it. */
const ready = (first: Segment, seconds: number): Segment => ({
  blockId: first.blockId,
  role: "ready",
  heading: "Get ready",
  lines: [],
  clock: { type: "countdown", seconds },
  start: "auto",
  end: "clock",
  cues: countdownCues(seconds, false),
});
