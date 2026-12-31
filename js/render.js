// ─────────────────────────────────────────────────────────────
// RENDER: draws the fight into the screen buffer (js/screen.js), in dots. Read-only view of the rules' state.
// Which drawing to show is chosen in js/anim.js; the drawings are cut from the sheets in assets/sprites (js/atlas.js). Everything else
// here is the room, the light and the violence: stage, projectiles, weapon arcs, supers, cinematics.
// ─────────────────────────────────────────────────────────────
const FLOOR = D(CFG.FLOOR_Y);

// ── images: one image pixel = one dot ──
const IMG = {};   // name → { img, done, ok, w, h }   (w, h in dots)
function loadImg(name, src) {
  const e = IMG[name] = { img: new Image(), done: false, ok: false }, im = e.img, set = i => { e.img = i; e.w = i.width; e.h = i.height; e.done = e.ok = true; };
  im.onload = () => { if (/sprites/.test(src) && typeof createImageBitmap === 'function') createImageBitmap(im).then(set, () => set(im)); else set(im); };   // a bitmap stays decoded: a whole sheet unpacking mid-punch is a visible hitch
  im.onerror = () => { e.done = true; console.error('missing image: ' + src); }; im.src = src;
}
for (const id of Object.keys(ATLAS)) { loadImg('big-' + id, `assets/sprites/big-${id}.png`); for (const k of ['face', 'icon', 'card']) loadImg(`${k}-${id}`, `assets/world/${k}-${id}.png`); }
for (const n of ['stage', 'mech', 'logo', 'title']) loadImg(n, `assets/world/${n}.png`);
const ready = n => IMG[n] && IMG[n].ok;
function pic(ctx, n, x, y, w, h) { const e = IMG[n]; ctx.drawImage(e.img, snap(x), snap(y), w || e.w, h || e.h); }
// menu.js calls these around its LOADING screen: only the two fighters on stage are kept in memory (a sheet unpacks to ~60 MB)
function preloadCharacterSprites(ids) { for (const id of ids) if (!IMG[id]) loadImg(id, `assets/sprites/${id}.png`); }
function dropUnusedSheets(ids) { for (const id of Object.keys(ATLAS)) if (!ids.includes(id) && IMG[id] && IMG[id].done) { if (IMG[id].img.close) IMG[id].img.close(); delete IMG[id]; } }
function spritesLoadProgress(ids) { preloadCharacterSprites(ids); return ids.filter(id => IMG[id].done).length / ids.length; }

// ── recoloured copies of single frames: a flat fill (flash, silhouette, ghost) or P2's mirror-match colours ──
// player 2's outfit in a mirror match: cloth and steel go blue, blue trim goes red, skin and hair stay
function altColours(d) {
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const r = d[i], g = d[i + 1], b = d[i + 2], hi = Math.max(r, g, b), sat = hi ? (hi - Math.min(r, g, b)) / hi : 0;
    if (sat > 0.4 && r === hi && g > b * 1.15 && g > r * 0.4) continue;                       // skin, blond, wood
    if (sat > 0.45 && r === hi) { d[i] = b * 0.8; d[i + 1] = r * 0.5; d[i + 2] = r; }          // red -> blue
    else if (sat > 0.45 && b === hi) { d[i] = b; d[i + 1] = g * 0.4; d[i + 2] = r; }           // blue -> red
    else { const l = r * 0.3 + g * 0.59 + b * 0.11; d[i] = l * 0.62; d[i + 1] = l * 0.95; d[i + 2] = Math.min(255, l * 1.55 + 6); }
  }
}
const Tints = new Map();   // the last few hundred; oldest out first
function tinted(img, name, sx, sy, w, h, tint, cut) {
  const key = `${name}|${sx}|${sy}|${tint}|${cut || ''}`; let c = Tints.get(key); if (c) return c;
  c = newCanvas(w, h); const g = c.getContext('2d', { willReadFrequently: tint === 'alt' || tint === 'burn' }); g.drawImage(img, sx, sy, w, h, 0, 0, w, h);
  if (cut) g.clearRect(cut[0] * w, cut[1] * h, cut[2] * w, cut[3] * h);
  if (tint === 'alt') {
    try { const d = g.getImageData(0, 0, w, h); altColours(d.data); g.putImageData(d, 0, 0); }
    catch (e) { g.globalCompositeOperation = 'source-atop'; g.globalAlpha = 0.3; g.fillStyle = '#3f78d8'; g.fillRect(0, 0, w, h); }   // opened from file://: pixels can't be read, so a flat wash
  } else if (tint === 'burn') {   // HELLFIRE: only the bright steel, and it is on fire
    try { const D0 = g.getImageData(0, 0, w, h), d = D0.data; for (let i = 0; i < d.length; i += 4) { const a = Math.min(d[i], d[i + 1], d[i + 2]), b = Math.max(d[i], d[i + 1], d[i + 2]); if (!d[i + 3] || a < 96 || b - a > 46 || d[i] > d[i + 2] + 14) { d[i + 3] = 0; continue; } const k = a / 255; d[i] = 255; d[i + 1] = 60 + k * 190; d[i + 2] = k > 0.7 ? 150 : 20; } g.putImageData(D0, 0, 0); }
    catch (e) { g.clearRect(0, 0, w, h); }
  } else if (tint) { g.globalCompositeOperation = 'source-in'; g.fillStyle = tint; g.fillRect(0, 0, w, h); }
  if (Tints.size > 300) Tints.delete(Tints.keys().next().value); Tints.set(key, c); return c;
}
// where a severed head used to be in the `fall` clip, per key drawing, as fractions of the frame's box [x, y, w, h]
const HEAD_AT = { 1: [0, 0, 0.25, 0.45], 2: [0, 0, 0.2, 0.6], 3: [0, 0.5, 0.35, 0.5], 4: [0.2, 0.75, 0.6, 0.25], 5: [0, 0.4, 0.2, 0.6], 6: [0, 0.3, 0.2, 0.7], 7: [0, 0, 0.17, 1] };

// the last frame of a clip at or before time t
function frameAt(l, t) { let lo = 0, hi = l.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (l[m][0] <= t + 1e-6) lo = m; else hi = m - 1; } return l[lo]; }
// one frame of p = { clip, t, rot }, standing on (x, y) in dots. o: { tint, noHead, big }   big = the select screen's larger sheet
function drawClip(ctx, id, p, x, y, facing, o) {
  o = o || {}; const A = o.big ? ATLAS[id].big : ATLAS[id], name = o.big ? 'big-' + id : id, l = A.clips[p.clip]; if (!l) return;
  if (!ready(name)) { if (!IMG[name]) preloadCharacterSprites([id]); return; }
  const fr = frameAt(l, p.t), [t, sx, sy, w, h, ax, ay] = fr; let img = IMG[name].img, ox = sx, oy = sy;
  const cut = o.noHead ? (p.clip === 'fall' ? HEAD_AT[Math.floor(t)] : [0.2, 0, 0.6, 0.17]) : null;
  if (o.tint || cut) { img = tinted(img, name, sx, sy, w, h, o.tint, cut); ox = oy = 0; }
  ctx.save(); ctx.translate(snap(x), snap(y)); ctx.scale(facing < 0 ? -1 : 1, 1);
  if (p.rot) { ctx.translate((w >> 1) - ax, (h >> 1) - ay); ctx.rotate(p.rot); ctx.drawImage(img, ox, oy, w, h, -(w >> 1), -(h >> 1), w, h); }
  else ctx.drawImage(img, ox, oy, w, h, -ax, -ay, w, h);
  ctx.restore();
}

