// ─────────────────────────────────────────────────────────────
// SUPERS that have to connect, and the sequences they open.
//
// STRIKE: a super that needs contact swings first. CFG.STRIKE_AT ticks of wind-up, then a real swing that is live for CFG.STRIKE_LIVE
// ticks and reaches exactly as far as its action line is drawn (render.js drawStrike). It cannot be blocked, only stepped or jumped out of; a miss leaves them open.
// A hit starts a cinematic (main.js runCine). In here one says what both bodies show with show(), and what the room does with addFx().
// ─────────────────────────────────────────────────────────────
// reach and lunge in world units; t = the clip's drawings [first, last of the wind-up, the hit, end of the recovery]; y, w = where the line runs and how thick (dots)
const STRIKE = {
  combo:     { reach: 146, lunge: 60,  clip: 'katana',    t: [1, 3.99, 4, 6.9], arc: 'sweep', col: '#ff3a1e', col2: '#ffb03a', w: 15, y: -58, sfx: 'whoosh_heavy', start: (a, v, g) => startSuperCombo(a, v, g) },
  tango:     { reach: 154, lunge: 70,  clip: 'witch',     t: [3, 3.4, 4, 4.99], arc: 'lance', col: '#a65cff', col2: '#e0b8ff', w: 11, y: -60, sfx: 'stab_heavy', start: (a, v, g) => startTango(a, v, g) },
  judgment:  { reach: 198, lunge: 20,  clip: 'judgment',  t: [1, 3.99, 4, 5.99], arc: 'sweep', col: '#ffc22e', col2: '#fff0b0', w: 16, y: -56, sfx: 'staff_air_cut', start: (a, v, g) => startJudgment(a, v, g) },
  hundred:   { reach: 118, lunge: 130, clip: 'hundred',   t: [1, 3.99, 4, 4.99], arc: 'lance', col: '#ff5a2a', col2: '#ffc22e', w: 12, y: -72, sfx: 'whoosh_heavy', start: (a, v, g) => startHundred(a, v, g) },
  massacre:  { reach: 176, lunge: 110, clip: 'massacre',  t: [1, 3.99, 4, 5.99], arc: 'sweep', col: '#ff8a1e', col2: '#ffd24a', w: 15, y: -52, sfx: 'whoosh_heavy', call: 'chainsaw_start', armor: true, start: (a, v, g) => startMassacre(a, v, g) },
  graveyard: { reach: 118, lunge: 80,  clip: 'graveyard', t: [1, 3.99, 4, 4.99], arc: 'grab',  col: '#9fe05a', col2: '#e0ffb0', w: 8,  y: -54, sfx: 'whoosh_heavy', start: (a, v, g) => startGraveyard(a, v, g) },
};
const SAFE_STATES = new Set(['downed', 'fallheavy', 'getup']);   // nobody is dug up off the floor by one of these

function strikeSuper(f, opp, game) {
  const S = STRIKE[f.superKind], t = f.f - CFG.STRIKE_AT, d = f.facing;
  if (S.armor && t <= CFG.STRIKE_LIVE) f.invuln = Math.max(f.invuln, 2);
  if (t > -6 && t <= 0) {   // the step in, never through them
    const room = opp.isAirborne() ? Infinity : (opp.x - f.x) * d - 62;
    f.x = cineClampX(f.x + d * Math.max(0, Math.min(S.lunge / 6, room))); if (t === -5) spawnDust(f.x, CFG.FLOOR_Y, 6);
  }
  if (S.call && f.f === 1) playSfx(S.call, { x: f.x });
  if (t === 0) { playSfx(S.sfx, { x: f.x }); game.shake = Math.max(game.shake, CFG.SHAKE_LIGHT); }
  if (t >= 0 && t < CFG.STRIKE_LIVE && opp.hp > 0 && opp.invuln <= 0 && !SAFE_STATES.has(opp.state)) {
    const box = { x: d > 0 ? f.x : f.x - S.reach, y: CFG.FLOOR_Y - 140, w: S.reach, h: 110 };
    if (rectsOverlap(box, opp.hurtbox())) return S.start(f, opp, game);
  }
  if (t >= CFG.STRIKE_LIVE + CFG.SUPER_RECOVERY) f.setState('idle');
}

