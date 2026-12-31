// ─────────────────────────────────────────────────────────────
// FX: sparks, blood, smoke, shells, rings. Physics in world units, drawn in dots.
// The rules call the spawn*() functions; render.js calls the draw*() ones. updateFx() ticks through hitstop.
// ─────────────────────────────────────────────────────────────
const Particles = [], Bursts = [], Slashes = [], FloatTexts = [], Heads = [], Shells = [], Shockwaves = [];
const rnd = (a, b) => a + Math.random() * (b - a), pickOne = l => l[(Math.random() * l.length) | 0];
const BLOOD = ['#c8201c', '#a5141a', '#7c0e18'];
const FIRE = ['#fff6c8', '#ffd24a', '#ff8a1e', '#d8401a'];
// kinds: undefined = a dot, 'streak' = a dot with a tail, 'puff' = a shrinking ball (hot colours cool down, smoke fades)
function particle(o) { Particles.push(Object.assign({ vx: 0, vy: 0, grav: 0, size: 2, color: '#fff', life: 20 }, o)); const p = Particles[Particles.length - 1]; p.maxLife = p.maxLife || p.life; }

const SPARKS = { hit: ['#ff7a14', '#ffd23f', '#ffffff'], block: ['#2f7fe0', '#82eaff', '#ffffff'], parry: ['#ff9d1e', '#ffe98a', '#ffffff'], blood: ['#7c0e18', '#c8201c', '#ff6a4a'] };
// power: 0 light, 1 medium, 2 heavy
function spawnSpark(x, y, kind, power) {
  const p = power == null ? 1 : power, c = SPARKS[kind] || SPARKS.hit, soft = kind === 'blood';
  Bursts.push({ x, y, r: (soft ? 8 : kind === 'parry' ? 20 : kind === 'block' ? 11 : 11) + p * (soft ? 2 : 6), c, spikes: kind === 'parry' ? 14 : 8 + p * 2, rot: Math.random() * 6.3, life: 8 + p, maxLife: 8 + p });
  if (Bursts.length > 24) Bursts.shift();
  for (let i = 0, n = soft ? 6 : 5 + p * 5; i < n; i++) { const a = Math.random() * 6.3, s = rnd(3, 7 + p * 4); particle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1, life: rnd(8, 17), color: pickOne(c), kind: 'streak', size: 2, grav: 0.2 }); }
}
function spawnBlast(x, y) {
  for (let i = 0; i < 12; i++) { const a = Math.random() * 6.3, s = rnd(1, 6); particle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 1, life: rnd(12, 24), size: rnd(8, 18), kind: 'puff', color: 'fire' }); }
  for (let i = 0; i < 10; i++) { const a = Math.random() * 6.3, s = rnd(6, 13); particle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(8, 16), color: pickOne(FIRE), kind: 'streak', grav: 0.2 }); }
  Bursts.push({ x, y, r: 26, c: SPARKS.hit, spikes: 12, rot: Math.random() * 6.3, life: 8, maxLife: 8 });
}
function spawnOrdnanceBoom(x, y, big) {
  const k = big ? 1.7 : 1;
  for (let i = 0; i < 16 * k; i++) { const a = Math.random() * 6.3, s = rnd(1, 7) * k; particle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.7 - 1, life: rnd(14, 26), size: rnd(12, 22) * k, kind: 'puff', color: 'fire' }); }
  for (let i = 0; i < 7 * k; i++) particle({ x: x + rnd(-30, 30) * k, y: y - rnd(0, 20), vx: rnd(-1, 1), vy: rnd(-3.4, -1.4), life: rnd(26, 48), size: rnd(14, 24) * k, kind: 'puff', color: 'smoke' });
  spawnRumble(x, y, 1); if (big) spawnRumble(x, y, -1);
  Bursts.push({ x, y, r: 34 * k, c: SPARKS.hit, spikes: 14, rot: 0, life: 9, maxLife: 9 });
}
function spawnDust(x, y, n) { for (let i = 0; i < Math.min(n, 14); i++) particle({ x: x + rnd(-26, 26), y: y - rnd(0, 6), vx: rnd(-2.4, 2.4), vy: rnd(-1.6, -0.2), life: rnd(12, 26), size: rnd(5, 11), kind: 'puff', color: 'dust' }); }
function spawnRumble(x, y, dir) { for (let i = 0; i < 20; i++) { const s = rnd(4, 14); particle({ x: x + rnd(-13, 13), y: y + rnd(-90, 70), vx: dir * s * rnd(0.4, 1.3), vy: rnd(-12, -2), life: rnd(18, 36), size: rnd(4, 10), color: pickOne(['#5c5a66', '#46424e', '#7a6a62']), edge: '#17141c', grav: 0.5 }); } }
function spawnElectric(x, y, n) { for (let i = 0; i < (n || 16); i++) { const a = Math.random() * 6.3, s = rnd(3, 10); particle({ x: x + rnd(-10, 10), y: y + rnd(-12, 12), vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rnd(5, 13), color: pickOne(['#3fa9ff', '#9fe8ff', '#ffffff']), kind: 'streak' }); } }
const HOT = ['#ffffff', '#ffe98a', '#ffc22e'], COLD = ['#ffffff', '#9fe8ff', '#ffe98a'];
function spawnSpike(x, dir) {
  for (let i = 0; i < 16; i++) particle({ x: x + rnd(-23, 23), y: CFG.FLOOR_Y - rnd(90, 150), vx: rnd(-1.5, 1.5) + (dir || 0) * 1.5, vy: rnd(10, 21), life: rnd(9, 16), color: pickOne(COLD), kind: 'streak', grav: 0.4 });
  for (let i = 0; i < 14; i++) particle({ x, y: CFG.FLOOR_Y - 4, vx: rnd(-11, 11), vy: rnd(-4, 0), life: rnd(10, 18), color: pickOne(COLD), kind: 'streak', grav: 0.25 });
}
function spawnSideSpike(x, y, dir) { for (let i = 0; i < CFG.SIDESPIKE_BURST; i++) particle({ x: x - dir * 8, y: y + rnd(-25, 25), vx: dir * rnd(6, 20), vy: rnd(-2.5, 2.5), life: rnd(8, 17), color: pickOne(HOT), kind: 'streak', grav: 0.08 }); }
function spawnSideTrail(x, y) { for (let i = 0; i < 2; i++) particle({ x: x + rnd(-10, 10), y: y + rnd(-20, 20), vx: rnd(-1, 1), vy: rnd(-1, 1), life: rnd(8, 15), color: pickOne(HOT), size: 4 }); }
function spawnSlashFx(x, y, ang, len, color) { Slashes.push({ x, y, ang, len: len || 120, life: 9, maxLife: 9, color: color || 'rgba(200,242,255,0.9)' }); if (Slashes.length > 28) Slashes.shift(); }
function spawnFloatText(x, y, text, color) { FloatTexts.push({ x, y, text, color, life: 50 }); textSfx(text); }
function spawnShockwave(x, y, dir, color) { Shockwaves.push({ x, y, dir, life: 16, maxLife: 16, delay: 0, color: color || '#ffd54f' }, { x, y, dir, life: 13, maxLife: 13, delay: 4, color: '#ffffff' }); if (Shockwaves.length > 16) Shockwaves.splice(0, Shockwaves.length - 16); }
function spawnGroundShockwave(x, y, color) { Shockwaves.push({ x, y, ground: true, life: 16, maxLife: 16, delay: 0, color: color || '#ffd54f' }, { x, y, ground: true, life: 13, maxLife: 13, delay: 4, color: '#ffffff' }); if (Shockwaves.length > 16) Shockwaves.splice(0, Shockwaves.length - 16); }
function spawnShell(x, y, vx, vy, brass) { Shells.push({ x, y, vx, vy, life: brass ? 110 : 200, spin: 0, brass }); if (Shells.length > 70) Shells.shift(); }

