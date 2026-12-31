// ─────────────────────────────────────────────────────────────
// Input: raw devices → per-player virtual pads.
// Pads expose held/pressed per logical button plus double-tap dashes,
// so Fighter never touches key codes or gamepad buttons. TWO fillers
// feed a Pad, OR'd together every frame: the KEYBOARD (RawKeys via the
// player's key map) and that player's GAMEPAD slot (GpState, filled by
// pollGamepads). A pad and the keyboard can drive the same player at
// once; the CPU / dummies replace both with a synthetic held-state.
//
// Presses are BUFFERED for CFG.INPUT_BUFFER frames (and the buffer
// doesn't tick during hitstop/super-freeze), so a chain input pressed
// during the freeze beat of the previous hit still comes out. Actions
// that fire must call pad.consume(btn) so one press can't trigger twice.
// A double-tap dash finished inside a freeze is LATCHED to the first
// live frame for the same reason (see Pad.update).
//
// SOCD cleaning (Simultaneous Opposing Cardinal Directions): left+right
// held together is NEUTRAL, up+down is DOWN (CFG.SOCD_LR / SOCD_UD).
// Without it, holding both walked the left-side fighter forward WHILE
// blocking, and blocked from BOTH sides at once (cross-ups unlandable).
//
// Keyboard uses e.code (PHYSICAL positions) so WASD stays WASD on AZERTY;
// the labels shown for those codes come from the real layout when the
// browser exposes it (navigator.keyboard.getLayoutMap → Input.codeLabel).
// ─────────────────────────────────────────────────────────────
const RawKeys = {};
const KeyQueue = [];   // one-shot system keys (debug toggles etc.), drained by main

const GAME_CODES = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Quote', 'Semicolon', 'Enter', 'Escape']);
const MODIFIER_CODES = new Set(['MetaLeft', 'MetaRight', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'CapsLock', 'Fn']);

window.addEventListener('keydown', e => {
  // swallow the browser default for our keys (page scroll, Firefox quick-find on ' / ;) —
  // incl. any custom rebinding — but never for a Cmd/Ctrl/Alt chord (Cmd+R must still reload)
  if (GAME_CODES.has(e.code) || (!e.metaKey && !e.ctrlKey && !e.altKey && Input.isBound(e.code))) e.preventDefault();
  if (Input._capture && !e.repeat) {   // rebind UI owns this key — it never reaches the game
    e.preventDefault();
    const cb = Input._capture; Input._capture = null;
    cb(e.code === 'Escape' ? null : e.code);
    return;
  }
  if (typeof unlockAudio === 'function') unlockAudio();   // resume + pre-decode SFX on the first gesture (sfx.js)
  Input._noteDevice('kb', Input.playerOfCode(e.code));
  if (!e.repeat) KeyQueue.push(e.code);
  RawKeys[e.code] = true;
});
window.addEventListener('keyup', e => {
  RawKeys[e.code] = false;
  // macOS: a key released while Cmd is held NEVER gets its keyup (Chrome/Safari), so
  // A held → Cmd down → A up → Cmd up leaves A "held" forever (walking with no hands).
  // When Cmd itself lifts, drop every non-modifier key; one that IS still physically down
  // re-asserts on its OS auto-repeat keydown (~0.5s). Cmd isn't a game key, so this only
  // costs anything to a player who chorded Cmd mid-fight — far better than a stuck walk.
  if (e.code === 'MetaLeft' || e.code === 'MetaRight') for (const k in RawKeys) if (!MODIFIER_CODES.has(k)) RawKeys[k] = false;
});
// Focus loss: the keyups for anything held go to whatever stole focus, so clear the
// lot (no phantom walking on return). Also flags it so the match flow can auto-pause
// (Input.consumeFocusLost — the frontend owns whether/when to pause).
function dropAllKeys() { for (const k in RawKeys) RawKeys[k] = false; Input._focusLost = true; }
window.addEventListener('blur', dropAllKeys);
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', () => { if (document.hidden) dropAllKeys(); });
}
// Mouse / touch are user gestures too: a click on the canvas unlocks audio (a pad-only
// player otherwise never makes one — gamepad presses don't count as activation in Chromium).
const _unlockGesture = () => { if (typeof unlockAudio === 'function') unlockAudio(); };
window.addEventListener('pointerdown', _unlockGesture);
window.addEventListener('touchstart', _unlockGesture);

