/* ==========================================================================
   JUEGO — render, movimiento, interacción, paneles, vista rápida y extras
   ========================================================================== */
(function () {
  'use strict';
  const E = window.E, D = window.PORTFOLIO, P = D.profile, PROJ = D.projects;
  const $ = (s) => document.querySelector(s);
  const clamp = E.clamp;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  };

  const world = E.generateWorld(D);
  const { W, H } = world;
  const idx = (x, y) => y * W + x;
  const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const walkable = (x, y) => inb(x, y) && !world.solid[idx(x, y)];

  /* ---------------- canvas y tamaño de celda ---------------- */
  const canvas = $('#world');
  const ctx = canvas.getContext('2d', { alpha: false });
  let dpr = 1, CW = 16, CH = 30, glyphs, glyphsB, zoom = 1;
  const CHUNK = 16, chunks = new Map();
  let maxChunks = 80, isMobile = false;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    isMobile = w < 761;
    let base = isMobile ? w / 34 : w / 96;
    base = clamp(base, isMobile ? 9 : 10, 17) * zoom;
    CW = Math.max(6, Math.round(base * dpr));
    CH = Math.round(CW * 1.85);
    glyphs = new E.GlyphCache(CW, CH, false);
    glyphsB = new E.GlyphCache(CW, CH, true);
    chunks.clear();
    const cols = Math.ceil(canvas.width / (CHUNK * CW)) + 2, rows = Math.ceil(canvas.height / (CHUNK * CH)) + 2;
    maxChunks = cols * rows * 2;
    glowCache.clear();
    snapCamera();
  }

  /* ---------------- chunks estáticos (cacheados) ---------------- */
  const FOREST = E.COLORS.forestBg, FFG = E.COLORS.forestFg;
  function drawStaticCell(g, wx, wy, x, y) {
    let t, b, c, f;
    if (inb(wx, wy)) {
      const k = idx(wx, wy);
      t = world.bgT[k]; b = world.bgB[k]; c = world.chA[k]; f = world.fgA[k];
    } else {
      const hsh = E.hash2(wx, wy, 5);
      t = b = FOREST[2];
      c = hsh < 0.5 ? '♣' : hsh < 0.85 ? '♠' : null;
      f = E.shade(FFG[Math.floor(hsh * 997) % 5], 0.6);
    }
    g.fillStyle = t;
    if (t === b) g.fillRect(x, y, CW, CH);
    else {
      const hh = CH >> 1;
      g.fillRect(x, y, CW, hh); g.fillStyle = b; g.fillRect(x, y + hh, CW, CH - hh);
    }
    if (c) g.drawImage(glyphs.get(c, f), x, y);
  }
  function getChunk(cx, cy) {
    const key = cx + ',' + cy;
    let c = chunks.get(key);
    if (c) { chunks.delete(key); chunks.set(key, c); return c; }
    c = document.createElement('canvas');
    c.width = CHUNK * CW; c.height = CHUNK * CH;
    const g = c.getContext('2d');
    for (let j = 0; j < CHUNK; j++) for (let i = 0; i < CHUNK; i++) drawStaticCell(g, cx * CHUNK + i, cy * CHUNK + j, i * CW, j * CH);
    chunks.set(key, c);
    if (chunks.size > maxChunks) chunks.delete(chunks.keys().next().value);
    return c;
  }

  /* ---------------- brillos (luz aditiva) ---------------- */
  const glowCache = new Map();
  function glowSprite(color) {
    let c = glowCache.get(color);
    if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    const [r, gg, b] = E.rgb(color);
    gr.addColorStop(0, `rgba(${r},${gg},${b},0.55)`);
    gr.addColorStop(0.35, `rgba(${r},${gg},${b},0.18)`);
    gr.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    glowCache.set(color, c);
    return c;
  }

  /* ---------------- estado ---------------- */
  const st = {
    x: world.spawn.x, y: world.spawn.y, px: world.spawn.x, py: world.spawn.y, mt: 1, md: 0.09,
    path: [], keys: [], run: false, cam: { x: 0, y: 0 }, mode: 'intro', t: 0,
    lastDoor: -1, arrive: null, near: null, nearB: null, hint: '', idle: 0, moved: false,
    bytes: store.get('pf_bytes', []), fish: store.get('pf_fish', []), visited: store.get('pf_visited', []),
    labels: [], panel: null, panelProject: -1
  };
  const particles = [];
  window.__game = { st, world };

  function snapCamera() {
    const t = camTarget();
    st.cam.x = t.x; st.cam.y = t.y;
  }
  function camTarget() {
    let fx, fy;
    if (st.mode === 'intro') {
      const a = st.t * 0.07;
      fx = world.cx + Math.cos(a) * 22; fy = world.cy - 4 + Math.sin(a * 1.3) * 8;
    } else {
      const e = ease(st.mt);
      fx = st.px + (st.x - st.px) * e; fy = st.py + (st.y - st.py) * e;
    }
    const vw = canvas.width, vh = canvas.height;
    let x = (fx + 0.5) * CW - vw / 2, y = (fy + 0.5) * CH - vh / 2;
    const ww = W * CW, wh = H * CH;
    x = ww > vw ? clamp(x, 0, ww - vw) : (ww - vw) / 2;
    y = wh > vh ? clamp(y, 0, wh - vh) : (wh - vh) / 2;
    return { x, y };
  }
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  /* ---------------- búsqueda de caminos (BFS) ---------------- */
  function bfs(goal, maxN) {
    const S = W * H, prev = new Int32Array(S).fill(-2);
    const s0 = idx(st.x, st.y);
    prev[s0] = -1;
    const q = [s0];
    for (let h = 0; h < q.length && h < (maxN || S); h++) {
      const k = q[h], x = k % W, y = (k / W) | 0;
      if (goal(x, y) && k !== s0) {
        const out = []; let c = k;
        while (c !== s0) { out.push([c % W, (c / W) | 0]); c = prev[c]; }
        return out.reverse();
      }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inb(nx, ny)) continue;
        const nk = idx(nx, ny);
        if (prev[nk] !== -2 || world.solid[nk]) continue;
        prev[nk] = k; q.push(nk);
      }
    }
    return null;
  }
  const adjacentTo = (cells) => (x, y) => cells.some(([cx, cy]) => Math.abs(cx - x) <= 1 && Math.abs(cy - y) <= 1 && !(cx === x && cy === y));

  function goToBuilding(b) {
    if (st.x === b.door.x && st.y === b.door.y) { openBuilding(b); return; }
    const p = bfs((x, y) => x === b.door.x && y === b.door.y);
    if (p) { st.path = p; st.arrive = null; st.lastDoor = -1; }
  }
  function goToObject(o) {
    const goal = o.onTile ? (x, y) => o.cells.some(([cx, cy]) => cx === x && cy === y) : adjacentTo(o.cells);
    if (goal(st.x, st.y)) { interactObject(o); return; }
    const p = bfs(goal);
    if (p) { st.path = p; st.arrive = o; }
  }
  function goToCell(x, y) {
    if (!inb(x, y)) return;
    let tx = x, ty = y;
    if (!walkable(x, y)) {
      let best = null, bd = 1e9;
      for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) {
        if (!walkable(x + i, y + j) || !world.reach[idx(x + i, y + j)]) continue;
        const d = i * i + j * j * 3;
        if (d < bd) { bd = d; best = [x + i, y + j]; }
      }
      if (!best) return;
      [tx, ty] = best;
    }
    if (tx === st.x && ty === st.y) return;
    const p = bfs((a, b) => a === tx && b === ty);
    if (p) { st.path = p; st.arrive = null; }
  }

  /* ---------------- movimiento ---------------- */
  const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0], W: [0, -1], S: [0, 1], A: [-1, 0], D: [1, 0] };
  function tryMove(nx, ny) {
    if (!walkable(nx, ny)) return false;
    st.px = st.x; st.py = st.y; st.x = nx; st.y = ny; st.mt = 0;
    st.moved = true; st.idle = 0;
    if (Math.random() < 0.5) particles.push({ x: st.px + 0.5, y: st.py + 0.8, vx: (Math.random() - 0.5) * 0.6, vy: -0.2, life: 0.45, max: 0.45, ch: '.', c: '#9a8a70' });
    return true;
  }
  function onStep() {
    const k = idx(st.x, st.y);
    // coleccionables
    world.bytes.forEach((b) => {
      if (b.x === st.x && b.y === st.y && st.bytes.indexOf(b.id) < 0) collectByte(b);
    });
    // puertas
    const b = world.doorMap.get(k);
    if (b) { if (st.lastDoor !== k) { st.lastDoor = k; st.path.length = 0; openBuilding(b); return; } }
    else st.lastDoor = -1;
    if (!st.path.length && st.arrive) { const o = st.arrive; st.arrive = null; interactObject(o); }
    updateNear();
  }
  function updateNear() {
    st.near = null;
    for (const o of world.objects) {
      const ok = o.onTile ? o.cells.some(([cx, cy]) => cx === st.x && cy === st.y) : adjacentTo(o.cells)(st.x, st.y);
      if (ok) { st.near = o; break; }
    }
    st.nearB = null;
    let bd = 1e9;
    for (const b of world.buildings) {
      const d = Math.abs(b.door.x - st.x) + Math.abs(b.door.y - st.y) * 1.8;
      if (d < 9 && d < bd) { bd = d; st.nearB = b; }
    }
    updateHint();
  }
  function interact() {
    if (st.mode !== 'play') return;
    const k = idx(st.x, st.y);
    const b = world.doorMap.get(k);
    if (b) return openBuilding(b);
    if (st.near) return interactObject(st.near);
    if (st.nearB) return goToBuilding(st.nearB);
  }

  /* ---------------- pistas en pantalla ---------------- */
  function setHint(html, act) {
    const el = $('#hint');
    if (st.hint === html) return;
    st.hint = html;
    el.innerHTML = html;
    el.classList.toggle('act', !!act);
  }
  function updateHint() {
    if (st.mode !== 'play') return;
    const tap = isMobile;
    if (st.near) {
      const verb = st.near.type === 'fish' ? 'pescar' : st.near.type === 'mail' ? 'ver el contacto' : st.near.type === 'board' ? 'ver el CV' : 'leer';
      setHint(tap ? `Toca <b>${esc(st.near.title)}</b> para ${verb}` : `Pulsa <kbd>E</kbd> para ${verb} · <b>${esc(st.near.title)}</b>`, true);
    } else if (st.nearB) {
      const t = st.nearB.type === 'about' ? 'Sobre mí' : st.nearB.title;
      setHint(tap ? `Toca el edificio para entrar en <b>${esc(t)}</b>` : `<kbd>E</kbd> para entrar en <b>${esc(t)}</b>`, true);
    } else if (!st.moved) {
      setHint(tap ? 'Toca el mapa para moverte · toca un edificio para entrar' : 'Muévete con <kbd>←↑↓→</kbd> o <kbd>WASD</kbd> · clic para ir · <kbd>Shift</kbd> correr · <kbd>Q</kbd> vista rápida');
    } else {
      const left = PROJ.length - st.visited.filter((v) => v >= 0).length;
      setHint(left > 0 ? `Cada edificio es un proyecto · te quedan <b>${left}</b> por visitar` : '¡Has visto todos los proyectos! Busca los <b>◆ bytes</b> escondidos o ve a pescar al muelle');
    }
  }

  /* ---------------- actualización ---------------- */
  function update(dt) {
    st.t += dt;
    if (st.mode === 'play') {
      if (st.mt < 1) {
        st.mt = Math.min(1, st.mt + dt / st.md);
        if (st.mt >= 1) onStep();
      }
      if (st.mt >= 1) {
        const kd = st.keys.length ? DIRS[st.keys[st.keys.length - 1]] : null;
        if (kd) {
          st.path.length = 0; st.arrive = null;
          st.md = st.run ? 0.055 : 0.09;
          tryMove(st.x + kd[0], st.y + kd[1]);
        } else if (st.path.length) {
          const [nx, ny] = st.path.shift();
          st.md = st.path.length > 30 ? 0.04 : st.path.length > 12 ? 0.06 : 0.075;
          if (!tryMove(nx, ny)) st.path.length = 0;
        } else st.idle += dt;
      }
    }
    // cámara suave
    const t = camTarget();
    const k = st.mode === 'intro' ? 1 : Math.min(1, dt * 9);
    st.cam.x += (t.x - st.cam.x) * k; st.cam.y += (t.y - st.cam.y) * k;

    // emisores (humo y fuente) solo cerca de la vista
    const vx0 = st.cam.x / CW - 10, vx1 = (st.cam.x + canvas.width) / CW + 10;
    const vy0 = st.cam.y / CH - 10, vy1 = (st.cam.y + canvas.height) / CH + 10;
    world.emitters.forEach((e) => {
      if (e.x < vx0 || e.x > vx1 || e.y < vy0 || e.y > vy1) return;
      e.t -= dt;
      if (e.kind === 'fountain') {
        while (e.t < 0) {
          e.t += 0.045;
          particles.push({ x: e.x + (Math.random() - 0.5) * 0.2, y: e.y - 0.3, vx: (Math.random() - 0.5) * 4.6, vy: -2.6 - Math.random() * 1.6, g: 6.5, life: 1.3, max: 1.3, ch: Math.random() < 0.5 ? '·' : '°', c: Math.random() < 0.3 ? '#ffffff' : '#9fd8ff', floor: e.y + 0.4 + Math.random() * 1.4 });
        }
      } else {
        while (e.t < 0) {
          e.t += 0.32 + Math.random() * 0.2;
          particles.push({ x: e.x + Math.random() * 0.4, y: e.y, vx: 0.35 + Math.random() * 0.3, vy: -0.55 - Math.random() * 0.25, life: 3.2, max: 3.2, smoke: true, ch: '.', c: '#9aa0aa' });
        }
      }
    });
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.g) p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.floor && p.vy > 0 && p.y > p.floor) p.life = 0;
      if (p.smoke) { const a = 1 - p.life / p.max; p.ch = a < 0.2 ? '.' : a < 0.45 ? '∘' : a < 0.75 ? 'o' : 'O'; }
      if (p.life <= 0) particles.splice(i, 1);
    }
    critters.forEach((c) => c.update(dt));
  }

  /* ---------------- bichitos ambientales ---------------- */
  const critters = [];
  (function spawnCritters() {
    const rng = E.mulberry32(world.seed + 3);
    const n = E.makeNoise(world.seed + 11);
    let tries = 0;
    while (critters.length < 46 && tries++ < 5000) {
      const x = Math.floor(rng() * W), y = Math.floor(rng() * H);
      const t = world.T[idx(x, y)];
      const fly = critters.length < 30;
      if (fly ? t !== 0 && t !== 1 : t !== 0) continue;
      const c = { hx: x + 0.5, hy: y + 0.5, x: x + 0.5, y: y + 0.5, ph: rng() * 100, fly, col: E.pick(rng, ['#ff9ad5', '#9ad5ff', '#ffe27a', '#ffffff']) };
      c.update = function (dt) {
        this.ph += dt;
        const s = this.fly ? 0.25 : 0.6;
        this.x = this.hx + (n(this.ph * s, this.hy) - 0.5) * (this.fly ? 10 : 14);
        this.y = this.hy + (n(this.hx, this.ph * s) - 0.5) * (this.fly ? 5 : 6);
      };
      critters.push(c);
    }
  })();

  /* ---------------- render ---------------- */
  function waterGlyph(x, y, t) {
    const h = E.hash2(x, y, 3);
    const v = Math.sin(x * 0.55 + y * 1.1 + t * 1.6) + Math.sin(x * 0.21 - y * 0.7 - t * 1.05) + (h - 0.5) * 0.9;
    if (E.hash2(x, y, Math.floor(t * 1.5)) > 0.996) return ['✦', '#ffffff'];
    if (E.shoreDist && E.shoreDist[idx(x, y)] === 0 && Math.sin(t * 1.8 + x * 0.9 + y) > 0.55) return ['°', '#cfe9ff'];
    if (v > 1.45) return ['≈', '#a8dcff'];
    if (v > 0.8) return ['~', '#5fa8e0'];
    if (v < -1.55 && h > 0.6) return ['-', '#2f6aa0'];
    return null;
  }

  function render() {
    const vw = canvas.width, vh = canvas.height, t = st.t;
    const ox = Math.round(st.cam.x), oy = Math.round(st.cam.y);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    // terreno estático
    const cs = CHUNK * CW, chs = CHUNK * CH;
    for (let cy = Math.floor(oy / chs); cy <= Math.floor((oy + vh) / chs); cy++)
      for (let cx = Math.floor(ox / cs); cx <= Math.floor((ox + vw) / cs); cx++)
        ctx.drawImage(getChunk(cx, cy), cx * cs - ox, cy * chs - oy);

    const x0 = Math.max(0, Math.floor(ox / CW)), x1 = Math.min(W - 1, Math.floor((ox + vw) / CW));
    const y0 = Math.max(0, Math.floor(oy / CH)), y1 = Math.min(H - 1, Math.floor((oy + vh) / CH));
    const vis = (x, y, m) => x >= x0 - m && x <= x1 + m && y >= y0 - m && y <= y1 + m;

    // agua animada
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        if (!world.water[idx(x, y)]) continue;
        const g = waterGlyph(x, y, t);
        if (g) ctx.drawImage(glyphs.get(g[0], g[1]), x * CW - ox, y * CH - oy);
      }

    // celdas animadas de edificios
    for (const a of world.anims) {
      if (!vis(a.x, a.y, 1)) continue;
      let ch = null, col = null;
      if (a.type === 'led') {
        const r = E.hash2(a.x, a.y, Math.floor(t * (1.5 + (a.seed % 4)) + a.seed));
        ch = '▪'; col = r < 0.55 ? '#3dff7a' : r < 0.7 ? '#ffb340' : r < 0.75 ? '#ff4a4a' : '#173a24';
      } else if (a.type === 'blink') { ch = '•'; col = (t + a.seed) % 1.4 < 0.7 ? '#ff4a4a' : '#5a1a1a'; }
      else if (a.type === 'lamp') { ch = '•'; col = Math.sin(t * 9 + a.seed) > -0.85 ? '#ffd27a' : '#c09040'; }
      else if (a.type === 'beep') { ch = '·'; col = (t * 2 + a.seed) % 1 < 0.5 ? '#8fe3ff' : '#2a4a5a'; }
      else if (a.type === 'star') { ch = '·'; col = Math.sin(t * 3 + a.seed) > 0 ? '#ffffff' : '#7a8aa0'; }
      if (ch) ctx.drawImage(glyphs.get(ch, col), a.x * CW - ox, a.y * CH - oy);
    }

    // pesca: corcho flotando
    if (world.pier) {
      const b = world.pier.bob;
      if (vis(b.x, b.y, 1)) {
        const bob = Math.sin(t * 2.2) * CH * 0.1;
        ctx.drawImage(glyphsB.get('o', '#ff6a5a'), b.x * CW - ox, b.y * CH - oy + bob);
      }
    }

    // bytes coleccionables
    for (const b of world.bytes) {
      if (st.bytes.indexOf(b.id) >= 0 || !vis(b.x, b.y, 1)) continue;
      const bob = Math.sin(t * 3 + b.id) * CH * 0.12;
      ctx.drawImage(glyphsB.get('◆', '#5cf2ff'), b.x * CW - ox, b.y * CH - oy + bob);
    }

    // bichitos
    for (const c of critters) {
      const cx = Math.floor(c.x), cy = Math.floor(c.y);
      if (!vis(cx, cy, 2)) continue;
      if (c.fly) {
        if (Math.sin(t * 2 + c.ph * 3) < -0.2) continue;
        ctx.drawImage(glyphs.get('·', '#e8ff8a'), c.x * CW - ox - CW / 2, c.y * CH - oy - CH / 2);
      } else {
        const fr = Math.sin(t * 14 + c.ph) > 0 ? 'ж' : 'x';
        ctx.drawImage(glyphs.get(fr, c.col), c.x * CW - ox - CW / 2, c.y * CH - oy - CH / 2);
      }
    }

    // jugador
    if (st.mode !== 'intro') {
      const e = ease(st.mt);
      const fx = st.px + (st.x - st.px) * e, fy = st.py + (st.y - st.py) * e;
      const hop = st.mt < 1 ? Math.sin(Math.PI * st.mt) * CH * 0.1 : Math.sin(t * 2.5) * CH * 0.02;
      const sx = fx * CW - ox, sy = fy * CH - oy;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(sx + CW / 2, sy + CH * 0.86, CW * 0.45, CH * 0.1, 0, 0, Math.PI * 2); ctx.fill();
      ctx.drawImage(glyphsB.get('@', '#ffe08a'), sx, sy - hop);
      // destino del camino
      if (st.path.length) {
        const [tx, ty] = st.path[st.path.length - 1];
        if ((t * 3) % 1 < 0.65) ctx.drawImage(glyphsB.get('◇', '#ffb454'), tx * CW - ox, ty * CH - oy);
      }
    }

    // partículas
    for (const p of particles) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1) * (p.smoke ? 0.7 : 1);
      ctx.drawImage(glyphs.get(p.ch, p.c), p.x * CW - ox - CW / 2, p.y * CH - oy - CH / 2);
    }
    ctx.globalAlpha = 1;

    // luces
    ctx.globalCompositeOperation = 'lighter';
    for (const g of world.glows) {
      if (!vis(Math.floor(g.x), Math.floor(g.y), 6)) continue;
      const fl = g.lamp ? 0.85 + Math.sin(t * 7 + g.x) * 0.06 + (Math.random() < 0.02 ? -0.3 : 0) : 0.75;
      ctx.globalAlpha = fl;
      const r = g.r * CW;
      ctx.drawImage(glowSprite(g.c), g.x * CW - ox - r, g.y * CH - oy - r, r * 2, r * 2);
    }
    for (const b of world.bytes) {
      if (st.bytes.indexOf(b.id) >= 0 || !vis(b.x, b.y, 3)) continue;
      const r = CW * (2.2 + Math.sin(t * 3 + b.id) * 0.4);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(glowSprite('#5cf2ff'), (b.x + 0.5) * CW - ox - r, (b.y + 0.5) * CH - oy - r, r * 2, r * 2);
    }
    for (const c of critters) {
      if (!c.fly || !vis(Math.floor(c.x), Math.floor(c.y), 2) || Math.sin(t * 2 + c.ph * 3) < -0.2) continue;
      const r = CW * 1.3;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(glowSprite('#d8ff6a'), c.x * CW - ox - r, c.y * CH - oy - r, r * 2, r * 2);
    }
    if (st.mode !== 'intro') {
      const e = ease(st.mt);
      const fx = st.px + (st.x - st.px) * e, fy = st.py + (st.y - st.py) * e;
      const r = CW * 3.2;
      ctx.globalAlpha = 0.55;
      ctx.drawImage(glowSprite('#ffd27a'), (fx + 0.5) * CW - ox - r, (fy + 0.5) * CH - oy - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

    // indicadores
    if (st.mode === 'play') {
      const bounce = Math.abs(Math.sin(t * 4)) * CH * 0.25;
      if (st.nearB) {
        const d = st.nearB.door;
        ctx.drawImage(glyphsB.get('▼', '#ffb454'), d.x * CW - ox, (d.y - 2) * CH - oy - bounce);
      }
      if (st.near) {
        const [cx, cy] = st.near.cells[0];
        ctx.drawImage(glyphsB.get('!', '#ffb454'), cx * CW - ox, (cy - 1) * CH - oy - bounce);
      }
    }
    drawLabels(ox, oy, vis);
  }

  function roundRect(g, x, y, w, h) { g.beginPath(); g.rect(x, y, w, h); }
  function drawLabels(ox, oy, vis) {
    st.labels.length = 0;
    const fs = Math.round(Math.max(11 * dpr, Math.min(15 * dpr, CH * 0.42)));
    ctx.font = `700 ${fs}px ${E.FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    world.buildings.forEach((b) => {
      if (!vis(b.x, b.y, b.w + 4)) return;
      const near = st.nearB === b;
      const visited = b.type === 'project' && st.visited.indexOf(b.pi) >= 0;
      const text = (b.type === 'about' ? '⌂ ' : visited ? '✓ ' : '◆ ') + (b.type === 'about' ? 'SOBRE MÍ' : b.title.toUpperCase());
      const tw = ctx.measureText(text).width;
      const pw = fs * 0.7, ph = fs * 0.45;
      const cx = (b.x + b.w / 2) * CW - ox, cy = b.y * CH - oy - fs * 1.1;
      const bw = tw + pw * 2, bh = fs + ph * 2;
      ctx.fillStyle = near ? 'rgba(20,16,8,0.92)' : 'rgba(6,9,12,0.82)';
      roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh); ctx.fill();
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeStyle = near ? '#ffb454' : b.color;
      ctx.stroke();
      ctx.fillStyle = near ? '#ffe08a' : b.color;
      ctx.fillText(text, cx, cy + fs * 0.05);
      // pequeño "pie" del cartel
      ctx.fillRect(cx - dpr, cy + bh / 2, 2 * dpr, fs * 0.35);
      st.labels.push({ b, x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh });
    });
    if (st.mode === 'play' && st.near) {
      const [cx, cy] = st.near.cells[0];
      const text = st.near.title.toUpperCase();
      const tw = ctx.measureText(text).width;
      const x = (cx + 0.5) * CW - ox, y = (cy - 1.6) * CH - oy;
      ctx.fillStyle = 'rgba(20,16,8,0.92)';
      roundRect(ctx, x - tw / 2 - fs * 0.6, y - fs * 0.9, tw + fs * 1.2, fs * 1.8); ctx.fill();
      ctx.strokeStyle = '#ffb454'; ctx.stroke();
      ctx.fillStyle = '#ffe08a'; ctx.fillText(text, x, y);
    }
  }

  /* ---------------- minimapa ---------------- */
  const mini = $('#minimap');
  const miniBase = document.createElement('canvas');
  (function buildMini() {
    miniBase.width = W; miniBase.height = H;
    const g = miniBase.getContext('2d'), img = g.createImageData(W, H);
    for (let k = 0; k < W * H; k++) {
      const [r, gg, b] = E.rgb(world.mini[k] || '#000000');
      img.data[k * 4] = r; img.data[k * 4 + 1] = gg; img.data[k * 4 + 2] = b; img.data[k * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  })();
  let miniScale = 1;
  function sizeMini() {
    const maxW = isMobile ? Math.min(window.innerWidth - 40, 300) : 200;
    miniScale = maxW / W;
    mini.width = Math.round(W * 2); mini.height = Math.round(H * 2 * 1.85 / 1.85);
    mini.style.width = Math.round(W * miniScale) + 'px';
    mini.style.height = Math.round(H * miniScale * 1.85) + 'px';
    mini.width = W; mini.height = Math.round(H * 1.85);
  }
  function drawMini() {
    const g = mini.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(miniBase, 0, 0, W, H * 1.85);
    // vista actual
    g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1;
    g.strokeRect(st.cam.x / CW + 0.5, (st.cam.y / CH) * 1.85 + 0.5, canvas.width / CW, (canvas.height / CH) * 1.85);
    world.bytes.forEach((b) => { if (st.bytes.indexOf(b.id) >= 0) { g.fillStyle = '#5cf2ff'; g.fillRect(b.x - 1, b.y * 1.85 - 1, 2, 2); } });
    if ((st.t * 2) % 1 < 0.7) { g.fillStyle = '#ffe08a'; g.fillRect(st.x - 1.5, st.y * 1.85 - 1.5, 4, 4); }
  }
  mini.addEventListener('click', (e) => {
    const r = mini.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * W), y = Math.floor(((e.clientY - r.top) / r.height) * H);
    const b = world.occ[idx(x, y)] >= 0 ? world.buildings[world.occ[idx(x, y)]] : null;
    if (b) goToBuilding(b); else goToCell(x, y);
    if (isMobile) $('#mapbox').classList.add('hidden');
  });

  /* ---------------- entrada ---------------- */
  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (st.mode === 'intro') { if (k === 'Enter' || k === ' ') { e.preventDefault(); startGame(); } return; }
    if (k === 'Escape') { if (st.mode === 'panel') closePanel(); else if (st.mode === 'quick') closeQuick(); return; }
    if (st.mode === 'panel') {
      if (st.panelProject >= 0 && (k === 'ArrowRight' || k === 'ArrowLeft')) { openProject((st.panelProject + (k === 'ArrowRight' ? 1 : PROJ.length - 1)) % PROJ.length); e.preventDefault(); }
      if (st.panel === 'fish' && (k === 'e' || k === 'E' || k === ' ' || k === 'Enter')) { e.preventDefault(); fishAction(); }
      return;
    }
    if (st.mode === 'quick') { if (k === 'q' || k === 'Q') closeQuick(); return; }
    if (DIRS[k]) {
      e.preventDefault();
      const kk = k.length === 1 ? k.toLowerCase() : k;
      if (st.keys.indexOf(kk) < 0) st.keys.push(kk);
    }
    if (k === 'Shift') st.run = true;
    if (k === 'e' || k === 'E' || k === 'Enter' || k === ' ') { e.preventDefault(); interact(); }
    if (k === 'q' || k === 'Q') openQuick();
    if (k === 'm' || k === 'M') $('#mapbox').classList.toggle('hidden');
    if (k === '+' || k === '=') setZoom(zoom * 1.15);
    if (k === '-' || k === '_') setZoom(zoom / 1.15);
  });
  window.addEventListener('keyup', (e) => {
    const kk = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    st.keys = st.keys.filter((x) => x !== kk);
    if (e.key === 'Shift') st.run = false;
  });
  window.addEventListener('blur', () => { st.keys = []; st.run = false; });

  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 14) return;
    if (st.mode === 'intro') return;
    if (st.mode !== 'play') return;
    const px = e.clientX * dpr, py = e.clientY * dpr;
    for (const l of st.labels) if (px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h) return goToBuilding(l.b);
    const x = Math.floor((px + st.cam.x) / CW), y = Math.floor((py + st.cam.y) / CH);
    if (!inb(x, y)) return;
    const o = world.occ[idx(x, y)];
    if (o >= 0) return goToBuilding(world.buildings[o]);
    for (const ob of world.objects) if (ob.cells.some(([cx, cy]) => Math.abs(cx - x) <= (ob.onTile ? 1 : 0) && Math.abs(cy - y) <= (ob.onTile ? 1 : 0))) return goToObject(ob);
    goToCell(x, y);
  });
  canvas.addEventListener('wheel', (e) => { if (isMobile) return; e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
  function setZoom(z) { zoom = clamp(z, 0.6, 2.2); resize(); }
  $('#zin').onclick = () => setZoom(zoom * 1.15);
  $('#zout').onclick = () => setZoom(zoom / 1.15);
  $('#btn-map').onclick = () => $('#mapbox').classList.toggle('hidden');

  /* ---------------- toasts ---------------- */
  let toastT = 0;
  function toast(msg, ms) {
    const el = $('#toast');
    el.innerHTML = msg; el.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => el.classList.remove('show'), ms || 2600);
  }

  /* ---------------- coleccionables ---------------- */
  function collectByte(b) {
    st.bytes.push(b.id); store.set('pf_bytes', st.bytes);
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      particles.push({ x: b.x + 0.5, y: b.y + 0.5, vx: Math.cos(a) * 3, vy: Math.sin(a) * 1.6, life: 0.8, max: 0.8, ch: i % 2 ? '*' : '·', c: '#5cf2ff' });
    }
    const n = st.bytes.length;
    const bits = world.bytes.map((x) => (st.bytes.indexOf(x.id) >= 0 ? '1' : '0')).join('');
    if (n >= world.bytes.length) toast(`◆ ¡Byte completo! <b>0b${bits}</b> = 255 · Gracias por explorar con calma ♥`, 5000);
    else toast(`◆ Byte encontrado · <b>${n}/${world.bytes.length}</b> · 0b${bits}`);
    updateStats();
  }
  function updateStats() {
    $('#stat-bytes').textContent = `◆ ${st.bytes.length}/${world.bytes.length}`;
    $('#stat-fish').textContent = `><> ${st.fish.length}/${FISH.length}`;
    $('#stat-proj').textContent = `⌂ ${st.visited.filter((v) => v >= 0).length}/${PROJ.length}`;
  }

  /* ---------------- paneles ---------------- */
  function showPanel(title, html, kind) {
    $('#panel-title').textContent = title;
    $('#panel-body').innerHTML = html;
    $('#panel-body').scrollTop = 0;
    $('#panel').classList.remove('hidden');
    if (kind !== 'fish') $('#toast').classList.remove('show');
    st.mode = 'panel'; st.panel = kind || 'generic'; st.keys = []; st.path.length = 0;
    setHint('');
  }
  function closePanel() {
    $('#panel').classList.add('hidden');
    st.panelProject = -1; st.panel = null;
    if (fishing.raf) { cancelAnimationFrame(fishing.raf); fishing.raf = 0; }
    if (location.hash.startsWith('#p/')) history.replaceState(null, '', location.pathname + location.search);
    st.mode = 'play';
    // retrocede un paso para salir de la puerta
    if (world.doorMap.get(idx(st.x, st.y)) && walkable(st.x, st.y + 1)) { st.md = 0.12; tryMove(st.x, st.y + 1); }
    st.hint = ''; updateNear();
  }
  $('#panel-close').onclick = closePanel;
  $('#panel').addEventListener('click', (e) => { if (e.target.id === 'panel') closePanel(); });

  function openBuilding(b) {
    if (b.type === 'about') openAbout();
    else openProject(b.pi);
  }

  function spriteCanvas(spr, cell, anims) {
    const cw = Math.round(cell * dpr), ch = Math.round(cell * 1.85 * dpr);
    const c = document.createElement('canvas');
    c.width = spr.w * cw; c.height = spr.h * ch;
    c.style.width = spr.w * cell + 'px';
    const g = c.getContext('2d'), gc = new E.GlyphCache(cw, ch, false);
    for (let y = 0; y < spr.h; y++)
      for (let x = 0; x < spr.w; x++) {
        const i = y * spr.w + x, t = spr.t[i], b = spr.b[i], hh = ch >> 1;
        if (t && t !== 'S') { g.fillStyle = t; g.fillRect(x * cw, y * ch, cw, hh); }
        if (b && b !== 'S') { g.fillStyle = b; g.fillRect(x * cw, y * ch + hh, cw, ch - hh); }
        if (spr.c[i] && spr.c[i] !== ' ') g.drawImage(gc.get(spr.c[i], spr.f[i]), x * cw, y * ch);
      }
    (anims || []).forEach((a) => {
      const col = a.type === 'led' ? ['#3dff7a', '#3dff7a', '#ffb340', '#173a24'][(a.x * 7 + a.y * 3) % 4] : a.type === 'blink' ? '#ff4a4a' : '#ffd27a';
      g.drawImage(gc.get(a.type === 'led' ? '▪' : '•', col), a.x * cw, a.y * ch);
    });
    return c;
  }

  // Convierte una imagen en arte ASCII a color
  function asciify(img, cols) {
    const ramp = ' .:-=+*#%@';
    const rows = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * cols / 1.85));
    const tmp = document.createElement('canvas'); tmp.width = cols; tmp.height = rows;
    const tg = tmp.getContext('2d'); tg.drawImage(img, 0, 0, cols, rows);
    const data = tg.getImageData(0, 0, cols, rows).data; // puede lanzar si la imagen es de otro origen
    const cw = Math.round(7 * dpr), ch = Math.round(13 * dpr);
    const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * ch;
    c.style.width = cols * 7 + 'px';
    const g = c.getContext('2d'); g.fillStyle = '#05080a'; g.fillRect(0, 0, c.width, c.height);
    const gc = new E.GlyphCache(cw, ch, true);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4, r = data[i], gg = data[i + 1], b = data[i + 2];
        const l = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
        const chr = ramp[Math.min(ramp.length - 1, Math.floor(l * ramp.length))];
        if (chr !== ' ') g.drawImage(gc.get(chr, E.hex(r * 1.1 + 20, gg * 1.1 + 20, b * 1.1 + 20)), x * cw, y * ch);
      }
    return c;
  }

  function linkBtns(links) {
    let h = '';
    if (links && links.code) h += `<a class="btn" href="${esc(links.code)}" target="_blank" rel="noopener">⌥ Ver código</a>`;
    if (links && links.demo) h += `<a class="btn btn-primary" href="${esc(links.demo)}" target="_blank" rel="noopener">▶ Ver demo</a>`;
    return h;
  }

  function openProject(i) {
    const p = PROJ[i];
    if (!p) return;
    const b = world.buildings.find((x) => x.type === 'project' && x.pi === i);
    if (st.visited.indexOf(i) < 0) { st.visited.push(i); store.set('pf_visited', st.visited); updateStats(); }
    const html = `
      <div class="metarow"><span>PROYECTO <b>${String(i + 1).padStart(2, '0')}/${String(PROJ.length).padStart(2, '0')}</b></span>${p.year ? `<span>AÑO <b>${esc(p.year)}</b></span>` : ''}${p.role ? `<span>ROL <b>${esc(p.role)}</b></span>` : ''}</div>
      <h2 style="color:${esc(p.color || '#fff')}">${esc(p.title)}</h2>
      <p class="tagline">${esc(p.tagline)}</p>
      <div class="art" id="p-art"></div>
      <div class="chips">${(p.stack || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      <p>${esc(p.description)}</p>
      ${p.highlights && p.highlights.length ? `<h3>LO MÁS DESTACADO</h3><ul class="hl">${p.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
      <div class="links">${linkBtns(p.links)}</div>
      <div class="pnav">
        <button class="btn" id="p-prev">← Anterior</button>
        <button class="btn" id="p-go">⌖ Ir al edificio</button>
        <button class="btn" id="p-next">Siguiente →</button>
      </div>`;
    showPanel(p.title, html, 'project');
    st.panelProject = i;
    history.replaceState(null, '', '#p/' + encodeURIComponent(p.id || i));
    const art = $('#p-art');
    if (b) art.appendChild(spriteCanvas(b.gen.spr, isMobile ? 11 : 14, b.gen.anims));
    if (p.image) {
      const img = new Image();
      img.onload = () => {
        let node;
        try { node = asciify(img, isMobile ? 60 : 96); } catch (e) { node = img; }
        art.innerHTML = '';
        art.appendChild(node);
        if (node !== img) {
          const tg = document.createElement('button');
          tg.className = 'btn toggle'; tg.textContent = 'ver imagen';
          let ascii = true;
          tg.onclick = () => { ascii = !ascii; art.replaceChild(ascii ? node : img, ascii ? img : node); tg.textContent = ascii ? 'ver imagen' : 'ver ASCII'; };
          img.style.maxWidth = '100%';
          art.appendChild(tg);
        }
      };
      img.src = p.image;
    }
    $('#p-prev').onclick = () => openProject((i + PROJ.length - 1) % PROJ.length);
    $('#p-next').onclick = () => openProject((i + 1) % PROJ.length);
    $('#p-go').onclick = () => { closePanel(); if (b) teleport(b.door.x, b.door.y + 1); };
  }

  function contactHtml() {
    const L = P.links || {};
    return `
      ${L.email ? `<div class="copy-row"><code>${esc(L.email)}</code><button class="btn" id="copy-mail">⧉ Copiar</button><a class="btn btn-primary" href="mailto:${esc(L.email)}">✉ Escribir</a></div>` : ''}
      <div class="links">
        ${L.linkedin ? `<a class="btn" href="${esc(L.linkedin)}" target="_blank" rel="noopener">in LinkedIn</a>` : ''}
        ${L.github ? `<a class="btn" href="${esc(L.github)}" target="_blank" rel="noopener">⌥ GitHub</a>` : ''}
        ${L.cv ? `<a class="btn" href="${esc(L.cv)}" target="_blank" rel="noopener">▤ Descargar CV</a>` : ''}
      </div>`;
  }
  function bindCopy() {
    const b = $('#copy-mail');
    if (b) b.onclick = () => {
      const m = P.links.email;
      (navigator.clipboard ? navigator.clipboard.writeText(m) : Promise.reject()).then(() => toast('✓ Email copiado')).catch(() => toast(m));
    };
  }
  function timelineHtml() {
    let h = '';
    if (P.experience && P.experience.length)
      h += `<h3>EXPERIENCIA</h3><div class="timeline">${P.experience.map((x) => `<div><b>${esc(x.role)}</b> · ${esc(x.company)}<small>${esc(x.period)}</small>${x.desc ? esc(x.desc) : ''}</div>`).join('')}</div>`;
    if (P.education && P.education.length)
      h += `<h3>FORMACIÓN</h3><div class="timeline">${P.education.map((x) => `<div><b>${esc(x.title)}</b><small>${esc(x.place)} · ${esc(x.period)}</small></div>`).join('')}</div>`;
    return h;
  }
  function openAbout() {
    const html = `
      <div class="metarow"><span>${P.available ? '<b style="color:#3dff7a">● Disponible para trabajar</b>' : ''}</span>${P.location ? `<span>📍 <b>${esc(P.location)}</b></span>` : ''}</div>
      <h2>${esc(P.name)}</h2>
      <p class="tagline">${esc(P.role)}${P.tagline ? ' · ' + esc(P.tagline) : ''}</p>
      <p>${esc(P.about)}</p>
      <h3>TECNOLOGÍAS</h3>
      <div class="chips">${(P.skills || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      ${timelineHtml()}
      <h3>CONTACTO</h3>
      ${contactHtml()}`;
    showPanel('Sobre mí', html, 'about');
    bindCopy();
  }
  function openContact() {
    showPanel('Contacto', `<h2>¿Hablamos?</h2><p>Estoy abierto a nuevas oportunidades. La forma más rápida de contactarme es por email.</p>${contactHtml()}`, 'contact');
    bindCopy();
  }
  function openWelcome() {
    showPanel('Cartel', `
      <h2>¡Bienvenido/a!</h2>
      <p>Este pueblo está hecho solo de caracteres. <b style="color:#ffb454">Cada edificio es uno de mis proyectos</b>: entra para ver qué hice, con qué tecnologías y enlaces al código.</p>
      <h3>CONTROLES</h3>
      <ul class="hl">
        <li>Ordenador: flechas o WASD para moverte, <b>Shift</b> para correr, <b>E</b> para interactuar, clic para ir a un sitio.</li>
        <li>Móvil: toca cualquier punto del mapa o un edificio y el personaje irá solo.</li>
        <li><b>Q</b> o el botón ⚡ abre la vista rápida con todo en una página.</li>
        <li><b>M</b> muestra el minimapa (toca en él para viajar).</li>
      </ul>
      <h3>SECRETOS</h3>
      <p>Hay <b style="color:#5cf2ff">8 bytes ◆</b> escondidos por el mapa y un muelle donde se pica bastante. Sin prisa 🙂</p>`, 'sign');
  }

  function interactObject(o) {
    if (o.type === 'sign') openWelcome();
    else if (o.type === 'mail') openContact();
    else if (o.type === 'board') openAbout();
    else if (o.type === 'fish') openFishing();
  }

  function teleport(x, y) {
    if (!walkable(x, y)) return;
    for (let i = 0; i < 14; i++) particles.push({ x: st.x + 0.5, y: st.y + 0.5, vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 3, life: 0.6, max: 0.6, ch: '░', c: '#ffe08a' });
    st.x = st.px = x; st.y = st.py = y; st.mt = 1; st.path.length = 0;
    for (let i = 0; i < 14; i++) particles.push({ x: x + 0.5, y: y + 0.5, vx: (Math.random() - 0.5) * 5, vy: (Math.random() - 0.5) * 3, life: 0.7, max: 0.7, ch: '*', c: '#ffe08a' });
    st.lastDoor = -1; updateNear();
  }

  /* ---------------- pesca ---------------- */
  const FISH = [
    { n: 'Bug común', w: 30, z: 7, art: '  ><>', d: 'Aparece en cualquier código. Casi inofensivo.' },
    { n: 'Pez Null Pointer', w: 20, z: 6, art: '  ><(((º>', d: 'Si lo miras directamente, deja de existir.' },
    { n: 'Trucha Asíncrona', w: 15, z: 5, art: '  <º)))><\n     ...ya llegó', d: 'Picó antes de que lanzaras la caña.' },
    { n: 'Pez Recursivo', w: 12, z: 5, art: ' ><>><>><>><>', d: 'Para pescarlo, primero tienes que pescarlo.' },
    { n: 'Pato de goma', w: 10, z: 4, art: '    __\n  <(o )___\n   ( ._> /\n    `---´', d: 'Explícale tu código: lo arreglarás tú solo.' },
    { n: 'Calamar Spaghetti', w: 8, z: 4, art: '   ,--.\n  ( oo )\n  /))((\\\n ~ ~~ ~ ~', d: 'Nadie sabe dónde empieza ni dónde acaba.' },
    { n: 'Kraken Legacy', w: 5, z: 3, art: '     ___\n   /(o o)\\\n  ( (   ) )\n  /\\/\\ /\\/\\\n  COBOL·1987', d: 'Nadie se atreve a tocarlo. Funciona.' }
  ];
  const fishing = { state: 'idle', raf: 0, t0: 0, fish: null, wait: 0, pos: 0 };
  function openFishing() {
    showPanel('Muelle de pesca', `
      <pre class="fish" id="fish-scene"></pre>
      <div class="fishbar" id="fish-bar"></div>
      <div class="fishres" id="fish-res"></div>
      <div class="links" style="justify-content:center"><button class="btn btn-primary" id="fish-act">🎣 Lanzar caña <span class="lbl">[E]</span></button></div>
      <h3>COLECCIÓN · ${st.fish.length}/${FISH.length}</h3>
      <div class="chips" id="fish-col">${FISH.map((f) => `<span class="chip" style="${st.fish.indexOf(f.n) >= 0 ? '' : 'opacity:.3'}">${st.fish.indexOf(f.n) >= 0 ? esc(f.n) : '???'}</span>`).join('')}</div>`, 'fish');
    fishing.state = 'idle';
    $('#fish-act').onclick = fishAction;
    const loop = () => { drawFish(); fishing.raf = requestAnimationFrame(loop); };
    fishing.raf = requestAnimationFrame(loop);
  }
  function fishAction() {
    const now = performance.now() / 1000;
    if (fishing.state === 'idle' || fishing.state === 'done') {
      fishing.state = 'wait'; fishing.wait = now + 1.2 + Math.random() * 2.5;
      $('#fish-res').innerHTML = ''; $('#fish-act').innerHTML = '⏳ Esperando…';
    } else if (fishing.state === 'bite') {
      const f = fishing.fish, half = f.z / 2;
      const hit = Math.abs(fishing.pos - 12) <= half;
      fishing.state = 'done';
      if (hit) {
        const isNew = st.fish.indexOf(f.n) < 0;
        if (isNew) { st.fish.push(f.n); store.set('pf_fish', st.fish); updateStats(); }
        $('#fish-res').innerHTML = `<div style="color:#a6e22e">¡Has pescado: <b>${esc(f.n)}</b>!${isNew ? ' <span style="color:#ffb454">NUEVO</span>' : ''}</div><pre>${esc(f.art)}</pre><div style="color:#7f948a">${esc(f.d)}</div>`;
        const col = $('#fish-col'); if (col) col.children[FISH.indexOf(f)].outerHTML = `<span class="chip">${esc(f.n)}</span>`;
      } else {
        $('#fish-res').innerHTML = '<div style="color:#f2648f">Se ha escapado… ¡prueba otra vez!</div>';
      }
      $('#fish-act').innerHTML = '🎣 Lanzar otra vez <span class="lbl">[E]</span>';
    }
  }
  function drawFish() {
    const now = performance.now() / 1000;
    const scene = $('#fish-scene'), bar = $('#fish-bar');
    if (!scene) return;
    if (fishing.state === 'wait' && now > fishing.wait) {
      let r = Math.random() * FISH.reduce((a, f) => a + f.w, 0);
      fishing.fish = FISH.find((f) => (r -= f.w) < 0) || FISH[0];
      fishing.state = 'bite'; fishing.t0 = now;
      $('#fish-act').innerHTML = '❗ ¡RECOGER! <span class="lbl">[E]</span>';
    }
    const cast = fishing.state === 'wait' || fishing.state === 'bite';
    const bite = fishing.state === 'bite';
    const wv = (o) => { let s = ''; for (let i = 0; i < 34; i++) { const v = Math.sin(i * 0.7 + now * 2 + o) + Math.sin(i * 0.31 - now * 1.3); s += v > 1.1 ? '≈' : v > 0.2 ? '~' : ' '; } return s; };
    const bobY = bite ? (Math.sin(now * 20) > 0 ? 3 : 4) : 3;
    const lines = [
      '                 ' + (bite ? '!' : ' ') + '   ',
      '   o                ',
      '  /|' + (cast ? '\\__________' : '\\__      ') + '      ',
      '  / \\' + (cast ? '          `.' : '           ') + '    ',
      '▀▀▀▀▀█' + '                   ',
      '     █' + wv(0).slice(0, 26),
      '     █' + wv(2).slice(0, 26)
    ];
    if (cast) {
      const row = bobY + 1;
      const s = lines[row].split('');
      s[17] = bite ? '◉' : 'o';
      lines[row] = s.join('');
    }
    scene.textContent = lines.join('\n');
    if (bite) {
      const f = fishing.fish, speed = 3.2 + (7 - f.z) * 0.9;
      fishing.pos = ((Math.sin((now - fishing.t0) * speed) + 1) / 2) * 24;
      const m = Math.round(fishing.pos), half = f.z / 2;
      let h = '';
      for (let i = 0; i <= 24; i++) {
        if (i === m) h += '<span class="m">█</span>';
        else if (Math.abs(i - 12) <= half) h += '<span class="z">▓</span>';
        else h += '<span class="o">░</span>';
      }
      bar.innerHTML = h;
      if (now - fishing.t0 > 6) { fishing.state = 'done'; $('#fish-res').innerHTML = '<div style="color:#f2648f">Se cansó de esperar…</div>'; $('#fish-act').innerHTML = '🎣 Lanzar otra vez'; }
    } else bar.innerHTML = '&nbsp;';
  }

  /* ---------------- vista rápida ---------------- */
  function buildQuick() {
    const L = P.links || {};
    const h = `
      <div class="q-top"><span class="t">⚡ VISTA RÁPIDA</span><button class="btn btn-primary" id="q-close">▶ Volver al mundo</button></div>
      <div class="q-head">
        <canvas id="q-banner"></canvas>
        <div class="q-role">${esc(P.role)}${P.tagline ? ' · <span style="color:#5ccfe6">' + esc(P.tagline) + '</span>' : ''}</div>
        <div class="q-sub">${P.available ? '<span style="color:#3dff7a">● Disponible para trabajar</span> · ' : ''}${esc(P.location || '')}</div>
        <p class="q-about">${esc(P.about)}</p>
        <div class="links">
          ${L.email ? `<a class="btn btn-primary" href="mailto:${esc(L.email)}">✉ ${esc(L.email)}</a>` : ''}
          ${L.cv ? `<a class="btn" href="${esc(L.cv)}" target="_blank" rel="noopener">▤ CV</a>` : ''}
          ${L.linkedin ? `<a class="btn" href="${esc(L.linkedin)}" target="_blank" rel="noopener">in LinkedIn</a>` : ''}
          ${L.github ? `<a class="btn" href="${esc(L.github)}" target="_blank" rel="noopener">⌥ GitHub</a>` : ''}
        </div>
      </div>
      <div class="q-sec">PROYECTOS · ${PROJ.length}</div>
      <div class="grid">
        ${PROJ.map((p, i) => `
          <div class="card" style="--accent:${esc(p.color || '#5ccfe6')}">
            <div class="bar"></div>
            <span class="cy">${esc(p.year || '')}</span>
            <div class="ct">${esc(p.title)}</div>
            <div class="cd">${esc(p.tagline)}</div>
            <div class="chips">${(p.stack || []).slice(0, 5).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
            <div class="acts">
              <button class="btn" data-det="${i}">☰ Detalles</button>
              <button class="btn" data-map="${i}">⌖ Ver en el mapa</button>
              ${p.links && p.links.code ? `<a class="btn" href="${esc(p.links.code)}" target="_blank" rel="noopener">⌥ Código</a>` : ''}
              ${p.links && p.links.demo ? `<a class="btn" href="${esc(p.links.demo)}" target="_blank" rel="noopener">▶ Demo</a>` : ''}
            </div>
          </div>`).join('')}
      </div>
      <div class="q-sec">TECNOLOGÍAS</div>
      <div class="chips">${(P.skills || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      ${P.experience && P.experience.length ? `<div class="q-sec">EXPERIENCIA</div><div class="timeline body" style="padding:0 0 0 14px">${P.experience.map((x) => `<div><b>${esc(x.role)}</b> · ${esc(x.company)}<small>${esc(x.period)}</small>${esc(x.desc || '')}</div>`).join('')}</div>` : ''}
      ${P.education && P.education.length ? `<div class="q-sec">FORMACIÓN</div><div class="timeline body" style="padding:0 0 0 14px">${P.education.map((x) => `<div><b>${esc(x.title)}</b><small>${esc(x.place)} · ${esc(x.period)}</small></div>`).join('')}</div>` : ''}
      <p style="color:#7f948a;font-size:12px;margin-top:34px;text-align:center">¿Tienes un rato? <a href="#" id="q-play" style="color:#ffb454">Explora el mundo ▶</a> — cada edificio es un proyecto.</p>`;
    $('#quick-inner').innerHTML = h;
    drawBanner($('#q-banner'), P.name, Math.min(window.innerWidth - 40, 640), 7);
    $('#q-close').onclick = closeQuick;
    $('#q-play').onclick = (e) => { e.preventDefault(); closeQuick(); };
    $('#quick-inner').querySelectorAll('[data-det]').forEach((b) => (b.onclick = () => { closeQuick(); openProject(+b.dataset.det); }));
    $('#quick-inner').querySelectorAll('[data-map]').forEach((b) => (b.onclick = () => {
      closeQuick();
      const bb = world.buildings.find((x) => x.type === 'project' && x.pi === +b.dataset.map);
      if (bb) teleport(bb.door.x, bb.door.y + 1);
    }));
  }
  function openQuick() {
    if (st.mode === 'intro') startGame(true);
    if (st.mode === 'panel') closePanel();
    buildQuick();
    $('#toast').classList.remove('show');
    $('#quick').classList.remove('hidden');
    $('#quick').scrollTop = 0;
    st.mode = 'quick'; st.keys = [];
    history.replaceState(null, '', '#rapido');
  }
  function closeQuick() {
    $('#quick').classList.add('hidden');
    st.mode = 'play'; st.hint = ''; updateNear();
    history.replaceState(null, '', location.pathname + location.search);
  }

  /* ---------------- rótulo pixel (nombre) ---------------- */
  function drawBanner(cv, text, maxW, maxCell) {
    let lines = [text];
    let bm = E.textBitmap(text);
    let cols = bm[0].length + 1;
    let cell = Math.floor(Math.min(maxW / cols, maxCell || 12));
    if (cell < 5 && text.indexOf(' ') > 0) {
      const words = text.split(' '), mid = Math.ceil(words.length / 2);
      lines = [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
      const bms = lines.map((l) => E.textBitmap(l));
      cols = Math.max(...bms.map((b) => b[0].length)) + 1;
      cell = Math.floor(Math.min(maxW / cols, maxCell || 12));
    }
    cell = Math.max(3, cell);
    const cw = Math.round(cell * dpr), ch = Math.round(cell * 1.85 * dpr), hh = ch >> 1;
    const rowsPerLine = 5;
    cv.width = cols * cw; cv.height = lines.length * rowsPerLine * ch;
    cv.style.width = cols * cell + 'px';
    const g = cv.getContext('2d');
    const grad = ['#ffe08a', '#ffc46a', '#ffa45e', '#ff8566', '#f86a86', '#d461b8', '#9a62ee'];
    lines.forEach((ln, li) => {
      const b = E.textBitmap(ln);
      const off = Math.floor((cols - 1 - b[0].length) / 2);
      const get = (r, c) => r >= 0 && r < 7 && c >= 0 && c < b[0].length && b[r][c];
      for (let r = 0; r < 9; r++)
        for (let c = -1; c <= b[0].length + 1; c++) {
          let col = null;
          if (get(r, c)) col = grad[r];
          else if (get(r - 1, c - 1)) col = '#2a1636';
          if (!col) continue;
          const x = (c + off) * cw, y = li * rowsPerLine * ch + (r >> 1) * ch + (r & 1 ? hh : 0);
          g.fillStyle = col;
          g.fillRect(x, y, cw, r & 1 ? ch - hh : hh);
        }
    });
    // trama de "caracteres" sobre las letras
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < cv.height; y += ch) g.fillRect(0, y + ch - Math.max(1, Math.round(dpr)), cv.width, Math.max(1, Math.round(dpr)));
    g.globalCompositeOperation = 'source-over';
  }

  /* ---------------- intro ---------------- */
  function typeRole() {
    const el = $('#type'), txt = '> ' + P.role;
    let i = 0;
    const tick = () => { el.textContent = txt.slice(0, ++i); if (i < txt.length) setTimeout(tick, 45 + Math.random() * 40); };
    tick();
  }
  function startGame(silent) {
    if (st.mode !== 'intro') return;
    $('#intro').classList.add('hidden');
    ['#hud', '#stats', '#hint', '#zoom', '#btn-map'].forEach((s) => $(s).classList.remove('hidden'));
    if (!isMobile) $('#mapbox').classList.remove('hidden');
    st.mode = 'play';
    snapCamera();
    updateNear();
    if (!silent) setTimeout(() => toast('Cada edificio es un proyecto · camina hasta su puerta', 3200), 400);
  }

  function initUI() {
    $('#hud-name').textContent = P.name;
    $('#hud-role').textContent = P.role;
    if (!P.available) document.querySelector('.dot').classList.add('off');
    const L = P.links || {};
    const setLink = (sel, url) => { const a = $(sel); if (url) a.href = url; else a.classList.add('hidden'); };
    setLink('#lnk-cv', L.cv); setLink('#lnk-gh', L.github); setLink('#lnk-in', L.linkedin);
    $('#btn-mail').onclick = openContact;
    $('#btn-quick').onclick = openQuick;
    $('#btn-play').onclick = () => startGame();
    $('#btn-fast').onclick = openQuick;
    $('#intro-tag').textContent = (P.tagline ? P.tagline + ' · ' : '') + PROJ.length + ' proyectos';
    $('#intro-help').innerHTML = isMobile
      ? 'Toca el mapa para moverte · cada edificio es un proyecto'
      : '<kbd>←↑↓→</kbd>/<kbd>WASD</kbd> moverse · <kbd>E</kbd> entrar · <kbd>Q</kbd> vista rápida · <kbd>Enter</kbd> empezar';
    document.title = `${P.name} · ${P.role}`;
    drawBanner($('#banner'), P.name, Math.min(window.innerWidth - 32, 900), 12);
    typeRole();
    updateStats();
  }

  /* ---------------- bucle principal ---------------- */
  let last = performance.now(), miniT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    miniT -= dt;
    if (miniT < 0 && !$('#mapbox').classList.contains('hidden')) { miniT = 0.1; drawMini(); }
    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', () => { resize(); sizeMini(); });
  resize(); sizeMini(); initUI();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { resize(); drawBanner($('#banner'), P.name, Math.min(window.innerWidth - 32, 900), 12); });

  // enlaces directos: #rapido o #p/<id>
  const hash = decodeURIComponent(location.hash || '');
  if (hash === '#rapido') openQuick();
  else if (hash.startsWith('#p/')) {
    const id = hash.slice(3);
    const i = PROJ.findIndex((p, k) => (p.id || String(k)) === id);
    if (i >= 0) { startGame(true); openProject(i); }
  }
  requestAnimationFrame(frame);
  Object.assign(window.__game, { openProject, openAbout, openFishing, openQuick, teleport });
})();
