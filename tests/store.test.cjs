'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { TrayStore, MAX_FILE_BYTES, safeName } = require('../src/store.cjs');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII=', 'base64');
async function fixture(t, onChange) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'handy-tray-store-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'private');
  const store = new TrayStore(dir, { onChange });
  await store.load();
  return { root, dir, store };
}

test('import copies bytes, persists metadata and never changes the source file', async t => {
  const { root, dir, store } = await fixture(t);
  const source = path.join(root, 'report.txt');
  await fs.writeFile(source, 'original content');
  const [entry] = await store.importPaths([source], 'files');
  assert.equal(entry.name, 'report.txt');
  assert.equal(entry.kind, 'file');
  assert.equal(await fs.readFile(store.filePath(entry.id), 'utf8'), 'original content');
  await fs.writeFile(source, 'changed outside');
  const restarted = new TrayStore(dir);
  await restarted.load();
  assert.equal(await fs.readFile(restarted.filePath(entry.id), 'utf8'), 'original content');
  await restarted.remove([entry.id]);
  assert.equal(await fs.readFile(source, 'utf8'), 'changed outside');
  await restarted.undo();
  assert.equal(await fs.readFile(restarted.filePath(entry.id), 'utf8'), 'original content');
});

test('native drag copies recover when recipients move or modify a staged file', async t => {
  const { root, store } = await fixture(t);
  const entry = await store.addBuffer(png, { name: '截图.png', mime: 'image/png', shelf: 'screenshots' });
  const original = store.filePath(entry.id);
  const staged = await store.stageDrag(entry.id);
  assert.notEqual(staged, original);
  assert.equal(path.basename(staged), '截图.png');
  await fs.rename(staged, path.join(root, 'received.png'));
  const again = await store.stageDrag(entry.id);
  assert.deepEqual(await fs.readFile(again), png);
  await fs.writeFile(again, 'recipient changed this');
  assert.deepEqual(await fs.readFile(await store.stageDrag(entry.id)), png);
  await store.remove([entry.id]);
  assert.deepEqual(await fs.readFile(again), png);
  assert.deepEqual(await fs.readFile(original), png);
});

