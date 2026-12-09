/*
 * game.js — режими гри (режим = параметр) і екран результату.
 *   training — тренування без оцінки (10 слів, зірки; «слабкі слова» частіше)
 *   quiz     — контрольна за темою (12 слів, оцінка 1–12) або контрольна вчителя (#/test/:id)
 *   fix      — «Виправити помилки»: лише слова з помилками, без оцінки
 * Жанр (ТЗ § 4.1) — спосіб показати ті самі слова: choose «Обери правильно», spot «Знайди помилку»,
 * type «Впиши літеру», speed «Швидкий раунд» (лише тренування). Тренування: #/play/training/:topic/:genre.
 * Урок на проекторі — після MVP (ТЗ § 5.6, § 16).
 *
 * Надійна контрольна (ТЗ § 7.4.1–7.4.2): активна контрольна живе в localStorage після кожної
 * відповіді; перезахід продовжує її; після останнього слова й під час виходу вона сама йде в outbox;
 * незавершену закриває sweep() через 30 хв або sendBeacon на pagehide.
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var NOTHING = P.util.NOTHING;
  var MODES = {
    training: { title: 'Тренування — без оцінки', graded: false },
    quiz: { title: 'Контрольна — оцінка вчителю', graded: true },
    fix: { title: 'Виправлення помилок', graded: false }
  };

  var GENRES = {
    choose: { title: 'Обери правильно', hint: 'вибрати літеру з 2–3 варіантів' },
    spot: { title: 'Знайди помилку', hint: 'торкнутися слова з помилкою серед трьох', prompt: 'Торкнись слова з помилкою' },
    type: { title: 'Впиши літеру', hint: 'вписати пропущене самому', prompt: 'Впиши пропущене' },
    speed: { title: 'Швидкий раунд', hint: 'скільки правильних за 60 секунд' }
  };
  var QUIZ_GENRES = ['choose', 'spot', 'type'];
  var TRAIN_GENRES = ['choose', 'spot', 'type', 'speed'];
  var SPEED_MS = 60 * 1000;
  var APOS = 'ʼ';

  var G = null; // поточна гра
  var fixIds = null; // слова для «Виправити помилки» з щойно завершеної гри
  var STALE_MS = 30 * 60 * 1000; // незавершена контрольна закривається через 30 хв від останньої відповіді

  /* ---------- вибірка слів ---------- */

  function shuffle(a, rng) {
    a = a.slice();
    rng = rng || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /** Слова з 3 варіантами — наперед (стабільно), щоб оцінка була точнішою (ТЗ § 4, § 6). */
  function threeFirst(list) {
    return list.filter(function (w) { return w.options.length === 3; })
      .concat(list.filter(function (w) { return w.options.length !== 3; }));
  }

  /**
   * Випадкова вибірка n слів, де щонайменше share (30 %) — винятки (якщо їх вистачає).
   * opts.preferThree — перевага словам з 3 варіантами; opts.first — слова, що мають потрапити першими
   * («слабкі слова» в тренуванні).
   */
  function sample(pool, n, share, rng, opts) {
    opts = opts || {};
    n = Math.min(n, pool.length);
    var forced = (opts.first || []).slice(0, Math.ceil(n / 2));
    var forcedIds = {};
    forced.forEach(function (w) { forcedIds[w.id] = 1; });
    pool = pool.filter(function (w) { return !forcedIds[w.id]; });
    var pick = opts.preferThree ? threeFirst : function (x) { return x; };
    var ex = pick(shuffle(pool.filter(function (w) { return w.isException; }), rng));
    var reg = pool.filter(function (w) { return !w.isException; });
    var haveEx = forced.filter(function (w) { return w.isException; }).length;
    var needEx = Math.max(0, Math.min(ex.length, Math.ceil(n * share) - haveEx, n - forced.length));
    var chosen = forced.concat(ex.slice(0, needEx));
    var rest = pick(shuffle(ex.slice(needEx).concat(reg), rng));
    chosen = chosen.concat(rest.slice(0, n - chosen.length));
    return shuffle(chosen, rng);
  }

  /**
   * Підсумкова контрольна з кількох тем: слова порівну з кожної теми (залишок — випадковим темам),
   * нестачу в малій темі добирають інші.
   */
  function sampleTopics(pool, topicIds, n, share) {
    var by = {};
    topicIds.forEach(function (id) { by[id] = pool.filter(function (w) { return w.topic === id; }); });
    var ids = shuffle(topicIds.filter(function (id) { return by[id].length; }));
    var quota = {}, left = Math.min(n, pool.length);
    while (left > 0) {
      var moved = false;
      ids.forEach(function (id) {
        if (left > 0 && (quota[id] || 0) < by[id].length) { quota[id] = (quota[id] || 0) + 1; left--; moved = true; }
      });
      if (!moved) break;
    }
    var out = [];
    ids.forEach(function (id) { out = out.concat(sample(by[id], quota[id] || 0, share, null, { preferThree: true })); });
    return shuffle(out);
  }

  /* ---------- екрани гри ---------- */

  function bar(ctx, right) {
    return '<header class="bar play-bar"><a class="back" href="' + ctx.back +
      '" aria-label="Вийти">←</a><span class="bar-title">' + esc(ctx.title) + '</span>' +
      (right ? '<span class="play-count">' + right + '</span>' : '') + '</header>';
  }

  function topicCtx(t, mode) {
    return { topic: t, title: t.title, mode: mode, back: '#/topic/' + encodeURIComponent(t.id),
      topicIds: [t.id], quizId: '', key: 'topic:' + t.id };
  }

  function stub(ctx, setScreen, html) {
    setScreen('stub', '<div style="' + P.ui.topicStyle(ctx.topic) + '">' + bar(ctx) + html + '</div>');
  }

  /** #/play/:mode/:topic. Для fix topic може бути «all» — усі «слабкі слова». */
  function start(el, mode, topicId, setScreen, genre) {
    if (mode === 'fix') { startFix(el, topicId, setScreen); return; }
    var t = P.content.topic(topicId);
    if (!t) { location.replace('#/'); return; }
    if (!MODES[mode]) { location.replace('#/topic/' + encodeURIComponent(t.id)); return; }
    var ctx = topicCtx(t, mode);
    var c = P.content.cfg();

    if (mode === 'quiz') {
      if (resumeIfActive(ctx.key, setScreen, el)) return;
      var q = P.content.canQuiz(t.id);
      if (!q.ok) {
        stub(ctx, setScreen, '<div class="card notice"><p>Для контрольної потрібно ≥ ' + q.need +
          ' перевірених слів, а в темі «' + esc(t.title) + '» їх ' + q.have + '. Пограй у тренування!</p></div>' +
          '<p><a class="btn btn-primary" href="#/play/training/' + encodeURIComponent(t.id) + '">Тренування</a></p>');
        return;
      }
      ctx.pick = function () {
        var pool = P.content.wordsOf(t.id, { admittedOnly: !c.allowUnverifiedInGraded });
        return sample(pool, c.quizSize, c.exceptionShare, null, { preferThree: true });
      };
      renderNameForm(el, ctx, setScreen, c.quizSize);
      return;
    }
    ctx.genre = TRAIN_GENRES.indexOf(genre) >= 0 ? genre : 'choose';
    var all = P.content.wordsOf(t.id);
    if (ctx.genre === 'speed') { begin(el, ctx, setScreen, {}, shuffle(all)); return; }
    var weak = shuffle(all.filter(function (w) { return P.progress.isWeak(w.id); }));
    begin(el, ctx, setScreen, {}, sample(all, c.trainingSize, c.exceptionShare, null, { first: weak }));
  }

  /** «Виправити помилки»: слова з помилками щойно завершеної гри або всі «слабкі слова» теми. */
  function startFix(el, topicId, setScreen) {
    var t = topicId && topicId !== 'all' ? P.content.topic(topicId) : null;
    var words;
    if (fixIds && fixIds.length) {
      words = fixIds.map(function (id) { return P.content.word(id); }).filter(Boolean);
    } else {
      var weak = P.progress.weak();
      words = P.content.state.data.words.filter(function (w) { return weak[w.id] && (!t || w.topic === t.id); });
    }
    fixIds = null;
    var first = t || (words[0] && P.content.topic(words[0].topic)) || P.content.topics()[0];
    if (!first) { location.replace('#/'); return; }
    var ctx = { topic: first, title: t ? t.title : 'Мої помилки', mode: 'fix',
      back: t ? '#/topic/' + encodeURIComponent(t.id) : '#/', topicIds: t ? [t.id] : [], quizId: '', key: '' };
    if (!words.length) {
      stub(ctx, setScreen, '<div class="card notice"><p>Помилок для виправлення немає. Так тримати!</p></div>' +
        '<p><a class="btn btn-primary" href="' + ctx.back + '">Назад</a></p>');
      return;
    }
    begin(el, ctx, setScreen, {}, shuffle(words).slice(0, 12));
  }

  /** #/test/:id — контрольна вчителя (ТЗ § 4, § 5.2). */
  function startTest(el, testId, setScreen) {
    if (resumeIfActive('test:' + testId, setScreen, el)) return;
    var q = P.content.test(testId), st = P.content.state;
    var first = q && P.content.topic(q.topics[0] || ((P.content.word(q.wordIds[0]) || {}).topic));
    var ctx = { topic: first || P.content.topics()[0] || { id: '', hex: '#2457E6', on: '#FFFFFF' },
      title: q ? q.title : 'Контрольна', mode: 'quiz', back: '#/', quizId: testId,
      topicIds: q ? q.topics : [], key: 'test:' + testId, genre: q ? q.genre : 'choose' };
    if (!q) {
      var loading = st.sheet.status === 'loading' || (st.sheet.status === 'off' && P.content.workspace());
      stub(ctx, setScreen, '<div class="card notice"><p>' + (loading ? 'Завантажуємо контрольну…' :
        '<b>Контрольну не знайдено.</b> Попроси вчителя відкрити посилання ще раз.') + '</p></div>');
      return;
    }
    if (!q.ready) {
      stub(ctx, setScreen, '<div class="card notice"><p><b>Контрольна ще не готова.</b> Скажи про це вчителю.</p></div>');
      return;
    }
    var c = P.content.cfg();
    ctx.pick = function () {
      if (q.wordIds.length) {
        // Перелік учителя: якщо він більший за кількість — кожен учень отримує свою вибірку з нього,
        // інакше всі отримують ті самі слова в різному порядку (ТЗ § 4, § 9.5).
        var list = q.wordIds.map(function (id) { return P.content.word(id); })
          .filter(function (w) { return w && (w.admitted || c.allowUnverifiedInGraded); });
        return list.length > q.size ? sample(list, q.size, c.exceptionShare, null, { preferThree: true }) : shuffle(list);
      }
      var pool = P.content.state.data.words.filter(function (w) {
        return q.topics.indexOf(w.topic) >= 0 && (w.admitted || c.allowUnverifiedInGraded);
      });
      return q.topics.length > 1 ? sampleTopics(pool, q.topics, q.size, c.exceptionShare)
        : sample(pool, q.size, c.exceptionShare, null, { preferThree: true });
    };
    renderNameForm(el, ctx, setScreen, q.size);
  }

  function renderNameForm(el, ctx, setScreen, size) {
    var prof = P.progress.profile();
    var ws = P.content.workspace();
    // Клас підставлено з посилання для учнів (ТЗ § 3, учень п. 1).
    var className = ws && ws.className ? ws.className : prof.className;
    setScreen('start', '<div style="' + P.ui.topicStyle(ctx.topic) + '">' + bar(ctx) +
      '<form class="card form" id="start-form" novalidate>' +
      '<h1 class="form-title">' + (ctx.quizId ? esc(ctx.title) : 'Контрольна') + '</h1>' +
      '<p class="hint">' + size + ' слів' + (ctx.genre && ctx.genre !== 'choose' ? ', жанр «' + GENRES[ctx.genre].title + '»' : '') +
      '. Оцінка за 12-бальною шкалою' +
      (ws ? ', результат можна надіслати вчителю.' : '.') + '</p>' +
      '<label class="field"><span>Прізвище та імʼя</span>' +
      '<input name="name" required maxlength="60" autocomplete="name" value="' + esc(prof.name) + '"></label>' +
      '<label class="field"><span>Клас</span>' +
      '<input name="className" maxlength="12" placeholder="5-А" value="' + esc(className) + '"></label>' +
      '<p class="form-error" id="form-error" role="alert" hidden>Введи прізвище та імʼя, щоб вчитель побачив результат.</p>' +
      '<button class="btn btn-primary btn-wide" type="submit">Почати</button>' +
      '<button class="btn btn-milk btn-wide" type="button" id="in-class" hidden>Я є в класі — почати</button>' +
      '</form></div>');
    var form = document.getElementById('start-form'), errEl = document.getElementById('form-error');
    var misses = 0, busy = false;
    P.roster.load(); // відбитки класу завантажуються, поки учень вводить імʼя
    function start(name, cls, rosterKey) {
      P.progress.saveProfile({ name: name, className: cls });
      // Інша незакінчена контрольна закривається як є, перш ніж почати нову.
      var old = activeQuiz();
      if (old) closeQuiz(old, 'unfinished');
      begin(el, ctx, setScreen, { name: name, className: cls, rosterKey: rosterKey }, ctx.pick());
    }
    function fields() {
      return { name: form.elements.name.value.trim().replace(/\s+/g, ' '), cls: form.elements.className.value.trim() };
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = fields();
      if (!f.name) {
        errEl.textContent = 'Введи прізвище та імʼя, щоб вчитель побачив результат.';
        errEl.hidden = false;
        form.elements.name.focus();
        return;
      }
      if (busy) return;
      busy = true;
      // Список класу (ТЗ § 9.10): імʼя має бути в ньому; без мережі й кешу перевірка пропускається.
      P.roster.check(f.cls, f.name).then(function (r) {
        busy = false;
        if (r.status !== 'missing') { start(f.name, f.cls, r.key); return; }
        misses++;
        errEl.textContent = 'Немає в списку класу ' + f.cls + '. Перевір прізвище та імʼя.';
        errEl.hidden = false;
        if (misses >= 3) document.getElementById('in-class').hidden = false;
        form.elements.name.focus();
      });
    });
    document.getElementById('in-class').addEventListener('click', function () {
      var f = fields();
      if (f.name) start(f.name, f.cls, '');
    });
    if (!prof.name) form.elements.name.focus();
  }

  function begin(el, ctx, setScreen, who, words) {
    if (!words || !words.length) {
      stub(ctx, setScreen, '<div class="card notice"><p>Тут ще немає слів.</p></div>');
      return;
    }
    stop();
    var genre = ctx.genre || 'choose';
    words = prepare(words, genre);
    G = {
      el: el, setScreen: setScreen, ctx: ctx, topic: ctx.topic, mode: ctx.mode, genre: genre, words: words, i: 0, answers: [],
      locked: false, name: who.name || '', className: who.className || '', streak: 0,
      version: P.content.version(), startedAt: Date.now()
    };
    if (MODES[ctx.mode].graded) {
      G.quiz = {
        key: ctx.key, quizId: ctx.quizId || '', topicId: ctx.topic.id, title: ctx.title, back: ctx.back,
        topicIds: ctx.topicIds || [], name: G.name, className: G.className, rosterKey: who.rosterKey || '',
        attempt: P.progress.nextAttempt(ctx.key || ('topic:' + ctx.topic.id)), version: G.version,
        ws: (P.content.workspace() || {}).id || '',
        genre: genre, words: words.map(snap), answers: [], startedAt: G.startedAt, lastAt: G.startedAt, leaves: 0, beaconN: -1
      };
      saveActive(G.quiz);
    }
    if (genre === 'speed') {
      G.pool = words.slice();
      G.endAt = Date.now() + SPEED_MS;
      G.timer = setInterval(tick, 250);
    }
    document.addEventListener('keydown', onKey);
    renderQuestion();
  }

  /* ---------- жанри (ТЗ § 4.1) ---------- */

  /** «Знайди помилку»: кожне слово стає трійкою — воно з помилкою й два правильні слова тієї ж теми. */
  function prepare(words, genre) {
    if (genre !== 'spot') return words;
    return words.map(function (w) { var s = snap(w); s.spot = makeSpot(w); return s; });
  }

  function spell(w, opt) { return w.display.replace('_', opt === NOTHING ? '' : opt); }

  function makeSpot(w) {
    var wrongs = w.options.filter(function (o) { return o !== w.answer; });
    var wrong = spell(w, wrongs[Math.floor(Math.random() * wrongs.length)]);
    function others(list) {
      return list.filter(function (x) { return x.id !== w.id && x.full !== w.full && x.full !== wrong; });
    }
    // Правильні слова-сусіди — лише перевірені (вони показуються як зразок написання).
    var pool = others(P.content.wordsOf(w.topic, { admittedOnly: true }));
    if (pool.length < 2) pool = others(P.content.wordsOf(w.topic));
    if (pool.length < 2) pool = others(P.content.state.data.words.filter(function (x) { return x.admitted; }));
    var seen = {}, picks = [];
    shuffle(pool).forEach(function (x) { if (picks.length < 2 && !seen[x.full]) { seen[x.full] = 1; picks.push(x.full); } });
    var items = shuffle([wrong].concat(picks));
    return { items: items, wrong: items.indexOf(wrong) };
  }

  /** Вписане учнем: апостроф будь-яким символом, без пробілів і регістру. */
  function normTyped(s, keepCase) {
    var v = String(s || '').replace(/\s+/g, '').replace(/['’`]/g, APOS);
    return keepCase ? v : v.toLowerCase();
  }

  /** Регістр важливий, якщо варіанти відрізняються лише ним (тема «Велика буква»: «Д | д»). */
  function caseMatters(w) {
    var a = String(w.answer || '');
    return (w.options || []).some(function (o) { return o !== a && o.toLowerCase() === a.toLowerCase(); });
  }

  /** «Швидкий раунд»: таймер; слова теми йдуть по колу. */
  function tick() {
    if (!G || G.genre !== 'speed') return;
    var left = Math.max(0, G.endAt - Date.now());
    var fill = document.getElementById('time-fill'), sec = document.getElementById('time-left');
    if (fill) fill.style.width = (100 * left / SPEED_MS) + '%';
    if (sec) sec.textContent = Math.ceil(left / 1000) + ' с';
    if (!left) finish();
  }

  /* ---------- активна контрольна (ТЗ § 7.4.1–7.4.2) ---------- */

  function activeQuiz() { return P.store.get('activeQuiz', null); }
  function saveActive(a) { P.store.set('activeQuiz', a); }
  function clearActive() { P.store.remove('activeQuiz'); }

  /** Знімок слова: контрольна продовжується й оцінюється, навіть якщо Таблиця ще не завантажилась. */
  function snap(w) {
    return { id: w.id, topic: w.topic, display: w.display, options: w.options.slice(), answer: w.answer, full: w.full,
      explanation: w.explanation, paragraph: w.paragraph, emoji: w.emoji || '', isException: !!w.isException,
      spot: w.spot || null };
  }

  function quizHref(a) {
    return a.quizId ? '#/test/' + encodeURIComponent(a.quizId) : '#/play/quiz/' + encodeURIComponent(a.topicId);
  }

  /** Продовжує активну контрольну з тим самим ключем з того самого слова. */
  function resumeIfActive(key, setScreen, el) {
    var a = activeQuiz();
    if (!a || a.key !== key || !a.words || !a.words.length) return false;
    if (a.answers.length >= a.words.length) { closeQuiz(a, 'completed'); return false; }
    stop();
    var t = P.content.topic(a.topicId) || { id: a.topicId, title: a.title, hex: '#2457E6', on: '#FFFFFF' };
    var ctx = { topic: t, title: a.title, mode: 'quiz', back: a.back, topicIds: a.topicIds, quizId: a.quizId, key: a.key,
      genre: a.genre || 'choose' };
    var streak = 0;
    for (var k = a.answers.length - 1; k >= 0 && a.answers[k].correct; k--) streak++;
    G = {
      el: el, setScreen: setScreen, ctx: ctx, topic: t, mode: 'quiz', genre: ctx.genre, words: a.words, i: a.answers.length,
      answers: a.answers.slice(), locked: false, name: a.name, className: a.className, streak: streak,
      version: a.version, startedAt: a.startedAt, quiz: a
    };
    document.addEventListener('keydown', onKey);
    renderQuestion();
    return true;
  }

  /** Запис результату з активної контрольної; слова без відповіді — неправильні (ТЗ § 7.4.1). */
  function resultOf(a, status) {
    var byId = {};
    a.words.forEach(function (w) { byId[w.id] = w; });
    var correct = a.answers.filter(function (x) { return x.correct; }).length;
    var total = a.words.length;
    var r = {
      id: 'r' + Date.now().toString(36), mode: 'quiz', genre: a.genre || 'choose', status: status, leaves: a.leaves || 0,
      topicId: a.topicId, topicTitle: a.title, quizId: a.quizId || '', topics: (a.topicIds || []).join(';'), back: a.back,
      total: total, correct: correct, answered: a.answers.length,
      wordIds: a.answers.map(function (x) { return x.wordId; }),
      mistakes: a.answers.filter(function (x) { return !x.correct; }).map(function (x) {
        var w = byId[x.wordId];
        return { wordId: w.id, display: w.display, answer: w.answer, full: w.full, chosen: x.chosen,
          explanation: w.explanation, paragraph: w.paragraph };
      }),
      date: P.grade.today(new Date(a.lastAt || Date.now())), ts: Date.now(), version: a.version,
      name: a.name, className: a.className, attempt: a.attempt, rosterKey: a.rosterKey || ''
    };
    r.g = P.grade.guessRate(a.words, a.genre);
    r.score = P.grade.grade(correct, total, r.g);
    r.check = P.grade.checkCode({ name: r.name, quiz: r.quizId, topic: r.topicId, score: r.score, date: r.date });
    return r;
  }

  /** Закриває контрольну: результат — в outbox (якщо є куди) і надсилається сам. */
  function closeQuiz(a, status) {
    var r = resultOf(a, status);
    clearActive();
    if (a.ws) {
      r.outboxId = P.outbox.enqueue(payloadOf(r), a.ws).id;
      P.outbox.flush();
    }
    P.progress.saveLastResult(r);
    return r;
  }

  /** Під час відкриття сайту: контрольна без відповідей ≥ 30 хв закривається як незавершена. */
  function sweep() {
    var a = activeQuiz();
    if (!a || (G && G.quiz)) return;
    if (Date.now() - (a.lastAt || a.startedAt || 0) >= STALE_MS) closeQuiz(a, 'unfinished');
  }

  /** Вкладка закривається чи йде у фон: поточний стан летить учителю як «не завершено». */
  function beacon() {
    var a = activeQuiz();
    if (!a || !a.ws || a.beaconN === a.answers.length) return;
    if (P.outbox.beacon(payloadOf(resultOf(a, 'unfinished')), a.ws)) {
      a.beaconN = a.answers.length;
      saveActive(a);
    }
  }

  /** Вихід зі сторінки під час контрольної рахується вчителю (ТЗ § 7.4.2). */
  function countLeave() {
    if (!G || !G.quiz || G.done) return;
    G.quiz.leaves = (G.quiz.leaves || 0) + 1;
    saveActive(G.quiz);
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { countLeave(); beacon(); }
    else if (G && G.quiz && !G.done) showLeaveNote();
  });
  window.addEventListener('pagehide', beacon);

  function leaveNoteHtml() {
    return G && G.quiz && G.quiz.leaves ? '<p class="leave-note" id="leave-note" role="status">Вихід зі сторінки зараховано вчителю</p>' : '';
  }
  function showLeaveNote() {
    if (document.getElementById('leave-note') || !G.quiz.leaves) return;
    var bar = document.querySelector('.play .progress');
    if (bar) bar.insertAdjacentHTML('afterend', leaveNoteHtml());
  }

  /** «←» у контрольній: підтвердження виходу (ТЗ § 7.4.2). */
  function askQuit(e) {
    e.preventDefault();
    if (document.getElementById('quit')) return;
    var box = document.createElement('div');
    box.className = 'quit-wrap';
    box.innerHTML = '<div class="card quit" id="quit" role="alertdialog" aria-labelledby="quit-t">' +
      '<p id="quit-t"><b>Вийти?</b> Контрольну буде надіслано як є.</p>' +
      '<div class="btn-row"><button class="btn btn-primary" type="button" id="quit-stay">Продовжити</button>' +
      '<button class="btn btn-milk" type="button" id="quit-go">Вийти й надіслати</button></div></div>';
    document.querySelector('.play').appendChild(box);
    var stay = document.getElementById('quit-stay');
    stay.focus();
    stay.addEventListener('click', function () { box.parentNode.removeChild(box); });
    document.getElementById('quit-go').addEventListener('click', function () {
      var r = G.result || closeQuiz(G.quiz, 'unfinished');
      showResult(r);
    });
  }

  function showResult(r) {
    G.done = true;
    stop();
    P.game.last = r;
    location.hash = '#/result';
  }

  /** Серія від 3 правильних поспіль (ТЗ § 5.4): геометрична позначка, без емодзі. */
  function streakChip() {
    if (!G || G.streak < 3) return '';
    return '<span class="chip chip-streak" aria-label="' + G.streak + ' правильних поспіль">' +
      '<span class="streak-mark" aria-hidden="true"></span>' + G.streak + ' поспіль</span> ';
  }

  function renderQuestion() {
    var t = G.topic, w = G.words[G.i], n = G.words.length, genre = G.genre;
    var progress;
    if (genre === 'speed') {
      var left = Math.max(0, G.endAt - Date.now());
      progress = '<div class="progress timebar" role="timer" aria-label="Залишилось часу"><span class="time-fill" id="time-fill" style="width:' +
        (100 * left / SPEED_MS) + '%"></span></div>';
    } else {
      var segs = '';
      for (var k = 0; k < n; k++) {
        var a = G.answers[k];
        segs += '<span class="seg' + (a ? (a.correct ? ' seg-ok' : ' seg-bad') : (k === G.i ? ' seg-now' : '')) + '"></span>';
      }
      progress = '<div class="progress" role="progressbar" aria-label="Прогрес" aria-valuemin="0" aria-valuemax="' + n +
        '" aria-valuenow="' + G.i + '">' + segs + '</div>';
    }
    var i = w.display.indexOf('_');
    var before = w.display.slice(0, i), after = w.display.slice(i + 1);
    var wordHtml = '<div class="word" id="word" aria-label="Слово з пропуском: ' + esc(before) + ' … ' + esc(after) + '">' +
      '<span>' + esc(before) + '</span><span class="gap" id="gap"><span class="gap-fill" id="gap-fill"></span></span>' +
      '<span>' + esc(after) + '</span></div>';
    var answers;
    if (genre === 'spot') {
      wordHtml = '';
      answers = '<div class="answers answers-spot" id="answers">' + w.spot.items.map(function (txt, idx) {
        return '<button class="btn btn-answer btn-spot" type="button" data-i="' + idx + '" aria-label="' + esc(txt) +
          ' (клавіша ' + (idx + 1) + ')"><span class="key-hint" aria-hidden="true">' + (idx + 1) + '</span>' + esc(txt) + '</button>';
      }).join('') + '</div>';
    } else if (genre === 'type') {
      answers = '<form class="type-form" id="type-form" autocomplete="off" novalidate>' +
        '<input class="type-input" id="type-input" maxlength="4" lang="uk" autocapitalize="off" autocorrect="off" spellcheck="false" ' +
        'aria-label="Пропущена літера" enterkeyhint="done">' +
        '<div class="type-keys"><button class="btn btn-milk" type="button" id="type-apos" aria-label="Апостроф">ʼ</button>' +
        '<button class="btn btn-milk" type="button" id="type-nothing">нічого</button>' +
        '<button class="btn btn-primary" type="submit" id="type-ok">Перевірити</button></div></form>';
    } else {
      answers = '<div class="answers answers-' + w.options.length + '" id="answers">' + w.options.map(function (o, idx) {
        return '<button class="btn btn-answer" type="button" data-i="' + idx + '" aria-label="' +
          esc(P.ui.optionAria(o)) + ' (клавіша ' + (idx + 1) + ')">' +
          '<span class="key-hint" aria-hidden="true">' + (idx + 1) + '</span>' +
          '<span class="opt' + (o === NOTHING ? ' opt-nothing' : '') + '">' + esc(P.ui.optionLabel(o)) + '</span></button>';
      }).join('') + '</div>';
    }
    var chip = genre === 'speed' ? GENRES.speed.title + ' — 60 с'
      : MODES[G.mode].title + (genre !== 'choose' ? ' · ' + GENRES[genre].title : '');

    G.setScreen('play',
      '<div class="play" style="' + P.ui.topicStyle(t) + '">' +
      bar(G.ctx, countHtml()) + progress + leaveNoteHtml() +
      '<div class="stage"><span class="deco deco-c" aria-hidden="true"></span><span class="deco deco-s" aria-hidden="true"></span>' +
      '<span class="deco deco-t" aria-hidden="true"></span>' +
      '<span class="mode-chip chip">' + esc(chip) + '</span>' +
      (GENRES[genre].prompt ? '<p class="genre-prompt">' + esc(GENRES[genre].prompt) + '</p>' : '') +
      // Емоджі ілюструє значення слова, а не підказує написання (ТЗ § 5.4); у «Знайди помилку» воно видало б слово.
      (w.emoji && genre !== 'spot' ? '<span class="play-emoji" aria-hidden="true">' + esc(w.emoji) + '</span>' : '') +
      wordHtml + '</div>' + answers +
      '<div class="panel" id="panel" aria-live="polite"></div>' +
      '</div>');

    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      b.addEventListener('click', function () { answer(parseInt(b.getAttribute('data-i'), 10)); });
    });
    if (genre === 'type') bindType();
    if (G.quiz) document.querySelector('.play-bar .back').addEventListener('click', askQuit);
  }

  function countHtml() {
    if (G.genre === 'speed') {
      var ok = G.answers.filter(function (a) { return a.correct; }).length;
      return '✓ ' + ok + ' · <span id="time-left">' + Math.ceil(Math.max(0, G.endAt - Date.now()) / 1000) + ' с</span>';
    }
    return streakChip() + (G.i + 1) + ' / ' + G.words.length;
  }

  /** «Впиши літеру»: вписане видно в пропуску одразу; кнопки «ʼ» і «нічого» — для телефонної клавіатури. */
  function bindType() {
    var form = document.getElementById('type-form'), input = document.getElementById('type-input');
    var fill = document.getElementById('gap-fill');
    var keep = caseMatters(G.words[G.i]);
    function show() { fill.textContent = normTyped(input.value, keep); }
    input.addEventListener('input', show);
    document.getElementById('type-apos').addEventListener('click', function () {
      input.value += APOS;
      show();
      input.focus();
    });
    document.getElementById('type-nothing').addEventListener('click', function () { answer(NOTHING); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = normTyped(input.value, keep);
      if (!v) { input.focus(); return; }
      answer(v);
    });
    setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 30);
  }

  /** choice — номер кнопки (choose, spot, speed) або вписане (type). */
  function answer(choice) {
    if (!G || G.locked) return;
    var w = G.words[G.i], genre = G.genre;
    var chosen, correct;
    if (genre === 'type') {
      chosen = choice;
      correct = chosen === normTyped(w.answer, caseMatters(w)) || (chosen === NOTHING && w.answer === NOTHING);
    } else if (genre === 'spot') {
      chosen = w.spot.items[choice];
      if (chosen == null) return;
      correct = choice === w.spot.wrong;
    } else {
      chosen = w.options[choice];
      if (chosen == null) return;
      correct = chosen === w.answer;
    }
    G.locked = true;
    var newCard = false;
    if (correct && w.isException) newCard = P.progress.addCard(w.id);
    G.answers.push({ wordId: w.id, chosen: chosen, correct: correct });
    var last = genre !== 'speed' && G.i === G.words.length - 1;
    if (G.quiz) {
      // Відповідь одразу в localStorage: перезахід продовжить з наступного слова, змінити її не можна.
      G.quiz.answers = G.answers.slice();
      G.quiz.lastAt = Date.now();
      saveActive(G.quiz);
      // Останнє слово: результат іде вчителю сам, без кнопки (ТЗ § 7.4.1).
      if (last) { G.result = closeQuiz(G.quiz, 'completed'); G.done = true; }
    }
    G.streak = correct ? G.streak + 1 : 0;
    P.progress.recordAnswer(w.id, correct);
    var count = document.querySelector('.play-count');
    if (count) count.innerHTML = countHtml();

    // кнопки
    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      var k = parseInt(b.getAttribute('data-i'), 10);
      b.disabled = true;
      if (genre === 'spot') {
        if (k === w.spot.wrong) b.classList.add('is-answer');
        else if (k === choice) b.classList.add('is-wrong');
      } else {
        var o = w.options[k];
        if (o === w.answer) b.classList.add('is-answer');
        if (o === chosen && !correct) b.classList.add('is-wrong');
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll('#type-form input, #type-form button'), function (x) { x.disabled = true; });

    // слово: орфограма «вскакує» в комірку або комірка закривається
    var gap = document.getElementById('gap'), fill = document.getElementById('gap-fill');
    var wordEl = document.getElementById('word');
    if (gap) {
      if (w.answer === NOTHING) { fill.textContent = ''; gap.classList.add('gap-close'); }
      else { fill.textContent = w.answer; gap.classList.add('gap-filled'); }
      wordEl.classList.add(correct ? 'word-ok' : 'word-bad');
      wordEl.setAttribute('aria-label', 'Правильно пишемо: ' + w.full);
    }

    // «Швидкий раунд»: без пояснень, одразу далі (на помилці — коротка пауза, щоб побачити правильне).
    if (genre === 'speed') {
      var cur = G;
      setTimeout(function () { if (G === cur) advance(); }, correct ? 350 : 1100);
      return;
    }

    // панель фідбеку
    var panel = document.getElementById('panel');
    var chosenLine = genre === 'spot' ? 'Ти торкнувся(-лась): «' + esc(chosen) + '» — це слово написане правильно'
      : (genre === 'type' ? 'Ти вписав(-ла): «' : 'Ти обрав(-ла): «') + esc(P.ui.optionLabel(chosen)) + '»';
    panel.className = 'panel panel-show ' + (correct ? 'panel-ok' : 'panel-bad');
    panel.innerHTML =
      '<div class="panel-head"><span class="panel-mark" aria-hidden="true">' + (correct ? '✓' : '✗') + '</span>' +
      '<span class="sr-only">' + (correct ? 'Правильно.' : 'Неправильно. Правильно:') + '</span>' +
      '<span class="panel-word">' + P.ui.wordFull(w) + '</span></div>' +
      '<div class="panel-card">' +
      (genre === 'spot' ? '<p class="panel-chosen">З помилкою було: «' + esc(w.spot.items[w.spot.wrong]) + '»</p>' : '') +
      '<p>' + esc(w.explanation) + '</p>' + P.ui.paraBadge(w.paragraph) +
      (!correct ? '<p class="panel-chosen">' + chosenLine + '</p>' : '') +
      (newCard ? '<p class="new-card"><span class="chip chip-card">Нова картка в колекції</span></p>' : '') +
      '</div>' +
      '<button class="btn btn-milk btn-next" type="button" id="next">' + (last ? 'Результат →' : 'Далі →') + '</button>';
    var next = document.getElementById('next');
    next.addEventListener('click', advance);
    setTimeout(function () { try { next.focus({ preventScroll: true }); } catch (e) { next.focus(); } }, 30);
  }

  function advance() {
    if (!G || !G.locked) return;
    if (G.result) { showResult(G.result); return; }
    if (G.genre === 'speed') {
      if (Date.now() >= G.endAt) { finish(); return; }
      // Слова йдуть по колу; нове коло перемішується так, щоб слово не повторилося одразу.
      if (G.i + 1 >= G.words.length) {
        var more = shuffle(G.pool);
        if (more.length > 1 && more[0].id === G.words[G.i].id) more.push(more.shift());
        G.words = G.words.concat(more);
      }
    }
    G.i++;
    G.locked = false;
    if (G.i >= G.words.length) finish();
    else renderQuestion();
  }

  function onKey(e) {
    if (!G || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!G.locked && G.genre !== 'type' && /^[1-3]$/.test(e.key)) {
      e.preventDefault();
      answer(parseInt(e.key, 10) - 1);
    } else if (G.locked && G.genre !== 'speed' && (e.key === 'Enter' || e.key === ' ')) {
      if (document.activeElement && document.activeElement.id === 'next') return; // кнопка сама обробить
      e.preventDefault();
      advance();
    }
  }

  /** Перехід на інший екран посеред контрольної рахується як вихід. */
  function stop() {
    document.removeEventListener('keydown', onKey);
    countLeave();
    if (G && G.timer) clearInterval(G.timer);
    G = null;
  }


  /* ---------- результат ---------- */

  function finish() {
    var g = G, ctx = g.ctx, t = g.topic;
    var correct = g.answers.filter(function (a) { return a.correct; }).length;
    var total = g.genre === 'speed' ? g.answers.length : g.words.length;
    var seen = {};
    var byId = {};
    g.words.forEach(function (w) { byId[w.id] = w; });
    var r = {
      id: 'r' + Date.now().toString(36),
      mode: g.mode, genre: g.genre, topicId: t.id, topicTitle: ctx.title, quizId: ctx.quizId || '',
      topics: (ctx.topicIds || []).join(';'), back: ctx.back,
      total: total, correct: correct,
      wordIds: g.answers.map(function (a) { return a.wordId; }),
      // У «Швидкому раунді» слова йдуть по колу — кожна помилка в списку один раз.
      mistakes: g.answers.filter(function (a) {
        if (a.correct || seen[a.wordId]) return false;
        seen[a.wordId] = 1;
        return true;
      }).map(function (a) {
        var w = byId[a.wordId];
        return { wordId: w.id, display: w.display, answer: w.answer, full: w.full, chosen: a.chosen,
          explanation: w.explanation, paragraph: w.paragraph };
      }),
      date: P.grade.today(), ts: Date.now(), version: g.version,
      name: g.name, className: g.className
    };
    if (g.genre === 'speed') {
      // Рекорд на пристрої — окремо для кожної теми (ТЗ § 4.1).
      var rec = P.store.get('speedRecord', {}) || {};
      r.record = Math.max(rec[t.id] || 0, correct);
      r.newRecord = correct > 0 && correct > (rec[t.id] || 0);
      rec[t.id] = r.record;
      P.store.set('speedRecord', rec);
    } else if (g.mode === 'training') {
      r.stars = P.grade.stars(correct, total);
      r.newRecord = P.progress.saveStars(t.id, r.stars);
    }
    g.done = true;
    stop();
    P.game.last = r;
    P.progress.saveLastResult(r);
    location.hash = '#/result';
  }

  /** Поля Форми результатів (ТЗ § 9.3). З topic/quiz кабінет перераховує код перевірки. */
  function payloadOf(r) {
    return {
      name: r.name, className: r.className, topic: r.quizId ? r.topics : r.topicId, quiz: r.quizId || '',
      mode: 'quiz', attempt: r.attempt || 1, score: r.score, correct: r.correct, total: r.total,
      mistakes: r.mistakes.map(function (m) { return m.wordId + ' ' + m.full + ' (обрано: ' + P.ui.optionLabel(m.chosen) + ')'; }).join('; '),
      check: r.check, version: r.version, words: (r.wordIds || []).join(';'),
      status: r.status || 'completed', leaves: r.leaves || 0, rosterKey: r.rosterKey || ''
    };
  }

  function sendStatus(r) {
    var el = document.getElementById('send-status');
    if (!el) return;
    var e = r.outboxId ? P.outbox.get(r.outboxId) : null;
    var cls = '', text = '';
    if (!e) {
      text = '';
    } else if (e.status === 'sent') {
      cls = 'st-ok'; text = '✓ Надіслано вчителю.';
    } else {
      cls = 'st-wait'; text = 'Збережено на телефоні, надішлеться автоматично' +
        (navigator.onLine === false || P.outbox.validForm(e.form) ? ', щойно зʼявиться інтернет.' : ', щойно завантажаться дані класу.');
    }
    if (!P.store.available) text += (text ? ' ' : '') + 'Браузер не зберігає дані — зроби скриншот.';
    el.className = 'send-status ' + cls;
    el.textContent = text;
    var btn = document.getElementById('send-btn');
    if (btn) {
      btn.disabled = !!(e && e.status === 'sent');
      btn.textContent = e && e.status === 'sent' ? 'Надіслано ✓' : e ? 'Надіслати ще раз' : 'Надіслати вчителю';
    }
    var pf = document.getElementById('prefill');
    if (pf) {
      var url = P.outbox.prefillUrl(payloadOf(r), e && e.form);
      pf.hidden = !url || !!(e && e.status === 'sent');
      if (url) pf.href = url;
    }
  }

  function onSend(r) {
    if (!r.outboxId) {
      var e = P.outbox.enqueue(payloadOf(r));
      r.outboxId = e.id;
      P.progress.saveLastResult(r);
    }
    sendStatus(r);
    var btn = document.getElementById('send-btn');
    if (btn) btn.disabled = true;
    P.outbox.flush().then(function () { sendStatus(r); });
  }

  function mistakesHtml(r) {
    if (!r.mistakes.length) return '<p class="lead">Жодної помилки!</p>';
    return '<section class="section"><h2 class="section-title">Помилки</h2><ul class="mistakes">' +
      r.mistakes.map(function (m) {
        return '<li class="card mistake"><span class="mistake-word">' + P.ui.wordFull(m) + '</span>' +
          '<span class="mistake-chosen">обрано: «' + esc(P.ui.optionLabel(m.chosen)) + '»</span>' +
          '<span class="mistake-why">' + esc(m.explanation) + '</span>' + P.ui.paraBadge(m.paragraph) + '</li>';
      }).join('') + '</ul></section>';
  }

  function renderResult(el, setScreen) {
    var r = P.game.last || P.progress.lastResult();
    if (!r) {
      setScreen('stub', '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a>' +
        '<h1 class="bar-title">Результат</h1></header><div class="card notice"><p>Ще немає результату. Зіграй тренування або контрольну!</p></div>' +
        '<p><a class="btn btn-primary" href="#/">На головну</a></p>');
      return;
    }
    var t = P.content.topic(r.topicId) || { id: r.topicId, title: r.topicTitle, hex: '#2457E6', on: '#FFFFFF', illustration: '' };
    var style = P.ui.topicStyle(t);
    var again = r.quizId ? '#/test/' + encodeURIComponent(r.quizId)
      : r.mode === 'fix' ? (r.back || '#/') : '#/play/' + encodeURIComponent(r.mode) + '/' + encodeURIComponent(r.topicId) +
        (r.mode === 'training' && r.genre && r.genre !== 'choose' ? '/' + r.genre : '');
    // «Виправити помилки»: лише слова з помилками; у контрольній це тренування, оцінка не змінюється (ТЗ § 5.5).
    var fixBtn = r.mistakes.length ? '<button class="btn btn-milk" type="button" id="fix-btn">Виправити помилки</button>' : '';
    function bindFix() {
      var b = document.getElementById('fix-btn');
      if (b) b.addEventListener('click', function () {
        fixIds = r.mistakes.map(function (m) { return m.wordId; });
        location.hash = '#/play/fix/' + encodeURIComponent(r.quizId ? 'all' : r.topicId);
      });
    }

    if (MODES[r.mode] && MODES[r.mode].graded) {
      var lv = P.grade.level(r.score);
      // Без посилання класу результат нікуди надсилати — лишається скриншот (ТЗ § 4).
      var canSend = !!P.content.workspace() || !!r.outboxId;
      setScreen('result',
        '<div style="' + style + '">' +
        '<article class="cert" aria-label="Результат контрольної">' +
        '<div class="cert-top">' + P.ui.topicIllus(t, 'cert-illus') +
        '<div><div class="cert-kicker">Контрольна' + (r.genre && r.genre !== 'choose' ? ' · ' + esc(GENRES[r.genre].title) : '') +
        (r.attempt > 1 ? ' · спроба ' + r.attempt : '') +
        (r.status === 'unfinished' ? ' · не завершено' : '') + '</div><div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
        '<div class="grade-wrap"><span class="grade">' + r.score + '</span><span class="grade-of">балів<br>з 12</span></div>' +
        '<div class="level"><span class="chip chip-level">' + esc(lv.name) + ' рівень</span> <span class="level-msg">' + esc(lv.msg) + '</span></div>' +
        '<dl class="cert-meta">' +
        '<dt>Учень</dt><dd>' + esc(r.name) + (r.className ? ', ' + esc(r.className) : '') + '</dd>' +
        '<dt>Дата</dt><dd>' + esc(r.date) + '</dd>' +
        '<dt>Правильно</dt><dd>' + r.correct + ' з ' + r.total +
        (r.status === 'unfinished' ? ' (відповідей: ' + r.answered + ')' : '') + '</dd>' +
        '<dt>Код перевірки</dt><dd class="code">' + esc(r.check) + '</dd>' +
        '<dt>Версія</dt><dd>v' + esc(r.version) + '</dd>' +
        '</dl></article>' +
        (canSend ? '<div class="send">' +
        '<button class="btn btn-primary btn-wide" type="button" id="send-btn">Надіслати вчителю</button>' +
        '<p class="send-status" id="send-status" role="status"></p>' +
        '<a class="link-small" id="prefill" href="#" target="_blank" rel="noopener" hidden>Відкрити форму (запасний варіант)</a>' +
        '</div>' : '<div class="card notice send-hint"><p><b>Попроси в учителя посилання класу</b>, щоб надсилати результати. ' +
        'А цей екран із кодом перевірки можна показати вчителю або зробити скриншот.</p></div>') +
        '<nav class="result-actions">' + fixBtn + '<a class="btn btn-milk" href="#/">На головну</a></nav>' +
        mistakesHtml(r) +
        '<nav class="result-actions"><a class="btn btn-milk" href="' + again + '">Ще раз</a></nav></div>');
      bindFix();
      var sendBtn = document.getElementById('send-btn');
      if (sendBtn) { sendBtn.addEventListener('click', function () { onSend(r); }); sendStatus(r); }
      if (r.score >= 10 && !r.confettiShown) {
        confetti();
        r.confettiShown = true;
        P.progress.saveLastResult(r);
      }
    } else {
      var quiz = P.content.canQuiz(r.topicId);
      setScreen('result',
        '<div style="' + style + '">' +
        '<article class="cert cert-train" aria-label="Результат тренування">' +
        '<div class="cert-top">' + P.ui.topicIllus(t, 'cert-illus') +
        '<div><div class="cert-kicker">' + (r.mode === 'fix' ? 'Виправлення помилок' : 'Тренування' +
        (r.genre && r.genre !== 'choose' && GENRES[r.genre] ? ' · ' + esc(GENRES[r.genre].title) : '')) + '</div>' +
        '<div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
        (r.stars ? '<div class="big-stars" aria-label="' + r.stars + ' з 3 зірок">' +
        [1, 2, 3].map(function (k) { return '<span class="bstar' + (k <= r.stars ? ' on' : '') + '" style="--d:' + k + '">★</span>'; }).join('') +
        '</div>' : '') +
        (r.genre === 'speed' ? '<p class="speed-score"><b>' + r.correct + '</b> ' +
        P.ui.plural(r.correct, 'правильна відповідь', 'правильні відповіді', 'правильних відповідей') + ' за 60 секунд</p>' +
        '<p class="train-score">' + (r.newRecord ? '<span class="chip chip-card">новий рекорд</span>' : 'Рекорд: ' + r.record) + '</p>'
        : '<p class="train-score">' + r.correct + ' з ' + r.total + ' правильно' +
        (r.newRecord ? ' · <span class="chip chip-card">новий рекорд</span>' : '') + '</p>') +
        '</article>' +
        mistakesHtml(r) +
        '<nav class="result-actions">' + (fixBtn ? fixBtn.replace('btn-milk', 'btn-primary') : '') +
        '<a class="btn ' + (fixBtn ? 'btn-milk' : 'btn-primary') + '" href="' + again + '">' + (r.mode === 'fix' ? 'Назад' : 'Ще раз') + '</a>' +
        (quiz.ok && r.mode === 'training' ? '<a class="btn btn-milk" href="#/play/quiz/' + encodeURIComponent(r.topicId) + '">Контрольна</a>' : '') +
        '<a class="btn btn-milk" href="#/topic/' + encodeURIComponent(r.topicId) + '">Правила</a>' +
        '<a class="btn btn-milk" href="#/">На головну</a></nav></div>');
      bindFix();
    }
  }

  P.outbox.onChange(function () {
    var r = P.game.last || P.progress.lastResult();
    if (r && document.getElementById('send-status')) sendStatus(r);
  });

  /* ---------- конфеті з геометричних фігур (≥ 10 балів) ---------- */

  function confetti() {
    if (P.ui.reduceMotion()) return;
    var colors = ['#2457E6', '#13924A', '#E8650A', '#7A3BE0', '#202321'];
    var shapes = ['sq', 'ci', 'tr'];
    var box = document.createElement('div');
    box.className = 'confetti';
    box.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < 36; i++) {
      var s = document.createElement('span');
      s.className = 'cf cf-' + shapes[i % 3];
      s.style.left = (Math.random() * 100) + '%';
      s.style.setProperty('--c', colors[i % colors.length]);
      s.style.setProperty('--dx', (Math.random() * 120 - 60) + 'px');
      s.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
      s.style.animationDelay = (Math.random() * 300) + 'ms';
      s.style.animationDuration = (1400 + Math.random() * 900) + 'ms';
      box.appendChild(s);
    }
    document.body.appendChild(box);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 2800);
  }

  P.game = { start: start, startTest: startTest, active: function () { return !!G; }, stop: stop,
    GENRES: GENRES, QUIZ_GENRES: QUIZ_GENRES, TRAIN_GENRES: TRAIN_GENRES,
    activeQuiz: activeQuiz, quizHref: quizHref, sweep: sweep, renderResult: renderResult, sample: sample, sampleTopics: sampleTopics, shuffle: shuffle, last: null, MODES: MODES };
})(window.Pravopys = window.Pravopys || {});
