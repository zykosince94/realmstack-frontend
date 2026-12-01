import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Award, BookOpen, Boxes, Flag, FlaskConical, LayoutDashboard, LogOut, Plus, ScrollText, ShieldCheck, Sparkles, Trophy, Users, Wallet } from "lucide-react";
import { authHeaders, client, unwrap } from "../api/client";
import { describeError, isExpiredSession } from "../api/errors";
import type { Environment, Project } from "../api/types";
import { AppFooter, NoticeView } from "../components/ui";
import { BrandLogo, BrandWatermark } from "../components/Brand";
import { UserMenu } from "./UserMenu";
import { keys } from "../hooks/queries";
import { WorkspaceContext, type Notice, type ScreenId, type Workspace } from "./workspace";
import { LoginScreen } from "../features/auth/LoginScreen";
import { CreateProjectModal, ProjectsEmpty } from "../features/projects/Projects";
import { Dashboard } from "../features/dashboard/Dashboard";
import { PlayersScreen } from "../features/players/PlayersScreen";
import { TestClient } from "../features/test-client/TestClient";
import { Economy } from "../features/economy/Economy";
import { Progression } from "../features/progression/Progression";
import { Leaderboards } from "../features/leaderboards/Leaderboards";
import { StatsScreen } from "../features/stats/StatsScreen";
import { Achievements } from "../features/achievements/Achievements";
import { Settings } from "../features/settings/Settings";

// The quest editor pulls in React Flow, dagre and dnd-kit; load it only when opened.
const QuestsScreen = lazy(() => import("../features/quests/QuestsScreen"));
// AI is optional; its screen is loaded only when opened.
const AIAssistant = lazy(() => import("../features/ai-config/AIAssistant"));
// Documentation (Markdown renderer and all content) is a long read; keep it out of the
// initial bundle. The public page and the dashboard screen share the same lazy chunk.
const DocsPublic = lazy(() => import("../features/docs/DocsPublic").then((module) => ({ default: module.DocsPublic })));
const DocsScreen = lazy(() => import("../features/docs/DocsScreen").then((module) => ({ default: module.DocsScreen })));

const screens = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, view: Dashboard },
  { id: "players", label: "Players", icon: Users, view: PlayersScreen },
  { id: "economy", label: "Inventory & economy", icon: Wallet, view: Economy },
  { id: "progression", label: "Progression", icon: Activity, view: Progression },
  { id: "leaderboards", label: "Leaderboards", icon: Trophy, view: Leaderboards },
  { id: "stats", label: "Stats & flags", icon: Flag, view: StatsScreen },
  { id: "achievements", label: "Achievements", icon: Award, view: Achievements },
  { id: "quests", label: "Quests", icon: ScrollText, view: QuestsScreen },
  { id: "ai", label: "AI assistant", icon: Sparkles, view: AIAssistant },
  // Simulates a game client and game server while you build; real players are under Players.
  { id: "client", label: "Test client", icon: FlaskConical, view: TestClient },
  { id: "docs", label: "Documentation", icon: BookOpen, view: DocsScreen },
  { id: "settings", label: "Project settings", icon: ShieldCheck, view: Settings },
] as const;
type Screen = ScreenId;
// Every sidebar entry must be a ScreenId, and every ScreenId must be listed.
const screensMatch: (typeof screens)[number]["id"] extends ScreenId ? (ScreenId extends (typeof screens)[number]["id"] ? true : never) : never = true;
void screensMatch;

type User = { id: string; email: string };
type Session = { access_token: string; user: User; expires_in?: number };

// Which screen, project and environment were open, so a reload returns to them. Tab-scoped
// (sessionStorage) and best-effort: storage can be unavailable, and then the defaults apply.
const uiStateKey = "realmstack.ui";
type UIState = { screen?: string; projectId?: string; environmentId?: string };
function readUIState(): UIState {
  try { return JSON.parse(sessionStorage.getItem(uiStateKey) ?? "{}") as UIState; } catch { return {}; }
}
function writeUIState(state: UIState) {
  try { sessionStorage.setItem(uiStateKey, JSON.stringify(state)); } catch { /* storage unavailable */ }
}
const isScreen = (id: unknown): id is Screen => screens.some((row) => row.id === id);

