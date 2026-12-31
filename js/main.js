// ─────────────────────────────────────────────────────────────
// Main: fixed-timestep loop (60 logic fps), hitstop / super-freeze /
// KO slow-mo gating, match flow, system keys (dummy modes, debug).
// Rounds / intro / clock / results / training upkeep live in match.js;
// the scenes (menus, pause, results screen) live in menu.js.
// ─────────────────────────────────────────────────────────────
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
// ALWAYS nearest-neighbor on the canvas→screen upscale: sprites are pixel art (incl. True Pixel
// sheets), so a bilinear screen-scale (or Retina DPR upscale) softens their chunky pixels → blur.
canvas.style.imageRendering = 'pixelated';

const pad1 = new Pad(P1_MAP);
const pad2 = new Pad(P2_MAP);

const game = {
  fighters: [
    new Fighter(CFG.STAGE_W * 0.35, 1, pad1, 'PLAYER 1', '#4fc3f7', CHARACTERS.brawler),
    new Fighter(CFG.STAGE_W * 0.65, -1, pad2, 'PLAYER 2', '#ef5350', CHARACTERS.brawler),
  ],
  hitstop: 0,
  superFreeze: 0,
  superWho: null,
  shake: 0,
  shakeDir: 0,         // directional camera-kick bias (× shake); set by the wall spike, cleared when shake ends
  slowmo: 0,
  witchTime: 0,        // Witch Time countdown (the slow-mo window)
  witchWho: null,      // the fighter who stays FULL speed during Witch Time
  frame: 0,
  matchState: 'fight',
  banner: { text: 'FIGHT!', sub: '', timer: 70 },
  dummyMode: 0,   // 0 human · 1 idle dummy · 2 stand-block dummy · 3 CPU · 4 crouch-block · 5 block-all (training)
  debug: false,
  execution: null,        // { att, vic, f, startHp } while the finisher cinematic runs
  executionKill: false,   // KO banner reads EXECUTED instead of K.O.
  counter: null,          // { att, vic, move, f } while the counter-hit cinematic runs
  flash: 0,               // white screen-flash countdown (counter-hit / KO), decays each frame
  flashMax: 0,            // the seed the live flash started from — render divides by it
  cine: null,             // ONE canned-cinematic slot: { kind:'suplex'|'groundpound'|'flatliner', att, vic, f, data }
  flatlinerKill: false,   // KO banner reads FLATLINED instead of K.O./EXECUTED
  comboKill: false,       // KO banner reads FINISHED — the back-super sword finisher
  feed: [],               // strike feed (newest first), drawn by ui.js
  koFreeze: 0,            // KO cinematic: frames the world holds on black + white silhouettes before the launch
  impactFade: 0,          // cinematic lights-down beat (meteor-elbow nuke): arena dims, bodies stay lit — big-moment pop WITHOUT the KO blackout
  muted: false,           // mirror of SFX.muted (toggled with M)
  scene: 'title',         // front-end scene: title | mode | select | loading | movelist | controls | options | bindings | fight | paused | results (menu.js)
  menu: { sel: 0, scroll: 0, t: 0, returnTo: 'mode' },
};
initMatchState(game);     // match-flow fields: mode/training, rounds, clock, stats, tally, toast (match.js)

let cpu = new CPU();

// The Write-Off: grab → 12-hit flurry (escalating) → dead-still wind-up → one
// mega haymaker into a wall splat. Pre-baked; the sequencer drives both bodies.
function startExecution(att, vic, game) {
  game.execution = { att, vic, f: 0, startHp: vic.hp };
  game.executionKill = true;
  game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);   // white POP, then the lights drop — the dim doesn't just snap on
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  vic.facing = -att.facing;
  att.setState('execute');
  vic.setState('executed');
  pushFeed('EXECUTION…', att.color);
}

const EXEC_GRAB = 20, EXEC_FLURRY = 72, EXEC_WINDUP = 30;

function runExecution(game) {
  const ex = game.execution;
  ex.f++;
  const { att, vic } = ex;
  att.f = ex.f;   // drive both anim clocks from the sequencer
  vic.f = ex.f;
  if (ex.f === 1) playSfx('exec_grab');
  if (ex.f <= EXEC_GRAB) {
    // drag them into range, slow menace (wall-safe: cornered, he eases back instead of burying them in the wall)
    cineHoldInFront(att, vic, 78, 0.15);
  } else if (ex.f <= EXEC_GRAB + EXEC_FLURRY) {
    const t = ex.f - EXEC_GRAB;
    if (t % 6 === 0) {
      spawnSpark(vic.x - vic.facing * 12, CFG.FLOOR_Y - 100 - Math.random() * 50, 'hit');
      game.shake = Math.max(game.shake, 2 + t / 12);
      vic.hp = Math.max(1, Math.round(ex.startHp * (1 - t / EXEC_FLURRY)));
      playSfx('exec_punch');
    }
  } else if (ex.f === EXEC_GRAB + EXEC_FLURRY + 1) {
    playSfx('exec_riser');
  } else if (ex.f === EXEC_GRAB + EXEC_FLURRY + EXEC_WINDUP) {
    // the release
    vic.hp = 0;
    vic.setLaunched(att.facing * 16, -11, true);
    vic.noTech = true;                       // the finisher launch is un-techable (set after setLaunched)
    att.setState('idle');
    game.execution = null;
    game.hitstop = CFG.HITSTOP_ENDER;
    game.shake = CFG.SHAKE_HEAVY + 4;
    spawnSpark(vic.x, CFG.FLOOR_Y - 120, 'hit');
    hitAs(att, 'exec_blast');
    pushFeed('EXECUTED.', '#ff5252');
  }
}

// The Counter: catch them mid-startup → flash, slip the shot, then one hard
// blow (their weapon's kind decides punch/kick) into a knockdown. Pre-baked;
// the sequencer drives both bodies, exactly like the execution above.
function startCounter(att, vic, move, game) {
  game.counter = { att, vic, move, f: 0 };
  game.flash = CFG.COUNTER_FLASH; game.flashMax = CFG.COUNTER_FLASH;
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  vic.facing = -att.facing;
  att.counterKind = move.kind;       // render.js strikeTo reads this on the blow
  att.counterCD = CFG.COUNTER_COOLDOWN;
  att.setState('slipcounter');
  vic.setState('countered');
  spawnFloatText(att.x, att.y - CFG.BODY_H - 30, 'COUNTER!', '#ffe082');
  pushFeed('COUNTER!', att.color);
  playSfx('counter_slip');
}

function runCounter(game) {
  const ex = game.counter;
  ex.f++;
  const { att, vic, move } = ex;
  att.f = ex.f;   // drive both anim clocks from the sequencer
  // the victim's clock is the sequencer's only until the blow LAUNCHES them — after that the
  // launched body simulates on its own (below), so its clock must run on its own too
  if (ex.f <= CFG.COUNTER_IMPACT) vic.f = ex.f;
  if (ex.f <= CFG.COUNTER_SLIP) {
    // hold the victim pinned in front through the slip windup (wall-safe)
    cineHoldInFront(att, vic, 70, 0.2);
  } else if (ex.f === CFG.COUNTER_IMPACT) {
    // the blow: a scaled-up version of the move they got caught throwing
    const dmg = Math.round(move.damage * CFG.COUNTER_DMG_MULT + CFG.COUNTER_BONUS);
    vic.hp = Math.max(0, vic.hp - dmg);
    game.hitstop = CFG.HITSTOP_ENDER;
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 3);
    spawnSpark(vic.x - att.facing * 16, CFG.FLOOR_Y - 110, 'hit');
    spawnSpark(vic.x - att.facing * 4, CFG.FLOOR_Y - 130, 'parry');   // gold accent — it's special
    playSfx('counter_hit');
    hitAs(att, 'hit_heavy');
    pushFeed(`COUNTER ${MOVE_LABELS[move.anim] || move.anim} — ${dmg}!`, '#ffe082');
    vic.setLaunched(att.facing * CFG.COUNTER_LAUNCH_VX, CFG.COUNTER_LAUNCH_VY, true);
    vic.noTech = vic.hp <= 0;                 // a non-lethal counter IS techable (back-roll/kip-up on landing); only a LETHAL counter can't be teched out of
  } else if (ex.f >= CFG.COUNTER_END) {
    // the release — attacker recovers, KO (if any) resolves next frame in logicStep
    att.setState('idle');
    game.counter = null;
  } else if (ex.f > CFG.COUNTER_IMPACT) {
    // follow-through: the LAUNCHED body flies under its own physics (fighter.update is gated off
    // while the counter owns the bodies) — never a launched pose frozen in place until release
    vic.update(att, game);
  }
}

// ── Cinematic harness (ONE slot for ALL canned moves) ──────────
// Modeled on execution/counter above. Each canned move (suplex / ground&pound /
// flatliner) registers a per-kind run callback in CINE_RUN; the harness drives
// both fighters' anim clocks and the body of the move clears game.cine when done.
// `lethal`: the hit that STARTED this cine already took the victim to 0 HP (combat.js applies the
// damage before branching into a finisher cine). runCine holds such a body at 0 HP for the whole
// sequence (no Math.max(1, …) clamp can revive it) and makes it untechable on release; logicStep's
// KO block waits for the slot to clear (cineOwnsBodies — combat.js), so the finisher's own banner/flags win.
function startCine(kind, att, vic, game, data) {
  game.cine = { kind, att, vic, f: 0, data: data || {}, lethal: vic.hp <= 0 };
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  vic.facing = -att.facing;
}

// Empty per-kind run stubs — filled in by the canned-move steps (suplex / G&P /
// flatliner). Each MUST eventually set both bodies' states and clear game.cine.
// The fallback clear here keeps a half-built kind from soft-locking the game.
// GERMAN SUPLEX: backward over-the-head bridge that SPIKES the victim head-first
// on the FAR side (side switch), hard untechable knockdown, big damage. Owns BOTH
// bodies AND the throw-tech read (the fighters' update() is skipped under the cine
// gate). The lethal spike leaves vic.hp possibly 0 → logicStep's KO block fires the
// shared slow-mo + flash next frame, once game.cine is cleared.
function runSuplexCine(game, ex) {
  const { att, vic } = ex;
  // THROW TECH: mash P+K in the opening frames → break the bridge, both reset.
  if (vic.techWindow > 0) {
    vic.techWindow--;
    if (vic.pad.pressed.punch && vic.pad.pressed.kick) {
      vic.pad.consume('punch'); vic.pad.consume('kick');
      const away = Math.sign(vic.x - att.x) || -vic.facing;
      vic.pushVel = away * CFG.THROW_TECH_PUSHBACK; att.pushVel = -away * CFG.THROW_TECH_PUSHBACK;
      vic.y = CFG.FLOOR_Y; vic.thrower = null;
      vic.setState(vic.stamina <= 0 ? 'gassed' : 'idle');
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      game.cine = null; game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_LIGHT);
      spawnDust(vic.x, CFG.FLOOR_Y, 8); playSfx('throw_grab');
      pushFeed('SUPLEX TECH!', vic.color);
      return;
    }
  }
  // backward over-the-head BRIDGE: interp from→to, sin arc up & over, spike behind.
  const t = Math.min(1, ex.f / CFG.SUPLEX_FRAMES);
  vic.x = vic.thrownFrom + (vic.thrownTo - vic.thrownFrom) * t;
  vic.y = CFG.FLOOR_Y - Math.sin(Math.pow(t, 0.85) * Math.PI) * CFG.SUPLEX_ARC_H;
  // the thrower side-switches with the bridge: flip to the OPPOSITE side at the apex
  if (ex.f === Math.round(CFG.SUPLEX_FRAMES * 0.5)) att.facing = -att.facing;
  if (ex.f >= CFG.SUPLEX_FRAMES) {
    vic.y = CFG.FLOOR_Y;
    vic.hp = Math.max(0, vic.hp - Math.round(CFG.SUPLEX_DMG * ((att.char && att.char.throwDmgMult) || 1)));   // grapplers (Blackwill) spike HARDER
    vic.setState('fallheavy'); vic.noTech = true; vic.thrower = null;   // spiked — untechable hard knockdown
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    game.cine = null;
    game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 5);
    spawnSpark(vic.x, CFG.FLOOR_Y - 24, 'hit'); spawnDust(vic.x, CFG.FLOOR_Y, 16);
    playSfx('throw_slam'); playSfx('body_slam');
    // lethal spike → logicStep's existing KO block fires slow-mo + flash next frame
  }
}
// GROUND & POUND entry: mount a DOWNED opponent and hand BOTH bodies to the shared
// canned-cinematic harness (kind:'groundpound'). The flurry drains the victim's
// STAMINA and deals HP (can KO). Sets the attacker's re-mount cooldown.
function startGroundPound(att, vic, game) {
  att.groundpoundCD = CFG.GROUNDPOUND_COOLDOWN;
  att.setState('gpmount');
  vic.setState('gpmounted');
  vic.invuln = 0;            // pinned + owned by the sequencer — no stray hits reach them anyway
  // total → the gpmount/gpmounted sprite sheets scale start→finish across the whole sequence
  // (mount → flurry → dismount), so a looped stab segment plays out in sync with the hits.
  startCine('groundpound', att, vic, game, { total: CFG.GP_MOUNT + CFG.GP_FLURRY + CFG.GP_OUT });   // the harness owns both bodies + faces them from here
  playSfx('throw_grab');
  pushFeed('MOUNT!', att.color);
}

