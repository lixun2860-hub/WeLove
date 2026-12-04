import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createJournalServer, parseRange } from '../server/app.mjs';
import { initializeAccounts } from '../server/accounts.mjs';
import { sniffMedia } from '../server/media.mjs';

const seed = () => ({ version: 1,
  profile: { nameA: 'wwb', nameB: 'wsy', startDate: '2023-04-26', subtitle: '我们的日记' },
  moments: [], anniversaries: [], wishes: [], photos: [],
});

async function fixture(t, options = {}) {
  const base = await mkdtemp(join(tmpdir(), 'private-journal-test-'));
  const rootDir = join(base, 'site');
  const privateDir = join(base, 'private');
  for (const directory of ['js', 'assets/photos', 'assets/live']) await mkdir(join(rootDir, directory), { recursive: true });
  for (const [file, text] of Object.entries({ 'index.html': '<h1>Private diary</h1>', 'login.html': '<h1>Login</h1>',
    'login.css': 'body{}', 'styles.css': 'main{}', 'js/login.js': '// login', 'js/app.js': '// private',
    'favicon.svg': '<svg/>', 'assets/photos/photo-01.webp': 'secret-photo', 'assets/photos/manifest.json': '[]' })) {
    await writeFile(join(rootDir, file), text);
  }
  const video = Buffer.from(Array.from({ length: 128 }, (_, i) => i));
  await writeFile(join(rootDir, 'assets/live/photo-01.mp4'), video);
  const password = randomBytes(16).toString('hex');
  await initializeAccounts(privateDir, password);
  let server = await createJournalServer({ rootDir, privateDir, ...options });
  async function start() {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    return `http://127.0.0.1:${server.address().port}`;
  }
  let origin = await start();
  async function stop() {
    if (!server.listening) return;
    await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  }
  t.after(async () => {
    await stop();
    // The resolved deletion target is this test's unique directory under OS temp.
    const target = resolve(base);
    if (dirname(target) !== resolve(tmpdir()) || !target.startsWith(resolve(tmpdir()) + sep + 'private-journal-test-')) {
      throw new Error('拒绝清理范围不符的测试目录。');
    }
    await rm(target, { recursive: true, force: true });
  });
  const api = async (path, { method = 'GET', session, body, headers = {}, originHeader = origin, ...rest } = {}) => {
    if (session) headers = { Cookie: session.cookie, ...headers };
    if (!['GET', 'HEAD'].includes(method) && originHeader !== null) headers.Origin = originHeader;
    if (body !== undefined && !Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    return fetch(origin + path, { method, body, headers, redirect: 'manual', ...rest });
  };
  async function login(username = 'wwb') {
    const response = await api('/api/login', { method: 'POST', body: { username, password } });
    assert.equal(response.status, 200);
    const data = await response.json();
    return { ...data, cookie: response.headers.get('set-cookie').split(';')[0], setCookie: response.headers.get('set-cookie') };
  }
  return { rootDir, privateDir, password, video, api, login,
    get origin() { return origin; },
    async restart() { await stop(); server = await createJournalServer({ rootDir, privateDir, ...options }); origin = await start(); },
  };
}

test('all journal data and photos are protected before login; only login assets are public', async (t) => {
  const f = await fixture(t);
  for (const path of ['/api/session', '/api/state', '/js/app.js', '/styles.css',
    '/assets/photos/photo-01.webp', '/assets/photos/manifest.json', '/assets/live/photo-01.mp4',
    '/media/00000000-0000-0000-0000-000000000000.mp4']) {
    const response = await f.api(path);
    assert.equal(response.status, 401, path);
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  for (const path of ['/', '/index.html']) {
    const response = await f.api(path);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/login.html');
  }
  for (const path of ['/login.html', '/login.css', '/js/login.js', '/favicon.svg']) assert.equal((await f.api(path)).status, 200, path);
  for (const path of ['/.private/accounts.json', '/private/accounts.json', '/server/accounts.mjs', '/scripts/serve.mjs']) {
    assert.equal((await f.api(path)).status, 404, path);
  }
  const response = await f.api('/api/state', { method: 'PUT', body: { state: seed() } });
  assert.equal(response.status, 401);
});

test('only the two initialized accounts authenticate; salted hashes and opaque HttpOnly sessions', async (t) => {
  const f = await fixture(t);
  const saved = await readFile(join(f.privateDir, 'accounts.json'), 'utf8');
  assert.ok(!saved.includes(f.password));
  const accounts = JSON.parse(saved).users;
  assert.equal(accounts.length, 2);
  assert.notEqual(accounts[0].salt, accounts[1].salt);
  assert.notEqual(accounts[0].passwordHash, accounts[1].passwordHash);
  await assert.rejects(initializeAccounts(f.privateDir, 'new-password'), { code: 'EEXIST' });
  const wrongUser = await f.api('/api/login', { method: 'POST', body: { username: 'unknown', password: f.password } });
  const wrongPass = await f.api('/api/login', { method: 'POST', body: { username: 'wwb', password: 'wrong-password' } });
  assert.equal(wrongUser.status, 401);
  assert.equal(wrongPass.status, 401);
  assert.deepEqual(await wrongUser.json(), await wrongPass.json());
  const a = await f.login('wwb');
  const b = await f.login('wsy');
  assert.deepEqual(a.user, { username: 'wwb' });
  assert.notEqual(a.cookie, b.cookie);
  assert.match(a.setCookie, /HttpOnly/);
  assert.match(a.setCookie, /SameSite=Strict/);
  assert.ok(!a.cookie.includes('wwb'));
  assert.equal((await f.api('/assets/photos/photo-01.webp', { session: a })).status, 200);
  const session = await (await f.api('/api/session', { session: b })).json();
  assert.equal(session.user.username, 'wsy');
  assert.equal(session.csrfToken, b.csrfToken);
});

test('state writes enforce same-origin, CSRF, schema and version before atomic shared persistence', async (t) => {
  const f = await fixture(t);
  const a = await f.login();
  const b = await f.login('wsy');
  assert.deepEqual(await (await f.api('/api/state', { session: a })).json(), { state: null, revision: 0 });
  const write = (session, headers = {}, state = seed(), originHeader) => f.api('/api/state', { method: 'PUT', session,
    body: { state }, headers: { 'If-Match': '0', 'x-csrf-token': session.csrfToken, ...headers },
    ...(originHeader !== undefined ? { originHeader } : {}),
  });
  assert.equal((await write(a, {}, seed(), 'https://evil.example')).status, 403);
  assert.equal((await write(a, {}, seed(), null)).status, 403);
  assert.equal((await write(a, { 'x-csrf-token': 'wrong' })).status, 403);
  assert.equal((await write(a, { 'If-Match': '*' })).status, 428);
  assert.equal((await write(a, {}, { invalid: true })).status, 400);
  const saved = await write(a);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).revision, 1);
  assert.deepEqual(await (await f.api('/api/state', { session: b })).json(), { state: seed(), revision: 1 });
  assert.equal((await write(b)).status, 409);
  const persisted = JSON.parse(await readFile(join(f.privateDir, 'journal.json'), 'utf8'));
  assert.deepEqual(persisted, { state: seed(), revision: 1 });
  assert.ok(!(await readdir(f.privateDir)).some((file) => file.startsWith('.write-')));
  await f.restart();
  assert.equal((await f.api('/api/state', { session: a })).status, 401, 'sessions are revoked on restart');
  const next = await f.login('wsy');
  assert.deepEqual(await (await f.api('/api/state', { session: next })).json(), persisted);
});

