/**
 * The runner's signals: one 880 Hz tone, two beat sizes, sound and vibration plus a visual pulse (CuePulse.tsx).
 * The sound and the pulse follow the same envelope on the same clock (the AudioContext's), so they stay in sync; the
 * pulse lags by the output latency so it lands with the sound, not before it (Bluetooth adds a lot).
 *   countdown: one small beat (3-2-1)
 *   switch:    two small beats (switch sides)
 *   end:       one big beat (the clock is done: next segment, or a stopwatch target)
 *   tap:       silent, pulse only (a tap started or ended a segment; the hook for a sound later)
 * `unlockAudio` must run inside a user gesture (the Start tap), or iOS keeps the context muted.
 */
import type { Cue } from "../../shared/runner/timeline";

export type Signal = Cue["sound"] | "tap";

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

type Beat = { t: number; peak: number; tau: number };
const SMALL = { peak: 0.6, tau: 0.3 };
const BIG = { peak: 1, tau: 0.9 };
const GAP = 0.24;
const TONE = 880;
const VOLUME = 0.3;
const ATTACK = 0.015;

const SIGNALS: Record<Signal, { beats: Beat[]; audible: boolean; buzz?: number[] }> = {
  countdown: { beats: [{ t: 0, ...SMALL }], audible: true, buzz: [40] },
  switch: { beats: [{ t: 0, ...SMALL }, { t: GAP, ...SMALL }], audible: true, buzz: [120, 80, 120] },
  end: { beats: [{ t: 0, ...BIG }], audible: true, buzz: [260] },
  tap: { beats: [{ t: 0, peak: 0.5, tau: 0.25 }], audible: false },
};

/** A beat rises over ATTACK, then decays exponentially; overlapping beats take the louder one (rise, half fall, rise). */
function envelope(beats: Beat[], dt: number): number {
  let v = 0;
  for (const b of beats) {
    const x = dt - b.t;
    if (x >= 0) v = Math.max(v, x < ATTACK ? (b.peak * x) / ATTACK : b.peak * Math.exp(-(x - ATTACK) / b.tau));
  }
  return v;
}
const length = (beats: Beat[]): number => Math.max(...beats.map((b) => b.t + 6 * b.tau));

const clockNow = (): number => (ctx ? ctx.currentTime : performance.now() / 1000);
const latency = (): number => (ctx ? (ctx.outputLatency || ctx.baseLatency || 0) : 0);

let live: { at: number; beats: Beat[]; until: number }[] = [];

export function signal(name: Signal): void {
  const { beats, audible, buzz } = SIGNALS[name];
  const at = clockNow();
  const len = length(beats);
  live = [...live.filter((s) => s.until > at), { at, beats, until: at + len + latency() }];
  if (audible && ctx) {
    const rate = 400;
    const curve = new Float32Array(Math.ceil(len * rate));
    for (let i = 0; i < curve.length; i++) curve[i] = VOLUME * envelope(beats, i / rate);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = TONE;
    gain.gain.value = 0;
    gain.gain.setValueCurveAtTime(curve, at, len);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + len + 0.05);
  }
  if (buzz && "vibrate" in navigator) navigator.vibrate(buzz);
}

/** The pulse's level now, 0..1: the loudest live signal's envelope, shifted by the output latency. */
export function pulseLevel(): number {
  const now = clockNow() - latency();
  let v = 0;
  for (const s of live) v = Math.max(v, envelope(s.beats, now - s.at));
  return v;
}