// ── what the room does while it happens: draw(ctx, k) with k = 0..1 of its life. under = beneath the bodies ──
const Scenery = [];
function addFx(life, draw, under) { Scenery.push({ life, maxLife: life, draw, under: !!under }); if (Scenery.length > 60) Scenery.shift(); }
function drawScenery(ctx, under) { for (const s of Scenery) if (s.under === under) { s.draw(ctx, 1 - s.life / s.maxLife); ctx.globalAlpha = 1; } }
const swing = k => k < 0.12 ? k / 0.12 : (1 - (k - 0.12) / 0.88) ** 0.7;   // there at once, gone slowly
// a column of light from the sky to height y
function pillar(x, w, life, col, y, under) {
  const base = y == null ? CFG.FLOOR_Y : y;
  addFx(life, (ctx, k) => {
    const X = D(x), Y = D(base), W = Math.max(1, w * swing(k)); ctx.globalAlpha = 0.3; box(ctx, X - W, 0, W * 2, Y, col); ctx.globalAlpha = 0.9; box(ctx, X - W * 0.6, 0, W * 1.2, Y, col); ctx.globalAlpha = 1; box(ctx, X - W * 0.34, 0, W * 0.68, Y, '#ffffff');
    for (let i = 0; i < W / 2; i++) { const q = (hash(i) - 0.5) * 2.6 * W, l = 20 + hash(i + 5) * 60, yy = Y - (k * (300 + hash(i + 9) * 400) + hash(i + 3) * 300) % Y; box(ctx, X + q, yy - l, 1, l, i % 3 ? '#ffffff' : col); }
    if (y == null) for (let i = 0; i < 2; i++) ring(ctx, X, Y, W * (1.2 + i * 0.7 + k), 3 + W * 0.12 + i * 3, 2, i ? col : '#ffffff');
  }, under);
}
function crater(x, r, life) {
  addFx(life, (ctx, k) => {
    const X = D(x), e = Math.min(1, k * 14); ctx.globalAlpha = k > 0.75 ? (1 - k) * 4 : 1; disc(ctx, X, FLOOR + 3, r * e, '#0a0709', 0.17); disc(ctx, X, FLOOR + 3, r * 0.6 * e, '#1c1512', 0.15);
    for (let i = 0; i < 13; i++) { const a = i / 13 * 6.283 + hash(i) * 0.3, l0 = r * 0.7 * e, l1 = r * (1.1 + hash(i + 4) * 0.8) * e, m = (l0 + l1) / 2, j = (hash(i + 8) - 0.5) * 0.25; dotLine(ctx, X + Math.cos(a) * l0, FLOOR + 3 + Math.sin(a) * l0 * 0.17, X + Math.cos(a + j) * m, FLOOR + 3 + Math.sin(a + j) * m * 0.17, 2, 1, '#0a0709'); dotLine(ctx, X + Math.cos(a + j) * m, FLOOR + 3 + Math.sin(a + j) * m * 0.17, X + Math.cos(a) * l1, FLOOR + 3 + Math.sin(a) * l1 * 0.17, 1, 1, '#0a0709'); }
  }, true);
}
const punchLine = (x0, y0, x1, y1, w, col) => addFx(6, (ctx, k) => lance(ctx, D(x0), D(y0), D(x1), D(y1), w * (1 - k * 0.8), col, 1 - k));
const cutLine = (x, y, d, rx, ry, a0, a1, w, col) => addFx(9, (ctx, k) => swoosh(ctx, D(x), D(y), d, rx, ry, a0, a0 + (a1 - a0) * Math.min(1, 0.4 + k * 3), w * (1 - k), col, 1 - k * k));
function ghost(f, col) { const p = f._pose, x = f.x, y = f.y, d = f.facing; if (p) addFx(9, (ctx, k) => { ctx.globalAlpha = 0.55 * (1 - k); drawClip(ctx, f.charType, p, D(x), Math.min(D(y), FLOOR), d, { tint: col }); }, true); }   // where they were a moment ago
// what flies past behind the bodies: ex.back = one of these
const rushSide = (d, col) => (ctx, t) => { for (let i = 0; i < 40; i++) { const l = 60 + hash(i) * 150, x = ((hash(i + 3) * 900 - d * t * (22 + hash(i + 7) * 16)) % 900 + 900) % 900 - 160; box(ctx, x, 30 + hash(i + 11) * 280, l, 1 + (i % 4 === 0), i % 3 ? col : '#ffffff'); } };
const rushUp = (d, col) => (ctx, t) => { for (let i = 0; i < 56; i++) { const l = 40 + hash(i) * 110, y = ((hash(i + 3) * 560 - d * t * (20 + hash(i + 7) * 16)) % 560 + 560) % 560 - 100; box(ctx, hash(i + 11) * VW, y, 1 + (i % 5 === 0), l, i % 3 ? col : '#ffffff'); } };
const rushIn = (f, col) => (ctx, t) => speedLines(ctx, D(f.x), D(f.y) - 50, t, col);

