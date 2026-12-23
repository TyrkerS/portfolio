/* ==========================================================================
   RENDER — "shader ASCII"
   1) cada celda visible recibe luz ambiente (luna) + luces puntuales de color
   2) color = material × luz (+ emisión); el carácter sale de la luminancia
   3) se pintan los glifos en blanco y se tiñen de golpe con una imagen
      de colores (1 píxel por celda) → miles de celdas a 60 fps
   4) capa de fondo suavizada + bloom para los halos de luz
   ========================================================================== */
(function () {
  'use strict';
  const E = window.E;
  const ASPECT = 1.85;

  E.Renderer = class {
    constructor(world) {
      this.w = world;
      this.cols = 0; this.rows = 0;
      this.colCv = document.createElement('canvas');
      this.bgCv = document.createElement('canvas');
      this.bloomCv = document.createElement('canvas');
      this.bloom2 = document.createElement('canvas');
      this.glyCv = document.createElement('canvas');
      this.ambient = [0.62, 0.7, 0.95];
      this.cloudN = E.makeNoise(4242);
      this.fills = [];
      this.pxList = [];
      this.pixCv = document.createElement('canvas');
    }
    setCell(cw, ch) {
      this.cw = cw; this.ch = ch;
      this.atlas = new E.Atlas(cw, ch);
      this.rampIdx = E.mats.map((m) => Array.from(m.ramp).map((c) => this.atlas.idx(c)));
      this.codeIdx = new Map();
      this.covs = [];
      this.cols = 0;
    }
    // cobertura de cada glifo en una rejilla 2×4 (para el modo pixel art)
    cov(i) {
      let c = this.covs[i];
      if (c) return c;
      c = new Float32Array(8);
      if (i) {
        const at = this.atlas, cw = this.cw, ch = this.ch;
        const d = at.g.getImageData(at.sx[i], at.sy[i], cw, ch).data;
        const sum = new Float32Array(8), cnt = new Float32Array(8);
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const s = Math.min(3, Math.floor((y / ch) * 4)) * 2 + (x * 2 >= cw ? 1 : 0);
          sum[s] += d[(y * cw + x) * 4 + 3]; cnt[s] += 255;
        }
        for (let s = 0; s < 8; s++) c[s] = Math.min(1, Math.pow(sum[s] / cnt[s], 0.75) * 2.1);
      }
      this.covs[i] = c;
      return c;
    }
    ci(code) {
      let i = this.codeIdx.get(code);
      if (i === undefined) { i = this.atlas.idx(String.fromCharCode(code)); this.codeIdx.set(code, i); }
      return i;
    }
    ensure(cols, rows) {
      if (cols === this.cols && rows === this.rows) return;
      this.cols = cols; this.rows = rows;
      const n = cols * rows;
      this.LR = new Float32Array(n); this.LG = new Float32Array(n); this.LB = new Float32Array(n);
      this.CI = new Int16Array(n); this.Z = new Float32Array(n);
      [this.colCv, this.bgCv, this.bloomCv].forEach((c) => { c.width = cols; c.height = rows; });
      this.bloom2.width = Math.max(1, Math.ceil(cols / 4)); this.bloom2.height = Math.max(1, Math.ceil(rows / 4));
      this.colCtx = this.colCv.getContext('2d'); this.bgCtx = this.bgCv.getContext('2d'); this.blCtx = this.bloomCv.getContext('2d');
      this.colImg = this.colCtx.createImageData(cols, rows);
      this.bgImg = this.bgCtx.createImageData(cols, rows);
      this.blImg = this.blCtx.createImageData(cols, rows);
      this.glyCv.width = cols * this.cw; this.glyCv.height = rows * this.ch;
      this.pixCv.width = cols * 2; this.pixCv.height = rows * 4;
      this.pixCtx = this.pixCv.getContext('2d'); this.pixImg = this.pixCtx.createImageData(cols * 2, rows * 4);
      this.gly = this.glyCv.getContext('2d');
    }

    /* Dibuja la vista. lights: [{x,y,r,c:[r,g,b],i}]; dyn(put) pinta lo dinámico. */
    frame(ctx, camX, camY, vw, vh, t, lights, dyn, opts) {
      const w = this.w, W = w.W, H = w.H, cw = this.cw, chh = this.ch;
      const gx0 = Math.floor(camX / cw), gy0 = Math.floor(camY / chh);
      const offX = Math.round(gx0 * cw - camX), offY = Math.round(gy0 * chh - camY);
      const cols = Math.ceil(vw / cw) + 2, rows = Math.ceil(vh / chh) + 2;
      this.ensure(cols, rows);
      const n = cols * rows;
      const LR = this.LR, LG = this.LG, LB = this.LB, CI = this.CI, Z = this.Z;
      const amb = (opts && opts.ambient) || this.ambient;
      const night = opts && opts.night !== undefined ? opts.night : 1, day = 1 - night;
      LR.fill(amb[0]); LG.fill(amb[1]); LB.fill(amb[2]);
      // de día: sombras de nubes que se desplazan sobre el paisaje
      if (day > 0.02) {
        const cn = this.cloudN, k = day * 0.38;
        for (let j = 0; j < rows; j += 2)
          for (let i = 0; i < cols; i += 2) {
            const c = cn((gx0 + i) * 0.011 - t * 0.018, (gy0 + j) * 0.02 - t * 0.006, 2);
            const f = 1 - k * Math.min(1, Math.max(0, (c - 0.56) * 7));
            if (f > 0.999) continue;
            for (let jj = j; jj < j + 2 && jj < rows; jj++)
              for (let ii = i; ii < i + 2 && ii < cols; ii++) { const p = jj * cols + ii; LR[p] *= f; LG[p] *= f; LB[p] *= f; }
          }
      }

      // luces puntuales
      for (const L of lights) {
        const rx = L.r, ry = L.r / ASPECT;
        const x0 = Math.max(gx0, Math.floor(L.x - rx)), x1 = Math.min(gx0 + cols - 1, Math.ceil(L.x + rx));
        const y0 = Math.max(gy0, Math.floor(L.y - ry)), y1 = Math.min(gy0 + rows - 1, Math.ceil(L.y + ry));
        if (x0 > x1 || y0 > y1) continue;
        const r2 = L.r * L.r, inv = 1 / L.r, cr = L.c[0] * L.i, cg = L.c[1] * L.i, cb = L.c[2] * L.i;
        for (let y = y0; y <= y1; y++) {
          const dy = (y + 0.5 - L.y) * ASPECT, dy2 = dy * dy, row = (y - gy0) * cols - gx0;
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - L.x, d2 = dx * dx + dy2;
            if (d2 >= r2) continue;
            let f = 1 - Math.sqrt(d2) * inv; f *= f;
            const p = row + x;
            LR[p] += cr * f; LG[p] += cg * f; LB[p] += cb * f;
          }
        }
      }

      const mat = w.mat, alb = w.alb, fch = w.fch, dep = w.dep, emT = w.emT, emR = w.emR, emG = w.emG, emB = w.emB;
      // reflejos: cada luz deja una estela vertical temblorosa sobre el agua que tiene debajo
      if (night > 0.05) for (const L of lights) {
        if (L.r < 10) continue;
        const lx = Math.floor(L.x), len = Math.min(26, L.r * 0.8);
        const cr = L.c[0] * L.i, cg = L.c[1] * L.i, cb = L.c[2] * L.i;
        for (let dy = 2; dy < len; dy++) {
          const y = Math.floor(L.y) + dy, j = y - gy0;
          if (j < 0 || j >= rows || y < 0 || y >= H) continue;
          const fall = (1 - dy / len) * 0.75;
          const wob = Math.sin(t * 3 + y * 1.3) * 1.2 + Math.sin(t * 5.1 + y * 0.7) * 0.6;
          for (let ddx = -2; ddx <= 2; ddx++) {
            const x = lx + ddx + Math.round(wob), i = x - gx0;
            if (i < 0 || i >= cols || x < 0 || x >= W || mat[y * W + x] !== E.MAT.WATER) continue;
            const f = fall * (1 - Math.abs(ddx) / 3) * (0.6 + 0.4 * Math.sin(t * 7 + y * 2.1 + x));
            const p = j * cols + i;
            LR[p] += cr * f; LG[p] += cg * f; LB[p] += cb * f;
          }
        }
      }
      const mats = E.mats, ramps = this.rampIdx;
      const col = this.colImg.data, bg = this.bgImg.data, bl = this.blImg.data;
      const WATER = E.MAT.WATER, TALL = E.MAT.TALL, LEAF = E.MAT.LEAF, PINE = E.MAT.PINE, PINK = E.MAT.PINK, AUT = E.MAT.AUTUMN;
      const windIdx = [this.atlas.idx('/'), this.atlas.idx('|'), this.atlas.idx('\\'), this.atlas.idx('!')];
      const blink = (t % 1.4) < 0.7;
      // cuánto emite cada tipo de día (0 = nada) → 1:genérico 2:ventana 3:led 4:baliza 5:neón 6:pulso
      const emDay = [0, 0.15, 0, 0.7, 0.8, 0.3, 0.35];
      const glint = this.atlas.idx('*'), glint2 = this.atlas.idx('+');
      const gb = 1.55 * night + 1.12 * day, bgk = 70 * night + 175 * day, bloomY = night > 0.5;

      for (let j = 0; j < rows; j++) {
        const wy = gy0 + j;
        for (let i = 0; i < cols; i++) {
          const wx = gx0 + i, p = j * cols + i, q = p * 4;
          let m, a, code = 0, z = -1e9, er = 0, eg = 0, eb = 0;
          if (wx < 0 || wy < 0 || wx >= W || wy >= H) {
            const h = E.hash2(wx, wy, 7);
            m = h < 0.5 ? LEAF : PINE; a = 0.15 + h * 0.35;
          } else {
            const k = wy * W + wx;
            m = mat[k]; a = alb[k]; code = fch[k]; z = dep[k];
            const et = emT[k];
            if (et) {
              let f = 1;
              if (et === 2) f = 0.92 + Math.sin(t * 3 + wx * 1.7 + wy) * 0.08; // ventana
              else if (et === 3) { const h = E.hash2(wx, wy, Math.floor(t * (2 + (wx % 4)) + wy)); f = h < 0.55 ? 1 : h < 0.8 ? 0.25 : 0.05; } // led
              else if (et === 4) f = blink ? 1 : 0.08; // baliza
              else if (et === 5) f = Math.random() < 0.015 ? 0.2 : 0.95; // neón
              else if (et === 6) f = 0.55 + Math.sin(t * 2.4 + wx) * 0.45; // pulso
              f *= night + day * emDay[et];
              er = emR[k] / 255 * f; eg = emG[k] / 255 * f; eb = emB[k] / 255 * f;
              // de día las ventanas reflejan el cielo
              if (et === 2 && day > 0.05) { m = E.MAT.GLASSC; a = a * (1 - day) + day * (0.35 + ((wx + wy * 2) % 7 === 0 ? 0.4 : 0) + (wy % 3) * 0.06); }
            }
          }
          if (m === WATER) {
            const v = Math.sin(wx * 0.31 + wy * 0.9 + t * 1.5) + Math.sin(wx * 0.13 - wy * 0.5 - t * 0.9) + Math.sin((wx + wy * 2) * 0.07 + t * 0.6);
            a = a * 0.55 + (v + 3) / 6 * 0.55;
          } else if (m === LEAF || m === PINE || m === PINK || m === AUT) {
            a += Math.sin(t * 1.2 + wx * 0.21 + wy * 0.37) * 0.05;
          }
          const M = mats[m];
          const lr = LR[p], lg = LG[p], lb = LB[p];
          let r = (M.lo[0] + M.d[0] * a) * lr + er;
          let g = (M.lo[1] + M.d[1] * a) * lg + eg;
          let b = (M.lo[2] + M.d[2] * a) * lb + eb;
          const Y = 0.3 * r + 0.59 * g + 0.11 * b;
          let c;
          if (m === WATER && day > 0.3 && E.hash2(wx, wy, Math.floor(t * 2.5 + wx * 0.1)) > 0.993) {
            c = E.hash2(wx, wy, 3) < 0.5 ? glint : glint2; r = g = b = 1.1 * day; er = eg = eb = 0;
          } else if (code) c = Y > 0.03 ? this.ci(code) : 0;
          else {
            const rp = ramps[m], idx = Math.min(rp.length - 1, Math.floor(Math.min(0.999, Y * 1.25) * rp.length));
            c = rp[idx];
            if (m === TALL && c) c = windIdx[(Math.floor(Math.sin(t * 2.2 + wx * 0.18 - wy * 0.05) * 1.6 + 1.6 + (wx * 7 + wy) % 2)) % 4];
          }
          CI[p] = c; Z[p] = z;
          col[q] = Math.min(255, r * 255 * gb); col[q + 1] = Math.min(255, g * 255 * gb); col[q + 2] = Math.min(255, b * 255 * gb); col[q + 3] = 255;
          bg[q] = Math.min(255, r * bgk + er * 60); bg[q + 1] = Math.min(255, g * bgk + eg * 60); bg[q + 2] = Math.min(255, b * bgk + eb * 60); bg[q + 3] = 255;
          const bm = er + eg + eb > 0 ? 1 : bloomY && Y > 0.75 ? (Y - 0.75) * 2 : 0;
          bl[q] = Math.min(255, (r * bm + er) * 200); bl[q + 1] = Math.min(255, (g * bm + eg) * 200); bl[q + 2] = Math.min(255, (b * bm + eb) * 200); bl[q + 3] = 255;
        }
      }

      // elementos dinámicos (personaje, partículas, agua, lluvia…)
      const self = this, fills = this.fills;
      fills.length = 0;
      // fill: color de fondo sólido de la celda (para sprites nítidos)
      const put = function (wx, wy, ch, r, g, b, baseY, mode, fill) {
        const i = wx - gx0, j = wy - gy0;
        if (i < 0 || j < 0 || i >= cols || j >= rows) return;
        const p = j * cols + i;
        if (baseY !== undefined && Z[p] > baseY) return;
        let lr = 1, lg = 1, lb = 1;
        if (mode === 1) { lr = Math.min(1.2, Math.max(0.35, LR[p])); lg = Math.min(1.15, Math.max(0.35, LG[p])); lb = Math.min(1.15, Math.max(0.4, LB[p])); r *= lr; g *= lg; b *= lb; }
        if (fill) fills.push(i, j, Math.min(255, fill[0] * lr * 255) | 0, Math.min(255, fill[1] * lg * 255) | 0, Math.min(255, fill[2] * lb * 255) | 0);
        CI[p] = self.atlas.idx(ch);
        const q = p * 4;
        col[q] = Math.min(255, r * 255); col[q + 1] = Math.min(255, g * 255); col[q + 2] = Math.min(255, b * 255);
        if (mode === 2) { bl[q] = Math.min(255, r * 220); bl[q + 1] = Math.min(255, g * 220); bl[q + 2] = Math.min(255, b * 220); }
      };
      const pxList = this.pxList; pxList.length = 0;
      // put.px: subpíxel (2×4 por celda) para sprites de pixel art
      put.px = (sx, sy, r, g, b, baseY, mode) => pxList.push(sx, sy, r, g, b, baseY, mode);
      put.light = (wx, wy) => { const i = wx - gx0, j = wy - gy0; if (i < 0 || j < 0 || i >= cols || j >= rows) return [0, 0, 0]; const p = j * cols + i; return [LR[p], LG[p], LB[p]]; };
      put.z = (wx, wy) => { const i = wx - gx0, j = wy - gy0; return i < 0 || j < 0 || i >= cols || j >= rows ? -1e9 : Z[j * cols + i]; };
      // put.clear: quita el carácter de la celda y oscurece su fondo (para dibujar encima)
      put.clear = (wx, wy, f) => {
        const i = wx - gx0, j = wy - gy0;
        if (i < 0 || j < 0 || i >= cols || j >= rows) return;
        const p = j * cols + i, q = p * 4;
        CI[p] = 0; bg[q] *= f; bg[q + 1] *= f; bg[q + 2] *= f; bl[q] = bl[q + 1] = bl[q + 2] = 0;
      };
      put.shade = (wx, wy, f) => {
        const i = wx - gx0, j = wy - gy0;
        if (i < 0 || j < 0 || i >= cols || j >= rows) return;
        const q = (j * cols + i) * 4;
        col[q] *= f; col[q + 1] *= f; col[q + 2] *= f; bg[q] *= f; bg[q + 1] *= f; bg[q + 2] *= f;
      };
      if (dyn) dyn(put);

      const PW = cols * cw, PH = rows * chh;
      if (opts && opts.pixel) {
        // ===== modo pixel art: cada celda → 2×4 subpíxeles según la forma de su carácter =====
        const px = this.pixImg.data, rw = cols * 2;
        for (let j = 0; j < rows; j++)
          for (let i = 0; i < cols; i++) {
            const p = j * cols + i, q = p * 4, cv = this.cov(CI[p]);
            const fr = col[q], fg = col[q + 1], fb = col[q + 2];
            const br = Math.max(bg[q], fr * 0.36), bgg = Math.max(bg[q + 1], fg * 0.36), bb = Math.max(bg[q + 2], fb * 0.36);
            const wx = gx0 + i, wy = gy0 + j;
            for (let s = 0; s < 8; s++) {
              const dx = s & 1, dy = s >> 1, k = cv[s];
              const tx = (((wx * 2 + dx) * 73856093) ^ ((wy * 4 + dy) * 19349663)) & 15;
              const tex = 0.94 + tx * 0.008;
              const o = ((j * 4 + dy) * rw + i * 2 + dx) * 4;
              px[o] = (br + (fr - br) * k) * tex; px[o + 1] = (bgg + (fg - bgg) * k) * tex; px[o + 2] = (bb + (fb - bb) * k) * tex; px[o + 3] = 255;
            }
          }
        for (let n = 0; n < pxList.length; n += 7) {
          const sx = pxList[n], sy = pxList[n + 1], i = Math.floor(sx / 2) - gx0, j = Math.floor(sy / 4) - gy0;
          if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
          const p = j * cols + i;
          if (Z[p] > pxList[n + 5]) continue;
          let r = pxList[n + 2], g = pxList[n + 3], b = pxList[n + 4];
          const mode = pxList[n + 6];
          if (mode === 1) { r *= Math.min(1.2, Math.max(0.42, LR[p])); g *= Math.min(1.15, Math.max(0.42, LG[p])); b *= Math.min(1.15, Math.max(0.48, LB[p])); }
          else if (mode === 2) { const q = p * 4; bl[q] = Math.min(255, r * 230); bl[q + 1] = Math.min(255, g * 230); bl[q + 2] = Math.min(255, b * 230); }
          const o = ((sy - gy0 * 4) * rw + (sx - gx0 * 2)) * 4;
          px[o] = Math.min(255, r * 255); px[o + 1] = Math.min(255, g * 255); px[o + 2] = Math.min(255, b * 255);
        }
        this.pixCtx.putImageData(this.pixImg, 0, 0);
        this.blCtx.putImageData(this.blImg, 0, 0);
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.pixCv, 0, 0, cols * 2, rows * 4, offX, offY, PW, PH);
      } else {
      // composición
      this.bgCtx.putImageData(this.bgImg, 0, 0);
      this.colCtx.putImageData(this.colImg, 0, 0);
      this.blCtx.putImageData(this.blImg, 0, 0);
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.bgCv, 0, 0, cols, rows, offX, offY, PW, PH);
      for (let f = 0; f < fills.length; f += 5) {
        ctx.fillStyle = `rgb(${fills[f + 2]},${fills[f + 3]},${fills[f + 4]})`;
        ctx.fillRect(offX + fills[f] * cw, offY + fills[f + 1] * chh, cw, chh);
      }

      const g = this.gly, at = this.atlas, sx = at.sx, sy = at.sy, acv = at.cv;
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, PW, PH);
      for (let j = 0, p = 0; j < rows; j++) {
        const y = j * chh;
        for (let i = 0; i < cols; i++, p++) {
          const c = CI[p];
          if (c) g.drawImage(acv, sx[c], sy[c], cw, chh, i * cw, y, cw, chh);
        }
      }
      g.globalCompositeOperation = 'source-in';
      g.imageSmoothingEnabled = false;
      g.drawImage(this.colCv, 0, 0, cols, rows, 0, 0, PW, PH);
      ctx.drawImage(this.glyCv, offX, offY);
      }

      // bloom: halo suave alrededor de luces y emisores.
      // El reducido a 1/4 se alinea con la rejilla del MUNDO (no de la pantalla), así el halo
      // no salta ni parpadea cuando la cámara se desplaza.
      if ((!opts || opts.bloom !== false) && night > 0.03) {
        const ox = ((gx0 % 4) + 4) % 4, oy = ((gy0 % 4) + 4) % 4;
        const bw = Math.ceil((cols + ox) / 4) + 1, bh = Math.ceil((rows + oy) / 4) + 1;
        const b2 = this.bloom2;
        if (b2.width !== bw || b2.height !== bh) { b2.width = bw; b2.height = bh; this.b2Img = null; }
        const bc = b2.getContext('2d');
        if (!this.b2Img) { this.b2Img = bc.createImageData(bw, bh); this.b2Acc = new Float32Array(bw * bh * 3); }
        const acc = this.b2Acc, bd = this.b2Img.data;
        acc.fill(0);
        for (let j = 0; j < rows; j++) {
          const brow = ((j + oy) >> 2) * bw;
          for (let i = 0; i < cols; i++) {
            const q = (j * cols + i) * 4, a3 = (brow + ((i + ox) >> 2)) * 3;
            acc[a3] += bl[q]; acc[a3 + 1] += bl[q + 1]; acc[a3 + 2] += bl[q + 2];
          }
        }
        for (let k = 0, n2 = bw * bh; k < n2; k++) {
          bd[k * 4] = acc[k * 3] / 16; bd[k * 4 + 1] = acc[k * 3 + 1] / 16; bd[k * 4 + 2] = acc[k * 3 + 2] / 16; bd[k * 4 + 3] = 255;
        }
        bc.putImageData(this.b2Img, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.5 * night;
        ctx.drawImage(this.bloomCv, 0, 0, cols, rows, offX, offY, PW, PH);
        ctx.globalAlpha = 0.75 * night;
        ctx.drawImage(b2, 0, 0, bw, bh, offX - ox * cw, offY - oy * chh, bw * 4 * cw, bh * 4 * chh);
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      }
      return { gx0, gy0, offX, offY, cols, rows };
    }
  };
})();
