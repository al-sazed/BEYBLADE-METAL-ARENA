/**
 * Procedural canvas textures — the stadium print, lacquered wood, banners, rug,
 * pedestal tops and FX sprites are all painted at runtime. Nothing here depends
 * on external image files, so the game stays self-contained besides the GLB
 * models and face-bolt SVGs.
 */
import * as THREE from 'three';
import { mulberry32, clamp } from '../core/utils.js';

const DISPLAY = '"Bebas Neue", "Arial Narrow", Impact, sans-serif';
const COND = '"Barlow Condensed", "Arial Narrow", sans-serif';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, aniso = 8, repeat = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.needsUpdate = true;
  return t;
}

function ring(ctx, cx, cy, r0, r1, color) {
  ctx.beginPath();
  ctx.arc(cx, cy, r1, 0, Math.PI * 2);
  ctx.arc(cx, cy, r0, 0, Math.PI * 2, true);
  ctx.fillStyle = color;
  ctx.fill('evenodd');
}

function circle(ctx, cx, cy, r, fill, stroke, lw = 1) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

/**
 * Draw text along a circular arc.
 * @param {CanvasRenderingContext2D} ctx
 */
function arcText(ctx, text, cx, cy, radius, centerAngle, opts = {}) {
  const {
    dir = 1,
    font = `400 90px ${DISPLAY}`,
    fill = '#14213b',
    spacing = 0.04, // extra tracking in em
    stroke = null,
    strokeWidth = 2,
  } = opts;
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fill;
  const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] || '40');
  const track = spacing * size;
  const widths = [];
  let total = 0;
  for (const ch of text) {
    const w = ctx.measureText(ch).width + track;
    widths.push(w);
    total += w;
  }
  const totalAngle = total / radius;
  let acc = 0;
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const w = widths[i];
    const ang = centerAngle + dir * ((acc + (w - track) / 2 - total / 2) / radius);
    const x = cx + Math.cos(ang) * radius;
    const y = cy + Math.sin(ang) * radius;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang + (dir > 0 ? Math.PI / 2 : -Math.PI / 2));
    if (stroke) {
      ctx.lineWidth = strokeWidth;
      ctx.strokeStyle = stroke;
      ctx.lineJoin = 'round';
      ctx.strokeText(chars[i], 0, 0);
    }
    ctx.fillText(chars[i], 0, 0);
    ctx.restore();
    acc += w;
  }
  ctx.restore();
}