// ── what the bodies do ──
// clip and drawing for as long as the sequence runs, or `keep` frames past its end. glide: [to, ticks, wait] = the drawing moves on by itself; stop: ticks after which the rules pose them again
function show(f, ex, clip, t, o) { f.cp = Object.assign({ clip, t, ex, at: game.frame }, o); if (o && o.keep) f.cp.till = game.frame + o.keep; }
const flurryClip = (f, n) => { const F = FLURRY[f.charType], l = f.y < CFG.FLOOR_Y - 20 ? F.air : F[f.comboStrike] || F.punch; return l[n % l.length]; };   // which strike a teleport flurry shows on its nth hit
// put them where the painted tip of that strike touches the victim: side = which side, up = from the air
function placeStrike(att, vic, side, up, n) {
  att.y = up ? CFG.FLOOR_Y - 60 : CFG.FLOOR_Y; const c = flurryClip(att, n), u = 2 / CFG.LENS, q = ATLAS[att.charType] && ATLAS[att.charType].tips[c], reach = q ? q[0] * u : 90;
  att.x = cineClampX(vic.x + side * Math.max(44, reach - 5)); att.facing = Math.sign(vic.x - att.x) || att.facing;
  if (up && q) att.y = Math.max(CFG.FLOOR_Y - 120, Math.min(CFG.FLOOR_Y - 24, CFG.FLOOR_Y - 118 - q[1] * u));
}
const TO = (n, a, b, from, to) => from + (to - from) * Math.max(0, Math.min(1, (n - a) / Math.max(1, b - a)));   // from..to while n runs a..b
const lookAt = (game, who, z, ticks) => { game.lens = { on: who, z, until: game.frame + ticks }; };   // camera.js: stay on someone after the sequence let go
// how far a drawing reaches in front of the feet, in world units: they stand where the painted fist or blade really touches
const front = (f, clip, t) => { const c = ATLAS[f.charType] && ATLAS[f.charType].clips[clip]; if (!c) return 90; const [, , , w, , ax] = frameAt(c, t); return (w - ax) * 2 / CFG.LENS; };
const pinX = (x, m) => Math.max(CFG.WALL_L + m, Math.min(CFG.WALL_R - m, x));
function openCine(kind, att, vic, game, data) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  startCine(kind, att, vic, game, Object.assign({ d: att.facing, last: -99, i: -1 }, data));
  att.setState('supercombo'); vic.setState('executed'); vic.y = Math.min(vic.y, CFG.FLOOR_Y);
  const S = STRIKE[att.superKind]; if (S) { show(att, game.cine, S.clip, S.t[2] + 0.3); const X = att.x, Y = att.y, d = att.facing; addFx(15, (ctx, k) => strikeArc(ctx, S, D(X), D(Y), d, 1 + k * 13)); }   // the blow is seen to land, light and all
  show(vic, game.cine, 'hit', 1.6, { stop: game.frame + 14 });
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, CFG.CINE_CONTACT); game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x - att.facing * 14, CFG.FLOOR_Y - 100, 'hit', 2); playSfx('letterbox_snap'); hitAs(att, 'hit_heavy');
  return game.cine;
}
// one hit inside a sequence; it never kills before the last one
function tap(ex, game, dmg, stop, sfx, y) {
  const { att, vic, data } = ex; vic.hp = Math.max(1, vic.hp - dmg); vic.hitFlash = CFG.HIT_FLASH; game.hitstop = Math.max(game.hitstop, stop); data.last = ex.f;
  spawnSpark(vic.x - att.facing * 10, y == null ? vic.y - 95 + rnd(-24, 24) : y, 'hit', 0); if (sfx) hitAs(att, sfx, { x: vic.x });
}
// the blow it was all for: a frozen beat as black figures on one colour, then slow motion. The victim is free from here on; `after` ticks later so is everyone else
function finalBlow(ex, game, dmg, o) {
  const { att, vic, data } = ex; vic.hp = Math.max(0, vic.hp - dmg); vic.hitFlash = CFG.HIT_FLASH;
  game.hitstop = o.freeze; game.slowmo = Math.max(game.slowmo, o.slow); game.sil = o.sil; game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 8); ex.back = null;
  spawnSpark(vic.x, o.y == null ? vic.y - 90 : o.y, 'hit', 2); if (o.sfx) playSfx(o.sfx, { x: vic.x }); duckMusic(0.35, 500);
  game.silOn = vic; data.free = ex.f; data.spiked = true; data.after = o.after || 26; const p = o.pose || (vic.y < CFG.FLOOR_Y - 20 ? ['juggle', 3.4] : ['hit', 1.8]); show(vic, ex, p[0], p[1], { stop: game.frame + o.freeze, dy: p[2] || 0 });   // the frozen beat shows it landing, not a body already on its way
}
// the same beat for a super that hits without taking hold of anyone
function bigHit(game, on, col, stop, slow, pose) { if (pose) show(on, null, pose[0], pose[1], { stop: game.frame + stop, till: game.frame + stop, force: true, dy: pose[2] || 0 }); game.hitstop = Math.max(game.hitstop, stop); game.sil = col; game.silOn = on; game.slowmo = Math.max(game.slowmo, slow); game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY); if (slow) lookAt(game, on, Math.abs(game.fighters[0].x - game.fighters[1].x) > 260 ? 2 : 3, stop + slow + 6); }
// a second pair of fists, and a third: where his arms were a moment ago
function manyArms(f, i, col) { const x = D(f.x), y = D(f.y), d = f.facing, t = i % 2 ? 4 : 6, ox = rnd(-3, 7), oy = rnd(-13, 9); addFx(6, (ctx, k) => { ctx.globalAlpha = 0.6 * (1 - k); drawClip(ctx, f.charType, { clip: 'rage', t }, x + d * ox, y + oy, d, { tint: col }); }, true); }
// the mech goes back up the way it came
function mechLeaves(f) { const m = { x: f.x, facing: f.facing, f: 999 }; addFx(46, (ctx, k) => { const X = D(m.x - m.facing * MECH_BACK), up = Math.round(k * k * 330); for (const s of [-1, 1]) for (let i = 0; i < 3; i++) box(ctx, X + s * 22 - 5 + i * 2, FLOOR - up, 10 - i * 4, 26 + rnd(0, 26) - i * 7, ['#d8401a', '#ff8a1e', '#fff3b0'][i]); drawMech(ctx, m, 1 - k); }, true); playSfx('fly_takeoff', { vol: 0.6 }); }
// true once the final blow has landed: the victim obeys the ordinary rules again, the attacker holds the pose, then it is over
function letGo(ex, game) {
  const { att, vic, data } = ex; if (data.free == null) return false;
  vic.update(att, game);
  if (ex.f - data.free >= data.after || vic.hp <= 0) {
    if (vic.hp <= 0) vic.noTech = true; if (att.cp) att.cp.till = game.frame + 26; att.y = CFG.FLOOR_Y; lookAt(game, vic, 2, 1);
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle'); game.cine = null;
  }
  return true;
}
const beat = (list, n) => { let i = -1; while (i + 1 < list.length && n >= list[i + 1]) i++; return i; };   // which of the listed ticks was the last one

