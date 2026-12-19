/* TerraFleet: route planning in the browser (demo mode).
   Mirrors backend/app/routing.py using Turf.js. Coordinates are [lng, lat]. */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});
  var MARGIN_KM = 4; // clearance kept between a diverted route and a hazard

  function km(a, b) { return turf.distance(turf.point(a), turf.point(b), { units: 'kilometers' }); }
  function pathKm(c) { var t = 0; for (var i = 0; i < c.length - 1; i++) t += km(c[i], c[i + 1]); return t; }
  function bearing(a, b) { return (turf.bearing(turf.point(a), turf.point(b)) + 360) % 360; }

  function pointAtKm(c, d) {
    if (!c || !c.length) return { pos: null, heading: 0 };
    if (d <= 0 || c.length === 1) return { pos: c[0].slice(), heading: c.length > 1 ? bearing(c[0], c[1]) : 0 };
    var done = 0;
    for (var i = 0; i < c.length - 1; i++) {
      var s = km(c[i], c[i + 1]);
      if (done + s >= d && s > 0) {
        var t = (d - done) / s, a = c[i], b = c[i + 1];
        return { pos: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], heading: bearing(a, b) };
      }
      done += s;
    }
    return { pos: c[c.length - 1].slice(), heading: bearing(c[c.length - 2], c[c.length - 1]) };
  }

  function orderStops(start, stops) {
    var rest = stops.slice(), route = [], cur = start;
    while (rest.length) {
      var best = 0;
      for (var i = 1; i < rest.length; i++) if (km(cur, [rest[i].lng, rest[i].lat]) < km(cur, [rest[best].lng, rest[best].lat])) best = i;
      var n = rest.splice(best, 1)[0]; route.push(n); cur = [n.lng, n.lat];
    }
    function total(r) { return pathKm([start].concat(r.map(function (s) { return [s.lng, s.lat]; }))); }
    var improved = true;
    while (improved && route.length > 3) {
      improved = false;
      for (var a = 0; a < route.length - 1; a++) for (var b = a + 1; b < route.length; b++) {
        var cand = route.slice(0, a).concat(route.slice(a, b + 1).reverse(), route.slice(b + 1));
        if (total(cand) + 1e-9 < total(route)) { route = cand; improved = true; }
      }
    }
    return route;
  }


  /* ---- Road geometry: baked OSRM legs (js/roads.js) + a browser cache for new legs ---- */
  function decode(str) {
    var i = 0, lat = 0, lng = 0, out = [];
    while (i < str.length) {
      var b, sh = 0, r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lat += (r & 1) ? ~(r >> 1) : (r >> 1);
      sh = 0; r = 0;
      do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32);
      lng += (r & 1) ? ~(r >> 1) : (r >> 1);
      out.push([lng / 1e5, lat / 1e5]);
    }
    return out;
  }
  var ROAD_CACHE = 'tf-roads-v1', OSRM = 'https://router.project-osrm.org', pending = {}, timer = null;
  function cache(v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(ROAD_CACHE)) || {}; localStorage.setItem(ROAD_CACHE, JSON.stringify(v)); } catch (e) { return {}; } }
  function legKey(a, b) { return a.lng + ',' + a.lat + ';' + b.lng + ',' + b.lat; }
  function roadLeg(a, b) {
    var k = legKey(a, b), enc = (TF.ROADS && TF.ROADS[k]) || cache()[k];
    if (!enc) { pending[k] = 1; schedule(); return null; }
    var c = decode(enc);
    if (c.length < 2) return null;
    c[0] = [a.lng, a.lat]; c[c.length - 1] = [b.lng, b.lat]; // snap the ends to the exact stops
    return c;
  }
  // Fetch road shapes for legs not baked in yet (new plans), one at a time, then tell the app to redraw.
  function schedule() {
    if (timer || !window.fetch) return;
    timer = setTimeout(function run() {
      var keys = Object.keys(pending);
      if (!keys.length) { timer = null; return; }
      var k = keys[0]; delete pending[k];
      fetch(OSRM + '/route/v1/driving/' + k + '?overview=simplified&geometries=polyline')
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j.code === 'Ok') { var c = cache(); c[k] = j.routes[0].geometry; cache(c); window.dispatchEvent(new Event('tf-roads')); }
        })
        .catch(function () {})
        .then(function () { timer = setTimeout(run, 1100); });
    }, 300);
  }

  function locate(line, pt) { return turf.nearestPointOnLine(line, pt, { units: 'kilometers' }); }

  // Shorter way around a closed ring, from entry point to exit point.
  function arcAround(ring, entry, exit) {
    var R = ring, n = R.length, rl = turf.lineString(R);
    var ei = locate(rl, turf.point(entry)).properties.index, xi = locate(rl, turf.point(exit)).properties.index;
    var fwd = [entry], i = ei;
    for (var g = 0; g < n && i !== xi; g++) { i = (i + 1) % (n - 1); fwd.push(R[i]); }
    fwd.push(exit);
    var back = [entry]; i = ei;
    back.push(R[ei]);
    for (var h = 0; h < n && i !== (xi + 1) % (n - 1); h++) { i = (i - 1 + (n - 1)) % (n - 1); back.push(R[i]); }
    back.push(exit);
    return pathKm(fwd) <= pathKm(back) ? fwd : back;
  }

  function slice(line, a, b) {
    if (b - a < 1e-6) return [turf.along(line, a, { units: 'kilometers' }).geometry.coordinates];
    return turf.lineSliceAlong(line, a, b, { units: 'kilometers' }).geometry.coordinates;
  }

  function hitRange(line, poly) {
    var pts = turf.lineIntersect(line, poly).features;
    if (!pts.length) return null;
    var d = pts.map(function (p) { return locate(line, p).properties.location; });
    return [Math.min.apply(null, d), Math.max.apply(null, d)];
  }

  function avoid(coords, obstacles, warnings) {
    var blocked = [], diversions = [], line = turf.lineString(coords);
    for (var pass = 0; pass < 12; pass++) {
      var hit = null;
      obstacles.forEach(function (ob) {
        if (ob.skip || !turf.booleanIntersects(line, ob.poly)) return;
        var r = hitRange(line, ob.poly);
        var pos = r ? r[0] : 0;
        if (!hit || pos < hit.pos) hit = { pos: pos, ob: ob };
      });
      if (!hit) break;
      var ob = hit.ob, buf = turf.buffer(ob.poly, MARGIN_KM, { units: 'kilometers' });
      var first = line.geometry.coordinates[0], last = line.geometry.coordinates[line.geometry.coordinates.length - 1];
      if (turf.booleanPointInPolygon(turf.point(first), buf) || turf.booleanPointInPolygon(turf.point(last), buf)) {
        warnings.push('A stop lies inside or next to \u2018' + ob.name + '\u2019; route passes through it.');
        ob.skip = true; continue;
      }
      var r = hitRange(line, buf);
      if (!r || r[1] - r[0] < 1e-6) { ob.skip = true; continue; }
      var total = turf.length(line, { units: 'kilometers' });
      var entry = turf.along(line, r[0], { units: 'kilometers' }).geometry.coordinates;
      var exit = turf.along(line, r[1], { units: 'kilometers' }).geometry.coordinates;
      var ring = buf.geometry.type === 'Polygon' ? buf.geometry.coordinates[0] : buf.geometry.coordinates[0][0];
      var arc = arcAround(ring, entry, exit);
      var inner = hitRange(line, ob.poly);
      if (inner && inner[1] > inner[0]) blocked.push({ by: ob.name, kind: ob.kind, coords: slice(line, inner[0], inner[1]) });
      var oldKm = r[1] - r[0], newKm = pathKm(arc);
      diversions.push({ around: ob.name, kind: ob.kind, coords: arc, extra_km: Math.round(Math.max(0, newKm - oldKm) * 10) / 10 });
      var before = r[0] > 0 ? slice(line, 0, r[0]) : [first];
      var after = r[1] < total ? slice(line, r[1], total) : [last];
      line = turf.lineString(before.slice(0, -1).concat(arc, after.slice(1)));
    }
    return { coords: line.geometry.coordinates, blocked: blocked, diversions: diversions };
  }

  function piecesInside(coords, poly) {
    var line = turf.lineString(coords), out = [];
    if (!turf.booleanIntersects(line, poly)) return out;
    var total = turf.length(line, { units: 'kilometers' });
    var cuts = [0].concat(turf.lineIntersect(line, poly).features.map(function (p) { return locate(line, p).properties.location; }), [total])
      .sort(function (a, b) { return a - b; });
    for (var i = 0; i < cuts.length - 1; i++) {
      if (cuts[i + 1] - cuts[i] < 0.05) continue;
      var mid = turf.along(line, (cuts[i] + cuts[i + 1]) / 2, { units: 'kilometers' });
      if (turf.booleanPointInPolygon(mid, poly)) out.push(slice(line, cuts[i], cuts[i + 1]));
    }
    return out;
  }

  function buildObstacles(hazards, closures) {
    var blocking = [], caution = [];
    hazards.forEach(function (h) {
      if (h.active === false) return;
      var item = { name: h.name, kind: h.kind, poly: turf.polygon(h.geometry.coordinates) };
      (h.severity === 'high' ? blocking : caution).push(item);
    });
    closures.forEach(function (c) {
      if (c.active === false) return;
      blocking.push({ name: c.name, kind: 'closure', poly: turf.circle([c.lng, c.lat], c.radius_km, { steps: 48, units: 'kilometers' }) });
    });
    var merged = [];
    blocking.forEach(function (ob) {
      for (var i = 0; i < merged.length; i++) {
        if (turf.booleanIntersects(merged[i].poly, ob.poly)) {
          var pts = turf.featureCollection(turf.explode(merged[i].poly).features.concat(turf.explode(ob.poly).features));
          merged[i] = { name: merged[i].name + ' + ' + ob.name, kind: merged[i].kind, poly: turf.convex(pts) };
          return;
        }
      }
      merged.push({ name: ob.name, kind: ob.kind, poly: ob.poly });
    });
    return { blocking: merged, caution: caution };
  }

  TF.planRoute = function (warehouse, stops, hazards, closures, optimize, speed) {
    speed = speed || 65;
    var ordered = optimize ? orderStops([warehouse.lng, warehouse.lat], stops) : stops.slice();
    var pts = [warehouse].concat(ordered), obs = buildObstacles(hazards, closures);
    var planned = [], final = [], blocked = [], diversions = [], warnings = [], legs = [], cum = 0, onRoads = pts.length > 1;
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1], road = roadLeg(a, b), base = road || [[a.lng, a.lat], [b.lng, b.lat]];
      if (!road) onRoads = false;
      var res = avoid(base, obs.blocking.map(function (o) { return { name: o.name, kind: o.kind, poly: o.poly }; }), warnings);
      var legKm = pathKm(res.coords);
      planned = planned.length ? planned.concat(base.slice(1)) : base.slice();
      final = final.length ? final.concat(res.coords.slice(1)) : res.coords.slice();
      blocked = blocked.concat(res.blocked); diversions = diversions.concat(res.diversions);
      legs.push({ from: a.code, to: b.code, to_id: b.id, km: +legKm.toFixed(1), minutes: Math.round(legKm / speed * 60),
        start_km: +cum.toFixed(2), end_km: +(cum + legKm).toFixed(2) });
      cum += legKm;
    }
    var caution = [];
    if (final.length > 1) obs.caution.forEach(function (c) {
      piecesInside(final, c.poly).forEach(function (p) { caution.push({ hazard: c.name, kind: c.kind, coords: p }); });
    });
    var pk = pathKm(planned), fk = pathKm(final);
    return {
      order: ordered.map(function (s) { return s.id; }), order_codes: ordered.map(function (s) { return s.code; }),
      planned: planned, final: final, blocked: blocked, diversions: diversions, caution: caution, warnings: warnings, legs: legs,
      road_network: onRoads,
      metrics: { planned_km: +pk.toFixed(1), final_km: +fk.toFixed(1), extra_km: +(fk - pk).toFixed(1),
        planned_min: Math.round(pk / speed * 60), final_min: Math.round(fk / speed * 60), extra_min: Math.round((fk - pk) / speed * 60), speed_kmh: speed }
    };
  };

  TF.geo = { km: km, pathKm: pathKm, pointAtKm: pointAtKm, circle: function (c) { return turf.circle([c.lng, c.lat], c.radius_km, { steps: 48, units: 'kilometers' }); } };
})();
