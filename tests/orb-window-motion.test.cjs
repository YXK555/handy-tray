const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const mainFile = path.join(__dirname, '../src/main.cjs');
const mainSource = fs.readFileSync(mainFile, 'utf8');
const requireFromMain = createRequire(mainFile);

function motionHarness() {
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  let now = 0, nextTimer = 1, bounds, context;
  const cursor = { x: 1905, y: 540 };
  const timers = new Map();
  const webContents = { isLoadingMainFrame: () => false, send() {} };
  const native = {
    orb: { setBounds(value) { bounds = { ...value }; }, isDestroyed: () => false, webContents },
    panel: { hide() {}, isDestroyed: () => false, webContents },
    // Panel presentation is independent of the orb-motion behavior under test.
    panelVisibility: { hide() { vm.runInContext('panelVisible = false', context); } },
  };
  const electron = {
    app: {
      setName() {}, setPath() {}, on() {},
      getPath: () => path.join(__dirname, 'unused-profile'),
      requestSingleInstanceLock: () => true,
      // Evaluate the real module without starting collectors or native windows.
      whenReady: () => new Promise(() => {}),
    },
    protocol: { registerSchemesAsPrivileged() {} },
    screen: {
      getAllDisplays: () => [display], getPrimaryDisplay: () => display,
      getCursorScreenPoint: () => ({ ...cursor }), getDisplayNearestPoint: () => display,
    },
  };
  context = vm.createContext({
    __dirname: path.dirname(mainFile), process: { argv: [] }, console, native,
    Date: { now: () => now },
    require(name) {
      if (name === 'electron') return electron;
      if (name === 'node:fs') return { ...fs, mkdirSync() {} };
      return requireFromMain(name);
    },
    setInterval(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay, nextAt: now + delay });
      return id;
    },
    clearInterval: id => timers.delete(id),
  });
  vm.runInContext(mainSource, context, { filename: mainFile });
  vm.runInContext(`
    orbWindow = native.orb;
    panelWindow = native.panel;
    panelVisibility = native.panelVisibility;
    settings = { size: 54, transparency: 22, appearance: 'glass' };
    point = geometry.restore(null, screen.getPrimaryDisplay(), settings.size);
    reveal(false, true);
    reveal(true);
  `, context);

  return {
    bounds: () => ({ ...bounds }),
    press: () => vm.runInContext("pointer('down')", context),
    move(dx, dy) {
      cursor.x += dx;
      cursor.y += dy;
      vm.runInContext("pointer('move')", context);
    },
    advance(milliseconds) {
      const target = now + milliseconds;
      while (true) {
        const due = [...timers].filter(([, timer]) => timer.nextAt <= target)
          .sort((a, b) => a[1].nextAt - b[1].nextAt)[0];
        if (!due) break;
        const [id, timer] = due;
        now = timer.nextAt;
        timer.callback();
        if (timers.has(id)) timer.nextAt += timer.delay;
      }
      now = target;
    },
  };
}

test('pressing during edge reveal keeps the orb at its currently visible position', () => {
  const orb = motionHarness();
  orb.advance(16);
  const visible = orb.bounds();

  orb.press();

  assert.deepEqual(orb.bounds(), visible, 'pointerdown must not jump to the fully revealed endpoint');
});

test('a drag begun during reveal starts without a jump, follows the cursor, and stops competing reveal ticks', () => {
  const orb = motionHarness();
  orb.advance(16);
  orb.press();
  orb.advance(16);
  const visible = orb.bounds();

  orb.move(6, 0);
  assert.deepEqual(orb.bounds(), visible, 'crossing the drag threshold must anchor at the currently visible orb');

  orb.move(7, -4);
  const moved = { ...visible, x: visible.x + 7, y: visible.y - 4 };
  assert.deepEqual(orb.bounds(), moved, 'subsequent movement must follow the cursor displacement');

  orb.advance(400);
  assert.deepEqual(orb.bounds(), moved, 'a leftover reveal timer must not overwrite the dragged position');
});
