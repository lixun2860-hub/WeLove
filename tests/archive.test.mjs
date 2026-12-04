import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { streamJournalArchive } from '../server/archive.mjs';
import { restoreArchive } from '../scripts/restore-archive.mjs';

const exec = promisify(execFile);
const python = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webp = Buffer.from('524946461000000057454250565038200400000000000000', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32000000086d646174', 'hex');
const seed = () => ({ version: 1,
  profile: { nameA: 'wwb', nameB: 'wsy', startDate: '2023-04-26', subtitle: '两个人的回忆' },
  moments: [{ id: 'moment-1', title: '春天的回忆', body: '一起散步', date: '2023-04-26', category: '日常',
    photos: ['assets/photos/photo-01.webp'], liked: true, location: '公园附近' }],
  anniversaries: [], wishes: [],
  photos: [{ id: 'photo-1', src: 'assets/photos/photo-01.webp', thumbnail: 'assets/photos/photo-01-thumb.webp',
    liveVideo: 'assets/live/photo-01.mp4', title: '那天的照片', date: '2023-04-26', category: '日常',
    capturedAt: '2023-04-26T15:32:11+08:00', dateSource: 'exif', location: '公园附近',
    locationSource: 'offline-nearby', coordinates: { latitude: 30.123456, longitude: 120.123456 }, sourceHash: 'a'.repeat(64) }],
});

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'journal-archive-test-'));
  const site = join(base, 'site');
  const privateDir = join(base, 'private');
  const mediaDir = join(privateDir, 'media');
  for (const directory of [join(site, 'assets/photos'), join(site, 'assets/live'), mediaDir]) await mkdir(directory, { recursive: true });
  await writeFile(join(site, 'assets/photos/photo-01.webp'), webp);
  await writeFile(join(site, 'assets/photos/photo-01-thumb.webp'), webp);
  await writeFile(join(site, 'assets/live/photo-01.mp4'), mp4);
  await writeFile(join(privateDir, 'accounts.json'), 'private-password-hash-untouched');
  t.after(async () => {
    const target = resolve(base);
    if (dirname(target) !== resolve(tmpdir()) || !target.startsWith(resolve(tmpdir()) + sep + 'journal-archive-test-')) throw new Error('Unsafe test cleanup');
    await rm(target, { recursive: true, force: true });
  });
  return { base, site, privateDir, mediaDir };
}

async function downloadArchive(f, state) {
  const server = createServer(async (request, response) => {
    try { await streamJournalArchive(request, response, { state, rootDir: f.site, privateDir: f.privateDir, mediaDir: f.mediaDir }); }
    catch (error) {
      if (response.headersSent) response.destroy();
      else { response.writeHead(error.status || 500, { 'Content-Type': 'text/plain' }); response.end(error.message); }
    }
  });
  await new Promise((resolvePromise, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolvePromise); });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/`);
    const bytes = Buffer.from(await response.arrayBuffer());
    return { response, bytes };
  } finally { await new Promise((resolvePromise) => { server.close(resolvePromise); server.closeAllConnections(); }); }
}

async function makeZip(path, state, extra = {}, options = {}) {
  const program = `import sys,json,zipfile,stat,base64
p=json.loads(sys.argv[2]); z=zipfile.ZipFile(sys.argv[1],'w',compression=zipfile.ZIP_DEFLATED)
z.writestr('journal.json',json.dumps(p['state'],ensure_ascii=False))
for name,value in p['extra'].items():
 info=zipfile.ZipInfo(name)
 if p.get('symlink'): info.external_attr=(stat.S_IFLNK|0o777)<<16
 z.writestr(info,base64.b64decode(value))
