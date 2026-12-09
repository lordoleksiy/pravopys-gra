// Запуск: node tools/e2e-teacher-5.js (потрібен playwright і Chromium).
// Етап «Результати для вчителя»: «Помилки класу», «Скопіювати оцінки», перша / усі спроби,
// групування імен, фільтри, тихе додавання поля «Слова контрольної» у стару Форму,
// підсумкова контрольна з кількох тем (порівну слів з кожної теми, поле words у Формі).
// Google Sheets / Forms / Drive замоковано в памʼяті.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example']],
  words: [['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example']],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example'],
    ['q-fix', 'Три слова', 'apostrophe', 'apostrophe-001;apostrophe-002;apostrophe-003', '3', '', '5-А', '2026-12-09', 'FALSE'],
    ['q-all', 'Підсумкова', 'apostrophe;soft-sign;simplification;doubling', '', '12', '', '', '2026-12-09', 'FALSE']]
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
// Стара Форма: без поля «Слова контрольної».
const KEYS = ['name', 'className', 'topic', 'quiz', 'mode', 'attempt', 'score', 'correct', 'total', 'mistakes', 'check', 'version'];
const items = KEYS.map((k, i) => ({ title: k, description: 'Поле гри: ' + k, questionItem: { question: { questionId: (i + 1).toString(16) } } }));
let settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform']].concat(KEYS.map((k, i) => ['entry.' + k, 'entry.' + (i + 1)]));
const ans = o => { const a = {}; KEYS.concat(['words']).forEach((k, i) => { if (o[k] != null) a[(i + 1).toString(16)] = { textAnswers: { answers: [{ value: String(o[k]) }] } }; }); return a; };
const R = (t, o) => ({ responseId: 'r' + t, lastSubmittedTime: '2026-12-0' + t + 'T10:00:00Z', answers: ans(Object.assign({ mode: 'quiz' }, o)) });
const M = (id, full) => id + ' ' + full + ' (обрано: —)';
const RESPONSES = [
  R(1, { name: 'Іваненко Петро', className: '5-А', topic: 'apostrophe', quiz: 'q-fix', attempt: 1, score: 4, mistakes: [M('apostrophe-001', 'мʼята'), M('apostrophe-002', 'бʼю')].join('; ') }),
  R(2, { name: '  іваненко   петро ', className: '5-А', topic: 'apostrophe', quiz: 'q-fix', attempt: 2, score: 12, mistakes: '' }),
  R(3, { name: 'Абрамович Олег', className: '5-А', topic: 'apostrophe', quiz: 'q-fix', attempt: 1, score: 8, mistakes: M('apostrophe-001', 'мʼята') }),
  R(4, { name: 'Шевченко Анна', className: '5-Б', topic: 'soft-sign', quiz: '', attempt: 1, score: 10, mistakes: M('soft-sign-001', 'x'), words: 'soft-sign-001;soft-sign-002' }),
  R(5, { name: 'Тест кабінету abc', mode: 'ping', topic: 'ping', score: 12 })
];
let formPatched = 0, settingsWritten = null;
const posts = [];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 360, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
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
    if (m === 'PUT' && /settings!A1/.test(u)) { settingsWritten = JSON.parse(req.postData()).values; settings = settingsWritten; }
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => {
    const req = r.request(), u = req.url();
    if (/\/responses/.test(u)) return r.fulfill({ json: { responses: RESPONSES } });
    if (/:batchUpdate/.test(u)) {
      JSON.parse(req.postData()).requests.forEach(q => {
        if (q.createItem) { formPatched++; const it = q.createItem.item; it.questionItem.question.questionId = (items.length + 1).toString(16); items.push(it); }
      });
      return r.fulfill({ json: { form: form() } });
    }
    if (/:setPublishSettings/.test(u)) return r.fulfill({ json: {} });
    return r.fulfill({ json: form() });
  });
  function form() { return { formId: 'FORM1', responderUri: 'https://docs.google.com/forms/d/e/X/viewform', settings: { emailCollectionType: 'DO_NOT_COLLECT' }, items }; }
  await ctx.route('https://docs.google.com/**', r => {
    const u = r.request().url();
    if (/formResponse/.test(u)) { posts.push(r.request().postData()); return r.fulfill({ status: 200, body: '' }); }
    const k = (/sheet=([a-zA-Z]+)/.exec(u) || [])[1];
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: k === 'settings' ? csv(settings) : csv(SHEET[k] || [['id']]) });
  });

  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(SITE + '#/teacher'); await page.click('#t-login');
  await page.waitForSelector('.tabs', { timeout: 10000 });
  await page.click('[data-tab=results]');
  await page.waitForSelector('.res-table tbody tr', { timeout: 10000 });

  const rows = () => page.$$eval('.res-table tbody tr', xs => xs.map(x => x.textContent));
  let r = await rows();
  ok('перша спроба: імена згруповано без регістру й пробілів, тестовий запис приховано', r.length === 3 && !r.some(t => /Тест кабінету/.test(t)), r.join(' / '));
  const cm = await page.$$eval('.cm-list li', xs => xs.map(x => x.textContent.replace(/\s+/g, ' ')));
  ok('«Помилки класу»: найбільша частка зверху (мʼята 2 з 2)', /мʼята.*100 %.*2 з 2/.test(cm[0] || ''), cm.join(' | '));
  ok('«Помилки класу»: правило й §', /§ 7/.test(cm[0] || '') && cm.length === 3, cm.join(' | '));
  ok('«Помилки класу»: знаменник з поля «Слова контрольної»', cm.some(t => /1 з 1/.test(t) && /§/.test(t)), cm.join(' | '));

  await page.click('#r-copy'); await page.waitForTimeout(300);
  // Буфер обміну Windows віддає \r\n — порівнюємо з \n.
  const readClip = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  let clip = await readClip();
  ok('«Скопіювати оцінки»: за прізвищем, табуляція, імʼя охайне', clip === 'Абрамович Олег\t8\nІваненко Петро\t4\nШевченко Анна\t10', JSON.stringify(clip));

  await page.click('[data-attempts=all]');
  r = await rows();
  ok('усі спроби', r.length === 4, String(r.length));
  await page.selectOption('#f-quiz', 'q-fix');
  await page.click('#r-copy'); await page.waitForTimeout(300);
  clip = await readClip();
  ok('усі спроби + фільтр контрольної: обидві оцінки учня', clip === 'Абрамович Олег\t8\nІваненко Петро\t4\t12', JSON.stringify(clip));
  ok('підказка про кілька оцінок', /кілька оцінок/.test(await page.textContent('.tab-body')));
  const cm2 = await page.$$eval('.cm-list li', xs => xs.map(x => x.textContent.replace(/\s+/g, ' ')));
  ok('«Помилки класу» з урахуванням усіх спроб (мʼята 2 з 3)', /мʼята.*67 %.*2 з 3/.test(cm2[0] || ''), cm2.join(' | '));
  await page.selectOption('#f-quiz', '');
  await page.selectOption('#f-topic', 'soft-sign');
  r = await rows();
  ok('фільтр теми', r.length === 1 && /Шевченко/.test(r[0]), r.join(' / '));
  ok('фільтр теми звужує «Помилки класу»', (await page.$$('.cm-list li')).length === 1);

  ok('у стару Форму тихо додано поле «Слова контрольної», settings оновлено',
    formPatched === 4 && !!settingsWritten && settingsWritten.some(x => x[0] === 'entry.words' && x[1] === 'entry.13'), 'patched=' + formPatched);

  // конструктор: «Усі теми — підсумкова»
  await page.click('[data-tab=tests]');
  await page.click('text=Нова контрольна');
  await page.click('#b-alltopics');
  const on = await page.$$eval('[data-btopic]:checked', xs => xs.length);
  await page.click('#b-next1'); await page.waitForSelector('.bblock');
  const h2 = await page.textContent('.builder h2');
  ok('«Усі теми — підсумкова» вибирає всі теми й назву', on === 4 && /^Підсумкова, /.test(h2), on + ' ' + h2);

  // учень: підсумкова контрольна — порівну з кожної теми, words у Формі
  const st = await ctx.newPage();
  st.on('pageerror', e => errs.push(e.message));
  await st.goto(SITE + '#/c/' + SID + '?t=q-all');
  await st.waitForSelector('input[name=name]', { timeout: 10000 });
  await st.fill('input[name=name]', 'Учень Підсумковий'); await st.click('#start-form button[type=submit]');
  for (let i = 0; i < 40; i++) {
    await st.waitForSelector('.btn-answer:not([disabled]), .result-actions', { timeout: 5000 });
    if (await st.$('.result-actions')) break;
    await st.click('.btn-answer:not([disabled]) >> nth=0'); await st.click('#next');
  }
  const ids = await st.evaluate(() => window.Pravopys.game.last.wordIds);
  const per = {}; ids.forEach(id => { const t = id.replace(/-\d+$/, ''); per[t] = (per[t] || 0) + 1; });
  ok('підсумкова: 12 слів, по 3 з кожної з 4 тем', ids.length === 12 && Object.keys(per).length === 4 && Object.values(per).every(n => n === 3), JSON.stringify(per));
  await st.waitForTimeout(800); // результат надсилається сам після останнього слова (етап 5)
  const p = posts.map(x => new URLSearchParams(x)).find(x => x.get('entry.1') === 'Учень Підсумковий');
  ok('у Форму йде поле «Слова контрольної»', !!p && p.get('entry.13') === ids.join(';'), p ? p.get('entry.13') : 'no post');
  // теж через стару логіку вибірки: однотемна контрольна не змінилась
  const one = await st.evaluate(() => window.Pravopys.genres.sampleTopics(window.Pravopys.content.wordsOf('apostrophe'), ['apostrophe', 'doubling'], 12, 0.3).length);
  ok('sampleTopics добирає з інших тем, якщо в пулі лише одна', one === 12, String(one));

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
})();
