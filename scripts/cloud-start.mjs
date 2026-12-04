import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { lstat, readFile, open, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initializeAccounts, loadAccounts, preparePrivateDirectory } from '../server/accounts.mjs';
import { createJournalServer } from '../server/app.mjs';
import { MAX_ARCHIVE_BYTES } from '../server/archive.mjs';
import { restoreArchive } from './restore-archive.mjs';
import { validateBackup } from '../js/schema.js';

const SECRET_KEYS = ['JOURNAL_INITIAL_PASSWORD', 'JOURNAL_BOOTSTRAP_URL', 'JOURNAL_BOOTSTRAP_SHA256'];
const within = (base, path) => {
  const child = relative(base, path);
  return child && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`);
};

async function exists(path) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('云端账户或日记必须是普通文件。');
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function httpsURL(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('初始化备份需要有效的 HTTPS 下载地址。'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('初始化备份只允许 HTTPS 下载地址。');
  return url;
}

/** Stream only the signed archive, validating every redirect without logging its URL. */
async function downloadArchive(value, destination, expected, fetchImpl, maxBytes) {
  let url = httpsURL(value);
  let response;
  const signal = AbortSignal.timeout(10 * 60 * 1000);
  for (let redirects = 0; redirects <= 5; redirects++) {
    try { response = await fetchImpl(url.href, { redirect: 'manual', signal }); }
    catch { throw new Error('无法下载初始化备份，请检查临时下载授权及网络。'); }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      if (redirects === 5 || !response.headers.get('location')) throw new Error('初始化备份重定向次数过多或地址无效。');
      try { url = httpsURL(new URL(response.headers.get('location'), url).href); }
      catch { throw new Error('初始化备份重定向必须保持 HTTPS。'); }
      continue;
    }
    break;
  }
  if (!response?.ok || !response.body) throw new Error('初始化备份下载授权已失效或文件无法读取。');
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    await response.body.cancel().catch(() => {});
    throw new Error('初始化备份超过允许大小。');
  }
  const handle = await open(destination, 'wx', 0o600);
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw new Error('初始化备份超过允许大小。');
      hash.update(chunk);
      await handle.writeFile(chunk);
    }
  } catch (error) {
    if (error.message === '初始化备份超过允许大小。') throw error;
    throw new Error('初始化备份下载中断，请重新部署后重试。');
  } finally { await handle.close(); }
  const actual = hash.digest();
  if (bytes === 0 || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) throw new Error('初始化备份 SHA-256 不匹配，未恢复日记。');
  return bytes;
}

/** Prepare a single disk-backed process before accepting any public requests. */
export async function prepareCloudRuntime({ env = process.env, fetchImpl = globalThis.fetch,
  restoreArchiveImpl = restoreArchive, initializeAccountsImpl = initializeAccounts,
  loadAccountsImpl = loadAccounts, maxBootstrapBytes = MAX_ARCHIVE_BYTES } = {}) {
  const password = env.JOURNAL_INITIAL_PASSWORD;
  const bootstrapURL = env.JOURNAL_BOOTSTRAP_URL;
  const expectedHash = env.JOURNAL_BOOTSTRAP_SHA256;
  // Restore/conversion subprocesses inherit process.env, so consume secrets first.
  for (const key of SECRET_KEYS) delete env[key];

  const port = Number(env.PORT || 10000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT 必须是 1024–65535 的整数。');
  const production = (env.NODE_ENV || 'production') === 'production';
  let publicOrigin;
  try {
    const origin = new URL(env.PUBLIC_ORIGIN || env.RENDER_EXTERNAL_URL || '');
    if (!['http:', 'https:'].includes(origin.protocol) || (production && origin.protocol !== 'https:')
      || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new Error();
    publicOrigin = origin.origin;
  } catch { throw new Error('请设置 PUBLIC_ORIGIN 或平台 RENDER_EXTERNAL_URL 为完整 HTTPS 站点来源。'); }
  const privateDir = await preparePrivateDirectory(env.PRIVATE_DIR || '/var/data/private');
  const accountsFile = resolve(privateDir, 'accounts.json');
  const journalFile = resolve(privateDir, 'journal.json');
  const hasJournal = await exists(journalFile);
  if (!hasJournal && (!bootstrapURL || !/^[a-f0-9]{64}$/i.test(expectedHash || ''))) {
    throw new Error('私有数据盘尚未导入日记，请设置初始化备份下载地址与 SHA-256；不会创建空样例替代真实相册。');
  }
  if (!hasJournal) httpsURL(bootstrapURL);
  let accountsInitialized = false;
  if (!await exists(accountsFile)) {
    await initializeAccountsImpl(privateDir, password);
    accountsInitialized = true;
  }
  await loadAccountsImpl(privateDir);
  let restored = false;
  if (!hasJournal) {
    const temporary = resolve(privateDir, `.bootstrap-${randomUUID()}.zip`);
    if (!within(privateDir, temporary) || dirname(temporary) !== privateDir) throw new Error('初始化临时文件超出私有目录。');
    try {
      await downloadArchive(bootstrapURL, temporary, expectedHash.toLowerCase(), fetchImpl, maxBootstrapBytes);
      await restoreArchiveImpl({ archivePath: temporary, privateDir, apply: true, serverStopped: true });
      if (!await exists(journalFile)) throw new Error('初始化恢复尚未生成有效日记。');
      restored = true;
    } finally {
      // This exact absolute file was checked above; never recursively remove a data path.
      await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  try {
    const stored = JSON.parse(await readFile(journalFile, 'utf8'));
    if (!Number.isSafeInteger(stored.revision) || stored.revision < 0) throw new Error();
    validateBackup(stored.state);
  } catch { throw new Error('私有日记无效或无法读取，未启动网站；现有文件没有被重置。'); }
  return { privateDir, publicOrigin, port, host: env.HOST || '0.0.0.0', accountsInitialized, restored };
}

async function main() {
  const runtime = await prepareCloudRuntime();
  const server = await createJournalServer({ privateDir: runtime.privateDir, publicOrigin: runtime.publicOrigin,
    secureCookie: true, mediaOptions: { maxConcurrent: 1 } });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(runtime.port, runtime.host, resolvePromise);
  });
  console.log(`WeLove 私有网站已启动，端口 ${runtime.port}。`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
