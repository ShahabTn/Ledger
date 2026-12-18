/* Ledger XAU — Anti-Martingel-Claude tab
   Plan (Soll) against reality (Ist), day by day, with a risk ladder.

   Soll  = the daily targets of Calendar & Plan (they come from the Compound
           Simulator). Nothing is typed in twice.
   Ist   = what you typed for a day in the calendar, otherwise your MT5
           campaigns of that day (day = close date, same rule as the calendar).
   Ladder = start risk, +step after every win, down after a loss, capped; the
           last trade of the day is shrunk so a win lands on the target; a day
           ends at the target or at the daily max loss. Reward is always 1 : 2.

   The "ladder check" compares the LOTS you really used with the lots the
   ladder would have allowed, using your usual stop. Risk in $ is an estimate
   (lots x 100 x stop), not the stop you really set. A missed day never raises
   the next target or the next risk. */
(function () {
  'use strict';

  const KEY = 'ledger_antimart_v1';
  const DEF = { start: 0.2, step: 0.2, max: 1.5, rule: 'one', tol: 15 };
  const RULES = ['reset', 'one', 'two', 'house'];
  const FUTURE_DAYS = 5;

  /* ---------- texts (en, de, fa) ---------- */
  const TXT = {
    en: {
      tabAntiMart: 'Anti-Martingel-Claude',
      amSubtitle: 'Plan against reality, with a risk ladder: more size only after wins, less after losses.',
      amSetTitle: 'Plan and ladder', amFromComp: 'Plan from Calendar & Plan / Compound Simulator', amEdit: 'Edit plan',
      amLine: 'Plan start {d} · {r}% a day · daily max loss {m}% · usual stop {s}', amNoStop: 'No usual stop known, so lot checks are off. Set Usual stop or Entry size in the Compound Simulator.',
      amStart: 'Start risk %', amStep: 'Step after a win %', amMax: 'Max risk %', amRule: 'After a loss', amTol: 'Lot tolerance %', amReward: 'Reward',
      amRuleReset: 'Back to start', amRuleOne: 'One step down', amRuleTwo: 'Two steps down', amRuleHouse: 'House money (half of today\'s profit)',
      amEmptyT: 'No plan yet', amEmptyB: 'This tab reads the daily targets from Calendar & Plan. Set a start day there first.', amOpenPlan: 'Open Calendar & Plan',
      amKSoll: 'Soll balance', amKIst: 'Ist balance', amKGap: 'Gap to plan', amKDays: 'Days at target', amKFollow: 'Ladder followed',
      amKAfter: 'after {d}', amOfN: '{a} of {b}', amTradesW: 'trades',
      amChartT: 'Soll against Ist', amSoll: 'Soll (plan)', amIst: 'Ist (actual)', amChartEmpty: 'The chart appears once the plan has a start day.',
      amDaysT: 'Days', amClick: 'Click a day',
      amColDay: 'Day', amColStart: 'Start (Ist)', amColTarget: 'Soll target', amColIst: 'Ist result', amColGap: 'Gap', amColLadder: 'Ladder', amColEnded: 'Ended by',
      amStTarget: 'Target reached', amStLimit: 'Loss limit reached', amStBelow: 'Below target', amStRun: 'Running', amStNone: 'No trades',
      amDetT: '{d}: ladder against what you did', amDetEmpty: 'No MT5 trades on this day.',
      amColNo: 'Trade', amColTime: 'Time', amColDir: 'Dir', amColYou: 'You (lot)', amColLad: 'Ladder (lot)', amColYouR: 'You (≈ risk)', amColLadR: 'Ladder (risk)', amColRes: 'Result', amColCheck: 'Check',
      amOn: 'On ladder', amBelow: 'Below ladder', amAbove: 'Above by {x} lot', amAfter: 'After the day\'s stop', amNa: 'No check',
      amCf: 'At ladder size (same entries and exits, size scaled) this day would have been about {a}, not {b}.', amAllOn: 'Every trade was on the ladder.',
      amNextT: 'Next trade', amNextNoDay: 'No plan day today, so there is no ladder to follow.', amNextStopT: 'Stop for today',
      amNextTarget: 'Target reached. Stop trading today.', amNextLimit: 'Daily max loss reached. Stop trading today.',
      amNextRisk: '{p}% = {m}', amNextLot: '{l} lot at a {s} stop', amNextNoLot: 'Set a usual stop to see the lot size.',
      amNextMeta: 'Profit so far {a} of {b} · {c} to go · the day stops at {d}, room left {e}', amNextLoss: 'If it loses: next risk {p}%',
      amNote: 'Day = close date of the campaign, like the calendar. Ist = what you typed for that day, otherwise your MT5 campaigns. Risk in $ is lots × 100 × usual stop, an estimate. A missed day never raises the next target or the next risk.',
      amDToday: 'Today · ladder', amDFollow: 'Ladder followed', amDLast: 'last {n} trades', amDRec: 'Plan record', amDRecSub: 'completed days',
      amDGap: 'Gap to plan {g}', amDNoRaise: 'A missed day does not raise the next target.', amDLegend: '✓ on the ladder · ! above the ladder · oldest on the left',
      amDOpen: 'Open the tab', amDNoData: 'No trades yet', amDOfTarget: 'of {t}',
    },
    de: {
      tabAntiMart: 'Anti-Martingel-Claude',
      amSubtitle: 'Plan gegen Wirklichkeit, mit einer Risikoleiter: mehr Größe nur nach Gewinnen, weniger nach Verlusten.',
      amSetTitle: 'Plan und Leiter', amFromComp: 'Plan aus Kalender & Plan / Zinseszins-Simulator', amEdit: 'Plan bearbeiten',
      amLine: 'Plan-Start {d} · {r}% pro Tag · Tages-Maximalverlust {m}% · übliche Stop-Distanz {s}', amNoStop: 'Keine übliche Stop-Distanz bekannt, daher sind die Lot-Prüfungen aus. Im Zinseszins-Simulator „Übliche Stop-Distanz“ oder „Einstiegsgröße“ setzen.',
      amStart: 'Start-Risiko %', amStep: 'Schritt nach Gewinn %', amMax: 'Max. Risiko %', amRule: 'Nach einem Verlust', amTol: 'Lot-Toleranz %', amReward: 'Ertrag',
      amRuleReset: 'Zurück zum Start', amRuleOne: 'Eine Stufe runter', amRuleTwo: 'Zwei Stufen runter', amRuleHouse: 'Gewinngeld (halber Tagesgewinn)',
      amEmptyT: 'Noch kein Plan', amEmptyB: 'Dieser Tab liest die Tagesziele aus Kalender & Plan. Lege dort zuerst einen Starttag fest.', amOpenPlan: 'Kalender & Plan öffnen',
      amKSoll: 'Soll-Kontostand', amKIst: 'Ist-Kontostand', amKGap: 'Abstand zum Plan', amKDays: 'Tage am Ziel', amKFollow: 'Leiter befolgt',
      amKAfter: 'nach {d}', amOfN: '{a} von {b}', amTradesW: 'Trades',
      amChartT: 'Soll gegen Ist', amSoll: 'Soll (Plan)', amIst: 'Ist (tatsächlich)', amChartEmpty: 'Das Diagramm erscheint, sobald der Plan einen Starttag hat.',
      amDaysT: 'Tage', amClick: 'Tag anklicken',
      amColDay: 'Tag', amColStart: 'Start (Ist)', amColTarget: 'Soll-Ziel', amColIst: 'Ist-Ergebnis', amColGap: 'Abstand', amColLadder: 'Leiter', amColEnded: 'Beendet durch',
      amStTarget: 'Ziel erreicht', amStLimit: 'Verlustgrenze erreicht', amStBelow: 'Unter dem Ziel', amStRun: 'Läuft', amStNone: 'Keine Trades',
      amDetT: '{d}: Leiter gegen dein Handeln', amDetEmpty: 'An diesem Tag keine MT5-Trades.',
      amColNo: 'Trade', amColTime: 'Zeit', amColDir: 'Ri.', amColYou: 'Du (Lot)', amColLad: 'Leiter (Lot)', amColYouR: 'Du (≈ Risiko)', amColLadR: 'Leiter (Risiko)', amColRes: 'Ergebnis', amColCheck: 'Prüfung',
      amOn: 'Auf der Leiter', amBelow: 'Unter der Leiter', amAbove: 'Über um {x} Lot', amAfter: 'Nach dem Tagesstopp', amNa: 'Keine Prüfung',
      amCf: 'In Leitergröße (gleiche Ein- und Ausstiege, Größe skaliert) wäre dieser Tag etwa {a} gewesen, nicht {b}.', amAllOn: 'Jeder Trade lag auf der Leiter.',
      amNextT: 'Nächster Trade', amNextNoDay: 'Heute kein Plantag, also keine Leiter.', amNextStopT: 'Für heute Schluss',
      amNextTarget: 'Ziel erreicht. Heute nicht mehr handeln.', amNextLimit: 'Tages-Maximalverlust erreicht. Heute nicht mehr handeln.',
      amNextRisk: '{p}% = {m}', amNextLot: '{l} Lot bei {s} Stop', amNextNoLot: 'Übliche Stop-Distanz setzen, um die Lot-Größe zu sehen.',
      amNextMeta: 'Bisher {a} von {b} · noch {c} bis zum Ziel · der Tag endet bei {d}, noch {e} Spielraum', amNextLoss: 'Bei Verlust: nächstes Risiko {p}%',
      amNote: 'Tag = Schlussdatum der Kampagne, wie im Kalender. Ist = was du für den Tag eingetragen hast, sonst deine MT5-Kampagnen. Risiko in $ ist Lot × 100 × übliche Stop-Distanz, eine Schätzung. Ein verpasster Tag erhöht nie das nächste Ziel oder Risiko.',
      amDToday: 'Heute · Leiter', amDFollow: 'Leiter befolgt', amDLast: 'letzte {n} Trades', amDRec: 'Planbilanz', amDRecSub: 'abgeschlossene Tage',
      amDGap: 'Abstand zum Plan {g}', amDNoRaise: 'Ein verpasster Tag erhöht das nächste Ziel nicht.', amDLegend: '✓ auf der Leiter · ! über der Leiter · ältester links',
      amDOpen: 'Tab öffnen', amDNoData: 'Noch keine Trades', amDOfTarget: 'von {t}',
    },
    fa: {
      tabAntiMart: 'Anti-Martingel-Claude',
      amSubtitle: 'برنامه در برابر واقعیت، با پلکان ریسک: حجم فقط بعد از برد بیشتر می‌شود و بعد از باخت کمتر.',
      amSetTitle: 'برنامه و پلکان', amFromComp: 'برنامه از تقویم و برنامه / شبیه‌ساز مرکب', amEdit: 'ویرایش برنامه',
      amLine: 'شروع برنامه {d} · {r}٪ در روز · حداکثر ضرر روزانه {m}٪ · استاپ معمول {s}', amNoStop: 'استاپ معمول مشخص نیست، پس بررسی لات خاموش است. در شبیه‌ساز مرکب «استاپ معمول» یا «اندازه ورود» را تنظیم کنید.',
      amStart: 'ریسک شروع ٪', amStep: 'پله بعد از برد ٪', amMax: 'حداکثر ریسک ٪', amRule: 'بعد از باخت', amTol: 'تلورانس لات ٪', amReward: 'پاداش',
      amRuleReset: 'برگشت به شروع', amRuleOne: 'یک پله پایین', amRuleTwo: 'دو پله پایین', amRuleHouse: 'پول سود (نصف سود امروز)',
      amEmptyT: 'هنوز برنامه‌ای نیست', amEmptyB: 'این تب هدف‌های روزانه را از تقویم و برنامه می‌خواند. اول آنجا یک روز شروع تعیین کنید.', amOpenPlan: 'باز کردن تقویم و برنامه',
      amKSoll: 'موجودی برنامه', amKIst: 'موجودی واقعی', amKGap: 'فاصله با برنامه', amKDays: 'روزهای رسیده به هدف', amKFollow: 'پلکان رعایت شد',
      amKAfter: 'بعد از {d}', amOfN: '{a} از {b}', amTradesW: 'معامله',
      amChartT: 'برنامه در برابر واقعیت', amSoll: 'Soll (برنامه)', amIst: 'Ist (واقعی)', amChartEmpty: 'وقتی برنامه روز شروع داشته باشد، نمودار نمایش داده می‌شود.',
      amDaysT: 'روزها', amClick: 'روی یک روز کلیک کنید',
      amColDay: 'روز', amColStart: 'شروع (واقعی)', amColTarget: 'هدف برنامه', amColIst: 'نتیجه واقعی', amColGap: 'فاصله', amColLadder: 'پلکان', amColEnded: 'پایان با',
      amStTarget: 'به هدف رسید', amStLimit: 'به حد ضرر رسید', amStBelow: 'زیر هدف', amStRun: 'در جریان', amStNone: 'بدون معامله',
      amDetT: '{d}: پلکان در برابر کار شما', amDetEmpty: 'در این روز معامله MT5 نیست.',
      amColNo: 'معامله', amColTime: 'ساعت', amColDir: 'جهت', amColYou: 'شما (لات)', amColLad: 'پلکان (لات)', amColYouR: 'شما (≈ ریسک)', amColLadR: 'پلکان (ریسک)', amColRes: 'نتیجه', amColCheck: 'بررسی',
      amOn: 'طبق پلکان', amBelow: 'زیر پلکان', amAbove: 'بالاتر به اندازه {x} لات', amAfter: 'بعد از توقف روز', amNa: 'بدون بررسی',
      amCf: 'با اندازه پلکان (همان ورود و خروج، اندازه مقیاس‌شده) این روز حدود {a} می‌شد، نه {b}.', amAllOn: 'همه معاملات طبق پلکان بودند.',
      amNextT: 'معامله بعدی', amNextNoDay: 'امروز روز برنامه نیست، پس پلکانی نیست.', amNextStopT: 'برای امروز بس است',
      amNextTarget: 'به هدف رسیدید. امروز دیگر معامله نکنید.', amNextLimit: 'به حداکثر ضرر روزانه رسیدید. امروز دیگر معامله نکنید.',
      amNextRisk: '{p}٪ = {m}', amNextLot: '{l} لات با استاپ {s}', amNextNoLot: 'برای دیدن اندازه لات، استاپ معمول را تنظیم کنید.',
      amNextMeta: 'سود تا حالا {a} از {b} · {c} تا هدف · روز در {d} متوقف می‌شود، {e} فضا باقی است', amNextLoss: 'اگر ببازد: ریسک بعدی {p}٪',
      amNote: 'روز = تاریخ بسته شدن کمپین، مثل تقویم. Ist = چیزی که برای آن روز وارد کرده‌اید، وگرنه کمپین‌های MT5. ریسک به $ برابر لات × ۱۰۰ × استاپ معمول است، یک برآورد. روز از دست رفته هرگز هدف یا ریسک بعدی را بالا نمی‌برد.',
      amDToday: 'امروز · پلکان', amDFollow: 'پلکان رعایت شد', amDLast: '{n} معامله اخیر', amDRec: 'سابقه برنامه', amDRecSub: 'روزهای کامل‌شده',
      amDGap: 'فاصله با برنامه {g}', amDNoRaise: 'روز از دست رفته هدف بعدی را بالا نمی‌برد.', amDLegend: '✓ طبق پلکان · ! بالاتر از پلکان · قدیمی‌ترین در چپ',
      amDOpen: 'باز کردن تب', amDNoData: 'هنوز معامله‌ای نیست', amDOfTarget: 'از {t}',
    },
  };
  try { if (typeof I18N === 'object' && I18N) ['en', 'de', 'fa'].forEach(l => { if (I18N[l]) Object.assign(I18N[l], TXT[l]); }); } catch (_) {}

  /* ---------- helpers ---------- */
  function tt(key, map) {
    let s = TXT.en[key] || key;
    try { if (typeof t === 'function') { const v = t(key); if (v && v !== key) s = v; } } catch (_) {}
    const rtl = isRtl();
    if (map) Object.keys(map).forEach(k => { const v = map[k]; s = s.split('{' + k + '}').join(rtl ? '\u2066' + v + '\u2069' : v); });
    return s;
  }
  // Numbers and dollar amounts inside Persian text are wrapped as left-to-right islands, so a minus sign stays in front of its figure.
  function isRtl() { try { return (document.getElementById('htmlRoot') || document.documentElement).getAttribute('dir') === 'rtl'; } catch (_) { return false; } }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
  const r2 = v => Math.round(v * 100) / 100;
  const money = (v, sign) => {
    const a = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const out = (v < 0 ? '-' : (sign ? '+' : '')) + '$' + a;
    return isRtl() ? '\u2066' + out + '\u2069' : out;
  };
  const cls = v => (v > 0.004 ? 'pos' : v < -0.004 ? 'neg' : 'flat');
  const dayLabel = key => {
    const d = new Date(key + 'T00:00:00');
    return isNaN(d.getTime()) ? key : d.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
  };

  function load() {
    try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && typeof o === 'object') return Object.assign({}, DEF, o); } catch (_) {}
    return Object.assign({}, DEF);
  }
  const S = load();
  let sel = null, bound = null, M = null, saveT = null, repT = 0, rootId = null;
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) {} }
  function saveSoon() { clearTimeout(saveT); saveT = setTimeout(() => { saveT = null; save(); }, 250); }
  function sane() {
    S.start = Math.min(5, Math.max(0.05, num(S.start) || DEF.start));
    S.step = Math.min(2, Math.max(0, Number.isFinite(num(S.step)) ? num(S.step) : DEF.step));
    S.max = Math.min(10, Math.max(S.start, num(S.max) || DEF.max));
    S.tol = Math.min(100, Math.max(0, Number.isFinite(num(S.tol)) ? num(S.tol) : DEF.tol));
    if (RULES.indexOf(S.rule) < 0) S.rule = DEF.rule;
  }

  /* ---------- the ladder ---------- */
  // The risk allowed on the next trade. k = ladder step, pl = profit of the day so far.
  function ladderRisk(start, k, pl, target, limit) {
    const u = start * S.start / 100, stepAmt = start * S.step / 100, mx = start * S.max / 100;
    let r = Math.min(u + k * stepAmt, mx);
    if (S.rule === 'house') r = Math.min(r, Math.max(u, 0.5 * Math.max(0, pl)));
    r = Math.min(r, (target - pl) / 2, limit + pl);
    return r2(Math.max(0, r));
  }
  function kMax() { return S.step > 0 ? Math.max(0, Math.ceil((S.max - S.start) / S.step - 1e-9)) : 0; }
  function kAfter(k, win) {
    if (win) return Math.min(k + 1, kMax());
    if (S.rule === 'reset') return 0;
    if (S.rule === 'two') return Math.max(0, k - 2);
    if (S.rule === 'house') return k;
    return Math.max(0, k - 1);
  }
  const lotOf = (risk, stop) => (risk > 0 && stop > 0 ? Math.max(0.01, Math.floor(risk / (100 * stop) * 100 + 1e-9) / 100) : 0);

  /* ---------- reading the app ---------- */
  function compCfg() {
    let c = null;
    try { if (typeof lxCompCfg === 'function') c = lxCompCfg(); } catch (_) {}
    if (!c) { try { c = JSON.parse(localStorage.getItem('ledger_xau_compound_v1') || '{}'); } catch (_) { c = {}; } }
    return Object.assign({ capital: 5000, rate: 3, maxLoss: 2, risk: 1, unit: 0.03, stop: 0 }, c || {});
  }
  function usualStop(cfg) {
    try { if (typeof lxToday === 'function') { const t0 = lxToday(); if (t0 && t0.stop > 0) return t0.stop; } } catch (_) {}
    if (cfg.stop > 0) return cfg.stop;
    const unit = cfg.unit > 0 ? cfg.unit : 0;
    return unit > 0 ? ((cfg.capital || 0) * (cfg.risk || 0) / 100) / (unit * 100) : 0;
  }
  function todayKey() {
    try { return getNYDateTimeParts().dateStr; } catch (_) { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  }
  function campsByDay() {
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
  function timeOf(c) {
    try {
      const v = mtAnTime(c.openTime || c.closeTime);
      return Number.isFinite(v) ? new Date(v).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
    } catch (_) { return '—'; }
  }

  /* ---------- one day ---------- */
  function buildDay(key, entry, start, camps, ist, cfg, stop, isToday) {
    const target = entry.targetVal;
    const limit = cfg.maxLoss > 0 ? start * cfg.maxLoss / 100 : Infinity;
    let k = 0, pl = 0, follow = 0, checked = 0, cf = 0, anyOff = false;
    const rows = [];
    camps.forEach(c => {
      const real = num(c.realizedPl), vol = num(c.volume);
      const plNow = Number.isFinite(real) ? real : 0;
      const done = pl >= target - 0.005 || pl <= -limit + 0.005;
      const lr = done ? 0 : ladderRisk(start, k, pl, target, limit);
      const ll = lotOf(lr, stop);
      let check = 'na', scaled = plNow;
      if (done) { check = 'after'; scaled = 0; anyOff = true; if (stop > 0 && vol > 0) checked++; }
      else if (stop > 0 && vol > 0 && ll > 0) {
        checked++;
        if (vol <= ll * (1 + S.tol / 100) + 0.0051) { check = vol < ll - 0.0051 ? 'below' : 'on'; follow++; }
        else { check = 'above'; anyOff = true; scaled = plNow * (ll / vol); }
      }
      cf += scaled;
      pl = r2(pl + plNow);
      rows.push({ id: c.id, time: timeOf(c), dir: c.direction || '—', vol, ladLot: ll, ladRisk: lr, youRisk: (stop > 0 && vol > 0) ? vol * 100 * stop : NaN, pl: plNow, run: pl, check, over: (check === 'above' ? vol - ll : 0) });
      k = kAfter(k, plNow > 0);
    });
    let status = 'none';
    if (ist !== null) {
      if (ist >= target - 0.005) status = 'target';
      else if (ist <= -limit + 0.005) status = 'limit';
      else status = isToday ? 'run' : 'below';
    } else if (isToday) status = 'run';
    return { key, start, target, limit, ist, gap: ist === null ? null : ist - target, n: camps.length, follow, checked, rows, cf: r2(cf), anyOff, status, k, pl, isToday,
             planEnd: entry.base + entry.targetVal, planBase: entry.base };
  }

  // A day counts as finished when it is in the past, or today with the target or the daily limit reached.
  const isDone = d => d.ist !== null && (!d.isToday || d.status === 'target' || d.status === 'limit');

  /* ---------- the whole model ---------- */
  function model() {
    sane();
    let chain = {};
    try { chain = typeof computeChain === 'function' ? computeChain() : {}; } catch (_) { chain = {}; }
    const keys = Object.keys(chain).filter(k => k.indexOf('__') !== 0).sort();
    const cfg = compCfg(), stop = usualStop(cfg), today = todayKey();
    const by = campsByDay();
    let bal = Number(typeof accountSize !== 'undefined' ? accountSize : 0) > 0 ? Number(accountSize) : (cfg.capital || 0);
    const bal0 = bal;
    const days = [], future = [], trades = [];
    keys.forEach(key => {
      const e = chain[key];
      if (key > today) { if (future.length < FUTURE_DAYS) future.push({ key, planEnd: e.base + e.targetVal, target: e.targetVal }); return; }
      const camps = by[key] || [];
      let ist = null;
      try {
        const cd = (typeof calendarData === 'object' && calendarData) ? calendarData[key] : null;
        if (cd && cd.pnl !== undefined && cd.pnl !== null && cd.pnl !== '' && Number.isFinite(Number(cd.pnl))) ist = Number(cd.pnl);
      } catch (_) {}
      if (ist === null && camps.length) ist = r2(camps.reduce((a, c) => a + (Number.isFinite(num(c.realizedPl)) ? num(c.realizedPl) : 0), 0));
      const d = buildDay(key, e, bal, camps, ist, cfg, stop, key === today);
      d.istEnd = bal + (ist === null ? 0 : ist);
      if (ist !== null) bal += ist;
      days.push(d);
      d.rows.forEach(r => trades.push({ day: key, check: r.check, id: r.id }));
    });
    const planStart = keys.length ? chain[keys[0]].base : bal0;
    return { cfg, stop, today, keys, days, future, trades, bal0, planStart, startDay: (typeof calStartDay !== 'undefined' ? calStartDay : ''), bal };
  }

  function nextTrade(m) {
    const d = m.days.length ? m.days[m.days.length - 1] : null;
    if (!d || !d.isToday) return { none: true };
    if (d.pl >= d.target - 0.005) return { stopped: 'target', d };
    if (d.pl <= -d.limit + 0.005) return { stopped: 'limit', d };
    const r = ladderRisk(d.start, d.k, d.pl, d.target, d.limit);
    const lossK = kAfter(d.k, false);
    const rl = ladderRisk(d.start, lossK, d.pl - r, d.target, d.limit);
    return { d, risk: r, pct: d.start > 0 ? r / d.start * 100 : 0, lot: lotOf(r, m.stop), toGo: d.target - d.pl, lossPct: d.start > 0 ? rl / d.start * 100 : 0 };
  }

  /* ---------- summary for the Dashboard ---------- */
  function summary() {
    let m;
    try { m = model(); } catch (_) { return null; }
    if (!m || !m.keys.length) return null;
    const nt = nextTrade(m);
    const done = m.days.filter(isDone);
    const hit = done.filter(d => d.status === 'target').length;
    let gap = null;
    if (done.length) { const last = done[done.length - 1]; gap = last.istEnd - last.planEnd; }
    const last10 = m.trades.slice(-10);
    const fol = last10.filter(x => x.check === 'on' || x.check === 'below').length;
    const chk = last10.filter(x => x.check !== 'na').length;
    return { next: nt, today: m.days.length && m.days[m.days.length - 1].isToday ? m.days[m.days.length - 1] : null, last10, fol, chk, record: { done: done.length, hit, gap }, stop: m.stop };
  }

  /* ---------- painting ---------- */
  function checkText(r) {
    if (r.check === 'on') return tt('amOn');
    if (r.check === 'below') return tt('amBelow');
    if (r.check === 'above') return tt('amAbove', { x: r.over.toFixed(2) });
    if (r.check === 'after') return tt('amAfter');
    return tt('amNa');
  }
  const stText = s => tt({ target: 'amStTarget', limit: 'amStLimit', below: 'amStBelow', run: 'amStRun', none: 'amStNone' }[s] || 'amStNone');
  const stIcon = s => ({ target: '✓ ', limit: '■ ', below: '', run: '… ', none: '' }[s] || '');

  function paintSettings() {
    const m = M, cfg = m.cfg;
    const line = tt('amLine', { d: m.startDay || '—', r: Number(cfg.rate).toFixed(1).replace(/\.0$/, ''), m: Number(cfg.maxLoss).toFixed(1).replace(/\.0$/, ''), s: m.stop > 0 ? '$' + m.stop.toFixed(2) : '—' });
    const inp = (id, label, val, step, min) => `<div class="am-f"><label for="${id}">${esc(label)}</label><input id="${id}" type="number" class="mono-keep" step="${step}" min="${min}" value="${esc(val)}" data-am-set="${id.replace('amS_', '')}"></div>`;
    const opts = RULES.map(r => `<option value="${r}"${S.rule === r ? ' selected' : ''}>${esc(tt('amRule' + r.charAt(0).toUpperCase() + r.slice(1)))}</option>`).join('');
    document.getElementById('amSet').innerHTML =
      `<div class="am-hd"><h3>${esc(tt('amSetTitle'))}</h3><span class="am-tag">${esc(tt('amFromComp'))}</span></div>`
      + `<div class="am-line"><span>${esc(line)}</span><button type="button" class="am-btn" data-am-act="plan">${esc(tt('amEdit'))}</button></div>`
      + `<div class="am-form">`
      + inp('amS_start', tt('amStart'), S.start, '0.05', '0.05') + inp('amS_step', tt('amStep'), S.step, '0.05', '0') + inp('amS_max', tt('amMax'), S.max, '0.1', '0.1')
      + `<div class="am-f"><label for="amS_rule">${esc(tt('amRule'))}</label><select id="amS_rule" data-am-set="rule">${opts}</select></div>`
      + inp('amS_tol', tt('amTol'), S.tol, '5', '0')
      + `<div class="am-f"><label>${esc(tt('amReward'))}</label><div class="am-fixed mono-keep">1 : 2</div></div></div>`
      + (m.stop > 0 ? '' : `<div class="am-warn">${esc(tt('amNoStop'))}</div>`);
  }

  function paintKpis() {
    const m = M, completed = m.days.filter(isDone);
    const last = completed.length ? completed[completed.length - 1] : null;
    const istBal = last ? last.istEnd : m.bal0, sollBal = last ? last.planEnd : m.planStart;
    const gap = istBal - sollBal;
    const hit = completed.filter(d => d.status === 'target').length;
    let f = 0, c = 0;
    m.days.forEach(d => { f += d.follow; c += d.checked; });
    const box = (lbl, big, bigCls, foot) => `<div class="am-kpi"><div class="am-k-l">${esc(lbl)}</div><div class="am-k-v mono-keep ${bigCls}">${big}</div><div class="am-k-f">${foot}</div></div>`;
    const after = last ? tt('amKAfter', { d: dayLabel(last.key) }) : '—';
    document.getElementById('amKpis').innerHTML =
      box(tt('amKSoll'), money(sollBal), 'gold', esc(after))
      + box(tt('amKIst'), money(istBal), '', esc(after))
      + box(tt('amKGap'), money(gap, true), cls(gap), esc(completed.length + ' ' + tt('amDRecSub')))
      + box(tt('amKDays'), esc(tt('amOfN', { a: hit, b: completed.length })), '', esc(tt('amDRecSub')))
      + box(tt('amKFollow'), c ? esc(tt('amOfN', { a: f, b: c })) : '—', c && f / c < 0.7 ? 'neg' : '', esc(tt('amTradesW')));
  }

  function cardW(id, fb) { const el = document.getElementById(id); const w = el ? el.clientWidth - 32 : 0; return Math.max(360, Math.round(w || fb)); }
  let CH = null;
  function paintChart() {
    const m = M, host = document.getElementById('amChart');
    if (!host) return;
    const pts = [{ lab: '', soll: m.planStart, ist: m.bal0, k: 'start' }];
    let ist = m.bal0;
    m.days.forEach(d => { ist = d.istEnd; pts.push({ lab: d.key, soll: d.planEnd, ist, k: d.key, run: !isDone(d) && d.isToday }); });
    m.future.forEach(f => pts.push({ lab: f.key, soll: f.planEnd, ist: null, k: f.key }));
    if (pts.length < 2) { host.innerHTML = `<div class="am-empty-s">${esc(tt('amChartEmpty'))}</div>`; CH = null; return; }
    const vals = pts.flatMap(p => (p.ist === null ? [p.soll] : [p.soll, p.ist]));
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = (hi - lo || hi * 0.01 || 1) * 0.12; lo -= pad; hi += pad;
    const W = cardW('amChartCard', 680), H = 230, P = { top: 16, right: 18, bottom: 28, left: 66 };
    const pw = W - P.left - P.right, ph = H - P.top - P.bottom;
    const X = i => P.left + (pts.length > 1 ? i / (pts.length - 1) * pw : 0);
    const Y = v => P.top + ph - (v - lo) / (hi - lo) * ph;
    let g = '';
    for (let q = 0; q <= 3; q++) {
      const v = lo + (hi - lo) * q / 3, y = Y(v);
      g += `<line class="am-grid" x1="${P.left}" y1="${y.toFixed(1)}" x2="${P.left + pw}" y2="${y.toFixed(1)}"/><text class="am-tx" x="${P.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${esc('$' + Math.round(v).toLocaleString('en-US'))}</text>`;
    }
    const pathOf = (f, upto) => pts.slice(0, upto).map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(f(p)).toFixed(1)).join(' ');
    const nIst = pts.findIndex(p => p.ist === null);
    g += `<path class="am-line-soll" d="${pathOf(p => p.soll, pts.length)}"/>`;
    g += `<path class="am-line-ist" d="${pathOf(p => p.ist, nIst < 0 ? pts.length : nIst)}"/>`;
    g += `<line class="am-vline" id="amV" y1="${P.top}" y2="${P.top + ph}" hidden/>`;
    pts.forEach((p, i) => {
      const show = i === 0 || i === pts.length - 1 || (pts.length > 8 && i % Math.ceil(pts.length / 6) === 0);
      if (show && p.lab) g += `<text class="am-tx" x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(dayLabel(p.lab))}</text>`;
    });
    const colW = pw / Math.max(1, pts.length - 1);
    pts.forEach((p, i) => { g += `<rect class="am-hit" data-am-i="${i}" x="${Math.max(P.left, X(i) - colW / 2).toFixed(1)}" y="${P.top}" width="${colW.toFixed(1)}" height="${ph}"/>`; });
    CH = { pts, X };
    host.innerHTML = `<div class="am-read" id="amRead"></div><div class="am-chart"><svg viewBox="0 0 ${W} ${H}" class="am-svg" role="img" aria-label="${esc(tt('amChartT'))}">${g}</svg></div>`;
    readAt(defIdx(), false);
  }
  function defIdx() {
    if (!CH) return 0;
    let i = CH.pts.length - 1;
    while (i > 0 && (CH.pts[i].ist === null || CH.pts[i].run)) i--;
    return i;
  }
  function readAt(i, mark) {
    if (!CH || !CH.pts[i]) return;
    const p = CH.pts[i], el = document.getElementById('amRead');
    if (el) {
      el.innerHTML = `<b>${i === 0 ? '—' : esc(dayLabel(p.lab)) + (p.run ? ' …' : '')}</b>`
        + `<span>${esc(tt('amSoll'))}: <b class="gold">${esc(money(p.soll))}</b></span>`
        + (p.ist === null ? '' : `<span>${esc(tt('amIst'))}: <b>${esc(money(p.ist))}</b></span><span>${esc(tt('amColGap'))}: <b class="${cls(p.ist - p.soll)}">${esc(money(p.ist - p.soll, true))}</b></span>`);
    }
    const v = document.getElementById('amV');
    if (v) { if (mark) { v.setAttribute('x1', CH.X(i).toFixed(1)); v.setAttribute('x2', CH.X(i).toFixed(1)); v.removeAttribute('hidden'); } else v.setAttribute('hidden', ''); }
  }

  function paintDays() {
    const m = M, host = document.getElementById('amDays');
    const rows = m.days.slice().reverse().map(d => {
      const ladder = d.checked ? tt('amOfN', { a: d.follow, b: d.checked }) : '—';
      return `<tr class="am-row${d.key === sel ? ' sel' : ''}${d.isToday ? ' today' : ''}" data-am-day="${esc(d.key)}">`
        + `<td>${esc(dayLabel(d.key))}${d.isToday ? ' <span class="am-pill">·</span>' : ''}</td>`
        + `<td class="n">${esc(money(d.start))}</td><td class="n">${esc(money(d.target))}</td>`
        + `<td class="n ${d.ist === null ? '' : cls(d.ist)}">${d.ist === null ? '—' : esc(money(d.ist, true))}</td>`
        + `<td class="n ${d.gap === null || !isDone(d) ? '' : cls(d.gap)}">${d.gap === null || !isDone(d) ? '—' : esc(money(d.gap, true))}</td>`
        + `<td class="n">${esc(ladder)}</td><td>${esc(stIcon(d.status) + stText(d.status))}</td></tr>`;
    }).join('');
    host.innerHTML = `<div class="am-hd"><h3>${esc(tt('amDaysT'))}</h3><span class="am-tag">${esc(tt('amClick'))}</span></div>`
      + `<div class="am-tblwrap"><table class="am-tbl"><thead><tr><th>${esc(tt('amColDay'))}</th><th class="n">${esc(tt('amColStart'))}</th><th class="n">${esc(tt('amColTarget'))}</th><th class="n">${esc(tt('amColIst'))}</th><th class="n">${esc(tt('amColGap'))}</th><th class="n">${esc(tt('amColLadder'))}</th><th>${esc(tt('amColEnded'))}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function paintDetail() {
    const m = M, host = document.getElementById('amDetail');
    const d = m.days.find(x => x.key === sel);
    if (!d) { host.innerHTML = ''; return; }
    let body;
    if (!d.rows.length) body = `<div class="am-empty-s">${esc(tt('amDetEmpty'))}</div>`;
    else {
      const rows = d.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.time)}</td><td>${esc(r.dir)}</td>`
        + `<td class="n">${Number.isFinite(r.vol) ? r.vol.toFixed(2) : '—'}</td><td class="n">${r.ladLot > 0 ? r.ladLot.toFixed(2) : '—'}</td>`
        + `<td class="n">${Number.isFinite(r.youRisk) ? esc(money(r.youRisk)) : '—'}</td><td class="n">${r.ladRisk > 0 ? esc(money(r.ladRisk)) : '—'}</td>`
        + `<td class="n ${cls(r.pl)}">${esc(money(r.pl, true))}</td><td><span class="am-chip ${r.check}">${esc(checkText(r))}</span></td></tr>`).join('');
      body = `<div class="am-tblwrap"><table class="am-tbl"><thead><tr><th>${esc(tt('amColNo'))}</th><th>${esc(tt('amColTime'))}</th><th>${esc(tt('amColDir'))}</th><th class="n">${esc(tt('amColYou'))}</th><th class="n">${esc(tt('amColLad'))}</th><th class="n">${esc(tt('amColYouR'))}</th><th class="n">${esc(tt('amColLadR'))}</th><th class="n">${esc(tt('amColRes'))}</th><th>${esc(tt('amColCheck'))}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
      body += `<div class="am-sent">${d.anyOff && d.ist !== null ? esc(tt('amCf', { a: money(d.cf), b: money(d.ist) })) : esc(tt('amAllOn'))}</div>`;
    }
    host.innerHTML = `<div class="am-hd"><h3>${esc(tt('amDetT', { d: dayLabel(d.key) }))}</h3></div>` + body;
  }

  function paintNext() {
    const m = M, host = document.getElementById('amNext'), n = nextTrade(m);
    let inner;
    if (n.none) inner = `<div class="am-sent flat">${esc(tt('amNextNoDay'))}</div>`;
    else if (n.stopped) inner = `<div class="am-big ${n.stopped === 'target' ? 'pos' : 'neg'}">${esc(tt('amNextStopT'))}</div><div class="am-sent">${esc(tt(n.stopped === 'target' ? 'amNextTarget' : 'amNextLimit'))}</div>`;
    else {
      const d = n.d, free = d.limit === Infinity ? null : d.limit + d.pl;
      inner = `<div class="am-nextrow"><span class="am-big mono-keep">${esc(tt('amNextRisk', { p: n.pct.toFixed(2).replace(/0$/, ''), m: money(n.risk) }))}</span>`
        + `<span class="am-soft">${esc(n.lot > 0 ? tt('amNextLot', { l: n.lot.toFixed(2), s: '$' + m.stop.toFixed(2) }) : tt('amNextNoLot'))}</span></div>`
        + `<div class="am-sent">${esc(tt('amNextMeta', { a: money(d.pl, true), b: money(d.target), c: money(Math.max(0, d.target - d.pl)), d: d.limit === Infinity ? '—' : money(-d.limit), e: free === null ? '—' : money(Math.max(0, free)) }))}</div>`
        + `<div class="am-sent">${esc(tt('amNextLoss', { p: n.lossPct.toFixed(2).replace(/0$/, '') }))}</div>`;
    }
    host.innerHTML = `<div class="am-hd"><h3>${esc(tt('amNextT'))}</h3></div>` + inner;
  }

  function paintRest() { paintKpis(); paintChart(); paintDays(); paintDetail(); paintNext(); }

  function emptyState(host) {
    host.innerHTML = `<div class="dash-wrap am-wrap"><div class="am-card am-emptyc"><h3>${esc(tt('amEmptyT'))}</h3><p>${esc(tt('amEmptyB'))}</p><button type="button" class="am-btn pri" data-am-act="plan">${esc(tt('amOpenPlan'))}</button></div></div>`;
  }

  function render(id) {
    rootId = id || rootId || 'antimartRoot';
    const host = document.getElementById(rootId);
    if (!host) return;
    try { M = model(); } catch (e) { M = null; host.innerHTML = `<div class="dash-wrap am-wrap"><div class="am-card"><p>${esc(String(e && e.message || e))}</p></div></div>`; return; }
    if (!M.keys.length) { emptyState(host); bind(host); return; }
    if (!sel || !M.days.some(d => d.key === sel)) {
      const t0 = M.days.filter(d => d.isToday)[0] || M.days.filter(d => d.n > 0).slice(-1)[0] || M.days.slice(-1)[0];
      sel = t0 ? t0.key : null;
    }
    host.innerHTML = `<div class="dash-wrap am-wrap">`
      + `<div class="am-sub">${esc(tt('amSubtitle'))}</div>`
      + `<div class="am-card" id="amSet"></div>`
      + `<div class="am-kpis" id="amKpis"></div>`
      + `<div class="am-card" id="amChartCard"><div class="am-hd"><h3>${esc(tt('amChartT'))}</h3><div class="am-leg"><span><i class="am-ln ist"></i>${esc(tt('amIst'))}</span><span><i class="am-ln soll"></i>${esc(tt('amSoll'))}</span></div></div><div id="amChart"></div></div>`
      + `<div class="am-card" id="amDays"></div>`
      + `<div class="am-card" id="amDetail"></div>`
      + `<div class="am-card" id="amNext"></div>`
      + `<div class="am-note">${esc(tt('amNote'))}</div></div>`;
    paintSettings(); paintRest(); bind(host);
  }

  function bind(host) {
    if (bound === host) return;
    bound = host;
    host.addEventListener('click', e => {
      const act = e.target.closest('[data-am-act]');
      if (act && act.dataset.amAct === 'plan') { try { if (typeof activateTab === 'function') activateTab('calendar'); } catch (_) {} return; }
      const row = e.target.closest('[data-am-day]');
      if (row) { sel = row.dataset.amDay; paintDays(); paintDetail(); }
    });
    host.addEventListener('input', e => {
      const el = e.target.closest('[data-am-set]');
      if (!el) return;
      const k = el.dataset.amSet;
      S[k] = k === 'rule' ? el.value : Number(el.value);
      saveSoon();
      clearTimeout(repT);
      repT = setTimeout(() => { try { M = model(); paintRest(); } catch (_) {} }, 180);
    });
    host.addEventListener('mouseover', e => {
      const h = e.target.closest('[data-am-i]');
      if (h) readAt(+h.dataset.amI, true);
    });
    host.addEventListener('mouseleave', () => { if (CH) readAt(defIdx(), false); });
  }

  let rz = 0;
  window.addEventListener('resize', () => {
    clearTimeout(rz);
    rz = setTimeout(() => {
      const p = document.getElementById('panel-antimart');
      if (p && p.classList.contains('active') && M) paintChart();
    }, 160);
  });

  window.LedgerAntiMart = { render, summary, _model: model, _ladderRisk: ladderRisk, _state: S };
})();
