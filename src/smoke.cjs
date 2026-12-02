'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const TIMEOUT_MS = 8000;

async function bounded(promise, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}: timed out`)), TIMEOUT_MS); }),
    ]);
  } finally { clearTimeout(timer); }
}

async function until(predicate, label) {
  const deadline = Date.now() + TIMEOUT_MS;
  do {
    if (await predicate()) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(`${label}: timed out`);
}

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function safeClipboardError(error, mimeTypes) {
  const vocabulary = new Set(('a an the is not of to from for failed failure error cannot unsupported supported invalid clipboard format type item data object value argument conversion index processing read write open create construct constructor function undefined null string blob native boolean number empty with at must be as array illegal invocation available found permission denied deserialize serialize supplied expected received parameter result promise timed out getType ClipboardItem clipboard.read clipboard.write item.getType').toLowerCase().split(' '));
  const publicTypes = new Set(mimeTypes.flat());
  const message = String(error?.message || 'Unknown error').slice(0, 600).split(/\s+/).map(word => {
    const unquoted = word.replace(/^["'`]+|["'`,:;.!]+$/g, '');
    if (publicTypes.has(unquoted)) return unquoted;
    return vocabulary.has(unquoted.toLowerCase()) || /^\d{1,3}$/.test(unquoted) ? unquoted : '[redacted]';
  }).join(' ').replace(/(?:\[redacted\] ){2,}/g, '[redacted] ');
  const names = new Set(['Error', 'TypeError', 'RangeError', 'DOMException', 'NotSupportedError', 'SecurityError', 'AbortError', 'DataError', 'NotAllowedError', 'NetworkError', 'InvalidStateError', 'TimeoutError']);
  return { name: names.has(error?.name) ? error.name : 'Error', message };
}

