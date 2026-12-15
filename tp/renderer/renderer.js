// MT5 TP Manager - compact UI (one card per symbol + direction)
const $ = (id) => document.getElementById(id);

const state = {
  connected: false,
  connecting: false,
  account: null,
  positions: [],
  exempt: new Set(),
  open: null,             // key of the expanded card, e.g. "EURUSD|buy"
  target: {},             // key -> 'tp' | 'sl' — which level the card is setting
  // The three below are keyed by card AND target ("EURUSD|buy|sl"), so a price
  // typed for the stop is still there after a look at the target, and vice versa.
  mode: {},               // vkey -> 'price' | 'pips' | 'points' | 'clear'
  value: {},              // vkey -> input text
  note: {},               // vkey -> { text, cls }
  est: {},                // vkey -> { money, partial } — what the pending level is worth
  confirm: null,          // { key, sig, summary, items: Map }
  applying: null,         // { key, done, total }
  results: new Map(),     // ticket -> apply result
  pinned: true,
  // lock profit
  lock: { distPts: 2, stepPts: 5, trail: true, tooClose: '', hotkey: 'F20', hotkeyConfirm: false },
  armed: null,            // { until, timer } while the lock button waits for the second click
  limits: {},             // symbol -> { min_dist, point, digits, ... }
  trailing: new Set(),    // tickets whose SL is being trailed
  locking: null,          // { done, total } while a lock runs
};
let fetchingLimits = false;

const MODES = [
  ['price', 'Price'],
  ['points', 'Points'],
  ['clear', 'Remove'],
];
const PLACEHOLDER = {
  tp: { price: 'TP price', pips: 'Pips from entry', points: 'Points from entry' },
  sl: { price: 'SL price', pips: 'Pips from entry', points: 'Points from entry' },
};

let lastEngineError = '';
let pointerDown = false;
let pendingRender = false;

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtP = (v, d) => (v ? Number(v).toFixed(d) : '—');
// What the level is worth, signed, in the account's currency. The engine works
// it out through MT5 so the cross rate is right; this only paints it.
const fmtMoney = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2);
const moneyHtml = (v) => (typeof v === 'number'
  ? `<span class="${v >= 0 ? 'pos' : 'neg'}">${fmtMoney(v)}</span>` : '');
const fmtM = (v) => (v >= 0 ? '+' : '') + Number(v || 0).toFixed(2);
const sgn = (v) => (v >= 0 ? 'pos' : 'neg');
const keyOf = (p) => `${p.symbol}|${p.type}`;
const idOf = (key) => 'tp-' + key.replace(/[^A-Za-z0-9]/g, '_');
// Which level this card is working on, and the composite key its typing lives under.
const cur_ccy = () => (state.account && state.account.currency) || '';
const targetOf = (k) => (state.target[k] === 'sl' ? 'sl' : 'tp');
const vkey = (k, t) => `${k}|${t || targetOf(k)}`;
const TARGETS = [['tp', 'TP'], ['sl', 'SL']];
// 1 pip = 10 points for 5/3-digit forex and 2-digit gold (XAUUSD: 1 pip = 0.10). Same rule as the engine.
const pipSize = (digits) => Math.pow(10, -digits) * ([2, 3, 5].includes(digits) ? 10 : 1);
const parseNum = (s) => Number(String(s ?? '').trim().replace(',', '.'));

function log(msg, level = 'info') {
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const el = document.createElement('div');
  el.className = `log-line ${level}`;
  el.textContent = `${time}  ${msg}`;
  $('log').prepend(el);
  if (level !== 'debug') {
    $('lastLog').textContent = msg;
    $('lastLog').className = `last-log ${level}`;
  }
}

async function call(cmd, params = {}) {
  const res = await window.api.request(cmd, params);
  if (!res.ok) throw new Error(res.error || 'Unknown error');
  return res.data;
}

function groups() {
  const map = new Map();
  for (const p of state.positions) {
    const k = keyOf(p);
    if (!map.has(k)) map.set(k, { key: k, symbol: p.symbol, type: p.type, digits: p.digits, items: [] });
    map.get(k).items.push(p);
  }
  return [...map.values()].sort((a, b) => a.symbol.localeCompare(b.symbol) || a.type.localeCompare(b.type));
}

const groupByKey = (k) => groups().find((g) => g.key === k);
const included = (g) => g.items.filter((p) => !state.exempt.has(p.ticket));
const modeOf = (k) => {
  const v = state.mode[vkey(k)];
  return MODES.some(([m]) => m === v) ? v : 'price';
};

function levelSummary(g, field) {
  const label = field.toUpperCase();
  const inc = included(g);
  const vals = new Set((inc.length ? inc : g.items).map((p) => p[field]));
  if (vals.size === 1) {
    const v = [...vals][0];
    return v ? `${label} ${fmtP(v, g.digits)}` : `No ${label}`;
  }
  return `${label} mixed`;
}
const tpSummary = (g) => `${levelSummary(g, 'tp')} · ${levelSummary(g, 'sl')}`;

function sigOf(k) {
  const g = groupByKey(k);
  return JSON.stringify({ k, tgt: targetOf(k), m: modeOf(k), v: state.value[vkey(k)] || '',
                          t: g ? included(g).map((p) => p.ticket) : [] });
}

function saveExempt() {
  window.api.storeSet({ exempt: [...state.exempt] });
}

