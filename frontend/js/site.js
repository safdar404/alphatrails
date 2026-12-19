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
    ['Full truckload (FTL)', 'A dedicated 53 ft dry van for your freight, dock to dock on the fastest highway route, tracked live the whole way.', TRUCK],
    ['Less than truckload (LTL)', 'Share trailer space and pay for what you ship. Consolidated at our city hubs and delivered on planned multi-stop runs.', '<path d="M2 7h12v9H2zM14 10h4l4 4v2h-8z"/><path d="M5 10h3v3H5zM9 10h3v3H9z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>'],
    ['Expedited team drivers', 'Two drivers, one truck, no rest stops lost: coast to coast in about four days for time-critical loads.', '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'],
    ['Temperature controlled', 'Reefer trailers for food, pharma and chemicals, with set-point monitoring from pickup to delivery.', '<path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11"/>'],
    ['Weather-aware routing', 'Storms, floods, wildfires, landslides and closures are on our map. Affected trucks are detoured over real alternate roads.', '<path d="M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/><path d="M11 13l-2 4h4l-2 4"/>'],
    ['Cross-dock and warehousing', 'Hubs in every major US city for storage, cross-docking and final-mile delivery close to your customers.', '<path d="M3 10l9-6 9 6v10H3z"/><path d="M7 20v-6h10v6M7 17h10"/>']
  ];
  var FEATURES = [
    ['Live truck tracking', 'Every truck reports its position on real highways, with speed, progress and ETA for each stop.'],
    ['Road-network routing', 'Routes follow interstates and state highways, with distances measured on the road, in km and miles.'],
    ['Automatic detours', 'A closure or severe hazard on the road triggers a detour over alternate roads, with the extra distance shown.'],
    ['Live ETAs', 'Arrival times recalculate as trucks move, for every remaining stop.'],
    ['Alerts', 'Trucks inside hazard areas, late runs and detours are flagged at once to dispatch.'],
    ['Roles and access', 'Admins, dispatchers and viewers each see and do only what they should.']
  ];
  var PLACES = [];
  // FTL/LTL/expedited/reefer: base fee, $ per 1,000 kg-km, road km driven per day (11 h hours-of-service; teams drive ~2x)
  var RATES = { ftl: { base: 250, perKgK: 0.11, kmDay: 800 }, ltl: { base: 95, perKgK: 0.16, kmDay: 560 },
    expedited: { base: 450, perKgK: 0.2, kmDay: 1500 }, reefer: { base: 320, perKgK: 0.14, kmDay: 780 } };
  var ROAD_FACTOR = 1.2; // typical highway distance vs straight line in the US

  function render() {
    $('#serviceCards').innerHTML = SERVICES.map(function (s) { return '<article class="svc"><svg viewBox="0 0 24 24" aria-hidden="true">' + s[2] + '</svg><h3>' + s[0] + '</h3><p>' + s[1] + '</p></article>'; }).join('');
    $('#features').innerHTML = FEATURES.map(function (f) { return '<div class="feat"><h3>' + f[0] + '</h3><p>' + f[1] + '</p></div>'; }).join('');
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
      setPlaces(n.hubs);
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
        TF.pickApi().then(function (a) {
      api = a;
      $('#modeNote').textContent = api.mode === 'demo' ? 'Demo mode: sample data stored in your browser' : 'Connected to the live database';
      if (api.mode !== 'demo') { var d = $('#apiDocs'); d.href = (api.base || location.origin) + '/docs'; d.hidden = false; }
      else api.startTracking(function () {}); // keep the demo fleet moving so tracking shows live progress
      loadNetwork();
      TF.LiveFleet(api, { onTrack: function (code) { $('#trackCode').value = code; location.hash = 'track'; track(code); } });
      var m = /^#track=([A-Za-z0-9-]+)$/.exec(location.hash); if (m) { $('#trackCode').value = m[1]; track(m[1]); }
    });
  });
})();
