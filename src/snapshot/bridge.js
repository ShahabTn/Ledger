'use strict';
// SnapShot runs inside Ledger XAU as a page in the "SnapShot" tab (an <iframe>).
// The separate app got window.snap from its own preload; here the same calls
// are passed to the Ledger page, which forwards them to the main process.
// Loaded before app.js, so app.js is unchanged in how it talks to window.snap.
(() => {
  const P = window.parent;
  if (!P || P === window) return; // opened on its own: nothing to bridge
  let seq = 0;
  const wait = new Map();
  const ev = { ask: [], watchFile: [], extText: [] };
  window.addEventListener('message', (e) => {
    if (e.source !== P) return;
    const m = e.data;
    if (!m || m.__snap !== 1) return;
    if (m.reply) { const w = wait.get(m.reply); if (w) { wait.delete(m.reply); w(m.result); } return; }
    if (m.event) { (ev[m.event] || []).forEach((cb) => { try { cb(m.payload); } catch (err) { console.error(err); } }); return; }
    if (m.view) document.dispatchEvent(new CustomEvent('snap:view', { detail: m.view }));
    if (m.theme && typeof m.theme === 'object') {
      // Ledger's theme colours: SnapShot and its Settings page look like the rest of the app.
      const root = document.documentElement.style;
      for (const [k, v] of Object.entries(m.theme)) if (/^--[a-z0-9-]+$/.test(k) && typeof v === 'string' && v) root.setProperty(k, v);
      document.documentElement.dataset.base = m.base === 'light' ? 'light' : 'dark';
    }
  });
  const call = (method, ...args) => new Promise((resolve) => {
    const id = ++seq;
    wait.set(id, resolve);
    P.postMessage({ __snap: 1, call: method, id, args }, '*');
  });
  const fire = (method, ...args) => P.postMessage({ __snap: 1, call: method, args }, '*');
  window.snap = {
    getConfig: () => call('getConfig'),
    saveConfig: (patch) => call('saveConfig', patch),
    connect: () => call('connect'),
    logout: () => call('logout'),
    check: (which) => call('check', which),
    send: (payload) => call('send', payload),
    chooseWatchFolder: () => call('chooseWatchFolder'),
    setWatch: (on) => call('setWatch', on),
    testKdrive: () => call('testKdrive'),
    showOutbox: () => call('showOutbox'),
    answer: (id, value) => fire('answer', id, value),
    openExternal: (url) => fire('openExternal', url),
    onAsk: (cb) => ev.ask.push(cb),
    onWatchFile: (cb) => ev.watchFile.push(cb),
    onExtText: (cb) => ev.extText.push(cb),
  };
  // Lets SnapShot ask Ledger to show one of its two tabs.
  window.snapEmbedded = { go: (tab) => P.postMessage({ __snap: 1, go: tab }, '*') };
})();
