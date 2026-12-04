import test from 'node:test';
import assert from 'node:assert/strict';
import { daysTogether, daysUntil, nextOccurrence, formatDate, isValidDate, todayISO } from '../js/dates.js';
import { validateBackup, exportBackup, importBackup } from '../js/store.js';
import { MAX_BACKUP_BYTES, MAX_VIDEO_BYTES } from '../js/schema.js';
import { personalizeState } from '../js/defaults.js';

const seed = () => ({
  version: 1,
  profile: { nameA: '小宇', nameB: '小满', startDate: '2025-05-20', subtitle: '把日子写成故事' },
  moments: [{ id: 'm-1', title: '一起散步', body: '今天的风很好。', date: '2026-05-20', category: '日常', photos: ['assets/photos/photo-01.webp'], liked: false }],
  anniversaries: [{ id: 'a-1', title: '在一起', date: '2025-05-20', repeat: 'yearly', emoji: '♥' }],
  wishes: [{ id: 'w-1', title: '一起看日出', done: false }],
  photos: [{ id: 'p-1', src: 'assets/photos/photo-01.webp', title: '散步', date: '2026-05-20', category: '日常', width: 1200, height: 800 }],
});

test('together count includes starting day and handles future dates', () => {
  assert.equal(daysTogether('2026-12-02', '2026-12-02'), 1);
  assert.equal(daysTogether('2026-12-01', '2026-12-02'), 2);
  assert.equal(daysTogether('2026-12-03', '2026-12-02'), 0);
  assert.equal(daysTogether('2024-02-28', '2024-03-01'), 3);
});

test('calendar differences ignore DST and browser timezone', () => {
  assert.equal(daysUntil('2026-03-09', '2026-03-08'), 1);
  assert.equal(daysUntil('2026-01-01', '2025-12-31'), 1);
  assert.equal(daysUntil('2026-01-01', '2026-01-02'), -1);
});

test('yearly recurrence includes today and crosses years', () => {
  assert.equal(nextOccurrence('2024-05-20', 'yearly', '2026-05-20'), '2026-05-20');
  assert.equal(nextOccurrence('2024-05-20', 'yearly', '2026-12-02'), '2027-05-20');
  assert.equal(nextOccurrence('2027-05-20', 'yearly', '2026-01-01'), '2027-05-20');
  assert.equal(nextOccurrence('2024-05-20', 'once', '2026-12-02'), '2024-05-20');
});

test('leap-day recurrence falls on February 28 in common years', () => {
  assert.equal(nextOccurrence('2024-02-29', 'yearly', '2026-02-27'), '2026-02-28');
  assert.equal(nextOccurrence('2024-02-29', 'yearly', '2026-03-01'), '2027-02-28');
  assert.equal(nextOccurrence('2024-02-29', 'yearly', '2028-02-01'), '2028-02-29');
});

test('invalid real dates are rejected', () => {
  for (const date of ['2026-02-29', '2026-04-31', '2026-2-01', 'hello', null]) assert.equal(isValidDate(date), false);
  assert.equal(isValidDate('2024-02-29'), true);
  assert.throws(() => daysUntil('2026-02-29', '2026-01-01'));
  assert.throws(() => nextOccurrence('2026-01-01', 'monthly', '2026-01-01'));
  assert.equal(formatDate('2026-12-02'), '2026年12月2日');
  assert.match(todayISO(), /^\d{4}-\d{2}-\d{2}$/);
});

test('backup round trip retains all records and detaches references', async () => {
  const original = seed();
  const clean = validateBackup(original);
  assert.deepEqual(clean, original);
  assert.notEqual(clean.profile, original.profile);
  const blob = exportBackup(original);
  assert.deepEqual(await importBackup(blob), original);
});

test('image URLs are restricted to local assets and supported image data', () => {
  for (const src of ['javascript:alert(1)', 'https://example.com/photo.jpg', 'assets/photos/../../private.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,aGVsbG8=']) {
    const data = seed();
    data.photos[0].src = src;
    assert.throws(() => validateBackup(data), /备份内容无效/);
  }
  const data = seed();
  data.photos[0].src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a87sAAAAASUVORK5CYII=';
  assert.equal(validateBackup(data).photos[0].src, data.photos[0].src);
});

