// ─────────────────────────────────────────────────────────────
// SCREENS: draws every menu scene (title, mode, select, move list, controls, options, bindings, pause, results).
// What the buttons DO lives in menu.js; this file only paints it, in dots (640x360).
// ─────────────────────────────────────────────────────────────
const PANEL = '#1a1226', PANEL2 = '#2a1c3a';
function keyOf(player, action) { return keyLabel((player === 'p1' ? P1_MAP : P2_MAP)[action]); }
function panel2Tag(g) { const k = g.menu.pendingKind; return k === 'cpu' ? 'CPU' : k === 'training' ? 'DUMMY' : 'P2'; }

function backdrop(ctx, dimTo) {   // the title painting, darkened, with embers over it
  if (ready('title')) pic(ctx, 'title', 0, 0); else box(ctx, 0, 0, VW, VH, '#15111f');
  if (dimTo) dim(ctx, dimTo);
  const t = game.menu.t || 0; for (let i = 0; i < 26; i++) { const sp = 0.3 + hash(i) * 0.7; box(ctx, (hash(i + 5) * VW + Math.sin(t / 30 + i) * 10 + t * 0.15) % VW, VH - (t * sp + hash(i + 60) * VH) % VH, i % 4 ? 1 : 2, i % 4 ? 1 : 2, i % 3 ? '#ff8a1e' : '#ffd24a'); }
}
function panel(ctx, x, y, w, h, edge) { ctx.globalAlpha = 0.88; box(ctx, x, y, w, h, PANEL); ctx.globalAlpha = 1; frameBox(ctx, x, y, w, h, INK); frameBox(ctx, x + 1, y + 1, w - 2, h - 2, edge || '#5a3a6a'); }
function heading(ctx, s) { drawShout(ctx, s, VW / 2, 8, { align: 'center', size: 'm' }); }
function hint(ctx, s) { drawText(ctx, s, VW / 2, 347, { align: 'center', color: '#b8b0c4', outline: INK }); }

// rows of a list: label left, value right, or a centred label. A `confirm` row that was armed asks again.
function drawRows(ctx, rows, sel, x, y, w, gap, armed) {
  rows.forEach((r, i) => {
    const on = i === sel, yy = y + i * gap, c = on ? GOLD : '#d8d0e0';
    if (on) { box(ctx, x, yy - 4, w, 15, PANEL2); box(ctx, x, yy - 4, 2, 15, GOLD); box(ctx, x + w - 2, yy - 4, 2, 15, GOLD); }
    if (r.value == null) { drawText(ctx, on && r.confirm && armed === i ? r.label + '?  PRESS AGAIN' : r.label, x + w / 2, yy, { align: 'center', color: on && armed === i ? '#ff5a4a' : c, outline: INK }); return; }
    drawText(ctx, r.label, x + 10, yy, { color: c, outline: INK });
    if (r.kind === 'vol') for (let s = 0; s < 10; s++) box(ctx, x + w - 100 + s * 9, yy, 7, 7, s < +r.value ? c : '#3a3048');
    else drawText(ctx, on ? '◀ ' + r.value + ' ▶' : r.value, x + w - 10, yy, { align: 'right', color: on ? BONE : '#d8d0e0', outline: INK });
  });
}
function card(ctx, id, x, y, s) {   // s = 120 (face) or 56 (card)
  box(ctx, x, y, s, s, PANEL2); const n = (s > 60 ? 'face-' : 'card-') + id;
  if (id === 'random') drawShout(ctx, '?', x + s / 2 - 3, y + s / 2 - 19, { align: 'center' }); else if (ready(n)) pic(ctx, n, x, y, s, s);
}

