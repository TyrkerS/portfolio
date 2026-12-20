/* ==========================================================================
   MOTOR DE GLIFOS — utilidades, rasterizado de caracteres y sprites
   Los caracteres de bloque (█▀▄▌▐░▒▓) y de caja (─│┌┐═║╔...) se dibujan a
   mano para que encajen sin huecos y el "ASCII" parezca arte de verdad.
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
  const rgbCache = new Map();
  E.rgb = function (hex) {
    let c = rgbCache.get(hex);
    if (c) return c;
    let h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    c = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    rgbCache.set(hex, c);
    return c;
  };
  E.hex = (r, g, b) =>
    '#' + [r, g, b].map((v) => E.clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  E.shade = function (hex, f) {
    const [r, g, b] = E.rgb(hex);
    if (f <= 1) return E.hex(r * f, g * f, b * f);
    const t = f - 1;
    return E.hex(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
  };
  E.mix = function (a, b, t) {
    const A = E.rgb(a), B = E.rgb(b);
    return E.hex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  };

  /* ---------- rasterizado de glifos ---------- */
  E.FONT = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

  // [arriba, derecha, abajo, izquierda]  1 = simple, 2 = doble, 3 = grueso
  const BOX = {
    '─': [0, 1, 0, 1], '│': [1, 0, 1, 0], '┌': [0, 1, 1, 0], '┐': [0, 0, 1, 1], '└': [1, 1, 0, 0],
    '┘': [1, 0, 0, 1], '├': [1, 1, 1, 0], '┤': [1, 0, 1, 1], '┬': [0, 1, 1, 1], '┴': [1, 1, 0, 1],
    '┼': [1, 1, 1, 1], '═': [0, 2, 0, 2], '║': [2, 0, 2, 0], '╔': [0, 2, 2, 0], '╗': [0, 0, 2, 2],
    '╚': [2, 2, 0, 0], '╝': [2, 0, 0, 2], '╠': [2, 2, 2, 0], '╣': [2, 0, 2, 2], '╦': [0, 2, 2, 2],
    '╩': [2, 2, 0, 2], '╬': [2, 2, 2, 2], '╤': [0, 2, 1, 2], '╧': [1, 2, 0, 2], '╪': [1, 2, 1, 2],
    '╫': [2, 1, 2, 1], '━': [0, 3, 0, 3], '┃': [3, 0, 3, 0], '╥': [0, 1, 2, 1], '╨': [2, 1, 0, 1]
  };
  // cuadrantes: [sup-izq, sup-der, inf-izq, inf-der]
  const QUAD = {
    '▘': [1, 0, 0, 0], '▝': [0, 1, 0, 0], '▖': [0, 0, 1, 0], '▗': [0, 0, 0, 1],
    '▚': [1, 0, 0, 1], '▞': [0, 1, 1, 0], '▙': [1, 0, 1, 1], '▛': [1, 1, 1, 0],
    '▜': [1, 1, 0, 1], '▟': [0, 1, 1, 1]
  };
  E.isBlock = (c) => c in BOX || c in QUAD || '█▀▄▌▐░▒▓▔▁'.indexOf(c) >= 0;

  function shadePattern(ctx, x, y, w, h, level) {
    const sx = Math.max(1, Math.round(w / 4)), sy = Math.max(1, Math.round(h / 8));
    const nx = Math.ceil(w / sx), ny = Math.ceil(h / sy);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let on;
        if (level === 1) on = i % 2 === 0 && j % 2 === 0 ? 1 : 0;
        else if (level === 2) on = (i + j) % 2 === 0;
        else on = !(i % 2 === 1 && j % 2 === 1);
        if (level === 1 && j % 4 === 2) on = i % 2 === 1; // trama desplazada
        if (on) ctx.fillRect(x + i * sx, y + j * sy, Math.min(sx, w - i * sx), Math.min(sy, h - j * sy));
      }
  }

  function boxDraw(ctx, arms, x, y, w, h) {
    const t = Math.max(1, Math.round(w / 8));
    const T = Math.max(2, Math.round(w / 4.5)); // grueso
    const cx = x + Math.floor(w / 2 - t / 2), cy = y + Math.floor(h / 2 - t / 2);
    const g = Math.max(t + 1, Math.round(w / 5));
    const [u, r, d, l] = arms;
    const any2 = u === 2 || r === 2 || d === 2 || l === 2;
    // líneas simples / gruesas
    const line = (k, fn) => { if (k === 1) fn(t); else if (k === 3) fn(T); };
    line(u, (s) => ctx.fillRect(x + Math.floor(w / 2 - s / 2), y, s, cy - y + s));
    line(d, (s) => ctx.fillRect(x + Math.floor(w / 2 - s / 2), cy, s, y + h - cy));
    line(l, (s) => ctx.fillRect(x, y + Math.floor(h / 2 - s / 2), cx - x + s, s));
    line(r, (s) => ctx.fillRect(cx, y + Math.floor(h / 2 - s / 2), x + w - cx, s));
    if (!any2) return;
    // líneas dobles con esquinas correctas
    const L = cx - g, R = cx + g, U = cy - g, D = cy + g;
    if (u === 2) {
      ctx.fillRect(L, y, t, (l === 2 ? U : D) - y + t);
      ctx.fillRect(R, y, t, (r === 2 ? U : D) - y + t);
    }
    if (d === 2) {
      const sl = l === 2 ? D : U, sr = r === 2 ? D : U;
      ctx.fillRect(L, sl, t, y + h - sl);
      ctx.fillRect(R, sr, t, y + h - sr);
    }
    if (r === 2) {
      const st = u === 2 ? R : L, sb = d === 2 ? R : L;
      ctx.fillRect(st, U, x + w - st, t);
      ctx.fillRect(sb, D, x + w - sb, t);
    }
    if (l === 2) {
      ctx.fillRect(x, U, (u === 2 ? L : R) - x + t, t);
      ctx.fillRect(x, D, (d === 2 ? L : R) - x + t, t);
    }
  }

  E.drawGlyph = function (ctx, c, fg, x, y, w, h, font) {
    if (!c || c === ' ') return;
    ctx.fillStyle = fg;
    const hh = h >> 1, hw = w >> 1;
    switch (c) {
      case '█': ctx.fillRect(x, y, w, h); return;
      case '▀': ctx.fillRect(x, y, w, hh); return;
      case '▄': ctx.fillRect(x, y + hh, w, h - hh); return;
      case '▌': ctx.fillRect(x, y, hw, h); return;
      case '▐': ctx.fillRect(x + hw, y, w - hw, h); return;
      case '▔': ctx.fillRect(x, y, w, Math.max(1, Math.round(h / 8))); return;
      case '▁': { const s = Math.max(1, Math.round(h / 8)); ctx.fillRect(x, y + h - s, w, s); return; }
      case '░': shadePattern(ctx, x, y, w, h, 1); return;
      case '▒': shadePattern(ctx, x, y, w, h, 2); return;
      case '▓': shadePattern(ctx, x, y, w, h, 3); return;
    }
    const q = QUAD[c];
    if (q) {
      if (q[0]) ctx.fillRect(x, y, hw, hh);
      if (q[1]) ctx.fillRect(x + hw, y, w - hw, hh);
      if (q[2]) ctx.fillRect(x, y + hh, hw, h - hh);
      if (q[3]) ctx.fillRect(x + hw, y + hh, w - hw, h - hh);
      return;
    }
    const b = BOX[c];
    if (b) { boxDraw(ctx, b, x, y, w, h); return; }
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(c, x + w / 2, y + h / 2 + h * 0.04);
  };

  // caché de glifos ya rasterizados: (carácter, color) -> canvas
  E.GlyphCache = class {
    constructor(w, h, bold) {
      this.w = w; this.h = h;
      const size = Math.round(Math.min(h * 0.82, w * 1.62));
      this.font = (bold ? '700 ' : '500 ') + size + 'px ' + E.FONT;
      this.map = new Map();
    }
    get(c, fg) {
      const k = c + fg;
      let cv = this.map.get(k);
      if (!cv) {
        cv = document.createElement('canvas');
        cv.width = this.w; cv.height = this.h;
        E.drawGlyph(cv.getContext('2d'), c, fg, 0, 0, this.w, this.h, this.font);
        this.map.set(k, cv);
      }
      return cv;
    }
  };

  /* ---------- sprites: rejilla de celdas con medio-píxeles ---------- */
  // Cada celda tiene mitad superior (t), mitad inferior (b), un glifo (c) y su color (f).
  // Con medio-bloques cada celda equivale a 2 "píxeles" casi cuadrados.
  class Sprite {
    constructor(w, h) {
      this.w = w; this.h = h;
      const n = w * h;
      this.t = new Array(n).fill(null);
      this.b = new Array(n).fill(null);
      this.c = new Array(n).fill(null);
      this.f = new Array(n).fill(null);
      this.walk = new Set();
    }
    p(x, hy, col) {
      x = Math.round(x); hy = Math.round(hy);
      if (x < 0 || x >= this.w || hy < 0 || hy >= this.h * 2) return;
      const i = (hy >> 1) * this.w + x;
      if (hy & 1) this.b[i] = col; else this.t[i] = col;
    }
    r(x, hy, w, hh, col) { for (let j = 0; j < hh; j++) for (let i = 0; i < w; i++) this.p(x + i, hy + j, col); }
    fill(x, y, col) { this.p(x, y * 2, col); this.p(x, y * 2 + 1, col); }
    fillR(x, y, w, h, col) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.fill(x + i, y + j, col); }
    g(x, y, ch, fg) { if (x < 0 || y < 0 || x >= this.w || y >= this.h) return; const i = y * this.w + x; this.c[i] = ch; this.f[i] = fg; }
    gs(x, y, str, fg) { for (let k = 0; k < str.length; k++) this.g(x + k, y, str[k], fg); }
    has(x, y) { const i = y * this.w + x; return this.t[i] != null || this.b[i] != null || this.c[i] != null; }
    top(x, y) { return this.t[y * this.w + x]; }
    full(x, y) { const i = y * this.w + x; return this.t[i] != null && this.b[i] != null && this.t[i] !== 'S' && this.b[i] !== 'S'; }
  }
  E.Sprite = Sprite;

  /* ---------- paleta global ---------- */
  E.PAL = {
    glow: '#ffcf6b', glowCool: '#8fe3ff', door: '#5c3a22', doorDark: '#2e1c10',
    stone: '#8b8fa0', iron: '#3a3f4a', shadow: '#1c1a1f', brick: '#8a4636'
  };
  const P = E.PAL;

  function cleanSign(s, max) {
    s = (s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.length > max ? s.slice(0, max) : s;
  }
  function centerText(spr, y, x0, x1, text, fg) {
    const w = x1 - x0 + 1;
    const t = cleanSign(text, w);
    spr.gs(x0 + Math.floor((w - t.length) / 2), y, t, fg);
  }

  /* ======================= EDIFICIOS ======================= */
  const B = {};

  // Casa "Sobre mí": tejado a dos aguas con tejas, chimenea y ventanas cálidas
  B.house = function (o) {
    const w = 23, h = 10, cx = 11, s = new Sprite(w, h);
    const R1 = o.color || '#c4573f', R2 = E.shade(R1, 0.78), R3 = E.shade(R1, 0.5);
    const W1 = '#d9c4a3', W2 = E.shade(W1, 0.8), W3 = E.shade(W1, 0.62);
    s.r(16, 1, 2, 6, P.brick); s.r(15, 1, 4, 1, '#5a5a62');
    for (let hy = 0; hy <= 11; hy++) {
      const hw = hy;
      for (let x = cx - hw; x <= cx + hw; x++) {
        let col = x < cx ? R1 : x > cx ? R2 : E.shade(R1, 1.18);
        if (x === cx - hw || x === cx + hw || hy === 11) col = R3;
        s.p(x, hy, col);
      }
    }
    for (let y = 1; y <= 5; y++)
      for (let x = 1; x < w - 1; x++)
        if (s.full(x, y) && x !== cx && (x + y) % 2 === 0 && Math.abs(x - cx) < y * 2 - 1)
          s.g(x, y, x < cx ? '╱' : '╲', E.shade(R1, 0.58));
    s.r(1, 12, 21, 1, '#3a2620');
    s.r(1, 13, 21, 7, W1);
    for (let y = 7; y <= 9; y++) for (let x = 2; x <= 20; x++) s.g(x, y, '─', W2);
    s.r(1, 12, 1, 8, W3); s.r(21, 12, 1, 8, W3);
    [3, 17].forEach((wx) => {
      s.fillR(wx, 7, 3, 1, P.glow);
      s.gs(wx, 7, '├┼┤', '#6b4a2a');
      s.gs(wx, 8, '▀▀▀', '#7a4a2a');
      s.g(wx, 6, '▄', '#7a4a2a'); s.g(wx + 1, 6, '▄', '#7a4a2a'); s.g(wx + 2, 6, '▄', '#7a4a2a');
    });
    s.fillR(10, 8, 3, 2, P.door);
    s.gs(10, 8, '┌─┐', P.doorDark);
    s.g(10, 9, '│', P.doorDark); s.g(12, 9, '│', P.doorDark); s.g(11, 9, '·', '#e0b060');
    s.g(9, 7, '•', '#ffd27a'); s.g(13, 7, '•', '#ffd27a');
    s.g(2, 9, '♣', '#4fa058'); s.g(20, 9, '♣', '#4fa058');
    return {
      spr: s, door: { x: 11, y: 9 }, emit: [{ x: 16.5, y: 0 }],
      anims: [{ x: 9, y: 7, type: 'lamp' }, { x: 13, y: 7, type: 'lamp' }],
      glows: [{ x: 4, y: 7, c: P.glow }, { x: 18, y: 7, c: P.glow }]
    };
  };

  // Tienda: toldo de rayas, escaparates y cartel luminoso
  B.shop = function (o) {
    const w = 21, h = 9, s = new Sprite(w, h);
    const A = o.color || '#e0645a', W1 = '#e8dcc6', W3 = E.shade(W1, 0.65);
    s.r(0, 0, 21, 4, E.shade(A, 0.55)); s.r(0, 0, 21, 1, E.shade(A, 0.75));
    s.fillR(2, 1, 17, 1, '#231c26');
    centerText(s, 1, 2, 18, o.sign || o.title, E.shade(A, 1.35));
    s.r(0, 4, 21, 2, W1);
    for (let x = 0; x < 21; x++) {
      const col = x % 2 === 0 ? A : '#f4ecdc';
      s.r(x, 6, 1, 2, col);
      s.p(x, 8, x % 2 === 0 ? A : W1);
      s.p(x, 9, W1);
    }
    s.r(0, 9, 21, 9, W1); s.r(0, 6, 1, 12, W3); s.r(20, 6, 1, 12, W3);
    [[2, 7], [13, 18]].forEach(([a, b]) => {
      s.fillR(a, 5, b - a + 1, 3, '#ffe6ad');
      s.g(a + 1, 5, '╱', '#fff6dc'); s.g(a + 2, 6, '╱', '#fff6dc');
      const goods = ['#e0645a', '#4aa3df', '#8ad06a', '#f2c14e', '#b07cff', '#ff9a5c'];
      for (let x = a; x <= b; x++) s.g(x, 7, '▄', goods[(x * 7) % goods.length]);
      for (let x = a; x <= b; x++) if (x % 2) s.g(x, 6, '▪', goods[(x * 3) % goods.length]);
      s.gs(a, 8, '▀'.repeat(b - a + 1), '#7a5a3a');
    });
    s.fillR(9, 5, 3, 4, P.door);
    s.fillR(9, 5, 3, 1, '#ffe6ad'); s.gs(9, 5, '┌┬┐', P.doorDark);
    s.gs(9, 6, '│ │', P.doorDark); s.gs(9, 7, '│ │', P.doorDark); s.gs(9, 8, '│ │', P.doorDark);
    s.g(10, 7, '·', '#e0b060');
    return {
      spr: s, door: { x: 10, y: 8 }, emit: [], anims: [{ x: 1, y: 1, type: 'neon', c: E.shade(A, 1.35) }],
      glows: [{ x: 4.5, y: 6, c: '#ffe6ad' }, { x: 15.5, y: 6, c: '#ffe6ad' }, { x: 10, y: 1, c: A }]
    };
  };

  // Laboratorio: torre con cúpula y antena parpadeante
  B.lab = function (o) {
    const w = 13, h = 14, cx = 6, s = new Sprite(w, h);
    const A = o.color || '#8a6cff', M = '#c9ccd8', M2 = E.shade(M, 0.75), M3 = E.shade(M, 0.55);
    s.r(6, 2, 1, 4, '#9aa0ad'); s.r(5, 4, 3, 1, '#9aa0ad');
    for (let hy = 4; hy <= 10; hy++) {
      const dy = 10.5 - hy;
      const hw = Math.round(Math.sqrt(Math.max(0, 31 - dy * dy)));
      for (let x = cx - hw; x <= cx + hw; x++) {
        let col = x < cx - 1 ? E.shade(A, 1.15) : x > cx + 1 ? E.shade(A, 0.72) : A;
        if (x === cx - hw || x === cx + hw) col = E.shade(A, 0.5);
        if (hy === 5 && x === cx - 2) col = E.shade(A, 1.5);
        s.p(x, hy, col);
      }
    }
    s.r(0, 11, 13, 1, '#2a2b33');
    s.r(1, 12, 11, 16, M); s.r(1, 12, 1, 16, M2); s.r(11, 12, 1, 16, M3);
    for (let y = 6; y <= 13; y++) s.g(6, y, '│', M2);
    [7, 9, 11].forEach((wy) => {
      [2, 8].forEach((wx) => { s.fillR(wx, wy, 3, 1, P.glowCool); s.gs(wx, wy, '▐█▌', E.shade(P.glowCool, 1.25)); s.g(wx + 1, wy, '┼', '#3a6a8a'); });
    });
    s.fillR(5, 12, 3, 2, '#2f3a4a'); s.gs(5, 12, '╔═╗', A); s.g(5, 13, '║', A); s.g(7, 13, '║', A);
    s.g(6, 13, '░', '#4a6a8a');
    return {
      spr: s, door: { x: 6, y: 13 }, emit: [],
      anims: [{ x: 6, y: 0, type: 'blink' }, { x: 2, y: 6, type: 'beep' }],
      glows: [{ x: 3.5, y: 7, c: P.glowCool }, { x: 9.5, y: 9, c: P.glowCool }, { x: 6, y: 0, c: '#ff4040' }]
    };
  };

  // Centro de datos: racks con LEDs animados
  B.datacenter = function (o) {
    const w = 25, h = 8, s = new Sprite(w, h);
    const A = o.color || '#3fbf7f', D1 = '#2a2e38', D2 = '#353a46';
    [[3, 6], [17, 20]].forEach(([a, b]) => { s.r(a, 0, b - a + 1, 2, '#7d8390'); s.gs(a, 0, '◘≡≡◘'.slice(0, b - a + 1), '#4a4f5a'); });
    s.r(11, 1, 3, 1, '#7d8390'); s.g(12, 0, '╨', '#9aa0aa');
    s.r(0, 2, 25, 2, '#555b68'); s.r(0, 2, 25, 1, '#6d7381');
    s.r(0, 4, 25, 12, D1);
    s.fillR(7, 2, 11, 1, '#0f1216');
    centerText(s, 2, 7, 17, o.sign || o.title, A);
    for (let y = 3; y <= 7; y++) { s.g(0, y, '▌', D2); s.g(24, y, '▐', D2); }
    [[2, 9], [15, 22]].forEach(([a, b]) => {
      s.fillR(a - 1, 3, b - a + 3, 1, D2); s.gs(a - 1, 3, '▄'.repeat(b - a + 3), '#11141a');
      s.fillR(a, 4, b - a + 1, 3, '#0c0e12');
      s.gs(a - 1, 7, '▀'.repeat(b - a + 3), '#11141a');
    });
    s.fillR(11, 4, 3, 4, '#1b2f3d');
    s.gs(11, 4, '┌┬┐', A); s.gs(11, 5, '│││', '#3a7a9a'); s.gs(11, 6, '│││', '#3a7a9a');
    s.g(11, 7, '▐', '#2a5a7a'); s.g(13, 7, '▌', '#2a5a7a'); s.g(12, 7, ' ', null);
    const anims = [];
    [[2, 9], [15, 22]].forEach(([a, b]) => { for (let y = 4; y <= 6; y++) for (let x = a; x <= b; x++) anims.push({ x, y, type: 'led' }); });
    return { spr: s, door: { x: 12, y: 7 }, emit: [], anims, glows: [{ x: 5.5, y: 5, c: A }, { x: 18.5, y: 5, c: A }, { x: 12, y: 2, c: A }] };
  };

  // Biblioteca: frontón clásico, columnas y escalinata
  B.library = function (o) {
    const w = 23, h = 11, cx = 11, s = new Sprite(w, h);
    const A = o.color || '#d9a441', S1 = '#e6dfcf', S2 = '#bdb4a0', S3 = '#8e8572';
    for (let hy = 0; hy <= 6; hy++) {
      const hw = Math.min(11, 2 + hy * 2);
      for (let x = cx - hw; x <= cx + hw; x++) {
        let col = Math.abs(x - cx) >= hw - 1 ? S2 : hy >= 2 && Math.abs(x - cx) < hw - 3 ? E.shade(A, 0.62) : S1;
        s.p(x, hy, col);
      }
    }
    s.g(cx, 2, '◆', E.shade(A, 1.3));
    s.r(0, 7, 23, 1, S2); s.r(0, 8, 23, 2, S1);
    centerText(s, 4, 2, 20, o.sign || o.title, '#5a4a30');
    s.r(0, 10, 23, 1, S2);
    for (let x = 0; x < 23; x += 2) s.p(x, 7, S3);
    s.r(1, 11, 21, 7, '#4a4038');
    [2, 6, 16, 20].forEach((x) => { s.r(x - 1, 11, 3, 7, S1); s.r(x + 1, 11, 1, 7, S2); for (let y = 6; y <= 8; y++) s.g(x, y, '║', S3); });
    [[3, 5], [17, 19]].forEach(([a, b]) => { for (let x = a; x <= b; x++) s.fill(x, 6, E.shade(P.glow, 0.95)); s.gs(a, 6, '┌┬┐', '#5a4020'); s.gs(a, 7, '▀▀▀', E.shade(P.glow, 0.7)); });
    s.fillR(9, 6, 5, 3, '#3a2616');
    s.gs(9, 6, '╔═══╗', A); s.g(9, 7, '║', A); s.g(13, 7, '║', A); s.g(9, 8, '║', A); s.g(13, 8, '║', A);
    s.gs(10, 7, '▒ ▒', '#5a3a22');
    s.r(0, 18, 23, 1, S2); s.r(1, 19, 21, 1, S1); s.r(2, 20, 19, 2, S2);
    for (let x = 2; x <= 20; x++) s.g(x, 10, '▔', S3);
    for (let x = 8; x <= 14; x++) s.walk.add(10 * w + x);
    for (let x = 10; x <= 12; x++) s.walk.add(9 * w + x);
    return {
      spr: s, door: { x: 11, y: 8 }, emit: [], anims: [],
      glows: [{ x: 4, y: 6, c: P.glow }, { x: 18, y: 6, c: P.glow }, { x: 11, y: 2, c: A }]
    };
  };

  // Taller: tejado en diente de sierra, chimenea humeante y persiana
  B.workshop = function (o) {
    const w = 25, h = 10, s = new Sprite(w, h);
    const A = o.color || '#e08a3c', R = '#6b6f7a', BR = '#9a5040', BR2 = E.shade(BR, 0.72);
    s.r(21, 0, 3, 20, '#7a3a2e'); s.r(20, 0, 5, 1, '#4a4a52'); s.r(23, 1, 1, 19, '#5a2a22');
    for (let t = 0; t < 3; t++) {
      const x0 = 1 + t * 7;
      for (let i = 0; i < 7; i++) {
        const top = 3 + i;
        for (let hy = top; hy <= 9; hy++) s.p(x0 + i, hy, i === 0 ? (hy === top ? R : E.shade(P.glowCool, 0.9)) : hy === top ? E.shade(R, 1.25) : R);
      }
    }
    s.r(0, 10, 21, 10, BR);
    for (let y = 5; y <= 9; y++) for (let x = 0; x <= 20; x++) s.g(x, y, (x + (y % 2) * 2) % 4 === 0 ? '┴' : '─', BR2);
    s.fillR(3, 5, 15, 1, '#231c1a');
    centerText(s, 5, 3, 17, o.sign || o.title, E.shade(A, 1.3));
    s.fillR(2, 7, 6, 3, '#6a7380');
    for (let y = 7; y <= 9; y++) s.gs(2, y, '══════', '#4a525e');
    s.gs(2, 6, '▄▄▄▄▄▄', '#3a3a40');
    s.fillR(14, 7, 3, 1, P.glow); s.gs(14, 7, '├┼┤', '#5a3020');
    s.fillR(18, 7, 2, 1, P.glow); s.gs(18, 7, '├┤', '#5a3020');
    s.fillR(10, 7, 3, 3, P.door); s.gs(10, 7, '┌─┐', P.doorDark); s.gs(10, 8, '│ │', P.doorDark); s.gs(10, 9, '│ │', P.doorDark);
    s.g(11, 8, '░', '#7a5030');
    s.g(9, 7, '¤', A);
    return {
      spr: s, door: { x: 11, y: 9 }, emit: [{ x: 22, y: 0 }],
      anims: [{ x: 9, y: 7, type: 'lamp' }],
      glows: [{ x: 15.5, y: 7, c: P.glow }, { x: 10, y: 5, c: A }]
    };
  };

  // Observatorio: cúpula metálica con rendija y telescopio
  B.observatory = function (o) {
    const w = 17, h = 11, cx = 8, s = new Sprite(w, h);
    const A = o.color || '#4aa3df', M = '#c8d0de';
    for (let hy = 1; hy <= 9; hy++) {
      const dy = 9.6 - hy;
      const hw = Math.round(Math.sqrt(Math.max(0, 62 - dy * dy)));
      for (let x = cx - hw; x <= cx + hw; x++) {
        let col = x < cx - 3 ? E.shade(M, 1.12) : x > cx + 3 ? E.shade(M, 0.7) : M;
        if (x === cx - hw || x === cx + hw) col = E.shade(M, 0.5);
        if (Math.abs(x - cx) <= 1 && hy < 8) col = '#141824';
        s.p(x, hy, col);
      }
    }
    s.g(10, 0, '╱', '#e8e8f0'); s.g(9, 1, '╱', '#e8e8f0');
    s.g(cx, 2, '·', '#ffffff');
    s.r(0, 10, 17, 1, A); s.r(1, 11, 15, 1, E.shade(A, 0.6));
    s.r(2, 12, 13, 10, '#7f8496');
    for (let y = 6; y <= 10; y++) for (let x = 3; x <= 13; x++) if ((x + y) % 3 === 0) s.g(x, y, '▫', '#6a6f80');
    s.r(2, 12, 1, 10, '#5d6274'); s.r(14, 12, 1, 10, '#5d6274');
    [4, 12].forEach((x) => { s.fill(x, 7, P.glowCool); s.g(x, 7, '●', E.shade(P.glowCool, 1.3)); });
    s.fillR(7, 8, 3, 3, '#24304a'); s.gs(7, 8, '╭─╮', A); s.g(7, 9, '│', A); s.g(9, 9, '│', A); s.g(7, 10, '│', A); s.g(9, 10, '│', A);
    s.g(8, 9, '░', '#3a5a8a');
    return {
      spr: s, door: { x: 8, y: 10 }, emit: [], anims: [{ x: 8, y: 2, type: 'star' }],
      glows: [{ x: 4, y: 7, c: P.glowCool }, { x: 12, y: 7, c: P.glowCool }]
    };
  };

  E.BUILDINGS = B;
  E.BUILDING_KINDS = ['datacenter', 'shop', 'lab', 'library', 'workshop', 'observatory'];
  E.genBuilding = function (kind, o) { return (B[kind] || B.shop)(o || {}); };

  /* ======================= VEGETACIÓN Y DECORADO ======================= */
  const LEAF = {
    green: ['#7cc25a', '#4f9a45', '#2f6e36', '#1d4a27'],
    dark: ['#5aa04f', '#357a3c', '#22562c', '#143a1d'],
    autumn: ['#f2b84b', '#d9822b', '#a8521f', '#6e3417'],
    blossom: ['#ffd1e6', '#f59ac2', '#d06a9a', '#8a3a62']
  };

  E.genTree = function (rng, kind) {
    if (kind === 'pine') {
      const s = new Sprite(5, 4), pal = LEAF.dark;
      const rows = [[2, 2], [1, 3], [1, 3], [0, 4], [1, 3], [0, 4]];
      rows.forEach(([a, b], hy) => { for (let x = a; x <= b; x++) s.p(x, hy, x < 2 ? pal[1] : x === 2 ? pal[hy < 2 ? 0 : 1] : pal[2]); s.p(a, hy, pal[hy % 2 ? 1 : 0]); });
      s.p(2, 6, '#5a3a22'); s.p(2, 7, '#4a2e1a');
      s.p(1, 7, 'S'); s.p(3, 7, 'S'); s.p(0, 7, 'S'); s.p(4, 7, 'S');
      if (rng() < 0.6) s.g(1, 1, '▴', pal[0]);
      return s;
    }
    const big = kind === 'big';
    const pal = kind === 'blossom' ? LEAF.blossom : kind === 'autumn' ? LEAF.autumn : LEAF.green;
    const w = big ? 7 : 5, h = big ? 4 : 3, s = new Sprite(w, h);
    const ccx = (w - 1) / 2, ccy = big ? 2.6 : 1.7, rx = big ? 3.5 : 2.5, ry = big ? 3 : 2.1;
    for (let hy = 0; hy < h * 2 - 2; hy++)
      for (let x = 0; x < w; x++) {
        const dx = (x - ccx) / rx, dy = (hy - ccy) / ry;
        const d = dx * dx + dy * dy;
        if (d > 1.05 - rng() * 0.12) continue;
        const l = -dx * 0.6 - dy * 0.8 + (rng() - 0.5) * 0.5;
        s.p(x, hy, l > 0.55 ? pal[0] : l > -0.1 ? pal[1] : l > -0.7 ? pal[2] : pal[3]);
      }
    const tx = Math.floor(ccx), th = h * 2 - 2;
    s.p(tx, th, '#5a3a22'); s.p(tx, th + 1, '#4a2e1a');
    for (let x = tx - (big ? 3 : 2); x <= tx + (big ? 3 : 2); x++) if (x !== tx) s.p(x, th + 1, 'S');
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w; x++)
        if (s.full(x, y) && rng() < 0.35) s.g(x, y, E.pick(rng, ['"', '·', "'", '`']), E.shade(pal[2], kind === 'blossom' ? 1.1 : 1.0));
    if (kind === 'blossom') for (let k = 0; k < 2; k++) { const x = 1 + Math.floor(rng() * (w - 2)); if (s.full(x, 1)) s.g(x, 1, '✿', '#fff0f6'); }
    if (kind === 'green' && rng() < 0.3) { const x = 1 + Math.floor(rng() * (w - 2)); if (s.full(x, 1)) s.g(x, 1, '•', '#ff5a4a'); }
    return s;
  };

  E.genBush = function (rng) {
    const s = new Sprite(3, 1), c = LEAF.green;
    s.p(1, 0, c[0]); s.p(0, 1, c[1]); s.p(1, 1, c[1]); s.p(2, 1, c[2]);
    if (rng() < 0.5) s.g(1, 0, '·', '#ff6a8a');
    return s;
  };
  E.genRock = function (rng) {
    const big = rng() < 0.4, s = new Sprite(big ? 3 : 2, 1);
    if (big) { s.p(1, 0, '#9aa0ab'); s.p(0, 1, '#7a808c'); s.p(1, 1, '#6a707b'); s.p(2, 1, '#555a64'); s.p(2, 0, '#7a808c'); }
    else { s.p(0, 0, '#8e94a0'); s.p(0, 1, '#6a707b'); s.p(1, 1, '#555a64'); }
    return s;
  };

  /* ======================= FUENTE PIXEL 5x7 (rótulos) ======================= */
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
  // Devuelve un mapa de bits (array de filas de booleanos) del texto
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
