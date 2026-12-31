// ─────────────────────────────────────────────────────────────
// SFX + MUSIC engine.
//
//   Drop SFX into   assets/sfx/<name>.<ext>    (m4a / mp3 / ogg / wav)
//   Drop music into assets/music/<name>.<ext>
//   Shopping-list → assets/SOUND-LIST.md
//
// SFX use the WEB AUDIO API: every sound is fetched + DECODED into memory
// up front (at boot, via an OfflineAudioContext — or on the first keypress /
// click where that's unavailable), then played from a BufferSource with
// near-zero latency — no per-play load hitch. A press that lands while
// its sound is still decoding is QUEUED and played late (if it's only a few
// ms late — CFG.AUDIO_LATE_PLAY_MS), so the very first menu confirm isn't lost.
// Music streams through a looping <audio> element (latency doesn't matter
// for a loop, and it keeps a long track out of memory).
//
// A missing name never just goes silent any more. Resolution order:
//   1. a real file in assets/sfx       (ALWAYS wins — drop one in to replace any fallback)
//   2. SFX_SYNTH[name]                  a procedural WebAudio recipe rendered once into an
//                                       AudioBuffer (fight bell, heart monitor, chainsaw, glass…)
//   3. SFX.alias[name]                  stand-in EXISTING samples (exec_punch → hit_med …)
//   4. silence
// Music: a real music_* file wins; otherwise MUSIC_TRACKS[name] plays a small procedural
// loop (lookahead-scheduled drum machine + bass / pad) on the music bus.
//
// Graph:  voice → [pan] → sfxBus ─┐
//                  proc music → musicGain ─┼→ masterGain → limiter → speakers
//
// Features: master / sfx / music volume + mute from SETTINGS (live — the OPTIONS screen
// just calls SETTINGS.set), subtle random pitch on every hit, rapid-repeat throttling,
// multi-file variants (SFX.variants), a master limiter + per-sound voice cap (layered
// explosions can't clip or mud up), slow-mo / Witch-Time audio (sounds + music drag with
// game.slowmo / game.witchTime), stereo pan by stage x, music ducks on the pause screen
// and everything pauses while the tab is hidden. Opening index.html over file:// (where
// fetch() is blocked) falls back to <audio> elements so the game still has sound.
//
// Audio is PRESENTATION ONLY: it reads game state at play time, never writes it, and
// draws its randomness from its own PRNG (never Math.random) so it can't perturb a sim.
// ─────────────────────────────────────────────────────────────

const SFX_EXTS = ['m4a', 'mp3', 'ogg', 'wav'];   // m4a first (our normalized files)

const SFX = {
  enabled: true,
  muted: false,         // mirrors SETTINGS 'muted'     (synced below — don't set directly, use toggleMute)
  master: 0.9,          // mirrors SETTINGS 'masterVol' (0..1)
  sfxVol: 1.0,          // mirrors SETTINGS 'sfxVol'    — sound-effects bus
  musicVol: 0.45,       // mirrors SETTINGS 'musicVol'  — music bus
  pitchVary: 0.06,      // ±6% random playbackRate on every sfx → no two hits sound identical
  throttleMs: 32,       // don't re-stack the SAME sound faster than this
  throttle: { gunshot: 0, text_pop: 200, text_slam: 400, struggle: 80, turn: 200 },   // per-sound throttle override (ms): gunshot = every Bullet-Arts round (no throttle — the voice cap + trim keep it tidy)
  gain: { hit_heavy: 0.8, beam_fire: 0.8, swipe: 0.6, char_select: 0.45, gunshot: 0.55 },   // per-sound volume trim (tune by ear): hit_heavy -20%; beam_fire -20%; swipe -40%; char_select (epic spell impact) -55% — it's loud; gunshot (Bullet-Arts rounds, 3 in 130ms) -45%
  // MULTI-FILE VARIANTS: name → count. With hit_heavy: 3, playSfx('hit_heavy') picks
  // hit_heavy_1..3 at random (never the same one twice in a row). A variant file that's
  // missing falls back to the base name. Throttle + voice cap act on the BASE name.
  variants: {   // the sounds added for silent moments; every original plays its one original file
    banner_slam: 2, clock_tick: 2, crouch: 2, getup_push: 2, grenade_bounce: 3, head_bounce: 2, kipup: 2, ko_f: 2, ko_m: 2, land: 4, land_heavy: 3, roll: 3, run_step: 4, settle: 3, step: 5, struggle: 3, tally: 2, text_pop: 3, text_slam: 3, turn: 2,
  },
  // STAND-INS for names with no file AND no synth recipe: play these existing samples
  // instead. Entries are 'name' or { name, vol, pitch }; a function is called at play
  // time (reads live game state). Aliases never chain (an alias target that is itself
  // aliased is skipped). A real file dropped into assets/sfx overrides its alias.
  alias: {
    exec_grab:     ['throw_grab'],
    exec_punch:    () => _execPunchAlias(),          // escalating 12-hit flurry: hit_med → hit_heavy2, louder each blow
    exec_blast:    ['hit_heavy', { name: 'wall_splat', vol: 0.8 }],
    flatliner_hit: ['overhand_hit', { name: 'hit_heavy', vol: 0.7 }],
    flatliner_drop:['body_slam'],
  },
  // never panned / never slowed: UI + match stings + cinematic punctuation sit dead-centre
  center: { ui_move: 1, ui_confirm: 1, ui_back: 1, char_select: 1, fight_start: 1, ko: 1, ko_freeze: 1,
            super_freeze: 1, beam_activate: 1, letterbox_snap: 1, ko_iron_bell: 1, meka_super_call: 1, andromeda_super_call: 1, xamora_super_call: 1, giiiooo_super_call: 1, blackwill_super_call: 1,
            minigun_spin_up: 1, minigun_fire_loop: 1, minigun_spin_down: 1, overdrive_coil: 1, overdrive_discharge: 1, mech_descent: 1, wrath_meteor_rain: 1, meter_ready: 1, exec_riser: 1, flatliner_freeze: 1, flatliner_ko: 1 },
  ctx: null,            // AudioContext (lazy — created on the first gesture)
  masterGain: null,     // master GainNode → limiter → destination
  limiter: null,        // DynamicsCompressorNode (null where unsupported)
  sfxBus: null,         // every sfx voice → here (gain = sfxVol)
  musicGain: null,      // procedural music → here (gain = musicVol × trim × pause duck)
  buffers: {},          // name → AudioBuffer | {__el} (file:// element) | null (missing) | Promise (loading)
  last: {},             // name → last-play timestamp (throttle)
  lastVar: {},          // name → last variant index (no immediate repeats)
  live: [],             // playing voices { name, src, g, end, el } — voice cap + stealing
  music: { name: null, el: null },
  musicMissing: {},     // music name → true once every extension 404'd (skip straight to the procedural loop)
  musicExt: {},         // music name → the extension that exists
  _musicProbe: {},      // music name → boot HEAD-probe Promise
  proc: { name: null, track: null, timer: null, next: 0, step: 0, bus: null, rate: 1, inst: {}, voices: [] },
  _preloaded: false,
  _dec: undefined,      // OfflineAudioContext used to decode before the live context exists (null = unavailable)
  _hidden: false,       // tab hidden → context suspended, music paused
  _suspendedByUs: false,   // the hidden-tab suspend is ours to undo on return
  _elMode: false,       // file:// (or fetch blocked): load sfx through <audio> elements instead of fetch
  _pending: 0,          // late plays waiting on a context resume
};

