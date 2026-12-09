/*
 * app.js — спільні UI-помічники, hash-роутинг, головна, ініціалізація.
 * Маршрути: #/  #/c/:workspace?k=5-А&t=<id контрольної>  #/topic/:id  #/play/:mode/:topic[/:genre]
 *           #/test/:id  #/result  #/collection  #/teacher
 */
(function (P) {
  'use strict';

  var esc = P.util.esc;
  var APOS = P.util.APOS, NOTHING = P.util.NOTHING;

  /* ---------- ілюстрації ---------- */

  // Клітинки спрайта img/topics.svg (по 120×120, у ряд). Назва → індекс.
  var SPRITE = {
    'apostrophe': 0,
    'rule-apostrophe-labial': 1,
    'rule-apostrophe-r': 2,
    'rule-apostrophe-prefix': 3,
    'rule-apostrophe-no-cluster': 4,
    'rule-apostrophe-no-soft-r': 4,
    'soft-sign': 5,
    'simplification': 6,
    'doubling': 7
  };
  var SPRITE_CELLS = 8;

  /** Генерований геометричний патерн у кольорі теми (для тем без власної ілюстрації). */
  function pattern(seedId, hex) {
    var h = P.util.hash53(String(seedId));
    var kind = h % 3, rot = (h >> 3) % 4 * 15, out = [];
    var ink = '#202321', milk = '#F8F7F2';
    out.push('<svg class="illus-svg" viewBox="0 0 120 120" aria-hidden="true" focusable="false">');
    out.push('<circle cx="60" cy="60" r="44" fill="' + milk + '" stroke="' + ink + '" stroke-width="2"/>');
    if (kind === 0) { // смуги
      out.push('<g transform="rotate(' + (rot - 20) + ' 60 60)">');
      for (var i = 0; i < 3; i++) out.push('<rect x="30" y="' + (34 + i * 20) + '" width="60" height="10" rx="2" fill="' + (i === 1 ? ink : hex) + '" stroke="' + ink + '" stroke-width="2"/>');
      out.push('</g>');
    } else if (kind === 1) { // кола
      out.push('<circle cx="46" cy="52" r="18" fill="' + hex + '" stroke="' + ink + '" stroke-width="2"/>');
      out.push('<circle cx="74" cy="70" r="14" fill="' + milk + '" stroke="' + ink + '" stroke-width="2"/>');
      out.push('<circle cx="74" cy="70" r="5" fill="' + ink + '"/>');
    } else { // трикутники
      out.push('<g transform="rotate(' + rot + ' 60 60)">');
      out.push('<polygon points="60,24 92,82 28,82" fill="' + hex + '" stroke="' + ink + '" stroke-width="2"/>');
      out.push('<polygon points="60,58 72,80 48,80" fill="' + milk + '" stroke="' + ink + '" stroke-width="2"/>');
      out.push('</g>');
    }
    out.push('<rect x="88" y="14" width="16" height="16" rx="3" fill="' + ink + '" transform="rotate(' + rot + ' 96 22)"/>');
    out.push('</svg>');
    return out.join('');
  }

  function illus(spriteId, seedId, hex, cls) {
    cls = 'illus' + (cls ? ' ' + cls : '');
    if (spriteId && Object.prototype.hasOwnProperty.call(SPRITE, spriteId)) {
      var pos = SPRITE[spriteId] / (SPRITE_CELLS - 1) * 100;
      return '<span class="' + cls + ' illus-sprite" aria-hidden="true" style="background-size:' +
        (SPRITE_CELLS * 100) + '% 100%;background-position:' + pos + '% 0"></span>';
    }
    return '<span class="' + cls + '" aria-hidden="true">' + pattern(seedId || spriteId || 'x', hex || '#2457E6') + '</span>';
  }

  function topicIllus(topic, cls) { return illus(topic.illustration, topic.id, topic.hex, cls); }

  /* ---------- типографіка слова ---------- */

  /** Повне слово з виділеною орфограмою (вставлена літера або «стик» без неї). */
  function wordFull(w) {
    var i = w.display.indexOf('_');
    var before = w.display.slice(0, i), after = w.display.slice(i + 1);
    if (w.answer !== NOTHING) {
      return esc(before) + '<mark class="ortho">' + esc(w.answer) + '</mark>' + esc(after);
    }
    var a = before.slice(0, -1), b = before.slice(-1), c = after.slice(0, 1), d = after.slice(1);
    return esc(a) + '<mark class="ortho ortho-join">' + esc(b) + esc(c) + '</mark>' + esc(d);
  }

  /** Приклад з довідника: виділяємо апостроф або пару «приголосний + я/ю/є/ї». */
  function highlightExample(s) {
    var i = s.indexOf(APOS);
    if (i >= 0) return esc(s.slice(0, i)) + '<mark class="ortho">' + APOS + '</mark>' + esc(s.slice(i + 1));
    var m = /[бпвмфр][яюєї]/i.exec(s);
    if (m) return esc(s.slice(0, m.index)) + '<mark class="ortho ortho-join">' + esc(m[0]) + '</mark>' + esc(s.slice(m.index + 2));
    return esc(s);
  }

  function optionLabel(o) { return o === NOTHING ? 'нічого' : o; }
  function optionAria(o) { return o === NOTHING ? 'нічого не писати' : o === APOS ? 'апостроф' : 'літера ' + o; }

  function starsHtml(n, total) {
    total = total || 3;
    var s = '';
    for (var i = 0; i < total; i++) s += i < n ? '★' : '☆';
    return '<span class="chip chip-stars" aria-label="' + n + ' з ' + total + ' зірок">' + s + '</span>';
  }

  function paraBadge(p) {
    var url = P.content.cfg().pravopysPdfUrl;
    if (!p) return '';
    return url
      ? '<a class="chip chip-para" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="' + esc(p) + ' Українського правопису (PDF)">' + esc(p) + '</a>'
      : '<span class="chip chip-para">' + esc(p) + '</span>';
  }

  function topicStyle(t) { return '--tc:' + t.hex + ';--on:' + t.on; }

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    return d.toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Українська множина: plural(5, 'слово', 'слова', 'слів'). */
  function plural(n, one, few, many) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  var reduceMotion = function () {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  P.ui = {
    illus: illus, topicIllus: topicIllus,
    hasSprite: function (id) { return Object.prototype.hasOwnProperty.call(SPRITE, id); }, pattern: pattern, wordFull: wordFull,
    highlightExample: highlightExample, optionLabel: optionLabel, optionAria: optionAria,
    starsHtml: starsHtml, paraBadge: paraBadge, topicStyle: topicStyle, fmtTime: fmtTime,
    reduceMotion: reduceMotion, plural: plural
  };

  /* ---------- екрани ---------- */

  var app = document.getElementById('app');
  var current = { name: '', parts: [] };

  function setScreen(name, html, keepScroll) {
    app.className = 'app screen-' + name;
    app.innerHTML = html;
    document.body.setAttribute('data-screen', name);
    if (!keepScroll) window.scrollTo(0, 0);
  }

  function classBadge() {
    var ws = P.content.workspace();
    if (!ws) return '';
    var label = ws.className || 'Мій клас';
    return '<details class="class-pick"><summary class="chip chip-class" aria-label="Клас: ' + esc(label) + '">' +
      esc(label) + ' <span aria-hidden="true">▾</span></summary>' +
      '<div class="class-pop card"><p>Телефон памʼятає клас' + (ws.className ? ' <b>' + esc(ws.className) + '</b>' : '') +
      ': результати контрольних ідуть твоєму вчителю.</p><p class="hint">Щоб змінити клас, відкрий нове посилання від учителя.</p>' +
      '<button class="btn btn-milk" type="button" id="forget-class">Забути клас</button></div></details>';
  }

  function renderHome(soft) {
    var topics = P.content.topics();
    var tiles = topics.map(function (t) {
      var ex = P.content.rulesOf(t.id).reduce(function (acc, r) { return acc.concat(r.examples); }, []).slice(0, 2);
      return '<a class="tile" href="#/topic/' + encodeURIComponent(t.id) + '" style="' + topicStyle(t) + '">' +
        topicIllus(t, 'tile-illus') +
        '<span class="tile-body"><span class="tile-title">' + esc(t.title) + '</span>' +
        (ex.length ? '<span class="tile-sub">' + esc(ex.join(', ')) + '</span>' : '') + '</span>' +
        starsHtml(P.progress.stars(t.id)) + '</a>';
    }).join('');
    if (!tiles) {
      tiles = '<div class="card notice"><p>Теми не знайдено. Оновіть сторінку.</p></div>';
    }
    var weak = P.progress.weak();
    var weakN = P.content.state.data.words.filter(function (w) { return weak[w.id]; }).length;
    var onboarding = P.progress.onboarded() ? '' :
      '<section class="card onboard" id="onboard" aria-label="Як грати"><h2>Як грати</h2><ol class="onboard-steps">' +
      '<li><b>Обери тему</b></li><li><b>Прочитай правило</b></li><li><b>Тренуйся</b> — без оцінки</li>' +
      '<li><b>Пиши контрольну</b> — оцінка вчителю</li></ol>' +
      '<button class="btn btn-primary" type="button" id="onboard-ok">Зрозуміло</button></section>';
    P.game.sweep();
    var aq = P.game.activeQuiz();
    var resume = aq ? '<a class="card resume" href="' + P.game.quizHref(aq) + '"><b>Продовжити контрольну</b>' +
      '<small>' + esc(aq.title) + ' · ' + aq.answers.length + ' з ' + aq.words.length + '</small></a>' : '';
    setScreen('home',
      '<header class="home-head"><div class="home-top"><h1 class="logo">Правопис<span class="logo-dash">-</span>гра</h1>' +
      classBadge() + '</div>' +
      '<p class="lead">Тренажер з орфографії · 5 клас</p></header>' +
      resume + onboarding +
      '<section class="tiles" aria-label="Теми">' + tiles + '</section>' +
      '<nav class="home-actions" aria-label="Інше">' +
      '<a class="btn btn-milk" href="#/collection">Колекція</a></nav>' +
      (weakN ? '<p class="fix-link"><a href="#/play/fix/all">Виправ помилки: ' + weakN + ' ' +
        plural(weakN, 'слово', 'слова', 'слів') + ' →</a></p>' : '') +
      '<p class="teacher-link"><a href="#/teacher">Для вчителя →</a></p>' +
      '<footer class="foot">Правила — «Український правопис» 2019 · контент v' + esc(P.content.version()) + '</footer>', soft);
    var ok = document.getElementById('onboard-ok');
    if (ok) ok.addEventListener('click', function () {
      P.progress.setOnboarded();
      var box = document.getElementById('onboard');
      if (box) box.parentNode.removeChild(box);
    });
    var forget = document.getElementById('forget-class');
    if (forget) forget.addEventListener('click', function () {
      if (P.outbox.pendingCount() && !window.confirm('Є ненадіслані результати. Вони все одно надішлються вчителю. Забути клас?')) return;
      P.content.clearWorkspace();
      renderHome(true);
    });
  }

  /**
   * #/c/:workspace?k=5-А&t=<id> — запам'ятати простір і клас, перейти на головну
   * або одразу в контрольну вчителя (ТЗ § 5.2).
   */
  function openClassLink(id, query) {
    if (!P.content.isWorkspaceId(id)) {
      renderStub('Посилання для учнів', 'Посилання пошкоджене. Попроси в учителя нове або відскануй QR ще раз.');
      return;
    }
    P.content.setWorkspace(id, query.k != null ? query.k : null);
    var t = /^[A-Za-z0-9_-]{1,40}$/.test(query.t || '') ? query.t : '';
    location.replace(t ? '#/test/' + encodeURIComponent(t) : '#/');
    P.content.refresh();
  }

  function renderStub(title, text) {
    setScreen('stub',
      '<header class="bar"><a class="back" href="#/" aria-label="На головну">←</a><h1 class="bar-title">' + esc(title) + '</h1></header>' +
      '<div class="card notice"><p>' + text + '</p></div>' +
      '<p><a class="btn btn-primary" href="#/">На головну</a></p>');
  }

  function parseQuery(q) {
    var out = {};
    String(q || '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('='), k = i < 0 ? kv : kv.slice(0, i), v = i < 0 ? '' : kv.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { out[k] = v; }
    });
    return out;
  }

  function route() {
    var raw = (location.hash || '').replace(/^#\/?/, '');
    var qi = raw.indexOf('?');
    var query = qi < 0 ? {} : parseQuery(raw.slice(qi + 1));
    if (qi >= 0) raw = raw.slice(0, qi);
    var parts = raw.split('/').filter(Boolean).map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
    if (P.game && P.game.stop) P.game.stop();
    var name = parts[0] || '';
    current = { name: name, parts: parts };
    try {
      switch (name) {
        case '': renderHome(); break;
        case 'c': openClassLink(parts[1], query); break;
        case 'topic': P.reference.renderTopic(app, parts[1], setScreen); break;
        case 'play': P.game.start(app, parts[1], parts[2], setScreen, parts[3]); break;
        case 'test': P.game.startTest(app, parts[1], setScreen); break;
        case 'result': P.game.renderResult(app, setScreen); break;
        case 'collection': P.reference.renderCollection(app, setScreen); break;
        case 'teacher': P.teacher.render(app, setScreen); break;
        default:
          location.replace('#/');
      }
    } catch (e) {
      // Ніколи не показуємо порожній екран.
      setScreen('error', '<div class="card notice"><h1>Щось пішло не так</h1><p>' + esc(e && e.message) +
        '</p><p><a class="btn btn-primary" href="#/">На головну</a></p></div>');
      if (window.console) console.error(e);
    }
  }

  /* ---------- банер стану ---------- */

  function renderBanner() {
    var b = document.getElementById('banner');
    if (!b) return;
    var msgs = [];
    if (!P.store.available) msgs.push('Браузер не дає зберігати дані (приватний режим?) — результат не збережеться, зроби скриншот.');
    if (P.content.state.fatal) msgs.push(P.content.state.fatal);
    b.hidden = !msgs.length;
    b.innerHTML = msgs.map(esc).join('<br>');
  }

  /* ---------- старт ---------- */

  function boot() {
    P.content.init();
    // Незавершена контрольна, покинута ≥ 30 хв тому, закривається й надсилається (ТЗ § 7.4.1).
    P.game.sweep();
    renderBanner();
    window.addEventListener('hashchange', route);
    route();

    // Фон: Таблиця контенту (без очікування) і черга результатів.
    P.content.onUpdate(function () {
      renderBanner();
      // Тихо оновлюємо лише головну (і сторінку вчителя), не гру.
      if (current.name === '') renderHome(true);
      // Контрольна вчителя могла щойно завантажитись з Таблиці.
      else if (current.name === 'test' && !P.game.active() && !document.getElementById('start-form')) route();
      else if (current.name === 'teacher') P.teacher.render(app, setScreen, true);
      // Дані класу (лист settings) могли щойно зʼявитись — надсилаємо чергу.
      if (P.outbox.pendingCount()) P.outbox.flush();
    });
    setTimeout(function () {
      P.content.refresh();
      P.outbox.flush();
    }, 50);
    window.addEventListener('online', function () {
      P.outbox.flush();
      if (P.content.state.sheet.status === 'error') P.content.refresh();
    });
  }

  P.app = { route: route, renderHome: renderHome, setScreen: setScreen, current: function () { return current; } };
  boot();
})(window.Pravopys = window.Pravopys || {});
