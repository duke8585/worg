import { useEffect, useRef, useState } from "react";

export function RemoveButton({ label, warning, remove }: { label: string; warning: string; remove: () => void }) {
  const [armed, setArmed] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!armed) return;
    const outside = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setArmed(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [armed]);
  return (
    <span ref={ref} className="remove-action">
      <button type="button" className={armed ? "danger" : "danger-ghost"} aria-label={armed ? "Confirm" : label}
        title={label} onKeyDown={e => { if (e.key === "Escape") setArmed(false); }}
        onClick={() => armed ? remove() : setArmed(true)}>{armed ? "Confirm" : "×"}</button>
      {armed && <><button type="button" className="ghost" onClick={() => setArmed(false)}>Cancel</button>
        <span role="status" className="small">{warning}</span></>}
    </span>
  );
}
