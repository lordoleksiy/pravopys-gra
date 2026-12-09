// Запуск: node tools/e2e-ai-topic.js (потрібен playwright і Chromium).
// Етап 6 «Нова тема з ШІ» (ТЗ § 9.7, критерій 21 § 14): генерація теми «Велика буква», попередній перегляд,
// підтвердження правил, запис трьох листів одним запитом, тема на головній і в усіх жанрах (§ 4.1);
// «Впиши літеру» розрізняє регістр. Google, LanguageTool і OpenRouter замоковано в памʼяті.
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
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example']]
};
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform'], ['entry.name', 'entry.1'], ['entry.score', 'entry.2']];

// Відповідь «ШІ»: 14 слів з великою/малою буквою, одне — з механікою «разом/окремо» (має бути відхилене).
const CAP = [['Тарас', 'r1', '👦'], ['Оксана', 'r1', '👧'], ['Богдан', 'r1', ''], ['Марія', 'r1', ''], ['Олена', 'r1', ''],
  ['Дніпро', 'r2', '🏞️'], ['Карпати', 'r2', '⛰️'], ['Львів', 'r2', '🏙️'], ['Харків', 'r2', ''], ['Одеса', 'r2', '⚓'],
  ['Україна', 'r2', '🇺🇦'], ['Київ', 'r2', '']];
const LOW = [['сонце', 'r3', '☀️'], ['місяць', 'r3', '🌙']];
const AI_WORDS = CAP.map(([f, r, e]) => ({ full: f, display: '_' + f.slice(1), answer: f[0], options: [f[0], f[0].toLowerCase()], rule: r, paragraph: '§ 49', isException: false, emoji: e, explanation: 'Власну назву пишемо з великої букви.' }))
  .concat(LOW.map(([f, r, e]) => ({ full: f, display: '_' + f.slice(1), answer: f[0], options: [f[0].toUpperCase(), f[0]], rule: r, paragraph: '§ 49', isException: true, emoji: e, explanation: 'Назви небесних тіл у звичайному значенні пишемо з малої.' })))
  .concat([{ full: 'не знаю', display: 'не_знаю', answer: ' ', options: [' ', '—'], rule: 'r1', paragraph: '§ 49', explanation: 'окремо' }]);
