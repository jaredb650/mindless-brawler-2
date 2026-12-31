// ─────────────────────────────────────────────────────────────
// KITS: what XAMORA, GIIIOOO and BLACKWILL do that a line in a move table cannot say.
//   XAMORA     ORB SMASH (her staff bats her own lantern) · IMPALER / ASCENSION
//   GIIIOOO    HYPE (five different moves landed → KNOCKOUT BLOW) · slipping through out of THE WEAVE · SKY RAVE / LIGHTS OUT
//   BLACKWILL  HELLFIRE BLADE (machete through his own fire) · GRENADE PUNT · CHAIN HOOK · BUTCHER'S BILL
// fighter.js calls kitTick every live tick, combat.js calls kitBox before a swing is resolved and kitHit / kitHurt when one lands.
// ─────────────────────────────────────────────────────────────
const COMET_MOVE = { anim: 'bullet', damage: CFG.COMET_DMG, guard: 'mid', blockstun: 20, hitstun: 0, hitstop: CFG.HITSTOP_ENDER, kbx: 14, kind: 'magic', blast: true, popsGround: true, label: 'COMET!!' };
const PUNT_MOVE = Object.assign({}, GRENADE_MOVE, { damage: CFG.PUNT_DMG, kbx: 11, launchVy: -10, label: 'GRENADE PUNT!!' });
const KO_BLOWS = new Set(['goverhand', 'whipkick', 'checkhook', 'haymaker']);

function kitTick(f, opp, game) {
  if (f.slip > 0) f.slip--;
  if (f.pendingFinish && f.pendingFinish.kind === 'finish' && f.state === 'attack' && f.f <= f.move.startup) { const d = f.facing, gap = (opp.x - f.x) * d - 62; if (gap > 0 && gap < 170) f.x = cineClampX(f.x + d * Math.min(gap, 13)); }   // the last link of a chain steps in, so it lands wherever the others did
  if (f.moveName === 'boot' && f.state === 'attack' && f.f < f.move.startup) for (const p of Projectiles) {   // his own grenade drops to the toe of the boot while the kick winds up
    const X = f.x + f.facing * 74, Y = CFG.FLOOR_Y - 84; if (p.owner !== f || p.kind !== 'grenade' || Math.abs(p.x - X) > 90 || p.y < CFG.FLOOR_Y - 250) continue;
    const k = 1 / Math.max(1, f.move.startup - f.f); p.x += (X - p.x) * k; p.y += (Y - p.y) * k; p.vx = 0; p.vy = 0; p._from = null;
  }
  if (f.hellfire > 0) {
    f.hellfire--;
    if (f.hellfire % 4 === 0) particle({ x: f.x + f.facing * rnd(10, 64), y: f.y - rnd(50, 120), vx: rnd(-0.6, 0.6), vy: -rnd(1.5, 3), life: rnd(10, 20), color: pickOne(FIRE), size: rnd(3, 5), grav: -0.03 });
    if (f.state === 'attack' && (f.moveName === 'cleave' || f.moveName === 'executioner') && f.f === f.move.startup + 2) spawnFirePool(f.x + f.facing * 84, f, CFG.HELLFIRE_POOL_W, CFG.HELLFIRE_POOL_FRAMES);
  }
  if (hyped(f) && f.animClock % 5 === 0) particle({ x: f.x + f.facing * rnd(4, 34), y: f.y - rnd(84, 116), vy: -rnd(1, 2.6), vx: rnd(-0.5, 0.5), life: rnd(8, 16), color: pickOne(['#ff5a2a', '#ffc22e', '#ffffff']), size: rnd(3, 5) });   // the gloves burn
}

