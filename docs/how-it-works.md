# How worg works

The domain has four nouns, each built on the one before it.

```text
exercise   one movement in the shared library            "Jefferson curl", L/R or single, warmup|work|peak
  block    a typed group of exercises with a clock rule  sets x reps, intervals, EMOM, AMRAP, free
    workout  an ordered list of blocks, draft -> published  "Upper A", about 10 min
      program  an ordered list of workout slots            "3-week plan": Week 1 A B C, Week 2 ...
```

A run of a workout is a **session**.
Sessions are the only per-person state: where you stand in a program is computed from your sessions and never stored separately.

## 1. Exercises

<img src="screenshots/exercises.png" width="240" align="right" alt="Exercise list with muscle group and equipment filters">

The household shares one exercise library.

| Field | Example | Notes |
|---|---|---|
| `id` | `jefferson-curl` | slug, never reused |
| `groups` | `["hamstrings", "back"]` | fixed muscle-group list |
| `equipment` | `["dumbbell"]` | free text, normalized to a slug; suggestions come from values already in use |
| `sideMode` | `leftRight` | shows L/R; durations are the total for both sides, with a double beep at the half |
| `intensity` | `warmup` | presets sort warmup -> work -> peak |
| `videoUrl` | `https://youtu.be/...?t=352` | optional; otherwise a play icon opens a YouTube Shorts search for the name |

Exercises are archived, never deleted, so old workouts keep resolving.

<br clear="right">

## 2. Block kinds

Every block is one of five kinds.
Each kind lives in its own file under `shared/kinds/`, and `registry.ts` is the only file that imports them.

| Kind | Clock | Example |
|---|---|---|
| `free` | stopwatch or target duration, tap done | 10 min handstand practice |
| `timed` | work/rest x rounds, items cycle A -> B -> C | 45s on / 15s off circuit, tabata |
| `emom` | rotate one exercise per interval, or set `allEachMinute: true` to do the whole list on one clock each time (manual side changes for multiple items) | 8 min: pull-ups, push-ups alternating |
| `amrap` | one countdown, tap a round counter | 12 min of burpees + squats |
| `sets` | sets x targets, rest timer between sets | 4 x 8 @ 16kg, supersets, pyramid, drop |

In an EMOM, **Rotate one** alternates between exercises. **All each interval** puts the whole list on one clock.
For example, do 5 swings, 5 high pulls and 5 thrusters each minute, then rest until the next minute.
Try both modes in Help under EMOM.

For a 30-minute swing ladder, choose **Rotate one**, set 30 minutes and add 30 swing entries with the target for each minute.
EMOM blocks allow 30 entries. Other blocks allow 20.

`sets` has a ladder model: rounds > sets > reps.
Pyramid and drop chains are computed from a top value and a step, and weights are never computed:

```text
drop     top 11, step 2   ->  11 9 7 5 3 1                    one set, no rest between drops
pyramid  top 11, step 2   ->  1 3 5 7 9 11 9 7 5 3 1          each step is a set
rounds 3                  ->  repeat the whole chain 3 times, roundRestSeconds between
```

## 3. Workouts

<img src="screenshots/builder.png" width="240" align="right" alt="Builder with a published workout open as a draft">

This is a workout in authoring form, the same shape Claude sends to `create_workout` (`shared/workout/examples.ts`):

```json
{
  "name": "Upper A",
  "focus": "Horizontal push, vertical pull",
  "blocks": [
    { "kind": "timed", "title": "warmup", "workSeconds": 45, "restSeconds": 15, "rounds": 1,
      "items": ["wall-angels", "db-halo", "dead-hang"] },
    { "preset": "superset", "title": "strength", "restSeconds": 90,
      "items": [
        { "exercise": "db-floor-press", "sets": 4, "targets": [{ "reps": 8, "kg": 16 }] },
        { "exercise": "trx-face-pull",  "sets": 4, "targets": [{ "reps": 8 }] } ] },
    { "kind": "emom", "title": "finisher", "minutes": 8,
      "items": [
        { "exercise": "pull-up", "target": { "reps": 5 } },
        { "exercise": "push-up", "target": { "reps": 12 } } ] }
  ]
}
```

The lifecycle:

```text
create            -> draft (not in the run list)
edit ops          -> draft only; everyone keeps running the published version
publish           -> new revision; sessions record which revision they ran
discard_draft     -> back to the last published revision
```

Edits are small operations (`addBlock`, `updateBlock`, `moveItem`, ...), applied all-or-nothing by `shared/workout/ops.ts`.
Every write carries `expected_version`, so a phone and Claude editing at the same time get a conflict instead of a silent overwrite.

<br clear="right">

## 4. Programs

<p>
  <img src="screenshots/program.png" width="240" alt="Program page: next for you, week headings">
  <img src="screenshots/program-slot.png" width="240" alt="An expanded slot with a note and a weight change">
  <img src="screenshots/inspector.png" width="240" alt="Full-screen JSON diff of a slot's change">
</p>

A program is an ordered list of workout slots, with a mode:

| Mode | After the last slot | Use it for |
|---|---|---|
| `loop` | back to the first slot | A/B rotations |
| `once` | done | a 3-week plan |

Optional extras:

- **Sections** are dividers such as "Week 2" with a note. **Repeat as weeks** turns a rotation into 2 to 12 weeks.
- **Slot notes**, for example "Jefferson curl heavier this week".
- **Overrides** change one slot's copy of a workout without editing the workout, for example `setPrescription` on the Jefferson curl: `3 x 8 @ 8kg -> 3 x 8 @ 12kg`. Only MCP writes them. The app shows them and the `{ }` inspector diffs the published workout against the effective one.

An override records what it expected to find.
If the workout changes underneath it (for example, the exercise is swapped), the override is skipped with a reason and the others still apply.

Where each person stands:

```text
nextUp(program, my sessions)
  slots I already ran, in order, tagged with this program
  -> the first slot after my latest one
  loop: wrap around    once: done after the last
```

A run started from the workout list counts toward a program when it was your next slot in exactly one program.
The finish screen shows a removable chip that says so.

## 5. The runner

<p>
  <img src="screenshots/runner-light.png" width="240" alt="Runner get-ready countdown in light mode">
  <img src="screenshots/runner-dark.png" width="240" alt="Runner mid-exercise in dark mode">
</p>

```text
RunPage
  compileTimeline(workout)        shared/runner/compile.ts: blocks -> flat list of segments via the kind registry
  player                          shared/runner/player.ts: pure wall-clock state machine; survives backgrounding
    cues: 3-2-1, end, switch side
  audio.ts                        one envelope per cue drives the beep, the vibration and the pulse animation
  wakeLock.ts                     keeps the screen on where supported
  Mark done (+ comment)           -> session, queued in an offline outbox until it reaches the Worker
```

When started from a program, the runner applies that slot's overrides first.

## Code layout

```text
shared/     domain logic, no I/O, imported by Worker and SPA
├── kinds/      one file per block kind + registry.ts
├── workout/    doc, ops, upcast (the only reader of stored JSON), derive
├── program/    doc, ops, overrides, progress
└── runner/     timeline, player
worker/     Cloudflare Worker: REST (app.ts), MCP (mcp.ts, mcp/), auth, the only writers per table
src/        React SPA: pages, builder, runner, IndexedDB snapshot + outbox
migrations/ D1 schema
```

Boundaries are enforced by lint rules and `test/boundaries.test.ts`: one writer per table and one parser for stored documents.
Details are in [`design/module-map.md`](design/module-map.md).
