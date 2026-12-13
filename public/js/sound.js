/* Brick Battle - window.Sfx (v3): tiny synthesised WebAudio effects, no files.
 * Sfx.play(name, opts)  names: pew (opts.kind = weapon), boom, bigboom, pop, clunk, jingle, again, click, coin, yes, tick, crate, fwump, ping  (pew knife = a sharp 'shing')
 * Sfx.engine(level 0..1) continuous rumble; Sfx.setEnabled(bool); Sfx.unlock() after a user gesture.
 * Music (v10): two short original loops played by the same synth, no files.
 *   Sfx.setMusic(bool)   the music switch (separate from the effects switch)
 *   Sfx.musicWant = fn   the game sets this; it returns 'menu', 'battle' or null (silence) and is asked ~8x a second
 *   Sfx.duck(ms)         turn the music down for ms (the voice calls this so words are always clear)
 * Everything is wrapped in try/catch: sound can never break the game.
 */
(function () {
  'use strict';
  var ctx = null, master = null, enabled = true, noiseBuf = null;
  var eng = null, last = {};
  var musicOn = false, mus = null;   // mus = { bus, track, step, nextT, timer, duckUntil, fadeTo }

  function unlock() {
    if (!enabled && !musicOn) return;
    try {
      if (!ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
        var n = ctx.sampleRate * 1.2;
        noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
        var d = noiseBuf.getChannelData(0);
        for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(function () { /* ignore */ });
    } catch (e) { ctx = null; }
  }
  function ready() { return enabled && ctx && ctx.state === 'running'; }
  function env(g, t, a, peak, dec) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
  }
  function tone(type, f0, f1, dur, vol, at) {
    var t = ctx.currentTime + (at || 0), o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    env(g, t, 0.005, vol, dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function noise(dur, vol, fType, f0, f1, at) {
    var t = ctx.currentTime + (at || 0), s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = fType || 'lowpass'; f.frequency.setValueAtTime(f0 || 1200, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    env(g, t, 0.004, vol, dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.05);
  }
  var PEW = {
    fists: function () { noise(0.08, 0.25, 'lowpass', 500, 200); },
    knife: function () { noise(0.16, 0.22, 'highpass', 4000, 9000); tone('sine', 2600, 5200, 0.14, 0.06); tone('triangle', 3900, 0, 0.1, 0.04, 0.03); },   // v6: sharper 'shing'
    pistol: function () { tone('square', 900, 250, 0.09, 0.12); noise(0.06, 0.15, 'bandpass', 2000); },
    smg: function () { tone('square', 1100, 400, 0.05, 0.08); noise(0.04, 0.1, 'bandpass', 2500); },
    rifle: function () { tone('sawtooth', 700, 160, 0.13, 0.12); noise(0.09, 0.2, 'bandpass', 1500); },
    mg: function () { tone('square', 600, 200, 0.05, 0.09); noise(0.05, 0.14, 'bandpass', 1200); },
    sniper: function () { tone('sawtooth', 1600, 120, 0.3, 0.13); noise(0.18, 0.22, 'highpass', 1800, 600); },
    bazooka: function () { noise(0.45, 0.25, 'lowpass', 900, 200); tone('triangle', 220, 90, 0.35, 0.15); },
    cannon: function () { noise(0.5, 0.45, 'lowpass', 700, 80); tone('sine', 120, 40, 0.45, 0.35); }
  };
  function play(name, o) {
    if (!ready()) return;
    try {
      var now = ctx.currentTime, key = name + (o && o.kind || '');
      var gap = name === 'pew' ? 0.045 : 0.03;
      if (last[key] && now - last[key] < gap) return;   // no machine-gun cacophony
      last[key] = now;
      if (name === 'pew') (PEW[(o && o.kind) || 'rifle'] || PEW.rifle)();
      else if (name === 'boom') { noise(0.7, 0.5, 'lowpass', 900, 60); tone('sine', 90, 30, 0.6, 0.4); }
      else if (name === 'bigboom') { noise(1.1, 0.6, 'lowpass', 1200, 40); tone('sine', 70, 25, 1, 0.5); tone('triangle', 160, 40, 0.5, 0.2, 0.05); }
      else if (name === 'pop') { tone('sine', 520, 1300, 0.09, 0.22); tone('triangle', 900, 300, 0.12, 0.1, 0.05); }
      else if (name === 'clunk') { tone('square', 140, 70, 0.12, 0.18); noise(0.08, 0.2, 'lowpass', 600, 200, 0.02); }
      else if (name === 'hit') { noise(0.05, 0.12, 'bandpass', 2600); }
      else if (name === 'click') { tone('sine', 700, 0, 0.05, 0.1); }
      else if (name === 'jingle') { [523, 659, 784, 1047].forEach(function (f, i) { tone('triangle', f, 0, 0.22, 0.2, i * 0.13); tone('sine', f * 2, 0, 0.18, 0.05, i * 0.13); }); }
      else if (name === 'ping') { tone('triangle', 1800, 900, 0.05, 0.05); noise(0.03, 0.06, 'highpass', 3000); }
      else if (name === 'fwump') { noise(0.35, 0.3, 'lowpass', 500, 120); tone('sine', 180, 90, 0.3, 0.15); }
      else if (name === 'coin') { tone('square', 988, 0, 0.07, 0.08); tone('square', 1319, 0, 0.22, 0.08, 0.07); }
      else if (name === 'yes') { [659, 880, 1175].forEach(function (f, i) { tone('triangle', f, 0, 0.16, 0.18, i * 0.09); }); }
      else if (name === 'tick') { tone('sine', 1200, 0, 0.04, 0.07); }
      else if (name === 'crate') { noise(0.12, 0.2, 'lowpass', 900, 300); tone('triangle', 330, 660, 0.18, 0.12, 0.05); }
      else if (name === 'again') { [440, 392, 330].forEach(function (f, i) { tone('triangle', f, 0, 0.25, 0.16, i * 0.16); }); }
    } catch (e) { /* ignore */ }
  }
  function engine(level) {
    if (!ready()) { if (eng && !enabled) stopEngine(); return; }
    try {
      if (!eng) {
        var o = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.value = 42; o2.type = 'square'; o2.frequency.value = 21;
        f.type = 'lowpass'; f.frequency.value = 220; g.gain.value = 0;
        o.connect(f); o2.connect(f); f.connect(g); g.connect(master); o.start(); o2.start();
        eng = { o: o, o2: o2, g: g };
      }
      var t = ctx.currentTime, l = Math.max(0, Math.min(1, level));
      eng.g.gain.setTargetAtTime(l * 0.16, t, 0.15);
      eng.o.frequency.setTargetAtTime(40 + l * 26, t, 0.2);
      eng.o2.frequency.setTargetAtTime(20 + l * 13, t, 0.2);
    } catch (e) { /* ignore */ }
  }
  function stopEngine() {
    try { if (eng) { eng.o.stop(); eng.o2.stop(); eng.g.disconnect(); } } catch (e) { /* ignore */ }
    eng = null;
  }
  function setEnabled(v) {
    enabled = !!v;
    if (!enabled) stopEngine();
    else unlock();
  }

  /* ---------------------------------------------------------------- music
   * Steps are eighth notes. lead / bass hold MIDI note numbers (0 = rest). 64 steps = 8 bars, then loop. */
  var TRACKS = {
    menu: {
      bpm: 96, vol: 1,
      lead: [72,0,76,0,79,0,76,0, 77,0,81,0,79,0,0,0, 76,0,79,0,84,0,79,0, 77,76,74,0,72,0,0,0,
             74,0,77,0,81,0,77,0, 76,0,79,0,84,0,0,0, 81,0,79,0,77,0,76,0, 74,0,71,0,72,0,0,0],
      bass: [48,0,55,0,48,0,55,0, 53,0,57,0,55,0,50,0, 45,0,52,0,48,0,55,0, 53,0,55,0,48,0,0,0,
             50,0,57,0,50,0,57,0, 48,0,55,0,48,0,55,0, 53,0,57,0,48,0,52,0, 55,0,50,0,48,0,0,0],
      drums: false
    },
    battle: {
      bpm: 126, vol: 1,
      lead: [69,0,69,72,76,0,72,0, 74,0,74,77,76,0,0,0, 69,0,69,72,76,0,79,0, 77,76,74,72,71,0,0,0,
             76,0,76,79,81,0,79,0, 77,0,77,81,79,0,0,0, 76,0,74,72,74,0,71,0, 69,0,68,0,69,0,0,0],
      bass: [45,0,52,0,45,0,52,0, 50,0,57,0,45,0,52,0, 45,0,52,0,48,0,55,0, 50,0,57,0,52,0,47,0,
             48,0,55,0,48,0,55,0, 53,0,57,0,48,0,55,0, 45,0,52,0,52,0,47,0, 45,0,52,0,45,0,0,0],
      drums: true
    }
  };
  var MUSIC_LEVEL = 0.3;   // music sits well under the effects and the voice
  function hz(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function mNote(type, m, t, dur, vol) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(hz(m), t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(mus.bus); o.start(t); o.stop(t + dur + 0.05);
  }
  function mNoise(t, dur, vol, type, f) {
    var s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; fl.type = type; fl.frequency.value = f;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(mus.bus); s.start(t); s.stop(t + dur + 0.02);
  }
  function mStep(T, i, t, sp) {
    var l = T.lead[i], b = T.bass[i];
    if (l) {
      // a note rings until the next one starts (at most 3 steps)
      var len = 1; while (len < 3 && !T.lead[(i + len) % T.lead.length]) len++;
      mNote('triangle', l, t, sp * len * 0.95, 0.5);
      mNote('sine', l + 12, t, sp * 0.6, 0.08);
    }
    if (b) mNote('triangle', b, t, sp * 1.7, 0.55);
    if (T.drums) {
      var k = i % 8;
      if (k === 0 || k === 4) { var o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12); g.gain.setValueAtTime(0.7, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14); o.connect(g); g.connect(mus.bus); o.start(t); o.stop(t + 0.18); }
      if (k === 2 || k === 6) mNoise(t, 0.09, 0.3, 'bandpass', 1800);
      if (k === 7 && (i % 16) === 15) mNoise(t, 0.05, 0.22, 'bandpass', 1800);   // little march pick-up
      mNoise(t, 0.025, 0.07, 'highpass', 6000);
    }
  }
  function talking() {
    try {
      if (window.speechSynthesis && window.speechSynthesis.speaking) return true;
      if (window.Speech && window.Speech.busy && window.Speech.busy()) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function musicTick() {
    try {
      if (!musicOn || !ctx || ctx.state !== 'running') return;
      if (!mus) {
        var bus = ctx.createGain(); bus.gain.value = 0.0001; bus.connect(master);
        mus = { bus: bus, track: null, step: 0, nextT: 0, duckUntil: duck.pending || 0, level: 0 };
      }
      var want = null;
      try { want = (typeof api.musicWant === 'function' && !document.hidden) ? api.musicWant() : null; } catch (e) { want = null; }
      if (!TRACKS[want]) want = null;
      var now = ctx.currentTime;
      if (want !== mus.track) {
        // fade out, then start the other tune from its first bar
        if (mus.track && mus.level > 0) { mus.level = 0; mus.bus.gain.setTargetAtTime(0.0001, now, 0.12); mus.switchAt = now + 0.45; return; }
        if (mus.switchAt && now < mus.switchAt) return;
        mus.switchAt = 0; mus.track = want; mus.step = 0; mus.nextT = now + 0.08;
      }
      if (!mus.track) return;
      var lvl = MUSIC_LEVEL * TRACKS[mus.track].vol * ((talking() || Date.now() < mus.duckUntil) ? 0.22 : 1);
      if (lvl !== mus.level) { var down = lvl < mus.level; mus.level = lvl; mus.bus.gain.setTargetAtTime(lvl, now, down ? 0.05 : 0.25); }
      var T = TRACKS[mus.track], sp = 60 / T.bpm / 2;
      if (mus.nextT < now - 0.5) mus.nextT = now + 0.05;   // the tab was asleep: pick up from here, no burst of late notes
      while (mus.nextT < now + 0.35) {
        mStep(T, mus.step, mus.nextT, sp);
        mus.step = (mus.step + 1) % T.lead.length;
        mus.nextT += sp;
      }
    } catch (e) { /* ignore */ }
  }
  function setMusic(v) {
    musicOn = !!v;
    try {
      if (musicOn) { unlock(); if (!setMusic.timer) setMusic.timer = setInterval(musicTick, 120); }
      else {
        if (setMusic.timer) { clearInterval(setMusic.timer); setMusic.timer = null; }
        if (mus && ctx) { mus.bus.gain.cancelScheduledValues(ctx.currentTime); mus.bus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05); mus.track = null; mus.level = 0; }
      }
    } catch (e) { /* ignore */ }
  }
  function duck(ms) { try { if (mus) mus.duckUntil = Math.max(mus.duckUntil, Date.now() + (ms || 1500)); else duck.pending = Date.now() + (ms || 1500); } catch (e) { /* ignore */ } }
  var first = function () { unlock(); };
  try {
    window.addEventListener('pointerdown', first, true);
    window.addEventListener('keydown', first, true);
  } catch (e) { /* ignore */ }
  var api = { play: play, engine: engine, setEnabled: setEnabled, unlock: unlock, isOn: function () { return enabled; },
    setMusic: setMusic, musicOn: function () { return musicOn; }, duck: duck, musicWant: null,
    // for tests: what is playing right now
    musicState: function () { return mus ? { track: mus.track, step: mus.step, level: mus.level } : null; } };
  window.Sfx = api;
})();