function drawTitle(ctx, g) {
  const t = g.menu.t || 0; backdrop(ctx);
  if (ready('logo')) { const im = IMG.logo, k = Math.max(0, 1 - t / 14), y = 4 - Math.round(k * k * 160) + (t > 14 && t < 20 ? (t % 2 ? 2 : -1) : 0); pic(ctx, 'logo', (VW - im.w) / 2, y); }
  if (t % 60 < 40) drawShout(ctx, 'PRESS START', VW / 2, 300, { align: 'center', size: 'm', metal: 'steel' });
  drawText(ctx, 'ENTER / SPACE / F / K  ·  GAMEPAD START', VW / 2, 326, { align: 'center', outline: INK });
  let touch = false; try { touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches; } catch (e) { /* old browser: assume a keyboard */ }
  if (touch) drawText(ctx, 'KEYBOARD OR GAMEPAD REQUIRED', VW / 2, 340, { align: 'center', color: '#ff8a5a', outline: INK });
}
function drawMode(ctx, g) {
  backdrop(ctx, 0.55); if (ready('logo')) pic(ctx, 'logo', (VW - IMG.logo.w) / 2, 2);
  MODE_OPTS.forEach((s, i) => { const on = i === g.menu.sel, y = 138 + i * 28; if (on) { box(ctx, 170, y - 3, 300, 27, INK); box(ctx, 170, y - 3, 300, 1, GOLD); box(ctx, 170, y + 23, 300, 1, GOLD); } drawShout(ctx, s.replace(/\s+/g, ' '), VW / 2 - 3, y, { align: 'center', size: 'm', metal: on ? 'gold' : 'steel' }); });
  drawText(ctx, MODE_BLURB[g.menu.sel].replace(/\s+/g, ' '), VW / 2, 318, { align: 'center', outline: INK }); hint(ctx, '↑ ↓ select  ·  Enter / punch / jump confirm  ·  Esc back');
}

// the larger drawings: breathing, or (won >= 0: ticks since) the victory pose
function bigPose(won, t) { return won < 0 ? { clip: 'idle', t: t / 7 % 8 } : { clip: 'attitude', t: 4 + Math.min(1, won / 14) }; }
function drawSelect(ctx, g) {
  const m = g.menu, slots = selectSlots(), t = m.t || 0, n = slots.length, S = 56, gap = 8, x0 = (VW - n * S - (n - 1) * gap) >> 1, y0 = 30;
  drawStage(ctx, g); dim(ctx, 0.5);
  const them = m.stage === 1 && m.pendingKind !== '2p'; heading(ctx, them ? 'CHOOSE YOUR OPPONENT' : m.stage === 1 ? 'PLAYER 2: CHOOSE' : 'CHOOSE YOUR FIGHTER');
  slots.forEach((s, i) => { const x = x0 + i * (S + gap); box(ctx, x - 2, y0 - 2, S + 4, S + 4, INK); card(ctx, s.portrait, x, y0, S); });
  for (let p = 1; p >= 0; p--) { const x = x0 + m.picks[p] * (S + gap), on = m.stage === p && !m.locked[p], o = p ? 0 : 2; if (p === 1 && m.stage === 0) continue; if (!on || t % 20 < 14) { frameBox(ctx, x - 1 - o, y0 - 1 - o, S + 2 + o * 2, S + 2 + o * 2, SIDE[p]); frameBox(ctx, x - o, y0 - o, S + o * 2, S + o * 2, SIDE[p]); } drawText(ctx, p ? panel2Tag(g) : 'P1', p ? x + S - 2 : x + 3, y0 + S - 9, { align: p ? 'right' : 'left', color: SIDE[p], outline: INK }); }
  for (let i = 0; i < 2; i++) {   // the fighters themselves, larger than life
    const s = slots[m.picks[i]], f = g.fighters[i], cx = i ? 524 : 116, wait = i > m.stage, d = i ? -1 : 1;
    disc(ctx, cx, 326, 62, '#07060c', 0.14);
    if (s.random) { if (!wait) drawShout(ctx, '?', cx - 6, 190, { align: 'center', scale: 3 }); }
    else { const lock = m.locked[i]; m.lockT = m.lockT || [0, 0]; if (!lock) m.lockT[i] = 0; ctx.globalAlpha = wait ? 0.35 : 1; drawClip(ctx, s.id, bigPose(lock ? m.lockT[i]++ : -1, t), cx, 326, d, { big: true, tint: i && slots[m.picks[0]].id === s.id ? 'alt' : null }); ctx.globalAlpha = 1; }
    if (!wait) drawShout(ctx, m.rolled && m.rolled[i] > 0 ? 'RANDOM: ' + s.name : s.name, i ? VW - 14 : 10, 328, { align: i ? 'right' : 'left', size: 'm', metal: i ? 'blood' : 'ice' });
  }
  const i = m.stage > 1 ? 1 : m.stage, s = slots[m.picks[i]]; panel(ctx, 214, 104, 212, 128, SIDE[i]);
  drawText(ctx, i ? { CPU: 'CPU OPPONENT', DUMMY: 'TRAINING DUMMY', P2: 'PLAYER 2' }[panel2Tag(g)] : 'PLAYER 1', VW / 2, 111, { align: 'center', color: SIDE[i] });
  drawWrapped(ctx, s.note, VW / 2, 126, 196, 11, { align: 'center' });
  drawText(ctx, m.locked[i] ? '✓ LOCKED IN' : '◀  PICK  ▶', VW / 2, 217, { align: 'center', color: m.locked[i] ? '#8fe05a' : t % 40 < 26 ? GOLD : DIMTXT });
  if (m.pendingKind === 'cpu') { const lv = Math.max(0, Math.min(3, SETTINGS.get('cpuLevel') | 0)); drawText(ctx, 'CPU LEVEL', VW / 2, 246, { align: 'center', outline: INK }); drawShout(ctx, CPU_LEVELS[lv], VW / 2 - 3, 257, { align: 'center', size: 'm', metal: ['steel', 'ice', 'gold', 'blood'][lv] }); drawText(ctx, '↑ ↓ change', VW / 2, 284, { align: 'center', color: DIMTXT, outline: INK }); }
  hint(ctx, 'Esc back');
}

