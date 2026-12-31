// ─────────────────────────────────────────────────────────────
// HUD: health with a damage trail, stamina, meter, combo counters, strike feed, banners, training read-outs.
// Read-only view of game state, drawn in dots (640x360). Names come from CHARACTERS, side tags from match.js.
// ─────────────────────────────────────────────────────────────
const UIState = { trail: [CFG.MAX_HP, CFG.MAX_HP] };
const SIDE = ['#5cc8ff', '#ff5a4a'], INK = '#12080e', BONE = '#f2ede4', GOLD = '#ffc22e', DIMTXT = '#8f889c';

// a slanted bar: fills away from the middle of the screen (P1 drains toward the clock side)
function slantBar(ctx, x, y, w, h, fr, col, back, flip) {
  if (back) for (let r = 0; r < h; r++) box(ctx, x + (flip ? r : h - r), y + r, w, 1, back);
  const n = Math.round(Math.max(0, Math.min(1, fr)) * w); if (!n) return;
  for (let r = 0; r < h; r++) box(ctx, x + (flip ? r : h - r) + (flip ? 0 : w - n), y + r, n, 1, Array.isArray(col) ? col[Math.min(col.length - 1, Math.floor(r / h * col.length))] : col);
}
function hudIcon(ctx, f, x, y, flip, col) {
  box(ctx, x - 2, y - 2, 38, 38, INK); box(ctx, x - 1, y - 1, 36, 36, col);
  if (ready('icon-' + f.charType)) { ctx.save(); ctx.translate(x + (flip ? 34 : 0), y); if (flip) ctx.scale(-1, 1); pic(ctx, 'icon-' + f.charType, 0, 0); ctx.restore(); } else box(ctx, x, y, 34, 34, '#2c2836');
}

