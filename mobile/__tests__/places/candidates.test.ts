import {
  buildCandidateRequest,
  CANDIDATES_PATH,
  fetchPlaceCandidates,
  isDemoPlace,
  MAX_CANDIDATE_RESULTS,
  parseCandidateResponse,
} from '../../src/places/candidates';
import { geohashAreasAround } from '../../src/places/geohash';
import { ApiError, request } from '../../src/services/http';
import type { ReminderRequest } from '../../src/services/reminders';

const USER = { lat: 24.4539, lng: 54.3773 }; // fixed test coordinates
const AREA_A = 'thrn8';
const AREA_B = 'thrn9';
const TOKEN = 'token-value-for-tests';

function place(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    provider: 'fixture',
    provider_place_id: `ad-${id}`,
    lat: 24.4755,
    lng: 54.358,
    name: 'PingIT Demo Grocery Downtown 01',
    categories: ['grocery_store'],
    coords_expire_at: null,
    ...overrides,
  };
}

function envelope(areas: unknown[]) {
  return { areas };
}

/** A fake request function that records calls and answers with `reply`. */
function fakeRequest(reply: unknown): jest.Mock & ReminderRequest {
  return jest.fn(async () => reply) as unknown as jest.Mock & ReminderRequest;
}

describe('buildCandidateRequest', () => {
  it('builds exactly {areas, place_categories}, de-duplicated', () => {
    expect(buildCandidateRequest([AREA_A, AREA_A, AREA_B], ['grocery_store', 'grocery_store'])).toEqual({
      ok: true,
      body: { areas: [AREA_A, AREA_B], place_categories: ['grocery_store'] },
    });
  });

  it('rejects an empty area list, more than nine areas, and invalid area keys', () => {
    expect(buildCandidateRequest([], ['grocery_store']).ok).toBe(false);
    const tenDistinct = Array.from({ length: 10 }, (_, i) => `s000${i.toString(36)}`.slice(0, 5));
    expect(new Set(tenDistinct).size).toBe(10);
    expect(buildCandidateRequest(tenDistinct, ['grocery_store']).ok).toBe(false);
    expect(buildCandidateRequest(['THRN8'], ['grocery_store']).ok).toBe(false);
    expect(buildCandidateRequest(['thr'], ['grocery_store']).ok).toBe(false);
  });

  it('rejects an empty category list, more than five categories, and unknown categories', () => {
    expect(buildCandidateRequest([AREA_A], []).ok).toBe(false);
    expect(buildCandidateRequest([AREA_A], ['groceries']).ok).toBe(false);
    expect(
      buildCandidateRequest([AREA_A], ['grocery_store', 'pharmacy', 'bank', 'cafe', 'pet_store', 'restaurant']).ok,
    ).toBe(false);
  });
});

