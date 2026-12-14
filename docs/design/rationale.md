# worg design: block kinds as registered modules

## Problem

worg stores a workout as one versioned JSON doc of typed blocks (free, timed, emom, amrap, sets with straight/pyramid/drop) and has to keep two authoring paths identical: Claude over MCP (`edit_workout(ops)`) and a visual builder dispatching the same pure ops. The same doc must also become something a phone timer can play, feed a derived SQL index, survive schema evolution by upcasting, and move through draft -> publish -> revision under optimistic concurrency. The owner wants new kinds to be cheap and migrations rare. Constraints from `decisions.md`: zod union in `shared/`, ops `(doc, op) -> doc` in `shared/`, fillers shared, exercises referenced by live id and soft-deleted, sessions reference a revision, offline only for reading and for queued sessions. fridge-door gives the stack and two lessons: one batch per content write (its `writeContent`), and enum CHECKs in SQLite force table rebuilds (its migration 0005).

## Usage (caller's view)

Builder tile "Drop set" and Claude creating the same block go through one op:

```ts
// src/builder/BlockCard.tsx
dispatch([{ op: "addBlock", at: 2, block: { preset: "drop" } }]);
// a minute later, the user flips the mode toggle
dispatch([{ op: "updateBlock", blockId: "b3", patch: { mode: "pyramid" } }]); // sets.applyPatch reshapes item targets
```

```jsonc
// Claude -> edit_workout
{ "id": "upper-a", "expected_version": 7, "ops": [
  { "op": "replaceItem", "itemId": "i5", "exercise": "trx-row" },
  { "op": "setPrescription", "itemId": "i4", "prescription": { "sets": 4, "targets": [{ "reps": 8, "kg": 18 }] } },
  { "op": "addBlock", "block": { "kind": "emom", "title": "finisher", "minutes": 8,
      "items": [{ "exercise": "pull-up", "target": { "reps": 5 } }, "push-up"] } } ] }
// -> { version: 8, created: ["b5", "i9", "i10"], markdown: "...", draft_problems: [] }
// stale version -> { error: "conflict", current: { version: 9, ... } }
```

Worker, shared by REST and MCP:

```ts
const store = workoutStore(env.DB, { user, via: "mcp" }, loadLibrary);
const r = await store.edit(id, expectedVersion, ops);
if (!r.ok && r.reason === "conflict") return fail("Changed since you read it", r.current);
await store.publish(id, r.view.version); // no draft -> ok, nothing written
```

Runner and offline log:

```ts
const timeline = compileTimeline(revision.doc, lib);        // kinds -> segments
let s = start(timeline, Date.now());
({ state: s, cues } = step(timeline, s, { type: "tick", now: Date.now() }));
// Done:
await enqueueSession({ id: crypto.randomUUID(), workoutId, revisionId, finishedAt }, user);
```

Adding a kind: one `shared/kinds/<kind>.ts` calling `defineKind`, one key in `KINDS`, one editor in `KIND_EDITORS` (compile error until present), one identity upcast step.

## Shape

Data first. `WorkoutDoc = { schemaVersion, name, focus?, notes?, blocks: Block[] }`. A block is a flat object: envelope `{ id: "b<n>", kind, title?, note?, items }` plus its kind's fields. An item is `{ id: "i<n>", exercise, ...prescription }`, where the prescription is the kind's: none (free, timed), `{ target }` (emom, amrap), `{ sets, targets[] }` (sets). Item ids are unique across the doc, so `removeItem`/`replaceItem`/`moveItem` need no block id and survive moves. Ids are allocated as 1 + max, so `applyOps` needs no clock, rng or id generator and is deterministic.

Kind modules (`shared/kinds/*.ts`). Each kind writes a `KindSpec`: its field shape, prescription shape, cross-field `refine`, palette presets, docs paragraph, and the behaviours `create`, `newItem`, `applyPatch?`, `publishProblems`, `compile`, `estimateSeconds`, `summarize`, `variant`. `defineKind` derives the full block schema, the `updateBlock` patch schema and the `setPrescription` schema from the shapes, so the envelope is written once and a kind cannot hand-write a patch schema that disagrees with its block schema (per encode-lessons-in-structure). `registry.ts` is the single kind list: it derives `BlockKind`, the zod discriminated union, the palette and the MCP kinds reference, and it holds the one correlated-union cast that dispatches a `Block` to its module. Kind files are unimportable from outside `shared/kinds` (lint rule), so nobody adds a stray `switch (block.kind)`.

