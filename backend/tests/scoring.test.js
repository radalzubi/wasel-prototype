const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreDriver, rankDrivers, rankForAudit } = require('../dist/dispatch_engine/scoring');

const now = 2_000_000;
const pickup = { lat: 31.95, lng: 35.91 };
const north = km => ({ ...pickup, lat: pickup.lat + km / 6371 * 180 / Math.PI });
const silver = {
  id: 'silver', isOnline: true, isAvailable: true, location: pickup,
  subscriptionTier: 1, acceptanceRate: 0.9, cancellationRate: 0.1,
};

test('the documented tier premium can outweigh one kilometer', () => {
  const platinum = { ...silver, id: 'platinum', subscriptionTier: 3, location: north(1) };
  assert.deepEqual(rankDrivers([silver, platinum], pickup, now).map(d => [d.driverId, d.score]),
    [['platinum', 0.780], ['silver', 0.680]]);
});

test('offline, unavailable, out-of-range and malformed drivers cannot win', () => {
  for (const row of [{ isOnline: false }, { isAvailable: false }, { location: undefined },
    { location: north(5.001), subscriptionTier: 3 }, { location: north(NaN) },
    { location: { lat: 91, lng: 0 } }, { subscriptionTier: 0 }, { cancellationRate: NaN }]) {
    assert.equal(scoreDriver({ ...silver, ...row }, pickup, now), null);
  }
  assert.ok(scoreDriver({ ...silver, location: north(4.999) }, pickup, now));
  assert.equal(scoreDriver(silver, north(NaN), now), null);
});

test('idle bonus is bounded even when clocks disagree', () => {
  const score = minutes => scoreDriver({ ...silver, idleStartedAt: now - minutes * 60000 }, pickup, now).score;
  assert.deepEqual([-1, 0, 5, 10, 12].map(score), [0.68, 0.68, 0.73, 0.78, 0.78]);
});

test('matching is independent of row order and does not serialize audit inputs to clients', () => {
  const a = { ...silver, id: 'a' };
  const b = { ...silver, id: 'b' };
  const far = { ...silver, id: '0', location: north(1.125), subscriptionTier: 2 };
  const ranked = rankDrivers([b, far, a], pickup, now);
  assert.deepEqual(ranked.map(d => d.driverId), ['a', 'b', '0']);
  assert.deepEqual(ranked, rankDrivers([a, far, b], pickup, now));
  assert.equal('components' in ranked[0], false);
});

test('audit reproduces the winner from unrounded components', () => {
  const [decision] = rankForAudit([{ ...silver, location: north(0.1234), idleStartedAt: now - 60000 }], pickup, now);
  const c = decision.components;
  const score = 0.4 * c.proximity_score + 0.3 * c.subscription_score + 0.2 * c.activity_score + 0.1 * c.idle_score;
  assert.equal(Math.round(score * 1000) / 1000, decision.driver.score);
  assert.ok(Math.abs(c.proximity_score - (1 - 0.1234 / 5)) < 1e-10);
  assert.notEqual(c.proximity_score, 1 - decision.driver.distanceKm / 5);
});
