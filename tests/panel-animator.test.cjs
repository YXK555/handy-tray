'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createPanelAnimator } = require('../src/panel-animator.cjs');

function fixture(capture) {
  const ipcMain = new EventEmitter(), messages = [], calls = [];
  const motionWindow = {
    visible: false, opacity: 1,
    isVisible() { return this.visible; },
    setOpacity(value) { this.opacity = value; calls.push(['opacity', value]); },
    setIgnoreMouseEvents: value => calls.push(['ignore', value]),
    setBounds: bounds => calls.push(['bounds', bounds]),
    showInactive() { this.visible = true; calls.push(['show']); },
    hide() { this.visible = false; calls.push(['hide']); },
    webContents: { mainFrame: { url: 'handy://app/motion.html' }, isDestroyed: () => false, send: (channel, value) => messages.push({ channel, value }) },
  };
  const panelWindow = {
    getBounds: () => ({ x: 900, y: 100, width: 432, height: 640 }),
    webContents: { capturePage: capture || (async () => ({ isEmpty: () => false, getSize: () => ({width: 1, height: 1}), toBitmap: () => Buffer.from([32,64,128,128]), toDataURL: () => { throw new Error('Synchronous PNG encoding must not run'); } })) },
  };
  const animator = createPanelAnimator({ panelWindow, motionWindow, ipcMain, getOrbBounds: () => ({ x: 1380, y: 390, width: 54, height: 54 }), timeout: 100 });
  const event = { sender: motionWindow.webContents, senderFrame: motionWindow.webContents.mainFrame };
  return { animator, motionWindow, ipcMain, event, messages, calls, emit: value => ipcMain.emit('handy:motion-event', event, value) };
}
const turn = () => new Promise(resolve => setImmediate(resolve));

test('persistent native surface swaps prepared pixels without restarting its desktop show animation', async t => {
  const f = fixture(); t.after(() => f.animator.dispose());
  const prepared = f.animator.prepare({ id: 1, fromOpen: false });
  await turn();
  assert.equal(f.motionWindow.visible, true);
  assert.equal(f.motionWindow.opacity, 0);
  assert.deepEqual(f.calls[0], ['ignore', true]);
  const message = f.messages[0].value;
  assert.equal(message.type, 'prepare');
  assert.equal(message.fromOpen, false);
  assert.deepEqual([...message.bitmap.pixels], [32,64,128,128]);
  assert.equal(message.image, undefined);
  assert.equal(message.geometry.canvas.x + message.geometry.orb.x, 1407);
  f.emit({ type: 'ready', id: 1 }); await prepared;
  const presented = f.animator.present({id:1});
  f.emit({type:'presented',id:1});await presented;
  const shows = f.calls.filter(call => call[0] === 'show').length;
  const count = f.calls.filter(call => call[0] === 'bounds').length;
  f.animator.run({ id: 1, open: true });
  f.animator.run({ id: 1, open: false });
  assert.equal(f.motionWindow.visible, true);
  assert.equal(f.motionWindow.opacity, 1);
  assert.equal(f.calls.filter(call => call[0] === 'show').length, shows);
  f.animator.hide();
  assert.equal(f.motionWindow.visible, true);
  assert.equal(f.motionWindow.opacity, 0);
  assert.equal(f.calls.filter(call => call[0] === 'show').length, shows);
  assert.equal(f.calls.filter(call => call[0] === 'bounds').length, count);
  assert.deepEqual(f.messages.filter(message => message.value.type === 'run').at(-1).value, { type: 'run', id: 1, open: false });
});

test('only the dedicated top frame may acknowledge or complete animation', async t => {
  const f = fixture(); t.after(() => f.animator.dispose());
  let ready = false, completions = [];
  f.animator.onFinished(value => completions.push(value));
  const prepared = f.animator.prepare({ id: 7, fromOpen: true }).then(() => { ready = true; });
  await turn();
  f.ipcMain.emit('handy:motion-event', { sender: {}, senderFrame: f.event.senderFrame }, { type: 'ready', id: 7 });
  f.ipcMain.emit('handy:motion-event', { sender: f.event.sender, senderFrame: { url: 'handy://app/motion.html' } }, { type: 'ready', id: 7 });
  f.emit({ type: 'ready', id: 6 }); await turn(); assert.equal(ready, false);
  f.emit({ type: 'ready', id: 7 }); await prepared;
  f.animator.run({ id: 7, open: false });
  f.emit({ type: 'finished', id: 7, open: true });
  f.emit({ type: 'finished', id: 6, open: false });
  assert.equal(completions.length, 0);
  f.emit({ type: 'finished', id: 7, open: false });
  assert.deepEqual(completions, [{ id: 7, open: false }]);
  f.animator.hide();
  f.emit({ type: 'finished', id: 7, open: false });
  assert.equal(completions.length, 1);
});

test('cancel during capture cannot later show or prepare an obsolete image', async t => {
  let completeCapture;
  const f = fixture(() => new Promise(resolve => { completeCapture = resolve; }));
  t.after(() => f.animator.dispose());
  const prepared = f.animator.prepare({ id: 2, fromOpen: true });
  f.animator.hide();
  completeCapture({ isEmpty: () => false, toDataURL: () => 'image' });
  await assert.rejects(prepared, /取消/);
  assert.equal(f.motionWindow.visible, false);
  assert.ok(!f.messages.some(message => message.value.type === 'prepare'));
});

test('decode failure rejects preparation and disposal removes the IPC listener', async () => {
  const f = fixture();
  const prepared = f.animator.prepare({ id: 3, fromOpen: false });
  await turn(); f.emit({ type: 'error', id: 3 });
  await assert.rejects(prepared, /准备完成/);
  f.animator.dispose();
  assert.equal(f.ipcMain.listenerCount('handy:motion-event'), 0);
  assert.equal(f.motionWindow.visible, false);
});
