(() => {
  'use strict';
  const dock = document.getElementById('trayDock');
  const orb = document.getElementById('trayOrb');
  const visual = document.getElementById('trayOrbVisual');
  const image = document.getElementById('trayOrbImage');
  const model = DesktopTrayOrbModel;
  const deformation = model.createDeformation();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let pointerId = null;
  let relaxTimer;
  HandyIcons.fill(document);

  function settings(value) {
    const current = model.sanitize(value);
    document.documentElement.style.setProperty('--orb-size', current.size + 'px');
    dock.style.setProperty('--orb-opacity', String(1 - current.transparency / 100));
    dock.dataset.appearance = current.appearance;
    const mascot = current.appearance !== 'glass';
    image.hidden = !mascot;
    visual.querySelector('[data-icon]').hidden = mascot;
    if (mascot) image.src = 'assets/' + (current.appearance === 'pig' ? 'pig-user-transparent.png' : `mascot-${current.appearance}.png`);
    else image.removeAttribute('src');
  }

  function relax() {
    clearTimeout(relaxTimer);
    dock.classList.add('settling');
    visual.style.transform = 'none';
    deformation.reset();
  }

  function deform(event) {
    if (reducedMotion.matches) return;
    clearTimeout(relaxTimer);
    dock.classList.remove('settling');
    const shape = deformation.sample({ x: event.screenX, y: event.screenY, time: event.timeStamp });
    const angle = shape.angle * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle), a = shape.stretch, b = shape.squash;
    visual.style.transform = `matrix(${a*c*c+b*s*s},${(a-b)*c*s},${(a-b)*c*s},${a*s*s+b*c*c},0,0)`;
    relaxTimer = setTimeout(relax, 90);
  }

  function finish(phase) {
    if (pointerId === null) return;
    const id = pointerId;
    pointerId = null;
    handy.orbPointer(phase);
    if (orb.hasPointerCapture(id)) orb.releasePointerCapture(id);
    dock.classList.remove('dragging');
    relax();
  }

  orb.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointerId !== null) return;
    event.preventDefault();
    pointerId = event.pointerId;
    orb.setPointerCapture(pointerId);
    deformation.reset();
    deform(event);
    handy.orbPointer('down');
  });
  orb.addEventListener('pointermove', event => {
    if (event.pointerId !== pointerId) return;
    deform(event);
    handy.orbPointer('move');
  });
  orb.addEventListener('pointerup', event => { if (event.pointerId === pointerId) finish('up'); });
  orb.addEventListener('pointercancel', event => { if (event.pointerId === pointerId) finish('cancel'); });
  orb.addEventListener('lostpointercapture', event => { if (event.pointerId === pointerId) finish('cancel'); });
  orb.addEventListener('focus', () => handy.orbPointer('focus'));
  orb.addEventListener('blur', () => handy.orbPointer('blur'));
  window.addEventListener('blur', () => { finish('cancel'); handy.orbPointer('blur'); });
  orb.addEventListener('click', event => { if (event.detail === 0) handy.togglePanel().catch(console.error); });
  orb.addEventListener('contextmenu', event => { event.preventDefault(); handy.showMenu().catch(console.error); });
  orb.addEventListener('dragstart', event => event.preventDefault());

  async function receiveTransfer(files, text) {
    await handy.showPanel('files');
    const nativeFiles = [], memoryFiles = [];
    for (const file of files) {
      if (handy.pathForFile(file)) nativeFiles.push(file);
      else memoryFiles.push(file);
    }
    if (nativeFiles.length) await handy.importFiles(nativeFiles, 'files');
    for (const file of memoryFiles) {
      await handy.importBytes({ bytes: await file.arrayBuffer(), name: file.name, mime: file.type, shelf: 'files' });
    }
    if (!files.length && text) await handy.addText(text, 'files');
  }

  const acceptsTransfer = event => [...(event.dataTransfer?.types || [])].some(type => ['Files', 'text/plain', 'text/uri-list'].includes(type));
  document.addEventListener('dragover', event => {
    event.preventDefault();
    if ([...(event.dataTransfer?.types || [])].includes('application/x-handy-tray')) {
      event.dataTransfer.dropEffect = 'none';
      return;
    }
    if (acceptsTransfer(event)) {
      event.dataTransfer.dropEffect = 'copy';
      dock.classList.add('drop-target');
    }
  });
  document.addEventListener('dragleave', event => { if (!event.relatedTarget) dock.classList.remove('drop-target'); });
  document.addEventListener('drop', event => {
    event.preventDefault();
    dock.classList.remove('drop-target');
    if ([...(event.dataTransfer?.types || [])].includes('application/x-handy-tray')) return;
    const files = [...(event.dataTransfer?.files || [])];
    const text = event.dataTransfer?.getData('text/plain') || event.dataTransfer?.getData('text/uri-list') || '';
    if (files.length || text) receiveTransfer(files, text).catch(console.error);
  });
  document.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files || [])];
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!files.length && !text) return;
    event.preventDefault();
    receiveTransfer(files, text).catch(console.error);
  });

  handy.onOrb(value => {
    if (value.settings) settings(value.settings);
    dock.dataset.edge = value.edge || 'none';
    dock.classList.toggle('dragging', !!value.moving);
    if (!value.moving && pointerId === null) relax();
  });
  handy.onState(value => settings(value.settings));
  handy.bootstrap().then(value => settings(value.settings)).catch(console.error);
})();
