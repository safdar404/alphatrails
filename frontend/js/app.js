/* TerraFleet application: views, forms, live updates. */
(function () {
  'use strict';
  var TF = window.TF, M = TF.Map;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmtTime(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function fmtMin(m) { m = Math.round(m || 0); var h = Math.floor(Math.abs(m) / 60), r = Math.abs(m) % 60; return (m < 0 ? '-' : '') + (h ? h + ' h ' : '') + r + ' min'; }
  function stLabel(s) { return ({ en_route: 'En route', idle: 'Idle', delayed: 'Delayed', maintenance: 'Maintenance', active: 'Active', planned: 'Planned', completed: 'Completed', cancelled: 'Cancelled' })[s] || s; }
  function fmtKm(km) { km = +km || 0; return km.toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' km (' + Math.round(km * 0.621371).toLocaleString() + ' mi)'; }
  TF.fmtKm = fmtKm;
  function debounce(fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; }

  var FEED = TF.Activity(80);
  var api, S = { session: null, view: 'dashboard', warehouses: [], drops: [], vehicles: [], hazards: [], closures: [], plans: [], stats: null,
    focusPlan: null, preview: null, layers: {}, tick: {}, lastStats: 0 };

  /* ---------- small UI helpers ---------- */
  var ui = TF.ui = {
    toast: function (msg, err) {
      var t = document.createElement('div'); t.className = 'toast' + (err ? ' error' : ''); t.textContent = msg;
      $('#toasts').appendChild(t); setTimeout(function () { t.remove(); }, err ? 6000 : 3500);
    },
    confirm: function (title, text, okLabel, danger) {
      return new Promise(function (res) {
        $('#modalBody').innerHTML = '<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p><div class="form-acts"><button class="btn" data-r="0">Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" data-r="1">' + esc(okLabel || 'OK') + '</button></div>';
        $('#modal').hidden = false; $('[data-r="1"]', $('#modal')).focus();
        $('#modal').onclick = function (e) { var b = e.target.closest('[data-r]'); if (b || e.target.id === 'modal') { $('#modal').hidden = true; res(b ? b.dataset.r === '1' : false); } };
      });
    },
    hint: function (text, onCancel) {
      var h = $('#pickHint');
      if (!text) { h.hidden = true; return; }
      h.innerHTML = esc(text) + ' <button type="button">Cancel</button>'; h.hidden = false;
      $('button', h).onclick = onCancel;
    },
    err: function (e) {
      if (e && e.status === 401) { logout(true); return; }
      ui.toast((e && e.message) || 'Something went wrong', true);
    }
  };
  function can(p) { return !!(S.session && S.session.permissions.indexOf(p) >= 0); }
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }

  /* ---------- boot / auth ---------- */
  function pickApi() { return TF.pickApi(); }

  function boot() {
    M.init('map');
    setInterval(function () { $('#clock').textContent = new Date().toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);
    pickApi().then(function (a) {
      api = a;
      api.me().then(start).catch(showLogin);
    });
    bindStatic();
  }

  function showLogin() {
    hideApp();
    $('#login').hidden = false;
    $('#loginMode').textContent = api.mode === 'demo' ? 'Demo mode: data is stored in this browser.' : 'Connected to ' + (api.base || location.origin);
    var accts = TF.SEED.users.map(function (u) { return '<button type="button" class="btn small" data-e="' + esc(u.email) + '" data-p="' + esc(u.password) + '">' + esc(u.role[0].toUpperCase() + u.role.slice(1)) + '</button>'; }).join('');
    $('#demoAccounts').innerHTML = api.mode === 'demo' ? '<p>Demo accounts (one click to fill in):</p><div class="row">' + accts + '</div>' : '';
    $('#loginEmail').focus();
  }

  function start(session) {
    S.session = session;
    $('#login').hidden = true;
    ['#topbar', '#rail', '#panel', '#panelToggle', '#mapTools'].forEach(function (s) { $(s).hidden = false; });
    var u = session.user;
    $('#userBtn').textContent = (u.name || u.email).split(' ').map(function (w) { return w[0]; }).join('').slice(0, 2).toUpperCase();
    $('#userInfo').innerHTML = '<b>' + esc(u.name) + '</b><br><span class="muted">' + esc(u.email) + '</span><br><span class="st planned">' + esc(stLabel(u.role)) + '</span> ' + esc(session.organization);
    $('#modeBadge').className = 'badge ' + api.mode; $('#modeBadge').textContent = api.mode === 'demo' ? 'Demo data' : 'Live';
    $('#resetDemo').hidden = api.mode !== 'demo';
    $('#navUsers').hidden = !can('manage_users');
    $('#adminLink').hidden = !can('manage_users');
    $('#navRequests').hidden = !can('edit');
    loadAll().then(function () {
      route();
      fitAll();
      api.startTracking(onTick);
    });
  }

  function hideApp() { ['#topbar', '#rail', '#panel', '#panelToggle', '#mapTools', '#summary'].forEach(function (s) { $(s).hidden = true; }); }

  function logout(expired) {
    if (api) api.logout();
    S.session = null; S.focusPlan = null; S.preview = null;
    M.renderRoutes([]); M.renderVehicles([], function () { return {}; }, function () {});
    if (expired) ui.toast('Your session ended. Please sign in again.', true);
    showLogin();
  }

  /* ---------- data ---------- */
  function loadAll() {
    return Promise.all([api.list('warehouses'), api.list('drop-points'), api.list('vehicles'), api.list('hazards'), api.list('closures'), api.plans(), api.stats()])
      .then(function (r) {
        S.warehouses = r[0]; S.drops = r[1]; S.vehicles = r[2]; S.hazards = r[3]; S.closures = r[4]; S.plans = r[5]; S.stats = r[6];
        drawMap();
      }).catch(ui.err);
  }
  function refresh(parts) {
    var jobs = [];
    parts.forEach(function (p) {
      if (p === 'plans') jobs.push(api.plans().then(function (x) { S.plans = x; }));
      else if (p === 'stats') jobs.push(api.stats().then(function (x) { S.stats = x; }));
      else jobs.push(api.list(p).then(function (x) { S[{ 'drop-points': 'drops' }[p] || p] = x; }));
    });
    return Promise.all(jobs).then(function () { drawMap(); renderView(); }).catch(ui.err);
  }

  function dropState() {
    var st = {};
    S.plans.forEach(function (p) {
      if (p.status !== 'active') return;
      var t = S.tick[p.id], done = (t && t.completed) || (p.route && p.route.completed) || [], legs = (p.route && p.route.legs) || [], prog = t ? t.progress_km : p.progress_km, nextSet = false;
      done.forEach(function (id) { st[id] = 'done'; });
      legs.forEach(function (l) {
        if (l.to_id == null) return;
        if (l.end_km <= prog) st[l.to_id] = 'done';
        else if (!nextSet) { st[l.to_id] = 'next'; nextSet = true; }
        else if (!st[l.to_id]) st[l.to_id] = 'pending';
      });
    });
    return st;
  }

  function vehicleLabel(v) {
    var p = S.plans.filter(function (x) { return x.vehicle_id === v.id && x.status === 'active'; })[0], t = p && S.tick[p.id];
    var eta = t && t.etas && t.etas[0] ? ' \u00b7 ETA ' + fmtTime(t.etas[0].eta) : '';
    if (v.status === 'delayed') return { text: v.code + ' \u00b7 Delayed' + eta, cls: 'amber' };
    if (v.status === 'en_route') return { text: v.code + eta, cls: 'green' };
    if (v.status === 'maintenance') return { text: v.code + ' \u00b7 Maintenance', cls: 'red' };
    return { text: v.code, cls: '' };
  }

  function drawMap() {
    M.renderPlaces(S.warehouses, S.drops, dropState(), onMapClick);
    M.renderHazards(S.hazards, S.closures);
    M.renderVehicles(S.vehicles, vehicleLabel, onMapClick);
    drawRoutes();
  }
  function drawRoutes() {
    var items = [];
    if (S.preview) items.push({ route: S.preview, focus: true, progressKm: 0 });
    S.plans.forEach(function (p) {
      if (p.status !== 'active' && !(S.focusPlan === p.id)) return;
      var t = S.tick[p.id];
      items.push({ route: p.route, focus: !S.preview && S.focusPlan === p.id, progressKm: p.status === 'active' ? (t ? t.progress_km : p.progress_km) : 0 });
    });
    M.renderRoutes(items);
    renderSummary();
  }

  function onTick(msg) {
    if (!S.session || !msg || msg.type !== 'tick') return;
    var statusChanged = false;
    (msg.vehicles || []).forEach(function (u) {
      var v = byId(S.vehicles, u.id);
      if (v) { if (v.status !== u.status) statusChanged = true; v.lat = u.lat; v.lng = u.lng; v.heading = u.heading; v.speed_kmh = u.speed_kmh; v.status = u.status; }
    });
    (msg.plans || []).forEach(function (t) {
      S.tick[t.plan_id] = t;
      var p = byId(S.plans, t.plan_id);
      if (p) { p.progress_km = t.progress_km; if (t.status && p.status !== t.status) { p.status = t.status; statusChanged = true; if (t.status === 'completed' && (S.focusPlan === p.id || S.plans.length <= 12)) ui.toast(p.code + ' completed all deliveries'); } }
    });
    M.renderVehicles(S.vehicles, vehicleLabel, onMapClick);
    liveFeed(msg.at);
    var now = Date.now();
    if (statusChanged || now - S.lastStats > 6000) {
      S.lastStats = now;
      M.renderPlaces(S.warehouses, S.drops, dropState(), onMapClick);
      drawRoutes();
      api.stats().then(function (s) { S.stats = s; if (S.view === 'dashboard' || S.view === 'plans') renderView(true); }).catch(function () {});
    } else {
      drawRoutes();
      if (S.view === 'dashboard' || S.view === 'plans') updateProgressBars();
    }
  }
  function updateProgressBars() {
    $$('[data-progress]').forEach(function (el) {
      var t = S.tick[+el.dataset.progress]; if (!t) return;
      el.querySelector('i').style.width = Math.min(100, t.pct) + '%';
      var lab = $('[data-plabel="' + el.dataset.progress + '"]'); if (lab) lab.textContent = progressText(t);
    });
  }
  function progressText(t) { return Math.round(t.pct) + '% \u00b7 ' + (t.next_stop ? 'next ' + t.next_stop + (t.etas[0] ? ' at ' + fmtTime(t.etas[0].eta) : '') : 'arriving'); }

  /* live activity: departures, deliveries, delays and finished runs, from each tracking update */
  function liveFeed(at) {
    var items = S.vehicles.map(function (v) {
      var p = S.plans.filter(function (x) { return x.vehicle_id === v.id && x.status === 'active'; })[0], t = p && S.tick[p.id];
      if (!p || !t) return { truck: v.code, name: v.name, status: v.status, pct: 0 };
      var wh = byId(S.warehouses, p.warehouse_id), nd = t.etas && t.etas[0] && byId(S.drops, t.etas[0].stop_id);
      return { truck: v.code, name: v.name, plan: p.code, route: p.name, origin: wh ? wh.name : '', status: v.status, pct: t.pct || 0, next: nd ? nd.name : t.next_stop };
    });
    var fresh = FEED.update(items, at);
    var list = $('#dashFeed'); if (list) list.innerHTML = TF.Activity.html(FEED.events(), 25);
    var moving = items.filter(function (i) { return i.plan; }), late = moving.filter(function (i) { return i.status === 'delayed'; });
    var lc = $('#liveCount'); if (lc) lc.textContent = moving.length + ' moving · ' + late.length + ' delayed';
    var tk = $('#liveTicker');
    if (tk && FEED.events().length) {
      var e = fresh.length ? fresh[0] : FEED.events()[0];
      tk.hidden = false;
      tk.innerHTML = '<span class="live-dot"></span><b>LIVE</b><span class="lt-count">' + moving.length + ' trucks on the road</span><span class="lt-sep"></span><span class="lt-ev"><b>' + esc(e.truck) + '</b> ' + esc(e.text) + '</span>';
      tk.dataset.truck = e.truck;
    }
  }
  function focusTruck(code) {
    var v = S.vehicles.filter(function (x) { return x.code === code; })[0]; if (!v) return;
    var p = S.plans.filter(function (x) { return x.vehicle_id === v.id && x.status === 'active'; })[0];
    if (p) focusPlan(p.id); else if (v.lat != null) M.flyTo(v.lat, v.lng, 10);
  }
  document.addEventListener('click', function (e) {
    var el = e.target.closest('#dashFeed li[data-truck], #liveTicker'); if (el && el.dataset.truck) focusTruck(el.dataset.truck);
  });

  function onMapClick(kind, obj) {
    if (kind === 'vehicle') {
      var p = S.plans.filter(function (x) { return x.vehicle_id === obj.id && x.status === 'active'; })[0];
      if (p) focusPlan(p.id); else ui.toast(obj.code + ' ' + obj.name + ' is ' + stLabel(obj.status).toLowerCase());
    } else if (kind === 'warehouse') { location.hash = 'warehouses'; setTimeout(function () { highlight(obj.id); }, 50); }
    else if (kind === 'drop') { location.hash = 'drop-points'; setTimeout(function () { highlight(obj.id); }, 50); }
  }
  function highlight(id) { var el = $('[data-id="' + id + '"]', $('#panel')); if (el) { el.classList.add('sel'); el.scrollIntoView({ block: 'center' }); } }

  function fitAll() {
    var pts = [];
    S.warehouses.forEach(function (w) { pts.push([w.lng, w.lat]); });
    S.drops.forEach(function (d) { pts.push([d.lng, d.lat]); });
    S.vehicles.forEach(function (v) { if (v.lat != null) pts.push([v.lng, v.lat]); });
    // frame the lower 48 states; Alaska and Hawaii are one click away in "Jump to region"
    var lower48 = pts.filter(function (c) { return c[0] > -126 && c[0] < -66 && c[1] > 24 && c[1] < 50; });
    M.fit(lower48.length ? lower48 : pts);
  }

  /* ---------- routing between views ---------- */
  var VIEWS = { dashboard: viewDashboard, plans: viewPlans, warehouses: function () { viewEntity('warehouses'); }, 'drop-points': function () { viewEntity('drop-points'); },
    fleet: function () { viewEntity('vehicles'); }, hazards: viewHazards, users: viewUsers, requests: viewRequests };
  function route() {
    if (!S.session) return;
    var v = location.hash.replace('#', '') || 'dashboard';
    if (!VIEWS[v] || (v === 'users' && !can('manage_users')) || (v === 'requests' && !can('edit'))) v = 'dashboard';
    S.view = v; S.form = null;
    M.stopPick(); M.stopDraw();
    if (v !== 'plans') { S.preview = null; }
    $$('#rail a').forEach(function (a) { a.classList.toggle('on', a.dataset.view === v); });
    setPanel(true);
    renderView();
    drawRoutes();
  }
  function renderView(soft) {
    if (soft && S.form) return; // do not wipe a form being filled in
    VIEWS[S.view]();
  }
  function setPanel(open) {
    document.body.classList.toggle('panel-closed', !open);
    $('#panel').classList.toggle('collapsed', !open); $('#panelToggle').classList.toggle('collapsed', !open);
    $('#panelToggle').innerHTML = open ? '&#8249;' : '&#8250;';
    $('#panelToggle').setAttribute('aria-label', open ? 'Collapse panel' : 'Expand panel');
  }

  /* ---------- dashboard ---------- */
  function viewDashboard() {
    var s = S.stats || {}, by = s.vehicles_by_status || {}, total = s.vehicles || 1;
    var bars = ['en_route', 'delayed', 'idle', 'maintenance'].map(function (k) {
      var n = by[k] || 0;
      return '<div class="bar"><span>' + stLabel(k) + '</span><div class="track"><i style="width:' + (100 * n / total) + '%;background:' + ({ en_route: 'var(--green)', delayed: 'var(--amber)', idle: '#8d9aa7', maintenance: 'var(--red)' })[k] + '"></i></div><b>' + n + '</b></div>';
    }).join('');
    var act = (s.active_plans || []).map(function (t) {
      var p = byId(S.plans, t.plan_id), v = p && byId(S.vehicles, p.vehicle_id); t = S.tick[t.plan_id] || t;
      return '<div class="item" data-plan="' + t.plan_id + '"><div class="item-top"><span class="code">' + esc(t.code) + '</span><b>' + esc(p ? p.name : '') + '</b><span class="st ' + (v ? v.status : 'active') + '">' + esc(v ? v.code : '') + '</span></div>' +
        '<div class="progress" data-progress="' + t.plan_id + '"><i style="width:' + Math.min(100, t.pct) + '%"></i></div><p data-plabel="' + t.plan_id + '">' + esc(progressText(t)) + '</p></div>';
    }).join('') || '<div class="empty">No routes on the road right now.</div>';
    var alerts = (s.alerts || []).slice(0, 12).map(function (a) { return '<div class="alert ' + esc(a.level) + '">' + esc(a.text) + '</div>'; }).join('') || '<div class="empty">No alerts.</div>';
    $('#panel').innerHTML = '<h2>Road operations</h2><p class="sub">' + esc(S.session.organization) + ' \u00b7 ' + (s.plans_active || 0) + ' trucks on US roads</p>' +
      '<div class="kpis">' + kpi(s.plans_active, 'Trucks on the road') + kpi(roadMiles(), 'Road miles in progress') + kpi(s.warehouses, 'City hubs') + kpi(s.drop_points, 'Drop points') +
      kpi(s.hazards, 'Weather and hazard areas', s.hazards) + kpi(s.closures, 'Road closures', s.closures) + '</div>' +
      '<div class="section live"><span class="live-dot"></span>Live activity <span class="sec-note" id="liveCount"></span></div><ul class="feed" id="dashFeed">' + TF.Activity.html(FEED.events(), 25) + '</ul>' +
      '<div class="section">Fleet status</div><div class="bars">' + bars + '</div>' +
      '<div class="section">On the road <a href="#plans">All plans</a></div><div class="list">' + act + '</div>' +
      '<div class="section">Alerts</div><div class="alerts">' + alerts + '</div>';
    $$('[data-plan]', $('#panel')).forEach(function (el) { el.style.cursor = 'pointer'; el.onclick = function () { focusPlan(+el.dataset.plan); }; });
  }
  function roadMiles() {
    var km = S.plans.filter(function (p) { return p.status === 'active'; }).reduce(function (a, p) { return a + (((p.route || {}).metrics || {}).final_km || 0); }, 0);
    return Math.round(km * 0.621371).toLocaleString();
  }
  function kpi(n, label, warn) { return '<div class="kpi' + (warn ? ' alert' : '') + '"><b>' + (n == null ? '\u2013' : n) + '</b><span>' + esc(label) + '</span></div>'; }

  /* ---------- plans ---------- */
  function viewPlans() {
    if (S.form && S.form.type === 'plan') return planForm();
    var q = (S.planQuery || '').toLowerCase();
    var rows = S.plans.filter(function (p) { return !q || (p.code + ' ' + p.name + ' ' + p.status).toLowerCase().indexOf(q) >= 0; });
    var list = rows.map(function (p) {
      var w = byId(S.warehouses, p.warehouse_id), v = byId(S.vehicles, p.vehicle_id), m = (p.route && p.route.metrics) || {}, t = S.tick[p.id];
      var acts = '<button class="btn small" data-a="view">View</button>';
      if (can('dispatch')) {
        if (p.status === 'planned') acts += '<button class="btn small primary" data-a="dispatch">Dispatch</button>';
        if (p.status === 'planned' || p.status === 'active') acts += '<button class="btn small" data-a="reroute">Re-route</button>';
        if (p.status === 'active') acts += '<button class="btn small" data-a="complete">Complete</button><button class="btn small danger" data-a="cancel">Cancel</button>';
        if (p.status === 'planned') acts += '<button class="btn small danger" data-a="cancel">Cancel</button>';
        if (p.status !== 'active') acts += '<button class="btn small danger" data-a="delete">Delete</button>';
      }
      return '<div class="item' + (S.focusPlan === p.id ? ' sel' : '') + '" data-id="' + p.id + '"><div class="item-top"><span class="code">' + esc(p.code) + '</span><b>' + esc(p.name) + '</b><span class="st ' + esc(p.status) + '">' + esc(stLabel(p.status)) + '</span></div>' +
        '<p>' + esc(w ? w.code + ' ' + w.name : 'Warehouse removed') + ' \u00b7 ' + esc(v ? v.code + ' ' + v.name : 'No vehicle') + '</p>' +
        '<p>' + (p.stop_ids || []).length + ' stops \u00b7 ' + fmtKm(m.final_km) + ' by road \u00b7 ' + fmtMin(m.final_min) + (m.extra_km > 0 ? ' \u00b7 <span style="color:var(--green)">diverted +' + m.extra_km + ' km</span>' : '') + '</p>' +
        (p.status === 'active' && t ? '<div class="progress" data-progress="' + p.id + '"><i style="width:' + Math.min(100, t.pct) + '%"></i></div><p data-plabel="' + p.id + '">' + esc(progressText(t)) + '</p>' : '') +
        '<div class="acts">' + acts + '</div></div>';
    }).join('') || '<div class="empty">' + (q ? 'No plans match \u201c' + esc(S.planQuery) + '\u201d.' : 'No delivery plans yet.') + '</div>';
    $('#panel').innerHTML = '<div class="panel-head"><div><h2>Delivery plans</h2><p class="sub">Plan routes from a warehouse to drop points. Routes go around severe weather and road closures automatically.</p></div></div>' +
      '<div class="toolbar"><input id="planSearch" type="search" placeholder="Search plans" value="' + esc(S.planQuery || '') + '" aria-label="Search plans">' +
      (can('dispatch') ? '<button class="btn primary" id="newPlan">New plan</button>' : '') + '</div><div class="list">' + list + '</div>';
    var ps = $('#planSearch');
    ps.oninput = debounce(function () { S.planQuery = ps.value; viewPlans(); var n = $('#planSearch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200);
    if ($('#newPlan')) $('#newPlan').onclick = function () { S.form = { type: 'plan', stops: [] }; S.focusPlan = null; planForm(); };
    $$('.item [data-a]', $('#panel')).forEach(function (b) {
      b.onclick = function () { planAction(+b.closest('.item').dataset.id, b.dataset.a); };
    });
  }

  function planAction(id, a) {
    var p = byId(S.plans, id);
    if (a === 'view') return focusPlan(id);
    var msgs = { cancel: ['Cancel ' + p.code + '?', 'The vehicle stops and the plan is marked cancelled.', 'Cancel plan'],
      delete: ['Delete ' + p.code + '?', 'This removes the plan permanently.', 'Delete'],
      complete: ['Mark ' + p.code + ' complete?', 'Use this when all deliveries are done.', 'Mark complete'] };
    var go = msgs[a] ? ui.confirm(msgs[a][0], msgs[a][1], msgs[a][2], a !== 'complete') : Promise.resolve(true);
    go.then(function (ok) {
      if (!ok) return;
      api.planAction(id, a).then(function () {
        ui.toast({ dispatch: p.code + ' dispatched. Tracking started.', reroute: p.code + ' re-routed with the latest hazards.', complete: p.code + ' completed.', cancel: p.code + ' cancelled.', delete: p.code + ' deleted.' }[a]);
        if (a === 'delete' && S.focusPlan === id) S.focusPlan = null;
        if (a === 'dispatch' || a === 'reroute') S.focusPlan = id;
        return refresh(['plans', 'vehicles', 'stats']);
      }).catch(ui.err);
    });
  }

  function focusPlan(id) {
    S.focusPlan = id; S.preview = null;
    var p = byId(S.plans, id); if (!p) return;
    drawRoutes();
    if (p.route && p.route.final) M.fit(p.route.final);
    if (S.view === 'plans') viewPlans();
  }

  function planForm() {
    var f = S.form, w = f.warehouse_id || (S.warehouses[0] && S.warehouses[0].id);
    var busy = {}; S.plans.forEach(function (p) { if (p.status === 'active' && p.vehicle_id) busy[p.vehicle_id] = p.code; });
    var vopts = '<option value="">No vehicle yet</option>' + S.vehicles.map(function (v) {
      return '<option value="' + v.id + '"' + (+f.vehicle_id === v.id ? ' selected' : '') + (busy[v.id] ? ' disabled' : '') + '>' + esc(v.code + ' ' + v.name + ' (' + v.type + ')' + (busy[v.id] ? ', on ' + busy[v.id] : '')) + '</option>';
    }).join('');
    var dq = (f.dq || '').toLowerCase();
    var checks = S.drops.filter(function (d) { return !dq || (d.code + ' ' + d.name + ' ' + d.address).toLowerCase().indexOf(dq) >= 0; }).map(function (d) {
      return '<label><input type="checkbox" value="' + d.id + '"' + (f.stops.indexOf(d.id) >= 0 ? ' checked' : '') + '> <b>' + esc(d.code) + '</b> ' + esc(d.name) + '<small>' + esc(d.window) + '</small></label>';
    }).join('') || '<p class="muted" style="padding:6px">No drop points match.</p>';
    $('#panel').innerHTML = '<h2>New delivery plan</h2><p class="sub">Choose the start warehouse and the drop points. You can also click drop points on the map.</p>' +
      '<form id="pf" class="form" novalidate>' +
      '<label>Plan name<input id="pName" required maxlength="160" value="' + esc(f.name || '') + '" placeholder="e.g. Gulf Coast afternoon run"></label>' +
      '<div class="grid2"><label>Start warehouse<select id="pWh">' + S.warehouses.map(function (x) { return '<option value="' + x.id + '"' + (x.id === +w ? ' selected' : '') + '>' + esc(x.code + ' ' + x.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>Vehicle<select id="pVeh">' + vopts + '</select></label></div>' +
      '<label>Drop points (' + f.stops.length + ' selected)<input id="pDq" type="search" placeholder="Filter drop points" value="' + esc(f.dq || '') + '"></label><div class="checks" id="pChecks">' + checks + '</div>' +
      '<label class="inline"><input type="checkbox" id="pOpt"' + (f.optimize === false ? '' : ' checked') + '> Optimise stop order (shortest route)</label>' +
      '<label>Notes<textarea id="pNotes" maxlength="2000">' + esc(f.notes || '') + '</textarea></label>' +
      '<p class="form-error" id="pErr"></p>' +
      '<div class="form-acts"><button class="btn" type="button" id="pPrev">Preview route</button><button class="btn primary" type="submit">Save plan</button><button class="btn" type="button" id="pCancel">Back</button></div></form>';
    function sync() {
      f.name = $('#pName').value; f.warehouse_id = +$('#pWh').value; f.vehicle_id = $('#pVeh').value; f.optimize = $('#pOpt').checked; f.notes = $('#pNotes').value;
    }
    $('#pChecks').onchange = function (e) {
      var id = +e.target.value; if (!id) return;
      if (e.target.checked) { if (f.stops.indexOf(id) < 0) f.stops.push(id); } else f.stops = f.stops.filter(function (x) { return x !== id; });
      $('#pChecks').previousElementSibling.firstChild.textContent = 'Drop points (' + f.stops.length + ' selected)';
      S.preview = null; drawRoutes();
    };
    $('#pDq').oninput = debounce(function () { sync(); f.dq = $('#pDq').value; planForm(); var n = $('#pDq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200);
    ['pName', 'pWh', 'pVeh', 'pOpt', 'pNotes'].forEach(function (i) { $('#' + i).onchange = function () { sync(); if (i === 'pWh' || i === 'pOpt') { S.preview = null; drawRoutes(); } }; });
    $('#pCancel').onclick = function () { S.form = null; S.preview = null; drawRoutes(); viewPlans(); };
    $('#pPrev').onclick = function () {
      sync(); $('#pErr').textContent = '';
      if (!f.stops.length) { $('#pErr').textContent = 'Choose at least one drop point.'; return; }
      api.preview({ warehouse_id: f.warehouse_id, stop_ids: f.stops, optimize: f.optimize !== false }).then(function (r) {
        S.preview = r; S.focusPlan = null; drawRoutes(); M.fit(r.final);
      }).catch(function (e) { $('#pErr').textContent = e.message; });
    };
    $('#pf').onsubmit = function (e) {
      e.preventDefault(); sync(); $('#pErr').textContent = '';
      if (!f.name.trim()) { $('#pErr').textContent = 'Give the plan a name.'; $('#pName').focus(); return; }
      if (!f.stops.length) { $('#pErr').textContent = 'Choose at least one drop point.'; return; }
      var btn = $('button[type=submit]', $('#pf')); btn.disabled = true;
      api.createPlan({ name: f.name.trim(), warehouse_id: f.warehouse_id, vehicle_id: f.vehicle_id ? +f.vehicle_id : null, stop_ids: f.stops, optimize: f.optimize !== false, notes: f.notes || '' })
        .then(function (p) { ui.toast(p.code + ' saved. Dispatch it when the vehicle is ready.'); S.form = null; S.preview = null; S.focusPlan = p.id; return refresh(['plans', 'stats']).then(function () { focusPlan(p.id); }); })
        .catch(function (err) { btn.disabled = false; $('#pErr').textContent = err.message; });
    };
  }
  // clicking a drop point on the map while building a plan toggles it
  var baseClick = onMapClick;
  onMapClick = function (kind, obj) {
    if (S.view === 'plans' && S.form && S.form.type === 'plan' && kind === 'drop') {
      var f = S.form, i = f.stops.indexOf(obj.id);
      if (i >= 0) f.stops.splice(i, 1); else f.stops.push(obj.id);
      S.preview = null; drawRoutes(); planForm(); return;
    }
    baseClick(kind, obj);
  };

  function renderSummary() {
    var box = $('#summary'), r = S.preview, p = null;
    if (!r && S.focusPlan) { p = byId(S.plans, S.focusPlan); r = p && p.route; }
    if (!r || !S.session) { box.hidden = true; return; }
    var m = r.metrics || {}, t = p && S.tick[p.id], prog = p ? (t ? t.progress_km : p.progress_km) : 0, done = (r.completed || []);
    var title = p ? esc(p.code) + ' \u00b7 ' + esc(p.name) : 'Route preview';
    var wh = byId(S.warehouses, p ? p.warehouse_id : (S.form && S.form.warehouse_id));
    var nextSet = false;
    var stops = (r.legs || []).map(function (l) {
      var cls = '', eta = '';
      if (l.to_id == null) return '';
      if (done.indexOf(l.to_id) >= 0 || (p && p.status === 'active' && l.end_km <= prog) || (p && p.status === 'completed')) { cls = 'done'; eta = 'Delivered'; }
      else if (p && p.status === 'active' && !nextSet) { cls = 'next'; nextSet = true; }
      if (!eta && p && p.status === 'active' && t) { var e = (t.etas || []).filter(function (x) { return x.stop_id === l.to_id; })[0]; eta = e ? fmtTime(e.eta) : ''; }
      if (!eta) eta = fmtKm(l.km);
      var d = byId(S.drops, l.to_id);
      return '<div class="' + cls + '"><i></i>' + esc(l.to) + ' ' + esc(d ? d.name : '') + '<span>' + esc(eta) + '</span></div>';
    }).join('');
    box.innerHTML = '<h3><span>' + title + '</span><button class="x" aria-label="Close summary">&times;</button></h3>' +
      '<div class="row"><span class="sw"></span>Planned road route<b>' + fmtKm(m.planned_km) + ' \u00b7 ' + fmtMin(m.planned_min) + '</b></div>' +
      '<div class="row"><span class="sw div"></span>With road detours<b>' + fmtKm(m.final_km) + ' \u00b7 ' + fmtMin(m.final_min) + '</b></div>' +
      ((r.blocked || []).length ? '<div class="row"><span class="sw blk"></span>Blocked: ' + esc(r.blocked.map(function (b) { return b.by; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ')) + '</div>' : '') +
      ((r.caution || []).length ? '<div class="row"><span class="sw cau"></span>Caution: ' + esc(r.caution.map(function (b) { return b.hazard; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ')) + '</div>' : '') +
      (r.road_network ? '' : '<p class="muted" style="font-size:11.5px;margin:4px 0 0">Distances are straight-line legs. Connect OSRM on the server for road routing.</p>') +
      '<hr><b style="font-size:13px">Delivery plan</b><div class="stops" style="margin-top:6px">' + (wh ? '<div class="done"><i style="background:#fff"></i>' + esc(wh.code + ' ' + wh.name) + '<span>Start</span></div>' : '') + stops + '</div>' +
      (r.warnings || []).map(function (w) { return '<p class="warn">' + esc(w) + '</p>'; }).join('');
    box.hidden = false;
    $('.x', box).onclick = function () { S.preview = null; S.focusPlan = null; drawRoutes(); if (S.view === 'plans' && !S.form) viewPlans(); };
  }

  /* ---------- warehouses, drop points, vehicles ---------- */
  var ENT = {
    warehouses: { title: 'Warehouses', one: 'warehouse', key: 'warehouses', sub: 'Route origins. Click a row to zoom, or add a new site by picking it on the map.',
      fields: [['code', 'Code', 'text', true], ['name', 'Name', 'text', true], ['address', 'Address', 'text'], ['capacity', 'Capacity (pallets)', 'number'], ['contact', 'Contact phone', 'text']], geo: true,
      line: function (w) { return esc(w.address) + (w.capacity ? ' \u00b7 ' + w.capacity + ' pallets' : ''); } },
    'drop-points': { title: 'Drop points', one: 'drop point', key: 'drops', sub: 'Delivery locations. The pin colour shows status on active routes: green delivered, amber next, grey pending.',
      fields: [['code', 'Code', 'text', true], ['name', 'Name', 'text', true], ['address', 'Address', 'text'], ['window', 'Delivery window', 'text']], geo: true,
      line: function (d) { return esc(d.address) + (d.window ? ' \u00b7 window ' + esc(d.window) : ''); } },
    vehicles: { title: 'Fleet', one: 'vehicle', key: 'vehicles', sub: 'Vehicles and their live status. Click a moving vehicle on the map to see its route.',
      fields: [['code', 'Code', 'text', true], ['name', 'Name', 'text', true], ['type', 'Type', 'select', false, ['Truck', 'Van', 'Pickup', 'Trailer', 'Bike']], ['plate', 'Registration', 'text'],
        ['capacity_kg', 'Capacity (kg)', 'number'], ['warehouse_id', 'Home warehouse', 'wh'], ['status', 'Status', 'select', false, ['idle', 'en_route', 'delayed', 'maintenance']]],
      line: function (v) { var w = byId(S.warehouses, v.warehouse_id); return esc(v.type) + ' \u00b7 ' + esc(v.plate || 'no plate') + ' \u00b7 ' + (v.capacity_kg || 0).toLocaleString() + ' kg' + (w ? ' \u00b7 ' + esc(w.code) : '') + (v.speed_kmh ? ' \u00b7 ' + Math.round(v.speed_kmh) + ' km/h' : ''); } }
  };

  function viewEntity(ent) {
    if (S.form && S.form.ent === ent) return entityForm(ent);
    var cfg = ENT[ent], q = (S.q && S.q[ent]) || '', ql = q.toLowerCase(), rows = S[cfg.key].filter(function (r) {
      return !ql || ['code', 'name', 'address', 'plate', 'type'].some(function (k) { return String(r[k] || '').toLowerCase().indexOf(ql) >= 0; });
    });
    var list = rows.map(function (r) {
      return '<div class="item" data-id="' + r.id + '"><div class="item-top"><span class="code">' + esc(r.code) + '</span><b>' + esc(r.name) + '</b>' + (r.status ? '<span class="st ' + esc(r.status) + '">' + esc(stLabel(r.status)) + '</span>' : '') + '</div><p>' + cfg.line(r) + '</p>' +
        '<div class="acts"><button class="btn small" data-a="zoom">Zoom to</button>' + (can('edit') ? '<button class="btn small" data-a="edit">Edit</button><button class="btn small danger" data-a="delete">Delete</button>' : '') + '</div></div>';
    }).join('') || '<div class="empty">' + (q ? 'No ' + cfg.title.toLowerCase() + ' match \u201c' + esc(q) + '\u201d.' : 'Nothing here yet.') + '</div>';
    $('#panel').innerHTML = '<h2>' + cfg.title + '</h2><p class="sub">' + cfg.sub + '</p>' +
      '<div class="toolbar"><input id="eq" type="search" placeholder="Search ' + cfg.title.toLowerCase() + '" value="' + esc(q) + '" aria-label="Search">' + (can('edit') ? '<button class="btn primary" id="eAdd">Add</button>' : '') + '</div>' +
      '<p class="muted" style="font-size:12px;margin:-4px 0 10px">' + rows.length + ' of ' + S[cfg.key].length + ' shown</p><div class="list">' + list + '</div>';
    var inp = $('#eq');
    inp.oninput = debounce(function () { S.q = S.q || {}; S.q[ent] = inp.value; viewEntity(ent); var n = $('#eq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200);
    if ($('#eAdd')) $('#eAdd').onclick = function () { S.form = { ent: ent, data: {} }; entityForm(ent); };
    $$('.item', $('#panel')).forEach(function (el) {
      var r = byId(S[cfg.key], +el.dataset.id);
      el.onclick = function (e) {
        var a = e.target.closest('[data-a]'); a = a ? a.dataset.a : 'zoom';
        if (a === 'zoom') { if (r.lat != null) M.flyTo(r.lat, r.lng, 13); else ui.toast('This vehicle has no position yet'); }
        else if (a === 'edit') { S.form = { ent: ent, data: JSON.parse(JSON.stringify(r)), id: r.id }; entityForm(ent); }
        else if (a === 'delete') ui.confirm('Delete ' + r.code + '?', 'This removes the ' + cfg.one + ' permanently.', 'Delete', true).then(function (ok) {
          if (ok) api.remove(ent, r.id).then(function () { ui.toast(r.code + ' deleted'); return refresh([ent, 'stats']); }).catch(ui.err);
        });
      };
    });
  }

  function entityForm(ent) {
    var cfg = ENT[ent], f = S.form, d = f.data;
    var inputs = cfg.fields.map(function (fd) {
      var k = fd[0], v = d[k] == null ? '' : d[k], id = 'f_' + k;
      if (fd[2] === 'select') return '<label>' + fd[1] + '<select id="' + id + '">' + fd[4].map(function (o) { return '<option value="' + o + '"' + (String(v || fd[4][0]) === o ? ' selected' : '') + '>' + esc(stLabel(o)) + '</option>'; }).join('') + '</select></label>';
      if (fd[2] === 'wh') return '<label>' + fd[1] + '<select id="' + id + '"><option value="">None</option>' + S.warehouses.map(function (w) { return '<option value="' + w.id + '"' + (+v === w.id ? ' selected' : '') + '>' + esc(w.code + ' ' + w.name) + '</option>'; }).join('') + '</select></label>';
      return '<label>' + fd[1] + (fd[3] ? ' *' : '') + '<input id="' + id + '" type="' + fd[2] + '" value="' + esc(v) + '"' + (fd[3] ? ' required' : '') + (fd[2] === 'number' ? ' min="0" step="1"' : '') + '></label>';
    }).join('');
    var geo = cfg.geo ? '<div class="grid2"><label>Latitude *<input id="f_lat" type="number" step="any" value="' + esc(d.lat == null ? '' : d.lat) + '"></label><label>Longitude *<input id="f_lng" type="number" step="any" value="' + esc(d.lng == null ? '' : d.lng) + '"></label></div>' +
      '<button class="btn" type="button" id="fPick">Pick location on map</button>' : '';
    $('#panel').innerHTML = '<h2>' + (f.id ? 'Edit ' + esc(d.code) : 'Add ' + cfg.one) + '</h2><p class="sub">Fields marked * are required.</p><form id="ef" class="form" novalidate>' + inputs + geo +
      '<p class="form-error" id="fErr"></p><div class="form-acts"><button class="btn primary" type="submit">' + (f.id ? 'Save changes' : 'Add ' + cfg.one) + '</button><button class="btn" type="button" id="fCancel">Cancel</button></div></form>';
    function read() {
      var o = {};
      cfg.fields.forEach(function (fd) { var el = $('#f_' + fd[0]); o[fd[0]] = fd[2] === 'number' ? (el.value === '' ? 0 : +el.value) : fd[2] === 'wh' ? (el.value ? +el.value : null) : el.value.trim(); });
      if (cfg.geo) { o.lat = $('#f_lat').value === '' ? null : +$('#f_lat').value; o.lng = $('#f_lng').value === '' ? null : +$('#f_lng').value; }
      return o;
    }
    if (cfg.geo) {
      M.draftMarker(d.lat, d.lng);
      ['f_lat', 'f_lng'].forEach(function (i) { $('#' + i).oninput = function () { M.draftMarker(+$('#f_lat').value, +$('#f_lng').value); }; });
      $('#fPick').onclick = function () {
        M.pick('Click the map to place this ' + cfg.one, function (latlng) {
          $('#f_lat').value = latlng.lat.toFixed(6); $('#f_lng').value = latlng.lng.toFixed(6); M.draftMarker(latlng.lat, latlng.lng);
        });
      };
    }
    $('#fCancel').onclick = function () { S.form = null; M.stopPick(); M.clearDraft(); viewEntity(ent); };
    $('#ef').onsubmit = function (e) {
      e.preventDefault(); var o = read(), err = $('#fErr'); err.textContent = '';
      var missing = cfg.fields.filter(function (fd) { return fd[3] && !o[fd[0]]; }).map(function (fd) { return fd[1]; });
      if (missing.length) { err.textContent = 'Please fill in: ' + missing.join(', ') + '.'; return; }
      if (cfg.geo && (o.lat == null || o.lng == null || o.lat < -90 || o.lat > 90 || o.lng < -180 || o.lng > 180)) { err.textContent = 'Set a valid location: type the coordinates or pick it on the map.'; return; }
      var btn = $('button[type=submit]', $('#ef')); btn.disabled = true;
      (f.id ? api.update(ent, f.id, o) : api.create(ent, o)).then(function (r) {
        ui.toast((r.code || r.name) + (f.id ? ' updated' : ' added'));
        S.form = null; M.stopPick(); M.clearDraft();
        return refresh([ent, 'stats']).then(function () { if (r.lat != null) M.flyTo(r.lat, r.lng, 11); });
      }).catch(function (x) { btn.disabled = false; if (x.status === 401) return ui.err(x); err.textContent = x.message; });
    };
  }

  /* ---------- hazards & closures ---------- */
  function viewHazards() {
    if (S.form && S.form.type === 'hazard') return hazardForm();
    if (S.form && S.form.type === 'closure') return closureForm();
    var hz = S.hazards.map(function (h) {
      return '<div class="item" data-h="' + h.id + '"><div class="item-top"><b>' + esc(h.name) + '</b><span class="st ' + esc(h.severity) + '">' + esc(h.severity) + '</span></div><p>' + esc(h.kind) + (h.detail ? ' \u00b7 ' + esc(h.detail) : '') + (h.movement ? ' \u00b7 moving ' + esc(h.movement) : '') + (h.active ? '' : ' \u00b7 inactive') + '</p>' +
        '<div class="acts"><button class="btn small" data-a="zoom">Zoom to</button>' + (can('edit') ? '<button class="btn small" data-a="edit">Edit</button><button class="btn small danger" data-a="delete">Delete</button>' : '') + '</div></div>';
    }).join('') || '<div class="empty">No weather or hazard areas.</div>';
    var cl = S.closures.map(function (c) {
      return '<div class="item" data-c="' + c.id + '"><div class="item-top"><b>' + esc(c.name) + '</b><span class="st high">closed</span></div><p>' + esc(c.reason) + ' \u00b7 ' + esc(c.radius_km) + ' km radius' + (c.active ? '' : ' \u00b7 inactive') + '</p>' +
        '<div class="acts"><button class="btn small" data-a="zoom">Zoom to</button>' + (can('edit') ? '<button class="btn small" data-a="edit">Edit</button><button class="btn small danger" data-a="delete">Delete</button>' : '') + '</div></div>';
    }).join('') || '<div class="empty">No road closures.</div>';
    $('#panel').innerHTML = '<h2>Weather and hazards</h2><p class="sub">High-severity areas and road closures block routes, so planned and active routes divert around them. Medium and low areas are marked as caution.</p>' +
      (can('edit') ? '<div class="toolbar"><button class="btn primary" id="addHz">Draw hazard area</button><button class="btn" id="addCl">Add road closure</button></div>' : '') +
      '<div class="section">Areas (' + S.hazards.length + ')</div><div class="list">' + hz + '</div><div class="section">Road closures (' + S.closures.length + ')</div><div class="list">' + cl + '</div>';
    if ($('#addHz')) { $('#addHz').onclick = function () { S.form = { type: 'hazard', data: { kind: 'storm', severity: 'high', active: true }, pts: [] }; hazardForm(); };
      $('#addCl').onclick = function () { S.form = { type: 'closure', data: { radius_km: 5, active: true } }; closureForm(); }; }
    $$('.item', $('#panel')).forEach(function (el) {
      el.onclick = function (e) {
        var a = e.target.closest('[data-a]'); a = a ? a.dataset.a : 'zoom';
        if (el.dataset.h) {
          var h = byId(S.hazards, +el.dataset.h);
          if (a === 'zoom') M.fit(h.geometry.coordinates[0]);
          else if (a === 'edit') { S.form = { type: 'hazard', id: h.id, data: JSON.parse(JSON.stringify(h)), pts: h.geometry.coordinates[0].slice(0, -1) }; hazardForm(); }
          else if (a === 'delete') delItem('hazards', h.id, h.name);
        } else {
          var c = byId(S.closures, +el.dataset.c);
          if (a === 'zoom') M.flyTo(c.lat, c.lng, 11);
          else if (a === 'edit') { S.form = { type: 'closure', id: c.id, data: JSON.parse(JSON.stringify(c)) }; closureForm(); }
          else if (a === 'delete') delItem('closures', c.id, c.name);
        }
      };
    });
  }
  function delItem(ent, id, name) {
    ui.confirm('Delete ' + name + '?', 'Routes are re-planned without it.', 'Delete', true).then(function (ok) {
      if (ok) api.remove(ent, id).then(function () { ui.toast(name + ' deleted. Routes updated.'); return refresh([ent, 'plans', 'stats']); }).catch(ui.err);
    });
  }
  function opt(list, v) { return list.map(function (o) { return '<option value="' + o + '"' + (o === v ? ' selected' : '') + '>' + o[0].toUpperCase() + o.slice(1) + '</option>'; }).join(''); }
  function hazardForm() {
    var f = S.form, d = f.data;
    $('#panel').innerHTML = '<h2>' + (f.id ? 'Edit hazard area' : 'Draw hazard area') + '</h2><p class="sub">Click the map to add corners of the area (at least 3). Severity high blocks routes.</p><form id="hf" class="form" novalidate>' +
      '<label>Name *<input id="hName" maxlength="120" value="' + esc(d.name || '') + '" placeholder="e.g. Severe Storm"></label>' +
      '<div class="grid2"><label>Type<select id="hKind">' + opt(['storm', 'snow', 'rain', 'wind', 'flood', 'fire'], d.kind) + '</select></label><label>Severity<select id="hSev">' + opt(['high', 'medium', 'low'], d.severity) + '</select></label></div>' +
      '<div class="grid2"><label>Details<input id="hDet" maxlength="200" value="' + esc(d.detail || '') + '" placeholder="e.g. Wind 70-100 km/h"></label><label>Movement<input id="hMov" maxlength="60" value="' + esc(d.movement || '') + '" placeholder="e.g. NE 45 km/h"></label></div>' +
      '<label class="inline"><input type="checkbox" id="hAct"' + (d.active !== false ? ' checked' : '') + '> Active</label>' +
      '<p class="muted" id="hPts" style="margin:0"></p><div class="form-acts"><button class="btn small" type="button" id="hUndo">Undo last point</button><button class="btn small" type="button" id="hClear">Clear points</button></div>' +
      '<p class="form-error" id="hErr"></p><div class="form-acts"><button class="btn primary" type="submit">Save area</button><button class="btn" type="button" id="hCancel">Cancel</button></div></form>';
    M.draw(f.pts, function (pts) { f.pts = pts; $('#hPts').textContent = pts.length + ' point' + (pts.length === 1 ? '' : 's') + ' placed' + (pts.length < 3 ? ' \u2013 click the map to add more' : ''); });
    $('#hUndo').onclick = function () { M.undoDraw(); };
    $('#hClear').onclick = function () { M.draw([], function (pts) { f.pts = pts; $('#hPts').textContent = pts.length + ' points placed'; }); };
    $('#hCancel').onclick = function () { S.form = null; M.stopDraw(); viewHazards(); };
    $('#hf').onsubmit = function (e) {
      e.preventDefault(); var err = $('#hErr'); err.textContent = '';
      var o = { name: $('#hName').value.trim(), kind: $('#hKind').value, severity: $('#hSev').value, detail: $('#hDet').value.trim(), movement: $('#hMov').value.trim(), active: $('#hAct').checked, coordinates: f.pts };
      if (!o.name) { err.textContent = 'Give the area a name.'; return; }
      if (f.pts.length < 3) { err.textContent = 'Place at least 3 points on the map.'; return; }
      (f.id ? api.update('hazards', f.id, o) : api.create('hazards', o)).then(function () {
        ui.toast(o.name + ' saved. Open routes were re-planned.'); S.form = null; M.stopDraw(); return refresh(['hazards', 'plans', 'stats']);
      }).catch(function (x) { if (x.status === 401) return ui.err(x); err.textContent = x.message; });
    };
  }
  function closureForm() {
    var f = S.form, d = f.data;
    $('#panel').innerHTML = '<h2>' + (f.id ? 'Edit road closure' : 'Add road closure') + '</h2><p class="sub">Routes avoid a circle of this radius around the closure.</p><form id="cf" class="form" novalidate>' +
      '<label>Name *<input id="cName" maxlength="120" value="' + esc(d.name || '') + '" placeholder="e.g. I-10 Landslide"></label>' +
      '<label>Reason<input id="cReason" maxlength="200" value="' + esc(d.reason || '') + '"></label>' +
      '<div class="grid2"><label>Latitude *<input id="cLat" type="number" step="any" value="' + esc(d.lat == null ? '' : d.lat) + '"></label><label>Longitude *<input id="cLng" type="number" step="any" value="' + esc(d.lng == null ? '' : d.lng) + '"></label></div>' +
      '<button class="btn" type="button" id="cPick">Pick location on map</button>' +
      '<label>Radius (km)<input id="cRad" type="number" min="0.5" max="200" step="0.5" value="' + esc(d.radius_km) + '"></label>' +
      '<label class="inline"><input type="checkbox" id="cAct"' + (d.active !== false ? ' checked' : '') + '> Active</label>' +
      '<p class="form-error" id="cErr"></p><div class="form-acts"><button class="btn primary" type="submit">Save closure</button><button class="btn" type="button" id="cCancel">Cancel</button></div></form>';
    M.draftMarker(d.lat, d.lng);
    $('#cPick').onclick = function () { M.pick('Click the map where the road is closed', function (p) { $('#cLat').value = p.lat.toFixed(6); $('#cLng').value = p.lng.toFixed(6); M.draftMarker(p.lat, p.lng); }); };
    $('#cCancel').onclick = function () { S.form = null; M.stopPick(); M.clearDraft(); viewHazards(); };
    $('#cf').onsubmit = function (e) {
      e.preventDefault(); var err = $('#cErr'); err.textContent = '';
      var o = { name: $('#cName').value.trim(), reason: $('#cReason').value.trim(), lat: +$('#cLat').value, lng: +$('#cLng').value, radius_km: +$('#cRad').value, active: $('#cAct').checked };
      if (!o.name) { err.textContent = 'Give the closure a name.'; return; }
      if ($('#cLat').value === '' || $('#cLng').value === '' || Math.abs(o.lat) > 90 || Math.abs(o.lng) > 180) { err.textContent = 'Set a valid location.'; return; }
      if (!(o.radius_km > 0 && o.radius_km <= 200)) { err.textContent = 'Radius must be between 0.5 and 200 km.'; return; }
      (f.id ? api.update('closures', f.id, o) : api.create('closures', o)).then(function () {
        ui.toast(o.name + ' saved. Open routes were re-planned.'); S.form = null; M.stopPick(); M.clearDraft(); return refresh(['closures', 'plans', 'stats']);
      }).catch(function (x) { if (x.status === 401) return ui.err(x); err.textContent = x.message; });
    };
  }

  /* ---------- users & roles ---------- */
  function viewUsers() {
    $('#panel').innerHTML = '<h2>Users and roles</h2><p class="sub">Loading\u2026</p>';
    api.users().then(function (users) {
      if (S.view !== 'users') return;
      var me = S.session.user.id;
      var list = users.map(function (u) {
        return '<div class="item" data-u="' + u.id + '"><div class="item-top"><b>' + esc(u.name) + '</b>' + (u.id === me ? '<span class="st planned">You</span>' : '') + '<span class="st ' + (u.active ? 'active' : 'cancelled') + '">' + (u.active ? 'Active' : 'Disabled') + '</span></div><p>' + esc(u.email) + '</p>' +
          '<div class="acts"><select data-a="role" aria-label="Role" style="width:auto;min-height:30px;padding:2px 8px;font-size:13px"' + (u.id === me ? ' disabled' : '') + '>' + opt(['admin', 'dispatcher', 'viewer'], u.role) + '</select>' +
          (u.id === me ? '' : '<button class="btn small" data-a="toggle">' + (u.active ? 'Disable' : 'Enable') + '</button><button class="btn small danger" data-a="delete">Delete</button>') + '</div></div>';
      }).join('');
      var perm = [['view', 'View map and data'], ['edit', 'Edit places, fleet, hazards'], ['dispatch', 'Plan and dispatch routes'], ['manage_users', 'Manage users']];
      var table = '<table class="perm"><thead><tr><th>Permission</th><th>Admin</th><th>Dispatcher</th><th>Viewer</th></tr></thead><tbody>' + perm.map(function (p) {
        return '<tr><td>' + p[1] + '</td>' + ['admin', 'dispatcher', 'viewer'].map(function (r) { return TF.PERMS[r].indexOf(p[0]) >= 0 ? '<td class="yes">Yes</td>' : '<td class="no">No</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table>';
      $('#panel').innerHTML = '<h2>Users and roles</h2><p class="sub">' + esc(S.session.organization) + ' \u00b7 ' + users.length + ' users</p>' +
        '<div class="list">' + list + '</div><div class="section">Add a user</div>' +
        '<form id="uf" class="form" novalidate><div class="grid2"><label>Name<input id="uName" maxlength="120"></label><label>Role<select id="uRole">' + opt(['viewer', 'dispatcher', 'admin'], 'viewer') + '</select></label></div>' +
        '<label>Email<input id="uEmail" type="email"></label><label>Temporary password (8+ characters)<input id="uPass" type="password" autocomplete="new-password"></label>' +
        '<p class="form-error" id="uErr"></p><button class="btn primary" type="submit">Add user</button></form>' +
        '<div class="section">What each role can do</div>' + table;
      $$('.item', $('#panel')).forEach(function (el) {
        var u = byId(users, +el.dataset.u);
        var sel = $('[data-a=role]', el);
        sel.onchange = function () { api.updateUser(u.id, { role: sel.value }).then(function () { ui.toast(u.name + ' is now ' + sel.value); viewUsers(); }).catch(function (e) { ui.err(e); viewUsers(); }); };
        var t = $('[data-a=toggle]', el); if (t) t.onclick = function () { api.updateUser(u.id, { active: !u.active }).then(function () { ui.toast(u.name + (u.active ? ' disabled' : ' enabled')); viewUsers(); }).catch(ui.err); };
        var d = $('[data-a=delete]', el); if (d) d.onclick = function () {
          ui.confirm('Delete ' + u.name + '?', 'They will no longer be able to sign in.', 'Delete', true).then(function (ok) { if (ok) api.deleteUser(u.id).then(function () { ui.toast(u.name + ' deleted'); viewUsers(); }).catch(ui.err); });
        };
      });
      $('#uf').onsubmit = function (e) {
        e.preventDefault(); var err = $('#uErr'); err.textContent = '';
        var o = { name: $('#uName').value.trim(), email: $('#uEmail').value.trim(), role: $('#uRole').value, password: $('#uPass').value };
        if (!o.name || !o.email) { err.textContent = 'Name and email are required.'; return; }
        if (o.password.length < 8) { err.textContent = 'The password needs at least 8 characters.'; return; }
        api.createUser(o).then(function () { ui.toast(o.name + ' added'); viewUsers(); }).catch(function (x) { err.textContent = x.message; });
      };
    }).catch(ui.err);
  }

  /* ---------- website requests ---------- */
  function viewRequests() {
    $('#panel').innerHTML = '<h2>Website requests</h2><p class="sub">Loading\u2026</p>';
    api.inquiries().then(function (items) {
      if (S.view !== 'requests') return;
      var f = S.reqFilter || 'open';
      var rows = items.filter(function (i) { return f === 'all' || (f === 'open' ? i.status !== 'closed' : i.status === f); });
      var list = rows.map(function (i) {
        var d = i.details || {}, est = i.kind === 'quote' && d.from ? esc(d.from + ' \u2192 ' + d.to + ' \u00b7 ' + d.mode + ' \u00b7 ' + (d.weight_kg || 0).toLocaleString() + ' kg \u00b7 est. US$' + (d.indicative_usd || 0).toLocaleString()) : '';
        return '<div class="item" data-q="' + i.id + '"><div class="item-top"><span class="code">' + (i.kind === 'quote' ? 'Quote' : 'Contact') + '</span><b>' + esc(i.name) + '</b><span class="st ' + (i.status === 'new' ? 'delayed' : i.status === 'contacted' ? 'active' : 'completed') + '">' + esc(i.status) + '</span></div>' +
          '<p>' + esc(i.email) + (i.company ? ' \u00b7 ' + esc(i.company) : '') + ' \u00b7 ' + esc(new Date(i.created_at).toLocaleString()) + '</p>' + (est ? '<p>' + est + '</p>' : '') + (i.message ? '<p style="color:var(--ink)">' + esc(i.message) + '</p>' : '') +
          '<div class="acts">' + ['new', 'contacted', 'closed'].filter(function (s) { return s !== i.status; }).map(function (s) { return '<button class="btn small" data-s="' + s + '">Mark ' + s + '</button>'; }).join('') + '</div></div>';
      }).join('') || '<div class="empty">No requests here yet. Quote and contact forms on the website land in this list.</div>';
      $('#panel').innerHTML = '<h2>Website requests</h2><p class="sub">Quote and contact requests sent from the public website.</p>' +
        '<div class="toolbar"><select id="reqF" aria-label="Filter">' + [['open', 'Open'], ['new', 'New'], ['contacted', 'Contacted'], ['closed', 'Closed'], ['all', 'All']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === f ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div><div class="list">' + list + '</div>';
      $('#reqF').onchange = function () { S.reqFilter = $('#reqF').value; viewRequests(); };
      $$('[data-q] [data-s]', $('#panel')).forEach(function (b) {
        b.onclick = function () { api.updateInquiry(+b.closest('[data-q]').dataset.q, b.dataset.s).then(function () { ui.toast('Request marked ' + b.dataset.s); viewRequests(); }).catch(ui.err); };
      });
    }).catch(ui.err);
  }

  /* ---------- global search ---------- */
  function globalSearch(q) {
    var box = $('#searchResults'); q = q.trim().toLowerCase();
    if (!q) { box.hidden = true; return; }
    function m(r, keys) { return keys.some(function (k) { return String(r[k] || '').toLowerCase().indexOf(q) >= 0; }); }
    var res = [];
    S.warehouses.forEach(function (w) { if (m(w, ['code', 'name', 'address'])) res.push({ t: 'Warehouse', o: w, go: function () { M.flyTo(w.lat, w.lng, 13); } }); });
    S.drops.forEach(function (d) { if (m(d, ['code', 'name', 'address'])) res.push({ t: 'Drop point', o: d, go: function () { M.flyTo(d.lat, d.lng, 13); } }); });
    S.vehicles.forEach(function (v) { if (m(v, ['code', 'name', 'plate'])) res.push({ t: 'Vehicle', o: v, go: function () { if (v.lat != null) M.flyTo(v.lat, v.lng, 12); onMapClick('vehicle', v); } }); });
    S.plans.forEach(function (p) { if (m(p, ['code', 'name'])) res.push({ t: 'Plan', o: p, go: function () { location.hash = 'plans'; setTimeout(function () { focusPlan(p.id); }, 30); } }); });
    res = res.slice(0, 12);
    box.innerHTML = res.length ? res.map(function (r, i) { return '<button data-i="' + i + '"><b>' + esc(r.o.code) + '</b> ' + esc(r.o.name) + '<small>' + r.t + '</small></button>'; }).join('') : '<div class="none">No results for \u201c' + esc(q) + '\u201d</div>';
    box.hidden = false;
    $$('button', box).forEach(function (b) { b.onclick = function () { res[+b.dataset.i].go(); box.hidden = true; $('#globalSearch').value = ''; }; });
  }

  /* ---------- settings ---------- */
  function settingsDialog() {
    var base = TF.store('tf-api-base') || '', forced = TF.store('tf-api-mode') === 'demo';
    $('#modalBody').innerHTML = '<h3>Server settings</h3><p>Leave the address empty to use the server this page is served from. Without a server, TerraFleet runs in demo mode in your browser.</p>' +
      '<form id="sf" class="form"><label>API server address<input id="sBase" placeholder="https://api.example.com" value="' + esc(base) + '"></label>' +
      '<label class="inline"><input type="checkbox" id="sDemo"' + (forced ? ' checked' : '') + '> Always use demo mode</label>' +
      '<div class="form-acts"><button type="button" class="btn" id="sCancel">Cancel</button><button class="btn primary">Save and reload</button></div></form>';
    $('#modal').hidden = false;
    $('#modal').onclick = function (e) { if (e.target.id === 'modal') $('#modal').hidden = true; };
    $('#sCancel').onclick = function () { $('#modal').hidden = true; };
    $('#sf').onsubmit = function (e) {
      e.preventDefault();
      var b = $('#sBase').value.trim().replace(/\/$/, '');
      if (b && !/^https?:\/\//.test(b)) { ui.toast('The address must start with http:// or https://', true); return; }
      TF.store('tf-api-base', b); TF.store('tf-api-mode', $('#sDemo').checked ? 'demo' : ''); TF.store('tf-token', '');
      location.reload();
    };
  }

  /* ---------- static bindings ---------- */
  function bindStatic() {
    window.addEventListener('hashchange', route);
    $('#loginForm').onsubmit = function (e) {
      e.preventDefault(); var err = $('#loginError'); err.textContent = '';
      var em = $('#loginEmail').value.trim(), pw = $('#loginPassword').value;
      if (!em || !pw) { err.textContent = 'Enter your email and password.'; return; }
      var btn = $('button[type=submit]', $('#loginForm')); btn.disabled = true;
      api.login(em, pw).then(function (s) { btn.disabled = false; $('#loginPassword').value = ''; start(s); })
        .catch(function (x) { btn.disabled = false; err.textContent = x.message; });
    };
    $('#demoAccounts').onclick = function (e) { var b = e.target.closest('[data-e]'); if (b) { $('#loginEmail').value = b.dataset.e; $('#loginPassword').value = b.dataset.p; } };
    $('#loginSettings').onclick = settingsDialog;
    $('#userBtn').onclick = function (e) { e.stopPropagation(); var m = $('#userMenu'); m.hidden = !m.hidden; $('#userBtn').setAttribute('aria-expanded', String(!m.hidden)); };
    $('#userMenu').onclick = function (e) {
      var a = e.target.closest('[data-act]'); if (!a) return; $('#userMenu').hidden = true;
      if (a.dataset.act === 'logout') logout();
      else if (a.dataset.act === 'settings') settingsDialog();
      else if (a.dataset.act === 'reset') ui.confirm('Reset demo data?', 'All changes made in this browser are replaced with the original demo data.', 'Reset', true).then(function (ok) {
        if (ok) { api.reset(); S.tick = {}; S.focusPlan = null; loadAll().then(function () { renderView(); ui.toast('Demo data reset'); }); }
      });
    };
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.user')) $('#userMenu').hidden = true;
      if (!e.target.closest('.search')) $('#searchResults').hidden = true;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { $('#modal').hidden = true; $('#searchResults').hidden = true; M.stopPick(); }
    });
    var gs = $('#globalSearch');
    gs.oninput = debounce(function () { globalSearch(gs.value); }, 150);
    gs.onkeydown = function (e) { if (e.key === 'Enter') { var b = $('#searchResults button'); if (b) b.click(); } };
    $('#panelToggle').onclick = function () { setPanel($('#panel').classList.contains('collapsed')); };
    $$('.seg button').forEach(function (b) { b.onclick = function () { $$('.seg button').forEach(function (x) { x.classList.toggle('on', x === b); }); M.setBase(b.dataset.base); TF.store('tf-base', b.dataset.base); }; });
    var savedBase = TF.store('tf-base'); if (savedBase) { var sb = $('.seg [data-base="' + savedBase + '"]'); if (sb) sb.click(); }
    $$('[data-layer]').forEach(function (c) { c.onchange = function () { M.toggle(c.dataset.layer, c.checked); }; });
    $('#fitAll').onclick = fitAll;
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