const SOUND_MANIFEST = {
  impacts:   ['hit_light', 'hit_med', 'hit_heavy', 'hit_heavy2', 'body_blow', 'block', 'parry', 'bounce', 'body_slam', 'hard_slam', 'meteor_crush', 'ground_pop', 'wall_splat', 'spike', 'sidespike', 'overhand_hit', 'gunshot', 'wall_spike'],
  guns:      ['pistol_shot', 'shotgun_blast', 'rifle_shot', 'uzi_burst'],
  knife:     ['stab_light', 'stab_heavy', 'slash_combo_1', 'slash_combo_2', 'slash_combo_3', 'knife_combo'],
  voice:     ['grunt_1', 'grunt_2', 'fgrunt_1', 'fgrunt_2', 'fgrunt_3'],
  swings:    ['whoosh_light', 'whoosh_heavy', 'fly_takeoff'],
  movement:  ['jump', 'dash', 'getup', 'tech', 'swipe'],
  grapples:  ['throw_grab', 'throw_slam', 'clinch_break', 'chainsaw_rev'],
  arsenal:   ['glass_break', 'grenade_launcher', 'rocket_fire'],
  stamina:   ['gassed'],
  crumple:   ['crumple', 'buckle'],
  super:     ['super_freeze', 'explosion', 'meter_ready', 'beam_activate', 'beam_fire', 'electrocute'],
  counter:   ['counter_slip', 'counter_hit'],
  execution: ['exec_grab', 'exec_punch', 'exec_riser', 'exec_blast'],
  flatliner: ['flatliner_freeze', 'flatliner_hit', 'flatliner_drop', 'flatliner_ko'],
  signature: ['guard_diamond', 'letterbox_snap', 'ko_iron_bell', 'meka_super_call', 'mech_descent', 'mech_stomp', 'overdrive_coil',
              'overdrive_discharge', 'arc_blink', 'katana_redline', 'flatline_contact', 'andromeda_super_call', 'minigun_spin_up', 'minigun_fire_loop',
              'minigun_spin_down', 'witch_time_fracture', 'glass_step', 'tango_double_tap', 'xamora_super_call', 'staff_air_cut', 'wing_burst',
              'lantern_comet', 'ascension_crown', 'wrath_meteor_rain', 'judgment_column', 'seraph_orbit', 'giiiooo_super_call', 'weave_slip',
              'hype_armed', 'knockout_blow', 'hundred_hands_slap', 'lights_out_hook', 'blackwill_super_call', 'hellfire_ignite', 'grenade_punt',
              'chain_hook_cast', 'chain_hook_yank', 'saw_bite', 'graveyard_fall', 'graveyard_crater'],   // one per special moment, made by art/tools/cues.py
  added:     ['ann_choose', 'ann_final_round', 'ann_flawless', 'ann_round_1', 'ann_round_2', 'ann_round_3', 'ann_round_4', 'ann_round_5', 'ann_tie', 'ann_time', 'ann_winner', 'aura_off', 'combo_end', 'fire_loop', 'fuse_tick', 'low_hp', 'pause_in', 'results_in', 'round_win', 'slider', 'time_resume', 'toast', 'wing_glide'],   // moments that used to be silent (js/cues.js)
  match:     ['fight_start', 'ko', 'ko_freeze'],
  ui:        ['ui_move', 'ui_confirm', 'ui_back', 'char_select'],
  music:     ['music_menu', 'music_fight'],
};
const SOUND_PRELOAD_FIRST = ['ui', 'match'];   // decoded first: the title screen's first press needs these NOW

function _now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
function _clamp01(v) { return Math.max(0, Math.min(1, v)); }
function _sfxCfg(k, d) { return (typeof CFG !== 'undefined' && CFG[k] != null) ? CFG[k] : d; }   // CFG knob with a safe default
function _sfxQuiet(p) { if (p && typeof p.catch === 'function') p.catch(() => {}); return p; }   // swallow a rejected play()/resume()
function _sfxGame() { try { return (typeof game !== 'undefined') ? game : null; } catch (e) { return null; } }   // main.js's game (TDZ-safe)

// Audio's own PRNG (mulberry32): pitch variety, variant picks, noise, music fills.
// Kept OFF Math.random so sound can never shift gameplay/sim randomness.
function _sfxRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const _sfxRand = _sfxRng(0x5eed ^ (Date.now() & 0xffff));

// ── SETTINGS: volumes + mute are the player's persisted prefs (js/settings.js) ──
function _sfxNum01(v, d) { v = Number(v); return Number.isFinite(v) ? _clamp01(v) : d; }
function _syncFromSettings() {
  if (typeof SETTINGS === 'undefined' || typeof SETTINGS.get !== 'function') return;
  SFX.master = _sfxNum01(SETTINGS.get('masterVol'), SFX.master);
  SFX.sfxVol = _sfxNum01(SETTINGS.get('sfxVol'), SFX.sfxVol);
  SFX.musicVol = _sfxNum01(SETTINGS.get('musicVol'), SFX.musicVol);
  SFX.muted = !!SETTINGS.get('muted');
}

// music-bus level: the pause screen ducks the score under the menu
function _musicDuck() { const g = _sfxGame(); return ((g && g.scene === 'paused') ? _sfxCfg('AUDIO_PAUSE_DUCK', 0.5) : 1) * (SFX.duck || 1); }
// the music steps back for a big moment: k = how much of it is left, for ms
function duckMusic(k, ms) { if (!SFX.ctx) return; SFX.duck = k; _applyLevels(); clearTimeout(SFX.duckT); SFX.duckT = setTimeout(() => { SFX.duck = 1; _applyLevels(); }, ms); }
function _procMusicLevel() { return SFX.musicVol * _sfxCfg('AUDIO_PROC_MUSIC_VOL', 0.5) * _musicDuck(); }
function _elMusicVolume() { return _clamp01(SFX.musicVol * SFX.master * _musicDuck()); }

// ramp a param (no zipper clicks when an options slider moves); hard-set when the clock isn't running
function _sfxSetParam(p, v) {
  const c = SFX.ctx;
  if (!p) return;
  if (c && c.state === 'running' && typeof p.setTargetAtTime === 'function') {
    if (typeof p.cancelScheduledValues === 'function') p.cancelScheduledValues(c.currentTime);
    p.setTargetAtTime(v, c.currentTime, 0.015);
  } else p.value = v;
}

// Push the current volume/mute state onto every live node + the music element.
function _applyLevels() {
  if (SFX.ctx) {
    _sfxSetParam(SFX.masterGain && SFX.masterGain.gain, SFX.muted ? 0 : SFX.master);
    _sfxSetParam(SFX.sfxBus && SFX.sfxBus.gain, SFX.sfxVol);
    _sfxSetParam(SFX.musicGain && SFX.musicGain.gain, _procMusicLevel());
  }
  SFX._duck = _musicDuck();
  const el = SFX.music.el;
  if (el) {
    el.volume = _elMusicVolume();
    if (SFX.muted || SFX._hidden) el.pause();
    else if (el.paused) _sfxQuiet(el.play());
  }
  if (SFX.muted) { for (const v of SFX.live) _sfxStopVoice(v, 0.01); SFX.live.length = 0; }   // mute = silence NOW, not after the tails ring out
}

_syncFromSettings();
if (typeof SETTINGS !== 'undefined' && typeof SETTINGS.on === 'function') {
  for (const k of ['masterVol', 'sfxVol', 'musicVol', 'muted']) SETTINGS.on(k, () => { _syncFromSettings(); _applyLevels(); });
}

