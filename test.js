// Relay self-check with a fake plugin. Run: node test.js
const assert = require('assert'), fs = require('fs'), { spawn } = require('child_process');
const PORT = 4951, BASE = 'http://127.0.0.1:' + PORT;
const cmd = (c, headers) => fetch(BASE + '/cmd', { method: 'POST', body: JSON.stringify(c), headers });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  // A fake claude CLI that records the prompt it was given.
  const dir = fs.mkdtempSync(require('os').tmpdir() + '/fb-'), fake = dir + '/claude', seen = dir + '/seen';
  fs.writeFileSync(fake, '#!/bin/sh\necho "$2" >> ' + seen + '\nsleep 1\n', { mode: 0o755 });
  const server = spawn(process.execPath, [__dirname + '/server.js'], { env: { ...process.env, PORT, CLAUDE_BIN: fake, AGENTS: 2 } });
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

    const job = (ids, more) => fetch(BASE + '/job', { method: 'POST', body: JSON.stringify({ ids, ...more }) });
    assert.equal((await job(['1:2'], { agents: 99 })).status, 400, 'agent count is capped');
    assert.equal((await job(['1:2; rm -rf /'])).status, 400, 'only node ids reach the agent prompt');
    assert.equal((await job([])).status, 400);
    assert.equal((await job(['1:2', '1:3', 'I5:1;2:9'], { agents: 3, task: 'Check every button label.' })).status, 200);
    assert.equal((await (await fetch(BASE + '/job')).json()).agents, 3, 'the window sets the pool size');
    let st;
    for (let i = 0; i < 50 && !(st && !st.running); i++) { await sleep(100); st = await (await fetch(BASE + '/job')).json(); }
    assert.deepEqual([st.done, st.total, st.agents], [3, 3, 0], 'every part is reviewed, then the pool drains');
    const prompts = fs.readFileSync(seen, 'utf8');
    for (const id of ['1:2', '1:3', 'I5:1;2:9']) assert.ok(prompts.includes('Review the node ' + id + ' '), 'agent briefed on ' + id);

    assert.ok(prompts.includes('Check every button label.'), 'the task from the user reaches the agents');

    assert.equal((await job(['1:2'], { mode: 'paint' })).status, 400, 'unknown mode rejected');
    assert.equal((await job(['7:7'], { mode: 'fix' })).status, 200);
    await sleep(1500);
    assert.ok(fs.readFileSync(seen, 'utf8').includes('Fix the problems that the notes on the node 7:7 describe'), 'fix agents get the fix brief');

    assert.ok(prompts.includes('The engineers build with Rosetta'), 'review agents check the design system first');

    for (let i = 0; i < 30 && (await (await fetch(BASE + '/job')).json()).running; i++) await sleep(100);
    assert.equal((await job(['1:2'], { minutes: 60 })).status, 400, 'time limit is capped');
    assert.equal((await job(['1:2', '1:3', '1:4', '1:5'], { agents: 1, minutes: 0.01 })).status, 200);
    await sleep(1200);
    st = await (await fetch(BASE + '/job')).json();
    assert.ok(st.timedOut && !st.running && st.agents === 0 && st.done < st.total, 'the run ends at the time limit and reports only finished parts');

    console.log('ok');
  } finally {
    server.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
