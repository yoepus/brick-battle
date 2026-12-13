/* Brick Battle - window.Speech (Agent B)
 * Speech.say(text), Speech.setEnabled(bool). Never throws.
 * Prefers claude.use("tts") when it resolves non-null, else speechSynthesis, else silent.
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

  function synthSay(text) {
    try {
      var ss = window.speechSynthesis;
      if (!ss || typeof window.SpeechSynthesisUtterance !== 'function') return;
      ss.cancel();
      var u = new window.SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.9;
      ss.speak(u);
    } catch (e) { /* ignore */ }
  }

  /* v5: Speech.say(text, {rate, force}) -> Promise (resolves when done or failed; never rejects).
   * force: speak even when the ear toggle is off (spelling words must be heard). */
  function sayP(text, o) {
    o = o || {};
    return new Promise(function (resolve) {
      try {
        if (text == null || !String(text).trim()) { resolve(false); return; }
        if (!enabled && !o.force) { resolve(false); return; }
        text = String(text).trim();
        var rate = typeof o.rate === 'number' ? o.rate : 0.9;
        askTts();
        if (tts && !ttsBlocked) {
          var p;
          try { p = tts.speak(text, { rate: Math.max(0.7, rate) }); } catch (e) { p = Promise.reject(e); }
          Promise.resolve(p).then(function () { resolve(true); }, function (err) {
            if (isNotGranted(err)) { ttsBlocked = true; tts = null; }
            resolve(false);
          });
          return;
        }
        var ss = window.speechSynthesis;
        if (!ss || typeof window.SpeechSynthesisUtterance !== 'function') { resolve(false); return; }
        ss.cancel();
        var u = new window.SpeechSynthesisUtterance(text);
        u.lang = 'en-US'; u.rate = rate;
        var done = false, fin = function (v) { if (!done) { done = true; resolve(v); } };
        u.onend = function () { fin(true); };
        u.onerror = function () { fin(false); };
        ss.speak(u);
        setTimeout(function () { fin(true); }, 600 + text.length * 160 / rate);   // some engines never fire onend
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
    if (o && typeof o === 'object') return sayP(text, o);
    try {
      if (!enabled) return;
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
    if (!enabled) {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    }
  }

  askTts();
  window.Speech = { say: say, setEnabled: setEnabled, isEnabled: function () { return enabled; }, available: available, sayP: sayP };
})();
