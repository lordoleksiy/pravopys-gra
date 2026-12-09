// Запуск: node tools/e2e-roster.js (потрібен playwright і Chromium).
// Етап 8 «Список класу» (ТЗ § 9.10, критерії 26–28): імпорт з журналу (текст), .docx і .xlsx;
// закрита Таблиця «Класи» і відбитки в листі roster; перевірка імені учня й «Я є в класі»;
// імена зі списку, «Не писали» і «Скопіювати оцінки» в порядку журналу.
// Google Sheets / Forms / Drive замоковано в памʼяті.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

/* ---------- мінімальний zip для .docx / .xlsx ---------- */
function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function zip(files) {
  const parts = [], central = []; let off = 0;
  Object.keys(files).forEach(name => {
    const raw = Buffer.from(files[name]), data = zlib.deflateRawSync(raw), nb = Buffer.from(name);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nb, data); central.push(c, nb); off += 30 + nb.length + data.length;
  });
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat(parts.concat([cd, e]));
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = t => '<w:p><w:r><w:t>' + t + '</w:t></w:r></w:p>';
const tc = t => '<w:tc>' + p(t) + '</w:tc>';
const DOCX = zip({ 'word/document.xml': '<?xml version="1.0" encoding="UTF-8"?><w:document ' + W + '><w:body>' +
  p('Список учнів 5-Б класу') + p('') +
  '<w:tbl><w:tr>' + tc('№') + tc('Прізвище') + tc('Імʼя') + '</w:tr>' +
  [['1', 'Бондар', 'Марія'], ['2', 'Гнатюк', 'Остап'], ['3', 'Дячук', 'Ірина']].map(r => '<w:tr>' + r.map(tc).join('') + '</w:tr>').join('') +
  '</w:tbl></w:body></w:document>' });
const XLSX = zip({
  'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Журнал" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>ПІБ</t></si><si><t>Кравець Андрій Іванович</t></si><si><t>Лисенко Софія</t></si><si><r><t>Мороз </t></r><r><t>Тарас</t></r></si><si><t>н</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>№</t></is></c><c r="B1" t="s"><v>0</v></c><c r="C1"><v>45900</v></c></row>' +
    '<row r="2"><c r="A2"><v>1</v></c><c r="B2" t="s"><v>1</v></c><c r="C2"><v>9</v></c><c r="D2" t="s"><v>4</v></c></row>' +
    '<row r="3"><c r="A3"><v>2</v></c><c r="B3" t="s"><v>2</v></c><c r="D3"><v>11</v></c></row>' +
    '<row r="4"><c r="A4"><v>3</v></c><c r="B4" t="s"><v>3</v></c><c r="C4"><v>7</v></c></row>' +
    '</sheetData></worksheet>'
});

/* ---------- моки Google ---------- */
const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example']],
  words: [['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example']],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example'],
    ['q-fix', 'Три слова', 'apostrophe', 'apostrophe-001;apostrophe-002;apostrophe-003', '3', '', '5-А', '2026-12-09', 'FALSE']],
  roster: null // лист з’являється при першому імпорті
};
const GID = { topics: 1, rules: 2, words: 3, tests: 4, 'Інструкція': 5, settings: 6 };
const KEYS = ['name', 'className', 'topic', 'quiz', 'mode', 'attempt', 'score', 'correct', 'total', 'mistakes', 'check', 'version', 'words', 'status', 'leaves'];
const items = KEYS.map((k, i) => ({ title: k, description: 'Поле гри: ' + k, questionItem: { question: { questionId: (i + 1).toString(16) } } }));
let settings = [['key', 'value'], ['formId', 'FORM1'], ['formResponse', 'https://docs.google.com/forms/d/e/X/formResponse'],
  ['formUrl', 'https://docs.google.com/forms/d/e/X/viewform']].concat(KEYS.map((k, i) => ['entry.' + k, 'entry.' + (i + 1)]));
