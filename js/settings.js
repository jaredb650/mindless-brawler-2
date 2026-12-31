// ─────────────────────────────────────────────────────────────
// SETTINGS: the player's persisted preferences (localStorage).
//
// One flat key → value store with defaults. Every system that has a
// player-facing option READS it from here (and may subscribe to changes)
// instead of keeping its own copy, so the OPTIONS screen, the in-fight
// hotkeys (M mute, V scanlines) and a page reload all agree.
//
//   SETTINGS.get('musicVol')            → value (default if never set)
//   SETTINGS.set('musicVol', 0.3)       → saves + notifies subscribers
//   SETTINGS.on('musicVol', fn)         → fn(value) on every change
//   SETTINGS.reset()                    → back to defaults (saves + notifies)
//
// Storage can throw (private mode, blocked site data) — every access is
// wrapped, so the game always runs on defaults at worst.
// Gameplay feel/tuning numbers do NOT belong here — those live in CFG.
// ─────────────────────────────────────────────────────────────
const SETTINGS_KEY = 'mindlessbrawler.settings.v1';

const SETTINGS_DEFAULTS = {
  // audio
  masterVol: 0.9,
  sfxVol: 1.0,
  musicVol: 0.45,
  muted: false,
  // video
  retro: false,          // CRT scanlines (V)
  screenShake: 1.0,      // 0..1 multiplier on all shake (accessibility)
  // match
  cpuLevel: 2,           // 0 EASY · 1 NORMAL · 2 HARD · 3 MINDLESS
  rounds: 1,             // rounds to win the match (1 = classic one-KO match)
  roundTime: 0,          // seconds on the round clock, 0 = no clock
  // controls: { p1: {action: code}, p2: {...} } — null = use the built-in defaults
  bindings: null,
};

const SETTINGS = {
  _v: {},
  _subs: {},
  load() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (e) { saved = null; }
    this._v = Object.assign({}, SETTINGS_DEFAULTS);
    if (saved && typeof saved === 'object') {
      for (const k in SETTINGS_DEFAULTS) if (k in saved) this._v[k] = saved[k];
    }
  },
  save() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this._v)); } catch (e) { /* storage unavailable — keep in memory */ }
  },
  get(k) { return (k in this._v) ? this._v[k] : SETTINGS_DEFAULTS[k]; },
  set(k, v) {
    if (this._v[k] === v && typeof v !== 'object') return;
    this._v[k] = v;
    this.save();
    for (const fn of (this._subs[k] || [])) { try { fn(v); } catch (e) { console.error(e); } }
  },
  on(k, fn) { (this._subs[k] = this._subs[k] || []).push(fn); },
  reset() {
    for (const k in SETTINGS_DEFAULTS) this.set(k, SETTINGS_DEFAULTS[k]);
  },
};
SETTINGS.load();
