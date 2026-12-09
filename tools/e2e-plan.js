// Запуск: node tools/e2e-plan.js (потрібен playwright і Chromium).
// Етап 9 «Кілька жанрів і єдиний процес» (ТЗ 2.6, § 4.1, § 9.1, § 9.5, критерії 29–32 § 14):
// реєстр жанрів, план контрольної з кількох блоків, закріплені слова, g з кожного питання, перезахід з жанрами,
// «Помилки класу» з префіксом жанру, рядок без plan, обмеження часу, процес «Нова контрольна»,
// і перевірка незалежності — жанр-заглушка, доданий лише модулем з одним register. Google замоковано в памʼяті.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '..'), SITE = 'https://pravopys.test/', SID = 'SHEET1234567890abcdefghijklmnop';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const res = []; const ok = (n, p, i) => res.push([p ? 'PASS' : 'FAIL', n, i || '']);
const csv = rows => rows.map(r => r.map(c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(',')).join('\n');

const A = n => 'apostrophe-' + String(n).padStart(3, '0');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => A(a + i));
const MIX = { blocks: [
  { genre: 'choose', count: 6, items: range(1, 10), fixed: [A(1), A(2)] },
  { genre: 'spot', count: 3, items: range(11, 16), fixed: [] },
  { genre: 'type', count: 3, items: range(17, 20), fixed: [] }] };