// Lazily create the AudioContext + bus graph. Returns null where Web Audio
// isn't available (e.g. headless test harness) so everything no-ops safely.
function _ctx() {
  if (SFX.ctx) return SFX.ctx;
  const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  if (!AC) return null;
  let c;
  try { c = new AC(); } catch (e) { return null; }
  SFX.ctx = c;
  // MASTER LIMITER: a fast, high-ratio compressor just under 0 dBFS. A lone hit barely
  // touches it; six overlapping 5-second explosions get clamped instead of hard-clipping.
  let out = c.destination;
  if (typeof c.createDynamicsCompressor === 'function') {
    const L = _sfxCfg('AUDIO_LIMITER', {}), k = c.createDynamicsCompressor();
    const set = (p, v) => { if (k[p] && v != null) k[p].value = v; };
    set('threshold', L.threshold != null ? L.threshold : -6); set('knee', L.knee != null ? L.knee : 6);
    set('ratio', L.ratio != null ? L.ratio : 8); set('attack', L.attack != null ? L.attack : 0.002); set('release', L.release != null ? L.release : 0.18);
    k.connect(c.destination);
    SFX.limiter = k; out = k;
  }
  SFX.masterGain = c.createGain();
  SFX.masterGain.gain.value = SFX.muted ? 0 : SFX.master;
  SFX.masterGain.connect(out);
  SFX.sfxBus = c.createGain();
  SFX.sfxBus.gain.value = SFX.sfxVol;
  SFX.sfxBus.connect(SFX.masterGain);
  SFX.musicGain = c.createGain();
  SFX.musicGain.gain.value = _procMusicLevel();
  SFX.musicGain.connect(SFX.masterGain);
  return c;
}

// file:// can't fetch() — browsers block it — so sfx load through <audio> elements there.
if (typeof location !== 'undefined' && location && location.protocol === 'file:') SFX._elMode = true;

// Load one sound as an <audio> element (file:// fallback). Resolves {__el} or null.
function _loadElement(name) {
  if (typeof Audio === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let i = 0;
    const next = () => {
      if (i >= SFX_EXTS.length) { resolve(null); return; }
      const el = new Audio('assets/sfx/' + name + '.' + SFX_EXTS[i]);   // src in the constructor → starts loading (preload auto)
      let settled = false;
      const ok = () => { if (settled) return; settled = true; resolve({ __el: el }); };
      el.addEventListener('canplaythrough', ok, { once: true });
      el.addEventListener('loadeddata', ok, { once: true });
      el.addEventListener('error', () => { if (settled) return; settled = true; i++; next(); }, { once: true });
      el.preload = 'auto';
      // some browsers never preload media until play() — assume it's there; a bad play() is caught
      if (typeof setTimeout === 'function') setTimeout(ok, 4000);
    };
    next();
  });
}

// A context that can DECODE / build buffers before the first gesture: the live one once it
// exists, else a 1-sample OfflineAudioContext (no autoplay gate, no console warning). Decoded
// AudioBuffers aren't tied to a context — the live one plays them (resampling if needed).
function _decodeCtx() {
  if (SFX.ctx) return SFX.ctx;
  if (SFX._dec !== undefined) return SFX._dec;
  const OAC = (typeof window !== 'undefined') && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
  try { SFX._dec = OAC ? new OAC(1, 1, 44100) : null; } catch (e) { SFX._dec = null; }
  return SFX._dec;
}
// decodeAudioData, promise OR legacy-callback flavour
function _sfxDecode(c, ab) {
  return new Promise((res, rej) => { const p = c.decodeAudioData(ab, res, rej); if (p && typeof p.then === 'function') p.then(res, rej); });
}

// Fetch + decode one sound into an AudioBuffer (first extension that works), else
// render its synth recipe, else null. Returns AudioBuffer | {__el} | null | Promise.
function _loadBuffer(name) {
  const have = SFX.buffers[name];
  if (have !== undefined) return have;
  const c = _decodeCtx() || _ctx();
  if (!c) { SFX.buffers[name] = null; return null; }
  const p = (async () => {
    let found = null;
    if (!SFX._elMode && typeof fetch !== 'undefined') {
      for (const ext of SFX_EXTS) {
        let res;
        try { res = await fetch('assets/sfx/' + name + '.' + ext); }
        catch (e) { SFX._elMode = true; break; }    // fetch itself blocked (file://) → element mode from here on
        if (!res || !res.ok) continue;
        try { found = await _sfxDecode(c, await res.arrayBuffer()); break; }
        catch (e) { /* undecodable → try the next ext */ }
      }
    }
    if (!found && (SFX._elMode || typeof fetch === 'undefined')) found = await _loadElement(name);
    if (!found) found = _synthBuffer(name);      // procedural stand-in (null if no recipe)
    SFX.buffers[name] = found || null;            // missing → null (alias / silent)
    return SFX.buffers[name];
  })();
  SFX.buffers[name] = p;                          // mark "loading"
  return p;
}

function _sfxReady(b) { return !!b && typeof b.then !== 'function'; }

// ── time-scale: the KO slow-mo / Witch Time drag the audio with the world ──
function _sfxTimeScale(forMusic) {
  const g = _sfxGame();
  if (!g || g.scene !== 'fight') return 1;
  if (g.slowmo > 0) return forMusic ? _sfxCfg('AUDIO_MUSIC_SLOWMO_RATE', 0.85) : _sfxCfg('AUDIO_SLOWMO_RATE', 0.8);
  if (g.witchTime > 0) return forMusic ? _sfxCfg('AUDIO_MUSIC_WITCH_RATE', 0.95) : _sfxCfg('AUDIO_WITCH_RATE', 0.92);
  return 1;
}

// ── stereo: pan by stage x (explicit opts.x, else the fight's centre of mass) ──
function _sfxPan(name, opts) {
  if (SFX.center[name] || (opts && opts.center)) return 0;
  let x = opts && opts.x;
  if (x == null) {
    const g = _sfxGame();
    if (!g || g.scene !== 'fight' || !g.fighters || g.fighters.length < 2) return 0;
    x = (g.fighters[0].x + g.fighters[1].x) / 2;   // the action is always between the two bodies (phone booth)
  }
  const half = _sfxCfg('STAGE_W', 1280) / 2;
  const p = Math.max(-1, Math.min(1, (x - half) / half)) * _sfxCfg('AUDIO_PAN_WIDTH', 0.45);
  return Number.isFinite(p) ? p : 0;
}

// ── voices: per-name cap + global cap, oldest stolen with a short fade ──
function _sfxStopVoice(v, fade) {
  v.done = true;
  try {
    if (v.el) { v.el.pause(); return; }
    const t = SFX.ctx.currentTime;
    if (v.g.gain.cancelScheduledValues) v.g.gain.cancelScheduledValues(t);
    if (v.g.gain.setTargetAtTime) v.g.gain.setTargetAtTime(0, t, Math.max(0.002, fade / 3));
    v.src.stop(t + fade + 0.02);
  } catch (e) { /* already stopped */ }
}
function _sfxMakeRoom(name) {
  const t = SFX.ctx ? SFX.ctx.currentTime : 0, now = _now();
  SFX.live = SFX.live.filter(v => !v.done && (v.el ? v.end > now : v.end > t));   // reap finished voices (onended isn't relied on)
  const caps = _sfxCfg('AUDIO_VOICE_CAPS', {});
  const cap = Math.max(1, caps[name] != null ? caps[name] : _sfxCfg('AUDIO_VOICE_CAP', 4));
  const fade = _sfxCfg('AUDIO_STEAL_FADE', 0.03);
  let mine = 0;
  for (const v of SFX.live) if (v.name === name) mine++;
  for (let i = 0; i < SFX.live.length && mine >= cap; i++) {
    if (SFX.live[i].name === name) { _sfxStopVoice(SFX.live[i], fade); SFX.live.splice(i, 1); i--; mine--; }
  }
  const maxAll = _sfxCfg('AUDIO_MAX_VOICES', 40);
  while (SFX.live.length >= maxAll) _sfxStopVoice(SFX.live.shift(), fade);
}

