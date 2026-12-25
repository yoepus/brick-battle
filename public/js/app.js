/* Brick Battle - app (Agent B)
 * Screens: Home, Parts, People (roster + Builder), Play. Keyboard + touch control.
 * Uses window.Store, window.Cutout (Agent A), window.Speech, window.Figure (Agent B).
 *
 * Play is built on a small engine so later phases can add vehicles you enter,
 * more terrains, health bars and an auto-battle without a rewrite:
 *   TERRAINS (data)  ->  Game.scene (lanes + units)  ->  Game.systems run each frame with dt,
 *   skipped (except visuals) while Game.paused.
 */
(function () {
  'use strict';

  /* ================================================================
   * Basics
   * ================================================================ */
  var APP = document.getElementById('app');
  var REDUCED = false;
  try { REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* ignore */ }
  var TOUCH = false;
  try { TOUCH = window.matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window); } catch (e) { /* ignore */ }
  if (TOUCH) document.body.classList.add('touch');
  // v5: "compact" = short screen or coarse pointer: the battlefield HUD folds away (phones)
  var CQG = null;
  try { CQG = window.matchMedia('(max-height: 420px), (pointer: coarse)'); } catch (e) { CQG = null; }
  function isCompact() { return !!(CQG && CQG.matches); }
  function syncCompactClass() { document.body.classList.toggle('compact', isCompact()); }
  syncCompactClass();
  if (CQG) { if (CQG.addEventListener) CQG.addEventListener('change', syncCompactClass); else if (CQG.addListener) CQG.addListener(syncCompactClass); }

  var PART_SLOTS = ['body', 'head', 'hat', 'gear', 'item', 'vehicle'];
  var FIG_SLOTS = ['body', 'head', 'hat', 'gear', 'itemL', 'itemR'];
  var SLOT_WORD = { body: 'body', head: 'head', hat: 'hat', gear: 'gear', item: 'item', vehicle: 'vehicle', itemL: 'right', itemR: 'left' };
  var SLOT_ICON = { body: 'body', head: 'head', hat: 'hat', gear: 'gear', item: 'item', vehicle: 'vehicle', itemL: 'itemL', itemR: 'item' };
  var NAMES = ['Rex', 'Max', 'Bo', 'Zip', 'Jet', 'Kai', 'Sam', 'Leo', 'Finn', 'Ace', 'Rio', 'Tom', 'Ben', 'Dex', 'Ivy', 'Mia', 'Zoe', 'Ty', 'Gus', 'Pip'];

  var state = {
    mode: 'local',
    settings: { speak: true, readingLevel: 2, sound: true, zoom: 1, mathLevel: 2, progress: null },
    parts: [], figures: [], scenes: [],
    loaded: false, loading: false, loadFailed: false,
    screen: 'home',
    partsSlot: 'body',
    editing: null,       // { fig, isNew, slot, dirty }
    cleanup: null,       // teardown for current screen
    keyDown: null, keyUp: null
  };

  function MS() { return window.BBMissions || null; }
  function MX() { return window.BBMaths || null; }
  function uuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* ignore */ }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function hasStore(fn) { return !!(window.Store && typeof window.Store[fn] === 'function'); }
  function call(fn) {
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      if (!hasStore(fn)) return Promise.reject(new Error('no store'));
      return Promise.resolve(window.Store[fn].apply(window.Store, args));
    } catch (e) { return Promise.reject(e); }
  }
  function withTimeout(p, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('timeout')); }, ms);
      p.then(function (v) { clearTimeout(t); res(v); }, function (e) { clearTimeout(t); rej(e); });
    });
  }
  function say(text) {
    if (!state.settings.speak) return;
    try { if (window.Speech) window.Speech.say(text); } catch (e) { /* ignore */ }
  }

  /* ================================================================
   * Icons (static markup only; never stored values)
   * ================================================================ */
  var DOT = 'fill="currentColor" stroke="none"';
  var ICONS = {
    home: '<path d="M3 11.5 12 3.5l9 8"/><path d="M5.5 10v10.5h13V10"/><path d="M10 20.5v-6h4v6"/>',
    back: '<path d="M15 4 7 12l8 8"/>',
    camera: '<rect x="2.5" y="7" width="19" height="13" rx="3"/><path d="M8 7l1.5-3h5L16 7"/><circle cx="12" cy="13.5" r="3.6"/>',
    person: '<rect x="8.5" y="2.5" width="7" height="6.5" rx="2"/><path d="M6.5 11h11l1.5 6H5z"/><path d="M8.5 17v4.5M15.5 17v4.5"/>',
    flag: '<path d="M5 22V3"/><path d="M5 4h13l-3 4.5 3 4.5H5"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7"/><path d="M12 1.8v3M12 19.2v3M1.8 12h3M19.2 12h3M4.8 4.8l2.1 2.1M17.1 17.1l2.1 2.1M4.8 19.2l2.1-2.1M17.1 6.9l2.1-2.1"/>',
    ear: '<path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 3.5-3.5 4.5-3.5 8a3 3 0 0 1-6 0"/><path d="M10 10a2 2 0 0 1 4 0c0 1.5-1.5 2-1.5 3"/>',
    earOff: '<path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 3.5-3.5 4.5-3.5 8a3 3 0 0 1-6 0"/><path d="M3 3l18 18"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9a4 4 0 0 1 0 6"/><path d="M19 6.5a7.5 7.5 0 0 1 0 11"/>',
    plus: '<path d="M12 4v16M4 12h16"/>',
    minus: '<path d="M4 12h16"/>',
    check: '<path d="M4 12.5 9.5 18 20 6"/>',
    x: '<path d="M5 5l14 14M19 5 5 19"/>',
    trash: '<path d="M4 6.5h16"/><path d="M9 6.5v-3h6v3"/><path d="M6 6.5 7 21h10l1-14.5"/><path d="M10 10.5V17M14 10.5V17"/>',
    dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.7" ' + DOT + '/><circle cx="16" cy="8" r="1.7" ' + DOT + '/><circle cx="12" cy="12" r="1.7" ' + DOT + '/><circle cx="8" cy="16" r="1.7" ' + DOT + '/><circle cx="16" cy="16" r="1.7" ' + DOT + '/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    save: '<path d="M4 4h13l3 3v13H4z"/><path d="M8 4v5h8V4"/><rect x="7" y="13" width="10" height="7"/>',
    load: '<path d="M3 6h6l2 2h10v11H3z"/><path d="M12 11v6M9 14l3 3 3-3"/>',
    clear: '<path d="M15 3l-4 9"/><path d="M5 13h11l2 8H3z"/><path d="M8 16.5 7.5 21M11.5 16.5V21"/>',
    hat: '<path d="M5 16C5 9 8 6 12 6s7 3 7 10z"/><path d="M2.5 16h19v3h-19z"/>',
    head: '<rect x="9.5" y="2.5" width="5" height="3" rx="1"/><rect x="5" y="5.5" width="14" height="13" rx="5"/><circle cx="9.5" cy="11" r="1.3" ' + DOT + '/><circle cx="14.5" cy="11" r="1.3" ' + DOT + '/><path d="M9 14.5q3 2.2 6 0"/><path d="M9 18.5v3h6v-3"/>',
    gear: '<path d="M7 3.5h3l2 3 2-3h3l1.5 4V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V7.5z"/><path d="M5.5 12.5h13"/><rect x="8" y="14.5" width="3" height="3.5" rx=".6"/><rect x="13" y="14.5" width="3" height="3.5" rx=".6"/>',
    turn: '<path d="M19 12a7 7 0 1 1-2-4.9"/><path d="M18.5 2.8V7.5h-4.7"/>',
    face: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9.3" cy="10" r="1.4" ' + DOT + '/><circle cx="14.7" cy="10" r="1.4" ' + DOT + '/><path d="M8.5 14.5q3.5 3 7 0"/>',
    body: '<path d="M7.5 4h9l2 16h-13z"/><path d="M7.5 4 3.5 9.5v6M16.5 4l4 5.5v6"/>',
    hands: '<path d="M12 4a8 8 0 1 0 8 8h-6.5z"/>',
    pants: '<path d="M5 3h14v4l-1 14h-4.5L12 10l-1.5 11H6L5 7z"/>',
    item: '<path d="M4.5 20.5 13.5 11.5"/><path d="M11 6.5l3.5-3.5 6.5 6.5-3.5 3.5z"/>',
    itemL: '<path d="M19.5 20.5 10.5 11.5"/><path d="M13 6.5 9.5 3 3 9.5 6.5 13z"/>',
    vehicle: '<path d="M2.5 16v-4l3.5-5h10l4.5 5h1v4z"/><circle cx="7.5" cy="17" r="2.4" fill="#fff"/><circle cx="16.5" cy="17" r="2.4" fill="#fff"/>',
    cloud: '<path d="M7 18H6a4 4 0 0 1-.4-8 6 6 0 0 1 11.6-1.3A4.5 4.5 0 0 1 18 18h-1"/><path d="M12 12v9M8.5 15.5 12 12l3.5 3.5"/>',
    retry: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3.5V8h-4.5"/>',
    team: '<path d="M12 3l8 3v6c0 4.5-3.5 7.5-8 9-4.5-1.5-8-4.5-8-9V6z"/>',
    none: '<circle cx="12" cy="12" r="8.5"/><path d="M6 18 18 6"/>',
    brick: '<rect x="2.5" y="9" width="19" height="11" rx="1.5"/><rect x="5" y="5" width="5" height="4"/><rect x="14" y="5" width="5" height="4"/>',
    paper: '<path d="M5.5 2.5h9l4 4v15h-13z"/><path d="M14.5 2.5v4h4"/>',
    picture: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="M3.5 18l6-5 4 3.5 3-2.5 4 3.5"/>',
    up: '<path d="M12 20V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
    left: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
    right: '<path d="M4 12h15M13 6l6 6-6 6"/>',
    hop: '<path d="M4 20C6 8 18 8 20 20"/><path d="M8.5 6.5 12 3l3.5 3.5"/>',
    flip: '<path d="M12 3v18"/><path d="M9 7 4 12l5 5z"/><path d="M15 7l5 5-5 5z" ' + DOT + '/>',
    snow: '<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 3.5V8h4.5"/>',
    grow: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7.5v9M7.5 12h9"/>',
    shrink: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7.5 12h9"/>',
    star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
    tree: '<path d="M12 21v-6"/><path d="M12 3c-3.6 0-6.5 2.8-6.5 6.2 0 3.3 2.9 5.8 6.5 5.8s6.5-2.5 6.5-5.8C18.5 5.8 15.6 3 12 3z"/><path d="M8.5 21h7"/>',
    find: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" ' + DOT + '/><path d="M12 1.8v3.4M12 18.8v3.4M1.8 12h3.4M18.8 12h3.4"/>',
    pause: '<rect x="6" y="4.5" width="4" height="15" rx="1.2" ' + DOT + '/><rect x="14" y="4.5" width="4" height="15" rx="1.2" ' + DOT + '/>',
    mouseL: '<rect x="5.5" y="2.5" width="13" height="19" rx="6.5"/><path d="M12 2.5v7.5M5.5 10h13"/><path d="M12 3.2V10H6.2V9a5.8 5.8 0 0 1 5.8-5.8z" ' + DOT + '/>',
    mouseR: '<rect x="5.5" y="2.5" width="13" height="19" rx="6.5"/><path d="M12 2.5v7.5M5.5 10h13"/><path d="M12 3.2V10h5.8V9A5.8 5.8 0 0 0 12 3.2z" ' + DOT + '/>',
    move4: '<path d="M12 3v18M3 12h18"/><path d="M9 5.5 12 2.5l3 3M9 18.5l3 3 3-3M5.5 9l-3 3 3 3M18.5 9l3 3-3 3"/>',
    target: '<ellipse cx="12" cy="18.5" rx="8.5" ry="3.2"/><path d="M12 18.5V3.5"/><path d="M12 4h7l-2 3 2 3h-7" ' + DOT + '/>',
    route: '<circle cx="5" cy="18" r="2.5"/><circle cx="12" cy="8" r="2.5"/><circle cx="19.5" cy="15" r="2.5"/><path d="M6.6 16.2l3.8-6M14.2 9.6l3.6 3.6"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h1"/>',
    note: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    speakerOff: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9l5 6M21 9l-5 6"/>',
    swords: '<path d="M4 3.5h3.5L18 14"/><path d="M20 3.5h-3.5L6 14"/><path d="M15 17l4-4M9 17l-4-4"/><path d="M17.5 15.5l3 3-1.5 1.5-3-3M6.5 15.5l-3 3 1.5 1.5 3-3"/>',
    pow: '<path d="M12.0 1.5 L13.8 7.1 L17.5 5.4 L16.5 9.4 L22.3 10.2 L17.1 12.9 L19.4 16.3 L15.3 16.0 L15.6 21.9 L12.0 17.2 L9.1 20.1 L8.7 16.0 L2.9 17.3 L6.9 12.9 L3.5 10.5 L7.5 9.4 L5.3 4.0 L10.2 7.1z"/><path d="M10 9.5l4 5M14 9.5l-4 5"/>',
    zoomIn: '<circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/><path d="M10 7v6M7 10h6"/>',
    zoomOut: '<circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/><path d="M7 10h6"/>',
    getIn: '<path d="M10 4h9v16h-9"/><path d="M3 12h10M9.5 8.5 13 12l-3.5 3.5"/>',
    getOut: '<path d="M14 4H5v16h9"/><path d="M10 12h11M17.5 8.5 21 12l-3.5 3.5"/>',
    build: '<rect x="3" y="11" width="18" height="9" rx="1.5"/><rect x="5.5" y="7.5" width="4" height="3.5"/><rect x="14.5" y="7.5" width="4" height="3.5"/><path d="M12 2.5v4"/>',
    again: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3.5V8h-4.5"/><path d="M10 9l5 3-5 3z" ' + DOT + '/>',
    pick: '<ellipse cx="12" cy="19" rx="9" ry="3.3"/><rect x="9.3" y="2.5" width="5.4" height="5" rx="1.6"/><path d="M8 9h8l1 5H7z"/><path d="M10 14v4M14 14v4"/>',
    // v4 missions
    coin: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.2"/>',
    heart: '<path d="M12 20.5S3.5 15 3.5 9.2A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8.5 2.2C20.5 15 12 20.5 12 20.5z"/>',
    bolt: '<path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6z"/>',
    crate: '<rect x="3.5" y="5.5" width="17" height="15" rx="1.5"/><path d="M3.5 10.5h17M3.5 15.5h17M3.5 5.5l17 15"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    cart: '<path d="M2.5 4h3l2.2 11h10.6l2.2-8H6.6"/><circle cx="9" cy="19.2" r="1.7"/><circle cx="17" cy="19.2" r="1.7"/>',
    go: '<path d="M6 4.5v15l13-7.5z" ' + DOT + '/>',
    map: '<path d="M3 6.5 8.5 4l7 2.5L21 4v13.5L15.5 20l-7-2.5L3 20z"/><path d="M8.5 4v13.5M15.5 6.5V20"/>',
    backsp: '<path d="M8.5 5H20v14H8.5L3 12z"/><path d="M11 9l5 6M16 9l-5 6"/>',
    house: '<path d="M3 11.5 12 3.5l9 8"/><path d="M5.5 10v10.5h13V10"/><rect x="10" y="14" width="4" height="6.5"/>',
    menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    all: '<rect x="2.5" y="8" width="6" height="7" rx="1.5"/><rect x="9" y="8" width="6" height="7" rx="1.5"/><rect x="15.5" y="8" width="6" height="7" rx="1.5"/><path d="M3 19h18"/>',
    groupAdd: '<rect x="3.5" y="3" width="6" height="5" rx="1.5"/><path d="M2.5 10h8l1 5h-10z"/><path d="M5 15v5M9 15v5"/><path d="M17 8v8M13 12h8"/>',
    boxSel: '<rect x="3" y="4" width="18" height="16" rx="1.5" stroke-dasharray="3 2.6"/><circle cx="9" cy="12" r="2" ' + DOT + '/><circle cx="15" cy="12" r="2" ' + DOT + '/>',
    eye: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    bulb: '<path d="M9 17.5h6M9.8 21h4.4"/><path d="M12 2.8a6.3 6.3 0 0 0-3.7 11.4c.6.5.9 1.1.9 1.8v1.5h5.6V16c0-.7.3-1.3.9-1.8A6.3 6.3 0 0 0 12 2.8z"/>',
    magnet: '<path d="M5 4v7a7 7 0 0 0 14 0V4"/><path d="M5 4h4v7a3 3 0 0 0 6 0V4h4"/><path d="M5 8h4M15 8h4"/>',
    scatter: '<circle cx="6" cy="7" r="2.2"/><circle cx="16" cy="5.5" r="2.2"/><circle cx="11" cy="13" r="2.2"/><circle cx="18" cy="16" r="2.2"/><circle cx="6" cy="18.5" r="2.2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.3a2.8 2.8 0 1 1 3.9 2.6c-.8.4-1.2 1-1.2 1.8v.8"/><circle cx="12" cy="17.3" r="1" ' + DOT + '/>',
    // web: account screen (js/account.js)
    eyeOff: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3.5 3.5l17 17"/>',
    key: '<circle cx="7.5" cy="12" r="4.5"/><path d="M12 12h9.5M18 12v3.5M21 12v2.5"/>',
    ticket: '<path d="M3 7h18v3.2a1.8 1.8 0 0 0 0 3.6V17H3v-3.2a1.8 1.8 0 0 0 0-3.6z"/><path d="M14.5 7v10" stroke-dasharray="1.8 1.8"/>',
    door: '<path d="M13 3.5H5.5v17H13"/><path d="M10 12h11M17.5 8.5 21 12l-3.5 3.5"/>',
    signin: '<path d="M11 3.5h7.5v17H11"/><path d="M3 12h11M10.5 8.5 14 12l-3.5 3.5"/>',
    download: '<path d="M12 3v12M7 10.5l5 5 5-5"/><path d="M4 17v3.5h16V17"/>',
    upload: '<path d="M12 16V4M7 8.5l5-5 5 5"/><path d="M4 17v3.5h16V17"/>',
    device: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
    hourglass: '<path d="M6 3h12M6 21h12"/><path d="M7.5 3c0 5 9 5 9 9s-9 4-9 9M16.5 3c0 5-9 5-9 9s9 4 9 9"/>',
    personPlus: '<rect x="5" y="2.5" width="7" height="6.5" rx="2"/><path d="M3 11h11l1.5 6H1.5z"/><path d="M5 17v4.5M12 17v4.5"/><path d="M19 7v8M15 11h8"/>',
    // MP: online play
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.8 2.6 4 5.6 4 9s-1.2 6.4-4 9c-2.8-2.6-4-5.6-4-9s1.2-6.4 4-9z"/>',
    thumb: '<path d="M7 10.5v10H3.5v-10z"/><path d="M7 10.5 11 3.5c1.6 0 2.6 1.2 2.2 2.8L12.5 9.5H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20.5H7"/>',
    laugh: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5q1.3-1.6 2.6 0M13.9 9.5q1.3-1.6 2.6 0"/><path d="M7 13h10a5 5 0 0 1-10 0z" ' + DOT + '/>',
    oops: '<circle cx="12" cy="12" r="9"/><path d="M7.5 8l2.5-1M16.5 8 14 7"/><circle cx="9" cy="10.5" r="1.2" ' + DOT + '/><circle cx="15" cy="10.5" r="1.2" ' + DOT + '/><circle cx="12" cy="16" r="2.2"/>',
    gg: '<path d="M7 3.5h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4v1.5A3.5 3.5 0 0 0 7.5 10M17 5h3v1.5a3.5 3.5 0 0 1-3.5 3.5"/><path d="M12 13.5v4M8 21h8M9.5 17.5h5V21h-5z"/>',
    crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/>',
    // GM: game modes
    flags: '<path d="M5 21V3"/><path d="M5 4h8l-2 3 2 3H5"/><path d="M19 21V8"/><path d="M19 9h-7l2 3-2 3h7"/>',
    pole: '<path d="M2.5 21c3-4.5 6-5.5 9.5-5.5s6.5 1 9.5 5.5z"/><path d="M12 15.5V3"/><path d="M12 4h7l-2 2.5 2 2.5h-7"/>',
    run: '<circle cx="14.5" cy="4.5" r="2.2"/><path d="M8 21l3.5-6.5-3-3 4-4.5 3 3.5 3.5 1"/><path d="M11.5 14.5l3.5 2.5v4"/><path d="M8.5 11.5 5.5 14"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    fog: '<path d="M6.5 13H6a3.5 3.5 0 0 1-.3-7A5.5 5.5 0 0 1 16.4 5 4 4 0 0 1 17.5 13"/><path d="M3 16.5h18M5 20h14"/>'
  };
  function iconEl(name, cls) {
    var span = document.createElement('span');
    span.className = 'ic' + (cls ? ' ' + cls : '');
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
    return span;
  }

  /* ================================================================
   * DOM helpers
   * ================================================================ */
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }
  /** Button: inline SVG icon + ONE word (level 1 hides it, level 3 shows phrase). */
  function btn(o) {
    var b = h('button', 'btn ' + (o.cls || ''));
    b.type = 'button';
    if (o.icon) b.appendChild(iconEl(o.icon));
    if (o.word) {
      var l = h('span', 'lbl');
      l.appendChild(h('span', 'w', o.word));
      l.appendChild(h('span', 'p', o.phrase || o.word));
      b.appendChild(l);
      b.setAttribute('aria-label', o.word);
    }
    b.addEventListener('click', function (e) {
      if (o.word && !o.silent) say(state.settings.readingLevel === 3 && o.phrase ? o.phrase : o.word);
      if (o.onClick) o.onClick(e, b);
    });
    return b;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function bump(el, cls) {
    if (!el) return;
    cls = cls || 'shake';
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /** Pop a big icon bubble in the middle (feedback, not a dialog). */
  function pop(iconName, color) {
    var p = h('div', 'pop ' + (color || 'good'));
    p.appendChild(iconEl(iconName));
    document.body.appendChild(p);
    setTimeout(function () { p.remove(); }, 900);
  }

  /** In-page modal. build(card, close). Returns close(). */
  var modalStack = [];
  function modal(build, opts) {
    opts = opts || {};
    var ov = h('div', 'modal ' + (opts.cls || ''));
    var card = h('div', 'modal-card');
    ov.appendChild(card);
    var closed = false;
    function close(v) {
      if (closed) return; closed = true;
      ov.remove();
      modalStack.splice(modalStack.indexOf(entry), 1);
      if (opts.onClose) opts.onClose(v);
    }
    var entry = { close: close };
    modalStack.push(entry);
    ov.addEventListener('pointerdown', function (e) { if (e.target === ov && !opts.sticky) close(); });
    build(card, close);
    document.body.appendChild(ov);
    var f = card.querySelector('input, button');
    if (f) setTimeout(function () { try { f.focus(); } catch (e) { /* ignore */ } }, 30);
    return close;
  }
  /** "sure?" with check / cross icons. Resolves true/false. */
  function sure(iconName, word) {
    return new Promise(function (resolve) {
      var answer = false;
      modal(function (card, close) {
        card.classList.add('sure');
        var top = h('div', 'sure-top');
        top.appendChild(iconEl(iconName || 'trash', 'big'));
        top.appendChild(h('div', 'sure-word', word || 'sure?'));
        card.appendChild(top);
        var row = h('div', 'row center');
        var no = btn({ icon: 'x', word: 'no', cls: 'red', onClick: function () { close(); } });
        var yes = btn({ icon: 'check', word: 'yes', cls: 'green', onClick: function () { answer = true; close(); } });
        row.appendChild(no); row.appendChild(yes);
        card.appendChild(row);
        say(word || 'sure?');
      }, { onClose: function () { resolve(answer); } });
    });
  }

  /** Bouncing brick loader with a 10 s retry fallback. */
  function loaderEl(onRetry) {
    var w = h('div', 'loader');
    var brick = h('div', 'loader-brick');
    brick.appendChild(iconEl('brick'));
    w.appendChild(brick);
    var t = setTimeout(function () {
      if (!w.isConnected) return;
      showRetry(w, onRetry);
    }, 10000);
    w._timer = t;
    return w;
  }
  function showRetry(container, onRetry) {
    clear(container);
    container.className = 'loader failed';
    container.appendChild(btn({ icon: 'retry', word: 'again', cls: 'yellow big', onClick: onRetry }));
  }

  function emptyState(iconName, word) {
    var e = h('div', 'empty');
    e.appendChild(iconEl(iconName, 'big'));
    e.appendChild(h('div', 'empty-word', word));
    return e;
  }

  /* ================================================================
   * Data
   * ================================================================ */
  function partsById() {
    var m = {};
    (window.Figure ? window.Figure.BUILTINS : []).forEach(function (p) { m[p.id] = p; });
    state.parts.forEach(function (p) { m[p.id] = p; });
    return m;
  }
  function partsForSlot(slot) {
    var user = state.parts.filter(function (p) { return p.slot === slot; })
      .sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
    var built = (window.Figure ? window.Figure.BUILTINS : []).filter(function (p) { return p.slot === slot; });
    return user.concat(built);
  }
  var VFIGS = {};   // v4: virtual figures (mission red armies, captives, ready-made dice soldiers); never saved
  // MP: soldiers / photographed vehicles of an online battle, by refId 'net:<player>:<i>' / 'netv:<player>:<i>':
  // { name, w: [weapon kinds], sprite: canvas (no plate) } - received sprites live in memory for the battle only
  var NETFIGS = {}, NETVEH = {};
  function figById(id) {
    for (var i = 0; i < state.figures.length; i++) if (state.figures[i].id === id) return state.figures[i];
    return VFIGS[id] || null;
  }
  function applySettings() {
    var s = state.settings;
    document.body.classList.remove('rl-1', 'rl-2', 'rl-3');
    document.body.classList.add('rl-' + (s.readingLevel === 1 || s.readingLevel === 3 ? s.readingLevel : 2));
    try { if (window.Speech) window.Speech.setEnabled(!!s.speak); } catch (e) { /* ignore */ }
    try { if (window.Sfx) window.Sfx.setEnabled(s.sound !== false); } catch (e) { /* ignore */ }
    try { if (window.Sfx && window.Sfx.setMusic) { window.Sfx.musicWant = musicWant; window.Sfx.setMusic(s.music !== false && s.sound !== false); /* the speaker (mute) button silences the music too */ } } catch (e) { /* ignore */ }
    renderEar();
  }
  /** v10 music: which tune fits right now. Silence while he reads, spells or counts (nothing may compete with the words). */
  var QUIET_SCREENS = { word: 1, gate: 1, checkout: 1, mcard: 1 };
  function musicWant() {
    var sc = state.screen;
    if (QUIET_SCREENS[sc]) return null;
    // a sum or a word is on screen (their "hear" buttons exist only there), also inside a pop-up
    try { if (document.querySelector('.m-hear, .w-hear')) return null; } catch (e) { /* ignore */ }
    if (sc === 'play' || sc === 'battle' || sc === 'obattle') {
      var g = game;
      if (g && g.mode === 'fight' && !g.over) return g.paused ? null : 'battle';
      return 'menu';
    }
    return 'menu';
  }
  function saveSettings() {
    applySettings();
    call('saveSettings', state.settings).catch(function () { /* settings are best effort */ });
  }

  /* ---- people model v2 migration (read side only; written back when the child saves) ---- */
  var OLD_PART_SLOT = { face: 'head', hands: 'gear', pants: 'gear' };
  function migratePart(p) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string') return null;
    if (OLD_PART_SLOT[p.slot]) { p = Object.assign({}, p); p.slot = OLD_PART_SLOT[p.slot]; }
    return p;
  }
  function normSlot(v, pm) {
    if (!v || typeof v !== 'object' || typeof v.partId !== 'string' || !pm[v.partId]) return null;
    var n = function (x, d) { x = Number(x); return isFinite(x) ? x : d; };
    var sc = n(v.scale, 1);
    return { partId: v.partId, dx: clamp(n(v.dx, 0), -160, 160), dy: clamp(n(v.dy, 0), -160, 160), scale: sc > 0 ? clamp(sc, 0.2, 4) : 1, rot: ((n(v.rot, 0) % 360) + 360) % 360, flip: v.flip === true };
  }
  /** Old figures {hat, face, body, hands, pants, itemL, itemR} -> {body, head, hat, gear, itemL, itemR}. Never throws. */
  function migrateFigure(f, pm) {
    if (!f || typeof f !== 'object' || typeof f.id !== 'string') return null;
    var o = Object.assign({}, f);
    var old = (f.slots && typeof f.slots === 'object') ? f.slots : {};
    var slots = {
      body: normSlot(old.body, pm),
      head: normSlot(old.head || old.face, pm),
      hat: normSlot(old.hat, pm),
      gear: normSlot(old.gear, pm),
      itemL: normSlot(old.itemL, pm),
      itemR: normSlot(old.itemR, pm)
    };
    if (!slots.body) {
      var fb = window.Figure && window.Figure.firstBuiltin('body'), fh = window.Figure && window.Figure.firstBuiltin('head');
      if (fb) slots.body = { partId: fb.id, dx: 0, dy: 0, scale: 1, rot: 0, flip: false };
      if (!slots.head && fh) slots.head = { partId: fh.id, dx: 0, dy: 0, scale: 1, rot: 0, flip: false };
    }
    o.slots = slots;
    o.name = typeof f.name === 'string' ? f.name.slice(0, 20) : '';
    o.team = f.team === 'red' ? 'red' : 'blue';
    return o;
  }

  var loadSeq = 0;
  function loadAll() {
    var seq = ++loadSeq;
    state.loading = true; state.loadFailed = false;
    var p = Promise.all([call('listParts'), call('listFigures'), call('listScenes'), call('getSettings')]);
    return withTimeout(p, 10000).then(function (r) {
      if (seq !== loadSeq) return;
      state.parts = (Array.isArray(r[0]) ? r[0] : []).map(migratePart).filter(Boolean);
      var pm = partsById();
      state.figures = (Array.isArray(r[1]) ? r[1] : []).map(function (f) { return migrateFigure(f, pm); }).filter(Boolean);
      state.scenes = Array.isArray(r[2]) ? r[2] : [];
      var s = r[3] || {};
      // v4: keep every field the store gave us (never drop fields we do not know), then normalise ours
      state.settings = Object.assign({}, (s && typeof s === 'object') ? s : {}, {
        speak: s.speak !== false,
        readingLevel: (s.readingLevel === 1 || s.readingLevel === 3) ? s.readingLevel : 2,
        partsHint: !!s.partsHint,
        sound: s.sound !== false,
        zoom: (typeof s.zoom === 'number' && s.zoom >= 0 && s.zoom < ZOOMS.length) ? Math.round(s.zoom) : ZOOM_DEFAULT,
        progress: MS() ? MS().normProgress(s.progress) : s.progress,
        mathLevel: MS() ? MS().normMathLevel(s.mathLevel) : (s.mathLevel || 2),
        spellLevel: (s.spellLevel === -1 || s.spellLevel === 1) ? s.spellLevel : 0
      });
      state.loaded = true; state.loading = false;
      applySettings();
    }, function (err) {
      if (seq !== loadSeq) return;
      state.loading = false; state.loadFailed = true;
      throw err;
    });
  }
  function retryLoad() {
    loadAll().then(refresh, refresh);
    refresh();
  }
  /** Wrap a screen body that needs lists: loader / retry / content. */
  function needData(container, build) {
    if (state.loaded) { build(container); return; }
    if (state.loadFailed) { var f = h('div', 'loader'); showRetry(f, retryLoad); container.appendChild(f); return; }
    container.appendChild(loaderEl(retryLoad));
  }

  /* ================================================================
   * Shell: ear toggle, screen switching, keyboard routing
   * ================================================================ */
  var earBtn = null, sndBtn = null;
  function renderEar() {
    if (!earBtn) {
      earBtn = h('button', 'ear-btn');
      earBtn.type = 'button';
      earBtn.addEventListener('click', function () {
        state.settings.speak = !state.settings.speak;
        saveSettings();
        if (state.settings.speak) say('on');
      });
      document.body.appendChild(earBtn);
    }
    if (!sndBtn) {
      // v3: sound effects toggle (speaker), next to the ear; remembered in Settings
      sndBtn = h('button', 'ear-btn snd-btn');
      sndBtn.type = 'button';
      sndBtn.addEventListener('click', function () {
        state.settings.sound = state.settings.sound === false;
        saveSettings();
        if (state.settings.sound) { try { if (window.Sfx) { window.Sfx.unlock(); } } catch (e) { /* ignore */ } setTimeout(function () { sfx('click'); }, 60); }
        say(state.settings.sound ? 'sound' : 'quiet');
      });
      document.body.appendChild(sndBtn);
    }
    clear(sndBtn);
    sndBtn.appendChild(iconEl(state.settings.sound !== false ? 'speaker' : 'speakerOff'));
    sndBtn.setAttribute('aria-label', state.settings.sound !== false ? 'sound' : 'quiet');
    sndBtn.classList.toggle('off', state.settings.sound === false);
    clear(earBtn);
    earBtn.appendChild(iconEl(state.settings.speak ? 'ear' : 'earOff'));
    earBtn.setAttribute('aria-label', state.settings.speak ? 'sound on' : 'sound off');
    earBtn.classList.toggle('off', !state.settings.speak);
  }

  function go(screen) {
    if (state.cleanup) { try { state.cleanup(); } catch (e) { /* ignore */ } }
    state.cleanup = null; state.keyDown = null; state.keyUp = null;
    while (modalStack.length) modalStack[modalStack.length - 1].close();
    state.prevScreen = state.screen;   // GM: the free-play gate asks on the way IN to Play, never on a redraw of it
    state.screen = screen;
    document.body.setAttribute('data-screen', screen);
    clear(APP);
    var fn = SCREENS[screen] || SCREENS.home;
    fn();
  }
  function refresh() {
    // re-render current screen keeping in-progress state (editing figure, play scene)
    go(state.screen);
  }

  function topbar(o) {
    var bar = h('div', 'topbar');
    if (o.back !== false) {
      bar.appendChild(btn({ icon: o.backIcon || 'home', word: o.backWord || 'home', cls: 'navy', onClick: o.onBack || function () { go('home'); } }));
    }
    if (o.title) {
      var t = h('div', 'title-chip ' + (o.titleCls || ''));
      t.appendChild(iconEl(o.titleIcon));
      var tl = h('span', 'lbl'); tl.appendChild(h('span', 'w', o.title)); tl.appendChild(h('span', 'p', o.title));
      t.appendChild(tl);
      bar.appendChild(t);
    }
    return bar;
  }

  function isTyping(e) {
    var t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && modalStack.length) { modalStack[modalStack.length - 1].close(); e.preventDefault(); return; }
    if (modalStack.length) return;
    // a cutout editor overlay (class prefix co-) is open: let it own the keyboard
    if (document.querySelector('body > [class^="co-"], body > [class*=" co-"]')) return;
    if (state.keyDown) state.keyDown(e);
  });
  document.addEventListener('keyup', function (e) { if (state.keyUp) state.keyUp(e); });
  window.addEventListener('blur', function () { if (state.keyUp) state.keyUp({ blurAll: true }); });

  /* ================================================================
   * HOME
   * ================================================================ */
  function renderHome() {
    var s = h('div', 'screen screen-home');
    var head = h('div', 'home-head');
    var logo = h('div', 'logo');
    logo.appendChild(iconEl('brick', 'logo-brick'));
    var lt = h('div', 'logo-text');
    lt.appendChild(h('span', 'l1', 'brick'));
    lt.appendChild(h('span', 'l2', 'battle'));
    logo.appendChild(lt);
    head.appendChild(logo);
    // v4: coin and star totals (missions only)
    var pr = progress();
    var score = h('div', 'home-score');
    var cc = h('div', 'score-chip coins'); cc.appendChild(iconEl('coin')); cc.appendChild(h('span', 'score-n', String(pr.coins))); score.appendChild(cc);
    var scs = h('div', 'score-chip stars'); scs.appendChild(iconEl('star')); scs.appendChild(h('span', 'score-n', String(pr.stars))); score.appendChild(scs);
    cc.addEventListener('click', function () { say(pr.coins + ' coins'); });
    scs.addEventListener('click', function () { say(pr.stars + ' stars'); });
    head.appendChild(score);
    var tools = h('div', 'home-tools');
    tools.appendChild(btn({ icon: 'gear', word: 'set', cls: 'navy small', onClick: openSettings }));
    // v10: the walkthrough for new players (js/tutor.js)
    tools.appendChild(btn({ icon: 'bulb', word: 'learn', cls: 'small yellow home-learn', onClick: function () { try { window.BBTutor.start(); } catch (e) { /* ignore */ } } }));
    // full screen (works on every screen once on; hidden if the browser or app refuses it)
    (function () {
      var de = document.documentElement;
      if (!(de && (de.requestFullscreen || de.webkitRequestFullscreen))) return;
      var fb = btn({ icon: 'full', word: 'full', cls: 'small home-full', onClick: function () {
        try {
          var p = (document.fullscreenElement || document.webkitFullscreenElement)
            ? (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen())
            : (de.requestFullscreen ? de.requestFullscreen() : de.webkitRequestFullscreen());
          if (p && p.catch) p.catch(function () { fb.style.display = 'none'; });
        } catch (e) { fb.style.display = 'none'; }
      } });
      tools.appendChild(fb);
    })();
    // web: account chip (signed in, or guest = saved on this device only); never in the artifact
    try {
      var chip = window.Account && window.Account.homeChip ? window.Account.homeChip() : null;
      if (chip) tools.insertBefore(chip, tools.firstChild);
    } catch (e) { /* ignore */ }
    head.appendChild(tools);
    s.appendChild(head);

    var tiles = h('div', 'tiles');
    tiles.appendChild(btn({ icon: 'camera', word: 'parts', phrase: 'my parts', cls: 'tile yellow', onClick: function () { go('parts'); } }));
    tiles.appendChild(btn({ icon: 'person', word: 'people', phrase: 'my people', cls: 'tile red', onClick: function () { go('people'); } }));
    var playT = btn({ icon: 'flag', word: 'play', phrase: "let's play", cls: 'tile green tile-play', onClick: function () { go('play'); } });
    if (gateDue()) playT.appendChild(gateBadge('gate-badge'));   // GM: one sum and one word first (a small lock: number tile + abc)
    tiles.appendChild(playT);
    tiles.appendChild(btn({ icon: 'star', word: 'missions', phrase: 'missions', cls: 'tile blue tile-missions', onClick: function () { go('missions'); } }));
    // MP: online play - only when the site offers it and the browser can make direct connections (never in the artifact)
    if (onlineOK() || nearOK()) { tiles.appendChild(btn({ icon: 'globe', word: 'online', phrase: 'play online', cls: 'tile navy tile-online', onClick: function () { go('online'); } })); s.classList.add('has-online'); }
    s.appendChild(tiles);
    APP.appendChild(s);

    // cloud move arrow (cloud mode with local leftovers)
    if ((state.mode === 'cloud' || state.mode === 'server') && hasStore('localCount')) {
      call('localCount').then(function (n) {
        if (!(n > 0) || !tools.isConnected) return;
        var c = btn({
          icon: 'cloud', word: 'cloud', phrase: 'save to cloud', cls: 'blue small', onClick: function () {
            c.disabled = true;
            call('moveLocalToCloud').then(function () {
              pop('check'); c.remove();
              loadAll().then(refresh, refresh);
            }, function () { c.disabled = false; pop('x', 'bad'); });
          }
        });
        tools.insertBefore(c, tools.firstChild);
      }).catch(function () { /* ignore */ });
    }
    state.keyDown = function (e) {
      if (isTyping(e)) return;
      if (e.key === '1') go('parts'); else if (e.key === '2') go('people'); else if (e.key === '3') go('play'); else if (e.key === '4') go('missions');
    };
    var first = tiles.querySelector('button');
    if (first && !TOUCH) setTimeout(function () { try { first.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 0);
  }

  function openSettings() {
    modal(function (card, close) {
      card.classList.add('settings');
      var row = h('div', 'row center');
      [[1, 'pictures'], [2, 'words'], [3, 'more']].forEach(function (L) {
        var b = btn({
          word: L[1], cls: 'level' + (state.settings.readingLevel === L[0] ? ' on' : ''), onClick: function () {
            state.settings.readingLevel = L[0]; saveSettings();
            Array.prototype.forEach.call(row.children, function (c) { c.classList.remove('on'); });
            b.classList.add('on');
          }
        });
        var art = h('span', 'level-art');
        art.appendChild(iconEl('picture'));
        for (var i = 1; i < L[0]; i++) art.appendChild(h('span', 'level-line'));
        b.insertBefore(art, b.firstChild);
        b.classList.add('lvl-' + L[0]);
        row.appendChild(b);
      });
      // v4: maths level (parent control), next to reading level
      var mrow = h('div', 'row center math-row');
      [[1, '1\u201320'], [2, '1\u2013100'], [3, '\u00d7'], [4, '100+']].forEach(function (L) {   // v6: 4 = hundreds
        var b = btn({
          word: L[1], cls: 'level mlevel' + (state.settings.mathLevel === L[0] ? ' on' : ''), onClick: function () {
            state.settings.mathLevel = L[0]; saveSettings();
            Array.prototype.forEach.call(mrow.children, function (c) { c.classList.remove('on'); });
            b.classList.add('on');
          }
        });
        b.setAttribute('data-math', String(L[0]));
        var art = h('span', 'level-art math-art');
        if (L[0] === 1) { for (var i = 0; i < 3; i++) art.appendChild(h('span', 'mdot')); }
        else if (L[0] === 2) { art.appendChild(h('span', 'mbig', '100')); }
        else if (L[0] === 3) { var grid3 = h('span', 'mgrid'); for (var j = 0; j < 6; j++) grid3.appendChild(h('span', 'mdot')); art.appendChild(grid3); }
        else { art.appendChild(h('span', 'mbig', '1000')); }
        b.insertBefore(art, b.firstChild);
        mrow.appendChild(b);
      });
      // v5: spelling level -1 / 0 / +1 (shifts the word tier)
      var srow = h('div', 'row center spell-row');
      [[-1, '\u22121', 'ab'], [0, '0', 'abc'], [1, '+1', 'abcd']].forEach(function (L) {
        var b = btn({
          word: L[1], cls: 'level mlevel slevel' + (spellLevel() === L[0] ? ' on' : ''), onClick: function () {
            state.settings.spellLevel = L[0]; saveSettings();
            Array.prototype.forEach.call(srow.children, function (c) { c.classList.remove('on'); });
            b.classList.add('on');
          }
        });
        b.setAttribute('data-spell', String(L[0]));
        var art = h('span', 'level-art math-art'); art.appendChild(h('span', 'mbig sabc', L[2]));
        b.insertBefore(art, b.firstChild);
        srow.appendChild(b);
      });
      var levels = h('div', 'set-levels');
      levels.appendChild(row); levels.appendChild(mrow); levels.appendChild(srow);
      card.appendChild(levels);
      var row2 = h('div', 'row center');
      row2.appendChild(btn({
        icon: 'reset', word: 'reset', phrase: 'reset missions', cls: 'red reset-progress', onClick: function () {
          sure('reset', 'reset?').then(function (yes) {
            if (!yes) return;
            state.settings.progress = MS() ? MS().normProgress(null) : null;
            saveSettings();
            pop('check');
            if (state.screen === 'home') refresh();
          });
        }
      }));
      var hideB = btn({   // v6: hide enemies nobody on your team can see; v9: also the fog of war switch
        icon: 'eye', word: 'hide', cls: state.settings.hideUnseen !== false ? 'green set-hide' : 'grey set-hide', onClick: function () {
          state.settings.hideUnseen = state.settings.hideUnseen === false; saveSettings();
          hideB.classList.toggle('green', state.settings.hideUnseen); hideB.classList.toggle('grey', !state.settings.hideUnseen);
        }
      });
      row2.appendChild(hideB);
      var sp = btn({
        icon: state.settings.speak ? 'ear' : 'earOff', word: 'talk', cls: state.settings.speak ? 'green' : 'grey',
        onClick: function () {
          state.settings.speak = !state.settings.speak; saveSettings();
          sp.classList.toggle('green', state.settings.speak); sp.classList.toggle('grey', !state.settings.speak);
          var ic = sp.querySelector('.ic'); sp.replaceChild(iconEl(state.settings.speak ? 'ear' : 'earOff'), ic);
          if (state.settings.speak) say('talk');
        }
      });
      row2.appendChild(sp);
      var musB = btn({   // v10: music switch (on by default)
        icon: 'note', word: 'music', cls: (state.settings.music !== false ? 'green' : 'grey') + ' set-music', onClick: function () {
          state.settings.music = state.settings.music === false; saveSettings();
          musB.classList.toggle('green', state.settings.music); musB.classList.toggle('grey', !state.settings.music);
        }
      });
      row2.appendChild(musB);
      var gateB = btn({   // GM: parent switch for the free-play gate (one sum + one word before Play); on by default
        icon: 'lock', word: 'gate', cls: (state.settings.gate !== false ? 'green' : 'grey') + ' set-gate', onClick: function () {
          state.settings.gate = state.settings.gate === false; saveSettings();
          gateB.classList.toggle('green', state.settings.gate); gateB.classList.toggle('grey', !state.settings.gate);
        }
      });
      row2.appendChild(gateB);
      var doneSet = btn({ icon: 'check', word: 'done', cls: 'blue', onClick: function () { close(); } });
      row2.appendChild(doneSet);
      // web: the voice picker from js/speech.js (speaker icon, the device's English voices, slow / normal)
      try { var vb = window.Speech && window.Speech.pickerButton && window.Speech.pickerButton(BrickBattleUI()); if (vb) row2.insertBefore(vb, doneSet); } catch (e) { /* ignore */ }
      card.appendChild(row2);
    });
  }

  /* ================================================================
   * PARTS
   * ================================================================ */
  var fileInput = null;
  function getFileInput() {
    if (fileInput) return fileInput;
    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.multiple = true;
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(fileInput.files || []);
      fileInput.value = '';
      addPhotoFiles(files);
    });
    document.body.appendChild(fileInput);
    return fileInput;
  }

  // web: the server can switch photo uploads off (ALLOW_UPLOADS=false); always on elsewhere
  function uploadsOK() {
    try { return !hasStore('uploadsAllowed') || window.Store.uploadsAllowed() !== false; } catch (e) { return true; }
  }
  var adding = false;
  function addPhotoFiles(files) {
    if (!uploadsOK()) return;
    files = files.filter(function (f) { return f && (!f.type || /^image\//.test(f.type)); });
    if (!files.length || adding) return;
    if (!window.Cutout || typeof window.Cutout.open !== 'function') { pop('x', 'bad'); return; }
    adding = true;
    var slot = state.partsSlot;
    var i = 0;
    function next() {
      if (i >= files.length) { adding = false; return; }
      var file = files[i++];
      var p;
      try { p = Promise.resolve(window.Cutout.open({ file: file, slot: slot })); } catch (e) { p = Promise.reject(e); }
      p.then(function (res) {
        if (!res || !res.blob) return null;
        var n = state.parts.filter(function (x) { return x.slot === slot; }).length + 1;
        return call('addPart', { slot: slot, name: SLOT_WORD[slot] + ' ' + n, blob: res.blob, w: res.w, h: res.h })
          .then(function (part) {
            if (part) {
              state.parts.push(part);
              pop('check');
              say('yes');
              if (state.screen === 'parts') { state.partsSlot = slot; refresh(); }
            }
          });
      }).catch(function () { pop('x', 'bad'); }).then(next);
    }
    next();
  }

  function renderParts() {
    var s = h('div', 'screen screen-parts');
    var bar = topbar({ title: 'parts', titleIcon: 'camera', titleCls: 'yellow' });
    s.appendChild(bar);

    var tabs = h('div', 'tabs');
    PART_SLOTS.forEach(function (slot) {
      var b = btn({
        icon: SLOT_ICON[slot], word: SLOT_WORD[slot], cls: 'tab' + (state.partsSlot === slot ? ' on' : ''),
        onClick: function () { state.partsSlot = slot; refresh(); }
      });
      b.setAttribute('data-slot', slot);
      tabs.appendChild(b);
    });
    s.appendChild(tabs);

    var body = h('div', 'parts-body');
    s.appendChild(body);
    APP.appendChild(s);

    needData(body, function (body) {
      var grid = h('div', 'grid parts-grid');
      if (uploadsOK()) {
        var add = btn({ icon: 'camera', word: 'photo', phrase: 'add a photo', cls: 'add-tile yellow', onClick: function () { getFileInput().click(); } });
        add.appendChild(h('span', 'plus-badge')).appendChild(iconEl('plus'));
        grid.appendChild(add);
      }
      var list = partsForSlot(state.partsSlot);
      list.forEach(function (part) {
        var c = h('button', 'part-card' + (part.builtin ? ' builtin' : ''));
        c.type = 'button';
        c.setAttribute('aria-label', part.name || SLOT_WORD[part.slot]);
        var img = h('img'); img.alt = ''; img.draggable = false; img.src = window.Figure.urlOf(part);
        c.appendChild(img);
        if (part.builtin) c.appendChild(h('span', 'brick-dot'));
        else c.appendChild(h('span', 'part-name', part.name || ''));
        c.addEventListener('click', function () {
          say(part.name || SLOT_WORD[part.slot]);
          if (part.builtin) { bump(c, 'wiggle'); return; }
          openPartSheet(part);
        });
        grid.appendChild(c);
      });
      body.appendChild(grid);
      if (!state.settings.partsHint && uploadsOK()) showPartsHint(body);
    });

    // drag & drop images anywhere on this screen
    var dropOn = function (e) {
      if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') === -1) return;
      e.preventDefault(); s.classList.add('dropping');
    };
    var dropOff = function (e) { if (e.target === s || !s.contains(e.relatedTarget)) s.classList.remove('dropping'); };
    var drop = function (e) {
      if (!e.dataTransfer) return;
      e.preventDefault(); s.classList.remove('dropping');
      addPhotoFiles(Array.prototype.slice.call(e.dataTransfer.files || []));
    };
    document.addEventListener('dragover', dropOn);
    document.addEventListener('dragleave', dropOff);
    document.addEventListener('drop', drop);
    state.cleanup = function () {
      document.removeEventListener('dragover', dropOn);
      document.removeEventListener('dragleave', dropOff);
      document.removeEventListener('drop', drop);
    };
    state.keyDown = function (e) {
      if (isTyping(e)) return;
      var i = PART_SLOTS.indexOf(state.partsSlot);
      if (e.key === 'ArrowRight' && e.target === document.body) { state.partsSlot = PART_SLOTS[(i + 1) % PART_SLOTS.length]; refresh(); }
      else if (e.key === 'ArrowLeft' && e.target === document.body) { state.partsSlot = PART_SLOTS[(i + PART_SLOTS.length - 1) % PART_SLOTS.length]; refresh(); }
    };
  }

  function showPartsHint(container) {
    var hint = h('div', 'hint');
    var pics = h('div', 'hint-pics');
    var paper = h('div', 'hint-paper');
    paper.appendChild(iconEl('hat', 'hint-part'));
    pics.appendChild(paper);
    pics.appendChild(h('span', 'hint-plus', '+'));
    pics.appendChild(iconEl('camera', 'hint-cam'));
    hint.appendChild(pics);
    hint.appendChild(h('div', 'hint-word', 'white paper'));
    hint.appendChild(btn({
      icon: 'check', word: 'ok', cls: 'green small', onClick: function () {
        state.settings.partsHint = true; saveSettings(); hint.remove();
      }
    }));
    container.appendChild(hint);
    say('white paper');
  }

  function openPartSheet(part) {
    modal(function (card, close) {
      card.classList.add('part-sheet');
      var img = h('img', 'sheet-img'); img.alt = ''; img.src = window.Figure.urlOf(part);
      card.appendChild(img);
      var side = h('div', 'sheet-side');
      var row = h('div', 'row');
      var input = h('input', 'name-input');
      input.type = 'text'; input.maxLength = 20; input.value = part.name || '';
      input.setAttribute('aria-label', 'name'); input.autocomplete = 'off'; input.spellcheck = false;
      row.appendChild(input);
      var ok = btn({
        icon: 'check', word: 'ok', cls: 'green', onClick: function () {
          var name = input.value.trim().slice(0, 20);
          if (!name) { bump(input); return; }
          call('updatePart', part.id, { name: name }).then(function (np) {
            var i = state.parts.indexOf(part);
            if (i >= 0) state.parts[i] = np && np.id ? migratePart(np) : Object.assign(part, { name: name });
            close(); refresh();
          }, function () { pop('x', 'bad'); });
        }
      });
      row.appendChild(ok);
      side.appendChild(row);
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') ok.click(); });
      var row2 = h('div', 'row');
      row2.appendChild(btn({ icon: 'speaker', word: 'say', cls: 'blue', silent: true, onClick: function () { say(input.value || part.name); } }));
      row2.appendChild(btn({
        icon: 'trash', word: 'delete', cls: 'red', onClick: function () {
          close();
          sure('trash').then(function (yes) {
            if (!yes) return;
            call('deletePart', part.id).then(function () {
              state.parts = state.parts.filter(function (p) { return p.id !== part.id; });
              refresh();
            }, function () { pop('x', 'bad'); });
          });
        }
      }));
      row2.appendChild(btn({ icon: 'x', word: 'close', cls: 'grey', onClick: function () { close(); } }));
      side.appendChild(row2);
      card.appendChild(side);
    });
  }

  /* ================================================================
   * PEOPLE: roster
   * ================================================================ */
  function renderPeople() {
    var s = h('div', 'screen screen-people');
    s.appendChild(topbar({ title: 'people', titleIcon: 'person', titleCls: 'red' }));
    var body = h('div', 'people-body');
    s.appendChild(body);
    APP.appendChild(s);
    needData(body, function (body) {
      var grid = h('div', 'grid roster');
      var add = btn({ icon: 'plus', word: 'new', phrase: 'new person', cls: 'add-tile red', onClick: function () { startNewFigure(); } });
      grid.appendChild(add);
      var pmap = partsById();
      var figs = state.figures.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      figs.forEach(function (fig) {
        var c = h('button', 'fig-card team-' + (fig.team === 'red' ? 'red' : 'blue'));
        c.type = 'button';
        c.setAttribute('data-id', fig.id);
        var art = h('div', 'fig-card-art');
        art.appendChild(window.Figure.render(fig, pmap, { height: TOUCH ? 96 : 140 }));
        c.appendChild(art);
        c.appendChild(h('span', 'fig-name', fig.name || ''));
        c.addEventListener('click', function () { say(fig.name); editFigure(fig); });
        if (state.justSaved === fig.id) c.classList.add('fresh');
        grid.appendChild(c);
      });
      state.justSaved = null;
      if (!figs.length) { var em = emptyState('person', 'empty'); em.classList.add('empty-tile'); grid.appendChild(em); }
      body.appendChild(grid);
    });
  }

  function slotVal(partId) { return { partId: partId, dx: 0, dy: 0, scale: 1, rot: 0, flip: false }; }
  function newFigure() {
    var slots = window.Figure.emptySlots();
    var b = window.Figure.firstBuiltin('body'), hd = window.Figure.firstBuiltin('head');
    if (b) slots.body = slotVal(b.id);
    if (hd) slots.head = slotVal(hd.id);
    return { id: uuid(), name: '', team: 'blue', slots: slots, createdAt: Date.now(), updatedAt: Date.now() };
  }
  function startNewFigure() {
    state.editing = { fig: newFigure(), isNew: true, slot: 'body', dirty: false };
    go('builder');
  }
  function editFigure(fig) {
    var f = clone(fig);
    f.slots = Object.assign(window.Figure.emptySlots(), f.slots || {});
    state.editing = { fig: f, isNew: false, slot: 'body', dirty: false };
    go('builder');
  }

  /* ================================================================
   * BUILDER
   * ================================================================ */
  function renderBuilder() {
    var ed = state.editing;
    if (!ed) { go('people'); return; }
    var fig = ed.fig;
    var s = h('div', 'screen screen-builder');

    // --- top bar: back, name, say, team, save
    var bar = topbar({
      backIcon: 'back', backWord: 'back',
      onBack: function () {
        if (!ed.dirty) { go('people'); return; }
        sure('save', 'leave?').then(function (yes) { if (yes) go('people'); });
      }
    });
    var nameInput = h('input', 'name-input');
    nameInput.type = 'text'; nameInput.maxLength = 20; nameInput.value = fig.name || '';
    nameInput.placeholder = '?';
    nameInput.setAttribute('aria-label', 'name');
    nameInput.autocomplete = 'off'; nameInput.spellcheck = false; nameInput.setAttribute('autocapitalize', 'words');
    nameInput.addEventListener('input', function () { fig.name = nameInput.value.slice(0, 20); ed.dirty = true; });
    nameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === 'Escape') nameInput.blur(); });
    bar.appendChild(nameInput);
    bar.appendChild(btn({ icon: 'speaker', word: 'say', cls: 'blue', silent: true, onClick: function () { say(nameInput.value.trim() || 'name'); } }));
    var teamBtn = btn({
      icon: 'team', word: fig.team === 'red' ? 'red' : 'blue', cls: 'team-btn ' + (fig.team === 'red' ? 'red' : 'blue'), silent: true,
      onClick: function () {
        fig.team = fig.team === 'red' ? 'blue' : 'red'; ed.dirty = true;
        teamBtn.className = 'btn team-btn ' + fig.team;
        teamBtn.querySelector('.w').textContent = fig.team;
        teamBtn.querySelector('.p').textContent = fig.team;
        teamBtn.setAttribute('aria-label', fig.team);
        say(fig.team);
        updatePreview();
      }
    });
    bar.appendChild(teamBtn);
    var saveBtn = btn({ icon: 'check', word: 'save', phrase: 'save it', cls: 'green', onClick: saveFigure });
    bar.appendChild(saveBtn);
    s.appendChild(bar);

    // --- main: slots | preview | actions
    var main = h('div', 'builder-main');
    var slotCol = h('div', 'slot-col');
    var slotBtns = {};
    FIG_SLOTS.forEach(function (sl) {
      var b = btn({ icon: SLOT_ICON[sl], word: SLOT_WORD[sl], cls: 'slot-btn', onClick: function () { selectSlot(sl); } });
      b.setAttribute('data-slot', sl);
      slotBtns[sl] = b;
      slotCol.appendChild(b);
    });
    main.appendChild(slotCol);

    var stageWrap = h('div', 'preview');
    var previewHost = h('div', 'preview-host');
    stageWrap.appendChild(previewHost);
    main.appendChild(stageWrap);

    var actCol = h('div', 'act-col');
    actCol.appendChild(btn({ icon: 'dice', word: 'dice', phrase: 'surprise me', cls: 'yellow', onClick: randomize }));
    actCol.appendChild(btn({
      icon: 'copy', word: 'copy', cls: 'blue', onClick: function () {
        var c = clone(fig);
        c.id = uuid(); c.createdAt = Date.now(); c.updatedAt = Date.now();
        var base = (fig.name || 'hero').trim();
        c.name = (base.length > 17 ? base.slice(0, 17) : base) + ' 2';
        state.editing = { fig: c, isNew: true, slot: ed.slot, dirty: true };
        pop('copy');
        go('builder');
      }
    }));
    actCol.appendChild(btn({
      icon: 'trash', word: 'delete', cls: 'red', onClick: function () {
        sure('trash').then(function (yes) {
          if (!yes) return;
          if (ed.isNew) { go('people'); return; }
          call('deleteFigure', fig.id).then(function () {
            state.figures = state.figures.filter(function (f) { return f.id !== fig.id; });
            go('people');
          }, function () { pop('x', 'bad'); });
        });
      }
    }));
    main.appendChild(actCol);
    s.appendChild(main);

    // --- strip of parts for the selected slot
    var strip = h('div', 'strip');
    s.appendChild(strip);
    APP.appendChild(s);

    var figEl = null, figH = 0;
    function previewHeight() {
      var r = stageWrap.getBoundingClientRect();
      return Math.max(80, Math.floor(Math.min(r.height - 12, (r.width - 12) * 1.5)));
    }
    function buildPreview() {
      clear(previewHost);
      figH = previewHeight();
      figEl = window.Figure.render(fig, partsById(), { height: figH });
      previewHost.appendChild(figEl);
      drawHighlight();
    }
    function updatePreview() {
      if (!figEl) return buildPreview();
      window.Figure.update(figEl, fig, partsById());
      drawHighlight();
    }
    function drawHighlight() {
      if (!figEl) return;
      var rig = figEl.querySelector('.figure-rig');
      Array.prototype.forEach.call(rig.querySelectorAll('.slot-hl'), function (e) { e.remove(); });
      var b = window.Figure.slotRect(fig, partsById(), ed.slot);
      if (!b) return;
      var d = h('div', 'slot-hl');
      d.style.left = (b.x - 4) + 'px'; d.style.top = (b.y - 4) + 'px';
      d.style.width = (b.w + 8) + 'px'; d.style.height = (b.h + 8) + 'px';
      rig.appendChild(d);
    }

    function selectSlot(sl) {
      ed.slot = sl;
      Object.keys(slotBtns).forEach(function (k) { slotBtns[k].classList.toggle('on', k === sl); });
      fillStrip();
      drawHighlight();
    }
    function fillStrip() {
      clear(strip);
      var sl = ed.slot;
      var cur = fig.slots[sl];
      var row = h('div', 'strip-parts');
      var none = btn({ icon: 'none', word: 'none', cls: 'chip' + (!cur ? ' on' : ''), onClick: function () { setPart(sl, null); } });
      row.appendChild(none);
      partsForSlot(window.Figure.PART_SLOT[sl]).forEach(function (part) {
        var c = h('button', 'chip part-chip' + (cur && cur.partId === part.id ? ' on' : '') + (part.builtin ? ' builtin' : ''));
        c.type = 'button';
        c.setAttribute('aria-label', part.name || '');
        c.setAttribute('data-part', part.id);
        var img = h('img'); img.alt = ''; img.draggable = false; img.src = window.Figure.urlOf(part);
        c.appendChild(img);
        c.addEventListener('click', function () { say(part.name); setPart(sl, part.id); });
        row.appendChild(c);
      });
      var photo = btn({ icon: 'camera', word: 'photo', cls: 'chip yellow', onClick: function () { state.partsSlot = window.Figure.PART_SLOT[sl]; leaveTo('parts'); } });
      if (uploadsOK()) row.appendChild(photo);
      strip.appendChild(row);

      var tools = h('div', 'strip-tools');
      var dis = !cur;
      [['shrink', 'small', function () { scaleBy(1 / 1.1); }],
       ['grow', 'big', function () { scaleBy(1.1); }],
       ['turn', 'turn', function () { turnBy(15); }],
       ['flip', 'flip', function () { flipPart(); }],
       ['reset', 'reset', function () { var c = fig.slots[sl]; if (c) { c.dx = 0; c.dy = 0; c.scale = 1; c.rot = 0; c.flip = false; ed.dirty = true; updatePreview(); } }]
      ].forEach(function (t) {
        var b = btn({ icon: t[0], word: t[1], cls: 'chip navy', onClick: t[2] });
        b.disabled = dis;
        tools.appendChild(b);
      });
      strip.appendChild(tools);
      var on = row.querySelector('.on');
      if (on && on.scrollIntoView) { try { on.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* ignore */ } }
    }
    function leaveTo(screen) {
      if (!ed.dirty) { go(screen); return; }
      sure('save', 'leave?').then(function (yes) { if (yes) go(screen); });
    }
    function setPart(sl, partId) {
      fig.slots[sl] = partId ? slotVal(partId) : null;
      ed.dirty = true;
      updatePreview();
      fillStrip();
    }
    function scaleBy(f) {
      var c = fig.slots[ed.slot]; if (!c) return;
      c.scale = clamp(Math.round(c.scale * f * 1000) / 1000, 0.3, 3);
      ed.dirty = true; updatePreview();
    }
    function turnBy(deg) {
      var c = fig.slots[ed.slot]; if (!c) return;
      c.rot = ((((+c.rot || 0) + deg) % 360) + 360) % 360;
      ed.dirty = true; updatePreview();
    }
    function flipPart() {
      var c = fig.slots[ed.slot]; if (!c) return;
      c.flip = !c.flip;
      ed.dirty = true; updatePreview();
    }
    function nudge(dx, dy) {
      var c = fig.slots[ed.slot]; if (!c) return;
      c.dx = clamp(c.dx + dx, -120, 120); c.dy = clamp(c.dy + dy, -120, 120);
      ed.dirty = true; updatePreview();
    }
    function randomize() {
      var CHANCE = { body: 1, head: 1, hat: 0.4, gear: 0.4, itemR: 0.8, itemL: 0.2 };
      FIG_SLOTS.forEach(function (sl) {
        var opts = partsForSlot(window.Figure.PART_SLOT[sl]);
        fig.slots[sl] = (opts.length && Math.random() < CHANCE[sl]) ? slotVal(pick(opts).id) : null;
      });
      if (!nameInput.value.trim()) { fig.name = pick(NAMES); nameInput.value = fig.name; }
      ed.dirty = true;
      updatePreview(); fillStrip();
      bump(figEl, 'wiggle');
    }
    function saveFigure() {
      var name = nameInput.value.trim().slice(0, 20);
      if (!name) {
        var n = state.figures.length + 1;
        name = 'hero ' + n;
        nameInput.value = name;
      }
      fig.name = name;
      fig.updatedAt = Date.now();
      if (!fig.createdAt) fig.createdAt = fig.updatedAt;
      saveBtn.disabled = true;
      call('saveFigure', clone(fig)).then(function (saved) {
        saved = (saved && saved.id) ? saved : clone(fig);
        var i = -1;
        state.figures.forEach(function (f, k) { if (f.id === saved.id) i = k; });
        if (i >= 0) state.figures[i] = saved; else state.figures.push(saved);
        state.justSaved = saved.id;
        ed.dirty = false; ed.isNew = false;
        pop('check');
        go('people');
      }, function () { saveBtn.disabled = false; pop('x', 'bad'); });
    }

    // --- preview pointer: tap selects slot, drag nudges, wheel / pinch scales
    var pointers = {}, drag = null, pinch = null;
    function rigPoint(e) {
      var r = figEl.getBoundingClientRect();
      var k = figH / window.Figure.H;
      return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, k: k };
    }
    function slotAt(p) {
      // front-most first
      var order = ['itemR', 'itemL', 'hat', 'head', 'gear', 'body'], pm = partsById();
      for (var i = 0; i < order.length; i++) {
        var sl = order[i];
        if (!fig.slots[sl]) continue;
        var b = window.Figure.slotRect(fig, pm, sl);
        if (b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return sl;
      }
      return null;
    }
    stageWrap.addEventListener('pointerdown', function (e) {
      if (!figEl) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { stageWrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var c = fig.slots[ed.slot];
        pinch = c ? { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: c.scale } : null;
        drag = null;
      } else if (ids.length === 1) {
        var c1 = fig.slots[ed.slot];
        drag = { x: e.clientX, y: e.clientY, moved: false, start: c1 ? { dx: c1.dx, dy: c1.dy } : null };
      }
    });
    stageWrap.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (pinch && ids.length >= 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var c = fig.slots[ed.slot];
        if (c) { c.scale = clamp(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), 0.3, 3); ed.dirty = true; updatePreview(); }
        return;
      }
      if (!drag) return;
      var ddx = e.clientX - drag.x, ddy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(ddx, ddy) < 6) return;
      drag.moved = true;
      var cur = fig.slots[ed.slot];
      if (!cur || !drag.start) return;
      var k = figH / window.Figure.H;
      cur.dx = clamp(Math.round(drag.start.dx + ddx / k), -120, 120);
      cur.dy = clamp(Math.round(drag.start.dy + ddy / k), -120, 120);
      ed.dirty = true;
      updatePreview();
    });
    function endPointer(e) {
      if (!pointers[e.pointerId]) return;
      delete pointers[e.pointerId];
      if (drag && !drag.moved && e.type === 'pointerup') {
        var sl = slotAt(rigPoint(e));
        if (sl && sl !== ed.slot) { selectSlot(sl); say(SLOT_WORD[sl]); }
      }
      if (Object.keys(pointers).length < 2) pinch = null;
      if (!Object.keys(pointers).length) drag = null;
    }
    stageWrap.addEventListener('pointerup', endPointer);
    stageWrap.addEventListener('pointercancel', endPointer);
    stageWrap.addEventListener('wheel', function (e) {
      e.preventDefault();
      scaleBy(e.deltaY < 0 ? 1.06 : 1 / 1.06);
    }, { passive: false });

    state.keyDown = function (e) {
      if (isTyping(e)) return;
      var step = e.shiftKey ? 5 : 1;
      if (e.key === 'ArrowLeft') { nudge(-step, 0); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { nudge(step, 0); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { nudge(0, -step); e.preventDefault(); }
      else if (e.key === 'ArrowDown') { nudge(0, step); e.preventDefault(); }
      else if (e.key === '+' || e.key === '=') { scaleBy(1.1); }
      else if (e.key === ']') { turnBy(15); }
      else if (e.key === '[') { turnBy(-15); }
      else if (e.key === '-' || e.key === '_') { scaleBy(1 / 1.1); }
    };

    var ro = null, rt = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(function () {
        cancelAnimationFrame(rt);
        rt = requestAnimationFrame(function () { if (Math.abs(previewHeight() - figH) > 2) buildPreview(); });
      });
      ro.observe(stageWrap);
    }
    state.cleanup = function () { if (ro) ro.disconnect(); };

    buildPreview();
    selectSlot(ed.slot || 'body');
  }

  /* ================================================================
   * PLAY: an oblique top-down battlefield ("2.5D")
   *   World: flat map WORLD.w x WORLD.h units, seen from above at an angle:
   *     screenX = (worldX - camX) * z,  screenY = (worldY - camY) * TILT * z
   *   Sprites (units, props) are upright billboards anchored at their feet and
   *   depth-sorted by worldY. Ground + prop shadows are cached in one canvas.
   *   TERRAINS (data) + Scene.seed -> layout (paths, patches, props) - deterministic.
   *   Game.scene (saved data) <-> Game.units (runtime). Game.systems run each frame
   *   with dt (skipped while Game.paused unless system.always), then render().
   * ================================================================ */
  var WORLD = { w: 2400, h: 1600 };
  var TILT = 0.6;               // ground foreshortening
  var CLIFF = 46;               // px (at zoom 1) of the board's front face
  var PERSON_H = 110;           // world units
  var VEHICLE_W = 300;
  var INK = '#1d1b2c';
  var TEAM_COLOR = { blue: '#4a8cff', red: '#ff5a5f', green: '#2fb457', none: '#ffc93c' };
  /* MP part 1: any number of teams. Teams are colours; players are separate "owners" (u.owner = player id). */
  var TEAMS = ['blue', 'red', 'green'];
  function isTeam(t) { return t === 'blue' || t === 'red' || t === 'green'; }
  function nextTeam(t) { var i = TEAMS.indexOf(t); return TEAMS[(i + 1) % TEAMS.length]; }
  /** a figure's own (saved) team: the builder only knows blue / red */
  function figTeam(fig) { return fig && isTeam(fig.team) ? fig.team : (fig && fig.team === 'red' ? 'red' : 'blue'); }

  /* ---------------- v3: weapons, zoom, vehicles (data tables, easy to tune) ----------------
   * range in world units (a person is 110 tall), dmg per hit (person hp 100), rate = shots/s,
   * speed = projectile speed (units/s), spread = random aim error (radians), splash = radius. */
  var WEAPONS = {
    fists:   { range: 60,   dmg: 4,  rate: 1,    melee: true },
    knife:   { range: 70,   dmg: 40, rate: 1.5,  melee: true },   // v6: 12 -> 40 dmg, 1.5/s = 60 dps up close; never misses, ignores cover
    pistol:  { range: 380,  dmg: 8,  rate: 1.5,  speed: 950,  spread: 0.07,  look: 'small' },
    smg:     { range: 420,  dmg: 5,  rate: 5,    speed: 1000, spread: 0.09,  look: 'small' },
    rifle:   { range: 620,  dmg: 14, rate: 1.2,  speed: 1250, spread: 0.05,  look: 'mid' },
    mg:      { range: 560,  dmg: 7,  rate: 6,    speed: 1150, spread: 0.08,  look: 'mid', shells: true },
    sniper:  { range: 1000, dmg: 45, rate: 0.4,  speed: 2100, spread: 0.015, look: 'long' },
    bazooka: { range: 700,  dmg: 60, rate: 0.3,  speed: 540,  spread: 0.04,  look: 'rocket', splash: 120 },
    cannon:  { range: 800,  dmg: 100, rate: 0.35, speed: 900,  spread: 0.03,  look: 'shell', splash: 150 },   // v6: 70 -> 120, splash 100 -> 150; v8: 120 -> 100
    vmg:     { range: 560,  dmg: 10, rate: 6,    speed: 1150, spread: 0.08,  look: 'mid', shells: true },        // v6: mounted mg, 7 -> 10 per shot
    tool:    null
  };
  var PERSON_HP = 100, THROWN_HP = 30;
  /* ---- v6 balance tables (easy to tune) ---- */
  var WALK = 170;   // W: the old base walking speed, world units / s
  var SPEED_K = { heli: 1.6, jeep: 1.0, truck: 1.0, armour: 0.85, boat: 0.72, tank: 0.70, photo: 0.9 };
  var WEAPON_SPEED_K = { fists: 0.60, knife: 0.60, tool: 0.60, pistol: 0.58, smg: 0.54, rifle: 0.50, sniper: 0.46, mg: 0.42, bazooka: 0.40 };
  var HEAVY = { bazooka: 1, cannon: 1 };
  var DUAL_K = 0.60, GUN_KNIFE_K = 0.95;   // v6: two guns fire at 60% each; a gun with a knife in the other hand at 95%
  var WHEELED = { jeep: 1, truck: 1, armour: 1, photo: 1 };   // everything else is small arms
  var ARMOUR = { tank: { small: 0.2, heavy: 1 }, armour: { small: 0.4, heavy: 1 }, blockade: { small: 0.4, heavy: 1 } };   // damage multipliers by attacker class
  // helicopter in the air: chance an incoming shot misses (moving); hovering = x0.6; landed = none
  var HELI_EVADE = { small: 0.45, sniper: 0.25, heavy: 0.70 }, HELI_HOVER_K = 0.6;
  // crew: 1 = driver fires at half rate; 2 = driver + gunner; tank 3rd = loader (+25%)
  function crewRateK(u) { var n = u.riders.length; if (n <= 1) return 0.5; if (u.vtype === 'tank' && n >= 3) return 1.25; return 1; }
  function handRateK(u) { if (u.dual) return DUAL_K; if (u.weapon2 && WEAPONS[u.weapon2] && WEAPONS[u.weapon2].melee && !(WEAPONS[u.weapon] || {}).melee) return GUN_KNIFE_K; return 1; }
  var BAZOOKA_VEH_K = 2;   // v8: rockets do double damage to every vehicle (and the blockade); soldiers and props unchanged
  function armourK(u, kind) {
    var isVeh = u.kind === 'vehicle' || u.blockade;
    var A = isVeh ? ARMOUR[u.vtype] : null;
    var k = !A ? 1 : HEAVY[kind] ? A.heavy : A.small;
    if (isVeh && kind === 'bazooka') k *= BAZOOKA_VEH_K;
    return k;
  }
  function evadeChance(u, kind) {
    if (!(u.fly && u.alt > 30)) return 0;
    var base = HEAVY[kind] ? HELI_EVADE.heavy : kind === 'sniper' ? HELI_EVADE.sniper : HELI_EVADE.small;
    return Math.hypot(u.vx, u.vy) > 12 ? base : base * HELI_HOVER_K;
  }
  var PHOTO_VEH = { seats: 4, hp: 300, speed: 230, gun: 'mg' };   // photographed vehicles
  var ZOOMS = [0.5, 0.7, 1, 1.4, 1.9];   // x the fitted scale; v2 shipped level 2 (1.0)
  var FAR_ZOOMS = [0.32, 0.2];           // v6: extra levels -1, -2 (big maps only) to see much of the map
  function zoomF(i) { return i >= 0 ? ZOOMS[Math.min(i, ZOOMS.length - 1)] : FAR_ZOOMS[Math.min(-i - 1, FAR_ZOOMS.length - 1)]; }
  var ZOOM_DEFAULT = 1;                  // one level further out than v2
  var YAW3 = 0.3;                        // vehicles stand at a three-quarter angle
  var BLOCKERS = { pine: 1, round: 1, rock: 1, boulder: 1, log: 1, stump: 1, bare: 1, block: 1 };   // props that stop shots
  var PROC = { proc: true };             // sprite marker: vehicle drawn live by VehicleArt
  function VA() { return window.VehicleArt || null; }
  function sfx(name, o) { try { if (window.Sfx && state.settings.sound !== false) window.Sfx.play(name, o); } catch (e) { /* ignore */ } }

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    s = String(s);
    var hs = 2166136261;
    for (var i = 0; i < s.length; i++) { hs ^= s.charCodeAt(i); hs = Math.imul(hs, 16777619); }
    return hs >>> 0;
  }
  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /** Terrains are data: palette, ground look, props, particles, walk speed. */
  var TERRAINS = {
    winter: {
      id: 'winter', word: 'winter', icon: 'snow', walkSpeed: 0.78,
      ground: {
        base: '#e6eef8', patches: ['#d6e2f0', '#f6faff', '#c9d9ec', '#eef5fc'],
        special: { kind: 'ice', color: '#bfe1f5', edge: '#93c4e4', shine: 'rgba(255,255,255,.8)', count: 6 },
        check: 'rgba(110,150,200,0.06)', grid: 'rgba(70,110,165,0.10)',
        path: '#d0dcea', pathEdge: '#b4c6dc', rut: 'rgba(110,140,185,0.45)',
        decor: [{ kind: 'sparkle', n: 1400, colors: ['#ffffff', '#c3d6ec', '#ffffff'] }, { kind: 'pebble', n: 160, colors: ['#8a9bb2', '#a9b8cb'] }],
        shadow: 'rgba(50,80,130,0.24)'
      },
      void: '#1f3358', cliff: ['#ffffff', '#c9d7e8', '#7d6a58', '#5b4a3d'], haze: '235,244,255', hazeA: 0.5,
      props: [['pine', 5], ['rock', 2], ['drift', 2], ['bare', 1]], propCount: 100,
      pal: {
        leaf: '#2f8a5a', leafDark: '#1e6743', leafLight: '#48a974', trunk: '#7a4a2a', trunkDark: '#5a341d',
        rock: '#8f9cb2', rockDark: '#6c788d', rockLight: '#b9c4d6', snow: '#ffffff', snowShade: '#cddcee', snowy: true
      },
      particles: { kind: 'snow', per: 6500 },
      tracks: { foot: 'rgba(100,135,185,0.5)', wheel: 'rgba(100,130,175,0.42)' }
    },
    desert: {
      id: 'desert', word: 'desert', icon: 'sun', walkSpeed: 0.9,
      ground: {
        base: '#e8c78e', patches: ['#dcb575', '#f2d9a8', '#d0a565', '#ecd09a'],
        special: { kind: 'crack', color: '#d9ad70', edge: '#b88a52', shine: 'rgba(120,80,40,.45)', count: 7 },
        check: 'rgba(150,100,40,0.05)', grid: 'rgba(130,85,35,0.09)',
        path: '#d6b07a', pathEdge: '#c29a62', rut: 'rgba(140,95,50,0.45)',
        decor: [{ kind: 'ripple', n: 260, colors: ['rgba(170,120,60,.35)', 'rgba(255,240,205,.6)'] }, { kind: 'pebble', n: 420, colors: ['#b9874f', '#a2723f', '#f3dfb4'] }],
        shadow: 'rgba(110,60,20,0.26)'
      },
      void: '#5a3a24', cliff: ['#f0d4a0', '#d6a868', '#b0703f', '#8a5230'], haze: '255,238,205', hazeA: 0.45,
      props: [['cactus', 4], ['rock', 3], ['shrub', 2], ['boulder', 1]], propCount: 110,
      pal: {
        cactus: '#4e9b4c', cactusDark: '#357035', cactusLight: '#79c266', trunk: '#8a5a33', trunkDark: '#5e3a1e',
        rock: '#c97e4b', rockDark: '#98573a', rockLight: '#e8a46e', shrub: '#a69350', shrubDark: '#7b6a34', shrubLight: '#c6b56c',
        snowy: false
      },
      particles: { kind: 'dust', per: 9000 },
      tracks: { foot: 'rgba(140,95,45,0.45)', wheel: 'rgba(130,85,40,0.4)' }
    },
    forest: {
      id: 'forest', word: 'forest', icon: 'tree', walkSpeed: 1,
      ground: {
        base: '#72b552', patches: ['#62a547', '#85c662', '#57953e', '#7cbd58'],
        special: { kind: 'dirt', color: '#9c7a4c', edge: '#7a5a34', shine: 'rgba(60,40,20,.35)', count: 6 },
        check: 'rgba(30,80,20,0.06)', grid: 'rgba(25,70,20,0.10)',
        path: '#b88d58', pathEdge: '#8e6a40', rut: 'rgba(90,60,30,0.5)',
        decor: [{ kind: 'tuft', n: 1300, colors: ['#4f8f37', '#9ad372', '#5c9c40'] }, { kind: 'flower', n: 260, colors: ['#ffffff', '#ffd23f', '#ff8fb0', '#b9a2ff'] }],
        shadow: 'rgba(20,60,20,0.30)'
      },
      void: '#1e3a22', cliff: ['#5ea343', '#8a6440', '#6b4a2e', '#4d3420'], haze: '225,245,225', hazeA: 0.4,
      props: [['pine', 3], ['round', 3], ['bush', 2], ['rock', 1], ['log', 1], ['stump', 1]], propCount: 110,
      pal: {
        leaf: '#2f8f4a', leafDark: '#1f6a35', leafLight: '#52b464', round: '#3f9e3c', roundDark: '#2b7a2b', roundLight: '#71c454',
        trunk: '#7a4a2a', trunkDark: '#56331c', rock: '#9198a3', rockDark: '#6d7480', rockLight: '#b7bdc6',
        bush: '#3c9a43', bushDark: '#2a7431', bushLight: '#6cc366', snowy: false
      },
      particles: { kind: 'leaf', per: 16000 },
      tracks: { foot: 'rgba(40,85,30,0.45)', wheel: 'rgba(80,60,30,0.40)' }
    }
  };
  var TERRAIN_ORDER = ['winter', 'desert', 'forest'];

  /* ---------------- props: original procedural art ---------------- */
  function strokeFill(c, fill, lw) {
    c.fillStyle = fill; c.fill();
    c.lineWidth = lw || 3.5; c.strokeStyle = INK; c.stroke();
  }
  function blobUnion(c, circles, fill, lw) {
    // outline the union of circles: thick ink first, then fill over the inner lines
    c.lineWidth = (lw || 3.5) * 2; c.strokeStyle = INK;
    circles.forEach(function (q) { c.beginPath(); c.arc(q[0], q[1], q[2], 0, 6.2832); c.stroke(); });
    c.fillStyle = fill;
    circles.forEach(function (q) { c.beginPath(); c.arc(q[0], q[1], q[2], 0, 6.2832); c.fill(); });
  }
  function clipCircles(c, circles) {
    c.beginPath();
    circles.forEach(function (q) { c.moveTo(q[0] + q[2], q[1]); c.arc(q[0], q[1], q[2], 0, 6.2832); });
    c.clip();
  }
  var PROP_TYPES = {
    // v6: water blobs are props for collision / steering only (painted into the ground, never drawn upright)
    water: { w: 0, h: 0, r: 80, hidden: true, draw: function () {} },
    // v6: plain stone blocks for ruins
    block: {
      w: 56, h: 52, r: 22,
      draw: function (c, w, h, P, rng) {
        var x0 = 4, y0 = 12, bw = w - 8, bh = h - 16;
        c.fillStyle = P.rockDark || '#6d7480'; c.beginPath(); c.moveTo(x0 + bw, y0); c.lineTo(x0 + bw + 0, y0 + bh); c.lineTo(x0 + bw - 8, y0 + bh + 4); c.lineTo(x0 + bw - 8, y0 + 4); c.closePath(); c.fill();
        c.fillStyle = P.rock || '#9198a3'; c.fillRect(x0, y0 + 4, bw - 8, bh);
        c.fillStyle = P.rockLight || '#b7bdc6'; c.beginPath(); c.moveTo(x0, y0 + 4); c.lineTo(x0 + 8, y0 - 4); c.lineTo(x0 + bw, y0 - 4); c.lineTo(x0 + bw - 8, y0 + 4); c.closePath(); c.fill();
        if (P.snowy) { c.fillStyle = P.snow; c.fillRect(x0 + 2, y0 - 2, bw - 8, 5); }
        c.lineWidth = 3; c.strokeStyle = INK; c.lineJoin = 'round';
        c.strokeRect(x0, y0 + 4, bw - 8, bh);
        c.beginPath(); c.moveTo(x0, y0 + 4); c.lineTo(x0 + 8, y0 - 4); c.lineTo(x0 + bw, y0 - 4); c.lineTo(x0 + bw, y0 + bh - 4); c.lineTo(x0 + bw - 8, y0 + bh + 4); c.moveTo(x0 + bw - 8, y0 + 4); c.lineTo(x0 + bw, y0 - 4); c.stroke();
        c.lineWidth = 2; c.strokeStyle = 'rgba(29,27,44,.4)'; c.beginPath(); c.moveTo(x0 + 6, y0 + 4 + bh * 0.5); c.lineTo(x0 + bw - 14, y0 + 4 + bh * 0.5); c.moveTo(x0 + bw * 0.45, y0 + 6); c.lineTo(x0 + bw * 0.45, y0 + 4 + bh * 0.5); c.stroke();
        if (rng() < 0.5) { c.fillStyle = 'rgba(29,27,44,.25)'; c.beginPath(); c.moveTo(x0 + bw - 8, y0 + 4); c.lineTo(x0 + bw - 20, y0 + 16); c.lineTo(x0 + bw - 8, y0 + 18); c.fill(); }
      }
    },
    pine: {
      w: 116, h: 214, r: 24,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2;
        c.beginPath(); c.rect(cx - 9, h - 34, 18, 32); strokeFill(c, P.trunk);
        var tiers = 3;
        for (var i = 0; i < tiers; i++) {
          var base = h - 26 - i * h * 0.23, tw = w * (0.98 - i * 0.24), th = h * (0.40 - i * 0.02);
          var top = base - th, j = (rng() - 0.5) * 6;
          c.beginPath();
          c.moveTo(cx + j * 0.3, top);
          c.lineTo(cx + tw / 2, base);
          c.quadraticCurveTo(cx + tw / 4, base - 8, cx, base + 2);
          c.quadraticCurveTo(cx - tw / 4, base - 8, cx - tw / 2, base);
          c.closePath();
          c.save(); c.clip();
          c.fillStyle = P.leaf; c.fillRect(0, top - 2, w, th + 12);
          c.fillStyle = P.leafDark; c.beginPath(); c.moveTo(cx + 2, top); c.lineTo(cx + tw, base + 4); c.lineTo(cx + 6, base + 4); c.closePath(); c.fill();
          c.fillStyle = P.leafLight; c.beginPath(); c.moveTo(cx - 3, top + 10); c.lineTo(cx - tw * 0.33, base - 6); c.lineTo(cx - tw * 0.18, base - 6); c.closePath(); c.fill();
          if (P.snowy) {
            c.fillStyle = P.snow;
            c.beginPath(); c.moveTo(cx, top - 2); c.lineTo(cx + tw * 0.2, top + th * 0.42); c.lineTo(cx + tw * 0.08, top + th * 0.36);
            c.lineTo(cx, top + th * 0.46); c.lineTo(cx - tw * 0.1, top + th * 0.36); c.lineTo(cx - tw * 0.22, top + th * 0.44); c.closePath(); c.fill();
            c.fillStyle = P.snow; c.beginPath(); c.ellipse(cx - tw * 0.22, base - 6, tw * 0.16, 5, 0, 0, 6.2832); c.fill();
          }
          c.restore();
          c.beginPath();
          c.moveTo(cx + j * 0.3, top); c.lineTo(cx + tw / 2, base);
          c.quadraticCurveTo(cx + tw / 4, base - 8, cx, base + 2);
          c.quadraticCurveTo(cx - tw / 4, base - 8, cx - tw / 2, base); c.closePath();
          c.lineWidth = 3.5; c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke();
        }
      }
    },
    round: {
      w: 156, h: 204, r: 28,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2;
        c.beginPath(); c.moveTo(cx - 12, h - 2); c.lineTo(cx - 8, h - 80); c.lineTo(cx + 8, h - 80); c.lineTo(cx + 13, h - 2); c.closePath(); strokeFill(c, P.trunk);
        var cy = h - 128, R = w * 0.27;
        var cs = [[cx, cy - R * 0.55, R], [cx - R * 0.95, cy + R * 0.15, R * 0.82], [cx + R * 0.95, cy + R * 0.12, R * 0.85], [cx, cy + R * 0.55, R * 0.9],
          [cx - R * 0.45 + (rng() - 0.5) * 10, cy - R * 0.9, R * 0.6]];
        blobUnion(c, cs, P.round);
        c.save(); clipCircles(c, cs);
        c.fillStyle = P.roundDark; c.beginPath(); c.arc(cx + R * 0.9, cy + R * 0.9, R * 1.3, 0, 6.2832); c.fill();
        c.fillStyle = P.roundLight;
        c.beginPath(); c.arc(cx - R * 0.5, cy - R * 0.75, R * 0.45, 0, 6.2832); c.fill();
        c.beginPath(); c.arc(cx - R * 1.15, cy, R * 0.3, 0, 6.2832); c.fill();
        c.restore();
      }
    },
    bare: {
      w: 120, h: 176, r: 14,
      draw: function (c, w, h, P) {
        var cx = w / 2;
        c.lineCap = 'round'; c.lineJoin = 'round';
        var br = [[cx, h - 2, cx, h - 110], [cx, h - 70, cx - 36, h - 120], [cx, h - 90, cx + 38, h - 140], [cx - 20, h - 100, cx - 30, h - 150], [cx, h - 110, cx + 6, h - 168], [cx + 20, h - 118, cx + 44, h - 116]];
        [[13, INK], [7.5, P.trunk]].forEach(function (L, k) {
          c.strokeStyle = L[1];
          br.forEach(function (b, i) { c.lineWidth = L[0] * (i === 0 ? 1.6 : 0.8) + (k ? 0 : 0); c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(b[2], b[3]); c.stroke(); });
        });
        if (P.snowy) {
          c.strokeStyle = P.snow; c.lineWidth = 3.5;
          br.slice(1).forEach(function (b) { c.beginPath(); c.moveTo((b[0] + b[2]) / 2, (b[1] + b[3]) / 2 - 4); c.lineTo(b[2], b[3] - 4); c.stroke(); });
        }
      }
    },
    rock: {
      w: 116, h: 74, r: 40,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2, n = 8, pts = [];
        for (var i = 0; i < n; i++) {
          var a = Math.PI + i / (n - 1) * Math.PI;   // upper half outline
          var rr = 0.82 + rng() * 0.22;
          pts.push([cx + Math.cos(a) * w * 0.47 * rr, h - 6 + Math.sin(a) * (h - 10) * rr]);
        }
        c.beginPath(); c.moveTo(cx - w * 0.47, h - 4);
        pts.forEach(function (p) { c.lineTo(p[0], p[1]); });
        c.lineTo(cx + w * 0.47, h - 4); c.quadraticCurveTo(cx, h + 3, cx - w * 0.47, h - 4); c.closePath();
        c.save(); c.clip();
        c.fillStyle = P.rock; c.fillRect(0, 0, w, h + 4);
        c.fillStyle = P.rockDark; c.beginPath(); c.moveTo(cx + 4, 0); c.lineTo(w, 0); c.lineTo(w, h + 4); c.lineTo(cx - 10, h + 4); c.closePath(); c.fill();
        c.fillStyle = P.rockLight; c.beginPath(); c.ellipse(cx - w * 0.12, h * 0.38, w * 0.26, h * 0.2, -0.2, 0, 6.2832); c.fill();
        if (P.snowy) { c.fillStyle = P.snow; c.beginPath(); c.ellipse(cx - 4, h * 0.2, w * 0.36, h * 0.2, 0, 0, 6.2832); c.fill(); c.fillStyle = P.snowShade; c.beginPath(); c.ellipse(cx + w * 0.18, h * 0.28, w * 0.14, h * 0.07, 0, 0, 6.2832); c.fill(); }
        c.restore();
        c.beginPath(); c.moveTo(cx - w * 0.47, h - 4);
        pts.forEach(function (p) { c.lineTo(p[0], p[1]); });
        c.lineTo(cx + w * 0.47, h - 4); c.quadraticCurveTo(cx, h + 3, cx - w * 0.47, h - 4); c.closePath();
        c.lineWidth = 3.5; c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke();
        c.beginPath(); c.moveTo(cx + 2, h * 0.3); c.lineTo(cx - 6, h * 0.62); c.lineWidth = 2.5; c.stroke();
      }
    },
    boulder: {
      w: 150, h: 104, r: 52,
      draw: function (c, w, h, P, rng) {
        // flat-topped sandstone block with a lit top face
        var x0 = 10, x1 = w - 10, top = 18, tf = 22;
        c.beginPath(); c.moveTo(x0 + 6, h - 4); c.lineTo(x0, top + tf * 0.5); c.lineTo(x0 + 18, top); c.lineTo(x1 - 14, top - 4); c.lineTo(x1, top + tf * 0.5); c.lineTo(x1 - 4, h - 4);
        c.quadraticCurveTo(w / 2, h + 4, x0 + 6, h - 4); c.closePath();
        c.save(); c.clip();
        c.fillStyle = P.rock; c.fillRect(0, 0, w, h + 4);
        c.fillStyle = P.rockDark; c.fillRect(w * 0.6, 0, w, h + 4);
        c.fillStyle = P.rockLight; c.beginPath(); c.moveTo(x0, top + tf * 0.5); c.lineTo(x0 + 18, top); c.lineTo(x1 - 14, top - 4); c.lineTo(x1, top + tf * 0.5); c.lineTo(x1 - 20, top + tf); c.lineTo(x0 + 14, top + tf + 2); c.closePath(); c.fill();
        c.strokeStyle = 'rgba(29,27,44,.35)'; c.lineWidth = 2.5;
        for (var i = 0; i < 3; i++) { var y = top + tf + 14 + i * 16 + rng() * 4; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y + (rng() - 0.5) * 6); c.stroke(); }
        c.restore();
        c.beginPath(); c.moveTo(x0 + 6, h - 4); c.lineTo(x0, top + tf * 0.5); c.lineTo(x0 + 18, top); c.lineTo(x1 - 14, top - 4); c.lineTo(x1, top + tf * 0.5); c.lineTo(x1 - 4, h - 4);
        c.quadraticCurveTo(w / 2, h + 4, x0 + 6, h - 4); c.closePath();
        c.lineWidth = 3.5; c.strokeStyle = INK; c.lineJoin = 'round'; c.stroke();
        c.beginPath(); c.moveTo(x0 + 14, top + tf + 2); c.lineTo(x1 - 20, top + tf); c.lineWidth = 2.5; c.stroke();
      }
    },
    drift: {
      w: 170, h: 50, r: 50,
      draw: function (c, w, h, P, rng) {
        var pk = w * (0.35 + rng() * 0.2);
        function shape() { c.beginPath(); c.moveTo(4, h - 3); c.bezierCurveTo(w * 0.15, h - 14, pk - 30, 6, pk, 6); c.bezierCurveTo(pk + 34, 6, w * 0.85, h - 18, w - 4, h - 3); c.quadraticCurveTo(w / 2, h + 4, 4, h - 3); c.closePath(); }
        shape(); c.save(); c.clip();
        c.fillStyle = P.snow; c.fillRect(0, 0, w, h + 4);
        c.fillStyle = P.snowShade; c.beginPath(); c.ellipse(pk + w * 0.32, h, w * 0.4, h * 0.65, 0, 0, 6.2832); c.fill();
        c.restore();
        shape(); c.lineWidth = 3; c.strokeStyle = '#5d7393'; c.stroke();
      }
    },
    cactus: {
      w: 96, h: 146, r: 18,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2;
        var arms = [[cx - 2, h - 62, cx - 32, h - 62, cx - 32, h - 96 - rng() * 14], [cx + 2, h - 80, cx + 30, h - 80, cx + 30, h - 108 - rng() * 12]];
        c.lineCap = 'round'; c.lineJoin = 'round';
        [[30, INK], [23, P.cactus]].forEach(function (L) {
          c.strokeStyle = L[1]; c.lineWidth = L[0] * 0.75;
          arms.forEach(function (a) { c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(a[2], a[3]); c.lineTo(a[4], a[5]); c.stroke(); });
          c.lineWidth = L[0]; c.beginPath(); c.moveTo(cx, h - 6); c.lineTo(cx, 18); c.stroke();
        });
        c.strokeStyle = P.cactusDark; c.lineWidth = 6; c.beginPath(); c.moveTo(cx + 6, h - 8); c.lineTo(cx + 6, 22); c.stroke();
        c.strokeStyle = P.cactusLight; c.lineWidth = 3; c.beginPath(); c.moveTo(cx - 5, h - 12); c.lineTo(cx - 5, 24); c.stroke();
        arms.forEach(function (a) { c.beginPath(); c.moveTo(a[2] - 3, a[3] - 4); c.lineTo(a[4] - 3, a[5] + 2); c.stroke(); });
        c.fillStyle = '#ff8fb0'; c.strokeStyle = INK; c.lineWidth = 2;
        c.beginPath(); c.arc(cx, 10, 5, 0, 6.2832); c.fill(); c.stroke();
      }
    },
    shrub: {
      w: 96, h: 58, r: 26,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2;
        c.lineCap = 'round'; c.strokeStyle = P.trunkDark; c.lineWidth = 3;
        for (var i = 0; i < 7; i++) { var a = Math.PI + 0.3 + i / 6 * (Math.PI - 0.6); c.beginPath(); c.moveTo(cx, h - 4); c.lineTo(cx + Math.cos(a) * w * 0.48, h - 4 + Math.sin(a) * h * 0.95); c.stroke(); }
        var cs = [[cx - 22, h - 22, 16], [cx + 20, h - 22, 17], [cx, h - 32, 19], [cx - 8, h - 14, 14], [cx + 10, h - 13, 14]];
        cs.forEach(function (q) { q[0] += (rng() - 0.5) * 6; });
        blobUnion(c, cs, P.shrub, 3);
        c.save(); clipCircles(c, cs);
        c.fillStyle = P.shrubDark; c.beginPath(); c.arc(cx + 26, h, 30, 0, 6.2832); c.fill();
        c.fillStyle = P.shrubLight; c.beginPath(); c.arc(cx - 10, h - 40, 10, 0, 6.2832); c.fill();
        c.restore();
      }
    },
    bush: {
      w: 100, h: 64, r: 28,
      draw: function (c, w, h, P, rng) {
        var cx = w / 2;
        var cs = [[cx - 24, h - 22, 20], [cx + 22, h - 22, 21], [cx, h - 36, 24], [cx - 6, h - 16, 18]];
        blobUnion(c, cs, P.bush, 3);
        c.save(); clipCircles(c, cs);
        c.fillStyle = P.bushDark; c.beginPath(); c.arc(cx + 30, h + 4, 34, 0, 6.2832); c.fill();
        c.fillStyle = P.bushLight; c.beginPath(); c.arc(cx - 10, h - 48, 12, 0, 6.2832); c.fill();
        c.restore();
        if (rng() < 0.6) {
          c.fillStyle = '#ff5a5f'; c.strokeStyle = INK; c.lineWidth = 1.5;
          [[cx - 14, h - 34], [cx + 12, h - 30], [cx + 2, h - 46]].forEach(function (b) { c.beginPath(); c.arc(b[0], b[1], 4, 0, 6.2832); c.fill(); c.stroke(); });
        }
      }
    },
    log: {
      w: 176, h: 56, r: 46,
      draw: function (c, w, h, P) {
        c.beginPath(); c.moveTo(18, 12); c.lineTo(w - 26, 12); c.lineTo(w - 26, h - 4); c.lineTo(18, h - 4); c.closePath();
        c.save(); c.clip(); c.fillStyle = P.trunk; c.fillRect(0, 0, w, h);
        c.fillStyle = P.trunkDark; c.fillRect(0, h * 0.62, w, h);
        c.strokeStyle = 'rgba(29,27,44,.35)'; c.lineWidth = 2.5;
        c.beginPath(); c.moveTo(30, 24); c.lineTo(110, 24); c.moveTo(50, 36); c.lineTo(140, 36); c.stroke();
        c.restore();
        c.beginPath(); c.moveTo(18, 12); c.lineTo(w - 26, 12); c.moveTo(18, h - 4); c.lineTo(w - 26, h - 4); c.lineWidth = 3.5; c.strokeStyle = INK; c.stroke();
        c.beginPath(); c.ellipse(18, (h + 8) / 2, 12, (h - 16) / 2, 0, 0, 6.2832); strokeFill(c, P.trunk);
        c.beginPath(); c.ellipse(w - 26, (h + 8) / 2, 14, (h - 16) / 2, 0, 0, 6.2832); strokeFill(c, '#e2b97f');
        c.beginPath(); c.ellipse(w - 26, (h + 8) / 2, 7, (h - 16) / 4, 0, 0, 6.2832); c.lineWidth = 2; c.stroke();
      }
    },
    stump: {
      w: 74, h: 54, r: 26,
      draw: function (c, w, h, P) {
        c.beginPath(); c.moveTo(8, 16); c.lineTo(10, h - 6); c.quadraticCurveTo(w / 2, h + 2, w - 10, h - 6); c.lineTo(w - 8, 16); strokeFill(c, P.trunk);
        c.fillStyle = P.trunkDark; c.fillRect(w / 2 + 6, 18, 10, h - 26);
        c.beginPath(); c.ellipse(w / 2, 16, w / 2 - 8, 10, 0, 0, 6.2832); strokeFill(c, '#e2b97f');
        c.beginPath(); c.ellipse(w / 2, 16, 12, 4.5, 0, 0, 6.2832); c.lineWidth = 2; c.stroke();
      }
    }
  };

  var propSprites = {};
  function propSprite(T, kind, v) {
    var key = T.id + ':' + kind + ':' + v;
    if (propSprites[key]) return propSprites[key];
    var ty = PROP_TYPES[kind], RES = 2, PAD = 12;
    var c = document.createElement('canvas');
    c.width = Math.ceil((ty.w + PAD * 2) * RES); c.height = Math.ceil((ty.h + PAD * 2) * RES);
    var x = c.getContext('2d');
    x.setTransform(RES, 0, 0, RES, PAD * RES, PAD * RES);
    x.lineJoin = 'round';
    try { ty.draw(x, ty.w, ty.h, T.pal, mulberry(hashStr(key))); } catch (e) { /* art bug must not kill the game */ }
    c.ax = (ty.w / 2 + PAD) * RES; c.ay = (ty.h + PAD) * RES; c.res = RES;
    propSprites[key] = c;
    return c;
  }

  /* ---------------- layout from seed ---------------- */
  function catmull(pts, steps) {
    var out = [];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (var s = 0; s < steps; s++) {
        var t = s / steps, t2 = t * t, t3 = t2 * t;
        out.push({
          x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
        });
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }
  function distToPoly(x, y, pts) {
    var best = 1e9;
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      var t = clamp(((x - a.x) * dx + (y - a.y) * dy) / l2, 0, 1);
      var ex = a.x + dx * t - x, ey = a.y + dy * t - y, d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }
  var layoutCache = {};
  /* v6: a clear corridor along every road: the widest vehicle (tank, collision ellipse 106 x 64) plus a margin
   * fits at every point of every road, so nothing (tree, rock, water, block) may overlap that. Deterministic. */
  var ROAD_RX = 106 + 12, ROAD_RY = 64 + 10;
  function roadPoints(paths, step) {
    var pts = [];
    paths.forEach(function (path) {
      for (var i = 0; i < path.length - 1; i++) {
        var a = path[i], b = path[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
        for (var k = 0; k < n; k++) pts.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
      }
      pts.push(path[path.length - 1]);
    });
    return pts;
  }
  function roadClear(props, paths) {
    var pts = roadPoints(paths, 20), cell = 200, grid = {};
    pts.forEach(function (q) { var k = Math.floor(q.x / cell) + ',' + Math.floor(q.y / cell); (grid[k] || (grid[k] = [])).push(q); });
    return props.filter(function (p) {
      var rx = ROAD_RX + p.r, ry = ROAD_RY + p.r * 0.8;
      for (var gx = Math.floor((p.x - rx) / cell); gx <= Math.floor((p.x + rx) / cell); gx++) for (var gy = Math.floor((p.y - ry) / cell); gy <= Math.floor((p.y + ry) / cell); gy++) {
        var a = grid[gx + ',' + gy]; if (!a) continue;
        for (var i = 0; i < a.length; i++) { var nx = (a[i].x - p.x) / rx, ny = (a[i].y - p.y) / ry; if (nx * nx + ny * ny < 1) return false; }
      }
      return true;
    });
  }
  /** road mask for the wheeled-vehicle bonus (cells within the road surface) */
  function onRoadSurface(L, x, y) {
    if (!L._road) {
      var C = 40, W = Math.ceil(L.W / C), H = Math.ceil(L.H / C), m = new Uint8Array(W * H);
      roadPoints(L.paths, 15).forEach(function (q) {
        for (var gx = Math.floor((q.x - 50) / C); gx <= Math.floor((q.x + 50) / C); gx++) for (var gy = Math.floor((q.y - 50) / C); gy <= Math.floor((q.y + 50) / C); gy++) {
          if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
          if (Math.hypot(gx * C + C / 2 - q.x, gy * C + C / 2 - q.y) < 50) m[gy * W + gx] = 1;
        }
      });
      L._road = { C: C, W: W, H: H, m: m };
    }
    var R = L._road, gx2 = Math.floor(x / R.C), gy2 = Math.floor(y / R.C);
    return gx2 >= 0 && gy2 >= 0 && gx2 < R.W && gy2 < R.H && !!R.m[gy2 * R.W + gx2];
  }
  function makeLayout(T, seed, size) {
    if (size === BIG_MAP) return makeBigLayout(T, seed);   // v6 big free-play maps
    var key = T.id + ':' + seed;
    if (layoutCache[key]) return layoutCache[key];
    var rng = mulberry((seed ^ hashStr(T.id)) >>> 0);
    var W = SMALL_MAP.w, H = SMALL_MAP.h, i;
    // two winding paths: one across, one down
    var a = [], y = H * (0.35 + rng() * 0.3);
    for (var x = -120; x <= W + 400; x += 400) { a.push({ x: x, y: y }); y = clamp(y + (rng() - 0.5) * 320, H * 0.2, H * 0.8); }
    var b = [], bx = W * (0.25 + rng() * 0.5);
    for (var yy = -120; yy <= H + 350; yy += 350) { b.push({ x: bx, y: yy }); bx = clamp(bx + (rng() - 0.5) * 360, W * 0.15, W * 0.85); }
    var paths = [catmull(a, 14), catmull(b, 12)];
    var clearings = [{ x: W / 2, y: H / 2, r: 300 }];
    for (i = 0; i < 2; i++) clearings.push({ x: W * (0.15 + rng() * 0.7), y: H * (0.15 + rng() * 0.7), r: 170 + rng() * 80 });
    var patches = [];
    for (i = 0; i < 46; i++) patches.push({ x: rng() * W, y: rng() * H, r: 120 + rng() * 300, c: T.ground.patches[Math.floor(rng() * T.ground.patches.length)], a: 0.35 + rng() * 0.45 });
    var specials = [];
    for (i = 0; i < T.ground.special.count; i++) {
      var sx = 150 + rng() * (W - 300), sy = 150 + rng() * (H - 300), sr = 70 + rng() * 90, pts = [];
      if (distToPoly(sx, sy, paths[0]) < sr + 60 || distToPoly(sx, sy, paths[1]) < sr + 60) continue;
      for (var k = 0; k < 11; k++) { var ang = k / 11 * 6.2832, rr = sr * (0.7 + rng() * 0.45); pts.push({ x: sx + Math.cos(ang) * rr * 1.35, y: sy + Math.sin(ang) * rr }); }
      specials.push({ x: sx, y: sy, r: sr, pts: pts });
    }
    // props: weighted kinds, loosely clustered, off paths and clearings
    var total = 0;
    T.props.forEach(function (p) { total += p[1]; });
    function pickKind() { var r = rng() * total; for (var q = 0; q < T.props.length; q++) { r -= T.props[q][1]; if (r <= 0) return T.props[q][0]; } return T.props[0][0]; }
    var props = [];
    for (var tries = 0; tries < 4000 && props.length < T.propCount; tries++) {
      var kind = pickKind(), ty = PROP_TYPES[kind], s = 0.82 + rng() * 0.36, r = ty.r * s, px, py;
      if (props.length && rng() < 0.55) {
        var base = props[Math.floor(rng() * props.length)], an = rng() * 6.2832, dd = 70 + rng() * 130;
        px = base.x + Math.cos(an) * dd; py = base.y + Math.sin(an) * dd * 0.8;
      } else { px = 50 + rng() * (W - 100); py = 60 + rng() * (H - 90); }
      if (px < 50 || px > W - 50 || py < 60 || py > H - 30) continue;
      if (distToPoly(px, py, paths[0]) < 62 + r || distToPoly(px, py, paths[1]) < 62 + r) continue;
      var bad = false;
      for (i = 0; i < clearings.length && !bad; i++) if (Math.hypot(px - clearings[i].x, py - clearings[i].y) < clearings[i].r + r) bad = true;
      for (i = 0; i < props.length && !bad; i++) if (Math.hypot(px - props[i].x, py - props[i].y) < r + props[i].r + 28) bad = true;
      if (bad) continue;
      props.push({ kind: kind, x: Math.round(px), y: Math.round(py), r: r, s: s, v: Math.floor(rng() * 3), flip: rng() < 0.5 });
    }
    props = roadClear(props, paths);   // v6: roads are always drivable (props that sat on them are dropped)
    props.sort(function (p, q) { return p.y - q.y; });
    props.forEach(function (p, i) { p.id = i; });   // v6: stable ids (destroyed props are saved by id)
    var L = { seed: seed, W: W, H: H, paths: paths, clearings: clearings, patches: patches, specials: specials, props: props, landmarks: [] };
    layoutCache[key] = L;
    return L;
  }

  /* ================================================================
   * v6 BIG MAPS (free play): 5200 x 3500, roads with crossings, dense woods / rock fields / dune belts,
   * water (impassable, units path around it), landmarks (hill ring, block ruin, bridges).
   * Old scenes (no size) keep the 2400 x 1600 map and their exact layout.
   * ================================================================ */
  var SMALL_MAP = { w: 2400, h: 1600 }, BIG_MAP = { w: 5200, h: 3500 };
  function sceneSize(sc) { return (sc && sc.size && sc.size.w === BIG_MAP.w && sc.size.h === BIG_MAP.h) ? BIG_MAP : SMALL_MAP; }
  function setWorld(sz) { WORLD.w = sz.w; WORLD.h = sz.h; }
  var WATER = {
    winter: { kind: 'ice', shore: '#f4f8fd', edge: '#9cc3e4', fill: '#bfe0f6', deep: '#9fcdee', shine: 'rgba(255,255,255,.85)' },
    desert: { kind: 'oasis', shore: '#cfe08a', edge: '#6aa04a', fill: '#4fb3d9', deep: '#2f8fc0', shine: 'rgba(255,255,255,.6)' },
    forest: { kind: 'pond', shore: '#a7c46b', edge: '#5a8a3a', fill: '#4a9fd0', deep: '#2f7db6', shine: 'rgba(255,255,255,.55)' }
  };
  var ZONE_KINDS = {
    winter: [{ k: 'woods', props: [['pine', 6], ['bare', 1]] }, { k: 'rocks', props: [['rock', 3], ['drift', 2]] }],
    desert: [{ k: 'dunes', props: [['shrub', 2], ['rock', 2], ['boulder', 2]] }, { k: 'cacti', props: [['cactus', 5], ['shrub', 1]] }],
    forest: [{ k: 'woods', props: [['pine', 3], ['round', 4], ['bush', 1]] }, { k: 'rocks', props: [['rock', 3], ['stump', 1], ['log', 1]] }]
  };
  function weighted(rng, list) { var t = 0; list.forEach(function (p) { t += p[1]; }); var r = rng() * t; for (var i = 0; i < list.length; i++) { r -= list[i][1]; if (r <= 0) return list[i][0]; } return list[0][0]; }
  /** simple spatial hash for generation */
  function Hash(cell) { this.cell = cell; this.m = {}; }
  Hash.prototype.add = function (o) { var k = Math.floor(o.x / this.cell) + ',' + Math.floor(o.y / this.cell); (this.m[k] || (this.m[k] = [])).push(o); };
  Hash.prototype.near = function (x, y, r, fn) {
    var c = this.cell, x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c), y0 = Math.floor((y - r) / c), y1 = Math.floor((y + r) / c);
    for (var gx = x0; gx <= x1; gx++) for (var gy = y0; gy <= y1; gy++) { var a = this.m[gx + ',' + gy]; if (a) for (var i = 0; i < a.length; i++) if (fn(a[i]) === false) return false; }
    return true;
  };
  function makeBigLayout(T, seed) {
    var key = T.id + ':' + seed + ':big';
    if (layoutCache[key]) return layoutCache[key];
    var rng = mulberry(((seed * 2654435761) ^ hashStr(T.id + ':big')) >>> 0);
    var W = BIG_MAP.w, H = BIG_MAP.h, i, k;
    // roads: two across, two down -> four crossings
    function across(y0) { var a = [], y = y0; for (var x = -150; x <= W + 450; x += 450) { a.push({ x: x, y: y }); y = clamp(y + (rng() - 0.5) * 380, y0 - 380, y0 + 380); } return catmull(a, 14); }
    function down(x0) { var b = [], x = x0; for (var y = -150; y <= H + 400; y += 400) { b.push({ x: x, y: y }); x = clamp(x + (rng() - 0.5) * 420, x0 - 420, x0 + 420); } return catmull(b, 12); }
    var paths = [across(H * (0.24 + rng() * 0.08)), across(H * (0.68 + rng() * 0.08)), down(W * (0.28 + rng() * 0.06)), down(W * (0.66 + rng() * 0.08))];
    // road mask (cells within reach of a road)
    var RC = 50, RW = Math.ceil(W / RC), RH = Math.ceil(H / RC), road = new Uint8Array(RW * RH);
    paths.forEach(function (pts) {
      for (var q = 0; q < pts.length - 1; q++) {
        var a = pts[q], b = pts[q + 1], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 25);
        for (var t = 0; t <= n; t++) {
          var px = a.x + (b.x - a.x) * t / n, py = a.y + (b.y - a.y) * t / n;
          for (var gx = Math.floor((px - 110) / RC); gx <= Math.floor((px + 110) / RC); gx++) for (var gy = Math.floor((py - 110) / RC); gy <= Math.floor((py + 110) / RC); gy++) {
            if (gx < 0 || gy < 0 || gx >= RW || gy >= RH) continue;
            if (Math.hypot(gx * RC + RC / 2 - px, gy * RC + RC / 2 - py) < 110) road[gy * RW + gx] = 1;
          }
        }
      }
    });
    function onRoad(x, y, pad) {
      pad = pad || 0;
      for (var gx = Math.floor((x - pad) / RC); gx <= Math.floor((x + pad) / RC); gx++) for (var gy = Math.floor((y - pad) / RC); gy <= Math.floor((y + pad) / RC); gy++) {
        if (gx >= 0 && gy >= 0 && gx < RW && gy < RH && road[gy * RW + gx]) return true;
      }
      return false;
    }
    var clearings = [{ x: W / 2, y: H / 2, r: 340 }];
    for (i = 0; i < 7; i++) clearings.push({ x: W * (0.08 + rng() * 0.84), y: H * (0.08 + rng() * 0.84), r: 180 + rng() * 120 });
    var patches = [];
    for (i = 0; i < 220; i++) patches.push({ x: rng() * W, y: rng() * H, r: 140 + rng() * 360, c: T.ground.patches[Math.floor(rng() * T.ground.patches.length)], a: 0.35 + rng() * 0.45 });
    var hash = new Hash(200), props = [], landmarks = [];
    function freeAt(x, y, r, gap) {
      var ok = true;
      hash.near(x, y, r + 200, function (p) { if (Math.hypot(p.x - x, p.y - y) < r + p.r + gap) { ok = false; return false; } });
      return ok;
    }
    function put(kind, x, y, s, r) { var p = { kind: kind, x: Math.round(x), y: Math.round(y), r: r, s: s, v: Math.floor(rng() * 3), flip: rng() < 0.5 }; props.push(p); hash.add(p); return p; }
    // water bodies (lakes / oasis / ponds), away from the roads
    var Wt = WATER[T.id] || WATER.forest, bodies = [];
    var nBodies = T.id === 'forest' ? 3 : T.id === 'desert' ? 3 : 4;
    for (var tries = 0; tries < 400 && bodies.length < nBodies; tries++) {
      var R = 190 + rng() * 140, bx = R + 150 + rng() * (W - 2 * R - 300), by = R + 150 + rng() * (H - 2 * R - 300);
      if (onRoad(bx, by, R + 60)) continue;
      if (bodies.some(function (b) { return Math.hypot(b.x - bx, b.y - by) < b.R + R + 500; })) continue;
      if (clearings.some(function (c) { return Math.hypot(c.x - bx, c.y - by) < c.r + R; })) continue;
      var circ = [], n = 5 + Math.floor(rng() * 3);
      circ.push([bx, by, R * 0.62]);
      for (k = 0; k < n; k++) { var an = k / n * 6.2832 + rng() * 0.6, dd = R * (0.35 + rng() * 0.25); circ.push([bx + Math.cos(an) * dd * 1.25, by + Math.sin(an) * dd * 0.85, R * (0.34 + rng() * 0.18)]); }
      bodies.push({ x: bx, y: by, R: R, c: circ });
      circ.forEach(function (q) { put('water', q[0], q[1], 1, q[2]); });
    }
    // forest: a stream across the map, with bridges where the roads cross it and one ford
    var stream = null;
    if (T.id === 'forest') {
      var sx = W * (0.46 + rng() * 0.08), pts = [];
      for (var yy = -100; yy <= H + 100; yy += 300) { pts.push({ x: sx, y: yy }); sx = clamp(sx + (rng() - 0.5) * 300, W * 0.4, W * 0.6); }
      stream = catmull(pts, 10);
      var fordY = H * (0.45 + rng() * 0.1), lastBridge = -1e9;
      for (var q = 0; q < stream.length - 1; q++) {
        var a2 = stream[q], b2 = stream[q + 1], m = Math.ceil(Math.hypot(b2.x - a2.x, b2.y - a2.y) / 70);
        for (var t2 = 0; t2 < m; t2++) {
          var px2 = a2.x + (b2.x - a2.x) * t2 / m, py2 = a2.y + (b2.y - a2.y) * t2 / m;
          if (px2 < 0 || py2 < 0 || px2 > W || py2 > H) continue;
          if (onRoad(px2, py2, 20)) { if (py2 - lastBridge > 300) { landmarks.push({ kind: 'bridge', x: px2, y: py2 }); lastBridge = py2; } continue; }
          if (Math.abs(py2 - fordY) < 120) continue;   // a ford: a second way across
          put('water', px2, py2, 1, 62);
        }
      }
      landmarks.push({ kind: 'ford', x: stream[Math.round(fordY / H * (stream.length - 1))].x, y: fordY });
    }
    // landmarks: a ruin of plain blocks and a ring of rocks on a hill
    function spot(r) {
      for (var t = 0; t < 300; t++) {
        var x = r + 150 + rng() * (W - 2 * r - 300), y = r + 150 + rng() * (H - 2 * r - 300);
        if (onRoad(x, y, r)) continue;
        if (!freeAt(x, y, r, 40)) continue;
        if (landmarks.some(function (l) { return Math.hypot(l.x - x, l.y - y) < r + 600; })) continue;
        return { x: x, y: y };
      }
      return null;
    }
    for (k = 0; k < 2; k++) {
      var rs = spot(260);
      if (!rs) continue;
      landmarks.push({ kind: 'ruin', x: rs.x, y: rs.y, w: 380, h: 260 });
      clearings.push({ x: rs.x, y: rs.y, r: 230 });
      var bw = 380, bh = 260, gaps = [rng(), rng()];
      for (var e = 0; e < 4; e++) {
        var horiz = e < 2, len = horiz ? bw : bh, nb = Math.round(len / 48);
        for (var j2 = 0; j2 <= nb; j2++) {
          var f = j2 / nb;
          if (Math.abs(f - gaps[e % 2]) < 0.16) continue;   // broken walls: ways in
          if (rng() < 0.15) continue;
          var x2 = horiz ? rs.x - bw / 2 + f * bw : rs.x + (e === 2 ? -bw / 2 : bw / 2), y2 = horiz ? rs.y + (e === 0 ? -bh / 2 : bh / 2) : rs.y - bh / 2 + f * bh;
          put('block', x2, y2, 0.85 + rng() * 0.25, 22);
        }
      }
    }
    var hs = spot(300);
    if (hs) {
      landmarks.push({ kind: 'ring', x: hs.x, y: hs.y, r: 230 });
      clearings.push({ x: hs.x, y: hs.y, r: 200 });
      var nr = 14, open1 = Math.floor(rng() * nr), open2 = (open1 + 7) % nr;
      for (k = 0; k < nr; k++) {
        if (k === open1 || k === open2 || k === (open1 + 1) % nr) continue;
        var an2 = k / nr * 6.2832;
        put(rng() < 0.5 ? 'boulder' : 'rock', hs.x + Math.cos(an2) * 260, hs.y + Math.sin(an2) * 190, 0.9 + rng() * 0.3, 36);
      }
    }
    // density zones: dense woods / rock fields / dune belts
    var zones = [], ZK = ZONE_KINDS[T.id] || ZONE_KINDS.forest;
    for (k = 0; k < 9; k++) zones.push({ x: rng() * W, y: rng() * H, r: 320 + rng() * 380, kind: ZK[k % ZK.length], dense: 0.85 });
    var target = Math.round(T.propCount * 4.7);
    for (tries = 0; tries < 40000 && props.filter(function (p) { return p.kind !== 'water' && p.kind !== 'block'; }).length < target; tries++) {
      var px, py;
      if (props.length && rng() < 0.5) { var base = props[Math.floor(rng() * props.length)]; if (base.kind === 'water') continue; var an3 = rng() * 6.2832, d3 = 70 + rng() * 130; px = base.x + Math.cos(an3) * d3; py = base.y + Math.sin(an3) * d3 * 0.8; }
      else { px = 50 + rng() * (W - 100); py = 60 + rng() * (H - 90); }
      if (px < 50 || px > W - 50 || py < 60 || py > H - 30) continue;
      var z = null;
      for (k = 0; k < zones.length; k++) if (Math.hypot(px - zones[k].x, py - zones[k].y) < zones[k].r) { z = zones[k]; break; }
      if (rng() > (z ? z.dense : 0.22)) continue;
      var kind = z ? weighted(rng, z.kind.props) : weighted(rng, T.props), ty = PROP_TYPES[kind], s = 0.82 + rng() * 0.36, r = ty.r * s;
      if (onRoad(px, py, r * 0.5)) continue;
      var bad = false;
      for (k = 0; k < clearings.length && !bad; k++) if (Math.hypot(px - clearings[k].x, py - clearings[k].y) < clearings[k].r + r) bad = true;
      if (bad || !freeAt(px, py, r, 28)) continue;
      put(kind, px, py, s, r);
    }
    props = roadClear(props, paths);
    props.sort(function (p, q) { return p.y - q.y; });
    props.forEach(function (p, i) { p.id = i; });
    var specials = [];
    for (i = 0; i < T.ground.special.count * 4; i++) {
      var sx3 = 150 + rng() * (W - 300), sy3 = 150 + rng() * (H - 300), sr = 70 + rng() * 90, pts3 = [];
      if (onRoad(sx3, sy3, sr)) continue;
      for (k = 0; k < 11; k++) { var an4 = k / 11 * 6.2832, rr = sr * (0.7 + rng() * 0.45); pts3.push({ x: sx3 + Math.cos(an4) * rr * 1.35, y: sy3 + Math.sin(an4) * rr }); }
      specials.push({ x: sx3, y: sy3, r: sr, pts: pts3 });
    }
    var L = { seed: seed, W: W, H: H, big: true, paths: paths, clearings: clearings, patches: patches, specials: specials, props: props, bodies: bodies, stream: stream, landmarks: landmarks, zones: zones };
    layoutCache[key] = L;
    return L;
  }
  /* ---- spatial lookups shared by every map ---- */
  function propGrid(L) {
    if (L._pg) return L._pg;
    var g = new Hash(200), maxR = 0;
    L.props.forEach(function (p) { g.add(p); if (p.r > maxR) maxR = p.r; });
    g.maxR = maxR;
    L._pg = g;
    return g;
  }
  /** props whose centre lies within r (+ the largest prop radius) of (x, y) */
  var nearBuf = [];
  function propsNear(L, x, y, r) {
    var g = propGrid(L);
    nearBuf.length = 0;
    g.near(x, y, r + g.maxR, function (p) { nearBuf.push(p); });
    return nearBuf;
  }
  /* ---- navigation grid + A* (big maps only): orders go round water and thick woods ---- */
  var NAV_C = 60;
  function navGrid(L, wide) {
    if (wide) { if (L._navV) return L._navV; }
    else if (L._nav) return L._nav;
    var W = Math.ceil(L.W / NAV_C), H = Math.ceil(L.H / NAV_C), b = new Uint8Array(W * H);
    L.props.forEach(function (p) {
      var pad = (p.kind === 'water' ? 34 : 22) + (wide ? 50 : 0), rx = p.r + pad, ry = (p.kind === 'water' ? p.r : p.r * 0.8) + pad;
      for (var gx = Math.floor((p.x - rx) / NAV_C); gx <= Math.floor((p.x + rx) / NAV_C); gx++) for (var gy = Math.floor((p.y - ry) / NAV_C); gy <= Math.floor((p.y + ry) / NAV_C); gy++) {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
        var nx = (gx * NAV_C + NAV_C / 2 - p.x) / rx, ny = (gy * NAV_C + NAV_C / 2 - p.y) / ry;
        if (nx * nx + ny * ny < 1) b[gy * W + gx] = 1;
      }
    });
    var N = { W: W, H: H, b: b };
    if (wide) L._navV = N; else L._nav = N;
    return N;
  }
  function navFree(N, gx, gy) { return gx >= 0 && gy >= 0 && gx < N.W && gy < N.H && !N.b[gy * N.W + gx]; }
  function navNearestFree(N, gx, gy) {
    if (navFree(N, gx, gy)) return [gx, gy];
    for (var r = 1; r < 8; r++) for (var dx = -r; dx <= r; dx++) for (var dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (navFree(N, gx + dx, gy + dy)) return [gx + dx, gy + dy];
    }
    return null;
  }
  function navLOS(N, x0, y0, x1, y1) {
    var d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / (NAV_C * 0.5));
    for (var i = 1; i < n; i++) { var x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n; if (!navFree(N, Math.floor(x / NAV_C), Math.floor(y / NAV_C))) return false; }
    return true;
  }
  /** waypoints from (x0,y0) to (x1,y1) in world units, or null (no route / not needed) */
  function navPath(L, x0, y0, x1, y1, wide) {
    var N = navGrid(L, wide);
    var s = navNearestFree(N, Math.floor(x0 / NAV_C), Math.floor(y0 / NAV_C)), g = navNearestFree(N, Math.floor(x1 / NAV_C), Math.floor(y1 / NAV_C));
    if (!s || !g) return null;
    var W = N.W, start = s[1] * W + s[0], goal = g[1] * W + g[0];
    if (start === goal || navLOS(N, x0, y0, x1, y1)) return [{ x: x1, y: y1 }];
    var gS = new Float32Array(W * N.H).fill(1e9), from = new Int32Array(W * N.H).fill(-1), closed = new Uint8Array(W * N.H);
    var heap = [], hf = [];
    function push(n, f) { heap.push(n); hf.push(f); var i = heap.length - 1; while (i > 0) { var p = (i - 1) >> 1; if (hf[p] <= hf[i]) break; var t = heap[p]; heap[p] = heap[i]; heap[i] = t; t = hf[p]; hf[p] = hf[i]; hf[i] = t; i = p; } }
    function pop() { var top = heap[0], lastN = heap.pop(), lastF = hf.pop(); if (heap.length) { heap[0] = lastN; hf[0] = lastF; var i = 0; for (;;) { var l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && hf[l] < hf[m]) m = l; if (r < heap.length && hf[r] < hf[m]) m = r; if (m === i) break; var t = heap[m]; heap[m] = heap[i]; heap[i] = t; t = hf[m]; hf[m] = hf[i]; hf[i] = t; i = m; } } return top; }
    function hh(n) { var dx = Math.abs(n % W - g[0]), dy = Math.abs(Math.floor(n / W) - g[1]); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy); }
    gS[start] = 0; push(start, hh(start));
    var found = false, steps = 0;
    while (heap.length && steps < 12000) {
      var cur = pop(); steps++;
      if (closed[cur]) continue;
      if (cur === goal) { found = true; break; }
      closed[cur] = 1;
      var cx = cur % W, cy = Math.floor(cur / W);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        var nx = cx + dx, ny = cy + dy;
        if (!navFree(N, nx, ny)) continue;
        if (dx && dy && (!navFree(N, cx + dx, cy) || !navFree(N, cx, cy + dy))) continue;   // no corner cutting
        var nn = ny * W + nx, cost = gS[cur] + (dx && dy ? 1.414 : 1);
        if (cost < gS[nn]) { gS[nn] = cost; from[nn] = cur; push(nn, cost + hh(nn)); }
      }
    }
    if (!found) return null;
    var cells = [];
    for (var n2 = goal; n2 !== -1; n2 = from[n2]) cells.push(n2);
    cells.reverse();
    // string-pull: keep only the corners we cannot see past
    var pts = [], ax = x0, ay = y0;
    for (var i = 1; i < cells.length; i++) {
      var c1 = cells[i], wx = (c1 % W) * NAV_C + NAV_C / 2, wy = Math.floor(c1 / W) * NAV_C + NAV_C / 2;
      var nxt = cells[i + 1];
      if (nxt === undefined) break;
      var nwx = (nxt % W) * NAV_C + NAV_C / 2, nwy = Math.floor(nxt / W) * NAV_C + NAV_C / 2;
      if (!navLOS(N, ax, ay, nwx, nwy)) { pts.push({ x: wx, y: wy }); ax = wx; ay = wy; }
    }
    pts.push({ x: x1, y: y1 });
    return pts;
  }
  /* ---- painting a region of a big board (tiles + overview) ---- */
  function bigDecor(T, L) {
    if (L._decor) return L._decor;
    var rng = mulberry((L.seed * 131 + 17) >>> 0), out = [];
    T.ground.decor.forEach(function (d) {
      var n = Math.round(d.n * 4.7);
      for (var k = 0; k < n; k++) out.push({ kind: d.kind, x: rng() * L.W, y: rng() * L.H, a: rng(), b: rng(), c: d.colors[Math.floor(rng() * d.colors.length)] });
    });
    var g = new Hash(400); out.forEach(function (o) { g.add(o); });
    L._decor = g;
    return g;
  }
  /** paints board pixels [px0, px0+pw) x [py0, py0+ph) at scale s (board px per world unit) */
  function paintBig(ctx, T, L, s, detail, px0, py0, pw, ph) {
    var g = T.ground, W = L.W, H = L.H, Wt = WATER[T.id] || WATER.forest;
    var x0 = px0 / s - 420, x1 = (px0 + pw) / s + 420, y0 = py0 / (s * TILT) - 420, y1 = (py0 + ph) / (s * TILT) + 420;
    function vis(x, y, r) { return x + r > x0 && x - r < x1 && y + r > y0 && y - r < y1; }
    ctx.save();
    ctx.setTransform(s, 0, 0, s * TILT, -px0, -py0);
    ctx.fillStyle = g.base; ctx.fillRect(Math.max(0, x0), Math.max(0, y0), Math.min(W, x1) - Math.max(0, x0), Math.min(H, y1) - Math.max(0, y0));
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    L.patches.forEach(function (p) {
      if (!vis(p.x, p.y, p.r)) return;
      var gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      gr.addColorStop(0, rgba(p.c, p.a)); gr.addColorStop(1, rgba(p.c, 0));
      ctx.fillStyle = gr; ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    });
    var TS = 100, tx0 = Math.max(0, Math.floor(x0 / TS)), tx1 = Math.min(W / TS, Math.ceil(x1 / TS)), ty0 = Math.max(0, Math.floor(y0 / TS)), ty1 = Math.min(H / TS, Math.ceil(y1 / TS)), tx, ty;
    ctx.fillStyle = g.check;
    for (ty = ty0; ty < ty1; ty++) for (tx = tx0; tx < tx1; tx++) if ((tx + ty) & 1) ctx.fillRect(tx * TS, ty * TS, TS, TS);
    if (detail) {
      ctx.strokeStyle = g.grid; ctx.lineWidth = 2.5; ctx.beginPath();
      for (tx = tx0; tx <= tx1; tx++) { ctx.moveTo(tx * TS, ty0 * TS); ctx.lineTo(tx * TS, ty1 * TS); }
      for (ty = ty0; ty <= ty1; ty++) { ctx.moveTo(tx0 * TS, ty * TS); ctx.lineTo(tx1 * TS, ty * TS); }
      ctx.stroke();
    }
    var sp = g.special;
    L.specials.forEach(function (q) {
      if (!vis(q.x, q.y, q.r * 1.5)) return;
      var p = q.pts;
      ctx.beginPath(); ctx.moveTo((p[0].x + p[p.length - 1].x) / 2, (p[0].y + p[p.length - 1].y) / 2);
      for (var k = 0; k < p.length; k++) { var n = p[(k + 1) % p.length]; ctx.quadraticCurveTo(p[k].x, p[k].y, (p[k].x + n.x) / 2, (p[k].y + n.y) / 2); }
      ctx.closePath(); ctx.fillStyle = sp.color; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = sp.edge; ctx.stroke();
    });
    // roads
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    L.paths.forEach(function (pts) {
      polyPath(ctx, pts); ctx.strokeStyle = g.pathEdge; ctx.lineWidth = 110; ctx.stroke();
      polyPath(ctx, pts); ctx.strokeStyle = g.path; ctx.lineWidth = 90; ctx.stroke();
      if (detail) { ctx.strokeStyle = g.rut; ctx.lineWidth = 5; ctx.setLineDash([30, 14]); polyPath(ctx, offsetPoly(pts, 22)); ctx.stroke(); polyPath(ctx, offsetPoly(pts, -22)); ctx.stroke(); ctx.setLineDash([]); }
    });
    // water: shore, water, deeper middle, shine
    var water = L.props.filter(function (p) { return p.kind === 'water' && vis(p.x, p.y, p.r + 40); });
    if (water.length) {
      ctx.fillStyle = Wt.shore; water.forEach(function (p) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 26, 0, 6.2832); ctx.fill(); });
      ctx.fillStyle = Wt.edge; water.forEach(function (p) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r + 8, 0, 6.2832); ctx.fill(); });
      ctx.fillStyle = Wt.fill; water.forEach(function (p) { ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.2832); ctx.fill(); });
      ctx.fillStyle = Wt.deep; water.forEach(function (p) { if (p.r > 70) { ctx.beginPath(); ctx.arc(p.x + 6, p.y + 6, p.r * 0.55, 0, 6.2832); ctx.fill(); } });
      if (detail) { ctx.strokeStyle = Wt.shine; ctx.lineWidth = 6; water.forEach(function (p) { ctx.beginPath(); ctx.moveTo(p.x - p.r * 0.4, p.y - p.r * 0.2); ctx.lineTo(p.x + p.r * 0.1, p.y - p.r * 0.45); ctx.stroke(); }); }
    }
    // landmarks on the ground: bridges, ruin floors, the hill under the rock ring
    L.landmarks.forEach(function (l) {
      if (!vis(l.x, l.y, 320)) return;
      if (l.kind === 'bridge') {
        ctx.fillStyle = '#5e3a1e'; ctx.fillRect(l.x - 120, l.y - 66, 240, 14); ctx.fillRect(l.x - 120, l.y + 52, 240, 14);
        for (var k = 0; k < 9; k++) { ctx.fillStyle = k % 2 ? '#a0703f' : '#b58149'; ctx.fillRect(l.x - 112 + k * 25, l.y - 54, 23, 108); }
        ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.strokeRect(l.x - 112, l.y - 54, 225, 108);
      } else if (l.kind === 'ruin') {
        ctx.fillStyle = 'rgba(160,150,135,.55)'; ctx.fillRect(l.x - l.w / 2 + 10, l.y - l.h / 2 + 10, l.w - 20, l.h - 20);
        ctx.strokeStyle = 'rgba(90,80,70,.35)'; ctx.lineWidth = 3;
        for (var q = 0; q < 6; q++) { ctx.beginPath(); ctx.moveTo(l.x - l.w / 2 + 20, l.y - l.h / 2 + 20 + q * 40); ctx.lineTo(l.x + l.w / 2 - 20, l.y - l.h / 2 + 20 + q * 40); ctx.stroke(); }
      } else if (l.kind === 'ring') {
        var gr2 = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r * 1.4);
        gr2.addColorStop(0, 'rgba(255,255,255,.28)'); gr2.addColorStop(0.7, 'rgba(255,255,255,.12)'); gr2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gr2; ctx.beginPath(); ctx.ellipse(l.x, l.y, l.r * 1.4, l.r * 1.1, 0, 0, 6.2832); ctx.fill();
      } else if (l.kind === 'ford') {
        ctx.fillStyle = 'rgba(120,170,200,.45)'; ctx.beginPath(); ctx.ellipse(l.x, l.y, 110, 90, 0, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#8d939c'; for (var k2 = 0; k2 < 6; k2++) { ctx.beginPath(); ctx.ellipse(l.x - 70 + k2 * 28, l.y + ((k2 % 2) ? 14 : -14), 14, 10, 0, 0, 6.2832); ctx.fill(); }
      }
    });
    if (detail) {
      var D = bigDecor(T, L);
      D.near((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0) / 2 + 10, function (o) {
        if (!vis(o.x, o.y, 60)) return;
        ctx.fillStyle = ctx.strokeStyle = o.c;
        if (o.kind === 'sparkle') { ctx.beginPath(); ctx.ellipse(o.x, o.y, 2 + o.a * 3, 2 + o.b * 2, 0, 0, 6.2832); ctx.fill(); }
        else if (o.kind === 'pebble') { ctx.beginPath(); ctx.ellipse(o.x, o.y, 4 + o.a * 6, 3 + o.b * 4, 0, 0, 6.2832); ctx.fill(); }
        else if (o.kind === 'ripple') { ctx.lineWidth = 4; ctx.beginPath(); var rw = 40 + o.a * 60; ctx.moveTo(o.x - rw, o.y); ctx.quadraticCurveTo(o.x, o.y - 18, o.x + rw, o.y); ctx.stroke(); }
        else if (o.kind === 'tuft') { ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(o.x - 5, o.y - 9); ctx.lineTo(o.x, o.y); ctx.lineTo(o.x + 1, o.y - 12); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + 6, o.y - 8); ctx.stroke(); }
        else if (o.kind === 'flower') { ctx.beginPath(); ctx.arc(o.x, o.y, 4, 0, 6.2832); ctx.fill(); ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(o.x, o.y, 1.6, 0, 6.2832); ctx.fill(); }
      });
    }
    ctx.fillStyle = g.shadow;
    L.props.forEach(function (p) {
      if (p.kind === 'water' || !vis(p.x, p.y, 200)) return;
      var ty2 = PROP_TYPES[p.kind], tall = ty2.h * p.s;
      ctx.beginPath(); ctx.ellipse(p.x + tall * 0.18, p.y + 4, p.r * 1.25 + tall * 0.22, p.r * 0.9 + 6, 0, 0, 6.2832); ctx.fill();
    });
    ctx.restore();   // clip
    var rim = 60;
    [[0, 0, W, rim, 0, 0, 0, rim], [0, H - rim, W, rim, 0, H, 0, H - rim], [0, 0, rim, H, 0, 0, rim, 0], [W - rim, 0, rim, H, W, 0, W - rim, 0]].forEach(function (r) {
      if (!vis(r[0] + r[2] / 2, r[1] + r[3] / 2, Math.max(r[2], r[3]))) return;
      var gr = ctx.createLinearGradient(r[4], r[5], r[6], r[7]);
      gr.addColorStop(0, 'rgba(0,0,0,0.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr; ctx.fillRect(r[0], r[1], r[2], r[3]);
    });
    ctx.restore();
    // front face of the board
    var top = H * TILT;
    if ((top + CLIFF) * s > py0 && top * s < py0 + ph) {
      ctx.save(); ctx.setTransform(s, 0, 0, s, -px0, -py0);
      var cl = T.cliff, fg = ctx.createLinearGradient(0, top, 0, top + CLIFF);
      fg.addColorStop(0, cl[0]); fg.addColorStop(0.18, cl[1]); fg.addColorStop(0.22, cl[2]); fg.addColorStop(1, cl[3]);
      ctx.fillStyle = fg; ctx.fillRect(Math.max(0, x0), top, Math.min(W, x1) - Math.max(0, x0), CLIFF);
      ctx.fillStyle = INK; ctx.fillRect(Math.max(0, x0), top + CLIFF - 3, Math.min(W, x1) - Math.max(0, x0), 3);
      ctx.restore();
    }
  }

  /* ---------------- ground painting (cached) ---------------- */
  function offsetPoly(pts, d) {
    return pts.map(function (p, i) {
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      var dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      return { x: p.x - dy / l * d, y: p.y + dx / l * d };
    });
  }
  function polyPath(c, pts) { c.beginPath(); c.moveTo(pts[0].x, pts[0].y); for (var i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y); }

  /** Paints the board into ctx. s = px per world unit. detail=false for tiny previews. */
  function paintBoard(ctx, T, L, s, detail) {
    var g = T.ground, W = L.W || SMALL_MAP.w, H = L.H || SMALL_MAP.h, i;
    if (L.big) { paintBig(ctx, T, L, s, detail, 0, 0, Math.ceil(W * s), Math.ceil((H * TILT + CLIFF) * s)); return; }
    var rng = mulberry((L.seed * 31 + 7) >>> 0);
    ctx.save();
    ctx.setTransform(s, 0, 0, s * TILT, 0, 0);   // world coords, ground foreshortened
    ctx.fillStyle = g.base; ctx.fillRect(0, 0, W, H);
    L.patches.forEach(function (p) {
      var gr = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
      gr.addColorStop(0, rgba(p.c, p.a)); gr.addColorStop(1, rgba(p.c, 0));
      ctx.fillStyle = gr; ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    });
    // tiles: faint checker + grid lines (foreshortened with the ground)
    var TS = 100;
    ctx.fillStyle = g.check;
    for (var ty = 0; ty < H / TS; ty++) for (var tx = 0; tx < W / TS; tx++) if ((tx + ty) & 1) ctx.fillRect(tx * TS, ty * TS, TS, TS);
    ctx.strokeStyle = g.grid; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (var gx = TS; gx < W; gx += TS) { ctx.moveTo(gx, 0); ctx.lineTo(gx, H); }
    for (var gy = TS; gy < H; gy += TS) { ctx.moveTo(0, gy); ctx.lineTo(W, gy); }
    ctx.stroke();
    // special patches: ice / cracked clay / dirt
    var sp = g.special;
    L.specials.forEach(function (q) {
      ctx.beginPath();
      var p = q.pts;
      ctx.moveTo((p[0].x + p[p.length - 1].x) / 2, (p[0].y + p[p.length - 1].y) / 2);
      for (var k = 0; k < p.length; k++) { var n = p[(k + 1) % p.length]; ctx.quadraticCurveTo(p[k].x, p[k].y, (p[k].x + n.x) / 2, (p[k].y + n.y) / 2); }
      ctx.closePath();
      ctx.fillStyle = sp.color; ctx.fill();
      ctx.lineWidth = 6; ctx.strokeStyle = sp.edge; ctx.stroke();
      ctx.save(); ctx.clip();
      ctx.strokeStyle = sp.shine; ctx.lineWidth = sp.kind === 'ice' ? 7 : 3;
      for (var m = 0; m < 5; m++) {
        var ox = q.x + (rng() - 0.5) * q.r * 1.6, oy = q.y + (rng() - 0.5) * q.r;
        ctx.beginPath();
        if (sp.kind === 'ice') { ctx.moveTo(ox - 30, oy + 12); ctx.lineTo(ox + 30, oy - 12); }
        else { ctx.moveTo(ox, oy); for (var z = 0; z < 4; z++) { ox += (rng() - 0.5) * 60; oy += (rng() - 0.5) * 50; ctx.lineTo(ox, oy); } }
        ctx.stroke();
      }
      ctx.restore();
    });
    // paths: edge, surface, ruts
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    L.paths.forEach(function (pts) {
      polyPath(ctx, pts); ctx.strokeStyle = g.pathEdge; ctx.lineWidth = 100; ctx.stroke();
      polyPath(ctx, pts); ctx.strokeStyle = g.path; ctx.lineWidth = 82; ctx.stroke();
      if (detail) {
        ctx.strokeStyle = g.rut; ctx.lineWidth = 5; ctx.setLineDash([30, 14]);
        polyPath(ctx, offsetPoly(pts, 20)); ctx.stroke();
        polyPath(ctx, offsetPoly(pts, -20)); ctx.stroke();
        ctx.setLineDash([]);
      }
    });
    // small ground details
    if (detail) {
      g.decor.forEach(function (d) {
        for (var k = 0; k < d.n; k++) {
          var x = rng() * W, y = rng() * H;
          ctx.fillStyle = ctx.strokeStyle = d.colors[Math.floor(rng() * d.colors.length)];
          if (d.kind === 'sparkle') { ctx.beginPath(); ctx.ellipse(x, y, 2 + rng() * 3, 2 + rng() * 2, 0, 0, 6.2832); ctx.fill(); }
          else if (d.kind === 'pebble') { ctx.beginPath(); ctx.ellipse(x, y, 4 + rng() * 6, 3 + rng() * 4, 0, 0, 6.2832); ctx.fill(); }
          else if (d.kind === 'ripple') { ctx.lineWidth = 4; ctx.beginPath(); var rw = 40 + rng() * 60; ctx.moveTo(x - rw, y); ctx.quadraticCurveTo(x, y - 18, x + rw, y); ctx.stroke(); }
          else if (d.kind === 'tuft') { ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 5, y - 9); ctx.lineTo(x, y); ctx.lineTo(x + 1, y - 12); ctx.moveTo(x, y); ctx.lineTo(x + 6, y - 8); ctx.stroke(); }
          else if (d.kind === 'flower') { ctx.beginPath(); ctx.arc(x, y, 4, 0, 6.2832); ctx.fill(); ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 6.2832); ctx.fill(); }
        }
      });
    }
    // baked prop shadows (sun from the upper left -> shadows to the lower right)
    ctx.fillStyle = g.shadow;
    L.props.forEach(function (p) {
      var ty = PROP_TYPES[p.kind], tall = ty.h * p.s;
      ctx.beginPath(); ctx.ellipse(p.x + tall * 0.18, p.y + 4, p.r * 1.25 + tall * 0.22, p.r * 0.9 + 6, 0, 0, 6.2832); ctx.fill();
    });
    // darker rim along the board edge
    var rim = 60;
    [[0, 0, W, rim, 0, 0, 0, rim], [0, H - rim, W, rim, 0, H, 0, H - rim], [0, 0, rim, H, 0, 0, rim, 0], [W - rim, 0, rim, H, W, 0, W - rim, 0]].forEach(function (r) {
      var gr = ctx.createLinearGradient(r[4], r[5], r[6], r[7]);
      gr.addColorStop(0, 'rgba(0,0,0,0.16)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gr; ctx.fillRect(r[0], r[1], r[2], r[3]);
    });
    ctx.restore();
    // front face of the board (a slab: reads as depth)
    ctx.save();
    ctx.setTransform(s, 0, 0, s, 0, 0);
    var top = H * TILT, cl = T.cliff;
    var fg = ctx.createLinearGradient(0, top, 0, top + CLIFF);
    fg.addColorStop(0, cl[0]); fg.addColorStop(0.18, cl[1]); fg.addColorStop(0.22, cl[2]); fg.addColorStop(1, cl[3]);
    ctx.fillStyle = fg; ctx.fillRect(0, top, W, CLIFF);
    if (detail) {
      ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 2;
      for (i = 0; i < 2; i++) { var ly = top + CLIFF * (0.45 + i * 0.25); ctx.beginPath(); ctx.moveTo(0, ly); for (var lx = 0; lx <= W; lx += 60) ctx.lineTo(lx, ly + Math.sin(lx * 0.013 + i * 2) * 2.5); ctx.stroke(); }
    }
    ctx.fillStyle = INK; ctx.fillRect(0, top + CLIFF - 3, W, 3);
    ctx.fillStyle = 'rgba(29,27,44,.55)'; ctx.fillRect(0, top - 1, W, 2);
    ctx.restore();
  }

  /** v6: an original roadblock: stacked plain blocks and barrels with a striped plank (no real insignia) */
  var BLOCKADE_SPRITE = null;
  function blockadeSprite() {
    if (BLOCKADE_SPRITE) return BLOCKADE_SPRITE;
    var c = document.createElement('canvas'); c.width = 260; c.height = 96;
    var x = c.getContext('2d'); x.lineJoin = 'round';
    function block(px, py, w, hh, col) { x.fillStyle = col; x.fillRect(px, py, w, hh); x.fillStyle = 'rgba(255,255,255,.25)'; x.fillRect(px, py, w, 5); x.lineWidth = 3; x.strokeStyle = INK; x.strokeRect(px, py, w, hh); }
    function barrel(px, py) { x.fillStyle = '#6f7d55'; x.fillRect(px, py, 30, 40); x.fillStyle = '#596545'; x.fillRect(px, py + 12, 30, 4); x.fillRect(px, py + 26, 30, 4); x.lineWidth = 3; x.strokeStyle = INK; x.strokeRect(px, py, 30, 40); x.beginPath(); x.ellipse(px + 15, py, 15, 5, 0, 0, 6.2832); x.fillStyle = '#7f8e63'; x.fill(); x.stroke(); }
    block(6, 52, 70, 40, '#9198a3'); block(80, 52, 70, 40, '#a7aeb8'); block(154, 52, 70, 40, '#9198a3');
    block(40, 18, 64, 34, '#b7bdc6'); barrel(118, 12); barrel(152, 12); barrel(226, 52);
    x.save(); x.translate(18, 46); x.rotate(-0.06);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, 220, 12);
    x.fillStyle = '#ffc93c'; for (var i = 0; i < 220; i += 28) x.fillRect(i, 0, 14, 12);
    x.lineWidth = 2.5; x.strokeStyle = INK; x.strokeRect(0, 0, 220, 12); x.restore();
    BLOCKADE_SPRITE = c;
    return c;
  }
  /* ---------------- unit sprites (cached across screens) ---------------- */
  var unitSprites = {};   // key -> { p: Promise, c: canvas|img|null }
  var SPRITE_PX = 0;
  function spritePx() {
    // compose at ~2x the drawn size; canvas (rig + top padding) capped at 256 px tall
    // v3: zoom goes up to 1.9x, so compose big enough to stay crisp there (cap 450 px rig height)
    if (!SPRITE_PX) SPRITE_PX = Math.min(450, Math.max(180, Math.round(PERSON_H * 1.15 * ZOOMS[ZOOMS.length - 1] * Math.min(2, Math.max(1, window.devicePixelRatio || 1)))));
    return SPRITE_PX;
  }
  function figureSprite(fig, pmap) {
    var px = spritePx();
    var key = 'f:' + fig.id + ':' + px + ':' + window.Figure.signature(fig, pmap);
    var e = unitSprites[key];
    if (!e) {
      e = unitSprites[key] = { c: null, p: null };
      if (fig.team !== 'blue' && fig.team !== 'red' && isTeam(fig.team)) {   // MP: Figure only paints blue / red plates; green is added here
        e.p = window.Figure.toCanvas(fig, pmap, px, { plate: false }).then(function (c) { e.c = withPlate(c, fig.team); return e.c; }, function () { return null; });
      } else e.p = window.Figure.toCanvas(fig, pmap, px).then(function (c) { e.c = c; return c; }, function () { return null; });
    }
    return e;
  }
  /** a team base plate under a composed figure canvas (same geometry as Figure.toCanvas: 300-unit rig, 40 padding) */
  function withPlate(src, team) {
    var c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    var k = src.rigH / 300, x = c.getContext('2d');
    x.setTransform(k, 0, 0, k, 40 * k, 40 * k);
    x.fillStyle = TEAM_COLOR[team] || TEAM_COLOR.none; x.strokeStyle = INK; x.lineWidth = 3;
    x.beginPath(); x.moveTo(35.5, 284.5); x.lineTo(164.5, 284.5); x.quadraticCurveTo(170.5, 284.5, 170.5, 290.5); x.lineTo(170.5, 292.5); x.quadraticCurveTo(170.5, 298.5, 164.5, 298.5);
    x.lineTo(35.5, 298.5); x.quadraticCurveTo(29.5, 298.5, 29.5, 292.5); x.lineTo(29.5, 290.5); x.quadraticCurveTo(29.5, 284.5, 35.5, 284.5); x.closePath(); x.fill(); x.stroke();
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.drawImage(src, 0, 0);
    c.anchorX = src.anchorX; c.anchorY = src.anchorY; c.rigH = src.rigH;
    return c;
  }
  function vehicleSprite(part) {
    var url = window.Figure.urlOf(part);
    var key = 'v:' + part.id + ':' + url.length + ':' + url.slice(-40);
    var e = unitSprites[key];
    if (!e) {
      e = unitSprites[key] = { c: null, p: null };
      e.p = window.Figure.loadImage(url).then(function (im) { e.c = im; return im; });
    }
    return e;
  }

  /* ---------------- scene model ---------------- */
  function newSeed() { return (Math.floor(Math.random() * 4294967296) >>> 0) || 1; }
  function newScene(terrain) {
    var n = state.scenes.length + 1;
    var names = {};
    state.scenes.forEach(function (sc) { names[sc.name] = true; });
    while (names['battle ' + n]) n++;
    return { id: uuid(), name: 'battle ' + n, terrain: TERRAINS[terrain] ? terrain : 'winter', seed: newSeed(), size: window.BB_TEST_SMALL ? { w: SMALL_MAP.w, h: SMALL_MAP.h } : { w: BIG_MAP.w, h: BIG_MAP.h }, units: [], updatedAt: Date.now() };   // v6: new battles are big (older test suites ask for the old size)
  }
  /** Accepts anything (old lane scenes, junk) and returns a valid scene. Never throws. */
  function normScene(sc) {
    var o = (sc && typeof sc === 'object') ? sc : {};
    var out = {
      id: (typeof o.id === 'string' && o.id) ? o.id : uuid(),
      name: typeof o.name === 'string' ? o.name.slice(0, 20) : 'battle',
      terrain: (typeof o.terrain === 'string' && TERRAINS.hasOwnProperty(o.terrain)) ? o.terrain : 'winter',
      seed: 0, units: [], updatedAt: +o.updatedAt || Date.now()
    };
    var SZ = sceneSize(o);   // v6: only scenes saved with the big size are big; old ones keep 2400 x 1600
    if (SZ === BIG_MAP) out.size = { w: BIG_MAP.w, h: BIG_MAP.h };
    if (Array.isArray(o.destroyed)) out.destroyed = o.destroyed.filter(function (i) { return typeof i === 'number' && i >= 0 && i < 100000; });
    var sd = Number(o.seed);
    out.seed = (o.seed !== null && o.seed !== '' && isFinite(sd)) ? (sd >>> 0) : hashStr(out.id);
    var list = Array.isArray(o.units) ? o.units : [];
    var seen = {};
    list.forEach(function (d) {
      if (!d || typeof d !== 'object') return;
      if (d.kind !== 'figure' && d.kind !== 'vehicle' && d.kind !== 'blockade') return;   // v6: blockades save too
      if (typeof d.refId !== 'string' || !d.refId) return;
      var uid = (typeof d.uid === 'string' && d.uid && !seen[d.uid]) ? d.uid : uuid();
      seen[uid] = true;
      var x, y, oy = Number(d.y);
      if (d.y === undefined || d.y === null || !isFinite(oy)) {
        // phase-1 format: x 0..1000 along the scene, lane 0 (back) .. 2 (front)
        var lane = clamp(Math.round(Number(d.lane) || 0), 0, 2);
        var ox = isFinite(Number(d.x)) ? clamp(Number(d.x), 0, 1000) : 500;
        x = 420 + ox / 1000 * 1560;
        y = 600 + lane * 200;
      } else {
        x = Number(d.x); y = oy;
        if (!isFinite(x)) x = SZ.w / 2;
      }
      var nu = { uid: uid, kind: d.kind, refId: d.refId, x: clamp(x, 40, SZ.w - 40), y: clamp(y, 40, SZ.h - 30), facing: d.facing === -1 ? -1 : 1 };
      if (isTeam(d.team)) nu.team = d.team;            // v3: flipped team (MP: any team)
      if (typeof d.owner === 'string' && d.owner.length < 40) nu.owner = d.owner;   // MP: player id
      if (d.kind === 'figure' && typeof d.in === 'string' && d.in) nu.in = d.in;   // v3: riding in vehicle uid
      if (d.m && typeof d.m === 'object') nu.m = clone(d.m);                     // v4: mission role (never in free play)
      out.units.push(nu);
    });
    return out;
  }

  /* ================================================================
   * Engine
   * ================================================================ */
  function createGame(stage) {
    var G = {
      stage: stage, canvas: null, ctx: null,
      scene: null, terrain: null, layout: null,
      units: [], selected: [],
      paused: false, debug: false,
      keys: { up: false, down: false, left: false, right: false },
      W: 1, H: 1, dpr: 1, zoom: 1, baseZoom: 1, zoomIdx: (state.settings.zoom != null ? state.settings.zoom : ZOOM_DEFAULT),
      cam: { x: 0, y: 0 }, camGoal: null, follow: true, shake: 0,
      raf: 0, last: 0, time: 0,
      particles: [], decals: [], markers: [],
      shots: [], fx: [],            // v3: pooled projectiles + world effects
      mode: 'setup', lineup: null, winT: -1, over: false, firing: false,
      systems: [],
      box: null,            // selection box in screen px {x0,y0,x1,y1}
      mouse: { x: 0, y: 0, inside: false, edgeT: 0, buttons: 0 },
      stats: { frames: 0, ms: 0, avg: 0, worst: 0 },
      onSelect: null, onChange: null, onWin: null, onMode: null,
      // v4 missions: rules + extra drawing (all null / empty in free play)
      mission: null, zone: null, noAutoWin: false, extras: [], groundFx: []
    };
    G.canvas = h('canvas', 'field');
    stage.appendChild(G.canvas);
    G.ctx = G.canvas.getContext('2d');
    var ground = null, groundS = 0;
    // v6 big maps: the ground is painted lazily in 512 px tiles per zoom bucket (LRU), over a small overview
    var tiles = new Map(), overview = null, overviewS = 0, TILE = 512, MAX_TILES = 48, tileBudget = 0;
    G.tileStats = { built: 0, worstMs: 0 };

    /* ---- coordinates ---- */
    G.worldToScreen = function (x, y) { return { x: (x - G.cam.x) * G.zoom, y: (y - G.cam.y) * TILT * G.zoom }; };
    G.screenToWorld = function (sx, sy) { return { x: G.cam.x + sx / G.zoom, y: G.cam.y + sy / (G.zoom * TILT) }; };
    G.viewW = function () { return G.W / G.zoom; };
    G.viewH = function () { return G.H / (G.zoom * TILT); };
    G.clampCam = function () {
      var vw = G.viewW(), vh = G.viewH(), mx = 90, mt = 120, mb = (CLIFF + 26) / TILT;
      if (vw >= WORLD.w + 2 * mx) G.cam.x = (WORLD.w - vw) / 2; else G.cam.x = clamp(G.cam.x, -mx, WORLD.w + mx - vw);
      if (vh >= WORLD.h + mt + mb) G.cam.y = (WORLD.h - vh) / 2; else G.cam.y = clamp(G.cam.y, -mt, WORLD.h + mb - vh);
    };
    G.centerOn = function (x, y, glide) {
      var gx = x - G.viewW() / 2, gy = y - G.viewH() / 2;
      if (glide && !REDUCED) { G.camGoal = { x: gx, y: gy }; return; }
      G.camGoal = null; G.cam.x = gx; G.cam.y = gy; G.clampCam();
    };
    function selCentre() {
      var sx = 0, sy = 0, n = 0;
      G.selected.forEach(function (u) {
        var v = u.inVeh || u;
        if (v.ghost || v.dead) return;
        sx += v.data.x; sy += v.data.y; n++;
      });
      return n ? { x: sx / n, y: sy / n } : null;
    }
    G.selCentre = selCentre;
    G.centerOnSelection = function (glide) {
      var c = selCentre();
      if (!c) return false;
      G.follow = true;
      if (G.safe) {   // compact HUD: centre inside the part of the screen no control covers
        var S = G.safe;
        c = { x: c.x - (S.l - S.r) / 2 / G.zoom, y: c.y - (S.t - S.b) / 2 / (G.zoom * TILT) };
      }
      G.centerOn(c.x, c.y - 40, glide);
      return true;
    };

    /* ---- zoom levels (ZOOMS x the size that fits the stage) ---- */
    G.setZoom = function (idx, ax, ay) {
      idx = clamp(Math.round(idx), G.big ? -FAR_ZOOMS.length : 0, ZOOMS.length - 1);
      if (ax == null) {
        // keep the followed selection fixed if it is on screen, else the screen centre
        ax = G.W / 2; ay = G.H / 2;
        var c = G.follow && selCentre();
        if (c) { var sc = G.worldToScreen(c.x, c.y); if (sc.x > 0 && sc.x < G.W && sc.y > 0 && sc.y < G.H) { ax = sc.x; ay = sc.y; } }
      }
      var w = G.screenToWorld(ax, ay);
      G.zoomIdx = idx;
      G.zoom = G.baseZoom * zoomF(idx);
      G.cam.x = w.x - ax / G.zoom; G.cam.y = w.y - ay / (G.zoom * TILT);
      G.camGoal = null;
      G.clampCam();
      lastCam.x = G.cam.x; lastCam.y = G.cam.y;
      render();
      if (G.onZoom) G.onZoom();
      return true;
    };

    /* ---- load a scene ---- */
    G.load = function (scene, keepCam) {
      G.scene = scene;
      setWorld(sceneSize(scene));   // v6: the map size belongs to the scene
      G.destroyed = {}; G.propHp = {}; G.debris = [];
      (Array.isArray(scene.destroyed) ? scene.destroyed : []).forEach(function (i) { if (typeof i === 'number') G.destroyed[i] = true; });
      G.big = sceneSize(scene) === BIG_MAP;
      tiles.clear(); overview = null;
      if (!G.big && G.zoomIdx < 0) { G.zoomIdx = 0; }
      G.setTerrain(scene.terrain, true);
      G.units = []; G.selected = []; G.decals = []; G.markers = []; G.shots.length = 0; G.fx.length = 0;
      scene.units.forEach(function (d) { G.units.push(makeRuntime(d)); });
      linkRiders();
      G.units.forEach(function (u) { if (!u.inVeh) resolveProps(u); });
      fogReset();   // v9: a fresh map is all fog again (fog is never saved)
      if (keepCam) { changed(); return; }
      G.resize(true);
      var live = G.units.filter(function (u) { return !u.ghost && !u.inVeh; });
      if (live.length) {
        var sx = 0, sy = 0;
        live.forEach(function (u) { sx += u.data.x; sy += u.data.y; });
        G.centerOn(sx / live.length, sy / live.length);
      } else G.centerOn(WORLD.w / 2, WORLD.h / 2);
      changed();
    };
    G.setTerrain = function (id, quiet) {
      if (!TERRAINS[id]) id = 'winter';
      G.scene.terrain = id;
      G.terrain = TERRAINS[id];
      rebuildLayout(true);
      makeParticles();
      if (!quiet) {
        G.decals = [];
        G.units.forEach(function (u) { if (!u.inVeh) resolveProps(u); });
        changed();
      }
    };

    /* ---- runtime units ---- */
    function makeRuntime(d) {
      var u = {
        data: d, kind: d.kind, team: 'none', sprite: null, ghost: false,
        w: 80, h: PERSON_H, hitW: 70, hitH: PERSON_H,
        rx: 24, ry: 18, mass: 1, speed: 170,
        hp: PERSON_HP, maxHp: PERSON_HP,
        vx: 0, vy: 0, target: null, drive: null,
        hopT: -1, dropT: -1, walkT: 0, moving: false, stuckT: 0, trackAcc: 0, footSide: 1, ph: Math.random() * 6,
        // v3 combat + riding
        weapon: 'fists', cd: Math.random() * 0.4, attack: null, board: null, inVeh: null, riders: null, seats: 0,
        dead: false, downT: 0, hitT: 0, wob: 0, kick: 0, flashT: 0, aiT: Math.random() * 0.4, smokeT: 0, dustT: 0, exT: 0,
        vtype: null, gun: null, fly: false, yaw: d.facing === -1 ? Math.PI + YAW3 : -YAW3, aim: 0, recoil: 0, roll: 0, rotor: Math.random() * 6, alt: 0
      };
      if (d.kind === 'vehicle') {
        u.riders = [];
        u.seats = PHOTO_VEH.seats; u.hp = u.maxHp = PHOTO_VEH.hp; u.speed = WALK * SPEED_K.photo; u.gun = 'vmg'; u.mass = 5;
        u.w = VEHICLE_W; u.h = 150; u.rx = 120; u.ry = 46;
      }
      if (d.kind === 'blockade') {   // v6: a barricade of plain blocks and barrels: blocks moves and shots until destroyed
        var bs = blockadeSprite();
        u.blockade = true; u.sprite = bs; u.k = 1; u.w = bs.width; u.h = bs.height; u.hitW = 240; u.hitH = 70;
        u.rx = 125; u.ry = 38; u.mass = 1e6; u.riders = []; u.speed = 0; u.hp = u.maxHp = 300; u.vtype = 'blockade'; u.weapon = 'tool';
        u.team = isTeam(d.team) ? d.team : 'none';
        if (d.m) u.role = d.m.role || null;
        return u;
      }
      attachSprite(u);
      u.aim = u.yaw;
      if (d.kind === 'vehicle' && isTeam(d.team)) { u.homeTeam = d.team; if (!u.riders.length) u.team = d.team; }
      if (d.owner) u.owner = d.owner;   // MP: the player who controls it (vehicles: who brought it; the driver's player drives)
      if (d.m) {   // v4 mission roles
        var mm = d.m;
        if (mm.hp > 0) { u.hp = u.maxHp = mm.hp; }
        if (mm.hold) u.hold = true;
        if (mm.guard) u.guard = mm.guard;
        if (mm.dmgK) u.dmgK = mm.dmgK;
        if (mm.locked) { u.locked = true; u.team = 'none'; }
        u.role = mm.role || null;
      }
      return u;
    }
    function personWeapon(fig, pmap) {
      // the character's right-hand item is slot itemL (labels are from the character's point of view)
      var found = null;
      ['itemL', 'itemR'].forEach(function (k) {
        var sl = fig.slots && fig.slots[k], part = sl && sl.partId && pmap[sl.partId];
        if (!part || (found && found !== 'tool')) return;
        var w = (typeof part.weapon === 'string' && WEAPONS.hasOwnProperty(part.weapon)) ? part.weapon : 'rifle';
        if (!found || w !== 'tool') found = w;
      });
      return found || 'fists';
    }
    /** firing weapons held, right hand (itemL) first; tools do not count */
    function handWeapons(fig, pmap) {
      var out = [];
      ['itemL', 'itemR'].forEach(function (k) {
        var sl = fig.slots && fig.slots[k], part = sl && sl.partId && pmap[sl.partId];
        if (!part) return;
        var w = (typeof part.weapon === 'string' && WEAPONS.hasOwnProperty(part.weapon)) ? part.weapon : 'rifle';
        if (WEAPONS[w]) out.push(w);
      });
      return out;
    }
    function heaviestK(fig, pmap) {
      var k = WEAPON_SPEED_K.fists;
      ['itemL', 'itemR'].forEach(function (s2) {
        var sl = fig.slots && fig.slots[s2], part = sl && sl.partId && pmap[sl.partId];
        if (!part) return;
        var w = (typeof part.weapon === 'string' && WEAPON_SPEED_K.hasOwnProperty(part.weapon)) ? part.weapon : 'rifle';
        k = Math.min(k, WEAPON_SPEED_K[w]);
      });
      return k;
    }
    function attachSprite(u) {
      var e = null;
      if (u.kind === 'figure' && NETFIGS[u.data.refId]) { attachNetFig(u, NETFIGS[u.data.refId]); return; }
      if (u.kind === 'vehicle' && NETVEH[u.data.refId]) { e = { c: NETVEH[u.data.refId].sprite, p: null }; }
      else if (u.kind === 'figure') {
        var fig = figById(u.data.refId);
        if (!fig) { u.ghost = true; return; }
        u.team = isTeam(u.data.team) ? u.data.team : figTeam(fig);
        var pm = partsById();
        u.weapon = personWeapon(fig, pm);
        // v6 dual wielding: a firing weapon in each hand -> both are used. u.weapon = the longer reach, u.weapon2 = the other
        var hw = handWeapons(fig, pm); u.weapon2 = null; u.dual = false;
        if (hw.length === 2) {
          var r0 = WEAPONS[hw[0]] ? WEAPONS[hw[0]].range : 0, r1 = WEAPONS[hw[1]] ? WEAPONS[hw[1]].range : 0;
          u.weapon = r0 >= r1 ? hw[0] : hw[1]; u.weapon2 = r0 >= r1 ? hw[1] : hw[0];
          u.dual = !WEAPONS[u.weapon].melee && !WEAPONS[u.weapon2].melee;   // two guns: 60% each; gun + knife: gun 95%, knife stabs anyone adjacent
          u.hand2 = (hw[0] === u.weapon2) ? 'itemL' : 'itemR';
        }
        u.speed = WALK * Math.max(0.36, heaviestK(fig, pm) - (u.dual ? 0.04 : 0));   // v6: walkers are slower, by the heaviest thing they carry
        e = figureSprite(teamFig(fig, u.team), pm);
      } else if (!e) {
        var part = partsById()[u.data.refId];
        if (!part) { u.ghost = true; return; }
        var A = VA();
        if (part.vtype && A && A.TYPES[part.vtype]) {
          var T = A.TYPES[part.vtype];
          u.vtype = part.vtype; u.seats = T.seats; u.hp = u.maxHp = T.hp; u.speed = WALK * (SPEED_K[part.vtype] || 1); u.gun = T.gun === 'mg' ? 'vmg' : T.gun; u.fly = !!T.fly;
          u.w = T.len; u.hitW = T.len * 0.86; u.hitH = T.wid * 0.5 * TILT + T.top * A.ZK; u.h = u.hitH;
          u.rx = T.len * 0.42; u.ry = T.wid * 0.46; u.k = 1;
          u.sprite = PROC;
          return;
        }
        e = vehicleSprite(part);
      }
      var apply = function (c) {
        if (!c) { u.ghost = true; return; }
        u.sprite = c;
        if (u.kind === 'figure') {
          var k = PERSON_H / c.rigH;   // world units per sprite px
          u.k = k; u.w = c.width * k; u.h = c.height * k;
          u.hitW = 150 * PERSON_H / 300; u.hitH = PERSON_H * 1.02;
        } else {
          var iw = c.naturalWidth || c.width || 2, ih = c.naturalHeight || c.height || 1, ar = iw / ih;
          var w = VEHICLE_W, hh = w / ar;
          if (hh > 210) { hh = 210; w = hh * ar; }
          u.k = w / iw; u.w = w; u.h = hh; u.hitW = w * 0.92; u.hitH = hh * 0.95;
          u.rx = Math.max(50, w * 0.4); u.ry = Math.max(36, Math.min(64, hh * 0.32));
        }
      };
      if (e.c) apply(e.c); else e.p.then(function (c) { apply(c); if (G.scene && !u.inVeh) resolveProps(u); });
    }
    /** MP: a soldier received from another player: weapons from the (validated) kinds, sprite + our own team plate */
    function attachNetFig(u, nf) {
      u.team = isTeam(u.data.team) ? u.data.team : 'blue';
      var hw = nf.w.filter(function (k) { return WEAPONS[k]; });
      u.weapon = nf.w.length ? (nf.w.filter(function (k) { return k !== 'tool'; })[0] || 'tool') : 'fists'; u.weapon2 = null; u.dual = false;
      if (!hw.length && nf.w.indexOf('tool') < 0) u.weapon = 'fists';
      if (hw.length === 2) {
        var r0 = WEAPONS[hw[0]].range, r1 = WEAPONS[hw[1]].range;
        u.weapon = r0 >= r1 ? hw[0] : hw[1]; u.weapon2 = r0 >= r1 ? hw[1] : hw[0];
        u.dual = !WEAPONS[u.weapon].melee && !WEAPONS[u.weapon2].melee;
        u.hand2 = 'itemR';
      } else if (hw.length === 1) u.weapon = hw[0];
      var k = WEAPON_SPEED_K.fists;
      nf.w.forEach(function (w) { if (WEAPON_SPEED_K.hasOwnProperty(w)) k = Math.min(k, WEAPON_SPEED_K[w]); });
      u.speed = WALK * Math.max(0.36, k - (u.dual ? 0.04 : 0));
      var key = '_plate_' + u.team;
      if (!nf[key]) { var src = nf.sprite; src.rigH = src.rigH || src.height * 300 / 340; src.anchorX = src.anchorX || src.width / 2; src.anchorY = src.anchorY || src.height; nf[key] = withPlate(src, u.team); }
      var c = nf[key];
      u.sprite = c;
      var kk = PERSON_H / c.rigH;
      u.k = kk; u.w = c.width * kk; u.h = c.height * kk;
      u.hitW = 150 * PERSON_H / 300; u.hitH = PERSON_H * 1.02;
    }
    /** the figure as drawn for this unit: base plate in the unit's (possibly flipped) team colour */
    function teamFig(fig, team) { return figTeam(fig) === team ? fig : Object.assign({}, fig, { team: team }); }
    function recolour(p) {
      if (NETFIGS[p.data.refId]) { attachNetFig(p, NETFIGS[p.data.refId]); return; }
      var fig = figById(p.data.refId);
      if (!fig) return;
      var e = figureSprite(teamFig(fig, p.team), partsById());
      if (e.c) p.sprite = e.c; else e.p.then(function (c) { if (c && G.units.indexOf(p) >= 0) p.sprite = c; });
    }
    G.refreshSprites = function () { G.units.forEach(function (u) { if (u.kind === 'figure' || !u.vtype) { u.ghost = false; u.sprite = null; attachSprite(u); } }); };

    function unitName(u) {
      if (NETFIGS[u.data.refId]) return NETFIGS[u.data.refId].name || '';
      if (NETVEH[u.data.refId]) return NETVEH[u.data.refId].name || 'vehicle';
      if (u.kind === 'figure') { var f = figById(u.data.refId); return f ? (f.name || '') : ''; }
      if (u.blockade) return 'blockade';
      var p = partsById()[u.data.refId]; return p ? (p.name || 'vehicle') : 'vehicle';
    }
    G.unitName = unitName;
    function changed() { if (G.onChange) G.onChange(); }

    /* ---- state helpers ---- */
    function gone(u) { return u.ghost || u.dead || u.downT > 0 || !!u.inVeh; }      // not on the field right now
    function alive(u) { return !u.ghost && !u.dead && !(u.downT > 0); }
    function targetable(u) { return alive(u) && !u.inVeh && !u.chute && u.sprite && (u.team !== 'none' || u.blockade); }
    /* MP part 1: teams + alliances + owners. Single player: G.myTeam = 'blue', the only human team; every other team
     * with units is run by the computer in a fight. Online: G.myTeam / G.myOwner = this player; G.humanTeams = teams with
     * a person; G.allies = { team: group } (teams in the same group never fight each other). */
    G.myTeam = 'blue'; G.myOwner = null; G.humanTeams = { blue: true }; G.allies = {}; G.online = null;
    function allied(a, b) { return a === b || (!!G.allies[a] && G.allies[a] === G.allies[b]); }
    function enemies(a, b) {
      if (b.blockade && b.team === 'none') return a.team !== 'none';   // anyone may knock down a neutral roadblock
      return a.team !== 'none' && b.team !== 'none' && !allied(a.team, b.team);
    }
    /** run by the computer in a fight: a team without a person (or a dropped player's units after the grace time) */
    function aiRun(u) { return G.mode === 'fight' && u.team !== 'none' && (!!u.aiOn || !G.humanTeams[u.team]); }
    /** this player's own unit (single player: his team; online: his team and his player id) */
    function mine(u) { return u.team === G.myTeam && (!G.myOwner || !u.owner || u.owner === G.myOwner); }
    function enemyOfMe(u) { return u.team !== 'none' && !allied(u.team, G.myTeam); }
    function controllable(u) { return alive(u) && !u.blockade && !u.inVeh && !u.locked && !u.chute && !(G.mode === 'fight' && aiRun(u)) && !(G.mission && u.team !== 'blue') && (!G.online || G._remote || mine(u)); }
    G.allied = allied; G.enemies = enemies; G.mine = mine; G.aiRun = aiRun; G.enemyOfMe = enemyOfMe;
    /* MP: the host reports what happens (shots, hits, booms, deaths, props, in / out, parachutes) through G.emit;
     * G.netRole = 'host' | 'guest' | null. A guest runs no simulation: it draws what the host reports. */
    G.emit = null; G.netRole = null; G._remote = false;
    function ev(o) { if (G.emit) { try { G.emit(o); } catch (e) { /* never break the game */ } } }
    G.gone = gone; G.alive = alive;
    function vehTeam(v) { v.team = v.riders.length ? v.riders[0].team : (v.homeTeam || 'none'); v.owner = v.riders.length && v.riders[0].owner ? v.riders[0].owner : (v.data.owner || null); }

    G.add = function (kind, refId, x, y, o) {
      var d = { uid: uuid(), kind: kind, refId: refId, x: clamp(x, 40, WORLD.w - 40), y: clamp(y, 40, WORLD.h - 30), facing: 1 };
      if (o && isTeam(o.team)) d.team = o.team;   // v4: mission units / owned vehicles
      if (o && o.owner) d.owner = o.owner;      // MP: player id
      if (o && o.facing === -1) d.facing = -1;
      if (o && o.m) d.m = o.m;
      G.scene.units.push(d);
      var u = makeRuntime(d);
      G.units.push(u);
      resolveProps(u);
      if (!REDUCED && !(o && o.noDrop)) u.dropT = 0;
      if (!(o && o.quiet)) G.select([u]);
      changed();
      return u;
    };
    function dropUnit(u) {
      var i = G.units.indexOf(u); if (i >= 0) G.units.splice(i, 1);
      var j = G.scene.units.indexOf(u.data); if (j >= 0) G.scene.units.splice(j, 1);
    }
    G.remove = function (list) {
      list = (Array.isArray(list) ? list : [list]).filter(Boolean);
      list.forEach(function (u) {
        if (u.riders) u.riders.slice().forEach(function (r) { dropUnit(r); });   // riders go with their vehicle
        if (u.inVeh) { var v = u.inVeh; v.riders.splice(v.riders.indexOf(u), 1); vehTeam(v); }
        dropUnit(u);
      });
      G.select(G.selected.filter(function (u) { return G.units.indexOf(u) >= 0; }), true);
      changed();
    };
    G.select = function (list, quiet) {
      if (G._remote) return;   // MP: a remote player's order never changes this player's selection
      G.selected = (list || []).filter(function (u) { return u && !gone(u); });
      if (!quiet) {
        if (G.selected.length === 1) say(unitName(G.selected[0]) || 'yes');
        else if (G.selected.length > 1) say(String(G.selected.length));
      }
      if (G.onSelect) G.onSelect(G.selected);
    };
    /** v5 groups: in fight / missions only your own (blue) units join a group; in free-play setup any unit can */
    function groupable(u) { return !gone(u) && !u.locked && !u.blockade && ((G.mode !== 'fight' && !G.mission && !G.online) || mine(u)); }
    G.groupable = groupable;
    function sayCount() { if (G.selected.length === 1) say(unitName(G.selected[0]) || 'yes'); else if (G.selected.length > 1) say(String(G.selected.length)); }
    G.toggle = function (u) {
      var i = G.selected.indexOf(u);
      if (i >= 0) { var l = G.selected.slice(); l.splice(i, 1); G.select(l, true); }
      else {
        if (!groupable(u)) { G.select([u], true); say(unitName(u) || 'yes'); return; }   // an enemy is only looked at, alone
        G.select(G.selected.filter(groupable).concat([u]), true);
      }
      sayCount();
    };
    G.selectAll = function () { G.select(G.units.filter(groupable)); };
    /** double-click: every unit of yours of the same kind that is on screen */
    G.selectKind = function (u) {
      var vw = G.viewW(), vh = G.viewH();
      var list = G.units.filter(function (o) {
        if (!groupable(o) || o.kind !== u.kind) return false;
        if (u.kind === 'vehicle' && (o.vtype || o.data.refId) !== (u.vtype || u.data.refId)) return false;
        if (G.mode !== 'fight' && !G.mission && o.team !== u.team) return false;
        return o.data.x >= G.cam.x && o.data.x <= G.cam.x + vw && o.data.y >= G.cam.y && o.data.y <= G.cam.y + vh;
      });
      if (list.indexOf(u) < 0 && groupable(u)) list.push(u);
      G.select(list);
    };
    G.cycle = function (dir) {
      var list = G.units.filter(function (u) { return !gone(u); });
      if (!list.length) return;
      var i = G.selected.length ? list.indexOf(G.selected[G.selected.length - 1]) : -1;
      i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
      G.select([list[i]]);
      G.centerOnSelection(true);
    };
    G.hop = function (list) { (list || G.selected).forEach(function (u) { if (u.kind === 'figure' && !u.inVeh && !u.chute && !u.flagC && u.hopT < 0 && u.dropT < 0 && !gone(u)) u.hopT = 0; }); };   // v6: people only; GM: not with a flag
    G.flip = function (list) { (list || G.selected).forEach(function (u) { if (gone(u)) return; u.data.facing = -u.data.facing; u.flipHold = 0.6; }); };
    G.clearUnits = function () { G.remove(G.units.slice()); };

    /** v10: the next waypoint of a unit that reached its spot (or gave up on it), or null. */
    function nextWp(u) {
      var was = u.target, nxt = (was && was.wp && u.queue && u.queue.length) ? u.queue.shift() : null;
      if (!nxt && u.queue) u.queue.length = 0;
      return nxt;
    }
    G.nextWp = nextWp;
    /** v10 spread: spots for a group round (x, y). Soldiers stand SPREAD_FIG apart (beyond one shell's or rocket's
     *  blast radius, so one hit cannot take the whole group); vehicles a little more than their own length. Spots are the
     *  points of a honeycomb, nearest the middle first. Where the ground is tight (trees, rocks, water, the map edge)
     *  a spot moves in closer, and if there is no room at all the group packs together as it used to. */
    var SPREAD_FIG = 190, HEX = (function () {
      var out = [[0, 0]];
      for (var ring = 1; ring <= 5; ring++) {
        var q = ring, r = 0, dirs = [[-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0], [0, 1]];
        for (var d = 0; d < 6; d++) for (var st = 0; st < ring; st++) { out.push([q + r * 0.5, r * 0.866]); q += dirs[d][0]; r += dirs[d][1]; }
      }
      return out;
    })();
    function spreadSlots(x, y, order) {
      var slots = [], nearOrder = propsNear(G.layout, x, y, 1100).slice(), used = {};
      function free(u, cx, cy, gap) {
        if (cx < 40 || cx > WORLD.w - 40 || cy < 40 || cy > WORLD.h - 30) return false;
        var i;
        for (i = 0; i < slots.length; i++) {
          var s0 = slots[i];
          var nx = (cx - s0.x) / (u.rx + s0.u.rx + gap), ny = (cy - s0.y) / (u.ry + s0.u.ry + gap);
          if (nx * nx + ny * ny < 1) return false;
        }
        if (!u.fly) for (i = 0; i < nearOrder.length; i++) {
          var p = nearOrder[i];
          var px = (cx - p.x) / (u.rx + p.r + 4), py = (cy - p.y) / (u.ry + p.r * 0.8 + 4);
          if (px * px + py * py < 1) return false;
        }
        return true;
      }
      /** can he walk straight from the middle of the order to that spot? A spot behind trees, rocks or water is "tight
       *  ground": it is not used, so nobody is sent into a pocket in the woods he cannot get out of. */
      function openWay(u, cx, cy) {
        if (u.fly) return true;
        var d = Math.hypot(cx - x, cy - y), n = Math.ceil(d / 22), i, k2;
        for (i = 1; i < n; i++) {
          var sx = x + (cx - x) * i / n, sy = y + (cy - y) * i / n;
          for (k2 = 0; k2 < nearOrder.length; k2++) {
            var p = nearOrder[k2], px = (sx - p.x) / (u.rx * 0.6 + p.r), py = (sy - p.y) / (u.ry * 0.6 + p.r * 0.8);
            if (px * px + py * py < 1) return false;
          }
        }
        return true;
      }
      order.forEach(function (u) {
        var S = Math.max(SPREAD_FIG, u.rx * 2 + 70), spot = null, k, j;
        // 1. a honeycomb point, or a place close beside it when a tree or rock sits on the point
        for (k = 0; k < HEX.length && !spot; k++) {
          if (used[k]) continue;
          var hx = x + HEX[k][0] * S, hy = y + HEX[k][1] * S;
          for (j = 0; j < 40 && !spot; j++) {
            var rr = 11 * Math.sqrt(j), aa = j * 2.39996, cx = hx + Math.cos(aa) * rr, cy = hy + Math.sin(aa) * rr * 0.85;
            if (rr > S * 0.42) break;
            if (free(u, cx, cy, S * 0.5) && openWay(u, cx, cy)) { spot = { x: cx, y: cy, u: u }; used[k] = 1; }
          }
        }
        // 2. no room to spread out: pack in round the middle
        for (k = 0; k < 900 && !spot; k++) {
          var r2 = 13 * Math.sqrt(k), a2 = k * 2.39996, tx = x + Math.cos(a2) * r2 * 1.15, ty = y + Math.sin(a2) * r2 * 0.9;
          if (free(u, tx, ty, 10)) spot = { x: tx, y: ty, u: u };
        }
        if (!spot) spot = { x: x, y: y, u: u };
        slots.push(spot);
      });
      return slots;
    }
    /** Move order: the units go to spread-out spots round (x, y). queue = true: "and THEN go there" (a waypoint added
     *  after the place they are already going to; up to 8). Units fire at enemies they can see on the way. */
    G.order = function (x, y, list, queue) {
      var all = list || G.selected;
      x = clamp(x, 40, WORLD.w - 40); y = clamp(y, 40, WORLD.h - 30);
      // v6 party: people still boarding a vehicle that is in this same order keep boarding (they remember the order)
      var keep = queue ? [] : partySplit(all, { kind: 'move', x: x, y: y });
      list = all.filter(function (u) { return keep.indexOf(u) < 0 && controllable(u) && (u.kind !== 'vehicle' || u.riders.length || hasBoarders(u)); });
      if (queue) list = list.filter(function (u) { return !u.board && !(u.kind === 'vehicle' && !u.riders.length); });
      if (!list.length) { if (keep.length) { G.markers.push({ x: x, y: y, t: 0 }); return; } return; }
      G.follow = true;
      var order = list.slice().sort(function (a, b) {
        if (b.rx !== a.rx) return b.rx - a.rx;
        return Math.hypot(a.data.x - x, a.data.y - y) - Math.hypot(b.data.x - x, b.data.y - y);
      });
      // soldiers of one order walk at the pace of the slowest of them, so they arrive together and stay spread out
      var pace = 1e9; order.forEach(function (u) { if (u.kind === 'figure' && u.speed < pace) pace = u.speed; });
      spreadSlots(x, y, order).forEach(function (spot) {
        var u = spot.u, t = { x: spot.x, y: spot.y, wp: true, pace: u.kind === 'figure' && order.length > 1 ? pace : 0 };
        if (queue && u.target && u.target.wp) { if (!u.queue) u.queue = []; if (u.queue.length < 8) u.queue.push(t); return; }
        if (u.kind === 'vehicle' && !u.riders.length) { u.pending = { kind: 'move', x: spot.x, y: spot.y }; return; }   // starts with the first driver
        u.target = t; u.queue = [];
        u.drive = null; u.stuckT = 0; u.attack = null; u.board = null; u.partyOrder = null; u.pending = null; u.fireAt = null;
      });
      if (!G._remote) G.markers.push({ x: x, y: y, t: 0 });
      if (G.markers.length > 6) G.markers.shift();
    };
    /** Attack order: walk into range of the target and keep firing at it. */
    G.attackOrder = function (list, target) {
      var all = list || G.selected;
      var keep = partySplit(all, { kind: 'attack', target: target });
      var waiting = all.filter(function (u) { return u.kind === 'vehicle' && !u.riders.length && hasBoarders(u) && controllable(u) && boardersOf(u).some(function (p) { return enemies(p, target); }); });
      list = all.filter(function (u) { return keep.indexOf(u) < 0 && controllable(u) && enemies(u, target); });
      if (!list.length && !keep.length && !waiting.length) return false;
      G.follow = true;
      waiting.forEach(function (v) { v.pending = { kind: 'attack', target: target }; });
      list.forEach(function (u) { u.attack = target; u.board = null; u.target = null; u.drive = null; u.stuckT = 0; u.partyOrder = null; u.pending = null; u.fireAt = null; });
      if (!G._remote) { G.markers.push({ x: target.data.x, y: target.data.y, t: 0, att: true }); say('attack'); }
      if (G.markers.length > 6) G.markers.shift();
      return true;
    };
    function canBoard(p, v) {
      return v && v.kind === 'vehicle' && alive(v) && !v.ghost && v.sprite && v.riders.length < v.seats &&
        (!v.riders.length || v.team === p.team) && p.kind === 'figure' && alive(p) && !p.inVeh && !p.flagC;   // GM: a flag carrier walks
    }
    G.canBoard = canBoard;
    /* ---- v6 parties: people with an enter order keep heading for their vehicle (even while it drives)
     * until aboard / it is gone / it is full. Orders given to the whole party go to the vehicle and to the
     * people on foot; the boarders remember them (partyOrder) in case the seats run out. */
    function boardersOf(v) { return G.units.filter(function (p) { return p.board === v && alive(p) && !p.inVeh; }); }
    function hasBoarders(v) { for (var i = 0; i < G.units.length; i++) { var p = G.units[i]; if (p.board === v && alive(p) && !p.inVeh) return true; } return false; }
    G.boardersOf = boardersOf;
    /** people in `all` still boarding a vehicle that is also in `all`: they keep boarding, remember `order` */
    function partySplit(all, order) {
      var keep = all.filter(function (u) { return u.board && all.indexOf(u.board) >= 0 && canBoard(u, u.board); });
      keep.forEach(function (u) { u.partyOrder = order; });
      return keep;
    }
    /** a boarder that could not get in follows the party's order on foot */
    function partyFallback(u) {
      var po = u.partyOrder; u.partyOrder = null;
      if (!po) return;
      if (po.kind === 'move') u.target = { x: clamp(po.x + (Math.random() - 0.5) * 120, 40, WORLD.w - 40), y: clamp(po.y + (Math.random() - 0.5) * 90, 40, WORLD.h - 30) };
      else if (po.kind === 'attack' && targetable(po.target) && enemies(u, po.target)) { u.attack = po.target; u.target = null; }
    }
    /** People walk to the vehicle and get in. The selection becomes the party (people + vehicle). */
    G.enter = function (people, v, noSelect) {
      var ok = (people || G.selected).filter(function (p) { return controllable(p) && canBoard(p, v); });
      if (!ok.length) return false;
      G.follow = true;
      ok.forEach(function (p) { p.board = v; p.attack = null; p.partyOrder = null; p.target = { x: v.data.x, y: v.data.y }; p.drive = null; p.stuckT = 0; });
      if (!G._remote) G.markers.push({ x: v.data.x, y: v.data.y, t: 0, inn: true });
      if (!noSelect) G.select(ok.concat([v]), true);
      return true;
    };
    /** E key: selected people get into the nearest vehicle within reach. */
    G.enterNearest = function () {
      var people = G.selected.filter(function (p) { return p.kind === 'figure' && controllable(p); });
      var any = false;
      people.forEach(function (p) {
        var best = null, bd = 1e9;
        G.units.forEach(function (v) {
          if (!canBoard(p, v)) return;
          var d = Math.hypot(v.data.x - p.data.x, (v.data.y - p.data.y) * 1.3) - v.rx;
          if (d < 170 && d < bd) { bd = d; best = v; }
        });
        if (best && G.enter([p], best, true)) any = true;
      });
      if (any) {   // v6: the party = the people + the vehicles they are getting into
        var party = people.filter(function (p) { return p.board; });
        party.forEach(function (p) { if (party.indexOf(p.board) < 0) party.push(p.board); });
        G.select(party, true);
      }
      return any;
    };
    G.seat = function (p, v) { seat(p, v, true); };
    function seat(p, v, quiet) {
      p.inVeh = v; p.data.in = v.data.uid;
      v.riders.push(p); vehTeam(v);
      p.board = null; p.target = null; p.drive = null; p.attack = null; p.partyOrder = null; p.vx = p.vy = 0;
      p.data.x = v.data.x; p.data.y = v.data.y;
      if (v.pending && v.riders.length === 1) {   // v6: the first driver starts the order the party was given
        var pd = v.pending; v.pending = null;
        if (pd.kind === 'move') { v.target = { x: pd.x, y: pd.y }; v.stuckT = 0; }
        else if (pd.kind === 'attack' && targetable(pd.target) && enemies(v, pd.target)) v.attack = pd.target;
      }
      if (quiet) return;
      var i = G.selected.indexOf(p);
      if (i >= 0) {
        var l = G.selected.slice(); l.splice(i, 1);
        if (l.indexOf(v) < 0) l.push(v);
        G.select(l, true);
      }
      puff(v.data.x, v.data.y, 50, '#ffffff', 5);
      sfx('clunk');
      if (!G.online || mine(p)) say('in');
      ev({ k: 'in', p: p, v: v });
      changed();
    }
    function linkRiders() {
      var byUid = {};
      G.units.forEach(function (u) { byUid[u.data.uid] = u; });
      G.units.forEach(function (u) {
        if (u.kind !== 'figure' || !u.data.in) return;
        var v = byUid[u.data.in];
        if (v && v.kind === 'vehicle' && !v.ghost && !u.ghost && v.riders.length < v.seats && (!v.riders.length || v.team === u.team)) seat(u, v, true);
        else delete u.data.in;
      });
    }
    /** Everyone gets out next to the vehicle. Returns the people who got out. */
    G.exit = function (list, thrown) {
      var out = [];
      if (!thrown) (list || G.selected).forEach(function (v) { G.units.forEach(function (p) { if (p.board === v) { p.board = null; p.partyOrder = null; p.target = null; } }); v.pending = null; });
      (list || G.selected).forEach(function (v) {
        if (!v.riders || !v.riders.length) return;
        var n = v.riders.length;
        v.riders.slice().forEach(function (p, i) {
          var a = (i / n) * Math.PI * 2 + 0.6 + (thrown ? Math.random() : 0), r = v.rx + 34 + (thrown ? 30 : 0);
          p.inVeh = null; delete p.data.in;
          p.data.x = clamp(v.data.x + Math.cos(a) * r, 40, WORLD.w - 40);
          p.data.y = clamp(v.data.y + Math.sin(a) * (v.ry + 30 + (thrown ? 20 : 0)), 40, WORLD.h - 30);
          p.vx = p.vy = 0; p.target = null; p.board = null; p.attack = null;
          if (thrown) { p.hp = THROWN_HP; p.hitT = 0.3; p.wob = 1; }
          resolveProps(p);
          if (v.alt > 20 || thrown) { if (!REDUCED) p.dropT = 0; } else p.hopT = 0;
          out.push(p);
        });
        v.riders.length = 0; vehTeam(v);
        v.target = null; v.drive = null; v.attack = null;
        if (!thrown) { sfx('clunk'); puff(v.data.x, v.data.y, 40, '#ffffff', 4); ev({ k: 'out', v: v }); }
      });
      if (out.length && !thrown && !G._remote) { G.select(out, true); say('out'); }
      changed();
      return out;
    };
    /** T key / team button (setup only): flip the team of the selection. */
    G.flipTeam = function (list) {
      if (G.mode === 'fight' || G.mission || G.online) return false;
      var did = false;
      (list || G.selected).forEach(function (u) {
        var group = u.kind === 'vehicle' ? u.riders : [u];
        group.forEach(function (p) {
          if (p.kind !== 'figure') return;
          p.team = nextTeam(p.team);   // MP: blue -> red -> green -> blue
          var fig = figById(p.data.refId), base = figTeam(fig);
          if (p.team === base) delete p.data.team; else p.data.team = p.team;
          recolour(p);
          did = true;
        });
        if (u.kind === 'vehicle') vehTeam(u);
      });
      if (did) { changed(); if (G.onSelect) G.onSelect(G.selected); }
      return did;
    };
    /** Right-click / tap on a unit with a selection: get in, or attack. */
    G.command = function (u, list) {
      list = (list || G.selected).filter(controllable);
      if (!list.length || !u || list.indexOf(u) >= 0) return false;
      var people = list.filter(function (p) { return p.kind === 'figure'; });
      if (u.kind === 'vehicle' && people.length && people.some(function (p) { return canBoard(p, u); })) return G.enter(people, u);
      if (u.team !== 'none' && list.some(function (a) { return enemies(a, u); })) return G.attackOrder(list, u);
      return false;
    };

    G.snapshot = function () {
      return {
        id: G.scene.id, name: G.scene.name, terrain: G.scene.terrain, seed: G.scene.seed, size: G.scene.size ? { w: G.scene.size.w, h: G.scene.size.h } : undefined,
        destroyed: G.destroyed && Object.keys(G.destroyed).length ? Object.keys(G.destroyed).map(Number) : undefined,
        units: G.scene.units.map(function (d) {
          var o = { uid: d.uid, kind: d.kind, refId: d.refId, x: Math.round(d.x), y: Math.round(d.y), facing: d.facing === -1 ? -1 : 1 };
          if (isTeam(d.team)) o.team = d.team;
          if (d.owner) o.owner = d.owner;
          if (d.kind === 'figure' && typeof d.in === 'string' && d.in) o.in = d.in;
          if (d.m) o.m = clone(d.m);
          return o;
        }),
        updatedAt: Date.now()
      };
    };

    /* ---- fight mode ---- */
    function teamCounts() {
      var c = { blue: 0, red: 0, green: 0 };
      G.units.forEach(function (u) { if (u.kind === 'figure' && alive(u) && c.hasOwnProperty(u.team)) c[u.team]++; });
      return c;
    }
    G.teamCounts = teamCounts;
    /** the sides still standing (allied teams count as one side): [team, ...] (first team of each side) */
    function sidesLeft(c) {
      var out = [];
      TEAMS.forEach(function (t) { if (c[t] && !out.some(function (o) { return allied(o, t); })) out.push(t); });
      return out;
    }
    G.sidesLeft = function () { return sidesLeft(teamCounts()); };
    /** Returns true, or the name of the missing team. */
    G.startFight = function () {
      var c = teamCounts();
      if (!c[G.myTeam]) return G.myTeam;
      if (sidesLeft(c).length < 2) return TEAMS.filter(function (t) { return !allied(t, G.myTeam); })[0] || 'red';   // nobody to fight
      G.lineup = G.snapshot();
      G.mode = 'fight'; G.winT = -1; G.over = false;
      G.units.forEach(function (u) { u.hp = u.maxHp; u.attack = null; u.board = null; if (aiRun(u)) { u.target = null; u.drive = null; } });
      G.shots.length = 0;
      fogReset();   // v9: every fight starts from the pre-fight explored state
      G.obj = G.objCfg ? makeObjective(G, G.objCfg, G.netRole || 'local') : null;   // GM: flags / middle rules for this fight
      if (G.onMode) G.onMode();
      return true;
    };
    /** Restore the line-up from when fight was pressed; mode 'setup' or 'fight' (again). */
    G.endFight = function (toMode) {
      if (G.obj) { G.obj.destroy(); G.obj = null; }
      var cam = { x: G.cam.x, y: G.cam.y };
      if (G.lineup) {
        var sc = normScene(clone(G.lineup));
        sc.name = G.scene.name; sc.terrain = G.scene.terrain;
        if (!G.mission) state.playScene = sc;
        G.load(sc, true);
        G.cam.x = cam.x; G.cam.y = cam.y; G.clampCam();
      }
      G.mode = 'setup'; G.over = false; G.winT = -1;
      G.shots.length = 0; G.fx.length = 0;
      if (toMode === 'fight') G.startFight();
      if (G.onMode) G.onMode();
    };

    /* ---- collision ---- */
    function resolveProps(u) {
      var d = u.data;
      if (!u.fly) {
        var P = G.layout ? propsNear(G.layout, d.x, d.y, u.rx + 20) : [];   // v6: spatial grid
        for (var it = 0; it < 2; it++) {
          for (var i = 0; i < P.length; i++) {
            var p = P[i], ax = u.rx + p.r, ay = u.ry + p.r * 0.8;
            var dx = d.x - p.x, dy = d.y - p.y;
            if (dx > ax || dx < -ax || dy > ay || dy < -ay) continue;
            var nx = dx / ax, ny = dy / ay, dd = Math.sqrt(nx * nx + ny * ny);
            if (dd >= 1) continue;
            if (dd < 1e-4) { nx = 0; ny = 1; dd = 1e-4; }
            d.x = p.x + nx / dd * ax; d.y = p.y + ny / dd * ay;
          }
        }
      }
      if (!u.fly && !u.blockade) for (var bi = 0; bi < G.units.length; bi++) {   // v6: roadblocks stop everything on the ground
        var bl = G.units[bi];
        if (!bl.blockade || !alive(bl) || bl.dead) continue;
        var bax = u.rx + bl.rx * 0.95, bay = u.ry + bl.ry, bdx = d.x - bl.data.x, bdy = d.y - bl.data.y;
        if (bdx > bax || bdx < -bax || bdy > bay || bdy < -bay) continue;
        var bnx = bdx / bax, bny = bdy / bay, bdd = Math.sqrt(bnx * bnx + bny * bny);
        if (bdd >= 1) continue;
        if (bdd < 1e-4) { bnx = 0; bny = 1; bdd = 1e-4; }
        d.x = bl.data.x + bnx / bdd * bax; d.y = bl.data.y + bny / bdd * bay;
      }
      d.x = clamp(d.x, 30, WORLD.w - 30); d.y = clamp(d.y, 30, WORLD.h - 20);
      // v4 missions: before the fight, the player's units stay inside the blue start zone
      var Z = null;
      if (G.mode !== 'fight' && !u.inVeh && !u.locked) Z = G.zones ? (G.zones[u.owner] || null) : (G.zone && u.team === G.myTeam ? G.zone : null);   // MP: each player's own start zone
      if (Z) { d.x = clamp(d.x, Z.x + 20, Z.x + Z.w - 20); d.y = clamp(d.y, Z.y + 20, Z.y + Z.h - 10); }
    }
    G.resolveProps = resolveProps;
    /** v4: take props out of the given circles (objective spots must be clear); repaints the board */
    G.clearAround = function (areas) { G._clear = areas; rebuildLayout(true); };
    /** the layout this game uses = the seeded layout minus mission clear areas minus destroyed props */
    function rebuildLayout(full) {
      var L = makeLayout(G.terrain, G.scene.seed, sceneSize(G.scene)), areas = G._clear, dead = G.destroyed || {};
      var extra = G._objRoads && G._objRoads.length ? G._objRoads : null;   // GM: short roads to the bases and the middle
      var kept = L.props.filter(function (p) {
        if (dead[p.id]) return false;
        return !areas || !areas.some(function (a) {
          if (a.w) return p.x > a.x - p.r - 30 && p.x < a.x + a.w + p.r + 30 && p.y > a.y - p.r - 30 && p.y < a.y + a.h + p.r * 0.8 + 30;
          return Math.hypot(p.x - a.x, (p.y - a.y) * 1.2) < a.r + p.r;
        });
      });
      if (extra) kept = roadClear(kept, extra);
      G.layout = Object.assign({}, L, { _pg: null, _nav: null, _navV: null, _road: null, paths: extra ? L.paths.concat(extra) : L.paths, props: kept });
      tiles.clear();
      if (full) { overview = null; ground = null; }
    }
    /* ---- v6 destructible terrain: heavy blasts knock props down; tanks flatten small stuff ---- */
    var PROP_HP = { shrub: 40, bush: 40, cactus: 40, drift: 40, pine: 80, round: 80, bare: 80, log: 60, stump: 60, rock: 150 };
    function crushable(p) { return p.kind === 'shrub' || p.kind === 'bush' || p.kind === 'cactus' || p.kind === 'drift' || ((p.kind === 'pine' || p.kind === 'round' || p.kind === 'bare') && p.r < 26); }
    G.debris = [];
    function destroyProps(list, fx, fy, flatten) {
      if (!list.length) return;
      G.destroyed = G.destroyed || {};
      var T = G.terrain;
      list.forEach(function (p) {
        G.destroyed[p.id] = true;
        var tree = p.kind === 'pine' || p.kind === 'round' || p.kind === 'bare', rock = p.kind === 'rock';
        var away = Math.atan2(p.y - fy, p.x - fx);
        var leaf = T.pal.leafLight || T.pal.leaf || T.pal.cactus || T.pal.shrub || '#5a5', col = rock ? (T.pal.rock || '#999') : p.kind === 'drift' ? '#ffffff' : leaf;
        for (var i = 0; i < 6; i++) spawn('chip', p.x + (Math.random() - 0.5) * p.r, p.y + (Math.random() - 0.5) * p.r * 0.6, 20 + Math.random() * 40, Math.cos(away) * 120 + (Math.random() - 0.5) * 160, (Math.random() - 0.5) * 120, 80 + Math.random() * 140, 0.9, 5, i % 2 ? col : (T.pal.trunk || '#7a4a2a'), { g: 500 });
        G.debris.push({ x: p.x, y: p.y, r: p.r, kind: tree ? 'stump' : rock ? 'rubble' : 'bits', col: col, t: 0 });
        if (tree && !flatten) G.extras.push({ x: p.x, y: p.y + 1, fall: { p: p, a: Math.cos(away) >= 0 ? 1 : -1, t: 0 }, draw: drawFalling });
      });
      if (G.debris.length > 150) G.debris.splice(0, G.debris.length - 150);   // capped
      G.scene.destroyed = Object.keys(G.destroyed).map(Number);
      rebuildLayout(false);
      ev({ k: 'prop', ids: list.map(function (p) { return p.id; }), x: fx, y: fy, fl: !!flatten });
      changed();
    }
    function drawFalling(c, G, z, t) {
      var f = this.fall; f.t += 1 / 60;
      var q = Math.min(1, f.t / 0.7), p = f.p, sp = propSprite(G.terrain, p.kind, p.v), s2 = G.worldToScreen(p.x, p.y), k = z * p.s / sp.res;
      if (f.t > 1.4) { var i = G.extras.indexOf(this); if (i >= 0) G.extras.splice(i, 1); return; }
      c.save(); c.globalAlpha = f.t > 0.9 ? Math.max(0, 1 - (f.t - 0.9) / 0.5) : 1;
      c.translate(s2.x, s2.y); c.rotate(f.a * q * q * 1.45); c.scale(p.flip ? -k : k, k);
      c.drawImage(sp, -sp.ax, -sp.ay); c.restore();
    }
    function blastProps(x, y, dmg, splash) {
      var hit = [];
      propsNear(G.layout, x, y, splash).slice().forEach(function (p) {
        if (!PROP_HP[p.kind]) return;   // boulders, water, ruin blocks: indestructible
        var d = Math.max(0, Math.hypot(p.x - x, (p.y - y) * 1.2) - p.r * 0.5);
        if (d >= splash) return;
        G.propHp = G.propHp || {};
        var left = (G.propHp[p.id] == null ? PROP_HP[p.kind] : G.propHp[p.id]) - dmg * (1 - 0.5 * d / splash);
        G.propHp[p.id] = left;
        if (left <= 0) hit.push(p);
      });
      destroyProps(hit, x, y, false);
    }
    function crushStep(u) {   // tanks drive over small stuff
      var hit = [];
      propsNear(G.layout, u.data.x, u.data.y, u.rx + 20).slice().forEach(function (p) {
        if (!crushable(p)) return;
        var nx = (u.data.x - p.x) / (u.rx + p.r + 12), ny = (u.data.y - p.y) / (u.ry + p.r * 0.8 + 12);   // a bit before the hull would touch it
        if (nx * nx + ny * ny < 1) hit.push(p);
      });
      if (hit.length) { u.crushT = 0.5; destroyProps(hit, u.data.x, u.data.y, true); sfx('crate'); }
    }
    G.destroyProps = destroyProps; G.blastProps = blastProps;
    /** the destructible prop under a world point, or null */
    G.propAt = function (x, y) {
      if (fogShown() && fogState(x, y) === 0) return null;   // v9: nothing to aim at inside never-seen fog
      var best = null, bd = 1e9;
      propsNear(G.layout, x, y, 40).forEach(function (p) { if (!PROP_HP[p.kind]) return; var d = Math.hypot(p.x - x, (p.y - y) * 1.2); if (d < p.r + 30 && d < bd) { bd = d; best = p; } });
      return best;
    };
    /** "fire at that": heavy weapons shoot a prop on purpose */
    G.fireAtProp = function (p, list) {
      var who = (list || G.selected).filter(function (u) { return controllable(u) && ((u.kind === 'vehicle' && u.gun === 'cannon' && u.riders.length) || u.weapon === 'bazooka' || u.weapon2 === 'bazooka'); });
      if (!who.length || !p) return false;
      who.forEach(function (u) { u.fireAt = { x: p.x, y: p.y, id: p.id }; u.attack = null; u.target = null; u.board = null; });
      if (!G._remote) { G.markers.push({ x: p.x, y: p.y, t: 0, att: true }); say('fire'); }
      return true;
    };

    /* ---- systems: { name, fn(G, dt), always } ---- */
    function keyDir() {
      if (G.joy && Math.hypot(G.joy.x, G.joy.y) > 0.25) { var jl = Math.hypot(G.joy.x, G.joy.y); return { x: G.joy.x / jl, y: G.joy.y / jl }; }   // v5 thumb stick
      var x = (G.keys.right ? 1 : 0) - (G.keys.left ? 1 : 0), y = (G.keys.down ? 1 : 0) - (G.keys.up ? 1 : 0);
      if (!x && !y) return null;
      var l = Math.hypot(x, y);
      return { x: x / l, y: y / l };
    }
    var lastCam = { x: 0, y: 0 };
    function cameraSystem(G, dt) {
      var px = 0, py = 0, sp = 900;   // screen px / s
      if (!G.selected.length) { var kd = keyDir(); if (kd) { px += kd.x; py += kd.y; } }
      var m = G.mouse;
      if (m.inside && !m.buttons && !G.box && !G.dragging) {
        var e = 18, ex = m.x < e ? -1 : m.x > G.W - e ? 1 : 0, ey = m.y < e ? -1 : m.y > G.H - e ? 1 : 0;
        if (ex || ey) { m.edgeT += dt; if (m.edgeT > 0.18) { px += ex; py += ey; } } else m.edgeT = 0;
      } else m.edgeT = 0;
      if (px || py) {
        G.camGoal = null; G.follow = false;     // manual panning takes over from follow
        G.cam.x += px * sp * dt / G.zoom;
        G.cam.y += py * sp * dt / (G.zoom * TILT);
        G.clampCam();
      } else if (G.camGoal) {
        var f = Math.min(1, dt * 9);
        G.cam.x += (G.camGoal.x - G.cam.x) * f; G.cam.y += (G.camGoal.y - G.cam.y) * f;
        var gx = G.camGoal.x, gy = G.camGoal.y;
        G.clampCam();
        if (Math.abs(G.cam.x - gx) < 1 && Math.abs(G.cam.y - gy) < 1) G.camGoal = null;
        else { var bx = G.cam.x, by = G.cam.y; G.cam.x = gx; G.cam.y = gy; G.clampCam(); var cx = G.cam.x, cy = G.cam.y; G.cam.x = bx; G.cam.y = by; if (Math.abs(bx - cx) < 1 && Math.abs(by - cy) < 1) G.camGoal = null; }
      } else if (G.follow && G.selected.length && !G.dragging) {
        // follow the selection with a soft dead-zone in the middle of the screen
        var moving = G.selected.some(function (u) { var v = u.inVeh || u; return v.moving || v.target || v.drive || v.board || v.attack; });
        var c = moving && selCentre();
        if (c && G.safe) {
          // compact HUD: keep the whole group inside the uncovered part of the screen (dead-zone inset by the controls)
          var S = G.safe, L = S.l, R = G.W - S.r, T = S.t, B = G.H - S.b, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          G.selected.forEach(function (u) {
            var v = u.inVeh || u; if (v.ghost || v.dead) return;
            var q = G.worldToScreen(v.data.x, v.data.y), hw = Math.max(20, (v.hitW || 60) * G.zoom * 0.5);
            x0 = Math.min(x0, q.x - hw); x1 = Math.max(x1, q.x + hw);
            y0 = Math.min(y0, q.y - ((v.hitH || 100) + liftOf(v)) * G.zoom); y1 = Math.max(y1, q.y + 8);
          });
          var mx = Math.min(60, (R - L) * 0.12), my = Math.min(30, (B - T) * 0.1), ddx2 = 0, ddy2 = 0;
          if (x1 - x0 > R - L - 2 * mx) ddx2 = (x0 + x1) / 2 - (L + R) / 2;
          else if (x0 < L + mx) ddx2 = x0 - (L + mx); else if (x1 > R - mx) ddx2 = x1 - (R - mx);
          if (y1 - y0 > B - T - 2 * my) ddy2 = (y0 + y1) / 2 - (T + B) / 2;
          else if (y0 < T + my) ddy2 = y0 - (T + my); else if (y1 > B - my) ddy2 = y1 - (B - my);
          if (ddx2 || ddy2) {
            var k2 = Math.min(1, dt * 7);
            G.cam.x += ddx2 / G.zoom * k2; G.cam.y += ddy2 / (G.zoom * TILT) * k2;
            G.clampCam();
          }
        } else if (c) {
          var s = G.worldToScreen(c.x, c.y - 45), zx = G.W * 0.3, zy = G.H * 0.3, ddx = 0, ddy = 0;
          if (s.x < zx) ddx = s.x - zx; else if (s.x > G.W - zx) ddx = s.x - (G.W - zx);
          if (s.y < zy) ddy = s.y - zy; else if (s.y > G.H - zy) ddy = s.y - (G.H - zy);
          if (ddx || ddy) {
            var k = Math.min(1, dt * 5);
            G.cam.x += ddx / G.zoom * k; G.cam.y += ddy / (G.zoom * TILT) * k;
            G.clampCam();
          }
        }
      }
      if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 3);
    }
    function controlSystem(G) {
      var kd = keyDir();
      if (G.online) G.units.forEach(function (u) {   // MP: a remote player's WASD / stick, held for a moment after each update
        if (!u.netDrive) return;
        if (G.time > u.netDrive.until || !alive(u) || u.inVeh || u.zzz) { u.netDrive = null; u.drive = null; return; }
        if (u.kind === 'vehicle' && !u.riders.length) return;
        u.drive = { x: u.netDrive.x, y: u.netDrive.y }; u.target = null; u.attack = null; u.board = null; u.partyOrder = null; u.pending = null;
      });
      if (kd && G.selected.length) G.follow = true;
      G.selected.forEach(function (u) {
        if (!controllable(u) || (u.kind === 'vehicle' && !u.riders.length)) { u.drive = null; return; }
        if (kd) { u.drive = kd; u.target = null; u.attack = null; u.board = null; u.partyOrder = null; u.pending = null; } else u.drive = null;
      });
    }
    function rangeOf(w) { return w ? w.range * (G.terrain && G.terrain.id === 'desert' ? 1.15 : 1) : 0; }
    function weaponOf(u) {
      if (u.kind === 'vehicle') return u.gun && u.riders.length ? WEAPONS[u.gun] : null;
      return WEAPONS[u.weapon] || null;
    }
    G.weaponOf = weaponOf; G.rangeOf = function (u) { return rangeOf(weaponOf(u)); };
    function nearestEnemy(u, maxD) {
      var best = null, bd = maxD == null ? 1e9 : maxD;
      for (var i = 0; i < G.units.length; i++) {
        var o = G.units[i];
        if (!targetable(o) || !enemies(u, o) || (o.blockade && o.team === 'none')) continue;
        if (sightActive() && !teamSees(u.team, o)) continue;   // v6: only what the team sees
        var d = Math.hypot(o.data.x - u.data.x, o.data.y - u.data.y) - (o.kind === 'vehicle' || o.blockade ? o.rx * 0.6 : 0);
        if (d < bd) { bd = d; best = o; }
      }
      return best;
    }
    /* ---- v6 sight: units auto-engage only what their team sees ---- */
    var SIGHT = { soldier: 600, sniper: 1050, jeep: 700, truck: 600, armour: 650, tank: 600, boat: 650, photo: 650, heliAir: 1100, heliLand: 600 };
    var CONCEAL = { pine: 1, round: 1, bare: 1, bush: 1, shrub: 1, cactus: 1, log: 1, drift: 1 }, SOLID = { boulder: 1, block: 1 };
    var CONCEAL_COST = 180, ALWAYS_SEE = 160;
    G.SIGHT = SIGHT;
    function sightOf(u) {
      var v = u.inVeh || u, r;
      if (v.kind === 'vehicle') r = v.vtype === 'heli' ? (v.alt > 30 ? SIGHT.heliAir : SIGHT.heliLand) : (SIGHT[v.vtype] || SIGHT.photo);
      else r = (u.weapon === 'sniper' || u.weapon2 === 'sniper') ? SIGHT.sniper : SIGHT.soldier;
      var t = G.terrain && G.terrain.id;
      return r * (t === 'desert' ? 1.15 : t === 'forest' ? 0.9 : 1);
    }
    var losSeen = {};
    /** what stands between a and b: { solid, conceal } (props on the line, blockades) */
    function lineCover(ax, ay, bx, by) {
      var d = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(d / 150)), conceal = 0, solid = false;
      losSeen = {};
      for (var i = 0; i <= n && !solid; i++) {
        var px = ax + (bx - ax) * i / n, py = ay + (by - ay) * i / n, P = propsNear(G.layout, px, py, 90);
        for (var j = 0; j < P.length; j++) {
          var p = P[j];
          if (losSeen[p.id] || !(CONCEAL[p.kind] || SOLID[p.kind])) continue;
          var vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy || 1, t = clamp(((p.x - ax) * vx + (p.y - ay) * vy) / l2, 0, 1);
          if (t <= 0.02 || t >= 0.98) continue;   // what you stand right next to does not hide anything
          var ex = ax + vx * t - p.x, ey = ay + vy * t - p.y;
          if (Math.hypot(ex, ey * 1.2) > p.r * 0.8) continue;
          losSeen[p.id] = 1;
          if (SOLID[p.kind] || (p.kind === 'rock' && p.r > 46)) solid = true; else conceal++;
        }
      }
      for (var k = 0; k < G.units.length && !solid; k++) {
        var bl = G.units[k];
        if (!bl.blockade || !alive(bl)) continue;
        var vx2 = bx - ax, vy2 = by - ay, l22 = vx2 * vx2 + vy2 * vy2 || 1, t2 = clamp(((bl.data.x - ax) * vx2 + (bl.data.y - ay) * vy2) / l22, 0.02, 0.98);
        if (Math.hypot((ax + vx2 * t2 - bl.data.x) / bl.rx, (ay + vy2 * t2 - bl.data.y) / bl.ry) < 1) solid = true;
      }
      return { solid: solid, conceal: conceal };
    }
    function canSee(a, b) {
      var va = a.inVeh || a, d = Math.hypot(b.data.x - va.data.x, b.data.y - va.data.y);
      if (d <= ALWAYS_SEE) return true;
      var R = sightOf(a);
      if (d > R) return false;
      if ((va.fly && va.alt > 30) || (b.fly && b.alt > 30)) return true;   // over everything
      var c = lineCover(va.data.x, va.data.y, b.data.x, b.data.y);
      if (c.solid) return false;
      return d <= R - CONCEAL_COST * c.conceal;
    }
    G.canSee = canSee; G.sightOf = sightOf; G.lineCover = lineCover;
    function sightActive() { return G.mode === 'fight' || !!G.mission || !!G.online; }
    function hidingActive() { return sightActive() && state.settings.hideUnseen !== false && !G.fogOff; }
    G.hidingActive = hidingActive;
    G.ghosts = [];
    G.sightActive = sightActive;
    function teamSees(team, o) {
      if (o.blockade) return true;
      if (!o.seenBy) return false;
      if (G.time - (o.seenBy[team] || -99) < 0.5) return true;
      for (var k = 0; k < TEAMS.length; k++) if (TEAMS[k] !== team && allied(TEAMS[k], team) && G.time - (o.seenBy[TEAMS[k]] || -99) < 0.5) return true;   // allies share what they spot
      return false;
    }
    function mySees(o) { return teamSees(G.myTeam, o); }
    G.mySees = mySees;
    G.teamSees = teamSees;
    G.lastSeen = {};
    function sightSystem(G, dt) {
      if (!sightActive()) return;
      var guest = G.netRole === 'guest';
      G.units.forEach(function (u) {
        if (gone(u) || u.blockade || u.team === 'none' || u.chute) return;
        if (u.kind === 'vehicle' && !u.riders.length) return;
        if (guest && !allied(u.team, G.myTeam)) return;   // MP: a guest only works out what his own side sees
        u.seeT = (u.seeT == null ? Math.random() * 0.3 : u.seeT) - dt;
        if (u.seeT > 0) return;
        u.seeT = 0.25 + Math.random() * 0.1;   // staggered, a few times a second
        G.units.forEach(function (o) {
          if (!targetable(o) || !enemies(u, o) || o.blockade) return;
          if (canSee(u, o)) { (o.seenBy || (o.seenBy = {}))[u.team] = G.time; G.lastSeen[u.team] = { x: o.data.x, y: o.data.y, t: G.time }; }
        });
      });
    }

    /* ---- v9 fog of war for the player's (blue) team ----
     * A grid of 40-unit cells. Each blue unit (vehicle with crew; riders use the vehicle) clears the cells it
     * can see with the same sight model as canSee: radius with terrain factor, minus 180 per concealing prop on
     * the line, stopped by solid blockers, always within 160, airborne helicopter = full circle. Done by angular
     * shadow casting (720 bins) over the props from the spatial grid, cached per unit and only redone when it
     * has moved more than half a cell, its sight changed or props were knocked down; staggered by a time budget.
     * Cells: VISIBLE (some blue unit sees it now), SEEN before (haze), never seen (thick cloud). */
    var FOG_C = 40, FOG_NB = 720, FOG_HAZE = 0.42, FOG_THICK = 0.94, FOG_EASE = 0.4;
    var fog = G.fog = { C: FOG_C, gw: 0, gh: 0, units: [], gen: 0, recomputes: 0, ms: 0, worstMs: 0, shown: false };
    var fogReach = new Float32Array(FOG_NB), fogCntB = new Uint8Array(FOG_NB), fogBuf = null;
    var obD = [], obA = [], obH = [], obS = [], obI = [];
    function fogAlloc() {
      var gw = Math.ceil(WORLD.w / FOG_C), gh = Math.ceil(WORLD.h / FOG_C), n = gw * gh;
      if (fog.gw === gw && fog.gh === gh && fog.cnt) return;
      fog.gw = gw; fog.gh = gh; fog.n = n;
      fog.cnt = new Uint16Array(n); fog.seen = new Uint8Array(n); fog.spot = new Uint8Array(n);
      fog.cur = new Float32Array(n); fog.bl = new Float32Array(n); fog.tmp = new Float32Array(n);
      fog.tex = document.createElement('canvas'); fog.tex.width = gw; fog.tex.height = gh;
      fog.tctx = fog.tex.getContext('2d'); fog.img = fog.tctx.createImageData(gw, gh);
      fog.tint = null;
    }
    function fogVisIdx(i) { return fog.cnt[i] > 0 || fog.spot[i] > 0; }
    /** explored state back to the pre-fight state: nothing seen (missions: the start zone and ~500 round it) */
    function fogReset() {
      fogAlloc();
      fog.units.forEach(function (u) { u._fog = null; });
      fog.units = []; fog.spots = [];
      fog.cnt.fill(0); fog.seen.fill(0); fog.spot.fill(0);
      var Z = (G.mission || G.online) && G.zone, gw = fog.gw, gh = fog.gh;
      if (Z) {
        var i0 = Math.max(0, Math.floor((Z.x - 500) / FOG_C)), i1 = Math.min(gw - 1, Math.floor((Z.x + Z.w + 500) / FOG_C));
        var j0 = Math.max(0, Math.floor((Z.y - 500) / FOG_C)), j1 = Math.min(gh - 1, Math.floor((Z.y + Z.h + 500) / FOG_C));
        for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) fog.seen[j * gw + i] = 1;
      }
      for (var k = 0; k < fog.n; k++) fog.cur[k] = fog.seen[k] ? FOG_HAZE : FOG_THICK;
      fog.gen++; fog.busy = true; fog.texDirty = true;
    }
    G.fogReset = fogReset;
    function fogEligible(u) {
      return allied(u.team, G.myTeam) && u.team !== 'none' && !u.ghost && !u.dead && !u.inVeh && !u.blockade && !u.locked && !(u.kind === 'vehicle' && !u.riders.length);
    }
    /** the cells unit u sees now -> fogBuf[0..n) */
    function fogCompute(u) {
      var x = u.data.x, y = u.data.y, R = sightOf(u), air = !!(u.fly && u.alt > 30), gw = fog.gw, gh = fog.gh, b, k;
      var cap = (2 * Math.ceil(R / FOG_C) + 3) * (2 * Math.ceil(R / FOG_C) + 3);
      if (!fogBuf || fogBuf.length < cap) fogBuf = new Int32Array(cap + 64);
      for (b = 0; b < FOG_NB; b++) fogReach[b] = R;
      if (!air) {
        var no = 0, P = propsNear(G.layout, x, y, R), p, dx, dy, d, nx, ny, rho;
        for (k = 0; k < P.length; k++) {
          p = P[k];
          if (!(CONCEAL[p.kind] || SOLID[p.kind])) continue;
          dx = p.x - x; dy = p.y - y; d = Math.sqrt(dx * dx + dy * dy);
          if (d >= R + p.r || d < 1) continue;
          nx = -dy / d; ny = dx / d; rho = 0.8 * p.r / Math.sqrt(nx * nx + 1.44 * ny * ny);
          if (rho >= d * 0.98) continue;   // standing in it: it hides nothing (as canSee)
          obD[no] = d; obA[no] = Math.atan2(dy, dx); obH[no] = Math.asin(rho / d); obS[no] = SOLID[p.kind] ? 1 : 0; obI[no] = no; no++;
        }
        for (k = 0; k < G.units.length; k++) {   // roadblocks stop sight like a boulder
          var bl = G.units[k];
          if (!bl.blockade || !alive(bl)) continue;
          dx = bl.data.x - x; dy = bl.data.y - y; d = Math.sqrt(dx * dx + dy * dy);
          if (d >= R + bl.rx || d < 1) continue;
          nx = -dy / d; ny = dx / d; rho = 1 / Math.sqrt(nx * nx / (bl.rx * bl.rx) + ny * ny / (bl.ry * bl.ry));
          if (rho >= d * 0.98) continue;
          obD[no] = d; obA[no] = Math.atan2(dy, dx); obH[no] = Math.asin(rho / d); obS[no] = 1; obI[no] = no; no++;
        }
        obI.length = no;
        obI.sort(function (a, c) { return obD[a] - obD[c]; });
        fogCntB.fill(0);
        var kb = FOG_NB / 6.283185307;
        for (k = 0; k < no; k++) {
          var o = obI[k], od = obD[o], b0 = Math.floor((obA[o] - obH[o] + Math.PI) * kb), b1 = Math.floor((obA[o] + obH[o] + Math.PI) * kb);
          for (b = b0; b <= b1; b++) {
            var bb = b < 0 ? b + FOG_NB : b >= FOG_NB ? b - FOG_NB : b;
            if (od >= fogReach[bb]) continue;
            if (obS[o]) fogReach[bb] = od;
            else { fogCntB[bb]++; var r2 = R - CONCEAL_COST * fogCntB[bb]; fogReach[bb] = r2 > od ? r2 : od; }
          }
        }
        for (b = 0; b < FOG_NB; b++) fogReach[b] *= fogReach[b];   // squared, for the cell test
      }
      var i0 = Math.max(0, Math.floor((x - R) / FOG_C)), i1 = Math.min(gw - 1, Math.floor((x + R) / FOG_C));
      var j0 = Math.max(0, Math.floor((y - R) / FOG_C)), j1 = Math.min(gh - 1, Math.floor((y + R) / FOG_C));
      var R2 = R * R, A2 = ALWAYS_SEE * ALWAYS_SEE, kb2 = FOG_NB / 6.283185307, n = 0;
      for (var j = j0; j <= j1; j++) {
        var cy = (j + 0.5) * FOG_C - y, cy2 = cy * cy, row = j * gw;
        for (var i = i0; i <= i1; i++) {
          var cx = (i + 0.5) * FOG_C - x, d2 = cx * cx + cy2;
          if (d2 > R2) continue;
          if (d2 > A2 && !air) {
            b = Math.floor((Math.atan2(cy, cx) + Math.PI) * kb2); if (b >= FOG_NB) b = FOG_NB - 1;
            if (d2 > fogReach[b]) continue;
          }
          fogBuf[n++] = row + i;
        }
      }
      return n;
    }
    function fogApply(u, f, n) {
      var i, c = fog.cnt;
      if (f.n) for (i = 0; i < f.n; i++) c[f.cells[i]]--;
      if (!f.cells || f.cells.length < n) f.cells = new Int32Array(n + 64);
      for (i = 0; i < n; i++) { var q = fogBuf[i]; f.cells[i] = q; c[q]++; fog.seen[q] = 1; }
      f.n = n; fog.busy = true;
    }
    function fogDrop(u) {
      var f = u._fog;
      if (f && f.n) for (var i = 0; i < f.n; i++) fog.cnt[f.cells[i]]--;
      u._fog = null; fog.busy = true;
    }
    function fogBlockades() { var n = 0; for (var k = 0; k < G.units.length; k++) if (G.units[k].blockade && alive(G.units[k])) n++; return n; }
    /** per frame: refresh what blue sees (time-boxed), ease the fog, rebuild the small fog texture */
    function fogSystem(G, dt, budgetMs) {
      if (!sightActive() || !fog.cnt) { fog.shown = false; return; }
      if (fog.layoutRef !== G.layout) { fog.layoutRef = G.layout; fog.gen++; }
      var bk = fogBlockades(); if (bk !== fog.bk) { fog.bk = bk; fog.gen++; }
      var t0 = performance.now(), budget = budgetMs == null ? 1.0 : budgetMs, k, u;
      // units that no longer see (gone, died, boarded, removed)
      for (k = fog.units.length - 1; k >= 0; k--) {
        u = fog.units[k];
        if (!fogEligible(u) || G.units.indexOf(u) < 0) { fogDrop(u); fog.units.splice(k, 1); }
      }
      // round-robin over the blue units that need a fresh look
      var L = G.units.length, start = fog.rr || 0, did = 0;
      for (var m = 0; m < L; m++) {
        u = G.units[(start + m) % L];
        if (!fogEligible(u)) continue;
        var f = u._fog, R = sightOf(u), air = !!(u.fly && u.alt > 30);
        if (f && f.gen === fog.gen && f.air === air && Math.abs(f.R - R) < 1 && Math.abs(f.x - u.data.x) <= FOG_C / 2 && Math.abs(f.y - u.data.y) <= FOG_C / 2) continue;
        if (did && performance.now() - t0 > budget) { fog.rr = (start + m) % L; break; }
        var c0 = performance.now();
        var n = fogCompute(u);
        if (!f) { f = u._fog = { n: 0, cells: null }; fog.units.push(u); }
        fogApply(u, f, n);
        f.x = u.data.x; f.y = u.data.y; f.R = R; f.air = air; f.gen = fog.gen;
        var ms = performance.now() - c0; fog.recomputes++; fog.ms += ms; if (ms > fog.worstMs) fog.worstMs = ms;
        did++;
      }
      // enemies blue spots right now: their spot is clear too (never drawn inside fog)
      var sp = fog.spots, gw = fog.gw, gh = fog.gh;
      for (k = 0; k < sp.length; k++) fog.spot[sp[k]] = 0;
      sp.length = 0;
      for (k = 0; k < G.units.length; k++) {
        u = G.units[k];
        if (!enemyOfMe(u) || gone(u) || u.blockade || !mySees(u)) continue;
        var ci = Math.floor(u.data.x / FOG_C), cj = Math.floor(u.data.y / FOG_C);
        for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
          var ii = ci + di, jj = cj + dj;
          if (ii < 0 || jj < 0 || ii >= gw || jj >= gh) continue;
          var q = jj * gw + ii;
          if (!fog.spot[q]) { fog.spot[q] = 1; fog.seen[q] = 1; sp.push(q); fog.busy = true; }
        }
      }
      if (sp.length) fog.busy = true;
      // ease every cell toward its state (~0.4 s)
      if (fog.busy) {
        var step = dt > 0 ? dt / FOG_EASE : 1, moving = false, cur = fog.cur, cnt = fog.cnt, spot = fog.spot, seen = fog.seen;
        for (k = 0; k < fog.n; k++) {
          var want = (cnt[k] || spot[k]) ? 0 : seen[k] ? FOG_HAZE : FOG_THICK, v = cur[k];
          if (v === want) continue;
          v = v < want ? Math.min(want, v + step) : Math.max(want, v - step);
          cur[k] = v; moving = true;
        }
        fog.texDirty = true;
        if (!moving && !sp.length) fog.busy = false;
      }
    }
    /** small fog texture: one texel per cell, softened (two 1-2-1 passes) so edges read as cloud, not blocks */
    var FOG_TINT = { winter: [[210, 224, 244], [246, 250, 255], [176, 196, 226]], desert: [[238, 215, 174], [253, 240, 214], [212, 182, 136]], forest: [[192, 210, 194], [226, 237, 226], [150, 175, 158]] };
    function fogTint() { return FOG_TINT[G.terrain && G.terrain.id] || FOG_TINT.forest; }
    function fogTexture() {
      var gw = fog.gw, gh = fog.gh, a = fog.cur, b = fog.tmp, o = fog.bl, i, j, k, pass;
      var tid = G.terrain ? G.terrain.id : '';
      if (fog.tint !== tid) {   // colour only changes with the terrain
        fog.tint = tid;
        var tc = fogTint()[0], D0 = fog.img.data;
        for (k = 0; k < fog.n; k++) { D0[k * 4] = tc[0]; D0[k * 4 + 1] = tc[1]; D0[k * 4 + 2] = tc[2]; }
        fog.texDirty = true;
      }
      if (!fog.texDirty) return;
      fog.texDirty = false;
      var src = a;
      for (pass = 0; pass < 2; pass++) {
        for (j = 0; j < gh; j++) {   // horizontal
          var r = j * gw;
          for (i = 0; i < gw; i++) {
            var l = i > 0 ? src[r + i - 1] : src[r + i], m = src[r + i], rr = i < gw - 1 ? src[r + i + 1] : m;
            b[r + i] = (l + 2 * m + rr) * 0.25;
          }
        }
        for (j = 0; j < gh; j++) {   // vertical
          var up = j > 0 ? (j - 1) * gw : j * gw, me = j * gw, dn = j < gh - 1 ? (j + 1) * gw : j * gw;
          for (i = 0; i < gw; i++) o[me + i] = (b[up + i] + 2 * b[me + i] + b[dn + i]) * 0.25;
        }
        src = o;
      }
      var D = fog.img.data;
      for (k = 0; k < fog.n; k++) D[k * 4 + 3] = o[k] * 255 + 0.5;
      fog.tctx.putImageData(fog.img, 0, 0);
    }
    /** fog state of a world point: 2 visible now, 1 seen before, 0 never seen */
    function fogState(x, y) {
      if (!fog.cnt) return 2;
      var i = clamp(Math.floor(x / FOG_C), 0, fog.gw - 1), j = clamp(Math.floor(y / FOG_C), 0, fog.gh - 1), q = j * fog.gw + i;
      return fogVisIdx(q) ? 2 : fog.seen[q] ? 1 : 0;
    }
    function fogShown() { return hidingActive() && !!fog.cnt; }
    fog.state = fogState; fog.isShown = fogShown;
    fog.alphaAt = function (x, y) {
      if (!fog.cnt) return 0;
      var i = clamp(Math.floor(x / FOG_C), 0, fog.gw - 1), j = clamp(Math.floor(y / FOG_C), 0, fog.gh - 1);
      return fog.cur[j * fog.gw + i];
    };
    /** tests: finish every pending look now and let the fog settle */
    fog.settle = function () {
      if (!sightActive()) return false;
      fogSystem(G, 0, 1e9); fogSystem(G, 10, 1e9);
      fogTexture();
      return true;
    };
    fog.counts = function () {
      var c = [0, 0, 0];
      if (!fog.cnt) return c;
      for (var k = 0; k < fog.n; k++) c[fogVisIdx(k) ? 2 : fog.seen[k] ? 1 : 0]++;
      return c;
    };
    /** Red team brain (fight only): advance on the nearest blue, stop at ~80% range. */
    function coverAt(x, y) {
      var n = 0, near = propsNear(G.layout, x, y, 90);
      for (var i = 0; i < near.length; i++) if (CONCEAL[near[i].kind] && Math.hypot(near[i].x - x, near[i].y - y) < 90 + near[i].r) n++;
      return n;
    }
    /** a point part-way toward the enemy with the most concealing props round it (null = just run straight) */
    function coverWaypoint(u, en, d) {
      var dx = (en.data.x - u.data.x) / d, dy = (en.data.y - u.data.y) / d, step = Math.min(320, d * 0.5);
      var best = null, bs = 0;
      [-260, -130, 0, 130, 260].forEach(function (off) {
        var x = clamp(u.data.x + dx * step - dy * off, 60, WORLD.w - 60), y = clamp(u.data.y + dy * step + dx * off, 60, WORLD.h - 60);
        var sc = coverAt(x, y) - Math.abs(off) / 260;
        if (sc > bs) { bs = sc; best = { x: x, y: y }; }
      });
      return best;
    }
    function aiSystem(G, dt) {
      if (G.mode !== 'fight' || G.over) return;
      G.units.forEach(function (u) {
        if (!aiRun(u) || gone(u) || u.blockade) return;
        if (u.kind === 'vehicle' && !u.riders.length) return;
        u.aiT -= dt;
        if (u.aiT > 0) return;
        u.aiT = 0.35 + Math.random() * 0.2;
        if (G.obj && G.obj.ai && G.obj.ai(u)) return;   // GM: flags / middle brains
        var en = nearestEnemy(u);
        if (!en) {   // v6: nobody seen: go where one was last seen, else toward the other side
          u.attack = null;
          if (u.hold || u.guard) { u.target = null; return; }
          var ls = G.lastSeen[u.team];
          if (ls && G.time - ls.t < 20 && Math.hypot(ls.x - u.data.x, ls.y - u.data.y) > 80) { u.target = { x: ls.x, y: ls.y }; return; }
          var sx = 0, sy = 0, n = 0;
          G.units.forEach(function (o) { if (alive(o) && enemies(u, o) && !o.blockade && !o.inVeh) { sx += o.data.x; sy += o.data.y; n++; } });
          if (n && (!u.target || u.stuckT > 1)) { u.target = { x: u.data.x + (sx / n - u.data.x) * 0.5, y: u.data.y + (sy / n - u.data.y) * 0.5 }; }
          return;
        }
        if (u.hold) { u.target = null; u.attack = en; return; }   // v4: snipers on rocks stay put and shoot
        if (u.guard) {   // v4: guards only leave their post for enemies that come close to it
          var gd = Math.hypot(en.data.x - u.guard.x, en.data.y - u.guard.y);
          if (gd > u.guard.r) {
            u.attack = en;
            var hx = u.guard.x - u.data.x, hy = u.guard.y - u.data.y;
            u.target = Math.hypot(hx, hy) > u.guard.r * 0.5 ? { x: u.guard.x + (Math.random() - 0.5) * 120, y: u.guard.y + (Math.random() - 0.5) * 120 } : null;
            return;
          }
        }
        var w = weaponOf(u), range = rangeOf(w);
        if (u.kind === 'vehicle' && !w) {   // truck / boat: carry the riders in close enough to shoot
          range = 0;
          u.riders.forEach(function (r) { range = Math.max(range, rangeOf(WEAPONS[r.weapon])); });
          if (!range) range = 300;
        }
        var want = !w && u.kind !== 'vehicle' ? 320 : (w && w.melee ? 0 : range * (u.weapon === 'sniper' ? 0.92 : 0.8));
        u.attack = en;
        var dx = en.data.x - u.data.x, dy = en.data.y - u.data.y, d = Math.hypot(dx, dy) || 1;
        if (d > want + 25) {
          var go = d - want;
          u.target = { x: clamp(u.data.x + dx / d * go, 40, WORLD.w - 40), y: clamp(u.data.y + dy / d * go, 40, WORLD.h - 30) };
          u.stuckT = 0;
          // v6: a knife-only soldier sneaks in through cover while the other side cannot see him
          if (w && w.melee && u.kind === 'figure' && !u.weapon2 && d > 240 && !(sightActive() && teamSees(en.team, u))) {
            var cw = coverWaypoint(u, en, d);
            if (cw) u.target = cw;
          }
        } else if (u.weapon === 'sniper' && d < want * 0.6) {
          u.target = { x: clamp(u.data.x - dx / d * 120, 40, WORLD.w - 40), y: clamp(u.data.y - dy / d * 120, 40, WORLD.h - 30) };
        } else u.target = null;
      });
    }
    var navBudget = 0;
    function navNext(u) {
      var t = u.target, nv = u.nav;
      if (!nv || Math.hypot(nv.tx - t.x, nv.ty - t.y) > 140 || G.time - nv.t > 4) {
        if (navBudget <= 0) return nv && nv.pts.length ? nv.pts[0] : null;   // a few routes per frame at most
        navBudget--;
        var route = navPath(G.layout, u.data.x, u.data.y, t.x, t.y, u.kind === 'vehicle');
        if (!route && u.kind === 'vehicle') route = navPath(G.layout, u.data.x, u.data.y, t.x, t.y, false);   // boxed in by woods: squeeze along the people's route
        u.nav = nv = { pts: route || [], tx: t.x, ty: t.y, t: G.time };
      }
      while (nv.pts.length > 1 && Math.hypot(nv.pts[0].x - u.data.x, nv.pts[0].y - u.data.y) < 60) nv.pts.shift();
      return nv.pts.length ? nv.pts[0] : null;
    }
    G.navPath = function (x0, y0, x1, y1) { return navPath(G.layout, x0, y0, x1, y1); };
    var blockList = [];
    function steerSystem(G, dt) {
      navBudget = 4;
      blockList = [];
      G.units.forEach(function (b) { if (b.blockade && alive(b) && !b.dead) [-80, 0, 80].forEach(function (o) { blockList.push({ x: b.data.x + o, y: b.data.y, r: 46, kind: 'blockade' }); }); });
      var T = G.terrain, P;
      G.units.forEach(function (u) {
        if (u.inVeh) { var v = u.inVeh; u.data.x = v.data.x; u.data.y = v.data.y; u.vx = u.vy = 0; return; }
        if (gone(u)) return;
        if (u.chute) { chuteStep(u, dt); return; }
        if (u.dropT >= 0) { u.vx = u.vy = 0; return; }
        if (u.kind === 'vehicle' && !u.riders.length) { u.target = null; u.drive = null; u.attack = null; }   // no driver, no drive
        // boarding: walk to the vehicle, hop in when close
        if (u.board) {
          var bv = u.board;
          if (!canBoard(u, bv)) { u.board = null; u.target = null; partyFallback(u); }
          else {
            var bd = Math.hypot((bv.data.x - u.data.x) / (bv.rx + u.rx + 34), (bv.data.y - u.data.y) / (bv.ry + u.ry + 34));
            if (bd < 1) { seat(u, bv); return; }
            u.target = { x: bv.data.x, y: bv.data.y };
          }
        }
        if (u.fireAt) {   // v6: shooting at a prop on purpose: close to range, then hold
          if (G.destroyed && G.destroyed[u.fireAt.id]) u.fireAt = null;
          else { var fw = weaponOf(u), fr = rangeOf(fw && fw.splash ? fw : WEAPONS.bazooka); if (Math.hypot(u.fireAt.x - u.data.x, u.fireAt.y - u.data.y) > fr * 0.8) u.target = { x: u.fireAt.x, y: u.fireAt.y }; else u.target = null; }
        }
        // attack order: close into range, then hold and fire
        if (u.attack) {
          var at = u.attack;
          if (!targetable(at) || !enemies(u, at)) { u.attack = null; if (!aiRun(u)) u.target = null; }
          else if (!aiRun(u)) {
            var w = weaponOf(u), rg = rangeOf(w) || 200, dd = Math.hypot(at.data.x - u.data.x, at.data.y - u.data.y) - (at.kind === 'vehicle' ? at.rx * 0.6 : 0);
            if (dd > rg * 0.85) u.target = { x: at.data.x, y: at.data.y };
            else u.target = null;
          }
        }
        var spd = u.speed * T.walkSpeed, wx = 0, wy = 0, d = u.data;
        if (u.kind === 'vehicle') spd = u.fly ? u.speed : u.speed * (0.85 + 0.15 * T.walkSpeed);   // snow slows walkers most; the helicopter ignores terrain
        if (u.kind === 'vehicle' && WHEELED[u.vtype || 'photo'] && onRoadSurface(G.layout, d.x, d.y)) spd *= 1.15;   // v6: wheels like roads
        if (u.crushT > 0) { u.crushT -= dt; spd *= 0.6; }   // a tank crushing bushes slows down
        if (u.flagC) spd *= OBJ.CARRY_K;   // GM: a flag on his back
        if (u.target && u.target.pace && u.kind === 'figure' && u.speed > u.target.pace) spd *= u.target.pace / u.speed;   // v10: a group keeps one pace
        // v6 parties: boarders hurry after a rolling vehicle; it eases off (70%) for them unless it is attacking or under fire
        if (u.board && Math.hypot(u.board.vx, u.board.vy) > 12) spd *= 1.25;
        if (u.kind === 'vehicle' && u.riders.length && u.riders.length < u.seats && !u.attack && !(G.time - (u.lastHit || -99) < 2)) {
          var near400 = boardersOf(u).some(function (p) { return Math.hypot(p.data.x - d.x, p.data.y - d.y) < 400; });
          if (near400) spd *= 0.7;
        }
        if (u.drive) { wx = u.drive.x * spd; wy = u.drive.y * spd; }
        else if (u.target) {
          var dx = u.target.x - d.x, dy = u.target.y - d.y, dist = Math.hypot(dx, dy);
          if (dist < 7) { u.target = nextWp(u); u.nav = null; }
          else {
            var nx = dx / dist, ny = dy / dist;
            if (G.big && !u.fly && dist > 520) {   // v6 big maps: long trips follow a route round water and thick woods
              var wp = navNext(u);
              if (wp) { var wdx = wp.x - d.x, wdy = wp.y - d.y, wl = Math.hypot(wdx, wdy) || 1; nx = wdx / wl; ny = wdy / wl; }
            } else u.nav = null;
            var ax = 0, ay = 0;
            if (!u.fly) {
              // look ahead: steer around props in the way
              var look = 70 + u.rx;
              P = propsNear(G.layout, d.x, d.y, look + u.rx + 10);
              if (blockList.length) P = P.concat(blockList);
              for (var i = 0; i < P.length; i++) {
                var p = P[i], px = p.x - d.x, py = p.y - d.y;
                if (u.vtype === 'tank' && p.id != null && crushable(p)) continue;   // tanks drive straight over small stuff
                if (px > look + p.r + u.rx || px < -look - p.r - u.rx || py > look + p.r || py < -look - p.r) continue;
                var proj = px * nx + py * ny;
                if (proj <= 0 || proj > Math.min(look, dist) + p.r) continue;
                var lat = px * -ny + py * nx;                    // signed lateral offset
                var need = p.r + (u.rx + u.ry) / 2 + 6;
                if (Math.abs(lat) > need) continue;
                var side = lat >= 0 ? -1 : 1;                   // go round the side we are already on
                var wgt = (1 - proj / (look + p.r)) * 1.8 * (1 - Math.abs(lat) / need * 0.5);
                ax += -ny * side * wgt; ay += nx * side * wgt;
              }
            }
            var sx = nx + ax, sy = ny + ay, sl = Math.hypot(sx, sy) || 1;
            var arrive = Math.min(1, dist / 70);
            wx = sx / sl * spd * Math.max(0.25, arrive); wy = sy / sl * spd * Math.max(0.25, arrive);
            // v6: stuck = not really moving (pushing into props does not count as moving)
            var sp = (u._sx != null && dt > 0) ? Math.hypot(d.x - u._sx, d.y - u._sy) / dt : Math.hypot(u.vx, u.vy);
            if (sp < spd * 0.2) u.stuckT += dt; else u.stuckT = Math.max(0, u.stuckT - dt);
            if (u.unstick && u.unstick.t > 0) {   // backing out of a tight spot, turned a little
              u.unstick.t -= dt; wx = u.unstick.x * spd * 0.6; wy = u.unstick.y * spd * 0.6;
            } else if (dist > 170 && u.stuckT > 1.2 && (u.unstuck || 0) < 6) {
              var back = Math.atan2(-ny, -nx) + (u.unstuck % 2 ? 1.1 : -1.1);
              u.unstick = { t: 0.8, x: Math.cos(back), y: Math.sin(back) }; u.unstuck = (u.unstuck || 0) + 1; u.stuckT = 0; u.nav = null;
            }
            if (u.board) { if (u.stuckT > 3) u.stuckT = 0; }   // v6: an enter order is persistent: keep going
            else if ((u.stuckT > 0.9 && dist < 170) || u.stuckT > 3) { u.target = nextWp(u); u.stuckT = 0; u.unstuck = 0; }
            if (dist < 60) u.unstuck = 0;
          }
        }
        u._sx = u.data.x; u._sy = u.data.y;
        var acc = spd * (u.kind === 'vehicle' ? 3.2 : 6) * dt;
        var ddx = wx - u.vx, ddy = wy - u.vy, dl = Math.hypot(ddx, ddy);
        if (dl > acc) { ddx *= acc / dl; ddy *= acc / dl; }
        u.vx += ddx; u.vy += ddy;
        if (!wx && !wy && Math.hypot(u.vx, u.vy) < 4) { u.vx = 0; u.vy = 0; }
      });
    }
    function physicsSystem(G, dt) {
      var U = G.units, i, j;
      U.forEach(function (u) {
        if (gone(u)) return;
        u._px = u.data.x; u._py = u.data.y;   // v6: for the per-frame step limit below
        u.data.x += u.vx * dt; u.data.y += u.vy * dt;
      });
      // soft separation between units (flyers skip it)
      var soft = Math.min(1, dt * 12);
      for (i = 0; i < U.length; i++) {
        var a = U[i]; if (gone(a) || a.fly || a.chute) continue;
        for (j = i + 1; j < U.length; j++) {
          var b = U[j]; if (gone(b) || b.fly || b.chute) continue;
          var ax = a.rx + b.rx, ay = a.ry + b.ry, dx = b.data.x - a.data.x, dy = b.data.y - a.data.y;
          if (dx > ax || dx < -ax || dy > ay || dy < -ay) continue;
          var nx = dx / ax, ny = dy / ay, dd = Math.sqrt(nx * nx + ny * ny);
          if (dd >= 1) continue;
          if (a.board === b || b.board === a) continue;
          if (dd < 1e-3) { nx = (i % 2 ? 1 : -1) * 0.01; ny = 0.005; dd = Math.hypot(nx, ny); }
          var ov = (1 - dd) * soft, px = nx / dd * ax * ov, py = ny / dd * ay * ov;
          var wa = b.mass / (a.mass + b.mass), wb = 1 - wa;
          a.data.x -= px * wa; a.data.y -= py * wa;
          b.data.x += px * wb; b.data.y += py * wb;
        }
      }
      U.forEach(function (u) { if (u.vtype === 'tank' && !gone(u) && u.riders.length && Math.hypot(u.vx, u.vy) > 8) crushStep(u); });
      U.forEach(function (u) { if (!gone(u) && !u.chute) resolveProps(u); });
      // v6: nothing on the field moves further in one frame than a fast step (pushes, pop-outs and slides included);
      // a unit pushed out of a tree slides out over a few frames instead of jumping
      if (!G.dragging) U.forEach(function (u) {
        if (gone(u) || u._px == null) return;
        var dx = u.data.x - u._px, dy = u.data.y - u._py, dl = Math.hypot(dx, dy), lim = u.speed * 1.25 * dt * 1.4 + 1;
        if (dl > lim) { u.data.x = u._px + dx / dl * lim; u.data.y = u._py + dy / dl * lim; }
      });
    }
    var HOP_T = 0.45, DROP_T = 0.35;
    function angLerp(a, b, k) { var d = Math.atan2(Math.sin(b - a), Math.cos(b - a)); return a + d * k; }
    function animSystem(G, dt) {
      var T = G.terrain, A = VA(), engine = 0;
      G.units.forEach(function (u) {
        if (u.ghost || u.dead) return;
        if (u.downT > 0) { u.downT -= dt; if (u.downT <= 0) revive(u); return; }
        if (u.inVeh) return;
        if (u.hopT >= 0) { u.hopT += dt; if (u.hopT >= HOP_T) u.hopT = -1; }
        if (u.dropT >= 0) { u.dropT += dt; if (u.dropT >= DROP_T) u.dropT = -1; }
        if (u.flipHold > 0) u.flipHold -= dt;
        if (u.hitT > 0) u.hitT = Math.max(0, u.hitT - dt);
        if (u.chuteFade > 0) u.chuteFade = Math.max(0, u.chuteFade - dt);
        if (u.wob > 0) u.wob = Math.max(0, u.wob - dt * 3.5);
        if (u.kick > 0) u.kick = Math.max(0, u.kick - dt * 9);
        if (u.flashT > 0) u.flashT = Math.max(0, u.flashT - dt);
        if (u.recoil > 0) u.recoil = Math.max(0, u.recoil - dt * 2.6);
        var sp = Math.hypot(u.vx, u.vy);
        u.moving = sp > 12;
        if (u.moving) {
          u.walkT += dt * sp / 115;   // v6: cadence follows the real ground speed (no moonwalking)
          if (Math.abs(u.vx) > 18 && !(u.flipHold > 0) && !(u.aimHold > 0)) u.data.facing = u.vx > 0 ? 1 : -1;
        } else u.walkT = 0;
        if (u.aimHold > 0) u.aimHold -= dt;
        if (u.kind === 'vehicle') {
          var crew = u.riders.length > 0;
          // hull heading: three-quarter view, turned toward up/down travel, swings round when it flips
          var tilt = u.moving ? clamp(u.vy / u.speed, -1, 1) * 0.42 : 0;
          var goal = u.data.facing === 1 ? -YAW3 + tilt : Math.PI + YAW3 - tilt;
          u.yaw = angLerp(u.yaw, goal, Math.min(1, dt * 6));
          if (!u.aiming) u.aim = angLerp(u.aim, u.yaw, Math.min(1, dt * 2.5));
          u.aiming = false;
          u.roll += sp * dt;
          if (u.fly) {
            var goalAlt = crew ? (A && A.TYPES[u.vtype] ? A.TYPES[u.vtype].alt : 100) : 0;
            u.alt += (goalAlt - u.alt) * Math.min(1, dt * 1.6);
            u.rotor += dt * (crew ? 26 : (u.alt > 2 ? 10 : 0));
          } else if (u.vtype === 'boat') u.rotor += dt * (crew ? 18 : 0);
          if (crew) {
            engine = Math.max(engine, u.moving ? 1 : 0.35);
            // exhaust puffs + dust / snow spray behind + tread marks
            u.exT -= dt;
            if (u.exT <= 0 && A && u.vtype) {
              u.exT = u.moving ? 0.11 : 0.45;
              var E = A.TYPES[u.vtype].exhaust, cy = Math.cos(u.yaw), sy = Math.sin(u.yaw);
              spawn('smoke', u.data.x + E[0] * cy - E[1] * sy, u.data.y + E[0] * sy + E[1] * cy, E[2] + u.alt, -cy * 20, -sy * 20, 26, 0.9 + Math.random() * 0.4, 7 + Math.random() * 4, 'rgba(90,90,100,');
            }
            if (u.moving && !u.fly) {
              u.dustT -= dt;
              if (u.dustT <= 0) {
                u.dustT = 0.05;
                var back = u.data.facing === 1 ? -1 : 1;
                spawn('dust', u.data.x + back * u.rx * 0.9 + (Math.random() - 0.5) * 20, u.data.y + (Math.random() - 0.5) * u.ry * 1.4, 6, back * 60 - u.vx * 0.2, (Math.random() - 0.5) * 40, 40 + Math.random() * 30, 0.7 + Math.random() * 0.4, 9 + Math.random() * 8, T.id === 'winter' ? 'rgba(255,255,255,' : T.id === 'desert' ? 'rgba(222,186,128,' : 'rgba(150,120,80,');
              }
            } else if (u.fly && u.alt > 30 && u.moving) {
              u.dustT -= dt;
              if (u.dustT <= 0) { u.dustT = 0.12; spawn('dust', u.data.x + (Math.random() - 0.5) * 160, u.data.y + (Math.random() - 0.5) * 80, 4, (Math.random() - 0.5) * 120, (Math.random() - 0.5) * 60, 30, 0.6, 10, T.id === 'winter' ? 'rgba(255,255,255,' : 'rgba(200,170,120,'); }
            }
          }
          if (u.hp < u.maxHp * 0.5) {
            u.smokeT -= dt;
            if (u.smokeT <= 0) {
              u.smokeT = u.hp < u.maxHp * 0.25 ? 0.12 : 0.24;
              spawn('smoke', u.data.x + (Math.random() - 0.5) * u.rx * 0.6, u.data.y + (Math.random() - 0.5) * 20, 70 + u.alt, (Math.random() - 0.5) * 20, -10, 40 + Math.random() * 20, 1.4 + Math.random() * 0.6, 12 + Math.random() * 8, u.hp < u.maxHp * 0.25 ? 'rgba(40,40,45,' : 'rgba(110,110,118,');
            }
          }
        }
        if (u.moving && u.hopT < 0 && !(u.fly && u.alt > 10) && u.vtype !== 'boat') {
          u.trackAcc += sp * dt;
          var step = u.kind === 'vehicle' ? (u.vtype === 'tank' ? 18 : 24) : 30;
          if (u.trackAcc > step) {
            u.trackAcc = 0;
            var ang = Math.atan2(u.vy, u.vx);
            if (u.kind === 'vehicle') {
              var off = u.ry * 0.75, ox = -Math.sin(ang) * off, oy = Math.cos(ang) * off, kk = u.vtype === 'tank' ? 2 : 1;
              G.decals.push({ x: u.data.x + ox, y: u.data.y + oy, a: ang, k: kk, t: 0 });
              G.decals.push({ x: u.data.x - ox, y: u.data.y - oy, a: ang, k: kk, t: 0 });
            } else {
              u.footSide = -u.footSide;
              G.decals.push({ x: u.data.x - Math.sin(ang) * 7 * u.footSide, y: u.data.y + Math.cos(ang) * 7 * u.footSide, a: ang, k: 0, t: 0 });
            }
            if (G.decals.length > 600) G.decals.splice(0, G.decals.length - 600);
          }
        }
      });
      try { if (window.Sfx && state.settings.sound !== false) window.Sfx.engine(engine); } catch (e) { /* ignore */ }
    }

    /* ---- v3 combat: firing, projectiles, damage, defeat ---- */
    var MAX_SHOTS = 260, MAX_FX = 700;
    function spawn(kind, x, y, z, vx, vy, vz, life, size, color, extra) {
      if (G.fx.length >= MAX_FX || REDUCED && (kind === 'dust' || kind === 'smoke' || kind === 'shell')) return null;
      var f = fxPool.pop() || {};
      f.kind = kind; f.x = x; f.y = y; f.z = z; f.vx = vx; f.vy = vy; f.vz = vz; f.t = 0; f.life = life; f.s = size; f.c = color;
      f.r = Math.random() * 6.28; f.vr = (Math.random() - 0.5) * 12; f.g = 0; f.a = 0; f.w = 0; f.b = 0;
      if (extra) for (var k in extra) f[k] = extra[k];
      G.fx.push(f);
      return f;
    }
    var fxPool = [], shotPool = [];
    function shotsPoolPut(s) { shotPool.push(s); }
    G.spawn = spawn;
    function puff(x, y, z, col, n) {
      for (var i = 0; i < n; i++) {
        var a = Math.random() * 6.28;
        spawn('puff', x + Math.cos(a) * 10, y + Math.sin(a) * 6, z, Math.cos(a) * 80, Math.sin(a) * 50, 30 + Math.random() * 40, 0.45 + Math.random() * 0.2, 10 + Math.random() * 6, col);
      }
    }
    function spritePalette(u) {
      if (u.vtype) { var A = VA(); return (A && A.PALETTE[u.vtype]) || ['#888888']; }
      var sp = u.sprite;
      if (!sp || sp === PROC) return ['#888888'];
      if (sp._pal) return sp._pal;
      var pal = [];
      try {
        var c = document.createElement('canvas'); c.width = 14; c.height = 20;
        var x = c.getContext('2d'); x.drawImage(sp, 0, 0, 14, 20);
        var d = x.getImageData(0, 0, 14, 20).data, buckets = {};
        for (var i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          var key = (d[i] >> 5) + ',' + (d[i + 1] >> 5) + ',' + (d[i + 2] >> 5);
          var b = buckets[key] || (buckets[key] = { n: 0, r: 0, g: 0, b: 0 });
          b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2];
        }
        Object.keys(buckets).map(function (k) { return buckets[k]; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5).forEach(function (b) {
          pal.push('rgb(' + Math.round(b.r / b.n) + ',' + Math.round(b.g / b.n) + ',' + Math.round(b.b / b.n) + ')');
        });
      } catch (e) { pal = []; }
      if (!pal.length) pal = ['#7a7a80', '#c9a36b'];
      sp._pal = pal;
      return pal;
    }
    function brickBurst(u, n, big) {
      var pal = spritePalette(u), x = u.data.x, y = u.data.y, base = u.kind === 'vehicle' ? 40 + u.alt : 45;
      for (var i = 0; i < n; i++) {
        var a = Math.random() * 6.28, sp = (big ? 160 : 110) + Math.random() * (big ? 200 : 120);
        spawn('brick', x + (Math.random() - 0.5) * (big ? u.rx : 20), y + (Math.random() - 0.5) * (big ? u.ry : 10), base + Math.random() * 30,
          Math.cos(a) * sp, Math.sin(a) * sp * 0.7, 180 + Math.random() * 220, 1.6 + Math.random() * 0.6,
          (big ? 11 : 7) + Math.random() * (big ? 8 : 4), pal[i % pal.length], { g: 700, w: Math.random() < 0.5 ? 2 : 1 });
      }
    }
    function hurt(u, amt, from, kind) {
      if (!alive(u) || u.inVeh || u.chute) return;
      if (kind) amt *= armourK(u, kind);   // v6 armour
      if (G.obj && G.obj.dmgK) amt *= G.obj.dmgK(u);   // GM: respawn shield
      u.hp -= amt; u.hitT = 0.2; u.wob = 1; u.lastHit = G.time;
      if (u.hp <= 0) kill(u);
    }
    G.hurt = hurt;
    G.armourK = armourK; G.evadeChance = evadeChance; G.crewRateK = crewRateK;
    function killFx(u) {
      if (u.kind === 'figure') {
        brickBurst(u, 10, false);
        spawn('ring', u.data.x, u.data.y, 50, 0, 0, 0, 0.35, 34, '#ffffff');
        puff(u.data.x, u.data.y, 50, '#ffffff', 5);
        sfx('pop');
      } else {
        brickBurst(u, 22, true);
        G._wreck = true; explode(u.data.x, u.data.y, 0, 0, 130, 'none', true, u.alt); G._wreck = false;
        sfx('bigboom');
      }
    }
    function kill(u) {
      u.hp = 0;
      var wasSel = G.selected.indexOf(u) >= 0;
      ev({ k: 'kill', u: u });
      killFx(u);
      if (u.kind !== 'figure') {
        if (u.fly && u.alt > 30 && u.riders.length) bailOut(u);   // v6: airborne helicopter: parachutes
        else G.exit([u], true);
      }
      u.attack = null; u.target = null; u.drive = null; u.board = null; u.vx = u.vy = 0;
      if (wasSel) G.select(G.selected.filter(function (x) { return x !== u; }), true);
      if (G.mode === 'fight' && G.obj && G.obj.onDown) G.obj.onDown(u);   // GM: drop his flag, queue the respawn
      if (G.mode === 'fight') { u.dead = true; dropUnit(u); }
      else u.downT = u.kind === 'vehicle' ? 3 : 2.4;    // setup: rebuilt after a moment, nothing is lost
      changed();
    }
    /* ---- v6 parachutes: riders of a helicopter destroyed in the air float down; untouchable on the way ---- */
    function freeLanding(x, y) {
      for (var k = 0; k < 400; k++) {
        var r = 9 * Math.sqrt(k), a = k * 2.39996, cx = clamp(x + Math.cos(a) * r, 50, WORLD.w - 50), cy = clamp(y + Math.sin(a) * r * 0.8, 50, WORLD.h - 40);
        var ok = true, P = propsNear(G.layout, cx, cy, 60);
        for (var i = 0; i < P.length && ok; i++) { var p = P[i], nx = (cx - p.x) / (24 + p.r + 8), ny = (cy - p.y) / (18 + p.r * 0.8 + 8); if (nx * nx + ny * ny < 1) ok = false; }
        if (ok) return { x: cx, y: cy };
      }
      return { x: x, y: y };
    }
    function bailOut(v) {
      var n = v.riders.length, wasSel = G.selected.indexOf(v) >= 0, wind = (Math.random() - 0.5) * 80;
      v.riders.slice().forEach(function (p, i) {
        p.inVeh = null; delete p.data.in;
        p.data.x = v.data.x; p.data.y = v.data.y;
        p.vx = p.vy = 0; p.target = null; p.board = null; p.attack = null; p.drive = null; p.partyOrder = null;
        p.hp = THROWN_HP; p.hitT = 0.3; p.wob = 1; p.hopT = -1; p.dropT = -1;
        var a = (i / n) * 6.2832 + 0.5, rr = 90 + 35 * (i % 2);   // spread apart so nobody lands stacked
        var dest = freeLanding(v.data.x + Math.cos(a) * rr * 1.2 + wind, v.data.y + Math.sin(a) * rr * 0.8);
        p.chute = { t: 0, dur: 2.5 + Math.random(), h0: v.alt + 50, x0: p.data.x, y0: p.data.y, x1: dest.x, y1: dest.y, ph: Math.random() * 6.28, sel: wasSel };
        p.chuteFade = 0;
      });
      if (G.emit) ev({ k: 'chute', v: v, l: v.riders.map(function (p) { return [p, p.chute.x1, p.chute.y1, p.chute.dur, p.chute.h0]; }) });
      v.riders.length = 0; vehTeam(v);
      sfx('fwump');
    }
    function chuteStep(u, dt) {
      var c = u.chute;
      c.t += dt;
      var f = Math.min(1, c.t / c.dur), sway = REDUCED ? 0 : Math.sin(c.t * 2.4 + c.ph) * 14 * (1 - f);
      var nx = c.x0 + (c.x1 - c.x0) * f + sway, ny = c.y0 + (c.y1 - c.y0) * f;
      u.vx = (nx - u.data.x) / Math.max(dt, 1e-3); u.vy = (ny - u.data.y) / Math.max(dt, 1e-3);
      if (Math.abs(u.vx) > 4) u.data.facing = u.vx > 0 ? 1 : -1;
      if (f >= 1) {   // touchdown
        u.chute = null; u.chuteFade = 0.6; u.vx = u.vy = 0;
        puff(u.data.x, u.data.y, 10, G.terrain.id === 'winter' ? '#ffffff' : '#e6c99a', 6);
        sfx('clunk');
        if (c.sel && G.selected.indexOf(u) < 0) G.select(G.selected.concat([u]), true);
        changed();
      }
    }
    G.bailOut = bailOut;
    function revive(u) {
      u.downT = 0; u.hp = u.maxHp; u.hitT = 0; u.alt = 0;
      if (!REDUCED) u.dropT = 0;
      resolveProps(u);
      sfx('clunk');
    }
    function explode(x, y, dmg, splash, size, team, big, z, kind) {
      if (G.emit && !G._wreck) ev({ k: 'boom', x: x, y: y, sz: size, big: !!big, z: z || 0 });
      spawn('boom', x, y, (z || 0) + 20, 0, 0, 0, big ? 0.7 : 0.5, size, '#ffb02e');
      for (var i = 0; i < (big ? 10 : 6); i++) {
        var a = Math.random() * 6.28, r = Math.random() * size * 0.5;
        spawn('smoke', x + Math.cos(a) * r, y + Math.sin(a) * r * 0.6, (z || 0) + 20 + Math.random() * 30, Math.cos(a) * 40, Math.sin(a) * 30, 40 + Math.random() * 40, 1.2 + Math.random() * 0.8, 16 + Math.random() * 14, 'rgba(70,65,65,');
      }
      for (i = 0; i < 6; i++) { var b = Math.random() * 6.28; spawn('spark', x, y, 20 + (z || 0), Math.cos(b) * 260, Math.sin(b) * 180, 200 + Math.random() * 200, 0.5, 3, '#ffd23f', { g: 600 }); }
      if (!z) G.decals.push({ x: x, y: y, a: Math.random() * 3, k: 3, t: 0, s: size * 0.5 });
      if (splash > 0 && HEAVY[kind] && !(z > 30)) blastProps(x, y, dmg, splash);   // v6: heavy blasts knock terrain down
      if (splash > 0) {
        G.units.forEach(function (o) {
          if (!targetable(o) || (team !== 'none' && !enemies({ team: team }, o))) return;   // never your own team
          if (o.fly && o.alt > 30) return;   // v6: ground blasts never reach a helicopter in the air
          var d = Math.hypot(o.data.x - x, (o.data.y - y) * 1.2) - (o.kind === 'vehicle' ? o.rx * 0.5 : 10);
          if (d < splash) hurt(o, dmg * (1 - 0.5 * Math.max(0, d) / splash), null, kind);
        });
      }
      var s = G.worldToScreen(x, y);
      if (s.x > -100 && s.x < G.W + 100 && s.y > -100 && s.y < G.H + 100 && !REDUCED) G.shake = Math.min(1, G.shake + (big ? 0.8 : 0.45));
      sfx(big ? 'bigboom' : 'boom');
    }
    function muzzleOf(u, ang) {
      if (u.kind === 'vehicle') {
        var A = VA();
        if (u.vtype && A) { var m = A.muzzle(u.vtype, u.yaw, ang, u.alt); return { x: u.data.x + m.x, y: u.data.y + m.y, z: m.z }; }
        return { x: u.data.x + Math.cos(ang) * u.w * 0.4, y: u.data.y + Math.sin(ang) * 30, z: 60 };
      }
      var f = Math.cos(ang) >= 0 ? 1 : -1;
      if (u.secondHandShot) return { x: u.data.x + f * 30 + Math.cos(ang) * 6, y: u.data.y + Math.sin(ang) * 10 + 6, z: 38 + liftOf(u) };   // the other hand
      return { x: u.data.x + f * 44 + Math.cos(ang) * 6, y: u.data.y + Math.sin(ang) * 10, z: 44 + liftOf(u) };
    }
    function fire(u, w, target, kind, from) {
      u.shotsFired = (u.shotsFired || 0) + 1;
      var src = from || u;
      var ang;
      if (target) ang = Math.atan2(target.data.y - src.data.y, target.data.x - src.data.x);
      else if (u.kind === 'vehicle' && !from) ang = u.aim;
      else ang = src.data.facing === -1 ? Math.PI : 0;
      if (!from && u.kind === 'figure') { u.data.facing = Math.cos(ang) >= 0 ? 1 : -1; u.aimHold = 0.5; u.kick = 1; }
      if (u.kind === 'vehicle' && !from) { u.recoil = 1; u.flashT = 0.08; }
      var m = from ? { x: src.data.x + Math.cos(ang) * src.rx * 0.6, y: src.data.y + Math.sin(ang) * src.ry * 0.6, z: 70 + (src.alt || 0) } : muzzleOf(u, ang);
      if (target && !w.melee) ang = Math.atan2(target.data.y - m.y, target.data.x - m.x);   // v6: aim from the muzzle (a helicopter's gun sits far forward)
      sfx('pew', { kind: kind });
      if (G.emit) ev({ k: 'shot', u: u, from: from || null, kind: kind, tx: target ? target.data.x : m.x + Math.cos(ang) * rangeOf(w), ty: target ? target.data.y : m.y + Math.sin(ang) * rangeOf(w), h2: !!u.secondHandShot });
      if (w.melee) {
        spawn(kind === 'knife' ? 'swipe' : 'bump', m.x, m.y, 44, 0, 0, 0, kind === 'knife' ? 0.28 : 0.18, kind === 'knife' ? 46 : 16, '#ffffff', { a: ang });
        if (G.netRole === 'guest') return;   // MP: guests only draw
        if (target && !(target.fly && target.alt > 30) && Math.hypot(target.data.x - src.data.x, target.data.y - src.data.y) < rangeOf(w) + (target.kind === 'vehicle' ? target.rx : 30)) hurt(target, w.dmg, u, kind);   // never misses, cover does not matter
        return;
      }
      spawn('flash', m.x, m.y, m.z, 0, 0, 0, 0.07, kind === 'cannon' || kind === 'bazooka' ? 26 : kind === 'sniper' ? 16 : 11, '#fff3a0', { a: ang });
      if (w.shells) spawn('shell', m.x, m.y, m.z, -Math.cos(ang) * 60 + (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40, 160, 0.6, 3, '#e0b04a', { g: 700 });
      if (kind === 'cannon' || kind === 'bazooka') { for (var i = 0; i < 3; i++) spawn('smoke', m.x, m.y, m.z, Math.cos(ang) * 60, Math.sin(ang) * 40, 20, 0.7, 10, 'rgba(200,200,205,'); }
      if (G.shots.length >= MAX_SHOTS) return;
      var a2 = ang + (Math.random() - 0.5) * 2 * w.spread;
      var s = shotPool.pop() || {};
      s.x = m.x; s.y = m.y; s.z = m.z; s.px = m.x; s.py = m.y; s.passed = null;   // (pooled shots: forget the helicopter an old shot flew past)
      s.vx = Math.cos(a2) * w.speed; s.vy = Math.sin(a2) * w.speed;
      s.left = rangeOf(w) * 1.12; s.dmg = w.dmg * (u.dmgK || 1); s.splash = w.splash || 0; s.look = w.look; s.kind = kind; s.team = u.team; s.owner = u; s.t = 0; s.trail = 0;
      // lob height toward the target's middle
      var tz = target ? (target.kind === 'vehicle' ? 40 + target.alt : 50) : m.z;
      var dist = target ? Math.max(60, Math.hypot(target.data.x - m.x, target.data.y - m.y)) : 400;
      s.vz = (tz - m.z) * w.speed / dist;
      s.vis = G.netRole === 'guest';   // MP: a guest's copy of the host's shot: flies to the reported point, hurts nobody
      if (s.vis && target) s.left = Math.hypot(target.data.x - m.x, target.data.y - m.y) + 10;
      G.shots.push(s);
    }
    /** segment (ax,ay)->(bx,by) against an ellipse at (cx,cy) radii rx, ry: returns t or -1 */
    function segEllipse(ax, ay, bx, by, cx, cy, rx, ry) {
      var px = (ax - cx) / rx, py = (ay - cy) / ry, dx = (bx - ax) / rx, dy = (by - ay) / ry;
      var A2 = dx * dx + dy * dy, B = 2 * (px * dx + py * dy), C2 = px * px + py * py - 1;
      if (C2 <= 0) return 0;
      var disc = B * B - 4 * A2 * C2;
      if (disc < 0 || A2 < 1e-9) return -1;
      var t = (-B - Math.sqrt(disc)) / (2 * A2);
      return t >= 0 && t <= 1 ? t : -1;
    }
    function shotsStep(dt) {
      var P, U = G.units;
      for (var i = G.shots.length - 1; i >= 0; i--) {
        var s = G.shots[i];
        s.t += dt;
        s.px = s.x; s.py = s.y;
        var stepX = s.vx * dt, stepY = s.vy * dt;
        var nx = s.x + stepX, ny = s.y + stepY, hitT = 2, hitU = null, hitProp = null, j;
        for (j = 0; j < U.length && !s.vis; j++) {
          var o = U[j];
          if (!targetable(o) || o === s.owner || o === s.passed || !(s.team !== 'none' && o.team !== s.team && !allied(o.team, s.team))) continue;
          var rx = o.kind === 'vehicle' || o.blockade ? o.rx * 0.95 : 20, ry = o.kind === 'vehicle' || o.blockade ? o.ry * 1.2 : 16;
          var dxo = o.data.x - s.x, dyo = o.data.y - s.y;
          if (Math.abs(dxo) > rx + Math.abs(stepX) + 10 || Math.abs(dyo) > ry + Math.abs(stepY) + 10) continue;
          var t = segEllipse(s.x, s.y, nx, ny, o.data.x, o.data.y, rx, ry);
          if (t >= 0 && t < hitT) { hitT = t; hitU = o; }
        }
        if (s.z < 110) {
          P = propsNear(G.layout, s.x + stepX / 2, s.y + stepY / 2, Math.hypot(stepX, stepY) / 2 + 10);
          for (j = 0; j < P.length; j++) {
            var p = P[j];
            if (!BLOCKERS[p.kind]) continue;
            var pr = p.r * 0.75;
            if (Math.abs(p.x - s.x) > pr + Math.abs(stepX) + 4 || Math.abs(p.y - s.y) > pr + Math.abs(stepY) + 4) continue;
            var tp = segEllipse(s.x, s.y, nx, ny, p.x, p.y, pr, pr * 0.8);
            if (tp >= 0 && tp < hitT) { hitT = tp; hitU = null; hitProp = p; }
          }
        }
        if (hitT <= 1 && s.vis) {   // MP guest: a tree or rock stops the drawn shot; the host reports the real outcome
          if (hitProp && !s.splash) { var col0 = G.terrain.pal.leafLight || G.terrain.pal.leaf || '#5a5'; for (j = 0; j < 4; j++) spawn('chip', s.x + stepX * hitT, s.y + stepY * hitT, s.z, (Math.random() - 0.5) * 200, (Math.random() - 0.5) * 140, 80 + Math.random() * 120, 0.6, 4, col0, { g: 500 }); }
          G.shots.splice(i, 1); shotsPoolPut(s);
          continue;
        }
        if (hitT <= 1) {
          var hx = s.x + stepX * hitT, hy = s.y + stepY * hitT;
          if (hitU && Math.random() < evadeChance(hitU, s.kind)) {   // v6: a helicopter in the air is hard to hit: the shot flies on past it
            s.passed = hitU; G.heliMisses = (G.heliMisses || 0) + 1;
            s.x = nx; s.y = ny; s.z += s.vz * dt; s.left -= Math.hypot(stepX, stepY);
            continue;
          }
          if (hitU && hitU.fly && hitU.alt > 30 && s.splash) {   // a direct heavy hit on the helicopter itself
            hurt(hitU, s.dmg, s.owner, s.kind);
            explode(hx, hy, s.dmg, s.splash, s.kind === 'cannon' ? 140 : 100, s.team, false, hitU.alt, s.kind);
          } else if (s.splash) explode(hx, hy, s.dmg, s.splash, s.kind === 'cannon' ? 140 : 100, s.team, s.kind === 'cannon', 0, s.kind);
          else if (hitU) {
            var ak = armourK(hitU, s.kind);
            hurt(hitU, s.dmg, s.owner, s.kind);
            if (G.emit) ev({ k: 'hit', u: hitU, ping: ak < 1, x: hx, y: hy, z: s.z });
            if (ak < 1) {   // bullets bounce off armour: a little ping and a dull tick
              for (j = 0; j < 3; j++) spawn('spark', hx, hy, s.z, (Math.random() - 0.5) * 300, (Math.random() - 0.5) * 200, 80 + Math.random() * 160, 0.18, 2, '#ffffff', { g: 600 });
              spawn('ring', hx, hy, s.z, 0, 0, 0, 0.15, 10, '#ffffff');
              G.pings = (G.pings || 0) + 1;
              sfx('ping');
            } else {
              for (j = 0; j < 4; j++) spawn('spark', hx, hy, s.z, (Math.random() - 0.5) * 220, (Math.random() - 0.5) * 160, 60 + Math.random() * 120, 0.25, 2.5, '#fff3a0', { g: 500 });
              sfx('hit');
            }
          } else if (hitProp) {
            var leafy = hitProp.kind === 'pine' || hitProp.kind === 'round' || hitProp.kind === 'bare';
            var col = leafy ? (G.terrain.pal.leafLight || G.terrain.pal.leaf || '#5a5') : (G.terrain.pal.rockLight || '#bbb');
            for (j = 0; j < 5; j++) spawn('chip', hx, hy, s.z, (Math.random() - 0.5) * 200, (Math.random() - 0.5) * 140, 80 + Math.random() * 120, 0.6, 4, col, { g: 500 });
          }
          G.shots.splice(i, 1); shotPool.push(s);
          continue;
        }
        s.x = nx; s.y = ny; s.z += s.vz * dt;
        if (s.look === 'rocket') { s.trail -= dt; if (s.trail <= 0) { s.trail = 0.025; spawn('smoke', s.x, s.y, s.z, 0, 0, 12, 0.6, 6, 'rgba(225,225,230,'); } }
        s.left -= Math.hypot(stepX, stepY);
        if (s.left <= 0 || s.x < -50 || s.x > WORLD.w + 50 || s.y < -50 || s.y > WORLD.h + 50) {
          if (s.splash && !s.vis) explode(s.x, s.y, s.dmg, s.splash, 90, s.team, false, 0, s.kind);
          G.shots.splice(i, 1); shotPool.push(s);
        }
      }
    }
    /** v6: the other hand's weapon: own timer, own range; only at the same target when it is in its range */
    function secondHand(u, tgt, spaceFire, dt) {
      var w2 = WEAPONS[u.weapon2];
      if (!w2) return;
      if (u.cd2 > 0) u.cd2 -= dt;
      if (u.cd2 > 0) return;
      if (w2.melee) {   // v6: a knife in the other hand stabs any enemy soldier right next to us, whatever the gun is shooting at
        var adj = (tgt && tgt.kind === 'figure' && Math.hypot(tgt.data.x - u.data.x, tgt.data.y - u.data.y) < rangeOf(w2) + 30) ? tgt : nearestEnemySoldier(u, rangeOf(w2) + 30);
        if (!adj) return;
        tgt = adj;
      } else if (tgt) {
        var d = Math.hypot(tgt.data.x - u.data.x, tgt.data.y - u.data.y) - (tgt.kind === 'vehicle' ? tgt.rx * 0.6 : 0);
        if (d > rangeOf(w2) + (w2.melee ? 30 : 0)) return;
      } else if (!spaceFire || w2.melee) return;
      u.cd2 = Math.max(-dt, u.cd2 || 0) + 1 / (w2.rate * (u.dual ? DUAL_K : 1)) * (0.9 + Math.random() * 0.2);
      u.secondHandShot = true;
      fire(u, w2, tgt, u.weapon2, null);
      u.secondHandShot = false;
      u.shots2 = (u.shots2 || 0) + 1;
    }
    function nearestEnemySoldier(u, r) {
      var best = null, bd = r;
      for (var i = 0; i < G.units.length; i++) {
        var o = G.units[i];
        if (o.kind !== 'figure' || o.inVeh || !targetable(o) || !enemies(u, o)) continue;
        var d = Math.hypot(o.data.x - u.data.x, o.data.y - u.data.y);
        if (d < bd) { bd = d; best = o; }
      }
      return best;
    }
    function combatSystem(G, dt) {
      var U = G.units, fightOn = G.mode === 'fight' && !G.over, i;
      for (i = 0; i < U.length; i++) {
        var u = U[i];
        if (gone(u) || u.chute) continue;
        if (u.cd > 0) u.cd -= dt;
        if (u.dropT >= 0) continue;
        var spaceFire = (G.firing && G.selected.indexOf(u) >= 0 && controllable(u)) || (!!u.netFire && !u.zzz);
        var w = weaponOf(u);
        if (u.kind === 'vehicle') {
          // v6 crew roles: trucks / boats: everyone but the driver fires their own weapon at full rate;
          // jeep / armoured car / helicopter / photographed: riders beyond driver + gunner do; tank: 3rd is the loader
          var shooters = !u.gun ? u.riders.slice(1) : (u.vtype === 'tank' ? [] : u.riders.slice(2));
          if (shooters.length) {
            shooters.forEach(function (r) {
              if (r.cd > 0) r.cd -= dt;
              var rw = WEAPONS[r.weapon];
              if (!rw || rw.melee || r.cd > 0) return;
              var rr = rangeOf(rw), tg = (u.attack && targetable(u.attack) && Math.hypot(u.attack.data.x - u.data.x, u.attack.data.y - u.data.y) < rr) ? u.attack : nearestEnemy(u, rr);
              if (!(fightOn || spaceFire || (u.attack && tg === u.attack))) return;
              if (!tg && !spaceFire) return;
              r.cd = Math.max(-dt, r.cd) + 1 / rw.rate * (0.85 + Math.random() * 0.3);   // keep the remainder: same rate at any frame rate
              fire(r, rw, tg, r.weapon, u);
            });
          }
          if (!w) continue;
        }
        if (!w) continue;
        var range = rangeOf(w);
        var tgt = null;
        if (u.attack && targetable(u.attack)) {
          var da = Math.hypot(u.attack.data.x - u.data.x, u.attack.data.y - u.data.y) - (u.attack.kind === 'vehicle' ? u.attack.rx * 0.6 : 0);
          if (da <= range) tgt = u.attack;
        }
        if (!tgt && (fightOn || spaceFire)) tgt = nearestEnemy(u, range);
        var propShot = null;
        if (!tgt && u.fireAt && w.splash && Math.hypot(u.fireAt.x - u.data.x, u.fireAt.y - u.data.y) <= range) { propShot = { data: { x: u.fireAt.x, y: u.fireAt.y }, kind: 'prop' }; tgt = propShot; }
        var knife2 = u.weapon2 && WEAPONS[u.weapon2] && WEAPONS[u.weapon2].melee;
        if (knife2 && (fightOn || spaceFire || u.attack)) secondHand(u, tgt, spaceFire, dt);   // v6: the knife hand works on its own
        if (!tgt && !spaceFire) continue;
        if (w.melee && !tgt) { if (u.cd > 0) continue; }
        // vehicles turn the turret first
        if (u.kind === 'vehicle') {
          var want = tgt ? Math.atan2(tgt.data.y - u.data.y, tgt.data.x - u.data.x) : u.aim;
          var diff = Math.atan2(Math.sin(want - u.aim), Math.cos(want - u.aim)), turn = dt * (u.gun === 'cannon' ? 2.4 : 5);
          u.aim += clamp(diff, -turn, turn); u.aiming = true;
          if (Math.abs(diff) > 0.2 && u.vtype !== 'heli') continue;
        }
        if (u.weapon2 && !knife2) secondHand(u, tgt, spaceFire, dt);
        if (u.cd > 0) continue;
        u.cd = Math.max(-dt, u.cd) + 1 / (w.rate * (u.kind === 'vehicle' ? crewRateK(u) : handRateK(u))) * (0.9 + Math.random() * 0.2);
        var nShots = G.shots.length;
        fire(u, w, tgt, u.kind === 'vehicle' ? u.gun : u.weapon, null);
        if (propShot && G.shots.length > nShots) { var ls = G.shots[G.shots.length - 1]; ls.left = Math.hypot(propShot.data.x - ls.x, propShot.data.y - ls.y) + 8; ls.vz = 0; }   // it bursts at the prop
      }
      shotsStep(dt);
      // win check
      if (G.mode === 'fight' && !G.over && !G.noAutoWin && !G.obj) {
        var c = teamCounts(), sides = sidesLeft(c);
        if (sides.length < 2) {
          if (G.winT < 0) G.winT = 0;
          G.winT += dt;
          if (G.winT > 1.3) {
            G.over = true; G.firing = false;
            var winner = sides[0] || (c[G.myTeam] ? G.myTeam : TEAMS.filter(function (t) { return !allied(t, G.myTeam); })[0]);   // nobody left at all: not a win
            sfx(allied(winner, G.myTeam) ? 'jingle' : 'again');
            if (G.onWin) G.onWin(winner);
          }
        } else G.winT = -1;
      }
    }
    function fxStep(dt) {
      for (var i = G.fx.length - 1; i >= 0; i--) {
        var f = G.fx[i];
        f.t += dt;
        if (f.t >= f.life) { G.fx[i] = G.fx[G.fx.length - 1]; G.fx.pop(); fxPool.push(f); continue; }
        f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
        if (f.g) {
          f.vz -= f.g * dt;
          if (f.z < 0) { f.z = 0; f.vz = -f.vz * 0.35; f.vx *= 0.55; f.vy *= 0.55; f.vr *= 0.5; if (Math.abs(f.vz) < 30) { f.vz = 0; f.g = 0; } }
        } else if (f.kind === 'smoke' || f.kind === 'dust' || f.kind === 'puff') { f.vx *= 1 - dt * 1.5; f.vy *= 1 - dt * 1.5; }
        f.r += f.vr * dt;
      }
    }
    function effectsSystem(G, dt) {
      var i;
      for (i = G.decals.length - 1; i >= 0; i--) { var dc = G.decals[i]; dc.t += dt; if (dc.t > (dc.k === 3 ? 14 : dc.k ? 7 : 5)) G.decals.splice(i, 1); }
      for (i = G.markers.length - 1; i >= 0; i--) { G.markers[i].t += dt; if (G.markers[i].t > 0.8) G.markers.splice(i, 1); }
      fxStep(dt);
      if (!REDUCED) stepParticles(dt);
    }
    G.systems.push({ name: 'camera', fn: cameraSystem, always: true });
    G.systems.push({ name: 'sight', fn: sightSystem });
    G.systems.push({ name: 'fog', fn: function (G, dt) { var t0 = performance.now(); fogSystem(G, dt); G.fog.sysMs = (G.fog.sysMs || 0) + performance.now() - t0; }, always: true });
    G.systems.push({ name: 'control', fn: controlSystem, sim: true });
    G.systems.push({ name: 'ai', fn: aiSystem, sim: true });
    G.systems.push({ name: 'steer', fn: steerSystem, sim: true });
    G.systems.push({ name: 'physics', fn: physicsSystem, sim: true });
    G.systems.push({ name: 'anim', fn: animSystem });
    G.systems.push({ name: 'combat', fn: combatSystem, sim: true });
    G.systems.push({ name: 'effects', fn: effectsSystem });
    // GM: objective rules (host / single player) + the objective's own view (clock, HUD; guests too)
    G.obj = null; G.objCfg = null;
    G.systems.push({ name: 'obj', sim: true, fn: function (G2, dt) { if (G.obj && G.mode === 'fight') G.obj.step(dt); } });
    G.systems.push({ name: 'objView', always: true, fn: function (G2, dt) { if (G.obj) G.obj.view(G.paused ? 0 : dt); } });

    /* ---- ambient particles (screen space, follow the camera) ---- */
    function makeParticles() {
      G.particles = [];
      if (REDUCED || !G.terrain) return;
      var P = G.terrain.particles, n = Math.round(G.W * G.H / P.per);
      for (var i = 0; i < n; i++) G.particles.push(newParticle(P.kind, true));
    }
    function newParticle(kind, anywhere) {
      var p = { x: Math.random() * G.W, y: anywhere ? Math.random() * G.H : -8, ph: Math.random() * 6.28, r: 1, v: 0, c: '' };
      if (kind === 'snow') { p.r = 1.2 + Math.random() * 2.6; p.v = 22 + Math.random() * 34; }
      else if (kind === 'dust') { p.r = 1 + Math.random() * 2; p.v = 30 + Math.random() * 60; p.c = Math.random() < 0.5 ? 'rgba(160,110,60,.35)' : 'rgba(255,240,210,.55)'; if (!anywhere) { p.x = -8; p.y = Math.random() * G.H; } }
      else { p.r = 3 + Math.random() * 2.5; p.v = 18 + Math.random() * 22; p.c = ['#e8742f', '#d94d2b', '#f2b134', '#a7c94a'][Math.floor(Math.random() * 4)]; }
      return p;
    }
    function stepParticles(dt) {
      var kind = G.terrain.particles.kind, t = G.time;
      var mx = (G.cam.x - lastCam.x) * G.zoom, my = (G.cam.y - lastCam.y) * G.zoom * TILT;
      lastCam.x = G.cam.x; lastCam.y = G.cam.y;
      for (var i = 0; i < G.particles.length; i++) {
        var p = G.particles[i];
        p.x -= mx * 0.9; p.y -= my * 0.9;
        if (kind === 'snow') { p.y += p.v * dt; p.x += Math.sin(t * 0.9 + p.ph) * 14 * dt; }
        else if (kind === 'dust') { p.x += p.v * dt; p.y += Math.sin(t * 1.7 + p.ph) * 10 * dt; }
        else { p.y += p.v * dt; p.x += Math.sin(t * 1.3 + p.ph) * 34 * dt; }
        if (p.y > G.H + 10 || p.x > G.W + 10 || p.x < -10 || p.y < -12) {
          var q = newParticle(kind, false);
          if (p.x < -10) { q.x = G.W + 8; q.y = Math.random() * G.H; }
          else if (p.y < -12) { q.y = G.H + 8; }
          else if (kind !== 'dust' && p.x > G.W + 10) { q.x = -8; q.y = Math.random() * G.H; }
          G.particles[i] = q;
        }
      }
    }

    /* ---- resize ---- */
    G.resize = function (force) {
      var r = stage.getBoundingClientRect();
      var W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!force && W === G.W && H === G.H && dpr === G.dpr) return;
      var cx = G.cam.x + G.viewW() / 2, cy = G.cam.y + G.viewH() / 2;
      G.W = W; G.H = H; G.dpr = dpr;
      G.baseZoom = clamp(Math.min(H / 500, W / 980), 0.62, 1.15);
      G.zoom = G.baseZoom * zoomF(clamp(G.zoomIdx, G.big ? -FAR_ZOOMS.length : 0, ZOOMS.length - 1));
      G.canvas.width = Math.round(W * dpr); G.canvas.height = Math.round(H * dpr);
      if (!force) G.centerOn(cx, cy);
      G.clampCam();
      makeParticles();
      lastCam.x = G.cam.x; lastCam.y = G.cam.y;
      render();
    };
    function bigGroundS() { return Math.max(0.25, Math.round(clamp(G.zoom * G.dpr, 0.25, 2) * 4) / 4); }
    function getTile(s, i, j, build) {
      var key = s + ':' + i + ':' + j, t = tiles.get(key);
      if (t) { tiles.delete(key); tiles.set(key, t); return t; }   // LRU: most recent last
      if (!build) return null;
      var t0 = performance.now();
      var c = document.createElement('canvas'); c.width = TILE; c.height = TILE;
      try { paintBig(c.getContext('2d'), G.terrain, G.layout, s, s >= 0.5, i * TILE, j * TILE, TILE, TILE); } catch (e) { /* ignore */ }
      tiles.set(key, c);
      while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value);
      var ms = performance.now() - t0; G.tileStats.built++; if (ms > G.tileStats.worstMs) G.tileStats.worstMs = ms;
      tileBudget -= ms;
      return c;
    }
    function drawBigGround(c, W, H, z) {
      if (!overview) {
        overviewS = Math.min(0.2, 1100 / WORLD.w);
        overview = document.createElement('canvas');
        overview.width = Math.ceil(WORLD.w * overviewS); overview.height = Math.ceil((WORLD.h * TILT + CLIFF) * overviewS);
        try { paintBig(overview.getContext('2d'), G.terrain, G.layout, overviewS, false, 0, 0, overview.width, overview.height); } catch (e) { /* ignore */ }
      }
      var ox = -G.cam.x * z, oy = -G.cam.y * TILT * z;
      var k0 = z / overviewS, sx0 = Math.max(0, -ox / k0), sy0 = Math.max(0, -oy / k0), sx1 = Math.min(overview.width, (W - ox) / k0), sy1 = Math.min(overview.height, (H - oy) / k0);
      if (sx1 > sx0 && sy1 > sy0) c.drawImage(overview, sx0, sy0, sx1 - sx0, sy1 - sy0, ox + sx0 * k0, oy + sy0 * k0, (sx1 - sx0) * k0, (sy1 - sy0) * k0);
      var s = bigGroundS(), k = z / s, bw = WORLD.w * s, bh = (WORLD.h * TILT + CLIFF) * s;
      var i0 = Math.max(0, Math.floor(-ox / k / TILE)), i1 = Math.min(Math.ceil(bw / TILE) - 1, Math.floor((W - ox) / k / TILE));
      var j0 = Math.max(0, Math.floor(-oy / k / TILE)), j1 = Math.min(Math.ceil(bh / TILE) - 1, Math.floor((H - oy) / k / TILE));
      tileBudget = 10;   // ms of tile painting per frame at most: no hitch when panning into new ground
      for (var j = j0; j <= j1; j++) for (var i = i0; i <= i1; i++) {
        var t = getTile(s, i, j, tileBudget > 0);
        if (t) c.drawImage(t, Math.round(ox + i * TILE * k), Math.round(oy + j * TILE * k), Math.ceil(TILE * k) + 1, Math.ceil(TILE * k) + 1);
      }
    }
    G.tilesCached = function () { return tiles.size; };
    function ensureGround() {
      if (G.big) return;
      var s = clamp(G.zoom * G.dpr, 0.5, 2);
      var maxPx = 7e6, need = WORLD.w * (WORLD.h * TILT + CLIFF);
      s = Math.min(s, Math.sqrt(maxPx / need));
      s = Math.round(s * 4) / 4 || 0.5;
      if (ground && groundS === s) return;
      var c = document.createElement('canvas');
      c.width = Math.ceil(WORLD.w * s); c.height = Math.ceil((WORLD.h * TILT + CLIFF) * s);
      paintBoard(c.getContext('2d'), G.terrain, G.layout, s, true);
      ground = c; groundS = s;
    }

    /* ---- render ---- */
    var drawList = [];
    function render() {
      if (!G.scene || !G.terrain) return;
      ensureGround();
      var bigMap = G.big;
      var c = G.ctx, z = G.zoom, dpr = G.dpr, W = G.W, H = G.H, T = G.terrain, t = G.time;
      var shx = 0, shy = 0;
      if (G.shake > 0) { shx = Math.sin(t * 90) * G.shake * 5; shy = Math.cos(t * 77) * G.shake * 4; }
      var camX = G.cam.x - shx / z, camY = G.cam.y - shy / (z * TILT);
      var realCam = { x: G.cam.x, y: G.cam.y };
      G.cam.x = camX; G.cam.y = camY;   // shake applies to everything drawn this frame
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = T.void; c.fillRect(0, 0, W, H);
      // ground: copy the visible part of the cached board (big maps: visible tiles only)
      if (bigMap) drawBigGround(c, W, H, z);
      else {
        var ox = -G.cam.x * z, oy = -G.cam.y * TILT * z, k = z / groundS;
        var sx0 = Math.max(0, -ox / k), sy0 = Math.max(0, -oy / k);
        var sx1 = Math.min(ground.width, (W - ox) / k), sy1 = Math.min(ground.height, (H - oy) / k);
        if (sx1 > sx0 && sy1 > sy0) c.drawImage(ground, sx0, sy0, sx1 - sx0, sy1 - sy0, ox + sx0 * k, oy + sy0 * k, (sx1 - sx0) * k, (sy1 - sy0) * k);
      }

      // ground-plane layer (world coords, foreshortened): tracks, markers, shadows, rings
      c.setTransform(dpr * z, 0, 0, dpr * z * TILT, -G.cam.x * dpr * z, -G.cam.y * dpr * z * TILT);
      var i, d;
      var vx0 = G.cam.x - 200, vx1 = G.cam.x + G.viewW() + 200, vy0 = G.cam.y - 100, vy1 = G.cam.y + G.viewH() + 300;
      for (i = 0; i < G.decals.length; i++) {
        d = G.decals[i];
        if (d.x < vx0 || d.x > vx1 || d.y < vy0 || d.y > vy1) continue;
        var life = d.k === 3 ? 14 : d.k ? 7 : 5, al = 1 - d.t / life;
        c.globalAlpha = al * al;
        if (d.k === 3) {   // scorch mark
          c.fillStyle = 'rgba(40,30,25,0.45)'; c.beginPath(); c.ellipse(d.x, d.y, d.s, d.s * 0.8, d.a, 0, 6.2832); c.fill();
          c.fillStyle = 'rgba(40,30,25,0.35)'; c.beginPath(); c.ellipse(d.x + 6, d.y - 4, d.s * 0.55, d.s * 0.4, d.a, 0, 6.2832); c.fill();
          continue;
        }
        c.fillStyle = d.k ? T.tracks.wheel : T.tracks.foot;
        c.beginPath();
        if (d.k === 2) { c.save(); c.translate(d.x, d.y); c.rotate(d.a); c.fillRect(-9, -11, 14, 22); c.restore(); continue; }
        if (d.k) c.ellipse(d.x, d.y, 13, 6, d.a, 0, 6.2832);
        else c.ellipse(d.x, d.y, 6, 4, d.a, 0, 6.2832);
        c.fill();
      }
      c.globalAlpha = 1;
      var fogOn = fogShown();
      if (!fogOn) drawGroundMarks(c, t);   // v9: with fog on they are drawn over the fog
      for (i = 0; i < G.debris.length; i++) {   // v6: stumps, rubble and bits where props were knocked down
        var db = G.debris[i];
        if (db.x < vx0 || db.x > vx1 || db.y < vy0 || db.y > vy1) continue;
        if (db.kind === 'stump') { c.fillStyle = '#5a341d'; c.beginPath(); c.ellipse(db.x, db.y, 16, 13, 0, 0, 6.2832); c.fill(); c.fillStyle = '#c99a62'; c.beginPath(); c.ellipse(db.x, db.y - 2, 11, 8, 0, 0, 6.2832); c.fill(); }
        else if (db.kind === 'rubble') { c.fillStyle = '#8f96a0'; for (var rb = 0; rb < 5; rb++) { c.beginPath(); c.ellipse(db.x + Math.cos(rb * 1.3) * db.r * 0.6, db.y + Math.sin(rb * 1.9) * db.r * 0.4, 9, 6, 0, 0, 6.2832); c.fill(); } }
        else { c.fillStyle = db.col; for (var bb2 = 0; bb2 < 4; bb2++) { c.beginPath(); c.ellipse(db.x + Math.cos(bb2 * 1.7) * db.r * 0.5, db.y + Math.sin(bb2 * 2.3) * db.r * 0.35, 7, 4, bb2, 0, 6.2832); c.fill(); } }
      }
      for (i = 0; i < G.groundFx.length; i++) { try { G.groundFx[i](c, G, t); } catch (e) { /* drawing extras must never stop the game */ } c.globalAlpha = 1; }
      var live = [], hideOn = hidingActive(), fdt = Math.min(0.05, G._lastDt || 0.016);
      for (i = 0; i < G.units.length; i++) {
        var u = G.units[i];
        if (gone(u) || !u.sprite) { u._vc = null; continue; }
        // v6: enemies blue does not see fade out (and in again when spotted, with a little eye-ping)
        var wantV = 1;
        if (hideOn && enemyOfMe(u) && !u.blockade && !u.flagC) wantV = mySees(u) ? 1 : 0;   // GM: a flag carrier is seen by all
        if (u.visA == null) u.visA = wantV;
        if (wantV && u.visA < 0.05 && hideOn && G.time > 0.5) { spawn('ring', u.data.x, u.data.y, 60, 0, 0, 0, 0.5, 46, '#ffc93c'); }
        if (!wantV && u.visA > 0.95 && hideOn) { G.ghosts.push({ x: u.data.x, y: u.data.y, t: G.time }); if (G.ghosts.length > 30) G.ghosts.shift(); }
        u.visA = wantV ? Math.min(1, u.visA + fdt / 0.4) : Math.max(0, u.visA - fdt / 0.4);
        if (u.visA < 0.02) { u._vc = null; continue; }
        if (u.data.x + u.w < vx0 || u.data.x - u.w > vx1 || u.data.y < vy0 || u.data.y - (u.h + u.alt) / TILT > vy1) { u._vc = null; continue; }
        live.push(u);
      }
      c.fillStyle = T.ground.shadow;
      live.forEach(function (u) {
        var lift = liftOf(u), sh = 1 - Math.min(0.6, lift / 260);
        if (u.sprite === PROC) {
          var A = VA(), TT = A.TYPES[u.vtype], L2 = TT.len * sh, W2 = TT.wid * sh, so = 10 + u.alt * 0.25;
          c.save(); c.translate(u.data.x + so, u.data.y + 4 + u.alt * 0.1); c.rotate(u.yaw);
          if (u.fly) { c.globalAlpha = 1 - Math.min(0.5, u.alt / 260); c.beginPath(); c.ellipse(10, 0, L2 * 0.42, W2 * 0.4, 0, 0, 6.2832); c.fill(); c.beginPath(); c.ellipse(-L2 * 0.36, 0, L2 * 0.2, 7, 0, 0, 6.2832); c.fill(); if (u.alt > 30) { c.globalAlpha *= 0.35; c.beginPath(); c.ellipse(0, 0, 150 * sh, 150 * sh, 0, 0, 6.2832); c.fill(); } c.globalAlpha = 1; }
          else { roundRectPath(c, -L2 / 2, -W2 / 2, L2, W2, W2 * 0.3); c.fill(); }
          c.restore();
          return;
        }
        var srx = (u.kind === 'vehicle' ? u.w * 0.48 : 34) * sh, sry = (u.kind === 'vehicle' ? u.ry * 1.25 : 22) * sh;
        c.beginPath(); c.ellipse(u.data.x + 8, u.data.y + 2, srx, sry, 0, 0, 6.2832); c.fill();
      });
      // headlight pools in front of crewed vehicles
      live.forEach(function (u) {
        if (u.sprite !== PROC || !u.riders.length || u.fly) return;
        var A = VA(), TT = A.TYPES[u.vtype], fx = u.data.x + Math.cos(u.yaw) * TT.len * 0.62, fy = u.data.y + Math.sin(u.yaw) * TT.len * 0.62;
        var g = c.createRadialGradient(fx, fy, 0, fx, fy, 70);
        g.addColorStop(0, 'rgba(255,245,170,0.32)'); g.addColorStop(1, 'rgba(255,245,170,0)');
        c.fillStyle = g; c.beginPath(); c.ellipse(fx, fy, 70, 60, 0, 0, 6.2832); c.fill();
      });
      var pulse = REDUCED ? 0 : Math.sin(t * 5) * 0.06;
      G.selected.forEach(function (u) {
        if (gone(u) || !u.sprite) return;
        var pv = u.sprite === PROC;
        var rx = (u.kind === 'vehicle' ? (pv ? u.w * 0.56 : u.w * 0.5) : 42) * (1 + pulse), ry = (u.kind === 'vehicle' ? (pv ? u.ry * 1.6 : u.ry * 1.45) : 30) * (1 + pulse);
        c.beginPath(); c.ellipse(u.data.x, u.data.y, rx, ry, 0, 0, 6.2832);
        c.lineWidth = 12; c.strokeStyle = 'rgba(255,255,255,.9)'; c.stroke();
        c.lineWidth = 6.5; c.strokeStyle = TEAM_COLOR[u.team] || TEAM_COLOR.none; c.stroke();
      });
      // v6: thin dotted line from each selected boarder to the vehicle it is getting into
      G.selected.forEach(function (u) {
        var bv = u.board;
        if (!bv || gone(u) || gone(bv)) return;
        c.setLineDash([10, 12]); c.lineDashOffset = -t * 30;
        c.beginPath(); c.moveTo(u.data.x, u.data.y); c.lineTo(bv.data.x, bv.data.y);
        c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke();
        c.lineWidth = 2; c.strokeStyle = '#3ecf6e'; c.stroke(); c.setLineDash([]);
      });
      // attack target rings
      var seenAtt = [];
      G.selected.forEach(function (u) { if (u.attack && seenAtt.indexOf(u.attack) < 0 && !gone(u.attack)) seenAtt.push(u.attack); });
      seenAtt.forEach(function (a) {
        c.setLineDash([14, 10]); c.lineDashOffset = -t * 40;
        c.beginPath(); c.ellipse(a.data.x, a.data.y, (a.kind === 'vehicle' ? a.rx * 1.2 : 44), (a.kind === 'vehicle' ? a.ry * 1.4 : 32), 0, 0, 6.2832);
        c.lineWidth = 5; c.strokeStyle = '#ff5a5f'; c.stroke(); c.setLineDash([]);
      });

      // upright sprites, depth-sorted by world y
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawList.length = 0;
      var P = G.layout.props;
      for (i = 0; i < P.length; i++) {
        var p = P[i], ty = PROP_TYPES[p.kind];
        if (ty.hidden) continue;
        if (p.x + ty.w < vx0 || p.x - ty.w > vx1 || p.y < vy0 || p.y - ty.h * 2 > vy1) continue;
        drawList.push(p);
      }
      for (i = 0; i < live.length; i++) drawList.push(live[i]);
      for (i = 0; i < G.extras.length; i++) if (!G.extras[i].hidden) drawList.push(G.extras[i]);
      drawList.sort(function (a, b) { return (a.data ? a.data.y + (a.fly && a.alt > 20 ? 400 : 0) : a.y) - (b.data ? b.data.y + (b.fly && b.alt > 20 ? 400 : 0) : b.y); });
      for (i = 0; i < drawList.length; i++) {
        var o = drawList[i];
        if (o.data) { if (o.visA < 1) { c.globalAlpha = o.visA; drawUnit(c, o, z, t); c.globalAlpha = 1; } else drawUnit(c, o, z, t); }
        else if (o.draw) { try { o.draw(c, G, z, t); } catch (e) { /* ignore */ } }
        else {
          // see-through when it hides a unit standing behind it
          var ty2 = PROP_TYPES[o.kind], ps = G.worldToScreen(o.x, o.y);
          var hw = ty2.w * o.s * z * 0.42, top2 = ps.y - ty2.h * o.s * z * 0.95, hide = false;
          for (var q = 0; q < live.length && !hide; q++) {
            var lu = live[q];
            if (lu.data.y >= o.y || lu.fly) continue;
            var us = G.worldToScreen(lu.data.x, lu.data.y), my = us.y - lu.hitH * z * 0.5;
            if (Math.abs(us.x - ps.x) < hw + lu.hitW * z * 0.25 && my > top2 && my < ps.y) hide = true;
          }
          if (hide) c.globalAlpha = 0.45;
          drawProp(c, o, z, T);
          c.globalAlpha = 1;
        }
      }
      // shots + world effects (over the sprites)
      drawShots(c, z);
      drawFx(c, z);
      // distance haze at the top of the view
      var hz = c.createLinearGradient(0, 0, 0, H * 0.4);
      hz.addColorStop(0, 'rgba(' + T.haze + ',' + T.hazeA + ')'); hz.addColorStop(1, 'rgba(' + T.haze + ',0)');
      c.fillStyle = hz; c.fillRect(0, 0, W, H * 0.4);
      // ambient particles
      if (G.particles.length) drawParticles(c, T, t);
      // v9: fog of war over ground, props and units (its own low-res layer, scaled by the browser); goals, ripples,
      // ghosts, rings, labels and health bars go on a clear layer above it
      if (fogOn) {
        var tf0 = performance.now();
        try { drawFog(t); } catch (e) { /* fog must never stop the game */ }
        c = fogTopCtx(); c.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawFogPins(c, z, t, live);
        c.setTransform(dpr * z, 0, 0, dpr * z * TILT, -G.cam.x * dpr * z, -G.cam.y * dpr * z * TILT);
        drawGroundMarks(c, t);
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        fog.drawMs = (fog.drawMs || 0) + performance.now() - tf0;
      } else fogLayersOff();
      // labels, health bars, rider heads
      var showLabels = G.selected.length <= 4 ? G.selected : G.selected.slice(0, 1);
      var fs = Math.round(clamp(16 * z + 2, 12, 18));
      c.font = '800 ' + fs + 'px Lexend, "Trebuchet MS", sans-serif';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      live.forEach(function (u) {
        var s = G.worldToScreen(u.data.x, u.data.y), top = s.y - (u.hitH + liftOf(u)) * z;
        var showBar = (G.mode === 'fight' && u.team !== 'none') || u.hp < u.maxHp || G.debug;
        if (showBar) {
          var bw = (u.kind === 'vehicle' ? 80 : 54) * clamp(z, 0.6, 1.25), bx = s.x - bw / 2, by = top - 12, fr = clamp(u.hp / u.maxHp, 0, 1);
          c.fillStyle = INK; c.fillRect(bx - 3, by - 3, bw + 6, 12);
          c.fillStyle = '#fff'; c.fillRect(bx, by, bw, 6);
          var fillC = fr > 0.5 ? (TEAM_COLOR[u.team] || '#3ecf6e') : fr > 0.25 ? '#ffd23f' : ((Math.floor(t * 6) % 2) ? '#ff3b30' : '#ff8a3c');
          c.fillStyle = fillC; c.fillRect(bx, by, bw * fr, 6);
          c.fillStyle = TEAM_COLOR[u.team] || '#fff'; c.fillRect(bx - 3, by - 3, 4, 12);
          top -= 16;
        }
        if (u.kind === 'vehicle' && hasBoarders(u)) {   // v6: pulsing "get in" sign while anyone is still boarding
          var pz = clamp(z, 0.6, 1.2) * (1 + (REDUCED ? 0 : Math.sin(t * 6) * 0.1)), gx = s.x, gy = top - 20 * pz;
          c.fillStyle = '#3ecf6e'; c.strokeStyle = INK; c.lineWidth = 3;
          roundRectPath(c, gx - 17 * pz, gy - 15 * pz, 34 * pz, 30 * pz, 9 * pz); c.fill(); c.stroke();
          c.strokeStyle = '#fff'; c.lineWidth = 3 * pz; c.lineCap = 'round'; c.lineJoin = 'round';
          c.beginPath(); c.moveTo(gx + 1 * pz, gy - 8 * pz); c.lineTo(gx + 9 * pz, gy - 8 * pz); c.lineTo(gx + 9 * pz, gy + 8 * pz); c.lineTo(gx + 1 * pz, gy + 8 * pz);
          c.moveTo(gx - 10 * pz, gy); c.lineTo(gx + 4 * pz, gy); c.moveTo(gx, gy - 4 * pz); c.lineTo(gx + 4 * pz, gy); c.lineTo(gx, gy + 4 * pz); c.stroke();
          top -= 34 * pz;
        }
        if (u.kind === 'vehicle' && (u.riders.length || G.selected.indexOf(u) >= 0)) {
          var n = u.seats, rr = clamp(6 * z + 2, 5, 8), gap = rr * 2.4, x0 = s.x - (n - 1) * gap / 2, hy = top - rr - 2;
          for (var k2 = 0; k2 < n; k2++) {
            var rider = u.riders[k2];
            c.beginPath(); c.arc(x0 + k2 * gap, hy, rr, 0, 6.2832);
            if (rider) {
              var px2 = x0 + k2 * gap;
              c.fillStyle = '#ffd23f'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = TEAM_COLOR[rider.team] || INK; c.stroke();
              c.strokeStyle = INK; c.lineWidth = 1.6;
              if (k2 === 0) {   // v6: driver = steering wheel
                c.beginPath(); c.arc(px2, hy, rr * 0.55, 0, 6.2832); c.moveTo(px2 - rr * 0.55, hy); c.lineTo(px2 + rr * 0.55, hy); c.moveTo(px2, hy); c.lineTo(px2, hy + rr * 0.55); c.stroke();
              } else if (k2 === 1 && u.gun) {   // gunner = crosshair
                c.beginPath(); c.arc(px2, hy, rr * 0.4, 0, 6.2832); c.moveTo(px2 - rr * 0.75, hy); c.lineTo(px2 + rr * 0.75, hy); c.moveTo(px2, hy - rr * 0.75); c.lineTo(px2, hy + rr * 0.75); c.stroke();
              } else { c.fillStyle = INK; c.beginPath(); c.arc(px2, hy, rr * 0.25, 0, 6.2832); c.fill(); }
            } else { c.fillStyle = 'rgba(255,255,255,.35)'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(29,27,44,.6)'; c.stroke(); }
          }
          top -= rr * 2 + 6;
        }
        if (u.zzz) {   // MP: his player dropped out: the units hold and defend themselves for a while
          var zz = clamp(z, 0.6, 1.2), zx = s.x + 22 * zz, zy = top - 18 * zz;
          c.fillStyle = '#fff'; c.strokeStyle = INK; c.lineWidth = 3; roundRectPath(c, zx - 22 * zz, zy - 13 * zz, 44 * zz, 26 * zz, 12 * zz); c.fill(); c.stroke();
          c.fillStyle = '#33408f'; c.font = '800 ' + Math.round(15 * zz) + 'px Lexend, sans-serif'; c.fillText('zzz', zx, zy + 1);
          c.font = '800 ' + fs + 'px Lexend, "Trebuchet MS", sans-serif';
          top -= 30 * zz;
        }
        if (showLabels.indexOf(u) >= 0) {
          var name = unitName(u);
          if (!name) return;
          var tw = c.measureText(name).width + 22, th = fs + 10, lx = s.x - tw / 2, ly = top - th - 8;
          c.fillStyle = INK; roundRectPath(c, lx, ly + 3, tw, th, th / 2); c.fill();
          c.fillStyle = '#fff'; roundRectPath(c, lx, ly, tw, th, th / 2); c.fill();
          c.lineWidth = 2.5; c.strokeStyle = TEAM_COLOR[u.team] && u.team !== 'none' ? TEAM_COLOR[u.team] : INK; c.stroke();
          c.fillStyle = INK; c.fillText(name, s.x, ly + th / 2 + 1);
        }
      });
      // v6: drag-to-order: light dotted line from the group centre to the pointer
      if (G.dragLine && G.selected.length) {
        var gc = selCentre();
        if (gc) {
          var g0 = G.worldToScreen(gc.x, gc.y);
          c.setLineDash([8, 10]); c.lineCap = 'round';
          c.beginPath(); c.moveTo(g0.x, g0.y); c.lineTo(G.dragLine.x, G.dragLine.y);
          c.lineWidth = 6; c.strokeStyle = 'rgba(29,27,44,.35)'; c.stroke();
          c.lineWidth = 3; c.strokeStyle = 'rgba(255,255,255,.95)'; c.stroke(); c.setLineDash([]);
          c.beginPath(); c.arc(G.dragLine.x, G.dragLine.y, 9, 0, 6.2832); c.fillStyle = '#ffc93c'; c.fill(); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
        }
      }
      // selection box
      if (G.box) {
        var bx0 = Math.min(G.box.x0, G.box.x1), by0 = Math.min(G.box.y0, G.box.y1), bw2 = Math.abs(G.box.x1 - G.box.x0), bh2 = Math.abs(G.box.y1 - G.box.y0);
        c.fillStyle = 'rgba(255,255,255,0.16)'; c.fillRect(bx0, by0, bw2, bh2);
        c.lineWidth = 3; c.strokeStyle = INK; c.strokeRect(bx0, by0, bw2, bh2);
        c.setLineDash([10, 7]); c.lineWidth = 2; c.strokeStyle = '#fff'; c.strokeRect(bx0, by0, bw2, bh2); c.setLineDash([]);
      }
      G.cam.x = realCam.x; G.cam.y = realCam.y;
    }
    /* ---- v9 fog drawing: the small fog texture is drawn world-aligned into a low-res layer, eroded by a slowly
     * drifting cloud pattern (soft moving edges), coloured with a terrain-tinted cloud pattern, then laid over. */
    var fogCan = null, fogCtx = null, fogPatA = null, fogPatB = null, fogPatKey = '';
    function fogNoise(sz, seed) {
      var rng = mulberry(seed >>> 0), out = new Float32Array(sz * sz), lat, x, y, o;
      var octs = [[4, 0.46], [8, 0.27], [16, 0.17], [32, 0.1]];
      for (o = 0; o < octs.length; o++) {
        var g = octs[o][0], wgt = octs[o][1], cell = sz / g;
        lat = new Float32Array(g * g);
        for (x = 0; x < g * g; x++) lat[x] = rng();
        for (y = 0; y < sz; y++) {
          var fy = y / cell, y0 = Math.floor(fy), ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
          var r0 = (y0 % g) * g, r1 = ((y0 + 1) % g) * g;
          for (x = 0; x < sz; x++) {
            var fx = x / cell, x0 = Math.floor(fx), tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
            var c0 = x0 % g, c1 = (x0 + 1) % g;
            var a = lat[r0 + c0] + (lat[r0 + c1] - lat[r0 + c0]) * tx, b = lat[r1 + c0] + (lat[r1 + c1] - lat[r1 + c0]) * tx;
            out[y * sz + x] += (a + (b - a) * ty) * wgt;
          }
        }
      }
      var mn = 1e9, mx = -1e9;
      for (x = 0; x < out.length; x++) { if (out[x] < mn) mn = out[x]; if (out[x] > mx) mx = out[x]; }
      for (x = 0; x < out.length; x++) out[x] = (out[x] - mn) / ((mx - mn) || 1);
      return out;
    }
    function fogPatterns() {
      var key = G.terrain ? G.terrain.id : '';
      if (fogPatKey === key && fogPatA) return;
      fogPatKey = key;
      var S = 128, nA = fogNoise(S, 9173), nB = fogNoise(S, 4421), tint = fogTint(), k;
      function canvasOf(fill) {
        var cv = document.createElement('canvas'); cv.width = S; cv.height = S;
        var x = cv.getContext('2d'), im = x.createImageData(S, S), D = im.data;
        for (k = 0; k < S * S; k++) fill(D, k * 4, k);
        x.putImageData(im, 0, 0);
        return cv;
      }
      var cA = canvasOf(function (D, p, k2) {   // erosion mask: soft holes in the cloud
        var v = clamp((nA[k2] - 0.38) / 0.42, 0, 1); v = v * v * (3 - 2 * v);
        D[p] = 0; D[p + 1] = 0; D[p + 2] = 0; D[p + 3] = v * 255;
      });
      var cB = canvasOf(function (D, p, k2) {   // cloud colour: shade -> tint -> bright tops
        var v = nB[k2], lo = tint[2], mid = tint[0], hi = tint[1], f, a, b;
        if (v < 0.5) { f = v / 0.5; a = lo; b = mid; } else { f = (v - 0.5) / 0.5; a = mid; b = hi; }
        f = f * f * (3 - 2 * f);
        D[p] = a[0] + (b[0] - a[0]) * f; D[p + 1] = a[1] + (b[1] - a[1]) * f; D[p + 2] = a[2] + (b[2] - a[2]) * f; D[p + 3] = 255;
      });
      fogCan = fogCan || document.createElement('canvas');
      fogCtx = fogCtx || fogCan.getContext('2d');
      fogPatA = fogCtx.createPattern(cA, 'repeat'); fogPatB = fogCtx.createPattern(cB, 'repeat');
      if (!fogPatA || !fogPatA.setTransform || typeof DOMMatrix === 'undefined') { fogPatA = null; fogPatB = null; }
    }
    var fogTop = null, fogTopC = null, fogLayersOn = false;
    function fogLayers() {
      if (fogCan && fogCan.parentNode) return;
      fogPatterns();
      fogCan.className = 'fog-layer'; fogCan.setAttribute('aria-hidden', 'true');
      fogTop = document.createElement('canvas'); fogTop.className = 'fog-top'; fogTop.setAttribute('aria-hidden', 'true');
      fogTopC = fogTop.getContext('2d');
      G.canvas.parentNode.insertBefore(fogCan, G.canvas.nextSibling);
      G.canvas.parentNode.insertBefore(fogTop, fogCan.nextSibling);
    }
    function fogLayersOff() {
      if (!fogLayersOn) return;
      fogLayersOn = false;
      fogCan.style.display = 'none'; fogTop.style.display = 'none';
    }
    function fogTopCtx() {
      var w = Math.round(G.W * G.dpr), hh = Math.round(G.H * G.dpr);
      if (fogTop.width !== w || fogTop.height !== hh) { fogTop.width = w; fogTop.height = hh; }
      else { fogTopC.setTransform(1, 0, 0, 1, 0, 0); fogTopC.clearRect(0, 0, w, hh); }
      return fogTopC;
    }
    G.fogLayer = function () { return fogCan; };
    function drawFog(t) {
      fogTexture();
      fogLayers();
      if (!fogLayersOn) { fogLayersOn = true; fogCan.style.display = ''; fogTop.style.display = ''; }
      var W = G.W, H = G.H, z = G.zoom;
      var q = clamp(Math.sqrt(52000 / (W * H)), 0.15, 0.5);   // fog layer resolution: it is soft, the browser scales it up
      var fw = Math.max(1, Math.round(W * q)), fh = Math.max(1, Math.round(H * q));
      fogPatterns();
      if (fogCan.width !== fw || fogCan.height !== fh) { fogCan.width = fw; fogCan.height = fh; }
      q = fw / W; var qy = fh / H;
      var x = fogCtx;
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
      x.clearRect(0, 0, fw, fh);
      x.imageSmoothingEnabled = true;
      var kx = z * q, ky = z * TILT * qy, ox = -G.cam.x * kx, oy = -G.cam.y * ky;
      var mw = fog.gw * FOG_C * kx, mh = fog.gh * FOG_C * ky;
      x.drawImage(fog.tex, ox, oy, mw, mh);
      x.drawImage(fog.tex, 0, fog.gh - 1, fog.gw, 1, ox, oy + WORLD.h * ky, mw, CLIFF * z * qy + 2);   // the board's front face
      var up = 320 * ky, side = 120 * kx;   // tree tops and edge props that stick out past the board
      x.drawImage(fog.tex, 0, 0, fog.gw, 1, ox, oy - up, mw, up + 1);
      x.drawImage(fog.tex, 0, 0, 1, fog.gh, ox - side, oy, side + 1, mh);
      x.drawImage(fog.tex, fog.gw - 1, 0, 1, fog.gh, ox + WORLD.w * kx - 1, oy, side + 1, mh);
      if (fogPatA) {
        var dr = REDUCED ? 0 : t, PA = 900 / 128, PB = 1400 / 128;
        fogPatA.setTransform(new DOMMatrix([PA * kx, 0, 0, PA * ky, ox + dr * 11 * kx, oy + dr * 5 * ky]));
        x.globalCompositeOperation = 'destination-out'; x.globalAlpha = 0.24; x.fillStyle = fogPatA; x.fillRect(0, 0, fw, fh);
        fogPatB.setTransform(new DOMMatrix([PB * kx, 0, 0, PB * ky, ox - dr * 7 * kx, oy + dr * 3 * ky]));
        x.globalCompositeOperation = 'source-atop'; x.globalAlpha = 1; x.fillStyle = fogPatB; x.fillRect(0, 0, fw, fh);
        x.globalCompositeOperation = 'source-over';
      }
      G.fogDrawn = (G.fogDrawn || 0) + 1;
    }
    /** mission goals (flag, crates, captive, stranded, roadblock, the given vehicle) show through the fog */
    function drawFogPins(c, z, t, live) {
      var i, a;
      for (i = 0; i < G.extras.length; i++) {
        var e = G.extras[i];
        if (e.hidden || !(e.pin || e.pinAll)) continue;
        a = e.pinAll ? 1 : Math.min(1, fog.alphaAt(e.x, e.y) * 1.2);
        if (a < 0.04) continue;
        c.globalAlpha = a; if (!e.pinAll) G.fogPins = (G.fogPins || 0) + 1;
        try { e.draw(c, G, z, t); } catch (er) { /* ignore */ }
        c.globalAlpha = 1;
      }
      for (i = 0; i < live.length; i++) {
        var u = live[i];
        if (!(u.locked || u.blockade || u.role === 'given' || u.flagC)) continue;
        a = u.flagC ? 1 : Math.min(1, fog.alphaAt(u.data.x, u.data.y) * 1.2) * (u.visA == null ? 1 : u.visA);
        if (a < 0.04) continue;
        c.globalAlpha = a; drawUnit(c, u, z, t); c.globalAlpha = 1; G.fogPins = (G.fogPins || 0) + 1;
      }
    }
    /** order ripples, last-seen ghosts, sight + weapon rings (ground-plane transform) */
    function drawGroundMarks(c, t) {
      var i;
      // v10: where the selected units are going next: a dashed line to each queued waypoint, a dot on each
      if (G.mode === 'fight') G.selected.forEach(function (u) {
        if (!u.target || !u.target.wp || !u.queue || !u.queue.length || !G.alive(u)) return;
        c.save(); c.globalAlpha = 0.75; c.lineWidth = 3; c.strokeStyle = '#ffc93c'; c.setLineDash([10, 9]);
        c.beginPath(); c.moveTo(u.target.x, u.target.y); u.queue.forEach(function (q) { c.lineTo(q.x, q.y); }); c.stroke();
        c.setLineDash([]); c.fillStyle = '#ffc93c'; c.strokeStyle = '#1d1b2c'; c.lineWidth = 2;
        [u.target].concat(u.queue).forEach(function (q) { c.beginPath(); c.ellipse(q.x, q.y, 7, 7, 0, 0, 6.2832); c.fill(); c.stroke(); });
        c.restore();
      });
      G.markers.forEach(function (m) {
        var p = m.t / 0.8, col = m.att ? '#ff5a5f' : m.inn ? '#3ecf6e' : '#ffc93c';
        for (var r = 0; r < 2; r++) {
          var q = clamp(p * 1.4 - r * 0.3, 0, 1);
          if (q <= 0 || q >= 1) continue;
          c.globalAlpha = 1 - q;
          c.lineWidth = 6; c.strokeStyle = '#fff';
          c.beginPath(); c.ellipse(m.x, m.y, 12 + q * 55, 12 + q * 55, 0, 0, 6.2832); c.stroke();
          c.lineWidth = 3; c.strokeStyle = col; c.stroke();
        }
        c.globalAlpha = 1 - p;
        c.fillStyle = col; c.beginPath(); c.ellipse(m.x, m.y, 9, 9, 0, 0, 6.2832); c.fill();
      });
      c.globalAlpha = 1;
      // v6: faint "last seen here" ghosts
      for (i = G.ghosts.length - 1; i >= 0; i--) {
        var gh = G.ghosts[i], ga = 1 - (G.time - gh.t) / 4;
        if (ga <= 0) { G.ghosts.splice(i, 1); continue; }
        c.globalAlpha = ga * 0.6; c.setLineDash([8, 8]); c.lineWidth = 4; c.strokeStyle = '#ff5a5f';
        c.beginPath(); c.ellipse(gh.x, gh.y, 34, 28, 0, 0, 6.2832); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
      }
      // v6: one of his units selected: sight ring (dotted) + weapon range ring(s)
      G.ringsDrawn = 0;
      if (G.selected.length === 1) {
        var su = G.selected[0], sv = su.inVeh || su;
        if (!gone(sv) && (mine(su) || (!G.mission && !G.online && G.mode !== 'fight')) && su.team !== 'none' && !su.blockade) {
          c.lineWidth = 3; c.setLineDash([12, 14]); c.strokeStyle = 'rgba(255,255,255,.55)';
          var sr = sightOf(su); c.beginPath(); c.ellipse(sv.data.x, sv.data.y, sr, sr, 0, 0, 6.2832); c.stroke(); c.setLineDash([]); G.ringsDrawn++;
          var wl = [weaponOf(su)]; if (su.weapon2) wl.push(WEAPONS[su.weapon2]);
          wl.forEach(function (w3) { if (!w3) return; var wr = rangeOf(w3); c.lineWidth = 2.5; c.strokeStyle = rgba(TEAM_COLOR[su.team] || '#ffc93c', 0.55); c.beginPath(); c.ellipse(sv.data.x, sv.data.y, wr, wr, 0, 0, 6.2832); c.stroke(); G.ringsDrawn++; });
        }
      }
    }
    function roundRectPath(c, x, y, w, hh, r) {
      c.beginPath();
      c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arc(x + w - r, y + r, r, -1.5708, 1.5708);
      c.lineTo(x + r, y + hh); c.arc(x + r, y + r, r, 1.5708, 4.7124); c.closePath();
    }
    function liftOf(u) {
      var l = u.alt || 0;
      if (u.chute) { var cf = Math.min(1, u.chute.t / u.chute.dur); l += u.chute.h0 * (1 - cf) * (1 - cf * 0.15); }
      if (u.hopT >= 0) l += Math.sin(Math.PI * u.hopT / HOP_T) * 46;
      if (u.dropT >= 0) l += (1 - u.dropT / DROP_T) * (1 - u.dropT / DROP_T) * 120;
      return l;
    }
    G.liftOf = liftOf;
    function mipOf(im, f) {
      var key = '_mip' + f;
      if (im[key] !== undefined) return im[key];
      try {
        var src = f === 4 ? (mipOf(im, 2) || im) : im, k = f === 4 && src !== im ? 2 : f;
        var m = document.createElement('canvas'); m.width = Math.max(1, Math.round(src.width / k)); m.height = Math.max(1, Math.round(src.height / k));
        var x = m.getContext('2d'); x.imageSmoothingEnabled = true; try { x.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
        x.drawImage(src, 0, 0, m.width, m.height);
        m.f = im.width / m.width;
        im[key] = m;
      } catch (e) { im[key] = null; }
      return im[key];
    }
    function whiteOf(im) {
      if (im._white !== undefined) return im._white;
      try {
        var w = document.createElement('canvas'); w.width = im.width; w.height = im.height;
        var x = w.getContext('2d'); x.drawImage(im, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#fff'; x.fillRect(0, 0, w.width, w.height);
        im._white = w;
      } catch (e) { im._white = null; }
      return im._white;
    }
    function drawUnit(c, u, z, t) {
      var s = G.worldToScreen(u.data.x, u.data.y), lift = liftOf(u), rot = 0, bob = 0;
      if (u.moving && !REDUCED) {
        if (u.kind === 'figure') { rot = Math.sin(u.walkT * 15) * 0.11; bob = Math.abs(Math.sin(u.walkT * 15)) * 4; }
        else if (!u.fly) { bob = Math.sin(t * 26 + u.ph) * 1.6; rot = Math.sin(t * 13 + u.ph) * 0.012; }
      }
      if (u.fly && u.alt > 5 && !REDUCED) bob += Math.sin(t * 2.2 + u.ph) * 4;
      if (u.wob > 0 && !REDUCED) rot += Math.sin(t * 46) * 0.14 * u.wob;
      if (u.sprite === PROC) { drawVehicle(c, u, s, z, t, lift, bob); return; }
      var sc = u.k * z, im = u.sprite;
      var iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
      var ax = u.kind === 'figure' ? im.anchorX : iw / 2, ay = u.kind === 'figure' ? im.anchorY : ih;
      if (u.kind === 'figure' && sc * G.dpr < 0.55 && !(u.hitT > 0)) {   // small on screen: blit a pre-shrunk copy (crisper and cheaper)
        var mip = mipOf(im, sc * G.dpr < 0.28 ? 4 : 2);
        if (mip) { var f = mip.f; sc *= f; im = mip; iw = mip.width; ih = mip.height; ax /= f; ay /= f; }
      }
      c.save();
      c.translate(s.x - (u.kick || 0) * 5 * z * u.data.facing, s.y - (lift + bob) * z);
      if (rot) c.rotate(rot);
      c.scale(sc * u.data.facing, sc);
      c.imageSmoothingQuality = 'high';
      c.drawImage(im, -ax, -ay, iw, ih);
      if (u.hitT > 0) {
        var wh = u.kind === 'figure' ? whiteOf(im) : null;
        if (wh) { c.globalAlpha = Math.min(1, u.hitT / 0.2) * 0.85; c.drawImage(wh, -ax, -ay, iw, ih); c.globalAlpha = 1; }
      }
      c.restore();
      if (u.chute || u.chuteFade > 0) drawCanopy(c, u, s, z, lift, t);
    }
    /** a round canopy in the team colour, panel lines, strings to the shoulders; it collapses on landing */
    function drawCanopy(c, u, s, z, lift, t) {
      var col = TEAM_COLOR[u.team] || '#ffc93c', fade = u.chute ? 1 : u.chuteFade / 0.6, open = u.chute ? Math.min(1, u.chute.t / 0.35) : fade;
      var sway = u.chute && !REDUCED ? Math.sin(u.chute.t * 2.4 + u.chute.ph) * 0.12 : 0;
      var hx = s.x, hy = s.y - (lift + PERSON_H * 0.88) * z, R = 46 * z * (0.3 + 0.7 * open), cy = hy - 58 * z;
      c.save();
      c.globalAlpha = fade;
      c.translate(hx, hy); c.rotate(sway); c.translate(-hx, -hy);
      c.strokeStyle = 'rgba(29,27,44,.75)'; c.lineWidth = Math.max(1, 1.5 * z);
      c.beginPath(); c.moveTo(hx - R * 0.95, cy); c.lineTo(hx - 10 * z, hy + 6 * z); c.moveTo(hx - R * 0.35, cy + 2 * z); c.lineTo(hx - 4 * z, hy + 4 * z);
      c.moveTo(hx + R * 0.35, cy + 2 * z); c.lineTo(hx + 4 * z, hy + 4 * z); c.moveTo(hx + R * 0.95, cy); c.lineTo(hx + 10 * z, hy + 6 * z); c.stroke();
      var flat = u.chute ? 1 : 0.35 + 0.65 * fade;
      c.beginPath(); c.moveTo(hx - R, cy); c.quadraticCurveTo(hx - R, cy - R * 0.95 * flat, hx, cy - R * 0.95 * flat); c.quadraticCurveTo(hx + R, cy - R * 0.95 * flat, hx + R, cy);
      c.quadraticCurveTo(hx + R * 0.66, cy + 7 * z, hx + R * 0.33, cy); c.quadraticCurveTo(hx, cy + 7 * z, hx - R * 0.33, cy); c.quadraticCurveTo(hx - R * 0.66, cy + 7 * z, hx - R, cy); c.closePath();
      c.fillStyle = col; c.fill();
      c.lineWidth = Math.max(1.5, 3 * z); c.strokeStyle = INK; c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.65)'; c.lineWidth = Math.max(1, 2 * z);
      c.beginPath(); c.moveTo(hx, cy - R * 0.95 * flat); c.lineTo(hx - R * 0.33, cy); c.moveTo(hx, cy - R * 0.95 * flat); c.lineTo(hx + R * 0.33, cy); c.stroke();
      c.restore();
    }
    /* 3D vehicles are drawn by VehicleArt into a per-vehicle canvas that is only redrawn when its
     * look changes (moving, aiming, firing, hit, flag flutter at 6 fps): idle vehicles cost a blit. */
    var VSTATE = { x: 0, y: 0, k: 1, yaw: 0, aim: 0, team: 'none', t: 0, roll: 0, rotor: 0, recoil: 0, flash: 0, hit: 0, alt: 0, crew: false, dmg: 0 };
    function drawVehicle(c, u, s, z, t, lift, bob) {
      var A = VA(), T = A.TYPES[u.vtype], dpr = G.dpr;
      var st = VSTATE;
      st.k = z; st.yaw = u.yaw + (u.wob > 0 && !REDUCED ? Math.sin(t * 40) * 0.05 * u.wob : 0); st.aim = u.aim; st.team = u.team;
      st.t = REDUCED ? 0 : Math.floor(t * 6) / 6; st.roll = u.roll; st.rotor = u.rotor; st.recoil = u.recoil; st.flash = u.flashT / 0.08;
      st.hit = u.hitT / 0.2; st.alt = u.alt; st.crew = u.riders.length > 0; st.dmg = 1 - u.hp / u.maxHp;
      var halfW = (Math.max(T.len, u.fly ? 330 : 0) * 0.62 + 70), up = (T.wid * 0.5 * TILT + (T.top + 90) * A.ZK + u.alt * A.ZK + (u.fly ? 30 : 0)), down = T.wid * 0.62 * TILT + 30;
      var wpx = Math.ceil(halfW * 2 * z * dpr), hpx = Math.ceil((up + down) * z * dpr);
      var y0 = s.y - (lift - u.alt + bob) * z;
      if (wpx * hpx > 1600000) {   // very zoomed in: draw live, no big buffers
        u._vc = null;
        st.x = s.x; st.y = y0; A.draw(c, u.vtype, st);
        return;
      }
      var vc = u._vc;
      if (!vc || vc.width !== wpx || vc.height !== hpx) { vc = u._vc = document.createElement('canvas'); vc.width = wpx; vc.height = hpx; vc._hard = ''; }
      // hard = must redraw now; soft = animation (wheels, tracks, turret, rotor, flag) redrawn at most ~30x a second
      var hard = u.vtype + st.team + ':' + Math.round(st.yaw * 12) + ':' + Math.round(st.flash * 4) + ':' + Math.round(st.hit * 5) + ':' + Math.round(st.recoil * 4) + ':' + Math.round(st.alt / 4) + ':' + st.crew + ':' + (st.dmg > 0.5) + ':' + z + ':' + dpr;
      var soft = Math.round(st.yaw * 80) + ':' + Math.round(st.aim * 60) + ':' + Math.round(st.roll / 2) + ':' + Math.round(st.rotor * 10) + ':' + st.t + ':' + Math.round(st.recoil * 8) + ':' + Math.round(st.alt);
      var now = performance.now();
      if (vc._hard !== hard || (vc._soft !== soft && now - (vc._at || 0) > 30)) {
        var x = vc.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, wpx, hpx);
        x.setTransform(dpr, 0, 0, dpr, 0, 0);
        st.x = halfW * z; st.y = up * z;
        A.draw(x, u.vtype, st);
        vc._hard = hard; vc._soft = soft; vc._at = now;
      }
      var dx = Math.round((s.x - halfW * z) * dpr) / dpr, dy = Math.round((y0 - up * z) * dpr) / dpr;
      c.drawImage(vc, dx, dy, wpx / dpr, hpx / dpr);
    }
    function drawProp(c, p, z, T) {
      var sp = propSprite(T, p.kind, p.v), s = G.worldToScreen(p.x, p.y), k = z * p.s / sp.res;
      if (p.flip) {
        c.save(); c.translate(s.x, s.y); c.scale(-k, k); c.drawImage(sp, -sp.ax, -sp.ay); c.restore();
      } else c.drawImage(sp, s.x - sp.ax * k, s.y - sp.ay * k, sp.width * k, sp.height * k);
    }
    function scr(x, y, zz) { var zm = G.zoom; return [(x - G.cam.x) * zm, ((y - G.cam.y) * TILT - zz * 0.8) * zm]; }
    function drawShots(c, z) {
      var S = G.shots;
      c.lineCap = 'round';
      for (var i = 0; i < S.length; i++) {
        var s = S[i], a = scr(s.x, s.y, s.z);
        if (a[0] < -60 || a[0] > G.W + 60 || a[1] < -60 || a[1] > G.H + 60) continue;
        var sp = Math.hypot(s.vx, s.vy) || 1, dx = s.vx / sp, dy = s.vy / sp;
        var len = s.look === 'long' ? 120 : s.look === 'small' ? 26 : s.look === 'rocket' ? 0 : s.look === 'shell' ? 0 : 46;
        if (s.look === 'rocket' || s.look === 'shell') {
          var b = scr(s.x - dx * 22, s.y - dy * 22, s.z);
          c.lineWidth = (s.look === 'shell' ? 10 : 9) * z; c.strokeStyle = INK; c.beginPath(); c.moveTo(b[0], b[1]); c.lineTo(a[0], a[1]); c.stroke();
          c.lineWidth = (s.look === 'shell' ? 6 : 5.5) * z; c.strokeStyle = s.look === 'shell' ? '#ffe07a' : '#6f7d55'; c.stroke();
          c.beginPath(); c.arc(b[0], b[1], 6 * z * (0.8 + Math.random() * 0.5), 0, 6.2832); c.fillStyle = '#ff9a2e'; c.fill();
          continue;
        }
        var e = scr(s.x - dx * len, s.y - dy * len, s.z - s.vz / sp * len);
        var g = c.createLinearGradient(e[0], e[1], a[0], a[1]);
        g.addColorStop(0, 'rgba(255,230,120,0)'); g.addColorStop(1, 'rgba(255,255,230,1)');
        c.lineWidth = (s.look === 'long' ? 5 : s.look === 'small' ? 5 : 6.5) * z + 1.5; c.strokeStyle = 'rgba(255,140,30,.6)';
        c.beginPath(); c.moveTo(e[0], e[1]); c.lineTo(a[0], a[1]); c.stroke();
        c.lineWidth = (s.look === 'long' ? 2 : 2.6) * z + 1; c.strokeStyle = g; c.stroke();
        c.fillStyle = '#fffbe0'; c.beginPath(); c.arc(a[0], a[1], (s.look === 'small' ? 2.2 : 2.8) * z + 0.8, 0, 6.2832); c.fill();
      }
    }
    function drawFx(c, z) {
      var F = G.fx;
      for (var i = 0; i < F.length; i++) {
        var f = F[i], p = scr(f.x, f.y, f.z), q = f.t / f.life;
        if (p[0] < -150 || p[0] > G.W + 150 || p[1] < -150 || p[1] > G.H + 150) continue;
        var S = f.s * z;
        switch (f.kind) {
          case 'smoke': case 'dust': case 'puff':
            c.globalAlpha = (f.kind === 'puff' ? 0.9 : 0.55) * (1 - q);
            c.fillStyle = f.kind === 'puff' ? f.c : f.c + '1)';
            c.beginPath(); c.arc(p[0], p[1], S * (0.6 + q * 1.4), 0, 6.2832); c.fill();
            if (f.kind === 'puff') { c.lineWidth = 2; c.strokeStyle = 'rgba(29,27,44,.35)'; c.stroke(); }
            c.globalAlpha = 1;
            break;
          case 'brick': {
            var fade = q > 0.75 ? 1 - (q - 0.75) / 0.25 : 1;
            c.globalAlpha = fade;
            c.save(); c.translate(p[0], p[1]); c.rotate(f.r);
            var bw = S * (f.w === 2 ? 2 : 1.3), bh = S * 0.8;
            c.fillStyle = f.c; c.fillRect(-bw / 2, -bh / 2, bw, bh);
            c.fillRect(-bw / 2 + bw * 0.12, -bh / 2 - S * 0.3, S * 0.45, S * 0.32);
            if (f.w === 2) c.fillRect(bw / 2 - bw * 0.12 - S * 0.45, -bh / 2 - S * 0.3, S * 0.45, S * 0.32);
            c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(-bw / 2, -bh / 2, bw, bh * 0.3);
            c.lineWidth = Math.max(1, 1.6 * z); c.strokeStyle = INK; c.strokeRect(-bw / 2, -bh / 2, bw, bh);
            c.restore(); c.globalAlpha = 1;
            break;
          }
          case 'chip': case 'spark': case 'shell':
            c.globalAlpha = 1 - q; c.fillStyle = f.c;
            c.fillRect(p[0] - S / 2, p[1] - S / 2, S, S * (f.kind === 'shell' ? 0.5 : 1));
            c.globalAlpha = 1;
            break;
          case 'flash': {
            c.save(); c.translate(p[0], p[1]); c.rotate(Math.atan2(Math.sin(f.a) * TILT, Math.cos(f.a)));
            c.globalAlpha = 1 - q;
            c.fillStyle = '#ffb02e'; c.beginPath();
            c.moveTo(0, -S * 0.5); c.lineTo(S * 1.8, 0); c.lineTo(0, S * 0.5); c.lineTo(S * 0.5, 0); c.closePath(); c.fill();
            c.fillStyle = '#fff6c0'; c.beginPath(); c.arc(S * 0.25, 0, S * 0.45, 0, 6.2832); c.fill();
            c.restore(); c.globalAlpha = 1;
            break;
          }
          case 'boom': {
            var R = S * (0.35 + Math.sqrt(q) * 0.9);
            c.globalAlpha = 1 - q * q;
            c.fillStyle = q < 0.35 ? '#fff3a0' : '#ffb02e';
            c.beginPath();
            for (var k = 0; k < 12; k++) { var aa = k / 12 * 6.2832, rr = R * (k % 2 ? 0.72 : 1); c.lineTo(p[0] + Math.cos(aa) * rr, p[1] + Math.sin(aa) * rr * 0.8); }
            c.closePath(); c.fill(); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
            c.fillStyle = '#ff6a2e'; c.beginPath(); c.arc(p[0], p[1], R * 0.45, 0, 6.2832); c.fill();
            c.lineWidth = 4 * z; c.strokeStyle = 'rgba(255,255,255,' + (1 - q) + ')';
            c.beginPath(); c.ellipse(p[0], p[1] + R * 0.3, R * 1.4 * (0.5 + q), R * 0.6 * (0.5 + q), 0, 0, 6.2832); c.stroke();
            c.globalAlpha = 1;
            break;
          }
          case 'ring':
            c.globalAlpha = 1 - q; c.lineWidth = 4 * z + 1; c.strokeStyle = f.c;
            c.beginPath(); c.ellipse(p[0], p[1], S * (0.4 + q), S * (0.4 + q) * 0.8, 0, 0, 6.2832); c.stroke(); c.globalAlpha = 1;
            break;
          case 'swipe': case 'bump': {
            c.globalAlpha = 1 - q; c.lineWidth = 5 * z; c.strokeStyle = '#ffffff';
            var dir = Math.cos(f.a) >= 0 ? 0 : Math.PI;
            c.beginPath();
            if (f.kind === 'swipe') {   // v6: a clear silver swipe arc with a bright edge
              var a0 = dir - 1.3 + q * 0.8, a1 = dir + 1.3 + q * 0.8;
              c.lineWidth = 9 * z + 2; c.strokeStyle = 'rgba(29,27,44,0.55)'; c.beginPath(); c.arc(p[0], p[1], S, a0, a1); c.stroke();
              c.lineWidth = 6 * z + 1; c.strokeStyle = '#ffffff'; c.beginPath(); c.arc(p[0], p[1], S, a0, a1); c.stroke();
              c.lineWidth = 2 * z + 1; c.strokeStyle = '#bfe8ff'; c.beginPath(); c.arc(p[0], p[1], S * 0.82, a0 + 0.3, a1 - 0.2);
            }
            else { for (var k3 = 0; k3 < 8; k3++) { var b3 = k3 / 8 * 6.2832, r3 = S * (k3 % 2 ? 0.5 : 1) * (0.6 + q); c.lineTo(p[0] + Math.cos(b3) * r3, p[1] + Math.sin(b3) * r3); } c.closePath(); }
            c.stroke(); c.globalAlpha = 1;
            break;
          }
        }
      }
    }
    function drawParticles(c, T, t) {
      var kind = T.particles.kind, i, p;
      if (kind === 'snow') {
        c.fillStyle = 'rgba(255,255,255,0.92)';
        c.beginPath();
        for (i = 0; i < G.particles.length; i++) { p = G.particles[i]; c.moveTo(p.x + p.r, p.y); c.arc(p.x, p.y, p.r, 0, 6.2832); }
        c.fill();
      } else if (kind === 'dust') {
        for (i = 0; i < G.particles.length; i++) { p = G.particles[i]; c.fillStyle = p.c; c.fillRect(p.x, p.y, p.r * 5, p.r); }
      } else {
        for (i = 0; i < G.particles.length; i++) {
          p = G.particles[i];
          c.save(); c.translate(p.x, p.y); c.rotate(t * 2 + p.ph);
          c.fillStyle = p.c; c.beginPath(); c.ellipse(0, 0, p.r * 1.4, p.r * 0.7, 0, 0, 6.2832); c.fill();
          c.restore();
        }
      }
    }

    /* ---- picking ---- */
    G.unitAt = function (sx, sy, pad) {
      // exact hit boxes first; the finger-friendly padding only when nothing is hit exactly
      var exact = unitAtPad(sx, sy, 0);
      return exact || (pad ? unitAtPad(sx, sy, pad) : null);
    };
    function unitAtPad(sx, sy, pad) {
      var best = null, bestY = -1e9;
      G.units.forEach(function (u) {
        if (gone(u) || !u.sprite) return;
        if (enemyOfMe(u) && !u.blockade && hidingActive() && !mySees(u)) return;   // v6: cannot pick what his side does not see
        var s = G.worldToScreen(u.data.x, u.data.y), z = G.zoom;
        var hw = u.hitW * z / 2 + pad, top = s.y - (u.hitH + liftOf(u)) * z - pad;
        var bot = s.y + (u.sprite === PROC ? u.ry * TILT : 8) * z + pad;
        if (u.fly) bot -= u.alt * 0.8 * z;
        var key = u.data.y + (u.fly && u.alt > 20 ? 400 : 0);
        if (u.sprite === PROC && !u.fly && Math.abs(sx - s.x) > hw * 0.45) {
          // 3D vehicles: only the middle (turret / cab) is full height; the ends are hull height
          var TT = VA().TYPES[u.vtype];
          top = s.y - (TT.wid * 0.5 * TILT + TT.top * 0.5 * 0.8 + liftOf(u)) * z - pad;
        }
        if (sx >= s.x - hw && sx <= s.x + hw && sy >= top && sy <= bot && key > bestY) { best = u; bestY = key; }
      });
      return best;
    }
    G.unitsInBox = function (x0, y0, x1, y1) {
      var ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
      return G.units.filter(function (u) {
        if (gone(u) || !u.sprite) return false;
        var s = G.worldToScreen(u.data.x, u.data.y), mid = s.y - (u.hitH * 0.4 + liftOf(u)) * G.zoom;
        return s.x >= ax && s.x <= bx && ((s.y >= ay && s.y <= by) || (mid >= ay && mid <= by));
      });
    };

    /* ---- loop ---- */
    function frame(ts) {
      G.raf = requestAnimationFrame(frame);
      var dt = G.last ? Math.min(0.05, (ts - G.last) / 1000) : 0;
      G._lastDt = dt;
      G.last = ts;
      if (!G.scene) return;
      var t0 = performance.now();
      if (!G.paused) G.time += dt;
      for (var i = 0; i < G.systems.length; i++) {
        var s = G.systems[i];
        if (G.paused && !s.always) continue;
        if (s.sim && G.netRole === 'guest') continue;   // MP: guests run no simulation
        try { s.fn(G, dt); } catch (e) { if (!G._errShown) { G._errShown = true; try { console.warn('system', s.name, e); } catch (er) { /* ignore */ } } }
      }
      if (G.paused) { try { if (window.Sfx) window.Sfx.engine(0); } catch (e) { /* ignore */ } }
      if (G.debugJumps) jumpCheck(dt);
      render();
      var ms = performance.now() - t0, st = G.stats;
      st.frames++; st.ms += ms; st.avg = st.avg ? st.avg * 0.95 + ms * 0.05 : ms; if (ms > st.worst) st.worst = ms;
    }
    /** v6 test hook: records any placed unit whose position changes by more than max speed x dt x 1.5 in a frame
     *  (exceptions: resets, mission deploy drag, tray drop = new unit, getting out of a vehicle). */
    G.jumps = [];
    function jumpCheck(dt) {
      G.units.forEach(function (u) {
        var inV = !!u.inVeh;
        if (gone(u) || G.dragging) { u._jx = null; return; }
        if (u._jx != null && u._jin === inV && dt > 0) {
          var d = Math.hypot(u.data.x - u._jx, u.data.y - u._jy), lim = u.speed * 1.25 * dt * 1.5 + 2;
          if (d > lim && G.jumps.length < 50) G.jumps.push({ uid: u.data.uid, d: Math.round(d), lim: Math.round(lim), x: Math.round(u.data.x), y: Math.round(u.data.y) });
        }
        u._jx = u.data.x; u._jy = u.data.y; u._jin = inV;
      });
    }
    /* MP: engine internals the online adapter (netBattle) needs */
    G._int = { makeRuntime: makeRuntime, dropUnit: dropUnit, linkRiders: linkRiders, fire: fire, explode: explode, killFx: killFx, puff: puff, spawn: spawn,
      brickBurst: brickBurst, destroyProps: destroyProps, shotsStep: shotsStep, keyDir: keyDir, vehTeam: vehTeam, seat: seat, gone: gone, controllable: controllable,
      fogReset: fogReset, liftOf: liftOf, attachSprite: attachSprite, sfx: sfx,
      freeLanding: freeLanding, nearestEnemy: nearestEnemy, rangeOf: rangeOf, weaponOf: weaponOf, teamSees: teamSees, targetable: targetable, sightActive: sightActive, ev: ev };
    G.start = function () { if (!G.raf) { G.last = 0; G.raf = requestAnimationFrame(frame); } };
    G.stop = function () { cancelAnimationFrame(G.raf); G.raf = 0; try { if (window.Sfx) window.Sfx.engine(0); } catch (e) { /* ignore */ } };
    G.render = render;
    return G;
  }

  /* ================================================================
   * GM part A: objective modes - "flags" (capture the flag) and "middle" (hold the middle)
   * One controller per fight (G.obj). Host / single player: it runs the rules (step) and the computer players'
   * brains (ai); a guest only draws the host's state (applyNet) and moves its clock between updates (view).
   * ================================================================ */
  var OBJ = {
    CARRY_K: 0.85, TOUCH: 80, RETURN_T: 20, WIN: 3, MID_R: 220, BASE_R: 190, BASE_R_BIG: 240,
    RESP_FIG: 10, RESP_VEH: 25, SHIELD_T: 5, SHIELD_K: 0.5, OT_MIDDLE: 60,
    // v10 flags: nobody comes back. Inside your own base circle soldiers mend (full in ~8 s) and vehicles are repaired (~16 s)
    HEAL_FIG: 0.125, HEAL_VEH: 0.0625, MEND_AT: 0.4, MEND_REACH: 20,
    CLOCKS: { flags: [5, 8, 12], middle: [3, 5, 8] }, CLOCK_DEF: { flags: 8, middle: 5 }
  };
  var GAME_MODES = ['battle', 'flags', 'middle'];
  var OBJ_CUES = ['taken', 'back', 'point', 'minute', 'next', 'drop', 'hold'];   // (network: cue index)
  var MODE_ART = { battle: ['swords', 'battle'], flags: ['flags', 'flags'], middle: ['pole', 'middle'] };
  function objModeOK(m) { return m === 'flags' || m === 'middle'; }
  function clockOK(mode, min) { return objModeOK(mode) && OBJ.CLOCKS[mode].indexOf(min) >= 0; }
  function mmss(sec) { sec = Math.max(0, Math.ceil(sec - 1e-6)); var m = Math.floor(sec / 60), r = sec % 60; return m + ':' + (r < 10 ? '0' : '') + r; }
  /** bases (one per team: 2 teams west / east, 3 teams round the map = the online start zones) + the middle circle */
  function objSpots(teams, size) {
    var w = size.w, hh = size.h, big = w > 3000, R = big ? OBJ.BASE_R_BIG : OBJ.BASE_R, bases = {};
    var pos = teams.length >= 3 ? [[0.14, 0.28], [0.86, 0.28], [0.5, 0.79]] : [[0.12, 0.5], [0.88, 0.5]];
    teams.slice(0, 3).forEach(function (t, i) { bases[t] = { x: Math.round(pos[i][0] * w), y: Math.round(pos[i][1] * hh), r: R }; });
    return { bases: bases, mid: { x: Math.round(w / 2), y: Math.round(hh / 2 - (teams.length >= 3 ? hh * 0.04 : 0)), r: OBJ.MID_R } };
  }
  /** v10 "hold the middle" fairness: put the circle where every team's walk from its base is the same length, as near the
   *  usual spot as that allows. Small maps: walkers go almost straight (measured), so straight-line distance decides.
   *  Big maps: long trips follow the route finder round water and thick woods, so its route lengths decide.
   *  Depends only on the map (terrain + seed + size) and the bases: the host and every guest work out the same place. */
  function fairMid(L, spots) {
    var teams = Object.keys(spots.bases).sort(), m0 = spots.mid, W = L.W, Hh = L.H, big = W > 3000;
    if (teams.length < 2) return m0;
    var bs = teams.map(function (t) { return spots.bases[t]; }), edge = m0.r + 90;
    function allowed(x, y) {
      if (x < edge || y < edge || x > W - edge || y > Hh - edge) return false;
      for (var k = 0; k < bs.length; k++) if (Math.hypot(x - bs[k].x, y - bs[k].y) < bs[k].r + m0.r + 260) return false;
      return true;
    }
    function spread(fn, x, y) { var lo = 1e9, hi = 0; for (var k = 0; k < bs.length; k++) { var v = fn(bs[k], x, y); if (v < lo) lo = v; if (v > hi) hi = v; } return [hi - lo, hi]; }
    function straight(b, x, y) { return Math.hypot(x - b.x, y - b.y); }
    // 1. straight lines: the spot with equal distances that is nearest the usual one
    var best = null, bsc = 1e18, step = big ? 40 : 20;
    for (var y = edge; y <= Hh - edge; y += step) for (var x = edge; x <= W - edge; x += step) {
      if (!allowed(x, y)) continue;
      var sp = spread(straight, x, y), sc = Math.max(0, sp[0] - step) * 8 + Math.hypot(x - m0.x, y - m0.y) * 0.5;
      if (sc < bsc) { bsc = sc; best = { x: x, y: y }; }
    }
    if (!best) return m0;
    // 2. big maps: compare real routes (bases and the circle are cleared of props, as on the board) round that spot
    if (big) {
      var L2 = Object.assign({}, L, { _nav: null, _navV: null, _grid: null });
      function routeLen(b, x, y) {
        var r = navPath(L2, b.x, b.y, x, y, false);
        if (!r) return straight(b, x, y) * 1.6;
        var len = 0, px = b.x, py = b.y;
        r.forEach(function (q) { len += Math.hypot(q.x - px, q.y - py); px = q.x; py = q.y; });
        return len;
      }
      var c0 = best, b2 = null, s2 = 1e18;
      for (var dy = -3; dy <= 3; dy++) for (var dx = -3; dx <= 3; dx++) {
        var cx = c0.x + dx * 110, cy = c0.y + dy * 110;
        if (!allowed(cx, cy)) continue;
        L2.props = L.props.filter(function (p) {
          if (Math.hypot(p.x - cx, p.y - cy) < m0.r + 70 + p.r) return false;
          for (var k = 0; k < bs.length; k++) if (Math.hypot(p.x - bs[k].x, p.y - bs[k].y) < bs[k].r + 70 + p.r) return false;
          return true;
        });
        L2._nav = null; L2._navV = null;
        var sr = spread(routeLen, cx, cy), sc2 = sr[0] * 6 + Math.hypot(cx - c0.x, cy - c0.y) * 0.5;
        if (sc2 < s2) { s2 = sc2; b2 = { x: cx, y: cy }; }
      }
      if (b2) best = b2;
    }
    return { x: Math.round(best.x), y: Math.round(best.y), r: m0.r };
  }
  /** the props cleared round the bases / middle, and short roads from each spot to the nearest existing road */
  function objLayoutFor(G, spots) {
    var areas = [], roads = [], L = makeLayout(G.terrain, G.scene.seed, sceneSize(G.scene)), pts = roadPoints(L.paths, 30).filter(function (q) { return q.x > 30 && q.y > 30 && q.x < WORLD.w - 30 && q.y < WORLD.h - 30; });
    var list = Object.keys(spots.bases).map(function (k) { return spots.bases[k]; }).concat([spots.mid]);
    list.forEach(function (sp) {
      areas.push({ x: sp.x, y: sp.y, r: sp.r + 70 });
      var best = null, bd = 1e9;
      pts.forEach(function (q) { var d = Math.hypot(q.x - sp.x, q.y - sp.y); if (d < bd) { bd = d; best = q; } });
      if (best && bd > 60 && bd < 2600) {
        var path = [];
        for (var i = 0; i <= 6; i++) path.push({ x: sp.x + (best.x - sp.x) * i / 6, y: sp.y + (best.y - sp.y) * i / 6 });
        roads.push(path);
      }
    });
    return { areas: areas, roads: roads };
  }
  /** set (or clear) the objective of this battlefield: cfg { mode, clock (s), teams, spots } | null. baseClear = the areas
   *  that must stay clear anyway (online start zones). Repaints the board once. */
  function setObjective(G, cfg, baseClear) {
    G.objCfg = cfg && objModeOK(cfg.mode) ? cfg : null;
    if (G.objCfg) {
      if (cfg.mode === 'middle' && !cfg.spots.fair) {   // v10: equal walking routes to the circle for every team
        cfg.spots.fair = true;
        try { cfg.spots.mid = fairMid(makeLayout(G.terrain, G.scene.seed, sceneSize(G.scene)), cfg.spots); } catch (e) { /* keep the usual spot */ }
      }
      var lo = objLayoutFor(G, cfg.spots);
      G._objRoads = lo.roads;
      G.clearAround((baseClear || []).concat(lo.areas));
    } else if (G._objRoads) { G._objRoads = null; G.clearAround(baseClear || null); }
    else if (baseClear) G.clearAround(baseClear);
    if (!G._objDraw) { G._objDraw = true; objDrawing(G); }
  }
  function objHelpers(G) {
    return {
      d: function (u, p) { var a = u.inVeh || u; return Math.hypot(a.data.x - p.x, a.data.y - p.y); },
      ground: function (u) {   // a unit that can hold ground: soldier on foot, crewed ground vehicle, landed helicopter
        if (!G.alive(u) || u.dead || u.inVeh || u.chute || u.blockade || !isTeam(u.team)) return false;
        if (u.kind === 'figure') return true;
        return u.kind === 'vehicle' && u.riders && u.riders.length > 0 && (!u.fly || u.alt < 20);
      }
    };
  }
  /** a received objective state has the right shape and ranges (see O.netState) */
  function objStateOK(st) {
    var I = function (v, lo, hi) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= lo && v <= hi; };
    if (!Array.isArray(st) || st.length !== 8 || (st[0] !== 1 && st[0] !== 2) || !I(st[1], 0, 72000) || !I(st[2], 0, 7)) return false;
    if (!I(st[3], -1, TEAMS.length - 1) || !I(st[4], -1, TEAMS.length - 1) || !I(st[5], -1, TEAMS.length - 1)) return false;
    if (!Array.isArray(st[6]) || st[6].length > TEAMS.length || !Array.isArray(st[7]) || st[7].length > 48) return false;
    for (var i = 0; i < st[6].length; i++) {
      var q = st[6][i];
      if (!Array.isArray(q) || q.length !== 8 || !I(q[0], 0, TEAMS.length - 1) || !I(q[1], 0, 99) || !I(q[2], 0, 2) || !I(q[3], 0, 65535) ||
        !I(q[4], -500, 7000) || !I(q[5], -500, 5000) || !I(q[6], 0, 600) || !I(q[7], 0, 72000)) return false;
    }
    for (i = 0; i < st[7].length; i++) { var r = st[7][i]; if (!Array.isArray(r) || r.length !== 3 || !I(r[0], 0, 65535) || !I(r[1], 0, TEAMS.length - 1) || !I(r[2], 0, 600)) return false; }
    return true;
  }
  function makeObjective(G, cfg, role) {
    var O = { mode: cfg.mode, role: role, teams: cfg.teams.slice(), spots: cfg.spots, total: cfg.clock, left: cfg.clock, ot: false, over: false, winner: null,
      flags: {}, score: {}, held: {}, hold: null, last: null, con: false, resp: [], dirty: true, raiseT: 0, minuteSaid: false, destroyed: false, roleN: {} };
    var I = G._int, H = objHelpers(G), sp = cfg.spots;
    O.teams.forEach(function (t) {
      O.score[t] = 0; O.held[t] = 0;
      var b = sp.bases[t];
      O.flags[t] = { team: t, st: 'home', by: null, x: b ? b.x : 0, y: b ? b.y : 0, ret: 0 };
    });
    // a vehicle comes back at the base of the side it fought for
    G.units.forEach(function (u) {
      if (u.kind !== 'vehicle') return;
      var t = u.riders && u.riders.length ? u.riders[0].team : (isTeam(u.homeTeam) ? u.homeTeam : null);
      if (!t) { var bd = 1e9; Object.keys(sp.bases).forEach(function (k) { var d = H.d(u, sp.bases[k]); if (d < bd) { bd = d; t = k; } }); }
      u.baseTeam = t;
    });
    G.units.forEach(function (u) { u.flagC = null; u.spawnT = null; u.objRole = null; u.mend = false; u.mendPost = null; });
    function setDirty() { O.dirty = true; }
    var CUE_WORD = { taken: 'flag taken', back: 'flag back', point: 'point', minute: 'one minute', next: 'next point wins', drop: '' };
    /** sound + one short spoken cue (host / single player: also sent to the guests) */
    function cue(c, team, quiet) {
      if (role !== 'guest' && !quiet) I.ev({ k: 'obj', c: c, team: team });
      if (O.destroyed) return;
      if (c === 'point') { I.sfx('jingle'); } else if (c === 'taken' || c === 'drop') I.sfx('clunk'); else if (c === 'back') I.sfx('coin'); else if (c === 'hold') I.sfx('tick');
      var w = c === 'hold' ? (team + ' holds') : CUE_WORD[c];
      if (w) say(w);
    }
    O.cue = function (c, team) { cue(c, team, true); if (c === 'hold' && isTeam(team)) { O.raiseT = 0; } };
    function win(team) {
      if (O.over) return;
      O.over = true; O.winner = team; setDirty();
      G.over = true; G.firing = false;
      I.sfx(G.allied(team, G.myTeam) ? 'jingle' : 'again');
      if (G.onWin) G.onWin(team);
    }
    function onFoot(u) { return u.kind === 'figure' && G.alive(u) && !u.dead && !u.inVeh && !u.chute; }
    function inBase(u, t) { var b = sp.bases[t]; return b && H.d(u, b) <= b.r; }
    /* ---- flags ---- */
    function flagsStep(dt) {
      O.teams.forEach(function (t) {
        var f = O.flags[t];
        if (f.st === 'carried') {
          var c = f.by;
          if (!c || c.dead || !G.alive(c) || c.inVeh || G.units.indexOf(c) < 0) { dropFlag(f, c ? c.data.x : f.x, c ? c.data.y : f.y); return; }
          f.x = c.data.x; f.y = c.data.y;
          var ct = c.team;
          if (O.flags[ct] && O.flags[ct].st === 'home' && inBase(c, ct)) {   // a point: only with his own flag at home
            O.score[ct]++; c.flagC = null; f.st = 'home'; f.by = null; var b = sp.bases[t]; f.x = b.x; f.y = b.y; setDirty();
            cue('point', ct);
            if (O.score[ct] >= OBJ.WIN || O.ot) win(ct);
          }
          return;
        }
        if (f.st === 'dropped') {
          f.ret -= dt;
          if (f.ret <= 0) { homeFlag(f); cue('back', t); return; }
        }
        var own = null, foe = null;
        for (var i = 0; i < G.units.length; i++) {
          var u = G.units[i];
          if (!onFoot(u) || Math.hypot(u.data.x - f.x, (u.data.y - f.y) * 1.2) > OBJ.TOUCH) continue;
          if (G.allied(u.team, t)) { if (!own) own = u; }
          else if (isTeam(u.team) && !u.flagC && !foe) foe = u;
        }
        if (f.st === 'dropped' && own) { homeFlag(f); cue('back', t); return; }   // his own side touches it: home at once
        if (foe) { f.st = 'carried'; f.by = foe; foe.flagC = t; foe.hopT = -1; foe.board = null; setDirty(); cue('taken', t); }
      });
    }
    function homeFlag(f) { var b = sp.bases[f.team]; f.st = 'home'; f.by = null; f.x = b.x; f.y = b.y; f.ret = 0; setDirty(); }
    function dropFlag(f, x, y) {
      if (f.by) f.by.flagC = null;
      f.st = 'dropped'; f.by = null; f.x = clamp(x, 40, WORLD.w - 40); f.y = clamp(y, 40, WORLD.h - 30); f.ret = OBJ.RETURN_T; setDirty();
      cue('drop', f.team);
    }
    /* ---- middle ---- */
    function middleStep(dt) {
      var m = sp.mid, inside = [];
      G.units.forEach(function (u) {
        if (!H.ground(u) || Math.hypot(u.data.x - m.x, u.data.y - m.y) > m.r) return;
        if (!inside.some(function (t) { return G.allied(t, u.team); })) inside.push(u.team);
      });
      var hold = inside.length === 1 ? inside[0] : null, con = inside.length > 1;
      if (hold !== O.hold || con !== O.con) setDirty();
      O.hold = hold; O.con = con;
      if (hold) {
        O.held[hold] = (O.held[hold] || 0) + dt;
        if (O.last !== hold) { O.last = hold; O.raiseT = 0; setDirty(); cue('hold', hold); }
      }
    }
    /* ---- clock ---- */
    function clockStep(dt) {
      if (O.mode === 'flags' && O.ot) return;   // "next point wins": no clock
      var was = O.left;
      O.left = Math.max(0, O.left - dt);
      if (O.total > 90 && was > 60 && O.left <= 60 && !O.minuteSaid) { O.minuteSaid = true; cue('minute', null); }
      if (O.left > 0) return;
      if (O.mode === 'flags') {
        var best = -1, lead = [];
        O.teams.forEach(function (t) { if (O.score[t] > best) { best = O.score[t]; lead = [t]; } else if (O.score[t] === best) lead.push(t); });
        if (lead.length === 1) win(lead[0]); else { O.ot = true; setDirty(); cue('next', null); }
        return;
      }
      var bt = -1, ld = [];
      O.teams.forEach(function (t) { var v = Math.round((O.held[t] || 0) * 10); if (v > bt) { bt = v; ld = [t]; } else if (v === bt) ld.push(t); });
      if (ld.length === 1) { win(ld[0]); return; }
      if (O.hold && ld.indexOf(O.hold) >= 0) { win(O.hold); return; }
      O.left = OBJ.OT_MIDDLE; O.total = Math.max(O.total, OBJ.OT_MIDDLE); O.ot = true; O.minuteSaid = true; setDirty(); cue('minute', null);   // one more minute
    }
    /* ---- respawn ---- */
    O.onDown = function (u) {
      if (O.over) return;
      if (u.flagC && O.flags[u.flagC]) dropFlag(O.flags[u.flagC], u.data.x, u.data.y);
      u.flagC = null;
      var t = u.kind === 'vehicle' ? (u.baseTeam || (isTeam(u.homeTeam) ? u.homeTeam : null) || (isTeam(u.team) ? u.team : null)) : u.team;
      if (!t || !sp.bases[t] || u.blockade || u.locked) return;
      if (u.kind === 'vehicle') u.baseTeam = t;
      if (O.mode === 'flags') return;   // v10: capture the flag has no respawn (heal at your base instead)
      if (O.resp.some(function (e) { return e.u === u; })) return;
      O.resp.push({ u: u, team: t, t: u.kind === 'vehicle' ? OBJ.RESP_VEH : OBJ.RESP_FIG });
      setDirty();
    };
    function respawnStep(dt) {
      for (var i = O.resp.length - 1; i >= 0; i--) {
        var e = O.resp[i];
        e.t -= dt;
        if (e.t > 0) continue;
        O.resp.splice(i, 1); setDirty();
        respawn(e.u, e.team);
      }
    }
    function respawn(u, team) {
      if (G.units.indexOf(u) >= 0) return;
      var b = sp.bases[team], a = Math.random() * 6.2832, r = Math.random() * b.r * 0.55;
      var at = I.freeLanding(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r * 0.8);
      u.dead = false; u.hp = u.maxHp; u.downT = 0; u.chute = null; u.chuteFade = 0; u.inVeh = null; u.hitT = 0; u.wob = 0;
      u.attack = null; u.target = null; u.drive = null; u.board = null; u.pending = null; u.partyOrder = null; u.fireAt = null; u.nav = null;
      u.vx = u.vy = 0; u.flagC = null; u.seenBy = null; u.visA = null; u.aiT = 0; u.stuckT = 0; u.netDrive = null; u.netFire = false;
      delete u.data.in;
      u.data.x = at.x; u.data.y = at.y; u.data.facing = at.x < WORLD.w / 2 ? 1 : -1;
      if (u.kind === 'vehicle') { u.riders = []; u.alt = 0; u.homeTeam = team; u.data.team = team; I.vehTeam(u); u.yaw = u.data.facing === -1 ? Math.PI + YAW3 : -YAW3; u.aim = u.yaw; }
      if (G.scene.units.indexOf(u.data) < 0) G.scene.units.push(u.data);
      G.units.push(u);
      G.resolveProps(u);
      u.spawnT = G.time; u.dropT = REDUCED ? -1 : 0; u.hopT = -1;
      I.brickBurst(u, 8, u.kind === 'vehicle');
      I.spawn('ring', u.data.x, u.data.y, 40, 0, 0, 0, 0.45, 60, TEAM_COLOR[team] || '#fff');
      I.sfx('clunk');
      I.ev({ k: 'resp', u: u });
    }
    /* ---- v10 flags: mend / repair inside your own base circle; a side with nobody left is out ---- */
    function healStep(dt) {
      O.healT = (O.healT || 0) + dt;
      var puff = O.healT >= 0.9; if (puff) O.healT = 0;
      G.units.forEach(function (u) {
        if (!G.alive(u) || u.blockade || !(u.hp < u.maxHp)) return;
        var t, at = u;
        if (u.kind === 'vehicle') { t = u.riders && u.riders.length ? u.riders[0].team : null; }   // an empty vehicle belongs to nobody
        else { t = u.team; if (u.inVeh) at = u.inVeh; }
        if (!t || !sp.bases[t] || !inBase(at, t)) return;
        u.hp = Math.min(u.maxHp, u.hp + u.maxHp * (u.kind === 'vehicle' ? OBJ.HEAL_VEH : OBJ.HEAL_FIG) * dt);
        if (puff && !u.inVeh) I.spawn('ring', u.data.x, u.data.y, 18, 0, 0, 0, 0.5, 34, '#4ade80');
      });
    }
    O.healing = function (u) {
      if (!G.alive(u) || !(u.hp < u.maxHp)) return false;
      var t = u.kind === 'vehicle' ? (u.riders && u.riders.length ? u.riders[0].team : null) : u.team;
      return !!t && !!sp.bases[t] && inBase(u.inVeh || u, t);
    };
    function sidesLeft() {
      var left = [];
      G.units.forEach(function (u) {
        if (u.kind === 'vehicle' || !G.alive(u) || !isTeam(u.team) || O.teams.indexOf(u.team) < 0) return;
        if (!left.some(function (t) { return G.allied(t, u.team); })) left.push(u.team);
      });
      return left;
    }
    function lastStandingStep() {
      var left = sidesLeft();
      if (left.length === 1) win(left[0]);
      else if (!left.length && O.teams.length) { var best = O.teams[0]; O.teams.forEach(function (t) { if (O.score[t] > O.score[best]) best = t; }); win(best); }
    }
    O.respawnNow = function () { O.resp.forEach(function (e) { e.t = 0; }); respawnStep(0); };
    O.dmgK = function (u) {
      if (u.spawnT == null || G.time - u.spawnT >= OBJ.SHIELD_T) return 1;
      var t = u.kind === 'vehicle' ? u.baseTeam : u.team;
      return inBase(u, t) ? OBJ.SHIELD_K : 1;
    };
    O.shielded = function (u) { return u.spawnT != null && G.time - u.spawnT < OBJ.SHIELD_T && inBase(u, u.kind === 'vehicle' ? (u.baseTeam || u.team) : u.team); };
    O.step = function (dt) {
      if (O.over || G.over || role === 'guest' || O.destroyed) return;
      respawnStep(dt);
      if (O.mode === 'flags') { flagsStep(dt); if (!O.over) { healStep(dt); lastStandingStep(); } if (!O.over && role !== 'guest') wavesStep(); } else { middleStep(dt); if (!O.over) healStep(dt); }   // v10: mending / repair at your own base in both modes
      if (!O.over) clockStep(dt);
    };
    /* ---- computer players ---- */
    function roleOf(u) {
      if (O.mode === 'flags' && O.ot && u.objRole === 'def') u.objRole = 'att';   // "next point wins": everybody goes for it
      if (u.objRole) return u.objRole;
      if (O.mode === 'middle') u.objRole = (u.kind === 'vehicle' || u.weapon === 'sniper' || u.weapon2 === 'sniper') ? 'sup' : 'in';
      else if (u.kind === 'vehicle') u.objRole = 'att';
      else { var n = O.roleN[u.team] = (O.roleN[u.team] || 0) + 1; u.objRole = n % 2 ? 'att' : 'def'; }   // about half attack, half defend
      return u.objRole;
    }
    /** flags: per team, attackers gather at a rally point and go as a wave (all there, or 15 s), until the wave is gone */
    O.waves = {};
    function waveOf(t) { return O.waves[t] || (O.waves[t] = { go: false, t0: G.time }); }
    function wavesStep() {
      O.teams.forEach(function (t) {
        var w = waveOf(t), b = sp.bases[t], att = G.units.filter(function (u) { return u.team === t && u.objRole === 'att' && !u.flagC && G.alive(u) && !u.dead && !u.inVeh; });
        if (!b) return;
        if (w.go) { if (!att.length || G.time - w.t0 > 70) { w.go = false; w.t0 = G.time; } return; }
        var goal = null;
        O.teams.forEach(function (k) { if (!goal && !G.allied(k, t)) goal = O.flags[k]; });
        if (!goal) return;
        var R = { x: b.x + (goal.x - b.x) * 0.3, y: b.y + (goal.y - b.y) * 0.3 };
        var ready = att.length >= 1 && att.every(function (u) { return Math.hypot(u.data.x - R.x, u.data.y - R.y) < 260; });
        if ((ready && att.length >= 2) || G.time - w.t0 > 15) { w.go = true; w.t0 = G.time; }
      });
    }
    function friendlyCarrier(u, t, maxD) {
      var c = null, cd = maxD;
      O.teams.forEach(function (k) { var f = O.flags[k]; if (f.st === 'carried' && f.by && !f.by.dead && G.allied(f.by.team, t) && f.by !== u) { var d = H.d(u, f.by); if (d < cd) { cd = d; c = f.by; } } });
      return c;
    }
    function near(p, r) { var a = Math.random() * 6.2832, k = Math.random() * r; return { x: clamp(p.x + Math.cos(a) * k, 50, WORLD.w - 50), y: clamp(p.y + Math.sin(a) * k * 0.8, 50, WORLD.h - 40) }; }
    function inRangeOf(u, en) { if (!en) return false; var w = I.weaponOf(u); return Math.hypot(en.data.x - u.data.x, en.data.y - u.data.y) < (I.rangeOf(w) || 200) * 1.05; }
    /** whose vehicle is it: the crew's side, else the side it fought for / was placed for */
    function sideOfVeh(v) {
      if (v.riders && v.riders.length) return v.riders[0].team;
      return v.baseTeam || (isTeam(v.homeTeam) ? v.homeTeam : null) || (isTeam(v.data.team) ? v.data.team : null);
    }
    O.ai = function (u) {
      if (O.over || role === 'guest' || u.hold || u.guard || u.blockade) return false;
      var en = I.nearestEnemy(u), t = u.team, b = sp.bases[t];
      if (!b) return false;
      // v10: a computer soldier near an EMPTY vehicle of his side (one that came back after being destroyed, or was left)
      // gets in and uses it again: up to two crew per vehicle, the nearest soldiers within 800.
      if (u.kind === 'figure' && !u.flagC && !u.inVeh) {
        if (u.board && G.canBoard(u, u.board) && sideOfVeh(u.board) === t) return true;   // already on his way
        var veh = null, vd = 800;
        G.units.forEach(function (v) {
          if (v.kind !== 'vehicle' || sideOfVeh(v) !== t || !G.canBoard(u, v)) return;
          if (v.riders.length + G.boardersOf(v).length >= Math.min(2, v.seats)) return;
          var d0 = H.d(u, { x: v.data.x, y: v.data.y });
          if (d0 < vd) { vd = d0; veh = v; }
        });
        if (veh) { u.board = veh; u.attack = null; u.partyOrder = null; u.drive = null; u.target = { x: veh.data.x, y: veh.data.y }; return true; }
      }
      var r = roleOf(u);
      if (O.mode === 'flags') {
        var mine = O.flags[t];
        if (u.flagC) { u.attack = inRangeOf(u, en) ? en : null; u.target = { x: b.x, y: b.y }; return true; }   // run home
        // v10: badly hurt and close enough to make it home: fall back into the base circle to mend, then go again.
        // "Close enough" = the walk takes no longer than 20 s x his health share (30% health: 6 s away at most).
        // Too far, or "next point wins": he fights on.
        var hpK = u.hp / u.maxHp;
        if (u.mend && (hpK >= 0.9 || O.ot)) u.mend = false;
        else if (!u.mend && hpK < OBJ.MEND_AT && !O.ot) {
          var dHome = Math.max(0, H.d(u, b) - b.r * 0.7);
          if (dHome / Math.max(40, u.speed || 100) <= hpK * OBJ.MEND_REACH) u.mend = true;
        }
        if (u.mend) {
          u.attack = inRangeOf(u, en) ? en : null;
          if (!u.mendPost || Math.hypot(u.mendPost.x - b.x, u.mendPost.y - b.y) > b.r * 0.6) u.mendPost = near(b, b.r * 0.45);
          u.target = Math.hypot(u.mendPost.x - u.data.x, u.mendPost.y - u.data.y) > 60 ? u.mendPost : null;
          return true;
        }
        if (r === 'def' || !O.teams.some(function (k) { return k !== t && !G.allied(k, t) && O.flags[k].st !== 'carried'; })) {
          if (mine && mine.st === 'carried' && mine.by && !mine.by.dead) { u.attack = mine.by; u.target = { x: mine.by.data.x, y: mine.by.data.y }; return true; }   // chase the thief
          if (mine && mine.st === 'dropped' && Math.hypot(mine.x - u.data.x, mine.y - u.data.y) < 800) { u.attack = inRangeOf(u, en) ? en : null; u.target = { x: mine.x, y: mine.y }; return true; }
          if (r === 'def') {
            var home = friendlyCarrier(u, t, 1e9);
            if (home && Math.hypot(home.data.x - b.x, home.data.y - b.y) < 1000) { u.attack = inRangeOf(u, en) ? en : null; u.target = near({ x: home.data.x, y: home.data.y }, 120); return true; }   // meet our carrier coming home
            if (en && Math.hypot(en.data.x - b.x, en.data.y - b.y) < 700) return false;   // an enemy near the flag: fight as usual
            u.attack = inRangeOf(u, en) ? en : null;
            if (!u.objPost || Math.hypot(u.objPost.x - b.x, u.objPost.y - b.y) > b.r + 220) u.objPost = near({ x: b.x + (WORLD.w / 2 - b.x) * 0.12, y: b.y + (WORLD.h / 2 - b.y) * 0.12 }, b.r + 60);
            u.target = Math.hypot(u.objPost.x - u.data.x, u.objPost.y - u.data.y) > 80 ? u.objPost : null;
            return true;
          }
        }
        // attackers: escort a friendly carrier close by, else go for the nearest enemy flag
        var carrier = friendlyCarrier(u, t, 1600);
        if (carrier && u.kind === 'figure' || carrier && Math.random() < 0.5) { u.attack = inRangeOf(u, en) ? en : null; u.target = near({ x: carrier.data.x, y: carrier.data.y }, 110); return true; }
        var goal = null, gd = 1e9;
        O.teams.forEach(function (k) {
          if (G.allied(k, t)) return;
          var f = O.flags[k]; if (f.st === 'carried') return;
          var d = Math.hypot(f.x - u.data.x, f.y - u.data.y); if (d < gd) { gd = d; goal = f; }
        });
        if (!goal) return false;
        // attack in waves: gather at a rally point on his own side, then go together (one at a time they are picked off)
        var wv = waveOf(t), R = { x: b.x + (goal.x - b.x) * 0.3, y: b.y + (goal.y - b.y) * 0.3 };
        if (!wv.go && goal.st === 'home') {
          u.attack = inRangeOf(u, en) ? en : null;
          u.target = Math.hypot(R.x - u.data.x, R.y - u.data.y) > 120 ? near(R, 60) : null;
          return true;
        }
        if (en && inRangeOf(u, en) && gd > 700) return false;   // an enemy in the way far from the flag: fight him as usual; near the flag: rush it
        u.attack = inRangeOf(u, en) ? en : null;
        u.target = u.kind === 'vehicle' ? near({ x: goal.x, y: goal.y }, 180) : { x: goal.x, y: goal.y };
        return true;
      }
      // middle: most units go into the circle and stay; snipers / vehicles cover it from range
      var m = sp.mid;
      if (r === 'sup') {
        var w = I.weaponOf(u), k = Math.min(520, (I.rangeOf(w) || 400) * 0.7), dx = b.x - m.x, dy = b.y - m.y, l = Math.hypot(dx, dy) || 1;
        if (!u.objPost) u.objPost = near({ x: m.x + dx / l * k, y: m.y + dy / l * k }, 80);
        u.attack = inRangeOf(u, en) ? en : null;
        u.target = Math.hypot(u.objPost.x - u.data.x, u.objPost.y - u.data.y) > 70 ? u.objPost : null;
        return true;
      }
      if (!u.objPost || Math.hypot(u.objPost.x - m.x, u.objPost.y - m.y) > m.r * 0.6) u.objPost = near(m, m.r * 0.5);
      u.attack = inRangeOf(u, en) ? en : null;
      u.target = Math.hypot(u.data.x - m.x, u.data.y - m.y) > m.r * 0.75 || Math.hypot(u.objPost.x - u.data.x, u.objPost.y - u.data.y) > 160 ? u.objPost : null;
      return true;
    };
    /* ---- network state (host -> guests): compact arrays, rounded (it rides on the reliable channel)
     * [mode 1 flags | 2 middle, left*10, bits (1 next-point / extra minute, 2 over, 4 contested), winner, holder, last holder,
     *  [[team, captures, flag 0 home | 1 carried | 2 dropped, carrier nid, x, y, return*10, held*10], ...],
     *  [[nid, team, respawn in*10], ...]]   (teams as TEAMS indexes, -1 = none) */
    O.netState = function () {
      var ti = function (t) { return t ? TEAMS.indexOf(t) : -1; };
      var st = [O.mode === 'flags' ? 1 : 2, Math.round(O.left * 10), (O.ot ? 1 : 0) | (O.over ? 2 : 0) | (O.con ? 4 : 0), ti(O.winner), ti(O.hold), ti(O.last), [], []];
      O.teams.forEach(function (t) {
        var f = O.flags[t];
        st[6].push([ti(t), O.score[t] || 0, f.st === 'home' ? 0 : f.st === 'carried' ? 1 : 2, f.by && f.by.nid ? f.by.nid : 0, Math.round(f.x), Math.round(f.y), Math.round(Math.max(0, f.ret) * 10), Math.round((O.held[t] || 0) * 10)]);
      });
      O.resp.slice(0, 48).forEach(function (e) { st[7].push([e.u ? (e.u.nid || 0) : (e.nid || 0), ti(e.team), Math.round(Math.max(0, e.t) * 10)]); });
      return st;
    };
    /** a guest takes the host's state (validated: the host is a peer too) */
    O.applyNet = function (st) {
      if (O.destroyed || !objStateOK(st)) return false;
      var tt = function (i) { return i >= 0 ? TEAMS[i] : null; };
      O.left = st[1] / 10; O.ot = !!(st[2] & 1); O.con = !!(st[2] & 4);
      var last = tt(st[5]);
      if (last && last !== O.last) O.raiseT = 0;
      O.hold = tt(st[4]); O.last = last;
      if (O.total < O.left) O.total = O.left;
      var carriers = {};
      st[6].forEach(function (q) {
        var t = TEAMS[q[0]], f = O.flags[t];
        if (!f) return;
        O.score[t] = q[1]; O.held[t] = q[7] / 10;
        f.st = q[2] === 0 ? 'home' : q[2] === 1 ? 'carried' : 'dropped'; f.x = q[4]; f.y = q[5]; f.ret = q[6] / 10;
        f.by = q[2] === 1 && G.byNid ? (G.byNid[q[3]] || null) : null;
        if (q[2] === 1) carriers[q[3]] = t;
      });
      G.units.forEach(function (u) { u.flagC = u.nid && carriers[u.nid] ? carriers[u.nid] : null; });
      O.resp = st[7].map(function (q) { return { nid: q[0], team: TEAMS[q[1]], t: q[2] / 10 }; });
      if ((st[2] & 2) && !O.over) { O.over = true; O.winner = tt(st[3]); }
      O.got = true;
      return true;
    };
    /* ---- per frame (every role): clock between updates, flag carriers on guests, HUD ---- */
    var hudT = 0;
    O.view = function (dt) {
      if (O.destroyed) return;
      O.raiseT += dt;
      if (role === 'guest' && !O.over && G.mode === 'fight') {
        if (!(O.mode === 'flags' && O.ot)) O.left = Math.max(0, O.left - dt);
        if (O.hold) O.held[O.hold] = (O.held[O.hold] || 0) + dt;
        O.teams.forEach(function (t) { var f = O.flags[t]; if (f.st === 'dropped') f.ret = Math.max(0, f.ret - dt); if (f.st === 'carried' && f.by && !f.by.dead) { f.x = f.by.data.x; f.y = f.by.data.y; } });
        O.resp.forEach(function (e) { e.t = Math.max(0, e.t - dt); });
      }
      hudT -= dt;
      if (hudT <= 0 && O.hud) { hudT = 0.1; O.hud.sync(); }
    };
    O.destroy = function () {
      O.destroyed = true;
      G.units.forEach(function (u) { u.flagC = null; });
      if (O.hud) O.hud.remove();
    };
    if (cfg.hud) O.hud = objHud(G, O, cfg.hud);
    return O;
  }

  /* ---- drawing on the field: bases, the middle circle, flags (stand / dropped / on a carrier's back), the pole, shields ---- */
  function drawFlagShape(c, x, y, H, col, z, t, k) {   // a pole and a waving flag; k = how far up the pole (0..1)
    var wv = REDUCED ? 0 : Math.sin(t * 4 + x * 0.01) * 6 * z, fy = y - H * (k == null ? 1 : k);
    c.lineCap = 'round';
    c.lineWidth = 9 * z; c.strokeStyle = INK; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - H); c.stroke();
    c.lineWidth = 5 * z; c.strokeStyle = '#f4f4f4'; c.stroke();
    c.fillStyle = col; c.beginPath(); c.moveTo(x, fy); c.quadraticCurveTo(x + 36 * z, fy - 6 * z + wv, x + 70 * z, fy + 20 * z + wv); c.quadraticCurveTo(x + 36 * z, fy + 36 * z, x, fy + 44 * z); c.closePath(); c.fill();
    c.lineWidth = 3.5 * z; c.strokeStyle = INK; c.stroke();
    c.fillStyle = INK; c.beginPath(); c.arc(x, y - H, 6 * z, 0, 6.2832); c.fill();
  }
  function objDrawing(G) {
    G.groundFx.push(function (c, G2, t) {
      var cfg = G.objCfg; if (!cfg) return;
      var sp = cfg.spots, O = G.obj;
      c.setLineDash([40, 24]); c.lineDashOffset = REDUCED ? 0 : -t * 30;
      Object.keys(sp.bases).forEach(function (k) {
        var b = sp.bases[k];
        c.beginPath(); c.ellipse(b.x, b.y, b.r, b.r, 0, 0, 6.2832);
        c.fillStyle = rgba(TEAM_COLOR[k], 0.16); c.fill();
        c.lineWidth = 16; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke();
        c.lineWidth = 9; c.strokeStyle = TEAM_COLOR[k]; c.stroke();
      });
      if (cfg.mode === 'middle') {
        var m = sp.mid, holdC = O && O.last ? TEAM_COLOR[O.last] : '#ffc93c';
        c.beginPath(); c.ellipse(m.x, m.y, m.r, m.r, 0, 0, 6.2832);
        c.fillStyle = O && O.con ? 'rgba(255,255,255,0.22)' : rgba(holdC, O && O.hold ? 0.26 : 0.14); c.fill();
        c.lineWidth = 18; c.strokeStyle = 'rgba(255,255,255,.9)'; c.stroke();
        c.lineWidth = 10; c.strokeStyle = O && O.con ? INK : holdC; c.stroke();   // contested: a dark ring (never a team colour)
        c.setLineDash([]);
        c.fillStyle = '#8a6a43'; c.beginPath(); c.ellipse(m.x, m.y + 4, 46, 26, 0, 0, 6.2832); c.fill();   // the little hill under the pole
        c.fillStyle = '#a8845a'; c.beginPath(); c.ellipse(m.x - 4, m.y, 36, 18, 0, 0, 6.2832); c.fill();
      }
      c.setLineDash([]);
      if (O && G.mode === 'fight') {   // shield shimmer round units that just came back
        var tt = G.time;
        G.units.forEach(function (u) {
          if (u.spawnT == null || u.dead || u.inVeh || tt - u.spawnT >= OBJ.SHIELD_T || !O.shielded(u)) return;
          var rx = u.kind === 'vehicle' ? u.rx * 1.25 : 50, ry = u.kind === 'vehicle' ? u.ry * 1.6 : 36, ph = REDUCED ? 0 : Math.sin(tt * 9 + u.data.x) * 0.15;
          c.beginPath(); c.ellipse(u.data.x, u.data.y, rx * (1 + ph * 0.3), ry * (1 + ph * 0.3), 0, 0, 6.2832);
          c.lineWidth = 7; c.strokeStyle = 'rgba(160,230,255,' + (0.55 + ph) + ')'; c.stroke();
          c.fillStyle = 'rgba(160,230,255,0.12)'; c.fill();
        });
      }
    });
    G.extras.push({ x: 0, y: 1e7, pinAll: true, draw: function (c, G2, z, t) {
      var cfg = G.objCfg; if (!cfg) return;
      var sp = cfg.spots, O = G.obj;
      if (cfg.mode === 'flags') {
        cfg.teams.forEach(function (k) {
          var f = O ? O.flags[k] : { st: 'home', x: sp.bases[k].x, y: sp.bases[k].y };
          if (!f) return;
          var s = G.worldToScreen(sp.bases[k].x, sp.bases[k].y);
          c.fillStyle = INK; c.beginPath(); c.ellipse(s.x, s.y, 26 * z, 12 * z, 0, 0, 6.2832); c.fill();   // the stand (empty while the flag is away)
          c.fillStyle = f.st === 'home' ? '#c9ced8' : TEAM_COLOR[k]; c.beginPath(); c.ellipse(s.x, s.y - 3 * z, 21 * z, 9 * z, 0, 0, 6.2832); c.fill();
          if (f.st === 'home') {
            drawFlagShape(c, s.x, s.y - 4 * z, 140 * z, TEAM_COLOR[k], z, t, 1);
          } else if (f.st === 'dropped') {
            var d = G.worldToScreen(f.x, f.y);
            c.save(); c.translate(d.x, d.y); c.rotate(-0.9); drawFlagShape(c, 0, 0, 90 * z, TEAM_COLOR[k], z * 0.8, t, 1); c.restore();
            c.beginPath(); c.arc(d.x, d.y - 70 * z, 18 * z, 0, 6.2832); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 3; c.strokeStyle = INK; c.stroke();
            c.beginPath(); c.moveTo(d.x, d.y - 70 * z); c.arc(d.x, d.y - 70 * z, 14 * z, -Math.PI / 2, -Math.PI / 2 + 6.2832 * Math.max(0, f.ret) / OBJ.RETURN_T); c.closePath(); c.fillStyle = TEAM_COLOR[k]; c.fill();
          } else if (f.st === 'carried' && f.by && !f.by.dead) {
            var u = f.by, us = G.worldToScreen(u.data.x, u.data.y), lift = G.liftOf(u), back = (u.data.facing === -1 ? 1 : -1) * 22 * z;
            drawFlagShape(c, us.x + back, us.y - (40 + lift) * z, 110 * z, TEAM_COLOR[k], z * 0.75, t, 1);   // on his back
            var by = us.y - (u.hitH + lift + 120) * z, r = 20 * Math.max(0.8, z);
            c.beginPath(); c.arc(us.x, by, r, 0, 6.2832); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 3; c.strokeStyle = TEAM_COLOR[k]; c.stroke();
            c.save(); c.translate(us.x - r * 0.35, by + r * 0.55); drawFlagShape(c, 0, 0, r * 1.1, TEAM_COLOR[k], r / 40, t, 1); c.restore();
          }
        });
      } else {
        var m = sp.mid, ms = G.worldToScreen(m.x, m.y), col = O && O.last ? TEAM_COLOR[O.last] : '#ffffff';
        var k2 = O && O.last ? Math.min(1, 0.2 + (O.raiseT || 0) / 1.2 * 0.8) : 0.25;   // raised when a team takes it
        drawFlagShape(c, ms.x, ms.y - 6 * z, 190 * z, col, z * 1.1, t, REDUCED ? 1 : k2);
      }
    } });
  }
  /** minimap: bases, the middle circle, flags and carriers (over the fog, always) */
  function objMini(G, x, kx, ky, dpr) {
    var cfg = G.objCfg; if (!cfg) return;
    var sp = cfg.spots, O = G.obj;
    Object.keys(sp.bases).forEach(function (k) {
      var b = sp.bases[k];
      x.beginPath(); x.ellipse(b.x * kx, b.y * ky, b.r * kx, b.r * ky, 0, 0, 6.2832);
      x.lineWidth = 2 * dpr; x.strokeStyle = TEAM_COLOR[k]; x.stroke();
    });
    if (cfg.mode === 'middle') {
      var m = sp.mid;
      x.beginPath(); x.ellipse(m.x * kx, m.y * ky, m.r * kx, m.r * ky, 0, 0, 6.2832);
      x.fillStyle = O && O.last ? rgba(TEAM_COLOR[O.last], 0.5) : 'rgba(255,201,60,0.45)'; x.fill();
      x.lineWidth = 2 * dpr; x.strokeStyle = O && O.con ? INK : '#fff'; x.stroke();
      return;
    }
    cfg.teams.forEach(function (k) {
      var f = O ? O.flags[k] : { st: 'home', x: sp.bases[k].x, y: sp.bases[k].y }; if (!f) return;
      var fx = f.x * kx, fy = f.y * ky, s = 5 * dpr;
      if (f.st === 'carried') { x.beginPath(); x.arc(fx, fy, s * 1.5, 0, 6.2832); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 2 * dpr; x.strokeStyle = TEAM_COLOR[k]; x.stroke(); }
      x.lineWidth = 1.5 * dpr; x.strokeStyle = INK;
      x.beginPath(); x.moveTo(fx, fy + s); x.lineTo(fx, fy - s * 1.6); x.stroke();
      x.fillStyle = TEAM_COLOR[k]; x.beginPath(); x.moveTo(fx, fy - s * 1.6); x.lineTo(fx + s * 1.6, fy - s); x.lineTo(fx, fy - s * 0.4); x.closePath(); x.fill(); x.stroke();
    });
  }
  /** the score strip (top centre): flags = flag icon + 3 pips + status per team; middle = bars + the pole; a round clock */
  function objHud(G, O, stage) {
    var el = h('div', 'obj-hud obj-' + O.mode);
    var teamsEl = h('div', 'oh-teams'), rows = {};
    O.teams.forEach(function (t) {
      var r = h('div', 'oh-team t-' + t); r.setAttribute('data-team', t);
      if (O.mode === 'flags') {
        r.appendChild(iconEl('flag', 'oh-flag'));
        var pips = h('div', 'oh-pips'); for (var i = 0; i < OBJ.WIN; i++) pips.appendChild(h('span', 'oh-pip'));
        r.appendChild(pips);
        var st = h('span', 'oh-st'); r.appendChild(st);
        rows[t] = { r: r, pips: pips, st: st, stv: '' };
      } else {
        var bar = h('div', 'oh-bar'), fill = h('div', 'oh-fill'); bar.appendChild(fill); r.appendChild(bar);
        rows[t] = { r: r, fill: fill };
      }
      teamsEl.appendChild(r);
    });
    el.appendChild(teamsEl);
    var pole = null;
    if (O.mode === 'middle') { pole = h('div', 'oh-pole'); pole.appendChild(iconEl('pole')); el.appendChild(pole); }
    var clock = h('div', 'oh-clock');
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 40 40'); svg.setAttribute('class', 'oh-ring');
    var bg = document.createElementNS(NS, 'circle'); bg.setAttribute('cx', '20'); bg.setAttribute('cy', '20'); bg.setAttribute('r', '16'); bg.setAttribute('class', 'oh-ring-bg');
    var arc = document.createElementNS(NS, 'circle'); arc.setAttribute('cx', '20'); arc.setAttribute('cy', '20'); arc.setAttribute('r', '16'); arc.setAttribute('class', 'oh-ring-fg');
    svg.appendChild(bg); svg.appendChild(arc); clock.appendChild(svg);
    var digits = h('span', 'oh-time'); clock.appendChild(digits);
    var ot = h('span', 'oh-ot'); ot.appendChild(iconEl('flag')); ot.appendChild(iconEl('bolt')); clock.appendChild(ot);
    el.appendChild(clock);
    el.addEventListener('click', function () {   // tap = hear the score
      if (O.mode === 'flags') say(O.teams.map(function (t) { return t + ' ' + O.score[t]; }).join(', '));
      else say(O.teams.map(function (t) { return t + ' ' + mmss(O.held[t] || 0); }).join(', '));
    });
    stage.appendChild(el);
    stage.classList.add('has-obj');   // (the online emote buttons move below the score strip)
    var C = 2 * Math.PI * 16;
    arc.setAttribute('stroke-dasharray', C.toFixed(1));
    return {
      el: el,
      sync: function () {
        O.teams.forEach(function (t) {
          var q = rows[t];
          if (O.mode === 'flags') {
            var sc = O.score[t] || 0;
            Array.prototype.forEach.call(q.pips.children, function (p, i) { p.classList.toggle('on', i < sc); });
            var f = O.flags[t], v = f.st;
            if (v !== q.stv) { q.stv = v; clear(q.st); q.st.appendChild(iconEl(v === 'home' ? 'house' : v === 'carried' ? 'run' : 'down')); q.r.setAttribute('data-st', v); }
          } else {
            q.fill.style.width = Math.min(100, (O.held[t] || 0) / Math.max(60, O.total) * 100).toFixed(1) + '%';
            q.r.classList.toggle('holding', O.hold === t);
          }
        });
        if (pole) { pole.style.color = O.last ? TEAM_COLOR[O.last] : '#fff'; pole.classList.toggle('con', !!O.con); }
        var frac = O.total > 0 ? Math.max(0, Math.min(1, O.left / O.total)) : 0;
        arc.setAttribute('stroke-dashoffset', (C * (1 - frac)).toFixed(1));
        var txt = mmss(O.left);
        if (digits.textContent !== txt) digits.textContent = txt;
        el.classList.toggle('pulse', !O.over && O.left <= 30 && !(O.mode === 'flags' && O.ot));
        el.classList.toggle('ot', O.mode === 'flags' && O.ot);
      },
      remove: function () { el.remove(); stage.classList.remove('has-obj'); }
    };
  }

  /* ================================================================
   * Play screen (DOM HUD around the battlefield canvas)
   * ================================================================ */
  var game = null, currentMC = null;
  function renderPlay(M) {
    M = (M && (M.def || M.online)) ? M : null;   // v4: a mission run (state.mrun) turns Play into Deploy + Fight; MP: so does an online battle
    var ON = M && M.online ? M : null;
    var s = h('div', 'screen screen-play' + (M ? ' screen-mission' : '') + (ON ? ' screen-online' : ''));
    var bar = ON ? topbar({ backIcon: 'x', backWord: 'leave', onBack: function () { sure('door').then(function (yes) { if (yes) { onlineLeave(); go('online'); } }); } })
      : M ? topbar({ backIcon: 'back', backWord: 'back', onBack: function () { go('shop'); } }) : topbar({ title: null });
    var nameInput = h('input', 'name-input scene-name');
    nameInput.type = 'text'; nameInput.maxLength = 20;
    nameInput.setAttribute('aria-label', 'battle name');
    nameInput.autocomplete = 'off'; nameInput.spellcheck = false;
    nameInput.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === 'Escape') { nameInput.blur(); focusStage(); } });
    if (!M) {
      bar.appendChild(nameInput);
      bar.appendChild(btn({ icon: 'save', word: 'save', phrase: 'save it', cls: 'green', onClick: function () { saveScene(); focusStage(); } }));
      bar.appendChild(btn({ icon: 'load', word: 'load', cls: 'blue', onClick: function () { openLoad(); } }));
      bar.appendChild(btn({ icon: 'clear', word: 'clear', cls: 'red', onClick: function () { clearScene(); } }));
    }
    var terrRow = h('div', 'terrain-pick');
    var terrBtns = {};
    if (!M) TERRAIN_ORDER.forEach(function (id) {
      var T = TERRAINS[id];
      var b = btn({ icon: T.icon, word: T.word, cls: 'terr terr-' + id, onClick: function () { setTerrain(id); focusStage(); } });
      b.setAttribute('data-terrain', id);
      terrBtns[id] = b;
      terrRow.appendChild(b);
    });
    if (!M) bar.appendChild(terrRow);
    var MC = null;   // v4 mission controller
    if (M && !ON) { bar.appendChild(missionChip(M.def)); var objChip = h('div', 'obj-chip'); bar.appendChild(objChip); }
    if (ON) { var oChip = h('div', 'o-chip'); oChip.appendChild(formatArt(ON.online.S.mode)); bar.appendChild(oChip); }
    s.appendChild(bar);

    var main = h('div', 'play-main');
    var stage = h('div', 'stage');
    stage.tabIndex = -1;
    var tray = h('div', 'tray');
    main.appendChild(stage);
    main.appendChild(tray);
    s.appendChild(main);
    APP.appendChild(s);

    if (!state.loaded) {
      stage.appendChild(h('div', 'stage-fill'));
      var l = h('div', 'stage-loader');
      needData(l, function () {});
      stage.appendChild(l);
      nameInput.disabled = true;
      return;
    }

    if (!M) {
      state.playScene = normScene(state.playScene || newScene());
      nameInput.value = state.playScene.name || '';
      nameInput.addEventListener('input', function () { state.playScene.name = nameInput.value.slice(0, 20); });
    }

    var G = game = createGame(stage);
    if (ON) { MC = currentMC = onlineController(G, M, { stage: stage, screen: s, onGo: function () { syncFight(); } }); ON.online.oc = MC; }
    else if (M) MC = currentMC = missionController(G, M, { stage: stage, screen: s, objChip: objChip, pause: function (on) { if (G.paused !== on) togglePause(true); } });
    else G.load(state.playScene);
    function syncTerrain() {
      Object.keys(terrBtns).forEach(function (k) { terrBtns[k].classList.toggle('on', k === G.scene.terrain); });
      stage.setAttribute('data-terrain', G.scene.terrain);
    }
    function setTerrain(id) { G.setTerrain(id); state.playScene = G.scene; syncTerrain(); syncObj(true); }
    syncTerrain();

    // ---- HUD on the battlefield: minimap, find, pause
    var hud = h('div', 'hud-corner');
    var mini = h('canvas', 'minimap');
    mini.setAttribute('aria-label', 'map');
    var hudBtns = h('div', 'hud-btns');
    var findB = btn({ icon: 'find', word: 'find', cls: 'small yellow hud-find', onClick: function () { if (!G.centerOnSelection(true)) bump(findB); focusStage(); } });
    var pauseB = btn({ icon: 'pause', word: 'pause', cls: 'small navy hud-pause', onClick: function () { togglePause(); focusStage(); } });
    var zinB = btn({ icon: 'zoomIn', word: 'in', cls: 'small hud-zin', onClick: function () { zoomStep(1); focusStage(); } });
    var zoutB = btn({ icon: 'zoomOut', word: 'out', cls: 'small hud-zout', onClick: function () { zoomStep(-1); focusStage(); } });
    hudBtns.appendChild(findB); hudBtns.appendChild(pauseB); hudBtns.appendChild(zinB); hudBtns.appendChild(zoutB);
    function syncZoom() {
      zinB.classList.toggle('at-limit', G.zoomIdx >= ZOOMS.length - 1); zoutB.classList.toggle('at-limit', G.zoomIdx <= (G.big ? -FAR_ZOOMS.length : 0));
      stage.setAttribute('data-zoom', String(G.zoomIdx));
    }
    function zoomStep(dir, quiet) {
      var to = clamp(G.zoomIdx + dir, G.big ? -FAR_ZOOMS.length : 0, ZOOMS.length - 1);
      if (to === G.zoomIdx) { bump(dir > 0 ? zinB : zoutB); return; }
      G.setZoom(to);
      if (to >= 0) { state.settings.zoom = to; saveSettings(); }   // far-out levels are not remembered
      if (quiet) say(dir > 0 ? 'in' : 'out');
      syncZoom(); drawMini(true);
    }
    syncZoom();
    G.onZoom = function () { syncZoom(); };

    // ---- v3: fight / setup toggle, selection actions (team, in, out), win banner
    var topLeft = h('div', 'hud-left');
    var fightB = btn({ icon: ON ? 'check' : M ? 'go' : 'swords', word: ON ? 'ready' : M ? 'go' : 'fight', cls: 'fight-btn ' + (M ? 'green' : 'red'), onClick: function () { toggleFight(); focusStage(); } });
    var setupB = btn({ icon: 'build', word: 'setup', cls: 'setup-btn yellow', onClick: function () { toggleFight(); focusStage(); } });
    topLeft.appendChild(fightB); topLeft.appendChild(setupB);
    // GM: free play - the game mode (battle / flags / middle) and, for the timed ones, the clock, next to "fight"
    var fpMode = null, fpClock = null;
    if (!M) {
      if (GAME_MODES.indexOf(state.fpMode) < 0) state.fpMode = 'battle';
      fpMode = btn({ icon: MODE_ART[state.fpMode][0], word: MODE_ART[state.fpMode][1], cls: 'small fp-mode', silent: true, onClick: function () {
        state.fpMode = GAME_MODES[(GAME_MODES.indexOf(state.fpMode) + 1) % GAME_MODES.length];
        if (objModeOK(state.fpMode)) state.fpClock = OBJ.CLOCK_DEF[state.fpMode];
        say(MODE_ART[state.fpMode][1]); syncObj(true); syncFpBtns(); focusStage();
      } });
      fpClock = btn({ icon: 'clock', word: '5', cls: 'small fp-clock', silent: true, onClick: function () {
        var list = OBJ.CLOCKS[state.fpMode] || [5], i = list.indexOf(state.fpClock);
        state.fpClock = list[(i + 1) % list.length];
        say(state.fpClock + ' minutes'); syncObj(true); syncFpBtns(); focusStage();
      } });
      topLeft.insertBefore(fpMode, setupB); topLeft.insertBefore(fpClock, setupB);
    }
    function syncFpBtns() {
      if (!fpMode) return;
      var m = state.fpMode, a = MODE_ART[m];
      fpMode.setAttribute('data-mode', m); fpMode.setAttribute('aria-label', a[1]);
      fpMode.replaceChild(iconEl(a[0]), fpMode.querySelector('.ic'));
      fpMode.querySelector('.w').textContent = a[1]; fpMode.querySelector('.p').textContent = a[1];
      fpClock.style.display = objModeOK(m) ? '' : 'none';
      if (objModeOK(m) && !clockOK(m, state.fpClock)) state.fpClock = OBJ.CLOCK_DEF[m];
      fpClock.querySelector('.w').textContent = String(state.fpClock || ''); fpClock.querySelector('.p').textContent = String(state.fpClock || '');
      fpClock.setAttribute('aria-label', String(state.fpClock || ''));
    }
    var objKey = '';
    /** free play: the objective follows the mode and the teams on the field (2 teams west / east, 3 round the map) */
    function syncObj(force) {
      if (M) return;
      var m = state.fpMode;
      var teams = TEAMS.filter(function (t) { return G.units.some(function (u) { return u.team === t && u.kind === 'figure' && !u.ghost; }); });
      if (teams.length < 2) { teams = teams.length ? teams.concat([TEAMS.filter(function (t) { return t !== teams[0]; })[0]]) : ['blue', 'red']; teams.sort(function (a, b) { return TEAMS.indexOf(a) - TEAMS.indexOf(b); }); }
      var key = objModeOK(m) ? m + ':' + teams.join() + ':' + G.scene.seed + ':' + G.scene.terrain + ':' + WORLD.w : '';
      if (key === objKey && !force) { if (G.objCfg) G.objCfg.clock = (state.fpClock || 5) * 60; return; }
      objKey = key;
      setObjective(G, objModeOK(m) ? { mode: m, clock: (state.fpClock || OBJ.CLOCK_DEF[m]) * 60, teams: teams, spots: objSpots(teams, WORLD), hud: stage } : null);
    }
    var selBar = h('div', 'sel-bar');
    var teamB = btn({ icon: 'team', word: 'team', cls: 'small sel-team', onClick: function () { if (!G.flipTeam()) bump(teamB); else { sfx('click'); syncObj(false); } focusStage(); } });
    var inB = btn({ icon: 'getIn', word: 'in', cls: 'small green sel-in', silent: true, onClick: function () { if (!G.enterNearest()) bump(inB); focusStage(); } });
    var outB = btn({ icon: 'getOut', word: 'out', cls: 'small yellow sel-out', silent: true, onClick: function () { if (!G.exit().length) bump(outB); focusStage(); } });
    // v10 waypoints: while "then" is on, every move order is added AFTER the ones already given
    var thenB = btn({ icon: 'route', word: 'then', cls: 'small sel-then', silent: true, onClick: function () { G.thenArmed = !G.thenArmed; thenB.classList.toggle('on', !!G.thenArmed); sfx('click'); focusStage(); } });
    selBar.appendChild(teamB); selBar.appendChild(inB); selBar.appendChild(outB); selBar.appendChild(thenB);
    topLeft.appendChild(selBar);
    stage.appendChild(topLeft);
    var banner = h('div', 'win-ban');
    stage.appendChild(banner);
    function showBanner(winner) {
      if (ON) { onlineBanner(winner); return; }
      clear(banner);
      var won = G.allied(winner, G.myTeam);   // MP: the result for his own side
      var card = h('div', 'win-card ' + (won ? 'won' : 'lost') + ' team-' + winner);
      var art = h('div', 'win-art');
      art.appendChild(iconEl(won ? 'star' : 'again', 'big'));
      card.appendChild(art);
      var word = won ? 'win' : 'again';
      card.appendChild(h('div', 'win-word', word));
      if (G.obj) card.appendChild(objScore(G.obj, winner));
      var row = h('div', 'row center');
      row.appendChild(btn({ icon: 'again', word: 'again', cls: 'green', onClick: function () { hideBanner(); G.endFight('fight'); syncFight(); focusStage(); } }));
      row.appendChild(btn({ icon: 'build', word: 'setup', cls: 'yellow', onClick: function () { hideBanner(); G.endFight('setup'); syncFight(); focusStage(); } }));
      card.appendChild(row);
      banner.appendChild(card);
      s.classList.add('won');
      say(word);
    }
    function hideBanner() { s.classList.remove('won'); clear(banner); }
    /** MP: the result for his own side; "again" = back to the lobby with the same players (the host brings everyone) */
    function onlineBanner(winner) {
      clear(banner);
      var won = G.allied(winner, G.myTeam), S = ON.online.S;
      var card = h('div', 'win-card ' + (won ? 'won' : 'lost') + ' team-' + winner);
      var art = h('div', 'win-art');
      art.appendChild(iconEl(won ? 'star' : 'again', 'big'));
      var wt = h('div', 'win-team'); wt.appendChild(iconEl('team', 'wt-' + winner)); art.appendChild(wt);
      card.appendChild(art);
      var word = won ? 'win' : 'again';
      card.appendChild(h('div', 'win-word', word));
      if (G.obj) card.appendChild(objScore(G.obj, winner));
      var row = h('div', 'row center');
      row.appendChild(btn({ icon: 'again', word: 'again', cls: 'green o-again', onClick: function () {
        if (S.role === 'host') { S.phase = 'lobby'; S.E.broadcast({ t: 'lobbyBack' }); }
        if (OR) OR.deploy = null;
        go('lobby');
      } }));
      card.appendChild(row);
      banner.appendChild(card);
      s.classList.add('won');
      say(word);
    }
    function toggleFight() {
      if (ON) { if (G.mode !== 'fight' && MC && !MC.isWaiting()) { arm(null); closeDrawer(); MC.beforeGo(); syncDeploy(); } else bump(fightB); return; }
      hideBanner();
      if (G.mode === 'fight') { G.endFight('setup'); syncFight(); say('setup'); return; }
      if (M && !MC.beforeGo()) { bump(fightB); return; }
      syncObj(false);
      var r = G.startFight();
      if (r !== true) {
        bump(fightB);
        var need = h('div', 'pop need-' + r);
        need.appendChild(iconEl('person'));
        document.body.appendChild(need);
        setTimeout(function () { need.remove(); }, 1100);
        say(r);
        return;
      }
      if (G.paused) togglePause();
      syncFight();
      say('fight');
    }
    function syncFight() {
      s.classList.toggle('fighting', G.mode === 'fight');
      if (M && G.mode === 'fight') { arm(null); closeDrawer(); }
      if (M) syncDeploy();
      syncSel();
    }
    G.onWin = function (winner) { if (!M || ON) showBanner(winner); };
    G.onMode = function () { syncSel(); if (MC) MC.onMode(); };
    hud.appendChild(hudBtns);
    hud.appendChild(mini);
    stage.appendChild(hud);
    var pauseOv = h('div', 'pause-ov');
    pauseOv.appendChild(iconEl('pause', 'big'));
    var pauseWho = h('div', 'pause-who'); pauseOv.appendChild(pauseWho);
    stage.appendChild(pauseOv);
    if (ON) onlineHud();
    /** MP battle HUD: emotes (pop above his selected unit), zzz badges, paused-by, host-left */
    function onlineHud() {
      var S = ON.online.S;
      var emo = emoteBar(function (k) {
        var u = G.selected.filter(function (q) { return q.nid && G.mine(q); })[0];
        if (!S.emote(k, u ? u.nid : 0)) bump(emo);
      });
      emo.classList.add('hud-emotes');
      stage.appendChild(emo);
      var pops = h('div', 'emote-layer'); stage.appendChild(pops);
      var live = [];
      OR.onEmote = function (id, k, nid) {
        var p = S.player(id); if (!p) return;
        var el = h('div', 'emote-pop t-' + p.team); el.appendChild(iconEl(EMOTES[k][0])); el.appendChild(h('span', 'ep-name', p.name));
        pops.appendChild(el);
        live.push({ el: el, nid: nid, id: id, t: performance.now() });
        if (id !== S.me) say(EMOTES[k][1]);
      };
      G.systems.push({ name: 'emotes', always: true, fn: function () {
        var now = performance.now();
        for (var i = live.length - 1; i >= 0; i--) {
          var e = live[i];
          if (now - e.t > 2000) { e.el.remove(); live.splice(i, 1); continue; }
          var u = e.nid && G.byNid ? G.byNid[e.nid] : null;
          var v = u ? (u.inVeh || u) : null, x, y;
          if (v && !v.dead && (G.mine(v) || !G.enemyOfMe(v) || G.mySees(v))) { var sp = G.worldToScreen(v.data.x, v.data.y); x = sp.x; y = sp.y - (v.hitH + G.liftOf(v)) * G.zoom - 40; }
          else { x = G.W / 2; y = 70 + 60 * (i % 3); }
          e.el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
        }
      } });
      G.onNetPause = onlinePaused;
    }
    function togglePause(quiet) {
      if (ON) {   // MP: anyone may pause; only the same player or the host resumes (the host decides)
        var S = ON.online.S;
        if (G.mode !== 'fight' || !OR || !OR.nb) { bump(pauseB); return; }
        if (S.role === 'host') OR.nb.pauseReq(S.me, !G.paused);
        else S.send({ t: 'pause', on: !G.paused });
        return;
      }
      G.paused = !G.paused;
      s.classList.toggle('paused', G.paused);
      if (quiet !== true) say(G.paused ? 'pause' : 'go');
    }
    function onlinePaused(on, by) {
      s.classList.toggle('paused', on);
      var p = ON && ON.online.S.player(by);
      clear(pauseWho);
      if (on && p) { pauseWho.appendChild(iconEl('team', 'pw-' + p.team)); pauseWho.appendChild(h('span', 'pw-name', p.name)); }
      say(on ? 'pause' : 'go');
    }

    // keyboard-hint strip (pictures)
    if (!TOUCH) {
      var hint = h('div', 'key-hint');
      function cap(content, wide) {
        var cp = h('span', 'kcap' + (wide ? ' wide' : ''));
        if (typeof content === 'string' && ICONS[content]) cp.appendChild(iconEl(content));
        else if (content === ' ') cp.appendChild(h('span', 'kspace'));
        else cp.appendChild(h('span', 'kletter', content));
        return cp;
      }
      [[['Ctrl', 'mouseL'], 'groupAdd'], [['mouseL', 'drag'], 'boxSel'], [['mouseR'], 'target'], [['Shift', 'mouseR'], 'route'], [['move4', 'WASD'], 'person'], [[' '], 'pow'], [['H'], 'hop'], [['E'], 'getIn'], [['X'], 'getOut'], [['T'], 'team'], [['F'], 'flip'], [['P'], 'pause'], [['+', '-'], 'zoomIn']].filter(function (g) { return !(M && g[1] === 'team'); }).forEach(function (g) {
        var grp = h('div', 'kh-group');
        g[0].forEach(function (k) {
          if (k === 'mouseL' || k === 'mouseR') { var mc = h('span', 'kmouse'); mc.appendChild(iconEl(k)); grp.appendChild(mc); }
          else if (k === 'drag') grp.appendChild(iconEl('move4', 'kh-drag'));
          else grp.appendChild(cap(k, k === ' '));
        });
        grp.appendChild(h('span', 'kh-eq', '='));
        grp.appendChild(iconEl(g[1], 'kh-ic'));
        hint.appendChild(grp);
      });
      stage.appendChild(hint);
    }

    // touch controls: d-pad drives the selection, hop / flip / trash
    if (TOUCH) {
      var pad = h('div', 'dpad');
      function padBtn(name, cls, down, up) {
        var b = h('button', 'pad-btn ' + cls);
        b.type = 'button';
        b.setAttribute('aria-label', name);
        b.appendChild(iconEl(name));
        b.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } b.classList.add('down'); down(); });
        var end = function (e) { if (!b.classList.contains('down')) return; b.classList.remove('down'); if (up) up(); if (e) e.stopPropagation(); };
        b.addEventListener('pointerup', end);
        b.addEventListener('pointercancel', end);
        b.addEventListener('lostpointercapture', function () { end(); });
        return b;
      }
      [['up', 'pu', 'up'], ['left', 'pl', 'left'], ['right', 'pr', 'right'], ['down', 'pd', 'down']].forEach(function (q) {
        pad.appendChild(padBtn(q[0], q[1], function () { G.keys[q[2]] = true; }, function () { G.keys[q[2]] = false; }));
      });
      stage.appendChild(pad);
      var acts = h('div', 'pad-acts');
      acts.appendChild(padBtn('flip', 'pf', function () { G.flip(); }));
      acts.appendChild(padBtn('hop', 'ph', function () { G.hop(); }));
      var fireP = padBtn('pow', 'pfire', function () { G.firing = true; }, function () { G.firing = false; });
      fireP.setAttribute('aria-label', 'fire');
      acts.appendChild(fireP);
      stage.appendChild(acts);
      var trash = padBtn('trash', 'pt', function () { if (M) { MC.unplace(G.selected.slice()); return; } if (G.selected.length) G.remove(G.selected.slice()); });
      trash.classList.add('pad-trash');
      selBar.appendChild(trash);
    }
    /* ---- v5 compact HUD (short / touch screens): the field gets nearly the whole screen ----
     * top-left row: menu, fight, army (drawer), map (minimap overlay), all, group badge, none
     * right rail: find, pause, in, out (small round)   bottom-left: thumb stick (with a selection)
     * bottom-right cluster: fire (big), hop, flip, in / out / team / trash when they apply */
    function cpBtn(icon, word, cls, down, up) {
      var b = h('button', 'cp-btn ' + (cls || ''));
      b.type = 'button';
      b.setAttribute('aria-label', word);
      b.appendChild(iconEl(icon));
      b.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); try { b.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } b.classList.add('down'); if (down) down(e); });
      var end = function (e) { if (!b.classList.contains('down')) return; b.classList.remove('down'); if (up) up(e); };
      b.addEventListener('pointerup', end);
      b.addEventListener('pointercancel', end);
      b.addEventListener('lostpointercapture', function () { end(); });
      b.addEventListener('click', function (e) { if (e.detail === 0 && down) { down(e); if (up) up(e); } });   // keyboard / programmatic click
      return b;
    }
    var menuB = cpBtn('menu', 'menu', 'cp-menu navy', function () { say('menu'); toggleSheet(); });
    var armyB = cpBtn('person', 'army', 'cp-army yellow', function () { say('army'); toggleDrawer(); });
    var mapB = cpBtn('map', 'map', 'cp-map', function () { say('map'); toggleMini(); });
    var allB = cpBtn('all', 'all', 'cp-all', function () { G.selectAll(); if (!G.selected.length) bump(allB); });
    var badge = h('div', 'group-badge'); badge.appendChild(iconEl('person')); var badgeN = h('span', 'gb-n'); badge.appendChild(badgeN);
    var noneB = cpBtn('none', 'none', 'cp-none', function () { say('none'); G.select([], true); });
    topLeft.insertBefore(menuB, topLeft.firstChild);
    topLeft.insertBefore(armyB, selBar);
    topLeft.insertBefore(mapB, selBar);
    topLeft.insertBefore(allB, selBar);
    topLeft.insertBefore(badge, selBar);
    topLeft.insertBefore(noneB, selBar);
    // menu sheet = the top bar, slid down (sound / talk / full screen / close live there too)
    var sheetExtra = h('div', 'sheet-extra');
    var sndS = btn({ icon: 'speaker', word: 'sound', cls: 'small', onClick: function () { if (sndBtn) sndBtn.click(); syncSheetIcons(); } });
    var earS = btn({ icon: 'ear', word: 'talk', cls: 'small', onClick: function () { if (earBtn) earBtn.click(); syncSheetIcons(); } });
    var musS = btn({ icon: 'note', word: 'music', cls: 'small sheet-music', onClick: function () { state.settings.music = state.settings.music === false; saveSettings(); syncSheetIcons(); } });
    sheetExtra.appendChild(sndS); sheetExtra.appendChild(earS); sheetExtra.appendChild(musS);
    var de = document.documentElement, canFull = !!(de && (de.requestFullscreen || de.webkitRequestFullscreen));
    if (canFull) {
      var fullB = btn({ icon: 'full', word: 'full', cls: 'small sheet-full', onClick: function () {
        try {
          var p = document.fullscreenElement ? document.exitFullscreen() : (de.requestFullscreen ? de.requestFullscreen() : de.webkitRequestFullscreen());
          if (p && p.catch) p.catch(function () { fullB.style.display = 'none'; });
        } catch (e) { fullB.style.display = 'none'; }
        closeSheet();
      } });
      sheetExtra.appendChild(fullB);
    }
    sheetExtra.appendChild(btn({ icon: 'x', word: 'close', cls: 'small grey', onClick: function () { closeSheet(); } }));
    bar.appendChild(sheetExtra);
    function syncSheetIcons() {
      sndS.classList.toggle('grey', state.settings.sound === false);
      earS.classList.toggle('grey', !state.settings.speak);
      musS.classList.toggle('grey', state.settings.music === false);
    }
    syncSheetIcons();
    function toggleSheet() { if (s.classList.contains('menu-open')) closeSheet(); else { closeDrawer(); s.classList.add('menu-open'); } }
    function closeSheet() { s.classList.remove('menu-open'); }
    bar.addEventListener('click', function (e) {   // any action in the sheet closes it (typing the name does not)
      var b2 = e.target.closest && e.target.closest('button');
      if (b2 && s.classList.contains('menu-open') && !b2.classList.contains('sheet-keep')) setTimeout(closeSheet, 120);
    });
    function toggleDrawer() {
      if (M && G.mode !== 'fight' && trayItems.length) {   // v9 deploy: open / close the list of units still to place
        if (s.classList.contains('army-open')) { closeDrawer(); arm(null); } else deployOpen();
        return;
      }
      if (s.classList.contains('army-open')) { if (s.classList.contains('army-armed')) s.classList.remove('army-armed'); else { closeDrawer(); arm(null); } }
      else { closeSheet(); s.classList.add('army-open'); s.classList.remove('army-armed'); }
    }
    function closeDrawer() { s.classList.remove('army-open'); }
    function toggleMini() { s.classList.toggle('map-open'); if (s.classList.contains('map-open')) { sizeMini(); drawMini(true); } updateSafe(); }
    function closeMini() { if (s.classList.contains('map-open')) { s.classList.remove('map-open'); updateSafe(); } }
    // thumb stick
    var joy = h('div', 'joy'), knob = h('div', 'joy-knob');
    joy.appendChild(knob);
    joy.setAttribute('aria-label', 'move');
    (function () {
      var jid = null;
      function setJ(e) {
        var r = joy.getBoundingClientRect(), R = r.width / 2, dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R), l = Math.hypot(dx, dy) || 1;
        if (l > R) { dx *= R / l; dy *= R / l; }
        knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
        G.joy = { x: dx / R, y: dy / R };
      }
      joy.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); jid = e.pointerId; try { joy.setPointerCapture(jid); } catch (er) { /* ignore */ } joy.classList.add('down'); setJ(e); });
      joy.addEventListener('pointermove', function (e) { if (e.pointerId === jid) setJ(e); });
      function endJ(e) { if (e && e.pointerId !== jid) return; jid = null; G.joy = null; knob.style.transform = ''; joy.classList.remove('down'); }
      joy.addEventListener('pointerup', endJ); joy.addEventListener('pointercancel', endJ);
    })();
    stage.appendChild(joy);
    // action cluster
    var cluster = h('div', 'act-cluster');
    var fireC = cpBtn('pow', 'fire', 'cp-fire', function () { G.firing = true; }, function () { G.firing = false; });
    var hopC = cpBtn('hop', 'hop', 'cp-hop yellow', function () { G.hop(); });
    var flipC = cpBtn('flip', 'flip', 'cp-flip', function () { G.flip(); });
    var trashC = cpBtn('trash', 'trash', 'cp-trash red', function () { if (M) { MC.unplace(G.selected.slice()); return; } if (G.selected.length) G.remove(G.selected.slice()); });
    stage.appendChild(cluster);
    var compactOn = null;
    function placeControls() {
      var c = isCompact();
      if (c === compactOn) { updateSafe(); return; }
      compactOn = c;
      if (c) {   // sel-bar buttons join the cluster; the objective chip joins the top row
        clear(cluster);
        [trashC, selBar, flipC, hopC, fireC].forEach(function (x) { cluster.appendChild(x); });
        if (objChip) topLeft.appendChild(objChip);
      } else {
        topLeft.appendChild(selBar);
        if (objChip) bar.appendChild(objChip);
        closeSheet(); closeDrawer(); closeMini();
      }
      updateSafe();
    }
    /** follow dead-zone: insets (px) the controls cover, measured from the stage */
    function updateSafe() {
      if (!isCompact()) { G.safe = null; return; }
      var sr = stage.getBoundingClientRect();
      if (!sr.width) return;
      function vis(el) { return el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden'; }
      var t = 0, r = 0, b = 0, l = 0;
      Array.prototype.forEach.call(topLeft.children, function (el) { if (vis(el)) t = Math.max(t, el.getBoundingClientRect().bottom - sr.top); });
      if (vis(mini) && s.classList.contains('map-open')) t = Math.max(t, mini.getBoundingClientRect().bottom - sr.top);
      if (vis(hudBtns)) r = Math.max(r, sr.right - hudBtns.getBoundingClientRect().left);
      if (vis(cluster)) b = Math.max(b, sr.bottom - cluster.getBoundingClientRect().top);
      if (vis(joy)) l = Math.max(l, joy.getBoundingClientRect().right - sr.left);
      G.safe = { l: l + 6, t: t + 6, r: r + 6, b: b + 6 };
    }
    G.updateSafe = updateSafe;
    var CQ = null;
    try { CQ = window.matchMedia('(max-height: 420px), (pointer: coarse)'); } catch (e) { CQ = null; }
    function onCQ() { placeControls(); }
    if (CQ) { if (CQ.addEventListener) CQ.addEventListener('change', onCQ); else if (CQ.addListener) CQ.addListener(onCQ); }
    // tap on the field closes the menu sheet / army drawer / minimap overlay
    stage.addEventListener('pointerdown', function (e) {
      if (!isCompact()) return;
      if (e.target === G.canvas) { closeSheet(); if (!s.classList.contains('army-armed')) closeDrawer(); closeMini(); }   // v6: an armed card keeps its strip
    }, true);

    var emptyHint = h('div', 'stage-empty');
    emptyHint.appendChild(iconEl(TOUCH ? 'left' : 'down', 'big'));
    emptyHint.appendChild(h('span', 'stage-empty-word', 'drag'));
    stage.appendChild(emptyHint);
    function syncSel() {
      var sel = G.selected;
      s.classList.toggle('has-sel', sel.length > 0);
      s.classList.toggle('no-units', M ? (G.mode !== 'fight' && M.cart.some(function (ci) { return !ci.free && !ci.placed; }) && !G.units.some(function (u) { return u.data.m && u.data.m.role === 'cart'; })) : !G.units.length);
      var people = sel.some(function (u) { return u.kind === 'figure'; });
      var riders = sel.some(function (u) { return u.kind === 'vehicle' && u.riders.length; });
      var teamable = !M && G.mode !== 'fight' && sel.some(function (u) { return u.kind === 'figure' || (u.riders && u.riders.length); });
      teamB.style.display = teamable ? '' : 'none';
      inB.style.display = people ? '' : 'none';
      outB.style.display = riders ? '' : 'none';
      var movers = (G.mode === 'fight' || !!M) && sel.some(function (u) { return G.groupable(u); });
      thenB.style.display = movers ? '' : 'none';
      if (!movers && G.thenArmed) { G.thenArmed = false; thenB.classList.remove('on'); }
      var tm = sel.length ? sel[0].team : 'none';
      TEAMS.forEach(function (t) { teamB.classList.toggle('team-' + t, tm === t); });
      s.classList.toggle('fighting', G.mode === 'fight');
      // v5: group badge, thumb stick only for units he can drive, trash only in setup
      s.classList.toggle('group', sel.length > 1);
      badgeN.textContent = String(sel.length);
      var drivable = sel.some(function (u) { return G.alive(u) && !u.inVeh && !u.locked && (u.kind === 'figure' || u.riders.length) && ((G.mode !== 'fight' && !M && !G.online) || G.mine(u)); });
      s.classList.toggle('can-drive', drivable);
      hopC.style.display = sel.some(function (u) { return u.kind === 'figure' && !u.inVeh; }) ? '' : 'none';   // v6: vehicles do not hop
      trashC.style.display = (G.mode !== 'fight' && sel.length && (!M || sel.some(function (u) { return u.data.m && u.data.m.role === 'cart'; }))) ? '' : 'none';
      if (!M && G.mode !== 'fight' && !G.obj && G.scene) syncObj(false);   // GM: bases follow the teams on the field
      if (compactOn) updateSafe();
    }
    G.onSelect = syncSel;
    G.onChange = syncSel;
    syncSel();

    // ---- minimap (top-down)
    var miniBg = null, miniKey = '', MW = 0, MH = 0, mdpr = 1;
    function sizeMini() {
      var r = mini.getBoundingClientRect();
      MW = Math.max(40, Math.round(r.width)); MH = Math.max(30, Math.round(r.height));
      mdpr = Math.min(2, window.devicePixelRatio || 1);
      mini.width = MW * mdpr; mini.height = MH * mdpr;
      miniKey = '';
    }
    function miniStatic() {
      var key = G.scene.terrain + ':' + G.scene.seed + ':' + MW + 'x' + MH + ':' + WORLD.w + ':' + G.layout.props.length;
      if (miniKey === key && miniBg) return miniBg;
      var c = document.createElement('canvas');
      c.width = MW * mdpr; c.height = MH * mdpr;
      var x = c.getContext('2d'), T = G.terrain, L = G.layout;
      x.setTransform(mdpr * MW / WORLD.w, 0, 0, mdpr * MH / WORLD.h, 0, 0);
      x.fillStyle = T.ground.base; x.fillRect(0, 0, WORLD.w, WORLD.h);
      L.patches.forEach(function (p) { x.fillStyle = rgba(p.c, p.a * 0.6); x.beginPath(); x.arc(p.x, p.y, p.r * 0.7, 0, 6.2832); x.fill(); });
      x.lineCap = 'round'; x.lineJoin = 'round';
      L.paths.forEach(function (pts) { polyPath(x, pts); x.strokeStyle = T.ground.pathEdge; x.lineWidth = 90; x.stroke(); });
      var Wt = WATER[T.id] || WATER.forest;
      L.props.forEach(function (p) {
        if (p.kind === 'water') { x.fillStyle = Wt.fill; x.beginPath(); x.arc(p.x, p.y, p.r + 10, 0, 6.2832); x.fill(); return; }
        x.fillStyle = (p.kind === 'drift' ? '#9fb4cf' : p.kind === 'rock' || p.kind === 'boulder' || p.kind === 'block' ? (T.pal.rockDark || '#666') : p.kind === 'shrub' ? T.pal.shrubDark : (T.pal.leafDark || T.pal.cactusDark || '#285'));
        x.beginPath(); x.arc(p.x, p.y, Math.max(G.big ? 40 : 26, p.r * 1.2), 0, 6.2832); x.fill();
      });
      (L.landmarks || []).forEach(function (l) { if (l.kind === 'bridge') { x.fillStyle = '#8a5a2b'; x.fillRect(l.x - 120, l.y - 60, 240, 120); } });
      miniBg = c; miniKey = key;
      return c;
    }
    var miniT = 0;
    function drawMini(force) {
      var now = performance.now();
      if (!force && now - miniT < 66) return;
      miniT = now;
      if (!MW) sizeMini();
      var x = mini.getContext('2d');
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.clearRect(0, 0, mini.width, mini.height);
      x.drawImage(miniStatic(), 0, 0);
      var kx = mdpr * MW / WORLD.w, ky = mdpr * MH / WORLD.h;
      G.units.forEach(function (u) {
        if (G.gone(u)) return;
        if (u.visA != null && u.visA < 0.5 && G.enemyOfMe(u)) return;   // v6: unseen enemies are not on the map
        if (u.blockade) { x.fillStyle = '#8a5a2b'; x.fillRect(u.data.x * kx - 6 * mdpr, u.data.y * ky - 2 * mdpr, 12 * mdpr, 4 * mdpr); return; }
        var sel = G.selected.indexOf(u) >= 0, r = (u.kind === 'vehicle' ? 4.5 : 3) * mdpr + (sel ? 1.5 * mdpr : 0);
        x.beginPath(); x.arc(u.data.x * kx, u.data.y * ky, r, 0, 6.2832);
        x.fillStyle = TEAM_COLOR[u.team] || TEAM_COLOR.none; x.fill();
        x.lineWidth = (sel ? 2 : 1.2) * mdpr; x.strokeStyle = sel ? '#fff' : INK; x.stroke();
      });
      if (G.fog && G.fog.isShown()) miniFog(x, kx, ky);
      objMini(G, x, kx, ky, mdpr);   // GM: bases, the middle, flags and carriers - always over the fog
      x.lineWidth = 2 * mdpr; x.strokeStyle = '#fff';
      x.strokeRect(G.cam.x * kx, G.cam.y * ky, G.viewW() * kx, G.viewH() * ky);
    }
    /** v9: the same fog on the minimap (under his units, which always stand in the clear) */
    function miniFog(x, kx, ky) {
      var F = G.fog;
      x.imageSmoothingEnabled = true;
      x.globalAlpha = 1;
      x.drawImage(F.tex, 0, 0, F.gw * F.C * kx, F.gh * F.C * ky);
      // his own units and mission goals stay on top of it
      G.units.forEach(function (u) {
        if (G.gone(u) || G.enemyOfMe(u) && !u.blockade) return;
        if (!G.allied(u.team, G.myTeam) && !u.locked && !u.blockade && u.role !== 'given') return;
        if (u.blockade) { x.fillStyle = '#8a5a2b'; x.fillRect(u.data.x * kx - 6 * mdpr, u.data.y * ky - 2 * mdpr, 12 * mdpr, 4 * mdpr); return; }
        var sel = G.selected.indexOf(u) >= 0, r = (u.kind === 'vehicle' ? 4.5 : 3) * mdpr + (sel ? 1.5 * mdpr : 0);
        x.beginPath(); x.arc(u.data.x * kx, u.data.y * ky, r, 0, 6.2832);
        x.fillStyle = TEAM_COLOR[u.team] || TEAM_COLOR.none; x.fill();
        x.lineWidth = (sel ? 2 : 1.2) * mdpr; x.strokeStyle = sel ? '#fff' : INK; x.stroke();
      });
      if (G.mission && G.mission.flag) {
        var f = G.mission.flag;
        x.fillStyle = '#ffc93c'; x.strokeStyle = INK; x.lineWidth = 1.5 * mdpr;
        x.beginPath(); x.arc(f.x * kx, f.y * ky, 4 * mdpr, 0, 6.2832); x.fill(); x.stroke();
      }
    }
    var miniDrag = null;
    function miniPoint(e) {
      var r = mini.getBoundingClientRect();
      G.follow = false;
      G.centerOn(clamp((e.clientX - r.left) / r.width, 0, 1) * WORLD.w, clamp((e.clientY - r.top) / r.height, 0, 1) * WORLD.h);
      drawMini(true);
    }
    mini.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();
      miniDrag = e.pointerId;
      try { mini.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
      miniPoint(e);
    });
    mini.addEventListener('pointermove', function (e) { if (miniDrag === e.pointerId) miniPoint(e); });
    mini.addEventListener('pointerup', function () { miniDrag = null; focusStage(); if (isCompact()) setTimeout(closeMini, 250); });   // v5: closes after a camera jump
    mini.addEventListener('pointercancel', function () { miniDrag = null; });
    mini.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    G.systems.push({ name: 'minimap', fn: function () { drawMini(false); }, always: true });

    // ---- tray: figures + vehicle parts
    var armed = null, trayItems = [];   // { kind, refId, el }
    function arm(item) {
      s.classList.toggle('army-armed', !!item);   // v6 compact: while a card is armed the drawer shrinks to a slim strip
      if (armed && armed.el) armed.el.classList.remove('armed');
      armed = item;
      if (item) item.el.classList.add('armed');
      stage.classList.toggle('placing', !!item);
    }
    function trayVertical() { try { return getComputedStyle(tray).flexDirection === 'column'; } catch (e) { return false; } }
    function buildTray() {
      clear(tray);
      var pmap = partsById();
      var items = [];
      if (ON) {   // MP: his own army, each unit placed once
        M.cart.forEach(function (ci) { if (!ci.placed) items.push({ kind: ci.kind, refId: ci.refId, name: ci.name, src: netCardSrc(ci), ci: ci }); });
        if (!items.length) { var okn = h('div', 'tray-done'); okn.appendChild(iconEl('check')); tray.appendChild(okn); }
      } else if (M) {   // v4: only the units bought for this mission, each placed once
        M.cart.forEach(function (ci, k) { if (!ci.free && !ci.placed) items.push({ kind: ci.kind, refId: ci.refId, name: ci.name, fig: ci.kind === 'figure' ? asBlue(figById(ci.refId)) : null, part: ci.kind === 'vehicle' ? pmap[ci.refId] : null, ci: ci }); });
        if (!items.length) { var okc = h('div', 'tray-done'); okc.appendChild(iconEl('check')); tray.appendChild(okc); }
      } else state.figures.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
        .forEach(function (f) { items.push({ kind: 'figure', refId: f.id, name: f.name, fig: f }); });
      if (!M) partsForSlot('vehicle').forEach(function (p) { items.push({ kind: 'vehicle', refId: p.id, name: p.name, part: p }); });
      if (!M) { try { items.push({ kind: 'blockade', refId: 'blockade', name: 'blockade', src: blockadeSprite().toDataURL() }); } catch (e) { /* ignore */ } }   // v6: build your own roadblocks
      if (!M && !state.figures.length) {
        var e = btn({ icon: 'person', word: 'people', cls: 'tray-empty red', onClick: function () { go('people'); } });
        tray.appendChild(e);
      }
      trayItems = items;
      var doneB = h('button', 'btn green tray-done-btn'); doneB.type = 'button'; doneB.appendChild(iconEl('check')); var dl = h('span', 'lbl'); dl.appendChild(h('span', 'w', 'done')); dl.appendChild(h('span', 'p', 'done')); doneB.appendChild(dl); doneB.setAttribute('aria-label', 'done');
      doneB.addEventListener('click', function () { say('done'); arm(null); closeDrawer(); syncDeploy(); });
      tray.appendChild(doneB);
      var small = window.innerHeight <= 520;
      items.forEach(function (it) {
        var c = h('div', 'tray-card kind-' + it.kind);
        c.tabIndex = 0;
        c.setAttribute('role', 'button');
        c.setAttribute('aria-label', it.name || '');
        var art = h('div', 'tray-art');
        if (it.fig) art.appendChild(window.Figure.render(it.fig, pmap, { height: small ? 46 : 66 }));
        else { var im = h('img'); im.alt = ''; im.draggable = false; im.src = it.src || window.Figure.urlOf(it.part); art.appendChild(im); }
        c.appendChild(art);
        c.appendChild(h('span', 'tray-name', it.name || ''));
        it.el = c;
        trayPointer(c, it);
        c.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault(); e.stopPropagation();
            var w = G.screenToWorld(G.W / 2 + (Math.random() - 0.5) * 120, G.H * 0.6 + (Math.random() - 0.5) * 60);
            placeAt(it, w.x, w.y);
          }
        });
        tray.appendChild(c);
      });
    }
    function placeAt(it, x, y) {
      if (M) {
        if (G.mode === 'fight' || !it.ci || it.ci.placed) { arm(null); return; }
        MC.place(it.ci, x, y);
        var again = M.cart.find(function (c2) { return !c2.free && !c2.placed && c2.refId === it.ci.refId; });   // v6: more of the same bought? stay armed
        var wasArmed = armed === it;
        buildTray(); markPlaced(); focusStage();
        // v9 deploy: the list stays open and the next unplaced unit is armed, so he taps the ground once per unit;
        // after the last one the list closes by itself and "go" pulses
        if (wasArmed && again) { var nx = trayItems.find(function (t2) { return t2.ci === again; }); arm(nx || null); }
        else if (wasArmed && trayItems.length) arm(trayItems[0]);
        else if (!trayItems.length) { arm(null); s.classList.remove('army-open'); }
        else arm(null);
        syncDeploy();
        return;
      }
      G.add(it.kind, it.refId, x, y);
      markPlaced();   // v6: the card stays armed: tap the ground again to place another of the same (Esc / tap the card / done = stop)
      focusStage();
    }
    function markPlaced() { if (!state.settings.placedOnce) { state.settings.placedOnce = true; saveSettings(); s.classList.add('placed-once'); } }
    if (state.settings.placedOnce) s.classList.add('placed-once');
    if (M) MC.rebuildTray = function () { var had = trayItems.length; buildTray(); if (trayItems.length > had && G.mode !== 'fight') deployOpen(); else syncDeploy(); };
    /** v9 mission deploy: the list of bought units is open with the first unplaced one armed */
    function deployOpen() {
      if (!M || G.mode === 'fight') return;
      if (!trayItems.length) { syncDeploy(); return; }
      closeSheet(); closeMini();
      s.classList.add('army-open');
      arm(trayItems[0]);
      syncDeploy();
      deployKeepZoneClear();
    }
    function syncDeploy() {
      if (!M) return;
      var left = G.mode !== 'fight' ? trayItems.length : 0;
      s.classList.toggle('deploying', G.mode !== 'fight' && left > 0);
      fightB.classList.toggle('go-ready', G.mode !== 'fight' && left === 0);
    }
    /** compact: the open list is a strip on the left edge; slide the camera so the start zone is beside it */
    function deployKeepZoneClear() {
      if (!M || !isCompact() || !s.classList.contains('army-open')) return;
      var Z = G.zone; if (!Z) return;
      var sr = stage.getBoundingClientRect(), tr = tray.getBoundingClientRect();
      if (!sr.width || !tr.width) return;
      var edge = tr.right - sr.left + 10;   // the strip covers the stage up to here
      var a = G.worldToScreen(Z.x, Z.y), b = G.worldToScreen(Z.x + Z.w, Z.y + Z.h);
      var room = G.W - edge - 10, zw = b.x - a.x, dx = 0;
      if (zw <= room) { if (a.x < edge) dx = a.x - edge; else if (b.x > G.W - 10) dx = b.x - (G.W - 10); }
      else dx = a.x - edge;   // wider than the room: at least its near edge is free
      if (dx) { G.camGoal = null; G.follow = false; G.cam.x += dx / G.zoom; G.clampCam(); }
    }
    G.deployOpen = deployOpen;
    function focusStage() { try { stage.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    function inStage(e) {
      var r = stage.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    }
    function trayPointer(card, it) {
      var st = null, ghost = null;
      card.addEventListener('pointerdown', function (e) {
        if (e.button && e.button !== 0) return;
        st = { x: e.clientX, y: e.clientY, id: e.pointerId, vert: trayVertical() };
        // mouse: follow a fast flick out of the card (touch keeps native tray scrolling)
        if (e.pointerType === 'mouse') { try { card.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } }
      });
      card.addEventListener('pointermove', function (e) {
        if (!st || e.pointerId !== st.id) return;
        var dx = e.clientX - st.x, dy = e.clientY - st.y;
        if (!ghost) {
          if (Math.hypot(dx, dy) < 10) return;
          // touch: dragging along the tray scrolls it; dragging out of it picks the card up
          if (e.pointerType !== 'mouse' && (st.vert ? Math.abs(dx) < Math.abs(dy) : Math.abs(dy) < Math.abs(dx))) { st = null; return; }
          try { card.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
          closeDrawer();
          ghost = card.querySelector('.tray-art').cloneNode(true);
          ghost.className = 'drag-ghost';
          document.body.appendChild(ghost);
        }
        ghost.style.transform = 'translate(' + (e.clientX - 30) + 'px,' + (e.clientY - 60) + 'px)';
        stage.classList.toggle('drop-ok', inStage(e));
      });
      function end(e) {
        if (!st || e.pointerId !== st.id) return;
        var wasDrag = !!ghost;
        if (ghost) { ghost.remove(); ghost = null; }
        stage.classList.remove('drop-ok');
        st = null;
        if (e.type !== 'pointerup') return;
        if (wasDrag) {
          if (inStage(e)) {
            var r = stage.getBoundingClientRect(), w = G.screenToWorld(e.clientX - r.left, e.clientY - r.top);
            placeAt(it, w.x, w.y);
          }
        } else {
          say(it.name);
          if (M && G.mode !== 'fight' && it.ci) { arm(it); syncDeploy(); }   // v9 deploy: picking a card arms it (never closes the list)
          else arm(armed && armed.el === card ? null : it);
        }
      }
      card.addEventListener('pointerup', end);
      card.addEventListener('pointercancel', end);
    }
    buildTray();
    if (M) setTimeout(function () { if (G.scene) deployOpen(); }, 0);   // v9: Deploy starts with the list open
    // v6: the slim strip shows only "done" and the armed card (tap it again = back to the full list; the army button too)

    // ---- battlefield pointer input
    var cv = G.canvas;
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    var ptrs = {};       // active pointers on the canvas
    var gesture = null;  // { kind: 'pending'|'box'|'pan'|'pan2', ... }
    var LONG_MS = 450;
    function local(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function panBy(dx, dy) {
      G.camGoal = null; G.follow = false;
      G.cam.x -= dx / G.zoom; G.cam.y -= dy / (G.zoom * TILT);
      G.clampCam();
    }
    function moveOrderAt(p, queue) {
      if (!G.selected.length) return false;
      var w = G.screenToWorld(p.x, p.y);
      G.order(w.x, w.y, null, !!(queue || G.thenArmed));
      return true;
    }
    /** v10 boarding: the selected people who could get into vehicle v right now */
    function boardersFor(v) {
      if (!v || v.kind !== 'vehicle' || G.selected.indexOf(v) >= 0) return [];
      return G.selected.filter(function (q) { return q.kind === 'figure' && G.groupable(q) && G.canBoard(q, v); });
    }
    /** a vehicle the selected people can get into, at or just beside the pointer (a near miss still counts) */
    function boardTargetAt(p, pad) {
      if (!G.selected.length) return null;
      var v = G.unitAt(p.x, p.y, pad);
      return v && boardersFor(v).length ? v : null;
    }
    function clickAt(p, e, touch) {
      var u = G.unitAt(p.x, p.y, touch ? 12 : 2);
      if (!u && !armed) u = boardTargetAt(p, touch ? 22 : 14);   // just beside a vehicle with people selected = get in
      if (armed && !u) { var w = G.screenToWorld(p.x, p.y); placeAt(armed, w.x, w.y); return; }
      if (u) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) { G.toggle(u); return; }   // Shift / Ctrl + click: add to the group or take out
        // v5 groups: a TAP on a unit adds it to the group or takes it out again.
        // v10 mouse: a plain click selects ONLY that unit (Shift or Ctrl + click builds a group).
        // touch: tapping an enemy attacks with the whole group; tapping a vehicle gets the people in
        if (touch && G.selected.length && G.selected.indexOf(u) < 0 && G.command(u)) return;
        if (!touch && u.kind === 'vehicle') {   // v6: left click on a vehicle with people selected = they all get in (first order)
          var ppl = G.selected.filter(function (q) { return q.kind === 'figure' && G.groupable(q) && G.canBoard(q, u); });
          if (ppl.length && G.enter(ppl, u)) return;
        }
        if (!touch && (G.mode === 'fight' || G.mission) && !G.groupable(u) && G.selected.length && G.command(u)) return;
        if (!touch) {
          if (G.selected.length === 1 && G.selected[0] === u) return;   // already the only one: stays selected
          G.select([], true); G.toggle(u);
          return;
        }
        G.toggle(u);
        return;
      }
      if (touch) {
        var wt = G.screenToWorld(p.x, p.y), pt = G.propAt(wt.x, wt.y);
        if (pt && G.selected.length && G.fireAtProp(pt)) return;
        if (!moveOrderAt(p)) { /* nothing selected: a tap on the ground does nothing */ }
        return;
      }
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && G.selected.length) G.select([], true);
    }
    cv.addEventListener('dblclick', function (e) {   // v5: double-click = all of your units of that kind on screen
      var p = local(e), u = G.unitAt(p.x, p.y, 2);
      if (u && !armed) G.selectKind(u);
    });
    cv.addEventListener('pointerdown', function (e) {
      focusStage();
      var p = local(e);
      ptrs[e.pointerId] = { x: p.x, y: p.y, type: e.pointerType };
      try { cv.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
      var ids = Object.keys(ptrs);
      if (e.pointerType === 'mouse') {
        G.mouse.buttons = e.buttons;
        if (e.button === 1) { e.preventDefault(); gesture = { kind: 'pan', id: e.pointerId, x: p.x, y: p.y, btn: 1 }; }
        else gesture = { kind: 'pending', id: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y, btn: e.button, shift: e.shiftKey || e.ctrlKey || e.metaKey, on: (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !armed) ? G.unitAt(p.x, p.y, 2) : null };
        return;
      }
      // touch / pen
      if (ids.length >= 2) {
        if (gesture && gesture.timer) clearTimeout(gesture.timer);
        var a = ptrs[ids[0]], b = ptrs[ids[1]];
        G.box = null;
        if (gesture && gesture.kind === 'drag') endDrag();
        gesture = { kind: 'pan2', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
        return;
      }
      gesture = { kind: 'pending', id: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y, touch: true, on: armed ? null : G.unitAt(p.x, p.y, 10) };
      var gst = gesture;
      gst.timer = setTimeout(function () {
        if (gesture !== gst || gst.kind !== 'pending') return;
        gst.kind = 'box';
        G.box = { x0: gst.x0, y0: gst.y0, x1: gst.x0 + 1, y1: gst.y0 + 1 };
        try { if (navigator.vibrate) navigator.vibrate(15); } catch (er) { /* ignore */ }
      }, LONG_MS);
    });
    cv.addEventListener('pointermove', function (e) {
      var p = local(e);
      if (e.pointerType === 'mouse') {
        G.mouse.x = p.x; G.mouse.y = p.y; G.mouse.inside = true; G.mouse.buttons = e.buttons;
        if (!gesture) { cv.style.cursor = armed ? 'copy' : (G.unitAt(p.x, p.y, 2) ? 'pointer' : ''); }
      }
      if (!ptrs[e.pointerId]) return;
      var prev = ptrs[e.pointerId];
      ptrs[e.pointerId] = { x: p.x, y: p.y, type: e.pointerType };
      if (!gesture) return;
      if (gesture.kind === 'pan2') {
        var ids = Object.keys(ptrs);
        if (ids.length < 2) { panBy(p.x - prev.x, p.y - prev.y); return; }
        var a = ptrs[ids[0]], b = ptrs[ids[1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        panBy(mx - gesture.x, my - gesture.y);
        gesture.x = mx; gesture.y = my;
        var dd = Math.hypot(a.x - b.x, a.y - b.y) || 1, ratio = dd / gesture.d0;
        if (ratio > 1.3 || ratio < 0.77) { zoomStep(ratio > 1 ? 1 : -1); gesture.d0 = dd; }
        return;
      }
      if (gesture.id !== e.pointerId) return;
      if (gesture.kind === 'pan') { panBy(p.x - gesture.x, p.y - gesture.y); gesture.x = p.x; gesture.y = p.y; return; }
      if (gesture.kind === 'box') { G.box.x1 = p.x; G.box.y1 = p.y; return; }
      if (gesture.kind === 'drag') { moveDrag(p); return; }
      if (gesture.kind === 'pending') {
        var dist = Math.hypot(p.x - gesture.x0, p.y - gesture.y0);
        if (dist < (gesture.touch ? 12 : 6)) return;
        if (gesture.timer) clearTimeout(gesture.timer);
        // v10: pressing on a vehicle with people selected means "get in", also when the hand moves a little
        // before letting go (it used to turn into a drag of the vehicle and the people were dropped)
        if (gesture.on && gesture.btn !== 2 && boardersFor(gesture.on).length) { gesture.kind = 'board'; gesture.v = gesture.on; return; }
        if (gesture.on && startDrag(gesture, p)) return;
        if (gesture.touch) { gesture.kind = 'pan'; gesture.x = p.x; gesture.y = p.y; panBy(p.x - gesture.x0, p.y - gesture.y0); return; }
        if (gesture.btn === 0) { gesture.kind = 'box'; G.box = { x0: gesture.x0, y0: gesture.y0, x1: p.x, y1: p.y }; return; }
        gesture.kind = 'pan'; panBy(p.x - gesture.x0, p.y - gesture.y0); gesture.x = p.x; gesture.y = p.y;   // right / other button drag pans
      }
    });
    function ptrEnd(e) {
      var p = local(e);
      if (e.pointerType === 'mouse') G.mouse.buttons = e.buttons || 0;
      if (!ptrs[e.pointerId]) return;
      delete ptrs[e.pointerId];
      var gst = gesture;
      if (!gst) return;
      if (gst.kind === 'pan2') { if (!Object.keys(ptrs).length) gesture = null; return; }
      if (gst.id !== e.pointerId) return;
      gesture = null;
      if (gst.timer) clearTimeout(gst.timer);
      if (gst.kind === 'drag') { endDrag(e.type === 'pointerup' ? p : null); return; }
      if (gst.kind === 'board') {   // released on (or right beside) that vehicle, or after only a small slip: they get in
        if (e.type !== 'pointerup') return;
        var slip = Math.hypot(p.x - gst.x0, p.y - gst.y0), ppl2 = boardersFor(gst.v);
        if (ppl2.length && (slip < 48 || G.unitAt(p.x, p.y, 16) === gst.v)) G.enter(ppl2, gst.v);
        return;
      }
      if (e.type !== 'pointerup') { G.box = null; return; }
      if (gst.kind === 'box') {
        var list = G.unitsInBox(G.box.x0, G.box.y0, G.box.x1, G.box.y1).filter(G.groupable);   // v6: a box REPLACES the selection (Shift adds); only your own units in fights
        G.box = null;
        if (gst.shift || e.shiftKey || e.ctrlKey || e.metaKey) { var add = G.selected.slice(); list.forEach(function (u) { if (add.indexOf(u) < 0) add.push(u); }); G.select(add); }
        else G.select(list);
        return;
      }
      if (gst.kind !== 'pending') return;
      if (gst.touch) { clickAt(p, e, true); return; }
      if (gst.btn === 0) clickAt(p, e, false);
      else if (gst.btn === 2) { if (armed) arm(null); else rightClickAt(p, e.shiftKey || e.ctrlKey || e.metaKey); }
    }
    function rightClickAt(p, queue) {
      if (!G.selected.length) return;
      if (queue) { moveOrderAt(p, true); return; }   // v10: Shift + right-click = "and then go there"
      var u = G.unitAt(p.x, p.y, 4);
      if (u && G.command(u)) return;
      var wp2 = G.screenToWorld(p.x, p.y), pr = !u && G.propAt(wp2.x, wp2.y);   // v6: tank / bazooka: fire at that tree
      if (pr && G.fireAtProp(pr)) return;
      moveOrderAt(p);
    }
    /* v6: units on the field are never carried by the pointer. A drag that starts on a unit is a MOVE ORDER
     * for the selection to the release point (a dotted "go there" line while dragging; stored while paused).
     * Only exception: the mission Deploy step, where his own units may be placed by hand inside the blue zone. */
    var dragSet = null, dragOrder = false;
    function startDrag(gst, p) {
      var u = gst.on;
      if (!u || G.gone(u)) return false;
      if (G.zone && G.mode !== 'fight') {   // mission Deploy: direct placement, inside the zone only
        if (!G.mine(u) || u.locked) return false;
        if (G.selected.indexOf(u) < 0) G.select([u]);
        var w = G.screenToWorld(p.x, p.y);
        dragSet = G.selected.filter(function (x) { return !G.gone(x) && G.mine(x) && !x.locked; }).map(function (x) {
          return { u: x, ox: x.data.x - w.x, oy: x.data.y - w.y };
        });
        gst.kind = 'drag'; G.dragging = true;
        dragSet.forEach(function (d) { d.u.target = null; d.u.drive = null; d.u.board = null; d.u.vx = d.u.vy = 0; d.u.hopT = -1; });
        moveDrag(p);
        return true;
      }
      if (!G.groupable(u)) return false;
      if (G.selected.indexOf(u) < 0) G.select([u]);
      dragOrder = true; gst.kind = 'drag';
      G.dragLine = { x: p.x, y: p.y };
      return true;
    }
    function moveDrag(p) {
      if (dragOrder) { G.dragLine = { x: p.x, y: p.y }; return; }
      if (!dragSet) return;
      var w = G.screenToWorld(p.x, p.y);
      dragSet.forEach(function (d) {
        d.u.data.x = clamp(w.x + d.ox, 40, WORLD.w - 40); d.u.data.y = clamp(w.y + d.oy, 40, WORLD.h - 30);
        d.u.vx = d.u.vy = 0;
      });
    }
    function endDrag(p) {
      if (dragOrder) {
        dragOrder = false; G.dragLine = null;
        if (p) {   // released: enemy = attack, vehicle = get in, anything else = walk there
          var on = G.unitAt(p.x, p.y, 4);
          if (!(on && G.selected.indexOf(on) < 0 && G.command(on))) moveOrderAt(p);
        }
        return;
      }
      if (dragSet) dragSet.forEach(function (d) { G.resolveProps(d.u); d.u.target = null; });
      dragSet = null; G.dragging = false;
    }
    cv.addEventListener('pointerup', ptrEnd);
    cv.addEventListener('pointercancel', ptrEnd);
    cv.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') G.mouse.inside = false; });
    cv.addEventListener('auxclick', function (e) { e.preventDefault(); });
    var wheelT = 0;
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {   // ctrl+wheel (and trackpad pinch) = zoom levels
        var now = performance.now();
        if (now - wheelT > 180 && Math.abs(e.deltaY) > 0.5) { wheelT = now; zoomStep(e.deltaY < 0 ? 1 : -1); }
        return;
      }
      panBy(-(e.shiftKey ? e.deltaY : e.deltaX) * 0.8, e.shiftKey ? 0 : -e.deltaY * 0.8);
    }, { passive: false });

    // ---- keyboard
    var KEYMAP = { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right' };
    state.keyDown = function (e) {
      if (isTyping(e)) return;
      var k = (e.key || '').toLowerCase(), c = e.code || '';
      var dir = KEYMAP[k] || (!e.ctrlKey && !e.metaKey && KEYMAP[c]);
      if (dir) { G.keys[dir] = true; e.preventDefault(); return; }
      if (k === 'tab') { e.preventDefault(); G.cycle(e.shiftKey ? -1 : 1); return; }
      if (k === ' ' || c === 'Space') { e.preventDefault(); G.firing = true; return; }   // v3: Space = fire
      if (c === 'KeyH' && !e.ctrlKey && !e.metaKey) { if (!e.repeat) G.hop(); return; }
      if (c === 'KeyF' && !e.ctrlKey && !e.metaKey) { if (!e.repeat) G.flip(); return; }
      if (c === 'KeyE' && !e.ctrlKey && !e.metaKey) { if (!e.repeat && !G.enterNearest()) bump(inB); return; }
      if (c === 'KeyX' && !e.ctrlKey && !e.metaKey) { if (!e.repeat && !G.exit().length) bump(outB); return; }
      if (c === 'KeyT' && !e.ctrlKey && !e.metaKey) { if (!e.repeat) { if (G.flipTeam()) { sfx('click'); say('team'); syncObj(false); } else bump(teamB); } return; }
      if ((k === '+' || k === '=' || c === 'NumpadAdd') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (!e.repeat) zoomStep(1, true); return; }
      if ((k === '-' || k === '_' || c === 'NumpadSubtract') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (!e.repeat) zoomStep(-1, true); return; }
      if (k === 'delete' || k === 'backspace') { e.preventDefault(); if (M) { MC.unplace(G.selected.slice()); return; } if (G.selected.length) G.remove(G.selected.slice()); return; }
      if (k === 'home') { e.preventDefault(); G.centerOnSelection(true); return; }
      if (c === 'KeyG' && !e.repeat && !e.ctrlKey && !e.metaKey) { toggleFight(); return; }
      if (k === 'escape') { G.select([], true); arm(null); return; }
      if (c === 'KeyA' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); G.selectAll(); return; }
      if (c === 'KeyP' && !e.repeat) { togglePause(); }
    };
    if (ON) { var kd0 = state.keyDown; state.keyDown = function (e) { if (e.code === 'KeyT') return; kd0(e); }; }
    state.keyUp = function (e) {
      if (e.blurAll) { G.keys.up = G.keys.down = G.keys.left = G.keys.right = false; G.firing = false; return; }
      var k = (e.key || '').toLowerCase(), c = e.code || '';
      if (k === ' ' || c === 'Space') G.firing = false;
      var dir = KEYMAP[k] || KEYMAP[c];
      if (dir) G.keys[dir] = false;
    };

    // ---- save / load / clear
    function saveScene() {
      var name = nameInput.value.trim().slice(0, 20);
      if (!name) { name = newScene().name; nameInput.value = name; }
      G.scene.name = name;
      var snap = G.snapshot();
      if (G.mode === 'fight' && G.lineup) { snap = clone(G.lineup); snap.name = name; snap.terrain = G.scene.terrain; snap.updatedAt = Date.now(); }   // nothing lost mid-fight
      call('saveScene', snap).then(function (saved) {
        saved = (saved && saved.id) ? saved : snap;
        var i = -1;
        state.scenes.forEach(function (sc, k) { if (sc.id === saved.id) i = k; });
        if (i >= 0) state.scenes[i] = saved; else state.scenes.push(saved);
        pop('check');
      }, function () { pop('x', 'bad'); });
    }
    function loadInto(sc) {
      hideBanner(); if (G.obj) { G.obj.destroy(); G.obj = null; } G.mode = 'setup'; G.lineup = null; G.over = false;
      state.playScene = normScene(clone(sc));
      G.load(state.playScene);
      syncObj(true);
      syncFight();
      nameInput.value = state.playScene.name || '';
      syncTerrain(); syncSel();
      sizeMini(); drawMini(true);
    }
    function clearScene() {
      sure('clear').then(function (yes) {
        if (!yes) return;
        loadInto(newScene(G.scene.terrain));
      });
    }
    function openLoad() {
      modal(function (card, close) {
        card.classList.add('load-sheet');
        var list = h('div', 'scene-list');
        var scenes = state.scenes.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        if (!scenes.length) list.appendChild(emptyState('flag', 'empty'));
        scenes.forEach(function (sc) {
          var item = h('div', 'scene-item');
          var b = h('button', 'scene-card');
          b.type = 'button';
          b.setAttribute('aria-label', (sc && sc.name) || '');
          b.appendChild(scenePreview(sc, 220, 104));
          b.appendChild(h('span', 'scene-name-l', (sc && typeof sc.name === 'string') ? sc.name : ''));
          b.addEventListener('click', function () {
            say(sc.name || 'battle');
            loadInto(sc);
            close();
            focusStage();
          });
          item.appendChild(b);
          var del = btn({
            icon: 'trash', word: 'delete', cls: 'red tiny', onClick: function () {
              close();
              sure('trash').then(function (yes) {
                if (!yes) { openLoad(); return; }
                call('deleteScene', sc.id).then(function () {
                  state.scenes = state.scenes.filter(function (x) { return x.id !== sc.id; });
                  openLoad();
                }, function () { pop('x', 'bad'); });
              });
            }
          });
          item.appendChild(del);
          list.appendChild(item);
        });
        card.appendChild(list);
        card.appendChild(btn({ icon: 'x', word: 'close', cls: 'grey close-x', onClick: function () { close(); } }));
      });
    }

    var ro = null;
    function onResize() { G.resize(false); sizeMini(); drawMini(true); syncZoom(); placeControls(); }
    if (window.ResizeObserver) { ro = new ResizeObserver(onResize); ro.observe(stage); }
    else window.addEventListener('resize', onResize);
    if (!M) { syncFpBtns(); syncObj(true); }
    sizeMini(); drawMini(true);
    placeControls();
    G.start();
    focusStage();
    state.cleanup = function () {
      G.stop();
      if (ro) ro.disconnect(); else window.removeEventListener('resize', onResize);
      if (CQ) { try { if (CQ.removeEventListener) CQ.removeEventListener('change', onCQ); else CQ.removeListener(onCQ); } catch (e) { /* ignore */ } }
      if (MC) { MC.destroy(); game = null; currentMC = null; return; }
      if (state.playScene) state.playScene = (G.mode === 'fight' && G.lineup) ? normScene(clone(G.lineup)) : G.snapshot();
      game = null;
    };
  }

  /** GM: the score under a win banner: captures per team, or held time m:ss */
  function objScore(O, winner) {
    var row = h('div', 'win-score');
    O.teams.forEach(function (t) {
      var c = h('div', 'ws-team t-' + t + (t === winner ? ' win' : ''));
      c.appendChild(iconEl(O.mode === 'flags' ? 'flag' : 'pole', 'ws-ic'));
      c.appendChild(h('span', 'ws-n', O.mode === 'flags' ? String(O.score[t] || 0) : mmss(O.held[t] || 0)));
      row.appendChild(c);
    });
    return row;
  }
  /** Small picture of a saved battle for the load list: the whole board + its units. */
  function scenePreview(raw, w, hgt) {
    var sc = normScene(raw);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var c = h('canvas', 'mini-stage');
    c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr);
    c.style.width = w + 'px'; c.style.height = hgt + 'px';
    var T = TERRAINS[sc.terrain] || TERRAINS.winter, SZ = sceneSize(sc), L = makeLayout(T, sc.seed, SZ);
    var s = Math.min(w / SZ.w, hgt / (SZ.h * TILT + CLIFF)) * dpr;
    var offX = (c.width - SZ.w * s) / 2, offY = (c.height - (SZ.h * TILT + CLIFF) * s) / 2;
    var x = c.getContext('2d');
    var pmap = partsById();
    var sprites = [];
    var uids = {};
    sc.units.forEach(function (d) { uids[d.uid] = d.kind; });
    sc.units.forEach(function (d) {
      var e = null;
      if (d.kind === 'figure' && d.in && uids[d.in] === 'vehicle') return;   // riding inside a vehicle
      if (d.kind === 'figure') { var f = figById(d.refId); if (f) e = figureSprite(d.team && d.team !== f.team ? Object.assign({}, f, { team: d.team }) : f, pmap); }
      else { var p = pmap[d.refId]; if (p) e = vehicleSprite(p); }
      if (e) sprites.push({ d: d, e: e });
    });
    function draw() {
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = T.void; x.fillRect(0, 0, c.width, c.height);
      var board = document.createElement('canvas');
      board.width = Math.ceil(SZ.w * s); board.height = Math.ceil((SZ.h * TILT + CLIFF) * s);
      paintBoard(board.getContext('2d'), T, L, s, false);
      x.drawImage(board, offX, offY);
      var items = L.props.filter(function (p) { return !PROP_TYPES[p.kind].hidden; }).map(function (p) { return { y: p.y, p: p }; });
      sprites.forEach(function (sp) { if (sp.e.c) items.push({ y: sp.d.y, u: sp }); });
      items.sort(function (a, b) { return a.y - b.y; });
      items.forEach(function (it) {
        if (it.p) {
          var p = it.p, im = propSprite(T, p.kind, p.v), k = s * p.s / im.res;
          x.drawImage(im, offX + p.x * s - im.ax * k, offY + p.y * TILT * s - im.ay * k, im.width * k, im.height * k);
        } else {
          var d = it.u.d, im2 = it.u.e.c, iw = im2.naturalWidth || im2.width, ih = im2.naturalHeight || im2.height, kk, ax, ay;
          if (d.kind === 'figure') { kk = PERSON_H / im2.rigH * s * 1.6; ax = im2.anchorX; ay = im2.anchorY; }
          else { var ww = Math.min(VEHICLE_W, 210 * iw / ih); kk = ww / iw * s * 1.6; ax = iw / 2; ay = ih; }
          x.save(); x.translate(offX + d.x * s, offY + d.y * TILT * s); x.scale(kk * (d.facing === -1 ? -1 : 1), kk);
          x.drawImage(im2, -ax, -ay, iw, ih); x.restore();
        }
      });
    }
    draw();
    var pending = sprites.filter(function (sp) { return !sp.e.c; });
    if (pending.length) Promise.all(pending.map(function (sp) { return sp.e.p; })).then(function () { if (c.isConnected) draw(); });
    return c;
  }

  /* ================================================================
   * v4 MISSIONS: map -> card -> shop -> checkout maths -> deploy -> fight -> result
   * Coins, limits and maths live only here; free play is untouched.
   * ================================================================ */
  function progress() {
    if (!MS()) return { coins: 0, stars: 0, done: {}, slots: 4 };
    if (!state.settings.progress || typeof state.settings.progress !== 'object' || !state.settings.progress.done) state.settings.progress = MS().normProgress(state.settings.progress);
    return state.settings.progress;
  }
  function mathLevel() { return MS() ? MS().normMathLevel(state.settings.mathLevel) : 2; }
  function addCoins(n) { var p = progress(); p.coins += n; saveSettings(); }
  function ensureMissionFigs(def) {
    if (!MS()) return;
    MS().missionFigures(def).forEach(function (f) { VFIGS[f.id] = f; });
  }
  function figWeapon(fig, pmap) {
    var found = null;
    ['itemL', 'itemR'].forEach(function (k) {   // character's right hand (itemL) first
      var sl = fig && fig.slots && fig.slots[k], part = sl && sl.partId && pmap[sl.partId];
      if (!part || (found && found !== 'tool')) return;
      var w = (typeof part.weapon === 'string' && WEAPONS.hasOwnProperty(part.weapon)) ? part.weapon : 'rifle';
      if (!found || w !== 'tool') found = w;
    });
    return found || 'fists';
  }
  function figWeapons(fig, pmap) {
    var out = [];
    ['itemL', 'itemR'].forEach(function (k) {
      var sl = fig && fig.slots && fig.slots[k], part = sl && sl.partId && pmap[sl.partId];
      if (!part) return;
      out.push((typeof part.weapon === 'string' && WEAPONS.hasOwnProperty(part.weapon)) ? part.weapon : 'rifle');
    });
    return out;
  }
  function vehiclePartFor(v) {
    var A = VA();
    if (A && A.TYPES && A.TYPES[v]) return A.TYPES[v].id;
    return { tank: 'b-vehicle-1', truck: 'b-vehicle-2', jeep: 'b-vehicle-3' }[v] || 'b-vehicle-2';
  }
  function missionChip(def) {
    var c = h('div', 'title-chip mission-chip');
    c.appendChild(iconEl('star'));
    c.appendChild(h('span', 'mnum', String(def.n)));
    c.setAttribute('aria-label', 'mission ' + def.n);
    c.addEventListener('click', function () { say(def.title); });
    return c;
  }
  function coinChip(n, cls) {
    var c = h('div', 'coin-chip ' + (cls || ''));
    c.appendChild(iconEl('coin'));
    c.appendChild(h('span', 'cn', String(n)));
    return c;
  }

  /** Place-value picture: tens as stacked-coin columns, ones as single coins. Coins past `over` are red. */
  /* v6 one picture language for numbers (everywhere): gold pieces = value, nothing else.
   * single coin = 1, short stack = 5, tall stack = 10, wrapped roll = 100 (told apart by shape and a pip face,
   * never by numerals). A number is drawn with the fewest pieces: hundreds, tens, at most one five, at most four singles. */
  function splitPieces(n) {
    n = Math.max(0, Math.floor(n));
    var out = [], k;
    for (k = 0; k < Math.floor(n / 100); k++) out.push(100);
    var r = n % 100;
    for (k = 0; k < Math.floor(r / 10); k++) out.push(10);
    r = r % 10;
    if (r >= 5) { out.push(5); r -= 5; }
    for (k = 0; k < r; k++) out.push(1);
    return out;
  }
  function pipFace(v) {   // one dot / a five face / two five faces / a knot on the roll
    var f = h('span', 'pips p' + v);
    if (v === 100) { f.appendChild(h('span', 'knot')); return f; }
    var n = v === 1 ? 1 : 5, faces = v === 10 ? 2 : 1;
    for (var k = 0; k < faces; k++) { var face = h('span', 'face f' + n); for (var i = 0; i < n; i++) face.appendChild(h('span', 'pip')); f.appendChild(face); }
    return f;
  }
  function pieceArt(v) {
    var e = h('span', 'pc pc' + v);
    e.setAttribute('data-v', String(v));
    var body = h('span', 'pc-body');
    var bands = v === 5 ? 1 : v === 10 ? 2 : v === 100 ? 1 : 0;
    for (var b = 0; b < bands; b++) body.appendChild(h('span', 'band b' + b));
    e.appendChild(body);
    e.appendChild(pipFace(v));
    return e;
  }
  /** a number as pieces. o: { cls, ghost (take-away look), over (value from which pieces turn red) } */
  function piecesFor(n, o) {
    o = o || {};
    n = Math.max(0, Math.floor(n));
    var el = h('div', 'pieces' + (o.cls ? ' ' + o.cls : '') + (o.ghost ? ' ghost' : ''));
    var gold = o.over != null ? Math.min(n, o.over) : n, red = n - gold;
    splitPieces(gold).forEach(function (v) { el.appendChild(pieceArt(v)); });
    if (red > 0) splitPieces(red).forEach(function (v) { var p = pieceArt(v); p.classList.add('over'); el.appendChild(p); });
    if (!n) el.appendChild(h('span', 'pc pc-empty'));
    return el;
  }
  function coinStacks(n, o) { return piecesFor(n, o); }   // (old name, same picture language)
  /** "key": the one place numerals sit next to pieces; never about the current question */
  function pieceLegend() {
    modal(function (card, close) {
      card.classList.add('legend-card');
      [[1, 'one'], [5, 'five'], [10, 'ten'], [100, 'one hundred'], ['tray', 'one group']].forEach(function (L) {
        var row = h('button', 'legend-row'); row.type = 'button';
        var pic = h('span', 'legend-pic');
        if (L[0] === 'tray') { var t = h('span', 'm-tray legend-tray'); t.appendChild(pieceArt(1)); t.appendChild(pieceArt(1)); pic.appendChild(t); }
        else pic.appendChild(pieceArt(L[0]));
        row.appendChild(pic);
        row.appendChild(h('span', 'legend-n', L[0] === 'tray' ? '' : String(L[0])));
        if (L[0] === 'tray') row.lastChild.appendChild(iconEl('all'));
        row.setAttribute('aria-label', L[1]);
        row.addEventListener('click', function () { say(L[1]); bump(row, 'pop'); });
        card.appendChild(row);
      });
      var r2 = h('div', 'row center');
      r2.appendChild(btn({ icon: 'check', word: 'ok', cls: 'blue', onClick: function () { close(); } }));
      card.appendChild(r2);
    }, { cls: 'legend-modal' });
  }


  /** A word-by-word briefing: highlighted as it is spoken; tapping a word says that word. */
  var trackSeq = 0;
  function speakTracked(text, spans) {
    var seq = ++trackSeq;
    function hl(i) { if (seq !== trackSeq) return; spans.forEach(function (s, k) { s.classList.toggle('now', k === i); }); }
    if (!state.settings.speak) return;
    var starts = [], acc = 0;
    spans.forEach(function (s) { starts.push(acc); acc += s.textContent.length + 1; });
    function wordAtChar(ci) { var w = 0; for (var i = 0; i < starts.length; i++) if (starts[i] <= ci) w = i; return w; }
    function timed() {
      var t = 0;
      spans.forEach(function (s, i) { setTimeout(function () { hl(i); }, t); t += 330 + s.textContent.length * 55; });
      setTimeout(function () { hl(-1); }, t + 200);
    }
    function synth() {
      try {
        var ss = window.speechSynthesis;
        if (!ss || typeof window.SpeechSynthesisUtterance !== 'function') { timed(); return; }
        ss.cancel();
        var u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'en-US'; u.rate = 0.9;
        var got = false;
        u.onboundary = function (e) { if (e.name === 'word' || e.charIndex != null) { got = true; hl(wordAtChar(e.charIndex)); } };
        u.onend = function () { hl(-1); };
        ss.speak(u);
        setTimeout(function () { if (!got && seq === trackSeq) timed(); }, 900);   // some voices send no word events
      } catch (e) { timed(); }
    }
    var c = window.claude;
    if (!c || typeof c.use !== 'function') { synth(); return; }
    var quick = new Promise(function (res) { setTimeout(function () { res(null); }, 500); });
    Promise.race([Promise.resolve(c.use('tts')).catch(function () { return null; }), quick]).then(function (t) {
      if (seq !== trackSeq) return;
      if (!t || typeof t.speak !== 'function') { synth(); return; }
      var off = null;
      try { if (typeof t.onPosition === 'function') off = t.onPosition(function (e) { hl(wordAtChar(Math.floor((e.ms || 0) / 68))); }); } catch (e) { off = null; }
      var p;
      try { p = t.speak(text, { rate: 0.9 }); } catch (e) { p = Promise.reject(e); }
      var done = function () { try { if (off) off(); } catch (e) { /* ignore */ } hl(-1); };
      if (!off) timed();
      Promise.resolve(p).then(done, done);
    });
  }
  function wordLine(text, cls) {
    var line = h('div', 'words ' + (cls || ''));
    var spans = [];
    text.split(' ').forEach(function (w) {
      var sp = h('span', 'word', w);
      sp.addEventListener('click', function (e) { e.stopPropagation(); say(w.replace(/[^A-Za-z0-9']/g, '')); });
      line.appendChild(sp); line.appendChild(document.createTextNode(' '));
      spans.push(sp);
    });
    line._spans = spans;
    return line;
  }

  /* ---------------- MAP ---------------- */
  var MAP_POS = [[7, 74], [15, 34], [23, 72], [33, 30], [41, 70], [49, 30], [57, 70], [67, 30], [75, 70], [83, 30], [90, 72], [95, 28]];
  function renderMissions() {
    var s = h('div', 'screen screen-missions');
    var bar = topbar({});
    var pr = progress();
    bar.appendChild(coinChip(pr.coins, 'big'));
    var st = h('div', 'coin-chip star-chip big'); st.appendChild(iconEl('star')); st.appendChild(h('span', 'cn', String(pr.stars))); bar.appendChild(st);
    s.appendChild(bar);
    var box = h('div', 'map-box');
    ['winter', 'desert', 'forest'].forEach(function (t) { var b = h('div', 'map-band band-' + t); b.appendChild(iconEl(TERRAINS[t].icon, 'band-ic')); box.appendChild(b); });
    if (!MS()) { box.appendChild(emptyState('star', 'missions')); s.appendChild(box); APP.appendChild(s); return; }
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'map-path'); svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none');
    var d = '';
    MAP_POS.forEach(function (p, i) { d += (i ? ' L' : 'M') + p[0] + ' ' + p[1]; });
    var path = document.createElementNS(NS, 'path'); path.setAttribute('d', d); svg.appendChild(path);
    box.appendChild(svg);
    var open = MS().firstOpen(pr);
    MS().MISSIONS.forEach(function (m, i) {
      var b = h('button', 'mbadge terr-' + m.terrain);
      b.type = 'button';
      b.style.left = MAP_POS[i][0] + '%'; b.style.top = MAP_POS[i][1] + '%';
      b.setAttribute('aria-label', 'mission ' + m.n);
      b.setAttribute('data-m', m.id);
      var disc = h('span', 'mdisc');
      disc.appendChild(h('span', 'mn', String(m.n)));
      b.appendChild(disc);
      var stars = h('span', 'mstars'), got = pr.done[m.id] || 0;
      for (var k = 0; k < 3; k++) { var si = iconEl('star', 'ms' + (k < got ? ' got' : '')); stars.appendChild(si); }
      b.appendChild(stars);
      var isOpen = i <= open;
      if (!isOpen) { b.classList.add('locked'); var lk = iconEl('lock', 'mlock'); disc.appendChild(lk); }
      if (i === open) b.classList.add('next');
      if (isOpen && window.BBWords && MS().needsWord(pr, m)) { b.classList.add('wordlock'); var wl = h('span', 'mword'); wl.appendChild(h('span', 'mabc', 'abc')); wl.appendChild(iconEl('lock')); disc.appendChild(wl); }
      b.addEventListener('click', function () {
        if (!isOpen) { bump(b); say('locked'); return; }
        sfx('click');
        startMission(m);
      });
      box.appendChild(b);
    });
    s.appendChild(box);
    APP.appendChild(s);
    state.keyDown = function (e) {
      if (isTyping(e)) return;
      if (e.key === 'Enter' && open < MS().MISSIONS.length) startMission(MS().MISSIONS[open]);
    };
    var nx = box.querySelector('.mbadge.next');
    if (nx && !TOUCH) setTimeout(function () { try { nx.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 0);
  }
  function startMission(def) {
    ensureMissionFigs(def);
    if (!state.mrun || state.mrun.def !== def) state.mrun = { def: def, cart: givenCart(def) };
    go(window.BBWords && MS().needsWord(progress(), def) ? 'word' : 'mcard');   // v5: spelling gate on new missions
  }
  function givenCart(def) {
    var A = VA();
    return (def.given || []).map(function (g) {
      var id = vehiclePartFor(g.v);
      return { kind: 'vehicle', refId: id, name: (A && A.TYPES[g.v] ? A.TYPES[g.v].name : g.v), price: 0, free: true, vtype: g.v, given: g };
    });
  }

  /** v6: in Missions everyone he buys fights for blue, whatever team the saved figure has (the saved figure is not changed) */
  function asBlue(f) { return f && f.team === 'red' ? Object.assign({}, f, { team: 'blue' }) : f; }
  /* ---------------- CARD ---------------- */
  function goalArt(def) {
    var art = h('div', 'goal-art goal-' + def.goal);
    var pmap = partsById();
    function figs(ids, max, cls) {
      var row = h('div', 'goal-figs ' + (cls || ''));
      var fh = window.innerHeight <= 300 ? 54 : window.innerHeight <= 520 ? 88 : (cls && cls.indexOf('small') >= 0 ? 130 : 220);
      ids.slice(0, max).forEach(function (id) { var f = figById(id); if (f) row.appendChild(window.Figure.render(f, pmap, { height: fh })); });
      if (ids.length > max) row.appendChild(h('span', 'goal-more', '+' + (ids.length - max)));
      return row;
    }
    function veh(v, team, needsDriver) {
      var part = pmap[vehiclePartFor(v)], w = h('div', 'goal-veh ' + (team || ''));
      if (part) { var im = h('img'); im.alt = ''; im.src = window.Figure.urlOf(part); w.appendChild(im); }
      if (needsDriver) { var dr = h('span', 'goal-driver'); dr.appendChild(iconEl('person')); w.appendChild(dr); }   // v6: bring someone to drive it
      return w;
    }
    function ic(name, cls) { var e = iconEl(name, 'goal-ic ' + (cls || '')); return e; }
    function arrow() { return ic('right', 'goal-arrow'); }
    var reds = (def.red || []).map(function (u) { return u.fig; });
    (def.redVehicles || []).forEach(function (v) { reds = reds.concat(v.figs || []); });
    var g = def.goal;
    if (g === 'beat') {
      (def.redVehicles || []).forEach(function (v) { art.appendChild(veh(v.v, 'red')); });
      art.appendChild(figs((def.red || []).map(function (u) { return u.fig; }), 5, 'red'));
    } else if (g === 'guard') {
      art.appendChild(veh(def.given[0].v, 'blue')); art.appendChild(ic('heart', 'gi-pink')); art.appendChild(figs(reds, 3, 'red'));
    } else if (g === 'hold') {
      art.appendChild(ic('person', 'gi-blue')); art.appendChild(arrow()); art.appendChild(ic('flag', 'gi-yellow big'));
    } else if (g === 'rescue') {
      art.appendChild(ic('person', 'gi-blue')); art.appendChild(arrow()); art.appendChild(figs([def.captive.fig], 1, 'friend')); art.appendChild(figs(reds, 3, 'red'));
    } else if (g === 'cross') {
      art.appendChild(veh(def.given[0].v, 'blue', true)); art.appendChild(arrow());
      if (def.blockades) { var bw2 = h('div', 'goal-veh red'); var bim = h('img'); bim.alt = ''; try { bim.src = blockadeSprite().toDataURL(); } catch (e) { /* ignore */ } bw2.appendChild(bim); art.appendChild(bw2); art.appendChild(arrow()); }
      art.appendChild(ic('flag', 'gi-yellow big'));
    } else if (g === 'reach') {
      art.appendChild(ic('person', 'gi-blue')); art.appendChild(arrow()); art.appendChild(figs(reds, 3, 'red')); art.appendChild(arrow()); art.appendChild(ic('flag', 'gi-yellow big'));
    } else if (g === 'waves') {
      var wv = h('div', 'goal-waves');
      (def.waves || []).forEach(function (wave) { wv.appendChild(figs(wave.map(function (u) { return u.fig; }), 3, 'red small')); });
      art.appendChild(wv);
    } else if (g === 'crates') {
      var cr = h('div', 'goal-crates');
      (def.crates || []).forEach(function () { cr.appendChild(ic('crate', 'crate')); });
      art.appendChild(cr); art.appendChild(figs(reds, 4, 'red'));
    } else if (g === 'heli') {
      art.appendChild(veh(def.given[0].v, 'blue', true)); art.appendChild(arrow());
      art.appendChild(figs((def.stranded || []).map(function (q) { return q.fig; }), 2, 'friend')); art.appendChild(arrow()); art.appendChild(ic('house', 'gi-blue big'));
    }
    return art;
  }
  function bonusArt(def) {
    var b = h('div', 'bonus-art');
    var k = def.bonus, main, mark = null, num = null;
    var map = { noLoss: 'heart', vehHalf: 'vehicle', fewUnits: 'person', spendUnder: 'coin', noVehicle: 'vehicle', friendLives: 'heart',
      vehNeverHalf: 'vehicle', noCrate: 'crate', firstTry: 'check', fast: 'bolt', survive3: 'person' };
    main = map[k] || 'star';
    if (k === 'noVehicle' || k === 'noCrate') mark = 'none';
    if (k === 'vehHalf' || k === 'vehNeverHalf') mark = 'heart';
    if (k === 'fewUnits') num = '< 3';
    if (k === 'spendUnder') num = '< ' + def.spendUnder;
    if (k === 'firstTry') num = '1';
    if (k === 'survive3') num = '3+';
    var star = iconEl('star', 'bonus-star'); b.appendChild(star);
    b.appendChild(h('span', 'bonus-plus', '+'));
    b.appendChild(iconEl(main, 'bonus-ic'));
    if (mark) b.appendChild(iconEl(mark, 'bonus-mark' + (mark === 'none' ? ' cross' : '')));
    if (num) b.appendChild(h('span', 'bonus-num', num));
    b.setAttribute('data-bonus', k);
    return b;
  }
  function renderMissionCard() {
    var M = state.mrun;
    if (!M) { go('missions'); return; }
    var def = M.def;
    if (window.BBWords && MS().needsWord(progress(), def)) { go('word'); return; }   // v5: word first
    ensureMissionFigs(def);
    var s = h('div', 'screen screen-mcard terr-' + def.terrain);
    var bar = topbar({ backIcon: 'map', backWord: 'map', onBack: function () { go('missions'); } });
    bar.appendChild(missionChip(def));
    s.appendChild(bar);
    var card = h('div', 'mcard');
    var titleLine = wordLine(def.title, 'mtitle');
    var speakAll = function () {
      if (state.settings.readingLevel === 3) speakTracked(def.title + '. ' + def.brief, titleLine._spans.concat(brief ? brief._spans : []));
      else say(def.title);
    };
    titleLine.addEventListener('click', speakAll);
    var head = h('div', 'mcard-head');
    var tb = h('div', 'mcard-terr'); tb.appendChild(iconEl(TERRAINS[def.terrain].icon)); head.appendChild(tb);
    head.appendChild(titleLine);
    var spk = btn({ icon: 'speaker', word: 'say', cls: 'small yellow', silent: true, onClick: speakAll });
    head.appendChild(spk);
    card.appendChild(head);
    var brief = null;
    if (state.settings.readingLevel === 3) { brief = wordLine(def.brief, 'mbrief'); card.appendChild(brief); }
    card.appendChild(goalArt(def));
    var foot = h('div', 'mcard-foot');
    foot.appendChild(bonusArt(def));
    foot.appendChild(coinChip(def.budget, 'budget'));
    var nx = btn({ icon: 'right', word: 'next', cls: 'green big next-arrow', onClick: function () { go('shop'); } });
    foot.appendChild(nx);
    card.appendChild(foot);
    s.appendChild(card);
    APP.appendChild(s);
    setTimeout(speakAll, 250);
    state.keyDown = function (e) { if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); go('shop'); } };
  }

  /* ---------------- SHOP ---------------- */
  function shopStock() {
    var pmap = partsById(), out = [];
    var figs = state.figures.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (!figs.length && MS()) { figs = MS().diceSoldiers(); figs.forEach(function (f) { VFIGS[f.id] = f; }); }
    figs.forEach(function (f) {
      var w = figWeapon(f, pmap), both = figWeapons(f, pmap);
      out.push({ kind: 'figure', refId: f.id, name: f.name || '', price: MS().personPrice(both[0] || 'fists', both[1] || null), weapon: w, fig: f });   // v6: both hands are paid for
    });
    partsForSlot('vehicle').forEach(function (p) { out.push({ kind: 'vehicle', refId: p.id, name: p.name || 'vehicle', price: MS().vehiclePrice(p), vtype: p.vtype || null, part: p }); });
    return out;
  }
  function cartCost(cart) { var c = 0; cart.forEach(function (ci) { if (!ci.free) c += ci.price; }); return c; }
  function cartPeople(cart) { return cart.filter(function (ci) { return ci.kind === 'figure'; }).length; }
  function slotLimit(def) { return def.slots || progress().slots; }
  var WEAPON_ICON = { fists: 'hands', knife: 'item', pistol: 'item', smg: 'item', rifle: 'item', mg: 'item', sniper: 'find', bazooka: 'pow', tool: 'item' };
  function renderShop() {
    var M = state.mrun;
    if (!M) { go('missions'); return; }
    var def = M.def;
    var s = h('div', 'screen screen-shop');
    var bar = topbar({ backIcon: 'back', backWord: 'back', onBack: function () { go('mcard'); } });
    bar.appendChild(missionChip(def));
    var budgetChip = coinChip(def.budget, 'budget big');
    budgetChip.addEventListener('click', function () { say(def.budget + ' coins'); });
    bar.appendChild(budgetChip);
    var slotChip = h('div', 'coin-chip slot-chip big'); slotChip.appendChild(iconEl('person'));
    var slotN = h('span', 'cn'); slotChip.appendChild(slotN);
    bar.appendChild(slotChip);
    s.appendChild(bar);
    if (!state.loaded) { var l = h('div', 'shop-body'); needData(l, function () {}); s.appendChild(l); APP.appendChild(s); return; }
    var body = h('div', 'shop-body');
    var grid = h('div', 'shop-grid');
    var pmap = partsById();
    var stock = shopStock();
    stock.forEach(function (it) {
      var c = h('button', 'shop-card kind-' + it.kind);
      c.type = 'button';
      c.setAttribute('aria-label', it.name);
      c.setAttribute('data-ref', it.refId);
      var art = h('div', 'shop-art');
      if (it.fig) art.appendChild(window.Figure.render(asBlue(it.fig), pmap, { height: 84 }));   // v6: everyone he buys fights for blue
      else { var im = h('img'); im.alt = ''; im.draggable = false; im.src = window.Figure.urlOf(it.part); art.appendChild(im); }
      c.appendChild(art);
      c.appendChild(h('span', 'shop-name', it.name));
      var pr = h('span', 'shop-price'); pr.appendChild(h('span', 'pn', String(it.price))); pr.appendChild(iconEl('coin')); c.appendChild(pr);
      c.addEventListener('click', function () {
        if (it.kind === 'figure' && cartPeople(M.cart) >= slotLimit(def)) { bump(slotChip); bump(c); sfx('click'); return; }
        M.cart.push({ kind: it.kind, refId: it.refId, name: it.name, price: it.price, weapon: it.weapon || null, vtype: it.vtype || null });
        sfx('coin');
        say(it.name ? it.name + ', ' + it.price : String(it.price));
        sync(true);
      });
      grid.appendChild(c);
    });
    body.appendChild(grid);
    s.appendChild(body);
    // cart row: items, coin-stack running cost, pay
    var cartRow = h('div', 'cart-row');
    var items = h('div', 'cart-items');
    var costBox = h('div', 'cost-box');
    var pay = btn({ icon: 'check', word: 'pay', cls: 'green pay-btn', onClick: function () {
      var cost = cartCost(M.cart);
      if (cost > def.budget) { bump(costBox); bump(pay); return; }
      if (!cartPeople(M.cart)) {   // v6: a vehicle cannot move without someone to drive it
        Array.prototype.forEach.call(items.querySelectorAll('.cart-item.kind-vehicle'), function (b2) { b2.classList.remove('shake'); void b2.offsetWidth; b2.classList.add('shake'); });
        slotChip.classList.add('need-person'); bump(slotChip); setTimeout(function () { slotChip.classList.remove('need-person'); }, 900);
        sfx('click'); say('driver');
        return;
      }
      go('checkout');
    } });
    cartRow.appendChild(items); cartRow.appendChild(costBox); cartRow.appendChild(pay);
    s.appendChild(cartRow);
    function sync(added) {
      clear(items);
      var nP = cartPeople(M.cart), lim = slotLimit(def);
      slotN.textContent = nP + ' / ' + lim;
      slotChip.classList.toggle('full', nP >= lim);
      if (!M.cart.length) items.appendChild(iconEl('cart', 'cart-empty'));
      M.cart.forEach(function (ci, k) {
        var b = h('button', 'cart-item kind-' + ci.kind + (ci.free ? ' free' : ''));
        b.type = 'button';
        b.setAttribute('aria-label', ci.name);
        var a = h('div', 'cart-art');
        if (ci.kind === 'figure') { var f = figById(ci.refId); if (f) a.appendChild(window.Figure.render(asBlue(f), pmap, { height: 46 })); }
        else { var part = pmap[ci.refId]; if (part) { var im = h('img'); im.alt = ''; im.src = window.Figure.urlOf(part); a.appendChild(im); } }
        b.appendChild(a);
        if (ci.free) { var fr = h('span', 'cart-free'); fr.appendChild(iconEl('heart')); b.appendChild(fr); }
        else b.appendChild(h('span', 'cart-price', String(ci.price)));
        b.addEventListener('click', function () {
          if (ci.free) { bump(b); return; }
          M.cart.splice(k, 1); sfx('click'); sync(false);
        });
        items.appendChild(b);
      });
      if (added) { var last = items.lastChild; if (last && last.scrollIntoView) try { last.scrollIntoView({ block: 'nearest', inline: 'end' }); } catch (e) { /* ignore */ } }
      clear(costBox);
      var cost = cartCost(M.cart), over = cost > def.budget;
      costBox.appendChild(coinStacks(cost, { over: def.budget, cls: 'cost-stacks' }));
      var num = h('div', 'cost-num' + (over ? ' over' : ''));
      num.appendChild(h('span', 'cost-n', String(cost)));
      num.appendChild(h('span', 'cost-of', '/ ' + def.budget));
      costBox.appendChild(num);
      costBox.classList.toggle('over', over);
      pay.disabled = over || !M.cart.length;
      pay.classList.toggle('dim', !nP);
      if (over && added) { bump(costBox); }
    }
    sync(false);
    APP.appendChild(s);
    state.keyDown = function (e) { if (e.key === 'Enter') { e.preventDefault(); pay.click(); } };
  }

  /* ---------------- MATHS PANEL (checkout + crates) ----------------
   * v5: the game never tells him the answer. No count-aloud, no copy, no placeholder: the panel
   * shows the QUESTION (numerals, sign, coin pictures), reads the question on "hear", and offers
   * a coin mat to model it himself. Wrong = gentle shake, box clears, try again (unlimited).
   * o: { onDone({firstTry}), onWrong(), onNew(), onClose() } -> { el, destroy, speak } */
  var lastMathQ = null;
  function mathsPanel(q, o) {
    o = o || {};
    lastMathQ = q;
    var el = h('div', 'maths');
    var expr = h('div', 'm-expr');
    var tries = 0, typed = '', done = false, timers = [], matClose = null;
    function termCell(n, pic) {
      var c = h('div', 'm-term');
      var p = h('div', 'm-pic');
      if (pic) p.appendChild(pic);
      c.appendChild(p);
      c.appendChild(h('div', 'm-num', String(n)));
      return c;
    }
    // v6: one picture language. + : each number's pieces above it; - : the part taken away as outlined pieces;
    // x : trays (one tray = one group) above the whole fact; halves: the pieces and two empty plates
    var isMul = q.kind === 'mul' || q.kind === 'double', trays = null;
    q.terms.forEach(function (t, i) {
      if (i) expr.appendChild(h('div', 'm-op', q.op));
      var pic = null;
      if (isMul) pic = null;
      else if (q.kind === 'half' && i === 1) { pic = h('div', 'm-plates'); pic.appendChild(h('span', 'm-plate')); pic.appendChild(h('span', 'm-plate')); }
      else pic = piecesFor(t, { cls: 'small', ghost: q.kind === 'sub' && i === 1 });
      expr.appendChild(termCell(t, pic));
    });
    function traysPic(compact) {   // a trays of b; compact: the first tray filled, then small outlines
      var a = q.groups, b = q.each, w = h('div', 'm-trays' + (compact ? ' compact' : ''));
      for (var k = 0; k < a; k++) {
        if (compact && k > 0) {
          if (a > 10 && k === 3) { w.appendChild(h('span', 'm-more', '\u2026')); k = a - 2; continue; }
          w.appendChild(h('span', 'm-tray mini')); continue;
        }
        var t = h('span', 'm-tray'); t.appendChild(piecesFor(b, { cls: 'small' })); w.appendChild(t);
      }
      return w;
    }
    if (isMul) {
      trays = traysPic(q.groups > 5);
      var top = h('div', 'm-traysrow'); top.appendChild(trays);
      el.appendChild(top);
      // never overflow: fall back to the compact picture when the trays do not fit
      var fitT = function () { if (!trays.isConnected || trays.classList.contains('compact')) return; if (trays.scrollWidth > top.clientWidth + 1) { var c2 = traysPic(true); top.replaceChild(c2, trays); trays = c2; } };
      setTimeout(fitT, 0); setTimeout(fitT, 120);
    }
    expr.appendChild(h('div', 'm-op', '='));
    var ansCell = h('div', 'm-term ans');
    var ansPic = h('div', 'm-pic');
    ansPic.appendChild(iconEl('help', 'm-q'));
    ansCell.appendChild(ansPic);
    var ansBox = h('div', 'm-ansbox empty');   // fixed width: never sized to the answer
    var ansTxt = h('span', 'm-typed');
    ansBox.appendChild(ansTxt);
    ansCell.appendChild(ansBox);
    expr.appendChild(ansCell);
    el.appendChild(expr);
    // tools: hear the question, coins mat, new question (checkout), close (crate)
    var tools = h('div', 'm-tools');
    var speak = function () { say(MX().questionWords(q)); };
    tools.appendChild(btn({ icon: 'speaker', word: 'hear', cls: 'small yellow m-hear', silent: true, onClick: function () { var s0 = state.settings.speak; if (window.Speech && window.Speech.sayP) window.Speech.sayP(MX().questionWords(q), { force: true }); else speak(); } }));
    tools.appendChild(btn({ icon: 'coin', word: 'coins', cls: 'small m-coins', onClick: function () { if (!done) matClose = coinMat(q); } }));
    tools.appendChild(btn({ icon: 'help', word: 'key', cls: 'small m-key-btn', onClick: function () { pieceLegend(); } }));
    if (o.onNew) tools.appendChild(btn({ icon: 'dice', word: 'new', cls: 'small m-new', onClick: function () { if (!done) o.onNew(); } }));
    if (o.onClose) tools.appendChild(btn({ icon: 'x', word: 'close', cls: 'small grey m-close', onClick: function () { o.onClose(); } }));
    el.appendChild(tools);
    var pad = h('div', 'm-pad');
    function key(label, icon, fn, cls) {
      var b = h('button', 'btn m-key ' + (cls || ''));
      b.type = 'button';
      if (icon) b.appendChild(iconEl(icon)); else b.appendChild(h('span', 'kd', label));
      b.setAttribute('aria-label', label);
      b.addEventListener('click', function (e) { e.preventDefault(); fn(); });
      pad.appendChild(b);
      return b;
    }
    [1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(function (d) { key(String(d), null, function () { digit(d); }); });
    key('back', 'backsp', back, 'grey');
    key('0', null, function () { digit(0); });
    key('ok', 'check', submit, 'green');
    el.appendChild(pad);
    function show() { ansTxt.textContent = typed; ansBox.classList.toggle('empty', !typed); }
    function digit(d) {
      if (done) return;
      if (typed.length >= 4) { bump(ansBox); return; }
      typed = (typed === '0' ? '' : typed) + d;
      sfx('tick'); say(String(d)); show();
    }
    function back() { if (done) return; typed = typed.slice(0, -1); show(); }
    function submit() {
      if (done) return;
      if (!typed) { bump(ansBox); return; }
      var n = Number(typed);
      if (n === q.answer) {
        done = true;
        if (matClose) { try { matClose(); } catch (e) { /* ignore */ } matClose = null; }
        el.classList.add('right');
        clear(ansPic); ansPic.appendChild(coinStacks(q.answer, { cls: 'small' }));
        sfx('yes'); say('yes!');
        if (o.onDone) { var t = setTimeout(function () { o.onDone({ firstTry: tries === 0 }); }, 1100); timers.push(t); }
        return;
      }
      // wrong: no penalty, no red cross, no hint about the answer; gentle shake, box clears
      tries++;
      typed = ''; show();
      bump(ansBox, 'shake');
      if (o.onWrong) o.onWrong();
    }
    function onKey(e) {
      if (!el.isConnected) return;
      if (document.querySelector('.coin-mat')) { if (e.key === 'Escape') return; }
      if (e.key >= '0' && e.key <= '9' && e.key.length === 1) { digit(Number(e.key)); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'Backspace') { back(); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'Enter') { submit(); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); }
    }
    document.addEventListener('keydown', onKey, true);
    show();
    return {
      el: el, q: q,
      destroy: function () {
        document.removeEventListener('keydown', onKey, true); timers.forEach(clearTimeout); timers = [];
        if (matClose) { try { matClose(); } catch (e) { /* ignore */ } matClose = null; }
      },
      speak: speak
    };
  }

  /** Coins mat: loose coins and ten-stacks he moves himself. It never shows a count or a total.
   *  add: both groups; drag ten ones into the "ten" box and they become a stack.
   *  sub: drag coins off the mat into the "take away" tray. Tap a stack to break it into ones.
   *  half: share the coins onto two plates.  x / double: the groups are shown in rows. */
  /* v6 coin mat: three coin forms (single = 1, short stack = 5, tall stack = 10; told apart by shape and a pip face,
   * never numerals). He groups by dragging: singles together -> a five, two fives (or ten singles) -> a ten; tap a ten ->
   * two fives, tap a five -> five singles. Two cups (a five outline and a ten outline) collect coins and pop into a stack
   * when full; "group" bundles loose coins, "loose" undoes it. The question stays on top in numerals; nothing shows a total.
   * Everything is laid out to fit; the mat scrolls inside itself only as a last resort. */
  function coinMat(q) {
    var mat, inner, cupsEl, pieces = [], regions = [], cups = [], S = 36, phone = false;
    var close = modal(function (card, cl) {
      card.classList.add('coin-mat');
      card.appendChild(h('div', 'mat-q', q.text));   // what the coins stand for
      mat = h('div', 'mat mat-' + q.kind);
      inner = h('div', 'mat-in');
      mat.appendChild(inner);
      card.appendChild(mat);
      var row = h('div', 'row center mat-done');
      row.appendChild(btn({ icon: 'magnet', word: 'group', cls: 'small mat-group', onClick: function () { groupAll(); } }));
      row.appendChild(btn({ icon: 'scatter', word: 'loose', cls: 'small mat-loose', onClick: function () { looseAll(); } }));
      row.appendChild(btn({ icon: 'help', word: 'key', cls: 'small mat-key', onClick: function () { pieceLegend(); } }));
      row.appendChild(btn({ icon: 'check', word: 'done', cls: 'blue mat-ok', onClick: function () { cl(); } }));
      card.appendChild(row);
    }, { cls: 'mat-modal' });
    // ---- piece geometry (px)
    function pw(v) { return v === 100 ? Math.round(S * 1.7) : S; }
    function ph(v) { return v === 100 ? Math.round(S * 2.4) : v === 10 ? Math.round(S * 2.2) : v === 5 ? Math.round(S * 1.35) : S; }
    function blockSize(n, cw) {   // hundreds, tens, then a five, then the ones, left to right, wrapping at cw
      var list = splitPieces(n), gap = Math.round(S * 0.18);
      var x = 0, y = 0, rowH = 0, w = 0, pos = [];
      list.forEach(function (v) {
        if (x > 0 && x + pw(v) > cw) { x = 0; y += rowH + gap; rowH = 0; }
        pos.push({ v: v, x: x, y: y }); w = Math.max(w, x + pw(v)); rowH = Math.max(rowH, ph(v)); x += pw(v) + gap;
      });
      // line every piece up on the bottom of its row
      return { w: w, h: list.length ? y + rowH : 0, pos: pos, rowH: rowH };
    }
    var NUM = 26, PAD = 10;
    function plan(W, forceBlocks) {   // W = usable width (left of the cups column); returns { H, build }
      var k = q.kind, H, build;
      if (k === 'add') {
        var n = q.terms.length, cw = (W - PAD * (n + 1)) / n, bh = 0;
        q.terms.forEach(function (t) { bh = Math.max(bh, blockSize(t, cw - 12).h); });
        var top = PAD + NUM + bh + 14, commonH = Math.max(ph(10) + 24, S * 2 + 24);
        H = top + PAD + commonH + PAD;
        build = function () {
          q.terms.forEach(function (t, i) {
            var x = PAD + i * (cw + PAD);
            region('area', x, PAD, cw, NUM + bh + 14, String(t));
            placeBlock(t, x + 6, PAD + NUM + 6, cw - 12);
          });
          region('common', PAD, top + PAD, W - 2 * PAD, commonH, null, 'plus');
        };
      } else if (k === 'sub') {
        var lw = Math.round((W - PAD * 3) * 0.6), rw = W - PAD * 3 - lw, b1 = blockSize(q.terms[0], lw - 12);
        H = Math.max(PAD + NUM + b1.h + 14 + PAD, PAD + NUM + ph(10) * 1.6 + PAD);
        build = function () {
          region('area', PAD, PAD, lw, H - 2 * PAD, String(q.terms[0]));
          placeBlock(q.terms[0], PAD + 6, PAD + NUM + 6, lw - 12);
          region('away', PAD * 2 + lw, PAD, rw, H - 2 * PAD, '−' + q.terms[1], 'minus');
        };
      } else if (k === 'half') {
        var b2 = blockSize(q.terms[0], W - 2 * PAD - 12), pwd = (W - PAD * 3) / 2, b3 = blockSize(q.terms[0] / 2, pwd - 24);
        var plateH = Math.max(b3.h + 30, ph(10) + 24);
        H = PAD + NUM + b2.h + 14 + PAD + plateH + PAD;
        build = function () {
          region('area', PAD, PAD, W - 2 * PAD, NUM + b2.h + 14, String(q.terms[0]));
          placeBlock(q.terms[0], PAD + 6, PAD + NUM + 6, W - 2 * PAD - 12);
          region('plate', PAD, H - PAD - plateH, pwd, plateH); region('plate', PAD * 2 + pwd, H - PAD - plateH, pwd, plateH);
        };
      } else {   // mul / double: a trays of b (both <= 10: a row of b singles per tray = the times-table array)
        var a = q.groups, b = q.each, gap = Math.round(S * 0.18), BADGE = 30;
        if (b <= 10 && a <= 10 && !forceBlocks) {
          var tw = b * (S + gap) - gap + 12 + BADGE, th = S + 12;
          if (tw > W - 2 * PAD) return null;
          H = PAD + a * (th + 6) - 6 + PAD;
          build = function () {
            for (var r = 0; r < a; r++) {
              var y = PAD + r * (th + 6);
              region('tray', PAD, y, tw, th, null, null, String(b));
              for (var c2 = 0; c2 < b; c2++) piece(1, PAD + 6 + c2 * (S + gap), y + 6);
            }
          };
        } else {
          var inW = Math.min(W - 2 * PAD - 12 - BADGE, Math.max(S * 5, (W - 3 * PAD) / 2 - 12 - BADGE)), bb = blockSize(b, inW);
          var tw2 = bb.w + 12 + BADGE, th2 = bb.h + 12, per = Math.max(1, Math.floor((W - PAD) / (tw2 + PAD)));
          H = PAD + Math.ceil(a / per) * (th2 + PAD);
          build = function () {
            for (var r2 = 0; r2 < a; r2++) {
              var x2 = PAD + (r2 % per) * (tw2 + PAD), y2 = PAD + Math.floor(r2 / per) * (th2 + PAD);
              region('tray', x2, y2, tw2, th2, null, null, String(b));
              placeBlock(b, x2 + 6, y2 + 6, bb.w);
            }
          };
        }
      }
      return { H: H, build: build };
    }
    function region(kind, x, y, w, hh, label, icon, badge) {
      var z = h('div', 'mat-zone mz-' + kind);
      z.style.left = x + 'px'; z.style.top = y + 'px'; z.style.width = w + 'px'; z.style.height = hh + 'px';
      if (label) z.appendChild(h('span', 'mat-num', label));
      if (icon) z.appendChild(iconEl(icon, 'mz-ic'));
      if (badge) z.appendChild(h('span', 'mat-badge', badge));
      inner.appendChild(z);
      regions.push({ kind: kind, el: z, x: x, y: y, w: w, h: hh });
      return z;
    }
    function placeBlock(n, x0, y0, cw) {
      var B = blockSize(n, cw), rowBottom = {};
      B.pos.forEach(function (p) { rowBottom[p.y] = Math.max(rowBottom[p.y] || 0, ph(p.v)); });
      B.pos.forEach(function (p) { piece(p.v, x0 + p.x, y0 + p.y + (rowBottom[p.y] - ph(p.v))); });
    }
    function piece(v, x, y) {
      var e = pieceArt(v);
      e.classList.add('mp');
      e.style.setProperty('--s', S + 'px');
      e.style.width = pw(v) + 'px'; e.style.height = ph(v) + 'px';
      var P = { v: v, el: e, x: 0, y: 0 };
      inner.appendChild(e); pieces.push(P);
      moveTo(P, x, y);
      dragPiece(P);
      return P;
    }
    function moveTo(P, x, y) {
      P.x = clamp(x, 0, Math.max(0, inner.clientWidth - cupW() - pw(P.v) - 2));
      P.y = clamp(y, 0, Math.max(0, inner.clientHeight - ph(P.v) - 2));
      P.el.style.left = P.x + 'px'; P.el.style.top = P.y + 'px';
      var r = regionAt(P.x + pw(P.v) / 2, P.y + ph(P.v) / 2);
      P.el.classList.toggle('away', !!(r && r.kind === 'away'));
    }
    function regionAt(x, y) { for (var i = regions.length - 1; i >= 0; i--) { var r = regions[i]; if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r; } return null; }
    function remove(P) { P.el.remove(); pieces.splice(pieces.indexOf(P), 1); }
    function bounce(el) { el.classList.remove('snap'); void el.offsetWidth; el.classList.add('snap'); }
    // ---- cups (always visible on the right edge of the mat)
    function cupW() { return Math.round(Math.max(S * 1.9, 64)); }
    function makeCups() {
      cupsEl = h('div', 'mat-cups');
      cupsEl.style.width = cupW() + 'px'; cupsEl.style.height = mat.clientHeight + 'px';
      var colH = mat.clientHeight - 12, each = Math.floor(colH / 3) - 6;
      [5, 10, 100].forEach(function (cap) {
        var c = h('div', 'cup cup' + cap);
        c.style.height = each + 'px';
        var k = Math.min(1, (each - 8) / (ph(cap) * 1.05), (cupW() - 10) / (pw(cap) * 1.1));
        var out = h('div', 'cup-shape'); out.style.width = Math.round(pw(cap) * 1.1 * k) + 'px'; out.style.height = Math.round(ph(cap) * 1.05 * k) + 'px';
        var gh = pieceArt(cap); gh.classList.add('cup-ghost'); gh.style.setProperty('--s', Math.max(8, Math.round(S * k * 0.95)) + 'px'); out.appendChild(gh);   // what the cup makes
        var fill = h('div', 'cup-fill'); out.appendChild(fill);
        c.appendChild(out); c.appendChild(pipFace(cap));
        cupsEl.appendChild(c);
        var C = { cap: cap, el: c, fill: fill, items: [] };
        c.addEventListener('click', function () { spill(C); });
        cups.push(C);
      });
      inner.appendChild(cupsEl);
      mat.addEventListener('scroll', function () { cupsEl.style.top = mat.scrollTop + 'px'; });
    }
    function cupValue(C) { var v = 0; C.items.forEach(function (x) { v += x; }); return v; }
    function drawCup(C) {
      clear(C.fill);
      C.items.forEach(function (v) { var d = h('span', 'cup-coin c' + v); C.fill.appendChild(d); });
      C.el.classList.toggle('part', C.items.length > 0);
    }
    function cupAt(cx, cy) {
      for (var i = 0; i < cups.length; i++) { var r = cups[i].el.getBoundingClientRect(); if (cx >= r.left - 6 && cx <= r.right + 6 && cy >= r.top - 6 && cy <= r.bottom + 6) return cups[i]; }
      return null;
    }
    function intoCup(C, P) {
      var okv = C.cap === 5 ? P.v === 1 : C.cap === 10 ? (P.v === 1 || P.v === 5) : P.v === 10;
      if (!okv || cupValue(C) + P.v > C.cap) return false;
      C.items.push(P.v); remove(P); drawCup(C); sfx('tick');
      if (cupValue(C) === C.cap) {   // full: it pops into a stack next to the cup
        C.items = []; drawCup(C);
        var r = C.el.getBoundingClientRect(), ir = inner.getBoundingClientRect();
        var np = piece(C.cap, r.left - ir.left - pw(C.cap) - 8, r.top - ir.top);
        bounce(np.el); sfx('coin');
      }
      return true;
    }
    function spill(C) {
      if (!C.items.length) return;
      var r = C.el.getBoundingClientRect(), ir = inner.getBoundingClientRect();
      C.items.forEach(function (v, i) { piece(v, r.left - ir.left - (pw(v) + 6) * (1 + i % 3), r.top - ir.top + Math.floor(i / 3) * (ph(v) * 0.6)); });
      C.items = []; drawCup(C); sfx('tick');
    }
    // ---- grouping by drag
    function near(a, b) {   // overlapping (or touching) pieces
      var ax = a.x + pw(a.v) / 2, ay = a.y + ph(a.v) / 2, bx = b.x + pw(b.v) / 2, by = b.y + ph(b.v) / 2;
      return Math.abs(ax - bx) < (pw(a.v) + pw(b.v)) / 2 * 0.95 && Math.abs(ay - by) < (ph(a.v) + ph(b.v)) / 2 * 0.95;
    }
    function cluster(P) {   // pieces of the same family touching P (directly or through each other)
      var small = P.v < 10, out = [P], i = 0;
      while (i < out.length) {
        var a = out[i++];
        pieces.forEach(function (b) { if ((small ? b.v < 10 : b.v === 10) && out.indexOf(b) < 0 && near(a, b)) out.push(b); });
      }
      return out;
    }
    function snapAround(P) {
      if (P.v >= 100) return;
      var cl = cluster(P), x = P.x, y = P.y, made = null;
      if (P.v === 10) {   // ten tens -> a hundred roll
        if (cl.length >= 10) { cl.slice(0, 10).forEach(remove); made = piece(100, x, y - (ph(100) - ph(10))); bounce(made.el); sfx('coin'); }
        return;
      }
      var fives = cl.filter(function (x2) { return x2.v === 5; }), ones = cl.filter(function (x2) { return x2.v === 1; });
      var f = Math.min(fives.length, 2), need = 10 - 5 * f;
      if (f * 5 + ones.length >= 10 && ones.length >= need) {
        fives.slice(0, f).forEach(remove); ones.slice(0, need).forEach(remove);
        made = piece(10, x, y - (ph(10) - ph(P.v)));
      } else if (ones.length >= 5) {
        ones.slice(0, 5).forEach(remove);
        made = piece(5, x, y - (ph(5) - ph(1)));
      }
      if (made) { bounce(made.el); sfx('coin'); snapAround(made); }
    }
    function breakPiece(P) {
      var x = P.x, y = P.y, v = P.v, i;
      remove(P);
      if (v === 100) { for (i = 0; i < 10; i++) piece(10, x + (i % 5) * (S + 4), y + ph(100) - ph(10) - Math.floor(i / 5) * (ph(10) * 0.5)); }
      else if (v === 10) { for (i = 0; i < 2; i++) bounce(piece(5, x + i * (S + 6), y + ph(10) - ph(5)).el); }
      else if (v === 5) { for (i = 0; i < 5; i++) piece(1, x + (i % 3) * (S + 4), y + ph(5) - ph(1) - Math.floor(i / 3) * (S + 4)); }
      sfx('tick');
    }
    function dragPiece(P) {
      var st = null, e0 = P.el;
      e0.addEventListener('pointerdown', function (e) {
        e.preventDefault(); e.stopPropagation();
        var r = inner.getBoundingClientRect();
        st = { id: e.pointerId, dx: P.x - (e.clientX - r.left), dy: P.y - (e.clientY - r.top), moved: 0, x0: e.clientX, y0: e.clientY, ox: P.x, oy: P.y };
        try { e0.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
        e0.classList.add('lift');
      });
      e0.addEventListener('pointermove', function (e) {
        if (!st || e.pointerId !== st.id) return;
        var r = inner.getBoundingClientRect();
        st.moved = Math.max(st.moved, Math.hypot(e.clientX - st.x0, e.clientY - st.y0));
        var cx = e.clientX - r.left + st.dx, cy = e.clientY - r.top + st.dy;
        P.x = clamp(cx, 0, inner.clientWidth - pw(P.v) - 2); P.y = clamp(cy, 0, inner.clientHeight - ph(P.v) - 2);   // may go over the cups while dragging
        e0.style.left = P.x + 'px'; e0.style.top = P.y + 'px';
        cups.forEach(function (C) { C.el.classList.toggle('hot', cupAt(e.clientX, e.clientY) === C); });
      });
      function end(e) {
        if (!st || e.pointerId !== st.id) return;
        var tap = st.moved < 8, o = st;
        st = null; e0.classList.remove('lift'); cups.forEach(function (C) { C.el.classList.remove('hot'); });
        if (tap) { moveTo(P, o.ox, o.oy); if (P.v > 1) breakPiece(P); else sfx('tick'); return; }
        var C = cupAt(e.clientX, e.clientY);
        if (C) { if (!intoCup(C, P)) { moveTo(P, o.ox, o.oy); bump(C.el); } return; }
        moveTo(P, P.x, P.y);
        sfx('tick');
        snapAround(P);
      }
      e0.addEventListener('pointerup', end);
      e0.addEventListener('pointercancel', end);
    }
    // ---- group / loose: rearrange inside each area, value stays the same
    function regionKey(P) { var r = regionAt(P.x + pw(P.v) / 2, P.y + ph(P.v) / 2); return r ? regions.indexOf(r) : -1; }
    function rebuildRegion(key, list, toSingles) {
      var v = 0; list.forEach(function (P) { v += P.v; remove(P); });
      var r = regions[key], x0 = r ? r.x + 6 : 10, y0 = r ? r.y + (r.el.querySelector('.mat-num') ? NUM : 0) + 6 : 10, cw = r ? r.w - 12 - (r.kind === 'tray' ? 30 : 0) : inner.clientWidth - cupW() - 20;
      if (toSingles) { var gap = Math.round(S * 0.12), per = Math.max(1, Math.floor((cw + gap) / (S + gap))), need = y0 + Math.ceil(v / per) * (S + gap) + 10; if (need > inner.clientHeight) { inner.style.height = need + 'px'; mat.classList.add('scrolls'); } for (var i = 0; i < v; i++) piece(1, x0 + (i % per) * (S + gap), y0 + Math.floor(i / per) * (S + gap)); fitHeight(); }
      else placeBlock(v, x0, y0, cw);
    }
    function byRegion(filter) { var m = {}; pieces.slice().forEach(function (P) { if (!filter(P)) return; var k = regionKey(P); (m[k] || (m[k] = [])).push(P); }); return m; }
    function groupAll() {
      var m = byRegion(function () { return true; }), any = false;
      Object.keys(m).forEach(function (k) {
        var list = m[k], v = 0; list.forEach(function (P) { v += P.v; });
        var want = splitPieces(v).join(','), have = list.map(function (P) { return P.v; }).sort(function (a2, b2) { return b2 - a2; }).join(',');
        if (want === have) return;   // already as grouped as it gets
        any = true;
        rebuildRegion(+k, list, false);
      });
      sfx(any ? 'coin' : 'tick'); say('group');
    }
    function looseAll() {
      var m = byRegion(function (P) { return P.v > 1; });
      Object.keys(m).forEach(function (k) {
        var list = pieces.filter(function (P) { return regionKey(P) === +k; }), v = 0; list.forEach(function (P) { v += P.v; });
        if (v <= 100) rebuildRegion(+k, list, true);   // all singles
        else list.filter(function (P) { return P.v === 100; }).forEach(breakPiece);   // big numbers: rolls open into tens (stays on the mat)
      });
      fitHeight();
      sfx('tick'); say('loose');
    }
    function fitHeight() {   // after "loose" there may be more pieces than fit: let the mat scroll
      var need = 0; pieces.forEach(function (P) { need = Math.max(need, P.y + ph(P.v) + 10); });
      if (need > inner.clientHeight) { inner.style.height = need + 'px'; mat.classList.add('scrolls'); }
    }
    // ---- lay it all out once the mat is on the page
    function layout() {
      if (!mat || !mat.isConnected) return;
      phone = window.innerHeight <= 420 || TOUCH;
      var W = mat.clientWidth, vis = mat.clientHeight, P = null, minS = phone ? 36 : 26, s0;
      for (s0 = Math.min(46, Math.max(minS, Math.round(vis / 5.5))); s0 >= minS; s0 -= 2) {
        S = s0; P = plan(W - cupW() - 4);
        if (P && P.H <= vis) break;
      }
      if (!P || P.H > vis) { S = minS; P = plan(W - cupW() - 4); }
      if (!P) { S = minS; P = plan(W - cupW() - 4, true); }   // the array is too wide: trays of pieces instead
      inner.style.height = Math.max(vis, P.H) + 'px';
      mat.classList.toggle('scrolls', P.H > vis);
      makeCups();
      P.build();
    }
    layout();
    // test hook: piece values by kind (never shown)
    mat.__state = function () {
      var out = { pieces: pieces.map(function (P) { var r = regionAt(P.x + pw(P.v) / 2, P.y + ph(P.v) / 2); return { v: P.v, region: r ? r.kind : null }; }), cups: cups.map(function (C) { return C.items.slice(); }), S: S };
      return out;
    };
    return close;
  }

  /* ---------------- CHECKOUT ---------------- */
  function renderCheckout() {
    var M = state.mrun;
    if (!M) { go('missions'); return; }
    var def = M.def;
    var s = h('div', 'screen screen-checkout');
    var bar = topbar({ backIcon: 'back', backWord: 'back', onBack: function () { go('shop'); } });
    bar.appendChild(missionChip(def));
    bar.appendChild(coinChip(def.budget, 'budget big'));
    s.appendChild(bar);
    var prices = M.cart.filter(function (ci) { return !ci.free; }).map(function (ci) { return ci.price; });
    var key = prices.join(',') + '|' + mathLevel();
    if (!M.q || M.qKey !== key) { M.q = MX().checkoutQuestion(mathLevel(), prices, def.budget); M.qKey = key; M.bonusOk = true; }
    var wrap = h('div', 'checkout-body');
    s.appendChild(wrap);
    APP.appendChild(s);
    var panel = null;
    function mount(speakIt) {
      if (panel) panel.destroy();
      clear(wrap);
      panel = mathsPanel(M.q, {
        onDone: function (r) {
          var bonus = r.firstTry && M.bonusOk;   // only the first answer to the first question
          M.q = null;
          if (bonus) { addCoins(1); sfx('coin'); flyCoin(1); }
          go('battle');
        },
        onWrong: function () { M.bonusOk = false; },
        onNew: function () {   // a different question from the same cart, same level
          M.q = MX().checkoutQuestion(mathLevel(), prices, def.budget, null, M.q.text);
          M.bonusOk = false;
          mount(true);
        }
      });
      wrap.appendChild(panel.el);
      if (speakIt) setTimeout(panel.speak, 150);
    }
    mount(true);
    state.cleanup = function () { if (panel) panel.destroy(); };
  }
  function flyCoin(n) {
    var p = h('div', 'pop coinpop');
    p.appendChild(iconEl('coin'));
    p.appendChild(h('span', 'coinpop-n', '+' + n));
    document.body.appendChild(p);
    setTimeout(function () { p.remove(); }, 1000);
  }

  /* ---------------- DEPLOY + FIGHT: mission rules on the engine ---------------- */
  function inZone(Z, x, y, pad) { pad = pad || 0; return x >= Z.x - pad && x <= Z.x + Z.w + pad && y >= Z.y - pad && y <= Z.y + Z.h + pad; }
  function missionController(G, M, ui) {
    var def = M.def, Z = def.zone, MC = {}, destroyed = false;
    var run = null;   // per-fight state, reset whenever the mode changes
    G.mission = def; G.zone = Z; G.noAutoWin = true;
    ensureMissionFigs(def);
    M.cart.forEach(function (ci) { ci.placed = null; });
    var sc = { id: 'mission-' + def.id, name: def.title, terrain: def.terrain, seed: def.seed, units: [], updatedAt: Date.now() };
    G.load(sc);
    // objective spots must be clear of trees and rocks
    var areas = [{ x: Z.x, y: Z.y, w: Z.w, h: Z.h }];
    if (def.flag) areas.push({ x: def.flag.x, y: def.flag.y, r: def.flag.r + 40 });
    if (def.captive) areas.push({ x: def.captive.x, y: def.captive.y, r: 120 });
    (def.stranded || []).forEach(function (q) { areas.push({ x: q.x, y: q.y, r: 140 }); });
    (def.crates || []).forEach(function (c) { areas.push({ x: c[0], y: c[1], r: 70 }); });
    (def.red || []).forEach(function (u) { areas.push({ x: u.x, y: u.y, r: u.rock ? 90 : 50 }); });
    (def.redVehicles || []).forEach(function (u) { areas.push({ x: u.x, y: u.y, r: 160 }); });
    if (def.bridge) areas.push({ x: def.bridge.x - 120, y: def.bridge.y - 130, w: 240, h: 260 });
    G.clearAround(areas);
    function redUnit(u) {
      var m = { role: 'red' };
      if (u.hold) m.hold = true;
      if (u.guard) m.guard = { x: u.gx != null ? u.gx : (def.flag ? def.flag.x : u.x), y: u.gy != null ? u.gy : (def.flag ? def.flag.y : u.y), r: u.guard };
      if (u.dmgK || def.redDmg) m.dmgK = u.dmgK || def.redDmg;   // red armies are tuned a bit weaker than his
      if (u.hp || def.redHp) m.hp = u.hp || def.redHp;
      return G.add('figure', u.fig, u.x, u.y, { team: 'red', facing: -1, m: m, quiet: true, noDrop: true });
    }
    (def.given || []).forEach(function (g) { G.add('vehicle', vehiclePartFor(g.v), g.x, g.y, { team: 'blue', m: { role: 'given' }, quiet: true, noDrop: true }); });
    (def.red || []).forEach(redUnit);
    (def.redVehicles || []).forEach(function (rv) {
      var v = G.add('vehicle', vehiclePartFor(rv.v), rv.x, rv.y, { team: 'red', facing: -1, m: { role: 'red', hp: rv.hp || 0, dmgK: def.redDmg || 0 }, quiet: true, noDrop: true });
      (rv.figs || []).forEach(function (fid) { var p = G.add('figure', fid, rv.x, rv.y + 90, { team: 'red', m: { role: 'red' }, quiet: true, noDrop: true }); G.seat(p, v); });
    });
    if (def.waves && def.waves[0]) def.waves[0].forEach(redUnit);
    (def.blockades || []).forEach(function (bk) {   // v6: a guarded roadblock across a road
      var path = G.layout.paths[bk.road || 0], best = path[0];
      path.forEach(function (q) { if (Math.abs(q.x - bk.x) < Math.abs(best.x - bk.x)) best = q; });
      G.add('blockade', 'blockade', best.x, best.y, { team: 'red', m: { role: 'blockade' }, quiet: true, noDrop: true });
      if (bk.guardFig) G.add('figure', bk.guardFig, best.x + 90, best.y - 110, { team: 'red', facing: -1, m: { role: 'red', guard: { x: best.x, y: best.y, r: 380 }, dmgK: def.redDmg || 0, hp: def.redHp || 0 }, quiet: true, noDrop: true });
    });
    if (def.captive) G.add('figure', def.captive.fig, def.captive.x, def.captive.y, { m: { role: 'captive', locked: true }, facing: -1, quiet: true, noDrop: true });
    (def.stranded || []).forEach(function (q) { G.add('figure', q.fig, q.x, q.y, { m: { role: 'stranded', locked: true }, quiet: true, noDrop: true }); });
    G.select([], true);
    G.centerOn(Z.x + Z.w / 2 + 260, Z.y + Z.h / 2);

    /* ---- placing his units (deploy) ---- */
    function cartIdx(u) { return u.data.m && u.data.m.cart != null ? u.data.m.cart : -1; }
    function syncPlaced() {
      M.cart.forEach(function (ci, k) {
        if (ci.free) return;
        ci.placed = G.units.some(function (u) { return cartIdx(u) === k; }) ? 1 : null;
      });
    }
    MC.place = function (ci, x, y, quiet) {
      var k = M.cart.indexOf(ci);
      if (k < 0 || ci.placed || G.mode === 'fight') return null;
      var cx = clamp(x, Z.x + 30, Z.x + Z.w - 30), cy = clamp(y, Z.y + 30, Z.y + Z.h - 20);
      if (!quiet && (cx !== x || cy !== y)) { zoneFlash = 1; say('blue'); }
      var u = G.add(ci.kind, ci.refId, cx, cy, { team: 'blue', m: { role: 'cart', cart: k }, quiet: !!quiet });
      ci.placed = 1;
      return u;
    };
    MC.unplace = function (list) {
      if (G.mode === 'fight') return;
      var mine = list.filter(function (u) { return cartIdx(u) >= 0 || (u.inVeh && cartIdx(u.inVeh) >= 0); });
      if (!mine.length) return;
      G.remove(mine);
      syncPlaced();
      if (MC.rebuildTray) MC.rebuildTray();
    };
    MC.beforeGo = function () {
      // anything still in the tray goes into the zone by itself
      var spots = 0;
      M.cart.forEach(function (ci) {
        if (ci.free || ci.placed) return;
        var col = spots % 3, row = Math.floor(spots / 3);
        MC.place(ci, Z.x + Z.w * (0.72 - col * 0.24), Z.y + 110 + row * 150 + (col % 2) * 40, true);
        spots++;
      });
      if (spots && MC.rebuildTray) MC.rebuildTray();
      G.select([], true);
      return G.units.some(function (u) { return u.kind === 'figure' && u.team === 'blue' && cartIdx(u) >= 0; });
    };

    /* ---- crates, flags, markers drawn on the field ---- */
    var crates = (def.crates || []).map(function (c, i) { return { i: i, x: c[0], y: c[1], open: false, away: false, bob: i * 1.7 }; });
    var zoneFlash = 0;
    G.groundFx.push(function (c, G, t) {
      // blue start zone (bright before the fight, faint after; home pad in the helicopter mission)
      var setup = G.mode !== 'fight';
      if (setup || def.goal === 'heli') {
        c.fillStyle = setup ? 'rgba(74,140,255,' + (0.34 + zoneFlash * 0.3) + ')' : 'rgba(74,140,255,0.14)';
        c.fillRect(Z.x, Z.y, Z.w, Z.h);
        c.setLineDash([46, 26]); c.lineDashOffset = REDUCED ? 0 : -t * 40;
        c.lineWidth = 30; c.strokeStyle = 'rgba(255,255,255,0.95)'; c.strokeRect(Z.x, Z.y, Z.w, Z.h);
        c.lineWidth = 18; c.strokeStyle = '#2f6fe0'; c.strokeRect(Z.x, Z.y, Z.w, Z.h);
        c.setLineDash([]);
        if (def.goal === 'heli') {   // home "H" pad
          var hx = Z.x + Z.w / 2, hy = Z.y + Z.h / 2;
          c.beginPath(); c.ellipse(hx, hy, 120, 120, 0, 0, 6.2832); c.lineWidth = 10; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke();
          c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(hx - 50, hy - 60, 22, 120); c.fillRect(hx + 28, hy - 60, 22, 120); c.fillRect(hx - 28, hy - 11, 56, 22);
        }
      }
      if (zoneFlash > 0) zoneFlash = Math.max(0, zoneFlash - 0.03);
      // flag circle with a filling ring (progress, not a countdown)
      if (def.flag) {
        var f = def.flag;
        c.beginPath(); c.ellipse(f.x, f.y, f.r, f.r, 0, 0, 6.2832);
        c.fillStyle = 'rgba(255,201,60,0.28)'; c.fill();
        c.lineWidth = 12; c.strokeStyle = 'rgba(255,255,255,.85)'; c.stroke();
        c.lineWidth = 7; c.strokeStyle = '#ffc93c'; c.stroke();
        if (f.hold && run && run.holdT > 0) {
          c.beginPath(); c.arc(f.x, f.y, f.r - 22, -Math.PI / 2, -Math.PI / 2 + 6.2832 * Math.min(1, run.holdT / f.hold));
          c.lineWidth = 26; c.strokeStyle = '#3ecf6e'; c.stroke();
        }
      }
      // rock mounds under the snipers
      (def.red || []).forEach(function (u) {
        if (!u.rock) return;
        c.fillStyle = '#7d848f'; c.beginPath(); c.ellipse(u.x, u.y + 6, 92, 70, 0, 0, 6.2832); c.fill();
        c.fillStyle = '#a5acb7'; c.beginPath(); c.ellipse(u.x - 10, u.y - 4, 70, 50, 0, 0, 6.2832); c.fill();
        c.lineWidth = 5; c.strokeStyle = '#1d1b2c'; c.beginPath(); c.ellipse(u.x, u.y + 6, 92, 70, 0, 0, 6.2832); c.stroke();
      });
      // old wooden bridge over a dry stream
      if (def.bridge) {
        var b = def.bridge;
        c.fillStyle = 'rgba(70,110,150,0.55)'; c.fillRect(b.x - 70, 0, 140, WORLD.h);
        c.fillStyle = 'rgba(40,70,100,0.35)'; c.fillRect(b.x - 70, 0, 14, WORLD.h); c.fillRect(b.x + 56, 0, 14, WORLD.h);
        for (var k = 0; k < 8; k++) { c.fillStyle = k % 2 ? '#a0703f' : '#b58149'; c.fillRect(b.x - 110 + k * 28, b.y - 110, 26, 220); }
        c.fillStyle = '#5e3a1e'; c.fillRect(b.x - 116, b.y - 124, 232, 16); c.fillRect(b.x - 116, b.y + 108, 232, 16);
      }
      // rope ring round the captive / help ring round the stranded
      G.units.forEach(function (u) {
        if (!u.locked || G.gone(u)) return;
        c.setLineDash([16, 10]); c.lineDashOffset = REDUCED ? 0 : t * 30;
        c.beginPath(); c.ellipse(u.data.x, u.data.y, 70, 70, 0, 0, 6.2832);
        c.lineWidth = 9; c.strokeStyle = u.role === 'captive' ? '#8a5a2b' : '#ffc93c'; c.stroke();
        c.setLineDash([]);
      });
      // crate shadows / opened marks
      crates.forEach(function (cr) {
        c.fillStyle = cr.open ? 'rgba(120,80,40,0.35)' : 'rgba(0,0,0,0.25)';
        c.beginPath(); c.ellipse(cr.x + 6, cr.y + 4, 46, 30, 0, 0, 6.2832); c.fill();
      });
    });
    function drawCrate(c, G, z, t) {
      var s = G.worldToScreen(this.x, this.y), S = 52 * z, cr = this.cr;
      var by = s.y - S * 0.15 - (cr.open || REDUCED ? 0 : Math.abs(Math.sin(t * 2.2 + cr.bob)) * 6 * z);
      c.save(); c.translate(s.x, by);
      c.globalAlpha = cr.open ? 0.5 : 1;
      c.lineJoin = 'round';
      // front face + top (three-quarter look)
      c.fillStyle = '#c98b4a'; c.fillRect(-S / 2, -S * 0.8, S, S * 0.8);
      c.fillStyle = '#e2a865'; c.beginPath(); c.moveTo(-S / 2, -S * 0.8); c.lineTo(-S / 2 + S * 0.18, -S * 1.06); c.lineTo(S / 2 + S * 0.18, -S * 1.06); c.lineTo(S / 2, -S * 0.8); c.closePath(); c.fill();
      c.fillStyle = '#a86e35'; c.beginPath(); c.moveTo(S / 2, -S * 0.8); c.lineTo(S / 2 + S * 0.18, -S * 1.06); c.lineTo(S / 2 + S * 0.18, -S * 0.26); c.lineTo(S / 2, 0); c.closePath(); c.fill();
      c.lineWidth = 3; c.strokeStyle = '#1d1b2c';
      c.strokeRect(-S / 2, -S * 0.8, S, S * 0.8);
      c.beginPath(); c.moveTo(-S / 2, -S * 0.8); c.lineTo(-S / 2 + S * 0.18, -S * 1.06); c.lineTo(S / 2 + S * 0.18, -S * 1.06); c.lineTo(S / 2 + S * 0.18, -S * 0.26); c.lineTo(S / 2, 0); c.moveTo(S / 2, -S * 0.8); c.lineTo(S / 2 + S * 0.18, -S * 1.06); c.stroke();
      c.strokeStyle = 'rgba(29,27,44,.45)'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(-S / 2, -S * 0.4); c.lineTo(S / 2, -S * 0.4); c.stroke();
      if (!cr.open) {   // green "+" badge: maths inside
        c.fillStyle = '#3ecf6e'; c.beginPath(); c.arc(0, -S * 0.42, S * 0.26, 0, 6.2832); c.fill();
        c.lineWidth = 3; c.strokeStyle = '#1d1b2c'; c.stroke();
        c.fillStyle = '#fff'; c.fillRect(-S * 0.15, -S * 0.47, S * 0.3, S * 0.1); c.fillRect(-S * 0.05, -S * 0.57, S * 0.1, S * 0.3);
      }
      c.restore();
    }
    crates.forEach(function (cr) { G.extras.push({ x: cr.x, y: cr.y, cr: cr, draw: drawCrate, pin: true }); });   // v9 pin: shows through fog
    if (def.flag) G.extras.push({ x: def.flag.x, y: def.flag.y, pin: true, draw: function (c, G, z, t) {
      var s = G.worldToScreen(this.x, this.y), H = 150 * z, wv = REDUCED ? 0 : Math.sin(t * 4) * 6 * z;
      c.lineCap = 'round';
      c.lineWidth = 9 * z; c.strokeStyle = '#1d1b2c'; c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(s.x, s.y - H); c.stroke();
      c.lineWidth = 5 * z; c.strokeStyle = '#f4f4f4'; c.stroke();
      c.fillStyle = '#ffc93c'; c.beginPath(); c.moveTo(s.x, s.y - H); c.quadraticCurveTo(s.x + 40 * z, s.y - H - 6 * z + wv, s.x + 78 * z, s.y - H + 22 * z + wv); c.quadraticCurveTo(s.x + 40 * z, s.y - H + 40 * z, s.x, s.y - H + 48 * z); c.closePath(); c.fill();
      c.lineWidth = 3.5 * z; c.strokeStyle = '#1d1b2c'; c.stroke();
      c.fillStyle = '#1d1b2c'; c.beginPath(); c.arc(s.x, s.y - H, 6 * z, 0, 6.2832); c.fill();
    } });
    // "!" bubbles over the captive / stranded until they are reached
    G.extras.push({ x: 0, y: WORLD.h + 1000, pinAll: true, draw: function (c, G, z, t) {
      G.units.forEach(function (u) {
        if (!u.locked || G.gone(u)) return;
        var s = G.worldToScreen(u.data.x, u.data.y), y = s.y - (u.hitH + 40) * z - (REDUCED ? 0 : Math.abs(Math.sin(t * 3)) * 8 * z), r = 20 * z;
        c.fillStyle = '#fff'; c.strokeStyle = '#1d1b2c'; c.lineWidth = 3;
        c.beginPath(); c.arc(s.x, y, r, 0, 6.2832); c.fill(); c.stroke();
        c.fillStyle = u.role === 'captive' ? '#ff5a5f' : '#ffc93c';
        c.fillRect(s.x - r * 0.15, y - r * 0.6, r * 0.3, r * 0.75); c.beginPath(); c.arc(s.x, y + r * 0.45, r * 0.17, 0, 6.2832); c.fill();
      });
    } });

    /* ---- per-fight state + rules ---- */
    function resetRun() {
      run = { t: 0, holdT: 0, wave: 0, waveWait: -1, freed: false, home: 0, crateUsed: 0, crateAllFirst: true, minVeh: 1, done: false, ended: false };
      crates.forEach(function (cr) { cr.open = false; cr.away = false; });
    }
    resetRun();
    MC.onMode = function () { resetRun(); updateChip(true); };
    function blueish(u) { return u.team === 'blue' && G.alive(u) && !u.inVeh; }
    function mine() { return G.units.filter(function (u) { return u.kind === 'figure' && cartIdx(u) >= 0; }); }
    function cartPeopleUnits() { return G.units.filter(function (u) { return u.kind === 'figure' && u.data.m && u.data.m.role === 'cart'; }); }
    function given() { return G.units.find(function (u) { return u.role === 'given'; }) || null; }
    function near(u, x, y, r) { var a = u.inVeh || u; return Math.hypot(a.data.x - x, (a.data.y - y) * 1.15) < r; }
    var usedAtGo = 0;
    var spendAtGo = 0;
    function counts() { return G.teamCounts(); }
    function finish(won) {
      if (run.done) return;
      run.done = true; G.over = true; G.firing = false;
      var people = cartPeopleUnits(), alive = people.filter(function (u) { return G.alive(u) && !u.dead; }).length;
      var used = usedAtGo || people.length;
      var gv = given();
      var bonus = false, b = def.bonus;
      if (won) {
        if (b === 'noLoss') bonus = alive >= used;
        else if (b === 'vehHalf') bonus = !!gv && !gv.dead && gv.hp > gv.maxHp / 2;
        else if (b === 'fewUnits') bonus = used < 3;
        else if (b === 'spendUnder') bonus = spendAtGo < def.spendUnder;
        else if (b === 'noVehicle') bonus = !M.cart.some(function (ci) { return ci.kind === 'vehicle' && !ci.free; });
        else if (b === 'friendLives') { var fr = G.units.find(function (u) { return u.role === 'captive'; }); bonus = !!fr && G.alive(fr) && !fr.dead; }
        else if (b === 'vehNeverHalf') bonus = run.minVeh >= 0.5;
        else if (b === 'noCrate') bonus = run.crateUsed === 0;
        else if (b === 'firstTry') bonus = run.crateAllFirst && run.crateUsed > 0;
        else if (b === 'fast') bonus = run.t < (def.fastS || 60);
        else if (b === 'survive3') bonus = alive >= 3;
      }
      var stars = MS().starsFor(won, alive, used, bonus);
      var res = { won: won, stars: stars, bonus: bonus, alive: alive, used: used, t: run.t, def: def };
      if (won) {
        var gain = MS().applyWin(progress(), def, stars);
        res.coins = gain.coins; res.slot = gain.slot; res.first = gain.first;
        saveSettings();
      }
      sfx(won ? 'jingle' : 'again');
      setTimeout(function () { if (destroyed) return; state.mresult = res; go('mresult'); }, 1500);
    }
    MC.finish = finish;   // tests
    function openCrate(cr) {
      // v5: the crate opens only on a correct answer; close = it stays shut for later (new question then)
      sfx('crate');
      ui.pause(true);
      var q = MX().crateQuestion(mathLevel());
      var solved = false, panel = null;
      modal(function (card, close) {
        card.classList.add('crate-card');
        var top = h('div', 'crate-top'); top.appendChild(iconEl('crate', 'crate-big'));
        card.appendChild(top);
        panel = mathsPanel(q, {
          onDone: function (r) {
            solved = true;
            cr.open = true; run.crateUsed++;
            G.units.forEach(function (u) { if (u.team === 'blue' && G.alive(u) && !u.dead) u.hp = Math.min(u.maxHp, u.hp + (u.kind === 'vehicle' ? 60 : 30)); });
            if (r.firstTry) { addCoins(2); flyCoin(2); sfx('coin'); }
            close();
          },
          onWrong: function () { run.crateAllFirst = false; },
          onClose: function () { close(); }
        });
        card.appendChild(panel.el);
        setTimeout(panel.speak, 150);
      }, { sticky: true, cls: 'crate-modal', onClose: function () {
        if (panel) panel.destroy();
        if (!solved && !destroyed) cr.away = true;   // stays shut until he steps off and on again
        if (!destroyed) ui.pause(false);
      } });
    }
    MC.openCrate = function (i) { openCrate(crates[i]); };   // tests
    MC.crates = crates;
    MC.run = function () { return run; };
    function spawnWave(k) {
      (def.waves[k] || []).forEach(function (u) { var r = redUnit(u); if (!REDUCED) r.dropT = 0; });
      say(String(k + 1));
    }
    function step(G, dt) {
      if (G.mode !== 'fight' || run.done) return;
      run.t += dt;
      var c = counts(), gv = given();
      if (gv) run.minVeh = Math.min(run.minVeh, gv.dead ? 0 : gv.hp / gv.maxHp);
      // crates: a blue unit walking onto one pauses the fight for one maths question
      for (var i = 0; i < crates.length; i++) {
        var cr = crates[i];
        if (cr.open) continue;
        var on = G.units.some(function (u) { return blueish(u) && !u.locked && !u.chute && !(u.kind === 'vehicle' && (!u.riders.length || u.alt > 40)) && Math.hypot(u.data.x - cr.x, (u.data.y - cr.y) * 1.2) < (u.kind === 'vehicle' ? u.rx * 0.7 + 30 : 62); });
        if (cr.away) { if (!on) cr.away = false; continue; }
        if (on && !modalStack.length) { openCrate(cr); return; }
      }
      // locked friends join when reached
      G.units.forEach(function (u) {
        if (!u.locked || G.gone(u)) return;
        var reach = u.role === 'stranded' ? 190 : 110;
        var by = G.units.find(function (o) {
          if (o.team !== 'blue' || !G.alive(o) || o.inVeh || o.locked) return false;
          if (u.role === 'stranded' && o.kind === 'vehicle') return o.riders.length && Math.hypot(o.data.x - u.data.x, o.data.y - u.data.y) < reach;
          return o.kind === 'figure' && Math.hypot(o.data.x - u.data.x, o.data.y - u.data.y) < 110;
        });
        if (!by) return;
        u.locked = false; u.team = 'blue'; if (u.data.m) u.data.m.locked = false;
        G.spawn('ring', u.data.x, u.data.y, 50, 0, 0, 0, 0.5, 60, '#3ecf6e');
        sfx('yes'); say('friend');
        if (u.role === 'stranded' && by.kind === 'vehicle') G.seat(u, by);
        if (u.role === 'captive') run.freed = true;
      });
      var won = null;
      var lost = c.blue === 0;
      var g = def.goal;
      if (g === 'beat') won = c.red === 0;
      else if (g === 'guard') { if (!gv || gv.dead) lost = true; else won = c.red === 0; }
      else if (g === 'hold') {
        var f = def.flag, on2 = G.units.some(function (u) { return blueish(u) && (u.kind === 'figure' || u.riders.length) && Math.hypot(u.data.x - f.x, (u.data.y - f.y) * 1.1) < f.r; });
        run.holdT = on2 ? run.holdT + dt : Math.max(0, run.holdT - dt * 0.5);
        won = run.holdT >= f.hold;
      } else if (g === 'rescue') won = run.freed && c.red === 0;
      else if (g === 'cross') { if (!gv || gv.dead) lost = true; else won = Math.hypot(gv.data.x - def.flag.x, (gv.data.y - def.flag.y) * 1.1) < def.flag.r; }
      else if (g === 'reach') won = G.units.some(function (u) { return blueish(u) && (u.kind === 'figure' || u.riders.length) && Math.hypot(u.data.x - def.flag.x, (u.data.y - def.flag.y) * 1.1) < def.flag.r; });
      else if (g === 'waves') {
        if (c.red === 0) {
          if (run.wave >= def.waves.length - 1) won = true;
          else if (run.waveWait < 0) run.waveWait = 1.6;
          else { run.waveWait -= dt; if (run.waveWait <= 0) { run.wave++; run.waveWait = -1; spawnWave(run.wave); } }
        }
      } else if (g === 'crates') won = c.red === 0 && crates.every(function (cr) { return cr.open; });
      else if (g === 'heli') {
        var lostOne = false, home = 0;
        G.units.forEach(function (u) {
          if (u.role !== 'stranded') return;
          if (u.dead || (!u.locked && !G.alive(u))) { lostOne = true; return; }
          if (u.locked) return;
          var a = u.inVeh || u;
          if (inZone(Z, a.data.x, a.data.y, 40)) home++;
        });
        if ((def.stranded || []).length && G.units.filter(function (u) { return u.role === 'stranded'; }).length < def.stranded.length) lostOne = true;
        run.home = home;
        if (lostOne) lost = true;
        won = home >= (def.stranded || []).length;
      }
      if (won) finish(true);
      else if (lost) finish(false);
    }
    G.systems.push({ name: 'mission', fn: step });
    // remember what went into the fight (used for stars)
    var startFight0 = G.startFight;
    G.startFight = function () {
      usedAtGo = cartPeopleUnits().length;
      spendAtGo = cartCost(M.cart);
      return startFight0();
    };

    /* ---- objective chip in the top bar ---- */
    var chipT = 0, chipKey = '';
    function part(icon, text, cls) {
      var p = h('span', 'oc ' + (cls ? 'oc-' + cls : ''));
      p.appendChild(iconEl(icon));
      if (typeof text === 'number' && cls === 'bar') { var bar = h('span', 'ocbar'), fill = h('span', 'ocfill'); fill.style.width = Math.round(text * 100) + '%'; bar.appendChild(fill); p.appendChild(bar); }
      else if (text != null) p.appendChild(h('span', 'ocn', String(text)));
      return p;
    }
    function updateChip(force) {
      var el = ui.objChip; if (!el) return;
      var c = counts(), g = def.goal, bits = [];
      if (g === 'hold') bits.push(['flag', Math.floor(Math.min(1, run.holdT / def.flag.hold) * 20) / 20, 'bar']);
      if (g === 'rescue') bits.push(['heart', run.freed ? '✓' : null, run.freed ? 'green' : '']);
      if (g === 'cross' || g === 'reach') bits.push(['flag', null, 'yellow']);
      if (g === 'waves') bits.push(['swords', (Math.min(run.wave + 1, def.waves.length)) + '/' + def.waves.length, 'red']);
      if (g === 'crates') bits.push(['crate', crates.filter(function (cr) { return cr.open; }).length + '/' + crates.length, '']);
      if (g === 'heli') bits.push(['house', run.home + '/' + (def.stranded || []).length, 'blue']);
      if (g !== 'hold' && g !== 'cross' && g !== 'reach' && g !== 'heli') bits.push(['person', c.red, 'red']);
      var key = JSON.stringify(bits);
      if (!force && key === chipKey) return;
      chipKey = key;
      clear(el);
      bits.forEach(function (b) { el.appendChild(part(b[0], b[1], b[2])); });
    }
    G.systems.push({ name: 'missionChip', always: true, fn: function (G, dt) { chipT += dt; if (chipT > 0.25) { chipT = 0; updateChip(false); } } });
    updateChip(true);
    MC.destroy = function () { destroyed = true; };
    return MC;
  }

  /* ---------------- v5 SPELLING GATE ----------------
   * The target word lives only in this closure (and in progress.lastWord, never in the DOM) until solved. */
  function spellLevel() { var v = Number(state.settings.spellLevel); return v === -1 || v === 1 ? v : 0; }
  function speechOK() {
    try {
      if (!(window.Speech && window.Speech.available && window.Speech.available())) return false;
      // web: no Claude voice there; a browser speechSynthesis that has no voices cannot say the word
      if (onWebsite() && window.speechSynthesis && window.speechSynthesis.getVoices) {
        return voicesSeen || window.speechSynthesis.getVoices().length > 0;
      }
      return true;
    } catch (e) { return false; }
  }
  function onWebsite() {
    try { var m = hasStore('account') ? window.Store.account().mode : ''; return m === 'server' || m === 'guest' || m === 'signin'; } catch (e) { return false; }
  }
  var voicesSeen = false;
  try {
    if (window.speechSynthesis && window.speechSynthesis.getVoices) {
      voicesSeen = window.speechSynthesis.getVoices().length > 0;
      if (window.speechSynthesis.addEventListener) window.speechSynthesis.addEventListener('voiceschanged', function () { try { voicesSeen = window.speechSynthesis.getVoices().length > 0; } catch (e) { /* ignore */ } });
    }
  } catch (e) { /* ignore */ }
  function sayWord(text, rate) {
    try { if (window.Speech && window.Speech.sayP) return window.Speech.sayP(text, { force: true, rate: rate || 0.9 }); } catch (e) { /* ignore */ }
    return Promise.resolve(false);
  }
  function renderWord() {
    var M = state.mrun;
    if (!M || !window.BBWords) { go('missions'); return; }
    var def = M.def, pr = progress();
    if (!MS().needsWord(pr, def)) { go('mcard'); return; }
    spellingScreen({
      tier: window.BBWords.tierFor(def.n, spellLevel()), last: pr.lastWord[def.id],
      remember: function (w) { pr.lastWord[def.id] = w; },
      chip: missionChip(def), backIcon: 'flag', onGiveUp: function () { go('missions'); },
      onSolved: function () { pr.words[def.id] = true; }, onGo: function () { go('mcard'); }
    });
  }
  /** v5 spelling screen (missions) - GM: shared with the free-play gate.
   * o: { tier, last, remember(word), chip, backIcon, onGiveUp, onSolved, onGo, cls }
   * a new word every time the screen opens (give up / reload = a different word next time) */
  var spellGen = 0;
  function spellingScreen(o) {
    var pr = progress(), tier = o.tier;
    var picked = window.BBWords.pick(tier, o.last, pr.seen[tier]);
    var W = picked.word;
    o.remember(W.w); pr.seen[tier] = picked.seen;
    saveSettings();
    var hint1 = false, hint2 = false, typed = '', solved = false, look = !speechOK(), timers = [];
    var gen = ++spellGen;   // GM part D: speech queued for this screen (the double "hear") is dropped once he checks
    var s = h('div', 'screen screen-word' + (o.cls ? ' ' + o.cls : ''));
    var bar = topbar({ backIcon: o.backIcon || 'flag', backWord: 'give up', onBack: function () { o.onGiveUp(); } });
    bar.querySelector('button').classList.add('giveup');
    if (o.chip) bar.appendChild(o.chip);
    var hearB = btn({ icon: look ? 'eye' : 'speaker', word: look ? 'look' : 'hear', cls: 'yellow w-hear', silent: true, onClick: hear });
    var h1B = btn({ icon: 'bulb', word: 'sounds', cls: 'w-hint w-h1', onClick: function () { doHint1(true); } });
    var h2B = btn({ icon: 'bulb', word: 'first', cls: 'w-hint w-h2', onClick: doHint2 });
    var tools = h('div', 'w-tools');
    tools.appendChild(hearB); tools.appendChild(h1B); tools.appendChild(h2B);
    bar.appendChild(tools);
    s.appendChild(bar);
    var mid = h('div', 'w-mid');
    var entry = h('div', 'w-entry');
    var lookEl = h('div', 'w-look');
    var spk = h('div', 'w-spk'); spk.appendChild(iconEl('speaker')); spk.setAttribute('aria-hidden', 'true');   // GM: pulses while a read-back plays
    var rbEl = h('div', 'w-rb'); rbEl.setAttribute('aria-hidden', 'true');                                  // GM: his letters, one by one, when nothing can speak
    // GM part D: "check" is silent - its own spoken word would race the read-back of his attempt (a new speak()
    // replaces the one speaking in the Claude voice)
    var checkB = btn({ icon: 'check', word: 'check', cls: 'green w-check', silent: true, onClick: check });
    var goB = btn({ icon: 'right', word: 'go', cls: 'green big w-go', onClick: function () { o.onGo(); } });
    goB.style.display = 'none';
    mid.appendChild(entry); mid.appendChild(spk); mid.appendChild(checkB); mid.appendChild(goB);
    if (window.innerHeight <= 300) { mid.classList.add('in-bar'); bar.insertBefore(mid, tools); }   // very short screens: the letters sit in the top row
    else s.appendChild(mid);
    s.appendChild(lookEl);
    s.appendChild(rbEl);
    var kb = h('div', 'w-kb');
    ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].forEach(function (rowS, ri) {
      var row = h('div', 'w-kbrow');
      rowS.split('').forEach(function (ch) {
        var k = h('button', 'btn w-key'); k.type = 'button'; k.textContent = ch;
        k.addEventListener('click', function (e) { e.preventDefault(); letter(ch); });
        row.appendChild(k);
      });
      if (ri === 2) {
        var bk = h('button', 'btn w-key grey w-back'); bk.type = 'button'; bk.setAttribute('aria-label', 'back'); bk.appendChild(iconEl('backsp'));
        bk.addEventListener('click', function (e) { e.preventDefault(); backsp(); });
        row.appendChild(bk);
      }
      kb.appendChild(row);
    });
    s.appendChild(kb);
    APP.appendChild(s);

    function prefix() { return hint2 ? W.g[0] : ''; }
    function draw() {
      clear(entry);
      entry.classList.toggle('boxed', hint1);
      var letters = (prefix() + typed).split('');
      if (!hint1) {
        letters.forEach(function (ch) { entry.appendChild(h('span', 'w-let', ch)); });
        entry.appendChild(h('span', 'w-caret'));
        return;
      }
      var k = 0;
      W.g.forEach(function (g, bi) {
        var box = h('span', 'w-box w' + g.length);
        for (var i = 0; i < g.length; i++) {
          var ch = letters[k];
          var cell = h('span', 'w-cell' + (bi === 0 && hint2 ? ' given' : ''), ch || '');
          box.appendChild(cell); k++;
        }
        entry.appendChild(box);
      });
      // extra letters beyond the boxes stay visible so he can see and fix them
      while (k < letters.length) { entry.appendChild(h('span', 'w-let extra', letters[k])); k++; }
    }
    function letter(ch) {
      if (solved) return;
      if (typed.length >= 14) { bump(entry); return; }
      typed += ch; sfx('tick'); draw();
    }
    function backsp() { if (solved) return; typed = typed.slice(0, -1); draw(); }
    function speaking(p) {   // the speaker icon pulses while this utterance plays
      spk.classList.add('on');
      var me = {}; speaking.cur = me;
      Promise.resolve(p).then(function () { if (speaking.cur === me) spk.classList.remove('on'); }, function () { if (speaking.cur === me) spk.classList.remove('on'); });
      return p;
    }
    var rbP = null;   // the read-back playing now: the target word ("hear", "sounds") waits until it has finished
    function afterRB(fn) {
      if (!rbP) { fn(); return; }
      var mine = rbP;
      mine.then(function () { if (rbP === mine) rbP = null; if (s.isConnected && !solved) fn(); });
    }
    function hear() {
      if (look) { flash(); return; }
      if (rbP) { afterRB(hear); return; }
      var g0 = gen;
      // (the second, slower "hear" is dropped if he has pressed check meanwhile: it would speak the target word
      // over / instead of the read-back of his attempt)
      speaking(sayWord(W.w, 0.9).then(function () { if (g0 === gen && spellGen === gen && !solved && s.isConnected) return sayWord(W.w, 0.75); }));
    }
    function flash() {   // no speech engine at all: show the word for 2.5 s, then hide it
      lookEl.textContent = W.w; lookEl.classList.add('on');
      var t = setTimeout(function () { lookEl.textContent = ''; lookEl.classList.remove('on'); }, 2500);
      timers.push(t);
    }
    function doHint1(speak) {
      if (hint1 || solved) return;
      hint1 = true; h1B.disabled = true; h1B.classList.add('used');
      draw();
      if (speak && !look) afterRB(function () { speaking(sayWord(W.w, 0.75)); });
    }
    function doHint2() {
      if (hint2 || solved) return;
      if (!hint1) doHint1(false);
      hint2 = true; h2B.disabled = true; h2B.classList.add('used');
      // the typed letters stay after the given first sound
      draw();
    }
    /** GM part D: his attempt, read back - never the target word, never silent */
    function readBack(attempt) {
      gen++;   // anything queued for this screen (e.g. the second "hear") is dropped
      rbEl.classList.remove('on'); clear(rbEl);
      timers.forEach(clearTimeout); timers = [];
      lookEl.textContent = ''; lookEl.classList.remove('on');
      var p;
      try { p = window.Speech && window.Speech.readBack ? window.Speech.readBack(attempt, { rate: 0.9 }) : Promise.resolve({ how: 'none' }); }
      catch (e) { p = Promise.resolve({ how: 'none' }); }
      var mine = rbP = Promise.resolve(p).then(null, function () { return { how: 'none' }; });
      speaking(mine).then(function (r) {
        if (rbP === mine) rbP = null;
        if (!s.isConnected || solved) return;
        if (r && (r.how === 'none')) flashLetters(attempt);
      });
    }
    function flashLetters(attempt) {   // nothing could speak: his letters, large, one at a time
      var ls = attempt.split('');
      clear(rbEl); rbEl.classList.add('on');
      ls.forEach(function (ch, i) {
        var t = setTimeout(function () { clear(rbEl); rbEl.appendChild(h('span', 'w-rb-l', ch)); }, i * 650);
        timers.push(t);
      });
      timers.push(setTimeout(function () { clear(rbEl); rbEl.classList.remove('on'); }, ls.length * 650 + 400));
    }
    function check() {
      if (solved) return;
      var attempt = (prefix() + typed).trim().toLowerCase();
      if (!typed.trim()) { bump(entry); return; }
      if (attempt === W.w) {
        solved = true; gen++;
        o.onSolved(W.w);
        saveSettings();
        clear(entry); entry.classList.remove('boxed'); entry.classList.add('solved');
        W.w.split('').forEach(function (ch) { entry.appendChild(h('span', 'w-let', ch)); });
        checkB.style.display = 'none'; goB.style.display = '';
        h1B.disabled = true; h2B.disabled = true;
        s.classList.add('solved');
        sfx('yes');
        try { if (window.Speech && window.Speech.cancel) window.Speech.cancel(); } catch (e) { /* ignore */ }
        sayWord('yes!', 1).then(function () { return sayWord(W.w, 0.9); });
        return;
      }
      bump(entry, 'shake');   // wrong: gentle shake, his letters stay so he can edit them
      readBack(attempt);      // read back exactly what he typed, so he can hear how it differs from the word
    }
    function onKey(e) {
      if (modalStack.length) return;
      var k = e.key || '';
      if (/^[a-zA-Z]$/.test(k) && !e.ctrlKey && !e.metaKey && !e.altKey) { letter(k.toLowerCase()); e.preventDefault(); e.stopPropagation(); }
      else if (k === 'Backspace') { backsp(); e.preventDefault(); e.stopPropagation(); }
      else if (k === 'Enter') { if (solved) o.onGo(); else check(); e.preventDefault(); e.stopPropagation(); }
    }
    document.addEventListener('keydown', onKey, true);
    state.cleanup = function () {
      document.removeEventListener('keydown', onKey, true); timers.forEach(clearTimeout); gen++;
      try { if (rbP && window.Speech && window.Speech.cancel) window.Speech.cancel(); } catch (e) { /* ignore */ }   // leaving mid read-back: stop it
    };
    draw();
    if (look) setTimeout(flash, 300); else timers.push(setTimeout(hear, 300));
  }

  /* ---------------- GM part C: the free-play gate ----------------
   * Before free play a single player solves ONE maths fact (his maths level; never revealed; "new", coins mat and key
   * as at checkout) and then ONE spelling word (the tier of his highest open mission, shifted by the spelling level).
   * Passing is remembered for 15 minutes (Settings.gatePass) and not across midnight. Parent switch: Settings.gate. */
  var GATE_MS = 15 * 60 * 1000;
  function gateOn() { if (window.BB_TEST_NOGATE === true) return false; return state.settings.gate !== false; }
  function gateDue() {
    if (!gateOn()) return false;
    try { if (window.BBTutor && window.BBTutor.active()) return false; } catch (e) { /* ignore */ }   // the walkthrough goes straight to the field
    var t = Number(state.settings.gatePass) || 0, now = Date.now();
    if (!t || now < t || now - t >= GATE_MS) return true;
    return new Date(t).toDateString() !== new Date(now).toDateString();   // a new day asks again
  }
  function gateBadge(cls) {
    var b = h('span', 'gate-lock ' + (cls || ''));
    b.appendChild(iconEl('lock', 'gl-lock'));
    b.appendChild(h('span', 'gl-num', '+\u2212'));   // (a sum tile without numerals: nothing that could match an answer)
    b.appendChild(h('span', 'gl-abc', 'abc'));
    return b;
  }
  function gateTier() {
    var L = MS() ? MS().MISSIONS : [], i = MS() ? Math.min(MS().firstOpen(progress()), L.length - 1) : 0;
    var n = L[i] && L[i].n ? L[i].n : i + 1;
    return window.BBWords.tierFor(n, spellLevel());
  }
  function gateStepChip(step) {   // which of the two is now: number tile, then abc
    var c = h('div', 'gate-chip');
    c.appendChild(iconEl('lock', 'gc-lock'));
    var a = h('span', 'gc-step gc-num' + (step === 1 ? ' now' : ' done'), '+\u2212');
    var b = h('span', 'gc-step gc-abc' + (step === 2 ? ' now' : ''), 'abc');
    c.appendChild(a); c.appendChild(b);
    return c;
  }
  function renderGate() {
    if (!gateDue()) { go('play'); return; }
    if (!state.loaded || !MX() || !window.BBWords) {
      var sl = h('div', 'screen screen-gate'); sl.appendChild(topbar({}));
      var l = h('div', 'checkout-body'); needData(l, function () {}); sl.appendChild(l); APP.appendChild(sl); return;
    }
    var mathsOk = state.gateMaths && Date.now() - state.gateMaths < GATE_MS;   // (a "give up" on the word keeps the sum done)
    if (!mathsOk) {
      var s = h('div', 'screen screen-checkout screen-gate gate-maths');
      var bar = topbar({ backIcon: 'home', backWord: 'home', onBack: function () { go('home'); } });
      bar.appendChild(gateStepChip(1));
      s.appendChild(bar);
      if (!state.gateQ) state.gateQ = MX().crateQuestion(mathLevel());
      var wrap = h('div', 'checkout-body');
      s.appendChild(wrap);
      APP.appendChild(s);
      var panel = null;
      var mount = function (speakIt) {
        if (panel) panel.destroy();
        clear(wrap);
        panel = mathsPanel(state.gateQ, {
          onDone: function () { state.gateQ = null; state.gateMaths = Date.now(); go('gate'); },
          onNew: function () {   // a different fact at the same level
            var old = state.gateQ.text, q = null;
            for (var k = 0; k < 20 && (!q || q.text === old); k++) q = MX().crateQuestion(mathLevel());
            state.gateQ = q; mount(true);
          }
        });
        wrap.appendChild(panel.el);
        if (speakIt) setTimeout(panel.speak, 150);
      };
      mount(true);
      state.cleanup = function () { if (panel) panel.destroy(); };
      return;
    }
    spellingScreen({
      tier: gateTier(), last: typeof state.settings.gateWord === 'string' ? state.settings.gateWord : '',
      remember: function (w) { state.settings.gateWord = w; saveSettings(); },
      chip: gateStepChip(2), backIcon: 'home', cls: 'gate-word',
      onGiveUp: function () { go('home'); },
      onSolved: function () { state.settings.gatePass = Date.now(); state.gateMaths = 0; saveSettings(); },
      onGo: function () { go('play'); }
    });
  }

  /* ---------------- RESULT ---------------- */
  function renderResult() {
    var r = state.mresult, M = state.mrun;
    if (!r || !M) { go('missions'); return; }
    var def = r.def;
    var s = h('div', 'screen screen-result ' + (r.won ? 'won' : 'lost'));
    var bar = topbar({ backIcon: 'map', backWord: 'map', onBack: function () { go('missions'); } });
    bar.appendChild(missionChip(def));
    s.appendChild(bar);
    var card = h('div', 'result-card');
    if (r.won) {
      var stars = h('div', 'res-stars');
      for (var i = 0; i < 3; i++) {
        var si = iconEl('star', 'res-star' + (i < r.stars ? ' got' : ''));
        si.style.animationDelay = (0.25 + i * 0.35) + 's';
        stars.appendChild(si);
      }
      card.appendChild(stars);
      var why = h('div', 'res-why');
      why.appendChild(part2('swords', true));
      why.appendChild(part2('person', r.alive * 2 >= r.used, r.alive + '/' + r.used));
      var bw = bonusArt(def); bw.classList.add(r.bonus ? 'met' : 'missed'); why.appendChild(bw);
      card.appendChild(why);
      if (def.bonus === 'fast') { var tt = h('div', 'res-time'); tt.appendChild(iconEl('bolt')); tt.appendChild(h('span', '', Math.round(r.t) + ' s')); card.appendChild(tt); }
      var gains = h('div', 'res-gains');
      gains.appendChild(coinChip('+' + r.coins, 'big gain'));
      if (r.slot) { var sl = h('div', 'coin-chip slot-chip big gain'); sl.appendChild(iconEl('person')); sl.appendChild(h('span', 'cn', '+1')); gains.appendChild(sl); }
      card.appendChild(gains);
      var row = h('div', 'row center');
      row.appendChild(btn({ icon: 'again', word: 'again', cls: 'yellow', onClick: function () { go('shop'); } }));
      row.appendChild(btn({ icon: 'map', word: 'next', cls: 'green big next-arrow', onClick: function () { state.mrun = null; go('missions'); } }));
      card.appendChild(row);
      setTimeout(function () { say(r.stars + ' ' + (r.stars === 1 ? 'star' : 'stars') + '. ' + r.coins + ' coins'); }, 300);
    } else {
      var art = h('div', 'win-art lost'); art.appendChild(iconEl('again', 'big')); card.appendChild(art);
      card.appendChild(h('div', 'win-word', 'again'));
      var row2 = h('div', 'row center');
      row2.appendChild(btn({ icon: 'again', word: 'again', cls: 'green big', onClick: function () { go('shop'); } }));
      card.appendChild(row2);
      setTimeout(function () { say('again'); }, 200);
    }
    s.appendChild(card);
    APP.appendChild(s);
    function part2(icon, ok, txt) {
      var p = h('div', 'res-part' + (ok ? ' met' : ' missed'));
      p.appendChild(iconEl(icon));
      if (txt) p.appendChild(h('span', 'rp-n', txt));
      return p;
    }
    state.keyDown = function (e) { if (e.key === 'Enter') { e.preventDefault(); if (r.won) { state.mrun = null; go('missions'); } else go('shop'); } };
  }

  /* ================================================================
   * ONLINE PLAY (SPEC_MP): screens, deploy, host-authoritative battle.
   *   js/net.js     = WebRTC links + signalling           (window.BBNet)
   *   js/online.js  = session: lobby, armies, sprites, validation, snapshot codec (window.BBOnline)
   *   here          = screens + the battle: the host runs the real engine; guests draw snapshots + events.
   * ================================================================ */
  var OR = null;   // the online run: { S, deploy, nb (battle adapter), ... } - one at a time
  var NET_INTERP = 0.12, NET_TICK = 0.1, NET_FULL_EVERY = 10, NET_EXTRA = 0.25;
  var KIND_IDX = ['fists', 'knife', 'pistol', 'smg', 'rifle', 'mg', 'sniper', 'bazooka', 'cannon', 'vmg', 'tool'];
  var EMOTES = [['thumb', 'yes'], ['laugh', 'ha ha'], ['oops', 'oops'], ['gg', 'good game']];
  function BrickBattleUI() { return window.BrickBattle && window.BrickBattle.ui; }
  function onlineOK() { try { return !!(window.BBOnline && window.BBOnline.available()); } catch (e) { return false; } }
  /** v10 "near" play (two devices on one Wi-Fi or hotspot, no internet, paired with QR codes): any browser with direct
   *  links and a way to pair; not inside Claude, where direct links are blocked. */
  function nearOK() { try { return typeof window.RTCPeerConnection === 'function' && !!(window.BBNet && window.BBNet.lan) && !window.claude; } catch (e) { return false; } }
  function lanOn() { try { return !!(window.BBNet && window.BBNet.lan && window.BBNet.lan.on()); } catch (e) { return false; } }
  function serverOnline() { try { return !!(window.BB_API && window.BB_API.online === true); } catch (e) { return false; } }
  // the back end's answer (store.js sets window.BB_API from /api/me) can come after Home was drawn
  window.addEventListener('bb-api', function () { if (state.screen === 'home') { try { refresh(); } catch (e) { /* ignore */ } } });
  function hostNow() { return (window.performance ? performance.now() : Date.now()) / 1000; }
  function myNick() {
    try {
      var me = window.BB_API && window.BB_API.me;
      var n = typeof me === 'string' ? me : me && (me.name || me.username);
      if (typeof n === 'string' && /^[A-Za-z0-9]{3,12}$/.test(n)) return n;
    } catch (e) { /* ignore */ }
    try { var v = localStorage.getItem('bb-nick'); if (v && /^[A-Za-z0-9]{3,12}$/.test(v)) return v; } catch (e) { /* ignore */ }
    return null;
  }
  /** guest nickname, asked once (3-12 letters / digits), remembered on this device */
  function askNick(then) {
    modal(function (card, close) {
      card.classList.add('nick-card');
      card.appendChild(iconEl('person', 'big'));
      var input = h('input', 'name-input nick-input'); input.type = 'text'; input.maxLength = 12; input.autocomplete = 'off'; input.spellcheck = false;
      input.setAttribute('aria-label', 'name'); input.value = myNick() || '';
      card.appendChild(input);
      var row = h('div', 'row center');
      var okB = btn({ icon: 'check', word: 'ok', cls: 'green', onClick: function () {
        var v = input.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
        if (v.length < 3) { bump(input); return; }
        try { localStorage.setItem('bb-nick', v); } catch (e) { /* ignore */ }
        close(); then(v);
      } });
      row.appendChild(btn({ icon: 'speaker', word: 'say', cls: 'blue', silent: true, onClick: function () { say(input.value || 'name'); } }));
      row.appendChild(okB);
      card.appendChild(row);
      input.addEventListener('input', function () { var c = input.value.replace(/[^A-Za-z0-9]/g, ''); if (c !== input.value) input.value = c; });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') okB.click(); });
      setTimeout(function () { try { input.focus(); } catch (e) { /* ignore */ } }, 50);
    });
  }
  function withNick(then) { var n = myNick(); if (n) then(n); else askNick(then); }

  /** small composed picture for a format: coloured people in rows */
  function formatArt(mode) {
    var art = h('div', 'fmt-art');
    var groups = mode === '2v2' ? [['blue', 'blue'], ['red', 'red']] : mode === '1v1v1' ? [['blue'], ['red'], ['green']] : [['blue'], ['red']];
    groups.forEach(function (g, i) {
      if (i) art.appendChild(iconEl('swords', 'fmt-vs'));
      var gr = h('div', 'fmt-grp');
      g.forEach(function (t) { gr.appendChild(iconEl('person', 'fmt-p t-' + t)); });
      art.appendChild(gr);
    });
    return art;
  }
  function onlineTopbar(onBack) { return topbar({ backIcon: 'back', backWord: 'back', onBack: onBack || function () { go('home'); } }); }

  /* ---------------- online home: host or join ---------------- */
  function renderOnline() {
    var s = h('div', 'screen screen-online-home');
    var bar = onlineTopbar();
    var t = h('div', 'title-chip blue'); t.appendChild(iconEl('globe')); var tl = h('span', 'lbl'); tl.appendChild(h('span', 'w', 'online')); tl.appendChild(h('span', 'p', 'online')); t.appendChild(tl); bar.appendChild(t);
    var nick = myNick();
    var nb = btn({ icon: 'person', word: nick || 'name', cls: 'small nick-chip', silent: true, onClick: function () { askNick(function () { refresh(); }); } });
    nb.querySelector('.w').textContent = nick || 'name';
    bar.appendChild(nb);
    s.appendChild(bar);
    if (!OR && lanOn()) { try { window.BBNet.lan.stop(); } catch (e) { /* ignore */ } }   // back from a near game: the website's way again
    var tiles = h('div', 'tiles');
    if (serverOnline()) {
      tiles.appendChild(btn({ icon: 'house', word: 'host', phrase: 'host a game', cls: 'tile green', onClick: function () { withNick(function () { go('ohost'); }); } }));
      tiles.appendChild(btn({ icon: 'key', word: 'join', phrase: 'join a game', cls: 'tile blue', onClick: function () { withNick(function () { go('ojoin'); }); } }));
    }
    if (nearOK()) tiles.appendChild(btn({ icon: 'qr', word: 'near', phrase: 'play near', cls: 'tile yellow tile-near', onClick: function () { withNick(function () { go('onear'); }); } }));
    s.appendChild(tiles);
    APP.appendChild(s);
  }
  /* ---------------- v10 "near": pair two devices with QR codes, no internet ----------------
   * The joining device shows code 1, the host scans it and shows code 2, the joining device scans that. */
  var vendorP = null;
  function loadVendor() {
    if (vendorP) return vendorP;
    function one(src, ok) { return new Promise(function (res, rej) { if (ok()) return res(); var sc = document.createElement('script'); sc.src = src; sc.onload = function () { res(); }; sc.onerror = function () { rej(new Error(src)); }; document.head.appendChild(sc); }); }
    vendorP = Promise.all([one('js/vendor/qrcode.js', function () { return typeof window.qrcode === 'function'; }), one('js/vendor/jsQR.js', function () { return typeof window.jsQR === 'function'; })]);
    vendorP.catch(function () { vendorP = null; });
    return vendorP;
  }
  /** the QR picture for a text: black on white with a quiet border, as big as the box allows */
  function qrCanvas(text) {
    var q = window.qrcode(0, 'L'); q.addData(text, 'Byte'); q.make();
    var n = q.getModuleCount(), quiet = 4, px = Math.max(3, Math.floor(900 / (n + quiet * 2)));
    var cv = document.createElement('canvas'); cv.width = cv.height = (n + quiet * 2) * px; cv.className = 'qr-cv';
    var c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.fillStyle = '#000';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (q.isDark(y, x)) c.fillRect((x + quiet) * px, (y + quiet) * px, px, px);
    cv.setAttribute('data-n', n);
    return cv;
  }
  /** camera scanner inside box: calls onText(text) for every code it reads until stop() */
  function qrScanner(box, onText) {
    var video = document.createElement('video'); video.className = 'qr-video'; video.setAttribute('playsinline', ''); video.muted = true;
    box.appendChild(video);
    var SC = { stream: null, timer: 0, stopped: false, ok: false }, det = null, cv = document.createElement('canvas'), busyNow = false;
    try { if ('BarcodeDetector' in window) det = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { det = null; }
    function got(t) { if (!SC.stopped && typeof t === 'string' && t.slice(0, 2) === 'BB') onText(t); }
    function tick() {
      if (SC.stopped || busyNow || video.readyState < 2 || !video.videoWidth) return;
      busyNow = true;
      var fin = function () { busyNow = false; };
      var soft = function () {   // the bundled reader (Windows and others without a built-in one)
        try {
          var k = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));   // full camera detail: small or distant codes still read
          cv.width = Math.round(video.videoWidth * k); cv.height = Math.round(video.videoHeight * k);
          var c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(video, 0, 0, cv.width, cv.height);
          var d = c.getImageData(0, 0, cv.width, cv.height), r = window.jsQR ? window.jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' }) : null;
          if (r && r.data) got(r.data);
        } catch (e) { /* ignore */ }
        fin();
      };
      if (det) det.detect(video).then(function (codes) { if (codes && codes.length) { got(codes[0].rawValue); fin(); } else soft(); }, soft);
      else soft();
    }
    SC.start = function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error('nocam'));
      // The camera opened when "host" / "join" was pressed is used again. Opening the same camera a second time while
      // the first is still running fails or stays black on some phones (seen on a Samsung).
      var live = null;
      try { if (NEAR_WARM && NEAR_WARM.getVideoTracks().some(function (t) { return t.readyState === 'live'; })) live = NEAR_WARM; } catch (e) { live = null; }
      var open = live ? Promise.resolve(live) : navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } })
        .catch(function () { return navigator.mediaDevices.getUserMedia({ audio: false, video: true }); });   // any camera at all
      return open.then(function (st) {
        if (SC.stopped) { if (st !== NEAR_WARM) st.getTracks().forEach(function (t) { t.stop(); }); return; }
        SC.shared = st === NEAR_WARM;
        SC.stream = st; SC.ok = true; video.srcObject = st;
        var pl = video.play(); if (pl && pl.catch) pl.catch(function () { /* ignore */ });
        SC.timer = setInterval(tick, 180);
      });
    };
    SC.stop = function () { SC.stopped = true; if (SC.timer) clearInterval(SC.timer); try { if (SC.stream && !SC.shared) SC.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ } try { video.srcObject = null; } catch (e) { /* ignore */ } };
    return SC;
  }
  /** ask for the camera once, up front. Besides scanning, a page that may use the camera gets the device's real
   *  local address in its connection details, which a hotspot needs. Never fails the flow. */
  function camWarm() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.resolve(false);
      return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } }).then(function (st) { NEAR_WARM = st; return true; }, function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }
  var NEAR_WARM = null, NEAR_INFO = '';
  function camCool() { try { if (NEAR_WARM) NEAR_WARM.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { /* ignore */ } NEAR_WARM = null; }

  function renderONear() {
    var s = h('div', 'screen screen-onear'), LAN = window.BBNet.lan, live = { scan: null, S: null, done: false, role: null };
    function cleanup() { if (live.scan) { live.scan.stop(); live.scan = null; } camCool(); }
    function cancel() {
      cleanup(); live.done = true;
      try { if (live.S && !OR) live.S.leave(); } catch (e) { /* ignore */ }
      try { LAN.onOut(null); if (!OR) LAN.stop(); } catch (e) { /* ignore */ }
      go('online');
    }
    s.appendChild(onlineTopbar(cancel));
    var body = h('div', 'near-body'); s.appendChild(body);
    APP.appendChild(s);
    function clear() { if (live.scan) { live.scan.stop(); live.scan = null; } if (live.dbgT) { clearInterval(live.dbgT); live.dbgT = 0; } while (body.firstChild) body.removeChild(body.firstChild); }
    /** small status text while the two devices try to reach each other (for whoever looks after the game) */
    function status() {
      var pre = h('pre', 'near-dbg'), t0 = Date.now(); body.appendChild(pre);
      var up = function () { if (live.done || !pre.isConnected) { clearInterval(live.dbgT); live.dbgT = 0; return; } try { var d = LAN.debug(); if (!/no link yet/.test(d)) live.lastDbg = d; pre.textContent = Math.round((Date.now() - t0) / 1000) + ' s\n' + d; } catch (e) { /* ignore */ } };
      live.dbgT = setInterval(up, 1000); up();
    }
    function head(icon, word, n) {
      var hd = h('div', 'near-head');
      hd.appendChild(h('span', 'near-n', String(n)));
      hd.appendChild(iconEl(icon, 'near-ic')); hd.appendChild(h('span', 'near-w', word));
      body.appendChild(hd); say(word);
    }
    function fail(er) {
      // keep what was known at the moment it failed, to show on the failure screen
      var now = ''; try { now = LAN.debug(); } catch (e) { now = ''; }
      NEAR_INFO = 'near: ' + String(er && (er.code || er.message) || 'failed').slice(0, 30) + '\n' + (/no link yet/.test(now) && live.lastDbg ? live.lastDbg : now);
      cleanup(); live.done = true; try { LAN.onOut(null); LAN.stop(); } catch (e) { /* ignore */ } go('ofail');
    }

    function choose() {
      clear();
      var tiles = h('div', 'tiles near-tiles');
      tiles.appendChild(btn({ icon: 'house', word: 'host', phrase: 'host a game', cls: 'tile green near-host', onClick: function () { begin('host'); } }));
      tiles.appendChild(btn({ icon: 'key', word: 'join', phrase: 'join a game', cls: 'tile blue near-join', onClick: function () { begin('guest'); } }));
      body.appendChild(tiles);
    }
    function begin(role) {
      live.role = role;
      clear(); body.appendChild(loaderEl());
      Promise.all([loadVendor(), camWarm()]).then(function () {
        if (live.done) return;
        LAN.start(role);
        if (role === 'host') {
          window.BBOnline.host(myNick(), '1v1').then(function (S) {
            if (live.done) { try { S.leave(); } catch (e) { /* ignore */ } return; }
            live.S = S;
            S.on('join', function () { if (live.done) return; live.done = true; cleanup(); onlineBegin(S); go('lobby'); });
            LAN.onOut(function (text) { if (!live.done) showCode(text, 2); });   // his answer is ready: show it
            scanStep(1);
          }, fail);
        } else {
          LAN.onOut(function (text) { if (!live.done) showCode(text, 1); });     // this device's code comes first
          window.BBOnline.join('NEAR', myNick()).then(function (S) {
            if (live.done) { try { S.leave(); } catch (e) { /* ignore */ } return; }
            live.done = true; cleanup(); onlineBegin(S); go('lobby');
          }, function (er) { if (!live.done) fail(er); });
        }
      }, fail);
    }
    /** show this device's code. n = 1: the joining device shows first; n = 2: the host shows the answer. */
    function showCode(text, n) {
      clear();
      head('qr', 'show', n);
      var wrap = h('div', 'qr-wrap'); wrap.appendChild(qrCanvas(text)); body.appendChild(wrap);
      var row = h('div', 'row center near-row');
      if (n === 1) row.appendChild(btn({ icon: 'camera', word: 'scan', cls: 'green near-next pulse-me', onClick: function () { scanStep(2); } }));
      else { var w = h('div', 'near-wait'); w.appendChild(iconEl('hourglass')); row.appendChild(w); }
      var isAnswer = n === 2;
      row.appendChild(btn({ icon: 'copy', word: 'copy', cls: 'small grey near-copy', silent: true, onClick: function () { try { navigator.clipboard.writeText(text); sfx('click'); } catch (e) { /* ignore */ } } }));
      body.appendChild(row);
      if (isAnswer) status();
      s.setAttribute('data-step', 'show' + n);
    }
    /** scan the other device's code. n = 1: the host scans the joiner's; n = 2: the joiner scans the host's. */
    function scanStep(n) {
      clear();
      head('camera', 'scan', n);
      var box = h('div', 'qr-scan'); body.appendChild(box);
      var taken = false;
      function take(text) {
        if (taken || live.done) return;
        taken = true;
        LAN.deliver(text).then(function () {
          sfx('coin');
          if (live.scan) { live.scan.stop(); live.scan = null; }
          clear(); body.appendChild(loaderEl()); status();   // host: his answer code appears in a moment; joiner: the link comes up
          s.setAttribute('data-step', 'wait' + n);
        }, function () { taken = false; sfx('clunk'); bump(box); });   // not the right code (his own, or something else)
      }
      live.scan = qrScanner(box, take);
      live.scan.start().catch(function (er) {
        box.classList.add('nocam'); box.appendChild(iconEl('camera', 'nocam-ic'));
        box.appendChild(h('div', 'nocam-why', String(er && (er.name || er.message) || 'camera').slice(0, 40)));
        box.appendChild(btn({ icon: 'camera', word: 'again', cls: 'green nocam-again', onClick: function () { camCool(); scanStep(n); } }));
      });
      var row = h('div', 'row center near-row');
      if (n === 2) row.appendChild(btn({ icon: 'qr', word: 'show', cls: 'small blue near-back', onClick: function () { var t = LAN.lastOut(); if (t) showCode(t, 1); } }));
      // no camera (or it will not read): the code can be pasted as text
      row.appendChild(btn({ icon: 'copy', word: 'paste', cls: 'small grey near-paste', silent: true, onClick: function () {
        var useText = function (t) { if (t) take(String(t)); };
        try { navigator.clipboard.readText().then(useText, function () { var t = window.prompt('code'); useText(t); }); } catch (e) { useText(window.prompt('code')); }
      } }));
      body.appendChild(row);
      s.setAttribute('data-step', 'scan' + n);
    }
    choose();
  }
  function renderOHost() {
    var s = h('div', 'screen screen-ohost');
    s.appendChild(onlineTopbar(function () { go('online'); }));
    var row = h('div', 'fmt-row');
    ['1v1', '2v2', '1v1v1'].forEach(function (mode) {
      var b = h('button', 'fmt-btn'); b.type = 'button'; b.setAttribute('aria-label', mode); b.setAttribute('data-mode', mode);
      b.appendChild(formatArt(mode));
      b.addEventListener('click', function () {
        say(mode === '1v1v1' ? 'three teams' : mode === '2v2' ? 'two and two' : 'one and one');
        startHost(mode, s);
      });
      row.appendChild(b);
    });
    s.appendChild(row);
    APP.appendChild(s);
  }
  function busy(s, on) { s.classList.toggle('busy', !!on); var l = s.querySelector('.o-loader'); if (on && !l) { l = loaderEl(function () { go('online'); }); l.classList.add('o-loader'); s.appendChild(l); } else if (!on && l) l.remove(); }
  function startHost(mode, s) {
    if (s.classList.contains('busy')) return;
    busy(s, true);
    window.BBOnline.host(myNick(), mode).then(function (S) {
      onlineBegin(S);
      go('lobby');
    }, function () { busy(s, false); go('ofail'); });
  }
  var JOIN_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  function renderOJoin() {
    var s = h('div', 'screen screen-ojoin');
    s.appendChild(onlineTopbar(function () { go('online'); }));
    var code = '';
    var slots = h('div', 'code-slots');
    for (var i = 0; i < 4; i++) slots.appendChild(h('span', 'code-slot'));
    var pad = h('div', 'letter-pad');
    function sync() {
      Array.prototype.forEach.call(slots.children, function (el, k) { el.textContent = code[k] || ''; el.classList.toggle('on', k === code.length); });
      goB.disabled = code.length !== 4; goB.classList.toggle('go-ready', code.length === 4);
    }
    JOIN_LETTERS.split('').forEach(function (L) {
      var b = h('button', 'lp-key', L); b.type = 'button'; b.setAttribute('aria-label', L);
      b.addEventListener('click', function () { if (code.length < 4) { code += L; say(L); sync(); } else bump(slots); });
      pad.appendChild(b);
    });
    var back = h('button', 'lp-key lp-back'); back.type = 'button'; back.setAttribute('aria-label', 'back'); back.appendChild(iconEl('backsp'));
    back.addEventListener('click', function () { code = code.slice(0, -1); sync(); });
    pad.appendChild(back);
    var goB = btn({ icon: 'go', word: 'go', cls: 'green join-go', onClick: function () { tryJoin(); } });
    var top = h('div', 'join-top'); top.appendChild(slots); top.appendChild(goB);
    s.appendChild(top);
    s.appendChild(pad);
    APP.appendChild(s);
    sync();
    function tryJoin() {
      if (code.length !== 4 || s.classList.contains('busy')) return;
      busy(s, true);
      var attempt = function (n) {   // one quiet second try when the direct connection did not come up
        return window.BBOnline.join(code, myNick()).catch(function (er) { if (n < 1 && er && er.code === 'connect') return attempt(n + 1); throw er; });
      };
      attempt(0).then(function (S) {
        onlineBegin(S);
        go(S.phase === 'lobby' ? 'lobby' : 'lobby');
      }, function (er) {
        busy(s, false);
        var c = er && er.code;
        if (c === 'connect' || c === 'network' || c === 'timeout') { go('ofail'); return; }
        // the nickname is taken / not allowed: pick another one, then try the same code again
        if (c === 'name_taken' || c === 'bad_name' || c === 'rude_name') {
          sfx('click'); say('name taken');
          var pn = h('div', 'pop bad'); pn.appendChild(iconEl('person')); document.body.appendChild(pn); setTimeout(function () { pn.remove(); }, 1100);
          setTimeout(function () { askNick(function () { tryJoin(); }); }, 700);
          return;
        }
        if (c === 'wait') {   // too many tries: a little hourglass, the code stays
          var pw = h('div', 'pop bad'); pw.appendChild(iconEl('hourglass')); document.body.appendChild(pw); setTimeout(function () { pw.remove(); }, 1500);
          say('wait'); return;
        }
        // no such room / full / started: shake the code and clear it
        var full = c === 'full' || c === 'refused' || c === 'locked';
        bump(slots); sfx('click'); say(full ? 'full' : 'no');
        var p = h('div', 'pop bad'); p.appendChild(iconEl(full ? 'lock' : 'x')); document.body.appendChild(p); setTimeout(function () { p.remove(); }, 1100);
        code = ''; sync();
      });
    }
    state.keyDown = function (e) {
      if (isTyping(e)) return;
      var k = (e.key || '').toUpperCase();
      if (k.length === 1 && JOIN_LETTERS.indexOf(k) >= 0 && code.length < 4) { code += k; sync(); }
      else if (e.key === 'Backspace') { code = code.slice(0, -1); sync(); }
      else if (e.key === 'Enter') tryJoin();
    };
  }
  /** "cannot connect": two houses with a broken line, retry; "?" explains it to the parent in two sentences */
  function renderOFail(kind) {
    var s = h('div', 'screen screen-ofail');
    s.appendChild(onlineTopbar(function () { go('online'); }));
    var art = h('div', 'fail-art');
    art.appendChild(iconEl('house', 'fa-house'));
    var line = h('div', 'fa-line'); line.appendChild(h('span', 'fa-seg')); line.appendChild(iconEl('bolt', 'fa-break')); line.appendChild(h('span', 'fa-seg'));
    art.appendChild(line);
    art.appendChild(iconEl('house', 'fa-house'));
    s.appendChild(art);
    var row = h('div', 'row center');
    row.appendChild(btn({ icon: 'retry', word: 'retry', cls: 'green big-retry', onClick: function () { go('online'); } }));
    var help = h('div', 'fail-help');
    help.appendChild(h('p', null, kind === 'host' ? 'The other computer that started this game has left or lost its connection.' : 'Some home, school or phone networks block direct connections between two computers.'));
    help.appendChild(h('p', null, kind === 'host' ? 'Start a new game from the online screen.' : 'Try again, or join from another network (for example a home Wi-Fi instead of a school one).'));
    row.appendChild(btn({ icon: 'help', word: '?', cls: 'small grey fail-q', silent: true, onClick: function () { s.classList.toggle('help-open'); } }));
    if (NEAR_INFO && kind !== 'host') { s.appendChild(h('pre', 'near-dbg near-dbg-fail', NEAR_INFO)); NEAR_INFO = ''; }
    if (kind === 'host' && LOST_WHY) art.appendChild(h('div', 'fail-why', 'code: ' + LOST_WHY.replace(/[^a-z0-9-]/gi, '').slice(0, 20)));   // which kind of break (for whoever looks after the game)
    s.appendChild(row);
    s.appendChild(help);
    APP.appendChild(s);
    say(kind === 'host' ? 'host left' : 'cannot connect');
  }
  function renderOLost() { renderOFail('host'); }
  /** v10: the link to the host broke in the middle of a battle. Join the same room again with the same name (the host
   *  keeps the seat and sends the whole battle again); up to 3 tries in 30 s, a small "wait" sign meanwhile. */
  var LOST_WHY = '', reconnecting = null;
  function onlineReconnect(code) {
    if (reconnecting) return;
    var sign = h('div', 'net-note'); sign.appendChild(iconEl('hourglass')); sign.appendChild(h('span', 'wd', 'wait'));
    document.body.appendChild(sign); say('wait');
    var R = reconnecting = { tries: 0, sign: sign, until: Date.now() + 30000 };   // give up after 30 s (or 3 tries)
    setTimeout(function () { if (reconnecting === R && !(OR && OR.deploy)) { if (OR && OR.S) { try { OR.S.leave(); } catch (e) { /* ignore */ } OR = null; } end(false); } }, 30000);
    function end(ok) { if (reconnecting === R) reconnecting = null; try { sign.remove(); } catch (e) { /* ignore */ } if (!ok) go('olost'); }
    (function attempt() {
      if (reconnecting !== R) return;
      R.tries++;
      window.BBOnline.join(code, myNick()).then(function (S2) {
        if (reconnecting !== R) { try { S2.leave(); } catch (e) { /* ignore */ } return; }
        onlineBegin(S2);
        // the host now sends the battle again ("deploy"), which opens the battle screen; give that 20 s
        var t0 = Date.now(), iv = setInterval(function () {
          if (!OR || OR.S !== S2) { clearInterval(iv); end(state.screen !== 'obattle' ? true : true); return; }
          if (OR.deploy && OR.nb) { clearInterval(iv); end(true); return; }
          if (Date.now() - t0 > 20000) { clearInterval(iv); OR = null; try { S2.leave(); } catch (e) { /* ignore */ } end(false); }
        }, 250);
      }, function (er) {
        var c = er && er.code;
        // not there any more (room closed, battle over): stop. Anything else (host has not noticed yet, network blip): again
        if (c === 'gone' || c === 'not_found' || c === 'started' || c === 'full' || R.tries >= 3 || Date.now() > R.until) { end(false); return; }
        setTimeout(attempt, 1500);
      });
    })();
  }

  /* ---------------- session plumbing (one dispatcher for every screen) ---------------- */
  function onlineBegin(S) {
    if (OR && OR.S && OR.S !== S) { try { OR.S.leave(); } catch (e) { /* ignore */ } }
    OR = { S: S, deploy: null, nb: null, oc: null, army: null };
    S.on('lobby', function () { if (OR && OR.S === S && OR.onLobby) OR.onLobby(); });
    S.on('host', function (m) { onlineHostMsg(S, m); });
    S.on('snap', function (buf) { if (OR && OR.nb && OR.nb.onSnap) OR.nb.onSnap(buf); });
    S.on('hostLost', function (why) {
      if (!OR || OR.S !== S) return;
      var inBattle = state.screen === 'obattle', code = S.code;
      OR = null; S.leave();
      LOST_WHY = String(why || '');
      if (inBattle && code && !lanOn()) onlineReconnect(code); else go('olost');   // a near game cannot re-pair by itself (it needs the two codes again)   // v10: a dropped guest tries to get back in by himself
    });
    S.on('fail', function (why) {
      if (!OR || OR.S !== S) return;
      if (why === 'token' && S.phase === 'lobby') { OR = null; S.leave(); go('online'); setTimeout(function () { askNick(function () { refresh(); }); }, 200); return; }   // another guest took his nickname
      if (S.role === 'host' && S.phase !== 'lobby') return;   // the battle runs browser to browser; the server is not needed for it
      if (S.role === 'guest' || why === 'room') { OR = null; S.leave(); go(S.role === 'guest' ? 'olost' : 'ofail'); }
    });
    S.on('emote', function (id, k, u) { if (OR && OR.onEmote) OR.onEmote(id, k, u); });
    S.on('armyNo', function (why) { if (OR && OR.S === S) { tooManyCoins(); if (OR.onLobby) OR.onLobby(); } });   // GM: the host refused his army
    if (S.role === 'host') {
      S.on('place', function (p, m) { if (OR && OR.oc && OR.oc.onPlace) OR.oc.onPlace(p, m); });
      S.on('order', function (p, o) { if (OR && OR.nb && OR.nb.onOrder) OR.nb.onOrder(p, o); });
      S.on('pauseReq', function (p, on) { if (OR && OR.nb) OR.nb.pauseReq(p.id, on); });
      S.on('resync', function () { if (OR && OR.nb) OR.nb.forceFull = true; });
      S.on('lost', function (p) {
        if (OR && OR.nb) OR.nb.onLost(p); else if (OR && OR.oc && OR.oc.onLost) OR.oc.onLost(p);
        // v10: tell the host that a player dropped (he may come back by himself in a few seconds)
        try {
          var pp = h('div', 'net-note bad'); pp.appendChild(iconEl('person')); pp.appendChild(iconEl('bolt')); pp.appendChild(h('span', 'wd', String(p && p.name || '').slice(0, 12)));
          document.body.appendChild(pp); setTimeout(function () { pp.remove(); }, 3500); sfx('clunk'); say('lost');
        } catch (e) { /* ignore */ }
      });
      S.on('rejoin', function (p) { onlineRejoin(p); });
    }
  }
  /** GM: "too many coins" - a coin pile with a red cross, spoken once (his army must be picked again) */
  function tooManyCoins() {
    var p = h('div', 'pop bad coins-no');
    p.appendChild(iconEl('coin')); var x = iconEl('x', 'cn-x'); p.appendChild(x);
    document.body.appendChild(p);
    setTimeout(function () { p.remove(); }, 1800);
    sfx('click'); say('too many coins');
  }
  function onlineLeave() {
    var o = OR; OR = null;
    if (o && o.S) o.S.leave();
  }
  function onlineHostMsg(S, m) {
    if (!OR || OR.S !== S) return;
    switch (m.t) {
      case 'deploy':
        if (!validDeploy(m)) break;
        OR.deploy = m; OR.pendingStart = null; S.E.hideLeave = false;
        (function wait(n) {   // sprites may still be decoding (a rejoin gets every army again)
          if (!OR || OR.deploy !== m) return;
          if (!S.spritesReady() && n < 60) { setTimeout(function () { wait(n + 1); }, 100); return; }
          buildNetRegistry(S); go('obattle');
        })(0);
        break;
      case 'start': if (OR.oc && OR.oc.onStart) OR.oc.onStart(m); else OR.pendingStart = m; break;
      case 'count': if (OR.oc && OR.oc.onCount) OR.oc.onCount(m.n); break;
      case 'go': if (OR.oc && OR.oc.onGo) OR.oc.onGo(); break;
      case 'ev': case 'pause': case 'zzz': case 'win': case 'obj': if (OR.nb) OR.nb.onHost(m); break;
      case 'lobbyBack': OR.deploy = null; if (state.screen !== 'lobby') go('lobby'); break;
    }
  }
  function validDeploy(m) {
    var I = window.BBOnline.isInt, N = window.BBOnline.isNum;
    if (!I(m.seed, 1, 4294967295) || !m.settings || !m.owners || typeof m.owners !== 'object') return false;
    if (window.BBOnline.TERRAINS.indexOf(m.settings.terrain) < 0 || !window.BBOnline.MAPS[m.settings.map]) return false;
    if (m.settings.gm != null && GAME_MODES.indexOf(m.settings.gm) < 0) return false;   // GM
    if (objModeOK(m.settings.gm) && !clockOK(m.settings.gm, m.settings.clock)) return false;
    var ok = true;
    Object.keys(m.owners).forEach(function (k) {
      var o = m.owners[k];
      if (!/^p\d$/.test(k) || !o || !isTeam(o.team) || !o.zone || !N(o.zone.x, 0, 6000) || !N(o.zone.y, 0, 4000) || !N(o.zone.w, 50, 6000) || !N(o.zone.h, 50, 4000)) ok = false;
    });
    return ok;
  }
  /** soldiers + photographed vehicles of every player, as engine refIds (memory only) */
  function buildNetRegistry(S) {
    Object.keys(NETFIGS).forEach(function (k) { delete NETFIGS[k]; });
    Object.keys(NETVEH).forEach(function (k) { delete NETVEH[k]; });
    S.list().forEach(function (p) {
      var a = p.id === S.me && S.myArmy ? { figs: S.myArmy.figs.map(function (f) { return { name: f.name, w: f.w }; }), vehs: S.myArmy.vehs.map(function (v) { return v.b ? { b: v.b } : { photo: 1, n: v.n }; }) } : p.army;
      var sp = S.sprites[p.id];
      if (!a || !sp) return;
      a.figs.forEach(function (f, i) { if (sp.f[i]) NETFIGS['net:' + p.id + ':' + i] = { name: f.name, w: f.w.slice(), sprite: sp.f[i] }; });
      a.vehs.forEach(function (v, i) { if (v.photo && sp.v[i]) NETVEH['netv:' + p.id + ':' + i] = { name: v.n || 'vehicle', sprite: sp.v[i] }; });
    });
  }
  function armyOf(S, pid) {
    var p = S.player(pid);
    if (!p) return null;
    if (pid === S.me && S.myArmy) return { figs: S.myArmy.figs.map(function (f) { return { name: f.name, w: f.w }; }), vehs: S.myArmy.vehs.map(function (v) { return v.b ? { b: v.b } : { photo: 1, n: v.n }; }) };
    return p.army || null;
  }
  /** the cart (deploy list) of one player: figure + vehicle refIds of his army */
  function netCart(S, pid) {
    var a = armyOf(S, pid), out = [];
    if (!a) return out;
    a.figs.forEach(function (f, i) { out.push({ kind: 'figure', refId: 'net:' + pid + ':' + i, name: f.name, k: 'f', i: i }); });
    a.vehs.forEach(function (v, i) { out.push({ kind: 'vehicle', refId: v.b ? v.b : 'netv:' + pid + ':' + i, name: v.b ? ((partsById()[v.b] || {}).name || 'vehicle') : (v.n || 'vehicle'), k: 'v', i: i }); });
    return out;
  }

  /* ---------------- lobby ---------------- */
  function renderLobby() {
    if (!OR || !OR.S) { go('online'); return; }
    var S = OR.S, host = S.role === 'host';
    if (host && S.phase !== 'lobby') S.phase = 'lobby';
    var s = h('div', 'screen screen-lobby' + (host ? ' is-host' : ''));
    var bar = topbar({ backIcon: 'x', backWord: 'leave', onBack: function () { sure('door').then(function (yes) { if (yes) { onlineLeave(); go('online'); } }); } });
    // the big code, spoken letter by letter on tap
    var codeB = h('button', 'code-big'); codeB.type = 'button'; codeB.setAttribute('aria-label', 'code');
    S.code.split('').forEach(function (L) { codeB.appendChild(h('span', 'cb-l', L)); });
    codeB.addEventListener('click', function () {
      var ls = S.code.split(''), i = 0;
      (function next() { if (i >= ls.length) return; Array.prototype.forEach.call(codeB.children, function (c, k) { c.classList.toggle('on', k === i); }); say(ls[i]); i++; setTimeout(next, 750); if (i >= ls.length) setTimeout(function () { Array.prototype.forEach.call(codeB.children, function (c) { c.classList.remove('on'); }); }, 900); })();
    });
    bar.appendChild(codeB);
    bar.appendChild(formatArt(S.mode));
    s.appendChild(bar);
    var body = h('div', 'lobby-body');
    var seats = h('div', 'seat-row');
    body.appendChild(seats);
    var settings = h('div', 'lobby-settings');
    body.appendChild(settings);
    s.appendChild(body);
    var foot = h('div', 'lobby-foot');
    var armyB = btn({ icon: 'person', word: 'army', cls: 'yellow lobby-army', onClick: function () { go('oarmy'); } });
    var readyB = btn({ icon: 'check', word: 'ready', cls: 'lobby-ready', onClick: function () { var me = S.mine(); if (!me || !me.armyDone) { bump(armyB); return; } S.setReady(!me.ready); if (host) syncLobby(); } });
    var goB = btn({ icon: 'go', word: 'go', cls: 'green lobby-go', onClick: function () { if (!S.allReady()) { bump(goB); return; } hostDeploy(); } });
    var emo = emoteBar(function (k) { S.emote(k, 0); });
    foot.appendChild(armyB); foot.appendChild(readyB);
    if (host) foot.appendChild(goB);
    foot.appendChild(emo);
    s.appendChild(foot);
    APP.appendChild(s);
    function setBtn(id, word, icon, cls, on, onClick) {
      var b = btn({ icon: icon, word: word, cls: 'set-btn small ' + cls + (on ? ' on' : ''), silent: /budget-btn|clock-btn/.test(cls), onClick: onClick });
      b.setAttribute('data-set', id);
      return b;
    }
    function syncLobby() {
      if (!OR || OR.S !== S) return;
      clear(seats);
      var list = S.list(), seatTeams = S.seats();
      seatTeams.forEach(function (team, i) {
        var p = list.filter(function (q) { return q.seat === i; })[0];
        var c = h('div', 'seat-card t-' + team + (p ? '' : ' empty') + (p && p.id === S.me ? ' me' : '') + (p && p.ready ? ' ready' : ''));
        c.setAttribute('data-seat', String(i));
        var col = h('button', 'seat-col'); col.type = 'button'; col.setAttribute('aria-label', team); col.appendChild(iconEl('team'));
        col.addEventListener('click', function () {
          if (!p || p.id !== S.me) { say(team); return; }
          // pick another free colour (seat) the format allows
          var order = TEAMS.filter(function (t) { return seatTeams.indexOf(t) >= 0; }), at = order.indexOf(p.team);
          for (var k = 1; k <= order.length; k++) { var t = order[(at + k) % order.length]; if (t !== p.team && S.freeSeat(t) >= 0) { S.setSeat(t); say(t); if (host) syncLobby(); return; } }
          bump(col);
        });
        c.appendChild(col);
        var nm = h('div', 'seat-name'); nm.textContent = p ? p.name : '';
        if (!p) nm.appendChild(iconEl('hourglass'));
        c.appendChild(nm);
        var army = h('div', 'seat-army');
        if (p && (p.armyDone || p.nf)) {
          var a = armyOf(S, p.id), sp = S.sprites[p.id];
          var nf = a ? a.figs.length : p.nf || 0;
          for (var k = 0; k < Math.min(nf, 6); k++) {
            var cv = sp && sp.f[k];
            if (cv) { var im = h('img', 'sa-fig'); im.alt = ''; try { im.src = cv.toDataURL(); } catch (e) { /* ignore */ } army.appendChild(im); }
            else army.appendChild(iconEl('person', 'sa-ph'));
          }
          if (nf > 6) army.appendChild(h('span', 'sa-more', '+' + (nf - 6)));
          var nv = a ? a.vehs.length : p.nv || 0;
          if (nv) { army.appendChild(iconEl('vehicle', 'sa-veh')); army.appendChild(h('span', 'sa-more', String(nv))); }
        }
        if (p) {   // GM: coins spent / the budget (first in the army row: never hidden by the figures)
          var sa = armyOf(S, p.id), spent = p.armyDone ? (p.c || (sa ? window.BBOnline.armyCost(sa) || 0 : 0)) : 0;
          var cc = h('div', 'seat-coins' + (p.armyDone ? ' done' : ''));
          cc.appendChild(iconEl('coin')); cc.appendChild(h('span', 'sc-n', spent + '/' + S.budget()));
          cc.setAttribute('aria-label', 'coins');
          army.insertBefore(cc, army.firstChild);
        }
        c.appendChild(army);
        var tick = h('div', 'seat-tick'); tick.appendChild(iconEl(p && p.ready ? 'check' : p && !p.conn ? 'x' : 'hourglass'));
        c.appendChild(tick);
        if (p && p.host) c.appendChild(iconEl('crown', 'seat-host'));
        var bub = h('div', 'emote-bub'); c.appendChild(bub);
        seats.appendChild(c);
      });
      // host-only settings, as pictures (everyone sees them)
      clear(settings);
      var st = S.settings, dis = !host;
      var g1 = h('div', 'set-grp');
      ['winter', 'desert', 'forest'].forEach(function (id) { var T = TERRAINS[id]; g1.appendChild(setBtn('terrain-' + id, T.word, T.icon, 'terr terr-' + id, st.terrain === id, function () { if (host) { S.setSettings({ terrain: id }); syncLobby(); } })); });
      var g2 = h('div', 'set-grp');
      g2.appendChild(setBtn('map-small', 'small', 'shrink', '', st.map === 'small', function () { if (host) { S.setSettings({ map: 'small' }); syncLobby(); } }));
      g2.appendChild(setBtn('map-big', 'big', 'grow', '', st.map === 'big', function () { if (host) { S.setSettings({ map: 'big' }); syncLobby(); } }));
      // GM part B: the coin budget every player spends on his army (small 40 / medium 70 / large 110)
      var g3 = h('div', 'set-grp grp-budget'), BU = window.BBOnline.BUDGETS;
      ['small', 'medium', 'large'].forEach(function (k) {
        var b = setBtn('budget-' + k, String(BU[k]), 'coin', 'budget-btn', st.budget === k, function () { if (host) { S.setSettings({ budget: k }); syncLobby(); } });
        b.addEventListener('click', function () { say(BU[k] + ' coins'); });
        g3.appendChild(b);
      });
      var g4 = h('div', 'set-grp');
      g4.appendChild(setBtn('fog-on', 'fog', 'fog', '', st.fog, function () { if (host) { S.setSettings({ fog: !st.fog }); syncLobby(); } }));
      // GM part A: the game mode (battle / flags / middle) and, for the timed ones, the clock length
      var g0 = h('div', 'set-grp grp-mode');
      GAME_MODES.forEach(function (m) {
        g0.appendChild(setBtn('gm-' + m, MODE_ART[m][1], MODE_ART[m][0], 'gm-btn', st.gm === m, function () { if (host) { S.setSettings({ gm: m }); syncLobby(); } }));
      });
      var groups = [g0];
      if (objModeOK(st.gm)) {
        var gc = h('div', 'set-grp grp-clock');
        OBJ.CLOCKS[st.gm].forEach(function (mn) {
          var b = setBtn('clock-' + mn, String(mn), 'clock', 'clock-btn', st.clock === mn, function () { if (host) { S.setSettings({ clock: mn }); syncLobby(); } });
          b.addEventListener('click', function () { say(mn + ' minutes'); });
          gc.appendChild(b);
        });
        groups.push(gc);
      }
      groups.push(g3, g2, g1, g4);
      groups.forEach(function (g) { if (dis) g.classList.add('ro'); settings.appendChild(g); });
      var me = S.mine();
      readyB.classList.toggle('on', !!(me && me.ready)); readyB.classList.toggle('green', !!(me && me.ready));
      readyB.classList.toggle('dim', !(me && me.armyDone));
      armyB.classList.toggle('go-ready', !(me && me.armyDone));
      goB.classList.toggle('go-ready', S.allReady()); goB.disabled = !S.allReady();
    }
    OR.onLobby = syncLobby;
    OR.onEmote = function (id, k) {
      var p = S.player(id); if (!p) return;
      var c = seats.querySelector('.seat-card[data-seat="' + p.seat + '"] .emote-bub');
      if (!c) return;
      clear(c); c.appendChild(iconEl(EMOTES[k][0])); c.classList.remove('show'); void c.offsetWidth; c.classList.add('show');
      if (id !== S.me) say(EMOTES[k][1]);
    };
    syncLobby();
    S.E.hideLeave = true;
    if (host) {
      // back from a battle: players who dropped out leave their seat; nobody is asleep any more
      S.list().forEach(function (p) { if (!p.conn && !p.host) { delete S.players[p.id]; delete S.sprites[p.id]; } p.zzz = false; p.ai = false; p.lostAt = 0; });
      S.E.setLobbyOpen(true); S.E.setState('lobby'); S.broadcastLobby();
    }
    state.cleanup = function () { if (OR) { OR.onLobby = null; OR.onEmote = null; } };
  }
  var netCardCache = {};
  function netCardSrc(ci) {
    if (netCardCache[ci.refId]) return netCardCache[ci.refId];
    var src = '';
    try {
      if (NETFIGS[ci.refId]) src = NETFIGS[ci.refId].sprite.toDataURL();
      else if (NETVEH[ci.refId]) src = NETVEH[ci.refId].sprite.toDataURL();
      else { var p = partsById()[ci.refId]; if (p) src = window.Figure.urlOf(p); }
    } catch (e) { src = ''; }
    netCardCache[ci.refId] = src;
    return src;
  }
  function emoteBar(onPick) {
    var bar = h('div', 'emote-bar');
    EMOTES.forEach(function (e, k) {
      var b = h('button', 'emote-btn'); b.type = 'button'; b.setAttribute('aria-label', e[1]); b.setAttribute('data-emote', String(k));
      b.appendChild(iconEl(e[0]));
      b.addEventListener('click', function (ev) { ev.stopPropagation(); onPick(k); bar.classList.add('cool'); setTimeout(function () { bar.classList.remove('cool'); }, 2000); });
      bar.appendChild(b);
    });
    return bar;
  }

  /* ---------------- army picker (the mission shop's picker; GM part B: bought with the coin budget) ---------------- */
  function renderOArmy() {
    if (!OR || !OR.S) { go('online'); return; }
    var S = OR.S, lim = S.limits(), budget = S.budget();
    var s = h('div', 'screen screen-shop screen-oarmy');
    var bar = topbar({ backIcon: 'back', backWord: 'back', onBack: function () { go('lobby'); } });
    var budgetChip = coinChip(budget, 'budget big');
    budgetChip.addEventListener('click', function () { say(budget + ' coins'); });
    bar.appendChild(budgetChip);
    var pChip = h('div', 'coin-chip slot-chip big'); pChip.appendChild(iconEl('person')); var pN = h('span', 'cn'); pChip.appendChild(pN); bar.appendChild(pChip);
    s.appendChild(bar);
    if (!state.loaded || !MS()) { var l = h('div', 'shop-body'); needData(l, function () {}); s.appendChild(l); APP.appendChild(s); return; }
    var pmap = partsById();
    var figs = state.figures.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    if (!figs.length) { figs = MS().diceSoldiers(); figs.forEach(function (f) { VFIGS[f.id] = f; }); }   // no saved people: ready-made dice soldiers
    // prices exactly as the host will check them (online, a photographed vehicle is a photo vehicle whatever its type)
    var stock = figs.map(function (f) { var w = figWeapons(f, pmap); return { kind: 'figure', refId: f.id, name: f.name || '', fig: f, price: MS().personPrice(w[0] || 'fists', w[1] || null) }; });
    partsForSlot('vehicle').forEach(function (p) { stock.push({ kind: 'vehicle', refId: p.id, name: p.name || 'vehicle', part: p, price: p.builtin ? MS().vehiclePrice(p) : MS().PHOTO_VEHICLE_PRICE }); });
    var priceOf = {}; stock.forEach(function (it) { priceOf[it.refId] = it.price; });
    var pick = OR.army ? OR.army.slice() : [];
    pick = pick.filter(function (ci) { return priceOf[ci.refId] != null; });
    pick.forEach(function (ci) { ci.price = priceOf[ci.refId]; });
    function cost(list) { return list.reduce(function (c, ci) { return c + ci.price; }, 0); }
    function nPeople(list) { return list.filter(function (x) { return x.kind === 'figure'; }).length; }
    // a picked army that no longer fits (the host lowered the budget): start from nothing
    if (cost(pick) > budget || nPeople(pick) > lim.p || pick.length - nPeople(pick) > lim.v) pick = [];
    var body = h('div', 'shop-body'), grid = h('div', 'shop-grid');
    var costBox = h('div', 'cost-box');
    stock.forEach(function (it) {
      var c = h('button', 'shop-card kind-' + it.kind); c.type = 'button'; c.setAttribute('aria-label', it.name); c.setAttribute('data-ref', it.refId);
      var art = h('div', 'shop-art');
      if (it.fig) art.appendChild(window.Figure.render(it.fig, pmap, { height: 84 }));
      else { var im = h('img'); im.alt = ''; im.draggable = false; im.src = window.Figure.urlOf(it.part); art.appendChild(im); }
      c.appendChild(art); c.appendChild(h('span', 'shop-name', it.name));
      var pr = h('span', 'shop-price'); pr.appendChild(h('span', 'pn', String(it.price))); pr.appendChild(iconEl('coin')); c.appendChild(pr);
      c.addEventListener('click', function () {
        var nP = nPeople(pick), nV = pick.length - nP;
        if (it.kind === 'figure' ? nP >= lim.p : nV >= lim.v) { if (it.kind === 'figure') bump(pChip); bump(c); sfx('click'); return; }   // safety caps
        if (cost(pick) + it.price > budget) { bump(costBox); bump(c); sfx('click'); say('too many coins'); return; }   // over budget: the gentle shake
        pick.push({ kind: it.kind, refId: it.refId, name: it.name, price: it.price });
        sfx('coin'); say(it.name ? it.name + ', ' + it.price : String(it.price)); sync(true);
      });
      grid.appendChild(c);
    });
    body.appendChild(grid); s.appendChild(body);
    var cartRow = h('div', 'cart-row'), items = h('div', 'cart-items');
    /** a random legal army within the budget: people first (at least one), then maybe a vehicle or two */
    function diceArmy() {
      var out = [], left = budget, people = stock.filter(function (x) { return x.kind === 'figure'; }), veh = stock.filter(function (x) { return x.kind === 'vehicle'; });
      var cheapest = people.reduce(function (m, x) { return Math.min(m, x.price); }, 1e9);
      if (!people.length || cheapest > left) return out;
      var wantV = Math.min(lim.v, veh.length ? Math.floor(Math.random() * 3) : 0);   // 0-2 vehicles
      for (var k = 0; k < wantV; k++) {
        var vs = veh.filter(function (v) { return v.price <= left - cheapest * 2 && budget - left + v.price <= budget * 0.4; });   // vehicles: at most 40% of the coins
        if (!vs.length) break;
        var v = vs[Math.floor(Math.random() * vs.length)]; out.push({ kind: 'vehicle', refId: v.refId, name: v.name, price: v.price }); left -= v.price;
      }
      for (var guard = 0; guard < 200 && nPeople(out) < lim.p; guard++) {
        var fits = people.filter(function (f) { return f.price <= left; });
        if (!fits.length) break;
        var f = fits[Math.floor(Math.random() * fits.length)]; out.push({ kind: 'figure', refId: f.refId, name: f.name, price: f.price }); left -= f.price;
      }
      return out;
    }
    var diceB = btn({ icon: 'dice', word: 'dice', cls: 'yellow', onClick: function () { pick = diceArmy(); sync(true); } });
    var doneB = btn({ icon: 'check', word: 'done', cls: 'green pay-btn', onClick: function () {
      if (cost(pick) > budget) { bump(costBox); return; }
      if (!nPeople(pick)) {   // a vehicle with nobody to drive it is refused, as in the shop
        Array.prototype.forEach.call(items.querySelectorAll('.cart-item.kind-vehicle'), function (b2) { b2.classList.remove('shake'); void b2.offsetWidth; b2.classList.add('shake'); });
        pChip.classList.add('need-person'); bump(pChip); setTimeout(function () { pChip.classList.remove('need-person'); }, 900);
        sfx('click'); say('driver');
        return;
      }
      lockArmy();
    } });
    cartRow.appendChild(items); cartRow.appendChild(costBox); cartRow.appendChild(diceB); cartRow.appendChild(doneB);
    s.appendChild(cartRow);
    APP.appendChild(s);
    function sync(added) {
      clear(items);
      var nP = nPeople(pick);
      pN.textContent = nP + ' / ' + lim.p;
      pChip.classList.toggle('full', nP >= lim.p);
      if (!pick.length) items.appendChild(iconEl('person', 'cart-empty'));
      pick.forEach(function (ci, k) {
        var b = h('button', 'cart-item kind-' + ci.kind); b.type = 'button'; b.setAttribute('aria-label', ci.name);
        var a = h('div', 'cart-art');
        if (ci.kind === 'figure') { var f = figById(ci.refId); if (f) a.appendChild(window.Figure.render(f, pmap, { height: 46 })); }
        else { var part = pmap[ci.refId]; if (part) { var im = h('img'); im.alt = ''; im.src = window.Figure.urlOf(part); a.appendChild(im); } }
        b.appendChild(a);
        b.appendChild(h('span', 'cart-price', String(ci.price)));
        b.addEventListener('click', function () { pick.splice(k, 1); sfx('click'); sync(false); });
        items.appendChild(b);
      });
      if (added) { var last = items.lastChild; if (last && last.scrollIntoView) try { last.scrollIntoView({ block: 'nearest', inline: 'end' }); } catch (e) { /* ignore */ } }
      clear(costBox);
      var c = cost(pick), over = c > budget;
      costBox.appendChild(coinStacks(c, { over: budget, cls: 'cost-stacks' }));
      var num = h('div', 'cost-num' + (over ? ' over' : ''));
      num.appendChild(h('span', 'cost-n', String(c)));
      num.appendChild(h('span', 'cost-of', '/ ' + budget));
      costBox.appendChild(num);
      costBox.classList.toggle('over', over);
      doneB.disabled = !nP || over; doneB.classList.toggle('go-ready', nP > 0 && !over);
    }
    sync(false);
    function lockArmy() {
      var people = pick.filter(function (x) { return x.kind === 'figure'; }), veh = pick.filter(function (x) { return x.kind === 'vehicle'; });
      if (!people.length) { bump(pChip); return; }
      busy(s, true);
      // each soldier -> a small sprite (Figure.toCanvas, rig 225 px = canvas 255 px tall, no plate: each side adds its own)
      Promise.all(people.map(function (ci) {
        var f = figById(ci.refId);
        return window.Figure.toCanvas(f, pmap, 225, { plate: false }).then(function (c) { return { name: (f.name || '').slice(0, 20), w: figWeapons(f, pmap), canvas: c }; });
      })).then(function (fl) {
        var vl = veh.map(function (ci) {
          var part = pmap[ci.refId];
          if (part && part.builtin) return { b: part.id };
          return { n: (part && part.name) || 'vehicle', part: part };
        });
        return Promise.all(vl.map(function (v) {
          if (v.b) return v;
          return window.Figure.loadImage(window.Figure.urlOf(v.part)).then(function (im) {   // photographed vehicle: <= 400 px wide
            var iw = im ? (im.naturalWidth || im.width) : 0, ih = im ? (im.naturalHeight || im.height) : 0;
            if (!iw) return null;
            var k = Math.min(1, 400 / iw, 300 / ih), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
            c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
            return { n: v.n, canvas: c };
          });
        })).then(function (vs) { return S.lockArmy(fl, vs.filter(Boolean)); });
      }).then(function () {
        OR.army = pick.slice();
        busy(s, false); sfx('coin'); go('lobby');
      }, function () { busy(s, false); pop('x', 'bad'); });
    }
  }

  /* ---------------- deploy (host + guest) ---------------- */
  function hostDeploy() {
    var S = OR.S;
    var seed = (Math.floor(Math.random() * 4294967295) >>> 0) || 1, owners = {};
    S.list().forEach(function (p) { owners[p.id] = { team: p.team, seat: p.seat, zone: window.BBOnline.zoneOf(S.mode, p.seat, S.settings.map), name: p.name }; });
    S.phase = 'deploy';
    var m = { t: 'deploy', seed: seed, settings: JSON.parse(JSON.stringify(S.settings)), owners: owners, mode: S.mode };
    S.E.setLobbyOpen(false); S.E.setState('playing'); S.E.hideLeave = false;
    S.E.broadcast(m);
    OR.deploy = m; OR.placed = {};
    buildNetRegistry(S);
    go('obattle');
  }
  /** GM: online bases = the middle of each team's start zone(s) (2v2: between the two halves), the middle of the map */
  function onlineSpots(D, size) {
    var acc = {}, R = size.w > 3000 ? OBJ.BASE_R_BIG : OBJ.BASE_R, bases = {};
    Object.keys(D.owners).forEach(function (k) { var o = D.owners[k], z = o.zone, a = acc[o.team] || (acc[o.team] = { x: 0, y: 0, n: 0 }); a.x += z.x + z.w / 2; a.y += z.y + z.h / 2; a.n++; });
    Object.keys(acc).forEach(function (t) { var a = acc[t]; bases[t] = { x: Math.round(a.x / a.n), y: Math.round(a.y / a.n), r: R }; });
    return { bases: bases, mid: { x: Math.round(size.w / 2), y: Math.round(size.h / 2), r: OBJ.MID_R } };
  }
  /** the online controller (the mission controller's interface): map, zones, placing, start, countdown */
  function onlineController(G, M, ui) {
    var S = OR.S, D = OR.deploy, me = S.me, my = D.owners[me], OC = {}, destroyed = false;
    var host = S.role === 'host';
    G.online = S; G.myTeam = my.team; G.myOwner = me; G.fogOff = !D.settings.fog;
    G.humanTeams = {}; Object.keys(D.owners).forEach(function (k) { G.humanTeams[D.owners[k].team] = true; });
    G.zone = my.zone; G.zones = {}; G.zones[me] = my.zone; G.noAutoWin = false;
    var size = window.BBOnline.MAPS[D.settings.map];
    var sc = { id: 'online-' + S.code, name: 'online', terrain: D.settings.terrain, seed: D.seed, size: size.w === BIG_MAP.w ? { w: BIG_MAP.w, h: BIG_MAP.h } : undefined, units: [], updatedAt: Date.now() };
    G.load(sc);
    var zonesClear = Object.keys(D.owners).map(function (k) { var z = D.owners[k].zone; return { x: z.x, y: z.y, w: z.w, h: z.h }; });
    // GM: flags / middle - one base per team (the middle of its start zone(s)), the middle circle; same on every client
    var gm = D.settings.gm;
    if (objModeOK(gm)) {
      var oTeams = TEAMS.filter(function (t) { return Object.keys(D.owners).some(function (k) { return D.owners[k].team === t; }); });
      setObjective(G, { mode: gm, clock: (clockOK(gm, D.settings.clock) ? D.settings.clock : OBJ.CLOCK_DEF[gm]) * 60, teams: oTeams, spots: onlineSpots(D, size), hud: ui.stage, online: true }, zonesClear);
    } else G.clearAround(zonesClear);
    G.fogReset();
    M.cart.forEach(function (ci) { ci.placed = null; });
    var Z = my.zone;
    G.select([], true);
    G.centerOn(Z.x + Z.w / 2, Z.y + Z.h / 2);
    var flash = 0, waiting = false, count = -1;
    G.groundFx.push(function (c, G2, t) {
      if (G.mode === 'fight') return;
      Object.keys(D.owners).forEach(function (k) {
        var o = D.owners[k], z = o.zone, mineZ = k === me, ally = !mineZ && G.allied(o.team, G.myTeam);
        if (!mineZ && !ally) return;   // other sides' zones stay under the fog
        c.fillStyle = rgba(TEAM_COLOR[o.team], mineZ ? 0.3 + flash * 0.3 : 0.14); c.fillRect(z.x, z.y, z.w, z.h);
        c.setLineDash([46, 26]); c.lineDashOffset = REDUCED ? 0 : -t * 40;
        c.lineWidth = mineZ ? 30 : 16; c.strokeStyle = 'rgba(255,255,255,0.95)'; c.strokeRect(z.x, z.y, z.w, z.h);
        c.lineWidth = mineZ ? 18 : 8; c.strokeStyle = TEAM_COLOR[o.team]; c.strokeRect(z.x, z.y, z.w, z.h);
        c.setLineDash([]);
      });
      if (flash > 0) flash = Math.max(0, flash - 0.03);
    });
    function cartIdx(u) { return u.data.m && u.data.m.cart != null ? u.data.m.cart : -1; }
    function syncPlaced() { M.cart.forEach(function (ci, k) { ci.placed = G.units.some(function (u) { return cartIdx(u) === k; }) ? 1 : null; }); }
    OC.place = function (ci, x, y, quiet) {
      var k = M.cart.indexOf(ci);
      if (k < 0 || ci.placed || G.mode === 'fight' || waiting) return null;
      var cx = clamp(x, Z.x + 30, Z.x + Z.w - 30), cy = clamp(y, Z.y + 30, Z.y + Z.h - 20);
      if (!quiet && (cx !== x || cy !== y)) { flash = 1; say(G.myTeam); }
      var u = G.add(ci.kind, ci.refId, cx, cy, { team: G.myTeam, owner: me, m: { role: 'cart', cart: k }, quiet: !!quiet });
      ci.placed = 1;
      return u;
    };
    OC.unplace = function (list) {
      if (G.mode === 'fight' || waiting) return;
      var mine = list.filter(function (u) { return cartIdx(u) >= 0; });
      if (!mine.length) return;
      G.remove(mine); syncPlaced();
      if (OC.rebuildTray) OC.rebuildTray();
    };
    /** "ready" in deploy: whatever is still in the list goes into the zone; then the placements go to the host */
    OC.beforeGo = function () {
      if (waiting || G.mode === 'fight') return false;
      var spots = 0;
      M.cart.forEach(function (ci) {
        if (ci.placed) return;
        var col = spots % 3, row = Math.floor(spots / 3);
        OC.place(ci, Z.x + Z.w * (0.25 + col * 0.25), Z.y + 110 + (row * 150) % Math.max(150, Z.h - 200) + (col % 2) * 40, true);
        spots++;
      });
      if (spots && OC.rebuildTray) OC.rebuildTray();
      G.select([], true);
      var list = G.units.filter(function (u) { return cartIdx(u) >= 0; }).map(function (u) { var ci = M.cart[cartIdx(u)]; return [ci.k, ci.i, Math.round(u.data.x), Math.round(u.data.y)]; });
      waiting = true; ui.screen.classList.add('o-waiting');
      if (host) OC.onPlace(S.mine(), { list: list });
      else S.send({ t: 'place', list: list });
      say('ready');
      return false;   // the fight starts when the host says so
    };
    OC.onMode = function () {};
    OC.destroy = function () { destroyed = true; if (OR && OR.oc === OC) OR.oc = null; if (OR && OR.nb) { OR.nb.destroy(); OR.nb = null; } };
    OC.isWaiting = function () { return waiting; };

    /* host: collect everybody's placements (validated: his own army, each item once, inside his zone) */
    if (host) {
      OR.placed = {};
      OC.onPlace = function (p, m) {
        if (!p || !D.owners[p.id] || OR.placed[p.id] || G.mode === 'fight' || OR.nb) return;
        var a = armyOf(S, p.id), z = D.owners[p.id].zone, seen = {}, out = [];
        if (!a || !Array.isArray(m.list) || m.list.length > 24) { S.reject('place'); return; }
        m.list.forEach(function (q) {
          if (!Array.isArray(q) || q.length !== 4 || (q[0] !== 'f' && q[0] !== 'v') || !window.BBOnline.isInt(q[1], 0, 15) || !window.BBOnline.isNum(q[2], -1e4, 1e4) || !window.BBOnline.isNum(q[3], -1e4, 1e4)) return;
          var key = q[0] + q[1];
          if (seen[key] || q[1] >= (q[0] === 'f' ? a.figs.length : a.vehs.length)) return;
          seen[key] = 1;
          out.push([q[0], q[1], clamp(q[2], z.x + 30, z.x + z.w - 30), clamp(q[3], z.y + 30, z.y + z.h - 20)]);
        });
        // anything missing is put in the zone for him
        var n = 0;
        a.figs.forEach(function (f, i) { if (!seen['f' + i]) { out.push(['f', i, z.x + z.w * (0.25 + (n % 3) * 0.25), z.y + 110 + Math.floor(n / 3) * 150 % Math.max(150, z.h - 200)]); n++; } });
        a.vehs.forEach(function (v, i) { if (!seen['v' + i]) { out.push(['v', i, z.x + z.w * 0.5, z.y + z.h - 120 - n * 10]); n++; } });
        OR.placed[p.id] = out;
        if (S.list().every(function (q) { return OR.placed[q.id] || (!q.conn && !q.host); })) hostStartBattle();
      };
      OC.onLost = function (p) { if (D.owners[p.id] && !OR.placed[p.id]) { var a = armyOf(S, p.id); if (a) OC.onPlace(p, { list: [] }); } };
    }
    function hostStartBattle() {
      // every player's units, created fresh by the host from the placements
      G.select([], true);
      G.remove(G.units.slice());
      Object.keys(OR.placed).forEach(function (pid) {
        var o = D.owners[pid], a = armyOf(S, pid);
        if (!o || !a) return;
        OR.placed[pid].forEach(function (q) {
          var refId = q[0] === 'f' ? 'net:' + pid + ':' + q[1] : (a.vehs[q[1]].b || 'netv:' + pid + ':' + q[1]);
          var u = G.add(q[0] === 'f' ? 'figure' : 'vehicle', refId, q[2], q[3], { team: o.team, owner: pid, quiet: true, noDrop: true, facing: q[2] > WORLD.w / 2 ? -1 : 1 });
          if (u.kind === 'vehicle') { u.data.owner = pid; u.owner = pid; }
        });
      });
      S.phase = 'battle';
      var nb = OR.nb = netBattle(G, S, 'host');
      S.E.broadcast(nb.startMsg());
      ui.screen.classList.remove('o-waiting');
      waiting = false;
      startCount();
    }
    function startCount() {
      count = 3;
      var tick = function () {
        if (destroyed) return;
        if (host) S.E.broadcast({ t: 'count', n: count });
        OC.onCount(count);
        if (count <= 0) { if (host) { S.E.broadcast({ t: 'go' }); OC.onGo(); } return; }
        count--;
        setTimeout(tick, 1000);
      };
      tick();
    }
    /* guest: the host's unit table replaces the units placed here */
    OC.onStart = function (m) {
      if (host || destroyed) return;
      G.select([], true);
      G.remove(G.units.slice());
      ui.screen.classList.remove('o-waiting');
      waiting = false;
      if (OR.nb) OR.nb.destroy();
      var nb = OR.nb = netBattle(G, S, 'guest');
      nb.applyStart(m);
      if (m.go) OC.onGo(true);
    };
    var countEl = h('div', 'o-count');
    ui.stage.appendChild(countEl);
    OC.onCount = function (n) {
      if (!window.BBOnline.isInt(n, 0, 5)) return;
      clear(countEl);
      if (n <= 0) { countEl.classList.remove('show'); return; }
      var num = h('div', 'oc-num', String(n)); countEl.appendChild(num);
      var dots = h('div', 'oc-dots'); for (var i = 0; i < n; i++) dots.appendChild(h('span', 'oc-dot')); countEl.appendChild(dots);
      countEl.classList.remove('show'); void countEl.offsetWidth; countEl.classList.add('show');
      sfx('tick');
    };
    OC.onGo = function (quiet) {
      clear(countEl); countEl.classList.remove('show');
      if (host) G.startFight();
      else {
        G.mode = 'fight'; G.winT = -1; G.over = false; G.fogReset();
        if (G.objCfg && !G.obj) {   // GM: a guest only draws the host's objective state
          G.obj = makeObjective(G, G.objCfg, 'guest');
          if (OR && OR.nb && OR.nb.objPending) { G.obj.applyNet(OR.nb.objPending); OR.nb.objPending = null; }
        }
        if (G.onMode) G.onMode();
      }
      G.zones = null; G.zone = null;
      // the camera starts on his own army
      var own = G.units.filter(function (u) { return G.mine(u) && !u.inVeh; });
      if (own.length) { var cx = 0, cy = 0; own.forEach(function (u) { cx += u.data.x; cy += u.data.y; }); G.centerOn(cx / own.length, cy / own.length); }
      if (!quiet) { say('go'); sfx('jingle'); }
      if (ui.onGo) ui.onGo();
    };
    if (OR.pendingStart) { var ps = OR.pendingStart; OR.pendingStart = null; setTimeout(function () { OC.onStart(ps); }, 0); }
    return OC;
  }
  function onlineRejoin(p) {
    if (!OR || !OR.nb || !OR.deploy) return;
    var S = OR.S;
    S.sendTo(p.id, OR.deploy);
    setTimeout(function () { if (OR && OR.nb) { S.sendTo(p.id, OR.nb.startMsg(true)); OR.nb.onRejoin(p); } }, 50);
  }

  /* ---------------- the battle over the network ---------------- */
  function netBattle(G, S, role) {
    var NB = { role: role }, I = G._int, OL = window.BBOnline, F = OL.FLAGS;
    var byNid = {}, nidSeq = 0, evq = [], tickAcc = 0, seq = 0, sentFull = 0, lastSig = {}, recent = {}, destroyed = false;
    G.netRole = role;
    G.byNid = byNid;
    NB.stats = { snaps: 0, snapBytes: 0, evMsgs: 0, evBytes: 0, fulls: 0, applied: 0, late: 0, maxJump: 0, jumps: [], frames: 0, corr: 0, ev: {} };
    function nidOf(u) { return u && u.nid ? u.nid : 0; }
    function register(u, nid) { u.nid = nid; byNid[nid] = u; }
    function unitRec(u) {
      var fl = 0, v = u.inVeh;
      if (u.data.facing === -1) fl |= F.LEFT;
      if (Math.hypot(u.vx, u.vy) > 12) fl |= F.MOVE;
      if (u.hopT >= 0) fl |= F.HOP;
      if (u.chute) fl |= F.CHUTE;
      if (u.dropT >= 0) fl |= F.DROP;
      if (u.zzz) fl |= F.ZZZ;
      if (u.aiOn) fl |= F.AI;
      return { nid: u.nid, x: u.data.x, y: u.data.y, flags: fl, yaw: u.yaw || 0, aim: u.aim || 0, hp: Math.max(0, u.hp), alt: (u.alt || 0) + (u.chute ? I.liftOf(u) : 0), vx: u.vx || 0, vy: u.vy || 0, inV: v && v.nid ? v.nid : 0 };
    }
    /* ===== host ===== */
    if (role === 'host') {
      G.units.forEach(function (u) { register(u, ++nidSeq); });
      var unitStart = function (u) {
        return [u.nid, u.kind, u.data.refId, u.team, u.owner || u.data.owner || '', Math.round(u.data.x), Math.round(u.data.y), u.data.facing === -1 ? -1 : 1, Math.round(u.hp), Math.round(u.maxHp), u.inVeh && u.inVeh.nid ? u.inVeh.nid : 0];
      };
      NB.startMsg = function (go) {
        var m = { t: 'start', go: !!go || G.mode === 'fight', paused: !!G.paused, units: G.units.filter(function (u) { return !u.dead && !u.ghost; }).map(unitStart),
          destroyed: G.destroyed ? Object.keys(G.destroyed).map(Number).slice(0, 2000) : [] };
        if (G.obj) m.obj = G.obj.netState();   // GM: a rejoin gets the scores, flags and clock
        return m;
      };
      G.emit = function (e) {
        var a = null;
        switch (e.k) {
          case 'shot': a = ['s', nidOf(e.u), Math.max(0, KIND_IDX.indexOf(e.kind)), Math.round(e.tx), Math.round(e.ty), nidOf(e.from), e.h2 ? 1 : 0]; break;
          case 'hit': a = ['h', nidOf(e.u), e.ping ? 1 : 0, Math.round(e.x), Math.round(e.y), Math.round(e.z)]; break;
          case 'boom': a = ['b', Math.round(e.x), Math.round(e.y), Math.round(e.sz), e.big ? 1 : 0, Math.round(e.z)]; break;
          case 'kill': a = ['k', nidOf(e.u)]; break;
          case 'prop': a = ['p', e.ids.slice(0, 40), Math.round(e.x), Math.round(e.y), e.fl ? 1 : 0]; break;
          case 'in': a = ['i', nidOf(e.p), nidOf(e.v)]; break;
          case 'out': a = ['o', nidOf(e.v)]; break;
          case 'chute': a = ['c', nidOf(e.v), e.l.map(function (q) { return [nidOf(q[0]), Math.round(q[1]), Math.round(q[2]), +q[3].toFixed(2), Math.round(q[4])]; })]; break;
          case 'obj': a = ['O', Math.max(0, OBJ_CUES.indexOf(e.c)), e.team ? TEAMS.indexOf(e.team) : -1]; break;   // GM: a spoken cue
          case 'resp': if (e.u && e.u.nid) a = ['r'].concat(unitStart(e.u)); break;                                     // GM: back at the base
        }
        if (a && evq.length < 600) evq.push(a);
      };
      var onWin0 = G.onWin;
      G.onWin = function (team) {
        S.phase = 'over';
        var wm = { t: 'win', team: team };
        if (G.obj) wm.obj = G.obj.netState();   // GM: the final score under the banner
        S.E.broadcast(wm);
        flushOut();
        if (onWin0) onWin0(team);
      };
      function flushOut() {
        if (evq.length) {
          var m = JSON.stringify({ t: 'ev', tm: hostNow(), l: evq });
          evq = [];
          NB.stats.evMsgs++; NB.stats.evBytes += m.length;
          Object.keys(S.E.links).forEach(function (k) { var L = S.E.links[k]; if (L.state === 'open') L.send('ctl', m); });
        }
      }
      function sendSnap() {
        seq++;
        var full = NB.forceFull || seq - sentFull >= NET_FULL_EVERY;
        if (full) { sentFull = seq; NB.forceFull = false; NB.stats.fulls++; }
        var recs = [];
        G.units.forEach(function (u) {
          if (u.dead || u.ghost || !u.nid) return;
          var r = unitRec(u);
          // changed since the last snapshot? (the quantised values, compared without building strings)
          var q = lastSig[u.nid] || (lastSig[u.nid] = new Int32Array(10)), ch = false;
          var vals = [Math.round(r.x * 4), Math.round(r.y * 4), r.flags, (r.yaw * 40) | 0, (r.aim * 40) | 0, Math.round(r.hp), Math.round(r.alt / 2), r.inV, Math.round(r.vx / 4), Math.round(r.vy / 4)];
          for (var qi = 0; qi < 10; qi++) if (q[qi] !== vals[qi]) { q[qi] = vals[qi]; ch = true; }
          if (ch || !recent[u.nid]) recent[u.nid] = seq;
          if (full || seq - (recent[u.nid] || 0) < 3) recs.push(r);   // a change is repeated in 3 snapshots (loss)
        });
        var buf = OL.encodeSnap(full ? 2 : 1, seq, hostNow(), recs);
        NB.stats.snaps++; NB.stats.snapBytes += buf.byteLength; NB.stats.lastSnap = buf.byteLength; if (full) NB.stats.lastFull = buf.byteLength;
        Object.keys(S.E.links).forEach(function (k) { var L = S.E.links[k]; if (L.state === 'open') L.send('snap', buf); });
      }
      G.systems.push({ name: 'netOut', always: true, fn: function (G2, dt) {
        if (destroyed) return;
        var tn0 = performance.now();
        try { netOutStep(dt); } finally { NB.stats.netMs = (NB.stats.netMs || 0) + performance.now() - tn0; }
      } });
      var objAcc = 0;
      function netOutStep(dt) {
        tickAcc += G._lastDt || dt;
        if (tickAcc < NET_TICK) return;
        tickAcc = Math.min(tickAcc - NET_TICK, NET_TICK);
        sendSnap(); flushOut();
        // GM: the objective state when it changes, and every 2 s for the clock (guests run the clock in between)
        if (G.obj) {
          objAcc += NET_TICK;
          if (G.obj.dirty || objAcc >= 2) {
            objAcc = 0; G.obj.dirty = false;
            var om = JSON.stringify({ t: 'obj', s: G.obj.netState() });
            NB.stats.objMsgs = (NB.stats.objMsgs || 0) + 1; NB.stats.objBytes = (NB.stats.objBytes || 0) + om.length;
            Object.keys(S.E.links).forEach(function (k) { var L = S.E.links[k]; if (L.state === 'open') L.send('ctl', om); });
          }
        }
        // dropped players: after the grace time the computer runs their units
        S.list().forEach(function (p) {
          if (p.conn || p.host || !p.lostAt || p.ai) return;
          if (hostNow() * 1000 - p.lostAt > OL.GRACE * 1000) {
            p.ai = true; p.zzz = false;
            G.units.forEach(function (u) { if (u.owner === p.id) { u.zzz = false; u.aiOn = true; } });
            S.E.broadcast({ t: 'zzz', id: p.id, on: false, ai: true });
            if (!S.list().some(function (q) { return !q.conn && !q.host && !q.ai; })) S.E.setLobbyOpen(false);
            S.broadcastLobby();
          }
        });
      }
      /** a guest's order: only his own units, only valid targets, applied as local input would be */
      NB.onOrder = function (p, o) {
        if (destroyed || S.phase !== 'battle' || p.zzz) return;
        var list = o.units.map(function (n) { return byNid[n]; }).filter(function (u) { return u && !u.dead && u.owner === p.id; });
        if (list.length < o.units.length) S.stats.forged += o.units.length - list.length;   // someone else's (or gone) units: ignored
        if (!list.length) return;
        G._remote = true;
        try {
          switch (o.type) {
            case 'move': G.order(o.x, o.y, list, !!o.q); break;
            case 'attack': { var t = byNid[o.target]; if (t && !t.dead && G.enemies(list[0], t)) G.attackOrder(list, t); break; }
            case 'enter': { var v = byNid[o.target]; if (v && v.kind === 'vehicle' && !v.dead) G.enter(list.filter(function (u) { return u.kind === 'figure'; }), v, true); break; }
            case 'exit': G.exit(list.filter(function (u) { return u.kind === 'vehicle' && u.riders.length; })); break;
            case 'fire': list.forEach(function (u) { u.netFire = true; }); break;
            case 'stopFire': list.forEach(function (u) { u.netFire = false; }); break;
            case 'hop': G.hop(list); break;
            case 'flip': G.flip(list); break;
            case 'attackProp': { var pr = G.layout.props.filter(function (q) { return q.id === o.prop; })[0]; if (pr) G.fireAtProp(pr, list); break; }
            case 'drive':
              list.forEach(function (u) {
                if (!o.dx && !o.dy) { u.netDrive = null; u.drive = null; return; }
                var l = Math.hypot(o.dx, o.dy) || 1;
                u.netDrive = { x: o.dx / l, y: o.dy / l, until: G.time + 0.35 };
              });
              break;
          }
        } finally { G._remote = false; }
        NB.stats.applied++;
      };
      NB.pauseReq = function (id, on) {
        if (destroyed || S.phase !== 'battle') return;
        if (on && !G.paused) { G.paused = true; NB.pausedBy = id; }
        else if (!on && G.paused && (id === NB.pausedBy || id === S.me)) { G.paused = false; NB.pausedBy = null; }   // the same player or the host resumes
        else return;
        S.E.broadcast({ t: 'pause', on: G.paused, by: id });
        if (NB.onPause) NB.onPause(G.paused, id);
      };
      NB.onLost = function (p) {
        if (S.phase !== 'battle') return;
        p.zzz = true;
        G.units.forEach(function (u) { if (u.owner === p.id) { u.zzz = true; u.target = null; u.attack = null; u.drive = null; u.netDrive = null; u.netFire = false; u.board = null; u.fireAt = null; } });
        S.E.broadcast({ t: 'zzz', id: p.id, on: true });
        if (NB.pausedBy === p.id) NB.pauseReq(S.me, false);
        S.broadcastLobby();
      };
      NB.onRejoin = function (p) {
        p.zzz = false; p.ai = false; p.lostAt = 0;
        G.units.forEach(function (u) { if (u.owner === p.id) { u.zzz = false; u.aiOn = false; } });
        S.E.broadcast({ t: 'zzz', id: p.id, on: false, ai: false });
        NB.forceFull = true;
        if (!S.list().some(function (q) { return !q.conn && !q.host && !q.ai; })) S.E.setLobbyOpen(false);
        S.broadcastLobby();
      };
    }
    /* ===== guest ===== */
    var evIn = [], off = null, offT = 0, lastSeq = -1, gotFull = false, snapNext = true;
    function estNow() { return off == null ? null : hostNow() + off; }
    if (role === 'guest') {
      G.emit = null;
      function mkUnit(r) {
        var nid = r[0], kind = r[1], refId = r[2], team = r[3], owner = r[4];
        if (!OL.isInt(nid, 1, 65535) || (kind !== 'figure' && kind !== 'vehicle') || typeof refId !== 'string' || refId.length > 60 || !isTeam(team) || typeof owner !== 'string' || owner.length > 8) return null;
        if (!OL.isNum(r[5], 0, 6000) || !OL.isNum(r[6], 0, 4000)) return null;
        if (kind === 'figure' && !NETFIGS[refId]) return null;
        if (kind === 'vehicle' && !NETVEH[refId] && !(partsById()[refId] && partsById()[refId].builtin)) return null;
        if (byNid[nid]) return byNid[nid];
        var d = { uid: 'n' + nid, kind: kind, refId: refId, x: r[5], y: r[6], facing: r[7] === -1 ? -1 : 1, team: team, owner: owner || undefined };
        if (!d.owner) delete d.owner;
        G.scene.units.push(d);
        var u = I.makeRuntime(d);
        if (OL.isNum(r[9], 1, 1e6)) { u.maxHp = r[9]; } if (OL.isNum(r[8], 0, 1e6)) u.hp = r[8];
        u.owner = owner || null;
        G.units.push(u);
        register(u, nid);
        u.nb = [];
        return u;
      }
      NB.applyStart = function (m) {
        if (!m || !Array.isArray(m.units) || m.units.length > 400) return;
        // knocked-down props so far (rejoin)
        if (Array.isArray(m.destroyed) && m.destroyed.length) {
          var ids = m.destroyed.filter(function (i) { return OL.isInt(i, 0, 1e6); });
          var have = G.layout.props.filter(function (p) { return ids.indexOf(p.id) >= 0; });
          if (have.length) { var em = G.emit; G.emit = null; I.destroyProps(have, 0, 0, true); G.emit = em; }
        }
        var made = [];
        m.units.forEach(function (r) { if (Array.isArray(r) && r.length === 11) { var u = mkUnit(r); if (u) made.push([u, r[10]]); } });
        made.forEach(function (q) { var v = q[1] && byNid[q[1]]; if (v && v.kind === 'vehicle' && v.riders.length < v.seats) linkRider(q[0], v); });
        G.units.forEach(function (u) { if (u.kind === 'vehicle') I.vehTeam(u); });
        if (m.paused) { G.paused = true; if (NB.onPause) NB.onPause(true, ''); }
        if (m.obj) { if (G.obj) G.obj.applyNet(m.obj); else NB.objPending = m.obj; }   // GM: rejoin / resync
        snapNext = true;
      };
      function linkRider(p, v) {
        if (p.inVeh === v) return;
        unlinkRider(p);
        p.inVeh = v; v.riders.push(p); I.vehTeam(v);
        p.data.x = v.data.x; p.data.y = v.data.y;
      }
      function unlinkRider(p) {
        var v = p.inVeh;
        if (!v) return;
        var i = v.riders.indexOf(p); if (i >= 0) v.riders.splice(i, 1);
        p.inVeh = null; I.vehTeam(v);
        p._dispX = null;
      }
      function removeUnit(u, fx) {
        if (!u || u.dead) return;
        if (fx) I.killFx(u);
        if (u.riders) u.riders.slice().forEach(unlinkRider);
        unlinkRider(u);
        u.dead = true; u.hp = 0;
        if (G.selected.indexOf(u) >= 0) G.select(G.selected.filter(function (x) { return x !== u; }), true);
        I.dropUnit(u);
        delete byNid[u.nid];
      }
      NB.onSnap = function (buf) {
        var sn = OL.decodeSnap(buf);
        if (!sn) { NB.stats.bad = (NB.stats.bad || 0) + 1; return; }
        NB.stats.snaps++; NB.stats.snapBytes += buf.byteLength;
        var t = hostNow(), o = sn.time - t;
        // clock: the least-delayed snapshot of the last few seconds sets the offset (slowly forgets old ones)
        if (off == null || o > off || t - offT > 3) { off = o; offT = t; }
        else off -= 0.002;   // drift allowance
        if (sn.kind === 2) {
          // a full snapshot: anything it does not list has gone
          var listed = {};
          sn.units.forEach(function (r) { listed[r.nid] = 1; });
          if (sn.seq > lastSeq) G.units.slice().forEach(function (u) { if (u.nid && !listed[u.nid]) { u._miss = (u._miss || 0) + 1; if (u._miss >= 2) removeUnit(u, false); } else u._miss = 0; });
          gotFull = true;
        }
        if (sn.seq > lastSeq) lastSeq = sn.seq;
        sn.units.forEach(function (r) {
          var u = byNid[r.nid];
          if (!u) return;
          r.t = sn.time;
          var b = u.nb || (u.nb = []);
          if (b.length && b[b.length - 1].t >= r.t) {   // late / reordered: slot it in (or drop a duplicate)
            NB.stats.late++;
            for (var i = b.length - 1; i >= 0; i--) { if (b[i].t === r.t) return; if (b[i].t < r.t) { b.splice(i + 1, 0, r); return; } }
            b.unshift(r);
          } else b.push(r);
          if (b.length > 24) b.splice(0, b.length - 24);
        });
        if (snapNext && sn.kind === 2) { snapNext = false; G.units.forEach(function (u) { u._snapTo = true; }); }
      };
      function sample(u, rt) {
        var b = u.nb;
        if (!b || !b.length) return null;
        var i = b.length - 1;
        while (i > 0 && b[i].t > rt) i--;
        var a = b[i], c = b[i + 1];
        if (a.t > rt) return { x: a.x, y: a.y, vx: 0, vy: 0, r: a };   // before the first sample
        if (c) {
          var f = (rt - a.t) / ((c.t - a.t) || 1);
          var dx = c.x - a.x, dy = c.y - a.y, dtt = c.t - a.t || 0.1;
          var yaw = a.yaw + Math.atan2(Math.sin(c.yaw - a.yaw), Math.cos(c.yaw - a.yaw)) * f, aim = a.aim + Math.atan2(Math.sin(c.aim - a.aim), Math.cos(c.aim - a.aim)) * f;
          if (Math.hypot(dx, dy) > 400) f = f < 0.5 ? 0 : 1;   // a real jump (boarding / getting out): no slide
          return { x: a.x + dx * f, y: a.y + dy * f, vx: dx / dtt, vy: dy / dtt, yaw: yaw, aim: aim, alt: a.alt + (c.alt - a.alt) * f, r: f < 0.5 ? a : c, a: a };
        }
        var ex = Math.min(rt - a.t, NET_EXTRA);   // late: carry on briefly, then wait
        var still = rt - a.t > NET_EXTRA;
        return { x: a.x + a.vx * ex, y: a.y + a.vy * ex, vx: still ? 0 : a.vx, vy: still ? 0 : a.vy, yaw: a.yaw, aim: a.aim, alt: a.alt, r: a, a: a, ext: true };
      }
      function applyEvents(rt) {
        while (evIn.length && evIn[0].tm <= rt + 0.02) {
          var m = evIn.shift();
          for (var i = 0; i < m.l.length; i++) { try { applyEv(m.l[i]); } catch (e) { /* a bad event is skipped */ } }
        }
      }
      function applyEv(a) {
        if (!Array.isArray(a)) return;
        var u, v;
        NB.stats.ev[a[0]] = (NB.stats.ev[a[0]] || 0) + 1;
        switch (a[0]) {
          case 's': {
            u = byNid[a[1]]; var kind = KIND_IDX[a[2]], w = WEAPONS[kind];
            if (!u || !w || !OL.isNum(a[3], -500, 7000) || !OL.isNum(a[4], -500, 5000)) return;
            var from = a[5] ? byNid[a[5]] : null;
            var tgt = { data: { x: a[3], y: a[4] }, kind: 'prop', alt: 0 };
            var near = null, bd = 40;
            G.units.forEach(function (o) { if (!I.gone(o) && o !== u) { var d = Math.hypot(o.data.x - a[3], o.data.y - a[4]); if (d < bd) { bd = d; near = o; } } });
            if (near) tgt = near;
            u.secondHandShot = !!a[6];
            I.fire(u, w, tgt, kind, from && from.kind === 'vehicle' ? from : null);
            u.secondHandShot = false;
            return;
          }
          case 'h':
            u = byNid[a[1]];
            if (!OL.isNum(a[3], -500, 7000) || !OL.isNum(a[4], -500, 5000)) return;
            for (var j = 0; j < 4; j++) I.spawn('spark', a[3], a[4], a[5] || 40, (Math.random() - 0.5) * 220, (Math.random() - 0.5) * 160, 60 + Math.random() * 120, 0.25, 2.5, a[2] ? '#ffffff' : '#fff3a0', { g: 500 });
            I.sfx(a[2] ? 'ping' : 'hit');
            if (u) { u.hitT = 0.2; u.wob = 1; }
            return;
          case 'b':
            if (!OL.isNum(a[1], -500, 7000) || !OL.isNum(a[2], -500, 5000) || !OL.isNum(a[3], 0, 400)) return;
            I.explode(a[1], a[2], 0, 0, a[3], 'none', !!a[4], OL.isNum(a[5], 0, 400) ? a[5] : 0);
            return;
          case 'k': u = byNid[a[1]]; if (u) removeUnit(u, true); return;
          case 'p': {
            if (!Array.isArray(a[1])) return;
            var ids = a[1].filter(function (i2) { return OL.isInt(i2, 0, 1e6); });
            var list = G.layout.props.filter(function (p) { return ids.indexOf(p.id) >= 0; });
            if (list.length) I.destroyProps(list, a[2], a[3], !!a[4]);
            if (a[4]) I.sfx('crate');
            return;
          }
          case 'i': u = byNid[a[1]]; v = byNid[a[2]]; if (u && v && v.kind === 'vehicle') { linkRider(u, v); I.puff(v.data.x, v.data.y, 50, '#ffffff', 5); I.sfx('clunk'); if (G.mine(u)) { say('in'); var si = G.selected.indexOf(u); if (si >= 0) { var l2 = G.selected.slice(); l2.splice(si, 1); if (l2.indexOf(v) < 0) l2.push(v); G.select(l2, true); } } } return;
          case 'o': v = byNid[a[1]]; if (v) { I.puff(v.data.x, v.data.y, 40, '#ffffff', 4); I.sfx('clunk'); if (G.mine(v) && G.selected.indexOf(v) >= 0) { var outs = v.riders.slice(); v.riders.slice().forEach(unlinkRider); G.select(outs, true); say('out'); } } return;
          case 'O':   // GM: an objective cue (flag taken / back / point / holds / one minute / next point wins)
            if (G.obj && OL.isInt(a[1], 0, OBJ_CUES.length - 1) && OL.isInt(a[2], -1, TEAMS.length - 1)) G.obj.cue(OBJ_CUES[a[1]], a[2] >= 0 ? TEAMS[a[2]] : null);
            return;
          case 'r': {   // GM: a unit back at its base (respawn): made again from its start record
            var rec = a.slice(1);
            if (rec.length !== 11) return;
            var old = byNid[rec[0]];
            if (old) removeUnit(old, false);
            u = mkUnit(rec);
            if (!u) return;
            u.spawnT = G.time; u._snapTo = true;
            if (!REDUCED) u.dropT = 0;
            I.brickBurst(u, 8, u.kind === 'vehicle');
            I.spawn('ring', u.data.x, u.data.y, 40, 0, 0, 0, 0.45, 60, TEAM_COLOR[u.team] || '#fff');
            I.sfx('clunk');
            if (u.kind === 'vehicle') I.vehTeam(u);
            return;
          }
          case 'c':
            v = byNid[a[1]];
            if (!Array.isArray(a[2])) return;
            a[2].forEach(function (q) {
              var p = Array.isArray(q) && byNid[q[0]];
              if (!p || !OL.isNum(q[3], 0.1, 10)) return;
              unlinkRider(p);
              p.chute = { t: 0, dur: q[3], h0: OL.isNum(q[4], 0, 500) ? q[4] : 150, x0: p.data.x, y0: p.data.y, x1: q[1], y1: q[2], ph: Math.random() * 6.28, sel: false };
              p.chuteFade = 0;
            });
            I.sfx('fwump');
            return;
        }
      }
      NB.onHost = function (m) {
        if (destroyed) return;
        if (m.t === 'ev') {
          if (!OL.isNum(m.tm, 0, 1e9) || !Array.isArray(m.l) || m.l.length > 800) return;
          evIn.push(m);
          if (evIn.length > 400) evIn.splice(0, evIn.length - 400);
          return;
        }
        if (m.t === 'pause') { G.paused = !!m.on; if (NB.onPause) NB.onPause(G.paused, typeof m.by === 'string' ? m.by : ''); return; }
        if (m.t === 'zzz') { var p = S.player(m.id); if (p) { p.zzz = !!m.on; p.ai = !!m.ai; } if (NB.onZzz) NB.onZzz(); return; }
        if (m.t === 'obj') { if (G.obj) G.obj.applyNet(m.s); else NB.objPending = m.s; return; }   // GM
        if (m.t === 'win') {
          if (isTeam(m.team) && G.onWin) {
            G.over = true; G.firing = false; applyEvents(1e12);
            if (m.obj && G.obj) G.obj.applyNet(m.obj);
            if (G.obj) { G.obj.over = true; G.obj.winner = m.team; }
            G.onWin(m.team);
          }
          return;
        }
      };
      /* per frame: events that are due, then positions (interpolated ~120 ms back, eased after a stall) */
      G.systems.unshift({ name: 'netIn', always: true, fn: function (G2, dt) {
        if (destroyed) return;
        var now = estNow();
        if (now == null) return;
        var rt = now - NET_INTERP;
        NB.rt = rt;
        applyEvents(rt);
        var fdt = G._lastDt || dt || 0.016;
        NB.stats.frames++;
        G.units.forEach(function (u) {
          if (u.dead || !u.nid) return;
          var s = sample(u, rt);
          if (!s) return;
          var r = s.r;
          // riding / getting out
          var vv = r.inV ? byNid[r.inV] : null;
          if (vv && vv.kind === 'vehicle') { if (u.inVeh !== vv) linkRider(u, vv); }
          else if (u.inVeh) unlinkRider(u);
          if (u.inVeh) { u.data.x = u.inVeh.data.x; u.data.y = u.inVeh.data.y; u.vx = u.vy = 0; return; }
          var px = u.data.x, py = u.data.y, snapped = false;
          if (u._snapTo || u._dispX == null) { u.data.x = s.x; u.data.y = s.y; u._snapTo = false; snapped = true; }
          else {
            var ex = s.x - u.data.x, ey = s.y - u.data.y, el = Math.hypot(ex, ey);
            if (el > 24) {   // a big error (stall, lost snapshots): ease to it over ~0.3 s, never a jump
              var k = 1 - Math.exp(-fdt / 0.1), stp = Math.min(el * k, 120);
              u.data.x += ex / el * stp; u.data.y += ey / el * stp; NB.stats.corr++;
            } else { u.data.x = s.x; u.data.y = s.y; }
          }
          u._dispX = u.data.x;
          var jd = snapped ? 0 : Math.hypot(u.data.x - px, u.data.y - py);   // (a resync / getting out of a vehicle places it directly)
          if (jd > NB.stats.maxJump) NB.stats.maxJump = jd;
          if (jd > 150 && NB.stats.jumps.length < 20) NB.stats.jumps.push([u.nid, Math.round(jd)]);
          u.vx = s.vx; u.vy = s.vy;
          u._s = s;
        });
      } });
      // after anim: the host's facing, turret, height, health, hop / drop / parachute / zzz
      var animAt = -1;
      G.systems.forEach(function (sy, i) { if (sy.name === 'anim') animAt = i; });
      G.systems.splice(animAt + 1, 0, { name: 'netPost', always: true, fn: function (G2, dt) {
        if (destroyed) return;
        var fdt = G._lastDt || dt || 0.016;
        G.units.forEach(function (u) {
          var s = u._s;
          if (!s || u.dead) return;
          var r = s.r, fl = r.flags;
          if (!u.inVeh) u.data.facing = (fl & F.LEFT) ? -1 : 1;
          if (u.kind === 'vehicle') { if (s.yaw != null) u.yaw = s.yaw; if (s.aim != null) u.aim = s.aim; u.alt = s.alt || 0; }
          if (r.hp < u.hp - 0.5) { u.hitT = 0.2; u.wob = 1; }
          u.hp = r.hp; if (u.hp > u.maxHp) u.maxHp = u.hp;
          var hop = !!(fl & F.HOP); if (hop && !u._hop && u.hopT < 0) u.hopT = 0; u._hop = hop;
          var drp = !!(fl & F.DROP); if (drp && !u._drp && u.dropT < 0) u.dropT = 0; u._drp = drp;
          u.zzz = !!(fl & F.ZZZ); u.aiOn = !!(fl & F.AI);
          if (u.chute) { u.chute.t += G.paused ? 0 : fdt; if (!(fl & F.CHUTE) && u.chute.t > 0.3) { u.chute = null; u.chuteFade = 0.6; } }
        });
      } });
      // shots drawn on a guest fly without the combat system
      G.systems.splice(animAt + 2, 0, { name: 'netShots', fn: function (G2, dt) { I.shotsStep(dt); } });
      // his controls: held direction at 10 Hz, fire button
      var driveAcc = 0, driving = null, firing = [];
      G.systems.push({ name: 'netCtl', always: true, fn: function (G2, dt) {
        if (destroyed || G.mode !== 'fight') return;
        var kd = I.keyDir();
        var own = G.selected.filter(function (u) { return u.nid && G.mine(u) && G.alive(u) && !u.inVeh; });
        driveAcc += G._lastDt || dt;
        if (kd && own.length) {
          G.follow = true;
          if (driveAcc >= 0.1 || !driving) { driveAcc = 0; driving = own.map(function (u) { return u.nid; }); sendO('drive', driving, { dx: +kd.x.toFixed(3), dy: +kd.y.toFixed(3) }); }
        } else if (driving) { sendO('drive', driving, { dx: 0, dy: 0 }); driving = null; }
        var want = G.firing ? own.map(function (u) { return u.nid; }) : [];
        var stop = firing.filter(function (n) { return want.indexOf(n) < 0; }), start = want.filter(function (n) { return firing.indexOf(n) < 0; });
        if (stop.length) sendO('stopFire', stop);
        if (start.length) sendO('fire', start);
        firing = want;
      } });
      /* his orders go to the host (local feel: markers, selection, words at once) */
      var oseq = 0;
      function sendO(type, units, extra) {
        var m = { t: 'o', seq: ++oseq, type: type, units: units };
        if (extra) for (var k in extra) m[k] = extra[k];
        S.send(m);
        NB.stats.sent = (NB.stats.sent || 0) + 1;
      }
      NB.sendO = sendO;
      function ownIds(list) { return (list || G.selected).filter(function (u) { return u && u.nid && G.mine(u) && G.alive(u) && !u.inVeh; }).map(function (u) { return u.nid; }); }
      G.order = function (x, y, list, queue) {
        var ids = ownIds(list); if (!ids.length) return;
        var mv = { x: Math.round(clamp(x, 40, WORLD.w - 40)), y: Math.round(clamp(y, 40, WORLD.h - 30)) }; if (queue) mv.q = 1;
        sendO('move', ids, mv);
        G.follow = true; G.markers.push({ x: x, y: y, t: 0 }); if (G.markers.length > 6) G.markers.shift();
      };
      G.attackOrder = function (list, target) {
        var ids = ownIds(list); if (!ids.length || !target || !target.nid) return false;
        sendO('attack', ids, { target: target.nid });
        G.follow = true; G.markers.push({ x: target.data.x, y: target.data.y, t: 0, att: true }); say('attack');
        return true;
      };
      G.enter = function (people, v, noSelect) {
        var ok = (people || G.selected).filter(function (p) { return p.kind === 'figure' && G.canBoard(p, v) && G.mine(p); });
        var ids = ownIds(ok); if (!ids.length || !v.nid) return false;
        sendO('enter', ids, { target: v.nid });
        G.markers.push({ x: v.data.x, y: v.data.y, t: 0, inn: true });
        if (!noSelect) G.select(ok.concat([v]), true);
        return true;
      };
      G.enterNearest = function () {
        var any = false, party = [];
        G.selected.filter(function (p) { return p.kind === 'figure' && G.mine(p) && G.alive(p) && !p.inVeh; }).forEach(function (p) {
          var best = null, bd = 1e9;
          G.units.forEach(function (v) { if (!G.canBoard(p, v)) return; var d = Math.hypot(v.data.x - p.data.x, (v.data.y - p.data.y) * 1.3) - v.rx; if (d < 170 && d < bd) { bd = d; best = v; } });
          if (best && G.enter([p], best, true)) { any = true; party.push(p); if (party.indexOf(best) < 0) party.push(best); }
        });
        if (any) G.select(party, true);
        return any;
      };
      G.exit = function (list) {
        var vs = (list || G.selected).filter(function (v) { return v.kind === 'vehicle' && v.riders && v.riders.length && v.nid && G.mine(v); });
        if (!vs.length) return [];
        sendO('exit', vs.map(function (v) { return v.nid; }));
        return vs;
      };
      G.hop = function (list) { var ids = ownIds((list || G.selected).filter(function (u) { return u.kind === 'figure'; })); if (ids.length) sendO('hop', ids); };
      G.flip = function (list) { var ids = ownIds(list); if (ids.length) sendO('flip', ids); };
      G.fireAtProp = function (p, list) {
        var who = (list || G.selected).filter(function (u) { return G.mine(u) && ((u.kind === 'vehicle' && u.gun === 'cannon' && u.riders.length) || u.weapon === 'bazooka' || u.weapon2 === 'bazooka'); });
        var ids = ownIds(who); if (!ids.length || !p) return false;
        sendO('attackProp', ids, { prop: p.id });
        G.markers.push({ x: p.x, y: p.y, t: 0, att: true }); say('fire');
        return true;
      };
      G.remove = function () {};
      // tab hidden then shown: start again from the next full snapshot
      NB.onVis = function () {
        if (document.hidden) return;
        G.units.forEach(function (u) { u.nb = []; });
        evIn.length = 0; snapNext = true; off = null;
        S.send({ t: 'resync' });
      };
      document.addEventListener('visibilitychange', NB.onVis);
    }
    NB.byNid = byNid;
    NB.onPause = function (on, by) { if (G.onNetPause) G.onNetPause(on, by); };
    NB.destroy = function () {
      destroyed = true;
      if (NB.onVis) document.removeEventListener('visibilitychange', NB.onVis);
      G.emit = null;
    };
    G.netStats = function () { return NB.stats; };
    return NB;
  }

  var SCREENS = {
    // MP: online play
    online: renderOnline, onear: renderONear, ohost: renderOHost, ojoin: renderOJoin, lobby: renderLobby, oarmy: renderOArmy, ofail: function () { renderOFail(''); }, olost: renderOLost,
    obattle: function () {
      if (!OR || !OR.deploy) { go(OR ? 'lobby' : 'online'); return; }
      renderPlay({ online: OR, cart: netCart(OR.S, OR.S.me) });
    },
    home: renderHome, parts: renderParts, people: renderPeople, builder: renderBuilder,
    play: function () { if (state.prevScreen !== 'play' && gateDue()) { go('gate'); return; } renderPlay(null); },
    gate: renderGate,
    // v4 missions
    missions: renderMissions, mcard: renderMissionCard, word: renderWord, shop: renderShop, checkout: renderCheckout,
    battle: function () { if (!state.mrun) { go('missions'); return; } renderPlay(state.mrun); }, mresult: renderResult
  };

  /* ================================================================
   * Boot
   * ================================================================ */
  function boot() {
    applySettings();
    go('home');
    if (!window.Store || !window.Figure) { state.loadFailed = true; return; }
    if (hasStore('onMode')) {
      try {
        window.Store.onMode(function (mode) {
          state.mode = mode;
          window.Figure.clearUrlCache();
          loadAll().then(function () {
            // keep an in-progress builder figure / play scene; just redraw
            if (state.screen !== 'builder') refresh();
            else if (!state.editing || !state.editing.dirty) refresh();
          }, refresh);
        });
      } catch (e) { /* ignore */ }
    }
    call('init').then(function (r) {
      if (r && r.mode) state.mode = r.mode;
      // web: on the game's own server and signed out -> the sign-in screen (guest stays local)
      try {
        var a = hasStore('account') ? window.Store.account() : null;
        if (a && a.mode === 'signin' && window.Account) window.Account.showSignIn();
        if (a && a.mode !== 'cloud' && a.mode !== 'local' && state.screen === 'home') refresh();
      } catch (e) { /* ignore */ }
    }).catch(function () { /* fall through to lists; they report their own errors */ })
      .then(function () { return loadAll(); })
      .then(function () {
        if (state.screen !== 'home' || state.mode === 'cloud' || state.mode === 'server') refresh();
      }, function () { refresh(); });
  }

  // small debug/extension handle (phase 2+ and tests)
  window.BrickBattle = {
    state: state, TERRAINS: TERRAINS, WORLD: WORLD, TILT: TILT,
    netSession: function () { return OR && OR.S; },   // tests: the live online session
    normScene: normScene, makeLayout: makeLayout,
    game: function () { return game; },
    go: go,
    // v4 (tests / debugging)
    progress: function () { return progress(); },
    mission: function () { return state.mrun; },
    startMission: function (id) { var d = MS() && MS().byId(id); if (d) startMission(d); return !!d; },
    mc: function () { return currentMC; },
    mathsQ: function () { return lastMathQ; },
    gateDue: function () { return gateDue(); },
    BIG_MAP: BIG_MAP, SMALL_MAP: SMALL_MAP, WEAPONS: WEAPONS, roadPoints: roadPoints,
    SPEED: { WALK: WALK, SPEED_K: SPEED_K, WEAPON_SPEED_K: WEAPON_SPEED_K }, ARMOUR: ARMOUR, HELI_EVADE: HELI_EVADE,
    VFIGS: VFIGS,
    // MP (tests / debugging): the online run, received soldiers / vehicles
    online: function () { return OR; }, NETFIGS: NETFIGS, NETVEH: NETVEH, TEAMS: TEAMS,
    // web: the toy-box UI kit for js/account.js
    ui: {
      h: h, btn: btn, iconEl: iconEl, modal: modal, sure: sure, pop: pop, bump: bump, say: say, refresh: refresh,
      reloadData: function () { return loadAll().then(refresh, refresh); }
    }
  };

  boot();
})();
