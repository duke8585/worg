/** A destructive action behind an inline confirm: the button opens the prompt, confirm runs `onConfirm`, then it closes. */
import { useState } from "react";

export function ConfirmAction({
  label,
  prompt,
  confirm,
  cancel = "Cancel",
  disabled = false,
  onConfirm,
}: {
  label: string;
  prompt: string;
  confirm: string;
  cancel?: string;
  disabled?: boolean;
  onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <button type="button" className="danger-ghost" disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className="confirm">
      <p className="small">{prompt}</p>
      <div className="confirm-row">
        <button
          type="button"
          className="danger"
          disabled={disabled || busy}
          onClick={() => {
            setBusy(true);
            void onConfirm().finally(() => {
              setBusy(false);
              setOpen(false);
            });
          }}
        >
          {confirm}
        </button>
        <button type="button" className="ghost" onClick={() => setOpen(false)}>
          {cancel}
        </button>
      </div>
    </div>
  );
}
