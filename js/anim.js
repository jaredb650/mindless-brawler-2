// ─────────────────────────────────────────────────────────────
// ANIMATION: which drawing a fighter shows, every frame.
//
// The rules know nothing about art. A fighter is in one `state` with `f` frames elapsed (and maybe a `move`);
// poseOf() turns that into { clip, t, dx, dy, rot } for render.js. A clip (js/atlas.js, cut from the painted sheets) is a
// movement of seven key drawings, t = 1..7, with in-betweens at fractional t; the renderer shows the last frame at or before t.
//
// An attack's clip is always: 1 leave the stance, 2 wind-up, 3 on the way, 4 THE HIT, 5 follow-through, 6 coming back, 7 nearly home.
// An air attack's: 1 cocked, 2 on the way, 3 THE HIT, 4 and 5 held out, 6 folding in, 7 falling. A rapid one loops 2, 3, 4, 5: strike, pass, other strike, pass.
// The hit drawing appears on the first tick the hitbox is live, whatever the move's real frame data in moves.js / characters.js is.
// ─────────────────────────────────────────────────────────────
const HANG = { axekick: 3 };   // wind-ups with a drawing worth waiting on
const TWO = { onetwo: [2, 4], footjab2: [3, 4], gairkick: [2, 3], ripperupper: [3, 4] };   // two blows in one clip: the drawing of each (hdcut.py has the same table)
const DIVES = new Set(['elbowdrop', 'gairdown', 'stompdive', 'gravedigger', 'sawplunge', 'airspike', 'meteorstaff']);   // strikes that come straight down
const LOOPED = new Set(['machinegun', 'dempsey', 'footjab3', 'bicyclekick', 'dashrush', 'wingcyclone']);
// The rulebook is shared, so any fighter can be routed into a brawler move (clinch hits, a soccer kick...). Whoever has
// no clip of their own for it borrows the nearest of their own: P punch, H heavy, U uppercut, C crouching, K kick, L low kick, A air punch, B air kick.
const BASE_KIND = { jab: 'P', cross: 'P', hook: 'H', gazelle: 'H', uppercut: 'U', backfist: 'H', spinelbow: 'H', dashpunch: 'P', dashkick: 'K', crouchjab: 'C', livershot: 'C', frontkick: 'K', tornado: 'K',
  axekick: 'K', backkick: 'K', flyknee: 'B', flyuppercut: 'A', legkick: 'L', calfkick: 'L', sweep: 'L', airpunch: 'A', jumpkick: 'B', divekick: 'B', elbowdrop: 'A', soccer: 'L', clinchpunch: 'P', clinchknee: 'K',
  machinegun: 'P', overhand: 'H', superman: 'A', slidetackle: 'L' };
const STAND_IN = {
  brawler: { P: 'cross', H: 'hook', U: 'uppercut', C: 'livershot', K: 'frontkick', L: 'legkick', A: 'airpunch', B: 'jumpkick' },
  vesper: { P: 'slash', H: 'slash2', U: 'risingslash', C: 'hamstring', K: 'heelshot', L: 'gunkick', A: 'airslash', B: 'jumpkick' },
  xamora: { P: 'staffswat2', H: 'staffswat', U: 'risingpole', C: 'staffsweep', K: 'dashkick', L: 'staffsweep', A: 'airstaff', B: 'divebomb' },
  giiiooo: { P: 'onetwo', H: 'checkhook', U: 'risinghook', C: 'shovelhook', K: 'footjab', L: 'anklflick', A: 'gaircross', B: 'jetkick' },
  blackwill: { P: 'machete', H: 'machete2', U: 'ripperupper', C: 'gutslash', K: 'boot', L: 'curbstomp', A: 'airmachete', B: 'dropkick' },
};
// flurry cinematics: a different strike each teleport hit
const FLURRY = {
  brawler: { punch: ['cross', 'hook', 'uppercut', 'overhand', 'backfist', 'spinelbow'], kick: ['frontkick', 'tornado', 'legkick', 'backkick', 'axekick'], air: ['superman', 'jumpkick', 'airpunch', 'flyknee'] },
  vesper: { punch: ['slash2', 'thrust', 'risingslash', 'slash', 'slash3'], kick: ['heelshot', 'sidekick', 'pistol', 'gunkick', 'shotgun'], air: ['airslash', 'aerupslash', 'jumpkick', 'airuzi'] },
  xamora: { punch: ['staffswat', 'staffswat2', 'risingpole', 'crescentslam'], kick: ['dashkick', 'staffswat3', 'skypillar'], air: ['airstaff', 'glidepoke', 'meteorstaff'] },
  giiiooo: { punch: ['onetwo', 'checkhook', 'risinghook', 'gjab', 'haymaker', 'goverhand'], kick: ['footjab', 'whipkick', 'snaplift', 'footjab2'], air: ['gaircross', 'jetkick', 'gairupper', 'gairkick'] },
  blackwill: { punch: ['machete', 'machete2', 'cleave', 'harpoonchop'], kick: ['boot', 'sawsweep', 'sawswing'], air: ['airmachete', 'dropkick', 'horizonchop'] },
};
const hasClip = (id, n) => !!(ATLAS[id] && ATLAS[id].clips[n]);
function moveClip(id, name, anim) {
  if (hasClip(id, name)) return name;
  const kind = BASE_KIND[name] || BASE_KIND[anim], sub = kind && STAND_IN[id][kind];
  return hasClip(id, sub) ? sub : hasClip(id, anim) ? anim : null;
}

