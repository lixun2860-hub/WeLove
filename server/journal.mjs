import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { atomicJSON, HttpError } from './http.mjs';

// Production packages keep the frontend under site/, outside the runtime root.
const { validateBackup } = await import(existsSync(new URL('../site/js/schema.js', import.meta.url))
  ? '../site/js/schema.js' : '../js/schema.js');

export async function createJournalStore(privateDir) {
  const file = join(privateDir, 'journal.json');
  let current = { state: null, revision: 0 };
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error('日记文件不能使用符号链接。');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (!Number.isSafeInteger(saved.revision) || saved.revision < 0 || !saved.state) throw new Error();
    current = { state: validateBackup(saved.state), revision: saved.revision };
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('共享日记文件损坏或无法读取。为保护原记录，服务没有重置数据。');
  }
  let queue = Promise.resolve();
  return {
    read: () => current,
    update(state, expectedRevision) {
      const operation = queue.then(async () => {
        if (expectedRevision !== current.revision) {
          throw new HttpError(409, '另一位已经更新了日记，请刷新后再保存。', 'REVISION_CONFLICT', { revision: current.revision });
        }
        if (current.revision >= Number.MAX_SAFE_INTEGER) throw new HttpError(507, '日记版本已达到上限。', 'REVISION_LIMIT');
        let clean;
        try { clean = validateBackup(state); } catch (error) {
          throw new HttpError(400, error.message || '日记格式不正确。', 'INVALID_STATE');
        }
        const next = { state: clean, revision: current.revision + 1 };
        await atomicJSON(file, next);
        current = next;
        return current;
      });
      queue = operation.catch(() => {});
      return operation;
    },
  };
}
