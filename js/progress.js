/*
 * progress.js — обгортка над localStorage (усе в try/catch) і прогрес учня:
 * зірки, колекція карток, профіль (ім'я/клас), останній результат.
 * Якщо localStorage недоступний (приватний режим), гра працює без збереження.
 */
(function (P) {
  'use strict';

  var PREFIX = 'pravopys.';
  var mem = {}; // запасне сховище в пам'яті на час сесії

  var available = (function () {
    try {
      var k = PREFIX + '__test';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  })();

  function get(key, def) {
    if (!available) return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : def;
    try {
      var raw = window.localStorage.getItem(PREFIX + key);
      return raw == null ? def : JSON.parse(raw);
    } catch (e) {
      return def;
    }
  }

  function set(key, value) {
    if (!available) { mem[key] = value; return false; }
    try {
      window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
      return true;
    } catch (e) {
      mem[key] = value;
      return false;
    }
  }

  function remove(key) {
    delete mem[key];
    if (!available) return;
    try { window.localStorage.removeItem(PREFIX + key); } catch (e) { /* ignore */ }
  }

  P.store = { available: available, get: get, set: set, remove: remove };

  P.progress = {
    stars: function (topicId) {
      var s = get('stars', {}) || {};
      return s[topicId] || 0;
    },
    /** Зберігає найкращий результат (1–3). Повертає true, якщо це новий рекорд. */
    saveStars: function (topicId, n) {
      var s = get('stars', {}) || {};
      if ((s[topicId] || 0) >= n) return false;
      s[topicId] = n;
      set('stars', s);
      return true;
    },
    collection: function () {
      return get('collection', {}) || {};
    },
    hasCard: function (wordId) {
      return !!this.collection()[wordId];
    },
    /** Додає картку винятку. Повертає true, якщо картка нова. */
    addCard: function (wordId) {
      var c = this.collection();
      if (c[wordId]) return false;
      c[wordId] = Date.now();
      set('collection', c);
      return true;
    },
    profile: function () {
      return get('profile', { name: '', className: '' }) || { name: '', className: '' };
    },
    saveProfile: function (p) {
      set('profile', { name: p.name || '', className: p.className || '' });
    },
    lastResult: function () {
      return get('lastResult', null);
    },
    saveLastResult: function (r) {
      set('lastResult', r);
    }
  };
})(window.Pravopys = window.Pravopys || {});