function drawMovelist(ctx, g) {
  const id = CHAR_ROSTER[g.menu.mlChar || 0], ml = movelistFor(id); backdrop(ctx, 0.75); heading(ctx, CHARACTERS[id].name);
  drawText(ctx, `◀ ${(g.menu.mlChar || 0) + 1} / ${CHAR_ROSTER.length} ▶`, VW / 2, 31, { align: 'center', color: RIM[id], outline: INK });
  const lines = c => c.reduce((n, s) => n + s.rows.length + 1.5, 0), lh = Math.min(10, 284 / Math.max(lines(ml.L), lines(ml.R)));
  [[ml.L, 10], [ml.R, 324]].forEach(([col, x]) => { panel(ctx, x, 41, 306, 292); let y = 47; for (const s of col) { drawText(ctx, s.title, x + 8, y, { color: '#5cc8ff' }); y += lh; for (const [a, b] of s.rows) { drawText(ctx, a, x + 14, y); drawText(ctx, b, x + 298, y, { align: 'right', color: GOLD }); y += lh; } y += lh / 2; } });
  drawText(ctx, `P = PUNCH (${keyOf('p1', 'punch')} / ${keyOf('p2', 'punch')})   K = KICK (${keyOf('p1', 'kick')} / ${keyOf('p2', 'kick')})   ▶ toward   ◀ away   super = ${keyOf('p1', 'super')} / ${keyOf('p2', 'super')}`, VW / 2, 337, { align: 'center', outline: INK });
  hint(ctx, '← → switch fighter  ·  Esc back');
}
function padNames() { try { return Input.gamepads() || []; } catch (e) { return []; } }
function drawControls(ctx, g) {
  backdrop(ctx, 0.75); heading(ctx, 'HOW TO PLAY');
  const rows = [['MOVE', a => keyOf(a, 'left') + ' / ' + keyOf(a, 'right')], ['UP / CROUCH', a => keyOf(a, 'up') + ' / ' + keyOf(a, 'down')], ['PUNCH (P)', a => keyOf(a, 'punch')], ['KICK (K)', a => keyOf(a, 'kick')], ['JUMP', a => keyOf(a, 'jump')], ['SUPER', a => keyOf(a, 'super')]];
  [['p1', 40], ['p2', 340]].forEach(([p, x], i) => { panel(ctx, x, 36, 260, 98, SIDE[i]); drawText(ctx, 'PLAYER ' + (i + 1), x + 10, 43, { color: SIDE[i] }); rows.forEach(([a, f], j) => { drawText(ctx, a, x + 10, 57 + j * 12); drawText(ctx, f(p), x + 250, 57 + j * 12, { align: 'right', color: GOLD }); }); });
  const pads = padNames(); drawText(ctx, pads.length ? 'GAMEPAD: ' + pads.map(p => String(p.player || '?').toUpperCase() + ' = ' + String(p.id || 'pad').slice(0, 28)).join('  ·  ') : 'GAMEPAD: plug in and press a button  ·  START pauses', VW / 2, 141, { align: 'center', outline: INK });
  panel(ctx, 40, 154, 560, 150); drawText(ctx, 'THE BASICS', VW / 2, 160, { align: 'center', color: '#5cc8ff' });
  [['Block', 'hold AWAY from them'], ['Low block', 'hold DOWN + AWAY (lows must be blocked low)'], ['Overheads / jump-ins', 'block STANDING'], ['Parry', `tap AWAY ${CFG.PARRY_WINDOW} frames or less before the hit: free punish + meter`], ['Run / backdash', 'double-tap toward / away'], ['Clinch / grab', 'P + K together, up close'], ['Throw tech', 'mash P + K when grabbed'], ['Super', 'SUPER at full meter (+ ▶ / ◀ = variants)'], ['Stamina', 'strings drain it. Empty = GASSED and wide open'], ['Get up', 'tap away = back-roll  ·  jump on landing = kip-up']]
    .forEach(([a, b], i) => { drawText(ctx, a, 52, 174 + i * 12.6, { color: GOLD }); drawText(ctx, b, 200, 174 + i * 12.6); });
  drawText(ctx, 'Esc / P pause  ·  M mute  ·  V scanlines  ·  TRAINING: Backspace reset, 0 hitboxes, 1-4 dummy, 5 meter', VW / 2, 314, { align: 'center', outline: INK });
  hint(ctx, g.menu.afterControls ? 'confirm continue to fighter select  ·  Esc back' : 'Esc back  ·  rebind keys in OPTIONS → KEY BINDINGS');
}
function drawOptionsScreen(ctx, g) {
  const rows = optionRows(), m = g.menu; backdrop(ctx, 0.75); heading(ctx, 'OPTIONS'); panel(ctx, 150, 36, 340, 18 + rows.length * 19); drawRows(ctx, rows, m.sel, 158, 50, 324, 19, m.confirmArm);
  if ((m.stack || []).some(s => s.scene === 'paused')) drawText(ctx, 'Rounds and round timer apply from the next match.', VW / 2, 334, { align: 'center', color: DIMTXT, outline: INK });
  hint(ctx, '↑ ↓ select  ·  ← → change  ·  Esc back');
}
function drawBindings(ctx, g) {
  const m = g.menu, acts = bindActions(); backdrop(ctx, 0.75); heading(ctx, 'KEY BINDINGS'); panel(ctx, 100, 36, 440, 222);
  drawText(ctx, 'PLAYER 1', 320, 46, { align: 'center', color: SIDE[0] }); drawText(ctx, 'PLAYER 2', 460, 46, { align: 'center', color: SIDE[1] });
  acts.forEach((a, i) => { const y = 66 + i * 23; drawText(ctx, BIND_LABELS[a] || a, 116, y); for (let c = 0; c < 2; c++) { const x = c ? 460 : 320, on = m.sel === i && (m.bindCol || 0) === c, cap = m.capturing && m.capturing.action === a && m.capturing.player === (c ? 'p2' : 'p1'); if (on) { box(ctx, x - 62, y - 5, 124, 17, cap ? '#6a1420' : PANEL2); frameBox(ctx, x - 62, y - 5, 124, 17, GOLD); } drawText(ctx, cap ? 'PRESS A KEY…' : keyOf(c ? 'p2' : 'p1', a), x, y, { align: 'center', color: on ? GOLD : BONE }); } });
  drawRows(ctx, [{ label: 'RESET CONTROLS' }, { label: 'BACK' }], m.sel - acts.length, 220, 274, 200, 19);
  hint(ctx, m.capturing ? 'Press the new key  ·  Esc cancels  ·  a key already in use is swapped' : '↑ ↓ action  ·  ← → player  ·  confirm rebind  ·  Esc back');
}
function drawLoading(ctx, g) { const ids = (g.menu.pendingStart || { ids: ['brawler', 'brawler'] }).ids; backdrop(ctx, 0.6); drawShout(ctx, 'LOADING', VW / 2, 150, { align: 'center' }); box(ctx, 220, 206, 200, 8, INK); box(ctx, 221, 207, 198 * spritesProgress(ids), 6, GOLD); hint(ctx, 'Esc back'); }

