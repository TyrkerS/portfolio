/* ==========================================================================
   GENERADOR DEL MUNDO — alta resolución
   Cada celda guarda: material, albedo (textura + sombreado por la luna),
   carácter fijo opcional, profundidad (para tapar al personaje), emisión
   y si es sólida. Es determinista: misma semilla → mismo mapa.
   ========================================================================== */
(function () {
  'use strict';
  const E = window.E;
  const MT = E.MAT;
  const clamp = E.clamp;

  class Heap {
    constructor() { this.k = []; this.v = []; }
    push(k, v) {
      const K = this.k, V = this.v; K.push(k); V.push(v);
      let i = K.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (K[p] <= K[i]) break;
        [K[p], K[i]] = [K[i], K[p]]; [V[p], V[i]] = [V[i], V[p]]; i = p;
      }
    }
    pop() {
      const K = this.k, V = this.v, v = V[0], lk = K.pop(), lv = V.pop();
      if (K.length) {
        K[0] = lk; V[0] = lv; let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1; let m = i;
          if (l < K.length && K[l] < K[m]) m = l;
          if (r < K.length && K[r] < K[m]) m = r;
          if (m === i) break;
          [K[m], K[i]] = [K[i], K[m]]; [V[m], V[i]] = [V[i], V[m]]; i = m;
        }
      }
      return v;
    }
    get size() { return this.k.length; }
  }

  // [ancho, alto, fila donde empieza la parte sólida, x de la puerta, fila de la puerta]
  const SIZES = {
    house: [46, 26, 15, 23, 25], shop: [44, 22, 6, 22, 21], lab: [28, 36, 17, 14, 35],
    datacenter: [52, 22, 6, 26, 21], library: [48, 26, 12, 24, 21], workshop: [52, 26, 12, 23, 25],
    observatory: [38, 30, 16, 19, 29]
  };
  E.BUILDING_KINDS = ['datacenter', 'shop', 'lab', 'library', 'workshop', 'observatory'];
  const WARM = '#ffb050', COOL = '#8fe8ff';

  E.generateWorld = function (data) {
    const projects = data.projects || [];
    const N = projects.length;
    const seed = data.seed || 1337;
    const rng = E.mulberry32(seed);
    const noise = E.makeNoise(seed), noise2 = E.makeNoise(seed + 77), noise3 = E.makeNoise(seed + 155);

    const rx = 128 + Math.max(0, N - 6) * 16, ry = Math.round(rx * 0.58);
    const W = Math.round(2 * rx + 170), H = Math.round(2 * ry + 112);
    const cx = W >> 1, cy = (H >> 1) + 4;
    const S = W * H;
    const idx = (x, y) => y * W + x;
    const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

    const mat = new Uint8Array(S), alb = new Float32Array(S), fch = new Uint16Array(S);
    const dep = new Float32Array(S).fill(-1e9);
    const emT = new Uint8Array(S), emR = new Uint8Array(S), emG = new Uint8Array(S), emB = new Uint8Array(S);
    const solid = new Uint8Array(S), occ = new Int16Array(S).fill(-1), reserve = new Uint8Array(S);
    // T: 0 hierba, 1 bosque, 2 agua, 3 arena, 4 camino, 5 plaza, 6 madera, 7 edificio, 8 objeto
    const T = new Uint8Array(S);
    const buildings = [], objects = [], lights = [], emitters = [], doorMap = new Map();

    const P = (x, y, m, a, ch, d) => {
      if (!inb(x, y)) return -1;
      const k = idx(x, y);
      mat[k] = m; alb[k] = clamp(a, 0, 1); fch[k] = ch ? ch.charCodeAt(0) : 0;
      if (d !== undefined) dep[k] = d;
      return k;
    };
    const EM = (k, hex, type) => { if (k < 0) return; const c = E.rgb(hex); emR[k] = c[0]; emG[k] = c[1]; emB[k] = c[2]; emT[k] = type || 1; };
    const light = (x, y, r, hex, i, kind) => lights.push({ x, y, r, c: E.rgbf(hex), i: i || 1, kind: kind || 0, ph: rng() * 10 });
    function reserveRect(x, y, w, h, mx, my) {
      for (let j = y - my; j < y + h + my; j++) for (let i = x - mx; i < x + w + mx; i++) if (inb(i, j)) reserve[idx(i, j)] = 1;
    }

    /* ---------- 1. suelo base: hierba ---------- */
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = idx(x, y), h = E.hash2(x, y, seed);
        const n = noise(x * 0.045, y * 0.08);
        mat[k] = MT.GRASS;
        alb[k] = clamp(0.22 + n * 0.42 + (h - 0.5) * 0.3, 0, 1);
        if (noise3(x * 0.05 + 9, y * 0.09 - 3) > 0.63 && h < 0.6) { mat[k] = MT.TALL; alb[k] = 0.35 + h * 0.5; }
      }

    /* ---------- 2. edificios ---------- */
    function placeBuilding(kind, opts, bx, by, meta) {
      const [w, h, foot, dx, dy] = SIZES[kind];
      const x = Math.round(bx - w / 2), y = Math.round(by - h / 2);
      const bi = buildings.length;
      const b = Object.assign({ kind, x, y, w, h, foot, opts, bi, door: { x: x + dx, y: y + dy } }, meta);
      buildings.push(b);
      for (let j = foot; j < h; j++) for (let i = 0; i < w; i++) solid[idx(x + i, y + j)] = 1;
      for (let i = -2; i <= 2; i++) { const k = idx(b.door.x + i, b.door.y); solid[k] = 0; doorMap.set(k, b); }
      if (kind === 'library') for (let j = 22; j < 26; j++) for (let i = 14; i <= 33; i++) solid[idx(x + i, y + j)] = 0;
      reserveRect(x, y, w, h, 8, 4);
      return b;
    }
    placeBuilding('house', { color: '#b8553c' }, cx, cy - 34, { type: 'about', title: 'Sobre mí', color: '#ffb454' });
    const angles = [];
    projects.forEach((p, i) => {
      const a = -Math.PI / 2 + (Math.PI * 2 * (i + 0.5)) / N;
      angles.push(a);
      const kind = SIZES[p.building] && p.building !== 'house' ? p.building : E.BUILDING_KINDS[i % E.BUILDING_KINDS.length];
      placeBuilding(kind, { color: p.color || '#5ccfe6', sign: p.sign || p.title }, cx + Math.cos(a) * rx, cy + Math.sin(a) * ry,
        { type: 'project', pi: i, title: p.title, color: p.color || '#5ccfe6' });
    });

    /* ---------- 3. plaza y fuente ---------- */
    const PRX = 31, PRY = 14;
    const plazaD = (x, y) => Math.sqrt(((x - cx) / PRX) ** 2 + ((y - cy) / PRY) ** 2);
    for (let y = cy - PRY - 2; y <= cy + PRY + 2; y++) for (let x = cx - PRX - 3; x <= cx + PRX + 3; x++) if (inb(x, y) && plazaD(x, y) < 1) { T[idx(x, y)] = 5; reserve[idx(x, y)] = 1; }
    reserveRect(cx - PRX - 5, cy - PRY - 3, PRX * 2 + 10, PRY * 2 + 6, 0, 0);

    /* ---------- 4. lago ---------- */
    const all = angles.map((a) => ((a * 180) / Math.PI + 360) % 360).concat([270]).sort((a, b) => a - b);
    let best = 90, bestScore = -1e9;
    for (let i = 0; i < all.length; i++) {
      const a0 = all[i], a1 = i + 1 < all.length ? all[i + 1] : all[0] + 360;
      const gap = a1 - a0, mid = (a0 + gap / 2) % 360;
      const score = gap * 0.6 - Math.abs(((mid - 90 + 540) % 360) - 180) * 1.2;
      if (gap > 35 && score > bestScore) { bestScore = score; best = mid; }
    }
    const la = (best * Math.PI) / 180;
    const LX = Math.round(cx + Math.cos(la) * rx * 0.55), LY = Math.round(cy + Math.sin(la) * ry * 0.66);
    function carveLake(lx, ly, a, b, wob) {
      for (let y = Math.floor(ly - b * 1.5); y <= ly + b * 1.5; y++)
        for (let x = Math.floor(lx - a * 1.5); x <= lx + a * 1.5; x++) {
          if (!inb(x, y)) continue;
          const k = idx(x, y);
          if (solid[k] && T[k] !== 2 || T[k] === 5) continue;
          const d = Math.sqrt(((x - lx) / a) ** 2 + ((y - ly) / b) ** 2) + (noise3(x * 0.06, y * 0.11) - 0.5) * wob;
          if (d < 1) { T[k] = 2; solid[k] = 1; reserve[k] = 1; }
          else if (d < 1.2 && T[k] !== 2) { T[k] = 3; reserve[k] = 1; }
        }
    }
    carveLake(LX, LY, 36, 16, 0.5);
    for (let tries = 0, made = 0; tries < 400 && made < 2; tries++) {
      const px = 40 + Math.floor(rng() * (W - 80)), py = 25 + Math.floor(rng() * (H - 50));
      const a = 10 + rng() * 6, b = 4 + rng() * 2.5;
      let ok = true;
      for (let y = Math.floor(py - b - 8); y <= py + b + 8 && ok; y += 2)
        for (let x = Math.floor(px - a - 14); x <= px + a + 14; x += 2) if (!inb(x, y) || reserve[idx(x, y)]) { ok = false; break; }
      if (!ok) continue;
      carveLake(px, py, a, b, 0.3); made++;
    }

    /* ---------- 5. caminos (A* con coste orgánico) ---------- */
    const isPath = new Uint8Array(S);
    function route(sx, sy, goal, gx, gy) {
      const dist = new Float64Array(S).fill(Infinity), prev = new Int32Array(S).fill(-1);
      const hp = new Heap(), s0 = idx(sx, sy);
      dist[s0] = 0; hp.push(0, s0);
      const hh = (x, y) => (Math.abs(x - gx) + Math.abs(y - gy) * 1.6) * 0.5;
      while (hp.size) {
        const k = hp.pop(), x = k % W, y = (k / W) | 0, d = dist[k];
        if (goal(x, y)) {
          const out = []; let c = k;
          while (c >= 0) { out.push([c % W, (c / W) | 0]); c = prev[c]; }
          return out.reverse();
        }
        for (let dd = 0; dd < 4; dd++) {
          const nx = x + (dd === 0 ? 1 : dd === 1 ? -1 : 0), ny = y + (dd === 2 ? 1 : dd === 3 ? -1 : 0);
          if (nx < 8 || ny < 6 || nx > W - 9 || ny > H - 7) continue;
          const nk = idx(nx, ny);
          let blocked = false;
          for (let o = -5; o <= 5 && !blocked; o++) { const kk = idx(nx + o, ny); if (solid[kk] && T[kk] !== 2) blocked = true; }
          if (blocked) continue;
          let c = 1 + noise2(nx * 0.03, ny * 0.06) * 2.5;
          if (isPath[nk]) c = 0.3;
          if (T[nk] === 2) c = 40;
          if (T[nk] === 3) c += 1.5;
          if (dd >= 2) c *= 1.6;
          const nd = d + c;
          if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; hp.push(nd + hh(nx, ny), nk); }
        }
      }
      return [];
    }
    function paintPath(p) {
      for (const [x, y] of p) {
        const wv = 3 + Math.round(noise3(x * 0.1, y * 0.2) * 2);
        for (let oy = -1; oy <= 1; oy++)
          for (let o = -wv; o <= wv; o++) {
            const nx = x + o, ny = y + oy;
            if (!inb(nx, ny)) continue;
            const k = idx(nx, ny);
            if (T[k] === 5 || (solid[k] && T[k] !== 2)) continue;
            if (T[k] === 2) { T[k] = 6; solid[k] = 0; }
            else if (T[k] !== 6) T[k] = 4;
            isPath[k] = 1; reserve[k] = 1;
          }
      }
    }
    const allPaths = [];
    const inPlaza = (x, y) => plazaD(x, y) < 0.85;
    buildings.slice().sort((a, b) => Math.hypot(a.door.x - cx, a.door.y - cy) - Math.hypot(b.door.x - cx, b.door.y - cy)).forEach((b) => {
      const sy = b.y + b.h + 1;
      const seg = [];
      for (let y = b.door.y + 1; y < sy; y++) seg.push([b.door.x, y]);
      const p = seg.concat(route(b.door.x, sy, inPlaza, cx, cy));
      paintPath(p); allPaths.push(p);
    });

    // muelle de pesca
    let pier = null;
    {
      const dx = LX - cx, dy = LY - cy;
      const vertical = Math.abs(dy) * 1.85 > Math.abs(dx);
      const len = Math.hypot(dx, dy);
      let fx = cx, fy = cy, sx = cx, sy = cy;
      for (let s = 0; s < 600; s++) {
        fx += (dx / len) * 0.5; fy += (dy / len) * 0.5;
        if (T[idx(Math.round(fx), Math.round(fy))] === 2) break;
        sx = Math.round(fx); sy = Math.round(fy);
      }
      const p = route(cx, cy + 8, (x, y) => Math.abs(x - sx) <= 1 && Math.abs(y - sy) <= 1, sx, sy);
      paintPath(p); allPaths.push(p);
      const stepX = vertical ? 0 : Math.sign(dx), stepY = vertical ? Math.sign(dy) : 0;
      let px = sx, py = sy;
      const cells = [];
      for (let s = 0; s < (vertical ? 9 : 18); s++) {
        px += stepX; py += stepY;
        for (let o = -3; o <= 3; o++) {
          const qx = vertical ? px + o : px, qy = vertical ? py : py + Math.round(o / 2);
          if (!inb(qx, qy)) continue;
          const k = idx(qx, qy);
          T[k] = 6; solid[k] = 0; isPath[k] = 1; reserve[k] = 1;
        }
        cells.push([px, py]);
      }
      const end = cells[cells.length - 1];
      pier = { x: end[0], y: end[1], vertical, bob: { x: end[0] + stepX * 6 + (vertical ? 2 : 0), y: end[1] + stepY * 4 + (vertical ? 0 : 1) } };
      objects.push({ type: 'fish', title: 'Muelle de pesca', cells: [[end[0], end[1]]], r: 3 });
    }

    /* ---------- 6. bosque ---------- */
    const forest = new Uint8Array(S);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = idx(x, y);
        if (reserve[k] || T[k] !== 0 || solid[k]) continue;
        const edge = Math.min(x, W - 1 - x, y * 1.85, (H - 1 - y) * 1.85);
        const thr = 22 + noise(x * 0.025, y * 0.045) * 30;
        const clump = noise2(x * 0.022 + 40, y * 0.04 + 40, 4);
        if (edge < thr || clump > 0.66) { forest[k] = 1; T[k] = 1; solid[k] = 1; }
      }
    // no dejar bosque pegado a zonas reservadas (respiro alrededor)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = idx(x, y);
      if (!forest[k]) continue;
      const edge = Math.min(x, W - 1 - x, y * 1.85, (H - 1 - y) * 1.85);
      if (edge < 14) continue;
      for (let j = -3; j <= 3; j += 3) for (let i = -7; i <= 7; i += 7) if (inb(x + i, y + j) && reserve[idx(x + i, y + j)]) { forest[k] = 0; T[k] = 0; solid[k] = 0; }
    }

    /* ---------- 7. pintar suelos ---------- */
    const shore = new Uint8Array(S).fill(30);
    {
      const q = [];
      for (let k = 0; k < S; k++) if (T[k] === 2) {
        const x = k % W, y = (k / W) | 0;
        if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => inb(x + a, y + b) && T[idx(x + a, y + b)] !== 2)) { shore[k] = 0; q.push(k); }
      }
      for (let h = 0; h < q.length; h++) {
        const k = q[h], x = k % W, y = (k / W) | 0;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + a, ny = y + b; if (!inb(nx, ny)) continue;
          const nk = idx(nx, ny);
          if (T[nk] === 2 && shore[nk] > shore[k] + 1) { shore[nk] = shore[k] + 1; q.push(nk); }
        }
      }
    }
    const FLOWERS = [MT.FLOWER_P, MT.FLOWER_Y, MT.FLOWER_W, MT.FLOWER_R, MT.FLOWER_V];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = idx(x, y), t = T[k], h = E.hash2(x, y, seed + 1), h2 = E.hash2(x, y, seed + 2);
        if (t === 0) {
          if (noise2(x * 0.06 - 20, y * 0.1 + 11) > 0.68 && h < 0.12) { mat[k] = FLOWERS[Math.floor(h2 * 5)]; alb[k] = 0.85; fch[k] = (h2 * 10 | 0) % 3 ? 42 : 111; }
          else if (h > 0.996) { mat[k] = MT.ROCK; alb[k] = 0.6; fch[k] = 46; }
        } else if (t === 1) {
          mat[k] = MT.MOSS; alb[k] = 0.1 + h * 0.2;
        } else if (t === 2) {
          mat[k] = MT.WATER; alb[k] = clamp(0.5 - shore[k] * 0.045, 0.06, 0.5);
          if (shore[k] <= 1 && h < 0.05) { mat[k] = MT.MOSS; alb[k] = 0.7; fch[k] = 111; }
        } else if (t === 3) {
          mat[k] = MT.SAND; alb[k] = 0.35 + noise(x * 0.2, y * 0.3) * 0.35 + (h - 0.5) * 0.2;
          if (h > 0.985) { mat[k] = MT.ROCK; alb[k] = 0.7; fch[k] = 111; }
        } else if (t === 4) {
          let edge = 0;
          for (const [a, b] of [[2, 0], [-2, 0], [0, 1], [0, -1]]) if (inb(x + a, y + b) && T[idx(x + a, y + b)] === 0) edge++;
          mat[k] = MT.DIRT; alb[k] = 0.3 + noise2(x * 0.15, y * 0.25) * 0.35 + (h - 0.5) * 0.25 - edge * 0.08;
          if (edge && h < 0.4) { mat[k] = MT.GRASS; alb[k] = 0.35 + h; }
          if (h > 0.985) { mat[k] = MT.ROCK; alb[k] = 0.65; fch[k] = h2 < 0.5 ? 111 : 46; }
        } else if (t === 5) {
          const d = plazaD(x, y);
          mat[k] = MT.STONE;
          if (d > 0.93) { alb[k] = 0.5 + h * 0.15; fch[k] = (x + y) % 2 ? 61 : 45; }
          else {
            // adoquines irregulares: cada piedra tiene su tono y un borde iluminado arriba
            const ty = y - cy + 300, row = Math.floor(ty / 2), off = (row % 3) * 2;
            const tx = x - cx + 300 + off, col = Math.floor(tx / 5);
            const jx = tx % 5, jy = ty % 2, sh = E.hash2(col, row, seed + 40);
            if (jx === 0) { alb[k] = 0.05; fch[k] = 0; }
            else {
              alb[k] = 0.24 + sh * 0.3 + (jy === 0 ? 0.12 : -0.06) + (jx === 1 ? 0.06 : jx === 4 ? -0.08 : 0) + (noise(x * 0.08, y * 0.15) - 0.5) * 0.2;
              fch[k] = jy === 1 && jx === 4 ? 46 : 0;
              if (h > 0.985) { mat[k] = MT.MOSS; alb[k] = 0.6; fch[k] = 44; }
            }
          }
        } else if (t === 6) {
          mat[k] = MT.WOOD; alb[k] = 0.4 + h * 0.25; fch[k] = pier && pier.vertical ? (x % 7 === 0 ? 124 : 61) : (y % 3 === 0 ? 61 : 124);
        }
      }

    // fuente
    {
      const frx = 12, fry = 5.5;
      for (let y = cy - 8; y <= cy + 7; y++)
        for (let x = cx - 14; x <= cx + 14; x++) {
          const ddx = (x - cx) / frx, ddy = (y - cy) / fry, d = Math.sqrt(ddx * ddx + ddy * ddy);
          if (d >= 1) continue;
          const k = idx(x, y);
          solid[k] = 1; T[k] = 8;
          if (d > 0.76) {
            const lam = E.lambert(ddx * 0.8, ddy * 0.6, 0.6);
            P(x, y, MT.STONE, 0.2 + lam * 0.6, d > 0.9 ? (ddy < 0 ? '▄' : '█') : '▓', cy + fry);
          } else { P(x, y, MT.WATER, 0.5, null); }
        }
      for (let y = cy - 4; y <= cy; y++) for (let x = cx - 1; x <= cx + 1; x++) P(x, y, MT.STONE, 0.35 + (x === cx - 1 ? 0.35 : x === cx ? 0.2 : 0), x === cx ? '|' : null, cy + 1);
      for (let x = cx - 4; x <= cx + 4; x++) P(x, cy - 5, MT.STONE, 0.6 - (x - cx) * 0.05, '=', cy + 1);
      P(cx - 5, cy - 5, MT.STONE, 0.55, '(', cy + 1); P(cx + 5, cy - 5, MT.STONE, 0.4, ')', cy + 1);
      emitters.push({ x: cx + 0.5, y: cy - 5.5, kind: 'fountain', t: 0 });
      light(cx + 0.5, cy - 2, 18, '#5fb8ff', 0.35);
    }

    /* ---------- 7b. suelo alrededor de los edificios (grava, matas) ---------- */
    buildings.forEach((b) => {
      for (let y = b.y + b.foot - 2; y <= b.y + b.h + 4; y++)
        for (let x = b.x - 5; x <= b.x + b.w + 4; x++) {
          if (!inb(x, y)) continue;
          const k = idx(x, y);
          if (T[k] !== 0 || solid[k]) continue;
          const dx = Math.max(b.x - x, x - (b.x + b.w - 1), 0), dy = Math.max(y - (b.y + b.h - 1), 0);
          const d = dx / 4 + dy / 3.2, n = noise3(x * 0.35, y * 0.6), h = E.hash2(x, y, seed + 9);
          if (d < 0.55 + (n - 0.5) * 0.9) {
            mat[k] = MT.DIRT; alb[k] = 0.22 + h * 0.22 + n * 0.1;
            fch[k] = h < 0.18 ? 46 : h < 0.26 ? 44 : h > 0.97 ? 111 : 0;
          } else if (d < 1.1 + (n - 0.5)) {
            if (h < 0.45) { mat[k] = MT.TALL; alb[k] = 0.4 + h * 0.6; } else alb[k] *= 0.85;
          }
        }
    });

    /* ---------- 8. edificios: dibujo ---------- */
    function builder(b) {
      const base = b.y + b.h - 0.5;
      const o = {
        c(x, y, m, a, ch) {
          const k = P(b.x + x, b.y + y, m, a, ch, base);
          if (k >= 0) { occ[k] = b.bi; T[k] = 7; emT[k] = 0; }
          return k;
        },
        e(x, y, hex, type, ch, m, a) { const k = o.c(x, y, m === undefined ? MT.DARK : m, a === undefined ? 0.2 : a, ch); EM(k, hex, type); return k; },
        rect(x, y, w, h, fn) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) fn(x + i, y + j, i, j); },
        text(x0, x1, y, str, hex, type, m) {
          const t = (str || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const s = t.slice(0, x1 - x0 + 1), st = x0 + Math.floor((x1 - x0 + 1 - s.length) / 2);
          for (let i = 0; i < s.length; i++) if (s[i] !== ' ') { if (hex) o.e(st + i, y, hex, type || 5, s[i], m, 0.1); else o.c(st + i, y, m, 0.08, s[i]); }
        },
        light(x, y, r, hex, i, kind) { light(b.x + x, b.y + y, r, hex, i, kind); },
        emit(x, y, kind) { emitters.push({ x: b.x + x, y: b.y + y, kind: kind || 'smoke', t: rng() }); },
        win(x, y, w, h, hex, frameM) {
          // ventana con marco y parteluz
          const fm = frameM === undefined ? MT.WOOD : frameM;
          for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
            const edgeX = i === 0 || i === w - 1, edgeY = j === 0 || j === h - 1;
            if (edgeX || edgeY) o.c(x + i, y + j, fm, 0.35, edgeY ? (edgeX ? '+' : '-') : '|');
            else if (i === (w >> 1) || j === (h >> 1)) o.c(x + i, y + j, fm, 0.25, i === (w >> 1) && j === (h >> 1) ? '+' : i === (w >> 1) ? '|' : '-');
            else o.e(x + i, y + j, hex, 2, (i + j) % 2 ? '#' : '%', MT.GLASS, 0.6);
          }
          o.light(x + w / 2, y + h + 1.5, 14 + w, hex, 0.55);
        }
      };
      return o;
    }
    const wallA = (x, y, w) => 0.55 - (x / w) * 0.2; // la luz viene de la izquierda

    const STYLES = {
      house(b, o) {
        const w = b.w, cxr = 23;
        const R = E.colorMat(b.opts.color || '#b8553c', ' .:;=#%');
        // chimenea
        o.rect(31, 2, 4, 8, (x, y, i) => o.c(x, y, MT.BRICK, 0.55 - i * 0.1, (x + y) % 2 ? '=' : '#'));
        o.rect(30, 1, 6, 1, (x, y) => o.c(x, y, MT.METAL, 0.4, '_'));
        o.emit(32.5, 0.5, 'smoke');
        // tejado a dos aguas
        for (let y = 0; y <= 13; y++) {
          const hw = Math.min(23, 2 + y * 1.62);
          for (let x = Math.ceil(cxr - hw); x <= Math.floor(cxr + hw - 1); x++) {
            const left = x < cxr;
            const lam = E.lambert(left ? -0.55 : 0.55, -0.45, 0.7);
            const course = y % 2 === 1, joint = (x + (Math.floor(y / 2) % 2) * 2) % 4 === 0;
            let a = 0.15 + lam * 0.8 + (E.hash2(x, y, 3) - 0.5) * 0.12;
            let ch = null;
            if (course) { a *= 0.6; ch = '_'; } else if (joint) { a *= 0.7; ch = left ? '/' : '\\'; }
            if (x <= Math.ceil(cxr - hw) + 1) ch = '/';
            if (x >= Math.floor(cxr + hw - 1) - 1) ch = '\\';
            if (y === 0) ch = '^';
            o.c(x, y, R, a, ch);
          }
        }
        o.rect(1, 14, 44, 1, (x, y) => o.c(x, y, MT.WOOD, 0.15, '='));
        // paredes con listones
        o.rect(2, 15, 42, 11, (x, y, i, j) => o.c(x, y, MT.PLASTER, wallA(i, j, 42) + (j % 2 ? -0.12 : 0), j % 2 ? '-' : null));
        o.rect(2, 15, 1, 11, (x, y) => o.c(x, y, MT.WOOD, 0.5, '|'));
        o.rect(43, 15, 1, 11, (x, y) => o.c(x, y, MT.WOOD, 0.25, '|'));
        o.rect(2, 25, 42, 1, (x, y) => o.c(x, y, MT.STONE, 0.3, '='));
        o.win(6, 17, 10, 5, WARM); o.win(30, 17, 10, 5, WARM);
        o.rect(6, 22, 10, 1, (x, y, i) => o.c(x, y, i % 2 ? MT.FLOWER_P : MT.LEAF, 0.7, i % 2 ? '*' : '"'));
        o.rect(30, 22, 10, 1, (x, y, i) => o.c(x, y, i % 2 ? MT.FLOWER_Y : MT.LEAF, 0.7, i % 2 ? '*' : '"'));
        // puerta
        o.rect(20, 18, 7, 8, (x, y, i, j) => o.c(x, y, MT.WOOD, 0.3 + (i === 1 ? 0.15 : 0), j === 0 ? '_' : i === 0 || i === 6 ? '|' : i % 2 ? '|' : ':'));
        o.e(24, 22, '#ffd27a', 1, 'o', MT.METAL, 0.6);
        o.e(18, 19, '#ffcf6b', 2, '¤', MT.METAL); o.light(18.5, 20, 16, WARM, 0.8, 1);
        o.e(28, 19, '#ffcf6b', 2, '¤', MT.METAL); o.light(28.5, 20, 16, WARM, 0.8, 1);
      },
      shop(b, o) {
        const A = b.opts.color, AM = E.colorMat(A, ' .:=#%');
        o.rect(0, 0, 44, 3, (x, y, i, j) => o.c(x, y, AM, j === 0 ? 0.55 : 0.3, j === 2 ? '=' : null));
        o.rect(4, 3, 36, 3, (x, y, i, j) => o.c(x, y, MT.DARK, 0.15, j === 0 || j === 2 ? '-' : null));
        o.text(5, 38, 4, b.opts.sign, E.shade(A, 1.35), 5);
        o.light(22, 6, 22, A, 0.6);
        o.rect(0, 3, 4, 19, (x, y, i) => o.c(x, y, MT.PLASTER, 0.5 - i * 0.05));
        o.rect(40, 3, 4, 19, (x, y, i) => o.c(x, y, MT.PLASTER, 0.3 - i * 0.03));
        o.rect(4, 6, 36, 16, (x, y, i, j) => o.c(x, y, MT.PLASTER, wallA(i, j, 36)));
        // toldo a rayas
        o.rect(1, 7, 42, 4, (x, y, i, j) => {
          const stripe = Math.floor(i / 3) % 2 === 0;
          o.c(x, y, stripe ? AM : MT.PLASTER, 0.65 - j * 0.12, j === 3 ? (i % 3 === 1 ? 'v' : '\'') : '\\');
        });
        // escaparates
        [[3, 16], [27, 40]].forEach(([a, z]) => {
          o.rect(a, 12, z - a + 1, 8, (x, y, i, j) => {
            const ew = z - a;
            if (j === 0 || j === 7 || i === 0 || i === ew) o.c(x, y, MT.METAL, 0.4, j === 0 || j === 7 ? '=' : '|');
            else if (j === 6) o.c(x, y, MT.WOOD, 0.5, '=');
            else if (j >= 4) o.e(x, y, ['#ff7a6a', '#6ac0ff', '#9ae06a', '#ffd25a', '#c49aff'][(i * 3 + j) % 5], 1, ['o', '#', '[', ']', '&'][(i + j) % 5], MT.GLASS, 0.5);
            else o.e(x, y, '#ffe2a8', 2, (i + j) % 3 === 0 ? '/' : ' ', MT.GLASS, 0.5);
          });
          o.light((a + z) / 2, 21, 20, '#ffd690', 0.6);
        });
        o.rect(19, 12, 6, 10, (x, y, i, j) => {
          if (i === 0 || i === 5) o.c(x, y, MT.METAL, 0.35, '|');
          else if (j < 4) o.e(x, y, '#ffe2a8', 2, j === 0 ? '-' : ' ', MT.GLASS);
          else o.c(x, y, MT.WOOD, 0.35, i % 2 ? '|' : ':');
        });
        o.e(23, 17, '#ffd27a', 1, 'o', MT.METAL);
        o.rect(0, 21, 44, 1, (x, y, i) => { if (i < 19 || i > 24) o.c(x, y, MT.STONE, 0.3, '='); });
      },
      lab(b, o) {
        const A = b.opts.color, AM = E.colorMat(A, ' .:;=#%@');
        o.rect(13, 1, 2, 6, (x, y, i) => o.c(x, y, MT.METAL, 0.6 - i * 0.3, '|'));
        o.rect(10, 4, 8, 1, (x, y) => o.c(x, y, MT.METAL, 0.45, '-'));
        o.e(13, 0, '#ff3030', 4, '*', MT.METAL); o.e(14, 0, '#ff3030', 4, '*', MT.METAL);
        o.light(14, 0.5, 14, '#ff3030', 0.8, 2);
        for (let y = 6; y <= 16; y++) {
          const dy = (16.5 - y) / 10.5;
          const hw = Math.sqrt(Math.max(0, 1 - dy * dy)) * 13.5;
          for (let x = Math.ceil(13.5 - hw); x <= Math.floor(13.5 + hw); x++) {
            const nx = (x - 13.5) / 13.5, ny = -dy;
            const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny * 0.6));
            const lam = E.lambert(nx, ny, nz);
            o.c(x, y, AM, 0.08 + lam * 0.95, (x % 4 === 0) ? '|' : null);
          }
        }
        o.rect(0, 17, 28, 1, (x, y) => o.c(x, y, MT.DARK, 0.3, '='));
        o.rect(1, 18, 26, 18, (x, y, i, j) => {
          const nx = (i - 12.5) / 13;
          o.c(x, y, MT.METAL, 0.15 + E.lambert(nx, 0, Math.sqrt(1 - nx * nx)) * 0.65, j % 5 === 0 ? '-' : null);
        });
        [[4, 19], [17, 19], [4, 24], [17, 24], [4, 29], [17, 29]].forEach(([x, y]) => o.win(x, y, 7, 4, COOL, MT.DARK));
        o.rect(10, 29, 8, 7, (x, y, i, j) => {
          if (i === 0 || i === 7 || j === 0) o.c(x, y, AM, 0.6, j === 0 ? '=' : '|');
          else o.e(x, y, '#5ad0ff', 2, i === 3 || i === 4 ? '|' : ':', MT.GLASSC, 0.3);
        });
        o.light(14, 37, 18, '#5ad0ff', 0.55);
      },
      datacenter(b, o) {
        const A = b.opts.color;
        [[6, 15], [36, 45]].forEach(([a, z]) => {
          o.rect(a, 0, z - a + 1, 4, (x, y, i, j) => {
            const fan = j >= 1 && j <= 2 && (i === 2 || i === 7);
            o.c(x, y, MT.METAL, 0.55 - i * 0.03 - j * 0.05, fan ? '@' : j === 0 ? '_' : i % 2 ? ':' : null);
          });
        });
        o.rect(0, 4, 52, 2, (x, y, i, j) => o.c(x, y, MT.METAL, j === 0 ? 0.55 : 0.3, '='));
        o.rect(0, 6, 52, 16, (x, y, i, j) => o.c(x, y, MT.DARK, 0.55 - i * 0.006, i % 3 === 0 ? '|' : null));
        o.rect(15, 7, 22, 3, (x, y, i, j) => o.c(x, y, MT.VOID, 0, j === 1 ? null : '-'));
        o.text(15, 36, 8, b.opts.sign, E.shade(A, 1.3), 5);
        o.light(26, 9, 20, A, 0.55);
        [[3, 20], [32, 49]].forEach(([a, z]) => {
          o.rect(a, 11, z - a + 1, 9, (x, y, i, j) => {
            const ew = z - a;
            if (j === 0 || j === 8 || i === 0 || i === ew) o.c(x, y, MT.METAL, 0.35, j === 0 || j === 8 ? '=' : '|');
            else if (i % 6 === 0) o.c(x, y, MT.DARK, 0.2, '|');
            else if ((i + j) % 2 === 0) o.e(x, y, (i * 7 + j) % 5 === 0 ? '#ffb340' : '#3dff7a', 3, '.', MT.VOID, 0);
            else o.c(x, y, MT.VOID, 0, null);
          });
          o.light((a + z) / 2, 21, 20, '#3dff7a', 0.35);
        });
        o.rect(23, 12, 7, 10, (x, y, i) => {
          if (i === 0 || i === 6) o.c(x, y, MT.METAL, 0.45, '|');
          else o.e(x, y, '#4ab8ff', 2, i === 3 ? '|' : ' ', MT.GLASSC, 0.2);
        });
        o.light(26.5, 23, 14, '#4ab8ff', 0.5);
      },
      library(b, o) {
        const A = b.opts.color, AM = E.colorMat(A, ' .:;=#%');
        for (let y = 0; y <= 7; y++) {
          const hw = Math.min(24, 4 + y * 2.9);
          for (let x = Math.ceil(24 - hw); x < Math.floor(24 + hw); x++) {
            const inner = Math.abs(x - 23.5) < hw - 5 && y >= 2;
            const left = x < 24;
            o.c(x, y, inner ? AM : MT.STONE, inner ? 0.3 : 0.4 + (left ? 0.35 : 0.1), !inner ? (left ? '/' : '\\') : null);
          }
        }
        o.e(23, 5, '#ffd56a', 6, '*', AM); o.e(24, 5, '#ffd56a', 6, '*', AM);
        o.light(24, 5, 12, '#ffd56a', 0.5);
        o.rect(0, 8, 48, 2, (x, y, i, j) => o.c(x, y, MT.STONE, j === 0 ? 0.75 : 0.45, j === 1 ? (i % 2 ? '|' : '_') : '='));
        o.rect(1, 10, 46, 2, (x, y, i) => o.c(x, y, MT.STONE, 0.62 - i * 0.005));
        o.text(2, 45, 10, b.opts.sign, null, 0, MT.DARK);
        o.rect(1, 12, 46, 10, (x, y) => o.c(x, y, MT.DARK, 0.12));
        [[8, 14], [35, 14]].forEach(([x, y]) => o.win(x, y, 6, 6, WARM, MT.STONE));
        [4, 15, 32, 43].forEach((c) => o.rect(c - 1, 12, 3, 10, (x, y, i) => o.c(x, y, MT.STONE, [0.85, 0.6, 0.3][i], i === 1 ? '|' : null)));
        o.rect(19, 13, 10, 9, (x, y, i, j) => {
          if (j === 0) o.c(x, y, AM, 0.6, '_');
          else if (i === 0 || i === 9) o.c(x, y, AM, 0.5, '|');
          else o.c(x, y, MT.WOOD, 0.25 + (i === 4 || i === 5 ? 0 : 0.1), i === 4 || i === 5 ? '|' : (i + j) % 3 ? ':' : '#');
        });
        o.e(23, 17, '#ffd27a', 1, 'o', MT.METAL); o.e(26, 17, '#ffd27a', 1, 'o', MT.METAL);
        for (let s = 0; s < 4; s++) o.rect(10 - s * 3, 22 + s, 28 + s * 6, 1, (x, y, i) => o.c(x, y, MT.STONE, 0.7 - s * 0.1 - (i / (28 + s * 6)) * 0.2, '_'));
        o.e(17, 18, '#ffcf6b', 2, '¤', MT.METAL); o.e(30, 18, '#ffcf6b', 2, '¤', MT.METAL);
        o.light(17.5, 19, 15, WARM, 0.75, 1); o.light(30.5, 19, 15, WARM, 0.75, 1);
      },
      workshop(b, o) {
        const A = b.opts.color;
        o.rect(44, 0, 5, 26, (x, y, i) => o.c(x, y, MT.BRICK, 0.6 - i * 0.12, (x + y) % 2 ? '=' : '#'));
        o.rect(43, 0, 7, 1, (x, y) => o.c(x, y, MT.METAL, 0.5, '_'));
        o.emit(46.5, -0.5, 'smoke'); o.emit(46.5, -0.5, 'spark');
        for (let t = 0; t < 3; t++) {
          const x0 = 1 + t * 14;
          for (let i = 0; i < 14; i++) {
            const top = 4 + Math.floor(i * 0.55);
            for (let y = top; y <= 11; y++) {
              if (i < 2) { if (y === top) o.c(x0 + i, y, MT.METAL, 0.5, '_'); else o.e(x0 + i, y, '#cfefff', 2, '|', MT.GLASSC, 0.3); }
              else o.c(x0 + i, y, MT.METAL, (y === top ? 0.7 : 0.35) - i * 0.012, y === top ? '\\' : i % 2 ? '|' : null);
            }
          }
          o.light(x0 + 1, 9, 10, '#cfefff', 0.35);
        }
        o.rect(0, 12, 44, 14, (x, y, i, j) => {
          const joint = (i + (j % 2) * 2) % 4 === 0;
          o.c(x, y, MT.BRICK, (joint ? 0.15 : 0.45) + (E.hash2(x, y, 5) - 0.5) * 0.15 - i * 0.004, joint ? '|' : '_');
        });
        o.rect(5, 13, 34, 3, (x, y, i, j) => o.c(x, y, MT.DARK, 0.15, j === 1 ? null : '-'));
        o.text(5, 38, 14, b.opts.sign, E.shade(A, 1.3), 5);
        o.light(22, 15, 22, A, 0.55);
        o.rect(3, 17, 13, 9, (x, y, i, j) => {
          if (j === 8) o.e(x, y, '#ffb050', 2, '_', MT.GLASS, 0.4);
          else o.c(x, y, MT.METAL, 0.5 - j * 0.03, i === 0 || i === 12 ? '|' : '=');
        });
        o.light(9.5, 26.5, 16, WARM, 0.6);
        o.win(29, 17, 6, 5, WARM); o.win(37, 17, 6, 5, WARM);
        o.rect(19, 18, 7, 8, (x, y, i, j) => o.c(x, y, MT.WOOD, 0.35, j === 0 ? '_' : i === 0 || i === 6 ? '|' : i % 2 ? '|' : ':'));
        o.e(17, 19, '#ffcf6b', 2, '¤', MT.METAL); o.light(17.5, 20, 15, WARM, 0.7, 1);
      },
      observatory(b, o) {
        const A = b.opts.color, AM = E.colorMat(A, ' .:=#%');
        for (let y = 1; y <= 15; y++) {
          const dy = (15.5 - y) / 14.5;
          const hw = Math.sqrt(Math.max(0, 1 - dy * dy)) * 17.5;
          for (let x = Math.ceil(18.5 - hw); x <= Math.floor(18.5 + hw); x++) {
            const nx = (x - 18.5) / 17.5, ny = -dy;
            const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny * 0.7));
            const slit = x >= 17 && x <= 20 && y < 13;
            if (slit) o.c(x, y, MT.VOID, 0, (x + y) % 7 === 0 ? '.' : null);
            else o.c(x, y, MT.METAL, 0.05 + E.lambert(nx, ny, nz) * 1.0, Math.abs(x - 18.5) % 5 < 1 ? '|' : null);
          }
        }
        for (let s = 0; s < 6; s++) o.c(21 + s, 6 - s, MT.METAL, 0.85, '/');
        o.e(27, 0, '#ffffff', 6, '*', MT.VOID, 0);
        o.rect(0, 16, 38, 1, (x, y) => o.c(x, y, AM, 0.6, '='));
        o.rect(2, 17, 34, 13, (x, y, i, j) => {
          const joint = j % 3 === 0 || (i + (Math.floor(j / 3) % 2) * 3) % 6 === 0;
          o.c(x, y, MT.STONE, (joint ? 0.18 : 0.5) - i * 0.008, joint ? (j % 3 === 0 ? '_' : '|') : null);
        });
        [[7, 20], [28, 20]].forEach(([x, y]) => {
          o.c(x - 1, y, MT.STONE, 0.4, '('); o.c(x + 1, y, MT.STONE, 0.3, ')');
          o.e(x, y, COOL, 2, 'o', MT.GLASSC, 0.5);
          o.light(x + 0.5, y + 1, 12, COOL, 0.45);
        });
        o.rect(15, 22, 8, 8, (x, y, i, j) => {
          if (j === 0) o.c(x, y, AM, 0.7, i === 0 ? '/' : i === 7 ? '\\' : '_');
          else if (i === 0 || i === 7) o.c(x, y, AM, 0.5, '|');
          else o.c(x, y, MT.WOOD, 0.3, i % 2 ? '|' : ':');
        });
        o.e(13, 23, '#ffcf6b', 2, '¤', MT.METAL); o.light(13.5, 24, 15, WARM, 0.7, 1);
      }
    };

    /* ---------- 9. vegetación y objetos (pintados por profundidad) ---------- */
    const stampList = [];
    buildings.forEach((b) => stampList.push({ y: b.y + b.h, fn: () => STYLES[b.kind](b, builder(b)) }));

    const LEAFS = { green: MT.LEAF, pink: MT.PINK, autumn: MT.AUTUMN };
    function roundTree(tx, ty, r, kind, rr) {
      const m = LEAFS[kind] || MT.LEAF;
      const ryy = r * 0.5, trunkH = Math.round(r * 0.35) + 2;
      const ccx = tx + 0.5, ccy = ty - trunkH - ryy * 0.8;
      const lobes = [{ x: ccx, y: ccy, r }];
      const nl = 3 + Math.floor(rr() * 3);
      for (let i = 0; i < nl; i++) {
        const a = rr() * Math.PI * 2;
        lobes.push({ x: ccx + Math.cos(a) * r * 0.45, y: ccy + Math.sin(a) * ryy * 0.45, r: r * (0.5 + rr() * 0.25) });
      }
      const tw = r > 9 ? 3 : 2;
      for (let y = ty - trunkH - 1; y <= ty; y++)
        for (let i = 0; i < tw; i++) {
          const x = tx - (tw >> 1) + i;
          P(x, y, MT.TRUNK, 0.55 - i * 0.2, y === ty ? (i === 0 ? '/' : i === tw - 1 ? '\\' : '|') : '|', ty + 0.5);
        }
      for (let y = Math.floor(ccy - ryy * 1.6); y <= ccy + ryy * 1.5; y++)
        for (let x = Math.floor(ccx - r * 1.5); x <= ccx + r * 1.5; x++) {
          let bestH = -1, bn = null;
          for (const L of lobes) {
            const nx = (x + 0.5 - L.x) / L.r, ny = (y + 0.5 - L.y) / (L.r * 0.5);
            const d2 = nx * nx + ny * ny;
            if (d2 < 1) { const hgt = Math.sqrt(1 - d2) * L.r; if (hgt > bestH) { bestH = hgt; bn = [nx, ny, Math.sqrt(1 - d2)]; } }
          }
          if (!bn) continue;
          const cl = noise3(x * 0.35 + tx, y * 0.6 + ty);
          const lam = E.lambert(bn[0], bn[1], bn[2]);
          const a = 0.06 + lam * 0.8 + (cl - 0.5) * 0.45 - Math.max(0, (y - ccy) / (ryy * 2)) * 0.2;
          P(x, y, m, a, null, ty + 0.5);
          if (inb(x, y)) T[idx(x, y)] = Math.max(T[idx(x, y)], 0);
        }
      for (let i = 0; i < tw; i++) { const k = idx(tx - (tw >> 1) + i, ty); if (k >= 0) solid[k] = 1; }
      return { sx: tx + r * 0.6, sy: ty + 0.5, srx: r * 1.1, sry: r * 0.3 };
    }
    function pineTree(tx, ty, hgt, rr) {
      const trunk = 2, top = ty - trunk - hgt;
      for (let y = ty - trunk; y <= ty; y++) P(tx, y, MT.TRUNK, 0.4, '|', ty + 0.5);
      const tiers = 4;
      for (let y = top; y < ty - trunk; y++) {
        const p = (y - top) / hgt, tp = (p * tiers) % 1;
        const half = (hgt * 0.42) * (0.18 + 0.82 * (p * 0.55 + tp * 0.45));
        for (let x = Math.ceil(tx - half); x <= Math.floor(tx + half); x++) {
          const nx = (x - tx) / Math.max(1, half);
          const lam = E.lambert(nx * 0.8, -0.3 + tp * 0.5, 0.6);
          const edge = x <= Math.ceil(tx - half) ? '/' : x >= Math.floor(tx + half) ? '\\' : null;
          P(x, y, MT.PINE, 0.05 + lam * 0.85 + (noise3(x * 0.5, y * 0.7) - 0.5) * 0.3 - tp * 0.15, edge, ty + 0.5);
        }
      }
      P(tx, top - 1, MT.PINE, 0.7, '^', ty + 0.5);
      solid[idx(tx, ty)] = 1;
      return { sx: tx + hgt * 0.35, sy: ty + 0.5, srx: hgt * 0.5, sry: hgt * 0.15 };
    }
    function bush(x, y, rr) {
      const rx2 = 3 + rr() * 2, ry2 = 1.6;
      for (let j = -2; j <= 0; j++) for (let i = -5; i <= 5; i++) {
        const nx = i / rx2, ny = (j + 0.5) / ry2, d = nx * nx + ny * ny;
        if (d > 1) continue;
        const berry = rr() < 0.08;
        P(x + i, y + j, berry ? MT.FLOWER_R : MT.LEAF, berry ? 0.8 : 0.1 + E.lambert(nx, ny, Math.sqrt(1 - d)) * 0.8, berry ? 'o' : null, y + 0.5);
      }
      solid[idx(x, y)] = 1;
    }
    function rock(x, y, rr) {
      const rx2 = 2 + rr() * 2.5, ry2 = 1 + rr();
      for (let j = -2; j <= 0; j++) for (let i = -5; i <= 5; i++) {
        const nx = i / rx2, ny = (j + 0.5) / ry2, d = nx * nx + ny * ny;
        if (d > 1) continue;
        P(x + i, y + j, MT.ROCK, 0.05 + E.lambert(nx, ny, Math.sqrt(1 - d)) * 0.9, null, y + 0.5);
        solid[idx(x + i, y + j)] = 1;
      }
    }

    const shadows = [];
    // la copa de un árbol no puede tapar edificios, caminos ni la plaza
    const canopyFree = (x, y, hw, top) => {
      for (let j = y - top; j <= y; j += 2) for (let i = x - hw; i <= x + hw; i += 2) if (inb(i, j) && reserve[idx(i, j)]) return false;
      return true;
    };
    const treeRng = E.mulberry32(seed + 5);
    // bosque denso
    for (let y = 2; y < H + 18; y += 3)
      for (let x = -4; x < W + 4; x += 5) {
        const jx = x + Math.floor(treeRng() * 5), jy = y + Math.floor(treeRng() * 3);
        const inside = inb(jx, jy);
        if (inside && !forest[idx(jx, jy)]) continue;
        if (treeRng() < 0.25) continue;
        const r = treeRng(), sr = E.mulberry32((jx * 977 + jy * 131) | 0);
        if (inside && !canopyFree(jx, jy, r < 0.45 ? 8 : 14, r < 0.45 ? 24 : 18)) continue;
        if (r < 0.45) stampList.push({ y: jy, fn: () => shadows.push(pineTree(jx, jy, 12 + Math.floor(sr() * 10), sr)) });
        else stampList.push({ y: jy, fn: () => shadows.push(roundTree(jx, jy, 6 + sr() * 6, r < 0.9 ? 'green' : 'autumn', sr)) });
      }
    // árboles sueltos en praderas
    const freeOk = (x, y, mx, my) => {
      for (let j = -my; j <= my; j++) for (let i = -mx; i <= mx; i++) {
        if (!inb(x + i, y + j)) return false;
        const k = idx(x + i, y + j);
        if (reserve[k] || forest[k] || solid[k] || T[k] !== 0) return false;
      }
      return true;
    };
    const used = new Uint8Array(S);
    const markUsed = (x, y, mx, my) => { for (let j = -my; j <= my; j++) for (let i = -mx; i <= mx; i++) if (inb(x + i, y + j)) used[idx(x + i, y + j)] = 1; };
    const meadowTrees = Math.round(S / 900);
    for (let n = 0, tries = 0; n < meadowTrees && tries < meadowTrees * 30; tries++) {
      const x = 10 + Math.floor(rng() * (W - 20)), y = 20 + Math.floor(rng() * (H - 26));
      if (!freeOk(x, y, 3, 2) || used[idx(x, y)]) continue;
      const kind = rng(), sr = E.mulberry32((x * 31 + y * 7) | 0);
      if (!canopyFree(x, y, 14, 22)) continue;
      const near = Math.hypot(x - cx, (y - cy) * 1.8) < 110;
      markUsed(x, y, 12, 6);
      if (kind < 0.3) stampList.push({ y, fn: () => shadows.push(pineTree(x, y, 12 + Math.floor(sr() * 9), sr)) });
      else stampList.push({ y, fn: () => shadows.push(roundTree(x, y, 6 + sr() * 5, near && kind > 0.8 ? 'pink' : kind > 0.88 ? 'autumn' : 'green', sr)) });
      n++;
    }
    for (let n = 0, tries = 0; n < S / 700 && tries < 20000; tries++) {
      const x = 8 + Math.floor(rng() * (W - 16)), y = 8 + Math.floor(rng() * (H - 16));
      if (!freeOk(x, y, 6, 2) || used[idx(x, y)]) continue;
      markUsed(x, y, 7, 2);
      const sr = E.mulberry32((x * 13 + y * 101) | 0), isRock = rng() < 0.4;
      stampList.push({ y, fn: () => (isRock ? rock(x, y, sr) : bush(x, y, sr)) });
      n++;
    }

    // farolas a lo largo de los caminos y alrededor de la plaza
    const lamps = [];
    function lampPost(lx, ly) {
      stampList.push({
        y: ly, fn: () => {
          for (let y = ly - 6; y <= ly; y++) P(lx, y, MT.DARK, 0.45, y === ly ? '^' : '|', ly + 0.5);
          P(lx - 1, ly - 7, MT.DARK, 0.4, '[', ly + 0.5); P(lx + 1, ly - 7, MT.DARK, 0.3, ']', ly + 0.5);
          const k = P(lx, ly - 7, MT.GLASS, 0.9, 'o', ly + 0.5); EM(k, '#ffd890', 2);
          P(lx, ly - 8, MT.DARK, 0.5, '_', ly + 0.5);
          solid[idx(lx, ly)] = 1;
        }
      });
      lamps.push({ x: lx, y: ly - 7 });
      light(lx + 0.5, ly - 6.5, 26, '#ffbe6a', 0.95, 1);
    }
    allPaths.forEach((p) => {
      for (let i = 20; i < p.length - 10; i += 34) {
        const [x, y] = p[i];
        for (const side of [7, -7, 8, -8]) {
          const lx = x + side;
          if (!freeOk(lx, y, 1, 1)) continue;
          if (lamps.some((l) => Math.abs(l.x - lx) < 20 && Math.abs(l.y - y) < 10)) break;
          lampPost(lx, y);
          break;
        }
      }
    });
    [[-24, -8], [24, -8], [-24, 10], [24, 10]].forEach(([dx, dy]) => {
      const lx = cx + dx, ly = cy + dy;
      if (!isPath[idx(lx, ly)]) { solid[idx(lx, ly)] = 1; lampPost(lx, ly); }
    });

    // objetos interactivos
    function sign(x, y) {
      stampList.push({
        y: y, fn: () => {
          for (let i = -3; i <= 3; i++) for (let j = -4; j <= -2; j++) P(x + i, y + j, MT.WOOD, 0.55 - i * 0.04 - (j === -2 ? 0.15 : 0), j === -3 ? (i === 0 ? '?' : '=') : j === -4 ? '_' : '-', y + 0.5);
          P(x, y - 1, MT.WOOD, 0.35, '|', y + 0.5); P(x, y, MT.WOOD, 0.3, '|', y + 0.5);
        }
      });
      for (let i = -3; i <= 3; i++) solid[idx(x + i, y)] = 1;
      objects.push({ type: 'sign', title: 'Cartel', cells: [[x, y]], r: 5 });
    }
    sign(cx + 13, cy + 10);
    {
      const x0 = cx - 26, y0 = cy + 1;
      stampList.push({
        y: y0, fn: () => {
          for (let i = 0; i < 11; i++) for (let j = -6; j <= -2; j++) {
            const edge = i === 0 || i === 10 || j === -6 || j === -2;
            const paper = !edge && (i === 2 || i === 3 || i === 6 || i === 7 || i === 8) && j !== -4;
            P(x0 + i, y0 + j, edge ? MT.WOOD : paper ? MT.PLASTER : MT.WOOD, edge ? 0.4 : paper ? 0.85 : 0.25, edge ? (j === -6 || j === -2 ? '=' : '|') : paper ? (j === -5 ? '~' : '-') : null, y0 + 0.5);
          }
          P(x0 + 1, y0 - 1, MT.WOOD, 0.35, '|', y0 + 0.5); P(x0 + 9, y0 - 1, MT.WOOD, 0.3, '|', y0 + 0.5);
          P(x0 + 1, y0, MT.WOOD, 0.35, '|', y0 + 0.5); P(x0 + 9, y0, MT.WOOD, 0.3, '|', y0 + 0.5);
        }
      });
      for (let i = 0; i < 11; i++) solid[idx(x0 + i, y0)] = 1;
      objects.push({ type: 'board', title: 'Tablón · CV', cells: [[x0 + 5, y0]], r: 6 });
    }
    {
      const x = cx + 26, y = cy + 1;
      stampList.push({
        y: y, fn: () => {
          for (let i = -1; i <= 1; i++) for (let j = -4; j <= -2; j++) P(x + i, y + j, MT.FLOWER_R, j === -4 ? 0.75 : 0.5 - i * 0.12, j === -3 && i === 0 ? '=' : j === -4 ? '_' : null, y + 0.5);
          P(x, y - 1, MT.DARK, 0.45, '|', y + 0.5); P(x, y, MT.DARK, 0.4, '|', y + 0.5);
          P(x + 2, y - 4, MT.FLOWER_Y, 0.8, '>', y + 0.5);
        }
      });
      for (let i = -1; i <= 1; i++) solid[idx(x + i, y)] = 1;
      objects.push({ type: 'mail', title: 'Buzón · Contacto', cells: [[x, y]], r: 4 });
    }

    let cat = null;
    /* ---------- 9a. mobiliario de la plaza y detalles de pradera ---------- */
    const plazaFree = (x0, y0, w, h) => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = idx(x0 + i, y0 - j); if (T[k] !== 5 || solid[k] || isPath[k]) return false; }
      return true;
    };
    [[cx - 18, cy - 9], [cx + 13, cy - 9], [cx - 18, cy + 9], [cx + 3, cy + 12]].forEach(([x, y], i) => {
      if (i < 3 && plazaFree(x, y, 6, 2)) {
        if (!cat) { cat = { x: x + 1, y: y - 1 }; objects.push({ type: 'cat', title: 'Gato', cells: [[x + 2, y]], r: 4 }); }
        for (let c = 0; c < 6; c++) { solid[idx(x + c, y)] = 1; T[idx(x + c, y)] = 8; }
        stampList.push({ y, fn: () => { for (let c = 0; c < 6; c++) { P(x + c, y - 1, MT.WOOD, 0.8 - c * 0.07, c === 0 || c === 5 ? '╓' : '═', y + 0.5); P(x + c, y, MT.WOOD, 0.45 - c * 0.04, c === 0 || c === 5 ? '║' : c % 2 ? '_' : null, y + 0.5); } } });
      } else if (plazaFree(x, y, 5, 3)) {
        for (let c = 0; c < 5; c++) { solid[idx(x + c, y)] = 1; T[idx(x + c, y)] = 8; }
        stampList.push({ y, fn: () => {
          for (let c = 0; c < 5; c++) {
            P(x + c, y, MT.STONE, 0.6 - c * 0.08, c === 0 || c === 4 ? '|' : '_', y + 0.5);
            P(x + c, y - 1, c % 2 ? MT.FLOWER_P : MT.FLOWER_Y, 0.85, c % 2 ? '*' : 'o', y + 0.5);
            P(x + c, y - 2, MT.LEAF, 0.5 + c * 0.05, c === 2 ? '♣' : '"', y + 0.5);
          }
        } });
      }
    });
    const DETAILS = {
      stump(x, y) {
        P(x - 1, y - 1, MT.WOOD, 0.85, '(', y + 0.5); P(x, y - 1, MT.WOOD, 0.95, '@', y + 0.5); P(x + 1, y - 1, MT.WOOD, 0.7, ')', y + 0.5);
        P(x - 2, y, MT.TRUNK, 0.6, '/', y + 0.5); P(x - 1, y, MT.TRUNK, 0.55, '|', y + 0.5); P(x, y, MT.TRUNK, 0.45, '|', y + 0.5); P(x + 1, y, MT.TRUNK, 0.35, '|', y + 0.5); P(x + 2, y, MT.TRUNK, 0.3, '\\', y + 0.5);
        solid[idx(x, y)] = 1;
      },
      log(x, y) {
        for (let c = -4; c <= 3; c++) P(x + c, y, MT.TRUNK, 0.35 + (c + 4) * 0.04, c === -4 ? '(' : c === 3 ? ')' : '=', y + 0.5);
        for (let c = -3; c <= 2; c++) P(x + c, y - 1, MT.TRUNK, 0.6, '_', y + 0.5);
        P(x - 4, y, MT.WOOD, 0.9, '@', y + 0.5);
        P(x + 1, y - 2, MT.MOSS, 0.7, ',', y + 0.5);
        for (let c = -4; c <= 3; c++) solid[idx(x + c, y)] = 1;
      },
      shrooms(x, y, rr) {
        for (let i = 0; i < 4; i++) {
          const ox = x + Math.round((rr() - 0.5) * 7), oy = y + Math.round((rr() - 0.5) * 2);
          P(ox, oy, rr() < 0.6 ? MT.FLOWER_R : MT.SAND, 0.85, rr() < 0.5 ? '♠' : 'ɵ', oy + 0.5);
        }
      },
      clover(x, y, rr) {
        for (let i = 0; i < 10; i++) { const ox = x + Math.round((rr() - 0.5) * 9), oy = y + Math.round((rr() - 0.5) * 3); P(ox, oy, MT.TALL, 0.7 + rr() * 0.3, rr() < 0.3 ? '♣' : '%', oy + 0.5); }
      }
    };
    for (let n = 0, tries = 0; n < S / 1400 && tries < 30000; tries++) {
      const x = 8 + Math.floor(rng() * (W - 16)), y = 8 + Math.floor(rng() * (H - 16));
      if (!freeOk(x, y, 5, 2) || used[idx(x, y)]) continue;
      markUsed(x, y, 6, 2);
      const r = rng(), kind = r < 0.22 ? 'stump' : r < 0.4 ? 'log' : r < 0.65 ? 'shrooms' : 'clover';
      const sr = E.mulberry32((x * 17 + y * 3) | 0);
      stampList.push({ y, fn: () => DETAILS[kind](x, y, sr) });
      n++;
    }
    // hojas caídas bajo los árboles de otoño y piedrecitas en los caminos
    for (let k = 0; k < S; k++) {
      if (T[k] === 4 && mat[k] === MT.DIRT && E.hash2(k, 7, seed) < 0.025) { fch[k] = E.hash2(k, 8, seed) < 0.5 ? 46 : 176; alb[k] = 0.75; }
    }

    /* ---------- 9a'. minijuegos: máquina recreativa y caseta de caza-bugs ---------- */
    const nearAnyBuilding = (x, y) => buildings.some((b) => x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 2 && y <= b.y + b.h + 7);
    function findSpot(px, py, w, h) {
      for (let r = 0; r < 40; r++)
        for (let a = 0; a < 16; a++) {
          const x0 = Math.round(px + Math.cos((a / 16) * Math.PI * 2) * r * 1.6 - w / 2), y = Math.round(py + Math.sin((a / 16) * Math.PI * 2) * r * 0.7);
          let ok = true;
          for (let j = -h; j <= 2 && ok; j++) for (let i = -1; i <= w; i++) {
            const x = x0 + i, yy = y + j;
            if (!inb(x, yy)) { ok = false; break; }
            const k = idx(x, yy);
            if (j <= 0 && (T[k] !== 0 || solid[k] || isPath[k] || nearAnyBuilding(x, yy))) { ok = false; break; }
            if (j > 0 && solid[k]) { ok = false; break; }
          }
          if (ok) return { x0, y };
        }
      return null;
    }
    {
      const s = findSpot(cx - PRX - 13, cy - 1, 7, 8);
      if (s) {
        const { x0, y } = s, BODY = E.colorMat('#6a42b8', ' .:;=#'), b0 = y + 0.5;
        for (let i = 0; i < 7; i++) { solid[idx(x0 + i, y)] = 1; for (let j = 0; j < 8; j++) T[idx(x0 + i, y - j)] = 8; }
        const art = [' _____ ', '|*~*~*|', '|.---.|', '||>_ ||', "|'---'|", '|=o=o=|', '| ::: |', '|_____|'];
        stampList.push({
          y, fn: () => art.forEach((row, j) => {
            for (let i = 0; i < 7; i++) {
              const ch = row[i], x = x0 + i, yy = y - 7 + j, side = i === 0 ? 0.75 : i === 6 ? 0.3 : 0.5;
              if (ch === ' ' && (j === 0 || j === 3)) { if (j === 3) EM(P(x, yy, MT.DARK, 0.1, null, b0), '#40e0ff', 6); continue; }
              if (j === 1 && i > 0 && i < 6) { EM(P(x, yy, MT.DARK, 0.1, ch, b0), i % 2 ? '#ff5ad0' : '#ffd84a', 5); continue; }
              if (j === 3 && i > 1 && i < 5) { EM(P(x, yy, MT.DARK, 0.1, ch, b0), '#7af0ff', 6); continue; }
              if (j === 5 && ch === 'o') { EM(P(x, yy, MT.METAL, 0.3, 'o', b0), i === 2 ? '#ff4040' : '#ffd040', 1); continue; }
              P(x, yy, j === 0 ? MT.DARK : BODY, j === 0 ? 0.6 : side, ch === ' ' ? null : ch, b0);
            }
          })
        });
        light(x0 + 3.5, y - 3, 16, '#7a5cff', 0.7, 1);
        objects.push({ type: 'arcade', title: 'Recreativa · Deploy Runner', cells: [[x0 + 3, y]], r: 5 });
      }
    }
    {
      const s = findSpot(cx + PRX + 14, cy - 1, 9, 7);
      if (s) {
        const { x0, y } = s, b0 = y + 0.5;
        for (let i = 0; i < 9; i++) { solid[idx(x0 + i, y)] = 1; for (let j = 0; j < 7; j++) T[idx(x0 + i, y - j)] = 8; }
        const art = ['/^^^^^^^\\', '| BUGS! |', '|-------|', '|>o< >o<|', '|=======|', '|       |', '|_|   |_|'];
        stampList.push({
          y, fn: () => art.forEach((row, j) => {
            for (let i = 0; i < 9; i++) {
              const ch = row[i], x = x0 + i, yy = y - 6 + j;
              if (j === 0) { P(x, yy, i % 2 ? MT.PLASTER : MT.FLOWER_R, 0.85 - i * 0.03, ch, b0); continue; }
              if (j === 1 && ch !== '|' && ch !== ' ') { EM(P(x, yy, MT.DARK, 0.1, ch, b0), '#6aff7a', 5); continue; }
              if (j === 3 && i > 0 && i < 8 && ch !== ' ') { P(x, yy, ch === 'o' ? MT.DARK : MT.FLOWER_R, 0.8, ch, b0); continue; }
              if (j === 4) { P(x, yy, MT.WOOD, 0.75 - i * 0.04, ch, b0); continue; }
              P(x, yy, ch === ' ' ? MT.DARK : MT.WOOD, ch === ' ' ? 0.08 : 0.5 - i * 0.03, ch === ' ' ? null : ch, b0);
            }
          })
        });
        light(x0 + 4.5, y - 4, 16, '#6aff7a', 0.6, 1);
        objects.push({ type: 'bugs', title: 'Caseta · Caza bugs', cells: [[x0 + 4, y]], r: 6 });
      }
    }

    /* ---------- 9b. integración: árboles detrás, parterres, vallas y objetos ---------- */
    const spotFree = (x0, y0, w, h) => {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const x = x0 + i, y = y0 - j;
        if (!inb(x, y)) return false;
        const k = idx(x, y);
        if (T[k] !== 0 || solid[k] || isPath[k]) return false;
      }
      return true;
    };
    const Q = (x, y, m, a, ch, base) => P(x, y, m, a, ch, base + 0.5);
    const PROPS = {
      crates(x, y) {
        for (let i = 0; i < 2; i++) {
          const ox = x + i * 4;
          ['[=]', '[#]'].forEach((row, j) => { for (let c = 0; c < 3; c++) Q(ox + c, y - 1 + j, MT.WOOD, 0.62 - c * 0.14 - j * 0.1, row[c], y); });
        }
        ['[=]'].forEach((row) => { for (let c = 0; c < 3; c++) Q(x + 2 + c, y - 2, MT.WOOD, 0.7 - c * 0.15, row[c], y); });
        return 7;
      },
      barrels(x, y) {
        for (let i = 0; i < 3; i++) {
          const ox = x + i * 3;
          for (let c = 0; c < 3; c++) {
            const a = 0.15 + E.lambert(c - 1, 0, 0.8) * 0.75;
            Q(ox + c, y - 1, MT.WOOD, a, c === 0 ? '(' : c === 2 ? ')' : '=', y);
            Q(ox + c, y, MT.WOOD, a * 0.85, c === 0 ? '(' : c === 2 ? ')' : '-', y);
          }
        }
        return 9;
      },
      logs(x, y) {
        const rows = [' oOo ', 'oOoOo', 'OoOoO'];
        rows.forEach((r, j) => { for (let c = 0; c < 5; c++) if (r[c] !== ' ') Q(x + c, y - 2 + j, j === 0 ? MT.TRUNK : MT.WOOD, 0.75 - j * 0.12 - c * 0.05, r[c], y); });
        Q(x + 5, y, MT.TRUNK, 0.5, '/', y);
        return 6;
      },
      garden(x, y) {
        for (let j = 0; j < 4; j++) for (let c = 0; c < 10; c++) {
          if (j % 2 === 0) Q(x + c, y - 3 + j, MT.LEAF, 0.55 + E.hash2(x + c, y + j, 4) * 0.4, c % 2 ? 'ψ' : '"', y);
          else Q(x + c, y - 3 + j, MT.DIRT, 0.3, '~', y);
        }
        return 10;
      },
      bench(x, y) {
        for (let c = 0; c < 6; c++) {
          Q(x + c, y - 1, MT.WOOD, 0.75 - c * 0.06, '_', y);
          Q(x + c, y, MT.WOOD, 0.4, c === 0 || c === 5 ? '|' : c === 1 ? '‾' : null, y);
        }
        return 6;
      },
      tanks(x, y) {
        for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) for (let c = 0; c < 3; c++) {
          const a = 0.15 + E.lambert(c - 1, j === 0 ? -0.6 : 0, 0.8) * 0.8;
          Q(x + i * 4 + c, y - 2 + j, MT.METAL, a, j === 0 ? (c === 1 ? '‾' : c === 0 ? '(' : ')') : c === 1 ? (j === 1 ? '▒' : '_') : '|', y);
        }
        return 7;
      },
      ac(x, y) {
        for (let c = 0; c < 6; c++) {
          Q(x + c, y - 1, MT.METAL, 0.65 - c * 0.07, c === 0 ? '[' : c === 5 ? ']' : '=', y);
          Q(x + c, y, MT.METAL, 0.45 - c * 0.05, c === 0 ? '[' : c === 5 ? ']' : c === 2 || c === 3 ? '@' : '#', y);
        }
        return 6;
      },
      telescope(x, y) {
        Q(x + 3, y - 3, MT.METAL, 0.85, '/', y); Q(x + 4, y - 4, MT.METAL, 0.9, 'o', y);
        Q(x + 2, y - 2, MT.METAL, 0.7, '/', y);
        Q(x + 1, y - 1, MT.DARK, 0.5, '/', y); Q(x + 2, y - 1, MT.DARK, 0.5, '|', y); Q(x + 3, y - 1, MT.DARK, 0.5, '\\', y);
        Q(x, y, MT.DARK, 0.4, '/', y); Q(x + 2, y, MT.DARK, 0.4, '|', y); Q(x + 4, y, MT.DARK, 0.4, '\\', y);
        return 5;
      }
    };
    const KITS = {
      house: ['logs', 'garden'], shop: ['crates', 'barrels'], lab: ['tanks', 'crates'], datacenter: ['ac', 'ac'],
      library: ['bench', 'bench'], workshop: ['barrels', 'crates'], observatory: ['telescope', 'bench']
    };
    const PROP_W = { crates: 7, barrels: 9, logs: 6, garden: 10, bench: 6, tanks: 7, ac: 6, telescope: 5 };
    const PROP_H = { crates: 3, barrels: 2, logs: 3, garden: 4, bench: 2, tanks: 3, ac: 2, telescope: 5 };
    buildings.forEach((b) => {
      const br = E.mulberry32(seed + b.bi * 53);
      const base = b.y + b.h - 1;
      // árboles detrás del edificio: asoman por encima y por los lados del tejado
      [[3 + Math.floor(br() * 4), 0], [b.w - 4 - Math.floor(br() * 4), 1]].forEach(([ox, side]) => {
        if (b.kind === 'datacenter' && side === 0) return;
        const tx = b.x + ox, ty = b.y + Math.max(b.foot + 1, Math.floor(b.h * 0.55));
        const sr = E.mulberry32((tx * 7 + ty * 13) | 0);
        const pine = b.kind === 'observatory' || b.kind === 'lab' ? br() < 0.7 : br() < 0.3;
        stampList.push({ y: ty, fn: () => shadows.push(pine ? pineTree(tx, ty, 14 + Math.floor(sr() * 8), sr) : roundTree(tx, ty, 7 + sr() * 3, br() < 0.2 ? 'autumn' : 'green', sr)) });
      });
      // parterre de flores pegado a la fachada
      stampList.push({
        y: base + 0.6, fn: () => {
          const y = base + 1;
          for (let x = b.x + 1; x < b.x + b.w - 1; x++) {
            if (Math.abs(x - b.door.x) < 5) continue;
            const k = idx(x, y);
            if (T[k] !== 0 || solid[k] || isPath[k]) continue;
            const h = E.hash2(x, y, seed + 21);
            if (h < 0.55) P(x, y, FLOWERS[Math.floor(E.hash2(x, b.bi, 5) * 5)], 0.75 + h * 0.3, h < 0.3 ? '*' : 'o', y + 0.5);
            else P(x, y, MT.LEAF, 0.35 + h * 0.4, h < 0.8 ? '"' : 'ʬ', y + 0.5);
            solid[k] = 1; T[k] = 8;
          }
        }
      });
      // objetos según el tipo de edificio
      const kit = KITS[b.kind] || [];
      const yy = base + 4;
      [[b.x + 1, kit[0]], [b.x + b.w - 1 - (PROP_W[kit[1]] || 6), kit[1]]].forEach(([px, name]) => {
        if (!name) return;
        for (let dy = 0; dy < 4; dy++) {
          const y = yy + dy;
          if (!spotFree(px - 1, y + 1, PROP_W[name] + 2, PROP_H[name] + 2)) continue;
          for (let j = 0; j < PROP_H[name]; j++) for (let i = 0; i < PROP_W[name]; i++) { const k = idx(px + i, y - j); T[k] = 8; if (j === 0) solid[k] = 1; }
          stampList.push({ y, fn: () => PROPS[name](px, y) });
          break;
        }
      });
      // valla de madera delimitando el jardín delantero
      if (b.kind === 'house' || b.kind === 'observatory' || b.kind === 'library') {
        const fy = base + 9, white = b.kind === 'house';
        const cells = [];
        for (let x = b.x - 3; x <= b.x + b.w + 2; x++) {
          if (Math.abs(x - b.door.x) < 7) continue;
          let ok = true;
          for (let j = 0; j < 2; j++) { const k = idx(x, fy - j); if (!inb(x, fy - j) || T[k] !== 0 || solid[k] || isPath[k]) ok = false; }
          if (ok) cells.push(x);
        }
        cells.forEach((x) => { solid[idx(x, fy)] = 1; T[idx(x, fy)] = 8; T[idx(x, fy - 1)] = 8; });
        stampList.push({
          y: fy, fn: () => cells.forEach((x) => {
            const post = (x - b.x) % 3 === 0, m = white ? MT.PLASTER : MT.WOOD;
            P(x, fy - 1, m, white ? 0.75 : 0.6, post ? '┬' : '─', fy + 0.5);
            if (post) P(x, fy, m, white ? 0.6 : 0.45, '│', fy + 0.5);
          })
        });
      }
    });

    stampList.sort((a, b) => a.y - b.y).forEach((s) => s.fn());
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = idx(x, y);
      if (mat[k] !== MT.AUTUMN || dep[k] < -1e8) continue;
      for (let j = 1; j <= 6; j++) {
        const kk = idx(x, y + j);
        if (inb(x, y + j) && dep[kk] < -1e8 && T[kk] === 0 && E.hash2(x, y + j, seed + 50) < 0.04) { mat[kk] = MT.AUTUMN; alb[kk] = 0.7; fch[kk] = E.hash2(x, y, 3) < 0.5 ? 44 : 39; }
      }
    }

    // escalón de piedra delante de cada puerta
    buildings.forEach((b) => {
      const y = b.door.y + 1;
      for (let i = -4; i <= 4; i++) {
        const x = b.door.x + i, k = idx(x, y);
        if (!inb(x, y) || dep[k] > -1e8 || solid[k]) continue;
        P(x, y, MT.STONE, 0.6 - Math.abs(i) * 0.04, Math.abs(i) === 4 ? '▄' : '▀');
      }
    });

    /* ---------- 9c. paredes vividas: hiedra, suciedad en la base y sombra de contacto ---------- */
    const WALLM = new Set([MT.PLASTER, MT.BRICK, MT.STONE, MT.METAL, MT.DARK, MT.WOOD]);
    buildings.forEach((b) => {
      const br = E.mulberry32(seed + 900 + b.bi);
      const bot = b.y + b.h - 1;
      const ivy = b.kind !== 'datacenter' && b.kind !== 'lab';
      const sides = ivy ? (br() < 0.5 ? [0] : [1]).concat(b.kind === 'library' || b.kind === 'house' ? [0, 1] : []) : [];
      [...new Set(sides)].forEach((side) => {
        const hh = Math.round((b.h - b.foot) * (0.55 + br() * 0.4)) + (b.kind === 'house' ? 4 : 0);
        for (let r = 0; r < hh; r++) {
          const y = bot - r, f = Math.sqrt(1 - r / hh);
          const w = Math.round((2 + noise3(r * 0.4, b.bi * 3 + side) * 6) * f);
          for (let i = 0; i < w; i++) {
            const x = side === 0 ? b.x + i : b.x + b.w - 1 - i;
            if (Math.abs(x - b.door.x) < 5) continue;
            const k = idx(x, y);
            if (occ[k] !== b.bi || emT[k] || E.hash2(x, y, seed + 31) < 0.18) continue;
            const h = E.hash2(x, y, seed + 32);
            mat[k] = h < 0.06 ? MT.FLOWER_W : MT.LEAF;
            alb[k] = 0.15 + noise3(x * 0.5, y * 0.8) * 0.55 + (side === 0 ? 0.15 : 0);
            fch[k] = h < 0.06 ? 42 : i === w - 1 ? (h < 0.5 ? 59 : 44) : h < 0.25 ? 38 : h < 0.45 ? 37 : 0;
          }
        }
      });
      for (let x = b.x; x < b.x + b.w; x++) {
        for (let r = 0; r < 3; r++) {
          const k = idx(x, bot - r);
          if (occ[k] !== b.bi || emT[k] || !WALLM.has(mat[k])) continue;
          alb[k] *= 0.72 + r * 0.1;
          if (r === 0 && Math.abs(x - b.door.x) > 3 && E.hash2(x, bot, seed + 33) < 0.3) { mat[k] = MT.MOSS; alb[k] = 0.5; fch[k] = 44; }
        }
        for (let r = 1; r <= 2; r++) {
          const k = idx(x, bot + r);
          if (inb(x, bot + r) && dep[k] < -1e8) alb[k] *= r === 1 ? 0.5 : 0.78;
        }
      }
    });


    /* ---------- 10. sombras proyectadas (luna desde arriba-izquierda) ---------- */
    const isGround = (k) => dep[k] < -1e8;
    shadows.forEach((s) => {
      for (let y = Math.floor(s.sy - s.sry - 1); y <= s.sy + s.sry + 1; y++)
        for (let x = Math.floor(s.sx - s.srx * 1.2); x <= s.sx + s.srx * 1.2; x++) {
          if (!inb(x, y)) continue;
          const k = idx(x, y);
          if (!isGround(k)) continue;
          const d = ((x - s.sx) / s.srx) ** 2 + ((y - s.sy) / s.sry) ** 2;
          if (d < 1) alb[k] *= 0.45 + d * 0.3;
        }
    });
    buildings.forEach((b) => {
      for (let y = b.y + 2; y < b.y + b.h + 4; y++)
        for (let x = b.x + 6; x < b.x + b.w + 9; x++) {
          if (!inb(x, y)) continue;
          const k = idx(x, y);
          if (!isGround(k)) continue;
          const sxx = x - 6, syy = y - 3;
          if (inb(sxx, syy) && occ[idx(sxx, syy)] === b.bi) alb[k] *= 0.42;
        }
    });

    /* ---------- 11. accesibilidad (personaje de 3 celdas de ancho) ---------- */
    const walk = new Uint8Array(S);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = idx(x, y); walk[k] = !solid[k - 1] && !solid[k] && !solid[k + 1] ? 1 : 0; }
    const spawn = { x: cx, y: cy + 9 };
    const reach = new Uint8Array(S);
    {
      const q = [idx(spawn.x, spawn.y)]; reach[q[0]] = 1;
      for (let h = 0; h < q.length; h++) {
        const k = q[h], x = k % W, y = (k / W) | 0;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + a, ny = y + b; if (!inb(nx, ny)) continue;
          const nk = idx(nx, ny);
          if (!reach[nk] && walk[nk]) { reach[nk] = 1; q.push(nk); }
        }
      }
    }
    const bytes = [];
    for (let tries = 0; tries < 20000 && bytes.length < 8; tries++) {
      const x = 12 + Math.floor(rng() * (W - 24)), y = 10 + Math.floor(rng() * (H - 20));
      const k = idx(x, y);
      if (!reach[k] || T[k] !== 0 || dep[k] > -1e8) continue;
      let nearPath = false;
      for (let j = -6; j <= 6 && !nearPath; j += 2) for (let i = -14; i <= 14; i += 2) if (inb(x + i, y + j) && isPath[idx(x + i, y + j)]) { nearPath = true; break; }
      if (nearPath && tries < 15000) continue;
      if (bytes.some((b) => Math.hypot(b.x - x, (b.y - y) * 1.8) < 60)) continue;
      bytes.push({ x, y, id: bytes.length });
    }

    /* ---------- 12. minimapa ---------- */
    const mini = new Array(S);
    for (let k = 0; k < S; k++) {
      const t = T[k];
      mini[k] = t === 7 ? null : t === 1 ? '#0b2414' : t === 2 ? '#1d5b92' : t === 4 || t === 6 ? '#8a6a48' : t === 5 || t === 8 ? '#5e6270' : t === 3 ? '#6a5a3a' : dep[k] > -1e8 ? '#1f4a26' : '#18361f';
    }
    buildings.forEach((b) => { for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) if (occ[idx(b.x + i, b.y + j)] === b.bi) mini[idx(b.x + i, b.y + j)] = b.color; });

    return {
      W, H, cx, cy, mat, alb, fch, dep, emT, emR, emG, emB, solid, walk, occ, T, mini,
      buildings, objects, lights, emitters, doorMap, spawn, bytes, pier, lamps, reach, seed, cat
    };
  };
})();
