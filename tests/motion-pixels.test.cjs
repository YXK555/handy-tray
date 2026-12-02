const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('raw snapshot keeps red/blue channels and translucent pixels correct without image decoding', () => {
  let receive, painted;
  const canvas = { style: {}, getContext: () => ({ putImageData: value => { painted = value; } }), animate: () => ({ pause() {} }) };
  const context = {
    window: {}, console, Uint8ClampedArray, matchMedia: () => ({ matches: false }), requestAnimationFrame() {},
    ImageData: class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } },
    document: { body: { style: {}, dataset: {}, replaceChildren() {} }, createElement: type => { assert.equal(type, 'canvas'); return canvas; } },
    handy: { onMotion: listener => { receive = listener; }, motionEvent() {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui/motion.js'), 'utf8'), context);
  receive({ type: 'prepare', id: 1, fromOpen: true, geometry: { panel: { x: 0, y: 0, width: 432, height: 640 }, orb: { x: 470, y: 320, size: 54 } }, bitmap: { width: 3, height: 1, pixels: new Uint8Array([0,0,255,255, 16,32,64,128, 0,0,0,0]) } });
  assert.deepEqual([...painted.data], [255,0,0,255,128,64,32,128,0,0,0,0]);
  assert.equal(canvas.width, 3); assert.equal(canvas.height, 1);
});
