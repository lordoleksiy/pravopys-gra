/*
 * game.js — режими гри (режим = параметр) і екран результату.
 * Етап 1: training (10 слів, зірки) і quiz (12 слів, оцінка 1–12).
 * Режими кімнати/команд (етап 4) додаються сюди ж як нові значення mode.
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var NOTHING = P.util.NOTHING;
  var MODES = {
    training: { title: 'Тренування', graded: false },
    quiz: { title: 'Контрольна', graded: true }
  };

  var G = null; // поточна гра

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

  /** Випадкова вибірка n слів, де щонайменше share (30 %) — винятки (якщо їх вистачає). */
  function sample(pool, n, share, rng) {
    n = Math.min(n, pool.length);
    var ex = shuffle(pool.filter(function (w) { return w.isException; }), rng);
    var reg = pool.filter(function (w) { return !w.isException; });
    var needEx = Math.min(ex.length, Math.ceil(n * share));
    var chosen = ex.slice(0, needEx);
    var rest = shuffle(ex.slice(needEx).concat(reg), rng);
    chosen = chosen.concat(rest.slice(0, n - chosen.length));
    return shuffle(chosen, rng);
  }

  /* ---------- екрани гри ---------- */

  function bar(t, right) {
    return '<header class="bar play-bar"><a class="back" href="#/topic/' + encodeURIComponent(t.id) +
      '" aria-label="Вийти до теми">←</a><span class="bar-title">' + esc(t.title) + '</span>' +
      (right ? '<span class="play-count">' + right + '</span>' : '') + '</header>';
  }

  function start(el, mode, topicId, setScreen) {
    var t = P.content.topic(topicId);
    if (!t) { location.replace('#/'); return; }
    if (!MODES[mode]) { location.replace('#/topic/' + encodeURIComponent(t.id)); return; }
    var c = P.content.cfg();

    if (mode === 'quiz') {
      var q = P.content.canQuiz(t.id);
      if (!q.ok) {
        setScreen('stub', bar(t) + '<div class="card notice"><p>Для контрольної потрібно ≥ ' + q.need +
          ' перевірених слів, а в темі «' + esc(t.title) + '» їх ' + q.have + '. Пограй у тренування!</p></div>' +
          '<p><a class="btn btn-primary" href="#/play/training/' + encodeURIComponent(t.id) + '">Тренування</a></p>');
        return;
      }
      renderNameForm(el, t, setScreen);
      return;
    }
    begin(el, t, mode, setScreen, {});
  }

  function renderNameForm(el, t, setScreen) {
    var prof = P.progress.profile();
    var c = P.content.cfg();
    var ws = P.content.workspace();
    // Клас підставлено з посилання класу (ТЗ § 3, учень п. 1).
    var className = ws && ws.className ? ws.className : prof.className;
    setScreen('start', '<div style="' + P.ui.topicStyle(t) + '">' + bar(t) +
      '<form class="card form" id="start-form" novalidate>' +
      '<h1 class="form-title">Контрольна</h1>' +
      '<p class="hint">' + c.quizSize + ' слів. Оцінка за 12-бальною шкалою — за кількістю правильних відповідей.</p>' +
      '<label class="field"><span>Імʼя та прізвище</span>' +
      '<input name="name" required maxlength="60" autocomplete="name" value="' + esc(prof.name) + '"></label>' +
      '<label class="field"><span>Клас</span>' +
      '<input name="className" maxlength="12" placeholder="5-А" value="' + esc(className) + '"></label>' +
      '<p class="form-error" id="form-error" role="alert" hidden>Введи своє імʼя, щоб вчитель побачив результат.</p>' +
      '<button class="btn btn-primary btn-wide" type="submit">Почати</button>' +
      '</form></div>');
    var form = document.getElementById('start-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = form.elements.name.value.trim().replace(/\s+/g, ' ');
      var className = form.elements.className.value.trim();
      if (!name) {
        document.getElementById('form-error').hidden = false;
        form.elements.name.focus();
        return;
      }
      P.progress.saveProfile({ name: name, className: className });
      begin(el, t, 'quiz', setScreen, { name: name, className: className });
    });
    if (!prof.name) form.elements.name.focus();
  }

  function begin(el, t, mode, setScreen, who) {
    var c = P.content.cfg();
    var graded = MODES[mode].graded;
    var pool = P.content.wordsOf(t.id, { verifiedOnly: graded && !c.allowUnverifiedInGraded });
    var size = graded ? c.quizSize : c.trainingSize;
    var words = sample(pool, size, c.exceptionShare);
    if (!words.length) {
      setScreen('stub', bar(t) + '<div class="card notice"><p>У цій темі ще немає слів.</p></div>');
      return;
    }
    stop();
    G = {
      el: el, setScreen: setScreen, topic: t, mode: mode, words: words, i: 0, answers: [],
      locked: false, name: who.name || '', className: who.className || '',
      version: P.content.version(), startedAt: Date.now()
    };
    document.addEventListener('keydown', onKey);
    renderQuestion();
  }

  function renderQuestion() {
    var t = G.topic, w = G.words[G.i], n = G.words.length;
    var segs = '';
    for (var k = 0; k < n; k++) {
      var a = G.answers[k];
      segs += '<span class="seg' + (a ? (a.correct ? ' seg-ok' : ' seg-bad') : (k === G.i ? ' seg-now' : '')) + '"></span>';
    }
    var i = w.display.indexOf('_');
    var before = w.display.slice(0, i), after = w.display.slice(i + 1);
    var opts = w.options.map(function (o, idx) {
      return '<button class="btn btn-answer" type="button" data-i="' + idx + '" aria-label="' +
        esc(P.ui.optionAria(o)) + ' (клавіша ' + (idx + 1) + ')">' +
        '<span class="key-hint" aria-hidden="true">' + (idx + 1) + '</span>' +
        '<span class="opt' + (o === NOTHING ? ' opt-nothing' : '') + '">' + esc(P.ui.optionLabel(o)) + '</span></button>';
    }).join('');

    G.setScreen('play',
      '<div class="play" style="' + P.ui.topicStyle(t) + '">' +
      bar(t, (G.i + 1) + ' / ' + n) +
      '<div class="progress" role="progressbar" aria-label="Прогрес" aria-valuemin="0" aria-valuemax="' + n +
      '" aria-valuenow="' + G.i + '">' + segs + '</div>' +
      '<div class="stage"><span class="deco deco-c" aria-hidden="true"></span><span class="deco deco-s" aria-hidden="true"></span>' +
      '<span class="deco deco-t" aria-hidden="true"></span>' +
      '<span class="mode-chip chip">' + esc(MODES[G.mode].title) + '</span>' +
      '<div class="word" id="word" aria-label="Слово з пропуском: ' + esc(before) + ' … ' + esc(after) + '">' +
      '<span>' + esc(before) + '</span><span class="gap" id="gap"><span class="gap-fill" id="gap-fill"></span></span>' +
      '<span>' + esc(after) + '</span></div></div>' +
      '<div class="answers answers-' + w.options.length + '" id="answers">' + opts + '</div>' +
      '<div class="panel" id="panel" aria-live="polite"></div>' +
      '</div>');

    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      b.addEventListener('click', function () { answer(parseInt(b.getAttribute('data-i'), 10)); });
    });
  }

  function answer(idx) {
    if (!G || G.locked) return;
    var w = G.words[G.i];
    var chosen = w.options[idx];
    if (chosen == null) return;
    G.locked = true;
    var correct = chosen === w.answer;
    var newCard = false;
    if (correct && w.isException) newCard = P.progress.addCard(w.id);
    G.answers.push({ wordId: w.id, chosen: chosen, correct: correct });

    // кнопки
    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      var o = w.options[parseInt(b.getAttribute('data-i'), 10)];
      b.disabled = true;
      if (o === w.answer) b.classList.add('is-answer');
      if (o === chosen) b.classList.add(correct ? 'is-right' : 'is-wrong');
    });

    // слово: орфограма «вскакує» в комірку або комірка закривається
    var gap = document.getElementById('gap'), fill = document.getElementById('gap-fill');
    var wordEl = document.getElementById('word');
    if (w.answer === NOTHING) gap.classList.add('gap-close');
    else { fill.textContent = w.answer; gap.classList.add('gap-filled'); }
    wordEl.classList.add(correct ? 'word-ok' : 'word-bad');
    wordEl.setAttribute('aria-label', 'Правильно пишемо: ' + w.full);

    // панель фідбеку
    var last = G.i === G.words.length - 1;
    var panel = document.getElementById('panel');
    panel.className = 'panel panel-show ' + (correct ? 'panel-ok' : 'panel-bad');
    panel.innerHTML =
      '<div class="panel-head"><span class="panel-mark" aria-hidden="true">' + (correct ? '✓' : '✗') + '</span>' +
      '<span class="sr-only">' + (correct ? 'Правильно.' : 'Неправильно. Правильно:') + '</span>' +
      '<span class="panel-word">' + P.ui.wordFull(w) + '</span></div>' +
      '<div class="panel-card"><p>' + esc(w.explanation) + '</p>' + P.ui.paraBadge(w.paragraph) +
      (!correct ? '<p class="panel-chosen">Ти обрав(-ла): «' + esc(P.ui.optionLabel(chosen)) + '»</p>' : '') +
      (newCard ? '<p class="new-card"><span class="chip chip-card">Нова картка в колекції</span></p>' : '') +
      '</div>' +
      '<button class="btn btn-milk btn-next" type="button" id="next">' + (last ? 'Результат →' : 'Далі →') + '</button>';
    var next = document.getElementById('next');
    next.addEventListener('click', advance);
    setTimeout(function () { try { next.focus({ preventScroll: true }); } catch (e) { next.focus(); } }, 30);
  }

  function advance() {
    if (!G || !G.locked) return;
    G.i++;
    G.locked = false;
    if (G.i >= G.words.length) finish();
    else renderQuestion();
  }

  function onKey(e) {
    if (!G || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!G.locked && /^[1-3]$/.test(e.key)) {
      e.preventDefault();
      answer(parseInt(e.key, 10) - 1);
    } else if (G.locked && (e.key === 'Enter' || e.key === ' ')) {
      if (document.activeElement && document.activeElement.id === 'next') return; // кнопка сама обробить
      e.preventDefault();
      advance();
    }
  }

  function stop() {
    document.removeEventListener('keydown', onKey);
    G = null;
  }

  /* ---------- результат ---------- */

  function finish() {
    var g = G, t = g.topic;
    var correct = g.answers.filter(function (a) { return a.correct; }).length;
    var total = g.words.length;
    var byId = {};
    g.words.forEach(function (w) { byId[w.id] = w; });
    var r = {
      id: 'r' + Date.now().toString(36),
      mode: g.mode, topicId: t.id, topicTitle: t.title,
      total: total, correct: correct,
      mistakes: g.answers.filter(function (a) { return !a.correct; }).map(function (a) {
        var w = byId[a.wordId];
        return { wordId: w.id, display: w.display, answer: w.answer, full: w.full, chosen: a.chosen,
          explanation: w.explanation, paragraph: w.paragraph };
      }),
      date: P.grade.today(), ts: Date.now(), version: g.version,
      name: g.name, className: g.className, room: '', team: ''
    };
    if (MODES[g.mode].graded) {
      r.score = P.grade.grade(correct, total);
      r.check = P.grade.checkCode({ name: r.name, topic: r.topicId, room: r.room, score: r.score, date: r.date });
    } else {
      r.stars = P.grade.stars(correct, total);
      r.newRecord = P.progress.saveStars(t.id, r.stars);
    }
    stop();
    P.game.last = r;
    P.progress.saveLastResult(r);
    location.hash = '#/result';
  }

  /** Поля Форми результатів (ТЗ § 9.3). topic — id теми: з ним кабінет перераховує код перевірки. */
  function payloadOf(r) {
    return {
      name: r.name, className: r.className, topic: r.topicId, mode: r.mode,
      room: r.room, team: r.team, score: r.score, total: r.total,
      mistakes: r.mistakes.map(function (m) { return m.full + ' (обрано: ' + P.ui.optionLabel(m.chosen) + ')'; }).join('; '),
      check: r.check, version: r.version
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
    var again = '#/play/' + encodeURIComponent(r.mode) + '/' + encodeURIComponent(r.topicId);

    if (MODES[r.mode] && MODES[r.mode].graded) {
      var lv = P.grade.level(r.score);
      // Без посилання класу результат нікуди надсилати — лишається скриншот (ТЗ § 4).
      var canSend = !!P.content.workspace() || !!r.outboxId;
      setScreen('result',
        '<div style="' + style + '">' +
        '<article class="cert" aria-label="Результат контрольної">' +
        '<div class="cert-top">' + P.ui.topicIllus(t, 'cert-illus') +
        '<div><div class="cert-kicker">Контрольна</div><div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
        '<div class="grade-wrap"><span class="grade">' + r.score + '</span><span class="grade-of">балів<br>з 12</span></div>' +
        '<div class="level"><span class="chip chip-level">' + esc(lv.name) + ' рівень</span> <span class="level-msg">' + esc(lv.msg) + '</span></div>' +
        '<dl class="cert-meta">' +
        '<dt>Учень</dt><dd>' + esc(r.name) + (r.className ? ', ' + esc(r.className) : '') + '</dd>' +
        '<dt>Дата</dt><dd>' + esc(r.date) + '</dd>' +
        '<dt>Правильно</dt><dd>' + r.correct + ' з ' + r.total + '</dd>' +
        '<dt>Код перевірки</dt><dd class="code">' + esc(r.check) + '</dd>' +
        '<dt>Версія</dt><dd>v' + esc(r.version) + '</dd>' +
        '</dl></article>' +
        (canSend ? '<div class="send">' +
        '<button class="btn btn-primary btn-wide" type="button" id="send-btn">Надіслати вчителю</button>' +
        '<p class="send-status" id="send-status" role="status"></p>' +
        '<a class="link-small" id="prefill" href="#" target="_blank" rel="noopener" hidden>Відкрити форму (запасний варіант)</a>' +
        '</div>' : '<div class="card notice send-hint"><p><b>Попроси в учителя посилання класу</b>, щоб надсилати результати. ' +
        'А цей екран із кодом перевірки можна показати вчителю або зробити скриншот.</p></div>') +
        mistakesHtml(r) +
        '<nav class="result-actions"><a class="btn btn-milk" href="' + again + '">Ще раз</a>' +
        '<a class="btn btn-milk" href="#/">На головну</a></nav></div>');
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
        '<div><div class="cert-kicker">Тренування</div><div class="cert-topic">' + esc(r.topicTitle) + '</div></div></div>' +
        '<div class="big-stars" aria-label="' + r.stars + ' з 3 зірок">' +
        [1, 2, 3].map(function (k) { return '<span class="bstar' + (k <= r.stars ? ' on' : '') + '" style="--d:' + k + '">★</span>'; }).join('') +
        '</div>' +
        '<p class="train-score">' + r.correct + ' з ' + r.total + ' правильно' +
        (r.newRecord ? ' · <span class="chip chip-card">новий рекорд</span>' : '') + '</p>' +
        '</article>' +
        mistakesHtml(r) +
        '<nav class="result-actions"><a class="btn btn-primary" href="' + again + '">Ще раз</a>' +
        (quiz.ok ? '<a class="btn btn-milk" href="#/play/quiz/' + encodeURIComponent(r.topicId) + '">Контрольна</a>' : '') +
        '<a class="btn btn-milk" href="#/topic/' + encodeURIComponent(r.topicId) + '">Правила</a>' +
        '<a class="btn btn-milk" href="#/">На головну</a></nav></div>');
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

  P.game = { start: start, stop: stop, renderResult: renderResult, sample: sample, shuffle: shuffle, last: null, MODES: MODES };
})(window.Pravopys = window.Pravopys || {});
