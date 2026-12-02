const test = require('node:test');
const assert = require('node:assert/strict');
const geometry = require('../src/window-geometry.cjs');

const primary = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const secondary = {
  id: 2,
  bounds: { x: -1280, y: -200, width: 1280, height: 1024 },
  workArea: { x: -1232, y: -200, width: 1232, height: 984 },
};

test('a new orb starts at the right middle of its physical display', () => {
  assert.deepEqual(geometry.restore(null, primary), {
    x: 1854, y: 513, edge: 'right', displayId: 1, xRatio: 1, yRatio: 0.5,
  });
});

test('free positions restore by ratios on a display with a negative origin', () => {
  assert.deepEqual(geometry.restore({ displayId: 2, xRatio: 0.25, yRatio: 0.75, edge: null }, secondary), {
    x: -967.5, y: 521.5, edge: null, displayId: 2, xRatio: 0.25, yRatio: 0.75,
  });
});

test('a saved edge remains attached when the display or orb size changes', () => {
  const saved = { displayId: 1, xRatio: 0.4, yRatio: 0.25, edge: 'left' };
  assert.deepEqual(geometry.restore(saved, secondary, 100), {
    x: -1268, y: 37, edge: 'left', displayId: 2, xRatio: 0, yRatio: 0.25,
  });
  assert.deepEqual(saved, { displayId: 1, xRatio: 0.4, yRatio: 0.25, edge: 'left' });
});

test('free restored ratios are clamped without forcing an edge', () => {
  assert.deepEqual(geometry.restore({ xRatio: -5, yRatio: 9, edge: null }, primary), {
    x: 12, y: 1014, edge: null, displayId: 1, xRatio: 0, yRatio: 1,
  });
});

test('clamp uses physical bounds and permits dragging over an inset taskbar', () => {
  assert.deepEqual(geometry.clamp({ x: -1300, y: 900 }, secondary), { x: -1268, y: 758 });
  assert.deepEqual(geometry.clamp({ x: 300, y: 1100 }, primary), { x: 300, y: 1014 });
  assert.deepEqual(geometry.clamp({ x: 800, y: 400 }, primary), { x: 800, y: 400 });
});

test('clamp preserves a 12 px margin for small and large orb sizes', () => {
  assert.deepEqual(geometry.clamp({ x: 5000, y: 5000 }, primary, 1), { x: 1907, y: 1067 });
  assert.deepEqual(geometry.clamp({ x: 5000, y: 5000 }, primary, 300), { x: 1608, y: 768 });
});

test('an orb larger than its display is centered instead of producing inverted limits', () => {
  const tiny = { id: 3, bounds: { x: 100, y: 200, width: 40, height: 30 } };
  assert.deepEqual(geometry.clamp({ x: 0, y: 0 }, tiny), { x: 93, y: 188 });
  assert.deepEqual(geometry.restore(null, tiny), {
    x: 93, y: 188, edge: 'right', displayId: 3, xRatio: 0.5, yRatio: 0.5,
  });
});

for (const { input, want } of [
  { input: { x: 24, y: 300 }, want: { x: 12, y: 300, edge: 'left' } },
  { input: { x: 1838, y: 300 }, want: { x: 1854, y: 300, edge: 'right' } },
  { input: { x: 500, y: 32 }, want: { x: 500, y: 12, edge: 'top' } },
  { input: { x: 500, y: 1000 }, want: { x: 500, y: 1014, edge: 'bottom' } },
]) {
  test(`snap attaches near the ${want.edge} edge`, () => {
    const actual = geometry.snap(input, primary);
    assert.deepEqual({ x: actual.x, y: actual.y, edge: actual.edge }, want);
    assert.equal(actual.displayId, 1);
  });
}

test('snap keeps far positions free and includes the threshold boundary', () => {
  const free = geometry.snap({ x: 41, y: 300, edge: 'left' }, primary);
  assert.equal(free.x, 41);
  assert.equal(free.y, 300);
  assert.equal(free.edge, null);
  assert.equal(geometry.snap({ x: 40, y: 300 }, primary).edge, 'left');
  assert.equal(geometry.snap({ x: 40, y: 300 }, primary, 54, 10).edge, null);
});

test('corners snap both axes and remember whichever edge is closer', () => {
  assert.deepEqual(geometry.snap({ x: 31, y: 16 }, primary), {
    x: 12, y: 12, edge: 'top', displayId: 1, xRatio: 0, yRatio: 0,
  });
  assert.deepEqual(geometry.snap({ x: 1846, y: 992 }, primary), {
    x: 1854, y: 1014, edge: 'right', displayId: 1, xRatio: 1, yRatio: 1,
  });
});

