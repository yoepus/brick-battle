/* Brick Battle - window.BBMaths (v4): number facts for Missions. Pure functions, no DOM.
 *
 * Four parent-set levels (v6 final ranges):
 *   1 = sums / differences within 20
 *   2 = sums / differences within 100 (at most four numbers)
 *   3 = times tables 2..10 x 2..10 (about half); 2 x n and 3 x n for n 2..100 (product <= 300; "2 x n" or "n x 2");
 *       4 x n and 5 x n for n <= 20; halves of even numbers up to 200
 *   4 = hundreds: + and - of round hundreds / tens up to 1000; friendly - (275 - 75) and + to the next hundred (275 + 25);
 *       2..5 x round tens / hundreds (product <= 1000); about a third are level-3 facts. Never above 1000, never negative.
 *
 * A question: { level, kind, op, terms, answer, text, groups? }
 *   kind  'add' | 'sub' | 'mul' | 'double' | 'half'
 *   op    '+' | '−' | '×' | '÷'   (shown between terms; never a word problem)
 *   text  "12 + 9 + 5"  (the "= ?" is drawn by the UI)
 * v5: nothing here reveals an answer to the child; the UI never shows, says or animates it.
 */
(function () {
  'use strict';
  var OPS = { add: '+', sub: '−', mul: '×', double: '×', half: '÷' };

  function rint(rng, a, b) { return a + Math.floor(rng() * (b - a + 1)); }
  function pickOne(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
  function make(level, kind, terms, answer, extra) {
    var q = { level: level, kind: kind, op: OPS[kind], terms: terms.slice(), answer: answer, text: terms.join(' ' + OPS[kind] + ' ') };
    if (extra) for (var k in extra) q[k] = extra[k];
    return q;
  }
  function add(level, terms) { var s = 0; terms.forEach(function (t) { s += t; }); return make(level, 'add', terms, s); }
  function sub(level, a, b) { return make(level, 'sub', [a, b], a - b); }
  function mul(level, k, p) { return make(level, 'mul', [k, p], k * p, { groups: k, each: p }); }
  function dbl(level, n, nFirst) { return make(level, 'double', nFirst ? [n, 2] : [2, n], 2 * n, { groups: 2, each: n }); }   // the mat always shows two trays of n
  function half(level, n) { return make(level, 'half', [n, 2], n / 2); }

  /* v6 level 3 / 4 helpers */
  function okMul(k, p) { return (k >= 2 && k <= 10 && p >= 2 && p <= 10) || ((k === 2 || k === 3) && p >= 2 && p <= 100) || ((k === 4 || k === 5) && p >= 2 && p <= 20); }
  function okDouble(n) { return n >= 2 && n <= 100; }
  function okHalf(n) { return n % 2 === 0 && n >= 4 && n <= 200; }
  function level3(rng) {
    var r3 = rng();
    if (r3 < 0.5) return mul(3, rint(rng, 2, 10), rint(rng, 2, 10));   // plain times tables
    if (r3 < 0.62) return dbl(3, rint(rng, 11, 100), rng() < 0.5);       // 2 x 38, 74 x 2
    if (r3 < 0.74) return mul(3, 3, rint(rng, 11, 100));                 // 3 x 75
    if (r3 < 0.84) return mul(3, rint(rng, 4, 5), rint(rng, 11, 20));    // 4 x 12, 5 x 18
    return half(3, rint(rng, 2, 100) * 2);                               // halves of even numbers up to 200
  }
  function level4(rng) {
    var r = rng();
    if (r < 0.34) return level3(rng);
    if (r < 0.52) {   // round hundreds / tens
      if (rng() < 0.5) { var a = rint(rng, 1, 9) * 100, b = rint(rng, 1, 10 - a / 100) * 100; if (a + b <= 1000) return add(4, [a, b]); }
      if (rng() < 0.5) { var c = rint(rng, 2, 10) * 100, d = rint(rng, 1, c / 100 - 1) * 100; return sub(4, c, d); }
      var e = rint(rng, 2, 98) * 10, f = rint(rng, 1, Math.min(50, 100 - e / 10)) * 10;
      return rng() < 0.5 && e + f <= 1000 ? add(4, [e, f]) : sub(4, Math.max(e, f), Math.min(e, f));
    }
    if (r < 0.7) {   // friendly: the part taken matches the ending, or the addition completes a hundred
      var h = rint(rng, 1, 9) * 100, t = rint(rng, 1, 99);
      if (t % 100 === 0) t = 50;
      if (rng() < 0.55) return sub(4, h + t, t);                 // 275 - 75, 640 - 40
      return add(4, [h + t, 100 - t]);                           // 275 + 25, 460 + 40
    }
    // 2..5 x round tens / hundreds, product <= 1000
    var k = rint(rng, 2, 5), base;
    if (rng() < 0.5) base = rint(rng, 1, Math.floor(10 / k)) * 100;           // 3 x 300, 2 x 500
    else base = rint(rng, 2, Math.floor(100 / k)) * 10;                       // 5 x 60, 3 x 120
    return mul(4, k, base);
  }
  /* ---------------- crate questions: pure number facts ---------------- */
  function crateQuestion(level, rng) {
    rng = rng || Math.random;
    level = level === 1 || level === 3 || level === 4 ? level : 2;
    if (level === 1) {
      if (rng() < 0.55) {
        var s = rint(rng, 5, 20), a = rint(rng, 1, s - 1);
        return add(1, [a, s - a]);
      }
      var x = rint(rng, 5, 20), y = rint(rng, 1, x - 1);
      return sub(1, x, y);
    }
    if (level === 2) {
      var r = rng();
      if (r < 0.3) {   // tens and fives: "40 - 15", "35 + 20"
        if (rng() < 0.5) { var t1 = rint(rng, 2, 19) * 5, t2 = rint(rng, 1, 20 - t1 / 5) * 5; return add(2, [t1, t2]); }
        var m = rint(rng, 4, 20) * 5, n = rint(rng, 1, m / 5 - 1) * 5;
        return sub(2, m, n);
      }
      if (r < 0.65) {
        var sum = rint(rng, 14, 100), p = rint(rng, 5, sum - 5);
        return add(2, [p, sum - p]);
      }
      var big = rint(rng, 15, 100), small = rint(rng, 3, big - 3);
      return sub(2, big, small);
    }
    if (level === 4) return level4(rng);
    return level3(rng);
  }

  /* ---------------- checkout: made from his actual cart ---------------- */
  /** every distinct question this cart can give at this level (all within the level's range) */
  function checkoutOptions(level, prices, budget) {
    level = level === 1 || level === 3 ? level : 2;   // (level 4 asks level 2/3 style cart questions)
    prices = (prices || []).filter(function (p) { return p > 0; });
    var out = [], seenT = {}, i, j, k;
    function addQ(q) { if (q && !seenT[q.text]) { seenT[q.text] = true; out.push(q); } }
    var total = 0; prices.forEach(function (p) { total += p; });
    var lim = level === 1 ? 20 : 100;
    function sums(maxTerms) {   // the whole cart (if short) and every pair / triple that fits
      if (prices.length >= 2 && prices.length <= maxTerms && total <= lim) addQ(add(level, prices));
      for (i = 0; i < prices.length; i++) for (j = i + 1; j < prices.length; j++) {
        if (prices[i] + prices[j] <= lim) addQ(add(level, [prices[i], prices[j]]));
        if (maxTerms >= 3) for (k = j + 1; k < prices.length; k++) if (prices[i] + prices[j] + prices[k] <= lim) addQ(add(level, [prices[i], prices[j], prices[k]]));
      }
    }
    function changes() {   // the change from the budget, and what is left after one item
      if (budget <= lim && total < budget && total > 0) addQ(sub(level, budget, total));
      prices.forEach(function (p) { if (budget <= lim && p < budget) addQ(sub(level, budget, p)); });
      for (i = 0; i < prices.length; i++) for (j = 0; j < prices.length; j++) if (i !== j && prices[i] > prices[j] && prices[i] <= lim) addQ(sub(level, prices[i], prices[j]));
    }
    if (level === 3) {
      var count = {};
      prices.forEach(function (p) { count[p] = (count[p] || 0) + 1; });
      Object.keys(count).map(Number).forEach(function (p) { if (count[p] >= 2 && okMul(count[p], p)) addQ(mul(3, count[p], p)); });
      prices.forEach(function (p) { if (okDouble(p)) addQ(dbl(3, p)); });
      if (okHalf(total)) addQ(half(3, total));
      prices.forEach(function (p) { if (okHalf(p)) addQ(half(3, p)); });
      return out;
    }
    sums(level === 1 ? 3 : 4);
    changes();
    if (level === 1 && !out.length) prices.forEach(function (p) { if (p <= 20) addQ(sub(1, 20, p)); });
    return out;
  }
  // prices: array of item prices (free items excluded); budget: mission budget
  function checkoutQuestion(level, prices, budget, rng, notText) {
    rng = rng || Math.random;
    level = level === 1 || level === 3 || level === 4 ? level : 2;
    if (level === 4) {   // half the time from the real cart (level 2/3 style), otherwise a generated hundreds fact
      if (rng() < 0.5) { var cq = checkoutQuestion(rng() < 0.5 ? 3 : 2, prices, budget, rng, notText); if (cq && cq.text !== notText) return cq; }
      for (var t4 = 0; t4 < 50; t4++) { var g4 = level4(rng); if (g4.text !== notText) return g4; }
      return level4(rng);
    }
    var opts = checkoutOptions(level, prices, budget);
    // level 3 prefers a times-table fact when the cart has repeats
    if (level === 3 && !notText) { var m = opts.filter(function (q) { return q.kind === 'mul'; }); if (m.length) return pickOne(rng, m); }
    if (level === 3 && !opts.length) { opts = checkoutOptions(2, prices, budget); }
    var avail = opts.filter(function (q) { return q.text !== notText; });
    if (avail.length) return pickOne(rng, avail);
    // nothing else from this cart: a fresh fact at the same level (still never the same one)
    for (var t = 0; t < 50; t++) { var c = crateQuestion(level, rng); if (c.text !== notText) return c; }
    return crateQuestion(level, rng);
  }

  function check(q) {
    var t = q.terms, v;
    if (q.kind === 'add') { v = 0; t.forEach(function (x) { v += x; }); }
    else if (q.kind === 'sub') v = t[0] - t[1];
    else if (q.kind === 'mul' || q.kind === 'double') v = t[0] * t[1];
    else if (q.kind === 'half') v = t[0] / t[1];
    return v === q.answer;
  }
  function stacks(n) { n = Math.max(0, Math.floor(n)); return { tens: Math.floor(n / 10), ones: n % 10 }; }
  /** words for reading the QUESTION aloud (never the answer): "twenty take away sixteen" */
  var SAY_OP = { add: 'add', sub: 'take away', mul: 'times', double: 'times', half: 'shared by' };
  var ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  /** "two hundred seventy-five" */
  function numWords(n) {
    n = Math.floor(Math.abs(n));
    if (n >= 1000) return n === 1000 ? 'one thousand' : numWords(Math.floor(n / 1000)) + ' thousand' + (n % 1000 ? ' ' + numWords(n % 1000) : '');
    if (n >= 100) return ONES[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + numWords(n % 100) : '');
    if (n >= 20) return TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
    return ONES[n];
  }
  function questionWords(q) { return q.terms.map(numWords).join(' ' + SAY_OP[q.kind] + ' ') + ' equals'; }

  window.BBMaths = {
    crateQuestion: crateQuestion,
    checkoutQuestion: checkoutQuestion,
    checkoutOptions: checkoutOptions,
    questionWords: questionWords,
    numWords: numWords,
    check: check,
    stacks: stacks,
    OPS: OPS
  };
})();
