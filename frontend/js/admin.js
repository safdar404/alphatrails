/* TerraFleet backend dashboard: system status, database browser, activity log, API health, configuration. */
(function () {
  'use strict';
  var TF = window.TF, api = null, timer = null, state = { view: 'overview', table: 'plans', offset: 0, filter: { q: '', errors: false } };
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m) { var t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 3000); }
  function ago(iso) { var s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? Math.round(s) + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(iso).toLocaleDateString(); }
  function dur(s) { var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return (d ? d + 'd ' : '') + (h ? h + 'h ' : '') + m + 'm'; }
  function bars(obj, total) {
    var keys = Object.keys(obj || {}); if (!keys.length) return '<p class="empty">Nothing yet.</p>';
    var max = Math.max.apply(null, keys.map(function (k) { return obj[k]; })) || 1;
    return '<div class="bars">' + keys.map(function (k) { return '<div class="bar"><span>' + esc(k.replace(/_/g, ' ')) + '</span><div class="tr"><i style="width:' + (100 * obj[k] / max) + '%"></i></div><b>' + obj[k].toLocaleString() + '</b></div>'; }).join('') + '</div>';
  }
  function err(e) { if (e && e.status === 401) { showLogin(); return; } $('#view').innerHTML = '<div class="card"><p class="empty">' + esc((e && e.message) || 'Could not load data') + '</p></div>'; }

  var TITLES = { overview: ['Overview', 'System status, records and recent activity'], database: ['Database', 'Read-only view of every table (passwords are never shown)'],
    activity: ['Activity log', 'Every change made through the API, newest first'], api: ['API health', 'Live checks against the main endpoints'], settings: ['Configuration', 'Runtime settings and connection details'] };

  /* ---------- views ---------- */
  function overview() {
    var t0 = performance.now();
    return Promise.all([api.adminOverview(), api.adminActivity()]).then(function (r) {
      var o = r[0], act = r[1], ms = Math.round(performance.now() - t0), total = 0;
      Object.keys(o.counts).forEach(function (k) { total += o.counts[k]; });
      var a = o.activity_24h;
      $('#view').innerHTML =
        '<div class="tiles">' +
        '<div class="tile ok"><span>API</span><b>Online</b><small>' + ms + ' ms round trip \u00b7 ' + esc(o.host) + '</small></div>' +
        '<div class="tile ok"><span>Database</span><b>' + esc(o.database.engine === 'postgresql' ? 'PostgreSQL' : o.database.engine) + '</b><small>' + (o.database.engine === 'localStorage' ? 'demo data in this browser' : 'ping ' + o.database.ping_ms + ' ms \u00b7 ' + o.database.tables.length + ' tables') + '</small></div>' +
        '<div class="tile"><span>Records</span><b>' + total.toLocaleString() + '</b><small>across ' + Object.keys(o.counts).length + ' tables</small></div>' +
        '<div class="tile' + (a.errors ? ' bad' : '') + '"><span>Changes, last 24 h</span><b>' + a.changes + '</b><small>' + a.errors + ' failed request' + (a.errors === 1 ? '' : 's') + '</small></div></div>' +
        '<div class="grid2"><div class="card"><h2>Records per table <a href="#database">Browse</a></h2>' + bars(o.counts) + '</div>' +
        '<div class="card"><h2>Changes by area, 24 h</h2>' + bars(a.by_area) + '<h2 style="margin-top:18px">Changes by user, 24 h</h2>' + bars(a.by_user) + '</div></div>' +
        '<div class="card"><h2>Latest activity <a href="#activity">Full log</a></h2>' + activityTable(act.slice(0, 8)) + '</div>';
      $('#conn').className = 'pill'; $('#conn').textContent = api.mode === 'demo' ? 'Demo mode' : 'Live: ' + (o.database.engine === 'postgresql' ? 'PostgreSQL' : o.database.engine);
    });
  }

  function activityTable(rows) {
    if (!rows.length) return '<p class="empty">No changes recorded yet. Every add, edit, delete, dispatch and sign-in appears here.</p>';
    return '<div class="scroll"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Endpoint</th><th>Result</th><th class="num">Time</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td title="' + esc(new Date(r.at).toLocaleString()) + '">' + esc(ago(r.at)) + '</td><td>' + esc(r.user || 'public') + '</td><td><span class="m ' + esc(r.method) + '">' + esc(r.method) + '</span></td><td><code>' + esc(r.path) + '</code></td><td class="s' + String(r.status)[0] + '">' + esc(r.status) + '</td><td class="num">' + esc(r.ms) + ' ms</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function activity() {
    return api.adminActivity().then(function (rows) {
      var f = state.filter, q = f.q.toLowerCase();
      var shown = rows.filter(function (r) { return (!f.errors || r.status >= 400) && (!q || (r.user + ' ' + r.path + ' ' + r.method).toLowerCase().indexOf(q) >= 0); });
      $('#view').innerHTML = '<div class="card"><div class="tools"><input id="aq" type="search" placeholder="Filter by user, endpoint or action" value="' + esc(f.q) + '" aria-label="Filter activity" style="flex:1;max-width:420px">' +
        '<label class="auto"><input type="checkbox" id="aerr"' + (f.errors ? ' checked' : '') + '> Failed only</label><span class="muted small">' + shown.length + ' of ' + rows.length + '</span>' +
        '<button class="btn small" id="acsv">Copy as CSV</button></div>' + activityTable(shown) + '</div>';
      var aq = $('#aq'), t;
      aq.oninput = function () { clearTimeout(t); t = setTimeout(function () { state.filter.q = aq.value; render().then(function () { var n = $('#aq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
      $('#aerr').onchange = function () { state.filter.errors = $('#aerr').checked; render(); };
      $('#acsv').onclick = function () { copyCsv(['at', 'user', 'method', 'path', 'status', 'ms'], shown); };
    });
  }

  function database() {
    return Promise.all([api.adminOverview(), api.adminTable(state.table, state.offset)]).then(function (r) {
      var o = r[0], t = r[1];
      var chips = Object.keys(o.counts).map(function (k) { return '<button class="chip' + (k === state.table ? ' on' : '') + '" data-t="' + esc(k) + '">' + esc(k.replace(/_/g, ' ')) + '<small>' + o.counts[k] + '</small></button>'; }).join('');
      var table = t.rows.length ? '<div class="scroll" style="max-height:60vh"><table><thead><tr>' + t.columns.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        t.rows.map(function (row) { return '<tr>' + t.columns.map(function (c) { var v = row[c]; return '<td' + (typeof v === 'number' ? ' class="num"' : '') + ' title="' + esc(v) + '">' + esc(v == null ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : '<p class="empty">This table is empty.</p>';
      var end = Math.min(t.offset + t.rows.length, t.total);
      $('#view').innerHTML = '<div class="chips">' + chips + '</div><div class="card"><h2>' + esc(t.table.replace(/_/g, ' ')) + ' <span class="muted small">' + t.total + ' rows \u00b7 newest first</span></h2>' +
        '<div class="tools"><button class="btn small" id="tcsv">Copy this page as CSV</button><span class="muted small">Complex values (routes, geometry) are shown as summaries.</span></div>' + table +
        '<div class="pager"><span>' + (t.total ? (t.offset + 1) + '\u2013' + end + ' of ' + t.total : '') + '</span><button class="btn small" id="prev"' + (t.offset ? '' : ' disabled') + '>Previous</button><button class="btn small" id="next"' + (end < t.total ? '' : ' disabled') + '>Next</button></div></div>';
      $$('.chip').forEach(function (c) { c.onclick = function () { state.table = c.dataset.t; state.offset = 0; render(); }; });
      $('#prev').onclick = function () { state.offset = Math.max(0, state.offset - 50); render(); };
      $('#next').onclick = function () { state.offset += 50; render(); };
      $('#tcsv').onclick = function () { copyCsv(t.columns, t.rows); };
    });
  }

  var CHECKS = [['Health', '/api/health', 'Server is up'], ['Public network', '/api/public/network', 'Website figures'], ['Public tracking', '/api/public/track/P-1001', 'Shipment lookup'],
    ['Dashboard stats', '/api/stats', 'Console KPIs (signed in)'], ['Plans', '/api/plans', 'Delivery plans (signed in)'], ['Live tracking', '/api/tracking/snapshot', 'Vehicle positions (signed in)'],
    ['Admin overview', '/api/admin/overview', 'This dashboard (admin)']];
  function apiHealth() {
    $('#view').innerHTML = '<div class="card"><h2>Endpoint checks <span class="muted small">running\u2026</span></h2></div>';
    return Promise.all(CHECKS.map(function (c) { return api.ping(c[1]); })).then(function (res) {
      var ok = res.filter(function (r) { return r.status >= 200 && r.status < 400; }).length;
      $('#view').innerHTML = '<div class="tiles"><div class="tile ' + (ok === res.length ? 'ok' : 'bad') + '"><span>Endpoints passing</span><b>' + ok + ' / ' + res.length + '</b><small>checked ' + new Date().toLocaleTimeString() + '</small></div>' +
        '<div class="tile"><span>Average response</span><b>' + Math.round(res.reduce(function (s, r) { return s + r.ms; }, 0) / res.length) + ' ms</b><small>from this browser</small></div>' +
        '<div class="tile"><span>Realtime</span><b>' + esc(api.realtime === 'poll' ? 'Polling' : api.mode === 'demo' ? 'Simulated' : 'WebSocket') + '</b><small>' + (api.realtime === 'poll' ? 'every 4 s (serverless host)' : 'push updates') + '</small></div>' +
        '<div class="tile"><span>API address</span><b style="font-size:16px;overflow-wrap:anywhere">' + esc(api.base || location.origin) + '</b><small>' + (api.mode === 'demo' ? 'demo mode: no server' : 'live') + '</small></div></div>' +
        '<div class="card"><h2>Endpoint checks <a id="docs2" href="#" target="_blank" rel="noopener">Open interactive docs</a></h2><div class="scroll"><table><thead><tr><th>Check</th><th>Endpoint</th><th>Purpose</th><th>Status</th><th class="num">Response</th></tr></thead><tbody>' +
        CHECKS.map(function (c, i) { var r = res[i], good = r.status >= 200 && r.status < 400; return '<tr><td><b>' + c[0] + '</b></td><td><code>GET ' + c[1] + '</code></td><td>' + c[2] + '</td><td class="' + (good ? 's2' : 's4') + '">' + (r.status || 'no reply') + (good ? ' OK' : '') + '</td><td class="num">' + r.ms + ' ms</td></tr>'; }).join('') +
        '</tbody></table></div></div>';
      var d = $('#docs2'); if (api.mode === 'demo') d.hidden = true; else d.href = (api.base || location.origin) + '/docs';
    });
  }

  function settingsView() {
    return api.adminOverview().then(function (o) {
      var s = o.settings, db = o.database;
      function kv(rows) { return '<dl class="kv">' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>'; }
      $('#view').innerHTML = '<div class="grid2"><div class="card"><h2>Server</h2>' + kv([['Host', esc(o.host)], ['API address', '<code>' + esc(api.base || location.origin) + '</code>'], ['Server time', esc(new Date(o.server_time).toLocaleString())],
          ['Instance uptime', esc(dur(o.instance_uptime_s)) + (o.host.indexOf('serverless') >= 0 ? ' <span class="muted small">(serverless instances restart often)</span>' : '')], ['Python', esc(o.python)]]) + '</div>' +
        '<div class="card"><h2>Database</h2>' + kv([['Engine', esc(db.engine)], ['Host', esc(db.host)], ['Database', esc(db.name)], ['Ping', db.ping_ms + ' ms'], ['Tables', esc(db.tables.join(', '))]]) + '</div></div>' +
        '<div class="card"><h2>Runtime settings</h2>' + kv([['Tracking mode', '<code>' + esc(s.tracking_mode) + '</code>'], ['Demo loop', s.demo_loop ? 'On: finished demo runs restart' : 'Off'], ['Load demo data on first start', s.seed_demo ? 'Yes' : 'No'],
          ['Allowed website origins', esc(s.cors_origins.join(', '))], ['Road routing (OSRM)', s.osrm_routing ? 'Connected' : 'Not connected: straight-line legs'], ['Average speed for ETAs', s.avg_speed_kmh + ' km/h'],
          ['Simulation speed', s.sim_speedup + '\u00d7 real time'], ['Sign-in session length', s.token_minutes ? Math.round(s.token_minutes / 60) + ' hours' : '\u2013']]) +
        '<p class="muted small" style="margin:14px 0 0">These come from environment variables (<code>TRACKING_MODE</code>, <code>DEMO_LOOP</code>, <code>CORS_ORIGINS</code>, <code>OSRM_URL</code>, <code>AVG_SPEED_KMH</code> and others). Change them in the Vercel project under Settings \u2192 Environment Variables, then redeploy.</p></div>';
    });
  }

  function copyCsv(cols, rows) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var csv = [cols.join(',')].concat(rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(','); })).join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(csv).then(function () { toast(rows.length + ' rows copied as CSV'); }, function () { toast('Copy was blocked by the browser'); });
    else toast('Copy is not available in this browser');
  }

  var VIEWS = { overview: overview, database: database, activity: activity, api: apiHealth, settings: settingsView };
  function render() {
    var v = state.view;
    $('#title').textContent = TITLES[v][0]; $('#subtitle').textContent = TITLES[v][1];
    $$('.side nav a').forEach(function (a) { a.classList.toggle('on', a.dataset.v === v); });
    return VIEWS[v]().catch(err);
  }
  function route() { var v = location.hash.slice(1); state.view = VIEWS[v] ? v : 'overview'; render(); }
  function schedule() {
    clearInterval(timer);
    timer = setInterval(function () { if ($('#auto').checked && !document.hidden && (state.view === 'overview' || state.view === 'activity')) render(); }, 15000);
  }

  /* ---------- auth ---------- */
  function showLogin(msg) {
    $('#shell').hidden = true; $('#login').hidden = false;
    $('#lErr').textContent = msg || '';
    $('#lMode').textContent = api.mode === 'demo' ? 'Demo mode: data is stored in this browser.' : 'Connected to ' + (api.base || location.origin);
  }
  function start(session) {
    if (session.permissions.indexOf('manage_users') < 0) { api.logout(); showLogin('This dashboard is for administrators. Your role is ' + session.user.role + '.'); return; }
    $('#login').hidden = true; $('#shell').hidden = false;
    var d = $('#docsLink'); if (api.mode === 'demo') d.hidden = true; else d.href = (api.base || location.origin) + '/docs';
    route(); schedule();
  }

  document.addEventListener('DOMContentLoaded', function () {
    window.addEventListener('hashchange', route);
    $('#refresh').onclick = function () { render().then(function () { toast('Updated'); }); };
    $('#logout').onclick = function () { api.logout(); showLogin(); };
    $('#loginForm').onsubmit = function (e) {
      e.preventDefault();
      var em = $('#lEmail').value.trim(), pw = $('#lPass').value, b = $('#loginForm button');
      if (!em || !pw) { $('#lErr').textContent = 'Enter your email and password.'; return; }
      b.disabled = true;
      api.login(em, pw).then(function (s) { b.disabled = false; $('#lPass').value = ''; start(s); }).catch(function (x) { b.disabled = false; $('#lErr').textContent = x.message; });
    };
    TF.pickApi().then(function (a) { api = a; api.me().then(start).catch(function () { showLogin(); }); });
  });
})();
