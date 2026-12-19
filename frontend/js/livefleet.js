/* TerraFleet website: live road-fleet map (hero), activity feed and truck table.
   Polls /api/public/live (or the demo data) and animates trucks smoothly between updates. */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var POLL_MS = 5000, ROUTES_MS = 60000;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s) { return document.querySelector(s); }
  function mi(km) { return Math.round((+km || 0) * 0.621371).toLocaleString(); }
  function color(st) { return st === 'delayed' ? '#ffc83d' : st === 'en_route' ? '#3ddc84' : st === 'maintenance' ? '#ff4d4d' : '#9aa4ad'; }
  function icon(t) {
    var c = color(t.status), moving = !!t.plan;
    return L.divIcon({ className: 'lf-truck' + (moving ? '' : ' idle'), iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<span class="lf-t" style="--c:' + c + '"><i class="lf-halo"></i><b style="transform:rotate(' + (t.heading || 0) + 'deg)">' + TF.truckSvg(c, moving ? 11 : 9) + '</b></span>' });
  }
  function fmtEta(iso) { try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }

  TF.LiveFleet = function (api, opts) {
    opts = opts || {};
    var el = document.getElementById('heroMap'); if (!el || !window.L) return;
    var USA = [[24.4, -125], [49.4, -66.9]], MAXZ = 18;
    var map = L.map(el, { zoomControl: true, attributionControl: true, dragging: true, doubleClickZoom: true, touchZoom: true, boxZoom: true, keyboard: true,
      scrollWheelZoom: false, wheelPxPerZoomLevel: 90, minZoom: 3, maxZoom: MAXZ, zoomSnap: 0.25, worldCopyJump: false })
      .fitBounds(USA, { padding: [6, 6] });
    map.zoomControl.setPosition('bottomright');

    /* Basemaps: dark canvas, street map, satellite imagery, and satellite with roads and labels. */
    function tl(path, o) { return L.tileLayer(ESRI + path + '/MapServer/tile/{z}/{y}/{x}', L.extend({ maxZoom: MAXZ }, o)); }
    var IMG = { maxNativeZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' };
    var BASES = {
      dark: { label: 'Dark', make: function () { return [tl('Canvas/World_Dark_Gray_Base', { maxNativeZoom: 16, attribution: '&copy; Esri, HERE, Garmin' }),
        tl('Reference/World_Transportation', { opacity: 0.45, className: 'lf-roads' }), tl('Canvas/World_Dark_Gray_Reference', { maxNativeZoom: 16, opacity: 0.8 })]; } },
      streets: { label: 'Streets', make: function () { return [tl('World_Street_Map', { maxNativeZoom: 19, attribution: '&copy; Esri, HERE, Garmin, OpenStreetMap contributors' })]; } },
      satellite: { label: 'Satellite', make: function () { return [tl('World_Imagery', IMG)]; } },
      hybrid: { label: 'Hybrid', make: function () { return [tl('World_Imagery', IMG), tl('Reference/World_Transportation', { maxNativeZoom: 19, attribution: 'Roads &copy; Esri, HERE' }),
        tl('Reference/World_Boundaries_and_Places', { maxNativeZoom: 19 })]; } }
    };
    var gBase = L.layerGroup().addTo(map), baseKey = null;
    function setBase(k) {
      if (!BASES[k] || k === baseKey) return;
      baseKey = k; gBase.clearLayers();
      BASES[k].make().forEach(function (l) { gBase.addLayer(l); });
      el.classList.toggle('lf-imagery', k === 'satellite' || k === 'hybrid');
      if (sw) {
        [].forEach.call(sw.querySelectorAll('[data-base]'), function (b) { b.setAttribute('aria-checked', b.dataset.base === k ? 'true' : 'false'); });
        sw.querySelector('.lf-cur').textContent = BASES[k].label;
      }
      try { localStorage.setItem('tf.liveBase', k); } catch (e) { /* storage unavailable */ }
    }
    var card = el.parentNode, sw = document.createElement('div');
    sw.className = 'lf-switch';
    sw.innerHTML = '<div class="lf-dd"><button type="button" class="lf-ddbtn" aria-haspopup="true" aria-expanded="false" title="Change map style">' +
      '<span class="lf-ico" aria-hidden="true">\u25a6</span><span class="lf-cur"></span><span class="lf-car" aria-hidden="true">\u25be</span></button>' +
      '<ul class="lf-menu" role="menu" aria-label="Map style">' + Object.keys(BASES).map(function (k) {
        return '<li><button type="button" role="menuitemradio" data-base="' + k + '" aria-checked="false">' + BASES[k].label + '</button></li>'; }).join('') + '</ul></div>' +
      '<button type="button" class="lf-home" title="Reset view to the whole US" aria-label="Reset view">\u2302</button>';
    card.appendChild(sw);
    L.DomEvent.disableClickPropagation(sw); L.DomEvent.disableScrollPropagation(sw);
    var ddBtn = sw.querySelector('.lf-ddbtn');
    function openMenu(on) { sw.classList.toggle('open', on); ddBtn.setAttribute('aria-expanded', on ? 'true' : 'false'); }
    sw.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b === ddBtn) openMenu(!sw.classList.contains('open'));
      else if (b.classList.contains('lf-home')) { openMenu(false); map.flyToBounds(USA, { padding: [6, 6], duration: 0.8 }); }
      else { setBase(b.dataset.base); openMenu(false); }
    });
    document.addEventListener('click', function (e) { if (!sw.contains(e.target)) openMenu(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') openMenu(false); });
    map.on('movestart', function () { openMenu(false); });
    /* Small spinning globe in the top-right corner: US road lanes with moving trucks, plus the live fleet. Drag to spin it. */
    var globe = null, gBox = document.createElement('div');
    gBox.className = 'lf-globe'; gBox.title = 'TerraFleet trucks across the US — drag to spin';
    gBox.innerHTML = '<div class="lf-gtxt"><b>Coast to coast, live</b><span>Every TerraFleet truck on US roads right now. Drag the globe to spin it.</span></div>' +
      '<canvas aria-label="Spinning globe with TerraFleet trucks moving across the US" role="img"></canvas>';
    card.parentNode.insertBefore(gBox, card);
    L.DomEvent.disableClickPropagation(gBox); L.DomEvent.disableScrollPropagation(gBox);
    if (TF.Globe) globe = TF.Globe(gBox.querySelector('canvas'), { mode: 'trucks', minSize: 60 });
    if (!globe) gBox.remove();
    var saved = null; try { saved = localStorage.getItem('tf.liveBase'); } catch (e) { /* storage unavailable */ }
    setBase(BASES[saved] ? saved : 'dark');

    /* Mouse: drag to pan, double-click or +/- to zoom. The scroll wheel zooms once the map is clicked,
       so scrolling the page past the map does not get caught by it; Ctrl + wheel always zooms. */
    var hint = document.createElement('div'); hint.className = 'lf-hint'; hint.textContent = 'Click the map to zoom with the scroll wheel';
    card.appendChild(hint);
    var hintT = null;
    function wheelOn() { if (!map.scrollWheelZoom.enabled()) { map.scrollWheelZoom.enable(); el.classList.add('lf-active'); } hint.classList.remove('show'); }
    function wheelOff() { map.scrollWheelZoom.disable(); el.classList.remove('lf-active'); }
    map.on('click mousedown dragstart', wheelOn);
    el.addEventListener('mouseleave', wheelOff);
    el.addEventListener('wheel', function (e) {
      if (map.scrollWheelZoom.enabled()) return;
      if (e.ctrlKey) { e.preventDefault(); map.setZoomAround(map.mouseEventToContainerPoint(e), map.getZoom() + (e.deltaY < 0 ? 0.5 : -0.5)); return; }
      hint.classList.add('show'); clearTimeout(hintT); hintT = setTimeout(function () { hint.classList.remove('show'); }, 1400);
    }, { passive: false });
    var gRoutes = L.layerGroup().addTo(map), gHaz = L.layerGroup().addTo(map), gHubs = L.layerGroup().addTo(map), gTrucks = L.layerGroup().addTo(map);
    var markers = {}, feed = TF.Activity(60), last = null, filter = '', anim = null, lastRoutes = 0, hubsDrawn = false;

    function popup(t) {
      if (!t.plan) return '<div class="lf-pop"><b>' + esc(t.code) + '</b> ' + esc(t.name) + '<br><span>At base, waiting for the next run</span></div>';
      return '<div class="lf-pop"><b>' + esc(t.code) + '</b> ' + esc(t.name) + '<br><span>' + esc(t.route) + '</span>' +
        '<div class="lf-bar"><i style="width:' + Math.min(100, t.pct) + '%"></i></div>' +
        '<span>From ' + esc(t.origin) + (t.next_stop ? ' \u00b7 next ' + esc(t.next_stop) + (t.eta ? ' at ' + fmtEta(t.eta) : '') : '') + '</span><br>' +
        '<span>' + Math.round(t.pct) + '% of ' + mi(t.road_km) + ' mi by road \u00b7 ' + Math.round((t.speed_kmh || 0) * 0.621371) + ' mph</span>' +
        (t.detour && t.detour.length ? '<br><span class="lf-det">Detour around ' + esc(t.detour.join(', ')) + '</span>' : '') +
        '<br><button type="button" class="lf-track" data-code="' + esc(t.plan) + '">Track ' + esc(t.plan) + '</button></div>';
    }
    map.on('popupopen', function (e) { var b = e.popup.getElement().querySelector('.lf-track'); if (b && opts.onTrack) b.onclick = function () { opts.onTrack(b.dataset.code); }; });

    function drawStatic(d) {
      gHaz.clearLayers();
      (d.hazards || []).forEach(function (h) {
        var c = h.severity === 'high' ? '#ff4d4d' : '#ffc83d';
        L.polygon(h.coords.map(function (p) { return [p[1], p[0]]; }), { color: c, weight: 1.5, dashArray: '4 4', fillColor: c, fillOpacity: 0.12 })
          .bindTooltip(esc(h.name) + (h.detail ? ' \u2014 ' + esc(h.detail) : ''), { sticky: true, className: 'lf-tip' }).addTo(gHaz);
      });
      (d.closures || []).forEach(function (c) {
        L.circle([c.lat, c.lng], { radius: c.radius_km * 1000, color: '#ff4d4d', weight: 2, fillOpacity: 0.2 }).addTo(gHaz);
        L.circleMarker([c.lat, c.lng], { radius: 4, color: '#fff', weight: 1.5, fillColor: '#ff4d4d', fillOpacity: 1 })
          .bindTooltip('\u26a0 ' + esc(c.name) + (c.reason ? ' \u2014 ' + esc(c.reason) : ''), { sticky: true, className: 'lf-tip' }).addTo(gHaz);
      });
      if (!hubsDrawn && d.hubs) {
        hubsDrawn = true;
        d.hubs.forEach(function (h) { L.circleMarker([h.lat, h.lng], { radius: 3.5, color: '#F26B1D', weight: 2, fillColor: '#0B2545', fillOpacity: 1 }).bindTooltip(esc(h.name), { className: 'lf-tip' }).addTo(gHubs); });
      }
      if (d.routes) {
        gRoutes.clearLayers();
        d.routes.forEach(function (r) { L.polyline(r.coords.map(function (p) { return [p[1], p[0]]; }), { color: '#29d3f5', weight: 1.6, opacity: 0.45, interactive: false }).addTo(gRoutes); });
      }
    }

    function animate(targets) {
      cancelAnimationFrame(anim);
      var t0 = performance.now(), from = {};
      Object.keys(targets).forEach(function (k) { var ll = markers[k].getLatLng(); from[k] = [ll.lat, ll.lng]; });
      (function step(now) {
        var f = Math.min(1, (now - t0) / (POLL_MS * 0.95));
        Object.keys(targets).forEach(function (k) {
          var a = from[k], b = targets[k];
          if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 1.5) { markers[k].setLatLng(b); return; } // a new run: jump, do not glide across the map
          markers[k].setLatLng([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
        });
        if (f < 1) anim = requestAnimationFrame(step);
      })(t0);
    }

    function render(d) {
      last = d;
      var targets = {};
      d.trucks.forEach(function (t) {
        var m = markers[t.code];
        if (!m) { m = markers[t.code] = L.marker([t.lat, t.lng], { icon: icon(t), keyboard: false, title: t.code + ' ' + t.name }).addTo(gTrucks).bindPopup(''); m._sig = ''; }
        var sig = t.status + '|' + Math.round(t.heading / 10) + '|' + (t.plan ? 1 : 0);
        if (sig !== m._sig) { m.setIcon(icon(t)); m._sig = sig; }
        m.setPopupContent(popup(t));
        targets[t.code] = [t.lat, t.lng];
      });
      animate(targets);
      if (globe) globe.setTrucks(d.trucks);
      var moving = d.trucks.filter(function (t) { return t.plan; }), late = moving.filter(function (t) { return t.status === 'delayed'; }),
        det = moving.filter(function (t) { return t.detour && t.detour.length; }), roadKm = moving.reduce(function (s, t) { return s + (+t.road_km || 0); }, 0);
      $('#liveSummary').textContent = moving.length + ' trucks on the road \u00b7 ' + late.length + ' delayed \u00b7 ' + det.length + ' on detours';
      var rk = document.querySelector('#stats [data-k="road_km"]'); if (rk) rk.textContent = mi(roadKm);
      var k = $('#liveKpis');
      if (k) k.innerHTML = '<div><b>' + moving.length + '</b><span>On the road</span></div><div><b>' + late.length + '</b><span>Delayed</span></div><div><b>' + det.length + '</b><span>On detours</span></div><div><b>' + mi(roadKm) + '</b><span>Road miles in progress</span></div>';
      feed.update(d.trucks.map(function (t) { return { truck: t.code, name: t.name, plan: t.plan, route: t.route, origin: t.origin, status: t.status, pct: t.pct || 0, next: t.next_stop }; }), d.at);
      var f = $('#liveFeed'); if (f) f.innerHTML = TF.Activity.html(feed.events(), 40);
      var u = $('#feedUpdated'); if (u) u.textContent = 'Updated ' + new Date(d.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      table();
      if (opts.onData) opts.onData(d);
    }

    function table() {
      var body = $('#truckRows'); if (!body || !last) return;
      var q = filter.toLowerCase();
      var rows = last.trucks.filter(function (t) { return t.plan; })
        .filter(function (t) { return !q || [t.code, t.name, t.route, t.origin, t.next_stop].join(' ').toLowerCase().indexOf(q) >= 0; })
        .sort(function (a, b) { return (a.status === 'delayed' ? 0 : 1) - (b.status === 'delayed' ? 0 : 1) || b.pct - a.pct; });
      body.innerHTML = rows.map(function (t) {
        return '<tr data-truck="' + esc(t.code) + '"><td><b>' + esc(t.code) + '</b><small>' + esc(t.name) + '</small></td><td>' + esc(t.route) + '<small>from ' + esc(t.origin) + ' \u00b7 ' + mi(t.road_km) + ' mi</small></td>' +
          '<td>' + esc(t.next_stop || 'Arriving') + (t.eta ? '<small>ETA ' + fmtEta(t.eta) + '</small>' : '') + '</td>' +
          '<td><div class="tbar"><i style="width:' + Math.min(100, t.pct) + '%"></i></div><small>' + Math.round(t.pct) + '%</small></td>' +
          '<td><span class="tst ' + esc(t.status) + '">' + (t.status === 'delayed' ? 'Delayed' : t.detour && t.detour.length ? 'Detour' : 'On schedule') + '</span></td></tr>';
      }).join('') || '<tr><td colspan="5" class="muted">No trucks match.</td></tr>';
    }
    function focusTruck(code) {
      var m = markers[code]; if (!m) return;
      document.getElementById('top').scrollIntoView({ behavior: 'smooth' });
      map.flyTo(m.getLatLng(), 8, { duration: 0.8 }); setTimeout(function () { m.openPopup(); }, 850);
    }
    document.addEventListener('click', function (e) {
      var row = e.target.closest('#truckRows tr[data-truck], #liveFeed li[data-truck]'); if (row) focusTruck(row.dataset.truck);
    });
    var fi = $('#truckFilter'); if (fi) fi.oninput = function () { filter = fi.value; table(); };

    function poll() {
      var want = Date.now() - lastRoutes > ROUTES_MS;
      api.live(want).then(function (d) { if (want) lastRoutes = Date.now(); drawStatic(d); render(d); })
        .catch(function () { $('#liveSummary').textContent = 'Live fleet is unavailable right now. Retrying\u2026'; });
    }
    poll(); setInterval(function () { if (!document.hidden) poll(); }, POLL_MS);
    setTimeout(function () { map.invalidateSize(); }, 200);
    var pin = null;
    return {
      map: map,
      focusPoint: function (lat, lng, label) {
        if (pin) map.removeLayer(pin);
        pin = L.circleMarker([lat, lng], { radius: 9, color: '#fff', weight: 2.5, fillColor: '#F26B1D', fillOpacity: 1 }).addTo(map)
          .bindTooltip(esc(label), { permanent: true, direction: 'top', offset: [0, -10], className: 'lf-tip' });
        setTimeout(function () { map.flyTo([lat, lng], 9, { duration: 1 }); }, 350);
      }
    };
  };
})();
