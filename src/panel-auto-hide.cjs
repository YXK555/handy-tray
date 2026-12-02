'use strict';

function createPanelAutoHide({
  isEnabled, isOpen, isProtected, isFocused, hide,
  delay = 100, schedule = setTimeout, cancel = clearTimeout,
}) {
  let timer = null;
  let disposed = false;

  function cancelPending() {
    if (timer !== null) cancel(timer);
    timer = null;
  }

  function blur() {
    cancelPending();
    if (disposed || !isEnabled() || !isOpen() || isProtected()) return;
    timer = schedule(() => {
      timer = null;
      if (!disposed && isEnabled() && isOpen() && !isProtected() && !isFocused()) hide();
    }, delay);
  }

  function dispose() {
    disposed = true;
    cancelPending();
  }

  return { blur, cancel: cancelPending, dispose };
}

module.exports = { createPanelAutoHide };
