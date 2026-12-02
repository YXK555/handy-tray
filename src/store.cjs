'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const SHELVES = new Set(['files', 'screenshots', 'clipboard']);
const APPEARANCES = new Set(['glass', 'pig', 'rabbit', 'cat', 'bear', 'duck', 'panda', 'fox']);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const defaults = Object.freeze({ size: 54, transparency: 22, appearance: 'glass', clipboardEnabled: true, screenshotsEnabled: true, screenshotFolders: Object.freeze([]), launchAtLogin: false, autoHideOnBlur: false, position: null });
const clone = value => structuredClone(value);

function safeName(value) {
  let name = typeof value === 'string' ? value : '文件';
  name = name.split(/[\\/]/).pop().normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!name || /^\.+$/.test(name)) name = '文件';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
  if (name.length > 160) {
    const extension = path.extname(name).slice(0, 20);
    name = (name.slice(0, 160 - extension.length) + extension).replace(/[. ]+$/g, '');
  }
  return name;
}

function shelfValue(shelf) {
  if (!SHELVES.has(shelf)) throw new TypeError('Invalid tray shelf');
  return shelf;
}

function settingsPatch(patch, previous = defaults) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('Settings must be an object');
  const next = clone(previous);
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(defaults, key)) throw new TypeError(`Unknown setting: ${key}`);
    if (key === 'size' || key === 'transparency') {
      const [min, max] = key === 'size' ? [36, 96] : [0, 90];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new TypeError(`Invalid ${key}`);
      next[key] = value;
    } else if (['clipboardEnabled', 'screenshotsEnabled', 'launchAtLogin', 'autoHideOnBlur'].includes(key)) {
      if (typeof value !== 'boolean') throw new TypeError(`Invalid ${key}`);
      next[key] = value;
    } else if (key === 'appearance') {
      if (!APPEARANCES.has(value)) throw new TypeError('Invalid appearance');
      next[key] = value;
    } else if (key === 'screenshotFolders') {
      if (!Array.isArray(value) || value.length > 16 || value.some(item => typeof item !== 'string' || item.includes('\0') || !path.isAbsolute(item))) throw new TypeError('Screenshot folders must be absolute paths (maximum 16)');
      next[key] = [...new Set(value.map(item => path.resolve(item)))];
    } else if (key === 'position') {
      if (value === null) { next[key] = null; continue; }
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid position');
      const { displayId, xRatio, yRatio, edge } = value;
      if (!['number', 'string'].includes(typeof displayId) || (typeof displayId === 'number' && !Number.isFinite(displayId)) || (typeof displayId === 'string' && displayId.length > 128) || !Number.isFinite(xRatio) || xRatio < 0 || xRatio > 1 || !Number.isFinite(yRatio) || yRatio < 0 || yRatio > 1 || ![null, undefined, 'left', 'right', 'top', 'bottom', 'none'].includes(edge)) throw new TypeError('Invalid position');
      next[key] = { displayId, xRatio, yRatio, edge: edge || null };
    }
  }
  return next;
}

function rasterMime(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (bytes.length >= 14 && bytes.toString('ascii', 0, 2) === 'BM') return 'image/bmp';
  if (bytes.length >= 4 && ['49492a00', '4d4d002a'].includes(bytes.subarray(0, 4).toString('hex'))) return 'image/tiff';
  return null;
}

function fileMime(name) {
  return ({ '.txt': 'text/plain', '.csv': 'text/csv', '.pdf': 'application/pdf', '.json': 'application/json', '.zip': 'application/zip', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })[path.extname(name).toLowerCase()] || 'application/octet-stream';
}

function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Invalid content options');
  for (const key of ['source', 'dedupeKey']) {
    if (options[key] !== undefined && (typeof options[key] !== 'string' || options[key].length > (key === 'source' ? 128 : 2048))) throw new TypeError(`Invalid ${key}`);
  }
}

function entryList(state) { return [...state.entries, ...state.undo]; }

