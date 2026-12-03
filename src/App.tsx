import type { ReactNode } from "react";
import { Link, matchRoute, usePath } from "./lib/router";
import { useSignal } from "./lib/signal";
import { BuilderPage } from "./builder/BuilderPage";
import { AppearanceMenu } from "./components/AppearanceMenu";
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
      <AppearanceMenu />
      <form method="post" action="/logout" className="who small">
        {user && <span title="Logged in as">{user}</span>}
        <button type="submit" className="link" title={user ? `Logged in as ${user}` : undefined}>
          log out
        </button>
      </form>
    </header>
  );
}
