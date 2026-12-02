// ================================================================
//  BLAST MAZE — PewPlay
//  @bg #1a2a14
//  @accent #ff8a2a
//  @files art.js
//  Labirinto esplosivo contro tre avversari della CPU: piazza bombe
//  per aprire le casse di legno, raccogli potenziamenti (più bombe,
//  fiamme più lunghe, velocità) e resta l'ultimo in piedi. Al meglio
//  dei tre round. I bot fuggono dalle esplosioni con una mappa del pericolo.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;
  const GAME_ID = 'blast-maze';
  const CW = 13, CH = 11, FUSE = 2.4, FLAME_T = 0.55;
  const COLORS = ['#f2f2f2', '#e84a3a', '#3a7ae8', '#f2c23a'], NAMES = ['You', 'Red', 'Blue', 'Gold'];
  const LEVELS = [{ label: 'Easy', think: 0.5, crates: 0.55 }, { label: 'Normal', think: 0.25, crates: 0.65 }, { label: 'Hard', think: 0.08, crates: 0.72 }];

  let level = 1, rivals = 2, frozen = false, auto = false;
  let G = null, geo = {};

  const HARD = 1, CRATE = 2;
  function newRound(keep) {
    const g = new Uint8Array(CW * CH), corner = (x, y) => (x <= 2 && y <= 2) || (x >= CW - 3 && y <= 2) || (x <= 2 && y >= CH - 3) || (x >= CW - 3 && y >= CH - 3);
    const ok = (x, y) => !((x === 1 || x === CW - 2) && (y === 1 || y === CH - 2)) && !((x === 2 || x === CW - 3) && (y === 1 || y === CH - 2)) && !((x === 1 || x === CW - 2) && (y === 2 || y === CH - 3));
    const items = new Map();
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) {
      if (x === 0 || y === 0 || x === CW - 1 || y === CH - 1 || (x % 2 === 0 && y % 2 === 0)) g[y * CW + x] = HARD;
      else if (ok(x, y) && !(corner(x, y) && !ok(x, y)) && Math.random() < LEVELS[level].crates) { g[y * CW + x] = CRATE; if (Math.random() < 0.28) items.set(y * CW + x, PP.pick(['bomb', 'fire', 'fire', 'speed', 'bomb'])); }
    }
    const starts = [[1, 1], [CW - 2, CH - 2], [CW - 2, 1], [1, CH - 2]];
    const n = rivals + 2;
    G = { g, items, bombs: [], flames: [], drops: [], wins: keep ? keep.wins : new Array(4).fill(0), round: keep ? keep.round + 1 : 1, end: null, endT: 0, msg: `Round ${keep ? keep.round + 1 : 1}`, msgT: 1.4, time: 0, shrinkT: 90, shrinkI: 0,
      P: starts.slice(0, n).map(([x, y], i) => ({ i, x, y, fx: x, fy: y, tx: x, ty: y, t: 1, alive: true, maxB: 1, range: 2, speed: 5, dir: null, want: null, cpu: i > 0 || auto, think: 0, face: 'D', deathT: 0, kills: 0 })) };
  }
  function prep() { newRound(); }
  function start() { prep(); store.set('played', store.get('played', 0) + 1); }
  const at = (x, y) => (x < 0 || y < 0 || x >= CW || y >= CH ? HARD : G.g[y * CW + x]);
  const bombAt = (x, y) => G.bombs.find(b => b.x === x && b.y === y);
  const walkable = (x, y, p) => at(x, y) === 0 && (!bombAt(x, y) || (p && p.x === x && p.y === y));

  // ── BOMBE ───────────────────────────────────────
  function placeBomb(p) {
    if (!p.alive || G.bombs.filter(b => b.owner === p).length >= p.maxB || bombAt(p.x, p.y)) return false;
    G.bombs.push({ x: p.x, y: p.y, t: FUSE, owner: p, range: p.range }); sfx.tone(200, 0.05, 'square', 0.05); return true;
  }
  function blastCells(b) {
    const out = [[b.x, b.y, 'c']];
    for (const [dx, dy, d] of [[1, 0, 'h'], [-1, 0, 'h'], [0, 1, 'v'], [0, -1, 'v']]) for (let k = 1; k <= b.range; k++) { const x = b.x + dx * k, y = b.y + dy * k, c = at(x, y); if (c === HARD) break; out.push([x, y, d, k === b.range ? 'end' : '']); if (c === CRATE) break; }
    return out;
  }
  function explode(b) {
    G.bombs.splice(G.bombs.indexOf(b), 1);
    sfx.noise(0.5, 0.25, 220); sfx.tone(70, 0.3, 'sine', 0.2); G.shake = 0.25;
    for (const [x, y, d] of blastCells(b)) {
      const i = y * CW + x;
      if (G.g[i] === CRATE) { G.g[i] = 0; G.drops.push({ x, y, t: 0 }); if (G.items.has(i)) G.items.set(i, { kind: G.items.get(i), shown: true }); }
      else if (G.items.has(i) && G.items.get(i).shown) G.items.delete(i);
      G.flames.push({ x, y, d, t: FLAME_T, owner: b.owner });
      const other = bombAt(x, y); if (other && other.t > 0.05) other.t = 0.05; // reazione a catena
    }
  }
  // mappa del pericolo: tempo prima che una cella sia colpita
  function dangerMap() {
    const D = new Float32Array(CW * CH).fill(99);
    const list = G.bombs.map(b => ({ b, t: b.t })).sort((a, c) => a.t - c.t);
    for (const { b, t } of list) for (const [x, y] of blastCells(b)) { const i = y * CW + x; D[i] = Math.min(D[i], t); const o = bombAt(x, y); if (o && o !== b) o._chain = Math.min(o._chain ?? 99, t); }
    for (const f of G.flames) D[f.y * CW + f.x] = 0;
    return D;
  }

  // ── IA ──────────────────────────────────────────
  function bfs(p, D, goal, extraBomb) {
    const prev = new Map([[p.y * CW + p.x, -1]]), q = [[p.x, p.y, 0]];
    for (let h = 0; h < q.length; h++) {
      const [x, y, d] = q[h], i = y * CW + x;
      if (goal(x, y, d)) { let c = i, path = []; while (prev.get(c) !== -1) { path.push(c); c = prev.get(c); } return path.reverse(); }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, j = ny * CW + nx; if (prev.has(j)) continue;
        if (at(nx, ny) !== 0 || bombAt(nx, ny) || (extraBomb && extraBomb.x === nx && extraBomb.y === ny)) continue;
        const arrive = (d + 1) / p.speed; if (D[j] < arrive + 0.35 && D[j] > arrive - 0.7) continue; if (D[j] === 0) continue;
        prev.set(j, i); q.push([nx, ny, d + 1]);
      }
    }
    return null;
  }
  function cpu(p, dt) {
    p.think -= dt; if (p.t < 1 || p.think > 0) return;
    p.think = LEVELS[level].think * rand(0.6, 1.4);
    const D = dangerMap(), here = p.y * CW + p.x;
    // 1) in pericolo: scappa verso la cella sicura più vicina
    if (D[here] < 99) { const path = bfs(p, D, (x, y) => D[y * CW + x] >= 99); return go(p, path); }
    // 2) bomba vicino a casse o avversari, solo se c'è una via di fuga
    const targets = blastCells({ x: p.x, y: p.y, range: p.range });
    const useful = targets.some(([x, y]) => at(x, y) === CRATE) || G.P.some(o => o !== p && o.alive && targets.some(([x, y]) => o.x === x && o.y === y));
    if (useful && G.bombs.filter(b => b.owner === p).length < p.maxB) {
      const fake = { x: p.x, y: p.y, range: p.range, t: FUSE }, D2 = D.slice(); for (const [x, y] of blastCells(fake)) D2[y * CW + x] = Math.min(D2[y * CW + x], FUSE);
      const esc = bfs(p, D2, (x, y) => D2[y * CW + x] >= 99);
      if (esc && esc.length && esc.length < 6) { placeBomb(p); return go(p, esc); }
    }
    // 3) vai verso oggetti, casse o avversari
    const path = bfs(p, D, (x, y, d) => d > 0 && ((G.items.get(y * CW + x) || {}).shown || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => at(x + dx, y + dy) === CRATE) || G.P.some(o => o !== p && o.alive && Math.abs(o.x - x) + Math.abs(o.y - y) <= 1)));
    if (path) go(p, path.slice(0, 1)); else if (Math.random() < 0.3) { const d = PP.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]); if (walkable(p.x + d[0], p.y + d[1]) && D[(p.y + d[1]) * CW + p.x + d[0]] >= 99) step(p, p.x + d[0], p.y + d[1]); }
  }
  function go(p, path) { if (!path || !path.length) return; const j = path[0]; step(p, j % CW, Math.floor(j / CW)); }
  function step(p, x, y) {
    if (!walkable(x, y, null)) return false;
    p.fx = p.x; p.fy = p.y; p.tx = x; p.ty = y; p.t = 0; p.face = x > p.x ? 'R' : x < p.x ? 'L' : y > p.y ? 'D' : 'U';
    return true;
  }

  // ── AGGIORNAMENTO ───────────────────────────────
  function update(dt) {
    if (!G) return;
    G.msgT -= dt; G.shake = Math.max(0, (G.shake || 0) - dt);
    for (const d of G.drops) d.t += dt; G.drops = G.drops.filter(d => d.t < 0.5);
    if (frozen) return;
    dt = Math.min(dt, 1 / 30);
    if (G.end) { G.endT += dt; for (const p of G.P) if (!p.alive) p.deathT += dt; if (G.endT > 2.2) afterRound(); return; }
    G.time += dt;
    for (const b of G.bombs.slice()) { b.t -= dt; if (b.t <= 0) explode(b); }
    for (const f of G.flames) f.t -= dt; G.flames = G.flames.filter(f => f.t > 0);
    for (const p of G.P) {
      if (!p.alive) { p.deathT += dt; continue; }
      if (p.t < 1) { p.t = Math.min(1, p.t + dt * p.speed); if (p.t >= 1) { p.x = p.tx; p.y = p.ty; const it = G.items.get(p.y * CW + p.x); if (it && it.shown) { G.items.delete(p.y * CW + p.x); if (it.kind === 'bomb') p.maxB++; if (it.kind === 'fire') p.range++; if (it.kind === 'speed') p.speed = Math.min(8, p.speed + 0.8); if (!p.cpu) sfx.tone(880, 0.1, 'triangle', 0.1); } } }
      if (p.cpu) cpu(p, dt);
      else if (p.t >= 1 && p.want) { const [dx, dy] = { L: [-1, 0], R: [1, 0], U: [0, -1], D: [0, 1] }[p.want]; if (!step(p, p.x + dx, p.y + dy)) p.face = p.want; }
      // colpiti dalle fiamme (conta la cella occupata per più di metà)
      const cx = p.t < 0.5 ? p.fx ?? p.x : p.tx, cy = p.t < 0.5 ? p.fy ?? p.y : p.ty;
      const f = G.flames.find(f => f.x === cx && f.y === cy);
      if (f) { p.alive = false; p.deathT = 0; if (f.owner !== p) f.owner.kills++; sfx.tone(300, 0.4, 'sawtooth', 0.1); if (!p.cpu) sfx.lose(); }
    }
    const alive = G.P.filter(p => p.alive);
    if (alive.length <= 1 || !G.P[0].alive && !auto) {
      if (!G.P[0].alive && alive.length > 1 && !auto) { G.end = { w: -1 }; G.msg = 'You were blasted!'; G.msgT = 2.2; }
      else { const w = alive[0]; G.end = { w: w ? w.i : -1 }; if (w) G.wins[w.i]++; G.msg = w ? (w.i === 0 ? 'You win the round!' : `${NAMES[w.i]} wins the round`) : 'Draw!'; G.msgT = 2.2; if (w && w.i === 0) sfx.win(); }
    }
  }
  function afterRound() {
    const top = Math.max(...G.wins);
    if (top >= 2 || G.round >= 5) return finish();
    newRound(G);
  }
  function finish() {
    G.over = true; frozen = true;
    const won = G.wins[0] >= 2 || (G.wins[0] === Math.max(...G.wins) && G.wins[0] > 0);
    if (won) store.set('wins', store.get('wins', 0) + 1);
    PP.game.overDelay = 100;
    PP.result({ title: won ? 'You are the Blast Champion!' : 'Better luck next match', score: `${G.wins[0]}`, label: 'rounds won', record: false, stats: G.P.slice(1).map(p => ({ label: NAMES[p.i], value: `${G.wins[p.i]} rounds` })) });
  }

  // ── DISEGNO ─────────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, port = H > W, padB = port ? 150 : 0;
    const cs = Math.min((W - (port ? 10 : 170)) / CW, (H - 70 - padB) / CH);
    geo = { W, H, port, cs, ox: (W - CW * cs) / 2, oy: 60 + (H - 60 - padB - CH * cs) / 2 };
  }
  const px = (x, y) => ({ x: geo.ox + x * geo.cs, y: geo.oy + y * geo.cs });
  function tileSprite(kind) {
    const s = Math.round(geo.cs);
    return A.sprite(`bm_${kind}_${s}`, s, s, (c) => {
      if (kind === 'floor0' || kind === 'floor1') { c.fillStyle = kind === 'floor0' ? '#5a9a3a' : '#548f36'; c.fillRect(0, 0, s, s); c.fillStyle = A.pat(c, 'grass', { color: c.fillStyle, scale: 0.4 }); c.globalAlpha = 0.6; c.fillRect(0, 0, s, s); c.globalAlpha = 1; return; }
      if (kind === 'hard') {
        c.fillStyle = '#5a5a62'; c.fillRect(0, 0, s, s);
        c.fillStyle = A.pat(c, 'stone', { color: '#8a8a92', scale: 0.4 }); c.fillRect(1, 1, s - 2, s * 0.82);
        c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(1, 1, s - 2, s * 0.08); c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(0, s * 0.82, s, s * 0.18);
        c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 1; c.beginPath(); c.moveTo(0, s * 0.42); c.lineTo(s, s * 0.42); c.moveTo(s * 0.5, 0); c.lineTo(s * 0.5, s * 0.42); c.moveTo(s * 0.25, s * 0.42); c.lineTo(s * 0.25, s * 0.82); c.moveTo(s * 0.75, s * 0.42); c.lineTo(s * 0.75, s * 0.82); c.stroke();
        return;
      }
      if (kind === 'crate') {
        c.fillStyle = '#6a4020'; c.fillRect(s * 0.04, s * 0.04, s * 0.92, s * 0.92);
        c.fillStyle = A.pat(c, 'wood', { color: '#b8783a', scale: 0.3, rings: 0.1, warp: 0.3 }); c.fillRect(s * 0.1, s * 0.08, s * 0.8, s * 0.72);
        c.strokeStyle = '#6a4020'; c.lineWidth = s * 0.08; c.beginPath(); c.moveTo(s * 0.12, s * 0.1); c.lineTo(s * 0.88, s * 0.78); c.stroke();
        c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(s * 0.04, s * 0.8, s * 0.92, s * 0.16); c.fillStyle = 'rgba(255,230,180,.3)'; c.fillRect(s * 0.1, s * 0.08, s * 0.8, s * 0.05);
        c.fillStyle = '#c8c8c8'; for (const [x, y] of [[0.14, 0.12], [0.8, 0.12], [0.14, 0.7], [0.8, 0.7]]) { c.beginPath(); c.arc(s * x, s * y, s * 0.035, 0, 7); c.fill(); }
      }
    });
  }
  function bomber(ctx, p) {
    const { cs } = geo, e = p.t, x = lerp(p.fx ?? p.x, p.tx ?? p.x, e), y = lerp(p.fy ?? p.y, p.ty ?? p.y, e), q = px(x + 0.5, y + 0.5), col = COLORS[p.i], bob = Math.abs(Math.sin(e * Math.PI)) * cs * 0.06;
    if (!p.alive) { if (p.deathT > 1) return; ctx.globalAlpha = 1 - p.deathT; }
    A.shadow(ctx, q.x, q.y + cs * 0.36, cs * 0.3, cs * 0.1, 0.4);
    const r = cs * 0.3, by = q.y + cs * 0.05 - bob - (p.alive ? 0 : p.deathT * cs);
    ctx.fillStyle = A.shade(col, -0.35); ctx.beginPath(); ctx.ellipse(q.x - r * 0.45, by + r * 1.05, r * 0.32, r * 0.2, 0, 0, 7); ctx.ellipse(q.x + r * 0.45, by + r * 1.05, r * 0.32, r * 0.2, 0, 0, 7); ctx.fill();
    A.ball(ctx, q.x, by + r * 0.35, r * 0.85, col, { light: 0.4 });
    A.ball(ctx, q.x, by - r * 0.55, r * 0.8, col === '#f2f2f2' ? '#ffffff' : A.shade(col, 0.25), { light: 0.5 });
    // visiera
    const fx = p.face === 'L' ? -0.25 : p.face === 'R' ? 0.25 : 0;
    if (p.face !== 'U') { ctx.fillStyle = '#ffd8b0'; ctx.beginPath(); ctx.ellipse(q.x + fx * r, by - r * 0.45, r * 0.5, r * 0.36, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#1a1a2a'; ctx.fillRect(q.x + fx * r - r * 0.25, by - r * 0.6, r * 0.12, r * 0.25); ctx.fillRect(q.x + fx * r + r * 0.13, by - r * 0.6, r * 0.12, r * 0.25); }
    ctx.fillStyle = '#e84a8a'; ctx.beginPath(); ctx.arc(q.x, by - r * 1.4, r * 0.18, 0, 7); ctx.fill(); ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(q.x, by - r * 1.25); ctx.lineTo(q.x, by - r * 1.05); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function draw(ctx, W, H) {
    if (!G) prep();
    layout();
    ctx.fillStyle = '#1a2a14'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = A.pat(ctx, 'grass', { color: '#24401a', scale: 0.9 }); ctx.globalAlpha = 0.6; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    A.vignette(ctx, W, H, 0.55);
    ctx.save(); if (G.shake > 0) ctx.translate(rand(-1, 1) * G.shake * 14, rand(-1, 1) * G.shake * 14);
    const { cs } = geo;
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const p = px(x, y), c = at(x, y); ctx.drawImage(tileSprite((x + y) % 2 ? 'floor1' : 'floor0'), p.x, p.y, cs, cs); }
    // oggetti raccoglibili
    for (const [i, it] of G.items) if (it.shown) { const x = i % CW, y = Math.floor(i / CW), p = px(x + 0.5, y + 0.5), b = Math.sin(PP.time * 5 + i) * cs * 0.04; ctx.fillStyle = { bomb: '#3a3a8a', fire: '#c84a1a', speed: '#1a8a5a' }[it.kind]; ctx.beginPath(); ctx.roundRect(p.x - cs * 0.34, p.y - cs * 0.34 + b, cs * 0.68, cs * 0.68, cs * 0.12); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); PP.text({ bomb: '💣', fire: '🔥', speed: '👟' }[it.kind], p.x, p.y + b + 1, cs * 0.4, '#fff', 'center', 700); }
    // muri e casse dall'alto in basso (la parte bassa scura dà profondità)
    for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const c = at(x, y); if (!c) continue; const p = px(x, y); ctx.drawImage(tileSprite(c === HARD ? 'hard' : 'crate'), p.x, p.y, cs, cs); }
    for (const d of G.drops) { const p = px(d.x + 0.5, d.y + 0.5); for (let k = 0; k < 5; k++) { const a = k * 1.3 + d.x, r2 = d.t * cs * 1.4; ctx.fillStyle = `rgba(160,100,50,${1 - d.t * 2})`; ctx.fillRect(p.x + Math.cos(a) * r2, p.y + Math.sin(a) * r2 - d.t * cs * 0.5, cs * 0.12, cs * 0.08); } }
    // bombe
    for (const b of G.bombs) {
      const p = px(b.x + 0.5, b.y + 0.5), pulse = 1 + Math.sin((FUSE - b.t) * (8 + (FUSE - b.t) * 6)) * 0.06, r = cs * 0.32 * pulse;
      A.shadow(ctx, p.x, p.y + cs * 0.3, r, r * 0.3, 0.45);
      A.ball(ctx, p.x, p.y + cs * 0.05, r, '#2a2a34', { light: 0.6 });
      ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(p.x + r * 0.5, p.y - r * 0.6); ctx.quadraticCurveTo(p.x + r, p.y - r * 1.2, p.x + r * 0.8, p.y - r * 1.4); ctx.stroke();
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; A.glow(ctx, p.x + r * 0.8, p.y - r * 1.4, cs * 0.25, '#ffb030', 0.8 + Math.random() * 0.2); ctx.restore();
    }
    // fiamme
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const f of G.flames) {
      const p = px(f.x + 0.5, f.y + 0.5), k = f.t / FLAME_T, w = cs * (0.5 + 0.35 * k);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, cs * 0.7); g.addColorStop(0, `rgba(255,240,180,${k})`); g.addColorStop(0.35, `rgba(255,120,20,${k * 0.9})`); g.addColorStop(1, 'rgba(255,60,0,0)');
      ctx.fillStyle = g;
      if (f.d === 'c') { ctx.beginPath(); ctx.arc(p.x, p.y, cs * 0.6, 0, 7); ctx.fill(); }
      else if (f.d === 'h') ctx.fillRect(p.x - cs * 0.55, p.y - w / 2, cs * 1.1, w); else ctx.fillRect(p.x - w / 2, p.y - cs * 0.55, w, cs * 1.1);
    }
    ctx.restore();
    // personaggi in ordine di profondità
    G.P.slice().sort((a, b) => lerp(a.fy ?? a.y, a.ty ?? a.y, a.t) - lerp(b.fy ?? b.y, b.ty ?? b.y, b.t)).forEach(p => bomber(ctx, p));
    ctx.restore();
    // pannello
    G.P.forEach((p, i) => { const x = geo.port ? 12 + i * ((W - 130) / G.P.length) : 12, y = geo.port ? 12 : 70 + i * 40, w = geo.port ? (W - 130) / G.P.length - 6 : 140; A.panel(ctx, x, y, w, 32, 10, p.alive ? '#1a2a14' : '#2a1a14', { depth: 2 }); A.ball(ctx, x + 16, y + 16, 8, COLORS[i], { light: 0.5 }); PP.text(NAMES[i], x + 30, y + 16, 12, p.alive ? '#fff' : 'rgba(255,255,255,.4)', 'left', 800); PP.text('★'.repeat(G.wins[i]), x + w - 8, y + 16, 12, '#ffd23f', 'right', 900); });
    // controlli touch
    const me = G.P[0];
    if (!auto) {
      G.bombBtn = geo.port ? { x: W - 120, y: H - 130, w: 104, h: 104 } : { x: W - 140, y: H - 150, w: 120, h: 120 };
      const b = G.bombBtn; ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(b.x + b.w / 2, b.y + b.h / 2 + 4, b.w / 2, 0, 7); ctx.fill();
      const g = ctx.createRadialGradient(b.x + b.w * 0.4, b.y + b.h * 0.35, 0, b.x + b.w / 2, b.y + b.h / 2, b.w / 2); g.addColorStop(0, '#ffb070'); g.addColorStop(1, '#d8541e'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, 0, 7); ctx.fill();
      PP.text('BOMB', b.x + b.w / 2, b.y + b.h / 2, 18, '#fff', 'center', 900);
      PP.text(`💣 ${me.maxB}  🔥 ${me.range}  👟 ${Math.round((me.speed - 5) / 0.8) + 1}`, geo.port ? W / 2 - 40 : 82, geo.port ? H - 30 : 70 + G.P.length * 40 + 14, 12, '#fff', geo.port ? 'center' : 'center', 800);
      if (G.joy) { ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(G.joy.x, G.joy.y, 44, 0, 7); ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.beginPath(); ctx.arc(G.joy.x + clamp(G.joy.dx, -40, 40), G.joy.y + clamp(G.joy.dy, -40, 40), 18, 0, 7); ctx.fill(); }
    }
    if (G.msgT > 0) { ctx.globalAlpha = clamp(G.msgT * 2, 0, 1); PP.text(G.msg, W / 2 + 3, H / 2 + 3, 40, 'rgba(0,0,0,.6)', 'center', 900); PP.text(G.msg, W / 2, H / 2, 40, '#ffd23f', 'center', 900); ctx.globalAlpha = 1; }
  }

  // ── INPUT ───────────────────────────────────────
  function pointerDown(p) {
    if (!G || frozen || auto) return;
    const b = G.bombBtn; if (b && Math.hypot(p.x - b.x - b.w / 2, p.y - b.y - b.h / 2) < b.w * 0.6) { placeBomb(G.P[0]); return; }
    G.joy = { id: p.id, x: p.x, y: p.y, dx: 0, dy: 0 };
  }
  function pointerMove(p) { if (!G || !G.joy || p.id !== G.joy.id) return; G.joy.dx = p.x - G.joy.x; G.joy.dy = p.y - G.joy.y; const d = Math.hypot(G.joy.dx, G.joy.dy); G.P[0].want = d < 14 ? null : Math.abs(G.joy.dx) > Math.abs(G.joy.dy) ? (G.joy.dx > 0 ? 'R' : 'L') : (G.joy.dy > 0 ? 'D' : 'U'); }
  function pointerUp(p) { if (G && G.joy && p.id === G.joy.id) { G.joy = null; G.P[0].want = null; } }
  const KM = { ArrowLeft: 'L', ArrowRight: 'R', ArrowUp: 'U', ArrowDown: 'D', KeyA: 'L', KeyD: 'R', KeyW: 'U', KeyS: 'D' };
  function keyDown(code) { if (!G || auto) return; if (KM[code]) G.P[0].want = KM[code]; if (code === 'Space' || code === 'Enter' || code === 'KeyX') placeBomb(G.P[0]); }
  function keyUp(code) { if (G && KM[code] === G.P[0].want) G.P[0].want = null; }

  function demo(n) {
    rivals = 2; auto = true; frozen = false; start();
    for (const p of G.P) p.cpu = true;
    for (let k = 0; k < [0, 200, 420, 300][n]; k++) update(1 / 30);
    if (n === 3) { G.wins = [1, 1, 0, 0]; G.round = 3; }
    G.msgT = 0; frozen = true;
  }
  function icon(c, S) {
    c.fillStyle = '#5a9a3a'; c.fillRect(0, 0, S, S);
    A.shadow(c, S * 0.5, S * 0.8, S * 0.3, S * 0.08, 0.45); A.ball(c, S * 0.5, S * 0.55, S * 0.3, '#2a2a34', { light: 0.6 });
    c.strokeStyle = '#8a6a3a'; c.lineWidth = S * 0.03; c.beginPath(); c.moveTo(S * 0.62, S * 0.3); c.quadraticCurveTo(S * 0.72, S * 0.15, S * 0.8, S * 0.18); c.stroke();
    c.save(); c.globalCompositeOperation = 'lighter'; A.glow(c, S * 0.8, S * 0.18, S * 0.18, '#ffb030', 1); c.restore();
  }

  PP.run({
    id: GAME_ID,
    title: 'Blast Maze',
    intro: 'Drop bombs to blow open the crates, grab power-ups and be the last bomber standing.\nWin two rounds to take the match.',
    stats: () => [{ label: 'Matches won', value: store.get('wins', 0), hi: true }, { label: 'Matches', value: store.get('played', 0) }],
    choices: () => [
      { label: 'Rivals', style: 'cards', value: rivals, onChange: i => { rivals = i; PP.showMain(); }, options: [{ label: '1 rival', desc: 'A duel against Red' }, { label: '2 rivals', desc: 'Red and Blue join in' }, { label: '3 rivals', desc: 'A full four-way battle' }] },
      { label: 'CPU', options: LEVELS.map(l => l.label), value: level, onChange: i => { level = i; PP.showMain(); }, descs: ['Slow to react', 'Careful bombers', 'Quick and ruthless'] },
    ],
    playLabel: 'Fight!',
    pauseText: () => `Round ${G.round}`,
    init() { rivals = store.get('rivals', 1); level = store.get('level', 1); },
    start() { auto = false; frozen = false; store.set('rivals', rivals); store.set('level', level); start(); },
    update, draw, pointerDown, pointerMove, pointerUp, keyDown, keyUp, demo, icon,
  });
})();