test('duplicates, missing fields, bad types, and impossible dates are rejected', () => {
  const scenarios = [
    (data) => { data.version = 2; },
    (data) => { delete data.profile.nameA; },
    (data) => { data.profile.startDate = '2026-04-31'; },
    (data) => { data.wishes[0].done = 'false'; },
    (data) => { data.moments[0].photos = 'photo.jpg'; },
    (data) => { data.photos.push(data.photos[0]); },
    (data) => { data.photos[0].width = -1; },
    (data) => { data.anniversaries[0].repeat = 'monthly'; },
  ];
  for (const mutate of scenarios) {
    const data = seed();
    mutate(data);
    assert.throws(() => validateBackup(data), /备份内容无效/);
  }
});

test('imports reject malformed and oversized files', async () => {
  await assert.rejects(importBackup(new Blob(['{broken'])), /JSON/);
  await assert.rejects(importBackup({ size: 151 * 1024 * 1024, text: async () => JSON.stringify(seed()) }), /150 MB/);
});

test('optional thumbnails survive backup round trips and reject unsafe URLs', async () => {
  const data = seed();
  data.photos[0].thumbnail = 'assets/photos/photo-01-thumb.webp';
  assert.equal(validateBackup(data).photos[0].thumbnail, data.photos[0].thumbnail);
  assert.deepEqual(await importBackup(exportBackup(data)), data);
  data.photos[0].thumbnail = 'javascript:alert(1)';
  assert.throws(() => validateBackup(data), /thumbnail/);
});

test('imported photo metadata survives backup round trips without changing capture timezone', async () => {
  for (const capturedAt of ['2024-02-29T23:59:59', '2024-02-29T23:59:59Z', '2026-12-04T00:00:00+08:00', '2026-12-04T23:59:59-05:30']) {
    const data = seed();
    Object.assign(data.photos[0], {
      capturedAt, dateSource: 'exif', location: '湖边步道',
      coordinates: { latitude: 30.1234567, longitude: 120.7654321 },
      sourceHash: 'a1'.repeat(32),
    });
    assert.deepEqual(validateBackup(data), data);
    assert.deepEqual(await importBackup(exportBackup(data)), data);
  }
});

test('photo capture time rejects impossible calendar dates, times and malformed offsets', () => {
  for (const capturedAt of [null, 42, '', '2026-02-29T10:11:12', '2026-04-31T10:11:12Z', '2026-12-04T24:00:00',
    '2026-12-04T23:60:00', '2026-12-04T23:59:60Z', '2026-12-04T10:11:12+24:00', '2026-12-04T10:11:12-00:60',
    '2026-12-04T10:11', '2026-12-04 10:11:12', '2026-12-04T10:11:12.123Z', '2026-12-04T10:11:12+0800',
    '2026-12-04T10:11:12Z trailing', 'x'.repeat(36)]) {
    const data = seed();
    data.photos[0].capturedAt = capturedAt;
    assert.throws(() => validateBackup(data), /capturedAt/);
  }
});

test('photo date sources and location fields enforce their public backup contract', async () => {
  for (const dateSource of ['exif', 'filename', 'manual']) {
    const data = seed();
    Object.assign(data.photos[0], { dateSource, location: '' });
    assert.deepEqual(await importBackup(exportBackup(data)), data);
    data.photos[0].location = '字'.repeat(160);
    assert.equal(validateBackup(data).photos[0].location.length, 160);
    data.photos[0].location += '字';
    assert.throws(() => validateBackup(data), /location/);
  }
  for (const dateSource of [null, '', 'EXIF', 'file', 42, {}]) {
    const data = seed();
    data.photos[0].dateSource = dateSource;
    assert.throws(() => validateBackup(data), /dateSource/);
  }
  for (const location of [null, 42, {}, []]) {
    const data = seed();
    data.photos[0].location = location;
    assert.throws(() => validateBackup(data), /location/);
  }
});

