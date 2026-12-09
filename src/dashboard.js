/* ==========================================================================
   Ledger XAU — Dashboard Module (Read-Only Presentation + Pure Helpers)
   Reads existing app state & MT5 normalized campaigns without modifying any
   trading, PnL, calendar, or MT5 calculation logic.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LedgerDashboard = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const THEME_DEFS = [
    { id: 'obsidian', name: 'Obsidian Gold',      base: 'dark',  skin: 'obsidian', bg: '#0B0D11', panel: '#13161D', accent: '#E5B84B', tag: 'Modern Dark' },
    { id: 'tvcarbon', name: 'TradingView Carbon', base: 'dark',  skin: 'tvcarbon', bg: '#131722', panel: '#1E222D', accent: '#2962FF', tag: 'Modern Dark' },
    { id: 'sapphire', name: 'Deep Sapphire',      base: 'dark',  skin: 'sapphire', bg: '#080E1C', panel: '#0F172A', accent: '#38BDF8', tag: 'Modern Dark' },
    { id: 'graphite', name: 'Terminal Graphite',  base: 'dark',  skin: 'graphite', bg: '#090B0E', panel: '#101318', accent: '#22D3EE', tag: 'Modern Dark' },
    { id: 'nordic',   name: 'Nordic Slate',       base: 'light', skin: 'nordic',   bg: '#F3F5F9', panel: '#FFFFFF', accent: '#2563EB', tag: 'Modern Light' },
    { id: 'ivory',    name: 'Warm Ivory',         base: 'light', skin: 'ivory',    bg: '#F3EFE6', panel: '#FDFBF7', accent: '#B47B2B', tag: 'Modern Light' },
    { id: 'light',    name: 'Classic Paper',      base: 'light', skin: null,       bg: '#ECE7DA', panel: '#DFD8C6', accent: '#268BD2', tag: 'Classic' },
    { id: 'dark',     name: 'Classic Charcoal',   base: 'dark',  skin: null,       bg: '#131416', panel: '#1A1B1E', accent: '#E8B94A', tag: 'Classic' },
    { id: 'midnight', name: 'Classic Midnight',   base: 'dark',  skin: 'midnight', bg: '#0C101F', panel: '#121829', accent: '#4590F7', tag: 'Classic' },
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
    // Handle MT5 "YYYY.MM.DD HH:MM:SS" or ISO strings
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
      const wd = now.getDay(); // 0=Sun..6=Sat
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
      if (h >= 8 && h < 12) return 'NY / London Overlap';
      if (h >= 2 && h < 8) return 'London';
      if (h >= 12 && h < 17) return 'NY PM';
      return 'Asia';
    } catch (e) {
      return 'Other';
    }
  }

  function computeDashboardSummary(campaigns, tradesList, oppsList, range, nowInput) {
    const scopedCamps = filterItemsByRange(
      campaigns,
      range,
      c => c.closeTime || c.openTime,
      nowInput
    ).slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return ta - tb;
    });

    const scopedTrades = filterItemsByRange(
      tradesList,
      range,
      tr => (tr.date ? `${tr.date}T${tr.time || '12:00'}` : tr.createdAt),
      nowInput
    );

    const openOpps = (Array.isArray(oppsList) ? oppsList : []).filter(
      o => (o.kind || 'opp') !== 'tip' && (!o.status || o.status === 'to_review')
    );

    let netPl = 0, grossWin = 0, grossLoss = 0, wins = 0, losses = 0;
    let totalLots = 0, totalGiveback = 0, givebackN = 0;
    let totalHoldMin = 0, holdN = 0;
    let equity = 0, peak = 0, maxDd = 0;
    const eqPoints = [0];
    const sessMap = {};
    const dayMap = {};

    scopedCamps.forEach(c => {
      const pl = Number(c.realizedPl) || 0;
      netPl += pl;
      if (pl > 0) { wins++; grossWin += pl; }
      else if (pl < 0) { losses++; grossLoss += Math.abs(pl); }
      totalLots += Number(c.volume) || 0;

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
      if (equity > peak) peak = equity;
      const dd = peak - equity;
      if (dd > maxDd) maxDd = dd;

      const sName = classifySessionFromDate(c.openTime || c.closeTime);
      if (!sessMap[sName]) sessMap[sName] = { name: sName, pl: 0, count: 0 };
      sessMap[sName].pl += pl;
      sessMap[sName].count++;

      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) dayMap[dk] = (dayMap[dk] || 0) + pl;
    });

    const totalCamps = scopedCamps.length;
    const winRate = totalCamps > 0 ? (wins / totalCamps) * 100 : null;
    const profitFactor = grossLoss > 0 ? (grossWin / grossLoss) : (grossWin > 0 ? Infinity : null);
    const avgHoldMin = holdN > 0 ? totalHoldMin / holdN : null;
    const avgGiveback = givebackN > 0 ? totalGiveback / givebackN : null;

    // Plan compliance from journal trades in range
    let planYes = 0, planTotal = 0;
    const tagStats = {};
    scopedTrades.forEach(tr => {
      if (tr.followed === 'yes' || tr.followed === 'no' || tr.followed === 'partial') {
        planTotal++;
        if (tr.followed === 'yes') planYes++;
      }
      const tags = Array.isArray(tr.tags) ? tr.tags : (tr.setup ? [tr.setup] : []);
      const outcomeWin = tr.outcome === 'target' || (Number(tr.pnl) > 0);
      tags.forEach(tg => {
        if (!tg) return;
        if (!tagStats[tg]) tagStats[tg] = { tag: tg, count: 0, wins: 0 };
        tagStats[tg].count++;
        if (outcomeWin) tagStats[tg].wins++;
      });
    });

    const planPct = planTotal > 0 ? (planYes / planTotal) * 100 : null;
    const topTags = Object.values(tagStats)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    // Recent trading days streak (from all campaigns so streak stays accurate)
    const allDayPl = {};
    (Array.isArray(campaigns) ? campaigns : []).forEach(c => {
      const dk = localDayKey(c.closeTime || c.openTime);
      if (dk) allDayPl[dk] = (allDayPl[dk] || 0) + (Number(c.realizedPl) || 0);
    });
    const sortedDays = Object.keys(allDayPl).sort();
    const recentDays = sortedDays.slice(-8).map(dk => ({ day: dk, pl: allDayPl[dk] }));
    let curStreak = 0;
    for (let i = sortedDays.length - 1; i >= 0; i--) {
      if (allDayPl[sortedDays[i]] > 0) curStreak++;
      else break;
    }

    const sessions = ['NY / London Overlap', 'London', 'Asia', 'NY PM']
      .map(name => sessMap[name] || { name, pl: 0, count: 0 });

    return {
      range,
      scopedCamps,
      scopedTrades,
      openOpps,
      totalCamps,
      wins,
      losses,
      netPl,
      totalLots,
      winRate,
      profitFactor,
      maxDd,
      avgHoldMin,
      avgGiveback,
      eqPoints,
      sessions,
      dayMap,
      allDayPl,
      recentDays,
      curStreak,
      planPct,
      planYes,
      planTotal,
      topTags,
    };
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtMoney(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const sign = n > 0 ? '+' : n < 0 ? '−' : '';
    return `${sign}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function fmtHold(min) {
    if (min == null || !Number.isFinite(min)) return '—';
    if (min < 1) return `${Math.round(min * 60)}s`;
    const m = Math.floor(min);
    const s = Math.round((min - m) * 60);
    if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
    return `${m}m ${s}s`;
  }

  function buildSparklineSvg(points) {
    const vals = points && points.length > 1 ? points : [0, 0];
    const w = 88, h = 28;
    const min = Math.min(0, ...vals), max = Math.max(0, ...vals);
    const span = Math.max(1, max - min);
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * (w - 4) + 2;
      const y = h - ((v - min) / span) * (h - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const col = vals[vals.length - 1] >= 0 ? 'var(--win)' : 'var(--loss)';
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg>`;
  }

  function buildEquitySvg(points) {
    const vals = points && points.length > 1 ? points : [0, 0];
    const w = 520, h = 135;
    const min = Math.min(0, ...vals), max = Math.max(0, ...vals);
    const span = Math.max(1, max - min);
    const y0 = h - ((0 - min) / span) * (h - 24) - 12;
    const pts = vals.map((v, i) => {
      const x = (i / (vals.length - 1)) * (w - 16) + 8;
      const y = h - ((v - min) / span) * (h - 24) - 12;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    const col = vals[vals.length - 1] >= 0 ? 'var(--win)' : 'var(--loss)';
    return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:142px;display:block;">
      <line x1="8" y1="${y0.toFixed(1)}" x2="${w - 8}" y2="${y0.toFixed(1)}" stroke="var(--line)" stroke-dasharray="4,4"/>
      <polyline fill="none" stroke="${col}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>
    </svg>`;
  }

  function buildMiniCalendarHtml(allDayPl, now) {
    const y = now.getFullYear(), m = now.getMonth();
    const first = new Date(y, m, 1);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const monthLbl = first.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(w => `<div class="dash-cal-wd">${w}</div>`);
    let greenDays = 0, redDays = 0;

    // Leading weekday padding for first Mon-Fri day
    let firstWeekday = first.getDay(); // 0 Sun..6 Sat
    if (firstWeekday >= 1 && firstWeekday <= 5) {
      for (let p = 1; p < firstWeekday; p++) cells.push('<div class="dash-cal-cell blank"></div>');
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const cur = new Date(y, m, d);
      const wd = cur.getDay();
      if (wd === 0 || wd === 6) continue;
      const key = localDayKey(cur);
      const pl = allDayPl[key];
      let cls = '';
      let txt = '—';
      if (typeof pl === 'number') {
        if (pl > 0) { cls = 'win'; greenDays++; txt = `+$${Math.round(pl)}`; }
        else if (pl < 0) { cls = 'loss'; redDays++; txt = `-$${Math.abs(Math.round(pl))}`; }
        else txt = '$0';
      }
      cells.push(`<div class="dash-cal-cell ${cls}" data-dash-nav="calendar" title="${key}: ${txt}"><span class="dnum">${d}</span><span class="dval">${txt}</span></div>`);
    }

    return {
      monthLbl,
      greenDays,
      redDays,
      gridHtml: `<div class="dash-cal-grid">${cells.join('')}</div>`,
    };
  }

  function buildDonutSvg(pct, col) {
    const r = 18, c = 2 * Math.PI * r;
    const v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    const dash = (v / 100) * c;
    return `<svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r="${r}" fill="none" stroke="var(--line)" stroke-width="5"/>
      <circle cx="22" cy="22" r="${r}" fill="none" stroke="${col}" stroke-width="5" stroke-dasharray="${dash.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 22 22)" stroke-linecap="round"/>
    </svg>`;
  }

  let currentRange = 'month';

  function renderDashboard(containerId) {
    if (typeof document === 'undefined') return;
    const host = document.getElementById(containerId || 'dashboardRoot');
    if (!host) return;

    let camps = [], tradesArr = [], oppsArr = [];
    try { if (typeof mtAnVisibleCampaigns === 'function') camps = mtAnVisibleCampaigns() || []; } catch (e) {}
    try { if (typeof trades !== 'undefined' && Array.isArray(trades)) tradesArr = trades; } catch (e) {}
    try { if (typeof opportunities !== 'undefined' && Array.isArray(opportunities)) oppsArr = opportunities; } catch (e) {}

    const now = new Date();
    const s = computeDashboardSummary(camps, tradesArr, oppsArr, currentRange, now);

    // Unlogged MT5 campaigns inbox (most recent 5)
    const unlogged = camps.slice().sort((a, b) => {
      const ta = parseAnyDate(a.closeTime || a.openTime)?.getTime() || 0;
      const tb = parseAnyDate(b.closeTime || b.openTime)?.getTime() || 0;
      return tb - ta;
    }).filter(c => {
      try { return typeof mtAnTradeForCampaign === 'function' ? !mtAnTradeForCampaign(c) : true; }
      catch (e) { return true; }
    }).slice(0, 5);

    const cal = buildMiniCalendarHtml(s.allDayPl, now);
    const maxSessAbs = Math.max(1, ...s.sessions.map(x => Math.abs(x.pl)));
    const tagColors = ['var(--gold)', 'var(--win)', '#38BDF8', '#A78BFA'];

    const pfText = s.profitFactor == null ? '—' : (s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2));
    const wrText = s.winRate == null ? '—' : `${s.winRate.toFixed(1)}%`;

    host.innerHTML = `
      <div class="dash-wrap">
        <!-- Top Range & Quick Action Bar -->
        <div class="dash-bar">
          <div class="dash-range">
            <button type="button" data-dash-range="today" class="${currentRange === 'today' ? 'active' : ''}">Today</button>
            <button type="button" data-dash-range="week" class="${currentRange === 'week' ? 'active' : ''}">This Week</button>
            <button type="button" data-dash-range="month" class="${currentRange === 'month' ? 'active' : ''}">This Month</button>
          </div>
          <div class="dash-actions">
            <button type="button" class="primary" data-dash-nav="fastlog">+ Quick Log</button>
            <button type="button" data-dash-nav="stats">MT5 Campaigns</button>
            <button type="button" data-dash-nav="calendar">Full Review</button>
          </div>
        </div>

        <!-- Row 1: 5-Card KPI Strip -->
        <div class="dash-kpis">
          <div class="dash-kpi">
            <span class="dash-kpi-lbl">Net P&amp;L (MT5)</span>
            <div class="dash-kpi-val">
              <span class="${s.netPl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtMoney(s.netPl)}</span>
              ${buildSparklineSvg(s.eqPoints)}
            </div>
            <span class="dash-kpi-sub">${s.totalCamps} campaigns · ${s.totalLots.toFixed(2)} lots</span>
          </div>

          <div class="dash-kpi">
            <span class="dash-kpi-lbl">Win Rate</span>
            <div class="dash-kpi-val">
              <span>${wrText}</span>
              ${buildDonutSvg(s.winRate, 'var(--win)')}
            </div>
            <span class="dash-kpi-sub">${s.wins} Wins · ${s.losses} Losses</span>
          </div>

          <div class="dash-kpi">
            <span class="dash-kpi-lbl">Profit Factor</span>
            <div class="dash-kpi-val"><span>${pfText}</span></div>
            <span class="dash-kpi-sub">${s.scopedTrades.length} journaled trades in range</span>
          </div>

          <div class="dash-kpi">
            <span class="dash-kpi-lbl">Max Drawdown</span>
            <div class="dash-kpi-val"><span class="${s.maxDd > 0 ? 'dash-loss' : ''}">${s.maxDd > 0 ? `−$${s.maxDd.toFixed(2)}` : '$0.00'}</span></div>
            <span class="dash-kpi-sub">Peak-to-trough in selected range</span>
          </div>

          <div class="dash-kpi">
            <span class="dash-kpi-lbl">Avg Hold &amp; Giveback</span>
            <div class="dash-kpi-val"><span>${fmtHold(s.avgHoldMin)}</span></div>
            <span class="dash-kpi-sub">Avg left on table: ${s.avgGiveback != null ? `$${s.avgGiveback.toFixed(0)}` : '—'}</span>
          </div>
        </div>

        <!-- Row 2: MT5 Positions Inbox + Missed Opportunities Queue -->
        <div class="dash-row2">
          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>MT5 Positions Inbox (Unlogged)</h3>
              <span class="dash-pill">${unlogged.length} waiting</span>
            </div>
            ${unlogged.length ? `<div class="dash-list">${unlogged.map(c => `
              <div class="dash-item">
                <div class="dash-item-main">
                  <strong>${escHtml(c.id)}</strong>
                  <span class="dash-pill ${c.direction === 'BUY' ? 'win' : 'loss'}">${escHtml(c.direction || '—')}</span>
                  <span class="dash-item-txt">${escHtml(c.accountLabel || '')} · ${Number(c.volume || 0).toFixed(2)} lots</span>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                  <strong class="${(Number(c.realizedPl) || 0) >= 0 ? 'dash-win' : 'dash-loss'}">${fmtMoney(Number(c.realizedPl) || 0)}</strong>
                  <button type="button" class="dash-mini-btn" data-dash-nav="fastlog">Journal</button>
                  <button type="button" class="dash-mini-btn" data-dash-nav="stats">Inspect</button>
                </div>
              </div>
            `).join('')}</div>` : `<div class="dash-empty">All visible MT5 campaigns are journaled — or connect your EA in the MT5 tab.</div>`}
          </div>

          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>Missed Opportunities Queue</h3>
              <span class="dash-pill">${s.openOpps.length} to review</span>
            </div>
            ${s.openOpps.length ? `<div class="dash-list">${s.openOpps.slice(0, 5).map(o => `
              <div class="dash-item">
                <div class="dash-item-main">
                  <strong>${escHtml(o.date || '—')}</strong>
                  <span class="dash-pill">${escHtml(o.dir || 'OPP')}</span>
                  <span class="dash-item-txt">${escHtml(o.missReason || o.notes || o.setup || 'Missed setup')}</span>
                </div>
                <button type="button" class="dash-mini-btn" data-dash-nav="opphistory">Review</button>
              </div>
            `).join('')}</div>` : `<div class="dash-empty">No pending missed opportunities to review. Capture missed setups in Log.</div>`}
          </div>
        </div>

        <!-- Row 3: Equity Curve + Mon-Fri Mini Calendar Heatmap -->
        <div class="dash-row3">
          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>Equity Curve (${currentRange === 'today' ? 'Today' : currentRange === 'week' ? 'This Week' : 'This Month'})</h3>
              <span class="dash-pill ${s.netPl >= 0 ? 'win' : 'loss'}">${fmtMoney(s.netPl)}</span>
            </div>
            ${s.eqPoints.length > 1 ? buildEquitySvg(s.eqPoints) : `<div class="dash-empty">No closed MT5 campaigns in this range yet.</div>`}
          </div>

          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>${escHtml(cal.monthLbl)} (Mon–Fri)</h3>
              <span class="dash-pill">${cal.greenDays} Green · ${cal.redDays} Red</span>
            </div>
            ${cal.gridHtml}
          </div>
        </div>

        <!-- Row 4: Session Performance + Streak & Discipline + Setup Efficiency -->
        <div class="dash-row4">
          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>Session Performance</h3>
              <span class="dash-pill">MT5</span>
            </div>
            <div class="dash-list">
              ${s.sessions.map(ss => {
                const pct = Math.min(100, (Math.abs(ss.pl) / maxSessAbs) * 100);
                const col = ss.pl >= 0 ? 'var(--win)' : 'var(--loss)';
                return `<div class="dash-sess-row">
                  <div class="dash-sess-top">
                    <span>${escHtml(ss.name)} <span style="color:var(--ink-soft);">(${ss.count})</span></span>
                    <strong class="${ss.pl >= 0 ? 'dash-win' : 'dash-loss'}">${fmtMoney(ss.pl)}</strong>
                  </div>
                  <div class="dash-bar-track"><div class="dash-bar-fill" style="width:${pct.toFixed(1)}%;background:${col};"></div></div>
                </div>`;
              }).join('')}
            </div>
          </div>

          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>Streak &amp; Discipline</h3>
              <span class="dash-pill win">${s.curStreak} Green Days</span>
            </div>
            <div class="dash-dots">
              ${s.recentDays.length ? s.recentDays.map(d => `<span class="dash-dot ${d.pl > 0 ? 'win' : d.pl < 0 ? 'loss' : 'flat'}" title="${d.day}: ${fmtMoney(d.pl)}">${d.pl > 0 ? '✓' : d.pl < 0 ? '✕' : '·'}</span>`).join('')
                : `<span style="font-size:12px;color:var(--ink-soft);">Complete trading days will appear here.</span>`}
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;padding-top:8px;border-top:1px solid var(--line);font-size:12px;">
              <div>
                <div style="color:var(--ink-soft);">Plan Followed</div>
                <strong style="font-size:15px;">${s.planPct != null ? `${s.planPct.toFixed(0)}%` : '—'}</strong>
                <span style="color:var(--ink-soft);"> (${s.planYes}/${s.planTotal})</span>
              </div>
              ${buildDonutSvg(s.planPct, 'var(--gold)')}
            </div>
          </div>

          <div class="dash-card">
            <div class="dash-card-hd">
              <h3>Top Setup Tags</h3>
              <span class="dash-pill">${s.scopedTrades.length} logged</span>
            </div>
            ${s.topTags.length ? `<div class="dash-setup-wrap">
              ${buildDonutSvg(s.topTags[0] ? (s.topTags[0].wins / Math.max(1, s.topTags[0].count)) * 100 : 0, 'var(--gold)')}
              <div class="dash-setup-legend">
                ${s.topTags.map((tg, idx) => `
                  <div class="dash-setup-row">
                    <span style="display:flex;align-items:center;gap:6px;overflow:hidden;">
                      <i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${tagColors[idx % tagColors.length]};flex-shrink:0;"></i>
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(tg.tag)}</span>
                    </span>
                    <strong>${tg.count}×</strong>
                  </div>
                `).join('')}
              </div>
            </div>` : `<div class="dash-empty">Tag trades in Log to see setup efficiency here.</div>`}
          </div>
        </div>
      </div>
    `;

    // Wire interactive buttons inside Dashboard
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
  }

  return {
    THEME_DEFS,
    THEME_ORDER,
    resolveThemeMeta,
    localDayKey,
    parseAnyDate,
    getRangeBounds,
    filterItemsByRange,
    classifySessionFromDate,
    computeDashboardSummary,
    renderDashboard,
  };
}));
