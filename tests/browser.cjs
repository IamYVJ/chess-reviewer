// Runs the real site with the real engine in Chromium.
// Usage: node tests/browser.cjs <site address> [folder for screenshots]
// Needs Playwright (`npm i playwright`); CHROMIUM may name a browser to use.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const site = process.argv[2] || 'http://localhost:8000/';
const shots = process.argv[3];

const GAME = '[Event "Live Chess"]\n[Site "Chess.com"]\n[Date "2024.03.03"]\n[White "First"]\n[Black "Second"]\n[Result "1-0"]\n[TimeControl "180+2"]\n\n1. e4 {[%clk 0:03:01]} 1... e5 {[%clk 0:02:58]} 2. Bc4 {[%clk 0:03:00]} 2... Nc6 {[%clk 0:02:55]} 3. Qh5 {[%clk 0:02:59]} 3... Nf6 {[%clk 0:02:50]} 4. Qxf7# {[%clk 0:02:58]} 1-0\n';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] });
  const errors = [], outside = [];
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    context.on('request', r => { if (!r.url().startsWith(new URL(site).origin) && !r.url().startsWith('data:')) outside.push(r.url()); });
    await page.goto(site);
    return page;
  };
  const review = async (page, text) => { await page.fill('#pgn', text); await page.click('#go'); };
  const done = page => page.waitForSelector('.figures', { timeout: 60000 });
  const shot = (page, name, options) => shots && page.waitForTimeout(700).then(() => page.screenshot({ path: `${shots}/${name}.png`, ...options }));

  const tests = {
    async 'a chess.com game is rated, with clocks'() {
      const page = await open();
      await page.check('[value=quick]', { force: true });
      await review(page, GAME);
      await done(page);
      assert.match(await page.textContent('[data-ply="6"]'), /Nf6\?\?/);
      await page.click('[data-ply="6"]');
      assert.match(await page.textContent('#note'), /allows mate in 1, starting with 4\.Qxf7#/);
      assert.match(await page.textContent('#player-top'), /took 7\.0 s 2:50/);
      await page.keyboard.press('ArrowRight');
      assert.match(await page.textContent('#note'), /Checkmate/);
      await page.reload();
      await page.click('#resume');
      await done(page);
      assert.match(await page.textContent('#review-title'), /First.*Second.*1–0/);
    },
    async 'the page stays responsive, and analysis can stop and carry on'() {
      const page = await open();
      await page.check('[value=standard]', { force: true });
      await page.click('[data-sample=immortal]');
      await page.waitForFunction(() => document.querySelectorAll('#score b').length > 6, null, { timeout: 30000 });
      const longest = await page.evaluate(() => new Promise(r => {
        let last = performance.now(), worst = 0; const end = last + 2500;
        (function tick(t) { worst = Math.max(worst, t - last); last = t; t < end ? requestAnimationFrame(tick) : r(worst); })(last);
      }));
      assert.ok(longest < 250, `longest pause ${longest} ms`);
      await page.click('#stop');
      assert.match(await page.textContent('#progress-text'), /Stopped after/);
      const before = await page.locator('#score b').count();
      await page.waitForTimeout(1200);
      assert.equal(await page.locator('#score b').count(), before);
      await page.click('#stop');
      await done(page);
      await page.click('[data-ply="33"]');
      await shot(page, 'review');
      await page.click('[data-line=reply][data-at="0"]');
      await page.keyboard.press('ArrowRight');
      assert.match(await page.textContent('[aria-current=true][data-line]'), /18\./);
      await page.keyboard.press('Escape');
      await page.click('#flip');
      assert.match(await page.textContent('#player-top'), /Anderssen/);
      await shot(page, 'flipped');
      await page.keyboard.press('Home');
      await shot(page, 'overview', { fullPage: true });
      return `longest pause ${longest.toFixed(0)} ms`;
    },
    async 'wrong input is explained'() {
      const page = await open();
      const says = async (text, pattern) => { await review(page, text); assert.match(await page.textContent('#problem'), pattern); };
      await says('', /nothing here yet/);
      await says('https://www.chess.com/game/live/100708956483', /link to a game.*Share, then PGN/s);
      await says('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', /single position/);
      await says('hello there, how are you', /could not find a game/);
      await says('1. e4 e5 2. Nf3 Nc6 3. Bb6', /could not follow the game at 3\. Bb6.*not a legal move/s);
      await says('[Variant "Crazyhouse"]\n[White "a"]\n[Black "b"]\n\n1. e4 e5 *', /Crazyhouse game/);
      await says('{"games":[]}', /no games in it/);
      await shot(page, 'problem');
    },
    async 'a phone fits, in the dark, from a set-up position'() {
      const page = await open({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, colorScheme: 'dark' });
      await page.check('[value=quick]', { force: true });
      await review(page, '[White "A"]\n[Black "B"]\n[SetUp "1"]\n[FEN "8/P6k/8/8/8/8/7K/8 b - - 0 40"]\n\n40... Kg7 41. a8=N Kf6 42. Nb6 *');
      await page.waitForFunction(() => /Stopped|read/.test(document.querySelector('#progress-text').textContent) || document.querySelector('.figures'));
      await done(page);
      await page.click('[data-ply="2"]');
      assert.match(await page.textContent('#note'), /a8=N\?\?/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await shot(page, 'phone');
    },
  };
  const only = process.env.ONLY;
  const results = await Promise.all(Object.entries(tests).filter(([n]) => !only || n.includes(only)).map(async ([name, test]) => {
    try { return `ok    ${name} ${(await test()) ?? ''}`; } catch (e) { process.exitCode = 1; return `FAIL  ${name}\n      ${e.message.split('\n').slice(0, 6).join('\n      ')}`; }
  }));
  console.log(results.join('\n'));
  console.log(errors.length ? `FAIL  page errors: ${errors.join(' | ')}` : 'ok    no page errors');
  console.log(outside.length ? `FAIL  requests to other sites: ${outside.join(' | ')}` : 'ok    nothing was sent to another site');
  if (errors.length || outside.length) process.exitCode = 1;
  await browser.close();
})();
