import React, { useEffect, useRef, useState } from 'react';
import { LogIn, ShieldCheck, UserPlus, X } from 'lucide-react';
import { ArtemusApiError, loginArtemus, registerArtemus } from '../api/artemusClient';
import type { ArtemusRole, ArtemusUser } from '../types/artemus';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (user: ArtemusUser) => void;
}

const EMAIL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

function validatePassword(pw: string): string | null {
  if (pw.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (!/[A-Z]/.test(pw)) return 'Debe incluir al menos una letra mayúscula.';
  if (!/[0-9]/.test(pw)) return 'Debe incluir al menos un número.';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Debe incluir al menos un símbolo especial.';
  return null;
}

export const AuthModal: React.FC<AuthModalProps> = ({ open, onClose, onAuthenticated }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [nombre, setNombre] = useState('');
  const [correo, setCorreo] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [rol, setRol] = useState<ArtemusRole>('PROPIETARIO');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setError(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = correo.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      setError('Ingresa un correo electrónico con formato válido.');
      return;
    }

    if (mode === 'register') {
      if (nombre.trim().length < 2) {
        setError('Ingresa tu nombre completo.');
        return;
      }
      const pwErr = validatePassword(contrasena);
      if (pwErr) {
        setError(pwErr);
        return;
      }
    } else if (!contrasena) {
      setError('Ingresa tu contraseña.');
      return;
    }

    setBusy(true);
    try {
      const resp =
        mode === 'login'
          ? await loginArtemus(trimmedEmail, contrasena)
          : await registerArtemus({
              nombre_completo: nombre.trim(),
              correo: trimmedEmail,
              contrasena,
              rol,
            });
      onAuthenticated(resp.usuario);
      onClose();
    } catch (err) {
      if (err instanceof ArtemusApiError) {
        setError(err.message);
      } else {
        setError('No se pudo conectar con el servidor.');
      }
    } finally {
      setBusy(false);
    }
  };

  const quickDemoLogin = async (demoEmail: string) => {
    setError(null);
    setBusy(true);
    try {
      const resp = await loginArtemus(demoEmail, 'Artemus2026!');
      onAuthenticated(resp.usuario);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión demo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="sp-dialog artemus-auth-dialog"
      aria-labelledby="auth-modal-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-header">
        <div>
          <h2 id="auth-modal-title" className="dialog-title">
            {mode === 'login' ? 'Iniciar sesión en Artemus' : 'Crear cuenta en Artemus'}
          </h2>
          <p className="dialog-subtitle">
            Accede a tus proyectos residenciales, requisitos 2D y revisión arquitectónica.
          </p>
        </div>
        <button type="button" className="icon-btn-sm" onClick={onClose} aria-label="Cerrar">
          <X size={16} />
        </button>
      </div>

      <div className="artemus-auth-tabs">
        <button
          type="button"
          className={`artemus-tab-btn ${mode === 'login' ? 'active' : ''}`}
          onClick={() => {
            setMode('login');
            setError(null);
          }}
        >
          <LogIn size={14} />
          <span>Iniciar sesión</span>
        </button>
        <button
          type="button"
          className={`artemus-tab-btn ${mode === 'register' ? 'active' : ''}`}
          onClick={() => {
            setMode('register');
            setError(null);
          }}
        >
          <UserPlus size={14} />
          <span>Registrarse</span>
        </button>
      </div>

      <form className="dialog-body" onSubmit={handleSubmit}>
        {error && (
          <div className="artemus-alert artemus-alert-error" role="alert">
            {error}
          </div>
        )}

        {mode === 'register' && (
          <label className="form-field">
            <span className="form-label">Nombre completo</span>
            <input
              type="text"
              className="form-input"
              placeholder="Ej. Steisy Benítez"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
            />
          </label>
        )}

        <label className="form-field">
          <span className="form-label">Correo electrónico</span>
          <input
            type="email"
            className="form-input"
            placeholder="correo@ejemplo.com"
            value={correo}
            onChange={(e) => setCorreo(e.target.value)}
            required
          />
        </label>

        <label className="form-field">
          <span className="form-label">Contraseña</span>
          <input
            type="password"
            className="form-input"
            placeholder="Mínimo 8 caracteres, 1 mayúscula, 1 número, 1 símbolo"
            value={contrasena}
            onChange={(e) => setContrasena(e.target.value)}
            required
          />
        </label>

        {mode === 'register' && (
          <label className="form-field">
            <span className="form-label">Rol en el sistema</span>
            <select
              className="form-select"
              value={rol}
              onChange={(e) => setRol(e.target.value as ArtemusRole)}
            >
              <option value="PROPIETARIO">Propietario (crear proyectos y layouts)</option>
              <option value="ARQUITECTO">Arquitecto (auditoría técnica y dictámenes)</option>
            </select>
          </label>
        )}

        <div className="dialog-footer" style={{ padding: 0, borderTop: 'none', marginTop: 8 }}>
          <button type="button" className="btn-ghost-sm" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn-navy-primary" disabled={busy}>
            <ShieldCheck size={15} />
            <span>
              {busy
                ? 'Validando...'
                : mode === 'login'
                ? 'Iniciar sesión'
                : 'Crear cuenta'}
            </span>
          </button>
        </div>

        <div className="artemus-demo-box">
          <div className="artemus-demo-title">Acceso rápido de demostración</div>
          <div className="artemus-demo-actions">
            <button
              type="button"
              className="btn-ghost-xs"
              disabled={busy}
              onClick={() => quickDemoLogin('propietario@artemus.app')}
            >
              Propietario demo
            </button>
            <button
              type="button"
              className="btn-ghost-xs"
              disabled={busy}
              onClick={() => quickDemoLogin('arquitecto@artemus.app')}
            >
              Arquitecto demo
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};
