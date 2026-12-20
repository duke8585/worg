# worg module map

Files marked `*` are sketched in this package; the rest are named for completeness and follow fridge-door.

```
shared/                         domain logic, imported by Worker and SPA; no I/O
  exercise.ts *                 Exercise schema, MuscleGroup/Equipment lists, Library (Map by id)
  target.ts *                   Target {reps}|{seconds} (+kg), per-side rule for leftRight
  ladder.ts                     pyramid/drop chain from {top, step}: the one function the sets kind and builder share
  glossary.ts                   every term explanation (builder info popovers, sets kind docs)
  storedDoc.ts                  generic upcast step chain, StoredDocError/NewerDocError, parseStored
  time.ts                       normalizeInstant: the one ISO instant normalizer (finishedAt, since)
  session.ts *                  SessionInput (client-minted uuid, optional program tag), Session
  fillers.ts *                  searchExercises, randomPick (EB routine.ts port), fillOp -> addItems op
  kinds/                        one file per block kind; nothing outside imports these except registry
    kind.ts *                   KindSpec/KindModule contract, defineKind (derives schema/patch/prescription), ids
    registry.ts *               THE kind list; BlockSchema union; dispatch fns; PALETTE; kindsReference()
    free.ts *                   stopwatch / target duration, tap done
    timed.ts *                  work/rest x rounds, items cycle; tabata/circuit presets
    emom.ts *                   minute m -> item m mod n or all items
    amrap.ts *                  one countdown, all items, tap round counter
    sets.ts *                   sets x targets, superset group, mode straight|pyramid|drop, ladder + rounds, mode reshaping
  workout/
    doc.ts *                    WorkoutDoc (stored) + WorkoutDocInput (authoring); checkPublishable -> PublishableDoc
    upcast.ts *                 readDoc(json): the only way stored JSON becomes a WorkoutDoc; step chain
    ops.ts *                    EditOp union, applyOps (pure, all-or-nothing, re-validates), buildDoc, id allocation
    derive.ts *                 indexRows, estimateSeconds, docToMarkdown
    examples.ts *               Upper A in authoring form (fixture + seed shape)
    demos.ts                    help page examples (one per kind and sets variant) + their in-memory library
  program/
    doc.ts                      ProgramDoc v2 (slots with never-reused ids, note, overrides; sections) + ProgramDocInput + ProgramTag; readProgramDoc via storedDoc
    ops.ts                      ProgramOp union (incl. setSections, repeatAsWeeks, undoRepeat), applyProgramOps (pure, all-or-nothing), buildProgramDoc, programToMarkdown
    overrides.ts                applyOverrides / describeOverride: a slot's overrides replayed on a workout doc through applyOps, guarded
    progress.ts                 nextUp / whatsNext / tagFor: where a person stands, derived from their tagged runs; sectionOf, placeLabel
  runner/
    timeline.ts *               Segment/Clock/Cue/Timeline types; compileTimeline via registry
    player.ts *                 pure wall-clock state machine over segments; emits cues

worker/
  index.ts                      routes: /mcp (OAuth provider), /api/*, assets (copy fridge-door)
  auth.ts, oauth.ts, session.ts copied from fridge-door (LOGINS allowlist, Google/GitHub, KV state)
  app.ts                        REST: GET snapshot, POST /workouts, POST /workouts/:id/ops|publish|discard, /programs, POST /sessions
  workouts.ts *                 workoutStore: the only writer of workouts/revisions/index; OCC batches
  programs.ts                   programStore: the only writer of programs; version-guarded single-statement writes (RETURNING);
                                slotAvailability, slotAllocated
  slug.ts                       slugify, freeSlug, insertWithFreeSlug (ids from names, all three stores)
  exercises.ts                  exercise CRUD with updated_at concurrency, archive
  sessions.ts *                 recordSession (insert-once, program tag), listSessions, latestRuns
  mcp.ts *                      tool registrations; descriptions embed kindsReference()
  mcp/tool.ts                   McpContext, ok/fail, annotations shared by the tool modules
  mcp/programs.ts               registerProgramTools: the six program tools; override status per slot and write warnings
  seed.ts                       EB seedExercises (tags -> equipment) + presets -> buildDoc -> publish (source 'seed'); A/B pairs -> programs;
                                a 3-week plan demo (PLAN_WORKOUT, PLAN_PROGRAM)

migrations/
  0001_init.sql *               exercises, workouts, workout_revisions, workout_exercises (derived), sessions
  0003_programs.sql             programs; sessions.program_id / program_slot_id (both or none)

src/                            SPA (React + idb, like fridge-door)
  store/idb.ts                  IndexedDB: library, published workouts (doc + revisionId), outbox
  store/snapshot.ts             fetch /api/snapshot -> IndexedDB; docs go through readDoc on read
  store/outbox.ts *             offline session queue
  builder/useWorkoutDraft.ts *  optimistic applyOps + serialized op batches + conflict reload
  builder/useProgramEdit.ts     the same for programs, smaller: local applyProgramOps, ordered batches, conflict reload
  pages/ProgramsPage.tsx        my next slot per program, most due first, Start
  pages/ProgramPage.tsx         next for me + the program editor (section headings, slot notes, program changes)
  components/SaveStatus.tsx     Notice, SaveStatus, statusOf, SavePill, NoticeBanner: shared by both editors
  builder/programRows.ts        map mixed workout and divider drops to program operations
  components/WorkoutInspector.tsx  full-screen comparison with folding and scroll restoration
  lib/jsonChanges.ts            unified line diff with independent line numbers
  components/ConfirmAction.tsx  two-tap removal, discard and archive chip
  components/program.tsx        runHref, NextLine, StartLink, SkippedNote, slotChanges, PlanChanges
  builder/kindEditors.tsx *     per-kind field editors, mapped type over BlockKind (compile error if missing)
  builder/BlockCard.tsx         generic block chrome: drag, add/remove items, filler buttons
  runner/RunPage.tsx            renders player.view(); turns cues and taps into signals; applies a program slot's overrides
  runner/audio.ts               signals: one envelope per signal drives the beep, vibration and the pulse level
  runner/CuePulse.tsx           radial pulse from the clock, reads audio.ts pulseLevel() each frame
  sw.ts                         service worker: shell cache
```