test('photo coordinates include geographic boundaries and reject nonfinite, missing or out-of-range numbers', () => {
  for (const coordinates of [{ latitude: -90, longitude: -180 }, { latitude: 90, longitude: 180 }, { latitude: 0, longitude: 0 }]) {
    const data = seed();
    data.photos[0].coordinates = coordinates;
    assert.deepEqual(validateBackup(data).photos[0].coordinates, coordinates);
  }
  for (const coordinates of [null, [], {}, { latitude: 30 }, { longitude: 120 },
    { latitude: 90.000001, longitude: 180 }, { latitude: -90.000001, longitude: 0 },
    { latitude: 0, longitude: 180.000001 }, { latitude: 0, longitude: -180.000001 },
    { latitude: NaN, longitude: 120 }, { latitude: 30, longitude: Infinity },
    { latitude: -Infinity, longitude: 120 }, { latitude: '30', longitude: 120 },
    { latitude: 30, longitude: null }, { latitude: true, longitude: 120 }]) {
    const data = seed();
    data.photos[0].coordinates = coordinates;
    assert.throws(() => validateBackup(data), /coordinates/);
  }
});

test('photo location-source attribution survives backups and rejects unsupported sources', async () => {
  for (const locationSource of ['exif', 'offline-nearby', 'manual']) {
    const data = seed();
    Object.assign(data.photos[0], { locationSource, location: '示例地名附近', coordinates: { latitude: 30, longitude: 120 } });
    assert.deepEqual(await importBackup(exportBackup(data)), data);
  }
  for (const locationSource of [null, '', 'online', 'EXIF', 'gps', 42, {}]) {
    const data = seed();
    data.photos[0].locationSource = locationSource;
    assert.throws(() => validateBackup(data), /locationSource/);
  }
});

test('photo source hashes are exactly 64 hexadecimal characters', () => {
  for (const sourceHash of ['0123456789abcdef'.repeat(4), 'ABCDEF01'.repeat(8)]) {
    const data = seed();
    data.photos[0].sourceHash = sourceHash;
    assert.equal(validateBackup(data).photos[0].sourceHash, sourceHash);
  }
  for (const sourceHash of [null, 42, '', 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), ' ' + 'a'.repeat(64)]) {
    const data = seed();
    data.photos[0].sourceHash = sourceHash;
    assert.throws(() => validateBackup(data), /sourceHash/);
  }
});

test('old photo backups remain unchanged and unrecognized metadata is stripped', async () => {
  const old = seed();
  assert.deepEqual(await importBackup(exportBackup(old)), old);
  for (const field of ['capturedAt', 'dateSource', 'location', 'locationSource', 'coordinates', 'sourceHash']) {
    assert.equal(Object.hasOwn(validateBackup(old).photos[0], field), false);
  }
  const data = seed();
  data.photos[0].unrecognizedMetadata = { privateData: 'do not retain' };
  data.photos[0].coordinates = { latitude: 30, longitude: 120, altitude: 999, unknown: 'discard' };
  const clean = validateBackup(data);
  assert.equal(Object.hasOwn(clean.photos[0], 'unrecognizedMetadata'), false);
  assert.deepEqual(clean.photos[0].coordinates, { latitude: 30, longitude: 120 });
});

test('photo collections accept ten thousand photos and reject the next record', () => {
  const data = seed();
  data.photos = Array.from({ length: 10_000 }, (_, index) => ({ ...data.photos[0], id: `p-${index}` }));
  assert.equal(validateBackup(data).photos.length, 10_000);
  data.photos.push({ ...data.photos[0], id: 'p-10000' });
  assert.throws(() => validateBackup(data), /10000/);
});

test('Moment mood, weather and location survive backup round trips', async () => {
  const data = seed();
  Object.assign(data.moments[0], { mood: '开心', weather: '晴天', location: '学校旁边的小公园' });
  assert.deepEqual(validateBackup(data), data);
  assert.deepEqual(await importBackup(exportBackup(data)), data);
  Object.assign(data.moments[0], { mood: '', weather: '', location: '' });
  assert.deepEqual(await importBackup(exportBackup(data)), data);
});

test('Moment optional metadata enforces independent length limits', () => {
  for (const [field, limit] of [['mood', 30], ['weather', 30], ['location', 160]]) {
    const data = seed();
    data.moments[0][field] = '字'.repeat(limit);
    assert.equal(validateBackup(data).moments[0][field], data.moments[0][field]);
    data.moments[0][field] += '字';
    assert.throws(() => validateBackup(data), new RegExp(field));
  }
});

