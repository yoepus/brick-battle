/* Brick Battle - window.Sfx (v3): tiny synthesised WebAudio effects, no files.
 * Sfx.play(name, opts)  names: pew (opts.kind = weapon), boom, bigboom, pop, clunk, jingle, again, click, coin, yes, tick, crate, fwump, ping  (pew knife = a sharp 'shing')
 * Sfx.engine(level 0..1) continuous rumble; Sfx.setEnabled(bool); Sfx.unlock() after a user gesture.
 * Everything is wrapped in try/catch: sound can never break the game.
 */
(function () {
  'use strict';
  var ctx = null, master = null, enabled = true, noiseBuf = null;
  var eng = null, last = {};

  function unlock() {
    if (!enabled) return;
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
  var first = function () { unlock(); };
  try {
    window.addEventListener('pointerdown', first, true);
    window.addEventListener('keydown', first, true);
  } catch (e) { /* ignore */ }
  window.Sfx = { play: play, engine: engine, setEnabled: setEnabled, unlock: unlock, isOn: function () { return enabled; } };
})();
