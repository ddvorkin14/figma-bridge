// Figma Bridge relay: agents POST /cmd, the plugin UI long-polls /poll and answers on /result.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');

const PORT = +process.env.PORT || 4949;
const OUT = path.join(os.tmpdir(), 'figma-bridge');
const CMD_TIMEOUT = 30000, POLL_HOLD = 25000;

let seq = 0, lastPoll = 0, waiter = null;
const queue = [], pending = new Map();

const body = (req) => new Promise((ok) => { const c = []; req.on('data', (d) => c.push(d)).on('end', () => ok(Buffer.concat(c))); });
const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj) + '\n'); };

function flush() {
  if (!waiter || !queue.length) return;
  const w = waiter; waiter = null; clearTimeout(w.timer); lastPoll = Date.now();
  send(w.res, 200, queue.shift());
}

async function handler(req, res) {
  const url = new URL(req.url, 'http://x'), origin = req.headers.origin;

  if (url.pathname === '/cmd' && req.method === 'POST') {
    // Browsers send Origin on cross-site POSTs and curl does not. This stops a web page from driving the file.
    if (origin) return send(res, 403, { ok: false, error: 'browser requests are not allowed' });
    let cmd;
    try { cmd = JSON.parse(await body(req)); } catch (e) { return send(res, 400, { ok: false, error: 'body must be JSON' }); }
    if (!waiter && Date.now() - lastPoll > 3000) return send(res, 503, { ok: false, error: 'plugin not connected: run Figma Bridge in Figma desktop' });
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      const i = queue.findIndex((q) => q.id === id); if (i >= 0) queue.splice(i, 1);
      send(res, 504, { ok: false, error: 'plugin did not answer in 30s' });
    }, CMD_TIMEOUT);
    pending.set(id, { res, timer });
    queue.push({ id, cmd });
    return flush();
  }

  // Plugin side. The plugin iframe has the opaque origin "null".
  // shortcut: any sandboxed iframe also has origin "null", add a shared token if this leaves a trusted machine.
  if (origin && origin !== 'null') return send(res, 403, { ok: false, error: 'origin not allowed' });
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('access-control-allow-private-network', 'true');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();

  if (url.pathname === '/poll') {
    if (waiter) { clearTimeout(waiter.timer); waiter.res.writeHead(204).end(); }
    const w = { res, timer: setTimeout(() => { if (waiter === w) waiter = null; lastPoll = Date.now(); res.writeHead(204).end(); }, POLL_HOLD) };
    res.on('close', () => { if (waiter === w) { clearTimeout(w.timer); waiter = null; } });
    waiter = w; lastPoll = Date.now();
    return flush();
  }

  if (url.pathname === '/result' && req.method === 'POST') {
    const buf = await body(req), id = +url.searchParams.get('id'), p = pending.get(id);
    if (p) {
      pending.delete(id); clearTimeout(p.timer);
      if (url.searchParams.has('png')) {
        fs.mkdirSync(OUT, { recursive: true });
        const file = path.join(OUT, url.searchParams.get('png').replace(/[^\w]/g, '_') + '-' + Date.now() + '.png');
        fs.writeFileSync(file, buf);
        send(p.res, 200, { ok: true, result: { path: file } });
      } else {
        let m;
        try { m = JSON.parse(buf); } catch (e) { m = { ok: false, error: 'plugin sent a bad reply' }; }
        send(p.res, 200, { ok: !!m.ok, result: m.result, error: m.error });
      }
    }
    return send(res, 200, {});
  }

  send(res, 404, { ok: false, error: 'not found' });
}

// "localhost" can resolve to either loopback address, so listen on both. Never on a public interface.
http.createServer(handler).listen(PORT, '127.0.0.1', () => console.log('figma-bridge relay on http://localhost:' + PORT));
http.createServer(handler).listen(PORT, '::1').on('error', () => {});
