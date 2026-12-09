/*
 * grade.js — оцінка 1–12 з поправкою на вгадування (ТЗ § 6), код перевірки (ТЗ § 7), черга outbox
 * і фонове надсилання у Google Форму (POST no-cors).
 */
(function (P) {
  'use strict';

  var LEVELS = [
    { min: 1, max: 3, name: 'Початковий', msg: 'Повтори правила в довіднику' },
    { min: 4, max: 6, name: 'Середній', msg: 'Непогано! Подивись винятки' },
    { min: 7, max: 9, name: 'Достатній', msg: 'Добре! Ще трохи — і високий рівень' },
    { min: 10, max: 12, name: 'Високий', msg: 'Чудово!' }
  ];

  /**
   * g — середня ймовірність вгадати (ТЗ § 6) по питаннях контрольної; ймовірність для питання дає
   * його жанр (P.genres): «Обери правильно» — 1 / кількість варіантів, «Знайди помилку» — 1/3, «Впиши літеру» — 0.
   * Питання без жанру (записи до 2.6) — жанр defGenre або «Обери правильно».
   */
  function guessRate(questions, defGenre) {
    if (!questions || !questions.length) return 0.5;
    return questions.reduce(function (s, q) {
      var d = P.genres.get(q.genre || defGenre) || P.genres.get('choose');
      return s + d.g(q);
    }, 0) / questions.length;
  }

  /** Частка ймовірності вгадування, яку віднімає оцінка (ТЗ § 6): повна поправка надто сувора. */
  var GUESS_WEIGHT = 0.5;

  /**
   * Оцінка з пом'якшеною поправкою на вгадування (ТЗ § 6), k = GUESS_WEIGHT:
   * max(1, round(12 × (c − k·g·n) / (n − k·g·n))), round — до найближчого, .5 вгору.
   */
  function grade(correct, total, g) {
    if (!total) return 1;
    if (typeof g !== 'number' || !(g >= 0 && g < 1)) g = 0.5;
    var base = GUESS_WEIGHT * g * total;
    var raw = 12 * (correct - base) / (total - base);
    // Округлення з допуском на похибку дробів (наприклад 8.4999999 → 8.5 → 9).
    return Math.max(1, Math.min(12, Math.floor(raw + 0.5 + 1e-9)));
  }

  function level(g) {
    for (var i = 0; i < LEVELS.length; i++) if (g >= LEVELS[i].min && g <= LEVELS[i].max) return LEVELS[i];
    return LEVELS[0];
  }

  /** Зірки тренування: ≥ 90 % — 3, ≥ 60 % — 2, інакше 1. */
  function stars(correct, total) {
    var p = total ? correct / total : 0;
    return p >= 0.9 ? 3 : p >= 0.6 ? 2 : 1;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function today(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  // Апостроф в імені (Марʼяна) учень і вчитель можуть набрати різними символами — зводимо до ʼ.
  function normName(s) { return String(s || '').trim().replace(/\s+/g, ' ').replace(/['’`ʼ]/g, 'ʼ').toLowerCase(); }

  /** 6 символів: hash(ім'я + тема або id контрольної + бали + дата) mod 36^6 (ТЗ § 7.4). */
  function checkCode(o) {
    var s = [normName(o.name), String(o.quiz || o.topic || '').trim().toLowerCase(),
      String(parseInt(o.score, 10)), String(o.date || '').trim()].join('|');
    var n = P.util.hash53(s) % Math.pow(36, 6);
    return ('00000' + n.toString(36).toUpperCase()).slice(-6);
  }

  /* ---------- outbox ---------- */

  var KEEP_SENT = 30;
  var listeners = [];
  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }

  function load() { return P.store.get('outbox', []) || []; }
  function save(list) {
    var sent = list.filter(function (e) { return e.status === 'sent'; });
    if (sent.length > KEEP_SENT) {
      var drop = {};
      sent.slice(0, sent.length - KEEP_SENT).forEach(function (e) { drop[e.id] = 1; });
      list = list.filter(function (e) { return !drop[e.id]; });
    }
    P.store.set('outbox', list);
  }

  /** Форма поточного робочого простору (лист settings) або null. */
  function currentForm() { return P.content.form(); }

  function formConfigured() { return !!currentForm(); }

  function validForm(f) {
    return !!(f && P.util.isUrl(f.action) && /\/formResponse$/.test(f.action) && f.fields && Object.keys(f.fields).length);
  }

  function params(payload, form) {
    var f = form.fields;
    var p = new URLSearchParams();
    Object.keys(f).forEach(function (k) {
      if (f[k] && payload[k] != null && payload[k] !== '') p.append(f[k], String(payload[k]));
    });
    return p;
  }

  function curWs() { return (P.content.workspace() || {}).id || ''; }

  /** Форма простору ws, якщо це поточний простір (інакше її ще треба дочекатись). */
  function formOf(ws) { return !ws || ws === curWs() ? currentForm() : null; }

  /** ws — простір, у якому почато контрольну (за замовчуванням поточний). */
  function enqueue(payload, ws) {
    var list = load();
    ws = ws || curWs();
    var e = {
      id: 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      payload: payload, status: 'pending', createdAt: Date.now(), attempts: 0, lastError: '',
      // Запис пам'ятає свою Форму: якщо учень потім відкриє посилання іншого класу,
      // результат усе одно піде вчителю, для якого його отримано (ТЗ § 5.2).
      form: formOf(ws), ws: ws
    };
    list.push(e);
    save(list);
    notify();
    return e;
  }

  function update(id, patch) {
    var list = load();
    list.forEach(function (e) { if (e.id === id) Object.keys(patch).forEach(function (k) { e[k] = patch[k]; }); });
    save(list);
  }

  function get(id) { return load().filter(function (e) { return e.id === id; })[0] || null; }

  function postNoCors(action, body, ms) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch !== 'function') { reject(new Error('fetch недоступний')); return; }
      var t = setTimeout(function () { reject(new Error('таймаут')); }, ms);
      fetch(action, { method: 'POST', mode: 'no-cors', body: body, credentials: 'omit' })
        .then(function () { clearTimeout(t); resolve(); },
          function (e) { clearTimeout(t); reject(e || new Error('мережа')); });
    });
  }

  var flushing = null, again = false;
  /** Надсилає всі записи «pending». Ніколи не кидає помилку. */
  function flush() {
    // Якщо надсилання вже йде, запис, доданий щойно, у нього не потрапив —
    // після завершення проходимо чергу ще раз.
    if (flushing) { again = true; return flushing; }
    if (navigator.onLine === false) return Promise.resolve({ sent: 0, reason: 'offline' });
    // Запис без Форми (створено, поки settings ще не завантажились) отримує Форму
    // поточного простору, якщо це той самий простір.
    var cur = currentForm(), ws = (P.content.workspace() || {}).id || '';
    var pending = load().filter(function (e) { return e.status === 'pending'; });
    pending.forEach(function (e) {
      if (!validForm(e.form) && cur && (!e.ws || e.ws === ws)) { e.form = cur; e.ws = ws; update(e.id, { form: cur, ws: ws }); }
    });
    pending = pending.filter(function (e) { return validForm(e.form); });
    if (!pending.length) return Promise.resolve({ sent: 0, reason: cur ? '' : 'not-configured' });
    var ms = P.content.cfg().networkTimeoutMs, sent = 0, failed = 0;
    flushing = pending.reduce(function (chain, e) {
      return chain.then(function () {
        return postNoCors(e.form.action, params(e.payload, e.form), ms).then(function () {
          sent++;
          update(e.id, { status: 'sent', sentAt: Date.now() });
        }, function (err) {
          failed++;
          update(e.id, { attempts: (e.attempts || 0) + 1, lastError: String(err && err.message || err) });
        });
      });
    }, Promise.resolve()).then(function () {
      flushing = null;
      notify();
      var res = { sent: sent, failed: failed, reason: failed ? 'error' : '' };
      if (!again) return res;
      again = false;
      return flush().then(function () { return res; });
    });
    return flushing;
  }

  /** Адреса заповненої форми для кнопки «Відкрити форму». */
  function prefillUrl(payload, form) {
    form = validForm(form) ? form : currentForm();
    if (!form) return '';
    var base = form.action.replace(/\/formResponse.*$/, '/viewform');
    return base + '?usp=pp_url&' + params(payload, form).toString();
  }

  /** Надсилання, яке переживає закриття вкладки (pagehide). true — браузер прийняв запит. */
  function beacon(payload, ws) {
    var form = formOf(ws);
    if (!validForm(form) || !navigator.sendBeacon || navigator.onLine === false) return false;
    try { return navigator.sendBeacon(form.action, params(payload, form)); } catch (e) { return false; }
  }

  /** Одне надсилання без черги (тестовий запис кабінету — той самий шлях, що й в учня). */
  function sendNow(payload, form) {
    if (!validForm(form)) return Promise.reject(new Error('немає адреси Форми'));
    return postNoCors(form.action, params(payload, form), P.content.cfg().networkTimeoutMs);
  }

  P.grade = {
    LEVELS: LEVELS,
    grade: grade,
    guessRate: guessRate,
    level: level,
    stars: stars,
    today: today,
    checkCode: checkCode
  };

  P.outbox = {
    list: load,
    get: get,
    enqueue: enqueue,
    flush: flush,
    formConfigured: formConfigured,
    validForm: validForm,
    prefillUrl: prefillUrl,
    sendNow: sendNow,
    beacon: beacon,
    pendingCount: function () { return load().filter(function (e) { return e.status === 'pending'; }).length; },
    onChange: function (fn) { listeners.push(fn); }
  };
})(window.Pravopys = window.Pravopys || {});
