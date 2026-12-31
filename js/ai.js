// ─────────────────────────────────────────────────────────────
// CPU opponent (1P vs CPU / dummy mode 4). Drives ONE fighter's Pad with
// synthetic held-states — it plays by exactly the same input rules you do:
// every action is a press EDGE plus held directions that pad.update() turns
// into buffered presses with press-time direction snaps. It never calls
// startMove / landAttack / setState, never mutates a fighter or `game`, and
// never reads the opponent's pad — only what is on screen.
//
// Three layers:
//   PERCEPTION — a ring buffer of opponent snapshots. Decisions about the
//     opponent read the snapshot from `delay` LIVE frames ago (delay per
//     difficulty, re-rolled + eased so it never jumps), so it reacts LATE like
//     a person. Its own body (state, contact, stamina, meter) is read live —
//     you feel your own hits. Projectiles are only noticed once they've been on
//     screen for the same delay. The super flash is the one exception: the
//     freeze is real time you spend LOOKING at it, so it counts toward the read.
//   MODES — exactly ONE intent is written per frame, in priority order:
//     escape (throw/suplex tech, clinch/mount/chainsaw mash, ground tech,
//     wakeup, our own clinch) → a committed plan (string / jump-in / dash) →
//     defend (guard height read off the move's `guard`, projectiles, super
//     answers, anti-air timed to their arrival, parry, pushblock) → punish
//     (recovery read from the MOVES frame data) → finish (execution) → oki →
//     meter → neutral (range band, footsies, pokes, zoning, mixups, hazards).
//     Guard can never overlay a queued string (the old corrupted-input bug).
//   PROFILES — CFG.AI_PROFILES[char.id]: preferred range, pokes, strings,
//     anti-air, reversal, zoning, supers — move NAMES resolved to the inputs a
//     player would press against the live CHARACTERS maps (rekkas + the
//     engine's chain remaps included). Signature comboChains / rekkas are
//     appended from the character data; a character with no profile gets an
//     auto-profile from its own neutralMap, so future characters just work.
//
// Difficulty: SETTINGS 'cpuLevel' (0 EASY · 1 NORMAL · 2 HARD · 3 MINDLESS),
// read EVERY update so the options menu applies live (numbers: CFG.AI_LEVELS).
// Timers (reaction, guard, decisions, plan waits) only advance on frames the
// CPU's own body actually updated — hitstop / super freeze / KO freeze /
// cinematics don't tick them. Presses still go out during freezes (the pad
// buffers them), exactly like a human buffering through hitstop.
// Outside a live fight (KO / results / menus) it returns an EMPTY input, so it
// can never press the jump that starts a rematch.
//
// `new CPU()` / cpu.update(self, opp, game) → synthetic held-state object.
// `new CPU(level)` pins a level (tests / harness); the game never passes one.
// ─────────────────────────────────────────────────────────────

const AI_MOVE_STATES = new Set(['attack', 'airattack', 'flyattack']);
const AI_ACTIONABLE = new Set(['idle', 'walk', 'crouch', 'run']);
// states where holding a guard direction is harmless (and pre-holds the block for when it ends)
const AI_GUARDABLE = new Set(['idle', 'walk', 'crouch', 'run', 'blockstun', 'hitstun', 'crumple', 'parried', 'land',
  'kipup', 'backroll', 'wakeuproll', 'backdash', 'wallsplat', 'getup', 'superstart']);
const AI_TECH_STATES = new Set(['thrown', 'suplexed']);
const AI_MASH_STATES = new Set(['clinched', 'gpmounted', 'sawgrabbed']);
const AI_HURT_STATES = new Set(['hitstun', 'blockstun', 'launched', 'crumple', 'parried', 'wallsplat', 'fallheavy',
  'downed', 'getup', 'thrown', 'clinched', 'gpmounted', 'sawgrabbed', 'suplexed', 'executed', 'countered',
  'execkneel', 'electrified', 'gassed', 'slip']);
const AI_DOWN_STATES = new Set(['downed', 'fallheavy', 'getup']);
const AI_MASH_BTNS = ['punch', 'kick', 'jump'];
const AI_GRAB_EXCLUDE = new Set(['air', 'airattack', 'flyattack', 'downed', 'fallheavy', 'thrown', 'getup', 'clinch',
  'clinched', 'wallsplat', 'launched']);

// Chain-only links the engine REMAPS out of a plain input inside Fighter.tryCancel (fighter.js).
// The CPU presses exactly what a player would; these are the inputs those routes listen for.
// (Rekka links are data-driven from char.rekka — the trigger again — and need no entry here.)
const AI_CHAIN_INPUT = {
  hook: () => ({ btn: 'punch', dir: 'forward' }),        // cross → ▶P
  goverhand: () => ({ btn: 'punch', dir: 'forward' }),   // one-two → ▶P
  superman: () => ({ btn: 'punch', dir: 'forward' }),    // front kick → ▶P
  gazelle: () => ({ btn: 'punch', dir: 'forward' }),     // jab, jab → ▶P
  haymaker: () => ({ btn: 'punch', dir: 'forward' }),    // shin rain → ▶P
  skipsmash: () => ({ btn: 'punch', dir: 'forward' }),   // slide kick → ▶P
  overhand: () => ({ btn: 'punch', dir: 'forward' }),    // machine-gun → ▶P (the Flatliner if just-frame)
  dempsey: prev => ({ btn: 'punch', dir: prev === 'dempsey' ? 'down' : 'forward' }),   // shovel → ▶P; raging roll loops on ▼P
  spinelbow: prev => ({ btn: 'punch', dir: prev === 'cross' ? 'back' : 'forward' }),   // backfist → ▶P · cross → ◀P
  livershot: () => ({ btn: 'punch', dir: 'down' }),      // crouch jab → ▼P again
  calfkick: () => ({ btn: 'kick', dir: 'neutral' }),     // leg kick → K again
  tornado: () => ({ btn: 'kick', dir: 'back' }),         // front kick → ◀K
  sidekick: () => ({ btn: 'kick', dir: 'neutral' }),     // heel shot → K again
  chainhook: () => ({ btn: 'kick', dir: 'neutral' }),    // boot → K again
  machinegun: () => ({ auto: true }),                    // 3 connected jabs auto-burst — no press
};

// ── small helpers ────────────────────────────────────────────
function aiRand(a, b) { return a + Math.random() * (b - a); }
function aiRandInt(r) { return Math.round(aiRand(r[0], r[1])); }
function aiPickW(list) {   // [[value, weight], ...] → value
  let tot = 0;
  for (const e of list) tot += Math.max(0, e[1]);
  if (tot <= 0) return null;
  let r = Math.random() * tot;
  for (const e of list) { r -= Math.max(0, e[1]); if (r <= 0) return e[0]; }
  return list[list.length - 1][0];
}
function aiDirs(d) { return !d || d === 'neutral' ? [] : [d]; }

// Horizontal reach of a move from the attacker's centre (px), lunge included. 0 = no melee box
// (projectile casts / throws). Phased hitboxes use their furthest segment.
function aiReach(mv) {
  if (!mv || !mv.hitbox) return 0;
  const segs = Array.isArray(mv.hitbox) ? mv.hitbox : [mv.hitbox];
  let r = 0;
  for (const s of segs) if (s.w > 0) r = Math.max(r, s.x + s.w);
  if (r <= 0) return 0;
  if (mv.flight) r += mv.flight.vx * 10;               // flying strikes cover ground (superman / flying knee)
  if (mv.dive && mv.dive.vx) r += Math.abs(mv.dive.vx) * 4;
  return r + (mv.lungeVx || 0) * (mv.startup || 0) + (mv.gazelleHop ? mv.gazelleHop.vx * 6 : 0);
}
// frames until a body at (y, vy) under gravity g touches the floor
function aiLandT(y, vy, g) {
  const h = CFG.FLOOR_Y - y;
  if (h <= 0) return 0;
  const a = 0.5 * g;
  return (-vy + Math.sqrt(Math.max(0, vy * vy + 4 * a * h))) / (2 * a);
}

// ── input resolution (move name → the button + direction a player presses) ──
function aiInputFor(char, name) {
  const nm = char.neutralMap || {};
  for (const btn of ['punch', 'kick']) {
    const m = nm[btn]; if (!m) continue;
    for (const d of ['forward', 'back', 'up', 'down']) if (m[d] === name) return { btn, dir: d };
  }
  for (const btn of ['punch', 'kick']) { const m = nm[btn]; if (m && m.neutral === name) return { btn, dir: 'neutral' }; }
  return null;
}
function aiAirLink(char, name) {
  const am = char.airMap || {}, mv = char.moves && char.moves[name];
  if (!mv) return null;
  for (const btn of ['punch', 'kick']) {
    const m = am[btn]; if (!m) continue;
    for (const d of ['forward', 'back', 'up', 'down']) if (m[d] === name) return { move: name, mv, btn, dir: d };
  }
  for (const btn of ['punch', 'kick']) { const m = am[btn]; if (m && m.neutral === name) return { move: name, mv, btn, dir: 'neutral' }; }
  return null;
}
// A sequence of move names → links {move, mv, btn, dir, auto, needContact, ender, hold}, or null when
// any link can't be produced from a real input / isn't a legal cancel route (the string is dropped).
function aiCompile(char, seq) {
  const moves = char.moves || {};
  const links = [];
  for (let i = 0; i < seq.length; i++) {
    const name = seq[i], mv = moves[name];
    if (!mv) return null;
    const prev = i ? seq[i - 1] : null;
    let inp = null, rekka = false;
    const rk = char.rekka;
    if (prev && rk && rk.steps.indexOf(name) > 0) { inp = aiInputFor(char, rk.trigger); rekka = !!inp; }
    if (!inp && !mv.chainOnly) inp = aiInputFor(char, name);
    if (!inp && prev && AI_CHAIN_INPUT[name]) inp = AI_CHAIN_INPUT[name](prev);
    if (!inp) return null;
    if (!prev && (mv.chainOnly || inp.auto)) return null;   // a string must OPEN on something you can press raw
    if (prev) {
      const pm = moves[prev];
      const routes = (pm.cancels || []).concat(pm.rampageCancels || []);
      // calf kick self-fires out of a connected leg kick (it isn't listed in legkick.cancels)
      if (!inp.auto && !routes.includes(name) && name !== 'calfkick') return null;
    }
    links.push({
      move: name, mv, btn: inp.btn, dir: inp.dir, auto: !!inp.auto,
      // heavies only cancel on contact; rekka steps + chain remaps only fire off a CONNECTED link
      needContact: !!prev && (!!moves[prev].heavy || rekka || (!!AI_CHAIN_INPUT[name] && !!mv.chainOnly)),
      ender: !!(mv.heavy || mv.knockdown || mv.launcher || mv.blast || mv.noFlowCancel),
      hold: 0,
    });
  }
  return links;
}

