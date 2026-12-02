(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DesktopTrayDrag = api;
})(globalThis, function () {
  'use strict';

  const internalType = 'application/x-desktop-tray-item';
  const downloadType = 'DownloadURL';

  function safeName(value) {
    let name = typeof value === 'string' ? value.replace(/[<>:"/\\|?*\x00-\x1f\x7f-\x9f]/g, '_').replace(/[ .]+$/, '') : '';
    if (!name) return '托盘文件';
    if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)) name = '_' + name;
    if (name.length <= 255) return name;

    const dot = name.lastIndexOf('.');
    const extension = dot > 0 && name.length - dot < 255 ? name.slice(dot) : '';
    return name.slice(0, 255 - extension.length).replace(/[\uD800-\uDBFF]$/, '').replace(/[ .]+$/, '') + extension;
  }

  function safeMime(value) {
    const format = typeof value === 'string' ? value.toLowerCase() : '';
    return /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(format) ? format : 'application/octet-stream';
  }

  function dropName(entry, mime) {
    const legacyFormat = /^image\/(jpeg|webp|gif|avif|bmp)$/.exec(mime)?.[1];
    if (entry.name === '粘贴的图片.png' && !entry.blob.name && legacyFormat) {
      const extension = legacyFormat === 'jpeg' ? 'jpg' : legacyFormat;
      return `粘贴的图片.${extension}`;
    }
    return safeName(entry.name);
  }

  function isWebLink(text) {
    if (!/^https?:\/\/[^/?#\s\\][^\s\\]*$/i.test(text)) return false;
    try {
      const url = new URL(text);
      return !!url.hostname && !url.username && !url.password;
    } catch {
      return false;
    }
  }

  function isBlobURL(value) {
    if (typeof value !== 'string' || !/^blob:[^\s\\]+$/.test(value)) return false;
    if (/^blob:(?:null\/[^/?#]+|nodedata:[\w-]+)$/.test(value)) return true;
    if (!/^blob:(?:https?:\/\/[^/?#]|file:\/\/\/[^/])/.test(value)) return false;
    try {
      const inner = new URL(value.slice(5));
      return ['http:', 'https:', 'file:'].includes(inner.protocol) && inner.pathname.length > 1 && !inner.username && !inner.password;
    } catch {
      return false;
    }
  }

  function createPayload(entry, { url } = {}) {
    if (typeof entry?.id !== 'string' || !entry.id) throw new TypeError('缺少托盘项目标识');
    const strings = [];
    let file = null;

    if (entry.kind === 'text' || entry.kind === 'link') {
      if (typeof entry.text !== 'string') throw new TypeError('缺少可拖出的文字');
      strings.push(['text/plain', entry.text]);
      if (entry.kind === 'link' && isWebLink(entry.text)) strings.push(['text/uri-list', entry.text]);
    } else {
      if ((entry.kind !== 'file' && entry.kind !== 'image') || !(entry.blob instanceof Blob)) throw new TypeError('缺少可拖出的文件');
      const mime = safeMime(entry.mime);
      const filename = dropName(entry, mime);
      file = new File([entry.blob], filename, { type: mime, lastModified: entry.blob.lastModified ?? entry.addedAt });
      if (url !== undefined) {
        if (!isBlobURL(url)) throw new TypeError('无法读取托盘文件链接');
        strings.push([downloadType, `${mime}:${filename}:${url}`]);
      }
    }

    strings.push([internalType, entry.id]);
    return { file, strings };
  }

  function write(dataTransfer, payload) {
    dataTransfer.clearData();
    dataTransfer.items?.clear?.();
    let downloadAdded = false;
    for (const [type, value] of payload.strings) {
      dataTransfer.setData(type, value);
      if (type === downloadType) downloadAdded = true;
    }
    dataTransfer.effectAllowed = 'copy';

    let fileAdded = false;
    // Chromium can turn a synthetic File into filename text during a native drag.
    if (payload.file && !downloadAdded) {
      fileAdded = !!dataTransfer.items?.add?.(payload.file);
      if (!fileAdded) throw new Error('当前浏览器不支持拖出文件');
    }
    return { fileAdded, downloadAdded };
  }

  function isInternal(dataTransfer) {
    return Array.from(dataTransfer?.types ?? []).some(type => typeof type === 'string' && type.toLowerCase() === internalType);
  }

  return { internalType, createPayload, write, isInternal };
});
