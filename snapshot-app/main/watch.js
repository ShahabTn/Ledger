'use strict';
// Watches a folder (where TradingView drops screenshots) and hands over every NEW png/jpg.
// Polling, like Ledger does — more reliable than fs.watch on a Mac. Files already there at start are ignored.
const fs = require('fs');
const path = require('path');

function start(folder, onFile, opts = {}) {
  const interval = opts.interval || 500, settle = opts.settle || 700;
  let known;
  try { known = new Set(fs.readdirSync(folder)); } catch { return null; }
  const busy = new Set();

  const take = (name, tries) => {
    const p = path.join(folder, name);
    let s1;
    try { s1 = fs.statSync(p); } catch { busy.delete(name); return; }
    setTimeout(() => {           // size must stay the same for a moment = TradingView finished writing
      let s2;
      try { s2 = fs.statSync(p); } catch { busy.delete(name); return; }
      if (s2.size !== s1.size && tries < 8) return take(name, tries + 1);
      busy.delete(name);
      if (!s2.isFile() || s2.size === 0 || s2.size > 40e6) return;
      try { onFile({ name, data: fs.readFileSync(p) }); } catch {}
    }, 250);
  };

  const id = setInterval(() => {
    let now;
    try { now = fs.readdirSync(folder); } catch { return; }
    const here = new Set(now);
    for (const f of known) if (!here.has(f) && !busy.has(f)) known.delete(f); // deleted → a new file of that name counts again
    for (const f of now) {
      if (known.has(f) || busy.has(f)) continue;
      known.add(f);
      if (f.startsWith('.') || !/\.(png|jpe?g)$/i.test(f)) continue;
      busy.add(f);
      setTimeout(() => take(f, 0), settle);
    }
  }, interval);
  return { stop() { clearInterval(id); } };
}

module.exports = { start };