// ── profiles (CFG.AI_PROFILES + data, cached per character object) ──
const AI_PROFILE_CACHE = new Map();
function aiProfile(char) {
  const hit = AI_PROFILE_CACHE.get(char);
  if (hit) return hit;
  const src = (CFG.AI_PROFILES && CFG.AI_PROFILES[char.id]) || {};
  const nm = char.neutralMap || {};
  const pn = nm.punch || {}, kn = nm.kick || {};
  const single = n => { const l = n ? aiCompile(char, [n]) : null; return l ? l[0] : null; };
  const prof = {
    id: char.id,
    range: src.range || [90, 160],
    jump: src.jump || [170, 300],
    zoner: !!src.zoner,
    counter: src.counter || 1,   // counter-puncher multiplier on the punish / stuff / follow-up reads
    w: Object.assign({ poke: 3, string: 4, zone: 0, jumpin: 1, dash: 1, grab: 1, wait: 1.2 }, src.w || {}),
    pokes: [], strings: [], punish: [], aa: [], zone: [], jumpin: [], juggle: [],
    supers: src.supers || [{ dir: 'neutral', when: 'open', min: 200 }],
    reversal: single(src.reversal || pn.up),
    okiAir: src.okiAir ? aiAirLink(char, src.okiAir) : null,
    okiTrap: null,
    airDash: !!(src.airDash && char.airDash),
    airChain: Math.max(1, char.airAttacks || 1),
    weave: !!(src.weave && char.weaveCancel),
    dash: [],
  };
  // pokes: profile list, else the neutral / forward normals
  const pokeSrc = src.pokes || [[pn.neutral, 3], [kn.neutral, 2], [pn.forward, 2], [kn.forward, 1]];
  for (const [n, w] of pokeSrc) {
    const l = single(n);
    if (!l || aiReach(l.mv) <= 0) continue;
    if (char.bulletArts && l.mv.bulletArts !== false) l.hold = CFG.AI_BA_HOLD;   // a connected poke trails gunfire too
    prof.pokes.push({ links: [l], w });
  }
  // strings: profile + the character's own signature chains + rekka (data-driven, deduped)
  const seqs = (src.strings || []).map(s => Object.assign({ w: 1 }, s));
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  for (const c of comboChainsOf(char)) if (!seqs.some(s => same(s.seq, c.sequence))) seqs.push({ seq: c.sequence, w: 2 });
  if (char.rekka && !seqs.some(s => same(s.seq, char.rekka.steps))) seqs.push({ seq: char.rekka.steps, w: 2 });
  for (const s of seqs) {
    const links = aiCompile(char, s.seq);
    if (!links) continue;
    if (char.bulletArts) { const end = links[links.length - 1]; if (end.mv.bulletArts !== false) end.hold = CFG.AI_BA_HOLD; }   // gun-kata: keep firing off the ender
    let tag = s.tag || null;
    if (!tag) tag = links.some(k => k.mv.guard === 'high') ? 'high' : links.some(k => k.mv.guard === 'low') ? 'low' : null;
    prof.strings.push({ links, w: s.w, tag, rampage: !!s.rampage });
  }
  if (!prof.strings.length) for (const p of prof.pokes) prof.strings.push({ links: p.links, w: p.w, tag: null, rampage: false });
  // punish: best-damage first, then everything else that opens fast enough (sorted by first-link startup)
  for (const seq of (src.punish || [])) { const l = aiCompile(char, seq); if (l) prof.punish.push({ links: l }); }
  const rest = prof.strings.filter(s => !s.rampage).concat(prof.pokes).slice().sort((a, b) => a.links[0].mv.startup - b.links[0].mv.startup);
  for (const s of rest) if (aiReach(s.links[0].mv) > 0) prof.punish.push({ links: s.links });
  // anti-air
  for (const n of (src.aa || [pn.up])) { const l = single(n); if (l) prof.aa.push(l); }
  // zoning tools
  for (const z of (src.zone || [])) { const l = single(z.move); if (l) prof.zone.push(Object.assign({}, z, { link: l })); }
  if (src.okiTrap) prof.okiTrap = prof.zone.find(z => z.move === src.okiTrap) || (single(src.okiTrap) ? { move: src.okiTrap, link: single(src.okiTrap), min: 60, max: 320 } : null);
  // jump-ins
  const am = char.airMap || {};
  const jSrc = src.jumpin || [[am.kick && am.kick.neutral, 2], [am.punch && am.punch.neutral, 1]];
  for (const [n, w] of jSrc) { const a = n ? aiAirLink(char, n) : null; if (a) prof.jumpin.push({ link: a, w }); }
  for (const [n, w] of (src.juggle || [])) { const a = aiAirLink(char, n); if (a) prof.juggle.push({ link: a, w }); }
  // dash attacks (run + button)
  const dm = char.dashMap || {};
  for (const btn of ['punch', 'kick']) if (dm[btn] && char.moves[dm[btn]]) prof.dash.push({ btn, mv: char.moves[dm[btn]] });
  AI_PROFILE_CACHE.set(char, prof);
  return prof;
}
// The longest grounded poke the opponent owns (a footsie read: "am I inside their reach?").
const AI_REACH_CACHE = new Map();
function aiThreatRange(char) {
  if (AI_REACH_CACHE.has(char)) return AI_REACH_CACHE.get(char);
  let r = 120;
  for (const btn of ['punch', 'kick']) {
    const m = (char.neutralMap || {})[btn] || {};
    for (const d in m) { const mv = char.moves && char.moves[m[d]]; if (mv && !mv.chainOnly && mv.startup <= 12) r = Math.max(r, aiReach(mv)); }
  }
  AI_REACH_CACHE.set(char, r);
  return r;
}

class CPU {
  constructor(level) {
    this.levelOverride = (typeof level === 'number' && level >= 0) ? level : null;
    this.reset();
  }

  // fresh brain (construction, a new round, or leaving the fight)
  reset() {
    this.prevOut = {};          // last synth emitted — a press needs that button UP last frame (fresh edge)
    this.plan = null;           // committed multi-frame plan (string / jump / dash / grab / weave / zone)
    this.hist = [];             // perception ring buffer of opponent snapshots
    this.oppEv = 0;             // opponent "event" counter: bumps on every state / move change
    this.jumpEv = 0;            // ...and on every jump (for once-per-jump anti-air reads)
    this.superEv = 0; this.superSeen = 0;
    this.delay = 12; this.delayTarget = 12; this.delayT = 0; this.primed = false;
    this.lastClock = null; this.live = true; this.liveN = 0;
    this.rolls = new Map();     // once-per-event decisions ("did I read that?") keyed tag:event
    this.proj = new Map();      // projectile → { at: live frame first seen, id }
    this.projSeq = 0;
    this.decideT = 30;
    this.foot = { dir: 0, t: 0, id: 0 };
    this.guardLinger = 0; this.lastGuard = null;
    this.prevState = null;
    this.tech = null; this.mash = null; this.ground = null; this.wake = null; this.clinch = null; this.oki = null;
    this.blockN = 0;
    this.turtle = 0; this.moveKey = null;
    this.calmT = 0; this.lastHp = null;
    this.meterFullT = 0;
    this.zoneCd = {};
    this.noAttackT = 0;
    this.zoned = 0;             // "they keep throwing stuff at me" score (decays) → close the distance harder
    this.edgeAt = { left: -99, right: -99 };
    this.guardKey = null; this.guardKeyUntil = -1;   // live frame of each direction's last press edge (accidental-dash guard)
    this.oppHigh = 0.15;        // habit read: how often their grounded strikes have been OVERHEADS (sets the default guard height)
    this.lastPEv = -1;
    this.mode = 'idle';
  }

  level() {
    let i = this.levelOverride;
    if (i == null) i = (typeof SETTINGS !== 'undefined' && SETTINGS && typeof SETTINGS.get === 'function') ? SETTINGS.get('cpuLevel') : CFG.AI_DEFAULT_LEVEL;
    i = Number.isFinite(+i) ? Math.round(+i) : CFG.AI_DEFAULT_LEVEL;
    i = Math.max(0, Math.min(CFG.AI_LEVELS.length - 1, i));
    return CFG.AI_LEVELS[i];
  }

  update(self, opp, game) {
    // Not a live fight (KO / results / menus / either body dead) → hands OFF the pad. This is what
    // keeps the CPU from ever pressing the jump that would trigger a rematch.
    if (!self || !opp || !game || (game.scene && game.scene !== 'fight') || (game.matchState && game.matchState !== 'fight')
        || self.hp <= 0 || opp.hp <= 0) {
      if (this.liveN || this.plan) this.reset();
      return {};
    }
    const L = this.L = this.level();
    this._clock(self, game);
    this._perceive(self, opp);
    this._trackProjectiles(self);
    this._tick(self, opp, L);
    const g = this.g = this._geometry(self, opp);
    const prof = this.prof = aiProfile(self.char);
    const P = this.hist[Math.max(0, this.hist.length - 1 - this.delay)];   // what we've SEEN of them
    const it = { dirs: [], press: [], hold: [], block: null, tap: false };
    if (P.ev !== this.lastPEv) {   // a new perceived action: update the overhead-habit read
      this.lastPEv = P.ev;
      if (P.state === 'attack' && P.move && P.move.guard) this.oppHigh = this.oppHigh * 0.85 + (P.move.guard === 'high' ? 0.15 : 0);
    }

    let done = this._escape(self, opp, P, game, it, L, prof);
    if (!done) {
      if (AI_HURT_STATES.has(self.state)) this.plan = null;   // got tagged — whatever we were doing is over
      // a committed plan (a link already pressed / already airborne) owns the frame
      if (this.plan && this._committed(self)) done = this._runPlan(self, opp, P, it);
      if (!done) done = this._defend(self, opp, P, game, it, L, prof);
      if (!done && this.plan) done = this._runPlan(self, opp, P, it);
      if (!done) done = this._finish(self, opp, P, it, L, prof);
      if (!done) done = this._punish(self, opp, P, it, L, prof);
      if (!done) done = this._juggle(self, opp, P, it, L, prof);
      if (!done) done = this._oki(self, opp, P, it, L, prof);
      if (!done) done = this._super(self, opp, P, it, L, prof);
      if (!done) this._neutral(self, opp, P, it, L, prof);
    }
    this.prevState = self.state;
    return this._emit(self, opp, it);
  }