const clamp01 = v => Math.max(0, Math.min(1, v)), mix = (a, b, k) => a + (b - a) * k;
const ramp = (f, n, a, b) => mix(a, b, clamp01(f / Math.max(1, n)));      // a → b over n frames, then hold
const sway = (f, period, a, b) => mix(a, b, 0.5 - 0.5 * Math.cos(f / period * 6.283));   // a ↔ b, breathing

const hitAt = (id, clip) => LOOPED.has(clip) ? 2 : ATLAS[id].air.includes(clip) ? 3 : 4;   // the drawing that connects
function movePose(f, g, stall) {
  const m = f.move, name = f.moveName || m.anim, clip = moveClip(f.charType, name, m.anim); if (!clip) return { clip: 'grab', t: 5 };
  const S = m.startup, A = Math.min(m.active, 999), e = f.f - S, two = m.multihit && m.multihit.times === 2 && TWO[clip], H = two ? two[0] : hitAt(f.charType, clip);
  if (e <= 0 && HANG[clip] && !f.linked) {   // all the way up, hang there, then drop
    const k = f.f / (S + 1), up = HANG[clip]; return { clip, t: (k < 0.5 ? mix(1, up, k * 2) : k < 0.8 ? up : mix(up, H, (k - 0.8) / 0.2)) - (k > 0.8 ? 0.01 : 0), dx: -3 * Math.sin(k * 3.1416) };
  }
  if (e <= 0) {   // wind-up: a strike that grew out of another one is already moving, so it skips the first step
    const k = f.f / (S + 1); return { clip, t: mix(f.linked && S > 2 && H > 3 ? 2.01 : 1, H, S >= 7 ? k + 0.1 * Math.sin(k * 6.283) : k) - 0.01, dx: S >= 7 ? -4 * Math.sin(k * 3.1416) : 0 };   // heavy ones hang in the wind-up, then snap
  }
  const at = e - 1;
  if (at < A && LOOPED.has(clip)) return { clip, t: 2 + (at * (4 / (2 * Math.max(3, (m.multihit && m.multihit.interval) || 4)))) % 4 };
  if (two && at < A) {   // each blow has its own drawing
    const I = m.multihit.interval; return { clip, t: at < I ? mix(two[0], two[1], at / I) : two[1] + Math.min(0.99, (at - I + stall * 0.3) / 5), dx: at % I ? 0 : 2 };
  }
  if (H === 3 || m.air || A > 100) {   // in the air the strike is held out until they land, cloth and hair flapping
    if (at < 5) return { clip, t: H + Math.min(0.99, (at + stall * 0.4) / 5) };
    return { clip, t: at < A ? sway(at - 5, 22, H + 1, 5.6) : ramp(at - A, 16, 6, 7.99) };
  }
  if (at < A) {
    if (m.weapon === 'saw' && m.multihit) return { clip, t: 4 + sway(at + stall * 0.5, 7, 0, 0.95), dx: sway(at + stall, 4, -1.5, 1.5) };      // grinding
    if (m.multihit && m.multihit.interval === 1 && at < m.multihit.times - 1) return f._hold < 2 ? { clip, t: 4, dx: 3 } : { clip, t: 3.5, dx: -4 };   // a blow every frame: the freeze after each one is where it is drawn back
    if (m.multihit && m.multihit.interval > 1 && at < m.multihit.times * m.multihit.interval) { const I = m.multihit.interval, k = at % I; return k ? { clip, t: mix(3, 3.99, (k - 1) / (I - 1)), dx: -5 * (1 - k / I) } : { clip, t: 4, dx: 2 }; }   // every hit is drawn back and driven in again
    return { clip, t: 4 + (A > 5 ? Math.min(1.4, (at + stall * 0.3) / 4) : Math.min(0.99, (at + stall * 0.4) / 5)) };   // a long strike swings on into its follow-through instead of freezing on the contact
  }
  return { clip, t: ramp(at - A, m.recovery, A > 5 ? 5.4 : 5, 7.99) };
}
function flurryPose(f, g, c) {   // each teleport hit whips from just before contact into its follow-through
  const n = c && c.data ? c.data.hits | 0 : 0;
  if (c && c.kind === 'slashcombo' && n === 0 && f._strike) return { clip: f._strike, t: hitAt(f.charType, f._strike) + Math.min(0.99, c.f * 0.25) };   // the blow that opened it is seen to land first
  if (c && c.kind === 'tango' && n === 0) return { clip: 'witch', t: ramp(f.f, 6, 3, 4) };
  const k = flurryClip(f, n); return { clip: k, t: hitAt(f.charType, k) - 1 + Math.min(2.4, (f.f + f._stall * 0.6) * 0.34), dx: Math.max(0, 6 - f.f) };
}