const P1_MAP = { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', punch: 'KeyF', kick: 'KeyG', jump: 'Space', super: 'KeyH' };
const P2_MAP = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', punch: 'KeyK', kick: 'KeyL', jump: 'Semicolon', super: 'Quote' };
const DEFAULT_BINDINGS = { p1: Object.assign({}, P1_MAP), p2: Object.assign({}, P2_MAP) };
const PAD_ACTIONS = ['left', 'right', 'up', 'down', 'punch', 'kick', 'jump', 'super'];
const PAD_DIRS = ['up', 'down', 'left', 'right'];

// ── Input: rebinding + helpers for the OPTIONS / CONTROLS screens ──
// The live maps (P1_MAP / P2_MAP) are mutated IN PLACE so every Pad holding a
// reference picks up a rebind instantly. Custom bindings persist via SETTINGS.
const Input = {
  maps: { p1: P1_MAP, p2: P2_MAP },
  _capture: null,                      // pending captureNextKey callback
  _focusLost: false,                   // set on blur / tab hidden / pad unplugged mid-fight
  _layout: null,                       // KeyboardLayoutMap (code → printed glyph), when the browser has one
  _lastDevice: { any: 'kb', p1: 'kb', p2: 'kb' },
  getBindings(player) { return Object.assign({}, this.maps[player]); },
  // Bind `code` to player/action. A code may drive only ONE action across both
  // players — whatever held it before is swapped onto this action's old code.
  setBinding(player, action, code) {
    const map = this.maps[player]; if (!map || !(action in map)) return;
    const old = map[action];
    for (const pl in this.maps) for (const a in this.maps[pl]) {
      if (this.maps[pl][a] === code && !(pl === player && a === action)) this.maps[pl][a] = old;
    }
    map[action] = code;
    this._save();
  },
  resetBindings() {
    Object.assign(P1_MAP, DEFAULT_BINDINGS.p1); Object.assign(P2_MAP, DEFAULT_BINDINGS.p2);
    if (typeof SETTINGS !== 'undefined') SETTINGS.set('bindings', null);
  },
  _save() {
    if (typeof SETTINGS !== 'undefined') SETTINGS.set('bindings', { p1: Object.assign({}, P1_MAP), p2: Object.assign({}, P2_MAP) });
  },
  _load() {
    const b = (typeof SETTINGS !== 'undefined') ? SETTINGS.get('bindings') : null;
    if (!b) return;
    for (const pl of ['p1', 'p2']) if (b[pl]) for (const a of PAD_ACTIONS) if (typeof b[pl][a] === 'string') this.maps[pl][a] = b[pl][a];
  },
  // is `code` bound to any action of either player? (keydown preventDefault)
  isBound(code) {
    for (const pl in this.maps) for (const a in this.maps[pl]) if (this.maps[pl][a] === code) return true;
    return false;
  },
  // 'p1' | 'p2' | null — whose key map holds `code`
  playerOfCode(code) {
    for (const pl in this.maps) for (const a in this.maps[pl]) if (this.maps[pl][a] === code) return pl;
    return null;
  },
  // The very next keydown is handed to cb(code) and swallowed (not queued, not
  // held) — used by the rebind UI. Escape cancels: cb(null). On a gamepad,
  // B / Start / Back also cancel (cb(null)) so a pad-only player can't get stuck.
  captureNextKey(cb) { this._capture = cb; },

  // Short on-screen label for a KeyboardEvent.code. Codes are PHYSICAL positions, so
  // on AZERTY 'KeyQ' is the key printed 'A'. When the browser exposes the live layout
  // (Chromium: navigator.keyboard.getLayoutMap, fetched async at boot and on focus) the
  // printable keys show their REAL glyph; otherwise the QWERTY name is the fallback.
  // Menus redraw every frame, so labels self-correct the moment the map resolves.
  codeLabel(code) {
    if (!code) return '—';
    const named = { Space: 'SPACE', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
      BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`', Enter: 'ENTER', Tab: 'TAB',
      ShiftLeft: 'L-SHIFT', ShiftRight: 'R-SHIFT', ControlLeft: 'L-CTRL', ControlRight: 'R-CTRL', AltLeft: 'L-ALT', AltRight: 'R-ALT',
      ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Backspace: 'BKSP' };
    // (Digit* keep their digit: every layout prints it on the cap, AZERTY just shifts it)
    if (this._layout && /^Key|^(Semicolon|Quote|Comma|Period|Slash|Backslash|BracketLeft|BracketRight|Minus|Equal|Backquote|IntlBackslash)$/.test(code)) {
      let g = null;
      try { g = this._layout.get(code); } catch (e) { g = null; }
      if (typeof g === 'string' && g.length === 1 && g.trim()) return g.toUpperCase();
    }
    if (named[code]) return named[code];
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'NUM ' + code.slice(6);
    return code.toUpperCase();
  },
  // The PHYSICAL code that types `ch` on the live layout (reverse of codeLabel), for
  // letter-mnemonic system keys: on AZERTY 'm' is typed by 'Semicolon', not 'KeyM'.
  // Falls back to the QWERTY code ('KeyM' / 'Digit5') when no layout map is known.
  // (Callers decide what to do when that code is ALSO a game key — e.g. P2 jump.)
  codeForChar(ch) {
    const c = String(ch || '').toLowerCase();
    if (this._layout) {
      try { for (const [code, g] of this._layout.entries()) if (String(g).toLowerCase() === c) return code; } catch (e) { /* fall through */ }
    }
    if (/^[a-z]$/.test(c)) return 'Key' + c.toUpperCase();
    if (/^[0-9]$/.test(c)) return 'Digit' + c;
    return null;
  },
  _refreshLayout() {
    try {
      const kb = typeof navigator !== 'undefined' && navigator.keyboard;
      if (kb && typeof kb.getLayoutMap === 'function') kb.getLayoutMap().then(m => { this._layout = m; }, () => {});
    } catch (e) { /* not exposed (Firefox/Safari, insecure context) — QWERTY labels */ }
  },

  // true once after the window lost focus / the tab hid / a pad was unplugged
  // mid-fight. The match flow polls this ONCE PER TICK (before its scene branch, so a
  // blur on a menu can't pause the next fight on frame 1) and pauses on it.
  consumeFocusLost() { const v = this._focusLost; this._focusLost = false; return v; },

  // Which device was used last: 'kb' | 'gp' — for button-glyph hint strings.
  // lastDevice() = anywhere; lastDevice('p1'|'p2') = that player's.
  lastDevice(player) { return this._lastDevice[player || 'any'] || 'kb'; },
  _noteDevice(dev, player) { this._lastDevice.any = dev; if (player) this._lastDevice[player] = dev; },

  // ── gamepads (filled by pollGamepads below) ──
  // [{index, id, mapping, player:'p1'|'p2'|null}] for every connected pad.
  // `player` is the slot it drives (null = not claimed yet: it claims the first
  // free slot, P1 first, on its first button press / stick push).
  gamepads() {
    const out = [];
    for (const gp of _gpList()) out.push({ index: gp.index, id: gp.id, mapping: gp.mapping, player: GP_SLOT[0] === gp.index ? 'p1' : GP_SLOT[1] === gp.index ? 'p2' : null });
    return out;
  },
  // Manually (re)assign a pad: player 'p1'|'p2' takes it (swapping with whatever was
  // there), null releases it. For a "press a button to join" / swap-sides UI.
  assignGamepad(index, player) {
    const cur = GP_SLOT.indexOf(index);
    const want = player === 'p1' ? 0 : player === 'p2' ? 1 : -1;
    if (cur >= 0) GP_SLOT[cur] = null;
    if (want < 0) return;
    if (cur >= 0 && GP_SLOT[want] != null) GP_SLOT[cur] = GP_SLOT[want];   // swap sides
    GP_SLOT[want] = index;
  },
  // Button glyphs for hint strings (standard mapping; Xbox / PlayStation names).
  GAMEPAD_LABELS: { punch: 'X / □', kick: 'A / ✕', jump: 'B / ○', super: 'Y / △', pk: 'RB / R1', pause: 'START', confirm: 'A / ✕', back: 'B / ○' },
  // What gamepad presses mean RIGHT NOW: 'fight' (A/B/X/Y are gameplay — only Start
  // reaches KeyQueue, as 'Escape' = pause), 'paused' (menu, but Start = 'Escape' =
  // resume), or 'menu' (d-pad/stick → Arrow codes, A → 'Enter', B → 'Escape', Start →
  // 'Enter'). The frontend may REPLACE this function if it adds scenes that need it.
  gamepadContext() {
    if (typeof game === 'undefined' || !game) return 'menu';
    return game.scene === 'fight' ? 'fight' : game.scene === 'paused' ? 'paused' : 'menu';
  },
  // Single-player fight (P2 is the CPU / a dummy): EVERY claimed pad drives P1 — pick
  // up any controller and play. The frontend may replace this too.
  gamepadSolo() { return typeof game !== 'undefined' && !!game && game.dummyMode !== 0; },
};
Input._load();
Input._refreshLayout();
window.addEventListener('focus', () => Input._refreshLayout());   // the OS layout may have switched while away
try {
  if (typeof navigator !== 'undefined' && navigator.keyboard && navigator.keyboard.addEventListener) navigator.keyboard.addEventListener('layoutchange', () => Input._refreshLayout());
} catch (e) { /* no layoutchange event — the focus refresh covers it */ }

// ── SOCD cleaning (in place) — see the header. Runs on the merged keyboard+gamepad
// state; the CPU's synthetic input skips it unless CFG.SOCD_CLEAN_CPU (ai.js can emit
// toward+away on overlap frames and its guard relies on that today).
function socdClean(s) {
  if (s.left && s.right && CFG.SOCD_LR === 'neutral') s.left = s.right = false;
  if (s.up && s.down) {
    if (CFG.SOCD_UD === 'down') s.up = false;
    else if (CFG.SOCD_UD === 'up') s.down = false;
    else if (CFG.SOCD_UD === 'neutral') s.up = s.down = false;
  }
  return s;
}

// ─────────────────────────────────────────────────────────────
// GAMEPADS — the second Pad filler (W3C Gamepad API, "standard" mapping).
//
// pollGamepads() runs ONCE PER LOGIC TICK, at the very top of main.js's logicStep
// (before the scene branch, so menus AND the fight see it; Chrome only updates pad
// snapshots when polled). Each tick it:
//   1. claims pads into the two player slots — the first pad to press anything is P1,
//      the next is P2 (a lone pad is always P1). Unplugging frees the slot.
//   2. writes each slot's logical held state into GpState[slot], which Pad.update ORs
//      with the keyboard. In a 1P fight (gamepadSolo) every claimed pad feeds P1.
//   3. turns pad edges into KeyQueue codes for the menus (context above), with
//      auto-repeat on a held direction (CFG.GAMEPAD_MENU_REPEAT_DELAY / _RATE).
//   4. rumbles on impact (hitstop / KO freeze rising), scaled by CFG.GAMEPAD_RUMBLE.
//
// DEFAULT LAYOUT (fighting-pad convention: the two attack buttons sit side by side on
// the face so one thumb can roll or press both at once):
//
//      Y / △  SUPER                        LB / L1  P+K (clinch · throw · pushblock · execute)
//   X / □  PUNCH    B / ○  JUMP            RB / R1  P+K
//      A / ✕  KICK                         LT / L2  JUMP     RT / R2  SUPER
//
//   D-pad AND left stick = directions (stick: 8-way past CFG.GAMEPAD_DEADZONE; up/down
//   need a deliberate push so a slightly-high forward stays FORWARD, not uppercut).
//   Start = pause / resume.   Menus: d-pad/stick move, A = confirm, B = back, Start = confirm.
//   P+K on a shoulder sets BOTH buttons on the SAME frame — no chord timing to miss.
// Non-"standard" pads: same indices best-effort (most modern pads report standard).
// ─────────────────────────────────────────────────────────────
const GP_SLOT = [null, null];   // gamepad.index driving P1 / P2 (null = free)
const GpState = [{}, {}];       // per-slot logical held state {left..super}, OR'd into the Pad
const GP_BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const GP_MAP = {                 // logical action → standard button indices (any of them)
  punch: [GP_BTN.X],
  kick:  [GP_BTN.A],
  jump:  [GP_BTN.B, GP_BTN.LT],
  super: [GP_BTN.Y, GP_BTN.RT],
  pk:    [GP_BTN.LB, GP_BTN.RB],  // macro → punch + kick
};
const _gpRec = {};              // per gamepad.index: last-tick buttons/menu-dirs + repeat counters
const _gpRumble = { hitstop: 0, koFreeze: 0 };

function _gpList() {
  let list = [];
  try { list = (typeof navigator !== 'undefined' && navigator.getGamepads) ? navigator.getGamepads() || [] : []; } catch (e) { list = []; }
  const out = [];
  for (let i = 0; i < list.length; i++) { const gp = list[i]; if (gp && gp.connected !== false) out.push(gp); }
  return out;
}
function _gpDown(b) {
  if (b == null) return false;
  if (typeof b === 'number') return b > CFG.GAMEPAD_TRIGGER;   // ancient API: bare values
  return !!b.pressed || (b.value || 0) > CFG.GAMEPAD_TRIGGER;
}
// One pad → {fight: logical held state, menu: cardinal dirs, start/back/a/b, any}
function _gpRead(gp) {
  const B = i => _gpDown(gp.buttons && gp.buttons[i]);
  const s = { left: B(GP_BTN.LEFT), right: B(GP_BTN.RIGHT), up: B(GP_BTN.UP), down: B(GP_BTN.DOWN) };
  const dpad = { up: s.up, down: s.down, left: s.left, right: s.right };
  // left stick: 8-way sectors past the deadzone (directions of the unit vector, so the
  // sector shape doesn't depend on how far it's pushed). Screen-space: +y is DOWN.
  const ax = (gp.axes && +gp.axes[0]) || 0, ay = (gp.axes && +gp.axes[1]) || 0;
  const mag = Math.hypot(ax, ay);
  const stick = { up: false, down: false, left: false, right: false };
  if (mag >= CFG.GAMEPAD_DEADZONE) {
    const nx = ax / mag, ny = ay / mag;
    stick.right = nx > CFG.GAMEPAD_STICK_X; stick.left = nx < -CFG.GAMEPAD_STICK_X;
    stick.down = ny > CFG.GAMEPAD_STICK_Y;  stick.up = ny < -CFG.GAMEPAD_STICK_Y;
  }
  for (const d of PAD_DIRS) s[d] = s[d] || stick[d];
  for (const a of ['punch', 'kick', 'jump', 'super']) s[a] = GP_MAP[a].some(B);
  if (GP_MAP.pk.some(B)) { s.punch = true; s.kick = true; }
  // menus: d-pad as-is, stick by its DOMINANT axis only (a diagonal never moves two ways)
  const menu = { up: dpad.up, down: dpad.down, left: dpad.left, right: dpad.right };
  if (mag >= CFG.GAMEPAD_DEADZONE) {
    if (Math.abs(ax) >= Math.abs(ay)) menu[ax > 0 ? 'right' : 'left'] = true;
    else menu[ay > 0 ? 'down' : 'up'] = true;
  }
  let anyBtn = false;
  if (gp.buttons) for (let i = 0; i < gp.buttons.length; i++) if (_gpDown(gp.buttons[i])) { anyBtn = true; break; }
  return { s, menu, a: B(GP_BTN.A), b: B(GP_BTN.B), start: B(GP_BTN.START), back: B(GP_BTN.BACK), anyBtn, active: anyBtn || mag >= CFG.GAMEPAD_DEADZONE };
}

function pollGamepads() {
  const pads = _gpList();
  const live = new Set(pads.map(gp => gp.index));
  // a slot whose pad vanished without a disconnect event (sleep, cable yank) frees itself
  for (let s = 0; s < 2; s++) if (GP_SLOT[s] != null && !live.has(GP_SLOT[s])) _gpRelease(GP_SLOT[s]);
  const next = [{}, {}];
  const ctxName = Input.gamepadContext();
  const solo = Input.gamepadSolo();   // (not gated on the scene: Pad.flush on the way INTO a fight must see the same merge)
  for (const gp of pads) {
    const r = _gpRead(gp);
    // (a fresh record starts all-released: Chrome only exposes a pad once a button is
    //  pressed, and THAT press — e.g. A on PRESS START — should count, not be swallowed)
    const rec = _gpRec[gp.index] || (_gpRec[gp.index] = { a: false, b: false, start: false, back: false, any: false, menu: {}, rep: {} });
    const anyEdge = r.anyBtn && !rec.any;
    // claim the first free slot on the first real input (P1 first)
    let slot = GP_SLOT.indexOf(gp.index);
    if (slot < 0 && r.active) { slot = GP_SLOT.indexOf(null); if (slot >= 0) GP_SLOT[slot] = gp.index; }
    if (slot >= 0) {
      const into = solo ? next[0] : next[slot];
      for (const k of PAD_ACTIONS) if (r.s[k]) into[k] = true;
    }
    const player = slot === 0 ? 'p1' : slot === 1 ? 'p2' : null;
    if (anyEdge) {
      if (typeof unlockAudio === 'function') unlockAudio();   // may not count as a gesture (Chromium) — harmless; Firefox allows it
      Input._noteDevice('gp', player);
    }
    // ── menu / system codes, edge-triggered ──
    const edge = k => r[k] && !rec[k];
    if (Input._capture) {
      // rebind capture is waiting on a KEYBOARD key: B / Start / Back cancel it, nothing else leaks
      if (edge('b') || edge('start') || edge('back')) { const cb = Input._capture; Input._capture = null; cb(null); }
    } else if (ctxName === 'fight') {
      if (edge('start')) KeyQueue.push('Escape');                // pause
      for (const d of PAD_DIRS) rec.rep[d] = 0;                  // a direction held INTO the pause menu waits the full repeat delay
    } else {
      if (edge('a')) KeyQueue.push('Enter');
      if (edge('b') || edge('back')) KeyQueue.push('Escape');
      if (edge('start')) KeyQueue.push(ctxName === 'paused' ? 'Escape' : 'Enter');   // Start toggles pause; confirms elsewhere
      const codes = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
      for (const d of PAD_DIRS) {
        if (!r.menu[d]) { rec.rep[d] = 0; continue; }
        const t = rec.menu[d] ? (rec.rep[d] || 0) + 1 : 0;   // frames held since the edge
        rec.rep[d] = t;
        if (t === 0 || (t >= CFG.GAMEPAD_MENU_REPEAT_DELAY && (t - CFG.GAMEPAD_MENU_REPEAT_DELAY) % CFG.GAMEPAD_MENU_REPEAT_RATE === 0)) KeyQueue.push(codes[d]);
      }
    }
    rec.a = r.a; rec.b = r.b; rec.start = r.start; rec.back = r.back; rec.any = r.anyBtn;
    for (const d of PAD_DIRS) rec.menu[d] = r.menu[d];
  }
  for (let s = 0; s < 2; s++) GpState[s] = next[s];
  _gpRumbleTick(pads, ctxName);
}

function _gpRelease(index) {
  const s = GP_SLOT.indexOf(index);
  if (s >= 0) {
    GP_SLOT[s] = null; GpState[s] = {};
    // unplugged mid-fight → let the match flow auto-pause (Input.consumeFocusLost)
    if (Input.gamepadContext() === 'fight') Input._focusLost = true;
  }
  delete _gpRec[index];
}
window.addEventListener('gamepaddisconnected', e => { if (e && e.gamepad) _gpRelease(e.gamepad.index); });

// Impact rumble: reads the global time-gates the fight already sets (no combat hooks) —
// a rise in hitstop = a hit/block just landed (longer freeze = heavier hit = stronger
// buzz), a KO freeze = the big one. Every claimed pad feels it.
function _gpRumbleTick(pads, ctxName) {
  const g = (typeof game !== 'undefined' && game) || null;
  const hs = (g && g.hitstop) || 0, ko = (g && g.koFreeze) || 0;
  let dur = 0, strong = 0, weak = 0;
  if (ctxName === 'fight' && CFG.GAMEPAD_RUMBLE > 0) {
    if (ko > _gpRumble.koFreeze) { dur = CFG.GAMEPAD_RUMBLE_KO_MS; strong = 1; weak = 1; }
    else if (hs > _gpRumble.hitstop) {
      const k = Math.min(1, hs / CFG.HITSTOP_ENDER);
      dur = hs * CFG.GAMEPAD_RUMBLE_MS_PER_FRAME; strong = 0.25 + 0.75 * k; weak = 0.5 + 0.5 * k;
    }
  }
  _gpRumble.hitstop = hs; _gpRumble.koFreeze = ko;
  if (!dur) return;
  for (const gp of pads) {
    if (GP_SLOT.indexOf(gp.index) < 0) continue;
    const act = gp.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') continue;
    try {
      const p = act.playEffect('dual-rumble', { startDelay: 0, duration: dur, strongMagnitude: Math.min(1, strong * CFG.GAMEPAD_RUMBLE), weakMagnitude: Math.min(1, weak * CFG.GAMEPAD_RUMBLE) });
      if (p && p.catch) p.catch(() => {});
    } catch (e) { /* actuator refused (unsupported effect) — rumble is garnish */ }
  }
}

class Pad {
  // `slot` = which gamepad slot ORs into this pad (0 = P1, 1 = P2); defaults from the map.
  constructor(map, slot) {
    this.map = map;
    this.slot = slot != null ? slot : (map === P2_MAP ? 1 : 0);
    this.held = {};
    this.pressed = {};   // buffered edge: true while the press is still "live"
    this.snap = {};      // direction state captured at each button's press edge —
                         // buffered presses resolve against THIS, not current held
    this._prev = {};
    this._buf = {};      // frames of buffer left per button
    this.tapDir = 0;     // ±1 on the frame a double-tap completes (dash trigger)
    this._lastTapDir = 0;
    this._tapTimer = 0;
    this._tapLatched = false;   // a tap finished mid-freeze is held until the first live frame
    this._rawPrev = {};  // last frame's PRE-SOCD left/right (double-tap detection)
    this._raw = {};      // scratch: this frame's merged device state, before SOCD
    this._cur = {};      // scratch: … after SOCD — what the fighter sees
    this.history = [];   // last N press edges {b, t} — drawn by the debug overlay (training aid)
    this._t = 0;         // monotonic update counter timestamping history entries
  }

  // This frame's down-state per logical button: keyboard OR this slot's gamepad (or the
  // synthetic `synth` instead of both), into this._raw, then SOCD-cleaned into this._cur.
  _sample(synth) {
    const gp = GpState[this.slot] || {};
    for (const btn in this.map) {
      this._raw[btn] = synth ? !!synth[btn] : (!!RawKeys[this.map[btn]] || !!gp[btn]);
      this._cur[btn] = this._raw[btn];
    }
    if (!synth || CFG.SOCD_CLEAN_CPU) socdClean(this._cur);
  }

  // `synth` (optional) replaces the devices as the down-state source — dummy AI uses this.
  // `frozen` = hitstop/super-freeze: edges still register, but buffers don't tick down.
  update(synth, frozen) {
    // DASH LATCH: the tap pulse lives one frame — but on a frozen frame the fighters don't
    // update, so a double-tap completed inside hitstop / super-freeze / KO-freeze would be
    // read by nobody. Hold it until the first unfrozen sample (then clear as usual).
    if (!this._tapLatched) this.tapDir = 0;
    if (!frozen) this._tapLatched = false;
    this._t++;
    if (!frozen && this._tapTimer > 0) this._tapTimer--;
    this._sample(synth);
    const cur = this._cur, raw = this._raw;
    // pass 1: directions first, so every button's press-time snapshot below sees THIS
    // frame's stick — independent of the key order inside the (rebindable) map
    for (const d of PAD_DIRS) if (d in this.map) this.held[d] = cur[d];
    // pass 2: edges → buffers, snapshots, history
    for (const btn in this.map) {
      const down = cur[btn];
      const edge = down && !this._prev[btn];
      if (edge) {
        this._buf[btn] = CFG.INPUT_BUFFER;
        this.snap[btn] = { up: this.held.up, down: this.held.down, left: this.held.left, right: this.held.right };
        this.history.push({ b: btn, t: this._t });   // training-mode input strip (debug overlay)
        if (this.history.length > 12) this.history.shift();
      } else if (!frozen && this._buf[btn] > 0) this._buf[btn]--;
      this.held[btn] = down;
      this._prev[btn] = down;
      this.pressed[btn] = this._buf[btn] > 0;
    }
    // double-tap dash detection uses TRUE physical edges (pre-SOCD, not buffered): with
    // L+R = neutral, tapping away while holding toward would otherwise make "toward" drop
    // out and come back — a fake second tap → a phantom run.
    for (const btn of ['left', 'right']) {
      if (!(btn in this.map)) continue;
      const edge = raw[btn] && !this._rawPrev[btn];
      this._rawPrev[btn] = raw[btn];
      if (!edge) continue;
      const dir = btn === 'left' ? -1 : 1;
      if (this._lastTapDir === dir && this._tapTimer > 0) {
        this.tapDir = dir;
        this._tapLatched = !!frozen;
        this._tapTimer = 0;
        this._lastTapDir = 0;
      } else {
        this._lastTapDir = dir;
        this._tapTimer = CFG.DOUBLE_TAP_WINDOW;
      }
    }
  }

  // Keep this frame's dash pulse alive into the next sample. main.js calls it on a WITCH
  // TIME skip frame for the slowed fighter (it doesn't update this frame, so the pulse
  // would die unread) — the next frame is a non-skip frame where it does update.
  latchTap() { if (this.tapDir) this._tapLatched = true; }

  // Re-sync to the CURRENT physical keys + pad without producing press edges. Call when
  // control returns to the fight (from select / pause / rematch) so the key that
  // confirmed the menu isn't read as a fresh jump/punch/kick on frame 1. Held
  // directions stay held (a block in progress is never dropped).
  flush() {
    this._sample(undefined);
    for (const btn in this.map) {
      const down = this._cur[btn];
      this._prev[btn] = down; this.held[btn] = down;
      this._buf[btn] = 0; this.pressed[btn] = false;
    }
    for (const btn of ['left', 'right']) this._rawPrev[btn] = !!this._raw[btn];
    this.tapDir = 0; this._tapTimer = 0; this._lastTapDir = 0; this._tapLatched = false;
  }

  consume(btn) {
    this._buf[btn] = 0;
    this.pressed[btn] = false;
  }
}
