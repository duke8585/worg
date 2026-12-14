/**
 * The save status of an editor that writes as you go: the pill in the top bar and the notice under it. Shared by the
 * workout builder (draftMachine.ts) and the program editor (useProgramEdit.ts), so both say the same thing.
 */

export type SaveStatus = "saving" | "saved" | "conflict" | "error";

export type Notice =
  | { kind: "conflict"; by: string }
  /** The server refused a batch (422) or an op did not apply locally. `lost`: changes dropped. */
  | { kind: "rejected"; message: string; lost: number }
  /** Network or server error: the changes were undone. `newer`: a doc from a newer build; Reload is the fix. */
  | { kind: "failed"; message: string; lost: number; newer?: boolean };

/** Saving while anything is unconfirmed; else what the notice says (a rejected op leaves the rest saved). */
export function statusOf(busy: boolean, notice: Notice | null): SaveStatus {
  if (busy) return "saving";
  if (notice?.kind === "conflict") return "conflict";
  if (notice?.kind === "failed") return "error";
  return "saved";
}

export function SavePill({ status }: { status: SaveStatus }) {
  const text = { saving: "Saving...", saved: "Saved", conflict: "Reloaded", error: "Not saved" }[status];
  return (
    <span className={`save-pill ${status}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {text}
    </span>
  );
}

const lostText = (lost: number): string => (lost === 0 ? "" : lost === 1 ? "That change was undone." : `${lost} changes were undone.`);

/** The fix for a doc written by a newer build (isNewerDoc): load the new SPA. */
export function ReloadButton() {
  return (
    <button type="button" onClick={() => location.reload()}>
      Reload
    </button>
  );
}

export function NoticeBanner({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  return (
    <div className={`notice ${notice.kind}`} role={notice.kind === "conflict" ? "alert" : "status"}>
      <p>
        {notice.kind === "conflict" ? (
          <>
            <strong>Updated by {notice.by}.</strong> This is the latest version; check that your last change is still in it.
          </>
        ) : notice.kind === "failed" ? (
          <>
            <strong>Not saved.</strong> {notice.message}. {lostText(notice.lost)}
          </>
        ) : (
          <>
            <strong>Change not applied.</strong> {notice.message} {lostText(notice.lost)}
          </>
        )}
      </p>
      {notice.kind === "failed" && notice.newer && <ReloadButton />}
      <button type="button" className="ghost icon" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
