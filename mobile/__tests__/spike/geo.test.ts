import {
  buildTestRegions,
  distanceMetres,
  REGION_COUNT,
  REGION_OFFSET_M,
  REGION_RADIUS_M,
} from '../../spikes/geofence/geo';

// Test coordinates are generated here and only used in memory. They are never committed as data.
const ORIGIN = { latitude: 51.5, longitude: -0.12 };

describe('distanceMetres', () => {
  it('is zero for the same point', () => {
    expect(distanceMetres(ORIGIN, ORIGIN)).toBe(0);
  });

  it('is about 111 km for one degree of latitude', () => {
    const d = distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 });
    expect(d).toBeGreaterThan(111_000);
    expect(d).toBeLessThan(111_400);
  });
});

describe('buildTestRegions', () => {
  const regions = buildTestRegions(ORIGIN);

  it('creates five regions (G1 minimum) with the spike radius and unique identifiers', () => {
    expect(REGION_COUNT).toBe(5);
    expect(regions).toHaveLength(5);
    expect(new Set(regions.map((r) => r.identifier)).size).toBe(5);
    for (const region of regions) expect(region.radius).toBe(REGION_RADIUS_M);
  });

  it('places every region about REGION_OFFSET_M away, so the tester starts outside all of them', () => {
    for (const region of regions) {
      const d = distanceMetres(ORIGIN, region);
      expect(d).toBeGreaterThan(REGION_OFFSET_M * 0.95);
      expect(d).toBeLessThan(REGION_OFFSET_M * 1.05);
      expect(d).toBeGreaterThan(REGION_RADIUS_M);
    }
  });

  it('keeps the regions apart, so two regions never overlap', () => {
    for (let i = 0; i < regions.length; i += 1) {
      for (let j = i + 1; j < regions.length; j += 1) {
        expect(distanceMetres(regions[i], regions[j])).toBeGreaterThan(2 * REGION_RADIUS_M);
        // Adjacent centres on the ring are ~470 m apart; no pair may be closer than 300 m.
      }
    }
  });
});
