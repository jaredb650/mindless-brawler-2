// ─────────────────────────────────────────────────────────────
// Match flow: the layer ABOVE a single fight.
//   match  = N rounds (SETTINGS 'rounds' = rounds to win; 1 = the classic one-KO match)
//   round  = intro ('ROUND N' / 'FINAL ROUND' → 'FIGHT!', bodies locked) → fight
//            → K.O. / TIME! → round-end beat → next round, or the RESULTS screen
// plus the per-match stats the results screen shows, the session win tally,
// and TRAINING-mode upkeep (never KO, HP/stamina refill, infinite meter,
// position resets, the block-all dummy's read).
//
// main.js owns the loop and calls in at fixed points:
//   resetMatch()  → matchBegin() then resetRound() → roundBegin()
//   logicStep()   → statsStep(), trainingStep(), roundSkipInput(), introStep(), timerStep(),
//                   roundKO() inside the KO block, roundOverStep() after the slow-mo
// menu.js owns the scenes (results / pause / training menu) and their drawing.
// Everything here is SYSTEM-level: it never touches a move, a character's data
// or how any fighter plays — it only frames the fight.
// ─────────────────────────────────────────────────────────────

// Training position resets (the pause menu's RESET row + the quick-reset key).
const TRAINING_RESETS = [
  { id: 'center', label: 'CENTER' },
  { id: 'dummycorner', label: 'DUMMY IN CORNER' },
  { id: 'youcorner', label: 'YOU IN CORNER' },
];
// Training dummy behaviours = game.dummyMode values (0..3 are the original system-key modes).
//   0 human P2 · 1 idle · 2 stand-block · 3 CPU · 4 crouch-block · 5 block-all (reads the height)
const TRAINING_DUMMIES = [
  { mode: 1, label: 'IDLE' },
  { mode: 2, label: 'STAND BLOCK' },
  { mode: 4, label: 'CROUCH BLOCK' },
  { mode: 5, label: 'BLOCK ALL' },
  { mode: 3, label: 'CPU' },
  { mode: 0, label: 'P2 PLAYER' },
];

// Defaults for every match-flow field the HUD / menus read. Called once from main.js
// right after the `game` object exists (so this file can load before main.js).
function initMatchState(g) {
  Object.assign(g, {
    mode: 'cpu',            // 'cpu' (1P vs CPU) | '2p' (local versus) | 'training'
    training: false,        // TRAINING: never KO, refills, training pause menu, system digit keys live
    round: 1,               // current round number (1-based)
    roundsToWin: 1,         // snapshot of SETTINGS 'rounds' at match start (a mid-match change applies next match)
    roundTimeSec: 0,        // snapshot of SETTINGS 'roundTime' at match start (0 = no clock)
    roundWins: [0, 0],      // rounds taken this match (the HUD pips)
    timeLeft: 0,            // round clock, in logic frames (0 with the clock off)
    timeUp: false,          // the round ended on the clock — bodies go neutral, no more KO
    intro: 0,               // frames left in the round intro (fighters locked while > 0)
    roundEndT: 0,           // frames left in the post-KO beat before the next round / results
    matchOver: false,       // a side reached roundsToWin (or a final double KO = draw)
    matchWinner: null,      // 0 | 1 | -1 (draw) once matchOver
    koText: '',             // the last round's finisher read ('K.O.', 'FLATLINED.', 'TIME!' …) — the results header
    stats: [newMatchStats(), newMatchStats()],
    lastCombo: [null, null],// per ATTACKER side: { hits, dmg } of their latest combo (training FRAME DATA readout)
    wins: [0, 0],           // session tally — reset whenever the matchup (mode or either fighter) changes
    tallyKey: '',
    results: null,          // frozen snapshot for the results screen
    frameData: false,       // TRAINING FRAME DATA overlay (advantage, input history, last combo) — hitboxes are game.debug
    trainingOpts: { meter: 'normal', hpRefill: true, resetPos: 'center' },
    toast: null,            // { text, t } — M / V / options feedback, drawn top-center in every scene
    inMatch: false,         // a match is live (fight / pause / results / pause sub-screens) → fight music
  });
  g._statHp = [0, 0]; g._statState = ['', '']; g._calm = [0, 0];
}