test('two simultaneous writes to one revision cannot overwrite each other', async (t) => {
  const f = await fixture(t);
  const sessions = await Promise.all([f.login(), f.login('wsy')]);
  const responses = await Promise.all(sessions.map((session, i) => {
    const state = seed(); state.profile.subtitle = `writer-${i}`;
    return f.api('/api/state', { method: 'PUT', session, body: { state },
      headers: { 'If-Match': '0', 'x-csrf-token': session.csrfToken } });
  }));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await (await f.api('/api/state', { session: sessions[0] })).json()).revision, 1);
});

test('login throttles concurrent attempts by account and IP, then expires its window', async (t) => {
  const f = await fixture(t, { rateLimit: { maxFailures: 2, windowMs: 600 } });
  const responses = await Promise.all(Array.from({ length: 6 }, () => f.api('/api/login', {
    method: 'POST', body: { username: 'wwb', password: 'incorrect' },
  })));
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 401).length, 2);
  assert.equal(statuses.filter((status) => status === 429).length, 4);
  const limited = await f.api('/api/login', { method: 'POST', body: { username: 'wsy', password: f.password } });
  assert.equal(limited.status, 429, 'same IP remains throttled even with another username');
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  await new Promise((resolve) => setTimeout(resolve, 650));
  await f.login();
});

test('logout requires CSRF and revokes only the current session immediately', async (t) => {
  const f = await fixture(t);
  const a = await f.login();
  const b = await f.login('wsy');
  assert.equal((await f.api('/api/logout', { method: 'POST', session: a })).status, 403);
  const loggedOut = await f.api('/api/logout', { method: 'POST', session: a, headers: { 'x-csrf-token': a.csrfToken } });
  assert.equal(loggedOut.status, 200);
  assert.match(loggedOut.headers.get('set-cookie'), /Max-Age=0/);
  for (const path of ['/api/state', '/assets/photos/photo-01.webp', '/assets/live/photo-01.mp4']) {
    assert.equal((await f.api(path, { session: a })).status, 401, path);
    assert.equal((await f.api(path, { session: b })).status, 200, path);
  }
});

