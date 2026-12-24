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
    context.on('request', r => { if (!r.url().startsWith(new URL(site).origin) && !/^(data|blob):/.test(r.url())) outside.push(r.url()); });
    await page.goto(site);
    return page;
  };
  const review = async (page, text) => { await page.fill('#pgn', text); await page.click('#go'); };
  const done = page => page.waitForSelector('.figures', { timeout: 60000 });
  const shot = (page, name, options) => shots && page.waitForTimeout(700).then(() => page.screenshot({ path: `${shots}/${name}.png`, ...options }));

  const read = page => page.waitForSelector('.tally:not([hidden])', { timeout: 60000 }).then(() => page.waitForFunction(() => document.querySelector("#progress").hidden && document.querySelector(".tally td, .tally li, #tally *")));
  const yours = page => page.waitForFunction(() => document.querySelector('#play-state')?.textContent === 'Your move', null, { timeout: 60000 });
  const playOn = async (page, bot, side, level) => {
    await page.click('#note [data-play]');
    await page.check(`[name=side][value=${side}]`, { force: true });
    await page.check(`[name=play-bot-models-model][value=${bot}]`);
    if (level) await page.fill('#play-bot-level', String(level));
    await page.click('#play-start');
  };
  // The middle of a square on the screen; the picture leaves 30 units at the left for the numbers.
  const spot = (page, name) => page.evaluate(name => {
    const svg = document.querySelector('#board'), box = svg.getBoundingClientRect(), one = box.width / 830;
    const flipped = svg.querySelector('.coordinates text').textContent === 'h';
    let x = name.charCodeAt(0) - 97, y = 8 - name[1];
    if (flipped) { x = 7 - x; y = 7 - y; }
    return [box.x + (30 + x * 100 + 50) * one, box.y + (y * 100 + 50) * one];
  }, name);
  const square = async (page, name) => page.mouse.click(...await spot(page, name));
  const drag = async (page, from, to) => {
    await page.mouse.move(...await spot(page, from));
    await page.mouse.down();
    await page.mouse.move(...await spot(page, to), { steps: 4 });
    await page.mouse.up();
  };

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
      await page.check('[value=quick]', { force: true });
      await page.click('[data-sample=immortal]');
      await page.waitForFunction(() => document.querySelectorAll('#score b').length > 2, null, { timeout: 30000 });
      const longest = await page.evaluate(() => new Promise(r => {
        let last = performance.now(), worst = 0; const end = last + 1000;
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
      assert.equal(await page.locator('[data-play]').count(), 0); // two kings and a knight: the game is over
      await page.click('[data-ply="1"]');
      await page.click('#note [data-play]');
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => { const d = document.querySelector('#play'); return d.scrollWidth - d.clientWidth; }), 0);
      await shot(page, 'phone-play');
      await page.check('[name=play-bot-models-model][value=lite]');
      await page.click('#play-start');
      await yours(page);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await shot(page, 'phone-playing', { fullPage: true });
      await page.click('.play-note [data-act=leave]');
      await page.click('#open-settings');
      await shot(page, 'phone-settings');
      assert.equal(await page.evaluate(() => { const d = document.querySelector('#settings'); return d.scrollWidth - d.clientWidth; }), 0);
    },
    async 'you can play on against Maia, take back, and review the result'() {
      const page = await open();
      await page.check('[value=quick]', { force: true });
      await review(page, GAME);
      await done(page);
      await page.click('[data-ply="5"]');
      await playOn(page, 'maia', 'b');
      await yours(page);
      assert.match(await page.textContent('#player-top'), /Maia-2.*about 1500/);
      await drag(page, 'g7', 'g6');
      await yours(page);
      assert.equal(await page.locator('#score [data-ply]').count(), 7);
      await page.fill('#type-move', 'Ke3');
      await page.keyboard.press('Enter');
      assert.match(await page.textContent('#type-problem'), /not a legal move/);
      await page.click('#take-back');
      assert.equal(await page.locator('#score [data-ply]').count(), 5);
      await square(page, 'd8'); await square(page, 'e7');
      await yours(page);
      assert.match(await page.textContent('#score'), /Qe7/);
      await shot(page, 'maia');
      await page.keyboard.press('Home');
      assert.match(await page.textContent('#play-state'), /earlier move/);
      await page.click('[data-act=live]');
      await page.click('[data-act=review]');
      await read(page);
      assert.match(await page.textContent('#review-title'), /Maia-2, about 1500.*You/);
      assert.match(await page.textContent('#player-bottom'), /You/);
      await page.click('[data-parent]');
      assert.match(await page.textContent('#review-title'), /First.*Second/);
      assert.match(await page.textContent('#note'), /Qh5|Nf6|Qxf7/);
      await shot(page, 'parent');
      // The download is kept for the next visit.
      const again = [];
      page.on('request', r => again.push(r.url()));
      await page.reload();
      await page.click('#resume');
      await page.click('[data-ply="5"]');
      await playOn(page, 'maia', 'b');
      await yours(page);
      assert.ok(!again.some(u => /\.onnx|simd-threaded\.wasm/.test(u)), 'downloaded twice');
    },
    async 'a pawn can promote, and the game ends in mate'() {
      const page = await open();
      await page.check('[value=quick]', { force: true });
      await review(page, '[White "A"]\n[Black "B"]\n[SetUp "1"]\n[FEN "7k/P7/6K1/8/8/8/7p/8 b - - 0 40"]\n\n40... Kg8 *');
      await done(page);
      await page.click('[data-ply="1"]');
      await playOn(page, 'lite', 'w');
      await yours(page);
      await drag(page, 'a7', 'a8');
      await shot(page, 'promotion');
      assert.equal(await page.locator('#promotion button').count(), 4);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#score [data-ply]').count(), 1);
      await drag(page, 'a7', 'a8');
      await page.click('#promotion [data-piece=q]');
      await page.waitForFunction(() => /won/.test(document.querySelector('#play-state').textContent));
      assert.match(await page.textContent('#note'), /a8=Q#/);
      await shot(page, 'mate');
      assert.equal(await page.locator('[data-act=resign], #type').count(), 0);
      await page.click('#take-back');
      assert.match(await page.textContent('#play-state'), /Your move/);
    },
    async 'the bot opens when it has the move, and leaving puts the review back'() {
      const page = await open();
      await page.check('[value=quick]', { force: true });
      await page.click('[data-sample=immortal]');
      await page.waitForFunction(() => document.querySelectorAll('#score b').length > 2);
      await page.click('#note [data-play]');
      assert.match(await page.textContent('#play-from'), /From the start, White/);
      await page.keyboard.press('Escape');
      await playOn(page, 'lite', 'b', 3200);
      await yours(page);
      assert.match(await page.textContent('#player-top'), /full strength/);
      assert.equal(await page.locator('#score [data-ply]').count(), 1);
      await page.click('[data-act=leave]');
      assert.match(await page.textContent('#review-title'), /Anderssen/);
      assert.ok(await page.locator('#score [data-ply]').count() > 40);
      assert.match(await page.textContent('#progress-text'), /Stopped after/);
      await page.click('#stop');
      await done(page);
    },
    async 'the full engine is downloaded on request, and reads a game'() {
      const page = await open();
      await page.click('#open-settings');
      await page.check('[name=review-models-model][value=full]');
      await page.keyboard.press('Escape');
      await page.check('[value=quick]', { force: true });
      const from = Date.now();
      await review(page, GAME);
      await page.waitForFunction(() => /Downloading Stockfish 19 full: \d+ of 99 MB/.test(document.querySelector('#progress-text').textContent));
      await done(page);
      const took = Date.now() - from;
      assert.match(await page.textContent('#again, .again'), /Stockfish 19 full/);
      assert.match(await page.textContent('[data-ply="6"]'), /Nf6\?\?/);
      await page.click('#open-settings');
      await page.waitForSelector('#review-models [data-forget=full]');
      await page.check('[name=review-models-model][value=lite]');
      await shot(page, 'settings-changed');
      await page.click('#use-now');
      await done(page);
      assert.match(await page.textContent('.again'), /Stockfish 19 small/);
      await page.click('#open-settings');
      await page.click('#review-models [data-forget=full]');
      await page.waitForFunction(() => !document.querySelector('[data-forget=full]'));
      return `download and review ${(took / 1000).toFixed(1)} s`;
    },
    async 'a download that fails is explained, and can be tried again'() {
      const page = await open();
      let broken = true;
      await page.route('**/maia2-rapid.onnx', r => (broken ? r.fulfill({ status: 503 }) : r.continue()));
      await page.check('[value=quick]', { force: true });
      await review(page, GAME);
      await done(page);
      await page.click('[data-ply="4"]');
      await playOn(page, 'maia', 'w');
      await page.waitForSelector('[data-act=retry]');
      assert.match(await page.textContent('#play-state'), /could not start/);
      await shot(page, 'failed');
      broken = false;
      errors.length = 0; // the 503 above is meant
      await page.click('[data-act=retry]');
      await yours(page);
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