// ---------- rendering ----------
function render() {
  // keep focus/caret in the TP input across re-renders
  const ae = document.activeElement;
  const focusId = ae && ae.id && ae.id.startsWith('tp-') ? ae.id : null;
  const caret = focusId ? [ae.selectionStart, ae.selectionEnd] : null;

  renderHeader();
  if (state.confirm && state.confirm.sig !== sigOf(state.confirm.key)) state.confirm = null;

  const gs = state.connected ? groups() : [];
  $('cards').innerHTML = gs.map(renderCard).join('');
  $('empty').classList.toggle('hidden', gs.length > 0);
  $('emptyText').textContent = state.connected
    ? 'No open positions. New trades appear here automatically.'
    : state.connecting ? 'Connecting…' : 'Open MT5, log in, then connect.';
  $('btnEmptyConnect').classList.toggle('hidden', state.connected);
  $('btnEmptyConnect').disabled = state.connecting;

  if (focusId) {
    const el = $(focusId);
    if (el) { el.focus(); try { el.setSelectionRange(caret[0], caret[1]); } catch {} }
  }
}

function renderHeader() {
  const a = state.account;
  $('connDot').className = `dot ${state.connected ? 'on' : 'off'}`;
  // With the picker showing, it already carries the account number — repeating
  // it beside itself just eats the header, so only the server is left here.
  $('acctLine').textContent = state.connected && a ? `#${a.login} · ${a.server}` : 'Not connected';
  $('plLine').innerHTML = state.connected && a
    ? `<span class="${sgn(a.profit)}">${fmtM(a.profit)}</span> <span style="color:var(--muted);font-weight:400">${esc(a.currency)}</span>`
    : '';
  $('btnPin').classList.toggle('on', state.pinned);
  $('btnPin').title = state.pinned ? 'On top: click to release' : 'Keep window on top';
  $('btnConnect').textContent = state.connected ? 'Disconnect' : state.connecting ? 'Connecting…' : 'Connect';
  renderLock();
  $('btnConnect').disabled = state.connecting || !!state.applying;
}

function renderLock() {
  $('lockbar').classList.toggle('hidden', !state.connected);
  if (!state.connected) return;
  const prof = state.positions.filter((p) => p.profit > 0 && !state.exempt.has(p.ticket));
  const sum = prof.reduce((a, p) => a + p.profit, 0);
  const L = state.lock;
  const btn = $('btnLock');
  btn.classList.toggle('busy', !!state.locking);
  btn.classList.toggle('armed', !!state.armed && !state.locking);
  if (state.locking) {
    $('lockLabel').textContent = `LOCKING… ${state.locking.done}/${state.locking.total || '?'}`;
  } else if (state.armed) {
    const left = Math.max(1, Math.ceil((state.armed.until - Date.now()) / 1000));
    $('lockLabel').textContent = 'CLICK AGAIN TO LOCK';
    $('lockSub').textContent = `${prof.length} positions ${fmtM(sum)} · cancels in ${left} s · Esc to cancel`;
  } else {
    $('lockLabel').textContent = 'LOCK PROFIT';
  }
  if (!state.armed || state.locking) {
    $('lockSub').textContent = `${prof.length} in profit ${fmtM(sum)} · SL ${L.distPts} pts${L.trail ? ' · trail' : ''}${L.hotkey ? ` · ${L.hotkey}` : ''}`;
  }

  const tr = state.positions.filter((p) => state.trailing.has(p.ticket)).length;
  $('trailBar').classList.toggle('hidden', tr === 0);
  $('trailText').textContent = `Trailing ${tr} position${tr === 1 ? '' : 's'} · ${L.distPts} pts behind`;

  // ask once if the broker's minimum is bigger than our distance
  const ask = $('askBox');
  const tight = L.tooClose ? null : Object.values(state.limits).find((lim) =>
    state.positions.some((p) => p.symbol === lim.symbol) && lim.min_dist > L.distPts * lim.point + lim.point / 2);
  ask.classList.toggle('hidden', !tight);
  if (tight) {
    const minPts = Math.round(tight.min_dist / tight.point);
    if (ask.dataset.sig !== `${tight.symbol}|${minPts}|${L.distPts}`) {
      ask.dataset.sig = `${tight.symbol}|${minPts}|${L.distPts}`;
      ask.innerHTML = `<div>Your broker needs at least <b>${minPts} points</b> (${tight.min_dist.toFixed(tight.digits)}) between price and SL on ${esc(tight.symbol)}. Your lock distance is ${L.distPts} points. When you press Lock:</div>
        <div class="btns"><button class="ghost" data-choice="minimum">Use ${minPts} points</button><button class="ghost" data-choice="close">Close at market</button></div>`;
    }
  }
}

function renderCard(g) {
  const open = state.open === g.key;
  const pl = g.items.reduce((s, p) => s + p.profit, 0);
  const ex = g.items.length - included(g).length;
  const tr = g.items.filter((p) => state.trailing.has(p.ticket)).length;
  return `<div class="card ${open ? 'open' : ''}" data-key="${esc(g.key)}">
    <div class="card-head" data-action="toggle">
      <div class="ttl"><span class="sym">${esc(g.symbol)}</span><span class="side ${g.type}">${g.type}</span><span class="cnt">×${g.items.length}</span></div>
      <div class="gpl ${sgn(pl)}">${fmtM(pl)}</div>
      <div class="meta"><span>${tpSummary(g)}${ex ? ` · ${ex} exempt` : ''}${tr ? ` · <span class="trail-mark">trailing ${tr}</span>` : ''}</span><span class="chev">${open ? '▴' : '▾'}</span></div>
    </div>
    ${open ? renderBody(g) : ''}
  </div>`;
}

