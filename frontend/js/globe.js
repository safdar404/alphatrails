/* TerraFleet hero globe: rotating Earth with animated freight lanes (canvas + d3-geo).
   Drag to spin. Respects prefers-reduced-motion and pauses when off screen. */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});

  var HUBS = {
    houston: ['Houston', -95.37, 29.76], la: ['Los Angeles', -118.24, 34.05], ny: ['New York', -74.0, 40.71],
    santos: ['Santos', -46.33, -23.96], rotterdam: ['Rotterdam', 4.48, 51.92], hamburg: ['Hamburg', 9.99, 53.55],
    lagos: ['Lagos', 3.38, 6.52], dubai: ['Dubai', 55.27, 25.2], karachi: ['Karachi', 67.0, 24.86],
    mumbai: ['Mumbai', 72.88, 19.08], singapore: ['Singapore', 103.82, 1.35], shanghai: ['Shanghai', 121.47, 31.23],
    tokyo: ['Tokyo', 139.69, 35.69], sydney: ['Sydney', 151.21, -33.87], capetown: ['Cape Town', 18.42, -33.92], panama: ['Panama', -79.52, 8.98]
  };
  // [from, to, mode]  mode: sea | air | road
  var LANES = [
    ['shanghai', 'la', 'sea'], ['singapore', 'rotterdam', 'sea'], ['rotterdam', 'ny', 'sea'], ['santos', 'rotterdam', 'sea'],
    ['dubai', 'karachi', 'sea'], ['karachi', 'singapore', 'sea'], ['shanghai', 'singapore', 'sea'], ['capetown', 'singapore', 'sea'],
    ['houston', 'panama', 'sea'], ['panama', 'santos', 'sea'], ['lagos', 'rotterdam', 'sea'],
    ['dubai', 'hamburg', 'air'], ['ny', 'hamburg', 'air'], ['tokyo', 'la', 'air'], ['mumbai', 'dubai', 'air'], ['sydney', 'singapore', 'air'],
    ['houston', 'ny', 'road'], ['la', 'houston', 'road'], ['hamburg', 'rotterdam', 'road']
  ];
  var COLORS = { sea: '#F26B1D', air: '#5BC0EB', road: '#7BE0A5' };

  /* US road-freight lanes for the small globe on the live map (truck mode). */
  var US_HUBS = {
    sea: ['Seattle', -122.33, 47.61], sf: ['San Francisco', -122.42, 37.77], la: ['Los Angeles', -118.24, 34.05], phx: ['Phoenix', -112.07, 33.45],
    den: ['Denver', -104.99, 39.74], dal: ['Dallas', -96.8, 32.78], hou: ['Houston', -95.37, 29.76], chi: ['Chicago', -87.63, 41.88],
    atl: ['Atlanta', -84.39, 33.75], mia: ['Miami', -80.19, 25.76], ny: ['New York', -74.0, 40.71], dc: ['Washington', -77.04, 38.91],
    slc: ['Salt Lake City', -111.89, 40.76], kc: ['Kansas City', -94.58, 39.1], msp: ['Minneapolis', -93.27, 44.98]
  };
  var US_LANES = [['sea', 'sf'], ['sf', 'la'], ['la', 'phx'], ['phx', 'dal'], ['dal', 'hou'], ['hou', 'atl'], ['atl', 'mia'], ['atl', 'dc'], ['dc', 'ny'],
    ['chi', 'ny'], ['chi', 'kc'], ['kc', 'den'], ['den', 'slc'], ['slc', 'sf'], ['dal', 'kc'], ['chi', 'msp'], ['msp', 'sea'], ['den', 'phx'], ['chi', 'atl'], ['la', 'slc']];

  function drawTruck(ctx, x, y, ang, color, sc) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang); if (sc) ctx.scale(sc, sc);
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(-6.5, -2.6, 13, 5.2);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(-6, -2.2, 8.4, 4.4);
    ctx.fillStyle = color; ctx.fillRect(2.9, -2.2, 3.4, 4.4);
    ctx.restore();
  }

  TF.Globe = function (canvas, opts) {
    opts = opts || {};
    if (!window.d3 || !window.topojson || !window.TF_LAND) return;
    var truckMode = opts.mode === 'trucks', minSize = opts.minSize || 200, liveTrucks = [];
    var ctx = canvas.getContext('2d'), land = topojson.feature(TF_LAND, TF_LAND.objects.land);
    var grat = d3.geoGraticule10(), proj = d3.geoOrthographic().clipAngle(90).precision(0.4), path = d3.geoPath(proj, ctx);
    var rot = truckMode ? [98, -30, 0] : [40, -18, 0], reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    var dpr = 1, size = 0, visible = true, dragging = false, last = performance.now(), raf = 0;
    var hubs = truckMode ? US_HUBS : HUBS;
    var lanes = (truckMode ? US_LANES.map(function (l) { return [l[0], l[1], 'road']; }) : LANES).map(function (l, i) {
      var a = hubs[l[0]], b = hubs[l[1]];
      return { a: a, b: b, mode: l[2], interp: d3.geoInterpolate([a[1], a[2]], [b[1], b[2]]), t: (i * 0.137) % 1,
        speed: truckMode ? 0.05 + (i % 4) * 0.012 : l[2] === 'air' ? 0.16 : l[2] === 'road' ? 0.1 : 0.06, dir: truckMode && i % 2 ? -1 : 1 };
    });

    function resize() {
      var r = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      size = Math.max(minSize, Math.min(r.width, r.height || r.width));
      canvas.width = size * dpr; canvas.height = size * dpr;
      proj.translate([size / 2, size / 2]).scale(size / 2 - (truckMode ? 3 : 6));
      draw(0);
    }
    function front(lng, lat) { var c = proj.invert([size / 2, size / 2]); return c && d3.geoDistance([lng, lat], c) < Math.PI / 2 - 0.02; }

    function draw(dt) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);
      proj.rotate(rot);
      var r = size / 2 - (truckMode ? 3 : 6), cx = size / 2, tsc = Math.max(0.5, Math.min(1, size / 300));
      // atmosphere glow
      var glow = ctx.createRadialGradient(cx, cx, r * 0.9, cx, cx, r * 1.08);
      glow.addColorStop(0, 'rgba(91,192,235,0.35)'); glow.addColorStop(1, 'rgba(91,192,235,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(cx, cx, r * 1.08, 0, 2 * Math.PI); ctx.fill();
      // ocean
      var sea = ctx.createRadialGradient(cx - r * 0.35, cx - r * 0.35, r * 0.1, cx, cx, r);
      sea.addColorStop(0, '#1d4f8c'); sea.addColorStop(1, '#081a33');
      ctx.fillStyle = sea; ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();
      // graticule
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 0.6; ctx.beginPath(); path(grat); ctx.stroke();
      // land
      ctx.fillStyle = '#2f6fae'; ctx.strokeStyle = 'rgba(190,225,255,0.55)'; ctx.lineWidth = 0.6;
      ctx.beginPath(); path(land); ctx.fill(); ctx.stroke();
      // lanes
      lanes.forEach(function (l) {
        var line = { type: 'LineString', coordinates: d3.range(0, 1.0001, 0.02).map(l.interp) };
        ctx.strokeStyle = COLORS[l.mode]; ctx.globalAlpha = 0.45; ctx.lineWidth = truckMode ? 0.9 : l.mode === 'air' ? 1.1 : 1.5;
        ctx.setLineDash(l.mode === 'air' ? [3, 4] : l.mode === 'road' ? [6, 3] : []);
        ctx.beginPath(); path(line); ctx.stroke();
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        l.t = (l.t + l.speed * dt) % 1;
        if (truckMode) {
          var tq = l.dir > 0 ? l.t : 1 - l.t, p0 = l.interp(tq), p1 = l.interp(Math.min(1, Math.max(0, tq + 0.01 * l.dir)));
          if (front(p0[0], p0[1])) { var a0 = proj(p0), a1 = proj(p1); drawTruck(ctx, a0[0], a0[1], Math.atan2(a1[1] - a0[1], a1[0] - a0[0]), '#F26B1D', tsc); }
          return;
        }
        // moving vehicle with a short trail
        for (var k = 0; k < 6; k++) {
          var tt = l.t - k * 0.012; if (tt < 0) continue;
          var p = l.interp(tt);
          if (!front(p[0], p[1])) continue;
          var xy = proj(p);
          ctx.fillStyle = COLORS[l.mode]; ctx.globalAlpha = k === 0 ? 1 : 0.5 - k * 0.07;
          ctx.beginPath(); ctx.arc(xy[0], xy[1], k === 0 ? 3.2 : 2.2, 0, 2 * Math.PI); ctx.fill();
        }
        ctx.globalAlpha = 1;
      });
      // live trucks reported by the fleet feed
      liveTrucks.forEach(function (t) {
        if (!front(t.lng, t.lat)) return;
        var xy = proj([t.lng, t.lat]), c = t.status === 'delayed' ? '#ffc83d' : '#3ddc84';
        ctx.fillStyle = c; ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.arc(xy[0], xy[1], 5 * tsc, 0, 2 * Math.PI); ctx.fill(); ctx.globalAlpha = 1;
        drawTruck(ctx, xy[0], xy[1], ((t.heading || 0) - 90) * Math.PI / 180, c, tsc);
      });
      // hubs
      Object.keys(hubs).forEach(function (k) {
        var h = hubs[k]; if (!front(h[1], h[2])) return;
        if (truckMode) { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(proj([h[1], h[2]])[0], proj([h[1], h[2]])[1], 1.6, 0, 2 * Math.PI); ctx.fill(); return; }
        var xy = proj([h[1], h[2]]);
        ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(xy[0], xy[1], 2.6, 0, 2 * Math.PI); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(xy[0], xy[1], 5.5, 0, 2 * Math.PI); ctx.stroke();
        if (size > 360) { ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = '600 11px Inter, system-ui, sans-serif'; ctx.fillText(h[0], xy[0] + 8, xy[1] + 4); }
      });
      // rim light
      ctx.strokeStyle = 'rgba(160,215,255,0.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); path({ type: 'Sphere' }); ctx.stroke();
    }

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (!dragging) rot[0] = (rot[0] + dt * 6) % 360;
      draw(dt);
      raf = visible ? requestAnimationFrame(frame) : 0;
    }
    function startLoop() { if (!raf && !reduced && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } }

    // drag to rotate
    var start = null;
    canvas.addEventListener('pointerdown', function (e) { dragging = true; start = [e.clientX, e.clientY, rot[0], rot[1]]; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', function (e) {
      if (!dragging || !start) return;
      rot[0] = start[2] + (e.clientX - start[0]) * 0.35;
      rot[1] = Math.max(-60, Math.min(60, start[3] - (e.clientY - start[1]) * 0.35));
      if (reduced) draw(0);
    });
    function end() { dragging = false; start = null; }
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);

    var ro = new ResizeObserver(resize); ro.observe(canvas);
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (es) { visible = es[0].isIntersecting; if (visible) startLoop(); });
      io.observe(canvas);
    }
    resize(); startLoop();
    return { setTrucks: function (list) { liveTrucks = (list || []).filter(function (t) { return t.plan && isFinite(t.lat) && isFinite(t.lng); }); if (reduced) draw(0); } };
  };
})();
