/* TerraFleet public website: header, live figures, live fleet map and feed, tracking, estimate and contact forms. */
(function () {
  'use strict';
  var TF = window.TF, api = null;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 4000); }
  function fmtTime(iso) { try { var d = new Date(iso); return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }

  var TRUCK = '<path d="M2 7h12v9H2zM14 10h4l4 4v2h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>';
  var SERVICES = [
    ['Full truckload (FTL)', 'A dedicated 53 ft dry van for your freight, dock to dock on the fastest highway route, tracked live the whole way.', TRUCK, 'svc:ftl', 'Price an FTL lane'],
    ['Less than truckload (LTL)', 'Share trailer space and pay for what you ship. Consolidated at our city hubs and delivered on planned multi-stop runs.', '<path d="M2 7h12v9H2zM14 10h4l4 4v2h-8z"/><path d="M5 10h3v3H5zM9 10h3v3H9z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>', 'svc:ltl', 'Price an LTL shipment'],
    ['Expedited team drivers', 'Two drivers, one truck, no rest stops lost: coast to coast in about four days for time-critical loads.', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 'svc:expedited', 'Price an expedited run'],
    ['Temperature controlled', 'Reefer trailers for food, pharma and chemicals, with set-point monitoring from pickup to delivery.', '<path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11"/>', 'svc:reefer', 'Price a reefer load'],
    ['Weather-aware routing', 'Storms, floods, wildfires, landslides and closures are on our map. Affected trucks are detoured over real alternate roads.', '<path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/><path d="M11 13l-2 4h4l-2 4"/>', '#live', 'See live detours'],
    ['Cross-dock and warehousing', 'Hubs in every major US city for storage, cross-docking and final-mile delivery close to your customers.', '<path d="M3 10l9-6 9 6v10H3z"/><path d="M7 20v-6h10v6M7 17h10"/>', 'contact:warehousing', 'Talk to our team']
  ];
  var FEATURES = [
    ['Live truck tracking', 'Every truck reports its position on real highways, with speed, progress and ETA for each stop.', '#live', 'Watch the fleet'],
    ['Road-network routing', 'Routes follow interstates and state highways, with distances measured on the road, in km and miles.', '#track', 'Follow a route'],
    ['Automatic detours', 'A closure or severe hazard on the road triggers a detour over alternate roads, with the extra distance shown.', '#main', 'See detours on the map'],
    ['Live ETAs', 'Arrival times recalculate as trucks move, for every remaining stop.', '#track', 'Check an ETA'],
    ['Alerts', 'Trucks inside hazard areas, late runs and detours are flagged at once to dispatch.', 'app.html', 'Open the console'],
    ['Roles and access', 'Admins, dispatchers and viewers each see and do only what they should.', 'app.html', 'Sign in']
  ];
  var PLACES = [];
  // FTL/LTL/expedited/reefer: base fee, $ per 1,000 kg-km, road km driven per day (11 h hours-of-service; teams drive ~2x)
  var RATES = { ftl: { base: 250, perKgK: 0.11, kmDay: 800 }, ltl: { base: 95, perKgK: 0.16, kmDay: 560 },
    expedited: { base: 450, perKgK: 0.2, kmDay: 1500 }, reefer: { base: 320, perKgK: 0.14, kmDay: 780 } };
  var ROAD_FACTOR = 1.2; // typical highway distance vs straight line in the US

  function render() {
    $('#serviceCards').innerHTML = SERVICES.map(function (s) {
      var act = s[3], href = act.indexOf('svc:') === 0 ? '#quote' : act.indexOf('contact:') === 0 ? '#contact' : act;
      return '<a class="svc" href="' + href + '" data-act="' + act + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + s[2] + '</svg><h3>' + s[0] + '</h3><p>' + s[1] + '</p><span class="more">' + s[4] + ' &rarr;</span></a>';
    }).join('');
    $('#features').innerHTML = FEATURES.map(function (f) { return '<a class="feat" href="' + f[2] + '"><h3>' + f[0] + '</h3><p>' + f[1] + '</p><span class="more">' + f[3] + ' &rarr;</span></a>'; }).join('');
    $('#year').textContent = new Date().getFullYear();
  }

  /* header */
  function header() {
    var hdr = $('.hdr'), burger = $('#burger'), nav = $('#nav');
    addEventListener('scroll', function () { hdr.classList.toggle('scrolled', scrollY > 10); }, { passive: true });
    burger.onclick = function () { var open = !nav.classList.contains('open'); nav.classList.toggle('open', open); burger.setAttribute('aria-expanded', String(open)); burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); };
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) { nav.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); } });
    if (window.IntersectionObserver) {
      var links = {}; $$('.nav a[href^="#"]').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting && links[e.target.id]) { $$('.nav a').forEach(function (a) { a.classList.remove('on'); }); links[e.target.id].classList.add('on'); } });
      }, { rootMargin: '-45% 0px -50% 0px' });
      Object.keys(links).forEach(function (id) { var s = document.getElementById(id); if (s) io.observe(s); });
    }
  }

  /* live figures and hubs */
  function loadNetwork() {
    api.network().then(function (n) {
      $$('#stats [data-k]').forEach(function (b) { b.textContent = n[b.dataset.k] == null ? '0' : n[b.dataset.k]; });
      var org = String(n.organization || 'TerraFleet').replace(/\s*\(demo\)\s*/i, ' ').trim();
      $('#statsNote').textContent = api.mode === 'demo' ? 'Reconnecting to the operations database\u2026 figures shown are the latest network snapshot.' : 'Live figures from the ' + org + ' operations database \u00b7 updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      HUBS = n.hubs.slice().sort(function (a, b) { return a.code < b.code ? -1 : 1; });
      $('#hubCount').textContent = HUBS.length;
      hubList();
      setPlaces(n.hubs);
      // content above the target loaded after the browser jumped to #section: line it up again
      var id = location.hash.slice(1); if (id && /^[a-z]+$/.test(id) && performance.now() < 15000) { var el = document.getElementById(id); if (el) el.scrollIntoView(); }
    }).catch(function () { $('#statsNote').textContent = 'Live figures are unavailable right now.'; });
  }

  var HUBS = [];
  function hubList() {
    var q = ($('#hubFilter').value || '').trim().toLowerCase();
    var rows = HUBS.filter(function (h) { return !q || (h.code + ' ' + h.name).toLowerCase().indexOf(q) >= 0; });
    $('#hubList').innerHTML = rows.map(function (h) {
      return '<li><button type="button" class="hub-go" data-hub="' + esc(h.code) + '" title="Show ' + esc(h.name) + ' on the live map"><b>' + esc(h.code) + '</b>' + esc(h.name) + '</button>' +
        '<button type="button" class="hub-ship" data-ship="' + esc(h.name) + '">Ship from here</button></li>';
    }).join('') || '<li class="hub-none">No hub matches \u201c' + esc(q) + '\u201d.</li>';
  }
  function scrollToId(id) { if (id === 'top') { scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return; } var el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  function pickService(mode) { var m = $('#qMode'); if (m && mode) { m.value = mode; estimate(); } scrollToId('quote'); setTimeout(function () { $('#qKg').focus({ preventScroll: true }); }, 500); }
  function shipFrom(name) {
    var i = PLACES.findIndex(function (p) { return p[0] === name; }); if (i < 0) return;
    $('#qFrom').value = String(i);
    if ($('#qTo').value === String(i)) $('#qTo').value = String((i + 1) % PLACES.length);
    estimate(); scrollToId('quote'); toast('Pricing a lane from ' + name + '. Pick the destination and weight.');
  }

  /* tracking: live truck position at street level, the road route and every stop */
  var trMap = null, trLayers = null, trMarker = null, trCode = null, trTimer = null, trFollow = true, trAnim = null;
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  function track(code) {
    var msg = $('#trackMsg'); msg.className = 'form-msg'; msg.textContent = '';
    if (!api) { msg.textContent = 'Connecting\u2026'; setTimeout(function () { track(code); }, 400); return; }
    code = (code || '').trim();
    if (!code) { msg.className = 'form-msg err'; msg.textContent = 'Enter a tracking number.'; return; }
    if (!/^[A-Za-z0-9-]{2,20}$/.test(code)) { msg.className = 'form-msg err'; msg.textContent = 'Tracking numbers use letters, digits and hyphens, e.g. P-1001.'; return; }
    msg.textContent = 'Looking up ' + code.toUpperCase() + '\u2026';
    clearInterval(trTimer);
    api.track(code).then(function (t) {
      msg.textContent = '';
      trCode = t.code; trFollow = true; setFollow(true);
      renderTrack(t, true);
      $('#trackResult').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
      trTimer = setInterval(refreshTrack, 5000);
    }).catch(function (e) { msg.className = 'form-msg err'; msg.textContent = e.status === 404 ? 'We could not find ' + code.toUpperCase() + '. Check the number and try again.' : (e.message || 'Tracking is unavailable right now.'); $('#trackResult').hidden = true; $('#trackIdle').hidden = false; });
  }
  function refreshTrack() {
    if (!trCode || document.hidden || $('#trackResult').hidden) return;
    api.track(trCode).then(function (t) { if (t.code === trCode) renderTrack(t, false); }).catch(function () {});
  }
  function renderTrack(t, first) {
    var box = $('#trackResult'); box.hidden = false; $('#trackIdle').hidden = true;
    $('#trCode').textContent = t.code;
    var st = $('#trStatus'); st.className = 'pill ' + t.status; st.textContent = { active: 'In transit', planned: 'Booked', completed: 'Delivered', cancelled: 'Cancelled' }[t.status] || t.status;
    $('#trBar').style.width = Math.max(2, Math.min(100, t.pct)) + '%';
    var done = t.stops.filter(function (s) { return s.delivered; }).length;
    var mi = t.distance_km ? ' \u00b7 ' + Math.round(t.distance_km * 0.621371).toLocaleString() + ' mi by road' : '';
    $('#trLine').textContent = Math.round(t.pct) + '% complete \u00b7 ' + done + ' of ' + t.stops.length + ' stops delivered \u00b7 from ' + t.origin + mi +
      (t.diverted_around.length ? ' \u00b7 detour around ' + t.diverted_around.join(', ') : '');
    var nextMarked = false;
    $('#trStops').innerHTML = t.stops.map(function (s) {
      var cls = s.delivered ? 'done' : (!nextMarked && t.status === 'active' ? (nextMarked = true, 'next') : '');
      return '<li class="' + cls + '"><div><b>' + esc(s.name) + '</b></div><span>' + (s.delivered ? 'Delivered' : s.eta ? 'ETA ' + esc(fmtTime(s.eta)) : 'Scheduled') + '</span></li>';
    }).join('');
    showMap(t, first);
    if (t.status !== 'active') clearInterval(trTimer);
  }
  function setFollow(on) { trFollow = on; var b = $('#trFollow'); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } }
  function splitPath(path, km) {
    var done = [path[0]], acc = 0;
    for (var i = 0; i < path.length - 1; i++) {
      var seg = TF.geo.km(path[i], path[i + 1]);
      if (acc + seg >= km) { var f = seg ? (km - acc) / seg : 0, p = [path[i][0] + (path[i + 1][0] - path[i][0]) * f, path[i][1] + (path[i + 1][1] - path[i][1]) * f]; done.push(p); return [done, [p].concat(path.slice(i + 1))]; }
      acc += seg; done.push(path[i + 1]);
    }
    return [done, [path[path.length - 1]]];
  }
  function ll(c) { return [c[1], c[0]]; }
  function showMap(t, first) {
    var el = $('#trMap'), wrap = $('#trWrap');
    if (!t.path && !t.position) { wrap.hidden = true; return; }
    wrap.hidden = false;
    if (!trMap) {
      var hd = (window.devicePixelRatio || 1) > 1.25;
      trMap = L.map(el, { zoomControl: true, scrollWheelZoom: false, maxZoom: 20, zoomSnap: 0.5 });
      L.tileLayer(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: hd ? 18 : 19, detectRetina: hd, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }).addTo(trMap);
      L.tileLayer(ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Roads &copy; Esri, HERE' }).addTo(trMap);
      L.tileLayer(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19 }).addTo(trMap);
      trLayers = L.layerGroup().addTo(trMap);
      trMap.on('dragstart', function () { if (!trPanning) setFollow(false); });
      $('#trFollow').onclick = function () { setFollow(!trFollow); if (trFollow && trMarker) trMap.flyTo(trMarker.getLatLng(), Math.max(trMap.getZoom(), 17), { duration: 0.8 }); };
      $('#trWhole').onclick = function () { setFollow(false); var b = trLayers._routeBounds; if (b) trMap.flyToBounds(b, { padding: [30, 30], duration: 0.8 }); };
    }
    // route, stops and hub (redrawn each update so delivered stops and the driven part stay current)
    trLayers.clearLayers();
    var pos = t.position, path = t.path;
    if (path && path.length > 1) {
      var parts = pos ? splitPath(path, pos.progress_km || 0) : [t.status === 'completed' ? path : [path[0]], t.status === 'completed' ? [path[path.length - 1]] : path];
      L.polyline(parts[0].map(ll), { color: '#9aa4ad', weight: 6, opacity: 0.9 }).addTo(trLayers);
      L.polyline(parts[1].map(ll), { color: '#0b2545', weight: 8, opacity: 0.55 }).addTo(trLayers);
      L.polyline(parts[1].map(ll), { color: '#F26B1D', weight: 4.5, opacity: 1 }).addTo(trLayers);
      trLayers._routeBounds = L.latLngBounds(path.map(ll));
    }
    if (t.origin_point) L.marker([t.origin_point.lat, t.origin_point.lng], { icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], html: '<div class="tr-hub"></div>' }), title: t.origin }).bindTooltip(esc(t.origin)).addTo(trLayers);
    var nextSet = false;
    t.stops.forEach(function (s, i) {
      if (s.lat == null) return;
      var cls = s.delivered ? 'done' : (!nextSet && t.status === 'active' ? (nextSet = true, 'next') : '');
      L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html: '<div class="tr-stop ' + cls + '">' + (i + 1) + '</div>' }), title: s.name })
        .bindTooltip(esc(s.name) + (s.delivered ? ' \u00b7 delivered' : s.eta ? ' \u00b7 ETA ' + esc(fmtTime(s.eta)) : '')).addTo(trLayers);
    });
    // the truck itself
    var live = $('#trLive');
    if (!pos) {
      if (trMarker) { trMap.removeLayer(trMarker); trMarker = null; }
      live.hidden = true;
      if (first && trLayers._routeBounds) trMap.fitBounds(trLayers._routeBounds, { padding: [30, 30] });
    } else {
      var html = '<div class="tr-truck"><i class="ring"></i><b style="transform:rotate(' + (pos.heading || 0) + 'deg)">' + TF.truckSvg('#F26B1D', 16) + '</b></div>';
      if (!trMarker || first) {
        if (trMarker) trMap.removeLayer(trMarker);
        trMarker = L.marker([pos.lat, pos.lng], { icon: L.divIcon({ className: '', iconSize: [48, 48], iconAnchor: [24, 24], html: html }), zIndexOffset: 1000, title: 'Truck ' + (pos.vehicle || '') }).addTo(trMap);
        trMap.setView([pos.lat, pos.lng], 17);
      } else {
        var b = trMarker.getElement() && trMarker.getElement().querySelector('b'); if (b) b.style.transform = 'rotate(' + (pos.heading || 0) + 'deg)';
        glide(trMarker, [pos.lat, pos.lng]);
      }
      trMarker.bindTooltip((pos.vehicle ? esc(pos.vehicle) + ' ' + esc(pos.vehicle_name || '') + ' \u00b7 ' : '') + Math.round((pos.speed_kmh || 0) * 0.621371) + ' mph', { direction: 'top', offset: [0, -20] });
      live.hidden = false;
      $('#trLiveText').textContent = 'Live \u00b7 ' + (pos.vehicle || 'truck') + ' \u00b7 ' + Math.round((pos.speed_kmh || 0) * 0.621371) + ' mph \u00b7 ' + pos.lat.toFixed(5) + ', ' + pos.lng.toFixed(5);
    }
    setTimeout(function () { trMap.invalidateSize(); }, 60);
  }
  var trPanning = false;
  function glide(marker, to) {
    cancelAnimationFrame(trAnim);
    var from = marker.getLatLng(), t0 = performance.now(), dur = 4800;
    // keep the jump between updates inside the view: zoom out a little if the truck covers too much ground
    if (trFollow) {
      var moved = trMap.distance(from, to), size = trMap.getSize(), viewM = trMap.distance(trMap.containerPointToLatLng([0, size.y / 2]), trMap.containerPointToLatLng([size.x, size.y / 2]));
      if (moved > viewM * 0.3 && trMap.getZoom() > 13) trMap.setZoom(Math.max(13, trMap.getZoom() - Math.ceil(Math.log2(moved / (viewM * 0.3)))), { animate: true });
    }
    (function step(now) {
      var f = Math.min(1, (now - t0) / dur), p = L.latLng(from.lat + (to[0] - from.lat) * f, from.lng + (to[1] - from.lng) * f);
      marker.setLatLng(p);
      if (trFollow && !trPanning) {
        var inner = trMap.getBounds().pad(-0.3);
        if (!inner.contains(p)) { trPanning = true; trMap.panTo(p, { animate: true, duration: 0.6 }); trMap.once('moveend', function () { trPanning = false; }); }
      }
      if (f < 1) trAnim = requestAnimationFrame(step);
    })(t0);
  }

  /* estimate */
  function setPlaces(hubs) {
    PLACES = hubs.map(function (h) { return [h.name, h.lng, h.lat]; }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var opts = PLACES.map(function (p, i) { return '<option value="' + i + '">' + esc(p[0]) + '</option>'; }).join('');
    $('#qFrom').innerHTML = opts; $('#qTo').innerHTML = opts;
    var find = function (re, d) { for (var i = 0; i < PLACES.length; i++) if (re.test(PLACES[i][0])) return i; return d; };
    $('#qFrom').value = String(find(/Chicago/, 0)); $('#qTo').value = String(find(/Atlanta/, Math.min(1, PLACES.length - 1)));
    estimate();
  }
  function estimate() {
    var out = $('#qOut');
    if (PLACES.length < 2) { out.innerHTML = '<div style="grid-column:1/-1">Loading our hub network\u2026</div>'; return null; }
    var a = PLACES[+$('#qFrom').value], b = PLACES[+$('#qTo').value], mode = $('#qMode').value, kg = +$('#qKg').value, r = RATES[mode];
    if (a === b) { out.innerHTML = '<div style="grid-column:1/-1">Choose two different hubs.</div>'; return null; }
    if (!(kg >= 1 && kg <= 20000)) { out.innerHTML = '<div style="grid-column:1/-1">Enter a weight between 1 and 20,000 kg (one truckload).</div>'; return null; }
    var island = function (p) { return p[2] < 23 || p[2] > 54; };
    if (island(a) !== island(b) || (island(a) && island(b) && Math.abs(a[2] - b[2]) > 10)) { out.innerHTML = '<div style="grid-column:1/-1">There is no road between these hubs. Choose two hubs on the same road network.</div>'; return null; }
    var km = turf.distance(turf.point([a[1], a[2]]), turf.point([b[1], b[2]]), { units: 'kilometers' }) * ROAD_FACTOR;
    var days = Math.max(1, Math.ceil(km / r.kmDay)), price = Math.round(r.base + kg * r.perKgK * km / 1000);
    out.innerHTML = '<div><b>' + Math.round(km).toLocaleString() + ' km</b><span>' + Math.round(km * 0.621371).toLocaleString() + ' mi by road</span></div><div><b>' + days + (days === 1 ? ' day' : ' days') + '</b><span>Transit time</span></div><div><b>US$' + price.toLocaleString() + '</b><span>Indicative price</span></div>';
    return { from: a[0], to: b[0], service: mode, weight_kg: kg, road_km: Math.round(km), transit_days: days, indicative_usd: price };
  }

  function sendInquiry(kind, fields, msgEl, btn, extra) {
    msgEl.className = 'form-msg'; msgEl.textContent = '';
    if (!api) { msgEl.textContent = 'Connecting\u2026 please try again in a moment.'; return; }
    if (api.mode === 'demo') { msgEl.className = 'form-msg err'; msgEl.textContent = 'We cannot reach our servers right now, so your request was not sent. Please try again in a minute.'; reconnect(); return; }
    var d = { kind: kind, name: fields.name.value.trim(), email: fields.email.value.trim(), company: fields.company ? fields.company.value.trim() : '',
      message: fields.message ? fields.message.value.trim() : '', details: extra || {}, website: fields.trap.value };
    if (!d.name) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please enter your name.'; fields.name.focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please enter a valid email address.'; fields.email.focus(); return; }
    if (kind === 'contact' && d.message.length < 5) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please add a short message.'; fields.message.focus(); return; }
    btn.disabled = true;
    api.createInquiry(d).then(function () {
      btn.disabled = false;
      msgEl.className = 'form-msg ok';
      msgEl.textContent = 'Thank you, ' + d.name.split(' ')[0] + '. Your ' + (kind === 'quote' ? 'quote request' : 'message') + ' has reached our team and you will hear from us at ' + d.email + ' within one business day.';
      ['name', 'email', 'company', 'message'].forEach(function (k) { if (fields[k]) fields[k].value = ''; });
    }).catch(function (e) { btn.disabled = false; msgEl.className = 'form-msg err'; msgEl.textContent = e.message || 'Sending failed. Please try again.'; });
  }

  var shipSig = '';
  function shipList(d) {
    var rows = d.trucks.filter(function (t) { return t.plan; }).sort(function (a, b) { return a.plan < b.plan ? -1 : 1; }).slice(0, 8);
    var sig = rows.map(function (t) { return t.plan + Math.round(t.pct) + t.status; }).join('|'); if (sig === shipSig) return; shipSig = sig;
    $('#shipList').innerHTML = rows.map(function (t) {
      return '<li><button type="button" data-track="' + esc(t.plan) + '"><b>' + esc(t.plan) + '</b><span>' + esc(t.route || (t.origin + ' run')) + '</span>' +
        '<i class="tst ' + (t.status === 'delayed' ? 'delayed' : '') + '">' + (t.status === 'delayed' ? 'Delayed' : Math.round(t.pct) + '%') + '</i></button></li>';
    }).join('') || '<li class="muted small">No shipments on the road right now.</li>';
  }
  function setMode() {
    var live = api.mode !== 'demo';
    $('#modeNote').innerHTML = live ? '<span class="sys ok"></span>All systems operational' : '<span class="sys warn"></span>Reconnecting to live data\u2026';
    var d = $('#apiDocs'); if (live) { d.href = (api.base || location.origin) + '/docs'; d.hidden = false; } else d.hidden = true;
  }
  /* If the server was unreachable at load, keep checking and reload once it answers so everything is live. */
  var reconnecting = false;
  function reconnect() {
    if (reconnecting) return; reconnecting = true;
    (function again(delay) {
      setTimeout(function () {
        TF.pickApi({ attempts: 1 }).then(function (a) { if (a.mode !== 'demo') location.reload(); else again(Math.min(delay * 2, 60000)); });
      }, delay);
    })(5000);
  }

  function bind() {
    $('#heroTrack').onsubmit = function (e) { e.preventDefault(); var c = $('#heroCode').value; $('#trackCode').value = c; location.hash = 'track'; track(c); };
    $$('.chip').forEach(function (c) { c.onclick = function () { $('#heroCode').value = c.dataset.code; $('#trackCode').value = c.dataset.code; location.hash = 'track'; track(c.dataset.code); }; });
    $('#shipList').addEventListener('click', function (e) { var b = e.target.closest('[data-track]'); if (b) { $('#trackCode').value = b.dataset.track; track(b.dataset.track); } });
    $('#trackForm').onsubmit = function (e) { e.preventDefault(); track($('#trackCode').value); };
    ['qFrom', 'qTo', 'qMode', 'qKg'].forEach(function (id) { $('#' + id).addEventListener('input', estimate); });
    $('#quoteForm').onsubmit = function (e) {
      e.preventDefault(); var est = estimate();
      if (!est) { $('#qMsg').className = 'form-msg err'; $('#qMsg').textContent = 'Fix the lane or weight first.'; return; }
      sendInquiry('quote', { name: $('#qName'), email: $('#qEmail'), trap: $('#qWeb') }, $('#qMsg'), $('#quoteForm button[type=submit]'), est);
    };
    $('#hubFilter').addEventListener('input', hubList);
    $('#hubList').addEventListener('click', function (e) {
      var s = e.target.closest('[data-ship]'); if (s) { shipFrom(s.dataset.ship); return; }
      var g = e.target.closest('[data-hub]'); if (!g) return;
      var h = HUBS.filter(function (x) { return x.code === g.dataset.hub; })[0];
      if (h && TF.liveFleet) { scrollToId('top'); TF.liveFleet.focusPoint(h.lat, h.lng, h.code + ' ' + h.name); }
    });
    // service cards, footer service links and step cards: real actions
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-act], [data-svc], [data-focus]'); if (!a) return;
      var act = a.dataset.act || (a.dataset.svc ? 'svc:' + a.dataset.svc : '');
      if (act.indexOf('svc:') === 0) { e.preventDefault(); pickService(act.slice(4)); }
      else if (act.indexOf('contact:') === 0) {
        e.preventDefault(); var m = $('#cMsg');
        if (m && !m.value) m.value = 'We are looking for cross-dock and warehousing capacity near: ';
        scrollToId('contact'); setTimeout(function () { m.focus({ preventScroll: true }); m.setSelectionRange(m.value.length, m.value.length); }, 500);
      } else if (a.dataset.focus) { e.preventDefault(); scrollToId('hubPanel'); setTimeout(function () { $('#' + a.dataset.focus).focus({ preventScroll: true }); }, 500); }
    });
    $('#contactForm').onsubmit = function (e) {
      e.preventDefault();
      sendInquiry('contact', { name: $('#cName'), email: $('#cEmail'), company: $('#cCompany'), message: $('#cMsg'), trap: $('#cWeb') }, $('#cOut'), $('#contactForm button[type=submit]'));
    };
  }

  document.addEventListener('DOMContentLoaded', function () {
    render(); header(); bind(); estimate();
    TF.pickApi().then(function (a) {
      api = a;
      setMode();
      if (api.mode === 'demo') { api.startTracking(function () {}); reconnect(); } // keep the snapshot fleet moving while the server reconnects
      loadNetwork();
      TF.liveFleet = TF.LiveFleet(api, { onTrack: function (code) { $('#trackCode').value = code; location.hash = 'track'; track(code); }, onData: shipList });
      var m = /^#track=([A-Za-z0-9-]+)$/.exec(location.hash); if (m) { $('#trackCode').value = m[1]; track(m[1]); }
    });
  });
})();