function _spawn(name, buf, opts) {
  const c = SFX.ctx;
  if (!c || !buf) return;
  const pv = (opts && opts.pitch != null) ? opts.pitch : SFX.pitchVary;
  const ts = SFX.center[name] && name !== 'ko' ? 1 : _sfxTimeScale(false);   // the KO sting drags with the slow-mo; UI never does
  const rate = Math.max(0.25, ((opts && opts.rate) || 1) * (1 + (_sfxRand() - 0.5) * 2 * pv) * ts);
  const sg = (SFX.gain[name] != null) ? SFX.gain[name] : 1;   // per-sound trim (tune by ear in SFX.gain)
  const vol = Math.max(0, (opts && opts.vol != null ? opts.vol : 1) * sg);
  _sfxMakeRoom(name);
  if (buf.__el) { _spawnEl(name, buf.__el, vol, rate); return; }
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(g); src.loop = !!(opts && opts.loop);
  let tail = g;
  const pan = _sfxPan(name, opts);
  if (Math.abs(pan) > 0.01 && typeof c.createStereoPanner === 'function') {
    const pn = c.createStereoPanner();
    pn.pan.value = pan;
    g.connect(pn); tail = pn;
  }
  tail.connect(SFX.sfxBus || SFX.masterGain);
  const t = c.currentTime;
  let end = src.loop ? Infinity : t + (buf.duration > 0 ? buf.duration / rate : 1);
  // TRIM: cut a long-tailed sample short (CFG.AUDIO_TRIM, seconds) with a quick fade
  const trims = _sfxCfg('AUDIO_TRIM', {});
  if (trims[name] > 0 && trims[name] < end - t && !src.loop) {
    const tf = _sfxCfg('AUDIO_TRIM_FADE', 0.06), te = t + trims[name];
    if (g.gain.setValueAtTime) { g.gain.setValueAtTime(vol, Math.max(t, te - tf)); g.gain.linearRampToValueAtTime(0, te); }
    try { src.stop(te + 0.01); } catch (e) {}
    end = te;
  }
  const v = { name, src, g, end, done: false };
  src.onended = () => { v.done = true; };
  src.start(t);
  SFX.live.push(v);
}

// file:// element voice: a clone per play (no Web Audio routing → no pan/limiter, but sound)
function _spawnEl(name, el, vol, rate) {
  let n;
  try { n = el.cloneNode(true); } catch (e) { return; }
  n.volume = _clamp01(vol * SFX.sfxVol * SFX.master);
  n.preservesPitch = false; n.mozPreservesPitch = false; n.webkitPreservesPitch = false;
  try { n.playbackRate = rate; } catch (e) {}
  _sfxQuiet(n.play());
  const trims = _sfxCfg('AUDIO_TRIM', {});
  let dur = (el.duration > 0 && Number.isFinite(el.duration)) ? el.duration / rate : 2;
  if (trims[name] > 0 && trims[name] < dur) { dur = trims[name]; if (typeof setTimeout === 'function') setTimeout(() => n.pause(), dur * 1000); }
  SFX.live.push({ name, el: n, end: _now() + dur * 1000, done: false });
}

// pick name_1..name_n (never the same one twice running)
function _pickVariant(name, n) {
  let k = 1 + ((_sfxRand() * n) | 0);
  if (n > 1 && k === SFX.lastVar[name]) k = (k % n) + 1;
  SFX.lastVar[name] = k;
  return name + '_' + k;
}

// a load still in flight: play it when it lands — but only if that's still "now"
function _sfxLate(p, t0, fn) {
  p.then(b => { if (_now() - t0 <= _sfxCfg('AUDIO_LATE_PLAY_MS', 150)) fn(b); });
}

// play `name` (no variant pick): file/synth buffer → alias stand-ins → silence
function _playBase(name, opts, t0) {
  const b = _loadBuffer(name);
  if (_sfxReady(b)) { _spawn(name, b, opts); return; }
  if (b && typeof b.then === 'function') { _sfxLate(b, t0, r => { if (SFX.muted) return; if (r) _spawn(name, r, opts); else _playAlias(name, opts, t0); }); return; }
  _playAlias(name, opts, t0);
}

function _playAlias(name, opts, t0) {
  let list = SFX.alias[name];
  if (typeof list === 'function') { try { list = list(); } catch (e) { list = null; } }
  if (!list) return;
  for (const a of list) {
    const an = typeof a === 'string' ? a : a && a.name;
    if (!an || SFX.alias[an]) continue;           // no alias chains / loops
    let o = opts;
    if (typeof a === 'object') {
      o = Object.assign({}, opts || {});
      if (a.vol != null) o.vol = (o.vol != null ? o.vol : 1) * a.vol;
      if (a.pitch != null) o.pitch = a.pitch;
    }
    _playBase(an, o, t0);
  }
}

function _playResolved(name, opts, t0) {
  const n = SFX.variants[name];
  if (n > 0) {
    const vname = _pickVariant(name, n);
    const vb = _loadBuffer(vname);
    if (_sfxReady(vb)) { _spawn(name, vb, opts); return; }   // voices/trim/gain keyed by the BASE name
    if (vb && typeof vb.then === 'function') { _sfxLate(vb, t0, r => { if (SFX.muted) return; if (r) _spawn(name, r, opts); else _playBase(name, opts, t0); }); return; }
    // the variant file is missing → the base name
  }
  _playBase(name, opts, t0);
}

// Fire a one-shot SFX. opts (all optional): { vol, pitch, rate, x, center }   (rate = play it higher or lower)
//   vol    — 0..1 multiplier (× the SFX.gain trim)
//   pitch  — random pitch spread override (0 = exact)
//   x      — stage x of the sound (pans it); default = midpoint of the two fighters
//   center — true = never pan
// Instant if preloaded; queued for a few ms if it's still decoding.
function playSfx(name, opts) {
  if (!SFX.enabled || SFX.muted || !name) return;
  const c = _ctx();
  if (!c) return;                            // no Web Audio (headless) → silent
  const now = _now();
  const th = (SFX.throttle && SFX.throttle[name] != null) ? SFX.throttle[name] : SFX.throttleMs;
  if (SFX.last[name] && now - SFX.last[name] < th) return;   // throttle identical rapid plays (per-sound override)
  SFX.last[name] = now;
  if (c.state === 'suspended') {             // not unlocked yet (or just un-hidden): resume, then play if it's still "now"
    if (SFX._hidden || SFX._pending > 8) return;
    SFX._pending++;
    const r = c.resume();
    const done = () => { SFX._pending = Math.max(0, SFX._pending - 1); };
    if (r && typeof r.then === 'function') r.then(() => { done(); if (c.state === 'running' && !SFX.muted && _now() - now <= _sfxCfg('AUDIO_LATE_PLAY_MS', 150)) _playResolved(name, opts, now); }, done);
    else done();
    return;
  }
  _playResolved(name, opts, now);
}

// A sound that lasts as long as somebody keeps asking for it: call every tick; it fades by itself when the calls stop (hit out of it, paused, round over).
function holdSfx(name, opts) {
  const h = SFX.held || (SFX.held = {}); if (!SFX.enabled || SFX.muted || !SFX.ctx) return;
  if (!h[name]) playSfx(name, Object.assign({ loop: true, pitch: 0 }, opts)); clearTimeout(h[name]); h[name] = setTimeout(() => stopSfx(name, 0.03), 90);
}
function stopSfx(name, fade) { if (SFX.held && SFX.held[name]) { clearTimeout(SFX.held[name]); delete SFX.held[name]; } for (const v of SFX.live) if (v.name === name && !v.done) _sfxStopVoice(v, fade || 0.02); }

// Call on the first user gesture (keydown in input.js; pointer/touch below): resumes
// the context and PRE-DECODES every sound so the first real play is instant + audible.
function unlockAudio() {
  const c = _ctx();
  if (c && c.state === 'suspended' && !SFX._hidden) _sfxQuiet(c.resume());
  if (!SFX._preloaded) { SFX._preloaded = true; preloadSounds(); }
  const el = SFX.music.el;
  if (el && el.paused && !SFX.muted && !SFX._hidden) _sfxQuiet(el.play());
}

