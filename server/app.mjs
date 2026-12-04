import { createReadStream, existsSync } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAccounts, preparePrivateDirectory, verifyPassword } from './accounts.mjs';
import { createJournalStore } from './journal.mjs';
import { createMediaService, MEDIA_NAME } from './media.mjs';
import { HttpError, json, readJSON } from './http.mjs';
import { streamJournalArchive } from './archive.mjs';

const runtimeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultRoot = existsSync(resolve(runtimeRoot, 'site', 'index.html')) ? resolve(runtimeRoot, 'site') : runtimeRoot;
const MiB = 1024 * 1024;
const PUBLIC_FILES = new Set(['login.html', 'login.css', 'js/login.js', 'favicon.svg']);
const PRIVATE_FILES = new Set(['index.html', 'styles.css']);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.avif': 'image/avif',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon' };
const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const equal = (left, right) => typeof left === 'string' && typeof right === 'string'
  && Buffer.byteLength(left) === Buffer.byteLength(right) && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const samePath = (left, right) => process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
function within(parent, path) {
  const child = relative(parent, path);
  return child !== '' && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`);
}

export function parseRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || size === 0) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return false;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

export async function createJournalServer({ rootDir = process.env.SITE_DIR || defaultRoot, privateDir = process.env.PRIVATE_DIR || resolve(runtimeRoot, '.private'),
  publicOrigin = process.env.PUBLIC_ORIGIN || '', secureCookie = process.env.COOKIE_SECURE === 'true',
  sessionTTL = 7 * 24 * 60 * 60 * 1000, rateLimit = {}, jsonLimit = 150 * MiB, mediaOptions = {} } = {}) {
  rootDir = await realpath(rootDir);
  privateDir = await preparePrivateDirectory(privateDir);
  const accounts = await loadAccounts(privateDir);
  const journal = await createJournalStore(privateDir);
  const media = await createMediaService({ rootDir: runtimeRoot, privateDir, ...mediaOptions });
  if (publicOrigin) {
    const parsed = new URL(publicOrigin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('PUBLIC_ORIGIN 必须是完整站点来源，例如 https://diary.example.com。');
    }
    publicOrigin = parsed.origin;
    if (parsed.protocol === 'https:') secureCookie = true;
  }
  const cookieName = 'journal_session';
  const sessions = new Map();
  const failures = new Map();
  const maxFailures = rateLimit.maxFailures ?? 5;
  const windowMs = rateLimit.windowMs ?? 15 * 60 * 1000;
  const cookie = (token, maxAge = Math.floor(sessionTTL / 1000)) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`;

  function getSession(request) {
    const raw = (request.headers.cookie || '').split(';').map((entry) => entry.trim()).find((entry) => entry.startsWith(`${cookieName}=`));
    const token = raw?.slice(cookieName.length + 1);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const key = hashToken(token);
    const session = sessions.get(key);
    if (!session) return null;
    if (session.expires <= Date.now()) { sessions.delete(key); return null; }
    return { ...session, key };
  }

  function originFor(request) {
    if (publicOrigin) return publicOrigin;
    const host = request.headers.host || '';
    if (!/^[a-z0-9.:[\]-]+$/i.test(host)) throw new HttpError(400, '站点地址无效。', 'INVALID_HOST');
    return new URL(`${secureCookie ? 'https' : 'http'}://${host}`).origin;
  }
  function checkOrigin(request, required = false) {
    if (request.headers['sec-fetch-site'] === 'cross-site'
      || (request.headers.origin && request.headers.origin !== originFor(request))
      || (required && !request.headers.origin)) throw new HttpError(403, '请从本站页面发起操作。', 'ORIGIN_REJECTED');
  }
  function requireSession(session) {
    if (!session) throw new HttpError(401, '请先登录。', 'AUTH_REQUIRED');
  }
  function checkChange(request, session) {
    requireSession(session);
    checkOrigin(request, true);
    if (!equal(request.headers['x-csrf-token'], session.csrfToken)) throw new HttpError(403, '登录校验已失效，请刷新后重试。', 'CSRF_REJECTED');
  }

  async function staticFile(request, response, pathname, session) {
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    const publicFile = PUBLIC_FILES.has(name);
    const inMedia = name.startsWith('media/') && MEDIA_NAME.test(name.slice(6));
    const privateFile = PRIVATE_FILES.has(name) || (name.startsWith('js/') && /^js\/[a-z0-9-]+\.js$/i.test(name))
      || (name.startsWith('assets/') && name.split('/').every((part) => part && !part.startsWith('.'))) || inMedia;
    if (!publicFile && !privateFile) throw new HttpError(404, '未找到这个页面。', 'NOT_FOUND');
    if (!publicFile && !session) {
      if (name === 'index.html') { response.writeHead(302, { Location: '/login.html' }); response.end(); return; }
      throw new HttpError(401, '请先登录。', 'AUTH_REQUIRED');
    }
    const base = inMedia ? media.mediaDir : rootDir;
    const candidate = resolve(base, inMedia ? name.slice(6) : name);
    if (!within(base, candidate)) throw new HttpError(403, '无法访问这个位置。', 'FORBIDDEN_PATH');
    let canonical;
    let metadata;
    try {
      canonical = await realpath(candidate);
      if (!samePath(canonical, candidate) || !within(base, canonical) || (await lstat(candidate)).isSymbolicLink()) {
        throw new HttpError(403, '无法访问这个位置。', 'FORBIDDEN_PATH');
      }
      if (!inMedia && (samePath(canonical, privateDir) || within(privateDir, canonical))) {
        throw new HttpError(403, '无法访问私有数据目录。', 'FORBIDDEN_PATH');
      }
      metadata = await stat(canonical);
      if (!metadata.isFile()) throw new HttpError(404, '未找到文件。', 'NOT_FOUND');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new HttpError(404, '未找到文件。', 'NOT_FOUND');
      throw error;
    }
    const range = parseRange(request.headers.range, metadata.size);
    if (range === false) {
      response.writeHead(416, { 'Content-Range': `bytes */${metadata.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': '0' });
      response.end(); return;
    }
    const headers = { 'Content-Type': MIME[extname(canonical).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes', 'Content-Length': range ? range.end - range.start + 1 : metadata.size };
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${metadata.size}`;
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === 'HEAD') { response.end(); return; }
    const stream = createReadStream(canonical, range || {});
    stream.once('error', () => response.destroy());
    response.once('close', () => stream.destroy());
    stream.pipe(response);
  }

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store, private');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      let pathname;
      try { pathname = decodeURIComponent((request.url || '/').split('?')[0]); }
      catch { throw new HttpError(400, '网址编码无效。', 'INVALID_PATH'); }
      if (!pathname.startsWith('/') || /[\\\0]/.test(pathname)) throw new HttpError(400, '网址格式无效。', 'INVALID_PATH');
      const segments = pathname.slice(1).split('/');
      if (pathname !== '/' && segments.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) throw new HttpError(403, '无法访问这个位置。', 'FORBIDDEN_PATH');
      const session = getSession(request);
      const method = request.method || 'GET';
      if (pathname.startsWith('/api/')) {
        checkOrigin(request);
        if (pathname === '/api/login') {
          if (method !== 'POST') throw new HttpError(405, '请使用 POST 登录。', 'METHOD_NOT_ALLOWED');
          checkOrigin(request, true);
          const body = await readJSON(request, 4096);
          const username = typeof body.username === 'string' ? body.username.slice(0, 64) : '';
          const password = typeof body.password === 'string' && body.password.length <= 1024 ? body.password : '';
          const now = Date.now();
          for (const [key, entry] of failures) if (entry.until <= now) failures.delete(key);
          const keys = [`ip:${request.socket.remoteAddress}`, `user:${username}`];
          const locked = keys.map((key) => failures.get(key)).find((entry) => entry && entry.count + entry.pending >= maxFailures);
          if (locked) throw new HttpError(429, '尝试次数较多，请稍后再登录。', 'LOGIN_RATE_LIMITED', { retryAfter: Math.ceil((locked.until - now) / 1000) });
          const reservations = keys.map((key) => {
            const entry = failures.get(key) || { count: 0, pending: 0, until: now + windowMs };
            entry.pending += 1;
            failures.set(key, entry);
            return entry;
          });
          let verified;
          try { verified = await verifyPassword(accounts, username, password); }
          finally { for (const entry of reservations) entry.pending -= 1; }
          if (!verified) {
            for (const entry of reservations) entry.count += 1;
            while (failures.size > 10_000) failures.delete(failures.keys().next().value);
            throw new HttpError(401, '账号或密码不正确。', 'INVALID_CREDENTIALS');
          }
          if (session) sessions.delete(session.key);
          for (const [key, value] of sessions) if (value.expires <= now) sessions.delete(key);
          if (sessions.size >= 1000) throw new HttpError(503, '当前登录会话较多，请稍后重试。', 'SESSION_LIMIT');
          const token = randomBytes(32).toString('base64url');
          const next = { username, csrfToken: randomBytes(32).toString('base64url'), expires: now + sessionTTL };
          sessions.set(hashToken(token), next);
          json(response, 200, { user: { username }, csrfToken: next.csrfToken }, { 'Set-Cookie': cookie(token) });
          return;
        }
        requireSession(session);
        if (pathname === '/api/session' && method === 'GET') {
          json(response, 200, { user: { username: session.username }, csrfToken: session.csrfToken });
        } else if (pathname === '/api/logout' && method === 'POST') {
          checkChange(request, session); request.resume(); sessions.delete(session.key);
          json(response, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
        } else if (pathname === '/api/backup-archive' && method === 'GET') {
          const current = journal.read();
          if (!current.state) throw new HttpError(400, '日记还是空的，请先添加一些回忆。', 'EMPTY_JOURNAL');
          await streamJournalArchive(request, response, { state: current.state, rootDir, privateDir, mediaDir: media.mediaDir });
        } else if (pathname === '/api/state' && method === 'GET') {
          json(response, 200, journal.read());
        } else if (pathname === '/api/state' && method === 'PUT') {
          checkChange(request, session);
          const match = /^(?:"(\d+)"|(\d+))$/.exec(request.headers['if-match'] || '');
          const expected = match ? Number(match[1] ?? match[2]) : NaN;
          if (!Number.isSafeInteger(expected) || expected < 0) throw new HttpError(428, '保存时需要有效的日记版本。', 'REVISION_REQUIRED');
          const body = await readJSON(request, jsonLimit);
          json(response, 200, await journal.update(body.state, expected));
        } else if (pathname === '/api/media' && method === 'POST') {
          checkChange(request, session);
          json(response, 201, await media.ingest(request));
        } else if (['/api/session', '/api/logout', '/api/state', '/api/media'].includes(pathname)) {
          throw new HttpError(405, '这个接口不支持此操作。', 'METHOD_NOT_ALLOWED');
        } else throw new HttpError(404, '未找到接口。', 'NOT_FOUND');
      } else {
        // Follow ordinary links from mail or another site into the login document.
        // API calls and embedded images/scripts keep the stricter origin checks.
        const documentNavigation = ['GET', 'HEAD'].includes(method)
          && request.headers['sec-fetch-mode'] === 'navigate'
          && request.headers['sec-fetch-dest'] === 'document';
        if (!documentNavigation) checkOrigin(request);
        if (!['GET', 'HEAD'].includes(method)) throw new HttpError(405, '这个资源只支持读取。', 'METHOD_NOT_ALLOWED');
        await staticFile(request, response, pathname, session);
      }
    } catch (error) {
      request.resume();
      if (response.headersSent) { response.destroy(); return; }
      if (error instanceof HttpError) {
        if (error.status === 429 && error.extra.retryAfter) response.setHeader('Retry-After', String(error.extra.retryAfter));
        json(response, error.status, { error: error.message, code: error.code, ...error.extra });
      } else {
        console.error('日记服务请求失败：', error.message);
        json(response, 500, { error: '服务暂时无法完成操作，请稍后重试。', code: 'INTERNAL_ERROR' });
      }
    }
  });
  server.requestTimeout = 120_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 100;
  server.once('close', () => { sessions.clear(); failures.clear(); media.close(); });
  return server;
}