Ops (`shared/workout/ops.ts`) are kind-agnostic: 11 ops covering meta, block structure, item structure, and two kind-validated payload ops (`updateBlock.patch`, `setPrescription.prescription`). Each op is followed by a full `WorkoutDocSchema` parse, so every edit path is closed under the kinds' invariants and errors name the op index. `buildDoc` (create, seed, "big rewrite") is `emptyDoc + addBlock*`, so creation and editing share defaults and validation; there is no second write path (red flag: two ways to do one task). Fillers return exercise ids and are turned into one `addItems` op; randomness happens before an op exists, so ops stay replayable.

Runner. Kinds compile blocks to `Segment[]` (clock countdown/stopwatch/none, start auto|tap, end clock|tap, cues, lines). The player is a pure wall-clock state machine over segments and has no idea what a kind is. All five kinds map onto these primitives (table in `runner/timeline.ts`); every block opens with a `ready` countdown segment, its length a per-device setting (default 15s, Off allowed; owner decision 2026-12-14) (compile.ts), and rests inside a block start by themselves.

Storage. `workouts` holds identity, `published_doc` + `published_revision_id` (set together, enforced by a CHECK), `draft_doc`, `version` and `write_token`. `published_doc` is a copy of an immutable revision written in the same batch, so it cannot drift, and run-list reads need no join. Every write is one D1 batch: a version-guarded UPDATE first that also sets a fresh `write_token`, and every later statement guarded on that token, so a lost race writes nothing and returns `conflict` with the current view. Publish requires a `PublishableDoc` (branded by `checkPublishable`), is idempotent when there is no draft, and rewrites the derived `workout_exercises` rows in the same batch. `schemaVersion` sits inside the JSON so D1 drafts, revision rows and IndexedDB copies all go through one `readDoc` (upcast then parse). Stored revisions are never rewritten.

Offline. IndexedDB holds the library and published docs with their revision ids. A session is minted with a uuid at "Done", enqueued before the UI confirms, and replayed until the server answers new or duplicate (`ON CONFLICT DO NOTHING`). `person` comes from the login, and an entry flushes only under the login that queued it.

Interface depth. The public surface per consumer is small: MCP and REST see `workoutStore` (8 methods) and the op union; the builder sees `applyOps`, `PALETTE`, `KIND_EDITORS`; the runner sees `compileTimeline` + `step/view`. Hidden behind them: id allocation, mode reshaping, per-kind validation, index maintenance, revision writes, concurrency guards, upcasting.

Verdict on the registry seed. It beats a central union here, but narrowly and for a specific reason: each kind carries nine-plus pieces of knowledge (shape, prescription, defaults, mode reshaping, publish rules, compile, estimate, summary, index facet, palette, docs). With a central union those become nine exhaustive switches in nine files; the compiler catches a missing case, but the knowledge about "what an emom is" is smeared across the repo, and an agent editing `compile` for emom never sees its defaults. The registry keeps it in one ~80-line file. What the registry does not buy: kinds are still one closed union at the type level (that is desirable), upcasting stays central because it is about history across kinds, structural ops stay central because they are kind-agnostic, and the React editor needs a second, compile-checked file because UI cannot live in `shared/`. "One file per kind" is really "one file + one key + one editor".

## Synthesis decision

Arena run 2026-11-26 with four runners: candidate 1 (opus, kind registry), candidate 2 (fable, central union; **dropped out**, account spend limit hit mid-run), candidate 3 (sonnet, runner timeline as organizing center), and candidate 4 (haiku, minimal). The cross-judge (sonnet) scored them C1 27, C3 25, C4 18 out of 30 and recommended C1. The orchestrator's own criterion-by-criterion read agreed.

**Base: candidate 1.** It scores highest on builder/MCP compatibility (create is `emptyDoc + addBlock*`, fillers become one op, a single writer), on evolvability (`defineKind` derives the block, patch and prescription schemas, and the MCP kinds reference is generated from the registry), and on MCP ergonomics (op-indexed errors, generated tool docs). It also honors the owner's "modular, adaptable" priority.

**Convergence.** C1 and C3 arrived independently at the same core: one file per kind behind a registry, kinds compiling to a kind-blind timer primitive, id-addressed pure ops, fillers that emit ops, client-minted uuid sessions with `ON CONFLICT DO NOTHING`, and refusing a doc newer than the app. That is strong agreement on the shape.