  // ── bookkeeping ────────────────────────────────────────────
  // A "live" frame = our body actually advanced (animClock ticks once per Fighter.update). Freezes and
  // cinematics don't advance it, so nothing below ticks through them. A clock that went BACKWARDS
  // means the body was reset (a new round) → fresh brain.
  _clock(self, game) {
    const c = self.animClock;
    if (this.lastClock !== null && c < this.lastClock) this.reset();
    // (the clock lags a frame behind the freeze gates, so a frame that's frozen RIGHT NOW never counts either)
    const frozen = game.hitstop > 0 || game.superFreeze > 0 || game.koFreeze > 0;
    this.live = (this.lastClock === null || c !== this.lastClock) && !frozen;
    this.lastClock = c;
    if (this.live) this.liveN++;
  }

  _perceive(self, opp) {
    const prev = this.hist.length ? this.hist[this.hist.length - 1] : null;
    if (!prev || opp.state !== prev.state || opp.moveName !== prev.moveName || opp.f < prev.f) this.oppEv++;
    const air = opp.isAirborne();
    if (prev && air && !prev.air && opp.state !== 'launched') this.jumpEv++;
    const s = {
      state: opp.state, f: opp.f, moveName: opp.moveName, move: opp.move, x: opp.x, y: opp.y, vx: opp.vx, vy: opp.vy,
      air, invuln: opp.invuln, superKind: opp.superKind, madeContact: opp.madeContact, madeHit: opp.madeHit,
      stun: opp.stunFrames, land: opp.landFrames, grav: (opp.stats && opp.stats.gravity) || CFG.GRAVITY,
      facing: opp.facing, crouch: opp.isCrouched(), rampage: opp.rampage > 0, ev: this.oppEv, jev: this.jumpEv,
    };
    // time only moves forward on live frames; during a freeze the newest slot just stays current
    if (this.live || !prev) { this.hist.push(s); if (this.hist.length > CFG.AI_PERCEPT_MAX) this.hist.shift(); }
    else this.hist[this.hist.length - 1] = s;
  }

  _trackProjectiles(self) {
    if (typeof Projectiles === 'undefined') return;
    for (const p of Projectiles) {
      if (p.dead || p.owner === self || this.proj.has(p)) continue;
      this.proj.set(p, { at: this.liveN, id: ++this.projSeq });
      if (p.kind !== 'bullet') this.zoned = Math.min(6, this.zoned + 1);   // a fireball / wave / bottle came our way
    }
    if (this.proj.size > 24 || (this.liveN % 60) === 0) for (const p of [...this.proj.keys()]) if (p.dead || Projectiles.indexOf(p) < 0) this.proj.delete(p);
  }

  _tick(self, opp, L) {
    // the super flash: watched in REAL time (the freeze is time you spend looking at it)
    if (opp.state === 'superstart') { if (this.superSeen === 0) this.superEv++; this.superSeen++; } else this.superSeen = 0;
    if (!this.primed) { this.primed = true; this.delay = this.delayTarget = aiRandInt(L.react); this.delayT = CFG.AI_REACT_REROLL; }
    if (!this.live) return;
    // reaction delay: re-rolled every so often, eased ±1/frame so perception never jumps in time
    if (--this.delayT <= 0 || this.delayTarget < L.react[0] || this.delayTarget > L.react[1]) {
      this.delayTarget = aiRandInt(L.react); this.delayT = CFG.AI_REACT_REROLL;
    }
    if (this.delay < this.delayTarget) this.delay++; else if (this.delay > this.delayTarget) this.delay--;
    if (this.decideT > 0) this.decideT--;
    if (this.noAttackT > 0) this.noAttackT--;
    if (this.foot.t > 0) this.foot.t--;
    this.meterFullT = self.meter >= CFG.SUPER_COST ? this.meterFullT + 1 : 0;
    const hp = self.hp + opp.hp;   // stall clock: frames with no HP change either way
    if (this.lastHp === null || hp !== this.lastHp) { this.calmT = 0; this.lastHp = hp; } else this.calmT++;
    // the turtle read: each of OUR strikes that gets blocked bumps it, a clean hit halves it, time decays it
    this.turtle *= CFG.AI_TURTLE_DECAY;
    this.zoned *= CFG.AI_ZONED_DECAY;
    if (AI_MOVE_STATES.has(self.state) && self.madeContact) {
      const k = self.moveName + '@' + (this.liveN - self.f);
      if (k !== this.moveKey) { this.moveKey = k; if (self.madeHit) this.turtle *= 0.5; else this.turtle += 1; }
    }
    if (self.state === 'blockstun' && this.prevState !== 'blockstun') this.blockN++;
  }

  _geometry(self, opp) {
    const dx = opp.x - self.x, dir = Math.sign(dx) || self.facing;
    const wallBehind = dir === 1 ? self.x - CFG.WALL_L : CFG.WALL_R - self.x;
    const oppWallBehind = dir === 1 ? CFG.WALL_R - opp.x : opp.x - CFG.WALL_L;
    return {
      dx, dist: Math.abs(dx), dir,
      oppHalf: CFG.BODY_W * ((opp.stats && opp.stats.bodyScale) || 1) / 2,
      cornered: wallBehind < CFG.AI_CORNER, oppCornered: oppWallBehind < CFG.AI_CORNER,
    };
  }

  _roll(tag, key, p) {
    const k = tag + ':' + key;
    let v = this.rolls.get(k);
    if (v === undefined) {
      v = Math.random() < p;
      this.rolls.set(k, v);
      if (this.rolls.size > 160) this.rolls.delete(this.rolls.keys().next().value);
    }
    return v;
  }

  _canPress(btns) { return btns.every(b => !this.prevOut[b]); }
  // Press one button with an exact direction this frame. False = the button is still down from last
  // frame (no fresh edge possible) → it's released this frame and the caller retries next frame.
  _press(it, btn, dir, sloppy) {
    if (!this._canPress([btn])) { it.dirs = []; it.press = []; it.block = null; return false; }
    let d = dir;
    if (sloppy && d !== 'neutral' && Math.random() < sloppy) d = 'neutral';   // fat-fingered the direction
    it.dirs = aiDirs(d); it.press = [btn]; it.block = null;
    return true;
  }
  _hitDist(link) { return aiReach(link.mv) + this.g.oppHalf; }
  _grabRange(self) { return CFG.CLINCH_GRAB_RANGE * (self.char.grabRangeMult || 1); }

  // ── output: one intent → the synthetic held-state for this frame ──
  _emit(self, opp, it) {
    const s = {};
    const t = Math.sign(opp.x - self.x) || self.facing;
    const fwd = t === 1 ? 'right' : 'left', back = t === 1 ? 'left' : 'right';
    if (it.block) {
      // block AWAY FROM THE SOURCE (a projectile may be on the other side) — mirrors canBlock()
      const a = Math.sign(self.x - it.block.srcX) || -self.facing;
      const k = a === 1 ? 'right' : 'left';
      s[k] = true;
      if (it.block.low) s.down = true;
      this.guardKey = k; this.guardKeyUntil = this.liveN + CFG.DOUBLE_TAP_WINDOW + 3;
    } else {
      for (const d of it.dirs) s[d === 'forward' ? fwd : d === 'back' ? back : d] = true;
      // a guard that just dropped stays HELD through a quiet beat (no press, no other direction): letting go and
      // re-guarding inside the double-tap window would read as a backdash
      if (!it.press.length && !it.tap && !s.left && !s.right && this.guardKey && this.liveN <= this.guardKeyUntil && AI_ACTIONABLE.has(self.state)) s[this.guardKey] = true;
    }
    if (s.left && s.right) delete s[fwd];   // never both — dirCategory would read it as 'right'
    // no ACCIDENTAL dashes: re-pressing a direction inside the double-tap window (footsie / guard flicker)
    // would read as a dash or backdash. Only deliberate taps (it.tap) and guards may re-edge that fast.
    for (const k of ['left', 'right']) {
      if (!s[k] || this.prevOut[k]) continue;
      if (!it.tap && !(it.block && !it.block.posture) && AI_ACTIONABLE.has(self.state) && this.liveN - this.edgeAt[k] <= CFG.DOUBLE_TAP_WINDOW + 3) { delete s[k]; continue; }
      this.edgeAt[k] = this.liveN;
    }
    for (const b of it.hold) s[b] = true;
    for (const b of it.press) s[b] = true;
    this.prevOut = s;
    return s;
  }

