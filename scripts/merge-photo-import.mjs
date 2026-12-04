import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateBackup } from '../js/schema.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function mergePhotoBatch(state, batch) {
  const next = structuredClone(state);
  const summary = { added: 0, enriched: 0, duplicates: 0, retainedMoments: state.moments.length };
  const fill = (existing, incoming) => {
    let changed = false;
    for (const key of ['capturedAt', 'dateSource', 'coordinates', 'location', 'locationSource', 'sourceHash', 'liveVideo', 'thumbnail', 'width', 'height']) {
      if ((existing[key] === undefined || existing[key] === '') && incoming[key] !== undefined && incoming[key] !== '') {
        if (key === 'locationSource' && existing.location && existing.location !== incoming.location) continue;
        existing[key] = structuredClone(incoming[key]);
        changed = true;
      }
    }
    if (changed) summary.enriched++;
  };
  for (const incoming of batch.legacyUpdates || []) {
    const existing = next.photos.find((photo) => photo.id === incoming.id && photo.src === incoming.src);
    if (existing) fill(existing, incoming);
  }
  for (const incoming of batch.photos || []) {
    const existing = next.photos.find((photo) => photo.id === incoming.id || photo.src === incoming.src || (incoming.sourceHash && photo.sourceHash === incoming.sourceHash));
    if (existing) { fill(existing, incoming); summary.duplicates++; }
    else { next.photos.push(structuredClone(incoming)); summary.added++; }
  }
  return { state: validateBackup(next), summary };
}

async function main() {
  const args = process.argv.slice(2);
  const value = (name, fallback) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };
  const origin = new URL(value('--origin', 'http://127.0.0.1:4173')).origin;
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname)) throw new Error('本地导入仅允许连接本机日记服务。');
  const password = process.env.JOURNAL_IMPORT_PASSWORD;
  if (!password) throw new Error('请设置 JOURNAL_IMPORT_PASSWORD，密码不会写入日志或文件。');
  const response = await fetch(`${origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ username: 'wwb', password }) });
  if (!response.ok) throw new Error(`无法登录导入服务 (${response.status})。`);
  const { csrfToken } = await response.json();
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const headers = { Cookie: cookie, Origin: origin, 'x-csrf-token': csrfToken };
  try {
    const currentResponse = await fetch(`${origin}/api/state`, { headers });
    if (!currentResponse.ok) throw new Error(`无法读取共享日记 (${currentResponse.status})。`);
    const current = await currentResponse.json();
    if (!current.state) throw new Error('共享日记为空，请先正常登录网页初始化，再进行导入。');
    const batch = JSON.parse(await readFile(resolve(value('--batch', resolve(root, '.qa/photo-import/current-batch.json'))), 'utf8'));
    const merged = mergePhotoBatch(current.state, batch);
    if (!args.includes('--apply') || (merged.summary.added === 0 && merged.summary.enriched === 0)) {
      console.log(JSON.stringify({ applied: false, ...merged.summary, totalPhotos: merged.state.photos.length, revision: current.revision }));
      return;
    }
    const backupDir = resolve(root, '.private/backups');
    await mkdir(backupDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    await writeFile(resolve(backupDir, `before-photo-import-${timestamp}.json`), JSON.stringify(current), { flag: 'wx', mode: 0o600 });
    const save = await fetch(`${origin}/api/state`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json', 'If-Match': String(current.revision) }, body: JSON.stringify({ state: merged.state }) });
    if (save.status === 409) throw new Error('导入期间日记有更新，未覆盖对方记录。请重新运行导入。');
    if (!save.ok) throw new Error(`导入未保存 (${save.status})：${(await save.text()).slice(0, 200)}`);
    const saved = await save.json();
    console.log(JSON.stringify({ applied: true, ...merged.summary, totalPhotos: saved.state.photos.length, revision: saved.revision }));
  } finally { await fetch(`${origin}/api/logout`, { method: 'POST', headers }).catch(() => {}); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
