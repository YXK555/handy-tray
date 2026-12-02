'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createCollectors, discoverScreenshotFolders } = require('../src/collectors.cjs');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

async function until(predicate, message = 'expected collection', timeout = 2000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    await sleep(10);
  }
}

function item(values) {
  return { types: Object.keys(values), presentationStyle: 'unspecified', async getType(type) {
    const value = values[type];
    return value instanceof Blob ? value : new Blob([value], { type });
  } };
}

async function fixture(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tray-collectors-'));
  const rows = [];
  const clipboard = {
    items: [item({ 'text/plain': 'before startup' })],
    async read() { return this.items; },
  };
  const store = {
    async addText(text, shelf, metadata) { rows.push({ text, shelf, ...metadata }); return rows.at(-1); },
    async addBuffer(buffer, metadata) { rows.push({ buffer: Buffer.from(buffer), ...metadata }); return rows.at(-1); },
    async importPaths(paths, shelf, metadata) {
      assert.equal(paths.length, 1);
      rows.push({ buffer: await fs.readFile(paths[0]), name: path.basename(paths[0]), shelf, ...metadata });
      return [rows.at(-1)];
    },
  };
  const statuses = [];
  const collector = createCollectors({ clipboard, store, picturesPath: dir, platform: 'linux', intervalMs: 10, onStatus: value => statuses.push(value), ...options });
  t.after(async () => { await collector.stop(); await fs.rm(dir, { recursive: true, force: true }); });
  return { dir, rows, clipboard, store, collector, statuses };
}

test('starts from the next clipboard change, preserves whitespace, and suppresses unchanged polls', async t => {
  const { rows, clipboard, collector } = await fixture(t);
  await collector.start({ screenshotsEnabled: false });
  await sleep(35);
  assert.equal(rows.length, 0);
  clipboard.items = [item({ 'text/plain': '  https://example.com/path\n\t' })];
  await until(() => rows.length === 1);
  await sleep(50);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].text, '  https://example.com/path\n\t');
  assert.equal(rows[0].shelf, 'clipboard');
  assert.match(rows[0].dedupeKey, /^clipboard:text:[a-f0-9]{64}$/);
});

test('clipboard and screenshots pause independently, and image bytes reach each enabled shelf', async t => {
  const { rows, clipboard, collector } = await fixture(t);
  await collector.start({ clipboardEnabled: false });
  clipboard.items = [item({ 'text/plain': 'ignored history', 'image/png': PNG })];
  await until(() => rows.length === 1);
  assert.equal(rows[0].shelf, 'screenshots');
  assert.deepEqual(rows[0].buffer, PNG);
  await collector.configure({ clipboardEnabled: true, screenshotsEnabled: false });
  clipboard.items = [item({ 'text/plain': 'history only', 'image/png': Buffer.concat([PNG, Buffer.from('2')]) })];
  await until(() => rows.length === 3);
  assert.deepEqual(rows.map(row => row.shelf), ['screenshots', 'clipboard', 'clipboard']);
  await collector.configure({ screenshotsEnabled: true });
  clipboard.items = [item({ 'image/png': Buffer.concat([PNG, Buffer.from('3')]) })];
  await until(() => rows.length === 5);
  assert.deepEqual(rows.slice(-2).map(row => row.shelf).sort(), ['clipboard', 'screenshots']);
});

test('manual capture includes startup content while automatic collection is paused', async t => {
  const { rows, collector } = await fixture(t);
  await collector.start({ clipboardEnabled: false, screenshotsEnabled: false });
  const result = await collector.captureNow();
  assert.equal(result.collected, 1);
  assert.equal(rows[0].text, 'before startup');
});

