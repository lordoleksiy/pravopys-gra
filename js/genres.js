/*
 * genres.js — реєстр жанрів (ТЗ § 4.1, ТЗ 2.6) і дві спільні функції над ним:
 *   propose(мета, банк) → план   — пропозиція контрольної (§ 9.5);
 *   assemble(план, opts) → питання — вибірка для будь-якого режиму.
 *
 * Жанр — модуль з однаковим інтерфейсом; гра, оцінка, outbox і кабінет працюють з питаннями
 * й не знають конкретного жанру. Питання — знімок слова (id, display, options, answer, …) + genre
 * + дані, які додав build жанру (наприклад, трійка слів «Знайди помилку»).
 *
 * План: { blocks: [{ genre, count, items: [id слів], fixed: [id] }], minutes? }.
 * Режими додають до блоку лише параметри вибірки, які не зберігаються в Таблиці:
 *   topics — кілька тем: слова порівну з кожної (підсумкова); preferThree — перевага 3 варіантам;
 *   first — «слабкі слова» наперед; all — усі слова набору (швидкий раунд); words — готові слова замість items.
 *
 * Новий жанр — лише P.genres.register(...) тут або в окремому файлі; game.js, grade.js, режими й Таблиця
 * не змінюються (критерій 32 § 14).
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var NOTHING = P.util.NOTHING;
  var APOS = P.util.APOS;
  var REG = {}, ORDER = [];

  /* ---------- вибірка слів (перенесено з game.js без змін) ---------- */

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
   * opts.preferThree — перевага словам з 3 варіантами; opts.first — слова, що мають потрапити першими.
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

  /** Кілька тем: слова порівну з кожної (залишок — випадковим темам), нестачу малої теми добирають інші. */
  function sampleTopics(pool, topicIds, n, share, rng) {
    var by = {};
    topicIds.forEach(function (id) { by[id] = pool.filter(function (w) { return w.topic === id; }); });
    var ids = shuffle(topicIds.filter(function (id) { return by[id].length; }), rng);
    var quota = {}, left = Math.min(n, pool.length);
    while (left > 0) {
      var moved = false;
      ids.forEach(function (id) {
        if (left > 0 && (quota[id] || 0) < by[id].length) { quota[id] = (quota[id] || 0) + 1; left--; moved = true; }
      });
      if (!moved) break;
    }
    var out = [];
    ids.forEach(function (id) { out = out.concat(sample(by[id], quota[id] || 0, share, rng, { preferThree: true })); });
    return shuffle(out, rng);
  }

  /* ---------- питання ---------- */

  /** Знімок слова: контрольна продовжується й оцінюється, навіть якщо Таблиця ще не завантажилась. */
  function snap(w) {
    return { id: w.id, topic: w.topic, display: w.display, options: w.options.slice(), answer: w.answer, full: w.full,
      explanation: w.explanation, paragraph: w.paragraph, emoji: w.emoji || '', isException: !!w.isException,
      kind: w.kind || 'word' };
  }

  function spell(w, opt) { return w.display.replace('_', opt === NOTHING ? '' : opt); }

  /** Слово з пропуском: спільна розмітка choose / type / speed. */
  function gapWord(q) {
    var i = q.display.indexOf('_');
    var before = q.display.slice(0, i), after = q.display.slice(i + 1);
    return '<div class="word" id="word" aria-label="Слово з пропуском: ' + esc(before) + ' … ' + esc(after) + '">' +
      '<span>' + esc(before) + '</span><span class="gap" id="gap"><span class="gap-fill" id="gap-fill"></span></span>' +
      '<span>' + esc(after) + '</span></div>';
  }

  function optionButtons(q) {
    return '<div class="answers answers-' + q.options.length + '" id="answers">' + q.options.map(function (o, idx) {
      return '<button class="btn btn-answer" type="button" data-i="' + idx + '" aria-label="' +
        esc(P.ui.optionAria(o)) + ' (клавіша ' + (idx + 1) + ')">' +
        '<span class="key-hint" aria-hidden="true">' + (idx + 1) + '</span>' +
        '<span class="opt' + (o === NOTHING ? ' opt-nothing' : '') + '">' + esc(P.ui.optionLabel(o)) + '</span></button>';
    }).join('') + '</div>';
  }

  function bindButtons(onAnswer) {
    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      b.addEventListener('click', function () { onAnswer(parseInt(b.getAttribute('data-i'), 10)); });
    });
  }

  /** Підсвічування кнопок варіантів після відповіді. */
  function markOptions(q, res) {
    Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
      var o = q.options[parseInt(b.getAttribute('data-i'), 10)];
      b.disabled = true;
      if (o === q.answer) b.classList.add('is-answer');
      if (o === res.chosen && !res.correct) b.classList.add('is-wrong');
    });
  }

  /* ---------- «Обери правильно» ---------- */

  var choose = {
    title: 'Обери правильно', hint: 'вибрати літеру з 2–3 варіантів',
    accepts: ['word'], perQuestion: 1, seconds: 30, graded: true, training: true, keys: true,
    usable: function (w) { return w.options.length >= 2; },
    build: function (items) { return snap(items[0]); },
    render: function (q) { return { word: gapWord(q), answers: optionButtons(q) }; },
    bind: function (q, onAnswer) { bindButtons(onAnswer); },
    /** choice — номер кнопки → { chosen, correct } або null (немає такої кнопки). */
    check: function (q, choice) {
      var chosen = q.options[choice];
      return chosen == null ? null : { chosen: chosen, correct: chosen === q.answer };
    },
    mark: markOptions,
    g: function (q) { return 1 / Math.max(2, (q.options || []).length || 2); }
  };

  /* ---------- «Знайди помилку» ---------- */

  /** Трійка: слово з помилкою (з неправильного варіанта) і два правильні слова тієї ж теми. */
  function makeSpot(w, rng) {
    rng = rng || Math.random;
    var wrongs = w.options.filter(function (o) { return o !== w.answer; });
    var wrong = spell(w, wrongs[Math.floor(rng() * wrongs.length)]);
    function others(list) {
      return list.filter(function (x) { return x.id !== w.id && x.full !== w.full && x.full !== wrong; });
    }
    // Правильні слова-сусіди — лише перевірені (вони показуються як зразок написання).
    var pool = others(P.content.wordsOf(w.topic, { admittedOnly: true }));
    if (pool.length < 2) pool = others(P.content.wordsOf(w.topic));
    if (pool.length < 2) pool = others(P.content.state.data.words.filter(function (x) { return x.admitted; }));
    var seen = {}, picks = [];
    shuffle(pool, rng).forEach(function (x) { if (picks.length < 2 && !seen[x.full]) { seen[x.full] = 1; picks.push(x.full); } });
    var items = shuffle([wrong].concat(picks), rng);
    return { items: items, wrong: items.indexOf(wrong) };
  }

  var spot = {
    title: 'Знайди помилку', hint: 'торкнутися слова з помилкою серед трьох', prompt: 'Торкнись слова з помилкою',
    // Одне слово набору — те, що написане з помилкою; два правильні сусіди беруться з теми.
    accepts: ['word'], perQuestion: 1, seconds: 35, graded: true, training: true, keys: true, noEmoji: true,
    usable: function (w) { return w.options.some(function (o) { return o !== w.answer; }); },
    build: function (items, rng) { var q = snap(items[0]); q.spot = makeSpot(items[0], rng); return q; },
    render: function (q) {
      return { word: '', answers: '<div class="answers answers-spot" id="answers">' + q.spot.items.map(function (txt, idx) {
        return '<button class="btn btn-answer btn-spot" type="button" data-i="' + idx + '" aria-label="' + esc(txt) +
          ' (клавіша ' + (idx + 1) + ')"><span class="key-hint" aria-hidden="true">' + (idx + 1) + '</span>' + esc(txt) + '</button>';
      }).join('') + '</div>' };
    },
    bind: function (q, onAnswer) { bindButtons(onAnswer); },
    check: function (q, choice) {
      var chosen = q.spot.items[choice];
      return chosen == null ? null : { chosen: chosen, correct: choice === q.spot.wrong, choice: choice };
    },
    mark: function (q, res) {
      Array.prototype.forEach.call(document.querySelectorAll('.btn-answer'), function (b) {
        var k = parseInt(b.getAttribute('data-i'), 10);
        b.disabled = true;
        if (k === q.spot.wrong) b.classList.add('is-answer');
        else if (k === res.choice) b.classList.add('is-wrong');
      });
    },
    feedback: function (q) { return '<p class="panel-chosen">З помилкою було: «' + esc(q.spot.items[q.spot.wrong]) + '»</p>'; },
    chosenLine: function (q, res) { return 'Ти торкнувся(-лась): «' + esc(res.chosen) + '» — це слово написане правильно'; },
    g: function () { return 1 / 3; }
  };

  /* ---------- «Впиши літеру» ---------- */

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

  var type = {
    title: 'Впиши літеру', hint: 'вписати пропущене самому', prompt: 'Впиши пропущене',
    accepts: ['word'], perQuestion: 1, seconds: 40, graded: true, training: true,
    usable: function () { return true; },
    build: function (items) { return snap(items[0]); },
    render: function (q) {
      return { word: gapWord(q), answers: '<form class="type-form" id="type-form" autocomplete="off" novalidate>' +
        '<input class="type-input" id="type-input" maxlength="4" lang="uk" autocapitalize="off" autocorrect="off" spellcheck="false" ' +
        'aria-label="Пропущена літера" enterkeyhint="done">' +
        '<div class="type-keys"><button class="btn btn-milk" type="button" id="type-apos" aria-label="Апостроф">ʼ</button>' +
        '<button class="btn btn-milk" type="button" id="type-nothing">нічого</button>' +
        '<button class="btn btn-primary" type="submit" id="type-ok">Перевірити</button></div></form>' };
    },
    /** Вписане видно в пропуску одразу; кнопки «ʼ» і «нічого» — для телефонної клавіатури. */
    bind: function (q, onAnswer) {
      var form = document.getElementById('type-form'), input = document.getElementById('type-input');
      var fill = document.getElementById('gap-fill');
      var keep = caseMatters(q);
      function show() { fill.textContent = normTyped(input.value, keep); }
      input.addEventListener('input', show);
      document.getElementById('type-apos').addEventListener('click', function () {
        input.value += APOS;
        show();
        input.focus();
      });
      document.getElementById('type-nothing').addEventListener('click', function () { onAnswer(NOTHING); });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var v = normTyped(input.value, keep);
        if (!v) { input.focus(); return; }
        onAnswer(v);
      });
      setTimeout(function () { try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); } }, 30);
    },
    check: function (q, typed) {
      return { chosen: typed, correct: typed === normTyped(q.answer, caseMatters(q)) || (typed === NOTHING && q.answer === NOTHING) };
    },
    mark: function () {
      Array.prototype.forEach.call(document.querySelectorAll('#type-form input, #type-form button'), function (x) { x.disabled = true; });
    },
    chosenLine: function (q, res) { return 'Ти вписав(-ла): «' + esc(P.ui.optionLabel(res.chosen)) + '»'; },
    g: function () { return 0; }
  };

  /* ---------- «Швидкий раунд» ---------- */

  // «Обери правильно» на час; gameplay таймера — у game.js (timed), бо це властивість гри, а не питання.
  var speed = {};
  Object.keys(choose).forEach(function (k) { speed[k] = choose[k]; });
  speed.title = 'Швидкий раунд';
  speed.hint = 'скільки правильних за 60 секунд';
  speed.graded = false;
  speed.timed = 60;
  speed.seconds = 4;

  /* ---------- реєстр ---------- */

  function register(id, def) {
    if (!/^[a-z][a-z0-9-]{0,15}$/.test(id)) throw new Error('Невірний id жанру: ' + id);
    def.id = id;
    def.accepts = def.accepts || ['word'];
    def.perQuestion = def.perQuestion || 1;
    def.seconds = def.seconds || 30;
    if (!def.usable) def.usable = function () { return true; };
    if (!def.mark) def.mark = function () {};
    if (!def.g) def.g = function () { return 0; };
    if (!def.mistake) def.mistake = function (q, res) { return { wordId: q.id, chosen: res.chosen }; };
    if (!REG[id]) ORDER.push(id);
    REG[id] = def;
    return def;
  }

  function get(id) { return REG[id] || null; }

  /** opts.graded — лише для контрольної; opts.training — лише для тренування. */
  function list(opts) {
    opts = opts || {};
    return ORDER.filter(function (id) {
      var d = REG[id];
      return (!opts.graded || d.graded) && (!opts.training || d.training !== false);
    });
  }

  /** Чи може жанр показати слово: kind матеріалу (§ 9.1) і власна умова жанру. */
  function accepts(genreId, w) {
    var d = REG[genreId];
    return !!(d && w && d.accepts.indexOf(w.kind || 'word') >= 0 && d.usable(w));
  }

  /* ---------- план ---------- */

  /** Нормалізований план з довільного JSON (рядок Таблиці або об'єкт). null — не план. */
  function parsePlan(v) {
    var o = v;
    if (typeof v === 'string') {
      if (!v.trim()) return null;
      try { o = JSON.parse(v); } catch (e) { return null; }
    }
    if (!o || !Array.isArray(o.blocks) || !o.blocks.length) return null;
    var blocks = o.blocks.map(function (b) {
      b = b || {};
      var items = (Array.isArray(b.items) ? b.items : []).map(String).filter(Boolean);
      var fixed = (Array.isArray(b.fixed) ? b.fixed : []).map(String).filter(function (x) { return items.indexOf(x) >= 0; });
      var count = parseInt(b.count, 10);
      return { genre: String(b.genre || 'choose').trim().toLowerCase(), count: count >= 1 ? count : 0, items: items, fixed: fixed };
    });
    var minutes = parseFloat(o.minutes);
    var plan = { blocks: blocks };
    if (minutes > 0) plan.minutes = Math.round(minutes);
    return plan;
  }

  function planSize(plan) { return plan.blocks.reduce(function (s, b) { return s + b.count; }, 0); }

  /**
   * Готовність плану (§ 9.4): для кожного блоку допущених слів набору, які приймає жанр, досить для count.
   * wordOf(id) → слово або null; admitted(w) → чи допущене.
   */
  function readiness(plan, wordOf, admitted) {
    var problems = [], have = 0, need = 0;
    plan.blocks.forEach(function (b) {
      var d = REG[b.genre];
      need += b.count;
      if (!d) { problems.push('Невідомий жанр «' + b.genre + '»'); return; }
      if (!d.graded) { problems.push('Жанр «' + d.title + '» не для контрольної'); return; }
      var ok = b.items.map(wordOf).filter(function (w) { return w && admitted(w) && accepts(b.genre, w); }).length;
      have += Math.min(ok, b.count);
      if (!b.count) problems.push('Блок «' + d.title + '»: кількість 0');
      else if (ok < b.count) problems.push('Блок «' + d.title + '»: замало перевірених слів: ' + ok + ' із ' + b.count);
    });
    return { ready: !problems.length, problems: problems, have: have, need: need };
  }

  /**
   * Вибірка для будь-якого режиму: закріплені + випадкові з набору, для кожного блоку через build його жанру.
   * opts.rng, opts.share (частка винятків), opts.wordOf (id → слово), opts.admitted (фільтр слів набору).
   * Порядок: блоки йдуть один за одним, усередині блоку — перемішано.
   */
  function assemble(plan, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var share = opts.share != null ? opts.share : 0.3;
    var wordOf = opts.wordOf || function (id) { return P.content.word(id); };
    var admitted = opts.admitted || function () { return true; };
    var used = {}, out = [];
    plan.blocks.forEach(function (b) {
      var d = REG[b.genre];
      if (!d) return;
      var pool = (b.words || b.items.map(wordOf)).filter(function (w) { return w && admitted(w) && accepts(b.genre, w); });
      var fresh = pool.filter(function (w) { return !used[w.id]; });
      if (fresh.length >= Math.min(b.count, pool.length)) pool = fresh;
      var picked;
      if (b.all) picked = shuffle(pool, rng);
      else {
        var fixedIds = {};
        (b.fixed || []).forEach(function (id) { fixedIds[id] = 1; });
        var fixed = pool.filter(function (w) { return fixedIds[w.id]; }).slice(0, b.count);
        var rest = pool.filter(function (w) { return !fixedIds[w.id]; });
        var n = b.count - fixed.length, more;
        if (n <= 0) more = [];
        else if (b.topics && b.topics.length > 1) more = sampleTopics(rest, b.topics, n, share, rng);
        else more = sample(rest, n, share, rng, { preferThree: b.preferThree !== false, first: b.first });
        picked = shuffle(fixed.concat(more), rng);
      }
      var per = d.perQuestion;
      for (var i = 0; i + per <= picked.length; i += per) {
        var items = picked.slice(i, i + per);
        var q = d.build(items, rng);
        q.genre = b.genre;
        items.forEach(function (w) { used[w.id] = 1; });
        out.push(q);
      }
    });
    return out;
  }

  /**
   * Пропозиція контрольної (§ 9.5). goal: { topics, minutes, level: easy|normal|hard, size? };
   * bank — допущені слова (вбудовані, власні й нові кандидати), prefer — id кандидатів, що мають перевагу.
   * Без часу — size (12); з часом — час ÷ seconds жанрів, від 6 до 30.
   */
  var LEVELS = {
    easy: { genres: ['choose'], share: 0.2 },
    normal: { genres: ['choose', 'spot'], share: 0.3 },
    hard: { genres: ['choose', 'spot', 'type'], share: 0.4 }
  };

  function propose(goal, bank, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var lv = LEVELS[goal.level] || LEVELS.normal;
    var topics = goal.topics || [];
    var genres = lv.genres.filter(function (g) { return REG[g] && REG[g].graded; });
    // Жанр-модулі поза рівнями (наприклад, нові) пропонуються на «складніше».
    if (goal.level === 'hard') list({ graded: true }).forEach(function (g) { if (genres.indexOf(g) < 0) genres.push(g); });
    if (opts.genres) genres = opts.genres.filter(function (g) { return REG[g] && REG[g].graded; });
    bank = bank.filter(function (w) { return !topics.length || topics.indexOf(w.topic) >= 0; });
    // Жанри, для яких у банку немає слів, не пропонуються.
    genres = genres.filter(function (g) { return bank.some(function (w) { return accepts(g, w); }); });
    if (!genres.length) genres = ['choose'];
    var avg = genres.reduce(function (s, g) { return s + REG[g].seconds; }, 0) / genres.length;
    var total = goal.size || 12;
    if (goal.minutes > 0) total = Math.max(6, Math.min(30, Math.round(goal.minutes * 60 / avg)));
    total = Math.min(total, bank.length);
    // Перший жанр — основний (половина й залишок), решта — порівну.
    var counts = genres.map(function () { return 0; });
    if (genres.length === 1) counts[0] = total;
    else {
      var restN = Math.floor(total / 2 / (genres.length - 1));
      for (var k = 1; k < genres.length; k++) counts[k] = restN;
      counts[0] = total - restN * (genres.length - 1);
    }
    var prefer = {};
    (opts.prefer || []).forEach(function (id) { prefer[id] = 1; });
    var used = {}, blocks = [];
    genres.forEach(function (g, gi) {
      var count = counts[gi];
      if (!count) return;
      var pool = bank.filter(function (w) { return accepts(g, w); });
      var free = pool.filter(function (w) { return !used[w.id]; });
      if (free.length >= count) pool = free;
      // Набір блоку — до 3 × count кандидатів: нові слова з тексту чи ШІ — перевага, далі — за складністю.
      var cap = Math.min(pool.length, 3 * count);
      var preferred = shuffle(pool.filter(function (w) { return prefer[w.id]; }), rng);
      var others = pool.filter(function (w) { return !prefer[w.id]; });
      var pick = preferred.slice(0, cap);
      var left = cap - pick.length;
      if (left > 0) {
        pick = pick.concat(topics.length > 1 ? sampleTopics(others, topics, left, lv.share, rng)
          : sample(others, left, lv.share, rng, { preferThree: true }));
      }
      pick.forEach(function (w) { used[w.id] = 1; });
      count = Math.min(count, pick.length);
      if (count) blocks.push({ genre: g, count: count, items: pick.map(function (w) { return w.id; }), fixed: [] });
    });
    var plan = { blocks: blocks };
    if (goal.minutes > 0) plan.minutes = Math.round(goal.minutes);
    return plan;
  }

  /** Тривалість плану в хвилинах (для перегляду: «≈ 8 хв»). */
  function minutesOf(plan) {
    var s = plan.blocks.reduce(function (acc, b) { return acc + b.count * (REG[b.genre] ? REG[b.genre].seconds : 30); }, 0);
    return Math.max(1, Math.round(s / 60));
  }

  /** Поле «Слова» Форми (§ 9.3): жанр, відмінний від choose, — префіксом. */
  function wordKey(q) { return !q.genre || q.genre === 'choose' ? q.id : q.genre + ':' + q.id; }
  /** «spot:w-k3f9» → «w-k3f9». */
  function stripKey(s) { var i = String(s).indexOf(':'); return i >= 0 ? String(s).slice(i + 1) : String(s); }

  register('choose', choose);
  register('spot', spot);
  register('type', type);
  register('speed', speed);

  P.genres = {
    register: register, get: get, list: list, accepts: accepts,
    parsePlan: parsePlan, planSize: planSize, readiness: readiness,
    assemble: assemble, propose: propose, minutesOf: minutesOf, LEVELS: LEVELS,
    wordKey: wordKey, stripKey: stripKey, snap: snap,
    sample: sample, sampleTopics: sampleTopics, shuffle: shuffle
  };
})(window.Pravopys = window.Pravopys || {});
