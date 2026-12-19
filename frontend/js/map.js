/* TerraFleet map: US-wide high-resolution satellite basemap, road network overlay, operational layers, pick/draw tools. */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});
  var C = { cyan: '#29d3f5', green: '#3ddc84', red: '#ff4d4d', amber: '#ffc83d', white: '#ffffff' };
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var ATTR = 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community';
  var map, bases = {}, L_ = {}, vehMarkers = {}, picking = null, drawing = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ll(c) { return [c[1], c[0]]; }
  function lls(cs) { return cs.map(ll); }

  var ICON = {
    warehouse: '<svg width="30" height="30" viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="4" fill="#000" stroke="#fff" stroke-width="1.6"/><path d="M4.5 11L12 5.5 19.5 11v7.5h-15z M8.5 18.5v-5h7v5" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>',
    pin: function (fill) { return '<svg width="28" height="34" viewBox="0 0 24 30"><path d="M12 29s-9-9.6-9-16a9 9 0 0118 0c0 6.4-9 16-9 16z" fill="#000" stroke="#fff" stroke-width="1.6"/><circle cx="12" cy="12" r="4" fill="' + fill + '"/></svg>'; },
    truck: function (color, heading) {
      return '<div style="transform:rotate(' + ((heading || 0) - 90) + 'deg);width:34px;height:34px;display:grid;place-items:center">' +
        '<svg width="34" height="22" viewBox="0 0 34 22"><rect x="1" y="3" width="20" height="13" rx="2" fill="#000" stroke="' + color + '" stroke-width="2"/>' +
        '<path d="M21 7h6l5 5v4H21z" fill="#000" stroke="' + color + '" stroke-width="2" stroke-linejoin="round"/><circle cx="8" cy="18" r="2.6" fill="' + color + '"/><circle cx="26" cy="18" r="2.6" fill="' + color + '"/></svg></div>';
    },
    x: '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#ff4d4d" stroke="#000" stroke-width="1.5"/><path d="M8 8l8 8M16 8l-8 8" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>'
  };
  var HAZ = { storm: 'Storm', snow: 'Snow', rain: 'Rain', wind: 'Wind', flood: 'Flood', fire: 'Fire' };
  var HAZ_SYM = { storm: '\u26a1', snow: '\u2744', rain: '\u2614', wind: '\u2248', flood: '\u224b', fire: '\u25b2' };
  function divIcon(html, w, h, ax, ay, cls) { return L.divIcon({ className: 'mk' + (cls ? ' ' + cls : ''), html: html, iconSize: [w, h], iconAnchor: [ax, ay] }); }
  function vehColor(st) { return st === 'delayed' ? C.amber : st === 'maintenance' ? C.red : st === 'idle' ? '#cfd8e0' : C.green; }

  /* United States coverage: whole country plus regional jump extents [[south, west], [north, east]]. */
  var USA = [[24.4, -125.0], [49.4, -66.9]];
  var US_LIMITS = [[5, -190], [75, -45]];
  var REGIONS = {
    usa: { name: 'United States (lower 48)', b: USA },
    northeast: { name: 'Northeast', b: [[38.8, -80.6], [47.5, -66.9]] },
    southeast: { name: 'Southeast', b: [[24.4, -91.7], [39.5, -75.4]] },
    midwest: { name: 'Midwest', b: [[36.0, -104.1], [49.4, -80.5]] },
    gulf: { name: 'Texas & Gulf Coast', b: [[25.8, -106.7], [36.6, -88.0]] },
    mountain: { name: 'Mountain West', b: [[36.9, -117.3], [49.0, -102.0]] },
    southwest: { name: 'Southwest', b: [[31.3, -120.0], [37.1, -103.0]] },
    pacific: { name: 'California & Pacific Coast', b: [[32.5, -124.5], [42.0, -114.1]] },
    northwest: { name: 'Pacific Northwest', b: [[42.0, -124.8], [49.0, -116.5]] },
    alaska: { name: 'Alaska', b: [[51.2, -170.0], [71.4, -129.9]] },
    hawaii: { name: 'Hawaii', b: [[18.9, -160.3], [22.3, -154.8]] }
  };
  var HD = (window.devicePixelRatio || 1) > 1.25;

  /* Shared tile options: big keep-buffer, cross-origin and fades so panning and zooming stay smooth. */
  function tiles(url, o) {
    var base = { maxZoom: 21, keepBuffer: 8, updateWhenZooming: false, updateWhenIdle: false, crossOrigin: true, className: '' };
    for (var k in o) base[k] = o[k];
    return L.tileLayer(url, base);
  }

  TF.Map = {
    C: C,
    REGIONS: REGIONS,
    init: function (el) {
      map = L.map(el, {
        zoomControl: false, worldCopyJump: false, minZoom: 3, maxZoom: 21,
        zoomSnap: 0.5, zoomDelta: 0.5, wheelPxPerZoomLevel: 100, wheelDebounceTime: 25,
        inertia: true, inertiaDeceleration: 2600, easeLinearity: 0.2,
        maxBounds: US_LIMITS, maxBoundsViscosity: 0.7, fadeAnimation: true, zoomAnimation: true, markerZoomAnimation: true
      }).fitBounds(USA, { animate: false });
      L.control.zoom({ position: 'bottomleft' }).addTo(map);
      L.control.scale({ position: 'bottomleft', imperial: true, metric: true, maxWidth: 140 }).addTo(map);

      /* Imagery: Esri World Imagery (Maxar / NAIP across the US). On high-DPI screens the next zoom level is
         loaded at half size, so the picture stays sharp instead of being stretched. */
      var imagery = function () {
        return tiles(ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { detectRetina: HD, maxNativeZoom: HD ? 18 : 19,
          attribution: ATTR, className: 'imagery' });
      };
      bases.satellite = L.layerGroup([imagery()]);
      bases.streets = L.layerGroup([tiles(ESRI + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, attribution: 'Streets &copy; Esri, HERE, Garmin, USGS' })]);
      bases.dark = L.layerGroup([tiles(ESRI + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, attribution: 'Base &copy; Esri, HERE, Garmin' })]);
      bases.hybrid = bases.satellite; bases.black = bases.dark; // older saved choices

      /* Road infrastructure and place names as overlays that work on every basemap. */
      map.createPane('roadPane').style.zIndex = 250;
      map.createPane('labelPane').style.zIndex = 260;
      map.getPane('roadPane').style.pointerEvents = 'none';
      map.getPane('labelPane').style.pointerEvents = 'none';
      L_.roads = tiles(ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { pane: 'roadPane', maxNativeZoom: 19, className: 'roads', attribution: 'Roads &copy; Esri, HERE, USDOT' }).addTo(map);
      L_.labels = tiles(ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { pane: 'labelPane', maxNativeZoom: 19, className: 'places' }).addTo(map);

      map.createPane('hazardPane').style.zIndex = 410;
      map.createPane('routePane').style.zIndex = 420;
      L_.hazards = L.layerGroup().addTo(map);
      L_.closures = L.layerGroup().addTo(map);
      L_.routes = L.layerGroup().addTo(map);
      L_.warehouses = L.markerClusterGroup({ maxClusterRadius: 45, showCoverageOnHover: false }).addTo(map);
      L_.drops = L.markerClusterGroup({ maxClusterRadius: 45, showCoverageOnHover: false }).addTo(map);
      L_.vehicles = L.layerGroup().addTo(map);
      L_.draft = L.layerGroup().addTo(map);
      this.setBase('satellite');
      var zl = function () { var z = map.getZoom(), c = map.getContainer(); c.classList.toggle('z-low', z < 7); c.classList.toggle('z-xlow', z < 5.5); };
      map.on('zoomend', zl); zl();
      map.on('click', function (e) {
        if (picking) { var cb = picking; TF.Map.stopPick(); cb(e.latlng); }
        else if (drawing) { drawing.pts.push([e.latlng.lng, e.latlng.lat]); drawing.redraw(); }
      });
      this._wireTools();
      return map;
    },
    map: function () { return map; },
    setBase: function (name) {
      if (!bases[name]) name = 'satellite';
      Object.keys(bases).forEach(function (k) { map.removeLayer(bases[k]); });
      bases[name].addTo(map);
      var c = map.getContainer();
      c.classList.toggle('base-dark', bases[name] === bases.dark);
      c.classList.toggle('base-streets', name === 'streets');
    },
    /* Jump to the whole USA or one region. */
    region: function (key) {
      var r = REGIONS[key] || REGIONS.usa;
      map.flyToBounds(r.b, { duration: 0.9, easeLinearity: 0.2, padding: [30, 30] });
    },
    toggle: function (layer, on) { if (L_[layer]) { if (on) map.addLayer(L_[layer]); else map.removeLayer(L_[layer]); } },
    _wireTools: function () {
      var sel = document.getElementById('regionSelect'), usa = document.getElementById('fitUsa'), coords = document.getElementById('coords');
      if (sel) {
        sel.innerHTML = '<option value="">Jump to region\u2026</option>' + Object.keys(REGIONS).map(function (k) { return '<option value="' + k + '">' + esc(REGIONS[k].name) + '</option>'; }).join('');
        sel.onchange = function () { if (sel.value) TF.Map.region(sel.value); sel.value = ''; };
      }
      if (usa) usa.onclick = function () { TF.Map.region('usa'); };
      if (coords) {
        var show = function (ll) {
          coords.textContent = (ll ? Math.abs(ll.lat).toFixed(5) + '\u00b0' + (ll.lat >= 0 ? 'N' : 'S') + '  ' + Math.abs(ll.lng).toFixed(5) + '\u00b0' + (ll.lng >= 0 ? 'E' : 'W') + '  \u00b7  ' : '') + 'Zoom ' + map.getZoom().toFixed(1);
        };
        map.on('mousemove', function (e) { show(e.latlng); });
        map.on('zoomend', function () { show(null); }); show(null);
      }
    },

    renderPlaces: function (warehouses, drops, dropState, onClick) {
      L_.warehouses.clearLayers(); L_.drops.clearLayers();
      warehouses.forEach(function (w) {
        L.marker([w.lat, w.lng], { icon: divIcon(ICON.warehouse, 30, 30, 15, 15, 'wh'), title: w.code + ' ' + w.name })
          .bindTooltip(esc(w.code) + ' \u00b7 ' + esc(w.name), { permanent: true, direction: 'right', offset: [14, 0], className: 'lbl wh' })
          .on('click', function () { onClick('warehouse', w); }).addTo(L_.warehouses);
      });
      drops.forEach(function (d) {
        var st = dropState[d.id], fill = st === 'done' ? C.green : st === 'next' ? C.amber : st === 'pending' ? '#9aa4ad' : C.cyan;
        L.marker([d.lat, d.lng], { icon: divIcon(ICON.pin(fill), 28, 34, 14, 32), title: d.code + ' ' + d.name })
          .bindTooltip(esc(d.code), { permanent: true, direction: 'top', offset: [0, -30], className: 'lbl plain' })
          .on('click', function () { onClick('drop', d); }).addTo(L_.drops);
      });
    },

    renderVehicles: function (vehicles, labelFor, onClick) {
      var seen = {};
      vehicles.forEach(function (v) {
        if (v.lat == null || v.lng == null) return;
        seen[v.id] = 1;
        var lab = labelFor(v), icon = divIcon(ICON.truck(vehColor(v.status), v.heading), 34, 34, 17, 17, 'veh'), m = vehMarkers[v.id];
        if (!m) {
          m = vehMarkers[v.id] = L.marker([v.lat, v.lng], { icon: icon, zIndexOffset: 1000, title: v.code })
            .bindTooltip('', { permanent: true, direction: 'bottom', offset: [0, 14], className: 'lbl' })
            .on('click', function () { onClick('vehicle', m._tf); }).addTo(L_.vehicles);
        } else { m.setLatLng([v.lat, v.lng]); m.setIcon(icon); }
        m._tf = v;
        m.setTooltipContent(esc(lab.text));
        var t = m.getTooltip() && m.getTooltip().getElement();
        if (t) { t.classList.remove('green', 'amber', 'red'); if (lab.cls) t.classList.add(lab.cls); }
        else m.getTooltip().options.className = 'lbl ' + (lab.cls || '');
      });
      Object.keys(vehMarkers).forEach(function (id) { if (!seen[id]) { L_.vehicles.removeLayer(vehMarkers[id]); delete vehMarkers[id]; } });
    },

    renderHazards: function (hazards, closures) {
      L_.hazards.clearLayers(); L_.closures.clearLayers();
      hazards.forEach(function (h) {
        if (!h.active) return;
        var ring = h.geometry.coordinates[0];
        var poly = L.polygon(lls(ring), { pane: 'hazardPane', color: h.severity === 'high' ? '#ffffff' : '#dfe6ea', weight: h.severity === 'high' ? 2 : 1.5,
          dashArray: '7 7', fill: false, interactive: true }).addTo(L_.hazards);
        poly.bindPopup('<b>' + esc(h.name) + '</b><br>' + esc(HAZ[h.kind] || h.kind) + ' \u00b7 ' + esc(h.severity) + ' severity<br>' + esc(h.detail) + (h.movement ? '<br>Moving ' + esc(h.movement) : ''));
        var c = poly.getBounds().getCenter();
        L.marker(c, { icon: L.divIcon({ className: 'mk', iconSize: [0, 0] }), interactive: false })
          .bindTooltip((HAZ_SYM[h.kind] || '!') + ' ' + esc(h.name) + (h.detail ? ' (' + esc(h.detail) + ')' : ''), { permanent: true, direction: 'center', className: 'lbl plain' })
          .addTo(L_.hazards);
      });
      closures.forEach(function (c) {
        if (!c.active) return;
        L.circle([c.lat, c.lng], { radius: c.radius_km * 1000, pane: 'hazardPane', color: C.red, weight: 2, dashArray: '6 6', fill: false })
          .bindPopup('<b>' + esc(c.name) + '</b><br>' + esc(c.reason) + '<br>Radius ' + esc(c.radius_km) + ' km').addTo(L_.closures);
        L.marker([c.lat, c.lng], { icon: divIcon(ICON.x, 24, 24, 12, 12) })
          .bindTooltip('\u26a0 ' + esc(c.name), { permanent: true, direction: 'bottom', offset: [0, 12], className: 'lbl red' }).addTo(L_.closures);
      });
    },

    // plans: [{plan, route, focus:bool, progressKm}]
    renderRoutes: function (items) {
      L_.routes.clearLayers();
      items.forEach(function (it) {
        var r = it.route; if (!r || !r.final || r.final.length < 2) return;
        var o = it.focus ? 1 : 0.55, line = L.polyline(lls(r.final), { pane: 'routePane', color: C.cyan, weight: it.focus ? 4 : 3, opacity: o }).addTo(L_.routes);
        L.polylineDecorator(line, { patterns: [{ offset: 30, repeat: it.focus ? 90 : 140,
          symbol: L.Symbol.arrowHead({ pixelSize: it.focus ? 11 : 8, polygon: true, pathOptions: { pane: 'routePane', color: C.cyan, fillOpacity: o, weight: 0 } }) }] }).addTo(L_.routes);
        if (it.progressKm > 0) {
          var done = [], acc = 0;
          for (var i = 0; i < r.final.length - 1; i++) {
            var s = TF.geo.km(r.final[i], r.final[i + 1]); done.push(r.final[i]);
            if (acc + s >= it.progressKm) { done.push(TF.geo.pointAtKm(r.final, it.progressKm).pos); break; }
            acc += s;
          }
          if (done.length > 1) L.polyline(lls(done), { pane: 'routePane', color: '#8a96a3', weight: it.focus ? 5 : 3.5, opacity: 0.9 }).addTo(L_.routes);
        }
        if (!it.focus) return;
        (r.caution || []).forEach(function (c) {
          L.polyline(lls(c.coords), { pane: 'routePane', color: C.amber, weight: 5, dashArray: '8 6' }).bindTooltip('Caution: ' + esc(c.hazard), { sticky: true, className: 'lbl amber' }).addTo(L_.routes);
        });
        (r.blocked || []).forEach(function (b) {
          L.polyline(lls(b.coords), { pane: 'routePane', color: C.red, weight: 3.5, dashArray: '8 6' }).addTo(L_.routes);
          var mid = b.coords[Math.floor(b.coords.length / 2)];
          if (b.coords.length === 2) mid = [(b.coords[0][0] + b.coords[1][0]) / 2, (b.coords[0][1] + b.coords[1][1]) / 2];
          L.marker(ll(mid), { icon: divIcon(ICON.x, 24, 24, 12, 12), pane: 'routePane' })
            .bindTooltip('\u26a0 Route closed: ' + esc(b.by), { permanent: true, direction: 'bottom', offset: [0, 14], className: 'lbl red' }).addTo(L_.routes);
        });
        (r.diversions || []).forEach(function (d) {
          var dl = L.polyline(lls(d.coords), { pane: 'routePane', color: C.green, weight: 4, dashArray: '9 7' }).addTo(L_.routes);
          L.polylineDecorator(dl, { patterns: [{ offset: 20, repeat: 70, symbol: L.Symbol.arrowHead({ pixelSize: 10, polygon: true, pathOptions: { pane: 'routePane', color: C.green, fillOpacity: 1, weight: 0 } }) }] }).addTo(L_.routes);
          var mid = d.coords[Math.floor(d.coords.length / 2)], mins = Math.round(d.extra_km / ((r.metrics && r.metrics.speed_kmh) || 65) * 60);
          L.marker(ll(mid), { icon: L.divIcon({ className: 'mk', iconSize: [0, 0] }), interactive: false })
            .bindTooltip((d.on_roads ? 'Road detour around ' + esc(d.around) : 'Diversion route') + ' (+' + (TF.fmtKm ? TF.fmtKm(d.extra_km) : d.extra_km + ' km') + ' / +' + mins + ' min)', { permanent: true, direction: 'top', offset: [0, -6], className: 'lbl green' }).addTo(L_.routes);
        });
      });
    },

    fit: function (coordsList, opts) {
      var pts = [];
      coordsList.forEach(function (c) { if (c && isFinite(c[0]) && isFinite(c[1])) pts.push(ll(c)); });
      if (!pts.length) return;
      var pad = opts && opts.pad || [40, 40], left = document.getElementById('panel');
      var tl = [(left && !left.hidden && !left.classList.contains('collapsed') && innerWidth > 820 ? left.getBoundingClientRect().right : 70) + pad[0], 70 + pad[1]];
      var summary = document.getElementById('summary'), right = summary && !summary.hidden && innerWidth > 820 ? 330 : 30;
      if (pts.length === 1) { map.setView(pts[0], Math.max(map.getZoom(), opts && opts.zoom || 12)); return; }
      map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: tl, paddingBottomRight: [right, 50], maxZoom: 13 });
    },
    flyTo: function (lat, lng, z) { map.flyTo([lat, lng], z || 13, { duration: 0.8 }); },

    pick: function (hint, cb) {
      this.stopDraw(); picking = cb;
      document.body.classList.add('picking');
      TF.ui.hint(hint, function () { TF.Map.stopPick(); });
    },
    stopPick: function () { picking = null; document.body.classList.remove('picking'); TF.ui.hint(null); },
    draw: function (initial, onChange) {
      this.stopPick();
      drawing = { pts: (initial || []).slice(), redraw: function () {
        L_.draft.clearLayers();
        var p = drawing.pts;
        if (p.length) L.polyline(lls(p.length > 2 ? p.concat([p[0]]) : p), { color: C.amber, weight: 2, dashArray: '5 5' }).addTo(L_.draft);
        p.forEach(function (c) { L.circleMarker(ll(c), { radius: 4, color: C.amber, fillOpacity: 1 }).addTo(L_.draft); });
        onChange(p.slice());
      } };
      document.body.classList.add('picking');
      drawing.redraw();
    },
    undoDraw: function () { if (drawing && drawing.pts.length) { drawing.pts.pop(); drawing.redraw(); } },
    stopDraw: function () { drawing = null; L_.draft.clearLayers(); document.body.classList.remove('picking'); },
    draftMarker: function (lat, lng) { L_.draft.clearLayers(); if (lat != null && lng != null && isFinite(lat) && isFinite(lng)) L.circleMarker([lat, lng], { radius: 8, color: C.amber, weight: 3, fillOpacity: 0.3 }).addTo(L_.draft); },
    clearDraft: function () { L_.draft.clearLayers(); }
  };
})();