// ── BLOOD: a few whips, a lot of droplets, meat on the heavy ones. Whatever lands stays. ──
function spawnBlood(x, y, dir, n, power) {
  const p = power == null ? 1 : power;
  for (let i = 0, k = 1 + (n >> 2) + p * 2; i < k; i++) particle({ x: x + rnd(-3, 3), y: y + rnd(-5, 5), vx: dir * rnd(7, 24) + rnd(-2, 2), vy: rnd(-10, -2), life: rnd(26, 44), color: BLOOD[0], kind: 'streak', size: 2, grav: 0.5, blood: true });
  for (let i = 0, k = n + p * 4; i < k; i++) particle({ x, y: y + rnd(-18, 18), vx: dir * rnd(3, 13) * rnd(0.5, 1.5) + rnd(-2, 2), vy: rnd(-7.5, -0.5), life: rnd(40, 74), color: pickOne(BLOOD), size: rnd(2, 4 + p), grav: 0.42, blood: true });
  for (let i = 0, k = Math.max(2, n >> 1); i < k; i++) particle({ x: x + rnd(-13, 13), y: y + rnd(0, 22), vx: rnd(-2, 2), vy: rnd(2, 7), life: rnd(50, 84), color: pickOne(BLOOD), size: rnd(2, 4), grav: 0.5, blood: true });
  if (p >= 2) for (let i = 0; i < 3; i++) particle({ x, y: y + rnd(-12, 12), vx: dir * rnd(2, 8), vy: rnd(-7, -1), life: rnd(44, 68), color: '#6e1018', edge: '#2e060c', size: rnd(6, 9), grav: 0.5, blood: true, gib: true });
}
// the arena's blood is one canvas: a stain is painted once and costs nothing after
let stainCv = null, stainCtx = null;
function spawnStain(x, y, vertical, color, r) {
  if (!stainCv) { stainCv = newCanvas(VW, VH); stainCtx = stainCv.getContext('2d'); }
  const s = r != null ? r : rnd(2, 5.5), w = Math.max(1, Math.round(vertical ? s * 0.35 : s * 0.9)), h = Math.max(1, Math.round(vertical ? s * 0.9 : s * 0.35));
  const dy = vertical ? 0 : rnd(-1, 9);   // floor drops scatter over the floor's depth
  stainCtx.globalAlpha = 0.85; box(stainCtx, D(x) - (w >> 1), D(y) + dy, w, h, color || BLOOD[1]);
}
function clearStains() { if (stainCtx) stainCtx.clearRect(0, 0, VW, VH); }