// ── fighters ──
// how white a struck body is: a blink that fades over four drawn ticks. Not hitFlash itself, which stands still during hitstop
function flashing(f, g) { if (f.hitFlash > (f._flashSeen || 0)) f._flashAt = g.frame; f._flashSeen = f.hitFlash; return f.hitFlash > 0 ? [0.65, 0.4, 0.2, 0.08][g.frame - f._flashAt] || 0 : 0; }
const RIM = { brawler: '#ff3a2a', vesper: '#a65cff', xamora: '#ffd24a', giiiooo: '#ff5a2a', blackwill: '#9fe05a' };
const isAlt = (f, g) => g.fighters[1] === f && g.fighters[0].charType === f.charType;
function bodyAt(f, g) {   // interpolated between ticks (not across teleports), plus the hit-freeze shiver
  let x = f.x, y = f.y; const a = f.half == null ? g.renderAlpha : (f.half + g.renderAlpha) / 2;   // slow motion spreads one tick over two
  if (a < 1 && f.prevX != null && Math.abs(f.x - f.prevX) <= CFG.INTERP_SNAP && Math.abs(f.y - f.prevY) <= CFG.INTERP_SNAP) { x = f.prevX + (f.x - f.prevX) * a; y = f.prevY + (f.y - f.prevY) * a; }
  if (g.hitstop > 0 && (f.inHitState() || f.state === 'executed')) x += (g.hitstop % 2 ? 1 : -1) * CFG.HIT_VIB;
  const l = f._off || [0, 0]; return [D(x) + Math.round(l[0]) * f.facing, D(y) + Math.round(l[1])];   // leaning into a blow (anim.js strikePoint)
}
function drawShadow(ctx, f, g) { const [x, y] = bodyAt(f, g), r = Math.max(9, (f.state === 'downed' || f.state === 'fallheavy' ? 56 : 34) - (FLOOR - y) * 0.09); ctx.globalAlpha = 0.45; disc(ctx, x, FLOOR + 1, r, '#07060c', 0.16); ctx.globalAlpha = 1; }
// pictures that would hide each other or leave the screen are eased aside: someone knocked up inside their attacker, someone lying against a wall
function aside(f, g, p, x, d) {
  if (f._asideAt === g.frame) return Math.round(f._aside);
  const o = g.fighters[f === g.fighters[0] ? 1 : 0], near = D(o.move && o.move.weapon ? 105 : 70) - Math.abs(D(f.x) - D(o.x)); const down = f.state === 'downed' || f.state === 'getup'; let want = down ? f._want || 0 : (f.state === 'launched' || f.state === 'fallheavy') && near > 0 && f.y > o.y - 170 ? near * (Math.sign(f.x - o.x) || -d) : 0;
  f._want = want;
  if (p.clip === 'fall' || p.clip === 'victim') { const l = ATLAS[f.charType].clips[p.clip], [, , , w, , ax] = frameAt(l, p.t), a = x + want - (d > 0 ? ax : w - ax), over = Math.max(0, 6 - a) - Math.max(0, a + w - VW + 6); want += over; }
  f._asideAt = g.frame; return Math.round(f._aside = (f._aside || 0) + (want - (f._aside || 0)) * (want ? 0.45 : 0.15));
}
function drawFighter(ctx, f, g, tint) {
  const p = poseOf(f, g), [x0, y] = bodyAt(f, g), d = (f._face || f.facing) * (p.flip ? -1 : 1), x = x0 + (p.dx || 0) * d + aside(f, g, p, x0, d), yy = Math.min(y + (p.dy || 0), FLOOR + 1);
  const o = { noHead: f.decapitated, tint: tint || (isAlt(f, g) ? 'alt' : null) }, white = tint ? 0 : flashing(f, g);
  const glow = f.rampage > 0 ? (Math.floor(g.frame / 3) % 2 ? '#ff3a1e' : '#ffb01e') : (g.witchTime > 0 && g.witchWho === f) ? '#c070ff' : f.move && f.move.armor && f.state === 'attack' && Math.floor(g.frame / 2) % 2 ? '#ffd24a' : null;
  if (glow && !tint) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1]]) drawClip(ctx, f.charType, p, x + dx, yy + dy, d, { noHead: o.noHead, tint: glow });
  drawClip(ctx, f.charType, p, x, yy, d, o);
  if (f.hellfire > 0 && !tint) { ctx.globalAlpha = 0.45; for (const [dx, dy] of [[0, -2 - g.frame % 3], [1, 0], [-1, -1]]) drawClip(ctx, f.charType, p, x + dx, yy + dy, d, { tint: 'burn' }); ctx.globalAlpha = 1; drawClip(ctx, f.charType, p, x, yy, d, { tint: 'burn' }); }
  if (white) { ctx.globalAlpha = white; drawClip(ctx, f.charType, p, x, yy, d, { noHead: o.noHead, tint: '#ffffff' }); ctx.globalAlpha = 1; }
  if (tint) return;
  if (f.electrified > 0 || f.pendingElectric > 0) for (let i = 0; i < 3; i++) bolt(ctx, x + rnd(-22, 22), yy - rnd(0, 80), x + rnd(-26, 26), yy - rnd(0, 80), pickOne(['#3fa9ff', '#9fe8ff', '#ffffff']));
  if (f.decapitated && g.frame % 5 === 0 && f.hp <= 0 && f.f < 90) spawnBlood(f.x, f.y - 30, -d, 1);
}
// afterimages, only for moves flagged as dashes (or anything fast while RAMPAGE burns)
function drawTrail(ctx, f, g) {
  const h = f.trailHist, on = !!h && h.length >= 4 && !!((f.move && f.move.dashTrail) || f.rampage > 0) && Math.hypot(f.x - f.prevX, f.y - f.prevY) >= CFG.TRAIL_MIN_SPEED;
  if (on && !f._trailing) playSfx('swipe'); f._trailing = on; if (!on) return;
  const p = poseOf(f, g);
  for (let i = CFG.TRAIL_GHOSTS; i >= 1; i--) { const q = h[h.length - 1 - i * 2]; if (!q) continue; ctx.globalAlpha = 0.6 - i * 0.1; drawClip(ctx, f.charType, p, D(q.x), Math.min(D(q.y), FLOOR), f.facing, { tint: RIM[f.charType] }); }
  ctx.globalAlpha = 1;
}
// ── ACTION LINES: every blow draws the path it cuts, ending where it reaches ──
const ARC = { knife: '#6fd8ff', staff: '#ffc22e', machete: '#c4d0e8', saw: '#ff8a1e' }, LIMB = { brawler: '#ff9d3a', vesper: '#b48aff', xamora: '#ffd98a', giiiooo: '#ff6a3a', blackwill: '#c8e08a' };
// a band along an ellipse from angle a0 to a1 (0 = straight ahead, negative = up), thin at the tail and thickest near its head; two thinner lines run inside it
function swoosh(ctx, x, y, d, rx, ry, a0, a1, w, col, a) {
  const n = Math.max(10, Math.round(Math.abs(a1 - a0) * Math.max(rx, ry) * 0.9));
  for (const [k, ww, c, al] of [[1, w, col, 0.85], [0.99, w * 0.4, '#ffffff', 1], [0.84, 1.4, col, 0.8], [0.72, 1, col, 0.5]]) {
    ctx.fillStyle = c; ctx.globalAlpha = a * al;
    for (let i = k < 0.9 ? Math.round(n * 0.25) : 0; i <= n; i++) { const t = i / n, q = a0 + (a1 - a0) * t, h = Math.max(1, snap(ww * Math.min(1, t * 1.25) * Math.min(1, (1 - t) * 7 + 0.15))); ctx.fillRect(snap(x + d * Math.cos(q) * rx * k - h / 2), snap(y + Math.sin(q) * ry * k - h / 2), h, h); }
  }
  ctx.globalAlpha = 1;
}
// a straight blow: a spear of light out to the tip, two speed lines beside it and the bow wave where it lands
function lance(ctx, x0, y0, x1, y1, w, col, a) {
  ctx.globalAlpha = a * 0.85; dotLine(ctx, x0, y0, x1, y1, 1, w, col); ctx.globalAlpha = a; dotLine(ctx, x0 + (x1 - x0) * 0.35, y0 + (y1 - y0) * 0.35, x1, y1, 1, w * 0.45, '#ffffff');
  const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / l, ny = (x1 - x0) / l; ctx.globalAlpha = a * 0.7;
  for (const s of [-1, 1]) { const o = s * (w * 0.8 + 3); dotLine(ctx, x0 + nx * o, y0 + ny * o, x0 + (x1 - x0) * 0.75 + nx * o, y0 + (y1 - y0) * 0.75 + ny * o, 1, 1, col); }
  const h = 6 + w * 1.6, ux = (x1 - x0) / l, uy = (y1 - y0) / l; crescent(ctx, x1 + ux * 2 - nx * h, y1 + uy * 2 - ny * h, x1 + ux * 2 + nx * h, y1 + uy * 2 + ny * h, -h * 0.45, 1 + w * 0.35, col, a); ctx.globalAlpha = 1;
}
// a hitbox in phases, as one box round all of them
const wholeBox = h => !Array.isArray(h) ? h : h.reduce((a, b) => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; });
function drawArc(ctx, f, g) {
  if (f.state === 'superstart') return drawStrike(ctx, f, g);
  if (f.moveName === 'chainhook') return drawChain(ctx, f, g);
  const m = f.move, b = m && wholeBox(m.hitbox); if (!b || !b.w || !['attack', 'airattack', 'flyattack'].includes(f.state) || f.moveName === 'shotgun') return;   // a shotgun has its muzzle flash
  const heavy = m.heavy || m.hitstop >= CFG.HITSTOP_ENDER, name = f.moveName || m.anim, clip = moveClip(f.charType, name, m.anim); let at = f.f - m.startup;
  if (m.multihit && at > 0 && at < multihitTimes(f, m) * m.multihit.interval) at %= m.multihit.interval;   // every one of its blows
  if (m.weapon === 'saw' && at >= 1 && f.f <= m.startup + m.active) { if (g.frame % 2) particle({ x: f.x + f.facing * (b.x + b.w * 0.7), y: f.y + b.y + b.h / 2, vx: f.facing * rnd(-6, 8), vy: rnd(-8, 2), life: rnd(6, 14), color: pickOne(FIRE), kind: 'streak', grav: 0.4 }); }
  const life = heavy ? 8 : 6; if (at < 0 || at > life) return;
  const [x, y] = bodyAt(f, g), d = f.facing, l = D(b.x), r = D(b.x + b.w), bt = D(b.y + b.h), a = Math.min(1, (life + 1 - at) / (life * 0.6)), weapon = ARC[m.weapon], w = (heavy ? 9 : m.damage >= 45 || weapon ? 6 : 3.5) * (1 - at / (life + 4)), col = f.hellfire > 0 && m.weapon === 'machete' ? '#ff7a1e' : weapon || LIMB[f.charType];
  const q = tipOf(f, m), my = q ? q[1] : (D(b.y) + bt) / 2, mx = q ? Math.max(q[0], Math.min(r, q[0] + 12)) : r, k = Math.min(1, (at + 1.5) / 2.5);   // the painted tip, or a little more where the rules reach further
  const sw = (cy, rx, ry, a0, a1) => swoosh(ctx, x, y + cy, d, rx, ry, a0, a0 + (a1 - a0) * k, w, col, a);
  if (f.moveName === 'wingcyclone') swoosh(ctx, x, y - 72, d, mx, 14, f.f * 0.8 - 5, f.f * 0.8, 8, col, a);   // all the way round her
  else if (DIVES.has(clip)) lance(ctx, x + d * (mx - 26), y + my - 60, x + d * mx, y + my, w, col, a);   // down behind the point
  else if (m.guard === 'low') sw(bt - 6, mx, 9, 2.7, 0.1);   // round along the floor
  else if (/jab|cross|onetwo|thrust|rush|poke|pistol|punch|frontkick|sidekick|footjab|superman|boot|tackle|dropkick|flyknee|jumpkick|bodysplash|slidekick|dashslide|slidetackle|jetkick|extend|horizon|burst/i.test(name)) lance(ctx, x + d * Math.min(l, mx * 0.25), y + my - (m.air ? 3 : 0), x + d * mx, y + my, w, col, a);
  else if (m.launcher) sw(my * 0.55 - 14, mx * 0.95, Math.max(40, -my * 0.62), 1.5, -1.15);
  else if ((m.guard === 'high' && !m.air) || m.spike || m.groundCrush) sw(-46, mx, 58, -2.5, 0.45);
  else sw(my, mx, Math.max(9, mx * 0.22), 2.6, -0.1);   // hooks, round kicks and flat cuts come round the side
}
// ── the big swing that starts a connecting super (js/supers.js STRIKE): its light goes exactly as far as it hits ──
function drawStrike(ctx, f, g) {
  const S = STRIKE[f.superKind]; if (!S || g.superFreeze > 0) return;
  const t = f.f - CFG.STRIKE_AT, [x, y] = bodyAt(f, g), d = f.facing, R = D(S.reach), col = S.col, end = x + d * (R + (t < 0 ? D(S.lunge) * Math.max(0, Math.min(1, -t / 5)) : 0));
  if (t < 0) {   // the reach shown on the floor while they wind up
    const k = Math.min(1, f.f / 8), n = Math.floor(Math.abs(end - x) * k / 7), on = g.frame % 4 < 2; ctx.globalAlpha = on ? 0.9 : 0.55;
    for (let i = 2; i < n; i++) box(ctx, x + d * i * 7 - 2, FLOOR + 3, 4, 2, col);
    if (k === 1) { box(ctx, end - 1, FLOOR - 5, 3, 12, col); for (const s of [0, 1]) box(ctx, end - (d > 0 ? 6 : 0), FLOOR - 5 + s * 11, 7, 2, col); } ctx.globalAlpha = 1; return;
  }
  strikeArc(ctx, S, x, y, d, t);
}
function strikeArc(ctx, S, x, y, d, t) {   // t = ticks since it went live
  if (t > 13) return; const R = D(S.reach), col = S.col, a = Math.min(1, (14 - t) / 8), k = Math.min(1, (t + 1.5) / 3.5), w = S.w * (1 - t / 20), cy = y + S.y;
  if (S.arc === 'slash') { swoosh(ctx, x, cy, d, R, 62, -2.75, -2.75 + 3.05 * k, w, col, a); swoosh(ctx, x, cy + 2, d, R * 0.93, 50, -2.3, -2.3 + 2.4 * k, w * 0.5, S.col2, a * 0.8); }
  else if (S.arc === 'sweep') { swoosh(ctx, x, cy, d, R, 30, 3.0, 3.0 - 3.25 * k, w, col, a); swoosh(ctx, x, cy + 3, d, R * 0.86, 24, 2.9, 2.9 - 3.0 * k, w * 0.6, S.col2, a * 0.8); }
  else if (S.arc === 'grab') { for (const s of [-1, 1]) for (let i = 0; i < 3; i++) crescent(ctx, x + d * 14, cy + s * (34 - i * 7), x + d * (14 + (R - 14) * k), cy + s * (4 + i), s * d * 14, 5 - i, i ? S.col2 : col, a); }
  else { lance(ctx, x - d * 24, cy, x + d * R * k, cy, w, col, a); for (const s of [-1, 1]) dotLine(ctx, x - d * 40, cy + s * 11, x + d * R * k * 0.86, cy + s * 9, 1, 3, S.col2); }
  if (t >= 2 && t < 9) { star(ctx, x + d * R, cy, 17 - t * 1.5, 8, t * 0.2, col); star(ctx, x + d * R, cy, 9 - t * 0.7, 8, t * 0.2, '#ffffff'); }   // this far and no further
}

