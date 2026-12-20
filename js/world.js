/* ==========================================================================
   GENERADOR DEL MUNDO — coloca edificios, caminos, lago, bosque y detalles
   a partir de los datos del portfolio. Es determinista (misma semilla = mismo mapa).
   ========================================================================== */
(function () {
  'use strict';
  const E = window.E;

  const C = {
    grassBg: ['#132a1c', '#16301f', '#11241a', '#193522'],
    grassFg: ['#2c5a35', '#3a7341', '#4e8a4a', '#62a055'],
    flower: ['#f0a5c8', '#f5d76e', '#cfe3ff', '#ff8a7a', '#c7a0ff'],
    pathBg: ['#3d3024', '#44362a', '#392d22'],
    pathFg: ['#6e5a45', '#86705a', '#5a4a3a'],
    sandBg: '#4d4230', sandFg: ['#8a7a55', '#a08e66'],
    waterBg: ['#1a4c75', '#123a5e', '#0d2d4c', '#0a2440'],
    plaza: ['#3b3e48', '#33363f'], plazaEdge: '#2a2c33', plazaFg: '#5a6070',
    forestBg: ['#0e2016', '#0b1a12', '#09150f'],
    forestFg: ['#2f8549', '#257040', '#1d5a31', '#3c9a55', '#174a28'],
    wood: '#6b4a2f', woodDark: '#4a311d'
  };
  E.COLORS = C;

  // Montículo binario mínimo para Dijkstra
  class Heap {
    constructor() { this.a = []; }
    push(k, v) {
      const a = this.a; a.push([k, v]);
      let i = a.length - 1;
      while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
    }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) {
        a[0] = last; let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1; let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]]; i = m;
        }
      }
      return top;
    }
    get size() { return this.a.length; }
  }

  E.generateWorld = function (data) {
    const projects = data.projects || [];
    const N = projects.length;
    const seed = data.seed || 1337;
    const rng = E.mulberry32(seed);
    const noise = E.makeNoise(seed), noise2 = E.makeNoise(seed + 77), noise3 = E.makeNoise(seed + 155);

    const rx = 52 + Math.max(0, N - 6) * 7, ry = Math.round(rx * 0.58);
    const W = Math.round(2 * rx + 66), H = Math.round(2 * ry + 46);
    const cx = W >> 1, cy = (H >> 1) + 1;
    const S = W * H;
    const idx = (x, y) => y * W + x;
    const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

    // T: 0 hierba, 1 bosque, 2 agua, 3 arena, 4 camino, 5 plaza, 6 pasarela
    const T = new Uint8Array(S);
    const occ = new Int16Array(S).fill(-1);
    const solid = new Uint8Array(S);
    const reserve = new Uint8Array(S);
    const water = new Uint8Array(S);
    const bgT = new Array(S), bgB = new Array(S);
    const chA = new Array(S).fill(null), fgA = new Array(S).fill(null);
    const mini = new Array(S);

    const buildings = [], objects = [], anims = [], emitters = [], glows = [];
    const doorMap = new Map();

    function reserveRect(x, y, w, h, m) {
      for (let j = y - m; j < y + h + m; j++) for (let i = x - m; i < x + w + m; i++) if (inb(i, j)) reserve[idx(i, j)] = 1;
    }

    /* ---------- 1. edificios ---------- */
    function placeBuilding(kind, opts, bx, by, meta) {
      const g = E.genBuilding(kind, opts);
      const s = g.spr;
      const x = Math.round(bx - s.w / 2), y = Math.round(by - s.h / 2);
      const bi = buildings.length;
      for (let j = 0; j < s.h; j++)
        for (let i = 0; i < s.w; i++) {
          if (!s.has(i, j)) continue;
          const k = idx(x + i, y + j);
          occ[k] = bi;
          const li = j * s.w + i;
          solid[k] = s.walk.has(li) || (i === g.door.x && j === g.door.y) ? 0 : 1;
        }
      reserveRect(x, y, s.w, s.h, 3);
      const b = Object.assign({ kind, x, y, w: s.w, h: s.h, door: { x: x + g.door.x, y: y + g.door.y }, gen: g }, meta);
      buildings.push(b);
      doorMap.set(idx(b.door.x, b.door.y), b);
      g.anims.forEach((a) => anims.push(Object.assign({}, a, { x: x + a.x, y: y + a.y, seed: rng() * 100 })));
      g.emit.forEach((e) => emitters.push({ x: x + e.x, y: y + e.y, t: rng() }));
      (g.glows || []).forEach((gl) => glows.push({ x: x + gl.x + 0.5, y: y + gl.y + 0.5, c: gl.c, r: 3.2 }));
      return b;
    }

    const house = placeBuilding('house', { color: '#c4573f' }, cx, cy - 13, { type: 'about', title: 'Sobre mí', color: '#ffb454' });

    const angles = [];
    projects.forEach((p, i) => {
      const a = -Math.PI / 2 + (Math.PI * 2 * (i + 0.5)) / N;
      angles.push(a);
      const kind = E.BUILDINGS[p.building] ? p.building : E.BUILDING_KINDS[i % E.BUILDING_KINDS.length];
      placeBuilding(kind, { color: p.color, sign: p.sign, title: p.title },
        cx + Math.cos(a) * rx, cy + Math.sin(a) * ry,
        { type: 'project', pi: i, title: p.title, color: p.color || '#5ccfe6' });
    });

    /* ---------- 2. plaza ---------- */
    const PRX = 11, PRY = 5.5;
    const plazaD = (x, y) => Math.sqrt(((x - cx) / PRX) ** 2 + ((y - cy) / PRY) ** 2);
    for (let y = cy - 7; y <= cy + 7; y++) for (let x = cx - 13; x <= cx + 13; x++) if (inb(x, y) && plazaD(x, y) < 1) T[idx(x, y)] = 5;
    reserveRect(cx - 14, cy - 8, 29, 17, 0);

    /* ---------- 3. lago (en el hueco más cercano al sur) ---------- */
    const all = angles.map((a) => ((a * 180) / Math.PI + 360) % 360).concat([270]).sort((a, b) => a - b);
    let best = 90, bestScore = -1e9;
    for (let i = 0; i < all.length; i++) {
      const a0 = all[i], a1 = i + 1 < all.length ? all[i + 1] : all[0] + 360;
      const gap = a1 - a0, mid = (a0 + gap / 2) % 360;
      const score = gap * 0.6 - Math.abs(((mid - 90 + 540) % 360) - 180) * 1.2;
      if (gap > 35 && score > bestScore) { bestScore = score; best = mid; }
    }
    const la = (best * Math.PI) / 180;
    const LX = Math.round(cx + Math.cos(la) * rx * 0.56), LY = Math.round(cy + Math.sin(la) * ry * 0.64);
    const LA = 13, LB = 6.5;
    function carveLake(lx, ly, a, b, wob) {
      for (let y = Math.floor(ly - b * 1.5); y <= ly + b * 1.5; y++)
        for (let x = Math.floor(lx - a * 1.5); x <= lx + a * 1.5; x++) {
          if (!inb(x, y)) continue;
          const k = idx(x, y);
          if (occ[k] >= 0 || T[k] === 5) continue;
          const d = Math.sqrt(((x - lx) / a) ** 2 + ((y - ly) / b) ** 2) + (noise3(x * 0.16, y * 0.28) - 0.5) * wob;
          if (d < 1) { T[k] = 2; water[k] = 1; solid[k] = 1; reserve[k] = 1; }
          else if (d < 1.25 && T[k] !== 2) { T[k] = 3; reserve[k] = 1; }
        }
    }
    carveLake(LX, LY, LA, LB, 0.55);
    // estanques pequeños
    for (let tries = 0, made = 0; tries < 300 && made < 2; tries++) {
      const px = 14 + Math.floor(rng() * (W - 28)), py = 10 + Math.floor(rng() * (H - 20));
      const a = 4 + rng() * 2.5, b = 2 + rng() * 1.2;
      let ok = true;
      for (let y = Math.floor(py - b - 4); y <= py + b + 4 && ok; y++)
        for (let x = Math.floor(px - a - 6); x <= px + a + 6; x++) if (!inb(x, y) || reserve[idx(x, y)]) { ok = false; break; }
      if (!ok) continue;
      carveLake(px, py, a, b, 0.3); made++;
    }

    /* ---------- 4. caminos (Dijkstra con coste orgánico) ---------- */
    const isPath = new Uint8Array(S);
    function route(sx, sy, goal) {
      const dist = new Float64Array(S).fill(Infinity), prev = new Int32Array(S).fill(-1);
      const h = new Heap(); const s0 = idx(sx, sy);
      dist[s0] = 0; h.push(0, s0);
      while (h.size) {
        const [d, k] = h.pop();
        if (d > dist[k]) continue;
        const x = k % W, y = (k / W) | 0;
        if (goal(x, y) && k !== s0) {
          const out = []; let c = k;
          while (c >= 0) { out.push([c % W, (c / W) | 0]); c = prev[c]; }
          return out.reverse();
        }
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (!inb(nx, ny) || nx < 3 || ny < 3 || nx > W - 4 || ny > H - 4) continue;
          const nk = idx(nx, ny);
          let blocked = false;
          for (let o = -1; o <= 1; o++) { const kk = idx(E.clamp(nx + o, 0, W - 1), ny); if (occ[kk] >= 0 && solid[kk]) blocked = true; }
          if (occ[nk] >= 0 && !solid[nk]) blocked = false;
          if (blocked) continue;
          let c = 1 + noise2(nx * 0.09, ny * 0.15) * 2.2;
          if (isPath[nk]) c = 0.35;
          if (water[nk]) c = 25;
          if (T[nk] === 3) c += 1.5;
          if (dy !== 0) c *= 1.35; // las celdas son altas: moverse en vertical "cuesta" más
          const nd = d + c;
          if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; h.push(nd, nk); }
        }
      }
      return [];
    }
    function paintPath(p, brush) {
      for (const [x, y] of p)
        for (let o = -brush; o <= brush; o++) {
          const nx = x + o;
          if (!inb(nx, y)) continue;
          const k = idx(nx, y);
          if (occ[k] >= 0 || T[k] === 5) continue;
          if (water[k]) { T[k] = 6; water[k] = 0; solid[k] = 0; }
          else if (T[k] !== 6) T[k] = 4;
          isPath[k] = 1; reserve[k] = 1;
        }
    }
    const allPaths = [];
    const inPlaza = (x, y) => plazaD(x, y) < 0.8;
    const sorted = buildings.slice().sort((a, b) => Math.hypot(a.door.x - cx, a.door.y - cy) - Math.hypot(b.door.x - cx, b.door.y - cy));
    sorted.forEach((b) => {
      const p = route(b.door.x, b.door.y + 1, inPlaza);
      paintPath(p, 1); allPaths.push(p);
    });

    // camino al muelle de pesca
    let pier = null;
    {
      const dx = LX - cx, dy = LY - cy;
      const vertical = Math.abs(dy) * 1.85 > Math.abs(dx);
      let sx = cx, sy = cy, steps = 0;
      const len = Math.hypot(dx, dy * 1.85);
      const ux = dx / len, uy = (dy * 1.85) / len / 1.85;
      let fx = cx, fy = cy;
      while (steps++ < 200) {
        fx += ux * 0.5; fy += uy * 0.5;
        const k = idx(Math.round(fx), Math.round(fy));
        if (water[k]) break;
        sx = Math.round(fx); sy = Math.round(fy);
      }
      const p = route(cx, cy + 3, (x, y) => x === sx && y === sy);
      paintPath(p, 1); allPaths.push(p);
      const cells = [];
      let px = sx, py = sy;
      const stepX = vertical ? 0 : Math.sign(dx), stepY = vertical ? Math.sign(dy) : 0;
      for (let k = 0; k < (vertical ? 5 : 8); k++) {
        px += stepX; py += stepY;
        if (!inb(px, py)) break;
        const brush = vertical ? [-1, 0, 1] : [0];
        for (const o of brush) {
          const qx = vertical ? px + o : px, qy = vertical ? py : py + o;
          const kk = idx(qx, qy);
          T[kk] = 6; water[kk] = 0; solid[kk] = 0; isPath[kk] = 1; reserve[kk] = 1;
        }
        cells.push([px, py]);
      }
      if (cells.length) {
        const end = cells[cells.length - 1];
        pier = { x: end[0], y: end[1], vertical, bob: { x: end[0] + stepX * 2 + (vertical ? 1 : 0), y: end[1] + stepY * 2 + (vertical ? 0 : 1) } };
        objects.push({ type: 'fish', title: 'Muelle de pesca', cells: [[end[0], end[1]]], onTile: true });
      }
    }

    /* ---------- 5. bosque ---------- */
    const forestDepth = new Uint8Array(S);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = idx(x, y);
        if (reserve[k] || occ[k] >= 0 || T[k] !== 0) continue;
        const edge = Math.min(x, W - 1 - x, y * 1.85, (H - 1 - y) * 1.85);
        const thr = 7 + noise(x * 0.07, y * 0.12) * 12;
        const clump = noise2(x * 0.06 + 40, y * 0.1 + 40, 4);
        let near = false;
        for (let j = -2; j <= 2 && !near; j++) for (let i = -4; i <= 4; i++) if (inb(x + i, y + j) && reserve[idx(x + i, y + j)]) { near = true; break; }
        if (edge < thr || (clump > 0.64 && !near)) {
          T[k] = 1; solid[k] = 1;
          forestDepth[k] = edge < thr ? Math.min(3, Math.floor((thr - edge) / 3)) : clump > 0.72 ? 2 : 1;
        }
      }

    /* ---------- 6. pintar terreno ---------- */
    const shoreDist = new Uint8Array(S).fill(9);
    { // distancia a la orilla para la profundidad del agua
      const q = [];
      for (let k = 0; k < S; k++) if (water[k]) {
        const x = k % W, y = (k / W) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inb(x + dx, y + dy) && !water[idx(x + dx, y + dy)] && T[idx(x + dx, y + dy)] !== 6) { shoreDist[k] = 0; q.push(k); break; }
      }
      for (let h = 0; h < q.length; h++) {
        const k = q[h], x = k % W, y = (k / W) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (!inb(nx, ny)) continue;
          const nk = idx(nx, ny);
          if (water[nk] && shoreDist[nk] > shoreDist[k] + 1) { shoreDist[nk] = shoreDist[k] + 1; q.push(nk); }
        }
      }
    }
    E.shoreDist = shoreDist;

    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const k = idx(x, y), t = T[k], hsh = E.hash2(x, y, seed), hsh2 = E.hash2(x, y, seed + 9);
        let bt, bb, ch = null, fg = null;
        if (t === 0 || t === 1 && false) {
          const n = noise(x * 0.11, y * 0.2);
          const g = n < 0.38 ? 2 : n < 0.55 ? 0 : n < 0.68 ? 1 : 3;
          bt = bb = C.grassBg[g];
          const tall = noise3(x * 0.12 + 9, y * 0.2 - 3) > 0.66;
          const fl = noise2(x * 0.18 - 20, y * 0.3 + 11) > 0.7;
          if (fl && hsh < 0.22) { ch = E.pick(E.mulberry32((x * 31 + y * 17) | 0), ['*', '•', '°', '✿', '*']); fg = C.flower[Math.floor(hsh2 * C.flower.length)]; }
          else if (tall && hsh < 0.55) { ch = hsh < 0.3 ? '"' : hsh < 0.42 ? 'ʷ' : "'"; fg = C.grassFg[2 + (hsh2 < 0.5 ? 0 : 1)]; }
          else if (hsh < 0.2) { ch = [',', "'", '.', '`', '"', ','][Math.floor(hsh2 * 6)]; fg = C.grassFg[Math.floor(hsh2 * 3)]; }
        } else if (t === 1) {
          const d = forestDepth[k];
          bt = bb = C.forestBg[Math.min(2, d)];
          if (hsh < 0.86) {
            ch = hsh < 0.42 ? '♣' : hsh < 0.7 ? '♠' : hsh < 0.8 ? '▲' : '♣';
            fg = d >= 2 ? E.shade(C.forestFg[Math.floor(hsh2 * 5)], 0.72) : C.forestFg[Math.floor(hsh2 * 5)];
          }
          if (d === 0 && hsh2 < 0.08) { ch = '♣'; fg = '#5ab06a'; }
        } else if (t === 2) {
          const sd = shoreDist[k];
          bt = bb = C.waterBg[Math.min(3, sd)];
        } else if (t === 3) {
          bt = bb = C.sandBg;
          if (hsh < 0.25) { ch = hsh < 0.12 ? '·' : '.'; fg = C.sandFg[hsh2 < 0.5 ? 0 : 1]; }
          if (hsh > 0.97) { ch = '∘'; fg = '#d8cfc0'; }
        } else if (t === 4) {
          const n = noise2(x * 0.3, y * 0.5);
          bt = bb = C.pathBg[n < 0.4 ? 2 : n < 0.62 ? 0 : 1];
          if (hsh < 0.22) { ch = hsh < 0.1 ? '·' : hsh < 0.16 ? '.' : ','; fg = C.pathFg[Math.floor(hsh2 * 3)]; }
          // borde con hierba
          let edge = false;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inb(x + dx, y + dy) && T[idx(x + dx, y + dy)] === 0) edge = true;
          if (edge && hsh2 < 0.35) { ch = '"'; fg = '#3e6a3a'; }
        } else if (t === 5) {
          const d = plazaD(x, y);
          if (d > 0.88) { bt = bb = C.plazaEdge; ch = '▪'; fg = '#3e414b'; }
          else {
            const a = (x + y) % 2 === 0;
            bt = a ? C.plaza[0] : C.plaza[1]; bb = a ? C.plaza[1] : C.plaza[0];
            if (hsh < 0.06) { ch = '·'; fg = C.plazaFg; }
          }
        } else if (t === 6) {
          bt = bb = C.wood;
          const vert = pier && pier.vertical;
          ch = vert ? '─' : '│'; fg = C.woodDark;
          if (!pier) { ch = '│'; }
        }
        bgT[k] = bt; bgB[k] = bb; chA[k] = ch; fgA[k] = fg;
      }

    // fuente en el centro de la plaza
    for (let y = cy - 3; y <= cy + 3; y++)
      for (let x = cx - 5; x <= cx + 5; x++) {
        const d = Math.sqrt(((x - cx) / 4.6) ** 2 + ((y - cy) / 2.4) ** 2);
        if (d >= 1) continue;
        const k = idx(x, y);
        solid[k] = 1;
        if (d > 0.62) { bgT[k] = '#7d8291'; bgB[k] = '#5d6270'; chA[k] = (x + y) % 2 ? '▔' : null; fgA[k] = '#9aa0ae'; }
        else { water[k] = 1; bgT[k] = bgB[k] = C.waterBg[1]; chA[k] = null; }
      }
    {
      const k = idx(cx, cy); water[k] = 0; bgT[k] = C.waterBg[1]; bgB[k] = '#8a8f9e'; chA[k] = '¥'; fgA[k] = '#b8bdcc';
    }
    emitters.push({ x: cx + 0.5, y: cy, t: 0, kind: 'fountain' });

    /* ---------- 7. estampar sprites ---------- */
    function stamp(spr, ox, oy, setSolid, onlyIf) {
      for (let j = 0; j < spr.h; j++)
        for (let i = 0; i < spr.w; i++) {
          const x = ox + i, y = oy + j;
          if (!inb(x, y)) continue;
          const li = j * spr.w + i, k = idx(x, y);
          const t = spr.t[li], b = spr.b[li], c = spr.c[li];
          if (t == null && b == null && c == null) continue;
          if (onlyIf && !onlyIf(k)) continue;
          const shadowOnly = (t == null || t === 'S') && (b == null || b === 'S') && c == null;
          bgT[k] = t == null ? bgT[k] : t === 'S' ? E.shade(bgT[k], 0.62) : t;
          bgB[k] = b == null ? bgB[k] : b === 'S' ? E.shade(bgB[k], 0.62) : b;
          if (c != null) { chA[k] = c === ' ' ? null : c; fgA[k] = spr.f[li]; }
          else if (!shadowOnly) { chA[k] = null; }
          else if (chA[k]) fgA[k] = E.shade(fgA[k], 0.62);
          if (setSolid && !shadowOnly) solid[k] = spr.walk.has(li) ? 0 : 1;
        }
    }
    buildings.forEach((b) => stamp(b.gen.spr, b.x, b.y, false));

    // árboles grandes en praderas
    const treeCount = Math.round(S / 260);
    for (let n = 0, tries = 0; n < treeCount && tries < treeCount * 25; tries++) {
      const x = 2 + Math.floor(rng() * (W - 10)), y = 2 + Math.floor(rng() * (H - 6));
      const r = rng();
      const nearPlaza = Math.hypot(x - cx, (y - cy) * 1.8) < 40;
      const kind = r < 0.14 && nearPlaza ? 'blossom' : r < 0.42 ? 'pine' : r < 0.55 ? 'big' : r < 0.62 ? 'autumn' : 'green';
      const spr = E.genTree(rng, kind);
      let ok = true;
      for (let j = -1; j <= spr.h && ok; j++)
        for (let i = -1; i <= spr.w; i++) {
          const xx = x + i, yy = y + j;
          if (!inb(xx, yy)) { ok = false; break; }
          const k = idx(xx, yy);
          if (reserve[k] || T[k] !== 0 || solid[k]) { ok = false; break; }
        }
      if (!ok) continue;
      stamp(spr, x, y, true);
      reserveRect(x, y, spr.w, spr.h, 0);
      n++;
    }
    // árboles en el borde del bosque para darle volumen
    for (let tries = 0; tries < S / 40; tries++) {
      const x = Math.floor(rng() * (W - 7)), y = Math.floor(rng() * (H - 4));
      const k = idx(x + 2, y + 2);
      if (T[k] !== 1 || forestDepth[k] > 0) continue;
      const spr = E.genTree(rng, rng() < 0.5 ? 'pine' : rng() < 0.5 ? 'big' : 'green');
      let ok = true;
      for (let j = 0; j < spr.h && ok; j++) for (let i = 0; i < spr.w; i++) { const kk = idx(x + i, y + j); if (T[kk] !== 1 && T[kk] !== 0 || reserve[kk] || occ[kk] >= 0) { ok = false; break; } }
      if (!ok) continue;
      stamp(spr, x, y, true, (kk) => T[kk] === 1 || T[kk] === 0);
    }
    // arbustos y rocas
    for (let tries = 0; tries < S / 25; tries++) {
      const x = 1 + Math.floor(rng() * (W - 4)), y = 1 + Math.floor(rng() * (H - 2));
      const spr = rng() < 0.6 ? E.genBush(rng) : E.genRock(rng);
      let ok = true;
      for (let i = -1; i <= spr.w; i++) for (let j = -1; j <= 1; j++) { const xx = x + i, yy = y + j; if (!inb(xx, yy) || T[idx(xx, yy)] !== 0 || solid[idx(xx, yy)] || reserve[idx(xx, yy)]) ok = false; }
      if (!ok || rng() < 0.55) continue;
      stamp(spr, x, y, true);
      reserveRect(x, y, spr.w, 1, 0);
    }

    /* ---------- 8. objetos interactivos ---------- */
    function putSign(x, y, type, title, text, opts) {
      const k = idx(x, y), k2 = idx(x, y + 1);
      bgB[k] = opts && opts.color ? opts.color : C.wood; chA[k] = opts && opts.glyph ? opts.glyph : '═'; fgA[k] = opts && opts.fg ? opts.fg : C.woodDark;
      if (opts && opts.full) bgT[k] = bgB[k];
      chA[k2] = '│'; fgA[k2] = opts && opts.post ? opts.post : '#5a3e28';
      solid[k] = solid[k2] = 1;
      objects.push(Object.assign({ type, title, text, cells: [[x, y], [x, y + 1]] }, opts || {}));
    }
    putSign(cx + 4, cy + 3, 'sign', 'Cartel', 'welcome');
    // tablón de CV (oeste de la plaza)
    {
      const x0 = cx - 9, y0 = cy - 1;
      for (let i = 0; i < 3; i++) {
        const k = idx(x0 + i, y0);
        bgT[k] = bgB[k] = '#7a5a3a'; chA[k] = ['≡', '▤', '≡'][i]; fgA[k] = '#efe6d0'; solid[k] = 1;
      }
      [x0, x0 + 2].forEach((xx) => { const k = idx(xx, y0 + 1); chA[k] = '│'; fgA[k] = '#5a3e28'; solid[k] = 1; });
      objects.push({ type: 'board', title: 'Tablón · CV', cells: [[x0, y0], [x0 + 1, y0], [x0 + 2, y0], [x0, y0 + 1], [x0 + 2, y0 + 1]] });
    }
    // buzón de contacto (este de la plaza)
    {
      const x = cx + 9, y = cy - 1;
      const k = idx(x, y), k2 = idx(x, y + 1);
      bgT[k] = bgB[k] = '#c0392b'; chA[k] = '▬'; fgA[k] = '#f4e6c8';
      chA[k2] = '┃'; fgA[k2] = '#4a4a52';
      solid[k] = solid[k2] = 1;
      objects.push({ type: 'mail', title: 'Buzón · Contacto', cells: [[x, y], [x, y + 1]] });
    }
    // farolas a lo largo de los caminos
    const lamps = [];
    allPaths.forEach((p) => {
      for (let i = 8; i < p.length - 4; i += 13) {
        const [x, y] = p[i];
        for (const side of [2, -2, 3, -3]) {
          const lx = x + side;
          if (!inb(lx, y) || !inb(lx, y - 1)) continue;
          const k = idx(lx, y), ku = idx(lx, y - 1);
          if (T[k] !== 0 || T[ku] !== 0 || solid[k] || solid[ku] || occ[k] >= 0) continue;
          if (lamps.some((l) => Math.abs(l.x - lx) < 6 && Math.abs(l.y - y) < 4)) break;
          chA[ku] = '◆'; fgA[ku] = '#ffe1a0'; chA[k] = '┃'; fgA[k] = '#2c2f38';
          solid[k] = solid[ku] = 1;
          lamps.push({ x: lx, y: y - 1 });
          glows.push({ x: lx + 0.5, y: y - 0.5, c: '#ffcf6b', r: 4.5, lamp: true });
          break;
        }
      }
    });

    /* ---------- 9. accesibilidad y coleccionables ---------- */
    const spawn = { x: cx, y: cy + 3 };
    const reach = new Uint8Array(S);
    {
      const q = [idx(spawn.x, spawn.y)]; reach[q[0]] = 1;
      for (let h = 0; h < q.length; h++) {
        const k = q[h], x = k % W, y = (k / W) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (!inb(nx, ny)) continue;
          const nk = idx(nx, ny);
          if (!reach[nk] && !solid[nk]) { reach[nk] = 1; q.push(nk); }
        }
      }
    }
    const bytes = [];
    const pathDist = (x, y) => { let m = 99; for (let j = -4; j <= 4; j++) for (let i = -7; i <= 7; i++) if (inb(x + i, y + j) && isPath[idx(x + i, y + j)]) m = Math.min(m, Math.abs(i) + Math.abs(j)); return m; };
    for (let tries = 0; tries < 6000 && bytes.length < 8; tries++) {
      const x = 4 + Math.floor(rng() * (W - 8)), y = 3 + Math.floor(rng() * (H - 6));
      const k = idx(x, y);
      if (!reach[k] || T[k] !== 0 || solid[k]) continue;
      if (pathDist(x, y) < 5 && tries < 4000) continue;
      if (bytes.some((b) => Math.hypot(b.x - x, (b.y - y) * 1.8) < 22)) continue;
      bytes.push({ x, y, id: bytes.length });
    }

    /* ---------- 10. minimapa ---------- */
    for (let k = 0; k < S; k++) {
      const t = T[k];
      mini[k] = occ[k] >= 0 ? null : t === 1 ? '#0c2a16' : t === 2 ? '#1f5f95' : t === 4 || t === 6 ? '#8a6a48' : t === 5 ? '#6a6e7c' : t === 3 ? '#6a5a3a' : solid[k] ? '#245a2c' : '#1d4428';
    }
    buildings.forEach((b) => { for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) if (occ[idx(b.x + i, b.y + j)] >= 0) mini[idx(b.x + i, b.y + j)] = b.color; });

    return {
      W, H, cx, cy, bgT, bgB, chA, fgA, solid, water, T, occ, mini,
      buildings, objects, anims, emitters, glows, doorMap, spawn, bytes, pier, lamps, reach, seed, house, allPaths
    };
  };
})();
