// Запуск: node tools/e2e-teacher-3.js (потрібен playwright і Chromium).
// Етап 3, кабінет: емоджі слова (пропозиції ШІ, «Без картинки», форма «Додати слово»),
// видалення слова, вибраних слів, теми з контрольними, контрольної (ТЗ § 5.8, § 9.8).
// Google Sheets замокано Таблицею в памʼяті; OpenRouter і LanguageTool — теж.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

const W = ['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example'];
const word = (id, topic, display, options, answer, full, emoji) =>
  [id, topic, display, options, answer, full, '', '§ 7', 'FALSE', 'Пояснення.', emoji || '', 'ok', '', 'FALSE', '', 'FALSE'];
const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example'], ['t-own1', 'Велика буква', 'violet', '', '10', '§ 49', 'FALSE']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example'], ['r-own1', 't-own1', 'Імена', 'Імена з великої.', 'Оксана', '§ 49', 'FALSE']],
  words: [W,
    word('w-a', 't-own1', '_ксана', 'О | о', 'О', 'Оксана'),
    word('w-b', 't-own1', '_арас', 'Т | т', 'Т', 'Тарас'),
    word('w-c', 'apostrophe', 'м_ясо', 'ʼ | — | ь', 'ʼ', 'мʼясо', '🥩'),
    word('w-d', 'apostrophe', 'в_язка', 'ʼ | — | ь', 'ʼ', 'вʼязка'),
    word('w-e', 'apostrophe', 'п_ятниця', 'ʼ | — | ь', 'ʼ', 'пʼятниця'),
    word('w-f', 'apostrophe', 'м_яч', 'ʼ | — | ь', 'ʼ', 'мʼяч', '⚽')],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'className', 'createdAt', 'example'],
    ['q-1', 'Велика буква, 09.12', 't-own1', '', '2', '', '2026-12-09', 'FALSE'],
    ['q-2', 'Мої слова', 'apostrophe', 'apostrophe-001;w-c;w-d', '3', '', '2026-12-09', 'FALSE'],
    ['q-3', 'Апостроф, 09.12', 'apostrophe', '', '12', '', '2026-12-09', 'FALSE']]
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'], ['entry.name', 'entry.1'], ['entry.score', 'entry.2']];
let batchCalls = 0;
const col = (tab, f) => SHEET[tab][0].indexOf(f);
const ids = tab => SHEET[tab].slice(1).map(r => r[0]);
const cell = (tab, id, f) => { const r = SHEET[tab].find(x => x[0] === id); return r ? r[col(tab, f)] : undefined; };