// a live swing also touches what the fighter has left lying around. Only across: things on the floor count as reached
function kitBox(f, box, move, game) {
  if (!box || !move || !(move.weapon || f.moveName === 'boot')) return;
  const blade = move.weapon === 'machete', reach = (x, w) => x + w / 2 > box.x && x - w / 2 < box.x + box.w, d = f.facing;
  for (const p of Projectiles) {
    if (p.owner !== f || p.dead) continue;
    if (p.move === LANTERN_MOVE && move.weapon === 'staff' && reach(p.x, p.w)) {   // ORB SMASH
      Object.assign(p, { move: COMET_MOVE, hue: 'comet', vx: d * CFG.COMET_SPEED, age: 0, armDelay: 0, w: 56, h: 56, y: p.y + 6 });
      game.hitstop = Math.max(game.hitstop, 6); game.shake = Math.max(game.shake, CFG.SHAKE_MED); spawnSpark(p.x, p.y + 26, 'parry', 2); spawnShockwave(p.x, p.y + 26, d, '#ffd24a'); playSfx('lantern_comet', { x: p.x }); spawnFloatText(p.x, p.y - 30, 'ORB SMASH!', '#ffd24a'); pushFeed('ORB SMASH!', f.color);
    } else if (p.kind === 'grenade' && p.age > 5 && p.y > CFG.FLOOR_Y - 250 && reach(p.x, 44)) {   // GRENADE PUNT
      Object.assign(p, { kind: 'impactnade', move: PUNT_MOVE, vx: d * CFG.PUNT_SPEED, vy: -3, grav: 0.16, y: Math.max(CFG.FLOOR_Y - 130, Math.min(p.y, CFG.FLOOR_Y - 70)), w: 26, h: 18, _from: null });
      game.hitstop = Math.max(game.hitstop, 5); spawnSpark(p.x, p.y, 'hit', 1); playSfx('grenade_punt', { x: p.x }); spawnFloatText(p.x, p.y - 40, 'PUNTED!', '#ffb04a'); pushFeed('GRENADE PUNT!', f.color);
    } else if (p.kind === 'firepool' && blade && !(f.hellfire > CFG.HELLFIRE_FRAMES - 60) && reach(p.x, p.w)) {   // HELLFIRE BLADE
      if (!(f.hellfire > 0)) { spawnFloatText(f.x, f.y - CFG.BODY_H - 34, 'HELLFIRE!', '#ff7a1e'); pushFeed('HELLFIRE BLADE!', f.color); game.hitstop = Math.max(game.hitstop, 5); }
      f.hellfire = CFG.HELLFIRE_FRAMES; playSfx('hellfire_ignite', { x: f.x }); for (let i = 0; i < 14; i++) particle({ x: p.x + rnd(-30, 30), y: CFG.FLOOR_Y - rnd(10, 60), vx: d * rnd(1, 7), vy: -rnd(3, 9), life: rnd(12, 26), size: rnd(8, 16), kind: 'puff', color: 'fire' });
    }
  }
}
const burning = (f, m) => f.hellfire > 0 && m.weapon === 'machete';

// ── HYPE ──
const hyped = f => !!f.char.hype && f.hype.length >= CFG.HYPE_MAX;
function kitHurt(f) { if (f.hype.length) f.hype.splice(-CFG.HYPE_LOSS); }
// a clean live blow has landed. true = the kit has decided what happens to them
function kitHit(att, vic, move, game, away, at) {
  if (burning(att, move)) { spawnBlast(at.x, at.y); playSfx('hellfire_ignite', { vol: 0.4, x: at.x }); }
  if (!att.char.hype || move.clinchHit) return false;
  if (hyped(att) && KO_BLOWS.has(att.moveName) && !['downed', 'fallheavy'].includes(vic.state)) {
    att.hype = []; vic.hp = Math.max(0, vic.hp - CFG.KNOCKOUT_DMG); vic.comboDmg += CFG.KNOCKOUT_DMG; vic.receiveSideSpike(away, game); if (vic.hp <= 0) vic.noTech = true;
    bigHit(game, vic, '#ff3a1e', 12, 14, ['hit', 1.8, D(CFG.FLOOR_Y - vic.y)]); game.shake = CFG.SHAKE_HEAVY + 8; playSfx('knockout_blow', { x: vic.x }); punchLine(att.x - away * 50, at.y - 14, at.x + away * 44, at.y, 17, '#ff5a2a'); spawnFloatText(vic.x, vic.y - CFG.BODY_H - 30, 'KNOCKOUT BLOW!!', '#ffc22e'); pushFeed('KNOCKOUT BLOW!!', att.color); return true;
  }
  if (!hyped(att) && !att.hype.includes(att.moveName)) {
    att.hype.push(att.moveName);
    if (hyped(att)) { playSfx('hype_armed'); spawnFloatText(att.x, att.y - CFG.BODY_H - 24, 'HYPED!!', '#ffc22e'); spawnShockwave(att.x, att.y - 90, att.facing, '#ff5a2a'); spawnGroundShockwave(att.x, CFG.FLOOR_Y - 6, '#ffc22e'); }
  }
  return false;
}
// THE WEAVE, forwards: under the arm and out behind them
function weaveThrough(f, opp) {
  const s = Math.sign(opp.x - f.x) || f.facing, to = cineClampX(opp.x + s * 74); f.slip = 9; f.invuln = Math.max(f.invuln, 12); playSfx('weave_slip', { x: f.x });
  f.slipX = [f.x, to]; f.bdDir = s; ghost(f, '#ff6a3a');
}