// the ground roll: forward it plays as painted; away from the fight the tumble runs in reverse (sit, over the back, on to the feet), eyes never leaving the opponent
const rollPose = (f, dir, n) => hasClip(f.charType, 'roll') ? { clip: 'roll', t: dir === (f._face || f.facing) ? ramp(f.f, n, 1, 7.4) : f.f < 2 ? 1 : f.f < n * 0.68 ? mix(5.4, 2, (f.f - 2) / (n * 0.68 - 2)) : ramp(f.f - n * 0.68, n * 0.32, 6, 7.4) } : { clip: 'victim', t: 7, rot: dir * f.facing * f.f / n * 6.283 };
const tossPose = (f, k) => hasClip(f.charType, 'tossed') ? { clip: 'tossed', t: mix(1, 5.9, clamp01(k)) } : { clip: 'victim', t: k < 0.4 ? 1 : 2, rot: -clamp01(k) * 1.2 };
// every state that isn't a move. f = fighter, g = game, c = the cinematic owning this body or null, s = frames frozen in place
const STATE_POSES = {
  idle(f, g, c) {
    if (c && c.kind === 'talonsnatch') return { clip: 'wrath', t: c.f < 5 ? 5 : ramp(c.f - 5, 7, 5, 7) };
    if (f.y < CFG.FLOOR_Y - 4) return STATE_POSES.air(f);   // let go in mid-air by a cinematic: they fall, they don't stand
    if (g.matchState === 'ko' && f.hp > 0 && !(g.slowmo > 0) && g.scene !== 'select') return { clip: 'attitude', t: f.f < 24 ? ramp(f.f, 24, 4, 5) : 5 };
    if (g.intro > 0 && g.round === 1 && g.scene === 'fight') return { clip: 'attitude', t: 6 };
    return { clip: 'idle', t: f._since / 7 % 8 };
  },
  walk: f => f._still > 5 ? { clip: 'idle', t: f._since / 7 % 8 } : { clip: 'walk', t: 1 + f._stride / 26 % 7 },   // back to the wall: no marching on the spot
  run: f => f._since < 5 ? { clip: 'getup', t: mix(5, 4, f._since / 4) } : { clip: 'run', t: 1 + f._stride / 40 % 6 },   // push off first
  prejump: f => ({ clip: 'jump', t: 1 }),
  air(f) {
    if (f.gliding) return { clip: 'glide', t: 1 + f._since / 8 % 7 };
    if (f.usedAirDash && Math.abs(f.vx) > CFG.AIR_DASH_VX * 0.6) return hasClip(f.charType, 'airmove') ? { clip: 'airmove', t: 2 } : { clip: 'glide', t: 3 };
    if (f.usedDoubleJump && f.vy < 6) return f.charType === 'vesper' ? { clip: 'airmove', t: mix(4, 7.9, clamp01((f.vy + 15) / 20)) } : { clip: 'airmove', t: mix(1, 7.9, clamp01((f.vy + 15) / 20)) };
    if (f.vy > 6 && f.y > CFG.FLOOR_Y - 150) return { clip: 'jump', t: mix(5.5, 6, clamp01((f.y - CFG.FLOOR_Y + 150) / 60)) };
    return { clip: 'jump', t: f.f < 3 ? 2 : mix(2.5, 5.5, clamp01((f.vy + 14) / 22)) };
  },
  land: f => f.landAnim === 'elbowdropland' ? { clip: 'elbowland', t: ramp(f.f, f.landFrames, 1, 7.9) } : f.f < 2 || f.f < f.landFrames * 0.6 ? { clip: 'jump', t: 7 } : { clip: 'crouch', t: 6 },
  crouch: f => ({ clip: 'crouch', t: f.f < 5 ? 1 + f.f / 5 : sway(f._since, 90, 2, 2.99) }),
  backdash: f => f.slip > 0 ? { clip: 'ropeadope', t: f.slip > 6 ? 2.6 : f.slip > 2 ? 3 : 5 } : ({ clip: 'guard', t: ramp(f.f, f.stats.backdashFrames, 4, 7.9) }),
  blockstun(f, g, c, s) { const n = f.f + s * 0.5, low = f.pad && f.pad.held.down; return low ? { clip: 'crouch', t: n < 6 ? 5 : 4 } : { clip: 'guard', t: n < 1 ? 2 : n < 7 ? 3 : 2, dx: n < 4 ? n - 4 : 0 }; },
  hitstun(f, g, c, s) {   // snap to the far end, hang there, come back in the last third
    const lo = f.comboHits % 2 ? 0 : 3, n = f.f + s * 0.45, end = Math.max(8, f.stunFrames), k = n / end;
    return { clip: 'hit', t: lo + (n < 3 ? 1.3 + n * 0.23 : k < 0.6 ? 2 + k * 0.6 : mix(2.5, 3.99, clamp01((k - 0.6) / 0.4))), dx: -Math.max(0, 5 - n) };
  },
  launched(f, g, c, s) {
    if (f.sideSpikeFrames > 0) return { clip: 'fall', t: 2, rot: -f.f * 0.32 };
    if (f.bounced) return { clip: 'fall', t: g.frame - f._bouncedAt < 3 ? 5 : mix(6, 6.6, clamp01((f.vy + 6) / 12)) };
    const t = mix(1, f.f > 20 ? 4.4 : 3.8, clamp01((f.vy + 11) / 22));   // the arc of the flight turns the body over, on to the head if it is a long one
    if (!f.decapitated && f._from === 'floor' && f.f >= 1 && hasClip(f.charType, 'juggle')) return { clip: 'juggle', t: f.f < 12 || f.vy < 2 ? 1 + f._jug * 2 + Math.min(1, f.f / 6) : 7 };
    if (f._from === 'floor') return f.f < 1 ? { clip: 'victim', t: 5, dy: -Math.min(9, s * 1.5) } : f.vy < 0 || f.f < 7 ? { clip: 'victim', t: 2, dy: Math.max(0, 24 - f.f * 4) } : { clip: 'fall', t: Math.max(3, t) };   // scooped up off their back
    if (!f.decapitated && f._from === 'air' && hasClip(f.charType, 'juggle')) return f.f < 5 ? { clip: 'juggle', t: 1 + f._jug * 2 } : f.f < 15 || f.vy < 2 ? { clip: 'juggle', t: 2 + f._jug * 2 } : f.vy < 7 ? { clip: 'juggle', t: 7 } : { clip: 'fall', t: Math.max(3, t) };   // every hit in the air breaks them another way
    if (f._from === 'air') return f.f < 2 ? { clip: 'victim', t: 1 } : f.f < 6 ? { clip: 'victim', t: 2 } : { clip: 'fall', t: Math.max(2, t) };              // hit again on the way: they fold, they don't stand up
    return f.f < 1 && f.y > CFG.FLOOR_Y - 12 ? { clip: 'hit', t: 7 } : { clip: 'fall', t: Math.min(t, 1 + f.f * 0.3) };
  },
  fallheavy(f) {   // the blow lands on a standing body, and only then does it go down
    const n = f.f, F = CFG.FALL_FRAMES;
    if (f._tossed && hasClip(f.charType, 'tossed')) return n < F * 0.6 ? { clip: 'tossed', t: ramp(n, F * 0.6, 6, 6.99) } : { clip: 'fall', t: 7 };
    if (f._from === 'air') return { clip: 'fall', t: ramp(n, F, f._fell ? 6.4 : 5, 7) }; if (f._from === 'floor') return { clip: 'fall', t: ramp(n, F, 6, 7) };
    if (f._folded) return n < 1 ? { clip: 'hit', t: 5 } : n < 4 ? { clip: 'dazed', t: 6 } : n < 7 ? { clip: 'getup', t: 2 } : { clip: 'getup', t: ramp(n - 7, F - 8, 1.5, 1) };   // driven down from above: knees, hip, floor
    return n < 1 ? { clip: 'hit', t: 2 } : n < 4 ? { clip: 'fall', t: 1 } : n < 6 ? { clip: 'fall', t: 2, dy: 20 } : { clip: 'fall', t: ramp(n - 6, F - 6, 5, 7) };             // off their feet
  },
  downed: f => ({ clip: 'fall', t: 7 }),
  crumpled: f => ({ clip: 'dazed', t: ramp(f.f, 18, 5, 6) }),
  getup: f => ({ clip: 'getup', t: ramp(f.f, CFG.GETUP_FRAMES, 1, 5.9) }),
  backroll: f => rollPose(f, f.bdDir || -f.facing, CFG.BACKROLL_FRAMES),
  wakeuproll: f => rollPose(f, f.rollDir || f.facing, CFG.WAKEUPROLL_FRAMES),
  kipup: f => f.f < 4 ? { clip: hasClip(f.charType, 'roll') ? 'roll' : 'fall', t: 4 } : { clip: 'getup', t: f.f < CFG.KIPUP_FRAMES - 4 ? 6 : 7 },
  wallsplat: (f, g, c, s) => ({ clip: 'victim', t: 6, dx: f.f + s < 3 ? 3 : 0, dy: Math.min(10, f.f * 0.35) }),   // driven into it, then sagging down it
  gassed: f => ({ clip: 'dazed', t: sway(f.f, 34, 1, 1.99) }),
  electrified: f => ({ clip: 'dazed', t: 7, dx: f._since % 4 < 2 ? 1 : -1, dy: f._since % 6 < 2 ? -1 : 0 }),   // locked rigid on the toes
  crumple: f => ({ clip: 'dazed', t: f.crumpleKind === 'kneel' ? ramp(f.f, 9, 3, 4) : ramp(f.f, 12, 5, 5.5) }),
  parried: (f, g, c, s) => ({ clip: 'hit', t: 7, dx: -Math.max(0, 5 - f.f - s * 0.4) }),
  countered: f => ({ clip: 'hit', t: 2 }),
  slipcounter(f) {
    if (f.f <= CFG.COUNTER_SLIP) return { clip: 'attitude', t: 7 };
    const l = FLURRY[f.charType][f.counterKind === 'kick' ? 'kick' : 'punch']; return { clip: l[1 % l.length], t: 3 + Math.min(2.6, (f.f - CFG.COUNTER_SLIP + f._stall * 0.4) * 0.3) };
  },
  throwgrab: f => ({ clip: 'grab', t: f.f < 3 ? 1 : ramp(f.f - 5, 15, 2, 2.4) }),
  clinchgrab: f => ({ clip: 'grab', t: f.f < 3 ? 1 : 2 }),
  clinch: f => ({ clip: 'grab', t: 3, dx: sway(f._since, 46, 10, 14) }),
  clinched: f => ({ clip: 'victim', t: 3, dx: sway(f._since, 46, 8, 6) }),
  throwanim: f => ({ clip: 'grab', t: ramp(f.f - CFG.THROW_FRAMES * 0.3, CFG.THROW_FRAMES * 0.7, 5, 7) }),   // the hands keep their hold until the body is over the top
  thrown: f => tossPose(f, f.f / CFG.THROW_FRAMES),
  suplexthrow: (f, g, c) => ({ clip: 'ground', t: (c ? c.f : f.f) < CFG.SUPLEX_FRAMES * 0.3 ? ramp((c ? c.f : f.f), CFG.SUPLEX_FRAMES * 0.3, 1, 2) : ramp((c ? c.f : f.f) - CFG.SUPLEX_FRAMES * 0.3, CFG.SUPLEX_FRAMES * 0.55, 2, 3), flip: !!c && c.f >= Math.round(CFG.SUPLEX_FRAMES * 0.5) }),
  suplexed: (f, g, c) => tossPose(f, (c ? c.f : f.f) / CFG.SUPLEX_FRAMES),
  gpmount(f, g, c) {   // the fist comes down on the beat, alternating hands
    const t = (c ? c.f : f.f) - CFG.GP_MOUNT, X = { giiiooo: 4, xamora: 20, brawler: 30 }[f.charType] || 20, n = Math.floor(Math.max(0, t) / CFG.GP_BEAT), b = (t % CFG.GP_BEAT) / CFG.GP_BEAT;
    if (t <= 0 || t >= CFG.GP_FLURRY) return { clip: 'ground', t: 4, dx: ramp(t + CFG.GP_MOUNT, 8, 0, X) }; return { clip: 'ground', dx: X, t: b < 0.4 ? 6 : b < 0.55 ? 5 : b < 0.88 ? (n % 2 ? 4 : 7) : 5 };
  },
  gpmounted: (f, g, c) => ({ clip: 'victim', t: c && c.f > CFG.GP_MOUNT && c.f < CFG.GP_MOUNT + CFG.GP_FLURRY && (c.f - CFG.GP_MOUNT) % CFG.GP_BEAT < CFG.GP_BEAT * 0.45 ? 5 : 4 }),
  sawgrab(f, g, c) { const n = c ? c.f : f.f; return n < CFG.SAW_GRAB_FRAMES ? { clip: 'sawgrab', t: ramp(n, CFG.SAW_GRAB_FRAMES, 1, 2.9) } : { clip: 'sawgrab', t: sway(n, 9, 3, 4.9), dx: n % 2 }; },
  sawgrabbed: (f, g, c) => ({ clip: 'hit', t: 5, dx: (c ? c.f : 0) % 2 ? 2 : -2 }),
  execute(f) {
    const own = hasClip(f.charType, 'cannon');
    if (f.f <= EXEC_GRAB) return own ? { clip: 'cannon', t: ramp(f.f, EXEC_GRAB, 6, 7) } : { clip: 'grab', t: ramp(f.f, 5, 1, 2) };
    if (f.f <= EXEC_GRAB + EXEC_FLURRY) { const n = f.f - EXEC_GRAB + 3, l = FLURRY[f.charType].punch; return { clip: l[Math.floor(n / 6) % l.length], t: 3 + (n % 6) * 0.334, dx: 'brawler giiiooo'.includes(f.charType) ? 14 : 4 }; }   // runExecution lands one every 6 ticks
    const n = f.f - EXEC_GRAB - EXEC_FLURRY; return { clip: STAND_IN[f.charType].U, t: n < 14 ? ramp(n, 14, 1, 2) : n < 22 ? 2 : ramp(n - 22, EXEC_WINDUP - 22, 2, 3.9), dx: n < 22 ? -Math.min(4, n * 0.4) : 4 };   // one last rising blow, wound up slowly
  },
  executed(f, g, c) {
    if (f.y < CFG.FLOOR_Y - 50) return { clip: 'victim', t: 2 };
    if (c && /skytalon|scissortake/.test(c.kind) && f.y < CFG.FLOOR_Y - 6) return { clip: 'fall', t: 3 };   // on the way down with them
    if (!c && f.f > EXEC_GRAB + EXEC_FLURRY) return { clip: 'hit', t: 5, dx: sway(f.f, 20, 0, 2) };   // out on their feet, waiting for it
    const I = c ? 8 : 6, n = c ? c.f : Math.max(0, f.f - EXEC_GRAB); return { clip: 'hit', t: (Math.floor(n / I) % 2 ? 4 : 1) + Math.min(1, (n % I) * 0.3), dx: -Math.max(0, 5 - n % I) };
  },
  execkneel: f => ({ clip: 'dazed', t: ramp(f.f, 9, 3, 4) }),
  execpistol: (f, g, c) => ({ clip: 'witch', t: g.hitstop > 0 || f.hitFlash ? 6 : 5 }),
  flipheel(f, g, c) { const n = c ? c.f : f.f; return n < 3 ? { clip: 'gunkick', t: 4 } : n < 9 ? { clip: 'airmove', t: ramp(n - 3, 5, 4, 6) } : { clip: 'gunkick', t: 5 + Math.min(2.4, (n - 9 + f._stall * 0.05) * 0.14) }; },   // the low kick lands, over she goes, the heel comes down on tick 9
  sidekick(f, g, c) { return { clip: 'sidekick', t: ramp(c ? c.f : f.f, CFG.KICKFOLLOW_WINDUP, 1, 4) + Math.max(0, Math.min(1.9, ((c ? c.f : f.f) - CFG.KICKFOLLOW_WINDUP) * 0.12)) }; },
  skeetkick: (f, g, c) => ({ clip: 'heelshot', t: ramp(f.f, 16, 3, 5) }),
  shotgun: () => ({ clip: 'witch', t: 7 }),
  magiccombo: flurryPose, supercombo: flurryPose,
  swordfinish: f => ({ clip: 'sword', t: f.swordWind ? ramp(f.f, 12, 1, 3.99) : 5 + Math.min(1, (f.f + f._stall * 0.2) * 0.15) }),
  superstart(f, g) {
    const t = g.superFreeze > 0 ? 0 : f.f, w = f._since, S0 = CFG.SUPER_STARTUP, u = t - S0, K = STRIKE[f.superKind];   // w counts through the freeze as well: 0-40 frozen, then t runs
    if (K) return { clip: K.clip, t: t < CFG.STRIKE_AT ? (w < 26 ? ramp(w, 24, K.t[0], Math.min(K.t[1], K.t[0] + 0.99)) : ramp(w - 26, 14 + CFG.STRIKE_AT - 1, Math.min(K.t[1], K.t[0] + 0.99), K.t[1])) : t < CFG.STRIKE_AT + CFG.STRIKE_LIVE ? K.t[2] + (t - CFG.STRIKE_AT) * 0.12 : ramp(t - CFG.STRIKE_AT - CFG.STRIKE_LIVE, 16, K.t[2] + 0.6, K.t[3]) };
    switch (f.superKind) {
      case 'cannon': return { clip: 'mechcall', t: w < 10 ? 1 : w < 16 ? 2 : w < 24 ? ramp(w - 16, 8, 3, 4) : w < 40 ? 4 : t < 14 ? ramp(t, 5, 4.6, 5) : t < S0 ? ramp(t - 14, 3, 5.6, 6) : t < S0 + 22 ? 7 : ramp(t - S0 - 22, 12, 7, 7.99), dx: u >= 0 && u < 5 ? u - 5 : 0 };
      case 'beam': return t < CFG.BEAM_CHARGE ? { clip: 'cannon', t: w < 40 ? ramp(w, 34, 1, 2) : t < 12 ? 2 : ramp(t - 12, 8, 2.4, 3.99) } : t < CFG.BEAM_CHARGE + CFG.BEAM_ACTIVE ? { clip: 'cannon', t: 4 + (t % 4 < 2 ? 0 : 0.2) } : { clip: 'cannon', t: ramp(t - CFG.BEAM_CHARGE - CFG.BEAM_ACTIVE, CFG.BEAM_RECOVERY, 5, 7.99) };
      case 'climax': return u < 0 ? { clip: 'minigun', t: w < 40 ? ramp(w, 20, 1, 2) : 2, dx: t > 8 ? t % 2 : 0 } : u < CFG.CLIMAX_FRAMES ? { clip: 'minigun', t: minigunAt(u).clip, dx: -(u % 3) } : { clip: 'minigun', t: u < CFG.CLIMAX_FRAMES + 6 ? 6 : 7 };
      case 'witchtime': return { clip: 'witch', t: w < 40 ? 1 : ramp(t, 9, 1, 2) };
      case 'wrath': return { clip: 'wrath', t: w < 16 ? 1 : w < 40 ? ramp(w - 16, 8, 1.4, 2) : u < 0 ? ramp(t, 16, 2.2, 3) : u < CFG.WRATH_FRAMES + 26 ? 4 : ramp(u - CFG.WRATH_FRAMES - 26, 20, 3, 2), dy: u >= -8 && u < CFG.WRATH_FRAMES + 26 ? sway(u, 70, 0, -4) + (u >= 0 && u % 12 < 3 ? 1 : 0) : 0 };
      case 'seraph': return { clip: 'seraph', t: w < 14 ? 1 : w < 26 ? ramp(w - 14, 8, 1.4, 2) : u < 0 ? 3 : u < 4 ? 4 : ramp(u - 4, 10, 4.6, 7), dx: u < 0 && u > -8 ? t % 2 : 0 };
      case 'rampage': return { clip: 'rage', t: w < 18 ? ramp(w, 5, 0, 1) : u < 0 ? ramp(w - 18, 10, 1.3, 2) : 3, dx: u < -5 && w > 26 ? (w >> 1) % 2 : 0 };
      case 'ropeadope': return { clip: 'ropeadope', t: w < 40 ? 1 : t <= CFG.ROPE_FRAMES ? 1 + (t / 10) % 4 : 1 };
      case 'scorched': {
        const I = CFG.SCORCHED_NADE_INTERVAL, n = S0 + CFG.SCORCHED_NADES * I - 9, r = t - (S0 + CFG.SCORCHED_NADES * I + CFG.SCORCHED_ROCKET_DELAY); if (t < S0) return { clip: 'launcher', t: w < 40 ? 1 : ramp(t, 10, 1, 2) };
        if (t < n) { const k = (t - S0) % I; return { clip: 'launcher', t: k < 2 ? 3 : ramp(k - 2, 6, 2.99, 2), dx: k < 4 ? k - 4 : 0 }; }
        return { clip: 'launcher', t: t < n + 6 ? 2 : r < -14 ? ramp(t - n - 6, 22, 4, 4.99) : r < 1 ? 5 : r < 9 ? 6 : ramp(r - 9, 14, 6.3, 7), dx: r >= 0 && r < 6 ? r - 6 : 0 };
      }
      default: return { clip: 'attitude', t: w < 12 ? ramp(w, 12, 1, 2) : sway(w, 14, 2, 2.99) };
    }
  },
};
// what is left of a movement when its state ends: played out over the start of idle, dropped the moment they do anything else.
// [clip, from, to, frames, what is still held first: [clip, t, frames]]
const TAILS = { walk: ['crouch', 7, 7.99, 4], run: ['crouch', 6.5, 7.99, 6], suplexthrow: ['crouch', 6, 7.99, 22, ['ground', 3, 9, true]], gpmount: ['getup', 3, 5.99, 14], crouch: ['crouch', 6, 7.99, 7], land: ['crouch', 6.4, 7.99, 7], blockstun: ['guard', 1, 1, 4], parried: ['hit', 3, 3.99, 6], wakeuproll: ['roll', 7.4, 7.99, 4], backroll: ['roll', 7.4, 7.99, 4], kipup: ['crouch', 6, 7.99, 8],
  gassed: ['crouch', 6, 7.99, 10], crumple: ['getup', 3, 5.99, 14], clinch: ['guard', 7, 7.99, 5], throwgrab: ['guard', 7, 7.99, 6], electrified: ['getup', 4, 5.99, 12], clinched: ['hit', 6, 6.99, 8] };
