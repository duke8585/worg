/**
 * A target: reps or seconds, optional load. Shared by every kind whose items carry a prescription
 * (sets, emom, amrap). Kinds that time items from the block (timed, free) don't use it.
 */
import { z } from "zod";

/**
 * Exactly one of reps | seconds, encoded as a union rather than two optionals so `{}` and
 * `{reps, seconds}` are unrepresentable.
 * `seconds` is always the TOTAL across both sides (decisions.md). For a leftRight exercise the UI shows L/R next to
 * the exercise name and the runner beeps once at the half to switch sides; it never doubles the time.
 */
export const TargetSchema = z.union([
  z.object({ reps: z.number().int().min(1).max(500), kg: z.number().positive().max(500).optional() }).strict(),
  z.object({ seconds: z.number().int().min(1).max(3600), kg: z.number().positive().max(500).optional() }).strict(),
]);
export type Target = z.infer<typeof TargetSchema>;

export const isTimed = (t: Target): t is Extract<Target, { seconds: number }> => "seconds" in t;

/** The number of a target in its own unit: reps, or seconds. */
export const amountOf = (t: Target): number => (isTimed(t) ? t.seconds : t.reps);
/** A target like `like` (same unit) with another amount and kg. */
export const withAmount = (like: Target, amount: number, kg: number | undefined): Target => {
  const k = kg === undefined ? {} : { kg };
  return isTimed(like) ? { seconds: amount, ...k } : { reps: amount, ...k };
};

/** "8", "8 @ 16kg", "30s". Used by summaries (MCP markdown, builder chips, runner labels). */
export function formatTarget(t: Target): string {
  const amount = isTimed(t) ? `${t.seconds}s` : `${t.reps}`;
  return t.kg === undefined ? amount : `${amount} @ ${t.kg}kg`;
}
