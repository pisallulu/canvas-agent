// Run: node --test test/server.test.mjs
// Starts a copy of the app in a temporary folder with a stand-in for Claude Code. No films, accounts or usage are touched.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-canvas-')), APP = path.join(TMP, 'app'), BIN = path.join(TMP, 'bin'), FILM = path.join(TMP, 'film');
const GONE = path.join(BIN, 'gone'), wait = ms => new Promise(r => setTimeout(r, ms));
let server, port, key;

// The stand-in records how it was called. "SLOW" keeps it talking until it is stopped; the file "gone" makes every saved session unknown.
const FAKE = `import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), out = x => console.log(JSON.stringify(x));
let prompt = ''; for await (const d of process.stdin) prompt += d;
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ args, prompt }) + '\\n');
if (args.includes('--resume') && fs.existsSync(path.join(dir, 'gone'))) { out({ type: 'result', is_error: true, errors: ['No conversation found with session ID: x'] }); process.exit(1) }
out({ type: 'system', subtype: 'init', session_id: 'sess-1' });
if (prompt.includes('SLOW')) for (let i = 0; i < 300; i++) { out({ type: 'assistant', message: { content: [{ type: 'text', text: 'step ' + i }] } }); await new Promise(r => setTimeout(r, 100)) }
out({ type: 'result', result: 'done', session_id: 'sess-1' });`;

