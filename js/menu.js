// ─────────────────────────────────────────────────────────────
// Menu / front-end: a thin SCENE layer over the fight loop.
//   game.scene ∈ title | mode | select | loading | movelist | controls | options |
//                bindings | fight | paused | results
// Menu scenes run menuStep() (nav drained from KeyQueue) and draw via drawMenu();
// 'paused' and 'results' freeze the fight and overlay drawPauseOverlay() /
// drawResults(). main.js owns the branch in logicStep()/frame(); match.js owns the
// rounds / results data / training upkeep — this file owns the nav, the
// transitions, the move-list data, and all the menu drawing.
//
// Sub-screens (move list / controls / options / key bindings) are PUSHED on a small
// scene stack, so the same screen opened from the main menu or from the pause menu
// returns to wherever it came from.
//
// Menu input is KEY-QUEUE only (keyboard + the gamepad's pushed keyboard-equivalent
// codes). The CPU drives P2 with synthetic pad states, never key events — so it can
// never confirm a menu, skip a results screen or start a rematch.
// ─────────────────────────────────────────────────────────────

const MODE_OPTS = ['1P  vs  CPU', '2P  LOCAL', 'TRAINING', 'MOVE  LIST', 'CONTROLS', 'OPTIONS'];
const MODE_BLURB = [
  'Fight the CPU.  Difficulty is set on the select screen (↑ ↓) or in OPTIONS.',
  'Two players, one keyboard (or gamepads).',
  'Free practice: the dummy never dies, HP + meter refill, frame data, position resets.',
  'Every fighter\'s full move list.',
  'Keys, the basics, and how to read the move list.',
  'Volume, scanlines, screen shake, CPU level, rounds, round timer, key bindings.',
];
const RESULT_OPTS = ['REMATCH', 'CHARACTER SELECT', 'MAIN MENU'];
const CPU_LEVELS = ['EASY', 'NORMAL', 'HARD', 'MINDLESS'];

// One-line fighting-style blurb shown when a fighter is highlighted on the select grid.
const CHAR_STYLE = {
  brawler: 'Cyborg brawler. Close-range powerhouse with deep combo routes — heavy punches and kicks that chain forever. Medium health, medium speed.',
  vesper:  'Stealth assassin. Blink-fast knife strings into devastating point-blank gun combos. Lower health, but blistering speed makes her lethal.',
  xamora:  'Fallen-angel heavyweight. Slow but devastating long-range staff sweeps and battle magic. The tank — huge health, controls the whole screen.',
  giiiooo: 'Street boxer. Fastest fighter in the game — flicker jabs, snap foot-jabs, and triple air strings. Paper health, tiny hits… until MINDLESS RAMPAGE.',
  blackwill: 'Heavy grappler. The biggest, slowest thing in the game — machete rekkas, an armored shoulder, molotov fire zones, bouncing grenades, and the CHAINSAW RIP grab.',
};
// Locked / coming-soon fighters: shown on the select grid as teasers but NOT selectable yet.
// (Both former teasers are REAL now — GIIIOOO and BLACKWILL live in CHAR_ROSTER. Keep the
// list for future reveals.)
const LOCKED_FIGHTERS = [];
// The full select grid = playable roster + locked teasers + the RANDOM slot (built lazily
// once CHAR_ROSTER exists). RANDOM is always LAST so roster indices == grid indices.
let SELECT_SLOTS = null;
function selectSlots() {
  if (!SELECT_SLOTS) {
    SELECT_SLOTS = CHAR_ROSTER.map(id => ({ id, name: CHARACTERS[id].name, portrait: id, locked: false, note: CHAR_STYLE[id] || '' }));
    SELECT_SLOTS = SELECT_SLOTS.concat(LOCKED_FIGHTERS);
    SELECT_SLOTS.push({ id: 'random', name: 'RANDOM', portrait: 'random', locked: false, random: true, note: 'Let fate pick. Resolved the moment you lock in.' });
  }
  return SELECT_SLOTS;
}