function newMatchStats() { return { dmg: 0, maxHits: 0, maxComboDmg: 0, parries: 0 }; }

// display name for a fighter: the character's display name (MEKA / ANDROMEDA / …), never the internal id
function fighterName(f) {
  if (!f) return '';
  const c = f.char || (typeof CHARACTERS !== 'undefined' && CHARACTERS[f.charType]);
  return (c && c.name) || f.name || '';
}
// who is behind a side: P1 · P2 (human) · CPU · DUMMY (training)
function sideTag(i) {
  if (i === 0) return 'P1';
  if (game.dummyMode === 0) return 'P2';
  return game.dummyMode === 3 ? 'CPU' : 'DUMMY';
}

function showToast(text) { game.toast = { text, t: CFG.TOAST_FRAMES }; }

// ── match / round lifecycle ─────────────────────────────────
// A fresh MATCH (startFight, REMATCH, results → rematch): rounds + stats zeroed.
function matchBegin() {
  const rounds = Math.max(1, Math.min(5, (SETTINGS.get('rounds') | 0) || 1));
  game.roundsToWin = game.training ? 1 : rounds;
  game.roundTimeSec = game.training ? 0 : Math.max(0, SETTINGS.get('roundTime') | 0);
  game.round = 1;
  game.roundWins = [0, 0];
  game.matchOver = false; game.matchWinner = null;
  game.koText = '';
  game.stats = [newMatchStats(), newMatchStats()];
  game.lastCombo = [null, null];
  game.results = null;
}

// Called at the end of resetRound() (main.js), after bodies + arena are fresh.
function roundBegin() {
  game.timeLeft = game.roundTimeSec > 0 ? game.roundTimeSec * 60 : 0;
  game.timeUp = false;
  game.roundEndT = 0;
  game._statHp = game.fighters.map(f => f.hp);
  game._statState = game.fighters.map(f => f.state);
  game._calm = [0, 0];
  if (game.training) {
    game.intro = 0;   // training is live instantly — no lock
    if (game.trainingOpts.meter === 'infinite') for (const f of game.fighters) f.meter = CFG.MAX_METER;
    placeTrainingBodies();
    return;
  }
  game.intro = CFG.ROUND_INTRO_FRAMES;
  const [f1, f2] = game.fighters;
  game.banner = { text: roundIntroText(), sub: `${fighterName(f1)}   vs   ${fighterName(f2)}`, timer: CFG.ROUND_INTRO_FRAMES - CFG.ROUND_INTRO_FIGHT_AT, born: game.frame };
  playSfx('banner_slam', { vol: 0.6 }); if (game.roundsToWin > 1) playSfx(roundIntroText() === 'FINAL ROUND' ? 'ann_final_round' : 'ann_round_' + Math.min(5, game.round));
}

function roundIntroText() {
  const n = game.roundsToWin;
  if (n <= 1) return 'READY';
  if (game.roundWins[0] === n - 1 && game.roundWins[1] === n - 1) return 'FINAL ROUND';
  return 'ROUND ' + game.round;
}

// The intro beat: bodies breathe (idle clocks only), nothing else runs. Pads are still
// sampled by logicStep (unfrozen) so a press in the last few frames buffers into frame 1.
function introStep() {
  game.intro--;
  for (const f of game.fighters) { f.f = (f.f || 0) + 1; f.animClock = (f.animClock || 0) + 1; }
  if (game.intro === CFG.ROUND_INTRO_FIGHT_AT) {
    game.banner = { text: 'FIGHT!', sub: '', timer: CFG.ROUND_INTRO_FIGHT_AT + CFG.ROUND_FIGHT_LINGER, born: game.frame };
    playSfx('fight_start');
  }
}

// Round clock: ticks only on frames the fight actually advances (not through supers,
// cinematics, hitstop or the intro) — a cinematic never eats the clock.
function timerStep() {
  if (game.training || game.timeLeft <= 0 || game.matchState !== 'fight' || game.intro > 0) return;
  game.timeLeft--;
  if (game.timeLeft === 0) roundTimeUp();
}