const request = (url, headers = {}) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: url, headers }, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => ok({ code: r.statusCode, body: b, headers: r.headers })) }).on('error', no));
async function api(name, body, query = '', id = 'film1') {
  const r = await fetch(`http://127.0.0.1:${port}/api/${name}?p=${id}${query}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-key': key }, body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body) });
  return { code: r.status, ...await r.json() };
}
async function until(check) { for (let i = 0; i < 100; i++) { const { project } = await api('state'); if (check(project)) return project; await wait(100) } throw Error('Timed out') }
const say = async (text, more = {}) => { const r = await api('send', { agent: 'claude', text, ...more }); assert.equal(r.code, 200, r.error); return until(p => !p.run && p.messages.at(-1).who === 'claude') };
const calls = () => fs.readFileSync(path.join(BIN, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

before(async () => {
  for (const d of [APP, BIN, path.join(FILM, 'renders')]) fs.mkdirSync(d, { recursive: true });
  for (const f of ['server.mjs', 'index.html', 'style.css', 'app.js']) fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
  fs.writeFileSync(path.join(BIN, 'fake.mjs'), FAKE);
  if (process.platform === 'win32') fs.writeFileSync(path.join(BIN, 'claude.cmd'), '@node "%~dp0fake.mjs" %*\r\n');
  else fs.writeFileSync(path.join(BIN, 'claude'), '#!/bin/sh\nexec node "$(dirname "$0")/fake.mjs" "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(FILM, 'renders', 'v001.mp4'), '0123456789'); fs.utimesSync(path.join(FILM, 'renders', 'v001.mp4'), 1e9, 1e9);
  fs.writeFileSync(path.join(TMP, 'secret.mp4'), 'secret');
  fs.writeFileSync(path.join(APP, 'projects.json'), JSON.stringify([{ id: 'film1', name: 'Film', dir: FILM }, { id: 'away1', name: 'Unplugged', dir: path.join(TMP, 'not-here') }]));
  port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  server = spawn(process.execPath, [path.join(APP, 'server.mjs')], { env: { ...env, PATH: BIN + path.delimiter + (process.env.PATH || process.env.Path), HOME: TMP, USERPROFILE: TMP, PORT: port, NO_OPEN: '1' } });
  let log = ''; server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);
  for (let i = 0; i < 100 && !log.includes('is running'); i++) await wait(100);
  // Never go on with the real Claude Code.
  assert.ok(log.includes(`Claude Code: ${path.join(BIN, 'claude')}`), `The stand-in was not picked up:\n${log}`);
  key = /name="key" content="(\w+)"/.exec((await request('/')).body)[1];
});
after(async () => { if (server && server.exitCode === null) { const closed = new Promise(r => server.once('close', r)); server.kill(); await closed } fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) });

test('requests need the right address and key', async () => {
  assert.equal((await request('/api/state')).code, 403);
  assert.equal((await request('/', { host: 'evil.example' })).code, 403);
  assert.equal((await request('/api/state', { 'x-key': key })).code, 200);
});
test('the page gets its own files and nothing else', async () => {
  for (const [f, type] of [['/style.css', 'text/css'], ['/app.js', 'text/javascript']]) { const r = await request(f); assert.equal(r.code, 200); assert.ok(r.headers['content-type'].startsWith(type)) }
  for (const f of ['/server.mjs', '/projects.json', '/../server.mjs']) assert.equal((await request(f)).code, 403);
});
test('a film with a missing folder stays in the list', async () => {
  assert.equal((await api('state')).projects.find(p => p.id === 'away1').missing, true);
  assert.equal((await api('state', undefined, '', 'away1')).project, null);
  const { id } = await api('new', { name: 'Another film' }); assert.ok(id);
  assert.ok(JSON.parse(fs.readFileSync(path.join(APP, 'projects.json'), 'utf8')).some(p => p.id === 'away1'));
});
test('uploads never replace an earlier file or leave assets', async () => {
  const names = []; for (const text of ['a', 'b', 'c']) names.push((await api('upload', text, '&name=logo.png')).name);
  assert.deepEqual(names, ['logo.png', 'logo 2.png', 'logo 3.png']);
  assert.equal(fs.readFileSync(path.join(FILM, 'assets', 'logo.png'), 'utf8'), 'a');
  assert.equal((await api('upload', 'x', '&name=' + encodeURIComponent('../../out.png'))).name, 'out.png');
  assert.ok(fs.existsSync(path.join(FILM, 'assets', 'out.png')));
});
test('video supports seeking and stays inside the film folder', async () => {
  const media = (f, headers) => request(`/media?p=film1&k=${key}&f=${encodeURIComponent(f)}`, headers);
  assert.equal((await media('renders/v001.mp4')).body, '0123456789');
  const part = await media('renders/v001.mp4', { range: 'bytes=2-4' });
  assert.deepEqual([part.code, part.body, part.headers['content-range']], [206, '234', 'bytes 2-4/10']);
  assert.equal((await media('renders/v001.mp4', { range: 'bytes=-3' })).body, '789');
  assert.equal((await media('renders/v001.mp4', { range: 'bytes=50-' })).code, 416);
  assert.equal((await media('../secret.mp4')).code, 404);
});
test('unsent comments are saved per version', async () => {
  const film = 'renders/v001.mp4', note = { t: 1.5, x: 5, y: 6, w: 640, h: 360, text: 'Make it red', pic: 'AAAA' };
  await api('pins', { film, notes: [note] }); assert.deepEqual((await api('pins'))[film], [note]);
  assert.equal((await api('pins', { film: '../secret.mp4', notes: [note] })).code, 404);
  await api('pins', { film, notes: [] }); assert.equal((await api('pins'))[film], undefined);
});
test('Claude gets web access only when asked', async () => {
  await say('one'); let { args, prompt } = calls().at(-1);
  assert.equal(args[args.indexOf('--disallowedTools') + 1], 'WebSearch,WebFetch'); assert.ok(!args[args.indexOf('--allowedTools') + 1].includes('Web')); assert.match(prompt, /web pages are off/);
  assert.match(prompt, /only python, .*node\. Every other command is refused/);
  await say('two', { net: true }); ({ args } = calls().at(-1));
  assert.ok(!args.includes('--disallowedTools')); assert.match(args[args.indexOf('--allowedTools') + 1], /^WebSearch,WebFetch/); assert.equal(args[args.indexOf('--resume') + 1], 'sess-1');
});
test('stopping keeps the partial reply and the conversation', async () => {
  await api('reset', { agent: 'claude' }); await api('send', { agent: 'claude', text: 'SLOW' });
  assert.equal((await api('send', { agent: 'claude', text: 'too soon' })).code, 409);
  await until(p => p.run?.doing === 'step 3'); await api('stop', {});
  let p = await until(p => !p.run); assert.match(p.messages.at(-1).text, /^step 0\n\nstep 1/); assert.equal(p.messages.at(-1).error, 'Stopped.'); assert.equal(p.sessions.claude, true);
  p = await say('go on'); assert.ok(calls().at(-1).args.includes('--resume')); assert.match(calls().at(-1).prompt, /stopped the last turn/); assert.equal(p.messages.at(-1).text, 'done');
});
test('a lost session starts again by itself, and New conversation forgets it', async () => {
  await say('hello'); const n = calls().length; fs.writeFileSync(GONE, '');
  let p; try { p = await say('still there?') } finally { fs.unlinkSync(GONE) }
  assert.equal(calls().length, n + 2); assert.ok(!calls().at(-1).args.includes('--resume'));
  assert.equal(p.messages.filter(m => m.text === 'still there?').length, 1); assert.equal(p.messages.at(-1).text, 'done');
  await api('reset', { agent: 'claude' }); p = (await api('state')).project; assert.equal(p.sessions.claude, false); assert.ok(p.messages.length);
});
const hasTools = ['ffmpeg', 'ffprobe'].every(t => spawnSync(t, ['-version'], { windowsHide: true }).status === 0);
test('the real frame rate is read from the video', { skip: !hasTools && 'needs FFmpeg' }, async () => {
  const f = path.join(FILM, 'renders', 'rate.mp4');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=30000/1001:d=1', '-pix_fmt', 'yuv420p', f], { windowsHide: true }).status, 0);
  assert.ok(Math.abs((await api('fps', undefined, '&f=renders/rate.mp4')).fps - 30000 / 1001) < 1e-6);
  assert.equal((await api('fps', undefined, '&f=renders/v001.mp4')).fps, 0);
});