// Ground & Pound: mount → 4 hammerfists that DRAIN STAMINA + deal HP (can KO),
// then dismount and re-seat the victim DOWNED on the floor for oki (true okizeme).
function runGroundPoundCine(game, ex) {
  const { att, vic } = ex;
  // MASH OUT: fresh presses (any button / a direction tap) build escape — cross the
  // threshold and the victim SHOVES the mount off early, denying the remaining
  // hammerfists. Same feel as the clinch mash; pads sample every frame, so this
  // works mid-cine for humans AND the CPU. They still re-seat downed (oki continues).
  if (ex.f > CFG.GP_MOUNT && vic.hp > 0) {
    const p = vic.pad;
    let pressed = 0;
    for (const b of ['punch', 'kick', 'jump', 'super']) if (p.pressed[b]) { p.consume(b); pressed++; }
    if (p.tapDir !== 0) pressed++;
    if (pressed > 0) ex.mash = (ex.mash || 0) + CFG.CLINCH_MASH_PER_PRESS * pressed;
    if (ex.mash >= CFG.GP_ESCAPE_THRESHOLD) {
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      att.pushVel = -att.facing * 7;                       // bucked off the mount
      vic.setState(vic.stamina <= 0 ? 'gassed' : 'downed'); // still floored — you denied hits, not the oki
      spawnDust(vic.x, CFG.FLOOR_Y, 10);
      game.shake = Math.max(game.shake, CFG.SHAKE_MED);
      playSfx('clinch_break');
      pushFeed('SHOVED OFF!', vic.color);
      game.cine = null;
      return;
    }
  }
  if (ex.f <= CFG.GP_MOUNT) {
    // seat onto the body, slow menace (no damage) — wall-clamped so a cornered body never slides into the wall margin
    vic.x = cineClampX(vic.x + (att.x + att.facing * 40 - vic.x) * 0.2);
  } else if (ex.f <= CFG.GP_MOUNT + CFG.GP_FLURRY) {
    const t = ex.f - CFG.GP_MOUNT;
    if (t % CFG.GP_BEAT === 1) {   // 4 hammerfists across the flurry
      vic.stamina = Math.max(0, vic.stamina - CFG.GROUNDPOUND_DRAIN_PER_HIT);
      vic.hp -= CFG.GROUNDPOUND_DMG_PER_HIT;                                     // now it HURTS
      vic.hitFlash = CFG.HIT_FLASH;                                             // white pop per hammerfist
      spawnSpark(vic.x + att.facing * 26, CFG.FLOOR_Y - 26 - Math.random() * 14, 'hit', 1);
      spawnBlood(vic.x + att.facing * 26, CFG.FLOOR_Y - 34, att.facing, 4);
      game.shake = Math.max(game.shake, 4);
      game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_LIGHT);
      hitAs(att, 'hit_med');
      hitAs(att, 'body_blow');
      if (vic.hp <= 0) {   // a hammerfist FINISHED them → dismount + KO (logicStep's KO block fires next frame)
        vic.hp = 0;
        att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
        vic.setLaunched(att.facing * 4, -7, true); vic.noTech = true;
        spawnBlood(vic.x, CFG.FLOOR_Y - 70, att.facing, 22);
        game.cine = null;
      }
    }
  } else if (ex.f >= CFG.GP_MOUNT + CFG.GP_FLURRY + CFG.GP_OUT) {
    // dismount → attacker recovers; victim re-seated DOWNED with a fresh floor timer
    // so the knockdown game continues (true oki) — if they survived the flurry.
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    vic.setState(vic.stamina <= 0 ? 'gassed' : 'downed');
    spawnDust(vic.x, CFG.FLOOR_Y, 8);
    game.cine = null;
    pushFeed('GROUND & POUND!', att.color);
  }
}
// CHAINSAW RIP entry (Blackwill's P+K command grab — his clinch replacement): he grabs
// you, revs, and SAWS. Modeled on the ground&pound: canned cine, mash to shove him off.
function beginChainsawRip(att, vic, game) {
  att.setState('sawgrab');
  vic.setState('sawgrabbed');
  vic.invuln = 0;
  vic.y = CFG.FLOOR_Y; vic.vx = 0; vic.vy = 0;
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false;   // the grab owns the body (mirrors every other cine start)
  startCine('chainsaw', att, vic, game, { total: CFG.SAW_GRAB_FRAMES + CFG.SAW_TICKS * CFG.SAW_TICK_EVERY + 12 });
  // facing AFTER startCine (it re-derives facing): on stacked bodies (equal x) the tie breaks toward
  // STAGE CENTRE — never toward the wall he's backed into, which would hold the victim inside it.
  att.facing = Math.sign(vic.x - att.x) || (att.x < CFG.STAGE_W / 2 ? 1 : -1);
  vic.facing = -att.facing;
  sawHoldOnBlade(att, vic);
  playSfx('throw_grab');
  playSfx('chainsaw_rev');
  pushFeed('CHAINSAW RIP!!', att.color);
}

// Held on the blade, a blade-length in front of him. Cornered (no room in front), HE gives ground
// instead: he's nudged off the wall so the victim is pinned AT the wall, never inside it.
function sawHoldOnBlade(att, vic) {
  const reach = att.facing * (CFG.BODY_W + 14);
  const want = att.x + reach, at = cineClampX(want);
  if (at !== want) att.x = cineClampX(at - reach);
  vic.x = at;
}

// CHAINSAW RIP: grab/rev beat → saw bites (blood + shake per tooth) → hurl away.
// The victim MASHES to shove him off early (same feel/mechanics as the GP mash-out).
function runChainsawCine(game, ex) {
  const { att, vic } = ex;
  sawHoldOnBlade(att, vic); holdSfx('chainsaw_loop', { x: att.x, vol: 0.55 });   // held on the blade (wall-safe)
  vic.y = CFG.FLOOR_Y;
  // MASH OUT: fresh presses build escape — shove him off, deny the remaining teeth.
  if (ex.f > CFG.SAW_GRAB_FRAMES && vic.hp > 0) {
    const p = vic.pad;
    let pressed = 0;
    for (const b of ['punch', 'kick', 'jump', 'super']) if (p.pressed[b]) { p.consume(b); pressed++; }
    if (p.tapDir !== 0) pressed++;
    if (pressed > 0) ex.mash = (ex.mash || 0) + CFG.CLINCH_MASH_PER_PRESS * pressed;
    if (ex.mash >= CFG.SAW_ESCAPE_THRESHOLD) {
      const away = Math.sign(vic.x - att.x) || -vic.facing;
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      att.pushVel = -away * 7;
      vic.setState(vic.stamina <= 0 ? 'gassed' : 'idle');
      vic.pushVel = away * CFG.CLINCH_BREAK_PUSHBACK;
      game.shake = Math.max(game.shake, CFG.SHAKE_MED);
      playSfx('clinch_break');
      pushFeed('SHOVED OFF!', vic.color);
      game.cine = null;
      return;
    }
  }
  if (ex.f > CFG.SAW_GRAB_FRAMES && ex.f <= CFG.SAW_GRAB_FRAMES + CFG.SAW_TICKS * CFG.SAW_TICK_EVERY) {
    const t = ex.f - CFG.SAW_GRAB_FRAMES;
    if (t % CFG.SAW_TICK_EVERY === 1) {   // a tooth bites
      vic.hp -= CFG.SAW_TICK_DMG;
      vic.hitFlash = CFG.HIT_FLASH;
      spawnBlood(vic.x - att.facing * 6, CFG.FLOOR_Y - CFG.BODY_H * 0.55, att.facing, 8, 1);
      spawnSpark(vic.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, 'hit', 1);
      game.shake = Math.max(game.shake, 4);
      game.hitstop = Math.max(game.hitstop, 3);
      playSfx('saw_bite', { x: vic.x });
      if (vic.hp <= 0) {   // sawed to death → hurl the body, KO flow takes it
        vic.hp = 0;
        att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
        vic.setLaunched(att.facing * CFG.SAW_HURL_VX, CFG.SAW_HURL_VY, true); vic.noTech = true;
        spawnBlood(vic.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, att.facing, 24, 2);
        game.cine = null;
      }
    }
  } else if (ex.f >= ex.data.total) {
    // done sawing → the ENDER IS A CHOICE (grappler decision, King-style):
    //   hold BACK  = toss them OVER THE SHOULDER — side switch (corner escape / corner PUT)
    //   otherwise  = hurl them downfield with contempt (corner carry)
    const heldUp = att.pad.held.up;   // UP = ripped skyward: he keeps them, and the juggle is his
    const heldBack = !heldUp && (att.facing === 1 && att.pad.held.left) || (att.facing === -1 && att.pad.held.right);
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    if (heldUp) { show(att, null, 'massacre', 7, { keep: 18 }); vic.setLaunched(att.facing * 2, -17, true); cutLine(att.x, CFG.FLOOR_Y - 100, att.facing, 60, 84, 1.3, -1.4, 14, '#ff8a1e'); spawnBlood(vic.x, CFG.FLOOR_Y - 120, 0, 26, 2); playSfx('chainsaw_rip'); pushFeed('RIPPED SKYWARD!', att.color); }
    else if (heldBack) {
      // corner case: no room behind him → he steps FORWARD by the shortfall so the toss still SWITCHES
      // sides (else the victim spawns in the wall, clamps onto his x, and separateBodies' P1/P2 slot
      // tie-break decides who ends up cornered). With room behind him this is the plain 50px yank.
      const backLimit = att.facing === 1 ? CFG.WALL_L + CFG.BODY_W / 2 : CFG.WALL_R - CFG.BODY_W / 2;
      const shortfall = (backLimit - (att.x - att.facing * 50)) * att.facing;   // > 0 → the toss point is inside the wall
      if (shortfall > 0) att.x = cineClampX(att.x + att.facing * shortfall);
      vic.x = cineClampX(att.x - att.facing * 50);         // yanked past him
      vic.setLaunched(-att.facing * CFG.SAW_HURL_VX, CFG.SAW_HURL_VY, true);
      att.facing = -att.facing;                            // he turns to watch them fly
      pushFeed('TOSSED ASIDE!', att.color);
    } else {
      vic.setLaunched(att.facing * CFG.SAW_HURL_VX, CFG.SAW_HURL_VY, true);
    }
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY);
    spawnBlood(vic.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, att.facing, 14, 2);
    playSfx('throw_slam');
    game.cine = null;
  }
}

