/* Brick Battle - window.BBMissions (v4): the mission table, prices, progress and red armies.
 * Pure data + helpers; the screens and the objective logic live in app.js.
 * World is 2400 x 1600. Every mission has a blue start zone on the left.
 */
(function () {
  'use strict';

  var PERSON_BASE = 4;
  var WEAPON_PRICE = { fists: 0, knife: 3, pistol: 2, smg: 3, rifle: 3, mg: 5, sniper: 6, bazooka: 8, tool: 0 };
  var VEHICLE_PRICE = { jeep: 10, truck: 8, armour: 16, boat: 9, heli: 18, tank: 28 };   // v6: tank 22 -> 28 (one shell kills a soldier, 0.2x small arms); knife 1 -> 3 (deadly up close)
  var PHOTO_VEHICLE_PRICE = 12;
  var START_COINS = 20, START_SLOTS = 4, MAX_SLOTS = 12;

  function wp(w) { return WEAPON_PRICE.hasOwnProperty(w) ? WEAPON_PRICE[w] : WEAPON_PRICE.rifle; }
  /** v6: 4 + the price of what is in BOTH hands (a tool costs nothing) */
  function personPrice(weapon, weapon2) { return PERSON_BASE + wp(weapon) + (weapon2 ? wp(weapon2) : 0); }
  function vehiclePrice(part) {
    if (part && part.vtype && VEHICLE_PRICE.hasOwnProperty(part.vtype)) return VEHICLE_PRICE[part.vtype];
    return PHOTO_VEHICLE_PRICE;
  }

  var ZONE = { x: 140, y: 430, w: 520, h: 740 };
  function P(w, x, y, o) { var u = { w: w, x: x, y: y }; if (o) for (var k in o) u[k] = o[k]; return u; }

  /* goal kinds:  beat | guard | hold | rescue | cross | reach | waves | crates | heli
   * bonus kinds: noLoss | vehHalf | fewUnits | spendUnder | noVehicle | friendLives | vehNeverHalf |
   *              noCrate | firstTry | fast | survive3 */
  var MISSIONS = [
    { id: 'm1', redDmg: 0.5, redHp: 80, n: 1, terrain: 'winter', seed: 101, title: 'First fight', goal: 'beat', bonus: 'noLoss',
      brief: 'Two red soldiers with pistols are waiting, so beat them both.',
      budget: 20, reward: 6, red: [P('pistol', 1500, 700), P('pistol', 1580, 920)], crates: [[1020, 820]] },
    { id: 'm2', redDmg: 0.5, redHp: 80, n: 2, terrain: 'winter', seed: 202, title: 'Guard truck', goal: 'guard', bonus: 'vehHalf',
      brief: 'Keep your truck safe and beat the three red soldiers.',
      budget: 26, reward: 8, given: [{ v: 'truck', x: 380, y: 800 }],
      red: [P('rifle', 1650, 650), P('smg', 1720, 900), P('pistol', 1600, 1100)], crates: [[1050, 600], [1050, 1060]] },
    { id: 'm3', redDmg: 0.55, redHp: 80, n: 3, terrain: 'winter', seed: 303, title: 'Take hill', goal: 'hold', bonus: 'fewUnits',
      brief: 'Stand on the flag circle until the ring is full.',
      budget: 26, reward: 8, flag: { x: 1600, y: 800, r: 150, hold: 10 },
      red: [P('rifle', 1760, 700, { guard: 420 }), P('pistol', 1450, 960, { guard: 420 }), P('knife', 1720, 960, { guard: 420 })],
      crates: [[1000, 520], [1100, 1150]] },
    { id: 'm4', redDmg: 0.55, redHp: 85, n: 4, terrain: 'desert', seed: 404, title: 'Win with three', goal: 'beat', bonus: 'spendUnder', spendUnder: 20, slots: 3,
      brief: 'You can only take three people, so pick them well.',
      budget: 30, reward: 10, red: [P('pistol', 1600, 600), P('pistol', 1650, 1020), P('smg', 1820, 800), P('knife', 1500, 820)],
      crates: [[1100, 820]] },
    { id: 'm5', redDmg: 0.6, redHp: 90, n: 5, terrain: 'desert', seed: 505, title: 'Stop the tank', goal: 'beat', bonus: 'noVehicle',
      brief: 'A red tank is coming, so stop it and its two friends.',
      budget: 40, reward: 12, red: [P('rifle', 1600, 600), P('smg', 1620, 1060)],
      redVehicles: [{ v: 'tank', x: 1850, y: 820, crew: ['pistol'], hp: 315 }], crates: [[1000, 600], [1150, 1100]] },   // v8: tank 600 -> 450, so this one 420 -> 315 (same 0.7x)
    { id: 'm6', redDmg: 0.6, redHp: 90, n: 6, terrain: 'desert', seed: 606, title: 'Rescue a friend', goal: 'rescue', bonus: 'friendLives',
      brief: 'Walk to your captured friend to free him, then beat the red team.',
      budget: 32, reward: 12, captive: { x: 1820, y: 800, w: 'rifle' },
      red: [P('rifle', 1980, 680, { guard: 460, gx: 1820, gy: 800 }), P('pistol', 1660, 640, { guard: 460, gx: 1820, gy: 800 }), P('knife', 1720, 980, { guard: 460, gx: 1820, gy: 800 })],
      crates: [[1100, 820]] },
    { id: 'm7', redDmg: 0.35, redHp: 90, n: 7, terrain: 'desert', seed: 707, title: 'Cross the sand', goal: 'cross', bonus: 'vehNeverHalf',
      brief: 'Drive your truck all the way to the flag on the far side.',
      budget: 28, reward: 12, given: [{ v: 'truck', x: 380, y: 800 }], flag: { x: 2160, y: 800, r: 170 },
      blockades: [{ road: 0, x: 1250, guard: 'rifle' }],   // v6: a guarded roadblock on the truck's road (or drive round through the dunes)
      red: [P('pistol', 1200, 520), P('rifle', 1500, 1080), P('smg', 1820, 620)], crates: [[900, 1120], [1500, 480]] },
    { id: 'm8', n: 8, terrain: 'forest', seed: 808, title: 'Sneak past the snipers', goal: 'reach', bonus: 'noLoss',
      brief: 'Three snipers hide on the rocks, so sneak past them to the flag.',
      budget: 34, reward: 14, flag: { x: 2160, y: 420, r: 150 },
      red: [P('sniper', 1450, 520, { hold: true, rock: true, dmgK: 0.55, hp: 60 }), P('sniper', 1780, 1020, { hold: true, rock: true, dmgK: 0.55, hp: 60 }),
        P('sniper', 2060, 760, { hold: true, rock: true, dmgK: 0.55, hp: 60 })],
      crates: [[900, 1200], [1300, 1250]] },
    { id: 'm9', redDmg: 0.55, redHp: 80, n: 9, terrain: 'forest', seed: 909, title: 'Hold the old bridge', goal: 'waves', bonus: 'noCrate',
      brief: 'Three groups of red soldiers will come, so hold the bridge.',
      budget: 36, reward: 14, bridge: { x: 760, y: 800 },
      waves: [[P('pistol', 2200, 650), P('rifle', 2250, 820), P('knife', 2200, 1000)],
        [P('smg', 2200, 600), P('rifle', 2250, 800), P('pistol', 2200, 1020)],
        [P('mg', 2250, 700), P('rifle', 2200, 880), P('smg', 2250, 1060)]],
      crates: [[980, 500], [980, 1120]] },
    { id: 'm10', redDmg: 0.65, redHp: 90, n: 10, terrain: 'forest', seed: 1010, title: 'Find the hidden crates', goal: 'crates', bonus: 'firstTry',
      brief: 'Open all four crates and beat every red soldier.',
      budget: 34, reward: 14, red: [P('rifle', 1620, 800), P('pistol', 1500, 520), P('smg', 1720, 1100), P('knife', 1920, 820)],
      crates: [[1100, 300], [1250, 1320], [1880, 460], [2020, 1200]] },
    { id: 'm11', redDmg: 0.6, redHp: 90, n: 11, terrain: 'winter', seed: 1111, title: 'Helicopter to the rescue', goal: 'heli', bonus: 'fast', fastS: 60,
      brief: 'Fly the helicopter to two lost friends and bring them home.',
      budget: 24, reward: 16, given: [{ v: 'heli', x: 400, y: 800 }],
      stranded: [{ x: 1900, y: 460, w: 'pistol' }, { x: 2060, y: 1160, w: 'rifle' }],
      red: [P('pistol', 1700, 620), P('rifle', 1820, 1260), P('smg', 2140, 820)], crates: [[1200, 820]] },
    { id: 'm12', redDmg: 0.5, redHp: 85, n: 12, terrain: 'forest', seed: 1212, title: 'The big brick battle', goal: 'beat', bonus: 'survive3',
      brief: 'This is the biggest red army yet, so build your best team.',
      budget: 80, reward: 20,
      red: [P('rifle', 1600, 520), P('rifle', 1650, 1100), P('mg', 1800, 820), P('smg', 1550, 800),
        P('smg', 2000, 1000), P('sniper', 2150, 760), P('bazooka', 1950, 400)],
      redVehicles: [{ v: 'jeep', x: 1750, y: 1280, crew: ['pistol'] }, { v: 'armour', x: 2050, y: 520, crew: ['rifle'] }],
      crates: [[1000, 500], [1000, 1100], [1450, 820]] }
  ];
  MISSIONS.forEach(function (m) { m.zone = m.zone || ZONE; m.words = m.title.split(' ').length; });

  var BONUS_ICON = {
    noLoss: 'heart', vehHalf: 'shieldV', fewUnits: 'two', spendUnder: 'coin', noVehicle: 'noVeh', friendLives: 'heart',
    vehNeverHalf: 'shieldV', noCrate: 'noCrate', firstTry: 'one', fast: 'bolt', survive3: 'three'
  };

  function byId(id) { for (var i = 0; i < MISSIONS.length; i++) if (MISSIONS[i].id === id) return MISSIONS[i]; return null; }

  /* ---------------- saved progress (lives in Settings) ---------------- */
  function normProgress(p) {
    var o = (p && typeof p === 'object') ? p : {};
    var num = function (v, d, lo, hi) { v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : d; };
    var done = {};
    if (o.done && typeof o.done === 'object') {
      Object.keys(o.done).forEach(function (k) { if (byId(k)) { var s = num(o.done[k], 0, 0, 3); if (s > 0) done[k] = s; } });
    }
    var stars = 0; Object.keys(done).forEach(function (k) { stars += done[k]; });
    // v5 spelling gate: words solved per mission, last word shown per mission, words seen per tier
    var words = {}, lastWord = {}, seen = {};
    if (o.words && typeof o.words === 'object') Object.keys(o.words).forEach(function (k) { if (byId(k) && o.words[k] === true) words[k] = true; });
    if (o.lastWord && typeof o.lastWord === 'object') Object.keys(o.lastWord).forEach(function (k) { if (byId(k) && typeof o.lastWord[k] === 'string') lastWord[k] = o.lastWord[k].slice(0, 20); });
    if (o.seen && typeof o.seen === 'object') Object.keys(o.seen).forEach(function (k) { if (/^[0-3]$/.test(k) && Array.isArray(o.seen[k])) seen[k] = o.seen[k].filter(function (w) { return typeof w === 'string'; }).slice(-60); });
    return { coins: num(o.coins, START_COINS, 0, 999999), stars: stars, done: done, slots: num(o.slots, START_SLOTS, START_SLOTS, MAX_SLOTS), words: words, lastWord: lastWord, seen: seen };
  }
  function normMathLevel(v) { v = Number(v); return v === 1 || v === 3 || v === 4 ? v : 2; }   // v6: 4 = hundreds
  /** index of the first unfinished mission (missions up to and including it are open) */
  function firstOpen(progress) {
    for (var i = 0; i < MISSIONS.length; i++) if (!progress.done[MISSIONS[i].id]) return i;
    return MISSIONS.length;
  }
  function isOpen(progress, idx) { return idx <= firstOpen(progress); }
  /** v5: a mission needs its spelling word solved once before the first play; won missions count as solved */
  function needsWord(progress, def) { return !progress.done[def.id] && !(progress.words && progress.words[def.id]); }

  /** stars for a win: 1 + (half survive) + (bonus) */
  function starsFor(won, survivors, used, bonusMet) {
    if (!won) return 0;
    return 1 + (used > 0 && survivors * 2 >= used ? 1 : 0) + (bonusMet ? 1 : 0);
  }
  /** apply a win to progress; returns { coins, slot } gained */
  function applyWin(progress, mission, stars) {
    var first = !progress.done[mission.id];
    var gained = mission.reward + 2 * stars;
    progress.coins += gained;
    if ((progress.done[mission.id] || 0) < stars) progress.done[mission.id] = stars;
    var slot = false;
    if (first && progress.slots < MAX_SLOTS) { progress.slots += 1; slot = true; }
    var total = 0; Object.keys(progress.done).forEach(function (k) { total += progress.done[k]; });
    progress.stars = total;
    return { coins: gained, slot: slot, first: first };
  }

  /* ---------------- red armies from the photo library, seeded ---------------- */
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
  function slotOf(id) { return id ? { partId: id, dx: 0, dy: 0, scale: 1, rot: 0, flip: false } : null; }
  var RED_NAMES = ['Grim', 'Brick', 'Spike', 'Rusty', 'Bolt', 'Crusher', 'Fang', 'Snag', 'Drill', 'Rocco', 'Knox', 'Vex', 'Grub', 'Tusk'];
  var BLUE_NAMES = ['Ace', 'Bo', 'Kai', 'Max', 'Zip', 'Jet'];
  /** one figure dressed by the dice; weapon chooses the held item */
  function diceFigure(id, name, team, weapon, rng) {
    var L = Array.isArray(window.LIBRARY) ? window.LIBRARY : [];
    var by = function (s) { return L.filter(function (p) { return p && p.slot === s; }); };
    var pick = function (arr) { return arr.length ? arr[Math.floor(rng() * arr.length)] : null; };
    var bodies = by('body'), heads = by('head'), hats = by('hat'), gear = by('gear');
    var items = L.filter(function (p) { return p && p.slot === 'item' && p.weapon === weapon; });
    var b = pick(bodies), hd = pick(heads), ht = rng() < 0.35 ? pick(hats) : null, gr = rng() < 0.4 ? pick(gear) : null, it = pick(items);
    return {
      id: id, name: name, team: team, virtual: true, createdAt: 0, updatedAt: 0,
      slots: { body: slotOf(b && b.id), head: slotOf(hd && hd.id), hat: slotOf(ht && ht.id), gear: slotOf(gr && gr.id), itemL: slotOf(it && it.id), itemR: null }
    };
  }
  /** every virtual figure a mission needs: reds (incl. crews and waves), captive, stranded */
  function missionFigures(m) {
    var rng = mulberry(m.seed * 7919 + 17), out = [], n = 0;
    function red(w) { var f = diceFigure(m.id + '-r' + (n++), RED_NAMES[(m.seed + n) % RED_NAMES.length], 'red', w, rng); out.push(f); return f; }
    (m.red || []).forEach(function (u) { u.fig = red(u.w).id; });
    (m.redVehicles || []).forEach(function (v) { v.figs = (v.crew || []).map(function (w) { return red(w).id; }); });
    (m.waves || []).forEach(function (wave) { wave.forEach(function (u) { u.fig = red(u.w).id; }); });
    (m.blockades || []).forEach(function (b) { if (b.guard) b.guardFig = red(b.guard).id; });
    if (m.captive) { var c = diceFigure(m.id + '-friend', 'Pip', 'blue', m.captive.w, rng); out.push(c); m.captive.fig = c.id; }
    (m.stranded || []).forEach(function (s, i) { var f = diceFigure(m.id + '-lost' + i, ['Mo', 'Lu'][i % 2], 'blue', s.w, rng); out.push(f); s.fig = f.id; });
    return out;
  }
  /** three ready-made dice soldiers so the mode is never blocked */
  function diceSoldiers() {
    var rng = mulberry(4242);
    return [diceFigure('dice-1', 'Ace', 'blue', 'rifle', rng), diceFigure('dice-2', 'Bo', 'blue', 'mg', rng), diceFigure('dice-3', 'Kai', 'blue', 'pistol', rng)];
  }

  window.BBMissions = {
    MISSIONS: MISSIONS, ZONE: ZONE, BONUS_ICON: BONUS_ICON,
    WEAPON_PRICE: WEAPON_PRICE, VEHICLE_PRICE: VEHICLE_PRICE, PHOTO_VEHICLE_PRICE: PHOTO_VEHICLE_PRICE, PERSON_BASE: PERSON_BASE,
    START_COINS: START_COINS, START_SLOTS: START_SLOTS, MAX_SLOTS: MAX_SLOTS,
    personPrice: personPrice, vehiclePrice: vehiclePrice, byId: byId,
    normProgress: normProgress, normMathLevel: normMathLevel, needsWord: needsWord, firstOpen: firstOpen, isOpen: isOpen,
    starsFor: starsFor, applyWin: applyWin, missionFigures: missionFigures, diceSoldiers: diceSoldiers, mulberry: mulberry
  };
})();