class TrayStore {
  constructor(dir, { onChange } = {}) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new TypeError('Store directory must be absolute');
    if (onChange !== undefined && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.dir = path.resolve(dir);
    this._vault = path.join(this.dir, 'vault');
    this._drag = path.join(this.dir, 'drag-cache');
    this._statePath = path.join(this.dir, 'store.json');
    this._backupPath = this._statePath + '.bak';
    this._onChange = onChange;
    this._state = null;
    this._queue = Promise.resolve();
    this._loading = null;
    this._garbage = new Map();
    this._recoveryWarning = null;
  }

  async load() {
    if (this._state) return this.snapshot();
    if (this._loading) return this._loading;
    this._loading = this._load();
    try { return await this._loading; } finally { this._loading = null; }
  }

  async _load() {
    await fsp.mkdir(this.dir, { recursive: true });
    for (const dir of [this._vault, this._drag]) await this._ensureDirectory(dir);
    let primaryError;
    try { this._state = await this._readState(this._statePath); }
    catch (error) { primaryError = error; }
    if (!this._state) {
      try {
        this._state = await this._readState(this._backupPath);
        this._recoveryWarning = '内容索引损坏或缺失，已从备份恢复；原始文件仍保留在内容库。';
        if (primaryError.code !== 'ENOENT') await fsp.copyFile(this._statePath, this._statePath + '.corrupt-' + Date.now(), fs.constants.COPYFILE_EXCL);
        await this._atomicWrite(this._statePath, JSON.stringify(this._state));
      } catch (backupError) {
        this._state = null;
        if (primaryError.code !== 'ENOENT' || backupError.code !== 'ENOENT') throw new Error('Content store is corrupt and cannot recover; managed files were preserved.', { cause: primaryError });
        const vaultFiles = await fsp.readdir(this._vault);
        if (vaultFiles.length) throw new Error('Content index is missing; cannot recover existing managed files automatically.');
        this._state = { version: 1, entries: [], settings: clone(defaults), undo: [], dedupe: {} };
        await this._atomicWrite(this._statePath, JSON.stringify(this._state));
      }
    }
    return this.snapshot();
  }

  async _readState(filename) {
    const info = await fsp.lstat(filename);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error('Invalid state file');
    if (info.size > 512 * 1024 * 1024) throw new Error('State file exceeds size limit');
    const value = JSON.parse(await fsp.readFile(filename, 'utf8'));
    if (!value || value.version !== 1 || !Array.isArray(value.entries) || !Array.isArray(value.undo) || !value.dedupe || typeof value.dedupe !== 'object' || Array.isArray(value.dedupe)) throw new Error('Invalid content index');
    const settings = settingsPatch(value.settings);
    const ids = new Set();
    for (const entry of entryList(value)) {
      if (!entry || !ID.test(entry.id) || ids.has(entry.id) || !SHELVES.has(entry.shelf) || !['file', 'image', 'text', 'link'].includes(entry.kind) || typeof entry.name !== 'string' || safeName(entry.name) !== entry.name || typeof entry.pinned !== 'boolean' || typeof entry.mime !== 'string' || !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > MAX_FILE_BYTES || typeof entry.addedAt !== 'string' || !Number.isFinite(Date.parse(entry.addedAt))) throw new Error('Invalid content entry');
      ids.add(entry.id);
      if (entry.kind === 'text' || entry.kind === 'link') {
        if (typeof entry.text !== 'string' || entry.text.length > 100000 || Buffer.byteLength(entry.text) !== entry.size) throw new Error('Invalid text entry');
      } else {
        const managed = this._binaryPath(entry);
        this._validateManagedFile(managed, this._vault);
        if ((await fsp.stat(managed)).size !== entry.size) throw new Error('Managed file size does not match index');
      }
    }
    if (Object.values(value.dedupe).some(key => typeof key !== 'string' || key.length > 4096)) throw new Error('Invalid dedupe state');
    return { version: 1, entries: value.entries.map(entry => this._publicEntry(entry)), settings, undo: value.undo.map(entry => this._publicEntry(entry)), dedupe: { ...value.dedupe } };
  }

  _publicEntry(entry) {
    const result = {};
    for (const key of ['id', 'shelf', 'kind', 'name', 'mime', 'size', 'addedAt', 'pinned', 'text', 'source']) if (entry[key] !== undefined) result[key] = clone(entry[key]);
    return result;
  }