// ── CHAIN HOOK: the chain is drawn, the hook on its end follows whatever it bit ──
function drawChain(ctx, f, g) {
  if (f.moveName !== 'chainhook' || f.state !== 'attack') return; const m = f.move, at = f.f - m.startup, out = m.active; if (at < -1 || at > out + 12) return;
  const d = f.facing, X = D(f.x), Y = D(f.y), far = D(m.hitbox.x + m.hitbox.w), hx = at < 4 ? 80 : at < 9 ? 48 : 20, hy = at < 4 ? -79 : -66, v = f.opp;
  const near = v && (D(v.x) - X) * d > hx && v.y > f.y - 90 ? (D(v.x) - X) * d - 14 : 1e4, len = f.madeHit && v ? Math.max(hx + 6, (D(v.x) - X) * d - 14) : at <= 3 ? hx + (far - hx) * Math.min(1, (at + 2) / 4) : hx + (far - hx) * Math.max(0, 1 - (at - 3) / 10), n = Math.max(1, Math.round((Math.min(len, near) - hx) / 5)), sag = f.madeHit ? 0 : 7;
  for (let i = 0; i <= n; i++) { const k = i / n, x = X + d * (hx + (len - hx) * k), y = Y + hy + Math.sin(k * 3.14) * sag; box(ctx, x - 2, y - 2, 5, i % 2 ? 3 : 5, '#12080e'); box(ctx, x - 1, y - 1, 3, i % 2 ? 1 : 3, i % 2 ? '#8a8f9e' : '#d8dce8'); }
  const x = X + d * len, y = Y + hy; for (const [w, c] of [[5, '#12080e'], [3, '#e8ecf4']]) { dotLine(ctx, x, y, x + d * 7, y, w, w, c); dotLine(ctx, x + d * 7, y, x + d * 9, y + 6, w, w, c); dotLine(ctx, x + d * 9, y + 6, x + d * 3, y + 9, w, 1, c); }
}