function roundTimeUp() {
  const [f1, f2] = game.fighters;
  const r1 = f1.hp / f1.stats.maxHp, r2 = f2.hp / f2.stats.maxHp;
  const w = r1 > r2 + 1e-9 ? 0 : r2 > r1 + 1e-9 ? 1 : -1;
  game.matchState = 'ko';
  game.timeUp = true;
  game.koText = 'TIME!';
  const sub = awardRound(w);
  game.banner = { text: 'TIME!', sub, timer: 999999, born: game.frame };
  game.roundEndT = CFG.TIMEOUT_END_DELAY;
  playSfx('ann_time');
}

// The KO block (main.js) calls this once per round with the winner's side (-1 = double KO)
// and the finisher read it computed. Returns the banner's sub line.
function roundKO(winnerIdx, koText) {
  game.koText = koText;
  game.roundEndT = CFG.ROUND_END_DELAY;
  return awardRound(winnerIdx);
}

// Credit the round, decide the match, bump the session tally. -1 = both take it.
function awardRound(w) {
  const n = game.roundsToWin;
  if (w === -1) { game.roundWins[0]++; game.roundWins[1]++; }
  else game.roundWins[w]++;
  const a = game.roundWins[0] >= n, b = game.roundWins[1] >= n;
  if (a || b) {
    game.matchOver = true;
    game.matchWinner = a && b ? -1 : a ? 0 : 1;
    if (game.matchWinner >= 0) game.wins[game.matchWinner]++;
  }
  const who = i => `${sideTag(i)}  ${fighterName(game.fighters[i])}`;
  if (game.matchOver) return game.matchWinner === -1 ? 'DRAW' : `${who(game.matchWinner)}  WINS`;
  return w === -1 ? 'BOTH TAKE THE ROUND' : `${who(w)}  TAKES ROUND ${game.round}`;
}

// Skip the post-KO beat with jump. Read right after the pads sample and BEFORE the bodies
// update — otherwise the (living) winner's own jump would eat the press. Only P1 — or a
// HUMAN P2 — can skip: the CPU's synthetic presses never advance the match.
function roundSkipInput() {
  if (game.training || game.roundEndT <= 0) return;
  if (pad1.pressed.jump || (game.dummyMode === 0 && pad2.pressed.jump)) {
    pad1.consume('jump'); pad2.consume('jump');   // the skip press doesn't also jump
    game.roundEndT = 1;                            // → resolves at this tick's roundOverStep
  }
}

// After the KO slow-mo: hold the beat, then the next round or the results screen.
function roundOverStep() {
  if (game.roundEndT === CFG.ROUND_END_DELAY) { const w = game.fighters.find(f => f.hp >= f.stats.maxHp && f.opp.hp <= 0); if (w) playSfx('ann_flawless'); else if (game.matchOver) playSfx(game.matchWinner < 0 ? 'ann_tie' : 'ann_winner'); }
  if (game.roundEndT > 0) game.roundEndT--;
  if (game.roundEndT > 0) return;
  if (game.matchOver) openResults();
  else { game.round++; resetRound(CFG.ROUND_KEEP_METER); }
}

function openResults() {
  const [f1, f2] = game.fighters;
  game.results = {
    winner: game.matchWinner,
    koText: game.koText,
    ids: [f1.charType, f2.charType],
    names: [fighterName(f1), fighterName(f2)],
    tags: [sideTag(0), sideTag(1)],
    roundWins: game.roundWins.slice(),
    rounds: game.round,
    stats: game.stats.map(s => Object.assign({}, s)),
  };
  game.scene = 'results';
  game.menu.sel = 0;
  game.menu.resLock = CFG.RESULTS_INPUT_LOCK;
  game.menu.confirmArm = -1;
}

