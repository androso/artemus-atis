export type ArtemusRole = 'PROPIETARIO' | 'ARQUITECTO';

export type AuthRedirect = '/propietario' | '/arquitecto';

export interface ArtemusUser {
  usuario_id: string;
  nombre_completo: string;
  correo: string;
  rol: ArtemusRole;
}

export interface AuthResponse {
  ok: true;
  usuario: ArtemusUser;
  redireccion: AuthRedirect;
}

export type AuthSession = Pick<AuthResponse, 'usuario' | 'redireccion'>;

export interface LoginInput {
  correo: string;
  contrasena: string;
}

export interface RegistrationInput extends LoginInput {
  nombre_completo: string;
  rol: ArtemusRole;
}
