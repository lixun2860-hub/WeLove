import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rm, stat, unlink } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { archiveReferences } from '../server/archive.mjs';
import { atomicJSON } from '../server/http.mjs';
import { preparePrivateDirectory } from '../server/accounts.mjs';
import { sniffMedia } from '../server/media.mjs';

const { validateBackup } = await import(existsSync(new URL('../site/js/schema.js', import.meta.url))
  ? '../site/js/schema.js' : '../js/schema.js');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const within = (base, path) => { const child = relative(base, path); return child && !isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`); };
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

function run(executable, args, timeoutMs = 120_000) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let failure = '';
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('恢复工具处理超时。')); }, timeoutMs);
    child.stdout.on('data', (buffer) => { output += buffer.toString('utf8'); if (output.length > 65536) child.kill('SIGKILL'); });
    child.stderr.on('data', (buffer) => { if (failure.length < 8192) failure += buffer.toString('utf8'); });
    child.once('error', (error) => { clearTimeout(timeout); reject(error); });
    child.once('close', (code) => { clearTimeout(timeout); code === 0 ? resolvePromise(output.trim()) : reject(new Error(failure.trim() || `恢复工具退出：${code}`)); });
  });
}

function rejectUnknownFields(original, clean, path = 'journal') {
  if (!original || typeof original !== 'object') return;
  if (Array.isArray(original)) { original.forEach((value, index) => rejectUnknownFields(value, clean[index], `${path}[${index}]`)); return; }
  for (const key of Object.keys(original)) {
    if (!Object.hasOwn(clean, key)) throw new Error(`${path} 包含当前版本不支持的字段：${key}`);
    rejectUnknownFields(original[key], clean[key], `${path}.${key}`);
  }
}

async function safeDirectory(path) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if ((await lstat(path)).isSymbolicLink() || !samePath(await realpath(path), path)) throw new Error('恢复目录不能是符号链接或目录联接。');
}

async function mediaSignature(path) {
  const handle = await open(path, 'r');
  try {
    const prefix = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    return sniffMedia(prefix.subarray(0, bytesRead));
  } finally { await handle.close(); }
}

async function copyMedia(source, destination, extension, python) {
  const signature = await mediaSignature(source);
  const expected = extension === '.mp4' || extension === '.webm' ? 'video' : 'image';
  if (!signature || signature.kind !== expected) throw new Error('备份媒体内容与文件类型不符，未恢复日记。');
  if (['.webp', '.mp4'].includes(extension)) {
    if (signature.type !== (extension === '.webp' ? 'image/webp' : 'video/mp4')) throw new Error('备份媒体文件类型不匹配。');
    await copyFile(source, destination, constants.COPYFILE_EXCL);
    return;
  }
  if (expected === 'image') {
    const program = "from PIL import Image,ImageOps; import sys; im=ImageOps.exif_transpose(Image.open(sys.argv[1])); im=im.convert('RGBA' if 'A' in im.getbands() else 'RGB'); im.save(sys.argv[2],format='WEBP',quality=90,exif=b'')";
    await run(python, ['-c', program, source, destination]);
  } else {
    let ffmpeg = process.env.FFMPEG_PATH;
    if (!ffmpeg) {
      try { await run('ffmpeg', ['-version'], 10000); ffmpeg = 'ffmpeg'; }
      catch { ffmpeg = await run(python, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())']); }
    }
    await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-f', 'matroska,webm', '-i', source,
      '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '2',
      '-c:a', 'aac', '-movflags', '+faststart', '-map_metadata', '-1', '-map_chapters', '-1', destination]);
  }
}

/** Offline restore. Caller must stop ALL journal processes before apply; dry-run never changes records. */
export async function restoreArchive({ archivePath, privateDir = resolve(root, '.private'), apply = false, serverStopped = false,
  python = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3') } = {}) {
  if (!archivePath) throw new Error('请使用 --archive 指定 ZIP 备份文件。');
  if (apply && !serverStopped) throw new Error('请先停止所有日记服务，再显式使用 --server-stopped。正在运行的服务不能离线恢复。');
  const archive = resolve(archivePath);
  if ((await lstat(archive)).isSymbolicLink() || !(await stat(archive)).isFile()) throw new Error('备份必须是普通 ZIP 文件，不能使用符号链接。');
  const directory = await preparePrivateDirectory(privateDir);
  const staging = await mkdtemp(join(directory, '.restore-'));
  const created = [];
  let committed = false;
  try {
    const extracted = JSON.parse(await run(python, [join(root, 'scripts', 'restore-archive.py'), '--archive', archive, '--staging', staging]));
    const raw = JSON.parse(await readFile(join(staging, 'journal.json'), 'utf8'));
    const state = validateBackup(raw);
    rejectUnknownFields(raw, state);
    const references = archiveReferences(state);
    for (const reference of references) {
      const path = resolve(staging, reference);
      if (!within(staging, path) || !(await lstat(path)).isFile() || !samePath(await realpath(path), path)) throw new Error('ZIP 缺少日记引用的媒体，或媒体路径不安全。');
      const signature = await mediaSignature(path);
      if (!signature) throw new Error('ZIP 中有无法识别的媒体文件。');
    }
    const report = { dryRun: !apply, photos: state.photos.length, moments: state.moments.length,
      livePhotos: state.photos.filter((photo) => photo.liveVideo).length, mediaFiles: references.length, archiveEntries: extracted.entries, archiveBytes: extracted.bytes };
    if (!apply) return report;
    const journalPath = join(directory, 'journal.json');
    let before;
    let current = { revision: 0 };
    try {
      if ((await lstat(journalPath)).isSymbolicLink()) throw new Error('现有日记文件不能是符号链接。');
      before = await readFile(journalPath);
      current = JSON.parse(before.toString('utf8'));
      if (!Number.isSafeInteger(current.revision) || current.revision < 0 || current.revision >= Number.MAX_SAFE_INTEGER) throw new Error('现有日记版本不正确。');
      validateBackup(current.state);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const mediaDir = join(directory, 'media');
    await safeDirectory(mediaDir);
    const replacements = new Map();
    for (const reference of references) {
      const extension = extname(reference).toLowerCase();
      const targetExtension = extension === '.mp4' || extension === '.webm' ? '.mp4' : '.webp';
      const name = `${randomUUID()}${targetExtension}`;
      const destination = join(mediaDir, name);
      created.push(destination);
      await copyMedia(resolve(staging, reference), destination, extension, python);
      replacements.set(reference, `media/${name}`);
    }
    state.photos.forEach((photo) => {
      for (const field of ['src', 'thumbnail', 'liveVideo']) if (replacements.has(photo[field])) photo[field] = replacements.get(photo[field]);
    });
    state.moments.forEach((moment) => { moment.photos = moment.photos.map((src) => replacements.get(src) || src); });
    const clean = validateBackup(state);
    // Detect a running service that wrote during the offline restore, before replacing its state.
    let latest;
    try { latest = await readFile(journalPath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if ((before === undefined) !== (latest === undefined) || (before && hash(before) !== hash(latest))) throw new Error('恢复期间日记发生了变化。请停止全部服务后重试，原日记未覆盖。');
    const backups = join(directory, 'backups');
    await safeDirectory(backups);
    let previousBackup = null;
    if (before) {
      previousBackup = join(backups, `restore-before-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.json`);
      await copyFile(journalPath, previousBackup, constants.COPYFILE_EXCL);
    }
    await atomicJSON(journalPath, { state: clean, revision: current.revision + 1 });
    committed = true;
    return { ...report, revision: current.revision + 1, previousBackup, accountsUnchanged: true, oldMediaPreserved: true };
  } finally {
    if (!committed) await Promise.all(created.map((path) => unlink(path).catch(() => {})));
    const target = resolve(staging);
    if (!within(directory, target) || dirname(target) !== directory || !target.split(sep).at(-1).startsWith('.restore-')) throw new Error('拒绝清理范围不符的恢复暂存目录。');
    await rm(target, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('仅校验：node scripts/restore-archive.mjs --archive 备份.zip --private-dir .private --dry-run\n恢复：先停止全部日记服务，再加 --apply --server-stopped。账户文件不变，旧日记和媒体保留。');
    return;
  }
  const value = (flag) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : undefined; };
  const allowed = new Set(['--archive', '--private-dir', '--apply', '--dry-run', '--server-stopped']);
  for (let index = 0; index < args.length; index++) {
    if (!allowed.has(args[index])) throw new Error(`不支持的参数：${args[index]}`);
    if (['--archive', '--private-dir'].includes(args[index])) {
      if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`缺少 ${args[index]} 的参数。`);
      index++;
    }
  }
  if (args.includes('--apply') && args.includes('--dry-run')) throw new Error('--apply 与 --dry-run 不能同时使用。');
  console.log(JSON.stringify(await restoreArchive({ archivePath: value('--archive'), privateDir: value('--private-dir') || resolve(root, '.private'),
    apply: args.includes('--apply'), serverStopped: args.includes('--server-stopped') }), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
