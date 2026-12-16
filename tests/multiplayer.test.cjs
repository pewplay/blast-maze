// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// blast-maze online relay, finto Firebase semantica RTDB vera, diretto off.
// Due partite complete (primo a 2 round) + rivincita doppio consenso
// (ospite accetta per primo) giocata fino in fondo, vincitore invertito.
// Round scriptato: il perdente posa la bomba (Space) e resta fermo nella
// fiamma (auto-eliminazione); match1 perde l'ospite (evento bomb in relay),
// match2 perde l'host.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
let errCount = 0;
function logErr(s) { errCount++; if (logs.length < 25) logs.push(s); }

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    try { localStorage.setItem('blast-maze:sound', 'off'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logErr(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logErr(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(1500);

  const dom = p => p.evaluate(() => ({
    overlay: !document.getElementById('overlay').classList.contains('hidden'),
    startHidden: document.getElementById('start').classList.contains('hidden'),
    title: document.getElementById('ov-title').textContent,
    text: document.getElementById('ov-text').textContent,
    primary: (document.getElementById('ov-primary') || {}).textContent || '',
    stats: window.__pewplayNetStats ? window.__pewplayNetStats() : null,
    p0: window.__pewplayNetProbes && window.__pewplayNetProbes.p0 ? window.__pewplayNetProbes.p0() : null,
    p1: window.__pewplayNetProbes && window.__pewplayNetProbes.p1 ? window.__pewplayNetProbes.p1() : null,
  }));
  console.log('join HOST', JSON.stringify(await dom(host)));
  console.log('join GUEST', JSON.stringify(await dom(guest)));
  console.log('errors at join', errCount); logs.slice(0, 5).forEach(l => console.log(l));

  async function playMatch(label, winner) {
    const t0 = Date.now();
    const loserPage = winner === 'host' ? guest : host;
    const roundPanels = new Set();
    for (let i = 0; i < 240; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      if (h.overlay && h.title !== 'Match over') roundPanels.add('H:' + h.title + ' ' + h.text.replace(/\n/g, ' / '));
      if (g.overlay && g.title !== 'Match over') roundPanels.add('G:' + g.title + ' ' + g.text.replace(/\n/g, ' / '));
      if (h.overlay && g.overlay && h.title === 'Match over' && g.title === 'Match over') {
        console.log(label, 'finished in', ((Date.now() - t0) / 1000).toFixed(1), 's HOST', h.title, '|', h.text.replace(/\n/g, ' / '),
          '|', h.primary, ' GUEST', g.title, '|', g.text.replace(/\n/g, ' / '), '|', g.primary, 'errors', errCount);
        console.log(label, 'round panels:', [...roundPanels].join(' || '));
        return { h, g };
      }
      // bomba solo a overlay nascosto (con overlay Space attiverebbe il primario)
      const loserDom = winner === 'host' ? g : h;
      if (!loserDom.overlay && loserDom.startHidden) await loserPage.keyboard.press('Space');
      await sleep(400);
    }
    console.log(label, 'TIMEOUT', JSON.stringify(await dom(host)), JSON.stringify(await dom(guest)));
    return null;
  }

  const end1 = await playMatch('match1', 'host');

  let rematchStarted = false, end2 = null;
  if (end1) {
    await guest.click('#ov-primary');
    await sleep(900);
    const gWait = await dom(guest);
    console.log('rematch guest waiting:', gWait.overlay, '|', gWait.title, '|', gWait.text.replace(/\n/g, ' / '), 'errors', errCount);
    await host.click('#ov-primary');
    for (let i = 0; i < 60 && !rematchStarted; i++) {
      const [h, g] = await Promise.all([dom(host), dom(guest)]);
      rematchStarted = !h.overlay && !g.overlay;
      if (!rematchStarted) await sleep(200);
    }
    console.log('rematch started:', rematchStarted, 'errors', errCount);
    if (rematchStarted) end2 = await playMatch('match2', 'guest');
  }

  const mirrored = (e, winner) => {
    if (!e) return false;
    // host: "You X · Rival Y" (ordine P0,P1); guest: "Rival X · You Y"
    const mh = e.h.text.match(/You (\d+) · Rival (\d+)/);
    const mg = e.g.text.match(/Rival (\d+) · You (\d+)/);
    if (!mh || !mg) return false;
    const h = mh.slice(1).map(Number), g = mg.slice(1).map(Number);
    const scoreOk = h[0] === g[0] && h[1] === g[1];
    const winOk = winner === 'host'
      ? (/You win the match!/.test(e.h.text) && /Your rival wins/.test(e.g.text) && h[0] === 2 && h[1] === 0)
      : (/Your rival wins/.test(e.h.text) && /You win the match!/.test(e.g.text) && h[0] === 0 && h[1] === 2);
    return scoreOk && winOk;
  };
  const statsH = (await dom(host)).stats, statsG = (await dom(guest)).stats;
  console.log('stats HOST', JSON.stringify(statsH), 'GUEST', JSON.stringify(statsG));
  const ok = !!(end1 && end2 && rematchStarted && mirrored(end1, 'host') && mirrored(end2, 'guest')
    && (!statsH || statsH.direct === false) && (!statsG || statsG.direct === false)); // no pewplay-net: relay is the only path
  console.log('complete:', ok, 'mirrored1', mirrored(end1, 'host'), 'mirrored2', mirrored(end2, 'guest'));
  console.log('ERRORS', errCount);
  logs.slice(0, 20).forEach(l => console.log(l));
  await browser.close();
  server.close();
  process.exit(ok && errCount === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); logs.slice(0, 20).forEach(l => console.log(l)); process.exit(2); });
