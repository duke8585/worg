import { afterEach, describe, expect, it, vi } from "vitest";
import { attachArmedListeners, clampPromptShift, isDoubleClickGuardActive, isRepeatActivation, shouldDisarmOnBlur } from "../../src/components/ConfirmAction";

afterEach(() => {
  vi.useRealTimers();
});

function createWindowHost() {
  const target = new EventTarget();
  return Object.assign(target, {
    setTimeout: globalThis.setTimeout.bind(globalThis) as unknown as typeof window.setTimeout,
    clearTimeout: globalThis.clearTimeout.bind(globalThis) as unknown as typeof window.clearTimeout,
  });
}

describe("ConfirmAction interaction helpers", () => {
  it("clamps consequence caption within viewport bounds at 320px and 390px", () => {
    // Builder's Archive workout at 390px (left 175, right 463 -> shifts -81 so right === 382)
    expect(clampPromptShift({ left: 175, right: 463 }, 390)).toBe(-81);
    // Program's Undo repeat at 390px (left 144, right 432 -> shifts -50 so right === 382)
    expect(clampPromptShift({ left: 144, right: 432 }, 390)).toBe(-50);
    // Narrow 320px right overflow
    expect(clampPromptShift({ left: 150, right: 438 }, 320)).toBe(-126);
    // Left overflow
    expect(clampPromptShift({ left: -40, right: 248 }, 320)).toBe(48);
    // Already inside bounds
    expect(clampPromptShift({ left: 16, right: 260 }, 390)).toBe(0);
  });

  it("handles Escape on window capture before a parent menu document listener, disarming first and letting a second Escape close the menu", () => {
    vi.useFakeTimers();
    const doc = new EventTarget();
    const win = createWindowHost();
    let menuOpen = true;
    let armed = true;

    // Parent menu registers its Escape listener on document BEFORE ConfirmAction becomes armed.
    doc.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Escape" && !e.defaultPrevented) {
        menuOpen = false;
      }
    });

    const detach = attachArmedListeners(
      doc,
      win,
      () => false,
      () => {
        armed = false;
      },
    );

    // Simulate DOM keydown propagation: window (capture) -> document (bubble).
    const pressEscape = () => {
      const ev = new Event("keydown", { cancelable: true });
      Object.defineProperty(ev, "key", { value: "Escape" });
      win.dispatchEvent(ev);
      if (!ev.defaultPrevented) doc.dispatchEvent(ev);
    };

    // First Escape disarms ConfirmAction and prevents default so the menu stays open.
    pressEscape();
    expect(armed).toBe(false);
    expect(menuOpen).toBe(true);

    // Detach (as React effect cleanup does when armed becomes false); second Escape closes menu.
    detach();
    pressEscape();
    expect(menuOpen).toBe(false);
  });

  it("auto-disarms after 5000ms and disarms on outside pointerdown/focusin", () => {
    vi.useFakeTimers();
    const doc = new EventTarget();
    const win = createWindowHost();
    const onDisarm = vi.fn();
    const detach = attachArmedListeners(doc, win, () => false, onDisarm);

    vi.advanceTimersByTime(4999);
    expect(onDisarm).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDisarm).toHaveBeenCalledTimes(1);

    doc.dispatchEvent(new Event("pointerdown"));
    doc.dispatchEvent(new Event("focusin"));
    expect(onDisarm).toHaveBeenCalledTimes(3);
    detach();
  });

  it("disarms on blur without subsequent focusin unless pointer is pressed inside the armed button", () => {
    const insideNode = {} as Node;
    const outsideNode = {} as Node;
    const button = { contains: (n: Node | null) => n === insideNode };

    expect(shouldDisarmOnBlur(button, null, false)).toBe(true);
    expect(shouldDisarmOnBlur(button, outsideNode, false)).toBe(true);
    expect(shouldDisarmOnBlur(button, insideNode, false)).toBe(false);
    expect(shouldDisarmOnBlur(button, null, true)).toBe(false);
  });

  it("guards accidental double-clicks (< 300ms) and Enter/Space key repeat", () => {
    expect(isDoubleClickGuardActive(1000, 1299)).toBe(true);
    expect(isDoubleClickGuardActive(1000, 1300)).toBe(false);
    expect(isRepeatActivation({ repeat: true, key: "Enter" })).toBe(true);
    expect(isRepeatActivation({ repeat: true, key: " " })).toBe(true);
    expect(isRepeatActivation({ repeat: false, key: "Enter" })).toBe(false);
  });
});
