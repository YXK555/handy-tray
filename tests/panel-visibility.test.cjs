'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPanelVisibility } = require('../src/panel-visibility.cjs');
const turn = () => new Promise(resolve => setImmediate(resolve));

function fixture({ immediate = false } = {}) {
  const calls = [], changes = [], openings = [], errors = [], preparations = [], runs = [];
  let finished;
  const window = {
    visible: false, focused: false, opacity: 1, ignored: false,
    isVisible() { return this.visible; }, isFocused() { return this.focused; },
    setOpacity(value) { this.opacity = value; calls.push(['opacity', value]); },
    setIgnoreMouseEvents(value) { this.ignored = value; calls.push(['ignore', value]); },
    show() { this.visible = true; calls.push(['show']); },
    focus() { this.focused = true; calls.push(['focus']); },
    hide() { this.visible = false; this.focused = false; calls.push(['hide']); },
  };
  const animator = {
    failRun: false,
    prepare(value) { calls.push(['prepare', value]); return new Promise((resolve, reject) => preparations.push({ ...value, resolve, reject })); },
    run(value) { if (this.failRun) throw new Error('animation transport failed'); runs.push(value); calls.push(['run', value]); },
    hide() { calls.push(['overlay-hide']); },
    onFinished(callback) { finished = callback; },
    dispose() { calls.push(['animator-dispose']); },
  };
  const visibility = createPanelVisibility({ window, ...(immediate ? { duration: 0 } : { animator }), onOpening: value => openings.push(value), onChange: value => changes.push(value), onError: error => errors.push(error) });
  async function ready(index = preparations.length - 1) { preparations[index].resolve(); await turn(); }
  function finish(id, open) { finished({ id, open }); }
  async function openFully() { visibility.show('files'); await ready(); finish(preparations.at(-1).id, true); }
  return { visibility, window, animator, calls, changes, openings, errors, preparations, runs, ready, finish, openFully };
}

test('opening waits for prepared animation and hands off to live panel before hiding overlay', async () => {
  const { visibility, window, calls, changes, openings, preparations, runs, ready, finish } = fixture();
  visibility.show('files');
  assert.equal(visibility.isOpen(), true);
  assert.equal(window.visible, true);
  assert.equal(window.opacity, 0);
  assert.equal(window.ignored, true);
  assert.ok(calls.findIndex(call => call[0] === 'opacity' && call[1] === 0) < calls.findIndex(call => call[0] === 'show'));
  assert.ok(calls.findIndex(call => call[0] === 'ignore' && call[1] === true) < calls.findIndex(call => call[0] === 'show'));
  assert.deepEqual(openings, [{ wasVisible: false }]);
  assert.deepEqual(changes[0], { open: true, phase: 'opening', shelf: 'files' });
  assert.equal(preparations.length, 1);
  assert.equal(preparations[0].fromOpen, false);
  assert.equal(runs.length, 0);
  await ready();
  assert.equal(window.opacity, 0);
  assert.equal(window.ignored, true);
  assert.deepEqual(runs, [{ id: preparations[0].id, open: true }]);
  finish(preparations[0].id, true);
  assert.equal(window.opacity, 1);
  assert.equal(window.ignored, false);
  assert.equal(window.visible, true);
  assert.deepEqual(calls.slice(-3), [['opacity', 1], ['ignore', false], ['overlay-hide']]);
  assert.deepEqual(changes.at(-1), { open: true, phase: 'shown' });
});

test('closing preserves live pixels during capture and hides only after matching completion', async () => {
  const { visibility, window, preparations, runs, changes, ready, finish, openFully } = fixture();
  await openFully(); visibility.hide();
  assert.equal(visibility.isOpen(), false);
  assert.equal(window.visible, true);
  assert.equal(window.opacity, 1);
  assert.equal(preparations[1].fromOpen, true);
  assert.deepEqual(changes.at(-1), { open: false, phase: 'closing' });
  await ready();
  assert.equal(window.opacity, 0);
  assert.equal(window.ignored, true);
  assert.equal(window.visible, true);
  assert.deepEqual(runs.at(-1), { id: preparations[1].id, open: false });
  finish(preparations[1].id, false);
  assert.equal(window.visible, false);
  assert.deepEqual(changes.at(-1), { open: false, phase: 'hidden' });
});

test('redundant show changes shelf and refocuses without recapture or timeline reset', async () => {
  const { visibility, window, preparations, runs, openings, calls, changes, ready } = fixture();
  visibility.show('files'); visibility.show('screenshots'); await ready();
  const count = calls.length;
  visibility.show(); assert.equal(calls.length, count);
  window.focused = false; visibility.show('clipboard');
  assert.equal(window.focused, true);
  assert.equal(preparations.length, 1);
  assert.equal(runs.length, 1);
  assert.equal(openings.length, 1);
  assert.deepEqual(changes.at(-1), { open: true, phase: 'shown', shelf: 'clipboard' });
});

