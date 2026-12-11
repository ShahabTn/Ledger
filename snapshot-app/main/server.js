'use strict';
// Lets other apps on THIS Mac (Vira) push text into SnapShot. Listens on 127.0.0.1 only.
//   GET  /ping  → {ok:true, app:"snapshot", version}
//   POST /text  → body {"text":"…","mode":"replace"|"append"}, header  X-Snap: 1
// The custom header + the Host check mean a web page in a browser cannot talk to it.
const http = require('http');

function start({ port, version, onText }) {
  const okHost = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  const srv = http.createServer((req, res) => {
    const reply = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
    if (!okHost(req.headers.host)) return reply(403, { ok: false, error: 'bad host' });
    if (req.method === 'GET' && req.url === '/ping') return reply(200, { ok: true, app: 'snapshot', version });
    if (req.method === 'POST' && req.url === '/text') {
      if (req.headers['x-snap'] !== '1') return reply(403, { ok: false, error: 'missing X-Snap header' });
      const chunks = []; let size = 0; let dead = false;
      req.on('data', (c) => { size += c.length; if (size > 200000) { dead = true; reply(413, { ok: false, error: 'too big' }); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (dead) return;
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(400, { ok: false, error: 'bad json' }); }
        if (!body || typeof body.text !== 'string') return reply(400, { ok: false, error: 'text must be a string' });
        onText(body.text, body.mode === 'append' ? 'append' : 'replace');
        reply(200, { ok: true });
      });
      return;
    }
    reply(404, { ok: false, error: 'not found' });
  });
  return new Promise((resolve) => {
    srv.once('error', (e) => resolve({ ok: false, error: e.code === 'EADDRINUSE' ? `port ${port} is busy` : e.message }));
    srv.listen(port, '127.0.0.1', () => resolve({ ok: true, server: srv }));
  });
}

module.exports = { start };