function renderBody(g) {
  const k = g.key;
  const tgt = targetOf(k);
  const LBL = tgt.toUpperCase();
  const vk = vkey(k, tgt);
  const mode = modeOf(k);
  const busy = state.applying && state.applying.key === k;
  const anyBusy = !!state.applying;
  const conf = state.confirm && state.confirm.key === k ? state.confirm : null;
  const inc = included(g);
  const cur = g.items[0].price_current;

  let middle = '';
  if (busy) {
    const pct = Math.round((state.applying.done / Math.max(1, state.applying.total)) * 100);
    middle = `<div class="note">Setting ${LBL}… ${state.applying.done}/${state.applying.total}</div>
      <div class="progress"><div style="width:${pct}%"></div></div>
      <button class="ghost" data-action="stop">Stop</button>`;
  } else if (conf) {
    const s = conf.summary;
    // A stop sits the other side of entry from a target, so the sign flips.
    const away = tgt === 'sl' ? (g.type === 'buy' ? '−' : '+') : (g.type === 'buy' ? '+' : '−');
    const what = mode === 'clear' ? `Remove ${LBL} from`
      : `Set ${LBL} ${mode === 'price' ? fmtP(parseNum(state.value[vk]), g.digits) : `entry ${away} ${state.value[vk]} ${mode}`} on`;
    const trailHit = tgt === 'sl' ? inc.filter((p) => state.trailing.has(p.ticket)).length : 0;
    middle = `<div class="confirm">
        <div>${what} <b>${s.ready}</b> position${s.ready === 1 ? '' : 's'}${s.unchanged ? ` · ${s.unchanged} already set` : ''}${s.invalid ? ` · <span class="st-warn">${s.invalid} invalid</span>` : ''}${g.items.length - inc.length ? ` · ${g.items.length - inc.length} exempt` : ''}</div>
        ${typeof conf.money === 'number'
          ? `<div class="est">If ${LBL} is hit: ${moneyHtml(conf.money)} ${esc(cur_ccy())}</div>` : ''}
        ${trailHit ? `<div class="st-warn">${trailHit} of these are being trailed — the trail will move the SL again.</div>` : ''}
        <div class="btns"><button class="ghost" data-action="cancel">Cancel</button><button class="primary" data-action="confirm">Confirm</button></div>
      </div>`;
  } else {
    const n = state.note[vk];
    let hint = `${inc.length} of ${g.items.length} will get the ${LBL}`;
    const v = parseNum(state.value[vk]);
    if ((mode === 'pips' || mode === 'points') && Number.isFinite(v) && v > 0) {
      const unit = mode === 'pips' ? pipSize(g.digits) : Math.pow(10, -g.digits);
      const dist = (v * unit).toFixed(g.digits);
      const away = tgt === 'sl' ? (g.type === 'buy' ? '−' : '+') : (g.type === 'buy' ? '+' : '−');
      hint = `${v} ${mode} = ${dist} → ${LBL} = entry ${away} ${dist} · ${inc.length} of ${g.items.length}`;
    }
    const est = state.est[vk];
    const estLine = est && typeof est.money === 'number'
      ? `<div class="est">If ${LBL} is hit: ${moneyHtml(est.money)} ${esc(cur_ccy())}${
          est.partial ? ' <span class="dim">· some positions could not be priced</span>' : ''}</div>`
      : '';
    middle = `<div class="note ${n ? n.cls : ''}">${n ? esc(n.text) : hint}</div>${estLine}`;
  }

  const rows = g.items.map((p) => {
    const exempt = state.exempt.has(p.ticket);
    let st = '';
    const r = state.results.get(p.ticket);
    // Before Set is pressed the rows are filled from the live estimate, so the
    // per-position figures appear as you type rather than only at the confirm.
    const liveEst = state.est[vkey(g.key)];
    const pv = conf ? conf.items.get(p.ticket) : (liveEst && liveEst.items ? liveEst.items.get(p.ticket) : null);
    if (!exempt && r) {
      const c = { ok: 'st-ok', locked: 'st-ok', closed: 'st-ok', failed: 'st-bad', skipped: 'st-warn', cancelled: '' }[r.status] || '';
      const i = { ok: '✓', locked: '🔒', closed: '■', failed: '✗', skipped: '!', cancelled: '–' }[r.status] || '';
      st = `<span class="${c}" title="${esc(r.message)}">${i}</span>`;
    } else if (!exempt && pv && !pv.ok) {
      st = `<span class="st-bad" title="${esc(pv.reason)}">✗</span>`;
    }
    const changing = !exempt && pv && pv.ok && !pv.unchanged;
    const arrow = (lvl) => `<span style="color:var(--accent)">→ ${lvl ? fmtP(lvl, p.digits) : 'none'}</span>`;
    const money = changing && typeof pv.est_money === 'number'
      ? ` <span class="rowmoney ${pv.est_money >= 0 ? 'pos' : 'neg'}">${fmtMoney(pv.est_money)}</span>` : '';
    const tpCell = changing && tgt === 'tp' ? arrow(pv.new_level) + money : `TP ${fmtP(p.tp, p.digits)}`;
    const slNow = changing && tgt === 'sl'
      ? `SL ${arrow(pv.new_level)}${money}`
      : (p.sl ? `SL ${fmtP(p.sl, p.digits)}` : '');
    const slLine = slNow ? `<br>${slNow}${state.trailing.has(p.ticket) ? ' <span class="trail-mark">↗</span>' : ''}` : '';
    return `<label class="prow ${exempt ? 'ex' : ''}" title="#${p.ticket}">
      <input type="checkbox" class="inc" data-ticket="${p.ticket}" ${exempt ? '' : 'checked'} ${anyBusy ? 'disabled' : ''}>
      <span class="vol">${p.volume.toFixed(2)}</span>
      <span>@${fmtP(p.price_open, p.digits)}</span>
      <span class="ctp">${tpCell}${slLine}</span>
      <span class="ppl ${sgn(p.profit)}">${fmtM(p.profit)}</span>
      <span class="st">${st}</span>
    </label>`;
  }).join('');

  return `<div class="card-body">
    <div class="targets">${TARGETS.map(([t, label]) =>
      `<button class="tgt ${t === tgt ? 'on' : ''} ${t}" data-action="target" data-target="${t}" ${anyBusy ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    <div class="modes">${MODES.map(([m, label]) =>
      `<button class="mode ${m === mode ? 'on' : ''}" data-action="mode" data-mode="${m}" ${anyBusy ? 'disabled' : ''}>${label}</button>`).join('')}</div>
    <div class="setrow">
      ${mode === 'clear' ? '' : `<input type="text" inputmode="decimal" id="${idOf(vk)}" data-key="${esc(k)}" class="tp-in"
        value="${esc(state.value[vk] || '')}" placeholder="${PLACEHOLDER[tgt][mode]}${mode === 'price' ? ` (now ${fmtP(cur, g.digits)})` : ''}" ${anyBusy ? 'disabled' : ''}>`}
      <button class="primary ${mode === 'clear' ? 'wide' : ''}" data-action="set" ${anyBusy || conf ? 'disabled' : ''}>${mode === 'clear' ? `Remove ${LBL}` : 'Set'}</button>
    </div>
    ${middle}
    <div class="listhead"><span>Ticked = gets ${LBL} · untick to exempt</span><span><button data-action="all">All</button>·<button data-action="none">None</button></span></div>
    <div class="plist">${rows}</div>
  </div>`;
}

// ---------- data ----------
function setPositions(positions) {
  state.positions = positions;
  const alive = new Set(positions.map((p) => p.ticket));
  let changed = false;
  for (const t of state.exempt) if (!alive.has(t)) { state.exempt.delete(t); changed = true; }
  if (changed) saveExempt();
  if (state.open && !positions.some((p) => keyOf(p) === state.open)) state.open = null;
  for (const t of state.trailing) if (!alive.has(t)) state.trailing.delete(t);
  if (positions.some((p) => !state.limits[p.symbol])) fetchLimits();
}

// ---------- actions ----------
// ---------- the account under us ----------
// One MT5 terminal, one account at a time. You change it in MT5's Navigator;
// this window is told nothing, the account simply differs on the next poll.
// Everything on screen belongs to the account it was read from, so when that
// changes the slate is wiped rather than left showing the old account's work.
function accountChanged(a) {
  state.results.clear();
  state.confirm = null;
  state.trailing.clear();
  state.applying = null;
  state.locking = null;
  log(`MT5 switched to #${a.login} (${a.server}) — showing that account now.`, 'warn');
}

function noteAccount(a) {
  if (!a || !a.login) return;
  const before = state.account && state.account.login;
  state.account = a;
  if (before && before !== a.login) accountChanged(a);
}

// ---------- staying connected ----------
// The window is useless unconnected, so it connects itself when it opens and
// keeps trying if MT5 is not up yet. Pressing Disconnect is deliberate and
// stops that until the next Connect.
let autoConnect = true;
let reconnectTimer = null;
let reconnectWait = 5000;
let lastConnError = '';

function scheduleReconnect() {
  if (reconnectTimer || !autoConnect || state.connected) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    reconnectWait = Math.min(reconnectWait * 2, 60000);   // back off, never give up
    tryConnect();
  }, reconnectWait);
}

