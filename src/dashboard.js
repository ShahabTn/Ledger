/* ==========================================================================
   Ledger XAU — Dashboard Module (Exact 1-to-1 Port of Approved Blueprint)
   Strictly read-only over existing MT5 campaigns & journal arrays.
   Zero edits to trading, PnL, calendar, or MT5 calculation formulas.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LedgerDashboard = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DASH_LAYOUT_KEY = 'ledger_xau_dash_layout_v1';
  const DASH_DND_KEY = 'ledger_xau_dash_dnd_v1';
  const SETUP_MODE_KEY = 'ledger_xau_setup_mode_v1';

  // $ or R. R = profit divided by 1R of that day (see lxDayR in index.html).
  const DASH_UNIT_KEY = 'ledger_xau_dash_unit_v1';
  function getDashUnit() {
    try { return localStorage.getItem(DASH_UNIT_KEY) === 'R' ? 'R' : '$'; } catch (_) { return '$'; }
  }
  function setDashUnit(u) {
    try { localStorage.setItem(DASH_UNIT_KEY, u === 'R' ? 'R' : '$'); } catch (_) {}
  }
  function fmtR(v, d) {
    if (v == null || !Number.isFinite(v)) return '—';
    const dd = d != null ? d : 1;
    return `${v > 0 ? '+' : v < 0 ? '-' : ''}${Math.abs(v).toFixed(dd)}R`;
  }
  function unitSwitchHtml() {
    const u = getDashUnit();
    return `<span class="dash-unit-seg" role="group" aria-label="Show in dollars or R">
      <button type="button" data-dash-unit="$" class="${u === '$' ? 'active' : ''}" title="Dollars">$</button>
      <button type="button" data-dash-unit="R" class="${u === 'R' ? 'active' : ''}" title="R = profit divided by your risk of that day">R</button></span>`;
  }
  function tt(key, fb) {
    try { if (typeof t === 'function') { const v = t(key); if (v && v !== key) return v; } } catch (_) {}
    return fb;
  }
  function dayROf(key) {
    try { return typeof lxDayR === 'function' ? lxDayR(key) : null; } catch (_) { return null; }
  }
  function unitCount(vol) {
    let u = 0;
    try { u = typeof lxUnitLot === 'function' ? lxUnitLot() : 0; } catch (_) {}
    if (!(u > 0) || !(Number(vol) > 0)) return '';
    const n = Number(vol) / u;
    const r = Math.round(n * 10) / 10;
    return `${Number.isInteger(r) ? r : r.toFixed(1)}u`;
  }

  function getSetupMode() {
    try { return localStorage.getItem(SETUP_MODE_KEY) === 'single' ? 'single' : 'combo'; } catch (_) { return 'combo'; }
  }

  function setSetupMode(m) {
    try { localStorage.setItem(SETUP_MODE_KEY, m === 'single' ? 'single' : 'combo'); } catch (_) {}
  }

  function isDashDndEnabled() {
    try { return localStorage.getItem(DASH_DND_KEY) === '1'; } catch (e) { return false; }
  }

  function setDashDndEnabled(on) {
    try { localStorage.setItem(DASH_DND_KEY, on ? '1' : '0'); } catch (e) {}
  }
  const DEFAULT_DASH_LAYOUT = {
    rows: ['kpis', 'row2', 'row3', 'row4'],
    kpis: ['net', 'wr', 'pf', 'dd', 'hold', 'sizegauge'],
    row2: ['inbox', 'live', 'opps'],
    row3: ['equity', 'minical'],
    row4: ['sessions', 'streak', 'setups']
  };

  function normOrder(arr, def) {
    if (!Array.isArray(arr)) return def.slice();
    const out = arr.filter(k => def.includes(k));
    def.forEach(k => { if (!out.includes(k)) out.push(k); });
    return out;
  }

  function getDashLayout() {
    try {
      const raw = JSON.parse(localStorage.getItem(DASH_LAYOUT_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        return {
          rows: normOrder(raw.rows, DEFAULT_DASH_LAYOUT.rows),
          kpis: normOrder(raw.kpis, DEFAULT_DASH_LAYOUT.kpis),
          row2: normOrder(Array.isArray(raw.row2) && !raw.row2.includes('live')
            ? raw.row2.reduce((a, k) => { a.push(k); if (k === 'inbox') a.push('live'); return a; }, [])
            : raw.row2, DEFAULT_DASH_LAYOUT.row2),
          row3: normOrder(raw.row3, DEFAULT_DASH_LAYOUT.row3),
          row4: normOrder(raw.row4, DEFAULT_DASH_LAYOUT.row4)
        };
      }
    } catch (e) {}
    return {
      rows: DEFAULT_DASH_LAYOUT.rows.slice(),
      kpis: DEFAULT_DASH_LAYOUT.kpis.slice(),
      row2: DEFAULT_DASH_LAYOUT.row2.slice(),
      row3: DEFAULT_DASH_LAYOUT.row3.slice(),
      row4: DEFAULT_DASH_LAYOUT.row4.slice()
    };
  }

  function saveDashLayout(layout) {
    try { localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify(layout)); } catch (e) {}
  }

  function resetDashLayout() {
    try { localStorage.removeItem(DASH_LAYOUT_KEY); } catch (e) {}
  }

  function isDashLayoutCustom(layout) {
    return Object.keys(DEFAULT_DASH_LAYOUT).some(k =>
      JSON.stringify(layout[k]) !== JSON.stringify(DEFAULT_DASH_LAYOUT[k])
    );
  }

  const THEME_DEFS = [
    { id: 'obsidian', name: 'Obsidian Gold',      base: 'dark',  skin: 'obsidian', bg: '#0B0D11', panel: '#13161D', accent: '#E5B84B', tag: 'Modern Dark' },
    { id: 'tvcarbon', name: 'TradingView Carbon', base: 'dark',  skin: 'tvcarbon', bg: '#131722', panel: '#1E222D', accent: '#2962FF', tag: 'Modern Dark' },
    { id: 'sapphire', name: 'Deep Sapphire',      base: 'dark',  skin: 'sapphire', bg: '#080E1C', panel: '#0F172A', accent: '#38BDF8', tag: 'Modern Dark' },
    { id: 'graphite', name: 'Terminal Graphite',  base: 'dark',  skin: 'graphite', bg: '#090B0E', panel: '#101318', accent: '#22D3EE', tag: 'Modern Dark' },
    { id: 'nordic',   name: 'Nordic Slate',       base: 'light', skin: 'nordic',   bg: '#F3F5F9', panel: '#FFFFFF', accent: '#2563EB', tag: 'Modern Light' },
    { id: 'ivory',    name: 'Warm Ivory',         base: 'light', skin: 'ivory',    bg: '#F3EFE6', panel: '#FDFBF7', accent: '#B47B2B', tag: 'Modern Light' },
    { id: 'light',    name: 'Classic Paper',      base: 'light', skin: null,       bg: '#ECE7DA', panel: '#E5DEC9', accent: '#268BD2', tag: 'Classic' },
    { id: 'dark',     name: 'Classic Charcoal',   base: 'dark',  skin: null,       bg: '#131416', panel: '#1A1B1E', accent: '#E8B94A', tag: 'Classic' },
    { id: 'midnight', name: 'Classic Midnight',   base: 'dark',  skin: 'midnight', bg: '#0C101F', panel: '#121829', accent: '#4590F7', tag: 'Classic' },
    { id: 'aurora', name: 'Aurora Violet', base: 'dark', skin: 'aurora', bg: '#0D0A18', panel: '#151126', accent: '#A78BFA', tag: 'Modern Dark' },
    { id: 'copper', name: 'Copper Ember', base: 'dark', skin: 'copper', bg: '#110C09', panel: '#1A130F', accent: '#E8894A', tag: 'Modern Dark' },
    { id: 'onyx', name: 'Onyx Champagne', base: 'dark', skin: 'onyx', bg: '#09090A', panel: '#121214', accent: '#D9C59B', tag: 'Modern Dark' },
    { id: 'rose', name: 'Rose Noir', base: 'dark', skin: 'rose', bg: '#110A0E', panel: '#1A1017', accent: '#F27A9F', tag: 'Modern Dark' },
    { id: 'mint', name: 'Arctic Mint', base: 'dark', skin: 'mint', bg: '#07110F', panel: '#0E1B18', accent: '#5EEAD4', tag: 'Modern Dark' },
    { id: 'sage', name: 'Sage Linen', base: 'light', skin: 'sage', bg: '#EBEFE6', panel: '#FAFBF7', accent: '#3F7A55', tag: 'Modern Light' },
    { id: 'blush', name: 'Blush Porcelain', base: 'light', skin: 'blush', bg: '#F6EDEC', panel: '#FFFBFA', accent: '#B8465E', tag: 'Modern Light' },
    { id: 'frost', name: 'Sky Frost', base: 'light', skin: 'frost', bg: '#E8F0F6', panel: '#FFFFFF', accent: '#0B76B8', tag: 'Modern Light' },
    { id: 'lavender', name: 'Lavender Mist', base: 'light', skin: 'lavender', bg: '#EEEBF7', panel: '#FFFFFF', accent: '#6445D6', tag: 'Modern Light' },
    { id: 'smartag', name: 'SmarTag Bronze', base: 'dark', skin: 'smartag', bg: '#15120E', panel: '#1D1914', accent: '#E3B454', tag: 'Modern Dark' },
    { id: 'lagoon', name: 'Creative Lagoon', base: 'dark', skin: 'lagoon', bg: '#1D4F5F', panel: '#163F4D', accent: '#6CF5C2', tag: 'Modern Dark' },
    { id: 'siltstone', name: 'Siltstone', base: 'light', skin: 'siltstone', bg: '#EFE8C8', panel: '#FFFBE3', accent: '#9A6B1F', tag: 'Modern Light' },
    { id: 'corelight', name: 'Core Light', base: 'light', skin: 'corelight', bg: '#F2F2EA', panel: '#FBFBF8', accent: '#365970', tag: 'Modern Light' },
    { id: 'coredark', name: 'Core Dark', base: 'dark', skin: 'coredark', bg: '#0B1F3D', panel: '#112B4D', accent: '#7E96AE', tag: 'Modern Dark' },
  ];

  const THEME_ORDER = THEME_DEFS.map(t => t.id);

  function resolveThemeMeta(themeId) {
    const found = THEME_DEFS.find(t => t.id === themeId);
    return found || THEME_DEFS.find(t => t.id === 'obsidian');
  }

  function localDayKey(dt) {
    const d = dt instanceof Date ? dt : new Date(dt);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseAnyDate(val) {
    if (!val) return null;
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
    if (typeof val === 'number') {
      const ms = val < 1e12 ? val * 1000 : val;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const s = String(val).trim();
    if (!s) return null;
    const norm = /^\d{4}\.\d{2}\.\d{2}/.test(s) ? s.replace(/\./g, '-').replace(' ', 'T') : s;
    const d = new Date(norm);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function getRangeBounds(range, nowInput) {
    const now = nowInput instanceof Date ? new Date(nowInput.getTime()) : new Date();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    let start;
    if (range === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    } else if (range === 'week') {
      const wd = now.getDay();
      const diffToMon = (wd + 6) % 7;
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMon, 0, 0, 0, 0);
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    }
    return { start, end };
  }

  function filterItemsByRange(items, range, dateGetter, nowInput) {
    const list = Array.isArray(items) ? items : [];
    const { start, end } = getRangeBounds(range, nowInput);
    return list.filter(item => {
      const d = parseAnyDate(dateGetter(item));
      return d && d >= start && d <= end;
    });
  }

  function classifySessionFromDate(dt) {
    const d = parseAnyDate(dt);
    if (!d) return 'Other';
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(d);
      const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
      if (h >= 8 && h < 12) return 'NY/LDN Overlap';
      if (h >= 2 && h < 8) return 'London';
      if (h >= 12 && h < 17) return 'NY PM';
      return 'Asia';
    } catch (e) {
      return 'Other';
    }
  }

  function formatRangeTitle(range, now, tradingDaysCount) {
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const fullMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    if (range === 'today') {
      return `Today · ${days[now.getDay()]} ${String(now.getDate()).padStart(2, '0')} ${months[now.getMonth()]} ${now.getFullYear()}`;
    }
    if (range === 'week') {
      const { start } = getRangeBounds('week', now);
      const fri = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 4);
      return `This Week · ${String(start.getDate()).padStart(2, '0')}–${String(fri.getDate()).padStart(2, '0')} ${months[fri.getMonth()]} ${fri.getFullYear()}`;
    }
    return `${fullMonths[now.getMonth()]} ${now.getFullYear()} · ${tradingDaysCount} Trading Days`;
  }

  function computeDashboardSummary(campaigns, tradesList, oppsList, range, nowInput) {
    const now = nowInput instanceof Date ? nowInput : new Date();
    const scopedCamps = filterItemsByRange(
      campaigns,
      range,
      c => c.closeTime || c.openTime,
      now
    ).slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return ta - tb;
    });

    const scopedTrades = filterItemsByRange(
      tradesList,
      range,
      tr => (tr.date ? `${tr.date}T${tr.time || '12:00'}` : tr.createdAt),
      now
    );

    const openOpps = (Array.isArray(oppsList) ? oppsList : []).filter(
      o => (o.kind || 'opportunity') !== 'tip' && (!o.reviewStatus || o.reviewStatus === 'to_review')
    );

    let netPl = 0, grossWin = 0, grossLoss = 0, wins = 0, losses = 0;
    let totalLots = 0, totalGiveback = 0, givebackN = 0;
    let totalHoldMin = 0, holdN = 0;
    let totalR = 0, rCount = 0;
    let equity = 0, peak = 0, trough = 0, maxDd = 0;
    const eqPoints = [0];
    const eqTimes = [];
    const sessMap = {};
    const dayMap = {};

    scopedCamps.forEach(c => {
      const pl = Number(c.realizedPl) || 0;
      netPl += pl;
      if (pl > 0) { wins++; grossWin += pl; }
      else if (pl < 0) { losses++; grossLoss += Math.abs(pl); }
      totalLots += Number(c.volume) || 0;

      if (typeof c.plannedRiskR === 'number' && c.plannedRiskR > 0) {
        totalR += pl / c.plannedRiskR;
        rCount++;
      }

      if (typeof c.giveback === 'number' && Number.isFinite(c.giveback) && c.giveback > 0) {
        totalGiveback += c.giveback;
        givebackN++;
      }

      const tOpen = parseAnyDate(c.openTime);
      const tClose = parseAnyDate(c.closeTime);
      if (tOpen && tClose && tClose >= tOpen) {
        totalHoldMin += (tClose.getTime() - tOpen.getTime()) / 60000;
        holdN++;
      }

      equity += pl;
      eqPoints.push(equity);
      if (tClose || tOpen) eqTimes.push(tClose || tOpen);
      if (equity > peak) peak = equity;
      if (equity < trough) trough = equity;
      const dd = peak - equity;
      if (dd > maxDd) maxDd = dd;

      const sName = classifySessionFromDate(c.openTime || c.closeTime);
      if (!sessMap[sName]) sessMap[sName] = { name: sName, pl: 0, r: 0, hasR: false, count: 0 };
      sessMap[sName].pl += pl;
      if (typeof c.plannedRiskR === 'number' && c.plannedRiskR > 0) {
        sessMap[sName].r += pl / c.plannedRiskR;
        sessMap[sName].hasR = true;
      }
      sessMap[sName].count++;

      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) dayMap[dk] = (dayMap[dk] || 0) + pl;
    });

    const totalCamps = scopedCamps.length;
    const winRate = totalCamps > 0 ? (wins / totalCamps) * 100 : null;
    const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? Infinity : null);
    const avgWin = wins > 0 ? grossWin / wins : null;
    const avgLoss = losses > 0 ? grossLoss / losses : null;
    const avgRR = (avgWin != null && avgLoss != null && avgLoss > 0) ? (avgWin / avgLoss) : null;
    const netPerLot = totalLots > 0 ? netPl / totalLots : null;
    const avgHoldMin = holdN > 0 ? totalHoldMin / holdN : null;
    const avgGiveback = givebackN > 0 ? totalGiveback / givebackN : null;

    // Plan compliance & Setup Efficiency from trades
    let planYes = 0, planTotal = 0;
    const tagStats = {};
    const comboStats = {};
    scopedTrades.forEach(tr => {
      if (tr.followed === 'yes' || tr.followed === 'no' || tr.followed === 'partial') {
        planTotal++;
        if (tr.followed === 'yes') planYes++;
      }
      const tags = Array.isArray(tr.tags) ? tr.tags : (tr.setup ? [tr.setup] : []);
      const snapPl = tr.mt5Snap && tr.mt5Snap.realizedPl != null ? Number(tr.mt5Snap.realizedPl) : null;
      const trPl = snapPl != null ? snapPl : (Number.isFinite(tr.pnl) ? tr.pnl : 0);
      const outcomeWin = snapPl != null ? snapPl > 0 : (tr.outcome === 'target' || trPl > 0);
      tags.forEach(tg => {
        if (!tg) return;
        if (!tagStats[tg]) tagStats[tg] = { tag: tg, count: 0, wins: 0, pl: 0 };
        tagStats[tg].count++;
        if (outcomeWin) tagStats[tg].wins++;
        tagStats[tg].pl += trPl;
      });
      const cleanTags = [...new Set(tags.map(tg => String(tg || '').trim()).filter(Boolean))];
      if (cleanTags.length > 0) {
        const comboKey = cleanTags.slice().sort((a, b) => a.localeCompare(b)).join(' + ');
        if (!comboStats[comboKey]) comboStats[comboKey] = { tag: comboKey, count: 0, wins: 0, pl: 0 };
        comboStats[comboKey].count++;
        if (outcomeWin) comboStats[comboKey].wins++;
        comboStats[comboKey].pl += trPl;
      }
    });

    const planPct = planTotal > 0 ? (planYes / planTotal) * 100 : null;
    const topTags = Object.values(tagStats)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const topCombos = Object.values(comboStats)
      .sort((a, b) => b.count - a.count || Math.abs(b.pl) - Math.abs(a.pl))
      .slice(0, 4);

    // All-time daily P&L for heatmap + current & best green-day streak
    const allDayPl = {};
    (Array.isArray(campaigns) ? campaigns : []).forEach(c => {
      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) allDayPl[dk] = (allDayPl[dk] || 0) + (Number(c.realizedPl) || 0);
    });
    const sortedDays = Object.keys(allDayPl).sort();
    const recentDays = sortedDays.slice(-6).map(dk => ({ day: dk, pl: allDayPl[dk] }));
    let curStreak = 0, bestStreak = 0, run = 0;
    sortedDays.forEach(dk => {
      if (allDayPl[dk] > 0) { run++; if (run > bestStreak) bestStreak = run; }
      else run = 0;
    });
    for (let i = sortedDays.length - 1; i >= 0; i--) {
      if (allDayPl[sortedDays[i]] > 0) curStreak++;
      else break;
    }

    const sessions = ['NY/LDN Overlap', 'London', 'Asia', 'NY PM']
      .map(name => sessMap[name] || { name, pl: 0, r: 0, hasR: false, count: 0 });

    const tradingDaysInScope = Object.keys(dayMap).length;
    const title = formatRangeTitle(range, now, tradingDaysInScope);

    // Build X-axis labels for Equity Curve
    const curveLabels = [];
    if (eqTimes.length >= 2) {
      const fmtLbl = d => range === 'today'
        ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
        : `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
      const idxs = [0, Math.floor(eqTimes.length / 3), Math.floor((eqTimes.length * 2) / 3), eqTimes.length - 1];
      idxs.forEach(ix => curveLabels.push(fmtLbl(eqTimes[ix])));
    }

    return {
      range,
      title,
      scopedCamps,
      scopedTrades,
      openOpps,
      totalCamps,
      wins,
      losses,
      netPl,
      totalR: rCount > 0 ? totalR : null,
      netPerLot,
      totalLots,
      winRate,
      profitFactor,
      avgWin,
      avgLoss,
      avgRR,
      peak,
      trough,
      maxDd,
      avgHoldMin,
      avgGiveback,
      totalGiveback,
      eqPoints,
      curveLabels,
      sessions,
      dayMap,
      allDayPl,
      recentDays,
      curStreak,
      bestStreak,
      planPct,
      planYes,
      planTotal,
      topTags,
      topCombos,
    };
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtMoney(n, decimals) {
    if (n == null || !Number.isFinite(n)) return '—';
    const d = decimals != null ? decimals : (Math.abs(n) >= 1000 ? 0 : 2);
    const sign = n > 0 ? '+' : n < 0 ? '-' : '';
    return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;
  }

  function fmtHold(min) {
    if (min == null || !Number.isFinite(min)) return '—';
    if (min < 1) return `${Math.round(min * 60)}s`;
    const m = Math.floor(min);
    const s = Math.round((min - m) * 60);
    if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
    return `${m}m ${s}s`;
  }

  function fmtShortTime(val) {
    const d = parseAnyDate(val);
    if (!d) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function buildSparklineSvg(points) {
    const vals = points && points.length > 1 ? points : [0, 0];
    const w = 54, h = 22;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = Math.max(1, max - min);
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * (w - 4) + 2;
      const y = h - ((v - min) / span) * (h - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const lastY = h - ((vals[vals.length - 1] - min) / span) * (h - 6) - 3;
    const col = vals[vals.length - 1] >= 0 ? 'var(--win)' : 'var(--loss)';
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="flex-shrink:0;" aria-hidden="true">
      <polyline fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>
      <circle cx="${w - 2}" cy="${lastY.toFixed(1)}" r="2.6" fill="var(--gold)"/>
    </svg>`;
  }

  function buildWinDonutSvg(pct) {
    const r = 13, c = 2 * Math.PI * r;
    const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const fill = (v / 100) * c;
    return `<svg width="34" height="34" viewBox="0 0 34 34" style="flex-shrink:0;transform:rotate(-90deg);" aria-hidden="true">
      <circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--line)" stroke-width="4.2"/>
      <circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--win)" stroke-width="4.2" stroke-dasharray="${fill.toFixed(1)} ${(c - fill).toFixed(1)}" stroke-linecap="round"/>
    </svg>`;
  }

  function buildComplianceGaugeSvg(pct) {
    const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const r = 34, c = Math.PI * r;
    const fill = (v / 100) * c;
    const angle = -180 + (v / 100) * 180;
    const rad = (angle * Math.PI) / 180;
    const nx = 44 + Math.cos(rad) * 24;
    const ny = 46 + Math.sin(rad) * 24;
    return `<svg width="88" height="54" viewBox="0 0 88 54" style="flex-shrink:0;" aria-hidden="true">
      <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" stroke="var(--line)" stroke-width="7" stroke-linecap="round"/>
      <path d="M 10 46 A 34 34 0 0 1 78 46" fill="none" stroke="var(--win)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${fill.toFixed(1)} ${c.toFixed(1)}"/>
      <line x1="44" y1="46" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="var(--ink)" stroke-width="2" stroke-linecap="round"/>
      <circle cx="44" cy="46" r="3" fill="var(--ink)"/>
    </svg>`;
  }

  function buildSetupDonutSvg(topTags) {
    const cols = ['var(--lx-s1, var(--gold))', 'var(--lx-s2, var(--win))', 'var(--lx-s3, #38BDF8)', 'var(--lx-s4, #A78BFA)'];
    const total = topTags.reduce((a, t) => a + t.count, 0) || 1;
    const r = 34, c = 2 * Math.PI * r;
    let offset = 0;
    const segs = topTags.map((tg, idx) => {
      const len = (tg.count / total) * c;
      const el = `<circle cx="48" cy="48" r="${r}" fill="none" stroke="${cols[idx % cols.length]}" stroke-width="14" stroke-dasharray="${Math.max(1, len - 2).toFixed(1)} ${(c - len + 2).toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}"/>`;
      offset += len;
      return el;
    }).join('');
    return `<div class="dash-donut"><svg width="150" height="150" viewBox="0 0 96 96" style="transform:rotate(-90deg);" aria-hidden="true">${segs}</svg><div class="dash-donut-c"><b>${topTags.length}</b><span>${escHtml(tt('dashSetupsLbl', 'setups'))}</span></div></div>`;
  }

  const EQ_STYLE_KEY = 'ledger_xau_eq_style_v1';
  const EQ_GB_KEY = 'ledger_xau_eq_gb_v1';
  const EQ_STYLES = [
    { id: 'ribbon',   label: 'Floating Ribbon' },
    { id: 'hwm',      label: 'HWM + Underwater' },
    { id: 'sessions', label: 'Sessions + Dots' },
    { id: 'pulse',    label: 'Gold Pulse' },
  ];

  function getEqStyle() {
    try {
      const s = localStorage.getItem(EQ_STYLE_KEY);
      if (EQ_STYLES.some(x => x.id === s)) return s;
    } catch (e) {}
    return 'ribbon';
  }
  function setEqStyle(s) {
    try { localStorage.setItem(EQ_STYLE_KEY, s); } catch (e) {}
  }
  function getEqGivebackOn() {
    try {
      const v = localStorage.getItem(EQ_GB_KEY);
      return v === null ? true : v === '1';
    } catch (e) { return true; }
  }
  function setEqGivebackOn(on) {
    try { localStorage.setItem(EQ_GB_KEY, on ? '1' : '0'); } catch (e) {}
  }

  function buildEquitySeries(scopedCamps, range) {
    const camps = Array.isArray(scopedCamps) ? scopedCamps : [];
    const out = [{
      id: 'Start', t: '', sess: 'Start', lots: 0,
      real: 0, hi: 0, lo: 0, delta: 0, peakGain: 0, left: 0, camp: null,
    }];
    let running = 0;
    camps.forEach(c => {
      const prev = running;
      const delta = Number(c.realizedPl) || 0;
      running = prev + delta;
      const pathPl = c.path && Array.isArray(c.path.pl) && c.path.pl.length ? c.path.pl : null;
      const peakGain = pathPl
        ? Math.max(0, ...pathPl)
        : (typeof c.mfeUsd === 'number' && Number.isFinite(c.mfeUsd) ? Math.max(0, c.mfeUsd) : Math.max(0, delta));
      const worstDrop = pathPl
        ? Math.min(0, ...pathPl)
        : (typeof c.maeUsd === 'number' && Number.isFinite(c.maeUsd) ? Math.min(0, c.maeUsd) : Math.min(0, delta));
      const hi = prev + Math.max(delta, peakGain);
      const lo = prev + Math.min(delta, worstDrop);
      const left = typeof c.giveback === 'number' && c.giveback > 0
        ? c.giveback
        : Math.max(0, peakGain - Math.max(0, delta));
      const dt = parseAnyDate(c.closeTime || c.openTime);
      const tLbl = dt
        ? (range === 'today'
          ? `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
          : `${dt.toLocaleString('en-US', { month: 'short' })} ${dt.getDate()}`)
        : '';
      out.push({
        id: c.id || '—',
        t: tLbl,
        sess: classifySessionFromDate(c.openTime || c.closeTime),
        lots: Number(c.volume) || 0,
        real: running,
        hi,
        lo,
        delta,
        peakGain,
        left,
        camp: c,
      });
    });
    return out;
  }

  function buildXAxisSvg(series, mx, h) {
    if (series.length < 2) return '';
    const picks = [1, Math.floor(series.length / 2), series.length - 1]
      .filter((v, idx, a) => v >= 0 && v < series.length && a.indexOf(v) === idx);
    return picks.map((ix, i) => {
      const anchor = i === 0 ? 'start' : (i === picks.length - 1 ? 'end' : 'middle');
      return `<text x="${mx(ix).toFixed(1)}" y="${h - 5}" text-anchor="${anchor}" fill="var(--ink-soft)" font-size="10.5">${escHtml(series[ix].t || '')}</text>`;
    }).join('');
  }

  function buildYLabelsSvg(pL, pT, ch, y0, min, max, showMin) {
    let out = '';
    const yTop = pT + 6;
    const yBot = pT + ch;
    const yZero = y0 + 4;
    if (max > 0) {
      out += `<text x="${pL - 6}" y="${yTop.toFixed(1)}" text-anchor="end" fill="var(--win)" font-size="10.5">+$${Math.round(max)}</text>`;
    }
    if (showMin && min < 0) {
      out += `<text x="${pL - 6}" y="${yBot.toFixed(1)}" text-anchor="end" fill="var(--loss)" font-size="10.5">-$${Math.round(Math.abs(min))}</text>`;
    }
    const clearTop = !(max > 0) || Math.abs(yZero - yTop) >= 13;
    const clearBot = !(showMin && min < 0) || Math.abs(yZero - yBot) >= 13;
    if (clearTop && clearBot) {
      out += `<text x="${pL - 6}" y="${yZero.toFixed(1)}" text-anchor="end" fill="var(--ink-soft)" font-size="10.5">$0</text>`;
    }
    return out;
  }

  function buildEquitySvg(series, styleId, dailyTarget) {
    if (!series || series.length < 2) return '';
    const w = 520, h = 166;
    const n = series.length;

    if (styleId === 'hwm') {
      const pL = 52, pR = 14, pT = 14, topH = 88, gap = 10, botTop = pT + topH + gap, botH = 34;
      const cw = w - pL - pR;
      const mx = i => pL + (i / (n - 1)) * cw;
      const vals = series.map(d => d.real);
      const min = Math.min(0, ...vals), max = Math.max(0, ...vals), span = Math.max(1, max - min);
      const myTop = v => pT + (1 - (v - min) / span) * topH;
      let rp = 0;
      const hwm = series.map(d => { rp = Math.max(rp, d.real); return rp; });
      const dd = series.map((d, i) => d.real - hwm[i]);
      const minDd = Math.min(-1, ...dd);
      const myBot = v => botTop + (Math.abs(v) / Math.abs(minDd)) * botH;

      const eqPts = series.map((d, i) => `${mx(i).toFixed(1)},${myTop(d.real).toFixed(1)}`).join(' ');
      const hwmPts = hwm.map((v, i) => `${mx(i).toFixed(1)},${myTop(v).toFixed(1)}`).join(' ');
      const ddPts = dd.map((v, i) => `${mx(i).toFixed(1)},${myBot(v).toFixed(1)}`).join(' ');
      const col = vals[vals.length - 1] >= 0 ? 'var(--win)' : 'var(--loss)';
      const y0Top = myTop(0);
      const showZeroTop = !(max > 0) || Math.abs((y0Top + 4) - (pT + 6)) >= 13;
      return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
        <line x1="${pL}" y1="${y0Top.toFixed(1)}" x2="${w - pR}" y2="${y0Top.toFixed(1)}" stroke="var(--line)" stroke-dasharray="3,3"/>
        ${max > 0 ? `<text x="${pL - 6}" y="${(pT + 6).toFixed(1)}" text-anchor="end" fill="var(--lx-amber, var(--gold))" font-size="10.5">+$${Math.round(max)}</text>` : ''}
        ${showZeroTop ? `<text x="${pL - 6}" y="${(y0Top + 4).toFixed(1)}" text-anchor="end" fill="var(--ink-soft)" font-size="10.5">$0</text>` : ''}
        <polyline fill="none" stroke="var(--lx-amber, var(--gold))" stroke-width="1.1" vector-effect="non-scaling-stroke" stroke-dasharray="5,3" points="${hwmPts}"/>
        <polyline fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round" points="${eqPts}"/>
        <line x1="${pL}" y1="${botTop}" x2="${w - pR}" y2="${botTop}" stroke="var(--line)"/>
        <text x="${pL - 6}" y="${botTop + 9}" text-anchor="end" fill="var(--ink-soft)" font-size="9.5">DD</text>
        <text x="${pL - 6}" y="${botTop + botH}" text-anchor="end" fill="var(--loss)" font-size="9.5">-$${Math.round(Math.abs(minDd))}</text>
        <polygon points="${pL},${botTop} ${ddPts} ${(pL + cw).toFixed(1)},${botTop}" fill="var(--loss)" fill-opacity="0.26"/>
        <polyline fill="none" stroke="var(--loss)" stroke-width="1.2" vector-effect="non-scaling-stroke" points="${ddPts}"/>
        ${buildXAxisSvg(series, mx, h)}
      </svg>`;
    }

    if (styleId === 'sessions') {
      const pL = 52, pR = 14, pT = 16, pB = 24;
      const cw = w - pL - pR, ch = h - pT - pB;
      const mx = i => pL + (i / (n - 1)) * cw;
      const vals = series.map(d => d.real);
      const tgt = (dailyTarget && dailyTarget > 0) ? dailyTarget : 0;
      const min = Math.min(0, ...vals), max = Math.max(0, tgt, ...vals), span = Math.max(1, max - min);
      const my = v => pT + (1 - (v - min) / span) * ch;
      const y0 = my(0);
      const pts = series.map((d, i) => `${mx(i).toFixed(1)},${my(d.real).toFixed(1)}`).join(' ');
      const sessOp = { 'Asia': 0.04, 'London': 0.08, 'NY/LDN Overlap': 0.13, 'NY PM': 0.05 };
      let bandsHtml = '';
      for (let i = 1; i < n; i++) {
        const x1 = mx(i - 0.5), x2 = mx(Math.min(n - 1, i + 0.5));
        const op = sessOp[series[i].sess] || 0.04;
        bandsHtml += `<rect x="${Math.max(pL, x1).toFixed(1)}" y="${pT}" width="${Math.max(1, x2 - Math.max(pL, x1)).toFixed(1)}" height="${ch}" fill="var(--gold)" fill-opacity="${op}"/>`;
      }
      const dotsHtml = series.slice(1).map((d, j) => {
        const i = j + 1;
        const won = d.delta >= 0;
        const rad = Math.min(7.5, Math.max(3.6, 3.2 + d.lots * 7));
        return `<circle cx="${mx(i).toFixed(1)}" cy="${my(d.real).toFixed(1)}" r="${rad.toFixed(1)}" fill="${won ? 'var(--win)' : 'var(--loss)'}" stroke="var(--lx-card-bg)" stroke-width="1.4" data-dash-eq-idx="${j}" style="cursor:pointer"><title>${escHtml(d.id)} (${escHtml(d.sess)}): ${fmtMoney(d.delta)} · ${d.lots.toFixed(2)}L</title></circle>`;
      }).join('');
      const tgtY = tgt > 0 ? my(tgt) : -999;
      const tgtLblOk = tgt > 0 && Math.abs((tgtY + 4) - (pT + 6)) >= 13;
      const tgtLine = tgt > 0
        ? `<line x1="${pL}" y1="${tgtY.toFixed(1)}" x2="${w - pR}" y2="${tgtY.toFixed(1)}" stroke="var(--lx-amber, var(--gold))" stroke-dasharray="5,4" stroke-width="1.3"/>
           ${tgtLblOk ? `<text x="${pL - 6}" y="${(tgtY + 4).toFixed(1)}" text-anchor="end" fill="var(--lx-amber, var(--gold))" font-size="10">+$${Math.round(tgt)}</text>` : ''}`
        : '';
      return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
        ${bandsHtml}
        ${tgtLine}
        <line x1="${pL}" y1="${y0.toFixed(1)}" x2="${w - pR}" y2="${y0.toFixed(1)}" stroke="var(--line)" stroke-dasharray="3,3"/>
        ${buildYLabelsSvg(pL, pT, ch, y0, min, max, true)}
        <polyline fill="none" stroke="var(--ink)" stroke-opacity="0.52" stroke-width="2" points="${pts}"/>
        ${dotsHtml}
        ${buildXAxisSvg(series, mx, h)}
      </svg>`;
    }

    if (styleId === 'pulse') {
      const pL = 52, pR = 56, pT = 16, pB = 24;
      const cw = w - pL - pR, ch = h - pT - pB;
      const mx = i => pL + (i / (n - 1)) * cw;
      const vals = series.map(d => d.real);
      const min = Math.min(0, ...vals), max = Math.max(0, ...vals), span = Math.max(1, max - min);
      const my = v => pT + (1 - (v - min) / span) * ch;
      const y0 = my(0);
      const zeroPct = Math.max(0, Math.min(100, ((y0 - pT) / ch) * 100)).toFixed(1);
      const pts = series.map((d, i) => `${mx(i).toFixed(1)},${my(d.real).toFixed(1)}`).join(' ');
      const last = series[n - 1];
      const pos = last.real >= 0;
      const col = pos ? 'var(--win)' : 'var(--loss)';
      const tagTxt = `${pos ? '+' : '-'}$${Math.round(Math.abs(last.real))}`;
      return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
        <defs>
          <linearGradient id="dashSplitGrad" x1="0" y1="${pT}" x2="0" y2="${pT + ch}" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="var(--win)" stop-opacity="0.32"/>
            <stop offset="${zeroPct}%" stop-color="var(--win)" stop-opacity="0.04"/>
            <stop offset="${zeroPct}%" stop-color="var(--loss)" stop-opacity="0.06"/>
            <stop offset="100%" stop-color="var(--loss)" stop-opacity="0.30"/>
          </linearGradient>
        </defs>
        <line x1="${pL}" y1="${y0.toFixed(1)}" x2="${w - pR}" y2="${y0.toFixed(1)}" stroke="var(--line)" stroke-dasharray="4,3"/>
        ${buildYLabelsSvg(pL, pT, ch, y0, min, max, true)}
        <polygon points="${pL},${y0.toFixed(1)} ${pts} ${(pL + cw).toFixed(1)},${y0.toFixed(1)}" fill="url(#dashSplitGrad)"/>
        <polyline fill="none" stroke="${col}" stroke-width="1.7" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>
        <circle class="dash-pulse-ring" cx="${mx(n - 1).toFixed(1)}" cy="${my(last.real).toFixed(1)}" r="5" fill="var(--gold)"/>
        <circle cx="${mx(n - 1).toFixed(1)}" cy="${my(last.real).toFixed(1)}" r="3.6" fill="var(--gold)"/>
        <rect x="${(w - pR + 5).toFixed(1)}" y="${(my(last.real) - 10).toFixed(1)}" width="48" height="20" rx="5" fill="${col}"/>
        <text x="${(w - pR + 29).toFixed(1)}" y="${(my(last.real) + 3.5).toFixed(1)}" text-anchor="middle" fill="var(--lx-cta-ink, #0B0D11)" font-size="10" font-weight="700">${tagTxt}</text>
        ${buildXAxisSvg(series, mx, h)}
      </svg>`;
    }

    // Default: Option A — Realized + Floating Ribbon
    const pL = 52, pR = 14, pT = 16, pB = 24;
    const cw = w - pL - pR, ch = h - pT - pB;
    const mx = i => pL + (i / (n - 1)) * cw;
    const allV = series.flatMap(d => [d.real, d.hi, d.lo]);
    const min = Math.min(0, ...allV), max = Math.max(0, ...allV), span = Math.max(1, max - min);
    const my = v => pT + (1 - (v - min) / span) * ch;
    const y0 = my(0);
    const hiPts = series.map((d, i) => `${mx(i).toFixed(1)},${my(d.hi).toFixed(1)}`).join(' ');
    const loPts = series.slice().reverse().map((d, i) => `${mx(n - 1 - i).toFixed(1)},${my(d.lo).toFixed(1)}`).join(' ');
    let stepD = `M ${mx(0).toFixed(1)} ${my(series[0].real).toFixed(1)}`;
    for (let i = 1; i < n; i++) stepD += ` H ${mx(i).toFixed(1)} V ${my(series[i].real).toFixed(1)}`;
    const col = series[n - 1].real >= 0 ? 'var(--win)' : 'var(--loss)';
    const dotsHtml = series.slice(1).map((d, j) => {
      const i = j + 1;
      return `<circle cx="${mx(i).toFixed(1)}" cy="${my(d.real).toFixed(1)}" r="3.4" fill="${d.delta >= 0 ? 'var(--win)' : 'var(--loss)'}" stroke="var(--lx-card-bg)" stroke-width="1.3" data-dash-eq-idx="${j}" style="cursor:pointer"><title>${escHtml(d.id)}: Realized ${fmtMoney(d.real)} · Swing ${fmtMoney(d.lo, 0)} → ${fmtMoney(d.hi, 0)}</title></circle>`;
    }).join('');
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
      <line x1="${pL}" y1="${y0.toFixed(1)}" x2="${w - pR}" y2="${y0.toFixed(1)}" stroke="var(--line)" stroke-dasharray="4,3"/>
      ${buildYLabelsSvg(pL, pT, ch, y0, min, max, true)}
      <polygon points="${hiPts} ${loPts}" fill="var(--gold)" fill-opacity="0.16" stroke="var(--gold)" stroke-opacity="0.35" stroke-width="1"/>
      <path d="${stepD}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round"/>
      ${dotsHtml}
      ${buildXAxisSvg(series, mx, h)}
    </svg>`;
  }

  function buildGivebackStripHtml(series) {
    const camps = (series || []).slice(1).slice(-10);
    if (!camps.length) return '';
    const maxPeak = Math.max(1, ...camps.map(c => Math.max(c.peakGain, Math.abs(c.delta))));
    const totalLeft = camps.reduce((a, c) => a + (c.left || 0), 0);
    return `
      <div class="dash-gb-wrap">
        <div class="dash-gb-head">
          <span>Peak Float vs Banked (last ${camps.length})</span>
          <strong class="dash-amber">Left on table: $${Math.round(totalLeft)}</strong>
        </div>
        <div class="dash-gb-bars" style="grid-template-columns:repeat(${camps.length}, minmax(0, 1fr));">
          ${camps.map(c => {
            const pH = Math.max(4, Math.round((Math.max(c.peakGain, Math.abs(c.delta)) / maxPeak) * 28));
            const bH = Math.max(3, Math.round((Math.abs(c.delta) / maxPeak) * 28));
            const col = c.delta >= 0 ? 'var(--win)' : 'var(--loss)';
            const shortId = String(c.id || '').replace(/^C-/, '');
            return `<div class="dash-gb-col" title="${escHtml(c.id)}: Banked ${fmtMoney(c.delta)} · Peak +$${Math.round(c.peakGain)} · Left $${Math.round(c.left)}">
              <div class="dash-gb-bar-bg" style="height:${pH}px;">
                <div class="dash-gb-bar-fill" style="height:${bH}px;background:${col};"></div>
              </div>
              <span class="dash-gb-id">${escHtml(shortId)}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
    `;
  }

  // One slim line: what 1R, the target and the stop-out are today, and what your
  // usual entry size is worth. Everything comes from lxToday() in index.html.
  function buildTodayLineHtml() {
    let t = null;
    try { t = typeof lxToday === 'function' ? lxToday() : null; } catch (_) { t = null; }
    if (!t) return '';
    const m0 = v => `$${Math.round(v).toLocaleString('en-US')}`;
    return `<div class="dash-today" title="Balance ${escHtml(fmtMoney(t.bal, 0))} · risk ${t.riskP}% per trade">
      <b class="dash-today-lbl">${escHtml(tt('dashToday', 'TODAY'))}</b>
      <span>1R <b class="dash-amber">${fmtMoney(t.r1, 2).replace('+', '')}</b></span>
      <span>${escHtml(tt('dashTarget', 'Target'))} <b>${m0(t.target)}</b> <i>(${t.targetR.toFixed(1)}R)</i></span>
      <span>${escHtml(tt('dashStopOut', 'Stop out'))} <b class="dash-loss">-${m0(t.cap)}</b> <i>(${t.capR.toFixed(1)}R)</i></span>
      <span>${escHtml(tt('dashSize1R', 'Size for 1R'))} <b>${t.lot1R.toFixed(2)} ${escHtml(tt('dashLot', 'lot'))}</b></span>
    </div>`;
  }

  // Own box: size of your latest MT5 position in entry units (0 to 3u).
  function buildSizeGaugeCardHtml() {
    let t = null, last = null;
    try { t = typeof lxToday === 'function' ? lxToday() : null; } catch (_) { t = null; }
    try {
      const list = (typeof mtAnVisibleCampaigns === 'function' ? mtAnVisibleCampaigns() : []) || [];
      list.forEach(c => {
        const ts = new Date(c.openTime || c.closeTime || 0).getTime() || 0;
        if (Number(c.volume) > 0 && (!last || ts >= last.ts)) last = { ts, vol: Number(c.volume) };
      });
    } catch (_) {}
    const title = escHtml(tt('dashSizeTitle', 'Size vs your unit'));
    if (!t || !last || !(t.unit > 0)) {
      return `<div class="dash-kpi dash-gauge-card" data-dash-card="sizegauge" data-dash-group="kpis" draggable="true">
        <div class="dash-kpi-lbl">${title}</div><div class="dash-empty">${escHtml(tt('dashSizeNone', 'No MT5 position yet.'))}</div></div>`;
    }
    const u = last.vol / t.unit, max = 3, v = Math.max(0, Math.min(1, u / max));
    const pt = (a, r) => `${(100 + r * Math.cos(a)).toFixed(1)} ${(100 - r * Math.sin(a)).toFixed(1)}`;
    const cols = ['#378ADD', '#639922', '#639922', '#EF9F27', '#E24B4A'];
    let seg = '';
    cols.forEach((c, i) => {
      const g = 0.035, a0 = Math.PI - i * Math.PI / 5 - g, a1 = Math.PI - (i + 1) * Math.PI / 5 + g;
      seg += `<path d="M ${pt(a0, 80)} A 80 80 0 0 1 ${pt(a1, 80)} L ${pt(a1, 50)} A 50 50 0 0 0 ${pt(a0, 50)} Z" fill="${c}"/>`;
    });
    const ang = Math.PI - v * Math.PI;
    const r1 = Math.round(u * 10) / 10;
    const txt = `${Number.isInteger(r1) ? r1 : r1.toFixed(1)}u`;
    return `<div class="dash-kpi dash-gauge-card" data-dash-card="sizegauge" data-dash-group="kpis" draggable="true">
      <div class="dash-kpi-lbl">${title}</div>
      <svg viewBox="0 0 200 122" class="dash-gauge-svg" role="img" aria-label="${title}: ${escHtml(txt)}">${seg}
                <line x1="100" y1="100" x2="${(100 + 66 * Math.cos(ang)).toFixed(1)}" y2="${(100 - 66 * Math.sin(ang)).toFixed(1)}" stroke="var(--ink)" stroke-width="5" stroke-linecap="round"/>
        <circle cx="100" cy="100" r="20" fill="var(--paper)" stroke="var(--gold)" stroke-width="3"/>
        <text x="100" y="105" text-anchor="middle" font-size="14" font-weight="700" fill="var(--ink)">${escHtml(txt)}</text></svg>
      <span class="dash-gauge-lot">${last.vol.toFixed(2)} ${escHtml(tt('dashLot', 'lot'))}</span>
      <span class="dash-gauge-unit">1u = ${t.unit.toFixed(2)}</span>
    </div>`;
  }

  // Small discipline heatmap: last 13 weeks, Mon-Fri, one cell a day, coloured
  // by how many of that day's journaled trades followed the plan.
  function buildDisciplineHeatmapHtml(tradesArr, allDayPl, now) {
    const WEEKS = 13;
    const todayD = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = (todayD.getDay() + 6) % 7;                    // Monday = 0
    const monday = new Date(todayD); monday.setDate(todayD.getDate() - dow - (WEEKS - 1) * 7);
    const byDay = {};
    (Array.isArray(tradesArr) ? tradesArr : []).forEach(tr => {
      const k = tr && tr.date ? String(tr.date).slice(0, 10) : '';
      if (!k) return;
      const o = byDay[k] || (byDay[k] = { n: 0, yes: 0, part: 0, no: 0 });
      o.n++;
      if (tr.followed === 'yes') o.yes++; else if (tr.followed === 'partial') o.part++; else if (tr.followed === 'no') o.no++;
    });
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    let cells = '';
    for (let d = 0; d < 5; d++) {
      for (let w = 0; w < WEEKS; w++) {
        const dt = new Date(monday); dt.setDate(monday.getDate() + w * 7 + d);
        const key = localDayKey(dt);
        const future = dt > todayD;
        const o = byDay[key];
        const pl = allDayPl && typeof allDayPl[key] === 'number' ? allDayPl[key] : null;
        let cls = 'n', tip = `${key}: no trades`;
        if (!future && o) {
          const rev = o.yes + o.part + o.no;
          if (!rev) { cls = 'u'; tip = `${key}: ${o.n} trade${o.n > 1 ? 's' : ''}, not reviewed`; }
          else {
            cls = (o.yes === o.n) ? 'g' : (o.yes / rev >= 0.5 ? 'y' : 'r');
            tip = `${key}: ${o.n} trade${o.n > 1 ? 's' : ''} · ${o.yes} followed${o.part ? `, ${o.part} partly` : ''}${o.no ? `, ${o.no} broke the plan` : ''}`;
          }
        } else if (!future && pl !== null) { cls = 'u'; tip = `${key}: MT5 trades, not journaled`; }
        if (pl !== null && !future) tip += ` · ${fmtMoney(pl, 0)}`;
        cells += `<i class="dh-${future ? 'f' : cls}" title="${escHtml(tip)}"></i>`;
      }
    }
    return `<div class="dash-disc">
      <div class="dash-disc-hd"><span>${escHtml(tt('dashLast13', 'LAST 13 WEEKS'))}</span><span><i class="dh-g"></i> ${escHtml(tt('dashFollowed', 'followed'))} <i class="dh-y"></i> ${escHtml(tt('dashMostly', 'mostly'))} <i class="dh-r"></i> ${escHtml(tt('dashBroke', 'broke'))}</span></div>
      <div class="dash-disc-grid" style="grid-template-columns:repeat(${WEEKS},1fr)">${cells}</div>
    </div>`;
  }

  function buildMiniCalendarHtml(allDayPl, viewDate, now, chain, resolveDayFn) {
    const refNow = now || viewDate || new Date();
    const vd = viewDate || refNow;
    const y = vd.getFullYear(), m = vd.getMonth();
    const todayKey = localDayKey(refNow);
    const first = new Date(y, m, 1);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const monthLbl = first.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    const cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(w => `<div class="dash-cal-wd">${w}</div>`);
    let greenDays = 0, redDays = 0, targetHits = 0;

    const firstWeekday = first.getDay();
    if (firstWeekday >= 1 && firstWeekday <= 5) {
      for (let p = 1; p < firstWeekday; p++) cells.push('<div class="dash-cal-cell blank"></div>');
    }

    const chMap = chain && typeof chain === 'object' ? chain : {};

    for (let d = 1; d <= daysInMonth; d++) {
      const cur = new Date(y, m, d);
      const wd = cur.getDay();
      if (wd === 0 || wd === 6) continue;
      const key = localDayKey(cur);
      const ch = chMap[key] || null;
      let pl = null;
      if (typeof resolveDayFn === 'function') {
        const rd = resolveDayFn(key);
        if (rd && typeof rd.pnl === 'number' && Number.isFinite(rd.pnl)) pl = rd.pnl;
      }
      if (pl === null && ch && typeof ch.actual === 'number' && Number.isFinite(ch.actual)) {
        pl = ch.actual;
      }
      if (pl === null && allDayPl && typeof allDayPl[key] === 'number' && Number.isFinite(allDayPl[key])) {
        pl = allDayPl[key];
      }
      const targetVal = (ch && typeof ch.targetVal === 'number' && ch.targetVal > 0) ? ch.targetVal : null;
      const targetHit = targetVal !== null && pl !== null && pl >= targetVal;
      if (targetHit) targetHits++;

      let cls = key === todayKey ? 'today' : '';
      let txt = '—';
      const rMode = getDashUnit() === 'R';
      const dayR = rMode ? dayROf(key) : null;
      if (typeof pl === 'number') {
        if (pl >= 250) { cls += ' win-hi'; greenDays++; txt = `+$${Math.round(pl)}`; }
        else if (pl > 0) { cls += ' win'; greenDays++; txt = `+$${Math.round(pl)}`; }
        else if (pl < 0) { cls += ' loss'; redDays++; txt = `-$${Math.abs(Math.round(pl))}`; }
        else txt = '$0';
        if (rMode) txt = (dayR > 0) ? (pl === 0 ? '0R' : fmtR(pl / dayR, 1)) : txt;
      }
      if (targetHit) cls += ' target-hit';
      const tip = targetVal !== null
        ? `${key}: ${txt} · Target $${Math.round(targetVal)}${targetHit ? ' (Reached ✓)' : ''}`
        : `${key}: ${txt}`;
      const badge = targetHit ? `<span class="dash-cal-hit" aria-label="Target reached">✓</span>` : '';
      let valHtml = '—';
      let barHtml = '';
      if (typeof pl === 'number') {
        const plSign = pl > 0 ? '+' : pl < 0 ? '-' : '';
        const plNum = Math.abs(Math.round(pl));
        valHtml = (rMode && dayR > 0)
          ? (targetVal !== null ? `${txt}<span class="dtgt">/${(targetVal / dayR).toFixed(1)}</span>` : txt)
          : (targetVal !== null
            ? `${plSign}${plNum}<span class="dtgt">/${Math.round(targetVal)}</span>`
            : txt);
        const pct = (pl >= 0 && targetVal) ? Math.min(100, Math.round((pl / targetVal) * 100)) : 100;
        const barCol = targetHit ? 'var(--gold)' : (pl >= 0 ? 'var(--win)' : 'var(--loss)');
        barHtml = `<span class="dash-cal-bar"><i style="width:${pct}%;background:${barCol};"></i></span>`;
      }
      cells.push(`<div class="dash-cal-cell ${cls.trim()}" title="${escHtml(tip)}"><span class="dash-cal-top"><span class="dnum">${String(d).padStart(2, '0')}</span>${badge}</span><span class="dval">${valHtml}</span>${barHtml}</div>`);
    }

    return {
      monthLbl,
      greenDays,
      redDays,
      targetHits,
      gridHtml: `<div class="dash-cal-grid">${cells.join('')}</div>`,
    };
  }

  let currentRange = 'month';
  let calViewYear = null;
  let calViewMonth = null;

  /* ---------------------------------------------------------------------
     Attach an MT5 campaign to a trade that was logged earlier.
     The journal side already has a picker that goes trade -> campaign; this
     is the same join made from the inbox, campaign -> trade. The writing
     itself is mt5LinkCampaignToTrade() in index.html, so both directions
     produce exactly the same mt5Link.
     Defaults chosen here: trades from the campaign's own day are offered
     first and widen to three days when that finds nothing; every direction
     is listed rather than filtered, because a trade logged the wrong way
     round should still be reachable; a pick that disagrees on direction or
     sits more than 12 hours away asks before it links.
     --------------------------------------------------------------------- */
  function dashTradeMs(tr) {
    if (!tr || !tr.date) return NaN;
    const ms = Date.parse(String(tr.date) + 'T' + String(tr.time || '00:00'));
    return isFinite(ms) ? ms : NaN;
  }
  function dashIsLong(v) {
    const d = String(v || '').toUpperCase();
    return d.startsWith('B') || d === 'LONG';
  }
  function dashGap(ms) {
    const m = Math.round(Math.abs(ms) / 60000);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60);
    return h < 24 ? h + 'h ' + (m % 60) + 'm' : Math.round(h / 24) + 'd';
  }
  function dashCloseLinkPicker() {
    document.getElementById('dashLinkPicker')?.remove();
    document.removeEventListener('keydown', dashLinkPickerKey, true);
  }
  function dashLinkPickerKey(e) { if (e.key === 'Escape') { e.stopPropagation(); dashCloseLinkPicker(); } }

  function dashOpenLinkPicker(camp, containerId) {
    dashCloseLinkPicker();
    const all = (typeof trades !== 'undefined' && Array.isArray(trades)) ? trades : [];
    const campMs = Date.parse(camp.openTime || camp.closeTime || '') || 0;
    const free = all
      .filter(tr => tr && !tr.mt5Link && tr.date)
      .map(tr => ({ tr, ms: dashTradeMs(tr) }))
      .filter(x => isFinite(x.ms))
      .sort((a, b) => Math.abs(a.ms - campMs) - Math.abs(b.ms - campMs));

    const DAY = 86400000;
    let list = free.filter(x => Math.abs(x.ms - campMs) <= DAY / 2);
    let note = 'Trades from this day with no MT5 position yet — nearest in time first.';
    if (!list.length) {
      list = free.filter(x => Math.abs(x.ms - campMs) <= 3 * DAY);
      note = 'Nothing on this day, so the three days around it are shown.';
    }
    let showingAll = false;
    if (!list.length) { list = free; showingAll = true; note = 'No trade is close in time, so every unlinked trade is listed.'; }

    const el = document.createElement('div');
    el.id = 'dashLinkPicker';
    const render = () => {
      const rows = (showingAll ? free : list).slice(0, 40);
      el.innerHTML = `
        <div class="dash-lp-back"></div>
        <div class="dash-lp-card" role="dialog" aria-label="Attach position to a trade">
          <div class="dash-lp-head">Attach ${escHtml(camp.id)} to a trade you already logged</div>
          <div class="dash-lp-note">${escHtml(note)}</div>
          ${rows.length ? `<div class="dash-lp-list">${rows.map((x, i) => {
            const tr = x.tr;
            const mismatch = dashIsLong(tr.direction) !== dashIsLong(camp.direction);
            const pics = (tr.shots || []).filter(sh => sh && (sh.dataUrl || sh.rel || sh.path)).length;
            const when = (x.ms < campMs ? 'before' : 'after');
            return `<button type="button" class="dash-lp-row" data-lp="${i}">
              <span class="dash-lp-when"><b>${escHtml(String(tr.date))}</b> ${escHtml(String(tr.time || ''))}</span>
              <span class="dash-dir-tag ${dashIsLong(tr.direction) ? 'long' : 'short'}">${dashIsLong(tr.direction) ? 'LONG' : 'SHORT'}${mismatch ? ' !' : ''}</span>
              <span class="dash-lp-tags">${escHtml((tr.tags || []).slice(0, 3).join(' · ')) || '—'}</span>
              <span class="dash-lp-pics">${pics ? pics + ' pics' : 'no pics'}</span>
              <span class="dash-lp-gap">${dashGap(x.ms - campMs)} ${when}</span>
            </button>`;
          }).join('')}</div>` : `<div class="dash-lp-empty">Every trade already has an MT5 position attached.</div>`}
          <div class="dash-lp-foot">
            <span>${showingAll ? 'Showing every unlinked trade.' : 'Only trades without a link are listed.'}</span>
            <span>
              ${(!showingAll && free.length > list.length) ? '<button type="button" class="dash-act-btn" id="dashLpAll">Show all</button>' : ''}
              <button type="button" class="dash-act-btn" id="dashLpCancel">Cancel</button>
            </span>
          </div>
        </div>`;
      el.querySelector('.dash-lp-back').addEventListener('click', dashCloseLinkPicker);
      el.querySelector('#dashLpCancel').addEventListener('click', dashCloseLinkPicker);
      el.querySelector('#dashLpAll')?.addEventListener('click', () => { showingAll = true; note = 'Every unlinked trade, nearest in time first.'; render(); });
      el.querySelectorAll('[data-lp]').forEach(btn => {
        btn.addEventListener('click', () => {
          const x = rows[Number(btn.getAttribute('data-lp'))];
          if (!x) return;
          const mismatch = dashIsLong(x.tr.direction) !== dashIsLong(camp.direction);
          const far = Math.abs(x.ms - campMs) > 12 * 3600000;
          if ((mismatch || far) && !window.confirm(
                'This trade is ' + (mismatch ? 'the opposite direction' : '') +
                (mismatch && far ? ' and ' : '') + (far ? dashGap(x.ms - campMs) + ' away in time' : '') +
                '.\n\nAttach ' + camp.id + ' to it anyway?')) return;
          if (typeof mt5LinkCampaignToTrade === 'function' && mt5LinkCampaignToTrade(x.tr.id, camp)) {
            dashCloseLinkPicker();
            if (typeof showToast === 'function') showToast(camp.id + ' attached to the trade of ' + x.tr.date);
            renderDashboard(containerId || 'dashboardRoot');
            if (typeof mtAnRenderCampaignsTable === 'function') { try { mtAnRenderCampaignsTable(); } catch (e) {} }
          }
        });
      });
    };
    render();
    document.body.appendChild(el);
    document.addEventListener('keydown', dashLinkPickerKey, true);
  }

  // Anti-Martingel-Claude: three small cards under the guardrail. The numbers come from
  // the tab (window.LedgerAntiMart.summary); with no plan set up nothing is drawn.
  function buildAntiMartHtml() {
    let a = null;
    try { a = (window.LedgerAntiMart && typeof window.LedgerAntiMart.summary === 'function') ? window.LedgerAntiMart.summary() : null; } catch (_) { a = null; }
    if (!a) return '';
    const rtl = (document.getElementById('htmlRoot') || document.documentElement).getAttribute('dir') === 'rtl';
    const iso = v => (rtl ? '\u2066' + v + '\u2069' : v);
    const fill = (str, map) => Object.keys(map || {}).reduce((x, k) => x.split('{' + k + '}').join(rtl && String(map[k]).charAt(0) === '\u2066' ? map[k] : iso(map[k])), str);
    const m2 = (v, sign) => iso((v < 0 ? '-' : (sign ? '+' : '')) + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const nav = 'data-dash-nav="antimart" role="button" tabindex="0"';
    const n = a.next || { none: true };
    let c1;
    if (n.none) {
      c1 = `<div class="am-d-v"><small>${escHtml(tt('amNextNoDay', 'No plan day today, so there is no ladder to follow.'))}</small></div>`;
    } else {
      const d = n.d, pct = d.target > 0 ? Math.max(0, Math.min(100, d.pl / d.target * 100)) : 0;
      const last = n.stopped
        ? `<b class="${n.stopped === 'target' ? 'pos' : 'neg'}">${escHtml(tt('amNextStopT', 'Stop for today'))}</b>`
        : escHtml(fill(tt('amNextRisk', '{p}% = {m}'), { p: n.pct.toFixed(2).replace(/0$/, ''), m: m2(n.risk) })) + (n.lot > 0 ? ' · ' + escHtml(fill(tt('amNextLot', '{l} lot at a {s} stop'), { l: n.lot.toFixed(2), s: '$' + a.stop.toFixed(2) })) : '');
      c1 = `<div class="am-d-v ${d.pl >= 0 ? 'pos' : 'neg'}">${escHtml(m2(d.pl, true))} <small>${escHtml(fill(tt('amDOfTarget', 'of {t}'), { t: m2(d.target) }))}</small></div>`
        + `<div class="am-d-bar"><i style="width:${pct.toFixed(1)}%"></i></div><div class="am-d-s">${last}</div>`;
    }
    const dots = a.last10.length
      ? a.last10.map(x => (x.check === 'on' || x.check === 'below') ? '<span class="ok">✓</span>' : (x.check === 'above' || x.check === 'after') ? '<span class="bad">!</span>' : '<span class="empty">·</span>').join('')
      : '';
    const c2 = a.last10.length
      ? `<div class="am-d-v">${escHtml(fill(tt('amOfN', '{a} of {b}'), { a: a.fol, b: a.chk }))}</div><div class="am-d-dots">${dots}</div><div class="am-d-s">${escHtml(tt('amDLegend', '✓ on the ladder · ! above the ladder · oldest on the left'))}</div>`
      : `<div class="am-d-v"><small>${escHtml(tt('amDNoData', 'No trades yet'))}</small></div>`;
    const r = a.record;
    const c3 = `<div class="am-d-v">${escHtml(fill(tt('amOfN', '{a} of {b}'), { a: r.hit, b: r.done }))}</div>`
      + `<div class="am-d-s">${r.gap === null ? '' : `<b class="${r.gap >= 0 ? 'pos' : 'neg'}">${escHtml(fill(tt('amDGap', 'Gap to plan {g}'), { g: m2(r.gap, true) }))}</b>`}</div>`
      + `<div class="am-d-s">${escHtml(tt('amDNoRaise', 'A missed day does not raise the next target.'))}</div>`;
    const card = (lbl, side, body) => `<div class="am-dcard" ${nav}><div class="am-d-l"><span>${escHtml(lbl)}</span><span>${escHtml(side)}</span></div>${body}</div>`;
    return `<div class="am-drow">`
      + card(tt('amDToday', 'Today · ladder'), '', c1)
      + card(tt('amDFollow', 'Ladder followed'), fill(tt('amDLast', 'last {n} trades'), { n: a.last10.length || 10 }), c2)
      + card(tt('amDRec', 'Plan record'), tt('amDRecSub', 'completed days'), c3)
      + `</div>`;
  }

  // AMG Option 1: 6 slim cards matched edge-to-edge with the 6 KPI cards below.
  function buildAmgDashHtml() {
    let g = null;
    try { g = (window.LedgerAMG && typeof window.LedgerAMG.summary === 'function') ? window.LedgerAMG.summary() : null; } catch (_) { g = null; }
    if (!g) return '';
    const rtl = (document.getElementById('htmlRoot') || document.documentElement).getAttribute('dir') === 'rtl';
    const iso = v => (rtl ? '\u2066' + v + '\u2069' : v);
    const m2 = (v, sign) => iso((v < 0 ? '-' : (sign && v > 0 ? '+' : '')) + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const m0 = (v, sign) => iso((v < 0 ? '-' : (sign && v > 0 ? '+' : '')) + '$' + Math.round(Math.abs(v)).toLocaleString('en-US'));
    const nav = 'data-dash-nav="amg" role="button" tabindex="0"';
    const n = g.next || { none: true };

    // 1. Today · Target
    let c1Right = '<span class="amg-mono muted">—</span>';
    let c1Val = '<div class="amg-d-val amg-mono muted">—</div>';
    let c1Bar = '<div class="amg-dbar"><i style="width:0%"></i></div>';
    let c1Sub = '<div class="amg-d-sub"><span>No plan day today</span></div>';
    // 2. Next Trade
    let c2Right = '<span class="amg-mono muted">—</span>';
    let c2Val = '<div class="amg-d-val amg-mono muted">Standby</div>';
    let c2Sub = '<div class="amg-d-sub"><span>Open AMG tab</span></div>';
    // 3. Daily Loss Room
    let c3Right = `<span class="amg-mono muted">-${Number(g.maxLossPct || 2).toFixed(1).replace(/\.0$/, '')}% cap</span>`;
    let c3Val = '<div class="amg-d-val amg-mono muted">—</div>';
    let c3Bar = '<div class="amg-dbar"><i class="g" style="width:0%"></i></div>';
    let c3Sub = '<div class="amg-d-sub"><span>No active session</span></div>';

    if (!n.none && n.stopped) {
      const isT = n.stopped === 'target';
      const pct = n.d.target > 0 ? Math.max(0, Math.min(100, n.d.pl / n.d.target * 100)) : 0;
      c1Right = `<span class="amg-mono ${isT ? 'pos' : 'neg'}">${Math.round(pct)}%</span>`;
      c1Val = `<div class="amg-d-val amg-mono ${n.d.pl >= 0 ? 'pos' : 'neg'}">${escHtml(m2(n.d.pl, true))}</div>`;
      c1Bar = `<div class="amg-dbar"><i style="width:${pct.toFixed(1)}%"></i></div>`;
      c1Sub = `<div class="amg-d-sub"><span>${isT ? 'Target reached' : 'Loss limit hit'}</span></div>`;

      c2Right = `<span class="amg-mono ${isT ? 'pos' : 'neg'}">Stopped</span>`;
      c2Val = `<div class="amg-d-val amg-mono ${isT ? 'pos' : 'neg'}">Done</div>`;
      c2Sub = `<div class="amg-d-sub"><span>Stop trading today</span></div>`;

      const free = Number.isFinite(n.d.limit) ? Math.max(0, n.d.limit + n.d.pl) : 0;
      const freePct = (Number.isFinite(n.d.limit) && n.d.limit > 0) ? Math.max(0, Math.min(100, (free / n.d.limit) * 100)) : 0;
      c3Val = `<div class="amg-d-val amg-mono">${escHtml(m2(free))}</div>`;
      c3Bar = `<div class="amg-dbar"><i class="g" style="width:${freePct.toFixed(0)}%"></i></div>`;
      c3Sub = `<div class="amg-d-sub"><span>${Math.round(freePct)}% free</span><span>${isT ? 'Locked' : 'Cutoff'}</span></div>`;
    } else if (!n.none) {
      const d = n.d;
      const pct = d.target > 0 ? Math.max(0, Math.min(100, d.pl / d.target * 100)) : 0;
      c1Right = `<span class="amg-mono gold">${Math.round(pct)}%</span>`;
      c1Val = `<div class="amg-d-val amg-mono ${d.pl >= 0 ? 'pos' : 'neg'}">${escHtml(m2(d.pl, d.pl !== 0))}</div>`;
      c1Bar = `<div class="amg-dbar"><i style="width:${pct.toFixed(1)}%"></i></div>`;
      c1Sub = `<div class="amg-d-sub amg-mono"><span>${escHtml(m2(n.toTarget))} left</span><span>Rung ${n.rung}</span></div>`;

      c2Right = `<span class="amg-mono gold">${n.pct.toFixed(2).replace(/0$/, '')}%</span>`;
      c2Val = `<div class="amg-d-val amg-mono gold">${n.lot > 0 ? `${n.lot.toFixed(2)} lot` : escHtml(m2(n.risk))}</div>`;
      c2Sub = `<div class="amg-d-sub amg-mono"><span>${escHtml(m2(n.risk))} risk</span><span>${g.stop > 0 ? `$${g.stop.toFixed(2)} SL` : `1:${g.reward || 2}`}</span></div>`;

      const free = Number.isFinite(n.lossFree) ? n.lossFree : 0;
      const freePct = (Number.isFinite(d.limit) && d.limit > 0) ? Math.max(0, Math.min(100, (free / d.limit) * 100)) : 100;
      const r1 = d.start * (g.startPct || 0.2) / 100;
      const buf = r1 > 0 ? Math.floor(free / r1) : 0;
      c3Val = `<div class="amg-d-val amg-mono">${Number.isFinite(n.lossFree) ? escHtml(m2(free)) : '—'}</div>`;
      c3Bar = `<div class="amg-dbar"><i class="g" style="width:${freePct.toFixed(0)}%"></i></div>`;
      c3Sub = `<div class="amg-d-sub amg-mono"><span>${Math.round(freePct)}% free</span><span>${buf}× R1 buffer</span></div>`;
    }

    // 4. Ladder Followed
    const sqs = g.last10.slice(-8).map(x => (x.check === 'on' || x.check === 'below') ? '<span class="amg-sq ok">✓</span>' : (x.check === 'above' || x.check === 'after') ? '<span class="amg-sq over">↑</span>' : '<span class="amg-sq empty">·</span>').join('');
    const pctFol = g.chk > 0 ? Math.round((g.fol / g.chk) * 100) : 0;
    const c4Right = `<span class="amg-mono">${g.chk ? `${g.fol}/${g.chk}` : '—'}</span>`;
    const c4Val = `<div class="amg-d-val amg-mono">${g.chk ? `${pctFol}%` : '—'}</div>`;
    const c4Mid = g.last10.length ? `<div class="amg-sq-row">${sqs}</div>` : '<div class="amg-d-sub"><span>No trades yet</span></div>';
    const c4Sub = `<div class="amg-d-sub"><span>Last ${g.last10.length || 0} trades</span><span>old → new</span></div>`;

    // 5. Plan Record
    const r = g.record;
    const hitPct = r.done > 0 ? Math.round((r.hit / r.done) * 100) : 0;
    const c5Right = `<span class="amg-mono ${r.gap >= 0 ? 'pos' : 'neg'}">${escHtml(m0(r.gap, true))}</span>`;
    const c5Val = `<div class="amg-d-val amg-mono">${r.hit} / ${r.done || r.total}</div>`;
    const c5Bar = `<div class="amg-dbar"><i class="g" style="width:${hitPct}%"></i></div>`;
    const c5Sub = `<div class="amg-d-sub"><span>Days at target</span><span>No carry-over</span></div>`;

    // 6. Discipline Cost
    const dlt = g.disciplineDelta || 0;
    const c6Val = `<div class="amg-d-val amg-mono ${dlt > 0.005 ? 'pos' : dlt < -0.005 ? 'neg' : 'muted'}">${g.overCount ? escHtml(m2(dlt, true)) : '$0.00'}</div>`;
    const c6Sub = `<div class="amg-d-sub"><span>${g.overCount ? (dlt < 0 ? 'Extra loss from' : 'Net impact of') : 'All trades'}</span><span>${g.overCount ? `${g.overCount} oversize${g.overCount === 1 ? '' : 's'}` : 'on ladder'}</span></div>`;

    return `<div class="amg-drow">`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Today · Target</span>${c1Right}</div>${c1Val}${c1Bar}${c1Sub}</div>`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Next Trade</span>${c2Right}</div>${c2Val}${c2Sub}</div>`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Daily Loss Room</span>${c3Right}</div>${c3Val}${c3Bar}${c3Sub}</div>`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Ladder Followed</span>${c4Right}</div>${c4Val}${c4Mid}${c4Sub}</div>`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Plan Record</span>${c5Right}</div>${c5Val}${c5Bar}${c5Sub}</div>`
      + `<div class="amg-dcard" ${nav}><div class="amg-d-hd"><span>Discipline Cost</span><span class="amg-mono muted">vs ladder</span></div>${c6Val}${c6Sub}</div>`
      + `</div>`;
  }

  function renderDashboard(containerId) {
    if (typeof document === 'undefined') return;
    const host = document.getElementById(containerId || 'dashboardRoot');
    if (!host) return;

    let camps = [], tradesArr = [], oppsArr = [];
    try { if (typeof mtAnVisibleCampaigns === 'function') camps = mtAnVisibleCampaigns() || []; } catch (e) {}
    try { if (typeof trades !== 'undefined' && Array.isArray(trades)) tradesArr = trades; } catch (e) {}
    try { if (typeof opportunities !== 'undefined' && Array.isArray(opportunities)) oppsArr = opportunities; } catch (e) {}

    const now = new Date();
    if (calViewYear === null || calViewMonth === null) {
      calViewYear = now.getFullYear();
      calViewMonth = now.getMonth();
    }
    const calViewDate = new Date(calViewYear, calViewMonth, 1);
    const s = computeDashboardSummary(camps, tradesArr, oppsArr, currentRange, now);

    // Recent campaigns for Inbox (most recent 5 in all visible campaigns, unlogged badge count)
    const recentCamps = camps.slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return tb - ta;
    }).slice(0, 5);

    const inboxRows = recentCamps.map(c => {
      let linkedTr = null;
      try { if (typeof mtAnTradeForCampaign === 'function') linkedTr = mtAnTradeForCampaign(c); } catch (e) {}
      return { camp: c, linkedTr };
    });
    const totalUnjournaled = camps.filter(c => {
      try { return typeof mtAnTradeForCampaign === 'function' ? !mtAnTradeForCampaign(c) : true; } catch (e) { return true; }
    }).length;

    let calChain = {};
    let calMt5Map = null;
    try { if (typeof computeChain === 'function') calChain = computeChain() || {}; } catch (e) {}
    try { if (typeof calMt5Days === 'function') calMt5Map = calMt5Days(); } catch (e) {}
    const resolveDay = (typeof calResolveDay === 'function')
      ? (key => {
        try {
          if (typeof calIsSkipped === 'function' && calIsSkipped(key)) return { pnl: null };
          return calResolveDay(key, calMt5Map);
        } catch (e) { return null; }
      })
      : null;

    const cal = buildMiniCalendarHtml(s.allDayPl, calViewDate, now, calChain, resolveDay);
    const maxSessAbs = Math.max(1, ...s.sessions.map(x => Math.abs(x.pl)));
    const tagColors = ['var(--lx-s1, var(--gold))', 'var(--lx-s2, var(--win))', 'var(--lx-s3, #38BDF8)', 'var(--lx-s4, #A78BFA)'];

    const pfText = s.profitFactor == null ? '—' : (s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2));
    const rrText = s.avgRR != null ? `1:${s.avgRR.toFixed(2)}` : '';
    const wrText = s.winRate == null ? '—' : `${s.winRate.toFixed(1)}%`;
    const ddLabel = currentRange === 'today' ? 'Worst Point Today' : 'Max Drawdown';
    const ddVal = currentRange === 'today'
      ? (s.trough < 0 ? fmtMoney(s.trough) : '$0.00')
      : (s.maxDd > 0 ? `-${fmtMoney(s.maxDd).replace('+', '')}` : '$0.00');
    const ddSub = s.peak > 0 ? `Best: ${fmtMoney(s.peak)} · peak` : 'Peak-to-trough in range';

    const chainSlots = s.recentDays.length ? s.recentDays : [{ pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }, { pl: 0 }];
    const eqStyle = getEqStyle();
    const eqGbOn = getEqGivebackOn();
    const eqSeries = buildEquitySeries(s.scopedCamps, currentRange);
    let dailyTargetVal = 0;
    try {
      if (currentRange === 'today') {
        const ch = calChain[localDayKey(now)];
        if (ch && ch.targetVal > 0) dailyTargetVal = ch.targetVal;
      }
    } catch (e) {}

    const unitMode = getDashUnit();
    const todayHtml = buildTodayLineHtml();
    const layout = getDashLayout();
    const layoutCustom = isDashLayoutCustom(layout);
    const dndOn = isDashDndEnabled();

    host.innerHTML = `
      <div class="dash-wrap${dndOn ? ' dnd-on' : ''}">
        <!-- Toolbar (Clean: Title + Range Switcher + DnD Reset when active) -->
        <div class="dash-toolbar">
          <div class="dash-toolbar-left">
            <span class="dash-period-title">${escHtml(s.title)}</span>
            <div class="dash-range">
              <button type="button" data-dash-range="today" class="${currentRange === 'today' ? 'active' : ''}">Today</button>
              <button type="button" data-dash-range="week" class="${currentRange === 'week' ? 'active' : ''}">This Week</button>
              <button type="button" data-dash-range="month" class="${currentRange === 'month' ? 'active' : ''}">This Month</button>
            </div>
          </div>
          ${todayHtml}
          ${dndOn ? `<div class="dash-toolbar-right">
            <span class="dash-dnd-hint">Drag boxes or row grips (⋮⋮) to reorder</span>
            ${layoutCustom ? `<button type="button" class="dash-reset-btn" id="dashResetLayoutBtn">↺ Reset layout</button>` : ''}
          </div>` : ''}
        </div>


        ${buildAmgDashHtml()}

        <!-- ROW 1: Exact 5-Card KPI Strip -->
        <div class="dash-row-slot" data-dash-row="kpis">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="kpis" title="Drag row up or down">⋮⋮</button>
        <div class="dash-kpis">
          <div class="dash-kpi hero" data-dash-card="net" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl dash-kpi-lbl-sw"><span>XAUUSD Net P&amp;L</span>${unitSwitchHtml()}</div>
            <div class="dash-kpi-mid">
              <span class="dash-kpi-num ${s.netPl >= 0 ? 'dash-amber' : 'dash-loss'}">${unitMode === 'R' ? (s.totalR != null ? fmtR(s.totalR, 2) : '—') : fmtMoney(s.netPl)}</span>
              ${buildSparklineSvg(s.eqPoints)}
            </div>
            ${unitMode === 'R' ? `<div class="dash-kpi-foot">
              <span class="${s.netPl >= 0 ? 'dash-win' : 'dash-loss'}" style="font-weight:700;">${s.totalR != null && s.totalCamps ? `Avg ${fmtR(s.totalR / s.totalCamps, 2)}/camp` : 'no R yet'}</span>
              <span>${fmtMoney(s.netPl)}</span>
            </div>` : `<div class="dash-kpi-foot">
              <span class="${s.netPl >= 0 ? 'dash-win' : 'dash-loss'}" style="font-weight:700;">${s.totalR != null ? `${s.totalR >= 0 ? '+' : ''}${s.totalR.toFixed(1)}R` : `${s.totalCamps} camps`}</span>
              <span>${s.netPerLot != null ? `${fmtMoney(s.netPerLot, 0)}/lot · ` : ''}${s.totalLots.toFixed(2)}L</span>
            </div>`}
          </div>

          <div class="dash-kpi row-flex" data-dash-card="wr" data-dash-group="kpis" draggable="true">
            <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
              <div class="dash-kpi-lbl">Win Rate</div>
              <div class="dash-kpi-num">${wrText}</div>
              <div class="dash-kpi-foot">${s.wins} Wins / ${s.losses} Losses</div>
            </div>
            ${buildWinDonutSvg(s.winRate)}
          </div>

          <div class="dash-kpi" data-dash-card="pf" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">Profit Factor · R:R</div>
            <div class="dash-kpi-inline">
              <span class="dash-kpi-num">${pfText}</span>
              ${rrText ? `<span class="dash-win" style="font-size:12px;font-weight:600;">${rrText}</span>` : ''}
            </div>
            <div class="dash-kpi-foot">Win ${s.avgWin != null ? fmtMoney(s.avgWin, 0) : '—'} / Loss ${s.avgLoss != null ? `-$${Math.round(s.avgLoss)}` : '—'}</div>
          </div>

          <div class="dash-kpi" data-dash-card="dd" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">${ddLabel}</div>
            <div class="dash-kpi-num ${s.maxDd > 0 || s.trough < 0 ? 'dash-loss' : ''}">${ddVal}</div>
            <div class="dash-kpi-foot">${ddSub}</div>
          </div>

          <div class="dash-kpi" data-dash-card="hold" data-dash-group="kpis" draggable="true">
            <div class="dash-kpi-lbl">Avg Hold &amp; Giveback</div>
            <div class="dash-kpi-num">${fmtHold(s.avgHoldMin)}</div>
            <div class="dash-kpi-foot">${s.totalCamps} campaigns · ${s.avgGiveback != null ? `$${Math.round(s.totalGiveback)} left` : '—'}</div>
          </div>

          ${buildSizeGaugeCardHtml()}
        </div>
        </div>

        <!-- ROW 2: Action Workspace (MT5 Positions Inbox + Missed Opportunities) -->
        <div class="dash-row-slot" data-dash-row="row2">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row2" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row2">
          <div class="dash-card" data-dash-card="inbox" data-dash-group="row2" draggable="true">
            <div class="dash-card-hd">
              <div class="dash-card-title">
                <h3>MT5 Positions Inbox</h3>
                <span class="dash-pill ${totalUnjournaled > 0 ? 'loss' : 'win'}">${totalUnjournaled} unjournaled</span>
              </div>
              <span class="dash-card-sub">1-click Journal (auto-linked) or M1–H1 Candle + Tail Chart</span>
            </div>
            ${inboxRows.length ? `<div class="dash-inbox-wrap">
              <table class="dash-inbox-tbl">
                <thead>
                  <tr>
                    <th>ID / NY</th>
                    <th>Dir / Lots</th>
                    <th>P&amp;L / Left</th>
                    <th>MAE / MFE</th>
                    <th>Tags / Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${inboxRows.map(({ camp: c, linkedTr }, idx) => {
                    const pl = Number(c.realizedPl) || 0;
                    const left = (typeof c.giveback === 'number' && c.giveback > 0) ? `(-$${Math.round(c.giveback)})` : '';
                    const isLong = String(c.direction || '').toUpperCase().startsWith('B') || String(c.direction || '').toUpperCase() === 'LONG';
                    const maeTxt = typeof c.maeR === 'number' ? `${c.maeR.toFixed(2)}R` : (typeof c.maeUsd === 'number' ? `-$${Math.round(Math.abs(c.maeUsd))}` : '—');
                    const mfeTxt = typeof c.mfeR === 'number' ? `+${c.mfeR.toFixed(2)}R` : (typeof c.mfeUsd === 'number' ? `+$${Math.round(Math.abs(c.mfeUsd))}` : '—');
                    const statusHtml = linkedTr
                      ? ((linkedTr.tags || []).slice(0, 2).map(tg => `<span class="dash-tag-chip">${escHtml(tg)}</span>`).join('') || '<span class="dash-win" style="font-weight:600;">✓ Linked</span>')
                      : '<span class="dash-amber" style="font-weight:600;">● Unjournaled</span>';
                    return `<tr>
                      <td><strong>${escHtml(c.id)}</strong> <span class="dash-muted">${escHtml(fmtShortTime(c.openTime || c.closeTime))}</span></td>
                      <td><span class="dash-dir-tag ${isLong ? 'long' : 'short'}">${isLong ? 'LONG' : 'SHORT'}</span> <span class="dash-muted">${Number(c.volume || 0).toFixed(2)}</span>${unitCount(c.volume) ? ` <span class="dash-unit-chip" title="Size in your entry units">${unitCount(c.volume)}</span>` : ''}</td>
                      <td>${(unitMode === 'R' && c.plannedRiskR > 0)
                        ? `<strong class="${pl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtR(pl / c.plannedRiskR, 2)}</strong> <span class="dash-muted">${fmtMoney(pl)}</span>`
                        : `<strong class="${pl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtMoney(pl)}</strong> ${left ? `<span class="dash-muted">${left}</span>` : ''}`}</td>
                      <td><span class="dash-loss">${maeTxt}</span> / <span class="dash-win">${mfeTxt}</span></td>
                      <td>${statusHtml}</td>
                      <td>
                        <button type="button" class="dash-act-btn" data-dash-chart="${idx}">Chart</button>
                        ${linkedTr
                          ? `<button type="button" class="dash-act-btn" data-dash-view-tr="${escHtml(linkedTr.id)}">View</button>`
                          : `<button type="button" class="dash-act-btn dash-link-btn" data-dash-link="${idx}" title="Attach this position to a trade you already logged">\u{1F517} Link</button>
                             <button type="button" class="dash-act-btn primary" data-dash-nav="fastlog">Journal</button>`}
                      </td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>` : `<div class="dash-empty">No MT5 campaigns loaded yet — connect your EA in the MT5 tab.</div>`}
          </div>

          <div class="dash-card dash-live" data-dash-card="live" data-dash-group="row2" draggable="true">
            <div id="dashLiveHost" class="lx-live"></div>
          </div>
          <div class="dash-card" data-dash-card="opps" data-dash-group="row2" draggable="true">
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="dash-card-hd">
                <h3>Missed Opportunities</h3>
                <span class="dash-pill amber">Queue: ${s.openOpps.length}</span>
              </div>
              ${s.openOpps.length ? `<div class="dash-opp-stack">
                ${s.openOpps.slice(0, 3).map(o => {
                  const dirLbl = o.direction === 'long' ? 'LONG' : o.direction === 'short' ? 'SHORT' : 'OPP';
                  const reason = (o.missReasons && o.missReasons[0])
                    ? (typeof t === 'function' ? t(o.missReasons[0]) : o.missReasons[0])
                    : 'To Review';
                  const note = String(o.notes || '').split('\n')[0].trim() || 'Click to open screenshots & details';
                  return `<div class="dash-opp-card" data-dash-opp="${escHtml(o.id)}">
                    <div class="dash-opp-top">
                      <span class="dash-opp-title">${escHtml((o.date || '').slice(5))} · ${dirLbl}${o.time ? ' · ' + escHtml(o.time) : ''}</span>
                      <span class="dash-loss" style="font-size:11.5px;font-weight:600;">${escHtml(reason)}</span>
                    </div>
                    <div class="dash-opp-note">${escHtml(note)}</div>
                  </div>`;
                }).join('')}
              </div>` : `<div class="dash-empty">No pending missed setups — queue is clean.</div>`}
            </div>
            <button type="button" class="dash-dashed-btn" data-dash-action="log-opp">+ Quick-Log Missed Setup (Ctrl+V)</button>
          </div>
        </div>
        </div>

        <!-- ROW 3: Floating Equity Curve (4 Selectable Styles + Giveback Strip) + Mon-Fri Mini Calendar Heatmap -->
        <div class="dash-row-slot" data-dash-row="row3">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row3" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row3">
          <div class="dash-card" data-dash-card="equity" data-dash-group="row3" draggable="true">
            <div style="display:flex;flex-direction:column;gap:8px;flex:1;">
              <div class="dash-card-hd">
                <h3>${currentRange === 'today' ? "Today's Floating Equity Curve" : 'Period Equity Curve'}</h3>
                <div class="dash-eq-controls">
                  <select class="dash-eq-select" id="dashEqStyleSel" title="Choose Equity Curve appearance">
                    ${EQ_STYLES.map(st => `<option value="${st.id}" ${eqStyle === st.id ? 'selected' : ''}>${st.label}</option>`).join('')}
                  </select>
                  <button type="button" class="dash-eq-gb-btn ${eqGbOn ? 'active' : ''}" id="dashEqGbBtn" title="Toggle Peak Float vs Banked giveback strip">Giveback</button>
                </div>
              </div>
              ${eqSeries.length > 1
                ? buildEquitySvg(eqSeries, eqStyle, dailyTargetVal)
                : `<div class="dash-empty">No closed MT5 campaigns in this range yet.</div>`}
            </div>
            ${eqSeries.length > 1 && eqGbOn ? buildGivebackStripHtml(eqSeries) : ''}
          </div>

          <div class="dash-card" data-dash-card="minical" data-dash-group="row3" draggable="true">
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div class="dash-card-hd">
                <h3>Mini Calendar Heatmap (Mon–Fri)</h3>
                <div class="dash-cal-nav">
                  ${unitSwitchHtml()}
                  <button type="button" class="dash-cal-tri" id="dashCalPrev" title="Previous month" aria-label="Previous month">◀</button>
                  <button type="button" class="dash-cal-mo" id="dashCalNow" title="Jump to current month">${escHtml(cal.monthLbl)}</button>
                  <button type="button" class="dash-cal-tri" id="dashCalNext" title="Next month" aria-label="Next month">▶</button>
                </div>
              </div>
              ${cal.gridHtml}
            </div>
            <div class="dash-cal-foot">
              <span class="dash-win">${cal.greenDays} Green</span> · <span class="dash-loss">${cal.redDays} Red</span>${cal.targetHits > 0 ? ` · <span class="dash-amber">✓ ${cal.targetHits} Target</span>` : ''}
            </div>
          </div>
        </div>
        </div>

        <!-- ROW 4: Session Performance | Streak & Discipline | Trade Setup Efficiency -->
        <div class="dash-row-slot" data-dash-row="row4">
        <button type="button" class="dash-row-grip" draggable="true" data-dash-row-drag="row4" title="Drag row up or down">⋮⋮</button>
        <div class="dash-row4">
          <div class="dash-card" data-dash-card="sessions" data-dash-group="row4" draggable="true">
            <div class="dash-card-hd">
              <h3>Session Performance</h3>
              <span class="dash-card-sub">R &amp; Net $</span>
            </div>
            <div class="dash-sess-list">
              ${s.sessions.map(ss => {
                const pct = Math.min(100, (Math.abs(ss.pl) / maxSessAbs) * 100);
                const pos = ss.pl >= 0;
                const rLbl = ss.hasR ? `${ss.r >= 0 ? '+' : ''}${ss.r.toFixed(1)}R ` : '';
                return `<div class="dash-sess-row">
                  <div class="dash-sess-top">
                    <span style="font-weight:500;">${escHtml(ss.name)}</span>
                    <span>
                      ${rLbl ? `<strong class="${pos ? 'dash-win' : 'dash-loss'}" style="margin-right:6px;">${rLbl}</strong>` : ''}
                      <strong class="${pos ? 'dash-win' : 'dash-loss'}">${fmtMoney(ss.pl, 0)}</strong>
                    </span>
                  </div>
                  <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${pct.toFixed(1)}%;background:${pos ? 'var(--win)' : 'var(--loss)'};"></div></div>
                </div>`;
              }).join('')}
            </div>
          </div>

          <div class="dash-card" data-dash-card="streak" data-dash-group="row4" draggable="true">
            <div style="display:flex;flex-direction:column;gap:10px;">
              <div class="dash-card-hd"><h3>Streak &amp; Discipline</h3></div>
              <div style="font-size:12px;">Current Streak: <strong class="dash-win">${s.curStreak} Green Days</strong></div>
              <div class="dash-chain">
                ${chainSlots.map((d, idx) => `
                  <span class="dash-chain-dot ${d.pl > 0 ? 'win' : d.pl < 0 ? 'loss' : 'flat'}" title="${d.day ? d.day + ': ' + fmtMoney(d.pl) : ''}">${d.pl > 0 ? '✓' : d.pl < 0 ? '✕' : '·'}</span>
                  ${idx < chainSlots.length - 1 ? '<span class="dash-chain-line"></span>' : ''}
                `).join('')}
              </div>
              ${buildDisciplineHeatmapHtml(tradesArr, s.allDayPl, now)}
            </div>
            <div class="dash-gauge-foot">
              <div style="display:flex;flex-direction:column;gap:4px;">
                <div><span class="dash-muted">Best Streak:</span> <strong>${s.bestStreak} Days</strong></div>
                <div><span class="dash-muted">Plan Followed:</span> <strong class="dash-win">${s.planPct != null ? `${s.planPct.toFixed(1)}%` : '—'}</strong></div>
              </div>
              ${buildComplianceGaugeSvg(s.planPct != null ? s.planPct : 0)}
            </div>
          </div>

          <div class="dash-card" data-dash-card="setups" data-dash-group="row4" draggable="true">
            <div class="dash-card-hd">
              <h3>Trade Setup Efficiency</h3>
              ${(() => {
                const sm = getSetupMode();
                return `<div class="dash-setup-seg" id="dashSetupModeSeg" role="tablist" aria-label="Setup grouping mode">
                  <button type="button" class="dash-setup-btn${sm === 'combo' ? ' active' : ''}" data-setup-mode="combo">Combos</button>
                  <button type="button" class="dash-setup-btn${sm === 'single' ? ' active' : ''}" data-setup-mode="single">Single Tags</button>
                </div>`;
              })()}
            </div>
            ${(() => {
              const activeSetups = getSetupMode() === 'combo' ? (s.topCombos || []) : (s.topTags || []);
              return activeSetups.length ? `<div class="dash-setup-wrap">
              ${buildSetupDonutSvg(activeSetups)}
              <div class="dash-setup-legend">
                ${activeSetups.map((tg, idx) => {
                  const wr = Math.round((tg.wins / Math.max(1, tg.count)) * 100);
                  return `<div class="dash-setup-row">
                    <span style="display:flex;align-items:center;gap:6px;overflow:hidden;">
                      <i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${tagColors[idx % tagColors.length]};flex-shrink:0;"></i>
                      <span title="${escHtml(tg.tag)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(tg.tag)}</span>
                    </span>
                    <span style="font-weight:700;white-space:nowrap;">${wr}% <span class="dash-muted" style="font-weight:400;">${tg.pl !== 0 ? fmtMoney(tg.pl, 0) : `${tg.count}×`}</span></span>
                  </div>`;
                }).join('')}
              </div>
            </div>` : `<div class="dash-empty">Tag trades in Log to see setup efficiency here.</div>`;
            })()}
          </div>
        </div>
        </div>
      </div>
    `;

    // Live 1-minute chart card (src/livechart.js keeps its own timer and state)
    if (window.LedgerLive) window.LedgerLive.mount(host.querySelector('#dashLiveHost'));

    // Apply persisted row & card ordering
    const dashWrap = host.querySelector('.dash-wrap');
    if (dashWrap) {
      layout.rows.forEach(rk => {
        const slot = dashWrap.querySelector(`.dash-row-slot[data-dash-row="${rk}"]`);
        if (slot) dashWrap.appendChild(slot);
      });
    }
    ['kpis', 'row2', 'row3', 'row4'].forEach(grp => {
      const slot = host.querySelector(`.dash-row-slot[data-dash-row="${grp}"]`);
      const container = slot?.querySelector('.dash-kpis, .dash-row2, .dash-row3, .dash-row4');
      if (container && Array.isArray(layout[grp])) {
        layout[grp].forEach(ck => {
          const card = container.querySelector(`[data-dash-card="${ck}"]`);
          if (card) container.appendChild(card);
        });
      }
    });

    // Wire Drag & Drop for cards (within row) and row grips (vertical) only when enabled in Settings
    if (!dndOn) {
      host.querySelectorAll('[data-dash-card]').forEach(c => c.setAttribute('draggable', 'false'));
      host.querySelectorAll('.dash-row-grip').forEach(g => { g.hidden = true; });
    } else {
    let dragState = null;
    const clearDndClasses = () => {
      host.querySelectorAll('.dash-dragging, .dash-drag-over, .dash-row-over').forEach(el => {
        el.classList.remove('dash-dragging', 'dash-drag-over', 'dash-row-over');
      });
    };
    host.querySelectorAll('[data-dash-card]').forEach(card => {
      card.addEventListener('dragstart', e => {
        if (e.target.closest('button, select, input, a, textarea')) {
          e.preventDefault();
          return;
        }
        dragState = { type: 'card', group: card.dataset.dashGroup, key: card.dataset.dashCard };
        try { e.dataTransfer.setData('text/plain', card.dataset.dashCard); e.dataTransfer.effectAllowed = 'move'; } catch (err) {}
        card.classList.add('dash-dragging');
      });
      card.addEventListener('dragover', e => {
        if (!dragState || dragState.type !== 'card') return;
        if (card.dataset.dashGroup !== dragState.group || card.dataset.dashCard === dragState.key) return;
        e.preventDefault();
        card.classList.add('dash-drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('dash-drag-over'));
      card.addEventListener('drop', e => {
        if (!dragState || dragState.type !== 'card') return;
        if (card.dataset.dashGroup !== dragState.group || card.dataset.dashCard === dragState.key) return;
        e.preventDefault();
        const arr = layout[dragState.group].slice();
        const from = arr.indexOf(dragState.key), to = arr.indexOf(card.dataset.dashCard);
        if (from >= 0 && to >= 0) {
          arr.splice(from, 1);
          arr.splice(to, 0, dragState.key);
          layout[dragState.group] = arr;
          saveDashLayout(layout);
          clearDndClasses();
          dragState = null;
          renderDashboard(containerId);
        }
      });
      card.addEventListener('dragend', () => { clearDndClasses(); dragState = null; });
    });

    host.querySelectorAll('[data-dash-row-drag]').forEach(grip => {
      grip.addEventListener('dragstart', e => {
        e.stopPropagation();
        const rk = grip.dataset.dashRowDrag;
        dragState = { type: 'row', key: rk };
        try { e.dataTransfer.setData('text/plain', rk); e.dataTransfer.effectAllowed = 'move'; } catch (err) {}
        grip.closest('.dash-row-slot')?.classList.add('dash-dragging');
      });
      grip.addEventListener('dragend', () => { clearDndClasses(); dragState = null; });
    });
    host.querySelectorAll('.dash-row-slot').forEach(slot => {
      slot.addEventListener('dragover', e => {
        if (!dragState || dragState.type !== 'row' || slot.dataset.dashRow === dragState.key) return;
        e.preventDefault();
        slot.classList.add('dash-row-over');
      });
      slot.addEventListener('dragleave', () => slot.classList.remove('dash-row-over'));
      slot.addEventListener('drop', e => {
        if (!dragState || dragState.type !== 'row' || slot.dataset.dashRow === dragState.key) return;
        e.preventDefault();
        const arr = layout.rows.slice();
        const from = arr.indexOf(dragState.key), to = arr.indexOf(slot.dataset.dashRow);
        if (from >= 0 && to >= 0) {
          arr.splice(from, 1);
          arr.splice(to, 0, dragState.key);
          layout.rows = arr;
          saveDashLayout(layout);
          clearDndClasses();
          dragState = null;
          renderDashboard(containerId);
        }
      });
    });

    host.querySelector('#dashResetLayoutBtn')?.addEventListener('click', () => {
      resetDashLayout();
      renderDashboard(containerId);
    });
    }

    // Wire all Dashboard interactions
    host.querySelectorAll('[data-dash-range]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentRange = btn.getAttribute('data-dash-range') || 'month';
        renderDashboard(containerId);
      });
    });
    host.querySelectorAll('[data-dash-nav]').forEach(el => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-dash-nav');
        if (typeof window.activateTab === 'function') window.activateTab(target);
        else document.querySelector(`.tab[data-tab="${target}"]`)?.click();
      });
    });
    host.querySelectorAll('[data-dash-action="log-opp"]').forEach(el => {
      el.addEventListener('click', () => {
        if (typeof window.activateTab === 'function') window.activateTab('fastlog');
        setTimeout(() => document.getElementById('flTypeOpp')?.click(), 30);
      });
    });
    host.querySelectorAll('[data-dash-action="sync-mt5"]').forEach(el => {
      el.addEventListener('click', () => {
        if (typeof window.mtAnRefreshAll === 'function') window.mtAnRefreshAll();
        else if (typeof window.activateTab === 'function') window.activateTab('stats');
      });
    });
    host.querySelectorAll('[data-dash-chart]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const idx = Number(btn.getAttribute('data-dash-chart'));
        const row = inboxRows[idx];
        if (row && row.camp && typeof window.mtAnOpenCampaignPop === 'function') {
          window.mtAnOpenCampaignPop(row.camp);
        } else if (typeof window.activateTab === 'function') {
          window.activateTab('stats');
        }
      });
    });
    host.querySelectorAll('[data-dash-link]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const row = inboxRows[Number(btn.getAttribute('data-dash-link'))];
        if (row && row.camp) dashOpenLinkPicker(row.camp, containerId);
      });
    });
    host.querySelectorAll('[data-dash-view-tr]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-dash-view-tr');
        if (id && typeof window.openModal === 'function') window.openModal(id);
      });
    });
    host.querySelectorAll('[data-dash-opp]').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.getAttribute('data-dash-opp');
        if (id && typeof window.openOppModal === 'function') window.openOppModal(id);
      });
    });
    host.querySelector('#dashEqStyleSel')?.addEventListener('change', e => {
      setEqStyle(e.target.value);
      renderDashboard(containerId);
    });
    host.querySelector('#dashEqGbBtn')?.addEventListener('click', () => {
      setEqGivebackOn(!getEqGivebackOn());
      renderDashboard(containerId);
    });
    host.querySelectorAll('#dashSetupModeSeg [data-setup-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        setSetupMode(btn.getAttribute('data-setup-mode'));
        renderDashboard(containerId);
      });
    });
    host.querySelectorAll('[data-dash-unit]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        setDashUnit(btn.getAttribute('data-dash-unit'));
        renderDashboard(containerId);
      });
    });
    host.querySelector('#dashCalPrev')?.addEventListener('click', () => {
      calViewMonth -= 1;
      if (calViewMonth < 0) { calViewMonth = 11; calViewYear -= 1; }
      renderDashboard(containerId);
    });
    host.querySelector('#dashCalNext')?.addEventListener('click', () => {
      calViewMonth += 1;
      if (calViewMonth > 11) { calViewMonth = 0; calViewYear += 1; }
      renderDashboard(containerId);
    });
    host.querySelector('#dashCalNow')?.addEventListener('click', () => {
      const t = new Date();
      calViewYear = t.getFullYear();
      calViewMonth = t.getMonth();
      renderDashboard(containerId);
    });
    host.querySelectorAll('[data-dash-eq-idx]').forEach(dot => {
      dot.addEventListener('click', e => {
        e.stopPropagation();
        const idx = Number(dot.getAttribute('data-dash-eq-idx'));
        const c = s.scopedCamps[idx];
        if (c && typeof window.mtAnOpenCampaignPop === 'function') window.mtAnOpenCampaignPop(c);
      });
    });
  }

  return {
    THEME_DEFS,
    THEME_ORDER,
    EQ_STYLES,
    resolveThemeMeta,
    localDayKey,
    parseAnyDate,
    getRangeBounds,
    filterItemsByRange,
    classifySessionFromDate,
    computeDashboardSummary,
    buildEquitySeries,
    buildEquitySvg,
    buildMiniCalendarHtml,
    getDashLayout,
    saveDashLayout,
    resetDashLayout,
    isDashDndEnabled,
    setDashDndEnabled,
    renderDashboard,
  };
}));