export function App() {
  const queryClient = useQueryClient();
  const [saved] = useState(readUIState);
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);
  // True until the first session check finishes, so a reload does not flash the sign-in form.
  const [restoring, setRestoring] = useState(true);
  const [projectId, setProjectId] = useState(saved.projectId ?? "");
  const [environmentId, setEnvironmentId] = useState(saved.environmentId ?? "");
  const [screen, setScreenState] = useState<Screen>(isScreen(saved.screen) ? saved.screen : "dashboard");
  const [demoPlayerId, setDemoPlayerId] = useState("");
  const [demoPlayerToken, setDemoPlayerToken] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  // #/docs is the public documentation page. It works signed out and is reachable from the
  // sign-in page; inside the dashboard, the account menu opens the docs screen.
  const [publicDocs, setPublicDocs] = useState(() => window.location.hash === "#/docs");

  // Switching screens clears the previous screen's notice: it described that screen.
  const setScreen = useCallback((next: Screen) => {
    setScreenState(next);
    setNotice(null);
  }, []);

  // Keep the public docs page in sync with the URL hash (browser back/forward included).
  useEffect(() => {
    const sync = () => setPublicDocs(window.location.hash === "#/docs");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const openDocs = useCallback(() => {
    window.location.hash = "#/docs";
    setPublicDocs(true);
  }, []);
  const closeDocs = useCallback(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setPublicDocs(false);
  }, []);

  // Dashboard sessions: the access token lives in memory and expires quickly; an httpOnly
  // cookie (unreadable from here) holds a refresh token. resume() trades the cookie for a
  // new access token; it runs on load, shortly before each expiry, and once when a request
  // says the token expired.
  const refreshTimer = useRef<number | undefined>(undefined);
  const refreshing = useRef<Promise<boolean> | null>(null);
  const tokenRef = useRef("");
  const sessionEpoch = useRef(0);
  const signingOut = useRef(false);
  const expire = useRef<(message: string) => void>(() => {});
  const startSession = useCallback((session: Session) => {
    tokenRef.current = session.access_token;
    setToken(session.access_token);
    setUser(session.user);
    window.clearTimeout(refreshTimer.current);
    const epoch = sessionEpoch.current;
    const seconds = Math.max(30, (session.expires_in ?? 900) - 60);
    refreshTimer.current = window.setTimeout(() => {
      void resumeRef.current().then((ok) => {
        // A late failure from an older session must not sign out a newer one.
        if (!ok && epoch === sessionEpoch.current && tokenRef.current) expire.current("Your session expired. Please sign in again.");
      });
    }, seconds * 1000);
  }, []);
  const resume = useCallback((): Promise<boolean> => {
    // Rotating a refresh cookie twice looks like token theft to the API. Startup,
    // the expiry timer and every 401 therefore share one rotation.
    if (refreshing.current) return refreshing.current;
    const epoch = sessionEpoch.current;
    const pending = (async (): Promise<boolean> => {
      try {
        const session = await unwrap(client.POST("/v1/auth/refresh", {}));
        // Signing out while the request was in flight must not restore the session.
        if (epoch !== sessionEpoch.current) return false;
        startSession(session);
        return true;
      } catch {
        return false;
      } finally {
        refreshing.current = null;
      }
    })();
    refreshing.current = pending;
    return pending;
  }, [startSession]);
  const resumeRef = useRef(resume);
  resumeRef.current = resume;
  useEffect(() => {
    void resume().finally(() => setRestoring(false));
    return () => window.clearTimeout(refreshTimer.current);
  }, [resume]);

  const signOut = useCallback(async (message?: string) => {
    if (signingOut.current) return;
    signingOut.current = true;
    sessionEpoch.current += 1;
    window.clearTimeout(refreshTimer.current);
    let confirmed = true;
    try {
      await unwrap(client.POST("/v1/auth/logout", {}));
    } catch {
      confirmed = false;
    } finally {
      tokenRef.current = "";
      setToken("");
      setUser(null);
      setProjectId("");
      setEnvironmentId("");
      setDemoPlayerId("");
      setDemoPlayerToken("");
      setScreen("dashboard");
      queryClient.clear();
      setNotice(message ? { kind: "error", message } : confirmed ? null : { kind: "error", message: "Signed out locally, but the server could not confirm sign-out. On a shared device, clear this site's cookies too." });
      signingOut.current = false;
    }
  }, [queryClient, setScreen]);
  expire.current = signOut;

  // Scope keys deliberately exclude the token. Once React has rendered with the new
  // token, retry only active queries whose previous request failed; the old closures
  // would otherwise keep returning 401 even though the session was refreshed.
  const previousToken = useRef("");
  useEffect(() => {
    const previous = previousToken.current;
    previousToken.current = token;
    if (!previous || previous === token || !token) return;
    void queryClient.refetchQueries({
      type: "active",
      predicate: (query) => query.queryKey[0] === "scope" && query.state.status === "error",
    });
  }, [queryClient, token]);

  useEffect(() => { writeUIState({ screen, projectId, environmentId }); }, [screen, projectId, environmentId]);

  // Success notices fade after a few seconds; errors stay until dismissed or replaced.
  useEffect(() => {
    if (notice?.kind !== "success") return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // A 401 for the dashboard token means the session expired: return to sign-in instead
  // of leaving the user on a page where every action fails. Player-token 401s are normal errors.
  const reportError = useCallback((error: unknown, fallback: string) => {
    const attemptedToken = tokenRef.current;
    const epoch = sessionEpoch.current;
    if (isExpiredSession(error, attemptedToken)) {
      // Try the refresh cookie once before giving up on the session. tokenRef keeps
      // this callback stable, so an old query error is not reported again on refresh.
      void resume().then((ok) => {
        if (!ok && epoch === sessionEpoch.current && tokenRef.current === attemptedToken && tokenRef.current) {
          void signOut("Your session expired. Please sign in again.");
        }
      });
      return;
    }
    setNotice({ kind: "error", message: describeError(error, fallback) });
  }, [signOut, resume]);

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await work();
    } catch (error) {
      reportError(error, "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, [reportError]);

  const projectsQuery = useQuery({
    queryKey: keys.projects(token),
    enabled: token !== "",
    queryFn: () => unwrap(client.GET("/v1/projects", { headers: authHeaders({ token }) }), token),
  });
  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);
  const project = projects.find((row) => row.id === projectId) ?? projects[0] ?? null;

  const environmentsQuery = useQuery({
    queryKey: keys.environments(token, project?.id ?? ""),
    enabled: token !== "" && project !== null,
    queryFn: () => unwrap(client.GET("/v1/projects/{projectId}/environments", { params: { path: { projectId: project!.id } }, headers: authHeaders({ token }) }), token),
  });
  const environments = useMemo(() => environmentsQuery.data ?? [], [environmentsQuery.data]);
  const environment = environments.find((row) => row.id === environmentId) ?? environments[0] ?? null;

  useEffect(() => {
    if (projectsQuery.error) reportError(projectsQuery.error, "Could not load projects.");
  }, [projectsQuery.error, reportError]);
  useEffect(() => {
    if (environmentsQuery.error) reportError(environmentsQuery.error, "Could not load environments.");
  }, [environmentsQuery.error, reportError]);

  // The demo player belongs to one environment.
  useEffect(() => {
    setDemoPlayerId("");
    setDemoPlayerToken("");
  }, [project?.id, environment?.id]);

  const selectProject = useCallback((next: Project) => {
    queryClient.setQueryData(keys.projects(token), (rows: Project[] | undefined) => (rows ?? []).some((row) => row.id === next.id) ? (rows ?? []).map((row) => row.id === next.id ? { ...row, ...next } : row) : [...(rows ?? []), next]);
    setProjectId(next.id);
  }, [queryClient, token]);

  const setEnvironments = useCallback((rows: Environment[]) => {
    if (project) queryClient.setQueryData(keys.environments(token, project.id), rows);
  }, [queryClient, token, project]);

  const workspace = useMemo<Workspace | null>(() => project && environment ? {
    token, project, environment, environments, setProject: selectProject, setEnvironments,
    onProjectArchived: () => void run(async () => {
      setProjectId("");
      await queryClient.invalidateQueries({ queryKey: keys.projects(token) });
      setNotice({ kind: "success", message: "Project archived. Its data is kept and its runtime APIs are stopped." });
    }),
    openScreen: setScreen,
    demoPlayerId, setDemoPlayerId, demoPlayerToken, setDemoPlayerToken,
    busy, run, notify: setNotice, reportError,
  } : null, [token, project, environment, environments, selectProject, setEnvironments, run, queryClient, demoPlayerId, demoPlayerToken, busy, reportError, setScreen]);

  async function authenticate(email: string, password: string) {
    await run(async () => {
      // The dashboard only signs in. Accounts are created through POST /v1/auth/register
      // (the API still offers it); there is deliberately no sign-up form here.
      const session = await unwrap(client.POST("/v1/auth/login", { body: { email, password } }));
      startSession(session);
      setNotice({ kind: "success", message: "Welcome back." });
    });
  }

  if (publicDocs) return (
    <Suspense fallback={<div className="boot-screen" role="status"><BrandLogo size={30} /> Loading documentation…</div>}>
      <DocsPublic onExit={closeDocs} />
    </Suspense>
  );
  if (restoring) return <div className="boot-screen" role="status"><BrandLogo size={30} /> Restoring your session…</div>;
  if (!token) return <LoginScreen busy={busy} notice={notice} onDismiss={() => setNotice(null)} onAuthenticate={authenticate} onOpenDocs={openDocs} />;

  const email = user?.email ?? "";
  // `docs` is not in the sidebar: the account menu opens it, so fall back to its lazy view.
  const Active = screens.find((row) => row.id === screen)?.view ?? DocsScreen;
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><BrandLogo size={32} /> REALMSTACK</div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="main-nav">
          {screens.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`nav-item ${screen === id ? "active" : ""}`} onClick={() => setScreen(id)}>
              <Icon size={19} strokeWidth={1.8} /><span>{label}</span>{screen === id && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-card"><div className="avatar">{email.slice(0, 1).toUpperCase()}</div><div className="user-meta"><b>{email}</b><small>Workspace owner</small></div><button className="icon-button" title="Sign out" onClick={() => void signOut()}><LogOut size={18} /></button></div>
          <div className="version">REALMSTACK <span>•</span> DEVELOPER CONSOLE</div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="crumb"><span>Projects</span><span className="slash">/</span><b>{project?.name ?? "Select a project"}</b></div>
          <div className="top-actions">
            {project && <button className="button secondary" onClick={() => setCreatingProject(true)}><Plus size={16} /> New project</button>}
            {projects.length > 0 && <select aria-label="Project" value={project?.id ?? ""} onChange={(event) => setProjectId(event.target.value)}>{projects.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}
            {environments.length > 0 && <select aria-label="Environment" value={environment?.id ?? ""} onChange={(event) => setEnvironmentId(event.target.value)}>{environments.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select>}
            <UserMenu email={email} onDocs={() => setScreen("docs")} onSettings={() => setScreen("settings")} onSignOut={() => void signOut()} />
          </div>
        </header>
        {creatingProject && <CreateProjectModal token={token} busy={busy} run={run} onClose={() => setCreatingProject(false)} onCreated={(created) => { selectProject(created); setCreatingProject(false); }} />}
        <div className="content">
          {notice && <NoticeView notice={notice} onDismiss={() => setNotice(null)} />}
          {screen === "docs" ? (
            // Documentation needs no project or environment, so it also works in a clean
            // workspace.
            <Suspense fallback={<p className="empty-text">Loading documentation…</p>}>
              <DocsScreen />
            </Suspense>
          ) : projectsQuery.isPending ? <p className="empty-text">Loading projects…</p>
            : !project ? <ProjectsEmpty token={token} busy={busy} run={run} onCreated={selectProject} />
            : !environment ? (environmentsQuery.isPending ? <p className="empty-text">Loading environments…</p>
              : <div className="empty-card"><div className="empty-icon"><Boxes /></div><h2>Choose an environment</h2><p>This project does not have an environment yet.</p><button className="button primary" disabled={busy} onClick={() => void run(async () => { const created = await unwrap(client.POST("/v1/projects/{projectId}/environments", { params: { path: { projectId: project.id } }, body: { name: "development" }, headers: authHeaders({ token }) }), token); setEnvironments([created]); setEnvironmentId(created.id); })}><Plus size={18} /> Create development environment</button></div>)
            : <WorkspaceContext.Provider value={workspace}><Suspense fallback={<p className="empty-text">Loading…</p>}><Active /></Suspense></WorkspaceContext.Provider>}
        </div>
      </main>
      {/* Spans the sidebar and the main area, below both; only the main area scrolls. */}
      <AppFooter />
      <BrandWatermark />
    </div>
  );
}

export default App;
