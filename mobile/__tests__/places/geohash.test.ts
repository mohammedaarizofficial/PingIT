import {
  AREA_PRECISION,
  decodeGeohashBounds,
  encodeGeohash,
  geohashAreasAround,
  isAreaKey,
  MAX_AREAS_PER_REQUEST,
} from '../../src/places/geohash';

// Abu Dhabi, the development fixture area. Coordinates are fixed test values, never device data.
const ABU_DHABI = { lat: 24.4539, lng: 54.3773 };
const CELL_LNG_WIDTH = 360 / 2 ** 13; // precision 5: 13 longitude bits
const CELL_LAT_HEIGHT = 180 / 2 ** 12; // precision 5: 12 latitude bits

describe('encodeGeohash', () => {
  it('matches known reference vectors (the public-domain algorithm)', () => {
    expect(encodeGeohash(0, 0)).toBe('s0000');
    expect(encodeGeohash(-90, -180)).toBe('00000');
    expect(encodeGeohash(90, 180)).toBe('zzzzz');
    // Wikipedia reference point, precision 11; its precision-5 prefix must match.
    expect(encodeGeohash(57.64911, 10.40744, 11).slice(0, 5)).toBe('u4pru');
    expect(encodeGeohash(57.64911, 10.40744)).toBe('u4pru');
  });

  it('returns exactly AREA_PRECISION lowercase base-32 characters', () => {
    const key = encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng);
    expect(key).toHaveLength(AREA_PRECISION);
    expect(isAreaKey(key)).toBe(true);
    expect(key).toBe(key.toLowerCase());
  });

  it('rejects out-of-range or non-finite coordinates without echoing the value', () => {
    for (const [lat, lng] of [
      [91, 0],
      [-91, 0],
      [0, 181],
      [0, -181],
      [Number.NaN, 0],
      [0, Number.POSITIVE_INFINITY],
    ]) {
      expect(() => encodeGeohash(lat, lng)).toThrow(RangeError);
    }
    try {
      encodeGeohash(123.456789, 0);
    } catch (error) {
      expect((error as Error).message).not.toContain('123.456789');
    }
  });
});

describe('isAreaKey', () => {
  it('accepts only five lowercase geohash characters', () => {
    expect(isAreaKey('thrn8')).toBe(true);
    expect(isAreaKey('THRN8')).toBe(false);
    expect(isAreaKey('thrn')).toBe(false);
    expect(isAreaKey('thrn88')).toBe(false);
    expect(isAreaKey('thrna')).toBe(false); // 'a' is not in the alphabet
    expect(isAreaKey(42)).toBe(false);
  });
});

describe('decodeGeohashBounds', () => {
  it('returns a rectangle that contains the encoded point', () => {
    const key = encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng);
    const b = decodeGeohashBounds(key);
    expect(ABU_DHABI.lat).toBeGreaterThanOrEqual(b.minLat);
    expect(ABU_DHABI.lat).toBeLessThan(b.maxLat);
    expect(ABU_DHABI.lng).toBeGreaterThanOrEqual(b.minLng);
    expect(ABU_DHABI.lng).toBeLessThan(b.maxLng);
    expect(b.maxLng - b.minLng).toBeCloseTo(CELL_LNG_WIDTH, 10);
    expect(b.maxLat - b.minLat).toBeCloseTo(CELL_LAT_HEIGHT, 10);
  });

  it('throws on a character outside the alphabet', () => {
    expect(() => decodeGeohashBounds('ab!cd')).toThrow(RangeError);
  });
});