## Enforced boundaries

- `shared/kinds/*.ts` (except `registry.ts`, `kind.ts` types) is importable only from `shared/kinds/registry.ts`: biome `noRestrictedImports` (biome.json overrides) on `**/kinds/{free,timed,emom,amrap,sets}`. Tests are exempt, since kind unit tests need the module. Everything else uses registry functions, so no file outside `shared/kinds` switches on `block.kind` to get behaviour (narrowing for display is fine).
- Stored JSON is parsed only by `readDoc` (`upcast.ts`): biome bans importing `WorkoutDocSchema` anywhere in `worker/` and `src/`. `WorkoutDocInputSchema` (for incoming docs) stays importable. The same holds for programs: `ProgramDocSchema` is banned there, `readProgramDoc` is the way in.
- Writes to `workouts`, `workout_revisions`, `workout_exercises` exist only in `worker/workouts.ts`, writes to `programs` only in `worker/programs.ts`: `test/boundaries.test.ts` maps each table to its owner and fails when another file under `worker/`, `src/` or `shared/` contains an INSERT/UPDATE/DELETE on it.

## Adding a block kind

1. `shared/kinds/<kind>.ts` with `defineKind({...})`.
2. One entry in `KINDS` in `registry.ts`.
3. One entry in `KIND_EDITORS` (compile error until added).
4. Bump `CURRENT_SCHEMA_VERSION` with an identity step. Old docs need no rewrite, but the bump lets an old cached SPA tell "doc is newer than me, reload" apart from "doc is corrupt" when it meets the new kind.
