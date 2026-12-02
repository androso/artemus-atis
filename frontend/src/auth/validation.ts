import type { ArtemusRole } from '../types/artemus';

export type AuthFormMode = 'login' | 'register';

export interface AuthFormValues {
  nombre_completo: string;
  correo: string;
  contrasena: string;
  rol: ArtemusRole;
}

export type AuthField = 'nombre_completo' | 'correo' | 'contrasena';
export type AuthFieldErrors = Partial<Record<AuthField, string>>;

const EMAIL_LOCAL_PART = /^[A-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const EMAIL_DOMAIN_LABEL = /^[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?$/i;

export function isValidEmailAddress(value: string): boolean {
  const email = value.trim();
  if (email.length === 0 || email.length > 254) {
    return false;
  }

  const separator = email.lastIndexOf('@');
  if (separator <= 0 || separator !== email.indexOf('@')) {
    return false;
  }

  const localPart = email.slice(0, separator);
  const domain = email.slice(separator + 1);
  if (localPart.length > 64 || !EMAIL_LOCAL_PART.test(localPart) || domain.length > 253) {
    return false;
  }

  const labels = domain.split('.');
  return labels.length >= 2 && labels.every((label) => EMAIL_DOMAIN_LABEL.test(label));
}

export function passwordValidationError(value: string): string | null {
  if (Array.from(value).length < 8) {
    return 'Usa al menos 8 caracteres.';
  }
  if (!/[A-Z]/.test(value)) {
    return 'Incluye al menos una letra mayúscula.';
  }
  if (!/[0-9]/.test(value)) {
    return 'Incluye al menos un número.';
  }
  if (!/[^A-Za-z0-9]/.test(value)) {
    return 'Incluye al menos un símbolo especial.';
  }
  return null;
}

export function validateAuthForm(mode: AuthFormMode, values: AuthFormValues): AuthFieldErrors {
  const errors: AuthFieldErrors = {};
  const name = values.nombre_completo.trim();
  if (mode === 'register' && Array.from(name).length < 2) {
    errors.nombre_completo = 'Escribe tu nombre completo.';
  } else if (mode === 'register' && Array.from(name).length > 120) {
    errors.nombre_completo = 'El nombre no puede superar 120 caracteres.';
  }
  if (!isValidEmailAddress(values.correo)) {
    errors.correo = 'Escribe un correo electrónico válido.';
  }
  const passwordError = passwordValidationError(values.contrasena);
  if (passwordError) {
    errors.contrasena = passwordError;
  }
  return errors;
}