function writeRange(range, values) {
  const m = /^'?([^'!]+)'?!A(\d+)/.exec(range);
  const tab = m[1], row = +m[2] - 1;
  values.forEach((v, i) => { SHEET[tab][row + i] = v.slice(); });
}

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 360, height: 800 } });
  await ctx.addInitScript(() => {
    if (!localStorage.getItem('pravopys.ai.key')) localStorage.setItem('pravopys.ai.key', JSON.stringify('sk-or-v1-testkey-0123456789'));
  });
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
  await ctx.route('https://sheets.googleapis.com/**', async r => {
    const req = r.request(), u = decodeURIComponent(req.url()), m = req.method();
    if (/settings!A1:B60/.test(u)) return r.fulfill({ json: { values: settings } });
    if (m === 'GET' && /\?fields=sheets/.test(u)) {
      return r.fulfill({ json: { sheets: Object.keys(GID).map(t => ({ properties: { sheetId: GID[t], title: t, index: GID[t] } })) } });
    }
    let mm;
    if (m === 'GET' && (mm = /values\/(\w+)!A1:AZ5000/.exec(u))) return r.fulfill({ json: { values: SHEET[mm[1]] || [] } });
    if (m === 'PUT' && (mm = /values\/([^?]+)\?/.exec(u))) { writeRange(mm[1], JSON.parse(req.postData()).values); return r.fulfill({ json: {} }); }
    if (m === 'POST' && /values:batchUpdate/.test(u)) { JSON.parse(req.postData()).data.forEach(d => writeRange(d.range, d.values)); return r.fulfill({ json: {} }); }
    if (m === 'POST' && /:batchUpdate/.test(u)) {
      batchCalls++;
      const byTab = {};
      JSON.parse(req.postData()).requests.forEach(q => {
        if (!q.deleteDimension) return;
        const rg = q.deleteDimension.range, tab = Object.keys(GID).find(t => GID[t] === rg.sheetId);
        (byTab[tab] = byTab[tab] || []).push(rg.startIndex);
      });
      Object.keys(byTab).forEach(t => byTab[t].sort((a, b) => b - a).forEach(ix => SHEET[t].splice(ix, 1)));
      return r.fulfill({ json: {} });
    }
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => r.fulfill({ json: { responses: [] } }));
  await ctx.route('https://docs.google.com/**', r => {
    const k = (/sheet=([a-zA-Z]+)/.exec(r.request().url()) || [])[1];
    const body = k === 'settings' ? csv(settings) : csv(SHEET[k] || [['id']]);
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body });
  });
  await ctx.route('https://api.languagetool.org/**', r => r.fulfill({ json: { matches: [] }, headers: { 'access-control-allow-origin': '*' } }));
  let emojiPrompt = '';
  await ctx.route('https://openrouter.ai/**', r => {
    emojiPrompt = JSON.parse(r.request().postData()).messages[0].content;
    r.fulfill({ json: { choices: [{ message: { content: '{"emoji":["🍖","🥩","🍗","abc","🍖"]}' } }] }, headers: { 'access-control-allow-origin': '*' } });
  });

  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('dialog', d => d.accept());
  const note = async re => {
    await page.waitForFunction(r => { const n = document.querySelector('.t-note'); return n && new RegExp(r).test(n.textContent); }, re.source, { timeout: 15000 }).catch(() => {});
    return page.$eval('.t-note', n => n.textContent).catch(() => '');
  };

  await page.goto(SITE + '#/teacher'); await page.click('#t-login');
  await page.waitForSelector('.tabs', { timeout: 10000 });
  await page.click('[data-tab=words]');
  await page.waitForSelector('[data-emoji-word="w-c"]');
  ok('емоджі слова показано в списку', (await page.textContent('[data-emoji-word="w-c"]')).includes('🥩'));
  ok('у вбудованих тем немає кнопки «Видалити тему»', !(await page.$('[data-del-topic="apostrophe"]')) && !!(await page.$('[data-del-topic="t-own1"]')));

  // емоджі: пропозиції ШІ → вибір
  await page.click('[data-emoji-word="w-c"]');
  await page.waitForSelector('[data-ep-emoji="🍖"]', { timeout: 10000 });
  const opts = await page.$$eval('[data-ep-emoji]', xs => xs.map(x => x.getAttribute('data-ep-emoji')).filter(Boolean));
  ok('ШІ пропонує емоджі, сміття й дублі відкинуто', opts.join(' ') === '🍖 🥩 🍗', opts.join(' '));
  ok('у ШІ йде лише слово', /«мʼясо»/.test(emojiPrompt) && !/Вчитель|teacher@/.test(emojiPrompt));
  await page.click('[data-ep-emoji="🍖"]');
  let n = await note(/Емоджі/);
  ok('емоджі змінено в Таблиці', cell('words', 'w-c', 'emoji') === '🍖' && (await page.textContent('[data-emoji-word="w-c"]')).includes('🍖'), n);
  // «Без картинки»
  await page.click('[data-emoji-word="w-f"]');
  await page.waitForSelector('[data-ep-emoji=""]');
  await page.click('[data-ep-emoji=""]');
  n = await note(/без картинки/);
  ok('«Без картинки» очищає емоджі', cell('words', 'w-f', 'emoji') === '', n);
  // своє емоджі
  await page.click('[data-emoji-word="w-e"]');
  await page.waitForSelector('#ep-own');
  await page.fill('#ep-own', '📅'); await page.press('#ep-own', 'Tab');
  n = await note(/📅/);
  ok('своє емоджі зберігається', cell('words', 'w-e', 'emoji') === '📅', n);

  // учень бачить нове емоджі після перезавантаження
  const student = await ctx.newPage();
  await student.goto(SITE + '#/c/' + SID);
  await student.waitForFunction(() => window.Pravopys.content.state.source === 'sheet', null, { timeout: 10000 }).catch(() => {});
  const se = await student.evaluate(() => { const w = window.Pravopys.content.word('w-c'); return w && w.emoji; });
  ok('учень бачить нове емоджі після перезавантаження', se === '🍖', se);
  await student.close();

  // видалити одне слово → прибрано з контрольної q-2
  await page.click('[data-del-word="w-d"]');
  n = await note(/Видалено слів: 1/);
  ok('видалення слова', !ids('words').includes('w-d') && cell('tests', 'q-2', 'wordIds') === 'apostrophe-001;w-c' && cell('tests', 'q-2', 'size') === '2', n + ' ' + cell('tests', 'q-2', 'wordIds'));

  // видалити вибрані одним запитом
  const before = batchCalls;
  await page.check('[data-sel-word="w-e"]'); await page.check('[data-sel-word="w-f"]');
  ok('лічильник вибраних', /Видалити вибрані \(2\)/.test(await page.textContent('#w-del-sel')));
  await page.click('#w-del-sel');
  n = await note(/Видалено слів: 2/);
  ok('видалення вибраних одним запитом', !ids('words').includes('w-e') && !ids('words').includes('w-f') && batchCalls - before === 1, n + ' calls=' + (batchCalls - before));

  // тема з контрольною
  await page.click('[data-del-topic="t-own1"]');
  await page.waitForSelector('.del-confirm');
  const conf = await page.textContent('.del-confirm');
  ok('підтвердження теми: кількість і список контрольних', /правил: 1, слів: 2/.test(conf) && /Велика буква, 09\.12/.test(conf) && /Видалити й контрольні/.test(conf), conf.replace(/\s+/g, ' ').slice(0, 200));
  await page.click('#dt-no');
  ok('«Скасувати» нічого не видаляє', ids('topics').includes('t-own1') && !(await page.$('.del-confirm')));
  await page.click('[data-del-topic="t-own1"]'); await page.click('#dt-yes');
  n = await note(/видалено/);
  ok('тема видалена з правилами, словами й контрольною', !ids('topics').includes('t-own1') && !ids('rules').includes('r-own1') &&
    !ids('words').includes('w-a') && !ids('words').includes('w-b') && !ids('tests').includes('q-1') && ids('tests').includes('q-2'), n);

  // контрольна
  await page.click('[data-tab=tests]');
  await page.click('[data-del-test="q-3"]');
  n = await note(/видалено/);
  ok('видалення контрольної', !ids('tests').includes('q-3') && !(await page.$('[data-del-test="q-3"]')), n);

  // форма «Додати слово» з емоджі
  await page.click('[data-tab=words]'); await page.click('#w-add');
  await page.fill('#wf-full', 'бʼюро'); await page.press('#wf-full', 'Enter');
  await page.waitForSelector('[data-char="1"]'); await page.click('[data-char="1"]');
  await page.click('#wfe-ai'); await page.waitForSelector('[data-wfe-emoji="🍗"]', { timeout: 10000 });
  await page.click('[data-wfe-emoji="🍗"]');
  ok('форма показує вибране емоджі', (await page.textContent('.word-form legend')).includes('🍗'));
  await page.click('#wf-save');
  n = await note(/збережено/);
  const added = SHEET.words.slice(1).find(r => r[col('words', 'full')] === 'бʼюро');
  ok('«Додати слово» записує емоджі', !!added && added[col('words', 'emoji')] === '🍗', n);

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(r => console.log(r.join('  '))); console.log(res.filter(r => r[0] === 'FAIL').length + ' fail / ' + res.length);
})();
