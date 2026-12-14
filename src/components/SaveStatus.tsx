/**
 * The save status of an editor that writes as you go: the pill in the top bar and the notice under it. Shared by the
 * workout builder (draftMachine.ts) and the program editor (useProgramEdit.ts), so both say the same thing.
 */

import type { Notice, SaveStatus } from "../builder/draftMachine";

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
      <button type="button" className="ghost icon" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