// ── the room ──
const FLOOR_EDGE = 299;   // the painting's row where the wall ends and the steel floor starts
const hash = i => { const v = Math.sin(i * 127.1) * 43758.5; return v - Math.floor(v); };
function drawStage(ctx, g) {
  if (!ready('stage')) { box(ctx, 0, 0, VW, VH, '#15111f'); box(ctx, 0, FLOOR_EDGE, VW, VH, '#2c2836'); return; }
  const im = IMG.stage.img, mid = (g.fighters[0].x + g.fighters[1].x) / 2; g._pan = g._pan == null ? mid : g._pan + (mid - g._pan) * 0.06;
  const px = Math.max(0, Math.min(32, snap(16 + (g._pan - CFG.STAGE_W / 2) / 32))), t = g.frame;   // the wall drifts behind the floor
  ctx.drawImage(im, px, 0, VW, FLOOR_EDGE, 0, 0, VW, FLOOR_EDGE); ctx.drawImage(im, 16, FLOOR_EDGE, VW, VH - FLOOR_EDGE, 0, FLOOR_EDGE, VW, VH - FLOOR_EDGE);
  for (let i = 0; i < 9; i++) { const y = 98 + (t * 1.6 + i * 7) % 60; box(ctx, 217 - px + (i * 5) % 7, y, 2, 5, i % 3 ? '#ffd24a' : '#fff6c8'); }          // the pour never stops
  for (let i = 0; i < 6; i++) { const k = (t + i * 11) % 34, s = i % 2 ? 1 : -1; box(ctx, 220 - px + s * k * (0.5 + hash(i) * 0.6), 156 - k * 0.9 + k * k * 0.035, 1, 1, '#ffb03a'); }
  for (const [x, y, s] of [[87, 87, 0], [602, 115, 40]]) if (Math.floor((t + s) / 46) % 2) { ctx.globalAlpha = 0.16; disc(ctx, x - px, y, 24, '#ff2a2a'); disc(ctx, x - px, y, 13, '#ff6a4a'); ctx.globalAlpha = 1; }   // alarm lamps
  for (let i = 0; i < 16; i++) { const sp = 0.25 + hash(i) * 0.5, y = 300 - (t * sp + hash(i + 40) * 300) % 300; box(ctx, (hash(i + 9) * 660 + Math.sin(t / 40 + i) * 8), y, 1, 1, i % 3 ? '#c8501e' : '#ffb03a'); }   // embers
}