// ── XAMORA: JUDGMENT. Up into the sky, six blows from both sides, then the staff comes down on them with the light behind it ──
const JUDGE = [19, 34, 47, 58, 67, 74];
function startJudgment(att, vic, game) { openCine('judgment', att, vic, game, { x0: vic.x, x: pinX(vic.x, 130), side: 1 }); pushFeed('JUDGMENT!!', att.color); }
function runJudgment(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = CFG.FLOOR_Y, TOP = F - 205; if (letGo(ex, game)) return;
  if (n <= 18) {
    show(att, ex, 'judgment', TO(n, 0, 14, 4, 5.6)); const k = 1 - (1 - n / 18) ** 2; vic.x = TO(k, 0, 1, data.x0, data.x); vic.y = F + (TOP - F) * k;
    show(vic, ex, 'juggle', 1 + Math.min(0.99, n / 10), { rot: -n * 0.1 }); ex.back = rushUp(-1, '#c88a1e'); ex.cam = { z: 3, on: 'vic', dy: 24, k: 0.3 };
    if (n === 1) { game.shake = CFG.SHAKE_HEAVY; pillar(data.x0, 9, 16, '#ffc22e'); }
    if (n < 14) return;
  }
  if (n < 84) {
    const i = beat(JUDGE, n), next = JUDGE[i + 1], coming = next != null && next - n <= 5, j = coming ? i + 1 : Math.max(0, i), s = j % 2 ? 1 : -1, clip = ['airstaff', 'glidepoke', 'meteorstaff'][j % 3], side = s * d;
    if (data.i !== j) { ghost(att, '#ffd24a'); data.i = j; }
    att.x = data.x + side * (front(att, clip, 3) - (clip === 'meteorstaff' ? -14 : 14)); att.y = TOP + [0, -34, 18, -20, 26, -40][j]; att.facing = -side; ex.back = null;
    show(att, ex, clip, coming ? 3 - Math.max(1, next - n) * 0.36 : 3 + Math.min(1.9, (n - JUDGE[j]) * 0.22));
    if (n === JUDGE[i]) {
      tap(ex, game, CFG.JUDGMENT_BLOW, 3 + (i > 3), 'staff_air_cut', vic.y - 80); playSfx(i % 2 ? 'hit_heavy2' : 'hit_med'); pillar(data.x + rnd(-10, 10), 7 + i * 1.5, 12, '#ffc22e'); game.shake = Math.max(game.shake, 5 + i);
      cutLine(att.x, att.y - 90, att.facing, D(front(att, clip, 3)), 46, i % 2 ? 1.2 : -2.2, i % 2 ? -1 : 0.5, 9, '#ffc22e');
    }
    if (i >= 0) show(vic, ex, 'juggle', 1 + (i % 3) * 2 + Math.min(0.99, (n - JUDGE[i]) * 0.14)); vic.x = data.x + (i >= 0 ? (i % 2 ? -d : d) * 14 * Math.max(0, 1 - (n - JUDGE[i]) / 6) : 0); vic.y = TOP + Math.sin(n * 0.2) * 5; ex.cam = { z: 3, on: 'vic', k: 0.12 }; return;
  }
  if (n < 97) {   // above them, wings folding, nothing moving but her
    if (n === 84) { ghost(att, '#ffd24a'); att.facing = d; } att.x = data.x - d * 60; att.y = TOP - 95 + Math.sin(TO(n, 84, 97, 0, 3.14)) * -14; show(att, ex, 'meteorstaff', TO(n, 84, 96, 1, 2.4)); show(vic, ex, 'juggle', 7); ex.cam = { z: 3, on: 'att', dy: 20 }; ex.dark = 0.8; return;
  }
  const k = Math.min(1, ((n - 96) / 12) ** 2); ex.back = rushUp(1, '#c88a1e'); vic.x = data.x; vic.y = TOP + (F - TOP) * k; att.x = data.x - d * (front(att, 'judgment', 6) - 30); att.y = vic.y - 70 * (1 - k); show(att, ex, 'judgment', 6); show(vic, ex, 'fall', 3); ex.cam = { z: 3, on: 'vic', k: 0.6 };
  if (n < 108) return;
  att.y = vic.y = F; att.x = data.x - d * 85; show(att, ex, 'judgment', 7); ex.cam = { z: 3, on: 'mid', k: 0.5 }; ex.dark = null;
  finalBlow(ex, game, CFG.JUDGMENT_FINISH, { freeze: 10, slow: 24, sil: '#ffc22e', sfx: 'judgment_column', y: F - 20, after: 30, pose: ['fall', 5.4] });
  pillar(data.x, 58, 44, '#ffc22e', null, true); crater(data.x, 58, 130); spawnGroundShockwave(data.x, F - 8, '#ffd24a'); spawnRumble(data.x, F - 20, 1); spawnRumble(data.x, F - 20, -1); spawnDust(data.x, F, 14);
  vic.setLaunched(d * 2, -12, true); vic.noTech = true; pushFeed('ASCENDED!!', att.color);
}

// ── GIIIOOO: HUNDRED HANDS. Twenty-four punches on one spot, faster and faster, then half a second of nothing, then one more ──
const HANDS = [7, 15, 23, 31, 39, 47, 54, 61, 67, 73, 79, 84, 89, 94, 98, 102, 106, 109, 112, 115, 118, 120, 122, 124], LAST_HAND = 154;
function startHundred(att, vic, game) { openCine('hundred', att, vic, game, { x: vic.x, ax: att.x }); pushFeed('HUNDRED HANDS!!', att.color); }
function runHundred(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = CFG.FLOOR_Y; if (letGo(ex, game)) return;
  vic.x = data.x; vic.y = F; const stand = data.x - d * (front(att, 'rage', 4) - 12); att.x = TO(n, 0, 6, data.ax, stand); att.y = F;
  const i = beat(HANDS, n);
  if (n <= 125) {
    const since = i < 0 ? n : n - HANDS[i], arm = i % 2 ? 6 : 4;
    show(att, ex, i < 0 ? 'hundred' : 'rage', i < 0 ? 4 : since < (i < 12 ? 4 : 2) ? arm : 5, { dx: since < 3 ? 3 : 0 }); show(vic, ex, 'hit', (i % 2 ? 4 : 1) + Math.min(1.4, 0.6 + since * 0.3), { dx: -Math.max(0, 5 - since) });
    if (i >= 0 && n === HANDS[i]) {
      const y = [128, 96, 136, 82, 118, 104][i % 6]; tap(ex, game, CFG.HUNDRED_DMG, i < 12 ? 2 : i === 23 ? 6 : 0, 'hundred_hands_slap', F - y); if (i > 4) for (let q = 0; q < (i > 14 ? 3 : 1); q++) manyArms(att, i + q, i % 2 ? '#ff5a2a' : '#ffc22e'); punchLine(att.x - d * 10, F - y + 8, vic.x + d * 22, F - y, 8 + i * 0.3, i % 2 ? '#ff5a2a' : '#ffc22e'); if (i === 23) game.shake = 12;
      if (i > 11 && i % 2) spawnBlood(vic.x, F - 120, d, 2, 0);
    }
    ex.back = i > 5 ? rushSide(d, i > 11 ? '#a52a14' : '#5a1a14') : null; ex.cam = { z: i >= 17 ? 4 : 3, on: 'mid', dy: i >= 17 ? -14 : 0, k: 0.1 }; return;
  }
  const w = n - 125; ex.back = null; ex.dark = 0.86; show(vic, ex, 'dazed', sway(w, 34, 1, 1.99), { dx: Math.round(Math.sin(w * 0.35) * 2) }); att.x = stand - d * TO(n, 126, 140, 0, 44);   // out on their feet, and he takes a step back for it
  show(att, ex, 'hundred', w < 5 ? 5 : TO(n, 132, LAST_HAND - 5, 5, 6), { dx: -TO(n, 126, 146, 0, 10) + (w > 20 ? w % 2 : 0) }); ex.cam = { z: 3, on: 'att', dx: 30, k: 0.14 };
  if (n === 127) playSfx('whoosh_heavy'); if (n % 3 === 0 && w > 8) particle({ x: att.x - d * 40 + rnd(-50, 50), y: F - 130 + rnd(-50, 50), vx: 0, vy: -1.5, life: 12, color: pickOne(FIRE), kind: 'streak' });
  if (n < LAST_HAND) return;
  att.x = data.x - d * (front(att, 'goverhand', 4) - 18); show(att, ex, 'goverhand', 4, { glide: [6.4, 24, 13] }); ex.dark = null; ex.cam = { z: 3, on: 'mid', cut: true };
  finalBlow(ex, game, CFG.HUNDRED_FINISH, { freeze: 11, slow: 18, sil: '#ff3a1e', sfx: 'lights_out_hook', y: F - 118, after: 34 }); punchLine(att.x - d * 60, F - 150, data.x + d * 40, F - 112, 18, '#ff5a2a'); spawnBlood(data.x, F - 125, d, 24);
  vic.receiveSideSpike(d, game); vic.cp.dy = D(F - vic.y); pushFeed('LIGHTS OUT!!', att.color);
}