function preloadSounds() {
  const cats = SOUND_PRELOAD_FIRST.concat(Object.keys(SOUND_MANIFEST).filter(k => !SOUND_PRELOAD_FIRST.includes(k)));
  for (const cat of cats) {
    if (cat === 'music' || !SOUND_MANIFEST[cat]) continue;
    for (const name of SOUND_MANIFEST[cat]) _loadBuffer(name);
  }
  for (const name in SFX.variants) for (let i = 1; i <= SFX.variants[name]; i++) _loadBuffer(name + '_' + i);
}

// The Write-Off's 12-blow flurry escalates: louder every blow, and the back half
// lands as flesh-heavy hit_heavy2 instead of hit_med (stand-in for exec_punch).
function _execPunchAlias() {
  const g = _sfxGame(), ex = g && g.execution;
  const grab = (typeof EXEC_GRAB !== 'undefined') ? EXEC_GRAB : 20, flurry = (typeof EXEC_FLURRY !== 'undefined') ? EXEC_FLURRY : 72;
  const t = ex ? _clamp01((ex.f - grab) / flurry) : 1;
  return [{ name: t > 0.55 ? 'hit_heavy2' : 'hit_med', vol: 0.7 + 0.3 * t }];
}

// ─────────────────────────────────────────────────────────────
// PROCEDURAL SYNTHESIS. A tiny offline DSP kit (oscillators, RBJ biquads, envelopes,
// tanh drive) that renders into a mono AudioBuffer ONCE, in plain JS — no
// OfflineAudioContext needed, so it works everywhere a context does (file:// too).
// Rendered buffers then play through the normal voice path (pitch variety, trims,
// voice cap, slow-mo, pan all apply). Noise uses a seeded PRNG → identical every time.
// ─────────────────────────────────────────────────────────────
const SFX_TAU = Math.PI * 2;
function _dspMtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }

// RBJ cookbook biquad (lp | hp | bp). set() may be called mid-render for sweeps.
function _dspBiquad(type, sr) {
  let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const f = {
    set(freq, q) {
      const w = SFX_TAU * Math.max(10, Math.min(freq, sr * 0.45)) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * (q || 0.707));
      let B0, B1, B2;
      if (type === 'lp') { B0 = (1 - cs) / 2; B1 = 1 - cs; B2 = B0; }
      else if (type === 'hp') { B0 = (1 + cs) / 2; B1 = -(1 + cs); B2 = B0; }
      else { B0 = al; B1 = 0; B2 = -al; }                 // band-pass, 0 dB peak
      const A0 = 1 + al;
      b0 = B0 / A0; b1 = B1 / A0; b2 = B2 / A0; a1 = (-2 * cs) / A0; a2 = (1 - al) / A0;
      return f;
    },
    run(x) { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; },
  };
  return f;
}
const _dspSaw = ph => 2 * (ph - Math.floor(ph + 0.5));              // phase in cycles → -1..1
const _dspSq = ph => (ph - Math.floor(ph)) < 0.5 ? 1 : -1;
const _dspTri = ph => 1 - 4 * Math.abs((ph - Math.floor(ph)) - 0.5);
const _dspDecay = (t, t60) => Math.exp(-6.9 * t / t60);               // exponential decay reaching -60 dB at t60

// Render `dur` seconds through fill(out, sr, n, rnd) → normalized mono AudioBuffer (null if unsupported).
function _renderBuffer(dur, fill, peak, seed) {
  const c = _decodeCtx();
  if (!c || typeof c.createBuffer !== 'function') return null;
  const sr = c.sampleRate || 44100, n = Math.max(1, Math.ceil(dur * sr));
  const out = new Float32Array(n);
  try { fill(out, sr, n, _sfxRng(seed || 1)); } catch (e) { return null; }
  let pk = 0;
  for (let i = 0; i < n; i++) { const a = Math.abs(out[i]); if (a > pk && Number.isFinite(a)) pk = a; }
  const k = pk > 0 ? (peak || 0.8) / pk : 0;
  const fo = Math.min(n, Math.ceil(sr * 0.004));                // 4 ms fade-out: no end click
  for (let i = 0; i < n; i++) {
    let v = Number.isFinite(out[i]) ? out[i] * k : 0;
    if (i >= n - fo) v *= (n - 1 - i) / fo;
    out[i] = v;
  }
  let buf;
  try { buf = c.createBuffer(1, n, sr); } catch (e) { return null; }
  if (typeof buf.copyToChannel === 'function') buf.copyToChannel(out, 0);
  else if (typeof buf.getChannelData === 'function') buf.getChannelData(0).set(out);
  else return null;
  return buf;
}