// ── the mech ──
const MECH_BACK = 178;   // units behind him: the barrel ends short of his shoulder
function drawMech(ctx, f, drop) {   // drop: 0 = still in the sky, 1 = landed
  if (!ready('mech')) return; const im = IMG.mech, d = f.facing, x = D(f.x - d * MECH_BACK), y = FLOOR + 3 - Math.round((1 - drop) * (1 - drop) * 330), kick = f.f >= CFG.SUPER_STARTUP && f.f < CFG.SUPER_STARTUP + 8 ? 6 - (f.f - CFG.SUPER_STARTUP) : 0;
  ctx.save(); ctx.translate(x - d * Math.max(0, kick), y); if (d < 0) ctx.scale(-1, 1); pic(ctx, 'mech', -im.w / 2, -im.h); ctx.restore();
  if (kick > 0) { const mx = x + d * (im.w / 2 + 8), my = y - 88; star(ctx, mx, my, 34, 10, f.f, '#ff7a14'); star(ctx, mx, my, 24, 10, f.f, '#ffd23f'); disc(ctx, mx, my, 9, '#fff'); }
}

// the end of the spinning barrels: a fire that never stops while they turn, and the long smoke after
function drawMuzzle(ctx, f, g) {
  const t = f.f - CFG.SUPER_STARTUP; if (t < 0 || t >= CFG.CLIMAX_FRAMES) return; const { clip, ang } = minigunAt(t), [mx, my] = MUZZLE[clip], d = f.facing, x = D(f.x) + d * mx, y = D(f.y) + my, c = Math.cos(ang) * d, s = Math.sin(ang), r = 13 + hash(t) * 12;
  star(ctx, x + c * 6, y + s * 6, r, 9, t * 1.7, '#ff7a14'); star(ctx, x + c * 6, y + s * 6, r * 0.7, 9, t * 2.3, '#ffd23f'); dotLine(ctx, x, y, x + c * (18 + hash(t + 5) * 18), y + s * (18 + hash(t + 5) * 18), 9, 2, '#ffd23f'); dotLine(ctx, x, y, x + c * 16, y + s * 16, 5, 2, '#ffffff'); disc(ctx, x + c * 3, y + s * 3, 5, '#ffffff');
  ctx.globalAlpha = 0.22; disc(ctx, x, FLOOR + 2, 60, '#ff8a1e', 0.14); ctx.globalAlpha = 1;
}