// ── a head, on its own ──
function spawnHead(x, y, vx, vy) { const f = game.fighters.find(o => o.decapitated && Math.abs(o.x - x) < 2) || game.fighters.find(o => o.decapitated); Heads.push({ x, y, vx, vy, rot: 0, id: f ? f.charType : 'brawler', flip: f ? f.facing < 0 : false, rest: false }); if (Heads.length > 6) Heads.shift(); }
function updateHeads() {
  for (const h of Heads) {
    if (h.rest) continue;
    h.x += h.vx; h.y += h.vy; h.vy += 0.6; h.rot += h.vx * 0.05;
    if (h.y < CFG.FLOOR_Y - 24 && Math.random() < 0.4) spawnBlood(h.x, h.y + 8, Math.sign(h.vx) || 0, 1);
    if (h.x < CFG.WALL_L + 14 || h.x > CFG.WALL_R - 14) { h.x = Math.max(CFG.WALL_L + 14, Math.min(CFG.WALL_R - 14, h.x)); h.vx *= -0.4; }
    if (h.y >= CFG.FLOOR_Y - 14) {
      h.y = CFG.FLOOR_Y - 14; spawnStain(h.x, CFG.FLOOR_Y, false);
      if (h.vy > 2.5) { playSfx('head_bounce', { x: h.x, vol: Math.min(1, h.vy / 12) }); h.vy *= -0.42; h.vx *= 0.7; spawnBlood(h.x, CFG.FLOOR_Y - 4, Math.sign(h.vx) || 1, 8); } else { h.vy = 0; h.vx *= 0.86; if (Math.abs(h.vx) < 0.4) h.rest = true; }
    }
  }
}

