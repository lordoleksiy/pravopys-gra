/*
 * classimport.js — імпорт списку класу (ТЗ § 9.10): текст, .xlsx, .docx, .csv, .txt.
 * Список учнів або журнал з оцінками — сайт сам знаходить стовпці з іменами;
 * оцінки, номери й заголовки відкидаються, береться лише порядок учнів.
 * .xlsx і .docx читаються без бібліотек: zip через DecompressionStream('deflate-raw') + DOMParser.
 * Вантажиться лише в кабінеті вчителя.
 */
(function (P) {
  'use strict';

  /* ---------- zip ---------- */

  function u16(b, i) { return b[i] | (b[i + 1] << 8); }
  function u32(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }

  /** { назва: { method, start, size } } з центрального каталогу zip. */
  function zipEntries(b) {
    var e = -1;
    for (var i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (u32(b, i) === 0x06054b50) { e = i; break; }
    }
    if (e < 0) throw new Error('файл пошкоджений або це не .xlsx / .docx');
    var n = u16(b, e + 10), p = u32(b, e + 16), out = {}, dec = new TextDecoder();
    for (var k = 0; k < n && u32(b, p) === 0x02014b50; k++) {
      var method = u16(b, p + 10), size = u32(b, p + 20), nameLen = u16(b, p + 28), extra = u16(b, p + 30), comment = u16(b, p + 32);
      var local = u32(b, p + 42), name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
      out[name] = { method: method, start: local + 30 + u16(b, local + 26) + u16(b, local + 28), size: size };
      p += 46 + nameLen + extra + comment;
    }
    return out;
  }

  function unzipText(b, entries, name) {
    var e = entries[name];
    if (!e) return Promise.resolve(null);
    var data = b.subarray(e.start, e.start + e.size);
    if (e.method === 0) return Promise.resolve(new TextDecoder().decode(data));
    if (e.method !== 8) return Promise.reject(new Error('непідтримане стиснення zip'));
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('браузер застарий для читання файлів — скопіюйте список і вставте текстом'));
    }
    var stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  }

  function xml(text) { return new DOMParser().parseFromString(text, 'application/xml'); }
  function tags(node, name) { return Array.prototype.slice.call(node.getElementsByTagNameNS('*', name)); }
  function textOf(node, name) { return tags(node, name).map(function (t) { return t.textContent; }).join(''); }

  /* ---------- .xlsx: перший аркуш ---------- */

  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(ref || ''), n = 0;
    if (!m) return -1;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + m[1].charCodeAt(i) - 64;
    return n - 1;
  }

  function readXlsx(b) {
    var z = zipEntries(b);
    return Promise.all([unzipText(b, z, 'xl/workbook.xml'), unzipText(b, z, 'xl/_rels/workbook.xml.rels'),
      unzipText(b, z, 'xl/sharedStrings.xml')]).then(function (r) {
      var path = 'xl/worksheets/sheet1.xml';
      if (r[0] && r[1]) {
        var first = tags(xml(r[0]), 'sheet')[0];
        var rid = first && (first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
        tags(xml(r[1]), 'Relationship').forEach(function (rel) {
          if (rel.getAttribute('Id') === rid) {
            var t = rel.getAttribute('Target').replace(/^\//, '');
            path = /^xl\//.test(t) ? t : 'xl/' + t;
          }
        });
      }
      var shared = r[2] ? tags(xml(r[2]), 'si').map(function (si) { return textOf(si, 't'); }) : [];
      return unzipText(b, z, path).then(function (sheet) {
        if (!sheet) throw new Error('у файлі немає аркуша');
        return tags(xml(sheet), 'row').map(function (row) {
          var cells = [];
          tags(row, 'c').forEach(function (c, i) {
            var col = colIndex(c.getAttribute('r'));
            if (col < 0) col = i;
            var t = c.getAttribute('t'), v = textOf(c, 'v');
            cells[col] = t === 's' ? (shared[+v] || '') : t === 'inlineStr' ? textOf(c, 't') : v;
          });
          for (var k = 0; k < cells.length; k++) if (cells[k] == null) cells[k] = '';
          return cells;
        });
      });
    });
  }

  /* ---------- .docx: абзаци й таблиці по порядку ---------- */

  function readDocx(b) {
    var z = zipEntries(b);
    return unzipText(b, z, 'word/document.xml').then(function (text) {
      if (!text) throw new Error('це не документ Word');
      var body = tags(xml(text), 'body')[0], rows = [];
      Array.prototype.forEach.call(body ? body.childNodes : [], function (n) {
        if (n.localName === 'p') rows.push([textOf(n, 't')]);
        else if (n.localName === 'tbl') {
          tags(n, 'tr').forEach(function (tr) {
            rows.push(tags(tr, 'tc').map(function (tc) { return textOf(tc, 't'); }));
          });
        }
      });
      return rows;
    });
  }

  /* ---------- текст і .csv ---------- */

  /** UTF-8, а якщо файл з Excel у кодуванні Windows — windows-1251. */
  function decode(b) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1251').decode(b); }
  }

  /** Рядки тексту; комірки — за табуляцією (вставка з Excel / Word) або, для .csv, за «;» чи «,». */
  function fromText(text, csv) {
    var lines = String(text || '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
    var sep = '\t';
    if (csv && !/\t/.test(text)) sep = (text.match(/;/g) || []).length >= (text.match(/,/g) || []).length ? ';' : ',';
    return lines.map(function (l) {
      return l.split(sep).map(function (c) { return c.replace(/^"(.*)"$/, '$1').replace(/""/g, '"'); });
    });
  }

  /** Promise<комірки> з файлу. */
  function readFile(file) {
    var ext = (/\.(\w+)$/.exec(file.name || '') || [])[1];
    ext = ext ? ext.toLowerCase() : '';
    if (ext === 'xls' || ext === 'doc') return Promise.reject(new Error('Старий формат .' + ext + '. Збережіть як .' + ext + 'x або скопіюйте текст.'));
    if (['xlsx', 'docx', 'csv', 'txt'].indexOf(ext) < 0) return Promise.reject(new Error('Потрібен файл .xlsx, .docx, .csv або .txt.'));
    return file.arrayBuffer().then(function (buf) {
      var b = new Uint8Array(buf);
      if (ext === 'xlsx') return readXlsx(b);
      if (ext === 'docx') return readDocx(b);
      return fromText(decode(b), ext === 'csv');
    }).catch(function (e) {
      throw new Error('Не вдалося прочитати файл: ' + (e.message || e));
    });
  }

  /* ---------- імена ---------- */

  // Слова заголовків журналу: рядок з ними — не учень.
  var HEADER_WORDS = {};
  ('прізвище прізвища прізвище імʼя ім піб учень учня учні учнів учениця учениці по батькові список клас класу класі ' +
    'оцінка оцінки оцінок дата предмет тема вчитель журнал семестр мова мови література зп номер').split(' ')
    .forEach(function (w) { HEADER_WORDS[w] = 1; });
  function isHeader(s) {
    return String(s || '').toLowerCase().replace(/['’`]/g, 'ʼ').split(/[^\p{L}ʼ]+/u).some(function (w) { return HEADER_WORDS[w]; }) ||
      /№/.test(s);
  }
  var WORD = /^\p{L}[\p{L}ʼ'’`-]*$/u;

  function clean(s) { return String(s == null ? '' : s).replace(/ /g, ' ').replace(/^\s*\d+\s*[.)]?\s*/, '').replace(/\s+/g, ' ').trim(); }

  /** 0 — не імʼя; 1 — одне слово з великої (прізвище чи імʼя окремо); 2 — «Прізвище Імʼя [По батькові]». */
  function nameKind(s) {
    s = clean(s);
    if (!s || isHeader(s)) return 0;
    var w = s.split(' ');
    if (w.length > 4 || !w.every(function (x) { return WORD.test(x); })) return 0;
    if (w.length >= 2) return 2;
    return w[0].length >= 2 && w[0][0] === w[0][0].toUpperCase() && w[0][0] !== w[0][0].toLowerCase() ? 1 : 0;
  }

  /** Слово всіма малими чи всіма великими — з великої; змішаний регістр (ОʼКонор) лишаємо. */
  function cap(s) {
    return s.split(' ').map(function (w) {
      if (w !== w.toLowerCase() && w !== w.toUpperCase()) return w;
      return w.toLowerCase().replace(/(^|-)(\S)/g, function (m, a, c) { return a + c.toUpperCase(); });
    }).join(' ');
  }

  /** «Прізвище Імʼя» без по батькові, охайно з великої. */
  function tidy(s) {
    var w = clean(s).replace(/['’`]/g, 'ʼ').split(' ');
    return cap(w.slice(0, 2).join(' '));
  }

  /**
   * Учні з комірок: [{ name: 'Прізвище Імʼя', ok }] у порядку журналу.
   * Шукає стовпець з повними іменами, інакше пару сусідніх стовпців «Прізвище | Імʼя».
   * ok = false — рядок не схожий на імʼя (вчитель вирішує сам).
   */
  function extract(rows) {
    rows = (rows || []).filter(function (r) { return r && r.some(function (c) { return clean(c); }); });
    var width = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var full = [], single = [];
    for (var c = 0; c < width; c++) {
      full[c] = 0; single[c] = 0;
      rows.forEach(function (r) { var k = nameKind(r[c]); if (k === 2) full[c]++; if (k === 1) single[c]++; });
    }
    var best = full.indexOf(Math.max.apply(null, full.concat([0])));
    var pair = -1, pairN = 0;
    for (c = 0; c + 1 < width; c++) {
      var n = rows.filter(function (r) { return nameKind(r[c]) === 1 && nameKind(r[c + 1]) === 1; }).length;
      if (n > pairN) { pair = c; pairN = n; }
    }
    var out = [];
    if (pairN > (full[best] || 0)) {
      rows.forEach(function (r) {
        var a = clean(r[pair]), b = clean(r[pair + 1]);
        if (!a && !b) return;
        if (nameKind(a) === 1 && nameKind(b) === 1) out.push({ name: tidy(a + ' ' + b), ok: true });
        else if (!isHeader(a + ' ' + b) && /\p{L}/u.test(a)) out.push({ name: (a + ' ' + b).trim(), ok: false });
      });
      return out;
    }
    if (best < 0 || !full[best]) return out;
    rows.forEach(function (r) {
      var v = clean(r[best]);
      if (!v || isHeader(v) || !/\p{L}/u.test(v)) return;
      var ok = nameKind(v) === 2;
      out.push({ name: ok ? tidy(v) : v, ok: ok });
    });
    return out;
  }

  P.classImport = { readFile: readFile, fromText: fromText, extract: extract, tidy: tidy };
})(window.Pravopys = window.Pravopys || {});