// ── BLACKWILL: CHAINSAW MASSACRE. In at the belly, all the way to the wall, eight bites, and out through the top ──
const BITES = [7, 21, 33, 43, 51, 57, 62, 66];
function startMassacre(att, vic, game) { openCine('massacre', att, vic, game, { at: null, ax: att.x }); pushFeed('CHAINSAW MASSACRE!!', att.color); }
function runMassacre(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = CFG.FLOOR_Y, gap = front(att, 'massacre', 5) - 4; if (letGo(ex, game)) return;
  vic.y = F; const wall = d > 0 ? CFG.WALL_R - 34 : CFG.WALL_L + 34; holdSfx('chainsaw_loop', { x: att.x, vol: 0.6 });
  const spray = k => { for (let i = 0; i < k; i++) particle({ x: vic.x - d * 6, y: F - rnd(82, 100), vx: -d * rnd(3, 12), vy: rnd(-10, 2), life: rnd(8, 18), color: pickOne(FIRE), kind: 'streak', grav: 0.4 }); spawnBlood(vic.x, F - 90, rnd(-1, 1) > 0 ? d : -d, 1, 0); };
  if (data.at == null) {
    vic.x += d * Math.min(27, 9 + n * 2.2); att.x = n < 6 ? TO(n, 0, 6, data.ax, vic.x - d * gap) : vic.x - d * gap; ex.back = rushSide(d, '#a5581e'); ex.cam = { z: 3, on: 'mid', dx: 26, k: 0.4 }; if (n % 2) { spray(2); spawnDust(att.x, F, 2); }
    show(att, ex, 'massacre', 5, { dy: n % 6 < 3 ? -2 : 0, dx: n % 2 }); show(vic, ex, 'hit', 5.4, { dx: n % 2 ? 2 : -1, dy: -3 });
    if ((wall - vic.x) * d > 0) return;
    vic.x = wall; data.at = n; ex.back = null; game.shake = 16; game.shakeDir = -d * 1.2; game.hitstop = 6; spawnRumble(wall, F - 80, -d); spawnRumble(wall, F - 80, -d); playSfx('wall_splat', { x: wall });
  }
  const m = n - data.at, i = beat(BITES, m); att.x = wall - d * gap; ex.cam = { z: m > 40 && m < 70 ? 4 : 3, on: 'mid', dx: m > 40 && m < 70 ? 14 : 0, dy: m < 70 ? -6 : -20, k: 0.14 };
  if (m <= 69) {
    const since = i < 0 ? 9 : m - BITES[i]; show(att, ex, 'massacre', since < 3 ? 6 : 5 + 0.4 * (m % 2), { dx: since < 3 ? 6 : m % 2 }); show(vic, ex, 'hit', since < 4 ? 5 : 5.5, { dx: since < 4 ? -4 + since : m % 2, dy: since < 3 ? -3 : 0 }); if (m % 2) spray(1);
    if (i >= 0 && m === BITES[i]) { tap(ex, game, CFG.MASSACRE_BITE, 2, 'saw_bite', F - 90); spray(9); spawnBlood(vic.x, F - 92, -d, 9); game.shake = Math.max(game.shake, 6 + i); if (i % 2) spawnStain(wall + d * 4, F - rnd(70, 170), true); } return;
  }
  ex.dark = 0.85; att.x = wall - d * TO(m, 70, 79, gap, Math.max(gap, front(att, 'massacre', 7) + 26)); show(att, ex, 'massacre', 6, { dy: TO(m, 70, 78, 0, 5) }); show(vic, ex, 'hit', 5); if (m < 80) return;
  show(att, ex, 'massacre', 7); ex.dark = null; stopSfx('chainsaw_loop', 0.05);
  finalBlow(ex, game, CFG.MASSACRE_FINISH, { freeze: 10, slow: 26, sil: '#ff8a1e', sfx: 'hit_heavy2', y: F - 120, after: 34 }); playSfx('chainsaw_rip'); cutLine(att.x, F - 110, d, 78, 92, 1.3, -1.45, 17, '#ff8a1e'); spawnBlood(vic.x, F - 120, -d, 40); spawnBlood(vic.x, F - 130, 0, 24);
  vic.x = wall - d * 6; att.x = wall - d * Math.max(gap, front(att, 'massacre', 7) + 26); vic.setLaunched(-d * 0.6, -19, true); vic.noTech = true; pushFeed('RIPPED!!', att.color); ex.cam = { z: 2, on: 'mid', k: 0.12 };
}

