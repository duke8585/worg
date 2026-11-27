/**
 * Beeps for the player's cues, ported from exercise-blocks (src/App.tsx ensureAudioContext/playCue): WebAudio sine
 * beeps plus vibration. `unlockAudio` must run inside a user gesture (the Start tap), or iOS keeps the context muted.
 */
import type { Cue } from "../../shared/runner/program";

let ctx: AudioContext | null = null;
let keepAlive: HTMLAudioElement | null = null;

type WindowWithWebkit = Window & { webkitAudioContext?: typeof AudioContext };

export function unlockAudio(): void {
  const Ctor = window.AudioContext ?? (window as WindowWithWebkit).webkitAudioContext;
  if (!Ctor) return;
  if (!ctx) {
    ctx = new Ctor();
    // EB's trick: iOS honours the mute switch for WebAudio but not for <audio> playback. A silent oscillator streamed
    // into an <audio> element (started in this gesture) switches the page to playback, so later beeps bypass mute too.
    try {
      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(dest);
      osc.start();
      keepAlive = new Audio();
      keepAlive.srcObject = dest.stream;
      void keepAlive.play();
    } catch {
      // No MediaStream: beeps still play, just not through the mute switch.
    }
  }
  if (ctx.state === "suspended") {
    void ctx.resume();
    if (keepAlive?.paused) void keepAlive.play();
  }
}

function beep(at: number, frequency: number, length = 0.2): void {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

/** halfway: one beep (EB's side-switch cue). countdown: one short low tick per 3-2-1 second. end: two high beeps. */
export function playCue(sound: Cue["sound"]): void {
  const now = ctx?.currentTime ?? 0;
  if (sound === "halfway") beep(now, 880);
  if (sound === "countdown") beep(now, 660, 0.12);
  if (sound === "end") {
    beep(now, 990);
    beep(now + 0.3, 990);
  }
  if ("vibrate" in navigator) navigator.vibrate(sound === "end" ? [120, 80, 120] : sound === "halfway" ? 120 : 40);
}
