/* Small QR code maker (byte mode, error correction L, versions 1 to 20). FMPX_QR.make(string) returns rows of true (dark) / false,
   or null when the text is too long. */
window.FMPX_QR = (function () {
  'use strict';
  var ECC = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28];
  var BLK = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8];
  var EXP = [], LOG = [], x = 1, i;
  for (i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x > 127 ? 0x11d : 0); }
  function mul(a, b) { return a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0; }
  function raw(v) {            // bytes available in this version
    var r = (16 * v + 128) * v + 64;
    if (v > 1) { var a = Math.floor(v / 7) + 2; r -= (25 * a - 10) * a - 55; if (v > 6) { r -= 36; } }
    return r >> 3;
  }
  function rs(data, n) {
    var g = [1], j, k;
    for (j = 0; j < n; j++) { g.push(0); for (k = g.length - 1; k > 0; k--) { g[k] = g[k] ^ mul(g[k - 1], EXP[j]); } }
    var r = data.concat(new Array(n).fill(0));
    for (j = 0; j < data.length; j++) { var c = r[j]; if (c) { for (k = 0; k <= n; k++) { r[j + k] ^= mul(g[k], c); } } }
    return r.slice(data.length);
  }
  function make(s) {
    var b = Array.from(new TextEncoder().encode(s)), v = 1, cap;
    for (; v <= 20; v++) { cap = raw(v) - ECC[v] * BLK[v]; if (4 + (v < 10 ? 8 : 16) + b.length * 8 <= cap * 8) { break; } }
    if (v > 20) { return null; }
    var bits = [], put = function (val, n) { for (var q = n - 1; q >= 0; q--) { bits.push(val >> q & 1); } };
    put(4, 4); put(b.length, v < 10 ? 8 : 16); b.forEach(function (c) { put(c, 8); });
    put(0, Math.min(4, cap * 8 - bits.length)); while (bits.length % 8) { bits.push(0); }
    var d = []; for (i = 0; i < bits.length; i += 8) { d.push(parseInt(bits.slice(i, i + 8).join(''), 2)); }
    for (i = 0; d.length < cap; i++) { d.push(i % 2 ? 0x11 : 0xec); }
    var nb = BLK[v], tot = raw(v), shortN = nb - tot % nb, sl = Math.floor(tot / nb) - ECC[v], D = [], E = [], p = 0, out = [];
    for (i = 0; i < nb; i++) { var len = sl + (i < shortN ? 0 : 1); D.push(d.slice(p, p + len)); p += len; E.push(rs(D[i], ECC[v])); }
    for (i = 0; i <= sl; i++) { D.forEach(function (q) { if (i < q.length) { out.push(q[i]); } }); }
    for (i = 0; i < ECC[v]; i++) { E.forEach(function (q) { out.push(q[i]); }); }
    var N = 17 + 4 * v, M = [], F = [], y, k;
    for (y = 0; y < N; y++) { M.push(new Array(N).fill(false)); F.push(new Array(N).fill(false)); }
    function set(xx, yy, on) { if (xx >= 0 && yy >= 0 && xx < N && yy < N) { M[yy][xx] = !!on; F[yy][xx] = true; } }
    for (i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [N - 4, 3], [3, N - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) { for (var dx = -4; dx <= 4; dx++) { var m = Math.max(Math.abs(dx), Math.abs(dy)); set(c[0] + dx, c[1] + dy, m !== 2 && m !== 4); } }
    });
    if (v > 1) {
      var na = Math.floor(v / 7) + 2, st = Math.floor((v * 8 + na * 3 + 5) / (na * 4 - 4)) * 2, A = [6];
      for (p = N - 7; A.length < na; p -= st) { A.splice(1, 0, p); }
      A.forEach(function (ax, ai) { A.forEach(function (ay, aj) {
        if ((!ai && !aj) || (!ai && aj === na - 1) || (ai === na - 1 && !aj)) { return; }
        for (var dy = -2; dy <= 2; dy++) { for (var dx = -2; dx <= 2; dx++) { set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); } }
      }); });
    }
    if (v > 6) {
      var r = v; for (i = 0; i < 12; i++) { r = (r << 1) ^ ((r >> 11) * 0x1f25); }
      var vb = v << 12 | r;
      for (i = 0; i < 18; i++) { var a1 = N - 11 + i % 3, b1 = Math.floor(i / 3); set(a1, b1, vb >> i & 1); set(b1, a1, vb >> i & 1); }
    }
    function fmt(mask) {       // error correction L = 01
      var f = 1 << 3 | mask, q = f; for (k = 0; k < 10; k++) { q = (q << 1) ^ ((q >> 9) * 0x537); }
      var z = (f << 10 | q) ^ 0x5412, bit = function (n) { return z >> n & 1; };
      for (k = 0; k <= 5; k++) { set(8, k, bit(k)); }
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (k = 9; k < 15; k++) { set(14 - k, 8, bit(k)); }
      for (k = 0; k < 8; k++) { set(N - 1 - k, 8, bit(k)); }
      for (k = 8; k < 15; k++) { set(8, N - 15 + k, bit(k)); }
      set(8, N - 8, true);
    }
    fmt(0);
    var n = 0;
    for (var right = N - 1; right >= 1; right -= 2) {
      if (right === 6) { right = 5; }
      for (var t = 0; t < N; t++) { for (var j = 0; j < 2; j++) {
        var xx = right - j, up = ((right + 1) & 2) === 0, yy = up ? N - 1 - t : t;
        if (!F[yy][xx]) { var on = n < out.length * 8 ? out[n >> 3] >> (7 - (n & 7)) & 1 : 0; n++; M[yy][xx] = !!(on ^ ((xx + yy) % 2 === 0 ? 1 : 0)); }
      } }
    }
    return M;
  }
  return { make: make };
})();
