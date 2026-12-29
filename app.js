// The page: plays the films, collects pinned comments and talks to server.mjs.
const KEY = document.querySelector('meta[name=key]').content,
  $ = (i) => document.getElementById(i),
  v = $('v'),
  old = $('old'),
  el = (t, p = {}, ...k) => {
    const e = document.createElement(t);
    Object.assign(e, p);
    e.append(...k);
    return e;
  };
const mem = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, x) => {
    try {
      localStorage.setItem(k, x);
    } catch {}
  },
};
let pid = mem.get('p'),
  agent = mem.get('a') || 'claude',
  st = null,
  film = '',
  newest = '',
  notes = [],
  pins = null,
  pin = null,
  zoom = 1,
  sigs = {},
  fps = 60,
  versus = '';
const NAME = { claude: 'Claude Code', codex: 'Codex', you: 'You' },
  say = (s, bad) => {
    $('msg').textContent = s;
    $('msg').className = 'soft' + (bad ? ' err' : '');
  };
const api = async (a, b, q = '', id = pid) => {
  const r = await fetch(
    `/api/${a}?p=${id || ''}${q}`,
    b === undefined
      ? { headers: { 'x-key': KEY } }
      : { method: 'POST', headers: { 'x-key': KEY }, body: b instanceof Blob ? b : JSON.stringify(b) },
  );
  const j = await r.json();
  if (!r.ok) throw Error(j.error || 'Something went wrong');
  return j;
};
const url = (f) => `/media?p=${pid}&f=${encodeURIComponent(f)}&k=${KEY}`;
// Unsent comments are kept in the film's folder, one list per version.
let saving = Promise.resolve();
const savePins = (f = film, l = notes, id = pid) => {
  const b = { film: f, notes: [...l] };
  saving = saving
    .then(() => api('pins', b, '', id))
    .catch(() => say('Your comments could not be saved. They are lost if you reload.', true));
};
async function poll() {
  const id = pid;
  try {
    if (id && !pins) {
      const x = await api('pins');
      if (id !== pid) return;
      pins ??= x;
    }
    const s = await api('state');
    if (id !== pid) return;
    st = s;
    if (id && !s.project) clear(null);
    if (!pid) {
      const f = s.projects.find((x) => !x.missing);
      if (f) return choose(f.id);
    }
    paint();
  } catch (e) {
    say(e instanceof TypeError ? 'The helper window is closed. Start it again.' : e.message, true);
  }
}
setInterval(() => document.hidden || poll(), 1200);
document.addEventListener('visibilitychange', () => document.hidden || poll());
function clear(id) {
  pid = id;
  mem.set('p', id || '');
  film = newest = '';
  notes = [];
  pins = null;
  sigs = {};
  shut();
  for (const x of [v, old]) {
    x.removeAttribute('src');
    x.load();
  }
}
function choose(id) {
  clear(id);
  poll();
}
// Redraw a part of the page only when what it shows has changed, so menus, selected text and buttons survive.
const part = (n, k, f) => {
    k = JSON.stringify(k);
    if (sigs[n] !== k) {
      sigs[n] = k;
      f();
    }
  },
  put = (e, t) => {
    if (e.textContent !== t) e.textContent = t;
  };
