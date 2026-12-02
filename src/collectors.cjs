'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const runFile = promisify(execFile);
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_CHARS = 100000;
const IMAGE_TYPES = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'],
  ['image/gif', 'gif'], ['image/bmp', 'bmp'], ['image/tiff', 'tiff'], ['image/avif', 'avif'],
]);
const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif|bmp|tiff?|avif)$/i;
const hash = value => createHash('sha256').update(value).digest('hex');
const stamp = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;

async function discoverScreenshotFolders(picturesPath, { platform = process.platform, env = process.env } = {}) {
  const candidates = [];
  if (platform === 'win32') {
    try {
      const { stdout } = await runFile('reg.exe', [
        'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
        '/v', '{B7BEDE81-DF94-4682-A7D8-57A52620B86F}',
      ], { windowsHide: true, timeout: 2000, encoding: 'utf8' });
      const value = stdout.match(/REG_(?:EXPAND_)?SZ\s+(.+)/)?.[1]?.trim();
      if (value) {
        candidates.push(value.replace(/%([^%]+)%/g, (match, name) => {
          const key = Object.keys(env).find(candidate => candidate.toLowerCase() === name.toLowerCase());
          return key ? env[key] : match;
        }));
      }
    } catch { /* The default is valid when Windows has no redirected known folder. */ }
  }
  if (picturesPath) candidates.push(path.join(picturesPath, 'Screenshots'));
  for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    if (env[name]) candidates.push(path.join(env[name], 'Pictures', 'Screenshots'));
  }
  const found = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    const key = platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const stat = await fs.lstat(resolved);
      if (stat.isDirectory() && !stat.isSymbolicLink()) found.push(resolved);
    } catch { /* Missing optional screenshot folders are normal. */ }
  }
  return found;
}

