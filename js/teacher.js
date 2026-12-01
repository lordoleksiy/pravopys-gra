/*
 * teacher.js — кабінет вчителя #/teacher (ТЗ § 5.8).
 * Стан 1 — не виконано вхід; стан 2 — простору немає (створення з прогресом);
 * стан 3 — вкладки «Клас», «Результати», «Контент», «Простір».
 * google.js і qrcode.js вантажаться лише тут, при першому відкритті кабінету.
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var SOURCE = { sheet: 'Таблиця простору', cache: 'кеш (остання завантажена Таблиця)', bundled: 'вбудована копія (data/bundled.js)', none: 'немає даних' };
  var MODE_TITLE = { quiz: 'Контрольна', team: 'Команди', test: 'Тест', training: 'Тренування' };
  var TABS = [['class', 'Клас'], ['results', 'Результати'], ['content', 'Контент'], ['space', 'Простір']];

  var T = {
    phase: 'login',   // login | busy | empty | creating | ready
    message: '',      // пояснення на екрані входу (помилка, вихід)
    busy: '',
    ws: null,         // { folderId, contentId, formId, settings, warnings }
    user: null,
    tab: P.store.get('teacher.tab', 'class'),
    steps: {},        // id → { status, detail }
    stepsError: '',
    results: null, resultsError: '', resultsLoading: false, resultsAt: 0,
    filters: { className: '', topic: '' },
    checking: false
  };
  var view = { el: null, setScreen: null };

  /* ---------- ліниве завантаження ---------- */

  var libs = null;
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Не вдалося завантажити ' + src)); };
      document.head.appendChild(s);
    });
  }
  function loadLibs() {
    if (P.google && P.qr) return Promise.resolve();
    if (!libs) {
      libs = Promise.all([P.google ? null : loadScript('js/google.js'), P.qr ? null : loadScript('js/vendor/qrcode.js')])
        .catch(function (e) { libs = null; throw e; });
    }
    return libs;
  }

  /* ---------- допоміжне ---------- */

  function $(id) { return document.getElementById(id); }

  function head(sub) {
    return '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a>' +
      '<h1 class="bar-title">Кабінет вчителя</h1></header>' + (sub || '');
  }

  function classLink() {
    if (!T.ws) return '';
    var k = String(P.store.get('teacher.className', '') || '').trim();
    var base = location.href.split('#')[0].split('?')[0].replace(/index\.html$/, '');
    return base + '#/c/' + T.ws.contentId + (k ? '?k=' + encodeURIComponent(k) : '');
  }

  function isAuth(e) { return e && e.code === 'auth'; }

  function toLogin(msg) {
    T.phase = 'login';
    T.message = msg || '';
    draw();
  }

  function fail(e) {
    if (isAuth(e)) { toLogin(e.message); return true; }
    return false;
  }

  /* ---------- рендер ---------- */

  function render(el, setScreen, soft) {
    view.el = el; view.setScreen = setScreen;
    if (soft) {
      // Оновився контент: перемальовуємо лише вкладку «Контент».
      var holder = $('teacher-data');
      if (holder && T.phase === 'ready' && T.tab === 'content') { holder.innerHTML = dataHtml(); bindData(); }
      return;
    }
    draw();
  }

  function draw() {
    if (!view.setScreen) return;
    var html;
    switch (T.phase) {
      case 'busy': html = head('<div class="card tsec"><p class="busy">' + esc(T.busy) + '</p></div>'); break;
      case 'empty': case 'creating': html = head(createHtml()); break;
      case 'ready': html = head(readyHtml()); break;
      default: html = head(loginHtml());
    }
    view.setScreen('teacher', html, true);
    bind();
  }

  function loginHtml() {
    var why = P.google ? P.google.unavailableReason() : '';
    return '<section class="card tsec teacher-intro">' +
      '<p class="lead">Ваші контент і результати зберігаються у вашому Google Диску. Сайт бачить лише файли, які сам створив.</p>' +
      (T.message ? '<p class="t-msg" role="alert">' + esc(T.message) + '</p>' : '') +
      (why ? '<p class="t-msg">' + esc(why) + '</p>' : '') +
      '<button class="btn btn-google" type="button" id="t-login"' + (why ? ' disabled' : '') + '>' +
      '<span class="g-mark" aria-hidden="true"><svg viewBox="0 0 18 18" width="18" height="18"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.96 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/></svg></span>' +
      'Увійти через Google</button>' +
      '<p class="t-small"><a href="privacy.html">Конфіденційність →</a></p></section>';
  }

  function stepsHtml() {
    return '<ol class="steps">' + P.google.STEPS.map(function (s) {
      var st = T.steps[s[0]] || {};
      var mark = st.status === 'ok' ? '✓' : st.status === 'fail' ? '✗' : st.status === 'run' ? '…' : '·';
      return '<li class="step step-' + (st.status || 'wait') + '"><span class="step-mark" aria-hidden="true">' + mark + '</span>' +
        '<span><b>' + esc(s[1]) + '</b>' + (st.detail ? '<small class="step-detail">' + esc(st.detail) + '</small>' : '') + '</span></li>';
    }).join('') + '</ol>';
  }

  function createHtml() {
    var creating = T.phase === 'creating';
    var partial = T.ws && (T.ws.folderId || T.ws.contentId || T.ws.formId);
    var started = Object.keys(T.steps).length > 0;
    return '<section class="card tsec">' +
      '<h2>Робочий простір</h2>' +
      '<p>Сайт створить у вашому Диску папку «Правопис-гра» з Таблицею контенту (заповненою темами) і Формою результатів, ' +
      'опублікує Форму й перевірить надсилання тестовим записом. Це займає до хвилини.</p>' +
      (started ? stepsHtml() : '') +
      (T.stepsError ? '<p class="t-msg" role="alert">' + esc(T.stepsError) + '</p>' : '') +
      '<button class="btn btn-primary" type="button" id="t-create"' + (creating ? ' disabled' : '') + '>' +
      (creating ? 'Створюємо…' : T.stepsError || partial ? 'Продовжити' : 'Створити робочий простір') + '</button>' +
      (T.stepsError || partial ? '<p class="hint">Уже створене не дублюється.</p>' : '') +
      '</section>' + accountLine();
  }

  function accountLine() {
    return '<p class="t-small">' + (T.user && T.user.emailAddress ? 'Акаунт: ' + esc(T.user.emailAddress) + ' · ' : '') +
      '<button class="link-btn" type="button" id="t-logout">Вийти</button></p>';
  }

  function readyHtml() {
    var tabs = '<nav class="tabs" role="tablist" aria-label="Розділи кабінету">' + TABS.map(function (t) {
      var on = T.tab === t[0];
      return '<button class="tab' + (on ? ' tab-on' : '') + '" role="tab" type="button" aria-selected="' + on + '" data-tab="' + t[0] + '">' +
        esc(t[1]) + '</button>';
    }).join('') + '</nav>';
    var warn = (T.ws.warnings || []).map(function (w) { return '<p class="t-msg">' + esc(w) + '</p>'; }).join('');
    var body;
    switch (T.tab) {
      case 'results': body = resultsHtml(); break;
      case 'content': body = contentHtml(); break;
      case 'space': body = spaceHtml(); break;
      default: body = classHtml();
    }
    return tabs + warn + '<div class="tab-body" role="tabpanel">' + body + '</div>';
  }

  /* ---------- вкладка «Клас» ---------- */

  function classHtml() {
    var link = classLink();
    var k = P.store.get('teacher.className', '') || '';
    return '<section class="card tsec">' +
      '<h2>Посилання класу</h2>' +
      '<p class="hint">Надішліть його учням або покажіть QR. Учні грають без входу; телефон запамʼятає клас.</p>' +
      '<label class="field"><span>Клас (необовʼязково)</span><input id="t-class" maxlength="12" placeholder="5-А" value="' + esc(k) + '"></label>' +
      '<div class="link-row"><input class="link-out" id="t-link" readonly value="' + esc(link) + '" aria-label="Посилання класу">' +
      '<button class="btn btn-primary" type="button" id="t-copy">Копіювати</button></div>' +
      '<p class="copy-status" id="t-copied" role="status"></p>' +
      '<div class="qr-box" id="t-qr">' + qrHtml(link) + '</div>' +
      '</section>' +
      '<section class="card tsec"><h2>Файли в Диску</h2><div class="btn-row">' +
      '<a class="btn btn-milk" href="' + esc(P.google.sheetUrl(T.ws.contentId)) + '" target="_blank" rel="noopener">Відкрити Таблицю контенту</a>' +
      '<a class="btn btn-milk" href="' + esc(P.google.formEditUrl(T.ws.formId)) + '" target="_blank" rel="noopener">Відкрити Форму</a>' +
      '</div></section>';
  }

  function qrHtml(link) {
    try { return P.qr.svg(link, { label: 'QR-код посилання класу' }); } catch (e) { return '<p class="hint">QR недоступний: ' + esc(e.message) + '</p>'; }
  }

  function bindClass() {
    var inp = $('t-class');
    if (!inp) return;
    inp.addEventListener('input', function () {
      P.store.set('teacher.className', inp.value.trim());
      var link = classLink();
      $('t-link').value = link;
      $('t-qr').innerHTML = qrHtml(link);
      $('t-copied').textContent = '';
    });
    $('t-copy').addEventListener('click', function () {
      var out = $('t-copied'), link = $('t-link');
      function done() { out.textContent = '✓ Скопійовано'; }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(link.value).then(done, function () { link.select(); out.textContent = 'Виділено — натисніть Ctrl+C'; });
      } else {
        link.select();
        try { document.execCommand('copy'); done(); } catch (e) { out.textContent = 'Виділено — натисніть Ctrl+C'; }
      }
    });
  }

  /* ---------- вкладка «Результати» ---------- */

  function topicTitle(id) {
    var t = P.content.topic(id);
    return t ? t.title : id;
  }

  /**
   * Код перевірки рахується від дати проходження, якої немає у Формі (вона
   * могла бути раніше за надсилання з outbox). Пробуємо дату запису й 31 день до неї.
   */
  function verify(r) {
    if (!r.check || !r.score) return null;
    var d = new Date(r.createTime || Date.now());
    for (var i = 0; i <= 31; i++) {
      var day = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i);
      var date = P.grade.today(day);
      if (P.grade.checkCode({ name: r.name, topic: r.topic, room: r.room, score: r.score, date: date }) === String(r.check).toUpperCase()) {
        return date;
      }
    }
    return false;
  }

  function resultsHtml() {
    var top = '<div class="res-top"><button class="btn btn-milk" type="button" id="t-reload"' +
      (T.resultsLoading ? ' disabled' : '') + '>' + (T.resultsLoading ? 'Завантаження…' : 'Оновити') + '</button>' +
      (T.resultsAt ? '<small>оновлено ' + esc(P.ui.fmtTime(T.resultsAt)) + '</small>' : '') + '</div>';
    if (T.resultsError) return top + '<p class="t-msg" role="alert">' + esc(T.resultsError) + '</p>';
    if (!T.results) return top + '<p class="hint">Завантаження результатів…</p>';

    var rows = T.results.filter(function (r) { return r.mode !== 'test'; });
    var classes = {}, topics = {};
    rows.forEach(function (r) { if (r.className) classes[r.className] = 1; if (r.topic) topics[r.topic] = 1; });
    var f = T.filters;
    var shown = rows.filter(function (r) {
      return (!f.className || r.className === f.className) && (!f.topic || r.topic === f.topic);
    });
    function opts(map, cur, label) {
      return '<option value="">' + label + '</option>' + Object.keys(map).sort().map(function (v) {
        return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label === 'Усі теми' ? topicTitle(v) : v) + '</option>';
      }).join('');
    }
    var filters = '<div class="filters">' +
      '<label class="field"><span>Клас</span><select id="f-class">' + opts(classes, f.className, 'Усі класи') + '</select></label>' +
      '<label class="field"><span>Тема</span><select id="f-topic">' + opts(topics, f.topic, 'Усі теми') + '</select></label></div>';

    var body = shown.map(function (r) {
      var v = verify(r);
      var code = v === null ? '—' : v ? '<span class="ok-mark" title="Код збігається (дата ' + esc(v) + ')">✓</span>'
        : '<span class="bad-mark" title="Код не збігається">✗</span>';
      // Бали й код — поруч з імʼям, щоб на телефоні їх було видно без прокрутки таблиці.
      return '<tr><td>' + esc(r.name || '') + '</td><td class="num"><b>' + esc(r.score || '') + '</b>' +
        (r.total && r.total !== '12' ? '<small>/' + esc(r.total) + '</small>' : '') + '</td><td class="num">' + code + '</td><td>' +
        esc(r.className || '') + '</td><td>' + esc(topicTitle(r.topic || '')) + '</td><td>' + esc(P.ui.fmtTime(r.createTime)) +
        '</td><td>' + esc(MODE_TITLE[r.mode] || r.mode || '') + '</td><td>' + esc(r.room || '') + '</td><td>' + esc(r.team || '') + '</td></tr>';
    }).join('');
    return top + filters +
      '<p class="hint">Записів: ' + shown.length + (shown.length !== rows.length ? ' з ' + rows.length : '') +
      '. Тестові записи приховано. ✓ — код перевірки збігається.</p>' +
      '<div class="table-wrap"><table class="ttable res-table"><thead><tr><th>Імʼя</th><th class="num">Бали</th><th class="num">Код</th>' +
      '<th>Клас</th><th>Тема</th><th>Дата</th><th>Режим</th><th>Кімната</th><th>Команда</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="9">Поки що немає результатів. Учні надсилають їх кнопкою «Надіслати вчителю» після контрольної.</td></tr>') +
      '</tbody></table></div>';
  }

  function loadResults() {
    if (T.resultsLoading) return;
    T.resultsLoading = true;
    T.resultsError = '';
    if (T.tab === 'results') draw();
    var settingsP = T.ws.settings ? Promise.resolve(T.ws.settings) : P.google.readSettings(T.ws.contentId);
    settingsP.then(function (s) {
      if (!s) throw new Error('Лист settings порожній. Натисніть «Перевірити простір» на вкладці «Простір».');
      T.ws.settings = s;
      return P.google.responses(s.formId || T.ws.formId, s);
    }).then(function (list) {
      list.sort(function (a, b) { return String(b.createTime).localeCompare(String(a.createTime)); });
      T.results = list;
      T.resultsAt = Date.now();
    }, function (e) {
      if (fail(e)) return;
      T.resultsError = 'Не вдалося прочитати результати: ' + e.message;
    }).then(function () {
      T.resultsLoading = false;
      if (T.phase === 'ready' && T.tab === 'results') draw();
    });
  }

  function bindResults() {
    var b = $('t-reload');
    if (!b) return;
    b.addEventListener('click', loadResults);
    var fc = $('f-class'), ft = $('f-topic');
    if (fc) fc.addEventListener('change', function () { T.filters.className = fc.value; draw(); });
    if (ft) ft.addEventListener('change', function () { T.filters.topic = ft.value; draw(); });
  }

  /* ---------- вкладка «Контент» ---------- */

  function issuesList(items, empty) {
    if (!items.length) return '<p class="ok-line">' + empty + '</p>';
    return '<ul class="issues">' + items.map(function (x) {
      return '<li><b>' + esc(x.where) + ':</b> ' + esc(x.msg) + '</li>';
    }).join('') + '</ul>';
  }

  function dataHtml() {
    var st = P.content.state, d = st.data, c = P.content.cfg();
    var sheetLine = esc(st.sheet.status === 'ok' ? 'завантажено' : st.sheet.status === 'loading' ? 'завантаження…' :
      st.sheet.status === 'error' ? 'помилка: ' + st.sheet.message : st.sheet.message || '—');

    var topicsRows = d.topics.map(function (t) {
      var s = d.stats[t.id] || { total: 0, verified: 0, exceptions: 0 };
      var ok = s.verified >= c.quizSize;
      return '<tr><td><span class="dot" style="background:' + t.hex + '"></span>' + esc(t.title) +
        ' <small>(' + esc(t.id) + ')</small></td><td>' + s.total + '</td><td>' + s.verified + '</td><td>' +
        s.exceptions + '</td><td>' + (ok ? '<span class="chip chip-ok">так</span>' :
          '<span class="chip chip-warn">ні, потрібно ≥ ' + c.quizSize + '</span>') + '</td></tr>';
    }).join('');

    var unverified = d.words.filter(function (w) { return !w.verified; });
    // Помилки вбудованої копії — справа розробника; вчителю показуємо помилки його Таблиці.
    var errs = d.errors.filter(function (e) { return e.src === 'sheet'; });
    var warns = d.warnings.filter(function (e) { return e.src === 'sheet'; });

    return '<section class="card tsec"><h2>Джерело даних</h2><dl class="kv">' +
      '<dt>Зараз</dt><dd>' + esc(SOURCE[st.source] || st.source) + '</dd>' +
      '<dt>Оновлено</dt><dd>' + esc(P.ui.fmtTime(st.updatedAt)) + '</dd>' +
      '<dt>Таблиця</dt><dd>' + sheetLine + '</dd>' +
      '<dt>Версія контенту</dt><dd>v' + esc(d.version) + '</dd></dl>' +
      '<button class="btn btn-milk" type="button" id="t-refresh">Оновити з Таблиці</button>' +
      '</section>' +
      '<section class="card tsec"><h2>Теми</h2><div class="table-wrap"><table class="ttable"><thead><tr>' +
      '<th>Тема</th><th>Слів</th><th>Перевірено</th><th>Винятків</th><th>Контрольна</th></tr></thead><tbody>' +
      (topicsRows || '<tr><td colspan="5">Немає тем</td></tr>') + '</tbody></table></div></section>' +
      '<section class="card tsec"><h2>Помилки <span class="chip">' + errs.length + '</span></h2>' +
      '<p class="hint">Ці рядки пропущено — гра працює без них.</p>' +
      issuesList(errs, 'Помилок немає ✓') + '</section>' +
      '<section class="card tsec"><h2>Попередження <span class="chip">' + warns.length + '</span></h2>' +
      issuesList(warns, 'Попереджень немає ✓') + '</section>' +
      '<section class="card tsec"><h2>Неперевірені слова <span class="chip">' + unverified.length + '</span></h2>' +
      '<p class="hint">Вони є лише в тренуванні. Звірте з PDF правопису й поставте verified = TRUE та verifiedBy.</p>' +
      (unverified.length ? '<ul class="issues">' + unverified.map(function (w) {
        return '<li><b>' + esc(w.full) + '</b> — ' + esc(w.id) + ' · ' + esc(w.paragraph) + ' <small>(' + esc(w.where) + ')</small></li>';
      }).join('') + '</ul>' : '<p class="ok-line">Усі слова перевірені ✓</p>') + '</section>';
  }

  function contentHtml() {
    var topics = P.content.topics();
    return '<div id="teacher-data">' + dataHtml() + '</div>' +
      '<section class="card tsec"><h2>Перевірити код результату</h2>' +
      '<p class="hint">Для скриншота екрана результату.</p>' +
      '<form id="check-form" class="form-grid" novalidate>' +
      '<label class="field"><span>Імʼя учня (як у результаті)</span><input name="name" required></label>' +
      '<label class="field"><span>Тема</span><select name="topic">' + topics.map(function (t) {
        return '<option value="' + esc(t.id) + '">' + esc(t.title) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="field"><span>Код кімнати (якщо був)</span><input name="room" inputmode="numeric"></label>' +
      '<label class="field"><span>Бали</span><input name="score" type="number" min="1" max="12" required></label>' +
      '<label class="field"><span>Дата</span><input name="date" type="date" value="' + P.grade.today() + '" required></label>' +
      '<label class="field"><span>Код перевірки</span><input name="code" maxlength="6" autocapitalize="characters" required></label>' +
      '<button class="btn btn-primary" type="submit">Перевірити</button>' +
      '</form><p id="check-out" class="check-out" role="status"></p></section>';
  }

  function bindData() {
    var b = $('t-refresh');
    if (b) b.addEventListener('click', function () {
      b.disabled = true;
      b.textContent = 'Завантаження…';
      P.content.refresh();
    });
  }

  function bindContent() {
    bindData();
    var form = $('check-form');
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, out = $('check-out');
      var code = f.code.value.trim().toUpperCase();
      if (!f.name.value.trim() || !f.score.value || !code) {
        out.className = 'check-out bad';
        out.textContent = 'Заповніть імʼя, бали й код.';
        return;
      }
      var expected = P.grade.checkCode({ name: f.name.value, topic: f.topic.value, room: f.room.value, score: f.score.value, date: f.date.value });
      out.className = 'check-out ' + (expected === code ? 'ok' : 'bad');
      out.textContent = expected === code ? '✓ Код збігається: результат справжній.' : '✗ Код не збігається. Перевірте написання імені, бали й дату.';
    });
  }

  /* ---------- вкладка «Простір» ---------- */

  function spaceHtml() {
    var ws = T.ws, started = Object.keys(T.steps).length > 0;
    return '<section class="card tsec"><h2>Акаунт</h2><dl class="kv">' +
      '<dt>Google</dt><dd>' + esc(T.user ? (T.user.displayName || '') + (T.user.emailAddress ? ' · ' + T.user.emailAddress : '') : '—') + '</dd>' +
      '<dt>Папка</dt><dd><a href="' + esc(P.google.folderUrl(ws.folderId)) + '" target="_blank" rel="noopener">Правопис-гра</a></dd>' +
      '<dt>Таблиця</dt><dd><a href="' + esc(P.google.sheetUrl(ws.contentId)) + '" target="_blank" rel="noopener">контент</a></dd>' +
      '<dt>Форма</dt><dd><a href="' + esc(P.google.formEditUrl(ws.formId)) + '" target="_blank" rel="noopener">результати</a></dd>' +
      '</dl></section>' +
      '<section class="card tsec"><h2>Перевірити простір</h2>' +
      '<p class="hint">Перевіряє доступ, публікацію Форми, лист settings і робить тестовий запис. Те, що можна, виправляє автоматично: ' +
      'відновлює settings, створює нову Форму, якщо стару видалено. Посилання класу не змінюється.</p>' +
      (started ? stepsHtml() : '') +
      (T.stepsError ? '<p class="t-msg" role="alert">' + esc(T.stepsError) + '</p>' : '') +
      (T.checkedOk ? '<p class="ok-line">Простір у порядку ✓</p>' : '') +
      '<button class="btn btn-primary" type="button" id="t-check"' + (T.checking ? ' disabled' : '') + '>' +
      (T.checking ? 'Перевіряємо…' : 'Перевірити простір') + '</button></section>' +
      '<section class="card tsec"><h2>Вийти</h2>' +
      '<p class="hint">Відкликає доступ сайту до вашого Диска на цьому пристрої. Файли лишаються в Диску; увійшовши знову, ви побачите той самий простір.</p>' +
      '<button class="btn btn-milk" type="button" id="t-logout">Вийти</button></section>';
  }

  function bindSpace() {
    var b = $('t-check');
    if (b) b.addEventListener('click', function () { runEnsure(false); });
  }

  /* ---------- дії ---------- */

  function onStep(id, status, detail) {
    T.steps[id] = { status: status, detail: detail || '' };
    draw();
  }

  /** create=true — «Створити/Продовжити»; false — «Перевірити простір». */
  function runEnsure(create) {
    T.steps = {};
    T.stepsError = '';
    T.checkedOk = false;
    if (create) T.phase = 'creating'; else T.checking = true;
    draw();
    P.google.ensure(onStep, { create: create }).then(function (ws) {
      T.ws = ws;
      T.checking = false;
      if (create) { T.phase = 'ready'; T.tab = 'class'; T.steps = {}; }
      else T.checkedOk = true;
      T.results = null;
      useWorkspace();
      draw();
    }, function (e) {
      T.checking = false;
      if (fail(e)) return;
      if (e.ws) T.ws = T.ws && T.phase === 'ready' ? T.ws : e.ws;
      if (create) T.phase = 'empty';
      T.stepsError = e.message || String(e);
      draw();
    });
  }

  /** Пристрій вчителя показує його ж контент (вкладка «Контент», гра). */
  function useWorkspace() {
    var cur = P.content.workspace();
    if (!cur || cur.id !== T.ws.contentId) P.content.setWorkspace(T.ws.contentId, P.store.get('teacher.className', '') || '');
    P.content.refresh();
  }

  function isComplete(ws) {
    return !!(ws.contentId && ws.filled && ws.formId && P.content.formFromSettings(ws.settings));
  }

  function login() {
    T.phase = 'busy';
    T.busy = 'Вхід…';
    T.message = '';
    draw();
    P.google.signIn().then(function () {
      T.busy = 'Шукаємо ваш робочий простір…';
      draw();
      return Promise.all([P.google.find(), P.google.account().catch(function () { return null; })]);
    }).then(function (r) {
      T.ws = r[0];
      T.user = r[1];
      T.steps = {};
      T.stepsError = '';
      if (isComplete(T.ws)) {
        T.phase = 'ready';
        useWorkspace();
      } else {
        T.phase = 'empty';
      }
      draw();
    }, function (e) {
      toLogin(e.message || String(e));
    });
  }

  function logout() {
    if (!window.confirm('Вийти з кабінету? Доступ сайту буде відкликано, файли лишаться у вашому Диску.')) return;
    P.google.signOut().then(function () {
      ['teacher.tab', 'teacher.className'].forEach(function (k) { P.store.remove(k); });
      T.ws = null; T.user = null; T.results = null; T.steps = {}; T.stepsError = ''; T.tab = 'class';
      toLogin('Ви вийшли. Файли лишились у Google Диску.');
    });
  }

  function bind() {
    var b = $('t-login');
    if (b) b.addEventListener('click', login);
    var c = $('t-create');
    if (c) c.addEventListener('click', function () { runEnsure(true); });
    Array.prototype.forEach.call(document.querySelectorAll('#t-logout'), function (x) { x.addEventListener('click', logout); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      t.addEventListener('click', function () {
        T.tab = t.getAttribute('data-tab');
        P.store.set('teacher.tab', T.tab);
        if (T.tab !== 'space') { T.steps = {}; T.stepsError = ''; T.checkedOk = false; }
        draw();
        if (T.tab === 'results' && !T.results && !T.resultsLoading) loadResults();
      });
    });
    if (T.phase === 'ready') {
      if (T.tab === 'class') bindClass();
      else if (T.tab === 'results') { bindResults(); if (!T.results && !T.resultsLoading && !T.resultsError) loadResults(); }
      else if (T.tab === 'content') bindContent();
      else if (T.tab === 'space') bindSpace();
    }
  }

  /* ---------- вхід у маршрут ---------- */

  function enter(el, setScreen, soft) {
    view.el = el; view.setScreen = setScreen;
    if (soft) { render(el, setScreen, true); return; }
    window.scrollTo(0, 0);
    if (P.google && P.qr) {
      if (T.phase !== 'login' && !P.google.signedIn() && T.phase !== 'busy') T.phase = 'login';
      draw();
      return;
    }
    setScreen('teacher', head('<div class="card tsec"><p class="busy">Завантаження кабінету…</p></div>'), true);
    loadLibs().then(draw, function (e) {
      setScreen('teacher', head('<div class="card tsec"><p class="t-msg">' + esc(e.message) +
        '. Перевірте інтернет і оновіть сторінку.</p></div>'), true);
    });
  }

  P.teacher = { render: enter, verify: verify };
})(window.Pravopys = window.Pravopys || {});
