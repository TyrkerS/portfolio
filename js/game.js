/* ==========================================================================
   JUEGO — personaje, movimiento, luces dinámicas, clima, paneles y extras
   ========================================================================== */
(function () {
  'use strict';
  const E = window.E, D = window.PORTFOLIO, P = D.profile, PROJ = D.projects;
  const $ = (s) => document.querySelector(s);
  const clamp = E.clamp;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } }
  };
  const ASPECT = 1.85;

  const world = E.generateWorld(D);
  const { W, H } = world;
  const idx = (x, y) => y * W + x;
  const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const canWalk = (x, y) => inb(x, y) && world.walk[idx(x, y)] === 1;

  /* ---------------- canvas ---------------- */
  const canvas = $('#world');
  const ctx = canvas.getContext('2d', { alpha: false });
  const R = new E.Renderer(world);
  let dpr = 1, CW = 12, CH = 22, zoom = 1, isMobile = false;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    isMobile = w < 761;
    let base = isMobile ? w / 62 : w / 160;
    base = clamp(base, isMobile ? 5.4 : 6.8, 10.2) * zoom;
    if (st.pixel) {
      // en pixel art: celdas pares para que cada subpíxel (2×4) sea entero
      CW = Math.max(4, Math.round((base * dpr) / 2) * 2);
      CH = Math.max(8, Math.round((CW * ASPECT) / 4) * 4);
    } else {
      CW = Math.max(4, Math.round(base * dpr));
      CH = Math.round(CW * ASPECT);
    }
    R.setCell(CW, CH);
    snapCamera();
  }

  /* ---------------- estado ---------------- */
  const st = {
    x: world.spawn.x, y: world.spawn.y, dir: 'down', step: 0, cool: 0, moving: 0,
    path: [], keys: [], run: false, cam: { x: 0, y: 0 }, mode: 'intro', t: 0,
    lastDoor: -1, arrive: null, near: null, nearB: null, hint: '', moved: false,
    bytes: store.get('pf_bytes', []), fish: store.get('pf_fish', []), visited: store.get('pf_visited', []),
    rain: store.get('pf_rain', true), labels: [], panel: null, panelProject: -1,
    nightT: 1, night: 1, pixel: store.get('pf_pixel', false)
  };
  {
    const hr = new Date().getHours();
    st.nightT = st.night = store.get('pf_night', hr >= 20 || hr < 8 ? 1 : 0);
  }
  const AMB_N = [0.62, 0.7, 0.95], AMB_D = [1.08, 1.03, 0.9];
  const particles = [];
  window.__game = { st, world };

  function camTarget() {
    let fx, fy;
    if (st.mode === 'intro') {
      const a = st.t * 0.06;
      fx = world.cx + Math.cos(a) * 60; fy = world.cy - 10 + Math.sin(a * 1.3) * 22;
    } else { fx = (st.vx === undefined ? st.x : st.vx) + 0.5; fy = (st.vy === undefined ? st.y : st.vy) - 4; }
    const vw = canvas.width, vh = canvas.height;
    let x = fx * CW - vw / 2, y = fy * CH - vh / 2;
    const ww = W * CW, wh = H * CH;
    x = ww > vw ? clamp(x, 0, ww - vw) : (ww - vw) / 2;
    y = wh > vh ? clamp(y, 0, wh - vh) : (wh - vh) / 2;
    return { x, y };
  }
  function snapCamera() { const t = camTarget(); st.cam.x = t.x; st.cam.y = t.y; }

  /* ---------------- búsqueda de caminos (BFS 8 direcciones) ---------------- */
  const DIR8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  function bfs(goal) {
    const S = W * H, prev = new Int32Array(S).fill(-2);
    const s0 = idx(st.x, st.y);
    prev[s0] = -1;
    const q = [s0];
    for (let h = 0; h < q.length; h++) {
      const k = q[h], x = k % W, y = (k / W) | 0;
      if (k !== s0 && goal(x, y)) {
        const out = []; let c = k;
        while (c !== s0) { out.push([c % W, (c / W) | 0]); c = prev[c]; }
        return out.reverse();
      }
      for (const [dx, dy] of DIR8) {
        const nx = x + dx, ny = y + dy;
        if (!canWalk(nx, ny)) continue;
        if (dx && dy && (!canWalk(x + dx, y) || !canWalk(x, y + dy))) continue;
        const nk = idx(nx, ny);
        if (prev[nk] !== -2) continue;
        prev[nk] = k; q.push(nk);
      }
    }
    return null;
  }
  const nearObj = (o, x, y) => o.cells.some(([cx, cy]) => Math.hypot(cx - x, (cy - y) * ASPECT) <= o.r + 1.5);
  function goToBuilding(b) {
    const d = b.door;
    if (Math.abs(st.x - d.x) <= 2 && st.y === d.y) { openBuilding(b); return; }
    const p = bfs((x, y) => y === d.y && Math.abs(x - d.x) <= 1);
    if (p) { st.path = p; st.arrive = null; st.lastDoor = -1; }
  }
  function goToObject(o) {
    if (nearObj(o, st.x, st.y)) { interactObject(o); return; }
    const p = bfs((x, y) => nearObj(o, x, y));
    if (p) { st.path = p; st.arrive = o; }
  }
  function goToCell(x, y) {
    if (!inb(x, y)) return;
    let best = null, bd = 1e9;
    for (let j = -6; j <= 6; j++) for (let i = -10; i <= 10; i++) {
      if (!canWalk(x + i, y + j) || !world.reach[idx(x + i, y + j)]) continue;
      const d = i * i + j * j * 3.4;
      if (d < bd) { bd = d; best = [x + i, y + j]; }
    }
    if (!best || (best[0] === st.x && best[1] === st.y)) return;
    const p = bfs((a, b) => a === best[0] && b === best[1]);
    if (p) { st.path = p; st.arrive = null; }
  }

  /* ---------------- movimiento ---------------- */
  const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] };
  function keyDir() {
    let dx = 0, dy = 0;
    st.keys.forEach((k) => { const d = DIRS[k]; if (d) { dx += d[0]; dy += d[1]; } });
    return dx || dy ? [Math.sign(dx), Math.sign(dy)] : null;
  }
  function tryMove(dx, dy) {
    let nx = st.x + dx, ny = st.y + dy;
    if (dx && dy && !(canWalk(nx, ny) && canWalk(st.x + dx, st.y) && canWalk(st.x, st.y + dy))) {
      if (canWalk(st.x + dx, st.y)) { ny = st.y; dy = 0; } else if (canWalk(st.x, st.y + dy)) { nx = st.x; dx = 0; } else return false;
    }
    if (!canWalk(nx, ny)) return false;
    st.dir = dx > 0 ? 'right' : dx < 0 ? 'left' : dy < 0 ? 'up' : 'down';
    st.x = nx; st.y = ny; st.step++; st.moving = 0.18; st.moved = true;
    if (st.step % 4 === 0) particles.push({ x: st.x + 0.5 - dx, y: st.y + 0.3, vx: -dx * 2, vy: -0.5, life: 0.35, max: 0.35, ch: '.', c: [0.6, 0.5, 0.4], mode: 1 });
    return { dx, dy };
  }
  function onStep() {
    world.bytes.forEach((b) => { if (Math.abs(b.x - st.x) <= 1 && Math.abs(b.y - st.y) <= 1 && st.bytes.indexOf(b.id) < 0) collectByte(b); });
    const k = idx(st.x, st.y);
    const b = world.doorMap.get(k);
    if (b) { if (st.lastDoor !== b.bi) { st.lastDoor = b.bi; st.path.length = 0; openBuilding(b); return; } }
    else st.lastDoor = -1;
    if (!st.path.length && st.arrive) { const o = st.arrive; st.arrive = null; interactObject(o); }
    updateNear();
  }
  function updateNear() {
    st.near = world.objects.find((o) => nearObj(o, st.x, st.y)) || null;
    st.nearB = null;
    let bd = 1e9;
    for (const b of world.buildings) {
      const d = Math.abs(b.door.x - st.x) + Math.abs(b.door.y - st.y) * ASPECT;
      if (d < 22 && d < bd) { bd = d; st.nearB = b; }
    }
    updateHint();
  }
  function interact() {
    if (st.mode !== 'play') return;
    const b = world.doorMap.get(idx(st.x, st.y));
    if (b) return openBuilding(b);
    if (st.near) return interactObject(st.near);
    if (st.nearB) return goToBuilding(st.nearB);
  }

  /* ---------------- pistas ---------------- */
  function setHint(html, act) {
    if (st.hint === html) return;
    st.hint = html;
    const el = $('#hint');
    el.innerHTML = html;
    el.classList.toggle('act', !!act);
  }
  function updateHint() {
    if (st.mode !== 'play') return;
    const tap = isMobile;
    if (st.near) {
      const verb = { fish: 'pescar', mail: 'ver el contacto', board: 'ver el CV', arcade: 'jugar', bugs: 'jugar', cat: 'acariciar al gato' }[st.near.type] || 'leer';
      setHint(tap ? `Toca <b>${esc(st.near.title)}</b> para ${verb}` : `Pulsa <kbd>E</kbd> para ${verb} · <b>${esc(st.near.title)}</b>`, true);
    } else if (st.nearB) {
      const t = st.nearB.type === 'about' ? 'Sobre mí' : st.nearB.title;
      setHint(tap ? `Toca el edificio para entrar en <b>${esc(t)}</b>` : `<kbd>E</kbd> para entrar en <b>${esc(t)}</b>`, true);
    } else if (!st.moved) {
      setHint(tap ? 'Toca el mapa para moverte · toca un edificio para entrar' : 'Muévete con <kbd>←↑↓→</kbd> o <kbd>WASD</kbd> · clic para ir · <kbd>Shift</kbd> correr · <kbd>Q</kbd> vista rápida');
    } else {
      const left = PROJ.length - st.visited.length;
      setHint(left > 0 ? `Cada edificio es un proyecto · te quedan <b>${left}</b> por visitar` : '¡Has visto todos los proyectos! Busca los <b>◆ bytes</b> escondidos o ve a pescar al muelle');
    }
  }

  /* ---------------- ambiente: luciérnagas, polillas, lluvia ---------------- */
  const fireflies = [];
  (function () {
    const rng = E.mulberry32(world.seed + 3), n = E.makeNoise(world.seed + 11);
    let tries = 0;
    while (fireflies.length < 70 && tries++ < 20000) {
      const x = Math.floor(rng() * W), y = Math.floor(rng() * H);
      const t = world.T[idx(x, y)];
      if (t !== 0 && t !== 1) continue;
      fireflies.push({ hx: x, hy: y, x, y, ph: rng() * 100, n });
    }
  })();
  const drops = [];

  /* ---------------- actualización ---------------- */
  function update(dt) {
    st.t += dt; st.dtR = dt;
    updateAnim(dt);
    updateBirds(dt); updateDucks(dt);
    st.night += clamp(st.nightT - st.night, -dt * 0.7, dt * 0.7);
    document.body.classList.toggle('day', st.night < 0.5);
    if (st.mode === 'play') {
      st.cool -= dt; st.moving = Math.max(0, st.moving - dt);
      if (st.cool <= 0) {
        const kd = keyDir();
        let mv = null;
        if (kd) { st.path.length = 0; st.arrive = null; mv = tryMove(kd[0], kd[1]); if (!mv) st.dir = kd[0] > 0 ? 'right' : kd[0] < 0 ? 'left' : kd[1] < 0 ? 'up' : 'down'; }
        else if (st.path.length) {
          const [nx, ny] = st.path.shift();
          mv = tryMove(nx - st.x, ny - st.y);
          if (!mv) st.path.length = 0;
        }
        if (mv) {
          let c = mv.dy ? (mv.dx ? 0.075 : 0.07) : 0.04;
          if (st.run || st.path.length > 40) c *= 0.6;
          st.cool = c;
          onStep();
        }
      }
    }
    const t = camTarget();
    const k = st.mode === 'intro' ? 1 : Math.min(1, dt * 7);
    st.cam.x += (t.x - st.cam.x) * k; st.cam.y += (t.y - st.cam.y) * k;

    const vx0 = st.cam.x / CW - 20, vx1 = (st.cam.x + canvas.width) / CW + 20;
    const vy0 = st.cam.y / CH - 12, vy1 = (st.cam.y + canvas.height) / CH + 12;
    world.emitters.forEach((e) => {
      if (e.x < vx0 || e.x > vx1 || e.y < vy0 || e.y > vy1) return;
      e.t -= dt;
      while (e.t < 0) {
        if (e.kind === 'fountain') {
          e.t += 0.02;
          particles.push({ x: e.x + (Math.random() - 0.5) * 0.5, y: e.y, vx: (Math.random() - 0.5) * 16, vy: -7 - Math.random() * 4, g: 16, life: 1.6, max: 1.6, ch: Math.random() < 0.5 ? '.' : "'", c: [0.6, 0.85, 1], mode: 2, floor: e.y + 4 + Math.random() * 5 });
        } else if (e.kind === 'spark') {
          e.t += 0.12 + Math.random() * 0.4;
          particles.push({ x: e.x + (Math.random() - 0.5) * 2, y: e.y, vx: (Math.random() - 0.3) * 5, vy: -6 - Math.random() * 6, g: 4, life: 1.2, max: 1.2, ch: Math.random() < 0.5 ? '*' : '.', c: [1, 0.6, 0.2], mode: 2, spark: true });
        } else {
          e.t += 0.09 + Math.random() * 0.08;
          particles.push({ x: e.x + (Math.random() - 0.5) * 2, y: e.y, vx: 1.8 + Math.random() * 1.5, vy: -2.4 - Math.random() * 1.2, life: 4, max: 4, smoke: true, ch: '.', c: [0.55, 0.57, 0.62], mode: 1 });
        }
      }
    });
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.g) p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.floor && p.vy > 0 && p.y > p.floor) p.life = 0;
      if (p.smoke) { const a = 1 - p.life / p.max; p.ch = a < 0.15 ? '.' : a < 0.35 ? 'o' : a < 0.6 ? 'O' : a < 0.85 ? '(' : '.'; p.vx += dt * 0.4; }
      if (p.life <= 0) particles.splice(i, 1);
    }
    fireflies.forEach((f) => {
      f.ph += dt;
      f.x = f.hx + (f.n(f.ph * 0.15, f.hy * 0.1) - 0.5) * 30;
      f.y = f.hy + (f.n(f.hx * 0.1, f.ph * 0.15) - 0.5) * 14;
    });
    // lluvia
    if (st.rain) {
      const want = Math.round(((canvas.width / CW) * (canvas.height / CH)) / 55);
      while (drops.length < want) drops.push(newDrop(true));
    } else drops.length = 0;
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.y += d.v * dt; d.x -= d.v * 0.35 * dt;
      if (d.y >= d.ty) {
        const k = inb(Math.floor(d.x), Math.floor(d.y)) ? idx(Math.floor(d.x), Math.floor(d.y)) : -1;
        const onWater = k >= 0 && world.T[k] === 2;
        particles.push({ x: d.x, y: d.y, vx: 0, vy: 0, life: onWater ? 0.4 : 0.15, max: 0.4, ch: onWater ? 'o' : ',', c: [0.6, 0.72, 0.9], mode: 1, ripple: onWater });
        drops[i] = newDrop(false);
      }
    }
  }
  function newDrop(anyY) {
    const x0 = st.cam.x / CW, y0 = st.cam.y / CH, cw = canvas.width / CW, ch = canvas.height / CH;
    const x = x0 + Math.random() * (cw + 20), ty = y0 + Math.random() * ch;
    const y = anyY ? y0 + Math.random() * ch - 5 : ty - 8 - Math.random() * 18;
    return { x, y: Math.min(y, ty - 1), ty, v: 55 + Math.random() * 25 };
  }

  /* ---------------- personaje: cuerpo 3D sencillo convertido en caracteres ----------------
     El cuerpo se modela con cápsulas y elipsoides, se ilumina (sol de día, farol de noche),
     con sombras de contacto entre piezas y brillos, y cada punto se convierte en un carácter
     diminuto según la luz que recibe. Ocupa 7×8 celdas, con 3×4 caracteres por celda.
     Se desliza entre celdas (posición visual suave) y el paso va ligado a la distancia. */
  const FIG_C = 21, FIG_R = 32, FIG_SX = 1 / 3, FIG_SY = ASPECT / 4; // unidades = ancho de celda
  const RAMP = " .`:-=+*cxoa#%&@";
  const MAT = {
    skin: [0.86, 0.64, 0.5], skinD: [0.7, 0.48, 0.38], hair: [0.5, 0.33, 0.21], jacket: [0.62, 0.36, 0.2], collar: [0.52, 0.29, 0.16],
    cuff: [0.46, 0.26, 0.14], shirt: [0.82, 0.8, 0.74], pants: [0.27, 0.33, 0.48], seam: [0.2, 0.25, 0.37], boots: [0.24, 0.17, 0.12],
    sole: [0.1, 0.08, 0.07], belt: [0.18, 0.13, 0.1], buckle: [0.85, 0.72, 0.38], bag: [0.42, 0.3, 0.18], strap: [0.2, 0.15, 0.11],
    eye: [0.08, 0.07, 0.08], lips: [0.66, 0.38, 0.33], lamp: [1, 0.8, 0.45], metal: [0.35, 0.35, 0.38], pocket: [0.48, 0.27, 0.15]
  };
  const SHINY = { hair: 0.35, boots: 0.45, metal: 0.6, buckle: 0.8, bag: 0.15, eye: 0.9 };
  // construye las piezas del cuerpo. A: estado de animación {ph, amp, breath, lean}
  function figure(dir, A) {
    const P = [], cx = 3.5, sw = Math.sin(A.ph) * A.amp, bob = Math.abs(Math.cos(A.ph)) * 0.16 * A.amp;
    const br = A.breath, lean = A.lean;
    const Y = (v) => v - 0.4 - bob;
    // el tronco se inclina al correr: desplazamiento horizontal según la altura
    const L = (x, y) => x + lean * Math.max(0, (7.4 - y) / 6);
    const cap = (ax, ay, bx, by, r, m, dk, tag) => P.push({ k: 0, ax: L(ax, ay), ay, bx: L(bx, by), by, r, m, dk: dk || 1, tag });
    const ell = (x, y, rx, ry, m, dk, tag) => P.push({ k: 1, ax: L(x, y), ay: y, rx, ry, m, dk: dk || 1, tag });
    let lamp;
    if (dir === 'down' || dir === 'up') {
      const back = dir === 'up', sway = sw * 0.07;
      for (const s of [-1, 1]) {
        const k = s * sw * (back ? -1 : 1), hx = cx + s * 0.5 + sway;
        const lift = Math.max(0, -k) * 0.75, fwd = Math.max(0, k) * 0.28;
        const kneeY = Y(10.9) - lift * 0.45 + fwd * 0.4, footY = Y(14.2) - lift + fwd;
        cap(hx, Y(7.7), hx + s * 0.03, kneeY, 0.5, 'pants', 1, 'thigh');
        cap(hx + s * 0.03, kneeY, hx + s * 0.04, footY - 0.35, 0.41, 'pants', 1, 'shin');
        ell(hx + s * 0.06, footY, 0.47, 0.32, 'boots', 1, 'boot');
      }
      if (back) ell(cx + sway, Y(5.3), 0.8, 1.25, 'bag');
      cap(cx - 0.45 + sway, Y(7.35), cx + 0.45 + sway, Y(7.35), 0.66, 'pants', 1, 'hip');
      cap(cx + sway * 0.5, Y(4.2) - br, cx + sway, Y(6.95), 1.02 + br * 0.4, 'jacket', 1, 'torso');
      cap(cx - 1.0, Y(3.85) - br, cx + 1.0, Y(3.85) - br, 0.52, 'jacket', 1, 'shoulder');
      if (back) { ell(cx + sway, Y(5.4), 0.78, 1.15, 'bag', 1, 'bag'); }
      cap(cx, Y(2.7) - br, cx, Y(3.4) - br, 0.32, 'skin', 1, 'neck');
      ell(cx - 0.8, Y(1.95) - br, 0.16, 0.24, 'skinD', 1, 'ear'); ell(cx + 0.8, Y(1.95) - br, 0.16, 0.24, 'skinD', 1, 'ear');
      ell(cx, Y(1.75) - br, 0.8, 1.02, back ? 'hair' : 'head', 1, 'head');
      for (const s of [-1, 1]) {
        const k = -s * sw * (back ? -1 : 1), sx = cx + s * 1.36;
        // brazo que va hacia delante: el codo se dobla y la mano sube
        const fwdA = Math.max(0, k), ex = cx + s * 1.5, ey = Y(6.1) - br - fwdA * 0.25 + Math.max(0, -k) * 0.1;
        const hxp = cx + s * (1.55 - fwdA * 0.12), hy = Y(8.15) - fwdA * 0.75 + Math.max(0, -k) * 0.15;
        cap(sx, Y(3.95) - br, ex, ey, 0.36, 'jacket', 1, 'upper');
        cap(ex, ey, hxp, hy, 0.31, 'jacket', 1, 'fore');
        ell(hxp, hy + 0.34, 0.28, 0.3, 'skin', 1, 'hand');
        if (s === 1) lamp = { x: hxp + 0.05, y: hy + 1.15 };
      }
    } else {
      // de perfil (mirando a la derecha; la izquierda se refleja)
      const leg = (a, dk) => {
        const hx = cx - 0.05, hy = Y(7.5), L1 = 3.35, L2 = 3.25, bend = Math.max(0, -a) * 1.0 + 0.04;
        const kx = hx + Math.sin(a) * L1, ky = hy + Math.cos(a) * L1;
        const fx = kx + Math.sin(a - bend) * L2, fy = ky + Math.cos(a - bend) * L2;
        cap(hx, hy, kx, ky, 0.52, 'pants', dk, 'thigh'); cap(kx, ky, fx, fy - 0.2, 0.41, 'pants', dk, 'shin');
        // el pie se mantiene plano al apoyar y apunta hacia abajo al despegar
        const toe = a < -0.15 ? 0.14 : 0.24;
        ell(fx + toe, fy + 0.12, 0.56, 0.31, 'boots', dk, 'boot');
      };
      const arm = (a, dk, front) => {
        const sx = cx + 0.05, sy = Y(3.95) - br, L1 = 2.2, L2 = 2.0, bend = Math.max(0, a) * 0.9 + 0.12;
        const ex = sx + Math.sin(a) * L1, ey = sy + Math.cos(a) * L1;
        const hx = ex + Math.sin(a + bend) * L2, hy = ey + Math.cos(a + bend) * L2;
        cap(sx, sy, ex, ey, 0.36, 'jacket', dk, 'upper'); cap(ex, ey, hx, hy, 0.31, 'jacket', dk, 'fore');
        ell(hx + 0.05, hy + 0.3, 0.27, 0.3, 'skin', dk, 'hand');
        if (front) lamp = { x: hx + 0.15, y: hy + 1.1 };
      };
      leg(-sw * 0.5, 0.6);
      arm(sw * 0.45, 0.6, false);
      ell(cx - 1.0, Y(5.2) - br, 0.58, 1.15, 'bag', 1, 'bag');
      ell(cx, Y(7.35), 0.72, 0.62, 'pants', 1, 'hip');
      cap(cx, Y(4.2) - br, cx + 0.08, Y(6.95), 0.98 + br * 0.4, 'jacket', 1, 'torso');
      cap(cx, Y(2.7) - br, cx + 0.08, Y(3.4) - br, 0.31, 'skin', 1, 'neck');
      ell(cx + 0.08, Y(1.75) - br, 0.8, 1.02, 'head', 1, 'head');
      ell(cx - 0.05, Y(1.92) - br, 0.17, 0.25, 'skinD', 1, 'ear');
      ell(cx + 0.86, Y(1.98) - br, 0.16, 0.17, 'skin', 1, 'nose');
      leg(sw * 0.5, 1);
      arm(-sw * 0.45, 1, true);
    }
    if (lamp) {
      const swing = Math.sin(A.ph * 2) * 0.12 * A.amp;
      cap(lamp.x, lamp.y - 0.85, lamp.x + swing, lamp.y - 0.45, 0.06, 'metal');
      cap(lamp.x + swing - 0.2, lamp.y - 0.42, lamp.x + swing + 0.2, lamp.y - 0.42, 0.08, 'metal');
      ell(lamp.x + swing, lamp.y, 0.32, 0.44, 'lamp');
      cap(lamp.x + swing - 0.2, lamp.y + 0.46, lamp.x + swing + 0.2, lamp.y + 0.46, 0.08, 'metal');
      lamp = { x: lamp.x + swing, y: lamp.y };
    }
    return { P, lamp, cx, bob, br, lean };
  }
  // pieza visible en (x,y): [pieza, nx, ny, nz, t, oclusión]
  function hitFig(F, x, y) {
    const P = F.P;
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i];
      let dx, dy, t = 0;
      if (p.k === 0) {
        const vx = p.bx - p.ax, vy = p.by - p.ay, l2 = vx * vx + vy * vy || 1e-6;
        t = Math.max(0, Math.min(1, ((x - p.ax) * vx + (y - p.ay) * vy) / l2));
        dx = (x - p.ax - vx * t) / p.r; dy = (y - p.ay - vy * t) / p.r;
      } else { dx = (x - p.ax) / p.rx; dy = (y - p.ay) / p.ry; }
      const d2 = dx * dx + dy * dy;
      if (d2 >= 1) continue;
      // sombra de contacto: piezas que están delante y muy cerca oscurecen este punto
      let ao = 1;
      for (let j = i + 1; j < P.length; j++) {
        const q = P[j];
        if (q.m === 'lamp' || q.m === 'metal') continue;
        let d;
        if (q.k === 0) {
          const vx = q.bx - q.ax, vy = q.by - q.ay, l2 = vx * vx + vy * vy || 1e-6;
          const tt = Math.max(0, Math.min(1, ((x - q.ax) * vx + (y - q.ay) * vy) / l2));
          d = Math.hypot(x - q.ax - vx * tt, y - q.ay - vy * tt) - q.r;
        } else d = (Math.hypot((x - q.ax) / q.rx, (y - q.ay) / q.ry) - 1) * Math.min(q.rx, q.ry);
        if (d < 0.3) ao = Math.min(ao, 0.55 + 0.45 * Math.max(0, d) / 0.3);
      }
      return [p, dx, dy, Math.sqrt(1 - d2), t, ao];
    }
    return null;
  }
  function shadeFig(F, x, y, dir, night, blink) {
    const h = hitFig(F, x, y);
    if (!h) return null;
    const [p, nx, ny, nz, t, ao] = h;
    let m = p.m, vmul = 1;
    const cx = F.cx + F.lean * Math.max(0, (7.4 - y) / 6), side = dir === 'right';
    if (p.tag === 'head') {
      const fx = x - cx, hy = y - (1.35 - F.bob - F.br);
      const hairline = -0.3 + 0.1 * Math.sin(x * 9.5) + (side ? 0 : Math.abs(fx) * 0.12);
      if (hy < hairline || (side ? fx < 0.1 - hy * 0.15 : Math.abs(fx) > 0.64 && hy < 0.45)) m = 'hair';
      else if (side) {
        if (Math.abs(fx - 0.48) < 0.12 && Math.abs(hy) < 0.09) m = blink ? 'skinD' : 'eye';
        else if (Math.abs(fx - 0.48) < 0.16 && Math.abs(hy + 0.22) < 0.06) m = 'hair';
        else if (fx > 0.45 && Math.abs(hy - 0.58) < 0.06) m = 'lips';
        else m = 'skin';
      } else {
        const ex = Math.abs(fx);
        if (Math.abs(ex - 0.32) < 0.13 && Math.abs(hy) < 0.09) m = blink ? 'skinD' : 'eye';
        else if (Math.abs(ex - 0.32) < 0.17 && Math.abs(hy + 0.22) < 0.06) m = 'hair';
        else if (ex < 0.22 && Math.abs(hy - 0.58) < 0.07) m = 'lips';
        else { m = 'skin'; if (fx > 0 && fx < 0.14 && hy > 0.12 && hy < 0.42) vmul = 0.8; if (hy > 0.75) vmul *= 0.85; }
      }
    } else if (p.tag === 'neck') vmul = 0.78;
    else if (p.tag === 'torso' || p.tag === 'shoulder') {
      const fx = x - cx;
      if (dir === 'down') {
        const neckV = Math.abs(fx) < 0.42 - (y - 3.3) * 0.25;
        if (Math.abs(fx) < 0.24 && y > 3.3 && y < 6.5) m = 'shirt';
        else if (neckV && y < 4.3) m = 'shirt';
        else if (Math.abs(fx) < 0.55 && y < 4.6 + Math.abs(fx) * 0.5 && y > 3.3) m = 'collar';
        else if (Math.abs(Math.abs(fx) - 0.62) < 0.1 && y < 5.6) m = 'strap';
        else if (Math.abs(fx) > 0.4 && Math.abs(fx) < 0.85 && Math.abs(y - 5.75) < 0.07) m = 'pocket';
      } else if (dir === 'up') { if (Math.abs(Math.abs(fx) - 0.55) < 0.12 && y < 5.0) m = 'strap'; }
      else if (Math.abs(fx - 0.15) < 0.09 && y < 5.3) m = 'strap';
      if (y > 6.45 && y < 6.8) m = Math.abs(fx) < 0.16 && dir === 'down' ? 'buckle' : 'belt';
    } else if (p.tag === 'hip') { if (y < 6.8) m = 'belt'; }
    else if (p.tag === 'fore' && t > 0.86) m = 'cuff';
    else if (p.tag === 'thigh' || p.tag === 'shin') {
      if (Math.abs(nx - (side ? 0 : 0.45)) < 0.12) m = 'seam';
      if (p.tag === 'shin' && t < 0.12) vmul = 1.1;
    } else if (p.tag === 'boot' && ny > 0.45) m = 'sole';
    else if (p.tag === 'bag' && Math.abs(ny + 0.1) < 0.08) m = 'strap';
    if (m === 'lamp') return [MAT.lamp[0], MAT.lamp[1], MAT.lamp[2], night > 0.4 ? 1.4 : 0.9, 1];
    // luz: sol arriba-izquierda de día; de noche el farol
    let lx = -0.45, ly = -0.6, lz = 0.66;
    if (F.lamp && night > 0.05) {
      let ax = F.lamp.x - x, ay = F.lamp.y - y, az = 1.1;
      const al = Math.hypot(ax, ay, az); ax /= al; ay /= al; az /= al;
      lx = lx * (1 - night) + ax * night; ly = ly * (1 - night) + ay * night; lz = lz * (1 - night) + az * night;
      const ll = Math.hypot(lx, ly, lz); lx /= ll; ly /= ll; lz /= ll;
    }
    const nd = nx * lx + ny * ly + nz * lz, dif = Math.max(0, nd);
    // brillo especular (Blinn): vista frontal (0,0,1)
    let hx = lx, hy2 = ly, hz = lz + 1; const hl = Math.hypot(hx, hy2, hz); hx /= hl; hy2 /= hl; hz /= hl;
    const spec = Math.pow(Math.max(0, nx * hx + ny * hy2 + nz * hz), 18) * (SHINY[m] || 0.06);
    const rim = Math.pow(1 - nz, 3) * 0.22;
    let v = (0.14 + dif * 0.9 + rim) * p.dk * ao * vmul + spec;
    if (m === 'hair') v *= 0.7 + 0.3 * Math.abs(Math.sin(x * 12 + y * 3.4));
    else if (m === 'jacket') v *= 0.95 + 0.05 * Math.sin(x * 6 + y * 0.8);
    else if (m === 'pants') v *= 0.9 + 0.1 * Math.sin(y * 5 + x * 2);
    else if (m === 'eye') v = 0.12 + spec;
    let c = MAT[m] || MAT.jacket;
    // piel: tono más cálido en la zona de transición luz-sombra
    if (m === 'skin' && nd > -0.1 && nd < 0.3) c = [c[0] * 1.04, c[1] * 0.95, c[2] * 0.9];
    return [c[0], c[1], c[2], v, 0];
  }
  function playerShadow(put) {
    if (!put.shade) return;
    const k = 0.55 + st.night * 0.2, x = Math.round(st.vx), y = Math.round(st.vy);
    for (let i = -2; i <= 2; i++) put.shade(x + i, y + 1, Math.abs(i) > 1 ? (1 + k) / 2 : k);
  }
  function animState() {
    return { ph: st.wph || 0, amp: st.wamp || 0, breath: Math.sin(st.t * 2.1) * 0.05 * (1 - (st.wamp || 0)), lean: (st.lean || 0) };
  }
  function curFigure() {
    const dir = st.dir, F = figure(dir === 'left' ? 'right' : dir, animState());
    F.mirror = dir === 'left';
    F.blink = (st.t % 3.7) < 0.12;
    return F;
  }
  const figX = (F, x) => (F.mirror ? 7 - x : x);
  // actualiza la posición visual (suave) y la animación de paso
  function updateAnim(dt) {
    if (st.vx === undefined || Math.abs(st.vx - st.x) > 4 || Math.abs(st.vy - st.y) > 4) { st.vx = st.x; st.vy = st.y; }
    const k = Math.min(1, dt * 16), ox = st.vx, oy = st.vy;
    st.vx += (st.x - st.vx) * k; st.vy += (st.y - st.vy) * k;
    const dist = Math.hypot(st.vx - ox, (st.vy - oy) * ASPECT);
    const speed = dist / Math.max(1e-4, dt);
    st.wph = (st.wph || 0) + dist * (st.run ? 0.46 : 0.56);
    const target = speed > 2 ? 1 : 0;
    st.wamp = (st.wamp || 0) + (target - (st.wamp || 0)) * Math.min(1, dt * (target ? 10 : 6));
    const lt = st.run && speed > 2 ? 0.45 : speed > 2 ? 0.12 : 0;
    st.lean = (st.lean || 0) + (lt - (st.lean || 0)) * Math.min(1, dt * 8);
  }
  const figCv = document.createElement('canvas'); figCv.width = FIG_C; figCv.height = FIG_R;
  const figCtx = figCv.getContext('2d'), figImg = figCtx.createImageData(FIG_C, FIG_R);
  let pendingPlayer = null;
  // ASCII: dentro del frame se vacían las celdas que ocupa y se guarda su luz
  function prepPlayerAscii(put, glow) {
    const F = curFigure(), fx = st.vx - 3, fy = st.vy - 7, baseY = st.vy + 0.6;
    const cx0 = Math.floor(fx), cy0 = Math.floor(fy), light = [], vis = [];
    const occ = new Uint8Array(9 * 9);
    for (let r = 0; r < FIG_R; r++)
      for (let c = 0; c < FIG_C; c++) {
        if (!hitFig(F, figX(F, (c + 0.5) * FIG_SX), (r + 0.5) * FIG_SY)) continue;
        const wx = Math.floor(fx + (c + 0.5) / 3) - cx0, wy = Math.floor(fy + (r + 0.5) / 4) - cy0;
        occ[wy * 9 + wx] = 1;
      }
    for (let j = 0; j < 9; j++)
      for (let i = 0; i < 9; i++) {
        const z = put.z ? put.z(cx0 + i, cy0 + j) : -1e9, ok = z <= baseY;
        vis.push(ok); light.push(put.light(cx0 + i, cy0 + j));
        if (occ[j * 9 + i] && ok) put.clear(cx0 + i, cy0 + j, 0.82);
      }
    pendingPlayer = { F, light, vis, glow, fx, fy, cx0, cy0 };
  }
  function drawPlayerFine(view) {
    const Pp = pendingPlayer; pendingPlayer = null;
    if (!Pp) return;
    const F = Pp.F, gw = CW / 3, gh = CH / 4, night = st.night, dirB = F.mirror ? 'right' : st.dir;
    const ox = view.offX + (Pp.fx - view.gx0) * CW, oy = view.offY + (Pp.fy - view.gy0) * CH;
    const cells = [], data = figImg.data;
    data.fill(0);
    for (let r = 0; r < FIG_R; r++)
      for (let c = 0; c < FIG_C; c++) {
        const wx = Math.floor(Pp.fx + (c + 0.5) / 3) - Pp.cx0, wy = Math.floor(Pp.fy + (r + 0.5) / 4) - Pp.cy0;
        const ci = wy * 9 + wx;
        if (!Pp.vis[ci]) continue;
        const s = shadeFig(F, figX(F, (c + 0.5) * FIG_SX), (r + 0.5) * FIG_SY, dirB, night, F.blink);
        if (!s) continue;
        const L = Pp.light[ci], emis = s[4];
        const lr = emis ? 1 : clamp(L[0], 0.4, 1.2), lg = emis ? 1 : clamp(L[1], 0.4, 1.15), lb = emis ? 1 : clamp(L[2], 0.45, 1.15);
        const v = s[3], k = 0.42 + v * 0.95;
        const R8 = Math.min(255, s[0] * k * lr * 255) | 0, G8 = Math.min(255, s[1] * k * lg * 255) | 0, B8 = Math.min(255, s[2] * k * lb * 255) | 0;
        const q = (r * FIG_C + c) * 4;
        data[q] = R8 * 0.48; data[q + 1] = G8 * 0.48; data[q + 2] = B8 * 0.48; data[q + 3] = 240;
        cells.push(c, r, R8, G8, B8, v, emis);
      }
    ctx.save();
    // cuerpo base: una imagen suave (sin bloques) del color de cada punto, oscurecida
    figCtx.putImageData(figImg, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(figCv, 0, 0, FIG_C, FIG_R, ox, oy, FIG_C * gw, FIG_R * gh);
    ctx.font = `700 ${Math.max(4, Math.round(gh * 1.22))}px ${E.FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let n = 0; n < cells.length; n += 7) {
      const c = cells[n], r = cells[n + 1], v = cells[n + 5], emis = cells[n + 6];
      const ch = RAMP[Math.max(1, Math.min(RAMP.length - 1, Math.round(Math.min(1, v) * (RAMP.length - 1))))];
      if (emis && night > 0.4) { ctx.shadowColor = 'rgba(255,190,100,0.95)'; ctx.shadowBlur = CW * 1.3; }
      ctx.fillStyle = `rgb(${cells[n + 2]},${cells[n + 3]},${cells[n + 4]})`;
      ctx.fillText(ch, ox + (c + 0.5) * gw, oy + (r + 0.5) * gh);
      if (emis) ctx.shadowBlur = 0;
    }
    ctx.restore();
  }
  // pixel art: el mismo cuerpo muestreado a 2×4 subpíxeles por celda, con contorno
  function drawPlayerPixel(put, glow) {
    const F = curFigure(), sx0 = Math.round((st.vx - 3) * 2), sy0 = Math.round((st.vy - 7) * 4), baseY = st.vy + 0.6, night = st.night;
    const W2 = 14, H2 = 32, dirB = F.mirror ? 'right' : st.dir, buf = new Array(W2 * H2);
    for (let r = 0; r < H2; r++)
      for (let c = 0; c < W2; c++) buf[r * W2 + c] = shadeFig(F, figX(F, (c + 0.5) / 2), (r + 0.5) * ASPECT / 4, dirB, night, F.blink);
    const at = (r, c) => (r >= 0 && r < H2 && c >= 0 && c < W2 ? buf[r * W2 + c] : null);
    for (let r = -1; r <= H2; r++)
      for (let c = -1; c <= W2; c++) {
        const s = at(r, c);
        if (!s) {
          if (at(r - 1, c) || at(r + 1, c) || at(r, c - 1) || at(r, c + 1)) put.px(sx0 + c, sy0 + r, 0.06, 0.05, 0.05, baseY, 0);
          continue;
        }
        const k = 0.28 + s[3] * 0.95;
        put.px(sx0 + c, sy0 + r, s[0] * k, s[1] * k, s[2] * k, baseY, s[4] && glow ? 2 : s[4] ? 0 : 1);
      }
  }
  function lanternPos() {
    const F = curFigure(), vx = st.vx === undefined ? st.x : st.vx, vy = st.vy === undefined ? st.y : st.vy;
    if (!F.lamp) return { x: vx, y: vy - 3 };
    return { x: vx - 3 + figX(F, F.lamp.x) - 0.5, y: vy - 7 + F.lamp.y / ASPECT - 0.5 };
  }
  function drawPlayer(put) {
    const glow = st.night > 0.4;
    playerShadow(put);
    if (st.pixel) drawPlayerPixel(put, glow); else prepPlayerAscii(put, glow);
  }

  /* ---------------- gato del banco y patos del lago ---------------- */
  const CAT = [['/\\_/\\ ', 'ooooo '], ['(o.o) ', 'oeoeo '], ['(___)~', 'ooooot']];
  const CAT_PAL = { o: [1, 0.62, 0.25], e: [0.35, 1, 0.45], t: [1, 0.62, 0.25] };
  function drawCat(put, t) {
    const c = world.cat; if (!c) return;
    const blink = (t % 4) < 0.15;
    CAT.forEach(([chars, keys], j) => {
      for (let i = 0; i < 6; i++) {
        let ch = chars[i]; if (ch === ' ') continue;
        if (keys[i] === 'e' && blink) ch = '-';
        if (keys[i] === 't') ch = Math.sin(t * 2) > 0 ? '~' : 'ʃ';
        const col = CAT_PAL[keys[i]];
        put(c.x - 1 + i, c.y - 2 + j, ch, col[0], col[1], col[2], c.y + 1.6, keys[i] === 'e' && st.night > 0.5 ? 2 : 1);
      }
    });
  }
  const ducks = [];
  (function () {
    const rng = E.mulberry32(world.seed + 21), T = world.T;
    const water = (x, y) => x >= 0 && y >= 0 && x < W && y < H && T[idx(x, y)] === 2;
    const open = (x, y) => { for (let j = -2; j <= 2; j++) for (let i = -5; i <= 5; i++) if (!water(x + i, y + j)) return false; return true; };
    for (let tries = 0; tries < 30000 && ducks.length < 4; tries++) {
      const x = Math.floor(rng() * W), y = Math.floor(rng() * H);
      if (!open(x, y) || ducks.some((d) => Math.abs(d.x - x) < 6 && Math.abs(d.y - y) < 3)) continue;
      ducks.push({ x, y, vx: (rng() < 0.5 ? -1 : 1) * (1.2 + rng()), vy: 0, open, t: rng() * 5 });
    }
  })();
  function updateDucks(dt) {
    for (const d of ducks) {
      d.t -= dt;
      if (d.t < 0) { d.t = 2 + Math.random() * 4; d.vy = (Math.random() - 0.5) * 0.8; if (Math.random() < 0.25) d.vx = -d.vx; }
      const nx = d.x + d.vx * dt, ny = d.y + d.vy * dt;
      if (d.open(Math.round(nx + Math.sign(d.vx) * 2), Math.round(ny))) { d.x = nx; d.y = ny; } else { d.vx = -d.vx; d.vy = -d.vy; }
    }
  }
  function drawDucks(put, t) {
    for (const d of ducks) {
      const x = Math.round(d.x), y = Math.round(d.y), right = d.vx > 0;
      const bob = Math.sin(t * 3 + d.x) > 0.7 ? 1 : 0;
      const top = right ? '  o>' : '<o  ', bot = right ? '\\__)' : '(__/';
      for (let i = 0; i < 4; i++) {
        const tc = top[i];
        if (tc !== ' ') put(x - 2 + i, y - 1 + bob * 0, tc, tc === 'o' ? 0.25 : 1, tc === 'o' ? 0.7 : 0.6, tc === 'o' ? 0.35 : 0.15, 1e9, 1);
        put(x - 2 + i, y, bot[i], 0.96, 0.93, 0.85, 1e9, 1);
      }
      put(right ? x - 3 : x + 2, y, Math.sin(t * 4 + d.y) > 0 ? '~' : '-', 0.6, 0.8, 1, 1e9, 1);
    }
  }

  /* ---------------- fauna de día: pájaros y mariposas ---------------- */
  const birds = [];
  let birdT = 2;
  const butterflies = [];
  (function () {
    const rng = E.mulberry32(world.seed + 8);
    const F = new Set([E.MAT.FLOWER_P, E.MAT.FLOWER_Y, E.MAT.FLOWER_W, E.MAT.FLOWER_R, E.MAT.FLOWER_V]);
    const COLS = [[1, 0.85, 0.3], [1, 0.6, 0.85], [0.95, 0.95, 1], [0.6, 0.8, 1], [1, 0.55, 0.25]];
    for (let tries = 0; tries < 40000 && butterflies.length < 60; tries++) {
      const k = Math.floor(rng() * W * H);
      if (!F.has(world.mat[k])) continue;
      butterflies.push({ hx: k % W, hy: (k / W) | 0, ph: rng() * 50, c: COLS[Math.floor(rng() * COLS.length)] });
    }
  })();
  function updateBirds(dt) {
    birdT -= dt;
    if (birdT < 0 && st.night < 0.5) {
      birdT = 5 + Math.random() * 7;
      const dir = Math.random() < 0.5 ? 1 : -1;
      const x0 = dir > 0 ? st.cam.x / CW - 10 : (st.cam.x + canvas.width) / CW + 10;
      const y0 = st.cam.y / CH + Math.random() * (canvas.height / CH) * 0.7;
      const n = 3 + Math.floor(Math.random() * 4), vx = dir * (14 + Math.random() * 8), vy = (Math.random() - 0.5) * 3;
      for (let i = 0; i < n; i++) birds.push({ x: x0 - dir * (i * 3 + Math.random() * 2), y: y0 + Math.abs(i - n / 2) * 1.2, vx, vy, ph: Math.random() * 6, life: 30 });
    }
    for (let i = birds.length - 1; i >= 0; i--) {
      const b = birds[i];
      b.x += b.vx * dt; b.y += b.vy * dt + Math.sin(st.t * 2 + b.ph) * dt * 0.8; b.life -= dt;
      if (b.life < 0) birds.splice(i, 1);
    }
  }

  /* ---------------- render ---------------- */
  const lightsFrame = [];
  function render() {
    const t = st.t, vw = canvas.width, vh = canvas.height;
    const vx0 = st.cam.x / CW - 30, vx1 = (st.cam.x + vw) / CW + 30, vy0 = st.cam.y / CH - 16, vy1 = (st.cam.y + vh) / CH + 16;
    lightsFrame.length = 0;
    const night = st.night;
    for (const L of world.lights) {
      if (night < 0.02) break;
      if (L.x < vx0 || L.x > vx1 || L.y < vy0 || L.y > vy1) continue;
      let i = L.i;
      if (L.kind === 1) i *= 0.9 + Math.sin(t * 8 + L.ph) * 0.06 + Math.sin(t * 13.7 + L.ph * 2) * 0.04;
      else if (L.kind === 2) i *= (t % 1.4) < 0.7 ? 1 : 0.1;
      lightsFrame.push({ x: L.x, y: L.y, r: L.r, c: L.c, i: i * night });
    }
    if (st.mode !== 'intro' && night > 0.02) {
      // la luz del farol sigue al personaje de forma suave (sin saltos de celda en celda)
      const lp = lanternPos(), tx = lp.x + 0.5, ty = lp.y + 0.5;
      if (st.lpx === undefined || Math.abs(st.lpx - tx) > 12 || Math.abs(st.lpy - ty) > 12) { st.lpx = tx; st.lpy = ty; }
      const kk = Math.min(1, (st.dtR || 0.016) * 9);
      st.lpx += (tx - st.lpx) * kk; st.lpy += (ty - st.lpy) * kk;
      lightsFrame.push({ x: st.lpx, y: st.lpy, r: 30, c: [1, 0.72, 0.38], i: (1.04 + Math.sin(t * 6) * 0.025) * night });
    }
    if (night > 0.3) for (const f of fireflies) {
      if (f.x < vx0 || f.x > vx1 || f.y < vy0 || f.y > vy1) continue;
      const pulse = Math.max(0, Math.sin(t * 1.7 + f.ph * 3));
      if (pulse > 0.05) lightsFrame.push({ x: f.x, y: f.y, r: 7, c: [0.75, 1, 0.35], i: pulse * 0.7 * night });
    }
    for (const b of world.bytes) {
      if (st.bytes.indexOf(b.id) >= 0 || b.x < vx0 || b.x > vx1 || b.y < vy0 || b.y > vy1) continue;
      lightsFrame.push({ x: b.x + 0.5, y: b.y + 0.5, r: 12, c: [0.3, 0.95, 1], i: (0.8 + Math.sin(t * 3 + b.id) * 0.3) * night });
    }
    for (const p of particles) if (p.spark && p.life > 0.3) lightsFrame.push({ x: p.x, y: p.y, r: 4, c: [1, 0.55, 0.2], i: p.life / p.max });

    const amb = AMB_N.map((v, i) => v * night + AMB_D[i] * (1 - night));
    const view = R.frame(ctx, st.cam.x, st.cam.y, vw, vh, t, lightsFrame, (put) => {
      // agua: reflejos de la lluvia, corcho de pesca
      if (world.pier) {
        const b = world.pier.bob;
        put(b.x, b.y + (Math.sin(t * 2.2) > 0.6 ? 1 : 0), 'o', 1, 0.35, 0.3, undefined, 2);
      }
      for (const b of world.bytes) {
        if (st.bytes.indexOf(b.id) >= 0) continue;
        put(b.x, b.y, '◆', 0.4, 1, 1, undefined, 2);
        if (Math.sin(t * 4 + b.id) > 0.85) put(b.x + 1, b.y - 1, '+', 0.6, 1, 1, undefined, 2);
      }
      if (night > 0.3) for (const f of fireflies) {
        const pulse = Math.sin(t * 1.7 + f.ph * 3);
        if (pulse > 0.05) put(Math.floor(f.x), Math.floor(f.y), pulse > 0.6 ? '*' : '.', 0.8 * pulse + 0.2, 1 * pulse, 0.3 * pulse, undefined, 2);
      }
      // polillas alrededor de las farolas
      if (night > 0.5) for (const l of world.lamps) {
        if (l.x < vx0 || l.x > vx1 || l.y < vy0 || l.y > vy1) continue;
        for (let m = 0; m < 2; m++) {
          const a = t * (3 + m) + l.x * 0.3 + m * 2;
          put(Math.round(l.x + Math.cos(a) * 3), Math.round(l.y + Math.sin(a * 1.3) * 1.5), '.', 1, 0.95, 0.8, undefined, 2);
        }
      }
      drawDucks(put, t);
      const catFirst = world.cat && world.cat.y < st.y;
      if (catFirst) drawCat(put, t);
      if (st.mode !== 'intro') drawPlayer(put);
      if (!catFirst) drawCat(put, t);
      if (night < 0.6) {
        for (const f of butterflies) {
          if (f.hx < vx0 || f.hx > vx1 || f.hy < vy0 || f.hy > vy1) continue;
          const x = f.hx + Math.sin(t * 0.6 + f.ph) * 7 + Math.sin(t * 2.3 + f.ph * 3) * 1.5, y = f.hy + Math.sin(t * 0.9 + f.ph * 2) * 2.5 - 1;
          put(Math.round(x), Math.round(y), Math.sin(t * 14 + f.ph) > 0 ? 'Ж' : 'ж', f.c[0], f.c[1], f.c[2], 1e9, 1);
        }
        for (const b of birds) {
          const fl = Math.sin(t * 11 + b.ph);
          put(Math.round(b.x), Math.round(b.y), fl > 0.3 ? 'v' : fl < -0.3 ? '^' : '-', 0.12, 0.12, 0.15, 1e9, 0);
          put(Math.round(b.x + 4), Math.round(b.y + 9), '.', 0.03, 0.05, 0.03, 1e9, 0);
        }
      }
      if (st.mode !== 'intro') {
        if (st.path.length) {
          const [tx, ty] = st.path[st.path.length - 1];
          if ((t * 3) % 1 < 0.65) put(tx, ty, 'x', 1, 0.7, 0.3, undefined, 2);
        }
      }
      for (const p of particles) {
        const a = clamp(p.life / p.max, 0, 1);
        const ch = p.ripple ? (a > 0.5 ? 'o' : 'O') : p.ch;
        put(Math.floor(p.x), Math.floor(p.y), ch, p.c[0] * (p.mode === 2 ? a : 1), p.c[1] * (p.mode === 2 ? a : 1), p.c[2] * (p.mode === 2 ? a : 1), p.smoke ? undefined : 1e9, p.mode);
      }
      for (const d of drops) {
        put(Math.floor(d.x), Math.floor(d.y), '/', 0.5, 0.6, 0.8, undefined, 1);
        put(Math.floor(d.x) + 1, Math.floor(d.y) - 1, '/', 0.35, 0.42, 0.6, undefined, 1);
      }
    }, { ambient: amb, night, pixel: st.pixel });
    drawPlayerFine(view);
    drawOverlay(view);
  }

  function drawOverlay() {
    const ox = st.cam.x, oy = st.cam.y, t = st.t;
    st.labels.length = 0;
    const fs = Math.round(clamp(CH * 0.55, 11 * dpr, 14 * dpr));
    ctx.font = `700 ${fs}px ${E.FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const vis = (x, y) => x * CW - ox > -300 * dpr && x * CW - ox < canvas.width + 300 * dpr && y * CH - oy > -100 && y * CH - oy < canvas.height + 200;
    world.buildings.forEach((b) => {
      if (!vis(b.x + b.w / 2, b.y)) return;
      const near = st.nearB === b;
      const visited = b.type === 'project' && st.visited.indexOf(b.pi) >= 0;
      const text = (b.type === 'about' ? '⌂ ' : visited ? '✓ ' : '◆ ') + (b.type === 'about' ? 'SOBRE MÍ' : b.title.toUpperCase());
      const tw = ctx.measureText(text).width, pw = fs * 0.7, ph = fs * 0.45;
      const x = (b.x + b.w / 2) * CW - ox, y = b.y * CH - oy - fs * 1.3;
      const bw = tw + pw * 2, bh = fs + ph * 2;
      ctx.fillStyle = near ? 'rgba(24,16,6,0.9)' : 'rgba(4,7,10,0.78)';
      ctx.fillRect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeStyle = near ? '#ffb454' : b.color;
      ctx.strokeRect(x - bw / 2, y - bh / 2, bw, bh);
      ctx.fillStyle = near ? '#ffe08a' : b.color;
      ctx.fillText(text, x, y + fs * 0.05);
      st.labels.push({ b, x: x - bw / 2, y: y - bh / 2, w: bw, h: bh });
      if (near && st.mode === 'play') {
        const d = b.door, bounce = Math.abs(Math.sin(t * 4)) * CH * 0.6;
        ctx.fillStyle = '#ffb454';
        ctx.fillText('▼', (d.x + 0.5) * CW - ox, (d.y - 9) * CH - oy - bounce);
      }
    });
    if (st.mode === 'play') {
      // nombre sobre el personaje
      const nm = (P.name || '').split(' ')[0];
      ctx.font = `600 ${Math.round(fs * 0.85)}px ${E.FONT}`;
      ctx.fillStyle = 'rgba(255,240,200,0.85)';
      ctx.fillText(nm, (st.vx + 0.5) * CW - ox, (st.vy - 8.6) * CH - oy);
      // etiquetas de los objetos interactivos: siempre se sabe qué es cada cosa
      ctx.font = `700 ${Math.round(fs * 0.78)}px ${E.FONT}`;
      for (const o of world.objects) {
        if (o === st.near) continue;
        const [cx, cy] = o.cells[0];
        if (!vis(cx, cy)) continue;
        const text = OBJ_TAG[o.type] || o.title;
        const tw = ctx.measureText(text).width, x = (cx + 0.5) * CW - ox, y = (cy - (OBJ_H[o.type] || 7)) * CH - oy;
        ctx.fillStyle = 'rgba(4,7,10,0.62)';
        ctx.fillRect(x - tw / 2 - fs * 0.35, y - fs * 0.6, tw + fs * 0.7, fs * 1.2);
        ctx.fillStyle = 'rgba(230,230,210,0.85)'; ctx.fillText(text, x, y);
      }
      if (st.near) {
        const [cx, cy] = st.near.cells[0];
        const text = st.near.title.toUpperCase();
        ctx.font = `700 ${fs}px ${E.FONT}`;
        const tw = ctx.measureText(text).width;
        const x = (cx + 0.5) * CW - ox, y = (cy - (OBJ_H[st.near.type] || 7) - 1) * CH - oy;
        ctx.fillStyle = 'rgba(24,16,6,0.9)';
        ctx.fillRect(x - tw / 2 - fs * 0.6, y - fs * 0.9, tw + fs * 1.2, fs * 1.8);
        ctx.strokeStyle = '#ffb454'; ctx.strokeRect(x - tw / 2 - fs * 0.6, y - fs * 0.9, tw + fs * 1.2, fs * 1.8);
        ctx.fillStyle = '#ffe08a'; ctx.fillText(text, x, y);
      }
    }
  }

  /* ---------------- minimapa ---------------- */
  const mini = $('#minimap');
  const miniBase = document.createElement('canvas');
  (function () {
    miniBase.width = W; miniBase.height = H;
    const g = miniBase.getContext('2d'), img = g.createImageData(W, H);
    for (let k = 0; k < W * H; k++) {
      const [r, gg, b] = E.rgb(world.mini[k] || '#000000');
      img.data[k * 4] = r; img.data[k * 4 + 1] = gg; img.data[k * 4 + 2] = b; img.data[k * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  })();
  function sizeMini() {
    const maxW = isMobile ? Math.min(window.innerWidth - 40, 300) : 210;
    const sc = maxW / W;
    mini.width = W; mini.height = Math.round(H * ASPECT);
    mini.style.width = Math.round(W * sc) + 'px';
    mini.style.height = Math.round(H * sc * ASPECT) + 'px';
  }
  function drawMini() {
    const g = mini.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(miniBase, 0, 0, W, H * ASPECT);
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.5;
    g.strokeRect(st.cam.x / CW, (st.cam.y / CH) * ASPECT, canvas.width / CW, (canvas.height / CH) * ASPECT);
    world.bytes.forEach((b) => { if (st.bytes.indexOf(b.id) >= 0) { g.fillStyle = '#5cf2ff'; g.fillRect(b.x - 2, b.y * ASPECT - 2, 4, 4); } });
    if ((st.t * 2) % 1 < 0.7) { g.fillStyle = '#ffe08a'; g.fillRect(st.x - 3, st.y * ASPECT - 3, 7, 7); }
  }
  mini.addEventListener('click', (e) => {
    const r = mini.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * W), y = Math.floor(((e.clientY - r.top) / r.height) * H);
    const o = inb(x, y) ? world.occ[idx(x, y)] : -1;
    if (o >= 0) goToBuilding(world.buildings[o]); else goToCell(x, y);
    if (isMobile) $('#mapbox').classList.add('hidden');
  });

  /* ---------------- entrada ---------------- */
  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (st.mode === 'intro') { if (k === 'Enter' || k === ' ') { e.preventDefault(); startGame(); } return; }
    if (k === 'Escape') { if (st.mode === 'panel') closePanel(); else if (st.mode === 'quick') closeQuick(); return; }
    if (st.mode === 'panel') {
      if (st.panelProject >= 0 && (k === 'ArrowRight' || k === 'ArrowLeft')) { openProject((st.panelProject + (k === 'ArrowRight' ? 1 : PROJ.length - 1)) % PROJ.length); e.preventDefault(); }
      if (GAMES[st.panel] && GAMES[st.panel].key(k)) e.preventDefault();
      return;
    }
    if (st.mode === 'quick') { if (k === 'q' || k === 'Q') closeQuick(); return; }
    const kk = k.length === 1 ? k.toLowerCase() : k;
    if (DIRS[kk]) { e.preventDefault(); if (st.keys.indexOf(kk) < 0) st.keys.push(kk); }
    if (k === 'Shift') st.run = true;
    if (kk === 'e' || k === 'Enter' || k === ' ') { e.preventDefault(); interact(); }
    if (kk === 'q') openQuick();
    if (kk === 'm') $('#mapbox').classList.toggle('hidden');
    if (kk === 'r') toggleRain();
    if (kk === 'n') toggleNight();
    if (kk === 'p') togglePixel();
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
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 14 || st.mode !== 'play') return;
    const px = e.clientX * dpr, py = e.clientY * dpr;
    for (const l of st.labels) if (px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h) return goToBuilding(l.b);
    const x = Math.floor((px + st.cam.x) / CW), y = Math.floor((py + st.cam.y) / CH);
    if (!inb(x, y)) return;
    const o = world.occ[idx(x, y)];
    if (o >= 0) return goToBuilding(world.buildings[o]);
    for (const ob of world.objects) if (ob.cells.some(([cx, cy]) => Math.abs(cx - x) <= 6 && cy - y >= -1 && cy - y <= 7)) return goToObject(ob);
    goToCell(x, y);
  });
  canvas.addEventListener('wheel', (e) => { if (isMobile) return; e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }, { passive: false });
  function setZoom(z) { zoom = clamp(z, 0.7, 2); resize(); }
  $('#zin').onclick = () => setZoom(zoom * 1.15);
  $('#zout').onclick = () => setZoom(zoom / 1.15);
  $('#btn-map').onclick = () => $('#mapbox').classList.toggle('hidden');
  function toggleRain() {
    st.rain = !st.rain; store.set('pf_rain', st.rain);
    $('#btn-rain').classList.toggle('off', !st.rain);
    toast(st.rain ? '☂ Lluvia activada' : '☀ Lluvia desactivada', 1400);
  }
  $('#btn-rain').onclick = toggleRain;
  function toggleNight() {
    st.nightT = st.nightT > 0.5 ? 0 : 1; store.set('pf_night', st.nightT);
    $('#btn-night').textContent = st.nightT > 0.5 ? '☾' : '☀';
    toast(st.nightT > 0.5 ? '☾ Se hace de noche…' : '☀ Amanece', 1400);
  }
  $('#btn-night').onclick = toggleNight;
  function setPixel(v) {
    st.pixel = v; store.set('pf_pixel', v);
    $('#btn-pix').classList.toggle('on', v);
    $('#btn-pix').textContent = v ? '▦' : 'Aa';
    resize();
  }
  function togglePixel() { setPixel(!st.pixel); toast(st.pixel ? '▦ Modo pixel art' : 'Aa Modo ASCII', 1400); }
  $('#btn-pix').onclick = togglePixel;
  const OBJ_TAG = { sign: '? CARTEL', board: '▤ CV', mail: '✉ CONTACTO', fish: '><> PESCA', arcade: '▶ RECREATIVA', bugs: '✱ CAZA BUGS', cat: '^.^ GATO' };
  const OBJ_H = { sign: 6, board: 8, mail: 6, fish: 3, arcade: 9, bugs: 8, cat: 4 };
  const CAT_LINES = ['Miau.', 'Purrrr…', 'El gato te ignora con mucha elegancia.', '¡Miau! (te mira como si tu código no compilara)', 'Se estira y vuelve a dormirse.'];
  let catN = 0;
  function petCat() {
    toast('🐾 ' + CAT_LINES[catN++ % CAT_LINES.length], 2200);
    const c = world.cat;
    for (let i = 0; i < 6; i++) particles.push({ x: c.x + 2 + (Math.random() - 0.5) * 4, y: c.y - 3, vx: (Math.random() - 0.5) * 3, vy: -3 - Math.random() * 2, life: 1.2, max: 1.2, ch: '♥', c: [1, 0.45, 0.65], mode: 2 });
  }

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
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      particles.push({ x: b.x + 0.5, y: b.y + 0.5, vx: Math.cos(a) * 14, vy: Math.sin(a) * 6, life: 0.9, max: 0.9, ch: i % 2 ? '*' : '+', c: [0.4, 1, 1], mode: 2, spark: true });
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
    $('#stat-proj').textContent = `⌂ ${st.visited.length}/${PROJ.length}`;
  }

  /* ---------------- paneles ---------------- */
  function showPanel(title, html, kind) {
    $('#panel-title').textContent = title;
    $('#panel-body').innerHTML = html;
    $('#panel-body').scrollTop = 0;
    $('#panel').classList.remove('hidden');
    $('#toast').classList.remove('show');
    st.mode = 'panel'; st.panel = kind || 'generic'; st.keys = []; st.path.length = 0;
  }
  function closePanel() {
    $('#panel').classList.add('hidden');
    st.panelProject = -1; st.panel = null;
    stopGame();
    if (location.hash.startsWith('#p/')) history.replaceState(null, '', location.pathname + location.search);
    st.mode = 'play';
    if (world.doorMap.get(idx(st.x, st.y))) { for (let i = 0; i < 3; i++) if (canWalk(st.x, st.y + 1)) st.y++; st.dir = 'down'; }
    st.hint = ''; updateNear();
  }
  $('#panel-close').onclick = closePanel;
  $('#panel').addEventListener('click', (e) => { if (e.target.id === 'panel') closePanel(); });

  function openBuilding(b) { if (b.type === 'about') openAbout(); else openProject(b.pi); }

  // Renderiza el edificio con el mismo motor de luz, para la ficha del proyecto
  function buildingPreview(b, cell) {
    const pr = new E.Renderer(world);
    const cw = Math.round(cell * dpr), ch = Math.round(cell * ASPECT * dpr);
    pr.setCell(cw, ch);
    const mx = 8, my = 5;
    const c = document.createElement('canvas');
    c.width = (b.w + mx * 2) * cw; c.height = (b.h + my * 2) * ch;
    c.style.width = (b.w + mx * 2) * cell + 'px';
    const g = c.getContext('2d');
    const lights = world.lights.filter((L) => L.x > b.x - 30 && L.x < b.x + b.w + 30 && L.y > b.y - 20 && L.y < b.y + b.h + 20);
    pr.frame(g, (b.x - mx) * cw, (b.y - my) * ch, c.width, c.height, 2.3, lights, null, { ambient: [0.45, 0.52, 0.72] });
    return c;
  }

  function asciify(img, cols) {
    const ramp = ' .:-=+*#%@';
    const rows = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * cols / ASPECT));
    const tmp = document.createElement('canvas'); tmp.width = cols; tmp.height = rows;
    const tg = tmp.getContext('2d'); tg.drawImage(img, 0, 0, cols, rows);
    const data = tg.getImageData(0, 0, cols, rows).data;
    const cw = Math.round(7 * dpr), ch = Math.round(13 * dpr);
    const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * ch;
    c.style.width = cols * 7 + 'px';
    const g = c.getContext('2d'); g.fillStyle = '#05080a'; g.fillRect(0, 0, c.width, c.height);
    g.font = `700 ${Math.round(ch * 0.85)}px ${E.FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4, r = data[i], gg = data[i + 1], b = data[i + 2];
        const l = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
        const chr = ramp[Math.min(ramp.length - 1, Math.floor(l * ramp.length))];
        if (chr === ' ') continue;
        g.fillStyle = `rgb(${r},${gg},${b})`;
        g.fillText(chr, x * cw + cw / 2, y * ch + ch / 2);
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
    if (b) art.appendChild(buildingPreview(b, isMobile ? 4.5 : 7));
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
          img.style.maxWidth = '100%';
          tg.onclick = () => { ascii = !ascii; art.replaceChild(ascii ? node : img, ascii ? img : node); tg.textContent = ascii ? 'ver imagen' : 'ver ASCII'; };
          art.appendChild(tg);
        }
      };
      img.src = p.image;
    }
    $('#p-prev').onclick = () => openProject((i + PROJ.length - 1) % PROJ.length);
    $('#p-next').onclick = () => openProject((i + 1) % PROJ.length);
    $('#p-go').onclick = () => { closePanel(); if (b) teleport(b.door.x, b.door.y + 6); };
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
      <div class="art" id="a-art"></div>
      <p>${esc(P.about)}</p>
      <h3>TECNOLOGÍAS</h3>
      <div class="chips">${(P.skills || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
      ${timelineHtml()}
      <h3>CONTACTO</h3>
      ${contactHtml()}`;
    showPanel('Sobre mí', html, 'about');
    const hb = world.buildings.find((b) => b.type === 'about');
    if (hb) $('#a-art').appendChild(buildingPreview(hb, isMobile ? 4.5 : 7));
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
        <li>Ordenador: flechas o WASD (también en diagonal), <b>Shift</b> para correr, <b>E</b> para interactuar, clic para ir a un sitio, rueda para hacer zoom.</li>
        <li>Móvil: toca cualquier punto del mapa o un edificio y el personaje irá solo.</li>
        <li><b>Q</b> o el botón ⚡ abre la vista rápida con todo en una página.</li>
        <li><b>M</b> muestra el minimapa · <b>R</b> lluvia · <b>N</b> día/noche · <b>P</b> cambia entre ASCII y pixel art.</li>
      </ul>
      <h3>SECRETOS</h3>
      <p>Hay <b style="color:#5cf2ff">8 bytes ◆</b> brillando por el mapa, un muelle donde se pica bastante, una <b>recreativa</b>, una caseta para <b>cazar bugs</b> y un gato en un banco. Sin prisa 🙂</p>`, 'sign');
  }
  function interactObject(o) {
    if (o.type === 'arcade') return openRunner();
    if (o.type === 'bugs') return openBugs();
    if (o.type === 'cat') return petCat();
    if (o.type === 'sign') openWelcome();
    else if (o.type === 'mail') openContact();
    else if (o.type === 'board') openAbout();
    else if (o.type === 'fish') openFishing();
  }
  function teleport(x, y) {
    for (let k = 0; k < 8 && !canWalk(x, y); k++) y++;
    if (!canWalk(x, y)) return;
    for (let i = 0; i < 24; i++) particles.push({ x: st.x + 0.5, y: st.y - 2, vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 8, life: 0.6, max: 0.6, ch: '*', c: [1, 0.85, 0.5], mode: 2 });
    st.x = x; st.y = y; st.path.length = 0; st.dir = 'down';
    for (let i = 0; i < 24; i++) particles.push({ x: x + 0.5, y: y - 2, vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 8, life: 0.8, max: 0.8, ch: '+', c: [1, 0.85, 0.5], mode: 2 });
    st.lastDoor = -1; updateNear();
  }

  /* ---------------- minijuegos (todo en ASCII) ---------------- */
  // Pantalla de caracteres con color por celda → HTML con <span> agrupados
  class Scr {
    constructor(w, h) { this.w = w; this.h = h; this.clear(); }
    clear() { this.c = new Array(this.w * this.h).fill(' '); this.k = new Array(this.w * this.h).fill(''); }
    set(x, y, ch, col) {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      const i = y * this.w + x; this.c[i] = ch; if (col !== undefined) this.k[i] = col;
    }
    text(x, y, s, col, opaque) { for (let i = 0; i < s.length; i++) if (opaque || s[i] !== ' ') this.set(x + i, y, s[i], col); }
    art(x, y, rows, col) { rows.forEach((r, j) => this.text(x, y + j, r, Array.isArray(col) ? col[j] : col)); }
    html() {
      let out = '';
      for (let y = 0; y < this.h; y++) {
        let cur = null, buf = '';
        const flush = () => { if (buf) out += cur ? `<span style="color:${cur}">${esc(buf)}</span>` : esc(buf); buf = ''; };
        for (let x = 0; x < this.w; x++) {
          const i = y * this.w + x;
          if (this.k[i] !== cur) { flush(); cur = this.k[i]; }
          buf += this.c[i];
        }
        flush();
        if (y < this.h - 1) out += '\n';
      }
      return out;
    }
  }
  const GAMES = {};
  let gameRaf = 0, gameLast = 0;
  function runGame(name) {
    stopGame();
    const g = GAMES[name];
    gameLast = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - gameLast) / 1000); gameLast = now;
      g.tick(dt, now / 1000);
      gameRaf = requestAnimationFrame(loop);
    };
    gameRaf = requestAnimationFrame(loop);
  }
  function stopGame() { if (gameRaf) cancelAnimationFrame(gameRaf); gameRaf = 0; }
  const isNight = () => st.night > 0.5;

  /* ===== 1. PESCA ===== */
  const FISH = [
    { n: 'Bug común', w: 26, z: 7, sz: [8, 18], r: 1, art: ['  ><>'], d: 'Aparece en cualquier código. Casi inofensivo.' },
    { n: 'Bota vieja', w: 14, z: 7, sz: [38, 46], r: 1, art: ['   __', '  |  |', '  |  |__', '  |_____)'], d: 'No es un pez, pero cuenta como commit.' },
    { n: 'Pez Null Pointer', w: 18, z: 6, sz: [12, 30], r: 2, art: ['  ><(((º>'], d: 'Si lo miras directamente, deja de existir.' },
    { n: 'Trucha Asíncrona', w: 14, z: 5, sz: [25, 48], r: 2, art: ['  <º)))><', '     ...ya llegó'], d: 'Picó antes de que lanzaras la caña.' },
    { n: 'Pez Recursivo', w: 10, z: 5, sz: [20, 40], r: 3, art: [' ><>><>><>><>'], d: 'Para pescarlo, primero tienes que pescarlo.' },
    { n: 'Pato de goma', w: 8, z: 4, sz: [9, 14], r: 3, art: ['    __', '  <(o )___', '   ( ._> /', '    `---´'], d: 'Explícale tu código: lo arreglarás tú solo.' },
    { n: 'Calamar Spaghetti', w: 6, z: 4, sz: [60, 140], r: 4, art: ['   ,--.', '  ( oo )', '  /))((\\', ' ~ ~~ ~ ~'], d: 'Nadie sabe dónde empieza ni dónde acaba.' },
    { n: 'Kraken Legacy', w: 4, z: 3, sz: [300, 900], r: 5, art: ['     ___', '   /(o o)\\', '  ( (   ) )', '  /\\/\\ /\\/\\', '  COBOL·1987'], d: 'Nadie se atreve a tocarlo. Funciona.' }
  ];
  const fishRec = store.get('pf_fishrec', {});
  const FS = { state: 'idle', t0: 0, wait: 0, fish: null, pos: 0, res: null, jump: 0, scr: new Scr(50, 19), tipBend: 0 };
  function openFishing() {
    showPanel('Muelle de pesca', `
      <div class="game">
        <pre class="ascii" id="fish-scene"></pre>
        <div class="fishbar" id="fish-bar">&nbsp;</div>
        <div class="fishres" id="fish-res"></div>
        <div class="links" style="justify-content:center"><button class="btn btn-primary" id="fish-act">🎣 Lanzar caña <span class="lbl">[E]</span></button></div>
        <h3>COLECCIÓN · <span id="fish-n">${st.fish.length}</span>/${FISH.length}</h3>
        <div class="chips" id="fish-col"></div>
      </div>`, 'fish');
    FS.state = 'idle'; FS.res = null;
    $('#fish-act').onclick = fishAction;
    $('#fish-scene').onclick = fishAction;
    fishCollection();
    runGame('fish');
  }
  function fishCollection() {
    $('#fish-col').innerHTML = FISH.map((f) => {
      const got = st.fish.indexOf(f.n) >= 0;
      return `<span class="chip" style="${got ? '' : 'opacity:.3'}">${got ? `${esc(f.n)}${fishRec[f.n] ? ' · ' + fishRec[f.n] + ' cm' : ''} ${'★'.repeat(f.r)}` : '???'}</span>`;
    }).join('');
    $('#fish-n').textContent = st.fish.length;
  }
  function fishAction() {
    const now = performance.now() / 1000;
    if (FS.state === 'idle' || FS.state === 'done') {
      FS.state = 'cast'; FS.t0 = now; FS.wait = now + 2 + Math.random() * 3;
      let r = Math.random() * FISH.reduce((a, f) => a + f.w, 0);
      FS.fish = FISH.find((f) => (r -= f.w) < 0) || FISH[0];
      $('#fish-res').innerHTML = ''; $('#fish-act').innerHTML = '⏳ Esperando a que piquen…';
    } else if (FS.state === 'bite') {
      const f = FS.fish, hit = Math.abs(FS.pos - 12) <= f.z / 2;
      if (hit) {
        const size = Math.round(f.sz[0] + Math.pow(Math.random(), 1.6) * (f.sz[1] - f.sz[0]));
        const isNew = st.fish.indexOf(f.n) < 0, rec = !fishRec[f.n] || size > fishRec[f.n];
        if (isNew) { st.fish.push(f.n); store.set('pf_fish', st.fish); updateStats(); }
        if (rec) { fishRec[f.n] = size; store.set('pf_fishrec', fishRec); }
        FS.res = { f, size, isNew, rec };
        FS.state = 'jump'; FS.jump = now;
        $('#fish-act').innerHTML = '🐟 ¡Ya es tuyo!';
      } else {
        FS.state = 'done'; FS.res = null;
        $('#fish-res').innerHTML = '<div style="color:#f2648f">Tiraste demasiado pronto… o tarde. ¡Se ha escapado!</div>';
        $('#fish-act').innerHTML = '🎣 Lanzar otra vez <span class="lbl">[E]</span>';
      }
    }
  }
  function fishResult() {
    const { f, size, isNew, rec } = FS.res;
    $('#fish-res').innerHTML = `<div style="color:#a6e22e">¡Has pescado: <b>${esc(f.n)}</b>! <span style="color:#ffd84a">${'★'.repeat(f.r)}${'☆'.repeat(5 - f.r)}</span></div>
      <pre>${esc(f.art.join('\n'))}</pre>
      <div><b style="color:#5ccfe6">${size} cm</b>${isNew ? ' · <span style="color:#ffb454">¡NUEVO!</span>' : ''}${rec && !isNew ? ' · <span style="color:#ffb454">¡RÉCORD!</span>' : ''}</div>
      <div style="color:#7f948a">${esc(f.d)}</div>`;
    $('#fish-act').innerHTML = '🎣 Lanzar otra vez <span class="lbl">[E]</span>';
    fishCollection();
  }
  GAMES.fish = {
    key(k) { if (k === 'e' || k === 'E' || k === ' ' || k === 'Enter') { fishAction(); return true; } return false; },
    tick(dt, now) {
      const S = FS.scr, night = isNight();
      S.clear();
      const W2 = S.w, WATER = 11;
      if (FS.state === 'cast' && now > FS.wait) { FS.state = 'bite'; FS.t0 = now; $('#fish-act').innerHTML = '❗ ¡RECOGER! <span class="lbl">[E]</span>'; }
      if (FS.state === 'bite' && now - FS.t0 > 3.2) {
        FS.state = 'done';
        $('#fish-res').innerHTML = '<div style="color:#f2648f">Se cansó de esperar y se fue…</div>';
        $('#fish-act').innerHTML = '🎣 Lanzar otra vez <span class="lbl">[E]</span>';
      }
      // cielo
      if (night) {
        for (let i = 0; i < 30; i++) { const x = (i * 37) % W2, y = (i * 7) % 7; if (Math.sin(now * 2 + i) > -0.3) S.set(x, y, i % 4 ? '.' : '*', '#cfd8ff'); }
        S.art(41, 1, [' ,-.', '(  (', " `-'"], '#fff3c0');
      } else {
        S.art(40, 1, ['\\ | /', '- O -', '/ | \\'], '#ffd84a');
        const cx1 = ((now * 1.5) % (W2 + 12)) - 8, cx2 = ((now * 0.9 + 25) % (W2 + 12)) - 8;
        S.art(cx1, 1, [' .--. ', '(____)'], '#eef4ff'); S.art(cx2, 0, ['  .-.  ', '(___)_)'], '#d8e4f4');
      }
      // orilla lejana (detrás del agua, a la derecha del muelle)
      const shore = night ? '#1f4a2a' : '#3d8a46';
      for (let x = 16; x < W2; x++) {
        const h = Math.sin(x * 0.7) + Math.sin(x * 0.23 + 1);
        if (h > 0.9) S.set(x, WATER - 3, '^', shore);
        S.set(x, WATER - 2, h > 0.6 ? '^' : h > -0.2 ? 'A' : '♣', shore);
        S.set(x, WATER - 1, x % 3 ? '"' : ',', night ? '#173820' : '#2f6e38');
      }
      if (!night) for (const hx of [24, 41]) S.art(hx, WATER - 4, [' _^_', '|▫ |'], ['#c0604a', '#d8c8a8']);
      else for (const hx of [24, 41]) S.art(hx, WATER - 4, [' _^_', '|▪ |'], ['#5a3a3a', '#8a7a6a']), S.set(hx + 2, WATER - 3, '▫', '#ffd27a');
      // agua animada
      for (let y = WATER; y < S.h; y++)
        for (let x = 0; x < W2; x++) {
          const v = Math.sin(x * 0.45 + now * 2 + y) + Math.sin(x * 0.17 - now * 1.3 + y * 2);
          const deep = (y - WATER) / (S.h - WATER);
          const col = night ? (deep < 0.3 ? '#3a5a9a' : '#22345e') : (deep < 0.3 ? '#5aa8e6' : deep < 0.6 ? '#3a7cc0' : '#24558e');
          S.set(x, y, v > 1.2 ? '≈' : v > 0.3 ? '~' : v > -0.6 ? '-' : ' ', col);
        }
      for (let y = WATER; y < WATER + 5; y++) if (Math.sin(now * 5 + y * 2) > -0.2) S.text(41 + Math.round(Math.sin(now * 3 + y) * 1.2), y, '==', night ? '#fff3c0' : '#ffe68a');
      for (const x of [17, 24, 35, 45]) { const s = Math.sin(now * 1.5 + x) > 0; S.set(x, S.h - 1, s ? ')' : '(', '#3a9a4a'); S.set(x + (s ? 1 : 0), S.h - 2, s ? '(' : ')', '#2f7e3e'); }
      const ax = ((now * 3) % (W2 + 10)) - 5;
      S.text(W2 - ax, S.h - 3, '<><', night ? '#4a6a9a' : '#2a5a8a');
      // muelle
      for (let x = 0; x < 14; x++) { S.set(x, WATER, '=', '#c08a56'); S.set(x, WATER - 1, x % 4 === 0 ? '╥' : ' ', '#8a5a34'); }
      for (const x of [1, 6, 11]) for (let y = WATER + 1; y < S.h; y++) S.set(x, y, '║', '#6a4426');
      S.art(0, WATER - 2, ['[==]'], '#7a5a3a'); S.set(2, WATER - 3, 'c', '#d8d8d8');
      // pescador sentado en el borde del muelle (mismo aspecto que el personaje)
      const C = { H: '#f09850', S: '#ffcca0', E: '#ffffff', J: '#ff8442', W: '#fff4de', P: '#6a8af0', F: '#9a6a4a' };
      const fx0 = 8, fy0 = WATER - 5;
      S.text(fx0, fy0, ',##,', C.H);
      S.set(fx0, fy0 + 1, '(', C.S); S.set(fx0 + 1, fy0 + 1, '#', C.H); S.set(fx0 + 2, fy0 + 1, 'o', C.E); S.set(fx0 + 3, fy0 + 1, '>', C.S);
      S.text(fx0 - 1, fy0 + 2, '/[', C.J); S.set(fx0 + 1, fy0 + 2, '#', C.W); S.set(fx0 + 2, fy0 + 2, ']', C.J); S.set(fx0 + 3, fy0 + 2, '\\', C.J); S.set(fx0 + 4, fy0 + 2, 'o', C.S);
      S.text(fx0, fy0 + 3, '[=]', '#b08a5a');
      S.text(fx0, fy0 + 4, '[__', C.P); S.set(fx0 + 3, fy0 + 4, '\\', C.P);
      const kick = Math.sin(now * 2) > 0.6 ? 1 : 0;
      S.set(fx0 + 4, fy0 + 5, '\\', C.P); S.set(fx0 + 4 + kick, fy0 + 6, '"', C.F);
      // caña
      const cast = FS.state === 'cast' || FS.state === 'bite';
      const bite = FS.state === 'bite';
      const bend = bite ? 2 + Math.round(Math.sin(now * 25)) : 0;
      const rod = [];
      for (let i = 1; i <= 9; i++) rod.push([fx0 + 4 + i, fy0 + 2 - Math.round(i * (bite ? 0.35 : 0.6)) + (i > 6 ? Math.round((i - 6) * bend * 0.4) : 0)]);
      rod.forEach(([x, y], i) => S.set(x, y, i > 6 && bite ? '~' : '/', '#e0b47a'));
      const [tx, ty] = rod[rod.length - 1];
      S.set(tx + 1, ty, '.', '#e0b47a');
      // sedal y corcho
      const bx = 31, by = bite ? WATER + 1 + (Math.sin(now * 20) > 0 ? 1 : 0) : WATER + (Math.sin(now * 2.2) > 0.5 ? 1 : 0);
      if (cast) {
        const steps = bx - tx;
        for (let i = 1; i < steps; i++) { const p = i / steps; S.set(tx + i, ty + (by - ty) * p * p, '.', '#d8d8d8'); }
        S.set(bx, by, bite ? '◉' : 'o', '#ff5a4a');
        if (bite) {
          S.text(bx, by - 3, '!!', '#ffe14a');
          const rr = ((now - FS.t0) * 6) % 5;
          S.set(bx - 1 - rr, WATER, '(', '#bfe4ff'); S.set(bx + 1 + rr, WATER, ')', '#bfe4ff');
        } else {
          const p = clamp((now - FS.t0) / Math.max(0.1, FS.wait - FS.t0), 0, 1);
          const fxx = W2 - 2 - p * (W2 - 2 - bx - 2);
          S.text(fxx, S.h - 4 + Math.round(-p * 2), '<><', night ? '#7a9ad0' : '#123a6a');
        }
      } else if (FS.state === 'idle' || FS.state === 'done') {
        S.set(tx + 1, ty + 1, '¦', '#d8d8d8'); S.set(tx + 1, ty + 2, 'o', '#ff5a4a');
      }
      // salto del pez al pescarlo
      if (FS.state === 'jump') {
        const p = (now - FS.jump) / 1.1;
        const x = bx + (fx0 + 5 - bx) * p, y = WATER - Math.sin(p * Math.PI) * 7;
        S.text(x - 1, y, FS.res.f.r >= 4 ? '<°)))><' : '<°><', '#ffd84a');
        for (let i = 0; i < 4; i++) S.set(bx - 2 + i * 1.5, WATER - 1 - ((p * 6 * (i % 2 ? 1 : 0.6)) % 3), i % 2 ? '*' : "'", '#bfe4ff');
        if (p >= 1) { FS.state = 'done'; fishResult(); }
      }
      $('#fish-scene').innerHTML = S.html();
      // barra de tensión
      const bar = $('#fish-bar');
      if (bite) {
        const f = FS.fish, speed = 3 + (8 - f.z) * 0.9;
        FS.pos = ((Math.sin((now - FS.t0) * speed) + 1) / 2) * 24;
        const m = Math.round(FS.pos), half = f.z / 2;
        let h = '';
        for (let i = 0; i <= 24; i++) h += i === m ? '<span class="m">█</span>' : Math.abs(i - 12) <= half ? '<span class="z">▓</span>' : '<span class="o">░</span>';
        bar.innerHTML = h;
      } else bar.innerHTML = '&nbsp;';
    }
  };

  /* ===== 2. CAZA BUGS (aplasta-topos) ===== */
  const BUG_ART = {
    empty: ['         ', '  > _    ', '         '],
    bug: ['  \\ _ /  ', '  (o.o)  ', '  /|_|\\  '],
    big: [' \\\\(@@)// ', '  /####\\ ', '  /\\  /\\ '],
    feat: ['   ___   ', '  [ok!]  ', '   \'‾\'   '],
    splat: [' * . * . ', ' -SPLAT- ', ' . * . * '],
    oops: ['  ¡ups!  ', ' FEATURE ', '  rota   ']
  };
  const BUG_COL = { empty: '#2f6a3a', bug: '#ff6a5a', big: '#c47aff', feat: '#6aff8a', splat: '#ffd84a', oops: '#ffa040' };
  const BG = { state: 'ready', score: 0, combo: 0, time: 30, holes: [], next: 0, best: store.get('pf_bugs_best', 0), msg: '' };
  const KEYMAP = { 7: 0, 8: 1, 9: 2, 4: 3, 5: 4, 6: 5, 1: 6, 2: 7, 3: 8, q: 0, w: 1, e: 2, a: 3, s: 4, d: 5, z: 6, x: 7, c: 8 };
  function openBugs() {
    showPanel('Caza bugs', `
      <div class="game">
        <pre class="ascii center" id="bug-head"></pre>
        <div class="bug-grid" id="bug-grid">${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<button class="mon" data-i="${i}"><pre></pre></button>`).join('')}</div>
        <p class="ghelp">Aplasta los <b style="color:#ff6a5a">bugs</b> (clic, toque o teclas <kbd>7</kbd>…<kbd>3</kbd> / <kbd>Q</kbd>…<kbd>C</kbd>). Los <b style="color:#c47aff">gordos</b> valen 3. ¡No toques las <b style="color:#6aff8a">features</b>!</p>
        <div class="links" style="justify-content:center"><button class="btn btn-primary" id="bug-go">▶ Empezar <span class="lbl">[Espacio]</span></button></div>
      </div>`, 'bugs');
    BG.state = 'ready'; BG.holes = Array.from({ length: 9 }, () => ({ s: 'empty', t: 0 }));
    $('#bug-go').onclick = bugStart;
    $('#bug-grid').querySelectorAll('.mon').forEach((b) => (b.onclick = () => bugHit(+b.dataset.i)));
    runGame('bugs');
  }
  function bugStart() {
    BG.state = 'play'; BG.score = 0; BG.combo = 0; BG.time = 30; BG.next = 0.4; BG.msg = '';
    BG.holes.forEach((h) => { h.s = 'empty'; h.t = 0; });
    $('#bug-go').style.visibility = 'hidden';
  }
  function bugHit(i) {
    if (BG.state !== 'play') return;
    const h = BG.holes[i];
    if (h.s === 'bug' || h.s === 'big') {
      BG.combo++;
      BG.score += (h.s === 'big' ? 3 : 1) + (BG.combo % 5 === 0 ? 2 : 0);
      BG.msg = BG.combo % 5 === 0 ? `¡Combo x${BG.combo}! +2` : '';
      h.s = 'splat'; h.t = 0.35;
    } else if (h.s === 'feat') {
      BG.score = Math.max(0, BG.score - 3); BG.combo = 0; BG.msg = '¡Era una feature! −3';
      h.s = 'oops'; h.t = 0.6;
    }
  }
  GAMES.bugs = {
    key(k) {
      const kk = k.toLowerCase();
      if (BG.state !== 'play' && (k === ' ' || k === 'Enter')) { bugStart(); return true; }
      if (KEYMAP[kk] !== undefined) { bugHit(KEYMAP[kk]); return true; }
      return false;
    },
    tick(dt) {
      if (BG.state === 'play') {
        BG.time -= dt;
        const prog = 1 - BG.time / 30;
        BG.next -= dt;
        if (BG.next <= 0) {
          BG.next = 0.85 - prog * 0.45;
          const free = BG.holes.map((h, i) => (h.s === 'empty' ? i : -1)).filter((i) => i >= 0);
          if (free.length) {
            const h = BG.holes[free[Math.floor(Math.random() * free.length)]], r = Math.random();
            h.s = r < 0.18 ? 'feat' : r < 0.3 ? 'big' : 'bug';
            h.t = (h.s === 'big' ? 0.9 : 1.3) - prog * 0.55;
          }
        }
        BG.holes.forEach((h) => {
          if (h.s === 'empty') return;
          h.t -= dt;
          if (h.t <= 0) { if (h.s === 'bug' || h.s === 'big') { BG.combo = 0; BG.msg = 'Se escapó un bug a producción…'; } h.s = 'empty'; }
        });
        if (BG.time <= 0) {
          BG.state = 'over'; BG.time = 0;
          if (BG.score > BG.best) { BG.best = BG.score; store.set('pf_bugs_best', BG.best); BG.msg = '¡NUEVO RÉCORD!'; }
          else BG.msg = '';
          BG.holes.forEach((h) => (h.s = 'empty'));
          const b = $('#bug-go'); b.style.visibility = 'visible'; b.innerHTML = '↻ Otra vez <span class="lbl">[Espacio]</span>';
        }
      }
      const rank = BG.score >= 40 ? '10x engineer' : BG.score >= 28 ? 'Staff' : BG.score >= 18 ? 'Senior' : BG.score >= 9 ? 'Mid' : 'Junior';
      const head = new Scr(40, 3);
      head.text(0, 0, `PUNTOS ${String(BG.score).padStart(3, '0')}`, '#ffd84a');
      head.text(15, 0, `COMBO x${BG.combo}`, '#c47aff');
      head.text(28, 0, `RÉCORD ${String(BG.best).padStart(3, '0')}`, '#5ccfe6');
      const tw = Math.round((BG.time / 30) * 40);
      head.text(0, 1, '█'.repeat(tw) + '░'.repeat(40 - tw), BG.time < 8 ? '#ff6a5a' : '#3dff7a');
      const msg = BG.state === 'over' ? `FIN · ${BG.score} puntos · nivel: ${rank} ${BG.msg ? '· ' + BG.msg : ''}` : BG.state === 'ready' ? 'Pulsa Empezar: tienes 30 segundos' : BG.msg;
      head.text(Math.max(0, 20 - Math.floor(msg.length / 2)), 2, msg.slice(0, 40), '#f4ead6');
      $('#bug-head').innerHTML = head.html();
      const mons = $('#bug-grid').children;
      const blink = Math.floor(performance.now() / 500) % 2;
      BG.holes.forEach((h, i) => {
        const art = h.s === 'empty' ? ['         ', blink ? '  > _    ' : '  >      ', '         '] : BUG_ART[h.s];
        const key = '789456123'[i];
        const html = `<span style="color:#56606a">.---------.</span>\n` + art.map((r) => `<span style="color:#56606a">|</span><span style="color:${BUG_COL[h.s]}">${esc(r)}</span><span style="color:#56606a">|</span>`).join('\n') + `\n<span style="color:#56606a">'----${key}----'</span>`;
        const pre = mons[i].firstChild;
        if (pre.innerHTML !== html) pre.innerHTML = html;
      });
    }
  };

  /* ===== 3. DEPLOY RUNNER ===== */
  const RN = { state: 'ready', y: 0, vy: 0, obs: [], dist: 0, speed: 18, spawn: 0, best: store.get('pf_run_best', 0), coffee: 0, t: 0, scr: new Scr(56, 13) };
  function openRunner() {
    showPanel('Recreativa · Deploy Runner', `
      <div class="game">
        <pre class="ascii crt" id="run-scene"></pre>
        <p class="ghelp">Salta los <b style="color:#ff6a5a">bugs</b> y los <b style="color:#ffa040">merge conflicts</b> con <kbd>Espacio</kbd>, <kbd>↑</kbd> o tocando la pantalla. Los <b style="color:#ffd84a">cafés</b> dan puntos extra.</p>
      </div>`, 'runner');
    RN.state = 'ready'; RN.obs = []; RN.dist = 0; RN.y = 0; RN.vy = 0; RN.coffee = 0;
    $('#run-scene').onclick = runJump;
    runGame('runner');
  }
  function runJump() {
    if (RN.state !== 'play') { RN.state = 'play'; RN.obs = []; RN.dist = 0; RN.speed = 18; RN.spawn = 1; RN.y = 0; RN.vy = 0; RN.coffee = 0; return; }
    if (RN.y <= 0.01) RN.vy = 21;
  }
  GAMES.runner = {
    key(k) { if (k === ' ' || k === 'ArrowUp' || k === 'w' || k === 'W' || k === 'e' || k === 'E' || k === 'Enter') { runJump(); return true; } return false; },
    tick(dt) {
      const S = RN.scr, G = 10, night = isNight();
      RN.t += dt;
      if (RN.state === 'play') {
        RN.speed = 18 + RN.dist * 0.04;
        RN.dist += RN.speed * dt * 0.25;
        RN.vy -= 55 * dt; RN.y = Math.max(0, RN.y + RN.vy * dt); if (RN.y === 0) RN.vy = 0;
        RN.spawn -= dt;
        if (RN.spawn <= 0) {
          const r = Math.random();
          if (r < 0.5) RN.obs.push({ x: S.w + 1, k: 'bug', w: 4, h: 2 });
          else if (r < 0.8) RN.obs.push({ x: S.w + 1, k: 'wall', w: 3, h: 3 });
          else RN.obs.push({ x: S.w + 1, k: 'coffee', w: 4, h: 1, up: 4 });
          RN.spawn = 0.8 + Math.random() * 1.1 - Math.min(0.4, RN.dist * 0.0015);
        }
        RN.obs.forEach((o) => (o.x -= RN.speed * dt));
        RN.obs = RN.obs.filter((o) => o.x > -6 && !o.got);
        const py0 = G - 2 - Math.round(RN.y), px0 = 6, px1 = 8;
        for (const o of RN.obs) {
          const oy1 = G - (o.up || 0), oy0 = oy1 - o.h + 1;
          if (o.x <= px1 && o.x + o.w - 1 >= px0 && py0 <= oy1 && py0 + 2 >= oy0) {
            if (o.k === 'coffee') { o.got = true; RN.coffee++; RN.dist += 10; }
            else {
              RN.state = 'over';
              if (Math.floor(RN.dist) > RN.best) { RN.best = Math.floor(RN.dist); store.set('pf_run_best', RN.best); RN.newBest = true; } else RN.newBest = false;
            }
          }
        }
      }
      S.clear();
      // cielo y fondo con paralaje
      if (night) for (let i = 0; i < 20; i++) S.set((i * 23 + 7) % S.w, (i * 5) % 4 + 1, '.', '#8090c0');
      else { const c = S.w - ((RN.dist * 0.6) % (S.w + 10)); S.art(c, 1, [' .--. ', '(____)'], '#c8d8ec'); }
      const sky = '   _|‾|_      |‾‾|   __|‾‾‾|_    |‾|     _|‾|__   |‾‾‾|  ';
      const off = Math.floor(RN.dist * 1.2);
      for (let x = 0; x < S.w; x++) {
        const ch = sky[(x + off) % sky.length];
        if (ch !== ' ') S.set(x, 5 + (ch === '_' ? 1 : 0), ch, night ? '#2a3a6a' : '#6a8ab0');
        if (ch === '|' && (x + off) % 3 === 0) S.set(x, 7, ':', night ? '#ffd27a' : '#8aa0c0');
      }
      for (let x = 0; x < S.w; x++) S.set(x, 8, (x + off) % 9 === 0 ? '|' : ' ', night ? '#1e2a4a' : '#5a7aa0');
      // suelo
      const goff = Math.floor(RN.dist * 4);
      for (let x = 0; x < S.w; x++) {
        S.set(x, G + 1, '▀', '#7a6a5a');
        const h = (x + goff) % 11;
        S.set(x, G + 2, h === 0 ? '.' : h === 4 ? ',' : h === 7 ? "'" : ' ', '#5a4a3a');
      }
      // obstáculos
      for (const o of RN.obs) {
        const y1 = G - (o.up || 0);
        if (o.k === 'bug') S.art(o.x, y1 - 1, [' \\/ ', '(oo)'], ['#ff8a7a', '#ff5a4a']);
        else if (o.k === 'wall') S.art(o.x, y1 - 2, ['<<<', '===', '>>>'], ['#ffa040', '#ffd27a', '#ffa040']);
        else S.text(o.x, y1, 'c[_]', '#ffd84a');
      }
      // corredor
      const py = G - 2 - Math.round(RN.y);
      const run = RN.state === 'play' && RN.y === 0 ? Math.floor(RN.t * 12) % 2 : 0;
      const legs = RN.y > 0 ? '/ >' : run ? '/ \\' : ' |\\';
      S.art(6, py, [' o ', '/|\\', legs], ['#f2c29c', '#e0703a', '#34477a']);
      // marcador
      S.text(1, 0, 'DEPLOY RUNNER', '#c47aff');
      S.text(20, 0, `${String(Math.floor(RN.dist)).padStart(4, '0')} m`, '#ffd84a');
      S.text(30, 0, `☕ ${RN.coffee}`, '#ffd84a');
      S.text(40, 0, `RÉCORD ${String(RN.best).padStart(4, '0')}`, '#5ccfe6');
      if (RN.state === 'ready') { S.text(14, 3, '▶ PULSA ESPACIO O TOCA', '#ffffff', true); S.text(17, 4, 'PARA DESPLEGAR', '#8af', true); }
      if (RN.state === 'over') {
        S.text(15, 2, '✗ BUILD FAILED ✗', '#ff5a4a', true);
        S.text(12, 3, `${Math.floor(RN.dist)} m${RN.newBest ? ' · ¡NUEVO RÉCORD!' : ''}`, '#ffd84a', true);
        S.text(13, 4, 'Espacio / toca: reintentar', '#f4ead6', true);
      }
      $('#run-scene').innerHTML = S.html();
    }
  };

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
      if (bb) teleport(bb.door.x, bb.door.y + 6);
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
    let cols = E.textBitmap(text)[0].length + 1;
    let cell = Math.floor(Math.min(maxW / cols, maxCell || 12));
    if (cell < 5 && text.indexOf(' ') > 0) {
      const words = text.split(' '), mid = Math.ceil(words.length / 2);
      lines = [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
      cols = Math.max(...lines.map((l) => E.textBitmap(l)[0].length)) + 1;
      cell = Math.floor(Math.min(maxW / cols, maxCell || 12));
    }
    cell = Math.max(3, cell);
    const cw = Math.round(cell * dpr), ch = Math.round(cell * ASPECT * dpr), hh = ch >> 1;
    cv.width = cols * cw; cv.height = lines.length * 5 * ch;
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
          g.fillStyle = col;
          g.fillRect((c + off) * cw, li * 5 * ch + (r >> 1) * ch + (r & 1 ? hh : 0), cw, r & 1 ? ch - hh : hh);
        }
    });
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
    $('#btn-rain').classList.toggle('off', !st.rain);
    $('#btn-night').textContent = st.nightT > 0.5 ? '☾' : '☀';
    setPixel(st.pixel);
    $('#intro-tag').textContent = (P.tagline ? P.tagline + ' · ' : '') + PROJ.length + ' proyectos';
    $('#intro-help').innerHTML = isMobile
      ? 'Toca el mapa para moverte · cada edificio es un proyecto'
      : '<kbd>←↑↓→</kbd>/<kbd>WASD</kbd> moverse · <kbd>E</kbd> entrar · <kbd>Q</kbd> vista rápida · <kbd>Enter</kbd> empezar';
    document.title = `${P.name} · ${P.role}`;
    drawBanner($('#banner'), P.name, Math.min(window.innerWidth - 32, 900), 12);
    typeRole();
    updateStats();
  }

  /* ---------------- bucle ---------------- */
  let last = performance.now(), miniT = 0, frameN = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    update(dt);
    frameN++;
    if (st.mode !== 'panel' || frameN % 4 === 0) render();
    miniT -= dt;
    if (miniT < 0 && !$('#mapbox').classList.contains('hidden')) { miniT = 0.1; drawMini(); }
    requestAnimationFrame(frame);
  }
  window.addEventListener('resize', () => { resize(); sizeMini(); });
  resize(); sizeMini(); initUI();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { resize(); drawBanner($('#banner'), P.name, Math.min(window.innerWidth - 32, 900), 12); });

  const hash = decodeURIComponent(location.hash || '');
  if (hash === '#rapido') openQuick();
  else if (hash.startsWith('#p/')) {
    const id = hash.slice(3);
    const i = PROJ.findIndex((p, k) => (p.id || String(k)) === id);
    if (i >= 0) { startGame(true); openProject(i); }
  }
  requestAnimationFrame(frame);
  Object.assign(window.__game, { openProject, openAbout, openFishing, openBugs, openRunner, openQuick, teleport, setPixel, FS, BG, RN, fishAction });
})();
