/* Ledger XAU — Exit Str. tab
   What would your real MT5 campaigns have made with other exit rules?
   Idea and first draft from Gemini (MaeMfeXRayTab); rebuilt here without React,
   on the real data: the minute-by-minute path of each basket, the hour after
   the close, 1R of that day, journal tags and the app's own session rule.

   Everything is a simulation on the minute path (one sample a minute), so a
   spike inside a minute is not seen. The sweet spot is fitted on the same
   campaigns it is graded on; the tab says so. */
(function () {
  'use strict';

  const RULES_KEY = 'ledger_exitstr_rules_v1';
  const UNIT_KEY = 'ledger_xau_dash_unit_v1';          // the same $ | R switch as the dashboard
  const DEFAULT_RULES = { slOn: true, slR: -0.45, tpOn: true, tpR: 1.05, be: 0.5 };
  const BASELINE_RULES = { slOn: false, slR: -0.5, tpOn: false, tpR: 1.2, be: null };
  const BE_OPTS = [null, 0.35, 0.5, 0.75, 1.0];
  const SL_CAND = [-0.25, -0.3, -0.35, -0.4, -0.45, -0.5, -0.6, -0.75, -1.0];
  const TP_CAND = [0.65, 0.8, 0.95, 1.1, 1.2, 1.3, 1.45, 1.6];
  const BE_CAND = [null, 0.35, 0.5, 0.75];

  const st = {
    tag: '', session: '', ghost: false, search: '', sort: 'new',
    sel: null, rules: loadRules(), bound: null,
  };
  let M = { items: [], skipped: 0, assumed: 0 };       // everything that can be used
  let V = null;                                        // the current filtered + simulated view
  let optCache = { sig: '', val: null };

  /* ---------- small helpers ---------- */
  function tt(key, fb, map) {
    let s = fb;
    try { if (typeof t === 'function') { const v = t(key); if (v && v !== key) s = v; } } catch (_) {}
    if (map) Object.keys(map).forEach(k => { s = s.split('{' + k + '}').join(map[k]); });
    return s;
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
  const r2 = v => Math.round(v * 100) / 100;

  function loadRules() {
    try {
      const o = JSON.parse(localStorage.getItem(RULES_KEY) || 'null');
      if (o && typeof o === 'object') return Object.assign({}, DEFAULT_RULES, o);
    } catch (_) {}
    return Object.assign({}, DEFAULT_RULES);
  }
  function saveRules() { try { localStorage.setItem(RULES_KEY, JSON.stringify(st.rules)); } catch (_) {} }
  function getUnit() { try { return localStorage.getItem(UNIT_KEY) === 'R' ? 'R' : '$'; } catch (_) { return '$'; } }
  function setUnit(u) { try { localStorage.setItem(UNIT_KEY, u === 'R' ? 'R' : '$'); } catch (_) {} }

  function fmtR(v) {
    if (!Number.isFinite(v)) return '—';
    const s = v > 0.004 ? '+' : v < -0.004 ? '-' : '';
    return s + Math.abs(v).toFixed(2) + 'R';
  }
  function money(v, signed) {
    if (!Number.isFinite(v)) return '—';
    const s = v > 0.004 ? (signed === false ? '' : '+') : v < -0.004 ? '-' : '';
    const a = Math.abs(v);
    return s + '$' + (a >= 100 ? Math.round(a).toLocaleString() : a.toFixed(2));
  }
  const fmt = (r, usd, unit) => (unit === 'R' ? fmtR(r) : money(usd));
  const cls = v => (v > 0.004 ? 'pos' : v < -0.004 ? 'neg' : 'flat');

  /* ---------- the data: your real campaigns ---------- */
  function buildModel() {
    let camps = [];
    try { camps = (typeof mtAnVisibleCampaigns === 'function' ? mtAnVisibleCampaigns() : []) || []; } catch (_) {}
    const items = [];
    let skipped = 0, assumed = 0;
    camps.forEach(c => {
      const oneR = num(c.plannedRiskR), pl = num(c.realizedPl), mae = num(c.maeR), mfe = num(c.mfeR);
      if (!(oneR > 0) || !Number.isFinite(pl) || !Number.isFinite(mae) || !Number.isFinite(mfe)) { skipped++; return; }
      let ts = NaN;
      try { ts = typeof mtAnTime === 'function' ? mtAnTime(c.openTime || c.closeTime) : Date.parse(c.openTime || c.closeTime); } catch (_) {}
      const d = Number.isFinite(ts) ? new Date(ts) : null;
      let session = '';
      try { if (d && typeof sessionForDate === 'function') session = sessionForDate(d); } catch (_) {}
      let tags = [], note = '';
      try {
        const tr = typeof mtAnTradeForCampaign === 'function' ? mtAnTradeForCampaign(c) : null;
        if (tr) { tags = Array.isArray(tr.tags) ? tr.tags.slice() : []; note = String(tr.notes || tr.note || ''); }
      } catch (_) {}
      const pathR = (c.path && Array.isArray(c.path.pl) && c.path.pl.length > 1) ? c.path.pl.map(v => v / oneR) : null;
      let maeFirst;
      if (pathR) {
        let iMin = 0, iMax = 0;
        pathR.forEach((v, i) => { if (v < pathR[iMin]) iMin = i; if (v > pathR[iMax]) iMax = i; });
        maeFirst = iMin < iMax;
      } else { maeFirst = pl >= 0; assumed++; }
      const tailR = (c.tail && Array.isArray(c.tail.pl) && c.tail.pl.length > 1) ? c.tail.pl.map(v => v / oneR) : null;
      const actualR = pl / oneR;
      items.push({
        c, key: c.key || String(c.id), id: String(c.id), ts, oneR,
        date: d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '',
        time: d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '',
        dayKey: d ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') : '',
        long: /BUY|LONG/i.test(String(c.direction || '')),
        lots: num(c.volume) || 0,
        actualR, actualUsd: pl,
        maeR: -Math.abs(mae), mfeR: Math.max(0, mfe),
        gbR: Math.max(0, Math.max(0, mfe) - actualR),
        pathR, tailR, tailPeakR: tailR ? Math.max(...tailR) : null,
        maeFirst, tags, session, note,
      });
    });
    items.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    M = { items, skipped, assumed };
  }

  // Charts are drawn at the real width of their card, so text is never stretched.
  function cardW(id, fb) { const el = document.getElementById(id); const w = el ? el.clientWidth - 32 : 0; return Math.max(360, Math.round(w || fb)); }

  function unitLot() { try { const u = typeof lxUnitLot === 'function' ? lxUnitLot() : 0; return u > 0 ? u : 0; } catch (_) { return 0; } }

  /* ---------- the simulation ---------- */
  function simulate(it, r) {
    const slCap = r.slOn ? r.slR : -Infinity, tpCap = r.tpOn ? r.tpR : Infinity, be = r.be;
    let simR = it.actualR, reason = 'actual', idx = null;
    if (it.pathR) {
      let armed = false;
      for (let i = 0; i < it.pathR.length; i++) {
        const v = it.pathR[i];
        if (v >= tpCap) { simR = tpCap; reason = 'tp'; idx = i; break; }
        if (v <= slCap) { simR = slCap; reason = it.actualR < slCap ? 'slTrim' : 'slStop'; idx = i; break; }
        if (be != null) {
          if (armed && v <= 0) { simR = 0; reason = it.actualR < 0 ? 'beSave' : 'beTag'; idx = i; break; }
          if (v >= be) armed = true;
        }
      }
    } else {
      // No minute shape: fall back on the order of heat and profit that was assumed.
      const slHit = r.slOn && it.maeR <= r.slR, tpHit = r.tpOn && it.mfeR >= r.tpR;
      const beHit = be != null && it.mfeR >= be && it.actualR <= 0;
      const doSl = () => { simR = r.slR; reason = it.actualR < r.slR ? 'slTrim' : 'slStop'; };
      const doTp = () => { simR = r.tpR; reason = 'tp'; };
      const doBe = () => { simR = 0; reason = it.actualR < 0 ? 'beSave' : 'beTag'; };
      if (it.maeFirst) { if (slHit) doSl(); else if (tpHit) doTp(); else if (beHit) doBe(); }
      else { if (tpHit) doTp(); else if (beHit) doBe(); else if (slHit) doSl(); }
    }
    simR = reason === 'actual' ? it.actualR : r2(simR);
    return { simR, simUsd: simR * it.oneR, deltaR: r2(simR - it.actualR), deltaUsd: (simR - it.actualR) * it.oneR, reason, idx };
  }

  /* one row per campaign in, one summary out. `key` is 'r' or 'usd'. */
  function stats(list, key) {
    const out = { n: list.length, net: 0, avg: 0, win: 0, wins: 0, losses: 0, be: 0, pf: null, dd: 0, gb: 0 };
    let gp = 0, gl = 0, peak = 0, cum = 0;
    list.forEach(x => {
      const v = x[key];
      cum += v; out.net += v;
      if (x.r > 0.005) { out.wins++; gp += v; } else if (x.r < -0.005) { out.losses++; gl += Math.abs(v); } else out.be++;
      if (cum > peak) peak = cum;
      if (peak - cum > out.dd) out.dd = peak - cum;
      out.gb += x.gb;
    });
    out.avg = list.length ? out.net / list.length : 0;
    out.win = out.wins + out.losses ? (out.wins / (out.wins + out.losses)) * 100 : 0;
    out.pf = gl > 0 ? gp / gl : gp > 0 ? Infinity : null;
    return out;
  }
  const rowsOf = (items, mode) => items.map(it => mode === 'sim'
    ? { r: it.sim.simR, usd: it.sim.simUsd, gb: Math.max(0, it.mfeR - it.sim.simR) }
    : { r: it.actualR, usd: it.actualUsd, gb: it.gbR });

  function sweetSpot(items) {
    if (!items.length) return { rules: Object.assign({}, DEFAULT_RULES), liftR: 0, liftUsd: 0 };
    const sig = st.tag + '|' + st.session + '|' + items.length + '|' + (items[items.length - 1].key);
    if (optCache.sig === sig) return optCache.val;
    let best = -Infinity, bestRules = Object.assign({}, DEFAULT_RULES), bestUsd = 0;
    const actualUsd = items.reduce((a, it) => a + it.actualUsd, 0);
    SL_CAND.forEach(slR => TP_CAND.forEach(tpR => BE_CAND.forEach(be => {
      const rules = { slOn: true, slR, tpOn: true, tpR, be };
      let sum = 0, usd = 0;
      for (const it of items) { const s = simulate(it, rules); sum += s.simR; usd += s.simUsd; }
      if (sum > best) { best = sum; bestRules = rules; bestUsd = usd; }
    })));
    const val = { rules: bestRules, liftR: r2(best - items.reduce((a, it) => a + it.actualR, 0)), liftUsd: bestUsd - actualUsd };
    optCache = { sig, val };
    return val;
  }

  function buildView() {
    const items = M.items.filter(it =>
      (!st.tag || it.tags.indexOf(st.tag) >= 0) && (!st.session || it.session === st.session));
    items.forEach(it => { it.sim = simulate(it, st.rules); });
    const unit = getUnit(), key = unit === 'R' ? 'r' : 'usd';
    const A = stats(rowsOf(items, 'act'), key), S = stats(rowsOf(items, 'sim'), key);
    const impact = { tp: 0, beSave: 0, slTrim: 0, slStop: 0 };
    items.forEach(it => {
      const k = it.sim.reason;
      if (k === 'tp') impact.tp++; else if (k === 'beSave') impact.beSave++;
      else if (k === 'slTrim') impact.slTrim++; else if (k === 'slStop') impact.slStop++;
    });
    V = { items, unit, key, A, S, impact, opt: sweetSpot(items) };
    return V;
  }

  /* ---------- missed setups, placed on their own day ---------- */
  function missedList() {
    let list = [];
    try { list = (typeof opportunities !== 'undefined' && Array.isArray(opportunities)) ? opportunities : []; } catch (_) {}
    return list.filter(o => o && o.kind !== 'tip' && num(o.hypR) > 0 && o.date
      && (!st.tag || (Array.isArray(o.tags) && o.tags.indexOf(st.tag) >= 0))
      && (!st.session || o.session === st.session))
      .map(o => ({ day: String(o.date).slice(0, 10), r: num(o.hypR) }));
  }

  /* ---------- toolbar ---------- */
  function chips(values, cur, attr, allLabel) {
    return `<div class="dash-range">` + [''].concat(values).map(v =>
      `<button type="button" ${attr}="${esc(v)}" class="${cur === v ? 'active' : ''}">${esc(v || allLabel)}</button>`).join('') + `</div>`;
  }
  function paintBar() {
    const tags = [], sess = [];
    M.items.forEach(it => {
      it.tags.forEach(x => { if (tags.indexOf(x) < 0) tags.push(x); });
      if (it.session && sess.indexOf(it.session) < 0) sess.push(it.session);
    });
    const u = getUnit();
    document.getElementById('xsBar').innerHTML =
      `<div class="dash-toolbar-left">`
      + `<span class="dash-unit-seg" role="group"><button type="button" data-xs-unit="$" class="${u === '$' ? 'active' : ''}">$</button><button type="button" data-xs-unit="R" class="${u === 'R' ? 'active' : ''}">R</button></span>`
      + (tags.length ? chips(tags, st.tag, 'data-xs-tag', tt('xsAllTags', 'All tags')) : '')
      + (sess.length ? chips(sess, st.session, 'data-xs-sess', tt('xsAllSess', 'All sessions')) : '')
      + `</div><div class="xs-bar-act">`
      + `<button type="button" class="xs-btn" data-xs-act="base">${esc(tt('xsBaseline', 'Actual baseline'))}</button>`
      + `<button type="button" class="xs-btn gold" data-xs-act="sweet">${esc(tt('xsSweet', 'Apply sweet spot'))}</button></div>`;
  }

  /* ---------- KPI strip ---------- */
  function paintKpis() {
    const { A, S, unit, impact, items } = V;
    const f = v => (unit === 'R' ? fmtR(v) : money(v));
    const lift = S.net - A.net, ddDelta = S.dd - A.dd;
    const pf = x => (x === null ? '—' : !Number.isFinite(x) ? '∞' : x.toFixed(2));
    const avgOneR = items.length ? items.reduce((a, it) => a + it.oneR, 0) / items.length : 0;
    const box = (lbl, right, big, bigCls, side, foot) =>
      `<div class="dash-kpi"><div class="xs-k-top"><span class="dash-kpi-lbl">${esc(lbl)}</span><span class="xs-k-r">${right}</span></div>`
      + `<div class="xs-k-mid"><span class="xs-k-big ${bigCls}">${big}</span>${side}</div><div class="xs-k-foot">${foot}</div></div>`;
    const stopped = impact.slStop;
    document.getElementById('xsKpis').innerHTML =
      box(tt('xsKSim', 'Simulated net P&L'), esc(tt('xsKActual', 'Actual')) + ' ' + f(A.net), f(S.net), 'gold',
        `<span class="xs-k-side ${cls(lift)}">${f(lift)} ${esc(tt('xsLift', 'lift'))}</span>`,
        `1R ≈ ${money(avgOneR, false)} · ${S.n} ${esc(tt('xsCamp', 'campaigns'))}`)
      + box(tt('xsKExp', 'Expectancy / trade'), esc(tt('xsKActual', 'Actual')) + ' ' + f(A.avg), f(S.avg), '',
        `<span class="xs-k-side pos">${S.win.toFixed(0)}% ${esc(tt('xsWin', 'win'))}</span>`,
        `${S.wins}W · ${S.losses}L · ${S.be} BE`)
      + box(tt('xsKPF', 'Profit factor'), esc(tt('xsKActual', 'Actual')) + ' ' + pf(A.pf), pf(S.pf), '',
        `<span class="xs-k-side flat">${esc(tt('xsGive', 'Giveback'))} ${fmt(A.gb, A.gb * avgOneR, unit).replace(/^\+/, '')}</span>`,
        esc(tt('xsHits', '{tp} TP hits · {be} BE saves · {sl} trimmed', { tp: impact.tp, be: impact.beSave, sl: impact.slTrim })))
      + box(tt('xsKDD', 'Max drawdown'), esc(tt('xsKActual', 'Actual')) + ' -' + f(A.dd).replace(/^[+-]/, ''), '-' + f(S.dd).replace(/^[+-]/, ''), '',
        `<span class="xs-k-side ${ddDelta < -0.004 ? 'pos' : ddDelta > 0.004 ? 'neg' : 'flat'}">${ddDelta < -0.004 ? esc(f(Math.abs(ddDelta)).replace(/^[+-]/, '')) + ' ' + esc(tt('xsShallower', 'shallower')) : ddDelta > 0.004 ? esc(f(ddDelta).replace(/^[+-]/, '')) + ' ' + esc(tt('xsDeeper', 'deeper')) : esc(tt('xsUnchanged', 'Unchanged'))}</span>`,
        stopped === 0 ? esc(tt('xsStopped0', 'No winner stopped early by SL'))
          : esc(tt(stopped === 1 ? 'xsStopped1' : 'xsStoppedN', stopped === 1 ? '1 winner stopped early by SL' : '{n} winners stopped early by SL', { n: stopped })));
  }

  function paintNote() {
    const bits = [];
    if (M.assumed) bits.push(tt('xsAssumed', '{n} of {m} campaigns have no minute shape, so for them the order of heat and profit is assumed.', { n: M.assumed, m: M.items.length }));
    if (M.skipped) bits.push(tt('xsSkipped', '{n} campaigns were left out (no 1R or no excursion data).', { n: M.skipped }));
    document.getElementById('xsNote').innerHTML = bits.length ? `<div class="xs-note">${esc(bits.join(' '))}</div>` : '';
  }

  /* ---------- MAE vs MFE map ---------- */
  function paintMap() {
    const { items } = V, rules = st.rules;
    const W = cardW('xsMap', 680), H = Math.max(280, Math.min(340, Math.round(W * 0.42))), P = { top: 24, right: 24, bottom: 44, left: 54 };
    const pw = W - P.left - P.right, ph = H - P.top - P.bottom;
    const maxMae = Math.max(1.15, ...items.map(it => Math.abs(it.maeR) + 0.1));
    const maxMfe = Math.max(1.75, ...items.map(it => it.mfeR + 0.15));
    const X = r => P.left + (Math.abs(r) / maxMae) * pw;
    const Y = r => P.top + ph - (Math.max(0, r) / maxMfe) * ph;
    const slX = rules.slOn ? X(rules.slR) : null, tpY = rules.tpOn ? Y(rules.tpR) : null, beY = rules.be != null ? Y(rules.be) : null;
    let g = '';
    if (slX !== null && tpY !== null) g += `<rect class="xs-zone-gold" x="${P.left}" y="${P.top}" width="${Math.max(0, slX - P.left)}" height="${Math.max(0, tpY - P.top)}"/>`;
    if (slX !== null) g += `<rect class="xs-zone-red" x="${slX}" y="${P.top}" width="${Math.max(0, P.left + pw - slX)}" height="${ph}"/>`;
    [0, 0.5, 1.0, 1.5].forEach(v => {
      const y = Y(v);
      g += `<line class="xs-grid" x1="${P.left}" y1="${y}" x2="${P.left + pw}" y2="${y}"/><text class="xs-tx" x="${P.left - 10}" y="${y + 4}" text-anchor="end">+${v.toFixed(1)}R</text>`;
    });
    [0, 0.25, 0.5, 0.75, 1.0].forEach(v => {
      const x = X(-v);
      g += `<line class="xs-grid" x1="${x}" y1="${P.top}" x2="${x}" y2="${P.top + ph}"/><text class="xs-tx" x="${x}" y="${P.top + ph + 18}" text-anchor="middle">${v === 0 ? '0R' : '-' + v.toFixed(2) + 'R'}</text>`;
    });
    g += `<text class="xs-tx2" x="${P.left + pw / 2}" y="${H - 6}" text-anchor="middle">${esc(tt('xsAxisX', 'Max adverse excursion (heat suffered)'))}</text>`;
    g += `<text class="xs-tx2" x="14" y="${P.top + ph / 2}" text-anchor="middle" transform="rotate(-90 14 ${P.top + ph / 2})">${esc(tt('xsAxisY', 'Max favourable excursion (peak)'))}</text>`;
    if (beY !== null) g += `<line class="xs-be" x1="${P.left}" y1="${beY}" x2="${P.left + pw}" y2="${beY}"/><text class="xs-tx-be" x="${P.left + pw - 4}" y="${beY - 5}" text-anchor="end">BE +${rules.be.toFixed(2)}R</text>`;
    if (tpY !== null) g += `<line class="xs-tp" x1="${P.left}" y1="${tpY}" x2="${P.left + pw}" y2="${tpY}"/><text class="xs-tx-tp" x="${P.left + pw - 4}" y="${tpY - 6}" text-anchor="end">TP +${rules.tpR.toFixed(2)}R</text>`;
    if (slX !== null) g += `<line class="xs-sl" x1="${slX}" y1="${P.top}" x2="${slX}" y2="${P.top + ph}"/><text class="xs-tx-sl" x="${slX + 6}" y="${P.top + 12}">SL ${rules.slR.toFixed(2)}R</text>`;
    items.forEach(it => {
      const cx = X(it.maeR), cy = Y(it.mfeR), win = it.actualR >= 0;
      const imp = it.sim.deltaR > 0.02, hurt = it.sim.deltaR < -0.02, sel = st.sel === it.key;
      g += `<g class="xs-dot" data-xs-dot="${esc(it.key)}"><circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/>`
        + (imp || sel ? `<circle class="${sel ? 'xs-ring-sel' : 'xs-ring-imp'}" cx="${cx}" cy="${cy}" r="${sel ? 10 : 8.5}"/>` : '')
        + (hurt && !sel ? `<circle class="xs-ring-hurt" cx="${cx}" cy="${cy}" r="8"/>` : '')
        + `<circle class="xs-pt ${win ? 'w' : 'l'}" cx="${cx}" cy="${cy}" r="4.5"/></g>`;
    });
    document.getElementById('xsMap').innerHTML =
      `<div class="dash-card-hd"><div><h3>${esc(tt('xsMapTitle', 'MAE vs MFE · excursion map'))}</h3><div class="dash-card-sub">${esc(tt('xsMapSub', 'Heat suffered (across) against the peak profit reached (up). Click a dot for the real run.'))}</div></div>`
      + `<div class="xs-leg"><span><i class="xs-pt w"></i>${esc(tt('xsLegWin', 'Win'))}</span><span><i class="xs-pt l"></i>${esc(tt('xsLegLoss', 'Loss'))}</span><span><i class="xs-ring"></i>${esc(tt('xsLegImp', 'Improved'))}</span></div></div>`
      + `<div class="xs-chart" id="xsMapBox">${items.length ? `<svg viewBox="0 0 ${W} ${H}" class="xs-svg">${g}</svg>` : `<div class="xs-empty-s">${esc(tt('xsNoMatchFilter', 'No campaigns match the filters.'))}</div>`}<div class="xs-tip" id="xsTip" hidden></div></div>`;
  }
  function showTip(key) {
    const it = V.items.find(x => x.key === key), tip = document.getElementById('xsTip');
    if (!it || !tip) return;
    const u = V.unit;
    tip.innerHTML = `<div class="xs-tip-h"><b>${esc(it.id)}</b><span>${esc(it.date)} ${esc(it.time)}</span></div>`
      + `<div class="xs-tip-s">${it.long ? 'LONG' : 'SHORT'} · ${esc(it.tags.join(' / ') || tt('xsUntagged', 'Untagged'))}${it.session ? ' · ' + esc(it.session) : ''}</div>`
      + `<div class="xs-tip-g"><div><span>MAE / MFE</span><b><i class="neg">${it.maeR.toFixed(2)}R</i> / <i class="pos">+${it.mfeR.toFixed(2)}R</i></b></div>`
      + `<div><span>${esc(tt('xsKActual', 'Actual'))} → ${esc(tt('xsColSim', 'Simulated'))}</span><b><i class="${cls(it.actualR)}">${esc(fmt(it.actualR, it.actualUsd, u))}</i> → <i class="${it.sim.simR >= 0 ? 'gold' : 'neg'}">${esc(fmt(it.sim.simR, it.sim.simUsd, u))}</i></b></div></div>`
      + `<div class="xs-tip-f"><span>${esc(reasonTxt(it.sim.reason))}</span><b class="${cls(it.sim.deltaR)}">${it.sim.deltaR === 0 ? '0.00' : esc(fmt(it.sim.deltaR, it.sim.deltaUsd, u))}</b></div>`;
    tip.hidden = false;
  }
  function reasonTxt(k) {
    return ({
      actual: tt('xsR_actual', 'Actual exit'), tp: tt('xsR_tp', 'TP target hit'), slTrim: tt('xsR_slTrim', 'SL cap trimmed the loss'),
      slStop: tt('xsR_slStop', 'Stopped by the tighter SL'), beSave: tt('xsR_beSave', 'Protected at breakeven'), beTag: tt('xsR_beTag', 'Tagged out at breakeven'),
    })[k] || k;
  }

  /* ---------- exit rule simulator ---------- */
  function paintSim() {
    const r = st.rules, o = V.opt, u = V.unit;
    const beBtns = BE_OPTS.map(v => `<button type="button" data-xs-be="${v === null ? '' : v}" class="${r.be === v ? 'active' : ''}">${v === null ? esc(tt('xsOff', 'Off')) : '+' + v.toFixed(2)}</button>`).join('');
    const optTxt = `SL ${o.rules.slR.toFixed(2)}R · TP +${o.rules.tpR.toFixed(2)}R · ${o.rules.be != null ? 'BE +' + o.rules.be.toFixed(2) + 'R' : 'BE ' + esc(tt('xsOff', 'Off'))}`;
    document.getElementById('xsSim').innerHTML =
      `<div class="dash-card-hd"><div><h3>${esc(tt('xsSimTitle', 'Exit rule simulator'))}</h3><div class="dash-card-sub">${esc(tt('xsSimSub', 'Test a tighter stop, a fixed target and a move to breakeven.'))}</div></div></div>`
      + `<div class="xs-ctl"><div class="xs-ctl-t"><label><input type="checkbox" data-xs-chk="sl" ${r.slOn ? 'checked' : ''}> ${esc(tt('xsSL', 'Stop-loss cap'))}</label><b class="neg" id="xsSlVal">${r.slOn ? r.slR.toFixed(2) + 'R' : esc(tt('xsUncapped', 'Uncapped'))}</b></div>`
      + `<input type="range" min="-1.1" max="-0.15" step="0.05" value="${r.slR}" data-xs-rng="sl" ${r.slOn ? '' : 'disabled'}><div class="xs-ctl-r"><span>-1.10R ${esc(tt('xsWide', 'wide'))}</span><span>-0.15R ${esc(tt('xsTight', 'tight'))}</span></div></div>`
      + `<div class="xs-ctl"><div class="xs-ctl-t"><label><input type="checkbox" data-xs-chk="tp" ${r.tpOn ? 'checked' : ''}> ${esc(tt('xsTP', 'Fixed take-profit'))}</label><b class="gold" id="xsTpVal">${r.tpOn ? '+' + r.tpR.toFixed(2) + 'R' : esc(tt('xsActualExit', 'Actual exit'))}</b></div>`
      + `<input type="range" min="0.45" max="1.75" step="0.05" value="${r.tpR}" data-xs-rng="tp" ${r.tpOn ? '' : 'disabled'}><div class="xs-ctl-r"><span>+0.45R ${esc(tt('xsScalp', 'scalp'))}</span><span>+1.75R ${esc(tt('xsRunner', 'runner'))}</span></div></div>`
      + `<div class="xs-ctl"><div class="xs-ctl-t"><span>${esc(tt('xsBE', 'Move SL to breakeven at'))}</span><b class="blue">${r.be != null ? '+' + r.be.toFixed(2) + 'R' : esc(tt('xsOff', 'Off'))}</b></div><div class="lx-seg xs-be-seg">${beBtns}</div></div>`
      + `<div class="xs-opt"><div class="xs-ctl-t"><span>${esc(tt('xsOptTitle', 'Computed sweet spot'))}</span><b class="${cls(o.liftR)}">${esc(fmt(o.liftR, o.liftUsd, u))} ${esc(tt('xsVsActual', 'vs actual'))}</b></div>`
      + `<div class="xs-opt-r">${optTxt}</div><div class="xs-opt-w">${esc(tt('xsOptWarn', 'Fitted on the same {n} campaigns it is graded on, so treat it as a hint.', { n: V.items.length }))}</div>`
      + `<button type="button" class="xs-btn wide" data-xs-act="snap">${esc(tt('xsOptSnap', 'Snap sliders to it'))}</button></div>`;
  }

  /* ---------- equity curve ---------- */
  let EQ = null;
  function paintEq() {
    const { items, unit, key } = V;
    const miss = st.ghost ? missedList() : [];
    const pts = [{ id: 'Start', label: tt('xsStart', 'Start'), a: 0, s: 0, g: 0 }];
    let a = 0, s = 0;
    items.forEach(it => {
      a += key === 'r' ? it.actualR : it.actualUsd; s += key === 'r' ? it.sim.simR : it.sim.simUsd;
      const mR = miss.filter(m => m.day <= it.dayKey).reduce((x, m) => x + m.r, 0);
      pts.push({ id: it.id, label: it.date, a, s, g: a + (key === 'r' ? mR : mR * it.oneR) });
    });
    const sc = key === 'r' ? 1 : 100;
    const vals = pts.flatMap(p => (st.ghost && miss.length ? [p.a, p.s, p.g] : [p.a, p.s]));
    const lo = Math.min(-0.5 * sc, ...vals), hi = Math.max(1.5 * sc, ...vals), span = hi - lo || 1;
    const W = cardW('xsEq', 680), H = 230, P = { top: 20, right: 20, bottom: 30, left: 62 };
    const pw = W - P.left - P.right, ph = H - P.top - P.bottom;
    const X = i => P.left + (pts.length > 1 ? (i / (pts.length - 1)) * pw : 0);
    const Y = v => P.top + ph - ((v - lo) / span) * ph;
    const path = f => pts.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(f(p)).toFixed(1)).join(' ');
    const label = v => (key === 'r' ? fmtR(v) : money(v));
    let g = '';
    [lo, 0, hi * 0.5, hi].filter((v, i, arr) => arr.findIndex(x => Math.abs(x - v) < span * 0.06) === i).forEach(v => {
      const y = Y(v), z = Math.abs(v) < span * 0.01;
      g += `<line class="xs-grid ${z ? 'zero' : ''}" x1="${P.left}" y1="${y}" x2="${P.left + pw}" y2="${y}"/><text class="xs-tx" x="${P.left - 8}" y="${y + 4}" text-anchor="end">${esc(label(v))}</text>`;
    });
    if (pts.length > 1) g += `<path class="xs-area" d="${path(p => p.s)} L ${X(pts.length - 1).toFixed(1)} ${Y(0).toFixed(1)} L ${X(0).toFixed(1)} ${Y(0).toFixed(1)} Z"/>`;
    if (st.ghost && miss.length) g += `<path class="xs-line-ghost" d="${path(p => p.g)}"/>`;
    g += `<path class="xs-line-act" d="${path(p => p.a)}"/><path class="xs-line-sim" d="${path(p => p.s)}"/>`;
    g += `<g id="xsEqMark" hidden><line class="xs-eq-v" id="xsEqV" y1="${P.top}" y2="${P.top + ph}"/><circle class="xs-eq-a" id="xsEqA" r="4"/><circle class="xs-eq-s" id="xsEqS" r="4.5"/><circle class="xs-eq-g" id="xsEqG" r="4" ${st.ghost && miss.length ? '' : 'hidden'}/></g>`;
    pts.forEach((p, i) => {
      const show = i === 0 || i === pts.length - 1 || (pts.length > 6 && i % Math.ceil(pts.length / 5) === 0);
      if (show) g += `<text class="xs-tx" x="${X(i)}" y="${H - 6}" text-anchor="middle">${esc(p.label)}</text>`;
    });
    const colW = pw / Math.max(1, pts.length - 1);
    pts.forEach((p, i) => { g += `<rect class="xs-eq-hit" data-xs-eq="${i}" x="${Math.max(P.left, X(i) - colW / 2)}" y="${P.top}" width="${colW}" height="${ph}"/>`; });
    EQ = { pts, X, Y, label, ghost: st.ghost && miss.length > 0, missN: miss.length, missR: miss.reduce((x, m) => x + m.r, 0), unit };
    document.getElementById('xsEq').innerHTML =
      `<div class="dash-card-hd"><div><h3>${esc(tt('xsEqTitle', 'Equity curve · actual vs simulated'))}</h3>`
      + `<div class="dash-card-sub">${esc(tt('xsEqSub', 'Running total over {n} campaigns', { n: items.length }))}${EQ.ghost ? ' · ' + esc(tt('xsGhostSub', '{n} missed setups (+{r}R) on their own days', { n: EQ.missN, r: EQ.missR.toFixed(2) })) : ''}</div></div>`
      + `<div class="xs-eq-act"><div class="xs-leg"><span><i class="xs-ln act"></i>${esc(tt('xsKActual', 'Actual'))}</span><span><i class="xs-ln sim"></i>${esc(tt('xsColSim', 'Simulated'))}</span>${EQ.ghost ? `<span><i class="xs-ln ghost"></i>${esc(tt('xsEqGhost', 'Missed setups'))}</span>` : ''}</div>`
      + `<button type="button" class="xs-btn ${st.ghost ? 'blue' : ''}" data-xs-act="ghost">${esc(st.ghost ? tt('xsGhostOff', 'Hide missed setups') : tt('xsGhostOn', 'Show missed setups'))}</button></div></div>`
      + `<div class="xs-eq-read" id="xsEqRead"></div>`
      + `<div class="xs-chart">${items.length ? `<svg viewBox="0 0 ${W} ${H}" class="xs-svg" id="xsEqSvg">${g}</svg>` : `<div class="xs-empty-s">${esc(tt('xsNoMatchFilter', 'No campaigns match the filters.'))}</div>`}</div>`;
    eqRead(pts.length - 1, false);
  }
  function eqRead(i, mark) {
    if (!EQ || !EQ.pts[i]) return;
    const p = EQ.pts[i], lab = EQ.label;
    const el = document.getElementById('xsEqRead');
    if (el) el.innerHTML = `<b>${i === 0 ? esc(tt('xsStart', 'Start')) : esc(p.id) + ' (' + esc(p.label) + ')'}</b>`
      + `<span>${esc(tt('xsKActual', 'Actual'))}: <b class="${cls(p.a)}">${esc(lab(p.a))}</b></span>`
      + `<span>${esc(tt('xsColSim', 'Simulated'))}: <b class="gold">${esc(lab(p.s))}</b></span>`
      + `<span>${esc(tt('xsRuleLift', 'Rule lift'))}: <b class="${cls(p.s - p.a)}">${esc(lab(p.s - p.a))}</b></span>`
      + (EQ.ghost ? `<span>${esc(tt('xsEqGhost', 'Missed setups'))}: <b class="blue">${esc(lab(p.g))}</b></span>` : '');
    const m = document.getElementById('xsEqMark');
    if (!m) return;
    m.hidden = !mark;
    if (!mark) return;
    const x = EQ.X(i);
    const set = (id, cx, cy) => { const e = document.getElementById(id); if (!e) return; if (cx != null) e.setAttribute('cx', cx); if (cy != null) e.setAttribute('cy', cy); };
    const v = document.getElementById('xsEqV'); if (v) { v.setAttribute('x1', x); v.setAttribute('x2', x); }
    set('xsEqA', x, EQ.Y(p.a)); set('xsEqS', x, EQ.Y(p.s)); set('xsEqG', x, EQ.Y(p.g));
  }

  /* ---------- audit table ---------- */
  function paintTable() {
    const { items, unit } = V;
    const q = st.search.trim().toLowerCase();
    let list = items.filter(it => !q || it.id.toLowerCase().indexOf(q) >= 0 || it.note.toLowerCase().indexOf(q) >= 0
      || it.tags.some(x => x.toLowerCase().indexOf(q) >= 0) || it.session.toLowerCase().indexOf(q) >= 0
      || reasonTxt(it.sim.reason).toLowerCase().indexOf(q) >= 0);
    if (st.sort === 'delta') list = list.slice().sort((a, b) => b.sim.deltaR - a.sim.deltaR);
    else if (st.sort === 'give') list = list.slice().sort((a, b) => b.gbR - a.gbR);
    else if (st.sort === 'mae') list = list.slice().sort((a, b) => a.maeR - b.maeR);
    else list = list.slice().reverse();
    const ul = unitLot();
    const rows = list.slice(0, 300).map(it => {
      const d = it.sim.deltaR;
      return `<tr data-xs-row="${esc(it.key)}" class="${st.sel === it.key ? 'sel' : ''}">`
        + `<td><b>${esc(it.id)}</b> <span class="mut">${esc(it.date)} ${esc(it.time)}</span></td>`
        + `<td><b class="${it.long ? 'pos' : 'neg'}">${it.long ? 'LONG' : 'SHORT'}</b> <span class="mut">${it.lots.toFixed(2)}${ul ? ' · ' + (it.lots / ul).toFixed(1) + 'u' : ''}</span></td>`
        + `<td class="sans">${esc(it.tags.join(' / ') || tt('xsUntagged', 'Untagged'))}${it.session ? ' <span class="mut">· ' + esc(it.session) + '</span>' : ''}</td>`
        + `<td class="r"><span class="neg">${it.maeR.toFixed(2)}R</span> <span class="mut">/</span> <span class="pos">+${it.mfeR.toFixed(2)}R</span></td>`
        + `<td class="r ${cls(it.actualR)}">${esc(fmt(it.actualR, it.actualUsd, unit))}</td>`
        + `<td class="r ${it.sim.simR >= 0 ? 'gold' : 'neg'}"><b>${esc(fmt(it.sim.simR, it.sim.simUsd, unit))}</b></td>`
        + `<td class="r ${cls(d)}">${d === 0 ? '—' : esc(fmt(d, it.sim.deltaUsd, unit))}</td>`
        + `<td class="sans mut">${esc(reasonTxt(it.sim.reason))}</td></tr>`;
    }).join('');
    document.getElementById('xsTbl').innerHTML =
      `<div class="dash-card-hd"><div><h3>${esc(tt('xsTblTitle', 'Campaign exit audit'))}</h3><div class="dash-card-sub">${esc(tt('xsTblSub', 'Click a row for the real run and what came after the close.'))}</div></div>`
      + `<div class="xs-tbl-act"><input type="text" id="xsSearch" class="xs-in" value="${esc(st.search)}" placeholder="${esc(tt('xsSearch', 'Filter ID, tag, note…'))}">`
      + `<select id="xsSort" class="xs-in"><option value="new">${esc(tt('xsSortNew', 'Newest first'))}</option><option value="delta">${esc(tt('xsSortDelta', 'Highest rule lift'))}</option><option value="give">${esc(tt('xsSortGive', 'Largest giveback'))}</option><option value="mae">${esc(tt('xsSortMae', 'Deepest heat'))}</option></select></div></div>`
      + `<div class="xs-tbl-wrap"><table class="xs-tbl"><thead><tr><th>${esc(tt('xsColId', 'ID / date'))}</th><th>${esc(tt('xsColDir', 'Dir / size'))}</th><th>${esc(tt('xsColSetup', 'Setup · session'))}</th><th class="r">MAE / MFE</th><th class="r">${esc(tt('xsKActual', 'Actual'))}</th><th class="r">${esc(tt('xsColSim', 'Simulated'))}</th><th class="r">${esc(tt('xsColDelta', 'Delta'))}</th><th>${esc(tt('xsColRule', 'Rule'))}</th></tr></thead>`
      + `<tbody>${rows || `<tr><td colspan="8" class="empty">${esc(tt('xsNoMatchFilter', 'No campaigns match the filters.'))}</td></tr>`}</tbody></table></div>`;
    const sel = document.getElementById('xsSort'); if (sel) sel.value = st.sort;
  }

  /* ---------- the real run (slide-over) ---------- */
  function paintDrawer() {
    const host = document.getElementById('xsDrawer');
    const it = st.sel ? (V.items.find(x => x.key === st.sel) || M.items.find(x => x.key === st.sel)) : null;
    if (!it) { host.innerHTML = ''; return; }
    if (!it.sim) it.sim = simulate(it, st.rules);
    const u = V.unit, ul = unitLot();
    const postGain = it.tailPeakR != null ? it.tailPeakR - it.actualR : null;
    const stat = (lbl, big, bigCls, sub) => `<div><div class="xs-d-l">${esc(lbl)}</div><div class="xs-d-v ${bigCls}">${big}</div><div class="xs-d-s">${sub}</div></div>`;
    host.innerHTML = `<div class="xs-ov" data-xs-close="1"><aside class="xs-dr" data-xs-keep="1">`
      + `<div class="xs-d-hd"><div><div class="xs-d-id"><b>${esc(it.id)}</b><span class="${it.long ? 'pos' : 'neg'}">${it.long ? 'LONG' : 'SHORT'}</span><span class="mut">· ${it.lots.toFixed(2)} lot${ul ? ' (' + (it.lots / ul).toFixed(1) + 'u)' : ''}</span></div>`
      + `<div class="xs-d-sub">${esc(it.date)} ${esc(it.time)}${it.session ? ' · ' + esc(it.session) : ''}${it.tags.length ? ' · ' + esc(it.tags.join(' / ')) : ''}</div></div>`
      + `<button type="button" class="xs-btn" data-xs-close="1">${esc(tt('xsClose', 'Close'))}</button></div>`
      + `<div class="xs-d-stats">`
      + stat(tt('xsActualRes', 'Actual result'), esc(fmt(it.actualR, it.actualUsd, u)), cls(it.actualR), esc(tt('xsGive', 'Giveback')) + ': ' + esc(fmt(it.gbR, it.gbR * it.oneR, u).replace(/^\+/, '')))
      + stat(tt('xsSimRes', 'Simulated result'), esc(fmt(it.sim.simR, it.sim.simUsd, u)), it.sim.simR >= 0 ? 'gold' : 'neg', esc(reasonTxt(it.sim.reason)))
      + stat(tt('xsPostPeak', 'Peak after the close'), it.tailPeakR != null ? esc(fmtR(it.tailPeakR)) : '—', 'blue',
        it.tailPeakR == null ? esc(tt('xsNoTail', 'No after-close data')) : postGain > 0.2 ? esc(tt('xsRunnerMissed', '+{x}R runner missed', { x: postGain.toFixed(2) })) : esc(tt('xsNearPeak', 'Exit near the peak')))
      + `</div><div class="xs-d-h4">${esc(tt('xsPathTitle', 'Real run in R, and the hour after the close'))}</div><div class="xs-d-chart">${drawerSvg(it)}</div>`
      + `<div class="xs-d-act"><button type="button" class="xs-btn" data-xs-full="${esc(it.key)}">${esc(tt('xsFullChart', 'Open full chart'))}</button></div>`
      + (it.note ? `<div class="xs-d-note"><div class="xs-d-h4">${esc(tt('xsNote', 'Journal note'))}</div><p>${esc(it.note)}</p></div>` : '')
      + `</aside></div>`;
  }
  function drawerSvg(it) {
    if (!it.pathR) return `<div class="xs-empty-s">${esc(tt('mtAnNoShape', 'No shape for this basket.'))}</div>`;
    const r = st.rules, live = it.pathR, tail = it.tailR || [];
    const W = 560, H = 230, P = { top: 20, right: 16, bottom: 26, left: 46 };
    const pw = W - P.left - P.right, ph = H - P.top - P.bottom;
    const all = live.concat(tail);
    const lo = Math.min(-0.35, r.slOn ? r.slR - 0.1 : -0.35, ...all), hi = Math.max(0.6, r.tpOn ? r.tpR + 0.1 : 0.6, ...all), span = hi - lo || 1;
    const total = live.length + tail.length;
    const X = i => P.left + (i / Math.max(1, total - 1)) * pw;
    const Y = v => P.top + ph - ((v - lo) / span) * ph;
    const line = (arr, off) => arr.map((v, i) => (i ? 'L' : 'M') + X(i + off).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
    let iMin = 0, iMax = 0; live.forEach((v, i) => { if (v < live[iMin]) iMin = i; if (v > live[iMax]) iMax = i; });
    const exitX = X(live.length - 1);
    let g = '';
    if (tail.length) g += `<rect class="xs-zone-blue" x="${exitX}" y="${P.top}" width="${Math.max(0, P.left + pw - exitX)}" height="${ph}"/><text class="xs-tx-be" x="${exitX + 6}" y="${P.top + 12}">${esc(tt('xsAfter', 'After the close'))}</text>`;
    g += `<line class="xs-grid zero" x1="${P.left}" y1="${Y(0)}" x2="${P.left + pw}" y2="${Y(0)}"/><text class="xs-tx" x="${P.left - 6}" y="${Y(0) + 3.5}" text-anchor="end">0R</text>`;
    if (r.slOn) g += `<line class="xs-sl" x1="${P.left}" y1="${Y(r.slR)}" x2="${P.left + pw}" y2="${Y(r.slR)}"/>`;
    if (r.tpOn) g += `<line class="xs-tp" x1="${P.left}" y1="${Y(r.tpR)}" x2="${P.left + pw}" y2="${Y(r.tpR)}"/>`;
    if (r.be != null) g += `<line class="xs-be" x1="${P.left}" y1="${Y(r.be)}" x2="${P.left + pw}" y2="${Y(r.be)}"/>`;
    g += `<path class="xs-line-sim" d="${line(live, 0)}"/>`;
    if (tail.length) g += `<path class="xs-line-tail" d="${line(tail, live.length)}"/>`;
    g += `<circle class="xs-pt l" cx="${X(iMin)}" cy="${Y(live[iMin])}" r="4"/><circle class="xs-pt w" cx="${X(iMax)}" cy="${Y(live[iMax])}" r="4"/>`;
    if (it.sim.idx != null) g += `<line class="xs-eq-v" x1="${X(it.sim.idx)}" x2="${X(it.sim.idx)}" y1="${P.top}" y2="${P.top + ph}"/><circle class="xs-eq-s" cx="${X(it.sim.idx)}" cy="${Y(it.sim.simR)}" r="5"/>`;
    g += `<text class="xs-tx" x="${X(0)}" y="${H - 6}" text-anchor="middle">${esc(tt('mtChEntry', 'Entry'))}</text><text class="xs-tx" x="${exitX}" y="${H - 6}" text-anchor="middle">${esc(tt('mtChExit', 'Exit'))}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" class="xs-svg">${g}</svg>`;
  }

  /* ---------- put it together ---------- */
  function paintAll(skipSim) {
    buildView();
    paintBar(); paintKpis(); paintMap(); if (!skipSim) paintSim(); paintEq(); paintTable(); paintDrawer();
  }

  function render(rootId) {
    const root = document.getElementById(rootId || 'exitstrRoot');
    if (!root) return;
    buildModel();
    if (!M.items.length) {
      root.innerHTML = `<div class="dash-wrap xs-wrap"><div class="dash-card xs-empty">${esc(tt('xsEmpty', 'No MT5 campaigns with a known 1R yet. Connect MT5 in the MT5 tab and let it sync; the tab fills itself.'))}</div></div>`;
      return;
    }
    root.innerHTML = `<div class="dash-wrap xs-wrap"><div class="dash-toolbar" id="xsBar"></div><div id="xsNote"></div>`
      + `<div class="xs-kpis" id="xsKpis"></div><div class="xs-row"><div class="dash-card xs-map" id="xsMap"></div><div class="dash-card xs-sim" id="xsSim"></div></div>`
      + `<div class="dash-card" id="xsEq"></div><div class="dash-card" id="xsTbl"></div><div id="xsDrawer"></div></div>`;
    paintNote();
    paintAll(false);
    bind(root);
  }

  function setRule(patch, skipSim) { Object.assign(st.rules, patch); saveRules(); paintAll(skipSim); }

  function bind(root) {
    if (st.bound === root) return;
    st.bound = root;
    root.addEventListener('click', e => {
      const q = sel => e.target.closest(sel);
      let el;
      if ((el = q('[data-xs-unit]'))) { setUnit(el.getAttribute('data-xs-unit')); paintAll(false); return; }
      if ((el = q('[data-xs-tag]'))) { st.tag = el.getAttribute('data-xs-tag'); st.sel = null; paintAll(false); return; }
      if ((el = q('[data-xs-sess]'))) { st.session = el.getAttribute('data-xs-sess'); st.sel = null; paintAll(false); return; }
      if ((el = q('[data-xs-act]'))) {
        const a = el.getAttribute('data-xs-act');
        if (a === 'base') setRule(Object.assign({}, BASELINE_RULES), false);
        else if (a === 'sweet' || a === 'snap') setRule(Object.assign({}, V.opt.rules), false);
        else if (a === 'ghost') { st.ghost = !st.ghost; paintEq(); }
        return;
      }
      if ((el = q('[data-xs-be]'))) { const v = el.getAttribute('data-xs-be'); setRule({ be: v === '' ? null : Number(v) }, false); return; }
      if ((el = q('[data-xs-full]'))) {
        const it = M.items.find(x => x.key === el.getAttribute('data-xs-full'));
        st.sel = null; paintDrawer();
        try { if (it && typeof window.mtAnOpenCampaignPop === 'function') window.mtAnOpenCampaignPop(it.c); } catch (_) {}
        return;
      }
      if (q('[data-xs-close]') && !(q('[data-xs-keep]') && !e.target.closest('button[data-xs-close]'))) { st.sel = null; paintMap(); paintTable(); paintDrawer(); return; }
      if ((el = q('[data-xs-dot]')) || (el = q('[data-xs-row]'))) {
        st.sel = el.getAttribute('data-xs-dot') || el.getAttribute('data-xs-row');
        paintMap(); paintTable(); paintDrawer();
      }
    });
    root.addEventListener('change', e => {
      const t0 = e.target;
      if (t0.matches && t0.matches('[data-xs-chk]')) { setRule(t0.getAttribute('data-xs-chk') === 'sl' ? { slOn: t0.checked } : { tpOn: t0.checked }, false); return; }
      if (t0.id === 'xsSort') { st.sort = t0.value; paintTable(); }
    });
    root.addEventListener('input', e => {
      const t0 = e.target;
      if (t0.matches && t0.matches('[data-xs-rng]')) {
        const v = Number(t0.value);
        if (t0.getAttribute('data-xs-rng') === 'sl') { st.rules.slR = v; const l = document.getElementById('xsSlVal'); if (l) l.textContent = v.toFixed(2) + 'R'; }
        else { st.rules.tpR = v; const l = document.getElementById('xsTpVal'); if (l) l.textContent = '+' + v.toFixed(2) + 'R'; }
        saveRules(); paintAll(true);          // the slider being dragged is left alone
        return;
      }
      if (t0.id === 'xsSearch') {
        st.search = t0.value; const pos = t0.selectionStart; paintTable();
        const n = document.getElementById('xsSearch'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} }
      }
    });
    root.addEventListener('mouseover', e => {
      const d = e.target.closest('[data-xs-dot]'); if (d) { showTip(d.getAttribute('data-xs-dot')); return; }
      const h = e.target.closest('[data-xs-eq]'); if (h) eqRead(Number(h.getAttribute('data-xs-eq')), true);
    });
    root.addEventListener('mouseout', e => {
      if (e.target.closest && e.target.closest('[data-xs-dot]')) { const tip = document.getElementById('xsTip'); if (tip) tip.hidden = true; }
      if (e.target.closest && e.target.closest('#xsEqSvg') && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('#xsEqSvg'))) eqRead(EQ ? EQ.pts.length - 1 : 0, false);
    });
    let rz = null;
    window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (V && root.isConnected && root.offsetParent) { paintMap(); paintEq(); } }, 150); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && st.sel) { st.sel = null; if (V) { paintMap(); paintTable(); paintDrawer(); } } });
  }

  window.LedgerExitStr = { render, simulate, stats, _state: st };
})();