function paint() {
  if (!st) return;
  const p = st.project,
    run = p?.run,
    L = $('log'),
    low = L.scrollHeight - L.scrollTop - L.clientHeight < 80;
  part('proj', [st.projects, pid], () =>
    $('proj').replaceChildren(
      ...st.projects.map((x) =>
        el('option', {
          value: x.id,
          textContent: x.name + (x.missing ? ' (folder not found)' : ''),
          disabled: x.missing,
          selected: x.id === pid,
        }),
      ),
    ),
  );
  $('proj').hidden = !st.projects.length;
  $('add').disabled = !p;
  put($('skill'), st.skill ? 'Cinetic skill found' : 'Cinetic skill not found');
  part('agent', [st.agents, agent], () => {
    document.querySelectorAll('[data-a]').forEach((b) => {
      b.setAttribute('aria-pressed', b.dataset.a === agent);
      b.title = st.agents[b.dataset.a] ? '' : 'Not found on this computer';
    });
    $('netT').textContent =
      agent === 'codex'
        ? 'Let Codex use the internet for music and packages'
        : 'Let Claude Code search the web and read web pages';
    if (!st.agents[agent]) say(`${NAME[agent]} was not found on this computer.`, true);
  });
  const fs = p?.films || [];
  if (fs[0] && fs[0].file !== newest) {
    newest = fs[0].file;
    if (!film || (!notes.length && !pin && v.paused)) {
      load(newest);
    } else say('A new version is ready in the version list.');
  }
  const count = (f) => pins?.[f]?.length || 0;
  part('film', [fs.map((f) => [f.file, count(f.file)]), film], () =>
    $('film').replaceChildren(
      ...fs.map((f) =>
        el('option', {
          value: f.file,
          textContent: f.file.split('/').pop() + (count(f.file) ? ` (${count(f.file)} unsent)` : ''),
          selected: f.file === film,
        }),
      ),
    ),
  );
  $('film').hidden = !fs.length;
  // Compare with the version before this one until another is chosen. The oldest version compares with the next one.
  const at = fs.findIndex((f) => f.file === film),
    rest = film ? fs.filter((f) => f.file !== film) : [],
    ref = (rest.find((f) => f.file === versus) || fs[at + 1] || fs[at - 1])?.file || '';
  part('cmp', [rest.map((f) => f.file), ref], () =>
    $('cmpF').replaceChildren(
      ...rest.map((f) =>
        el('option', { value: f.file, textContent: f.file.split('/').pop(), selected: f.file === ref }),
      ),
    ),
  );
  part('old', ref, () => {
    if (ref) old.src = url(ref);
    else old.removeAttribute('src');
  });
  $('cmpF').hidden = $('cmp').disabled = !rest.length;
  $('empty').hidden = !!film;
  $('stage').hidden = !film;
  $('new2').hidden = !!p;
  put(
    $('emptyT'),
    p
      ? 'Your film will appear here. Describe it on the right: what it is about, who will watch it, and the one object it should follow.'
      : 'Start a film, describe it, and your agent makes it here with the Cinetic skill.',
  );
  part('log', [p?.messages, !!run], () => {
    $('msgs').replaceChildren(
      ...(p?.messages || []).map((m) =>
        el(
          'div',
          { className: 'm ' + (m.who === 'you' ? 'you' : '') },
          el('b', { textContent: NAME[m.who] || m.who }),
          ...(m.notes || []).map((n) =>
            el('div', { className: 'soft', textContent: `${n.t.toFixed(2)} s: ${n.text}` }),
          ),
          m.text || '',
          m.error ? el('div', { className: 'err', textContent: m.error }) : '',
        ),
      ),
    );
    if (!run && !p?.messages.length)
      $('msgs').append(el('p', { className: 'soft', textContent: 'Messages with your agent show here.' }));
  });
  $('work').hidden = !run;
  if (run) {
    put(
      $('workT'),
      `${NAME[run.agent]} is working, ${Math.floor(run.seconds / 60)}:${String(run.seconds % 60).padStart(2, '0')}`,
    );
    put($('workD'), run.doing);
  }
  if (low) L.scrollTop = L.scrollHeight;
  $('send').disabled = !p || !!run || !st.agents[agent];
  $('fresh').disabled = !p || !!run || !p.sessions[agent];
  part('notes', [film, notes.map((n) => [n.t, n.text])], () =>
    $('notes').replaceChildren(
      ...notes.map((n, i) =>
        el(
          'div',
          { className: 'n' },
          el('span', { textContent: `${i + 1}. ${n.t.toFixed(2)} s: ${n.text}` }),
          el('button', { type: 'button', textContent: 'Show', onclick: () => seek(n.t) }),
          el('button', {
            type: 'button',
            textContent: 'Remove',
            onclick: () => {
              notes.splice(i, 1);
              savePins();
              paint();
              mark();
            },
          }),
        ),
      ),
    ),
  );
  part('secs', [film, p?.scenes?.[film]], secs);
  mark();
}
function load(f) {
  film = f;
  notes = (pins ??= {})[f] ??= [];
  shut();
  v.src = url(f);
  versus = '';
  fps = 60;
  const id = pid;
  api('fps', undefined, '&f=' + encodeURIComponent(f))
    .then((r) => {
      if (film === f && pid === id) fps = r.fps || 60;
    })
    .catch(() => {});
}
const D = () => v.duration || 0;
function secs() {
  const l = st?.project?.scenes?.[film],
    d = D(),
    s = (Array.isArray(l) ? l : []).filter((x) => x && Number.isFinite(x.from) && x.from < d);
  $('secs').replaceChildren(
    ...(s.length ? s : [{ name: film.split('/').pop(), from: 0 }]).map((x, i, a) => {
      const e = el('div', { textContent: x.name });
      e.style.flex = `${Math.max(0.01, (a[i + 1]?.from ?? d) - x.from)} 1 0`;
      return e;
    }),
  );
}
function mark() {
  $('marks').replaceChildren(
    ...notes.map((n) => {
      const i = el('i');
      i.style.left = (n.t / (D() || 1)) * 100 + '%';
      return i;
    }),
  );
  const w = v.videoWidth || 16,
    h = v.videoHeight || 9,
    u = w / ($('stage').clientWidth || 1),
    o = $('ov');
  o.setAttribute('viewBox', `0 0 ${w} ${h}`);
  o.replaceChildren();
  const dot = (x, y, s) => {
    const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle'),
      t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    for (const [k, z] of Object.entries({
      cx: x,
      cy: y,
      r: 14 * u,
      fill: '#ffd60a',
      stroke: '#141413',
      'stroke-width': 2 * u,
    }))
      c.setAttribute(k, z);
    for (const [k, z] of Object.entries({
      x,
      y: y + 5 * u,
      'text-anchor': 'middle',
      'font-size': 14 * u,
      'font-weight': 700,
    }))
      t.setAttribute(k, z);
    t.textContent = s;
    o.append(c, t);
  };
  notes.forEach((n, i) => Math.abs(n.t - v.currentTime) < 0.3 && dot(n.x, n.y, i + 1));
  if (pin) dot(pin.x, pin.y, '+');
}
function clock() {
  $('clock').textContent = `${v.currentTime.toFixed(2)} / ${D().toFixed(2)} s`;
  $('head').style.left = (v.currentTime / (D() || 1)) * 100 + '%';
}
function size() {
  const d = $('desk'),
    w = v.videoWidth || 16,
    h = v.videoHeight || 9,
    q = Math.min(d.clientWidth - 2, ((d.clientHeight - 2) * w) / h) * zoom;
  $('stage').style.width = q + 'px';
  $('stage').style.height = (q * h) / w + 'px';
  $('zf').textContent = zoom === 1 ? 'Fit' : Math.round(zoom * 100) + '%';
  mark();
}
const setZoom = (z) => {
  const d = $('desk'),
    a = (d.scrollLeft + d.clientWidth / 2) / d.scrollWidth,
    b = (d.scrollTop + d.clientHeight / 2) / d.scrollHeight;
  zoom = Math.max(1, Math.min(6, z));
  shut();
  size();
  d.scrollLeft = a * d.scrollWidth - d.clientWidth / 2;
  d.scrollTop = b * d.scrollHeight - d.clientHeight / 2;
};
new ResizeObserver(size).observe($('desk'));
v.onloadedmetadata = () => {
  size();
  secs();
  clock();
};
v.onseeked = () => {
  clock();
  mark();
};
v.onerror = () =>
  v.getAttribute('src') &&
  say('This video cannot play in the browser. Ask the agent for an H.264 MP4.', true);