// ── BLACKWILL: GRAVEYARD DROP. Upside down over his head, out through the roof, nothing but a shadow, and back ──
function startGraveyard(att, vic, game) { openCine('graveyard', att, vic, game, { x: vic.x, ax: att.x }); playSfx('throw_grab'); pushFeed('GRAVEYARD DROP!!', att.color); }
function runGraveyard(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = CFG.FLOOR_Y, X = pinX(data.ax, 110); if (letGo(ex, game)) return;
  const carry = (y, t) => { att.y = y; vic.x = att.x + d * 24; vic.y = y - 62; show(vic, ex, 'tossed', 4.2); show(att, ex, 'graveyard', t); };   // the painted arms are locked round their waist
  if (n <= 28) {
    att.x = TO(n, 4, 22, data.ax, X); if (n < 6) { show(att, ex, 'graveyard', 4); vic.x = data.x; vic.y = F; show(vic, ex, 'hit', 5); } else { carry(F, 5); const k = TO(n, 6, 20, 0, 1), e = k * k * (3 - 2 * k); vic.x = TO(e, 0, 1, data.x, att.x + d * 24); vic.y = F - 62 * e - Math.sin(e * 3.14) * 40; show(vic, ex, 'tossed', TO(e, 0, 1, 1, 4.2)); }
    if (n >= 22) att.cp.dy = vic.cp.dy = TO(n, 22, 25, 0, 5); ex.cam = { z: 3, on: 'mid', dy: -20, k: 0.14 }; if (n === 12) playSfx(vic.char.grunts[0], { vol: 0.6 }); return;
  }
  const up = n - 28;
  if (n <= 44) { if (up === 1) { playSfx('fly_takeoff'); game.shake = 14; spawnDust(att.x, F, 14); spawnGroundShockwave(att.x, F - 6, '#9fe05a'); } att.x = X; carry(F - up * 34 - up * up, 6); ex.back = rushUp(-1, '#4a6a2a'); ex.cam = { z: 2, on: 'att', k: 0.5 }; return; }
  ex.cam = { z: 2, cut: true, bars: 1 };
  if (n <= 74) {   // half a second of nothing
    att.x = X; carry(F - 1400, 6); ex.back = null; ex.dark = 0.5; if (n === 45) addFx(38, (ctx, k) => { const r = 8 + k * k * 58; ctx.globalAlpha = 0.25 + k * 0.3; disc(ctx, D(X), FLOOR + 2, r * 1.35, '#e0ffb0', 0.17); ctx.globalAlpha = 0.9; disc(ctx, D(X), FLOOR + 2, r, '#000000', 0.17); ctx.globalAlpha = 1; if (k > 0.3) ring(ctx, D(X), FLOOR + 2, r * 1.35, r * 0.23, 1, '#9fe05a'); for (let i = 0; i < 5; i++) if (hash(i + Math.floor(k * 30)) > 0.5) box(ctx, D(X) + (hash(i + 7) - 0.5) * r * 2, FLOOR - 6 - hash(i + k * 9) * 24, 1, 3, '#9fe05a'); }, false); return;
  }
  if (n === 75) playSfx('graveyard_fall', { x: X }); att.x = X; carry(F - 900 * (1 - (n - 74) / 9) ** 1, 6); ex.back = rushUp(1, '#4a6a2a'); ex.dark = 0.6; if (n < 83) return;
  stopSfx('graveyard_fall', 0.02); att.y = vic.y = F; vic.x = X + d * 58; show(att, ex, 'graveyard', 7); ex.dark = null; ex.cam = { z: 3, on: 'mid', dy: 6, k: 0.6 };
  finalBlow(ex, game, CFG.GRAVEYARD_DMG, { freeze: 12, slow: 26, sil: '#9fe05a', sfx: 'graveyard_crater', y: F - 10, after: 20, pose: ['tossed', 4.2, -8] }); crater(X + d * 40, 84, 170);
  for (const s of [-1, 1]) { spawnRumble(X + d * 40, F - 10, s); spawnRumble(X + d * 40, F - 30, s); } spawnBlast(X + d * 40, F - 10); spawnDust(X, F, 14); spawnDust(X + d * 80, F, 14); spawnGroundShockwave(X + d * 40, F - 6, '#e0ffb0'); game.shake = 24;
  vic.setState('fallheavy'); vic.noTech = true; pushFeed('BURIED!!', att.color);
}

// ── GIIIOOO: ROPE-A-DOPE. Come on then. If they do: under it, behind them, the liver, the chin ──
function ropeadope(f, opp, game) {
  const t = f.f; if (t <= CFG.ROPE_FRAMES) f.invuln = Math.max(f.invuln, 2); const m = opp.move;
  if (t <= CFG.ROPE_FRAMES && opp.hp > 0 && MOVE_STATES.has(opp.state) && m && opp.f >= m.startup - 2 && opp.f <= m.startup + (m.active || 0) + 4 && Math.abs(opp.x - f.x) < CFG.WITCH_RANGE) return startRope(f, opp, game);
  if (t >= CFG.ROPE_FRAMES + 12) f.setState('idle');
}
function startRope(att, vic, game) {
  const pose = vic._pose && { clip: vic._pose.clip, t: vic._pose.t }, ex = openCine('ropeadope', att, vic, game, { x: pinX(vic.x, 120), vx0: vic.x, ax: att.x, pose }); game.hitstop = 5; Bursts.length = 0; ex.lethal = false; show(att, ex, 'ropeadope', 2.6); if (pose) show(vic, ex, pose.clip, pose.t);
  playSfx('weave_slip'); pushFeed('ROPE-A-DOPE!!', att.color);
}
function runRope(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = CFG.FLOOR_Y; if (letGo(ex, game)) return; vic.y = F;
  const back = data.x + d * (front(att, 'ropeadope', 6) - 10), p = data.pose || { clip: 'hit', t: 1 };
  if (n <= 12) { const k = TO(n, 1, 11, 0, 1), e = k * k * (3 - 2 * k); vic.x = TO(k, 0, 1, data.vx0, data.x); att.x = TO(e, 0, 1, data.ax, back + d * 30); att.facing = n < 9 ? d : -d; if (n % 2) ghost(att, '#ff6a3a'); show(att, ex, 'ropeadope', n < 9 ? 3 : 5); show(vic, ex, p.clip, p.t); ex.cam = { z: 3, on: 'mid', k: 0.2 }; return; }
  vic.x = data.x; att.x = back; att.facing = -d;
  if (n <= 24) { att.x = back + d * TO(n, 20, 24, 30, 0); ex.dark = 0.9; ex.back = rushIn(vic, '#3a1410'); show(att, ex, 'ropeadope', 5, { dx: -TO(n, 13, 22, 0, 5) }); show(vic, ex, p.clip, p.t); ex.cam = { z: 4, on: 'vic', k: 0.3 }; if (n < 24) return; }
  if (n === 24) { tap(ex, game, CFG.ROPE_LIVER, 7, 'body_blow', F - 88); game.shake = 9; punchLine(back - d * 10, F - 80, data.x, F - 88, 12, '#ff6a3a'); }
  ex.back = null; vic.facing = d;   // folded the way they were going
  if (n < 47) { show(att, ex, 'ropeadope', n < 34 ? 6 : TO(n, 34, 46, 6, 7)); show(vic, ex, 'hit', n < 30 ? 5 : 5.5, { dx: 0, dy: Math.min(4, n - 24) }); ex.cam = { z: n < 36 ? 4 : 3, on: 'mid', k: 0.2 }; return; }
  att.x = data.x + d * (front(att, 'risinghook', 4) - 8); show(att, ex, 'risinghook', 4, { glide: [6.4, 22, 11] }); ex.dark = null; ex.cam = { z: 3, on: 'vic', dy: -20, k: 0.2 };
  finalBlow(ex, game, CFG.ROPE_UPPER, { freeze: 9, slow: 20, sil: '#ff3a1e', sfx: 'lights_out_hook', y: F - 140, after: 22 }); cutLine(att.x, F - 90, -d, 46, 74, 1.4, -1.4, 14, '#ff5a2a'); spawnBlood(vic.x, F - 140, d, 12);
  vic.setLaunched(d * 3, -18, true); pushFeed('OUT COLD!!', att.color);
}

