import { parseInstant } from '../sync/mapping';
import { ApiError } from '../services/http';
import type { ReminderRequest } from '../services/reminders';

import { isPlaceCategory, MAX_PLACE_CATEGORIES_PER_REQUEST, type PlaceCategory } from './categories';
import { isAreaKey, MAX_AREAS_PER_REQUEST } from './geohash';

/**
 * `POST /api/v1/places/candidates` (API_SPEC section 7). Authentication (bearer token and X-Device-Id) comes from
 * the `request` function the caller passes in, which is `AuthProvider.authRequest`. This module never builds a
 * second client and never reads or stores credentials.
 *
 * Privacy: the request body is exactly `{areas, place_categories}`. Areas are geohash5 cell keys computed on the
 * device. The user's latitude and longitude never leave the phone.
 *
 * Response rules:
 * - The response cap of 20 places applies across ALL areas, not per area. Once it is reached, later areas come
 *   back empty, which does not prove that no places exist there. `complete` is false in that case.
 * - A place returned for several areas is kept once, keyed by its stable `id`.
 */

export const CANDIDATES_PATH = '/api/v1/places/candidates';
export const MAX_CANDIDATE_RESULTS = 20;
/** Provider name the backend uses for synthetic development data. Never a verified business. */
export const DEMO_PROVIDER = 'fixture';

export type CandidatePlace = {
  id: string;
  provider: string;
  providerPlaceId: string;
  lat: number;
  lng: number;
  name: string | null;
  categories: string[];
  /** UTC instant, or null (the fixture provider never expires coordinates). */
  coordsExpireAt: string | null;
};

export type AreaStatus = 'fresh' | 'pending';

export type AreaCandidates = {
  area: string;
  status: AreaStatus;
  /** Ids of the places returned for this area, in response order. */
  placeIds: string[];
};

export type CandidateFailure =
  | 'invalid_request'
  | 'unauthorized'
  | 'offline'
  | 'validation'
  | 'rate_limited'
  | 'unavailable'
  | 'invalid_response'
  | 'failed';

export type CandidateResult =
  | {
      ok: true;
      /** Unique places across all areas, first occurrence kept. */
      places: CandidatePlace[];
      areas: AreaCandidates[];
      /**
       * True only when every area is `fresh` and the response is under the 20-place cap. When false, an empty area
       * may still have places, so the result must not be read as "none here".
       */
      complete: boolean;
    }
  | { ok: false; failure: CandidateFailure };

/** True for a place from the development fixture provider. Show it as demo data, never as a real business. */
export function isDemoPlace(place: Pick<CandidatePlace, 'provider'>): boolean {
  return place.provider === DEMO_PROVIDER;
}

export type CandidateRequestBody = { areas: string[]; place_categories: PlaceCategory[] };

/**
 * Checks and normalises the request before anything is sent. Duplicates are removed. Empty lists, too many
 * entries, an invalid area key or a category outside the allowlist are rejected here.
 */
export function buildCandidateRequest(
  areas: readonly string[],
  categories: readonly string[],
): { ok: true; body: CandidateRequestBody } | { ok: false } {
  const uniqueAreas = [...new Set(areas)];
  const uniqueCategories = [...new Set(categories)];
  if (uniqueAreas.length === 0 || uniqueAreas.length > MAX_AREAS_PER_REQUEST) return { ok: false };
  if (!uniqueAreas.every(isAreaKey)) return { ok: false };
  if (uniqueCategories.length === 0 || uniqueCategories.length > MAX_PLACE_CATEGORIES_PER_REQUEST) return { ok: false };
  if (!uniqueCategories.every(isPlaceCategory)) return { ok: false };
  return { ok: true, body: { areas: uniqueAreas, place_categories: uniqueCategories as PlaceCategory[] } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -limit && value <= limit;
}

function parsePlace(raw: unknown): CandidatePlace | null {
  if (!isRecord(raw)) return null;
  const { id, provider, provider_place_id, lat, lng, name, categories, coords_expire_at } = raw;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof provider !== 'string' || provider.length === 0) return null;
  if (typeof provider_place_id !== 'string' || provider_place_id.length === 0) return null;
  if (!isCoordinate(lat, 90) || !isCoordinate(lng, 180)) return null;
  if (name !== null && typeof name !== 'string') return null;
  if (!Array.isArray(categories) || !categories.every((c) => typeof c === 'string')) return null;
  if (coords_expire_at !== null && parseInstant(coords_expire_at) === null) return null;
  return {
    id,
    provider,
    providerPlaceId: provider_place_id,
    lat,
    lng,
    name: typeof name === 'string' ? name : null,
    categories: [...(categories as string[])],
    coordsExpireAt: typeof coords_expire_at === 'string' ? coords_expire_at : null,
  };
}