const loop = () => {
  clock();
  mark();
  if (!v.paused) requestAnimationFrame(loop);
};
v.onplay = () => {
  $('play').textContent = 'Pause';
  shut();
  loop();
};
v.onpause = () => {
  $('play').textContent = 'Play';
  clock();
  mark();
};
const seek = (t) => {
    v.pause();
    shut();
    v.currentTime = Math.max(0, Math.min(D(), t));
  },
  toggle = () => film && (v.paused ? v.play().catch(() => {}) : v.pause());
// Land just inside the wanted frame, so rounding never shows the one before it.
const step = (n) => {
  const last = Math.ceil(D() * fps - 0.01) - 1,
    i = Math.min(last, Math.floor(v.currentTime * fps + 0.01)) + n;
  seek(Math.max(0, Math.min(last, i)) / fps + 0.001);
};
$('play').onclick = toggle;
$('b1').onclick = () => step(-1);
$('f1').onclick = () => step(1);
$('zi').onclick = () => setZoom(zoom * 1.4);
$('zo').onclick = () => setZoom(zoom / 1.4);
$('zf').onclick = () => setZoom(1);
$('desk').addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) {
      e.preventDefault();
      setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    }
  },
  { passive: false },
);
const peek = (on) => {
  if (on && old.error) say('That version cannot play in the browser.', true);
  else if (on && old.getAttribute('src')) {
    v.pause();
    old.currentTime = Math.min(v.currentTime, old.duration || 0);
    old.style.visibility = 'visible';
  } else old.style.visibility = 'hidden';
};
$('cmp').onpointerdown = () => peek(true);
for (const e of ['pointerup', 'pointerleave', 'pointercancel'])
  $('cmp').addEventListener(e, () => peek(false));