test('snapped state can be saved and restored on another display', () => {
  const snapped = geometry.snap({ x: 1845, y: 513 }, primary);
  assert.deepEqual(geometry.restore(snapped, secondary), {
    x: -66, y: 285, edge: 'right', displayId: 2, xRatio: 1, yRatio: 0.5,
  });
});

for (const { edge, want } of [
  { edge: 'left', want: { x: -1307, y: 285 } },
  { edge: 'right', want: { x: -27, y: 285 } },
  { edge: 'top', want: { x: -600, y: -227 } },
  { edge: 'bottom', want: { x: -600, y: 797 } },
]) {
  test(`half hiding on the ${edge} edge preserves the tangent coordinate`, () => {
    assert.deepEqual(geometry.hiddenPosition({ x: -600, y: 285, edge }, secondary), want);
  });
}

test('a free orb stays at its full position when hiddenPosition is requested', () => {
  assert.deepEqual(geometry.hiddenPosition({ x: 400, y: 300, edge: null }, primary), { x: 400, y: 300 });
});

test('half hiding uses the actual size and physical edge despite a taskbar', () => {
  assert.deepEqual(geometry.hiddenPosition({ x: -1268, y: 44, edge: 'left' }, secondary, 100), { x: -1330, y: 44 });
  assert.deepEqual(geometry.hiddenPosition({ x: 44, y: 900, edge: 'bottom' }, primary, 1), { x: 44, y: 1079.5 });
});

test('native orb bounds add shadow padding and round to Electron integers', () => {
  assert.deepEqual(geometry.orbBounds({ x: -66, y: 285 }), { x: -76, y: 275, width: 74, height: 74 });
  assert.deepEqual(geometry.orbBounds({ x: 10.4, y: -21.6 }, 80, 6), { x: 4, y: -28, width: 92, height: 92 });
});

for (const { point, want } of [
  { point: { x: 12, y: 513, edge: 'left' }, want: { x: 78, y: 230, width: 412, height: 620 } },
  { point: { x: 1854, y: 513, edge: 'right' }, want: { x: 1430, y: 230, width: 412, height: 620 } },
  { point: { x: 500, y: 12, edge: 'top' }, want: { x: 321, y: 78, width: 412, height: 620 } },
  { point: { x: 500, y: 1014, edge: 'bottom' }, want: { x: 321, y: 382, width: 412, height: 620 } },
]) {
  test(`a panel opens inward from the ${point.edge} screen edge`, () => {
    assert.deepEqual(geometry.panelBounds(point, 54, primary), want);
  });
}

test('a free orb opens its panel to the right when it fits and to the left otherwise', () => {
  assert.deepEqual(geometry.panelBounds({ x: 600, y: 300, edge: null }, 54, primary), {
    x: 666, y: 17, width: 412, height: 620,
  });
  assert.deepEqual(geometry.panelBounds({ x: 1500, y: 300, edge: null }, 54, primary), {
    x: 1076, y: 17, width: 412, height: 620,
  });
});

test('panel bounds respect a negative work-area origin and an inset taskbar', () => {
  assert.deepEqual(geometry.panelBounds({ x: -1268, y: -188, edge: 'left' }, 54, secondary), {
    x: -1202, y: -190, width: 412, height: 620,
  });
  assert.deepEqual(geometry.panelBounds({ x: -66, y: 758, edge: 'bottom' }, 54, secondary), {
    x: -422, y: 126, width: 412, height: 620,
  });
});

test('oversized panels shrink inside the work area with a 10 px margin', () => {
  assert.deepEqual(geometry.panelBounds({ x: 500, y: 500 }, 54, primary, { width: 3000, height: 3000 }), {
    x: 10, y: 10, width: 1900, height: 1020,
  });
  const small = { id: 4, bounds: { x: 20, y: -50, width: 120, height: 100 }, workArea: { x: 20, y: -50, width: 120, height: 100 } };
  assert.deepEqual(geometry.panelBounds({ x: 32, y: -38 }, 54, small), {
    x: 30, y: -40, width: 100, height: 80,
  });
});

test('panels fit even when the work area is too small for the normal margin', () => {
  const tiny = { id: 5, bounds: { x: -20, y: -40, width: 4, height: 6 }, workArea: { x: -20, y: -40, width: 4, height: 6 } };
  assert.deepEqual(geometry.panelBounds({ x: -45, y: -64, edge: 'right' }, 54, tiny), {
    x: -20, y: -40, width: 4, height: 6,
  });
});