for (const action of ['stop', 'configure']) {
  test(`${action} invalidates a read in flight before any store write`, async t => {
    const { rows, clipboard, collector } = await fixture(t);
    await collector.start({ screenshotsEnabled: false });
    const gate = deferred();
    const entered = deferred();
    clipboard.read = async () => { entered.resolve(); return gate.promise; };
    await entered.promise;
    const finished = action === 'stop' ? collector.stop() : collector.configure({ clipboardEnabled: false });
    gate.resolve([item({ 'text/plain': 'must never commit' })]);
    await finished;
    assert.equal(rows.length, 0);
    assert.equal(collector.status().clipboard.enabled, false);
  });
}

test('stop waits for a store write already begun, and prevents the second image shelf write', async t => {
  const { rows, clipboard, collector, store } = await fixture(t);
  const gate = deferred();
  const entered = deferred();
  store.addBuffer = async (buffer, metadata) => { entered.resolve(); await gate.promise; rows.push({ buffer, ...metadata }); return rows.at(-1); };
  await collector.start({});
  clipboard.items = [item({ 'image/png': PNG })];
  await entered.promise;
  let stopped = false;
  const stopping = collector.stop().then(() => { stopped = true; });
  await sleep(20);
  assert.equal(stopped, false);
  gate.resolve();
  await stopping;
  assert.equal(rows.length, 1);
});

test('slow async clipboard reads serialize instead of overlapping timer ticks', async t => {
  const { rows, clipboard, collector } = await fixture(t);
  await collector.start({ screenshotsEnabled: false });
  let active = 0;
  let peak = 0;
  clipboard.read = async () => {
    peak = Math.max(peak, ++active);
    await sleep(35);
    active--;
    return [item({ 'text/plain': 'slow payload' })];
  };
  await until(() => rows.length === 1);
  await sleep(120);
  await collector.stop();
  assert.equal(peak, 1);
  assert.equal(rows.length, 1);
});

test('self copy baselines atomically, then the next external copy is collected', async t => {
  const { rows, clipboard, collector } = await fixture(t);
  await collector.start({ screenshotsEnabled: false });
  await collector.suppressNext(async () => {
    clipboard.items = [item({ 'text/plain': 'copied from tray' })];
    await sleep(40);
  });
  await sleep(45);
  assert.equal(rows.length, 0);
  clipboard.items = [item({ 'text/plain': 'external copy' })];
  await until(() => rows.length === 1);
  assert.equal(rows[0].text, 'external copy');
});

test('oversized clipboard blobs are skipped without allocating or repeating status errors', async t => {
  const { rows, clipboard, collector, statuses } = await fixture(t);
  let allocated = false;
  await collector.start({ screenshotsEnabled: false });
  clipboard.items = [{ types: ['image/png'], async getType() { return { size: 101 * 1024 * 1024, async arrayBuffer() { allocated = true; throw new Error('allocated'); } }; } }];
  await until(() => collector.status().clipboard.state === 'error');
  const count = statuses.length;
  await sleep(65);
  assert.equal(statuses.length, count);
  assert.equal(allocated, false);
  assert.equal(rows.length, 0);
  clipboard.items = [item({ 'text/plain': 'recovered' })];
  await until(() => rows.length === 1);
  assert.equal(collector.status().clipboard.state, 'running');
});

test('screenshot folder skips old files, waits for stable writes, and collects modified images', async t => {
  const { dir, rows, collector } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'old.png'), PNG);
  await collector.start({ clipboardEnabled: false });
  await sleep(170);
  assert.equal(rows.length, 0);
  const target = path.join(folder, 'new.png');
  for (let part = 0; part < 7; part++) {
    await fs.writeFile(target, Buffer.concat([PNG, Buffer.from(String(part))]));
    await sleep(30);
  }
  assert.equal(rows.length, 0, 'partially written screenshot was imported');
  await until(() => rows.length === 1);
  assert.deepEqual(rows[0].buffer, Buffer.concat([PNG, Buffer.from('6')]));
  await fs.writeFile(target, Buffer.concat([PNG, Buffer.from('final version')]));
  await until(() => rows.length === 2);
  assert.deepEqual(rows[1].buffer, Buffer.concat([PNG, Buffer.from('final version')]));
  assert.equal(rows[1].shelf, 'screenshots');
  assert.notEqual(rows[0].dedupeKey, rows[1].dedupeKey);
});

