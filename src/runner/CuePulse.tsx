import { useEffect, useRef } from "react";
import { pulseLevel } from "./audio";

/**
 * A radial glow from the clock, drawn from the same envelope as the beeps (audio.ts), so a beat you hear is a beat you
 * see. A fixed layer that clips its own overflow, under the runner's content; it centres on the clock every frame, so
 * layout changes need no wiring. Reduced motion: it fades in place instead of growing.
 */
export function CuePulse({ anchor }: { anchor: string }) {
  const glow = useRef<HTMLElement>(null);
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let shown = -1;
    const draw = (): void => {
      frame = requestAnimationFrame(draw);
      const el = glow.current;
      const level = Math.round(pulseLevel() * 100) / 100;
      if (!el || (level === 0 && shown === 0)) return;
      shown = level;
      const box = document.querySelector(anchor)?.getBoundingClientRect();
      if (box) el.style.translate = `${box.left + box.width / 2}px ${box.top + box.height / 2}px`;
      el.style.opacity = String(level);
      el.style.scale = still.matches ? "1" : String(0.25 + 0.75 * level);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [anchor]);
  return (
    <div className="cue-pulse" aria-hidden="true">
      <i ref={glow} />
    </div>
  );
}
