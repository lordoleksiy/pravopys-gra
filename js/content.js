/*
 * content.js — шари контенту (ТЗ § 8.1) і валідація (ТЗ § 9.3).
 *   1. data/bundled.js        — завжди є, працює з file:// і офлайн
 *   2. localStorage "content" — остання успішно завантажена Таблиця
 *   3. Таблиця робочого простору (gviz CSV) — у фоні, таймаут networkTimeoutMs
 * Робочий простір = ID Таблиці контенту вчителя (з посилання класу #/c/<ID>).
 * Таблиця перекриває вбудовану копію за id. Невалідні рядки пропускаються
 * й потрапляють у звіт вкладки «Контент» кабінету. Лист settings дає адресу
 * Форми результатів і номери полів entry.N (ТЗ § 9.1).
 */
(function (P) {
  'use strict';

  var APOS = 'ʼ';      // ʼ
  var NOTHING = '—';        // «нічого» у options/answer
  var KINDS = ['topics', 'rules', 'words'];
  var WS_RE = /^[A-Za-z0-9_-]{20,100}$/;

  var PALETTE = {
    blue:   { hex: '#2457E6', on: '#FFFFFF' },
    green:  { hex: '#13924A', on: '#FFFFFF' },
    orange: { hex: '#E8650A', on: '#202321' },
    violet: { hex: '#7A3BE0', on: '#FFFFFF' },
    red:    { hex: '#D93A3A', on: '#FFFFFF' },
    teal:   { hex: '#0F8C8C', on: '#FFFFFF' }
  };
  var PALETTE_NAMES = Object.keys(PALETTE);

  var FIELDS = {
    topics: ['id', 'title', 'color', 'illustration', 'order', 'paragraphs'],
    rules: ['id', 'topic', 'title', 'text', 'examples', 'paragraph'],
    words: ['id', 'topic', 'display', 'options', 'answer', 'full', 'ruleId', 'paragraph',
      'isException', 'explanation', 'image', 'imageCredit', 'verified', 'verifiedBy']
  };
  // Поля, у яких апостроф не виправляємо (ідентифікатори й адреси).
  var NO_APOS_FIX = { id: 1, topic: 1, ruleId: 1, color: 1, illustration: 1, image: 1, order: 1 };

  /* ---------- утиліти ---------- */

  /** cyrb53 — швидкий 53-бітний хеш рядка. */
  function hash53(str, seed) {
    var h1 = 0xdeadbeef ^ (seed || 0), h2 = 0x41c6ce57 ^ (seed || 0);
    for (var i = 0, ch; i < str.length; i++) {
      ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isUrl(u) {
    return typeof u === 'string' && /^https:\/\/\S+$/.test(u) && u.indexOf('<') < 0;
  }

  function posInt(v, def) {
    var n = parseInt(v, 10);
    return n > 0 ? n : def;
  }

  function parseBool(v) {
    if (v === true) return true;
    var s = String(v == null ? '' : v).trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'так' || s === 'істина' || s === 'истина' || s === 'yes';
  }

  var EMOJI_RE = (function () {
    try { return new RegExp('^(?:\\p{Extended_Pictographic}|\\p{Emoji_Component}|\\uFE0F|\\u200D)+$', 'u'); }
    catch (e) { return /^[\uD800-\uDBFF][\uDC00-\uDFFF](?:️)?$/; }
  })();

  P.util = { hash53: hash53, esc: esc, isUrl: isUrl, APOS: APOS, NOTHING: NOTHING };

  /* ---------- налаштування ---------- */

  function cfg() {
    var c = P.config || {};
    return {
      quizSize: posInt(c.quizSize, 12),
      trainingSize: posInt(c.trainingSize, 10),
      allowUnverifiedInGraded: c.allowUnverifiedInGraded === true,
      networkTimeoutMs: posInt(c.networkTimeoutMs, 5000),
      exceptionShare: typeof c.exceptionShare === 'number' ? c.exceptionShare : 0.3,
      googleClientId: typeof c.googleClientId === 'string' ? c.googleClientId.trim() : '',
      pravopysPdfUrl: isUrl(c.pravopysPdfUrl) ? c.pravopysPdfUrl : ''
    };
  }

  /* ---------- робочий простір (ТЗ § 7.3) ---------- */

  /** { id, className } або null. Зберігається в localStorage «workspace». */
  function workspace() {
    var w = P.store ? P.store.get('workspace', null) : null;
    return w && WS_RE.test(w.id || '') ? { id: w.id, className: String(w.className || '') } : null;
  }

  function sheetConfigured() { return !!workspace(); }

  function gvizUrl(id, sheet) {
    return 'https://docs.google.com/spreadsheets/d/' + encodeURIComponent(id) +
      '/gviz/tq?tqx=out:csv&headers=1&sheet=' + encodeURIComponent(sheet);
  }

  /* ---------- CSV ---------- */

  function parseCSV(text) {
    var rows = [], row = [], field = '', inQ = false, c;
    text = String(text || '').replace(/^﻿/, '');
    for (var i = 0; i < text.length; i++) {
      c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
        } else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return trimEmpty(rows);
  }

  /** gviz повертає всю ширину листа: відкидаємо порожні хвостові стовпці й рядки. */
  function trimEmpty(rows) {
    var width = 0;
    rows.forEach(function (r) {
      for (var i = r.length - 1; i >= 0; i--) if (String(r[i]).trim() !== '') { width = Math.max(width, i + 1); break; }
    });
    rows = rows.map(function (r) { return r.slice(0, width); });
    while (rows.length && rows[rows.length - 1].every(function (c) { return String(c).trim() === ''; })) rows.pop();
    return rows;
  }

  /** Лист settings (key | value) → об'єкт. */
  function parseSettings(rows) {
    var s = {};
    rows.forEach(function (r, i) {
      var k = String(r[0] || '').trim();
      if (!k || (i === 0 && k.toLowerCase() === 'key')) return;
      s[k] = String(r[1] || '').trim();
    });
    return s;
  }

  /** Налаштування Форми з settings: { action, fields: {name: 'entry.N', …} } або null. */
  function formFromSettings(s) {
    if (!s || !isUrl(s.formResponse) || !/\/formResponse$/.test(s.formResponse)) return null;
    var fields = {}, n = 0;
    Object.keys(s).forEach(function (k) {
      var m = /^entry\.(\w+)$/.exec(k);
      if (m && /^entry\.\d+$/.test(s[k])) { fields[m[1]] = s[k]; n++; }
    });
    return n ? { action: s.formResponse, fields: fields } : null;
  }

  /** Рядки CSV → об'єкти за заголовками; __row — номер рядка в Таблиці (заголовок = 1). */
  function toObjects(rows, kind) {
    if (!rows.length) return [];
    var header = rows[0].map(function (h) { return String(h).trim().toLowerCase(); });
    var idx = {};
    FIELDS[kind].forEach(function (f) { idx[f] = header.indexOf(f.toLowerCase()); });
    var out = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r.some(function (v) { return String(v).trim() !== ''; })) continue;
      var o = { __row: i + 1 };
      FIELDS[kind].forEach(function (f) { o[f] = idx[f] >= 0 ? (r[idx[f]] || '') : ''; });
      out.push(o);
    }
    return out;
  }

  /* ---------- збирання й валідація ---------- */

  function originLabel(o) {
    return o.src === 'sheet' ? o.kind + ', рядок ' + o.row : 'вбудована копія, ' + o.kind + ' №' + o.row;
  }

  function build(bundled, sheet) {
    bundled = bundled || {};
    var errors = [], warnings = [];
    function err(origin, msg) { errors.push({ where: originLabel(origin), msg: msg, src: origin.src }); }
    function warn(origin, msg) { warnings.push({ where: originLabel(origin), msg: msg, src: origin.src }); }

    function normalize(raw, kind, origin) {
      var r = { __origin: origin };
      FIELDS[kind].forEach(function (f) {
        var v = raw[f];
        if (typeof v === 'boolean') { r[f] = v; return; }
        v = v == null ? '' : String(v).trim();
        if (!NO_APOS_FIX[f] && /['’]/.test(v)) {
          v = v.replace(/['’]/g, APOS);
          warn(origin, 'поле ' + f + ': апостроф \' або ’ замінено на ʼ (U+02BC)');
        }
        r[f] = v;
      });
      return r;
    }

    var merged = {};
    KINDS.forEach(function (kind) {
      var map = {}, order = [];
      function add(raw, origin) {
        var r = normalize(raw || {}, kind, origin);
        if (!r.id) { err(origin, 'немає id — рядок пропущено'); return; }
        var prev = map[r.id];
        if (prev && prev.__origin.src === origin.src) {
          err(origin, 'id «' + r.id + '» повторюється (вже є: ' + originLabel(prev.__origin) + ') — рядок пропущено');
          return;
        }
        if (!prev) order.push(r.id);
        map[r.id] = r; // Таблиця перекриває вбудовану копію
      }
      (bundled[kind] || []).forEach(function (raw, i) { add(raw, { src: 'bundled', kind: kind, row: i + 1 }); });
      if (sheet) (sheet[kind] || []).forEach(function (raw, i) {
        add(raw, { src: 'sheet', kind: kind, row: raw.__row || i + 2 });
      });
      merged[kind] = order.map(function (id) { return map[id]; });
    });

    // topics
    var topics = [], topicsById = {};
    merged.topics.forEach(function (t) {
      var o = t.__origin;
      if (!t.title) { err(o, 'немає title — тему пропущено'); return; }
      var color = String(t.color || '').toLowerCase();
      if (!PALETTE[color]) {
        var fallback = PALETTE_NAMES[hash53(t.id) % PALETTE_NAMES.length];
        warn(o, 'color «' + t.color + '» не з палітри (' + PALETTE_NAMES.join(', ') + ') — взято ' + fallback);
        color = fallback;
      }
      var order = parseFloat(t.order);
      var topic = {
        id: t.id, title: t.title, color: color, hex: PALETTE[color].hex, on: PALETTE[color].on,
        illustration: t.illustration || '', order: isFinite(order) ? order : 999,
        paragraphs: t.paragraphs || '', where: originLabel(o)
      };
      topics.push(topic);
      topicsById[topic.id] = topic;
    });
    topics.sort(function (a, b) { return a.order - b.order || a.title.localeCompare(b.title, 'uk'); });

    // rules
    var rules = [], rulesById = {};
    merged.rules.forEach(function (r) {
      var o = r.__origin, bad = [];
      if (!topicsById[r.topic]) bad.push('topic «' + r.topic + '» немає в topics');
      if (!r.title) bad.push('немає title');
      if (!r.text) bad.push('немає text');
      if (!r.paragraph) bad.push('немає paragraph');
      if (bad.length) { err(o, bad.join('; ') + ' — правило пропущено'); return; }
      var rule = {
        id: r.id, topic: r.topic, title: r.title, text: r.text, paragraph: r.paragraph,
        examples: String(r.examples || '').split(';').map(function (s) { return s.trim(); }).filter(Boolean),
        where: originLabel(o)
      };
      rules.push(rule);
      rulesById[rule.id] = rule;
    });

    // words
    var words = [];
    merged.words.forEach(function (w) {
      var o = w.__origin, bad = [];
      if (!topicsById[w.topic]) bad.push('topic «' + w.topic + '» немає в topics');
      if (w.ruleId && !rulesById[w.ruleId]) bad.push('ruleId «' + w.ruleId + '» немає в rules');
      var gaps = (String(w.display).match(/_/g) || []).length;
      if (gaps !== 1) bad.push('у display має бути рівно один «_» (зараз ' + gaps + ')');
      var opts = String(w.options || '').split('|').map(function (s) {
        s = s.trim();
        return (s === '-' || s === '–') ? NOTHING : s;
      }).filter(function (s) { return s !== ''; });
      var answer = (w.answer === '-' || w.answer === '–') ? NOTHING : w.answer;
      if (opts.length < 2 || opts.length > 3) bad.push('options: потрібно 2–3 варіанти через «|»');
      if (!answer) bad.push('немає answer');
      else if (opts.indexOf(answer) < 0) bad.push('answer «' + answer + '» немає в options');
      else if (gaps === 1 && w.display.replace('_', answer === NOTHING ? '' : answer) !== w.full) {
        bad.push('display з підставленою answer («' + w.display.replace('_', answer === NOTHING ? '' : answer) +
          '») ≠ full («' + w.full + '»)');
      }
      if (!w.paragraph) bad.push('немає paragraph');
      if (!w.explanation) bad.push('немає explanation');
      if (bad.length) { err(o, bad.join('; ') + ' — слово пропущено'); return; }

      if (!w.ruleId) warn(o, 'немає ruleId');
      else if (rulesById[w.ruleId].topic !== w.topic) warn(o, 'ruleId «' + w.ruleId + '» з іншої теми');

      var image = w.image || '', credit = w.imageCredit || '';
      if (image) {
        if (/^https:\/\/upload\.wikimedia\.org\//.test(image)) {
          if (!credit) { warn(o, 'image з Wikimedia без imageCredit — картинку не показуємо'); image = ''; }
        } else if (!EMOJI_RE.test(image)) {
          warn(o, 'image має бути емодзі або https://upload.wikimedia.org/… — картинку не показуємо');
          image = '';
        }
      }

      words.push({
        id: w.id, topic: w.topic, display: w.display, options: opts, answer: answer, full: w.full,
        ruleId: w.ruleId, paragraph: w.paragraph, isException: parseBool(w.isException),
        explanation: w.explanation, image: image, imageCredit: credit,
        verified: parseBool(w.verified), verifiedBy: w.verifiedBy || '', where: originLabel(o)
      });
    });

    // статистика по темах
    var c = cfg();
    var stats = {};
    topics.forEach(function (t) { stats[t.id] = { total: 0, verified: 0, exceptions: 0, verifiedExceptions: 0 }; });
    words.forEach(function (w) {
      var s = stats[w.topic];
      s.total++;
      if (w.isException) s.exceptions++;
      if (w.verified) { s.verified++; if (w.isException) s.verifiedExceptions++; }
    });

    // версія контенту — короткий хеш перевірених слів
    var sig = words.filter(function (w) { return w.verified; })
      .map(function (w) { return w.id + ':' + w.full + ':' + w.answer + ':' + w.options.join('/'); })
      .sort().join('|');
    var version = ('000' + (hash53(sig) % 65536).toString(16)).slice(-4);

    return {
      topics: topics, rules: rules, words: words, stats: stats,
      errors: errors, warnings: warnings, version: version, quizSize: c.quizSize
    };
  }

  /* ---------- мережа ---------- */

  function fetchText(url, ms) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch !== 'function') { reject(new Error('fetch недоступний')); return; }
      var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) try { ctrl.abort(); } catch (e) { /* ignore */ }
        reject(new Error('таймаут ' + Math.round(ms / 1000) + ' с'));
      }, ms);
      fetch(url, { cache: 'no-store', credentials: 'omit', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        })
        .then(function (t) { if (!done) { done = true; clearTimeout(timer); resolve(t); } },
          function (e) {
            if (!done) {
              done = true; clearTimeout(timer);
              reject(new Error(e && e.message ? 'мережа/CORS: ' + e.message : 'мережа недоступна'));
            }
          });
    });
  }

  /* ---------- стан ---------- */

  var EMPTY = { topics: [], rules: [], words: [], stats: {}, errors: [], warnings: [], version: '0000' };
  var state = {
    data: EMPTY,
    source: 'none',       // 'bundled' | 'cache' | 'sheet'
    updatedAt: null,
    sheet: { status: 'off', message: '' }, // off | loading | ok | error
    settings: null,       // лист settings Таблиці простору
    fatal: ''
  };
  var listeners = [];

  function notify() {
    listeners.forEach(function (fn) { try { fn(state); } catch (e) { /* ignore */ } });
  }

  function apply(data, source, updatedAt) {
    state.data = data;
    state.source = source;
    state.updatedAt = updatedAt;
  }

  function init() {
    var bundled = P.bundled || { topics: [], rules: [], words: [] };
    var ws = workspace();
    var cache = P.store ? P.store.get('content', null) : null;
    state.settings = null;
    if (ws && cache && cache.ws === ws.id) {
      state.settings = cache.settings || null;
      if (cache.sheet) {
        try {
          var fromCache = build(bundled, cache.sheet);
          if (fromCache.topics.length) { apply(fromCache, 'cache', cache.savedAt || null); return state; }
        } catch (e) { /* зіпсований кеш — ігноруємо */ }
      }
    }
    try {
      apply(build(bundled, null), 'bundled', null);
    } catch (e) {
      state.fatal = 'Вбудовані дані пошкоджені: ' + e.message;
      apply(EMPTY, 'none', null);
    }
    if (!P.bundled) state.fatal = 'Файл data/bundled.js не завантажився.';
    return state;
  }

  var refreshing = null;
  function refresh() {
    if (refreshing) return refreshing;
    var ws = workspace();
    if (!ws) {
      state.sheet = { status: 'off', message: 'клас не підключено — працюємо на вбудованій копії' };
      notify();
      return Promise.resolve(false);
    }
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      // З file:// походження null — Google не віддає CSV (ТЗ § 15, етап 2).
      state.sheet = { status: 'error', message: 'сторінку відкрито з файлу — Таблиця недоступна, працюємо на ' +
        (state.source === 'cache' ? 'кеші' : 'вбудованій копії') };
      notify();
      return Promise.resolve(false);
    }
    var c = cfg(), id = ws.id;
    state.sheet = { status: 'loading', message: 'завантаження…' };
    function load(k) {
      return fetchText(gvizUrl(id, k), c.networkTimeoutMs).then(function (t) {
        if (/^\s*</.test(t)) throw new Error('повернув не CSV (Таблиця не відкрита для читання за посиланням?)');
        return parseCSV(t);
      });
    }
    var settingsP = load('settings').then(parseSettings, function () { return null; });
    var p = Promise.all(KINDS.map(function (k) {
      return load(k).then(function (rows) { return toObjects(rows, k); })
        .catch(function (e) { throw new Error('лист ' + k + ': ' + e.message); });
    })).then(function (lists) {
      return settingsP.then(function (settings) {
        var cur = workspace();
        if (!cur || cur.id !== id) return false; // простір змінився під час завантаження
        var sheet = { topics: lists[0], rules: lists[1], words: lists[2] };
        var data = build(P.bundled, sheet);
        if (!data.topics.length) throw new Error('немає жодної валідної теми');
        var now = Date.now(), formOk = !!formFromSettings(settings);
        if (formOk) state.settings = settings;
        if (P.store) P.store.set('content', { ws: id, sheet: sheet, settings: state.settings, savedAt: now });
        apply(data, 'sheet', now);
        state.sheet = { status: 'ok', message: 'Таблицю завантажено' +
          (formOk ? '' : ' (лист settings порожній або недоступний — результати чекатимуть у черзі)') };
        return true;
      });
    }).catch(function (e) {
      state.sheet = { status: 'error', message: e.message };
      return false;
    }).then(function (ok) {
      if (refreshing === p) refreshing = null;
      notify();
      return ok;
    });
    refreshing = p;
    return p;
  }

  /** Запам'ятовує робочий простір (посилання класу). className — лише якщо передано. */
  function setWorkspace(id, className) {
    if (!WS_RE.test(id || '')) return false;
    var prev = workspace();
    var cls = className != null ? String(className).trim().slice(0, 12) : (prev && prev.id === id ? prev.className : '');
    P.store.set('workspace', { id: id, className: cls, savedAt: Date.now() });
    if (!prev || prev.id !== id) {
      // Інший простір: кеш попереднього не підходить — стартуємо з вбудованої копії.
      P.store.remove('content');
      refreshing = null;
      init();
      notify();
    }
    return true;
  }

  function clearWorkspace() {
    P.store.remove('workspace');
    P.store.remove('content');
    refreshing = null;
    init();
    notify();
  }

  /* ---------- доступ до даних ---------- */

  P.content = {
    PALETTE: PALETTE,
    state: state,
    cfg: cfg,
    sheetConfigured: sheetConfigured,
    workspace: workspace,
    setWorkspace: setWorkspace,
    clearWorkspace: clearWorkspace,
    isWorkspaceId: function (id) { return WS_RE.test(id || ''); },
    gvizUrl: gvizUrl,
    parseSettings: parseSettings,
    formFromSettings: formFromSettings,
    form: function () { return formFromSettings(state.settings); },
    init: init,
    refresh: refresh,
    build: build,
    parseCSV: parseCSV,
    toObjects: toObjects,
    FIELDS: FIELDS,
    onUpdate: function (fn) { listeners.push(fn); },
    topics: function () { return state.data.topics; },
    topic: function (id) {
      return state.data.topics.filter(function (t) { return t.id === id; })[0] || null;
    },
    rule: function (id) {
      return state.data.rules.filter(function (r) { return r.id === id; })[0] || null;
    },
    word: function (id) {
      return state.data.words.filter(function (w) { return w.id === id; })[0] || null;
    },
    rulesOf: function (topicId) {
      return state.data.rules.filter(function (r) { return r.topic === topicId; });
    },
    wordsOf: function (topicId, opts) {
      var verifiedOnly = opts && opts.verifiedOnly;
      return state.data.words.filter(function (w) {
        return w.topic === topicId && (!verifiedOnly || w.verified);
      });
    },
    /** Чи можна запустити контрольну: потрібно ≥ quizSize перевірених слів. */
    canQuiz: function (topicId) {
      var c = cfg();
      var pool = this.wordsOf(topicId, { verifiedOnly: !c.allowUnverifiedInGraded });
      return { ok: pool.length >= c.quizSize, have: pool.length, need: c.quizSize };
    },
    version: function () { return state.data.version; }
  };
})(window.Pravopys = window.Pravopys || {});