// ── per-fighter move lists, each split into two columns (left/right) ──
const MOVELISTS = {
  brawler: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash (invuln)', 'dbl-tap away'],
        ['Block / low block', 'hold away · down-away'], ['Parry', 'tap away ≤7f pre-hit'],
      ] },
      { title: 'PUNCHES', rows: [
        ['Jab — range-finder', 'P'], ['Cross', '▶ P'], ['Hook (ender)', 'cross → ▶ P'],
        ['Uppercut (launch)', '↑ P'], ['Backfist', '◀ P'], ['Body jab', '↓ P'],
      ] },
      { title: 'KICKS', rows: [
        ['Leg kick (low)', 'K'], ['Front kick', '▶ K'], ['Sweep (low ender)', '↓ K'],
        ['Axe kick (overhead)', '↑ K'], ['Spinning back kick', '◀ K'], ['Soccer kick (OTG)', '▶ K vs downed'],
      ] },
      { title: 'AERIALS', rows: [
        ['Air punch / kick', 'P / K in air'], ['Divekick', '↓ K in air'],
      ] },
      { title: 'FLYING / DASH', rows: [
        ['Flying knee', '↑ K, tap JUMP'], ['Flying uppercut', '↑ P, tap JUMP'],
        ['Dash attack', 'run + P/K'], ['Slide tackle', 'run + ↓'],
      ] },
    ],
    R: [
      { title: 'CLINCH / THROWS', rows: [
        ['Clinch', 'P+K (neutral)'], ['  dirty punch / knee', 'P / K'], ['  judo throw', '◀ back'],
        ['Clinch throw', 'P+K mid-string'],
      ] },
      { title: 'STRING SPECIALS', rows: [
        ['Auto-combo (land full string)', 'P ▶P ↑P ▶P'], ['  └ Sword combo → side-spike', 'then ◀ K'],
        ['Machine-gun blows', '3 jabs (auto)'],
        ['Overhand (electric)', 'machinegun → ▶ P'], ['Superman punch', 'front kick → ▶ P'],
        ['Liver shot', 'body jab → ↓ P'], ['Gazelle hook', '2 jabs → ▶ P'],
        ['Spinning elbow', 'backfist → ▶ P'], ['Calf kick', 'leg kick → K'],
        ['Tornado kick', 'front kick → ◀ K'], ['Elbow drop (spike)', 'juggle: jump → ↓ P'],
        ['German suplex', 'clinch knee → ↑ P+K'],
      ] },
      { title: 'KNOCKDOWN TECH', rows: [
        ['Back-roll', 'tap away on bounce'], ['Kip-up', 'jump on landing'],
        ['Wakeup roll', 'tap dir on wakeup'], ['Throw tech', 'mash P+K'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['Mech Cannon', 'super (neutral)'], ['Overdrive Beam', 'super + ▶'],
        ['Super Combo → sword', 'super + ◀'],
      ] },
      { title: 'FINISHERS', rows: [
        ['Ground & Pound', 'P+K over downed'], ['Execution', 'P+K vs gassed <10%'],
        ['The Flatliner', 'just-frame overhand'],
      ] },
    ],
  },

  vesper: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash (invuln)', 'dbl-tap away'],
        ['Air-dash', 'dbl-tap in air'], ['Double / wall jump', 'jump in air / into wall'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'KNIFE  (P)', rows: [
        ['Stab', 'P'], ['Knife rekka 1-2-3', 'P, P, P'],
        ['Thrust', '▶ P'], ['Rising slash (launch)', '↑ P'],
        ['Hamstring (buckle)', '↓ P'], ['Pistol', '◀ P'],
      ] },
      { title: 'GUN-KATA  (K)', rows: [
        ['Gun kick', 'K'], ['Front kick', '▶ K'], ['Side kick', 'front kick → K'],
        ['Upshot (anti-air)', '↑ K'], ['Rifle', '↓ K'], ['Shotgun', '◀ K'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air slash', 'P'], ['Aerial upslash', '↑ P'], ['Iaido blink', '▶ P'],
        ['Triple-slash dive', '↓ P'], ['Jump kick', 'K'], ['Scissor takedown', '↑ K'],
        ['Air uzi', '▶ K'], ['Air spike', '↓ K'],
      ] },
      { title: 'SIGNATURE CHAINS', rows: [
        ['Aerial Rave', 'stab → thrust → rising slash'],
        ['Skyhook', 'rising slash  ×2'],
        ['Shish Kebab', 'stab → arc → thrust'],
        ['Execution', 'thrust → hamstring → pistol'],
        ['Skeet', 'thrust → hamstring → shotgun'],
        ['Bullet arts', 'hold P/K after a hit'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['Bullet Climax', 'super (neutral)'], ['Killer Tango', 'super + ▶'], ['Witch Time', 'super + ◀'],
      ] },
      { title: 'FINISHERS / TECH', rows: [
        ['Ground & Pound', 'P+K over downed'], ['Throw tech', 'mash P+K'],
        ['Back-roll / kip-up', 'tap away  /  jump on landing'],
      ] },
    ],
  },

  xamora: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['High jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Double jump', 'jump in air'], ['Wing Burst', 'dbl-tap in air'], ['Glide', 'hold jump while falling'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'STAFF  (P)', rows: [
        ['Staff Swat', 'P'], ['Spear Flurry', 'P → P'], ['Ring Smash', 'P → P → P'],
        ['Extend Thrust', '▶ P'], ['Rising Pole (launch)', '↑ P'],
        ['Staff Sweep (low)', '↓ P'], ['Crescent Slam', '◀ P'],
      ] },
      { title: 'KICKS & SPELLS  (K)', rows: [
        ['Vacuum (pull-in)', 'K'], ['Spear Rush', '▶ K'], ['Skypillar (anti-air)', '↑ K'],
        ['Lantern (trap orb)', '↓ K'], ['Smite (electrocute)', '◀ K'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air Staff', 'P'], ['Wing Beat (air-to-air)', '↑ P'], ['Glide Poke', '▶ P'],
        ['Meteor Staff (spike)', '↓ P'], ['Falling Star', 'K'], ['Sky Talon (air grab)', '↑ K'],
        ['Dive Bomb', '↓ K'],
      ] },
      { title: 'SIGNATURE CHAINS', rows: [
        ['ASCENSION', 'P → P → ↑ K'], ['IMPALER (to the wall)', '▶ K → ▶ P'],
        ['ORB SMASH', '↓ K, then hit your own lantern'],
        ['Lance Charge / Wing Cyclone', 'run + P / K'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['Wrath of God (meteor storm)', 'super (neutral)'], ['Judgment (swing — must hit)', 'super + ▶'],
        ['Seraph (6 lights fight for you)', 'super + ◀'],
      ] },
      { title: 'FINISHERS / TECH', rows: [
        ['Talon Snatch (command grab)', 'P+K'], ['Ground & Pound', 'P+K over downed'],
        ['Throw tech', 'mash P+K'], ['Back-roll / kip-up', 'tap away  /  jump on landing'],
      ] },
    ],
  },
  giiiooo: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move (fastest in game)', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Double jump', 'jump in air'], ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'HANDS  (P) — the boxing', rows: [
        ['Flicker Jab', 'P'], ['One-Two (2 hits)', '▶ P'], ['Step-in Overhand', 'one-two → ▶ P'],
        ['Rising Hook (launch)', '↑ P'], ['Shovel Hook (body ×2)', '↓ P'], ['Check Hook (bait)', '◀ P'],
      ] },
      { title: 'FEET  (K) — the foot jabs', rows: [
        ['Foot Jab', 'K'], ['Shin Rain (rekka)', 'K → K → K'], ['Slide Kick (low)', '▶ K'],
        ['Snap Lift (launch)', '↑ K'], ['Ankle Flick (low / OTG)', '↓ K'], ['Whip Kick (his hardest)', '◀ K'],
      ] },
      { title: 'SIGNATURE CHAINS', rows: [
        ['COMBINATION', 'P → P → ▶ P → ▶ P'], ['SKY RAVE', 'P → K → ↑ K'], ['LIGHTS OUT', '↓ P → ▶ P → ▶ P'],
      ] },
    ],
    R: [
      { title: 'AIR FREEDOM — 3 attacks per airtime', rows: [
        ['Air Flicker', 'P'], ['Cross Straight', '▶ P'], ['Sky One-Two (juggle up)', '↑ P'], ['Gut Drop', '↓ P'],
        ['Double Foot Jab', 'K'], ['Bicycle Kick (juggle glue)', '↑ K'], ['Jet Kick (surges forward)', '▶ K'], ['Stomp Dive (safe)', '↓ K'],
        ['Chain them!', 'up to 3 per jump · dbl-jump refreshes'],
      ] },
      { title: 'HYPE — land 5 different moves', rows: [
        ['KNOCKOUT BLOW: your next overhand, whip kick,', ''], ['check hook or haymaker sends them across the room', ''],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['MINDLESS RAMPAGE (8s power-up)', 'super (neutral)'],
        ['HUNDRED HANDS (must hit)', 'super + ▶'], ['ROPE-A-DOPE (counter)', 'super + ◀'],
      ] },
      { title: 'BOXER TECH', rows: [
        ['THE WEAVE', '◀ + jump after a hit'],
        ['  check hook (crumples)', 'weave → P'], ['  lift / slip behind', 'weave → K / hold ▶'],
        ['PERFECT WEAVE', 'make them miss → check hook'],
        ['Skip Smash (overhead)', 'slide kick → ▶ P'], ['Dempsey Roll', 'shovel hook → ▶ P'],
        ['Haymaker (wall spike)', 'shin rain → ▶ P'],
        ['Pressure Rush / Sliding Jab', 'run + P / K'], ['Clinch', 'P+K'],
        ['Throw tech', 'mash P+K'],
      ] },
    ],
  },
  blackwill: {
    L: [
      { title: 'MOVEMENT', rows: [
        ['Move (slowest, heaviest)', 'A D  ·  ← →'], ['Crouch', 'S  ·  ↓'], ['Jump', 'Space  ·  ;'],
        ['Run', 'dbl-tap toward'], ['Backdash', 'dbl-tap away'],
        ['Block / parry', 'hold away  /  tap ≤7f'],
      ] },
      { title: 'MACHETE  (P)', rows: [
        ['Machete Chop', 'P'], ['Backswing → CLEAVE (overhead)', 'P → P → P'],
        ['Harpoon Chop (lunge)', '▶ P'], ['Ripper (2-hit rising swipe → launch)', '↑ P'],
        ['Gut Slash (low)', '↓ P'], ['EXECUTIONER (armor → GROUND CRUSH)', '◀ P'],
      ] },
      { title: 'BRUTE & ARSENAL  (K)', rows: [
        ['Boot (makes space)', 'K'], ['Saw Sweep (BLASTS · wall-spikes airborne)', '▶ K'],
        ['Saw Swing (4 bites LOCK them, armor)', '↑ K'], ['GRENADE (bounces → boom)', '↓ K'],
        ['MOLOTOV (long flat underhand → fire pool)', '◀ K'], ['Curb Stomp (OTG)', '▶ K vs downed'],
      ] },
    ],
    R: [
      { title: 'AERIALS', rows: [
        ['Air Machete', 'P'], ['Sky Cleave (air-to-air)', '↑ P'], ['Horizon Chop (reach)', '▶ P'], ['Grave Digger', '↓ P'],
        ['Body Splash', 'K'], ['AIR FRAG (grenade)', '↑ K'], ['Dropkick', '▶ K'], ['Saw Plunge (5 bites → ERUPTION on grounded)', '↓ K'],
      ] },
      { title: 'SIGNATURE CHAINS', rows: [
        ['MEAT HOOK (to the wall)', 'P → ↓ P → ▶ P'], ['  └ off the CHAIN HOOK', 'K → K → ↓ P → ▶ P'],
        ["BUTCHER'S BILL", 'P → P → ↑ P'], ['HELLFIRE BLADE', 'machete through your own fire'],
        ['GRENADE PUNT', '↓ K → K'],
      ] },
      { title: "SUPERS  (full meter,  H  ·  ')", rows: [
        ['SCORCHED EARTH', 'super (neutral)'], ['MASSACRE (saw — must hit)', 'super + ▶'],
        ['GRAVEYARD DROP (grab)', 'super + ◀'],
      ] },
      { title: 'THE GRAPPLER', rows: [
        ['CHAINSAW RIP (long grab)', 'P+K'],
        ['Lock → ship', 'saw swing → ▶ K'],
        ['Saw Rev (up to 8 bites)', 'hold K in saw swing'],
        ['Saw ender', 'hold ◀ behind · ↑ skyward'],
        ['Grenade cook (short fuse)', 'hold K in the toss'],
        ['Molotov aim', 'hold ▶ far · hold ◀ close'],
        ['Iron Will', 'below 35% HP: +1 armor'],
        ['Throws hit 1.5x', 'judo toss / suplex'], ['Run Cleave / Tackle', 'run + P / K'],
      ] },
    ],
  },
};
function movelistFor(id) { return MOVELISTS[id] || MOVELISTS.brawler; }

