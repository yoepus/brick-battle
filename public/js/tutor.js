/* Brick Battle: the walkthrough for new players ("learn").
 *
 * A coach card (one big icon, ONE spoken word) and a pulsing ring round the thing to press next. No sentences to
 * read. Each step waits until the player has really done it, then says "good" and moves on. A cross closes it at
 * any time. It leads through: make a person (body, head, weapon, save), put him on the field, start a fight,
 * pick him, send him somewhere, attack.
 *
 *   BBTutor.start()   begin at step 1 (the Home screen's "learn" button calls this)
 *   BBTutor.stop()    close it
 *   BBTutor.active()  true while it runs (the free-play gate stands aside meanwhile)
 *   BBTutor.state()   { i, id } for tests
 *
 * It only reads the game through window.BrickBattle (state, game(), go, ui) and the page itself.
 */
(function () {
  'use strict';
  var TOUCH = false;
  try { TOUCH = window.matchMedia && window.matchMedia('(pointer: coarse)').matches; } catch (e) { /* ignore */ }
  var run = null;   // { i, card, ring, timer, enemy, mine, t0 }

  function BB() { return window.BrickBattle; }
  function st() { return BB().state; }
  function G() { try { return BB().game(); } catch (e) { return null; } }
  /** the first element matching sel that can really be pressed now: on screen, and not covered or tucked away */
  function q(sel) {
    try {
      var list = document.querySelectorAll(sel);
      for (var i = 0; i < list.length; i++) {
        var el = list[i], b = el.getBoundingClientRect();
        if (b.width < 4 || b.height < 4) continue;
        var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
        if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) continue;
        var top = document.elementFromPoint(cx, cy);
        if (top && (top === el || el.contains(top) || (run && run.card && run.card.contains(top)))) return el;
      }
    } catch (e) { /* ignore */ }
    return null;
  }
  function fig() { var e = st().editing; return e && e.fig; }
  function myUnit() {
    var g = G(); if (!g) return null;
    var list = g.units.filter(function (u) { return u.kind === 'figure' && u.team === 'blue' && !u.dead && !u.ghost; });
    return list[0] || null;
  }
  function enemyUnit() { var g = G(); return g && run && run.enemy && g.units.indexOf(run.enemy) >= 0 && !run.enemy.dead ? run.enemy : null; }
  /** a spot on the battlefield -> a ring position on the page */
  function fieldPoint(x, y, r) {
    var g = G(); if (!g || !g.canvas) return null;
    var b = g.canvas.getBoundingClientRect(), s = g.worldToScreen(x, y);
    return { x: b.left + s.x, y: b.top + s.y - (r ? 20 : 0), r: r || 46 };
  }
  function unitPoint(u) { return u ? fieldPoint(u.data.x, u.data.y, 58) : null; }

  /* Each step: id, icon + word on the card (the word is spoken), where = the thing to ring (an element, or a point),
   * done = has the player done it. hand = which gesture picture to show beside the icon (click / right-click / tap). */
  var STEPS = [
    { id: 'people', icon: 'person', word: 'people',
      where: function () { return q('.screen-home button[aria-label=people]') || q('.screen-people .add-tile'); },
      done: function () { return st().screen === 'people' || st().screen === 'builder'; } },
    { id: 'new', icon: 'plus', word: 'new',
      where: function () { return q('.screen-people .add-tile') || q('.screen-home button[aria-label=people]'); },
      done: function () { return st().screen === 'builder'; } },
    { id: 'body', icon: 'body', word: 'body', slot: 'body' },
    { id: 'head', icon: 'head', word: 'head', slot: 'head' },
    { id: 'weapon', icon: 'target', word: 'weapon', slot: 'itemR', also: 'itemL' },
    { id: 'save', icon: 'check', word: 'save',
      where: function () { return q('.screen-builder .topbar button[aria-label=save]'); },
      done: function () { return st().screen !== 'builder' && st().figures.length > run.figs0; } },
    { id: 'play', icon: 'flag', word: 'play',
      where: function () { return q('.screen-home button[aria-label=play]') || q('.topbar button[aria-label=home]') || q('.topbar button[aria-label=back]') || q('.topbar button'); },
      done: function () { return st().screen === 'play' && !!G(); } },
    { id: 'place', icon: 'person', word: 'place', hand: 'click',
      where: function () {
        var g = G(); if (!g) return null;
        var armed = q('.tray-card.armed') || q('.tray-card.on');
        if (armed) { var cb = g.canvas.getBoundingClientRect(); return { x: cb.left + cb.width * 0.4, y: cb.top + cb.height * 0.55, r: 46 }; }   // his person is in hand: put him down on the field
        return q('.tray-card.kind-figure') || q('.cp-army');
      },
      done: function () { return !!myUnit(); } },
    { id: 'enemy', icon: 'team', word: 'enemy', auto: 2.6,
      enter: function () {
        var g = G(), me = myUnit(); if (!g || !me) return;
        try { var d = q('.tray-done-btn'); if (d) d.click(); } catch (e) { /* ignore */ }
        // a free place about 560 to one side of him (not inside a tree or rock, not off the map)
        var W = BB().WORLD, x = me.data.x + 560, y = me.data.y, best = 1e9;
        [[560, 0], [-560, 0], [500, 220], [500, -220], [-500, 220], [-500, -220], [0, 480], [0, -480], [400, 0], [-400, 0]].forEach(function (o, k) {
          var cx = me.data.x + o[0], cy = me.data.y + o[1];
          if (cx < 120 || cy < 120 || cx > W.w - 120 || cy > W.h - 120) return;
          var bad = (g.layout.props || []).some(function (p) { return Math.hypot(p.x - cx, p.y - cy) < p.r + 46; });
          if (!bad && k < best) { best = k; x = cx; y = cy; }
        });
        var e2 = g.add('figure', me.data.refId, x, y, { team: 'red' });
        if (e2) { e2.dropT = -1; e2.dmgK = 0.0001; e2.tutor = true; run.enemy = e2; }   // a practice enemy: he cannot hurt anyone
        run.mine = me;
      },
      where: function () { return unitPoint(enemyUnit()); },
      done: function () { return false; } },
    { id: 'fight', icon: 'swords', word: 'fight',
      where: function () { return q('.fight-btn'); },
      enter: function () { var g = G(); if (g) g.noAutoWin = true; },
      done: function () { var g = G(); return !!g && g.mode === 'fight'; } },
    { id: 'pick', icon: 'person', word: 'pick', hand: 'click',
      where: function () { return unitPoint(run.mine && !run.mine.dead ? run.mine : myUnit()); },
      done: function () { var g = G(); return !!g && g.selected.some(function (u) { return u.kind === 'figure' && u.team === 'blue'; }); } },
    { id: 'go', icon: 'route', word: 'go', hand: 'order',
      enter: function () { var m = myUnit(); run.goPt = m ? { x: m.data.x + 230, y: m.data.y + 150 } : null; },
      where: function () { return run.goPt ? fieldPoint(run.goPt.x, run.goPt.y, 0) : null; },
      done: function () { var g = G(); return !!g && g.units.some(function (u) { return u.team === 'blue' && u.target && u.target.wp; }); } },
    { id: 'attack', icon: 'target', word: 'attack', hand: 'order',
      where: function () { return unitPoint(enemyUnit()); },
      done: function () { var g = G(), e = enemyUnit(); return !e || (!!g && g.units.some(function (u) { return u.team === 'blue' && u.attack === e; })); } },
    { id: 'done', icon: 'star', word: 'good', last: true, where: function () { return null; }, done: function () { return false; } }
  ];
  // the three builder steps: ring the slot button, then the first part in the strip
  STEPS.forEach(function (s) {
    if (!s.slot) return;
    s.where = function () {
      var on = q('.slot-btn.on[data-slot=' + s.slot + ']') || (s.also && q('.slot-btn.on[data-slot=' + s.also + ']'));
      if (on) return q('.strip-parts .part-chip') || on;
      return q('.slot-btn[data-slot=' + s.slot + ']');
    };
    s.done = function () { var f = fig(); return !!f && (!!f.slots[s.slot] || !!(s.also && f.slots[s.also])); };
  });

  function say(w) { try { BB().ui.say(w); } catch (e) { /* ignore */ } }
  function build() {
    var ui = BB().ui, card = ui.h('div', 'tut-card'), ring = ui.h('div', 'tut-ring');
    card.setAttribute('role', 'status');
    document.body.appendChild(ring); document.body.appendChild(card);
    run.card = card; run.ring = ring;
  }
  function paint() {
    var ui = BB().ui, s = STEPS[run.i], card = run.card;
    while (card.firstChild) card.removeChild(card.firstChild);
    var dots = ui.h('div', 'tut-dots');
    STEPS.forEach(function (x, k) { if (!x.last) dots.appendChild(ui.h('span', 'tut-dot' + (k < run.i ? ' did' : k === run.i ? ' now' : ''))); });
    var mid = ui.h('div', 'tut-mid');
    mid.appendChild(ui.iconEl(s.icon, 'tut-ic'));
    if (s.hand && !TOUCH) mid.appendChild(ui.iconEl(s.hand === 'order' ? 'mouseR' : 'mouseL', 'tut-hand'));   // which mouse button (a phone just taps)
    mid.appendChild(ui.h('span', 'tut-word', s.word));
    card.appendChild(mid); card.appendChild(dots);
    var hear = ui.btn({ icon: 'speaker', word: 'hear', cls: 'small yellow tut-hear', silent: true, onClick: function () { say(s.word); } });
    card.appendChild(hear);
    if (s.last) {
      card.classList.add('last');
      card.appendChild(ui.btn({ icon: 'check', word: 'ok', cls: 'green tut-ok', onClick: function () { stop(true); } }));
    } else {
      card.classList.remove('last');
      card.appendChild(ui.btn({ icon: 'x', word: 'skip', cls: 'small grey tut-skip', silent: true, onClick: function () { stop(false); } }));
    }
    say(s.word);
  }
  function place() {
    var s = STEPS[run.i], ring = run.ring, w = null;
    try { w = s.where ? s.where() : null; } catch (e) { w = null; }
    if (!w) { ring.style.display = 'none'; return; }
    var x, y, wd, ht;
    if (w.getBoundingClientRect) { var b = w.getBoundingClientRect(); x = b.left - 8; y = b.top - 8; wd = b.width + 16; ht = b.height + 16; ring.classList.remove('round'); }
    else { x = w.x - w.r; y = w.y - w.r; wd = ht = w.r * 2; ring.classList.add('round'); }
    ring.style.display = 'block';
    ring.style.left = Math.round(x) + 'px'; ring.style.top = Math.round(y) + 'px';
    ring.style.width = Math.round(wd) + 'px'; ring.style.height = Math.round(ht) + 'px';
    // the card keeps out of the way: at the top, or at the bottom when the ring is in the top third
    run.card.classList.toggle('low', y < window.innerHeight * 0.3);
  }
  function enter() {
    var s = STEPS[run.i];
    run.t0 = Date.now();
    try { if (s.enter) s.enter(); } catch (e) { /* ignore */ }
    paint(); place();
    if (s.last) { try { localStorage.setItem('bb_tut', 'done'); } catch (e) { /* ignore */ } var g = G(); if (g) g.noAutoWin = false; }
  }
  function tick() {
    if (!run) return;
    var s = STEPS[run.i], ok = false;
    try { ok = s.auto ? (Date.now() - run.t0) / 1000 >= s.auto : s.done(); } catch (e) { ok = false; }
    if (ok && !s.last) {
      // steps already done are passed over without a word (a player who has a person skips straight on)
      run.i++;
      var skipped = 0;
      while (run.i < STEPS.length - 1 && !STEPS[run.i].auto && !STEPS[run.i].enter && safeDone(STEPS[run.i]) && skipped < 4) { run.i++; skipped++; }
      try { var sfx = window.Sfx; if (sfx) sfx.play('coin'); } catch (e) { /* ignore */ }
      enter();
      return;
    }
    place();
  }
  function safeDone(s) { try { return !!s.done(); } catch (e) { return false; } }
  function start() {
    if (run) stop(false);
    if (!BB()) return false;
    run = { i: 0, figs0: st().figures.length, enemy: null, mine: null };
    build();
    if (st().screen !== 'home') { try { BB().go('home'); } catch (e) { /* ignore */ } }
    enter();
    run.timer = setInterval(tick, 200);
    window.addEventListener('resize', place);
    return true;
  }
  function stop(finished) {
    if (!run) return;
    clearInterval(run.timer);
    window.removeEventListener('resize', place);
    try { run.card.remove(); run.ring.remove(); } catch (e) { /* ignore */ }
    var g = G();
    if (g) { g.noAutoWin = false; if (run.enemy && !finished && g.mode !== 'fight') { try { g.remove([run.enemy]); } catch (e) { /* ignore */ } } }
    try { localStorage.setItem('bb_tut', finished ? 'done' : 'seen'); } catch (e) { /* ignore */ }
    run = null;
  }
  /** the very first visit on this device (no people yet, never seen): begin by itself. Never under test automation. */
  function maybeAuto() {
    try {
      if (run || navigator.webdriver || window.BB_TEST_NOGATE) return;
      if (localStorage.getItem('bb_tut')) return;
      if (!BB() || st().screen !== 'home' || st().figures.length) return;
      start();
    } catch (e) { /* ignore */ }
  }
  window.BBTutor = {
    start: start, stop: function () { stop(false); }, active: function () { return !!run; },
    state: function () { return run ? { i: run.i, id: STEPS[run.i].id, n: STEPS.length } : null; },
    maybeAuto: maybeAuto, steps: STEPS.map(function (s) { return s.id; })
  };
  // first visit: wait until the game has loaded its data and shows Home, then offer the walkthrough once
  (function () {
    var n = 0, t = setInterval(function () {
      n++;
      try {
        if (BB() && !st().loading && st().screen === 'home') { clearInterval(t); maybeAuto(); return; }
      } catch (e) { /* ignore */ }
      if (n > 60) clearInterval(t);
    }, 500);
  })();
})();
