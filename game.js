// Blast Maze — PewPlay
// Arena 13×11 of stone pillars and wooden crates. Against 1–3 CPU bombers, two players on one
// device (keyboards or one half of the screen each) or online with the PewPlay module.
// Plain script (no modules): works by opening index.html directly.
// Zero-bar HUD (Tank Duel standard, adapted): mode panel top-left, big
// wins scoreboard top-centre with player colour bars, red fullscreen +
// pause/sound top-right (also in the menu), mini ping bottom-left online
// only. Touch: floating joystick + BOMB button, ghosted at rest.
(function () {
  'use strict';

  const GAME_ID = 'blast-maze';
  const CW = 13, CH = 11, FUSE = 2.4, FLAME_T = 0.55, ROUND_TIME = 120, WIN_ROUNDS = 2, MAX_ROUNDS = 5;
  const HARD = 1, CRATE = 2;
  const LEVELS = [{ label: 'Easy', think: 0.5, crates: 0.55 }, { label: 'Normal', think: 0.25, crates: 0.65 }, { label: 'Hard', think: 0.08, crates: 0.72 }];
  const NET_HZ = 30, NET_HZ_DIRECT = 60;
  const BASE_SPEED = 4.2, MAX_SPEED = 7.4;
  const STARTS = [[1, 1], [CW - 2, CH - 2], [CW - 2, 1], [1, CH - 2]];
  const DIRS = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] };
  const KINDS = ['bomb', 'fire', 'speed'];

  // colori dei bomberini (uguali nei due temi) e del campo (cambiano con il tema del sito)
  const PCOL = ['#14a39a', '#ef5b3a', '#3a6fe0', '#e0a81a'];
  const COL = {};
  const THEMES = {
    light: {
      bg: '#cfe3b8', bg2: '#a8cc8f', frame: '#6d8f57', frame2: '#587a44', floor: '#eef3d8', floor2: '#dde8c2',
      hard: '#9aa0ad', hardTop: '#bcc1cc', crate: '#c98b4a', crateLine: '#8a5a2b', bombRing: '', bomb: '#2b2a35',
      bombHi: '#6b6a7d', fuse: '#8a6a3a', text: '#26331f', muted: '#66755c', chip: '#fffdf4', chipLine: '#d8dfc4',
      outline: 'rgba(38,51,31,.45)', shadow: 'rgba(58,84,40,.25)',
    },
    dark: {
      bg: '#22351f', bg2: '#16240f', frame: '#3d5c33', frame2: '#2f4a27', floor: '#43563a', floor2: '#3a4e33',
      hard: '#6b7280', hardTop: '#878e9c', crate: '#a8713a', crateLine: '#6e4520', bombRing: '#e8e4c8', bomb: '#17171f',
      bombHi: '#4a4a5a', fuse: '#c9a46a', text: '#f2f5e4', muted: '#b6c4a4', chip: '#1e2c1c', chipLine: '#3d5c33',
      outline: 'rgba(0,0,0,.55)', shadow: 'rgba(0,0,0,.35)',
    },
  };
  function applyTheme() {
    const t = (window.PewPlayTheme && window.PewPlayTheme.get()) || 'dark';
    Object.assign(COL, THEMES[t] || THEMES.dark);
  }
  applyTheme();
  window.addEventListener('pewplay-theme', applyTheme);

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* blocked */ } },
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const arr = v => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).sort((a, b) => a - b).map(k => v[k]) : []);

  // ── DOM ───────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const overlay = $('overlay'), ovTitle = $('ov-title'), ovText = $('ov-text');
  const startEl = $('start'), actionsEl = $('actions'), recordEl = $('record');
  const ovPrimary = $('ov-primary'), ovSecondary = $('ov-secondary');
  const btnPause = $('btn-pause'), btnSound = $('btn-sound'), btnFs = $('btn-fullscreen');
  const hudMode = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub'), hudPowers = $('hud-powers');
  const scoreEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms');
  const segBtns = Array.from(document.querySelectorAll('.seg-btn'));
  const rivBtns = Array.from(document.querySelectorAll('.riv-btn'));

  // ── state ─────────────────────────────────────────
  let W = 0, H = 0, dpr = 1, geo = { cs: 30, ox: 0, oy: 0, port: false };
  let mode = 'cpu';                 // cpu | duo | online
  let level = clamp(store.get('level', 1), 0, 2);
  let rivals = clamp(store.get('rivals', 1), 1, 3);
  let soundOn = store.get('sound', true);
  let state = 'menu';               // menu | playing | paused | over
  let G = null, time = 0, shake = 0, roundId = 0;
  let ovActions = {}, roundPanel = false;
  let touchUI = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  const touchDir = [null, null];    // direzione joystick per giocatore locale (0 e 1)
  const touchEl = $('touch-controls');
  const tcSets = Array.from(touchEl.querySelectorAll('.tc-set')).map(el => ({
    el, zone: el.querySelector('.tc-zone'), stick: el.querySelector('.tc-stick'),
    knob: el.querySelector('.tc-knob'), bombBtn: el.querySelector('.tc-bomb'),
    pointerId: null, cx: 0, cy: 0,
  }));
  function resetTouch() {
    touchDir[0] = touchDir[1] = null;
    for (const set of tcSets) { set.pointerId = null; set.stick.classList.remove('active'); set.bombBtn.classList.remove('on'); }
  }
  function restStick(set) {
    const duo = mode === 'duo';
    const edge = duo ? clamp(W * 0.135, 64, 84) : 84;
    const x = set === tcSets[0] ? edge : W - edge;
    set.cx = x; set.cy = H - 84;
    set.stick.style.left = set.cx + 'px'; set.stick.style.top = set.cy + 'px';
    set.knob.style.transform = 'translate(-50%,-50%)';
  }
  const held = [[], []];            // direzioni tenute premute, per giocatore locale (0 e 1)
  let room = null, net = null;

  // ── sound ─────────────────────────────────────────
  let actx = null, noiseBuf = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, dur, type, vol, delay, f2) {
    const a = audio(); if (!a) return;
    const t = a.currentTime + (delay || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.1, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function boom() {
    const a = audio(); if (!a) return;
    if (!noiseBuf) { noiseBuf = a.createBuffer(1, a.sampleRate * 0.5, a.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); }
    const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.value = 700; g.gain.value = 0.22;
    s.connect(f).connect(g).connect(a.destination); s.start();
    tone(90, 0.3, 'sine', 0.18, 0, 40);
  }
  const sfx = {
    drop() { tone(220, 0.06, 'square', 0.04); },
    boom,
    item() { tone(660, 0.08, 'triangle', 0.1); tone(990, 0.1, 'triangle', 0.08, 0.06); },
    out() { tone(420, 0.4, 'sawtooth', 0.07, 0, 110); },
    win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.1)); },
    lose() { [392, 330, 262].forEach((f, i) => tone(f, 0.3, 'sine', 0.1, i * 0.13)); },
    click() { tone(660, 0.04, 'sine', 0.05); },
  };

  // ── round setup ───────────────────────────────────
  function makePlayer(i, cpu) {
    const [x, y] = STARTS[i];
    return { i, x, y, fx: x, fy: y, tx: x, ty: y, t: 1, alive: true, maxB: 1, range: 2, speed: BASE_SPEED, want: null, cpu, think: 0, face: 'D', deathT: 0 };
  }
  function playerCount() { return mode === 'cpu' ? rivals + 1 : 2; }
  function newRound(keep) {
    const crates = LEVELS[mode === 'cpu' ? level : 1].crates;
    const g = new Uint8Array(CW * CH);
    const items = new Map();
    const safe = (x, y) => STARTS.some(([sx, sy]) => Math.abs(sx - x) + Math.abs(sy - y) <= 1);
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      if (x === 0 || y === 0 || x === CW - 1 || y === CH - 1 || (x % 2 === 0 && y % 2 === 0)) g[y * CW + x] = HARD;
      else if (!safe(x, y) && Math.random() < crates) {
        g[y * CW + x] = CRATE;
        if (Math.random() < 0.3) items.set(y * CW + x, { kind: pick(['bomb', 'fire', 'fire', 'speed', 'bomb']), shown: false });
      }
    }
    roundId++;
    const n = playerCount();
    G = {
      g, items, bombs: [], flames: [], bits: [],
      wins: keep ? keep.wins : new Array(n).fill(0), round: keep ? keep.round + 1 : 1,
      end: null, endT: 0, left: ROUND_TIME, msg: 'Round ' + (keep ? keep.round + 1 : 1), msgT: 1.4, rid: roundId,
      P: Array.from({ length: n }, (_, i) => makePlayer(i, mode === 'cpu' && i > 0)),
    };
    if (mode === 'online') G.P[1].remote = true;
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= CW || y >= CH ? HARD : G.g[y * CW + x]);
  const bombAt = (x, y) => G.bombs.find(b => b.x === x && b.y === y) || (net && !net.host && net.myBombs.find(b => b.x === x && b.y === y));
  const walkable = (x, y) => at(x, y) === 0 && !bombAt(x, y);

  // ── bombs ─────────────────────────────────────────
  function placeBombAt(p, x, y) {
    if (!p.alive || G.end || at(x, y) !== 0 || G.bombs.some(b => b.x === x && b.y === y)) return false;
    if (G.bombs.filter(b => b.owner === p.i).length >= p.maxB) return false;
    G.bombs.push({ x, y, t: FUSE, owner: p.i, range: p.range });
    sfx.drop();
    return true;
  }
  function blastCells(b) {
    const out = [[b.x, b.y, 'c']];
    for (const [dx, dy, d] of [[1, 0, 'h'], [-1, 0, 'h'], [0, 1, 'v'], [0, -1, 'v']]) {
      for (let k = 1; k <= b.range; k++) {
        const x = b.x + dx * k, y = b.y + dy * k, c = at(x, y);
        if (c === HARD) break;
        out.push([x, y, d]);
        if (c === CRATE) break;
      }
    }
    return out;
  }
  function explode(b) {
    G.bombs.splice(G.bombs.indexOf(b), 1);
    sfx.boom(); shake = 0.25;
    for (const [x, y, d] of blastCells(b)) {
      const i = y * CW + x;
      if (G.g[i] === CRATE) {
        G.g[i] = 0; G.bits.push({ x, y, t: 0 });
        const it = G.items.get(i); if (it) it.shown = true;
      } else if (G.items.has(i) && G.items.get(i).shown && d !== 'c') G.items.delete(i);
      G.flames.push({ x, y, d, t: FLAME_T, owner: b.owner });
      const other = G.bombs.find(o => o.x === x && o.y === y);
      if (other && other.t > 0.05) other.t = 0.05; // reazione a catena
    }
  }
  // mappa del pericolo: tempo prima che una cella venga colpita
  function dangerMap() {
    const D = new Float32Array(CW * CH).fill(99);
    for (const b of G.bombs.slice().sort((a, c) => a.t - c.t)) for (const [x, y] of blastCells(b)) { const i = y * CW + x; D[i] = Math.min(D[i], b.t); }
    for (const f of G.flames) D[f.y * CW + f.x] = 0;
    return D;
  }

  // ── computer ──────────────────────────────────────
  function bfs(p, D, goal) {
    const prev = new Map([[p.y * CW + p.x, -1]]), q = [[p.x, p.y, 0]];
    for (let h = 0; h < q.length; h++) {
      const [x, y, d] = q[h], i = y * CW + x;
      if (goal(x, y, d)) { let c = i; const path = []; while (prev.get(c) !== -1) { path.push(c); c = prev.get(c); } return path.reverse(); }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, j = ny * CW + nx;
        if (prev.has(j) || at(nx, ny) !== 0 || bombAt(nx, ny)) continue;
        const arrive = (d + 1) / p.speed;
        if (D[j] === 0 || (D[j] < arrive + 0.35 && D[j] > arrive - 0.7)) continue;
        prev.set(j, i); q.push([nx, ny, d + 1]);
      }
    }
    return null;
  }
  function cpu(p, dt) {
    p.think -= dt; if (p.t < 1 || p.think > 0) return;
    p.think = LEVELS[level].think * rand(0.6, 1.4);
    const D = dangerMap(), here = p.y * CW + p.x;
    if (D[here] < 99) return go(p, bfs(p, D, (x, y) => D[y * CW + x] >= 99));
    const targets = blastCells({ x: p.x, y: p.y, range: p.range });
    const useful = targets.some(([x, y]) => at(x, y) === CRATE) || G.P.some(o => o !== p && o.alive && targets.some(([x, y]) => o.x === x && o.y === y));
    if (useful && G.bombs.filter(b => b.owner === p.i).length < p.maxB) {
      const D2 = D.slice(); for (const [x, y] of targets) D2[y * CW + x] = Math.min(D2[y * CW + x], FUSE);
      const esc = bfs(p, D2, (x, y) => D2[y * CW + x] >= 99);
      if (esc && esc.length && esc.length < 6) { placeBombAt(p, p.x, p.y); return go(p, esc); }
    }
    const path = bfs(p, D, (x, y, d) => d > 0 && (((G.items.get(y * CW + x) || {}).shown) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => at(x + dx, y + dy) === CRATE) || G.P.some(o => o !== p && o.alive && Math.abs(o.x - x) + Math.abs(o.y - y) <= 1)));
    if (path) go(p, path.slice(0, 1));
    else if (Math.random() < 0.3) { const d = pick([[1, 0], [-1, 0], [0, 1], [0, -1]]); if (walkable(p.x + d[0], p.y + d[1]) && D[(p.y + d[1]) * CW + p.x + d[0]] >= 99) stepTo(p, p.x + d[0], p.y + d[1]); }
  }
  function go(p, path) { if (path && path.length) stepTo(p, path[0] % CW, Math.floor(path[0] / CW)); }
  function stepTo(p, x, y) {
    p.face = x > p.x ? 'R' : x < p.x ? 'L' : y > p.y ? 'D' : 'U';
    if (!walkable(x, y)) return false;
    p.fx = p.x; p.fy = p.y; p.tx = x; p.ty = y; p.t = 0;
    return true;
  }
  // un passo di movimento di un personaggio (anche il mio, da ospite online)
  function movePlayer(p, dt) {
    if (p.t < 1) {
      p.t = Math.min(1, p.t + dt * p.speed);
      if (p.t >= 1) { p.x = p.tx; p.y = p.ty; p.fx = p.x; p.fy = p.y; }
    }
    if (p.t >= 1 && p.want && !p.cpu && !p.remote) {
      const [dx, dy] = DIRS[p.want];
      stepTo(p, p.x + dx, p.y + dy);
    }
  }
  const cellOf = p => (p.t < 0.5 ? [p.fx, p.fy] : [p.tx, p.ty]);

  // ── simulation (local games and online host) ───────
  function update(dt) {
    for (const b of G.bits) b.t += dt;
    G.bits = G.bits.filter(b => b.t < 0.5);
    G.msgT -= dt;
    if (G.end) {
      G.endT += dt;
      for (const p of G.P) if (!p.alive) p.deathT += dt;
      if (G.endT > 1.0 && !G.endShown) { G.endShown = true; showRoundPanel(); }
      if (G.endT > 3.2) afterRound();
      return;
    }
    // in vs Computer, dopo la mia uscita la battaglia continua un po' più veloce
    const fast = mode === 'cpu' && !G.P[0].alive ? 1.6 : 1;
    dt *= fast;
    G.left -= dt;
    for (const b of G.bombs.slice()) { b.t -= dt; if (b.t <= 0) explode(b); }
    for (const f of G.flames) f.t -= dt;
    G.flames = G.flames.filter(f => f.t > 0);
    for (const p of G.P) {
      if (!p.alive) { p.deathT += dt; continue; }
      if (!p.remote) movePlayer(p, dt);
      if (p.cpu) cpu(p, dt);
      const [cx, cy] = cellOf(p);
      if (p.t >= 1 || p.remote) {
        const k = p.y * CW + p.x, it = G.items.get(k);
        if (it && it.shown && p.t >= 1) {
          G.items.delete(k);
          if (it.kind === 'bomb') p.maxB = Math.min(8, p.maxB + 1);
          if (it.kind === 'fire') p.range = Math.min(8, p.range + 1);
          if (it.kind === 'speed') p.speed = Math.min(MAX_SPEED, p.speed + 0.8);
          if (isMe(p.i) || mode === 'duo') sfx.item();
        }
      }
      if (G.flames.some(f => f.x === cx && f.y === cy)) { p.alive = false; p.deathT = 0; sfx.out(); }
    }
    const alive = G.P.filter(p => p.alive);
    const humanOut = mode === 'cpu' && !G.P[0].alive;
    if (humanOut) G.outT = (G.outT || 0) + dt;
    if (alive.length <= 1 || G.left <= 0 || G.outT > 20) endRound(alive.length === 1 ? alive[0].i : -1);
  }
  function endRound(w) {
    G.end = { w }; G.endT = 0;
    if (w >= 0) G.wins[w]++;
    if (w >= 0 && (isMe(w) || mode === 'duo')) sfx.win();
  }
  function afterRound() {
    const top = Math.max(...G.wins);
    if (top >= WIN_ROUNDS || G.round >= MAX_ROUNDS) return finish();
    if (roundPanel) hideOverlay();
    newRound(G);
  }
  function matchWinner() {
    const top = Math.max(...G.wins);
    const leaders = G.wins.map((w, i) => (w === top ? i : -1)).filter(i => i >= 0);
    return top > 0 && leaders.length === 1 ? leaders[0] : -1;
  }

  // ── view ──────────────────────────────────────────
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    readSafe();
    layout();
  }
  // margini dal bordo più la zona sicura del telefono (notch, angoli arrotondati)
  const EDGE = 14;
  let SAFE = { t: 0, r: 0, b: 0, l: 0 };
  function readSafe() {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(d);
    const cs = getComputedStyle(d);
    SAFE = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
    d.remove();
  }
  // spazio in alto per scoreboard/modo/pulsanti: misurato dal DOM, mai sovrapposto al campo
  function hudTop() {
    if (state === 'menu' || !G) return SAFE.t + 84;
    const r = scoreEl.getBoundingClientRect();
    return Math.max(r.bottom, SAFE.t + 70) + 12;
  }
  // Campo a tutta area sotto l'HUD: joystick flottante e BOMB sono overlay
  // semitrasparenti in basso (come Tank), non rubano spazio al campo.
  function layout() {
    const S = SAFE;
    const port = H > W * 1.05;
    const top = hudTop();
    const VW = CW - 2, VH = CH - 2;          // si vede solo l'interno (11×9): il bordo è la cornice
    const A = { x: S.l + EDGE, y: top, w: W - S.l - S.r - EDGE * 2, h: H - top - S.b - EDGE };
    const cs = Math.max(8, Math.min((A.w - 12) / VW, (A.h - 12) / VH));
    // in verticale il campo sta più in alto: sotto restano joystick e BOMB
    const oy = A.y + Math.max(0, (A.h - VH * cs) * (port && touchUI ? 0.42 : 0.5));
    geo = { port, cs, ox: A.x + (A.w - VW * cs) / 2 - cs, oy: oy - cs };
  }
  const sx = x => geo.ox + x * geo.cs, sy = y => geo.oy + y * geo.cs;

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function disc(x, y, r, c) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  function text(s, x, y, size, color, align, weight) {
    ctx.font = (weight || 700) + ' ' + size + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.fillText(s, x, y);
  }

  // il punto di vista: in online l'ospite è il giocatore 1
  const myIndex = () => (mode === 'online' && net && !net.host ? 1 : 0);
  const isMe = i => (mode === 'duo' ? false : i === myIndex());
  function pcolor(i) {
    if (mode === 'online' && net && !net.host && i < 2) return PCOL[1 - i];   // io sempre verde acqua
    return PCOL[i];
  }
  function pname(i) {
    if (mode === 'duo') return 'P' + (i + 1);
    if (mode === 'online') return i === myIndex() ? 'You' : 'Rival';
    return ['You', 'Red', 'Blue', 'Gold'][i];
  }

  function drawItem(it, x, y, cs) {
    const s = cs * 0.66, c = { bomb: '#3d4fc4', fire: '#c2410c', speed: '#0f7a52' }[it.kind];
    rr(x - s / 2, y - s / 2, s, s, s * 0.22); ctx.fillStyle = c; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.5, cs * 0.06); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (it.kind === 'bomb') {
      ctx.beginPath(); ctx.arc(x - s * 0.05, y + s * 0.07, s * 0.24, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + s * 0.1, y - s * 0.12); ctx.quadraticCurveTo(x + s * 0.2, y - s * 0.3, x + s * 0.3, y - s * 0.28); ctx.stroke();
    } else if (it.kind === 'fire') {
      ctx.beginPath();
      ctx.moveTo(x, y - s * 0.32);
      ctx.bezierCurveTo(x + s * 0.32, y - s * 0.02, x + s * 0.26, y + s * 0.3, x, y + s * 0.3);
      ctx.bezierCurveTo(x - s * 0.26, y + s * 0.3, x - s * 0.3, y - s * 0.02, x, y - s * 0.32);
      ctx.fill();
    } else {
      for (const o of [-0.12, 0.1]) { ctx.beginPath(); ctx.moveTo(x + (o - 0.1) * s, y - s * 0.2); ctx.lineTo(x + (o + 0.1) * s, y); ctx.lineTo(x + (o - 0.1) * s, y + s * 0.2); ctx.stroke(); }
    }
  }
  function drawBomb(x, y, t, cs, local) {
    const pulse = 1 + Math.sin((FUSE - t) * (8 + (FUSE - t) * 6)) * 0.06, r = cs * 0.32 * pulse;
    const cx = sx(x + 0.5), cy = sy(y + 0.55);
    if (COL.bombRing) disc(cx, cy, r + Math.max(1.5, cs * 0.05), COL.bombRing);
    disc(cx, cy, r, COL.bomb);
    disc(cx - r * 0.35, cy - r * 0.35, r * 0.22, COL.bombHi);
    ctx.strokeStyle = COL.fuse; ctx.lineWidth = Math.max(1.5, cs * 0.06); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx + r * 0.5, cy - r * 0.7); ctx.quadraticCurveTo(cx + r * 0.9, cy - r * 1.3, cx + r * 1.0, cy - r * 1.35); ctx.stroke();
    disc(cx + r * 1.0, cy - r * 1.4, cs * (Math.sin(time * 30) > 0 ? 0.09 : 0.07), '#ff8a2a');
    if (local) { ctx.globalAlpha = 1; }
  }
  function drawBomber(p) {
    const cs = geo.cs;
    const x = lerp(p.fx, p.tx, p.t), y = lerp(p.fy, p.ty, p.t);
    const cx = sx(x + 0.5), cy = sy(y + 0.5);
    let a = 1, sc = 1;
    if (!p.alive) { if (p.deathT > 0.8) return; a = 1 - p.deathT / 0.8; sc = 1 - p.deathT * 0.5; }
    ctx.globalAlpha = a;
    ctx.fillStyle = COL.shadow;
    ctx.beginPath(); ctx.ellipse(cx, cy + cs * 0.36, cs * 0.3 * sc, cs * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    const r = cs * 0.37 * sc, bob = p.t < 1 ? Math.abs(Math.sin(p.t * Math.PI)) * cs * 0.05 : 0;
    const col = pcolor(p.i);
    disc(cx, cy - bob, r + Math.max(1, cs * 0.04), COL.outline);
    disc(cx, cy - bob, r, col);
    // visiera
    if (p.face !== 'U') {
      const fx = p.face === 'L' ? -0.22 : p.face === 'R' ? 0.22 : 0;
      rr(cx + fx * r - r * 0.55, cy - bob - r * 0.42, r * 1.1, r * 0.62, r * 0.3); ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.fillStyle = '#161622';
      ctx.fillRect(cx + fx * r - r * 0.3, cy - bob - r * 0.3, r * 0.16, r * 0.36);
      ctx.fillRect(cx + fx * r + r * 0.14, cy - bob - r * 0.3, r * 0.16, r * 0.36);
    } else {
      disc(cx, cy - bob - r * 0.1, r * 0.25, 'rgba(255,255,255,.55)');
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    syncHud();
    layout();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // giardino a tutta pagina: gradiente, ciuffi d'erba e fiorellini fuori dall'arena
    let gr = ctx.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, COL.bg); gr.addColorStop(1, COL.bg2);
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = COL.frame; ctx.globalAlpha = 0.35;
    for (let i = 0; i < 140; i++) ctx.fillRect((i * 173) % Math.max(1, W), (i * 97) % Math.max(1, H), 3, 7);
    ctx.globalAlpha = 0.8;
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = ['#ffffff', '#f2c14e', '#ef8fb5'][i % 3];
      ctx.beginPath(); ctx.arc((i * 211 + 40) % Math.max(1, W), (i * 131 + 30) % Math.max(1, H), 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (!G) return;
    // alberelli e cespugli sul prato, solo fuori dall'arena
    const ax0 = sx(1) - 26, ax1 = sx(CW - 1) + 26, ay0 = sy(1) - 26, ay1 = sy(CH - 1) + 26;
    for (const [fx, fy, sc] of [[0.06, 0.3, 1], [0.1, 0.72, 0.8], [0.94, 0.32, 1], [0.9, 0.74, 0.85], [0.05, 0.52, 0.7], [0.95, 0.54, 0.7], [0.16, 0.92, 0.75], [0.84, 0.92, 0.75]]) {
      const tx = W * fx, ty = H * fy;
      if (tx > ax0 - 40 && tx < ax1 + 40 && ty > ay0 - 40 && ty < ay1 + 40) continue;
      ctx.fillStyle = '#7a5230'; ctx.fillRect(tx - 4 * sc, ty, 8 * sc, 26 * sc);
      ctx.fillStyle = COL.frame;
      ctx.beginPath(); ctx.arc(tx, ty - 18 * sc, 30 * sc, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = COL.frame2;
      ctx.beginPath(); ctx.arc(tx - 16 * sc, ty - 4 * sc, 20 * sc, 0, Math.PI * 2); ctx.arc(tx + 16 * sc, ty - 4 * sc, 20 * sc, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.beginPath(); ctx.arc(tx - 10 * sc, ty - 28 * sc, 10 * sc, 0, Math.PI * 2); ctx.fill();
    }
    const cs = geo.cs;
    ctx.save();
    if (shake > 0) ctx.translate(rand(-1, 1) * shake * 10, rand(-1, 1) * shake * 10);
    // siepe intorno all'arena, con ombra sul prato
    rr(sx(1) - 10, sy(1) - 6, (CW - 2) * cs + 20, (CH - 2) * cs + 20, 16); ctx.fillStyle = COL.shadow; ctx.fill();
    rr(sx(1) - 10, sy(1) - 10, (CW - 2) * cs + 20, (CH - 2) * cs + 20, 16); ctx.fillStyle = COL.frame2; ctx.fill();
    rr(sx(1) - 6, sy(1) - 6, (CW - 2) * cs + 12, (CH - 2) * cs + 12, 13); ctx.fillStyle = COL.frame; ctx.fill();
    // pavimento a scacchi leggeri
    ctx.fillStyle = COL.floor; ctx.fillRect(sx(1), sy(1), (CW - 2) * cs, (CH - 2) * cs);
    ctx.fillStyle = COL.floor2;
    for (let y = 1; y < CH - 1; y++) for (let x = 1; x < CW - 1; x++) if ((x + y) % 2) ctx.fillRect(sx(x), sy(y), cs, cs);
    // oggetti raccoglibili
    for (const [i, it] of G.items) if (it.shown) drawItem(it, sx(i % CW + 0.5), sy(Math.floor(i / CW) + 0.5), cs);
    // pietre e casse
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      const c = at(x, y); if (!c || x === 0 || y === 0 || x === CW - 1 || y === CH - 1) continue;
      const X = sx(x), Y = sy(y);
      if (c === HARD) {
        ctx.fillStyle = COL.shadow; ctx.beginPath(); ctx.ellipse(X + cs / 2, Y + cs * 0.92, cs * 0.4, cs * 0.1, 0, 0, Math.PI * 2); ctx.fill();
        rr(X + cs * 0.04, Y + cs * 0.04, cs * 0.92, cs * 0.92, cs * 0.14); ctx.fillStyle = COL.hard; ctx.fill();
        rr(X + cs * 0.12, Y + cs * 0.1, cs * 0.76, cs * 0.62, cs * 0.1); ctx.fillStyle = COL.hardTop; ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(X + cs * 0.18, Y + cs * 0.16, cs * 0.3, cs * 0.07);
      } else {
        ctx.fillStyle = COL.shadow; ctx.beginPath(); ctx.ellipse(X + cs / 2, Y + cs * 0.94, cs * 0.4, cs * 0.09, 0, 0, Math.PI * 2); ctx.fill();
        rr(X + cs * 0.06, Y + cs * 0.06, cs * 0.88, cs * 0.88, cs * 0.1); ctx.fillStyle = COL.crate; ctx.fill();
        ctx.strokeStyle = COL.crateLine; ctx.lineWidth = Math.max(1.5, cs * 0.07); ctx.stroke();
        ctx.lineWidth = Math.max(1, cs * 0.045);
        ctx.beginPath();
        ctx.moveTo(X + cs * 0.2, Y + cs * 0.2); ctx.lineTo(X + cs * 0.8, Y + cs * 0.8);
        ctx.moveTo(X + cs * 0.8, Y + cs * 0.2); ctx.lineTo(X + cs * 0.2, Y + cs * 0.8);
        ctx.moveTo(X + cs * 0.06, Y + cs * 0.5); ctx.lineTo(X + cs * 0.94, Y + cs * 0.5);
        ctx.stroke();
      }
    }
    // schegge delle casse
    for (const b of G.bits) {
      ctx.fillStyle = COL.crate; ctx.globalAlpha = Math.max(0, 1 - b.t * 2);
      for (let k = 0; k < 5; k++) { const ang = k * 1.26 + b.x, d = b.t * cs * 1.3; ctx.fillRect(sx(b.x + 0.5) + Math.cos(ang) * d, sy(b.y + 0.5) + Math.sin(ang) * d, cs * 0.14, cs * 0.1); }
      ctx.globalAlpha = 1;
    }
    for (const b of G.bombs) drawBomb(b.x, b.y, b.t, cs);
    if (net && !net.host) for (const b of net.myBombs) if (!G.bombs.some(o => o.x === b.x && o.y === b.y)) drawBomb(b.x, b.y, FUSE, cs, true);
    // fiamme: forme piene arancio con cuore giallo
    for (const f of G.flames) {
      const k = clamp(f.t / FLAME_T, 0, 1), X = sx(f.x + 0.5), Y = sy(f.y + 0.5);
      ctx.globalAlpha = 0.35 + 0.65 * k;
      const w1 = cs * (0.5 + 0.35 * k), w2 = w1 * 0.5;
      for (const [w, c] of [[w1, '#ff7a1a'], [w2, '#ffd23f']]) {
        ctx.fillStyle = c;
        if (f.d === 'c') { ctx.beginPath(); ctx.arc(X, Y, w * 0.62, 0, Math.PI * 2); ctx.fill(); }
        else if (f.d === 'h') ctx.fillRect(X - cs * 0.51, Y - w / 2, cs * 1.02, w);
        else ctx.fillRect(X - w / 2, Y - cs * 0.51, w, cs * 1.02);
      }
      ctx.globalAlpha = 1;
    }
    G.P.slice().sort((a, b) => lerp(a.fy, a.ty, a.t) - lerp(b.fy, b.ty, b.t)).forEach(drawBomber);
    ctx.restore();
    if (state !== 'menu') roundMsg();
  }

  // HUD nel DOM: modalità alto-sinistra, vittorie grandi alto-centro con
  // barretta colore per giocatore, ping mini basso-sinistra solo online.
  let sbStruct = '', hudCache = '';
  function syncHud() {
    const inGame = state !== 'menu' && !!G;
    hudMode.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    btnPause.classList.toggle('hidden', !inGame);
    const showTc = inGame && touchUI;
    touchEl.classList.toggle('hidden', !showTc);
    touchEl.classList.toggle('duo', mode === 'duo');
    touchEl.classList.toggle('solo', mode !== 'duo');
    if (showTc) for (const set of tcSets) if (set.pointerId === null) restStick(set);
    const ping = inGame && mode === 'online' && net && net.rtt;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      const ms = Math.round(net.rtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 100 ? '' : ms <= 200 ? 'warn' : 'bad';
    }
    if (!inGame) { hudCache = ''; return; }
    const n = G.P.length;
    const struct = G.P.map((p, i) => pname(i) + pcolor(i)).join('|');
    if (struct !== sbStruct) {
      sbStruct = struct;
      const midAt = Math.floor(n / 2);
      let html = '';
      for (let i = 0; i <= n; i++) {
        if (i === midAt) html += '<div class="sb-mid"><span id="sb-round">ROUND 1</span><span class="sb-time" id="sb-time">2:00</span><span>FIRST TO ' + WIN_ROUNDS + '</span></div>';
        if (i < n) html += '<div class="sb-side" id="sb-side-' + i + '" style="box-shadow:inset 0 5px 0 ' + pcolor(i) + '"><div class="sb-name">' + pname(i) + '</div><div class="sb-score" id="sb-wins-' + i + '">0</div></div>';
      }
      scoreEl.innerHTML = html;
      hudCache = '';
    }
    const left = Math.max(0, Math.ceil(G.left));
    const timeTxt = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
    const me = mode !== 'duo' ? G.P[myIndex()] : null;
    const powers = me ? 'Bombs ' + me.maxB + ' · Fire ' + me.range + ' · Speed ' + (Math.round((me.speed - BASE_SPEED) / 0.8) + 1) : '';
    const key = [mode, level, rivals, G.round, timeTxt, G.wins.join(','), G.P.map(p => p.alive ? 1 : 0).join(''), powers].join('|');
    if (key === hudCache) return;
    hudCache = key;
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer' : mode === 'duo' ? '2 Players' : 'Online';
    hudModeSub.textContent = mode === 'cpu' ? LEVELS[level].label + ' · ' + rivals + (rivals === 1 ? ' rival' : ' rivals') + ' · first to ' + WIN_ROUNDS
      : mode === 'duo' ? 'Teal vs Red · first to ' + WIN_ROUNDS + ' rounds' : 'First to ' + WIN_ROUNDS + ' rounds';
    hudPowers.textContent = powers;
    hudPowers.classList.toggle('hidden', !powers);
    const rEl = $('sb-round'), tEl = $('sb-time');
    if (rEl) rEl.textContent = 'ROUND ' + G.round;
    if (tEl) tEl.textContent = timeTxt;
    for (let i = 0; i < n; i++) {
      const wEl = $('sb-wins-' + i), sEl = $('sb-side-' + i);
      if (wEl) wEl.textContent = G.wins[i];
      if (sEl) sEl.classList.toggle('out', !G.P[i].alive);
    }
  }
  function roundMsg() {
    if (G.msgT > 0 && !G.end) {
      ctx.globalAlpha = clamp(G.msgT * 2, 0, 1);
      ctx.font = '800 22px system-ui, sans-serif';
      const tw = ctx.measureText(G.msg).width + 44;
      const mx = geo.ox + geo.cs * CW / 2, my = geo.oy + geo.cs * CH / 2;
      rr(mx - tw / 2, my - 25, tw, 50, 9); ctx.fillStyle = COL.chip; ctx.fill();
      ctx.strokeStyle = COL.chipLine; ctx.lineWidth = 1.5; ctx.stroke();
      text(G.msg, mx, my + 1, 22, COL.text, 'center', 800);
      ctx.globalAlpha = 1;
    }
  }

  // ── loop ──────────────────────────────────────────
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    time += dt;
    if (G && state !== 'menu') {
      if (mode === 'online' && net) {
        if (net.host) { if (state !== 'over' && !net.waiting) update(dt); hostSend(dt); }
        else guestUpdate(dt);
        watchdog();
      } else if (state === 'playing') update(dt);
    }
    shake = Math.max(0, shake - dt);
    draw();
    requestAnimationFrame(frame);
  }

  // ── online ───────────────────────────────────────
  // L'host (giocatore 0) calcola bombe, fiamme, casse, oggetti e round. L'ospite (giocatore 1) muove
  // il proprio bomberino sul suo schermo e manda posizione e bombe; disegna il resto dallo stato dell'host.
  const FACES = 'LRUD', FL = { c: 0, h: 1, v: 2 }, FD = 'chv';
  function startOnline(r) {
    room = r;
    mode = 'online';
    net = {
      host: r.isHost, acc: 0, seq: 0, again: new Set(), last: null, recvAt: 0, ended: false,
      lastSeen: performance.now(), waiting: false, mineSeq: 0, sentAt: {}, rtt: 0, peerSeq: 0,
      direct: !!r.direct, myBombs: [], rid: -1, endShown: -1,
    };
    roundId = 0;
    state = 'playing';
    if (net.host) { r.markPlaying(); newRound(); }
    else {
      newRound();                                   // segnaposto finché non arriva lo stato dell'host
      G.P[1].remote = false; G.P[0].remote = true;
      G.rid = -1;
    }
    layout();
    const onMine = d => {
      if (!net || !net.host || !d || !G) return;
      if (typeof d.n === 'number') { if (d.n <= net.peerSeq) return; net.peerSeq = d.n; }
      heard();
      if (typeof d.e === 'number') rttSample(d.e);
      if (d.r !== G.rid) return;                     // messaggio del round precedente
      const p = G.P[1];
      if (!p.alive || G.end) return;
      const v = [d.x, d.y, d.fx, d.fy, d.t];
      if (!v.every(Number.isFinite)) return;
      const ok = (x, y) => at(x, y) === 0;
      if (!ok(d.x, d.y) || !ok(d.fx, d.fy) || Math.abs(d.x - d.fx) + Math.abs(d.y - d.fy) > 1) return;
      if (Math.abs(d.x - p.tx) + Math.abs(d.y - p.ty) > 4) return;   // salto impossibile
      p.fx = d.fx; p.fy = d.fy; p.tx = d.x; p.ty = d.y; p.t = clamp(d.t, 0, 1);
      if (p.t >= 1) { p.x = p.tx; p.y = p.ty; } else { p.x = p.fx; p.y = p.fy; }
      if (FACES.includes(d.f)) p.face = d.f;
    };
    const onBomb = d => {
      if (!net || !net.host || !d || !G || d.r !== G.rid) return;
      const p = G.P[1];
      if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
      if (Math.abs(d.x - p.tx) + Math.abs(d.y - p.ty) > 2 && Math.abs(d.x - p.fx) + Math.abs(d.y - p.fy) > 2) return;
      placeBombAt(p, d.x, d.y);
    };
    r.on('players-data', all => { for (const uid in all) if (uid !== r.uid && all[uid]) onMine(all[uid]); });
    r.on('state', s => { if (net && !net.host && s) guestState(s); });
    r.on('direct-message', m => {
      if (!net || !m) return;
      if (m.k === 's' && !net.host && m.s) guestState(m.s);
      else if (m.k === 'm' && net.host) onMine(m.d);
      else if (m.k === 'b' && net.host) onBomb(m.d);
    });
    r.on('direct', open => { if (net) net.direct = open; });
    r.on('event', e => {
      if (!net) return;
      if (e.type === 'bomb' && !e.mine) onBomb(e.d);
      if (e.type === 'again' && net.host) {
        net.again.add(e.from);
        if (net.again.size >= 2) { net.again.clear(); net.ended = false; hideOverlay(); newRound(); state = 'playing'; }
      }
    });
    r.on('player-left', () => leftAlone('Your rival left the match.'));
    r.on('closed', ev => { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    hideOverlay();
  }
  function packState() {
    let g = '';
    for (let i = 0; i < G.g.length; i++) g += G.g[i];
    const it = [];
    for (const [i, v] of G.items) if (v.shown) it.push([i, KINDS.indexOf(v.kind)]);
    const over = state === 'over' ? matchWinner() : -2;
    return {
      n: net.seq, e: net.peerSeq, r: G.rid, g,
      b: G.bombs.map(b => [b.x, b.y, Math.round(b.t * 100), b.range, b.owner]),
      f: G.flames.map(f => [f.x, f.y, FL[f.d], Math.round(f.t * 100)]),
      it,
      p: G.P.map(p => [p.fx, p.fy, p.tx, p.ty, Math.round(p.t * 100), FACES.indexOf(p.face), p.alive ? 1 : 0, p.maxB, p.range, Math.round(p.speed * 10)]),
      w: G.wins.slice(), rd: G.round, lf: Math.round(G.left * 10),
      ph: G.end ? 1 : 0, ew: G.end ? G.end.w : -1, o: over,
    };
  }
  function hostSend(dt) {
    net.acc += dt;
    if (net.acc < 1 / (net.direct ? NET_HZ_DIRECT : NET_HZ)) return;
    net.acc = 0;
    net.seq++;
    net.sentAt[net.seq % 128] = { n: net.seq, t: performance.now() };
    const st = packState();
    if (!room.sendDirect({ k: 's', s: st })) room.replaceState(st).catch(() => {});
    else if (net.seq % 30 === 0) room.replaceState(st).catch(() => {});
  }
  function guestState(s) {
    if (!s || typeof s.g !== 'string' || !s.p) return;
    if (net.last && typeof s.n === 'number' && s.n <= net.last.n && s.n > net.last.n - 1000) return;
    net.last = s; net.recvAt = performance.now();
    heard();
    if (typeof s.e === 'number') rttSample(s.e);
    const P = arr(s.p).map(arr);
    if (P.length < 2) return;
    // nuovo round (o rivincita): riparto dalla posizione decisa dall'host
    const newR = s.r !== net.rid;
    if (newR) {
      net.rid = s.r; net.myBombs = [];
      G.rid = s.r; G.end = null; G.endShown = false; G.msg = 'Round ' + s.rd; G.msgT = 1.4; G.bits = [];
      G.P = [0, 1].map(i => { const p = makePlayer(i, false); p.remote = i === 0; return p; });
      if (roundPanel) hideOverlay();
    }
    // griglia: le casse che spariscono lasciano schegge
    for (let i = 0; i < CW * CH; i++) {
      const v = s.g.charCodeAt(i) - 48;
      if (G.g[i] === CRATE && v === 0 && !newR) G.bits.push({ x: i % CW, y: Math.floor(i / CW), t: 0 });
      G.g[i] = v;
    }
    const age = 0;
    const bombs = arr(s.b).map(arr).map(b => ({ x: b[0], y: b[1], t: b[2] / 100 - age, range: b[3], owner: b[4] }));
    const nb = bombs.length;
    const prevFlames = G.flames.length;
    G.bombs = bombs;
    G.flames = arr(s.f).map(arr).map(f => ({ x: f[0], y: f[1], d: FD[f[2]] || 'c', t: f[3] / 100 }));
    if (G.flames.length > prevFlames && !newR && G.flames.some(f => f.t > FLAME_T - 0.12)) { sfx.boom(); shake = 0.25; }
    G.items = new Map();
    for (const q of arr(s.it).map(arr)) G.items.set(q[0], { kind: KINDS[q[1]] || 'bomb', shown: true });
    net.myBombs = net.myBombs.filter(b => !G.bombs.some(o => o.x === b.x && o.y === b.y) && performance.now() - b.at < 600);
    // l'host (giocatore 0): previsione col suo passo
    const h = G.P[0], hp = P[0];
    h.fx = hp[0]; h.fy = hp[1]; h.tx = hp[2]; h.ty = hp[3]; h.t = hp[4] / 100; h.face = FACES[hp[5]] || 'D';
    h.x = h.t >= 1 ? h.tx : h.fx; h.y = h.t >= 1 ? h.ty : h.fy;
    if (!hp[6] && h.alive) { h.alive = false; h.deathT = 0; sfx.out(); }
    h.maxB = hp[7]; h.range = hp[8]; h.speed = hp[9] / 10;
    // io (giocatore 1): l'host decide uscite e poteri, la posizione la tengo io
    const me = G.P[1], mp = P[1];
    if (me.maxB < mp[7] || me.range < mp[8] || me.speed < mp[9] / 10) sfx.item();
    me.maxB = mp[7]; me.range = mp[8]; me.speed = mp[9] / 10;
    if (!mp[6] && me.alive) { me.alive = false; me.deathT = 0; sfx.out(); }
    if (newR || (mp[6] && Math.abs(mp[2] - me.tx) + Math.abs(mp[3] - me.ty) > 3 && Math.abs(mp[2] - me.fx) + Math.abs(mp[3] - me.fy) > 3)) {
      me.fx = mp[0]; me.fy = mp[1]; me.tx = mp[2]; me.ty = mp[3]; me.t = mp[4] / 100; me.x = me.t >= 1 ? me.tx : me.fx; me.y = me.t >= 1 ? me.ty : me.fy;
    }
    const prevWins = G.wins ? G.wins.slice() : [0, 0];
    G.wins = arr(s.w).slice(0, 2); while (G.wins.length < 2) G.wins.push(0);
    G.round = s.rd; G.left = s.lf / 10;
    if (s.ph === 1 && !G.end) {
      G.end = { w: s.ew }; G.endT = 0;
      if (s.ew === 1 && G.wins[1] > prevWins[1]) sfx.win();
    }
    if (s.ph === 1 && G.end) G.end.w = s.ew;
    if (s.o > -2 && !net.ended) { net.ended = true; finish(); }
    if (s.o === -2 && net.ended) { net.ended = false; state = 'playing'; hideOverlay(); }
    void nb;
  }
  function guestUpdate(dt) {
    if (!G) return;
    const me = G.P[1], h = G.P[0];
    for (const b of G.bits) b.t += dt;
    G.bits = G.bits.filter(b => b.t < 0.5);
    G.msgT -= dt;
    // l'host: avanza il suo passo come farebbe lui
    if (h.alive && h.t < 1) { h.t = Math.min(1, h.t + dt * h.speed); if (h.t >= 1) { h.x = h.tx; h.y = h.ty; } }
    for (const p of G.P) if (!p.alive) p.deathT += dt;
    for (const b of G.bombs) b.t = Math.max(0.02, b.t - dt);
    for (const f of G.flames) f.t -= dt;
    G.flames = G.flames.filter(f => f.t > 0);
    if (G.end) {
      G.endT += dt;
      if (G.endT > 1.0 && !G.endShown && state !== 'over') { G.endShown = true; showRoundPanel(); }
    } else if (me.alive && state !== 'over') {
      movePlayer(me, dt);
    }
    net.acc += dt;
    if (net.acc >= 1 / (net.direct ? NET_HZ_DIRECT : NET_HZ) && net.rid >= 0) {
      net.acc = 0;
      net.mineSeq++;
      net.sentAt[net.mineSeq % 128] = { n: net.mineSeq, t: performance.now() };
      const mine = { r: net.rid, x: me.tx, y: me.ty, fx: me.fx, fy: me.fy, t: Math.round(me.t * 100) / 100, f: me.face, n: net.mineSeq, e: net.last ? net.last.n : 0 };
      if (!room.sendDirect({ k: 'm', d: mine }) || net.mineSeq % 30 === 0) room.setMine(mine).catch(() => {});
    }
  }
  function guestBomb() {
    const me = G.P[1];
    if (!me.alive || G.end || net.rid < 0) return;
    const [x, y] = cellOf(me);
    if (bombAt(x, y) || at(x, y) !== 0) return;
    const mine = G.bombs.filter(b => b.owner === 1).length + net.myBombs.length;
    if (mine >= me.maxB) return;
    net.myBombs.push({ x, y, at: performance.now() });
    sfx.drop();
    const d = { r: net.rid, x, y };
    if (!room.sendDirect({ k: 'b', d }, { reliable: true })) room.send('bomb', d).catch(() => {});
  }
  function rttSample(seq) {
    const rec = net.sentAt[seq % 128];
    if (!rec || rec.n !== seq || rec.used) return;
    rec.used = true;
    const ms = performance.now() - rec.t;
    if (ms > 0 && ms < 3000) net.rtt = net.rtt ? net.rtt * 0.85 + ms * 0.15 : ms;
  }
  const WAIT_AFTER = 4000, GIVE_UP_AFTER = 15000;
  function heard() {
    if (!net) return;
    net.lastSeen = performance.now();
    if (net.waiting) {
      net.waiting = false;
      if (net.prevState === 'over') { if (net.resumeOver) net.resumeOver(); }
      else if (net.prevState === 'paused') { state = 'playing'; pause(); }
      else { state = 'playing'; hideOverlay(); if (G && G.end && G.endShown) showRoundPanel(); }
    }
  }
  function watchdog() {
    if (!net) return;
    const silent = performance.now() - net.lastSeen;
    if (silent > GIVE_UP_AFTER) { leftAlone('Your rival lost the connection or closed the game.'); return; }
    if (silent > WAIT_AFTER && !net.waiting) {
      net.waiting = true;
      net.prevState = state;
      const wasOver = state === 'over';
      const title = ovTitle.textContent, txt = ovText.textContent, oa = ovActions, p1 = ovPrimary.textContent, p2 = ovSecondary.textContent;
      net.resumeOver = wasOver ? () => showActions(title, txt, p1, oa.primary, p2, oa.secondary) : null;
      if (!wasOver) state = 'paused';
      showActions('Connection', 'Waiting for your rival…\nThe match ends if they do not come back.', 'Leave match', () => { leaveOnline(); openMenu(); }, null, null);
    }
  }
  function leftAlone(msg) {
    if (!net) return;
    const r = room;
    net = null; room = null;
    if (r) r.leave().catch(() => {});
    state = 'over';
    showActions('Match over', msg, 'Main menu', openMenu, null, null);
  }
  function leaveOnline() {
    const r = room;
    net = null; room = null;
    if (r) r.leave().catch(() => {});
  }

  // ── flow & overlays ──────────────────────────────
  function startLocal(m) {
    leaveOnline();
    mode = m;
    if (m === 'cpu') { store.set('level', level); store.set('rivals', rivals); }
    state = 'playing';
    hideOverlay();
    G = null; newRound();
    layout();
    last = performance.now();
  }
  function roundText() {
    const w = G.end ? G.end.w : -1;
    let title;
    if (w < 0) title = G.left <= 0 ? 'Time is up: no winner' : 'Draw: nobody survived';
    else if (mode === 'duo') title = pname(w) + ' wins the round';
    else if (isMe(w)) title = 'You win the round!';
    else title = (mode === 'online' ? 'Your rival' : pname(w)) + ' wins the round';
    const score = G.P.map((p, i) => pname(i) + ' ' + G.wins[i]).join(' · ');
    return { title, score };
  }
  function showRoundPanel() {
    if (state === 'over' || (net && net.waiting)) return;
    const { title, score } = roundText();
    showActions('Round ' + G.round, title + '\n' + score, null, null, null, null);
    roundPanel = true;
  }
  function finish() {
    state = 'over';
    const w = matchWinner();
    const score = G.P.map((p, i) => pname(i) + ' ' + G.wins[i]).join(' · ');
    let title, txt = score;
    if (mode === 'cpu') {
      const st = store.get('stats-' + level, { w: 0, l: 0 });
      if (w === 0) st.w++; else st.l++;
      store.set('stats-' + level, st);
      title = w === 0 ? 'You are the champion!' : w > 0 ? pname(w) + ' takes the match' : 'No champion this time';
      txt += '\n' + LEVELS[level].label + ': ' + st.w + ' won · ' + st.l + ' lost';
    } else if (mode === 'duo') title = w >= 0 ? pname(w) + ' wins the match!' : 'It is a draw!';
    else title = w < 0 ? 'It is a draw!' : isMe(w) ? 'You win the match!' : 'Your rival wins';
    if (w >= 0 && (isMe(w) || mode === 'duo')) sfx.win(); else sfx.lose();
    if (mode === 'online') {
      showActions('Match over', title + '\n' + txt, 'Rematch', () => {
        if (!room) return;
        room.send('again', null).catch(() => {});
        ovText.textContent = 'Waiting for your rival…';
      }, 'Leave', () => { leaveOnline(); openMenu(); });
    } else showActions('Match over', title + '\n' + txt, 'Play again', () => startLocal(mode), 'Main menu', openMenu);
  }
  function paintMenu() {
    segBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.level) === level)));
    rivBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.rivals) === rivals)));
    const st = store.get('stats-' + level, { w: 0, l: 0 });
    recordEl.textContent = st.w + st.l ? LEVELS[level].label + ' record: ' + st.w + ' matches won · ' + st.l + ' lost' : '';
  }
  function openMenu() {
    leaveOnline();
    state = 'menu';
    resetTouch();
    if (mode === 'online') mode = 'cpu';
    if (!G) newRound();
    overlay.classList.add('hidden');
    startEl.classList.remove('hidden');
    startEl.scrollTop = 0;
    paintMenu();
    layout();
  }
  function showActions(title, txt, primary, onPrimary, secondary, onSecondary) {
    ovTitle.textContent = title;
    ovText.textContent = txt;
    ovPrimary.textContent = primary || '';
    ovPrimary.classList.toggle('hidden', !primary);
    ovSecondary.textContent = secondary || '';
    ovSecondary.classList.toggle('hidden', !secondary);
    actionsEl.classList.toggle('hidden', !primary && !secondary);
    ovActions = { primary: onPrimary, secondary: onSecondary };
    roundPanel = false;
    overlay.classList.remove('hidden');
  }
  function hideOverlay() { roundPanel = false; overlay.classList.add('hidden'); startEl.classList.add('hidden'); }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused';
    resetTouch(); held[0].length = 0; held[1].length = 0;
    if (G) for (const p of G.P) if (!p.cpu && !p.remote) p.want = null;
    if (mode === 'online') showActions('Online match', 'The match keeps running while this is open.', 'Back to the arena', resume, 'Leave match', () => { leaveOnline(); openMenu(); });
    else showActions('Paused', 'Round ' + G.round + ' · ' + G.P.map((p, i) => pname(i) + ' ' + G.wins[i]).join(' · '), 'Resume', resume, 'Main menu', openMenu);
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    last = performance.now();
    hideOverlay();
    if (G && G.end && G.endShown) showRoundPanel();
  }
  function setSound(on) {
    soundOn = on; store.set('sound', on);
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }

  // ── input ─────────────────────────────────────────
  // giocatore locale k (0 = io / P1, 1 = P2) → personaggio
  const localPlayer = k => (G ? G.P[k === 0 ? myIndex() : 1] : null);
  function setWant(k) {
    const p = localPlayer(k); if (!p) return;
    p.want = touchDir[k] || (held[k].length ? held[k][held[k].length - 1] : null);
  }
  function dropBomb(k) {
    if (state !== 'playing' || !G) return;
    if (mode === 'online' && net && !net.host) { guestBomb(); return; }
    const p = localPlayer(k); if (!p) return;
    const [x, y] = cellOf(p);
    placeBombAt(p, x, y);
  }
  // joystick flottante: nasce dove appoggia il dito, direzione a croce
  // (dominante), BOMB rotondo alzato dal bordo; ghost semitrasparenti a riposo
  tcSets.forEach((set, who) => {
    const dirOf = (dx, dy) => Math.hypot(dx, dy) < 14 ? null
      : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U');
    const moveKnob = e => {
      let dx = e.clientX - set.cx, dy = e.clientY - set.cy;
      const d = Math.hypot(dx, dy), max = 30;
      if (d > max) { dx = dx / d * max; dy = dy / d * max; }
      set.knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
      const dir = dirOf(e.clientX - set.cx, e.clientY - set.cy);
      if (dir !== touchDir[who]) { touchDir[who] = dir; setWant(who); }
    };
    set.zone.addEventListener('pointerdown', e => {
      audio();
      if (e.pointerType !== 'mouse' && !touchUI) touchUI = true;
      if (state !== 'playing' || set.pointerId !== null) return;
      e.preventDefault();
      try { set.zone.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      set.pointerId = e.pointerId;
      set.cx = clamp(e.clientX, 56, W - 56);
      set.cy = clamp(e.clientY, 56, H - 56);
      set.stick.style.left = set.cx + 'px'; set.stick.style.top = set.cy + 'px';
      set.stick.classList.add('active');
      moveKnob(e);
    });
    set.zone.addEventListener('pointermove', e => { if (e.pointerId === set.pointerId) moveKnob(e); });
    const endStick = e => {
      if (e.pointerId !== set.pointerId) return;
      set.pointerId = null;
      set.stick.classList.remove('active');
      touchDir[who] = null; setWant(who);
      restStick(set);
    };
    set.zone.addEventListener('pointerup', endStick);
    set.zone.addEventListener('pointercancel', endStick);
    set.bombBtn.addEventListener('pointerdown', e => {
      audio();
      if (e.pointerType !== 'mouse' && !touchUI) touchUI = true;
      if (state !== 'playing') return;
      e.preventDefault();
      try { set.bombBtn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      set.bombBtn.classList.add('on');
      dropBomb(who);
    });
    const bombOff = () => set.bombBtn.classList.remove('on');
    set.bombBtn.addEventListener('pointerup', bombOff);
    set.bombBtn.addEventListener('pointercancel', bombOff);
    set.bombBtn.addEventListener('contextmenu', e => e.preventDefault());
  });
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (e.pointerType !== 'mouse' && !touchUI) touchUI = true;
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  const KEYS_SOLO = { ArrowLeft: 'L', ArrowRight: 'R', ArrowUp: 'U', ArrowDown: 'D', KeyA: 'L', KeyD: 'R', KeyW: 'U', KeyS: 'D' };
  const KEYS_P1 = { KeyA: 'L', KeyD: 'R', KeyW: 'U', KeyS: 'D' };
  const KEYS_P2 = { ArrowLeft: 'L', ArrowRight: 'R', ArrowUp: 'U', ArrowDown: 'D' };
  function keyMap(code) {
    if (mode !== 'duo') {
      if (KEYS_SOLO[code]) return [0, KEYS_SOLO[code]];
      if (code === 'Space' || code === 'Enter' || code === 'KeyX' || code === 'KeyF' || code === 'KeyL') return [0, 'B'];
      return null;
    }
    if (KEYS_P1[code]) return [0, KEYS_P1[code]];
    if (KEYS_P2[code]) return [1, KEYS_P2[code]];
    if (code === 'Space' || code === 'KeyF') return [0, 'B'];
    if (code === 'Enter' || code === 'KeyL' || code === 'NumpadEnter') return [1, 'B'];
    return null;
  }
  document.addEventListener('keydown', e => {
    if (document.querySelector('.ppl')) return; // lobby online aperta
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
      e.preventDefault();
      if (state === 'playing') pause(); else if (state === 'paused') resume();
      return;
    }
    if (!startEl.classList.contains('hidden')) return; // schermata iniziale: tastiera ai pulsanti
    if (!overlay.classList.contains('hidden')) {
      if ((e.code === 'Enter' || e.code === 'Space') && !onButton) { e.preventDefault(); if (ovActions.primary) ovActions.primary(); }
      return;
    }
    const k = keyMap(e.code);
    if (e.code.startsWith('Arrow') || e.code === 'Space' || e.code === 'Enter') e.preventDefault();
    if (onButton) e.target.blur();
    if (!k || state !== 'playing') return;
    if (k[1] === 'B') { if (!e.repeat) dropBomb(k[0]); return; }
    const h = held[k[0]];
    if (!h.includes(k[1])) h.push(k[1]);
    setWant(k[0]);
  });
  document.addEventListener('keyup', e => {
    const k = keyMap(e.code);
    if (!k || k[1] === 'B') return;
    const h = held[k[0]], i = h.indexOf(k[1]);
    if (i >= 0) h.splice(i, 1);
    setWant(k[0]);
  });
  window.addEventListener('blur', () => { held[0].length = 0; held[1].length = 0; if (G) { setWant(0); setWant(1); } });

  function press(btn, fn) { btn.addEventListener('click', e => { audio(); sfx.click(); btn.blur(); fn(e); }); }
  segBtns.forEach(b => press(b, () => { level = Number(b.dataset.level); store.set('level', level); paintMenu(); }));
  rivBtns.forEach(b => press(b, () => { rivals = Number(b.dataset.rivals); store.set('rivals', rivals); paintMenu(); }));
  press($('btn-cpu'), () => startLocal('cpu'));
  press($('btn-duo'), () => startLocal('duo'));
  press($('btn-online'), () => {
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Blast Maze', onReady: startOnline, onCancel: openMenu });
  });
  press(ovPrimary, () => ovActions.primary && ovActions.primary());
  press(ovSecondary, () => ovActions.secondary && ovActions.secondary());
  // ── fullscreen: pulsante rosso dentro il gioco, anche in menu ──
  // Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
  // Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    const el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  press(btnFs, () => {
    try {
      let pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        const el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(() => btnFs.classList.add('hidden'));
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  press(btnPause, () => { if (state === 'playing') pause(); else if (state === 'paused') resume(); });
  press(btnSound, () => setSound(!soundOn));
  for (const b of [btnPause, btnSound, btnFs]) b.addEventListener('pointerdown', e => e.stopPropagation());

  let awayTimer = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      if (room) awayTimer = setTimeout(() => {
        if (document.hidden && room) { leaveOnline(); state = 'over'; showActions('Match over', 'You were away too long and left the online match.', 'Main menu', openMenu, null, null); }
      }, GIVE_UP_AFTER);
    } else clearTimeout(awayTimer);
  });
  window.addEventListener('pagehide', () => leaveOnline());
  window.addEventListener('beforeunload', () => leaveOnline());
  window.addEventListener('resize', resize);

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  resize();
  newRound();
  openMenu();
  requestAnimationFrame(t => { last = t; frame(t); });
})();