// The fallback sound library — used ONLY for names with no file. { dur, peak, seed, fill }
const SFX_SYNTH = {
  // ROUND BELL: two strikes of an inharmonic bell ("ding-ding!") — every match start.
  fight_start: { dur: 1.9, peak: 0.6, fill(o, sr, n, rnd) {
    const partials = [[520, 1, 1.5], [521.6, 0.5, 1.4], [1230, 0.55, 0.9], [1960, 0.32, 0.55], [2730, 0.18, 0.32]];   // [Hz, amp, t60]
    const bp = _dspBiquad('bp', sr).set(3200, 1.2);
    for (const [st, amp] of [[0, 1], [0.24, 0.85]]) {
      const s0 = Math.floor(st * sr);
      for (let i = s0; i < n; i++) {
        const t = (i - s0) / sr, att = Math.min(1, t / 0.002);
        let v = 0;
        for (const [f, a, t60] of partials) v += a * _dspDecay(t, t60) * Math.sin(SFX_TAU * f * t);
        if (t < 0.006) v += bp.run(rnd() * 2 - 1) * (1 - t / 0.006) * 1.5;   // the clapper's click
        o[i] += v * att * amp;
      }
    }
  } },
  // FLATLINER freeze: the heart monitor — two ECG beeps on the frozen fist.
  flatliner_freeze: { dur: 0.7, peak: 0.42, fill(o, sr, n) {
    for (const st of [0, 0.3]) {
      const s0 = Math.floor(st * sr), len = 0.11;
      for (let i = s0; i < n && (i - s0) / sr < len; i++) {
        const t = (i - s0) / sr, env = Math.min(1, t / 0.003) * Math.min(1, (len - t) / 0.015);
        o[i] += env * (Math.sin(SFX_TAU * 1000 * t) + 0.15 * Math.sin(SFX_TAU * 3000 * t));
      }
    }
  } },
  // FLATLINER release: a sub thump, then the long continuous flatline tone. One-punch KO.
  flatliner_ko: { dur: 1.9, peak: 0.85, seed: 7, fill(o, sr, n, rnd) {
    const lp = _dspBiquad('lp', sr).set(380, 0.8);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = 40 + 55 * Math.exp(-t / 0.08);
      ph += f / sr;
      let v = Math.sin(SFX_TAU * ph) * _dspDecay(t, 0.5) * 1.0;
      if (t < 0.09) v += lp.run(rnd() * 2 - 1) * (1 - t / 0.09) * 0.8;
      const ft = t - 0.05;
      if (ft > 0) v += 0.32 * Math.min(1, ft / 0.01) * (ft > 1.4 ? Math.max(0, 1 - (ft - 1.4) / 0.4) : 1) * (Math.sin(SFX_TAU * 1000 * ft) + 0.12 * Math.sin(SFX_TAU * 3000 * ft));
      o[i] = v;
    }
  } },
  // CHAINSAW: a rising two-stroke engine (driven saw, AM'd by the firing rate) + chain hiss.
  chainsaw_rev: { dur: 0.5, peak: 0.6, seed: 3, fill(o, sr, n, rnd) {
    const bp = _dspBiquad('bp', sr).set(2000, 1.2), lp = _dspBiquad('lp', sr).set(3800, 0.7);
    let ph = 0, lph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, k = Math.min(1, t / 0.45);
      const f = 60 + 80 * Math.pow(k, 0.7);
      ph += f / sr; lph += (f * 0.35) / sr;
      const am = 0.55 + 0.45 * Math.tanh(4 * Math.sin(SFX_TAU * lph));
      const eng = Math.tanh(2.5 * (_dspSaw(ph) + 0.5 * _dspSaw(ph * 2.01)));
      const hiss = bp.run(rnd() * 2 - 1) * 0.6;
      const env = Math.min(1, t / 0.02) * Math.min(1, (0.5 - t) / 0.06);
      o[i] = lp.run((eng * 0.8 + hiss) * am) * env;
    }
  } },
  // MOLOTOV: a high glass shatter (HP noise + random pings) over a low fire 'whoomp'.
  glass_break: { dur: 0.55, peak: 0.7, seed: 11, fill(o, sr, n, rnd) {
    const hp = _dspBiquad('hp', sr).set(3500, 0.7), lp = _dspBiquad('lp', sr).set(600, 0.7);
    const pings = [];
    for (let k = 0; k < 6; k++) pings.push({ f: 3000 + rnd() * 4000, s: rnd() * 0.05, d: 0.03 + rnd() * 0.05, a: 0.3 + rnd() * 0.3 });
    let wph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let v = hp.run(rnd() * 2 - 1) * _dspDecay(t, 0.25);
      for (const p of pings) if (t >= p.s) v += p.a * Math.sin(SFX_TAU * p.f * (t - p.s)) * Math.exp(-(t - p.s) / p.d);
      wph += (35 + 35 * Math.exp(-t / 0.1)) / sr;
      v += 0.7 * Math.sin(SFX_TAU * wph) * Math.min(1, t / 0.01) * _dspDecay(t, 0.4);
      v += lp.run(rnd() * 2 - 1) * 0.35 * Math.min(1, t / 0.05) * _dspDecay(t, 0.45);
      o[i] = v;
    }
  } },
  // EXECUTION wind-up: a 0.5 s (= EXEC_WINDUP 30f) noise + sine riser into the haymaker.
  exec_riser: { dur: 0.5, peak: 0.55, seed: 5, fill(o, sr, n, rnd) {
    const bp = _dspBiquad('bp', sr);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, k = t / 0.5;
      if ((i & 31) === 0) bp.set(300 * Math.pow(4000 / 300, k), 2);
      ph += (110 * Math.pow(4, k)) / sr;
      const v = bp.run(rnd() * 2 - 1) * 1.4 + 0.5 * Math.sin(SFX_TAU * ph);
      o[i] = v * (0.08 + k * k);
    }
  } },
  // UI blips (only used if the ui_* files are missing — ui_move / ui_confirm ship today)
  ui_back: { dur: 0.09, peak: 0.3, fill(o, sr, n) {
    const lp = _dspBiquad('lp', sr).set(4000, 0.7);
    let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / sr; ph += (330 + 330 * Math.exp(-t / 0.03)) / sr; o[i] = lp.run(_dspSq(ph)) * _dspDecay(t, 0.09); }
  } },
  ui_move: { dur: 0.05, peak: 0.25, fill(o, sr, n) {
    const lp = _dspBiquad('lp', sr).set(5000, 0.7);
    for (let i = 0; i < n; i++) { const t = i / sr; o[i] = lp.run(_dspSq(1200 * t)) * _dspDecay(t, 0.05); }
  } },
  ui_confirm: { dur: 0.18, peak: 0.32, fill(o, sr, n) {
    const lp = _dspBiquad('lp', sr).set(5000, 0.7);
    for (let i = 0; i < n; i++) { const t = i / sr, f = t < 0.06 ? 660 : 990, tt = t < 0.06 ? t : t - 0.06; o[i] = lp.run(_dspSq(f * t)) * _dspDecay(tt, t < 0.06 ? 0.09 : 0.12); }
  } },
};

function _synthBuffer(name) {
  const r = SFX_SYNTH[name];
  return r ? _renderBuffer(r.dur, r.fill, r.peak, r.seed) : null;
}

// ─────────────────────────────────────────────────────────────
// MUSIC. A real assets/music/<name>.<ext> streams through a looping <audio>
// element. If no file exists, MUSIC_TRACKS[name] plays a procedural loop:
// a lookahead scheduler (setInterval tick, schedules notes slightly ahead on
// the audio clock → sample-tight timing despite a jittery JS timer) firing
// pre-rendered one-shot instruments onto a per-track bus (fades in/out on a
// scene switch). It reads game state for feel: drums drop out during the
// super/KO freeze, a tension arp joins when someone's nearly dead, and the
// whole tape drags under the KO slow-mo.
// ─────────────────────────────────────────────────────────────

// instrument kit (rendered once per key, cached)
function _musInst(key, dur, fill, peak, seed) {
  const p = SFX.proc;
  if (p.inst[key] !== undefined) return p.inst[key];
  return (p.inst[key] = _renderBuffer(dur, fill, peak, seed));
}
const MUSIC_INST = {
  kick: () => _musInst('kick', 0.4, (o, sr, n) => {
    let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / sr; ph += (45 + 105 * Math.exp(-t / 0.03)) / sr; o[i] = Math.sin(SFX_TAU * ph) * _dspDecay(t, 0.38) * Math.min(1, t / 0.001); }
  }, 0.9),
  snare: () => _musInst('snare', 0.22, (o, sr, n, rnd) => {
    const bp = _dspBiquad('bp', sr).set(1800, 0.7);
    for (let i = 0; i < n; i++) { const t = i / sr; o[i] = bp.run(rnd() * 2 - 1) * 2.2 * _dspDecay(t, 0.2) + 0.6 * _dspTri(180 * t) * _dspDecay(t, 0.1); }
  }, 0.8, 21),
  hat: () => _musInst('hat', 0.06, (o, sr, n, rnd) => {
    const hp = _dspBiquad('hp', sr).set(8000, 0.7);
    for (let i = 0; i < n; i++) o[i] = hp.run(rnd() * 2 - 1) * _dspDecay(i / sr, 0.05);
  }, 0.6, 31),
  bass: m => _musInst('bass' + m, 0.16, (o, sr, n) => {
    const f = _dspMtof(m), lp = _dspBiquad('lp', sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 15) === 0) lp.set(260 + 1300 * Math.exp(-t / 0.035), 3.5);
      const env = Math.min(1, t / 0.003) * (t < 0.11 ? 1 - 0.35 * (t / 0.11) : 0.65 * Math.max(0, 1 - (t - 0.11) / 0.05));
      o[i] = lp.run(_dspSaw(f * t) + _dspSaw(f * 1.003 * t)) * env;
    }
  }, 0.8),
  lead: m => _musInst('lead' + m, 0.35, (o, sr, n) => {
    const f = _dspMtof(m), lp = _dspBiquad('lp', sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 15) === 0) lp.set(700 + 2200 * Math.exp(-t / 0.06), 2);
      o[i] = lp.run(0.6 * _dspSaw(f * t) + 0.4 * _dspSq(f * 0.5 * t)) * Math.min(1, t / 0.004) * _dspDecay(t, 0.35);
    }
  }, 0.7),
  bell: m => _musInst('bell' + m, 1.1, (o, sr, n) => {
    const f = _dspMtof(m);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      o[i] = Math.min(1, t / 0.004) * (Math.sin(SFX_TAU * f * t) * _dspDecay(t, 1.1) + 0.35 * Math.sin(SFX_TAU * f * 2.76 * t) * _dspDecay(t, 0.45) + 0.12 * Math.sin(SFX_TAU * f * 5.4 * t) * _dspDecay(t, 0.2));
    }
  }, 0.7),
  // menu pad: detuned saw pairs (±7 cents) + a sub sine, through a slowly breathing low-pass
  pad: (notes, len, key) => _musInst('pad' + key, len + 1.4, (o, sr, n) => {
    const lp = _dspBiquad('lp', sr), det = Math.pow(2, 7 / 1200);
    const fs = []; for (const m of notes) { const f = _dspMtof(m); fs.push(f / det, f * det); }
    const sub = _dspMtof(notes[0]);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 63) === 0) lp.set(520 + 380 * Math.sin(SFX_TAU * 0.16 * t - 1.2), 0.9);
      let v = 0;
      for (let k = 0; k < fs.length; k++) v += _dspSaw(fs[k] * t + k * 0.137);
      v = lp.run(v / fs.length) + 0.5 * Math.sin(SFX_TAU * sub * t);
      const env = Math.min(1, t / 0.9) * (t < len ? 1 : Math.max(0, 1 - (t - len) / 1.4));
      o[i] = v * env;
    }
  }, 0.75),
};

