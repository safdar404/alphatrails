/* TerraFleet live activity: turns successive fleet snapshots into a feed of road events
   (departures, deliveries, delays, completed runs). Used by the website and the dispatch console.
   items: [{ truck, name, plan, route, origin, status, pct, next }] where plan is set only while on a run. */
(function () {
  'use strict';
  var TF = (window.TF = window.TF || {});
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  TF.Activity = function (max) {
    var prev = null, events = [];
    max = max || 40;
    function add(kind, i, text, when) {
      var e = { kind: kind, truck: i.truck, plan: i.plan, text: text, at: when };
      events.unshift(e); if (events.length > max) events.length = max;
      return e;
    }
    return {
      events: function () { return events; },
      update: function (items, at) {
        var when = at ? new Date(at) : new Date(), fresh = [], map = {};
        items.forEach(function (i) { map[i.truck] = i; });
        if (!prev) {
          items.filter(function (i) { return i.plan; }).sort(function (a, b) { return a.pct - b.pct; }).slice(-6).forEach(function (i) {
            fresh.push(i.status === 'delayed'
              ? add('delay', i, 'running late on ' + i.route + (i.next ? ', next stop ' + i.next : ''), when)
              : add('move', i, Math.round(i.pct) + '% along ' + i.route + (i.next ? ', heading for ' + i.next : ''), when));
          });
        } else {
          items.forEach(function (i) {
            var p = prev[i.truck]; if (!p) return;
            if (i.plan && (!p.plan || p.plan !== i.plan || i.pct + 5 < p.pct)) fresh.push(add('depart', i, 'departed ' + (i.origin || 'the hub') + ' on ' + i.route, when));
            else if (i.plan && p.plan === i.plan && p.next && i.next !== p.next) fresh.push(add('deliver', i, 'delivered at ' + p.next + (i.next ? ', now heading for ' + i.next : ''), when));
            if (p.plan && !i.plan) fresh.push(add('done', p, 'completed ' + p.route + ', all stops delivered', when));
            if (i.plan && i.status === 'delayed' && p.status !== 'delayed') fresh.push(add('delay', i, 'slowed on ' + i.route + ' (weather or detour on the road)', when));
            else if (i.plan && p.status === 'delayed' && i.status === 'en_route') fresh.push(add('ok', i, 'is back up to speed on ' + i.route, when));
          });
        }
        prev = map;
        return fresh;
      }
    };
  };

  var DOT = { move: '#29d3f5', depart: '#3ddc84', deliver: '#F26B1D', done: '#9aa4ad', delay: '#ffc83d', ok: '#3ddc84' };
  var LABEL = { move: 'On the road', depart: 'Departed', deliver: 'Delivered', done: 'Run complete', delay: 'Delayed', ok: 'On schedule' };
  TF.Activity.html = function (events, limit) {
    if (!events.length) return '<li class="feed-empty">Waiting for the first fleet update\u2026</li>';
    return events.slice(0, limit || events.length).map(function (e) {
      var t = e.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return '<li class="feed-item ' + e.kind + '" data-truck="' + esc(e.truck) + '"' + (e.plan ? ' data-plan-code="' + esc(e.plan) + '"' : '') + '>' +
        '<i style="background:' + DOT[e.kind] + '"></i><div><span class="feed-meta">' + esc(LABEL[e.kind]) + ' \u00b7 ' + t + '</span>' +
        '<p><b>' + esc(e.truck) + '</b> ' + esc(e.text) + '</p></div></li>';
    }).join('');
  };
})();

/* Top-down semi truck (cab + trailer) pointing north; rotate the wrapper by the heading. */
(function () {
  var TF = (window.TF = window.TF || {});
  TF.truckSvg = function (color, w) {
    w = w || 14;
    return '<svg class="tf-truck-svg" width="' + w + '" height="' + (w * 2) + '" viewBox="0 0 24 48" aria-hidden="true">' +
      '<rect x="3.5" y="16" width="17" height="30" rx="2.5" fill="#eef2f6" stroke="#0b1622" stroke-width="1.5"/>' +
      '<path d="M5 22h14M5 28h14M5 34h14" stroke="#c5ced8" stroke-width="1"/>' +
      '<rect x="3.5" y="41" width="17" height="3.5" fill="' + color + '"/>' +
      '<rect x="10.5" y="12.5" width="3" height="4" fill="#0b1622"/>' +
      '<path d="M6 13.5V6.5C6 4 8 2 10.5 2h3C16 2 18 4 18 6.5v7z" fill="' + color + '" stroke="#0b1622" stroke-width="1.5"/>' +
      '<path d="M7.6 5.4h8.8l-.9 3.2H8.5z" fill="#0b1622" opacity=".85"/>' +
      '<rect x="4" y="7" width="1.8" height="3.2" rx=".6" fill="#0b1622"/><rect x="18.2" y="7" width="1.8" height="3.2" rx=".6" fill="#0b1622"/>' +
      '</svg>';
  };
})();