// ── input: discrete menu nav drained from the one-shot KeyQueue ──
// Always: arrows, Enter (confirm), Esc / Backspace (back). Plus BOTH players' CURRENT
// bindings (rebinding-aware): their directions navigate, punch / jump confirm, kick backs out.
function menuKeys() {
  const k = { up: 0, down: 0, left: 0, right: 0, confirm: 0, back: 0, pause: 0 };
  const maps = [P1_MAP, P2_MAP];
  const is = (c, act) => maps.some(m => m[act] === c);
  while (KeyQueue.length) {
    const c = KeyQueue.shift();
    if (c === 'ArrowUp' || is(c, 'up')) k.up = 1;
    else if (c === 'ArrowDown' || is(c, 'down')) k.down = 1;
    else if (c === 'ArrowLeft' || is(c, 'left')) k.left = 1;
    else if (c === 'ArrowRight' || is(c, 'right')) k.right = 1;
    else if (c === 'Enter' || c === 'NumpadEnter' || is(c, 'punch') || is(c, 'jump')) k.confirm = 1;
    else if (c === 'Escape' || c === 'Backspace' || is(c, 'kick')) k.back = 1;
    else if (c === 'KeyP') k.pause = 1;
  }
  return k;
}

// true when a key drives a pad action for either player (after any rebinding) — such a key
// is a GAME input and must never also fire a system toggle (M / V / P / digits).
function isBoundKey(code) {
  for (const m of [P1_MAP, P2_MAP]) for (const a in m) if (m[a] === code) return true;
  return false;
}