  // ── ESCAPE: our own body is caught / floored / holding someone ─────────────────
  _escape(self, opp, P, game, it, L, prof) {
    const st = self.state, entered = st !== this.prevState, g = this.g;
    // THROW / SUPLEX TECH: decide ONCE per grab, then press P+K on a single reaction frame inside the window
    if (AI_TECH_STATES.has(st)) {
      this.mode = 'escape'; this.plan = null;
      if (entered || !this.tech) {
        const W = st === 'thrown' ? CFG.THROW_TECH_WINDOW : CFG.SUPLEX_TECH_WINDOW;
        const at = aiRandInt(L.techReact);
        this.tech = { W, at: (Math.random() < L.throwTech && at < W) ? at : -1, done: false };
      }
      const t = this.tech;
      if (t.at >= 0 && !t.done && self.techWindow > 0 && (t.W - self.techWindow) >= t.at && this._canPress(['punch', 'kick'])) {
        it.press = ['punch', 'kick']; t.done = true;
      }
      return true;
    }
    this.tech = null;
    // MASH OUT (clinch / ground & pound mount / chainsaw): rotate one FRESH press every few frames
    // (each button gets a release frame between its presses, so every press is a real edge)
    if (AI_MASH_STATES.has(st)) {
      this.mode = 'escape'; this.plan = null;
      if (entered || !this.mash) {
        this.mash = { on: Math.random() < L.mashChance, t: 0, start: Math.round(aiRandInt(L.react) * 0.4),
          every: Math.max(1, L.mashEvery + (Math.random() < 0.5 ? 0 : 1)), k: (Math.random() * 3) | 0 };
      }
      const m = this.mash;
      m.t++;   // every frame: cines freeze self.f, and mashing through a hitstop is exactly what a human does
      if (m.on && m.t >= m.start && (m.t - m.start) % m.every === 0) {
        const btn = AI_MASH_BTNS[m.k++ % AI_MASH_BTNS.length];
        if (this._canPress([btn])) it.press = [btn];
      }
      return true;
    }
    this.mash = null;
    // GROUND TECH: decide ONCE per launch; press it inside the input buffer just before touchdown
    if (st === 'launched') {
      this.mode = 'escape'; this.plan = null;
      if (entered || !this.ground) this.ground = { tech: Math.random() < L.groundTech, back: null, done: false };
      const gd = this.ground;
      if (gd.tech && !gd.done && !self.noTech && !self.bounced && self.vy > 0 && (CFG.FLOOR_Y - self.y) < self.vy * 4 + 6) {
        if (gd.back === null) gd.back = !g.cornered && Math.random() < 0.45;   // back-roll away — never into our own wall
        if (gd.back) { if (!this.prevOut.left && !this.prevOut.right) { it.dirs = ['back']; gd.done = true; } }
        else if (this._canPress(['jump'])) { it.press = ['jump']; gd.done = true; }
      }
      return true;   // nothing else while tumbling (a stray direction edge would be a back-roll)
    }
    this.ground = null;
    // KNOCKDOWN: pick the wakeup ONCE (roll / delayed getup / reversal / plain)
    if (st === 'fallheavy' || st === 'downed') {
      this.mode = 'escape'; this.plan = null;
      if (!this.wake) {
        const r = Math.random();
        this.wake = { kind: r < L.wakeRoll ? 'roll' : r < L.wakeRoll + 0.2 ? 'delay' : 'plain',
          rollAt: 2 + ((Math.random() * 6) | 0), hold: 8 + ((Math.random() * 30) | 0), rev: Math.random() < L.reversal, done: false };
      }
      const w = this.wake;
      if (st === 'downed' && self.hp > 0) {
        if (w.kind === 'roll' && !w.done && self.f >= w.rollAt) {
          // roll OUT of the corner (toward centre) when pinned, otherwise away from them
          const key = g.cornered ? (self.x < (CFG.WALL_L + CFG.WALL_R) / 2 ? 'right' : 'left') : (g.dir === 1 ? 'left' : 'right');
          if (!this.prevOut.left && !this.prevOut.right) { it.dirs = [key]; w.done = true; }
        } else if (w.kind === 'delay' && self.f < w.hold) it.dirs = ['down'];
      }
      return true;
    }
    if (st === 'getup') {
      this.mode = 'escape'; this.plan = null;
      if (self.f <= CFG.WAKEUP_REVERSAL_WINDOW) {
        // REVERSAL: they're pressing our wakeup → buffer the rising strike (getup invuln covers its startup)
        const w = this.wake, rv = prof.reversal;
        if (w && w.rev && !w.done && rv && Math.abs(P.x - self.x) < this._hitDist(rv) + 50) { if (this._press(it, rv.btn, rv.dir, 0)) w.done = true; }
        return true;   // NO directions during the early rise — a stray left/right is a late wakeup roll
      }
      return false;    // past the roll window: still invulnerable, free to pre-hold a guard
    }
    this.wake = null;
    if (st === 'gassed') { this.mode = 'escape'; this.plan = null; if (!g.cornered) it.dirs = ['back']; return true; }   // wide open: shuffle out
    // OUR CLINCH: work the hold — knees for the stamina drain, then cash out (suplex) or a judo toss
    // (the toss throws them BEHIND us: it's how a cornered CPU swaps sides)
    if (st === 'clinch' || (self.inClinch && AI_MOVE_STATES.has(st) && self.move && self.move.clinchHit)) {
      this.mode = 'clinch'; this.plan = null; this.guardLinger = 0;
      if (!this.clinch) {
        const r = Math.random();
        let script;
        if (g.cornered) script = r < 0.6 ? ['back'] : ['kick', 'suplex'];
        else if (r < 0.45) script = ['kick', 'suplex'];
        else if (r < 0.7) script = ['kick', 'kick', 'suplex'];
        else if (r < 0.85) script = ['punch', 'punch', 'kick', 'back'];
        else script = ['kick', 'back'];
        this.clinch = { script, i: 0, wait: 2 };
      }
      const c = this.clinch;
      if (st === 'clinch' && c.i < c.script.length) {
        if (c.wait > 0) { if (this.live) c.wait--; return true; }
        const a = c.script[c.i];
        if (a === 'back' || (a === 'suplex' && self.stamina <= 0)) { it.dirs = ['back']; c.i++; }
        else if (a === 'suplex') { if (this._canPress(['punch', 'kick'])) { it.dirs = ['up']; it.press = ['punch', 'kick']; c.i++; } }
        else if (this._canPress([a])) { it.press = [a]; c.i++; c.wait = 2; }
      }
      return true;   // no stray forward / up: either one breaks our own clinch
    }
    this.clinch = null;
    // a cinematic owns the bodies (we're the attacker, or a non-mashable victim) → hands off
    if (game.cine || game.execution || game.counter || ['executed', 'countered', 'execkneel', 'electrified', 'slip'].includes(st)) {
      this.mode = 'cine'; this.plan = null; return true;
    }
    return false;
  }

  // ── PLANS ──────────────────────────────────────────────────
  _committed(self) {
    const p = this.plan;
    if (!p) return false;
    if (p.type === 'string') return p.i > 0;
    if (p.type === 'jump') return p.ph > 0;
    if (p.type === 'dash') return p.ph > 0 && p.ph < 4;   // the double-tap can't be split; the run itself can be abandoned
    return p.type === 'weave' || p.type === 'zone';
  }
  _endPlan() { this.plan = null; return false; }
  _runPlan(self, opp, P, it) {
    const p = this.plan;
    if (!p) return false;
    if (this.live && ++p.age > 240) return this._endPlan();
    switch (p.type) {
      case 'string': return this._runString(self, opp, P, it);
      case 'jump': return this._runJump(self, opp, P, it);
      case 'dash': return this._runDash(self, opp, P, it);
      case 'grab': return this._runGrab(self, opp, P, it);
      case 'weave': return this._runWeave(self, opp, P, it);
      case 'zone': return this._runZone(self, opp, P, it);
    }
    return this._endPlan();
  }

  _startString(links, o) {
    const L = this.L;
    this.plan = { type: 'string', links: links.slice(0, Math.max(1, L.stringLen)), i: 0, t: 0, age: 0, seen: false,
      walk: o && o.walk != null ? o.walk : CFG.AI_STRING_WALK, uid: this.liveN, back: !!(o && o.back),
      confirm: Math.random() < L.confirm, jf: Math.random() < L.justFrame, jit: aiRandInt(L.linkJitter) };
  }
  // A STRING: press link 0 (walking in if needed), then each next link inside the previous link's
  // cancel window — after contact for heavies / rekkas / remaps, hit-confirmed before committal enders.
  _runString(self, opp, P, it) {
    const pl = this.plan, L = this.L, g = this.g;
    if (pl.i === 0) {
      if (self.state === 'run') { it.dirs = []; return true; }   // drop the run first (a press mid-run is a dash attack)
      if (!AI_ACTIONABLE.has(self.state)) return this._endPlan();
      const l0 = pl.links[0], need = aiReach(l0.mv) > 0 ? this._hitDist(l0) : 0;
      if (need > 0 && g.dist > need - 6) {
        if (pl.walk > 0 && !this._hazardAhead(self, g.dir)) { if (this.live) pl.walk--; it.dirs = ['forward']; this.mode = 'approach'; return true; }
        if (g.dist > need + 24) return this._endPlan();
      }
      if (this._press(it, l0.btn, l0.dir, L.sloppy)) { pl.i = 1; pl.t = 0; pl.seen = false; }
      this.mode = 'attack';
      return true;
    }
    this.mode = 'attack';
    const cur = pl.links[pl.i - 1];
    const curLive = self.moveName === cur.move && AI_MOVE_STATES.has(self.state);
    if (!curLive) {
      if (pl.seen) return this._endPlan();   // that link ran its course (or got cut off)
      if (this.live) pl.t++;
      if (pl.t > 12 || (AI_ACTIONABLE.has(self.state) && pl.t > 4)) return this._endPlan();   // the press never came out
      return true;
    }
    if (!pl.seen) { pl.seen = true; pl.t = 0; }
    // gun-kata bullet arts: keep the button down after a connected ender (Andromeda's trailing fire)
    if (cur.hold && self.madeContact) { if ((pl.holdT = (pl.holdT || 0) + (this.live ? 1 : 0)) <= cur.hold) it.hold = [cur.btn]; }
    // COUNTER-HIT read: an interrupt / stuff thrown while HOLDING BACK — landing it on their startup
    // is the counter cinematic (combat.js). Held only until the opener connects.
    if (pl.back && pl.i === 1 && !self.madeContact) it.dirs = ['back'];
    if (pl.i >= pl.links.length) return true;   // the last link is out — ride it
    const nxt = pl.links[pl.i], mv = self.move, f = self.f;
    if (g.dist > 95 && !nxt.auto && !(pl.back && pl.i === 1 && !self.madeContact)) it.dirs = ['forward'];   // lean in between links (press-drift keeps the string in range)
    if (nxt.auto) { pl.i++; pl.seen = false; pl.t = 0; return true; }   // the engine chains it on its own (machine-gun)
    if (this._roll('drop', pl.uid + ':' + pl.i, L.drop)) return this._endPlan();
    const activeEnd = mv.startup + (mv.active >= 999 ? 0 : (mv.active || 0));
    if (f < mv.startup + pl.jit) return true;
    if (!self.madeContact) {
      if (nxt.needContact || mv.heavy) { if (f > activeEnd + CFG.CANCEL_WINDOW_PAD - 2) return this._endPlan(); return true; }
      if (f <= activeEnd) return true;   // give the active frames their chance to connect first
      if (!this._roll('wg', pl.uid + ':' + pl.i, L.whiffGo)) return this._endPlan();   // whiffed — keep gatling, or stop
    }
    // HIT-CONFIRM: the last link was BLOCKED → don't throw the committal ender into a guard
    if (self.madeContact && !self.madeHit && nxt.ender && pl.confirm) {
      if (this.prof.weave && self.stamina >= CFG.WEAVE_CANCEL_COST + 4 && Math.random() < 0.5) { this.plan = { type: 'weave', ph: 0, t: 0, age: 0 }; return this._runWeave(self, opp, P, it); }
      return this._endPlan();
    }
    // THE FLATLINER: hold the overhand for the machine-gun's FINAL blow (just-frame) — or go early (sloppy)
    if (cur.move === 'machinegun' && mv.multihit) {
      const need = pl.jf ? mv.multihit.times : 2;
      if ((self.hitCount || 0) < need) { if (f > activeEnd + 4) return this._endPlan(); return true; }
    }
    if (self.stamina < (nxt.mv.stamina || 0) + 2 && this._roll('sc', pl.uid + ':' + pl.i, L.staminaCare)) return this._endPlan();   // can't afford it — gassing mid-string is death
    if (this._press(it, nxt.btn, nxt.dir, L.sloppy)) { pl.i++; pl.seen = false; pl.t = 0; pl.jit = aiRandInt(L.linkJitter); }
    return true;
  }

