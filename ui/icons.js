(() => {
  'use strict';
  const glyphs = {
    orb: '<rect x="4" y="4" width="12" height="12" rx="4" opacity=".5"/><rect x="8" y="8" width="12" height="12" rx="4"/><path d="M12 12h4m-4 4h4"/>',
    tray: '<path d="M4 13 6 5h12l2 8v6H4z"/><path d="M4 13h5l1 3h4l1-3h5"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m3 17 6-5 4 3 4-5 4 5"/>',
    clipboard: '<rect x="5" y="5" width="14" height="16" rx="3"/><rect x="8" y="2" width="8" height="5" rx="2"/><path d="M9 12h6m-6 4h4"/>',
    close: '<path d="m7 7 10 10M7 17 17 7"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
    back: '<path d="m14 6-6 6 6 6M8 12h12"/>',
    settings: '<path d="m10 3-1 3-3 1-2 3 2 2v3l3 2 1 3h4l1-3 3-2v-3l2-2-2-3-3-1-1-3z"/><circle cx="12" cy="11.5" r="3"/>',
    pin: '<path d="m9 3 6 0-1 6 4 4v2H6v-2l4-4zM12 15v6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 14h8m-8 3h5"/>',
    text: '<path d="M4 5h16M12 5v15M8 20h8M4 5v3m16-3v3"/>',
    link: '<path d="m10 14 4-4m-6 2-2 2a4 4 0 0 0 6 6l2-2m2-6 2-2a4 4 0 0 0-6-6l-2 2"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9H3z"/>',
  };
  const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${glyphs[name] || glyphs.file}</svg>`;
  window.HandyIcons = { icon, fill: root => root.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); }) };
})();
