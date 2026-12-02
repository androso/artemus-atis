import type {
  ArtemusRole,
  ArtemusUser,
  AuthRedirect,
  AuthResponse,
  AuthSession,
  LoginInput,
  RegistrationInput,
} from '../types/artemus';

export class ArtemusApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'ArtemusApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isArtemusRole(value: unknown): value is ArtemusRole {
  return value === 'PROPIETARIO' || value === 'ARQUITECTO';
}

function redirectForRole(role: ArtemusRole): AuthRedirect {
  switch (role) {
    case 'PROPIETARIO':
      return '/propietario';
    case 'ARQUITECTO':
      return '/arquitecto';
    default: {
      const exhaustive: never = role;
      return exhaustive;
    }
  }
}

function parseUser(value: unknown): ArtemusUser {
  if (!isRecord(value)) {
    throw new ArtemusApiError('La respuesta del servidor no contiene un usuario válido.', 502);
  }

  const { usuario_id, nombre_completo, correo, rol } = value;
  if (
    typeof usuario_id !== 'string' ||
    usuario_id.length === 0 ||
    typeof nombre_completo !== 'string' ||
    typeof correo !== 'string' ||
    !isArtemusRole(rol)
  ) {
    throw new ArtemusApiError('La respuesta del servidor no contiene un usuario válido.', 502);
  }

  return { usuario_id, nombre_completo, correo, rol };
}

function parseAuthResponse(value: unknown): AuthSession {
  if (!isRecord(value) || value.ok !== true) {
    throw new ArtemusApiError('La respuesta del servidor no es válida.', 502);
  }

  const usuario = parseUser(value.usuario);
  const redireccion = redirectForRole(usuario.rol);
  if (value.redireccion !== redireccion) {
    throw new ArtemusApiError('La respuesta del servidor no coincide con el rol del usuario.', 502);
  }

  const response: AuthResponse = { ok: true, usuario, redireccion };
  return { usuario: response.usuario, redireccion: response.redireccion };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function responseError(value: unknown, status: number): ArtemusApiError {
  const message = isRecord(value) && typeof value.error === 'string'
    ? value.error
    : `No se pudo completar la solicitud (HTTP ${status}).`;
  return new ArtemusApiError(message, status);
}

async function postJson(path: string, input: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw responseError(body, response.status);
  }
  return body;
}

export async function loginArtemus(input: LoginInput): Promise<AuthSession> {
  return parseAuthResponse(await postJson('/api/auth/login', input));
}

export async function registerArtemus(input: RegistrationInput): Promise<AuthSession> {
  return parseAuthResponse(await postJson('/api/auth/register', input));
}

export async function getCurrentSession(): Promise<AuthSession | null> {
  const response = await fetch('/api/auth/me', { credentials: 'include' });
  const body = await readJson(response);
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw responseError(body, response.status);
  }
  return parseAuthResponse(body);
}

export async function logoutArtemus(): Promise<void> {
  const response = await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
  if (!response.ok) {
    throw responseError(await readJson(response), response.status);
  }
}
