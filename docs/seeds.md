# Where the exercise library came from

`npm run seed` loads 141 exercises, 8 preset workouts and 5 programs.
The exercises were not typed in by hand.
Most of them were distilled from training videos on YouTube by Claude, one batch per video or topic, in an earlier app called [exercise-blocks](https://github.com/duke8585/exercise-blocks).

## The pipeline

```text
a training video worth keeping (YouTube)
  -> link pasted into a Claude Code session in the exercise-blocks repo
  -> Claude extracts the movements and writes each one as a seed entry:
       name, muscle groups, left/right or single, warmup|work|peak,
       a how-to description in its own words,
       videoUrl when the video has a clean demo (a Short, or a timestamp like ?t=352)
  -> committed as one tagged batch: inventory:v11:flexibility-splits, inventory:v12:reverse-plank, ...
  -> worg vendors the whole library: scripts/vendor-eb-seed.mjs -> worker/seedData.ts
  -> worker/seed.ts maps it onto worg's schema and publishes presets as workouts
```

One entry as it lands in `worker/seedData.ts`:

```json
{
  "id": "middle-split-practice",
  "name": "Middle split practice",
  "groups": ["adductors"],
  "sideMode": "single",
  "intensity": "warmup",
  "description": "...",
  "tags": ["inventory:v11:flexibility-splits"],
  "videoUrl": "https://youtu.be/hsNvqUmCAAo?t=352"
}
```

Descriptions are paraphrased, and videos are linked rather than copied.
Exercises without a `videoUrl` get a play button that opens a YouTube Shorts search for the exercise name (`shared/exercise.ts`), which works well for common movements.

## The batches

| Tag | Exercises | Source |
|---|---|---|
| `inventory:v0:fundamentals` | 39 | the original library |
| `inventory:v1:cardio` | 8 | cardio / HIIT additions |
| `inventory:v2:daily-practice` | 20 | a warmup and mobility sequence, plus a posterior-chain set |
| `inventory:v3:neck-shoulder` | 14 | neck and shoulder resilience |
| `inventory:v4:step-ups` | 3 | plyo box step-up variations |
| `inventory:v5:hip-core` | 7 | hip and core |
| `inventory:v6:back-bridge` | 6 | back bridge progression |
| `inventory:v7:glute-medius` | 3 | existing exercises retagged around glute medius and flat feet |
| `inventory:v8:functional-minimalist` | 4 | the gaps in a 5-pillar minimalist training video (farmer carry, pull-up, dip, ...) |
| `inventory:v9:big-toe-pronation` | 3 | big toe and overpronation drills |
| `inventory:v10:hamstring-injury` | 2 | hamstring rehab curls |
| `inventory:v11:flexibility-splits` | 6 | MovementbyDavid flexibility / splits videos, all with explicit `videoUrl` |
| `inventory:v12:reverse-plank` | 2 | a Calisthenic Movement video on the reverse plank and crab walk |
| `inventory:v13:equipment` | 35 | home-gym kit: TRX, adjustable dumbbells, hyperextension bench |

Counts are tag occurrences, and an exercise can carry more than one batch tag.
Each batch is one commit in exercise-blocks, and the commit message names the video it came from.

## What the seed builds

| Seeded | Count | Shape |
|---|---|---|
| exercises | 141 | EB equipment tags (`trx`, `dumbbell`, `hyper-bench`) move to `equipment`; other tags stay tags |
| preset workouts | 8 | Lower + Core A/B, Upper A/B, Mobility A/B, HIIT A/B: one `timed` block, 60s per exercise, 15s rest, sorted warmup -> work -> peak |
| demo workout | 1 | "Hinge + burpees", a `sets` superset used by the plan below |
| programs | 4 | one A/B loop per preset pair |
| plan | 1 | "3-week plan": week sections, slot notes, one override that applies and one that is stale on purpose |

The seed is idempotent: it leaves existing exercises and workouts alone, so edits survive a rerun.

## Refreshing the library

```sh
git clone https://github.com/duke8585/exercise-blocks ../exercise-blocks
node --experimental-strip-types scripts/vendor-eb-seed.mjs ../exercise-blocks
```

The script rewrites `worker/seedData.ts` and stamps the source commit (`EB_COMMIT`).
To add your own batch, follow the same pattern in exercise-blocks: paste a video into Claude, ask for a tagged batch, review the descriptions, then vendor again.
Alternatively, skip the vendoring entirely and have Claude add exercises straight into a running worg with `put_exercise` over [MCP](mcp.md).
