import { validateBackup } from './schema.js';
import { personalizeState } from './defaults.js';

export { validateBackup, exportBackup, importBackup } from './schema.js';

let csrfToken = '';
let revision = null;

function failure(message, code, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.code = code;
  return error;
}

function authRequired() {
  csrfToken = '';
  revision = null;
  return failure('请先登录，再打开我们的日记。', 'AUTH_REQUIRED');
}

async function requestJSON(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { ...options, credentials: 'same-origin', cache: 'no-store' });
  } catch (cause) {
    throw failure('暂时无法连接日记服务。请检查网络后重试，尚未覆盖任何记录。', 'NETWORK_ERROR', cause);
  }
  if (response.status === 401) throw authRequired();
  if (response.status === 409) throw failure('另一位刚刚更新了日记。请刷新页面查看最新记录，再重新保存；本次修改没有覆盖对方的内容。', 'CONFLICT');
  let data;
  try { data = await response.json(); } catch (cause) {
    throw failure('日记服务返回了无法读取的响应。请刷新后重试。', 'INVALID_RESPONSE', cause);
  }
  if (!response.ok) {
    if (response.status === 403) throw failure('登录校验已失效，请刷新页面后重新操作。', 'CSRF_REQUIRED');
    const message = typeof data?.error === 'string' ? data.error : typeof data?.message === 'string' ? data.message : '日记服务暂时无法完成操作，请稍后重试。';
    throw failure(message, typeof data?.code === 'string' ? data.code : `HTTP_${response.status}`);
  }
  return data;
}

/** Read the authenticated user and a fresh CSRF token from the server session. */
export async function getSession() {
  const data = await requestJSON('/api/session');
  if (!data?.user || typeof data.user.username !== 'string') throw authRequired();
  if (typeof data.csrfToken !== 'string' || !data.csrfToken) throw failure('登录校验信息不完整，请刷新页面后重试。', 'INVALID_RESPONSE');
  csrfToken = data.csrfToken;
  return { user: data.user, csrfToken };
}

/** Read legacy local records without rewriting or deleting the original database. */
async function readLegacyState() {
  if (!globalThis.indexedDB) return undefined;
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open('our-days-journal');
    let missing = false;
    request.onupgradeneeded = () => {
      // Abort a new empty DB rather than create a migration marker in local storage.
      missing = true;
      request.transaction.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => missing ? resolve(null) : reject(request.error);
    request.onblocked = () => reject(new Error('旧日记数据库被其他页面占用'));
  }).catch((cause) => {
    throw failure('无法读取这台设备上的旧日记。请关闭其他本站页面后重试，以免遗漏原有记录。', 'MIGRATION_FAILED', cause);
  });
  if (!database) return undefined;
  try {
    if (!database.objectStoreNames.contains('journal')) return undefined;
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction('journal', 'readonly');
      const request = transaction.objectStore('journal').get('current');
      let result;
      request.onsuccess = () => { result = request.result; };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error || request.error || new Error('旧日记读取被取消'));
      transaction.onerror = () => {};
    });
  } catch (cause) {
    throw failure('旧日记尚未迁移。请先导出原有备份后重试，电脑上的记录仍然保留。', 'MIGRATION_FAILED', cause);
  } finally {
    database.close();
  }
}

/** Load shared records; only a truly empty server may be seeded or migrated. */
export async function loadState(seed) {
  await getSession();
  const data = await requestJSON('/api/state');
  if (!data || !Number.isSafeInteger(data.revision) || data.revision < 0 || !Object.hasOwn(data, 'state')) {
    throw failure('共享日记版本信息不完整，请刷新后重试。', 'INVALID_RESPONSE');
  }
  if (data.state !== null) {
    const clean = validateBackup(data.state);
    revision = data.revision;
    return clean;
  }
  const legacy = await readLegacyState();
  const initial = validateBackup(personalizeState(validateBackup(legacy ?? seed)));
  revision = data.revision;
  return saveState(initial);
}

/** Optimistic concurrency prevents an older tab from overwriting newer records. */
export async function saveState(state) {
  const clean = validateBackup(state);
  if (!csrfToken) throw authRequired();
  if (revision === null) throw failure('请刷新页面载入最新日记后再保存，本次没有覆盖任何记录。', 'STATE_NOT_LOADED');
  const data = await requestJSON('/api/state', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': String(revision), 'x-csrf-token': csrfToken },
    body: JSON.stringify({ state: clean }),
  });
  if (!data || !Number.isSafeInteger(data.revision) || data.revision <= revision) {
    throw failure('服务端未确认新的保存版本，请刷新后检查记录是否已保存。', 'INVALID_RESPONSE');
  }
  const saved = data.state === undefined ? clean : validateBackup(data.state);
  revision = data.revision;
  return saved;
}

/** Upload original bytes; the server handles supported image/video conversions. */
export async function uploadMedia(file) {
  if (!file || typeof file.name !== 'string' || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') {
    throw failure('请选择要上传的照片或视频。', 'INVALID_MEDIA');
  }
  if (!csrfToken) await getSession();
  const data = await requestJSON('/api/media', {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      'x-csrf-token': csrfToken,
    },
    body: file,
  });
  if (typeof data?.src !== 'string' || !/^media\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webp|jpe?g|png|gif|avif|mp4|webm)$/i.test(data.src)) {
    throw failure('服务端未返回有效的媒体地址，请重试上传。', 'INVALID_RESPONSE');
  }
  return data;
}