async function tryConnect() {
  if (state.connected || state.connecting || !autoConnect) return;
  await connectToggle(true);
  if (!state.connected) scheduleReconnect();
}

async function connectToggle(auto) {
  if (state.connected) {
    autoConnect = false;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    try { await call('disconnect'); } catch {}
    state.connected = false;
    state.positions = [];
    state.confirm = null;
    state.results.clear();
    state.trailing.clear();
    log('Disconnected');
    render();
    return;
  }
  if (!auto) { autoConnect = true; reconnectWait = 5000; }
  state.connecting = true;
  render();
  try {
    const path = $('terminalPath').value.trim();
    window.api.storeSet({ terminalPath: path });
    const data = await call('connect', { path });
    state.connected = true;
    noteAccount(data.account);
    setPositions(data.positions);
    $('settings').classList.add('hidden');
    log(`Connected to #${data.account.login} (${data.account.server}), ${data.positions.length} open positions`, 'ok');
    if (!data.account.hedging) log('Netting account: MT5 keeps one position per symbol here.', 'warn');
    if (!data.account.trade_allowed) log('Algo Trading is OFF in MT5. Turn it on or Set will fail.', 'warn');
    reconnectWait = 5000;
    lastConnError = '';
  } catch (e) {
    // While retrying on its own, the same message every few seconds would bury
    // the log, so it is said once and then only when it changes.
    if (!auto || e.message !== lastConnError) log(e.message, 'error');
    lastConnError = e.message;
  } finally {
    state.connecting = false;
    render();
  }
}

