/* TerraFleet public website: header, live figures, tracking, estimate and contact forms. */
(function () {
  'use strict';
  var TF = window.TF, api = null;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 4000); }
  function fmtTime(iso) { try { var d = new Date(iso); return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }

  var SERVICES = [
    ['Road freight', 'Full and part loads across the region, with every truck tracked live and rerouted around closures.', '<path d="M2 7h12v9H2zM14 10h4l4 4v2h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>'],
    ['Air freight', 'Express and consolidated air cargo on major trade lanes for time-critical shipments.', '<path d="M2 16l20-6-3-2-6 2-5-6-2 1 3 6-5 2-2-2-1 1 2 3z"/>'],
    ['Ocean freight', 'FCL and LCL container shipping between the main ports, with port-to-door delivery.', '<path d="M3 14h18l-2 5H5z"/><path d="M6 14V9h12v5M10 9V5h4v4"/><path d="M2 21c2 0 2-1 4-1s2 1 4 1 2-1 4-1 2 1 4 1 2-1 4-1"/>'],
    ['Warehousing', 'Regional hubs for storage, cross-docking and order fulfilment close to your customers.', '<path d="M3 10l9-6 9 6v10H3z"/><path d="M7 20v-6h10v6M7 17h10"/>'],
    ['Last-mile delivery', 'Planned multi-drop routes with delivery windows and stop-by-stop confirmation.', '<path d="M12 21s-7-7.5-7-12a7 7 0 0114 0c0 4.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>'],
    ['Customs and compliance', 'Documentation and clearance support so cross-border cargo keeps moving.', '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13l2 2 4-4"/>']
  ];
  var FEATURES = [
    ['Satellite tracking', 'Every vehicle on high-resolution Esri imagery, with live position, speed and ETA.'],
    ['Weather rerouting', 'Severe storms and road closures block a route; it is diverted around them automatically.'],
    ['Optimised stops', 'Drop points are ordered for the shortest route from the starting hub.'],
    ['Live ETAs', 'Arrival times recalculate as vehicles move, for every remaining stop.'],
    ['Alerts', 'Vehicles inside hazard areas, late runs and diversions are flagged at once.'],
    ['Roles and access', 'Admins, dispatchers and viewers each see and do only what they should.']
  ];
  var PLACES = [
    ['Houston, USA', -95.37, 29.76], ['Los Angeles, USA', -118.24, 34.05], ['New York, USA', -74.0, 40.71], ['Panama City, Panama', -79.52, 8.98],
    ['Santos, Brazil', -46.33, -23.96], ['Rotterdam, Netherlands', 4.48, 51.92], ['Hamburg, Germany', 9.99, 53.55], ['Lagos, Nigeria', 3.38, 6.52],
    ['Cape Town, South Africa', 18.42, -33.92], ['Dubai, UAE', 55.27, 25.2], ['Karachi, Pakistan', 67.0, 24.86], ['Lahore, Pakistan', 74.35, 31.55],
    ['Mumbai, India', 72.88, 19.08], ['Singapore', 103.82, 1.35], ['Shanghai, China', 121.47, 31.23], ['Tokyo, Japan', 139.69, 35.69], ['Sydney, Australia', 151.21, -33.87],
    ['Baton Rouge, USA', -91.19, 30.45], ['Dallas, USA', -96.8, 32.78], ['New Orleans, USA', -90.07, 29.95]
  ];
  var RATES = { ocean: { base: 350, perKgK: 0.045, kmDay: 650, extra: 4, factor: 1.3 }, air: { base: 120, perKgK: 0.95, kmDay: 9000, extra: 1, factor: 1.05 }, road: { base: 90, perKgK: 0.14, kmDay: 650, extra: 1, factor: 1.25 } };

  function render() {
    $('#serviceCards').innerHTML = SERVICES.map(function (s) { return '<article class="svc"><svg viewBox="0 0 24 24" aria-hidden="true">' + s[2] + '</svg><h3>' + s[0] + '</h3><p>' + s[1] + '</p></article>'; }).join('');
    $('#features').innerHTML = FEATURES.map(function (f) { return '<div class="feat"><h3>' + f[0] + '</h3><p>' + f[1] + '</p></div>'; }).join('');
    var opts = PLACES.map(function (p, i) { return '<option value="' + i + '">' + esc(p[0]) + '</option>'; }).join('');
    $('#qFrom').innerHTML = opts; $('#qTo').innerHTML = opts; $('#qFrom').value = '10'; $('#qTo').value = '9';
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
      $('#statsNote').textContent = api.mode === 'demo' ? 'Demo network: figures from the sample operations data in this browser.' : 'Live figures from the ' + n.organization + ' operations database.';
      $('#hubList').innerHTML = n.hubs.map(function (h) { return '<li><b>' + esc(h.code) + '</b>' + esc(h.name) + '</li>'; }).join('');
    }).catch(function () { $('#statsNote').textContent = 'Live figures are unavailable right now.'; });
  }

  /* tracking */
  var trMap = null, trMarker = null;
  function track(code) {
    var msg = $('#trackMsg'); msg.className = 'form-msg'; msg.textContent = '';
    if (!api) { msg.textContent = 'Connecting\u2026'; setTimeout(function () { track(code); }, 400); return; }
    code = (code || '').trim();
    if (!code) { msg.className = 'form-msg err'; msg.textContent = 'Enter a tracking number.'; return; }
    if (!/^[A-Za-z0-9-]{2,20}$/.test(code)) { msg.className = 'form-msg err'; msg.textContent = 'Tracking numbers use letters, digits and hyphens, e.g. P-1001.'; return; }
    msg.textContent = 'Looking up ' + code.toUpperCase() + '\u2026';
    api.track(code).then(function (t) {
      msg.textContent = '';
      var box = $('#trackResult'); box.hidden = false;
      $('#trCode').textContent = t.code;
      var st = $('#trStatus'); st.className = 'pill ' + t.status; st.textContent = { active: 'In transit', planned: 'Booked', completed: 'Delivered', cancelled: 'Cancelled' }[t.status] || t.status;
      $('#trBar').style.width = Math.max(2, Math.min(100, t.pct)) + '%';
      var done = t.stops.filter(function (s) { return s.delivered; }).length;
      $('#trLine').textContent = Math.round(t.pct) + '% complete \u00b7 ' + done + ' of ' + t.stops.length + ' stops delivered \u00b7 from ' + t.origin +
        (t.diverted_around.length ? ' \u00b7 rerouted around ' + t.diverted_around.join(', ') : '');
      var nextMarked = false;
      $('#trStops').innerHTML = t.stops.map(function (s) {
        var cls = s.delivered ? 'done' : (!nextMarked && t.status === 'active' ? (nextMarked = true, 'next') : '');
        return '<li class="' + cls + '"><div><b>' + esc(s.name) + '</b></div><span>' + (s.delivered ? 'Delivered' : s.eta ? 'ETA ' + esc(fmtTime(s.eta)) : 'Scheduled') + '</span></li>';
      }).join('');
      showMap(t);
      box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
    }).catch(function (e) { msg.className = 'form-msg err'; msg.textContent = e.status === 404 ? 'We could not find ' + code.toUpperCase() + '. Check the number and try again.' : (e.message || 'Tracking is unavailable right now.'); $('#trackResult').hidden = true; });
  }
  function showMap(t) {
    var el = $('#trMap');
    if (!t.position) { el.hidden = true; return; }
    el.hidden = false;
    if (!trMap) {
      trMap = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, maxZoom: 18 });
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }).addTo(trMap);
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18 }).addTo(trMap);
    }
    var icon = L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17], html: '<div style="width:34px;height:34px;border-radius:50%;background:#F26B1D;border:3px solid #fff;box-shadow:0 0 0 6px rgba(242,107,29,.35);display:grid;place-items:center"><svg width="18" height="14" viewBox="0 0 34 22"><rect x="1" y="3" width="20" height="13" rx="2" fill="#fff"/><path d="M21 7h6l5 5v4H21z" fill="#fff"/></svg></div>' });
    if (trMarker) trMap.removeLayer(trMarker);
    trMarker = L.marker([t.position.lat, t.position.lng], { icon: icon, title: 'Approximate vehicle position' }).addTo(trMap).bindTooltip('Approximate position of ' + esc(t.code));
    trMap.setView([t.position.lat, t.position.lng], 8);
    setTimeout(function () { trMap.invalidateSize(); }, 60);
  }

  /* estimate */
  function estimate() {
    var a = PLACES[+$('#qFrom').value], b = PLACES[+$('#qTo').value], mode = $('#qMode').value, kg = +$('#qKg').value, out = $('#qOut'), r = RATES[mode];
    if (a === b) { out.innerHTML = '<div style="grid-column:1/-1">Choose two different places.</div>'; return null; }
    if (!(kg >= 1 && kg <= 100000)) { out.innerHTML = '<div style="grid-column:1/-1">Enter a weight between 1 and 100,000 kg.</div>'; return null; }
    var gc = turf.distance(turf.point([a[1], a[2]]), turf.point([b[1], b[2]]), { units: 'kilometers' }), km = gc * r.factor;
    if (mode === 'road' && gc > 3500) { out.innerHTML = '<div style="grid-column:1/-1">Road freight is not offered on this lane. Choose ocean or air.</div>'; return null; }
    if (mode === 'ocean' && gc < 300) { out.innerHTML = '<div style="grid-column:1/-1">These places are too close for ocean freight. Choose road.</div>'; return null; }
    var days = Math.max(1, Math.ceil(km / r.kmDay + r.extra)), price = Math.round(r.base + kg * r.perKgK * km / 1000);
    out.innerHTML = '<div><b>' + Math.round(km).toLocaleString() + ' km</b><span>Est. distance</span></div><div><b>' + days + (days === 1 ? ' day' : ' days') + '</b><span>Transit time</span></div><div><b>US$' + price.toLocaleString() + '</b><span>Indicative price</span></div>';
    return { from: a[0], to: b[0], mode: mode, weight_kg: kg, distance_km: Math.round(km), transit_days: days, indicative_usd: price };
  }

  function sendInquiry(kind, fields, msgEl, btn, extra) {
    msgEl.className = 'form-msg'; msgEl.textContent = '';
    if (!api) { msgEl.textContent = 'Connecting\u2026 please try again in a moment.'; return; }
    var d = { kind: kind, name: fields.name.value.trim(), email: fields.email.value.trim(), company: fields.company ? fields.company.value.trim() : '',
      message: fields.message ? fields.message.value.trim() : '', details: extra || {}, website: fields.trap.value };
    if (!d.name) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please enter your name.'; fields.name.focus(); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please enter a valid email address.'; fields.email.focus(); return; }
    if (kind === 'contact' && d.message.length < 5) { msgEl.className = 'form-msg err'; msgEl.textContent = 'Please add a short message.'; fields.message.focus(); return; }
    btn.disabled = true;
    api.createInquiry(d).then(function () {
      btn.disabled = false;
      msgEl.className = 'form-msg ok';
      msgEl.textContent = api.mode === 'demo' ? 'Saved. In this demo the request is stored in your browser and appears in the console under Requests.' : 'Thank you. Your request has reached our team and you will hear from us within one business day.';
      ['name', 'email', 'company', 'message'].forEach(function (k) { if (fields[k]) fields[k].value = ''; });
    }).catch(function (e) { btn.disabled = false; msgEl.className = 'form-msg err'; msgEl.textContent = e.message || 'Sending failed. Please try again.'; });
  }

  function bind() {
    $('#heroTrack').onsubmit = function (e) { e.preventDefault(); var c = $('#heroCode').value; $('#trackCode').value = c; location.hash = 'track'; track(c); };
    $$('.chip').forEach(function (c) { c.onclick = function () { $('#heroCode').value = c.dataset.code; $('#trackCode').value = c.dataset.code; location.hash = 'track'; track(c.dataset.code); }; });
    $('#trackForm').onsubmit = function (e) { e.preventDefault(); track($('#trackCode').value); };
    ['qFrom', 'qTo', 'qMode', 'qKg'].forEach(function (id) { $('#' + id).addEventListener('input', estimate); });
    $('#quoteForm').onsubmit = function (e) {
      e.preventDefault(); var est = estimate();
      if (!est) { $('#qMsg').className = 'form-msg err'; $('#qMsg').textContent = 'Fix the lane or weight first.'; return; }
      sendInquiry('quote', { name: $('#qName'), email: $('#qEmail'), trap: $('#qWeb') }, $('#qMsg'), $('#quoteForm button[type=submit]'), est);
    };
    $('#contactForm').onsubmit = function (e) {
      e.preventDefault();
      sendInquiry('contact', { name: $('#cName'), email: $('#cEmail'), company: $('#cCompany'), message: $('#cMsg'), trap: $('#cWeb') }, $('#cOut'), $('#contactForm button[type=submit]'));
    };
  }

  document.addEventListener('DOMContentLoaded', function () {
    render(); header(); bind(); estimate();
    try { TF.Globe(document.getElementById('globe')); } catch (e) { /* globe is decorative */ }
    TF.pickApi().then(function (a) {
      api = a;
      $('#modeNote').textContent = api.mode === 'demo' ? 'Demo mode: sample data stored in your browser' : 'Connected to the live database';
      if (api.mode !== 'demo') { var d = $('#apiDocs'); d.href = (api.base || location.origin) + '/docs'; d.hidden = false; }
      else api.startTracking(function () {}); // keep the demo fleet moving so tracking shows live progress
      loadNetwork();
      var m = /^#track=([A-Za-z0-9-]+)$/.exec(location.hash); if (m) { $('#trackCode').value = m[1]; track(m[1]); }
    });
  });
})();
