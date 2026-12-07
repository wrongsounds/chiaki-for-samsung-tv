// QR codes drawn on the TV itself, so no address leaves your network to make one.
// Byte mode, error correction level M, versions 1 to 40 (ISO/IEC 18004). ES5, for old TVs too.
(function (root) {
  'use strict';

  var ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
                       26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28];
  var BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16,
                17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49];

  function rawModules(v) {
    var r = (16 * v + 128) * v + 64, n;
    if (v >= 2) {
      n = Math.floor(v / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (v >= 7) { r -= 36; }
    }
    return r;
  }
  function dataCodewords(v) { return Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[v - 1] * BLOCKS[v - 1]; }

  // ---- Reed-Solomon over GF(256), polynomial 0x11D ------------------------
  function mul(x, y) {
    var z = 0, i;
    for (i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z & 0xFF;
  }
  function divisor(degree) {
    var r = [], i, j, rootValue = 1;
    for (i = 0; i < degree - 1; i++) { r.push(0); }
    r.push(1);
    for (i = 0; i < degree; i++) {
      for (j = 0; j < degree; j++) {
        r[j] = mul(r[j], rootValue);
        if (j + 1 < degree) { r[j] ^= r[j + 1]; }
      }
      rootValue = mul(rootValue, 2);
    }
    return r;
  }
  function remainder(data, div) {
    var r = [], i, j, factor;
    for (i = 0; i < div.length; i++) { r.push(0); }
    for (i = 0; i < data.length; i++) {
      factor = data[i] ^ r.shift();
      r.push(0);
      for (j = 0; j < div.length; j++) { r[j] ^= mul(div[j], factor); }
    }
    return r;
  }

  // ---- data ---------------------------------------------------------------
  function codewords(bytes) {
    var v, bits = [], i, data = [], cap, countBits, pad;
    function put(value, len) { var k; for (k = len - 1; k >= 0; k--) { bits.push((value >>> k) & 1); } }
    for (v = 1; v <= 40; v++) {
      countBits = v < 10 ? 8 : 16;
      if (4 + countBits + bytes.length * 8 <= dataCodewords(v) * 8) { break; }
    }
    if (v > 40) { throw new Error('too long for a QR code'); }
    cap = dataCodewords(v) * 8;
    put(4, 4);                                   // byte mode
    put(bytes.length, countBits);
    for (i = 0; i < bytes.length; i++) { put(bytes[i], 8); }
    put(0, Math.min(4, cap - bits.length));      // terminator
    put(0, (8 - bits.length % 8) % 8);
    for (pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) { put(pad, 8); }
    for (i = 0; i < bits.length; i += 8) { data.push(parseInt(bits.slice(i, i + 8).join(''), 2)); }
    return { version: v, data: data };
  }

  // Splits into blocks, adds error correction and interleaves.
  function interleave(v, data) {
    var n = BLOCKS[v - 1], ecc = ECC_PER_BLOCK[v - 1], total = Math.floor(rawModules(v) / 8);
    var shortBlocks = n - total % n, shortLen = Math.floor(total / n);
    var div = divisor(ecc), blocks = [], i, j, k = 0, part, out = [];
    for (i = 0; i < n; i++) {
      part = data.slice(k, k + shortLen - ecc + (i < shortBlocks ? 0 : 1));
      k += part.length;
      blocks.push({ d: part, e: remainder(part, div) });
    }
    for (j = 0; j <= shortLen - ecc; j++) {
      for (i = 0; i < n; i++) { if (j < blocks[i].d.length) { out.push(blocks[i].d[j]); } }
    }
    for (j = 0; j < ecc; j++) {
      for (i = 0; i < n; i++) { out.push(blocks[i].e[j]); }
    }
    return out;
  }

  // ---- matrix -------------------------------------------------------------
  function matrix(text) {
    var utf8 = unescape(encodeURIComponent(text)), bytes = [], i;
    for (i = 0; i < utf8.length; i++) { bytes.push(utf8.charCodeAt(i)); }
    var cw = codewords(bytes), v = cw.version, all = interleave(v, cw.data), size = v * 4 + 17;
    var m = [], fixed = [], x, y;
    for (y = 0; y < size; y++) {
      m.push([]); fixed.push([]);
      for (x = 0; x < size; x++) { m[y].push(0); fixed[y].push(false); }
    }
    function set(px, py, dark) { m[py][px] = dark ? 1 : 0; fixed[py][px] = true; }

    function finder(cx, cy) {
      var dx, dy, d, px, py;
      for (dy = -4; dy <= 4; dy++) {
        for (dx = -4; dx <= 4; dx++) {
          px = cx + dx; py = cy + dy;
          d = Math.max(Math.abs(dx), Math.abs(dy));
          if (px >= 0 && px < size && py >= 0 && py < size) { set(px, py, d !== 2 && d !== 4); }
        }
      }
    }
    for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);

    var pos = [], n, step, p, a, b, dx, dy;
    if (v > 1) {
      n = Math.floor(v / 7) + 2;
      step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
      pos = [6];
      for (p = size - 7; pos.length < n; p -= step) { pos.splice(1, 0, p); }
    }
    for (a = 0; a < pos.length; a++) {
      for (b = 0; b < pos.length; b++) {
        if ((a === 0 && b === 0) || (a === 0 && b === pos.length - 1) || (a === pos.length - 1 && b === 0)) { continue; }
        for (dy = -2; dy <= 2; dy++) {
          for (dx = -2; dx <= 2; dx++) { set(pos[a] + dx, pos[b] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
        }
      }
    }

    function format(mask) {
      var data = mask, rem = data, bits, k;          // level M is 00
      for (k = 0; k < 10; k++) { rem = (rem << 1) ^ ((rem >>> 9) * 0x537); }
      bits = ((data << 10) | rem) ^ 0x5412;
      function bit(q) { return (bits >>> q) & 1; }
      for (k = 0; k <= 5; k++) { set(8, k, bit(k)); }
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (k = 9; k < 15; k++) { set(14 - k, 8, bit(k)); }
      for (k = 0; k < 8; k++) { set(size - 1 - k, 8, bit(k)); }
      for (k = 8; k < 15; k++) { set(8, size - 15 + k, bit(k)); }
      set(8, size - 8, 1);
    }
    format(0);                                        // reserve the area

    if (v >= 7) {
      var rem = v, bits, k;
      for (k = 0; k < 12; k++) { rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25); }
      bits = (v << 12) | rem;
      for (k = 0; k < 18; k++) {
        var dark = (bits >>> k) & 1, c = size - 11 + k % 3, r = Math.floor(k / 3);
        set(c, r, dark); set(r, c, dark);
      }
    }

    // data, in two-module columns going up and down
    var idx = 0, right, vert, j, upward;
    for (right = size - 1; right >= 1; right -= 2) {
      if (right === 6) { right = 5; }
      for (vert = 0; vert < size; vert++) {
        for (j = 0; j < 2; j++) {
          x = right - j;
          upward = ((right + 1) & 2) === 0;
          y = upward ? size - 1 - vert : vert;
          if (!fixed[y][x] && idx < all.length * 8) {
            m[y][x] = (all[idx >>> 3] >>> (7 - (idx & 7))) & 1;
            idx++;
          }
        }
      }
    }

    var MASKS = [
      function (c, r) { return (c + r) % 2 === 0; },
      function (c, r) { return r % 2 === 0; },
      function (c) { return c % 3 === 0; },
      function (c, r) { return (c + r) % 3 === 0; },
      function (c, r) { return (Math.floor(c / 3) + Math.floor(r / 2)) % 2 === 0; },
      function (c, r) { return c * r % 2 + c * r % 3 === 0; },
      function (c, r) { return (c * r % 2 + c * r % 3) % 2 === 0; },
      function (c, r) { return ((c + r) % 2 + c * r % 3) % 2 === 0; }
    ];
    function apply(mask) {
      var px, py;
      for (py = 0; py < size; py++) {
        for (px = 0; px < size; px++) { if (!fixed[py][px] && MASKS[mask](px, py)) { m[py][px] ^= 1; } }
      }
    }
    // Lower is easier to read: long runs, solid 2x2 blocks and an unbalanced picture are penalised.
    function penalty() {
      var score = 0, dark = 0, line, px, py, run, t;
      for (t = 0; t < 2; t++) {
        for (py = 0; py < size; py++) {
          run = 1; line = '';
          for (px = 0; px < size; px++) {
            var cur = t ? m[px][py] : m[py][px];
            line += cur;
            if (px && cur === (t ? m[px - 1][py] : m[py][px - 1])) {
              run++;
              if (run === 5) { score += 3; } else if (run > 5) { score++; }
            } else { run = 1; }
          }
          score += 40 * (line.split('10111010000').length - 1 + line.split('00001011101').length - 1);
        }
      }
      for (py = 0; py < size; py++) {
        for (px = 0; px < size; px++) {
          dark += m[py][px];
          if (px && py && m[py][px] === m[py][px - 1] && m[py][px] === m[py - 1][px] && m[py][px] === m[py - 1][px - 1]) { score += 3; }
        }
      }
      return score + 10 * Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size));
    }
    var best = 0, bestScore = Infinity, s, mk;
    for (mk = 0; mk < 8; mk++) {
      format(mk); apply(mk);
      s = penalty();
      if (s < bestScore) { bestScore = s; best = mk; }
      apply(mk);
    }
    format(best); apply(best);
    return m;
  }

  // A square PNG with the quiet zone included.
  function dataUrl(text, pixels) {
    var m = matrix(text), n = m.length + 8, scale = Math.max(2, Math.ceil((pixels || 390) / n));
    var canvas = document.createElement('canvas'), g, x, y;
    canvas.width = canvas.height = n * scale;
    g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, n * scale, n * scale);
    g.fillStyle = '#000';
    for (y = 0; y < m.length; y++) {
      for (x = 0; x < m.length; x++) { if (m[y][x]) { g.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale); } }
    }
    return canvas.toDataURL('image/png');
  }

  var api = { matrix: matrix, dataUrl: dataUrl };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  root.ChiakiQR = api;
})(this);
