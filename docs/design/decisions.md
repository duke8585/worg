# worg - design decisions (grounding)

worg ("workout-organizer") is a household workout app on Cloudflare Workers.
It succeeds two earlier apps: exercise-blocks (EB, [github.com/duke8585/exercise-blocks](https://github.com/duke8585/exercise-blocks), a GitHub Pages SPA with an exercise library, random routine generator, A/B presets and a timer) and workout_organizer (WO, github.com/duke8585/workout_organizer, a React builder with typed workout sections; README only, the code is not reused).
The stack and patterns are copied from fridge-door ([github.com/duke8585/fridge-door](https://github.com/duke8585/fridge-door), a household recipe app on the same platform).

Decisions below were agreed with the owner on 2026-11-26.

## Stack (copy fridge-door)

- Cloudflare Worker serving an SPA via the assets binding (`run_worker_first`), D1 for data, KV for OAuth state.
- Login with Google/GitHub, limited to an allowlist (`LOGINS` var). Household model: a small set of users sharing data.
- `shared/` holds domain logic imported by both the Worker and the SPA (fridge-door: `shared/schema.ts`, `shared/revisions.ts`, `shared/search.ts`, ...).
- MCP server at `/mcp` via `agents/mcp` + `workers-oauth-provider` (fridge-door: `worker/mcp.ts`, `worker/oauth.ts`, `worker/auth.ts`), so Claude (claude.ai connector, Claude Code) acts as one of the users.
- Offline-first PWA: service worker caches the shell, IndexedDB caches data (fridge-door does this; see its README "Offline first").
- New repo `worg`, new Worker. EB stays live until worg covers it.
- Later feature, not in scope now: import a workout from a URL (fridge-door has recipe URL import as a model).

## Domain

### Exercise library
- Shared by the household. Seeded from EB's library (`exercise-blocks/src/data/seedExercises.ts`, ~150 exercises; type in `exercise-blocks/src/types.ts`).
- Fields: id (slug), name, groups (muscle groups, EB list), tags, intensity (warmup|work|peak), sideMode (leftRight|single), description, notes, links, videoUrl, plus `equipment[]` as a first-class field (EB encodes it as tags: trx, dumbbell, hyper-bench). Equipment is free text normalized to a lowercase slug ("Kettle Bell" -> `kettle-bell`); suggestions are the values already in use, derived from the library, so there is no list in code and new kit needs no deploy.
- Soft delete only (`archived_at`); exercises are never hard-deleted so workout references never dangle.

### Workouts are made of typed blocks
Block kinds (backend):
- `free`: target duration or open stopwatch, tap done ("10 min handstand practice").
- `timed`: work/rest intervals x rounds, cycling items A->B->C. Covers tabata and circuits.
- `emom`: every minute on the minute for N minutes, rotate one item per minute by default or perform all items each minute with `allEachMinute`.
- `amrap`: as many rounds as possible in N minutes over a list of items. Sounds: 3-2-1 and end (the halfway pacing beep was dropped 2026-12-03). Per-minute ticks may become an optional block field later.
- `sets`: sets x targets, items cycle A/AB/ABC (supersets), rest timer between sets.
  - `mode`: straight | drop | pyramid (a feature toggle on `sets`). Drop/pyramid are per-set target lists.
  - Ladder model (owner, 2026-11-29, schema v2): Rounds > Sets > Reps. Straight is sets x target with a rest between sets. Pyramid and drop are a chain calculated from a top value and a step (drop: top, top-step, ... while > 0; pyramid: the same mirrored, top in the middle); each pyramid step is one set, a whole drop chain is one set. `rounds` repeats the whole chain, with a rest between rounds. kg is never calculated. Details: rationale.md item 55.
  - Frontend MAY present drop sets and pyramids as their own block types in the builder palette, but they map to `sets` + mode in the backend.
- Owner priority: model this modularly and future-adaptable; prefer more care now over migration pain later.

Targets: a target is `{reps}` or `{seconds}`, with optional `kg`. A `sets` block can mix "side-plank 3 x 30s" and "db-floor-press 4 x 8 @ 16kg". Durations are always the total across both sides, in every block kind. A leftRight exercise shows L/R next to its name, and the timer gives a double beep at the half to switch sides.

Worked example (EB preset "Upper A" rebuilt):
```
Upper A
  1 warmup    timed   45s work / 15s rest x 1 round   wall-angels -> db-halo -> dead-hang
  2 strength  sets    AB superset, 4 x 8, rest 90s    db-floor-press 16kg + trx-face-pull
  3 drop      sets    mode=drop, 3 rounds, rest 60s   db-skull-crusher 12@10 -> 10@8 -> 8@6
  4 finisher  emom    8 min, alternating              odd: pull-up x5 / even: push-up x12
```

### Storage of workouts: versioned JSON document + derived index
- A workout is one aggregate, read and written whole. Stored as a JSON doc column with `schema_version`.
- One zod discriminated union (on `kind`) in `shared/` validates the doc in the Worker, the SPA and MCP tools.
- Schema evolution = bump `schema_version` + an `upcast(vN -> vN+1)` function applied on read. No SQL migration for block changes.
- A derived index table (e.g. `workout_exercises(workout_id, exercise_id, block_kind, mode)`) is rebuilt from the doc on every save, for queries like "workouts using X" / "workouts with a drop set". The doc is the source of truth; the index is rebuildable.

### Exercise references (mini ADR)
- Workouts reference exercises by live id (renames/fixes propagate). Exercises are soft-deleted; a workout pointing at an archived exercise shows it as archived.
- Sessions reference a published workout revision (which holds the doc as it was), so no per-entry exercise snapshot is needed.

### Draft / publish / revisions
- Workout row holds the published doc plus an optional pending `draft_doc`.
- New workouts start as drafts (visible under "Drafts" for the household, not in the run list).
- Editing a published workout edits its draft; the run list keeps showing the published version until Publish.
- Publish writes a revision row (like fridge-door's recipe revisions) and clears the draft. "Discard draft" exists: on a published workout it falls back to the published version; on a never-published workout it archives the workout (recoverable). A draft-vs-published diff view can come later.

### Two first-class authoring paths that must stay compatible
1. Claude via MCP: create a workout, discuss in chat, tweak, publish. Good tool descriptions and docs matter.
2. A state-of-the-art visual builder in the web app (edit mode): create from scratch, rearrange blocks/items visually.
Compatibility rules:
- Same schema (the zod union).
- Same edit semantics: pure edit operations in `shared/` (`(doc, op) -> doc`, ~8-10 op types like addBlock, moveBlock, replaceItem, setTargets, ...). The builder dispatches them on every interaction; MCP exposes them as `edit_workout(ops)`. Whole-doc `put`/create stays for creation and big rewrites.
- Same fillers: pure functions in `shared/` used by builder buttons and MCP alike:
  - random filler: pick N exercises weighted equally per selected muscle group (EB `src/lib/routine.ts` has this logic), no duplicates when enough are eligible.
  - search picker: search by name, muscle group name, tags, equipment; user selects and fills.
- Concurrent edits are rare (household + Claude). Optimistic concurrency via a version number on write; on conflict reject and return current state; the app reloads. No merge UI.

### Running and logging
- The runner shows the workout and drives timers per kind: interval timer (timed), minute ticks (emom), countdown (amrap), stopwatch/target (free), rest timer (sets). A block runs through on its own (work, rest, work, ...); every block opens with a get-ready countdown that starts it by itself, "Start now" skips it; its length is a per-device setting (default 15s, Off allowed) (owner, 2026-12-14). In-session tick-offs are for orientation only and are not persisted.
- Signals (owner, 2026-12-03): you hear when to look, the screen says what. One 880 Hz tone, two beat sizes, the same pattern in sound, vibration and a radial pulse from the clock. A small beat for each of 3-2-1; two small beats to switch sides; one big beat (louder, longer) when a clock is done: a countdown ran out, so the next segment starts, or a stopwatch hit its target. The big beat belongs to the segment that ends, so the last one needs no "done" sound. A tap that starts or ends a segment is silent (you did it) but pulses; that `tap` signal is the hook for a sound later. No sound encodes what comes next (rest, next exercise, next block): the stage colour and the screen do. Values: small 0.6 loudness / 0.3s decay, big 1.0 / 0.9s, 0.24s between the switch's two beats (`src/runner/audio.ts`).
- Logging is minimal and optional: one "Done" at the end creates a session `{id, person, workout_id, revision_id, finished_at, comment?}`. No per-set/per-block recording. Claude reads sessions and comments over MCP.
- Sessions belong to the person who ran them; library and workouts are household-shared.
- Offline: shell + library + workouts readable offline; a finished session is a queued insert replayed on reconnect. Editing (builder) assumes connectivity.

### MCP tools (initial surface)
`search_exercises`, `get_exercise`, `put_exercise`, `archive_exercise`, `search_workouts`, `get_workout`, `create_workout`, `edit_workout(ops)`, `publish_workout`, `discard_draft`, `fill_block(random|search)`, `list_sessions`.
Programs (2026-12-14): `list_programs`, `get_program`, `create_program`, `edit_program(ops)`, `archive_program`, `unarchive_program`.
Later: `import_workout_from_url`.

### Seed
EB's seed library and its 4 presets (`exercise-blocks/src/data/workoutPresets.ts`) imported as published workouts (each a single block, or sensibly split).

## Programs (owner, 2026-12-14)

The next abstraction above the workout. "If you feel like training, do the next thing in the program."
- Rotation, not calendar. A program is an ordered list of slots, each pointing at a workout: `ProgramDoc { schemaVersion, name, rhythm?, notes?, mode: loop|once, slotSeq, slots: [{id, workout, label?}] }`. loop repeats; once is finished after its last slot (an 8-week plan is its 24 slots). The same workout may sit in several slots. A calendar mode would be a later schemaVersion bump with its own missed-day policy.
- Slot ids are "s<n>" from `slotSeq` and never reused, because sessions outlive slots.
- `rhythm`: optional free text, a soft week suggestion ("Mon+Tue A, Wed rest, Thu+Fri B, Sun rest"), shown as a muted line on the card. Advisory only: next-up ignores it. Claude is told it should set it when creating a program. Not structured weekdays (that would be a half-built calendar).
- No draft, publish or revisions for programs: a small household, a handful of users per deployment. One JSON doc row, edits go live, version-guarded single-statement writes, soft archive.
- Slots reference workouts by live id (a publish is what the slot plays next time); sessions keep pinning the workout revision.
- Sessions get `program_id` + `program_slot_id`, both or none, stamped on the device at Done. Insert-once is unchanged.
- Progress is derived per person, never stored: next = the first runnable slot after the last slot that person ran (newest by finish time, then session id). Archived or unpublished workouts' slots are skipped with a visible reason. Runs of removed slots stop counting. A run this device just recorded counts at once and never rolls back after sync.
- A run started from the workout list counts toward a program when that workout was the person's next slot in exactly one program; the finish screen shows a removable chip "Counts toward <Program> · <slot>".
- Seed: one program per A/B preset pair.
- Not now: an advisory per-week count (the rhythm covers the soft schedule), collaborative draft state for programs. (Sections/weeks: see Plans below.)

### Plans: weeks, slot notes, overrides (owner, 2026-12-16)

Goal: a program can be a finite plan ("these 3 workouts, 4 weeks"), annotated per week and per slot, and a slot can change numbers of its workout for that one run ("week 2: Jefferson curl 12 kg, burpees untouched") without copying the workout.
- ProgramDoc schemaVersion 2. The upcast from 1 is the identity (all new fields are optional); the bump makes an older SPA build prompt to reload instead of failing `.strict()`.
- Sections: `sections?: [{from: slotId, title, note?}]`. A section runs from its `from` slot to the slot before the next section's; slots before the first belong to none. Every `from` names a slot, at most one section per slot, ordered by slot position (the ops keep them sorted). `setSections` replaces them; `repeatAsWeeks{times, title}` takes the current slots as week 1 and appends copies (workout and label only) with "Week 1".."Week N" headings. Removing or moving a section's first slot passes the heading to the slot that followed it (or drops it when there is none, or that slot starts another section), so a header stays where it was.
- Slot `note`: free text (max 200) shown with the slot and in the runner. Never computed on.
- Slot `overrides`: a whitelisted subset of the workout's own edit ops (`setPrescription`, `updateBlock`) plus a guard `for` (the item's exercise id, the block's kind when the override was written). `applyOverrides` (shared/program/overrides.ts) replays them in order on the workout through `applyOps`; a failed guard or op skips that override with a reason and keeps the doc as it was before it. kg is only ever set, never calculated. MCP owns override editing and removal. The app displays changes read-only and flags stale entries. The in-app inspector and MCP `get_program(inspect_slot)` both compare the current published workout with the result of `applyOverrides`.
- No fallback to an older workout revision when an override no longer applies (owner asked; decided against): the plan runs the CURRENT published workout minus the broken override, and the breakage is shown. A workout edit is usually deliberate (an exercise dropped for an injury); silently running the old revision would undo it.
- Overrides apply only to a run started from the program slot (the `from` link). A run started from the workout list stays the plain workout even when it counts toward that slot; its pre-start screen says the slot has program changes.
- Sessions do not record override values: history knows the slot (tag) and the revision, not the changed numbers of that day. Known limit; no migration.
- Repointing a slot to another workout clears its overrides (they name the old workout's items) unless the same op sends new ones; the app confirms first.
- `updateBlock` overrides may only set the kinds' number fields (rounds, restSeconds, roundRestSeconds, minutes, workSeconds, intervalSeconds, targetMinutes). A sets mode, title or kind changes the block's structure (a mode switch rewrites every item's prescription), so it is a workout edit, not an override.
- Known limit: workout block and item ids are 1 + max, so a deleted item recreated with the same exercise (or a block recreated with the same kind) gets the old id back and inherits its override. The guard catches a different exercise or kind; the narrow same-exercise case is accepted.
- Known limit: the runner freezes overrides from the snapshot it has. An MCP edit made while the app is open applies once the snapshot refreshes, the same as a workout publish.
- The editor renders dividers and workouts as peer rows. Moving a divider changes its `from` via `setSections`. No empty weeks are stored. `undoRepeat` uses the same intact-layout check as MCP `can_undo_repeat` and keeps the slot counter monotonic.
- Moving across sections: a drop right before a section's first slot makes the slot that section's first (`moveSlot` `head: true`). Move up on a section's first slot keeps the order and passes the heading to the next slot (the slot ends the previous section); Move down on a section's last slot makes it the next section's first. When the heading has no other slot to pass to, it is removed, and the app asks first.

## Owner preferences that constrain design
- TypeScript, pydantic-style validation (zod here), types encode invariants.
- Mobile-first, phone in the gym; minimal tapping during a workout.
- Prefer careful, adaptable modeling over later migrations.