let RESPONSES = [];
let rosterFile = null, rosterTab = [], rosterPerms = 0, publicAdded = false;
const posts = [];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 360, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.route(SITE + '**', r => { let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
    const f = path.join(REPO, decodeURIComponent(p)); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }); });
  await ctx.route('https://accounts.google.com/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.google={accounts:{oauth2:{initTokenClient:function(c){return{requestAccessToken:function(){c.callback({access_token:"NEW",expires_in:3600})}}},hasGrantedAllScopes:function(){return true},revoke:function(t,cb){cb()}}}}' }));
  await ctx.route('https://www.googleapis.com/**', r => {
    const req = r.request(), u = decodeURIComponent(req.url());
    if (/\/about/.test(u)) return r.fulfill({ json: { user: { displayName: 'Вчитель', emailAddress: 'teacher@example.com' } } });
    if (/permissions/.test(u)) { if (rosterFile && u.indexOf(rosterFile) >= 0) rosterPerms++; return r.fulfill({ json: { id: 'p' } }); }
    if (req.method() === 'PATCH' || /\?fields=parents/.test(u)) return r.fulfill({ json: { id: 'x', parents: ['root'] } });
    const role = /value='(folder|content|results|roster)'/.exec(u);
    const files = { folder: [{ id: 'FOLD' }], content: [{ id: SID, appProperties: { filled: '1' } }], results: [{ id: 'FORM1' }],
      roster: rosterFile ? [{ id: rosterFile }] : [] };
    return r.fulfill({ json: { files: role ? files[role[1]] : [] } });
  });
  await ctx.route('https://sheets.googleapis.com/**', r => {
    const req = r.request(), u = decodeURIComponent(req.url()), m = req.method();
    if (m === 'POST' && /spreadsheets$/.test(u)) { rosterFile = 'ROSTER1'; return r.fulfill({ json: { spreadsheetId: rosterFile } }); }
    if (/settings!A1:B60/.test(u)) return r.fulfill({ json: { values: settings } });
    if (m === 'GET' && /\?fields=sheets/.test(u)) {
      const tabs = Object.keys(GID).concat(publicAdded ? ['roster'] : []);
      return r.fulfill({ json: { sheets: tabs.map((t, i) => ({ properties: { sheetId: i + 1, title: t, index: i } })) } });
    }
    if (m === 'POST' && /:batchUpdate$/.test(u) && /addSheet/.test(req.postData() || '')) publicAdded = true;
    let mm;
    if (m === 'GET' && (mm = /\/(\w+)\/values\/(\w+)!A1:AZ5000/.exec(u))) {
      if (mm[1] === rosterFile) return r.fulfill({ json: { values: rosterTab } });
      return r.fulfill({ json: { values: SHEET[mm[2]] || [] } });
    }
    if (m === 'PUT' && /settings!A1/.test(u)) settings = JSON.parse(req.postData()).values;
    if (m === 'PUT' && /classes!A1/.test(u)) rosterTab = JSON.parse(req.postData()).values;
    if (m === 'PUT' && /roster!A1/.test(u)) SHEET.roster = JSON.parse(req.postData()).values;
    return r.fulfill({ json: {} });
  });
  await ctx.route('https://forms.googleapis.com/**', r => {
    const req = r.request(), u = req.url();
    if (/\/responses/.test(u)) return r.fulfill({ json: { responses: RESPONSES } });
    if (/:batchUpdate/.test(u)) {
      JSON.parse(req.postData()).requests.forEach(q => {
        if (q.createItem) { const it = q.createItem.item; it.questionItem.question.questionId = (items.length + 1).toString(16); items.push(it); }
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
    const body = k === 'settings' ? csv(settings) : csv(SHEET[k] || SHEET.topics); // gviz без листа віддає перший лист
    r.fulfill({ status: 200, contentType: 'text/csv', headers: { 'access-control-allow-origin': '*' }, body });
  });

  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await page.goto(SITE + '#/teacher'); await page.click('#t-login');
  await page.waitForSelector('.tabs', { timeout: 10000 });
  await page.click('[data-tab=classes]');
  await page.waitForSelector('#c-new');
  ok('вкладка «Класи»: порожній стан', /Класів ще немає/.test(await page.textContent('.tab-body')));

  // 1. Журнал з Excel: №, ПІБ (з по батькові й без), 5 стовпців оцінок, рядок заголовків
  await page.click('#c-new');
  await page.fill('#c-name', '5-А');
  const journal = '№\tПрізвище, імʼя учня\t02.09\t05.09\t09.09\t12.09\t16.09\n' +
    '1\tАбрамович Олег Петрович\t8\t9\tн\t10\t7\n2\tіваненко петро\t\t11\t12\t\t\n3\tСидоренко Ольга\t10\t10\t10\t10\t10\n4\tКоваль-Мельник Анна\t5\t6\t7\t8\t9';
  await page.fill('#c-text', journal);
  let names = await page.$$eval('.roster-name', xs => xs.map(x => x.value));
  ok('журнал: учні в тому самому порядку, без оцінок, заголовків і по батькові',
    names.join('|') === 'Абрамович Олег|Іваненко Петро|Сидоренко Ольга|Коваль-Мельник Анна', names.join('|'));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/roster-import.png', fullPage: true });
  ok('лічильник «Зберегти клас (4)»', (await page.textContent('#c-save')) === 'Зберегти клас (4)');
  await page.click('#c-save');
  await page.waitForSelector('#c-new', { timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector('.t-note.busy'), null, { timeout: 10000 });
  ok('клас збережено', /Клас 5-А збережено: 4 учні/.test(await page.textContent('.tab-body').catch(() => '') + await page.textContent('#app')));
  ok('закрита Таблиця «Класи»: повні імена в порядку журналу', rosterTab.length === 5 && rosterTab[0].join() === 'className,order,lastName,firstName,key' &&
    rosterTab.slice(1).map(r => r[2] + ' ' + r[3]).join('|') === names.join('|') && rosterTab[3][1] === '3', JSON.stringify(rosterTab.slice(0, 2)));
  ok('закрита Таблиця без доступу за посиланням', rosterPerms === 0, String(rosterPerms));
  const pub = JSON.stringify(SHEET.roster || []);
  ok('відкрита Таблиця: лише className і key, жодного імені', SHEET.roster && SHEET.roster[0].join() === 'className,key' && SHEET.roster.length === 5 &&
    !/Абрамович|Сидоренко|Іваненко|Олег|Ольга/i.test(pub) && SHEET.roster.slice(1).every(r => /^[0-9a-f]{12}$/.test(r[1])), pub);
  ok('у Форму додано поле «Відбиток імені»', settings.some(x => x[0] === 'entry.rosterKey'), JSON.stringify(settings.slice(-2)));

  // 2. Файл .docx (таблиця «№ | Прізвище | Імʼя» під заголовком) — клас 5-Б
  await page.click('#c-new');
  await page.fill('#c-name', '5-Б');
  await page.setInputFiles('#c-file', { name: 'spysok.docx', mimeType: 'application/octet-stream', buffer: DOCX });
  await page.waitForSelector('.roster-name');
  names = await page.$$eval('.roster-name', xs => xs.map(x => x.value));
  ok('.docx: «Прізвище | Імʼя» склеєно, заголовки пропущено', names.join('|') === 'Бондар Марія|Гнатюк Остап|Дячук Ірина', names.join('|'));

  // 3. Файл .xlsx (журнал: ПІБ, дати, оцінки, «н») — перевіряємо лише перегляд
  await page.setInputFiles('#c-file', { name: 'zhurnal.xlsx', mimeType: 'application/octet-stream', buffer: XLSX });
  await page.waitForFunction(() => /Кравець/.test([...document.querySelectorAll('.roster-name')].map(x => x.value).join()));
  names = await page.$$eval('.roster-name', xs => xs.map(x => x.value));
  ok('.xlsx: імена з першого аркуша, без оцінок і «н»', names.join('|') === 'Кравець Андрій|Лисенко Софія|Мороз Тарас', names.join('|'));
  await page.setInputFiles('#c-file', { name: 'old.xls', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await page.waitForSelector('#c-error:not([hidden])');
  ok('.xls: підказка зберегти як .xlsx', /Збережіть як \.xlsx або скопіюйте текст/.test(await page.textContent('#c-error')));
  await page.setInputFiles('#c-file', { name: 'spysok.docx', mimeType: 'application/octet-stream', buffer: DOCX });
  await page.waitForFunction(() => /Бондар/.test([...document.querySelectorAll('.roster-name')].map(x => x.value).join()));
  // правка рядка й зняття галочки
  await page.fill('[data-cn="2"]', 'Дячук Ірина');
  await page.uncheck('[data-ci="1"]');
  ok('зняття галочки зменшує лічильник', (await page.textContent('#c-save')) === 'Зберегти клас (2)');
  await page.click('#c-save');
  await page.waitForFunction(() => /5-Б/.test(document.querySelector('.tab-body').textContent) && !document.querySelector('#c-save'), null, { timeout: 10000 });
  ok('другий клас додано, перший лишився', rosterTab.length === 7 && rosterTab.filter(r => r[0] === '5-А').length === 4, String(rosterTab.length));
  const classesText = await page.textContent('.tab-body');
  ok('список класів з кількістю учнів', /5-А\s*4 учні/.test(classesText) && /5-Б\s*2 учні/.test(classesText), classesText.slice(0, 200));

  // 4. Учень: контрольна класу 5-А
  const st = await ctx.newPage();
  st.on('pageerror', e => errs.push(e.message));
  await st.goto(SITE + '#/c/' + SID + '?k=5-А&t=q-fix');
  await st.waitForSelector('input[name=name]', { timeout: 10000 });
  for (let i = 1; i <= 3; i++) {
    await st.fill('input[name=name]', 'Петров Іван');
    await st.click('#start-form button[type=submit]');
    await st.waitForSelector('#form-error:not([hidden])');
    if (i === 1) {
      ok('не зі списку: з першої спроби контрольна не починається', /Немає в списку класу 5-А/.test(await st.textContent('#form-error')) && !!(await st.$('#start-form')));
      ok('«Я є в класі» ще не показано', await st.isHidden('#in-class'));
    }
  }
  ok('після 3 спроб — кнопка «Я є в класі — почати»', await st.isVisible('#in-class'));
  await st.fill('input[name=name]', '  ольга   СИДОРЕНКО ');
  await st.click('#start-form button[type=submit]');
  await st.waitForSelector('.btn-answer', { timeout: 5000 });
  ok('«ольга СИДОРЕНКО» знайдено в списку — контрольна почалась', true);
  for (let i = 0; i < 10; i++) {
    await st.waitForSelector('.btn-answer:not([disabled]), .result-actions', { timeout: 5000 });
    if (await st.$('.result-actions')) break;
    await st.click('.btn-answer:not([disabled]) >> nth=0'); await st.click('#next');
  }
  await st.waitForTimeout(800);
  const rkEntry = settings.find(x => x[0] === 'entry.rosterKey')[1];
  const sent = posts.map(x => new URLSearchParams(x)).find(x => /СИДОРЕНКО/.test(x.get('entry.1') || ''));
  const olgaKey = rosterTab.find(r => r[2] === 'Сидоренко')[4];
  ok('у Форму йде rosterKey учня зі списку', !!sent && sent.get(rkEntry) === olgaKey, sent ? sent.get(rkEntry) + ' vs ' + olgaKey : 'no post');

  // інший порядок слів і регістр дають той самий відбиток; без мережі — ключ рахується локально
  const same = await st.evaluate(async () => {
    const R = window.Pravopys.roster;
    return [await R.key('W', '5-А', 'Сидоренко Ольга'), await R.key('W', '5а', 'ольга сидоренко'), await R.key('W', '5-A', "Сидоренко  Ольга Петрівна")];
  });
  ok('«Сидоренко Ольга» = «ольга сидоренко» = з по батькові; клас «5а» = «5-А» = «5-A»', same[0] === same[1] && same[1] === same[2], same.join(' '));
  await st.evaluate(() => { localStorage.removeItem('pravopys.roster'); });
  await ctx.route('https://docs.google.com/**/gviz/**sheet=roster**', r => r.abort());
  const st2 = await ctx.newPage();
  await st2.goto(SITE + '#/');
  await st2.waitForFunction(() => window.Pravopys && window.Pravopys.roster);
  const off = await st2.evaluate(async () => { localStorage.removeItem('pravopys.roster'); return window.Pravopys.roster.check('5-А', 'Гість Невідомий'); });
  await st2.close();
  ok('без мережі й кешу перевірка пропускається, ключ рахується локально', off.status === 'unknown' && /^[0-9a-f]{12}$/.test(off.key), JSON.stringify(off));
  await ctx.unroute('https://docs.google.com/**/gviz/**sheet=roster**');

  // 5. Кабінет: результати класу 5-А
  const key = n => rosterTab.find(r => r[2] + ' ' + r[3] === n)[4];
  const ans = o => { const a = {}; settings.forEach(([k, v]) => { const m = /^entry\.(\w+)$/.exec(k); if (m && o[m[1]] != null) a[(+v.slice(6)).toString(16)] = { textAnswers: { answers: [{ value: String(o[m[1]]) }] } }; }); return a; };
  const R = (t, o) => ({ responseId: 'r' + t, lastSubmittedTime: '2026-12-0' + t + 'T10:00:00Z', answers: ans(Object.assign({ mode: 'quiz', quiz: 'q-fix', topic: 'apostrophe', attempt: 1, className: '5-А' }, o)) });
  RESPONSES = [
    R(1, { name: 'Оля Сидоренко', score: 9, rosterKey: key('Сидоренко Ольга') }),
    R(2, { name: 'Коваль-мельник анна', className: '5а', score: 11, rosterKey: key('Коваль-Мельник Анна') }),
    R(3, { name: 'Петров Іван', score: 6, rosterKey: '' }),
    R(4, { name: 'Бондар Марія', className: '5-Б', score: 12, rosterKey: key('Бондар Марія') })
  ];
  await page.click('[data-tab=results]');
  await page.click('#t-reload');
  await page.waitForSelector('.res-table tbody tr', { timeout: 10000 });
  await page.selectOption('#f-class', '5А');
  const rows = await page.$$eval('.res-table tbody tr', xs => xs.map(x => x.textContent));
  ok('«Результати»: імʼя зі списку класу, а не як увів учень', rows.some(t => /^Сидоренко Ольга9/.test(t)) && rows.some(t => /^Коваль-Мельник Анна11/.test(t)), rows.join(' / '));
  ok('«⚠ не зі списку» для «Я є в класі»', rows.some(t => /Петров Іван.*не зі списку/.test(t)), rows.join(' / '));
  ok('фільтр класу ігнорує написання (5а = 5-А)', rows.length === 3, String(rows.length));
  const tb = await page.textContent('.tab-body');
  ok('«Не писали»: учні зі списку без результату', /Не писали \(2\):\s*Абрамович Олег, Іваненко Петро/.test(tb), (/Не писали[^\n]{0,80}/.exec(tb) || [''])[0]);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '/roster-results.png', fullPage: true });
  await page.click('#r-copy'); await page.waitForTimeout(300);
  // Буфер обміну Windows віддає \r\n — порівнюємо з \n.
  const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  ok('«Скопіювати оцінки»: один стовпець у порядку списку, порожньо — хто не писав', clip === '\n\n9\n11', JSON.stringify(clip));
  ok('не зі списку — не в стовпці, а окремим рядком', /Не зі списку, не скопійовано: Петров Іван/.test(tb));

  // 6. Видалення класу прибирає рядки з обох Таблиць
  await page.click('[data-tab=classes]');
  page.once('dialog', d => d.accept());
  await page.click('[data-del-class="5-Б"]');
  await page.waitForFunction(() => !document.querySelector('[data-del-class="5-Б"]'), null, { timeout: 10000 });
  ok('видалення класу: рядки зникли з обох Таблиць', rosterTab.length === 5 && SHEET.roster.length === 5 && !rosterTab.some(r => r[0] === '5-Б'), rosterTab.length + ' ' + SHEET.roster.length);

  ok('без помилок у консолі', !errs.filter(e => !/ERR_FAILED|net::/.test(e)).length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
})();
