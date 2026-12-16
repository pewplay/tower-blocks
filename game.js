/* Tower Blocks — PewPlay original game. Isometric one-button stacking
   at dawn: painted wooden blocks on a wooden table, a block slides
   above the tower alternating axes, tap anywhere to drop it, the
   overhang is cut off and falls. Perfect drops grow the block back.
   Zero bars: mode top-left, big score top-centre, red fullscreen +
   pause/sound top-right; ghost DROP only on touch screens. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var W = 640, H = 800, S = 62, IX = 0.866 * S, IY = 0.5 * S, BH = 42;
  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = Math.max(30, Math.min(78, Math.min(W / 9.2, H / (W > H ? 10.5 : 12.5))));
    IX = 0.866 * S; IY = 0.5 * S; BH = S * 0.68;
    camTarget = Math.max(0, (tower.length - 8)) * BH;
    if (state !== 'start') draw();
  }
  var RANGE = 3.6, BASE = 3;
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var MODES = {
    gentle:  { label: 'Gentle',  speed: 1.8,  inc: 0.04,  cap: 3.8, win: 0.12, mult: 1,   net: true },
    classic: { label: 'Classic', speed: 2.4,  inc: 0.07,  cap: 5.6, win: 0.07, mult: 1,   net: false },
    turbo:   { label: 'Turbo',   speed: 3.2,  inc: 0.09,  cap: 7.0, win: 0.06, mult: 1.5, net: false }
  };
  var GLYPHS = ['circle', 'diamond', 'triangle', 'cross', 'star'];

  var mode = localStorage.getItem('tower-blocks:mode') || 'classic';
  if (!MODES[mode]) mode = 'classic';
  var muted = localStorage.getItem('tower-blocks:muted') === '1';

  var state = 'start'; // start | playing | paused | over
  var tower = [], moving = null, falling = [], particles = [];
  var pos = 0, dir = 1, score = 0, streak = 0, perfects = 0, netUsed = false;
  var cam = 0, camTarget = 0, lastTs = 0, overTimer = 0, bannerTimer = 0, flash = 0;
  var best = loadBest();

  function loadBest() {
    try { return JSON.parse(localStorage.getItem('tower-blocks:best-' + mode) || '{"score":0,"height":0}'); }
    catch (e) { return { score: 0, height: 0 }; }
  }
  function saveBest() {
    var h = tower.length - 1;
    if (score > best.score) best.score = score;
    if (h > best.height) best.height = h;
    localStorage.setItem('tower-blocks:best-' + mode, JSON.stringify(best));
  }

  /* ---------- audio (WebAudio, from code) ---------- */
  var actx = null;
  function tone(freq, dur, type, gain, when) {
    if (muted) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      var t = actx.currentTime + (when || 0);
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gain || 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* no audio */ }
  }
  function sfx(name) {
    if (name === 'drop') tone(170, 0.12, 'triangle', 0.16);
    else if (name === 'cut') { tone(320, 0.1, 'sawtooth', 0.05); tone(150, 0.14, 'triangle', 0.14, 0.02); }
    else if (name === 'perfect') { var f = 520 + Math.min(streak, 10) * 55; tone(f, 0.14, 'sine', 0.14); tone(f * 1.5, 0.18, 'sine', 0.12, 0.07); }
    else if (name === 'milestone') [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.2, 'triangle', 0.13, i * 0.09); });
    else if (name === 'net') { tone(392, 0.16, 'triangle', 0.13); tone(587, 0.2, 'triangle', 0.13, 0.1); }
    else if (name === 'over') [392, 330, 262, 196].forEach(function (f, i) { tone(f, 0.28, 'triangle', 0.13, i * 0.16); });
  }

  /* ---------- geometry ---------- */
  function proj(x, z, level) {
    return [W / 2 + (x - z) * IX, H * 0.8 - level * BH + (x + z) * IY + cam];
  }
  function isGold(level) { return level > 0 && level % 10 === 0; }
  /* painted wooden toy blocks: coral, teal, mustard, sage, sky, rose */
  var PALETTE = [
    ['#45c4b8', '#1f7a73', '#2ea8a0'],
    ['#ff8a66', '#c7431f', '#ef6a4a'],
    ['#ffd166', '#d99a1f', '#f2b632'],
    ['#9cc184', '#5d8a4a', '#7fb069'],
    ['#7db8dd', '#35709e', '#4a90c2'],
    ['#f2a7bb', '#c25e7c', '#e88ca0']
  ];
  function colors(level) {
    if (isGold(level)) return ['#ffe45e', '#d9a92e', '#f2c94c'];
    var i = Math.floor(level) % PALETTE.length;
    return PALETTE[(i + PALETTE.length) % PALETTE.length];
  }
  function poly(pts, fill) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
  }
  function glyph(cx, cy, kind, r) {
    ctx.save();
    ctx.fillStyle = 'rgba(74,44,20,.5)';
    ctx.strokeStyle = 'rgba(74,44,20,.5)';
    ctx.lineWidth = r * 0.42; ctx.lineCap = 'round';
    ctx.beginPath();
    if (kind === 'circle') { ctx.arc(cx, cy, r * 0.72, 0, 6.284); ctx.fill(); }
    else if (kind === 'diamond') { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.8, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r * 0.8, cy); ctx.closePath(); ctx.fill(); }
    else if (kind === 'triangle') { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r * 0.9, cy + r * 0.8); ctx.lineTo(cx - r * 0.9, cy + r * 0.8); ctx.closePath(); ctx.fill(); }
    else if (kind === 'cross') {
      ctx.moveTo(cx - r * 0.7, cy - r * 0.7); ctx.lineTo(cx + r * 0.7, cy + r * 0.7);
      ctx.moveTo(cx + r * 0.7, cy - r * 0.7); ctx.lineTo(cx - r * 0.7, cy + r * 0.7); ctx.stroke();
    } else { /* star */
      for (var i = 0; i < 10; i++) {
        var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
        var px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function drawBlock(b, alpha, rot) {
    var x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
    var c = colors(b.level);
    ctx.save();
    if (alpha !== undefined) ctx.globalAlpha = alpha;
    if (rot) {
      var ctr = proj(b.cx, b.cz, b.level);
      ctx.translate(ctr[0], ctr[1]); ctx.rotate(rot); ctx.translate(-ctr[0], -ctr[1]);
    }
    var A = proj(x0, z0, b.level), B = proj(x1, z0, b.level), C = proj(x1, z1, b.level), D = proj(x0, z1, b.level);
    var Cd = [C[0], C[1] + BH], Dd = [D[0], D[1] + BH], Bd = [B[0], B[1] + BH];
    poly([D, C, Cd, Dd], c[1]);       /* front-left face */
    poly([B, C, Cd, Bd], c[2]);       /* front-right face */
    poly([A, B, C, D], c[0]);         /* top */
    /* faint wood grain along the two side faces */
    ctx.save();
    ctx.strokeStyle = 'rgba(74,44,20,.16)'; ctx.lineWidth = 1.4;
    [0.38, 0.68].forEach(function (f) {
      ctx.beginPath();
      ctx.moveTo(D[0], D[1] + BH * f); ctx.lineTo(C[0], C[1] + BH * f);
      ctx.moveTo(B[0], B[1] + BH * f); ctx.lineTo(C[0], C[1] + BH * f);
      ctx.stroke();
    });
    ctx.restore();
    ctx.strokeStyle = 'rgba(74,44,20,.3)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.lineTo(D[0], D[1]); ctx.closePath(); ctx.stroke();
    if (b.w > 0.55 && b.d > 0.55) {
      var ctr2 = proj(b.cx, b.cz, b.level);
      glyph(ctr2[0], ctr2[1], isGold(b.level) ? 'star' : GLYPHS[Math.floor(b.level / 5) % 5],
        Math.min(b.w, b.d) * 11);
    }
    ctx.restore();
  }

  function draw() {
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#fdeeda'); grad.addColorStop(0.45, '#fbe3c2');
    grad.addColorStop(0.78, '#f7cf9e'); grad.addColorStop(1, '#f2bd84');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    /* rising sun, low on the left */
    var sunX = W * 0.14, sunY = H * 0.34 - cam * 0.05, sunR = Math.min(W, H) * 0.085;
    var glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.4, sunX, sunY, sunR * 3.2);
    glow.addColorStop(0, 'rgba(242,182,50,.5)'); glow.addColorStop(1, 'rgba(242,182,50,0)');
    ctx.fillStyle = glow; ctx.fillRect(sunX - sunR * 3.2, sunY - sunR * 3.2, sunR * 6.4, sunR * 6.4);
    ctx.fillStyle = '#f2b632';
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR, 0, 6.284); ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR * 0.78, 0, 6.284); ctx.fill();
    /* soft clouds drifting slowly down as the tower climbs */
    ctx.fillStyle = 'rgba(255,247,234,.92)';
    for (var i = 0; i < 7; i++) {
      var cx = ((i * 271.3) % (W + 260)) - 130;
      var cy = ((i * 131.7 + cam * 0.22) % (H * 0.72)) + 30;
      var cw = 46 + (i % 3) * 22;
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw, cw * 0.3, 0, 0, 6.284);
      ctx.ellipse(cx + cw * 0.45, cy - cw * 0.16, cw * 0.62, cw * 0.26, 0, 0, 6.284);
      ctx.ellipse(cx - cw * 0.5, cy - cw * 0.1, cw * 0.55, cw * 0.22, 0, 0, 6.284);
      ctx.fill();
    }
    /* distant sage hills */
    ctx.fillStyle = 'rgba(127,176,105,.4)';
    ctx.beginPath(); ctx.moveTo(0, H * 0.86);
    for (var hx = 0; hx <= W; hx += 40) ctx.lineTo(hx, H * 0.86 - Math.sin(hx / 190 + 1.2) * H * 0.035);
    ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
    /* wooden table the tower stands on */
    var tableY = H * 0.8 + 3.1 * IY + BH + 14 + cam;
    if (tableY < H) {
      var tg = ctx.createLinearGradient(0, tableY, 0, H);
      tg.addColorStop(0, '#b9834c'); tg.addColorStop(1, '#8a5a33');
      ctx.fillStyle = tg; ctx.fillRect(0, tableY, W, H - tableY);
      ctx.strokeStyle = 'rgba(90,55,25,.45)'; ctx.lineWidth = 2;
      for (var py = tableY + 26; py < H; py += 30) {
        ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(90,55,25,.22)'; ctx.lineWidth = 1.4;
      for (var gx = 30; gx < W; gx += 150) {
        ctx.beginPath(); ctx.moveTo(gx, tableY + 4); ctx.quadraticCurveTo(gx + 40, tableY + 16, gx + 90, tableY + 8); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,240,214,.5)'; ctx.fillRect(0, tableY, W, 4);
    }
    /* round woven rug / tray under the tower */
    var g = { cx: 0, cz: 0, w: 4.6, d: 4.6, level: -0.42 };
    var gx0 = -2.3, gx1 = 2.3;
    var GA = proj(gx0, gx0, -0.42), GB = proj(gx1, gx0, -0.42), GC = proj(gx1, gx1, -0.42), GD = proj(gx0, gx1, -0.42);
    poly([GD, GC, [GC[0], GC[1] + 16], [GD[0], GD[1] + 16]], '#8a5a33');
    poly([GB, GC, [GC[0], GC[1] + 16], [GB[0], GB[1] + 16]], '#a9743f');
    poly([GA, GB, GC, GD], '#c08b52');
    ctx.save();
    ctx.strokeStyle = 'rgba(90,55,25,.35)'; ctx.lineWidth = 2;
    [0.82, 0.6].forEach(function (f) {
      var a = proj(gx0 * f, gx0 * f, -0.42), b = proj(gx1 * f, gx0 * f, -0.42),
          c2 = proj(gx1 * f, gx1 * f, -0.42), d = proj(gx0 * f, gx1 * f, -0.42);
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c2[0], c2[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.stroke();
    });
    ctx.restore();
    /* tower (last blocks only) */
    var from = Math.max(0, tower.length - 16);
    for (var j = from; j < tower.length; j++) drawBlock(tower[j]);
    /* dashed guide: footprint of tower top */
    if (state === 'playing' && moving) {
      var t = tower[tower.length - 1];
      var pts = [proj(t.cx - t.w / 2, t.cz - t.d / 2, t.level + 1), proj(t.cx + t.w / 2, t.cz - t.d / 2, t.level + 1),
                 proj(t.cx + t.w / 2, t.cz + t.d / 2, t.level + 1), proj(t.cx - t.w / 2, t.cz + t.d / 2, t.level + 1)];
      ctx.save();
      ctx.strokeStyle = flash > 0 ? '#d99a1f' : 'rgba(91,58,30,.8)';
      ctx.lineWidth = flash > 0 ? 3.5 : 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath(); ctx.stroke();
      ctx.restore();
      drawBlock(moving);
      /* direction arrow above moving block */
      var ctr = proj(moving.cx, moving.cz, moving.level);
      var vx = moving.axis === 'x' ? IX : -IX, vy = IY;
      var len = Math.hypot(vx, vy); vx = vx / len * dir; vy = vy / len * dir;
      var ax = ctr[0], ay = ctr[1] - 58;
      ctx.save();
      ctx.strokeStyle = '#5b3a1e'; ctx.fillStyle = '#5b3a1e';
      ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(ax - vx * 26, ay - vy * 26); ctx.lineTo(ax + vx * 26, ay + vy * 26);
      ctx.moveTo(ax + vx * 12 - vy * 10, ay + vy * 12 + vx * 10);
      ctx.lineTo(ax + vx * 28, ay + vy * 28);
      ctx.lineTo(ax + vx * 12 + vy * 10, ay + vy * 12 - vx * 10);
      ctx.stroke();
      ctx.restore();
    }
    /* falling pieces */
    falling.forEach(function (f) { drawBlock(f, Math.max(0, f.alpha), reduced ? 0 : f.rot); });
    /* particles */
    particles.forEach(function (p) {
      ctx.save(); ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.284); ctx.fill();
      ctx.restore();
    });
  }

  /* ---------- game flow ---------- */
  function award(n) { score += Math.round(n * MODES[mode].mult); }
  function log(msg) { $('log').textContent = msg; }
  function banner(msg) {
    var b = $('banner');
    b.textContent = msg; b.classList.remove('hidden');
    bannerTimer = 1.5;
  }
  function hud() {
    $('hud-mode').textContent = MODES[mode].label + (mode === 'turbo' ? ' ×1.5' : '');
    $('hud-sub').textContent = mode === 'gentle'
      ? (netUsed ? 'Safety net used · tap anywhere to drop' : 'One safety net · tap anywhere to drop')
      : mode === 'turbo' ? 'Fast blocks, score ×1.5 · tap anywhere to drop'
      : 'Tap anywhere to drop · overhang is cut off';
    $('stat-height').textContent = Math.max(0, tower.length - 1);
    $('stat-score').textContent = score;
    $('stat-perfect').textContent = streak > 0 ? '★×' + streak : perfects;
    $('stat-best').textContent = best.height;
  }
  function spawn() {
    var top = tower[tower.length - 1];
    var level = tower.length;
    moving = { cx: top.cx, cz: top.cz, w: top.w, d: top.d, level: level, axis: level % 2 ? 'x' : 'z' };
    pos = -RANGE; dir = 1;
    applyPos();
    camTarget = Math.max(0, (level - 8)) * BH;
    if (reduced) cam = camTarget;
  }
  function applyPos() {
    if (!moving) return;
    var top = tower[tower.length - 1];
    if (moving.axis === 'x') { moving.cx = top.cx + pos; moving.cz = top.cz; }
    else { moving.cz = top.cz + pos; moving.cx = top.cx; }
  }
  function newGame(m) {
    if (m && MODES[m]) {
      mode = m;
      localStorage.setItem('tower-blocks:mode', mode);
      best = loadBest();
    }
    tower = [{ cx: 0, cz: 0, w: BASE, d: BASE, level: 0 }];
    falling = []; particles = [];
    score = 0; streak = 0; perfects = 0; netUsed = false; cam = 0; flash = 0;
    state = 'playing';
    $('start').classList.add('hidden');
    $('play').classList.remove('hidden');
    $('btn-pause').classList.remove('hidden');
    $('overlay').classList.add('hidden');
    spawn(); hud();
    log(MODES[mode].label + ' mode. Drop the sliding block right on top of the tower.');
    draw();
  }
  function drop() {
    if (state !== 'playing' || !moving) return;
    var m = MODES[mode];
    var top = tower[tower.length - 1];
    var axis = moving.axis;
    var size = axis === 'x' ? moving.w : moving.d;
    var topC = axis === 'x' ? top.cx : top.cz;
    var delta = pos; /* pos is offset from tower centre */
    var placed = { cx: moving.cx, cz: moving.cz, w: moving.w, d: moving.d, level: moving.level };

    if (Math.abs(delta) <= m.win) {
      /* Perfect: snap, grow back a little on this axis */
      streak++; perfects++; flash = 0.45;
      if (axis === 'x') { placed.cx = top.cx; placed.w = Math.min(BASE, placed.w + 0.06); }
      else { placed.cz = top.cz; placed.d = Math.min(BASE, placed.d + 0.06); }
      award(10 + 10 * streak);
      sfx('perfect');
      burst(placed);
      log('Perfect ★ streak ×' + streak + '! The block grows back a little.');
      if (streak >= 2) banner('Perfect ★×' + streak);
      tower.push(placed);
      afterPlace(placed);
      return;
    }
    var overlap = size - Math.abs(delta);
    if (overlap <= 0.02) {
      /* complete miss */
      falling.push({ cx: moving.cx, cz: moving.cz, w: moving.w, d: moving.d, level: moving.level, vy: 0, rot: 0, vr: (delta > 0 ? 1 : -1) * 1.6, alpha: 1 });
      moving = null; streak = 0;
      if (m.net && !netUsed) {
        netUsed = true;
        sfx('net');
        banner('Safety net!');
        log('Missed completely — the Gentle safety net catches you. Same floor again!');
        spawn(); hud();
        return;
      }
      sfx('over');
      state = 'over'; overTimer = 0.85;
      saveBest(); hud();
      log('Missed the tower completely. Height ' + (tower.length - 1) + '.');
      return;
    }
    /* trim the overhang */
    var lo = Math.max(topC - size / 2, topC + delta - size / 2);
    var hi = Math.min(topC + size / 2, topC + delta + size / 2);
    var keptC = (lo + hi) / 2;
    var cutSize = size - overlap;
    var cutC = delta > 0 ? hi + cutSize / 2 : lo - cutSize / 2;
    var cut = { cx: placed.cx, cz: placed.cz, w: placed.w, d: placed.d, level: placed.level, vy: 0, rot: 0, vr: (delta > 0 ? 1 : -1) * 2.1, alpha: 1 };
    if (axis === 'x') { placed.cx = keptC; placed.w = overlap; cut.cx = cutC; cut.w = cutSize; }
    else { placed.cz = keptC; placed.d = overlap; cut.cz = cutC; cut.d = cutSize; }
    falling.push(cut);
    streak = 0;
    award(10);
    sfx('cut');
    log('Overhang cut off — the tower is ' + overlap.toFixed(2) + ' wide on this side now.');
    tower.push(placed);
    afterPlace(placed);
  }
  function afterPlace(placed) {
    var h = tower.length - 1;
    if (h > 0 && h % 10 === 0) {
      award(50);
      sfx('milestone');
      banner('★ ' + h + ' floors!');
      log(h + ' floors — golden milestone, +50' + (MODES[mode].mult > 1 ? ' ×1.5' : '') + ' bonus!');
    }
    saveBest();
    spawn(); hud();
  }
  function burst(b) {
    if (reduced) return;
    var ctr = proj(b.cx, b.cz, b.level);
    for (var i = 0; i < 22; i++) {
      var a = Math.random() * 6.284, sp = 40 + Math.random() * 130;
      particles.push({ x: ctr[0], y: ctr[1], vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 70,
        r: 2 + Math.random() * 3, life: 0.9, color: i % 3 ? '#f2b632' : '#fff7ea' });
    }
  }
  function showOver() {
    var h = tower.length - 1;
    $('ov-title').textContent = MODES[mode].label + ' mode';
    $('ov-name').textContent = h >= 30 ? 'Sky-high tower!' : h >= 20 ? 'Tall tower!' : h >= 10 ? 'Nice tower!' : 'Tower down';
    $('ov-text').textContent = 'The last block missed the tower at floor ' + (h + 1) + '. ' +
      (score >= best.score && score > 0 ? 'That is your best score in ' + MODES[mode].label + ' mode!' : 'Best in ' + MODES[mode].label + ': ' + best.score + ' points, ' + best.height + ' floors.');
    $('ov-stats').innerHTML =
      '<dt>Height</dt><dd>' + h + ' floors</dd>' +
      '<dt>Score</dt><dd>' + score + '</dd>' +
      '<dt>Perfect drops</dt><dd>' + perfects + '</dd>' +
      '<dt>Best height</dt><dd>' + best.height + ' floors</dd>';
    $('ov-main').textContent = 'Stack again';
    $('overlay').classList.remove('hidden');
    $('ov-main').focus();
  }
  function pause(on) {
    if (on && state === 'playing') {
      state = 'paused';
      $('ov-title').textContent = 'Paused';
      $('ov-name').textContent = 'Tower on hold';
      $('ov-text').textContent = 'Height ' + (tower.length - 1) + ' floors, score ' + score + '. The sliding block is frozen.';
      $('ov-stats').innerHTML = '';
      $('ov-main').textContent = 'Resume';
      $('overlay').classList.remove('hidden');
      $('ov-main').focus();
    } else if (!on && state === 'paused') {
      state = 'playing';
      $('overlay').classList.add('hidden');
    }
  }

  /* ---------- loop ---------- */
  function frame(ts) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, lastTs ? (ts - lastTs) / 1000 : 0.016);
    lastTs = ts;
    if (state === 'playing' && moving) {
      var m = MODES[mode];
      var speed = Math.min(m.cap, m.speed + tower.length * m.inc);
      pos += dir * speed * dt;
      if (pos > RANGE) { pos = RANGE; dir = -1; }
      if (pos < -RANGE) { pos = -RANGE; dir = 1; }
      applyPos();
    }
    if (state !== 'paused') {
      cam += (camTarget - cam) * Math.min(1, dt * 5);
      if (flash > 0) flash -= dt;
      falling = falling.filter(function (f) { return f.alpha > 0; });
      falling.forEach(function (f) {
        f.vy += 900 * dt;
        f.level -= (f.vy * dt) / BH;
        f.rot += f.vr * dt;
        if (f.vy > 260) f.alpha -= dt * 1.4;
      });
      particles = particles.filter(function (p) { return p.life > 0; });
      particles.forEach(function (p) {
        p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 320 * dt; p.life -= dt * 1.1;
      });
      if (bannerTimer > 0) {
        bannerTimer -= dt;
        if (bannerTimer <= 0) $('banner').classList.add('hidden');
      }
      if (state === 'over' && overTimer > 0) {
        overTimer -= dt;
        if (overTimer <= 0) showOver();
      }
    }
    if (state !== 'start') draw();
  }

  /* ---------- input ---------- */
  $('play').addEventListener('pointerdown', function (e) {
    if (e.target.closest('button')) return;
    e.preventDefault(); drop();
  });
  $('btn-drop').addEventListener('click', function () { drop(); this.blur(); });
  $('btn-pause').addEventListener('click', function () { pause(state === 'playing'); this.blur(); });
  function setSound() {
    $('btn-sound').setAttribute('aria-pressed', muted ? 'false' : 'true');
    $('btn-sound').setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    $('btn-sound').style.opacity = muted ? '0.45' : '1';
  }
  $('btn-sound').addEventListener('click', function () {
    muted = !muted;
    localStorage.setItem('tower-blocks:muted', muted ? '1' : '0');
    setSound(); this.blur();
  });
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space' || e.code === 'Enter') {
      if (state === 'playing') { e.preventDefault(); if (!e.repeat) drop(); }
    } else if (e.code === 'Escape' && fsElement()) {
      return; /* Esc leaves fullscreen, no pause */
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (state === 'playing') pause(true);
      else if (state === 'paused') pause(false);
    } else if (e.code === 'KeyM') {
      muted = !muted;
      localStorage.setItem('tower-blocks:muted', muted ? '1' : '0');
      setSound();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') pause(true);
  });

  /* ---------- start screen ---------- */
  function syncSeg() {
    var btns = document.querySelectorAll('[data-mode]');
    btns.forEach(function (b) {
      var on = b.getAttribute('data-mode') === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    best = loadBest();
    $('record').textContent = best.height > 0
      ? 'Best in ' + MODES[mode].label + ': ' + best.height + ' floors · ' + best.score + ' points'
      : 'No tower yet in ' + MODES[mode].label + ' mode — stack your first one!';
  }
  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () {
      mode = b.getAttribute('data-mode');
      localStorage.setItem('tower-blocks:mode', mode);
      syncSeg();
    });
  });
  $('btn-play').addEventListener('click', function () { newGame(mode); });
  $('ov-main').addEventListener('click', function () {
    if (state === 'paused') pause(false);
    else newGame(mode);
  });
  $('ov-menu').addEventListener('click', function () {
    state = 'start';
    $('overlay').classList.add('hidden');
    $('play').classList.add('hidden');
    $('btn-pause').classList.add('hidden');
    $('start').classList.remove('hidden');
    syncSeg();
  });

  /* screenshot / test hook: a handsome tower mid-game */
  function arrange(m) {
    newGame(m && MODES[m] ? m : mode);
    var sizes = [3, 2.85, 2.7, 2.7, 2.45, 2.3, 2.3, 2.05, 1.9, 1.9, 1.7];
    tower = [{ cx: 0, cz: 0, w: 3, d: 3, level: 0 }];
    var cx = 0, cz = 0, w = 3, d = 3;
    for (var i = 1; i < sizes.length; i++) {
      if (i % 2) { cx += (w - sizes[i]) / 2 * (i % 4 === 1 ? 1 : -1); w = sizes[i]; }
      else { cz += (d - sizes[i]) / 2 * (i % 4 === 2 ? 1 : -1); d = sizes[i]; }
      tower.push({ cx: cx, cz: cz, w: w, d: d, level: i });
    }
    score = 340; perfects = 4; streak = 2;
    spawn();
    pos = 1.15; dir = -1; applyPos();
    cam = camTarget;
    hud(); draw();
  }

  /* fullscreen: red button inside the game, menu included.
     iPhone Safari has no element fullscreen: the button stays hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', function () { syncFs(); resize(); });
  document.addEventListener('webkitfullscreenchange', function () { syncFs(); resize(); });
  btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
      btnFs.blur();
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  window.addEventListener('resize', resize);

  resize();
  syncSeg(); setSound();
  requestAnimationFrame(frame);

  window.TowerBlocks = {
    arrange: arrange,
    drop: drop,
    newGame: newGame,
    setPos: function (v) { pos = v; applyPos(); draw(); },
    state: function () {
      return { state: state, mode: mode, height: tower.length - 1, score: score,
        streak: streak, perfects: perfects, netUsed: netUsed,
        topW: tower.length ? tower[tower.length - 1].w : 0,
        topD: tower.length ? tower[tower.length - 1].d : 0,
        axis: moving ? moving.axis : null, pos: pos };
    }
  };
})();