function hexPath(ctx, cx, cy, r, rot = Math.PI / 6) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = rot + (i / 6) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function diamond(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/* ========================================================================== */
/* Stadium bowl print                                                         */
/* ========================================================================== */

export function makeBowlTexture(aniso = 8) {
  const S = 2048;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  const BW = 0.42; // world radius of bowl mapped to R px
  const R = 992;
  const rr = (w) => (w / BW) * R;
  const rnd = mulberry32(0xbe7b1ade);

  // --- worn cream base ---
  ctx.fillStyle = '#efe3cd';
  ctx.fillRect(0, 0, S, S);
  const baseGrad = ctx.createRadialGradient(cx, cy, rr(0.05), cx, cy, R);
  baseGrad.addColorStop(0, 'rgba(255,250,238,0.55)');
  baseGrad.addColorStop(0.55, 'rgba(255,246,230,0.12)');
  baseGrad.addColorStop(1, 'rgba(190,160,120,0.24)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, S, S);

  // speckled plastic grain
  for (let i = 0; i < 24000; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.sqrt(rnd()) * R;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    const s = rnd() * 2.2 + 0.5;
    ctx.fillStyle = rnd() < 0.5 ? `rgba(90,70,50,${0.02 + rnd() * 0.05})` : `rgba(255,255,250,${0.03 + rnd() * 0.06})`;
    ctx.fillRect(x, y, s, s);
  }

  // --- outer navy lip band ---
  ring(ctx, cx, cy, rr(0.396), rr(0.42), '#13213f');
  ring(ctx, cx, cy, rr(0.392), rr(0.398), '#f2b84b');
  // bolts on the lip band
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const x = cx + Math.cos(a) * rr(0.408);
    const y = cy + Math.sin(a) * rr(0.408);
    circle(ctx, x, y, 4.2, 'rgba(240,225,195,0.6)', 'rgba(8,12,22,0.4)', 1);
  }

  // --- crimson spin-track ring with cream ticks ---
  ring(ctx, cx, cy, rr(0.352), rr(0.39), '#d4352b');
  ring(ctx, cx, cy, rr(0.386), rr(0.39), '#f6ead4');
  ring(ctx, cx, cy, rr(0.352), rr(0.356), '#f6ead4');
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const long = i % 3 === 0;
    const r0 = rr(0.36);
    const r1 = rr(long ? 0.382 : 0.374);
    ctx.strokeStyle = 'rgba(250,238,216,0.9)';
    ctx.lineWidth = long ? 6 : 3.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // --- split identity band: Pegasus blue / Leone teal ---
  const arcBand = (a0, a1, color) => {
    ctx.beginPath();
    ctx.arc(cx, cy, rr(0.346), a0, a1);
    ctx.arc(cx, cy, rr(0.337), a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  arcBand(Math.PI * 0.52, Math.PI * 1.48, '#2f8fff'); // left half (screen-left = +X? purely decorative)
  arcBand(-Math.PI * 0.48, Math.PI * 0.48, '#17b39b'); // right half
  // gold diamonds at the transitions
  for (const a of [Math.PI * 0.5, -Math.PI * 0.5]) {
    const x = cx + Math.cos(a) * rr(0.3415);
    const y = cy + Math.sin(a) * rr(0.3415);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a + Math.PI / 2);
    diamond(ctx, 0, 0, 0.0085 / BW * R, '#f2b84b');
    ctx.restore();
  }

  // --- sunburst battle zone ---
  const rIn = rr(0.21);
  const rOut = rr(0.334);
  const wedges = 24;
  for (let i = 0; i < wedges; i++) {
    const a0 = (i / wedges) * Math.PI * 2;
    const a1 = ((i + 1) / wedges) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, rOut, a0, a1);
    ctx.arc(cx, cy, rIn, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? '#e8dcc6' : '#dde4ee';
    ctx.fill();
    // thin divider
    ctx.strokeStyle = 'rgba(19,33,63,0.22)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * rIn, cy + Math.sin(a0) * rIn);
    ctx.lineTo(cx + Math.cos(a0) * rOut, cy + Math.sin(a0) * rOut);
    ctx.stroke();
  }
  circle(ctx, cx, cy, rr(0.334), null, 'rgba(19,33,63,0.5)', 4);
  circle(ctx, cx, cy, rr(0.328), null, 'rgba(19,33,63,0.2)', 2);

  // arc typography inside the battle zone
  arcText(ctx, 'BEYBLADE', cx, cy, rr(0.273), -Math.PI / 2, {
    dir: 1,
    font: `400 118px ${DISPLAY}`,
    fill: '#14213b',
    spacing: 0.1,
  });
  arcText(ctx, 'METAL ARENA', cx, cy, rr(0.273), Math.PI / 2, {
    dir: -1,
    font: `400 92px ${DISPLAY}`,
    fill: '#cf3329',
    spacing: 0.12,
  });
  // gold rule arcs above and below the lettering
  for (const [baseA, dir] of [
    [-Math.PI / 2, 1],
    [Math.PI / 2, -1],
  ]) {
    for (const off of [0.085, -0.085]) {
      const a0 = baseA - dir * (off + 0.7);
      const a1 = baseA - dir * (off - 0.7);
      ctx.beginPath();
      ctx.arc(cx, cy, rr(0.273) + (off > 0 ? -58 : 62), Math.min(a0, a1), Math.max(a0, a1));
      ctx.strokeStyle = 'rgba(214,170,80,0.75)';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }
  // small wing/fang chevrons on the flanks of the battle zone
  for (const a of [0, Math.PI]) {
    for (let k = -2; k <= 2; k++) {
      const ang = a + k * 0.085;
      const rad = rr(0.273);
      const x = cx + Math.cos(ang) * rad;
      const y = cy + Math.sin(ang) * rad;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang + Math.PI);
      ctx.strokeStyle = a === 0 ? 'rgba(23,179,155,0.85)' : 'rgba(47,143,255,0.85)';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-11, -14);
      ctx.lineTo(12, 0);
      ctx.lineTo(-11, 14);
      ctx.stroke();
      ctx.restore();
    }
  }

  // --- inner border ring with inward chevrons ---
  ring(ctx, cx, cy, rr(0.186), rr(0.21), '#13213f');
  ring(ctx, cx, cy, rr(0.21), rr(0.214), '#f2b84b');
  ring(ctx, cx, cy, rr(0.184), rr(0.187), '#f2b84b');
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    const x0 = cx + Math.cos(a) * rr(0.204);
    const y0 = cy + Math.sin(a) * rr(0.204);
    ctx.save();
    ctx.translate(x0, y0);
    ctx.rotate(a);
    ctx.fillStyle = i % 2 === 0 ? '#f6ecd9' : '#f2b84b';
    ctx.beginPath();
    ctx.moveTo(rr(0.015), 0);
    ctx.lineTo(-rr(0.006), -rr(0.013));
    ctx.lineTo(-rr(0.006), rr(0.013));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --- central medallion ---
  const medGrad = ctx.createRadialGradient(cx, cy, rr(0.02), cx, cy, rr(0.186));
  medGrad.addColorStop(0, '#1d3157');
  medGrad.addColorStop(0.7, '#13213f');
  medGrad.addColorStop(1, '#0d1830');
  circle(ctx, cx, cy, rr(0.184), medGrad);
  circle(ctx, cx, cy, rr(0.184), null, 'rgba(242,184,75,0.85)', 5);
  circle(ctx, cx, cy, rr(0.172), null, 'rgba(246,236,217,0.28)', 2);
  // gold diamonds ring
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = cx + Math.cos(a) * rr(0.153);
    const y = cy + Math.sin(a) * rr(0.153);
    diamond(ctx, x, y, rr(0.0075), i % 3 === 0 ? '#f2b84b' : 'rgba(246,236,217,0.65)');
  }
  arcText(ctx, 'METAL ARENA', cx, cy, rr(0.123), -Math.PI / 2, {
    dir: 1,
    font: `400 58px ${DISPLAY}`,
    fill: '#f6ecd9',
    spacing: 0.14,
  });
  arcText(ctx, 'LET IT RIP', cx, cy, rr(0.125), Math.PI / 2, {
    dir: -1,
    font: `400 46px ${DISPLAY}`,
    fill: '#f2b84b',
    spacing: 0.2,
  });
  // cream centre with hexagon monogram
  circle(ctx, cx, cy, rr(0.072), '#f3e7d2');
  circle(ctx, cx, cy, rr(0.072), null, 'rgba(19,33,63,0.6)', 4);
  hexPath(ctx, cx, cy, rr(0.062));
  ctx.strokeStyle = '#14213b';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.save();
  ctx.translate(cx, cy + 4);
  ctx.font = `400 ${rr(0.072)}px ${DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#14213b';
  ctx.fillText('MA', 0, 0);
  ctx.restore();

  // --- wear: scuffs, skid arcs and small scratches over the print ---
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = rr(0.07 + rnd() * 0.25);
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    const len = 30 + rnd() * 130;
    const rot = rnd() * Math.PI * 2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = rnd() < 0.6 ? `rgba(255,252,244,${0.08 + rnd() * 0.12})` : `rgba(40,44,60,${0.04 + rnd() * 0.06})`;
    ctx.lineWidth = 1.2 + rnd() * 2.4;
    ctx.beginPath();
    ctx.moveTo(-len / 2, 0);
    ctx.quadraticCurveTo(0, (rnd() - 0.5) * 22, len / 2, (rnd() - 0.5) * 12);
    ctx.stroke();
    ctx.restore();
  }
  for (let i = 0; i < 26; i++) {
    const a0 = rnd() * Math.PI * 2;
    const rad = rr(0.09 + rnd() * 0.24);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, a0, a0 + 0.08 + rnd() * 0.3);
    ctx.strokeStyle = `rgba(255,250,240,${0.05 + rnd() * 0.08})`;
    ctx.lineWidth = 1 + rnd() * 2;
    ctx.stroke();
  }

  // --- soft depth shading toward the wall ---
  const shade = ctx.createRadialGradient(cx, cy, rr(0.26), cx, cy, R);
  shade.addColorStop(0, 'rgba(20,24,40,0)');
  shade.addColorStop(0.72, 'rgba(20,24,40,0.05)');
  shade.addColorStop(1, 'rgba(14,18,32,0.26)');
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(cx, cy, R + 6, 0, Math.PI * 2);
  ctx.fill();

  return toTexture(c, aniso);
}

/* ========================================================================== */
/* Inner wall (lathe) print                                                   */
/* ========================================================================== */

export function makeWallTexture(aniso = 8) {
  const W = 1024;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const yOf = (v) => (1 - v) * H; // v=0 at bowl junction (bottom of image)

  ctx.fillStyle = '#13213f';
  ctx.fillRect(0, 0, W, H);

  const band = (v0, v1, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, yOf(v1), W, yOf(v0) - yOf(v1));
  };
  // profile v: 0 = bowl junction, 1 = lip crest (see Stadium.js)
  band(0.0, 0.055, '#efe3cd'); // throat
  band(0.055, 0.135, '#d4352b'); // crimson hoop
  band(0.135, 0.15, '#f2b84b');
  band(0.15, 0.895, '#152647'); // navy inner wall
  band(0.895, 0.93, '#f2b84b');
  band(0.93, 1.0, '#f3e7d2'); // rim crest

  // fluted vertical ribs on the navy wall
  const flutes = 96;
  for (let i = 0; i < flutes; i++) {
    const x = (i / flutes) * W;
    const w = W / flutes;
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.34)');
    g.addColorStop(0.45, 'rgba(120,160,230,0.16)');
    g.addColorStop(1, 'rgba(0,0,0,0.3)');
    ctx.fillStyle = g;
    ctx.fillRect(x, yOf(0.895), w, yOf(0.15) - yOf(0.895));
  }
  // cream tick marks on the crimson hoop
  for (let i = 0; i < 48; i++) {
    const x = ((i + 0.5) / 48) * W;
    ctx.fillStyle = i % 3 === 0 ? '#f6ecd9' : 'rgba(246,236,217,0.55)';
    ctx.fillRect(x - 3, yOf(0.12), i % 3 === 0 ? 6 : 3, yOf(0.063) - yOf(0.12));
  }
  // fine top/bottom seams
  ctx.fillStyle = 'rgba(8,12,22,0.5)';
  ctx.fillRect(0, yOf(0.15) - 3, W, 5);
  ctx.fillRect(0, yOf(0.895) - 2, W, 4);
  // subtle dirt near the bottom
  const dirt = ctx.createLinearGradient(0, yOf(0.055), 0, H);
  dirt.addColorStop(0, 'rgba(20,14,8,0)');
  dirt.addColorStop(1, 'rgba(20,14,8,0.28)');
  ctx.fillStyle = dirt;
  ctx.fillRect(0, yOf(0.055), W, H - yOf(0.055));

  const t = toTexture(c, aniso);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/* ========================================================================== */
/* Wood, table top and rug                                                    */
/* ========================================================================== */

function drawWoodBase(ctx, w, h, { base = '#7b4b2c', dark = '#4a2a18', light = '#a06a3f', planks = 8, rnd, vertical = false }) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) {
    const horizontal = rnd() < 0.82;
    const x = rnd() * w;
    const y = rnd() * h;
    const len = 80 + rnd() * 420;
    ctx.strokeStyle = rnd() < 0.55 ? dark : light;
    ctx.globalAlpha = 0.05 + rnd() * 0.13;
    ctx.lineWidth = 1 + rnd() * 2.4;
    ctx.beginPath();
    if (horizontal) {
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + len * 0.3, y + (rnd() - 0.5) * 10, x + len * 0.6, y + (rnd() - 0.5) * 10, x + len, y + (rnd() - 0.5) * 6);
    } else {
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + (rnd() - 0.5) * 10, y + len * 0.3, x + (rnd() - 0.5) * 10, y + len * 0.6, x + (rnd() - 0.5) * 6, y + len);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // plank seams
  ctx.strokeStyle = 'rgba(20,10,5,0.5)';
  ctx.lineWidth = Math.max(3, w / 340);
  const step = (vertical ? w : h) / planks;
  for (let i = 0; i <= planks; i++) {
    const p = i * step;
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(p, 0);
      ctx.lineTo(p, h);
    } else {
      ctx.moveTo(0, p);
      ctx.lineTo(w, p);
    }
    ctx.stroke();
    // highlight edge next to seam
    ctx.strokeStyle = 'rgba(255,220,180,0.07)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(p + 4, 0);
      ctx.lineTo(p + 4, h);
    } else {
      ctx.moveTo(0, p + 4);
      ctx.lineTo(w, p + 4);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(20,10,5,0.5)';
    ctx.lineWidth = Math.max(3, w / 340);
  }
  // knots
  for (let i = 0; i < 6; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    ctx.strokeStyle = 'rgba(30,15,8,0.25)';
    ctx.lineWidth = 2;
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      ctx.ellipse(x, y, k * 9, k * 4.5, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

export function makeDeckTexture(aniso = 8) {
  const S = 1024;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(0xdec0de);
  drawWoodBase(ctx, S, S, { base: '#5b3924', dark: '#2c1a10', light: '#93603a', planks: 8, rnd });
  // warm sheen bands from the low sun
  const g = ctx.createLinearGradient(0, 0, S, 0);
  g.addColorStop(0, 'rgba(255,190,120,0.10)');
  g.addColorStop(0.5, 'rgba(0,0,0,0.06)');
  g.addColorStop(1, 'rgba(255,170,100,0.08)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = toTexture(c, aniso, true);
  return t;
}

export function makeTableTexture(aniso = 8) {
  const S = 1024;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(0x7ab1e);
  drawWoodBase(ctx, S, S, { base: '#5e3420', dark: '#2a140c', light: '#a5623a', planks: 9, rnd, vertical: true });
  const cx = S / 2;
  const cy = S / 2;
  const tableR = 0.64; // world radius
  const R = S / 2;
  const rr = (w) => (w / tableR) * R;

  // darken the middle under the stadium
  const inner = ctx.createRadialGradient(cx, cy, rr(0.3), cx, cy, rr(0.6));
  inner.addColorStop(0, 'rgba(10,6,4,0.55)');
  inner.addColorStop(0.8, 'rgba(10,6,4,0.18)');
  inner.addColorStop(1, 'rgba(10,6,4,0)');
  circle(ctx, cx, cy, rr(0.6), inner);

  // gold rings on the visible annulus
  circle(ctx, cx, cy, rr(0.632), null, 'rgba(242,184,75,0.9)', 5);
  circle(ctx, cx, cy, rr(0.548), null, 'rgba(242,184,75,0.75)', 4);
  circle(ctx, cx, cy, rr(0.622), null, 'rgba(20,12,8,0.5)', 3);
  circle(ctx, cx, cy, rr(0.542), null, 'rgba(20,12,8,0.45)', 2);

  // lettering on the rim ring (the +Z side is "bottom" of the top cap: v flipped)
  // top cap UVs: u = x/r*0.5+0.5, v = z/r*0.5+0.5 with texture v up; +Z is image bottom.
  arcText(ctx, 'BEYBLADE', cx, cy, rr(0.588), -Math.PI / 2, {
    dir: 1,
    font: `400 78px ${DISPLAY}`,
    fill: '#f3d9a4',
    spacing: 0.16,
  });
  arcText(ctx, 'METAL ARENA', cx, cy, rr(0.588), Math.PI / 2, {
    dir: -1,
    font: `400 62px ${DISPLAY}`,
    fill: '#f3d9a4',
    spacing: 0.22,
  });
  for (const a of [0, Math.PI]) {
    const x = cx + Math.cos(a) * rr(0.588);
    const y = cy + Math.sin(a) * rr(0.588);
    diamond(ctx, x, y, 13, '#f2b84b');
  }
  // small stars flanking the lettering
  for (const side of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const a = -Math.PI / 2 + side * (0.82 + k * 0.09);
      const x = cx + Math.cos(a) * rr(0.588);
      const y = cy + Math.sin(a) * rr(0.588);
      diamond(ctx, x, y, 6, 'rgba(243,217,164,0.8)');
    }
  }
  return toTexture(c, aniso);
}

export function makeRugTexture(aniso = 8) {
  const S = 1024;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rnd = mulberry32(0x5197);
  const cx = S / 2;
  const cy = S / 2;
  const R = S / 2;

  circle(ctx, cx, cy, R, '#8f2620');
  ring(ctx, cx, cy, R * 0.9, R * 0.985, '#14213f');
  ring(ctx, cx, cy, R * 0.878, R * 0.9, '#f0d8ad');
  // zig-zag border on navy band
  ctx.strokeStyle = '#f0d8ad';
  ctx.lineWidth = 9;
  ctx.lineJoin = 'miter';
  const teeth = 64;
  ctx.beginPath();
  for (let i = 0; i <= teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const rad = i % 2 === 0 ? R * 0.92 : R * 0.965;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ring(ctx, cx, cy, R * 0.78, R * 0.878, '#b8342a');
  ring(ctx, cx, cy, R * 0.748, R * 0.78, '#e8c68c');
  ring(ctx, cx, cy, R * 0.742, R * 0.748, '#14213f');
  // inner direction field
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const x0 = cx + Math.cos(a) * R * 0.2;
    const y0 = cy + Math.sin(a) * R * 0.2;
    const x1 = cx + Math.cos(a) * R * 0.742;
    const y1 = cy + Math.sin(a) * R * 0.742;
    ctx.strokeStyle = 'rgba(240,216,173,0.2)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ring(ctx, cx, cy, R * 0.5, R * 0.53, '#14213f');
  ring(ctx, cx, cy, R * 0.68, R * 0.7, 'rgba(240,216,173,0.6)');
  // woven grain
  for (let i = 0; i < 16000; i++) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.sqrt(rnd()) * R;
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,240,220,0.045)';
    ctx.fillRect(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, 2.2, 2.2);
  }
  return toTexture(c, aniso);
}

/* ========================================================================== */
/* Banners                                                                    */
/* ========================================================================== */

export function makeBannerTexture(bey, aniso = 8) {
  const W = 512;
  const H = 1280;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const isP = bey.id === 'pegasus';
  const rnd = mulberry32(isP ? 111 : 222);

  const g = ctx.createLinearGradient(0, 0, 0, H);
  if (isP) {
    g.addColorStop(0, '#1b58c4');
    g.addColorStop(0.55, '#10408f');
    g.addColorStop(1, '#0b2a63');
  } else {
    g.addColorStop(0, '#0f8d7c');
    g.addColorStop(0.55, '#0b6b61');
    g.addColorStop(1, '#06453f');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // cloth weave
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(rnd() * W, rnd() * H, 2 + rnd() * 8, 1.2);
  }

  // cream top & bottom sleeves with gold piping
  ctx.fillStyle = '#f3e7d2';
  ctx.fillRect(0, 0, W, 64);
  ctx.fillRect(0, H - 96, W, 96);
  ctx.fillStyle = isP ? '#2f8fff' : '#17b39b';
  ctx.fillRect(0, 64, W, 14);
  ctx.fillRect(0, H - 110, W, 14);
  ctx.fillStyle = '#14213b';
  for (let i = 0; i < 8; i++) {
    diamond(ctx, 48 + i * 59.5, 32, 11, '#14213b');
    diamond(ctx, 48 + i * 59.5, H - 48, 13, isP ? '#14213b' : '#14213b');
  }

  // vertical accent stripes
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(52, 110, 8, H - 250);
  ctx.fillRect(W - 60, 110, 8, H - 250);

  // emblem: hexagon with a stylised wing (Pegasus) or lion mane / fang mark (Leone)
  const ex = W / 2;
  const ey = 300;
  ctx.save();
  hexPath(ctx, ex, ey, 150);
  ctx.fillStyle = 'rgba(10,18,38,0.36)';
  ctx.fill();
  ctx.lineWidth = 9;
  ctx.strokeStyle = '#f2b84b';
  ctx.stroke();
  hexPath(ctx, ex, ey, 128);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(243,231,210,0.6)';
  ctx.stroke();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (isP) {
    // swept wing: three feather strokes
    ctx.strokeStyle = '#f6ecd9';
    for (let i = 0; i < 3; i++) {
      ctx.lineWidth = 20 - i * 3;
      ctx.beginPath();
      ctx.moveTo(ex - 70 + i * 26, ey + 46 - i * 22);
      ctx.quadraticCurveTo(ex + 10 + i * 20, ey + 10 - i * 30, ex + 80 - i * 8, ey - 68 + i * 22);
      ctx.stroke();
    }
    ctx.strokeStyle = '#f2b84b';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(ex - 90, ey + 66);
    ctx.lineTo(ex + 40, ey + 66);
    ctx.stroke();
  } else {
    // crowned fang crest
    ctx.fillStyle = '#f6ecd9';
    ctx.beginPath();
    ctx.moveTo(ex - 76, ey + 70);
    ctx.quadraticCurveTo(ex - 86, ey - 40, ex, ey - 86);
    ctx.quadraticCurveTo(ex + 86, ey - 40, ex + 76, ey + 70);
    ctx.quadraticCurveTo(ex + 22, ey + 22, ex, ey + 76);
    ctx.quadraticCurveTo(ex - 22, ey + 22, ex - 76, ey + 70);
    ctx.fill();
    ctx.fillStyle = '#0b6b61';
    ctx.beginPath();
    ctx.moveTo(ex - 30, ey + 14);
    ctx.lineTo(ex - 8, ey - 22);
    ctx.lineTo(ex + 8, ey + 14);
    ctx.lineTo(ex - 12, ey + 34);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(ex + 30, ey + 14);
    ctx.lineTo(ex + 8, ey - 22);
    ctx.lineTo(ex - 8, ey + 14);
    ctx.lineTo(ex + 12, ey + 34);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f2b84b';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(ex - 84, ey + 78);
    ctx.lineTo(ex + 84, ey + 78);
    ctx.stroke();
  }
  ctx.restore();

  // stacked typography
  const words = isP ? ['STORM', 'PEGASUS'] : ['ROCK', 'LEONE'];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f6ecd9';
  ctx.font = `400 134px ${DISPLAY}`;
  ctx.fillText(words[0], ex, 540);
  ctx.fillStyle = isP ? '#ffe08a' : '#ffe08a';
  ctx.font = `400 112px ${DISPLAY}`;
  ctx.fillText(words[1], ex, 652);

  // divider
  ctx.strokeStyle = 'rgba(243,231,210,0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(120, 730);
  ctx.lineTo(W - 120, 730);
  ctx.stroke();
  diamond(ctx, ex, 730, 14, '#f2b84b');

  // model code
  ctx.fillStyle = '#f2b84b';
  ctx.font = `400 128px ${DISPLAY}`;
  ctx.fillText(bey.modelCode, ex, 830);

  // type line (vertical letters down the banner)
  ctx.fillStyle = 'rgba(246,236,217,0.82)';
  ctx.font = `600 42px ${COND}`;
  const typeStr = `${bey.type.toUpperCase()} TYPE`;
  ctx.save();
  ctx.translate(ex, 1000);
  ctx.rotate(0);
  ctx.fillText(typeStr.split('').join('\u2009'), 0, 0);
  ctx.restore();

  // bottom small line
  ctx.fillStyle = 'rgba(246,236,217,0.62)';
  ctx.font = `600 30px ${COND}`;
  ctx.fillText('METAL FIGHT · FAN TRIBUTE', ex, H - 148);

  return toTexture(c, aniso);
}

/* ========================================================================== */
/* Pedestal top                                                              */
/* ========================================================================== */

export function makePedestalTexture(bey, aniso = 8) {
  const S = 512;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  const R = S / 2;
  const accent = bey.accent;
  const soft = bey.accentSoft;

  const g = ctx.createRadialGradient(cx, cy, 10, cx, cy, R);
  g.addColorStop(0, '#22375e');
  g.addColorStop(0.7, '#13213f');
  g.addColorStop(1, '#0b152a');
  circle(ctx, cx, cy, R, g);
  ring(ctx, cx, cy, R * 0.9, R * 0.955, accent);
  circle(ctx, cx, cy, R * 0.86, null, 'rgba(246,236,217,0.35)', 3);
  // hexagon
  hexPath(ctx, cx, cy, R * 0.66);
  ctx.strokeStyle = 'rgba(246,236,217,0.25)';
  ctx.lineWidth = 6;
  ctx.stroke();
  hexPath(ctx, cx, cy, R * 0.58);
  ctx.strokeStyle = soft;
  ctx.lineWidth = 3;
  ctx.stroke();
  // monogram
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(246,236,217,0.92)';
  ctx.font = `400 ${R * 0.72}px ${DISPLAY}`;
  ctx.fillText(bey.id === 'pegasus' ? 'P' : 'L', cx, cy + 8);
  // tick marks
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    ctx.strokeStyle = 'rgba(246,236,217,0.35)';
    ctx.lineWidth = i % 3 === 0 ? 5 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * 0.74, cy + Math.sin(a) * R * 0.74);
    ctx.lineTo(cx + Math.cos(a) * R * 0.84, cy + Math.sin(a) * R * 0.84);
    ctx.stroke();
  }
  return toTexture(c, aniso);
}

/* ========================================================================== */
/* FX sprites                                                                 */
/* ========================================================================== */

export function makeSoftDiscTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeGlowRingTexture() {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.05)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.5)');
  g.addColorStop(0.92, 'rgba(255,255,255,0.16)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makePlaqueTexture() {
  const W = 512;
  const H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#13213f';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#f2b84b';
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, W - 16, H - 16);
  ctx.strokeStyle = 'rgba(242,184,75,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, W - 32, H - 32);
  ctx.fillStyle = '#f6ecd9';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `400 66px ${DISPLAY}`;
  ctx.fillText('METAL ARENA', W / 2, H / 2 + 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