describe('fetchPlaceCandidates: request', () => {
  it('POSTs to the candidates path with only areas and place_categories', async () => {
    const areas = geohashAreasAround(USER.lat, USER.lng);
    const send = fakeRequest(envelope([]));
    await fetchPlaceCandidates(send, { areas, categories: ['grocery_store'] });

    expect(send).toHaveBeenCalledTimes(1);
    const [path, options] = send.mock.calls[0] as unknown as [string, { method: string; body: unknown }];
    expect(path).toBe(CANDIDATES_PATH);
    expect(path).toBe('/api/v1/places/candidates');
    expect(options.method).toBe('POST');
    expect(options.body).toEqual({ areas, place_categories: ['grocery_store'] });
  });

  it('never includes the raw latitude or longitude in the request', async () => {
    const send = fakeRequest(envelope([]));
    await fetchPlaceCandidates(send, {
      areas: geohashAreasAround(USER.lat, USER.lng),
      categories: ['grocery_store'],
    });
    const [, options] = send.mock.calls[0] as unknown as [string, { body: Record<string, unknown> }];
    expect(Object.keys(options.body).sort()).toEqual(['areas', 'place_categories']);
    const wire = JSON.stringify(options);
    expect(wire).not.toContain(String(USER.lat));
    expect(wire).not.toContain(String(USER.lng));
    expect(wire).not.toContain('"lat"');
    expect(wire).not.toContain('"lng"');
  });

  it('sends nothing and returns invalid_request when validation fails', async () => {
    const send = fakeRequest(envelope([]));
    const result = await fetchPlaceCandidates(send, { areas: [AREA_A], categories: ['groceries'] });
    expect(result).toEqual({ ok: false, failure: 'invalid_request' });
    expect(send).not.toHaveBeenCalled();
  });

  it('reuses the authenticated request core: bearer token and device id reach the server', async () => {
    const originalFetch = globalThis.fetch;
    const originalBase = process.env.EXPO_PUBLIC_API_BASE_URL;
    process.env.EXPO_PUBLIC_API_BASE_URL = 'http://192.168.1.20:4000';
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => envelope([{ area: AREA_A, status: 'fresh', places: [] }]),
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      // Same shape as AuthProvider.authRequest: it adds `auth` and forwards to the shared request core.
      const authRequest: ReminderRequest = (path, options) =>
        request(path, { ...options, auth: { token: TOKEN, deviceId: 'device-1' } });
      const result = await fetchPlaceCandidates(authRequest, { areas: [AREA_A], categories: ['grocery_store'] });

      expect(result.ok).toBe(true);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string>; body: string }];
      expect(url).toBe('http://192.168.1.20:4000/api/v1/places/candidates');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(init.headers['X-Device-Id']).toBe('device-1');
      expect(JSON.parse(init.body)).toEqual({ areas: [AREA_A], place_categories: ['grocery_store'] });
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBase === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
      else process.env.EXPO_PUBLIC_API_BASE_URL = originalBase;
    }
  });
});

describe('fetchPlaceCandidates: failures', () => {
  const cases: [string, unknown, string][] = [
    ['401 unauthorized', new ApiError('unauthorized', 'x', { status: 401 }), 'unauthorized'],
    ['network failure', new ApiError('network', 'x'), 'offline'],
    ['422 validation', new ApiError('http', 'x', { status: 422, code: 'validation_failed' }), 'validation'],
    ['429 rate limited', new ApiError('rate_limited', 'x', { status: 429 }), 'rate_limited'],
    ['503 unavailable', new ApiError('http', 'x', { status: 503 }), 'unavailable'],
    ['500 server error', new ApiError('http', 'x', { status: 500 }), 'failed'],
    ['malformed JSON', new ApiError('invalid_response', 'x'), 'invalid_response'],
    ['non-API error', new TypeError('boom'), 'failed'],
  ];

  it.each(cases)('maps %s to a failure code', async (_label, error, failure) => {
    const send = jest.fn(async () => {
      throw error;
    }) as unknown as jest.Mock & ReminderRequest;
    await expect(fetchPlaceCandidates(send, { areas: [AREA_A], categories: ['grocery_store'] })).resolves.toEqual({
      ok: false,
      failure,
    });
  });
});

