# worg

A household workout organizer on Cloudflare Workers: a shared exercise library, workouts made of typed blocks, a phone runner, and an MCP server for authoring workouts and program plans. Design: `docs/design/decisions.md`, `docs/design/rationale.md`, `docs/design/module-map.md`.

## Local development

The dev server runs on **http://localhost:8789** (`vite.config.ts`, strict port). Everything is local: D1 and KV live under `.wrangler/`, nothing touches a Cloudflare account.

1. Install: `npm install` (Node 22).
2. Run: `npm run dev`. `predev` copies `wrangler.example.jsonc` to `wrangler.jsonc` and `.dev.vars.example` to `.dev.vars` when they are missing, then applies the D1 migrations locally.
3. Seed (in a second terminal, with the dev server running): `npm run seed`. It logs in through the dev login and calls `POST /api/dev/seed`, which imports the exercise-blocks library (141 exercises) and its 8 presets as published workouts, plus one program per A/B pair (Lower + Core, Upper, Mobility, HIIT). Safe to rerun: existing exercises and workouts are left alone. `npm run seed -- bob` seeds as another LOGINS user.
4. Log in: open http://localhost:8789, which redirects to `/login`; with `DEV_LOGIN=true` (the `.dev.vars` default) the page shows "Dev: log in as alice" / "bob" buttons. The dev login and the seed route only work on a localhost host.

Then: Workouts -> pick one -> Start workout -> Start. The runner keeps the screen on (Wake Lock where supported) and signals in sound, vibration and a pulse: 3-2-1, a long beep when a clock runs out, a double beep to switch sides; at the end, "Mark done" stores a session (optional comment).
Or: Programs -> Start under a program runs your next workout of that rotation; marking it done moves you to the following one. Each person keeps their own place, and a run started from the workout list counts when it was your next slot in exactly one program (a removable chip on the finish screen says so).
Checks: `npm test`, `npm run typecheck`, `npm run build`, `npm run lint`.

The seed data in `worker/seedData.ts` is generated from a sibling exercise-blocks checkout: `node --experimental-strip-types scripts/vendor-eb-seed.mjs [path]`.

Phone-sized screenshots of the prototype are in `docs/screenshots/`.

## Programs and weekly plans

A program is an ordered list of workout slots. Choose **Loop** for a rotation or **Once** for a finite plan. Each person advances independently. The seeded **3-week plan** includes an example of a change that no longer applies.

- **Repeat as weeks** turns an unsectioned rotation into 2–12 weeks. Only workout references and labels are copied. Notes and overrides stay with the original slots. **Undo repeat** works after reload while the default headings and copies are intact.
- **Add divider** lets you choose the first workout of a week. Drag a divider or move it from its ⋯ menu. Drop a workout above a divider to end the previous week or below it to start the next. Removing the last workout in a week also removes that heading and its note.
- Add notes to the program, a week or an individual slot. Use MCP to change one slot’s targets, sets or timing. **Start from the program** to apply those changes. The base workout link opens the published workout.
- Open **⋯ → { }** for a full-screen, line-numbered comparison. Close or go back to return to the expanded card. A stale change is skipped with a reason. Other valid changes still apply.
- Tap **×** then **Confirm** to remove a slot or divider. Tap elsewhere or wait five seconds to cancel. Removed slots stop counting toward progress. Sessions stay in history.

### Program tools over MCP

Use `list_programs` and `get_program` to find slot IDs and the current version. Use `create_program` for a new plan and `edit_program` for a batch of operations. Pass the last returned version as `expected_version`. On conflict, read again before retrying. Use `archive_program` and `unarchive_program` to hide or restore a program.

For example, send this to `edit_program` for an existing unsectioned program, substituting its ID and version.

```json
{
  "id": "upper",
  "expected_version": 4,
  "ops": [
    { "op": "setMeta", "mode": "once" },
    { "op": "repeatAsWeeks", "times": 4 }
  ]
}
```

- Use `setSections` with the full heading list to add, move, rename or remove dividers. Each heading uses a slot ID in `from`. At creation, use a zero-based slot index in `at` instead. For `moveSlot`, count positions after removing the moved slot and use `head: true` to place it immediately after a divider.
- When `can_undo_repeat` is true, `{"op":"undoRepeat"}` restores the first week without headings. Slot IDs are never recycled.
- Read the published workout with `get_workout`. Use `updateSlot` to replace the entire overrides list. Keep any existing entries you still want. Use the exercise ID as the guard for `setPrescription` or the block kind for numeric `updateBlock` changes. Replacing the workout clears its overrides unless replacements are supplied.
- Call `get_program` with `{"id":"upper","inspect_slot":"s4"}` to compare `inspection.published` and `inspection.effective` for the same `revision_id`. Each slot’s `changes` explains what applied or went stale. Omit `inspect_slot` for a smaller response. This previews the current plan. History stores the workout revision and slot ID without a snapshot of override values.