// pull a pause keypress out of the queue WITHOUT draining the rest (digits etc.
// still reach handleSystemKeys in the fight). Called from logicStep's fight branch.
// Esc or P only — Enter sits right beside P2's super (') and jump (;) and used to
// pause mid-combo. A gamepad's START arrives as 'Escape' (input.js).
function consumePauseKey() {
  for (let i = KeyQueue.length - 1; i >= 0; i--) {
    const c = KeyQueue[i];
    if (c === 'Escape' || (c === 'KeyP' && !isBoundKey('KeyP'))) { KeyQueue.splice(i, 1); return true; }
  }
  return false;
}

// The CONTROLS card is shown once, the first time a fight mode is chosen in this browser.
// A per-viewer convenience flag (plain localStorage, not SETTINGS): storage unavailable =
// treat it as seen, so a locked-down browser is never nagged on every visit.
const CONTROLS_SEEN_KEY = 'mindlessbrawler.seenControls';
function controlsSeen() { try { return localStorage.getItem(CONTROLS_SEEN_KEY) === '1'; } catch (e) { return true; } }
function markControlsSeen() { try { localStorage.setItem(CONTROLS_SEEN_KEY, '1'); } catch (e) { /* storage blocked — fine */ } }

function rosterIndexOf(id) { const i = CHAR_ROSTER.indexOf(id); return i < 0 ? 0 : i; }

// ── scene stack (sub-screens return to wherever they were opened from) ──
function pushScene(game, scene) {
  const m = game.menu;
  (m.stack || (m.stack = [])).push({ scene: game.scene, sel: m.sel });
  game.scene = scene; m.sel = 0; m.confirmArm = -1;
}
function popScene(game) {
  const m = game.menu, top = m.stack && m.stack.pop();
  game.scene = top ? top.scene : 'mode';
  m.sel = top ? top.sel : 0; m.confirmArm = -1;
}
// out of the match entirely (main menu / title): drop the stack, back to menu music
function leaveMatch(game, scene) {
  game.inMatch = false;
  game.menu.stack = [];
  game.scene = scene; game.menu.sel = 0; game.menu.confirmArm = -1;
}

function openPause(game) {
  game.scene = 'paused';
  game.menu.sel = 0; game.menu.confirmArm = -1; game.menu.stack = [];
}

function openMovelist(game, fromPause) {
  const m = game.menu;
  m.mlChar = fromPause ? rosterIndexOf(game.fighters[0] && game.fighters[0].charType)
                       : Math.min((m.picks && m.picks[0]) || 0, CHAR_ROSTER.length - 1);
  pushScene(game, 'movelist');
}

// sprite preload hooks (render.js) — optional: absent = everything counts as loaded
function preloadIds(ids) {
  if (typeof preloadCharacterSprites !== 'function') return;
  try { preloadCharacterSprites(ids); } catch (e) { /* a failed preload just falls back to plain boxes */ }
}
function spritesProgress(ids) {
  if (typeof spritesLoadProgress !== 'function') return 1;
  let p = 1;
  try { p = spritesLoadProgress(ids); } catch (e) { p = 1; }
  return Number.isFinite(p) ? p : 1;
}

function randomRosterIndex() {
  const slots = selectSlots(), ok = [];
  for (let i = 0; i < slots.length; i++) if (!slots[i].locked && !slots[i].random) ok.push(i);
  return ok[(Math.random() * ok.length) | 0] || 0;
}

