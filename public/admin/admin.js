/* Admin page script. All server values are inserted with textContent only. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  function api(method, path, body) {
    var o = { method: method, credentials: 'same-origin', headers: { 'X-BB': '1' } };
    if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
    else if (method !== 'GET') { o.headers['Content-Type'] = 'application/json'; o.body = '{}'; }
    return fetch(path, o).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || ('http ' + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }
  function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined) e.textContent = String(text); if (cls) e.className = cls; return e; }
  function when(t) { return t ? new Date(t).toLocaleString() : ''; }
  function msg(t, ok) { var m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (ok ? ' ok' : ''); }
  function button(text, fn, cls) { var b = el('button', text, cls); b.type = 'button'; b.addEventListener('click', fn); return b; }

  function show(signedIn) { $('#login').hidden = signedIn; $('#panel').hidden = !signedIn; if (signedIn) loadAll(); }
  function loadAll() { loadUsers(); loadInvites(); loadRooms(); loadLog(); }

  function loadUsers() {
    api('GET', '/api/admin/users').then(function (j) {
      var tb = $('#users tbody'); tb.textContent = '';
      if (j.images) $('#storage').textContent = 'Part photos: ' + j.images.count + ', ' + (j.images.bytes / 1048576).toFixed(1) + ' MB of ' + Math.round(j.images.maxBytes / 1048576) + ' MB allowed.';
      j.users.forEach(function (u) {
        var tr = el('tr');
        [u.name, when(u.created), when(u.lastSeen), u.parts, u.figures].forEach(function (v) { tr.appendChild(el('td', v)); });
        var td = el('td');
        td.appendChild(button('images', function () { openImages(u); }));
        td.appendChild(document.createTextNode(' '));
        td.appendChild(button('new password', function () {
          var pw = window.prompt('New password for ' + u.name + ' (at least 6 characters):');
          if (!pw) return;
          api('POST', '/api/admin/users/' + encodeURIComponent(u.id) + '/password', { password: pw })
            .then(function () { msg('Password changed for ' + u.name + ' (signed out everywhere).', true); loadLog(); }, function (e) { msg(e.message); });
        }));
        td.appendChild(document.createTextNode(' '));
        td.appendChild(button('delete', function () {
          if (!window.confirm('Delete ' + u.name + ' and ALL their saved people, scenes and images?')) return;
          if (window.prompt('Type the user name to confirm:') !== u.name) { msg('Not deleted.'); return; }
          api('DELETE', '/api/admin/users/' + encodeURIComponent(u.id)).then(function () { msg('Deleted ' + u.name, true); loadAll(); }, function (e) { msg(e.message); });
        }, 'danger'));
        tr.appendChild(td);
        tb.appendChild(tr);
      });
    }, fail);
  }
  function openImages(u) {
    $('#images').hidden = false; $('#img-user').textContent = u.name;
    var g = $('#grid'); g.textContent = '';
    api('GET', '/api/admin/users/' + encodeURIComponent(u.id) + '/parts').then(function (j) {
      if (!j.parts.length) g.appendChild(el('p', 'No images.'));
      j.parts.forEach(function (p) {
        var f = el('figure');
        var img = el('img'); img.alt = ''; img.src = '/api/admin/img/' + encodeURIComponent(u.id) + '/' + encodeURIComponent(p.id) + '?v=' + encodeURIComponent(p.rev || '');
        f.appendChild(img);
        f.appendChild(el('figcaption', (p.slot || '') + ': ' + (p.name || '')));
        f.appendChild(button('delete', function () {
          if (!window.confirm('Delete this image?')) return;
          api('DELETE', '/api/admin/users/' + encodeURIComponent(u.id) + '/parts/' + encodeURIComponent(p.id))
            .then(function () { f.remove(); loadUsers(); loadLog(); }, function (e) { msg(e.message); });
        }, 'danger'));
        g.appendChild(f);
      });
    }, fail);
  }
  function loadInvites() {
    api('GET', '/api/admin/invites').then(function (j) {
      var tb = $('#invites tbody'); tb.textContent = '';
      j.invites.forEach(function (i) {
        var tr = el('tr');
        [i.code, i.source, when(i.created), i.uses, i.revoked ? 'revoked' : 'active'].forEach(function (v) { tr.appendChild(el('td', v)); });
        var td = el('td');
        if (!i.revoked) td.appendChild(button('revoke', function () {
          api('DELETE', '/api/admin/invites/' + encodeURIComponent(i.code)).then(function () { loadInvites(); loadLog(); }, function (e) { msg(e.message); });
        }, 'danger'));
        tr.appendChild(td); tb.appendChild(tr);
      });
    }, fail);
  }
  function loadRooms() {
    api('GET', '/api/admin/rooms').then(function (j) {
      var tb = $('#rooms tbody'); tb.textContent = '';
      j.rooms.forEach(function (r) {
        var tr = el('tr');
        var who = r.peers.map(function (p) { return p.name + (p.guest ? ' (guest)' : ''); }).join(', ');
        [r.code, r.host, r.mode, r.state, who, when(r.lastSeen)].forEach(function (v) { tr.appendChild(el('td', v)); });
        var td = el('td');
        td.appendChild(button('close', function () {
          if (!window.confirm('Close room ' + r.code + '?')) return;
          api('DELETE', '/api/admin/rooms/' + encodeURIComponent(r.code)).then(function () { loadRooms(); loadLog(); }, function (e) { msg(e.message); });
        }, 'danger'));
        tr.appendChild(td); tb.appendChild(tr);
      });
    }, fail);
  }
  function loadLog() {
    api('GET', '/api/admin/log').then(function (j) {
      var tb = $('#log tbody'); tb.textContent = '';
      j.log.forEach(function (r) {
        var tr = el('tr');
        [when(r.at), r.action, r.target || '', r.detail || ''].forEach(function (v) { tr.appendChild(el('td', v)); });
        tb.appendChild(tr);
      });
    }, fail);
  }
  function fail(e) { if (e.status === 401) show(false); else msg(e.message); }

  $('#login-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = ev.target;
    api('POST', '/api/admin/login', { name: f.name.value, password: f.password.value }).then(function () {
      f.password.value = ''; $('#login-msg').textContent = ''; show(true);
    }, function (e) { $('#login-msg').textContent = e.message === 'wait' ? 'Too many tries. Wait a while.' : e.message === 'admin_disabled' ? 'Admin is disabled (set ADMIN_PASSWORD).' : e.status === 401 ? 'Wrong name or password.' : 'Sign-in did not work (' + (e.status || 'no answer') + ' ' + e.message + ').'; });
  });
  $('#logout').addEventListener('click', function () { api('POST', '/api/admin/logout').then(function () { show(false); }, function () { show(false); }); });
  $('#img-close').addEventListener('click', function () { $('#images').hidden = true; });
  $('#inv-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var v = ev.target.code.value.trim();
    api('POST', '/api/admin/invites', v ? { code: v } : {}).then(function (j) { ev.target.code.value = ''; msg('Created invite code: ' + j.code, true); loadInvites(); loadLog(); }, function (e) { msg(e.message); });
  });
  api('GET', '/api/admin/me').then(function (j) { show(!!j.admin); }, function (e) { if (e.message === 'admin_disabled') { $('#off').hidden = false; } else show(false); });
})();
