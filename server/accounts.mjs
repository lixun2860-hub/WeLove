import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const USERS = ['wwb', 'wsy'];
const options = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const equalPath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export async function preparePrivateDirectory(directory) {
  const absolute = resolve(directory);
  await mkdir(absolute, { recursive: true, mode: 0o700 });
  if ((await lstat(absolute)).isSymbolicLink() || !equalPath(await realpath(absolute), absolute)) {
    throw new Error('私有数据目录不能使用符号链接或目录联接。');
  }
  return absolute;
}

export async function initializeAccounts(directory, password) {
  if (typeof password !== 'string' || password.length < 4 || password.length > 1024) {
    throw new Error('请通过 JOURNAL_INITIAL_PASSWORD 设置初始密码（4–1024 个字符）。');
  }
  const privateDir = await preparePrivateDirectory(directory);
  const users = await Promise.all(USERS.map(async (username) => {
    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await scrypt(password, salt, 64, options)).toString('hex');
    return { username, salt, passwordHash };
  }));
  // Exclusive creation deliberately refuses to replace an existing credential file.
  await writeFile(join(privateDir, 'accounts.json'), JSON.stringify({ version: 1, users }), { flag: 'wx', mode: 0o600 });
}

export async function loadAccounts(directory) {
  const file = join(directory, 'accounts.json');
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error('账户文件不能是符号链接。');
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (value.version !== 1 || !Array.isArray(value.users) || value.users.length !== 2) throw new Error();
    const accounts = new Map();
    for (const entry of value.users) {
      if (!USERS.includes(entry.username) || accounts.has(entry.username)
        || !/^[0-9a-f]{32}$/.test(entry.salt) || !/^[0-9a-f]{128}$/.test(entry.passwordHash)) throw new Error();
      accounts.set(entry.username, entry);
    }
    return accounts;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('尚未初始化账户。请设置 JOURNAL_INITIAL_PASSWORD 后运行 npm run init:accounts。');
    throw new Error('无法安全读取账户文件，请检查私有目录中的 accounts.json。');
  }
}

export async function verifyPassword(accounts, username, password) {
  const account = accounts.get(username);
  const salt = account?.salt || '00000000000000000000000000000000';
  const expected = account ? Buffer.from(account.passwordHash, 'hex') : Buffer.alloc(64);
  const actual = await scrypt(password, salt, 64, options);
  return timingSafeEqual(actual, expected) && Boolean(account);
}