test('Moment optional metadata rejects non-string values', () => {
  for (const field of ['mood', 'weather', 'location']) {
    for (const value of [null, 42, false, [], {}]) {
      const data = seed();
      data.moments[0][field] = value;
      assert.throws(() => validateBackup(data), new RegExp(field));
    }
  }
});

test('older backups remain unchanged without Moment metadata', async () => {
  const data = seed();
  const imported = await importBackup(exportBackup(data));
  assert.deepEqual(imported, data);
  for (const field of ['mood', 'weather', 'location']) assert.equal(Object.hasOwn(imported.moments[0], field), false);
});

test('server-only schema import has no IndexedDB or DOM dependencies', async () => {
  const schema = await import('../js/schema.js');
  assert.deepEqual(schema.validateBackup(seed()), seed());
  assert.equal(MAX_BACKUP_BYTES, 150 * 1024 * 1024);
  assert.equal(MAX_VIDEO_BYTES, 30 * 1024 * 1024);
});

test('uploaded image and thumbnail sources accept only UUID media paths', () => {
  const uuid = '42d4f99c-344b-44a8-bf43-0bec2dc88170';
  for (const extension of ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif']) {
    const data = seed();
    data.photos[0].src = `media/${uuid}.${extension}`;
    data.photos[0].thumbnail = `media/${uuid}.webp`;
    data.moments[0].photos = [data.photos[0].src];
    assert.deepEqual(validateBackup(data), data);
  }
  for (const src of [`media/${uuid}.svg`, `media/${uuid}.mp4`, 'media/not-a-uuid.webp', `../media/${uuid}.png`, `https://example.com/media/${uuid}.jpg`, `media/${uuid}.jpg?key=secret`]) {
    const data = seed();
    data.photos[0].src = src;
    assert.throws(() => validateBackup(data), /src/);
  }
});

test('Live videos accept local MP4, UUID media MP4/WebM and correctly typed MP4 data', async () => {
  const uuid = '42d4f99c-344b-44a8-bf43-0bec2dc88170';
  const mp4 = 'data:video/mp4;base64,' + Buffer.from('\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isommp42', 'latin1').toString('base64');
  for (const liveVideo of ['assets/live/photo-01.mp4', `media/${uuid}.mp4`, `media/${uuid}.webm`, mp4]) {
    const data = seed();
    data.photos[0].liveVideo = liveVideo;
    assert.deepEqual(await importBackup(exportBackup(data)), data);
  }
  for (const liveVideo of [null, '', 'assets/live/../private.mp4', 'assets/live/photo-01.webm', `media/${uuid}.svg`, 'https://example.com/live.mp4', 'data:video/webm;base64,AAAA', 'data:video/mp4;base64,aGVsbG8=', 'javascript:alert(1)']) {
    const data = seed();
    data.photos[0].liveVideo = liveVideo;
    assert.throws(() => validateBackup(data), /liveVideo/);
  }
});

test('Live data video size is bounded before decoding a large payload', () => {
  const data = seed();
  data.photos[0].liveVideo = 'data:video/mp4;base64,' + 'A'.repeat(Math.ceil(MAX_VIDEO_BYTES / 3) * 4 + 40);
  assert.throws(() => validateBackup(data), /30 MB/);
});

test('first shared-state defaults replace sample names and use the actual relationship date', () => {
  const old = seed();
  old.profile.nameA = '阿屿';
  old.anniversaries.push(...['sample-start', 'sample-christmas', 'sample-newyear'].map((id) => ({ ...old.anniversaries[0], id })));
  const initial = personalizeState(old);
  assert.equal(initial.profile.nameA, 'wwb');
  assert.equal(initial.profile.nameB, 'wsy');
  assert.equal(initial.profile.startDate, '2023-04-26');
  assert.equal(initial.profile.subtitle, old.profile.subtitle);
  assert.equal(initial.anniversaries.some((event) => event.id.startsWith('sample-')), false);
  assert.equal(initial.anniversaries.find((event) => event.id === 'birthday-girl').date, '2026-12-12');
  assert.equal(initial.anniversaries.find((event) => event.id === 'birthday-boy').date, '2026-06-13');
  assert.deepEqual(initial.moments, old.moments);
  assert.deepEqual(initial.photos, old.photos);
  assert.deepEqual(initial.wishes, old.wishes);
  assert.equal(old.profile.nameA, '阿屿', 'The old local state must remain unchanged');
  assert.equal(personalizeState(seed()).profile.nameA, seed().profile.nameA, 'Personal nicknames are never overwritten');
  assert.equal(personalizeState(seed()).profile.nameB, seed().profile.nameB, 'Personal nicknames are never overwritten');
  assert.deepEqual(personalizeState(initial), initial, 'Repeated initialization is idempotent');
});

