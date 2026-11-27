import { useEffect } from "react";

/**
 * Keeps the screen on while `active` (Screen Wake Lock API). Browsers release the lock when the tab is hidden, so it
 * is requested again when the page becomes visible. Unsupported or refused: ignored, the runner works without it.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const acquire = async (): Promise<void> => {
      try {
        const next = await navigator.wakeLock.request("screen");
        if (done) void next.release();
        else lock = next;
      } catch {
        // Refused (battery saver, not visible): nothing to do.
      }
    };
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void acquire();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release();
    };
  }, [active]);
}
