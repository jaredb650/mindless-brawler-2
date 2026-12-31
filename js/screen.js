// ─────────────────────────────────────────────────────────────
// THE SCREEN: 640x360 dots, drawn at exactly double size (D(v) turns world units into dots). Everything sits on that one grid:
// no picture is scaled, no edge is softened, nothing lands between two dots. V toggles CRT scanlines.
// Also here: dot-drawing helpers and the two fonts (5x7 for reading, Anton for shouting).
// ─────────────────────────────────────────────────────────────
const VW = 640, VH = 360;
const D = v => Math.round(v * CFG.LENS / 2), snap = v => Math.round(v);
const Retro = { enabled: false, buf: null, ctx: null, lines: null };   // `enabled` = scanlines (the options screen reads it)

function newCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; }
function retroBegin() {
  if (!Retro.buf) { Retro.buf = newCanvas(VW, VH); Retro.ctx = Retro.buf.getContext('2d'); }
  const c = Retro.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.imageSmoothingEnabled = false;
  return c;
}
function retroEnd(ctx) {
  ctx.imageSmoothingEnabled = false; ctx.drawImage(Retro.buf, 0, 0, VW * 2, VH * 2);
  if (!Retro.enabled) return;
  if (!Retro.lines) { Retro.lines = newCanvas(VW * 2, VH * 2); const l = Retro.lines.getContext('2d'); l.fillStyle = 'rgba(0,0,0,0.3)'; for (let y = 1; y < VH * 2; y += 2) l.fillRect(0, y, VW * 2, 1); }
  ctx.drawImage(Retro.lines, 0, 0);
}
function retroToggle() { return Retro.enabled = !Retro.enabled; }

// ── dots (all in buffer coordinates) ──
function box(ctx, x, y, w, h, col) { ctx.fillStyle = col; ctx.fillRect(snap(x), snap(y), snap(w), snap(h)); }
function frameBox(ctx, x, y, w, h, col) { box(ctx, x, y, w, 1, col); box(ctx, x, y + h - 1, w, 1, col); box(ctx, x, y, 1, h, col); box(ctx, x + w - 1, y, 1, h, col); }
function disc(ctx, cx, cy, r, col, squash) {
  ctx.fillStyle = col; cx = snap(cx); cy = snap(cy); const ry = Math.max(1, snap(r * (squash || 1)));
  for (let y = -ry; y < ry; y++) { const w = snap(r * Math.sqrt(1 - ((y + 0.5) / ry) ** 2)); if (w) ctx.fillRect(cx - w, cy + y, w * 2, 1); }
}
// a stroke of dots, `w0` thick at the start tapering to `w1`
function dotLine(ctx, x0, y0, x1, y1, w0, w1, col) {
  ctx.fillStyle = col; const n = Math.max(1, Math.round(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 1.5));
  for (let i = 0; i <= n; i++) { const t = i / n, w = Math.max(1, snap(w0 + (w1 - w0) * t)); ctx.fillRect(snap(x0 + (x1 - x0) * t - w / 2), snap(y0 + (y1 - y0) * t - w / 2), w, w); }
}

