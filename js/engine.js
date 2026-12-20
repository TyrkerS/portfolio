/* ==========================================================================
   MOTOR — utilidades, materiales y atlas de glifos
   Cada celda del mundo tiene un material (color oscuro→claro + rampa de
   caracteres ordenada por densidad). El render elige el carácter según la
   luz que recibe la celda: así el "ASCII" tiene volumen e iluminación real.
   ========================================================================== */
(function () {
  'use strict';
  const E = (window.E = {});

  /* ---------- aleatoriedad y ruido ---------- */
  E.mulberry32 = function (a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  E.hash2 = function (x, y, s) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  E.makeNoise = function (seed) {
    function vn(x, y) {
      const xi = Math.floor(x), yi = Math.floor(y);
      const xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = E.hash2(xi, yi, seed), b = E.hash2(xi + 1, yi, seed);
      const c = E.hash2(xi, yi + 1, seed), d = E.hash2(xi + 1, yi + 1, seed);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }
    return function (x, y, oct) {
      oct = oct || 3;
      let s = 0, amp = 1, f = 1, n = 0;
      for (let i = 0; i < oct; i++) {
        s += vn(x * f + i * 17.3, y * f - i * 9.1) * amp;
        n += amp; amp *= 0.5; f *= 2;
      }
      return s / n;
    };
  };
  E.pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];
  E.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ---------- color ---------- */
  E.rgbf = function (hex) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  };
  E.rgb = (hex) => E.rgbf(hex).map((v) => Math.round(v * 255));
  E.hex = (r, g, b) => '#' + [r, g, b].map((v) => E.clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  E.shade = function (hex, f) {
    const [r, g, b] = E.rgb(hex);
    if (f <= 1) return E.hex(r * f, g * f, b * f);
    const t = f - 1;
    return E.hex(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
  };

  /* ---------- materiales ---------- */
  // lo/hi: color en sombra y a plena luz. ramp: caracteres de menos a más "tinta".
  E.mats = [];
  E.MAT = {};
  E.defMat = function (name, lo, hi, ramp) {
    const id = E.mats.length;
    const L = E.rgbf(lo), Hh = E.rgbf(hi);
    E.mats.push({ name, lo: L, d: [Hh[0] - L[0], Hh[1] - L[1], Hh[2] - L[2]], ramp: ramp || ' .:-=+*#%@' });
    if (name) E.MAT[name] = id;
    return id;
  };
  const M = E.defMat;
  M('VOID', '#000000', '#000000', ' ');
  M('GRASS', '#0a1d0e', '#6fb04a', " .'`,;:\"^*");
  M('TALL', '#0b210f', '#8ccc58', ' ,;!|/\\');
  M('MOSS', '#081a0c', '#4f8f3c', ' .,:;');
  M('DIRT', '#1a120a', '#b8946a', ' .,:;-=+*');
  M('STONE', '#121419', '#b4bac6', ' .:-=+*#%');
  M('SAND', '#1e180e', '#d8c38c', ' .,:;-~');
  M('WATER', '#030c18', '#5aa8e6', ' .-~=≈');
  M('LEAF', '#031006', '#86cc58', ' .:;*%&@#');
  M('PINE', '#020c06', '#4d9c5a', ' .\'^*A#');
  M('PINK', '#1a0712', '#ffb6d6', ' .:*%&@');
  M('AUTUMN', '#180a03', '#f2a444', ' .:;*%&@#');
  M('TRUNK', '#0e0804', '#8a5a34', ' .:|!I');
  M('ROCK', '#0c0d10', '#a8aeb8', ' .,:;░▒▓');
  M('WOOD', '#120a04', '#b07c4c', ' .:-=#');
  M('PLASTER', '#16130e', '#ecdfc2', ' .:-=+');
  M('BRICK', '#160806', '#c86a4e', ' .:=#%');
  M('METAL', '#0b0d10', '#a4aec0', ' .:-=≡#');
  M('DARK', '#050608', '#3e4450', ' .:-=');
  M('GLASS', '#120e06', '#ffe2a0', ' .:+#%');
  M('GLASSC', '#04101a', '#b8f0ff', ' .:+#%');
  M('SKIN', '#2a1a12', '#f0c49a', ' .oO@');
  M('FLOWER_P', '#2a0a18', '#ff8ac0', ' .*o');
  M('FLOWER_Y', '#2a2206', '#ffe066', ' .*o');
  M('FLOWER_W', '#1a1e26', '#e8f0ff', ' .*o');
  M('FLOWER_R', '#2a0806', '#ff6a50', ' .*o');
  M('FLOWER_V', '#160a2a', '#c49aff', ' .*o');
  // materiales de color libre (tejados, acentos…)
  const custom = new Map();
  E.colorMat = function (hex, ramp) {
    const key = hex + (ramp || '');
    if (custom.has(key)) return custom.get(key);
    const id = M('', E.shade(hex, 0.1), E.shade(hex, 1.12), ramp || ' .:;=#%@');
    custom.set(key, id);
    return id;
  };

  /* ---------- luz de luna (dirección) ---------- */
  const L = [-0.48, -0.62, 0.62];
  const ln = Math.hypot(L[0], L[1], L[2]);
  E.LIGHT = [L[0] / ln, L[1] / ln, L[2] / ln];
  E.lambert = (nx, ny, nz) => Math.max(0, nx * E.LIGHT[0] + ny * E.LIGHT[1] + nz * E.LIGHT[2]);

  /* ---------- atlas de glifos (blancos; el color se aplica después) ---------- */
  E.FONT = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

  const BOX = {
    '─': [0, 1, 0, 1], '│': [1, 0, 1, 0], '┌': [0, 1, 1, 0], '┐': [0, 0, 1, 1], '└': [1, 1, 0, 0],
    '┘': [1, 0, 0, 1], '├': [1, 1, 1, 0], '┤': [1, 0, 1, 1], '┬': [0, 1, 1, 1], '┴': [1, 1, 0, 1],
    '┼': [1, 1, 1, 1], '═': [0, 2, 0, 2], '║': [2, 0, 2, 0]
  };
  function drawGlyph(g, c, x, y, w, h, font) {
    if (!c || c === ' ') return;
    const hh = h >> 1;
    switch (c) {
      case '█': g.fillRect(x, y, w, h); return;
      case '▀': g.fillRect(x, y, w, hh); return;
      case '▄': g.fillRect(x, y + hh, w, h - hh); return;
    }
    const b = BOX[c];
    if (b) {
      const t = Math.max(1, Math.round(w / 7));
      const cx = x + Math.floor(w / 2 - t / 2), cy = y + Math.floor(h / 2 - t / 2);
      const dbl = b.indexOf(2) >= 0, gp = Math.max(t + 1, Math.round(w / 4));
      const offs = dbl ? [-gp, gp] : [0];
      offs.forEach((o) => {
        if (b[0]) g.fillRect(cx + (b[0] === 2 ? o : 0), y, t, cy - y + t);
        if (b[2]) g.fillRect(cx + (b[2] === 2 ? o : 0), cy, t, y + h - cy);
        if (b[3]) g.fillRect(x, cy + (b[3] === 2 ? o : 0), cx - x + t, t);
        if (b[1]) g.fillRect(cx, cy + (b[1] === 2 ? o : 0), x + w - cx, t);
      });
      return;
    }
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(c, x + w / 2, y + h / 2 + h * 0.05);
  }
  E.drawGlyph = drawGlyph;

  E.Atlas = class {
    constructor(cw, ch) {
      this.cw = cw; this.ch = ch;
      this.font = '600 ' + Math.round(Math.min(ch * 0.86, cw * 1.7)) + 'px ' + E.FONT;
      this.cols = 48;
      this.cv = document.createElement('canvas');
      this.cv.width = this.cols * cw; this.cv.height = ch * 4;
      this.g = this.cv.getContext('2d');
      this.map = new Map();
      this.n = 1; // índice 0 = espacio
      this.sx = [0]; this.sy = [0];
    }
    idx(c) {
      if (!c || c === ' ') return 0;
      let i = this.map.get(c);
      if (i !== undefined) return i;
      i = this.n++;
      const col = i % this.cols, row = (i / this.cols) | 0;
      if ((row + 1) * this.ch > this.cv.height) {
        const old = this.cv;
        const nc = document.createElement('canvas');
        nc.width = old.width; nc.height = old.height * 2;
        nc.getContext('2d').drawImage(old, 0, 0);
        this.cv = nc; this.g = nc.getContext('2d');
      }
      this.g.fillStyle = '#fff';
      drawGlyph(this.g, c, col * this.cw, row * this.ch, this.cw, this.ch, this.font);
      this.sx[i] = col * this.cw; this.sy[i] = row * this.ch;
      this.map.set(c, i);
      return i;
    }
  };

  /* ======================= FUENTE PIXEL 5x7 (rótulo del nombre) ======================= */
  E.FONT5 = {
    A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
    D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
    G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
    J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
    M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
    P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
    S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
    V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
    Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
    0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31],
    3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
    6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14],
    9: [14, 17, 17, 15, 1, 2, 12], ' ': [0, 0, 0, 0, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12],
    '-': [0, 0, 0, 31, 0, 0, 0], '!': [4, 4, 4, 4, 4, 0, 4], '&': [12, 18, 20, 8, 21, 18, 13],
    "'": [4, 4, 8, 0, 0, 0, 0], '_': [0, 0, 0, 0, 0, 0, 31]
  };
  E.textBitmap = function (text) {
    const t = text.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const rows = Array.from({ length: 7 }, () => []);
    for (const ch of t) {
      const g = E.FONT5[ch] || E.FONT5[' '];
      for (let r = 0; r < 7; r++) {
        for (let b = 4; b >= 0; b--) rows[r].push(((g[r] >> b) & 1) === 1);
        rows[r].push(false);
      }
    }
    rows.forEach((r) => r.pop());
    return rows;
  };
})();
