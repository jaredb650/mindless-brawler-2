// ─────────────────────────────────────────────────────────────
// Sounds for things that used to be SILENT: standing up, rolling, turning, a line of text, the last ten seconds, a burning floor.
// watchSounds() runs once a tick (menus and freezes too), compares the game with how it was a tick ago and plays what changed.
// It only reads. Anything that already has its own playSfx (hits, blocks, swings, supers, guns, menus) is left alone here.
// ─────────────────────────────────────────────────────────────
const STATE_SFX = { getup: 'getup_push', backroll: 'roll', wakeuproll: 'roll', kipup: 'kipup', downed: 'settle', crouch: 'crouch' };   // entering this state
const QUIET_TURN = new Set(['idle', 'walk', 'run', 'crouch']);
const W = { scene: null, toast: null, sec: 0, wins: 0, winAt: -1, witch: false, f: [{}, {}] };   // how it was a tick ago

// a callout on screen lands with a tap, a big one ("!!") with a stamp
function textSfx(text) { text = String(text); if (/!!$/.test(text)) playSfx('text_slam', { vol: 0.6 }); else if (/[A-Z].*[!.…]$/.test(text) && !text.includes('—')) playSfx('text_pop'); }
// a fighter's own voice: women have women's voices, men have men's
function voiceSfx(f, what) { playSfx(what + (f.char.grunts[0] === 'fgrunt_1' ? '_f' : '_m'), { x: f.x, pitch: 0.04 }); }

function watchFighter(f, w, g) {
  const at = { x: f.x };
  if (f.state !== w.state) { if (w.state && STATE_SFX[f.state]) playSfx(STATE_SFX[f.state], at); }
  else if (f.facing !== w.facing && QUIET_TURN.has(f.state)) playSfx('turn', at);
  if (f.gliding) holdSfx('wing_glide', at);
  const on = f.rampage > 0 || f.hellfire > 0; if (w.aura && !on) playSfx('aura_off', at);
  if (f.cook > 0 && f.cook !== w.cook && f.cook % 10 === 1 && f.move && f.move.projectile === 'grenade') playSfx('fuse_tick', { x: f.x, pitch: 0, rate: 1 + f.cook / 60 });
  if (f.clinchMash > (w.mash || 0)) playSfx('struggle', at);
  if (w.combo >= 3 && !f.comboHits) playSfx('combo_end');
  const low = f.hp > 0 && f.hp <= f.stats.maxHp * 0.2 && g.matchState === 'fight' && !g.training && !(g.intro > 0);
  w.beat = low ? (w.beat || 0) + 1 : 0; if (low && w.beat % Math.round(40 + 120 * f.hp / f.stats.maxHp) === 1) playSfx('low_hp', { pitch: 0 });
  w.state = f.state; w.facing = f.facing; w.aura = on; w.cook = f.cook; w.mash = f.clinchMash; w.combo = f.comboHits;
}
function watchSounds(g) {
  if (g.scene !== W.scene) {
    const a = W.scene, b = g.scene; W.scene = b;
    if (b === 'paused' && a === 'fight') playSfx('pause_in'); else if (b === 'results') playSfx('results_in'); else if (b === 'select' && a && a !== 'paused') playSfx('ann_choose');
  }
  if (g.toast && g.toast !== W.toast && g.toast.text !== (W.toast || {}).text) playSfx('toast'); W.toast = g.toast;
  if (g.scene === 'results' && g.menu.resLock > 0 && g.menu.resLock % 9 === 0) playSfx('tally');
  if (g.scene !== 'fight') return;
  g.fighters.forEach((f, i) => watchFighter(f, W.f[i], g));
  const witch = g.witchTime > 0; if (W.witch && !witch) playSfx('time_resume'); W.witch = witch;
  const sec = g.matchState === 'fight' && g.timeLeft > 0 ? Math.ceil(g.timeLeft / 60) : 0; if (sec && sec <= 10 && sec !== W.sec) playSfx('clock_tick', { pitch: 0, rate: sec <= 3 ? 1.25 : 1 }); W.sec = sec;
  const wins = g.roundWins ? g.roundWins[0] + g.roundWins[1] : 0; if (wins > W.wins) W.winAt = g.frame + 70; if (g.frame === W.winAt) playSfx('round_win'); W.wins = wins;
  const fire = Projectiles.find(p => p.kind === 'firepool'); if (fire) holdSfx('fire_loop', { x: fire.x });
}