test('screenshot folder retries a locked import and skips files created while paused or stopped', async t => {
  const { dir, rows, collector, store } = await fixture(t);
  const folder = path.join(dir, 'custom-captures');
  await fs.mkdir(folder);
  let attempts = 0;
  const originalBuffer = store.addBuffer;
  const originalPaths = store.importPaths;
  async function mayBeLocked(save, args) {
    if (++attempts === 1) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    return save(...args);
  }
  store.addBuffer = (...args) => mayBeLocked(originalBuffer, args);
  store.importPaths = (...args) => mayBeLocked(originalPaths, args);
  await collector.start({ clipboardEnabled: false, screenshotFolders: [folder] });
  await fs.writeFile(path.join(folder, 'new.png'), PNG);
  await until(() => rows.length === 1);
  assert.ok(attempts >= 2);
  await collector.configure({ screenshotsEnabled: false });
  await fs.writeFile(path.join(folder, 'paused.png'), PNG);
  await collector.configure({ screenshotsEnabled: true });
  await sleep(180);
  assert.equal(rows.length, 1);
  await collector.stop();
  await fs.writeFile(path.join(folder, 'stopped.png'), PNG);
  await collector.start({ clipboardEnabled: false, screenshotFolders: [folder] });
  await sleep(180);
  assert.equal(rows.length, 1);
});

test('pausing clipboard preserves screenshot candidates that are still becoming stable', async t => {
  const { dir, rows, collector } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  await collector.start({});
  await fs.writeFile(path.join(folder, 'pending.png'), PNG);
  await sleep(65);
  assert.equal(rows.length, 0);
  await collector.configure({ clipboardEnabled: false });
  await until(() => rows.length === 1, 'clipboard toggle discarded pending screenshot');
  assert.equal(rows[0].name, 'pending.png');
});

test('concurrent startup and configuration still initialize the final screenshot folder baseline', async t => {
  const { dir, rows, collector } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'old.png'), PNG);
  const starting = collector.start({});
  const configuring = collector.configure({ clipboardEnabled: false });
  await Promise.all([starting, configuring]);
  assert.deepEqual(collector.status().screenshots.folders, [folder]);
  await fs.writeFile(path.join(folder, 'new.png'), PNG);
  await until(() => rows.length === 1);
  assert.equal(rows[0].name, 'new.png');
});

test('pausing screenshots waits for a begun import and does not begin the next file', async t => {
  const { dir, rows, collector, store } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  const entered = deferred();
  const gate = deferred();
  const originalBuffer = store.addBuffer;
  const originalPaths = store.importPaths;
  async function blockedSave(save, args) { entered.resolve(); await gate.promise; return save(...args); }
  store.addBuffer = (...args) => blockedSave(originalBuffer, args);
  store.importPaths = (...args) => blockedSave(originalPaths, args);
  await collector.start({});
  await fs.writeFile(path.join(folder, 'first.png'), PNG);
  await fs.writeFile(path.join(folder, 'second.png'), PNG);
  await entered.promise;
  let paused = false;
  const pausing = collector.configure({ screenshotsEnabled: false }).then(() => { paused = true; });
  await sleep(20);
  assert.equal(paused, false);
  gate.resolve();
  await pausing;
  await sleep(70);
  assert.equal(rows.length, 1);
  assert.equal(collector.status().screenshots.state, 'paused');
});

test('saves the verified stable screenshot bytes even if its source changes before the store writes', async t => {
  const { dir, rows, collector, store } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  const filename = path.join(folder, 'changing.png');
  await fs.mkdir(folder);
  const originalBuffer = store.addBuffer;
  const originalPaths = store.importPaths;
  async function mutateSource(save, args) {
    await fs.writeFile(filename, Buffer.concat([PNG, Buffer.from('source changed before save')]));
    return save(...args);
  }
  store.addBuffer = (...args) => mutateSource(originalBuffer, args);
  store.importPaths = (...args) => mutateSource(originalPaths, args);
  await collector.start({ clipboardEnabled: false });
  await fs.writeFile(filename, PNG);
  await until(() => rows.length >= 1);
  await collector.stop();
  assert.deepEqual(rows[0].buffer, PNG);
});