  // JUMP-IN: jump (holding the direction through the prejump), optionally air-dash, then throw the air
  // move as they come into its reach on the way down (GIIIOOO chains up to his AIR FREEDOM count).
  _startJump(air, o) {
    o = o || {};
    this.plan = { type: 'jump', ph: 0, t: 0, age: 0, air, n: 0, chain: o.chain || 1, dash: !!o.dash, ds: 0,
      dir: o.dir || 'forward', target: o.target || null };
  }
  _runJump(self, opp, P, it) {
    const pl = this.plan, g = this.g;
    this.mode = 'jump';
    if (pl.ph === 0) {
      if (!AI_ACTIONABLE.has(self.state)) return this._endPlan();
      if (this._canPress(['jump'])) { it.dirs = aiDirs(pl.dir); it.press = ['jump']; pl.ph = 1; pl.t = 0; }
      return true;
    }
    if (pl.ph === 1) {   // prejump reads the HELD direction on its last frame — keep holding it
      it.dirs = aiDirs(pl.dir);
      if (self.isAirborne()) { pl.ph = 2; pl.t = 0; }
      else { if (self.state !== 'prejump' && this.live && ++pl.t > 3) return this._endPlan(); return true; }
    }
    if (!self.isAirborne() || self.state === 'launched') return this._endPlan();
    const ax = Math.abs(opp.x - self.x), h = CFG.FLOOR_Y - self.y;
    // ANDROMEDA: air-dash in (double-tap forward) once the hop has some height
    if (pl.dash && pl.ds < 4 && self.state === 'air' && !self.usedAirDash && ax > 150 && self.vy > -9) {
      it.dirs = [[], ['forward'], [], ['forward']][pl.ds++]; it.tap = true;
      return true;
    }
    if (!pl.air || pl.n >= pl.chain) return true;
    const canAct = self.state === 'air'
      || (self.state === 'airattack' && self.move && self.f > self.move.startup + 2 && (self.airAtkUsed || 0) < (self.char.airAttacks || 1));
    if (!canAct) return true;
    const a = pl.air, mv = a.mv, reach = aiReach(mv) + g.oppHalf + 10;
    let go;
    if (pl.target === 'downed') go = ax < 44 && h > 40;                                   // meteor elbow: right over the body
    else if (pl.target === 'air' || opp.isAirborne()) go = ax < reach && Math.abs(opp.y - self.y) < 90;   // air-to-air / juggle
    else if (mv.dive) go = self.vy > -6 && ax < reach + 120 && h > 50;                    // dives cover the gap themselves
    else go = self.vy > -4 && ax < reach && h < 150;                                      // a normal jump-in: on the way down, in reach
    if (go && this._press(it, a.btn, a.dir, 0)) {
      pl.n++;
      if (pl.n < pl.chain) { const nx = this.prof.jumpin.filter(j => !j.link.mv.dive); if (nx.length) pl.air = aiPickW(nx.map(j => [j.link, j.w])); }
    }
    return true;
  }

  // DASH: double-tap forward (or back = backdash), then ride the run to a stop distance and finish with
  // a dash attack, a running grab, a slide, or just stop.
  _startDash(end, stop, back) { this.plan = { type: 'dash', ph: 0, t: 0, age: 0, end, stop, back: !!back }; }
  _runDash(self, opp, P, it) {
    const pl = this.plan, g = this.g, d = pl.back ? 'back' : 'forward';
    this.mode = pl.back ? 'evade' : 'approach';
    if (pl.ph < 4) {
      if (!AI_ACTIONABLE.has(self.state)) return this._endPlan();
      it.dirs = [[], [d], [], [d]][pl.ph++]; it.tap = true;
      return true;
    }
    if (pl.back) return this._endPlan();   // the backdash itself is the whole plan
    if (self.state !== 'run') { if (this.live && ++pl.t > 3) return this._endPlan(); it.dirs = ['forward']; return true; }
    it.dirs = ['forward'];
    if (this.live && ++pl.t > 50) return this._endPlan();
    if (this._hazardAhead(self, g.dir)) { it.dirs = []; return this._endPlan() || true; }
    if (g.dist <= pl.stop) {
      if (pl.end === 'punch' || pl.end === 'kick') { if (this._canPress([pl.end])) { it.press = [pl.end]; this.plan = null; } }
      else if (pl.end === 'slide') { it.dirs = ['forward', 'down']; this.plan = null; }
      else if (pl.end === 'grab') { if (this._canPress(['punch', 'kick'])) { it.press = ['punch', 'kick']; this.plan = null; } }
      else { it.dirs = []; this.plan = null; }
    }
    return true;
  }

  // GRAB: walk into reach, then P+K (a walking grab slides further). Clinch / Talon / Chainsaw by character.
  _runGrab(self, opp, P, it) {
    const pl = this.plan;
    this.mode = 'grab';
    if (!AI_ACTIONABLE.has(self.state) || AI_GRAB_EXCLUDE.has(P.state)) return this._endPlan();
    if (self.state === 'run') { it.dirs = []; return true; }
    if (this.g.dist > this._grabRange(self) * 0.78) {
      if (this.live && ++pl.t > 30) return this._endPlan();
      it.dirs = ['forward']; return true;
    }
    if (this._canPress(['punch', 'kick'])) { it.dirs = ['forward']; it.press = ['punch', 'kick']; this.plan = null; }
    return true;
  }

  // THE WEAVE (GIIIOOO): a blocked string dissolves into the sway (back + JUMP after contact); a P inside
  // the early backdash window darts back in with the CHECK HOOK if they swung at the space he left.
  _runWeave(self, opp, P, it) {
    const pl = this.plan;
    this.mode = 'weave';
    if (pl.ph === 0) {
      if (!AI_MOVE_STATES.has(self.state) || !self.madeContact) return this._endPlan();
      if (this._canPress(['jump'])) { it.dirs = ['back']; it.press = ['jump']; pl.ph = 1; }
      return true;
    }
    if (pl.ph === 1) {
      if (self.state === 'backdash') { pl.ph = 2; }
      else { if (this.live && ++pl.t > 6) return this._endPlan(); it.dirs = ['back']; return true; }
    }
    if (self.state !== 'backdash' || self.f > CFG.WEAVE_COUNTER_WINDOW - 1) return this._endPlan();
    const swinging = AI_MOVE_STATES.has(P.state) && P.move && P.f <= P.move.startup + (P.move.active || 0);
    if ((swinging || Math.random() < 0.08) && this._canPress(['punch'])) { it.press = ['punch']; this.plan = null; }
    return true;
  }

  // ZONE with aim (Blackwill's molotov): throw it, then hold the arc direction until the release frame
  // (spawnMolotov reads the HELD direction: forward = deep, neutral = standard, back = at his feet).
  _runZone(self, opp, P, it) {
    const pl = this.plan, g = this.g;
    this.mode = 'zone';
    if (pl.ph === 0) {
      if (!AI_ACTIONABLE.has(self.state)) return this._endPlan();
      if (self.state === 'run') { it.dirs = []; return true; }
      if (this._press(it, pl.link.btn, pl.link.dir, 0)) { pl.ph = 1; pl.t = 0; }
      return true;
    }
    if (self.moveName !== pl.link.move || !AI_MOVE_STATES.has(self.state)) {
      if (pl.seen || (this.live && ++pl.t > 6)) return this._endPlan();
      return true;
    }
    pl.seen = true;
    if (self.f > pl.link.mv.startup + 1) return this._endPlan();
    const d = g.dist;
    it.dirs = d > 540 ? ['forward'] : d < 300 ? ['back'] : [];
    return true;
  }

  // ── DEFEND ─────────────────────────────────────────────────
  _defend(self, opp, P, game, it, L, prof) {
    const g = this.g;
    if (AI_MOVE_STATES.has(self.state) || self.isAirborne() || !AI_GUARDABLE.has(self.state)) return false;
    const act = AI_ACTIONABLE.has(self.state);
    const sup = this._superThreat(self, opp);
    // grab supers (Meka's back-super, Andromeda's tango) are UNBLOCKABLE — jump or backdash on the flash
    if (sup && sup.kind === 'supergrab') {
      if (act && this._roll('sg', sup.ev, L.superEscape)) {
        if (!g.cornered && g.dist > 40) this._startDash('stop', 0, true); else this._startJump(null, { dir: g.cornered ? 'forward' : 'back' });
        this.mode = 'evade';
        return this._runPlan(self, opp, P, it);
      }
    }
    // WITCH TIME: never swing into the dodge — stand and wait it out
    if (sup && sup.kind === 'witch') { this.noAttackT = 20; it.block = { srcX: opp.x, low: false }; this.mode = 'defend'; this.plan = null; return true; }
    // ANTI-AIR: their jump-in, timed to the arrival (a read, not an invincible button)
    if (act && P.air && P.state !== 'launched' && this._antiAir(self, opp, P, it, L, prof)) return true;

    const pj = this._projThreat(self);
    const ml = this._meleeThreat(self, P);
    let th = null;
    if (pj && (pj.t <= 10 || !ml)) th = pj; else if (ml) th = ml;
    if (!th && sup && sup.kind === 'super') th = sup;
    if (!th) {
      // linger: trailing hits / cancels we haven't seen yet
      if (this.guardLinger > 0 && this.lastGuard) {
        if (this.live) this.guardLinger--;
        it.block = { srcX: P.x, low: this.lastGuard.low }; this.mode = 'defend';
        return true;
      }
      return false;
    }
    // standing in Blackwill's fire: hold AWAY FROM ITS CENTRE — that walks you out AND blocks the next burn tick
    // (the pool is blockable from its centre). Pre-held through hitstun so you leave the moment you can.
    if (th.p && th.p.kind === 'firepool') {
      it.dirs = [self.x < th.p.x ? 'left' : 'right']; this.plan = null; this.mode = 'hazard';
      return true;
    }
    const key = th.ev;
    const chance = th.kind === 'proj' || th.kind === 'super' ? L.projBlock : (self.state === 'blockstun' ? L.blockHold : L.block);
    if (!this._roll('blk', key, chance)) return false;   // didn't see it / chose to eat it — carry on
    // ANDROMEDA's WITCH TIME: a perceived swing in her face with a full bar → the dodge super
    if (th.kind === 'melee' && act && self.meter >= CFG.SUPER_COST && prof.supers.some(s => s.when === 'witch')
        && g.dist < 180 && th.t >= 2 && this._roll('wt', key, L.superUse * 0.7)) {
      this.plan = null; this.mode = 'super';
      if (this._press(it, 'super', 'back', 0)) return true;
      return true;
    }
    // INTERRUPT: their swing is slow and our fastest poke reaches → beat the startup (holding back:
    // a clean hit on their startup is the counter-hit cinematic). A read, so it's a gamble.
    if (th.kind === 'melee' && act && th.move && th.t >= 4 && this.noAttackT <= 0) {
      const pk = prof.pokes.filter(p => p.links[0].mv.startup + 2 < th.t && this._hitDist(p.links[0]) >= g.dist - 4);
      if (pk.length && this._roll('intr', key, Math.min(0.9, L.stuff * 0.5 * prof.counter))) {
        pk.sort((a, b) => a.links[0].mv.startup - b.links[0].mv.startup);
        this._startString(pk[0].links, { walk: 0, back: true }); this.mode = 'stuff';
        return this._runPlan(self, opp, P, it);
      }
    }
    // ANTI-ZONING: hop a ground wave while closing the distance instead of blocking it
    if (th.kind === 'proj' && th.p && act && th.guard !== 'high' && th.t >= CFG.AI_PROJ_JUMP[0] && th.t <= CFG.AI_PROJ_JUMP[1]
        && g.dist > prof.range[1] && Math.abs(th.p.vx || 0) > 0.5 && (th.p.h || 0) <= 60 && prof.jumpin.length
        && this._roll('hop', key, L.antiZone)) {
      this._startJump(this._pickJumpIn(prof), { dir: 'forward', dash: prof.airDash });
      this.mode = 'evade';
      return this._runPlan(self, opp, P, it);
    }
    // the HEIGHT READ: crouch for lows, stand for overheads; mids are fine either way
    const right = this._roll('ht', key, L.heightRead);
    const low = th.guard === 'low' ? right : th.guard === 'high' ? !right : this._roll('mh', key, 0.65);
    this.plan = null; this.mode = 'defend';
    // a FRESH block inside the parry window: sometimes it deliberately waits for the swing, then blocks
    if (th.kind === 'melee' && self.state !== 'blockstun' && L.parry > 0 && th.t > CFG.PARRY_WINDOW - 3 && th.t < 30
        && this._roll('pa', key, L.parry)) {
      it.dirs = low ? ['down'] : [];
      return true;
    }
    it.block = { srcX: th.srcX, low };
    // PUSHBLOCK: pinned in the corner under a string with gas to spare → shove them out
    if (self.state === 'blockstun' && g.cornered && self.stamina >= CFG.PUSHBLOCK_COST + 8
        && this._roll('pb', 'b' + this.blockN, L.pushblock) && this._canPress(['punch', 'kick'])) it.press = ['punch', 'kick'];
    this.lastGuard = { low }; this.guardLinger = CFG.AI_GUARD_LINGER;
    return true;
  }