// THE FLATLINER entry: a just-frame overhand connected clean (combat.js diverted here
// out of the blast branch). Hand BOTH bodies to the shared cine harness (kind:'flatliner').
// White flash + a SMALL impact hitstop ONLY — runFlatlinerCine OWNS the full freeze via
// its own ex.f<=FLATLINER_FREEZE branch (setting game.hitstop=FLATLINER_FREEZE here too
// would double-count: logicStep returns early while hitstop>0, so ex.f wouldn't advance).
function beginFlatliner(att, vic, game) {
  game.flash = CFG.FLATLINER_FLASH; game.flashMax = CFG.FLATLINER_FLASH;
  vic.noTech = true;
  game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_LIGHT);   // small impact pop — NOT the full freeze (that's runFlatlinerCine's job)
  game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 4);
  spawnSpark(vic.x - att.facing * 10, CFG.FLOOR_Y - 150, 'hit');
  spawnSpark(vic.x - att.facing * 2, CFG.FLOOR_Y - 130, 'parry');   // gold accent — it's special
  spawnFloatText(vic.x, vic.y - CFG.BODY_H - 30, 'FLATLINE!', '#fff59d');
  startCine('flatliner', att, vic, game);   // faces both bodies; sets att/vic states below
  att.setState('attack'); att.move = MOVES.overhand; att.moveName = 'overhand';   // hold the overhand connect; sequencer drives att.f
  vic.setState('hitstun');                                                        // snapped-back recoil, frozen on the fist — then BLASTED flying on release
  playSfx('flatliner_freeze');
  pushFeed('THE FLATLINER!!', att.color);
}

// THE FLATLINER cinematic: dead-still freeze on the connected fist, then the body
// folds straight down into a heap — one-punch KO. The release drops vic.hp to 0 and
// re-seats both bodies; logicStep's KO block fires the shared slow-mo + flash next frame.
function runFlatlinerCine(game, ex) {
  const { att, vic } = ex;
  if (ex.f === 1) { playSfx('flatline_contact'); duckMusic(0.35, 500); spawnBlood(vic.x, CFG.FLOOR_Y - 150, att.facing, 16); }   // spurt on the connect
  if (ex.f <= CFG.FLATLINER_FREEZE) {
    // frozen on the connected fist — keep the victim pinned where the punch met them (wall-safe)
    cineHoldInFront(att, vic, 60, 0.12);
  } else if (ex.f === CFG.FLATLINER_FREEZE + 1) {
    playSfx('flatliner_drop');
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY);
  } else if (ex.f >= CFG.FLATLINER_END) {
    // the release — one-punch KO: the body is BLASTED clean off its feet in a spray
    // of blood and flies. Un-techable; logicStep's KO block fires the slow-mo + flash.
    vic.hp = 0;
    const away = att.facing;
    vic.setLaunched(away * 18, -13.5, true); vic.noTech = true;   // sent FLYING, can't tech death
    spawnBlood(vic.x, CFG.FLOOR_Y - 130, away, 48);               // the money gout, trails behind the body
    spawnBlood(vic.x, CFG.FLOOR_Y - 80, away, 20);
    spawnSpark(vic.x, CFG.FLOOR_Y - 130, 'blood');
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    game.flatlinerKill = true;                // KO banner reads 'FLATLINED.'
    game.cine = null;
    game.slowmo = CFG.FLATLINER_SLOWMO;       // ride out into the KO slow-mo
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 5);
    game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_MED);
    playSfx('flatliner_ko');
  }
}

// SUPER COMBO (back+super): the starter punch landed → an inescapable, accelerating
// 16-hit teleport flurry (the attacker zips around the victim hitting from all angles),
// then a 3-swipe SWORD finisher that KILLS. Owns both bodies via the shared cine harness.
function startSuperCombo(att, vic, game) {
  // pin the victim off the walls so BOTH orbit sides always have room (no on-top-of-them clamp in the corner)
  const vicX = Math.max(CFG.WALL_L + 40 + CFG.COMBO_RADIUS, Math.min(CFG.WALL_R - 40 - CFG.COMBO_RADIUS, vic.x));
  openCine('supercombo', att, vic, game, {
    startHp: vic.hp, vicX, x0: vic.x, hits: 0, phase: 'flurry',
    nextHit: CFG.COMBO_START_DELAY, interval: CFG.COMBO_START_INTERVAL, poseF0: 0,
    swipe: 0, swordAt: 0,
  });
  att.comboStrike = 'punch'; spawnBlood(vic.x, CFG.FLOOR_Y - 96, att.facing, 16);
  pushFeed('SUPER COMBO!!', att.color);
}

function runSuperComboCine(game, ex) {
  const { att, vic, data } = ex;
  vic.x = TO(ex.f, 0, 6, data.x0, data.vicX); vic.y = CFG.FLOOR_Y;   // pin the victim; the attacker orbits them
  if (data.hits === 0 && ex.f < data.nextHit) show(att, ex, 'katana', TO(ex.f, 0, 7, 4, 5.9)); else if (att.cp && data.phase === 'flurry') att.cp = null;   // the blade follows through first
  att.f = Math.max(0, ex.f - data.poseF0);  // strike/swipe pose animates from each teleport/swipe

  if (data.phase === 'flurry') {
    if (data.hits < CFG.COMBO_HITS && ex.f >= data.nextHit) {
      data.hits++;
      const side = (data.hits % 2 === 0) ? 1 : -1;
      const aerial = (data.hits % 3 === 0);
      const ghostX = att.x, ghostY = att.y;                          // afterimage from the vacated spot
      ghost(att, '#8fe4ff'); playSfx('arc_blink', { x: ghostX, vol: 0.7 });
      att.comboStrike = (data.hits % 2 === 0) ? 'kick' : 'punch'; placeStrike(att, vic, side, aerial, data.hits);
      data.poseF0 = ex.f; att.f = 0;                                // reset NOW so hitstop freezes the new strike, not the old blur
      vic.hp = Math.max(1, Math.round(data.startHp * (1 - data.hits / (CFG.COMBO_HITS + 5))));   // chunk them low (sword finishes)
      spawnSpark(vic.x + (Math.random() - 0.5) * 44, CFG.FLOOR_Y - 80 - Math.random() * 70, 'hit', 1);
      spawnElectric(ghostX, ghostY - CFG.BODY_H * 0.5, 5);           // teleport streak off the old spot
      spawnDust(att.x, CFG.FLOOR_Y, 4);
      game.shake = Math.max(game.shake, 3 + data.hits * 0.4);
      game.hitstop = Math.max(game.hitstop, 2);                       // hold the readable strike cell on every teleport hit
      playSfx(data.hits % 2 === 0 ? 'hit_heavy2' : 'hit_med');
      data.interval = Math.max(CFG.COMBO_MIN_INTERVAL, data.interval - CFG.COMBO_ACCEL);
      data.nextHit = ex.f + Math.round(data.interval);
    } else if (data.hits >= CFG.COMBO_HITS && ex.f >= data.nextHit) {
      // → the SWORD finisher: reappear beside them and draw the blade
      data.phase = 'sword'; data.poseF0 = ex.f; data.swipe = 0; data.swordAt = ex.f + CFG.SWORD_WINDUP;
      att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, vic.x - att.facing * 80));
      att.y = CFG.FLOOR_Y; att.facing = Math.sign(vic.x - att.x) || att.facing;
      att.setState('swordfinish'); att.swordWind = true;   // blade RAISED through the windup (the slash only plays on a real swipe)
      game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY);
      game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_MED);
      playSfx('whoosh_heavy'); ex.back = null; ex.dark = 0.8;
    } else ex.back = data.hits > 3 ? rushIn(vic, '#5a1a14') : null;
    ex.cam = { z: 3, on: 'vic', k: 0.15 };
  } else {   // sword: 3 slashes, the last one KILLS
    const at = data.swordAt - ex.f, plant = n => {   // on the side the next cut comes from, blade already back, before it swings
      ghost(att, '#ff5a3a'); const side = n % 2 === 1 ? -1 : 1; att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, data.vicX + side * (front(att, 'sword', 5) - 28))); att.y = n >= CFG.SWORD_SWIPES ? CFG.FLOOR_Y - 52 : CFG.FLOOR_Y; att.facing = -side; spawnElectric(att.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, 5); playSfx('arc_blink', { x: att.x, vol: 0.6 });
    };
    if (data.swipe === 0 && ex.f === data.poseF0 + 1) plant(1); else if (data.swipe > 0 && at === 9) plant(data.swipe + 1); if (data.swipe === CFG.SWORD_SWIPES - 1 && at >= 0 && at <= 4) att.y = CFG.FLOOR_Y - 13 * at;   // the last one comes down with him
    const wait = data.swipe === 0 ? CFG.SWORD_WINDUP : 9; show(att, ex, 'sword', at > 0 && at <= wait ? TO(at, wait, 0, data.swipe === 0 ? 1 : 2, 3.99) : 4 + Math.min(2.3, (ex.f - data.poseF0) * 0.42));
    ex.cam = { z: data.swipe >= 2 && at < 10 ? 4 : 3, on: 'vic', dy: data.swipe >= 2 ? -16 : 0, k: 0.16 };
    if (data.swipe < CFG.SWORD_SWIPES && ex.f >= data.swordAt) {
      data.swipe++; data.poseF0 = ex.f; att.f = 0; att.swordWind = false;   // a real swipe → freeze the contact cell immediately
      const last = data.swipe >= CFG.SWORD_SWIPES;
      show(att, ex, 'sword', 4.4); spawnDust(att.x, CFG.FLOOR_Y, 4);
      cutLine(att.x, att.y - 96, att.facing, D(front(att, 'sword', 5) + 10), last ? 40 : 62, last ? -2.6 : -2.2, last ? 0.05 : 0.7, last ? 16 : 11, '#ff3a1e');
      const cy = CFG.FLOOR_Y - 110;
      spawnSpark(vic.x, cy + (Math.random() - 0.5) * 70, 'parry');   // bright slash flash
      spawnBlood(vic.x, cy, att.facing, last ? 44 : 14);
      game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + (last ? 6 : 2));
      game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : CFG.HITSTOP_MED);
      playSfx(last ? 'katana_redline' : 'hit_heavy');
      if (!last) {
        vic.hp = Math.max(1, vic.hp - Math.round(data.startHp * 0.12));
        data.swordAt = ex.f + CFG.SWORD_SWIPE_FRAMES;
      } else {
        // FINISH HIM — DECAPITATION: the head flies off as a physics object, body goes headless
        vic.hp = 0;
        vic.setLaunched(att.facing * 9, -8, true); vic.noTech = true;
        vic.decapitated = true;
        const hx = vic.x, hy = CFG.FLOOR_Y - CFG.BODY_H + 14;
        spawnHead(hx, hy, att.facing * (10 + Math.random() * 7), -14 - Math.random() * 4, '#e8c39e', vic.color);
        spawnBlood(hx, hy + 14, att.facing, 54);    // the neck geyser
        spawnBlood(hx, hy + 14, -att.facing, 26);
        spawnSpark(hx, hy, 'parry');
        game.hitstop = 14; game.sil = '#c8201c'; game.slowmo = Math.max(game.slowmo, 20); att.y = CFG.FLOOR_Y; show(att, ex, 'sword', 5, { keep: 74, glide: [6.6, 26, 16] }); lookAt(game, att, 3, 50); duckMusic(0.35, 600);
        att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
        game.comboKill = true;
        game.cine = null;
        pushFeed('DECAPITATED!!', att.color);
      }
    }
  }
}

