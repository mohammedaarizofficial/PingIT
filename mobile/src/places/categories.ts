/**
 * Place categories a location reminder may use. Mirrors the backend allowlist (`PingitServer.Reminders.Reminder`
 * `place_categories`), which the candidate endpoint validates. Keep the two in step when the list changes.
 */
export const PLACE_CATEGORIES = [
  'grocery_store',
  'pharmacy',
  'hardware_store',
  'bank',
  'post_office',
  'fuel_station',
  'restaurant',
  'cafe',
  'electronics_store',
  'pet_store',
] as const;

export type PlaceCategory = (typeof PLACE_CATEGORIES)[number];

/** Backend limit on categories per candidate request (API_SPEC section 7). */
export const MAX_PLACE_CATEGORIES_PER_REQUEST = 5;

export function isPlaceCategory(value: unknown): value is PlaceCategory {
  return typeof value === 'string' && (PLACE_CATEGORIES as readonly string[]).includes(value);
}
