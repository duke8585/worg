import type { ReactNode } from "react";
import { Link, matchRoute, usePath } from "./lib/router";
import { useSignal } from "./lib/signal";
import { theme, toggleTheme } from "./lib/theme";
import { BuilderPage } from "./builder/BuilderPage";
import { DraftsPage } from "./pages/DraftsPage";
import { ExerciseList } from "./pages/ExerciseList";
import { ExercisePage } from "./pages/ExercisePage";
import { WorkoutList } from "./pages/WorkoutList";
import { WorkoutPage } from "./pages/WorkoutPage";
import { HelpPage } from "./pages/HelpPage";
import { DemoRunPage, RunPage } from "./runner/RunPage";
import { loadSnapshot, type Snapshot, snapshot } from "./store/snapshot";

export function App() {
  const route = matchRoute(usePath());
  const state = useSignal(snapshot);
  // The runner owns the whole screen: no header, nothing to mis-tap mid-set.
  if (route.name === "run" && state.status === "ready") return <RunPage key={route.id} id={route.id} data={state.data} />;
  // Demos need no data: their library and workout are built in (shared/workout/demos.ts).
  if (route.name === "demo") return <DemoRunPage key={route.id} id={route.id} />;
  const ready = (render: (data: Snapshot) => ReactNode): ReactNode => {
    if (state.status === "loading") return <p className="muted">Loading...</p>;
    if (state.status === "error")
      return (
        <p className="error">
          Could not load: {state.message}{" "}
          <button type="button" className="link" onClick={() => void loadSnapshot()}>
            retry
          </button>
        </p>
      );
    return render(state.data);
  };
  return (
    <>
      <Header user={state.status === "ready" ? state.data.user : undefined} section={route.name === "exercises" || route.name === "exercise" ? "exercises" : route.name === "drafts" || route.name === "edit" ? "drafts" : "workouts"} />
      <main className="page">
        {route.name === "help" ? (
          <HelpPage />
        ) : (
          ready((data) => {
          switch (route.name) {
            case "workouts":
              return <WorkoutList data={data} />;
            case "workout":
              return <WorkoutPage key={route.id} id={route.id} data={data} />;
            case "drafts":
              return <DraftsPage data={data} />;
            case "edit":
              return <BuilderPage key={route.id} id={route.id} data={data} />;
            case "exercises":
              return <ExerciseList data={data} query={route.query} />;
            case "exercise":
              return <ExercisePage key={route.id} id={route.id} data={data} />;
            case "run":
              return null;
            case "notFound":
              return (
                <p>
                  Not found. <Link href="/">Home</Link>
                </p>
              );
          }
        })
        )}
      </main>
    </>
  );
}

function Header({ user, section }: { user: string | undefined; section: "workouts" | "drafts" | "exercises" }) {
  const mode = useSignal(theme);
  const themeLabel = mode === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <header className="app-header">
      <Link href="/" className="brand">
        worg
      </Link>
      <nav className="tabs">
        <Link href="/" className={section === "workouts" ? "on" : undefined}>
          Workouts
        </Link>
        <Link href="/drafts" className={section === "drafts" ? "on" : undefined}>
          Drafts
        </Link>
        <Link href="/exercises" className={section === "exercises" ? "on" : undefined}>
          Exercises
        </Link>
      </nav>
      <Link href="/help" className="header-icon help-link" aria-label="Block types help" title="Block types">
        ?
      </Link>
      <button type="button" className="header-icon ghost" onClick={toggleTheme} aria-label={themeLabel} title={themeLabel}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          {mode === "dark" ? (
            <>
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
            </>
          ) : (
            <path d="M20.5 13.1A8.5 8.5 0 0 1 10.9 3.5a8.5 8.5 0 1 0 9.6 9.6Z" />
          )}
        </svg>
      </button>
      <form method="post" action="/logout" className="who small">
        {user && <span title="Logged in as">{user}</span>}
        <button type="submit" className="link" title={user ? `Logged in as ${user}` : undefined}>
          log out
        </button>
      </form>
    </header>
  );
}
