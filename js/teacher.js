/*
 * teacher.js — кабінет вчителя #/teacher (ТЗ § 5.8).
 * Стан 1 — не виконано вхід; стан 2 — Диск не підключено (створення з прогресом);
 * стан 3 — картка «3 кроки» і вкладки «Контрольні», «Результати», «Слова», «Налаштування».
 * Конструктор контрольних (ТЗ § 9.5) і форма «Додати слово» з автоперевіркою (§ 9.6) — тут же.
 * google.js, wordcheck.js і qrcode.js вантажаться лише тут, при першому відкритті кабінету.
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var NOTHING = P.util.NOTHING;
  var TABS = [['tests', 'Контрольні'], ['results', 'Результати'], ['classes', 'Класи'], ['words', 'Слова'], ['settings', 'Налаштування']];
  var DICTS = [['r2u.org.ua', 'https://r2u.org.ua/s?w='], ['goroh.pp.ua', 'https://goroh.pp.ua/Тлумачення/']];

  var savedTab = P.store.get('teacher.tab', 'tests');
  var T = {
    phase: 'login',   // login | busy | empty | creating | ready
    message: '',      // пояснення на екрані входу (помилка, вихід)
    busy: '',
    ws: null,         // { folderId, contentId, formId, settings, warnings }
    user: null,
    tab: TABS.some(function (t) { return t[0] === savedTab; }) ? savedTab : 'tests',
    steps: {},        // id → { status, detail }
    stepsError: '',
    results: null, resultsError: '', resultsLoading: false, resultsAt: 0,
    filters: { className: '', quiz: '', topic: '', all: false },
    checking: false, checkedOk: false,
    builder: null,    // конструктор контрольної: { id?, title, topics, size, mode, wordIds, error }
    openTest: '',     // id контрольної з розгорнутим посиланням / QR
    wordForm: null,   // форма «Додати слово»
    aiForm: null,     // ШІ-помічник: { topic, count, wish, key, items, error }
    emojiFor: '',     // id слова з відкритим вибором емоджі
    emojiPick: null,  // { list, loading, error, own } — пропозиції ШІ й своє емоджі
    selWords: {},     // id → true: слова, вибрані галочками для видалення
    delTopic: '',     // id власної теми, для якої показано підтвердження видалення
    roster: null,     // список класів (ТЗ § 9.10): [{ className, order, lastName, firstName, key }]
    rosterError: '',
    classForm: null,  // імпорт класу: { orig, name, text, file, items: [{ name, ok, on }], error, reading }
    note: '',         // коротке повідомлення над вкладкою (збережено, перевірено…)
    working: ''       // дія, що триває (запис у Таблицю, автоперевірка)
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
  function loaded() { return !!(P.google && P.qr && P.wordcheck && P.ai && P.classImport && P.textSource); }
  function loadLibs() {
    if (loaded()) return Promise.resolve();
    if (!libs) {
      libs = Promise.all([P.google ? null : loadScript('js/google.js'), P.qr ? null : loadScript('js/vendor/qrcode.js'),
        P.wordcheck ? null : loadScript('js/wordcheck.js'), P.classImport ? null : loadScript('js/classimport.js')])
        .then(function () { return Promise.all([P.ai ? null : loadScript('js/ai.js'), P.textSource ? null : loadScript('js/textsource.js')]); })
        .catch(function (e) { libs = null; throw e; });
    }
    return libs;
  }

  /* ---------- допоміжне ---------- */

  function $(id) { return document.getElementById(id); }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function on(id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); }

  function head(sub) {
    return '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a>' +
      '<h1 class="bar-title">Кабінет вчителя</h1></header>' + (sub || '');
  }

  function className() { return String(P.store.get('teacher.className', '') || '').trim(); }

  /** Посилання для учнів (ТЗ § 7.3); testId — посилання контрольної. */
  function studentLink(testId, cls) {
    if (!T.ws) return '';
    var k = cls != null ? cls : className();
    var base = location.href.split('#')[0].split('?')[0].replace(/index\.html$/, '');
    var qs = [];
    if (k) qs.push('k=' + encodeURIComponent(k));
    if (testId) qs.push('t=' + encodeURIComponent(testId));
    return base + '#/c/' + T.ws.contentId + (qs.length ? '?' + qs.join('&') : '');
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

  function topicTitle(id) {
    var t = P.content.topic(id);
    return t ? t.title : id;
  }

  function today() { return P.grade.today(); }

  function qrHtml(link, label) {
    try { return P.qr.svg(link, { label: label || 'QR-код посилання для учнів' }); }
    catch (e) { return '<p class="hint">QR недоступний: ' + esc(e.message) + '</p>'; }
  }

  function copyText(text, out) {
    function done() { if (out) out.textContent = '✓ Скопійовано'; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { if (out) out.textContent = 'Не вдалося — виділіть і скопіюйте вручну'; });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { if (out) out.textContent = 'Виділіть і скопіюйте вручну'; }
      document.body.removeChild(ta);
    }
  }

  /** QR на весь екран для проектора (ТЗ § 5.8). */
  function projector(link, title) {
    var box = document.createElement('div');
    box.className = 'projector';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'QR на весь екран');
    box.innerHTML = '<div class="projector-in"><h2>' + esc(title || 'Відскануйте QR') + '</h2>' +
      '<div class="projector-qr">' + qrHtml(link) + '</div><p class="projector-link">' + esc(link) + '</p>' +
      '<button class="btn btn-milk" type="button">Закрити (Esc)</button></div>';
    function close() {
      document.removeEventListener('keydown', onKey);
      if (box.parentNode) box.parentNode.removeChild(box);
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    box.querySelector('button').addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    document.body.appendChild(box);
    if (box.requestFullscreen) box.requestFullscreen().catch(function () {});
  }

  /** Блок «посилання + копіювати + QR + проектор». */
  function linkBlock(prefix, link, title) {
    return '<div class="link-row"><input class="link-out" id="' + prefix + '-link" readonly value="' + esc(link) + '" aria-label="Посилання">' +
      '<button class="btn btn-primary" type="button" data-copy="' + prefix + '">Копіювати</button>' +
      '<button class="btn btn-milk" type="button" data-proj="' + prefix + '" data-title="' + esc(title || '') + '">Показати на проекторі</button></div>' +
      '<p class="copy-status" id="' + prefix + '-copied" role="status"></p>' +
      '<div class="qr-box" id="' + prefix + '-qr">' + qrHtml(link) + '</div>';
  }

  function bindLinkBlocks() {
    all('[data-copy]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-copy');
        copyText($(p + '-link').value, $(p + '-copied'));
      });
    });
    all('[data-proj]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-proj');
        projector($(p + '-link').value, b.getAttribute('data-title'));
      });
    });
  }

  /** Після запису в Таблицю: перечитати її, доки зміна не стане видимою (gviz інколи відстає на секунди). */
  function refreshUntil(pred, tries) {
    tries = tries == null ? 4 : tries;
    return P.content.refresh(true).then(function () {
      if (pred() || tries <= 0) return;
      return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return refreshUntil(pred, tries - 1); });
    });
  }

  /** Обгортка для дій, що пишуть у Таблицю: показує «працюємо…», ловить помилки. */
  function act(label, fn) {
    if (T.working) return Promise.resolve();
    T.working = label;
    T.note = '';
    draw();
    return Promise.resolve().then(fn).then(function (note) {
      T.working = '';
      if (note) T.note = note;
      draw();
    }, function (e) {
      T.working = '';
      if (fail(e)) return;
      T.note = '✗ ' + (e && e.message || String(e));
      draw();
    });
  }

  /* ---------- рендер ---------- */

  function render(el, setScreen, soft) {
    view.el = el; view.setScreen = setScreen;
    if (soft) {
      // Оновився контент (Таблиця): перемальовуємо, якщо вчитель не заповнює форму.
      if (T.phase === 'ready' && !T.builder && !T.wordForm && !T.aiForm && !T.classForm && !T.emojiFor && !T.delTopic && !T.working) draw();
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
      '<p class="lead">Ваші слова, контрольні й результати учнів зберігаються у вашому Google Диску. Сайт бачить лише файли, які сам створив.</p>' +
      (T.message ? '<p class="t-msg" role="alert">' + esc(T.message) + '</p>' : '') +
      (why ? '<p class="t-msg">' + esc(why) + '</p>' : '') +
      '<button class="btn btn-google" type="button" id="t-login"' + (why ? ' disabled' : '') + '>' +
      '<span class="g-mark" aria-hidden="true"><svg viewBox="0 0 18 18" width="18" height="18"><path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/><path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.7H.96v2.33A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.96 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.28-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3-2.33z"/><path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3 2.33C4.67 5.16 6.66 3.58 9 3.58z"/></svg></span>' +
      (P.google && P.google.hint() ? 'Увійти як ' + esc(P.google.hint()) : 'Увійти через Google') + '</button>' +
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
      '<h2>Підключити Google Диск</h2>' +
      '<p>Сайт створить у вашому Диску папку «Правопис-гра» з Таблицею для ваших слів і контрольних та Формою результатів, ' +
      'опублікує Форму й перевірить надсилання тестовим записом. Це займає до хвилини. Вбудовані теми лишаються на сайті й оновлюються самі.</p>' +
      (started ? stepsHtml() : '') +
      (T.stepsError ? '<p class="t-msg" role="alert">' + esc(T.stepsError) + '</p>' : '') +
      '<button class="btn btn-primary" type="button" id="t-create"' + (creating ? ' disabled' : '') + '>' +
      (creating ? 'Підключаємо…' : T.stepsError || partial ? 'Продовжити' : 'Підключити Google Диск') + '</button>' +
      (T.stepsError || partial ? '<p class="hint">Уже створене не дублюється.</p>' : '') +
      '</section>' + accountLine();
  }

  function accountLine() {
    return '<p class="t-small">' + (T.user && T.user.emailAddress ? 'Акаунт: ' + esc(T.user.emailAddress) + ' · ' : '') +
      '<button class="link-btn" type="button" id="t-logout">Вийти</button></p>';
  }

  /** Справжні результати учнів (без тестових записів кабінету). */
  /**
   * Записи учнів без тестових. Одна спроба могла прийти кількома записами (sendBeacon, незавершена,
   * потім завершена — ТЗ § 7.4.1): лишаємо найповніший, «завершено» має перевагу.
   */
  function realResults() {
    var best = {}, out = [];
    function answered(r) { return r.words ? String(r.words).split(';').filter(Boolean).length : 0; }
    function better(a, b) {
      var ca = a.status !== 'unfinished', cb = b.status !== 'unfinished';
      if (ca !== cb) return ca;
      var d = answered(a) - answered(b);
      return d ? d > 0 : String(a.createTime) > String(b.createTime);
    }
    (T.results || []).forEach(function (r) {
      if (r.mode === 'test' || r.mode === 'ping') return;
      if (!r.attempt) { out.push(r); return; }
      var k = who(r).id + '|' + (r.quiz || r.topic) + '|' + r.attempt;
      if (!best[k] || better(r, best[k])) best[k] = r;
    });
    Object.keys(best).forEach(function (k) { out.push(best[k]); });
    return out.sort(function (a, b) { return String(b.createTime).localeCompare(String(a.createTime)); });
  }

  /** «не завершено (7 з 12)» і виходи зі сторінки (ТЗ § 7.4). */
  function stateOf(r) {
    var s = r.status === 'unfinished'
      ? '<span class="chip chip-warn">не завершено (' + String(r.words || '').split(';').filter(Boolean).length + ' з ' + esc(r.total || '') + ')</span>' : '';
    var n = parseInt(r.leaves, 10) || 0;
    return s + (n ? (s ? ' ' : '') + '<span title="Скільки разів учень виходив зі сторінки під час контрольної">виходів: ' + n + '</span>' : '');
  }

  /** Картка «3 кроки» (ТЗ § 3, § 5.8) — доки немає жодного результату. */
  function stepsCard() {
    if (!T.results || realResults().length) return '';
    return '<section class="card tsec three-steps" aria-label="З чого почати"><h2>З чого почати</h2><ol>' +
      '<li><b>Покажіть учням QR</b> — вкладка «Контрольні», кнопка «Показати на проекторі».</li>' +
      '<li><b>Учні грають</b> з телефонів без входу: тренування й контрольні.</li>' +
      '<li><b>Тут зʼявляться оцінки</b> — вкладка «Результати».</li></ol></section>';
  }

  function readyHtml() {
    var tabs = '<nav class="tabs" role="tablist" aria-label="Розділи кабінету">' + TABS.map(function (t) {
      var on = T.tab === t[0];
      return '<button class="tab' + (on ? ' tab-on' : '') + '" role="tab" type="button" aria-selected="' + on + '" data-tab="' + t[0] + '">' +
        esc(t[1]) + '</button>';
    }).join('') + '</nav>';
    var warn = (T.ws.warnings || []).map(function (w) { return '<p class="t-msg">' + esc(w) + '</p>'; }).join('');
    var note = T.working ? '<p class="t-note busy" role="status">' + esc(T.working) + '</p>'
      : T.note ? '<p class="t-note' + (/^✗/.test(T.note) ? ' t-note-bad' : '') + '" role="status">' + esc(T.note) + '</p>' : '';
    var body;
    switch (T.tab) {
      case 'results': body = resultsHtml(); break;
      case 'words': body = T.wordForm ? wordFormHtml() : T.aiForm ? aiHtml() : wordsHtml(); break;
      case 'settings': body = settingsHtml(); break;
      case 'classes': body = T.classForm ? classFormHtml() : classesHtml(); break;
      default: body = T.builder ? builderHtml() : testsHtml();
    }
    return stepsCard() + tabs + warn + note + '<div class="tab-body" role="tabpanel">' + body + '</div>';
  }

  /* ---------- вкладка «Контрольні» ---------- */

  function resultsCount(testId) {
    if (!T.results) return null;
    return realResults().filter(function (r) { return r.quiz === testId; }).length;
  }

  /** «Обери правильно × 6 + Знайди помилку × 3». */
  function planLine(q) {
    return q.plan.blocks.map(function (bl) {
      var d = P.genres.get(bl.genre);
      return (d ? d.title : bl.genre) + (q.plan.blocks.length > 1 ? ' × ' + bl.count : '');
    }).join(' + ');
  }

  function testsHtml() {
    var link = studentLink();
    var tests = P.content.tests();
    var list = tests.map(function (q) {
      var n = resultsCount(q.id);
      var open = T.openTest === q.id;
      return '<li class="test-item card">' +
        '<div class="test-head"><b>' + esc(q.title) + '</b>' +
        '<small>' + esc(planLine(q)) + ' · ' + q.size + ' ' + P.ui.plural(q.size, 'слово', 'слова', 'слів') +
        (q.wordIds.length > q.size ? ' з ' + q.wordIds.length + ' вибраних, у кожного свої' : q.wordIds.length ? ' (вибрані)' :
          ', ' + q.topics.map(topicTitle).map(esc).join(', ')) +
        (q.plan.minutes ? ' · ' + q.plan.minutes + ' хв' : '') +
        (q.createdAt ? ' · ' + esc(q.createdAt) : '') + (n != null ? ' · результатів: ' + n : '') + '</small>' +
        (q.ready ? '' : '<span class="chip chip-warn">' + esc(q.problems[0] || 'Замало перевірених слів: ' + q.have + ' із ' + q.need) + '</span>') + '</div>' +
        '<div class="btn-row btn-row-sm">' +
        '<button class="btn btn-milk" type="button" data-open-test="' + esc(q.id) + '">' + (open ? 'Сховати' : 'Посилання / QR') + '</button>' +
        '<button class="btn btn-milk" type="button" data-edit-test="' + esc(q.id) + '">Змінити</button>' +
        '<button class="btn btn-milk" type="button" data-copy-test="' + esc(q.id) + '">Копія</button>' +
        '<button class="btn btn-milk btn-danger" type="button" data-del-test="' + esc(q.id) + '">Видалити</button></div>' +
        (open ? linkBlock('q-' + q.id, studentLink(q.id, q.className || null), q.title) : '') +
        '</li>';
    }).join('');
    return '<section class="card tsec">' +
      '<h2>Посилання для учнів</h2>' +
      '<p class="hint">Надішліть його учням або покажіть QR. Учні грають без входу; телефон запамʼятає клас.</p>' +
      '<label class="field"><span>Клас (необовʼязково)</span><input id="t-class" maxlength="12" placeholder="5-А" list="t-class-list" value="' + esc(className()) + '"></label>' +
      '<datalist id="t-class-list">' + classNames().map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' +
      linkBlock('main', link, 'Правопис-гра') +
      '</section>' +
      '<section class="card tsec"><div class="sec-head"><h2>Контрольні</h2>' +
      '<button class="btn btn-primary" type="button" id="t-new-test">Нова контрольна</button></div>' +
      (list ? '<ul class="test-list">' + list + '</ul>' :
        '<p class="empty">Контрольних ще немає. Натисніть «Нова контрольна»: виберіть теми й кількість слів — і отримаєте посилання та QR саме для неї.</p>') +
      '</section>';
  }

  function bindTests() {
    var inp = $('t-class');
    if (inp) inp.addEventListener('input', function () {
      P.store.set('teacher.className', inp.value.trim());
      var link = studentLink();
      $('main-link').value = link;
      $('main-qr').innerHTML = qrHtml(link);
      $('main-copied').textContent = '';
    });
    bindLinkBlocks();
    on('t-new-test', 'click', function () { openBuilder(null, false); });
    all('[data-open-test]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-open-test');
        T.openTest = T.openTest === id ? '' : id;
        draw();
      });
    });
    all('[data-edit-test]').forEach(function (b) {
      b.addEventListener('click', function () { openBuilder(P.content.test(b.getAttribute('data-edit-test')), false); });
    });
    all('[data-copy-test]').forEach(function (b) {
      b.addEventListener('click', function () { openBuilder(P.content.test(b.getAttribute('data-copy-test')), true); });
    });
    all('[data-del-test]').forEach(function (b) {
      b.addEventListener('click', function () { deleteTest(b.getAttribute('data-del-test')); });
    });
  }

  /* ---------- видалення (ТЗ § 9.8) ---------- */

  var RESTORE_HINT = 'Відновити можна лише через історію версій Таблиці.';

  function rowsWord(n) { return n + ' ' + P.ui.plural(n, 'рядок', 'рядки', 'рядків'); }

  function deleteTest(id) {
    var q = P.content.test(id);
    if (!q) return;
    if (!window.confirm('Видалити контрольну «' + q.title + '» (1 рядок у Таблиці)? Результати учнів у Формі лишаться. ' + RESTORE_HINT)) return;
    act('Видаляємо контрольну…', function () {
      return P.google.deleteByIds(T.ws.contentId, { tests: [id] }).then(function () {
        return refreshUntil(function () { return !P.content.test(id); });
      }).then(function () {
        if (T.openTest === id) T.openTest = '';
        return '✓ Контрольну «' + q.title + '» видалено.';
      });
    });
  }

  /**
   * Як видалення слів зачепить контрольні з вибраними вручну словами:
   * { patches: { testId: { wordIds, size } }, drop: [testId] } — порожні контрольні видаляються разом зі словами.
   */
  function testsAfterWordDelete(wordIds) {
    var gone = {}, res = { patches: {}, drop: [], titles: [] };
    wordIds.forEach(function (x) { gone[x] = 1; });
    P.content.tests().forEach(function (q) {
      if (!q.wordIds.some(function (x) { return gone[x]; })) return;
      var left = q.wordIds.filter(function (x) { return !gone[x]; });
      if (!left.length) res.drop.push(q.id);
      else if (q.hasPlan) {
        // План: слово випадає з набору й закріплених; count не змінюється — якщо слів замало, контрольна «не готова» (§ 9.1).
        var plan = { blocks: q.plan.blocks.map(function (bl) {
          return { genre: bl.genre, count: bl.count, items: bl.items.filter(function (x) { return !gone[x]; }),
            fixed: bl.fixed.filter(function (x) { return !gone[x]; }) };
        }).filter(function (bl) { return bl.items.length; }) };
        if (q.plan.minutes) plan.minutes = q.plan.minutes;
        res.patches[q.id] = { wordIds: left.join(';'), plan: JSON.stringify(plan) };
      } else res.patches[q.id] = { wordIds: left.join(';'), size: String(Math.min(q.size, left.length)) };
      res.titles.push(q.title);
    });
    return res;
  }

  function deleteWords(ids) {
    ids = ids.filter(function (x) { var w = P.content.word(x); return w && w.own; });
    if (!ids.length) return;
    var aff = testsAfterWordDelete(ids);
    var one = ids.length === 1 ? P.content.word(ids[0]) : null;
    var msg = (one ? 'Видалити слово «' + one.full + '»' : 'Видалити вибрані слова') + ' (' + rowsWord(ids.length) + ' у Таблиці)?' +
      (aff.titles.length ? ' Їх буде прибрано з контрольних: ' + aff.titles.join(', ') + '.' +
        (aff.drop.length ? ' Контрольні без жодного слова буде видалено.' : '') : '') + ' ' + RESTORE_HINT;
    if (!window.confirm(msg)) return;
    act('Видаляємо ' + ids.length + ' ' + P.ui.plural(ids.length, 'слово', 'слова', 'слів') + '…', function () {
      var p = Object.keys(aff.patches).length ? P.google.updateMany(T.ws.contentId, 'tests', aff.patches) : Promise.resolve();
      return p.then(function () {
        return P.google.deleteByIds(T.ws.contentId, { words: ids, tests: aff.drop });
      }).then(function () {
        return refreshUntil(function () { return ids.every(function (x) { return !P.content.word(x); }); });
      }).then(function () {
        T.selWords = {};
        return '✓ Видалено слів: ' + ids.length + (aff.titles.length ? '; контрольні оновлено.' : '.');
      });
    });
  }

  /** Що видалиться разом з темою: правила, слова, контрольні з цією темою чи її словами. */
  function topicDeletion(topicId) {
    var d = P.content.state.data;
    var words = d.words.filter(function (w) { return w.topic === topicId && w.own; }).map(function (w) { return w.id; });
    var rules = d.rules.filter(function (r) { return r.topic === topicId && r.own; }).map(function (r) { return r.id; });
    var wset = {};
    words.forEach(function (x) { wset[x] = 1; });
    var tests = P.content.tests().filter(function (q) {
      return q.topics.indexOf(topicId) >= 0 || q.wordIds.some(function (x) { return wset[x]; });
    });
    return { words: words, rules: rules, tests: tests };
  }

  function deleteTopicHtml(t) {
    var x = topicDeletion(t.id), n = 1 + x.rules.length + x.words.length;
    return '<div class="del-confirm" role="alertdialog" aria-label="Видалити тему">' +
      '<p><b>Видалити тему «' + esc(t.title) + '»?</b> Разом з нею — правил: ' + x.rules.length + ', слів: ' + x.words.length +
      ' (' + rowsWord(n) + ' у Таблиці). ' + RESTORE_HINT + '</p>' +
      (x.tests.length ? '<p>Цю тему використовують контрольні — їх буде видалено теж (результати учнів у Формі лишаться):</p><ul>' +
        x.tests.map(function (q) { return '<li>' + esc(q.title) + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="btn-row btn-row-sm"><button class="btn btn-primary btn-danger-solid" type="button" id="dt-yes">' +
      (x.tests.length ? 'Видалити й контрольні' : 'Видалити') + '</button>' +
      '<button class="btn btn-milk" type="button" id="dt-no">Скасувати</button></div></div>';
  }

  function deleteTopic(topicId) {
    var t = P.content.topic(topicId);
    if (!t || !t.own) return;
    var x = topicDeletion(topicId);
    act('Видаляємо тему «' + t.title + '»…', function () {
      return P.google.deleteByIds(T.ws.contentId, {
        topics: [topicId], rules: x.rules, words: x.words, tests: x.tests.map(function (q) { return q.id; })
      }).then(function () {
        return refreshUntil(function () { return !P.content.topic(topicId); });
      }).then(function () {
        T.delTopic = '';
        T.selWords = {};
        return '✓ Тему «' + t.title + '» видалено' + (x.tests.length ? ' разом з контрольними: ' + x.tests.length : '') + '.';
      });
    });
  }

  /* ---------- «Нова контрольна»: мета → перегляд → проведення (ТЗ § 9.5) ---------- */

  var TIME_CHOICES = [0, 5, 10, 15, 20, 30, 45];
  var LEVEL_TITLES = { easy: 'легше', normal: 'звичайно', hard: 'складніше' };

  function defaultTitle(topicIds) {
    var d = new Date();
    var date = ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2);
    var names = topicIds.map(topicTitle);
    return (names.length ? names.join(', ') : 'Контрольна') + ', ' + date;
  }

  function clonePlan(plan) {
    return { blocks: plan.blocks.map(function (bl) {
      return { genre: bl.genre, count: bl.count, items: bl.items.slice(), fixed: (bl.fixed || []).slice() };
    }), minutes: plan.minutes || 0 };
  }

  /** q — наявна контрольна (Змінити / Копія) або null (нова: екран 1). */
  function openBuilder(q, copy) {
    var topics = P.content.topics();
    if (q) {
      var plan = clonePlan(q.plan);
      // Рядок до 2.6 без переліку слів: набір — допущені слова тем (тепер його можна переглянути й змінити).
      T.builder = {
        step: 2, id: copy ? '' : q.id, title: copy ? q.title + ' (копія)' : q.title, autoTitle: false, topics: q.topics.slice(),
        className: q.className, minutes: plan.minutes || 0, level: 'normal', material: 'bank', wish: '', text: '', reused: [],
        cands: [], plan: plan, same: plan.blocks.every(function (bl) { return bl.fixed.length >= bl.count; }),
        error: '', preview: null, picker: -1, aiKey: ''
      };
      T.builder.wasSame = T.builder.same;
    } else {
      T.builder = {
        step: 1, id: '', title: '', autoTitle: true, topics: topics.length ? [topics[0].id] : [], className: className(),
        minutes: 0, level: 'normal', material: 'bank', wish: '', text: '', reused: [], cands: [], plan: null, same: false,
        error: '', preview: null, picker: -1, aiKey: ''
      };
      T.builder.title = defaultTitle(T.builder.topics);
    }
    T.note = '';
    draw();
  }

  /** Кандидат (слово з ШІ, ще не в Таблиці): допущений, якщо автоперевірка ok або вчитель натиснув «Правильно». */
  function candWord(c) { return c.w; }
  function candOk(c) { return c.res.autoCheck === 'ok' || c.verified; }

  function bWord(b, id) {
    for (var i = 0; i < b.cands.length; i++) if (b.cands[i].w.id === id) return b.cands[i].w;
    return P.content.word(id);
  }
  function bCand(b, id) { return b.cands.filter(function (c) { return c.w.id === id; })[0] || null; }
  function bAdmitted(b, w) {
    var c = bCand(b, w.id);
    return c ? candOk(c) : !!(w.admitted || P.content.cfg().allowUnverifiedInGraded);
  }

  /** Банк: допущені слова вибраних тем + кандидати (§ 9.5: «Готові слова» і те, що додали ШІ / текст). */
  function bankOf(b, all) {
    var words = P.content.state.data.words.filter(function (w) {
      return b.topics.indexOf(w.topic) >= 0 && (all || w.admitted || P.content.cfg().allowUnverifiedInGraded);
    });
    return words.concat(b.cands.map(candWord));
  }

  function bReadiness(b) {
    return P.genres.readiness(b.plan, function (id) { return bWord(b, id); }, function (w) { return bAdmitted(b, w); });
  }

  function proposePlan(b) {
    var c = P.content.cfg();
    b.plan = P.genres.propose({ topics: b.topics, minutes: b.minutes, level: b.level, size: c.quizSize },
      bankOf(b).filter(function (w) { return bAdmitted(b, w) || bCand(b, w.id); }),
      { prefer: b.cands.map(function (x) { return x.w.id; }).concat(b.reused || []) });
    b.plan.minutes = b.minutes || 0;
    b.preview = null;
  }

  /** Екран 1 → 2: з ШІ — спершу кандидати, потім пропозиція. */
  function builderNext1() {
    var b = T.builder;
    b.error = '';
    if (!b.topics.length) { b.error = 'Виберіть хоча б одну тему.'; draw(); return; }
    if (b.autoTitle) b.title = b.topics.length === P.content.topics().length && b.topics.length > 1
      ? 'Підсумкова, ' + defaultTitle([]).split(', ').pop() : defaultTitle(b.topics);
    if (b.material === 'text') { textCandidates(b); return; }
    b.cands = []; b.reused = [];
    if (b.material !== 'ai') { proposePlan(b); b.step = 2; draw(); return; }
    if (!P.ai.key()) {
      if (!/^\S{20,}$/.test(b.aiKey)) { b.error = 'Вставте ключ OpenRouter (починається з sk-or-).'; draw(); return; }
      P.ai.setKey(b.aiKey);
      b.aiKey = '';
    }
    var c = P.content.cfg();
    var total = b.minutes ? Math.max(6, Math.min(30, Math.round(b.minutes * 60 / 35))) : c.quizSize;
    var per = Math.max(5, Math.min(20, Math.ceil(total / b.topics.length)));
    act('ШІ підбирає слова, до хвилини…', function () {
      return Promise.all(b.topics.map(function (t) { return P.ai.generate(t, per, b.wish); })).then(function (lists) {
        var words = [].concat.apply([], lists);
        words.forEach(function (w) { w.id = P.util.newId('words'); w.kind = 'word'; });
        T.working = 'Автоперевірка ' + words.length + ' ' + P.ui.plural(words.length, 'слова', 'слів', 'слів') + '…';
        draw();
        return P.wordcheck.check(words, ctxForCheck()).then(function (res) {
          // Некоректні (формат або жанри) не стають кандидатами; неоднозначні — з причиною й [Правильно].
          b.cands = aiItems(words, res, ctxForCheck()).filter(function (it) { return !it.invalid; })
            .map(function (it) { return { w: it.w, res: it.res, verified: false, src: 'ai' }; });
          proposePlan(b);
          b.step = 2;
          return b.cands.length ? '' : 'ШІ не дав придатних слів — пропозиція з готових слів.';
        });
      }, function (e) {
        b.error = e.message || String(e);
        return '';
      });
    });
  }

  /** Теми контрольної, для яких є детектор орфограм (§ 9.11: лише 4 вбудовані). */
  function textTopics(b) { return b.topics.filter(function (t) { return P.wordcheck && P.wordcheck.hasDetector(t); }); }

  /** Екран 1 → 2 з тексту: детектори → автоперевірка (словник лише для неправильних варіантів) → пропозиція. */
  function textCandidates(b) {
    var text = String(b.text || '').trim();
    if (!textTopics(b).length) { b.error = 'Для вибраних тем «З тексту» не працює — через ШІ.'; draw(); return; }
    if (text.length < 20) { b.error = 'Вставте текст вправи чи диктанту.'; draw(); return; }
    var out = P.textSource.extract(text, b.topics, {
      existing: function (t) { return P.content.state.data.words.filter(function (w) { return w.topic === t; }); },
      rule: function (id) { return P.content.rule(id); },
      topic: function (id) { return P.content.topic(id); }
    });
    if (!out.cands.length && !out.reused.length) {
      b.error = 'У тексті не знайшлося слів з орфограмами тем «' + out.topics.map(topicTitle).join('», «') + '».';
      draw();
      return;
    }
    var words = out.cands;
    words.forEach(function (w) { w.id = P.util.newId('words'); w.kind = 'word'; });
    act('Автоперевірка ' + words.length + ' ' + P.ui.plural(words.length, 'слова', 'слів', 'слів') + ' з тексту…', function () {
      return (words.length ? P.wordcheck.check(words, ctxForCheck(), { trustRight: true }) : Promise.resolve([])).then(function (res) {
        b.cands = aiItems(words, res, ctxForCheck()).filter(function (it) { return !it.invalid; })
          .map(function (it) { return { w: it.w, res: it.res, verified: false, src: 'text' }; });
        b.reused = out.reused;
        proposePlan(b);
        b.step = 2;
        var n = b.cands.length + b.reused.length;
        return 'З тексту: ' + n + ' ' + P.ui.plural(n, 'слово', 'слова', 'слів') + ' з орфограмами' +
          (b.reused.length ? ', з них ' + b.reused.length + ' вже є в банку' : '') +
          (out.truncated ? '. Узято перші ' + P.textSource.MAX_CANDS + ' нових — решту додайте іншим текстом' : '') +
          (out.skipped.length ? '. Для теми «' + out.skipped.map(topicTitle).join('», «') + '» — через ШІ' : '') + '.';
      });
    });
  }

  function builderStep1Html(b) {
    var chips = P.content.topics().map(function (t) {
      var on = b.topics.indexOf(t.id) >= 0;
      var n = (P.content.state.data.stats[t.id] || {}).admitted || 0;
      return '<label class="tchip' + (on ? ' tchip-on' : '') + '" style="' + P.ui.topicStyle(t) + '">' +
        '<input type="checkbox" data-btopic="' + esc(t.id) + '"' + (on ? ' checked' : '') + '> ' + esc(t.title) +
        ' <small>' + n + '</small></label>';
    }).join('');
    var bank = bankOf(b).length;
    function radio(name, v, cur, label, dis) {
      return '<label class="radio' + (dis ? ' radio-off' : '') + '"><input type="radio" name="' + name + '" value="' + v + '"' +
        (cur === v ? ' checked' : '') + (dis ? ' disabled' : '') + '> ' + label + '</label>';
    }
    var hasKey = P.ai && !!P.ai.key();
    var textOk = textTopics(b).length > 0, noText = b.topics.filter(function (t) { return textTopics(b).indexOf(t) < 0; });
    return '<section class="card tsec builder"><p class="kicker">Крок 1 з 3 · Мета і матеріал</p>' +
      '<h2>' + (b.id ? 'Змінити контрольну' : 'Нова контрольна') + '</h2>' +
      '<fieldset class="field"><legend>Теми</legend><div class="tchips">' + chips + '</div>' +
      '<button class="link-btn" type="button" id="b-alltopics">Усі теми — підсумкова контрольна</button></fieldset>' +
      '<div class="field-row"><label class="field"><span>Клас</span><input id="b-class" maxlength="12" list="t-class-list" placeholder="5-А" value="' + esc(b.className || '') + '"></label>' +
      '<label class="field"><span>Час</span><select id="b-minutes">' + TIME_CHOICES.map(function (m) {
        return '<option value="' + m + '"' + (b.minutes === m ? ' selected' : '') + '>' + (m ? m + ' хв' : 'без обмеження') + '</option>';
      }).join('') + '</select></label></div>' +
      '<datalist id="t-class-list">' + classNames().map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' +
      '<fieldset class="field"><legend>Складність</legend><div class="radio-row">' +
      ['easy', 'normal', 'hard'].map(function (l) { return radio('b-level', l, b.level, LEVEL_TITLES[l]); }).join('') + '</div></fieldset>' +
      '<fieldset class="field"><legend>Матеріал</legend>' +
      radio('b-material', 'bank', b.material, 'Готові слова <small>— ' + bank + ' ' + P.ui.plural(bank, 'перевірене', 'перевірених', 'перевірених') + '</small>') +
      radio('b-material', 'text', b.material, 'З тексту <small>— ' + (textOk ? 'вставте вправу чи диктант з підручника' : 'для цієї теми — через ШІ') + '</small>', !textOk) +
      radio('b-material', 'ai', b.material, 'Через ШІ <small>— ШІ запропонує нові слова</small>') + '</fieldset>' +
      (b.material === 'ai' ? '<div class="sub-form">' +
        (hasKey ? '' : '<label class="field"><span>Ключ OpenRouter</span><input id="b-aikey" spellcheck="false" autocomplete="off" placeholder="sk-or-…" value="' + esc(b.aiKey) + '"></label>') +
        '<label class="field"><span>Побажання (необовʼязково)</span><input id="b-wish" maxlength="200" value="' + esc(b.wish) + '" placeholder="наприклад, слова про природу"></label></div>' : '') +
      (b.material === 'text' && textOk ? '<div class="sub-form"><label class="field"><span>Текст вправи чи диктанту</span>' +
        '<textarea id="b-text" rows="7" maxlength="' + P.textSource.MAX_CHARS + '" placeholder="Вставте абзац з підручника — сайт знайде слова з орфограмами вибраних тем">' +
        esc(b.text) + '</textarea></label><p class="hint">До ' + P.textSource.MAX_CHARS + ' символів. Без ШІ й без ключа; словник лише перевіряє, що неправильні варіанти — справді помилки.' +
        (noText.length ? ' Для теми «' + noText.map(topicTitle).join('», «') + '» слова з тексту не шукаються — через ШІ.' : '') + '</p></div>' : '') +
      '<p class="hint">Додати своє слово — на вкладці «Слова»; у контрольну воно потрапить з банку.</p>' +
      (b.error ? '<p class="t-msg" role="alert">' + esc(b.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="b-next1"' + (T.working ? ' disabled' : '') + '>Далі →</button>' +
      '<button class="btn btn-milk" type="button" id="b-cancel">Скасувати</button></div></section>';
  }

  /** Жанри, для яких у наборі блоку досить допущених слів (§ 9.5). */
  function genresFor(b, block) {
    return P.genres.list({ graded: true }).filter(function (g) {
      var n = block.items.map(function (id) { return bWord(b, id); })
        .filter(function (w) { return w && bAdmitted(b, w) && P.genres.accepts(g, w); }).length;
      return g === block.genre || n >= block.count;
    });
  }

  function blockHtml(b, block, i) {
    var gd = P.genres.get(block.genre);
    var opts = genresFor(b, block).map(function (g) {
      return '<option value="' + g + '"' + (g === block.genre ? ' selected' : '') + '>' + esc(P.genres.get(g).title) + '</option>';
    }).join('');
    var words = block.items.map(function (id) {
      var w = bWord(b, id);
      if (!w) return '<li class="bw bw-bad"><span>' + esc(id) + ' — слово видалено</span>' +
        '<button class="icon-btn" type="button" data-bdel="' + i + ':' + esc(id) + '" aria-label="Прибрати">✕</button></li>';
      var cand = bCand(b, id), ok = bAdmitted(b, w), pinned = block.fixed.indexOf(id) >= 0;
      var note = !ok ? (cand ? cand.res.autoNote : w.autoNote) || 'Перевірте вручну' : '';
      return '<li class="bw' + (ok ? '' : ' bw-warn') + '"><span class="bw-mark" aria-hidden="true">' + (ok ? '✓' : '⚠') + '</span>' +
        '<span class="bw-main"><span class="pick-word">' + P.ui.wordFull(w) + '</span> ' +
        '<small>' + esc(topicTitle(w.topic)) + (w.isException ? ' · виняток' : '') + (cand && cand.src !== 'text' ? ' · нове' : '') + ((cand && cand.src === 'text') || (b.reused || []).indexOf(id) >= 0 ? ' · з тексту' : '') +
        (note ? ' — ' + esc(note) : '') + '</small>' +
        (!ok ? '<button class="btn btn-milk btn-sm" type="button" data-bok="' + esc(id) + '">Правильно</button>' : '') + '</span>' +
        '<span class="bw-acts"><button class="icon-btn' + (pinned ? ' icon-on' : '') + '" type="button" data-bpin="' + i + ':' + esc(id) + '" aria-pressed="' + pinned +
        '" title="Закріпити: отримає кожен учень" aria-label="Закріпити ' + esc(w.full) + '">◆</button>' +
        '<button class="icon-btn" type="button" data-bdel="' + i + ':' + esc(id) + '" aria-label="Прибрати ' + esc(w.full) + '">✕</button></span></li>';
    }).join('');
    var picker = '';
    if (b.picker === i) {
      var rest = bankOf(b).filter(function (w) { return block.items.indexOf(w.id) < 0 && P.genres.accepts(block.genre, w); });
      picker = '<div class="b-picker"><p class="hint">Торкніться слова, щоб додати його в набір блоку.</p><ul class="pick-list">' +
        rest.map(function (w) {
          return '<li><button class="link-btn" type="button" data-badd="' + i + ':' + esc(w.id) + '">' + P.ui.wordFull(w) + '</button> <small>' +
            esc(topicTitle(w.topic)) + (w.isException ? ' · виняток' : '') + '</small></li>';
        }).join('') + '</ul>' + (rest.length ? '' : '<p class="hint">У банку вибраних тем більше немає слів.</p>') + '</div>';
    }
    return '<div class="bblock"><div class="bblock-head">' +
      '<select data-bgenre="' + i + '" aria-label="Жанр блоку">' + opts + '</select>' +
      '<span>×</span><input type="number" min="1" max="30" data-bcount="' + i + '" value="' + block.count + '" aria-label="Кількість питань">' +
      (b.plan.blocks.length > 1 ? '<button class="icon-btn" type="button" data-bdrop="' + i + '" aria-label="Прибрати блок">✕</button>' : '') +
      '</div><p class="hint">' + esc(gd ? gd.hint : 'невідомий жанр') + ' · у наборі ' + block.items.length +
      ', закріплено ' + block.fixed.length + '</p>' +
      '<ul class="bwords">' + words + '</ul>' +
      '<button class="link-btn" type="button" data-bpick="' + i + '">' + (b.picker === i ? 'Сховати банк' : '+ Додати слово') + '</button>' + picker + '</div>';
  }

  function builderStep2Html(b) {
    var rd = bReadiness(b), total = P.genres.planSize(b.plan);
    var unused = P.genres.list({ graded: true }).filter(function (g) {
      return !b.plan.blocks.some(function (bl) { return bl.genre === g; });
    });
    var preview = b.preview ? '<div class="card b-preview"><h3>Приклад для учня</h3><ol>' + b.preview.map(function (q) {
      return '<li><span class="pick-word">' + P.ui.wordFull(q) + '</span> <small>' + esc(P.genres.get(q.genre).title) + '</small></li>';
    }).join('') + '</ol></div>' : '';
    return '<section class="card tsec builder"><p class="kicker">Крок 2 з 3 · Перегляд</p>' +
      '<h2>' + esc(b.title || 'Контрольна') + '</h2>' +
      '<p class="hint">Система запропонувала контрольну. ✕ — прибрати слово, ◆ — закріпити (його отримає кожен учень).</p>' +
      b.plan.blocks.map(function (bl, i) { return blockHtml(b, bl, i); }).join('') +
      (unused.length ? '<button class="btn btn-milk" type="button" id="b-addgenre">+ Додати жанр</button>' : '') +
      '<p class="b-total"><b>Разом ' + total + '</b> · ≈ ' + P.genres.minutesOf(b.plan) + ' хв · ' +
      '<button class="link-btn" type="button" id="b-preview">Приклад для учня</button></p>' + preview +
      (rd.problems.length ? rd.problems.map(function (p) { return '<p class="t-msg">' + esc(p) + '</p>'; }).join('') : '') +
      (b.error ? '<p class="t-msg" role="alert">' + esc(b.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="b-next2"' + (rd.ready ? '' : ' disabled') + '>Далі →</button>' +
      '<button class="btn btn-milk" type="button" id="b-back">← Назад</button>' +
      '<button class="btn btn-milk" type="button" id="b-cancel">Скасувати</button></div></section>';
  }

  function builderStep3Html(b) {
    function radio(v, label) {
      return '<label class="radio"><input type="radio" name="b-same" value="' + v + '"' + (String(b.same) === v ? ' checked' : '') + '> ' + label + '</label>';
    }
    return '<section class="card tsec builder"><p class="kicker">Крок 3 з 3 · Проведення</p>' +
      '<label class="field"><span>Назва</span><input id="b-title" maxlength="80" value="' + esc(b.title) + '"></label>' +
      '<fieldset class="field"><legend>Набір</legend><div class="radio-row">' + radio('false', 'різний для кожного учня') +
      radio('true', 'однаковий для всіх') + '</div></fieldset>' +
      '<label class="field"><span>Час, хв (порожньо — без обмеження)</span><input id="b-time" type="number" min="1" max="90" value="' + (b.minutes || '') + '"></label>' +
      '<p class="hint">Оцінка — за однією формулою з поправкою на вгадування, тож оцінки різних контрольних порівнянні.</p>' +
      (b.error ? '<p class="t-msg" role="alert">' + esc(b.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="b-save"' + (T.working ? ' disabled' : '') + '>Зберегти й отримати посилання</button>' +
      '<button class="btn btn-milk" type="button" id="b-back">← Назад</button></div></section>';
  }

  function builderHtml() {
    var b = T.builder;
    return b.step === 1 ? builderStep1Html(b) : b.step === 2 ? builderStep2Html(b) : builderStep3Html(b);
  }

  function pair(s) { var k = s.indexOf(':'); return [parseInt(s.slice(0, k), 10), s.slice(k + 1)]; }

  function bindBuilder() {
    var b = T.builder;
    on('b-cancel', 'click', function () { T.builder = null; draw(); });
    on('b-back', 'click', function () { b.error = ''; b.step--; draw(); });
    if (b.step === 1) {
      all('[data-btopic]').forEach(function (c) {
        c.addEventListener('change', function () {
          var id = c.getAttribute('data-btopic');
          b.topics = b.topics.filter(function (x) { return x !== id; });
          if (c.checked) b.topics.push(id);
          if (b.autoTitle) b.title = defaultTitle(b.topics);
          draw();
        });
      });
      on('b-alltopics', 'click', function () { b.topics = P.content.topics().map(function (t) { return t.id; }); draw(); });
      on('b-class', 'input', function () { b.className = $('b-class').value.trim(); });
      on('b-minutes', 'change', function () { b.minutes = parseInt($('b-minutes').value, 10) || 0; });
      on('b-wish', 'input', function () { b.wish = $('b-wish').value; });
      on('b-text', 'input', function () {
        b.text = $('b-text').value;
        // Підказку про порожній текст прибираємо без перемальовування, щоб не втратити курсор.
        if (b.error) { b.error = ''; var m = document.querySelector('.builder [role=alert]'); if (m) m.parentNode.removeChild(m); }
      });
      on('b-aikey', 'input', function () { b.aiKey = $('b-aikey').value.trim(); });
      all('input[name="b-level"]').forEach(function (r) { r.addEventListener('change', function () { if (r.checked) b.level = r.value; }); });
      all('input[name="b-material"]').forEach(function (r) {
        r.addEventListener('change', function () { if (r.checked) { b.material = r.value; draw(); } });
      });
      on('b-next1', 'click', builderNext1);
      return;
    }
    if (b.step === 2) {
      all('[data-bgenre]').forEach(function (s) {
        s.addEventListener('change', function () { b.plan.blocks[+s.getAttribute('data-bgenre')].genre = s.value; b.preview = null; draw(); });
      });
      all('[data-bcount]').forEach(function (inp) {
        inp.addEventListener('change', function () {
          var bl = b.plan.blocks[+inp.getAttribute('data-bcount')];
          bl.count = Math.max(1, Math.min(30, parseInt(inp.value, 10) || 1));
          b.preview = null;
          draw();
        });
      });
      all('[data-bdrop]').forEach(function (x) {
        x.addEventListener('click', function () { b.plan.blocks.splice(+x.getAttribute('data-bdrop'), 1); b.picker = -1; b.preview = null; draw(); });
      });
      all('[data-bdel]').forEach(function (x) {
        x.addEventListener('click', function () {
          var p = pair(x.getAttribute('data-bdel')), bl = b.plan.blocks[p[0]];
          bl.items = bl.items.filter(function (id) { return id !== p[1]; });
          bl.fixed = bl.fixed.filter(function (id) { return id !== p[1]; });
          b.preview = null;
          draw();
        });
      });
      all('[data-bpin]').forEach(function (x) {
        x.addEventListener('click', function () {
          var p = pair(x.getAttribute('data-bpin')), bl = b.plan.blocks[p[0]];
          if (bl.fixed.indexOf(p[1]) >= 0) bl.fixed = bl.fixed.filter(function (id) { return id !== p[1]; });
          else if (bl.fixed.length < bl.count) bl.fixed.push(p[1]);
          else { b.error = 'Закріплено вже ' + bl.count + ' — стільки, скільки питань у блоці.'; }
          draw();
          b.error = '';
        });
      });
      all('[data-bok]').forEach(function (x) {
        x.addEventListener('click', function () {
          var id = x.getAttribute('data-bok'), c = bCand(b, id);
          if (c) { c.verified = true; draw(); return; }
          // Власне слово з Таблиці: «Правильно» пишемо одразу (§ 9.6).
          var today = P.grade.today();
          act('Позначаємо слово перевіреним…', function () {
            return P.google.updateById(T.ws.contentId, 'words', id, { verified: 'TRUE', verifiedAt: today }).then(function () {
              return refreshUntil(function () { var w = P.content.word(id); return w && w.admitted; });
            }).then(function () { return ''; });
          });
        });
      });
      all('[data-bpick]').forEach(function (x) {
        x.addEventListener('click', function () { var i = +x.getAttribute('data-bpick'); b.picker = b.picker === i ? -1 : i; draw(); });
      });
      all('[data-badd]').forEach(function (x) {
        x.addEventListener('click', function () {
          var p = pair(x.getAttribute('data-badd'));
          b.plan.blocks[p[0]].items.push(p[1]);
          b.preview = null;
          draw();
        });
      });
      on('b-addgenre', 'click', function () {
        var g = P.genres.list({ graded: true }).filter(function (x) {
          return !b.plan.blocks.some(function (bl) { return bl.genre === x; });
        })[0];
        var used = {};
        b.plan.blocks.forEach(function (bl) { bl.items.forEach(function (id) { used[id] = 1; }); });
        var pool = bankOf(b).filter(function (w) { return bAdmitted(b, w) && P.genres.accepts(g, w); });
        var fresh = pool.filter(function (w) { return !used[w.id]; });
        if (fresh.length >= 3) pool = fresh;
        var items = P.genres.sample(pool, 9, P.content.cfg().exceptionShare, null, { preferThree: true });
        b.plan.blocks.push({ genre: g, count: Math.min(3, items.length) || 1, items: items.map(function (w) { return w.id; }), fixed: [] });
        b.preview = null;
        draw();
      });
      on('b-preview', 'click', function () {
        b.preview = P.genres.assemble(b.plan, { share: P.content.cfg().exceptionShare,
          wordOf: function (id) { return bWord(b, id); }, admitted: function (w) { return bAdmitted(b, w); } });
        draw();
      });
      on('b-next2', 'click', function () { b.error = ''; b.step = 3; draw(); });
      return;
    }
    on('b-title', 'input', function () { b.title = $('b-title').value; b.autoTitle = false; });
    on('b-time', 'change', function () { b.minutes = Math.max(0, Math.min(90, parseInt($('b-time').value, 10) || 0)); });
    all('input[name="b-same"]').forEach(function (r) { r.addEventListener('change', function () { if (r.checked) b.same = r.value === 'true'; }); });
    on('b-save', 'click', saveTest);
  }

  /** План для запису: «однаковий для всіх» закріплює одну вибірку (fixed = count), окремого поля немає. */
  function finalPlan(b) {
    var plan = clonePlan(b.plan);
    plan.blocks.forEach(function (bl) {
      var ok = bl.items.filter(function (id) { var w = bWord(b, id); return w && bAdmitted(b, w); });
      if (b.same && bl.fixed.length < bl.count) {
        var picked = P.genres.assemble({ blocks: [bl] }, { share: P.content.cfg().exceptionShare,
          wordOf: function (id) { return bWord(b, id); }, admitted: function (w) { return bAdmitted(b, w); } });
        bl.fixed = bl.fixed.concat(picked.map(function (q) { return q.id; }).filter(function (id) { return bl.fixed.indexOf(id) < 0; }))
          .slice(0, bl.count);
      } else if (!b.same && bl.fixed.length >= bl.count && ok.length > bl.count && b.wasSame) {
        bl.fixed = [];
      }
    });
    if (b.minutes) plan.minutes = b.minutes; else delete plan.minutes;
    return plan;
  }

  function saveTest() {
    var b = T.builder;
    b.title = String(b.title || '').trim() || defaultTitle(b.topics);
    b.error = '';
    var rd = bReadiness(b);
    if (!rd.ready) { b.error = rd.problems.join('; '); draw(); return; }
    var plan = finalPlan(b);
    var ids = [], topics = [];
    plan.blocks.forEach(function (bl) { bl.items.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); }); });
    ids.forEach(function (id) { var w = bWord(b, id); if (w && topics.indexOf(w.topic) < 0) topics.push(w.topic); });
    // Нові слова (ШІ) — у words разом з контрольною; невикористані кандидати не пишуться.
    var newWords = b.cands.filter(function (c) { return ids.indexOf(c.w.id) >= 0; }).map(function (c) {
      var row = wordRow(c.w, c.res);
      row.id = c.w.id;
      if (c.verified) { row.verified = 'TRUE'; row.verifiedAt = today(); }
      return row;
    });
    var id = b.id || P.util.newId('tests');
    var planJson = JSON.stringify(plan);
    var row = {
      id: id, title: b.title, topics: topics.join(';'), wordIds: ids.join(';'), size: String(P.genres.planSize(plan)),
      genre: plan.blocks[0].genre, className: b.className || '', example: 'FALSE', plan: planJson
    };
    var editing = !!b.id;
    if (!editing) row.createdAt = today();
    act('Зберігаємо контрольну…', function () {
      var w;
      if (editing) {
        w = (newWords.length ? P.google.appendRows(T.ws.contentId, 'words', newWords) : Promise.resolve()).then(function () {
          return P.google.updateById(T.ws.contentId, 'tests', id, row);
        });
      } else {
        // Одним запитом: нові слова й рядок контрольної (§ 9.5).
        w = P.google.appendToTabs(T.ws.contentId, { words: newWords, tests: [row] });
      }
      return w.then(function () {
        return refreshUntil(function () {
          var q = P.content.test(id);
          return q && q.title === row.title && q.hasPlan && JSON.stringify(clonePlan(q.plan)) === JSON.stringify(clonePlan(plan)) &&
            newWords.every(function (x) { return !!P.content.word(x.id); });
        });
      }).then(function () {
        T.builder = null;
        T.openTest = id;
        return '✓ Контрольну «' + row.title + '» збережено. Посилання й QR — нижче.';
      });
    });
  }

  /* ---------- вкладка «Результати» ---------- */

  function normName(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); }

  /* ---------- список класу в «Результатах» (ТЗ § 9.10) ---------- */

  var byKeyCache = { src: null, map: {} };
  function rosterByKey() {
    if (byKeyCache.src !== T.roster) {
      byKeyCache = { src: T.roster, map: {} };
      (T.roster || []).forEach(function (e) { byKeyCache.map[e.key] = e; });
    }
    return byKeyCache.map;
  }

  function fullName(e) { return (e.lastName + ' ' + e.firstName).trim(); }

  /** Учні класу в порядку журналу (nc — нормалізована назва класу). */
  function rosterOf(nc) {
    return (T.roster || []).filter(function (e) { return P.roster.normClass(e.className) === nc; })
      .sort(function (a, b) { return a.order - b.order; });
  }

  /** Назви класів зі списками. */
  function classNames() {
    var seen = {}, out = [];
    (T.roster || []).forEach(function (e) {
      var nc = P.roster.normClass(e.className);
      if (!seen[nc]) { seen[nc] = 1; out.push(e.className); }
    });
    return out.sort(function (a, b) { return a.localeCompare(b, 'uk'); });
  }

  /**
   * Хто писав: учень зі списку класу за rosterKey, інакше імʼя як учень його ввів.
   * offList — клас має список, а учня в ньому не знайдено («Я є в класі»).
   */
  function who(r) {
    var e = r.rosterKey ? rosterByKey()[r.rosterKey] : null;
    if (e) return { id: 'k:' + e.key, name: fullName(e), entry: e };
    var nc = P.roster.normClass(r.className);
    return { id: 'n:' + normName(r.name), name: prettyName(r.name), entry: null, offList: !!(nc && rosterOf(nc).length) };
  }

  function loadRoster() {
    T.rosterError = '';
    return P.google.readRoster(T.ws).then(function (list) {
      T.roster = list;
    }, function (e) {
      if (fail(e)) return;
      T.roster = T.roster || [];
      T.rosterError = 'Не вдалося прочитати списки класів: ' + e.message;
    }).then(function () {
      if (T.phase === 'ready' && !T.builder && !T.wordForm && !T.aiForm && !T.classForm && !T.working) draw();
    });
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
      if (P.grade.checkCode({ name: r.name, quiz: r.quiz, topic: r.topic, score: r.score, date: date }) === String(r.check).toUpperCase()) {
        return date;
      }
    }
    return false;
  }

  function whatOf(r) {
    if (r.quiz) { var q = P.content.test(r.quiz); return q ? q.title : 'Контрольна ' + r.quiz; }
    return String(r.topic || '').split(';').map(topicTitle).join(', ');
  }

  /** Фільтри + «перша / усі спроби» (перша — найраніша спроба учня для контрольної чи теми). */
  function filteredResults() {
    var f = T.filters;
    var rows = realResults().filter(function (r) {
      return (!f.className || P.roster.normClass(r.className) === f.className) && (!f.quiz || r.quiz === f.quiz) &&
        (!f.topic || String(r.topic || '').split(';').indexOf(f.topic) >= 0);
    });
    if (f.all) return rows;
    var first = {};
    rows.forEach(function (r) {
      var k = who(r).id + '|' + (r.quiz || r.topic);
      if (!first[k] || String(r.createTime) < String(first[k].createTime)) first[k] = r;
    });
    return rows.filter(function (r) { return first[who(r).id + '|' + (r.quiz || r.topic)] === r; });
  }

  function resultsHtml() {
    var top = '<div class="res-top"><button class="btn btn-milk" type="button" id="t-reload"' +
      (T.resultsLoading ? ' disabled' : '') + '>' + (T.resultsLoading ? 'Завантаження…' : 'Оновити') + '</button>' +
      (T.resultsAt ? '<small>оновлено ' + esc(P.ui.fmtTime(T.resultsAt)) + '</small>' : '') + '</div>';
    if (T.resultsError) return top + '<p class="t-msg" role="alert">' + esc(T.resultsError) + '</p>';
    if (!T.results) return top + '<p class="hint">Завантаження результатів…</p>';

    var rows = realResults();
    if (!rows.length) {
      return top + '<p class="empty">Результатів ще немає. Покажіть учням QR (вкладка «Контрольні») — результат кожної контрольної прийде сюди сам.</p>';
    }
    var classes = {}, quizzes = {}, topics = {};
    classNames().forEach(function (c) { classes[P.roster.normClass(c)] = c; });
    rows.forEach(function (r) {
      var nc = P.roster.normClass(r.className);
      if (nc && !classes[nc]) classes[nc] = r.className;
      if (r.quiz) quizzes[r.quiz] = whatOf(r);
      String(r.topic || '').split(';').forEach(function (t) { if (t) topics[t] = topicTitle(t); });
    });
    var f = T.filters;
    function opts(map, cur, label) {
      return '<option value="">' + label + '</option>' + Object.keys(map).sort(function (a, b) {
        return String(map[a]).localeCompare(String(map[b]), 'uk');
      }).map(function (v) {
        return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(map[v]) + '</option>';
      }).join('');
    }
    var filters = '<div class="filters">' +
      '<label class="field"><span>Клас</span><select id="f-class">' + opts(classes, f.className, 'Усі класи') + '</select></label>' +
      '<label class="field"><span>Контрольна</span><select id="f-quiz">' + opts(quizzes, f.quiz, 'Усі контрольні') + '</select></label>' +
      '<label class="field"><span>Тема</span><select id="f-topic">' + opts(topics, f.topic, 'Усі теми') + '</select></label></div>' +
      '<div class="seg-toggle" role="group" aria-label="Спроби">' +
      '<button type="button" class="tab' + (f.all ? '' : ' tab-on') + '" data-attempts="first" aria-pressed="' + !f.all + '">Перша спроба</button>' +
      '<button type="button" class="tab' + (f.all ? ' tab-on' : '') + '" data-attempts="all" aria-pressed="' + f.all + '">Усі спроби</button></div>';

    var shown = filteredResults();
    var body = shown.map(function (r) {
      var v = verify(r);
      var code = v === null ? '—' : v ? '<span class="ok-mark" title="Код збігається (дата ' + esc(v) + ')">✓</span>'
        : '<span class="bad-mark" title="Код не збігається">✗</span>';
      // Оцінка й код — поруч з імʼям, щоб на телефоні їх було видно без прокрутки таблиці.
      var w = who(r);
      var nameCell = esc(w.name) + (w.offList ? ' <span class="chip chip-warn" title="Учень натиснув «Я є в класі»">⚠ не зі списку</span>' : '');
      return '<tr><td' + (w.entry && normName(w.name) !== normName(r.name) ? ' title="Учень увів: ' + esc(r.name) + '"' : '') + '>' +
        nameCell + '</td><td class="num"><b>' + esc(r.score || '') + '</b></td>' +
        '<td class="num">' + code + '</td><td class="num">' + (r.correct ? esc(r.correct) + ' з ' + esc(r.total || '') : esc(r.total || '')) + '</td>' +
        '<td>' + stateOf(r) + '</td>' +
        '<td>' + esc(r.className || '') + '</td><td>' + esc(whatOf(r)) + '</td><td class="num">' + esc(r.attempt || '') + '</td>' +
        '<td>' + esc(P.ui.fmtTime(r.createTime)) + '</td></tr>';
    }).join('');
    return top + filters + gradesHtml(shown) + mistakesHtml(shown) +
      '<p class="hint">Записів: ' + shown.length + (shown.length !== rows.length ? ' з ' + rows.length : '') +
      '. ✓ — код перевірки збігається. Оцінка враховує вгадування (ТЗ § 6); остаточну оцінку виставляєте ви.</p>' +
      '<div class="table-wrap"><table class="ttable res-table"><thead><tr><th>Імʼя</th><th class="num">Оцінка</th><th class="num">Код</th>' +
      '<th class="num">Правильно</th><th>Стан</th><th>Клас</th><th>Контрольна / тема</th><th class="num">Спроба</th><th>Дата</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="9">За цим фільтром результатів немає.</td></tr>') +
      '</tbody></table></div>';
  }

  /** Імʼя як у журналі: зайві пробіли прибрано, кожне слово з великої. */
  function prettyName(s) {
    return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|[\s-])(\S)/g, function (m, a, c) { return a + c.toUpperCase(); });
  }

  /**
   * «Скопіювати оцінки»: рядок на учня «Прізвище Імʼя ⇥ оцінка», за прізвищем.
   * Якщо в учня кілька результатів у фільтрі — оцінки через табуляцію, від найранішої.
   */
  function gradeLines(rows) {
    var by = {};
    rows.slice().sort(function (a, b) { return String(a.createTime).localeCompare(String(b.createTime)); }).forEach(function (r) {
      var w = who(r);
      if (w.id === 'n:' || !r.score) return;
      (by[w.id] = by[w.id] || { id: w.id, name: w.name, entry: w.entry, scores: [] }).scores.push(r.score);
    });
    var list = Object.keys(by).map(function (k) { return by[k]; });
    list.sort(function (a, b) { return a.name.localeCompare(b.name, 'uk'); });
    return list;
  }

  /**
   * Клас зі списком у фільтрі: оцінки в порядку журналу, порожньо — хто не писав (вставляється
   * одним стовпцем). Повертає { text, count, missing: [імена], off: [імена не зі списку] } або null.
   */
  function journalCopy(rows) {
    var list = T.filters.className ? rosterOf(T.filters.className) : [];
    if (!list.length) return null;
    var by = {};
    var off = [];
    gradeLines(rows).forEach(function (x) { if (x.entry) by[x.entry.key] = x; else off.push(x.name); });
    return {
      text: list.map(function (e) { return by[e.key] ? by[e.key].scores.join('\t') : ''; }).join('\n'),
      count: list.length,
      missing: list.filter(function (e) { return !by[e.key]; }).map(fullName),
      off: off
    };
  }

  function gradesHtml(rows) {
    var j = journalCopy(rows);
    if (j) {
      return '<div class="btn-row res-copy"><button class="btn btn-primary" type="button" id="r-copy">Скопіювати оцінки (' + j.count + ')</button>' +
        '<span class="hint" id="r-copy-out" role="status"></span></div>' +
        '<p class="hint">Лише оцінки, у порядку списку класу — вставте в стовпець журналу.</p>' +
        (j.missing.length ? '<p class="t-small not-written"><b>Не писали (' + j.missing.length + '):</b> ' + j.missing.map(esc).join(', ') + '</p>' : '') +
        (j.off.length ? '<p class="t-small">⚠ Не зі списку, не скопійовано: ' + j.off.map(esc).join(', ') + '</p>' : '');
    }
    var list = gradeLines(rows);
    if (!list.length) return '';
    var many = list.some(function (x) { return x.scores.length > 1; });
    return '<div class="btn-row res-copy"><button class="btn btn-primary" type="button" id="r-copy">Скопіювати оцінки (' + list.length + ')</button>' +
      '<span class="hint" id="r-copy-out" role="status"></span></div>' +
      (many ? '<p class="hint">У деяких учнів кілька оцінок — вони підуть через табуляцію. Виберіть контрольну й «Перша спроба», щоб була одна.</p>' : '');
  }

  /** Розбір поля «Помилки»: «id написання (обрано: x); …» → [{ id, full }]. */
  function parseMistakes(s) {
    return String(s || '').split(/;\s*/).map(function (x) {
      var m = /^(\S+)\s+(.*?)(?:\s+\(обрано:.*\))?$/.exec(x.trim());
      return m ? { id: m[1], full: m[2] } : null;
    }).filter(Boolean);
  }

  /**
   * «Помилки класу»: топ-10 слів за часткою помилок. Скільки учнів бачили слово — з поля
   * «Слова контрольної»; для старих записів без нього — з набору контрольної або за темою.
   */
  function classMistakes(rows) {
    var f = T.filters, stat = {};
    function s(id) { return stat[id] || (stat[id] = { id: id, seen: 0, wrong: 0, full: '' }); }
    var legacy = [];
    rows.forEach(function (r) {
      // «spot:w-k3f9» — те саме слово в іншому жанрі: групуємо разом (§ 9.3).
      var shown = r.words ? String(r.words).split(';').filter(Boolean).map(P.genres.stripKey) : null;
      if (!shown) { var q = r.quiz && P.content.test(r.quiz); if (q && q.wordIds.length) shown = q.wordIds; }
      if (shown) shown.forEach(function (id) { s(id).seen++; });
      else legacy.push(r);
      parseMistakes(r.mistakes).forEach(function (m) { var x = s(m.id); x.wrong++; x.full = x.full || m.full; });
    });
    var list = Object.keys(stat).map(function (id) {
      var x = stat[id], w = P.content.word(id);
      x.word = w;
      x.topic = w ? w.topic : '';
      if (legacy.length && x.topic) {
        x.seen += legacy.filter(function (r) { return String(r.topic || '').split(';').indexOf(x.topic) >= 0; }).length;
      }
      x.seen = Math.max(x.seen, x.wrong);
      return x;
    }).filter(function (x) { return x.wrong > 0 && (!f.topic || x.topic === f.topic); });
    list.sort(function (a, b) { return b.wrong / b.seen - a.wrong / a.seen || b.wrong - a.wrong; });
    return list.slice(0, 10);
  }

  function mistakesHtml(rows) {
    var list = classMistakes(rows);
    var items = list.map(function (x) {
      var w = x.word, rule = w && w.ruleId ? P.content.rule(w.ruleId) : null;
      var pct = Math.round(100 * x.wrong / x.seen);
      return '<li><span class="pick-word">' + (w ? P.ui.wordFull(w) : esc(x.full || x.id)) + '</span>' +
        '<b class="cm-pct">' + pct + ' %</b><small>помилились ' + x.wrong + ' з ' + x.seen +
        (rule ? ' · ' + esc(rule.title) : '') + (w && w.paragraph ? ' · ' + esc(w.paragraph) : '') + '</small></li>';
    }).join('');
    return '<section class="card tsec class-mistakes"><h2>Помилки класу</h2>' +
      (items ? '<ol class="cm-list">' + items + '</ol>' : '<p class="hint">За цим фільтром помилок немає.</p>') + '</section>';
  }

  function loadResults() {
    if (T.resultsLoading) return;
    T.resultsLoading = true;
    T.resultsError = '';
    if (T.tab === 'results') draw();
    var settingsP = T.ws.settings ? Promise.resolve(T.ws.settings) : P.google.readSettings(T.ws.contentId);
    settingsP.then(function (s) {
      if (!s) throw new Error('Лист settings порожній. Натисніть «Перевірити все» на вкладці «Налаштування».');
      T.ws.settings = s;
      // Старі Форми без нових полів («Слова контрольної», «Стан», «Виходів зі сторінки»): тихо додаємо їх.
      P.google.upgradeForm(T.ws).then(function (ns) { if (ns) T.ws.settings = ns; }, function () {});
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
      if (T.phase === 'ready' && !T.builder && !T.wordForm) draw();
    });
  }

  function bindResults() {
    on('t-reload', 'click', loadResults);
    on('r-copy', 'click', function () {
      var rows = filteredResults(), j = journalCopy(rows);
      var text = j ? j.text : gradeLines(rows).map(function (x) { return x.name + '\t' + x.scores.join('\t'); }).join('\n');
      copyText(text, $('r-copy-out'));
    });
    on('f-class', 'change', function () { T.filters.className = $('f-class').value; draw(); });
    on('f-quiz', 'change', function () { T.filters.quiz = $('f-quiz').value; draw(); });
    on('f-topic', 'change', function () { T.filters.topic = $('f-topic').value; draw(); });
    all('[data-attempts]').forEach(function (b) {
      b.addEventListener('click', function () { T.filters.all = b.getAttribute('data-attempts') === 'all'; draw(); });
    });
  }

  /* ---------- вкладка «Класи» (ТЗ § 9.10) ---------- */

  function classesHtml() {
    if (!T.roster) return '<p class="hint">Завантаження…</p>';
    var list = classNames().map(function (c) {
      var n = rosterOf(P.roster.normClass(c)).length;
      return '<li class="test-item card"><div class="test-head"><b>' + esc(c) + '</b><small>' + n + ' ' +
        P.ui.plural(n, 'учень', 'учні', 'учнів') + '</small></div>' +
        '<div class="btn-row btn-row-sm"><button class="btn btn-milk" type="button" data-edit-class="' + esc(c) + '">Змінити</button>' +
        '<button class="btn btn-milk btn-danger" type="button" data-del-class="' + esc(c) + '">Видалити</button></div></li>';
    }).join('');
    return '<section class="card tsec"><div class="sec-head"><h2>Класи</h2>' +
      '<button class="btn btn-primary" type="button" id="c-new">Імпортувати клас</button></div>' +
      (T.rosterError ? '<p class="t-msg" role="alert">' + esc(T.rosterError) + '</p>' : '') +
      '<p class="hint">Учні пишуть контрольну лише під іменем зі списку, а оцінки копіюються в порядку журналу. Імена бачите лише ви.</p>' +
      (list ? '<ul class="test-list">' + list + '</ul>' : '<p class="empty">Класів ще немає.</p>') + '</section>';
  }

  function bindClasses() {
    on('c-new', 'click', function () { openClassForm(''); });
    all('[data-edit-class]').forEach(function (b) {
      b.addEventListener('click', function () { openClassForm(b.getAttribute('data-edit-class')); });
    });
    all('[data-del-class]').forEach(function (b) {
      b.addEventListener('click', function () { deleteClass(b.getAttribute('data-del-class')); });
    });
  }

  function openClassForm(cls) {
    var items = cls ? rosterOf(P.roster.normClass(cls)).map(function (e) { return { name: fullName(e), ok: true, on: true }; }) : [];
    T.classForm = { orig: cls, name: cls || className(), text: '', file: '', items: items, error: '', reading: false };
    T.note = '';
    draw();
  }

  function classRowsHtml() {
    var f = T.classForm;
    if (f.reading) return '<p class="hint">Читаємо файл…</p>';
    if (!f.items.length) return '';
    var bad = f.items.some(function (x) { return !x.ok; });
    return (bad ? '<p class="hint">Підсвічені рядки не схожі на імʼя — виправте або зніміть галочку.</p>' : '') +
      '<ol class="roster-list">' + f.items.map(function (x, i) {
        return '<li class="roster-row' + (x.ok ? '' : ' roster-bad') + '"><input type="checkbox" data-ci="' + i + '"' + (x.on ? ' checked' : '') +
          ' aria-label="Зберегти рядок ' + (i + 1) + '"><input class="roster-name" data-cn="' + i + '" value="' + esc(x.name) + '" aria-label="Учень ' + (i + 1) + '"></li>';
      }).join('') + '</ol>';
  }

  function classCount() { return T.classForm.items.filter(function (x) { return x.on && x.name.trim(); }).length; }
  function saveLabel() { return 'Зберегти клас (' + classCount() + ')'; }
  function showCount() { var b = $('c-save'); if (b) b.textContent = saveLabel(); }

  function classFormHtml() {
    var f = T.classForm;
    return '<section class="card tsec"><h2>' + (f.orig ? 'Клас ' + esc(f.orig) : 'Імпорт класу') + '</h2>' +
      '<label class="field"><span>Клас</span><input id="c-name" maxlength="12" placeholder="5-А" value="' + esc(f.name) + '"></label>' +
      '<label class="field"><span>Список учнів або журнал з оцінками</span><textarea id="c-text" rows="5" ' +
      'placeholder="Вставте з Excel, Word, Google Таблиць чи електронного журналу">' + esc(f.text) + '</textarea></label>' +
      '<label class="field"><span>або файл .xlsx, .docx, .csv, .txt</span><input type="file" id="c-file" accept=".xlsx,.docx,.csv,.txt,.xls,.doc"></label>' +
      '<p class="hint">Оцінки не зберігаються — лише порядок учнів.' + (f.orig ? ' Новий список замінить поточний.' : '') + '</p>' +
      '<div id="c-rows">' + classRowsHtml() + '</div>' +
      '<p class="t-msg" id="c-error" role="alert"' + (f.error ? '' : ' hidden') + '>' + esc(f.error) + '</p>' +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="c-save">' + saveLabel() + '</button>' +
      '<button class="btn btn-milk" type="button" id="c-cancel">Скасувати</button></div></section>';
  }

  /** Перемальовує лише список учнів, щоб не збивати введення в полі. */
  function drawClassRows() {
    var box = $('c-rows');
    if (!box) return;
    box.innerHTML = classRowsHtml();
    showCount();
    bindClassRows();
  }

  function classError(msg) {
    T.classForm.error = msg;
    var el = $('c-error');
    if (el) { el.textContent = msg; el.hidden = !msg; }
  }

  function bindClassRows() {
    all('[data-ci]').forEach(function (c) {
      c.addEventListener('change', function () { T.classForm.items[+c.getAttribute('data-ci')].on = c.checked; showCount(); });
    });
    all('[data-cn]').forEach(function (c) {
      c.addEventListener('input', function () { T.classForm.items[+c.getAttribute('data-cn')].name = c.value; showCount(); });
    });
  }

  function setItems(list) {
    T.classForm.items = list.map(function (x) { return { name: x.name, ok: x.ok, on: x.ok }; });
    classError(list.length ? '' : 'Не знайшли жодного імені. Перевірте, що у списку є прізвища та імена.');
    drawClassRows();
  }

  function bindClassForm() {
    var f = T.classForm;
    on('c-name', 'input', function () { f.name = $('c-name').value; });
    on('c-text', 'input', function () {
      f.text = $('c-text').value;
      if (f.text.trim()) setItems(P.classImport.extract(P.classImport.fromText(f.text)));
    });
    on('c-file', 'change', function () {
      var file = $('c-file').files[0];
      if (!file) return;
      f.reading = true;
      classError('');
      drawClassRows();
      P.classImport.readFile(file).then(function (rows) {
        f.reading = false;
        setItems(P.classImport.extract(rows));
      }, function (e) {
        f.reading = false;
        drawClassRows();
        classError(e.message || String(e));
      });
    });
    on('c-cancel', 'click', function () { T.classForm = null; draw(); });
    on('c-save', 'click', saveClassForm);
    bindClassRows();
  }

  function saveClassForm() {
    var f = T.classForm, cls = f.name.trim();
    var names = f.items.filter(function (x) { return x.on; }).map(function (x) { return P.classImport.tidy(x.name); })
      .filter(function (n) { return P.roster.nameWords(n).length; });
    if (!P.roster.normClass(cls)) { classError('Вкажіть клас, як у посиланні для учнів (наприклад, 5-А).'); return; }
    if (!names.length) { classError('Немає жодного учня з галочкою.'); return; }
    var other = f.orig && P.roster.normClass(f.orig) !== P.roster.normClass(cls) ? f.orig : '';
    act('Зберігаємо клас ' + cls + '…', function () {
      return Promise.all(names.map(function (n) { return P.roster.key(T.ws.contentId, cls, n); })).then(function (keys) {
        if (keys.some(function (k) { return !k; })) throw new Error('Браузер не підтримує шифрування SHA-256. Оновіть браузер.');
        var students = names.map(function (n, i) {
          var w = n.split(' ');
          return { lastName: w[0], firstName: w.slice(1).join(' '), key: keys[i] };
        });
        return P.google.saveClass(T.ws, cls, students);
      }).then(function (full) {
        return other ? P.google.saveClass(T.ws, other, []) : full;
      }).then(function (full) {
        T.roster = full;
        T.classForm = null;
        // Поле «Відбиток імені» у Формі — щоб результати учнів зіставлялися зі списком.
        return P.google.upgradeForm(T.ws).then(function (ns) { if (ns) T.ws.settings = ns; }, function () {});
      }).then(function () { return '✓ Клас ' + cls + ' збережено: ' + names.length + ' ' + P.ui.plural(names.length, 'учень', 'учні', 'учнів') + '.'; });
    });
  }

  function deleteClass(cls) {
    if (!window.confirm('Видалити список класу ' + cls + '? Результати учнів лишаться.')) return;
    act('Видаляємо клас ' + cls + '…', function () {
      return P.google.saveClass(T.ws, cls, []).then(function (full) {
        T.roster = full;
        return '✓ Клас ' + cls + ' видалено.';
      });
    });
  }

  /* ---------- вкладка «Слова» ---------- */

  function sheetIssues() {
    var d = P.content.state.data;
    return {
      errors: d.errors.filter(function (e) { return e.src === 'sheet'; }),
      warnings: d.warnings.filter(function (e) { return e.src === 'sheet' && !/належить вбудованому/.test(e.msg); }),
      reserved: d.warnings.filter(function (e) { return e.src === 'sheet' && /належить вбудованому/.test(e.msg); })
    };
  }

  function ownWords() { return P.content.state.data.words.filter(function (w) { return w.own; }); }

  function statusHtml(w) {
    if (w.verified) return '<span class="wst wst-ok">✓ перевірено вами</span>';
    if (w.autoCheck === 'ok') return '<span class="wst wst-ok">✓ перевірено автоматично</span>';
    if (w.autoCheck === 'manual') return '<span class="wst wst-manual">Перевірте вручну</span>';
    return '<span class="wst">Ще не перевірено</span>';
  }

  function dictLinks(w) {
    var pdf = P.content.cfg().pravopysPdfUrl;
    return '<span class="dict-links">' + (pdf ? '<a href="' + esc(pdf) + '" target="_blank" rel="noopener">' + esc(w.paragraph || 'Правопис') + ' (PDF)</a> · ' : '') +
      DICTS.map(function (d) {
        return '<a href="' + esc(d[1] + encodeURIComponent(w.full)) + '" target="_blank" rel="noopener">' + esc(d[0]) + '</a>';
      }).join(' · ') + '</span>';
  }

  function wordsHtml() {
    var d = P.content.state.data, c = P.content.cfg(), iss = sheetIssues(), own = ownWords();
    var counters = d.topics.map(function (t) {
      var s = d.stats[t.id] || { admitted: 0, own: 0 };
      var ok = s.admitted >= c.quizSize;
      return '<li><span class="dot" style="background:' + t.hex + '"></span><b>' + esc(t.title) + '</b>: ' +
        s.admitted + ' ' + P.ui.plural(s.admitted, 'перевірене слово', 'перевірені слова', 'перевірених слів') +
        (s.own ? ' (ваших: ' + s.own + ')' : '') +
        (ok ? '' : ' · <span class="chip chip-warn">для контрольної за темою потрібно ≥ ' + c.quizSize + '</span>') + '</li>';
    }).join('');
    var pending = own.filter(function (w) { return !w.verified && w.autoCheck !== 'ok'; }).length;
    var list = own.map(function (w) {
      var manual = !w.verified && w.autoCheck === 'manual';
      return '<li class="word-item' + (manual ? ' word-manual' : '') + '"><div class="word-line">' +
        '<input type="checkbox" class="word-sel" data-sel-word="' + esc(w.id) + '"' + (T.selWords[w.id] ? ' checked' : '') +
        ' aria-label="Вибрати «' + esc(w.full) + '»">' + emojiBtn(w) + '<span class="pick-word">' + P.ui.wordFull(w) + '</span>' +
        '<small>' + esc(topicTitle(w.topic)) + ' · ' + esc(w.options.map(P.ui.optionLabel).join(' | ')) + ' · рядок ' + w.row + '</small>' +
        statusHtml(w) + '</div>' +
        (manual ? '<p class="word-note">' + esc(w.autoNote || 'Автоперевірка не підтвердила слово.') + ' ' + dictLinks(w) + '</p>' : '') +
        '<div class="btn-row btn-row-sm">' +
        (manual || (!w.verified && !w.autoCheck) ? '<button class="btn btn-milk" type="button" data-ok-word="' + esc(w.id) + '">Правильно</button>' : '') +
        '<button class="btn btn-milk" type="button" data-edit-word="' + esc(w.id) + '">Змінити</button>' +
        '<button class="btn btn-milk btn-danger" type="button" data-del-word="' + esc(w.id) + '">Видалити</button></div>' +
        (T.emojiFor === w.id ? emojiPickerHtml(w) : '') + '</li>';
    }).join('');
    var selN = own.filter(function (w) { return T.selWords[w.id]; }).length;
    var ownTopics = d.topics.filter(function (t) { return t.own; });
    var topicsList = ownTopics.map(function (t) {
      var s2 = d.stats[t.id] || { total: 0 };
      return '<li class="word-item"><div class="word-line"><span class="dot" style="background:' + t.hex + '"></span><b>' + esc(t.title) + '</b>' +
        '<small>слів: ' + s2.total + ' · рядок ' + t.row + '</small>' +
        '<button class="btn btn-milk btn-danger" type="button" data-del-topic="' + esc(t.id) + '">Видалити тему</button></div>' +
        (T.delTopic === t.id ? deleteTopicHtml(t) : '') + '</li>';
    }).join('');
    return '<section class="card tsec"><div class="btn-row">' +
      '<button class="btn btn-primary" type="button" id="w-ai">Згенерувати з ШІ</button>' +
      '<button class="btn btn-milk" type="button" id="w-ai-topic">Нова тема з ШІ</button>' +
      '<button class="btn btn-milk" type="button" id="w-add">Додати слово</button>' +
      '<button class="btn btn-milk" type="button" id="w-check"' + (own.length ? '' : ' disabled') + '>Перевірити всі</button>' +
      '<a class="btn btn-milk" href="' + esc(P.google.sheetUrl(T.ws.contentId)) + '" target="_blank" rel="noopener">Відкрити Таблицю</a></div>' +
      '<p class="hint">«Згенерувати з ШІ» підбирає кілька слів для теми за ключем OpenRouter; кожне проходить автоперевірку, ви обираєте, що додати. ' +
      P.wordcheck.LT_CREDIT_HTML + '.</p></section>' +
      '<section class="card tsec"><h2>Перевірені слова по темах</h2><ul class="counters">' + counters + '</ul></section>' +
      (iss.errors.length ? '<section class="card tsec"><h2>Помилки в Таблиці <span class="chip">' + iss.errors.length + '</span></h2>' +
        '<p class="hint">Ці рядки гра пропускає, решта працює. Виправте їх у Таблиці й натисніть «Оновити».</p><ul class="issues">' +
        iss.errors.map(function (e) { return '<li><b>Помилка в рядку ' + e.row + '</b> (лист ' + esc(e.kind) + '): ' + esc(e.msg) + '</li>'; }).join('') +
        '</ul><button class="btn btn-milk" type="button" id="w-refresh">Оновити</button></section>' : '') +
      (iss.warnings.length ? '<section class="card tsec"><h2>Попередження <span class="chip">' + iss.warnings.length + '</span></h2><ul class="issues">' +
        iss.warnings.map(function (e) { return '<li><b>Рядок ' + e.row + '</b> (лист ' + esc(e.kind) + '): ' + esc(e.msg) + '</li>'; }).join('') + '</ul></section>' : '') +
      (ownTopics.length ? '<section class="card tsec"><h2>Ваші теми <span class="chip">' + ownTopics.length + '</span></h2>' +
        '<p class="hint">Вбудовані теми видалити не можна. Тема видаляється разом з її правилами й словами.</p>' +
        '<ul class="word-list">' + topicsList + '</ul></section>' : '') +
      '<section class="card tsec"><h2>Ваші слова <span class="chip">' + own.length + '</span></h2>' +
      (pending ? '<p class="hint">Не перевірено: ' + pending + '. До контрольної потрапляють лише перевірені слова; решта — у тренуванні.</p>' : '') +
      (own.length ? '<p class="hint">Торкніться емоджі біля слова, щоб змінити картинку. Галочками можна вибрати кілька слів і видалити їх разом.</p>' +
        '<div class="btn-row btn-row-sm"><button class="btn btn-milk btn-danger" type="button" id="w-del-sel"' +
        (selN && !T.working ? '' : ' disabled') + '>Видалити вибрані (' + selN + ')</button>' +
        '<button class="btn btn-milk" type="button" id="w-sel-all">' + (selN === own.length ? 'Зняти всі' : 'Вибрати всі') + '</button></div>' : '') +
      (list ? '<ul class="word-list">' + list + '</ul>' :
        '<p class="empty">Власних слів ще немає. Вбудовані теми вже готові до гри; додайте своє слово кнопкою «Додати слово».</p>') +
      '</section>';
  }

  function bindWords() {
    bindEmojiPicker();
    all('[data-sel-word]').forEach(function (c) {
      c.addEventListener('change', function () {
        var id = c.getAttribute('data-sel-word');
        if (c.checked) T.selWords[id] = true; else delete T.selWords[id];
        draw();
      });
    });
    on('w-sel-all', 'click', function () {
      var own = ownWords(), allOn = own.every(function (w) { return T.selWords[w.id]; });
      T.selWords = {};
      if (!allOn) own.forEach(function (w) { T.selWords[w.id] = true; });
      draw();
    });
    on('w-del-sel', 'click', function () { deleteWords(Object.keys(T.selWords)); });
    all('[data-del-word]').forEach(function (b) {
      b.addEventListener('click', function () { deleteWords([b.getAttribute('data-del-word')]); });
    });
    all('[data-del-topic]').forEach(function (b) {
      b.addEventListener('click', function () { var id = b.getAttribute('data-del-topic'); T.delTopic = T.delTopic === id ? '' : id; draw(); });
    });
    on('dt-yes', 'click', function () { deleteTopic(T.delTopic); });
    on('dt-no', 'click', function () { T.delTopic = ''; draw(); });
    on('w-add', 'click', function () { openWordForm(null); });
    on('w-ai', 'click', function () { openAi(); });
    on('w-ai-topic', 'click', function () { openAi('__new'); });
    on('w-check', 'click', checkAll);
    on('w-refresh', 'click', function () { act('Оновлюємо з Таблиці…', function () { return P.content.refresh(true).then(function () { return ''; }); }); });
    all('[data-edit-word]').forEach(function (b) {
      b.addEventListener('click', function () { openWordForm(P.content.word(b.getAttribute('data-edit-word'))); });
    });
    all('[data-ok-word]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-ok-word');
        act('Позначаємо «Правильно»…', function () {
          return P.google.updateById(T.ws.contentId, 'words', id, { verified: 'TRUE', verifiedAt: today() }).then(function () {
            return refreshUntil(function () { var w = P.content.word(id); return w && w.verified; });
          }).then(function () { return '✓ Слово позначено як перевірене вами.'; });
        });
      });
    });
  }

  /* ---------- емоджі до слова (ТЗ § 5.8, § 9.1) ---------- */

  function emojiBtn(w) {
    return '<button type="button" class="emoji-btn' + (w.emoji ? '' : ' emoji-empty') + '" data-emoji-word="' + esc(w.id) + '" aria-label="' +
      (w.emoji ? 'Змінити емоджі ' + esc(w.emoji) : 'Додати емоджі') + ' до слова «' + esc(w.full) + '»">' + (w.emoji ? esc(w.emoji) : '＋') + '</button>';
  }

  /** Кнопки вибору емоджі: пропозиції ШІ, своє, «Без картинки». prefix — для форми слова й списку. */
  function emojiChoicesHtml(prefix, cur, pick) {
    var hasKey = P.ai && !!P.ai.key();
    var list = (pick && pick.list) || [];
    return '<div class="emoji-choices">' +
      (list.length ? '<div class="emoji-row" role="group" aria-label="Пропозиції ШІ">' + list.map(function (e) {
        return '<button type="button" class="emoji-opt' + (e === cur ? ' emoji-opt-on' : '') + '" data-' + prefix + '-emoji="' + esc(e) + '">' + esc(e) + '</button>';
      }).join('') + '</div>' : '') +
      (pick && pick.loading ? '<p class="hint busy">ШІ підбирає емоджі…</p>' : '') +
      (pick && pick.error ? '<p class="t-msg">' + esc(pick.error) + '</p>' : '') +
      '<div class="btn-row btn-row-sm">' +
      (hasKey ? '<button class="btn btn-milk" type="button" id="' + prefix + '-ai"' + (pick && pick.loading ? ' disabled' : '') + '>' +
        (list.length ? 'Ще варіанти' : 'Підібрати з ШІ') + '</button>' : '') +
      '<label class="emoji-own"><span>Своє</span><input id="' + prefix + '-own" maxlength="16" autocomplete="off" placeholder="🙂" value="' +
        esc(pick && pick.own != null ? pick.own : '') + '" aria-label="Своє емоджі (системна клавіатура емоджі)"></label>' +
      '<button class="btn btn-milk" type="button" data-' + prefix + '-emoji="">Без картинки</button></div>' +
      (hasKey ? '' : '<p class="hint">Пропозиції ШІ зʼявляться, коли додасте ключ OpenRouter у «Налаштуваннях».</p>') + '</div>';
  }

  function emojiPickerHtml(w) {
    return '<div class="emoji-picker"><p class="hint">Емоджі ілюструє значення слова, а не підказує написання. Зараз: ' +
      (w.emoji ? '<b class="emoji-cur">' + esc(w.emoji) + '</b>' : 'без картинки') + '.</p>' +
      emojiChoicesHtml('ep', w.emoji, T.emojiPick) +
      '<div class="btn-row btn-row-sm"><button class="btn btn-milk" type="button" id="ep-close">Закрити</button></div></div>';
  }

  function loadEmojiSuggestions(full, pick, redraw) {
    if (!P.ai || !P.ai.key() || pick.loading) return;
    pick.loading = true; pick.error = '';
    redraw();
    P.ai.suggestEmoji(full).then(function (list) {
      pick.list = list;
    }, function (e) {
      pick.error = e.message || String(e);
    }).then(function () { pick.loading = false; redraw(); });
  }

  function setWordEmoji(id, emoji) {
    var w = P.content.word(id);
    if (!w) return;
    var v = P.util.cleanEmoji(emoji);
    if (!v.ok) { T.emojiPick.error = 'Це не схоже на одне емоджі. Вставте одне емоджі з клавіатури.'; draw(); return; }
    act('Зберігаємо емоджі…', function () {
      return P.google.updateById(T.ws.contentId, 'words', id, { emoji: v.value }).then(function () {
        return refreshUntil(function () { var x = P.content.word(id); return x && x.emoji === v.value; });
      }).then(function () {
        T.emojiFor = ''; T.emojiPick = null;
        return v.value ? '✓ Емоджі «' + w.full + '» змінено на ' + v.value + '. Учні побачать його після оновлення сторінки.'
          : '✓ «' + w.full + '» тепер без картинки.';
      });
    });
  }

  function bindEmojiPicker() {
    all('[data-emoji-word]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-emoji-word');
        if (T.emojiFor === id) { T.emojiFor = ''; T.emojiPick = null; draw(); return; }
        T.emojiFor = id;
        T.emojiPick = { list: [], loading: false, error: '', own: '' };
        draw();
        var w = P.content.word(id);
        if (w) loadEmojiSuggestions(w.full, T.emojiPick, draw);
      });
    });
    if (!T.emojiFor) return;
    on('ep-close', 'click', function () { T.emojiFor = ''; T.emojiPick = null; draw(); });
    on('ep-ai', 'click', function () { var w = P.content.word(T.emojiFor); if (w) loadEmojiSuggestions(w.full, T.emojiPick, draw); });
    on('ep-own', 'input', function () { T.emojiPick.own = $('ep-own').value; });
    on('ep-own', 'change', function () { if ($('ep-own').value.trim()) setWordEmoji(T.emojiFor, $('ep-own').value); });
    all('[data-ep-emoji]').forEach(function (b) {
      b.addEventListener('click', function () { setWordEmoji(T.emojiFor, b.getAttribute('data-ep-emoji')); });
    });
  }

  function ctxForCheck(extraTopic) {
    return {
      topicExists: function (id) { return id === extraTopic || !!P.content.topic(id); },
      ruleExists: function (id) { return !!P.content.rule(id); }
    };
  }

  /** «Перевірити всі»: автоперевірка всіх власних слів, які вчитель ще не перевірив сам. */
  function checkAll() {
    var words = ownWords().filter(function (w) { return !w.verified; });
    if (!words.length) { T.note = 'Усі ваші слова вже перевірені вами.'; draw(); return; }
    act('Автоперевірка ' + words.length + ' ' + P.ui.plural(words.length, 'слова', 'слів', 'слів') + '…', function () {
      return P.wordcheck.check(words, ctxForCheck()).then(function (res) {
        var patches = {}, ok = 0;
        res.forEach(function (r) {
          patches[r.id] = { autoCheck: r.autoCheck, autoNote: r.autoCheck === 'ok' ? '' : r.autoNote };
          if (r.autoCheck === 'ok') ok++;
        });
        return P.google.updateMany(T.ws.contentId, 'words', patches).then(function () {
          return refreshUntil(function () {
            return res.every(function (r) { var w = P.content.word(r.id); return w && w.autoCheck === r.autoCheck; });
          });
        }).then(function () {
          return '✓ Перевірено: ' + ok + ' з ' + res.length + ' автоматично' +
            (ok < res.length ? '; решту перевірте вручну.' : '.');
        });
      });
    });
  }

  /* ---------- форма «Додати слово» (ТЗ § 9.5) ---------- */

  function openWordForm(w) {
    var topics = P.content.topics();
    if (w) {
      var di = w.display.indexOf('_');
      var chars = Array.from(w.full);
      // Позиція орфограми в слові: літера (answer) або проміжок («нічого»).
      var pos = w.answer === NOTHING ? { kind: 'gap', i: Array.from(w.display.slice(0, di)).length }
        : { kind: 'char', i: Array.from(w.display.slice(0, di)).length, len: Array.from(w.answer).length };
      T.wordForm = {
        id: w.id, topic: w.topic, full: chars.join(''), pos: pos, custom: w.options.join(' | '),
        ruleId: w.ruleId, ruleTouched: true, explanation: w.explanation, expTouched: true, paragraph: w.paragraph,
        isException: w.isException, exTouched: true, newTopic: null, error: '',
        emoji: w.emoji || '', emojiPick: { list: [], loading: false, error: '', own: '' }
      };
    } else {
      T.wordForm = {
        id: '', topic: topics.length ? topics[0].id : '', full: '', pos: null, custom: '', ruleId: '', ruleTouched: false,
        explanation: '', expTouched: false, paragraph: '', isException: false, exTouched: false, newTopic: null, error: '',
        emoji: '', emojiPick: { list: [], loading: false, error: '', own: '' }
      };
    }
    T.note = '';
    draw();
  }

  /** Слово з форми у форматі рядка words або null, якщо орфограму ще не вибрано. */
  function formWord(f) {
    if (!f.full || !f.pos) return null;
    var chars = Array.from(f.full), i = f.pos.i, answer, display;
    if (f.pos.kind === 'gap') {
      answer = NOTHING;
      display = chars.slice(0, i).join('') + '_' + chars.slice(i).join('');
    } else {
      var len = f.pos.len || 1;
      answer = chars.slice(i, i + len).join('');
      display = chars.slice(0, i).join('') + '_' + chars.slice(i + len).join('');
    }
    var topicId = f.newTopic ? '__new' : f.topic;
    var tpl = P.wordcheck.optionsFor(topicId, answer, display);
    var options = tpl || P.content.parseOptions(f.custom || (answer + ' | ' + NOTHING));
    return {
      id: f.id || '', topic: f.topic, display: display, options: options, answer: answer, full: f.full,
      ruleId: f.ruleId, paragraph: f.paragraph, isException: f.isException, explanation: f.explanation, templated: !!tpl
    };
  }

  /** Підказки з правила теми: правило, пояснення, §, «Виняток» (ТЗ § 9.5, п. 5). */
  function suggest(f) {
    var w = formWord(f);
    if (!w) return null;
    var rc = P.wordcheck.ruleCheck(w);
    var rule = P.content.rule(rc.ruleId) && P.content.rule(rc.ruleId).topic === f.topic ? rc.ruleId : '';
    if (!f.ruleTouched && rule) f.ruleId = rule;
    var r = P.content.rule(f.ruleId);
    if (!f.expTouched && r) f.explanation = r.text;
    if (!f.paragraph || !f.expTouched) {
      var t = P.content.topic(f.topic);
      f.paragraph = r ? r.paragraph : (f.newTopic ? f.newTopic.paragraphs : t && t.paragraphs) || f.paragraph;
    }
    if (!f.exTouched) {
      // Суперечить загальному правилу → пропонуємо «Виняток».
      f.isException = rc.verdict === 'contradicts';
      if (f.isException) rc = P.wordcheck.ruleCheck(formWord(f));
    }
    return rc;
  }

  function lettersHtml(f) {
    var chars = Array.from(f.full);
    if (!chars.length) return '<p class="hint">Введіть слово — і натисніть на літеру-орфограму або на проміжок між літерами («нічого не писати»).</p>';
    var out = [];
    chars.forEach(function (ch, i) {
      if (i > 0) {
        var gOn = f.pos && f.pos.kind === 'gap' && f.pos.i === i;
        out.push('<button type="button" class="lgap' + (gOn ? ' lgap-on' : '') + '" data-gap="' + i + '" aria-label="Проміжок між «' +
          esc(chars[i - 1]) + '» і «' + esc(ch) + '»: нічого не писати"></button>');
      }
      var on = f.pos && f.pos.kind === 'char' && i >= f.pos.i && i < f.pos.i + (f.pos.len || 1);
      out.push('<button type="button" class="lchar' + (on ? ' lchar-on' : '') + '" data-char="' + i + '" aria-label="Літера ' + esc(ch) + '">' + esc(ch) + '</button>');
    });
    return '<div class="letters" role="group" aria-label="Натисніть на орфограму">' + out.join('') + '</div>';
  }

  function wordFormHtml() {
    var f = T.wordForm, rc = suggest(f), w = formWord(f);
    var topics = P.content.topics();
    var topicOpts = topics.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (!f.newTopic && t.id === f.topic ? ' selected' : '') + '>' + esc(t.title) + '</option>';
    }).join('') + '<option value="__new"' + (f.newTopic ? ' selected' : '') + '>+ Нова тема</option>';
    var rules = f.newTopic ? [] : P.content.rulesOf(f.topic);
    var colors = Object.keys(P.content.PALETTE);
    return '<section class="card tsec word-form"><h2>' + (f.id ? 'Змінити слово' : 'Додати слово') + '</h2>' +
      '<label class="field"><span>Тема</span><select id="wf-topic">' + topicOpts + '</select></label>' +
      (f.newTopic ? '<div class="new-topic"><label class="field"><span>Назва нової теми</span><input id="wf-nt-title" maxlength="40" value="' + esc(f.newTopic.title) + '"></label>' +
        '<label class="field"><span>Колір</span><select id="wf-nt-color">' + colors.map(function (c) {
          return '<option value="' + c + '"' + (c === f.newTopic.color ? ' selected' : '') + '>' + c + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>§ правопису</span><input id="wf-nt-para" maxlength="20" placeholder="§ 49" value="' + esc(f.newTopic.paragraphs) + '"></label></div>' : '') +
      '<label class="field"><span>Слово повністю</span><input id="wf-full" maxlength="40" autocomplete="off" placeholder="сімʼя" value="' + esc(f.full) + '"></label>' +
      lettersHtml(f) +
      (w ? '<p class="wf-preview">Учень побачить: <b class="pick-word">' + esc(w.display.replace('_', ' _ ')) + '</b> · варіанти: ' +
        esc(w.options.map(P.ui.optionLabel).join(' | ')) + '</p>' : '') +
      (w && !w.templated ? '<label class="field"><span>Варіанти через «|» («—» — нічого не писати)</span><input id="wf-custom" value="' +
        esc(f.custom || w.options.join(' | ')) + '"></label>' : '') +
      (rc && rc.note ? '<p class="hint">' + esc(rc.note) + '</p>' : '') +
      (rules.length ? '<label class="field"><span>Правило</span><select id="wf-rule"><option value="">—</option>' + rules.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === f.ruleId ? ' selected' : '') + '>' + esc(r.title) + '</option>';
      }).join('') + '</select></label>' : '') +
      '<label class="field"><span>Пояснення (бачить учень після відповіді)</span><textarea id="wf-exp" rows="2" maxlength="200">' + esc(f.explanation) + '</textarea></label>' +
      '<label class="field"><span>§</span><input id="wf-para" maxlength="20" value="' + esc(f.paragraph) + '"></label>' +
      '<label class="check"><input type="checkbox" id="wf-ex"' + (f.isException ? ' checked' : '') + '> Виняток (картка в колекції учня)</label>' +
      '<fieldset class="field"><legend>Емоджі: ' + (f.emoji ? '<b class="emoji-cur">' + esc(f.emoji) + '</b>' : 'без картинки') + '</legend>' +
      emojiChoicesHtml('wfe', f.emoji, f.emojiPick) + '</fieldset>' +
      (f.error ? '<p class="t-msg" role="alert">' + esc(f.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="wf-save"' + (T.working ? ' disabled' : '') + '>Зберегти</button>' +
      '<button class="btn btn-milk" type="button" id="wf-cancel">Скасувати</button></div>' +
      '<p class="hint">Після збереження слово пройде автоперевірку: правило теми й словник. ' + P.wordcheck.LT_CREDIT_HTML + '.</p></section>';
  }

  function bindWordForm() {
    var f = T.wordForm;
    on('wf-topic', 'change', function () {
      var v = $('wf-topic').value;
      if (v === '__new') { f.newTopic = f.newTopic || { title: '', color: 'violet', paragraphs: '' }; f.topic = ''; }
      else { f.newTopic = null; f.topic = v; }
      f.ruleId = ''; f.ruleTouched = false; f.expTouched = false; f.exTouched = false; f.custom = '';
      draw();
    });
    on('wf-nt-title', 'input', function () { f.newTopic.title = $('wf-nt-title').value; });
    on('wf-nt-color', 'change', function () { f.newTopic.color = $('wf-nt-color').value; });
    on('wf-nt-para', 'input', function () { f.newTopic.paragraphs = $('wf-nt-para').value; if (!f.paragraph) f.paragraph = f.newTopic.paragraphs; });
    on('wf-full', 'change', function () {
      var v = P.wordcheck.normalize($('wf-full').value).replace(/\s+/g, '');
      if (v !== f.full) { f.full = v; f.pos = null; f.ruleTouched = false; f.expTouched = false; f.exTouched = false; }
      draw();
      var inp = $('wf-full'); if (inp) inp.blur();
    });
    on('wf-full', 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('wf-full').blur(); } });
    all('[data-char]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = parseInt(b.getAttribute('data-char'), 10), chars = Array.from(f.full);
        // Подвоєння: натиснута літера з такою ж наступною — орфограма з двох літер.
        var len = f.topic === 'doubling' && chars[i + 1] === chars[i] ? 2 : 1;
        f.pos = { kind: 'char', i: i, len: len };
        f.custom = ''; f.exTouched = false;
        draw();
      });
    });
    all('[data-gap]').forEach(function (b) {
      b.addEventListener('click', function () {
        f.pos = { kind: 'gap', i: parseInt(b.getAttribute('data-gap'), 10) };
        f.custom = ''; f.exTouched = false;
        draw();
      });
    });
    on('wf-custom', 'change', function () { f.custom = $('wf-custom').value; draw(); });
    on('wf-rule', 'change', function () { f.ruleId = $('wf-rule').value; f.ruleTouched = true; f.expTouched = false; draw(); });
    on('wf-exp', 'input', function () { f.explanation = $('wf-exp').value; f.expTouched = true; });
    on('wf-para', 'input', function () { f.paragraph = $('wf-para').value; });
    on('wf-ex', 'change', function () { f.isException = $('wf-ex').checked; f.exTouched = true; draw(); });
    all('[data-wfe-emoji]').forEach(function (b) {
      b.addEventListener('click', function () { f.emoji = b.getAttribute('data-wfe-emoji'); draw(); });
    });
    on('wfe-own', 'input', function () { f.emojiPick.own = $('wfe-own').value; });
    on('wfe-own', 'change', function () {
      var v = P.util.cleanEmoji($('wfe-own').value);
      f.emojiPick.error = v.ok ? '' : 'Це не схоже на одне емоджі.';
      if (v.ok && v.value) f.emoji = v.value;
      draw();
    });
    on('wfe-ai', 'click', function () {
      if (!f.full) { f.emojiPick.error = 'Спершу введіть слово.'; draw(); return; }
      loadEmojiSuggestions(f.full, f.emojiPick, draw);
    });
    on('wf-cancel', 'click', function () { T.wordForm = null; draw(); });
    on('wf-save', 'click', saveWord);
  }

  function saveWord() {
    var f = T.wordForm;
    f.error = '';
    var nt = f.newTopic;
    if (nt && !String(nt.title || '').trim()) f.error = 'Введіть назву нової теми.';
    else if (!f.full) f.error = 'Введіть слово.';
    else if (!f.pos) f.error = 'Натисніть на орфограму в слові (літеру або проміжок між літерами).';
    var topicId = nt ? P.util.newId('topics') : f.topic;
    var w = formWord(f);
    if (!f.error) {
      w.topic = topicId;
      w.explanation = String(w.explanation || '').trim();
      w.paragraph = String(w.paragraph || '').trim();
      var bad = P.wordcheck.structure(w, ctxForCheck(topicId));
      if (bad.length) f.error = bad.join('; ');
    }
    if (f.error) { draw(); return; }
    var editing = !!f.id, id = f.id || P.util.newId('words');
    w.id = id;
    act('Зберігаємо слово й запускаємо автоперевірку…', function () {
      var p = nt ? P.google.appendRow(T.ws.contentId, 'topics', {
        id: topicId, title: nt.title.trim(), color: nt.color, illustration: '', order: '100',
        paragraphs: String(nt.paragraphs || w.paragraph).trim(), example: 'FALSE'
      }) : Promise.resolve();
      var result = null;
      return p.then(function () {
        return P.wordcheck.check([w], ctxForCheck(topicId));
      }).then(function (res) {
        result = res[0];
        var row = {
          id: id, topic: topicId, display: w.display, options: w.options.join(' | '), answer: w.answer, full: w.full,
          ruleId: w.ruleId || '', paragraph: w.paragraph, isException: w.isException ? 'TRUE' : 'FALSE',
          explanation: w.explanation, emoji: f.emoji || '', autoCheck: result.autoCheck, autoNote: result.autoCheck === 'ok' ? '' : result.autoNote,
          verified: 'FALSE', verifiedAt: '', example: 'FALSE'
        };
        return editing ? P.google.updateById(T.ws.contentId, 'words', id, row) : P.google.appendRow(T.ws.contentId, 'words', row);
      }).then(function () {
        return refreshUntil(function () { var x = P.content.word(id); return x && x.full === w.full && x.autoCheck === result.autoCheck; });
      }).then(function () {
        T.wordForm = null;
        return result.autoCheck === 'ok' ? '✓ «' + w.full + '» збережено й перевірено автоматично.'
          : '«' + w.full + '» збережено. Перевірте вручну: ' + result.autoNote;
      });
    });
  }

  /* ---------- ШІ-помічник: генерація слів через OpenRouter ---------- */

  function openAi(topic) {
    var topics = P.content.topics();
    T.aiForm = { topic: topic || (topics.length ? topics[0].id : ''), count: 10, wish: '', key: '', items: null, error: '', title: '', gen: null };
    T.note = '';
    draw();
  }

  function aiItemHtml(it, i) {
    var w = it.w, r = it.res;
    var word = w.display.split('_').length === 2 ? P.ui.wordFull(w) : esc(w.full);
    var bad = r.autoCheck !== 'ok';
    return '<li class="word-item' + (bad ? ' word-manual' : '') + '"><label class="word-line">' +
      '<input type="checkbox" data-ai-item="' + i + '"' + (it.on ? ' checked' : '') + (it.invalid ? ' disabled' : '') + '> ' +
      (w.emoji ? '<span class="emoji-cur" aria-hidden="true">' + esc(w.emoji) + '</span>' : '') +
      '<span class="pick-word">' + word + '</span>' +
      '<small>' + esc(w.options.map(P.ui.optionLabel).join(' | ')) + (w.isException ? ' · виняток' : '') + ' · ' + esc(w.paragraph) + '</small>' +
      '<span class="chip' + (bad ? ' chip-warn' : '') + '">' + (it.invalid ? 'помилка формату' : bad ? 'перевірити вручну' : 'перевірено ✓') + '</span></label>' +
      '<p class="word-note">' + esc(w.explanation) + (it.invalid ? ' <b>' + esc(it.invalid) + '</b>' : bad && r.autoNote ? ' <b>' + esc(r.autoNote) + '</b>' : '') + '</p></li>';
  }

  function aiHtml() {
    var a = T.aiForm, hasKey = !!P.ai.key();
    var topicOpts = P.content.topics().map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === a.topic ? ' selected' : '') + '>' + esc(t.title) + '</option>';
    }).join('') + '<option value="__new"' + (a.topic === '__new' ? ' selected' : '') + '>+ Нова тема з ШІ</option>';
    var isNew = a.topic === '__new';
    var counts = [5, 10, 15, 20].map(function (n) {
      return '<option' + (n === a.count ? ' selected' : '') + '>' + n + '</option>';
    }).join('');
    var items = isNew ? (a.gen && a.gen.items) : a.items;
    var picked = items ? items.filter(function (x) { return x.on; }).length : 0;
    return '<section class="card tsec"><h2>' + (isNew ? 'Нова тема з ШІ' : 'Згенерувати слова з ШІ') + '</h2>' +
      (hasKey ? '' : '<label class="field"><span>Ключ OpenRouter</span>' +
        '<input id="ai-key" autocomplete="off" spellcheck="false" placeholder="sk-or-…" value="' + esc(a.key) + '"></label>' +
        '<p class="hint">Ключ створюється на <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. ' +
        'Він зберігається лише в цьому браузері; змінити чи видалити — у «Налаштуваннях».</p>') +
      '<div class="form-grid">' +
      '<label class="field"><span>Тема</span><select id="ai-topic">' + topicOpts + '</select></label>' +
      (isNew ? '<label class="field"><span>Назва теми</span><input id="ai-title" maxlength="40" placeholder="напр. Велика буква" value="' + esc(a.title) + '"></label>'
        : '<label class="field"><span>Скільки слів</span><select id="ai-count">' + counts + '</select></label>') +
      '<label class="field"><span>Побажання (необовʼязково)</span><input id="ai-wish" maxlength="200" placeholder="напр. більше винятків, слова про природу" value="' + esc(a.wish) + '"></label>' +
      '</div>' +
      (isNew ? '<p class="hint">ШІ складе тему, 2–4 правила й до 16 слів, які граються в усіх жанрах. Підходять теми з однією орфограмою на слово: ' +
        'велика буква, пре-/при-, ненаголошені е/и тощо. Зазвичай коштує 0,05–0,10 $ на рахунку OpenRouter.</p>' : '') +
      (a.error ? '<p class="t-msg" role="alert">' + esc(a.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn ' + (items ? 'btn-milk' : 'btn-primary') + '" type="button" id="ai-go"' + (T.working ? ' disabled' : '') + '>' +
      (isNew ? (items ? 'Згенерувати заново' : 'Згенерувати тему') : items ? 'Згенерувати ще' : 'Згенерувати') + '</button>' +
      '<button class="btn btn-milk" type="button" id="ai-cancel">Скасувати</button></div></section>' +
      (isNew ? (a.gen ? topicPreviewHtml(a.gen, picked) : '') : a.items ? '<section class="card tsec"><h2>Що запропонував ШІ <span class="chip">' + a.items.length + '</span></h2>' +
        (a.items.length ? '<p class="hint">Позначено слова, які підтвердила автоперевірка. Решту можна додати теж: вони потраплять у тренування, а в контрольну — після вашого «Правильно».</p>' +
          '<ul class="word-list">' + a.items.map(aiItemHtml).join('') + '</ul>' +
          '<button class="btn btn-primary" type="button" id="ai-save"' + (picked && !T.working ? '' : ' disabled') + '>Додати вибрані (' + picked + ')</button>'
          : '<p class="empty">Нових слів немає: усе запропоноване вже є в темі. Спробуйте інше побажання.</p>') +
        '</section>' : '');
  }

  function bindAi() {
    var a = T.aiForm;
    on('ai-key', 'input', function () { a.key = $('ai-key').value.trim(); });
    on('ai-topic', 'change', function () { a.topic = $('ai-topic').value; a.items = null; a.gen = null; a.error = ''; draw(); });
    on('ai-title', 'input', function () { a.title = $('ai-title').value; });
    on('ai-rules-ok', 'change', function () { a.gen.rulesOk = $('ai-rules-ok').checked; draw(); });
    on('ai-save-topic', 'click', saveAiTopic);
    on('ai-count', 'change', function () { a.count = parseInt($('ai-count').value, 10) || 10; });
    on('ai-wish', 'input', function () { a.wish = $('ai-wish').value; });
    on('ai-cancel', 'click', function () { T.aiForm = null; draw(); });
    on('ai-go', 'click', generateAi);
    on('ai-save', 'click', saveAi);
    all('[data-ai-item]').forEach(function (c) {
      c.addEventListener('change', function () {
        (a.topic === '__new' ? a.gen.items : a.items)[+c.getAttribute('data-ai-item')].on = c.checked;
        draw();
      });
    });
  }

  function generateAi() {
    var a = T.aiForm;
    a.error = '';
    if (!P.ai.key()) {
      if (!/^\S{20,}$/.test(a.key)) { a.error = 'Вставте ключ OpenRouter (починається з sk-or-).'; draw(); return; }
      P.ai.setKey(a.key);
      a.key = '';
    }
    if (a.topic === '__new') { generateAiTopic(); return; }
    act('ШІ підбирає слова, до хвилини…', function () {
      return P.ai.generate(a.topic, a.count, a.wish).then(function (words) {
        words.forEach(function (w, i) { w.id = 'ai-' + i; });
        T.working = 'Автоперевірка ' + words.length + ' ' + P.ui.plural(words.length, 'слова', 'слів', 'слів') + '…';
        draw();
        return P.wordcheck.check(words, ctxForCheck()).then(function (res) {
          a.items = aiItems(words, res, ctxForCheck());
          return '';
        });
      }, function (e) {
        a.error = e.message || String(e);
        return '';
      });
    });
  }

  /** Пропозиції ШІ зі статусом: некоректні (формат або жанри) вимкнено, перевірені — позначено. */
  function aiItems(words, res, ctx) {
    return words.map(function (w, i) {
      var bad = P.wordcheck.structure(w, ctx).concat(P.ai.genreProblems(w));
      var invalid = bad.length ? bad.join('; ') : '';
      return { w: w, res: res[i], invalid: invalid, on: !invalid && res[i].autoCheck === 'ok' };
    });
  }

  function topicCtx(gen) {
    var ids = {};
    gen.rules.forEach(function (r) { ids[r.id] = 1; });
    return {
      topicExists: function (id) { return id === gen.topic.id || !!P.content.topic(id); },
      ruleExists: function (id) { return !!ids[id] || !!P.content.rule(id); }
    };
  }

  function generateAiTopic() {
    var a = T.aiForm;
    if (!String(a.title || '').trim()) { a.error = 'Введіть назву теми.'; draw(); return; }
    a.gen = null;
    act('ШІ складає тему, правила й слова, до 2 хвилин…', function () {
      return P.ai.generateTopic(a.title, a.wish).then(function (gen) {
        gen.words.forEach(function (w, i) { w.id = 'ai-' + i; });
        T.working = 'Автоперевірка ' + gen.words.length + ' ' + P.ui.plural(gen.words.length, 'слова', 'слів', 'слів') + '…';
        draw();
        return P.wordcheck.check(gen.words, topicCtx(gen)).then(function (res) {
          gen.items = aiItems(gen.words, res, topicCtx(gen));
          gen.rulesOk = false;
          a.gen = gen;
          return '';
        });
      }, function (e) {
        a.error = e.message || String(e);
        return '';
      });
    });
  }

  function topicPreviewHtml(gen, picked) {
    var t = gen.topic, pal = P.content.PALETTE[t.color] || {}, c = P.content.cfg();
    var ok = gen.items.filter(function (x) { return x.on; }).length;
    var pdf = c.pravopysPdfUrl;
    return '<section class="card tsec"><h2><span class="dot" style="background:' + esc(pal.hex || '#888') + '"></span> ' + esc(t.title) +
      (t.paragraphs ? ' <span class="chip">' + esc(t.paragraphs) + '</span>' : '') + '</h2>' +
      '<h3>Правила</h3><p class="hint"><b>Перевірте кожне правило й §</b>: ШІ може помилитися з номером параграфа.' +
      (pdf ? ' <a href="' + esc(pdf) + '" target="_blank" rel="noopener">Правопис 2019 (PDF)</a>' : '') + '</p>' +
      '<ul class="issues">' + gen.rules.map(function (r) {
        return '<li><b>' + esc(r.title) + '</b> · ' + esc(r.paragraph) + '<br>' + esc(r.text) +
          (r.examples.length ? '<br><small>' + esc(r.examples.join('; ')) + '</small>' : '') + '</li>';
      }).join('') + '</ul>' +
      '<label class="check"><input type="checkbox" id="ai-rules-ok"' + (gen.rulesOk ? ' checked' : '') + '> Я перевірив(-ла) правила й §</label>' +
      '</section>' +
      '<section class="card tsec"><h2>Слова <span class="chip">' + gen.items.length + '</span></h2>' +
      '<p class="hint">Усі слова граються в кожному жанрі. Позначено ті, що підтвердив словник; для контрольної за темою потрібно ≥ ' + c.quizSize +
      ' перевірених (зараз ' + ok + '). Решту можна додати й позначити «Правильно» потім.</p>' +
      '<ul class="word-list">' + gen.items.map(aiItemHtml).join('') + '</ul>' +
      '<button class="btn btn-primary" type="button" id="ai-save-topic"' + (picked && gen.rulesOk && !T.working ? '' : ' disabled') + '>' +
      'Зберегти тему (' + picked + ' ' + P.ui.plural(picked, 'слово', 'слова', 'слів') + ')</button>' +
      (gen.rulesOk ? '' : '<p class="hint">Щоб зберегти, підтвердіть правила.</p>') + '</section>';
  }

  function wordRow(w, r) {
    return {
      id: P.util.newId('words'), topic: w.topic, display: w.display, options: w.options.join(' | '), answer: w.answer, full: w.full,
      ruleId: w.ruleId || r.ruleId || '', paragraph: w.paragraph, isException: w.isException ? 'TRUE' : 'FALSE',
      explanation: w.explanation, emoji: w.emoji || '', autoCheck: r.autoCheck, autoNote: r.autoCheck === 'ok' ? '' : r.autoNote,
      verified: 'FALSE', verifiedAt: '', example: 'FALSE'
    };
  }

  function saveAiTopic() {
    var gen = T.aiForm.gen;
    var picked = gen.items.filter(function (x) { return x.on && !x.invalid; });
    if (!picked.length || !gen.rulesOk) return;
    var t = gen.topic;
    var order = P.content.topics().reduce(function (m, x) { return Math.max(m, parseInt(x.order, 10) || 0); }, 0) + 10;
    var data = {
      topics: [{ id: t.id, title: t.title, color: t.color, illustration: '', order: String(order), paragraphs: t.paragraphs, example: 'FALSE' }],
      rules: gen.rules.map(function (r) {
        return { id: r.id, topic: t.id, title: r.title, text: r.text, examples: r.examples.join('; '), paragraph: r.paragraph, example: 'FALSE' };
      }),
      words: picked.map(function (it) { return wordRow(it.w, it.res); })
    };
    act('Зберігаємо тему «' + t.title + '» у Таблицю…', function () {
      return P.google.appendToTabs(T.ws.contentId, data).then(function () {
        return refreshUntil(function () {
          return !!P.content.topic(t.id) && data.words.every(function (r) { return !!P.content.word(r.id); });
        });
      }).then(function () {
        T.aiForm = null;
        var q = P.content.canQuiz(t.id);
        return '✓ Тема «' + t.title + '» додана: ' + data.words.length + ' ' + P.ui.plural(data.words.length, 'слово', 'слова', 'слів') +
          ', правил: ' + data.rules.length + '. Вона вже на головній.' +
          (q.ok ? '' : ' Для контрольної за темою позначте «Правильно» ще ' + (q.need - q.have) + ' ' + P.ui.plural(q.need - q.have, 'слово', 'слова', 'слів') + '.');
      });
    });
  }

  function saveAi() {
    var a = T.aiForm, picked = a.items.filter(function (x) { return x.on && !x.invalid; });
    if (!picked.length) return;
    var rows = picked.map(function (it) { return wordRow(it.w, it.res); });
    act('Додаємо ' + rows.length + ' ' + P.ui.plural(rows.length, 'слово', 'слова', 'слів') + ' в Таблицю…', function () {
      return P.google.appendRows(T.ws.contentId, 'words', rows).then(function () {
        return refreshUntil(function () { return rows.every(function (r) { return !!P.content.word(r.id); }); });
      }).then(function () {
        T.aiForm = null;
        return '✓ Додано слів: ' + rows.length + '.';
      });
    });
  }

  function aiSettingsHtml() {
    var k = P.ai.maskedKey();
    return '<section class="card tsec"><h2>ШІ-помічник (OpenRouter)</h2>' +
      '<p class="hint">Ключ і модель зберігаються лише в цьому браузері. Слова надсилаються тільки на openrouter.ai, без імен і результатів учнів.</p>' +
      '<form id="ai-set" class="form-grid" novalidate>' +
      '<label class="field"><span>Ключ' + (k ? ' (зараз ' + esc(k) + ')' : '') + '</span>' +
      '<input name="key" autocomplete="off" spellcheck="false" placeholder="' + (k ? 'новий ключ, щоб замінити' : 'sk-or-…') + '"></label>' +
      '<label class="field"><span>Модель</span><input name="model" spellcheck="false" value="' + esc(P.ai.model()) + '"></label>' +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">Зберегти</button>' +
      (k ? '<button class="btn btn-milk" type="button" id="ai-forget">Видалити ключ</button>' : '') + '</div>' +
      '</form></section>';
  }

  function bindAiSettings() {
    var f = $('ai-set');
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault();
      var k = f.elements.key.value.trim();
      if (k) P.ai.setKey(k);
      P.ai.setModel(f.elements.model.value.trim());
      T.note = '✓ Налаштування ШІ збережено.';
      draw();
    });
    on('ai-forget', 'click', function () { P.ai.setKey(''); T.note = 'Ключ OpenRouter видалено з цього браузера.'; draw(); });
  }

  /* ---------- вкладка «Налаштування» ---------- */

  function settingsHtml() {
    var ws = T.ws, started = Object.keys(T.steps).length > 0;
    var reserved = sheetIssues().reserved.length;
    var tests = P.content.tests();
    var whatOpts = P.content.topics().map(function (t) {
      return '<option value="topic:' + esc(t.id) + '">Тема: ' + esc(t.title) + '</option>';
    }).concat(tests.map(function (q) {
      return '<option value="quiz:' + esc(q.id) + '">Контрольна: ' + esc(q.title) + '</option>';
    })).join('');
    return '<section class="card tsec"><h2>Акаунт</h2><dl class="kv">' +
      '<dt>Google</dt><dd>' + esc(T.user ? (T.user.displayName || '') + (T.user.emailAddress ? ' · ' + T.user.emailAddress : '') : '—') + '</dd>' +
      '<dt>Папка</dt><dd><a href="' + esc(P.google.folderUrl(ws.folderId)) + '" target="_blank" rel="noopener">Правопис-гра</a></dd>' +
      '<dt>Таблиця</dt><dd><a href="' + esc(P.google.sheetUrl(ws.contentId)) + '" target="_blank" rel="noopener">ваші слова й контрольні</a></dd>' +
      '<dt>Форма</dt><dd><a href="' + esc(P.google.formEditUrl(ws.formId)) + '" target="_blank" rel="noopener">Відкрити Форму результатів</a></dd>' +
      '</dl></section>' +
      '<section class="card tsec"><h2>Перевірити все</h2>' +
      '<p class="hint">Перевіряє доступ, публікацію Форми, лист settings і робить тестовий запис. Те, що можна, виправляє автоматично: ' +
      'відновлює settings, створює нову Форму, якщо стару видалено. Посилання для учнів не змінюється.</p>' +
      (started ? stepsHtml() : '') +
      (T.stepsError ? '<p class="t-msg" role="alert">' + esc(T.stepsError) + '</p>' : '') +
      (T.checkedOk ? '<p class="ok-line">Усе в порядку ✓</p>' : '') +
      '<button class="btn btn-primary" type="button" id="t-check"' + (T.checking ? ' disabled' : '') + '>' +
      (T.checking ? 'Перевіряємо…' : 'Перевірити все') + '</button></section>' +
      (reserved ? '<section class="card tsec"><h2>Копія вбудованих слів</h2>' +
        '<p class="hint">У вашій Таблиці є ' + reserved + ' ' + P.ui.plural(reserved, 'рядок', 'рядки', 'рядків') +
        ' зі старою копією вбудованих тем і слів. Гра їх уже ігнорує: вбудовані слова завжди беруться з сайту. ' +
        'Кнопка видалить незмінені рядки; рядки, які ви змінювали, стануть вашими власними словами й пройдуть автоперевірку.</p>' +
        '<button class="btn btn-milk" type="button" id="t-cleanup"' + (T.working ? ' disabled' : '') + '>Прибрати з Таблиці копію вбудованих слів</button></section>' : '') +
      '<section class="card tsec"><h2>Перевірити код результату</h2>' +
      '<p class="hint">Для скриншота екрана результату учня.</p>' +
      '<form id="check-form" class="form-grid" novalidate>' +
      '<label class="field"><span>Імʼя учня (як у результаті)</span><input name="name" required></label>' +
      '<label class="field"><span>Тема або контрольна</span><select name="what">' + whatOpts + '</select></label>' +
      '<label class="field"><span>Оцінка</span><input name="score" type="number" min="1" max="12" required></label>' +
      '<label class="field"><span>Дата</span><input name="date" type="date" value="' + today() + '" required></label>' +
      '<label class="field"><span>Код перевірки</span><input name="code" maxlength="6" autocapitalize="characters" required></label>' +
      '<button class="btn btn-primary" type="submit">Перевірити</button>' +
      '</form><p id="check-out" class="check-out" role="status"></p></section>' +
      aiSettingsHtml() +
      '<section class="card tsec"><h2>Вийти</h2>' +
      '<p class="hint">Відкликає доступ сайту до вашого Диска на цьому пристрої. Файли лишаються в Диску; увійшовши знову, ви побачите все як було.</p>' +
      '<button class="btn btn-milk" type="button" id="t-logout">Вийти</button></section>';
  }

  function bindSettings() {
    bindAiSettings();
    on('t-check', 'click', function () { runEnsure(false); });
    on('t-cleanup', 'click', function () {
      if (!window.confirm('Прибрати з Таблиці незмінені рядки вбудованих тем і слів? Змінені рядки лишаться як ваші власні.')) return;
      act('Прибираємо копію вбудованих слів…', function () {
        return P.google.cleanupBundled(T.ws.contentId).then(function (r) {
          return refreshUntil(function () { return !sheetIssues().reserved.length; }).then(function () {
            return '✓ Видалено рядків: ' + r.removed + (r.kept ? '; змінених, що стали вашими: ' + r.kept + ' (перевірте їх на вкладці «Слова»)' : '') + '.';
          });
        });
      });
    });
    var form = $('check-form');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, out = $('check-out');
      var code = f.code.value.trim().toUpperCase();
      if (!f.name.value.trim() || !f.score.value || !code) {
        out.className = 'check-out bad';
        out.textContent = 'Заповніть імʼя, оцінку й код.';
        return;
      }
      var what = String(f.what.value || ''), quiz = what.indexOf('quiz:') === 0 ? what.slice(5) : '';
      var topic = what.indexOf('topic:') === 0 ? what.slice(6) : '';
      var expected = P.grade.checkCode({ name: f.name.value, quiz: quiz, topic: topic, score: f.score.value, date: f.date.value });
      out.className = 'check-out ' + (expected === code ? 'ok' : 'bad');
      out.textContent = expected === code ? '✓ Код збігається: результат справжній.' : '✗ Код не збігається. Перевірте написання імені, оцінку й дату.';
    });
  }

  /* ---------- дії ---------- */

  function onStep(id, status, detail) {
    T.steps[id] = { status: status, detail: detail || '' };
    draw();
  }

  /** create=true — «Підключити / Продовжити»; false — «Перевірити все». */
  function runEnsure(create) {
    T.steps = {};
    T.stepsError = '';
    T.checkedOk = false;
    if (create) T.phase = 'creating'; else T.checking = true;
    draw();
    P.google.ensure(onStep, { create: create }).then(function (ws) {
      T.ws = ws;
      T.checking = false;
      if (create) { T.phase = 'ready'; T.tab = 'tests'; T.steps = {}; }
      else T.checkedOk = true;
      T.results = null;
      useWorkspace();
      draw();
      loadResults();
      loadRoster();
    }, function (e) {
      T.checking = false;
      if (fail(e)) return;
      if (e.ws) T.ws = T.ws && T.phase === 'ready' ? T.ws : e.ws;
      if (create) T.phase = 'empty';
      T.stepsError = e.message || String(e);
      draw();
    });
  }

  /** Пристрій вчителя показує його ж слова й контрольні (вкладки, гра). */
  function useWorkspace() {
    var cur = P.content.workspace();
    if (!cur || cur.id !== T.ws.contentId) P.content.setWorkspace(T.ws.contentId, className());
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
    P.google.signIn().then(resume, function (e) { toLogin(e.message || String(e)); });
  }

  /** Після входу (або з токеном, збереженим до перезавантаження): знайти простір у Диску. */
  function resume() {
    T.phase = 'busy';
    T.busy = 'Шукаємо ваші файли в Диску…';
    draw();
    Promise.all([P.google.find(), P.google.account().catch(function () { return null; })]).then(function (r) {
      T.ws = r[0];
      T.user = r[1];
      T.steps = {};
      T.stepsError = '';
      if (isComplete(T.ws)) {
        T.phase = 'ready';
        useWorkspace();
        loadResults();
        loadRoster();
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
      T.ws = null; T.user = null; T.results = null; T.steps = {}; T.stepsError = ''; T.tab = 'tests';
      T.roster = null; T.rosterError = ''; T.classForm = null;
      T.builder = null; T.wordForm = null; T.aiForm = null; T.note = '';
      T.emojiFor = ''; T.emojiPick = null; T.selWords = {}; T.delTopic = '';
      toLogin('Ви вийшли. Файли лишились у Google Диску.');
    });
  }

  function bind() {
    on('t-login', 'click', login);
    on('t-create', 'click', function () { runEnsure(true); });
    all('#t-logout').forEach(function (x) { x.addEventListener('click', logout); });
    all('.tabs .tab').forEach(function (t) {
      t.addEventListener('click', function () {
        T.tab = t.getAttribute('data-tab');
        P.store.set('teacher.tab', T.tab);
        T.note = '';
        T.emojiFor = ''; T.emojiPick = null; T.delTopic = '';
        if (T.tab !== 'settings') { T.steps = {}; T.stepsError = ''; T.checkedOk = false; }
        draw();
        if (T.tab === 'results' && !T.results && !T.resultsLoading) loadResults();
      });
    });
    if (T.phase !== 'ready') return;
    if (T.tab === 'tests') { if (T.builder) bindBuilder(); else bindTests(); }
    else if (T.tab === 'results') { bindResults(); if (!T.results && !T.resultsLoading && !T.resultsError) loadResults(); }
    else if (T.tab === 'words') { if (T.wordForm) bindWordForm(); else if (T.aiForm) bindAi(); else bindWords(); }
    else if (T.tab === 'settings') bindSettings();
    else if (T.tab === 'classes') { if (T.classForm) bindClassForm(); else bindClasses(); }
  }

  /* ---------- вхід у маршрут ---------- */

  function enter(el, setScreen, soft) {
    view.el = el; view.setScreen = setScreen;
    if (soft) { render(el, setScreen, true); return; }
    window.scrollTo(0, 0);
    function start() {
      if (T.phase !== 'login' && !P.google.signedIn() && T.phase !== 'busy') T.phase = 'login';
      if (T.phase === 'login' && P.google.signedIn()) { resume(); return; }
      draw();
    }
    if (loaded()) { start(); return; }
    setScreen('teacher', head('<div class="card tsec"><p class="busy">Завантаження кабінету…</p></div>'), true);
    loadLibs().then(start, function (e) {
      setScreen('teacher', head('<div class="card tsec"><p class="t-msg">' + esc(e.message) +
        '. Перевірте інтернет і оновіть сторінку.</p></div>'), true);
    });
  }

  P.teacher = { render: enter, verify: verify, _state: T };
})(window.Pravopys = window.Pravopys || {});