  // a perceived strike that can reach us from where it is (frame data + hitbox reach + lunge)
  _meleeThreat(self, P) {
    const dist = Math.abs(self.x - P.x);
    if (P.state === 'run') {   // a dash coming in — the attack out of it is fast
      const toward = Math.sign(self.x - P.x) === P.facing;
      return toward && dist < 260 ? { kind: 'melee', guard: 'mid', srcX: P.x, ev: P.ev, t: 8 } : null;
    }
    const m = P.move;
    if (!m || !AI_MOVE_STATES.has(P.state)) return null;
    const r = aiReach(m);
    if (r <= 0) return null;   // a cast — the round itself is the threat (projectile scan)
    const reach = r + CFG.BODY_W * ((self.stats && self.stats.bodyScale) || 1) / 2 + CFG.AI_THREAT_PAD;
    if (P.air || m.active >= 999) {
      if (!P.air || dist > reach + 30 || P.y < CFG.FLOOR_Y - 320) return null;
      return { kind: 'air', guard: m.guard || 'high', srcX: P.x, ev: P.ev, t: 4 };
    }
    if (P.f > m.startup + m.active + 1) return null;   // recovery: punish territory, not a threat
    if (dist > reach) return null;
    return { kind: 'melee', guard: m.guard || 'mid', srcX: P.x, ev: P.ev, move: m, t: Math.max(0, m.startup + 1 - (P.f + this.delay)) };
  }

  // the most urgent enemy projectile we've had time to notice
  _projThreat(self) {
    if (typeof Projectiles === 'undefined') return null;
    const half = CFG.BODY_W * ((self.stats && self.stats.bodyScale) || 1) / 2;
    let best = null;
    for (const p of Projectiles) {
      if (p.dead || p.owner === self) continue;
      const seen = this.proj.get(p);
      if (!seen || this.liveN - seen.at < this.delay) continue;
      const rel = self.x - p.x, adx = Math.abs(rel), w2 = (p.w || 20) / 2;
      let t, guard = (p.move && p.move.guard) || 'mid';
      if (p.kind === 'firepool') {
        if (adx >= w2 + half + 2) continue;   // only matters if we're IN it (walking into it is the hazard filter's job)
        t = 0;
      } else if (p.kind === 'grenade') {
        if (adx > CFG.GRENADE_RADIUS + 40 || p.fuse > 26) continue;
        t = p.fuse;
      } else if (Math.abs(p.vx || 0) > 0.5) {
        if (Math.sign(p.vx) !== Math.sign(rel)) continue;   // flying away from us
        if (p.y + (p.h || 0) < self.y - CFG.BODY_H - 30 && !(p.vy > 0)) continue;   // sailing overhead
        t = (adx - w2 - half) / Math.abs(p.vx);
        if (t < -2 || t > CFG.AI_PROJ_HORIZON) continue;
      } else if (p.vy > 0) {   // falling (wrath meteor / downward wisp)
        if (adx > w2 + half + 30) continue;
        t = ((self.y - CFG.BODY_H) - (p.y + (p.h || 0))) / p.vy;
        if (t > CFG.AI_PROJ_HORIZON) continue;
      } else {                 // a planted trap (lantern): only if it's ON us while it arms
        if (adx > w2 + half + 4) continue;
        t = Math.max(0, (p.armDelay || 0) - (p.age || 0));
      }
      t = Math.max(0, t);
      if (!best || t < best.t) best = { kind: 'proj', guard, srcX: p.x, t, p, ev: 'p' + seen.id };
    }
    return best;
  }

  // frames until the nearest perceived enemy projectile reaches us (Infinity if none is coming)
  _incoming(self) {
    if (typeof Projectiles === 'undefined') return Infinity;
    let best = Infinity;
    for (const p of Projectiles) {
      if (p.dead || p.owner === self || !(Math.abs(p.vx || 0) > 0.5)) continue;
      const seen = this.proj.get(p);
      if (!seen || this.liveN - seen.at < this.delay) continue;
      const rel = self.x - p.x;
      if (Math.sign(p.vx) !== Math.sign(rel)) continue;
      best = Math.min(best, Math.max(0, Math.abs(rel) / Math.abs(p.vx)));
    }
    return best;
  }

  // super flash: which answer does this super want?
  _superThreat(self, opp) {
    if (opp.state !== 'superstart' || this.superSeen < this.delay) return null;
    const k = opp.superKind, ev = 's' + this.superEv;
    const S = STRIKE[k];   // the supers that swing first (supers.js)
    if (S) return opp.f < CFG.STRIKE_AT + CFG.STRIKE_LIVE && this.g.dist <= S.reach + S.lunge + 40 ? { kind: 'supergrab', ev } : null;
    if (k === 'witchtime' || k === 'ropeadope') return { kind: 'witch', ev };
    if (k === 'rampage' || k === 'seraph') return null;
    return { kind: 'super', guard: 'mid', srcX: opp.x, ev, t: 20 };
  }

  // ANTI-AIR: project their arc forward (we see it `delay` late) and fire our anti-air so it's live as
  // they arrive. Not early, not late — and if the read fails it just stand-blocks (air attacks are highs).
  _antiAir(self, opp, P, it, L, prof) {
    const aa = prof.aa[0];
    if (!aa) return false;
    const rel = self.x - P.x;
    if (Math.abs(rel) > 380 || !(Math.abs(rel) < 90 || Math.sign(P.vx) === Math.sign(rel))) return false;
    if (!this._roll('aa', 'j' + P.jev, L.antiAir)) return false;
    const d = this.delay, gr = P.grav || CFG.GRAVITY;
    const y = P.y + P.vy * d + 0.5 * gr * d * d, vy = P.vy + gr * d, x = P.x + P.vx * d;
    if (y >= CFG.FLOOR_Y) return false;
    const tLand = aiLandT(y, vy, gr), su = aa.mv.startup;
    const xAt = x + P.vx * Math.min(tLand, su + 2);
    if (Math.abs(xAt - self.x) > aiReach(aa.mv) + this.g.oppHalf + 24) return false;
    this.plan = null; this.mode = 'antiair';
    if (tLand <= su + 4 && tLand >= su - 3) { this._press(it, aa.btn, aa.dir, 0); return true; }
    if (tLand > su + 4) { it.block = { srcX: P.x, low: false }; return true; }   // wait for the timing in a stand guard
    return false;   // too late — the normal (stand) guard takes it
  }

  // ── PUNISH: their recovery (read off MOVES frame data) vs our fastest route that reaches ──
  _vuln(P) {
    const d = this.delay;
    switch (P.state) {
      case 'attack': {
        const m = P.move;
        if (!m || m.active >= 999 || P.f <= m.startup + m.active) return 0;
        if (P.madeHit && !m.noFlowCancel) return 0;   // a clean hit flow-cancels — they're plus, not open
        return m.startup + m.active + m.recovery - (P.f + d);
      }
      case 'land': return (P.land || CFG.LAND_FRAMES) - (P.f + d);
      case 'parried': return CFG.PARRY_ATTACKER_STAGGER - (P.f + d);
      case 'clinchgrab': return P.f > CFG.CLINCH_REACH_FRAME ? CFG.CLINCH_WHIFF_RECOVERY - (P.f + d) : 0;
      case 'throwgrab': return P.f > 5 ? 20 - (P.f + d) : 0;
      case 'gassed': return CFG.GASSED_FRAMES - (P.f + d);
      case 'hitstun': case 'crumple': return (P.stun || 0) - (P.f + d);
      case 'wallsplat': return CFG.WALLSPLAT_FRAMES - (P.f + d);
      case 'superstart':
        if (STRIKE[P.superKind] && P.f > CFG.STRIKE_AT + CFG.STRIKE_LIVE) return CFG.STRIKE_AT + CFG.STRIKE_LIVE + CFG.SUPER_RECOVERY - (P.f + d);
        return 0;
    }
    return 0;
  }
  _punish(self, opp, P, it, L, prof) {
    if (!AI_ACTIONABLE.has(self.state) || this.noAttackT > 0) return false;
    const rem = this._vuln(P);
    if (rem < 4) return false;
    const follow = P.state === 'hitstun' || P.state === 'crumple' || P.state === 'wallsplat' || P.state === 'parried';
    if (!this._roll('pun', P.ev, Math.min(0.98, (follow ? L.followup : L.punish) * prof.counter))) return false;
    const g = this.g, ws = self.stats.walkSpeed || CFG.WALK_SPEED;
    for (const s of prof.punish) {
      const l0 = s.links[0];
      if (P.state === 'gassed' && s.links.length < 2) continue;
      const gap = g.dist - (this._hitDist(l0) - 6), walkF = gap > 0 ? gap / ws : 0;
      if (walkF > 14) continue;
      if (l0.mv.startup + 1 + walkF <= rem) { this._startString(s.links, { walk: 16 }); this.mode = 'punish'; return this._runPlan(self, opp, P, it); }
    }
    if (rem >= 22 && g.dist < 460 && prof.dash.length && !follow) {
      const dm = prof.dash[(Math.random() * prof.dash.length) | 0];
      this._startDash(dm.btn, aiReach(dm.mv) + g.oppHalf, false);
      this.mode = 'punish';
      return this._runPlan(self, opp, P, it);
    }
    return false;
  }

