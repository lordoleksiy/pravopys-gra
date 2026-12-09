// Автопрогін етапу 2 (ТЗ § 15): file:// і https-походження (сторінки віддаються з репо через route),
// 360/1280 px, приватний режим, reduced motion, посилання класу/контрольної, офлайн і outbox.
// Google (gviz, formResponse) замокано; справжній акаунт і телефони перевіряються вручну.
// Запуск: node tools/e2e.js   (потрібен пакет playwright і Chromium)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTTP = 'https://pravopys.test/';
const FILE = 'file://' + REPO + '/index.html';
const SHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg';
const results = [];
const ok = (name, pass, info) => results.push([pass ? 'PASS' : 'FAIL', name, info || '']);

const csv = rows => rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\n');
const SHEETS = {
  settings: csv([['key', 'value'], ['formResponse', 'https://docs.google.com/forms/d/e/FAKE/formResponse'],
    ['entry.name', 'entry.111'], ['entry.className', 'entry.112'], ['entry.topic', 'entry.113'], ['entry.quiz', 'entry.114'],
    ['entry.mode', 'entry.115'], ['entry.score', 'entry.116'], ['entry.check', 'entry.117']]),
  words: csv([['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'autoCheck', 'verified'],
    ['w-own1', 'apostrophe', 'с_ю', 'ʼ | —', '—', 'сю', 'apostrophe-labial', '§ 7', 'FALSE', 'Тест.', 'ok', 'TRUE']]),
  tests: csv([['id', 'title', 'topics', 'wordIds', 'size', 'className', 'createdAt'],
    ['q-test1', 'Перевірочна з апострофа', 'apostrophe', 'apostrophe-001; apostrophe-002; apostrophe-003; w-own1', '4', '5-А', '2026-12-08']]),
  topics: csv([['id', 'title']]), rules: csv([['id', 'topic', 'text']])
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.md': 'text/plain' };

async function newCtx(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.w || 360, height: 740 }, reducedMotion: opts.reduced ? 'reduce' : 'no-preference', ignoreHTTPSErrors: true });
  const posts = [];
  await ctx.route(HTTP + '**', route => {
    let p = decodeURIComponent(new URL(route.request().url()).pathname);
    if (p === '/') p = '/index.html';
    const f = path.join(REPO, p);
    if (!f.startsWith(REPO) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'nf' });
    route.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await ctx.route('https://docs.google.com/**', (route, req) => {
    const u = req.url();
    if (/formResponse/.test(u)) { posts.push(req.postData()); return route.fulfill({ status: 200, body: '' }); }
    const m = /sheet=([a-z]+)/.exec(u);
    return route.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: SHEETS[m && m[1]] || '' });
  });
  if (opts.noStorage) await ctx.addInitScript(() => {
    const thrower = () => { throw new DOMException('blocked', 'SecurityError'); };
    Object.defineProperty(window, 'localStorage', { get() { return { getItem: thrower, setItem: thrower, removeItem: thrower }; } });
  });
  return { ctx, posts };
}

function watch(page) {
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
  return errs;
}
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function playThrough(page, label, ov) {
  for (let i = 0; i < 40; i++) {
    await page.waitForSelector('.btn-answer:not([disabled]), .result-actions', { timeout: 5000 });
    if (await page.$('.result-actions')) return true;
    if (i === 0) { const o = await overflow(page); if (o > 0) ov.push(label + ' question +' + o + 'px'); }
    await page.click('.btn-answer:not([disabled]) >> nth=0');
    await page.click('#next');
  }
  return false;
}

async function smallTargets(page) {
  return page.evaluate(() => [...document.querySelectorAll('a.btn, button, .tile')]
    .filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 20), Math.round(r.width), Math.round(r.height)]; })
    .filter(([, w, h]) => w < 44 || h < 44));
}

