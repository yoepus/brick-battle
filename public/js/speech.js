/* Brick Battle - window.Speech (Agent B)
 * Speech.say(text), Speech.setEnabled(bool). Never throws.
 * Prefers claude.use("tts") when it resolves non-null, else speechSynthesis, else silent.
 *
 * Website voice (the Claude voice only exists inside Claude): the browser's speechSynthesis with
 *  - the best English voice picked automatically (names with Natural / Neural / Enhanced / Premium,
 *    then Google US / UK English, then any en-US, en-GB, en-*; joke voices last), re-picked when the
 *    voice list arrives late (`voiceschanged`);
 *  - Chrome / Android quirks handled: cancel before speaking (with a short gap when something was
 *    still talking), resume() if the engine is paused and every few seconds while talking (Chrome
 *    stops long speech after ~15 s), long text spoken in sentence-sized chunks, utterances kept
 *    referenced until they end (lost onend), and a silent "unlock" utterance on the first tap
 *    (mobile browsers only speak after a user gesture);
 *  - a small voice picker in the gear panel (speaker icon "voice"): the device's English voices, each
 *    with a "hear" sample, and slow / normal speed. Saved in Settings (settings.voice) and on the device.
 * The Speech API and the Claude tts path are unchanged.
 */
(function () {
  'use strict';
  var enabled = true;
  var tts = null;          // namespace from claude.use("tts")
  var ttsBlocked = false;  // set when tts says not_granted
  var asked = false;

  function askTts() {
    if (asked) return;
    try {
      var c = window.claude;
      if (!c || typeof c.use !== 'function') return;  // may appear later; we retry on next say()
      asked = true;
      Promise.resolve(c.use('tts')).then(function (t) {
        if (t && typeof t.speak === 'function') tts = t;
      }).catch(function () { /* stay on fallback */ });
    } catch (e) { /* ignore */ }
  }

  function isNotGranted(err) {
    try {
      var s = String((err && (err.code || err.name || err.message)) || err || '');
      return s.indexOf('not_granted') !== -1;
    } catch (e) { return false; }
  }

  /* ------------------------------------------------------------ browser voices */
  var SPEEDS = { slow: 0.8, normal: 1 };
  var PREF_KEY = 'bb-voice';
  var pref = { name: '', speed: 'normal' };   // name '' = automatic
  var chosen = null;                          // SpeechSynthesisVoice in use
  var keep = [];                              // utterances still talking (Chrome loses onend otherwise)
  var keepAlive = null;
  var unlocked = false;

  function synth() {
    try {
      var ss = window.speechSynthesis;
      return ss && typeof window.SpeechSynthesisUtterance === 'function' ? ss : null;
    } catch (e) { return null; }
  }
  function langOf(v) { return String((v && v.lang) || '').replace('_', '-').toLowerCase(); }
  function isEnglish(v) { return /^en(-|$)/.test(langOf(v)); }
  var NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|junior|organ|pipe organ|superstar|trinoids|whisper|wobble|zarvox|grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley)\b/i;
  function score(v) {
    var n = String(v.name || ''), l = langOf(v), s = 0;
    if (/natural|neural|enhanced|premium/i.test(n)) s += 100;
    if (/^google us english/i.test(n)) s += 90;
    else if (/^google uk english/i.test(n)) s += 85;
    if (l === 'en-us') s += 20; else if (l === 'en-gb') s += 15; else s += 5;
    if (v.localService === false) s += 3;     // network voices are usually the better sounding ones
    if (v.default) s += 2;
    if (NOVELTY.test(n)) s -= 80;
    return s;
  }
  /** the device's English voices, best first */
  function englishVoices() {
    var ss = synth();
    if (!ss || typeof ss.getVoices !== 'function') return [];
    var list;
    try { list = ss.getVoices() || []; } catch (e) { list = []; }
    var out = [];
    for (var i = 0; i < list.length; i++) if (list[i] && isEnglish(list[i])) out.push(list[i]);
    out.sort(function (a, b) { return score(b) - score(a) || String(a.name).localeCompare(String(b.name)); });
    return out;
  }
  function pickVoice() {
    var list = englishVoices();
    chosen = null;
    if (pref.name) for (var i = 0; i < list.length; i++) if (list[i].name === pref.name) { chosen = list[i]; break; }
    if (!chosen && list.length) chosen = list[0];
    return chosen;
  }
  function loadPref() {
    try {
      var raw = window.localStorage.getItem(PREF_KEY);
      if (raw) { var p = JSON.parse(raw); applyPref(p); }
    } catch (e) { /* ignore */ }
  }
  function applyPref(p) {
    if (!p || typeof p !== 'object') return;
    pref.name = typeof p.name === 'string' ? p.name.slice(0, 200) : '';
    pref.speed = SPEEDS[p.speed] ? p.speed : 'normal';
    pickVoice();
  }
  // settings.voice from the saved Settings (read when app.js applies settings: it calls setEnabled)
  function syncFromSettings() {
    try {
      var s = window.BrickBattle && window.BrickBattle.state && window.BrickBattle.state.settings;
      if (s && s.voice && typeof s.voice === 'object' && (s.voice.name !== pref.name || s.voice.speed !== pref.speed)) applyPref(s.voice);
    } catch (e) { /* ignore */ }
  }
  function savePref() {
    var v = { name: pref.name, speed: pref.speed };
    try { window.localStorage.setItem(PREF_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ }
    try {
      var BB = window.BrickBattle;
      if (BB && BB.state && BB.state.settings) {
        BB.state.settings.voice = v;      // the app's own settings object, so its next save keeps it
        if (window.Store && window.Store.saveSettings) window.Store.saveSettings(BB.state.settings).catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }

  // Long text: sentence-sized pieces (Chrome / Android cut off or never finish very long utterances).
  function chunks(text) {
    var MAX = 180;
    if (text.length <= MAX) return [text];
    var parts = text.match(/[^.!?;:,]+[.!?;:,]*\s*/g) || [text];
    var out = [], cur = '';
    parts.forEach(function (p) {
      while (p.length > MAX) {
        var cut = p.lastIndexOf(' ', MAX); if (cut < 40) cut = MAX;
        if (cur) { out.push(cur.trim()); cur = ''; }
        out.push(p.slice(0, cut).trim()); p = p.slice(cut);
      }
      if ((cur + p).length > MAX && cur) { out.push(cur.trim()); cur = ''; }
      cur += p;
    });
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }

  function startKeepAlive(ss) {
    if (keepAlive) return;
    keepAlive = setInterval(function () {
      try {
        if (!ss.speaking && !ss.pending) { clearInterval(keepAlive); keepAlive = null; return; }
        if (ss.paused) ss.resume();
        else if (!/android/i.test(navigator.userAgent || '')) { ss.pause(); ss.resume(); }   // Chrome's 15 s cut-off
      } catch (e) { /* ignore */ }
    }, 10000);
  }

  /** speak through speechSynthesis; done(true|false) once: true only when audio really started (onstart) and
   *  ended; false on an error, when nothing started within 3 s, or when there is no engine */
  function synthSpeak(text, rate, done) {
    var ss = synth();
    if (!ss) { if (done) done(false); return; }
    var finished = false, started = false;
    function fin(v) { if (!finished) { finished = true; if (done) done(v && started); } }
    var busy = false;
    try { busy = !!(ss.speaking || ss.pending); ss.cancel(); } catch (e) { /* ignore */ }
    try { if (ss.paused) ss.resume(); } catch (e) { /* ignore */ }
    var v = chosen || pickVoice();
    var r = Math.max(0.5, Math.min(1.5, rate * (SPEEDS[pref.speed] || 1)));
    var list = chunks(text);
    var i = 0;
    function next() {
      if (i >= list.length) { fin(true); return; }
      var u;
      try { u = new window.SpeechSynthesisUtterance(list[i++]); } catch (e) { fin(false); return; }
      if (v) { try { u.voice = v; } catch (e) { /* ignore */ } u.lang = v.lang || 'en-US'; } else u.lang = 'en-US';
      u.rate = r;
      keep.push(u);
      var gone = false;
      function after(ok) {
        if (gone) return; gone = true;
        var k = keep.indexOf(u); if (k >= 0) keep.splice(k, 1);
        if (!ok) { fin(false); return; }
        next();
      }
      var mine = false;
      u.onstart = function () { started = true; mine = true; };
      u.onend = function () { after(true); };
      u.onerror = function () { after(false); };
      try { ss.speak(u); startKeepAlive(ss); } catch (e) { after(false); return; }
      // nothing started within 3 s: this engine is silent here (no voices, blocked before a tap, ...)
      setTimeout(function () { if (!mine && !gone) { try { ss.cancel(); } catch (e) { /* ignore */ } after(false); } }, 3000);
      // some engines never fire onend: move on after a generous estimate (only once it really started)
      setTimeout(function () { if (mine) after(true); }, 3000 + u.text.length * 160 / r);
    }
    if (busy) setTimeout(next, 60); else next();      // Android drops a speak() right after cancel()
  }

  function synthSay(text) {
    try { synthSpeak(text, 0.9, null); } catch (e) { /* ignore */ }
  }

  // Mobile browsers only speak after a user gesture: a silent utterance on the first tap unlocks it.
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    try {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      if (tts || (window.claude && typeof window.claude.use === 'function')) return;
      var ss = synth();
      if (!ss || ss.speaking || ss.pending) return;
      var u = new window.SpeechSynthesisUtterance(' ');
      u.volume = 0; u.rate = 2;
      keep.push(u);
      u.onend = u.onerror = function () { var k = keep.indexOf(u); if (k >= 0) keep.splice(k, 1); };
      ss.speak(u);
    } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------ GM part D: speech that is really heard
   * The Claude voice can fail in two shapes: tts.speak() REJECTS (busy, refused, rate-limited, ...), or it RESOLVES
   * although nothing was heard (a made-up word skipped, the utterance replaced / cancelled by another speak()). So an
   * utterance only counts as spoken when the capability's state events show "speaking" for it and then "idle" with
   * reason "completed" after a plausible time (>= ~150 ms for short text). Without onState (older versions) the
   * promise timing alone decides. Not heard -> the browser voice -> letter by letter -> (app) letters flashed on screen.
   * A "viewer_stopped" idle is respected: the person stopped it, nothing is re-spoken. */
  var gen = 0;              // bumped by cancel(): queued / running read-backs step aside
  var holdUntil = 0;        // while a read-back plays, ordinary button words are dropped (they would replace it)
  var watch = { hooked: false, has: false, cur: null };
  var ttsHung = false;      // the Claude voice once never started within 4 s: skip it for the letters
  var arrOK = null;         // speak([{text}, ...]) accepted? null = not tried yet
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function hookState() {
    if (watch.hooked || !tts) return;
    watch.hooked = true;
    try {
      if (typeof tts.onState !== 'function') return;
      tts.onState(function (ev) {
        try {
          var tr = watch.cur, st = ev && ev.state, why = ev && ev.reason;
          if (!tr || tr.done) return;
          if (st === 'speaking') { if (!tr.saw) { tr.saw = true; tr.startT = nowMs(); } return; }
          if (st === 'idle' || st === 'stopped' || st === 'ended') {
            if (!tr.saw) return;   // the idle of an EARLIER utterance (e.g. it was replaced by ours): not about ours
            tr.reason = String(why || 'completed'); tr.endT = nowMs();
            if (tr.onIdle) tr.onIdle();
          }
        } catch (e) { /* ignore */ }
      });
      watch.has = true;
    } catch (e) { watch.has = false; }
  }
  function minMsFor(text) { return Math.min(600, Math.max(150, String(text).length * 30)); }
  /** one try with the Claude voice -> 'ok' | 'fail' | 'stopped' | 'blocked' | 'reject' */
  function ttsAttempt(payload, rate, minMs) {
    return new Promise(function (res) {
      if (!tts || ttsBlocked) { res('fail'); return; }
      hookState();
      var tr = { saw: false, t0: nowMs(), startT: 0, endT: 0, reason: null, done: false, onIdle: null }, resolved = false, settled = false;
      watch.cur = tr;
      function fin(v) {
        if (settled) return; settled = true; tr.done = true;
        clearTimeout(to1); clearTimeout(to2);
        if (watch.cur === tr) watch.cur = null;
        res(v);
      }
      function decide() {
        if (tr.reason === 'viewer_stopped') { fin('stopped'); return; }
        if (watch.has) {
          if (tr.saw && tr.reason === 'completed' && tr.endT - tr.startT >= minMs) fin('ok'); else fin('fail');
        } else fin(nowMs() - tr.t0 >= minMs ? 'ok' : 'fail');
      }
      tr.onIdle = function () { if (resolved || tr.reason !== 'completed') decide(); };   // completed: wait for the promise
      // nothing started within 4 s (state events) / no answer at all in 4 s + the time the text needs (no events)
      var to1 = setTimeout(function () { if (!settled && watch.has && !tr.saw) { ttsHung = true; fin('fail'); } }, 4000);
      var to2 = setTimeout(function () { if (!settled) { if (!tr.saw) ttsHung = true; if (tr.saw) decide(); else fin('fail'); } }, 4000 + (Array.isArray(payload) ? payload.length : String(payload).length) * 350);
      var p;
      try { p = tts.speak(payload, { rate: Math.max(0.7, rate) }); } catch (e) { p = Promise.reject(e); }
      Promise.resolve(p).then(function () {
        resolved = true;
        if (!watch.has) { decide(); return; }
        if (tr.reason) { decide(); return; }
        // the state events can land just after the promise: give them a moment
        setTimeout(function () { if (!settled) decide(); }, tr.saw ? 400 : 250);
      }, function (err) {
        if (isNotGranted(err)) { ttsBlocked = true; tts = null; fin('blocked'); return; }
        fin('reject');
      });
    });
  }
  /** one try with the browser voice -> 'ok' | 'fail' (needs a voice, a start and an end) */
  function synthAttempt(text, rate) {
    return new Promise(function (res) {
      var ss = synth();
      if (!ss) { res('fail'); return; }
      var n = 0;
      try { n = (ss.getVoices() || []).length; } catch (e) { n = 0; }
      if (!n) { res('fail'); return; }   // no voices at all: nothing can be heard
      synthSpeak(text, rate, function (okv) { res(okv ? 'ok' : 'fail'); });
    });
  }
  /** Claude voice, then the browser voice -> 'ok' | 'stopped' | 'fail' | 'gone' (a newer cancel / read-back) */
  function speakAny(text, rate, my, letters) {
    askTts();
    var minMs = minMsFor(letters ? letters.join('') : text);
    var viaTts = function () {
      if (!tts || ttsBlocked || (letters && ttsHung)) return Promise.resolve('fail');
      if (!letters) return ttsAttempt(text, rate, minMs);
      // letters: one line each where speak([{text}, ...]) is accepted, else one comma-separated string
      var tryArr = arrOK !== false ? ttsAttempt(letters.map(function (l) { return { text: l }; }), rate, minMs) : Promise.resolve('reject');
      return tryArr.then(function (r) {
        if (r === 'ok') arrOK = true;
        if (r === 'ok' || r === 'stopped' || r === 'blocked') return r;
        if (r === 'fail' && arrOK === true) return r;   // lines worked before: this time the voice itself failed
        arrOK = false;                                  // refused, or accepted but nothing heard: one comma-separated string
        if (!tts || ttsBlocked) return 'fail';
        if (my !== gen) return 'gone';
        return ttsAttempt(letters.join(', '), rate, minMs);
      });
    };
    return viaTts().then(function (r) {
      if (r === 'ok' || r === 'stopped' || r === 'gone') return r;
      if (my !== gen) return 'gone';
      return synthAttempt(letters ? letters.join(', ') : text, rate);
    });
  }
  /** stop whatever is speaking or queued (the next read-back starts from silence) */
  function cancel() {
    gen++;
    holdUntil = 0;   // a read-back that is cut short no longer holds the button words back
    try { var ss = synth(); if (ss) ss.cancel(); } catch (e) { /* ignore */ }
    try { if (tts && typeof tts.stop === 'function') { var p = tts.stop(); if (p && p.catch) p.catch(function () {}); } } catch (e) { /* ignore */ }
    return gen;
  }
  /** pronounceable as a word? (1-2 letters, no vowel, or a letter three times in a row: spell it) */
  function spellIt(t) { return t.length <= 2 || !/[aeiouy]/.test(t) || /(.)\1\1/.test(t); }
  /** GM part D: read back exactly what he typed (never anything else). Forced (ear toggle ignored).
   *  -> Promise<{how: 'word' | 'letters' | 'stopped' | 'none' | 'gone'}>; 'none' = nothing could speak: the app flashes
   *  the letters on screen. */
  function readBack(text, o) {
    try { if (window.Sfx && window.Sfx.duck) window.Sfx.duck(900 + 110 * String(text || '').length); } catch (e) { /* ignore */ }
    o = o || {};
    var t = String(text == null ? '' : text).toLowerCase().replace(/[^a-z]/g, '').slice(0, 20);
    var my = cancel();
    if (!t) return Promise.resolve({ how: 'none' });
    holdUntil = Infinity;   // (reset by the next cancel() or when this read-back ends)
    var rate = typeof o.rate === 'number' ? o.rate : 0.9, letters = t.split('');
    var start = (o.delay > 0) ? new Promise(function (r) { setTimeout(r, o.delay); }) : Promise.resolve();
    var p = start.then(function () {
      if (my !== gen) return 'gone';
      return spellIt(t) ? 'fail' : speakAny(t, rate, my, null);
    }).then(function (r) {
      if (r === 'ok') return { how: 'word' };
      if (r === 'stopped' || r === 'gone') return { how: r };
      if (my !== gen) return { how: 'gone' };
      return speakAny(t, rate * 0.9, my, letters).then(function (r2) {
        return { how: r2 === 'ok' ? 'letters' : (r2 === 'stopped' || r2 === 'gone') ? r2 : 'none' };
      });
    }).catch(function () { return { how: 'none' }; });
    p.then(function () { if (my === gen) holdUntil = nowMs() + 250; });
    return p;
  }

  /* v5: Speech.say(text, {rate, force}) -> Promise (never rejects). GM: resolves true only when audio really started
   * and ended (Claude voice: state events / timing; browser voice: onstart + onend); a Claude voice that refuses or
   * stays silent falls back to the browser voice for that utterance.
   * force: speak even when the ear toggle is off (spelling words must be heard). */
  function sayP(text, o) {
    try { if (window.Sfx && window.Sfx.duck) window.Sfx.duck(900 + 110 * String(text || '').length); } catch (e) { /* ignore */ }
    o = o || {};
    return new Promise(function (resolve) {
      try {
        if (text == null || !String(text).trim()) { resolve(false); return; }
        if (!enabled && !o.force) { resolve(false); return; }
        text = String(text).trim();
        var rate = typeof o.rate === 'number' ? o.rate : 0.9, my = gen;
        speakAny(text, rate, my, null).then(function (r) { resolve(r === 'ok'); }, function () { resolve(false); });
      } catch (e) { resolve(false); }
    });
  }
  /** true when some speech engine exists (claude tts resolved, or the browser's speechSynthesis) */
  function available() {
    try {
      if (tts && !ttsBlocked) return true;
      return !!(window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function');
    } catch (e) { return false; }
  }

  function say(text, o) {
    try { if (window.Sfx && window.Sfx.duck) window.Sfx.duck(900 + 110 * String(text || '').length); } catch (e) { /* ignore */ }
    if (o && typeof o === 'object') return sayP(text, o);
    try {
      if (!enabled) return;
      if (nowMs() < holdUntil) return;   // GM: a read-back is playing; a button word would replace it
      if (text == null) return;
      text = String(text).trim();
      if (!text) return;
      askTts();
      if (tts && !ttsBlocked) {
        var p;
        try { p = tts.speak(text, { rate: 0.9 }); } catch (e) { p = Promise.reject(e); }
        if (p && typeof p.then === 'function') {
          p.then(null, function (err) {
            if (isNotGranted(err)) { ttsBlocked = true; tts = null; }
          });
        }
        return;
      }
      synthSay(text);
    } catch (e) { /* never throw */ }
  }

  function setEnabled(on) {
    enabled = !!on;
    syncFromSettings();
    if (!enabled) {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    }
  }

  /* ------------------------------------------------------------ voice picker (gear panel) */
  // Shown only where the browser voice is what the player hears (no Claude voice) and the device
  // has at least one English voice.
  function pickerWanted() {
    try {
      if (tts || (window.claude && typeof window.claude.use === 'function')) return false;
      return !!synth() && englishVoices().length > 0;
    } catch (e) { return false; }
  }

  function openPicker() {
    var ui = window.BrickBattle && window.BrickBattle.ui;
    if (!ui) return;
    ui.modal(function (card, close) {
      card.classList.add('voice-pick');
      var top = ui.h('div', 'row center');
      top.appendChild(ui.iconEl('speaker', 'big'));
      if ((window.innerHeight || 800) >= 420) card.appendChild(top);   // phones in landscape: room for the list
      var listEl = ui.h('div', 'voice-list');
      listEl.style.maxHeight = '46vh'; listEl.style.overflowY = 'auto'; listEl.style.display = 'flex';
      listEl.style.flexDirection = 'column'; listEl.style.gap = '6px'; listEl.style.padding = '4px';
      var rows = [];
      function mark() {
        rows.forEach(function (r) {
          var on = (r.name === '' && !pref.name) || (r.name && r.name === pref.name);
          r.pick.classList.toggle('green', on); r.pick.classList.toggle('white', !on); r.pick.classList.toggle('on', on);
        });
      }
      function row(label, name, voice) {
        var r = ui.h('div', 'voice-row');
        r.style.display = 'flex'; r.style.alignItems = 'center'; r.style.gap = '8px';
        var pick = ui.btn({ icon: name ? 'speaker' : 'check', word: label, cls: 'small white voice-name', silent: true, onClick: function () {
          pref.name = name; pickVoice(); savePref(); mark();
          sample();
        } });
        pick.style.flex = '1'; pick.style.justifyContent = 'flex-start';
        pick.setAttribute('data-voice', name);
        if (voice) pick.setAttribute('title', String(voice.lang || ''));
        var hear = ui.btn({ icon: 'ear', word: 'hear', cls: 'small yellow voice-hear', silent: true, onClick: function () {
          var keepName = pref.name; pref.name = name; pickVoice(); sample(); pref.name = keepName; pickVoice();
        } });
        r.appendChild(pick); r.appendChild(hear);
        rows.push({ name: name, pick: pick });
        listEl.appendChild(r);
      }
      function sample() { synthSpeak('Ready for battle!', 0.9, null); }
      row('auto', '', null);
      englishVoices().forEach(function (v) { row(String(v.name).slice(0, 40), v.name, v); });
      card.appendChild(listEl);
      mark();
      var sp = ui.h('div', 'row center voice-speed');
      var bSlow, bNorm;
      function markSpeed() {
        bSlow.classList.toggle('green', pref.speed === 'slow'); bSlow.classList.toggle('grey', pref.speed !== 'slow');
        bNorm.classList.toggle('green', pref.speed === 'normal'); bNorm.classList.toggle('grey', pref.speed !== 'normal');
      }
      bSlow = ui.btn({ icon: 'speaker', word: 'slow', cls: 'voice-slow', onClick: function () { pref.speed = 'slow'; savePref(); markSpeed(); sample(); } });
      bNorm = ui.btn({ icon: 'speaker', word: 'normal', cls: 'voice-normal', onClick: function () { pref.speed = 'normal'; savePref(); markSpeed(); sample(); } });
      sp.appendChild(bSlow); sp.appendChild(bNorm);
      sp.appendChild(ui.btn({ icon: 'check', word: 'done', cls: 'blue', onClick: function () { close(); } }));
      card.appendChild(sp);
      markSpeed();
    });
  }

  /** a "voice" button for the gear panel (null when there is nothing to choose) */
  function pickerButton(ui) {
    ui = ui || (window.BrickBattle && window.BrickBattle.ui);
    if (!ui || !pickerWanted()) return null;
    var b = ui.btn({ icon: 'speaker', word: 'voice', cls: 'yellow set-voice', onClick: function () { openPicker(); } });
    return b;
  }

  // Until app.js calls Speech.pickerButton() itself, add the button when the gear panel opens.
  function watchSettings() {
    try {
      if (!window.MutationObserver || !document.body) return;
      new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            var n = added[j];
            if (!n || n.nodeType !== 1 || !n.classList || !n.classList.contains('modal')) continue;
            var card = n.querySelector('.modal-card.settings');
            if (!card || card.querySelector('.set-voice')) continue;
            var b = pickerButton();
            if (!b) continue;
            var rowsEl = card.querySelectorAll('.row.center');
            var last = rowsEl[rowsEl.length - 1];
            var done = last && last.querySelector('button[aria-label=done]');
            if (last && done) last.insertBefore(b, done); else if (last) last.appendChild(b); else card.appendChild(b);
          }
        }
      }).observe(document.body, { childList: true });
    } catch (e) { /* ignore */ }
  }

  askTts();
  loadPref();
  try {
    var ss0 = synth();
    if (ss0) {
      pickVoice();
      if (ss0.addEventListener) ss0.addEventListener('voiceschanged', function () { pickVoice(); });
      document.addEventListener('pointerdown', unlock, true);
      document.addEventListener('keydown', unlock, true);
      document.addEventListener('visibilitychange', function () {
        try { if (!document.hidden && ss0.paused) ss0.resume(); } catch (e) { /* ignore */ }
      });
    }
  } catch (e) { /* ignore */ }
  if (document.body) watchSettings(); else document.addEventListener('DOMContentLoaded', watchSettings);

  window.Speech = {
    say: say, setEnabled: setEnabled, isEnabled: function () { return enabled; }, available: available, sayP: sayP,
    // GM part D: the wrong-spelling read-back (never silent) + stopping speech that is queued or playing
    readBack: readBack, cancel: cancel, busy: function () { return nowMs() < holdUntil; },
    // website voice choice
    voices: function () { return englishVoices().map(function (v) { return { name: v.name, lang: v.lang }; }); },
    voice: function () { var v = chosen || pickVoice(); return v ? { name: v.name, lang: v.lang, auto: !pref.name, speed: pref.speed } : null; },
    setVoice: function (name, speed) { if (typeof name === 'string') pref.name = name; if (SPEEDS[speed]) pref.speed = speed; pickVoice(); savePref(); },
    pickerButton: pickerButton,
    openPicker: openPicker
  };
})();