// ── XAMORA: SERAPH. Six lights round her; every blow she throws sends one after them ──
const SERAPH_BURST = { anim: 'bullet', damage: 30, guard: 'mid', blockstun: 14, hitstun: 0, hitstop: CFG.HITSTOP_MED, kbx: 12, kind: 'magic', launcher: true, launchVy: -7, label: 'SERAPH' };
const SERAPH_ORB = { anim: 'bullet', damage: CFG.SERAPH_DMG, guard: 'mid', blockstun: 8, hitstun: 14, hitstop: 2, kbx: 1, kind: 'magic', noGroundHit: true, label: 'SERAPH ORB' };
function seraphStep(f, opp, game) {
  if (f.f === CFG.SUPER_STARTUP) {
    f.seraph = CFG.SERAPH_FRAMES; f.orbs = CFG.SERAPH_ORBS; playSfx('seraph_orbit'); game.flash = game.flashMax = 6; game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY); pillar(f.x, 40, 34, '#ffc22e', null, true); bigHit(game, f, '#ffc22e', 7, 0); spawnGroundShockwave(f.x, CFG.FLOOR_Y - 8, '#ffd24a'); spawnShockwave(f.x, CFG.FLOOR_Y - 90, f.facing, '#ffd24a');
    if (opp.hp > 0 && opp.invuln <= 0 && !SAFE_STATES.has(opp.state) && Math.abs(opp.x - f.x) < CFG.SERAPH_SHOVE) landAttack(f, opp, SERAPH_BURST, game, f.x, { x: opp.x, y: opp.y - 90 });
  }
  if (f.f >= CFG.SUPER_STARTUP + 16) f.setState('idle');
}
const orbAt = (f, i, t) => { const a = t * 0.06 + i / CFG.SERAPH_ORBS * 6.283; return [f.x + Math.cos(a) * 84, f.y - 96 + Math.sin(a) * 24 + Math.sin(a * 2 + t * 0.02) * 8, Math.sin(a)]; };
function fireOrb(f) {   // fighter.js startMove
  if (!(f.seraph > 0) || !(f.orbs > 0) || f._orbAt && f.seraph > f._orbAt - CFG.SERAPH_GAP) return;
  f.orbs--; f._orbAt = f.seraph; const [x, y] = orbAt(f, f.orbs, f.seraph);
  Projectiles.push({ x, y: y - 10, vx: f.facing * 6, vy: -4, grav: 0, w: 22, h: 22, owner: f, move: SERAPH_ORB, kind: 'magic', hue: 'orb', homing: 70, dead: false, age: 0 }); playSfx('beam_fire', { vol: 0.35, x });
}
function seraphTick(f) {   // every live tick
  if (!(f.seraph > 0)) return; f.seraph--; if (f.orbs < CFG.SERAPH_ORBS && f.seraph % CFG.SERAPH_REGROW === 0) f.orbs++; if (f.seraph === 0) { f.orbs = 0; f._orbAt = 0; }
}
function drawOrbs(ctx, f, g, front) {
  if (!(f.seraph > 0)) return; if (f.seraph < 90 && f.seraph % 8 < 3) return;
  for (let i = 0; i < f.orbs; i++) {
    const [x, y, z] = orbAt(f, i, f.seraph); if ((z > 0) !== front) continue; const X = D(x), Y = D(y), r = 5.5 + z * 1.5, ray = r + 4 + (g.frame + i * 3 >> 2) % 3;
    for (let k = 1; k < 7; k++) { const [a, b] = orbAt(f, i, f.seraph + k * 1.8); ctx.globalAlpha = 0.7 - k * 0.1; disc(ctx, D(a), D(b), r * (1 - k * 0.12), k < 3 ? '#ffc22e' : '#ff9d1e'); }
    ctx.globalAlpha = 0.25; disc(ctx, X, Y, r + 5, '#ffc22e'); ctx.globalAlpha = 1; disc(ctx, X, Y, r + 1, '#ff9d1e'); disc(ctx, X, Y, r, '#ffe98a'); disc(ctx, X, Y, r * 0.55, '#ffffff');
    box(ctx, X - ray, Y, ray * 2 + 1, 1, '#fff6d0'); box(ctx, X, Y - ray, 1, ray * 2 + 1, '#fff6d0');
  }
}

