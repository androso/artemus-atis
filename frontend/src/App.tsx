import { useEffect, useRef, useState } from 'react';
import { LogOut, Ruler } from 'lucide-react';
import AuthModal from './components/AuthModal';
import PlanEditor from './components/PlanEditor';
import PlanosDashboard from './components/PlanosDashboard';
import ProjectsPanel from './components/ProjectsPanel';
import Dashboard from './components/Dashboard';
import { ArtemusApiError, getCurrentSession, logoutArtemus } from './api/artemusClient';
import type { PlanRecord } from './api/plansClient';
import type { AuthSession } from './types/artemus';

type AppState =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'authenticated'; session: AuthSession };

type WorkspaceTab = 'plans' | 'projects';
type ActivePlanRoute =
  | { kind: 'closed' }
  | { kind: 'open'; planId: string };

function readPlanRoute(): ActivePlanRoute {
  const planId = new URLSearchParams(window.location.search).get('plan');
  return planId ? { kind: 'open', planId } : { kind: 'closed' };
}

function setRoleLocation(path: AuthSession['redireccion'] | '/', preservePlan = true) {
  const planId = preservePlan ? new URLSearchParams(window.location.search).get('plan') : null;
  const query = planId ? `?plan=${encodeURIComponent(planId)}` : '';
  window.history.replaceState(null, '', `${path}${query}`);
}

function updatePlanLocation(planId: string | null, method: 'push' | 'replace') {
  const url = new URL(window.location.href);
  if (planId) url.searchParams.set('plan', planId);
  else url.searchParams.delete('plan');
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (method === 'push') window.history.pushState(null, '', path);
  else window.history.replaceState(null, '', path);
}

function getMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo conectar con Artemus. Inténtalo de nuevo.';
}

