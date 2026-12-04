import { createReadStream, existsSync } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { HttpError } from './http.mjs';

const { validateBackup } = await import(existsSync(new URL('../site/js/schema.js', import.meta.url))
  ? '../site/js/schema.js' : '../js/schema.js');

export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_ARCHIVE_ENTRIES = 30_000;
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const ASSET = /^assets\/(?:photos\/[a-z0-9][a-z0-9._-]{0,160}\.(?:webp|jpe?g|png)|live\/[a-z0-9][a-z0-9._-]{0,160}\.mp4)$/i;
const MEDIA = new RegExp(`^media/${UUID}\\.(?:webp|jpe?g|png|gif|avif|mp4|webm)$`, 'i');
const crcTable = Uint32Array.from({ length: 256 }, (_, number) => {
  let value = number;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const within = (base, target) => {
  const child = relative(base, target);
  return child && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`);
};

/** Only schema-approved, referenced media are eligible. Data URLs stay in journal.json. */
export function archiveReferences(state) {
  const references = new Set();
  const include = (src) => {
    if (!src || src.startsWith('data:')) return;
    if ((!ASSET.test(src) && !MEDIA.test(src)) || src.includes('..')) {
      throw new HttpError(400, '备份包含不支持的媒体地址。', 'INVALID_ARCHIVE_SOURCE');
    }
    references.add(src);
  };
  state.photos.forEach((photo) => { include(photo.src); include(photo.thumbnail); include(photo.liveVideo); });
  state.moments.forEach((moment) => moment.photos.forEach(include));
  return [...references].sort();
}

async function prepareEntries(state, { rootDir, privateDir, mediaDir }) {
  const clean = validateBackup(state);
  const root = await realpath(rootDir);
  const privateRoot = await realpath(privateDir);
  const requestedMediaRoot = resolve(mediaDir || resolve(privateRoot, 'media'));
  const mediaRoot = await realpath(requestedMediaRoot);
  if (!samePath(requestedMediaRoot, mediaRoot) || (await lstat(requestedMediaRoot)).isSymbolicLink()
    || !within(privateRoot, mediaRoot)) {
    throw new HttpError(400, '媒体目录必须位于私有目录中，不能是符号链接。', 'INVALID_ARCHIVE_SOURCE');
  }
  const journal = Buffer.from(JSON.stringify(clean), 'utf8');
  const entries = [{ name: 'journal.json', data: journal, size: journal.length }];
  let total = journal.length;
  for (const name of archiveReferences(clean)) {
    const base = name.startsWith('media/') ? mediaRoot : root;
    const candidate = resolve(base, name.startsWith('media/') ? name.slice(6) : name);
    if (!within(base, candidate)) throw new HttpError(400, '媒体路径超出备份范围。', 'INVALID_ARCHIVE_SOURCE');
    try {
      const canonical = await realpath(candidate);
      const metadata = await lstat(candidate);
      if (!samePath(canonical, candidate) || !within(base, canonical) || metadata.isSymbolicLink() || !metadata.isFile()) {
        throw new HttpError(400, '备份不能读取目录、符号链接或项目外文件。', 'INVALID_ARCHIVE_SOURCE');
      }
      if (!name.startsWith('media/') && (samePath(canonical, privateRoot) || within(privateRoot, canonical))) {
        throw new HttpError(400, '私有运行文件不能作为相册素材打包。', 'INVALID_ARCHIVE_SOURCE');
      }
      total += metadata.size;
      if (!Number.isSafeInteger(metadata.size) || total > MAX_ARCHIVE_BYTES) throw new HttpError(413, '媒体库超过当前 ZIP 备份的 2 GB 上限。', 'ARCHIVE_TOO_LARGE');
      entries.push({ name, path: canonical, size: metadata.size });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) throw new HttpError(409, '有一份照片或 Live 短片暂时无法读取，备份未生成。', 'ARCHIVE_MEDIA_MISSING');
      throw error;
    }
  }
  if (entries.length > MAX_ARCHIVE_ENTRIES) throw new HttpError(413, '备份文件数量超过 30000 条上限。', 'ARCHIVE_TOO_MANY_FILES');
  return entries;
}

function dosTime(date) {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  return { time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate() };
}

function write(response, chunk) {
  if (response.destroyed || response.writableEnded) return Promise.reject(new Error('备份下载已取消。'));
  if (response.write(chunk)) return Promise.resolve();
  return new Promise((resolvePromise, reject) => {
    const clear = () => { response.off('drain', done); response.off('error', fail); response.off('close', closed); };
    const done = () => { clear(); resolvePromise(); };
    const fail = (error) => { clear(); reject(error); };
    const closed = () => fail(new Error('备份下载已取消。'));
    response.once('drain', done).once('error', fail).once('close', closed);
  });
}

/** Caller MUST authenticate before invoking. No credentials or temporary ZIP are created. */
export async function streamJournalArchive(request, response, options) {
  // Validate and preflight every reference before sending a successful HTTP status.
  const entries = await prepareEntries(options.state, options);
  const now = new Date();
  const timestamp = dosTime(now);
  const controller = new AbortController();
  const abort = () => { if (!response.writableEnded) controller.abort(); };
  request.once('aborted', abort);
  response.once('close', abort);
  response.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store, private',
    'Content-Disposition': `attachment; filename="our-little-days-${now.toISOString().slice(0, 10)}.zip"`,
    'X-Content-Type-Options': 'nosniff' });
  let offset = 0;
  const central = [];
  const emit = async (buffer) => { await write(response, buffer); offset += buffer.length; };
  try {
    for (const entry of entries) {
      if (controller.signal.aborted) throw new Error('备份下载已取消。');
      const name = Buffer.from(entry.name, 'utf8');
      const start = offset;
      const header = Buffer.alloc(30);
      header.writeUInt32LE(0x04034b50, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(0x0808, 6); // UTF-8 names, CRC/size in a following descriptor.
      header.writeUInt16LE(timestamp.time, 10);
      header.writeUInt16LE(timestamp.date, 12);
      header.writeUInt16LE(name.length, 26);
      await emit(header);
      await emit(name);
      let crc = 0xffffffff;
      let size = 0;
      const chunks = entry.data ? [entry.data] : createReadStream(entry.path, { signal: controller.signal });
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > entry.size) throw new Error('媒体在备份期间发生了变化，请重新下载。');
        for (const byte of chunk) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
        await emit(chunk);
      }
      if (size !== entry.size) throw new Error('媒体在备份期间发生了变化，请重新下载。');
      crc = (crc ^ 0xffffffff) >>> 0;
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(size, 8);
      descriptor.writeUInt32LE(size, 12);
      await emit(descriptor);
      const directory = Buffer.alloc(46);
      directory.writeUInt32LE(0x02014b50, 0);
      directory.writeUInt16LE(20, 4);
      directory.writeUInt16LE(20, 6);
      directory.writeUInt16LE(0x0808, 8);
      directory.writeUInt16LE(timestamp.time, 12);
      directory.writeUInt16LE(timestamp.date, 14);
      directory.writeUInt32LE(crc, 16);
      directory.writeUInt32LE(size, 20);
      directory.writeUInt32LE(size, 24);
      directory.writeUInt16LE(name.length, 28);
      directory.writeUInt32LE(start, 42);
      central.push(directory, name);
    }
    const centralOffset = offset;
    for (const chunk of central) await emit(chunk);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(offset - centralOffset, 12);
    end.writeUInt32LE(centralOffset, 16);
    await emit(end);
    response.end();
  } finally {
    request.off('aborted', abort);
    response.off('close', abort);
    controller.abort();
  }
}