// MAGIC PUNCH COMBO payoff: the player's jab→cross→uppercut→cross STARTER (fighter.js + combat.js)
// lands its final cross, which hands both bodies here. A short automatic teleport flurry — the
// attacker blinks around the locked victim landing MAGIC_COMBO_HITS, then LEAVES them standing in
// hitstun (no launch) so the player can immediately flow into another combo. No KO finisher: if the
// flurry's damage happens to be lethal it just resolves as a normal launch K.O.
function startMagicCombo(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 40 + CFG.MAGIC_COMBO_RADIUS, Math.min(CFG.WALL_R - 40 - CFG.MAGIC_COMBO_RADIUS, vic.x));
  startCine('magiccombo', att, vic, game, {
    vicX, hits: 0, nextHit: CFG.MAGIC_COMBO_DELAY, interval: CFG.MAGIC_COMBO_INTERVAL, poseF0: 0,
  });
  att.setState('magiccombo'); att.comboStrike = 'punch'; att.punchChain = 0;
  vic.setState('executed');
  // locked body (cinematic) — clear any lingering side-spike/electric/wall arming so it can't leak
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_LIGHT);
  game.flash = Math.max(game.flash, 8); game.flashMax = Math.max(game.flashMax, 8);
  spawnSpark(vic.x, CFG.FLOOR_Y - 110, 'hit', 2);
  playSfx('hit_heavy');
  pushFeed('AUTO-COMBO!!', att.color);
}

function runMagicComboCine(game, ex) {
  const { att, vic, data } = ex;
  vic.x = data.vicX; vic.y = CFG.FLOOR_Y;   // pin the victim; the attacker orbits + teleports
  att.f = Math.max(0, ex.f - data.poseF0);

  if (data.hits < CFG.MAGIC_COMBO_HITS && ex.f >= data.nextHit) {
    data.hits++;
    const last = data.hits >= CFG.MAGIC_COMBO_HITS;
    const side = (data.hits % 2 === 0) ? 1 : -1;          // alternate flanks
    const aerial = (data.hits % 2 === 0);                 // every other hit from above
    const r = CFG.MAGIC_COMBO_RADIUS * (0.72 + (data.hits % 2) * 0.2);
    const ghostX = att.x, ghostY = att.y;                 // afterimage off the vacated spot
    att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, vic.x + side * r));
    att.y = aerial ? CFG.FLOOR_Y - 68 : CFG.FLOOR_Y;
    att.facing = Math.sign(vic.x - att.x) || att.facing;
    att.comboStrike = (data.hits % 2 === 0) ? 'kick' : 'punch';
    data.poseF0 = ex.f;
    vic.hp -= CFG.MAGIC_COMBO_DMG;
    spawnSpark(vic.x + (Math.random() - 0.5) * 44, CFG.FLOOR_Y - 80 - Math.random() * 70, 'hit', 1);
    spawnElectric(ghostX, ghostY - CFG.BODY_H * 0.5, 5); if (att.charType === 'brawler') playSfx('arc_blink', { x: ghostX, vol: 0.6 });  // teleport streak off the old spot
    spawnDust(att.x, CFG.FLOOR_Y, 4);
    spawnBlood(vic.x, CFG.FLOOR_Y - 100, att.facing, last ? 22 : 8);
    game.shake = Math.max(game.shake, 4 + data.hits);
    game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : 4);
    playSfx(data.hits % 2 === 0 ? 'hit_heavy2' : 'hit_med');
    data.interval = Math.max(CFG.MAGIC_COMBO_MIN_INTERVAL, data.interval - CFG.MAGIC_COMBO_ACCEL);
    data.nextHit = ex.f + Math.round(data.interval);
    if (vic.hp <= 0) {   // flurry was lethal → plain launch K.O. (no special finisher)
      vic.hp = 0;
      vic.setLaunched(att.facing * 7, -11, true); vic.noTech = true;
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      game.cine = null;
    }
  } else if (data.hits >= CFG.MAGIC_COMBO_HITS && ex.f >= data.nextHit) {
    // DONE — reappear beside them and LEAVE them standing in hitstun (no launch) → set up more combos
    att.x = Math.max(CFG.WALL_L + CFG.BODY_W / 2, Math.min(CFG.WALL_R - CFG.BODY_W / 2, vic.x - att.facing * CFG.MAGNET_DIST));
    att.y = CFG.FLOOR_Y; att.facing = Math.sign(vic.x - att.x) || att.facing;
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    att.swordReady = CFG.SWORD_FOLLOWUP_WINDOW;   // open the back-kick → sword-combo window
    vic.setState('hitstun'); vic.stunFrames = CFG.MAGIC_COMBO_END_HITSTUN; vic.vx = 0; vic.vy = 0;
    vic.comboHits = 0;   // a fresh combo opportunity opens
    game.hitstop = Math.max(game.hitstop, 4);
    game.cine = null;
  }
}

// SWORD COMBO followup: a BACK KICK thrown out of the auto-combo (combat.js, swordReady window) hands
// both bodies here — a snappy 2-slash sword combo drenched in blood whose FINAL slash SIDE-SPIKES the
// victim flat across the stage (a wall splat there can finish them). Owns both bodies via the harness.
function startSwordCombo(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, vic.x));
  startCine('swordcombo', att, vic, game, { vicX, swipe: 0, swordAt: CFG.SWORD_COMBO_WINDUP, poseF0: 0 });
  att.setState('swordfinish'); att.swordWind = true; att.swordReady = 0;
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_MED);
  game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY);
  game.flash = Math.max(game.flash, 8); game.flashMax = Math.max(game.flashMax, 8);
  playSfx('whoosh_heavy');
  pushFeed('SWORD COMBO!!', att.color);
}

function runSwordComboCine(game, ex) {
  const { att, vic, data } = ex;
  vic.x = data.vicX; vic.y = CFG.FLOOR_Y;
  att.f = Math.max(0, ex.f - data.poseF0);

  if (data.swipe < CFG.SWORD_COMBO_SWIPES && ex.f >= data.swordAt) {
    data.swipe++; data.poseF0 = ex.f; att.f = 0; att.swordWind = false;   // a real swipe → freeze the contact cell immediately
    const last = data.swipe >= CFG.SWORD_COMBO_SWIPES;
    const side = data.swipe % 2 === 1 ? -1 : 1;   // teleport to alternating flanks for each slash
    att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, data.vicX + side * 84));
    att.y = CFG.FLOOR_Y; att.facing = Math.sign(data.vicX - att.x) || att.facing;
    spawnElectric(att.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, 5);   // teleport streak off the new spot
    spawnDust(att.x, CFG.FLOOR_Y, 4);
    const cy = CFG.FLOOR_Y - 110;
    spawnSpark(vic.x, cy + (Math.random() - 0.5) * 70, 'parry');         // bright slash flash
    // A LOT of blood splatter — gouts from both sides of the cut
    spawnBlood(vic.x, cy, att.facing, last ? 60 : 42);
    spawnBlood(vic.x, cy + 22, -att.facing, last ? 40 : 26);
    spawnBlood(vic.x, cy - 18, att.facing, 22);
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + (last ? 6 : 2));
    game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : CFG.HITSTOP_MED);
    playSfx('hit_heavy');
    if (!last) {
      vic.hp = Math.max(1, vic.hp - CFG.SWORD_COMBO_DMG);
      data.swordAt = ex.f + CFG.SWORD_SWIPE_FRAMES;
    } else {
      // FINAL slash → SIDE SPIKE: blast them dead-flat across the stage (a wall splat there can finish)
      vic.hp = Math.max(1, vic.hp - CFG.SWORD_COMBO_DMG);   // floored so the side-spike always plays
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      const away = Math.sign(vic.x - att.x) || att.facing;
      vic.receiveSideSpike(away, game);   // sets 'launched' + the flat-flight window
      game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
      game.shake = Math.max(game.shake, CFG.SIDESPIKE_WALL_SHAKE);
      game.cine = null;
      pushFeed('SIDE SPIKE!!', att.color);
    }
  }
}

// KILLER TANGO (Vesper forward-super): a teleport knife-slash rush around the locked victim, then
// she reappears in front and unloads a point-blank double-pistol blast that SIDE-SPIKES them flat.
function startTango(att, vic, game) {
  const vicX = Math.max(CFG.WALL_L + 40 + CFG.TANGO_RADIUS, Math.min(CFG.WALL_R - 40 - CFG.TANGO_RADIUS, vic.x));
  openCine('tango', att, vic, game, { vicX, x0: vic.x, hits: 0, nextHit: CFG.TANGO_DELAY, interval: CFG.TANGO_INTERVAL, poseF0: 0 });
  att.setState('magiccombo'); att.comboStrike = 'punch';   // reuse the teleport-strike pose
  spawnBlood(vic.x, CFG.FLOOR_Y - 100, att.facing, 12); pushFeed('KILLER TANGO!!', att.color);
}
function runTangoCine(game, ex) {
  const { att, vic, data } = ex;
  if (letGo(ex, game)) return;
  vic.x = TO(ex.f, 0, 5, data.x0, data.vicX); vic.y = CFG.FLOOR_Y; ex.cam = { z: 3, on: 'vic', k: 0.15 };
  att.f = Math.max(0, ex.f - data.poseF0);
  if (data.hits < CFG.TANGO_HITS && ex.f >= data.nextHit) {
    data.hits++;
    const last = data.hits >= CFG.TANGO_HITS;
    const side = (data.hits % 2 === 0) ? 1 : -1;
    const aerial = (data.hits % 2 === 0);
    const ghostX = att.x, ghostY = att.y; ghost(att, '#a65cff'); att.cp = null;
    att.comboStrike = (data.hits % 2 === 0) ? 'kick' : 'punch'; placeStrike(att, vic, side, aerial, data.hits);
    data.poseF0 = ex.f;
    vic.hp = Math.max(1, vic.hp - 22);
    const cy = CFG.FLOOR_Y - 100;
    spawnSpark(vic.x, cy + (Math.random() - 0.5) * 60, 'parry');
    spawnBlood(vic.x, cy, att.facing, last ? 30 : 12);          // knife slashes draw blood
    spawnElectric(ghostX, ghostY - CFG.BODY_H * 0.5, 4);        // teleport streak
    spawnDust(att.x, CFG.FLOOR_Y, 4);
    game.shake = Math.max(game.shake, 4 + data.hits);
    game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : 4);
    playSfx('glass_step', { x: att.x }); playSfx(data.hits % 2 === 0 ? 'stab_heavy' : 'stab_light');
    cutLine(vic.x - att.facing * 26, cy + rnd(-16, 16), att.facing, 44, 22, data.hits % 2 ? -2.4 : 2.2, data.hits % 2 ? 0.6 : -0.8, 8, '#a65cff');
    data.interval = Math.max(2, data.interval - 0.5);
    data.nextHit = ex.f + Math.round(data.interval);
  } else if (data.hits >= CFG.TANGO_HITS && ex.f >= data.nextHit) {
    // FINISHER: the room goes black, both pistols come up level, one breath, then the blast that sends them flat across the stage
    if (data.aim == null) {
      data.aim = ex.f; ghost(att, '#a65cff'); const reach = front(att, 'climax', 2) + 44, s = Math.abs(CFG.WALL_R - vic.x) > Math.abs(vic.x - CFG.WALL_L) ? -1 : 1;   // from the wall's side, so the flight is long
      att.x = cineClampX(vic.x + s * reach); att.facing = -s; att.y = CFG.FLOOR_Y;
    }
    const n = ex.f - data.aim, u = 2 / CFG.LENS; ex.dark = 0.88; ex.cam = { z: n < 6 ? 3 : 4, on: 'mid', dy: -22, k: 0.3 }; show(att, ex, 'climax', TO(n, 0, 4, 1.4, 2)); show(vic, ex, 'hit', 5.3);
    if (n < 11) return;
    ex.dark = null; show(att, ex, 'climax', 3); ex.cam = { z: 2, on: 'mid', k: 0.12 };
    finalBlow(ex, game, 34, { freeze: 9, slow: 18, sil: '#a65cff', sfx: 'tango_double_tap', y: CFG.FLOOR_Y - 130, after: 30 });
    for (const y of [-80, -88]) punchLine(att.x + att.facing * front(att, 'climax', 2), CFG.FLOOR_Y + y * u, vic.x + att.facing * 60, CFG.FLOOR_Y + y * u, 9, '#c070ff'); spawnBlood(vic.x, CFG.FLOOR_Y - 110, att.facing, 26);
    vic.receiveSideSpike(att.facing, game); pushFeed('PERFECTO!!', att.color);
  }
}

