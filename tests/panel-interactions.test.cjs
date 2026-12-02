const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const mainFile = path.join(__dirname, '../src/main.cjs');
const mainSource = fs.readFileSync(mainFile, 'utf8');
const requireFromMain = createRequire(mainFile);
const autoHideModule = require('../src/panel-auto-hide.cjs');

function interactionHarness() {
  let now = 0, nextTimer = 1, menuCallback;
  const timers = new Map(), handlers = new Map();
  function schedule(callback, delay) {
    const id = nextTimer++;
    timers.set(id, { callback, due: now + delay });
    return id;
  }
  const cancel = id => timers.delete(id);
  function nativeWindow(name) {
    const window = new EventEmitter();
    Object.assign(window, {
      focused: false, visible: false, hides: 0,
      isDestroyed: () => false,
      isFocused() { return this.focused; },
      isVisible() { return this.visible; },
      setOpacity() {},
      show() { this.visible = true; },
      focus() { this.focused = true; this.emit('focus'); },
      hide() { this.visible = false; this.focused = false; this.hides++; this.emit('blur'); },
      webContents: { mainFrame: { url: `handy://app/${name}.html` }, isLoadingMainFrame: () => false, send() {} },
    });
    return window;
  }
  const native = { orb: nativeWindow('orb'), panel: nativeWindow('panel') };
  function focusOutside() {
    for (const window of [native.panel, native.orb]) {
      if (!window.focused) continue;
      window.focused = false;
      window.emit('blur');
    }
  }
  const electron = {
    app: {
      setName() {}, setPath() {}, on() {},
      getPath: () => path.join(__dirname, 'unused-profile'),
      requestSingleInstanceLock: () => true,
      whenReady: () => new Promise(() => {}),
    },
    protocol: { registerSchemesAsPrivileged() {} },
    ipcMain: { handle: (name, callback) => handlers.set(name, callback), on() {} },
    Menu: { buildFromTemplate: () => ({ popup(options) { menuCallback = options.callback; focusOutside(); } }) },
  };
  const context = vm.createContext({
    __dirname: path.dirname(mainFile), process: { argv: [] }, console, native,
    require(name) {
      if (name === 'electron') return electron;
      if (name === 'node:fs') return { ...fs, mkdirSync() {} };
      if (name === './panel-auto-hide.cjs') return {
        createPanelAutoHide: options => autoHideModule.createPanelAutoHide({ ...options, schedule, cancel }),
      };
      return requireFromMain(name);
    },
  });
  vm.runInContext(mainSource, context, { filename: mainFile });
  vm.runInContext(`
    orbWindow = native.orb;
    panelWindow = native.panel;
    settings = { autoHideOnBlur: true, clipboardEnabled: false, screenshotsEnabled: false };
    panelVisibility = createPanelVisibility({ window: panelWindow, duration: 0 });
    panelVisibility.show();
    registerIPC();
  `, context);

  // Execute the real startup wiring without starting persistence or collectors.
  const setupStart = mainSource.indexOf('  panelAutoHide=createPanelAutoHide(');
  const setupEnd = mainSource.indexOf('  collectors=createCollectors(', setupStart);
  if (setupStart < 0 || setupEnd < 0) throw new Error('Cannot locate the native focus wiring in main.cjs');
  vm.runInContext(mainSource.slice(setupStart, setupEnd), context, { filename: mainFile });

  return {
    panel: native.panel,
    pending: () => timers.size,
    openMenu: () => handlers.get('handy:menu')({ sender: native.orb.webContents, senderFrame: native.orb.webContents.mainFrame }),
    dismissMenuOutside() { focusOutside(); menuCallback(); },
    focusOrb() {
      native.panel.focused = false;
      native.panel.emit('blur');
      native.orb.focus();
    },
    focusOutside,
    advance(milliseconds) {
      const target = now + milliseconds;
      while (true) {
        const next = [...timers].sort((a, b) => a[1].due - b[1].due)[0];
        if (!next || next[1].due > target) break;
        const [id, timer] = next;
        now = timer.due;
        timers.delete(id);
        timer.callback();
      }
      now = target;
    },
  };
}

test('dismissing the protected orb menu into another app schedules one panel hide', async () => {
  const app = interactionHarness();
  await app.openMenu();
  app.advance(500);
  assert.equal(app.panel.isVisible(), true, 'the native menu must protect its panel while open');

  app.dismissMenuOutside();
  assert.equal(app.pending(), 1, 'ending menu protection must recheck the outside focus');
  app.advance(99);
  assert.equal(app.panel.hides, 0);
  app.advance(1);
  assert.equal(app.panel.isVisible(), false);
  assert.equal(app.panel.hides, 1);
  app.advance(1000);
  assert.equal(app.panel.hides, 1);
});

test('focus moving from the panel through its orb to another app still hides the panel', () => {
  const app = interactionHarness();
  app.focusOrb();
  app.advance(200);
  assert.equal(app.panel.isVisible(), true, 'focus on the companion orb must keep the panel open');

  app.focusOutside();
  app.advance(100);

  assert.equal(app.panel.isVisible(), false, 'the orb losing focus outside must recheck panel auto hide');
  assert.equal(app.panel.hides, 1);
});
