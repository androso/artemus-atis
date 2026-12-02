import { useState, type FormEvent } from 'react';
import { ArrowRight, Hammer, Home } from 'lucide-react';
import { ArtemusApiError, loginArtemus, registerArtemus } from '../api/artemusClient';
import type { ArtemusRole, AuthSession } from '../types/artemus';
import {
  validateAuthForm,
  type AuthField,
  type AuthFieldErrors,
  type AuthFormMode,
  type AuthFormValues,
} from '../auth/validation';

interface AuthModalProps {
  onAuthenticated: (session: AuthSession) => void;
}

interface DemoAccount {
  correo: string;
  contrasena: string;
}

const DEMO_ACCOUNTS: Record<ArtemusRole, DemoAccount> = {
  PROPIETARIO: {
    correo: 'propietario@artemus.app',
    contrasena: 'Artemus2026!',
  },
  ARQUITECTO: {
    correo: 'arquitecto@artemus.app',
    contrasena: 'Artemus2026!',
  },
};

const INITIAL_VALUES: AuthFormValues = {
  nombre_completo: '',
  correo: '',
  contrasena: '',
  rol: 'PROPIETARIO',
};

const AUTH_FIELDS: readonly AuthField[] = ['nombre_completo', 'correo', 'contrasena'];

/** Keep the server's per-field errors (`campos`) that belong to this form. */
function pickAuthFieldErrors(campos: Record<string, string>): AuthFieldErrors {
  const errors: AuthFieldErrors = {};
  for (const field of AUTH_FIELDS) {
    if (campos[field]) {
      errors[field] = campos[field];
    }
  }
  return errors;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo conectar con Artemus. Inténtalo de nuevo.';
}

export default function AuthModal({ onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<AuthFormMode>('login');
  const [values, setValues] = useState<AuthFormValues>(INITIAL_VALUES);
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  function clearFieldError(field: AuthField) {
    setFieldErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }

  function updateField<Field extends keyof AuthFormValues>(field: Field, value: AuthFormValues[Field]) {
    setValues((previous) => ({ ...previous, [field]: value }));
    if (field === 'correo' || field === 'contrasena' || field === 'nombre_completo') {
      clearFieldError(field);
    }
    setServerError(null);
  }

  async function submitLogin(correo: string, contrasena: string) {
    setIsSubmitting(true);
    setServerError(null);
    try {
      onAuthenticated(await loginArtemus({ correo, contrasena }));
    } catch (error: unknown) {
      setServerError(getErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const errors = validateAuthForm(mode, values);
    setFieldErrors(errors);
    setServerError(null);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        const session = await registerArtemus({
          nombre_completo: values.nombre_completo.trim(),
          correo: values.correo.trim().toLowerCase(),
          contrasena: values.contrasena,
          rol: values.rol,
        });
        onAuthenticated(session);
      } else {
        const session = await loginArtemus({
          correo: values.correo.trim().toLowerCase(),
          contrasena: values.contrasena,
        });
        onAuthenticated(session);
      }
    } catch (error: unknown) {
      if (error instanceof ArtemusApiError) {
        setFieldErrors(pickAuthFieldErrors(error.campos));
      }
      setServerError(getErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleDemoSignIn(role: ArtemusRole) {
    const account = DEMO_ACCOUNTS[role];
    void submitLogin(account.correo, account.contrasena);
  }

  function fieldError(field: AuthField): string | undefined {
    return fieldErrors[field];
  }

  return (
    <section className="auth-card" aria-labelledby="auth-title">
      <div className="auth-heading">
        <h1 id="auth-title">{mode === 'login' ? 'Iniciar sesión' : 'Crea tu cuenta'}</h1>
      </div>

      <div className="auth-tabs" role="tablist" aria-label="Acceso a Artemus">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          className={mode === 'login' ? 'auth-tab active' : 'auth-tab'}
          onClick={() => {
            setMode('login');
            setFieldErrors({});
            setServerError(null);
          }}
        >
          Iniciar sesión
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'register'}
          className={mode === 'register' ? 'auth-tab active' : 'auth-tab'}
          onClick={() => {
            setMode('register');
            setFieldErrors({});
            setServerError(null);
          }}
        >
          Registrarse
        </button>
      </div>

      <form className="auth-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
        {mode === 'register' && (
          <label className="field" htmlFor="nombre_completo">
            <span>Nombre completo</span>
            <input
              id="nombre_completo"
              name="nombre_completo"
              autoComplete="name"
              value={values.nombre_completo}
              onChange={(event) => updateField('nombre_completo', event.currentTarget.value)}
              aria-invalid={Boolean(fieldError('nombre_completo'))}
              aria-describedby={fieldError('nombre_completo') ? 'nombre-error' : undefined}
            />
            {fieldError('nombre_completo') && <span className="field-error" id="nombre-error">{fieldError('nombre_completo')}</span>}
          </label>
        )}

        <label className="field" htmlFor="correo">
          <span>Correo electrónico</span>
          <input
            id="correo"
            name="correo"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={values.correo}
            onChange={(event) => updateField('correo', event.currentTarget.value)}
            aria-invalid={Boolean(fieldError('correo'))}
            aria-describedby={fieldError('correo') ? 'correo-error' : undefined}
          />
          {fieldError('correo') && <span className="field-error" id="correo-error">{fieldError('correo')}</span>}
        </label>

        <label className="field" htmlFor="contrasena">
          <span>Contraseña</span>
          <input
            id="contrasena"
            name="contrasena"
            type="password"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            value={values.contrasena}
            onChange={(event) => updateField('contrasena', event.currentTarget.value)}
            aria-invalid={Boolean(fieldError('contrasena'))}
            aria-describedby={fieldError('contrasena') ? 'contrasena-error' : mode === 'register' ? 'password-hint' : undefined}
          />
          {fieldError('contrasena') && <span className="field-error" id="contrasena-error">{fieldError('contrasena')}</span>}
          {!fieldError('contrasena') && (
            <span className="field-hint" id="password-hint">Mínimo 8 caracteres, una mayúscula, un número y un símbolo.</span>
          )}
        </label>

        {mode === 'register' && (
          <label className="field" htmlFor="rol">
            <span>Rol</span>
            <select
              id="rol"
              name="rol"
              value={values.rol}
              onChange={(event) => {
                const role = event.currentTarget.value;
                if (role === 'PROPIETARIO' || role === 'ARQUITECTO') {
                  updateField('rol', role);
                }
              }}
            >
              <option value="PROPIETARIO">Propietario</option>
              <option value="ARQUITECTO">Arquitecto</option>
            </select>
          </label>
        )}

        {serverError && <p className="auth-error" role="alert">{serverError}</p>}

        <button className="button button-primary auth-submit" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Conectando…' : mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}
          {!isSubmitting && <ArrowRight size={17} aria-hidden="true" />}
        </button>
      </form>

      {mode === 'login' && (
        <div className="demo-access" aria-label="Acceso de demostración">
          <div className="demo-divider"><span>O prueba una cuenta demo</span></div>
          <div className="demo-buttons">
            <button className="button button-demo" type="button" disabled={isSubmitting} onClick={() => handleDemoSignIn('PROPIETARIO')}>
              <Home size={16} aria-hidden="true" /> Propietario demo
            </button>
            <button className="button button-demo" type="button" disabled={isSubmitting} onClick={() => handleDemoSignIn('ARQUITECTO')}>
              <Hammer size={16} aria-hidden="true" /> Arquitecto demo
            </button>
          </div>
          <p>Las cuentas de demostración requieren datos de prueba configurados en el servidor.</p>
        </div>
      )}

    </section>
  );
}