  // ── FINISH: they're gassed and nearly dead → walk up and EXECUTE ──
  _finish(self, opp, P, it, L, prof) {
    if (!AI_ACTIONABLE.has(self.state) || P.state !== 'gassed') return false;
    const g = this.g;
    if (opp.hp <= opp.stats.maxHp * CFG.EXECUTE_HP_FRAC) {
      this.mode = 'execute'; this.plan = null;
      if (g.dist <= CFG.EXECUTE_RANGE - 8) { if (this._canPress(['punch', 'kick'])) it.press = ['punch', 'kick']; }
      else it.dirs = ['forward'];
      return true;
    }
    if (g.dist > 220 && prof.dash.length && !this.plan) { this._startDash('stop', 150, false); return this._runPlan(self, opp, P, it); }   // RUN at them
    return false;
  }

  // ── JUGGLE: we launched them — chase it in the air (air-freedom characters) or time a ground
  // re-launch as they fall back into the anti-air's reach. Once per launch, a follow-up read. ──
  _juggle(self, opp, P, it, L, prof) {
    if (P.state !== 'launched' || !AI_ACTIONABLE.has(self.state) || this.noAttackT > 0) return false;
    const g = this.g;
    if (g.dist > CFG.AI_JUGGLE_RANGE || !this._roll('jug', P.ev, L.followup)) return false;
    const h = CFG.FLOOR_Y - opp.y;
    if (prof.juggle.length) {
      if (h < 40 || opp.vy > 6) return false;   // too low / already slamming down — let it land (oki)
      const a = aiPickW(prof.juggle.map(j => [j.link, j.w]));
      this._startJump(a, { dir: g.dist > 40 ? 'forward' : 'neutral', target: 'air', chain: prof.airChain });
      this.mode = 'juggle';
      return this._runPlan(self, opp, P, it);
    }
    const aa = prof.aa[0];
    if (!aa || opp.vy <= 0) { if (g.dist > 70) it.dirs = ['forward']; this.mode = 'juggle'; return true; }   // under them while they rise
    const tLand = aiLandT(opp.y, opp.vy, (opp.stats && opp.stats.gravity) || CFG.GRAVITY);
    if (Math.abs(g.dx + opp.vx * aa.mv.startup) < aiReach(aa.mv) + g.oppHalf && tLand > aa.mv.startup - 2 && tLand < aa.mv.startup + 6) {
      this._press(it, aa.btn, aa.dir, 0); this.mode = 'juggle'; return true;
    }
    if (g.dist > 60) it.dirs = ['forward'];
    this.mode = 'juggle';
    return true;
  }

  // ── OKI: they're on the floor — OTG, ground & pound, meteor, a trap on their wakeup, a meaty,
  // a throw as the invuln ends, or bait the reversal ──
  _oki(self, opp, P, it, L, prof) {
    if (!AI_DOWN_STATES.has(P.state)) { this.oki = null; return false; }
    if (!AI_ACTIONABLE.has(self.state)) return false;
    const g = this.g;
    if (!this.oki) {
      const opts = [];
      if (Math.random() < L.oki) {
        opts.push(['otg', 2], ['gp', 1], ['meaty', 1.5], ['throw', 1.2], ['bait', 1]);
        if (prof.okiAir) opts.push(['air', 1.4]);
        if (prof.okiTrap) opts.push(['trap', 1.6]);
      }
      this.oki = { kind: opts.length ? aiPickW(opts) : 'walk', n: 0, done: false };
    }
    const o = this.oki, floored = P.state !== 'getup';
    this.mode = 'oki';
    const near = prof.range[0];
    switch (o.kind) {
      case 'otg':
        if (floored && o.n < CFG.AI_OTG_MAX) {
          if (g.dist < 140) { if (this._press(it, 'kick', 'forward', 0)) o.n++; return true; }
          if (g.dist < 300) { it.dirs = ['forward']; return true; }
        }
        o.kind = 'meaty'; break;
      case 'gp':
        if (floored && self.groundpoundCD <= 0 && self.stamina > 0) {
          if (g.dist <= CFG.GROUNDPOUND_RANGE - 12) { if (this._canPress(['punch', 'kick'])) { it.press = ['punch', 'kick']; o.kind = 'bait'; } return true; }
          if (g.dist < 300) { it.dirs = ['forward']; return true; }
        }
        o.kind = 'meaty'; break;
      case 'air':
        if (!o.done && floored) {
          if (P.state === 'downed' && g.dist > 50 && g.dist < 220) { o.done = true; this._startJump(prof.okiAir, { dir: 'forward', target: 'downed' }); return this._runPlan(self, opp, P, it); }
          it.dirs = g.dist >= 160 ? ['forward'] : g.dist < 70 && !g.cornered ? ['back'] : [];   // set up the spacing while they drop
          return true;
        }
        o.kind = 'bait'; break;
      case 'trap': {
        const z = prof.okiTrap;
        if (!o.done && z && g.dist >= (z.min || 60) - 60 && g.dist <= (z.max || 320) + 40) { o.done = true; this._startString([z.link], { walk: 0 }); return this._runPlan(self, opp, P, it); }
        if (!o.done && z && g.dist > (z.max || 320)) { it.dirs = ['forward']; return true; }
        o.kind = 'bait'; break;
      }
    }
    if (P.state === 'getup') {
      const inv = (P.invuln || 0) - this.delay;
      if (o.kind === 'meaty' && !o.done) {
        const pick = this._pickString(prof, s => this._hitDist(s.links[0]) >= g.dist - 4);
        if (pick && inv <= pick.links[0].mv.startup + 1) { o.done = true; this._startString(pick.links, { walk: 0 }); return this._runPlan(self, opp, P, it); }
      } else if (o.kind === 'throw' && !o.done) {
        if (g.dist <= this._grabRange(self) * 0.75 && inv <= CFG.CLINCH_REACH_FRAME - 1) { o.done = true; if (this._canPress(['punch', 'kick'])) it.press = ['punch', 'kick']; return true; }
      } else if (o.kind === 'bait' && g.dist < 220) { it.block = { srcX: P.x, low: true }; return true; }   // hold it, punish the reversal
    }
    // otherwise: walk into our range for the wakeup
    if (g.dist > near + 20) it.dirs = ['forward'];
    else if (g.dist < 60 && !g.cornered) it.dirs = ['back'];
    return true;
  }

  // ── METER: each character's supers, spent when the profile condition is met ──
  _super(self, opp, P, it, L, prof) {
    if (self.meter < CFG.SUPER_COST || !AI_ACTIONABLE.has(self.state) || this.noAttackT > 0) return false;
    const g = this.g;
    const bank = this.meterFullT > CFG.AI_SUPER_BANK;
    const kill = opp.hp <= opp.stats.maxHp * 0.3;
    const grounded = !P.air && !AI_DOWN_STATES.has(P.state) && P.state !== 'launched' && (P.invuln || 0) <= this.delay;
    const vuln = this._vuln(P);
    for (const r of prof.supers) {
      if (r.when === 'witch') continue;   // the dodge is a defensive read (see _defend)
      if (g.dist < (r.min || 0) || g.dist > (r.max || 99999)) continue;
      let ok = false;
      if (r.when === 'stun') ok = grounded && (['hitstun', 'crumple', 'parried', 'gassed', 'wallsplat'].includes(P.state) || vuln >= 26);
      else if (r.when === 'open') ok = grounded && P.state !== 'blockstun' && (bank || kill || vuln >= 8 || ['run', 'gassed', 'land'].includes(P.state)
        || (P.state === 'idle' || P.state === 'walk') && this._roll('so', P.ev, 0.12));
      else if (r.when === 'install') ok = self.rampage <= 0 && !(self.seraph > 0) && grounded && !(AI_MOVE_STATES.has(P.state) && g.dist < 200);
      if (ok && this._roll('sup', P.ev + r.dir + r.when, Math.min(1, L.superUse * (bank || kill ? 1.5 : 1)))) {
        this.plan = null; this.mode = 'super';
        this._press(it, 'super', r.dir || 'neutral', 0);
        return true;
      }
    }
    return false;
  }