// ── ANDROMEDA: BULLET CLIMAX, by minigun. Where the painted gun points, and where its barrels end, while it hoses the room ──
const MINIGUN = [[0, 3, 0], [11, 3, 0], [15, 4, -0.85], [22, 4, -0.85], [25, 6, -0.12], [28, 5, 0.4], [35, 5, 0.4], [39, 6, 0], [46, 6, 0], [50, 5, 0.3], [54, 5, 0.3], [56, 6, 0], [59, 4, -0.5], [62, 4, -0.5], [65, 6, 0], [99, 6, 0]];   // tick, drawing, angle
const MUZZLE = { 3: [64, -66], 4: [46, -128], 5: [63, -43], 6: [66, -72] };   // dots from the feet, facing right
function minigunAt(t) { let i = 0; while (i + 2 < MINIGUN.length && t >= MINIGUN[i + 1][0]) i++; const a = MINIGUN[i], b = MINIGUN[i + 1], k = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0]))), clip = k < 0.5 ? a[1] : b[1]; return { clip, ang: a[2] + (b[2] - a[2]) * k }; }
const CLIMAX_ROUND = Object.assign({}, AR_BULLET_MOVE, { damage: CFG.CLIMAX_DMG, hitstop: 1, launchVy: -6.5, airVy: -5, hang: true, airHitCap: 18, label: 'MINIGUN' });
function minigunStep(f, game) {
  const t = f.f - CFG.SUPER_STARTUP, d = f.facing, u = 2 / CFG.LENS; if (f.f === 1) playSfx('minigun_spin_up', { x: f.x });
  if (t >= 0 && t < CFG.CLIMAX_FRAMES) {
    holdSfx('minigun_fire_loop', { x: f.x }); game.shake = Math.max(game.shake, 3.5); f.x = cineClampX(f.x - d * 0.35);   // the kick walks her backwards
    const { clip, ang } = minigunAt(t), [mx, my] = MUZZLE[clip];
    if (t % CFG.CLIMAX_INTERVAL === 0) for (let i = 0; i < 2; i++) {
      const a = ang + (Math.random() - 0.5) * 0.2, v = CFG.CLIMAX_SPEED + Math.random() * 6, c = Math.cos(a), s = Math.sin(a);
      Projectiles.push({ x: f.x + d * (mx * u + i * 24 * c), y: f.y + my * u - 7 + i * 24 * s, vx: d * v * c, vy: v * s, grav: 0, w: 34, h: 14, owner: f, move: CLIMAX_ROUND, kind: 'bullet', mini: true, dead: false, age: 0 });
    }
    for (let i = 0; i < 4; i++) { const a = ang + (Math.random() - 0.5) * 0.62, v = rnd(38, 60); particle({ x: f.x + d * mx * u + d * v * Math.cos(a) * i * 0.5, y: f.y + my * u + v * Math.sin(a) * i * 0.5, vx: d * v * Math.cos(a), vy: v * Math.sin(a), life: rnd(8, 16), color: pickOne(['#ffd24a', '#ff8a1e', '#fff6c8']), kind: 'streak' }); }   // the spray: light only, the rounds that count are above
    { const w = d > 0 ? CFG.WALL_R - 14 : CFG.WALL_L + 14, wy = Math.max(90, Math.min(CFG.FLOOR_Y - 4, f.y + my * u + Math.abs(w - f.x) * Math.tan(ang) + rnd(-90, 90))); for (let i = 0; i < 3; i++) particle({ x: w, y: wy, vx: -d * rnd(3, 11), vy: rnd(-6, 4), life: rnd(8, 16), color: pickOne(FIRE), kind: 'streak', grav: 0.4 }); if (t % 2) spawnStain(w + d * 8, wy, true, '#0a0709', 3); }   // and what it does to the far wall
    spawnShell(f.x + d * 34, f.y - 78, -d * rnd(1, 5), rnd(-8, -4), true); if (t % 3 === 0) particle({ x: f.x + d * mx * u, y: f.y + my * u, vx: d * 2, vy: -2, life: 20, size: 9, kind: 'puff', color: 'smoke' });
  }
  if (t === CFG.CLIMAX_FRAMES) { stopSfx('minigun_fire_loop', 0.01); playSfx('minigun_spin_down', { x: f.x }); lookAt(game, f, 3, 24); }
  if (t >= CFG.CLIMAX_FRAMES + CFG.SUPER_RECOVERY) f.setState('idle');
}

// WITCH TIME: a clock face opens on the floor behind her, and its hands stop
function witchClock(f) {
  const X = D(f.x), Y = D(f.y) - 52; addFx(80, (ctx, k) => {
    const n = k * 80, r = 74 * (1 - (1 - Math.min(1, n / 12)) ** 3), a = Math.min(1, (1 - k) * 6) * 0.55; ctx.globalAlpha = a; ring(ctx, X, Y, r, r, 2, '#c070ff'); ring(ctx, X, Y, r * 0.86, r * 0.86, 1, '#e0b8ff');
    for (let i = 0; i < 12; i++) { const q = i / 12 * 6.283; dotLine(ctx, X + Math.cos(q) * r * 0.74, Y + Math.sin(q) * r * 0.74, X + Math.cos(q) * r * 0.84, Y + Math.sin(q) * r * 0.84, i % 3 ? 1 : 3, i % 3 ? 1 : 3, '#e0b8ff'); }
    const h = -1.57 + Math.min(n, 10) * 0.5 + n * 0.004; dotLine(ctx, X, Y, X + Math.cos(h) * r * 0.66, Y + Math.sin(h) * r * 0.66, 2, 1, '#ffffff'); dotLine(ctx, X, Y, X + Math.cos(h * 0.3 + 2) * r * 0.42, Y + Math.sin(h * 0.3 + 2) * r * 0.42, 3, 2, '#ffffff');
  }, true);
}

const SUPER_CINE = { judgment: runJudgment, hundred: runHundred, massacre: runMassacre, graveyard: runGraveyard, ropeadope: runRope };   // main.js CINE_RUN
