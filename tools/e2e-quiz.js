// Запуск: node tools/e2e-quiz.js (потрібен playwright і Chromium).
// Етап 5 «Надійна контрольна» (ТЗ § 7.4.1–7.4.2, § 9.5, критерії 23–25 § 14):
// перелік слів з різною вибіркою, автонадсилання, незавершена контрольна (sendBeacon, через 30 хв,
// «Вийти й надіслати»), продовження після перезаходу, виходи зі сторінки, злиття записів у кабінеті.
// Google Sheets / Forms / Drive замоковано в памʼяті.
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
    ['q-list', 'Перелік 12 з 20', 'apostrophe', W20.join(';'), '12', '', '5-А', '2026-12-09', 'FALSE'],
    ['q-same', 'Однакові 12', 'apostrophe', W20.slice(0, 12).join(';'), '12', '', '5-А', '2026-12-09', 'FALSE']]
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
const KEYS = ['name', 'className', 'topic', 'quiz', 'mode', 'attempt', 'score', 'correct', 'total', 'mistakes', 'check', 'version', 'words', 'status', 'leaves'];
const E = k => 'entry.' + (KEYS.indexOf(k) + 1);
const items = KEYS.map((k, i) => ({ title: k, description: 'Поле гри: ' + k, questionItem: { question: { questionId: (i + 1).toString(16) } } }));
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform']].concat(KEYS.map((k, i) => ['entry.' + k, 'entry.' + (i + 1)]));
const ans = o => { const a = {}; KEYS.forEach((k, i) => { if (o[k] != null) a[(i + 1).toString(16)] = { textAnswers: { answers: [{ value: String(o[k]) }] } }; }); return a; };
const R = (n, o) => ({ responseId: 'r' + n, lastSubmittedTime: '2026-12-09T10:0' + n + ':00Z', answers: ans(Object.assign({ mode: 'quiz', quiz: 'q-list', topic: 'apostrophe', total: 12, className: '5-А' }, o)) });
const w = n => W20.slice(0, n).join(';');
const RESPONSES = [
  // одна спроба трьома записами: beacon (3 слова), beacon (7 слів), завершена
  R(1, { name: 'Бондар Іра', attempt: 1, score: 2, correct: 3, words: w(3), status: 'unfinished', leaves: 0 }),
  R(2, { name: 'Бондар Іра', attempt: 1, score: 5, correct: 6, words: w(7), status: 'unfinished', leaves: 1 }),
  R(3, { name: 'Бондар Іра', attempt: 1, score: 10, correct: 11, words: w(12), status: 'completed', leaves: 2 }),
  // незавершена: лише beacon і запис після 30 хв
  R(4, { name: 'Коваль Денис', attempt: 1, score: 3, correct: 4, words: w(4), status: 'unfinished', leaves: 0 }),
  R(5, { name: 'Коваль Денис', attempt: 1, score: 3, correct: 4, words: w(4), status: 'unfinished', leaves: 1 })
];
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
  const active = p => p.evaluate(() => window.Pravopys.game.activeQuiz());
  const ids = p => p.evaluate(() => (window.Pravopys.game.activeQuiz() || {}).words.map(x => x.id));

  /* ---------- критерій 25: перелік слів ---------- */
  const sets = [];
  for (let k = 0; k < 2; k++) {
    const ctx = await newCtx(), p = await newPage(ctx);
    await startTest(p, 'q-list', 'Учень ' + k);
    sets.push(await ids(p));
    await ctx.close();
  }
  ok('перелік 20, кількість 12: у кожного 12 слів, усі з переліку', sets.every(s => s.length === 12 && s.every(x => W20.includes(x))), sets.map(s => s.length).join(','));
  ok('перелік 20, кількість 12: двоє учнів мають різні набори', sets[0].slice().sort().join() !== sets[1].slice().sort().join());
  {
    const ctx = await newCtx(), p = await newPage(ctx);
    await startTest(p, 'q-same', 'Учень С');
    const s = await ids(p);
    ok('перелік рівно 12: усі отримують ті самі слова', s.slice().sort().join() === W20.slice(0, 12).sort().join());
    await ctx.close();
  }

  /* ---------- критерій 24: перезахід, відповіді, виходи ---------- */
  const ctx = await newCtx();
  let p = await newPage(ctx);
  await startTest(p, 'q-list', 'Петренко Оля');
  const order = await ids(p);
  await answerN(p, 4);
  await p.reload();
  await p.waitForSelector('.btn-answer:not([disabled])', { timeout: 10000 });
  ok('перезавантаження продовжує з 5-го слова без імені', /5 \/ 12/.test(await p.textContent('.play-count')) && !(await p.$('#start-form')));
  ok('ті самі слова в тому самому порядку', JSON.stringify(await ids(p)) === JSON.stringify(order));
  await p.goto(SITE + '#/c/' + SID + '?t=q-list');
  await p.waitForSelector('.btn-answer:not([disabled])', { timeout: 10000 });
  ok('повторне відкриття посилання теж продовжує (почати заново не можна)', /5 \/ 12/.test(await p.textContent('.play-count')));
  // відповідь не змінюється: після перезаходу — наступне слово
  await p.click('.btn-answer >> nth=0');
  const a5 = (await active(p)).answers.length;
  await p.reload(); await p.waitForSelector('.btn-answer:not([disabled])', { timeout: 10000 });
  ok('відповідь збережено одразу; після перезаходу — наступне слово, не те саме', a5 === 5 && /6 \/ 12/.test(await p.textContent('.play-count')));
  // вихід у фон (Playwright не бачить beacon під час перезавантаження, тож спершу ще одна відповідь)
  await answerN(p, 1);
  await p.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const lv = (await active(p)).leaves;
  ok('вихід у фон зараховано і показано учневі', lv >= 2 && /зараховано вчителю/.test(await p.textContent('.play')), 'leaves=' + lv);
  ok('sendBeacon на виході у фон: «не завершено» з відповіданими словами', (() => {
    const x = lastPost('Петренко Оля'); return !!x && x.get(E('status')) === 'unfinished' && x.get(E('words')).split(';').length === 6;
  })(), String(posts.length));
  // головна й «Продовжити контрольну»
  await p.goto(SITE + '#/'); await p.waitForSelector('.resume');
  ok('на головній «Продовжити контрольну»', /Продовжити контрольну/.test(await p.textContent('.resume')));
  await p.click('.resume'); await p.waitForSelector('.btn-answer:not([disabled])');
  // закінчити без натискання «Надіслати»
  const before = posts.length;
  await answerN(p, 6);
  await p.waitForSelector('.cert'); await p.waitForTimeout(500);
  const fin = lastPost('Петренко Оля');
  ok('завершена контрольна надсилається сама (completed, 12 слів)', posts.length > before && fin.get(E('status')) === 'completed' && fin.get(E('words')).split(';').length === 12 && +fin.get(E('leaves')) >= 3,
    fin && [fin.get(E('status')), fin.get(E('leaves'))].join(' '));
  ok('на результаті «Надіслано ✓»', /Надіслано/.test(await p.textContent('#send-btn')));
  ok('після завершення активної контрольної немає', !(await active(p)));

  /* ---------- критерій 23: закрита вкладка, 30 хв, офлайн ---------- */
  await startTest(p, 'q-same', 'Коваль Денис');
  await answerN(p, 4);
  // Запит sendBeacon під час закриття вкладки Playwright не бачить — перехоплюємо сам виклик на pagehide.
  const bc = await p.evaluate(() => {
    let out = null;
    navigator.sendBeacon = (u, d) => { out = { u, d: String(d) }; return true; };
    window.dispatchEvent(new Event('pagehide'));
    return out;
  });
  const bp = new URLSearchParams(bc ? bc.d : '');
  ok('закрита вкладка на 5-му слові: beacon «не завершено (4 з 12)»', !!bc && /formResponse$/.test(bc.u) && bp.get(E('status')) === 'unfinished' &&
    bp.get(E('words')).split(';').length === 4 && bp.get(E('total')) === '12', bc ? bp.get(E('words')) : 'no beacon');
  await p.close({ runBeforeUnload: true });
  p = await newPage(ctx);
  // через 30 хв: сайт сам закриває контрольну
  await p.goto(SITE + '#/');
  await p.evaluate(() => { const a = window.Pravopys.game.activeQuiz(); a.lastAt -= 31 * 60 * 1000; window.Pravopys.store.set('activeQuiz', a); });
  const n2 = posts.length;
  await p.reload(); await p.waitForTimeout(1500);
  const sw = posts.slice(n2).find(x => x.get(E('name')) === 'Коваль Денис');
  ok('через 30 хв незавершену закрито й надіслано, оцінка за § 6', !!sw && sw.get(E('status')) === 'unfinished' && +sw.get(E('score')) >= 1 && !(await active(p)),
    sw ? sw.get(E('score')) : 'none');
  // «←» → підтвердження → «Вийти й надіслати»
  await startTest(p, 'q-same', 'Мельник Яна');
  await answerN(p, 2);
  await p.click('.play-bar .back');
  ok('«←» питає «Вийти? Контрольну буде надіслано як є»', /Контрольну буде надіслано як є/.test(await p.textContent('#quit')));
  await p.click('#quit-stay');
  ok('«Продовжити» лишає в контрольній', !(await p.$('#quit')) && /3 \/ 12/.test(await p.textContent('.play-count')));
  await p.click('.play-bar .back'); await p.click('#quit-go'); await p.waitForSelector('.cert'); await p.waitForTimeout(500);
  const q = lastPost('Мельник Яна');
  ok('«Вийти й надіслати»: результат «не завершено» надіслано', /не завершено/.test(await p.textContent('.cert')) && !!q && q.get(E('status')) === 'unfinished' && q.get(E('words')).split(';').length === 2);
  // офлайн
  await startTest(p, 'q-same', 'Офлайн Тарас');
  await ctx.setOffline(true);
  await answerN(p, 12); await p.waitForSelector('.cert');
  ok('без мережі запис чекає в черзі', !lastPost('Офлайн Тарас') && /інтернет/.test(await p.textContent('#send-status')));
  await ctx.setOffline(false); await p.evaluate(() => window.dispatchEvent(new Event('online'))); await p.waitForTimeout(1000);
  ok('мережа повернулась — запис надіслано', !!lastPost('Офлайн Тарас') && lastPost('Офлайн Тарас').get(E('status')) === 'completed');

  /* ---------- кабінет: злиття, стан, виходи, конструктор ---------- */
  const t = await newPage(ctx);
  await t.goto(SITE + '#/teacher'); await t.click('#t-login');
  await t.waitForSelector('.tabs', { timeout: 10000 });
  await t.click('[data-tab=results]');
  await t.waitForSelector('.res-table tbody tr', { timeout: 10000 });
  await t.click('[data-attempts=all]');
  const rows = await t.$$eval('.res-table tbody tr', xs => xs.map(x => x.textContent.replace(/\s+/g, ' ')));
  const ira = rows.filter(x => /Бондар/.test(x)), den = rows.filter(x => /Коваль/.test(x));
  ok('кілька записів однієї спроби → один рядок, перевага завершеному', ira.length === 1 && /\b10\b/.test(ira[0]) && !/не завершено/.test(ira[0]) && /виходів: 2/.test(ira[0]), ira.join(' | '));
  ok('незавершена: «не завершено (4 з 12)» і виходи', den.length === 1 && /не завершено \(4 з 12\)/.test(den[0]) && /виходів: 1/.test(den[0]), den.join(' | '));

  await t.click('[data-tab=tests]');
  await t.click('text=Нова контрольна');
  // Процес § 9.5: «легше» — лише «Обери правильно»; набір блоку — до 3 × 12 кандидатів (у темі 20).
  await t.check('input[name=b-level][value=easy]');
  await t.click('#b-next1');
  await t.waitForSelector('.bblock');
  const checked = await t.$$eval('.bw', xs => xs.length);
  ok('пропозиція: один блок «Обери правильно» × 12 з набором 20 слів', (await t.$$('.bblock')).length === 1 &&
    await t.inputValue('[data-bcount="0"]') === '12' && checked === 20, String(checked));
  for (let i = 0; i < 8; i++) await t.click('[data-bdel] >> nth=0');
  ok('набір 12 із 12 — ще готово', !(await t.isDisabled('#b-next2')));
  await t.click('[data-bdel] >> nth=0');
  ok('набір 11 < 12 — «замало перевірених слів: 11 із 12», [Далі] вимкнено', /замало перевірених слів: 11 із 12/.test(await t.textContent('.builder')) && await t.isDisabled('#b-next2'));
  await t.click('[data-bpick="0"]');
  await t.click('[data-badd] >> nth=0'); await t.click('[data-badd] >> nth=0');
  await t.click('#b-next2');
  await t.click('#b-save');
  await t.waitForSelector('.test-list', { timeout: 10000 }); await t.waitForTimeout(300);
  const row = SHEET.tests[SHEET.tests.length - 1];
  const H = SHEET.tests[0];
  ok('збережено перелік 13 слів і кількість 12', row[H.indexOf('wordIds')].split(';').length === 13 && row[H.indexOf('size')] === '12', JSON.stringify(row));
  ok('у списку контрольних «з 13 вибраних, у кожного свої»', /12 слів з 13 вибраних, у кожного свої/.test(await t.textContent('.test-list')));

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
})();
