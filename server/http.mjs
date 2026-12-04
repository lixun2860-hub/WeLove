import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export class HttpError extends Error {
  constructor(status, message, code = 'REQUEST_FAILED', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function json(response, status, value, headers = {}) {
  const body = JSON.stringify(value);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body), ...headers });
  response.end(body);
}

export function readBody(request, limit) {
  const length = request.headers['content-length'];
  if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > limit)) {
    request.resume();
    throw new HttpError(413, '上传内容超过大小限制。', 'BODY_TOO_LARGE');
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    const clean = () => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('aborted', onAbort);
      request.off('error', onError);
    };
    const fail = (error) => { clean(); request.resume(); reject(error); };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) {
        fail(new HttpError(413, '上传内容超过大小限制。', 'BODY_TOO_LARGE'));
      } else chunks.push(chunk);
    };
    const onEnd = () => { clean(); resolve(Buffer.concat(chunks, size)); };
    const onAbort = () => fail(new HttpError(400, '上传已中断，请重试。', 'UPLOAD_ABORTED'));
    const onError = () => fail(new HttpError(400, '无法读取请求，请重试。', 'INVALID_BODY'));
    request.on('data', onData).once('end', onEnd).once('aborted', onAbort).once('error', onError);
  });
}

export async function readJSON(request, limit) {
  if ((request.headers['content-type'] || '').split(';')[0].toLowerCase() !== 'application/json') {
    request.resume();
    throw new HttpError(415, '请使用 JSON 格式发送请求。', 'JSON_REQUIRED');
  }
  try {
    const value = JSON.parse((await readBody(request, limit)).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, '请求的 JSON 格式不正确。', 'INVALID_JSON');
  }
}

export async function atomicJSON(path, value) {
  const temporary = join(dirname(path), `.write-${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(JSON.stringify(value), 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, path);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await unlink(temporary).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  }
}
