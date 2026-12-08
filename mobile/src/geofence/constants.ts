/**
 * Identifier of the production geofence task (M15B3). Separate from the feasibility spike's task, so the spike
 * stays intact and the two never replace each other's region sets.
 */
export const PRODUCTION_GEOFENCE_TASK = 'pingit-location-reminders';

/**
 * Smallest radius passed to the OS. Forum reports describe about 100 m as the practical floor for iOS region
 * monitoring, and Apple does not document a minimum. Requested radii below this are raised to it, and nothing is
 * lowered. See the M15B3 report. The planner keeps the requested radius.
 */
export const MIN_NATIVE_RADIUS_M = 100;
