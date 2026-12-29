// Motion canvas: a local page that connects your browser to Codex or Claude Code.
// Run: node server.mjs     No packages needed. It only listens on this computer.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32', HOME = os.homedir();
const KEY = crypto.randomBytes(18).toString('hex'), LIST = path.join(APP, 'projects.json'), ROOT = path.join(APP, 'projects');
const VIDEO = new Set(['.mp4', '.webm']), SKIP = new Set(['node_modules', '.git', '.canvas', 'assets', 'work', 'venv', '.venv', '__pycache__']);
let port = +process.env.PORT || 4827;
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } };
// Write to a temporary file first, so a crash cannot leave a half-written one behind.
const write = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f) };

// ---------- finding the agents and the skill ----------
function find(cmd) {
  const r = spawnSync(WIN ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true });
  const hits = (r.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (WIN) hits.push(path.join(HOME, '.local', 'bin', cmd + '.exe'), path.join(HOME, 'AppData', 'Roaming', 'npm', cmd + '.cmd'));
  return hits.find(h => (!WIN || /\.(exe|cmd)$/i.test(h)) && fs.existsSync(h)) || null;
}
const agents = { claude: find('claude'), codex: find('codex') };
const skill = ['.agents', '.claude', '.codex'].map(d => path.join(HOME, d, 'skills', 'cinetic-studio')).find(d => fs.existsSync(path.join(d, 'SKILL.md'))) || null;

// ---------- projects ----------
// A film whose folder is missing (an unplugged drive, say) stays in the list and works again when the folder is back.
let projects = read(LIST, []).filter(p => p?.id && p.dir);
const runs = {};
const get = id => projects.find(p => p.id === id && fs.existsSync(p.dir));
const chatFile = p => path.join(p.dir, '.canvas', 'chat.json');
const chat = p => p.chat ??= read(chatFile(p), { messages: [], sessions: {} });
const pinFile = p => path.join(p.dir, '.canvas', 'pins.json');
const saveChat = p => write(chatFile(p), chat(p));
const saveList = () => write(LIST, projects.map(({ id, name, dir }) => ({ id, name, dir })));
function addProject(name, dir) {
  const same = projects.find(p => path.resolve(p.dir) === path.resolve(dir)); if (same) return same;
  const p = { id: crypto.randomBytes(5).toString('hex'), name, dir }; projects.unshift(p); saveList(); return p;
}
function films(p) {
  const out = [];
  (function walk(d, n) {
    let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of es) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (n < 4 && !SKIP.has(e.name)) walk(f, n + 1) }
      else if (e.isFile() && VIDEO.has(path.extname(e.name).toLowerCase())) { try { const s = fs.statSync(f); if (s.size && Date.now() - s.mtimeMs > 2000) out.push({ file: path.relative(p.dir, f).split(path.sep).join('/'), at: Math.round(s.mtimeMs) }) } catch { } }
    }
  })(p.dir, 0);
  return out.sort((a, b) => b.at - a.at).slice(0, 60);
}
// Frames per second of a video, or 0 when ffprobe is missing or cannot tell.
const rates = new Map();
function fps(f) {
  const k = `${f}|${fs.statSync(f).mtimeMs}`;
  if (!rates.has(k)) rates.set(k, new Promise(ok => execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate', '-of', 'csv=p=0', f], { windowsHide: true, timeout: 10000 }, (e, out) => {
    const [a, b] = String(out || '').trim().split('/').map(Number), r = a / (b || 1); if (e) rates.delete(k); ok(!e && r > 0 && r <= 240 ? r : 0);
  })));
  return rates.get(k);
}
const inside = (p, f) => { const full = path.resolve(p.dir, f), rel = path.relative(p.dir, full); return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? full : null };

