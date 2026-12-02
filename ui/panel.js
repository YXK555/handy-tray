(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const panel = $('trayPanel'), list = $('trayItems'), preview = $('trayPreview');
  const { icon, fill } = HandyIcons;
  const shelves = {
    files: { title: '文件中转', action: '选择文件', glyph: 'tray' },
    screenshots: { title: '截图托盘', action: '添加截图', glyph: 'image' },
    clipboard: { title: '剪贴板', action: '粘贴一次', glyph: 'clipboard' },
  };
  let shelf = 'files', entries = [], settings = {}, status = {}, canUndo = false;
  let settingsOpen = false, previewEntry = null, outgoingDrag = null, renderPending = false;
  let dragDepth = 0, feedbackTimer, suppressClickUntil = 0, lastWarning = '', lastStatusError = '';
  const preparations = new Map();
  fill(document);
  panel.show();

  function announce(message, error = false) {
    clearTimeout(feedbackTimer);
    $('trayMessage').textContent = message;
    $('trayFeedback').classList.toggle('error', error);
    $('trayFeedback').hidden = !message;
    if (message) feedbackTimer = setTimeout(() => { $('trayFeedback').hidden = true; }, error ? 7000 : 3000);
  }

  function report(error) {
    const message = typeof error === 'string' ? error : error?.message;
    announce((message || '操作未完成，请重试').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''), true);
  }

  async function run(action, message) {
    try {
      const result = await action();
      if (result && Array.isArray(result.entries)) receiveState(result);
      if (message && result !== false) announce(message);
      return result;
    } catch (error) { report(error); return undefined; }
  }

  function receiveState(value) {
    entries = value.entries || entries;
    settings = value.settings || settings;
    canUndo = !!value.canUndo;
    if (value.recoveryWarning && value.recoveryWarning !== lastWarning) {
      lastWarning = value.recoveryWarning;
      announce(value.recoveryWarning, true);
    }
    renderSettings();
    render();
    if (previewEntry && !entries.some(entry => entry.id === previewEntry.id)) closePreview();
  }

  function receiveStatus(value) {
    status = value || {};
    refreshAutomation();
    renderSettings();
    const error = status.clipboard?.error || status.screenshots?.error || '';
    if (error && error !== lastStatusError) report(error);
    lastStatusError = error;
  }

  function refreshAutomation() {
    $('trayAuto').hidden = shelf === 'files';
    if (shelf === 'files') return;
    const current = status[shelf] || {};
    const enabled = shelf === 'screenshots' ? settings.screenshotsEnabled : settings.clipboardEnabled;
    $('trayAutoDot').classList.toggle('active', current.state === 'running');
    $('trayAutoDot').classList.toggle('error', current.state === 'error');
    $('trayAutoAction').textContent = shelf === 'screenshots' ? (enabled ? '暂停收集' : '继续收集') : (enabled ? '暂停记录' : '继续记录');
    $('trayAutoAction').setAttribute('aria-pressed', String(!!enabled));
  }

  function actionButton(action, label, glyph, pressed) {
    const button = document.createElement('button');
    button.className = 'tray-icon-button';
    button.dataset.action = action;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon(glyph);
    if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
    return button;
  }

  function prepare(entry) {
    if (!['file', 'image'].includes(entry.kind) || preparations.has(entry.id)) return;
    const preparation = handy.prepareDrag(entry.id).catch(error => { preparations.delete(entry.id); report(error); });
    preparations.set(entry.id, preparation);
  }

  function renderEntry(entry) {
    const card = document.createElement('article');
    card.className = 'tray-item';
    card.dataset.id = entry.id;
    card.dataset.kind = entry.kind;
    card.addEventListener('pointerenter', () => prepare(entry));
    card.addEventListener('focusin', () => prepare(entry));
    const actions = document.createElement('div');
    actions.className = 'tray-item-actions';
    actions.append(actionButton('pin', entry.pinned ? '取消固定' : '固定', 'pin', entry.pinned));
    const copy = ['text', 'link'].includes(entry.kind) || (entry.kind === 'image' && shelf === 'clipboard');
    actions.append(actionButton(copy ? 'copy' : 'export', copy ? '复制' : '导出', copy ? 'copy' : 'download'));
    actions.append(actionButton('remove', '移除', 'close'));
    const name = document.createElement('span');
    name.className = 'tray-item-name';
    name.textContent = entry.name;
    name.title = entry.name;
    const main = document.createElement('button');
    main.dataset.action = 'open';
    main.draggable = true;
    main.setAttribute('aria-label', (entry.kind === 'file' ? '导出 ' : '查看 ') + entry.name);
    if (shelf === 'screenshots' && entry.kind === 'image') {
      main.className = 'tray-shot-button';
      const image = document.createElement('img');
      image.src = entry.previewUrl;
      image.alt = entry.name;
      image.loading = 'lazy';
      image.draggable = false;
      main.append(image);
      if (entry.pinned) {
        const pin = document.createElement('span');
        pin.className = 'tray-shot-pin';
        pin.innerHTML = icon('pin');
        main.append(pin);
      }
      name.draggable = true;
      const info = document.createElement('div');
      info.className = 'tray-shot-info';
      info.append(name, actions);
      card.append(main, info);
    } else {
      const symbol = document.createElement('span');
      symbol.className = 'tray-item-symbol';
      symbol.draggable = true;
      symbol.innerHTML = icon(entry.kind);
      if (entry.kind === 'image') {
        const image = document.createElement('img');
        image.src = entry.previewUrl;
        image.alt = '';
        image.loading = 'lazy';
        image.draggable = false;
        symbol.replaceChildren(image);
      }
      main.className = 'tray-item-main';
      main.append(name);
      card.append(symbol, main, actions);
    }
    return card;
  }

  function render() {
    if (outgoingDrag) { renderPending = true; return; }
    const config = shelves[shelf];
    const query = $('traySearch').value.trim().toLocaleLowerCase();
    const pinnedOnly = $('trayPinned').getAttribute('aria-pressed') === 'true';
    const current = entries.filter(entry => entry.shelf === shelf);
    const visible = current.filter(entry => (!pinnedOnly || entry.pinned) && (!query || `${entry.name}\n${entry.text || ''}`.toLocaleLowerCase().includes(query)));
    $('trayTitle').textContent = settingsOpen ? '设置' : config.title;
    $('trayAddLabel').textContent = shelf === 'clipboard' ? '粘贴' : '添加';
    $('trayAdd').setAttribute('aria-label', config.action);
    $('trayClear').disabled = !current.some(entry => !entry.pinned);
    $('trayUndo').hidden = !canUndo;
    list.classList.toggle('screenshots', shelf === 'screenshots');
    list.replaceChildren(...visible.map(renderEntry));
    $('trayEmpty').hidden = visible.length > 0;
    $('trayEmpty').setAttribute('aria-label', query || pinnedOnly ? '没有匹配内容' : '托盘为空');
    $('trayEmptyArt').innerHTML = icon(query || pinnedOnly ? 'search' : config.glyph);
    $('trayEmptyAdd').hidden = !!query || pinnedOnly;
    $('trayEmptyAdd').textContent = config.action + ' ↗';
    refreshAutomation();
  }

  function renderSettings() {
    for (const [name, id, suffix, fallback] of [['size', 'trayOrbSize', ' px', 54], ['transparency', 'trayOrbTransparency', '%', 22]]) {
      if (document.activeElement !== $(id)) $(id).value = settings[name] ?? fallback;
      $(id + 'Value').value = $(id).value + suffix;
    }
    $('trayAppearanceOptions').querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.appearance === (settings.appearance || 'glass'))));
    for (const [key, id] of [['autoHideOnBlur', 'trayAutoHideOnBlur'], ['clipboardEnabled', 'trayClipboardEnabled'], ['screenshotsEnabled', 'trayScreenshotsEnabled'], ['launchAtLogin', 'trayLaunchAtLogin']]) $(id).checked = !!settings[key];
    const folderPaths = Array.isArray(settings.screenshotFolders) ? settings.screenshotFolders : (status.screenshots?.folders || []);
    const folders = folderPaths.map(path => {
      const row = document.createElement('div');
      row.className = 'tray-folder';
      row.innerHTML = icon('folder');
      const label = document.createElement('span');
      label.textContent = path.split(/[\\/]/).filter(Boolean).pop() || path;
      label.title = path;
      const remove = actionButton('remove-folder', '移除截图文件夹', 'close');
      remove.addEventListener('click', () => run(() => handy.settings({ screenshotFolders: folderPaths.filter(value => value !== path) })));
      row.append(label, remove);
      return row;
    });
    $('trayFolderList').replaceChildren(...folders);
  }

  function setSettingsView(value, focus = true) {
    settingsOpen = value;
    $('trayMainView').hidden = value;
    $('traySettingsView').hidden = !value;
    $('traySettingsBack').hidden = !value;
    $('traySettingsOpen').hidden = value;
    $('trayTitle').textContent = value ? '设置' : shelves[shelf].title;
    if (!value) panel.querySelector('.tray-help').open = false;
    if (focus) $(value ? 'traySettingsBack' : 'traySettingsOpen').focus({ preventScroll: true });
  }

  function switchShelf(value) {
    if (!shelves[value]) return;
    shelf = value;
    $('traySearch').value = '';
    $('trayPinned').setAttribute('aria-pressed', 'false');
    document.querySelectorAll('[data-shelf]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.shelf === shelf)));
    panel.querySelector('.tray-tab-indicator').style.translate = `calc(${Object.keys(shelves).indexOf(shelf)} * (100% + 3px)) 0`;
    setSettingsView(false, false);
    closePreview();
    render();
  }

  function closePreview() {
    previewEntry = null;
    if (preview.open) preview.close();
    panel.inert = false;
    $('trayPreviewShade').hidden = true;
    $('trayPreviewImage').removeAttribute('src');
    $('trayPreviewText').textContent = '';
  }

  function openEntry(entry) {
    if (entry.kind === 'file') { run(() => handy.export(entry.id)); return; }
    previewEntry = entry;
    $('trayPreviewTitle').textContent = entry.name;
    const image = $('trayPreviewImage'), text = $('trayPreviewText');
    image.hidden = entry.kind !== 'image';
    text.hidden = entry.kind === 'image';
    if (entry.kind === 'image') { image.src = entry.previewUrl; image.alt = entry.name; }
    else text.textContent = entry.text || entry.name;
    if (!preview.open) preview.show();
    panel.inert = true;
    $('trayPreviewShade').hidden = false;
    $('trayPreviewClose').focus();
  }

  function finishEntryDrag() {
    if (!outgoingDrag) return;
    outgoingDrag.card.classList.remove('dragging-out');
    preparations.delete(outgoingDrag.id);
    outgoingDrag = null;
    handy.entryDrag(false);
    suppressClickUntil = performance.now() + 350;
    dragDepth = 0;
    panel.classList.remove('drag-over');
    if (renderPending) { renderPending = false; render(); }
  }

  list.addEventListener('dragstart', event => {
    const source = event.target.closest('[draggable="true"]');
    const card = source?.closest('.tray-item');
    const entry = entries.find(item => item.id === card?.dataset.id);
    if (!entry || !event.dataTransfer || event.target.closest('.tray-item-actions')) { event.preventDefault(); return; }
    outgoingDrag = { id: entry.id, card, native: ['file', 'image'].includes(entry.kind) };
    handy.entryDrag(true);
    card.classList.add('dragging-out');
    if (outgoingDrag.native) {
      event.preventDefault();
      handy.startDrag(entry.id);
    } else {
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/plain', entry.text || entry.name);
      event.dataTransfer.setData('application/x-handy-tray', entry.id);
      if (entry.kind === 'link') event.dataTransfer.setData('text/uri-list', entry.text);
    }
  });
  list.addEventListener('dragend', () => { if (!outgoingDrag?.native) finishEntryDrag(); });
  handy.onDragFinished(finishEntryDrag);
  list.addEventListener('click', event => {
    if (performance.now() < suppressClickUntil || outgoingDrag) return;
    const card = event.target.closest('.tray-item');
    const entry = entries.find(item => item.id === card?.dataset.id);
    if (!entry) return;
    const action = event.target.closest('[data-action]')?.dataset.action || 'open';
    if (action === 'open') openEntry(entry);
    if (action === 'pin') run(() => handy.pin(entry.id, !entry.pinned));
    if (action === 'remove') run(() => handy.remove([entry.id]));
    if (action === 'copy') run(() => handy.copy(entry.id), '已复制');
    if (action === 'export') run(() => handy.export(entry.id));
  });

  function editable(target) { return target instanceof Element && !!target.closest('input, textarea, [contenteditable="true"]'); }
  function internalDrop(event) { return !!outgoingDrag || [...(event.dataTransfer?.types || [])].includes('application/x-handy-tray'); }
  function supportsDrop(event) { return [...(event.dataTransfer?.types || [])].some(type => ['Files', 'text/plain', 'text/uri-list'].includes(type)); }

  async function importFiles(files, destination) {
    const nativeFiles = [], bytes = [];
    for (const file of files) {
      const path = handy.pathForFile(file);
      if (path) nativeFiles.push(file); else bytes.push(file);
    }
    if (nativeFiles.length) await handy.importFiles(nativeFiles, destination);
    for (const file of bytes) await handy.importBytes({ bytes: await file.arrayBuffer(), name: file.name, mime: file.type, shelf: destination });
  }

  document.addEventListener('dragover', event => {
    event.preventDefault();
    if (internalDrop(event)) { event.dataTransfer.dropEffect = 'none'; return; }
    if (!supportsDrop(event) || preview.open) return;
    event.dataTransfer.dropEffect = 'copy';
    if (settingsOpen) setSettingsView(false, false);
    panel.classList.add('drag-over');
  });
  document.addEventListener('dragenter', event => { if (!internalDrop(event) && supportsDrop(event)) { dragDepth++; panel.classList.add('drag-over'); } });
  document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; panel.classList.remove('drag-over'); } });
  document.addEventListener('drop', event => {
    event.preventDefault();
    dragDepth = 0;
    panel.classList.remove('drag-over');
    if (internalDrop(event) || preview.open) return;
    const files = [...(event.dataTransfer?.files || [])];
    const text = event.dataTransfer?.getData('text/plain') || event.dataTransfer?.getData('text/uri-list') || '';
    const destination = shelf;
    if (files.length) run(() => importFiles(files, destination));
    else if (text) {
      if (destination === 'screenshots') announce('截图托盘只接收图片', true);
      else run(() => handy.addText(text, destination));
    }
  });
  document.addEventListener('paste', event => {
    if (editable(event.target) || preview.open) return;
    const files = [...(event.clipboardData?.files || [])];
    const text = event.clipboardData?.getData('text/plain') || '';
    if (!files.length && !text) { event.preventDefault(); run(() => handy.captureNow()); return; }
    event.preventDefault();
    if (files.length) run(() => importFiles(files, shelf));
    else if (shelf === 'screenshots') announce('截图托盘只接收图片', true);
    else run(() => handy.addText(text, shelf));
  });

  const pick = () => run(() => shelf === 'clipboard' ? handy.captureNow() : handy.pickFiles(shelf));
  $('trayAdd').addEventListener('click', pick);
  $('trayEmptyAdd').addEventListener('click', pick);
  $('trayClose').addEventListener('click', () => run(() => handy.hidePanel()));
  $('traySettingsOpen').addEventListener('click', () => setSettingsView(true));
  $('traySettingsBack').addEventListener('click', () => setSettingsView(false));
  document.querySelectorAll('[data-shelf]').forEach(button => button.addEventListener('click', () => switchShelf(button.dataset.shelf)));
  $('traySearch').addEventListener('input', render);
  $('trayPinned').addEventListener('click', () => { $('trayPinned').setAttribute('aria-pressed', String($('trayPinned').getAttribute('aria-pressed') !== 'true')); render(); });
  $('trayClear').addEventListener('click', () => run(() => handy.clear(shelf)));
  $('trayUndo').addEventListener('click', () => run(() => handy.undo()));
  $('trayAutoAction').addEventListener('click', () => {
    const key = shelf === 'screenshots' ? 'screenshotsEnabled' : 'clipboardEnabled';
    run(() => handy.settings({ [key]: !settings[key] }));
  });
  for (const [key, id, suffix] of [['size', 'trayOrbSize', ' px'], ['transparency', 'trayOrbTransparency', '%']]) {
    $(id).addEventListener('input', () => { $(id + 'Value').value = $(id).value + suffix; });
    $(id).addEventListener('change', () => run(() => handy.settings({ [key]: Number($(id).value) })));
  }
  $('trayAppearanceOptions').addEventListener('click', event => {
    const appearance = event.target.closest('[data-appearance]')?.dataset.appearance;
    if (appearance) run(() => handy.settings({ appearance }));
  });
  for (const [key, id] of [['autoHideOnBlur', 'trayAutoHideOnBlur'], ['clipboardEnabled', 'trayClipboardEnabled'], ['screenshotsEnabled', 'trayScreenshotsEnabled'], ['launchAtLogin', 'trayLaunchAtLogin']]) {
    $(id).addEventListener('change', async () => { await run(() => handy.settings({ [key]: $(id).checked })); renderSettings(); });
  }
  $('trayFolderAdd').addEventListener('click', () => run(() => handy.pickScreenshotFolder()));
  $('trayPreviewClose').addEventListener('click', closePreview);
  $('trayPreviewShade').addEventListener('click', closePreview);
  $('trayPreviewCopy').addEventListener('click', () => { if (previewEntry) run(() => handy.copy(previewEntry.id), '已复制'); });
  $('trayPreviewSave').addEventListener('click', () => { if (previewEntry) run(() => handy.export(previewEntry.id)); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (preview.open) closePreview();
      else if (settingsOpen) setSettingsView(false);
      else run(() => handy.hidePanel());
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault(); closePreview(); setSettingsView(false, false); $('traySearch').focus(); $('traySearch').select();
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !editable(event.target) && canUndo) {
      event.preventDefault(); run(() => handy.undo());
    }
  });
  handy.onState(receiveState);
  handy.onStatus(receiveStatus);
  handy.onError(report);
  handy.onPanel(value => {
    if (typeof value === 'string') switchShelf(value);
    else if (value?.shelf) switchShelf(value.shelf);
    if (value?.open === true) document.body.dataset.visibility = 'open';
    if (value?.open === false) document.body.dataset.visibility = value.phase === 'hidden' ? 'hidden' : 'closing';
    if (value?.phase === 'hidden') { closePreview(); panel.classList.remove('drag-over'); }
  });
  run(async () => { const value = await handy.bootstrap(); receiveState(value); receiveStatus(value.status); });
})();