// one scheduled note on the current track bus
function _musNote(buf, when, vol, rate) {
  const c = SFX.ctx, p = SFX.proc;
  if (!buf || !c || !p.bus) return;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(g); g.connect(p.bus);
  src.start(when);
  const v = { src, end: when + (buf.duration > 0 ? buf.duration / rate : 4) };
  p.voices.push(v);
  if (p.voices.length > 48) p.voices = p.voices.filter(x => x.end > c.currentTime);
}

// pattern rows: one char per 16th — 'X' accent, 'x' hit, '.' rest (retune by ear here)
const _musHit = (row, s) => { const ch = row[s % row.length]; return ch === 'X' ? 1 : ch === 'x' ? 0.7 : 0; };

const MUSIC_TRACKS = {
  // FIGHT: dark, driving E-minor/phrygian drum-machine loop — 4 bars, turnaround on bar 4.
  music_fight: {
    bpm: () => _sfxCfg('AUDIO_MUSIC_FIGHT_BPM', 140), steps: 64,
    bass: [
      [40, 40, 52, 40, 40, 40, 50, 40, 40, 40, 52, 40, 43, 40, 41, 40],
      [40, 40, 52, 40, 40, 40, 50, 40, 40, 40, 52, 40, 43, 40, 41, 40],
      [40, 40, 52, 40, 40, 40, 50, 40, 40, 40, 52, 40, 43, 40, 41, 40],
      [45, 45, 57, 45, 45, 45, 55, 45, 47, 47, 59, 47, 43, 43, 41, 40],
    ],
    kick:  ['X.......X.....x.', 'X.......X.....x.', 'X.......X.....x.', 'X.......X.x...x.'],
    snare: ['....X.......X...', '....X.......X...', '....X.......X...', '....X.......X.xx'],
    hat:   'x.X.x.X.x.X.x.X.',
    arp:   [64, 0, 0, 67, 0, 0, 71, 0, 74, 0, 0, 71, 0, 0, 67, 0],   // the tension layer (someone's nearly dead)
    play(s, when, rate, mood) {
      const bar = (s >> 4) & 3, st = s & 15;
      if (!mood.hush) {
        const k = _musHit(this.kick[bar], st), sn = _musHit(this.snare[bar], st), h = _musHit(this.hat, st);
        if (k) _musNote(MUSIC_INST.kick(), when, 0.9 * k, rate);
        if (sn) _musNote(MUSIC_INST.snare(), when, (bar === 3 && st > 12 ? 0.35 : 0.55) * sn, rate);
        if (h) _musNote(MUSIC_INST.hat(), when, 0.2 * h, rate);
      }
      const m = this.bass[bar][st];
      if (m) _musNote(MUSIC_INST.bass(m), when, (st % 4 === 0 ? 0.5 : 0.38) * (mood.hush ? 0.6 : 1), rate);
      if (mood.danger && this.arp[st]) _musNote(MUSIC_INST.lead(this.arp[st]), when, 0.14, rate);
    },
  },
  // MENU: slow, moody — a breathing pad through Em · Cmaj7 · Am7 · B, a heartbeat kick
  // (lub-dub — the Flatliner's game), and a sparse, seeded bell arp over the top.
  music_menu: {
    bpm: () => _sfxCfg('AUDIO_MUSIC_MENU_BPM', 76), steps: 64,
    chords: [[40, 47, 52, 55], [36, 43, 47, 52], [45, 52, 55, 60], [47, 51, 54, 59]],
    beat:  'X.x.............',
    arpAt: [0, 3, 6, 10, 12],
    play(s, when, rate) {
      const bar = (s >> 4) & 3, st = s & 15, ch = this.chords[bar];
      const len = 16 * (60 / this.bpm() / 4);
      if (st === 0) _musNote(MUSIC_INST.pad(ch, len, bar + '@' + this.bpm()), when, 0.65, rate);
      if (st === 8) { const nb = (bar + 1) & 3; MUSIC_INST.pad(this.chords[nb], len, nb + '@' + this.bpm()); }   // pre-render the next bar's pad off the downbeat (spreads the render cost)
      const b = _musHit(this.beat, st);
      if (b) _musNote(MUSIC_INST.kick(), when, b * 0.42, rate);
      const ai = this.arpAt.indexOf(st);
      if (ai >= 0 && SFX.proc.rnd() < 0.6) _musNote(MUSIC_INST.bell(ch[(ai + bar) % ch.length] + 24), when, 0.07 + 0.05 * SFX.proc.rnd(), rate);
    },
  },
};

function _procStart(name) {
  const tr = MUSIC_TRACKS[name];
  if (!tr || !_sfxCfg('AUDIO_PROC_MUSIC', true)) return;
  const p = SFX.proc;
  if (p.name === name) return;                       // already playing
  if (p.name) _procStop();
  p.name = name; p.track = tr; p.step = 0; p.next = 0; p.bus = null; p.rnd = _sfxRng(0xbeef);
  if (!p.timer && typeof setInterval === 'function') p.timer = setInterval(_procTick, _sfxCfg('AUDIO_MUSIC_TICK_MS', 25));
  _procTick();
}

function _procStop() {
  const p = SFX.proc, c = SFX.ctx;
  if (p.timer) { try { clearInterval(p.timer); } catch (e) {} p.timer = null; }
  if (p.bus && c) {                                  // fade the old track out (its notes ring under the fade, then stop)
    const bus = p.bus, fade = _sfxCfg('AUDIO_MUSIC_FADE', 0.6), voices = p.voices;
    try {
      if (bus.gain.cancelScheduledValues) bus.gain.cancelScheduledValues(c.currentTime);
      if (bus.gain.setTargetAtTime) bus.gain.setTargetAtTime(0, c.currentTime, fade / 4); else bus.gain.value = 0;
      for (const v of voices) v.src.stop(c.currentTime + fade + 0.05);
    } catch (e) { /* already stopped */ }
    if (typeof setTimeout === 'function') setTimeout(() => { try { bus.disconnect(); } catch (e) {} }, (fade + 0.2) * 1000);
  }
  p.name = null; p.track = null; p.bus = null; p.voices = []; p.next = 0;
}

