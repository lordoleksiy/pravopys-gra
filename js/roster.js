/*
 * roster.js — список класу (ТЗ § 9.10): відбитки імен і перевірка учня перед контрольною.
 * Повні імена бачить лише вчитель (закрита Таблиця «Класи», google.js); тут — лише
 * відбитки з прихованого листа roster відкритої Таблиці.
 * key = перші 12 символів SHA-256 від «ID Таблиці | клас | нормалізоване імʼя».
 */
(function (P) {
  'use strict';

  var LATIN = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', I: 'І', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х' };
  var PATRONYMIC = /(ович|евич|євич|йович|івна|ївна|овна|евна|ична)$/;

  /** «5-а», «5 А», «5A» → «5А». */
  function normClass(s) {
    return String(s || '').toUpperCase().replace(/[\s\-–—.]/g, '').replace(/[ABCEHIKMOPTX]/g, function (c) { return LATIN[c]; });
  }

  /** Слова імені: нижній регістр, апостроф ʼ, без по батькові. */
  function nameWords(s) {
    var w = String(s || '').toLowerCase().replace(/['’`]/g, 'ʼ').replace(/[^\p{L}ʼ\s-]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (w.length > 2) {
      for (var i = w.length - 1; i > 0; i--) if (PATRONYMIC.test(w[i])) { w.splice(i, 1); break; }
    }
    return w.slice(0, 2);
  }

  /** Порядок «Прізвище Імʼя» / «Імʼя Прізвище» не важливий. */
  function normName(s) { return nameWords(s).sort().join(' '); }

  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }

  /** Promise<key> або Promise<''>, якщо браузер не вміє SHA-256 (тоді перевірка пропускається). */
  function key(wsId, cls, name) {
    var n = normName(name);
    if (!n || !wsId || !(window.crypto && crypto.subtle && window.TextEncoder)) return Promise.resolve('');
    var data = new TextEncoder().encode(wsId + '|' + normClass(cls) + '|' + n);
    return crypto.subtle.digest('SHA-256', data).then(function (b) { return hex(b).slice(0, 12); }, function () { return ''; });
  }

  /* ---------- відбитки для учня ---------- */

  var loading = null, loadedAt = 0;

  /** { ws, rows: [[клас, key]] } з листа roster відкритої Таблиці; null — невідомо (немає мережі й кешу). */
  function load() {
    var ws = P.content.workspace();
    if (!ws) return Promise.resolve({ ws: '', rows: [] });
    if (loading && Date.now() - loadedAt < 60000) return loading;
    loadedAt = Date.now();
    var cache = P.store.get('roster', null);
    var cached = cache && cache.ws === ws.id ? cache : null;
    loading = P.content.fetchText(P.content.gvizUrl(ws.id, 'roster'), P.content.cfg().networkTimeoutMs).then(function (t) {
      if (/^\s*</.test(t)) throw new Error('не CSV');
      var rows = P.content.parseCSV(t);
      var head = (rows[0] || []).map(function (h) { return String(h).trim().toLowerCase(); });
      var c = head.indexOf('classname'), k = head.indexOf('key');
      // Листа немає (gviz віддав інший лист) — списків класів немає.
      var list = c < 0 || k < 0 ? [] : rows.slice(1).map(function (r) { return [normClass(r[c]), String(r[k] || '').trim()]; })
        .filter(function (r) { return r[0] && r[1]; });
      var res = { ws: ws.id, rows: list };
      P.store.set('roster', res);
      return res;
    }).catch(function () {
      loading = null;
      return cached;
    });
    return loading;
  }

  /**
   * Перевірка учня: Promise<{ status, key }>.
   * status: 'none' — для класу немає списку; 'found'; 'missing'; 'unknown' — немає мережі й кешу (P10).
   */
  function check(cls, name) {
    var ws = P.content.workspace();
    if (!ws || !normClass(cls)) return Promise.resolve({ status: 'none', key: '' });
    return Promise.all([load(), key(ws.id, cls, name)]).then(function (r) {
      var data = r[0], k = r[1];
      if (!k) return { status: 'none', key: '' };
      if (!data) return { status: 'unknown', key: k };
      var nc = normClass(cls), has = false, found = false;
      data.rows.forEach(function (x) { if (x[0] === nc) { has = true; if (x[1] === k) found = true; } });
      return { status: !has ? 'none' : found ? 'found' : 'missing', key: has ? k : '' };
    });
  }

  P.roster = { normClass: normClass, normName: normName, nameWords: nameWords, key: key, load: load, check: check };
})(window.Pravopys = window.Pravopys || {});
