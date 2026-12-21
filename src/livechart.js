/* Live 1-minute chart card for the Dashboard.
 *
 * Source switch: MT5 (exact, from the terminal through the TP engine),
 * Outside feed (free spot price, works with MT5 closed, only an estimate),
 * Auto (MT5 while it answers, outside feed when it does not).
 * Read-only: it never sends an order. State lives here, so the Dashboard can
 * redraw itself without losing the candles or the timer. */
(function () {
  'use strict';
  var KEY = 'lx.live.src';
  var POLL_MS = 2000, FEED_MS = 30000, RETRY_MS = 30000, KEEP = 60;
  var api = (window.ledgerFS && window.ledgerFS.tpManager) || null;

  var S = {
    src: 'auto', el: null, timer: null, busy: false,
    candles: [], positions: [], bid: null, digits: 2, symbol: 'XAUUSD',
    used: 'none', note: '', lastConnect: 0, lastFeed: 0, feedCandles: [], updated: 0
  };
  try { var v = localStorage.getItem(KEY); if (v === 'mt5' || v === 'feed' || v === 'auto') S.src = v; } catch (e) {}

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fx(n, d) { return Number(n).toFixed(d == null ? S.digits : d); }
  function money(v) { return (v >= 0 ? '+$' : '\u2212$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function goldPositions(list) {
    return (list || []).filter(function (p) { return /XAU/i.test(p.symbol); });
  }

  // ---- data -------------------------------------------------------------
  async function fromMT5() {
    if (!api) throw new Error('MT5 bridge not available');
    var c = await api.request('get_candles', { count: KEEP, symbol: S.symbol === 'XAUUSD' ? '' : S.symbol });
    if (!c || !c.ok) {
      var msg = (c && c.error) || 'MT5 not answering';
      if (/not connected/i.test(msg) && Date.now() - S.lastConnect > RETRY_MS) {
        S.lastConnect = Date.now();
        var k = await api.request('connect', {});
        if (k && k.ok) c = await api.request('get_candles', { count: KEEP, symbol: '' });
      }
      if (!c || !c.ok) throw new Error((c && c.error) || msg);
    }
    var d = c.data;
    S.symbol = d.symbol; S.digits = d.digits || 2; S.candles = d.candles; S.bid = d.bid;
    var p = await api.request('get_positions', {});
    S.positions = p && p.ok ? goldPositions(p.data.positions) : [];
    S.used = 'mt5'; S.note = ''; S.updated = Date.now();
  }

  async function fromFeed() {
    if (!window.ledgerFS || !window.ledgerFS.getGoldSpot) throw new Error('Outside feed not available');
    var r = await window.ledgerFS.getGoldSpot({});
    if (!r || !r.ok) throw new Error((r && r.reason) || 'feed error');
    var px = r.usdOz, m = Math.floor(Date.now() / 60000) * 60;
    var last = S.feedCandles[S.feedCandles.length - 1];
    if (last && last.t === m) { last.h = Math.max(last.h, px); last.l = Math.min(last.l, px); last.c = px; }
    else S.feedCandles.push({ t: m, o: last ? last.c : px, h: px, l: px, c: px });
    if (S.feedCandles.length > KEEP) S.feedCandles.shift();
    S.candles = S.feedCandles.slice(); S.bid = px; S.digits = 2; S.used = 'feed'; S.updated = Date.now();
    S.note = r.stale ? 'Feed is stale' : '';
  }

  async function tick() {
    if (!S.el || !S.el.isConnected) { stop(); return; }
    if (S.busy) return;
    S.busy = true;
    try {
      if (S.src === 'mt5') {
        try { await fromMT5(); } catch (e) { S.used = 'off'; S.note = 'MT5 not available: ' + e.message; }
      } else if (S.src === 'feed') {
        if (Date.now() - S.lastFeed > FEED_MS || !S.candles.length) {
          S.lastFeed = Date.now();
          try { await fromFeed(); } catch (e) { S.used = 'off'; S.note = 'Outside feed failed: ' + e.message; }
        }
      } else {
        try { await fromMT5(); }
        catch (e) {
          if (Date.now() - S.lastFeed > FEED_MS || S.used !== 'feed') {
            S.lastFeed = Date.now();
            try { await fromFeed(); S.note = 'MT5 is closed, showing the outside feed'; }
            catch (e2) { S.used = 'off'; S.note = 'No MT5 and no feed: ' + e2.message; }
          }
        }
      }
    } finally { S.busy = false; }
    paint();
  }

  function start() { if (!S.timer) { S.timer = setInterval(tick, POLL_MS); } tick(); }
  function stop() { if (S.timer) { clearInterval(S.timer); S.timer = null; } }

  // ---- drawing ----------------------------------------------------------
  function floating() {
    if (!S.positions.length) return null;
    if (S.used === 'mt5') return S.positions.reduce(function (a, p) { return a + (p.profit || 0) + (p.swap || 0); }, 0);
    if (S.bid == null) return null;
    return S.positions.reduce(function (a, p) {
      var d = p.type === 'buy' ? S.bid - p.price_open : p.price_open - S.bid;
      return a + d * p.volume * 100;
    }, 0);
  }

  function chartSvg() {
    var C = S.candles.slice(-KEEP);
    if (C.length < 2) return '';
    var pos = S.positions[0], lv = [];
    C.forEach(function (k) { lv.push(k.h, k.l); });
    var cLo = Math.min.apply(null, lv), cHi = Math.max.apply(null, lv), span = (cHi - cLo) || 1;
    // Entry always shown; SL/TP only when they are near enough not to squash the candles
    var near = function (v) { return v && v > cLo - span * 1.5 && v < cHi + span * 1.5; };
    if (pos) { lv.push(pos.price_open); if (near(pos.sl)) lv.push(pos.sl); if (near(pos.tp)) lv.push(pos.tp); }
    var lo = Math.min.apply(null, lv), hi = Math.max.apply(null, lv), pad = (hi - lo) * 0.06 || 0.5;
    lo -= pad; hi += pad;
    var W = 420, H = 142, L = 6, R = 326, T = 10, B = 110;
    var Y = function (v) { return +(T + (hi - v) / (hi - lo) * (B - T)).toFixed(1); };
    var step = (R - L) / C.length, bw = Math.max(1.5, Math.min(6, step * 0.55));
    var uw = '', dw = '', ub = '', db = '';
    C.forEach(function (k, i) {
      var x = +(L + i * step + step / 2).toFixed(1), yt = Y(Math.max(k.o, k.c));
      var hh = Math.max(1.2, +(Y(Math.min(k.o, k.c)) - yt).toFixed(1));
      var wk = 'M' + x + ' ' + Y(k.h) + 'V' + Y(k.l);
      var bd = 'M' + (x - bw / 2).toFixed(1) + ' ' + yt + 'h' + bw.toFixed(1) + 'v' + hh + 'h-' + bw.toFixed(1) + 'Z';
      if (k.c >= k.o) { uw += wk; ub += bd; } else { dw += wk; db += bd; }
    });
    var cur = S.bid != null ? S.bid : C[C.length - 1].c;
    var out = '<path d="' + uw + '" stroke="var(--chart-green,#62D58B)" stroke-width="1.2" fill="none"/>' +
      '<path d="' + dw + '" stroke="var(--chart-red,#EE6B6B)" stroke-width="1.2" fill="none"/>' +
      '<path d="' + ub + '" fill="var(--chart-green,#62D58B)"/><path d="' + db + '" fill="var(--chart-red,#EE6B6B)"/>';
    function line(v, col, dash) {
      return '<line x1="' + L + '" x2="' + R + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + col + '" stroke-width="1"' + (dash ? ' stroke-dasharray="4 4"' : '') + '/>';
    }
    function tag(v, txt, bg, fg, dy) {
      var y = Y(v) - 9 + (dy || 0);
      return '<rect x="330" y="' + y + '" width="88" height="18" rx="4" fill="' + bg + '"/>' +
        '<text x="374" y="' + (y + 13) + '" font-size="11" font-weight="700" text-anchor="middle" fill="' + fg + '">' + txt + '</text>';
    }
    if (pos) {
      if (near(pos.tp)) out += line(pos.tp, 'var(--win)', true);
      if (near(pos.sl)) out += line(pos.sl, 'var(--loss)', true);
      out += line(pos.price_open, 'var(--gold)', true);
    }
    out += line(cur, 'var(--ink)', false);
    var entryTag = '', curTag = tag(cur, fx(cur), 'var(--ink)', 'var(--paper)');
    if (pos) {
      entryTag = tag(pos.price_open, 'Entry ' + fx(pos.price_open), 'var(--gold)', 'var(--lx-accent-fg,#17130B)');
      if (Math.abs(Y(pos.price_open) - Y(cur)) < 20) curTag = tag(cur, fx(cur), 'var(--ink)', 'var(--paper)', Y(cur) <= Y(pos.price_open) ? -13 : 13);
    }
    out += entryTag + curTag;
    [4, Math.floor(C.length / 2), C.length - 4].forEach(function (i) {
      var d = new Date(C[Math.max(0, Math.min(C.length - 1, i))].t * 1000);
      out += '<text x="' + (L + i * step + step / 2).toFixed(1) + '" y="136" font-size="11" text-anchor="middle" fill="var(--ink-soft)">' +
        ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Live 1-minute XAUUSD chart" style="display:block">' + out + '</svg>';
  }

  var MODES = [['mt5', 'MT5', 'Prices and profit come from your MT5 terminal. If MT5 is closed the chart stops.'],
    ['feed', 'Outside feed', 'Free internet price. Can differ a little from your broker, and profit is an estimate. Works with MT5 closed.'],
    ['auto', 'Auto', 'Uses MT5 while it answers and switches to the outside feed if MT5 closes.']];

  function paint() {
    var el = S.el;
    if (!el || !el.isConnected) return;
    var dot = S.used === 'mt5' ? 'var(--win)' : S.used === 'feed' ? 'var(--lx-amber,var(--gold))' : 'var(--loss)';
    var fl = floating();
    var label = S.used === 'mt5' ? 'From MT5, matches the terminal' : S.used === 'feed' ? 'Outside feed: estimate, may differ from your broker' : 'No data';
    var sw = MODES.map(function (m) {
      var on = m[0] === S.src;
      return '<button type="button" class="lx-live-sw' + (on ? ' on' : '') + '" data-live-src="' + m[0] + '" aria-pressed="' + on + '" title="' + esc(m[2]) + '">' + m[1] + '</button>';
    }).join('');
    var body = S.candles.length > 1 ? chartSvg()
      : '<div class="dash-empty">' + esc(S.note || 'Waiting for prices…') + '</div>';
    var foot = '<div class="lx-live-foot"><span>' +
      (fl == null ? (S.used === 'off' ? '' : 'No open gold positions') : 'Floating <b class="' + (fl >= 0 ? 'dash-win' : 'dash-loss') + '">' + money(fl) + '</b> \u00b7 ' + S.positions.length + ' open') +
      '</span><span>' + esc(label) + '</span></div>' +
      (S.note && S.candles.length > 1 ? '<div class="lx-live-note">' + esc(S.note) + '</div>' : '');
    el.innerHTML = '<div class="lx-live-hd"><div class="lx-live-title"><span class="lx-live-dot" style="background:' + dot + '"></span><h3>Live \u00b7 ' + esc(S.symbol) + ' \u00b7 1m</h3></div>' +
      '<div class="lx-live-key"><span>Source</span><div class="lx-live-sws">' + sw + '</div></div></div>' + body + foot;
  }

  function mount(el) {
    S.el = el;
    if (!el) return;
    if (!el.__lxLive) {
      el.__lxLive = true;
      el.addEventListener('click', function (e) {
        var b = e.target.closest('[data-live-src]');
        if (!b) return;
        e.stopPropagation();
        S.src = b.getAttribute('data-live-src');
        try { localStorage.setItem(KEY, S.src); } catch (err) {}
        S.lastFeed = 0; S.used = 'none'; S.note = '';
        paint(); tick();
      });
    }
    paint();
    start();
  }

  window.LedgerLive = { mount: mount, _state: S, _chartSvg: chartSvg };
})();
