/**
 * Every explanation of a training term, once. The builder's info popovers read these, and the sets kind's `docs` (the
 * MCP kinds reference) is written from the same terms and defaults, so the app and Claude explain things alike.
 * Plain text, 1-2 sentences each.
 */

/** Defaults the texts below quote. sets.ts creates blocks with exactly these. */
export const SETS_DEFAULTS = {
  straightRestSeconds: 90,
  pyramidRestSeconds: 30,
  dropRestSeconds: 0,
  rounds: 1,
  roundRestSeconds: 90,
} as const;

export const GLOSSARY = {
  reps: { term: "Reps", text: "Repetitions: how often you do the movement in one go. A target is reps, or seconds for a hold." },
  set: { term: "Set", text: "One go at an exercise: a number of reps (or seconds), then you stop." },
  drop: { term: "Drop", text: "One step of a drop set: right after the step before it, a little less, usually without rest." },
  round: { term: "Round", text: "One pass through the whole pyramid or drop set. With more rounds the whole thing repeats." },
  straight: { term: "Straight sets", text: "The same target every set, e.g. 3 x 10, with a rest between sets." },
  pyramid: { term: "Pyramid", text: "Each set is one step up to the top and back down, e.g. 1 3 5 ... 11 ... 5 3 1. Every step is its own set, with a rest between sets." },
  dropSet: { term: "Drop set", text: "One set that starts at the top and drops by the step until nothing is left, e.g. 11 9 7 5 3 1, done back to back." },
  superset: { term: "Superset", text: "Two exercises done in turn: a set of the first, a set of the second, then the rest." },
  giantSet: { term: "Giant set", text: "Three or more exercises done in turn, one set each, then the rest." },
  top: { term: "Top", text: "The highest value of the ladder: the first step of a drop set, the middle of a pyramid. Optional kg is copied to the other steps." },
  step: { term: "Step", text: "How much each step goes down from the top (and up again in a pyramid). Changing top or step recalculates every step." },
  rounds: { term: "Rounds", text: "How often the whole pyramid or drop set repeats. Default 1." },
  restBetweenSets: { term: "Rest between sets", text: `The rest after each set of the group. Default ${SETS_DEFAULTS.straightRestSeconds}s for straight sets, ${SETS_DEFAULTS.pyramidRestSeconds}s between pyramid steps.` },
  restBetweenDrops: { term: "Rest between drops", text: `Rest between the steps of a drop set. Default ${SETS_DEFAULTS.dropRestSeconds}s: the whole chain is one go, you tap done at the end.` },
  timed: { term: "Intervals", text: "Work and rest on the clock, going through the exercises in order, for a number of rounds. Tabata and circuits are this." },
  emom: {
    term: "EMOM",
    text: "Every minute on the minute: at the start of each interval do the set, rest for whatever is left. Rotate one exercise per interval or do the full list each time. With multiple exercises in one interval, switch sides yourself.",
  },
  emomAll: {
    term: "All each interval",
    text: "Do A and then B on the same clock, rest for the time left, and repeat both when the next interval starts. Switch sides yourself when doing several exercises in one interval.",
  },
  amrap: { term: "AMRAP", text: "As many rounds as possible: go through the list again and again until the time cap, counting rounds." },
  free: { term: "Free", text: "Open practice: a stopwatch, or a target time that beeps when reached. You tap done when finished." },
  restBetweenRounds: { term: "Rest between rounds", text: `The rest after a whole pyramid or drop set before the next round starts. Default ${SETS_DEFAULTS.roundRestSeconds}s.` },
} as const satisfies Record<string, { term: string; text: string }>;

export type GlossaryKey = keyof typeof GLOSSARY;
