const test = require('node:test');
const assert = require('node:assert/strict');
const { createMotionGeometry } = require('../src/panel-motion-geometry.cjs');

const panel = { x: 100, y: 100, width: 400, height: 600 };
for (const { edge, orb, canvas, relativePanel, center } of [
  { edge: 'left', orb: { x: 20, y: 350, width: 54, height: 54 }, canvas: { x: 20, y: 100, width: 480, height: 600 }, relativePanel: { x: 80, y: 0 }, center: { x: 27, y: 277 } },
  { edge: 'right', orb: { x: 526, y: 350, width: 54, height: 54 }, canvas: { x: 100, y: 100, width: 480, height: 600 }, relativePanel: { x: 0, y: 0 }, center: { x: 453, y: 277 } },
  { edge: 'top', orb: { x: 273, y: 20, width: 54, height: 54 }, canvas: { x: 100, y: 20, width: 400, height: 680 }, relativePanel: { x: 0, y: 80 }, center: { x: 200, y: 27 } },
  { edge: 'bottom', orb: { x: 273, y: 726, width: 54, height: 54 }, canvas: { x: 100, y: 100, width: 400, height: 680 }, relativePanel: { x: 0, y: 0 }, center: { x: 200, y: 653 } },
]) {
  test(`the ${edge} orb and complete panel fit inside the motion canvas`, () => {
    assert.deepEqual(createMotionGeometry(panel, orb), {
      canvas,
      panel: { ...relativePanel, width: 400, height: 600 },
      orb: { ...center, size: 54 },
    });
  });
}

test('negative monitor coordinates become correct local animation coordinates', () => {
  assert.deepEqual(createMotionGeometry(
    { x: -1200, y: -500, width: 400, height: 600 },
    { x: -774, y: -200, width: 54, height: 54 },
  ), {
    canvas: { x: -1200, y: -500, width: 480, height: 600 },
    panel: { x: 0, y: 0, width: 400, height: 600 },
    orb: { x: 453, y: 327, size: 54 },
  });
});

test('a panel dragged far across monitors keeps its actual location in the union', () => {
  assert.deepEqual(createMotionGeometry(
    { x: -1500, y: 300, width: 432, height: 640 },
    { x: 1854, y: 513, width: 54, height: 54 },
  ), {
    canvas: { x: -1500, y: 300, width: 3408, height: 640 },
    panel: { x: 0, y: 0, width: 432, height: 640 },
    orb: { x: 3381, y: 240, size: 54 },
  });
});

test('fractional source bounds round outward without clipping either source', () => {
  assert.deepEqual(createMotionGeometry(
    { x: 10.25, y: 20.75, width: 100.5, height: 80.25 },
    { x: -3.5, y: -4.25, width: 10, height: 12 },
  ), {
    canvas: { x: -4, y: -5, width: 115, height: 106 },
    panel: { x: 14.25, y: 25.75, width: 100.5, height: 80.25 },
    orb: { x: 5.5, y: 6.75, size: 10 },
  });
});

test('an orb inside the panel does not unnecessarily enlarge the canvas or mutate bounds', () => {
  const currentPanel = Object.freeze({ ...panel });
  const orb = Object.freeze({ x: 150, y: 200, width: 60, height: 40 });
  assert.deepEqual(createMotionGeometry(currentPanel, orb), {
    canvas: { ...panel },
    panel: { x: 0, y: 0, width: 400, height: 600 },
    orb: { x: 80, y: 120, size: 40 },
  });
});

test('invalid native bounds are rejected before creating a motion window', () => {
  for (const invalid of [null, {}, { ...panel, x: NaN }, { ...panel, width: 0 }, { ...panel, height: -1 }]) {
    assert.throws(() => createMotionGeometry(invalid, panel), TypeError);
    assert.throws(() => createMotionGeometry(panel, invalid), TypeError);
  }
});
