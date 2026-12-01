/** The workout as the REST API returns it (worker/workouts.ts WorkoutView). Pure, so the draft machine tests can use it. */
import type { WorkoutDoc } from "../../shared/workout/doc";
import { readDoc } from "../../shared/workout/upcast";

/** worker/workouts.ts WorkoutView, as the SPA sees it. */
export type WorkoutView = {
  id: string;
  version: number;
  createdAt: string;
  archivedAt: string | null;
  published: { revisionId: number; doc: WorkoutDoc; publishedAt: string; publishedBy: string | null } | null;
  draft: { doc: WorkoutDoc; updatedAt: string; updatedBy: string } | null;
};

export type WireView = Omit<WorkoutView, "published" | "draft"> & {
  published: (Omit<NonNullable<WorkoutView["published"]>, "doc"> & { doc: unknown }) | null;
  draft: (Omit<NonNullable<WorkoutView["draft"]>, "doc"> & { doc: unknown }) | null;
};

export const readView = (w: WireView): WorkoutView => ({
  ...w,
  published: w.published && { ...w.published, doc: readDoc(w.published.doc) },
  draft: w.draft && { ...w.draft, doc: readDoc(w.draft.doc) },
});

/** What the builder edits: the draft if there is one, else the published doc (the first edit creates the draft). */
export const editableDoc = (v: WorkoutView): WorkoutDoc => (v.draft ?? v.published)!.doc;

/** Who to name when someone else's write won: the draft's last editor, else whoever published. */
export const lastWriter = (v: WorkoutView): string => v.draft?.updatedBy ?? v.published?.publishedBy ?? "someone else";