test('hostile filenames remain single safe Windows filenames under the vault', async t => {
  const { dir, store } = await fixture(t);
  const entry = await store.addBuffer(png, { name: '../../CON:bad\\..\\escape.png', mime: 'image/png', shelf: 'screenshots' });
  assert.doesNotMatch(entry.name, /[\\/:<>"|?*]/);
  const stored = store.filePath(entry.id);
  assert.ok(stored.startsWith(path.join(dir, 'vault') + path.sep));
  assert.equal(path.basename(stored), entry.name);
  assert.notEqual(safeName('CON.txt'), 'CON.txt');
  assert.notEqual(safeName('..'), '..');
  assert.throws(() => store.filePath('../escape'));
});

test('text keeps whitespace, classifies links and cannot leak mutable state', async t => {
  const { store } = await fixture(t);
  const entry = await store.addText('  alpha\n beta  ');
  assert.equal(entry.text, '  alpha\n beta  ');
  assert.equal(await fs.readFile(await store.stageDrag(entry.id), 'utf8'), '  alpha\n beta  ');
  assert.equal((await store.addText('https://example.com/a?q=1')).kind, 'link');
  assert.equal(await store.addText(''), null);
  const snapshot = store.snapshot();
  snapshot.entries[0].name = 'changed';
  snapshot.settings.screenshotFolders.push('wrong');
  entry.text = 'changed';
  assert.notEqual(store.snapshot().entries[0].name, 'changed');
  assert.deepEqual(store.snapshot().settings.screenshotFolders, []);
  assert.equal(store.get(entry.id).text, '  alpha\n beta  ');
});

test('concurrent writes commit complete JSON serially and callback snapshots are isolated', async t => {
  let commits = 0;
  const { dir, store } = await fixture(t, snap => { commits++; snap.entries.length = 0; });
  await Promise.all(Array.from({ length: 35 }, (_, i) => store.addText(`item ${i}`)));
  await Promise.all([store.saveSettings({ size: 70 }), store.saveSettings({ transparency: 55 })]);
  await store.flush();
  assert.equal(store.snapshot().entries.length, 35);
  assert.equal(commits, 37);
  const state = JSON.parse(await fs.readFile(path.join(dir, 'store.json'), 'utf8'));
  assert.equal(state.entries.length, 35);
  const restarted = new TrayStore(dir);
  const snapshot = await restarted.load();
  assert.equal(snapshot.entries.length, 35);
  assert.equal(snapshot.settings.size, 70);
  assert.equal(snapshot.settings.transparency, 55);
});

test('clear skips pins and one removal batch can be undone across restart', async t => {
  const { dir, store } = await fixture(t);
  const first = await store.addText('keep');
  const second = await store.addText('remove');
  await store.setPinned(first.id, true);
  await store.clear('clipboard');
  assert.deepEqual(store.snapshot().entries.map(x => x.id), [first.id]);
  const restarted = new TrayStore(dir);
  assert.equal((await restarted.load()).canUndo, true);
  await restarted.undo();
  assert.deepEqual(new Set(restarted.snapshot().entries.map(x => x.id)), new Set([first.id, second.id]));
  assert.equal(restarted.snapshot().canUndo, false);
});

test('clipboard keeps newest 200 unpinned entries while retaining older pins', async t => {
  const { store } = await fixture(t);
  const pinned = await store.addText('pinned oldest');
  await store.setPinned(pinned.id, true);
  await Promise.all(Array.from({ length: 202 }, (_, i) => store.addText(`clip ${i}`)));
  const entries = store.snapshot().entries;
  assert.equal(entries.length, 201);
  assert.equal(entries.filter(x => !x.pinned).length, 200);
  assert.ok(entries.some(x => x.id === pinned.id));
  assert.ok(!entries.some(x => x.text === 'clip 0' || x.text === 'clip 1'));
  assert.ok(entries.some(x => x.text === 'clip 201'));
});

test('dedupe keys survive restart, are scoped by shelf, and only suppress consecutive repeats', async t => {
  const { dir, store } = await fixture(t);
  await store.addText('A', 'clipboard', { source: 'clipboard', dedupeKey: 'a' });
  const restarted = new TrayStore(dir);
  await restarted.load();
  assert.equal(await restarted.addText('A', 'clipboard', { source: 'clipboard', dedupeKey: 'a' }), null);
  await restarted.addText('B', 'clipboard', { source: 'clipboard', dedupeKey: 'b' });
  assert.ok(await restarted.addText('A', 'clipboard', { source: 'clipboard', dedupeKey: 'a' }));
  assert.ok(await restarted.addBuffer(png, { name: 'a.png', shelf: 'screenshots', source: 'clipboard', dedupeKey: 'a' }));
});

test('settings validate types, bounds and paths and preserve unrelated values', async t => {
  const { root, store } = await fixture(t);
  await store.saveSettings({ size: 96, appearance: 'fox', screenshotFolders: [root], position: { displayId: 1, xRatio: 0.2, yRatio: 0.8, edge: 'right' } });
  await store.saveSettings({ transparency: 90, clipboardEnabled: false });
  assert.equal(store.snapshot().settings.appearance, 'fox');
  for (const patch of [{ size: '70' }, { transparency: -1 }, { appearance: 'elephant' }, { clipboardEnabled: 0 }, { screenshotFolders: ['../escape'] }, { size: 97 }, { unknown: true }]) {
    await assert.rejects(store.saveSettings(patch));
  }
  assert.equal(store.snapshot().settings.size, 96);
  assert.equal(store.snapshot().settings.clipboardEnabled, false);
});

test('older profiles load automatic blur hiding disabled without changing existing content or settings', async t => {
  const { dir, store } = await fixture(t);
  const entry = await store.addText('existing profile content');
  await store.saveSettings({ size: 72, appearance: 'fox' });
  const filename = path.join(dir, 'store.json');
  const legacy = JSON.parse(await fs.readFile(filename, 'utf8'));
  delete legacy.settings.autoHideOnBlur;
  await fs.writeFile(filename, JSON.stringify(legacy));
  const snapshot = await new TrayStore(dir).load();
  assert.equal(snapshot.settings.autoHideOnBlur, false);
  assert.equal(snapshot.settings.size, 72);
  assert.equal(snapshot.settings.appearance, 'fox');
  assert.equal(snapshot.entries[0].id, entry.id);
});

test('automatic blur hiding persists both toggle states and rejects nonboolean values', async t => {
  const { dir, store } = await fixture(t);
  assert.equal(store.snapshot().settings.autoHideOnBlur, false);
  await store.saveSettings({ autoHideOnBlur: true });
  const restarted = new TrayStore(dir);
  assert.equal((await restarted.load()).settings.autoHideOnBlur, true);
  for (const value of [0, 1, 'true', 'false', null, {}, []]) {
    await assert.rejects(restarted.saveSettings({ autoHideOnBlur: value }), /Invalid autoHideOnBlur/);
  }
  assert.equal((await new TrayStore(dir).load()).settings.autoHideOnBlur, true);
  await restarted.saveSettings({ autoHideOnBlur: false });
  assert.equal((await new TrayStore(dir).load()).settings.autoHideOnBlur, false);
});

test('nonregular files and active image formats are never screenshot entries; oversized import is rejected', async t => {
  const { root, store } = await fixture(t);
  const svg = path.join(root, 'active.svg');
  await fs.writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.deepEqual(await store.importPaths([root, svg], 'screenshots'), []);
  await assert.rejects(store.addBuffer(Buffer.from('<svg/>'), { name: 'fake.png', mime: 'image/png', shelf: 'screenshots' }));
  const big = path.join(root, 'too-large.bin');
  const handle = await fs.open(big, 'w');
  await handle.truncate(MAX_FILE_BYTES + 1);
  await handle.close();
  await assert.rejects(store.importPaths([big], 'files'), /100|large|limit/i);
  assert.equal((await fs.stat(big)).size, MAX_FILE_BYTES + 1);
});

test('corrupt primary recovers backup with warning and keeps managed originals', async t => {
  const { dir, store } = await fixture(t);
  const entry = await store.addBuffer(png, { name: 'kept.png', shelf: 'screenshots' });
  await store.saveSettings({ size: 65 });
  await fs.writeFile(path.join(dir, 'store.json'), '{broken');
  const restarted = new TrayStore(dir);
  const snapshot = await restarted.load();
  assert.ok(snapshot.recoveryWarning);
  assert.ok(snapshot.entries.some(x => x.id === entry.id));
  assert.deepEqual(await fs.readFile(restarted.filePath(entry.id)), png);
});

test('unrecoverable metadata is reported without erasing files or replacing corrupt state', async t => {
  const { dir, store } = await fixture(t);
  const entry = await store.addBuffer(png, { name: 'kept.png', shelf: 'screenshots' });
  const original = store.filePath(entry.id);
  await fs.writeFile(path.join(dir, 'store.json'), 'broken primary');
  await fs.writeFile(path.join(dir, 'store.json.bak'), 'broken backup');
  await assert.rejects(new TrayStore(dir).load(), /recover|corrupt/i);
  assert.deepEqual(await fs.readFile(original), png);
  assert.equal(await fs.readFile(path.join(dir, 'store.json'), 'utf8'), 'broken primary');
});

test('text limit rejects oversized content without truncating accepted whitespace', async t => {
  const { store } = await fixture(t);
  const text = ' '.repeat(100000);
  assert.equal((await store.addText(text)).text, text);
  await assert.rejects(store.addText(text + 'x'), /100000|100,000|limit/i);
  assert.equal(store.snapshot().entries.length, 1);
});

test('failed import batch rolls back uncommitted private files while keeping its sources', async t => {
  const { root, dir, store } = await fixture(t);
  const source = path.join(root, 'first.txt');
  await fs.writeFile(source, 'first');
  await assert.rejects(store.importPaths([source, path.join(root, 'missing.txt')], 'files'));
  assert.equal(store.snapshot().entries.length, 0);
  assert.deepEqual(await fs.readdir(path.join(dir, 'vault')), []);
  assert.equal(await fs.readFile(source, 'utf8'), 'first');
});

test('failed atomic replacement leaves committed metadata intact and queue can continue', async t => {
  const { dir, store } = await fixture(t);
  const first = await store.addText('committed');
  const filename = path.join(dir, 'store.json');
  await fs.rename(filename, filename + '.saved');
  await fs.mkdir(filename);
  await assert.rejects(store.addBuffer(png, { name: 'uncommitted.png', shelf: 'screenshots' }));
  assert.deepEqual(store.snapshot().entries.map(entry => entry.id), [first.id]);
  assert.deepEqual(await fs.readdir(path.join(dir, 'vault')), []);
  await fs.rmdir(filename);
  await fs.rename(filename + '.saved', filename);
  await store.addText('next write');
  assert.equal((await new TrayStore(dir).load()).entries.length, 2);
});

test('replaced vault junction cannot redirect new writes outside private storage', async t => {
  const { root, dir, store } = await fixture(t);
  const outside = path.join(root, 'outside');
  await fs.mkdir(outside);
  await fs.rename(path.join(dir, 'vault'), path.join(dir, 'old-vault'));
  await fs.symlink(outside, path.join(dir, 'vault'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(store.addBuffer(png, { name: 'escape.png', shelf: 'screenshots' }), /link|directory/i);
  assert.deepEqual(await fs.readdir(outside), []);
});

test('truncated safe filename stays valid after restart', async t => {
  const { dir, store } = await fixture(t);
  const entry = await store.addBuffer(png, { name: 'a'.repeat(159) + ' ' + 'b'.repeat(40), shelf: 'screenshots' });
  assert.doesNotMatch(entry.name, /[. ]$/);
  assert.equal((await new TrayStore(dir).load()).entries.length, 1);
});
