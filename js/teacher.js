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
  var TABS = [['tests', 'Контрольні'], ['results', 'Результати'], ['words', 'Слова'], ['settings', 'Налаштування']];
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
    builder: null,    // конструктор контрольної: { id?, title, topics, size, manual, wordIds, error }
    openTest: '',     // id контрольної з розгорнутим посиланням / QR
    wordForm: null,   // форма «Додати слово»
    aiForm: null,     // ШІ-помічник: { topic, count, wish, key, items, error }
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
  function loaded() { return !!(P.google && P.qr && P.wordcheck && P.ai); }
  function loadLibs() {
    if (loaded()) return Promise.resolve();
    if (!libs) {
      libs = Promise.all([P.google ? null : loadScript('js/google.js'), P.qr ? null : loadScript('js/vendor/qrcode.js'),
        P.wordcheck ? null : loadScript('js/wordcheck.js')])
        .then(function () { return P.ai ? null : loadScript('js/ai.js'); })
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
      if (T.phase === 'ready' && !T.builder && !T.wordForm && !T.aiForm && !T.working) draw();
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
  function realResults() {
    return (T.results || []).filter(function (r) { return r.mode !== 'test' && r.mode !== 'ping'; });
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
      default: body = T.builder ? builderHtml() : testsHtml();
    }
    return stepsCard() + tabs + warn + note + '<div class="tab-body" role="tabpanel">' + body + '</div>';
  }

  /* ---------- вкладка «Контрольні» ---------- */

  function resultsCount(testId) {
    if (!T.results) return null;
    return realResults().filter(function (r) { return r.quiz === testId; }).length;
  }

  function testsHtml() {
    var link = studentLink();
    var tests = P.content.tests();
    var list = tests.map(function (q) {
      var n = resultsCount(q.id);
      var open = T.openTest === q.id;
      return '<li class="test-item card">' +
        '<div class="test-head"><b>' + esc(q.title) + '</b>' +
        '<small>' + q.size + ' ' + P.ui.plural(q.size, 'слово', 'слова', 'слів') +
        (q.wordIds.length ? ' (вибрані)' : ', ' + q.topics.map(topicTitle).map(esc).join(', ')) +
        (q.createdAt ? ' · ' + esc(q.createdAt) : '') + (n != null ? ' · результатів: ' + n : '') + '</small>' +
        (q.ready ? '' : '<span class="chip chip-warn">Замало перевірених слів: ' + q.have + ' із ' + q.need + '</span>') + '</div>' +
        '<div class="btn-row btn-row-sm">' +
        '<button class="btn btn-milk" type="button" data-open-test="' + esc(q.id) + '">' + (open ? 'Сховати' : 'Посилання / QR') + '</button>' +
        '<button class="btn btn-milk" type="button" data-edit-test="' + esc(q.id) + '">Змінити</button>' +
        '<button class="btn btn-milk" type="button" data-copy-test="' + esc(q.id) + '">Копія</button></div>' +
        (open ? linkBlock('q-' + q.id, studentLink(q.id, q.className || null), q.title) : '') +
        '</li>';
    }).join('');
    return '<section class="card tsec">' +
      '<h2>Посилання для учнів</h2>' +
      '<p class="hint">Надішліть його учням або покажіть QR. Учні грають без входу; телефон запамʼятає клас.</p>' +
      '<label class="field"><span>Клас (необовʼязково)</span><input id="t-class" maxlength="12" placeholder="5-А" value="' + esc(className()) + '"></label>' +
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
  }

  /* ---------- конструктор контрольних (ТЗ § 9.5) ---------- */

  function defaultTitle(topicIds) {
    var d = new Date();
    var date = ('0' + d.getDate()).slice(-2) + '.' + ('0' + (d.getMonth() + 1)).slice(-2);
    var names = topicIds.map(topicTitle);
    return (names.length ? names.join(', ') : 'Контрольна') + ', ' + date;
  }

  function openBuilder(q, copy) {
    var topics = P.content.topics();
    T.builder = q ? {
      id: copy ? '' : q.id, title: copy ? q.title + ' (копія)' : q.title, topics: q.topics.slice(),
      size: q.size, manual: q.wordIds.length > 0, wordIds: q.wordIds.slice(), className: q.className, autoTitle: false, error: ''
    } : {
      id: '', title: '', topics: topics.length ? [topics[0].id] : [], size: P.content.cfg().quizSize,
      manual: false, wordIds: [], className: className(), autoTitle: true, error: ''
    };
    if (T.builder.autoTitle) T.builder.title = defaultTitle(T.builder.topics);
    T.note = '';
    draw();
  }

  function builderPool(b) {
    return P.content.state.data.words.filter(function (w) { return w.admitted && b.topics.indexOf(w.topic) >= 0; });
  }

  function builderHtml() {
    var b = T.builder, pool = builderPool(b);
    var chips = P.content.topics().map(function (t) {
      var on = b.topics.indexOf(t.id) >= 0;
      var n = (P.content.state.data.stats[t.id] || {}).admitted || 0;
      return '<label class="tchip' + (on ? ' tchip-on' : '') + '" style="' + P.ui.topicStyle(t) + '">' +
        '<input type="checkbox" data-btopic="' + esc(t.id) + '"' + (on ? ' checked' : '') + '> ' + esc(t.title) +
        ' <small>' + n + '</small></label>';
    }).join('');
    var words = b.manual ? '<div class="pick-head"><span>Вибрано: <b>' + b.wordIds.length + '</b> з ' + pool.length + '</span>' +
      '<button class="btn btn-milk" type="button" id="b-random">Вибрати випадково</button></div>' +
      '<ul class="pick-list">' + pool.map(function (w) {
        return '<li><label><input type="checkbox" data-bword="' + esc(w.id) + '"' + (b.wordIds.indexOf(w.id) >= 0 ? ' checked' : '') + '> ' +
          '<span class="pick-word">' + P.ui.wordFull(w) + '</span> <small>' + esc(topicTitle(w.topic)) +
          (w.isException ? ' · виняток' : '') + (w.own ? ' · ваше' : '') + '</small></label></li>';
      }).join('') + '</ul>' : '';
    var enough = b.manual ? b.wordIds.length > 0 : pool.length >= b.size;
    return '<section class="card tsec builder"><h2>' + (b.id ? 'Змінити контрольну' : 'Нова контрольна') + '</h2>' +
      '<label class="field"><span>Назва</span><input id="b-title" maxlength="80" value="' + esc(b.title) + '"></label>' +
      '<fieldset class="field"><legend>Теми</legend><div class="tchips">' + chips + '</div></fieldset>' +
      (b.manual ? '' : '<label class="field"><span>Кількість слів (6–30)</span><input id="b-size" type="number" min="6" max="30" value="' + b.size + '"></label>') +
      '<fieldset class="field"><legend>Слова</legend>' +
      '<label class="radio"><input type="radio" name="b-mode" value="random"' + (b.manual ? '' : ' checked') + '> випадково для кожного учня</label>' +
      '<label class="radio"><input type="radio" name="b-mode" value="manual"' + (b.manual ? ' checked' : '') + '> вибрати вручну (усі отримають ті самі слова)</label></fieldset>' +
      words +
      '<p class="hint">' + (b.manual ? 'У контрольній буде ' + b.wordIds.length + ' ' + P.ui.plural(b.wordIds.length, 'слово', 'слова', 'слів') + '.' :
        'Перевірених слів у вибраних темах: ' + pool.length + '.') + '</p>' +
      (!enough && !b.manual ? '<p class="t-msg">Замало перевірених слів: ' + pool.length + ' із ' + b.size + '. Зменште кількість або додайте теми.</p>' : '') +
      (b.error ? '<p class="t-msg" role="alert">' + esc(b.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="b-save"' + (T.working ? ' disabled' : '') + '>Зберегти</button>' +
      '<button class="btn btn-milk" type="button" id="b-cancel">Скасувати</button></div></section>';
  }

  function bindBuilder() {
    var b = T.builder;
    on('b-title', 'input', function () { b.title = $('b-title').value; b.autoTitle = false; });
    on('b-size', 'change', function () {
      var n = parseInt($('b-size').value, 10);
      b.size = Math.max(6, Math.min(30, n || 12));
      draw();
    });
    all('[data-btopic]').forEach(function (c) {
      c.addEventListener('change', function () {
        var id = c.getAttribute('data-btopic');
        b.topics = b.topics.filter(function (x) { return x !== id; });
        if (c.checked) b.topics.push(id);
        var pool = builderPool(b).map(function (w) { return w.id; });
        b.wordIds = b.wordIds.filter(function (x) { return pool.indexOf(x) >= 0; });
        if (b.autoTitle) b.title = defaultTitle(b.topics);
        draw();
      });
    });
    all('input[name="b-mode"]').forEach(function (r) {
      r.addEventListener('change', function () {
        b.manual = r.value === 'manual' && r.checked;
        if (b.manual && !b.wordIds.length) randomPick(b);
        draw();
      });
    });
    all('[data-bword]').forEach(function (c) {
      c.addEventListener('change', function () {
        var id = c.getAttribute('data-bword');
        b.wordIds = b.wordIds.filter(function (x) { return x !== id; });
        if (c.checked) b.wordIds.push(id);
        draw();
      });
    });
    on('b-random', 'click', function () { randomPick(b); draw(); });
    on('b-cancel', 'click', function () { T.builder = null; draw(); });
    on('b-save', 'click', saveTest);
  }

  function randomPick(b) {
    var c = P.content.cfg();
    b.wordIds = P.game.sample(builderPool(b), b.size, c.exceptionShare, null, { preferThree: true }).map(function (w) { return w.id; });
  }

  function saveTest() {
    var b = T.builder;
    b.title = String(b.title || '').trim() || defaultTitle(b.topics);
    b.error = '';
    if (!b.topics.length) b.error = 'Виберіть хоча б одну тему.';
    else if (b.manual && !b.wordIds.length) b.error = 'Виберіть хоча б одне слово.';
    else if (!b.manual && builderPool(b).length < b.size) b.error = 'Замало перевірених слів: ' + builderPool(b).length + ' із ' + b.size + '.';
    if (b.error) { draw(); return; }
    var id = b.id || P.util.newId('tests');
    var row = {
      id: id, title: b.title, topics: b.topics.join(';'), wordIds: b.manual ? b.wordIds.join(';') : '',
      size: String(b.manual ? b.wordIds.length : b.size), className: b.className || '', example: 'FALSE'
    };
    var editing = !!b.id;
    if (!editing) row.createdAt = today();
    act('Зберігаємо контрольну…', function () {
      var w = editing ? P.google.updateById(T.ws.contentId, 'tests', id, row) : P.google.appendRow(T.ws.contentId, 'tests', row);
      return w.then(function () {
        return refreshUntil(function () {
          var q = P.content.test(id);
          return q && q.title === row.title && q.wordIds.join(';') === row.wordIds;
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
      return (!f.className || r.className === f.className) && (!f.quiz || r.quiz === f.quiz) &&
        (!f.topic || String(r.topic || '').split(';').indexOf(f.topic) >= 0);
    });
    if (f.all) return rows;
    var first = {};
    rows.forEach(function (r) {
      var k = normName(r.name) + '|' + (r.quiz || r.topic);
      if (!first[k] || String(r.createTime) < String(first[k].createTime)) first[k] = r;
    });
    return rows.filter(function (r) { return first[normName(r.name) + '|' + (r.quiz || r.topic)] === r; });
  }

  function resultsHtml() {
    var top = '<div class="res-top"><button class="btn btn-milk" type="button" id="t-reload"' +
      (T.resultsLoading ? ' disabled' : '') + '>' + (T.resultsLoading ? 'Завантаження…' : 'Оновити') + '</button>' +
      (T.resultsAt ? '<small>оновлено ' + esc(P.ui.fmtTime(T.resultsAt)) + '</small>' : '') + '</div>';
    if (T.resultsError) return top + '<p class="t-msg" role="alert">' + esc(T.resultsError) + '</p>';
    if (!T.results) return top + '<p class="hint">Завантаження результатів…</p>';

    var rows = realResults();
    if (!rows.length) {
      return top + '<p class="empty">Результатів ще немає. Покажіть учням QR (вкладка «Контрольні») — після контрольної вони натиснуть «Надіслати вчителю».</p>';
    }
    var classes = {}, quizzes = {}, topics = {};
    rows.forEach(function (r) {
      if (r.className) classes[r.className] = r.className;
      if (r.quiz) quizzes[r.quiz] = whatOf(r);
      else String(r.topic || '').split(';').forEach(function (t) { if (t) topics[t] = topicTitle(t); });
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
      return '<tr><td>' + esc(r.name || '') + '</td><td class="num"><b>' + esc(r.score || '') + '</b></td>' +
        '<td class="num">' + code + '</td><td class="num">' + (r.correct ? esc(r.correct) + ' з ' + esc(r.total || '') : esc(r.total || '')) + '</td>' +
        '<td>' + esc(r.className || '') + '</td><td>' + esc(whatOf(r)) + '</td><td class="num">' + esc(r.attempt || '') + '</td>' +
        '<td>' + esc(P.ui.fmtTime(r.createTime)) + '</td></tr>';
    }).join('');
    return top + filters +
      '<p class="hint">Записів: ' + shown.length + (shown.length !== rows.length ? ' з ' + rows.length : '') +
      '. ✓ — код перевірки збігається. Оцінка враховує вгадування (ТЗ § 6); остаточну оцінку виставляєте ви.</p>' +
      '<div class="table-wrap"><table class="ttable res-table"><thead><tr><th>Імʼя</th><th class="num">Оцінка</th><th class="num">Код</th>' +
      '<th class="num">Правильно</th><th>Клас</th><th>Контрольна / тема</th><th class="num">Спроба</th><th>Дата</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="8">За цим фільтром результатів немає.</td></tr>') +
      '</tbody></table></div>';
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
    on('f-class', 'change', function () { T.filters.className = $('f-class').value; draw(); });
    on('f-quiz', 'change', function () { T.filters.quiz = $('f-quiz').value; draw(); });
    on('f-topic', 'change', function () { T.filters.topic = $('f-topic').value; draw(); });
    all('[data-attempts]').forEach(function (b) {
      b.addEventListener('click', function () { T.filters.all = b.getAttribute('data-attempts') === 'all'; draw(); });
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
      return '<li class="word-item' + (manual ? ' word-manual' : '') + '"><div class="word-line"><span class="pick-word">' + P.ui.wordFull(w) + '</span>' +
        '<small>' + esc(topicTitle(w.topic)) + ' · ' + esc(w.options.map(P.ui.optionLabel).join(' | ')) + ' · рядок ' + w.row + '</small>' +
        statusHtml(w) + '</div>' +
        (manual ? '<p class="word-note">' + esc(w.autoNote || 'Автоперевірка не підтвердила слово.') + ' ' + dictLinks(w) + '</p>' : '') +
        '<div class="btn-row btn-row-sm">' +
        (manual || (!w.verified && !w.autoCheck) ? '<button class="btn btn-milk" type="button" data-ok-word="' + esc(w.id) + '">Правильно</button>' : '') +
        '<button class="btn btn-milk" type="button" data-edit-word="' + esc(w.id) + '">Змінити</button></div></li>';
    }).join('');
    return '<section class="card tsec"><div class="btn-row">' +
      '<button class="btn btn-primary" type="button" id="w-ai">Згенерувати з ШІ</button>' +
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
      '<section class="card tsec"><h2>Ваші слова <span class="chip">' + own.length + '</span></h2>' +
      (pending ? '<p class="hint">Не перевірено: ' + pending + '. До контрольної потрапляють лише перевірені слова; решта — у тренуванні.</p>' : '') +
      (list ? '<ul class="word-list">' + list + '</ul>' :
        '<p class="empty">Власних слів ще немає. Вбудовані теми вже готові до гри; додайте своє слово кнопкою «Додати слово».</p>') +
      '</section>';
  }

  function bindWords() {
    on('w-add', 'click', function () { openWordForm(null); });
    on('w-ai', 'click', openAi);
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
        isException: w.isException, exTouched: true, newTopic: null, error: ''
      };
    } else {
      T.wordForm = {
        id: '', topic: topics.length ? topics[0].id : '', full: '', pos: null, custom: '', ruleId: '', ruleTouched: false,
        explanation: '', expTouched: false, paragraph: '', isException: false, exTouched: false, newTopic: null, error: ''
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
    var tpl = P.wordcheck.optionsFor(topicId, answer);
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
          explanation: w.explanation, autoCheck: result.autoCheck, autoNote: result.autoCheck === 'ok' ? '' : result.autoNote,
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

  function openAi() {
    var topics = P.content.topics();
    T.aiForm = { topic: topics.length ? topics[0].id : '', count: 10, wish: '', key: '', items: null, error: '' };
    T.note = '';
    draw();
  }

  function aiItemHtml(it, i) {
    var w = it.w, r = it.res;
    var word = w.display.split('_').length === 2 ? P.ui.wordFull(w) : esc(w.full);
    var bad = r.autoCheck !== 'ok';
    return '<li class="word-item' + (bad ? ' word-manual' : '') + '"><label class="word-line">' +
      '<input type="checkbox" data-ai-item="' + i + '"' + (it.on ? ' checked' : '') + (it.invalid ? ' disabled' : '') + '> ' +
      '<span class="pick-word">' + word + '</span>' +
      '<small>' + esc(w.options.map(P.ui.optionLabel).join(' | ')) + (w.isException ? ' · виняток' : '') + ' · ' + esc(w.paragraph) + '</small>' +
      '<span class="chip' + (bad ? ' chip-warn' : '') + '">' + (it.invalid ? 'помилка формату' : bad ? 'перевірити вручну' : 'перевірено ✓') + '</span></label>' +
      '<p class="word-note">' + esc(w.explanation) + (bad && r.autoNote ? ' <b>' + esc(r.autoNote) + '</b>' : '') + '</p></li>';
  }

  function aiHtml() {
    var a = T.aiForm, hasKey = !!P.ai.key();
    var topicOpts = P.content.topics().map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === a.topic ? ' selected' : '') + '>' + esc(t.title) + '</option>';
    }).join('');
    var counts = [5, 10, 15, 20].map(function (n) {
      return '<option' + (n === a.count ? ' selected' : '') + '>' + n + '</option>';
    }).join('');
    var picked = a.items ? a.items.filter(function (x) { return x.on; }).length : 0;
    return '<section class="card tsec"><h2>Згенерувати слова з ШІ</h2>' +
      (hasKey ? '' : '<label class="field"><span>Ключ OpenRouter</span>' +
        '<input id="ai-key" autocomplete="off" spellcheck="false" placeholder="sk-or-…" value="' + esc(a.key) + '"></label>' +
        '<p class="hint">Ключ створюється на <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>. ' +
        'Він зберігається лише в цьому браузері; змінити чи видалити — у «Налаштуваннях».</p>') +
      '<div class="form-grid">' +
      '<label class="field"><span>Тема</span><select id="ai-topic">' + topicOpts + '</select></label>' +
      '<label class="field"><span>Скільки слів</span><select id="ai-count">' + counts + '</select></label>' +
      '<label class="field"><span>Побажання (необовʼязково)</span><input id="ai-wish" maxlength="200" placeholder="напр. більше винятків, слова про природу" value="' + esc(a.wish) + '"></label>' +
      '</div>' +
      (a.error ? '<p class="t-msg" role="alert">' + esc(a.error) + '</p>' : '') +
      '<div class="btn-row"><button class="btn ' + (a.items ? 'btn-milk' : 'btn-primary') + '" type="button" id="ai-go"' + (T.working ? ' disabled' : '') + '>' +
      (a.items ? 'Згенерувати ще' : 'Згенерувати') + '</button>' +
      '<button class="btn btn-milk" type="button" id="ai-cancel">Скасувати</button></div></section>' +
      (a.items ? '<section class="card tsec"><h2>Що запропонував ШІ <span class="chip">' + a.items.length + '</span></h2>' +
        (a.items.length ? '<p class="hint">Позначено слова, які підтвердила автоперевірка. Решту можна додати теж: вони потраплять у тренування, а в контрольну — після вашого «Правильно».</p>' +
          '<ul class="word-list">' + a.items.map(aiItemHtml).join('') + '</ul>' +
          '<button class="btn btn-primary" type="button" id="ai-save"' + (picked && !T.working ? '' : ' disabled') + '>Додати вибрані (' + picked + ')</button>'
          : '<p class="empty">Нових слів немає: усе запропоноване вже є в темі. Спробуйте інше побажання.</p>') +
        '</section>' : '');
  }

  function bindAi() {
    var a = T.aiForm;
    on('ai-key', 'input', function () { a.key = $('ai-key').value.trim(); });
    on('ai-topic', 'change', function () { a.topic = $('ai-topic').value; a.items = null; draw(); });
    on('ai-count', 'change', function () { a.count = parseInt($('ai-count').value, 10) || 10; });
    on('ai-wish', 'input', function () { a.wish = $('ai-wish').value; });
    on('ai-cancel', 'click', function () { T.aiForm = null; draw(); });
    on('ai-go', 'click', generateAi);
    on('ai-save', 'click', saveAi);
    all('[data-ai-item]').forEach(function (c) {
      c.addEventListener('change', function () { a.items[+c.getAttribute('data-ai-item')].on = c.checked; draw(); });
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
    act('ШІ підбирає слова, до хвилини…', function () {
      return P.ai.generate(a.topic, a.count, a.wish).then(function (words) {
        words.forEach(function (w, i) { w.id = 'ai-' + i; });
        T.working = 'Автоперевірка ' + words.length + ' ' + P.ui.plural(words.length, 'слова', 'слів', 'слів') + '…';
        draw();
        return P.wordcheck.check(words, ctxForCheck()).then(function (res) {
          a.items = words.map(function (w, i) {
            var invalid = P.wordcheck.structure(w, ctxForCheck()).length > 0;
            return { w: w, res: res[i], invalid: invalid, on: !invalid && res[i].autoCheck === 'ok' };
          });
          return '';
        });
      }, function (e) {
        a.error = e.message || String(e);
        return '';
      });
    });
  }

  function saveAi() {
    var a = T.aiForm, picked = a.items.filter(function (x) { return x.on && !x.invalid; });
    if (!picked.length) return;
    var rows = picked.map(function (it) {
      var w = it.w, r = it.res;
      return {
        id: P.util.newId('words'), topic: w.topic, display: w.display, options: w.options.join(' | '), answer: w.answer, full: w.full,
        ruleId: w.ruleId || r.ruleId || '', paragraph: w.paragraph, isException: w.isException ? 'TRUE' : 'FALSE',
        explanation: w.explanation, autoCheck: r.autoCheck, autoNote: r.autoCheck === 'ok' ? '' : r.autoNote,
        verified: 'FALSE', verifiedAt: '', example: 'FALSE'
      };
    });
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
      T.builder = null; T.wordForm = null; T.aiForm = null; T.note = '';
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
