/**
 * Pure geometry for the geofencing feasibility spike (throwaway). No native imports, so it can be
 * unit tested. Coordinates produced here are for the device only: they are never logged, shown or
 * committed. The UI shows identifiers and distances in metres.
 */

export const REGION_RADIUS_M = 150;
/** Test regions sit this far from the tester, so they must walk into them (not start inside). */
export const REGION_OFFSET_M = 400;

export type Point = { latitude: number; longitude: number };
export type TestRegion = Point & { identifier: string; radius: number };

const EARTH_RADIUS_M = 6371000;

/** Great-circle distance in metres (haversine). */
export function distanceMetres(a: Point, b: Point): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Number of simultaneous test regions. G1 requires at least 5 (roadmap: 5–20 regions). */
export const REGION_COUNT = 5;

/**
 * Five test regions on a ring REGION_OFFSET_M from `origin`, at 72° steps. Adjacent centres are about
 * 470 m apart, so the regions do not overlap (each needs 300 m), and the tester's own position is
 * outside all of them.
 */
export function buildTestRegions(origin: Point): TestRegion[] {
  const latPerMetre = 1 / 111_320;
  const lonPerMetre = 1 / (111_320 * Math.cos((origin.latitude * Math.PI) / 180));
  return Array.from({ length: REGION_COUNT }, (_, index) => {
    const bearing = (2 * Math.PI * index) / REGION_COUNT;
    return {
      identifier: `spike-${index + 1}`,
      latitude: origin.latitude + REGION_OFFSET_M * Math.cos(bearing) * latPerMetre,
      longitude: origin.longitude + REGION_OFFSET_M * Math.sin(bearing) * lonPerMetre,
      radius: REGION_RADIUS_M,
    };
  });
}