  snapshot() {
    if (!this._state) throw new Error('Content store has not been loaded');
    const snapshot = { entries: clone(this._state.entries), settings: clone(this._state.settings), canUndo: this._state.undo.length > 0 };
    if (this._recoveryWarning) snapshot.recoveryWarning = this._recoveryWarning;
    return snapshot;
  }

  get(id) {
    if (!this._state) throw new Error('Content store has not been loaded');
    const entry = this._state.entries.find(item => item.id === id);
    if (!entry) throw new Error('Content entry not found');
    return clone(entry);
  }

  _binaryPath(entry) {
    if (!ID.test(entry.id) || safeName(entry.name) !== entry.name) throw new Error('Invalid managed filename');
    return this._ownedPath(this._vault, entry.id, entry.name);
  }

  filePath(id) {
    const entry = this.get(id);
    if (entry.kind === 'text' || entry.kind === 'link') throw new Error('Text content has no managed binary file');
    const filename = this._binaryPath(entry);
    this._validateManagedFile(filename, this._vault);
    return filename;
  }

  _ownedPath(base, ...parts) {
    const filename = path.resolve(base, ...parts);
    const relative = path.relative(base, filename);
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) throw new Error('Path escapes managed storage');
    return filename;
  }

  _validateManagedFile(filename, base) {
    this._ownedPath(base, path.relative(base, filename));
    for (const dir of [base, path.dirname(filename)]) {
      const stat = fs.lstatSync(dir);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid managed directory');
    }
    const stat = fs.lstatSync(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid managed file');
  }

  async _ensureDirectory(dir) {
    this._ownedPath(this.dir, path.relative(this.dir, dir));
    let current = this.dir;
    const rootInfo = await fsp.lstat(current);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Managed directory cannot be a symbolic link');
    for (const part of path.relative(this.dir, dir).split(path.sep)) {
      current = path.join(current, part);
      await fsp.mkdir(current).catch(error => { if (error.code !== 'EEXIST') throw error; });
      const info = await fsp.lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Managed directory cannot be a symbolic link');
    }
  }

  _mutate(operation) {
    const work = this._queue.then(async () => {
      if (!this._state) throw new Error('Content store has not been loaded');
      const before = this._state;
      const draft = clone(before);
      this._newFiles = [];
      try {
        const { changed, result } = await operation(draft);
        if (!changed) return clone(result);
        this._retain(draft);
        // The previous complete index is backed up before the new one is replaced.
        await this._atomicWrite(this._backupPath, JSON.stringify(before));
        await this._atomicWrite(this._statePath, JSON.stringify(draft));
        this._state = draft;
        this._newFiles = [];
        await this._cleanRemovedFiles(before, draft);
        if (this._onChange) { try { this._onChange(this.snapshot()); } catch { /* A UI listener cannot roll back a committed write. */ } }
        return clone(result);
      } catch (error) {
        for (const entry of this._newFiles) await this._discardUncommitted(entry);
        throw error;
      } finally { this._newFiles = []; }
    });
    this._queue = work.catch(() => {});
    return work;
  }

  async _atomicWrite(filename, contents) {
    const temporary = filename + '.' + randomUUID() + '.tmp';
    let handle;
    try {
      handle = await fsp.open(temporary, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(temporary, filename);
    } finally {
      if (handle) await handle.close().catch(() => {});
      await fsp.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }

  _retain(state) {
    let unpinned = 0;
    state.entries = state.entries.filter(entry => entry.shelf !== 'clipboard' || entry.pinned || ++unpinned <= 200);
  }

  async _cleanRemovedFiles(before, current) {
    const live = new Set(entryList(current).map(entry => entry.id));
    const backup = new Set(entryList(before).map(entry => entry.id));
    for (const entry of entryList(before)) if (!live.has(entry.id) && ['file', 'image'].includes(entry.kind)) this._garbage.set(entry.id, entry);
    for (const [id, entry] of this._garbage) {
      if (live.has(id)) { this._garbage.delete(id); continue; }
      if (backup.has(id)) continue;
      try {
        const filename = this._binaryPath(entry);
        this._validateManagedFile(filename, this._vault);
        await fsp.unlink(filename);
        await fsp.rmdir(path.dirname(filename));
        this._garbage.delete(id);
      } catch (error) {
        if (error.code === 'ENOENT') this._garbage.delete(id);
        // Unknown files, links and locked files are preserved rather than recursively removed.
      }
    }
  }

  async _discardUncommitted(entry) {
    const filename = this._binaryPath(entry);
    try {
      this._validateManagedFile(filename, this._vault);
      await fsp.unlink(filename);
    } catch (error) { if (error.code !== 'ENOENT') return; }
    try {
      const directory = path.dirname(filename);
      const info = await fsp.lstat(directory);
      if (info.isDirectory() && !info.isSymbolicLink()) await fsp.rmdir(directory);
    } catch { /* Preserve unknown content and retain the original transaction error. */ }
  }

  _dedupe(state, shelf, options, commit = false) {
    if (!options.dedupeKey) return false;
    const scope = JSON.stringify([shelf, options.source || 'manual']);
    if (state.dedupe[scope] === options.dedupeKey) return true;
    if (commit) state.dedupe[scope] = options.dedupeKey;
    return false;
  }

  _entry(name, shelf, kind, mime, size, options) {
    const entry = { id: randomUUID(), shelf, kind, name: safeName(name), mime, size, addedAt: new Date().toISOString(), pinned: false };
    if (options.source) entry.source = options.source;
    return entry;
  }

  async _storeBuffer(bytes, options) {
    if (bytes.length > MAX_FILE_BYTES) throw new Error('File exceeds 100 MB size limit');
    const mime = rasterMime(bytes);
    if (options.shelf === 'screenshots' && !mime) throw new TypeError('Screenshots must be raster images');
    if (options.mime && options.mime.startsWith('image/') && options.mime !== mime) throw new TypeError('Image bytes do not match the supplied raster MIME type');
    const entry = this._entry(options.name || (mime ? '图片.png' : '文件.bin'), options.shelf, mime ? 'image' : 'file', mime || fileMime(options.name || ''), bytes.length, options);
    const filename = this._binaryPath(entry);
    await this._ensureDirectory(path.dirname(filename));
    this._newFiles.push(entry);
    await fsp.writeFile(filename, bytes, { flag: 'wx', mode: 0o600 });
    return entry;
  }

  addBuffer(buffer, options = {}) {
    return this._mutate(async state => {
      validateOptions(options);
      const shelf = shelfValue(options.shelf || 'files');
      if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) throw new TypeError('Content must be a buffer');
      if (options.mime !== undefined && typeof options.mime !== 'string') throw new TypeError('Invalid MIME type');
      if (this._dedupe(state, shelf, options)) return { changed: false, result: null };
      const entry = await this._storeBuffer(Buffer.from(buffer), { ...options, shelf });
      state.entries.unshift(entry);
      this._dedupe(state, shelf, options, true);
      return { changed: true, result: entry };
    });
  }

  importPaths(paths, shelf = 'files', options = {}) {
    return this._mutate(async state => {
      shelfValue(shelf);
      validateOptions(options);
      if (!Array.isArray(paths) || paths.length > 500 || paths.some(filename => typeof filename !== 'string' || !path.isAbsolute(filename))) throw new TypeError('Import requires absolute file paths');
      if (this._dedupe(state, shelf, options)) return { changed: false, result: [] };
      const added = [];
      for (const filename of paths) {
        const stat = await fsp.lstat(filename);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        if (stat.size > MAX_FILE_BYTES) throw new Error('File exceeds 100 MB size limit');
        const handle = await fsp.open(filename, 'r');
        let bytes;
        try {
          const opened = await handle.stat();
          if (!opened.isFile()) continue;
          if (opened.size > MAX_FILE_BYTES) throw new Error('File exceeds 100 MB size limit');
          bytes = await handle.readFile();
        } finally { await handle.close(); }
        if (shelf === 'screenshots' && !rasterMime(bytes)) continue;
        added.push(await this._storeBuffer(bytes, { ...options, shelf, name: path.basename(filename) }));
      }
      if (!added.length) return { changed: false, result: [] };
      state.entries.unshift(...added.reverse());
      this._dedupe(state, shelf, options, true);
      return { changed: true, result: added.reverse() };
    });
  }

  addText(text, shelf = 'clipboard', options = {}) {
    return this._mutate(async state => {
      shelfValue(shelf);
      validateOptions(options);
      if (typeof text !== 'string') throw new TypeError('Text content must be a string');
      if (text.length > 100000) throw new Error('Text exceeds the 100000 character limit');
      if (shelf === 'screenshots') throw new TypeError('Screenshots must be raster images');
      const size = Buffer.byteLength(text);
      if (size > MAX_FILE_BYTES) throw new Error('Text exceeds 100 MB size limit');
      if (!text || this._dedupe(state, shelf, options)) return { changed: false, result: null };
      let kind = 'text';
      try { if (text.trim() === text && ['http:', 'https:'].includes(new URL(text).protocol)) kind = 'link'; } catch { /* Ordinary text. */ }
      const label = text.trim().replace(/\s+/g, ' ').slice(0, 48) || '空白文本';
      const entry = this._entry(label + '.txt', shelf, kind, 'text/plain', size, options);
      entry.text = text;
      state.entries.unshift(entry);
      this._dedupe(state, shelf, options, true);
      return { changed: true, result: entry };
    });
  }

  setPinned(id, pinned) {
    return this._mutate(async state => {
      if (typeof pinned !== 'boolean') throw new TypeError('Pinned must be a boolean');
      const entry = state.entries.find(item => item.id === id);
      if (!entry) throw new Error('Content entry not found');
      const changed = entry.pinned !== pinned;
      entry.pinned = pinned;
      return { changed, result: entry };
    });
  }

  remove(ids) {
    return this._mutate(async state => {
      if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !ID.test(id))) throw new TypeError('Invalid entry IDs');
      const removed = state.entries.filter(entry => ids.includes(entry.id));
      if (!removed.length) return { changed: false, result: [] };
      state.undo = removed;
      state.entries = state.entries.filter(entry => !ids.includes(entry.id));
      return { changed: true, result: removed };
    });
  }

  clear(shelf) {
    return this._mutate(async state => {
      shelfValue(shelf);
      const removed = state.entries.filter(entry => entry.shelf === shelf && !entry.pinned);
      if (!removed.length) return { changed: false, result: [] };
      state.undo = removed;
      state.entries = state.entries.filter(entry => entry.shelf !== shelf || entry.pinned);
      return { changed: true, result: removed };
    });
  }

  undo() {
    return this._mutate(async state => {
      const restored = state.undo;
      if (!restored.length) return { changed: false, result: [] };
      state.entries = [...state.entries, ...restored].sort((a, b) => b.addedAt.localeCompare(a.addedAt));
      state.undo = [];
      return { changed: true, result: restored };
    });
  }

  saveSettings(patch) {
    return this._mutate(async state => {
      const next = settingsPatch(patch, state.settings);
      const changed = JSON.stringify(next) !== JSON.stringify(state.settings);
      state.settings = next;
      return { changed, result: next };
    });
  }

  stageDrag(id) {
    const work = this._queue.then(async () => {
      const entry = this.get(id);
      const directory = this._ownedPath(this._drag, entry.id);
      await this._ensureDirectory(directory);
      const destination = this._ownedPath(this._drag, entry.id, entry.name);
      // Replacing a complete fresh copy also avoids trusting files modified by recipients.
      const temporary = destination + '.' + randomUUID() + '.tmp';
      try {
        if (entry.kind === 'text' || entry.kind === 'link') await fsp.writeFile(temporary, entry.text, { flag: 'wx', mode: 0o600 });
        else await fsp.copyFile(this.filePath(id), temporary, fs.constants.COPYFILE_EXCL);
        await fsp.rename(temporary, destination);
      } finally { await fsp.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
      return destination;
    });
    this._queue = work.catch(() => {});
    return work;
  }

  flush() { return this._queue; }
}

module.exports = { TrayStore, MAX_FILE_BYTES, defaults, safeName };