// Generic VESPER slash-flurry cinematic — used by the dive-grab (3 slashes), slide tackle (2,
// launches high), tele-slash (2), and the slash→thrust→rising aerial rave (3). opts =
// { hits, launchVy, aerial, label }. She blinks around the locked victim slashing, last hit LAUNCHES.
// per-combo visual identity so each auto-combo reads as a DISTINCT move (slash-line colour + signature burst).
const SLASH_STYLES = {
  rave:    { slash: 'rgba(150,230,255,0.95)', spark: 'parry', extra: 'electric' },   // AERIAL RAVE — icy cyan + blue crackle
  skyhook: { slash: 'rgba(255,196,110,0.95)', spark: 'hit',   extra: 'blast' },      // SKYHOOK — orange fireball
  triple:  { slash: 'rgba(206,160,255,0.95)', spark: 'parry', extra: 'electric' },   // TRIPLE SLASH — violet
  iaido:   { slash: 'rgba(255,244,196,0.95)', spark: 'parry', extra: 'gold' },       // IAIDO — gold katana flash
  rising:  { slash: 'rgba(255,150,170,0.95)', spark: 'hit',   extra: 'blast' },      // RISING SLASH — hot pink
};
function startSlashCombo(att, vic, game, opts) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 70, Math.min(CFG.WALL_R - 70, vic.x));
  startCine('slashcombo', att, vic, game, { vicX, hits: 0, total: opts.hits || 3, launchVy: opts.launchVy || -13, aerial: !!opts.aerial, overhead: !!opts.overhead, style: opts.style || 'rave', nextHit: 4, interval: 5, poseF0: 0 });
  att.setState('magiccombo'); att.comboStrike = 'punch';
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, 5); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x, CFG.FLOOR_Y - 110, 'parry', 1); playSfx('knife_combo');   // the knife-combo activation sting
  if (opts.label) pushFeed(opts.label + '!!', att.color);
}
function runSlashComboCine(game, ex) {
  const { att, vic, data } = ex;
  const vy0 = data.aerial ? CFG.FLOOR_Y - 96 - data.hits * 16 : CFG.FLOOR_Y;
  vic.x = data.vicX; vic.y = vy0;
  att.f = Math.max(0, ex.f - data.poseF0);
  if (data.hits < data.total && ex.f >= data.nextHit) {
    data.hits++;
    const last = data.hits >= data.total;
    const side = (data.hits % 2 === 0) ? 1 : -1;
    const ghostX = att.x, ghostY = att.y;
    att.x = Math.max(CFG.WALL_L + 40, Math.min(CFG.WALL_R - 40, vic.x + side * (88 + (data.hits % 2) * 26)));
    att.y = data.aerial ? vy0 : CFG.FLOOR_Y;
    att.facing = Math.sign(vic.x - att.x) || att.facing;
    data.poseF0 = ex.f;
    // rushdown buff: the auto-combo cuts hit harder too. Floored at 1 so the launch always plays — unless
    // the TRIGGER hit was already lethal (ex.lethal): then the body stays at 0 (no HP-bar flicker back to 1)
    // and the final cut's launch gets the KO knockback (setLaunched reads hp <= 0).
    vic.hp = ex.lethal ? 0 : Math.max(1, vic.hp - 40);
    const cy = vy0 - 80;
    const st = SLASH_STYLES[data.style] || SLASH_STYLES.rave;
    spawnSpark(vic.x, cy, st.spark); spawnBlood(vic.x, cy, att.facing, last ? 28 : 12);
    // ONE slash crescent PER HIT (sequenced by the per-hit interval), in this combo's signature colour;
    // the finisher's is bigger. Alternating diagonal so a multi-hit string reads as separate strokes.
    const sa = (data.hits % 2 === 0) ? 0.7 : -0.7;
    spawnSlashFx(vic.x, cy, sa, last ? 184 : 150, st.slash);
    if (st.extra === 'electric') spawnElectric(vic.x, cy, 5);
    else if (st.extra === 'blast') spawnBlast(vic.x, cy);
    else spawnSpark(vic.x, cy, 'parry', 2);   // gold flash (iaido)
    spawnElectric(ghostX, ghostY - CFG.BODY_H * 0.5, 3); spawnDust(att.x, CFG.FLOOR_Y, 3);
    game.shake = Math.max(game.shake, 4 + data.hits);
    game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : 3);
    if (data.style === 'iaido') playSfx('glass_step', { x: att.x }); playSfx('slash_combo_' + (1 + (data.hits - 1) % 3));   // cycle the 3 sword-combo swings across the flurry
    if (last) playSfx('stab_heavy');                        // the launching cut rips deep
    data.nextHit = ex.f + data.interval;
    if (last) {
      if (data.overhead) {
        // SKYHOOK: drag them DIRECTLY ABOVE her and pop straight up so the ↑K up-uzi catches them.
        att.x = Math.max(CFG.WALL_L + CFG.BODY_W / 2, Math.min(CFG.WALL_R - CFG.BODY_W / 2, vic.x));
        att.y = CFG.FLOOR_Y;
        vic.x = att.x;
        att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
        vic.setLaunched(0, data.launchVy, true);   // straight up, directly overhead
      } else {
        // FINISHER: launch them up for the juggle, hand control back.
        att.x = Math.max(CFG.WALL_L + CFG.BODY_W / 2, Math.min(CFG.WALL_R - CFG.BODY_W / 2, vic.x - att.facing * 64));
        att.y = CFG.FLOOR_Y; att.facing = Math.sign(vic.x - att.x) || att.facing;
        att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
        vic.setLaunched(att.facing * 3, data.launchVy, true);
      }
      game.cine = null;
    }
  }
}

// clamp an x into the playable arena (body-center bounds)
function cineClampX(x) { return Math.max(CFG.WALL_L + CFG.BODY_W / 2, Math.min(CFG.WALL_R - CFG.BODY_W / 2, x)); }
// Ease `vic` toward `dist` px in front of `att` (lerp k). Cornered — no room for that gap before the
// wall — the ATTACKER eases back instead, so neither body is ever held inside the wall margin
// (fighter.update's wall clamp is gated off while a sequencer owns the bodies).
function cineHoldInFront(att, vic, dist, k) {
  const want = att.x + att.facing * dist, at = cineClampX(want);
  if (at !== want) att.x = cineClampX(att.x + (at - att.facing * dist - att.x) * k);
  vic.x = cineClampX(vic.x + (at - vic.x) * k);
}

// ── #2 SCISSOR TAKEDOWN (air ↑K command grab): Vesper stays FROZEN AIRBORNE while the victim is
// thrown straight DOWN into a hard ground spike, then she drops.
function startScissorTake(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 70, Math.min(CFG.WALL_R - 70, vic.x));
  startCine('scissortake', att, vic, game, { vicX });
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, 5); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x, CFG.FLOOR_Y - 120, 'parry', 1); playSfx('throw_grab');
  pushFeed('SCISSOR TAKEDOWN!!', att.color);
}
function runScissorTakeCine(game, ex) {
  const { att, vic, data } = ex;
  // Vesper is held FROZEN airborne the entire takedown (she only drops once the victim is slammed).
  att.x = cineClampX(data.vicX - att.facing * 30); att.y = CFG.FLOOR_Y - CFG.SCISSOR_AIR_H; att.vx = 0; att.vy = 0;
  if (ex.f < CFG.SCISSOR_FRAMES) {
    vic.x = data.vicX; vic.y = CFG.FLOOR_Y - 132; vic.vx = 0; vic.vy = 0;   // gripped UP in the scissor
    if (ex.f === 2) playSfx('whoosh_heavy');
  } else if (ex.f < CFG.SCISSOR_FRAMES + CFG.SCISSOR_HANG) {
    const t = (ex.f - CFG.SCISSOR_FRAMES) / CFG.SCISSOR_HANG;   // 0..1 — he FLIES into the ground while she hangs
    vic.x = data.vicX; vic.y = (CFG.FLOOR_Y - 132) + 132 * (t * t); vic.vx = 0; vic.vy = 0;
    if (ex.f === CFG.SCISSOR_FRAMES) spawnSlashFx(vic.x, CFG.FLOOR_Y - 132, Math.PI / 2, 150);
  } else {
    vic.hp = Math.max(0, vic.hp - CFG.SCISSOR_DMG);
    vic.y = CFG.FLOOR_Y;
    const away = Math.sign(vic.x - att.x) || att.facing;
    vic.setState('fallheavy'); vic.noTech = true;   // hard untechable slam (matches the suplex spike)
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 5); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    spawnSpark(vic.x, CFG.FLOOR_Y - 20, 'hit', 2); spawnDust(vic.x, CFG.FLOOR_Y, 16); spawnBlood(vic.x, CFG.FLOOR_Y - 30, away, 18);
    playSfx('body_slam'); playSfx('throw_slam');
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');   // she drops now (the floor-snap lands her next frame)
    game.cine = null;
  }
}

