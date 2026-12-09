// Запуск: node tools/e2e-text.js (потрібен playwright і Chromium).
// Етап 10 «Матеріал з тексту» (ТЗ § 9.11, критерій 33 § 14): «Нова контрольна» → «З тексту» → абзац підручника
// на тему «Апостроф» → слова з орфограмами в перегляді → «Зберегти» пише їх у words тим самим форматом, що й
// слова з ШІ та з форми; контрольна грається. Для власної теми «З тексту» неактивний. Google і LanguageTool замоковано.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

const WORDS_H = ['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example', 'kind', 'data'];
const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example'], ['capital', 'Велика буква', 'violet', '', '50', '§ 49', 'FALSE']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example'], ['capital-names', 'capital', 'Імена', 'Імена пишемо з великої.', 'Тарас', '§ 49', 'FALSE']],
  words: [WORDS_H],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example', 'plan']]
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
const KEYS = ['name', 'className', 'topic', 'quiz', 'mode', 'attempt', 'score', 'correct', 'total', 'mistakes', 'check', 'version', 'words', 'status', 'leaves'];
const items = KEYS.map((k, i) => ({ title: k, description: 'Поле гри: ' + k, questionItem: { question: { questionId: (i + 1).toString(16) } } }));
const settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform']].concat(KEYS.map((k, i) => ['entry.' + k, 'entry.' + (i + 1)]));

// Абзац на тему «Апостроф», ≈ 80 слів; апостроф трьома різними символами, як буває після копіювання.
const TEXT = 'Вранці вся сімʼя зібралася на подвірʼї. Мама принесла мʼяту й пʼять яблук, а тато — свіже пірʼя для подушки. ' +
  'Над буряком кружляли бджоли, у бурʼяні цвірінькали горобці. Ми з\'їли сніданок і пішли на свято в село. ' +
  'Дорогою бачили цвяхи на старому мосту та рябу курку біля хати. Біля під’їзду стояв дідусь, який розповів про памʼять нашого роду. ' +
  '«Здоровʼя — найбільше багатство», — сказав він. Мавпячі витівки молодшого брата всіх розсмішили, а сестра обвʼязала шию теплим шарфом. ' +
  'Увечері ми гралися в мʼяча й співали пісню про рідний край, де розлягаються поля і вʼються річки.';
const EXPECT = ['сімʼя', 'подвірʼї', 'мʼяту', 'пʼять', 'пірʼя', 'буряком', 'бурʼяні', 'зʼїли', 'свято', 'цвяхи', 'рябу', 'підʼїзду',
  'памʼять', 'здоровʼя', 'мавпячі', 'обвʼязала', 'мʼяча', 'вʼються'];