// ---------- talking to the agents ----------
const setup = () => `You are making motion films with a person who is watching in Motion canvas, a browser page that shows your videos and sends you their clicks and comments.

${skill ? `Use the Cinetic Studio skill by Leon Lin. Read "${path.join(skill, 'SKILL.md')}" first and follow it, opening the references it points to when they apply. Never change files in the skill folder.` : 'Use the cinetic-studio skill if you have it. If you do not, say so and give this command: npx skills add Leonxlnx/cinetic --skill cinetic-studio -g'}

How this project works:
- Work only in the current folder. The person's own files (logo, photos, music) are in assets/.
- Every new movie is a new file in renders/, named v001-short-name.mp4, v002-..., and so on. Never overwrite an earlier one. Encode H.264 yuv420p with AAC sound and +faststart. Render into work/ first and move the finished file into renders/.
- After each movie, update scenes.json: {"renders/v001-short-name.mp4":[{"name":"Opening","from":0},{"name":"Reveal","from":2.4}]}, with times in seconds.
- Keep project-notes.md short and current: the idea, decisions, how to rebuild, credits and licences. Another agent may continue from it. Read it first if it exists.
- For a new film, first reply with three different opening ideas and a short timed storyboard, then stop so the person can choose. Next make a 3-second test of the hardest moment. Render the full film after they approve. If they say to go straight ahead, do that.
- Nobody can answer while you work. If you need a decision, end your reply with one question.
- For a comment on a moment, look at the attached frame, then at the frames 0.5 s before and after. Change only what was asked and keep the rest identical.
- If a tool is missing, say which one and give the exact install command for ${WIN ? 'Windows' : process.platform}.
- Reply in short, plain words. The person may not be a programmer.`;
const RUN = ['python', 'python3', 'py', 'ffmpeg', 'ffprobe', 'node'];
// Claude Code refuses every other program, and nobody can approve one while it works. Say so with each message, or finished work gets stuck.
const LIMITS = `Which commands work here: only ${RUN.join(', ')}. Every other command is refused, including mv, cp, sed, which, curl and grep, and the person has no way to approve one, so never ask them to.
- Run one plain command at a time, without &&, ;, pipes or line breaks. Change files with your editing tools. For anything longer, write a script in work/ and run it with python or node.
- Move a finished movie like this: python -c "import os; os.rename('work/film.mp4', 'renders/v001-film.mp4')". Check first that the new name is free.
- Install Python packages with: python -m pip install --target work/libs NAME`;
const quote = a => /[^\w@%+=:,./\\-]/.test(a) ? `"${a.replaceAll('"', '')}"` : a;

