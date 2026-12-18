/* Ledger XAU — AMG (Anti-Martingale · Gemini Direction 2: Chart-Led Trajectory & Telemetry)
   Read-only analytical & planning tab using English Plan / Actual terminology.
   Does NOT modify any existing trading, Cockpit, MT5, or PnL calculations. */
(function (root) {
  'use strict';

  const STORE_KEY = 'ledger_xau_amg_v1';
  const DEF = { start: 0.2, step: 0.2, max: 1.5, rule: 'one', tol: 15, reward: 2 };
  const RULES = ['one', 'reset', 'two', 'house'];
  const FUTURE_DAYS = 5;

  const r2 = v => Math.round(v * 100) / 100;
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };

  /* ---------- Pure Ladder Engine (exported for unit tests) ---------- */
  function clampSettings(raw) {
    const o = Object.assign({}, DEF, raw || {});
    const start = Math.min(5, Math.max(0.05, num(o.start) || DEF.start));
    const step = Math.min(2, Math.max(0, Number.isFinite(num(o.step)) ? num(o.step) : DEF.step));
    const max = Math.min(10, Math.max(start, num(o.max) || DEF.max));
    const tol = Math.min(100, Math.max(0, Number.isFinite(num(o.tol)) ? num(o.tol) : DEF.tol));
    const reward = Math.min(10, Math.max(0.5, num(o.reward) || DEF.reward));
    const rule = RULES.indexOf(o.rule) >= 0 ? o.rule : DEF.rule;
    return { start, step, max, rule, tol, reward };
  }

  function maxRung(s) {
    return s.step > 0 ? Math.max(0, Math.ceil((s.max - s.start) / s.step - 1e-9)) : 0;
  }

  function nextRung(k, isWin, s) {
    if (isWin) return Math.min(k + 1, maxRung(s));
    if (s.rule === 'reset') return 0;
    if (s.rule === 'two') return Math.max(0, k - 2);
    if (s.rule === 'house') return k;
    return Math.max(0, k - 1);
  }

  // Allowed risk ($) for the next trade given start balance, rung k, today's running P/L,
  // daily Plan target ($), and daily max loss limit ($). Reward:Risk is fixed at 1:2, so
  // the last winning trade shrinks to (target - pl) / 2 to land cleanly on target.
  function calcLadderRisk(startBal, k, runningPl, targetUsd, limitUsd, settings) {
    const s = clampSettings(settings);
    if (startBal <= 0) return 0;
    if (runningPl >= targetUsd - 0.005 || runningPl <= -limitUsd + 0.005) return 0;
    const base = startBal * s.start / 100;
    const stepUsd = startBal * s.step / 100;
    const capUsd = startBal * s.max / 100;
    let risk = Math.min(base + k * stepUsd, capUsd);
    if (s.rule === 'house') {
      risk = Math.min(risk, Math.max(base, 0.5 * Math.max(0, runningPl)));
    }
    const toTargetRisk = (targetUsd - runningPl) / s.reward;
    const toLimitRisk = limitUsd + runningPl;
    risk = Math.min(risk, toTargetRisk, toLimitRisk);
    return r2(Math.max(0, risk));
  }

  function calcLot(riskUsd, stopUsd) {
    if (!(riskUsd > 0 && stopUsd > 0)) return 0;
    return Math.max(0.01, Math.floor((riskUsd / (100 * stopUsd)) * 100 + 1e-9) / 100);
  }

  function evaluateDay(dayKey, entry, startBal, camps, actualVal, cfg, stopUsd, isToday, settings) {
    const s = clampSettings(settings);
    const target = entry.targetVal;
    const limit = cfg.maxLoss > 0 ? startBal * cfg.maxLoss / 100 : Infinity;
    let k = 0, pl = 0, followed = 0, checked = 0, counterfactual = 0, anyOff = false;
    const trades = [];

    (camps || []).forEach((c, idx) => {
      const real = num(c.realizedPl);
      const vol = num(c.volume);
      const plNow = Number.isFinite(real) ? real : 0;
      const stopped = pl >= target - 0.005 || pl <= -limit + 0.005;
      const ladderUsd = stopped ? 0 : calcLadderRisk(startBal, k, pl, target, limit, s);
      const ladderLot = calcLot(ladderUsd, stopUsd);
      const youUsd = (stopUsd > 0 && vol > 0) ? r2(vol * 100 * stopUsd) : NaN;
      const shrunk = !stopped && ladderUsd > 0 && Math.abs(ladderUsd - r2((target - pl) / s.reward)) < 0.02 && (startBal * (s.start + k * s.step) / 100) > ladderUsd + 0.05;

      let check = 'na';
      let overUsd = 0;
      let scaledPl = plNow;

      if (stopped) {
        check = 'after';
        scaledPl = 0;
        anyOff = true;
        if (stopUsd > 0 && vol > 0) checked++;
      } else if (stopUsd > 0 && vol > 0 && ladderLot > 0) {
        checked++;
        if (vol <= ladderLot * (1 + s.tol / 100) + 0.0051) {
          check = vol < ladderLot - 0.0051 ? 'below' : 'on';
          followed++;
        } else {
          check = 'above';
          anyOff = true;
          overUsd = r2(Math.max(0, youUsd - ladderUsd));
          scaledPl = plNow * (ladderLot / vol);
        }
      }

      counterfactual += scaledPl;
      pl = r2(pl + plNow);
      trades.push({
        idx: idx + 1,
        id: c.id,
        dir: c.direction || '—',
        vol,
        ladderLot,
        ladderUsd,
        youUsd,
        pl: plNow,
        run: pl,
        check,
        overUsd,
        shrunk
      });
      k = nextRung(k, plNow > 0, s);
    });

    let status = 'none';
    if (actualVal !== null) {
      if (actualVal >= target - 0.005) status = 'target';
      else if (actualVal <= -limit + 0.005) status = 'limit';
      else status = isToday ? 'run' : 'stopped';
    } else if (isToday) {
      status = 'run';
    }

    return {
      key: dayKey,
      start: startBal,
      target,
      limit,
      actual: actualVal,
      gap: actualVal === null ? null : r2(actualVal - target),
      trades,
      followed,
      checked,
      counterfactual: r2(counterfactual),
      anyOff,
      status,
      k,
      pl,
      isToday,
      planBase: entry.base,
      planEnd: entry.base + entry.targetVal
    };
  }

  // Part C: Five deterministic example day scenarios (% of starting balance, 1:2 R:R, +3% target, -2% loss limit)
  function buildExampleScenarios(settings) {
    const s = clampSettings(settings);
    const runSeq = (outcomes) => {
      let k = 0, cum = 0;
      const out = [];
      for (let i = 0; i < outcomes.length; i++) {
        if (cum >= 3.0 - 1e-6 || cum <= -2.0 + 1e-6) break;
        const rawPct = Math.min(s.start + k * s.step, s.max);
        let risk = rawPct;
        if (s.rule === 'house') risk = Math.min(risk, Math.max(s.start, 0.5 * Math.max(0, cum)));
        const toTarget = (3.0 - cum) / s.reward;
        const toLimit = 2.0 + cum;
        const shrunk = toTarget < risk - 1e-6 && toTarget <= toLimit;
        risk = r2(Math.max(0, Math.min(risk, toTarget, toLimit)));
        if (risk <= 0) break;
        const isWin = outcomes[i] === 'W';
        const pnl = r2(isWin ? risk * s.reward : -risk);
        cum = r2(cum + pnl);
        out.push({ risk, pnl, cum, shrunk });
        k = nextRung(k, isWin, s);
      }
      return { trades: out, end: cum };
    };

    const s1 = runSeq(['W', 'W', 'W', 'W', 'W', 'W']);
    const s2 = runSeq(['W', 'L', 'W', 'W', 'L', 'W', 'W', 'W', 'W']);
    const s3 = runSeq(['L', 'W', 'L', 'W', 'W', 'L', 'W', 'L', 'W']);
    const s4 = runSeq(['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L']);
    const s5 = runSeq(['W', 'W', 'W', 'L', 'L', 'L', 'L', 'L']);

    return [
      { id: 'four-wins', name: '1. Four Wins to Target', short: 'Clean streak; final trade shrinks to land on +3%.', data: s1, status: s1.end >= 2.99 ? 'Target' : 'Ended', cls: 'win' },
      { id: 'mixed', name: '2. Mixed Day', short: 'Losses step risk down; wins rebuild to target.', data: s2, status: s2.end >= 2.99 ? 'Target' : 'Ended', cls: s2.end >= 0 ? 'win' : 'loss' },
      { id: 'slow-grind', name: '3. Slow Grind', short: 'Alternating W/L; stops early with modest profit.', data: s3, status: 'Stopped early', cls: s3.end >= 0 ? 'gold' : 'loss' },
      { id: 'bad-day', name: '4. Bad Day (-2% Cap)', short: 'Ladder keeps risk small; cut off cleanly at -2%.', data: s4, status: 'Loss limit', cls: 'loss' },
      { id: 'gave-back', name: '5. Gave It Back', short: 'Up early, then losses—stepping down protects gains.', data: s5, status: 'Stopped early', cls: s5.end >= 0 ? 'gold' : 'loss' }
    ];
  }

  const ENGINE = { clampSettings, maxRung, nextRung, calcLadderRisk, calcLot, evaluateDay, buildExampleScenarios };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ENGINE;
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  /* ---------- Browser UI (Direction 2: Chart-Led) ---------- */
  function isRtl() {
    try { return (document.getElementById('htmlRoot') || document.documentElement).getAttribute('dir') === 'rtl'; } catch (_) { return false; }
  }
  const iso = v => (isRtl() ? '\u2066' + v + '\u2069' : v);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtUsd = (v, signed) => {
    const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return iso((v < 0 ? '-' : (signed && v > 0 ? '+' : '')) + '$' + abs);
  };
  const fmtDay = key => {
    const d = new Date(key + 'T00:00:00');
    return isNaN(d.getTime()) ? key : d.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
  };

  function loadSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return clampSettings(raw);
    } catch (_) {
      return clampSettings(DEF);
    }
  }
  function saveSettings(s) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch (_) {}
  }

  let S = loadSettings();
  let selectedDayKey = null;
  let selectedScenId = 'four-wins';
  let activeRootId = 'amgRoot';

  /* ---------- Reading Ledger XAU Read-Only Data ---------- */
  function readCompCfg() {
    let c = null;
    try { if (typeof lxCompCfg === 'function') c = lxCompCfg(); } catch (_) {}
    if (!c) { try { c = JSON.parse(localStorage.getItem('ledger_xau_compound_v1') || '{}'); } catch (_) { c = {}; } }
    return Object.assign({ capital: 5000, rate: 3, maxLoss: 2, risk: 1, unit: 0.03, stop: 0 }, c || {});
  }
  function readUsualStop(cfg) {
    try { if (typeof lxToday === 'function') { const t0 = lxToday(); if (t0 && t0.stop > 0) return t0.stop; } } catch (_) {}
    if (cfg.stop > 0) return cfg.stop;
    const unit = cfg.unit > 0 ? cfg.unit : 0;
    return unit > 0 ? ((cfg.capital || 0) * (cfg.risk || 0) / 100) / (unit * 100) : 0;
  }
  function readTodayKey() {
    try { return getNYDateTimeParts().dateStr; } catch (_) {
      const d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
  }
  function readCampsByDay() {
    const out = {};
    let list = [];
    try { list = (typeof mtAnVisibleCampaigns === 'function' ? mtAnVisibleCampaigns() : []) || []; } catch (_) {}
    list.forEach(c => {
      let k = null;
      try { k = mtAnDayKey(c); } catch (_) {}
      if (!k) return;
      (out[k] = out[k] || []).push(c);
    });
    const tm = c => { try { const v = mtAnTime(c.openTime || c.closeTime); return Number.isFinite(v) ? v : 0; } catch (_) { return 0; } };
    Object.keys(out).forEach(k => out[k].sort((a, b) => tm(a) - tm(b)));
    return out;
  }

  function isDone(d) {
    return d.actual !== null && (!d.isToday || d.status === 'target' || d.status === 'limit');
  }

  function buildModel() {
    S = clampSettings(S);
    let chain = {};
    try { chain = typeof computeChain === 'function' ? computeChain() : {}; } catch (_) { chain = {}; }
    const keys = Object.keys(chain).filter(k => k.indexOf('__') !== 0).sort();
    const cfg = readCompCfg();
    const stop = readUsualStop(cfg);
    const today = readTodayKey();
    const byDay = readCampsByDay();

    let bal = Number(typeof accountSize !== 'undefined' ? accountSize : 0) > 0 ? Number(accountSize) : (cfg.capital || 0);
    const startBal0 = bal;
    const days = [], future = [], allTrades = [];

    keys.forEach(key => {
      const entry = chain[key];
      if (key > today) {
        if (future.length < FUTURE_DAYS) future.push({ key, planEnd: entry.base + entry.targetVal, target: entry.targetVal });
        return;
      }
      const camps = byDay[key] || [];
      let actual = null;
      try {
        const cd = (typeof calendarData === 'object' && calendarData) ? calendarData[key] : null;
        if (cd && cd.pnl !== undefined && cd.pnl !== null && cd.pnl !== '' && Number.isFinite(Number(cd.pnl))) {
          actual = Number(cd.pnl);
        }
      } catch (_) {}
      if (actual === null && camps.length) {
        actual = r2(camps.reduce((a, c) => a + (Number.isFinite(num(c.realizedPl)) ? num(c.realizedPl) : 0), 0));
      }
      const d = evaluateDay(key, entry, bal, camps, actual, cfg, stop, key === today, S);
      d.actualEnd = r2(bal + (actual === null ? 0 : actual));
      if (actual !== null) bal = d.actualEnd;
      days.push(d);
      d.trades.forEach(tr => allTrades.push({ day: key, check: tr.check, id: tr.id }));
    });

    const planStart = keys.length ? chain[keys[0]].base : startBal0;
    const done = days.filter(isDone);
    const lastDay = days.length ? days[days.length - 1] : null;
    const planBal = lastDay ? lastDay.planEnd : planStart;
    const actualBal = lastDay ? lastDay.actualEnd : bal;
    const gap = r2(actualBal - planBal);
    const targetDays = done.filter(d => d.status === 'target').length;
    const followedTotal = days.reduce((a, d) => a + d.followed, 0);
    const checkedTotal = days.reduce((a, d) => a + d.checked, 0);

    return { cfg, stop, today, keys, days, future, allTrades, startBal0, planStart, planBal, actualBal, gap, targetDays, doneCount: done.length, followedTotal, checkedTotal };
  }

  function computeNextTrade(m) {
    const d = m.days.length ? m.days[m.days.length - 1] : null;
    if (!d || !d.isToday) return { none: true };
    if (d.pl >= d.target - 0.005) return { stopped: 'target', d };
    if (d.pl <= -d.limit + 0.005) return { stopped: 'limit', d };
    const risk = calcLadderRisk(d.start, d.k, d.pl, d.target, d.limit, S);
    const pct = d.start > 0 ? (risk / d.start * 100) : 0;
    const lot = calcLot(risk, m.stop);
    const toTarget = r2(Math.max(0, d.target - d.pl));
    const lossFree = Number.isFinite(d.limit) ? r2(Math.max(0, d.limit + d.pl)) : Infinity;
    return { d, rung: d.k + 1, risk, pct, lot, toTarget, lossFree };
  }

  function summary() {
    let m;
    try { m = buildModel(); } catch (_) { return null; }
    if (!m || !m.keys.length) return null;
    const nt = computeNextTrade(m);
    const last10 = m.allTrades.slice(-10);
    const fol = last10.filter(x => x.check === 'on' || x.check === 'below').length;
    const chk = last10.filter(x => x.check !== 'na').length;
    const disciplineDelta = r2(m.days.reduce((acc, d) => acc + (d.trades.length ? (d.pl - d.counterfactual) : 0), 0));
    const overCount = m.allTrades.filter(x => x.check === 'above' || x.check === 'after').length;
    return {
      next: nt,
      last10,
      fol,
      chk,
      record: { done: m.doneCount, total: m.days.length, hit: m.targetDays, gap: m.gap },
      disciplineDelta,
      overCount,
      reward: S.reward,
      startPct: S.start,
      maxLossPct: m.cfg.maxLoss,
      stop: m.stop
    };
  }

  /* ---------- SVG Builders ---------- */
  function buildPlanChartSvg(m) {
    const ptsPlan = [{ x: 'Start', v: m.planStart }];
    const ptsActual = [{ x: 'Start', v: m.startBal0 }];
    m.days.forEach((d, i) => {
      ptsPlan.push({ x: 'D' + (i + 1), v: d.planEnd });
      ptsActual.push({ x: 'D' + (i + 1) + (d.isToday ? '*' : ''), v: d.actualEnd });
    });
    m.future.forEach((f, i) => {
      ptsPlan.push({ x: '+' + (i + 1), v: f.planEnd });
    });

    if (ptsPlan.length < 2) {
      return '<div class="muted" style="padding:32px 0; text-align:center; font-size:12px;">Chart appears once your Calendar &amp; Plan has a start day.</div>';
    }

    const w = 620, h = 215;
    const pad = { l: 58, r: 20, t: 14, b: 26 };
    const allV = ptsPlan.map(p => p.v).concat(ptsActual.map(p => p.v));
    const rawMin = Math.min.apply(null, allV);
    const rawMax = Math.max.apply(null, allV);
    const span = Math.max(50, rawMax - rawMin);
    const minV = rawMin - span * 0.12;
    const maxV = rawMax + span * 0.12;

    const xPos = i => pad.l + (i / Math.max(1, ptsPlan.length - 1)) * (w - pad.l - pad.r);
    const yPos = v => pad.t + (1 - (v - minV) / (maxV - minV)) * (h - pad.t - pad.b);

    const planD = ptsPlan.map((p, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(p.v).toFixed(1)}`).join(' ');
    const actualD = ptsActual.map((p, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(p.v).toFixed(1)}`).join(' ');

    const overlapLen = ptsActual.length;
    const gapPoly = ptsPlan.slice(0, overlapLen).map((p, i) => `${xPos(i).toFixed(1)},${yPos(p.v).toFixed(1)}`)
      .concat(ptsActual.slice().reverse().map((p, i) => `${xPos(overlapLen - 1 - i).toFixed(1)},${yPos(p.v).toFixed(1)}`))
      .join(' ');

    const ticks = [0, 0.33, 0.66, 1].map(f => minV + f * (maxV - minV));
    const grid = ticks.map(v => `
      <line x1="${pad.l}" y1="${yPos(v).toFixed(1)}" x2="${w - pad.r}" y2="${yPos(v).toFixed(1)}" class="amg-grid-ln"/>
      <text x="${pad.l - 7}" y="${(yPos(v) + 3).toFixed(1)}" text-anchor="end" class="amg-axis-tx">$${Math.round(v).toLocaleString('en-US')}</text>
    `).join('');

    const stepLbl = Math.max(1, Math.ceil(ptsPlan.length / 10));
    const xLbls = ptsPlan.map((p, i) => (i % stepLbl === 0 || i === ptsPlan.length - 1)
      ? `<text x="${xPos(i).toFixed(1)}" y="${h - 6}" text-anchor="middle" class="amg-axis-tx">${esc(p.x)}</text>`
      : '').join('');

    const dots = ptsActual.map((p, i) => `
      <circle cx="${xPos(i).toFixed(1)}" cy="${yPos(ptsPlan[i].v).toFixed(1)}" r="2.8" fill="var(--gold)"/>
      <circle cx="${xPos(i).toFixed(1)}" cy="${yPos(p.v).toFixed(1)}" r="3.6" fill="var(--lx-card-bg)" stroke="var(--win)" stroke-width="2"/>
    `).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="amg-svg">
      ${grid}
      <polygon points="${gapPoly}" fill="var(--loss)" opacity="0.09"/>
      <path d="${planD}" fill="none" stroke="var(--gold)" stroke-width="2" stroke-dasharray="6 4"/>
      <path d="${actualD}" fill="none" stroke="var(--win)" stroke-width="2.4"/>
      ${dots}
      ${xLbls}
    </svg>`;
  }

  function buildScenarioSvg(scen, w, h, detailed) {
    const pad = detailed ? { l: 42, r: 14, t: 14, b: 26 } : { l: 26, r: 6, t: 8, b: 14 };
    const innerW = w - pad.l - pad.r;
    const lineH = (h - pad.t - pad.b) * 0.67;
    const barTop = pad.t + lineH + 7;
    const barH = (h - pad.t - pad.b) * 0.25;

    const minY = -2.3, maxY = 3.4;
    const pts = [{ cum: 0 }].concat(scen.data.trades);
    const xPos = i => pad.l + (i / Math.max(1, pts.length - 1)) * innerW;
    const yPos = v => pad.t + (1 - (v - minY) / (maxY - minY)) * lineH;

    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(p.cum).toFixed(1)}`).join(' ');
    const barW = Math.min(18, Math.max(5, (innerW / Math.max(1, scen.data.trades.length)) * 0.46));

    const maxRisk = Math.max(0.8, ...scen.data.trades.map(t => t.risk));
    const bars = scen.data.trades.map((t, i) => {
      const cx = xPos(i + 1);
      const bh = Math.max(3, (t.risk / maxRisk) * barH);
      return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${(barTop + barH - bh).toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${t.shrunk ? 'var(--win)' : 'var(--gold)'}" opacity="${t.shrunk ? '0.7' : '0.55'}"/>`
        + (detailed ? `<text x="${cx.toFixed(1)}" y="${h - 5}" text-anchor="middle" class="amg-axis-tx">T${i + 1}</text>` : '');
    }).join('');

    const dots = pts.slice(1).map((p, i) => `<circle cx="${xPos(i + 1).toFixed(1)}" cy="${yPos(p.cum).toFixed(1)}" r="${detailed ? 3.5 : 2.3}" fill="${p.pnl >= 0 ? 'var(--win)' : 'var(--loss)'}"/>`).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="amg-svg">
      <line x1="${pad.l}" y1="${yPos(3).toFixed(1)}" x2="${w - pad.r}" y2="${yPos(3).toFixed(1)}" stroke="var(--win)" stroke-width="1" stroke-dasharray="4 3" opacity="0.8"/>
      <text x="${pad.l - 4}" y="${(yPos(3) + 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="var(--win)" class="amg-mono">+3%</text>
      <line x1="${pad.l}" y1="${yPos(0).toFixed(1)}" x2="${w - pad.r}" y2="${yPos(0).toFixed(1)}" class="amg-grid-ln"/>
      <line x1="${pad.l}" y1="${yPos(-2).toFixed(1)}" x2="${w - pad.r}" y2="${yPos(-2).toFixed(1)}" stroke="var(--loss)" stroke-width="1" stroke-dasharray="4 3" opacity="0.8"/>
      <text x="${pad.l - 4}" y="${(yPos(-2) + 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="var(--loss)" class="amg-mono">-2%</text>
      <path d="${pathD}" fill="none" stroke="var(--ink)" stroke-width="${detailed ? 2.1 : 1.6}"/>
      ${dots}
      <line x1="${pad.l}" y1="${(barTop + barH).toFixed(1)}" x2="${w - pad.r}" y2="${(barTop + barH).toFixed(1)}" class="amg-grid-ln"/>
      ${bars}
    </svg>`;
  }

  /* ---------- Render Main Tab ---------- */
  function statusBadge(st) {
    const map = {
      target: ['Target', 'win'],
      limit: ['Loss limit', 'loss'],
      stopped: ['Stopped early', 'gold'],
      run: ['Running', 'info'],
      none: ['No trades', '']
    };
    const p = map[st] || ['—', ''];
    return `<span class="amg-badge ${p[1]}">${esc(p[0])}</span>`;
  }

  function render(containerId) {
    activeRootId = containerId || activeRootId || 'amgRoot';
    const host = document.getElementById(activeRootId);
    if (!host) return;

    const m = buildModel();
    const scenarios = buildExampleScenarios(S);

    if (!m.keys.length) {
      host.innerHTML = `<div class="amg-wrap">
        <div class="amg-card amg-empty">
          <h3>No compounding plan set up yet</h3>
          <p>AMG reads your daily Plan targets from Calendar &amp; Plan / Compound Simulator. Set a start day there first.</p>
          <button type="button" class="amg-btn pri" data-amg-act="open-plan">Open Calendar &amp; Plan</button>
        </div>
        ${renderScenariosCard(scenarios)}
      </div>`;
      bindEvents(host);
      return;
    }

    if (!selectedDayKey || !m.days.some(d => d.key === selectedDayKey)) {
      const withTrades = m.days.slice().reverse().find(d => d.trades.length > 0);
      selectedDayKey = withTrades ? withTrades.key : (m.days.length ? m.days[m.days.length - 1].key : null);
    }

    const selDay = m.days.find(d => d.key === selectedDayKey) || m.days[m.days.length - 1];
    const nt = computeNextTrade(m);

    // Next Trade Telemetry Card HTML
    let nextBody = '';
    if (nt.none) {
      nextBody = `<div class="muted" style="padding:18px 0; font-size:12.5px;">No plan day scheduled for today, so no active ladder rung.</div>`;
    } else if (nt.stopped) {
      const isT = nt.stopped === 'target';
      nextBody = `
        <div class="amg-next-main">
          <div class="amg-next-pct ${isT ? 'pos' : 'neg'}">${isT ? 'Target Reached' : 'Loss Limit Hit'}</div>
          <div class="amg-next-lot">${isT ? 'Stop trading for today — Plan target completed.' : 'Daily max loss reached. Stop trading for today.'}</div>
        </div>
        <div class="amg-next-grid">
          <div class="amg-kpi"><div class="amg-kpi-k">Today Actual</div><div class="amg-kpi-v amg-mono ${nt.d.pl >= 0 ? 'pos' : 'neg'}">${esc(fmtUsd(nt.d.pl, true))}</div></div>
          <div class="amg-kpi"><div class="amg-kpi-k">Today Plan</div><div class="amg-kpi-v amg-mono gold">${esc(fmtUsd(nt.d.target))}</div></div>
        </div>`;
    } else {
      const pctProg = nt.d.target > 0 ? Math.max(0, Math.min(100, (nt.d.pl / nt.d.target) * 100)) : 0;
      const lotStr = nt.lot > 0
        ? `${nt.lot.toFixed(2)} lot at a $${m.stop.toFixed(2)} stop · 1:${S.reward} target = ${fmtUsd(nt.risk * S.reward, true)}`
        : 'Set Usual stop in Compound Simulator to see exact lot size.';
      nextBody = `
        <div class="amg-next-main">
          <div class="amg-kpi-k">Allowed Risk (Rung ${nt.rung})</div>
          <div class="amg-next-nums">
            <span class="amg-next-pct amg-mono">${nt.pct.toFixed(2).replace(/0$/, '')}%</span>
            <span class="amg-next-usd amg-mono">${esc(fmtUsd(nt.risk))}</span>
          </div>
          <div class="amg-next-lot amg-mono">${esc(lotStr)}</div>
        </div>
        <div>
          <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:5px;">
            <span class="muted">Today's progress to ${esc(fmtUsd(nt.d.target))}</span>
            <span class="amg-mono ${nt.d.pl >= 0 ? 'pos' : 'neg'}" style="font-weight:700;">${esc(fmtUsd(nt.d.pl, true))} (${Math.round(pctProg)}%)</span>
          </div>
          <div class="amg-bar-track"><div class="amg-bar-fill" style="width:${pctProg.toFixed(1)}%"></div></div>
        </div>
        <div class="amg-next-grid">
          <div class="amg-kpi"><div class="amg-kpi-k">Remaining to Target</div><div class="amg-kpi-v amg-mono gold">${esc(fmtUsd(nt.toTarget))}</div></div>
          <div class="amg-kpi"><div class="amg-kpi-k">Loss Limit Free</div><div class="amg-kpi-v amg-mono">${Number.isFinite(nt.lossFree) ? esc(fmtUsd(nt.lossFree)) : '—'}</div></div>
        </div>`;
    }

    // Days Table Rows
    const dayRows = m.days.map((d, idx) => `
      <tr class="amg-row ${selDay && d.key === selDay.key ? 'sel' : ''}" data-amg-day="${esc(d.key)}">
        <td><strong>D${idx + 1}</strong> <span class="muted">${esc(fmtDay(d.key))}${d.isToday ? ' (today)' : ''}</span></td>
        <td class="num">${esc(fmtUsd(d.start))}</td>
        <td class="num gold">${esc(fmtUsd(d.target))}</td>
        <td class="num ${d.actual === null ? 'muted' : (d.actual >= 0 ? 'pos' : 'neg')}">${d.actual === null ? '—' : esc(fmtUsd(d.actual, true))}</td>
        <td class="num ${d.gap === null ? 'muted' : (d.gap >= 0 ? 'pos' : 'neg')}">${d.gap === null ? '—' : esc(fmtUsd(d.gap, true))}</td>
        <td class="amg-mono">${d.checked ? `${d.followed} of ${d.checked}` : '—'}</td>
        <td>${statusBadge(d.status)}</td>
      </tr>
    `).join('');

    // Selected Day Ladder Audit
    let detailHtml = '<div class="muted" style="padding:18px 0; font-size:12px;">No MT5 trades recorded on this day.</div>';
    let detailNote = 'A missed or quiet day never raises the next day\'s target or risk.';
    if (selDay && selDay.trades.length) {
      detailHtml = selDay.trades.map(tr => {
        let chkBadge = '<span class="amg-badge">No check</span>';
        if (tr.check === 'on') chkBadge = '<span class="amg-badge win">On ladder</span>';
        else if (tr.check === 'below') chkBadge = '<span class="amg-badge win">Below ladder</span>';
        else if (tr.check === 'above') chkBadge = `<span class="amg-badge loss">Above by ${esc(fmtUsd(tr.overUsd))}</span>`;
        else if (tr.check === 'after') chkBadge = '<span class="amg-badge loss">After day stop</span>';
        const breach = tr.check === 'above' || tr.check === 'after';
        return `<div class="amg-audit-row ${breach ? 'breach' : ''}">
          <span class="amg-mono muted" style="font-weight:700;">T${tr.idx}</span>
          <span><span class="muted">Ladder says</span> <strong class="amg-mono">${esc(fmtUsd(tr.ladderUsd))}</strong>${tr.shrunk ? ' <span class="amg-badge gold" style="font-size:9px; padding:1px 5px;">shrunk</span>' : ''}</span>
          <span><span class="muted">You took</span> <strong class="amg-mono">${Number.isFinite(tr.youUsd) ? esc(fmtUsd(tr.youUsd)) : (tr.vol + ' lot')}</strong></span>
          <span class="num ${tr.pl >= 0 ? 'pos' : 'neg'}" style="font-weight:700;">${esc(fmtUsd(tr.pl, true))}</span>
          <span>${chkBadge}</span>
        </div>`;
      }).join('');
      detailNote = selDay.anyOff
        ? `Ladder-size day would have been about ${fmtUsd(selDay.counterfactual, true)} instead of ${fmtUsd(selDay.pl, true)}.`
        : 'Every trade on this day stayed on or below the ladder.';
    }

    const rewardOpts = [1, 1.5, 2, 2.5, 3, 4].map(v => `<option value="${v}"${Math.abs(S.reward - v) < 0.01 ? ' selected' : ''}>1 : ${v}</option>`).join('');
    const ruleOpts = [
      ['one', '1 step down (default)'],
      ['reset', 'Back to start'],
      ['two', '2 steps down'],
      ['house', 'House money (≤50% profit)']
    ].map(([val, lbl]) => `<option value="${val}"${S.rule === val ? ' selected' : ''}>${esc(lbl)}</option>`).join('');

    host.innerHTML = `<div class="amg-wrap">
      <!-- HERO ROW: Chart (Left) + Next Trade Telemetry (Right) -->
      <div class="amg-hero">
        <div class="amg-card" style="display:flex; flex-direction:column; justify-content:space-between;">
          <div>
            <div class="amg-hd">
              <h3 class="amg-hd-title">Compounding Trajectory — Plan vs. Actual</h3>
              <div class="amg-leg">
                <span><i class="plan"></i>Plan (${esc(fmtUsd(m.planBal))})</span>
                <span><i class="actual"></i>Actual (${esc(fmtUsd(m.actualBal))})</span>
              </div>
            </div>
            <div class="amg-kpis">
              <div class="amg-kpi"><div class="amg-kpi-k">Plan Balance</div><div class="amg-kpi-v amg-mono gold">${esc(fmtUsd(m.planBal))}</div></div>
              <div class="amg-kpi"><div class="amg-kpi-k">Actual Balance</div><div class="amg-kpi-v amg-mono">${esc(fmtUsd(m.actualBal))}</div></div>
              <div class="amg-kpi"><div class="amg-kpi-k">Gap</div><div class="amg-kpi-v amg-mono ${m.gap >= 0 ? 'pos' : 'neg'}">${esc(fmtUsd(m.gap, true))}</div></div>
              <div class="amg-kpi"><div class="amg-kpi-k">Target Days</div><div class="amg-kpi-v amg-mono">${m.targetDays} / ${m.doneCount || m.days.length}</div></div>
              <div class="amg-kpi"><div class="amg-kpi-k">Ladder Followed</div><div class="amg-kpi-v amg-mono">${m.checkedTotal ? `${m.followedTotal} / ${m.checkedTotal}` : '—'}</div></div>
            </div>
          </div>
          <div class="amg-chart-box">${buildPlanChartSvg(m)}</div>
        </div>

        <div class="amg-card amg-card-accent amg-next-card">
          <div>
            <div class="amg-hd">
              <h3 class="amg-hd-title">Next Trade · Live Rung</h3>
              ${nt.d ? statusBadge(nt.d.status) : '<span class="amg-badge">Standby</span>'}
            </div>
            ${nextBody}
          </div>
          <div class="amg-next-foot">
            Final winning trade shrinks automatically so a 1:${S.reward} win lands cleanly on the daily Plan target. A missed day never raises the next target.
          </div>
        </div>
      </div>

      <!-- SETTINGS BAR -->
      <div class="amg-settings">
        <div class="amg-set-item"><label>Capital</label><span class="amg-set-ro amg-mono">${esc(fmtUsd(m.startBal0))}</span></div>
        <div class="amg-set-item">
          <label>Daily %</label>
          <span class="amg-set-ro amg-mono gold">${Number(m.cfg.rate).toFixed(1).replace(/\.0$/, '')}%</span>
          <button type="button" class="amg-btn" data-amg-act="open-plan">Edit in Compound Simulator</button>
        </div>
        <div class="amg-set-item"><label>Start %</label><input type="number" step="0.05" min="0.05" max="5" value="${S.start}" data-amg-set="start"></div>
        <div class="amg-set-item"><label>Step %</label><input type="number" step="0.05" min="0" max="2" value="${S.step}" data-amg-set="step"></div>
        <div class="amg-set-item"><label>Max %</label><input type="number" step="0.1" min="0.1" max="10" value="${S.max}" data-amg-set="max"></div>
        <div class="amg-set-item"><label>Loss Rule</label><select data-amg-set="rule">${ruleOpts}</select></div>
        <div class="amg-set-item"><label>Reward</label><select data-amg-set="reward" class="amg-mono">${rewardOpts}</select></div>
      </div>

      <!-- BOTTOM SPLIT: Days Table + Selected Day Ladder Check -->
      <div class="amg-bottom">
        <div class="amg-card" style="padding:14px 0 6px;">
          <div class="amg-hd" style="padding:0 16px;">
            <h3 class="amg-hd-title">Days Breakdown</h3>
            <span class="muted" style="font-size:11px;">Click a day to inspect trades</span>
          </div>
          <div class="amg-tblwrap">
            <table class="amg-tbl">
              <thead>
                <tr>
                  <th>Day</th>
                  <th class="num">Start</th>
                  <th class="num">Plan</th>
                  <th class="num">Actual</th>
                  <th class="num">Gap</th>
                  <th>Ladder</th>
                  <th>Ended</th>
                </tr>
              </thead>
              <tbody>${dayRows}</tbody>
            </table>
          </div>
        </div>

        <div class="amg-card">
          <div class="amg-hd">
            <h3 class="amg-hd-title">${selDay ? `${esc(fmtDay(selDay.key))} — Ladder Check` : 'Ladder Check'}</h3>
            ${selDay && selDay.checked ? `<span class="amg-badge ${selDay.followed === selDay.checked ? 'win' : 'loss'}">${selDay.followed} of ${selDay.checked} on ladder</span>` : ''}
          </div>
          <div class="amg-audit-list">${detailHtml}</div>
          <div class="amg-audit-note">${esc(detailNote)}</div>
        </div>
      </div>

      <!-- PART C: ONE EXAMPLE DAY SHOWN FIVE WAYS -->
      ${renderScenariosCard(scenarios)}
    </div>`;

    bindEvents(host);
  }

  function renderScenariosCard(scenarios) {
    const active = scenarios.find(x => x.id === selectedScenId) || scenarios[0];
    const cards = scenarios.map(sc => `
      <div class="amg-scen-card ${sc.id === active.id ? 'active' : ''}" data-amg-scen="${esc(sc.id)}">
        <div class="amg-scen-head">
          <span class="amg-scen-name">${esc(sc.name)}</span>
          <span class="amg-mono ${sc.data.end >= 0 ? 'pos' : 'neg'}" style="font-size:11.5px; font-weight:700;">${sc.data.end >= 0 ? '+' : ''}${sc.data.end.toFixed(2)}%</span>
        </div>
        <div class="amg-scen-sub">${esc(sc.short)}</div>
        ${buildScenarioSvg(sc, 210, 118, false)}
      </div>
    `).join('');

    const rows = active.data.trades.map((tr, i) => `
      <tr>
        <td class="amg-mono muted">T${i + 1}${tr.shrunk ? ' <span class="amg-badge gold" style="font-size:9px; padding:0 4px;">shrunk</span>' : ''}</td>
        <td class="num gold">${tr.risk.toFixed(2)}%</td>
        <td class="num ${tr.pnl >= 0 ? 'pos' : 'neg'}">${tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)}%</td>
        <td class="num" style="font-weight:700;">${tr.cum >= 0 ? '+' : ''}${tr.cum.toFixed(2)}%</td>
      </tr>
    `).join('');

    return `<div class="amg-card">
      <div class="amg-hd">
        <h3 class="amg-hd-title">One Example Day Shown Five Ways (Current Ladder Rules)</h3>
        <span class="muted" style="font-size:11px;">+3% target · -2% loss limit · risk per trade shown as bars</span>
      </div>
      <div class="amg-scen-grid">${cards}</div>
      <div class="amg-scen-focus">
        <div>
          <div class="amg-hd">
            <h3 class="amg-hd-title">${esc(active.name)} — Trade Path</h3>
            <span class="amg-badge ${active.cls}">${active.data.end >= 0 ? '+' : ''}${active.data.end.toFixed(2)}% · ${esc(active.status)}</span>
          </div>
          ${buildScenarioSvg(active, 520, 195, true)}
        </div>
        <div class="amg-tblwrap" style="max-height:220px;">
          <table class="amg-tbl">
            <thead><tr><th>#</th><th class="num">Risk %</th><th class="num">Result</th><th class="num">Running</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </div>`;
  }

  function bindEvents(host) {
    host.querySelectorAll('[data-amg-day]').forEach(tr => {
      tr.addEventListener('click', () => {
        selectedDayKey = tr.getAttribute('data-amg-day');
        render(activeRootId);
      });
    });
    host.querySelectorAll('[data-amg-scen]').forEach(card => {
      card.addEventListener('click', () => {
        selectedScenId = card.getAttribute('data-amg-scen');
        render(activeRootId);
      });
    });
    host.querySelectorAll('[data-amg-set]').forEach(inp => {
      inp.addEventListener('change', () => {
        const k = inp.getAttribute('data-amg-set');
        S[k] = k === 'rule' ? inp.value : Number(inp.value);
        S = clampSettings(S);
        saveSettings(S);
        render(activeRootId);
      });
    });
    host.querySelectorAll('[data-amg-act="open-plan"]').forEach(btn => {
      btn.addEventListener('click', () => {
        try { if (typeof window.activateTab === 'function') window.activateTab('calendar'); } catch (_) {}
      });
    });
  }

  root.LedgerAMG = Object.assign({ render, summary }, ENGINE);
})(typeof window !== 'undefined' ? window : globalThis);