test('first migration preserves customized names while applying the explicitly provided relationship date', () => {
  const data = seed();
  data.profile.nameA = '自定义昵称甲';
  data.profile.nameB = '自定义昵称乙';
  data.profile.startDate = '2025-05-20';
  const result = personalizeState(data);
  assert.deepEqual(result.profile, { ...data.profile, startDate: '2023-04-26' });
  assert.equal(data.profile.startDate, '2025-05-20', 'Original local data is not mutated');
  assert.deepEqual(result.moments, data.moments);
});

test('personalization preserves already edited built-in anniversaries', () => {
  const data = seed();
  const customized = { id: 'birthday-girl', title: '自定义生日名称', date: '2026-12-13', repeat: 'yearly', emoji: '🌷' };
  data.anniversaries.push(customized);
  const result = personalizeState(data);
  assert.deepEqual(result.anniversaries.find((event) => event.id === customized.id), customized);
  assert.equal(result.anniversaries.filter((event) => event.id === customized.id).length, 1);
});

let storeTestIndex = 0;
const freshStore = () => import(`../js/store.js?test=${++storeTestIndex}`);
const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const sessionResponse = () => jsonResponse({ user: { username: 'wwb' }, csrfToken: 'test-csrf-token' });

test('shared load authenticates first and save sends revision and CSRF headers', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push({ path, options });
    if (path === '/api/session') return sessionResponse();
    if (options.method === 'PUT') return jsonResponse({ revision: 8 });
    return jsonResponse({ state: seed(), revision: 7 });
  });
  const store = await freshStore();
  assert.deepEqual(await store.loadState(seed()), seed());
  const updated = seed();
  updated.moments[0].body = '两个人共享的新记录';
  assert.deepEqual(await store.saveState(updated), updated);
  assert.deepEqual(calls.map((call) => call.path), ['/api/session', '/api/state', '/api/state']);
  assert.equal(calls[2].options.headers['If-Match'], '7');
  assert.equal(calls[2].options.headers['x-csrf-token'], 'test-csrf-token');
  assert.deepEqual(JSON.parse(calls[2].options.body), { state: updated });
  assert.ok(calls.every((call) => call.options.credentials === 'same-origin'));
});

test('failed background refresh preserves the last confirmed revision for the next save attempt', async (t) => {
  let phase = 'initial';
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/session') return sessionResponse();
    if (options.method === 'PUT') {
      writes.push(options.headers['If-Match']);
      return jsonResponse({ revision: 12 });
    }
    if (phase === 'refresh') throw new Error('temporary network failure');
    return jsonResponse({ state: seed(), revision: 11 });
  });
  const store = await freshStore();
  await store.loadState(seed());
  phase = 'refresh';
  await assert.rejects(store.loadState(seed()), { code: 'NETWORK_ERROR' });
  const update = seed();
  update.moments[0].body = '网络恢复后继续保存的新记录';
  assert.deepEqual(await store.saveState(update), update);
  assert.deepEqual(writes, ['11']);
});

test('401 from session or state requires login and never writes initial state', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push({ path, options });
    return jsonResponse({ error: 'not logged in' }, 401);
  });
  const first = await freshStore();
  await assert.rejects(first.loadState(seed()), { code: 'AUTH_REQUIRED' });
  assert.deepEqual(calls.map((call) => call.path), ['/api/session']);
  t.mock.method(globalThis, 'fetch', async (path) => path === '/api/session' ? sessionResponse() : jsonResponse({}, 401));
  const second = await freshStore();
  await assert.rejects(second.loadState(seed()), { code: 'AUTH_REQUIRED' });
  await assert.rejects(second.saveState(seed()), { code: 'AUTH_REQUIRED' });
});