const STUB = { blocks: [{ genre: 'stub', count: 4, items: range(1, 8), fixed: [] }, { genre: 'choose', count: 2, items: range(9, 12), fixed: [] }] };
const TIMED = { blocks: [{ genre: 'choose', count: 4, items: range(1, 8), fixed: [] }], minutes: 5 };
const SHEET = {
  topics: [['id', 'title', 'color', 'illustration', 'order', 'paragraphs', 'example']],
  rules: [['id', 'topic', 'title', 'text', 'examples', 'paragraph', 'example']],
  words: [['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph', 'isException', 'explanation', 'emoji', 'autoCheck', 'autoNote', 'verified', 'verifiedAt', 'example']],
  tests: [['id', 'title', 'topics', 'wordIds', 'size', 'genre', 'className', 'createdAt', 'example', 'plan'],
    ['q-mix', 'Мікс', 'apostrophe', range(1, 20).join(';'), '12', 'choose', '5-А', '2026-12-09', 'FALSE', JSON.stringify(MIX)],
    ['q-stub', 'Заглушка', 'apostrophe', '', '6', 'stub', '5-А', '2026-12-09', 'FALSE', JSON.stringify(STUB)],
    ['q-timed', 'На час', 'apostrophe', '', '4', 'choose', '5-А', '2026-12-09', 'FALSE', JSON.stringify(TIMED)],
    ['q-old', 'Стара', 'apostrophe', '', '12', 'spot', '5-А', '2026-12-09', 'FALSE', ''],
    ['q-unknown', 'Новіша версія', 'apostrophe', '', '3', 'choose', '5-А', '2026-12-09', 'FALSE', JSON.stringify({ blocks: [{ genre: 'future', count: 3, items: range(1, 5) }] })]]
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

// Жанр-заглушка: «Так чи ні» — слово написане правильно чи з помилкою. Лише модуль і один register (критерій 32).
const STUB_JS = `(function (P) {
  P.genres.register('stub', {
    title: 'Так чи ні', hint: 'сказати, чи правильно написано слово', accepts: ['word'], seconds: 10, graded: true,
    build: function (items, rng) {
      var w = items[0], q = P.genres.snap(w), wrong = w.options.filter(function (o) { return o !== w.answer; })[0];
      q.right = (rng || Math.random)() < 0.5;
      q.shown = q.right ? w.full : w.display.replace('_', wrong === '—' ? '' : wrong);
      return q;
    },
    render: function (q) {
      return { word: '<div class="word" id="stub-word" data-right="' + q.right + '">' + P.util.esc(q.shown) + '</div>',
        answers: '<div class="answers answers-2"><button class="btn btn-answer" type="button" data-i="0">Правильно</button>' +
          '<button class="btn btn-answer" type="button" data-i="1">З помилкою</button></div>' };
    },
    bind: function (q, onAnswer) {
      Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
        b.addEventListener('click', function () { onAnswer(+b.getAttribute('data-i')); });
      });
    },
    check: function (q, i) { return { chosen: i ? 'з помилкою' : 'правильно', correct: (i === 0) === q.right }; },
    mark: function () { Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) { b.disabled = true; }); },
    g: function () { return 0.5; }
  });
})(window.Pravopys);`;

(async () => {
  const b = await chromium.launch();
  async function newCtx() {
    const ctx = await b.newContext({ viewport: { width: 360, height: 800 } });
    await ctx.route(SITE + '**', r => { let p = new URL(r.request().url()).pathname; if (p === '/') p = '/index.html';
      if (p === '/js/genre-stub.js') return r.fulfill({ status: 200, contentType: 'text/javascript', body: STUB_JS });
      const f = path.join(REPO, decodeURIComponent(p)); if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: '' });
      let body = fs.readFileSync(f);
      // Модуль жанру підключається одним рядком після реєстру — game.js, grade.js і режими не змінюються.
      if (p === '/index.html') body = String(body).replace('<script src="js/genres.js"></script>', '<script src="js/genres.js"></script>\n  <script src="js/genre-stub.js"></script>');
      r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body }); });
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
      if (m === 'PUT' && (mm = /values\/(\w+)!A(\d+)/.exec(u)) && SHEET[mm[1]]) {
        JSON.parse(req.postData()).values.forEach((row, i) => { SHEET[mm[1]][+mm[2] - 1 + i] = row; });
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
    await p.waitForSelector('.btn-answer, #type-input');
  }
  const active = p => p.evaluate(() => window.Pravopys.game.activeQuiz());
  /** Відповідь на поточне питання активної контрольної: right — правильно чи ні; за жанром питання. */
  async function answerCur(p, right) {
    const a = await active(p);
    const q = a.words[a.answers.length];
    if (q.genre === 'type') {
      if (!right) { await p.fill('#type-input', 'щ'); await p.click('#type-ok'); }
      else if (q.answer === '—') await p.click('#type-nothing');
      else { await p.fill('#type-input', q.answer); await p.press('#type-input', 'Enter'); }
    } else if (q.genre === 'spot') {
      await p.click('.btn-spot >> nth=' + (right ? q.spot.wrong : (q.spot.wrong + 1) % 3));
    } else if (q.genre === 'stub') {
      await p.click('.btn-answer >> nth=' + ((q.right === right) ? 0 : 1));
    } else {
      const k = q.options.indexOf(q.answer);
      await p.click('.btn-answer >> nth=' + (right ? k : (k + 1) % q.options.length));
    }
    await p.waitForSelector('#next');
    await p.click('#next');
    await p.waitForSelector('.btn-answer:not([disabled]), #type-input:not([disabled]), .cert', { timeout: 5000 });
  }

  const ctx = await newCtx();
  const p = await newPage(ctx);
  await p.goto(SITE + '#/c/' + SID);
  await p.waitForFunction(() => window.Pravopys.content.test('q-mix'), null, { timeout: 10000 });

  /* ---------- реєстр і готовність (§ 4.1, § 9.4) ---------- */
  const reg = await p.evaluate(() => ({ all: window.Pravopys.genres.list(), graded: window.Pravopys.genres.list({ graded: true }) }));
  ok('реєстр: 4 жанри з game.js перенесено + заглушка; «Швидкий раунд» не для контрольної',
    reg.all.join(',') === 'choose,spot,type,speed,stub' && reg.graded.join(',') === 'choose,spot,type,stub', JSON.stringify(reg));
  const unk = await p.evaluate(() => { const q = window.Pravopys.content.test('q-unknown'); return { ready: q.ready, problems: q.problems }; });
  ok('невідомий жанр (з новішої версії) робить контрольну неготовою, а не ламає гру', !unk.ready && /Невідомий жанр «future»/.test(unk.problems[0]), JSON.stringify(unk));
  await p.goto(SITE + '#/c/' + SID + '?t=q-unknown');
  await p.waitForSelector('.notice');
  ok('учень бачить «Контрольна ще не готова»', /ще не готова/.test(await p.textContent('.notice')));

  /* ---------- критерій 30: choose × 6 + spot × 3 + type × 3, 2 закріплені ---------- */
  await startTest(p, 'q-mix', 'Учень Перший');
  const a1 = await active(p);
  const gen1 = a1.words.map(q => q.genre).join(',');
  ok('12 питань блоками: 6 choose, 3 spot, 3 type; жанр — у кожному питанні', gen1 === 'choose,choose,choose,choose,choose,choose,spot,spot,spot,type,type,type', gen1);
  const allowed = new Set(MIX.blocks.flatMap(x => x.items));
  ok('усі слова — із затвердженого набору (слова поза набором не потрапляють)', a1.words.every(q => allowed.has(q.id)));
  ok('закріплені слова отримує кожен', [A(1), A(2)].every(id => a1.words.some(q => q.id === id && q.genre === 'choose')));
  // 5 відповідей (3 правильні), перезахід — ті самі жанри
  for (let i = 0; i < 5; i++) await answerCur(p, i < 3);
  await p.reload();
  await p.waitForSelector('.btn-answer, #type-input', { timeout: 10000 });
  const a1b = await active(p);
  ok('перезахід продовжує з 6-го питання з тими самими жанрами й словами',
    a1b.answers.length === 5 && a1b.words.map(q => q.genre + ':' + q.id).join() === a1.words.map(q => q.genre + ':' + q.id).join() &&
    /6 \/ 12/.test(await p.textContent('.play-count')));
  // решта: choose — правильно, spot — 2 з 3, type — 1 з 3
  const plan = [true, true, false, true, false, false, true];
  for (const r of plan) await answerCur(p, r);
  await p.waitForSelector('.cert'); await p.waitForTimeout(500);
  const x = lastPost('Учень Перший');
  // правильних: 3 + 1 + 2 + 1 = 7; g = (сума 1/варіантів choose + 3·1/3 + 0) / 12
  const g = (a1.words.filter(q => q.genre === 'choose').reduce((s, q) => s + 1 / q.options.length, 0) + 1) / 12;
  const k = 0.5; // GUESS_WEIGHT у grade.js
  const exp = Math.max(1, Math.min(12, Math.floor(12 * (7 - k * g * 12) / (12 - k * g * 12) + 0.5 + 1e-9)));
  ok('оцінка з g кожного питання (§ 6)', !!x && x.get(E('correct')) === '7' && x.get(E('score')) === String(exp), x && x.get(E('score')) + ' ≠ ' + exp);
  const words1 = x.get(E('words')).split(';');
  ok('поле «Слова»: жанр, відмінний від choose, — префіксом', words1.length === 12 && words1.slice(0, 6).every(w => /^apostrophe-/.test(w)) &&
    words1.slice(6, 9).every(w => /^spot:/.test(w)) && words1.slice(9).every(w => /^type:/.test(w)), words1.join(';'));
  ok('у кваліфікаторі результату — «3 жанри»', /3 жанри/.test(await p.textContent('.cert-kicker')));
  // «Виправити помилки»: кожне слово в тому самому жанрі
  const mist = await p.evaluate(() => window.Pravopys.game.last.mistakes.map(m => m.genre));
  await p.click('#fix-btn');
  await p.waitForSelector('.btn-answer, #type-input');
  const fixGenres = [];
  for (let i = 0; i < 12; i++) {
    const g = await p.evaluate(() => document.querySelector('.btn-spot') ? 'spot' : document.getElementById('type-input') ? 'type' : 'choose');
    fixGenres.push(g);
    if (g === 'type') { await p.fill('#type-input', 'щ'); await p.click('#type-ok'); } else await p.click('.btn-answer >> nth=0');
    await p.click('#next');
    await p.waitForSelector('.btn-answer:not([disabled]), #type-input:not([disabled]), .cert', { timeout: 5000 });
    if (await p.$('.cert')) break;
  }
  ok('«Виправити помилки»: ті самі слова в тих самих жанрах', fixGenres.slice().sort().join() === mist.slice().sort().join(), fixGenres.join() + ' / ' + mist.join());

  // другий учень: закріплені ті самі, решта — інша (статистично майже завжди)
  const p2 = await newPage(ctx);
  const sets = [];
  for (let k = 0; k < 3; k++) {
    await p2.evaluate(() => localStorage.removeItem('pravopys.activeQuiz')).catch(() => {});
    await startTest(p2, 'q-mix', 'Учень ' + k);
    const a = await active(p2);
    sets.push(a.words.map(q => q.id).sort().join());
    ok('учень ' + k + ': закріплені ті самі, усе з набору', [A(1), A(2)].every(id => a.words.some(q => q.id === id)) && a.words.every(q => allowed.has(q.id)));
    await p2.click('.play-bar .back'); await p2.click('#quit-go'); await p2.waitForSelector('.cert');
  }
  ok('у різних учнів решта слів різна', new Set(sets.concat([a1.words.map(q => q.id).sort().join()])).size > 1);

  /* ---------- критерій 29: контрольна до 2.6 (без plan) і активна контрольна старого формату ---------- */
  const old = await p.evaluate(() => { const q = window.Pravopys.content.test('q-old'); return { hasPlan: q.hasPlan, blocks: q.plan.blocks.length, genre: q.plan.blocks[0].genre, count: q.plan.blocks[0].count, ready: q.ready }; });
  ok('рядок без plan читається як один блок: genre, count = size', !old.hasPlan && old.blocks === 1 && old.genre === 'spot' && old.count === 12 && old.ready, JSON.stringify(old));
  await startTest(p2, 'q-old', 'Старий Учень');
  ok('стара контрольна відкривається в своєму жанрі', !!(await p2.$('.btn-spot')));
  await p2.click('.play-bar .back'); await p2.click('#quit-go'); await p2.waitForSelector('.cert');
  // активна контрольна, збережена версією до 2.6: жанр на всій грі, у словах його немає
  const legacyActive = await p2.evaluate(() => {
    const ws = window.Pravopys.content.state.data.words.filter(w => w.topic === 'apostrophe').slice(0, 3);
    const words = ws.map(w => ({ id: w.id, topic: w.topic, display: w.display, options: w.options, answer: w.answer, full: w.full,
      explanation: w.explanation, paragraph: w.paragraph, emoji: '', isException: w.isException, spot: null }));
    const a = { key: 'test:q-old', quizId: 'q-old', topicId: 'apostrophe', title: 'Стара', back: '#/', topicIds: ['apostrophe'],
      name: 'Легасі Учень', className: '5-А', rosterKey: '', attempt: 1, version: 'abcd', ws: '',
      genre: 'type', words, answers: [{ wordId: words[0].id, chosen: words[0].answer, correct: true }],
      startedAt: Date.now(), lastAt: Date.now(), leaves: 0, beaconN: -1 };
    localStorage.setItem('pravopys.activeQuiz', JSON.stringify(a));
    return a;
  });
  await p2.goto(SITE + '#/test/q-old');
  await p2.waitForSelector('#type-input', { timeout: 10000 });
  ok('активна контрольна старого формату продовжується в своєму жанрі з 2-го слова', /2 \/ 3/.test(await p2.textContent('.play-count')));
  const code = await p2.evaluate(() => {
    const a = window.Pravopys.game.activeQuiz();
    return window.Pravopys.grade.guessRate(a.words, a.genre);
  });
  ok('g для старої активної контрольної — за її жанром (type → 0)', code === 0, String(code));
  await p2.click('.play-bar .back'); await p2.click('#quit-go'); await p2.waitForSelector('.cert');
  const lr = await p2.evaluate(() => window.Pravopys.game.last);
  const expCode = await p2.evaluate(r => window.Pravopys.grade.checkCode({ name: r.name, quiz: r.quizId, topic: r.topicId, score: r.score, date: r.date }), lr);
  ok('та сама оцінка й код перевірки, що й до змін (1 з 3, g = 0 → 4)', lr.score === 4 && lr.check === expCode, lr.score + ' ' + lr.check);

  /* ---------- обмеження часу (§ 9.1 plan.minutes) ---------- */
  await startTest(p2, 'q-timed', 'Час Учень');
  ok('контрольна з часом показує годинник', /\d:\d\d/.test(await p2.textContent('#quiz-clock')));
  await answerCur(p2, true);
  // Учень пішов на головну (гра сама зберігає стан), а повернувся, коли час уже минув.
  await p2.goto(SITE + '#/'); await p2.waitForSelector('.resume');
  await p2.evaluate(() => { const a = window.Pravopys.game.activeQuiz(); a.deadline = Date.now() - 1000; localStorage.setItem('pravopys.activeQuiz', JSON.stringify(a)); });
  await p2.click('.resume');
  await p2.waitForSelector('.cert', { timeout: 10000 }); await p2.waitForTimeout(500);
  const tq = lastPost('Час Учень');
  ok('час минув → контрольна закрита, решта — неправильні', /час вийшов/.test(await p2.textContent('.cert')) && !!tq && tq.get(E('total')) === '4' && tq.get(E('correct')) === '1' && tq.get(E('status')) === 'unfinished');

  /* ---------- критерій 32: жанр-заглушка в тренуванні, контрольній, «Виправити помилки» ---------- */
  await p2.goto(SITE + '#/topic/apostrophe'); await p2.waitForSelector('.genres');
  ok('заглушка — на екрані теми серед жанрів тренування', /Так чи ні/.test(await p2.textContent('.genres')));
  await p2.goto(SITE + '#/play/training/apostrophe/stub');
  await p2.waitForSelector('#stub-word');
  for (let i = 0; i < 10; i++) {
    const right = await p2.getAttribute('#stub-word', 'data-right');
    await p2.click('.btn-answer >> nth=' + (i < 2 ? (right === 'true' ? 1 : 0) : (right === 'true' ? 0 : 1)));
    await p2.click('#next');
    await p2.waitForSelector('#stub-word, .cert', { timeout: 5000 });
    if (await p2.$('.cert')) break;
  }
  ok('тренування в заглушці: 8 з 10', /8 з 10/.test(await p2.textContent('.train-score')));
  await p2.click('#fix-btn');
  await p2.waitForSelector('#stub-word');
  ok('«Виправити помилки» — у тому самому жанрі-заглушці', /2/.test(await p2.textContent('.play-count')) && !!(await p2.$('#stub-word')));
  await startTest(p2, 'q-stub', 'Заглушка Учень');
  for (let i = 0; i < 6; i++) await answerCur(p2, i !== 0);
  await p2.waitForSelector('.cert'); await p2.waitForTimeout(500);
  const sq = lastPost('Заглушка Учень');
  ok('контрольна з заглушкою: оцінка з g = 1/2 для її питань', !!sq && sq.get(E('correct')) === '5' && /^stub:/.test(sq.get(E('words'))), sq && sq.get(E('words')));

  /* ---------- кабінет: «Помилки класу» групують жанри; процес «Нова контрольна» (критерій 31) ---------- */
  const W = 'apostrophe-003';
  RESPONSES.push(...[['Аня', W + ';x1'], ['Богдан', 'spot:' + W + ';x2'], ['Віра', 'type:' + W + ';x3']].map(([n, ws], i) => ({
    responseId: 'r' + i, createTime: '2026-12-09T10:0' + i + ':00Z',
    answers: Object.fromEntries([['name', n], ['className', '5-А'], ['topic', 'apostrophe'], ['quiz', 'q-mix'], ['mode', 'quiz'], ['attempt', '1'],
      ['score', '8'], ['correct', '10'], ['total', '12'], ['mistakes', i < 2 ? W + ' слово (обрано: х)' : ''], ['check', 'ZZZZZZ'], ['version', 'abcd'],
      ['words', ws], ['status', 'completed'], ['leaves', '0']].map(([k, v]) => [(KEYS.indexOf(k) + 1).toString(16), { textAnswers: { answers: [{ value: v }] } }]))
  })));
  const t = await newPage(ctx);
  await t.goto(SITE + '#/teacher'); await t.click('#t-login');
  await t.waitForSelector('.tabs', { timeout: 10000 });
  ok('у списку контрольних — жанри плану', /Обери правильно × 6 \+ Знайди помилку × 3 \+ Впиши літеру × 3/.test(await t.textContent('.test-list')));
  await t.click('[data-tab=results]');
  await t.waitForSelector('.cm-list li', { timeout: 10000 });
  const cm = await t.$$eval('.cm-list li', xs => xs.map(x => x.textContent.replace(/\s+/g, ' ')));
  ok('«Помилки класу»: одне слово з різних жанрів разом (2 з 3)', cm.some(s => /2 з 3/.test(s)), cm.join(' | '));

  await t.click('[data-tab=tests]');
  await t.click('text=Нова контрольна');
  await t.click('#b-next1'); await t.waitForSelector('.bblock');
  const prop = await t.evaluate(() => [...document.querySelectorAll('.bblock')].map(b => b.querySelector('select').value + '×' + b.querySelector('input[type=number]').value));
  ok('найкоротший шлях: пропозиція на 12 слів', /Разом 12/.test(await t.textContent('.b-total')), prop.join(' '));
  ok('у списку жанрів блоку є заглушка (модуль з реєстру)', (await t.$$eval('[data-bgenre="0"] option', xs => xs.map(o => o.value))).includes('stub'));
  await t.click('#b-preview');
  ok('«Приклад для учня» показує 12 питань', (await t.$$('.b-preview li')).length === 12);
  if (process.env.SHOT) await t.screenshot({ path: process.env.SHOT, fullPage: true }); // огляд верстки 360 px
  await t.click('#b-next2'); await t.click('#b-save');
  await t.waitForSelector('.test-list', { timeout: 10000 }); await t.waitForTimeout(300);
  const H = SHEET.tests[0], row = SHEET.tests[SHEET.tests.length - 1];
  const saved = JSON.parse(row[H.indexOf('plan')] || '{}');
  ok('збережено план на 12 слів і зведення topics / wordIds / size / genre', saved.blocks && saved.blocks.reduce((s, x) => s + x.count, 0) === 12 &&
    row[H.indexOf('size')] === '12' && row[H.indexOf('topics')] === 'apostrophe' && row[H.indexOf('wordIds')].split(';').length >= 12, JSON.stringify(row));
  ok('контрольна одразу готова й показує посилання', /\/c\/SHEET.*t=q-/.test(await t.textContent('.test-list')) || !!(await t.$('.test-list .link-row')));
  // пропозиція: час і складність змінюють кількість, жанри й частку винятків
  const variants = await t.evaluate(() => {
    const bank = window.Pravopys.content.state.data.words.filter(w => w.admitted);
    const f = (level, minutes) => {
      const pl = window.Pravopys.genres.propose({ topics: [], level, minutes, size: 12 }, bank);
      return { n: pl.blocks.reduce((s, b) => s + b.count, 0), g: pl.blocks.map(b => b.genre).join('+'),
        ex: pl.blocks[0].items.filter(id => bank.find(w => w.id === id).isException).length / pl.blocks[0].items.length };
    };
    return { e5: f('easy', 5), e10: f('easy', 10), e15: f('easy', 15), n10: f('normal', 10), h10: f('hard', 10), none: f('normal', 0) };
  });
  ok('час 5 / 10 / 15 хв змінює кількість', variants.e5.n < variants.e10.n && variants.e10.n < variants.e15.n, JSON.stringify(variants));
  ok('складність змінює жанри: легше — choose, звичайно — + spot, складніше — + type', variants.e10.g === 'choose' &&
    variants.n10.g === 'choose+spot' && /^choose\+spot\+type/.test(variants.h10.g), JSON.stringify(variants));
  ok('складність змінює частку винятків (легше < складніше)', variants.e10.ex <= variants.h10.ex, JSON.stringify(variants));
  ok('без часу — 12 слів', variants.none.n === 12);

  ok('без помилок у консолі', !errs.length, errs.join(' | '));
  await b.close();
  res.forEach(x => console.log(x.join('  '))); console.log(res.filter(x => x[0] === 'FAIL').length + ' fail / ' + res.length);
})().catch(e => { res.forEach(x => console.log(x.join('  '))); console.log(e.message.split('\n')[0]); process.exit(1); });