// ── TALON SNATCH — Xamora's winged command grab (P+K): she hoists the foe overhead on the staff,
// holds them at the apex, then SLAMS them straight down into an untechable ground spike. The unblockable
// that cracks a turtle. Mirrors the scissor takedown harness; reuses receiveSpike for the slam.
function startTalonSnatch(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 70, Math.min(CFG.WALL_R - 70, vic.x));
  startCine('talonsnatch', att, vic, game, { vicX });
  att.setState('idle');         // frozen grab pose (placeholder — a winged-hoist pose can be authored later)
  vic.setState('executed');     // gripped/locked
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, 5); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x, CFG.FLOOR_Y - 130, 'parry', 1); playSfx('throw_grab');
  pushFeed('TALON SNATCH!!', att.color);
}
function runTalonSnatchCine(game, ex) {
  const { att, vic, data } = ex;
  // she stays planted a staff-length back, holding them up; pinned each frame (physics is gated off)
  att.x = cineClampX(data.vicX - att.facing * 56); att.y = CFG.FLOOR_Y; att.vx = 0; att.vy = 0;
  const PEAK = CFG.TALON_LIFT_H;
  if (ex.f < CFG.TALON_FRAMES) {
    // LIFT: haul the victim up off the floor toward the apex (ease-out)
    const t = ex.f / CFG.TALON_FRAMES;
    vic.x = data.vicX; vic.y = CFG.FLOOR_Y - PEAK * (1 - (1 - t) * (1 - t)); vic.vx = 0; vic.vy = 0;
    if (ex.f === 2) playSfx('whoosh_heavy');
  } else if (ex.f < CFG.TALON_FRAMES + CFG.TALON_HANG) {
    // HANG: gripped at the apex, just before the slam
    vic.x = data.vicX; vic.y = CFG.FLOOR_Y - PEAK; vic.vx = 0; vic.vy = 0;
    if (ex.f === CFG.TALON_FRAMES) spawnSlashFx(vic.x, CFG.FLOOR_Y - PEAK, Math.PI / 2, 150);
  } else {
    // SLAM: untechable ground spike. receiveSpike drives vy DOWN + sets noTech + bounce + FX (calls setLaunched).
    vic.hp = Math.max(0, vic.hp - CFG.TALON_DMG);
    const away = Math.sign(vic.x - att.x) || att.facing;
    vic.receiveSpike(CFG.TALON_SPIKE_VY, away, game);
    vic.noTech = true;   // re-assert (receiveSpike already set it; explicit, matches the KO/scissor path)
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 5); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    spawnSpark(vic.x, CFG.FLOOR_Y - 20, 'hit', 2); spawnDust(vic.x, CFG.FLOOR_Y, 16); spawnBlood(vic.x, CFG.FLOOR_Y - 30, away, 18);
    playSfx('body_slam'); playSfx('throw_slam');
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');   // she regains control
    game.cine = null;                                     // RELEASE the gate (required, or soft-lock)
    pushFeed('SLAMMED!!', vic.color);
  }
}

// ── SKY TALON — Xamora's AIR command grab (air ↑K): she snatches a jumping foe at her talons, hangs a beat
// (winged), then HURLS them straight into the ground (untechable). Mirrors the scissor-takedown harness.
function startSkyTalon(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 70, Math.min(CFG.WALL_R - 70, vic.x));
  startCine('skytalon', att, vic, game, { vicX });
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, 5); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x, CFG.FLOOR_Y - CFG.SKYTALON_GRIP_H, 'parry', 1); playSfx('throw_grab');
  pushFeed('SKY TALON!!', att.color);
}
function runSkyTalonCine(game, ex) {
  const { att, vic, data } = ex;
  // she hovers (winged) the whole grab, holding the foe up at her talons — frozen airborne, zeroed velocity.
  att.x = cineClampX(data.vicX - att.facing * 36); att.y = CFG.FLOOR_Y - CFG.SKYTALON_AIR_H; att.vx = 0; att.vy = 0;
  if (ex.f < CFG.SKYTALON_FRAMES) {
    vic.x = data.vicX; vic.y = CFG.FLOOR_Y - CFG.SKYTALON_GRIP_H; vic.vx = 0; vic.vy = 0;   // gripped up at her talons
    if (ex.f === 2) playSfx('whoosh_heavy');
  } else if (ex.f < CFG.SKYTALON_FRAMES + CFG.SKYTALON_HANG) {
    const t = (ex.f - CFG.SKYTALON_FRAMES) / CFG.SKYTALON_HANG;   // 0..1 — HURLED into the ground while she hangs
    vic.x = data.vicX; vic.y = (CFG.FLOOR_Y - CFG.SKYTALON_GRIP_H) + CFG.SKYTALON_GRIP_H * (t * t); vic.vx = 0; vic.vy = 0;
    if (ex.f === CFG.SKYTALON_FRAMES) spawnSlashFx(vic.x, CFG.FLOOR_Y - CFG.SKYTALON_GRIP_H, Math.PI / 2, 150);
  } else {
    vic.hp = Math.max(0, vic.hp - CFG.SKYTALON_DMG);
    vic.y = CFG.FLOOR_Y;
    const away = Math.sign(vic.x - att.x) || att.facing;
    vic.setState('fallheavy'); vic.noTech = true;   // hard untechable slam (matches the scissor takedown)
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 5); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    spawnSpark(vic.x, CFG.FLOOR_Y - 20, 'hit', 2); spawnDust(vic.x, CFG.FLOOR_Y, 16); spawnBlood(vic.x, CFG.FLOOR_Y - 30, away, 18);
    playSfx('body_slam'); playSfx('throw_slam');
    att.y = CFG.FLOOR_Y; att.vx = 0; att.vy = 0;
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');   // she drops to the floor + regains control
    game.cine = null;
    pushFeed('SLAMMED!!', vic.color);
  }
}

// ── #7 EXECUTION (thrust→hamstring→pistol): Vesper steps back and fires 3 shots into the LOCKED
// kneeling victim; the last shot tumbles him.
function startExecution3(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 90, Math.min(CFG.WALL_R - 90, vic.x));
  startCine('exec3', att, vic, game, { vicX, shots: 0, nextShot: CFG.EXEC3_DELAY });
  att.x = cineClampX(vicX - att.facing * CFG.EXEC3_STEPBACK); att.y = CFG.FLOOR_Y;
  att.setState('execpistol');   // stepped-back, pistol leveled
  vic.setState('execkneel');    // locked kneeling
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  pushFeed('EXECUTION...', att.color);
}
function runExecution3Cine(game, ex) {
  const { att, vic, data } = ex;
  vic.x = data.vicX; vic.y = CFG.FLOOR_Y; vic.vx = 0; vic.vy = 0;   // pinned kneeling
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  if (ex.f >= data.nextShot && data.shots < 3) {
    data.shots++;
    const last = data.shots >= 3;
    const mx = att.x + att.facing * 42, my = CFG.FLOOR_Y - 118;
    spawnSpark(mx, my, 'hit', 1);
    spawnBlood(vic.x, CFG.FLOOR_Y - 92, att.facing, last ? 22 : 9);
    game.shake = Math.max(game.shake, last ? CFG.SHAKE_HEAVY + 2 : CFG.SHAKE_MED);
    game.hitstop = Math.max(game.hitstop, last ? CFG.HITSTOP_ENDER : CFG.HITSTOP_MED);
    playSfx('pistol_shot');
    if (!last) { vic.hp = Math.max(1, vic.hp - CFG.EXEC3_DMG); data.nextShot = ex.f + CFG.EXEC3_INTERVAL; }
    else {
      vic.hp = Math.max(1, vic.hp - CFG.EXEC3_DMG);   // floor at 1 — the WALL SPIKE impact is the kill, not the shot
      vic.receiveSideSpike(att.facing, game);          // the last shot BLASTS him flat into the wall (wall-spike)
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      game.cine = null;
      pushFeed('EXECUTED.', att.color);
    }
  }
}

// ── #8 SKEET (thrust→hamstring→back-K): kick the victim UP into the air, then blast the 'clay' with the shotgun.
function startSkeet(att, vic, game) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 80, Math.min(CFG.WALL_R - 80, vic.x));
  startCine('skeet', att, vic, game, { vicX });
  att.x = cineClampX(vicX - att.facing * 80); att.y = CFG.FLOOR_Y;
  att.setState('skeetkick');
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  pushFeed('SKEET!!', att.color);
}
function runSkeetCine(game, ex) {
  const { att, vic, data } = ex;
  att.x = cineClampX(data.vicX - att.facing * 80); att.y = CFG.FLOOR_Y;
  const h = ex.f < CFG.SKEET_KICK_FRAME ? 0 : CFG.SKEET_AIR_H0 + (ex.f - CFG.SKEET_KICK_FRAME) * CFG.SKEET_RISE;
  vic.x = data.vicX; vic.y = CFG.FLOOR_Y - h; vic.vx = 0; vic.vy = 0;
  if (ex.f === CFG.SKEET_KICK_FRAME) {
    vic.hp = Math.max(1, vic.hp - CFG.SKEET_KICK_DMG);
    spawnSpark(vic.x, CFG.FLOOR_Y - 70, 'hit', 1); game.shake = Math.max(game.shake, CFG.SHAKE_MED); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_MED);
    playSfx('hit_heavy'); att.setState('shotgun');   // pull the shotgun, aim up at the clay
  }
  if (ex.f >= CFG.SKEET_BLAST_FRAME) {
    vic.hp = Math.max(0, vic.hp - CFG.SKEET_BLAST_DMG);
    vic.gibArmed = 90;   // a lethal shotgun blast GIBS (the shared KO block decapitates)
    vic.setLaunched(att.facing * CFG.SKEET_BLAST_VX, CFG.SKEET_BLAST_VY, true); vic.noTech = true;
    spawnBlast(vic.x, vic.y - CFG.BODY_H * 0.4); spawnSpark(vic.x, vic.y - 40, 'hit', 2); spawnBlood(vic.x, vic.y - 40, att.facing, 22);
    spawnShell(att.x - att.facing * 4, CFG.FLOOR_Y - CFG.BODY_H * 0.62, -att.facing * 2.4, -6);
    game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 4); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    game.flash = Math.max(game.flash, 8); game.flashMax = Math.max(game.flashMax, 8);
    playSfx('shotgun_blast');
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    game.cine = null;
    pushFeed('SKEET SHOOT!!', att.color);
  }
}

// ── #5/#6 AUTO 2-HIT KICKS: gunkick → front-flip HEEL SPIKE (down); heelshot → SIDE KICK (shove back).
function startKickCombo(att, vic, game, opts) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const vicX = Math.max(CFG.WALL_L + 60, Math.min(CFG.WALL_R - 60, vic.x));
  startCine('kickcombo', att, vic, game, { vicX, kind: opts.kind, dmg: opts.dmg, pushVx: opts.pushVx, total: CFG.KICKFOLLOW_WINDUP });   // total → lets a sprite play its full sheet across the cine
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  if (opts.kind === 'heelspike') { att.setState('flipheel'); att.x = cineClampX(vicX - att.facing * 16); }
  else { att.setState('sidekick'); att.x = cineClampX(vicX - att.facing * 60); }
  att.y = CFG.FLOOR_Y;
  if (opts.label) pushFeed(opts.label + '!', att.color);
}
function runKickComboCine(game, ex) {
  const { att, vic, data } = ex;
  if (!data.spiked) { vic.x = data.vicX; vic.vx = 0; vic.vy = 0; }   // pin the victim only until the hit lands
  if (data.kind === 'heelspike') {
    att.y = CFG.FLOOR_Y;   // stay grounded & planted — the sprite carries the whole flip/kick now (no engine arc or reposition)
    const total = data.total || CFG.KICKFOLLOW_WINDUP;
    const spikeNow = ex.f >= 9;   // the heel lands here (anim.js holds the flip until then)
    const doSpike = () => {
      data.spiked = true;
      vic.hp = Math.max(0, vic.hp - data.dmg);
      const away = att.facing;
      vic.receiveSpike(CFG.AXEKICK_SPIKE_VY, away, game);
      spawnSpike(vic.x, away); spawnSpark(vic.x, CFG.FLOOR_Y - 30, 'hit', 2); spawnDust(vic.x, CFG.FLOOR_Y, 12);
      game.shake = Math.max(game.shake, CFG.SHAKE_HEAVY + 2); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
      playSfx('spike');
    };
    // After contact the spiked body SIMULATES (fighter.update is gated off during cines — without this it
    // hangs SPIKE_LIFT px up, frozen, until the flip ends). Andromeda is released the moment the body first
    // meets the floor (the bounce) — the same bounce-juggle/oki window she had when the release came first
    // and the body fell after; the flip-heel sheet's last few follow-through frames are trimmed for it.
    if (!data.spiked) { vic.y = CFG.FLOOR_Y; if (spikeNow) doSpike(); }
    else vic.update(att, game);
    const floored = data.spiked && (vic.bounced || vic.state !== 'launched');
    if (ex.f >= total || floored) { if (!data.spiked) doSpike(); att.setState(att.stamina <= 0 ? 'gassed' : 'idle'); game.cine = null; }   // animation finished / body floored → release
  } else {
    att.x = cineClampX(data.vicX - att.facing * 56); att.y = CFG.FLOOR_Y; vic.y = CFG.FLOOR_Y;
    if (ex.f >= CFG.KICKFOLLOW_WINDUP) {
      vic.hp = Math.max(0, vic.hp - data.dmg);
      const away = att.facing;
      spawnSpark(vic.x, CFG.FLOOR_Y - 92, 'hit', 1); game.shake = Math.max(game.shake, CFG.SHAKE_MED); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_MED);
      playSfx('hit_heavy2');
      vic.setLaunched(away * (data.pushVx || 14), -3, true);   // a flat shove back
      att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
      game.cine = null;
    }
  }
}