/**
 * Parses the candidate response for the areas that were requested. Anything that does not match the contract
 * (missing or extra areas, a bad status, a malformed place, or more than 20 places in total) is
 * `invalid_response`. Nothing from the body is logged or put in an error.
 */
export function parseCandidateResponse(body: unknown, requestedAreas: readonly string[]): CandidateResult {
  const invalid: CandidateResult = { ok: false, failure: 'invalid_response' };
  if (!isRecord(body) || !Array.isArray(body.areas)) return invalid;
  if (body.areas.length !== requestedAreas.length) return invalid;

  const requested = new Set(requestedAreas);
  const answered = new Set<string>();
  const areas: AreaCandidates[] = [];
  const byId = new Map<string, CandidatePlace>();
  let total = 0;
  let allFresh = true;

  for (const entry of body.areas) {
    if (!isRecord(entry)) return invalid;
    const { area, status, places } = entry;
    if (typeof area !== 'string' || !requested.has(area) || answered.has(area)) return invalid;
    if (status !== 'fresh' && status !== 'pending') return invalid;
    if (!Array.isArray(places)) return invalid;
    answered.add(area);
    if (status !== 'fresh') allFresh = false;

    const placeIds: string[] = [];
    for (const raw of places) {
      const place = parsePlace(raw);
      if (!place) return invalid;
      total += 1;
      placeIds.push(place.id);
      if (!byId.has(place.id)) byId.set(place.id, place);
    }
    areas.push({ area, status, placeIds });
  }

  if (total > MAX_CANDIDATE_RESULTS) return invalid;

  return {
    ok: true,
    places: [...byId.values()],
    areas,
    complete: allFresh && total < MAX_CANDIDATE_RESULTS,
  };
}

function failureOf(error: unknown): CandidateFailure {
  if (!(error instanceof ApiError)) return 'failed';
  switch (error.kind) {
    case 'unauthorized':
      return 'unauthorized';
    case 'network':
      return 'offline';
    case 'rate_limited':
      return 'rate_limited';
    case 'invalid_response':
      return 'invalid_response';
    case 'http':
      if (error.status === 422) return 'validation';
      if (error.status === 503) return 'unavailable';
      return 'failed';
    default:
      return 'failed';
  }
}

/**
 * Requests candidate places for the device's geohash5 areas and the reminder categories. Validation runs before
 * any request is made. Errors are returned as codes only.
 */
export async function fetchPlaceCandidates(
  request: ReminderRequest,
  input: { areas: readonly string[]; categories: readonly string[] },
): Promise<CandidateResult> {
  const built = buildCandidateRequest(input.areas, input.categories);
  if (!built.ok) return { ok: false, failure: 'invalid_request' };

  let body: unknown;
  try {
    body = await request<unknown>(CANDIDATES_PATH, { method: 'POST', body: built.body });
  } catch (error) {
    return { ok: false, failure: failureOf(error) };
  }
  return parseCandidateResponse(body, built.body.areas);
}