// ── the 5x7 font: five columns a glyph, top row = lowest bit ──
const GLYPHS = (() => {
  const ascii = '0000000000 00005F0000 0007000700 147F147F14 242A7F2A12 2313086462 3649552250 0005030000 001C224100 0041221C00 082A1C2A08 08083E0808 0050300000 0808080808 0060600000 2010080402 ' +
    '3E5149453E 00427F4000 4261514946 2141454B31 1814127F10 2745454539 3C4A494930 0171090503 3649494936 064949291E 0036360000 0056360000 0008142241 1414141414 4122140800 0201510906 324979413E ' +
    '7E1111117E 7F49494936 3E41414122 7F4141221C 7F49494941 7F09090101 3E41415132 7F0808087F 00417F4100 2040413F01 7F08142241 7F40404040 7F0204027F 7F0408107F 3E4141413E 7F09090906 3E4151215E 7F09192946 4649494931 ' +
    '01017F0101 3F4040403F 1F2040201F 7F2018207F 6314081463 0304780403 6151494543 00007F4141 0204081020 41417F0000 0402010204 4040404040 0001020400 2054545478 7F48444438 3844444420 384444487F 3854545418 087E090102 ' +
    '081454543C 7F08040478 00447D4000 2040443D00 007F102844 00417F4000 7C04180478 7C08040478 3844444438 7C14141408 081414187C 7C08040408 4854545420 043F444020 3C4040207C 1C2040201C 3C4030403C 4428102844 0C5050503C 4464544C44 0008364100 00007F0000 0041360800 0804081008';
  const g = {}; ascii.split(' ').forEach((h, i) => { g[String.fromCharCode(32 + i)] = h; });
  Object.assign(g, { '▶': '7F3E1C0800', '◀': '00081C3E7F', '▲': '40707C7040', '▼': '01071F0701', '←': '081C2A0808', '→': '08082A1C08', '↑': '04027F0204', '↓': '10207F2010', '·': '0000080000', '—': '0808080808', '–': '0008080800', '└': '00000F0808', '≤': '44444A5151', '×': '2214081422', '✓': '1020100804', '…': '4000400040' });
  const out = {};
  for (const k in g) { let c = g[k].match(/../g).map(h => parseInt(h, 16)); while (c.length > 1 && !c[c.length - 1]) c.pop(); while (c.length > 1 && !c[0]) c.shift(); out[k] = k === ' ' ? [0, 0, 0] : c; }
  return out;
})();
const TextCache = new Map();
function cached(key, make) { let c = TextCache.get(key); if (!c) { if (TextCache.size > 500) TextCache.clear(); TextCache.set(key, c = make()); } return c; }
function textWidth(s, scale) { let w = 0; for (const ch of String(s)) w += (GLYPHS[ch] || GLYPHS['?']).length + 1; return (w - 1) * (scale || 1); }
// o: { color, align: 'left' | 'center' | 'right', scale, outline }   y = top of the capitals
function drawText(ctx, s, x, y, o) {
  s = String(s); o = o || {}; const k = o.scale || 1, col = o.color || '#f2ede4', out = o.outline === undefined ? null : o.outline;
  const c = cached(`${s}|${col}|${k}|${out}`, () => {
    const cv = newCanvas(textWidth(s, k) + 2, 8 * k + 2), g = cv.getContext('2d');
    const paint = (dx, dy, c2) => { g.fillStyle = c2; let px = 1 + dx; for (const ch of s) { const cols = GLYPHS[ch] || GLYPHS['?']; for (const b of cols) { for (let r = 0; r < 7; r++) if (b >> r & 1) g.fillRect(px, 1 + dy + r * k, k, k); px += k; } px += k; } };
    if (out) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1]]) paint(dx, dy, out);
    paint(0, 0, col); return cv;
  });
  const w = c.width - 2; ctx.drawImage(c, snap(o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x) - 1, snap(y) - 1);
}
// SHOUTING: slanted Anton, three-band metal fill, thick outline, drop edge. y = top.
const METAL = { gold: ['#fff3a8', '#ffc22e', '#f0640f'], ice: ['#ffffff', '#9fe8ff', '#2f86d8'], blood: ['#ffb4a0', '#f03a2a', '#8c1018'], steel: ['#ffffff', '#c4c9d8', '#6f7690'], violet: ['#f4dcff', '#c070ff', '#6a28b8'] };
function shoutWidth(s, size) { const F = FONTDATA[size || 'l']; let w = 0; for (const ch of s.toUpperCase()) w += (F.g[ch] || F.g[' '])[0] + 1; return w; }
function drawShout(ctx, s, x, y, o) {
  s = String(s).toUpperCase(); o = o || {}; const size = o.size || 'l', F = FONTDATA[size], pal = METAL[o.metal || 'gold'], k = o.scale || 1, drop = size === 'l' ? 3 : 2;
  const c = cached(`!${s}|${size}|${o.metal}`, () => {
    const lean = Math.floor(F.h / 5), w = shoutWidth(s, size) + lean + 6, cv = newCanvas(w, F.h + 4 + drop), g = cv.getContext('2d');
    const paint = (dx, dy, col) => {
      let px = 2 + dx;
      for (const ch of s) {
        const [gw, rows] = F.g[ch] || F.g[' '];
        for (let r = 0; r < F.h; r++) { const v = rows[r]; if (!v) continue; g.fillStyle = typeof col === 'string' ? col : col[r < F.h * 0.34 ? 0 : r < F.h * 0.68 ? 1 : 2]; const sx = px + Math.floor((F.h - r) / 5); for (let b = 0; b < gw; b++) if (Math.floor(v / 2 ** (gw - 1 - b)) % 2) g.fillRect(sx + b, 2 + dy + r, 1, 1); }
        px += gw + 1;
      }
    };
    for (let d = drop; d >= 0; d--) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [1, -1], [-1, 1]]) paint(dx, dy + d, d ? '#3a0a10' : '#12080e');
    paint(0, 0, pal); return cv;
  });
  const w = Math.round(c.width * k), h = Math.round(c.height * k);
  ctx.drawImage(c, Math.round(o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x), Math.round(y - (h - c.height) / 2), w, h);
}
// words wrapped to `maxW` dots; returns the y under the last line
function drawWrapped(ctx, s, x, y, maxW, lh, o) {
  let line = '';
  for (const w of s.split(' ')) { const t = line ? line + ' ' + w : w; if (line && textWidth(t) > maxW) { drawText(ctx, line, x, y, o); y += lh; line = w; } else line = t; }
  if (line) { drawText(ctx, line, x, y, o); y += lh; } return y;
}