function drawMenu(ctx, g) { ({ title: drawTitle, mode: drawMode, select: drawSelect, loading: drawLoading, controls: drawControls, options: drawOptionsScreen, bindings: drawBindings, movelist: drawMovelist }[g.scene] || drawTitle)(ctx, g); }

function drawPauseOverlay(ctx, g) {
  const rows = pauseRows(g), m = g.menu, h = rows.length * 20 + 18, y = 74; dim(ctx, 0.65); drawShout(ctx, g.training ? 'TRAINING' : 'PAUSED', VW / 2, y - 52, { align: 'center' });
  panel(ctx, 190, y, 260, h); drawRows(ctx, rows, m.sel, 198, y + 14, 244, 20, m.confirmArm); hint(ctx, '↑ ↓ select' + (g.training ? '  ·  ← → change' : '') + '  ·  Esc / P resume');
}
function drawResults(ctx, g) {
  const R = g.results, m = g.menu; if (!R) return; const w = R.winner; dim(ctx, 0.78);
  if (w >= 0) { drawClip(ctx, R.ids[w], bigPose(g.menu.t || 0, 0), 118, 322, 1, { big: true }); drawShout(ctx, R.names[w], 118, 326, { align: 'center', size: 'm', metal: w ? 'blood' : 'ice' }); }
  else R.ids.forEach((id, i) => { box(ctx, 18 + i * 128, 118, 124, 124, SIDE[i]); card(ctx, id, 20 + i * 128, 120, 120); });
  drawShout(ctx, w >= 0 ? `${R.tags[w]} WINS` : 'DRAW', 440, 24, { align: 'center', metal: w === 1 ? 'blood' : w === 0 ? 'ice' : 'gold' }); if (R.koText) drawText(ctx, R.koText, 440, 72, { align: 'center', color: GOLD, outline: INK });
  panel(ctx, 270, 88, 350, 118); for (let i = 0; i < 2; i++) drawText(ctx, `${R.tags[i]} ${R.names[i]}`, i ? 566 : 456, 96, { align: 'center', color: SIDE[i] });
  [['ROUNDS WON', i => R.roundWins[i]], ['DAMAGE DEALT', i => Math.round(R.stats[i].dmg)], ['MAX COMBO', i => R.stats[i].maxHits || '—'], ['BEST COMBO DAMAGE', i => R.stats[i].maxComboDmg || '—'], ['PARRIES', i => R.stats[i].parries]].forEach(([l, f], j) => { const y = 114 + j * 14; drawText(ctx, l, 282, y); for (let i = 0; i < 2; i++) { const v = f(i); drawText(ctx, v, i ? 566 : 456, y, { align: 'center', color: typeof v === 'number' && v > f(1 - i) ? GOLD : BONE }); } });
  drawText(ctx, `SESSION   ${R.tags[0]} ${g.wins[0]} – ${g.wins[1]} ${R.tags[1]}`, 445, 190, { align: 'center', color: DIMTXT });
  if (!(m.resLock > 0) || m.resLock % 4 < 2) drawRows(ctx, RESULT_OPTS.map(label => ({ label })), m.sel, 345, 226, 200, 22);
  hint(ctx, '↑ ↓ select  ·  Enter / punch / jump confirm');
}
function drawToast(ctx, g) { const t = g.toast; if (!t || (t.t < 12 && t.t % 2)) return; const w = textWidth(t.text) + 20, y = g.scene === 'fight' || g.scene === 'paused' ? 300 : 28; panel(ctx, (VW - w) >> 1, y, w, 17, GOLD); drawText(ctx, t.text, VW / 2, y + 5, { align: 'center', color: GOLD }); }
