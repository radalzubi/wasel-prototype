/**
 * Wasel BMP (Best Match Priority) Driver Scoring Algorithm
 *
 * Formula:
 *   score = (w_prox × proximity) + (w_sub × subscription) + (w_act × activity) + (w_idle × idle_bonus)
 *
 * Weights are tuned so that:
 * - Proximity (40%) ensures fast pickups
 * - Subscription tier (30%) monetises the driver subscription model
 * - Activity score (20%) rewards reliable drivers
 * - Idle bonus (10%) rewards drivers waiting for an offer
 */

import { haversineKm, LatLng } from './geo';

export interface ScoredDriver {
  driverId: string;
  score: number;
  distanceKm: number;
  etaMins: number;
}

interface DriverInput {
  id: string;
  isOnline: boolean;
  isAvailable: boolean;
  location?: LatLng;
  subscriptionTier: 1 | 2 | 3;
  acceptanceRate: number;  // 0–1
  cancellationRate: number; // 0–1
  idleStartedAt?: number;  // timestamp ms
}

const WEIGHTS = {
  proximity: 0.40,
  subscription: 0.30,
  activity: 0.20,
  idle: 0.10,
};

// Tier dispatch priority weights (Tier 3 platinum gets 2.5× boost over Tier 1)
const TIER_WEIGHT: Record<1 | 2 | 3, number> = {
  1: 0.40,
  2: 0.70,
  3: 1.00,
};

export const SEARCH_RADIUS_KM = 5;
const IDLE_FULL_BONUS_MINS = 10; // driver earns max idle bonus after 10 min wait

interface Decision {
  driver: ScoredDriver;
  components: {
    proximity_score: number;
    subscription_score: number;
    activity_score: number;
    idle_score: number;
  };
}

function validPoint(point: LatLng): boolean {
  return Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;
}

function evaluateDriver(
  driver: DriverInput,
  riderLocation: LatLng,
  now = Date.now()
): Decision | null {
  if (!driver.isOnline || !driver.isAvailable || !driver.location) return null;

  // Reject malformed rows before sorting. NaN would otherwise compare equal
  // to every score, making database row order decide the winner.
  if (!validPoint(driver.location) || !validPoint(riderLocation) ||
      !Number.isFinite(TIER_WEIGHT[driver.subscriptionTier]) ||
      !Number.isFinite(driver.acceptanceRate) || !Number.isFinite(driver.cancellationRate)) return null;

  const distKm = haversineKm(driver.location, riderLocation);
  if (distKm > SEARCH_RADIUS_KM) return null;

  // 1. Proximity — max 1.0 at 0 km, 0.0 at search radius
  const proximityScore = Math.max(0, 1 - distKm / SEARCH_RADIUS_KM);

  // 2. Subscription priority
  const subscriptionScore = TIER_WEIGHT[driver.subscriptionTier];

  // 3. Activity — acceptance minus cancellation rate, clamped 0–1
  const activityScore = Math.max(
    0,
    Math.min(1, driver.acceptanceRate - driver.cancellationRate)
  );

  // 4. Idle time bonus — increases linearly to max after IDLE_FULL_BONUS_MINS
  const idleMins = driver.idleStartedAt != null && Number.isFinite(driver.idleStartedAt)
    ? Math.max(0, now - driver.idleStartedAt) / 60_000
    : 0;
  const idleBonus = Math.min(1, idleMins / IDLE_FULL_BONUS_MINS);

  const rawScore =
    WEIGHTS.proximity * proximityScore +
    WEIGHTS.subscription * subscriptionScore +
    WEIGHTS.activity * activityScore +
    WEIGHTS.idle * idleBonus;

  return {
    driver: {
      driverId: driver.id,
      score: Math.round(rawScore * 1000) / 1000,
      distanceKm: Math.round(distKm * 100) / 100,
      etaMins: Math.ceil((distKm / 30) * 60),
    },
    // Never reconstruct a score from the rounded display distance.
    components: {
      proximity_score: proximityScore,
      subscription_score: subscriptionScore,
      activity_score: activityScore,
      idle_score: idleBonus,
    },
  };
}

export function scoreDriver(driver: DriverInput, pickup: LatLng, now = Date.now()): ScoredDriver | null {
  return evaluateDriver(driver, pickup, now)?.driver ?? null;
}

export function rankForAudit(drivers: DriverInput[], pickup: LatLng, now = Date.now()): Decision[] {
  return drivers
    .map(d => evaluateDriver(d, pickup, now))
    .filter((d): d is Decision => d !== null)
    .sort(({ driver: a }, { driver: b }) =>
      b.score - a.score || a.distanceKm - b.distanceKm ||
      (a.driverId < b.driverId ? -1 : a.driverId > b.driverId ? 1 : 0)
    );
}

export function rankDrivers(drivers: DriverInput[], pickup: LatLng, now = Date.now()): ScoredDriver[] {
  return rankForAudit(drivers, pickup, now).map(d => d.driver);
}
