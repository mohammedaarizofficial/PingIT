/**
 * Client-side validation for usability only. The server is authoritative.
 * Pure functions: each returns an error code (mapped to i18n by the screens) or null.
 */
export const PASSWORD_MIN_CHARACTERS = 12;
export const PASSWORD_MAX_BYTES = 1024;
export const DISPLAY_NAME_MAX_CHARACTERS = 100;
const EMAIL_MAX_CHARACTERS = 254;

export type EmailError = 'required' | 'invalid';
export type LoginPasswordError = 'required';
export type NewPasswordError = 'required' | 'invalidCharacters' | 'tooShort' | 'tooLong';
export type ResetTokenError = 'required';
export type ConfirmError = 'mismatch';
export type DisplayNameError = 'required' | 'tooLong';

/** Length in characters (Unicode code points, not UTF-16 units). */
export function characterLength(value: string): number {
  return Array.from(value).length;
}

/** Length in bytes of the UTF-8 encoding (no TextEncoder dependency). */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function validateEmail(value: string): EmailError | null {
  const email = value.trim();
  if (!email) return 'required';
  if (email.length > EMAIL_MAX_CHARACTERS || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'invalid';
  return null;
}

/** Login only checks that a password was entered; rules apply when it is created. */
export function validateLoginPassword(value: string): LoginPasswordError | null {
  return value.length === 0 ? 'required' : null;
}

/**
 * Minimum 12 characters, maximum 1024 bytes of UTF-8, no composition rules. Never trimmed.
 * NUL characters are rejected, as the server does (the check runs before the length checks).
 */
export function validateNewPassword(value: string): NewPasswordError | null {
  if (value.length === 0) return 'required';
  if (value.includes('\u0000')) return 'invalidCharacters';
  if (characterLength(value) < PASSWORD_MIN_CHARACTERS) return 'tooShort';
  if (utf8ByteLength(value) > PASSWORD_MAX_BYTES) return 'tooLong';
  return null;
}

/** The emailed token must be present. Its exact format is checked by the server only. */
export function validateResetToken(value: string): ResetTokenError | null {
  return value.trim() === '' ? 'required' : null;
}

export function validateConfirmPassword(password: string, confirm: string): ConfirmError | null {
  return password === confirm ? null : 'mismatch';
}

export function validateDisplayName(value: string): DisplayNameError | null {
  const name = value.trim();
  if (!name) return 'required';
  if (characterLength(name) > DISPLAY_NAME_MAX_CHARACTERS) return 'tooLong';
  return null;
}
