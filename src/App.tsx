import type { ReactNode } from "react";
import { Link, matchRoute, usePath } from "./lib/router";
import { useSignal } from "./lib/signal";
import { BuilderPage } from "./builder/BuilderPage";
import { SettingsMenu } from "./components/SettingsMenu";
import { DraftsPage } from "./pages/DraftsPage";
import { ExerciseList } from "./pages/ExerciseList";
import { ExercisePage } from "./pages/ExercisePage";
import { WorkoutList } from "./pages/WorkoutList";
import { WorkoutPage } from "./pages/WorkoutPage";
import { ProgramPage } from "./pages/ProgramPage";
import { ProgramsPage } from "./pages/ProgramsPage";
import { HelpPage } from "./pages/HelpPage";
import { DemoRunPage, RunPage } from "./runner/RunPage";
import { loadSnapshot, type Snapshot, type Stale, snapshot } from "./store/snapshot";

export function App() {
  const route = matchRoute(usePath());
  const state = useSignal(snapshot);
  // The runner owns the whole screen: no header, nothing to mis-tap mid-set.
  if (route.name === "run" && state.status === "ready")
    return <RunPage key={`${route.id}/${route.program}/${route.slot}`} id={route.id} data={state.data} from={route.program && route.slot ? { programId: route.program, slotId: route.slot } : null} />;
  // Demos need no data: their library and workout are built in (shared/workout/demos.ts).
  if (route.name === "demo") return <DemoRunPage key={route.id} id={route.id} />;
  const ready = (render: (data: Snapshot) => ReactNode): ReactNode => {
    if (state.status === "loading") return <p className="muted">Loading...</p>;
    if (state.status === "error")
      return state.newer ? (
        <p className="error">
          worg was updated.{" "}
          <button type="button" className="link" onClick={() => location.reload()}>
            Reload
          </button>{" "}
          to get the new version.
        </p>
      ) : (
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
      <Header user={state.status === "ready" ? state.data.user : undefined} section={sectionOf(route.name)} />
      <main className="page">
        {state.status === "ready" && state.stale && <StaleNotice stale={state.stale} />}
        {route.name === "help" ? (
          <HelpPage />
        ) : (
          ready((data) => {
          switch (route.name) {
            case "workouts":
              return <WorkoutList data={data} />;
            case "workout":
              return <WorkoutPage key={route.id} id={route.id} data={data} />;
            case "programs":
              return <ProgramsPage data={data} />;
            case "program":
              return <ProgramPage key={route.id} id={route.id} data={data} />;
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

type Section = "workouts" | "programs" | "drafts" | "exercises";

function sectionOf(route: ReturnType<typeof matchRoute>["name"]): Section {
  if (route === "exercises" || route === "exercise") return "exercises";
  if (route === "drafts" || route === "edit") return "drafts";
  if (route === "programs" || route === "program") return "programs";
  return "workouts";
}

function Header({ user, section }: { user: string | undefined; section: Section }) {
  return (
    <header className="app-header">
      <Link href="/" className="brand">
        worg
      </Link>
      <nav className="tabs">
        <Link href="/" className={section === "workouts" ? "on" : undefined}>
          Workouts
        </Link>
        <Link href="/programs" className={section === "programs" ? "on" : undefined}>
          Programs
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
      <SettingsMenu />
      <form method="post" action="/logout" className="who small">
        {user && <span title="Logged in as">{user}</span>}
        <button type="submit" className="link" title={user ? `Logged in as ${user}` : undefined}>
          log out
        </button>
      </form>
    </header>
  );
}

/** A refresh failed while the page kept its data: say so, non-blocking. A newer server needs a reload, not a retry. */
function StaleNotice({ stale }: { stale: Stale }) {
  return (
    <div className="notice failed" role="status">
      <p>{stale.newer ? "worg was updated. Reload to get the new version." : `Couldn't refresh: ${stale.message}. Showing what was loaded before.`}</p>
      {stale.newer ? (
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      ) : (
        <button type="button" onClick={() => void loadSnapshot()}>
          Retry
        </button>
      )}
    </div>
  );
}
