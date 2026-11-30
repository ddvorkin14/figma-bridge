// Relay self-check with a fake plugin. Run: node test.js
const assert = require('assert'), fs = require('fs'), { spawn } = require('child_process');
const PORT = 4951, BASE = 'http://127.0.0.1:' + PORT;
const cmd = (c, headers) => fetch(BASE + '/cmd', { method: 'POST', body: JSON.stringify(c), headers });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  const server = spawn(process.execPath, [__dirname + '/server.js'], { env: { ...process.env, PORT } });
  try {
    await sleep(400);

    assert.equal((await cmd({ op: 'tree' })).status, 503, 'no plugin -> fast 503, no hang');

    let poll = fetch(BASE + '/poll', { headers: { origin: 'null' } });
    await sleep(100);
    assert.equal((await cmd({ op: 'tree' }, { origin: 'https://evil.example' })).status, 403, 'browser origin rejected');
    assert.equal((await fetch(BASE + '/poll', { headers: { origin: 'https://evil.example' } })).status, 403, 'poll from a web page rejected');

    let reply = cmd({ op: 'tree', agent: 'a1' });
    let msg = await (await poll).json();
    assert.deepEqual(msg.cmd, { op: 'tree', agent: 'a1' });
    await fetch(BASE + '/result?id=' + msg.id, { method: 'POST', body: JSON.stringify({ id: msg.id, ok: true, result: { name: 'Page 1' } }) });
    assert.deepEqual(await (await reply).json(), { ok: true, result: { name: 'Page 1' } });

    poll = fetch(BASE + '/poll');
    await sleep(100);
    reply = cmd({ op: 'export', id: '1:2' });
    msg = await (await poll).json();
    await fetch(BASE + '/result?id=' + msg.id + '&png=1%3A2', { method: 'POST', body: Buffer.from([1, 2, 3]) });
    const out = await (await reply).json();
    assert.deepEqual([...fs.readFileSync(out.result.path)], [1, 2, 3], 'png bytes land on disk');
    fs.unlinkSync(out.result.path);

    console.log('ok');
  } finally {
    server.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