test('conflicting shared writes retain the old revision and never silently retry', async (t) => {
  let writes = 0;
  const matches = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/session') return sessionResponse();
    if (options.method === 'PUT') {
      writes += 1;
      matches.push(options.headers['If-Match']);
      return jsonResponse({ error: 'conflict' }, 409);
    }
    return jsonResponse({ state: seed(), revision: 3 });
  });
  const store = await freshStore();
  await store.loadState(seed());
  await assert.rejects(store.saveState(seed()), (error) => error.code === 'CONFLICT' && /刷新/.test(error.message));
  assert.equal(writes, 1);
  await assert.rejects(store.saveState(seed()), { code: 'CONFLICT' });
  assert.deepEqual(matches, ['3', '3']);
});

test('a truly empty server is seeded once with personalized defaults and its read revision', async (t) => {
  let written;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/session') return sessionResponse();
    if (options.method === 'PUT') {
      assert.equal(options.headers['If-Match'], '0');
      written = JSON.parse(options.body).state;
      return jsonResponse({ state: written, revision: 1 });
    }
    return jsonResponse({ state: null, revision: 0 });
  });
  const store = await freshStore();
  const old = seed();
  old.profile.nameA = '阿屿';
  const loaded = await store.loadState(old);
  assert.deepEqual(loaded, written);
  assert.equal(loaded.profile.startDate, '2023-04-26');
  assert.equal(loaded.anniversaries.find((event) => event.id === 'anniversary-0426').date, '2023-04-26');
});

test('old IndexedDB records migrate only into an empty server and original records stay intact', async (t) => {
  const local = seed();
  local.profile.nameA = '阿屿';
  local.moments[0].title = '旧浏览器里的珍贵故事';
  let closed = false;
  let opened = 0;
  let written;
  const database = {
    objectStoreNames: { contains: (name) => name === 'journal' },
    transaction(name, mode) {
      assert.equal(name, 'journal');
      assert.equal(mode, 'readonly');
      const transaction = {
        objectStore() {
          return { get(key) {
            assert.equal(key, 'current');
            const request = { result: structuredClone(local) };
            queueMicrotask(() => { request.onsuccess(); transaction.oncomplete(); });
            return request;
          } };
        },
      };
      return transaction;
    },
    close() { closed = true; },
  };
  const priorIndexedDB = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  t.after(() => {
    if (priorIndexedDB) Object.defineProperty(globalThis, 'indexedDB', priorIndexedDB);
    else delete globalThis.indexedDB;
  });
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open(name) {
    assert.equal(name, 'our-days-journal');
    opened += 1;
    const request = { result: database };
    queueMicrotask(() => request.onsuccess());
    return request;
  } } });
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/session') return sessionResponse();
    if (options.method === 'PUT') { written = JSON.parse(options.body).state; return jsonResponse({ revision: 1 }); }
    return jsonResponse({ state: null, revision: 0 });
  });
  const store = await freshStore();
  const loaded = await store.loadState(seed());
  assert.equal(loaded.moments[0].title, '旧浏览器里的珍贵故事');
  assert.equal(written.profile.nameA, 'wwb');
  assert.equal(local.profile.nameA, '阿屿');
  assert.equal(closed, true);
  assert.equal(opened, 1);
  t.mock.method(globalThis, 'fetch', async (path) => path === '/api/session' ? sessionResponse() : jsonResponse({ state: seed(), revision: 1 }));
  await store.loadState(seed());
  assert.equal(opened, 1, 'An existing shared journal must never be overwritten with local records');
});

test('media upload sends original bytes, authenticated CSRF and encoded filename', async (t) => {
  const file = new File(['image bytes'], '我们的合照.HEIC', { type: 'image/heic' });
  const expected = { src: 'media/42d4f99c-344b-44a8-bf43-0bec2dc88170.webp', media: { type: 'image/webp' } };
  let upload;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path === '/api/session') return sessionResponse();
    upload = { path, options };
    return jsonResponse(expected);
  });
  const store = await freshStore();
  assert.deepEqual(await store.uploadMedia(file), expected);
  assert.equal(upload.path, '/api/media');
  assert.equal(upload.options.method, 'POST');
  assert.equal(upload.options.body, file);
  assert.equal(upload.options.headers['Content-Type'], 'image/heic');
  assert.equal(upload.options.headers['X-File-Name'], encodeURIComponent(file.name));
  assert.equal(upload.options.headers['x-csrf-token'], 'test-csrf-token');
  assert.equal(upload.options.credentials, 'same-origin');
});