function validate(k) {
  const g = groupByKey(k);
  if (!g) return 'These positions are closed.';
  if (!included(g).length) return 'All positions are exempt. Tick at least one.';
  if (modeOf(k) !== 'clear') {
    const v = parseNum(state.value[vkey(k)]);
    if (!Number.isFinite(v) || v <= 0) {
      return modeOf(k) === 'price' ? `Enter a ${targetOf(k).toUpperCase()} price.` : 'Enter a distance greater than 0.';
    }
  }
  return null;
}

function params(k) {
  const g = groupByKey(k);
  const mode = modeOf(k);
  return { tickets: included(g).map((p) => p.ticket), mode, target: targetOf(k),
           value: mode === 'clear' ? null : parseNum(state.value[vkey(k)]) };
}

// The worth of a level is only known once the engine has priced it, so this
// asks for a preview while you type. It is a read — nothing is sent to the
// broker — and the answer is dropped if the typing moved on while it was away.
let estTimer = null;
function wantEstimate(k) {
  const vk = vkey(k);
  delete state.est[vk];
  clearTimeout(estTimer);
  if (validate(k) || modeOf(k) === 'clear') { render(); return; }
  const sig = sigOf(k);
  estTimer = setTimeout(async () => {
    try {
      const data = await call('preview_tp', params(k));
      if (sigOf(k) !== sig) return;            // typing moved on
      const s = data.summary || {};
      if (typeof s.est_money === 'number') {
        state.est[vk] = {
          money: s.est_money,
          partial: s.est_money_count < s.ready,
          items: new Map((data.items || []).map((i) => [i.ticket, i])),
        };
        render();
      }
    } catch (_) { /* the estimate is a nicety; its failure must not shout */ }
  }, 350);
  render();
}

async function startSet(k) {
  const vk = vkey(k);
  const err = validate(k);
  if (err) { state.note[vk] = { text: err, cls: 'err' }; render(); return; }
  state.results.clear();
  delete state.note[vk];
  const sig = sigOf(k);
  try {
    const data = await call('preview_tp', params(k));
    if (data.summary.ready === 0) {
      const bad = data.items.find((i) => !i.ok);
      state.note[vk] = bad
        ? { text: bad.reason, cls: 'err' }
        : { text: 'Already set on all ticked positions.', cls: 'ok' };
      // show which rows are invalid
      state.results = new Map(data.items.filter((i) => !i.ok).map((i) => [i.ticket, { status: 'skipped', message: i.reason }]));
    } else {
      state.confirm = { key: k, sig, summary: data.summary,
                        money: data.summary.est_money,
                        items: new Map(data.items.map((i) => [i.ticket, i])) };
    }
  } catch (e) {
    state.note[vk] = { text: e.message, cls: 'err' };
  }
  render();
}

async function confirmSet(k) {
  if (!state.confirm || state.confirm.key !== k) return;
  const vk = vkey(k);
  const p = params(k);
  state.confirm = null;
  state.results.clear();
  state.applying = { key: k, done: 0, total: p.tickets.length };
  render();
  try {
    const data = await call('apply_tp', p);
    const s = data.summary;
    const msg = `${k.replace('|', ' ')} ${p.target.toUpperCase()}: ${s.ok} set${s.failed ? `, ${s.failed} failed` : ''}${s.skipped ? `, ${s.skipped} skipped` : ''}${s.cancelled ? `, ${s.cancelled} stopped` : ''}`;
    state.note[vk] = { text: msg, cls: s.failed || s.skipped ? 'err' : 'ok' };
    log(msg, s.failed ? 'warn' : 'ok');
    data.results.filter((r) => r.status === 'failed').forEach((r) => log(`#${r.ticket}: ${r.message}`, 'error'));
  } catch (e) {
    state.note[vk] = { text: e.message, cls: 'err' };
    log(e.message, 'error');
  } finally {
    state.applying = null;
    render();
  }
}

// Two-step safety: first press arms the button, second press within 3 s locks.
function disarm() {
  if (!state.armed) return;
  clearInterval(state.armed.timer);
  state.armed = null;
  renderLock();
}

function pressLock(needConfirm = true) {
  if (!state.connected || state.locking) return;
  if (!needConfirm || state.armed) {
    disarm();
    lockProfit();
    return;
  }
  const until = Date.now() + 3000;
  const timer = setInterval(() => {
    if (Date.now() >= until) disarm(); else renderLock();
  }, 250);
  state.armed = { until, timer };
  renderLock();
}

async function lockProfit() {
  if (!state.connected || state.locking) return;
  const L = state.lock;
  state.locking = { done: 0, total: 0 };
  state.results.clear();
  state.confirm = null;
  renderLock();
  log('LOCK PROFIT', 'warn');
  try {
    const d = await call('lock_profit', {
      distance_points: L.distPts,
      too_close: L.tooClose || 'minimum',
      exempt: [...state.exempt],
      trail: L.trail,
      trail_step_points: L.stepPts,
    });
    const m = d.summary;
    const msg = m.total
      ? `Locked ${m.locked}${m.closed ? ` · closed ${m.closed}` : ''}${m.failed ? ` · FAILED ${m.failed}` : ''}${d.trailing.length ? ` · trailing ${d.trailing.length}` : ''}`
      : 'No profitable positions to lock';
    log(msg, m.failed ? 'error' : 'ok');
    d.results.filter((r) => r.status !== 'locked').forEach((r) =>
      log(`#${r.ticket} ${r.volume} lot: ${r.message}`, r.status === 'failed' ? 'error' : 'info'));
    state.trailing = new Set(d.trailing);
  } catch (e) {
    log(e.message, 'error');
  } finally {
    state.locking = null;
    render();
  }
}

