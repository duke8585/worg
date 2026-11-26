/**
 * Doc -> Program. Separate from program.ts because it goes through the registry, and kind modules import
 * program.ts's helpers: keeping both in one file made "import a kind module first" evaluate the registry
 * before that kind existed.
 */
import type { Library } from "../exercise";
import { compileBlock, kindLabel } from "../kinds/registry";
import type { WorkoutDoc } from "../workout/doc";
import type { Program } from "./program";

/** Compiles every block through its kind module (via registry.compileBlock). Pure. */
export function compileProgram(doc: WorkoutDoc, lib: Library): Program {
  const program: Program = { blocks: [], segments: [] };
  for (const block of doc.blocks) {
    const segs = compileBlock(block, lib);
    // An empty block (draft) compiles to [] and is skipped; the runner only plays published revisions anyway.
    if (segs.length === 0) continue;
    program.blocks.push({ blockId: block.id, title: block.title ?? kindLabel(block.kind), firstSegment: program.segments.length, segmentCount: segs.length });
    program.segments.push(...segs);
  }
  return program;
}