// ── projectiles ──
function flame(ctx, x, y, h, w, t) { const l = Math.sin(t) * 1.5; for (const [k, c] of [[1, '#d8401a'], [0.72, '#ff8a1e'], [0.42, '#ffd24a']]) { ctx.fillStyle = c; const hh = Math.round(h * k); for (let i = 0; i < hh; i++) { const q = i / hh, ww = Math.max(1, Math.round(w * k * (1 - q) * (0.75 + 0.25 * Math.sin(q * 6 + t)))); ctx.fillRect(Math.round(x - ww / 2 + l * q), y - i, ww, 1); } } }
const THROWN = new Set(['grenade', 'molotov']);
function drawProjectile(ctx, p) {
  if (p._from === undefined) {   // a thrown thing leaves the painted hand and eases on to its real path
    const o = p.owner, q = THROWN.has(p.kind) && o.move && ATLAS[o.charType].tips[o.move.anim]; p._from = q ? [D(o.x) + o.facing * q[0] - D(p.x), D(o.y) + q[1] - D(p.y)] : null;
  }
  const k = p._from ? Math.max(0, 1 - p.age / 8) : 0, x = D(p.x) + (k && p._from[0] * k), y = D(p.y) + (k && p._from[1] * k), d = Math.sign(p.vx) || 1, w = D(p.w), h = D(p.h), t = p.age;
  switch (p.kind) {
    case 'bullet': {
      const r = Math.max(1.5, h * 0.55), cy = y + h / 2, a = Math.atan2(p.vy || 0, p.vx || d),
        L = Math.max(16, w * 1.8), c = Math.cos(a), s = Math.sin(a);
      if (p.mini) { const q = t < 2 ? 14 : 46; dotLine(ctx, x, cy, x - c * q, cy - s * q, 4, 1, '#ff8a1e'); dotLine(ctx, x + c * 4, cy + s * 4, x - c * q * 0.6, cy - s * q * 0.6, 2, 2, '#fff6c8'); return; }   // tracers
      dotLine(ctx, x, cy, x - c * L, cy - s * L, r * 1.6, 1, '#ff9d1e'); dotLine(ctx, x, cy, x - c * L * 0.6, cy - s * L * 0.6, r, 1, '#fff3b0'); disc(ctx, x, cy, r * 0.8, '#ffffff');
      if (t <= 2 && !p.vertical) { const mx = D(p.owner.x + p.owner.facing * 92); star(ctx, mx, cy, 9 + h * 1.6, 8, t, '#ff8a1e'); star(ctx, mx, cy, 6 + h, 8, t, '#fff3b0'); }   // muzzle flash
      return;
    }
    case 'molotov': { const k = Math.floor(t / 4) % 4, v = k % 2; box(ctx, x - (v ? 2 : 4), y - (v ? 4 : 2), v ? 5 : 9, v ? 9 : 5, '#12080e'); box(ctx, x - (v ? 1 : 3), y - (v ? 3 : 1), v ? 3 : 7, v ? 7 : 3, '#a86a24'); flame(ctx, x + [0, 4, 0, -4][k], y + [-4, 1, 5, 1][k], 8, 5, t); return; }
    case 'grenade': disc(ctx, x, y, 4, '#12080e'); disc(ctx, x, y, 3, '#5f7a2e'); box(ctx, x - 1, y - 6, 3, 2, '#c4c9d8'); box(ctx, x - 2, y - 2, 2, 1, '#a8c85a'); if (p.fuse < 24 ? p.fuse % 6 < 3 : t % 16 < 4) disc(ctx, x, y, 2, '#ff3a2a'); return;
    case 'impactnade': {   // round and dark, a hot tail behind it
      const v = Math.hypot(p.vx, p.vy) || 1, ux = p.vx / v, uy = (p.vy || 0) / v, cy = y + h / 2; dotLine(ctx, x, cy, x - ux * (16 + rnd(0, 7)), cy - uy * 16, 6, 1, '#ff8a1e'); dotLine(ctx, x, cy, x - ux * 9, cy - uy * 9, 4, 1, '#fff3b0');
      disc(ctx, x, cy, 6, '#12080e'); disc(ctx, x, cy, 5, p.move === PUNT_MOVE ? '#5f7a2e' : '#3a3f4a'); box(ctx, x - 2, cy - 3, 3, 2, p.move === PUNT_MOVE ? '#a8c85a' : '#8a92a6'); box(ctx, x - 5, cy + 1, 11, 1, '#ff5a2a');
      if (t % 2 === 0) particle({ x: p.x - d * 20, y: p.y, vx: -d, vy: rnd(-1, 1), life: 14, size: 8, kind: 'puff', color: 'smoke' }); return;
    }
    case 'rocket': {
      const a = Math.atan2(p.vy || 0, p.vx || d), L = 21, r = 9, c = Math.cos(a) * L, s = Math.sin(a) * L;
      dotLine(ctx, x - c, y - s, x - c * 3 - rnd(0, 6) * d, y - s * 3, r + 2, 1, '#ff8a1e'); dotLine(ctx, x - c, y - s, x - c * 2, y - s * 2, r, 1, '#fff3b0');
      dotLine(ctx, x - c, y - s, x + c, y + s, r + 2, r, '#12080e'); dotLine(ctx, x - c, y - s, x + c * 0.8, y + s * 0.8, r, r - 1, '#5f6a52'); dotLine(ctx, x + c * 0.4, y + s * 0.4, x + c, y + s, r - 1, 2, '#ff5a2a');
      if (t % 2 === 0) particle({ x: p.x - d * 24, y: p.y, vx: -d * 2, vy: rnd(-1, 1), life: p.kind === 'rocket' ? 26 : 14, size: p.kind === 'rocket' ? 16 : 9, kind: 'puff', color: 'smoke' }); return;
    }
    case 'firepool': { const L = 1 - t / (p.life || CFG.FIREPOOL_FRAMES), n = Math.max(4, Math.round(p.w / 16)); ctx.globalAlpha = 0.5; disc(ctx, x, FLOOR + 1, w * 0.55, '#2a0e0a', 0.1); ctx.globalAlpha = 1; for (let i = 0; i < n; i++) flame(ctx, x - w / 2 + (i + 0.5) * (w / n), FLOOR + 1 + (i % 3), (10 + 11 * Math.abs(Math.sin(t * 0.21 + i * 1.9))) * (0.45 + L * 0.55), w / n * 1.5, t * 0.3 + i); return; }
    case 'magic': {
      if (p.hue === 'orb') { const v = Math.hypot(p.vx, p.vy) || 1; dotLine(ctx, x, y + h / 2, x - p.vx / v * 26, y + h / 2 - p.vy / v * 26, 6, 1, '#ff9d1e'); disc(ctx, x, y + h / 2, 6, '#ffc22e'); disc(ctx, x, y + h / 2, 3, '#ffffff'); star(ctx, x, y + h / 2, 10, 4, t * 0.2, '#ffe98a'); return; }
      if (p.hue === 'comet') {   // her lantern, batted: a white heart, a tail of gold
        const cy = y + h / 2; for (let i = 7; i >= 1; i--) disc(ctx, x - d * i * 11, cy + Math.sin(t * 0.7 + i) * 2, 17 - i * 2, i > 4 ? '#d8701a' : i > 2 ? '#ff9d1e' : '#ffd24a');
        for (const s of [-1, 0, 1]) dotLine(ctx, x - d * 14, cy + s * 13, x - d * (88 + hash(t + s) * 30), cy + s * 17, 2, 1, s ? '#ffd24a' : '#ffffff'); disc(ctx, x, cy, 18, '#ff9d1e'); disc(ctx, x, cy, 15, '#ffe98a'); disc(ctx, x, cy, 9, '#ffffff'); star(ctx, x, cy, 30, 8, t * 0.4, '#fff3b0');
        particle({ x: p.x - d * 20, y: p.y + rnd(0, 50), vx: -d * rnd(1, 5), vy: rnd(-2, 2), life: rnd(8, 18), color: pickOne(['#ffd24a', '#ffffff', '#ff9d1e']), size: 4 }); return;
      }
      if (p.hue === 'shockwave') { const by = FLOOR + 2; for (let k = 2; k >= 0; k--) crescent(ctx, x - d * k * 9, by, x - d * k * 9 + d * 2, by - 34 + k * 8, 12 * d, 7 - k * 2, k ? '#ff7a14' : '#ffc22e', 1 - k * 0.25); return; }
      if (p.hue === 'tremor' && p.vy > 1) {   // a rock from heaven: it comes in at a slant, burning
        p._seed = p._seed || Math.random(); const r = w * (p.big ? 0.5 : 0.4), cy = y + h / 2, s = p.big ? 0.5 : 0.3 + p._seed * 0.2, L = r * (p.big ? 7 : 8);
        for (const [q, c] of [[1, '#7c1a10'], [0.82, '#d8401a'], [0.6, '#ff8a1e'], [0.36, '#ffd24a']]) for (let i = 0; i < L * q; i += 2) { const e = i / (L * q), ww = Math.max(1, r * 2 * q ** 0.5 * (1 - e) * (0.85 + 0.15 * Math.sin(i * (p.big ? 0.09 : 0.3) - t * 1.4))); box(ctx, x - i * s + Math.sin(i * 0.2 + t) * 1.5 - ww / 2, cy - i, ww, 2, c); }
        const rock = (k, c, ox, oy) => { for (let i = -r; i <= r; i += 1) { const q = Math.sqrt(1 - (i / r) ** 2), n = 0.82 + 0.24 * hash(Math.round(i / 3) + p._seed * 90), m = 0.82 + 0.24 * hash(Math.round(i / 3) + 40 + p._seed * 90); box(ctx, x + ox - r * k * q * n, cy + oy + i * k, r * k * q * (n + m), 1, c); } };   // no two edges the same
        rock(1.22, '#ff8a1e', 0, 0); rock(1.08, '#fff3b0', 1, 1); rock(0.92, '#3a1c1a', -r * 0.1, -r * 0.14); rock(0.6, '#5a302a', -r * 0.24, -r * 0.3);
        for (let i = 0; i < (p.big ? 6 : 2); i++) { const a = hash(i + p._seed * 50) * 6.283, b = a + 0.9; dotLine(ctx, x + Math.cos(a) * r * 0.15, cy + Math.sin(a) * r * 0.15, x + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.5, 1, p.big ? 2 : 1, '#ffd24a'); dotLine(ctx, x + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.5, x + Math.cos(b) * r * 0.78, cy + Math.sin(b) * r * 0.78, p.big ? 2 : 1, 1, '#ff8a1e'); } return;
      }
      const cy = y + h / 2, r = Math.max(4, w * 0.45), c = p.hue === 'tremor' ? ['#d8401a', '#ff9d1e', '#fff3b0'] : ['#2f5fe0', '#82b4ff', '#ffffff'];
      if (Math.abs(p.vx) + Math.abs(p.vy) > 1) dotLine(ctx, x, cy, x - p.vx * 1.6, cy - p.vy * 1.6, r * 1.6, 1, c[0]);
      disc(ctx, x, cy, r + 2 + Math.sin(t * 0.5), c[0]); disc(ctx, x, cy, r, c[1]); disc(ctx, x, cy, r * 0.5, c[2]);
      for (let i = 0; i < 4; i++) { const a = t * 0.25 + i * 1.571; box(ctx, x + Math.cos(a) * (r + 6), cy + Math.sin(a) * (r + 6) * 0.7, 2, 2, c[1]); } return;
    }
    default: {   // the cannon round: leaves the barrel up at the mech's hip, then drops to chest height
      const cy = y + h / 2 - Math.max(0, 37 * (1 - t / 9)); for (let i = 5; i >= 1; i--) disc(ctx, x - d * (20 + i * 11), cy + rnd(-2, 2), 13 - i * 2, i > 3 ? '#d8401a' : i > 1 ? '#ff8a1e' : '#ffd24a');
      dotLine(ctx, x - d * 26, cy, x + d * 20, cy, 24, 24, '#12080e'); dotLine(ctx, x - d * 25, cy, x + d * 19, cy, 21, 21, '#a8702a'); dotLine(ctx, x - d * 24, cy - 5, x + d * 18, cy - 5, 5, 5, '#ffd98a'); box(ctx, x - d * 16 - 2, cy - 11, 4, 22, '#6a3a1e');
      for (let i = 0; i < 16; i++) { const r = 12 * Math.sqrt(1 - (i / 16) ** 2); box(ctx, x + d * (20 + i), cy - r, 1, r * 2, i > 12 ? '#ffffff' : '#c4c9d8'); }
    }
  }
}