function send(p, job, again) {
  const { agent, text, notes, film, net } = job, c = chat(p), dir = path.join(p.dir, '.canvas', 'frames'), pics = [], lines = [], stamp = Date.now();
  fs.mkdirSync(dir, { recursive: true }); for (const d of ['renders', 'assets', 'work']) fs.mkdirSync(path.join(p.dir, d), { recursive: true });
  notes.forEach((n, i) => {
    let pic = '';
    if (n.pic) { pic = `.canvas/frames/${stamp}-${i + 1}.jpg`; fs.writeFileSync(path.join(p.dir, pic), Buffer.from(n.pic, 'base64')); pics.push(pic) }
    lines.push(`${i + 1}. At ${n.t.toFixed(2)} s, at pixel x=${n.x}, y=${n.y} of ${n.w}x${n.h}: ${n.text}${pic ? ` (frame with the spot circled in yellow: ${pic})` : ''}`);
  });
  const id = c.sessions[agent], other = c.messages.length && !id, cut = c.messages.at(-1)?.error === 'Stopped.';
  const prompt = [id ? '' : setup(), other ? 'This project already has work in it. Read project-notes.md and look at renders/ and the source files before you continue.' : '',
    cut ? 'The person stopped the last turn before it finished. Some files may be half done, so check them before you rely on them.' : '',
    agent === 'claude' ? LIMITS : '',
    agent === 'claude' && !net ? 'Web search and web pages are off for this message. If you need them, ask the person to tick the web box.' : '',
    film ? `The person is looking at: ${film}` : '', lines.length ? `Comments pinned on ${film}:\n${lines.join('\n')}` : '', text ? `Message:\n${text}` : lines.length ? 'Make these changes and render a new version.' : ''].filter(Boolean).join('\n\n');
  if (!again) { c.messages.push({ who: 'you', text, notes: notes.map(n => ({ t: n.t, text: n.text })), at: stamp }); saveChat(p) }

  let args;
  if (agent === 'claude') {
    // Edits inside the project are allowed. Only the listed programs may run without a question; everything else is refused.
    const web = ['WebSearch', 'WebFetch'], allow = [...(net ? web : []), ...RUN.flatMap(r => [`Bash(${r} *)`, `PowerShell(${r} *)`])].join(',');
    args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--allowedTools', allow, ...(net ? [] : ['--disallowedTools', web.join(',')]), ...(skill ? ['--add-dir', skill] : []), ...(id ? ['--resume', id] : [])];
  } else {
    // Codex runs in its own sandbox: it can write only in the project folder.
    args = ['exec', ...(id ? ['resume'] : []), '-c', 'sandbox_mode=workspace-write', '-c', `sandbox_workspace_write.network_access=${!!net}`, '--skip-git-repo-check', ...pics.flatMap(f => ['-i', f]), '--json', ...(id ? [id] : []), '-'];
  }
  const exe = agents[agent], shell = WIN && /\.cmd$/i.test(exe);
  const child = spawn(shell ? quote(exe) : exe, shell ? args.map(quote) : args, { cwd: p.dir, shell, windowsHide: true, detached: !WIN, stdio: ['pipe', 'pipe', 'pipe'] });
  const run = runs[p.id] = { child, agent, started: stamp, doing: 'Starting', reply: [], said: [], err: '', failed: '', denied: [] };
  let buf = '';
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let e; try { e = JSON.parse(l) } catch { continue } try { event(p, run, e) } catch { } } });
  child.stderr.on('data', d => run.err = (run.err + d).slice(-3000));
  child.stdin.on('error', () => { }); child.stdin.end(prompt);
  let over = false;
  const end = code => {
    if (over) return; over = true; delete runs[p.id];
    // The saved conversation is gone, so nothing has run yet: send the same message again in a new one.
    if (id && !again && !run.stopped && !run.said.length && /no conversation found|no rollout found|(session|thread|conversation)[^\n]{0,80}not found/i.test(run.failed + '\n' + run.err)) {
      delete c.sessions[agent]; try { saveChat(p); return send(p, job, true) } catch (e) { run.failed = e.message }
    }
    const bad = run.stopped ? 'Stopped.' : run.failed || (code ? run.err.trim().split('\n').slice(-6).join('\n') || `The agent stopped with code ${code}.` : '');
    // A turn that was cut short keeps what the agent said so far, and its conversation, so the next message carries on.
    let out = (bad && run.said.length ? run.said : run.reply).join('\n\n').trim();
    if (bad && /^[\w-]+$/.test(run.sid || '')) c.sessions[agent] = run.sid;
    if (run.denied.length) out += `\n\nNot allowed to run: ${[...new Set(run.denied)].slice(0, 4).join(', ')}`;
    c.messages.push({ who: agent, text: out || (bad ? '' : 'Finished, with no message.'), error: bad, at: Date.now() }); try { saveChat(p) } catch (e) { console.error(`Could not save the chat: ${e.message}`) }
  };
  child.on('error', e => { run.failed = e.message; end(1) }); child.on('close', end);
}
function event(p, run, e) {
  const c = chat(p), short = s => String(s || '').replace(/\s+/g, ' ').slice(0, 140);
  if (run.agent === 'claude') {
    if (e.type === 'system' && e.subtype === 'init' && e.session_id) { run.sid = e.session_id }
    if (e.type === 'assistant' && !e.parent_tool_use_id) for (const b of e.message?.content || []) {
      if (b.type === 'text' && b.text.trim()) { run.last = b.text; run.said.push(b.text.trim()); run.doing = short(b.text) }
      if (b.type === 'tool_use') run.doing = short(b.input?.description || (b.input?.file_path ? `${b.name}: ${path.basename(b.input.file_path)}` : b.input?.command || b.name));
    }
    if (e.type === 'result') {
      if (e.is_error) run.failed = short(e.result || e.errors?.join(' ') || e.subtype || 'Claude Code reported an error.'); else { run.reply = [e.result || run.last || '']; c.sessions.claude = e.session_id || run.sid }
      run.denied = (e.permission_denials || []).map(d => short(d.tool_input?.command || d.tool_name));
    }
  } else {
    if (e.type === 'thread.started') run.sid = e.thread_id;
    if (e.item?.type === 'command_execution' && e.type === 'item.started') run.doing = short(e.item.command);
    if (e.item?.type === 'file_change') run.doing = 'Editing files';
    if (e.item?.type === 'agent_message' && e.type === 'item.completed') { run.reply = [e.item.text]; run.said.push(String(e.item.text || '').trim()); run.doing = short(e.item.text) }
    if (e.type === 'turn.completed' && /^[\w-]+$/.test(run.sid || '')) c.sessions.codex = run.sid;
    if (e.type === 'turn.failed' || e.type === 'error') run.failed = String(e.error?.message || e.message || 'Codex reported an error.').slice(0, 600);
    if (e.type === 'turn.completed') run.failed = '';
  }
}
function halt(run) { run.stopped = true; if (WIN) spawn('taskkill', ['/PID', String(run.child.pid), '/T', '/F'], { windowsHide: true }); else try { process.kill(-run.child.pid, 'SIGTERM') } catch { } }

