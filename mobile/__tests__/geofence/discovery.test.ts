import { ApiError } from '../../src/services/http';
import {
  chunkCategories,
  discoverPlaces,
  DISCOVERY_INTERVAL_MS,
  DISCOVERY_RETRY_MS,
  resetDiscoveryThrottle,
} from '../../src/geofence/discovery';
import { PLACE_CATEGORIES } from '../../src/places/categories';
import type { Reminder } from '../../src/types/reminders';

// Fixed synthetic coordinates, used only to test that they never reach the request.
const USER = { latitude: 24.4539, longitude: 54.3773 };
const NOW = Date.parse('2026-12-08T10:00:00Z');

function location(id: string, categories: string[] = ['grocery_store'], overrides: Partial<Reminder> = {}): Reminder {
  return {
    id,
    title: id,
    description: '',
    dueAt: null,
    completed: false,
    source: 'user',
    triggerType: 'location',
    placeCategories: categories,
    radiusM: 200,
    status: 'active',
    snoozeUntil: null,
    completedAt: null,
    lockVersion: 1,
    ...overrides,
  };
}

function placeJson(id: string) {
  return {
    id,
    provider: 'fixture',
    provider_place_id: `ad-${id}`,
    lat: 24.4755,
    lng: 54.358,
    name: 'PingIT Demo Place',
    categories: ['grocery_store'],
    coords_expire_at: null,
  };
}

/** A fake API that answers each requested area. `complete` and `failWith` shape the response. */
function fakeApi(options: { complete?: boolean; failWith?: ApiError; places?: string[] } = {}) {
  const bodies: Array<{ areas: string[]; place_categories: string[] }> = [];
  const request = jest.fn(async (_path: string, init?: { body?: unknown }) => {
    const body = init?.body as { areas: string[]; place_categories: string[] };
    bodies.push(body);
    if (options.failWith) throw options.failWith;
    return {
      areas: body.areas.map((area, index) => ({
        area,
        status: options.complete === false && index === 0 ? 'pending' : 'fresh',
        places: index === 0 ? (options.places ?? ['p1']).map(placeJson) : [],
      })),
    };
  });
  return { request: request as never, bodies, calls: request };
}