$('cmp').onkeydown = (e) => e.key === ' ' && peek(true);
$('cmp').onkeyup = () => peek(false);
let scrub = false;
const go = (e) => {
  const r = $('track').getBoundingClientRect();
  seek(((e.clientX - r.left) / r.width) * D());
};
$('track').onpointerdown = (e) => {
  scrub = true;
  $('track').setPointerCapture(e.pointerId);
  go(e);
};
$('track').onpointermove = (e) => scrub && go(e);
$('track').onpointerup = $('track').onpointercancel = () => (scrub = false);
function shut() {
  pin = null;
  $('pop').hidden = true;
  mark();
}
$('stage').onclick = (e) => {
  if (!v.videoWidth) return;
  v.pause();
  const r = $('stage').getBoundingClientRect(),
    d = $('desk').getBoundingClientRect();
  pin = {
    x: ((e.clientX - r.left) / r.width) * v.videoWidth,
    y: ((e.clientY - r.top) / r.height) * v.videoHeight,
  };
  mark();
  const p = $('pop');
  p.hidden = false;
  p.style.left = $('desk').scrollLeft + Math.max(6, Math.min(d.width - 284, e.clientX - d.left + 18)) + 'px';
  p.style.top = $('desk').scrollTop + Math.max(6, Math.min(d.height - 110, e.clientY - d.top + 14)) + 'px';
  $('popT').value = '';
  $('popT').focus({ preventScroll: true });
};
$('popX').onclick = shut;
$('pop').onsubmit = (e) => {
  e.preventDefault();
  const t = $('popT').value.trim();
  if (!t || !pin) return;
  const w = v.videoWidth,
    h = v.videoHeight,
    c = el('canvas', { width: w, height: h }),
    g = c.getContext('2d');
  g.drawImage(v, 0, 0, w, h);
  g.strokeStyle = '#ffd60a';
  g.lineWidth = Math.max(3, w / 260);
  g.beginPath();
  g.arc(pin.x, pin.y, w / 32, 0, 7);
  g.stroke();
  notes.push({
    t: v.currentTime,
    x: pin.x,
    y: pin.y,
    w,
    h,
    text: t,
    pic: c.toDataURL('image/jpeg', 0.88).split(',')[1],
  });
  notes.sort((a, b) => a.t - b.t);
  savePins();
  shut();
  paint();
  mark();
};
$('say').onsubmit = async (e) => {
  e.preventDefault();
  if ($('send').disabled) return;
  $('send').disabled = true;
  const id = pid,
    f = film,
    list = notes,
    sent = [...notes],
    text = $('text').value;
  try {
    await api('send', { agent, text, notes: sent, film, net: $('net').checked });
    if ($('text').value === text) $('text').value = '';
    if (sent.length) {
      list.splice(0, list.length, ...list.filter((n) => !sent.includes(n)));
      savePins(f, list, id);
    }
    say('');
    await poll();
  } catch (x) {
    say(x.message, true);
    $('send').disabled = false;
  }
};
$('stop').onclick = () => api('stop', {}).catch((x) => say(x.message, true));
$('fresh').onclick = async () => {
  try {
    await api('reset', { agent });
    say('Your next message starts a new conversation.');
    await poll();
  } catch (x) {
    say(x.message, true);
  }
};
$('text').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('say').requestSubmit();
  }
};
$('proj').onchange = (e) => choose(e.target.value);
$('film').onchange = (e) => {
  load(e.target.value);
  paint();
};
$('cmpF').onchange = (e) => {
  versus = e.target.value;
  paint();
};
document.querySelectorAll('[data-a]').forEach(
  (b) =>
    (b.onclick = () => {
      agent = b.dataset.a;
      mem.set('a', agent);
      $('net').checked = false;
      say('');
      paint();
    }),
);
let act = '';
const ask = (a, t, h, ph) => {
  act = a;
  $('dT').textContent = t;
  $('dH').textContent = h;
  $('dI').placeholder = ph;
  $('dI').value = '';
  $('dE').textContent = '';
  $('dlg').showModal();
};
$('new').onclick = $('new2').onclick = () =>
  ask(
    'new',
    'Name your film',
    'It gets its own folder inside motion-canvas, under projects.',
    'Coffee shop opening',
  );