// «Словник»: відомі всі правильні форми і, як у справжнього LanguageTool, «київ».
const KNOWN = new Set(CAP.map(c => c[0]).concat(LOW.map(c => c[0]), ['київ']));
let batchCalls = 0, aiBody = null, aiCalls = 0;

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 360, height: 800 } });
  await ctx.route(SITE + '**', r => { let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    const f = path.join(REPO, decodeURIComponent(p)); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }); });
  await ctx.route('https://accounts.google.com/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google={accounts:{oauth2:{initTokenClient:function(c){return{requestAccessToken:function(){c.callback({access_token:"NEW",expires_in:3600})}}},hasGrantedAllScopes:function(){return true},revoke:function(t,cb){cb()}}}}' }));
  await ctx.route('https://www.googleapis.com/**', r => {
    const u = decodeURIComponent(r.request().url());
    if (/\/about/.test(u)) return r.fulfill({ json: { user: { displayName: 'Вчитель', emailAddress: 'teacher@example.com' } } });
    const role = /value='(folder|content|results)'/.exec(u);
    const files = { folder: [{ id: 'FOLD' }], content: [{ id: SID, appProperties: { filled: '1' } }], results: [{ id: 'FORM1' }] };
    return r.fulfill({ json: { files: role ? files[role[1]] : [] } });
  });
  await ctx.route('https://sheets.googleapis.com/**', r => {
    const req = r.request(), u = decodeURIComponent(req.url()), m = req.method();
    if (/settings!A1:B60/.test(u)) return r.fulfill({ json: { values: settings } });
    let mm;
    if (m === 'GET' && (mm = /values\/(\w+)!A1:AZ5000/.exec(u))) return r.fulfill({ json: { values: SHEET[mm[1]] || [] } });
    if (m === 'POST' && /values:batchUpdate/.test(u)) {
      batchCalls++;
      JSON.parse(req.postData()).data.forEach(d => {
        const [, tab, row] = /^(\w+)!A(\d+)$/.exec(d.range);
        d.values.forEach((v, i) => { SHEET[tab][+row - 1 + i] = v; });
      });
    }
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => r.fulfill({ json: { responses: [] } }));
  await ctx.route('https://docs.google.com/**', r => {
    const k = (/sheet=([a-zA-Z]+)/.exec(r.request().url()) || [])[1];
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: k === 'settings' ? csv(settings) : csv(SHEET[k] || [['id']]) });
  });
  await ctx.route('https://api.languagetool.org/**', r => {
    const text = new URLSearchParams(r.request().postData()).get('text'); let pos = 0; const matches = [];
    text.split('\n\n').forEach(f => { if (!KNOWN.has(f)) matches.push({ offset: pos, length: f.length, rule: { issueType: 'misspelling' } }); pos += f.length + 2; });
    r.fulfill({ json: { matches }, headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route('https://openrouter.ai/**', r => {
    aiBody = JSON.parse(r.request().postData()); aiCalls++;
    // Перша відповідь — як у моделі, що витратила ліміт на міркування: content порожній.
    if (aiCalls === 1) return r.fulfill({ json: { choices: [{ message: { content: null }, finish_reason: 'length' }] }, headers: { 'access-control-allow-origin': '*' } });
    const content = JSON.stringify({
      topic: { title: 'Велика буква', color: 'violet', paragraphs: '§ 49–50' },
      rules: [
        { key: 'r1', title: 'Імена людей', text: 'Імена людей пишемо з великої букви.', examples: ['Тарас', 'Оксана'], paragraph: '§ 49' },
        { key: 'r2', title: 'Географічні назви', text: 'Назви міст, річок і гір пишемо з великої букви.', examples: ['Київ', 'Дніпро'], paragraph: '§ 50' },
        { key: 'r3', title: 'Звичайні слова', text: 'Сонце й місяць у звичайному значенні пишемо з малої.', examples: ['сонце'], paragraph: '§ 49' }
      ],
      words: AI_WORDS
    });
    r.fulfill({ json: { choices: [{ message: { content } }] }, headers: { 'access-control-allow-origin': '*' } });
  });

  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(SITE + '#/teacher'); await page.click('#t-login');
  await page.waitForSelector('.tabs', { timeout: 10000 });
  await page.click('[data-tab=words]'); await page.click('#w-ai-topic');
  await page.fill('#ai-key', 'sk-or-v1-testkey-0123456789');
  await page.click('#ai-go');
  ok('без назви теми — підказка', /Введіть назву теми/.test(await page.textContent('.t-msg')));
  await page.fill('#ai-title', 'Велика буква');
  const t0 = Date.now();
  await page.click('#ai-go');
  await page.waitForSelector('#ai-save-topic', { timeout: 30000 });
  ok('порожня відповідь ШІ — автоматичний повтор', aiCalls === 2, 'calls=' + aiCalls);
  ok('запит без міркувань і з лімітом', aiBody.reasoning && aiBody.reasoning.exclude === true && aiBody.max_tokens >= 8000);
  ok('промпт описує механіку жанрів і відмову', /Знайди помилку/.test(aiBody.messages[0].content) && /reject/.test(aiBody.messages[0].content));
  const items = await page.$$eval('[data-ai-item]', xs => xs.map(x => [x.closest('li').querySelector('.pick-word').textContent, x.checked, x.disabled, x.closest('li').querySelector('.word-note').textContent]));
  ok('15 пропозицій', items.length === 15, items.length);
  const bad = items.find(i => /не знаю|незнаю/.test(i[0]));
  ok('«разом/окремо» відхилено (не додається)', bad && bad[2] && !bad[1], JSON.stringify(bad));
  const kyiv = items.find(i => i[0] === 'Київ');
  ok('«Київ» на ручну перевірку (словник знає «київ»)', kyiv && !kyiv[1] && !kyiv[2], JSON.stringify(kyiv));
  const checked = items.filter(i => i[1]).length;
  ok('≥ 60 % слів пройшли автоперевірку', checked / 15 >= 0.6, checked + ' з 15');
  ok('регістр розрізняється словником (Тарас ✓)', items.find(i => i[0] === 'Тарас')[1]);
  ok('правила з позначкою перевірити §', /Перевірте кожне правило/.test(await page.textContent('#app')) && (await page.$$('.issues li')).length === 3);
  ok('без підтвердження правил зберегти не можна', await page.$eval('#ai-save-topic', x => x.disabled));
  await page.check('#ai-rules-ok');
  await page.click('#ai-save-topic');
  await page.waitForFunction(() => /додана/.test((document.querySelector('.t-note') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
  const note = await page.textContent('.t-note').catch(() => '');
  ok('тема збережена', /Тема «Велика буква» додана: 13 слів, правил: 3/.test(note), note);
  ok('≤ 2 хв від генерації до збереження', Date.now() - t0 < 120000, Math.round((Date.now() - t0) / 1000) + ' с');
  ok('три листи одним запитом', batchCalls === 1 && SHEET.topics.length === 2 && SHEET.rules.length === 4 && SHEET.words.length === 14,
    'batch=' + batchCalls + ' topics=' + (SHEET.topics.length - 1) + ' rules=' + (SHEET.rules.length - 1) + ' words=' + (SHEET.words.length - 1));
  const tid = SHEET.topics[1][0];
  ok('слова повʼязані з новими правилами', SHEET.words.slice(1).every(w => SHEET.rules.some(r => r[0] === w[6])));
  ok('нотатка про «Правильно» для контрольної', /позначте «Правильно» ще/.test(note) || /13/.test(note), note);

  // Учень: тема на головній і в кожному жанрі.
  await page.goto(SITE + '#/'); await page.waitForSelector('.tile');
  ok('тема на головній', /Велика буква/.test(await page.textContent('#app')));
  const curWord = () => page.evaluate(() => {
    const lab = document.getElementById('word').getAttribute('aria-label').replace('Слово з пропуском: ', '');
    const [a, c] = lab.split(' … ');
    return window.Pravopys.content.state.data.words.find(w => w.display === a + '_' + c);
  });
  const nextQ = async () => { await page.click('#next'); await page.waitForSelector('.btn-answer:not([disabled]), #type-input:not([disabled]), .result-actions', { timeout: 5000 }); };
  for (const g of ['choose', 'spot', 'speed']) {
    await page.goto(SITE + '#/play/training/' + tid + '/' + g);
    await page.waitForSelector('.btn-answer:not([disabled])', { timeout: 5000 }).catch(() => {});
    let n = 0;
    for (; n < 5 && await page.$('.btn-answer:not([disabled])'); n++) { await page.click('.btn-answer:not([disabled]) >> nth=0'); if (g !== 'speed') await nextQ(); else await page.waitForTimeout(1300); }
    ok('жанр ' + g + ' грається на новій темі', n === 5, 'відповідей ' + n);
  }
  await page.goto(SITE + '#/play/training/' + tid + '/type');
  await page.waitForSelector('#type-input', { timeout: 5000 });
  let lowerWrong = 0, rightOk = 0;
  for (let i = 0; i < 6; i++) {
    const w = await curWord();
    const typed = i % 2 ? w.answer : (w.answer === w.answer.toUpperCase() ? w.answer.toLowerCase() : w.answer.toUpperCase());
    await page.fill('#type-input', typed); await page.press('#type-input', 'Enter');
    await page.waitForSelector('.panel-show');
    const good = await page.$('.panel-ok');
    if (i % 2 && good) rightOk++;
    if (!(i % 2) && !good) lowerWrong++;
    await nextQ();
    if (await page.$('.result-actions')) break;
  }
  ok('«Впиши літеру»: правильний регістр — ✓', rightOk === 3, rightOk);
  ok('«Впиши літеру»: інший регістр — помилка', lowerWrong === 3, lowerWrong);
  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(r => console.log(r.join('  ')));
  console.log(res.filter(r => r[0] === 'FAIL').length + ' fail / ' + res.length);
})();