(async () => {
  const browser = await chromium.launch();

  for (const [envName, BASE] of [['file', FILE], ['http', HTTP]]) {
    for (const w of [360, 1280]) {
      const tag = envName + '@' + w;
      const { ctx } = await newCtx(browser, { w });
      const page = await ctx.newPage(); const errs = watch(page); const ov = [];
      await page.goto(BASE + '#/'); await page.waitForSelector('.tile');
      let o = await overflow(page); if (o > 0) ov.push('home +' + o);
      const fontOk = await page.evaluate(async () => { await document.fonts.load('16px Onest', 'мʼята ґ'); await document.fonts.ready;
        return [...document.fonts].filter(f => f.family.includes('Onest') && f.status === 'loaded').length; });
      ok(tag + ': Onest з кирилицею і ʼ завантажено', fontOk >= 2, 'loaded faces=' + fontOk);
      await page.click('.tile'); await page.waitForTimeout(300); o = await overflow(page); if (o > 0) ov.push('topic +' + o);
      await page.goto(BASE + '#/play/training/apostrophe');
      ok(tag + ': тренування проходиться', await playThrough(page, 'training', ov));
      o = await overflow(page); if (o > 0) ov.push('result +' + o);
      await page.goto(BASE + '#/play/quiz/apostrophe');
      await page.fill('input[name=name]', 'Тест Учень'); await page.click('#start-form button[type=submit]');
      ok(tag + ': контрольна проходиться, є оцінка', (await playThrough(page, 'quiz', ov)) && !!(await page.$('.grade')));
      const fix = await page.$('#fix-btn');
      if (fix) { await fix.click(); ok(tag + ': «Виправити помилки» проходиться', await playThrough(page, 'fix', ov)); }
      await page.goto(BASE + '#/collection'); await page.waitForTimeout(200); o = await overflow(page); if (o > 0) ov.push('collection +' + o);
      await page.goto(BASE + '#/teacher'); await page.waitForTimeout(500); o = await overflow(page); if (o > 0) ov.push('teacher +' + o);
      await page.goto(BASE + '#/'); await page.waitForSelector('.tile');
      if (w === 360) { const st = await smallTargets(page); ok(tag + ': кнопки ≥ 44 px на головній', !st.length, JSON.stringify(st)); }
      const before = await page.evaluate(() => Object.keys(localStorage).length); await page.reload(); await page.waitForSelector('.tile');
      ok(tag + ': localStorage зберігається після перезавантаження', before > 0 && (await page.evaluate(() => Object.keys(localStorage).length)) === before, 'keys=' + before);
      ok(tag + ': немає горизонтального скролу', !ov.length, ov.join('; '));
      const e2 = errs.filter(e => !/gsi\/client|accounts\.google/.test(e));
      ok(tag + ': без помилок у консолі', !e2.length, e2.slice(0, 5).join(' | '));
      await ctx.close();
    }
  }

  // Етап 3: чотири теми, кожна з контрольною; емоджі в грі й колекції; ілюстрації тем.
  {
    const { ctx } = await newCtx(browser, { w: 360 });
    const page = await ctx.newPage(); const errs = watch(page); const ov = [];
    await page.goto(FILE + '#/'); await page.waitForSelector('.tile');
    const tiles = await page.$$eval('.tile', xs => xs.map(x => x.textContent));
    ok('етап 3: на головній 4 теми', tiles.length === 4 && ['Апостроф', 'Мʼякий знак', 'Спрощення', 'Подвоєння'].every(t => tiles.some(x => x.includes(t))), tiles.length + '');
    for (const t of ['soft-sign', 'simplification', 'doubling']) {
      await page.goto(FILE + '#/topic/' + t); await page.waitForSelector('.rule');
      const sprite = await page.$('.head-illus.illus-sprite');
      const quizOn = !!(await page.$('a[href="#/play/quiz/' + t + '"]'));
      ok('етап 3: ' + t + ' — правила, ілюстрація, контрольна доступна', !!sprite && quizOn);
      await page.goto(FILE + '#/play/training/' + t);
      await page.waitForSelector('.btn-answer');
      const emoji = await page.$eval('.play-emoji', e => e.textContent).catch(() => '');
      ok('етап 3: ' + t + ' — емоджі над словом', !!emoji, emoji);
      ok('етап 3: ' + t + ' — тренування проходиться', await playThrough(page, t, ov));
      await page.goto(FILE + '#/play/quiz/' + t);
      await page.fill('input[name=name]', 'Тест Учень'); await page.click('#start-form button[type=submit]');
      ok('етап 3: ' + t + ' — контрольна з оцінкою', (await playThrough(page, t + '-quiz', ov)) && !!(await page.$('.grade')));
    }
    // відкрити картку колекції: правильно відповісти на всі слова-винятки «Подвоєння»
    await page.evaluate(() => { const P = window.Pravopys; P.content.wordsOf('doubling').filter(w => w.isException).forEach(w => P.progress.addCard(w.id)); });
    await page.goto(FILE + '#/collection'); await page.waitForSelector('.ccard');
    const ce = await page.$$eval('.ccard-open .ccard-emoji', xs => xs.length);
    ok('етап 3: колекція показує емоджі', ce >= 7, 'cards with emoji=' + ce);
    ok('етап 3: без горизонтального скролу', !ov.length, ov.join('; '));
    ok('етап 3: без помилок у консолі', !errs.length, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  for (const [envName, BASE] of [['file', FILE], ['http', HTTP]]) {
    const { ctx } = await newCtx(browser, { noStorage: true });
    const page = await ctx.newPage(); const errs = watch(page); const ov = [];
    await page.goto(BASE + '#/'); await page.waitForSelector('.tile');
    const banner = await page.$eval('#banner', b => !b.hidden && b.textContent);
    await page.goto(BASE + '#/play/quiz/apostrophe'); await page.waitForTimeout(500);
    if (!(await page.$('input[name=name]'))) { ok(envName + ': приватний режим — форма контрольної', false, (await page.textContent('#app')).slice(0, 200) + ' ' + errs.join('|')); await ctx.close(); continue; }
    await page.fill('input[name=name]', 'Приват'); await page.click('#start-form button[type=submit]');
    ok(envName + ': приватний режим — гра проходиться, банер є', (await playThrough(page, 'priv', ov)) && !!banner, String(banner).slice(0, 60));
    ok(envName + ': приватний режим без помилок', !errs.length, errs.slice(0, 3).join(' | '));
    await ctx.close();
  }

  {
    const { ctx } = await newCtx(browser, { reduced: true }); const page = await ctx.newPage();
    await page.goto(HTTP + '#/play/training/apostrophe'); await page.waitForSelector('.btn-answer');
    await page.click('.btn-answer:not([disabled]) >> nth=0'); await page.waitForTimeout(50);
    const anim = await page.evaluate(() => [...document.querySelectorAll('*')].map(e => [e.className, getComputedStyle(e)])
      .filter(([, s]) => (parseFloat(s.animationDuration) > 0.02 && s.animationName !== 'none') || parseFloat(s.transitionDuration) > 0.02).map(([c]) => String(c)));
    ok('http: prefers-reduced-motion вимикає анімації', anim.length === 0, anim.slice(0, 5).join(','));
    await ctx.close();
  }

  {
    const { ctx, posts } = await newCtx(browser); const page = await ctx.newPage(); const errs = watch(page); const ov = [];
    await page.goto(HTTP + '#/c/' + SHEET + '?k=5-А&t=q-test1');
    await page.waitForSelector('#start-form', { timeout: 8000 }).catch(() => {});
    const title = await page.$eval('.form-title', e => e.textContent).catch(() => '');
    ok('http: посилання контрольної відкриває саме її', /Перевірочна/.test(title), title);
    const cls = await page.$eval('input[name=className]', e => e.value).catch(() => '');
    ok('http: клас підставлено з посилання', cls === '5-А', cls);
    await page.fill('input[name=name]', 'Офлайн Учень'); await page.click('#start-form button[type=submit]');
    await page.waitForSelector('.btn-answer');
    ok('http: власне слово з Таблиці завантажилось', await page.evaluate(() => Pravopys.content.word('w-own1') != null));
    await ctx.setOffline(true);
    ok('http: гра без мережі проходиться', await playThrough(page, 'offline', ov));
    await page.click('#send-btn'); await page.waitForTimeout(500);
    const pending = await page.evaluate(() => Pravopys.outbox.pendingCount());
    ok('http: офлайн — результат у черзі', pending === 1 && posts.length === 0, 'pending=' + pending + ' posts=' + posts.length);
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(1500);
    const pending2 = await page.evaluate(() => Pravopys.outbox.pendingCount());
    ok('http: після відновлення мережі черга надіслана', pending2 === 0 && posts.length === 1, 'pending=' + pending2 + ' posts=' + posts.length + ' ' + (posts[0] || '').slice(0, 160));
    const e2 = errs.filter(e => !/net::|Failed to fetch/.test(e));
    ok('http: посилання класу — без помилок у консолі', !e2.length, errs.slice(0, 4).join(' | '));
    await ctx.close();
  }

  await browser.close();
  for (const r of results) console.log(r.join('  '));
  console.log(results.filter(r => r[0] === 'FAIL').length + ' fail / ' + results.length);
})();
