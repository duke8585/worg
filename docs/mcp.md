# The MCP server

worg has an MCP (Model Context Protocol) server at `/mcp`.
MCP is the standard way to give an assistant such as Claude a set of typed tools.
Once you connect it, Claude can search the exercise library, write workouts, plan programs and read who trained what, all as one of the household's users.

The web app and MCP share the same domain code (`shared/`).
A workout Claude writes is validated, versioned and drafted exactly like one built by hand in the app.

## What a conversation turns into

"Make me a 20 minute upper body EMOM with dumbbells, then add it to my Upper program" becomes:

```text
search_exercises  {query: "dumbbell", groups: ["chest","back","shoulders"]}
create_workout    {name: "Upper EMOM", blocks: [{kind: "emom", minutes: 20, items: [...]}]}
  -> draft "upper-emom", version 1, markdown with block/item ids (b1, i1, i2 ...)
edit_workout      {id: "upper-emom", expected_version: 1, ops: [{op: "updateBlock", ...}]}
publish_workout   {id: "upper-emom", expected_version: 2}
get_program       {id: "upper"}                          -> version 4, slot ids
edit_program      {id: "upper", expected_version: 4, ops: [{op: "addSlots", slots: [{workout: "upper-emom", label: "C"}], at: ...}]}
```

The tool descriptions carry the block-kind reference.
It is generated from the kind registry, so a new block kind shows up for Claude without anyone editing a prompt.

### EMOM examples

By default, the runner rotates through one item per interval. To do both movements every minute, pass this block to `create_workout` inside `blocks`.

```json
{
  "kind": "emom",
  "minutes": 8,
  "allEachMinute": true,
  "items": [
    { "exercise": "pull-up", "target": { "reps": 5 } },
    { "exercise": "push-up", "target": { "reps": 10 } }
  ]
}
```

Both exercises share the minute. Switch sides manually when several items share an interval.
For a changing rep target, omit `allEachMinute` and repeat the exercise once per interval with the desired targets.
EMOM accepts up to 30 items and 60 intervals. The list repeats if the clock runs longer than the list.

## Connect Claude

| Client | How |
|---|---|
| claude.ai | Settings -> Connectors -> Add custom connector -> `https://<your-worker>/mcp` |
| Claude Code | `claude mcp add --transport http worg https://<your-worker>/mcp` |
| local dev | the same with `http://localhost:8789/mcp`; the login page has the dev buttons |

The first call starts an OAuth flow:

```mermaid
sequenceDiagram
    participant C as Claude
    participant W as worg Worker
    participant B as Your browser
    C->>W: POST /mcp (no token)
    W-->>C: 401 + OAuth metadata
    C->>W: dynamic client registration
    C->>B: open /authorize
    B->>W: log in (Google/GitHub, must be in LOGINS)
    W-->>B: consent page: "Claude wants to read and edit ... as alice"
    B->>W: Approve
    W-->>C: token bound to MCP_RESOURCE, carrying {user: "alice"}
    C->>W: tool calls as alice
```

Grants and tokens live in the `OAUTH_KV` namespace (`@cloudflare/workers-oauth-provider`).
Every `/mcp` request re-checks that the token's user is still in `LOGINS`, so removing someone from the allowlist cuts off their Claude too.

## Tools

| Area | Tool | What it does |
|---|---|---|
| exercises | `search_exercises` | find by name, muscle group, tag or equipment; every word must match |
| | `get_exercise` | one exercise, its `updated_at` and the workouts using it |
| | `put_exercise` | create (id derived from the name) or replace one; a rename propagates to every workout |
| | `archive_exercise` / `unarchive_exercise` | soft delete and restore; nothing is ever hard-deleted |
| workouts | `search_workouts` | the published run list, or workouts with a pending draft |
| | `get_workout` | version, the doc as JSON and as markdown with ids, estimated duration, publish problems |
| | `create_workout` | a new draft from a full description |
| | `edit_workout` | a batch of small ops on the draft (`addBlock`, `updateBlock`, `moveItem`, `setPrescription`, ...) |
| | `fill_block` | add exercises to a block, either a balanced random pick across muscle groups or the top search matches |
| | `publish_workout` / `discard_draft` | make the draft the version people run, or throw it away |
| | `archive_workout` / `unarchive_workout` | hide from or restore to the run list |
| history | `list_sessions` | who ran what, which revision, when, their comment, which program slot |
| programs | `list_programs` | "what should I train next?": every program with each person's next slot |
| | `get_program` | slots, sections, notes, overrides and whether each override still applies |
| | `create_program` / `edit_program` | write a plan, or apply a batch of program ops |
| | `archive_program` / `unarchive_program` | hide or restore |

Resources: `worg://kinds` (block-kind reference as markdown), `worg://muscle-groups` and the equipment values in use.

Rules every write follows:

```text
every write takes expected_version and returns the new version
  -> pass the returned version to the next write
  -> on conflict: read again, then retry
unknown exercise ids are rejected; Claude creates them with put_exercise instead of inventing them
workout edits go to the draft; program edits go live at once
sessions are read-only over MCP
```

## Programs over MCP, in detail

Use `list_programs` and `get_program` to find slot IDs and the current version.
Use `create_program` for a new plan and `edit_program` for a batch of operations.

This turns an unsectioned rotation into a finite 4-week plan:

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
- Read the published workout with `get_workout`. Use `updateSlot` to replace the entire overrides list, keeping any existing entries you still want. Use the exercise ID as the guard for `setPrescription`, or the block kind for numeric `updateBlock` changes. Replacing the workout clears its overrides unless replacements are supplied.
- Call `get_program` with `{"id":"upper","inspect_slot":"s4"}` to compare `inspection.published` and `inspection.effective` for the same `revision_id`. Each slot's `changes` explains what applied or went stale. Omit `inspect_slot` for a smaller response.

An override as stored, from the seeded 3-week plan:

```json
{ "op": "setPrescription", "itemId": "i2", "for": "jefferson-curl",
  "prescription": { "targets": [{ "reps": 8, "kg": 12 }] } }
```

`for` is the guard.
If item `i2` no longer holds `jefferson-curl`, the override is reported as not applied and the run uses the published targets.

## Where the code lives

```text
worker/index.ts         routes /mcp through the OAuth provider, re-validates the user
worker/oauth.ts         /authorize consent page
worker/mcp.ts           server instructions, exercise + workout + session tools, resources
worker/mcp/programs.ts  the six program tools
worker/mcp/tool.ts      shared context, ok/fail helpers, tool annotations
```