// A fight mode was chosen → pick fighters on the side-by-side select.
// Sequential: P1 chooses first (P2 panel locked), then P2 (or P1 picks the CPU's fighter).
// kind ∈ 'cpu' | '2p' | 'training' (a legacy numeric dummyMode is still accepted).
function enterSelect(game, kind) {
  const m = game.menu;
  if (typeof kind === 'number') kind = kind === 3 ? 'cpu' : kind === 0 ? '2p' : 'training';
  m.pendingKind = kind;
  // training keeps the dummy you had set if you're coming back from training
  m.pendingMode = kind === 'cpu' ? 3 : kind === '2p' ? 0 : (game.mode === 'training' && game.training ? game.dummyMode : 1);
  const n = selectSlots().length;
  if (!m.picks) m.picks = [0, 0];      // grid indices, remembered between visits
  m.picks = m.picks.map(p => Math.max(0, Math.min(n - 1, p | 0)));
  m.stage = 0;                       // 0 = P1 choosing, 1 = P2 choosing
  m.locked = [false, false];
  m.shownPick = [-1, -1];            // forces a preview-character (re)load on first frame
  m.lockMsg = 0;
  leaveMatch(game, 'select');
}

// Picks are locked → start the match (after a short LOADING beat if the fighters'
// sprite sheets are still streaming in). Signature kept for tools/simtest.js:
// startFight(game, dummyMode[, kind]).
function startFight(game, dummyMode, kind) {
  const m = game.menu;
  const picks = m.picks || [0, 0], slots = selectSlots();
  const idOf = (p) => { let s = slots[p]; if (s && s.random) s = slots[randomRosterIndex()]; return (s && !s.locked && !s.random) ? s.id : 'brawler'; };
  kind = kind || m.pendingKind || (dummyMode === 3 ? 'cpu' : dummyMode === 0 ? '2p' : 'training');
  const ids = [idOf(picks[0]), idOf(picks[1])];
  m.pendingStart = { dummyMode: dummyMode == null ? 3 : dummyMode, kind, ids };
  preloadIds(ids);
  if (typeof dropUnusedSheets === 'function') dropUnusedSheets(ids);
  if (spritesProgress(ids) < 1) { game.scene = 'loading'; m.loadT = 0; return; }
  beginFight(game);
}

function beginFight(game) {
  const m = game.menu, ps = m.pendingStart;
  game.mode = ps.kind;
  game.training = ps.kind === 'training';
  game.dummyMode = ps.dummyMode;
  if (!game.training) { game.debug = false; game.frameData = false; }   // the dev overlays are training tools
  game.fighters[0].setCharacter(ps.ids[0]);
  game.fighters[1].setCharacter(ps.ids[1]);
  syncTally();           // match.js: a new matchup starts a fresh session tally
  resetMatch();          // resets fighters, cpu, rounds, stats — defined in main.js
  game.scene = 'fight';
  game.inMatch = true;
  m.stack = [];
}

function rematch(game) {
  resetMatch();
  game.scene = 'fight';
  game.menu.stack = [];
}

// ── pause menu rows (training swaps in its own controls) ──
function pauseRows(game) {
  const R = [{ id: 'resume', label: 'RESUME' }];
  if (game.training) {
    const o = game.trainingOpts;
    const dm = TRAINING_DUMMIES.find(d => d.mode === game.dummyMode);
    const rp = TRAINING_RESETS.find(r => r.id === o.resetPos) || TRAINING_RESETS[0];
    R.push(
      { id: 'dummy', label: 'DUMMY', value: dm ? dm.label : 'IDLE' },
      { id: 'meter', label: 'METER', value: o.meter === 'infinite' ? 'INFINITE' : 'NORMAL' },
      { id: 'hprefill', label: 'HP REFILL', value: o.hpRefill ? 'ON' : 'OFF' },
      { id: 'hitboxes', label: 'HITBOXES', value: game.debug ? 'ON' : 'OFF' },
      { id: 'framedata', label: 'FRAME DATA', value: game.frameData ? 'ON' : 'OFF' },
      { id: 'resetpos', label: 'RESET POSITION', value: rp.label },
    );
  }
  R.push({ id: 'movelist', label: 'MOVE LIST' }, { id: 'controls', label: 'CONTROLS' }, { id: 'options', label: 'OPTIONS' });
  if (!game.training) R.push({ id: 'rematch', label: 'REMATCH', confirm: true });
  R.push({ id: 'charselect', label: 'CHARACTER SELECT', confirm: true }, { id: 'mainmenu', label: 'MAIN MENU', confirm: true });
  return R;
}

function adjustPauseRow(game, id, dir) {
  const o = game.trainingOpts;
  const cyc = (i, n) => (i + dir + n) % n;
  if (id === 'dummy') {
    const i = Math.max(0, TRAINING_DUMMIES.findIndex(d => d.mode === game.dummyMode));
    game.dummyMode = TRAINING_DUMMIES[cyc(i, TRAINING_DUMMIES.length)].mode;
    if (game.dummyMode === 3) cpu = new CPU();
  } else if (id === 'meter') {
    o.meter = o.meter === 'infinite' ? 'normal' : 'infinite';
    if (o.meter === 'infinite') for (const f of game.fighters) f.meter = CFG.MAX_METER;
  } else if (id === 'hprefill') o.hpRefill = !o.hpRefill;
  else if (id === 'hitboxes') game.debug = !game.debug;
  else if (id === 'framedata') game.frameData = !game.frameData;
  else if (id === 'resetpos') {
    const i = Math.max(0, TRAINING_RESETS.findIndex(r => r.id === o.resetPos));
    o.resetPos = TRAINING_RESETS[cyc(i, TRAINING_RESETS.length)].id;
  } else return false;
  playSfx('ui_move');
  return true;
}

