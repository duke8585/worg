import { type ReactNode, useEffect } from "react";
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
import { loginTitle, type Me, me, resolveIdentity, syncMeForUser } from "./store/me";
import { loadSnapshot, type Snapshot, type Stale, snapshot } from "./store/snapshot";

export function App() {
  const route = matchRoute(usePath());
  const state = useSignal(snapshot);
  const meData = useSignal(me);
  const snapshotUser = state.status === "ready" ? state.data.user : undefined;

  useEffect(() => {
    void syncMeForUser(snapshotUser);
  }, [snapshotUser]);

  useEffect(() => {
    const onOnline = () => {
      void syncMeForUser(snapshotUser);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [snapshotUser]);
  // The runner owns the whole screen: no header, nothing to mis-tap mid-set.
  if (route.name === "run" && state.status === "ready")
    return (
      <RunPage
        key={`${route.id}/${route.program}/${route.slot}`}
        id={route.id}
        data={state.data}
        from={route.program && route.slot ? { programId: route.program, slotId: route.slot } : null}
      />
    );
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
          <button
            type="button"
            className="link"
            onClick={() => {
              void loadSnapshot();
              void syncMeForUser(snapshotUser);
            }}
          >
            retry
          </button>
        </p>
      );
    return render(state.data);
  };
  return (
    <>
      <Header user={snapshotUser} me={meData} section={sectionOf(route.name)} />
      <main className="page">
        {state.status === "ready" && state.stale && <StaleNotice stale={state.stale} onRetry={() => void syncMeForUser(snapshotUser)} />}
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

export function Header({ user, me, section }: { user: string | undefined; me: Me | null; section: Section }) {
  const identity = resolveIdentity(user, me);
  const title = loginTitle(identity.user, identity.provider);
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
      <div className="header-end">
        <Link href="/help" className="header-icon help-link" aria-label="Block types help" title="Block types">
          ?
        </Link>
        <form method="post" action="/logout" className="who small">
          {identity.user && (
            <span className="who-name" title={title}>
              {identity.user}
            </span>
          )}
          <button type="submit" className="link" title={title}>
            log out
          </button>
        </form>
        {identity.repoUrl && (
          <a href={identity.repoUrl} className="header-icon github-link" target="_blank" rel="noreferrer" aria-label="worg on GitHub" title="worg on GitHub">
            <span className="sr-only">worg on GitHub</span>
            <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </a>
        )}
        <SettingsMenu />
      </div>
    </header>
  );
}

/** A refresh failed while the page kept its data: say so, non-blocking. A newer server needs a reload, not a retry. */
function StaleNotice({ stale, onRetry }: { stale: Stale; onRetry: () => void }) {
  return (
    <div className="notice failed" role="status">
      <p>{stale.newer ? "worg was updated. Reload to get the new version." : `Couldn't refresh: ${stale.message}. Showing what was loaded before.`}</p>
      {stale.newer ? (
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            void loadSnapshot();
            onRetry();
          }}
        >
          Retry
        </button>
      )}
    </div>
  );
}
