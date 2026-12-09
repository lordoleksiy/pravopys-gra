// Запуск: node tools/e2e-teacher.js (потрібен playwright і Chromium).
// Кабінет: збережений вхід після перезавантаження, ШІ-генерація (OpenRouter), додавання в Таблицю. Усе зовнішнє замокано.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const WORDS_HDR = ['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example'];
let words = [WORDS_HDR];
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'], ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform'], ['entry.name', 'entry.1'], ['entry.score', 'entry.2']];
const RIGHT = new Set(['вʼязка', 'мʼясо', 'бʼю', 'святий']);
let aiCalls = 0, aiBody = null;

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
    const files = { folder: [{ id: 'FOLD' }], content: [{ id: SID, appProperties: { filled: '1' } }, { id: 'OLD', appProperties: { filled: '1' } }], results: [{ id: 'FORM1' }] };
    return r.fulfill({ json: { files: role ? files[role[1]] : [] } });
  });
  await ctx.route('https://sheets.googleapis.com/**', async r => {
    const req = r.request(), u = decodeURIComponent(req.url());
    if (/settings!A1:B60/.test(u)) return r.fulfill({ json: { values: settings } });
    if (req.method() === 'GET' && /words!A1/.test(u)) return r.fulfill({ json: { values: words } });
    if (req.method() === 'PUT' && /words!A1\b/.test(u)) { words[0] = JSON.parse(req.postData()).values[0]; return r.fulfill({ json: {} }); } // новий стовпець (emoji)
    if (req.method() === 'PUT' && /words!A/.test(u)) { const body = JSON.parse(req.postData()); words = words.concat(body.values); return r.fulfill({ json: {} }); }
    if (req.method() === 'GET' && /values\/(\w+)!A1/.test(u)) return r.fulfill({ json: { values: [] } });
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => r.fulfill({ json: { responses: [] } }));
  await ctx.route('https://docs.google.com/**', r => {
    const m = /sheet=([a-z]+)/.exec(r.request().url()); const k = m && m[1];
    const body = k === 'words' ? csv(words) : k === 'settings' ? csv(settings) : k === 'tests' ? csv([['id', 'wordIds']]) : csv([['id', 'title', 'topic', 'text']]);
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body });
  });
  await ctx.route('https://api.languagetool.org/**', r => {
    const text = new URLSearchParams(r.request().postData()).get('text'); let pos = 0; const matches = [];
    text.split('\n\n').forEach(f => { if (!RIGHT.has(f)) matches.push({ offset: pos, length: f.length, rule: { issueType: 'misspelling' } }); pos += f.length + 2; });
    r.fulfill({ json: { matches }, headers: { 'access-control-allow-origin': '*' } });
  });
  await ctx.route('https://openrouter.ai/**', r => {
    aiCalls++; aiBody = JSON.parse(r.request().postData());
    if (r.request().headers().authorization !== 'Bearer sk-or-v1-testkey-0123456789') return r.fulfill({ status: 401, json: { error: { message: 'bad key' } } });
    const content = '```json\n' + JSON.stringify({ words: [
      { full: "в'язка", display: 'в_язка', answer: "'", ruleId: 'apostrophe-labial', paragraph: '§ 7', isException: false, explanation: 'Після губного в перед я пишемо апостроф.' },
      { full: 'мʼясо', display: 'м_ясо', answer: 'ʼ', paragraph: '§ 7', isException: false, explanation: 'Після губного м перед я.' },
      { full: 'бʼю', display: 'б_ю', answer: 'ʼ', paragraph: '§ 7', explanation: 'дубль вбудованого' },
      { full: 'святий', display: 'св_ятий', answer: '—', paragraph: '§ 7', isException: true, explanation: 'Перед в іде приголосний с — апостроф не пишемо.' },
      { full: 'зламане', display: 'злам_ане', answer: 'x', paragraph: '§ 7', explanation: 'некоректне' }
    ] }) + '\n```';
    r.fulfill({ json: { choices: [{ message: { content } }] }, headers: { 'access-control-allow-origin': '*' } });
  });

  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(SITE + '#/teacher'); await page.click('#t-login');
  await page.waitForSelector('.tabs', { timeout: 10000 });
  const txt = await page.textContent('#app');
  ok('вхід → кабінет', true);
  ok('немає напису «Знайдено 2 Таблиці»', !/Знайдено 2/.test(txt));
  const saved = await page.evaluate(() => localStorage.getItem('pravopys.teacher.auth') || Object.keys(localStorage).filter(k => /auth/.test(k)).map(k => localStorage.getItem(k))[0]);
  ok('токен і акаунт збережено', /NEW/.test(saved) && /teacher@example.com/.test(saved), saved);
  await page.reload(); await page.waitForSelector('.tabs', { timeout: 10000 }).catch(() => {});
  ok('після перезавантаження вхід не потрібен', !!(await page.$('.tabs')) && !(await page.$('#t-login')));

  await page.click('[data-tab=words]'); await page.click('#w-ai');
  await page.fill('#ai-key', 'sk-or-v1-wrongkey-0000000000'); await page.click('#ai-go');
  await page.waitForSelector('.t-msg', { timeout: 10000 });
  ok('неправильний ключ — зрозуміла помилка', /не прийняв ключ/.test(await page.textContent('.t-msg')), await page.textContent('.t-msg'));
  // змінити ключ у Налаштуваннях
  await page.click('#ai-cancel'); await page.click('[data-tab=settings]');
  ok('ключ показано замаскованим', /sk-or-v1…0000/.test(await page.textContent('#ai-set')));
  await page.fill('#ai-set input[name=key]', 'sk-or-v1-testkey-0123456789'); await page.click('#ai-set button[type=submit]');
  await page.click('[data-tab=words]'); await page.click('#w-ai');
  ok('з ключем поле ключа не показується', !(await page.$('#ai-key')));
  await page.click('#ai-go');
  await page.waitForSelector('#ai-save', { timeout: 20000 });
  const items = await page.$$eval('[data-ai-item]', xs => xs.map(x => [x.closest('li').querySelector('.pick-word').textContent, x.checked, x.disabled]));
  ok('дубль «бʼю» відкинуто, 4 пропозиції', items.length === 4 && !items.some(i => i[0] === 'бʼю'), JSON.stringify(items));
  ok("апостроф ' замінено на ʼ", items.some(i => i[0] === 'вʼязка'));
  ok('перевірені позначено, некоректне вимкнено', items.filter(i => i[1]).length === 3 && items.some(i => i[2]), JSON.stringify(items));
  ok('модель за замовчуванням', aiBody.model === 'anthropic/claude-sonnet-5.5', aiBody.model);
  await page.click('#ai-save');
  await page.waitForSelector('.t-note', { timeout: 20000 });
  await page.waitForFunction(() => /Додано/.test(document.querySelector('.t-note').textContent), null, { timeout: 20000 }).catch(() => {});
  ok('додано в Таблицю одним записом', words.length === 4 && /Додано слів: 3/.test(await page.textContent('.t-note')), 'rows=' + (words.length - 1) + ' ' + await page.textContent('.t-note'));
  const ac = words[0].indexOf('autoCheck');
  ok('рядки мають autoCheck ok', words.slice(1).every(r => r[ac] === 'ok'), JSON.stringify(words.slice(1).map(r => [r[5], r[ac]])));
  ok('стовпець emoji дописано в заголовок', words[0].includes('emoji'), words[0].join(','));
  await page.click('[data-tab=settings]');
  page.once('dialog', d => d.accept());
  await page.click('section:last-of-type #t-logout');
  await page.waitForSelector('#t-login', { timeout: 5000 });
  ok('після виходу збережений вхід стерто', !(await page.evaluate(() => Object.keys(localStorage).some(k => /teacher\.auth/.test(k)))));
  ok('без помилок у консолі', !errs.filter(e => !/401/.test(e)).length, errs.join(' | '));
  await b.close();
  res.forEach(r => console.log(r.join('  '))); console.log(res.filter(r => r[0] === 'FAIL').length + ' fail / ' + res.length, 'aiCalls=' + aiCalls);
})();