export default function App() {
  const [appState, setAppState] = useState<AppState>({ kind: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(() => (
    new URLSearchParams(window.location.search).has('plan') ? 'plans' : 'projects'
  ));
  const [activePlanRoute, setActivePlanRoute] = useState<ActivePlanRoute>(readPlanRoute);
  const [plansRefreshToken, setPlansRefreshToken] = useState(0);
  const activePlanRef = useRef(activePlanRoute);
  activePlanRef.current = activePlanRoute;
  const beforePlanNavigate = useRef<(() => Promise<boolean>) | null>(null);

  useEffect(() => {
    let isActive = true;
    getCurrentSession()
      .then((session) => {
        if (!isActive) return;
        if (session) {
          setRoleLocation(session.redireccion);
          setAppState({ kind: 'authenticated', session });
        } else {
          setRoleLocation('/');
          setAppState({ kind: 'anonymous' });
        }
      })
      .catch((error: unknown) => {
        if (!isActive) return;
        setNotice(getMessage(error));
        setAppState({ kind: 'anonymous' });
      });
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    let navigationPending = false;
    async function handlePopState() {
      const current = activePlanRef.current;
      const destination = readPlanRoute();
      if (current.kind === 'open' && (destination.kind !== 'open' || destination.planId !== current.planId)) {
        if (navigationPending) return;
        navigationPending = true;
        try {
          if (beforePlanNavigate.current && !(await beforePlanNavigate.current())) {
            // Keep the editor mounted and restore the plan URL if leaving was cancelled.
            updatePlanLocation(current.planId, 'push');
            return;
          }
        } finally {
          navigationPending = false;
        }
      }
      const next = readPlanRoute();
      setActivePlanRoute(next);
      if (next.kind === 'closed') {
        setWorkspaceTab('plans');
        setPlansRefreshToken((current) => current + 1);
      }
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  function handleAuthenticated(session: AuthSession) {
    setRoleLocation(session.redireccion);
    setNotice(null);
    if (!new URLSearchParams(window.location.search).has('plan')) {
      setWorkspaceTab('projects');
    }
    setAppState({ kind: 'authenticated', session });
  }

  function handleOpenPlan(plan: PlanRecord) {
    setWorkspaceTab('plans');
    setActivePlanRoute({ kind: 'open', planId: plan.id });
    updatePlanLocation(plan.id, 'push');
  }

  function handleClosePlan() {
    setActivePlanRoute({ kind: 'closed' });
    setWorkspaceTab('plans');
    setPlansRefreshToken((current) => current + 1);
    updatePlanLocation(null, 'replace');
  }

  async function handleSignOut() {
    setIsSigningOut(true);
    setNotice(null);
    try {
      await logoutArtemus();
      setRoleLocation('/', false);
      setActivePlanRoute({ kind: 'closed' });
      setAppState({ kind: 'anonymous' });
    } catch (error: unknown) {
      setNotice(getMessage(error));
    } finally {
      setIsSigningOut(false);
    }
  }

  if (appState.kind === 'authenticated' && activePlanRoute.kind !== 'closed') {
    const accountId = appState.session.usuario.usuario_id;
    return (
      <PlanEditor
        key={activePlanRoute.planId}
        planId={activePlanRoute.planId}
        accountId={accountId}
        beforeNavigateRef={beforePlanNavigate}
        onClose={handleClosePlan}
      />
    );
  }

  return (
    <div className="app-frame">
      <header className="topbar">
        <div className="brand" aria-label="Artemus">
          <span className="brand-mark"><Ruler size={17} aria-hidden="true" /></span>
          <span>ARTEMUS</span>
        </div>
        <div className="topbar-right">
          {appState.kind === 'authenticated' && (
            <div className="user-control">
              <div className="user-pill">
                <span className="user-avatar">{appState.session.usuario.nombre_completo.trim().slice(0, 1).toUpperCase()}</span>
                <span className="user-name">{appState.session.usuario.nombre_completo}</span>
                <span className="role-badge">{appState.session.usuario.rol}</span>
              </div>
              <button className="button button-quiet signout-button" type="button" disabled={isSigningOut} onClick={() => void handleSignOut()}>
                <LogOut size={15} aria-hidden="true" />
                <span>{isSigningOut ? 'Saliendo…' : 'Cerrar sesión'}</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {appState.kind === 'authenticated' ? (
        <main className="workspace-layout">
          {notice && <p className="notice" role="alert">{notice}</p>}
          <nav className="workspace-sections" role="tablist" aria-label="Espacios de trabajo">
            <button
              className={workspaceTab === 'plans' ? 'workspace-section-tab active' : 'workspace-section-tab'}
              type="button"
              role="tab"
              id="tab-planos-libres"
              aria-selected={workspaceTab === 'plans'}
              aria-controls="panel-planos-libres"
              onClick={() => setWorkspaceTab('plans')}
            >
              Planos libres
            </button>
            <button
              className={workspaceTab === 'projects' ? 'workspace-section-tab active' : 'workspace-section-tab'}
              type="button"
              role="tab"
              id="tab-proyectos-artemus"
              aria-selected={workspaceTab === 'projects'}
              aria-controls="panel-proyectos-artemus"
              onClick={() => setWorkspaceTab('projects')}
            >
              Proyectos Artemus
            </button>
          </nav>
          <section id="panel-planos-libres" role="tabpanel" aria-labelledby="tab-planos-libres" hidden={workspaceTab !== 'plans'}>
            <PlanosDashboard refreshToken={plansRefreshToken} onOpenPlan={handleOpenPlan} />
          </section>
          <section id="panel-proyectos-artemus" role="tabpanel" aria-labelledby="tab-proyectos-artemus" hidden={workspaceTab !== 'projects'}>
            {appState.session.usuario.rol === 'PROPIETARIO' && <Dashboard key={appState.session.usuario.usuario_id} />}
            <ProjectsPanel key={appState.session.usuario.usuario_id} session={appState.session} />
          </section>
        </main>
      ) : (
        <main className="main-layout">
          <section className="intro-panel" aria-label="Artemus">
            <div className="intro-content">
              <h2>Planifica tu proyecto residencial y visualiza una propuesta 2D.</h2>
            </div>
            <div className="decor-grid" aria-hidden="true"><span /><span /><span /><span /><span /><span /><span /><span /><span /></div>
          </section>

          <section className="content-panel" aria-live="polite">
            {notice && <p className="notice" role="alert">{notice}</p>}
            {appState.kind === 'loading' && <p className="loading-state">Comprobando tu sesión…</p>}
            {appState.kind === 'anonymous' && <AuthModal onAuthenticated={handleAuthenticated} />}
          </section>
        </main>
      )}
    </div>
  );
}
