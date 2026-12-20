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
    let base = isMobile ? w / 74 : w / 175;
    base = clamp(base, isMobile ? 4.6 : 6, 9) * zoom;
    CW = Math.max(4, Math.round(base * dpr));
    CH = Math.round(CW * ASPECT);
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
    nightT: 1, night: 1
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
    } else { fx = st.x + 0.5; fy = st.y - 4; }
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
    if (st.nearNpc) return talk(st.nearNpc);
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
    if (st.nearNpc) {
      setHint(tap ? `Toca a <b>${esc(st.nearNpc.name)}</b> para hablar` : `Pulsa <kbd>E</kbd> para hablar con <b>${esc(st.nearNpc.name)}</b>`, true);
    } else if (st.near) {
      const verb = st.near.type === 'fish' ? 'pescar' : st.near.type === 'mail' ? 'ver el contacto' : st.near.type === 'board' ? 'ver el CV' : 'leer';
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
    st.t += dt;
    updateNpcs(dt); updateBirds(dt);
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

  /* ---------------- personas: sprites de píxeles (7×16) con medios bloques ---------------- */
  // Cada celda muestra 2 píxeles: '▀' con color de letra = píxel de arriba y relleno = píxel de abajo.
  const HEADS = {
    down: ['..hHh..', '.hHHHh.', '.hSSSh.', '.SESES.', '..sSs..'],
    up: ['..hHh..', '.hHHHh.', '.hHHHh.', '.hhHhh.', '..sSs..'],
    right: ['..hHh..', '.hHHHH.', '.hhSSS.', '.hhSSE.', '..sSSs.']
  };
  const BODIES = {
    down: ['.CCWCC.', 'aCCWCCa', 'acCCCca', 'acCCCca', 'S.BBB.S'],
    up: ['.CCCCC.', 'aCKKKCa', 'aCKKKCa', 'acKKKca', 'S.BBB.S'],
    right: ['..CCC..', '.KCCCC.', '.KCaCC.', '.KCaCC.', '..BBSS.']
  };
  const LEGS6 = {
    down: [
      ['..PPP..', '..PpP..', '..P.P..', '..P.P..', '..p.p..', '.FF.FF.'],
      ['..PPP..', '..PpP..', '..P.P..', '..P.P..', '.FF.p..', '....FF.'],
      ['..PPP..', '..PpP..', '..P.P..', '..P.P..', '..p.FF.', '.FF....']
    ],
    right: [
      ['..PPP..', '..PPP..', '..PP...', '..PP...', '..pp...', '..FFF..'],
      ['..PPP..', '..PPPP.', '.PP..P.', '.P...P.', '.p...p.', 'FF...FF'],
      ['..PPP..', '..PPP..', '..PP...', '...P...', '..pp...', '..FFF..']
    ]
  };
  const mirror = (rows) => rows.map((r) => r.split('').reverse().join(''));
  const SPR = {};
  ['down', 'up', 'right', 'left'].forEach((d) => {
    const base = d === 'left' ? 'right' : d;
    SPR[d] = [0, 1, 2].map((f) => {
      const legs = LEGS6[base === 'up' ? 'down' : base][f];
      const rows = HEADS[base].concat(BODIES[base], legs);
      return d === 'left' ? mirror(rows) : rows;
    });
  });
  const LANTERN = { down: [6, 10], up: [6, 10], right: [5, 10], left: [1, 10] };
  const hexf = (h) => E.rgbf(h);
  function makePal(o) {
    const P0 = {
      H: '#6b3e22', h: '#3e2214', S: '#f2c29c', s: '#c48a64', E: '#1c1620', C: '#e0703a', c: '#a84a26', a: '#c85c30',
      W: '#f4ead6', K: '#7c5634', B: '#3a2a1c', P: '#34477a', p: '#24315a', F: '#2b1d16', m: '#3a3a40', L: '#ffd27a'
    };
    const out = {};
    Object.keys(P0).forEach((k) => (out[k] = hexf((o && o[k]) || P0[k])));
    return out;
  }
  const PLAYER_PAL = makePal();

  /* ---------------- vecinos: pasean por caminos y plaza, y se puede hablar con ellos ---------------- */
  function bfsFrom(sx, sy, goal, limit) {
    const prev = new Map(), s0 = idx(sx, sy), q = [s0];
    prev.set(s0, -1);
    for (let h = 0; h < q.length && h < (limit || 1e9); h++) {
      const k = q[h], x = k % W, y = (k / W) | 0;
      if (k !== s0 && goal(x, y)) {
        const out = []; let c = k;
        while (c !== s0) { out.push([c % W, (c / W) | 0]); c = prev.get(c); }
        return out.reverse();
      }
      for (const [dx, dy] of DIR8) {
        const nx = x + dx, ny = y + dy;
        if (!canWalk(nx, ny) || (dx && dy && (!canWalk(x + dx, y) || !canWalk(x, y + dy)))) continue;
        const nk = idx(nx, ny);
        if (prev.has(nk)) continue;
        prev.set(nk, k); q.push(nk);
      }
    }
    return null;
  }
  const strollCells = [];
  for (let k = 0; k < W * H; k += 3) { const t = world.T[k]; if ((t === 4 || t === 5) && world.walk[k] && world.reach[k]) strollCells.push(k); }
  const firstName = (P.name || '').split(' ')[0] || 'quien vive aquí';
  const LINES = [
    () => { const p = PROJ[Math.floor(Math.random() * PROJ.length)]; return p ? `¿Has entrado ya en «${p.title}»? Dicen que está muy bien hecho.` : '¡Buenas!'; },
    () => 'Si tienes prisa, pulsa Q: te lo enseña todo en una sola página.',
    () => 'De noche las ventanas brillan que da gusto. Prueba a pulsar N.',
    () => 'Hay ocho bytes escondidos por el pueblo. Yo solo he encontrado uno…',
    () => 'En el muelle pican bugs. Literalmente.',
    () => `La casa grande es de ${firstName}. Siempre está programando algo.`,
    () => 'Todo este pueblo está hecho solo con caracteres. Ni una imagen. ¿A que no lo parece?',
    () => 'El tablón de la plaza tiene el CV, por si vienes de recursos humanos 😉',
    () => 'Cuando llueve, el agua del lago hace ondas. Me paso horas mirándolas.',
    () => 'Cada edificio es un proyecto. Entra por la puerta y te lo cuenta todo.'
  ];
  const VILLAGERS = [
    { name: 'Marta', pal: { C: '#4f9a5a', c: '#356e3e', a: '#45864f', K: '#4f9a5a', H: '#e0c070', h: '#a88a40', P: '#5a4a3a', p: '#3e3328' } },
    { name: 'Iker', pal: { C: '#6a5acd', c: '#4a3e96', a: '#5d4fba', K: '#6a5acd', H: '#221c1c', h: '#0e0c0c', P: '#3a3a3a', p: '#262626', W: '#6a5acd' } },
    { name: 'Rosa', pal: { C: '#b07aa8', c: '#80557a', a: '#a06c98', K: '#b07aa8', H: '#e8e8ea', h: '#b0b0b4', P: '#4a3a5a', p: '#33283f', S: '#e8b898' } },
    { name: 'Leo', pal: { C: '#d8b040', c: '#a07e26', a: '#c49e38', K: '#d8b040', H: '#a0502a', h: '#6a3018', P: '#2a5a6a', p: '#1d4250', S: '#c8906a' } }
  ];
  const npcs = VILLAGERS.map((v, i) => {
    const k = strollCells[Math.floor(((i + 1) / (VILLAGERS.length + 1)) * strollCells.length)] || idx(world.spawn.x, world.spawn.y);
    return { name: v.name, pal: makePal(v.pal), x: k % W, y: (k / W) | 0, dir: 'down', step: 0, moving: 0, cool: 0, wait: 1 + i, path: [], say: '', sayT: 0, line: i * 3 };
  });
  function updateNpcs(dt) {
    for (const n of npcs) {
      n.moving = Math.max(0, n.moving - dt);
      n.sayT = Math.max(0, n.sayT - dt);
      if (n.wait > 0) { n.wait -= dt; continue; }
      if (!n.path.length) {
        const target = strollCells[Math.floor(Math.random() * strollCells.length)];
        const tx = target % W, ty = (target / W) | 0;
        if (Math.abs(tx - n.x) + Math.abs(ty - n.y) * 2 > 160) { n.wait = 0.5; continue; }
        n.path = bfsFrom(n.x, n.y, (x, y) => x === tx && y === ty, 60000) || [];
        n.wait = n.path.length ? 0 : 1;
        continue;
      }
      n.cool -= dt;
      if (n.cool > 0) continue;
      const [nx, ny] = n.path[0];
      if (st.mode !== 'intro' && Math.abs(nx - st.x) < 6 && Math.abs(ny - st.y) < 2) { n.cool = 0.3; continue; }
      n.path.shift();
      const dx = nx - n.x, dy = ny - n.y;
      if (!canWalk(nx, ny)) { n.path.length = 0; continue; }
      n.dir = dx > 0 ? 'right' : dx < 0 ? 'left' : dy < 0 ? 'up' : 'down';
      n.x = nx; n.y = ny; n.step++; n.moving = 0.25;
      n.cool = dy ? 0.17 : 0.1;
      if (!n.path.length) n.wait = 2 + Math.random() * 5;
    }
    if (st.mode === 'play') {
      const nn = npcs.find((n) => Math.abs(n.x - st.x) <= 8 && Math.abs(n.y - st.y) <= 3) || null;
      if (nn !== st.nearNpc) { st.nearNpc = nn; st.hint = ''; updateHint(); }
    }
  }
  function talk(n) {
    n.say = LINES[n.line++ % LINES.length]();
    n.sayT = 5.5; n.wait = Math.max(n.wait, 5.5);
    n.dir = st.x > n.x + 2 ? 'right' : st.x < n.x - 2 ? 'left' : st.y < n.y ? 'up' : 'down';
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

  // x,y = celda de los pies (centro). La figura ocupa x-3..x+3, y-7..y.
  function drawPerson(put, x, y, dir, frame, pal, lantern, glow) {
    const rows = SPR[dir][frame].slice();
    if (lantern) {
      const [lc, lr] = LANTERN[dir];
      const set = (r, c, ch) => { rows[r] = rows[r].slice(0, c) + ch + rows[r].slice(c + 1); };
      set(lr, lc, 'm'); set(lr + 1, lc, 'L'); set(lr + 2, lc, 'L'); set(lr + 3, lc, 'm');
    }
    const baseY = y + 0.6;
    for (let cr = 0; cr < 8; cr++) {
      const top = rows[cr * 2], bot = rows[cr * 2 + 1];
      for (let c = 0; c < 7; c++) {
        const a = top[c], b = bot[c];
        if (a === '.' && b === '.') continue;
        const isL = a === 'L' || b === 'L';
        const mode = isL && glow ? 2 : 1;
        const wx = x - 3 + c, wy = y - 7 + cr;
        if (a !== '.' && b !== '.') { const ca = pal[a], cb = pal[b]; put(wx, wy, '▀', ca[0], ca[1], ca[2], baseY, mode, cb); }
        else if (a !== '.') { const ca = pal[a]; put(wx, wy, '▀', ca[0], ca[1], ca[2], baseY, mode); }
        else { const cb = pal[b]; put(wx, wy, '▄', cb[0], cb[1], cb[2], baseY, mode); }
      }
    }
    // sombra de contacto bajo los pies
    for (let i = -2; i <= 2; i++) put(x + i, y + 1, '▀', 0.02, 0.03, 0.02, baseY + 0.5, 0);
  }
  function lanternPos() {
    const [lc] = LANTERN[st.dir];
    return { x: st.x - 3 + lc, y: st.y - 1 };
  }
  function drawPlayer(put) {
    const walking = st.moving > 0;
    const frame = walking ? 1 + (Math.floor(st.step / 3) % 2) : 0;
    drawPerson(put, st.x, st.y, st.dir, frame, PLAYER_PAL, true, st.night > 0.4);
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
      const lp = lanternPos();
      lightsFrame.push({ x: lp.x + 0.5, y: lp.y + 0.5, r: 32, c: [1, 0.72, 0.38], i: (1.05 + Math.sin(t * 10) * 0.05 + Math.sin(t * 23) * 0.03) * night });
    }
    if (night > 0.3) for (const n of npcs) {
      const [lc] = LANTERN[n.dir];
      lightsFrame.push({ x: n.x - 3 + lc + 0.5, y: n.y - 0.5, r: 22, c: [1, 0.72, 0.4], i: 0.8 * night });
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
      const spr = npcs.map((n) => ({ y: n.y, fn: () => drawPerson(put, n.x, n.y, n.dir, n.moving > 0 ? 1 + (Math.floor(n.step / 3) % 2) : 0, n.pal, night > 0.4, night > 0.4) }));
      if (st.mode !== 'intro') spr.push({ y: st.y + 0.1, fn: () => drawPlayer(put) });
      spr.sort((a, b) => a.y - b.y).forEach((s) => s.fn());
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
    }, { ambient: amb, night });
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
      ctx.fillText(nm, (st.x + 0.5) * CW - ox, (st.y - 8.8) * CH - oy);
      for (const n of npcs) {
        if (n.sayT <= 0 && st.nearNpc !== n) continue;
        const x = (n.x + 0.5) * CW - ox, y0 = (n.y - 8.2) * CH - oy;
        if (n.sayT <= 0) {
          ctx.font = `600 ${Math.round(fs * 0.85)}px ${E.FONT}`; ctx.fillStyle = 'rgba(255,240,200,0.85)';
          ctx.fillText(n.name, x, y0 - fs * 0.3); continue;
        }
        ctx.font = `600 ${Math.round(fs * 0.9)}px ${E.FONT}`;
        const words = n.say.split(' '), lines = []; let cur = '';
        words.forEach((w) => { if ((cur + ' ' + w).trim().length > 30) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
        if (cur) lines.push(cur);
        const lh = fs * 1.2, tw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + fs * 1.4, th = lines.length * lh + fs * 1.6;
        const bx = clamp(x - tw / 2, 8, canvas.width - tw - 8), by = y0 - th - fs * 0.6;
        ctx.globalAlpha = Math.min(1, n.sayT * 2);
        ctx.fillStyle = 'rgba(250,244,228,0.96)'; ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = Math.max(1, dpr * 1.5);
        ctx.beginPath(); ctx.rect(bx, by, tw, th); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - fs * 0.5, by + th); ctx.lineTo(x, by + th + fs * 0.7); ctx.lineTo(x + fs * 0.4, by + th); ctx.fill();
        ctx.fillStyle = '#7a4a1a'; ctx.textAlign = 'left';
        ctx.font = `700 ${Math.round(fs * 0.8)}px ${E.FONT}`; ctx.fillText(n.name.toUpperCase(), bx + fs * 0.7, by + fs * 0.75);
        ctx.font = `600 ${Math.round(fs * 0.9)}px ${E.FONT}`; ctx.fillStyle = '#1e1e22';
        lines.forEach((l, i) => ctx.fillText(l, bx + fs * 0.7, by + fs * 1.65 + i * lh));
        ctx.textAlign = 'center'; ctx.globalAlpha = 1;
      }
      if (st.near) {
        const [cx, cy] = st.near.cells[0];
        const text = st.near.title.toUpperCase();
        ctx.font = `700 ${fs}px ${E.FONT}`;
        const tw = ctx.measureText(text).width;
        const x = (cx + 0.5) * CW - ox, y = (cy - 8) * CH - oy;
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
      if (st.panel === 'fish' && (k === 'e' || k === 'E' || k === ' ' || k === 'Enter')) { e.preventDefault(); fishAction(); }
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
    for (const n of npcs) if (Math.abs(n.x - x) <= 3 && y >= n.y - 8 && y <= n.y + 1) {
      if (Math.abs(n.x - st.x) <= 8 && Math.abs(n.y - st.y) <= 3) return talk(n);
      const p = bfs((a, b) => Math.abs(a - n.x) <= 6 && Math.abs(b - n.y) <= 2);
      if (p) { st.path = p; st.arrive = { type: 'npc', npc: n, cells: [[n.x, n.y]], r: 0 }; }
      return;
    }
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
    if (kind !== 'fish') $('#toast').classList.remove('show');
    st.mode = 'panel'; st.panel = kind || 'generic'; st.keys = []; st.path.length = 0;
  }
  function closePanel() {
    $('#panel').classList.add('hidden');
    st.panelProject = -1; st.panel = null;
    if (fishing.raf) { cancelAnimationFrame(fishing.raf); fishing.raf = 0; }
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
        <li><b>M</b> muestra el minimapa · <b>R</b> activa o quita la lluvia · <b>N</b> cambia entre día y noche.</li>
      </ul>
      <h3>SECRETOS</h3>
      <p>Hay <b style="color:#5cf2ff">8 bytes ◆</b> brillando por el mapa y un muelle donde se pica bastante. Sin prisa 🙂</p>`, 'sign');
  }
  function interactObject(o) {
    if (o.type === 'npc') return talk(o.npc);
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
      } else $('#fish-res').innerHTML = '<div style="color:#f2648f">Se ha escapado… ¡prueba otra vez!</div>';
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
      const row = (bite && Math.sin(now * 20) > 0 ? 4 : 3) + 1;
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

  const hash = decodeURIComponent(location.hash || '');
  if (hash === '#rapido') openQuick();
  else if (hash.startsWith('#p/')) {
    const id = hash.slice(3);
    const i = PROJ.findIndex((p, k) => (p.id || String(k)) === id);
    if (i >= 0) { startGame(true); openProject(i); }
  }
  requestAnimationFrame(frame);
  Object.assign(window.__game, { openProject, openAbout, openFishing, openQuick, teleport, npcs });
})();