describe('parseCandidateResponse', () => {
  it('parses a valid response and keeps the fixture provider visible', () => {
    const body = envelope([{ area: AREA_A, status: 'fresh', places: [place('p1'), place('p2')] }]);
    const result = parseCandidateResponse(body, [AREA_A]);
    expect(result).toMatchObject({ ok: true, complete: true });
    if (!result.ok) throw new Error('expected ok');
    expect(result.places.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(result.places[0]).toEqual({
      id: 'p1',
      provider: 'fixture',
      providerPlaceId: 'ad-p1',
      lat: 24.4755,
      lng: 54.358,
      name: 'PingIT Demo Grocery Downtown 01',
      categories: ['grocery_store'],
      coordsExpireAt: null,
    });
    expect(isDemoPlace(result.places[0])).toBe(true);
  });

  it('treats an empty result as valid and complete', () => {
    const result = parseCandidateResponse(envelope([{ area: AREA_A, status: 'fresh', places: [] }]), [AREA_A]);
    expect(result).toEqual({ ok: true, places: [], areas: [{ area: AREA_A, status: 'fresh', placeIds: [] }], complete: true });
  });

  it('accepts a null name and a valid coords_expire_at (Google-shaped data)', () => {
    const body = envelope([
      {
        area: AREA_A,
        status: 'fresh',
        places: [place('g1', { provider: 'google', name: null, coords_expire_at: '2027-01-05T10:00:00Z' })],
      },
    ]);
    const result = parseCandidateResponse(body, [AREA_A]);
    if (!result.ok) throw new Error('expected ok');
    expect(result.places[0]).toMatchObject({ provider: 'google', name: null, coordsExpireAt: '2027-01-05T10:00:00Z' });
    expect(isDemoPlace(result.places[0])).toBe(false);
  });

  it('is not complete when any area is pending', () => {
    const result = parseCandidateResponse(
      envelope([
        { area: AREA_A, status: 'fresh', places: [] },
        { area: AREA_B, status: 'pending', places: [] },
      ]),
      [AREA_A, AREA_B],
    );
    expect(result).toMatchObject({ ok: true, complete: false });
  });

  it('is not complete when the 20-place cap is reached, and an empty later area is not read as none', () => {
    const twenty = Array.from({ length: MAX_CANDIDATE_RESULTS }, (_, i) => place(`p${String(i).padStart(2, '0')}`));
    const result = parseCandidateResponse(
      envelope([
        { area: AREA_A, status: 'fresh', places: twenty },
        { area: AREA_B, status: 'fresh', places: [] },
      ]),
      [AREA_A, AREA_B],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.places).toHaveLength(20);
    expect(result.complete).toBe(false);
    expect(result.areas[1]).toEqual({ area: AREA_B, status: 'fresh', placeIds: [] });
  });

  it('deduplicates places returned for several areas by stable id, keeping the first occurrence', () => {
    const result = parseCandidateResponse(
      envelope([
        { area: AREA_A, status: 'fresh', places: [place('shared'), place('only-a')] },
        { area: AREA_B, status: 'fresh', places: [place('shared'), place('only-b')] },
      ]),
      [AREA_A, AREA_B],
    );
    if (!result.ok) throw new Error('expected ok');
    expect(result.places.map((p) => p.id)).toEqual(['shared', 'only-a', 'only-b']);
    // Both areas still report the shared place, since the area results are what the server said.
    expect(result.areas.map((a) => a.placeIds)).toEqual([
      ['shared', 'only-a'],
      ['shared', 'only-b'],
    ]);
  });

  it.each<[string, unknown]>([
    ['a non-object body', 'nope'],
    ['a missing areas array', {}],
    ['a different number of areas than requested', envelope([])],
    ['an area that was not requested', envelope([{ area: 'zzzzz', status: 'fresh', places: [] }])],
    ['a duplicate area', envelope([{ area: AREA_A, status: 'fresh', places: [] }, { area: AREA_A, status: 'fresh', places: [] }])],
    ['an unknown status', envelope([{ area: AREA_A, status: 'maybe', places: [] }])],
    ['places that are not an array', envelope([{ area: AREA_A, status: 'fresh', places: {} }])],
    ['a place without an id', envelope([{ area: AREA_A, status: 'fresh', places: [place('')] }])],
    ['a place with a string latitude', envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { lat: '24.4' })] }])],
    ['a latitude out of range', envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { lat: 91 })] }])],
    ['a longitude out of range', envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { lng: 200 })] }])],
    ['categories that are not strings', envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { categories: [1] })] }])],
    ['an invalid coords_expire_at', envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { coords_expire_at: 'tomorrow' })] }])],
    ['more than 20 places in total', envelope([{ area: AREA_A, status: 'fresh', places: Array.from({ length: 21 }, (_, i) => place(`q${i}`)) }])],
  ])('rejects %s as an invalid response', (_label, body) => {
    expect(parseCandidateResponse(body, [AREA_A])).toEqual({ ok: false, failure: 'invalid_response' });
  });

  it('does not echo the response body in the failure', () => {
    const result = parseCandidateResponse(envelope([{ area: AREA_A, status: 'fresh', places: [place('x', { lat: 'secret-value' })] }]), [AREA_A]);
    expect(JSON.stringify(result)).not.toContain('secret-value');
  });
});