async function fetchLimits() {
  if (fetchingLimits || !state.connected) return;
  const missing = [...new Set(state.positions.map((p) => p.symbol))].filter((s) => !state.limits[s]);
  if (!missing.length) return;
  fetchingLimits = true;
  try {
    Object.assign(state.limits, await call('symbol_limits', { symbols: missing }));
    renderLock();
    renderDistHint();
  } catch (e) {
    log(`Could not read broker limits: ${e.message}`, 'warn');
  } finally {
    fetchingLimits = false;
  }
}

function renderDistHint() {
  const parts = Object.values(state.limits).map((l) =>
    `${l.symbol}: ${state.lock.distPts} pts = ${(state.lock.distPts * l.point).toFixed(l.digits)} · broker min ${Math.round(l.min_dist / l.point)} pts`);
  $('distHint').textContent = parts.join('\n');
  $('distHint').style.whiteSpace = 'pre-line';
}

function saveLock() {
  const L = state.lock;
  window.api.storeSet({ lockDistPts: L.distPts, lockStepPts: L.stepPts, lockTrail: L.trail, lockTooClose: L.tooClose, lockHotkeyConfirm: L.hotkeyConfirm });
  renderLock();
  renderDistHint();
}

// Opening a card, or turning it to the other level, starts the price box at
// what those positions already carry — but only when they agree, and only if
// nothing has been typed there before.
function prefill(k) {
  const vk = vkey(k);
  if (state.value[vk] != null || modeOf(k) !== 'price') return;
  const g = groupByKey(k);
  if (!g) return;
  const field = targetOf(k);
  const vals = new Set(g.items.map((p) => p[field]));
  const v = vals.size === 1 ? [...vals][0] : 0;
  if (v) state.value[vk] = v.toFixed(g.digits);
}

function nudge(k, dir, big) {
  const g = groupByKey(k);
  if (!g) return;
  const point = Math.pow(10, -g.digits);
  const pip = pipSize(g.digits);
  const mode = modeOf(k);
  const vk = vkey(k);
  let v = parseNum(state.value[vk]);
  if (mode === 'price') {
    if (!Number.isFinite(v) || v <= 0) v = g.items[0].price_current;
    v = (v + dir * pip * (big ? 10 : 1)).toFixed(g.digits);
  } else {
    if (!Number.isFinite(v)) v = 0;
    v = String(Math.max(0, v + dir * (big ? 10 : 1)));
  }
  state.value[vk] = v;
  wantEstimate(k);
}

// ---------- events ----------
$('cards').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const card = e.target.closest('.card');
  const k = card && card.dataset.key;
  const action = btn.dataset.action;

  if (action === 'toggle') {
    if (state.applying) return;
    state.open = state.open === k ? null : k;
    state.confirm = null;
    if (state.open) { prefill(k); wantEstimate(k); }
    render();
    const inp = state.open && $(idOf(vkey(state.open)));
    if (inp) inp.focus();
    return;
  }
  if (action === 'target') {
    const t = btn.dataset.target;
    if (targetOf(k) !== t) {
      state.target[k] = t;
      state.confirm = null;
      state.results.clear();
      prefill(k);
      wantEstimate(k);
    }
    render();
    const inp = $(idOf(vkey(k)));
    if (inp) inp.focus();
    return;
  }
  if (action === 'mode') {
    const m = btn.dataset.mode;
    const vk = vkey(k);
    if (modeOf(k) !== m) {
      state.mode[vk] = m; state.value[vk] = ''; delete state.note[vk];
      state.confirm = null; state.results.clear(); delete state.est[vk];
    }
    render();
    const inp = $(idOf(vk));
    if (inp) inp.focus();
    return;
  }
  if (action === 'set') return startSet(k);
  if (action === 'confirm') return confirmSet(k);
  if (action === 'cancel') { state.confirm = null; render(); return; }
  if (action === 'stop') { call('cancel_apply').catch(() => {}); log('Stopping…', 'warn'); return; }
  if (action === 'all' || action === 'none') {
    const g = groupByKey(k);
    g.items.forEach((p) => (action === 'all' ? state.exempt.delete(p.ticket) : state.exempt.add(p.ticket)));
    saveExempt();
    state.results.clear();
    render();
  }
});

$('cards').addEventListener('change', (e) => {
  if (!e.target.classList.contains('inc')) return;
  const t = Number(e.target.dataset.ticket);
  if (e.target.checked) state.exempt.delete(t); else state.exempt.add(t);
  saveExempt();
  state.results.clear();
  const card = e.target.closest('.card');
  if (card && card.dataset.key) wantEstimate(card.dataset.key); else render();
});

$('cards').addEventListener('input', (e) => {
  if (!e.target.classList.contains('tp-in')) return;
  const k = e.target.dataset.key;
  const vk = vkey(k);
  state.value[vk] = e.target.value;
  delete state.note[vk];
  wantEstimate(k);
  state.results.clear();
  if (state.confirm && state.confirm.key === k) state.confirm = null;
  render();
});

$('cards').addEventListener('keydown', (e) => {
  if (!e.target.classList.contains('tp-in')) return;
  const k = e.target.dataset.key;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (state.confirm && state.confirm.key === k) confirmSet(k); else startSet(k);
  } else if (e.key === 'Escape') {
    state.confirm = null; render();
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    nudge(k, e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
  }
});

