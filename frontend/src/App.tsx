import { useEffect, useState } from 'react';
import { Building2, LogOut, Ruler } from 'lucide-react';
import AuthModal from './components/AuthModal';
import { ArtemusApiError, getCurrentSession, logoutArtemus } from './api/artemusClient';
import type { AuthSession } from './types/artemus';

type AppState =
  | { kind: 'loading' }
  | { kind: 'anonymous' }
  | { kind: 'authenticated'; session: AuthSession };

function setRoleLocation(path: AuthSession['redireccion'] | '/') {
  window.history.replaceState(null, '', path);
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

  function handleAuthenticated(session: AuthSession) {
    setRoleLocation(session.redireccion);
    setNotice(null);
    setAppState({ kind: 'authenticated', session });
  }

  async function handleSignOut() {
    setIsSigningOut(true);
    setNotice(null);
    try {
      await logoutArtemus();
      setRoleLocation('/');
      setAppState({ kind: 'anonymous' });
    } catch (error: unknown) {
      setNotice(getMessage(error));
    } finally {
      setIsSigningOut(false);
    }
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
          {appState.kind === 'authenticated' && (
            <section className="role-landing" aria-labelledby="landing-title">
              <div className="landing-icon"><Building2 size={23} aria-hidden="true" /></div>
              <p className="eyebrow">Panel de {appState.session.usuario.rol === 'PROPIETARIO' ? 'propietario' : 'arquitecto'}</p>
              <h1 id="landing-title">
                {appState.session.usuario.rol === 'PROPIETARIO' ? 'Proyectos residenciales' : 'Consola de revisión técnica'}
              </h1>
              <p>
                {appState.session.usuario.rol === 'PROPIETARIO'
                  ? 'Aquí podrás organizar los datos de tu terreno y preparar la propuesta de tu vivienda.'
                  : 'Aquí podrás revisar propuestas y acompañar cada proyecto con tu criterio profesional.'}
              </p>
              <div className="landing-summary">
                <span className="summary-mark"><Ruler size={16} aria-hidden="true" /></span>
                <div><strong>Bienvenido, {appState.session.usuario.nombre_completo}</strong><span>Tu espacio de trabajo está listo.</span></div>
                <span className="summary-role">{appState.session.usuario.rol}</span>
              </div>
            </section>
          )}
        </section>
      </main>
    </div>
  );
}