test('folder traversal ignores subdirectories and symbolic links outside configured folders', async t => {
  const { dir, rows, collector } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  await collector.start({ clipboardEnabled: false });
  await fs.mkdir(path.join(folder, 'nested'));
  await fs.writeFile(path.join(folder, 'nested', 'not-a-direct-screenshot.png'), PNG);
  const outside = path.join(dir, 'outside.png');
  await fs.writeFile(outside, PNG);
  try { await fs.symlink(outside, path.join(folder, 'linked.png')); } catch (error) { if (error.code !== 'EPERM') throw error; }
  await sleep(200);
  assert.equal(rows.length, 0);
});

test('discovers dedicated Pictures and OneDrive Screenshots folders only', async t => {
  const { dir } = await fixture(t);
  const pictures = path.join(dir, 'Pictures');
  const oneDrive = path.join(dir, 'OneDrive');
  const expected = [path.join(pictures, 'Screenshots'), path.join(oneDrive, 'Pictures', 'Screenshots')];
  for (const folder of expected) await fs.mkdir(folder, { recursive: true });
  const result = await discoverScreenshotFolders(pictures, { platform: 'linux', env: { OneDrive: oneDrive } });
  assert.deepEqual(result.sort(), expected.sort());
  assert.ok(!result.includes(pictures));
});

test('an explicitly empty screenshot folder list disables directory collection while keeping clipboard images', async t => {
  const { dir, rows, collector, clipboard } = await fixture(t);
  const folder = path.join(dir, 'Screenshots');
  await fs.mkdir(folder);
  await collector.start({ clipboardEnabled: false, screenshotFolders: [] });
  assert.deepEqual(collector.status().screenshots.folders, []);
  await fs.writeFile(path.join(folder, 'not-watched.png'), PNG);
  clipboard.items = [item({ 'image/png': PNG })];
  await until(() => rows.length === 1);
  await sleep(180);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'clipboard');
  await collector.configure({ screenshotFolders: [folder] });
  assert.deepEqual(collector.status().screenshots.folders, [folder]);
  await collector.configure({ screenshotFolders: [] });
  assert.deepEqual(collector.status().screenshots.folders, []);
  await fs.writeFile(path.join(folder, 'still-not-watched.png'), PNG);
  await sleep(180);
  assert.equal(rows.length, 1);
});

test('real store persists dedupe across restart and keeps separate durable image copies for both shelves', async t => {
  const { TrayStore } = require('../src/store.cjs');
  const { dir, store, clipboard, collector } = await fixture(t);
  const data = path.join(dir, 'private');
  let realStore = new TrayStore(data);
  await realStore.load();
  for (const method of ['addText', 'addBuffer', 'importPaths']) store[method] = (...args) => realStore[method](...args);
  await collector.start({ screenshotsEnabled: false });
  clipboard.items = [item({ 'text/plain': 'https://example.com/captured' })];
  await until(() => realStore.snapshot().entries.length === 1);
  await collector.stop();
  realStore = new TrayStore(data);
  await realStore.load();
  await collector.start({ screenshotsEnabled: true });
  assert.equal((await collector.captureNow()).collected, 0);
  assert.equal(realStore.snapshot().entries[0].kind, 'link');
  clipboard.items = [item({ 'image/png': PNG })];
  await until(() => realStore.snapshot().entries.length === 3);
  await collector.stop();
  const images = realStore.snapshot().entries.filter(entry => entry.kind === 'image');
  assert.deepEqual(images.map(entry => entry.shelf).sort(), ['clipboard', 'screenshots']);
  for (const entry of images) assert.deepEqual(await fs.readFile(realStore.filePath(entry.id)), PNG);
});
