'use strict';

function createPanelVisibility({ window, onOpening = () => {}, onChange = () => {}, onError = () => {}, animator }) {
  let open = false;
  let settledOpen = false;
  let active = null;
  let serial = 0;
  let disposed = false;
  window.setOpacity(0);

  const report = error => { try { onError(error); } catch { /* Diagnostics cannot block a visibility handoff. */ } };
  const ignoreMouse = value => window.setIgnoreMouseEvents?.(value);
  const current = state => !disposed && active === state;

  function settle(target) {
    active = null;
    settledOpen = target;
    if (target) {
      if (!window.isVisible()) window.show();
      window.setOpacity(1);
      ignoreMouse(false);
    } else {
      window.setOpacity(0);
      window.hide();
      ignoreMouse(false);
    }
    // Restore live pixels before removing the snapshot, so handoff cannot flash.
    try { animator?.hide(); } catch (error) { report(error); }
    onChange({ open: target, phase: target ? 'shown' : 'hidden' });
  }

  function fail(state, error) {
    if (!current(state)) return;
    report(error);
    settle(open);
  }

  function run(state) {
    if (!current(state)) return;
    try {
      const result = animator.run({ id: state.id, open });
      if (result && typeof result.then === 'function') result.catch(error => fail(state, error));
    } catch (error) { fail(state, error); }
  }

  function requestMotion() {
    if (!animator) { settle(open); return; }
    if (active) {
      if (active.ready) run(active);
      return;
    }
    const state = { id: ++serial, fromOpen: settledOpen, ready: false };
    active = state;
    try {
      Promise.resolve(animator.prepare({ id: state.id, fromOpen: state.fromOpen })).then(async () => {
        if (!current(state)) return;
        if (open === state.fromOpen) { settle(open); return; }
        if(animator.present)await animator.present({ id: state.id });
        if(!current(state))return;
        if(open===state.fromOpen){settle(open);return;}
        state.ready = true;
        window.setOpacity(0);
        ignoreMouse(true);
        run(state);
      }).catch(error => fail(state, error));
    } catch (error) { fail(state, error); }
  }

  const unsubscribe = animator?.onFinished(({ id, open: target }) => {
    if (!disposed && active?.ready && active.id === id && target === open) settle(target);
  });

  function show(shelf) {
    if (disposed) return;
    if (open) {
      if (shelf !== undefined) onChange({ open: true, phase: 'shown', shelf });
      if (typeof window.isFocused !== 'function' || !window.isFocused()) window.focus();
      return;
    }
    open = true;
    const wasVisible = window.isVisible();
    onOpening({ wasVisible });
    onChange({ open: true, phase: 'opening', shelf });
    if (!wasVisible) {
      ignoreMouse(true);
      window.show();
    }
    if (typeof window.isFocused !== 'function' || !window.isFocused()) window.focus();
    requestMotion();
  }

  function hide() {
    if (disposed || !open) return;
    open = false;
    onChange({ open: false, phase: 'closing' });
    requestMotion();
  }

  function toggle() { if (open) hide(); else show(); }
  function dispose() {
    if (disposed) return;
    disposed = true;
    active = null;
    if (typeof unsubscribe === 'function') unsubscribe();
    animator?.dispose();
  }
  return { show, hide, toggle, isOpen: () => open, isAnimating: () => active !== null, dispose };
}

module.exports = { createPanelVisibility };
