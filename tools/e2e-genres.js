// Запуск: node tools/e2e-genres.js (потрібен playwright і Chromium).
// Етап 7 «Жанри» (ТЗ § 4.1, § 6, § 9.5, критерій 22 § 14): «Знайди помилку», «Впиши літеру», «Швидкий раунд»
// у тренуванні; жанр контрольної вчителя з конструктора; оцінка з g за жанром. Google замоковано в памʼяті.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

const W20 = Array.from({ length: 20 }, (_, i) => 'apostrophe-' + String(i + 1).padStart(3, '0'));
const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example']],
  words: [['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example']],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example'],
    ['q-spot', 'Знайди помилку', 'apostrophe', '', '12', 'spot', '5-А', '2026-12-09', 'FALSE'],
    ['q-type', 'Впиши літеру', 'soft-sign', '', '12', 'type', '5-А', '2026-12-09', 'FALSE'],
    ['q-old', 'Без жанру', 'apostrophe', '', '12', '', '5-А', '2026-12-09', 'FALSE']]
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
const KEYS = ['name', 'className', 'topic', 'quiz', 'mode', 'attempt', 'score', 'correct', 'total', 'mistakes', 'check', 'version', 'words', 'status', 'leaves'];
const E = k => 'entry.' + (KEYS.indexOf(k) + 1);
const items = KEYS.map((k, i) => ({ title: k, description: 'Поле гри: ' + k, questionItem: { question: { questionId: (i + 1).toString(16) } } }));
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform']].concat(KEYS.map((k, i) => ['entry.' + k, 'entry.' + (i + 1)]));
const RESPONSES = [];
const posts = [];
const lastPost = name => posts.filter(x => x.get(E('name')) === name).pop();

