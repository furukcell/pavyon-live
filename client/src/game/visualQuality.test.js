import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveVisualQuality } from './visualQuality.js';

test('desktop with a small crowd gets the full look', () => {
  const q = resolveVisualQuality({ width: 1440, actorCount: 12 });
  assert.equal(q.tier, 'high');
  assert.equal(q.postFx, true);
  assert.equal(q.shadows, true);
  assert.equal(q.maxPixelRatio, 1.5);
});

test('mobile skips post-processing and shadows', () => {
  const q = resolveVisualQuality({ width: 390, actorCount: 5 });
  assert.equal(q.tier, 'low');
  assert.equal(q.postFx, false);
  assert.equal(q.shadows, false);
  assert.equal(q.detailedCharacters, false);
});

test('a crowded desktop room drops shadows but keeps bloom', () => {
  const q = resolveVisualQuality({ width: 1440, actorCount: 80 });
  assert.equal(q.tier, 'medium');
  assert.equal(q.shadows, false);
  assert.equal(q.postFx, true);
  assert.equal(q.maxPixelRatio, 1);
});

test('URL overrides win and bad values are ignored', () => {
  assert.equal(resolveVisualQuality({ width: 390, search: '?quality=high' }).tier, 'high');
  assert.equal(resolveVisualQuality({ width: 1440, search: '?fx=0' }).postFx, false);
  assert.equal(resolveVisualQuality({ width: 1440, search: '?tone=aces' }).tone, 'aces');
  assert.equal(resolveVisualQuality({ width: 1440, search: '?tone=bogus' }).tone, 'neutral');
  assert.equal(resolveVisualQuality({ width: 1440, search: '?quality=ultra' }).tier, 'high');
});
