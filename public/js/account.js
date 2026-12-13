/* Brick Battle - window.Account: sign-in screen and account chip (website only).
 * Shown only when Store.account().mode is 'signin' / 'server' / 'guest', i.e. when the game is
 * served by its own server (brickbattle-web). In the Claude artifact and on a plain static server
 * Store.account().mode is 'cloud' or 'local' and nothing here appears.
 * Picture-first for a reader who finds text hard: big icon buttons with one word, three fields
 * with icons (person = name, key = password, ticket = code), spoken labels, errors as a picture
 * plus two or three words. Uses the game's own UI kit (window.BrickBattle.ui, set by app.js).
 * Values from the server are only ever put in the page with textContent.
 */
(function () {
  'use strict';

  function UI() { return (window.BrickBattle && window.BrickBattle.ui) || null; }
  function S() { return window.Store || null; }
  function acc() { try { return (S() && S().account) ? S().account() : { mode: 'local' }; } catch (e) { return { mode: 'local' }; } }
  function say(w) { var u = UI(); if (u) u.say(w); }

  var ERR = {
    name_taken: ['person', 'name taken'],
    bad_name: ['person', 'other name'],
    rude_name: ['person', 'not nice'],
    short_key: ['key', 'longer key'],
    long_key: ['key', 'shorter key'],
    wrong_key: ['key', 'wrong key'],
    bad_code: ['ticket', 'bad code'],
    wait: ['hourglass', 'wait'],
    empty_name: ['person', 'name?'],
    empty_key: ['key', 'key?'],
    empty_code: ['ticket', 'code?'],
    bad_file: ['paper', 'bad file'],
    other: ['retry', 'try again']
  };

  var overlay = null;
  var keyBlock = null;

  /* ------------------------------------------------------------ sign-in screen */
  function showSignIn(opts) {
    opts = opts || {};
    var ui = UI();
    if (!ui || overlay) return;
    var h = ui.h, btn = ui.btn, iconEl = ui.iconEl;
    var tab = opts.tab || 'in';
    overlay = h('div', 'ac-screen');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'sign in');

    var logo = h('div', 'logo ac-logo');
    logo.appendChild(iconEl('brick', 'logo-brick'));
    var lt = h('div', 'logo-text');
    lt.appendChild(h('span', 'l1', 'brick'));
    lt.appendChild(h('span', 'l2', 'battle'));
    logo.appendChild(lt);

    var tabs = h('div', 'ac-tabs');
    var tIn = btn({ icon: 'signin', word: 'in', phrase: 'sign in', cls: 'ac-tab blue', onClick: function () { setTab('in'); } });
    var tNew = btn({ icon: 'personPlus', word: 'new', phrase: 'new player', cls: 'ac-tab green', onClick: function () { setTab('new'); } });
    var tGuest = btn({ icon: 'device', word: 'guest', phrase: 'play as guest', cls: 'ac-tab yellow', onClick: goGuest });
    tIn.setAttribute('data-tab', 'in'); tNew.setAttribute('data-tab', 'new'); tGuest.setAttribute('data-tab', 'guest');
    tabs.appendChild(tIn); tabs.appendChild(tNew); tabs.appendChild(tGuest);

    var form = h('form', 'ac-form');
    form.setAttribute('autocomplete', 'on');
    form.noValidate = true;
    function field(icon, word, input, extra) {
      var row = h('label', 'ac-field');
      var ib = h('span', 'ac-ficon');
      ib.appendChild(iconEl(icon));
      ib.addEventListener('pointerdown', function () { say(word); });
      row.appendChild(ib);
      input.className = 'ac-input';
      input.setAttribute('aria-label', word);
      input.spellcheck = false;
      input.setAttribute('autocapitalize', 'none');
      input.setAttribute('autocorrect', 'off');
      input.addEventListener('focus', function () { say(word); });
      row.appendChild(input);
      if (extra) row.appendChild(extra);
      return row;
    }
    var name = document.createElement('input');
    name.type = 'text'; name.name = 'username'; name.maxLength = 16; name.autocomplete = 'username';
    name.addEventListener('input', function () {
      var v = name.value.toLowerCase().replace(/\s/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 16);
      if (v !== name.value) name.value = v;
    });
    var key = document.createElement('input');
    key.type = 'password'; key.name = 'password'; key.maxLength = 200;
    var eye = h('button', 'ac-eye');
    eye.type = 'button';
    eye.setAttribute('aria-label', 'show');
    eye.appendChild(iconEl('eye'));
    eye.addEventListener('click', function (e) {
      e.preventDefault();
      var show = key.type === 'password';
      key.type = show ? 'text' : 'password';
      eye.replaceChild(iconEl(show ? 'eyeOff' : 'eye'), eye.firstChild);
      eye.setAttribute('aria-label', show ? 'hide' : 'show');
      say(show ? 'show' : 'hide');
    });
    var code = document.createElement('input');
    code.type = 'text'; code.name = 'code'; code.maxLength = 64; code.autocomplete = 'off';
    var fName = field('person', 'name', name);
    var fKey = field('key', 'key', key, eye);
    var fCode = field('ticket', 'code', code);
    fName.classList.add('ac-f-name'); fKey.classList.add('ac-f-key'); fCode.classList.add('ac-f-code');
    form.appendChild(fName); form.appendChild(fKey); form.appendChild(fCode);

    var bottom = h('div', 'ac-bottom');
    var errBox = h('div', 'ac-err');
    errBox.setAttribute('aria-live', 'assertive');
    var go = btn({ icon: 'check', word: 'go', cls: 'green big ac-go', onClick: function () { submit(); } });
    go.type = 'submit';
    bottom.appendChild(errBox);
    bottom.appendChild(go);
    form.appendChild(bottom);
    form.addEventListener('submit', function (e) { e.preventDefault(); });
    form.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submit(); } });

    // Registration closed (the site owner has not finished setting up): a lock + "soon" on "new".
    var closedBox = h('div', 'ac-closed');
    closedBox.setAttribute('aria-live', 'polite');
    closedBox.appendChild(iconEl('lock', 'big'));
    closedBox.appendChild(h('span', 'ac-closed-w', 'soon'));
    closedBox.style.display = 'none';
    closedBox.style.flexDirection = 'column';
    closedBox.style.alignItems = 'center';
    closedBox.style.justifyContent = 'center';
    closedBox.style.gap = '8px';
    closedBox.style.minHeight = '160px';
    closedBox.style.fontSize = '28px';
    closedBox.style.fontWeight = '800';
    closedBox.addEventListener('pointerdown', function () { say('soon'); });
    form.appendChild(closedBox);
    var regOpen = acc().registration !== false;

    var panel = h('div', 'ac-panel');
    panel.appendChild(tabs);
    panel.appendChild(form);
    overlay.appendChild(logo);
    overlay.appendChild(panel);
    if (opts.expired) showErr('signin_again');

    function setTab(t) {
      tab = t;
      overlay.setAttribute('data-tab', t);
      tIn.classList.toggle('on', t === 'in'); tNew.classList.toggle('on', t === 'new');
      fCode.style.display = t === 'new' ? '' : 'none';
      var closed = t === 'new' && !regOpen;
      fName.style.display = closed ? 'none' : ''; fKey.style.display = closed ? 'none' : '';
      if (closed) fCode.style.display = 'none';
      bottom.style.display = closed ? 'none' : '';
      closedBox.style.display = closed ? 'flex' : 'none';
      overlay.classList.toggle('ac-reg-closed', closed);
      clearErr();
      if (closed) { say('soon'); return; }
      key.autocomplete = t === 'new' ? 'new-password' : 'current-password';
      setTimeout(function () { try { (name.value ? key : name).focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 0);
    }
    function clearErr() { while (errBox.firstChild) errBox.removeChild(errBox.firstChild); errBox.className = 'ac-err'; }
    function showErr(codeName) {
      clearErr();
      var spec = ERR[codeName] || (codeName === 'signin_again' ? ['signin', 'sign in'] : ERR.other);
      errBox.className = 'ac-err show' + (codeName === 'signin_again' ? ' info' : '');
      errBox.appendChild(iconEl(spec[0]));
      if (codeName !== 'signin_again') errBox.appendChild(iconEl('x', 'ac-errx'));
      errBox.appendChild(h('span', 'ac-errw', spec[1]));
      errBox.setAttribute('data-code', codeName);
      say(spec[1]);
      ui.bump(errBox, 'shake');
    }
    var busy = false;
    function submit() {
      if (busy) return;
      if (tab === 'new' && !regOpen) { say('soon'); return; }
      var n = name.value.trim(), k = key.value, c = code.value.trim();
      if (!n) { showErr('empty_name'); name.focus(); return; }
      if (n.length < 3) { showErr('bad_name'); name.focus(); return; }
      if (!k) { showErr('empty_key'); key.focus(); return; }
      if (tab === 'new' && k.length < 6) { showErr('short_key'); key.focus(); return; }
      if (tab === 'new' && !c) { showErr('empty_code'); code.focus(); return; }
      busy = true; go.disabled = true; clearErr();
      var p = tab === 'new' ? S().register(n, k, c) : S().signIn(n, k);
      p.then(function () {
        ui.pop('check');
        say('yes');
        setTimeout(function () { window.location.reload(); }, 350);
      }, function (e) {
        busy = false; go.disabled = false;
        var cd = (e && e.code) || 'other';
        if (e && e.status === 429) cd = 'wait';
        showErr(ERR[cd] ? cd : 'other');
        if (cd === 'wrong_key') { key.value = ''; key.focus(); }
        if (cd === 'name_taken' || cd === 'bad_name' || cd === 'rude_name') name.focus();
        if (cd === 'bad_code') code.focus();
      });
    }
    function goGuest() {
      if (S() && S().chooseGuest) S().chooseGuest();
      hide();
      ui.pop('device');
      if (ui.refresh) ui.refresh();
    }

    document.body.appendChild(overlay);
    keyBlock = function (e) { if (overlay && !overlay.contains(e.target)) e.stopPropagation(); };
    window.addEventListener('keydown', keyBlock, true);
    overlay.addEventListener('keydown', function (e) { e.stopPropagation(); });
    setTab(tab);
  }

  function hide() {
    if (overlay) { overlay.remove(); overlay = null; }
    if (keyBlock) { window.removeEventListener('keydown', keyBlock, true); keyBlock = null; }
  }

  /* ------------------------------------------------------------ home chip + sheet */
  function homeChip() {
    var a = acc(), ui = UI();
    if (!ui || (a.mode !== 'server' && a.mode !== 'guest' && a.mode !== 'signin')) return null;
    var isGuest = a.mode !== 'server';
    var b = ui.btn({ icon: isGuest ? 'device' : 'person', word: isGuest ? 'guest' : a.name, cls: 'small ac-chip' + (isGuest ? ' yellow guest' : ' white'),
      onClick: function () { openSheet(); } });
    if (isGuest) {
      var badge = ui.h('span', 'ac-here');
      badge.appendChild(ui.iconEl('house'));
      b.appendChild(badge);
      b.setAttribute('title', 'saved on this device only');
    }
    return b;
  }

  var fileIn = null;
  function pickFile() {
    return new Promise(function (resolve) {
      if (!fileIn) {
        fileIn = document.createElement('input');
        fileIn.type = 'file';
        fileIn.accept = '.json,application/json';
        fileIn.style.display = 'none';
        document.body.appendChild(fileIn);
      }
      fileIn.value = '';
      fileIn.onchange = function () { resolve((fileIn.files && fileIn.files[0]) || null); };
      fileIn.click();
    });
  }

  function doExport(ui) {
    return S().exportData().then(function (data) {
      var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      var who = acc().name || 'guest';
      var d = new Date();
      a.href = url;
      a.download = 'brickbattle-' + who + '-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 2000);
      ui.pop('check');
    }, function () { ui.pop('x', 'bad'); });
  }

  function doImport(ui) {
    return pickFile().then(function (f) {
      if (!f) return;
      if (f.size > 200 * 1024 * 1024) { ui.pop('x', 'bad'); return; }
      return f.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        if (!data || data.format !== 'brickbattle-export') { ui.pop('x', 'bad'); say('bad file'); return; }
        return ui.sure('upload', 'add?').then(function (yes) {
          if (!yes) return;
          return S().importData(data).then(function () {
            ui.pop('check'); say('yes');
            if (ui.reloadData) ui.reloadData();
          }, function () { ui.pop('x', 'bad'); });
        });
      });
    }).catch(function () { ui.pop('x', 'bad'); });
  }

  function openSheet() {
    var ui = UI(); if (!ui) return;
    var a = acc();
    ui.modal(function (card, close) {
      card.classList.add('ac-sheet');
      var top = ui.h('div', 'ac-sheet-top');
      top.appendChild(ui.iconEl(a.mode === 'server' ? 'person' : 'device', 'big'));
      top.appendChild(ui.h('div', 'ac-sheet-name', a.mode === 'server' ? a.name : 'guest'));
      if (a.mode !== 'server') {
        var here = ui.h('div', 'ac-sheet-here');
        here.appendChild(ui.iconEl('house'));
        here.appendChild(ui.h('span', '', 'only here'));
        top.appendChild(here);
      }
      card.appendChild(top);
      var row = ui.h('div', 'row center ac-sheet-row');
      if (a.mode === 'server') {
        row.appendChild(ui.btn({ icon: 'door', word: 'out', phrase: 'sign out', cls: 'blue ac-out', onClick: function () {
          S().signOut().then(function () { window.location.reload(); });
        } }));
      } else {
        row.appendChild(ui.btn({ icon: 'signin', word: 'in', phrase: 'sign in', cls: 'blue ac-in', onClick: function () {
          close(); if (S().signOut) S().signOut(); showSignIn();
        } }));
      }
      if (S().canExport && S().canExport()) {
        row.appendChild(ui.btn({ icon: 'download', word: 'export', phrase: 'save a copy', cls: 'yellow ac-export', onClick: function () { doExport(ui); } }));
        row.appendChild(ui.btn({ icon: 'upload', word: 'import', phrase: 'load a copy', cls: 'yellow ac-import', onClick: function () { close(); doImport(ui); } }));
      }
      if (a.mode === 'server') {
        row.appendChild(ui.btn({ icon: 'trash', word: 'delete', phrase: 'delete me', cls: 'red ac-delete', onClick: function () { close(); confirmDelete(ui); } }));
      }
      card.appendChild(row);
      var row2 = ui.h('div', 'row center');
      row2.appendChild(ui.btn({ icon: 'check', word: 'done', cls: 'green', onClick: function () { close(); } }));
      card.appendChild(row2);
    });
  }

  // Double confirm: "sure?" then the key (password) + a big red delete.
  function confirmDelete(ui) {
    ui.sure('trash', 'delete all?').then(function (yes) {
      if (!yes) return;
      ui.modal(function (card, close) {
        card.classList.add('ac-sheet', 'ac-del');
        var top = ui.h('div', 'ac-sheet-top');
        top.appendChild(ui.iconEl('trash', 'big'));
        top.appendChild(ui.h('div', 'ac-sheet-name', 'really?'));
        card.appendChild(top);
        var row = ui.h('label', 'ac-field');
        var ib = ui.h('span', 'ac-ficon'); ib.appendChild(ui.iconEl('key')); row.appendChild(ib);
        var key = document.createElement('input');
        key.type = 'password'; key.className = 'ac-input'; key.setAttribute('aria-label', 'key'); key.autocomplete = 'current-password';
        key.addEventListener('focus', function () { say('key'); });
        row.appendChild(key);
        card.appendChild(row);
        var err = ui.h('div', 'ac-err');
        card.appendChild(err);
        var r2 = ui.h('div', 'row center');
        r2.appendChild(ui.btn({ icon: 'x', word: 'no', cls: 'green', onClick: function () { close(); } }));
        var del = ui.btn({ icon: 'trash', word: 'delete', cls: 'red ac-del-go', onClick: function () {
          if (!key.value) { key.focus(); return; }
          del.disabled = true;
          S().deleteAccount(key.value).then(function () {
            ui.pop('check');
            setTimeout(function () { window.location.reload(); }, 400);
          }, function (e) {
            del.disabled = false;
            while (err.firstChild) err.removeChild(err.firstChild);
            var spec = (e && e.status === 429) ? ERR.wait : (e && e.code === 'wrong_key') ? ERR.wrong_key : ERR.other;
            err.className = 'ac-err show';
            err.appendChild(ui.iconEl(spec[0])); err.appendChild(ui.iconEl('x', 'ac-errx')); err.appendChild(ui.h('span', 'ac-errw', spec[1]));
            say(spec[1]);
            key.value = ''; key.focus();
          });
        } });
        r2.appendChild(del);
        card.appendChild(r2);
        say('really?');
      });
    });
  }

  // A session that ends while playing (expired, or reset by the admin) brings the sign-in back.
  window.addEventListener('bb-signin', function () { showSignIn({ expired: true }); });

  window.Account = { showSignIn: showSignIn, hide: hide, homeChip: homeChip, openSheet: openSheet, isOpen: function () { return !!overlay; } };
})();