function updateFx() {
  updateHeads();
  for (let i = Shells.length - 1; i >= 0; i--) {
    const s = Shells[i]; s.vy += 0.55; s.x += s.vx; s.y += s.vy; if (Math.abs(s.vx) > 0.3) s.spin++;
    if (s.x < CFG.WALL_L + 8 || s.x > CFG.WALL_R - 8) { s.x = Math.max(CFG.WALL_L + 8, Math.min(CFG.WALL_R - 8, s.x)); s.vx *= -0.4; }
    if (s.y >= CFG.FLOOR_Y - 2) { s.y = CFG.FLOOR_Y - 2; if (s.vy > 1.4) { s.vy *= -0.38; s.vx *= 0.6; } else { s.vy = 0; s.vx *= 0.7; } }
    if (--s.life <= 0) Shells.splice(i, 1);
  }
  let k = 0;   // compact in place: splicing a 1000-long list every tick is what makes gore slow
  for (const p of Particles) {
    p.x += p.vx; p.y += p.vy; p.vy += p.grav || 0; p.life--; if (p.kind === 'puff') { p.vx *= 0.88; p.vy *= 0.9; }
    if (p.blood) {
      const r = p.gib ? rnd(6, 9) : 1 + p.size * rnd(0.6, 1.1);
      if (p.y >= CFG.FLOOR_Y) { spawnStain(p.x, CFG.FLOOR_Y, false, p.color, r); continue; }
      if (p.x <= CFG.WALL_L + 2 || p.x >= CFG.WALL_R - 2) { spawnStain(p.x < CFG.STAGE_W / 2 ? CFG.WALL_L + 24 - rnd(0, 7) ** 2 : CFG.WALL_R - 24 + rnd(0, 7) ** 2, p.y, true, p.color, r); continue; }
    }
    if (p.life > 0) Particles[k++] = p;
  }
  Particles.length = Math.min(k, 1400);
  for (const l of [Slashes, Bursts, Scenery]) for (let i = l.length - 1; i >= 0; i--) if (--l[i].life <= 0) l.splice(i, 1);
  for (let i = Shockwaves.length - 1; i >= 0; i--) { const s = Shockwaves[i]; if (s.delay > 0) s.delay--; else if (--s.life <= 0) Shockwaves.splice(i, 1); }
  for (let i = FloatTexts.length - 1; i >= 0; i--) { const t = FloatTexts[i]; t.y -= 0.8; if (--t.life <= 0) FloatTexts.splice(i, 1); }
  for (let i = game.feed.length - 1; i >= 0; i--) if (--game.feed[i].life <= 0) game.feed.splice(i, 1);
}