  // ── NEUTRAL: hold the profile's range band, footsie in and out, and pick an action every so often ──
  _neutral(self, opp, P, it, L, prof) {
    const g = this.g;
    this.mode = 'neutral';
    if (self.state === 'run') { it.dirs = []; return; }   // a stray run → stop
    if (!AI_ACTIONABLE.has(self.state)) {
      // airborne with no plan (an evasive hop): swat at them on the way down if they're right there
      if (self.state === 'air' && g.dist < 130 && self.vy > 0 && prof.jumpin.length && this._roll('fa', 'j' + this.liveN, 0.25 * L.aggression)) {
        const a = prof.jumpin[0].link; this._press(it, a.btn, a.dir, 0);
      }
      return;
    }
    const aggro = L.aggression * (self.rampage > 0 ? 1.5 : 1) * (P.state === 'gassed' ? 1.5 : 1);
    let near = prof.range[0], far = prof.range[1];
    if (self.stamina < CFG.AI_LOW_STAMINA && !g.cornered) { near += 90; far += 120; }   // breathe
    if (P.rampage && prof.zoner) { near += 40; far += 60; }
    if (g.oppCornered && !prof.zoner) far = Math.min(far, near + 30);                  // keep them there
    const stalled = this.calmT > CFG.AI_STALL_FRAMES;
    const zoned = this.zoned > CFG.AI_ZONED_HIGH && g.dist > far && !prof.zoner;   // eating fireballs at range → go get them
    if (stalled || zoned) far = Math.min(far, near + 40);
    let mv;
    if (g.dist > far) mv = 1;
    else if (g.dist < near) mv = -1;
    else {
      if (this.foot.t <= 0) {
        const r = Math.random();
        this.foot.dir = r < 0.4 * aggro ? 1 : r < 0.72 ? 0 : -1;
        this.foot.t = aiRandInt(CFG.AI_FOOTSIE); this.foot.id++;
      }
      mv = this.foot.dir;
    }
    if (mv < 0 && g.cornered) mv = 0;
    // FOOTSIE CHECK: they're walking / dashing INTO our poke range → stick the poke in front of them
    // (a walk-up grab or a dash-in eats it). Approach is read from the perceived track, not their inputs.
    if (this.noAttackT <= 0 && (P.state === 'walk' || P.state === 'run')) {
      const back = this.hist[Math.max(0, this.hist.length - 1 - this.delay - 4)];
      const closing = Math.abs(self.x - back.x) - Math.abs(self.x - P.x) > 3;
      if (closing) {
        const pk = prof.pokes.filter(p => this._hitDist(p.links[0]) >= g.dist - 10 && p.links[0].mv.startup <= 9);
        if (pk.length && this._roll('stuff', P.ev, Math.min(0.98, L.stuff * prof.counter))) {
          pk.sort((a, b) => a.links[0].mv.startup - b.links[0].mv.startup);
          this._startString(pk[0].links, { walk: 0, back: true }); this.mode = 'stuff';
          this._runPlan(self, opp, P, it); return;
        }
      }
    }
    // zoner too close: hop back out with a backdash
    if (prof.zoner && g.dist < near - 50 && !g.cornered && this._roll('bd', 'f' + this.foot.id, 0.3)) {
      this._startDash('stop', 0, true);
      this._runPlan(self, opp, P, it); return;
    }
    // hazards: fire / lantern between us → don't walk in (jump a narrow pool, or wait it out)
    const hz = mv > 0 ? this._hazardAhead(self, g.dir) : null;
    if (hz) {
      mv = 0;
      if (hz.kind === 'firepool' && hz.w <= CFG.AI_POOL_JUMP_MAX_W && g.dist > hz.w && prof.jumpin.length && !this._poolAt(self, this._landX(self, g.dir))
          && this._roll('hzj', 'h' + (this.proj.get(hz) || { id: 0 }).id, 0.5 * L.aggression)) {
        this._startJump(this._pickJumpIn(prof), { dir: 'forward', dash: prof.airDash });
        this._runPlan(self, opp, P, it); return;
      }
    }
    if (this.decideT <= 0 && this.noAttackT <= 0) {
      this.decideT = Math.max(4, Math.round(aiRandInt(L.decide) / aggro));
      if (this._decide(self, opp, P, it, L, prof, { near, far, stalled, zoned, aggro })) return;
    }
    // they're stuck in a blockstun / hitstun we caused: come right back (frame trap / throw mixup)
    if (this.decideT > 8 && (P.state === 'blockstun' || P.state === 'hitstun') && g.dist < far) this.decideT = 2 + ((Math.random() * 6) | 0);
    it.dirs = mv > 0 ? ['forward'] : mv < 0 ? ['back'] : [];
    // GUARD POSTURE: inside their reach and not stepping in → sit in a guard (what a player does when they're
    // not pressing buttons). Crouch by default; stand if they've shown a taste for overheads. A posture, not a
    // read — fast lows / overheads are beaten by THIS, slow ones by the reaction guard in _defend.
    if (mv <= 0 && g.dist < aiThreatRange(opp.char) + g.oppHalf + 30 && !P.air && this._roll('pre', 'f' + this.foot.id, L.preBlock)) {
      it.block = { srcX: opp.x, low: !this._roll('ph', 'f' + this.foot.id, this.oppHigh), posture: true };
    }
  }

  _decide(self, opp, P, it, L, prof, c) {
    const g = this.g, w = prof.w;
    const turtle = this.turtle > CFG.AI_TURTLE_HIGH;
    const strings = prof.strings.filter(s => (!s.rampage || self.rampage > 0) && this._hitDist(s.links[0]) + 26 >= g.dist && aiReach(s.links[0].mv) > 0);
    const pokes = prof.pokes.filter(p => this._hitDist(p.links[0]) + 6 >= g.dist);
    const zones = prof.zone.filter(z => g.dist >= z.min && g.dist <= z.max && !(this.zoneCd[z.move] > this.liveN));
    const grabOk = !AI_GRAB_EXCLUDE.has(P.state) && !P.air
      && !((self.char.chainsawGrab || self.char.id === 'xamora') && (P.state === 'hitstun' || P.state === 'blockstun'));
    const W = {
      string: strings.length ? w.string * c.aggro : 0,
      poke: pokes.length ? w.poke : 0,
      zone: zones.length ? w.zone : 0,
      jumpin: prof.jumpin.length && g.dist >= prof.jump[0] && g.dist <= prof.jump[1] && !P.air ? w.jumpin * c.aggro : 0,
      dash: g.dist > c.far + 40 ? w.dash * c.aggro * (g.dist > c.far + CFG.AI_DASH_GAP ? 2 : 1) : 0,
      grab: grabOk && g.dist <= this._grabRange(self) * 0.95 ? w.grab : 0,
      wait: w.wait / c.aggro,
    };
    if (turtle) { W.grab *= 3; W.jumpin *= 2; W.string *= 1.3; }
    if (P.state === 'blockstun') W.grab *= 1.5;
    if (c.zoned) { W.dash *= 3; W.jumpin *= 2; W.wait *= 0.25; }
    if (this._incoming(self) < 45) { W.dash = 0; W.jumpin *= 1.5; }
    if (W.jumpin && this._poolAt(self, this._landX(self, g.dir))) W.jumpin = 0;   // don't jump INTO the fire   // a shot is on its way: dash in BETWEEN shots, not into one
    if (c.stalled) { W.dash *= 3; W.jumpin = W.jumpin ? W.jumpin * 2 : (prof.jumpin.length && g.dist < 360 ? 0.6 : 0); W.wait *= 0.2; if (!prof.zoner) W.zone *= 0.5; }
    if (self.stamina < CFG.AI_LOW_STAMINA) { W.string *= 0.3; W.dash = 0; W.jumpin *= 0.3; }
    if (g.cornered && g.dist < 150) { W.grab *= 1.6; W.jumpin += prof.jumpin.length ? 0.6 * c.aggro : 0; }   // get OUT: throw swaps sides, a jump goes over
    const act = aiPickW(Object.keys(W).map(k => [k, W[k]]));
    switch (act) {
      case 'string': {
        const s = this._pickString(prof, x => strings.includes(x), turtle, P);
        if (!s) return false;
        this._startString(s.links);
        return this._runPlan(self, opp, P, it);
      }
      case 'poke': {
        const p = aiPickW(pokes.map(x => [x, x.w * (this._hitDist(x.links[0]) >= g.dist - 4 ? 1.5 : 1)]));
        this._startString(p.links, { walk: 6 });
        return this._runPlan(self, opp, P, it);
      }
      case 'zone': {
        const z = aiPickW(zones.map(x => [x, x.w]));
        this.zoneCd[z.move] = this.liveN + (z.cd || 60);
        if (z.aim) this.plan = { type: 'zone', link: z.link, ph: 0, t: 0, age: 0 };
        else this._startString([z.link], { walk: 0 });
        return this._runPlan(self, opp, P, it);
      }
      case 'jumpin':
        this._startJump(this._pickJumpIn(prof), { dir: 'forward', dash: prof.airDash && Math.random() < 0.5, chain: prof.airChain });
        return this._runPlan(self, opp, P, it);
      case 'dash': {
        const ends = [['stop', 2], ['grab', turtle ? 3 : 0.8]];
        for (const d of prof.dash) ends.push([d, 1]);
        if (self.char.moves.slidetackle) ends.push(['slide', 0.6]);
        const e = aiPickW(ends);
        let end = e, stop = c.far;
        if (e && e.btn) { end = e.btn; stop = aiReach(e.mv) + g.oppHalf; }
        else if (e === 'grab') stop = this._grabRange(self) * 0.6;
        else if (e === 'slide') stop = aiReach(self.char.moves.slidetackle) + g.oppHalf + 30;
        this._startDash(end, stop, false);
        return this._runPlan(self, opp, P, it);
      }
      case 'grab':
        this.plan = { type: 'grab', t: 0, age: 0 };
        return this._runPlan(self, opp, P, it);
    }
    return false;   // wait — a beat of nothing (footsies keep moving)
  }

  _pickString(prof, filter, turtle, P) {
    const list = prof.strings.filter(s => filter(s));
    if (!list.length) return null;
    return aiPickW(list.map(s => {
      let w = s.w;
      if (turtle && s.tag) w *= 2.5;                              // crack the guard: lows + overheads
      if (P && P.crouch && s.tag === 'high') w *= 1.8;            // they're ducking → overhead
      if (P && P.state === 'walk' && s.tag === 'low') w *= 1.4;   // walking back (standing guard) → low
      if (s.rampage) w *= 1.5;
      return [s, w];
    }));
  }
  _pickJumpIn(prof) { return prof.jumpin.length ? aiPickW(prof.jumpin.map(j => [j.link, j.w])) : null; }

  // where a jump in direction `dir` (±1, 0 = straight up) comes down, and whether a live enemy fire pool covers x
  _landX(self, dir) {
    const st = self.stats, t = 2 * Math.abs(st.jumpVel || CFG.JUMP_VEL) / (st.gravity || CFG.GRAVITY);
    return self.x + dir * (st.jumpDriftFwd || CFG.JUMP_DRIFT_FWD) * t;
  }
  _poolAt(self, x) {
    if (typeof Projectiles === 'undefined') return null;
    for (const p of Projectiles) if (!p.dead && p.owner !== self && p.kind === 'firepool' && Math.abs(p.x - x) < p.w / 2 + 40) return p;
    return null;
  }

  // an enemy fire pool / lantern just ahead in the walk direction (respected per the level's hazard read)
  _hazardAhead(self, dir) {
    if (typeof Projectiles === 'undefined') return null;
    const half = CFG.BODY_W * ((self.stats && self.stats.bodyScale) || 1) / 2;
    for (const p of Projectiles) {
      if (p.dead || p.owner === self) continue;
      const trap = p.kind === 'firepool' || (p.move && !p.vx && !p.vy && p.kind === 'magic');
      if (!trap) continue;
      const seen = this.proj.get(p);
      if (!seen || this.liveN - seen.at < this.delay) continue;
      const nearEdge = (p.x - dir * (p.w || 40) / 2 - self.x) * dir - half;   // gap from our leading edge to its near edge
      if (nearEdge < CFG.AI_HAZARD_LOOK && nearEdge > -(p.w || 40) && this._roll('hz', seen.id, this.L.hazard)) return p;
    }
    return null;
  }
}
