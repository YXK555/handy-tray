'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPanelAutoHide } = require('../src/panel-auto-hide.cjs');

function fixture(options = {}) {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  const state = { enabled: false, open: true, protected: false, focused: false, hides: 0 };
  const controller = createPanelAutoHide({
    isEnabled: () => state.enabled,
    isOpen: () => state.open,
    isProtected: () => state.protected,
    isFocused: () => state.focused,
    hide: () => { state.hides++; state.open = false; },
    schedule: (callback, delay) => {
      const id = nextId++;
      timers.set(id, { callback, due: now + delay });
      return id;
    },
    cancel: id => timers.delete(id),
    ...options,
  });
  function advance(milliseconds) {
    const target = now + milliseconds;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
      if (!next || next[1].due > target) break;
      const [id, timer] = next;
      now = timer.due;
      timers.delete(id);
      timer.callback();
    }
    now = target;
  }
  return { controller, state, advance, pending: () => timers.size };
}

test('disabled auto hide leaves the panel open and does not schedule a later collapse', () => {
  const { controller, state, advance, pending } = fixture();
  controller.blur();
  assert.equal(pending(), 0);
  state.enabled = true;
  advance(1000);
  assert.equal(state.hides, 0);
  assert.equal(state.open, true);
});

test('outside focus collapses an enabled open panel once after the default delay', () => {
  const { controller, state, advance } = fixture();
  state.enabled = true;
  controller.blur();
  advance(99);
  assert.equal(state.hides, 0);
  advance(1);
  assert.equal(state.hides, 1);
  assert.equal(state.open, false);
  advance(1000);
  assert.equal(state.hides, 1);
});

test('moving focus to the orb before the delay keeps the panel open', () => {
  const { controller, state, advance } = fixture();
  state.enabled = true;
  controller.blur();
  advance(40);
  state.focused = true;
  advance(60);
  assert.equal(state.hides, 0);
  assert.equal(state.open, true);
});

test('canceling pending blur for an explicit orb click avoids a delayed close after reopening', () => {
  const { controller, state, advance } = fixture();
  state.enabled = true;
  controller.blur();
  controller.cancel();
  state.open = false;
  state.open = true;
  advance(100);
  assert.equal(state.hides, 0);
  assert.equal(state.open, true);
});

test('a native picker or drag already in progress does not schedule auto hide', () => {
  const { controller, state, advance, pending } = fixture();
  state.enabled = true;
  state.protected = true;
  controller.blur();
  assert.equal(pending(), 0);
  state.protected = false;
  advance(100);
  assert.equal(state.hides, 0);
});

test('a native interaction beginning during the delay prevents auto hide', () => {
  const { controller, state, advance } = fixture();
  state.enabled = true;
  controller.blur();
  state.protected = true;
  advance(100);
  assert.equal(state.hides, 0);
});

for (const property of ['enabled', 'open']) {
  test(`turning ${property} off during the delay prevents a stale hide`, () => {
    const { controller, state, advance } = fixture();
    state.enabled = true;
    controller.blur();
    state[property] = false;
    advance(100);
    assert.equal(state.hides, 0);
  });
}

test('a closed panel does not schedule a hide that could affect a later open', () => {
  const { controller, state, advance, pending } = fixture();
  state.enabled = true;
  state.open = false;
  controller.blur();
  assert.equal(pending(), 0);
  state.open = true;
  advance(100);
  assert.equal(state.hides, 0);
});

test('rapid repeated blurs replace the old timer and use the newest deadline', () => {
  const { controller, state, advance, pending } = fixture();
  state.enabled = true;
  controller.blur();
  advance(50);
  controller.blur();
  assert.equal(pending(), 1);
  advance(50);
  assert.equal(state.hides, 0);
  advance(50);
  assert.equal(state.hides, 1);
});

test('a later protected blur cancels an earlier unprotected timer', () => {
  const { controller, state, advance, pending } = fixture();
  state.enabled = true;
  controller.blur();
  state.protected = true;
  controller.blur();
  assert.equal(pending(), 0);
  state.protected = false;
  advance(100);
  assert.equal(state.hides, 0);
});

test('dispose cancels pending work and permanently ignores future blur events', () => {
  const { controller, state, advance, pending } = fixture();
  state.enabled = true;
  controller.blur();
  controller.dispose();
  controller.blur();
  controller.cancel();
  assert.equal(pending(), 0);
  advance(1000);
  assert.equal(state.hides, 0);
});

test('a configured delay controls when hiding can occur', () => {
  const { controller, state, advance } = fixture({ delay: 37 });
  state.enabled = true;
  controller.blur();
  advance(36);
  assert.equal(state.hides, 0);
  advance(1);
  assert.equal(state.hides, 1);
});