// ── SHISH KEBAB (slash→slash→thrust): the thrust impales the victim and CARRIES them into the wall, pinning them.
function startKebab(att, vic, game, label) {
  att.facing = Math.sign(vic.x - att.x) || att.facing;
  const wallX = att.facing === 1 ? CFG.WALL_R - CFG.BODY_W / 2 : CFG.WALL_L + CFG.BODY_W / 2;
  startCine('kebab', att, vic, game, { reach: IMPALE[att.charType] ? front(att, IMPALE[att.charType], 4) - 18 : CFG.KEBAB_REACH, wallX, vicX0: vic.x, into: -att.facing });   // into = direction the pinned body faces (into the stage)
  vic.setState('executed');
  vic.sideSpikeFrames = 0; vic.pendingElectric = 0; vic.electrified = 0; vic.wallSpiked = false; vic.noTech = false;
  game.hitstop = Math.max(game.hitstop, 5); game.flash = Math.max(game.flash, 6); game.flashMax = Math.max(game.flashMax, 6);
  spawnSpark(vic.x, CFG.FLOOR_Y - 110, 'hit', 1); playSfx('stab_light');
  pushFeed(label || 'SHISH KEBAB!!', att.color);
}
function runKebabCine(game, ex) {
  const { att, vic, data } = ex;
  if (ex.f < CFG.KEBAB_CARRY_FRAMES) {
    // CARRY: drag the impaled victim toward the wall; Vesper stays a blade-length behind, thrust held.
    const t = ex.f / CFG.KEBAB_CARRY_FRAMES;
    vic.x = data.vicX0 + (data.wallX - data.vicX0) * t; vic.y = CFG.FLOOR_Y - 36; vic.vx = 0; vic.vy = 0;
    att.x = cineClampX(vic.x - att.facing * data.reach); att.y = CFG.FLOOR_Y; ex.back = rushSide(att.facing, RIM[att.charType]);
    if (ex.f % 3 === 0) spawnBlood(vic.x, CFG.FLOOR_Y - CFG.BODY_H * 0.5, att.facing, 4);
  } else {
    // PIN: slam them into the wall — a manual WALL SPIKE (the cine owns the bodies, so set it directly).
    vic.x = data.wallX; vic.facing = data.into; vic.vx = 0; vic.vy = 0;
    vic.y = CFG.FLOOR_Y - CFG.SIDESPIKE_LIFT;
    vic.hp = Math.max(0, vic.hp - CFG.KEBAB_DMG);
    vic.setState('wallsplat'); vic.f = 0; vic.wallSpiked = true;   // → the slow blood-slide down the wall
    game.shake = Math.max(game.shake, CFG.SIDESPIKE_WALL_SHAKE); game.hitstop = Math.max(game.hitstop, CFG.HITSTOP_ENDER);
    game.flash = Math.max(game.flash, 8); game.flashMax = Math.max(game.flashMax, 8);
    spawnRumble(data.wallX + data.into * 12, vic.y - CFG.BODY_H * 0.3, data.into);
    spawnBlood(data.wallX + data.into * 14, vic.y - CFG.BODY_H * 0.2, data.into, 38);
    for (let i = 0; i < 5; i++) spawnStain(data.wallX + data.into * 6, CFG.FLOOR_Y - CFG.BODY_H * (0.25 + i * 0.12), true);
    playSfx('wall_spike'); playSfx('stab_heavy');
    att.x = cineClampX(data.wallX - att.facing * data.reach); att.y = CFG.FLOOR_Y;
    att.setState(att.stamina <= 0 ? 'gassed' : 'idle');
    game.cine = null;
    pushFeed('PINNED!!', vic.color);
  }
}

const CINE_RUN = { suplex: runSuplexCine, groundpound: runGroundPoundCine, chainsaw: runChainsawCine, flatliner: runFlatlinerCine, supercombo: runSuperComboCine, magiccombo: runMagicComboCine, swordcombo: runSwordComboCine, tango: runTangoCine, slashcombo: runSlashComboCine, scissortake: runScissorTakeCine, exec3: runExecution3Cine, skeet: runSkeetCine, kickcombo: runKickComboCine, kebab: runKebabCine, talonsnatch: runTalonSnatchCine, skytalon: runSkyTalonCine, ...SUPER_CINE };

function runCine(game) {
  const ex = game.cine;
  ex.f++;
  ex.att.f = ex.f; if (!ex.data || !ex.data.spiked) ex.vic.f = ex.f;   // drive both anim clocks; once a mid-cine hit has landed, let the victim's clock run on its own
  CINE_RUN[ex.kind](game, ex);        // per-kind body sets states/dmg + clears game.cine when done
  ex.att.x = cineClampX(ex.att.x); ex.vic.x = cineClampX(ex.vic.x);
  // LETHAL LATCH: a cine entered on a killing blow can't bring the body back — its Math.max(1, …)
  // damage clamps (flurries floored so the finisher always plays) are pinned back to 0 every frame,
  // and the released corpse can't tech its own death (set after the release's setLaunched).
  if (ex.lethal && ex.vic.hp > 0) ex.vic.hp = 0;
  if (ex.lethal && game.cine !== ex) ex.vic.noTech = true;
}

// Fresh bodies + a clean arena. EVERY round start goes through here (match start, the next
// round, a training reset). keepMeter: meter carries between rounds (CFG.ROUND_KEEP_METER)
// and across training resets; installs (rampage, Witch Time) and everything else reset.
function resetRound(keepMeter) {
  const meters = game.fighters.map(f => f.meter);
  for (const f of game.fighters) f.reset();
  if (keepMeter) game.fighters.forEach((f, i) => { f.meter = meters[i]; });
  Projectiles.length = 0;
  Particles.length = 0;
  Slashes.length = 0; Scenery.length = 0; game.sil = null; game.lens = null; stopSfx('minigun_fire_loop', 0.01); stopSfx('chainsaw_loop', 0.05);
  FloatTexts.length = 0;
  clearStains();   // fresh arena each round (clears decals + the ring-buffer cursor)
  Heads.length = 0;   // clear severed heads
  Shells.length = 0;  // clear ejected shotgun shells
  UIState.trail = [game.fighters[0].stats.maxHp, game.fighters[1].stats.maxHp];
  game.hitstop = 0;
  game.superFreeze = 0;
  game.superWho = null;
  game.shake = 0;
  game.slowmo = 0;
  game.witchTime = 0;
  game.witchWho = null;
  game.execution = null;
  game.executionKill = false;
  game.counter = null;
  game.flash = 0;
  game.flashMax = 0;
  game.cine = null;
  game.flatlinerKill = false;
  game.comboKill = false;
  game.koFreeze = 0;
  game.impactFade = 0;
  game.feed = [];
  for (const f of game.fighters) f.trailHist = [];
  cpu = new CPU();
  game.matchState = 'fight';
  game.banner = { text: '', sub: '', timer: 0 };
  roundBegin();          // match.js: clock, intro banner + lock (or training placement)
  pad1.flush(); pad2.flush();   // nothing held across the reset reads as a fresh press
}

// A brand-new MATCH: round 1, zeroed round wins + stats, then a fresh round.
function resetMatch() {
  matchBegin();          // match.js: rounds-to-win / clock snapshot from SETTINGS, stats
  resetRound(false);
  if (game.training) game.banner = { text: 'TRAINING', sub: 'Esc  training menu   ·   Backspace  reset position', timer: 100, born: game.frame };
}

// System keys (digits + Backspace) are TRAINING-ONLY: in versus a stray '5' would hand both
// players a super and '1'-'4' would rewrite who controls P2 mid-match. The queue is still
// drained every fight frame in every mode. A key rebound onto a pad button is never a system key.
function handleSystemKeys() {
  while (KeyQueue.length) {
    const code = KeyQueue.shift();
    if (!game.training || isBoundKey(code)) continue;
    if (code === 'Digit0') { game.debug = !game.debug; showToast('HITBOXES ' + (game.debug ? 'ON' : 'OFF')); }
    if (code === 'Digit1') game.dummyMode = 0;
    if (code === 'Digit2') game.dummyMode = 1;
    if (code === 'Digit3') game.dummyMode = 2;
    if (code === 'Digit4') { game.dummyMode = 3; cpu = new CPU(); }
    if (code === 'Digit5') for (const f of game.fighters) f.meter = CFG.MAX_METER;
    if (code === 'Backspace') trainingReset();
  }
}

function dummyInputs() {
  const [f1, f2] = game.fighters;
  if (game.timeUp) return {};             // TIME! — both bodies go neutral
  if (game.dummyMode === 1) return {};   // stands there and takes it
  if (game.dummyMode === 3) return game.intro > 0 ? {} : cpu.update(f2, f1, game);   // it fights back (not during the round intro)
  // blockers: hold away from P1. 2 = stand-block (lows still land, by design), 4 = crouch-block
  // (overheads / jump-ins land), 5 = block-all (reads the incoming height — training only)
  const away = Math.sign(f2.x - f1.x) || 1;
  const s = away === 1 ? { right: true } : { left: true };
  if (game.dummyMode === 4 || (game.dummyMode === 5 && dummyWantsLow(f1, f2))) s.down = true;
  return s;
}