$('cards').addEventListener('pointerdown', () => (pointerDown = true));
window.addEventListener('pointerup', () => {
  pointerDown = false;
  if (pendingRender) { pendingRender = false; setTimeout(render, 0); }
});

$('btnLock').addEventListener('click', () => pressLock(true));
window.api.onHotkey(() => pressLock(state.lock.hotkeyConfirm));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !keyCapturing) disarm(); });
document.addEventListener('pointerdown', (e) => { if (state.armed && !e.target.closest('#btnLock')) disarm(); });
$('setHotkeyConfirm').addEventListener('change', (e) => { state.lock.hotkeyConfirm = e.target.checked; saveLock(); });
$('btnTrailStop').addEventListener('click', async () => {
  try { const d = await call('trail_stop'); log(`Trailing stopped (${d.stopped})`); } catch (e) { log(e.message, 'error'); }
});
$('askBox').addEventListener('click', (e) => {
  const b = e.target.closest('[data-choice]');
  if (!b) return;
  state.lock.tooClose = b.dataset.choice;
  $('setTooClose').value = state.lock.tooClose;
  saveLock();
  log(b.dataset.choice === 'close' ? 'Lock: positions too close for an SL will be closed at market' : 'Lock: broker minimum distance will be used', 'ok');
});
const posNum = (v, fallback) => { const n = parseNum(v); return Number.isFinite(n) && n > 0 ? n : fallback; };
$('setDist').addEventListener('change', (e) => { state.lock.distPts = posNum(e.target.value, state.lock.distPts); e.target.value = state.lock.distPts; saveLock(); });
$('setStep').addEventListener('change', (e) => { state.lock.stepPts = posNum(e.target.value, state.lock.stepPts); e.target.value = state.lock.stepPts; saveLock(); });
$('setTrail').addEventListener('change', (e) => { state.lock.trail = e.target.checked; saveLock(); });
$('setTooClose').addEventListener('change', (e) => { state.lock.tooClose = e.target.value; saveLock(); });
$('btnHotkey').addEventListener('click', async () => {
  const acc = $('setHotkey').value.trim();
  const r = await window.api.setHotkey(acc);
  if (r.ok) { state.lock.hotkey = acc; log(acc ? `Shortcut set: ${acc}` : 'Shortcut removed', 'ok'); renderLock(); }
  else { log(r.error, 'error'); $('setHotkey').value = state.lock.hotkey; }
});


// ---------- key assignment (same list as the Cockpit tab; one setting in the main process) ----------
const KEY_ACTS = [
  ['buy', 'Buy'], ['sell', 'Sell'], ['close_wins', 'Close all winners'], ['close_half_wins', 'Close 50% and trail the rest'],
  ['lock_profit', 'Lock profit'], ['apply_tp_all', 'Apply my TP and SL to all'], ['clear_tp_all', 'Clear all TP/SL'], ['stop_trail', 'Stop trailing'],
];
let keyMap = {}, keyCapturing = null;
const keyLbl = (a) => (keyMap[a] || '').replace('CommandOrControl', 'Ctrl').replace('Control', 'Ctrl');
function renderKeys() {
  const el = $('keysList'); if (!el) return;
  el.innerHTML = KEY_ACTS.map(([a, name]) => {
    const cap = keyCapturing === a, k = keyLbl(a);
    return `<div class="keyrow"><span class="nm">${name}</span><span class="k ${cap ? 'rec' : (k ? '' : 'none')}">${cap ? 'press a key…' : (k || 'not set')}</span>` +
      `<button type="button" class="ghost" data-keyact="${a}">${cap ? 'Cancel' : (k ? 'Change' : 'Assign')}</button>` +
      `<button type="button" class="x" data-keyclr="${a}" ${k ? '' : 'hidden'} aria-label="clear">×</button></div>`;
  }).join('');
}
async function loadKeys() {
  try { const k = await window.api.keysGet(); if (k && typeof k === 'object') keyMap = k; } catch (_) {}
  renderKeys();
}
async function saveKey(a, acc) {
  let r; try { r = await window.api.keysSet(a, acc); } catch (e) { r = { ok: false, error: e.message }; }
  keyCapturing = null;
  if (r && r.ok) {
    if (r.keys) keyMap = r.keys;
    if (a === 'lock_profit') { state.lock.hotkey = acc; $('setHotkey').value = acc; renderLock(); }
    log(acc ? `Key set: ${acc} → ${KEY_ACTS.find((x) => x[0] === a)[1]}` : 'Key cleared', 'ok');
  } else log((r && r.error) || 'Key refused', 'error');
  renderKeys();
}
function accelFromEvent(e) {
  const k = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(k)) return '';
  let main = '';
  if (/^F\d{1,2}$/.test(k)) main = k;
  else if (/^Key[A-Z]$/.test(e.code)) main = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) main = e.code.slice(5);
  else main = ({ ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ' ': 'Space', Enter: 'Return', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Backspace: 'Backspace' })[k] || '';
  if (!main) return '';
  const mods = [];
  if (e.ctrlKey) mods.push('Control'); if (e.metaKey) mods.push('Super'); if (e.altKey) mods.push('Alt'); if (e.shiftKey) mods.push('Shift');
  return mods.concat(main).join('+');
}
$('keysList').addEventListener('click', (e) => {
  const a = e.target.closest('[data-keyact]'), c = e.target.closest('[data-keyclr]');
  if (a) { const act = a.dataset.keyact; keyCapturing = keyCapturing === act ? null : act; renderKeys(); }
  else if (c) saveKey(c.dataset.keyclr, '');
});
document.addEventListener('keydown', (e) => {
  if (!keyCapturing) return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === 'Escape') { keyCapturing = null; renderKeys(); return; }
  const acc = accelFromEvent(e); if (!acc) return;
  saveKey(keyCapturing, acc);
}, true);