describe('discoverPlaces', () => {
  beforeEach(() => {
    resetDiscoveryThrottle();
  });

  it('makes no request and reads no position when there is no active location reminder', async () => {
    const api = fakeApi();
    const locate = jest.fn(async () => USER);
    const result = await discoverPlaces({
      reminders: [location('t', [], { triggerType: 'time', dueAt: '2026-12-09T09:00' })],
      nowMs: NOW,
      request: api.request,
      locate,
    });
    expect(result).toEqual({ status: 'skipped', places: [] });
    expect(api.calls).not.toHaveBeenCalled();
    expect(locate).not.toHaveBeenCalled();
  });

  it('sends only geohash areas and categories: no latitude or longitude reaches the backend', async () => {
    const api = fakeApi();
    await discoverPlaces({ reminders: [location('r1')], nowMs: NOW, request: api.request, locate: async () => USER });

    expect(api.calls).toHaveBeenCalledTimes(1);
    const [path, init] = api.calls.mock.calls[0] as unknown as [string, { method: string; body: unknown }];
    expect(path).toBe('/api/v1/places/candidates');
    expect(init.method).toBe('POST');
    expect(Object.keys(init.body as object).sort()).toEqual(['areas', 'place_categories']);
    const wire = JSON.stringify(init);
    expect(wire).not.toContain(String(USER.latitude));
    expect(wire).not.toContain(String(USER.longitude));
    expect(api.bodies[0].areas.every((a) => /^[0-9bcdefghjkmnpqrstuvwxyz]{5}$/.test(a))).toBe(true);
    expect(api.bodies[0].areas.length).toBeLessThanOrEqual(9);
  });

  it('returns complete when every area is fresh, and the places it found', async () => {
    const api = fakeApi({ places: ['p1', 'p2'] });
    const result = await discoverPlaces({ reminders: [location('r1')], nowMs: NOW, request: api.request, locate: async () => USER });
    expect(result.status).toBe('complete');
    expect(result.places.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('returns partial when the response is not complete: places are kept, but it is not treated as exhaustive', async () => {
    const api = fakeApi({ complete: false });
    const result = await discoverPlaces({ reminders: [location('r1')], nowMs: NOW, request: api.request, locate: async () => USER });
    expect(result.status).toBe('partial');
    expect(result.places.length).toBeGreaterThan(0);
  });

  it('splits more than five categories into requests of at most five, and merges the results', async () => {
    const all = [...PLACE_CATEGORIES];
    expect(all.length).toBeGreaterThan(5);
    const api = fakeApi();
    await discoverPlaces({
      reminders: [location('r1', all)],
      nowMs: NOW,
      request: api.request,
      locate: async () => USER,
    });
    expect(api.bodies.length).toBe(Math.ceil(all.length / 5));
    for (const body of api.bodies) expect(body.place_categories.length).toBeLessThanOrEqual(5);
    // Every area is the same set, so each request covers the same location.
    expect(new Set(api.bodies.map((b) => b.areas.join(','))).size).toBe(1);
  });

  it('chunkCategories keeps every category exactly once', () => {
    const chunks = chunkCategories([...PLACE_CATEGORIES]);
    expect(chunks.flat().sort()).toEqual([...PLACE_CATEGORIES].sort());
  });

  it('fails without a request when the position cannot be read, and records a failure to retry', async () => {
    const api = fakeApi();
    const first = await discoverPlaces({
      reminders: [location('r1')],
      nowMs: NOW,
      request: api.request,
      locate: async () => null,
    });
    expect(first).toEqual({ status: 'failed', places: [] });
    expect(api.calls).not.toHaveBeenCalled();
  });

  it('reports failure from the API as failed, with no places (regions are not removed by the caller)', async () => {
    const api = fakeApi({ failWith: new ApiError('network', 'offline') });
    const result = await discoverPlaces({ reminders: [location('r1')], nowMs: NOW, request: api.request, locate: async () => USER });
    expect(result).toEqual({ status: 'failed', places: [] });
  });

  it('does not repeat a successful discovery for the same categories within the interval', async () => {
    const api = fakeApi();
    const input = { reminders: [location('r1')], request: api.request, locate: async () => USER };
    await discoverPlaces({ ...input, nowMs: NOW });
    const again = await discoverPlaces({ ...input, nowMs: NOW + DISCOVERY_INTERVAL_MS - 1 });
    expect(again.status).toBe('skipped');
    expect(api.calls).toHaveBeenCalledTimes(1);

    await discoverPlaces({ ...input, nowMs: NOW + DISCOVERY_INTERVAL_MS });
    expect(api.calls).toHaveBeenCalledTimes(2);
  });

  it('runs straight away when the categories change', async () => {
    const api = fakeApi();
    const locate = async () => USER;
    await discoverPlaces({ reminders: [location('r1')], nowMs: NOW, request: api.request, locate });
    await discoverPlaces({
      reminders: [location('r1', ['grocery_store', 'pharmacy'])],
      nowMs: NOW + 1000,
      request: api.request,
      locate,
    });
    expect(api.calls).toHaveBeenCalledTimes(2);
  });

  it('retries a failed discovery after the shorter retry interval', async () => {
    const failing = fakeApi({ failWith: new ApiError('network', 'offline') });
    const input = { reminders: [location('r1')], locate: async () => USER };
    await discoverPlaces({ ...input, nowMs: NOW, request: failing.request });
    const tooSoon = await discoverPlaces({ ...input, nowMs: NOW + DISCOVERY_RETRY_MS - 1, request: failing.request });
    expect(tooSoon.status).toBe('skipped');

    const ok = fakeApi();
    const retried = await discoverPlaces({ ...input, nowMs: NOW + DISCOVERY_RETRY_MS, request: ok.request });
    expect(retried.status).toBe('complete');
  });

  it('ignores a category that is not on the allowlist', async () => {
    const api = fakeApi();
    const result = await discoverPlaces({
      reminders: [location('r1', ['groceries'])],
      nowMs: NOW,
      request: api.request,
      locate: async () => USER,
    });
    expect(result.status).toBe('skipped');
    expect(api.calls).not.toHaveBeenCalled();
  });
});