describe('geohashAreasAround', () => {
  it('returns nine unique, valid, lowercase keys for an ordinary point, with its own cell first', () => {
    const areas = geohashAreasAround(ABU_DHABI.lat, ABU_DHABI.lng);
    expect(areas).toHaveLength(9);
    expect(new Set(areas).size).toBe(9);
    expect(areas.every(isAreaKey)).toBe(true);
    expect(areas[0]).toBe(encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng));
    expect(areas.length).toBeLessThanOrEqual(MAX_AREAS_PER_REQUEST);
  });

  it('includes the cells directly north, south, east and west of the point', () => {
    const areas = geohashAreasAround(ABU_DHABI.lat, ABU_DHABI.lng);
    const north = encodeGeohash(ABU_DHABI.lat + CELL_LAT_HEIGHT, ABU_DHABI.lng);
    const south = encodeGeohash(ABU_DHABI.lat - CELL_LAT_HEIGHT, ABU_DHABI.lng);
    const east = encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng + CELL_LNG_WIDTH);
    const west = encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng - CELL_LNG_WIDTH);
    for (const key of [north, south, east, west]) expect(areas).toContain(key);
  });

  it('includes the diagonal neighbours', () => {
    const areas = geohashAreasAround(ABU_DHABI.lat, ABU_DHABI.lng);
    const ne = encodeGeohash(ABU_DHABI.lat + CELL_LAT_HEIGHT, ABU_DHABI.lng + CELL_LNG_WIDTH);
    const sw = encodeGeohash(ABU_DHABI.lat - CELL_LAT_HEIGHT, ABU_DHABI.lng - CELL_LNG_WIDTH);
    expect(areas).toContain(ne);
    expect(areas).toContain(sw);
  });

  it('keeps a point near the edge of its cell covered by the neighbouring cells', () => {
    // Just inside the north-east corner of the cell that contains the point.
    const b = decodeGeohashBounds(encodeGeohash(ABU_DHABI.lat, ABU_DHABI.lng));
    const nearCorner = { lat: b.maxLat - 1e-9, lng: b.maxLng - 1e-9 };
    const areas = geohashAreasAround(nearCorner.lat, nearCorner.lng);
    expect(areas).toContain(encodeGeohash(nearCorner.lat, nearCorner.lng));
    expect(new Set(areas).size).toBe(areas.length);
  });

  describe('boundaries', () => {
    it('returns six cells at the north pole (no row above 90°) and none beyond 90°', () => {
      const areas = geohashAreasAround(89.999, 10);
      expect(areas.length).toBe(6);
      expect(new Set(areas).size).toBe(areas.length);
      for (const key of areas) expect(decodeGeohashBounds(key).maxLat).toBeLessThanOrEqual(90);
    });

    it('returns six cells at the south pole', () => {
      const areas = geohashAreasAround(-89.999, -20);
      expect(areas.length).toBe(6);
      expect(new Set(areas).size).toBe(areas.length);
      for (const key of areas) expect(decodeGeohashBounds(key).minLat).toBeGreaterThanOrEqual(-90);
    });

    it('wraps across the antimeridian: a point at +179.97 sees cells on the -180 side', () => {
      const areas = geohashAreasAround(10, 179.97);
      expect(areas).toHaveLength(9);
      expect(new Set(areas).size).toBe(9);
      // The cell just east of the point lies on the far side of the dateline (longitude near -180).
      expect(areas).toContain(encodeGeohash(10, -179.97));
    });

    it('wraps across the antimeridian from the western side as well', () => {
      const areas = geohashAreasAround(10, -179.97);
      expect(areas).toContain(encodeGeohash(10, 179.97));
    });

    it('handles the exact limits without throwing', () => {
      expect(geohashAreasAround(90, 180).length).toBe(6);
      expect(geohashAreasAround(-90, -180).length).toBe(6);
    });
  });

  it('never returns more than nine areas, and returns the same list for the same input', () => {
    for (const [lat, lng] of [
      [0, 0],
      [45.5, -122.6],
      [-33.9, 151.2],
      [24.4539, 54.3773],
    ]) {
      const first = geohashAreasAround(lat, lng);
      expect(first.length).toBeLessThanOrEqual(MAX_AREAS_PER_REQUEST);
      expect(geohashAreasAround(lat, lng)).toEqual(first);
    }
  });
});
