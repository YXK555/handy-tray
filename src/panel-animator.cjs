'use strict';

const { createMotionGeometry } = require('./panel-motion-geometry.cjs');

// The temporary, click-through surface keeps the whole flight inside one GPU
// viewport. Neither the live panel nor a native window is resized per frame.
function createPanelAnimator({ panelWindow, motionWindow, getOrbBounds, ipcMain, timeout = 2000, onTrace = () => {} }) {
  let pending = null;
  let currentId = null;
  let generation = 0;
  let disposed = false;
  let finished = () => {};
  let watchdog = null;
  let destination = false;
  let presenting = null;
  const send = value => motionWindow.webContents.send('handy:motion', value);

  function clearPending(error) {
    if (!pending) return;
    clearTimeout(pending.timer);
    const job = pending;
    pending = null;
    if (error) job.reject(error); else job.resolve();
  }
  function receive(event, value) {
    if (disposed || event.sender !== motionWindow.webContents ||
        event.senderFrame !== motionWindow.webContents.mainFrame ||
        event.senderFrame?.url !== 'handy://app/motion.html' ||
        !value || value.id !== currentId) return;
    if (value.type === 'ready' && pending?.id === value.id) { onTrace({ stage: 'prepared', at: Date.now(), id: value.id }); clearPending(); }
    if (value.type === 'presented' && presenting?.id === value.id) { clearTimeout(presenting.timer);const resolve=presenting.resolve;presenting=null;onTrace({stage:'presented',at:Date.now(),id:value.id});resolve(); }
    if (value.type === 'finished' && typeof value.open === 'boolean' && value.open === destination && !pending) {
      clearTimeout(watchdog); watchdog = null;
      onTrace({ stage: 'finished', at: Date.now(), id: value.id, open: value.open });
      finished({ id: value.id, open: value.open });
    }
    if (value.type === 'error') clearPending(new Error('托盘动画画面未能准备完成'));
  }
  ipcMain.on('handy:motion-event', receive);
  motionWindow.setIgnoreMouseEvents(true);
  motionWindow.setOpacity(0);

  async function prepare({ id, fromOpen }) {
    onTrace({ stage: 'prepare-start', at: Date.now(), id, fromOpen });
    const token = ++generation;
    clearPending(new Error('托盘动画已替换'));
    currentId = id;
    let captureTimer;
    let image;
    try {
      image = await Promise.race([
        panelWindow.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true }),
        new Promise((_, reject) => { captureTimer = setTimeout(() => reject(new Error('托盘画面准备超时')), timeout); }),
      ]);
    } finally { clearTimeout(captureTimer); }
    onTrace({ stage: 'captured', at: Date.now(), id });
    if (disposed || token !== generation) throw new Error('托盘动画已取消');
    if (image.isEmpty()) throw new Error('托盘动画画面为空');
    const geometry = createMotionGeometry(panelWindow.getBounds(), getOrbBounds());
    motionWindow.setBounds(geometry.canvas);
    // Keep the native surface alive. Repeated ShowWindow / native-alpha changes
    // add a desktop fade on top of the renderer's closing animation.
    if (!motionWindow.isVisible()) motionWindow.showInactive();
    onTrace({ stage: 'positioned', at: Date.now(), id });
    return new Promise((resolve, reject) => {
      pending = { id, resolve, reject, timer: setTimeout(() => clearPending(new Error('托盘动画准备超时')), timeout) };
      const size = image.getSize(1);
      const pixels = image.toBitmap({ scaleFactor: 1 });
      if (pixels.length !== size.width * size.height * 4) throw new Error('动画像素尺寸不匹配');
      onTrace({ stage: 'encoded', at: Date.now(), id });
      send({ type: 'prepare', id, bitmap: { ...size, pixels }, geometry, duration: 360, fromOpen });
    });
  }

  function run({ id, open }) {
    if (disposed || id !== currentId || pending) return;
    destination = open;
    onTrace({ stage: 'run', at: Date.now(), id, open });
    send({ type: 'run', id, open });
    clearTimeout(watchdog);
    // A renderer crash must never leave an invisible, input-blocking tray.
    watchdog = setTimeout(() => { if (!disposed && id === currentId) finished({ id, open: destination }); }, timeout);
  }
  function hide() {
    generation++;
    clearTimeout(watchdog); watchdog = null;
    clearPending(new Error('托盘动画已取消'));
    if(presenting){clearTimeout(presenting.timer);presenting.reject(new Error('托盘动画已取消'));presenting=null;}
    motionWindow.setOpacity(0);
    if (currentId !== null && !motionWindow.webContents.isDestroyed()) send({ type: 'cancel', id: currentId });
    currentId = null;
  }
  function dispose() {
    if (disposed) return;
    hide(); disposed = true;
    motionWindow.hide();
    ipcMain.removeListener('handy:motion-event', receive);
  }
  function present({ id }) {
    if(disposed||id!==currentId||pending)return Promise.reject(new Error('动画尚未就绪'));
    motionWindow.setOpacity(1);
    return new Promise((resolve,reject)=>{presenting={id,resolve,reject,timer:setTimeout(()=>{presenting=null;reject(new Error('动画呈现超时'));},timeout)};send({type:'present',id});});
  }
  return { prepare, present, run, hide, dispose, onFinished(callback) { finished = callback; } };
}

module.exports = { createPanelAnimator };
