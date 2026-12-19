/* TerraFleet data layer.
   Two interchangeable back ends with the same methods:
   - TF.RemoteApi: the FastAPI server (REST + WebSocket live tracking)
   - TF.LocalApi:  demo mode, everything in the browser (localStorage + simulated tracking) */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});
  var PERMS = { admin: ['view', 'edit', 'dispatch', 'manage_users'], dispatcher: ['view', 'edit', 'dispatch'], viewer: ['view'] };
  var ENT = { warehouses: 'Warehouse', 'drop-points': 'Drop point', vehicles: 'Vehicle', hazards: 'Hazard', closures: 'Closure' };
  var SEARCH = { warehouses: ['code', 'name', 'address'], 'drop-points': ['code', 'name', 'address'], vehicles: ['code', 'name', 'plate', 'type'],
    hazards: ['name', 'kind', 'detail'], closures: ['name', 'reason'] };

  function ApiError(msg, status) { var e = new Error(msg); e.status = status || 400; return e; }
  TF.ApiError = ApiError;
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
  TF.store = store;

  /* ---------------- Remote ---------------- */
  function RemoteApi(base) {
    this.base = (base || '').replace(/\/$/, '');
    this.token = store('tf-token') || '';
    this.mode = 'live';
  }
  RemoteApi.prototype._req = function (method, path, body) {
    var self = this, headers = { 'Content-Type': 'application/json' };
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    return fetch(this.base + '/api' + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
      .catch(function () { throw ApiError('Cannot reach the server at ' + (self.base || location.origin), 0); })
      .then(function (r) {
        if (r.status === 204) return null;
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) {
            var d = j && j.detail, msg = typeof d === 'string' ? d : Array.isArray(d) ? d.map(function (x) { return (x.loc || []).slice(-1)[0] + ': ' + x.msg; }).join('; ') : 'Request failed';
            if (r.status === 401) { self.token = ''; store('tf-token', ''); }
            throw ApiError(msg, r.status);
          }
          return j;
        });
      });
  };
  RemoteApi.prototype.login = function (email, password) {
    var self = this;
    return this._req('POST', '/auth/login', { email: email, password: password }).then(function (s) { self.token = s.access_token; store('tf-token', s.access_token); return s; });
  };
  RemoteApi.prototype.me = function () { return this.token ? this._req('GET', '/auth/me') : Promise.reject(ApiError('Not signed in', 401)); };
  RemoteApi.prototype.logout = function () { this.token = ''; store('tf-token', ''); this.stopTracking(); };
  RemoteApi.prototype.list = function (ent, q) { return this._req('GET', '/' + ent + (q ? '?q=' + encodeURIComponent(q) : '')); };
  RemoteApi.prototype.create = function (ent, data) { return this._req('POST', '/' + ent, data); };
  RemoteApi.prototype.update = function (ent, id, data) { return this._req('PUT', '/' + ent + '/' + id, data); };
  RemoteApi.prototype.remove = function (ent, id) { return this._req('DELETE', '/' + ent + '/' + id); };
  RemoteApi.prototype.stats = function () { return this._req('GET', '/stats'); };
  RemoteApi.prototype.plans = function () { return this._req('GET', '/plans'); };
  RemoteApi.prototype.preview = function (d) { return this._req('POST', '/plans/preview', d); };
  RemoteApi.prototype.createPlan = function (d) { return this._req('POST', '/plans', d); };
  RemoteApi.prototype.planAction = function (id, action) { return action === 'delete' ? this._req('DELETE', '/plans/' + id) : this._req('POST', '/plans/' + id + '/' + action); };
  RemoteApi.prototype.users = function () { return this._req('GET', '/users'); };
  RemoteApi.prototype.createUser = function (d) { return this._req('POST', '/users', d); };
  RemoteApi.prototype.updateUser = function (id, d) { return this._req('PATCH', '/users/' + id, d); };
  RemoteApi.prototype.deleteUser = function (id) { return this._req('DELETE', '/users/' + id); };
  RemoteApi.prototype.network = function () { return this._req('GET', '/public/network'); };
  RemoteApi.prototype.live = function (routes) { return this._req('GET', '/public/live' + (routes ? '?routes=true' : '')); };
  RemoteApi.prototype.track = function (code) { return this._req('GET', '/public/track/' + encodeURIComponent(code.trim())); };
  RemoteApi.prototype.createInquiry = function (d) { return this._req('POST', '/public/inquiries', d); };
  RemoteApi.prototype.inquiries = function () { return this._req('GET', '/inquiries'); };
  RemoteApi.prototype.updateInquiry = function (id, status) { return this._req('PATCH', '/inquiries/' + id, { status: status }); };
  RemoteApi.prototype.adminOverview = function () { return this._req('GET', '/admin/overview'); };
  RemoteApi.prototype.adminTable = function (name, offset) { return this._req('GET', '/admin/tables/' + encodeURIComponent(name) + '?limit=50&offset=' + (offset || 0)); };
  RemoteApi.prototype.adminActivity = function () { return this._req('GET', '/admin/activity?limit=200'); };
  RemoteApi.prototype.ping = function (path) { var t = performance.now(), self = this; return fetch(this.base + path, { headers: this.token ? { Authorization: 'Bearer ' + this.token } : {} }).then(function (r) { return { status: r.status, ms: Math.round(performance.now() - t) }; }).catch(function () { return { status: 0, ms: Math.round(performance.now() - t) }; }); };
  RemoteApi.prototype.startTracking = function (cb) {
    var self = this; this.stopTracking(); this._stop = false;
    if (this.realtime === 'poll') { // serverless hosts: no WebSocket, poll the snapshot
      var poll = function () { if (self._stop) return; self._req('GET', '/tracking/snapshot').then(cb).catch(function () {}); };
      poll(); this._poll = setInterval(poll, 4000); return;
    }
    var url = (this.base || location.origin).replace(/^http/, 'ws') + '/ws/tracking?token=' + encodeURIComponent(this.token);
    (function connect() {
      if (self._stop) return;
      var ws = self._ws = new WebSocket(url);
      ws.onmessage = function (e) { try { cb(JSON.parse(e.data)); } catch (err) { /* ignore bad frame */ } };
      ws.onclose = function () { if (!self._stop) self._retry = setTimeout(connect, 3000); };
      self._ping = setInterval(function () { if (ws.readyState === 1) ws.send('ping'); }, 20000);
    })();
  };
  RemoteApi.prototype.stopTracking = function () {
    this._stop = true; clearTimeout(this._retry); clearInterval(this._ping); clearInterval(this._poll);
    if (this._ws) { try { this._ws.close(); } catch (e) { /* closed */ } this._ws = null; }
  };
  TF.RemoteApi = RemoteApi;

  /* ---------------- Local (demo) ---------------- */
  var KEY = 'tf-demo-v4'; // v4: routes follow roads
  function LocalApi() {
    this.mode = 'demo'; this.db = store(KEY) || this._seed(); this.user = null; var s = store('tf-demo-user'); if (s) this.user = this._find('users', s);
    var self = this;
    // A road shape for a new leg has arrived: redraw plans still drawn with straight lines.
    window.addEventListener('tf-roads', function () { self._roadRefresh(); });
  }
  LocalApi.prototype._roadRefresh = function () {
    var self = this, changed = false;
    this.db.plans.forEach(function (p) {
      if (!p.route || p.route.road_network || p.route.rerouted_at || p.status === 'completed' || p.status === 'cancelled') return;
      var w = self._find('warehouses', p.warehouse_id); if (!w) return;
      var r = self._compute(w, self._stops(p.stop_ids), false);
      if (!r.road_network) return;
      var frac = p.route.metrics && p.route.metrics.final_km ? (p.progress_km || 0) / p.route.metrics.final_km : 0;
      ['demo_loop', 'tick_at'].forEach(function (f) { if (p.route[f] !== undefined) r[f] = p.route[f]; });
      p.route = r; p.progress_km = +(r.metrics.final_km * frac).toFixed(2); changed = true;
    });
    if (changed) this._save();
  };
  LocalApi.prototype._save = function () { store(KEY, this.db); };
  LocalApi.prototype._find = function (t, id) { return this.db[t].filter(function (x) { return x.id === id; })[0]; };
  LocalApi.prototype._next = function (t) { return this.db[t].reduce(function (m, x) { return Math.max(m, x.id); }, 0) + 1; };
  LocalApi.prototype.reset = function () { this.db = this._seed(); this._save(); };
  LocalApi.prototype._seed = function () {
    var s = TF.SEED, db = { org: s.organization.name, inquiries: [], users: [], warehouses: [], 'drop-points': [], vehicles: [], hazards: [], closures: [], plans: [] };
    s.users.forEach(function (u, i) { db.users.push({ id: i + 1, email: u.email, name: u.name, role: u.role, active: true, password: u.password }); });
    var wh = {}, dp = {}, vh = {};
    s.warehouses.forEach(function (w, i) { var o = Object.assign({ id: i + 1 }, w); db.warehouses.push(o); wh[w.code] = o; });
    s.drop_points.forEach(function (d, i) { var o = Object.assign({ id: i + 1 }, d); db['drop-points'].push(o); dp[d.code] = o; });
    s.vehicles.forEach(function (v, i) {
      var w = wh[v.warehouse], o = { id: i + 1, code: v.code, name: v.name, type: v.type, plate: v.plate, capacity_kg: v.capacity_kg, warehouse_id: w.id,
        status: 'idle', lat: w.lat, lng: w.lng, heading: 0, speed_kmh: 0 };
      db.vehicles.push(o); vh[v.code] = o;
    });
    s.hazards.forEach(function (h, i) { db.hazards.push({ id: i + 1, name: h.name, kind: h.kind, severity: h.severity, movement: h.movement, detail: h.detail,
      geometry: { type: 'Polygon', coordinates: [h.coords] }, active: true }); });
    s.closures.forEach(function (c, i) { db.closures.push(Object.assign({ id: i + 1, active: true }, c)); });
    var self = this; this.db = db;
    s.plans.forEach(function (p, i) {
      var w = wh[p.warehouse], v = vh[p.vehicle], stops = p.stops.map(function (c) { return dp[c]; });
      var route = self._compute(w, stops, false);
      var plan = { id: i + 1, code: p.code, name: p.name, warehouse_id: w.id, vehicle_id: v.id, stop_ids: route.order, status: p.status, route: route,
        progress_km: p.status === 'active' ? +(route.metrics.final_km * 0.18).toFixed(2) : 0, notes: '' };
      if (p.status === 'active') plan.route.demo_loop = true;
      if (p.status === 'active') { v.status = 'en_route'; var at = TF.geo.pointAtKm(route.final, plan.progress_km); v.lng = at.pos[0]; v.lat = at.pos[1]; v.heading = at.heading; }
      db.plans.push(plan);
    });
    return db;
  };
  LocalApi.prototype._compute = function (w, stops, optimize, start) {
    var o = start || { id: w.id, code: w.code, name: w.name, lng: w.lng, lat: w.lat };
    return TF.planRoute(o, stops.map(function (s) { return { id: s.id, code: s.code, name: s.name, lng: s.lng, lat: s.lat }; }),
      this.db.hazards.filter(function (h) { return h.active; }), this.db.closures.filter(function (c) { return c.active; }), optimize, 65);
  };
  LocalApi.prototype._need = function (perm) {
    if (!this.user) return Promise.reject(ApiError('Session expired. Please sign in again.', 401));
    if (perm && PERMS[this.user.role].indexOf(perm) < 0) return Promise.reject(ApiError('Your role (' + this.user.role + ') cannot ' + perm.replace('_', ' ') + '.', 403));
    return null;
  };
  LocalApi.prototype._session = function () {
    var u = this.user; return { access_token: 'demo', user: { id: u.id, email: u.email, name: u.name, role: u.role, active: u.active }, permissions: PERMS[u.role], organization: this.db.org };
  };
  LocalApi.prototype.login = function (email, password) {
    var u = this.db.users.filter(function (x) { return x.email.toLowerCase() === String(email).toLowerCase().trim(); })[0];
    if (!u || !u.active || u.password !== password) return Promise.reject(ApiError('Incorrect email or password', 401));
    this.user = u; store('tf-demo-user', u.id); return Promise.resolve(this._session());
  };
  LocalApi.prototype.me = function () { return this.user ? Promise.resolve(this._session()) : Promise.reject(ApiError('Not signed in', 401)); };
  LocalApi.prototype.logout = function () { this.user = null; store('tf-demo-user', null); this.stopTracking(); };

  function validate(ent, d) {
    function req(k) { if (d[k] === undefined || d[k] === null || String(d[k]).trim() === '') throw ApiError(k + ': field required', 422); }
    if (ent === 'hazards') {
      req('name');
      var c = d.coordinates || [];
      if (c.length < 3) throw ApiError('coordinates: a polygon needs at least 3 points', 422);
      if (c[0][0] !== c[c.length - 1][0] || c[0][1] !== c[c.length - 1][1]) c = c.concat([c[0]]);
      var out = { name: d.name, kind: d.kind || 'storm', severity: d.severity || 'medium', movement: d.movement || '', detail: d.detail || '',
        geometry: { type: 'Polygon', coordinates: [c] }, active: d.active !== false };
      return out;
    }
    if (ent !== 'closures') { req('code'); }
    req('name');
    if (ent !== 'vehicles') {
      var lat = +d.lat, lng = +d.lng;
      if (!isFinite(lat) || lat < -90 || lat > 90) throw ApiError('lat: must be between -90 and 90', 422);
      if (!isFinite(lng) || lng < -180 || lng > 180) throw ApiError('lng: must be between -180 and 180', 422);
    }
    if (ent === 'closures' && !(+d.radius_km > 0 && +d.radius_km <= 200)) throw ApiError('radius_km: must be between 0 and 200', 422);
    var o = clone(d);
    ['lat', 'lng', 'capacity', 'capacity_kg', 'radius_km'].forEach(function (k) { if (o[k] !== undefined && o[k] !== '') o[k] = +o[k]; });
    if (o.warehouse_id === '' ) o.warehouse_id = null; else if (o.warehouse_id !== undefined && o.warehouse_id !== null) o.warehouse_id = +o.warehouse_id;
    return o;
  }

  LocalApi.prototype.list = function (ent, q) {
    var e = this._need(); if (e) return e;
    var rows = this.db[ent].slice(), f = SEARCH[ent] || ['name'];
    if (q) { q = q.trim().toLowerCase(); rows = rows.filter(function (r) { return f.some(function (k) { return String(r[k] || '').toLowerCase().indexOf(q) >= 0; }); }); }
    rows.sort(function (a, b) { return String(a.code || a.name).localeCompare(String(b.code || b.name)); });
    return Promise.resolve(clone(rows));
  };
  LocalApi.prototype.create = function (ent, data) {
    var e = this._need('edit'); if (e) return e;
    try {
      var o = validate(ent, data);
      if (o.code && this.db[ent].some(function (x) { return x.code === o.code; })) throw ApiError(ENT[ent] + ' code \u2018' + o.code + '\u2019 is already in use', 409);
      o.id = this._next(ent);
      if (ent === 'vehicles') { var w = this._find('warehouses', o.warehouse_id); Object.assign(o, { status: o.status || 'idle', lat: w ? w.lat : null, lng: w ? w.lng : null, heading: 0, speed_kmh: 0 }); }
      this.db[ent].push(o);
      if (ent === 'hazards' || ent === 'closures') this._rerouteOpen();
      this._save(); return Promise.resolve(clone(o));
    } catch (err) { return Promise.reject(err); }
  };
  LocalApi.prototype.update = function (ent, id, data) {
    var e = this._need('edit'); if (e) return e;
    try {
      var cur = this._find(ent, id); if (!cur) throw ApiError(ENT[ent] + ' not found', 404);
      var o = validate(ent, data);
      if (o.code && this.db[ent].some(function (x) { return x.code === o.code && x.id !== id; })) throw ApiError(ENT[ent] + ' code \u2018' + o.code + '\u2019 is already in use', 409);
      Object.assign(cur, o);
      if (ent === 'hazards' || ent === 'closures') this._rerouteOpen();
      this._save(); return Promise.resolve(clone(cur));
    } catch (err) { return Promise.reject(err); }
  };
  LocalApi.prototype.remove = function (ent, id) {
    var e = this._need('edit'); if (e) return e;
    if (!this._find(ent, id)) return Promise.reject(ApiError(ENT[ent] + ' not found', 404));
    this.db[ent] = this.db[ent].filter(function (x) { return x.id !== id; });
    if (ent === 'warehouses') this.db.vehicles.forEach(function (v) { if (v.warehouse_id === id) v.warehouse_id = null; });
    if (ent === 'hazards' || ent === 'closures') this._rerouteOpen();
    this._save(); return Promise.resolve(null);
  };

  LocalApi.prototype._stops = function (ids) {
    var self = this;
    if (new Set(ids).size !== ids.length) throw ApiError('A drop point is listed more than once', 422);
    return ids.map(function (i) { var d = self._find('drop-points', i); if (!d) throw ApiError('Drop point ' + i + ' not found', 422); return d; });
  };
  LocalApi.prototype._reroute = function (p) {
    var w = this._find('warehouses', p.warehouse_id); if (!w) return;
    var r = p.route || {}, done = (r.completed || []).slice(), self = this;
    if (p.status === 'active' && p.progress_km > 0 && r.final) {
      (r.legs || []).forEach(function (l) { if (l.end_km <= p.progress_km && done.indexOf(l.to_id) < 0) done.push(l.to_id); });
      var at = TF.geo.pointAtKm(r.final, p.progress_km);
      var remaining = (r.order || p.stop_ids).filter(function (i) { return done.indexOf(i) < 0; });
      if (!remaining.length) return;
      var nr = this._compute(w, this._stops(remaining), false, { id: null, code: 'Vehicle', name: 'Current position', lng: at.pos[0], lat: at.pos[1] });
      if (r.demo_loop) nr.demo_loop = true;
      nr.order = done.concat(nr.order); nr.completed = done; nr.done_km = +((r.done_km || 0) + p.progress_km).toFixed(2); nr.rerouted_at = new Date().toISOString();
      p.route = nr; p.progress_km = 0;
    } else {
      var loop = r.demo_loop; p.route = self._compute(w, this._stops(p.stop_ids), true); if (loop) p.route.demo_loop = true;
    }
  };
  LocalApi.prototype._rerouteOpen = function () {
    var self = this;
    this.db.plans.forEach(function (p) { if (p.status === 'planned' || p.status === 'active') { try { self._reroute(p); } catch (err) { /* stop removed */ } } });
  };
  LocalApi.prototype.plans = function () { var e = this._need(); if (e) return e; return Promise.resolve(clone(this.db.plans.slice().reverse())); };
  LocalApi.prototype.preview = function (d) {
    var e = this._need(); if (e) return e;
    try {
      var w = this._find('warehouses', +d.warehouse_id); if (!w) throw ApiError('Warehouse not found', 404);
      return Promise.resolve(this._compute(w, this._stops(d.stop_ids), d.optimize !== false));
    } catch (err) { return Promise.reject(err); }
  };
  LocalApi.prototype.createPlan = function (d) {
    var e = this._need('dispatch'); if (e) return e;
    try {
      if (!d.name || !String(d.name).trim()) throw ApiError('name: field required', 422);
      if (!d.stop_ids || !d.stop_ids.length) throw ApiError('stop_ids: choose at least one drop point', 422);
      var w = this._find('warehouses', +d.warehouse_id); if (!w) throw ApiError('Warehouse not found', 404);
      if (d.vehicle_id && !this._find('vehicles', +d.vehicle_id)) throw ApiError('Vehicle not found', 404);
      var route = this._compute(w, this._stops(d.stop_ids), d.optimize !== false), id = this._next('plans');
      var p = { id: id, code: 'P-' + (1000 + id), name: d.name.trim(), warehouse_id: w.id, vehicle_id: d.vehicle_id ? +d.vehicle_id : null,
        stop_ids: route.order, status: 'planned', route: route, progress_km: 0, notes: d.notes || '' };
      this.db.plans.push(p); this._save(); return Promise.resolve(clone(p));
    } catch (err) { return Promise.reject(err); }
  };
  LocalApi.prototype.planAction = function (id, action) {
    var e = this._need('dispatch'); if (e) return e;
    var p = this._find('plans', id); if (!p) return Promise.reject(ApiError('Plan not found', 404));
    var v = p.vehicle_id ? this._find('vehicles', p.vehicle_id) : null;
    try {
      if (action === 'dispatch') {
        if (p.status !== 'planned') throw ApiError('Only planned routes can be dispatched (this one is ' + p.status + ')');
        if (!v) throw ApiError('Assign a vehicle before dispatching');
        var busy = this.db.plans.filter(function (x) { return x.vehicle_id === p.vehicle_id && x.status === 'active'; })[0];
        if (busy) throw ApiError('Vehicle is already on ' + busy.code, 409);
        this._reroute(p); p.status = 'active'; p.progress_km = 0; v.status = 'en_route'; v.lng = p.route.final[0][0]; v.lat = p.route.final[0][1];
      } else if (action === 'reroute') {
        if (p.status !== 'planned' && p.status !== 'active') throw ApiError('Only planned or active routes can be re-routed');
        this._reroute(p);
      } else if (action === 'complete' || action === 'cancel') {
        if (p.status === 'completed' || p.status === 'cancelled') throw ApiError('Plan is already ' + p.status);
        p.status = action === 'complete' ? 'completed' : 'cancelled'; if (v) { v.status = 'idle'; v.speed_kmh = 0; }
      } else if (action === 'delete') {
        if (p.status === 'active') throw ApiError('Cancel the plan before deleting it');
        this.db.plans = this.db.plans.filter(function (x) { return x.id !== id; }); this._save(); return Promise.resolve(null);
      } else throw ApiError('Unknown action', 404);
      this._save(); return Promise.resolve(clone(p));
    } catch (err) { return Promise.reject(err); }
  };
  LocalApi.prototype._eta = function (p) {
    var r = p.route || {}, etas = [], next = null, now = Date.now();
    (r.legs || []).forEach(function (l) {
      if (l.end_km > p.progress_km) { etas.push({ stop: l.to, stop_id: l.to_id, eta: new Date(now + (l.end_km - p.progress_km) / 65 * 3600000).toISOString() }); next = next || l.to; }
    });
    var total = (r.metrics || {}).final_km || 0, before = r.done_km || 0;
    return { plan_id: p.id, code: p.code, progress_km: +p.progress_km.toFixed(2), total_km: total, pct: total ? +(100 * (before + p.progress_km) / (before + total)).toFixed(1) : 0,
      next_stop: next, etas: etas, completed: r.completed || [], status: p.status };
  };
  LocalApi.prototype._alerts = function () {
    var out = [], db = this.db;
    var areas = db.hazards.filter(function (h) { return h.active; }).map(function (h) { return { name: h.name, sev: h.severity, poly: turf.polygon(h.geometry.coordinates) }; })
      .concat(db.closures.filter(function (c) { return c.active; }).map(function (c) { return { name: c.name, sev: 'high', poly: TF.geo.circle(c) }; }));
    db.vehicles.forEach(function (v) {
      if (v.lat == null) return;
      areas.forEach(function (a) { if (turf.booleanPointInPolygon(turf.point([v.lng, v.lat]), a.poly)) out.push({ level: a.sev === 'high' ? 'danger' : 'warning', text: v.code + ' is inside ' + a.name }); });
      if (v.status === 'delayed') out.push({ level: 'warning', text: v.code + ' is running late' });
    });
    db.plans.forEach(function (p) {
      if (p.status !== 'planned' && p.status !== 'active') return;
      var r = p.route || {};
      (r.diversions || []).forEach(function (d) { out.push({ level: 'info', text: p.code + ' diverted around ' + d.around + ' (+' + d.extra_km + ' km)' }); });
      (r.warnings || []).forEach(function (w) { out.push({ level: 'warning', text: p.code + ': ' + w }); });
      if ((r.metrics || {}).extra_min > 30) out.push({ level: 'warning', text: p.code + ' adds ' + r.metrics.extra_min + ' min because of diversions' });
    });
    return out;
  };
  LocalApi.prototype.stats = function () {
    var e = this._need(); if (e) return e;
    var db = this.db, by = {}, self = this;
    db.vehicles.forEach(function (v) { by[v.status] = (by[v.status] || 0) + 1; });
    function n(st) { return db.plans.filter(function (p) { return p.status === st; }).length; }
    return Promise.resolve({ warehouses: db.warehouses.length, drop_points: db['drop-points'].length, vehicles: db.vehicles.length, vehicles_by_status: by,
      plans_active: n('active'), plans_planned: n('planned'), plans_completed: n('completed'),
      hazards: db.hazards.filter(function (h) { return h.active; }).length, closures: db.closures.filter(function (c) { return c.active; }).length,
      active_plans: db.plans.filter(function (p) { return p.status === 'active'; }).map(function (p) { return self._eta(p); }), alerts: this._alerts() });
  };
  LocalApi.prototype.users = function () {
    var e = this._need('manage_users'); if (e) return e;
    return Promise.resolve(this.db.users.map(function (u) { return { id: u.id, email: u.email, name: u.name, role: u.role, active: u.active }; }));
  };
  LocalApi.prototype.createUser = function (d) {
    var e = this._need('manage_users'); if (e) return e;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email || '')) return Promise.reject(ApiError('email: enter a valid email address', 422));
    if (!d.name || !d.name.trim()) return Promise.reject(ApiError('name: field required', 422));
    if (!d.password || d.password.length < 8) return Promise.reject(ApiError('password: at least 8 characters', 422));
    if (this.db.users.some(function (u) { return u.email.toLowerCase() === d.email.toLowerCase(); })) return Promise.reject(ApiError('A user with this email already exists', 409));
    var u = { id: this._next('users'), email: d.email.toLowerCase(), name: d.name.trim(), role: d.role || 'viewer', active: true, password: d.password };
    this.db.users.push(u); this._save(); return Promise.resolve({ id: u.id, email: u.email, name: u.name, role: u.role, active: true });
  };
  LocalApi.prototype.updateUser = function (id, d) {
    var e = this._need('manage_users'); if (e) return e;
    var u = this._find('users', id); if (!u) return Promise.reject(ApiError('User not found', 404));
    if (u.id === this.user.id && ((d.role && d.role !== 'admin') || d.active === false)) return Promise.reject(ApiError('You cannot remove your own admin access'));
    Object.keys(d).forEach(function (k) { u[k] = d[k]; }); this._save();
    return Promise.resolve({ id: u.id, email: u.email, name: u.name, role: u.role, active: u.active });
  };
  LocalApi.prototype.deleteUser = function (id) {
    var e = this._need('manage_users'); if (e) return e;
    if (id === this.user.id) return Promise.reject(ApiError('You cannot delete your own account'));
    this.db.users = this.db.users.filter(function (u) { return u.id !== id; }); this._save(); return Promise.resolve(null);
  };
  // ---- public website (no sign-in needed) ----
  LocalApi.prototype.network = function () {
    var db = this.db;
    return Promise.resolve({ organization: db.org, warehouses: db.warehouses.length, drop_points: db['drop-points'].length, vehicles: db.vehicles.length,
      active_routes: db.plans.filter(function (p) { return p.status === 'active'; }).length, completed_routes: db.plans.filter(function (p) { return p.status === 'completed'; }).length,
      hubs: db.warehouses.map(function (h) { return { code: h.code, name: h.name, lat: h.lat, lng: h.lng }; }) });
  };
  LocalApi.prototype.live = function (routes) {
    var self = this, db = this.db, out = { at: new Date().toISOString(), organization: db.org, trucks: [], routes: routes ? [] : undefined,
      hazards: db.hazards.filter(function (h) { return h.active; }).map(function (h) { return { name: h.name, kind: h.kind, severity: h.severity, detail: h.detail, coords: h.geometry.coordinates[0] }; }),
      closures: db.closures.filter(function (c) { return c.active; }).map(function (c) { return { name: c.name, reason: c.reason, lat: c.lat, lng: c.lng, radius_km: c.radius_km }; }),
      hubs: db.warehouses.map(function (w) { return { code: w.code, name: w.name, lat: w.lat, lng: w.lng }; }) };
    db.vehicles.forEach(function (v) {
      if (v.lat == null) return;
      var t = { code: v.code, name: v.name, type: v.type, status: v.status, lat: v.lat, lng: v.lng, heading: v.heading || 0, speed_kmh: v.speed_kmh || 0 };
      var p = db.plans.filter(function (x) { return x.vehicle_id === v.id && x.status === 'active'; })[0];
      if (p) {
        var e = self._eta(p), wh = self._find('warehouses', p.warehouse_id), nextId = e.etas[0] && e.etas[0].stop_id, nd = nextId && self._find('drop-points', nextId);
        t.plan = p.code; t.route = p.name; t.origin = wh ? wh.name : ''; t.next_stop = nd ? nd.name : null; t.eta = e.etas[0] ? e.etas[0].eta : null;
        t.pct = e.pct; t.delivered = e.completed.length; t.stops = (p.stop_ids || []).length; t.road_km = (p.route.metrics || {}).final_km;
        t.detour = (p.route.diversions || []).map(function (d) { return d.around; });
        if (routes && p.route.final) out.routes.push({ plan: p.code, coords: p.route.final });
      }
      out.trucks.push(t);
    });
    return Promise.resolve(out);
  };
  LocalApi.prototype.track = function (code) {
    var self = this, c = String(code || '').trim().toUpperCase();
    var p = this.db.plans.filter(function (x) { return x.code.toUpperCase() === c; })[0];
    if (!p) return Promise.reject(ApiError('No shipment found with that tracking number', 404));
    var r = p.route || {}, e = this._eta(p), w = this._find('warehouses', p.warehouse_id), pos = null;
    if (p.status === 'active' && r.final) {
      var pa = TF.geo.pointAtKm(r.final, p.progress_km), veh = this._find('vehicles', p.vehicle_id);
      pos = { lat: pa.pos[1], lng: pa.pos[0], heading: pa.heading, speed_kmh: veh ? veh.speed_kmh : 0, vehicle: veh ? veh.code : null, vehicle_name: veh ? veh.name : null, progress_km: p.progress_km };
    }
    var stops = (r.legs || []).filter(function (l) { return l.to_id != null; }).map(function (l) {
      var d = self._find('drop-points', l.to_id), done = p.status === 'completed' || e.completed.indexOf(l.to_id) >= 0 || (p.status === 'active' && l.end_km <= p.progress_km);
      var eta = e.etas.filter(function (x) { return x.stop_id === l.to_id; })[0];
      return { code: l.to, name: d ? d.name : l.to, delivered: done, eta: done ? null : (eta ? eta.eta : null), lat: d ? d.lat : null, lng: d ? d.lng : null, km: l.end_km };
    });
    var next = e.etas[0] ? this._find('drop-points', e.etas[0].stop_id) : null;
    return Promise.resolve({ code: p.code, status: p.status, origin: w ? w.name : '', pct: p.status === 'completed' ? 100 : e.pct, next_stop: next ? next.name : null,
      stops: stops, position: pos, diverted_around: (r.diversions || []).map(function (d) { return d.around; }), distance_km: (r.metrics || {}).final_km,
      path: r.final || null, origin_point: w ? { lat: w.lat, lng: w.lng } : null });
  };
  LocalApi.prototype.createInquiry = function (d) {
    if (!d.name || !String(d.name).trim()) return Promise.reject(ApiError('name: field required', 422));
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email || '')) return Promise.reject(ApiError('email: enter a valid email address', 422));
    this.db.inquiries = this.db.inquiries || [];
    var item = { id: this.db.inquiries.length + 1, kind: d.kind || 'contact', name: d.name.trim(), email: d.email.toLowerCase(), company: d.company || '',
      message: d.message || '', details: d.details || {}, status: 'new', created_at: new Date().toISOString() };
    this.db.inquiries.unshift(item); this._save(); return Promise.resolve({ ok: true, id: item.id });
  };
  LocalApi.prototype.inquiries = function () { var e = this._need('edit'); if (e) return e; return Promise.resolve(clone(this.db.inquiries || [])); };
  LocalApi.prototype.updateInquiry = function (id, status) {
    var e = this._need('edit'); if (e) return e;
    var i = (this.db.inquiries || []).filter(function (x) { return x.id === id; })[0];
    if (!i) return Promise.reject(ApiError('Request not found', 404));
    i.status = status; this._save(); return Promise.resolve(clone(i));
  };
  // ---- backend dashboard (demo mode mirrors the server's admin API) ----
  var TABLE_MAP = { organizations: null, users: 'users', warehouses: 'warehouses', drop_points: 'drop-points', vehicles: 'vehicles', hazards: 'hazards',
    closures: 'closures', plans: 'plans', inquiries: 'inquiries', audit_log: 'audit' };
  function summarise(k, v) {
    if (v && typeof v === 'object') { if (Array.isArray(v)) return '[' + v.length + ' items]'; var ks = Object.keys(v); return '{' + ks.slice(0, 6).join(', ') + (ks.length > 6 ? '\u2026' : '') + '}'; }
    return v;
  }
  LocalApi.prototype._rows = function (name) {
    if (name === 'organizations') return [{ id: 1, name: this.db.org }];
    return (this.db[TABLE_MAP[name]] || []).slice();
  };
  LocalApi.prototype.adminOverview = function () {
    var e = this._need('manage_users'); if (e) return e;
    var self = this, counts = {}, since = Date.now() - 86400000;
    Object.keys(TABLE_MAP).forEach(function (t) { counts[t] = self._rows(t).length; });
    var last = (this.db.audit || []).filter(function (a) { return Date.parse(a.at) >= since; });
    function group(fn) { var o = {}; last.forEach(function (a) { var k = fn(a); o[k] = (o[k] || 0) + 1; }); return o; }
    return Promise.resolve({ server_time: new Date().toISOString(), instance_uptime_s: Math.round(performance.now() / 1000), python: '\u2013', host: 'Browser (demo mode)',
      database: { engine: 'localStorage', host: 'this browser', name: KEY, ping_ms: 0, tables: Object.keys(TABLE_MAP).sort() }, counts: counts,
      settings: { tracking_mode: 'browser simulation', demo_loop: true, seed_demo: true, cors_origins: ['n/a'], osrm_routing: false, avg_speed_kmh: 65, sim_speedup: 20, token_minutes: 0 },
      activity_24h: { changes: last.length, errors: last.filter(function (a) { return a.status >= 400; }).length,
        by_user: group(function (a) { return a.user || 'public'; }), by_area: group(function (a) { return a.path.split('/')[2] || a.path; }) } });
  };
  LocalApi.prototype.adminTable = function (name, offset) {
    var e = this._need('manage_users'); if (e) return e;
    if (!(name in TABLE_MAP)) return Promise.reject(ApiError('Unknown table', 404));
    var rows = this._rows(name).sort(function (a, b) { return (b.id || 0) - (a.id || 0); }), cols = [];
    rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (k !== 'password' && cols.indexOf(k) < 0) cols.push(k); }); });
    offset = offset || 0;
    return Promise.resolve({ table: name, columns: cols, total: rows.length, offset: offset,
      rows: rows.slice(offset, offset + 50).map(function (r) { var o = {}; cols.forEach(function (c) { o[c] = summarise(c, r[c]); }); return o; }) });
  };
  LocalApi.prototype.adminActivity = function () { var e = this._need('manage_users'); if (e) return e; return Promise.resolve(clone((this.db.audit || []).slice(0, 200))); };
  LocalApi.prototype.ping = function () { return Promise.resolve({ status: 200, ms: 0 }); };
  // Record changes in a local activity log, like the server's audit_log table.
  [['create', 'POST', function (a) { return '/api/' + a[0]; }], ['update', 'PUT', function (a) { return '/api/' + a[0] + '/' + a[1]; }],
   ['remove', 'DELETE', function (a) { return '/api/' + a[0] + '/' + a[1]; }], ['createPlan', 'POST', function () { return '/api/plans'; }],
   ['planAction', 'POST', function (a) { return '/api/plans/' + a[0] + '/' + a[1]; }], ['createUser', 'POST', function () { return '/api/users'; }],
   ['updateUser', 'PATCH', function (a) { return '/api/users/' + a[0]; }], ['deleteUser', 'DELETE', function (a) { return '/api/users/' + a[0]; }],
   ['createInquiry', 'POST', function () { return '/api/public/inquiries'; }], ['updateInquiry', 'PATCH', function (a) { return '/api/inquiries/' + a[0]; }],
   ['login', 'POST', function () { return '/api/auth/login'; }]].forEach(function (w) {
    var orig = LocalApi.prototype[w[0]];
    LocalApi.prototype[w[0]] = function () {
      var self = this, args = arguments, t0 = performance.now();
      function log(status) {
        self.db.audit = self.db.audit || [];
        self.db.audit.unshift({ id: (self.db.audit[0] ? self.db.audit[0].id : 0) + 1, at: new Date().toISOString(), user: self.user ? self.user.email : '',
          method: w[1], path: w[2](args), status: status, ms: Math.round(performance.now() - t0) });
        self.db.audit = self.db.audit.slice(0, 500); self._save();
      }
      return orig.apply(this, args).then(function (r) { log(w[0].indexOf('create') === 0 ? 201 : w[1] === 'DELETE' ? 204 : 200); return r; },
        function (err) { log(err.status || 400); throw err; });
    };
  });
  // Simulated tracking: each tick moves vehicles along their active plan (20x real speed).
  LocalApi.prototype.startTracking = function (cb) {
    var self = this; this.stopTracking();
    function tick() {
      var db = self.db;
      db.plans.forEach(function (p) {
        if (p.status !== 'active') return;
        var v = self._find('vehicles', p.vehicle_id), r = p.route; if (!v || !r || !r.final || r.final.length < 2) return;
        var at = TF.geo.pointAtKm(r.final, p.progress_km), pt = turf.point(at.pos);
        var inHaz = db.hazards.some(function (h) { return h.active && turf.booleanPointInPolygon(pt, turf.polygon(h.geometry.coordinates)); });
        var speed = 65 * (inHaz ? 0.55 : 0.9 + Math.random() * 0.2);
        p.progress_km += speed * 2 * 20 / 3600;
        if (p.progress_km >= r.metrics.final_km) { p.progress_km = r.metrics.final_km; p.status = 'completed'; r.completed_at = Date.now(); v.status = 'idle'; v.speed_kmh = 0; }
        else { v.status = inHaz || r.metrics.extra_min > 30 ? 'delayed' : 'en_route'; v.speed_kmh = +speed.toFixed(1); }
        at = TF.geo.pointAtKm(r.final, p.progress_km); v.lng = at.pos[0]; v.lat = at.pos[1]; v.heading = +at.heading.toFixed(1);
      });
      // restart finished demo runs so the demo fleet keeps moving
      db.plans.forEach(function (p) {
        var r = p.route || {};
        if (p.status !== 'completed' || !r.demo_loop || Date.now() - (r.completed_at || 0) < 20000) return;
        if (db.plans.some(function (x) { return x.vehicle_id === p.vehicle_id && x.status === 'active'; })) return;
        delete r.completed; delete r.done_km; p.status = 'planned'; p.progress_km = 0;
        try { self._reroute(p); } catch (err) { return; }
        p.route.demo_loop = true; p.status = 'active';
        var v = self._find('vehicles', p.vehicle_id); if (v) { v.status = 'en_route'; v.lng = p.route.final[0][0]; v.lat = p.route.final[0][1]; }
      });
      self._save();
      cb({ type: 'tick', at: new Date().toISOString(),
        vehicles: db.vehicles.map(function (v) { return { id: v.id, code: v.code, lat: v.lat, lng: v.lng, heading: v.heading, speed_kmh: v.speed_kmh, status: v.status }; }),
        plans: db.plans.filter(function (p) { return p.status === 'active' || p.status === 'completed'; }).map(function (p) { return self._eta(p); }) });
    }
    this._timer = setInterval(tick, 2000); setTimeout(tick, 300);
  };
  LocalApi.prototype.stopTracking = function () { clearInterval(this._timer); };
  TF.LocalApi = LocalApi;

  // Pick the backend: saved setting, then TF_CONFIG.apiBase, then this page's own server, else demo mode.
  // A hosted server can be waking up (cold start): try a few times before falling back to the in-browser snapshot.
  TF.pickApi = function (opts) {
    var cfg = window.TF_CONFIG || {}, base = store('tf-api-base') || cfg.apiBase || '', forced = store('tf-api-mode');
    if (forced === 'demo') return Promise.resolve(new LocalApi());
    var url = (base || (/^https?:/.test(location.protocol) ? location.origin : '')).replace(/\/$/, '');
    if (!url) return Promise.resolve(new LocalApi());
    var attempts = (opts && opts.attempts) || (base ? 3 : 1);
    function tryOnce(n) {
      var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, base ? 12000 : 2500);
      return fetch(url + '/api/health', ctl ? { signal: ctl.signal, cache: 'no-store' } : {}).then(function (r) { clearTimeout(timer); if (!r.ok) throw 0; return r.json(); })
        .then(function (j) { if (j.status !== 'ok') throw 0; var a = new RemoteApi(base); a.realtime = j.realtime || 'websocket'; return a; })
        .catch(function () {
          clearTimeout(timer);
          if (n + 1 < attempts) return new Promise(function (res) { setTimeout(res, 1500 * (n + 1)); }).then(function () { return tryOnce(n + 1); });
          return new LocalApi();
        });
    }
    return tryOnce(0);
  };
  TF.PERMS = PERMS;
})();
