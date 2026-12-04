import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareCloudRuntime } from '../scripts/cloud-start.mjs';
import { initializeAccounts, verifyPassword, loadAccounts } from '../server/accounts.mjs';

const state = () => ({ version: 1, profile: { nameA: 'wwb', nameB: 'wsy', startDate: '2023-04-26', subtitle: '' },
  moments: [], photos: [], anniversaries: [], wishes: [] });
const archiveBytes = Buffer.from('an opaque signed archive fixture');
const sha = createHash('sha256').update(archiveBytes).digest('hex');
const password = () => randomBytes(16).toString('hex');

async function fixture(t) {
  const privateDir = await mkdtemp(join(tmpdir(), 'welove-cloud-test-'));
  t.after(() => rm(privateDir, { recursive: true, force: true }));
  return { privateDir, env: { NODE_ENV: 'production', PRIVATE_DIR: privateDir, RENDER_EXTERNAL_URL: 'https://welove-fixture.onrender.com',
    JOURNAL_INITIAL_PASSWORD: password(), JOURNAL_BOOTSTRAP_URL: 'https://signed.invalid/archive.zip?secret=never-log', JOURNAL_BOOTSTRAP_SHA256: sha } };
}
const restore = async ({ privateDir, archivePath, apply, serverStopped }) => {
  assert.equal(apply, true); assert.equal(serverStopped, true);
  assert.deepEqual(await readFile(archivePath), archiveBytes);
  await writeFile(join(privateDir, 'journal.json'), JSON.stringify({ revision: 1, state: state() }));
};
const fetchArchive = async () => new Response(archiveBytes, { headers: { 'Content-Length': String(archiveBytes.length) } });

test('first cloud boot restores the verified archive before returning and removes bootstrap secrets', async (t) => {
  const f = await fixture(t); const originalPassword = f.env.JOURNAL_INITIAL_PASSWORD;
  let restored = false;
  const result = await prepareCloudRuntime({ env: f.env, fetchImpl: fetchArchive, restoreArchiveImpl: async (options) => {
    assert.equal(f.env.JOURNAL_INITIAL_PASSWORD, undefined);
    assert.equal(f.env.JOURNAL_BOOTSTRAP_URL, undefined);
    assert.equal(f.env.JOURNAL_BOOTSTRAP_SHA256, undefined);
    await restore(options); restored = true;
  } });
  assert.equal(restored, true); assert.equal(result.restored, true); assert.equal(result.accountsInitialized, true);
  assert.equal(result.host, '0.0.0.0'); assert.equal(result.port, 10000);
  assert.equal(result.publicOrigin, 'https://welove-fixture.onrender.com');
  assert.equal(await verifyPassword(await loadAccounts(f.privateDir), 'wwb', originalPassword), true);
  assert.equal((await readdir(f.privateDir)).some((name) => name.startsWith('.bootstrap-')), false);
});

test('restart keeps existing accounts and journal without requiring or downloading bootstrap values', async (t) => {
  const f = await fixture(t); const originalPassword = password();
  await initializeAccounts(f.privateDir, originalPassword);
  const journal = JSON.stringify({ revision: 27, state: state() });
  await writeFile(join(f.privateDir, 'journal.json'), journal);
  const accounts = await readFile(join(f.privateDir, 'accounts.json'));
  delete f.env.JOURNAL_BOOTSTRAP_URL; delete f.env.JOURNAL_BOOTSTRAP_SHA256;
  const result = await prepareCloudRuntime({ env: f.env, fetchImpl: () => assert.fail('must not download'),
    restoreArchiveImpl: () => assert.fail('must not restore'), initializeAccountsImpl: () => assert.fail('must not overwrite accounts') });
  assert.equal(result.restored, false); assert.equal(result.accountsInitialized, false);
  assert.equal(await readFile(join(f.privateDir, 'journal.json'), 'utf8'), journal);
  assert.deepEqual(await readFile(join(f.privateDir, 'accounts.json')), accounts);
});

test('empty data disk refuses missing bootstrap configuration rather than seed example photos', async (t) => {
  const f = await fixture(t); delete f.env.JOURNAL_BOOTSTRAP_URL;
  await assert.rejects(prepareCloudRuntime({ env: f.env, fetchImpl: fetchArchive }), /不会创建空样例/);
  assert.deepEqual(await readdir(f.privateDir), []);
});