// ---------- the page and its requests ----------
const body = (q, max) => new Promise((ok, no) => { const a = []; let n = 0; q.on('data', d => { n += d.length; if (n > max) { no(Error('That is too large.')); q.destroy() } else a.push(d) }); q.on('end', () => ok(Buffer.concat(a))); q.on('error', no) });
const cleanNotes = l => (Array.isArray(l) ? l : []).slice(0, 20).map(n => ({ t: num(n.t), x: Math.round(num(n.x)), y: Math.round(num(n.y)), w: num(n.w), h: num(n.h), text: String(n.text || '').slice(0, 2000), pic: typeof n.pic === 'string' ? n.pic : '' }));
const num = v => Number.isFinite(+v) ? Math.max(0, +v) : 0;
// These hold nothing private, so they need no key. No other file of the app is served.
const PAGE = { '/style.css': 'text/css', '/app.js': 'text/javascript' };
const server = http.createServer(async (q, s) => {
  const json = (v, code = 200) => { s.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); s.end(JSON.stringify(v)) };
  try {
    // Only this computer's own page may talk to this helper.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(q.headers.host)) return json({ error: 'Wrong address' }, 403);
    const u = new URL(q.url, 'http://x'), a = u.pathname;
    if (a === '/' && q.method === 'GET') {
      s.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' });
      return s.end(fs.readFileSync(path.join(APP, 'index.html'), 'utf8').replace('__KEY__', KEY));
    }
    if (Object.hasOwn(PAGE, a) && q.method === 'GET') {
      s.writeHead(200, { 'content-type': `${PAGE[a]}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
      return s.end(fs.readFileSync(path.join(APP, a.slice(1))));
    }
    if ((q.headers['x-key'] || u.searchParams.get('k')) !== KEY) return json({ error: 'Reload this page.' }, 403);
    const p = get(u.searchParams.get('p'));
    if (a === '/media' && p) {
      const f = inside(p, u.searchParams.get('f') || ''); if (!f || !VIDEO.has(path.extname(f).toLowerCase()) || !fs.existsSync(f)) return json({ error: 'Not found' }, 404);
      const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(q.headers.range || ''); let from = 0, to = size - 1;
      if (m && (m[1] || m[2])) { if (m[1]) { from = +m[1]; if (m[2]) to = Math.min(to, +m[2]) } else from = Math.max(0, size - m[2]) }
      if (from > to) { s.writeHead(416, { 'content-range': `bytes */${size}` }); return s.end() }
      s.writeHead(m ? 206 : 200, { 'content-type': f.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4', 'accept-ranges': 'bytes', 'content-length': to - from + 1, 'cache-control': 'no-store', ...(m ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
      const st = fs.createReadStream(f, { start: from, end: to }); st.on('error', () => s.destroy()); s.on('close', () => st.destroy()); return st.pipe(s);
    }
    if (a === '/api/state') {
      const r = p && runs[p.id], c = p && chat(p);
      return json({ agents: { claude: !!agents.claude, codex: !!agents.codex }, skill: !!skill, projects: projects.map(({ id, name, dir }) => ({ id, name, missing: !fs.existsSync(dir) })),
        project: p ? { id: p.id, dir: p.dir, messages: c.messages.slice(-80), sessions: { claude: !!c.sessions.claude, codex: !!c.sessions.codex }, films: films(p), scenes: read(path.join(p.dir, 'scenes.json'), {}), run: r ? { agent: r.agent, doing: r.doing, seconds: Math.round((Date.now() - r.started) / 1000) } : null } : null });
    }
    if (a === '/api/fps' && p) {
      const f = inside(p, u.searchParams.get('f') || ''); if (!f || !VIDEO.has(path.extname(f).toLowerCase()) || !fs.existsSync(f)) return json({ error: 'Not found' }, 404);
      return json({ fps: await fps(f) });
    }
    if (a === '/api/pins' && q.method === 'GET') return json(p ? read(pinFile(p), {}) : {});
    if (q.method !== 'POST') return json({ error: 'Not found' }, 404);
    if (a === '/api/upload' && p) {
      const name = path.basename(u.searchParams.get('name') || 'file').replace(/[^\p{L}\p{N}. _-]/gu, '').replace(/^\.+/, '') || 'file';
      const dir = path.join(p.dir, 'assets'); const data = await body(q, 300e6), { name: stem, ext } = path.parse(name); fs.mkdirSync(dir, { recursive: true });
      // Never replace an earlier file: a second logo.png becomes "logo 2.png".
      let free = name, i = 2; while (fs.existsSync(path.join(dir, free))) free = `${stem} ${i++}${ext}`;
      fs.writeFileSync(path.join(dir, free), data, { flag: 'wx' }); return json({ name: free });
    }
    const b = JSON.parse((await body(q, 60e6)).toString() || '{}');
    if (a === '/api/new') {
      const name = String(b.name || '').trim().slice(0, 60); if (!name) return json({ error: 'Give the film a name.' }, 400);
      const slug = name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'film'; let dir = path.join(ROOT, slug), i = 2; while (fs.existsSync(dir)) dir = path.join(ROOT, `${slug} ${i++}`);
      fs.mkdirSync(dir, { recursive: true }); return json({ id: addProject(name, dir).id });
    }
    if (a === '/api/open') {
      const dir = String(b.dir || '').trim().replace(/^"|"$/g, ''); if (!path.isAbsolute(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return json({ error: 'That folder was not found. Paste its full path.' }, 400);
      if (path.resolve(dir) === path.resolve(HOME) || path.parse(path.resolve(dir)).root === path.resolve(dir)) return json({ error: 'That folder is too broad. Choose the film’s own folder.' }, 400);
      return json({ id: addProject(path.basename(dir), dir).id });
    }
    if (a === '/api/stop' && p) { if (runs[p.id]) halt(runs[p.id]); return json({}) }
    if (a === '/api/pins' && p) {
      const film = String(b.film || ''); if (!inside(p, film) || !VIDEO.has(path.extname(film).toLowerCase())) return json({ error: 'Not found' }, 404);
      const all = read(pinFile(p), {}), notes = cleanNotes(b.notes); if (notes.length) all[film] = notes; else delete all[film];
      write(pinFile(p), all); return json({});
    }
    if (a === '/api/reset' && p) {
      if (runs[p.id]) return json({ error: 'The agent is still working on this film.' }, 409);
      if (Object.hasOwn(agents, b.agent)) { delete chat(p).sessions[b.agent]; saveChat(p) } return json({});
    }
    if (a === '/api/send' && p) {
      if (runs[p.id]) return json({ error: 'The agent is still working on this film.' }, 409);
      if (!Object.hasOwn(agents, b.agent) || !agents[b.agent]) return json({ error: `${b.agent === 'codex' ? 'Codex' : 'Claude Code'} was not found on this computer.` }, 400);
      const text = String(b.text || '').slice(0, 20000), notes = cleanNotes(b.notes);
      if (!text.trim() && !notes.length) return json({ error: 'Write a message or pin a comment first.' }, 400);
      const film = b.film && inside(p, String(b.film)) ? String(b.film) : ''; send(p, { agent: b.agent, text, notes, film, net: b.net }); return json({});
    }
    json({ error: 'Not found' }, 404);
  } catch (e) { if (!s.headersSent) json({ error: e.message }, 500); else s.destroy() }
});
server.on('error', e => { if (e.code === 'EADDRINUSE' && port < 4840) server.listen(++port, '127.0.0.1'); else { console.error(e.message); process.exit(1) } });
server.on('listening', () => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`\n  Motion canvas is running: ${url}\n\n  Claude Code: ${agents.claude || 'not found'}\n  Codex:       ${agents.codex || 'not found'}\n  Cinetic:     ${skill || 'not found'}\n\n  Keep this window open. Close it to stop.\n`);
  if (!process.env.NO_OPEN) WIN ? spawn('cmd', ['/c', 'start', '', url], { windowsHide: true }) : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]).on('error', () => { });
});
const bye = () => { for (const r of Object.values(runs)) halt(r); setTimeout(() => process.exit(), 300) };
process.on('SIGINT', bye); process.on('SIGTERM', bye); process.on('SIGHUP', bye);
server.listen(port, '127.0.0.1');
