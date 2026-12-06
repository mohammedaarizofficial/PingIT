/**
 * Errors thrown by the auth state. Kept in their own module so screens can `instanceof` them
 * without importing the provider.
 */

/** A login returned a different account than the one whose sign-out is pending. Nothing was stored. */
export class PendingAccountMismatchError extends Error {
  constructor() {
    super('The signed-in account does not match the account whose sign-out is pending.');
    this.name = 'PendingAccountMismatchError';
  }
}
