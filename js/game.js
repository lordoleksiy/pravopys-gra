/*
 * game.js — режими гри (режим = параметр) і екран результату.
 *   training — тренування без оцінки (10 слів, зірки; «слабкі слова» частіше)
 *   quiz     — контрольна за темою (12 слів, оцінка 1–12) або контрольна вчителя (#/test/:id)
 *   fix      — «Виправити помилки»: лише слова з помилками, кожне в тому самому жанрі, без оцінки
 * Режим лише вибирає план (ТЗ § 4.1); питання збирає P.genres.assemble, а показує й перевіряє
 * модуль жанру з реєстру (js/genres.js). Жанр зберігається в кожному питанні, а не в грі.
 * Тренування: #/play/training/:topic/:genre. Урок на проекторі — після MVP (ТЗ § 5.6, § 16).
 *
 * Надійна контрольна (ТЗ § 7.4.1–7.4.2): активна контрольна живе в localStorage після кожної
 * відповіді; перезахід продовжує її; після останнього слова й під час виходу вона сама йде в outbox;
 * незавершену закриває sweep() через 30 хв або sendBeacon на pagehide.
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var MODES = {
    training: { title: 'Тренування — без оцінки', graded: false },
    quiz: { title: 'Контрольна — оцінка вчителю', graded: true },
    fix: { title: 'Виправлення помилок', graded: false }
  };
  var GN = P.genres;
  var shuffle = GN.shuffle;
  function genreOf(q) { return GN.get(q && q.genre) || GN.get('choose'); }

  var G = null; // поточна гра
  var fixIds = null; // слова для «Виправити помилки» з щойно завершеної гри
  var STALE_MS = 30 * 60 * 1000; // незавершена контрольна закривається через 30 хв від останньої відповіді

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
      // Контрольна за темою: quizSize × «Обери правильно» з допущених слів теми.
      var ids = P.content.wordsOf(t.id, { admittedOnly: !c.allowUnverifiedInGraded }).map(function (w) { return w.id; });
      ctx.plan = { blocks: [{ genre: 'choose', count: c.quizSize, items: ids, fixed: [] }] };
      ctx.pick = function () { return GN.assemble(ctx.plan, { share: c.exceptionShare }); };
      renderNameForm(el, ctx, setScreen, c.quizSize);
      return;
    }
    // Тренування: один блок у жанрі, який обрав учень, з усіх слів теми.
    ctx.genre = GN.list({ training: true }).indexOf(genre) >= 0 ? genre : 'choose';
    var all = P.content.wordsOf(t.id);
    var block = { genre: ctx.genre, count: c.trainingSize, words: all, items: [], fixed: [], preferThree: false };
    if (GN.get(ctx.genre).timed) block.all = true;
    else block.first = shuffle(all.filter(function (w) { return P.progress.isWeak(w.id); }));
    begin(el, ctx, setScreen, {}, GN.assemble({ blocks: [block] }, { share: c.exceptionShare }));
  }

  /** «Виправити помилки»: закріплені слова з помилками щойно завершеної гри (кожне в тому самому жанрі) або «слабкі слова». */
  function startFix(el, topicId, setScreen) {
    var t = topicId && topicId !== 'all' ? P.content.topic(topicId) : null;
    var picks;
    if (fixIds && fixIds.length) {
      picks = fixIds.map(function (m) {
        var g = m.genre && GN.get(m.genre) && !GN.get(m.genre).timed ? m.genre : 'choose';
        return { w: P.content.word(m.wordId), genre: g };
      }).filter(function (x) { return x.w; });
    } else {
      var weak = P.progress.weak();
      picks = P.content.state.data.words.filter(function (w) { return weak[w.id] && (!t || w.topic === t.id); })
        .map(function (w) { return { w: w, genre: 'choose' }; });
    }
    fixIds = null;
    var first = t || (picks[0] && P.content.topic(picks[0].w.topic)) || P.content.topics()[0];
    if (!first) { location.replace('#/'); return; }
    var ctx = { topic: first, title: t ? t.title : 'Мої помилки', mode: 'fix',
      back: t ? '#/topic/' + encodeURIComponent(t.id) : '#/', topicIds: t ? [t.id] : [], quizId: '', key: '' };
    if (!picks.length) {
      stub(ctx, setScreen, '<div class="card notice"><p>Помилок для виправлення немає. Так тримати!</p></div>' +
        '<p><a class="btn btn-primary" href="' + ctx.back + '">Назад</a></p>');
      return;
    }
    // План: для кожного жанру — блок із закріпленими словами.
    picks = shuffle(picks).slice(0, 12);
    var by = {}, order = [];
    picks.forEach(function (x) {
      if (!by[x.genre]) { by[x.genre] = []; order.push(x.genre); }
      by[x.genre].push(x.w);
    });
    var plan = { blocks: order.map(function (g) {
      var ids = by[g].map(function (w) { return w.id; });
      return { genre: g, count: ids.length, items: ids, fixed: ids, words: by[g] };
    }) };
    begin(el, ctx, setScreen, {}, shuffle(GN.assemble(plan)));
  }

  /** #/test/:id — контрольна вчителя (ТЗ § 4, § 5.2). */
  function startTest(el, testId, setScreen) {
    if (resumeIfActive('test:' + testId, setScreen, el)) return;
    var q = P.content.test(testId), st = P.content.state;
    var first = q && P.content.topic(q.topics[0] || ((P.content.word(q.wordIds[0]) || {}).topic));
    var ctx = { topic: first || P.content.topics()[0] || { id: '', hex: '#2457E6', on: '#FFFFFF' },
      title: q ? q.title : 'Контрольна', mode: 'quiz', back: '#/', quizId: testId,
      topicIds: q ? q.topics : [], key: 'test:' + testId };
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
    // Контрольна вчителя: збережений план (§ 9.1); рядок без plan читається як один блок.
    ctx.plan = q.plan;
    ctx.pick = function () {
      return GN.assemble(q.plan, { share: c.exceptionShare,
        admitted: function (w) { return w.admitted || c.allowUnverifiedInGraded; } });
    };
    renderNameForm(el, ctx, setScreen, q.size);
  }

  /** «, жанри: Обери правильно × 6, Знайди помилку × 3» — лише якщо є не лише «Обери правильно». */
  function planGenresHint(plan) {
    if (!plan || !plan.blocks.some(function (b) { return b.genre !== 'choose'; })) return '';
    if (plan.blocks.length === 1) return ', жанр «' + genreOf(plan.blocks[0]).title + '»';
    return ', жанри: ' + plan.blocks.map(function (b) { return genreOf(b).title + ' × ' + b.count; }).join(', ');
  }

  function renderNameForm(el, ctx, setScreen, size) {
    var prof = P.progress.profile();
    var ws = P.content.workspace();
    // Клас підставлено з посилання для учнів (ТЗ § 3, учень п. 1).
    var className = ws && ws.className ? ws.className : prof.className;
    setScreen('start', '<div style="' + P.ui.topicStyle(ctx.topic) + '">' + bar(ctx) +
      '<form class="card form" id="start-form" novalidate>' +
      '<h1 class="form-title">' + (ctx.quizId ? esc(ctx.title) : 'Контрольна') + '</h1>' +
      '<p class="hint">' + size + ' слів' + planGenresHint(ctx.plan) +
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
    // words — питання (assemble): знімок слова + genre + дані жанру.
    var timed = GN.get(words[0].genre) && GN.get(words[0].genre).timed;
    G = {
      el: el, setScreen: setScreen, ctx: ctx, topic: ctx.topic, mode: ctx.mode, timed: timed || 0, words: words, i: 0, answers: [],
      locked: false, name: who.name || '', className: who.className || '', streak: 0,
      version: P.content.version(), startedAt: Date.now()
    };
    if (MODES[ctx.mode].graded) {
      G.quiz = {
        key: ctx.key, quizId: ctx.quizId || '', topicId: ctx.topic.id, title: ctx.title, back: ctx.back,
        topicIds: ctx.topicIds || [], name: G.name, className: G.className, rosterKey: who.rosterKey || '',
        attempt: P.progress.nextAttempt(ctx.key || ('topic:' + ctx.topic.id)), version: G.version,
        ws: (P.content.workspace() || {}).id || '',
        words: words, answers: [], startedAt: G.startedAt, lastAt: G.startedAt, leaves: 0, beaconN: -1
      };
      // Обмеження часу з плану (§ 9.1): коли минає, контрольна завершується, слова без відповіді — неправильні.
      if (ctx.plan && ctx.plan.minutes > 0) G.quiz.deadline = G.startedAt + ctx.plan.minutes * 60000;
      saveActive(G.quiz);
      startClock();
    }
    if (G.timed) {
      G.pool = words.slice();
      G.endAt = Date.now() + G.timed * 1000;
      G.timer = setInterval(tick, 250);
    }
    document.addEventListener('keydown', onKey);
    renderQuestion();
  }

  /** Годинник контрольної з обмеженням часу. */
  function startClock() {
    if (!G || !G.quiz || !G.quiz.deadline) return;
    G.clock = setInterval(clockTick, 500);
  }

  function clockText() {
    var left = Math.max(0, G.quiz.deadline - Date.now()), sec = Math.ceil(left / 1000);
    return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2);
  }

  function clockTick() {
    if (!G || !G.quiz || !G.quiz.deadline || G.done) return;
    var el = document.getElementById('quiz-clock');
    if (el) el.textContent = clockText();
    if (Date.now() >= G.quiz.deadline) timeUp();
  }

  /** Час минув: контрольна надсилається як є. */
  function timeUp() {
    var r = G.result || closeQuiz(G.quiz, 'unfinished', true);
    showResult(r);
  }

  /** «Швидкий раунд» (жанр з timed): таймер; слова теми йдуть по колу. */
  function tick() {
    if (!G || !G.timed) return;
    var left = Math.max(0, G.endAt - Date.now());
    var fill = document.getElementById('time-fill'), sec = document.getElementById('time-left');
    if (fill) fill.style.width = (100 * left / (G.timed * 1000)) + '%';
    if (sec) sec.textContent = Math.ceil(left / 1000) + ' с';
    if (!left) finish();
  }

  /* ---------- активна контрольна (ТЗ § 7.4.1–7.4.2) ---------- */

  function activeQuiz() { return P.store.get('activeQuiz', null); }
  function saveActive(a) { P.store.set('activeQuiz', a); }
  function clearActive() { P.store.remove('activeQuiz'); }

  function quizHref(a) {
    return a.quizId ? '#/test/' + encodeURIComponent(a.quizId) : '#/play/quiz/' + encodeURIComponent(a.topicId);
  }

  /** Продовжує активну контрольну з тим самим ключем з того самого слова. */
  function resumeIfActive(key, setScreen, el) {
    var a = activeQuiz();
    if (!a || a.key !== key || !a.words || !a.words.length) return false;
    if (a.answers.length >= a.words.length) { closeQuiz(a, 'completed'); return false; }
    stop();
    if (a.deadline && Date.now() >= a.deadline) {
      P.game.last = closeQuiz(a, 'unfinished', true);
      location.replace('#/result');
      return true;
    }
    var t = P.content.topic(a.topicId) || { id: a.topicId, title: a.title, hex: '#2457E6', on: '#FFFFFF' };
    // Активна контрольна до 2.6 мала один жанр на всю гру (a.genre) — переносимо його в кожне питання.
    a.words.forEach(function (q) { if (!q.genre) q.genre = a.genre || 'choose'; });
    var ctx = { topic: t, title: a.title, mode: 'quiz', back: a.back, topicIds: a.topicIds, quizId: a.quizId, key: a.key };
    var streak = 0;
    for (var k = a.answers.length - 1; k >= 0 && a.answers[k].correct; k--) streak++;
    G = {
      el: el, setScreen: setScreen, ctx: ctx, topic: t, mode: 'quiz', timed: 0, words: a.words, i: a.answers.length,
      answers: a.answers.slice(), locked: false, name: a.name, className: a.className, streak: streak,
      version: a.version, startedAt: a.startedAt, quiz: a
    };
    document.addEventListener('keydown', onKey);
    startClock();
    renderQuestion();
    return true;
  }

  /** Запис результату з активної контрольної; слова без відповіді — неправильні (ТЗ § 7.4.1). */
  function resultOf(a, status) {
    var byId = {};
    a.words.forEach(function (q) { if (!q.genre) q.genre = a.genre || 'choose'; byId[q.id] = q; });
    var correct = a.answers.filter(function (x) { return x.correct; }).length;
    var total = a.words.length;
    var r = {
      id: 'r' + Date.now().toString(36), mode: 'quiz', genres: genresOf(a.words), status: status, leaves: a.leaves || 0,
      topicId: a.topicId, topicTitle: a.title, quizId: a.quizId || '', topics: (a.topicIds || []).join(';'), back: a.back,
      total: total, correct: correct, answered: a.answers.length,
      wordIds: a.answers.map(function (x, k) { return GN.wordKey(a.words[k] || byId[x.wordId]); }),
      mistakes: a.answers.filter(function (x) { return !x.correct; }).map(function (x) {
        return mistakeOf(byId[x.wordId], x);
      }),
      date: P.grade.today(new Date(a.lastAt || Date.now())), ts: Date.now(), version: a.version,
      name: a.name, className: a.className, attempt: a.attempt, rosterKey: a.rosterKey || ''
    };
    r.g = P.grade.guessRate(a.words);
    r.score = P.grade.grade(correct, total, r.g);
    r.check = P.grade.checkCode({ name: r.name, quiz: r.quizId, topic: r.topicId, score: r.score, date: r.date });
    return r;
  }

  /** Помилка для результату: слово, жанр і обране (жанр сам каже, яке слово й що обрано). */
  function mistakeOf(q, x) {
    var m = genreOf(q).mistake(q, x);
    var w = q.id === m.wordId ? q : (P.content.word(m.wordId) || q);
    return { wordId: w.id, genre: q.genre || 'choose', display: w.display, answer: w.answer, full: w.full, chosen: m.chosen,
      explanation: w.explanation, paragraph: w.paragraph };
  }

  /** Жанри питань у порядку появи. */
  function genresOf(qs) {
    var out = [];
    qs.forEach(function (q) { var g = q.genre || 'choose'; if (out.indexOf(g) < 0) out.push(g); });
    return out;
  }

  /** Закриває контрольну: результат — в outbox (якщо є куди) і надсилається сам. */
  function closeQuiz(a, status, timeout) {
    var r = resultOf(a, status);
    if (timeout) r.timeout = true;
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
    // Контрольну, у якої минув час, закриває перезахід (учень бачить результат), а тут — лише давно покинуту.
    if (Date.now() - (a.lastAt || a.startedAt || 0) >= STALE_MS) closeQuiz(a, 'unfinished', !!(a.deadline && Date.now() >= a.deadline));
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
    var t = G.topic, w = G.words[G.i], n = G.words.length, gd = genreOf(w);
    var progress;
    if (G.timed) {
      var left = Math.max(0, G.endAt - Date.now());
      progress = '<div class="progress timebar" role="timer" aria-label="Залишилось часу"><span class="time-fill" id="time-fill" style="width:' +
        (100 * left / (G.timed * 1000)) + '%"></span></div>';
    } else {
      var segs = '';
      for (var k = 0; k < n; k++) {
        var a = G.answers[k];
        segs += '<span class="seg' + (a ? (a.correct ? ' seg-ok' : ' seg-bad') : (k === G.i ? ' seg-now' : '')) + '"></span>';
      }
      progress = '<div class="progress" role="progressbar" aria-label="Прогрес" aria-valuemin="0" aria-valuemax="' + n +
        '" aria-valuenow="' + G.i + '">' + segs + '</div>';
    }
    var view = gd.render(w);
    var chip = G.timed ? gd.title + ' — ' + G.timed + ' с'
      : MODES[G.mode].title + (w.genre && w.genre !== 'choose' ? ' · ' + gd.title : '');

    G.setScreen('play',
      '<div class="play" style="' + P.ui.topicStyle(t) + '">' +
      bar(G.ctx, countHtml()) + progress + leaveNoteHtml() +
      '<div class="stage"><span class="deco deco-c" aria-hidden="true"></span><span class="deco deco-s" aria-hidden="true"></span>' +
      '<span class="deco deco-t" aria-hidden="true"></span>' +
      '<span class="mode-chip chip">' + esc(chip) + '</span>' +
      (gd.prompt ? '<p class="genre-prompt">' + esc(gd.prompt) + '</p>' : '') +
      // Емоджі ілюструє значення слова, а не підказує написання (ТЗ § 5.4); у «Знайди помилку» воно видало б слово.
      (w.emoji && !gd.noEmoji ? '<span class="play-emoji" aria-hidden="true">' + esc(w.emoji) + '</span>' : '') +
      (view.word || '') + '</div>' + view.answers +
      '<div class="panel" id="panel" aria-live="polite"></div>' +
      '</div>');

    gd.bind(w, answer);
    if (G.quiz) document.querySelector('.play-bar .back').addEventListener('click', askQuit);
  }

  function countHtml() {
    if (G.timed) {
      var ok = G.answers.filter(function (a) { return a.correct; }).length;
      return '✓ ' + ok + ' · <span id="time-left">' + Math.ceil(Math.max(0, G.endAt - Date.now()) / 1000) + ' с</span>';
    }
    return streakChip() + (G.quiz && G.quiz.deadline ? '<span class="quiz-clock" id="quiz-clock" role="timer" aria-label="Залишилось часу">' +
      clockText() + '</span> · ' : '') + (G.i + 1) + ' / ' + G.words.length;
  }

  /** choice — те, що жанр передав з bind: номер кнопки або вписане. */
  function answer(choice) {
    if (!G || G.locked) return;
    var w = G.words[G.i], gd = genreOf(w);
    var res = gd.check(w, choice);
    if (!res) return;
    var chosen = res.chosen, correct = res.correct;
    G.locked = true;
    var m = gd.mistake(w, res);
    var newCard = false;
    if (correct && w.isException) newCard = P.progress.addCard(w.id);
    G.answers.push({ wordId: w.id, chosen: chosen, correct: correct });
    var last = !G.timed && G.i === G.words.length - 1;
    if (G.quiz) {
      // Відповідь одразу в localStorage: перезахід продовжить з наступного слова, змінити її не можна.
      G.quiz.answers = G.answers.slice();
      G.quiz.lastAt = Date.now();
      saveActive(G.quiz);
      // Останнє слово: результат іде вчителю сам, без кнопки (ТЗ § 7.4.1).
      if (last) { G.result = closeQuiz(G.quiz, 'completed'); G.done = true; }
    }
    G.streak = correct ? G.streak + 1 : 0;
    P.progress.recordAnswer(m.wordId, correct);
    var count = document.querySelector('.play-count');
    if (count) count.innerHTML = countHtml();

    gd.mark(w, res);

    // слово: орфограма «вскакує» в комірку або комірка закривається
    var gap = document.getElementById('gap'), fill = document.getElementById('gap-fill');
    var wordEl = document.getElementById('word');
    if (gap) {
      if (w.answer === P.util.NOTHING) { fill.textContent = ''; gap.classList.add('gap-close'); }
      else { fill.textContent = w.answer; gap.classList.add('gap-filled'); }
      wordEl.classList.add(correct ? 'word-ok' : 'word-bad');
      wordEl.setAttribute('aria-label', 'Правильно пишемо: ' + w.full);
    }

    // На час: без пояснень, одразу далі (на помилці — коротка пауза, щоб побачити правильне).
    if (G.timed) {
      var cur = G;
      setTimeout(function () { if (G === cur) advance(); }, correct ? 350 : 1100);
      return;
    }

    // панель фідбеку
    var panel = document.getElementById('panel');
    var chosenLine = gd.chosenLine ? gd.chosenLine(w, res) : 'Ти обрав(-ла): «' + esc(P.ui.optionLabel(chosen)) + '»';
    panel.className = 'panel panel-show ' + (correct ? 'panel-ok' : 'panel-bad');
    panel.innerHTML =
      '<div class="panel-head"><span class="panel-mark" aria-hidden="true">' + (correct ? '✓' : '✗') + '</span>' +
      '<span class="sr-only">' + (correct ? 'Правильно.' : 'Неправильно. Правильно:') + '</span>' +
      '<span class="panel-word">' + P.ui.wordFull(w) + '</span></div>' +
      '<div class="panel-card">' +
      (gd.feedback ? gd.feedback(w, res) : '') +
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
    if (G.timed) {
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
    var gd = genreOf(G.words[G.i]);
    if (!G.locked && gd.keys && /^[1-9]$/.test(e.key)) {
      e.preventDefault();
      answer(parseInt(e.key, 10) - 1);
    } else if (G.locked && !G.timed && (e.key === 'Enter' || e.key === ' ')) {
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
    if (G && G.clock) clearInterval(G.clock);
    G = null;
  }


  /* ---------- результат ---------- */

  function finish() {
    var g = G, ctx = g.ctx, t = g.topic;
    var correct = g.answers.filter(function (a) { return a.correct; }).length;
    var total = g.timed ? g.answers.length : g.words.length;
    var seen = {};
    var r = {
      id: 'r' + Date.now().toString(36),
      mode: g.mode, genre: g.ctx.genre || '', genres: genresOf(g.words), topicId: t.id, topicTitle: ctx.title, quizId: ctx.quizId || '',
      topics: (ctx.topicIds || []).join(';'), back: ctx.back,
      total: total, correct: correct,
      wordIds: g.answers.map(function (a, k) { return GN.wordKey(g.words[k]); }),
      // У «Швидкому раунді» слова йдуть по колу — кожна помилка в списку один раз.
      mistakes: g.answers.map(function (a, k) { return a.correct ? null : mistakeOf(g.words[k], a); }).filter(function (m) {
        if (!m || seen[m.genre + ':' + m.wordId]) return false;
        seen[m.genre + ':' + m.wordId] = 1;
        return true;
      }),
      date: P.grade.today(), ts: Date.now(), version: g.version,
      name: g.name, className: g.className
    };
    if (g.timed) {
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

  /** « · Знайди помилку» або « · 3 жанри»; «Обери правильно» сам по собі не підписується. */
  function genresKicker(r) {
    var gs = r.genres || (r.genre ? [r.genre] : []);
    if (gs.length > 1) return ' · ' + gs.length + ' ' + P.ui.plural(gs.length, 'жанр', 'жанри', 'жанрів');
    var d = gs[0] && gs[0] !== 'choose' && GN.get(gs[0]);
    return d ? ' · ' + esc(d.title) : '';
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
        fixIds = r.mistakes.map(function (m) { return { wordId: m.wordId, genre: m.genre || r.genre || 'choose' }; });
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
        '<div><div class="cert-kicker">Контрольна' + genresKicker(r) +
        (r.attempt > 1 ? ' · спроба ' + r.attempt : '') +
        (r.timeout ? ' · час вийшов' : r.status === 'unfinished' ? ' · не завершено' : '') + '</div><div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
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
        genresKicker(r)) + '</div>' +
        '<div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
        (r.stars ? '<div class="big-stars" aria-label="' + r.stars + ' з 3 зірок">' +
        [1, 2, 3].map(function (k) { return '<span class="bstar' + (k <= r.stars ? ' on' : '') + '" style="--d:' + k + '">★</span>'; }).join('') +
        '</div>' : '') +
        (r.genre && GN.get(r.genre) && GN.get(r.genre).timed ? '<p class="speed-score"><b>' + r.correct + '</b> ' +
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
    activeQuiz: activeQuiz, quizHref: quizHref, sweep: sweep, renderResult: renderResult, last: null, MODES: MODES };
})(window.Pravopys = window.Pravopys || {});