$('open').onclick = () =>
  ask(
    'open',
    'Open a film folder',
    'The agent will be able to read and change files in this folder.',
    'C:\\Users\\You\\Videos\\my-film',
  );
$('dNo').onclick = () => $('dlg').close();
$('dlg').querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await api(act, act === 'new' ? { name: $('dI').value } : { dir: $('dI').value });
    $('dlg').close();
    choose(r.id);
    $('text').focus();
  } catch (x) {
    $('dE').textContent = x.message;
  }
};
const up = async (fs) => {
  if (!pid) return say('Start a film first.', true);
  const names = [],
    id = pid;
  for (const f of fs) {
    say(`Adding ${f.name}`);
    try {
      names.push((await api('upload', f, '&name=' + encodeURIComponent(f.name), id)).name);
    } catch (x) {
      return say(x.message, true);
    }
  }
  say(`Added ${names.join(', ')} to assets. Tell the agent how to use ${fs.length > 1 ? 'them' : 'it'}.`);
};
$('add').onclick = () => $('file').click();
$('file').onchange = (e) => {
  const f = [...e.target.files];
  e.target.value = '';
  if (f.length) up(f);
};
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  const f = [...e.dataTransfer.files];
  if (f.length) up(f);
});
addEventListener('keydown', (e) => {
  if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || $('dlg').open) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    toggle();
  } else if (e.key === 'ArrowLeft') e.shiftKey ? seek(v.currentTime - 0.5) : step(-1);
  else if (e.key === 'ArrowRight') e.shiftKey ? seek(v.currentTime + 0.5) : step(1);
});
poll();