// holds whose attacker the rules leave in whatever state the move ended in
const HOLD_CLIPS = { scissortake: ['scissorkick', 4], skytalon: ['skytalon', 4], kebab: ['thrust', 4] }, IMPALE = { xamora: 'extendthrust', blackwill: 'harpoonchop' };

const LAID = new Set(['launched', 'fallheavy', 'downed']);
// the painted tip of the strike in dots from the feet, facing right: [foremost x, y, x, y of a blow going up]; a rapid one has a second set for its other hand
function tipOf(f, m) { const n = f.move === m && moveClip(f.charType, f.moveName || m.anim, m.anim), q = n && ATLAS[f.charType].tips[n]; const t = f._pose ? f._pose.t : 0; return q && (q.length > 4 && (TWO[n] ? t >= (TWO[n][0] + TWO[n][1]) / 2 : t > 3 && t < 4.6) ? q.slice(4) : q); }
// where a blow is seen to land: the painted fist, foot or blade, kept inside the body it hits. b = the victim's box, p = the rules' own guess, v = the victim, whose picture may stand aside
function strikePoint(f, m, b, p, v) {
  const q = tipOf(f, m); if (!q) return p;
  const u = 2 / CFG.LENS, two = TWO[moveClip(f.charType, f.moveName || m.anim, m.anim)], i = m.launcher && !(two && f._pose && f._pose.t < two[1] - 0.5) ? 2 : 0, x = f.x + f.facing * q[i] * u, y = f.y + q[i + 1] * u, inside = (v, a, l) => Math.max(a + l * 0.15, Math.min(a + l * 0.85, v));
  const r = { x: inside(x, b.x + (v._aside || 0) * u, b.w), y: inside((m.guard === 'high' || m.spike) && !DIVES.has(moveClip(f.charType, f.moveName || m.anim, m.anim)) ? Math.min(y, b.y + b.h * 0.4) : y, b.y, b.h) };   // an overhead ends at the floor but lands on the head
  const far = (r.x - x) * f.facing / u, up = f.state !== 'attack' && f.y < CFG.FLOOR_Y - 6;   // the hitbox is kinder than the painting: the picture leans in until the limb really touches
  f._lean = [Math.max(0, Math.min(up ? 26 : 12, far)), up ? Math.max(-14, Math.min(34, (r.y - y) / u)) : 0]; return r;
}