test('authenticated video ranges support prefix, suffix, HEAD and invalid range responses', async (t) => {
  const f = await fixture(t);
  const session = await f.login();
  const path = '/assets/live/photo-01.mp4';
  const prefix = await f.api(path, { session, headers: { Range: 'bytes=0-31' } });
  assert.equal(prefix.status, 206);
  assert.equal(prefix.headers.get('content-range'), 'bytes 0-31/128');
  assert.deepEqual(Buffer.from(await prefix.arrayBuffer()), f.video.subarray(0, 32));
  const suffix = await f.api(path, { session, headers: { Range: 'bytes=-4' } });
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), f.video.subarray(-4));
  const head = await f.api(path, { method: 'HEAD', session, headers: { Range: 'bytes=100-' } });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-length'), '28');
  assert.equal(await head.text(), '');
  for (const range of ['bytes=128-', 'bytes=20-10', 'bytes=0-1,5-10', 'bytes=-0']) {
    const response = await f.api(path, { session, headers: { Range: range } });
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), 'bytes */128');
  }
  assert.equal((await f.api(path, { headers: { Range: 'bytes=0-20' } })).status, 401);
  assert.deepEqual(parseRange('bytes=0-999', 12), { start: 0, end: 11 });
});

test('private uploaded media cannot be read without a session and uploads reject forged signatures', async (t) => {
  const f = await fixture(t);
  const filename = 'b2f7b074-78fd-4f8b-92d4-0e0a26694924.mp4';
  await writeFile(join(f.privateDir, 'media', filename), f.video);
  assert.equal((await f.api(`/media/${filename}`)).status, 401);
  const session = await f.login();
  assert.equal((await f.api(`/media/${filename}`, { session })).status, 200);
  const forged = await f.api('/api/media', { method: 'POST', session, body: Buffer.from('<html>not an image</html>'),
    headers: { 'Content-Type': 'image/jpeg', 'x-csrf-token': session.csrfToken, 'X-File-Name': 'photo.jpg' } });
  assert.equal(forged.status, 415);
  assert.equal((await readdir(join(f.privateDir, 'tmp'))).length, 0);
  assert.equal(sniffMedia(Buffer.from('<html>fake image</html>')), null);
});

test('invalid paths and oversized JSON fail without leaking private files', async (t) => {
  const f = await fixture(t, { jsonLimit: 128 });
  const session = await f.login();
  for (const path of ['/assets/%2e%2e/%2e%2e/.private/accounts.json', '/assets/%5c../secret', '/assets/%00']) {
    const status = await new Promise((resolve, reject) => {
      const url = new URL(f.origin);
      const request = httpRequest({ hostname: url.hostname, port: url.port, method: 'GET', path,
        headers: { Cookie: session.cookie } }, (response) => { response.resume(); resolve(response.statusCode); });
      request.once('error', reject); request.end();
    });
    assert.ok([400, 403].includes(status), path);
  }
  const response = await f.api('/api/state', { method: 'PUT', session, body: { state: seed() },
    headers: { 'If-Match': '0', 'x-csrf-token': session.csrfToken } });
  assert.equal(response.status, 413);
  assert.deepEqual(await (await f.api('/api/state', { session })).json(), { state: null, revision: 0 });
});

test('an HTTPS public origin sets Secure cookies and rejects mismatched origins', async (t) => {
  const f = await fixture(t, { publicOrigin: 'https://diary.example.com' });
  assert.equal((await f.api('/api/login', { method: 'POST', body: { username: 'wwb', password: f.password } })).status, 403);
  const response = await f.api('/api/login', { method: 'POST', originHeader: 'https://diary.example.com', body: { username: 'wwb', password: f.password } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /; Secure/);
});

test('external document navigation opens login while private subresources and APIs stay protected', async (t) => {
  const f = await fixture(t);
  const session = await f.login();
  const navigation = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
  const raw = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const url = new URL(f.origin);
    const request = httpRequest({ hostname: url.hostname, port: url.port, path, method, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.once('error', reject);
    request.end(body);
  });
  const login = await raw('/login.html', { headers: navigation });
  assert.equal(login.status, 200);
  assert.match(login.body, /Login/);
  assert.match(login.headers['cache-control'], /no-store/);
  const root = await raw('/', { headers: navigation });
  assert.equal(root.status, 302);
  assert.equal(root.headers.location, '/login.html');
  const head = await raw('/login.html', { method: 'HEAD', headers: navigation });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.equal((await raw('/', { headers: { ...navigation, Cookie: session.cookie } })).status, 200);
  assert.equal((await raw('/assets/photos/photo-01.webp', { headers: navigation })).status, 401, 'document navigation cannot bypass session gating');
  for (const [path, dest] of [['/assets/photos/photo-01.webp', 'image'], ['/js/app.js', 'script']]) {
    assert.equal((await raw(path, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': dest, Cookie: session.cookie } })).status, 403, path);
  }
  assert.equal((await raw('/login.html', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' } })).status, 403);
  assert.equal((await raw('/api/state', { headers: { ...navigation, Cookie: session.cookie } })).status, 403);
  const body = JSON.stringify({ state: seed() });
  assert.equal((await raw('/api/state', { method: 'PUT', body, headers: { ...navigation, Origin: f.origin,
    Cookie: session.cookie, 'x-csrf-token': session.csrfToken, 'If-Match': '0',
    'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } })).status, 403);
  assert.equal((await raw('/api/login', { method: 'POST', headers: { ...navigation, Origin: f.origin } })).status, 403);
});
