// Trading Cockpit — window script.
//
// Deliberately thin: the main process holds the order parameters and the armed
// state, because the hotkeys live there. This page writes parameters up as you
// type them and draws whatever comes back.

const $ = (id) => document.getElementById(id);
const api = window.cockpit;

if (navigator.platform.toLowerCase().includes('mac')) document.body.classList.add('mac');

let state = { open: true, armed: false };
let connected = false;

/* ---------- log ---------- */
function log(text, cls) {
  const box = $('log');
  const line = document.createElement('div');
  const now = new Date().toTimeString().slice(0, 8);
  line.className = cls || '';
  line.textContent = `[${now}] ${text}`;
  box.appendChild(line);
  while (box.childElementCount > 300) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

/* ---------- parameters ---------- */
const num = (v) => {
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const int = (v) => {
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
};

function pushParams() {
  api.setParams({
    symbol: ($('symbol').value || '').trim().toUpperCase() || 'XAUUSD',
    volume: num($('volume').value) || 0,
    sl_points: int($('sl').value),
    tp_points: int($('tp').value),
    deviation: int($('dev').value) || 20,
  });
}
['symbol', 'volume', 'sl', 'tp', 'dev'].forEach((id) => {
  $(id).addEventListener('input', pushParams);
});

/* ---------- arming ---------- */
function drawArmed() {
  const btn = $('armBtn');
  btn.classList.toggle('on', state.armed);
  btn.textContent = state.armed ? 'HOTKEYS ON' : 'HOTKEYS OFF';
  $('hint').textContent = state.armed
    ? 'F13, F14 and F15 are live — they fire even when MT5 is in front.'
    : 'Turn them on to trade from the keyboard. The buttons below work either way.';
}

$('armBtn').addEventListener('click', async () => {
  const next = !state.armed;
  if (next) {
    const vol = num($('volume').value);
    if (!vol || vol <= 0) { log('Set a lot size above zero first.', 'err'); return; }
    pushParams();
  }
  state = await api.setArmed(next);
  drawArmed();
  log(state.armed ? 'Hotkeys ON — F13/F14/F15 will trade' : 'Hotkeys off', state.armed ? 'warn' : 'dim');
});

/* ---------- firing ---------- */
function busy(on) {
  ['buyBtn', 'sellBtn', 'winsBtn'].forEach((id) => { $(id).disabled = on; });
}

async function fire(side) {
  pushParams();
  busy(true);
  try { await api.fire(side); } finally { busy(false); }
}
$('buyBtn').addEventListener('click', () => fire('buy'));
$('sellBtn').addEventListener('click', () => fire('sell'));
$('winsBtn').addEventListener('click', () => fire('close_wins'));
$('halfBtn').addEventListener('click', () => fire('close_half_wins'));

api.onResult((r) => {
  const via = r.source === 'hotkey' ? ' (hotkey)' : '';
  if (!r.ok) { log(`${String(r.side).toUpperCase()}${via} failed — ${r.error || 'unknown error'}`, 'err'); return; }
  const d = r.data || {};
  if (r.side === 'close_wins') {
    if (!d.winners) { log(`Close wins${via}: nothing in profit (${d.checked || 0} open)`, 'dim'); return; }
    const done = (d.results || []).filter((x) => x.ok);
    const sum = done.reduce((a, x) => a + (x.profit || 0), 0);
    log(`Closed ${done.length}/${d.winners} winner${d.winners === 1 ? '' : 's'}${via} · ${sum >= 0 ? '+' : ''}${sum.toFixed(2)}`, 'ok');
    (d.results || []).filter((x) => !x.ok).forEach((x) => log(`  #${x.ticket} ${x.message}`, 'err'));
    return;
  }
  if (r.side === 'close_half_wins') {
    if (!d.winners) { log(`Close 50%${via}: nothing in profit (${d.checked || 0} open)`, 'dim'); return; }
    const done = (d.results || []).filter((x) => x.ok);
    const vol = done.reduce((a, x) => a + (x.closed || 0), 0);
    const trailing = done.filter((x) => x.lock === 'locked').length;
    log(`Halved ${done.length}/${d.winners} winner${d.winners === 1 ? '' : 's'}${via} · ${vol.toFixed(2)} lots out · trailing ${trailing}`, 'ok');
    (d.results || []).filter((x) => x.skipped).forEach((x) => log(`  #${x.ticket} ${x.message}`, 'warn'));
    (d.results || []).filter((x) => !x.ok && !x.skipped).forEach((x) => log(`  #${x.ticket} ${x.message}`, 'err'));
    return;
  }
  log(`${d.message || 'filled'}${via} · ticket ${d.ticket || '—'}`, 'ok');
});

api.onLog((m) => log(m.text, m.level || 'dim'));
api.onTheme((t) => document.body.classList.toggle('light', t === 'light'));
api.onState((st) => { state = st; drawArmed(); });

/* ---------- connection ---------- */
// The engine belongs to the TP Manager; here we only ask how it is doing. If
// nothing is connected yet, connect once — the cockpit is useless unconnected.
let connecting = false;
let nextAttempt = 0;
let retryWait = 5000;

async function poll() {
  try {
    const ping = await api.engine('ping', {});
    const mock = !!(ping.ok && ping.data && ping.data.mock);
    $('modeBadge').className = 'badge ' + (mock ? 'mock' : 'live');
    $('modeBadge').textContent = mock ? 'MOCK' : 'LIVE';
    $('modeBadge').classList.remove('hidden');

    if (ping.ok && ping.data && ping.data.connected) {
      const r = await api.engine('get_positions', {});
      if (r.ok && r.data && r.data.account) {
        const a = r.data.account;
        connected = true;
        $('dot').className = 'dot on';
        $('acctLine').textContent = `${a.login} · ${a.server}`;
        const pl = Number(a.profit || 0);
        $('acctPl').textContent = `${pl >= 0 ? '+' : ''}${pl.toFixed(2)} ${a.currency || ''}`;
        $('acctPl').style.color = pl > 0 ? 'var(--green)' : pl < 0 ? 'var(--red)' : '';
        return;
      }
    }
    connected = false;
    $('dot').className = 'dot off';
    $('acctPl').textContent = '—';
    if (!connecting && Date.now() >= nextAttempt) {
      connecting = true;
      $('acctLine').textContent = 'Connecting to MetaTrader 5…';
      const c = await api.engine('connect', {});
      connecting = false;
      // Back off while MT5 is down, so a closed terminal doesn't mean an
      // attempt every two seconds for the rest of the day.
      retryWait = c.ok ? 5000 : Math.min(retryWait * 2, 60000);
      nextAttempt = c.ok ? 0 : Date.now() + retryWait;
      if (!c.ok) {
        $('acctLine').textContent = 'Not connected';
        if (c.error !== lastError) { log(c.error || 'Could not connect', 'err'); lastError = c.error; }
      } else {
        lastError = '';
        log('Connected to MetaTrader 5', 'ok');
      }
    }
  } catch (err) {
    connected = false;
    $('dot').className = 'dot off';
  }
}
let lastError = '';

/* ---------- pin ---------- */
$('pinBtn').addEventListener('click', async () => {
  const on = await api.setPinned(!$('pinBtn').classList.contains('active'));
  $('pinBtn').classList.toggle('active', !!on);
});

/* ---------- start ---------- */
(async function init() {
  const st = await api.getState();
  state = { open: st.open, armed: st.armed };
  if (st.params) {
    $('symbol').value = st.params.symbol || 'XAUUSD';
    $('volume').value = st.params.volume != null ? st.params.volume : '0.01';
    $('sl').value = st.params.sl_points != null ? st.params.sl_points : '';
    $('tp').value = st.params.tp_points != null ? st.params.tp_points : '';
    $('dev').value = st.params.deviation != null ? st.params.deviation : '20';
  }
  $('pinBtn').classList.toggle('active', !!st.pinned);
  document.body.classList.toggle('light', st.theme === 'light');
  drawArmed();
  log('Cockpit ready — F13 buy, F14 sell, F15 close wins', 'dim');
  poll();
  setInterval(poll, 2000);
})();
