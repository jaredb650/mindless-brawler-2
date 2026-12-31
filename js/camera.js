// ─────────────────────────────────────────────────────────────
// THE CAMERA. The room is drawn into the 640x360 dot buffer, then blown up on to the screen from here.
// It always comes to rest on a whole scale (2 = the fight, 3 and 4 = close-ups), so the dots stay square; only the quick push between them is in between.
// Nothing here touches the rules: it reads `game` and follows. A cinematic can steer it with ex.cam = { z, on: 'att' | 'vic' | 'mid', dx, dy, cut } (dots; cut = jump there at once).
// ─────────────────────────────────────────────────────────────
const Cam = { z: 2, x: VW / 2, y: VH / 2, bars: 0, frame: -1 };
const CINE_CAM = {   // how close each canned sequence is filmed, and whether it gets the black bars
  suplex: [3, 0], groundpound: [3, 0], chainsaw: [3, 0], flatliner: [3, 1], supercombo: [3, 1], magiccombo: [3, 0], swordcombo: [3, 0], tango: [3, 1], slashcombo: [3, 0], scissortake: [3, 0], talonsnatch: [3, 0], skytalon: [2, 0], execution3: [3, 1], skeet: [3, 1], kickcombo: [3, 0], kebab: [3, 0],
  judgment: [3, 1], hundred: [3, 1], massacre: [3, 1], graveyard: [3, 1], ropeadope: [3, 1], finish: [3, 1],
};
const SUPER_CAM = {   // the supers that need no contact: from this tick on, this close, on 'att' or the whole room, dx, dy
  cannon: [[0, 3, 1, 10, -6], [14, 2]], beam: [[0, 3, 1, 20, 0], [14, 2]], climax: [[0, 3, 1, 44, 0], [16, 2]], witchtime: [[0, 2]], wrath: [[0, 3, 1, 0, -26], [17, 2]], seraph: [[0, 3, 1, 0, -6], [22, 2]],
  rampage: [[0, 3, 1, 10, 6], [18, 4, 1, 4, 4]], scorched: [[0, 3, 1, 26, 0], [20, 2], [106, 3, 1, 26, 10], [136, 2]], ropeadope: [[0, 2]],
};
function camTarget(g) {
  const at = f => [D(f.x), Math.min(FLOOR - 40, D(f.y) - 45)], rest = { z: 2, x: VW / 2, y: VH / 2, bars: 0, k: 0.16 };
  if (g.scene !== 'fight' || g.koFreeze > 0) return rest;
  if (g.lens && g.frame < g.lens.until && !g.cine && !(g.superFreeze > 0)) { const [x, y] = at(g.lens.on); return { z: g.lens.z, x, y, bars: 1, k: 0.12 }; }
  if (g.superFreeze > 0 && g.superWho) { const w = g.superWho, [x, y] = at(w), t = CFG.SUPER_FREEZE - g.superFreeze; return w.superKind === 'cannon' && t > 23 || /witchtime|ropeadope/.test(w.superKind) ? { ...rest, bars: 1 } : { z: 3, x: x + cutSide(w) * 62, y: y - 4, bars: t > CFG.SUPER_FREEZE - 8 ? 0.6 : 1, k: 0.3 }; }   // they stand opposite their own face
  const ex = g.execution || g.counter || g.cine; if (!ex) {
    if (g.matchState === 'ko' && g.slowmo > 0) { const l = g.fighters.find(f => f.hp <= 0); if (l) { const [x, y] = at(l); return { z: 3, x, y, bars: 1, k: 0.14 }; } }
    const s = g.fighters.find(f => f.state === 'superstart'); if (!s) return rest; const l = SUPER_CAM[s.superKind] || [[0, 2]], c = l.filter(c => s.f >= c[0]).pop() || l[0], [x, y] = at(s); return c[2] ? { z: c[1], x: x + (c[3] || 0) * s.facing, y: y + (c[4] || 0), bars: 0.8, k: 0.2 } : { ...rest, bars: 0.6, k: 0.24 };
  }
  const [zc, bars] = g.execution ? [ex.f > EXEC_GRAB + EXEC_FLURRY ? 4 : 3, 1] : g.counter ? [3, 1] : CINE_CAM[ex.kind] || [3, 1], c = ex.cam || {};
  const [ax, ay] = at(ex.att), [vx, vy] = at(ex.vic), on = c.on || 'mid', x = on === 'att' ? ax : on === 'vic' ? vx : (ax + vx) / 2, y = on === 'att' ? ay : on === 'vic' ? vy : (ay + vy) / 2;
  let z = c.z || zc; if (!c.z && Math.abs(ax - vx) > 150) z = 2;   // both have to fit
  return { z, x: x + (c.dx || 0) * ex.att.facing, y: y + (c.dy || 0), bars: c.bars == null ? bars : c.bars, k: c.k || 0.22, cut: c.cut };
}
function camStep(g) {
  const n = Math.max(0, Math.min(6, g.frame - Cam.frame)); if (Cam.frame < 0 || g.frame < Cam.frame) { Cam.z = 2; Cam.x = VW / 2; Cam.y = VH / 2; Cam.bars = 0; } Cam.frame = g.frame;
  const T = camTarget(g);
  for (let i = 0; i < n; i++) {
    if (T.cut) { Cam.z = T.z; Cam.x = T.x; Cam.y = T.y; } else { Cam.z += (T.z - Cam.z) * T.k; Cam.x += (T.x - Cam.x) * T.k; Cam.y += (T.y - Cam.y) * T.k; if (Math.abs(T.z - Cam.z) < 0.03) Cam.z = T.z; }
    Cam.bars += Math.sign(T.bars - Cam.bars) * Math.min(0.12, Math.abs(T.bars - Cam.bars));
  }
}
// the room, seen by the camera; never past the edge of the painting
function camBlit(ctx) {
  const z = Cam.z, hw = VW / z, hh = VH / z, x = Math.max(hw, Math.min(VW - hw, Cam.x)), y = Math.max(hh, Math.min(VH - hh, Cam.y));
  ctx.imageSmoothingEnabled = false; ctx.drawImage(Retro.buf, Math.round(VW - x * z), Math.round(VH - y * z), Math.round(VW * z), Math.round(VH * z));
}
// one whole frame of a fight: room, then everything that is glued to the glass
function drawFightFrame(ctx, g, alpha) {
  let r = retroBegin(); render(r, g, alpha); camStep(g);
  if (Cam.z !== 2) { camBlit(ctx); r = retroBegin(); r.clearRect(0, 0, VW, VH); }
  drawGlass(r, g); if (g.koFreeze <= 0 && g.scene !== 'results' && Cam.bars < 0.1) drawUI(r, g);   // the bars go away in a cinematic, the black ones come in
  return r;
}