// ── drawing ──
function star(ctx, x, y, r, n, rot, col) { for (let i = 0; i < n; i++) { const a = rot + i / n * 6.283, l = r * (i % 2 ? 0.55 : 1); dotLine(ctx, x, y, x + Math.cos(a) * l, y + Math.sin(a) * l, r * 0.3, 1, col); } }
function drawBursts(ctx) {
  for (const b of Bursts) {
    const t = 1 - b.life / b.maxLife, x = D(b.x), y = D(b.y), r = b.r;
    if (t < 0.55) { const g = 0.6 + t; star(ctx, x, y, r * g, b.spikes, b.rot, b.c[0]); star(ctx, x, y, r * g * 0.72, b.spikes, b.rot, b.c[1]); disc(ctx, x, y, r * (0.4 - t * 0.5), b.c[2]); }
    else for (let i = 0; i < b.spikes; i++) { const a = b.rot + i / b.spikes * 6.283, d0 = r * (0.6 + t * 0.6), d1 = r * 1.35; dotLine(ctx, x + Math.cos(a) * d0, y + Math.sin(a) * d0, x + Math.cos(a) * d1, y + Math.sin(a) * d1, 1, 1, b.c[1]); }   // …and breaks up into its rays
  }
}
const COOL = { fire: ['#fff6c8', '#ffd24a', '#ff8a1e', '#d8401a', '#5a2a2a'], smoke: ['#6a6470', '#565060', '#443e4c', '#332e3a'], dust: ['#a89c98', '#8a7e80', '#6c6268'] };
function drawParticles(ctx) {
  for (const p of Particles) {
    const t = Math.max(0, p.life / p.maxLife), x = D(p.x), y = D(p.y);
    if (p.kind === 'puff') {
      const l = COOL[p.color], c = l[Math.min(l.length - 1, Math.floor((1 - t) * l.length))], r = p.size / 2 * Math.min(1, t * 1.6);
      if (r >= 1) { disc(ctx, x, y, r, c); if (p.color === 'fire' && r > 3 && t > 0.4) disc(ctx, x, y - 1, r * 0.5, l[0]); }
    } else if (p.kind === 'streak') dotLine(ctx, x, y, x - p.vx * 0.9, y - p.vy * 0.9, p.blood ? 1.6 : 2, 1, p.color);
    else { const s = Math.max(1, Math.round(p.size / 2)); if (p.edge) box(ctx, x - (s >> 1) - 1, y - (s >> 1) - 1, s + 2, s + 2, p.edge); box(ctx, x - (s >> 1), y - (s >> 1), s, s, p.color); }
  }
}
// a crescent: tapered at both ends, white-hot along the middle
function crescent(ctx, x0, y0, x1, y1, bow, w, col, a) {
  const n = Math.max(6, Math.round(Math.hypot(x1 - x0, y1 - y0))), nx = -(y1 - y0) / n, ny = (x1 - x0) / n;
  for (let pass = 0; pass < 2; pass++) { ctx.fillStyle = pass ? '#ffffff' : col; ctx.globalAlpha = pass ? a : a * 0.8; for (let i = 0; i <= n; i++) { const t = i / n, s = Math.sin(t * Math.PI), h = Math.max(1, snap(w * s * (pass ? 0.35 : 1))); ctx.fillRect(snap(x0 + (x1 - x0) * t + nx * bow * s - h / 2), snap(y0 + (y1 - y0) * t + ny * bow * s - h / 2), h, h); } }
  ctx.globalAlpha = 1;
}
function drawSlashes(ctx) { for (const s of Slashes) { const t = s.life / s.maxLife, h = s.len / 4 * (1.3 - t * 0.3), dx = Math.cos(s.ang) * h, dy = Math.sin(s.ang) * h, x = D(s.x), y = D(s.y); crescent(ctx, x - dx, y - dy, x + dx, y + dy, h * 0.3, 1 + 7 * t, s.color.replace(/[\d.]+\)$/, '1)'), Math.min(1, t * 1.6)); } }
function drawShockwaves(ctx) {
  for (const s of Shockwaves) {
    if (s.delay > 0) continue; const t = 1 - s.life / s.maxLife, e = 1 - (1 - t) * (1 - t), w = Math.max(1, snap((1 - t) * 4)), n = 90;
    ctx.fillStyle = s.color; ctx.globalAlpha = t > 0.7 ? 0.5 : 1;
    for (let i = 0; i <= n; i++) { const a = s.ground ? i / n * 6.283 : -1.571 + i / n * 3.1416, rx = s.ground ? 8 + e * 86 : 7 + e * 45, ry = s.ground ? 2 + e * 10 : 9 + e * 75; ctx.fillRect(snap(D(s.x) + (s.ground ? 1 : s.dir) * Math.cos(a) * rx - w / 2), snap(D(s.y) + Math.sin(a) * ry - w / 2), w, w); }
  }
  ctx.globalAlpha = 1;
}
function drawShells(ctx) { for (const s of Shells) { if (s.life < 30 && s.life % 4 < 2) continue; const up = (s.spin >> 2) & 1, x = D(s.x), y = D(s.y); if (s.brass) { box(ctx, x - (up ? 0 : 1), y - (up ? 3 : 1), up ? 1 : 3, up ? 3 : 1, s.life % 3 ? '#e8b850' : '#fff3b0'); continue; } if (up) { box(ctx, x - 1, y - 4, 2, 3, '#b8362a'); box(ctx, x - 1, y - 1, 2, 1, '#e8b850'); } else { box(ctx, x - 2, y - 1, 3, 2, '#b8362a'); box(ctx, x + 1, y - 1, 1, 2, '#e8b850'); } } }
function drawFloatTexts(ctx) { for (const t of FloatTexts) if (t.life > 10 || t.life % 2) drawText(ctx, t.text, D(t.x), D(t.y), { color: t.color, align: 'center', outline: '#12080e' }); }
// jagged lightning between two points, redrawn every frame
function bolt(ctx, x0, y0, x1, y1, col) { let x = x0, y = y0; for (let i = 1; i <= 5; i++) { const t = i / 5, nx = x0 + (x1 - x0) * t + (i < 5 ? rnd(-6, 6) : 0), ny = y0 + (y1 - y0) * t + (i < 5 ? rnd(-6, 6) : 0); dotLine(ctx, x, y, nx, ny, 1, 1, col); x = nx; y = ny; } }
