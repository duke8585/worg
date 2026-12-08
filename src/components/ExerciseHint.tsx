import { type Exercise, shortsSearchUrl } from "../../shared/exercise";

/** Play icon that opens a YouTube Shorts search for the exercise in a new tab, so a running clock keeps going. */
export function ShortsLink({ name }: { name: string }) {
  return (
    <a className="shorts" href={shortsSearchUrl(name)} target="_blank" rel="noopener noreferrer" title="Video shorts">
      <svg viewBox="0 0 20 20" role="img" aria-label={`${name}: video shorts`}>
        <rect x="1.5" y="3.5" width="17" height="13" rx="3.5" />
        <path d="M8.2 7.2v5.6l4.8-2.8z" />
      </svg>
    </a>
  );
}

/** The exercise's form cue in small type. `clamp` cuts it to one line for dense lists; the runner shows it whole. */
export function Cue({ exercise, clamp = false }: { exercise: Exercise | undefined; clamp?: boolean }) {
  if (!exercise?.cue) return null;
  return (
    <span className={`cue${clamp ? " clamp" : ""}`} title={clamp ? exercise.cue : undefined}>
      {exercise.cue}
    </span>
  );
}
