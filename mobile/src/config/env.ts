/**
 * Single place that reads runtime configuration.
 *
 * EXPO_PUBLIC_API_BASE_URL is the server ORIGIN only (no path), e.g.
 * http://192.168.1.20:4000 . The API client appends "/api/...".
 * There is deliberately no default: a missing value is a configuration error.
 */
export type ApiConfig = { ok: true; baseUrl: string } | { ok: false; error: string };

export function readApiConfig(raw: string | undefined = process.env.EXPO_PUBLIC_API_BASE_URL): ApiConfig {
  const value = raw?.trim();
  if (!value) {
    return {
      ok: false,
      error:
        'Backend URL is not configured. Set EXPO_PUBLIC_API_BASE_URL in mobile/.env and restart Metro.',
    };
  }
  const invalid: ApiConfig = {
    ok: false,
    error:
      'EXPO_PUBLIC_API_BASE_URL must be an http:// or https:// origin (host and optional port only, no path, query or fragment).',
  };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid;
  }
  const hasPath = url.pathname !== '' && url.pathname !== '/';
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !url.hostname ||
    url.username ||
    url.password ||
    hasPath ||
    url.search ||
    url.hash
  ) {
    return invalid;
  }
  return { ok: true, baseUrl: `${url.protocol}//${url.host}` };
}
