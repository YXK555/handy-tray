(() => {
  'use strict';
  let motion = null;
  window.__trayMotion = null;
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

  function notify(value) {
    try { Promise.resolve(handy.motionEvent(value)).catch(console.error); }
    catch (error) { console.error(error); }
  }

  function clear() {
    const previous = motion;
    motion = null;
    if (previous?.animation) {
      previous.animation.onfinish = null;
      previous.animation.cancel();
    }
    document.body.replaceChildren();
    delete document.body.dataset.motionId;
    window.__trayMotion = null;
  }

  function finishAtDesiredEndpoint(state) {
    if (motion !== state || !state.ready || !state.hasRun || !state.animation) return;
    const time = Number(state.animation.currentTime);
    if (!Number.isFinite(time)) return;
    const reached = state.desiredOpen ? time >= state.duration - 0.01 : time <= 0.01;
    // A finish event queued before a reversal must not finish the new direction.
    if (!reached || state.finishedDirection === state.desiredOpen) return;
    state.finishedDirection = state.desiredOpen;
    notify({ id: state.id, type: 'finished', open: state.desiredOpen });
  }

  function run(state, open) {
    if (motion !== state) return;
    if (state.desiredOpen !== open) state.finishedDirection = null;
    state.desiredOpen = open;
    state.inspect.desiredOpen = open;
    state.hasRun = true;
    if (!state.ready) return;
    const time = Number(state.animation.currentTime);
    const atEndpoint = open ? time >= state.duration - 0.01 : time <= 0.01;
    if (atEndpoint) {
      // play() at an endpoint can restart at the other end of the timeline.
      state.animation.pause();
      state.animation.currentTime = open ? state.duration : 0;
      finishAtDesiredEndpoint(state);
      return;
    }
    state.animation.playbackRate = open ? 1 : -1;
    state.animation.play();
  }

  async function prepare(message) {
    clear();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reducedMotion ? 120 : (Number.isFinite(message.duration) && message.duration > 0 ? message.duration : 360);
    const inspect = { id: message.id, geometry: message.geometry, animation: null, desiredOpen: !!message.fromOpen };
    const state = { id: message.id, duration, inspect, desiredOpen: !!message.fromOpen, ready: false, hasRun: false, finishedDirection: null, animation: null };
    motion = state;
    window.__trayMotion = inspect;
    document.body.dataset.motionId = String(message.id);
    try {
      const { panel, orb } = message.geometry;
      const image = document.createElement('canvas');
      image.id = 'motionImage';
      image.alt = '';
      image.draggable = false;
      const scale = Math.min(0.12, orb.size / Math.max(panel.width, panel.height));
      const dx = orb.x - panel.x - panel.width * scale / 2;
      const dy = orb.y - panel.y - panel.height * scale / 2;
      const transform = progress => reducedMotion ? 'translate3d(0px, 0px, 0) scale(1)' : `translate3d(${dx * (1 - progress)}px, ${dy * (1 - progress)}px, 0) scale(${scale + (1 - scale) * progress})`;
      Object.assign(image.style, {
        left: panel.x + 'px', top: panel.y + 'px', width: panel.width + 'px', height: panel.height + 'px',
        transform: transform(message.fromOpen ? 1 : 0), opacity: message.fromOpen ? '1' : '0',
      });
      const { width, height, pixels } = message.bitmap;
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || pixels.length !== width * height * 4) throw new Error('动画像素尺寸不匹配');
      image.width = width; image.height = height;
      // Electron on Windows returns premultiplied BGRA; ImageData uses straight RGBA.
      const rgba = new Uint8ClampedArray(pixels.length);
      for (let i = 0; i < pixels.length; i += 4) {
        const alpha = pixels[i + 3];
        if (alpha) {
          const factor = 255 / alpha;
          rgba[i] = Math.round(pixels[i + 2] * factor);
          rgba[i + 1] = Math.round(pixels[i + 1] * factor);
          rgba[i + 2] = Math.round(pixels[i] * factor);
          rgba[i + 3] = alpha;
        }
      }
      image.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);
      if (motion !== state) return;
      document.body.replaceChildren(image);
      const keyframes = reducedMotion ? [
        { offset: 0, transform: transform(0), opacity: 0 },
        { offset: 1, transform: transform(1), opacity: 1 },
      ] : [
        { offset: 0, transform: transform(0), opacity: 0 },
        { offset: 0.2, transform: transform(0.2), opacity: 0.65 },
        { offset: 0.45, transform: transform(0.45), opacity: 1 },
        { offset: 1, transform: transform(1), opacity: 1 },
      ];
      state.animation = image.animate(keyframes, { duration, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'both' });
      state.animation.pause();
      state.animation.currentTime = message.fromOpen ? duration : 0;
      state.animation.onfinish = () => finishAtDesiredEndpoint(state);
      inspect.animation = state.animation;
      await nextFrame();
      await nextFrame();
      if (motion !== state) return;
      state.ready = true;
      notify({ id: state.id, type: 'ready' });
      if (state.hasRun) run(state, state.desiredOpen);
    } catch (error) {
      if (motion !== state) return;
      clear();
      notify({ id: state.id, type: 'error', message: error?.message || '动画画面准备失败' });
    }
  }

  handy.onMotion(message => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'prepare') { void prepare(message); return; }
    if (!motion || message.id !== motion.id) return;
    if(message.type==='present'){const state=motion;nextFrame().then(nextFrame).then(()=>{if(motion===state)notify({id:state.id,type:'presented'});});return;}
    if (message.type === 'cancel') clear();
    else if (message.type === 'run' && typeof message.open === 'boolean') run(motion, message.open);
  });
})();