// ── CHAINS with an ending of their own ──
// blows: [tick, clip, side (-1 = the side they started on, 1 = behind), victim's height, damage]. The last one is `last`; after = what it does to them
const FINISH = {
  ascension: { label: 'ASCENSION!!', col: '#ffc22e', sfx: 'staff_air_cut', blows: [[9, 'risingpole', -1, 40, 28], [23, 'wingbeat', 1, 120, 28], [35, 'wingbeat', -1, 190, 28]], last: [54, 'skypillar', -1, 190, 70], cue: 'ascension_crown',
    after(att, vic, game, d) { pillar(vic.x, 30, 34, '#ffc22e', null, true); pillar(vic.x - 60, 9, 22, '#ffe98a', null, true); pillar(vic.x + 60, 9, 22, '#ffe98a', null, true); vic.setLaunched(d * 2, -15, true); } },
  skyrave: { label: 'SKY RAVE!!', col: '#ff5a2a', sfx: 'hundred_hands_slap', blows: [[7, 'gairupper', -1, 70, 12], [14, 'gaircross', 1, 100, 12], [20, 'gairkick', -1, 122, 12], [26, 'gairjab', 1, 140, 12], [31, 'gaircross', -1, 154, 12], [36, 'bicyclekick', 1, 178, 16]], last: [52, 'stompdive', -1, 178, 46], cue: 'lights_out_hook',
    after(att, vic, game, d) { vic.receiveSpike(CFG.AXEKICK_SPIKE_VY, d, game); } },
  lightsout: { label: 'LIGHTS OUT!!', col: '#ff5a2a', sfx: 'body_blow', blows: [[7, 'shovelhook', -1, 0, 16], [15, 'checkhook', -1, 0, 16], [22, 'shovelhook', -1, 0, 16], [29, 'risinghook', -1, 0, 20]], last: [52, 'goverhand', -1, 0, 66], cue: 'lights_out_hook', dizzy: true,
    after(att, vic, game, d) { vic.setLaunched(d * 13, -8, true); } },
  butcher: { label: "BUTCHER'S BILL!!", col: '#ff8a1e', sfx: 'stab_heavy', blows: [[10, 'machete', -1, 0, 40], [26, 'machete2', -1, 0, 40]], last: [50, 'ripperupper', -1, 0, 76], cue: 'chainsaw_rip', gore: true,
    after(att, vic, game, d) { vic.setLaunched(d * 3, -16, true); for (const k of [-1, 0, 1]) spawnBlood(vic.x, CFG.FLOOR_Y - 120, k, 18, 2); } },
};
function startFinish(att, vic, game, name) {
  const F = FINISH[name], p = att._pose && { clip: att._pose.clip, t: att._pose.t }; att.superKind = null;
  const ex = openCine('finish', att, vic, game, { F, x: pinX(vic.x, 120), vx0: vic.x, vy0: vic.y, ax: att.x, dead: vic.hp <= 0 }); if (p) show(att, ex, p.clip, p.t); pushFeed(F.label, att.color); spawnFloatText(att.x, att.y - CFG.BODY_H - 30, F.label, F.col);
}
function runFinish(game, ex) {
  const { att, vic, data } = ex, n = ex.f, d = data.d, F = data.F, G = CFG.FLOOR_Y, all = [...F.blows, F.last], hold = F.last[0] - 11;
  if (data.free != null) { if (att.y < G) { att.y = Math.min(G, att.y + 3 + (n - data.free) * 0.9); if (n - data.free > 9) show(att, ex, 'jump', att.y < G ? 5.5 : 7); } return letGo(ex, game); }
  let i = -1; while (i + 1 < all.length && n >= all[i + 1][0]) i++;
  const next = all[i + 1], last = next === F.last, lead = last ? 11 : 5, coming = next && next[0] - n <= lead, b = coming || i < 0 ? next : all[i], up = i < 0 ? 0 : all[i][3], H = hitAt(att.charType, b[1]), to = next || b;
  const hy = i < 0 ? data.vy0 : G - up; vic.y = i < 0 ? TO(n, 0, all[0][0], data.vy0, G - (all[0][3] ? 20 : 0)) : hy - Math.sin(Math.min(1, (n - all[i][0]) / 9) * 1.57) * (up ? 10 : 0); vic.x = TO(n, 0, 6, data.vx0, data.x);
  if (coming || i >= 0) {
    if (data.i !== b) { if (data.i !== -1 && b[2] !== data.side) ghost(att, F.col); data.i = b; data.side = b[2]; }
    const s = b[2] * d, gap = Math.max(b[1] === 'wingbeat' ? 90 : to[3] || up ? 74 : 84, front(att, b[1], H) - 12), pull = last && coming ? TO(n, hold, hold + 7, 0, 14) : 0; att.facing = -s; att.x = cineClampX(vic.x + s * (gap + pull)); att.y = to[3] || up ? Math.min(G, vic.y + (b[1] === 'stompdive' ? -78 : b[1] === 'skypillar' ? 999 : 6)) : G;
    show(att, ex, b[1], coming ? H - Math.max(0.6, (b[0] - n) * (last ? 0.24 : 0.4)) : H + Math.min(1.9, (n - b[0]) * 0.24));
  } else att.x = cineClampX(TO(n, 0, all[0][0] - 5, data.ax, vic.x + all[0][2] * d * 80));
  if (i >= 0) { const k = n - all[i][0]; const out = last && F.dizzy && k > 7; show(vic, ex, up ? 'juggle' : out ? 'dazed' : 'hit', up ? 1 + (i % 2) * 2 + Math.min(0.99, k * 0.14) : out ? sway(n, 34, 1, 1.99) : (i % 2 ? 4 : 1) + Math.min(1.4, 0.6 + k * 0.2), { dx: up ? 0 : -Math.max(0, 5 - k) }); }
  ex.cam = b && b[1] === 'skypillar' ? { z: 2, on: 'mid', k: 0.2 } : b && b[1] === 'stompdive' ? { z: 3, on: 'mid', k: 0.2 } : { z: last && coming ? 4 : 3, on: 'vic', dy: up ? 10 : 0, k: 0.2 }; ex.dark = last && coming ? 0.8 : null;
  if (i < 0 || n !== all[i][0]) return;
  const h = vic.y - 92, cut = (w, len) => (F.gore || F === FINISH.ascension) ? cutLine(att.x, h + 6, att.facing, D(front(att, b[1], H)), 44, i % 2 ? 1.3 : -2.2, i % 2 ? -1.1 : 0.6, w, F.col) : punchLine(att.x, h + 8, vic.x + att.facing * len, h, w, F.col);
  if (next) { tap(ex, game, b[4], up || F.gore ? 5 : 4, F.sfx, h); cut(9, 24); game.shake = Math.max(game.shake, 5 + i); if (F.gore) spawnBlood(vic.x, h, d, 20, 2); else if (F === FINISH.ascension) pillar(vic.x, 8 + i * 3, 14, F.col, null, true); return; }
  ex.dark = null; cut(17, 50); finalBlow(ex, game, data.dead ? 9999 : b[4], { freeze: 10, slow: 14, sil: F.col, sfx: F.cue, y: h, after: 20 }); hitAs(att, 'hit_heavy'); F.after(att, vic, game, d); if (vic.hp <= 0) vic.noTech = true;
}
SUPER_CINE.finish = runFinish;   // main.js CINE_RUN
