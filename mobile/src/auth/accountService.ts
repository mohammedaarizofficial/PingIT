import type { User } from '../types/api';

/**
 * Account service boundary. NOT CONNECTED: the backend exposes no auth routes yet, so both
 * functions throw. Nothing here calls the network and nothing fabricates a success.
 *
 * To connect (per API_SPEC section 2, once the backend exposes the routes):
 * - `login` calls `POST /api/v1/auth/login` with `{ email, password, device }` through
 *   `request()` (not `authRequest`: a 401 there is a credential failure, not a session expiry)
 *   and returns the `Session` `{ token, user }`. The caller must then call
 *   `useAuth().signIn({ token, user })`.
 * - `register` calls `POST /api/v1/auth/register` with
 *   `{ email, password, display_name, timezone, locale }` and resolves on the generic `202`.
 */
export class AccountServiceNotConnectedError extends Error {
  constructor() {
    super('Live sign-in is not connected yet.');
    this.name = 'AccountServiceNotConnectedError';
  }
}

export type LoginInput = { email: string; password: string };
export type RegisterInput = { displayName: string; email: string; password: string };
export type LoginResult = { token: string; user: User };

export async function login(input: LoginInput): Promise<LoginResult> {
  void input;
  throw new AccountServiceNotConnectedError();
}

export async function register(input: RegisterInput): Promise<void> {
  void input;
  throw new AccountServiceNotConnectedError();
}