test('hash mismatch never invokes restore, preserves accounts and cleans partial download', async (t) => {
  const f = await fixture(t); f.env.JOURNAL_BOOTSTRAP_SHA256 = '0'.repeat(64);
  await assert.rejects(prepareCloudRuntime({ env: f.env, fetchImpl: fetchArchive,
    restoreArchiveImpl: () => assert.fail('must not restore') }), /SHA-256 不匹配/);
  assert.deepEqual(await readdir(f.privateDir), ['accounts.json']);
  await loadAccounts(f.privateDir);
});

test('download enforces both declared and streamed size limits without leaving temporary media', async (t) => {
  for (const responseFactory of [
    () => new Response(archiveBytes, { headers: { 'Content-Length': '999' } }),
    () => new Response(archiveBytes),
  ]) {
    const f = await fixture(t);
    await assert.rejects(prepareCloudRuntime({ env: f.env, fetchImpl: responseFactory, maxBootstrapBytes: 4,
      restoreArchiveImpl: () => assert.fail('must not restore') }), /超过允许大小/);
    assert.deepEqual(await readdir(f.privateDir), ['accounts.json']);
  }
});

test('bootstrap URLs and every redirect must remain HTTPS and failures do not disclose signed URLs', async (t) => {
  const f = await fixture(t);
  f.env.JOURNAL_BOOTSTRAP_URL = 'http://signed.invalid/archive.zip?secret=never-log';
  await assert.rejects(prepareCloudRuntime({ env: f.env }), /只允许 HTTPS/);
  assert.deepEqual(await readdir(f.privateDir), []);
  const redirectFixture = await fixture(t);
  await assert.rejects(prepareCloudRuntime({ env: redirectFixture.env, fetchImpl: async () => new Response(null,
    { status: 302, headers: { Location: 'http://insecure.invalid/file?secret=never-log' } }) }), (error) => {
    assert.match(error.message, /重定向必须保持 HTTPS/);
    assert.doesNotMatch(error.message, /secret|signed\.invalid|insecure\.invalid/); return true;
  });
});

test('valid HTTPS redirect is supported and unavailable signed URL leaves no fake journal', async (t) => {
  const f = await fixture(t); let calls = 0;
  const result = await prepareCloudRuntime({ env: f.env, fetchImpl: async () => ++calls === 1
    ? new Response(null, { status: 302, headers: { Location: 'https://download.invalid/signed.zip' } }) : fetchArchive(), restoreArchiveImpl: restore });
  assert.equal(result.restored, true); assert.equal(calls, 2);
  const failed = await fixture(t);
  await assert.rejects(prepareCloudRuntime({ env: failed.env, fetchImpl: async () => new Response('gone', { status: 403 }) }), /下载授权已失效/);
  assert.deepEqual(await readdir(failed.privateDir), ['accounts.json']);
});

test('restore failure cleans archive and never starts a server or overwrites an existing journal', async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareCloudRuntime({ env: f.env, fetchImpl: fetchArchive,
    restoreArchiveImpl: async () => { throw new Error('invalid archive fixture'); } }), /invalid archive fixture/);
  assert.deepEqual(await readdir(f.privateDir), ['accounts.json']);
});

test('production requires a real HTTPS origin and accepts a platform-injected port', async (t) => {
  const f = await fixture(t); f.env.PUBLIC_ORIGIN = 'http://example.test';
  await assert.rejects(prepareCloudRuntime({ env: f.env }), /完整 HTTPS/);
  const correct = await fixture(t); correct.env.PORT = '12345'; correct.env.PUBLIC_ORIGIN = 'https://diary.example.test';
  const result = await prepareCloudRuntime({ env: correct.env, fetchImpl: fetchArchive, restoreArchiveImpl: restore });
  assert.equal(result.port, 12345); assert.equal(result.publicOrigin, 'https://diary.example.test');
});

test('corrupt existing journal never re-downloads, overwrites data or leaks its contents', async (t) => {
  const f = await fixture(t);
  await initializeAccounts(f.privateDir, password());
  await writeFile(join(f.privateDir, 'journal.json'), 'private-contents-that-must-not-appear-in-errors');
  await assert.rejects(prepareCloudRuntime({ env: f.env, fetchImpl: () => assert.fail('must not download') }), (error) => {
    assert.match(error.message, /现有文件没有被重置/);
    assert.doesNotMatch(error.message, /private-contents/); return true;
  });
  assert.equal(await readFile(join(f.privateDir, 'journal.json'), 'utf8'), 'private-contents-that-must-not-appear-in-errors');
});