(async () => {
  const b = await chromium.launch();
  async function newCtx() {
    const ctx = await b.newContext({ viewport: { width: 360, height: 800 } });
    await ctx.route(SITE + '**', r => { let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
      const f = path.join(REPO, decodeURIComponent(p)); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
      r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }); });
    await ctx.route('https://accounts.google.com/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google={accounts:{oauth2:{initTokenClient:function(c){return{requestAccessToken:function(){c.callback({access_token:"NEW",expires_in:3600})}}},hasGrantedAllScopes:function(){return true},revoke:function(t,cb){cb()}}}}' }));
    await ctx.route('https://www.googleapis.com/**', r => {
      const u = decodeURIComponent(r.request().url());
      if (/\/about/.test(u)) return r.fulfill({ json: { user: { displayName: 'Вчитель', emailAddress: 'teacher@example.com' } } });
      if (/permissions/.test(u)) return r.fulfill({ json: { id: 'p' } });
      const role = /value='(folder|content|results)'/.exec(u);
      const files = { folder: [{ id: 'FOLD' }], content: [{ id: SID, appProperties: { filled: '1' } }], results: [{ id: 'FORM1' }] };
      return r.fulfill({ json: { files: role ? files[role[1]] : [] } });
    });
    await ctx.route('https://sheets.googleapis.com/**', r => {
      const req = r.request(), u = decodeURIComponent(req.url()), m = req.method();
      if (/settings!A1:B60/.test(u)) return r.fulfill({ json: { values: settings } });
      if (m === 'GET' && /\?fields=sheets/.test(u)) return r.fulfill({ json: { sheets: Object.keys(GID).map(t => ({ properties: { sheetId: GID[t], title: t, index: GID[t] } })) } });
      let mm;
      if (m === 'GET' && (mm = /values\/(\w+)!A1:AZ5000/.exec(u))) return r.fulfill({ json: { values: SHEET[mm[1]] || [] } });
      if (m === 'POST' && /values:batchUpdate/.test(u)) {
        // Нова контрольна (§ 9.5): нові слова й рядок tests одним записом.
        JSON.parse(req.postData()).data.forEach(d => { const k = /^(\w+)!A(\d+)/.exec(d.range); if (k && SHEET[k[1]]) d.values.forEach((row, i) => { SHEET[k[1]][+k[2] - 1 + i] = row; }); });
        return r.fulfill({ json: {} });
      }
      if (m === 'PUT' && (mm = /values\/tests!A(\d+)/.exec(u))) {
        const rows = JSON.parse(req.postData()).values;
        rows.forEach((row, i) => { SHEET.tests[+mm[1] - 1 + i] = row; });
      }
      return r.fulfill({ json: {} });
    });
    await ctx.route('https://forms.googleapis.com/**', r => {
      const u = r.request().url();
      if (/\/responses/.test(u)) return r.fulfill({ json: { responses: RESPONSES } });
      return r.fulfill({ json: { formId: 'FORM1', responderUri: 'https://docs.google.com/forms/d/e/X/viewform', settings: { emailCollectionType: 'DO_NOT_COLLECT' }, items } });
    });
    await ctx.route('https://docs.google.com/**', r => {
      const u = r.request().url();
      if (/formResponse/.test(u)) { posts.push(new URLSearchParams(r.request().postData() || '')); return r.fulfill({ status: 200, body: '' }); }
      const k = (/sheet=([a-zA-Z]+)/.exec(u) || [])[1];
      r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: k === 'settings' ? csv(settings) : csv(SHEET[k] || [['id']]) });
    });
    return ctx;
  }
  const errs = [];
  async function newPage(ctx) {
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    return p;
  }
  async function startTest(p, t, name) {
    await p.goto(SITE + '#/c/' + SID + '?t=' + t);
    await p.waitForSelector('input[name=name]', { timeout: 10000 });
    await p.fill('input[name=name]', name); await p.click('#start-form button[type=submit]');
    await p.waitForSelector('.btn-answer');
  }
  async function answerN(p, n) {
    for (let i = 0; i < n; i++) {
      await p.click('.btn-answer:not([disabled]) >> nth=0'); await p.click('#next');
      await p.waitForSelector('.btn-answer:not([disabled]), .cert', { timeout: 5000 });
      if (await p.$('.cert')) return;
    }
  }

  // Поточне слово з екрана: для «Знайди помилку» — номер кнопки зі словом, якого немає серед правильних написань.
  const spotWrong = p => p.evaluate(() => {
    const fulls = new Set(window.Pravopys.content.state.data.words.map(w => w.full));
    return [...document.querySelectorAll('.btn-spot')].findIndex(b => !fulls.has(b.lastChild.textContent));
  });
  const curWord = p => p.evaluate(() => {
    const lab = document.getElementById('word').getAttribute('aria-label').replace('Слово з пропуском: ', '');
    const [a, b] = lab.split(' … ');
    return window.Pravopys.content.state.data.words.find(w => w.display === a + '_' + b);
  });
  async function next(p) {
    await p.click('#next');
    await p.waitForSelector('.btn-answer:not([disabled]), #type-input:not([disabled]), .cert', { timeout: 5000 });
  }
  async function spotRound(p, n, right) {
    for (let i = 0; i < n; i++) {
      const k = await spotWrong(p);
      await p.click('.btn-spot >> nth=' + (i < right ? k : (k + 1) % 3));
      await next(p);
    }
  }
  async function typeRound(p, n, right) {
    for (let i = 0; i < n; i++) {
      const w = await curWord(p);
      if (i >= right) { await p.fill('#type-input', 'щ'); await p.click('#type-ok'); }
      else if (w.answer === '—') await p.click('#type-nothing');
      else { await p.fill('#type-input', w.answer === 'ʼ' ? "'" : w.answer.toUpperCase()); await p.press('#type-input', 'Enter'); }
      await next(p);
    }
  }
  async function startTest(p, t, name) {
    await p.goto(SITE + '#/c/' + SID + '?t=' + t);
    await p.waitForSelector('input[name=name]', { timeout: 10000 });
    await p.fill('input[name=name]', name); await p.click('#start-form button[type=submit]');
    await p.waitForSelector('.btn-answer, #type-input');
  }

  const ctx = await newCtx();
  const p = await newPage(ctx);

  /* ---------- екран теми: вибір жанру ---------- */
  await p.goto(SITE + '#/topic/apostrophe'); await p.waitForSelector('.genres');
  ok('на екрані теми 4 жанри, за замовчуванням «Обери правильно»', (await p.$$('.genre')).length === 4 &&
    /Обери правильно/.test(await p.textContent('.genre-on')) && /\/training\/apostrophe$/.test(await p.getAttribute('#train-btn', 'href')));
  await p.click('[data-genre=spot]');
  ok('вибір жанру міняє кнопку «Тренування»', /\/training\/apostrophe\/spot$/.test(await p.getAttribute('#train-btn', 'href')) &&
    /знайди помилку/.test(await p.textContent('#train-btn')));
  await p.reload(); await p.waitForSelector('.genres');
  ok('телефон памʼятає вибраний жанр', /Знайди помилку/.test(await p.textContent('.genre-on')));

  /* ---------- «Знайди помилку» ---------- */
  await p.click('#train-btn'); await p.waitForSelector('.btn-spot');
  const trio = await p.$$eval('.btn-spot', xs => xs.map(x => x.lastChild.textContent));
  const k0 = await spotWrong(p);
  ok('3 слова, рівно одне з помилкою', trio.length === 3 && k0 >= 0 && new Set(trio).size === 3, trio.join(', '));
  ok('без емоджі й з підказкою «Торкнись слова з помилкою»', !(await p.$('.play-emoji')) && /Торкнись слова з помилкою/.test(await p.textContent('.stage')));
  await p.click('.btn-spot >> nth=' + ((k0 + 1) % 3));
  ok('торкнутись правильного слова — помилка, показано слово з помилкою', /✗/.test(await p.textContent('#panel')) &&
    /З помилкою було/.test(await p.textContent('#panel')) && await p.$eval('.btn-spot >> nth=' + k0, b => b.classList.contains('is-answer')));
  await next(p);
  await spotRound(p, 9, 9);
  await p.waitForSelector('.cert');
  ok('результат тренування: 9 з 10, жанр у підписі, «Ще раз» — той самий жанр', /9 з 10/.test(await p.textContent('.cert')) &&
    /Знайди помилку/.test(await p.textContent('.cert-kicker')) && /\/training\/apostrophe\/spot$/.test(await p.getAttribute('text=Ще раз', 'href')));

  /* ---------- «Впиши літеру» ---------- */
  await p.goto(SITE + '#/play/training/soft-sign/type'); await p.waitForSelector('#type-input');
  ok('поле вводу, кнопки «ʼ», «нічого», «Перевірити»', !!(await p.$('#type-apos')) && !!(await p.$('#type-nothing')) && !!(await p.$('#type-ok')));
  await p.fill('#type-input', 'Ь');
  ok('вписане видно в пропуску', (await p.textContent('#gap-fill')) === 'ь');
  await p.fill('#type-input', '');
  await typeRound(p, 10, 10);
  await p.waitForSelector('.cert');
  ok('усі вписано правильно (зокрема «нічого» і великі літери) — 10 з 10', /10 з 10/.test(await p.textContent('.cert')), await p.textContent('.train-score'));
  await p.goto(SITE + '#/play/training/apostrophe/type'); await p.waitForSelector('#type-input');
  let w = await curWord(p);
  await p.click('#type-apos'); await p.click('#type-ok');
  ok("кнопка «ʼ» вписує апостроф", (w.answer === 'ʼ') === /✓/.test(await p.textContent('.panel-mark')));
  await next(p);
  await p.fill('#type-input', 'щ'); await p.click('#type-ok');
  ok('неправильне вписане — помилка з «Ти вписав(-ла)»', /Ти вписав\(-ла\): «щ»/.test(await p.textContent('#panel')));

  /* ---------- «Швидкий раунд» ---------- */
  await p.clock.install();
  await p.goto(SITE + '#/play/training/apostrophe/speed'); await p.waitForSelector('.timebar');
  ok('таймер 60 с', /60 с/.test(await p.textContent('.play-count')));
  for (let i = 0; i < 5; i++) {
    const cw = await curWord(p);
    const idx = cw.options.indexOf(i < 4 ? cw.answer : cw.options.find(o => o !== cw.answer));
    await p.click('.btn-answer >> nth=' + idx);
    await p.clock.runFor(1200);
    await p.waitForSelector('.btn-answer:not([disabled])');
  }
  ok('без кнопки «Далі»: наступне слово саме, лічильник правильних', !(await p.$('#next')) && /✓ 4/.test(await p.textContent('.play-count')));
  await p.clock.runFor(61000);
  await p.waitForSelector('.cert', { timeout: 5000 });
  ok('після 60 с — результат «4 правильні відповіді», новий рекорд', /4 правильні відповіді за 60 секунд/.test(await p.textContent('.cert')) && /новий рекорд/.test(await p.textContent('.cert')));
  ok('помилка швидкого раунду — у списку помилок', (await p.$$('.mistake')).length === 1);
  await p.goto(SITE + '#/topic/apostrophe'); await p.waitForSelector('.topic-stars');


  /* ---------- контрольні з жанром ---------- */
  const p2 = await newPage(ctx);
  await startTest(p2, 'q-spot', 'Шевченко Ліна');
  ok('контрольна вчителя в жанрі «Знайди помилку»', !!(await p2.$('.btn-spot')) && /Знайди помилку/.test(await p2.textContent('.mode-chip')));
  await spotRound(p2, 3, 3);
  const trio2 = await p2.$$eval('.btn-spot', xs => xs.map(x => x.lastChild.textContent).join());
  await p2.reload(); await p2.waitForSelector('.btn-spot:not([disabled])');
  ok('після перезаходу — те саме слово з тими самими трьома варіантами', trio2 === await p2.$$eval('.btn-spot', xs => xs.map(x => x.lastChild.textContent).join()));
  await spotRound(p2, 9, 3);
  await p2.waitForSelector('.cert'); await p2.waitForTimeout(500);
  let x = lastPost('Шевченко Ліна');
  // g = 1/3: 12 × (6 − 4) / (12 − 4) = 3
  ok('«Знайди помилку» 6 з 12 → оцінка 5 (g = 1/3, поправка ½)', !!x && x.get(E('correct')) === '6' && x.get(E('score')) === '5', x && x.get(E('score')));

  await startTest(p2, 'q-type', 'Гнатюк Тарас');
  ok('контрольна вчителя в жанрі «Впиши літеру»', !!(await p2.$('#type-input')));
  await typeRound(p2, 12, 6);
  await p2.waitForSelector('.cert'); await p2.waitForTimeout(500);
  x = lastPost('Гнатюк Тарас');
  ok('«Впиши літеру» 6 з 12 → оцінка 6 (g = 0)', !!x && x.get(E('correct')) === '6' && x.get(E('score')) === '6', x && x.get(E('score')));

  await startTest(p2, 'q-old', 'Остапенко Ніна');
  ok('порожній genre — «Обери правильно»', !(await p2.$('.btn-spot')) && !(await p2.$('#type-input')) && (await p2.$$('.btn-answer')).length >= 2);

  /* ---------- конструктор: жанр ---------- */
  const t = await newPage(ctx);
  await t.goto(SITE + '#/teacher'); await t.click('#t-login');
  await t.waitForSelector('.tabs', { timeout: 10000 });
  ok('у списку контрольних видно жанр', /Знайди помилку · 12 слів/.test(await t.textContent('.test-list')) && /Обери правильно · 12 слів/.test(await t.textContent('.test-list')));
  await t.click('text=Нова контрольна');
  // «Складніше»: пропозиція з трьох жанрів (§ 9.5).
  await t.check('input[name=b-level][value=hard]');
  await t.click('#b-next1');
  await t.waitForSelector('.bblock');
  const gs = await t.$$eval('[data-bgenre]', xs => xs.map(x => x.value));
  ok('«складніше»: блоки choose + spot + type', gs.join(',') === 'choose,spot,type', gs.join(','));
  await t.selectOption('[data-bgenre="0"]', 'type');
  await t.click('#b-next2'); await t.click('#b-save');
  await t.waitForSelector('.test-list', { timeout: 10000 }); await t.waitForTimeout(300);
  const H = SHEET.tests[0], row = SHEET.tests[SHEET.tests.length - 1];
  const plan = JSON.parse(row[H.indexOf('plan')] || '{}');
  ok('збережено genre = type (перший блок) і план з 3 блоків', row[H.indexOf('genre')] === 'type' && plan.blocks && plan.blocks.length === 3, JSON.stringify(row));
  await t.click('[data-edit-test=q-spot]');
  ok('«Змінити» показує жанр контрольної', await t.inputValue('[data-bgenre="0"]') === 'spot');

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
})();