// «Словник» знає не всі відмінкові форми (подвірʼї, бурʼяні) — для слів з тексту це не причина ручної перевірки.
const KNOWN = new Set(EXPECT.filter(w => w !== 'подвірʼї' && w !== 'бурʼяні'));
let ltForms = [];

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
      JSON.parse(req.postData()).data.forEach(d => { const k = /^(\w+)!A(\d+)/.exec(d.range); if (k && SHEET[k[1]]) d.values.forEach((row, i) => { SHEET[k[1]][+k[2] - 1 + i] = row; }); });
      return r.fulfill({ json: {} });
    }
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => {
    if (/\/responses/.test(r.request().url())) return r.fulfill({ json: { responses: [] } });
    return r.fulfill({ json: { formId: 'FORM1', responderUri: 'https://docs.google.com/forms/d/e/X/viewform', settings: { emailCollectionType: 'DO_NOT_COLLECT' }, items } });
  });
  await ctx.route('https://docs.google.com/**', r => {
    const u = r.request().url();
    if (/formResponse/.test(u)) return r.fulfill({ status: 200, body: '' });
    const k = (/sheet=([a-zA-Z]+)/.exec(u) || [])[1];
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body: k === 'settings' ? csv(settings) : csv(SHEET[k] || [['id']]) });
  });
  await ctx.route('https://api.languagetool.org/**', r => {
    const text = new URLSearchParams(r.request().postData()).get('text'); let pos = 0; const matches = [];
    text.split('\n\n').forEach(f => { ltForms.push(f); if (!KNOWN.has(f)) matches.push({ offset: pos, length: f.length, rule: { issueType: 'misspelling' } }); pos += f.length + 2; });
    r.fulfill({ json: { matches }, headers: { 'access-control-allow-origin': '*' } });
  });
  let aiCalls = 0;
  await ctx.route('https://openrouter.ai/**', r => { aiCalls++; r.fulfill({ status: 500, body: '' }); });

  const errs = [];
  const t = await ctx.newPage();
  t.on('pageerror', e => errs.push(e.message)); t.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await t.goto(SITE + '#/teacher'); await t.click('#t-login');
  await t.waitForSelector('.tabs', { timeout: 10000 });
  await t.click('[data-tab=tests]');
  await t.click('text=Нова контрольна');
  await t.waitForSelector('input[name=b-material][value=text]');

  // Власна тема без детектора: «З тексту» неактивний з підказкою.
  await t.check('[data-btopic=capital]'); await t.uncheck('[data-btopic=apostrophe]');
  ok('власна тема: «З тексту» неактивний, підказка «через ШІ»', await t.isDisabled('input[name=b-material][value=text]') &&
    /для цієї теми — через ШІ/.test(await t.textContent('.builder')));
  await t.check('[data-btopic=apostrophe]'); await t.uncheck('[data-btopic=capital]');
  ok('вбудована тема: «З тексту» активний', !(await t.isDisabled('input[name=b-material][value=text]')));

  await t.check('input[name=b-material][value=text]');
  await t.waitForSelector('#b-text');
  await t.click('#b-next1');
  ok('порожній текст — підказка, без переходу', /Вставте текст/.test(await t.textContent('.builder')) && !(await t.$('.bblock')));
  await t.fill('#b-text', TEXT);
  if (process.env.SHOT1) await t.screenshot({ path: process.env.SHOT1, fullPage: true }); // огляд екрана 1 на 360 px
  await t.click('#b-next1');
  await t.waitForSelector('.bblock', { timeout: 15000 });
  const note = await t.textContent('.t-note').catch(() => '');
  ok('повідомлення: скільки слів знайдено і скільки вже в банку', /З тексту: 18 слів з орфограмами, з них \d+ вже є в банку/.test(note), note);
  ok('без ШІ: жодного запиту до openrouter.ai', aiCalls === 0);
  ok('словник отримав лише форми слів, без тексту цілком', ltForms.length > 0 && ltForms.every(f => !/\s/.test(f)), ltForms.slice(0, 5).join(', '));

  // Кандидати з тексту в перегляді: з позначкою «з тексту» й перевагою над готовими словами.
  const state = await t.evaluate(() => ({ rows: [...document.querySelectorAll('.bw')].map(li => ({ text: li.textContent.replace(/\s+/g, ' '), warn: li.classList.contains('bw-warn') })) }));
  const fromText = state.rows.filter(r => /з тексту/.test(r.text));
  ok('у перегляді — слова з позначкою «з тексту»', fromText.length >= 6, fromText.length + ' з ' + state.rows.length);
  ok('слова з тексту допущені без ручної перевірки (у т. ч. подвірʼї, бурʼяні — словник їх не знає)', fromText.every(r => !r.warn),
    fromText.filter(r => r.warn).map(r => r.text).join(' | '));
  const listed = state.rows.map(r => (/([а-яієїґʼ]+)/i.exec(r.text.replace(/^[✓⚠]\s*/, '')) || [])[1]);
  const preferred = state.rows.length ? fromText.length / state.rows.length : 0;
  ok('перевага слів з тексту: усі 18 у наборі першого блоку, ≥ половина всіх слів', state.rows.slice(0, 18).every(r => /з тексту/.test(r.text)) && preferred >= 0.5, preferred.toFixed(2) + ' ' + listed.join(','));

  if (process.env.SHOT) await t.screenshot({ path: process.env.SHOT, fullPage: true });
  await t.click('#b-next2'); await t.click('#b-save');
  await t.waitForSelector('.test-list', { timeout: 15000 }); await t.waitForTimeout(300);

  // Збережені слова: той самий формат рядка, що й у слів з ШІ та з форми (wordRow), і вони в контрольній.
  const H = SHEET.tests[0], test = SHEET.tests[SHEET.tests.length - 1];
  const ids = test[H.indexOf('wordIds')].split(';');
  const newRows = SHEET.words.slice(1).map(r => Object.fromEntries(WORDS_H.map((k, i) => [k, r[i]])));
  ok('нові слова з тексту записано в words разом з контрольною', newRows.length > 0 && newRows.every(w => ids.indexOf(w.id) >= 0), newRows.length + ' рядків');
  const bad = newRows.filter(w => !w.id || w.topic !== 'apostrophe' || !/_/.test(w.display) || w.display.replace('_', w.answer === '—' ? '' : w.answer) !== w.full ||
    w.options !== 'ʼ | — | ь' || EXPECT.indexOf(w.full) < 0 || w.paragraph !== '§ 7' || !w.explanation || !/^(TRUE|FALSE)$/.test(w.isException) ||
    w.autoCheck !== 'ok' || w.verified !== 'FALSE' || w.example !== 'FALSE');
  ok('кожен рядок — як зі «Додати слово» / ШІ: формат, §, пояснення, autoCheck ok, жодного хибного answer', bad.length === 0, JSON.stringify(bad[0] || {}));
  ok('рядок має рівно стовпці words (без службових полів)', SHEET.words.slice(1).every(r => r.length <= WORDS_H.length));

  // Контрольна з тексту грається.
  const qid = test[0];
  const s = await ctx.newPage();
  s.on('pageerror', e => errs.push(e.message));
  await s.goto(SITE + '#/c/' + SID + '?t=' + qid);
  await s.waitForSelector('input[name=name]', { timeout: 10000 });
  await s.fill('input[name=name]', 'Учень Тестовий'); await s.click('#start-form button[type=submit]');
  await s.waitForSelector('.btn-answer, #type-input', { timeout: 10000 });
  const qs = await s.evaluate(() => window.Pravopys.game.activeQuiz().words.map(w => w.id));
  ok('учень отримує контрольну зі словами з тексту', qs.length === +test[H.indexOf('size')] && qs.some(id => newRows.some(w => w.id === id)), qs.join(','));

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
  process.exit(res.some(x => x[0] === 'FAIL') ? 1 : 0);
})().catch(e => { res.forEach(x => console.log(x.join('  '))); console.log(e.message.split('\n')[0]); process.exit(1); });