function createCollectors({ clipboard, store, picturesPath, onStatus = () => {}, intervalMs = 400, platform = process.platform }) {
  if (!clipboard || typeof clipboard.read !== 'function') throw new TypeError('需要异步剪贴板读取接口');
  const pollMs = Math.max(10, Number(intervalMs) || 400);
  const folderMs = Math.max(50, pollMs * 5);
  let settings = { clipboardEnabled: true, screenshotsEnabled: true, screenshotFolders: undefined };
  let running = false;
  let epoch = 0;
  let clipboardTimer;
  let folderTimer;
  let queue = Promise.resolve();
  let clipboardQueued = false;
  let folderQueued = false;
  let lastFingerprint = null;
  let lastPublished = '';
  let clipboardError = '';
  let imageError = '';
  let folderError = '';
  let folders = new Map();
  let foldersNeedBaseline = true;

  function status() {
    const clipboardEnabled = running && settings.clipboardEnabled;
    const screenshotsEnabled = running && settings.screenshotsEnabled;
    const channel = (enabled, error) => ({
      enabled,
      state: !running ? 'stopped' : !enabled ? 'paused' : error ? 'error' : 'running',
      ...(enabled && error ? { error } : {}),
    });
    return {
      clipboard: channel(clipboardEnabled, clipboardError),
      screenshots: { ...channel(screenshotsEnabled, folderError || imageError), folders: [...folders.keys()] },
    };
  }

  function publish() {
    const value = status();
    const serialized = JSON.stringify(value);
    if (serialized !== lastPublished) {
      lastPublished = serialized;
      try { onStatus(value); } catch { /* A UI listener must not stop background collection. */ }
    }
  }

  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  const valid = token => running && token === epoch;

  async function readPayload() {
    const items = await clipboard.read();
    const pieces = [];
    const signatures = [];
    let textWarning = '';
    let imageWarning = '';
    for (const item of items.slice(0, 16)) {
      if (item.types.includes('text/plain')) {
        const blob = await item.getType('text/plain');
        if (blob.size > MAX_TEXT_CHARS * 4) {
          signatures.push(`text-too-large:${blob.size}`);
          textWarning = '剪贴板文字超过 100000 字符，已跳过';
        } else {
          const text = await blob.text();
          const key = `clipboard:text:${hash(text)}`;
          signatures.push(key);
          if (text.length > MAX_TEXT_CHARS) textWarning = '剪贴板文字超过 100000 字符，已跳过';
          else if (text.length) pieces.push({ kind: 'text', text, key });
        }
      }
      const mime = [...IMAGE_TYPES.keys()].find(type => item.types.includes(type));
      if (mime) {
        const blob = await item.getType(mime);
        if (blob.size > MAX_IMAGE_BYTES) {
          signatures.push(`image-too-large:${mime}:${blob.size}`);
          imageWarning = '剪贴板图片超过 100 MB，已跳过';
        } else if (blob.size) {
          const buffer = Buffer.from(await blob.arrayBuffer());
          const key = `image:${hash(buffer)}`;
          signatures.push(key);
          pieces.push({ kind: 'image', buffer, mime, key });
        }
      }
    }
    return { pieces, fingerprint: hash(signatures.join('\n')), textWarning, imageWarning };
  }

  async function collectClipboard(token, { baseline = false, manual = false } = {}) {
    if (!valid(token)) return { collected: 0 };
    if (!manual && !settings.clipboardEnabled && !settings.screenshotsEnabled) return { collected: 0 };
    let payload;
    try { payload = await readPayload(); }
    catch {
      if (valid(token)) {
        clipboardError = '暂时无法读取剪贴板，将自动重试';
        imageError = '暂时无法读取剪贴板图片，将自动重试';
        publish();
      }
      return { collected: 0 };
    }
    if (!valid(token)) return { collected: 0 };
    const unchanged = payload.fingerprint === lastFingerprint;
    const initial = lastFingerprint === null;
    lastFingerprint = payload.fingerprint;
    clipboardError = payload.textWarning || payload.imageWarning;
    imageError = payload.imageWarning;
    if (baseline || (!manual && (initial || unchanged))) {
      publish();
      return { collected: 0 };
    }
    let collected = 0;
    for (const piece of payload.pieces) {
      if (!valid(token)) break;
      try {
        if (piece.kind === 'text') {
          if (manual || settings.clipboardEnabled) {
            const saved = await store.addText(piece.text, 'clipboard', { source: 'clipboard', dedupeKey: piece.key });
            if (saved) collected++;
          }
        } else {
          for (const shelf of ['clipboard', 'screenshots']) {
            if (!valid(token)) break;
            if (shelf === 'clipboard' ? !(manual || settings.clipboardEnabled) : !settings.screenshotsEnabled) continue;
            const saved = await store.addBuffer(piece.buffer, {
              name: `剪贴板图片-${new Date().toISOString().replace(/[:.]/g, '-')}.${IMAGE_TYPES.get(piece.mime)}`,
              mime: piece.mime, shelf, source: 'clipboard', dedupeKey: piece.key,
            });
            if (saved) collected++;
          }
        }
      } catch {
        if (valid(token)) {
          clipboardError = '剪贴板内容未能保存，请检查本地存储空间';
          if (piece.kind === 'image') imageError = '剪贴板图片未能保存，请检查本地存储空间';
        }
      }
    }
    if (valid(token)) publish();
    return { collected };
  }

  async function scanFolders(token, baseline = false) {
    if (!valid(token) || !settings.screenshotsEnabled) return;
    let errorMessage = '';
    for (const [folder, files] of folders) {
      if (!valid(token)) break;
      try {
        const folderStat = await fs.lstat(folder);
        if (!folderStat.isDirectory() || folderStat.isSymbolicLink()) throw new Error('unsafe folder');
        const children = await fs.readdir(folder, { withFileTypes: true });
        const present = new Set();
        for (const child of children) {
          if (!valid(token)) break;
          if (!child.isFile() || child.isSymbolicLink() || !IMAGE_EXTENSION.test(child.name)) continue;
          const filename = path.join(folder, child.name);
          present.add(filename);
          try {
            const stat = await fs.lstat(filename);
            if (!stat.isFile() || stat.isSymbolicLink()) continue;
            const signature = stamp(stat);
            let observation = files.get(filename);
            if (baseline) {
              files.set(filename, { signature, committed: true, stable: 0, failures: 0, retryAt: 0 });
              continue;
            }
            if (!observation || observation.signature !== signature) {
              observation = { signature, committed: false, stable: 0, failures: 0, retryAt: 0 };
              files.set(filename, observation);
              continue;
            }
            if (observation.committed || ++observation.stable < 2 || Date.now() < observation.retryAt) continue;
            if (!stat.size) continue;
            if (stat.size > MAX_IMAGE_BYTES) {
              observation.committed = true;
              errorMessage = '截图图片超过 100 MB，已跳过';
              continue;
            }
            // Verify both the open file and path around reading; never follow child links.
            const handle = await fs.open(filename, 'r');
            let bytes;
            try {
              const opened = await handle.stat();
              if (stamp(opened) !== signature || opened.size > MAX_IMAGE_BYTES) continue;
              bytes = await handle.readFile();
              if (stamp(await handle.stat()) !== signature) continue;
            } finally { await handle.close(); }
            const current = await fs.lstat(filename);
            if (!current.isFile() || current.isSymbolicLink() || stamp(current) !== signature) continue;
            if (!valid(token) || !settings.screenshotsEnabled) break;
            // Commit this verified snapshot, not a path that could change while queued in the store.
            await store.addBuffer(bytes, {
              name: child.name, shelf: 'screenshots', source: 'screenshot-folder',
              dedupeKey: `screenshot-file:${hash(bytes)}`,
            });
            observation.committed = true;
          } catch (error) {
            if (!valid(token)) break;
            const observation = files.get(filename);
            if (observation) {
              observation.failures++;
              observation.retryAt = Date.now() + Math.min(60000, folderMs * (2 ** Math.min(observation.failures - 1, 7)));
              // Locked / synchronizing files may become readable later. Reject other bad inputs once.
              if (!['EBUSY', 'EACCES', 'EPERM', 'ENOENT', 'EIO'].includes(error.code)) observation.committed = true;
            }
            errorMessage = '部分截图暂时无法读取或保存，将继续监测';
          }
        }
        for (const filename of files.keys()) if (!present.has(filename)) files.delete(filename);
      } catch {
        errorMessage = '截图目录暂时无法访问，请检查目录设置';
      }
    }
    if (valid(token)) {
      folderError = errorMessage;
      publish();
    }
  }

  function clearTimers() {
    clearInterval(clipboardTimer);
    clearInterval(folderTimer);
    clipboardTimer = undefined;
    folderTimer = undefined;
  }

  function armTimers(token) {
    if (!valid(token)) return;
    if (settings.clipboardEnabled || settings.screenshotsEnabled) {
      clipboardTimer = setInterval(() => {
        if (clipboardQueued || !valid(token)) return;
        clipboardQueued = true;
        enqueue(() => collectClipboard(token)).finally(() => { clipboardQueued = false; });
      }, pollMs);
      clipboardTimer.unref?.();
    }
    if (settings.screenshotsEnabled) {
      folderTimer = setInterval(() => {
        if (folderQueued || !valid(token)) return;
        folderQueued = true;
        enqueue(() => scanFolders(token)).finally(() => { folderQueued = false; });
      }, folderMs);
      folderTimer.unref?.();
    }
  }

  function configure(next = {}) {
    const requested = {
      clipboardEnabled: next.clipboardEnabled ?? settings.clipboardEnabled,
      screenshotsEnabled: next.screenshotsEnabled ?? settings.screenshotsEnabled,
      screenshotFolders: Array.isArray(next.screenshotFolders)
        ? [...new Set(next.screenshotFolders.filter(value => typeof value === 'string' && value.trim()).map(value => path.resolve(value)))]
        : settings.screenshotFolders,
    };
    if (running && JSON.stringify(requested) === JSON.stringify(settings)) return queue.then(status);
    if (!running || !requested.screenshotsEnabled ||
      JSON.stringify(requested.screenshotFolders) !== JSON.stringify(settings.screenshotFolders)) foldersNeedBaseline = true;
    const token = ++epoch; // Invalidates reads immediately, before waiting for any begun write.
    running = true;
    settings = requested;
    clearTimers();
    publish();
    return enqueue(async () => {
      if (!valid(token)) return status();
      clipboardError = imageError = folderError = '';
      lastFingerprint = null;
      const resetFolders = foldersNeedBaseline;
      if (resetFolders) {
        const configured = settings.screenshotFolders ?? await discoverScreenshotFolders(picturesPath, { platform });
        if (!valid(token)) return status();
        folders = new Map(configured.map(folder => [folder, new Map()]));
      }
      await collectClipboard(token, { baseline: true });
      if (resetFolders) await scanFolders(token, true);
      if (valid(token)) {
        if (settings.screenshotsEnabled) foldersNeedBaseline = false;
        publish();
        armTimers(token);
      }
      return status();
    });
  }

  function start(next = {}) { return configure(next); }

  function captureNow() {
    const token = epoch;
    if (!running) return Promise.reject(new Error('收集器已停止'));
    return enqueue(() => collectClipboard(token, { manual: true }));
  }

  function suppressNext(write) {
    const token = ++epoch;
    clearTimers();
    return enqueue(async () => {
      try {
        if (typeof write === 'function') await write();
        if (valid(token)) await collectClipboard(token, { baseline: true });
      } finally {
        armTimers(token);
      }
    });
  }

  function stop() {
    ++epoch;
    running = false;
    foldersNeedBaseline = true;
    clearTimers();
    publish();
    return queue.then(() => undefined);
  }

  return { start, configure, captureNow, status, stop, suppressNext };
}

module.exports = { createCollectors, discoverScreenshotFolders };
