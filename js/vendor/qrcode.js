/*
 * qrcode.js — мінімальний генератор QR-кодів (байтовий режим, рівень корекції M),
 * без мережі й залежностей. Алгоритм за Project Nayuki «QR Code generator library»
 * (MIT License, https://www.nayuki.io/page/qr-code-generator-library).
 *
 * Pravopys.qr.svg(text, { size: 280, label: 'QR' }) → рядок <svg>.
 */
(function (P) {
  'use strict';

  // Рівень M, версії 1–40 (індекс = версія).
  var ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
  var NUM_BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25,
    26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];
  var FORMAT_BITS_M = 0;

  function utf8(str) {
    var out = [], s = unescape(encodeURIComponent(str));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function rawModules(ver) {
    var r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var na = Math.floor(ver / 7) + 2;
      r -= (25 * na - 10) * na - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }

  function dataCodewords(ver) { return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * NUM_BLOCKS[ver]; }

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  }

  function rsDivisor(degree) {
    var res = [];
    for (var i = 0; i < degree - 1; i++) res.push(0);
    res.push(1);
    var root = 1;
    for (i = 0; i < degree; i++) {
      for (var j = 0; j < res.length; j++) {
        res[j] = gfMul(res[j], root);
        if (j + 1 < res.length) res[j] ^= res[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return res;
  }

  function rsRemainder(data, div) {
    var res = div.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ res.shift();
      res.push(0);
      div.forEach(function (c, i) { res[i] ^= gfMul(c, factor); });
    });
    return res;
  }

  function encode(text) {
    var bytes = utf8(text);
    var ver, cap, used;
    for (ver = 1; ver <= 40; ver++) {
      cap = dataCodewords(ver) * 8;
      used = 4 + (ver <= 9 ? 8 : 16) + bytes.length * 8;
      if (used <= cap) break;
    }
    if (ver > 40) throw new Error('Текст задовгий для QR');

    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4);
    put(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(function (b) { put(b, 8); });
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = [];
    for (var i = 0; i < bits.length; i += 8) {
      var v = 0;
      for (var k = 0; k < 8; k++) v = (v << 1) | bits[i + k];
      data.push(v);
    }
    return build(ver, data);
  }

  function build(ver, data) {
    var size = ver * 4 + 17;
    var mod = [], fn = [];
    for (var y = 0; y < size; y++) {
      mod.push([]); fn.push([]);
      for (var x = 0; x < size; x++) { mod[y].push(false); fn[y].push(false); }
    }
    function setF(x, y, dark) { mod[y][x] = dark; fn[y][x] = true; }
    function bit(v, i) { return ((v >>> i) & 1) !== 0; }

    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var d = Math.max(Math.abs(dx), Math.abs(dy)), xx = cx + dx, yy = cy + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
      }
    }
    function align(cx, cy) {
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        setF(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    function alignPositions() {
      if (ver === 1) return [];
      var na = Math.floor(ver / 7) + 2;
      var step = Math.floor((ver * 8 + na * 3 + 5) / (na * 4 - 4)) * 2;
      var res = [6];
      for (var pos = size - 7; res.length < na; pos -= step) res.splice(1, 0, pos);
      return res;
    }
    function formatBits(mask) {
      var d = FORMAT_BITS_M << 3 | mask, rem = d;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var b = (d << 10 | rem) ^ 0x5412;
      for (i = 0; i <= 5; i++) setF(8, i, bit(b, i));
      setF(8, 7, bit(b, 6));
      setF(8, 8, bit(b, 7));
      setF(7, 8, bit(b, 8));
      for (i = 9; i < 15; i++) setF(14 - i, 8, bit(b, i));
      for (i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(b, i));
      for (i = 8; i < 15; i++) setF(8, size - 15 + i, bit(b, i));
      setF(8, size - 8, true);
    }
    function versionBits() {
      if (ver < 7) return;
      var rem = ver;
      for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var b = ver << 12 | rem;
      for (i = 0; i < 18; i++) {
        var d = bit(b, i), a = size - 11 + i % 3, c = Math.floor(i / 3);
        setF(a, c, d);
        setF(c, a, d);
      }
    }

    // функціональні зони
    for (var t = 0; t < size; t++) { setF(6, t, t % 2 === 0); setF(t, 6, t % 2 === 0); }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var ap = alignPositions(), na = ap.length;
    for (var ai = 0; ai < na; ai++) for (var aj = 0; aj < na; aj++) {
      if (!((ai === 0 && aj === 0) || (ai === 0 && aj === na - 1) || (ai === na - 1 && aj === 0))) align(ap[ai], ap[aj]);
    }
    formatBits(0);
    versionBits();

    // ECC і перемежування
    var nb = NUM_BLOCKS[ver], eccLen = ECC_PER_BLOCK[ver], raw = Math.floor(rawModules(ver) / 8);
    var nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
    var div = rsDivisor(eccLen), blocks = [];
    for (var bi = 0, kk = 0; bi < nb; bi++) {
      var dat = data.slice(kk, kk + shortLen - eccLen + (bi < nShort ? 0 : 1));
      kk += dat.length;
      var ecc = rsRemainder(dat, div);
      if (bi < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var all = [];
    for (var ci = 0; ci < blocks[0].length; ci++) {
      for (var bj = 0; bj < blocks.length; bj++) {
        if (ci !== shortLen - eccLen || bj >= nShort) all.push(blocks[bj][ci]);
      }
    }

    // розміщення даних
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var xx = right - j, up = ((right + 1) & 2) === 0, yy = up ? size - 1 - vert : vert;
          if (!fn[yy][xx] && idx < all.length * 8) {
            mod[yy][xx] = bit(all[idx >>> 3], 7 - (idx & 7));
            idx++;
          }
        }
      }
    }

    function applyMask(m) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
        var inv;
        switch (m) {
          case 0: inv = (x + y) % 2 === 0; break;
          case 1: inv = y % 2 === 0; break;
          case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break;
          case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inv = x * y % 2 + x * y % 3 === 0; break;
          case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
        }
        if (!fn[y][x] && inv) mod[y][x] = !mod[y][x];
      }
    }

    function penalty() {
      var p = 0, x, y, run, dark = 0;
      function line(get) {
        var s = 0;
        for (var a = 0; a < size; a++) {
          run = 1;
          for (var b = 1; b <= size; b++) {
            if (b < size && get(a, b) === get(a, b - 1)) run++;
            else { if (run >= 5) s += run - 2; run = 1; }
          }
          // шаблон, схожий на шукач: 1011101 з 4 світлими з одного боку
          for (b = 0; b + 6 < size; b++) {
            if (get(a, b) && !get(a, b + 1) && get(a, b + 2) && get(a, b + 3) && get(a, b + 4) && !get(a, b + 5) && get(a, b + 6)) {
              var before = true, after = true;
              for (var k = 1; k <= 4; k++) {
                if (b - k >= 0 && get(a, b - k)) before = false;
                if (b + 6 + k < size && get(a, b + 6 + k)) after = false;
              }
              if (before || after) s += 40;
            }
          }
        }
        return s;
      }
      p += line(function (r, c) { return mod[r][c]; });
      p += line(function (c, r) { return mod[r][c]; });
      for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
        var c0 = mod[y][x];
        if (c0 === mod[y][x + 1] && c0 === mod[y + 1][x] && c0 === mod[y + 1][x + 1]) p += 3;
      }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (mod[y][x]) dark++;
      var total = size * size;
      p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
      return p;
    }

    var best = 0, min = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m);
      formatBits(m);
      var pen = penalty();
      if (pen < min) { min = pen; best = m; }
      applyMask(m);
    }
    applyMask(best);
    formatBits(best);
    return { size: size, modules: mod };
  }

  function svg(text, opts) {
    opts = opts || {};
    var q = encode(text), border = 4, n = q.size + border * 2, path = [];
    for (var y = 0; y < q.size; y++) for (var x = 0; x < q.size; x++) {
      if (q.modules[y][x]) path.push('M' + (x + border) + ',' + (y + border) + 'h1v1h-1z');
    }
    return '<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + n + ' ' + n + '"' +
      (opts.size ? ' width="' + opts.size + '" height="' + opts.size + '"' : '') +
      ' role="img" aria-label="' + String(opts.label || 'QR-код').replace(/"/g, '&quot;') + '" shape-rendering="crispEdges">' +
      '<rect width="100%" height="100%" fill="#FFFFFF"/><path d="' + path.join('') + '" fill="#202321"/></svg>';
  }

  P.qr = { encode: encode, svg: svg };
})(window.Pravopys = window.Pravopys || {});
