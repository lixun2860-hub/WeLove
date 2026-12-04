import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeAccounts } from '../server/accounts.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const directory = resolve(process.env.PRIVATE_DIR || resolve(root, '.private'));
try {
  await initializeAccounts(directory, process.env.JOURNAL_INITIAL_PASSWORD);
  console.log('已初始化 wwb / wsy 两个账户。密码只保存为独立盐值的 scrypt 哈希。');
} catch (error) {
  console.error(error.code === 'EEXIST' ? '账户文件已存在，未覆盖任何账户。' : error.message);
  process.exitCode = 1;
} finally {
  delete process.env.JOURNAL_INITIAL_PASSWORD;
}