Grafts:
1. `write_token` concurrency guard (C3). It replaces C1's `version = expected + 1` guard, which was a real race bug: the winning writer also lands on expected + 1, so the loser's index statements would run against the winner's doc.
2. `published_doc` on the workout row (C3 and the grounding). This resolves C1's open question 1 the way decisions.md specified: the row copy plus the pointer, set together.
3. Publish copies the draft inside SQL (`INSERT ... SELECT draft_doc ... WHERE version = v`, C3), so the draft never round-trips through the Worker.
4. A `Timing` union on `Segment` (C3 `Step`). A clock-less segment cannot have a start or cues, and a stopwatch cannot end on the clock.
5. Patch schemas carry no defaults (from the judge's finding, verified). zod 4 `.partial()` keeps `.default()`, which would reset defaulted fields on every `updateBlock`. Defaults live in `create` only.

Rejected:
- C4's SQL-derived index (`json_each` over the doc in SQL). It is race-safe, but SQL would read docs at their stored schema version (upcasting is TypeScript-only) and would duplicate doc-shape knowledge in SQL paths. The token guard gives the same safety with `indexRows` as the single definition.
- C3's uniform items with kind-owned `targets[]` arity. C1's per-kind prescriptions model the domain directly, while C3 needs `reconcile` to police an overloaded field.
- C4's `replaceDoc` op. C1's `buildDoc` already gives one path for create and rewrite.
- C3's DEFERRABLE FKs and enum CHECKs (fridge-door 0005 lesson: CHECK lists on growing enums force table rebuilds).

Verification (2026-11-26): `tsc --strict --noEmit` over all 18 `shared/` files against zod 4.6.7 and TypeScript 5 passes with 0 errors. A zod probe confirmed that refined objects work in `discriminatedUnion`, and that `.partial()` keeps defaults (hence graft 5). Not verified: D1 batch atomicity and the two-writer race under `wrangler dev` (open question 7).

## Tradeoffs accepted

- We accept one documented cast in `registry.ts` (TS can't correlate `KINDS[b.kind]` with a narrowed `b`) in exchange for no hand-written dispatch anywhere else.
- We accept a loose `BlockInputSchema` at the authoring boundary (kind unknown until `kind`/`preset` is read) in exchange for one authoring form for builder tiles and Claude; strictness returns immediately via the kind's patch/prescription schemas and the post-op parse.
- We accept re-parsing the whole doc after every op in exchange for errors that name the op and a guarantee no edit path skips validation. Docs are small (<= 30 blocks).
- We accept a second copy of the published doc on the workout row (next to its immutable revision) in exchange for join-free run-list reads and the row shape decisions.md specified; a CHECK ties the copy and the pointer together.
- We accept doc-wide schema versions (bumped even for an added kind) in exchange for a single linear upcast chain and a clean "newer, reload" signal for stale SPA caches.
- We accept that sets mode switching invents starting targets (drop: -20% kg) in exchange for every edit leaving a valid doc; the user edits the numbers after.

## Alternatives considered

- Central discriminated union with exhaustive switches per concern (`compile.ts`, `defaults.ts`, `summary.ts`, ...). Simpler to read top-down and no cast, but each kind's knowledge is spread over ~9 files; it exposes the same surface to callers and hides less per file. Lost on locality, not on safety.
- Open plugin registry (kinds registered at runtime, `Block` typed as `{ kind: string; [k]: unknown }`). Lets a kind be added without touching a list, but loses the closed union, narrowing and exhaustiveness, and pushes validation to runtime everywhere. Rejected: a household app with five kinds gains nothing from openness.
- Uniform block with nested `params` and uniform items `{ exercise, targets?: Target[] }` for every kind. Fewer types, but meaningless fields per kind (a timed item with targets, an emom with sets) and mode rules become prose. Rejected per model-the-domain.
- Separate kinds for drop and pyramid. Rejected by decisions.md and by the fact that they share every behaviour except target interpretation, which `mode` captures.
- Ops as kind-owned (each kind contributes its own op types to the union). Makes the MCP op list grow per kind and duplicates structural ops; replaced by the two kind-validated payload ops.

## Implementation reconciliation

U0 (tooling) and U1 (`shared/`), 2026-11-26. Every place the code departs from or adds to the sketch. None changes a public signature that callers in `worker/` or `src/` depend on except item 1 (an import path); all are additions or choices inside a body, so the shared contract (one schema, one op semantics, one filler path, kind-blind player) still holds and `tsc` over `worker/` and `src/` still passes.

1. `compileTimeline` moved from `runner/timeline.ts` to `runner/compile.ts`. Kind modules import `countdownCues` from `timeline.ts`, and `timeline.ts` imported the registry, so loading a kind module first evaluated the registry before that kind existed (a crash in tests). `timeline.ts` now imports no kind and no registry.
2. `BlockOf` infers an empty shape as nothing (`InferShape`). `z.infer` of an empty object shape is `Record<string, never>`, which made `free` and `timed` items unassignable.
3. `IndexRow` gained `itemId`, because `workout_exercises` has `item_id` in its primary key.
4. `upcast.ts` exports `STEPS` (for the contiguity test) and `upcast(json, steps, target)` (the chain alone, testable with fake steps). A newer doc throws `NewerDocError`, a subclass of `StoredDocError`, so callers can tell "reload" from "corrupt".
5. `kinds/kind.ts` exports `EditRejected`. Registry helpers throw it for an impossible edit; `applyOps` turns only that class into an op-indexed error and rethrows anything else, so a bug stays a bug.
6. Added helpers: `exerciseLabel(lib, id)` in `exercise.ts` (name, "L/R", "(archived)", or the bare id), `lineOf` and `isLeftRight` in `runner/timeline.ts`.
7. `summarize` contract: the settings line first, then exactly one line per item in order. `docToMarkdown` pairs those lines with item ids.
8. `setItemPrescription` (and so the `setPrescription` op) merges over the item's current prescription before the strict parse, so `{ exercise, sets: 5 }` in authoring form and `{ targets }` alone in an op both work.
9. `buildDoc` parses its input with `WorkoutDocInputSchema` first; invalid meta returns `opIndex: -1`. Otherwise block i is op i.
10. `sets` timed targets are not doubled for leftRight. The sketch's compile TODO said `seconds * 2`, which contradicts the owner decision that durations are always the total. A drop chain is always a no-clock, tap-ended segment with the chain in `Line.drops`.
11. `emom` switch cue: for a leftRight item with a seconds target it sits at half the target, not half the interval; a reps target gets none. The side switch belongs to the work, not to the minute.
12. Rest segments carry no lines; the runner previews the next segment through `view().next`.
13. `Cue.at` is seconds since the segment's clock started, and `firedUpTo` holds the seconds already checked. A tick that crosses segments returns only the cues of the last segment that had any due, at most one per sound.
14. Player: every event first catches the clock up to its `now`. `back` restarts the previous segment. Paused and waiting-for-tap are told apart without a new state field (waiting means a tap-start segment whose clock never ran).
15. Defaults the sketch left open: `amrap` 12 minutes, 10 reps per item.
16. `equipmentInUse` excludes archived exercises.
17. `randomPick` takes one exclude set and returns fewer than `count` rather than repeat. `fillOp` does the fallback: first excluding the whole workout, then only the target block plus the first picks.
18. Registry dispatch casts once to a loosely typed module view (`mod(kind)`) instead of the sketch's generic `mod<K>(b)`. Still one cast.
19. U0 placeholders `worker/index.ts`, `src/main.tsx` and `index.html` exist so `vite build` and `wrangler` have entries. The D1 spike runs on Miniflare's D1 directly; fridge-door's `fakeD1` wraps `node:sqlite` with its own BEGIN/ROLLBACK and so could not prove D1 semantics.

U2 (`worker/`), 2026-11-26. The store signatures in the `workouts.ts` sketch are unchanged except items 20 and 21; `migrations/0001_init.sql` needed no change.

20. `Actor.via` gained `"seed"`, the third revision source the migration already names, so U3 can publish seed workouts through the store without changing its signature.
21. `McpContext` gained `library`, a per-request memoized loader that the store shares, so one tool call reads the library once. REST does the same (`memo` in `app.ts`). `origin` stays in the context but is unused until the SPA has routes worth linking to.
22. `WorkoutView.published.publishedAt/publishedBy` come from a primary-key join on `workout_revisions`; the row carries the doc copy, not the metadata, so no column was added.
23. Ordering of the idempotent checks: publish with no draft, discard with nothing left to discard, and archive of an archived workout return ok before the version is compared, so a retry with the old version succeeds. Only a real write compares the version.
24. Discard on a never-published workout keeps `draft_doc` (the CHECK needs content) and sets `archived_at`; a second discard is a no-op.
25. `rebuildIndex` changes no workout row, so it guards each workout's statements on that row's current `write_token`: a write that lands during the rebuild changes the token and the rebuild skips that workout (the write rebuilt its own rows).
26. The `kind`/`variant` filter of `list` reads the index, which has one row per item, so a block without items is invisible to it. Drafts with empty blocks are the only case.
27. Edits on an archived workout are allowed and leave it archived (restore it with unarchive, item 36).
28. The sketch's server instructions pointed at "get_workout's `kinds`". get_workout returns no kinds; the reference lives in the create_workout and edit_workout descriptions and the `worg://kinds` resource. `worg://muscle-groups` and `worg://equipment` (derived from the library) are implemented as the sketch's TODO said.
29. MCP results: every workout read or write returns one shape (`describeWorkout`): `version`, `status`, the editable doc as JSON and as markdown with ids, estimated minutes, the draft's publish problems, the published revision (with its own markdown only when a draft differs). Conflicts carry the same shape as `current`. `list_sessions` adds `workout_name` and defaults `since` to 30 days ago; REST has no default.
30. REST error mapping: 400 `validation` with zod issue paths (`ops.2.blockId` names the op), 404, 409 `conflict` with `current`, 422 `invalid_op` with `opIndex` and `message` from ops.ts, 422 `not_publishable` with `problems`, 503 `newer_doc` for `NewerDocError`, 500 `corrupt_doc` for any other `StoredDocError`. Sessions answer 201 new, 200 duplicate, 422 `revision_mismatch`.
31. REST routes beyond the module map's list: `GET /api/snapshot` (library with archived exercises plus every live workout, for the offline cache), exercise create/replace/archive (the MCP tools need the same functions anyway), and `POST /api/admin/reindex`. There is no REST fill route: the builder runs the shared fillers itself and sends the resulting `addItems` op.
32. Auth is fridge-door's without the `IMPORT_TOKEN` bearer routes. worg has no `shared/schema`, so `User`/`UserSchema` live in `worker/session.ts`; cookies are `worg_session`/`worg_oauth_state`. `.dev.vars.example` (SESSION_SECRET, DEV_LOGIN, MCP_RESOURCE) is new and `predev` copies it, as in fridge-door.
33. Exercise search runs the shared `searchExercises` over the loaded library (no SQL search). It skips archived exercises, so `include_archived` searches the archived ones as a second library and lists them after the active hits. A replace in the same millisecond as the previous write moves `updated_at` forward by 1 ms so the concurrency token still changes.
34. ~~No `archive_workout` MCP tool~~ Superseded by item 37 (owner, 2026-11-26).
35. Worker tests run the worker code in node against Miniflare's D1 and KV (`test/worker/miniflare.ts`), not fridge-door's fakes; `vitest.config.ts` aliases `cloudflare:workers` as fridge-door does so `workers-oauth-provider` loads in node.
36. `workoutStore.unarchive(id, expectedVersion)` (owner, 2026-11-26): same version/write_token protocol as archive, idempotent (a live workout returns ok and nothing is written). It clears `archived_at` only, so the published version and any draft come back as they were; a never-published workout that discard archived returns as a draft. REST `POST /api/workouts/:id/unarchive` and MCP `unarchive_workout`.
37. MCP `archive_workout` (owner, 2026-11-26), for published and unpublished workouts, described as hiding from lists and reversible with `unarchive_workout`. `discard_draft`'s description now says the archived workout can be restored that way.
38. Archived workouts are findable: `WorkoutFilter.includeArchived` (default false), exposed as `include_archived` on `search_workouts` (rows carry `archived`) and `GET /api/workouts?include_archived=true`. An archived workout appears in the layer(s) it has content in, so a discarded never-published one is found with layer `draft`.

U3 (seed) and U4a (first screens), 2026-11-27.

39. EB has 8 presets now (Lower + Core A/B, Upper A/B, Mobility A/B, HIIT A/B), not the 4 decisions.md names; all 8 are seeded. Workout ids are the slug of the name, which equals EB's preset id for every one of them.
40. EB data is vendored, not imported across repos: `scripts/vendor-eb-seed.mjs` writes `worker/seedData.ts` (EB shapes, with the EB commit), and `worker/seed.ts` holds the mapping, so the mapping is testable and the Worker builds without a sibling checkout.
41. Exercise mapping: EB ids are kept (presets reference them), so the seed inserts through a new `insertExercisesKeepingIds` (`INSERT ... ON CONFLICT(id) DO NOTHING`) instead of `createExercise`, which slugs the name. Only the EB tags `dumbbell`, `trx`, `hyper-bench` become equipment; kit EB never tagged (bands, foam roller, plyo box, ball, bar) has no equipment value yet. EB's `inventory:*` provenance tags stay as tags and the SPA hides them.
42. Preset mapping: each preset is one `timed` block ("Circuit", 60s work, 15s rest, 1 round), items in EB's play order (stable sort warmup -> work -> peak, as EB's `buildWorkout`). 60s is EB's default `exerciseSeconds` and is the total for both sides. Deviations from EB's timer: EB beeps at the half of every exercise, worg's `timed` only for leftRight ones (decisions.md); EB rests with an open stopwatch until the next tap, worg's `timed` has no tap-to-start rest, so the seed uses a fixed 15s rest. A tap-started rest for `timed` would be a new kind field.
43. Seed is idempotent and local only: `POST /api/dev/seed` answers 404 unless DEV_LOGIN=true on a loopback host (the dev login's gate, now exported as `devLoginEnabled`); `npm run seed` logs in through the dev login and calls it. A preset whose id exists is skipped, except a never-published, unarchived one, which is published (a seed that stopped half way). Revisions record source `seed`. The vendored data (about 87 KB) is bundled into the Worker.
44. U4a SPA reads `GET /api/snapshot` into memory (`src/store/snapshot.ts`, docs through `readDoc`) with plain fetch; no IndexedDB, service worker or outbox yet (U4b). "Mark done" posts the session directly with a uuid minted once per finish screen, so a retry is the same session. `src/store/outbox.ts` stays a stub.
45. Runner (`src/runner/RunPage.tsx`): the player is fed a 200ms tick; the big button does the one thing the moment needs (resume, start rest, +1 round, done, else pause). "End workout" leaves the player and shows the finish screen (a partial run can still be marked done); the player has no end event. For a leftRight line under a countdown the screen shows "side 1"/"side 2" from the switch cue. Audio keeps EB's iOS mute-switch workaround; the signals themselves are in decisions.md "Running and logging" (2026-12-03).

U4b (builder), 2026-11-27.

46. Routes `/drafts` (household drafts from `GET /api/workouts?layer=draft`, newest edit first, with "New workout") and `/workouts/:id/edit` (the builder). The header gets a Drafts tab; below 30rem the user name moves into the log-out tooltip so three tabs fit a 360px phone. A published workout's page has "Edit" (or "Edit draft" when one is pending, from a new `hasDraft` on the snapshot) and a note that the run list plays the published version until publish.
47. The send discipline of `useWorkoutDraft` lives in a pure reducer, `src/builder/draftMachine.ts` (tested in `test/builder/draftMachine.test.ts`); the hook only feeds it responses. `DraftState` differs from the sketch: a conflict is a `notice` on the ready state (status pill "Reloaded", banner "Updated by <who>"), not a separate status, because after the reload the user keeps editing the reloaded doc. The next edit clears the notice. "Who" is the draft's `updatedBy`, else the publisher. Ops are normalized through JSON before the local apply, so the optimistic doc is built from exactly what the server receives. A failed request (network, 5xx) undoes the change with a notice; there is no read-only offline mode yet. Review fixes (PR #3) tightened this, see item 54.
48. `KindEditor.ItemPrescription` is nullable: `free` and `timed` items carry no prescription. `editorFor(block)` holds the one cast from a `Block` to its editor, like the registry's `mod`.
49. Ops cannot clear an optional kind field: `updateBlock` merges the patch, and JSON has no `undefined`. Clearing `free.targetMinutes` (back to a stopwatch) or `timed.roundRestSeconds` (back to "same as rest") is sent as `changeKind` to the same kind plus `updateBlock` with the other fields, in one atomic batch. Open: a `null` meaning "clear" in `updateBlock` patches would serve MCP too.
50. Sets editors: changing the set count of a pyramid item resizes its targets in the same `setPrescription` (repeat the last, or cut from the end), so the refine rule holds. "+ add drop" appends a step with the same amount at 80% of the last load; this is the builder's own starting point, `sets.ts` mode reshaping (which also takes two reps off) is unchanged. Number fields commit on blur or Enter and clamp to the schema's range; steppers commit at once.
51. Fillers: "Fill randomly" and "From search" open one sheet that previews the `addItems` op `fillOp` returns (random can be re-rolled with Shuffle) and dispatches that op unchanged. "From search" is `fillOp` mode `search` (top N matches not in the workout yet); hand-picking several results in the "+ Exercise" picker dispatches one `addItems` with the ticked ids.
52. Drag to reorder is a small pointer-events hook (`src/builder/drag.ts`, geometry in `dropGeometry.ts`), no dependency: the handle has `touch-action: none` and pointer capture, geometry is measured once at pointerdown in page coordinates, and the page autoscrolls near the screen edges. Items share one drag group across blocks, so an item can be dragged into another block (`moveItem` with `toBlockId`); a drop onto a full block (20 items) is ignored. Up/down buttons (block menu and item menu) and a "Move to..." select are the accessible fallback.
53. Publish waits until every dispatched op is confirmed, then publishes at the confirmed version, refreshes the snapshot and opens the workout page. It is disabled with a reason while there are publish problems, when there is no draft ("No changes since the last publish") or while the workout is archived. Discard of a never-published workout archives it and returns to Drafts, where "Show archived drafts" lists it with Restore (`unarchive`); the builder shows the same Restore on an archived workout.
54. Review fixes to the builder (PR #3). The draft machine now: (a) locks on publish / discard / restore, refusing edits (the editor is a disabled fieldset) until the action settles, and runs the action only if every save flushed after the lock succeeded as ours, else it aborts with "Not published: ..." (`Lock.outcome`); (b) on a rejected or failed batch drops every unsent edit with the rollback, no targeted rebasing, and the notice counts the lost changes; (c) treats a save answered with a version beyond expected + 1 as a conflict (reload, nothing replayed); (d) sends at most 50 ops per batch, never splitting one dispatch. Number and text fields commit on blur only after typing (focus and blur on 12.3 min no longer writes 12.5). A drag cancels on `lostpointercapture` or when the grabbed row unmounts. Confirmed saves update the snapshot's `hasDraft`, so the workout page shows "Edit draft" after the first save. `moveItem` (shared, so MCP too) keeps an item's prescription only if the target block accepts it (same kind and a valid block afterwards), else gives it the target's default for a new item; before, moving between sets blocks of different modes failed.

Sets ladder model (schema v2), 2026-11-29.

55. `sets` follows Rounds > Sets > Reps. Straight is unchanged: `sets` x one target, `restSeconds` between sets (default 90), no rounds (refine: `rounds` must be 1). Pyramid and drop are chains generated by a ladder `{top: Target, step}` on the item: drop = top, top-step, ... while > 0; pyramid = the same mirrored, top in the middle, always odd. `shared/ladder.ts` holds the one chain function, used by the kind (setPrescription, mode switches, MCP) and by the builder, so a ladder sent over MCP gives exactly the builder's chain. The ladder runs in the top's unit (reps or seconds); kg is never calculated: a step keeps its kg by index, else copies the top's, and the top step always takes the top's kg. `targets` stays what the runner plays; the ladder is only the generator.
56. Block fields are always present: `mode`, `restSeconds` (rest after each set: between sets for straight, default 90, and pyramid, default 30; between drops for drop, default 0), `rounds` (default 1), `roundRestSeconds` (default 90). Always present rather than optional because ops can't clear an optional field (item 49). `restSeconds` keeps one meaning across modes, "the rest inside a round", which is why a drop's old rest moves to `roundRestSeconds` in the upcast.
57. Item `sets` is derived for pyramid (= steps) and drop (= 1) by `sets.applyPrescription`, a new optional `KindSpec` hook that replaces setPrescription's shallow merge before the strict parse. Its rules for pyramid/drop: `ladder` without `targets` calculates the chain; `targets` without `ladder` hand-sets the chain and drops the ladder; both together are stored as given (the builder's single-step edit); `ladder: null` drops it. Any ladder sent is checked: a chain over 40 steps, or a drop with nothing to drop, is rejected with a reason. A `sets` that differs from the derived value is rejected rather than overwritten, so a v1-shaped drop from MCP (`sets: 3` meaning "repeat the chain") fails with "a drop set is one set; use the block's rounds to repeat it" instead of silently changing meaning. Only top and step recalculate a chain; changing `rounds` leaves hand edits alone.
58. Mode switch (`reshape`, still the one converter for the builder toggle and MCP `updateBlock({mode})`): keeps the top target (the ladder's, else the largest). Into straight: 3 sets of it. Into pyramid/drop: the item's ladder if it fits, else one from the top with step 2 (reps) or 10 (seconds), widened until the chain fits 40 steps. `restSeconds` resets to the new mode's default, `rounds` to 1 into straight and is kept otherwise.
59. Runner: pyramid plays step k of every item in turn, then the rest between sets (tap to start); a shorter chain drops out at the end. Drop with no rest between drops is one tap segment showing the chain (as before); with a rest, each drop is its own segment and the rests between drops start by themselves. The rest between rounds waits for a tap. Headings: "Round 2/3 · Set 4/11 · A", "Top", "Drop 2/5". `Line.chain` carries the chain and the current step, which the runner shows as a row with the current step highlighted. The runner heading now shows rest headings too ("Rest between rounds").
60. Upcast v1 -> v2: straight and pyramid gain `rounds: 1, roundRestSeconds: 90` and keep their meaning (a v1 pyramid keeps its chain, no ladder). A v1 drop's sets become rounds (the largest `sets` of its items), its rest becomes the rest between rounds, the rest between drops is 0 and every item is one set. Lossy edge: in a v1 drop block whose items had different set counts, the items with fewer sets now run every round.
61. Builder: pyramid/drop items show a highlighted Top (amount, unit, kg) and a Step; the chain is a bar chart (height by value, top bar darker), a tapped bar edits that one step (amount and kg), and a step that differs from the calculated value is striped. A chain without a ladder (v1 or hand-set over MCP) shows a ladder guessed from it and nothing striped. Block card pills come from a new optional `KindSpec.facets(block)` (registry `blockFacets`): sets gives its mode and, for 2 / 3+ items, superset / giant set, computed in one place that `summarize` also uses. Chains are drawn by one component, `src/components/ChainBars.tsx` (builder, runner), with the top bar from `ladder.chainTop` (the ladder's top index, else the largest step); `Line.chain` carries that `top`. Info popovers ("i" next to Top, Step, Rounds, the rests and the mode) read `shared/glossary.ts`, which the sets kind `docs` also uses for its terms and defaults.
62. Help page `/help` ("Block types", linked from a "?" in the header and in the builder): jump chips from the registry's kinds, one card per kind and per sets variant (straight, superset, giant set, pyramid, drop) with the kind pill, the block's facets, the glossary text, a strip drawn by `compileTimeline` over a built-in example (timed work accent, rest blue, tap-ended grey; a block whose segments carry a chain shows it with ChainBars instead) and "Try it". Examples live in `shared/workout/demos.ts` with their own in-memory library ("Exercise A/B/C"), never in the database; demos are typed as authoring-form blocks (kind and facets come from the built block); `test/shared/demos.test.ts` checks every registered kind and every sets variant has one that builds, is publishable and compiles. "Try it" opens `/help/try/<id>`, the real runner fed a `RunSource` that settles the differences where it is built (back link, whether leaving asks first, a "Demo · not saved" banner, and a finish screen that records nothing: no session, no API write), so the runner itself never asks whether it plays a demo. The route needs no snapshot, so it renders before the library loads. The router now ignores a `#fragment`, so "back" lands on the card.

## Open questions and risks

1. ~~Published doc by pointer~~ Resolved in synthesis: the row carries `published_doc` (graft 2).
2. ~~Discard on a never-published workout~~ Resolved 2026-11-26 (owner): it archives the workout.
3. ~~leftRight seconds~~ Resolved 2026-11-26 (owner): durations are always the total across both sides in every kind; L/R shows next to the exercise name; one halfway beep switches sides. Nothing is doubled.
4. ~~Equipment enum vs free text~~ Resolved 2026-11-26 (owner): free text normalized to a slug; suggestions derived from values in use (`equipmentInUse`).
5. ~~AMRAP cues~~ Resolved 2026-11-26 (owner): one halfway beep, then 3-2-1 and end. The `switch` cue became a generic `halfway` cue serving both side switches and AMRAP pacing. Superseded 2026-12-03 (owner): AMRAP pacing dropped, the cue is `switch` again and only switches sides.
6. ~~zod 4 refined union options~~ Verified 2026-11-26 (zod 4.6.7): they work.
7. ~~D1 batch atomicity~~ Verified 2026-11-26 against Miniflare D1 (`test/worker/d1Spike.test.ts`): a batch whose last statement fails rolls back the earlier ones, and of two concurrent writers on one expected version exactly one wins while the loser's token-guarded DELETE/INSERT change 0 rows (25 rounds). With the guard removed the test fails. Production D1 is not exercised.
8. Risk: per-op validation on the client during drag might feel slow on old phones. Measure with a 30-block doc before optimizing. Still unmeasured after U4b: a drag dispatches one op on drop (not per move), so the cost is one applyOps per gesture.
9. ~~Archived workouts have no way back~~ Resolved 2026-11-26 (owner): unarchive in the store, REST and MCP, and archived workouts are findable with `include_archived` (items 36-38).

## Next implementation step

Implement `kind.ts` `defineKind` + `registry.ts` + `sets.ts`, then `applyOps` and `buildDoc` with `examples.ts` `UPPER_A` as the first test (build, then `compileTimeline` segment counts).