z.close()`;
  await exec(python, ['-c', program, path, JSON.stringify({ state, extra: Object.fromEntries(Object.entries(extra).map(([name, bytes]) => [name, Buffer.from(bytes).toString('base64')])), ...options })], { windowsHide: true });
}

test('ZIP streams referenced photos and Live once, retains metadata and excludes credentials', async (t) => {
  const f = await fixture(t);
  const state = seed();
  const { response, bytes } = await downloadArchive(f, state);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(response.headers.get('content-disposition'), /attachment/);
  assert.equal(bytes.readUInt32LE(0), 0x04034b50);
  const file = join(f.base, 'backup.zip');
  await writeFile(file, bytes);
  const { stdout } = await exec(python, ['-c', "import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({'names':z.namelist(),'bad':z.testzip(),'state':json.loads(z.read('journal.json'))},ensure_ascii=False))", file], { windowsHide: true });
  const actual = JSON.parse(stdout);
  assert.equal(actual.bad, null);
  assert.deepEqual(actual.names.sort(), ['journal.json', 'assets/photos/photo-01.webp', 'assets/photos/photo-01-thumb.webp', 'assets/live/photo-01.mp4'].sort());
  assert.deepEqual(actual.state, state);
  assert.ok(!bytes.includes(Buffer.from('private-password-hash-untouched')));
  assert.deepEqual(await readdir(f.privateDir), ['accounts.json', 'media']);
});

test('ZIP includes UUID uploads and leaves already embedded data in journal without another file', async (t) => {
  const f = await fixture(t);
  const id = randomUUID();
  await writeFile(join(f.mediaDir, `${id}.webp`), webp);
  const state = seed();
  state.photos[0].src = `media/${id}.webp`;
  state.photos[0].thumbnail = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a87sAAAAASUVORK5CYII=';
  state.moments[0].photos = [state.photos[0].src];
  const { response, bytes } = await downloadArchive(f, state);
  assert.equal(response.status, 200);
  const file = join(f.base, 'upload-backup.zip');
  await writeFile(file, bytes);
  const report = await restoreArchive({ archivePath: file, privateDir: join(f.base, 'dry-run'), python });
  assert.equal(report.mediaFiles, 2);
  assert.equal(report.archiveEntries, 3);
  assert.equal(report.livePhotos, 1);
});

test('missing referenced media fails before successful archive headers', async (t) => {
  const f = await fixture(t);
  const state = seed();
  state.photos[0].liveVideo = 'assets/live/missing.mp4';
  const { response, bytes } = await downloadArchive(f, state);
  assert.equal(response.status, 409);
  assert.match(bytes.toString('utf8'), /无法读取/);
  assert.ok(!response.headers.get('content-type').includes('zip'));
});

test('archive reader rejects traversal, private credential files and symlink entries without changing state', async (t) => {
  const f = await fixture(t);
  const journal = JSON.stringify({ state: seed(), revision: 7 });
  await writeFile(join(f.privateDir, 'journal.json'), journal);
  for (const [index, [name, options]] of [['../leaked.txt', {}], ['accounts.json', {}], ['assets/photos/linked.webp', { symlink: true }]].entries()) {
    const file = join(f.base, `invalid-${index}.zip`);
    await makeZip(file, seed(), { [name]: webp }, options);
    await assert.rejects(restoreArchive({ archivePath: file, privateDir: f.privateDir, python }), /ZIP|路径|符号链接/);
    assert.equal(await readFile(join(f.privateDir, 'journal.json'), 'utf8'), journal);
    assert.equal(await readFile(join(f.privateDir, 'accounts.json'), 'utf8'), 'private-password-hash-untouched');
  }
  assert.ok(!(await readdir(f.privateDir)).some((name) => name.startsWith('.restore-')));
});

test('restore refuses unsupported journal fields, missing media and apply without explicit stopped-server confirmation', async (t) => {
  const f = await fixture(t);
  const file = join(f.base, 'unsupported.zip');
  const state = seed();
  state.accounts = [{ password: 'must-not-restore' }];
  await makeZip(file, state);
  await assert.rejects(restoreArchive({ archivePath: file, privateDir: f.privateDir, python }), /不支持的字段/);
  await makeZip(file, seed());
  await assert.rejects(restoreArchive({ archivePath: file, privateDir: f.privateDir, python }), /ENOENT|缺少/);
  await assert.rejects(restoreArchive({ archivePath: file, privateDir: f.privateDir, python, apply: true }), /server-stopped/);
});

test('offline restore preserves account hashes, backs up previous journal and rewrites all media to private UUIDs', async (t) => {
  const f = await fixture(t);
  const state = seed();
  const { bytes } = await downloadArchive(f, state);
  const archive = join(f.base, 'restore.zip');
  await writeFile(archive, bytes);
  const previous = { state: { ...seed(), wishes: [{ id: 'old-wish', title: '旧心愿', done: false }] }, revision: 8 };
  await writeFile(join(f.privateDir, 'journal.json'), JSON.stringify(previous));
  const oldMedia = `${randomUUID()}.webp`;
  await writeFile(join(f.mediaDir, oldMedia), webp);
  const originalAccount = await readFile(join(f.privateDir, 'accounts.json'));
  const dryRun = await restoreArchive({ archivePath: archive, privateDir: f.privateDir, python });
  assert.equal(dryRun.dryRun, true);
  assert.deepEqual(JSON.parse(await readFile(join(f.privateDir, 'journal.json'), 'utf8')), previous);
  const report = await restoreArchive({ archivePath: archive, privateDir: f.privateDir, apply: true, serverStopped: true, python });
  assert.equal(report.revision, 9);
  assert.equal(report.accountsUnchanged, true);
  assert.equal(report.oldMediaPreserved, true);
  assert.deepEqual(await readFile(join(f.privateDir, 'accounts.json')), originalAccount);
  assert.deepEqual(JSON.parse(await readFile(report.previousBackup, 'utf8')), previous);
  const saved = JSON.parse(await readFile(join(f.privateDir, 'journal.json'), 'utf8'));
  const photo = saved.state.photos[0];
  for (const key of ['src', 'thumbnail', 'liveVideo']) assert.match(photo[key], /^media\/[0-9a-f-]{36}\.(?:webp|mp4)$/);
  assert.equal(saved.state.moments[0].photos[0], photo.src);
  assert.equal(photo.capturedAt, state.photos[0].capturedAt);
  assert.deepEqual(photo.coordinates, state.photos[0].coordinates);
  assert.equal(photo.sourceHash, state.photos[0].sourceHash);
  assert.equal(photo.locationSource, 'offline-nearby');
  assert.deepEqual(await readFile(resolve(f.privateDir, photo.src)), webp);
  assert.deepEqual(await readFile(resolve(f.privateDir, photo.liveVideo)), mp4);
  assert.deepEqual(await readFile(join(f.mediaDir, oldMedia)), webp);
  assert.equal((await readdir(f.mediaDir)).length, 4);
});

test('ZIP archive rejects symlinked source media before output', async (t) => {
  const f = await fixture(t);
  const secret = join(f.privateDir, 'secret.webp');
  await writeFile(secret, webp);
  const link = join(f.site, 'assets/photos/link.webp');
  try { await symlink(secret, link); }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('Host does not permit file symlinks'); return; } throw error; }
  const state = seed();
  state.photos[0].src = 'assets/photos/link.webp';
  state.moments[0].photos = [state.photos[0].src];
  assert.equal((await downloadArchive(f, state)).response.status, 400);
});
