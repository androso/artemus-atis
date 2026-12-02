import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCurrentSession, loginArtemus, logoutArtemus } from '../api/artemusClient';
import { isValidEmailAddress, passwordValidationError, validateAuthForm } from '../auth/validation';
import type { AuthFormValues } from '../auth/validation';

const ownerSession = {
  ok: true,
  usuario: {
    usuario_id: 'owner-1',
    nombre_completo: 'Ana Propietaria',
    correo: 'ana@example.com',
    rol: 'PROPIETARIO',
  },
  redireccion: '/propietario',
};

function stubFetch(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('validación de registro', () => {
  it('acepta direcciones con formato válido y rechaza formatos incorrectos', () => {
    expect(isValidEmailAddress('ana.lopez+demo@example.com')).toBe(true);
    expect(isValidEmailAddress('ana@localhost')).toBe(false);
    expect(isValidEmailAddress('ana..lopez@example.com')).toBe(false);
    expect(isValidEmailAddress(`${'a'.repeat(250)}@example.com`)).toBe(false);
  });

  it('exige contraseña fuerte en registro y nombre completo', () => {
    const values: AuthFormValues = {
      nombre_completo: 'A',
      correo: 'ana@example.com',
      contrasena: 'weakpass',
      rol: 'PROPIETARIO',
    };

    expect(passwordValidationError('Artemus2026!')).toBeNull();
    expect(passwordValidationError('short')).toBe('Usa al menos 8 caracteres.');
    expect(passwordValidationError('artemus2026!')).toBe('Incluye al menos una letra mayúscula.');
    expect(passwordValidationError('Artemus!!!!')).toBe('Incluye al menos un número.');
    expect(passwordValidationError('Artemus2026')).toBe('Incluye al menos un símbolo especial.');
    expect(passwordValidationError('😀aaaaA1')).toBe('Usa al menos 8 caracteres.');
    expect(passwordValidationError('😀aaaaA1b')).toBeNull();
    expect(validateAuthForm('register', values)).toEqual({
      nombre_completo: 'Escribe tu nombre completo.',
      contrasena: 'Incluye al menos una letra mayúscula.',
    });
  });

  it('cuenta caracteres Unicode como puntos de código y limita el nombre', () => {
    const values: AuthFormValues = {
      nombre_completo: '🙂'.repeat(121),
      correo: 'ana@example.com',
      contrasena: 'Artemus2026!',
      rol: 'PROPIETARIO',
    };
    expect(validateAuthForm('register', values)).toEqual({
      nombre_completo: 'El nombre no puede superar 120 caracteres.',
    });
  });

  it('aplica la contraseña fuerte también antes de iniciar sesión', () => {
    const values: AuthFormValues = {
      nombre_completo: '',
      correo: 'ana@example.com',
      contrasena: 'oldpass',
      rol: 'PROPIETARIO',
    };
    expect(validateAuthForm('login', values)).toEqual({
      contrasena: 'Usa al menos 8 caracteres.',
    });
  });
});

describe('cliente de autenticación', () => {
  it('envía el login como JSON con cookie y conserva la ruta por rol', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify(ownerSession), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));

    await expect(loginArtemus({ correo: 'ana@example.com', contrasena: 'Clave2026!' })).resolves.toEqual({
      usuario: ownerSession.usuario,
      redireccion: '/propietario',
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ correo: 'ana@example.com', contrasena: 'Clave2026!' }),
    }));
  });

  it('restaura la sesión desde /me y trata 401 como sesión anónima', async () => {
    const fetchMock = stubFetch(new Response(JSON.stringify(ownerSession), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    await expect(getCurrentSession()).resolves.toEqual({
      usuario: ownerSession.usuario,
      redireccion: '/propietario',
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', { credentials: 'include' });

    stubFetch(new Response(JSON.stringify({ ok: false, error: 'No hay una sesión activa.' }), { status: 401 }));
    await expect(getCurrentSession()).resolves.toBeNull();
  });

  it('conserva el mensaje genérico del servidor para credenciales inválidas', async () => {
    stubFetch(new Response(JSON.stringify({ ok: false, error: 'Credenciales inválidas' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    }));
    await expect(loginArtemus({ correo: 'ana@example.com', contrasena: 'Artemus2026!' }))
      .rejects.toThrow('Credenciales inválidas');
  });

  it('cierra sesión con POST que admite una respuesta sin cuerpo', async () => {
    const fetchMock = stubFetch(new Response(null, { status: 200 }));
    await expect(logoutArtemus()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    });
  });
});