function poseOf(f, g) {
  const now = g.frame, key = f.state + '|' + (f.moveName || '');
  if (f._key !== key || f.f < f._lf) {   // a new action (the same one again counts)
    const run = f._was === 'run' && Math.abs(f.vx) + Math.abs(f.moveV || 0) > 0.5, T = f.state === 'idle' ? (run ? ['guard', 4, 7.99, 11, ['getup', 5, 2]] : f._was === 'gassed' && f.charType === 'vesper' ? ['guard', 7, 7.99, 8] : TAILS[f._was]) : null;
    const P = f.state === 'idle' && ['attack', 'magiccombo', 'supercombo', 'swordfinish', 'slipcounter'].includes(f._was) && !T && f._pose;   // the rules let go of a strike early: its follow-through still swings home
    f._tail = f.state === 'idle' && f._was === 'execute' ? [STAND_IN[f.charType].U, 4, 7.99, 44] : T && hasClip(f.charType, T[0]) ? T : P && P.t >= 4 && P.t < 7.5 && hitAt(f.charType, P.clip) === 4 ? [P.clip, P.t, 7.99, Math.ceil((8 - P.t) * 3)] : f.state === 'idle' && f._was === 'superstart' && f._pose && f._pose.clip === 'cannon' ? [f._pose.clip, 3, 1, 14] : null;
    if (!(f.state === 'idle' && f._was === 'idle')) f._t0 = now;
    if (f.state === 'walk' || f.state === 'run') f._stride = 0;   // every first step starts from the stance
    if (f.state === 'launched') f._jug = ((f._jug == null ? -1 : f._jug) + 1) % 3;
    if (LAID.has(f.state)) { f._tossed = f._was === 'thrown' || f._was === 'suplexed'; const o = g.fighters[f === g.fighters[0] ? 1 : 0].move; f._from = ['launched', 'thrown', 'suplexed', 'executed'].includes(f._was) ? 'air' : LAID.has(f._was) || f._was === 'getup' ? 'floor' : 'stand'; f._folded = f._was === 'electrified' || f._was === 'crumple' || !!o && (o.spike || o.guard === 'high' && !o.air); }
    f._fell = f._was === 'launched' && f._bounced; f._key = key; f._was = f.state;
  }
  if (now !== f._sf) {   // in at once, out again slowly when the freeze is over
    const l = f._lean || [0, 0], o = f._off || [0, 0]; if (f.state !== 'attack' && f.state !== 'airattack' && f.state !== 'flyattack') f._lean = [0, 0]; else if (!(g.hitstop > 0)) f._lean = [l[0] * 0.92, l[1] * 0.92];
    f._off = [0, 1].map(i => o[i] + (l[i] - o[i]) * (Math.abs(l[i]) > Math.abs(o[i]) ? 0.6 : 0.2)); if (Math.abs(f._off[0]) + Math.abs(f._off[1]) < 0.4) f._off = [0, 0];
  }
  if (now !== f._sf) f._hold = f.f === f._lf && f._t0 !== now ? (f._hold || 0) + 1 : 0;   // ticks frozen on this very frame
  if (f._t0 === now) f._stall = 0; else if (f.f === f._lf && now !== f._sf) f._stall = Math.min(40, f._stall + 1);   // ticks this action has spent frozen (hitstop): the drawing creeps on through them
  f._lf = f.f; f._since = now - f._t0;
  if (f._sx != null && f._sf !== now) { const d = (f.x - f._sx) * f.facing; f._still = Math.abs(d) < 0.3 ? (f._still || 0) + 1 : 0; if (Math.abs(d) < 40) { const was = f._stride || 0, half = f.state === 'run' ? 120 : 91; f._stride = (was + d + 1820) % 1820; if ((f.state === 'run' || f.state === 'walk') && Math.floor(was / half) !== Math.floor(f._stride / half)) playSfx(f.state === 'run' ? 'run_step' : 'step', { x: f.x }); } }   // a foot comes down twice a cycle; feet follow the ground really covered, backwards too (1820 = ten walk cycles; a run never goes backwards)
  if (f.bounced && !f._bounced) f._bouncedAt = now; f._bounced = f.bounced; f._stride = f._stride || 0; f._sx = f.x; f._sf = now;

  // which way the body is drawn: nobody lying down is turned round by someone walking past, and on their feet a turn takes a step
  if (f._face !== f.facing && !['downed', 'fallheavy', 'getup'].includes(f.state)) { if (f._face && (f.state === 'idle' || f.state === 'walk')) f._turn = now; f._face = f.facing; }
  const c = g.cine && (g.cine.att === f || g.cine.vic === f) ? g.cine : null, hold = c && c.att === f && HOLD_CLIPS[c.kind];
  let r;
  if (hold) f._held = now;
  if (f.cp && !(now >= f.cp.stop) && (f.cp.force || c && f.cp.ex === c || !c && now < f.cp.till && f.state === 'idle')) r = f.cp.glide ? Object.assign({}, f.cp, { t: ramp(now - f.cp.at - (f.cp.glide[2] || 0), f.cp.glide[1], f.cp.t, f.cp.glide[0]) }) : f.cp;   // a cinematic that says exactly what it wants to see (js/supers.js)
  else if (hold) r = { clip: hasClip(f.charType, hold[0]) ? hold[0] : IMPALE[f.charType], t: hold[1] + sway(f._since, 40, 0, 0.99) };
  else if (c && c.kind === 'flatliner' && c.att === f && f.move) r = { clip: moveClip(f.charType, f.moveName || f.move.anim, f.move.anim), t: 4 + Math.min(0.99, c.f * 0.05) };   // the whole world stops on the punch
  else if (now - f._held < 9 && f.state === 'idle' && f.y >= CFG.FLOOR_Y - 4) r = { clip: 'jump', t: 7 };   // back on the floor out of an air throw
  else if (f.move && f.state !== 'suplexthrow') { r = movePose(f, g, f._stall); f._strike = r.clip; }
  else if (f._tail && f._since < f._tail[3] && !c) r = f._tail[4] && f._since < f._tail[4][2] ? { clip: f._tail[4][0], t: f._tail[4][1], flip: f._tail[4][3] } : { clip: f._tail[0], t: ramp(f._since, f._tail[3], f._tail[1], f._tail[2]) };
  else if (now - f._turn < 5 && !c && (f.state === 'idle' || f.state === 'walk')) r = { clip: 'crouch', t: 6.5 + (now - f._turn) * 0.29 };
  else r = (STATE_POSES[f.state] || STATE_POSES.idle)(f, g, c, f._stall);
  if (r.clip === 'guard' && f._tail && r.t > 5 && r.t < 6 && f.state === 'idle') r.t = 6;   // a skid has no hop in it
  if (!hasClip(f.charType, r.clip)) r = { clip: 'idle', t: 0 };
  return f._pose = r;
}