// The lookahead scheduler. Called from setInterval AND every rendered frame (via
// playMusic) — idempotent: it only schedules steps that fall inside the window.
function _procTick() {
  const p = SFX.proc, c = SFX.ctx;
  if (!p.name || !c || c.state !== 'running' || !SFX.musicGain) return;
  if (SFX.muted || SFX._hidden) { p.next = 0; return; }   // silent → don't schedule; resync when back
  if (!p.bus) {
    p.bus = c.createGain();
    p.bus.gain.value = 0;
    if (p.bus.gain.setTargetAtTime) p.bus.gain.setTargetAtTime(1, c.currentTime, _sfxCfg('AUDIO_MUSIC_FADE', 0.6) / 4); else p.bus.gain.value = 1;
    p.bus.connect(SFX.musicGain);
  }
  // tape drag: ease toward the slow-mo rate instead of snapping
  p.rate += (_sfxTimeScale(true) - p.rate) * _sfxCfg('AUDIO_RATE_GLIDE', 0.12);
  const g = _sfxGame(), mood = {
    hush: !!(g && (g.superFreeze > 0 || g.koFreeze > 0)),   // the world holds its breath → so do the drums
    danger: !!(g && g.scene === 'fight' && g.matchState === 'fight' && g.fighters && g.fighters.some(f => f.hp > 0 && f.stats && f.hp < f.stats.maxHp * _sfxCfg('AUDIO_MUSIC_DANGER_HP', 0.3))),
  };
  const ahead = _sfxCfg('AUDIO_MUSIC_LOOKAHEAD', 0.12), now = c.currentTime;
  if (!p.next || p.next < now - 0.05) p.next = now + 0.05;   // first tick, or a stalled timer → resync instead of a burst
  for (let guard = 0; p.next < now + ahead && guard < 16; guard++) {
    try { p.track.play(p.step, p.next, p.rate, mood); } catch (e) { /* a bad note never kills the loop */ }
    p.next += (60 / p.track.bpm() / 4) / Math.max(0.25, p.rate);
    p.step = (p.step + 1) % p.track.steps;
  }
}

// keep the playing element's volume (pause duck) + tape-drag rate current
function _musicElSync() {
  const el = SFX.music.el;
  if (!el) return;
  const vol = _elMusicVolume();
  if (Math.abs((el.volume || 0) - vol) > 0.005) el.volume = vol;
  const r = _sfxTimeScale(true);
  if (Math.abs((el.playbackRate || 1) - r) > 0.01) {
    el.preservesPitch = false; el.mozPreservesPitch = false; el.webkitPreservesPitch = false;
    try { el.playbackRate = r; } catch (e) {}
  }
}

// ── music: idempotent — main.js calls this EVERY frame with the scene's track ──
function playMusic(name) {
  if (!name) return;
  if (SFX.music.name === name) {
    const el = SFX.music.el;
    if (el && el.paused && !SFX.muted && !SFX._hidden) _sfxQuiet(el.play());   // retry past the autoplay gate
    if (el) _musicElSync();
    const duck = _musicDuck();
    if (duck !== SFX._duck) { SFX._duck = duck; if (SFX.musicGain) _sfxSetParam(SFX.musicGain.gain, _procMusicLevel()); }
    if (SFX.proc.name === name) _procTick();
    return;
  }
  stopMusic();
  SFX.music.name = name;
  const token = SFX.music.token = (SFX.music.token || 0) + 1;   // a stale load chain (scene flipped back and forth) never acts
  const live = () => SFX.music.token === token;
  if (SFX.musicMissing[name] || typeof Audio === 'undefined') { _procStart(name); return; }
  const probe = SFX._musicProbe[name];
  if (probe && !SFX.musicExt[name]) {            // the boot HEAD probe is still out → act on its answer
    probe.then(r => { if (!live()) return; if (r === null) _procStart(name); else _musicElStart(name, r, live); });
    return;
  }
  _musicElStart(name, SFX.musicExt[name], live);
}

// stream assets/music/<name>.<ext> (the known-good ext first); all fail → the procedural loop
function _musicElStart(name, ext, live) {
  const exts = (ext && SFX_EXTS.includes(ext)) ? [ext].concat(SFX_EXTS.filter(e => e !== ext)) : SFX_EXTS;
  let tries = 0;
  const tryNext = () => {
    if (!live()) return;
    if (tries >= exts.length) { SFX.musicMissing[name] = true; _procStart(name); return; }   // no file → the procedural loop
    const el = new Audio('assets/music/' + name + '.' + exts[tries++]);
    el.loop = true;
    el.volume = _elMusicVolume();
    el.addEventListener('canplaythrough', () => {
      if (!live() || SFX.music.el) return;
      SFX.music.el = el;
      if (!SFX.muted && !SFX._hidden) _sfxQuiet(el.play());
    }, { once: true });
    el.addEventListener('error', tryNext, { once: true });
  };
  tryNext();
}

// Boot probe: HEAD each music name's extensions so the first playMusic knows at once whether
// to stream a file or start the procedural loop (an <audio> element's 404s can take seconds to
// surface behind the sprite-sheet downloads). Resolves ext | null (missing) | 'unknown' (can't tell
// — e.g. HEAD unsupported → the element probe decides).
function _probeMusic(name) {
  if (SFX._musicProbe[name]) return SFX._musicProbe[name];
  return (SFX._musicProbe[name] = (async () => {
    for (const ext of SFX_EXTS) {
      let res;
      try { res = await fetch('assets/music/' + name + '.' + ext, { method: 'HEAD' }); } catch (e) { return 'unknown'; }
      if (res && res.ok) { SFX.musicExt[name] = ext; return ext; }
      if (!res || (res.status !== 404 && res.status !== 410)) return 'unknown';
    }
    SFX.musicMissing[name] = true;
    return null;
  })());
}

function stopMusic() {
  if (SFX.music.el) { try { SFX.music.el.pause(); } catch (e) {} }
  _procStop();
  SFX.music.el = null; SFX.music.name = null;
}

// ── volume / mute API (the OPTIONS screen can call these OR SETTINGS.set directly) ──
function _sfxSetSetting(k, v) {
  if (typeof SETTINGS !== 'undefined' && typeof SETTINGS.set === 'function') SETTINGS.set(k, v);   // persists + notifies → _applyLevels
}
function setMasterVolume(v) { SFX.master = _clamp01(v); _sfxSetSetting('masterVol', SFX.master); _applyLevels(); }
function setSfxVolume(v) { SFX.sfxVol = _clamp01(v); _sfxSetSetting('sfxVol', SFX.sfxVol); _applyLevels(); }
function setMusicVolume(v) { SFX.musicVol = _clamp01(v); _sfxSetSetting('musicVol', SFX.musicVol); _applyLevels(); }

// M key toggles this (wired in main.js). Persists via SETTINGS 'muted'. Returns the new muted state.
function toggleMute() {
  SFX.muted = !SFX.muted;
  _sfxSetSetting('muted', SFX.muted);
  _applyLevels();
  return SFX.muted;
}

// ── boot preload ──
// Fetch + decode every sound NOW (an OfflineAudioContext decodes without a gesture) instead of
// on the first keypress: the sounds are in memory before anyone presses anything, and their
// requests go out BEFORE render.js queues ~200 MB of sprite sheets on the same connections
// (behind which a first-keypress preload used to wait for many seconds). No offline context
// (old browsers, the headless harness) → the first gesture preloads, as before.
if (typeof fetch !== 'undefined' && !SFX._elMode && _decodeCtx()) { SFX._preloaded = true; preloadSounds(); }
if (typeof fetch !== 'undefined' && !SFX._elMode) for (const n of SOUND_MANIFEST.music) _probeMusic(n);

// ── page lifecycle ──
// Hidden tab: rAF (the game) stops, so the sound does too — suspend the context and
// pause the music element; pick back up on return.
function _sfxOnVisibility() {
  const hidden = typeof document !== 'undefined' && (document.hidden || document.visibilityState === 'hidden');
  SFX._hidden = !!hidden;
  const c = SFX.ctx;
  if (hidden) {
    if (c && c.state === 'running' && typeof c.suspend === 'function') { SFX._suspendedByUs = true; _sfxQuiet(c.suspend()); }
    if (SFX.music.el) SFX.music.el.pause();
  } else {
    if (c && SFX._suspendedByUs) { SFX._suspendedByUs = false; _sfxQuiet(c.resume()); }   // only undo OUR suspend (never fake a gesture unlock)
    const el = SFX.music.el;
    if (el && el.paused && !SFX.muted) _sfxQuiet(el.play());
    SFX.proc.next = 0;                               // resync the scheduler to the resumed clock
  }
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', _sfxOnVisibility);
// a click / tap also counts as the unlocking gesture (keydown is wired in input.js)
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('touchend', unlockAudio);
}