test('rapid reversal reuses one timeline and ignores wrong-target completion', async () => {
  const { visibility, window, preparations, runs, ready, finish, openings } = fixture();
  visibility.show(); await ready();
  const id = preparations[0].id;
  visibility.hide(); visibility.show();
  assert.deepEqual(runs, [{ id, open: true }, { id, open: false }, { id, open: true }]);
  assert.equal(preparations.length, 1);
  assert.deepEqual(openings.at(-1), { wasVisible: true });
  finish(id, false); assert.equal(window.visible, true); assert.equal(window.opacity, 0);
  finish(id, true); assert.equal(window.opacity, 1); assert.equal(visibility.isOpen(), true);
});

test('reopening during pending close capture keeps the settled frame without running animation', async () => {
  const { visibility, window, preparations, runs, calls, ready, openFully } = fixture();
  await openFully(); visibility.hide(); visibility.show();
  const afterReverse = calls.length;
  await ready();
  assert.equal(preparations.length, 2); assert.equal(runs.length, 1);
  assert.equal(window.opacity, 1); assert.equal(window.visible, true);
  assert.ok(!calls.slice(afterReverse).some(call => call[0] === 'opacity' && call[1] === 0));
});

test('canceling a pending opening never runs or exposes its stale snapshot', async () => {
  const { visibility, window, runs, changes, ready } = fixture();
  visibility.show(); visibility.hide(); await ready();
  assert.equal(runs.length, 0); assert.equal(window.visible, false); assert.equal(window.opacity, 0);
  assert.deepEqual(changes.at(-1), { open: false, phase: 'hidden' });
});

test('completion from an earlier capture cannot settle a newer close', async () => {
  const { visibility, window, preparations, ready, finish, openFully } = fixture();
  await openFully(); const old = preparations[0].id;
  visibility.hide(); await ready();
  finish(old, false); assert.equal(window.visible, true);
  finish(preparations[1].id, false); assert.equal(window.visible, false);
});

test('rapid pending and running toggles settle the final desired closed state', async () => {
  const { visibility, window, preparations, runs, ready, finish } = fixture();
  visibility.toggle(); visibility.toggle(); visibility.toggle(); await ready();
  visibility.toggle(); visibility.toggle(); visibility.toggle();
  const id = preparations[0].id;
  assert.equal(preparations.length, 1); assert.deepEqual(runs.at(-1), { id, open: false });
  finish(id, true); assert.equal(window.visible, true);
  finish(id, false); assert.equal(visibility.isOpen(), false); assert.equal(window.visible, false);
});

test('capture failure settles desired state and permits a later animation', async () => {
  const { visibility, window, preparations, errors, ready, finish } = fixture();
  visibility.show(); preparations[0].reject(new Error('capture failed')); await turn();
  assert.equal(window.visible, true); assert.equal(window.opacity, 1); assert.equal(window.ignored, false);
  assert.equal(errors.length, 1);
  visibility.hide(); await ready(); finish(preparations[1].id, false);
  assert.equal(window.visible, false);
});

test('run failure cannot leave an invisible interactive panel stuck open', async () => {
  const { visibility, window, animator, errors, ready, openFully } = fixture();
  await openFully(); animator.failRun = true;
  visibility.hide(); await ready();
  assert.equal(window.visible, false); assert.equal(window.opacity, 0); assert.equal(errors.length, 1);
});

test('dispose invalidates pending capture and completion callbacks', async () => {
  const { visibility, window, preparations, calls, runs, ready, finish } = fixture();
  visibility.show(); const count = calls.length; visibility.dispose();
  await ready(); finish(preparations[0].id, true);
  visibility.hide(); visibility.show(); visibility.toggle();
  assert.equal(runs.length, 0); assert.equal(window.opacity, 0);
  assert.deepEqual(calls.slice(count), [['animator-dispose']]);
});

test('without an animator zero-duration compatibility shows and hides immediately', () => {
  const { visibility, window } = fixture({ immediate: true });
  visibility.show(); assert.equal(window.opacity, 1); assert.equal(window.visible, true);
  visibility.hide(); assert.equal(window.opacity, 0); assert.equal(window.visible, false);
});

test('close retains live pixels until actual presentation acknowledgement, including a delayed frame', async () => {
  const f=fixture();await f.openFully();let acknowledge;
  f.animator.present=()=>new Promise(resolve=>{acknowledge=resolve;});
  f.visibility.hide();await f.ready();
  assert.equal(f.window.opacity,1,'prepared pixels alone must not remove live pixels');
  assert.equal(f.runs.length,1,'closing must not begin before presentation');
  acknowledge();await turn();
  assert.equal(f.window.opacity,0);
  assert.equal(f.runs.at(-1).open,false);
});

test('reopening before presentation acknowledgement never hides the live panel', async () => {
  const f=fixture();await f.openFully();let acknowledge;
  f.animator.present=()=>new Promise(resolve=>{acknowledge=resolve;});
  f.visibility.hide();await f.ready();f.visibility.show();const count=f.calls.length;
  acknowledge();await turn();
  assert.equal(f.window.opacity,1);
  assert.ok(!f.calls.slice(count).some(c=>c[0]==='opacity'&&c[1]===0));
});
