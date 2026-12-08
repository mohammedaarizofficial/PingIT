/**
 * Pure geohash utility for place-area keys (ARCHITECTURE.md section 6, geohash precision 5, about 4.9 km
 * cells). No native imports and no location permission: callers pass coordinates in, so this is testable
 * with fixed values.
 *
 * Privacy: the phone calls `geohashAreasAround` with its own position and sends only the returned cell keys.
 * Coordinates are never sent to the backend, and error messages never include the value that was rejected.
 */

export const AREA_PRECISION = 5;
/** Backend limit on areas per candidate request (API_SPEC section 7). */
export const MAX_AREAS_PER_REQUEST = 9;

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const AREA_KEY = /^[0-9bcdefghjkmnpqrstuvwxyz]{5}$/;

export type GeohashBounds = { minLat: number; maxLat: number; minLng: number; maxLng: number };

function assertCoordinate(lat: number, lng: number): void {
  // The message is deliberately generic: it must not echo the coordinate.
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new RangeError('Coordinates are out of range.');
  }
}

/** True for a geohash5 area key: exactly five lowercase base-32 characters. */
export function isAreaKey(value: unknown): value is string {
  return typeof value === 'string' && AREA_KEY.test(value);
}

/**
 * Encodes a latitude and longitude as a geohash. Longitude bits come first, then latitude, as in the
 * public-domain algorithm. A point exactly on a cell edge belongs to the cell on its north/east side,
 * which matches the backend's `PingitServer.Places.Geohash.encode/3`.
 */
export function encodeGeohash(lat: number, lng: number, precision: number = AREA_PRECISION): string {
  assertCoordinate(lat, lng);
  let minLat = -90;
  let maxLat = 90;
  let minLng = -180;
  let maxLng = 180;
  let bits = 0;
  let bitCount = 0;
  let isLongitudeBit = true;
  let out = '';

  while (out.length < precision) {
    if (isLongitudeBit) {
      const mid = (minLng + maxLng) / 2;
      if (lng >= mid) {
        bits = bits * 2 + 1;
        minLng = mid;
      } else {
        bits *= 2;
        maxLng = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (lat >= mid) {
        bits = bits * 2 + 1;
        minLat = mid;
      } else {
        bits *= 2;
        maxLat = mid;
      }
    }
    isLongitudeBit = !isLongitudeBit;
    bitCount += 1;
    if (bitCount === 5) {
      out += BASE32[bits];
      bits = 0;
      bitCount = 0;
    }
  }
  return out;
}

/** The latitude/longitude rectangle a geohash covers. Throws on a character outside the alphabet. */
export function decodeGeohashBounds(hash: string): GeohashBounds {
  let minLat = -90;
  let maxLat = 90;
  let minLng = -180;
  let maxLng = 180;
  let isLongitudeBit = true;

  for (const character of hash) {
    const value = BASE32.indexOf(character);
    if (value < 0) throw new RangeError('Invalid geohash character.');
    for (let shift = 4; shift >= 0; shift -= 1) {
      const bit = (value >> shift) & 1;
      if (isLongitudeBit) {
        const mid = (minLng + maxLng) / 2;
        if (bit) minLng = mid;
        else maxLng = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (bit) minLat = mid;
        else maxLat = mid;
      }
      isLongitudeBit = !isLongitudeBit;
    }
  }
  return { minLat, maxLat, minLng, maxLng };
}

/** Wraps a longitude into [-180, 180). The dateline is continuous, so 180 and -180 are the same meridian. */
function wrapLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * The cell containing the point, followed by its neighbours, for a 3 x 3 block of cells (at most nine
 * unique geohash5 keys). The point's own cell is always first.
 *
 * Boundaries:
 * - Rows beyond a pole do not exist, so a point near 90° or -90° returns fewer than nine cells.
 * - Columns wrap across the antimeridian, so a point near ±180° includes cells from the other side.
 * - Each neighbour is found from the centre of a neighbouring cell, so no value falls exactly on an edge.
 *
 * The result is unique: cells in a 3 x 3 block are distinct, and the set removes any remaining repeat.
 */
export function geohashAreasAround(lat: number, lng: number): string[] {
  assertCoordinate(lat, lng);
  const centre = encodeGeohash(lat, lng);
  const bounds = decodeGeohashBounds(centre);
  const cellLat = bounds.maxLat - bounds.minLat;
  const cellLng = bounds.maxLng - bounds.minLng;
  const centreLat = (bounds.minLat + bounds.maxLat) / 2;
  const centreLng = (bounds.minLng + bounds.maxLng) / 2;

  const offsets: [number, number][] = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  const areas = new Set<string>();
  for (const [rowStep, colStep] of offsets) {
    const rowLat = centreLat + rowStep * cellLat;
    if (rowLat > 90 || rowLat < -90) continue;
    const colLng = wrapLongitude(centreLng + colStep * cellLng);
    areas.add(encodeGeohash(rowLat, colLng));
  }
  return [...areas];
}