// ── OVERDRIVE BEAM: t = frames into it. Charge crawls down the arm, one hair-thin line takes aim, a breath, then it all comes out ──
const BEAM_BLUE = ['#123a8a', '#2f86e8', '#8fe4ff', '#ffffff'], beamGun = t => { const up = Math.max(0, Math.min(1, (t - CFG.BEAM_CHARGE + 6) / 5)); return [-10 + up * 53, -48 - up * 18]; };   // the folded arm, then the end of the barrel
function drawBeam(ctx, f, t) {
  const d = f.facing, [gx, gy] = beamGun(t), x = D(f.x) + d * Math.round(gx), cy = FLOOR + Math.round(gy);
  if (t < CFG.BEAM_CHARGE) {
    const k = t / CFG.BEAM_CHARGE, still = CFG.BEAM_CHARGE - t <= 4;
    if (!still) {
      for (let i = 0; i < 22; i++) { const a = hash(i) * 6.283, p = (t * (0.05 + hash(i + 9) * 0.05) + hash(i + 50)) % 1, q = (1 - p) * (1 - p) * 95 + 6; dotLine(ctx, x + Math.cos(a) * q, cy + Math.sin(a) * q * 0.8, x + Math.cos(a) * (q + 5 + (1 - p) * 13), cy + Math.sin(a) * (q + 5 + (1 - p) * 13) * 0.8, 1, 1, p > 0.6 ? '#ffffff' : '#8fe4ff'); }   // light falling into the fist
      for (let i = 0; i < 1 + k * 3; i++) bolt(ctx, x, cy, D(f.x) - d * rnd(6, 26), FLOOR - rnd(30, 78), pickOne(BEAM_BLUE.slice(1)));   // running over the metal
      ring(ctx, x, FLOOR + 1, 10 + k * 40, 2 + k * 6, 2, '#2f86e8'); const e = 1 - (t * 0.12) % 1; ctx.globalAlpha = 1 - e; ring(ctx, x, cy, 6 + e * 34, 6 + e * 34, 1, '#8fe4ff'); ctx.globalAlpha = 1;
    } else { ctx.globalAlpha = 0.9; box(ctx, d > 0 ? x : 0, cy, d > 0 ? VW - x : x, 1, t % 2 ? '#ff4a34' : '#ffffff'); ctx.globalAlpha = 1; }   // taking aim
    const r = still ? 3 : 2 + k * 5 + (t % 3); star(ctx, x, cy, r * 3.4, 4, 0, '#2f86e8'); star(ctx, x, cy, r * 2.2, 4, 0, '#ffffff'); disc(ctx, x, cy, r, '#8fe4ff'); disc(ctx, x, cy, r * 0.6, '#ffffff'); return;
  }
  const k = t - CFG.BEAM_CHARGE, left = CFG.BEAM_ACTIVE - k; if (left <= 0) return;
  const env = k < 2 ? 0.12 : Math.min(1.25 - Math.min(0.25, (k - 2) * 0.05), left / 9), H = D(CFG.BEAM_H) / 2 * env, L = d > 0 ? VW - x : x, at = i => x + d * i, wide = i => Math.min(1, 0.35 + Math.sqrt(i / 70) * 0.65);   // it opens out of the barrel
  ctx.globalAlpha = 0.3 * Math.min(1, env); for (let i = 0; i < L; i += 4) { const h = H * wide(i) * (1.18 + 0.1 * Math.sin(i * 0.07 - k * 0.8)); box(ctx, d > 0 ? at(i) : at(i) - 4, cy - h, 4, h * 2, '#2f86e8'); } ctx.globalAlpha = 1;   // the air around it
  const strand = front => { for (let s = 0; s < 4; s++) for (let i = 4; i < L; i += 2) { const q = i * 0.055 - k * 0.75 + s * 1.571; if (Math.cos(q) > 0 !== front) continue; const h = H * wide(i) * (0.82 + 0.1 * Math.sin(i * 0.02 + s)), w = Math.max(1, Math.round((front ? 4 : 2.5) * Math.abs(Math.cos(q)) * env)); box(ctx, at(i), cy + Math.sin(q) * h - w / 2, 2, w, front ? (s % 2 ? '#8fe4ff' : '#ffffff') : '#123a8a'); } };   // four strands wound round the core
  strand(false);
  for (const [s, c] of [[0.62, '#2f86e8'], [0.46, '#8fe4ff'], [0.27, '#ffffff']]) { ctx.fillStyle = c; for (let i = 0; i < L; i += 2) { const h = Math.max(1, Math.round(H * s * wide(i) + (Math.sin(i * 0.23 - k * 2.1) + Math.sin(i * 0.091 - k * 1.3 + 1)) * 1.6 * env)); if (s > 0.6 && left < 8 && hash((i >> 3) + k * 13) > left / 8) continue; ctx.fillRect(d > 0 ? at(i) : at(i) - 2, cy - h, 2, h * 2); } }   // it tears apart as it dies
  strand(true);
  for (let i = 0; i < 26; i++) { const q = (k * (17 + hash(i) * 14) + hash(i + 20) * L) % L, yy = cy + (hash(i + 60) - 0.5) * 2.3 * H * wide(q), l = 10 + hash(i) * 26; dotLine(ctx, at(q), yy, at(Math.min(L, q + l)), yy, 1, 1, i % 3 ? '#8fe4ff' : '#ffffff'); }
  for (let i = 0; i < 3; i++) { const q = (k * 13 + i * 70) % 210, h = H * wide(q) * 1.25; ctx.globalAlpha = 1 - q / 210; ring(ctx, at(q), cy, 5 + q * 0.03, h, 2, '#8fe4ff'); } ctx.globalAlpha = 1;   // rings blown off along it
  for (let i = 0; i < L; i += 3) if (hash(i + (k >> 1) * 7) > 0.35) box(ctx, at(i), FLOOR + 1 + hash(i) * 14, 4, 1, hash(i + k) > 0.7 ? '#8fe4ff' : '#2f86e8');   // its light on the wet steel
  const m = k < 5 ? 1.7 - k * 0.14 : 1; for (let i = 0; i < 7; i++) { const a = (i - 3) * 0.42 + (hash(i + k) - 0.5) * 0.3, r = (22 + hash(i * 3 + k) * 26) * m * env; dotLine(ctx, x, cy, x - d * Math.cos(a) * r * 0.55, cy + Math.sin(a) * r, 5, 1, i % 2 ? '#8fe4ff' : '#ffffff'); }   // blowback round the barrel, not a ball in front of it
  if (k % 2 === 0) particle({ x: f.x + d * rnd(120, 800), y: CFG.FLOOR_Y - 2, vx: d * rnd(4, 12), vy: rnd(-9, -3), life: rnd(10, 20), color: pickOne(BEAM_BLUE.slice(1)), kind: 'streak', grav: 0.5 });
}

