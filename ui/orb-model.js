(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DesktopTrayOrbModel = api;
})(globalThis, function () {
  'use strict';

  const defaults = { size: 54, transparency: 22, appearance: 'glass' };
  const appearances = new Set(['glass', 'pig', 'rabbit', 'cat', 'bear', 'duck', 'panda', 'fox']);

  function numericSetting(value, min, max, fallback) {
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  }

  function sanitize(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...defaults };
    const own = key => Object.getOwnPropertyDescriptor(value, key)?.value;
    const appearance = own('appearance');
    return {
      size: numericSetting(own('size'), 36, 96, defaults.size),
      transparency: numericSetting(own('transparency'), 0, 90, defaults.transparency),
      appearance: appearances.has(appearance) ? appearance : defaults.appearance,
    };
  }

  function hiddenOffset(position, { width, height, size = defaults.size }, revealed = false) {
    if (revealed) return { x: 0, y: 0 };
    const half = size / 2;
    switch (position.edge) {
      case 'left': return { x: -position.x - half, y: 0 };
      case 'right': return { x: width - half - position.x, y: 0 };
      case 'top': return { x: 0, y: -position.y - half };
      case 'bottom': return { x: 0, y: height - half - position.y };
      default: return { x: 0, y: 0 };
    }
  }

  function createDeformation() {
    let previous;
    let vx = 0;
    let vy = 0;
    let amount = 0;
    let angle = 0;

    function reset() {
      previous = undefined;
      vx = 0;
      vy = 0;
      amount = 0;
      angle = 0;
    }

    function shape() {
      const stretch = 1 + amount;
      return { angle, stretch, squash: 1 / stretch };
    }

    function sample(point) {
      const { x, y, time } = point ?? {};
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(time)) return shape();
      if (!previous) {
        previous = { x, y, time };
        return shape();
      }

      const elapsed = time - previous.time;
      const dx = x - previous.x;
      const dy = y - previous.y;
      if (elapsed <= 0 || !Number.isFinite(elapsed) || !Number.isFinite(dx) || !Number.isFinite(dy)) return shape();

      // Pointer events may arrive almost simultaneously. A short timing floor limits velocity spikes.
      const step = Math.max(8, elapsed);
      const nextVx = dx / step;
      const nextVy = dy / step;
      const speed = Math.hypot(nextVx, nextVy);
      const acceleration = Math.hypot(nextVx - vx, nextVy - vy) / step;
      const relaxation = amount * Math.exp(-elapsed / 44);
      if (speed > 0) {
        angle = Math.atan2(dy, dx) * 180 / Math.PI;
        amount = Math.max(relaxation, Math.min(0.12, acceleration * 1.2 + speed * 0.012));
      } else {
        amount = relaxation;
      }

      vx = nextVx;
      vy = nextVy;
      previous = { x, y, time };
      return shape();
    }

    return { sample, reset };
  }

  return { sanitize, hiddenOffset, createDeformation };
});