/** Run only against an isolated profile. Clipboard values never enter the report or files. */
async function runSmoke({ app, clipboard, ClipboardItem, store, collectors, orbWindow, panelWindow, profileDir }) {
  ensure(process.argv.some(argument => argument.startsWith('--user-data-dir=')), 'Smoke test requires an explicit isolated --user-data-dir');
  ensure(path.isAbsolute(profileDir) && path.resolve(app.getPath('userData')) === path.resolve(profileDir), 'Smoke profile must match the active app profile');
  const output = path.join(profileDir, '.test-output');
  await fs.mkdir(output, { recursive: true });
  const reportPath = path.join(output, 'report.json');
  const report = {
    ok: false,
    startedAt: new Date().toISOString(),
    assertions: {},
    errors: [],
    artifacts: {},
    clipboardDiagnostics: { electron: process.versions.electron || null, stage: 'not-started', clipboardReadType: typeof clipboard.read, clipboardItemType: typeof ClipboardItem, mimeTypes: [] },
    manualChecks: { nativeExternalDrop: 'not-run', weChatAttachment: 'not-run' },
  };
  const required = ['clipboardSnapshotReady', 'initialClipboardSkipped', 'backgroundText', 'clipboardImageInClipboard', 'clipboardImageInScreenshots', 'newScreenshotFolderImage', 'importSourcePreserved', 'stageMoveProtected', 'stageRegenerated', 'orbRenderer', 'panelRenderer', 'rendererErrorsAbsent', 'orbCapture', 'panelCapture', 'clipboardRestored'];
  for (const name of required) report.assertions[name] = false;
  const runtimeErrors = [];
  const listeners = [];
  const runId = randomUUID();
  const baselineText = `HandyTray baseline ${runId}`;
  const sampleText = `  HandyTray smoke ${runId}\n  background text  `;
  const folder = path.join(output, 'screenshots-' + runId);
  const originallyVisible = { orb: orbWindow.isVisible(), panel: panelWindow.isVisible() };
  let oldItems;
  let clipboardModified = false;

  // Only check names and generic context are recorded; exceptions might contain private data.
  async function check(name, callback) {
    try {
      await bounded(Promise.resolve().then(callback), name);
      report.assertions[name] = true;
      return true;
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z0-9_-]{1,32}$/.test(error.code) ? ` (${error.code})` : '';
      report.errors.push({ check: name, message: `检查未通过：${name}${code}` });
      if (name === 'clipboardSnapshotReady') report.clipboardDiagnostics.error = safeClipboardError(error, report.clipboardDiagnostics.mimeTypes);
      return false;
    }
  }

  function listen(webContents, event, callback) {
    webContents.on(event, callback);
    listeners.push(() => { if (!webContents.isDestroyed()) webContents.removeListener(event, callback); });
  }

  async function rendererCheck(window, name) {
    const webContents = window.webContents;
    const url = webContents.getURL();
    ensure(url.length > 0, 'Renderer URL missing');
    await webContents.loadURL(url);
    const result = await webContents.executeJavaScript(`(async () => {
      const api = window.handy;
      const expected = ['bootstrap', 'prepareDrag', 'startDrag', 'settings', 'onState'];
      const apiReady = !!api && expected.every(key => typeof api[key] === 'function');
      const bootstrap = apiReady ? await api.bootstrap() : null;
      return {
        ready: document.readyState === 'complete',
        hasDOM: !!document.body && document.body.childElementCount > 0 && !!document.querySelector(${JSON.stringify(name === 'orb' ? '#trayOrb' : '#trayPanel')}),
        hasControl: !!document.querySelector('button, [role="button"], input'),
        apiReady,
        bootstrapReady: !!bootstrap && typeof bootstrap === 'object',
        isolated: typeof window.require === 'undefined' && typeof window.process === 'undefined',
        name: ${JSON.stringify(name)}
      };
    })()`);
    ensure(result.ready && result.hasDOM && result.hasControl && result.apiReady && result.bootstrapReady && result.isolated, 'Renderer contract failed');
  }

  try {
    // Stop first: restoring user clipboard contents must never cause them to enter the test store.
    await bounded(collectors.stop(), 'stop collectors');
    await fs.mkdir(folder, { recursive: true });
    for (const [name, window] of [['orb', orbWindow], ['panel', panelWindow]]) {
      listen(window.webContents, 'preload-error', () => runtimeErrors.push({ window: name, type: 'preload-error' }));
      listen(window.webContents, 'render-process-gone', () => runtimeErrors.push({ window: name, type: 'render-process-gone' }));
      listen(window.webContents, 'did-fail-load', (_event, code) => { if (code !== -3) runtimeErrors.push({ window: name, type: 'did-fail-load' }); });
      listen(window.webContents, 'console-message', (_event, details) => {
        const level = typeof details === 'object' ? details.level : details;
        if (level === 'error' || level === 3) runtimeErrors.push({ window: name, type: 'console-error' });
      });
    }

    await check('orbRenderer', () => rendererCheck(orbWindow, 'orb'));
    await check('panelRenderer', () => rendererCheck(panelWindow, 'panel'));
    panelWindow.hide();

    const snapshotReady = await check('clipboardSnapshotReady', async () => {
      report.clipboardDiagnostics.stage = 'clipboard.read';
      const readItems = await clipboard.read();
      const snapshots = [];
      report.clipboardDiagnostics.stage = 'enumerate-items';
      report.clipboardDiagnostics.mimeTypes = readItems.map(item => [...item.types].map(type => String(type).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 256)));
      // Materialize every format before any mutation; no lazy read can see the later test sample.
      for (const [index, item] of readItems.entries()) {
        report.clipboardDiagnostics.itemIndex = index;
        // Electron may represent an empty OS clipboard as one item with no formats.
        if (item.types.length === 0) continue;
        const types = {};
        for (const type of item.types) {
          report.clipboardDiagnostics.stage = 'ClipboardItem.getType';
          report.clipboardDiagnostics.mime = String(type).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 256);
          types[type] = await item.getType(type);
        }
        report.clipboardDiagnostics.stage = 'ClipboardItem.constructor';
        snapshots.push(new ClipboardItem(types));
      }
      oldItems = snapshots;
      report.clipboardDiagnostics.stage = 'snapshot-ready';
    });

    if (snapshotReady) {
      clipboardModified = true;
      await clipboard.write([new ClipboardItem({ 'text/plain': baselineText })]);
      await collectors.configure({ clipboardEnabled: true, screenshotsEnabled: true, screenshotFolders: [folder] });
      await check('initialClipboardSkipped', async () => {
        await delay(900);
        ensure(!store.snapshot().entries.some(entry => entry.text === baselineText), 'Initial clipboard was collected');
      });
      await check('backgroundText', async () => {
        await clipboard.write([new ClipboardItem({ 'text/plain': sampleText })]);
        await until(() => !panelWindow.isVisible() && store.snapshot().entries.some(entry => entry.shelf === 'clipboard' && entry.source === 'clipboard' && entry.text === sampleText), 'Background clipboard text');
      });

      const { nativeImage } = require('electron');
      function sampleImage(red, green) {
        const pixels = Buffer.alloc(16 * 16 * 4);
        for (let offset = 0; offset < pixels.length; offset += 4) {
          pixels[offset] = 45;
          pixels[offset + 1] = green;
          pixels[offset + 2] = red;
          pixels[offset + 3] = 255;
        }
        // Re-running against the same isolated profile must not reuse the previous image hash.
        const fingerprint = Buffer.from(runId.replaceAll('-', ''), 'hex');
        for (let offset = 0; offset < fingerprint.length; offset++) pixels[offset * 4] = fingerprint[offset];
        const image = nativeImage.createFromBitmap(pixels, { width: 16, height: 16, scaleFactor: 1 });
        ensure(!image.isEmpty(), 'Unable to construct smoke image');
        return image;
      }
      const sample = sampleImage(210, 132);
      const png = sample.toPNG();
      const beforeImages = new Set(store.snapshot().entries.map(entry => entry.id));
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
      for (const [shelf, name] of [['clipboard', 'clipboardImageInClipboard'], ['screenshots', 'clipboardImageInScreenshots']]) {
        await check(name, async () => {
          await until(() => store.snapshot().entries.some(entry => !beforeImages.has(entry.id) && entry.shelf === shelf && entry.kind === 'image' && entry.source === 'clipboard'), name);
          const entry = store.snapshot().entries.find(entry => !beforeImages.has(entry.id) && entry.shelf === shelf && entry.kind === 'image' && entry.source === 'clipboard');
          const storedImage = nativeImage.createFromPath(store.filePath(entry.id));
          ensure(!storedImage.isEmpty() && storedImage.toBitmap().equals(sample.toBitmap()), 'Collected image pixels differ');
        });
      }

      await check('newScreenshotFolderImage', async () => {
        const filename = path.join(folder, 'smoke-folder-' + runId + '.png');
        const bytes = sampleImage(42, 214).toPNG();
        const split = Math.floor(bytes.length / 2);
        await fs.writeFile(filename, bytes.subarray(0, split));
        await delay(150);
        await fs.appendFile(filename, bytes.subarray(split));
        await until(() => store.snapshot().entries.some(entry => entry.source === 'screenshot-folder' && entry.name === path.basename(filename)), 'Screenshot folder collection');
        const entry = store.snapshot().entries.find(entry => entry.source === 'screenshot-folder' && entry.name === path.basename(filename));
        ensure((await fs.readFile(store.filePath(entry.id))).equals(bytes), 'Screenshot folder bytes differ');
      });
    }

    let imported;
    const source = path.join(output, 'smoke-source-' + runId + '.txt');
    const sourceBytes = Buffer.from('Handy Tray native drag fixture\r\n' + runId);
    await check('importSourcePreserved', async () => {
      await fs.writeFile(source, sourceBytes);
      [imported] = await store.importPaths([source], 'files', { source: 'smoke-test' });
      ensure(imported && (await fs.readFile(source)).equals(sourceBytes), 'Import changed source');
      ensure((await fs.readFile(store.filePath(imported.id))).equals(sourceBytes), 'Managed bytes differ');
    });
    if (imported) {
      await check('stageMoveProtected', async () => {
        const staged = await store.stageDrag(imported.id);
        ensure(path.resolve(staged) !== path.resolve(store.filePath(imported.id)), 'Drag points at original');
        await fs.rename(staged, path.join(output, 'smoke-received-' + runId + '.txt'));
        ensure((await fs.readFile(source)).equals(sourceBytes), 'Source changed after move');
        ensure((await fs.readFile(store.filePath(imported.id))).equals(sourceBytes), 'Vault changed after move');
      });
      await check('stageRegenerated', async () => {
        const staged = await store.stageDrag(imported.id);
        ensure(path.basename(staged) === imported.name && (await fs.readFile(staged)).equals(sourceBytes), 'Drag copy was not recreated');
      });
    }

    await bounded(collectors.stop(), 'stop collectors before captures');
    orbWindow.showInactive();
    await bounded(panelWindow.webContents.executeJavaScript("window.handy.showPanel('files')"), 'open panel for capture');
    await delay(250);
    for (const [name, window] of [['orb', orbWindow], ['panel', panelWindow]]) {
      await check(name + 'Capture', async () => {
        const capture = await window.webContents.capturePage();
        ensure(!capture.isEmpty() && capture.getSize().width > 0, 'Window capture is empty');
        const filename = path.join(output, name + '.png');
        await fs.writeFile(filename, capture.toPNG());
        report.artifacts[name] = filename;
      });
    }
    await check('rendererErrorsAbsent', async () => ensure(runtimeErrors.length === 0, 'Renderer errors were observed'));
  } catch (error) {
    const code = typeof error?.code === 'string' && /^[A-Z0-9_-]{1,32}$/.test(error.code) ? ` (${error.code})` : '';
    report.errors.push({ check: 'smokeSetup', message: '集成检查未能完成' + code });
  } finally {
    await bounded(collectors.stop(), 'stop collectors before clipboard restore').catch(() => {
      report.errors.push({ check: 'collectorsStopped', message: '结束检查时收集器未能停止' });
    });
    if (oldItems !== undefined) {
      await check('clipboardRestored', async () => {
        let lastError;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            if (oldItems.length === 0) clipboard.clear();
            else await clipboard.write(oldItems);
            return;
          }
          catch (error) { lastError = error; await delay(100); }
        }
        throw lastError;
      });
    } else if (!clipboardModified) {
      // A failed snapshot leaves the original clipboard untouched, but is not a passing smoke test.
      report.assertions.clipboardRestored = true;
    }
    oldItems = undefined;
    for (const remove of listeners) remove();
    if (!orbWindow.isDestroyed() && !originallyVisible.orb) orbWindow.hide();
    if (!panelWindow.isDestroyed() && !originallyVisible.panel) panelWindow.hide();
    report.runtimeErrors = runtimeErrors;
    report.finishedAt = new Date().toISOString();
    report.ok = Object.values(report.assertions).every(Boolean) && report.errors.length === 0;
    await store.flush();
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log('Handy Tray smoke report: ' + reportPath);
  return { ...report, reportPath };
}

module.exports = { runSmoke };
