import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { lstat, mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { HttpError, readBody } from './http.mjs';

const MiB = 1024 * 1024;
export const MEDIA_NAME = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(?:webp|mp4)$/i;

export function sniffMedia(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { kind: 'image', type: 'image/jpeg' };
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { kind: 'image', type: 'image/png' };
  if (/^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('ascii'))) return { kind: 'image', type: 'image/gif' };
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return { kind: 'image', type: 'image/webp' };
  if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return { kind: 'video', type: 'video/webm' };
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const boxSize = bytes.readUInt32BE(0);
    if (boxSize < 16 || boxSize > bytes.length) return null;
    const brands = [];
    for (let offset = 8; offset + 4 <= Math.min(boxSize, 128); offset += 4) {
      if (offset !== 12) brands.push(bytes.subarray(offset, offset + 4).toString('ascii'));
    }
    if (brands.some((brand) => ['avif', 'avis'].includes(brand))) return { kind: 'image', type: 'image/avif' };
    if (brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand))) return { kind: 'image', type: 'image/heic' };
    if (brands.includes('qt  ')) return { kind: 'video', type: 'video/quicktime' };
    if (brands.some((brand) => ['isom', 'iso2', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'dash'].includes(brand))) return { kind: 'video', type: 'video/mp4' };
  }
  return null;
}

export async function createMediaService({ rootDir, privateDir, python = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3'),
  ffmpeg = process.env.FFMPEG_PATH, timeoutMs = 90_000, maxConcurrent = 2,
  imageLimit = 20 * MiB, videoLimit = 80 * MiB } = {}) {
  const mediaDir = join(privateDir, 'media');
  const temporaryDir = join(privateDir, 'tmp');
  for (const directory of [mediaDir, temporaryDir]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('媒体目录不能使用符号链接。');
  }
  const children = new Set();
  let active = 0;
  let closed = false;
  let resolvedFFmpeg;

  function run(executable, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, { shell: false, windowsHide: true, cwd: temporaryDir,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
      children.add(child);
      let stdout = '';
      let stderr = '';
      let settled = false;
      let forcedError;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        children.delete(child);
        error ? reject(error) : resolve(stdout.trim());
      };
      const timer = setTimeout(() => {
        forcedError = new HttpError(422, '媒体转换超时，请尝试较短的视频或较小的照片。', 'MEDIA_TIMEOUT');
        child.kill('SIGKILL');
      }, timeoutMs);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > 65536) { forcedError = new Error('转换程序输出超过限制。'); child.kill('SIGKILL'); }
      });
      child.stderr.on('data', (chunk) => { if (stderr.length < 32768) stderr += chunk.toString('utf8'); });
      child.once('error', finish);
      child.once('close', (code) => finish(forcedError || (code === 0 ? undefined : new Error(`转换程序退出 (${code}): ${stderr.slice(-800)}`))));
    });
  }

  async function locateFFmpeg() {
    if (resolvedFFmpeg) return resolvedFFmpeg;
    if (ffmpeg) {
      await run(ffmpeg, ['-version']);
      resolvedFFmpeg = ffmpeg;
      return ffmpeg;
    }
    try {
      await run('ffmpeg', ['-version']);
      resolvedFFmpeg = 'ffmpeg';
    } catch {
      const path = await run(python, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())']);
      if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('无法定位 FFmpeg。');
      resolvedFFmpeg = path;
    }
    return resolvedFFmpeg;
  }

  return {
    mediaDir,
    close() { closed = true; for (const child of children) child.kill('SIGKILL'); },
    async ingest(request) {
      if (closed || active >= maxConcurrent) {
        request.resume();
        throw new HttpError(429, '正在处理其他照片或视频，请稍等片刻再上传。', 'MEDIA_BUSY');
      }
      active += 1;
      const id = randomUUID();
      const input = join(temporaryDir, `${id}.upload`);
      let converted;
      try {
        const declared = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const allowed = ['application/octet-stream', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
          'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence', 'video/mp4', 'video/webm', 'video/quicktime'];
        if (!allowed.includes(declared)) {
          request.resume();
          throw new HttpError(415, '请选择 JPG、PNG、WebP、HEIC 照片，或 MP4、MOV、WebM 视频。', 'UNSUPPORTED_MEDIA');
        }
        const bytes = await readBody(request, declared.startsWith('image/') ? imageLimit : videoLimit);
        const actual = sniffMedia(bytes);
        if (!actual || (declared.startsWith('image/') && actual.kind !== 'image')
          || (declared.startsWith('video/') && actual.kind !== 'video')) {
          throw new HttpError(415, '文件内容不是支持的照片或视频，请检查文件后重试。', 'INVALID_MEDIA_SIGNATURE');
        }
        if (bytes.length > (actual.kind === 'image' ? imageLimit : videoLimit)) {
          throw new HttpError(413, actual.kind === 'image' ? '照片不能超过 20 MB。' : '视频不能超过 80 MB。', 'MEDIA_TOO_LARGE');
        }
        let name = request.headers['x-file-name'] || '我们的回忆';
        try { name = decodeURIComponent(name); } catch { name = '我们的回忆'; }
        name = name.replace(/[\x00-\x1f\x7f\\/]/g, '').slice(0, 240);
        await writeFile(input, bytes, { flag: 'wx', mode: 0o600 });
        converted = join(temporaryDir, `${id}.${actual.kind === 'image' ? 'webp' : 'mp4'}`);
        let dimensions = {};
        if (actual.kind === 'image') {
          dimensions = JSON.parse(await run(python, [join(rootDir, 'scripts', 'convert-media.py'), '--input', input, '--output', converted]));
        } else {
          const executable = await locateFFmpeg();
          await run(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-threads', '2',
            '-protocol_whitelist', 'file,pipe', '-f', actual.type === 'video/webm' ? 'matroska,webm' : 'mov', '-i', input,
            '-map', '0:v:0', '-map', '0:a?', '-vf', 'scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-threads', '2',
            '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-map_metadata', '-1', '-map_chapters', '-1', converted]);
        }
        const info = await stat(converted);
        if (info.size === 0 || info.size > videoLimit) throw new HttpError(422, '转换后的媒体太大，请尝试较小的文件。', 'CONVERTED_MEDIA_TOO_LARGE');
        const handle = await open(converted, 'r');
        let signature;
        try {
          const prefix = Buffer.alloc(Math.min(info.size, 256));
          const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
          signature = sniffMedia(prefix.subarray(0, bytesRead));
        } finally { await handle.close(); }
        const type = actual.kind === 'image' ? 'image/webp' : 'video/mp4';
        if (signature?.type !== type) throw new HttpError(422, '媒体转换结果无法识别，请重试。', 'CONVERSION_INVALID');
        const filename = `${id}.${actual.kind === 'image' ? 'webp' : 'mp4'}`;
        await rename(converted, join(mediaDir, filename));
        const src = `media/${filename}`;
        const media = { id, src, name, type, size: info.size, sourceHash: createHash('sha256').update(bytes).digest('hex'), ...dimensions };
        return { ...media, media };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        console.error('媒体转换失败：', error.message);
        throw new HttpError(422, '无法转换这份媒体。请确认文件完整，并检查服务器已安装 Pillow、pillow-heif 与 FFmpeg。', 'MEDIA_CONVERSION_FAILED');
      } finally {
        await Promise.all([input, converted].filter(Boolean).map((path) => unlink(path).catch(() => {})));
        active -= 1;
      }
    },
  };
}