function drawDebugBoxes(ctx, g) {
  const r = (b, c) => frameBox(ctx, D(b.x), D(b.y), D(b.w), D(b.h), c);
  for (const f of g.fighters) { const pb = f.pushbox(); if (pb) r(pb, '#58d868'); r(f.hurtbox(), '#64b4ff'); const a = f.activeHitbox(); if (a) { ctx.globalAlpha = 0.4; box(ctx, D(a.x), D(a.y), D(a.w), D(a.h), '#ff3c3c'); ctx.globalAlpha = 1; r(a, '#ff3c3c'); } }
  for (const p of Projectiles) r({ x: p.x - p.w / 2, y: p.y, w: p.w, h: p.h }, '#ff3c3c');
}

const SUPER_TITLES = { cannon: ['MECH CANNON', 'gold'], beam: ['OVERDRIVE BEAM', 'ice'], combo: ['SUPER COMBO', 'blood'], climax: ['BULLET CLIMAX', 'violet'], tango: ['KILLER TANGO', 'violet'], witchtime: ['WITCH TIME', 'violet'], wrath: ['WRATH OF GOD', 'gold'], rampage: ['MINDLESS RAMPAGE', 'blood'], scorched: ['SCORCHED EARTH', 'gold'], judgment: ['JUDGMENT', 'gold'], seraph: ['SERAPH', 'gold'], hundred: ['HUNDRED HANDS', 'blood'], ropeadope: ['ROPE-A-DOPE', 'blood'], massacre: ['CHAINSAW MASSACRE', 'gold'], graveyard: ['GRAVEYARD DROP', 'blood'] };
function dim(ctx, a) { ctx.globalAlpha = a; box(ctx, 0, 0, VW, VH, '#07050c'); ctx.globalAlpha = 1; }
function speedLines(ctx, x, y, t, col) { for (let i = 0; i < 46; i++) { const a = hash(i) * 6.283, r0 = 90 + hash(i + 7 + Math.floor(t / 2)) * 70; dotLine(ctx, x + Math.cos(a) * r0, y + Math.sin(a) * r0, x + Math.cos(a) * 520, y + Math.sin(a) * 520, 1, 4, col); } }

const ROOM = { cannon: 0.35, climax: 0.5, witchtime: 0.3, wrath: 0.55, seraph: 0.45, rampage: 0.5, ropeadope: 0.35, scorched: 0.4, combo: 0.4, tango: 0.4, judgment: 0.4, hundred: 0.4, massacre: 0.4, graveyard: 0.4 };   // how dark
const GLOOM = { gold: '#8a3a10', ice: '#1c4f8a', blood: '#7a1218', violet: '#4a1c7a' }, BRIGHT = { gold: '#ffc22e', ice: '#9fe8ff', blood: '#ff4a34', violet: '#c070ff' };
const freezeTime = g => CFG.SUPER_FREEZE - g.superFreeze;
// time stands still for whoever calls a super: a flat flash with their silhouette, then the dark, the lines and them
function drawSuperFreeze(ctx, g) {
  const who = g.superWho; if (!who) return dim(ctx, 0.72);
  const t = freezeTime(g), d = who.facing, metal = (SUPER_TITLES[who.superKind] || SUPER_TITLES.cannon)[1], [x, y] = bodyAt(who, g);
  if (t <= 4) { box(ctx, 0, 0, VW, VH, t <= 2 ? '#ffffff' : BRIGHT[metal]); drawFighter(ctx, who, g, '#0a0408'); return; }
  dim(ctx, 0.84); speedLines(ctx, x, y - 50, t, GLOOM[metal]);
  if (who.superKind === 'cannon' && t >= 26) drawMech(ctx, who, Math.min(1, (t - 26) / 13));   // it comes when he calls
  const k = (t - 4) / (CFG.SUPER_FREEZE - 4); for (let i = 0; i < 2; i++) { const e = (k * 1.6 + i * 0.5) % 1; ctx.globalAlpha = 1 - e; ring(ctx, x, FLOOR, 14 + e * 90, 3 + e * 14, 2, BRIGHT[metal]); } ctx.globalAlpha = 1;   // power rolling off them over the floor
  for (let i = 0; i < 14; i++) { const h = (t * (2 + hash(i) * 3) + hash(i + 30) * 110) % 110; dotLine(ctx, x + (hash(i + 5) - 0.5) * 90, FLOOR - h, x + (hash(i + 5) - 0.5) * 90, FLOOR - h - 5 - hash(i) * 9, 1, 1, BRIGHT[metal]); }   // and up into the air
  drawShadow(ctx, who, g); drawFighter(ctx, who, g);
  if (who.superKind === 'beam') drawBeam(ctx, who, t * 0.4);
}
function ring(ctx, x, y, rx, ry, w, col) { ctx.fillStyle = col; const n = Math.max(12, Math.round((rx + ry) * 2)); for (let i = 0; i < n; i++) { const a = i / n * 6.283; ctx.fillRect(snap(x + Math.cos(a) * rx - w / 2), snap(y + Math.sin(a) * ry - w / 2), w, w); } }
// the band goes behind their back, or in front of them if their back is to the wall: never over them. 1 = right half of the picture
const cutSide = f => f.facing > 0 ? (D(f.x) < 250 ? 1 : -1) : (D(f.x) > VW - 250 ? -1 : 1);
// their eyes on a slanted band and the name of the thing
function drawCutIn(ctx, g) {
  const who = g.superWho, t = freezeTime(g); if (!who || t <= 4) return;
  const d = -cutSide(who), [title, metal] = SUPER_TITLES[who.superKind] || SUPER_TITLES.cannon, end = CFG.SUPER_FREEZE - 6, inn = 1 - (1 - Math.min(1, (t - 4) / 6)) ** 3, out = t > end ? ((t - end) / 6) ** 2 : 0, k = inn - out, w = 300, x0 = d > 0 ? -w + k * w : VW - k * w, y0 = 92, h = 132, sl = 34;
  if (!/witchtime|ropeadope/.test(who.superKind) && !(who.superKind === 'cannon' && t > 25)) {   // these two need both bodies in view, and nobody stands in front of a falling mech
    const col = RIM[who.charType]; ctx.save(); ctx.beginPath(); const L = d > 0 ? [[x0 - 40, y0], [x0 + w, y0], [x0 + w - sl, y0 + h], [x0 - 40, y0 + h]] : [[x0 + sl, y0], [x0 + w + 40, y0], [x0 + w + 40, y0 + h], [x0, y0 + h]]; L.forEach(([a, b], i) => i ? ctx.lineTo(snap(a), b) : ctx.moveTo(snap(a), b)); ctx.closePath(); ctx.clip();
    box(ctx, x0 - 40, y0, w + 80, h, col); box(ctx, x0 - 40, y0 + 4, w + 80, h - 8, '#150c1a');
    for (let i = 0; i < 14; i++) { const l = 40 + hash(i) * 80; box(ctx, x0 - 60 + ((t * (8 + hash(i + 3) * 8) * d + i * 47) % 420 + 420) % 420, y0 + 8 + i * 9, l, i % 3 ? 1 : 2, i % 4 ? GLOOM[metal] : col); }
    if (ready('face-' + who.charType)) { const e = IMG['face-' + who.charType], fx = x0 + (d > 0 ? 58 : 122) + d * Math.round(t * 0.4); ctx.save(); if (who.charType === 'xamora' && d < 0) { ctx.translate(fx * 2 + e.w, 0); ctx.scale(-1, 1); } pic(ctx, 'face-' + who.charType, fx, y0 + 6); ctx.restore(); }   // drifts a little: it is alive
    if (t < 9) { ctx.globalAlpha = (9 - t) / 5; box(ctx, x0 - 40, y0, w + 80, h, '#ffffff'); ctx.globalAlpha = 1; } ctx.restore();
  }
  if (t > 9 && !out) { const s = t - 10; drawShout(ctx, title, VW / 2 + (s < 3 ? rnd(-3, 3) : 0), 44, { align: 'center', metal, scale: s < 4 ? 1.9 - s * 0.225 : 1 }); if (s < 8) { ctx.globalAlpha = 1 - s / 8; for (const k2 of [-1, 1]) dotLine(ctx, VW / 2, 62, VW / 2 + k2 * (60 + s * 40), 62, 6, 1, '#ffffff'); ctx.globalAlpha = 1; } }
}
// everything glued to the glass, not to the room: tints, flashes, the black bars, the shouting
function drawGlass(ctx, g) {
  if (g.koFreeze > 0) return;
  if (g.witchTime > 0) { ctx.globalAlpha = 0.2 + 0.05 * Math.sin(g.frame * 0.3); box(ctx, 0, 0, VW, VH, '#7a28c8'); ctx.globalAlpha = 0.35; for (const [x, y, w, h] of [[0, 0, VW, 16], [0, VH - 16, VW, 16], [0, 0, 16, VH], [VW - 16, 0, 16, VH]]) box(ctx, x, y, w, h, '#3a0a6a'); ctx.globalAlpha = 1; }
  if (g.flash > 0) { const k = g.flash / (g.flashMax || CFG.COUNTER_FLASH); ctx.globalAlpha = k >= 1 ? 0.85 : 0.4 * k * k; box(ctx, 0, 0, VW, VH, '#ffffff'); ctx.globalAlpha = 1; }   // one white frame, then only a tint
  if (Cam.bars > 0.02) { const h = Math.round(26 * Cam.bars); box(ctx, 0, 0, VW, h, '#07050c'); box(ctx, 0, VH - h, VW, h, '#07050c'); }
  if (g.superFreeze > 0) drawCutIn(ctx, g);
  if (g.execution && g.execution.f > EXEC_GRAB + EXEC_FLURRY) drawShout(ctx, 'FINISH', VW / 2, 60, { align: 'center', metal: 'blood', scale: 1 + (g.frame % 6 < 3 ? 0.08 : 0) });
}