const SUPER_CALL = { brawler: 'meka', vesper: 'andromeda', xamora: 'xamora', giiiooo: 'giiiooo', blackwill: 'blackwill' };   // each has their own sting
function logicStep() {
  watchSounds(game);   // cues.js: whatever changed since the last tick is heard now
  // GAMEPADS (input.js): poll once per logic tick, BEFORE anything reads input — menus
  // drain the Arrow/Enter/Escape codes it queues, the pads OR in the held state it writes.
  if (typeof pollGamepads === 'function') pollGamepads();
  // global: M toggles mute, V toggles the CRT scanlines — in ANY scene (pulled
  // before the scene branch drains the queue so the menu doesn't eat them)
  // (a key the player REBOUND onto a pad button is a game input, not a toggle). Each shows a toast.
  for (let i = KeyQueue.length - 1; i >= 0; i--) {
    const c = KeyQueue[i];
    if ((c === 'KeyM' || c === 'KeyV') && isBoundKey(c)) continue;
    if (c === 'KeyM') { KeyQueue.splice(i, 1); game.muted = toggleMute(); showToast(game.muted ? 'SOUND OFF' : 'SOUND ON'); }
    else if (c === 'KeyV') { KeyQueue.splice(i, 1); const r = retroToggle(); showToast('SCANLINES ' + (retroIsOn(r) ? 'ON' : 'OFF')); }   // canvas stays pixelated either way
  }
  if (game.toast && --game.toast.t <= 0) game.toast = null;
  // RENDER INTERP: capture each body's position at the START of this tick (unconditionally,
  // so it stays correct through freezes AND cinematics where update() doesn't run) — render()
  // lerps prev→current between logic ticks for smooth motion on >60Hz displays.
  // Under slow motion a body only moves on every other tick: `half` tells the renderer which half of that
  // move this is, so it glides through both instead of stepping at 30 a second.
  const still = game.scene !== 'fight' || game.hitstop > 0 || game.koFreeze > 0 || game.superFreeze > 0, skip = (game.frame + 1) % 2 === 0;
  for (const f of game.fighters) {
    const slow = !still && (game.slowmo > 1 || (game.witchTime > 1 && game.witchWho !== f));
    f.half = slow ? (skip ? 1 : 0) : null;
    if (f.half !== 1) { f.prevX = f.x; f.prevY = f.y; }
  }
  // SCENE layer (menu.js): title / mode / select / options / controls / move-list / pause /
  // results run their own step and never touch the fight. In the fight, a pause keypress
  // (Esc / P — not Enter, it sits beside P2's super) lifts us to the pause screen first.
  if (game.scene !== 'fight') {
    menuStep(game);
    // control just returned to the fight (select, resume, rematch…): re-sync the pads to the
    // physical keys so the key that confirmed the menu can't leak in as a frame-1 jab/jump.
    if (game.scene === 'fight') { pad1.flush(); pad2.flush(); }
    return;
  }
  if (consumePauseKey()) { openPause(game); return; }

  game.frame++;
  handleSystemKeys();
  statsStep();                          // match.js: damage / combo / parry tallies for the results screen
  if (game.training) trainingStep();    // match.js: never KO, refills, infinite meter

  // Pads sample EVERY logic frame — including DURING the freezes — so taps register
  // their edges and fill the buffers instead of being eaten. `frozen` keeps the press
  // buffers and tap windows from ticking down mid-freeze (KO freeze is a freeze too).
  // After TIME! both pads read neutral (the round is decided; nobody swings at the bell).
  const frozen = game.superFreeze > 0 || game.hitstop > 0 || game.koFreeze > 0;
  pad1.update(game.timeUp ? {} : undefined, frozen);
  pad2.update(game.timeUp || game.dummyMode !== 0 ? dummyInputs() : undefined, frozen);
  // round over (after the slow-mo): jump skips the beat — read BEFORE the bodies update (match.js)
  if (game.matchState === 'ko' && !(game.slowmo > 0) && !(game.koFreeze > 0)) roundSkipInput();

  // KO FREEZE-FRAME: the whole world holds on black with white silhouettes (render.js)
  // for a beat, THEN releases into the launch. Nothing updates — a hard freeze (but pads
  // were already sampled above, so a tap inside the beat survives it).
  if (game.koFreeze > 0) { if (--game.koFreeze === 0) { playSfx('ko_iron_bell'); for (const f of game.fighters) if (f.hp <= 0) voiceSfx(f, 'ko'); duckMusic(0.32, 800); } return; }
  if (game.banner && game.banner.timer > 0 && game.matchState !== 'ko') game.banner.timer--;
  game.shake = Math.max(0, game.shake - 0.6);
  if (game.shake === 0) game.shakeDir = 0;   // directional kick lives only as long as the shake
  if (game.flash > 0) game.flash--;
  if (game.impactFade > 0) game.impactFade--;   // ticks through hitstop (like flash) so the lights-down beat spans the freeze then eases off
  updateFx();

  // ROUND INTRO ('ROUND N' → 'FIGHT!'): bodies locked in idle, nothing else advances.
  if (game.intro > 0) { introStep(); return; }

  // cinematic super flash: world holds its breath
  if (game.superFreeze > 0) {
    const who = game.superWho;
    if (who && who.superKind === 'cannon') { if (game.superFreeze === 15) playSfx('mech_descent', { x: who.x }); if (game.superFreeze === 1) { playSfx('mech_stomp', { x: who.x }); game.shake = 14; spawnDust(who.x - who.facing * 150, CFG.FLOOR_Y, 14); } }
    game.superFreeze--;
    if (game.superFreeze === 0) { game.superWho = null; if (who && who.superKind === 'beam') playSfx('overdrive_coil', { x: who.x }); }
    return;
  }
  // hitstop: the time-freeze beat on contact (clamped — nothing legit exceeds the super freeze)
  if (!(game.hitstop > 0)) game.sil = null;
  if (game.hitstop > 0) {
    game.hitstop = Math.min(game.hitstop, CFG.SUPER_FREEZE);
    game.hitstop--;
    return;
  }
  // KO slow-mo: run logic every other frame
  if (game.slowmo > 0) {
    game.slowmo--;
    if (game.frame % 2 === 0) return;
  }

  // execution cinematic: the world stops for the kill
  if (game.execution) {
    runExecution(game);
    return;
  }
  // counter-hit cinematic: same deal — the slip and the blow own both bodies
  if (game.counter) {
    runCounter(game);
    return;
  }
  // canned cinematic (suplex / ground&pound / flatliner): one gate, the harness
  // drives both bodies. MUST sit after the freeze/execution/counter gates and
  // before f1/f2.update so the fighters' own update() can't fight the sequencer.
  if (game.cine) {
    runCine(game);
    return;
  }

  timerStep();   // round clock (match.js) — only on frames the fight actually advances
  const [f1, f2] = game.fighters;
  // WITCH TIME: the world crawls — the SLOW fighter updates every other frame while the witch
  // (Vesper) stays full speed → her free-punish window. Combat runs every frame so her hits land.
  if (game.witchTime > 0) {
    game.witchTime--;
    if (game.witchTime === 0) game.witchWho = null;
  }
  const wtFast = game.witchTime > 0 ? game.witchWho : null;
  const wtSkip = wtFast && (game.frame % 2 === 0);   // on these frames the slow fighter is frozen
  // …so a dash double-tap it completes NOW would die unread — latch it into its next (live) frame
  if (wtSkip) for (const f of [f1, f2]) if (f !== wtFast && f.pad.latchTap) f.pad.latchTap();
  if (!(wtSkip && f1 !== wtFast)) f1.update(f2, game);
  if (!(wtSkip && f2 !== wtFast)) f2.update(f1, game);
  combatUpdate(f1, f2, game);

  // afterimage trail: log each settled position (only on real logic frames — not during freezes/cines)
  for (const f of game.fighters) { (f.trailHist || (f.trailHist = [])).push({ x: f.x, y: f.y }); if (f.trailHist.length > 14) f.trailHist.shift(); }

  // super flash trigger (set by Fighter.tryActions) — only if the activator is
  // still winding up (a same-frame counter-hit cancels the cinematic, not just the shot)
  for (const f of game.fighters) {
    if (f.superFlash) {
      f.superFlash = false;
      if (f.state === 'superstart') {
        game.superFreeze = CFG.SUPER_FREEZE;
        game.superWho = f;
        playSfx(SUPER_CALL[f.charType] + '_super_call'); duckMusic(0.5, 700);
      }
    }
  }

  // (cineOwnsBodies: a lethal hit that branched into a finisher cine resolves its K.O. the first free
  //  frame AFTER the cine — so FLATLINED./FINISHED!! etc. read right and the KO freeze never pre-empts it)
  if (game.matchState === 'fight' && !game.training && !cineOwnsBodies(game) && (f1.hp <= 0 || f2.hp <= 0)) {   // training never KOs (trainingStep floors hp at 1)
    game.matchState = 'ko';
    // the freeze-frame beat — but the bespoke finishers (execution / flatliner) already
    // have their own dramatic freeze, so only normal KOs + super get this one.
    if (!game.executionKill && !game.flatlinerKill && !game.comboKill) { game.koFreeze = CFG.KO_FREEZE; playSfx('ko_freeze'); }   // electric stinger on the silhouette freeze (finishers own their own climax)
    game.slowmo = CFG.KO_SLOWMO_FRAMES;
    game.flash = CFG.KO_FLASH; game.flashMax = CFG.KO_FLASH;   // EVERY KO flashes — shared KO juice, zero per-move wiring
    // blood on EVERY kill — a gout from each downed fighter, in their launch direction
    for (const f of [f1, f2]) if (f.hp <= 0) {
      const dir = Math.sign(f.vx) || f.facing;
      spawnBlood(f.x, CFG.FLOOR_Y - 110, dir, 42);
      spawnSpark(f.x, CFG.FLOOR_Y - 110, 'blood');
      // SHOTGUN KO → GIB: the head flies off as a physics object, body goes headless.
      if (f.gibArmed > 0 && !f.decapitated) {
        f.decapitated = true;
        const hy = f.y - CFG.BODY_H + 14;
        spawnHead(f.x, hy, dir * (9 + Math.random() * 7), -13 - Math.random() * 4, '#f0d2bc', f.color);
        spawnBlood(f.x, hy + 14, dir, 52); spawnBlood(f.x, hy + 14, -dir, 28);
        spawnSpark(f.x, hy, 'parry');
      }
    }
    const winner = f1.hp <= 0 ? (f2.hp <= 0 ? null : f2) : f1;
    // a double KO is a DRAW — the finisher's owner died too, so don't crown it FLATLINED/EXECUTED
    const text = !winner ? 'DOUBLE K.O.' : game.comboKill ? 'FINISHED!!' : game.flatlinerKill ? 'FLATLINED.' : game.executionKill ? 'EXECUTED.' : 'K.O.';
    const sub = roundKO(!winner ? -1 : winner === f1 ? 0 : 1, text);   // match.js: credit the round, decide the match
    game.banner = { text, sub, timer: 999999, born: game.frame + game.koFreeze };   // slam in as the HUD returns after the silhouette freeze
    playSfx('ko');
  }

  // KO / TIME! → after the slow-mo, a short beat, then the next round or the RESULTS screen.
  // (Jump skips the beat — P1's, or a HUMAN P2's — via roundSkipInput above; the CPU never can.)
  if (game.matchState === 'ko' && game.slowmo <= 0) roundOverStep();
}

// AUTO-PAUSE: losing focus mid-fight (alt-tab, another window, a hidden tab) pauses VERSUS
// matches so the CPU never keeps beating a player whose keys just went dead (input.js
// releases every key on blur). TRAINING stays live — nothing is at stake there.
function autoPause() { if (game.scene === 'fight' && !game.training) openPause(game); }
window.addEventListener('blur', autoPause);
document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); });

// fixed timestep with panic cap (background tabs etc.)
let last = performance.now();
let acc = 0;
const STEP = 1000 / 60;

function frame(now) {
  acc += Math.min(now - last, 250);
  last = now;
  while (acc >= STEP) {
    logicStep();
    acc -= STEP;
  }
  // music: fight loop in a match, menu loop everywhere else (idempotent — also retries
  // play() once the browser autoplay gate opens on the first keypress)
  playMusic(game.inMatch ? 'music_fight' : 'music_menu');
  // everything draws in 640x360 dots (js/screen.js); js/camera.js puts the room on the screen
  // how far (0..1) we are between the last logic tick and the next → render interpolation factor
  const alpha = CFG.RENDER_INTERP ? Math.max(0, Math.min(1, acc / STEP)) : 1; let rctx;
  if (game.scene === 'fight' || game.scene === 'paused' || game.scene === 'results') {
    rctx = drawFightFrame(ctx, game, alpha);
    if (game.scene === 'paused') drawPauseOverlay(rctx, game);   // freeze the fight, overlay the menu
    if (game.scene === 'results') drawResults(rctx, game);       // match over: frozen fight behind the results card
  } else {
    rctx = retroBegin(); drawMenu(rctx, game);   // every other scene is a full-screen menu (menu.js)
  }
  drawToast(rctx, game);    // M / V / options feedback, any scene
  retroEnd(ctx);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
