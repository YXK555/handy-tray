'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { TrayStore } = require('./store.cjs');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function failure(message) { return Object.assign(new Error(message), { windowSmokeDiagnostic: true }); }
function ensure(condition, message) { if (!condition) throw failure(message); }
async function until(predicate, label) {
  const deadline = Date.now() + 3000;
  do {
    if (await predicate()) return;
    await wait(8);
  } while (Date.now() < deadline);
  throw failure(label + ' did not reach its expected state within 3000 ms');
}
async function within(promise, label) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(failure(label + ' timed out after 3000 ms')), 3000);
    })]);
  } finally { clearTimeout(timer); }
}
async function remains(predicate, duration, label) {
  const end = Date.now() + duration;
  do {
    ensure(await predicate(), label);
    await wait(10);
  } while (Date.now() < end);
}

async function runWindowSmoke({ BrowserWindow, store, orbWindow, panelWindow, motionWindow, panelVisibility, panelAutoHide, showPanel, hidePanel, togglePanel, profileDir, motionTimings }) {
  ensure(path.isAbsolute(profileDir), 'Window smoke requires an absolute isolated profile directory');
  ensure(process.argv.includes('--smoke-window') && process.argv.some(value => value.startsWith('--user-data-dir=')), 'Window smoke requires --smoke-window and an explicit --user-data-dir');
  const output = path.join(profileDir, '.test-output');
  await fs.mkdir(output, { recursive: true });
  const reportPath = path.join(output, 'window-report.json');
  const report = {
    ok: false, startedAt: new Date().toISOString(), electron: process.versions.electron,
    assertions: {}, errors: [], samples: [], artifacts: {},
    scope: { nativeOwnedWindowFocus: true, clipboardAccess: false, externalFileDrop: 'not-run', weChat: 'not-run' },
  };
  const required = ['initialTransparentHidden', 'openingFromOrb', 'rendererOpacityAndVisibility', 'redundantShow', 'closingIntoOrb', 'reversal', 'movedPanelClosesIntoOrb', 'rapidToggles', 'settingFalsePersists', 'autoHideDisabled', 'settingTruePersists', 'autoHideEnabled', 'orbFocusKeepsPanel', 'orbToggleStaysClosed', 'nativeMovableHeader', 'openCapture', 'testSettingRestored'];
  for (const name of required) report.assertions[name] = false;
  const originalAutoHide = store.snapshot().settings.autoHideOnBlur;
  let auxiliary;
  const nativeHandoffs = [];
  const originalSetOpacity = panelWindow.setOpacity.bind(panelWindow);
  panelWindow.setOpacity = value => {
    if (value === 0 && panelWindow.getOpacity() > 0.99 && panelVisibility.isAnimating()) {
      nativeHandoffs.push({ shown: motionWindow.isVisible(), opacity: motionWindow.getOpacity(), prepared: motionTimings?.at(-1)?.stage === 'presented' });
    }
    return originalSetOpacity(value);
  };

  function sample(phase) {
    const value = { phase, at: Date.now(), opacity: panelWindow.getOpacity(), visible: panelWindow.isVisible(), desiredOpen: panelVisibility.isOpen() };
    report.samples.push(value);
    return value;
  }
  async function check(name, work) {
    try { await work(); report.assertions[name] = true; return true; }
    catch (error) {
      report.errors.push({ check: name, message: error?.windowSmokeDiagnostic ? error.message : 'Unexpected native window or renderer operation failed', errorName: ['Error', 'TypeError', 'RangeError'].includes(error?.name) ? error.name : 'Error' });
      return false;
    }
  }
  const renderer = script => within(panelWindow.webContents.executeJavaScript(script), 'Renderer query');
  const motion = script => within(motionWindow.webContents.executeJavaScript(script), 'Motion renderer query');
  const motionPose = () => motion(`(() => { const state=window.__trayMotion, image=document.getElementById('motionImage'); if(!state?.animation)return null;const r=image.getBoundingClientRect();return {id:state.id,geometry:state.geometry,time:state.animation.currentTime,rate:state.animation.playbackRate,duration:state.animation.effect.getTiming().duration,opacity:Number(getComputedStyle(image).opacity),rect:{x:r.x,y:r.y,width:r.width,height:r.height}}; })()`);
  const setAutoHide = value => renderer(`window.handy.settings({ autoHideOnBlur: ${JSON.stringify(value)} })`);
  const fullyOpen = () => panelWindow.isVisible() && panelVisibility.isOpen() && panelWindow.getOpacity() >= 0.99 && !panelVisibility.isAnimating();
  const fullyHidden = () => !panelWindow.isVisible() && !panelVisibility.isOpen() && panelWindow.getOpacity() <= 0.01 && !panelVisibility.isAnimating();
  async function inFlight(open) {
    let pose;
    await until(async () => {
      if (!motionWindow.isVisible()) return false;
      pose = await motionPose();
      return pose && pose.time > 0 && pose.time < pose.duration && (open ? pose.rate > 0 : pose.rate < 0);
    }, 'Intermediate GPU motion');
    ensure(panelWindow.getOpacity() <= 0.01, 'Live panel overlapped the animation surface');
    return pose;
  }
  function checkOrbGeometry(pose) {
    const bounds = orbWindow.getBounds(), canvas = motionWindow.getBounds();
    const expected = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    ensure(Math.abs(canvas.x + pose.geometry.orb.x - expected.x) <= 1 && Math.abs(canvas.y + pose.geometry.orb.y - expected.y) <= 1, 'Animation origin is not the actual orb center');
    const r = pose.rect;
    ensure(r.x >= -1 && r.y >= -1 && r.x + r.width <= canvas.width + 1 && r.y + r.height <= canvas.height + 1, 'Flying panel is clipped by the animation window');
  }
  async function focusPanel() {
    showPanel('files');
    panelWindow.focus();
    await until(() => fullyOpen() && panelWindow.isFocused(), 'Focused open panel');
  }
  async function focusAuxiliary() {
    auxiliary.show();
    auxiliary.focus();
    await until(() => auxiliary.isFocused() && !panelWindow.isFocused(), 'Owned auxiliary window focus');
  }
  async function verifyPersisted(expected) {
    await store.flush();
    const reloaded = await new TrayStore(store.dir).load();
    ensure(reloaded.settings.autoHideOnBlur === expected, 'Automatic blur hiding did not persist when the content store was reloaded');
  }

  try {
    await check('initialTransparentHidden', async () => {
      const initial = sample('before-first-show');
      ensure(!initial.visible && !initial.desiredOpen && initial.opacity <= 0.01, 'First panel presentation was not initially hidden and transparent');
    });
    await setAutoHide(false);
    await check('openingFromOrb', async () => {
      showPanel('files');
      const first = sample('opening-first-synchronous-sample');
      ensure(first.visible && first.desiredOpen && first.opacity <= 0.01, 'First shown frame was not transparent');
      const pose = await inFlight(true);
      report.openingPose = pose;
      checkOrbGeometry(pose);
      ensure(pose.rect.width < pose.geometry.panel.width, 'Opening does not expand from a smaller orb-sized image');
      const bounds = motionWindow.getBounds();
      await remains(() => JSON.stringify(motionWindow.getBounds()) === JSON.stringify(bounds), 80, 'Native animation window moved or resized during a frame sequence');
      report.openingRenderer = await renderer('({ opacity: Number(getComputedStyle(document.body).opacity), visibility: document.body.dataset.visibility })');
      ensure(report.openingRenderer.opacity === 1 && report.openingRenderer.visibility === 'open', 'Renderer opacity or visibility conflicted with the opening native fade');
      await until(fullyOpen, 'Completed opening fade');
      sample('opening-complete');
    });
    await check('rendererOpacityAndVisibility', async () => {
      await until(async () => (await renderer('document.body.dataset.visibility')) === 'open', 'Renderer open visibility');
      const opacity = await renderer('Number(getComputedStyle(document.body).opacity)');
      ensure(opacity === 1, 'Renderer body opacity is overriding the native window fade');
      await remains(async () => (await renderer('Number(getComputedStyle(document.body).opacity)')) === 1, 250, 'Renderer body opacity reset after opening');
    });
    await check('redundantShow', async () => {
      const before = sample('before-redundant-show');
      const bounds = panelWindow.getBounds();
      showPanel('screenshots');
      const after = sample('after-redundant-show');
      ensure(after.visible && after.desiredOpen && Math.abs(after.opacity - before.opacity) <= 0.01, 'Repeated show reset the native opacity');
      ensure(JSON.stringify(panelWindow.getBounds()) === JSON.stringify(bounds), 'Repeated show repositioned the visible panel');
      await remains(fullyOpen, 260, 'Repeated show restarted or interrupted the open panel');
    });
    await check('closingIntoOrb', async () => {
      hidePanel();
      const first = sample('closing-first-synchronous-sample');
      ensure(first.visible && !first.desiredOpen && first.opacity >= 0.98, 'Closing hid the native panel before fading');
      const firstPose = await inFlight(false);
      checkOrbGeometry(firstPose);
      await wait(85);
      const later = await motionPose();
      ensure(later && later.rect.width < firstPose.rect.width, 'Closing does not shrink continuously toward the orb');
      report.closingPose = later;
      checkOrbGeometry(later);
      const frame = await within(motionWindow.webContents.capturePage(), 'Closing animation capture');
      const framePath = path.join(output, 'window-closing-frame.png');
      await fs.writeFile(framePath, frame.toPNG());
      report.artifacts.closing = framePath;
      await until(fullyHidden, 'Completed closing fade');
      sample('closing-complete');
      await until(async () => (await renderer('document.body.dataset.visibility')) === 'hidden', 'Renderer hidden visibility');
    });
    await check('reversal', async () => {
      await focusPanel();
      hidePanel();
      const beforePose = await inFlight(false);
      await wait(80);
      showPanel('files');
      const after = sample('reversal-after-reopen');
      ensure(after.visible && after.desiredOpen && after.opacity <= 0.01, 'Reopening flashed the live panel during motion');
      const reversePose = await inFlight(true);
      ensure(reversePose.id === beforePose.id, 'Reopening recaptured or restarted the animation instead of reversing it');
      await remains(() => panelWindow.isVisible() && panelVisibility.isOpen(), 460, 'A stale closing callback hid the reopened panel');
      await until(fullyOpen, 'Completed reverse opening fade');
      sample('reversal-complete');
    });
    await check('movedPanelClosesIntoOrb', async () => {
      await focusPanel();
      const original = panelWindow.getBounds();
      panelWindow.setPosition(original.x - 96, original.y + 36);
      const moved = panelWindow.getBounds();
      hidePanel();
      const pose = await inFlight(false);
      const canvas = motionWindow.getBounds();
      ensure(canvas.x + pose.geometry.panel.x === moved.x && canvas.y + pose.geometry.panel.y === moved.y, 'Closing used an old panel position after native movement');
      checkOrbGeometry(pose);
      await until(fullyHidden, 'Moved panel closing');
    });
    await check('rapidToggles', async () => {
      showPanel(); hidePanel(); showPanel();
      await inFlight(true);
      hidePanel(); await wait(35); showPanel(); await wait(25); hidePanel();
      await until(fullyHidden, 'Rapid toggle final hidden state');
      await remains(fullyHidden, 450, 'An obsolete animation completion reopened the panel');
    });

    auxiliary = new BrowserWindow({ width: 160, height: 100, show: false, title: '随手托盘窗口检查', skipTaskbar: true, alwaysOnTop: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    auxiliary.center();
    auxiliary.setAlwaysOnTop(true, 'floating');
    await within(auxiliary.loadURL('about:blank'), 'Owned auxiliary window load');

    await check('settingFalsePersists', async () => { await setAutoHide(false); await verifyPersisted(false); });
    await check('autoHideDisabled', async () => {
      await focusPanel();
      await focusAuxiliary();
      await remains(fullyOpen, 420, 'Disabled automatic blur hiding closed the panel');
      sample('auto-hide-disabled-after-owned-outside-focus');
    });
    await check('settingTruePersists', async () => { await setAutoHide(true); await verifyPersisted(true); });
    await check('autoHideEnabled', async () => {
      await focusPanel();
      const started = Date.now();
      await focusAuxiliary();
      await until(() => !panelVisibility.isOpen(), 'Enabled blur closing request');
      ensure(panelWindow.isVisible(), 'Enabled blur close skipped its visible fade');
      sample('auto-hide-enabled-closing');
      await until(fullyHidden, 'Enabled blur completed close');
      report.autoHideElapsedMs = Date.now() - started;
      ensure(report.autoHideElapsedMs >= 250, 'Enabled blur close skipped its delay or closing animation');
      sample('auto-hide-enabled-hidden');
    });
    await check('orbFocusKeepsPanel', async () => {
      await focusPanel();
      orbWindow.showInactive();
      orbWindow.focus();
      await until(() => orbWindow.isFocused() && !panelWindow.isFocused(), 'Owned orb focus');
      await remains(fullyOpen, 420, 'Moving focus to the orb closed the panel');
      sample('orb-focused-panel-open');
    });
    await check('orbToggleStaysClosed', async () => {
      togglePanel();
      await until(fullyHidden, 'Orb toggle closing');
      await remains(fullyHidden, 420, 'Panel reopened after an orb close toggle');
      sample('orb-toggle-remains-closed');
    });
    await check('nativeMovableHeader', async () => {
      ensure(panelWindow.isMovable(), 'Native panel window is not movable');
      const regions = await renderer(`(() => {
        const region = element => element ? getComputedStyle(element).getPropertyValue('app-region') || getComputedStyle(element).getPropertyValue('-webkit-app-region') : '';
        return { header: region(document.querySelector('.tray-header')), button: region(document.querySelector('#traySettingsOpen')) };
      })()`);
      ensure(regions.header === 'drag' && regions.button === 'no-drag', 'Panel header or its button has the wrong native drag region');
    });
    await check('openCapture', async () => {
      await setAutoHide(false);
      await focusPanel();
      const image = await within(panelWindow.webContents.capturePage(), 'Panel capture');
      ensure(!image.isEmpty(), 'Open panel capture is empty');
      const filename = path.join(output, 'window-panel-open.png');
      await fs.writeFile(filename, image.toPNG());
      report.artifacts.panel = filename;
    });
  } catch (error) {
    report.errors.push({ check: 'windowSmokeSetup', message: error?.windowSmokeDiagnostic ? error.message : 'Window integration setup could not finish' });
  } finally {
    panelAutoHide.cancel();
    if (auxiliary && !auxiliary.isDestroyed()) auxiliary.destroy();
    await check('testSettingRestored', async () => { await setAutoHide(originalAutoHide); await store.flush(); });
    await check('nativeHandoffPrepared', async () => {
      ensure(nativeHandoffs.length > 0, 'No closing handoff was observed');
      ensure(nativeHandoffs.every(frame => frame.shown && frame.opacity === 1 && frame.prepared), 'Live panel disappeared before the animation surface confirmed presentation');
      report.nativeHandoffs = nativeHandoffs;
    });
    await check('persistentSurfaceIdle', async () => {
      await until(() => motionWindow.getOpacity() === 0, 'Idle animation surface transparency');
      ensure(motionWindow.isVisible() && !motionWindow.isFocusable(), 'Persistent animation surface changed its native visibility or focusability');
    });
    panelWindow.setOpacity = originalSetOpacity;
    panelAutoHide.cancel();
    report.finishedAt = new Date().toISOString();
    report.motionTimings = motionTimings;
    report.ok = Object.values(report.assertions).every(Boolean) && report.errors.length === 0;
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  console.log('Handy Tray window smoke report: ' + reportPath);
  return { ...report, reportPath };
}

module.exports = { runWindowSmoke };