function render(ctx, g, alpha) {
  g.renderAlpha = alpha == null ? 1 : alpha;
  ctx.save();
  if (g.shake > 0) { const s = g.shake / 2 * SETTINGS.get('screenShake'); ctx.translate(Math.round(rnd(-1, 1) * s + (g.shakeDir || 0) * s), Math.round(rnd(-1, 1) * s)); }

  if (g.koFreeze > 0) {   // the freeze-frame: black room, white bodies, one red burst
    box(ctx, -40, -40, VW + 80, VH + 80, '#0a0408'); const l = g.fighters.find(f => f.hp <= 0) || g.fighters[0], [x, y] = bodyAt(l, g);
    speedLines(ctx, x, y - 45, 0, '#5a0a12'); star(ctx, x, y - 45, 120, 16, 0.2, '#a5141a'); star(ctx, x, y - 45, 84, 16, 0.2, '#f03a2a');
    for (const f of g.fighters) drawFighter(ctx, f, g, '#ffffff'); ctx.restore(); return;
  }

  drawStage(ctx, g); if (stainCv) ctx.drawImage(stainCv, 0, 0, VW, VH);
  for (const f of g.fighters) if (f.state === 'superstart' && f.superKind === 'cannon' && !(g.superFreeze > 0)) drawMech(ctx, f, 1);
  const [a, b] = g.fighters, flat = f => f.state === 'fallheavy' || f.state === 'downed', order = flat(a) !== flat(b) ? (flat(a) ? [b, a] : [a, b]) : a.move && !b.move ? [b, a] : [a, b];   // whoever lies on the floor lies in front
  for (const f of order) drawShadow(ctx, f, g);
  for (const p of Projectiles) if (p.kind === 'firepool') drawProjectile(ctx, p);
  for (const f of order) drawTrail(ctx, f, g);
  drawScenery(ctx, true);
  for (const f of order) { drawOrbs(ctx, f, g, false); drawFighter(ctx, f, g); drawOrbs(ctx, f, g, true); }
  for (const f of order) drawArc(ctx, f, g);
  for (const h of Heads) { const q = ATLAS[h.id].head; if (!ready(h.id)) continue; ctx.save(); ctx.translate(D(h.x), D(h.y) - 3); ctx.scale(h.flip ? -1 : 1, 1); ctx.rotate(h.rot); ctx.drawImage(IMG[h.id].img, q[0], q[1], q[2], q[3], -(q[2] >> 1), -(q[3] >> 1), q[2], q[3]); box(ctx, -3, (q[3] >> 1) - 2, 5, 3, '#a5141a'); ctx.restore(); }
  drawShells(ctx);
  // a big-moment dim: the bodies stay lit and the explosion punches through it
  const lit = (k, l) => { dim(ctx, k); for (const f of l) { drawFighter(ctx, f, g); drawArc(ctx, f, g); } };
  if (g.impactFade > 0 && !g.execution) lit(Math.min(1, g.impactFade / 10) * 0.65, order);
  if (g.execution) lit(0.7, [g.execution.vic, g.execution.att]);
  if (g.counter) lit(0.5, [g.counter.vic, g.counter.att]);
  if (!g.cine && g._dimAt !== g.frame) { const s = g.fighters.find(f => f.state === 'superstart' && f.f > 2), to = s && !(g.superFreeze > 0) ? ROOM[s.superKind] || 0 : 0; g._dim = (g._dim || 0) + (to - (g._dim || 0)) * 0.12; g._dimAt = g.frame; }
  if (!g.cine && g._dim > 0.02) { dim(ctx, g._dim); drawScenery(ctx, true); lit(0, order); }   // the lights go down for a super and come back up slowly after it
  if (g.cine) { const c = g.cine; dim(ctx, g._dim = c.dark != null ? c.dark : c.kind === 'groundpound' ? 0.35 : 0.55); if (c.back) c.back(ctx, g.frame); drawScenery(ctx, true); for (const f of [c.vic, c.att]) drawShadow(ctx, f, g); lit(0, [c.vic, c.att]); }
  for (const p of Projectiles) if (p.kind !== 'firepool') drawProjectile(ctx, p);
  for (const f of g.fighters) if (g.superFreeze <= 0 && f.state === 'superstart' && f.superKind === 'beam') {
    const k = f.f - CFG.BEAM_CHARGE, o = g.fighters[f === a ? 1 : 0], in_ = k >= 0 && k < CFG.BEAM_ACTIVE; dim(ctx, in_ ? 0.6 : k < 0 ? Math.min(0.6, f.f * 0.03) : Math.max(0, 0.6 - (k - CFG.BEAM_ACTIVE) * 0.05)); drawFighter(ctx, o, g); drawBeam(ctx, f, f.f);
    if (in_ && (o.x - f.x) * f.facing > 40 && o.inHitState()) { drawFighter(ctx, o, g, g.frame % 4 < 2 ? '#0d2a66' : '#123a8a'); }   // a shadow inside the light
    if (in_ && k < CFG.BEAM_ACTIVE - 3) for (const [dx, dy] of [[f.facing, 0], [f.facing, -1], [0, -1]]) { ctx.save(); ctx.translate(dx, dy); drawFighter(ctx, f, g, g.frame % 4 < 2 ? '#8fe4ff' : '#ffffff'); ctx.restore(); }   // lit from the front
    drawFighter(ctx, f, g);
  }
  drawScenery(ctx, false); for (const f of g.fighters) if (g.superFreeze <= 0 && f.state === 'superstart' && f.superKind === 'climax') drawMuzzle(ctx, f, g);
  drawParticles(ctx); drawSlashes(ctx); drawBursts(ctx); drawShockwaves(ctx); drawFloatTexts(ctx);
  if (g.sil && g.hitstop > 0) { box(ctx, -40, -40, VW + 80, VH + 80, g.sil); const c = g.cine || {}, v = c.vic || g.silOn || b, [x, y] = bodyAt(v, g); speedLines(ctx, x, y - 50, g.hitstop, '#ffffff'); star(ctx, x, y - 50, 60 + g.hitstop * 3, 14, 0.3, '#ffffff'); for (const f of c.vic ? [c.vic, c.att] : [b, a]) drawFighter(ctx, f, g, '#0a0408'); }   // the last blow, in two colours
  if (g.superFreeze > 0) drawSuperFreeze(ctx, g);
  if (g.debug) drawDebugBoxes(ctx, g);
  ctx.restore();
}