function drawUI(ctx, g) {
  const F = g.fighters, blink = n => g.frame % n < n / 2, live = g.scene === 'fight';
  for (let i = 0; i < 2; i++) {
    const f = F[i], R = i === 1, hp = f.hp, X = v => R ? VW - v : v, at = R ? 'right' : 'left';
    UIState.trail[i] = UIState.trail[i] > hp ? Math.max(hp, UIState.trail[i] - 4) : hp;
    const bw = 232, bx = R ? VW - 46 - bw - 10 : 46, max = f.stats.maxHp, low = hp / max < 0.25;
    slantBar(ctx, bx - 1, 13, bw + 2, 13, 1, INK, INK, R); slantBar(ctx, bx, 14, bw, 11, 1, '#3a1420', '#3a1420', R);
    slantBar(ctx, bx, 14, bw, 11, UIState.trail[i] / max, '#f2ede4', null, R);
    slantBar(ctx, bx, 14, bw, 11, hp / max, low && blink(16) ? ['#ffb4a0', '#ff5a3a', '#c8201c'] : low ? ['#ff8a5a', '#e83a22', '#a5141a'] : ['#fff3a8', '#ffc22e', '#f08a14', '#c85a0e'], null, R);
    const gas = f.state === 'gassed'; slantBar(ctx, R ? VW - 46 - 160 - 4 : 46, 29, 160, 4, 1, INK, INK, R); slantBar(ctx, R ? VW - 46 - 160 - 4 : 46, 29, 160, 4, f.stamina / f.stats.maxStamina, gas && blink(10) ? '#ff3a2a' : ['#b8f07a', '#6cc83c'], null, R);
    hudIcon(ctx, f, R ? VW - 40 : 6, 6, R, SIDE[i]);
    drawText(ctx, fighterName(f), X(48), 4, { align: at, outline: INK }); drawText(ctx, sideTag(i), X(52 + textWidth(fighterName(f))), 4, { align: at, color: SIDE[i], outline: INK });
    if (gas) drawText(ctx, 'GASSED', X(212), 28, { align: at, color: '#ff5a4a', outline: INK });
    if (g.roundsToWin > 1) for (let r = 0; r < g.roundsToWin; r++) { const px = X(272 - r * 11); disc(ctx, px, 32, 4, INK); disc(ctx, px, 32, 3, g.roundWins[i] > r ? GOLD : '#3a3444'); }

    // super meter, bottom corner
    const full = f.meter >= CFG.MAX_METER, mw = 150, mx = R ? VW - 8 - mw - 8 : 8; slantBar(ctx, mx - 1, 343, mw + 2, 10, 1, INK, INK, R); slantBar(ctx, mx, 344, mw, 8, 1, '#241c3a', '#241c3a', R);
    slantBar(ctx, mx, 344, mw, 8, f.meter / CFG.MAX_METER, full ? (blink(12) ? ['#ffffff', '#ffe98a', '#ffc22e'] : ['#fff3a8', '#ffc22e', '#f0640f']) : ['#9fe8ff', '#3fa9ff', '#1c5fc8'], null, !R);
    if (full && g.frame % 40 < 30) drawText(ctx, i === 0 || g.dummyMode === 0 ? `SUPER READY [${keyOf(i ? 'p2' : 'p1', 'super')}]` : 'SUPER READY', X(12), 333, { align: at, color: GOLD, outline: INK });

    // what the kit is carrying, over the super meter
    if (f.char.hype) { const h = f.hype.length >= CFG.HYPE_MAX; drawText(ctx, h ? 'HYPED!' : 'HYPE', X(12), 318, { align: at, color: h && blink(10) ? '#ffffff' : '#ff8a4a', outline: INK }); for (let k = 0; k < CFG.HYPE_MAX; k++) { const px = X(54 + k * 11); disc(ctx, px, 322, 4, INK); disc(ctx, px, 322, 3, k < f.hype.length ? (h && blink(10) ? '#ffffff' : '#ff5a2a') : '#3a3444'); } }
    if (f.hellfire > 0) { drawText(ctx, 'HELLFIRE', X(12), 318, { align: at, color: blink(12) ? '#ffd24a' : '#ff7a1e', outline: INK }); slantBar(ctx, R ? VW - 72 - 60 : 72, 320, 60, 5, 1, INK, INK, R); slantBar(ctx, R ? VW - 72 - 60 : 72, 321, 60, 3, f.hellfire / CFG.HELLFIRE_FRAMES, ['#ffd24a', '#ff7a1e'], null, !R); }
    if (f.seraph > 0) drawText(ctx, 'SERAPH ' + f.orbs, X(12), 318, { align: at, color: '#ffd24a', outline: INK });

    // combo counter on the attacker's side
    const v = F[1 - i];
    if (v.comboHits >= 2 && (v.inHitState() || v.state === 'executed')) { const pop = v.f < 6 ? 1 + (6 - v.f) * 0.06 : 1; drawShout(ctx, String(v.comboHits), X(20), 62, { align: at, metal: v.comboHits >= 10 ? 'blood' : 'gold', scale: pop }); drawShout(ctx, 'HITS', X(26 + shoutWidth(String(v.comboHits), 'l') + 8), 78, { align: at, size: 'm', metal: 'steel' }); drawText(ctx, (v.comboDmg | 0) + ' DAMAGE', X(24), 104, { align: at, outline: INK }); }
  }

  if (g.training) drawText(ctx, 'TRAINING', VW / 2, 16, { align: 'center', color: '#8fe05a', outline: INK });
  else if (g.roundTimeSec > 0) { const s = Math.ceil(g.timeLeft / 60); drawShout(ctx, String(s).padStart(2, '0'), VW / 2 - 2, 4, { align: 'center', metal: s <= 10 && blink(30) ? 'blood' : 'steel' }); }
  if (!g.training && g.roundsToWin > 1) drawText(ctx, 'ROUND ' + g.round, VW / 2, g.roundTimeSec > 0 ? 46 : 16, { align: 'center', color: DIMTXT, outline: INK });

  // who's who over the heads (mirror matches need it)
  const tagAt = f => [Math.max(24, Math.min(VW - 24, D(f.x) + Math.round(f._aside || 0))), D(f.y) - (f.state === 'downed' || f.state === 'fallheavy' && f.f > 5 ? 40 : ATLAS[f.charType].h + 18)];
  for (let i = 0; i < 2; i++) {
    const f = F[i]; if (f.hp <= 0 || g.cine || g.execution) continue; const [x, y0] = tagAt(f), [ox, oy] = tagAt(F[1 - i]), y = Math.abs(x - ox) < 34 && Math.abs(y0 - oy) < 13 ? Math.min(y0, oy) - (i ? 13 : 0) : y0;   // never one on top of the other
    if (FloatTexts.some(t => Math.abs(D(t.x) - x) < 50 && Math.abs(D(t.y) - y) < 14)) continue;   // a shout owns the spot
    drawText(ctx, sideTag(i), x, y, { align: 'center', color: SIDE[i], outline: INK }); for (let k = 0; k < 3; k++) box(ctx, x - 2 + k, y + 10 + k, 5 - k * 2, 1, SIDE[i]);
  }

  // strike feed: steps aside while something bigger owns the middle
  if (!(g.superFreeze > 0 || g.execution || g.cine || g.counter || g.banner && g.banner.timer > 0)) g.feed.forEach((e, i) => { if (e.life > 12 || e.life % 2) drawText(ctx, e.text, VW / 2, 58 + i * 11, { align: 'center', color: i ? DIMTXT : e.color, outline: INK }); });

  if (!g.execution) for (const [me, them] of [[F[0], F[1]], [F[1], F[0]]]) if (them.state === 'gassed' && them.hp > 0 && them.hp <= them.stats.maxHp * CFG.EXECUTE_HP_FRAC && Math.abs(them.x - me.x) <= CFG.EXECUTE_RANGE * 2 && g.frame % 14 < 9)
    drawShout(ctx, 'FINISH THEM!  P+K', Math.max(110, Math.min(VW - 110, D(them.x))), 180, { align: 'center', size: 'm', metal: 'blood' });

  // banner: slams in, holds, blinks out
  const b = g.banner;
  if (b && b.timer > 0 && b.text && (b.timer > 10 || b.timer % 2)) {
    const age = b.born != null ? Math.max(0, g.frame - b.born) : 99, pop = 1.5 + 1.2 * Math.max(0, 1 - age / 7), ko = g.matchState === 'ko';
    box(ctx, 0, 128, VW, 52, '#12080e'); box(ctx, 0, 126, VW, 1, ko ? '#c8201c' : GOLD); box(ctx, 0, 181, VW, 1, ko ? '#c8201c' : GOLD);
    drawShout(ctx, b.text, VW / 2, 134, { align: 'center', scale: Math.min(pop, 560 / shoutWidth(b.text)), metal: ko ? 'blood' : 'gold' });
    if (b.sub) drawText(ctx, b.sub.toUpperCase(), VW / 2, 187, { align: 'center', outline: INK });
    if (ko && !(g.slowmo > 0) && g.roundEndT > 0 && g.frame % 40 < 28) drawText(ctx, `${keyLabel(P1_MAP.jump)}  CONTINUE`, VW / 2, 200, { align: 'center', color: DIMTXT, outline: INK });
  }

  if (live) {   // the live bindings, between the meters
    const k = (m, n) => `${n}  ${['left', 'up', 'down', 'right'].map(a => keyLabel(m[a])).join(' ')} move · ${keyLabel(m.punch)} punch · ${keyLabel(m.kick)} kick · ${keyLabel(m.jump)} jump`;
    const l = g.training ? [`Esc menu · Backspace reset · 0 hitboxes · 5 meter`, `1-4 dummy: ${(TRAINING_DUMMIES.find(d => d.mode === g.dummyMode) || { label: '?' }).label}`] : g.round === 1 && g.frame < 1200 || g.intro > 0 ? [k(P1_MAP, 'P1'), g.dummyMode === 0 ? k(P2_MAP, 'P2') : 'hold away = block · Esc pause'] : [];
    l.forEach((s, i) => drawText(ctx, s, VW / 2, 339 + i * 10, { align: 'center', color: '#b8b0c4', outline: INK }));
  }

  if (g.debug || g.frameData) for (const f of F) {
    const m = f.move, ph = m && f.state === 'attack' ? (f.f <= m.startup ? ` S${f.f}/${m.startup}` : f.f <= m.startup + m.active ? ' ACTIVE' : ` R${f.f - m.startup - m.active}/${m.recovery}`) : '';
    const st = ['hitstun', 'blockstun', 'crumple', 'parried'].includes(f.state) ? ` stun ${Math.max(0, f.stunFrames - f.f)}` : '';
    drawText(ctx, `${f.state} ${f.f}${f.moveName ? ' ' + f.moveName + ph : ''}${st}`, Math.max(90, Math.min(VW - 90, D(f.x))), 326, { align: 'center', color: '#9fd0ff', outline: INK });
  }
  if (g.frameData) {
    const adv = framesUntilFree(F[1]) - framesUntilFree(F[0]);
    if (adv) drawText(ctx, `ADV ${adv > 0 ? '+' : ''}${adv} ${adv > 0 ? 'P1' : 'P2'}`, VW / 2, 30, { align: 'center', color: adv > 0 ? '#8fe05a' : '#ff8a7a', outline: INK });
    const SYM = { left: '←', right: '→', up: '↑', down: '↓', punch: 'P', kick: 'K', jump: 'J', super: 'S' };
    for (let i = 0; i < 2; i++) {
      const x = i ? VW - 12 : 12, align = i ? 'right' : 'left', c = g.lastCombo && g.lastCombo[i];
      drawText(ctx, F[i].pad.history.slice(-10).map(e => SYM[e.b] || '?').join(' '), x, 320, { align, color: '#9fd0ff', outline: INK });
      if (c) drawText(ctx, `LAST COMBO ${c.hits} HIT${c.hits === 1 ? '' : 'S'} · ${c.dmg} DMG`, x, 118, { align, color: GOLD, outline: INK });
    }
  }
}

// Frames until this fighter can act again (frame-data ADV readout). 0 = free now.
function framesUntilFree(f) {
  if (f.state === 'attack' && f.move) {
    const m = f.move; let total = m.startup + m.active + m.recovery;
    if (f.madeHit && !m.noFlowCancel) total = Math.min(total, m.startup + m.active + CFG.FLOW_CANCEL_RECOVERY);
    return Math.max(0, total - f.f);
  }
  if (['hitstun', 'blockstun', 'crumple', 'parried'].includes(f.state)) return Math.max(0, f.stunFrames - f.f);
  if (f.state === 'land') return Math.max(0, f.landFrames - f.f);
  return 0;
}