// ── per-match stats (read by the results screen) ────────────
// Sampled every fight tick BEFORE any gate returns, so damage dealt inside cinematics and
// freezes is still counted (it's diffed off hp, not hooked into every damage site).
function statsStep() {
  for (let i = 0; i < 2; i++) {
    const f = game.fighters[i], o = 1 - i, st = game.stats[o];
    const prev = game._statHp[i];
    if (f.hp < prev) st.dmg += prev - f.hp;
    game._statHp[i] = f.hp;
    if (f.comboHits > 0 && (f.inHitState() || f.state === 'executed')) {
      if (f.comboHits > st.maxHits) st.maxHits = f.comboHits;
      if ((f.comboDmg | 0) > st.maxComboDmg) st.maxComboDmg = f.comboDmg | 0;
      game.lastCombo[o] = { hits: f.comboHits, dmg: f.comboDmg | 0 };
    }
    if (f.state === 'parried' && game._statState[i] !== 'parried') st.parries++;   // their attack got parried → credit the parrier
    game._statState[i] = f.state;
  }
}

// ── TRAINING ───────────────────────────────────────────────
// Runs every training tick (also through freezes/cines): the dummy never dies, meter can be
// infinite, and HP + stamina snap back once a body has been back in neutral for a beat.
const TRAINING_CALM = new Set(['idle', 'walk', 'crouch', 'run', 'air', 'land']);
function trainingStep() {
  const o = game.trainingOpts;
  for (let i = 0; i < 2; i++) {
    const f = game.fighters[i];
    if (f.hp <= 0) f.hp = 1;                                  // never KO — a lethal combo still plays out, they just get up
    if (o.meter === 'infinite') f.meter = CFG.MAX_METER;
    // a lethal sword finisher still decapitates (it plays out) — the dummy grows its head back
    // once it's on its feet again, instead of fighting on headless until the next reset
    if (f.decapitated && TRAINING_CALM.has(f.state)) f.decapitated = false;
    const hurt = f.hp < f.stats.maxHp || f.stamina < f.stats.maxStamina;
    if (o.hpRefill && hurt && TRAINING_CALM.has(f.state)) {
      if (++game._calm[i] >= CFG.TRAINING_REFILL_DELAY) { f.hp = f.stats.maxHp; f.stamina = f.stats.maxStamina; game._calm[i] = 0; game._statHp[i] = f.hp; }
    } else game._calm[i] = 0;
  }
}

// Seat both bodies for the chosen training reset spot (called by roundBegin in training).
function placeTrainingBodies() {
  const [f1, f2] = game.fighters, gap = CFG.TRAINING_CORNER_GAP, edge = 60;
  const pos = game.trainingOpts.resetPos;
  if (pos === 'dummycorner') { f2.x = CFG.WALL_R - edge; f1.x = f2.x - gap; }
  else if (pos === 'youcorner') { f1.x = CFG.WALL_L + edge; f2.x = f1.x + gap; }
  else { f1.x = f1.spawnX; f2.x = f2.spawnX; }
  f1.facing = f2.x >= f1.x ? 1 : -1; f2.facing = -f1.facing;
  for (const f of game.fighters) { f.prevX = f.x; f.prevY = f.y; }
}

// Quick reset (Backspace, or the training menu's RESET row): fresh bodies at the chosen spot,
// meter kept, arena cleared. Not a new match — the stats/tally don't care in training.
function trainingReset() {
  resetRound(true);
  pad1.flush(); pad2.flush();
  showToast('RESET — ' + (TRAINING_RESETS.find(r => r.id === game.trainingOpts.resetPos) || TRAINING_RESETS[0]).label);
}

// Block-all dummy: crouch by default (blocks lows + mids), stand vs anything that must be
// blocked high — a jump-in, an overhead mid-swing, a 'high' projectile closing in.
function dummyWantsLow(att, self) {
  if (att.isAirborne()) return false;
  if (att.state === 'attack' && att.move && att.move.guard === 'high') return false;
  for (const p of (typeof Projectiles !== 'undefined' ? Projectiles : [])) {
    if (p.owner === att && !p.dead && p.move && p.move.guard === 'high' && Math.abs(p.x - self.x) < 300) return false;
  }
  return true;
}

// Session tally belongs to a matchup: changing the mode or either fighter starts a fresh count.
function syncTally() {
  const key = game.mode + '|' + game.fighters[0].charType + '|' + game.fighters[1].charType;
  if (key !== game.tallyKey) { game.tallyKey = key; game.wins = [0, 0]; }
}
