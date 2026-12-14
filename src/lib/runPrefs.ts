import { DEFAULT_READY_SECONDS } from "../../shared/runner/compile";
import { signal } from "./signal";
import { read, write } from "./storage";

/** Length of the get-ready countdown before every block; 0 turns it off. A per-device setting. */
export const readyChoices = [0, 5, 10, 15, 20, 30] as const;
export type ReadySeconds = (typeof readyChoices)[number];

const readyKey = "worg-ready-seconds";
const saved = read(readyKey);
export const readySeconds = signal<ReadySeconds>(readyChoices.find((s) => String(s) === saved) ?? DEFAULT_READY_SECONDS);

export function setReadySeconds(s: ReadySeconds): void {
  write(readyKey, String(s));
  readySeconds.set(s);
}
