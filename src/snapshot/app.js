'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const snap = window.snap;
  const FONT = '"Vazirmatn","SF Arabic","Geeza Pro","Noto Naskh Arabic",Inter,Arial,sans-serif';
  const GOLD = '#E8B94A';

  const cv = $('#cv'), stage = $('#stage');
  const st = {
    layout: 'single',        // single | side | stack | grid | rows
    slots: [null, null, null, null],   // decoded pictures
    names: ['', '', '', ''],
    pos: null,               // null = bottom left; else { x, y } = top-left of the text card, as fractions of the whole image
    bw: 40, bh: 14,          // box width / height in % of the picture
    fit: 'box',              // auto-fit: off | box (box follows text) | text (letters fit box)
    alpha: 0.93,             // text card opacity
    timeOn: true,            // print the New York time on the picture
    scale: 1.5,              // text size, % of the image width
    box: null,               // last drawn text card (image pixels), for dragging
    rects: [],               // last drawn picture slots (image pixels)
    cfg: { apiId: '', hasHash: false, link: '', label: '', account: null, watchFolder: '', ledgerCopy: true, link2: '', label2: '', send2: false, link3: '', label3: '', send3: false, send1: true },
    watchOn: false,
    pick: null,              // slot an Open… dialog is meant for
    sending: false,
  };
  try { const v = parseFloat(localStorage.getItem('snap.scale')); if (v >= 0.8 && v <= 4) st.scale = v; } catch {}
  $('#size').value = String(st.scale);
  try { if (localStorage.getItem('snap.timeOn') === '0') st.timeOn = false; const nb = parseFloat(localStorage.getItem('snap.bw')), nh = parseFloat(localStorage.getItem('snap.bh')), nf = localStorage.getItem('snap.fit'); if (nb >= 15 && nb <= 95) st.bw = nb; if (nh >= 5 && nh <= 60) st.bh = nh; if (['off', 'box', 'text'].includes(nf)) st.fit = nf; const al = parseFloat(localStorage.getItem('snap.alpha')); if (al >= 0.15 && al <= 1) st.alpha = al; } catch {}
  $('#alpha').value = String(st.alpha); $('#bw').value = String(st.bw); $('#bh').value = String(st.bh);
  const paintFit = () => {
    document.querySelectorAll('#fit button').forEach((b) => b.classList.toggle('on', b.dataset.fit === st.fit));
    const dis = (id, off) => { const row = $(id).closest('.sr'); row.classList.toggle('off', off); $(id).disabled = off; };
    dis('#size', st.fit === 'text'); dis('#bw', st.fit === 'box'); dis('#bh', st.fit === 'box');
  };
  document.querySelectorAll('#fit button').forEach((b) => b.addEventListener('click', () => { st.fit = b.dataset.fit; try { localStorage.setItem('snap.fit', st.fit); } catch {} paintFit(); render(); }));
  $('#bw').addEventListener('input', (e) => { st.bw = +e.target.value; try { localStorage.setItem('snap.bw', String(st.bw)); } catch {} render(); });
  $('#bh').addEventListener('input', (e) => { st.bh = +e.target.value; try { localStorage.setItem('snap.bh', String(st.bh)); } catch {} render(); });
  const paintSl = () => { $('#sizev').textContent = (+$('#size').value).toFixed(1) + ' %'; $('#alphav').textContent = Math.round(+$('#alpha').value * 100) + ' %'; $('#bwv').textContent = Math.round(+$('#bw').value) + ' %'; $('#bhv').textContent = Math.round(+$('#bh').value) + ' %'; };
  $('#size').addEventListener('input', paintSl); $('#alpha').addEventListener('input', paintSl); $('#bw').addEventListener('input', paintSl); $('#bh').addEventListener('input', paintSl); paintSl(); paintFit();
  $('#alpha').addEventListener('input', (e) => { st.alpha = parseFloat(e.target.value); try { localStorage.setItem('snap.alpha', String(st.alpha)); } catch {} render(); });

  /* ---------- screenshot time, always New York ---------- */
  function nycParts(ms) {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms))) p[x.type] = x.value;
    return { date: `${p.month} ${p.day}, ${p.year}`, time: `${p.hour}:${p.minute}` };
  }
  // the box shows "Nov 29, 2026"; the picture gets "2026 Nov. 29"
  function printDate(d) {
    const m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(d.trim());
    return m ? `${m[3]} ${m[1]}${m[1] === 'May' ? '' : '.'} ${m[2]}` : d.trim();
  }
  let autoMs = 0;
  function paintAuto() {
    const a = nycParts(autoMs || Date.now());
    $('#timereset').classList.toggle('on', $('#timehm').value.trim() === a.time && $('#timedate').value.trim() === a.date);
  }
  function setAutoTime(ms) { autoMs = ms || Date.now(); const a = nycParts(autoMs); $('#timehm').value = a.time; $('#timedate').value = a.date; paintAuto(); }
  const timeText = () => {
    if (!st.timeOn) return '';
    const d = printDate($('#timedate').value), t = $('#timehm').value.trim();
    return [d, t ? t + ' NYC' : ''].filter(Boolean).join(' | ');
  };

  /* ---------- layout of the picture(s) ---------- */
  const LAYOUTS = { single: { c: 1, r: 1 }, side: { c: 2, r: 1 }, stack: { c: 1, r: 2 }, grid: { c: 2, r: 2 }, rows: { c: 1, r: 3 } };
  const slotCount = () => LAYOUTS[st.layout].c * LAYOUTS[st.layout].r;
  const filledSlots = () => Array.from({ length: slotCount() }, (_, i) => i).filter((i) => st.slots[i]);

  // Every layout is a grid of equal cells; the size of the first picture sets the cell size.
  function layoutPics(preview) {
    const def = LAYOUTS[st.layout], n = def.c * def.r, filled = filledSlots();
    if (!filled.length && !preview) return null;
    if (!preview && filled.length === 1) { const b = st.slots[filled[0]]; return { W: b.width, H: b.height, rects: [{ i: filled[0], x: 0, y: 0, w: b.width, h: b.height, b }] }; }
    if (n === 1) { const b = st.slots[0]; return b ? { W: b.width, H: b.height, rects: [{ i: 0, x: 0, y: 0, w: b.width, h: b.height, b }] } : null; }
    const ref = filled.length ? st.slots[filled[0]] : null;
    let cw = ref ? ref.width : 1600, ch = ref ? ref.height : 1000;
    let gap = Math.max(6, Math.round(Math.min(cw, ch) * 0.012));
    let W = def.c * cw + gap * (def.c - 1), H = def.r * ch + gap * (def.r - 1);
    const k = Math.min(1, 4800 / W, 4800 / H); // keep the file a sane size
    if (k < 1) { cw = Math.round(cw * k); ch = Math.round(ch * k); gap = Math.round(gap * k); W = def.c * cw + gap * (def.c - 1); H = def.r * ch + gap * (def.r - 1); }
    const rects = [];
    for (let i = 0; i < n; i++) rects.push({ i, x: (i % def.c) * (cw + gap), y: Math.floor(i / def.c) * (ch + gap), w: cw, h: ch, b: st.slots[i] });
    return { W, H, rects };
  }

  function wrap(c, text, maxW) {
    const out = [];
    for (const para of String(text).replace(/\r/g, '').split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); continue; }
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (line && c.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
      }
      out.push(line);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  }

  function drawPlaceholder(c, r) {
    c.fillStyle = '#15171b'; c.fillRect(r.x, r.y, r.w, r.h);
    const inset = r.h * 0.03;
    c.save();
    c.setLineDash([r.h * 0.02, r.h * 0.015]); c.lineWidth = Math.max(2, r.h * 0.004); c.strokeStyle = '#3a3c41';
    c.strokeRect(r.x + inset, r.y + inset, r.w - inset * 2, r.h - inset * 2);
    c.setLineDash([]);
    c.fillStyle = '#9a9ca3'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `500 ${Math.round(r.h * 0.05)}px Inter, system-ui, sans-serif`;
    c.fillText(`Drop picture ${r.i + 1} here`, r.x + r.w / 2, r.y + r.h / 2 - r.h * 0.03);
    c.font = `400 ${Math.round(r.h * 0.032)}px Inter, system-ui, sans-serif`;
    c.fillText('or click to choose', r.x + r.w / 2, r.y + r.h / 2 + r.h * 0.035);
    c.restore();
  }

  function drawCard(c, W, H) {
    const text = $('#txt').value, tm = timeText();
    if (!text.trim() && !tm) return null;
    let fs = Math.max(10, W * st.scale / 100);
    const margin = W * 0.02, bw = W * st.bw / 100, bh = H * st.bh / 100;
    const fitBox = st.fit === 'box';
    if (st.fit === 'text') {           // biggest letters that still fit inside the box
      const need = (f) => {
        c.save(); c.font = `600 ${f}px ${FONT}`; c.direction = 'rtl';
        const L = text.trim() ? wrap(c, text, Math.max(40, bw - 2 * f * 0.7)) : []; c.restore();
        const t = f * 0.8;
        return L.length * f * 1.6 + (tm ? t * 1.6 + (L.length ? f * 0.25 : 0) : 0) + 2 * f * 0.7;
      };
      let lo = 10, hi = Math.max(12, W * 0.1);
      for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (need(mid) <= bh) lo = mid; else hi = mid; }
      fs = lo;
    }
    const pad = fs * 0.7, lh = fs * 1.6;
    c.save();
    c.font = `600 ${fs}px ${FONT}`;
    c.direction = 'rtl';
    const lines = text.trim() ? wrap(c, text, fitBox ? W * 0.5 - pad * 2 : Math.max(40, bw - pad * 2)) : [];
    let tw = 0;
    for (const l of lines) tw = Math.max(tw, c.measureText(l).width);
    const tfs = fs * 0.8, tlh = tfs * 1.6;
    let tmw = 0;
    if (tm) { c.save(); c.direction = 'ltr'; c.font = `600 ${tfs}px Inter, system-ui, sans-serif`; tmw = c.measureText(tm).width; c.restore(); }
    const tmh = tm ? tlh + (lines.length ? fs * 0.25 : 0) : 0;
    tw = Math.max(tw, tmw);
    const w = fitBox ? tw + pad * 2 : bw, h = fitBox ? lines.length * lh + tmh + pad * 2 : bh;
    let x, y;
    if (st.pos) { x = st.pos.x * W; y = st.pos.y * H; } else { x = margin; y = H - margin - h; }
    x = Math.min(Math.max(0, x), Math.max(0, W - w));
    y = Math.min(Math.max(0, y), Math.max(0, H - h));
    c.beginPath();
    c.roundRect(x, y, w, h, fs * 0.5);
    c.fillStyle = `rgba(19,20,22,${st.alpha})`; c.fill();
    c.lineWidth = Math.max(2, fs * 0.07); c.strokeStyle = GOLD; c.stroke();
    if (!fitBox) { c.save(); c.beginPath(); c.roundRect(x + 2, y + 2, w - 4, h - 4, fs * 0.5); c.clip(); }
    c.textBaseline = 'middle';
    let ty = y + pad;
    if (tm) {
      c.save(); c.direction = 'ltr'; c.textAlign = 'right'; c.fillStyle = GOLD;
      c.font = `600 ${tfs}px Inter, system-ui, sans-serif`;
      c.fillText(tm, x + w - pad, ty + tlh / 2);
      ty += tlh;
      if (lines.length) {
        const ly = ty + fs * 0.125;
        c.beginPath(); c.moveTo(x + pad, ly); c.lineTo(x + w - pad, ly);
        c.lineWidth = Math.max(1, fs * 0.04); c.strokeStyle = 'rgba(232,185,74,0.45)'; c.stroke();
        ty += fs * 0.25;
      }
      c.restore();
    }
    c.fillStyle = '#F4EEDF'; c.textAlign = 'right';
    lines.forEach((l, i) => c.fillText(l, x + w - pad, ty + lh * (i + 0.5)));
    if (!fitBox) c.restore();
    c.restore();
    return { x, y, w, h };
  }

  // Draws everything onto `canvas`. preview=true also shows the "drop here" slots; the exported picture never has them.
  function drawTo(canvas, preview) {
    const L = layoutPics(preview);
    if (!L) return null;
    if (canvas.width !== L.W) canvas.width = L.W;
    if (canvas.height !== L.H) canvas.height = L.H;
    const c = canvas.getContext('2d');
    c.fillStyle = '#0B0D11'; c.fillRect(0, 0, L.W, L.H);
    for (const r of L.rects) {
      if (r.b) {
        const k = Math.min(r.w / r.b.width, r.h / r.b.height), dw = r.b.width * k, dh = r.b.height * k;
        c.drawImage(r.b, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
      } else if (preview) drawPlaceholder(c, r);
    }
    return { L, box: drawCard(c, L.W, L.H) };
  }

  function render() {
    const o = drawTo(cv, true);
    st.box = o ? o.box : null; st.rects = o ? o.L.rects : [];
    fit();
  }

  function fit() {
    if (cv.hidden || !cv.width) return;
    const r = stage.getBoundingClientRect();
    const k = Math.min((r.width - 48) / cv.width, (r.height - 48) / cv.height);
    cv.style.width = Math.max(60, cv.width * k) + 'px';
    cv.style.height = Math.max(60, cv.height * k) + 'px';
  }

  /* ---------- what is on screen: buttons, drop hint, file name ---------- */
  const hasPics = () => filledSlots().length > 0;
  function syncView() {
    const showCv = st.layout !== 'single' || !!st.slots[0];
    cv.hidden = !showCv; $('#drop').hidden = showCv;
    $('#send').disabled = st.sending || !hasPics();
    document.querySelectorAll('[data-layout]').forEach((b) => {
      const on = b.dataset.layout === st.layout;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
    const names = filledSlots().map((i) => st.names[i]).filter(Boolean);
    $('#fname').textContent = names.length ? names.join('  +  ') : 'No picture yet';
  }
  function changed() { syncView(); render(); }

  function setLayout(id) {
    // keep the pictures you already have: move them to the front of the new layout
    const keep = st.slots.map((b, i) => (b ? { b, n: st.names[i] } : null)).filter(Boolean);
    st.slots = [null, null, null, null]; st.names = ['', '', '', ''];
    keep.forEach((o, i) => { st.slots[i] = o.b; st.names[i] = o.n; });
    st.layout = id; changed();
  }
  document.querySelectorAll('[data-layout]').forEach((b) => b.addEventListener('click', () => setLayout(b.dataset.layout)));

  // Put a picture in a slot. hint = the slot it was dropped on (or null = next free one).
  function place(bmp, name, hint, when) {
    setAutoTime(when);
    const n = slotCount();
    let i;
    if (n === 1) i = 0;
    else if (hint !== null && hint !== undefined && hint < n) i = hint;
    else {
      i = Array.from({ length: n }, (_, k) => k).find((k) => !st.slots[k]);
      if (i === undefined) { i = 0; for (let k = 1; k < 4; k++) { st.slots[k] = null; st.names[k] = ''; } } // all full → start over with this one
    }
    st.slots[i] = bmp; st.names[i] = name;
    say(''); changed();
  }

  async function loadFile(file, hint) {
    if (!file || !/^image\//.test(file.type || 'image/')) { say('That is not a picture.', 'err'); return; }
    try {
      const bmp = await createImageBitmap(file);
      place(bmp, file.name || 'Pasted picture', hint, file.lastModified);
    } catch { say('Could not open that picture.', 'err'); }
  }

  function clearAll() {
    st.slots = [null, null, null, null]; st.names = ['', '', '', '']; st.pos = null; say(''); changed();
  }

  /* ---------- moving the text card / clicking an empty slot ---------- */
  let drag = null, down = null;
  const toPic = (e) => {
    const r = cv.getBoundingClientRect();
    if (!r.width) return { x: -1, y: -1 };
    return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height };
  };
  const inBox = (p) => st.box && p.x >= st.box.x && p.x <= st.box.x + st.box.w && p.y >= st.box.y && p.y <= st.box.y + st.box.h;
  const slotAt = (p) => { const r = st.rects.find((q) => p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h); return r ? r : null; };

  cv.addEventListener('pointerdown', (e) => {
    const p = toPic(e);
    if (inBox(p)) { drag = { dx: p.x - st.box.x, dy: p.y - st.box.y }; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; }
    else down = { p, cx: e.clientX, cy: e.clientY };
  });
  cv.addEventListener('pointermove', (e) => {
    const p = toPic(e);
    if (!drag) { const s = slotAt(p); cv.style.cursor = inBox(p) ? 'grab' : (s && !s.b ? 'pointer' : 'default'); return; }
    st.pos = { x: (p.x - drag.dx) / cv.width, y: (p.y - drag.dy) / cv.height };
    render();
  });
  const endDrag = (e) => {
    if (drag) { drag = null; try { cv.releasePointerCapture(e.pointerId); } catch {} cv.style.cursor = 'grab'; return; }
    if (down && Math.hypot(e.clientX - down.cx, e.clientY - down.cy) < 5) {
      const s = slotAt(down.p);
      if (s && !s.b) { st.pick = s.i; $('#file').click(); }
    }
    down = null;
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', () => { drag = null; down = null; });
  cv.addEventListener('dblclick', (e) => { if (inBox(toPic(e))) { st.pos = null; render(); } });
  $('#reset').addEventListener('click', () => { st.pos = null; render(); });

  $('#txt').addEventListener('input', render);
  const timeInput = () => { paintAuto(); render(); };
  $('#timehm').addEventListener('input', timeInput); $('#timedate').addEventListener('input', timeInput);
  $('#timereset').addEventListener('click', () => { setAutoTime(autoMs); render(); });
  const timeDis = () => { $('#timehm').disabled = $('#timedate').disabled = !st.timeOn; };
  $('#timeon').checked = st.timeOn; timeDis();
  $('#timeon').addEventListener('change', (e) => {
    st.timeOn = e.target.checked; timeDis();
    try { localStorage.setItem('snap.timeOn', st.timeOn ? '1' : '0'); } catch {}
    render();
  });
  setAutoTime(Date.now());
  $('#txt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } });
  $('#size').addEventListener('input', (e) => {
    st.scale = parseFloat(e.target.value) || 1.5;
    try { localStorage.setItem('snap.scale', String(st.scale)); } catch {}
    render();
  });
  window.addEventListener('resize', fit);

  /* ---------- getting pictures in: drop, paste, open, TradingView folder ---------- */
  ['dragenter', 'dragover'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); stage.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => window.addEventListener(t, (e) => { e.preventDefault(); if (t === 'drop' || e.target === document.documentElement) stage.classList.remove('over'); }));
  window.addEventListener('drop', async (e) => {
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    let hint = null;
    if (slotCount() > 1 && !cv.hidden) { const sl = slotAt(toPic(e)); if (sl) hint = sl.i; }
    const list = files.slice(0, slotCount());
    for (let n = 0; n < list.length; n++) await loadFile(list[n], n === 0 ? hint : null);
  });
  window.addEventListener('paste', (e) => {
    const items = (e.clipboardData && e.clipboardData.items) || [];
    for (const it of items) if (it.kind === 'file' && /^image\//.test(it.type)) { e.preventDefault(); loadFile(it.getAsFile(), null); return; }
  });
  $('#open').addEventListener('click', () => { st.pick = null; $('#file').click(); });
  $('#file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; const h = st.pick; st.pick = null; if (f) loadFile(f, h); });
  $('#clear').addEventListener('click', clearAll);

  snap.onWatchFile(async ({ name, data }) => {
    try { place(await createImageBitmap(new Blob([data])), name, null); say('New picture from TradingView', 'ok'); } catch { /* not a readable image */ }
  });
  snap.onExtText(({ text, mode }) => {
    const t = $('#txt');
    t.value = mode === 'append' && t.value.trim() ? t.value.replace(/\s+$/, '') + '\n' + text : text;
    render(); say('Text received from Vira ✓', 'ok');
  });

  async function setWatch(on) {
    const r = await snap.setWatch(on);
    st.watchOn = !!(r.ok && r.on);
    if (!r.ok || (on && !st.watchOn)) say(r.error || 'Could not start watching.', 'err');
    paintWatch();
  }
  function paintWatch() {
    const b = $('#watch');
    b.classList.toggle('on', st.watchOn); b.setAttribute('aria-pressed', String(st.watchOn));
    b.title = st.watchOn ? 'Watching the TradingView folder — click to stop' : 'Take new TradingView screenshots automatically (click to switch on)';
  }
  $('#watch').addEventListener('click', async () => {
    if (st.watchOn) { await setWatch(false); say('Stopped watching the folder.'); return; }
    if (!st.cfg.watchFolder) {
      const r = await snap.chooseWatchFolder();
      if (!r.ok || !r.folder) return;
      st.cfg.watchFolder = r.folder;
    }
    await setWatch(true);
    if (st.watchOn) say('Watching ' + st.cfg.watchFolder.split('/').pop() + ' — new screenshots land here.', 'ok');
  });

  /* ---------- sending ---------- */
  function say(t, kind) { const m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }

  async function exportPicture() {
    const ex = document.createElement('canvas');
    if (!drawTo(ex, false)) return null;
    const first = filledSlots()[0];
    const base = (st.names[first === undefined ? 0 : first] || 'snapshot').replace(/\.\w+$/, '').replace(/[^\w.\-]+/g, '_') || 'snapshot';
    const png = await new Promise((res) => ex.toBlob(res, 'image/png'));
    if (png && png.size <= 9.5 * 1024 * 1024) return { blob: png, name: base + '.png' };
    const jpg = await new Promise((res) => ex.toBlob(res, 'image/jpeg', 0.92));
    return { blob: jpg, name: base + '.jpg' };
  }

  async function send() {
    if (st.sending || !hasPics()) return;
    if (!st.cfg.account || !(st.cfg.link || st.cfg.link2 || st.cfg.link3)) { say('Set up Telegram first (Settings).', 'err'); goSettings(); return; }
    st.sending = true; syncView(); $('#send').textContent = 'Sending…'; say('');
    try {
      const out = await exportPicture();
      if (!out || !out.blob) throw new Error(out ? 'The picture is too large to send — use a smaller layout.' : 'Nothing to send.');
      const used = filledSlots();
      const r = await snap.send({
        data: await out.blob.arrayBuffer(), name: out.name, asFile: $('#asfile').checked,
        meta: { text: $('#txt').value, stamp: timeText(), layout: used.length > 1 ? st.layout : 'single', sources: used.map((i) => st.names[i]).filter(Boolean) },
      });
      if (!r.ok) say(r.error || 'Sending failed.', 'err');
      else {
        const good = r.results.filter((x) => x.ok), bad = r.results.filter((x) => !x.ok);
        let t = good.length ? 'Sent to ' + good.map((x) => x.label).join(' + ') + ' ✓' : '';
        if (bad.length) t += (t ? ' · ' : '') + bad.map((x) => x.label + ' failed: ' + x.error).join(' · ');
        if (good.length && r.saved) t += ' · copy saved for Ledger';
        if (r.saveError) t += ' · Ledger copy failed: ' + r.saveError;
        if (r.kdrive) t += r.kdrive.ok ? ' · kDrive ✓' : ' · kDrive backup failed: ' + r.kdrive.error;
        say(t, bad.length || r.saveError || (r.kdrive && !r.kdrive.ok) ? 'err' : 'ok');
      }
    } catch (e) { say(String(e.message || e), 'err'); }
    st.sending = false; $('#send').textContent = 'Send to Telegram'; syncView();
  }
  $('#send').addEventListener('click', send);

  /* ---------- Telegram status: one dot at the bottom of the sidebar ---------- */
  function paintStatus(state) {
    const on = !!st.cfg.account;
    const dot = $('#tgdot');
    dot.className = 'dot ' + (state === 'wait' ? 'wait' : on ? 'ok' : '');
    dot.title = state === 'wait' ? 'Checking Telegram…' : on ? 'Connected as ' + st.cfg.account : 'Not connected — open Settings';
  }
  const PL = [1, 2, 3];
  const sfx = (n) => (n === 1 ? '' : String(n));
  function paintBar() {
    const box = $('#places'); box.innerHTML = '';
    const have = PL.filter((n) => st.cfg['link' + sfx(n)]);
    $('#places-sec').hidden = !have.length;
    for (const n of have) {
      const lab = document.createElement('label'); lab.className = 'pl';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = n === 1 ? st.cfg.send1 !== false : !!st.cfg['send' + n];
      const sp = document.createElement('span'); sp.textContent = st.cfg['label' + sfx(n)] || 'Place ' + n;
      cb.addEventListener('change', async () => { st.cfg['send' + n] = cb.checked; await snap.saveConfig({ ['send' + n]: cb.checked }); });
      lab.append(cb, sp); box.append(lab);
    }
  }

  async function refresh() {
    paintStatus('wait');
    const r = await snap.getConfig();
    if (r.ok) {
      st.cfg = { apiId: r.apiId, hasHash: r.hasHash, link: r.link, label: r.label, link2: r.link2, label2: r.label2, send2: r.send2, link3: r.link3, label3: r.label3, send3: r.send3, send1: r.send1, account: r.account, watchFolder: r.watchFolder, ledgerCopy: r.ledgerCopy, outboxDir: r.outboxDir, port: r.port, listen: r.listen, hasKdriveToken: r.hasKdriveToken, kdriveDriveId: r.kdriveDriveId, kdriveFolder: r.kdriveFolder, kdriveOn: r.kdriveOn, version: r.version };
      st.watchOn = !!r.watchOn; paintWatch();
    }
    paintStatus(); paintBar();
  }
  $('#refresh').addEventListener('click', async () => {
    const b = $('#refresh'); b.classList.add('spin'); await refresh(); b.classList.remove('spin');
  });

  /* ---------- settings ---------- */
  const modal = $('#modal');
  const setMsg = (t, kind) => { const m = $('#set-msg'); m.textContent = t || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); };
  function paintAccount() {
    const on = !!st.cfg.account;
    $('#acct').textContent = on ? 'Connected as ' + st.cfg.account : '';
    $('#acct').className = 'acct';
    $('#connect').hidden = on; $('#disconnect').hidden = !on;
  }
  function openSettings() {
    $('#apiId').value = st.cfg.apiId || '';
    $('#apiHash').value = ''; $('#apiHash').placeholder = st.cfg.hasHash ? 'saved — leave empty to keep' : '32 letters and digits';
    $('#link').value = st.cfg.link || ''; $('#label').value = st.cfg.label || '';
    $('#link2').value = st.cfg.link2 || ''; $('#label2').value = st.cfg.label2 || '';
    $('#link3').value = st.cfg.link3 || ''; $('#label3').value = st.cfg.label3 || '';
    $('#kdToken').value = ''; $('#kdToken').placeholder = st.cfg.hasKdriveToken ? 'saved — leave empty to keep' : 'paste your kDrive token';
    $('#kdFolder').value = st.cfg.kdriveFolder || ''; $('#kdDrive').value = st.cfg.kdriveDriveId || ''; $('#kdOn').checked = !!st.cfg.kdriveOn; $('#kd-r').textContent = '';
    showTab('tg');
    $('#w-path').textContent = st.cfg.watchFolder || 'No folder yet';
    $('#ledgerCopy').checked = st.cfg.ledgerCopy !== false;
    $('#show-out').title = st.cfg.outboxDir || '';
    $('#port').textContent = '127.0.0.1:' + (st.cfg.port || 47831);
    const l = st.cfg.listen;
    $('#vira-state').textContent = !l ? '' : l.ok ? 'Listening ✓' : 'Not listening: ' + l.error;
    $('#check-r').textContent = ''; $('#ask').hidden = true; setMsg('');
    paintAccount(); modal.hidden = false;
  }
  // Inside Ledger, Settings is its own tab: it is shown as a page and is not closed from here.
  const asPage = () => document.body.classList.contains('as-settings');
  const closeSettings = () => { if (!asPage()) modal.hidden = true; };
  function goSettings() { if (window.snapEmbedded) window.snapEmbedded.go('settings'); else openSettings(); }
  $('#open-set').addEventListener('click', goSettings);
  $('#set-x').addEventListener('click', closeSettings);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) closeSettings(); });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#help').hidden) { $('#help').hidden = true; return; } // the help window sits on top
    if (!modal.hidden) closeSettings();
  });

  /* ---------- the logo opens the help window ---------- */
  const help = $('#help');
  $('#about').addEventListener('click', () => {
    $('#help-v').textContent = st.cfg.version ? 'SnapShot ' + st.cfg.version : '';
    help.hidden = false;
    $('#help-ok').focus();
  });
  const closeHelp = () => { help.hidden = true; };
  $('#help-x').addEventListener('click', closeHelp);
  $('#help-ok').addEventListener('click', closeHelp);
  help.addEventListener('mousedown', (e) => { if (e.target === help) closeHelp(); });
  $$('[data-help]').forEach((b) => b.addEventListener('click', () => {
    const which = b.dataset.help;
    $$('[data-help]').forEach((o) => o.classList.toggle('on', o === b));
    $('#help-en').hidden = which !== 'en';
    $('#help-fa').hidden = which !== 'fa';
  }));
  $('#goto-my').addEventListener('click', () => snap.openExternal('https://my.telegram.org/apps'));
  $('#show-out').addEventListener('click', () => snap.showOutbox());
  $('#w-choose').addEventListener('click', async () => {
    const r = await snap.chooseWatchFolder();
    if (r.ok && r.folder) { st.cfg.watchFolder = r.folder; $('#w-path').textContent = r.folder; }
  });

  async function saveFields() {
    const patch = {
      apiId: $('#apiId').value, link: $('#link').value, label: $('#label').value,
      link2: $('#link2').value, label2: $('#label2').value, link3: $('#link3').value, label3: $('#label3').value, ledgerCopy: $('#ledgerCopy').checked,
      kdriveFolder: $('#kdFolder').value, kdriveDriveId: $('#kdDrive').value, kdriveOn: $('#kdOn').checked,
    };
    const kt = $('#kdToken').value.trim(); if (kt) patch.kdriveToken = kt;
    const h = $('#apiHash').value.trim(); if (h) patch.apiHash = h;
    const r = await snap.saveConfig(patch);
    if (!r.ok) throw new Error(r.error);
    await refresh();
  }
  $('#set-save').addEventListener('click', async () => {
    try { await saveFields(); setMsg('Saved ✓', 'ok'); setTimeout(closeSettings, 600); } catch (e) { setMsg(e.message, 'err'); }
  });

  $('#connect').addEventListener('click', async () => {
    setMsg('');
    try { await saveFields(); } catch (e) { setMsg(e.message, 'err'); return; }
    if (!st.cfg.apiId || !st.cfg.hasHash) { setMsg('Fill in API ID and API hash first.', 'err'); return; }
    $('#connect').disabled = true; $('#acct').textContent = 'Connecting…';
    const r = await snap.connect();
    $('#connect').disabled = false; $('#ask').hidden = true;
    if (r.ok) { st.cfg.account = r.account; paintAccount(); paintStatus(); setMsg('Connected ✓', 'ok'); }
    else { $('#acct').textContent = r.error; $('#acct').className = 'acct err'; }
  });
  $('#disconnect').addEventListener('click', async () => { await snap.logout(); st.cfg.account = null; paintAccount(); paintStatus(); });

  let pendingAsk = null;
  snap.onAsk(({ id, kind }) => {
    pendingAsk = id;
    $('#ask-l').textContent = kind === 'phone' ? 'Phone number, with country code (+49…)'
      : kind === 'code' ? 'Code Telegram just sent you (in the Telegram app)' : 'Your Telegram 2-step password';
    const i = $('#ask-i'); i.type = kind === 'password' ? 'password' : 'text'; i.value = '';
    $('#ask').hidden = false; i.focus();
  });
  const answer = () => { if (pendingAsk == null) return; const id = pendingAsk; pendingAsk = null; snap.answer(id, $('#ask-i').value.trim()); $('#ask-i').value = ''; $('#ask').hidden = true; $('#acct').textContent = 'Connecting…'; };
  $('#ask-ok').addEventListener('click', answer);
  $('#ask-i').addEventListener('keydown', (e) => { if (e.key === 'Enter') answer(); });

  async function checkPlace(which) {
    const out = $('#check-r'); out.className = 'acct'; out.textContent = 'Checking…';
    try { await saveFields(); } catch (e) { out.textContent = e.message; out.className = 'acct err'; return; }
    const r = await snap.check(which);
    if (r.ok) out.textContent = '✓ ' + (which + ': ') + r.title + (r.topicId ? ' · topic ' + r.topicId : ' · no topic in the link (goes to General)');
    else { out.textContent = r.error; out.className = 'acct err'; }
  }
  $('#check').addEventListener('click', () => checkPlace(1));
  $('#check2').addEventListener('click', () => checkPlace(2));
  $('#check3').addEventListener('click', () => checkPlace(3));

  $('#kd-token-link').addEventListener('click', () => snap.openExternal('https://manager.infomaniak.com/v3/ng/profile/user/token/list'));
  $('#kd-test').addEventListener('click', async () => {
    const out = $('#kd-r'); out.className = 'acct'; out.textContent = 'Testing…';
    try { await saveFields(); } catch (e) { out.textContent = e.message; out.className = 'acct err'; return; }
    const r = await snap.testKdrive();
    if (r.ok) out.textContent = '✓ kDrive ready — folder "' + $('#kdFolder').value.trim() + '" (drive ' + r.driveId + ')';
    else { out.textContent = r.error; out.className = 'acct err'; }
  });

  function showTab(id) {
    // only the Settings tabs — the help window has tabs of its own
    $$('#modal .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === id));
    // Inside Ledger (the Settings tab) all three parts sit on one page, so
    // nothing is hidden there. The stand-alone popup keeps its categories.
    const onePage = document.body.classList.contains('as-settings');
    $('#pane-tg').hidden   = !onePage && id !== 'tg';
    $('#pane-more').hidden = !onePage && id !== 'more';
    $('#pane-adv').hidden  = !onePage && id !== 'adv';
  }
  $$('#modal .tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

  /* ---------- inside Ledger: two tabs, SnapShot and Settings ---------- */
  if (window.snapEmbedded) {
    document.body.classList.add('in-ledger');
    document.addEventListener('snap:view', (e) => {
      const page = e.detail === 'settings';
      document.body.classList.toggle('as-settings', page);
      if (page) openSettings(); else modal.hidden = true;
    });
  }

  syncView();
  refresh();
})();
