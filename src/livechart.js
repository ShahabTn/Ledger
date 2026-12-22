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
  var POLL_MS = 2000, FEED_MS = 30000, RETRY_MS = 30000, KEEP = 120;
  var SIZE_H = { s: 170, m: 260, l: 370 };
  var api = (window.ledgerFS && window.ledgerFS.tpManager) || null;

  var S = {
    src: 'auto', el: null, timer: null, busy: false,
    candles: [], positions: [], bid: null, digits: 2, symbol: 'XAUUSD',
    used: 'none', note: '', lastConnect: 0, lastFeed: 0, feedCandles: [], updated: 0
  };
  S.size = 'm'; S.n = 40; S.modal = null;
  try {
    var v = localStorage.getItem(KEY); if (v === 'mt5' || v === 'feed' || v === 'auto') S.src = v;
    var sz = localStorage.getItem('lx.live.size'); if (SIZE_H[sz]) S.size = sz;
    var nn = Number(localStorage.getItem('lx.live.n')); if (nn === 30 || nn === 40 || nn === 60 || nn === 120) S.n = nn;
  } catch (e) {}

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fx(n, d) { return Number(n).toFixed(d == null ? S.digits : d); }
  function money(v) { return (v >= 0 ? '+$' : '\u2212$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function goldPositions(list) {
    return (list || []).filter(function (p) { return /XAU/i.test(p.symbol); });
  }

  // ---- data -------------------------------------------------------------
  // Join new candles onto the old ones by their minute; broken bars are skipped.
  function merge(old, add) {
    var by = {};
    old.concat(add).forEach(function (k) {
      if (k && isFinite(k.o + k.h + k.l + k.c) && k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && k.h >= k.l) by[k.t] = k;
    });
    return Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).slice(-KEEP).map(function (t) { return by[t]; });
  }

  async function fromMT5() {
    if (!api) throw new Error('MT5 bridge not available');
    var fresh = S.used === 'mt5' && S.candles.length >= KEEP - 5 && S.cSrc === 'mt5';
    var c = await api.request('get_candles', { count: fresh ? 4 : KEEP, symbol: S.symbol === 'XAUUSD' ? '' : S.symbol });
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
    S.symbol = d.symbol; S.digits = d.digits || 2; S.bid = d.bid;
    S.candles = merge(fresh ? S.candles : [], d.candles); S.cSrc = 'mt5';
    var p = await api.request('get_positions', {});
    S.positions = p && p.ok ? goldPositions(p.data.positions) : [];
    S.used = 'mt5'; S.note = ''; S.updated = Date.now();
  }

  async function fromFeed() {
    if (!window.ledgerFS || !window.ledgerFS.getGoldSpot) throw new Error('Outside feed not available');
    // Real history first: about a day of 1-minute candles, so the chart is full even if the app was just opened
    var hist = null;
    if (window.ledgerFS.getGoldCandles) {
      try { var h = await window.ledgerFS.getGoldCandles({}); if (h && h.ok && h.candles.length > 1) hist = h; } catch (e) {}
    }
    if (hist) {
      S.candles = merge([], hist.candles); S.cSrc = 'feed'; S.digits = 2; S.used = 'feed'; S.updated = Date.now();
      S.bid = S.candles[S.candles.length - 1].c;
      S.note = hist.stale ? 'Feed is stale' : '';
      S.feedLabel = hist.source;
      return;
    }
    // Fallback: the spot price only, building candles from what this session has seen
    var r = await window.ledgerFS.getGoldSpot({});
    if (!r || !r.ok) throw new Error((r && r.reason) || 'feed error');
    var px = r.usdOz, m = Math.floor(Date.now() / 60000) * 60;
    var last = S.feedCandles[S.feedCandles.length - 1];
    if (last && last.t === m) { last.h = Math.max(last.h, px); last.l = Math.min(last.l, px); last.c = px; }
    else S.feedCandles.push({ t: m, o: last ? last.c : px, h: px, l: px, c: px });
    if (S.feedCandles.length > KEEP) S.feedCandles.shift();
    S.candles = S.feedCandles.slice(); S.cSrc = 'feed'; S.bid = px; S.digits = 2; S.used = 'feed'; S.updated = Date.now();
    S.feedLabel = 'spot price only, history builds while the app is open';
    S.note = r.stale ? 'Feed is stale' : '';
  }

  async function load() {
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
  }

  async function tick() {
    if (!S.el || !S.el.isConnected) { stop(); return; }
    if (S.busy) return;
    await load();
    paint();
  }

  // The price the chart is showing, for anything else that quotes gold (the logo pop-up)
  async function quote(force) {
    if (force) S.lastFeed = 0;
    if (force || !S.updated || Date.now() - S.updated > 20000 || (S.used !== 'mt5' && S.used !== 'feed')) await load();
    for (var i = 0; S.busy && i < 100; i++) await new Promise(function (r) { setTimeout(r, 150); });
    if ((S.used !== 'mt5' && S.used !== 'feed') || S.bid == null) return { ok: false };
    return { ok: true, price: S.bid, at: S.updated, mt5: S.used === 'mt5',
             source: S.used === 'mt5' ? 'MT5' : (S.feedLabel || 'outside feed').split(',')[0],
             stale: Date.now() - S.updated > 90000 };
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

  function chartSvg(big) {
    var C = S.candles.slice(-S.n);
    if (C.length < 2) return '';
    var pos = S.positions[0], lv = [];
    C.forEach(function (k) { lv.push(k.h, k.l); });
    var cLo = Math.min.apply(null, lv), cHi = Math.max.apply(null, lv), span = (cHi - cLo) || 1;
    // Entry always shown; SL/TP only when they are near enough not to squash the candles
    var near = function (v) { return v && v > cLo - span * 1.5 && v < cHi + span * 1.5; };
    if (pos) { lv.push(pos.price_open); if (near(pos.sl)) lv.push(pos.sl); if (near(pos.tp)) lv.push(pos.tp); }
    var lo = Math.min.apply(null, lv), hi = Math.max.apply(null, lv), pad = (hi - lo) * 0.06 || 0.5;
    lo -= pad; hi += pad;
    var W = big ? 900 : 560, H = big ? 500 : 270, L = 6, R = W - 94, T = 12, B = H - 32;
    var Y = function (v) { return +(T + (hi - v) / (hi - lo) * (B - T)).toFixed(1); };
    var step = (R - L) / C.length, bw = Math.max(1.5, Math.min(big ? 16 : 14, step * 0.62));
    var uw = '', dw = '', ub = '', db = '';
    C.forEach(function (k, i) {
      var x = +(L + i * step + step / 2).toFixed(1), yt = Y(Math.max(k.o, k.c));
      var hh = Math.max(1.2, +(Y(Math.min(k.o, k.c)) - yt).toFixed(1));
      var wk = 'M' + x + ' ' + Y(k.h) + 'V' + Y(k.l);
      var bd = 'M' + (x - bw / 2).toFixed(1) + ' ' + yt + 'h' + bw.toFixed(1) + 'v' + hh + 'h-' + bw.toFixed(1) + 'Z';
      if (k.c >= k.o) { uw += wk; ub += bd; } else { dw += wk; db += bd; }
    });
    var cur = S.bid != null ? S.bid : C[C.length - 1].c;
    var out = '';
    for (var g = 1; g <= 3; g++) { var gy = T + (B - T) * g / 4; out += '<line x1="' + L + '" x2="' + R + '" y1="' + gy + '" y2="' + gy + '" stroke="var(--line)" stroke-width="0.6" opacity=".7"/>'; }
    if (pos) {
      var ei = 0;
      for (var q = 0; q < C.length; q++) { if (C[q].t + 60 > pos.time) { ei = q; break; } }
      var zx = +(L + ei * step).toFixed(1), buy = pos.type === 'buy', inProfit = buy ? cur >= pos.price_open : cur <= pos.price_open;
      var zy1 = Math.min(Y(pos.price_open), Y(cur)), zh = Math.abs(Y(pos.price_open) - Y(cur));
      out += '<rect x="' + zx + '" y="' + zy1 + '" width="' + (R - zx) + '" height="' + Math.max(zh, 1) + '" fill="' + (inProfit ? 'var(--win)' : 'var(--loss)') + '" opacity=".16"/>';
    }
    out += '<path d="' + uw + '" stroke="var(--chart-green,#62D58B)" stroke-width="1.2" fill="none"/>' +
      '<path d="' + dw + '" stroke="var(--chart-red,#EE6B6B)" stroke-width="1.2" fill="none"/>' +
      '<path d="' + ub + '" fill="var(--chart-green,#62D58B)"/><path d="' + db + '" fill="var(--chart-red,#EE6B6B)"/>';
    function line(v, col, dash) {
      return '<line x1="' + L + '" x2="' + R + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + col + '" stroke-width="1"' + (dash ? ' stroke-dasharray="4 4"' : '') + '/>';
    }
    function tag(v, txt, bg, fg, dy) {
      var y = Y(v) - 9 + (dy || 0);
      return '<rect x="' + (R + 4) + '" y="' + y + '" width="88" height="18" rx="4" fill="' + bg + '"/>' +
        '<text x="' + (R + 48) + '" y="' + (y + 13) + '" font-size="11" font-weight="700" text-anchor="middle" fill="' + fg + '">' + txt + '</text>';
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
    var lastX = +(L + (C.length - 1) * step + step / 2).toFixed(1);
    out += '<circle cx="' + lastX + '" cy="' + Y(cur) + '" r="2.6" fill="var(--ink)"/><circle cx="' + lastX + '" cy="' + Y(cur) + '" r="3" fill="none" stroke="var(--ink)" stroke-width="1"><animate attributeName="r" values="3;9;3" dur="2s" repeatCount="indefinite"/><animate attributeName="opacity" values=".8;0;.8" dur="2s" repeatCount="indefinite"/></circle>';
    out += entryTag + curTag;
    [4, Math.floor(C.length / 2), C.length - 4].forEach(function (i) {
      var d = new Date(C[Math.max(0, Math.min(C.length - 1, i))].t * 1000);
      out += '<text x="' + (L + i * step + step / 2).toFixed(1) + '" y="' + (H - 6) + '" font-size="11" text-anchor="middle" fill="var(--ink-soft)">' +
        ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Live 1-minute XAUUSD chart" style="display:block">' + out + '</svg>';
  }

  var MODES = [['mt5', 'MT5', 'Prices and profit come from your MT5 terminal. If MT5 is closed the chart stops.'],
    ['feed', 'Outside feed', 'Free internet price. Can differ a little from your broker, and profit is an estimate. Works with MT5 closed.'],
    ['auto', 'Auto', 'Uses MT5 while it answers and switches to the outside feed if MT5 closes.']];

  function posProfit(p) {
    if (S.used === 'mt5') return (p.profit || 0) + (p.swap || 0);
    if (S.bid == null) return 0;
    return (p.type === 'buy' ? S.bid - p.price_open : p.price_open - S.bid) * p.volume * 100;
  }

  // One bar per open trade: SL on the left, TP on the right, a marker where price is now.
  function rail(p) {
    var cur = S.bid, sgn = p.type === 'buy' ? 1 : -1, u = function (v) { return sgn * v; };
    var move = Math.abs(cur - p.price_open), pad = Math.max(move * 1.4, 1.5);
    var lo = p.sl ? u(p.sl) : u(p.price_open) - pad, hi = p.tp ? u(p.tp) : u(p.price_open) + pad;
    lo = Math.min(lo, u(cur) - 0.05 * (hi - lo)); hi = Math.max(hi, u(cur) + 0.05 * (hi - lo));
    var pc = function (v) { return Math.max(0, Math.min(100, (u(v) - lo) / (hi - lo) * 100)); };
    var e = pc(p.price_open), c = pc(cur), prof = posProfit(p), win = prof >= 0;
    var a = Math.min(e, c), w = Math.abs(c - e);
    return '<div class="lx-rail"><span class="lx-rail-pill ' + (sgn > 0 ? 'buy' : 'sell') + '">' + (sgn > 0 ? 'BUY' : 'SELL') + ' ' + fx(p.volume, 2) + '</span>' +
      '<div class="lx-rail-bar" title="' + (p.sl ? 'SL ' + fx(p.sl) : 'no SL') + '  \u2192  Entry ' + fx(p.price_open) + '  \u2192  ' + (p.tp ? 'TP ' + fx(p.tp) : 'no TP') + '">' +
      '<i class="lx-rail-fill ' + (win ? 'w' : 'l') + '" style="left:' + a + '%;width:' + w + '%"></i>' +
      '<i class="lx-rail-entry" style="left:' + e + '%"></i><i class="lx-rail-now" style="left:' + c + '%"></i></div>' +
      '<b class="' + (win ? 'dash-win' : 'dash-loss') + '">' + money(prof) + '</b></div>';
  }

  function paint() {
    var el = S.el;
    if (!el || !el.isConnected) return;
    el.innerHTML = build(false);
    if (S.modal && S.modal.isConnected) {
      var mb = S.modal.querySelector('.lx-live-mbody');
      if (mb) mb.innerHTML = build(true);
    }
  }

  function tools(big) {
    function grp(label, key, opts, cur) {
      return '<div class="lx-live-grp"><span>' + label + '</span><div class="lx-live-sws">' + opts.map(function (o) {
        var on = String(o[0]) === String(cur);
        return '<button type="button" class="lx-live-sw' + (on ? ' on' : '') + '" data-live-set="' + key + ':' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>';
      }).join('') + '</div></div>';
    }
    return '<div class="lx-live-tools">' +
      (big ? '' : grp('Height', 'size', [['s', 'S'], ['m', 'M'], ['l', 'L']], S.size)) +
      grp('Candles', 'n', [[30, '30'], [40, '40'], [60, '60'], [120, '120']], S.n) +
      '<button type="button" class="lx-live-sw lx-live-exp" data-live-act="' + (big ? 'close' : 'expand') + '" title="' + (big ? 'Close' : 'Open a big view') + '">' + (big ? '\u2715 Close' : '\u2922 Expand') + '</button></div>';
  }

  function build(big) {
    var dot = S.used === 'mt5' ? 'var(--win)' : S.used === 'feed' ? 'var(--lx-amber,var(--gold))' : 'var(--loss)';
    var fl = floating();
    var label = S.used === 'mt5' ? 'From MT5, matches the terminal' : S.used === 'feed' ? 'Outside feed (' + (S.feedLabel || 'estimate') + '): may differ from your broker' : (S.candles.length > 1 ? 'Paused: last known prices' : 'No data');
    var sw = MODES.map(function (m) {
      var on = m[0] === S.src;
      return '<button type="button" class="lx-live-sw' + (on ? ' on' : '') + '" data-live-src="' + m[0] + '" aria-pressed="' + on + '" title="' + esc(m[2]) + '">' + m[1] + '</button>';
    }).join('');
    var C = S.candles.slice(-S.n), stats = '';
    if (C.length > 1) {
      var cur = S.bid != null ? S.bid : C[C.length - 1].c, first = C[0].o, d = cur - first;
      var hi = Math.max.apply(null, C.map(function (k) { return k.h; })), lo = Math.min.apply(null, C.map(function (k) { return k.l; }));
      var mins = Math.max(1, Math.round((C[C.length - 1].t - C[0].t) / 60));
      stats = '<div class="lx-live-price"><span class="lx-live-big">' + fx(cur) + '</span>' +
        '<span class="lx-live-chg ' + (d >= 0 ? 'dash-win' : 'dash-loss') + '">' + (d >= 0 ? '\u25B2 +' : '\u25BC \u2212') + fx(Math.abs(d)) + ' <small>' + mins + 'm</small></span>' +
        '<span class="lx-live-hl">H <b>' + fx(hi) + '</b> \u00b7 L <b>' + fx(lo) + '</b></span></div>';
    }
    var stale = S.used === 'off';
    var body = C.length > 1 ? '<div' + (stale ? ' class="lx-live-stale"' : '') + '>' + chartSvg(big) + '</div>' : '<div class="dash-empty">' + esc(S.note || 'Waiting for prices\u2026') + '</div>';
    var elapsed = (Date.now() / 1000) % 60;
    var timer = C.length > 1 ? '<div class="lx-live-timer" title="Time until the next 1-minute candle"><i style="animation-delay:-' + elapsed.toFixed(1) + 's"></i></div>' : '';
    var rails = S.positions.slice(0, 3).map(rail).join('') + (S.positions.length > 3 ? '<div class="lx-live-note">+' + (S.positions.length - 3) + ' more open</div>' : '');
    var tot = fl == null ? (S.used === 'off' ? '' : 'No open gold positions') :
      'Floating <b class="' + (fl >= 0 ? 'dash-win' : 'dash-loss') + '">' + money(fl) + '</b> \u00b7 ' + S.positions.length + ' open';
    var foot = '<div class="lx-live-foot"><span>' + tot + '</span><span>' + esc(label) + '</span></div>' +
      (S.note ? '<div class="lx-live-note">' + esc(S.note) + (stale && S.src !== 'feed' ? ' <button type="button" class="lx-live-sw" data-live-act="reconnect">Reconnect</button>' : '') + '</div>' : '');
    var cs = [30, 40, 60, 120].map(function (n) {
      var on = n === S.n;
      return '<button type="button" class="lx-live-sw' + (on ? ' on' : '') + '" data-live-set="n:' + n + '" aria-pressed="' + on + '" title="' + n + ' candles">' + n + '</button>';
    }).join('');
    var exp = '<button type="button" class="lx-live-sw lx-live-exp" data-live-act="' + (big ? 'close' : 'expand') + '" title="' + (big ? 'Close' : 'Open a big view') + '">' + (big ? '\u2715' : '\u2922') + '</button>';
    return '<div class="lx-live-hd"><div class="lx-live-title"><span class="lx-live-dot" style="background:' + dot + ';color:' + dot + '"></span><h3>Live \u00b7 ' + esc(S.symbol) + ' \u00b7 1m</h3></div>' +
      '<div class="lx-live-ctl"><div class="lx-live-sws" title="Price source">' + sw + '</div><div class="lx-live-sws" title="Candles shown">' + cs + '</div>' + exp + '</div></div>' + stats + body + timer + (rails ? '<div class="lx-rails">' + rails + '</div>' : '') + foot;
  }

  function setOpt(k, v) {
    if (k === 'size' && SIZE_H[v]) { S.size = v; try { localStorage.setItem('lx.live.size', v); } catch (e) {} }
    if (k === 'n') { S.n = Number(v); try { localStorage.setItem('lx.live.n', String(S.n)); } catch (e) {} }
    paint();
  }

  function closeModal() { if (S.modal) { S.modal.remove(); S.modal = null; } }
  function openModal() {
    closeModal();
    var m = document.createElement('div');
    m.className = 'lx-live-modal';
    m.innerHTML = '<div class="lx-live-mcard"><div class="lx-live-mbody lx-live"></div></div>';
    m.addEventListener('click', function (e) {
      if (e.target === m || e.target.closest('[data-live-act="close"]')) { closeModal(); return; }
      var st = e.target.closest('[data-live-set]');
      if (st) { var kv = st.getAttribute('data-live-set').split(':'); setOpt(kv[0], kv[1]); return; }
      var b = e.target.closest('[data-live-src]');
      if (b) { S.src = b.getAttribute('data-live-src'); try { localStorage.setItem(KEY, S.src); } catch (err) {} S.lastFeed = 0; S.used = 'none'; paint(); tick(); }
      if (e.target.closest('[data-live-act="reconnect"]')) { S.lastConnect = 0; api && api.request('connect', {}).then(function () { tick(); }); }
    });
    document.body.appendChild(m);
    S.modal = m;
    document.addEventListener('keydown', function esc(ev) { if (ev.key === 'Escape') { closeModal(); document.removeEventListener('keydown', esc); } });
    paint();
  }

  function mount(el) {
    S.el = el;
    if (!el) return;
    if (!el.__lxLive) {
      el.__lxLive = true;
      el.addEventListener('click', function (e) {
        var st = e.target.closest('[data-live-set]');
        if (st) { e.stopPropagation(); var kv = st.getAttribute('data-live-set').split(':'); setOpt(kv[0], kv[1]); return; }
        var ac = e.target.closest('[data-live-act="expand"]');
        if (ac) { e.stopPropagation(); openModal(); return; }
        var rc = e.target.closest('[data-live-act="reconnect"]');
        if (rc) { e.stopPropagation(); S.lastConnect = 0; S.note = 'Reconnecting to MT5\u2026'; paint(); api && api.request('connect', {}).then(function () { tick(); }); return; }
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

  window.LedgerLive = { mount: mount, quote: quote, _build: build, _state: S, _chartSvg: chartSvg };
})();
