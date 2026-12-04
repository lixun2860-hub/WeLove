import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePhotoBatch } from '../scripts/merge-photo-import.mjs';
const photo = { id: 'old', src: 'assets/photos/old.webp', title: '我写的标题', category: '约会', date: '2023-05-01', location: '我填写的地方' };
const state = () => ({ version: 1, profile: { nameA: 'wwb', nameB: 'wsy', startDate: '2023-04-26', subtitle: '' }, photos: [structuredClone(photo)], moments: [{ id: 'm', title: '原有日记', body: '原有内容', date: '2023-05-01', category: '约会', photos: [photo.src], liked: true }], wishes: [], anniversaries: [] });
test('photo batch enriches metadata without replacing edits or moments and is idempotent', () => {
  const current = state();
  const batch = { legacyUpdates: [{ ...photo, title: '不得覆盖', location: '不得覆盖', locationSource: 'offline-nearby', capturedAt: '2023-05-01T14:32:10+08:00', sourceHash: 'a'.repeat(64) }], photos: [{ ...photo, id: 'new', src: 'assets/photos/new.webp', sourceHash: 'b'.repeat(64) }] };
  const first = mergePhotoBatch(current, batch);
  assert.equal(first.summary.added, 1);
  assert.equal(first.state.photos[0].title, photo.title);
  assert.equal(first.state.photos[0].location, photo.location);
  assert.equal(first.state.photos[0].locationSource, undefined);
  assert.deepEqual(first.state.moments, current.moments);
  assert.equal(current.photos[0].capturedAt, undefined);
  const repeat = mergePhotoBatch(first.state, batch);
  assert.equal(repeat.summary.added, 0);
  assert.equal(repeat.summary.enriched, 0);
  assert.deepEqual(repeat.state, first.state);
});
test('content hashes prevent adding the same source with another generated ID', () => {
  const current = state(); current.photos[0].sourceHash = 'a'.repeat(64);
  const result = mergePhotoBatch(current, { photos: [{ ...photo, id: 'different', src: 'assets/photos/different.webp', sourceHash: 'a'.repeat(64) }] });
  assert.equal(result.summary.added, 0); assert.equal(result.state.photos.length, 1);
});