$('btnConnect').addEventListener('click', () => connectToggle(false));
$('btnEmptyConnect').addEventListener('click', () => connectToggle(false));
$('btnSettings').addEventListener('click', () => $('settings').classList.toggle('hidden'));
$('btnPin').addEventListener('click', async () => {
  state.pinned = await window.api.setPinned(!state.pinned);
  renderHeader();
});
$('logbar').addEventListener('click', (e) => {
  if (e.target.closest('#log')) return;
  $('log').classList.toggle('hidden');
});

$('mockToggle').addEventListener('change', async (e) => {
  const on = e.target.checked;
  if (state.connected) await connectToggle(false);
  state.positions = [];
  state.confirm = null;
  state.results.clear();
  await window.api.setMock(on);
  log(on ? 'Switched to MOCK mode' : 'Switched to real MT5', 'warn');
  await checkEngine();
  render();
});

window.api.onWinState((st) => { state.pinned = st.pinned; renderHeader(); });

window.api.onEvent((msg) => {
  const { event, data } = msg;
  switch (event) {
    case 'positions_update':
      if (!state.connected) return;
      noteAccount(data.account);
      setPositions(data.positions);
      if (pointerDown) pendingRender = true; else render();
      break;
    case 'apply_progress':
      if (state.applying) state.applying.done = data.done;
      state.results.set(data.result.ticket, data.result);
      render();
      break;
    case 'lock_progress':
      if (state.locking) { state.locking.done = data.done; state.locking.total = data.total; }
      state.results.set(data.result.ticket, data.result);
      render();
      break;
    case 'trail_update':
      state.trailing = new Set(data.tickets);
      render();
      break;
    case 'poll_error':
      log(`Update failed: ${data.message}`, 'warn');
      break;
    case 'engine_error':
      lastEngineError = data.message;
      log(data.message, 'error');
      break;
    case 'engine_exit':
      if (state.connected) log('Engine stopped — reconnecting.', 'error');
      state.connected = false;
      state.applying = null;
      render();
      scheduleReconnect();
      break;
    default:
      break;
  }
});

window.api.onLog((text) => {
  text.split('\n').filter((l) => l.trim()).forEach((l) => log(l, 'debug'));
});

// MOCK in amber, LIVE in green — the same badge the cockpit carries, so one
// glance at either window says whether real money is on the line.
function setModeBadge(mock) {
  const el = $('mockBadge');
  const live = mock === false;
  el.className = 'badge ' + (mock ? 'mock' : live ? 'live' : 'hidden');
  el.textContent = mock ? 'MOCK' : 'LIVE';
  el.title = mock ? 'Simulated positions, no real trades' : 'Real account — orders are real';
}

async function checkEngine() {
  try {
    const info = await call('ping');
    setModeBadge(info.mock);
    $('mockToggle').checked = info.mock;
    if (info.mock) log('Mock mode: simulated positions, no real trades.', 'warn');
    else if (!info.mt5_available) log(info.wine
      ? 'MetaTrader5 package missing in the Wine Python. Run: bash scripts/setup-mac-wine.sh'
      : info.platform === 'win32'
        ? "Python package 'MetaTrader5' not found. Run: pip install MetaTrader5"
        : 'Real MT5 needs the Wine setup: bash scripts/setup-mac-wine.sh', 'error');
    else log(`Ready (Python ${info.python}${info.wine ? ' via Wine' : ''}). Connecting…`);
  } catch (e) {
    if (e.message !== lastEngineError) log(`Engine not responding: ${e.message}`, 'error');
  }
}

// ---------- init ----------
(async function init() {
  const ws = await window.api.getWinState();
  state.pinned = ws.pinned;
  document.body.classList.toggle('mac', ws.platform === 'darwin');
  const store = await window.api.storeGet();
  state.exempt = new Set((store.exempt || []).map(Number));
  $('terminalPath').value = store.terminalPath || '';
  const L = state.lock;
  if (store.lockDistPts > 0) L.distPts = store.lockDistPts;
  if (store.lockStepPts > 0) L.stepPts = store.lockStepPts;
  if (typeof store.lockTrail === 'boolean') L.trail = store.lockTrail;
  L.tooClose = store.lockTooClose || '';
  L.hotkeyConfirm = !!store.lockHotkeyConfirm;
  $('setHotkeyConfirm').checked = L.hotkeyConfirm;
  L.hotkey = await window.api.getHotkey();
  $('setDist').value = L.distPts;
  $('setStep').value = L.stepPts;
  $('setTrail').checked = L.trail;
  $('setTooClose').value = L.tooClose;
  $('setHotkey').value = L.hotkey;
  loadKeys();
  $('mockToggle').checked = !!store.mock;
  $('mockToggle').disabled = !!store.forceMock;
  render();
  const theme = await window.api.getTheme();
  document.body.classList.toggle('light', theme === 'light');
  await checkEngine();
  render();
  tryConnect();
})();

window.api.onTheme((t) => document.body.classList.toggle('light', t === 'light'));