// ── OPTIONS rows — every value persists through SETTINGS ──
const SHAKE_STEPS = [0, 0.25, 0.5, 0.75, 1];
const ROUND_STEPS = [1, 2, 3];          // rounds to WIN: single K.O. · best of 3 · best of 5
const TIMER_STEPS = [0, 30, 60, 99];
function optionRows() {
  const rows = [
    { kind: 'vol', key: 'masterVol', label: 'MASTER VOLUME' },
    { kind: 'vol', key: 'sfxVol', label: 'SFX VOLUME' },
    { kind: 'vol', key: 'musicVol', label: 'MUSIC VOLUME' },
    { kind: 'mute', label: 'MUTE  (M)' },
    { kind: 'retro', label: 'CRT SCANLINES  (V)' },
    { kind: 'shake', label: 'SCREEN SHAKE' },
    { kind: 'cpu', label: 'CPU DIFFICULTY' },
    { kind: 'rounds', label: 'ROUNDS' },
    { kind: 'timer', label: 'ROUND TIMER' },
  ];
  if (typeof toggleFullscreen === 'function') rows.push({ kind: 'fullscreen', label: 'FULLSCREEN' });
  rows.push({ kind: 'bindings', label: 'KEY BINDINGS' }, { kind: 'reset', label: 'RESET TO DEFAULTS', confirm: true }, { kind: 'back', label: 'BACK' });
  for (const r of rows) r.value = optionValue(r);
  return rows;
}
function isMuted() { return (typeof SFX !== 'undefined' && 'muted' in SFX) ? !!SFX.muted : !!SETTINGS.get('muted'); }
function isRetro() { return (typeof Retro !== 'undefined' && 'enabled' in Retro) ? !!Retro.enabled : !!SETTINGS.get('retro'); }
// retroToggle()'s return value may be the new state or not (render.js owns it) — trust Retro.enabled when present
function retroIsOn(ret) { return (typeof Retro !== 'undefined' && 'enabled' in Retro) ? !!Retro.enabled : !!ret; }
function setMuted(on) {
  if (isMuted() !== on && typeof toggleMute === 'function') game.muted = toggleMute();
  SETTINGS.set('muted', isMuted());
}
function setRetro(on) {
  if (isRetro() !== on && typeof retroToggle === 'function') retroToggle();
  SETTINGS.set('retro', isRetro());
}
// the audio bus reads SETTINGS itself; these direct calls just make a slider audible even
// where nothing subscribes yet (harmless double-apply otherwise)
function applyAudio(key, v) {
  if (key === 'masterVol' && typeof setMasterVolume === 'function') setMasterVolume(v);
  else if (key === 'musicVol' && typeof setMusicVolume === 'function') setMusicVolume(v);
  else if (key === 'sfxVol' && typeof SFX !== 'undefined' && 'sfxVol' in SFX) SFX.sfxVol = v;
}
function optionValue(r) {
  switch (r.kind) {
    case 'vol': return Math.round((+SETTINGS.get(r.key) || 0) * 10) + '';
    case 'mute': return isMuted() ? 'ON' : 'OFF';
    case 'retro': return isRetro() ? 'ON' : 'OFF';
    case 'shake': { const v = +SETTINGS.get('screenShake'); return v <= 0 ? 'OFF' : v >= 1 ? 'FULL' : Math.round(v * 100) + '%'; }
    case 'cpu': return CPU_LEVELS[Math.max(0, Math.min(3, SETTINGS.get('cpuLevel') | 0))];
    case 'rounds': { const n = SETTINGS.get('rounds') | 0; return n <= 1 ? 'SINGLE K.O.' : 'BEST OF ' + (n * 2 - 1); }
    case 'timer': { const s = SETTINGS.get('roundTime') | 0; return s ? s + ' SEC' : 'OFF'; }
    case 'fullscreen': return (typeof isFullscreen === 'function' && isFullscreen()) ? 'ON' : 'OFF';
    default: return null;
  }
}
// step a value row left (-1) / right (+1); `wrap` (confirm) cycles past the end
function adjustOption(r, dir, wrap) {
  const step = (list, cur) => {
    let i = list.indexOf(cur); if (i < 0) i = list.reduce((b, v, j) => Math.abs(v - cur) < Math.abs(list[b] - cur) ? j : b, 0);
    let j = i + dir;
    if (wrap) j = (j + list.length) % list.length; else j = Math.max(0, Math.min(list.length - 1, j));
    return list[j];
  };
  switch (r.kind) {
    case 'vol': {
      let v = Math.round((+SETTINGS.get(r.key) || 0) * 10) + dir;
      v = wrap ? (v + 11) % 11 : Math.max(0, Math.min(10, v));
      SETTINGS.set(r.key, v / 10); applyAudio(r.key, v / 10);
      if (r.key !== 'musicVol') playSfx('hit_light');   // audible sample of the new level
      return true;
    }
    case 'mute': setMuted(!isMuted()); return true;
    case 'retro': setRetro(!isRetro()); return true;
    case 'shake': SETTINGS.set('screenShake', step(SHAKE_STEPS, +SETTINGS.get('screenShake'))); return true;
    case 'cpu': SETTINGS.set('cpuLevel', step([0, 1, 2, 3], SETTINGS.get('cpuLevel') | 0)); return true;
    case 'rounds': SETTINGS.set('rounds', step(ROUND_STEPS, SETTINGS.get('rounds') | 0)); return true;
    case 'timer': SETTINGS.set('roundTime', step(TIMER_STEPS, SETTINGS.get('roundTime') | 0)); return true;
    case 'fullscreen': try { toggleFullscreen(); } catch (e) { /* needs a user gesture — the keydown that got us here usually counts */ } return true;
  }
  return false;
}

