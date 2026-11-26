/**
 * `sets`: sets x targets with a rest timer. All items of one block form one group that cycles
 * A / AB / ABC (1 item = straight, 2 = superset, 3+ = giant set). Exercises done separately are
 * separate blocks.
 *
 * Mode (decisions.md: a toggle on sets, not separate kinds):
 *   straight  every set uses the item's single target          targets.length === 1
 *   pyramid   set i uses targets[i]                            targets.length === sets
 *   drop      every set runs the whole targets chain, no rest  targets.length >= 2
 *
 * Items in one block may have different `sets` counts (side-plank 3 x 30s with floor press 4 x 8):
 * round r includes only items with sets > r.
 */
import { z } from "zod";
import { TargetSchema } from "../target";
import { defineKind } from "./kind";

export const SetsModeSchema = z.enum(["straight", "pyramid", "drop"]);
export type SetsMode = z.infer<typeof SetsModeSchema>;

export const sets = defineKind({
  kind: "sets",
  label: "Sets",
  docs: [
    "`sets`: sets x reps/seconds with a rest timer. All items in the block are done as one group per set (2 items = superset).",
    "Fields: `mode` straight|pyramid|drop, `restSeconds` (after each round of the group).",
    "Item: `sets` (count), `targets` (list of {reps}|{seconds}, optional kg). straight: 1 target. pyramid: one target per set. drop: the chain done back to back each set.",
    'Example: {"kind":"sets","mode":"drop","restSeconds":60,"items":[{"exercise":"db-skull-crusher","sets":3,"targets":[{"reps":12,"kg":10},{"reps":10,"kg":8},{"reps":8,"kg":6}]}]}',
  ].join("\n"),
  palette: [
    { preset: "straight", label: "Sets", blurb: "e.g. 4 x 8, rest 90s" },
    { preset: "superset", label: "Superset", blurb: "two exercises alternated per set" },
    { preset: "drop", label: "Drop set", blurb: "reduce the weight without rest" },
    { preset: "pyramid", label: "Pyramid", blurb: "a different target each set" },
  ],
  fields: {
    mode: SetsModeSchema,
    restSeconds: z.number().int().min(0).max(600),
  },
  prescription: {
    sets: z.number().int().min(1).max(20),
    targets: z.array(TargetSchema).min(1).max(20),
  },
  refine(block) {
    // TODO: per item, the length rule of block.mode (table above); message names the item id:
    //   "item i4: pyramid needs one target per set (3 sets, 2 targets)"
    throw new Error("not implemented");
  },
  create({ id, preset, title, items }) {
    // TODO: preset "drop" -> mode drop, item default {sets:3, targets:[{reps:12},{reps:10},{reps:8}]}
    //       preset "pyramid" -> mode pyramid, {sets:3, targets:[{reps:12},{reps:10},{reps:8}]}
    //       "straight" / "superset" / undefined -> mode straight, {sets:3, targets:[{reps:10}]}, restSeconds 90
    //       "superset" only changes the palette tile; the stored shape is the same (superset = 2 items).
    throw new Error("not implemented");
  },
  newItem(block, exercise, lib) {
    // TODO: copy the last item's {sets, targets} so a superset partner matches; else the mode default.
    //       No guessing reps vs seconds from the exercise; the user edits the target.
    throw new Error("not implemented");
  },
  applyPatch(block, patch) {
    // TODO: when patch.mode differs from block.mode, reshape every item so `refine` holds:
    //   straight -> pyramid: targets = repeat(targets[0], sets)
    //   pyramid  -> straight: targets = [targets[0]]
    //   any      -> drop:    targets.length >= 2 ? keep : [t, t with reps-2 / kg*0.8] (a starting point to edit)
    //   drop     -> straight: [targets[0]]
    // This is the one place in the app that converts between modes; the builder toggle and MCP
    // updateBlock({mode}) both land here.
    throw new Error("not implemented");
  },
  publishProblems(block) {
    // TODO: items.length === 0 -> "add at least one exercise"
    throw new Error("not implemented");
  },
  compile(block, lib) {
    // TODO: rounds = max(item.sets). For r in 0..rounds-1:
    //   for each item with item.sets > r (A, B, C order):
    //     work segment: heading "Set r+1/N · A", line {exercise, target: mode==="pyramid" ? targets[r] : targets[0],
    //       drops: mode==="drop" ? targets : undefined}, clock: target has seconds ? countdown(seconds * (leftRight ? 2 : 1))
    //       : none, start auto, end: seconds ? clock : tap, cues: countdownCues(..., leftRight)
    //   after the group (not after the last round): rest segment, countdown restSeconds, start "tap", end "clock".
    //   restSeconds 0 -> no rest segment.
    throw new Error("not implemented");
  },
  estimateSeconds(block) {
    // TODO: null when any target is reps-only (no honest duration); else sum of timed work + rests.
    throw new Error("not implemented");
  },
  summarize(block, lib) {
    // TODO: "AB superset, 4 x 8 @ 16kg + 4 x 12, rest 90s"; drop: "db-skull-crusher 12@10 -> 10@8 -> 8@6"
    throw new Error("not implemented");
  },
  variant: (block) => block.mode,
});