// ── KEY BINDINGS (rebind P1 / P2 through input.js's Input API) ──
const BIND_LABELS = { left: 'LEFT', right: 'RIGHT', up: 'UP', down: 'DOWN  (crouch)', punch: 'PUNCH  (P)', kick: 'KICK  (K)', jump: 'JUMP', super: 'SUPER' };
function bindActions() { return (typeof PAD_ACTIONS !== 'undefined') ? PAD_ACTIONS : ['left', 'right', 'up', 'down', 'punch', 'kick', 'jump', 'super']; }
function keyLabel(code) { return (typeof Input !== 'undefined' && Input.codeLabel) ? Input.codeLabel(code) : (code || '—'); }
function startCapture(game, player, action) {
  const m = game.menu;
  if (typeof Input === 'undefined' || typeof Input.captureNextKey !== 'function') { showToast('REBINDING UNAVAILABLE'); return; }
  m.capturing = { player, action };
  Input.captureNextKey(code => {
    if (code && typeof Input.setBinding === 'function') {
      Input.setBinding(player, action, code);
      playSfx('ui_confirm');
      showToast(`${player.toUpperCase()} ${BIND_LABELS[action] || action}  =  ${keyLabel(code)}`);
    }
    game.menu.capturing = null;
  });
}

function menuStep(game) {
  game.menu.t = (game.menu.t || 0) + 1;
  const k = menuKeys();
  const m = game.menu;
  const move = (n) => {
    if (k.down) m.sel = (m.sel + 1) % n;
    if (k.up) m.sel = (m.sel - 1 + n) % n;
    if (k.up || k.down) { playSfx('ui_move'); m.confirmArm = -1; }
    if (m.sel >= n) m.sel = n - 1;
  };

  if (game.scene === 'title') {
    if (k.confirm || k.back || k.pause) { game.scene = 'mode'; m.sel = 0; playSfx('ui_confirm'); }   // any confirm-ish key (a gamepad START arrives as Escape)

  } else if (game.scene === 'mode') {
    move(MODE_OPTS.length);
    if (k.back) { game.scene = 'title'; playSfx('ui_back'); }
    if (k.confirm) {
      playSfx('ui_confirm');
      if (m.sel <= 2) {                                     // 1P vs CPU · 2P local · training (idle dummy; training menu on Esc)
        const kind = ['cpu', '2p', 'training'][m.sel];
        // first fight ever (this browser): show the CONTROLS card once on the way in
        if (!controlsSeen()) { markControlsSeen(); m.afterControls = kind; pushScene(game, 'controls'); }
        else enterSelect(game, kind);
      }
      else if (m.sel === 3) openMovelist(game, false);
      else if (m.sel === 4) pushScene(game, 'controls');
      else pushScene(game, 'options');
    }

  } else if (game.scene === 'select') {
    const slots = selectSlots(), n = slots.length;
    if (m.stage == null) m.stage = 0;
    if (!m.locked) m.locked = [false, false];
    if (!m.shownPick) m.shownPick = [-1, -1];
    if (m.lockMsg > 0) m.lockMsg--;
    const s = m.stage;
    if (k.left)  { m.picks[s] = (m.picks[s] - 1 + n) % n; playSfx('ui_move'); }
    if (k.right) { m.picks[s] = (m.picks[s] + 1) % n; playSfx('ui_move'); }
    // 1P vs CPU: ↑ / ↓ set the CPU's difficulty right here (same value as OPTIONS)
    if (m.pendingKind === 'cpu' && (k.up || k.down)) {
      const lv = Math.max(0, Math.min(3, (SETTINGS.get('cpuLevel') | 0) + (k.up ? 1 : -1)));
      SETTINGS.set('cpuLevel', lv); playSfx('ui_move');
    }
    if (k.back) {
      playSfx('ui_back');
      if (m.stage === 1) { m.stage = 0; m.locked[0] = false; m.locked[1] = false; }   // back to P1
      else { game.scene = 'mode'; m.sel = 0; }
    }
    if (k.confirm) {
      if (slots[m.picks[s]].locked) { playSfx('ui_back'); m.lockMsg = 90; }            // can't pick a locked fighter (yet)
      else {
        if (slots[m.picks[s]].random) { m.picks[s] = randomRosterIndex(); m.rolled = m.rolled || [0, 0]; m.rolled[s] = 60; }   // RANDOM resolves on lock-in
        playSfx('char_select');   // epic spell impact on a fighter lock-in
        preloadIds([slots[m.picks[s]].id]);
        if (m.stage === 0) { m.locked[0] = true; m.stage = 1; }                        // lock P1 → P2's turn
        else { m.locked[1] = true; startFight(game, m.pendingMode, m.pendingKind); }
      }
    }
    if (m.rolled) for (let i = 0; i < 2; i++) if (m.rolled[i] > 0) m.rolled[i]--;
    // live idle previews: reuse the real fighters, (re)load only when a pick changes.
    // a locked / RANDOM slot has no fighter — skip its preview (drawSelect shows the plate).
    if (game.scene === 'select') for (let i = 0; i < 2; i++) {
      const slot = slots[m.picks[i]];
      if (slot.locked || slot.random) { m.shownPick[i] = m.picks[i]; continue; }
      if (m.shownPick[i] !== m.picks[i]) { game.fighters[i].setCharacter(slot.id); m.shownPick[i] = m.picks[i]; preloadIds([slot.id]); }
      const f = game.fighters[i];
      f.state = 'idle'; f.move = null; f.vx = 0; f.vy = 0;
      f.f = (f.f || 0) + 1; f.animClock = (f.animClock || 0) + 1;
      f.x = i === 0 ? CFG.STAGE_W * 0.28 : CFG.STAGE_W * 0.72; f.y = CFG.FLOOR_Y; f.facing = i === 0 ? 1 : -1;
      f.prevX = f.x; f.prevY = f.y;
    }

  } else if (game.scene === 'loading') {
    // sprite sheets still streaming in: wait (never longer than LOAD_TIMEOUT_FRAMES — a failed
    // load falls back to plain boxes, it never hangs the game). Back = cancel.
    m.loadT = (m.loadT || 0) + 1;
    if (k.back) { playSfx('ui_back'); game.scene = 'select'; m.stage = 1; m.locked = [true, false]; }
    else if (spritesProgress(m.pendingStart.ids) >= 1 || m.loadT >= CFG.LOAD_TIMEOUT_FRAMES) beginFight(game);

  } else if (game.scene === 'movelist') {
    const n = CHAR_ROSTER.length;
    if (m.mlChar == null) m.mlChar = 0;
    if (k.left)  { m.mlChar = (m.mlChar - 1 + n) % n; playSfx('ui_move'); }
    if (k.right) { m.mlChar = (m.mlChar + 1) % n; playSfx('ui_move'); }
    if (k.back || k.confirm) { popScene(game); playSfx('ui_back'); }

  } else if (game.scene === 'controls') {
    if (m.afterControls && k.confirm) { const kind = m.afterControls; m.afterControls = null; playSfx('ui_confirm'); enterSelect(game, kind); }
    else if (k.back || k.confirm) { m.afterControls = null; popScene(game); playSfx('ui_back'); }

  } else if (game.scene === 'options') {
    const rows = optionRows();
    move(rows.length);
    const r = rows[m.sel];
    if ((k.left || k.right) && adjustOption(r, k.right ? 1 : -1, false)) { playSfx(r.kind === 'vol' ? 'slider' : 'ui_move'); }
    if (k.confirm) {
      if (r.kind === 'back') { popScene(game); playSfx('ui_back'); }
      else if (r.kind === 'bindings') { pushScene(game, 'bindings'); m.bindCol = 0; playSfx('ui_confirm'); }
      else if (r.kind === 'reset') {
        if (m.confirmArm !== m.sel) { m.confirmArm = m.sel; playSfx('ui_move'); }
        else {
          SETTINGS.reset();
          if (typeof Input !== 'undefined' && Input.resetBindings) Input.resetBindings();
          setMuted(!!SETTINGS.get('muted')); setRetro(!!SETTINGS.get('retro'));
          for (const key of ['masterVol', 'sfxVol', 'musicVol']) applyAudio(key, SETTINGS.get(key));
          m.confirmArm = -1; playSfx('ui_confirm'); showToast('SETTINGS RESET TO DEFAULTS');
        }
      } else if (adjustOption(r, 1, true)) playSfx('ui_confirm');
    }
    if (k.back) { popScene(game); playSfx('ui_back'); }

  } else if (game.scene === 'bindings') {
    const acts = bindActions(), n = acts.length + 2;   // + RESET CONTROLS + BACK
    if (m.capturing) {
      // waiting for the next keydown (input.js hands it straight to the capture). A gamepad's
      // pushed 'Escape' lands here instead → cancel.
      if (k.back && typeof Input !== 'undefined' && Input.captureNextKey) { Input.captureNextKey(null); m.capturing = null; playSfx('ui_back'); }
      return;
    }
    move(n);
    if (m.bindCol == null) m.bindCol = 0;
    if ((k.left || k.right) && m.sel < acts.length) { m.bindCol = 1 - m.bindCol; playSfx('ui_move'); }
    if (k.confirm) {
      if (m.sel < acts.length) { playSfx('ui_confirm'); startCapture(game, m.bindCol ? 'p2' : 'p1', acts[m.sel]); }
      else if (m.sel === acts.length) {
        if (typeof Input !== 'undefined' && Input.resetBindings) Input.resetBindings();
        playSfx('ui_confirm'); showToast('CONTROLS RESET TO DEFAULTS');
      } else { popScene(game); playSfx('ui_back'); }
    }
    if (k.back) { popScene(game); playSfx('ui_back'); }

  } else if (game.scene === 'paused') {
    const rows = pauseRows(game);
    move(rows.length);
    const r = rows[m.sel];
    if (k.back || k.pause) { game.scene = 'fight'; playSfx('ui_back'); return; }   // Esc / P (the key that paused) resumes
    if ((k.left || k.right) && r.value != null) adjustPauseRow(game, r.id, k.right ? 1 : -1);
    if (k.confirm) {
      if (r.id === 'resume') { playSfx('ui_confirm'); game.scene = 'fight'; }
      else if (r.id === 'resetpos') { playSfx('ui_confirm'); trainingReset(); game.scene = 'fight'; }
      else if (r.value != null) adjustPauseRow(game, r.id, 1);
      else if (r.id === 'movelist') { playSfx('ui_confirm'); openMovelist(game, true); }
      else if (r.id === 'controls') { playSfx('ui_confirm'); pushScene(game, 'controls'); }
      else if (r.id === 'options') { playSfx('ui_confirm'); pushScene(game, 'options'); }
      else if (r.confirm && m.confirmArm !== m.sel) { m.confirmArm = m.sel; playSfx('ui_move'); }   // destructive → press again
      else {
        playSfx('ui_confirm');
        if (r.id === 'rematch') rematch(game);
        else if (r.id === 'charselect') enterSelect(game, game.mode);
        else leaveMatch(game, 'mode');                       // main menu (mode select — not PRESS START)
      }
    }

  } else if (game.scene === 'results') {
    // input lock: a K.O. mash can't skip the screen (keys are drained above either way)
    if (m.resLock > 0) { m.resLock--; return; }
    move(RESULT_OPTS.length);
    if (k.confirm) {
      playSfx('ui_confirm');
      if (m.sel === 0) rematch(game);
      else if (m.sel === 1) enterSelect(game, game.mode);
      else leaveMatch(game, 'mode');
    }
  }
}
