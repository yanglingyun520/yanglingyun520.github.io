// ============================================================
// love-fx.js — 《玻璃》配乐联动 + 玻璃动效音 + 小巧灵动指尖弹字 + 点开即看的粉色情书
// （已按要求取消比心动作与大爱心秀，情书只由页面上的告白小卡点开）
// ============================================================

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const expRoot = $("experience");
  const letterModal = $("love-letter-modal");
  const letterClose = $("love-letter-close");
  const letterDone = $("love-letter-done");
  const noteEntry = $("love-note-entry");

  const V = "20261225i";
  const SFX_URLS = {
    tap: "./audio/glass-tap.mp3?v=" + V,
    chime: "./audio/glass-chime.mp3?v=" + V,
    wind: "./audio/glass-windchime.mp3?v=" + V,
    sparkle: "./audio/glass-sparkle.mp3?v=" + V,
  };

  // ---------------- 1. 音乐状态对接（统一用 index.html 内嵌的 #glass-bgm 与 __glassMusic） ----------------
  function getMusic() {
    return window.__glassMusic || null;
  }
  function playBgmNow() {
    const m = getMusic();
    if (m) return m.playNow();
    const a = $("glass-bgm");
    if (a) {
      a.muted = false;
      a.volume = 0.85;
      a.loop = true;
      try { const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
    }
    return false;
  }
  function toggleMusic() {
    const m = getMusic();
    if (m) { m.toggle(); return; }
    playBgmNow();
  }

  // ---------------- 2. 玻璃动效音（HTMLAudio 池：不受 iPhone 静音键屏蔽，无需 AudioContext） ----------------
  // 注意：初始只预载 18KB 的 glass-tap，其余三个音效等进场后再延迟加载，绝不跟歌曲抢带宽
  const sfxPool = {};
  const sfxCursor = {};
  let sfxSecondaryLoaded = false;
  let sfxPlayCount = 0;
  let lastSfxChannel = "none";
  const PENTA = [0.89, 1.0, 1.122, 1.26, 1.335, 1.5, 1.682, 2.0];
  let tapNoteIdx = 2;

  function makePoolItem(key) {
    const a = new Audio();
    a.preload = "auto";
    a.src = SFX_URLS[key];
    try { a.preservesPitch = false; a.webkitPreservesPitch = false; a.mozPreservesPitch = false; } catch (e) {}
    return a;
  }

  function ensureSfxPool(keys, perKey) {
    (keys || Object.keys(SFX_URLS)).forEach((key) => {
      if (!sfxPool[key]) {
        sfxPool[key] = [];
        sfxCursor[key] = 0;
      }
      const target = perKey || 3;
      while (sfxPool[key].length < target) sfxPool[key].push(makePoolItem(key));
    });
  }

  // 开场只拉 1 个最小的 glass-tap（18KB），只开 1 个连接不抢歌曲带宽
  ensureSfxPool(["tap"], 1);

  function loadSecondarySfx() {
    if (sfxSecondaryLoaded) return;
    sfxSecondaryLoaded = true;
    ensureSfxPool(["tap", "chime", "wind", "sparkle"], 3);
  }

  function playSfx(key, rate, vol, delay) {
    const exec = () => {
      let pool = sfxPool[key];
      if (!pool) {
        ensureSfxPool([key], 3);
        pool = sfxPool[key];
      }
      if (!pool || !pool.length) return;
      try {
        let a = null;
        // 优先找空闲的；都在响就轮替一个
        for (let i = 0; i < pool.length; i++) {
          if (pool[i].paused || pool[i].ended) { a = pool[i]; break; }
        }
        if (!a) {
          sfxCursor[key] = ((sfxCursor[key] || 0) + 1) % pool.length;
          a = pool[sfxCursor[key]];
        }
        try { a.pause(); } catch (e) {}
        try { a.currentTime = 0; } catch (e) {}
        try { a.preservesPitch = false; a.webkitPreservesPitch = false; a.mozPreservesPitch = false; } catch (e) {}
        a.playbackRate = rate || 1;
        a.muted = false;
        a.volume = Math.max(0, Math.min(1, vol));
        const p = a.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
        lastSfxChannel = "htmlaudio";
        sfxPlayCount++;
      } catch (e) {}
    };
    if (delay > 0.01) setTimeout(exec, Math.round(delay * 1000));
    else exec();
  }

  function playTapGlass() {
    const step = [-2, -1, 1, 1, 2][Math.floor(Math.random() * 5)];
    tapNoteIdx = Math.max(0, Math.min(PENTA.length - 1, tapNoteIdx + step));
    const r = PENTA[tapNoteIdx];
    playSfx("tap", r, 0.58);
    playSfx("chime", r * 1.5, 0.14, 0.012);
  }

  function playLetterOpenSound() {
    playSfx("wind", 1.1, 0.34);
    const notes = [1.0, 1.25, 1.5, 2.0];
    notes.forEach((r, i) => playSfx("chime", r, 0.2, 0.06 + i * 0.085));
    playSfx("sparkle", 1.15, 0.26, 0.34);
  }

  // ---------------- 3. 全屏特效 Canvas ----------------
  const canvas = $("love-fx-canvas");
  const ctx = canvas ? canvas.getContext("2d") : null;
  let W = window.innerWidth, H = window.innerHeight, DPR = 1;

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    if (!canvas || !ctx) return;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  resize();
  window.addEventListener("resize", resize);

  function rand(min, max) { return min + Math.random() * (max - min); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  // 果冻弹簧曲线：从 0 弹出到约 1.15 倍再轻轻回弹到 1（每个字独立有生气）
  function springPop(t) {
    if (t <= 0) return 0.001;
    if (t >= 1.2) return 1;
    return 1 - Math.exp(-10.5 * t) * Math.cos(16.5 * t);
  }

  function traceHeartPath(c, x, y, s, rot) {
    c.save();
    c.translate(x, y);
    if (rot) c.rotate(rot);
    const k = s / 16;
    c.scale(k, k);
    c.beginPath();
    c.moveTo(0, 12);
    c.bezierCurveTo(-18, -1, -16, -14, -7.5, -14);
    c.bezierCurveTo(-3, -14, -0.8, -10.5, 0, -7.5);
    c.bezierCurveTo(0.8, -10.5, 3, -14, 7.5, -14);
    c.bezierCurveTo(16, -14, 18, -1, 0, 12);
    c.closePath();
    c.restore();
  }

  function drawHeartSolid(c, x, y, s, rot, color) {
    traceHeartPath(c, x, y, s, rot);
    c.fillStyle = color;
    c.fill();
  }

  function drawSparkle(c, x, y, r, rot, color, alpha) {
    c.save();
    c.translate(x, y);
    c.rotate(rot || 0);
    c.globalAlpha *= (alpha == null ? 1 : alpha);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, -r);
    c.quadraticCurveTo(r * 0.2, -r * 0.2, r, 0);
    c.quadraticCurveTo(r * 0.2, r * 0.2, 0, r);
    c.quadraticCurveTo(-r * 0.2, r * 0.2, -r, 0);
    c.quadraticCurveTo(-r * 0.2, -r * 0.2, 0, -r);
    c.closePath();
    c.fill();
    c.restore();
  }

  // ---------------- 4. 小巧灵动的指尖弹字：彩虹糖逐字配色 + 果冻弹跳 + 波浪扭动 + 迷你爱心 ----------------
  // 每组 5 个颜色给「小 咩 我 爱 你」逐字分配，所以一串字本身就是彩色渐变的，绝不单调
  const TAP_PALETTES = [
    { glow: "rgba(255,90,165,0.85)", heart: "#ff4d94", colors: [["#ff9ed0", "#ff2f82"], ["#dab0ff", "#9d4edd"], ["#ffc39a", "#ff744d"], ["#ff9ec2", "#f72565"], ["#ffe0a3", "#ff8a4c"]] },
    { glow: "rgba(120,160,255,0.85)", heart: "#ff5ca8", colors: [["#b8e6ff", "#45a3ff"], ["#e3b8ff", "#a45cff"], ["#ffc4de", "#ff5ca8"], ["#b8f7e4", "#2bd4ad"], ["#ffb3cc", "#ff478f"]] },
    { glow: "rgba(255,130,100,0.85)", heart: "#ff6b6b", colors: [["#ffd3a8", "#ff8a3d"], ["#ffb3cf", "#ff4f91"], ["#ffa3b8", "#e8295f"], ["#e3b8ff", "#a855f7"], ["#ffe6b8", "#ff6b6b"]] },
    { glow: "rgba(180,105,255,0.85)", heart: "#c06bff", colors: [["#e8cfff", "#a259ff"], ["#ffc4e4", "#ff4da6"], ["#bedeff", "#5b9dff"], ["#ffabd0", "#ff2e6c"], ["#ffe3ad", "#ff8c69"]] },
    { glow: "rgba(70,220,185,0.8)", heart: "#2bd4ad", colors: [["#c6f9e9", "#2bd4a8"], ["#ffc4dc", "#ff569e"], ["#c8e8ff", "#5aaeff"], ["#ffb3c2", "#ff3b6b"], ["#e4c6ff", "#9b5de5"]] },
    { glow: "rgba(255,80,160,0.88)", heart: "#ff3399", colors: [["#ffb8de", "#ff2e93"], ["#ffc4b0", "#ff6b4a"], ["#f2bdff", "#c44dff"], ["#ffa6c2", "#f43f5e"], ["#ffe0b5", "#ff9457"]] },
    { glow: "rgba(255,175,90,0.8)", heart: "#ff4d88", colors: [["#fff1bd", "#ffb347"], ["#ffb8d0", "#ff3d7f"], ["#ffd6e8", "#ff6aa8"], ["#e6ccff", "#a865ff"], ["#ffd0b8", "#ff7557"]] },
  ];

  const texts = [];
  const tapHearts = [];
  const particles = [];
  const rings = [];
  const HEART_PALETTES = [
    { top: "#ffe3ef", mid: "#ff6cae", bot: "#ee2f82", glow: "rgba(255,92,166,0.95)" },
    { top: "#ffeaf4", mid: "#ff87b8", bot: "#f43f8e", glow: "rgba(255,130,185,0.95)" },
    { top: "#ffe4e0", mid: "#ff7a8c", bot: "#f03268", glow: "rgba(255,110,140,0.95)" },
    { top: "#f8e6ff", mid: "#e08cff", bot: "#b84dff", glow: "rgba(210,120,255,0.9)" },
    { top: "#fff0dc", mid: "#ffa36b", bot: "#ff5470", glow: "rgba(255,145,110,0.95)" },
  ];
  const recentTexts = [];
  let totalTapSpawns = 0;
  let heartFeedbackCount = 0;
  let lastPaletteIdx = -1;
  let lastAngleSign = 0;

  function spawnTapHeartAccent(x, y, r, pal) {
    const now = performance.now();
    // 指尖细涟漪（小巧、淡、快速散开）
    rings.push({ x, y: y + 6, bornAt: now, life: 0.46, r0: 6, rMax: r * 1.85, color: "rgba(255,178,214," });
    // 5 颗极细四角星芒从爱心外圈闪出（绝不挡树、绝不喧宾夺主）
    const sCols = ["#fff8fc", "#ffe5a8", "#ffd3e8"];
    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI * 0.5 + (i - 2) * 0.62 + rand(-0.12, 0.12);
      const dist = r * rand(1.05, 1.32);
      const ox = x + Math.cos(ang) * dist;
      const oy = y + Math.sin(ang) * dist * 0.85;
      const sp = rand(24, 54);
      particles.push({
        kind: "spark", ox, oy,
        vx0: Math.cos(ang) * sp, vy0: Math.sin(ang) * sp - 12,
        k: 2.8, grav: 36,
        size: rand(2.4, 3.8),
        rot0: rand(0, 3.14), vr: rand(-2.5, 2.5),
        bornAt: now + rand(20, 110), life: rand(0.7, 1.05),
        color: sCols[i % sCols.length], type: "sparkle",
      });
    }
    // 左右各 1 颗超小碎心（5~7px）轻轻陪衬飘出
    for (let i = 0; i < 2; i++) {
      const left = i === 0;
      const ox = x + (left ? -1 : 1) * r * rand(1.1, 1.4);
      const oy = y + rand(-4, 8);
      particles.push({
        kind: "spark", ox, oy,
        vx0: (left ? -1 : 1) * rand(20, 42), vy0: rand(-46, -24),
        k: 2.5, grav: 24,
        size: rand(3.0, 4.0),
        rot0: left ? -0.3 : 0.3, vr: left ? -1.4 : 1.4,
        bornAt: now + rand(60, 150), life: rand(0.95, 1.3),
        color: i === 0 ? "#ffb8d8" : "#ff8cc0", type: "heart",
      });
    }
  }

  function spawnTapLove(x, y) {
    if (!ctx || isOverlayBusy()) return false;
    // 每次只出一颗精致小爱心：不弹任何文字，尺寸小巧不挡圣诞树
    let palIdx = Math.floor(Math.random() * HEART_PALETTES.length);
    if (palIdx === lastPaletteIdx) palIdx = (palIdx + 1 + Math.floor(Math.random() * (HEART_PALETTES.length - 1))) % HEART_PALETTES.length;
    lastPaletteIdx = palIdx;
    const pal = HEART_PALETTES[palIdx];

    let baseAngle;
    if (lastAngleSign === 0) baseAngle = rand(-0.22, 0.22);
    else if (lastAngleSign > 0) baseAngle = rand(-0.28, -0.09);
    else baseAngle = rand(0.09, 0.28);
    lastAngleSign = baseAngle >= 0 ? 1 : -1;

    // r 是半宽：实际宽约 2r（38~49px）、高约 1.82r（35~45px），小巧可爱
    const r = W < 640 ? rand(19, 22.5) : rand(21, 24.5);
    const now = performance.now();
    const item = {
      x, y: y - 12, r,
      rot: baseAngle,
      pal, bornAt: now,
      life: rand(1.75, 2.05),
    };
    tapHearts.push(item);
    if (tapHearts.length > 5) tapHearts.shift(); // 同时最多 5 颗，连点也不糊住圣诞树

    totalTapSpawns++;
    recentTexts.push({
      type: "tapHeart", x: Math.round(x), y: Math.round(y),
      angleDeg: Math.round((baseAngle * 180) / Math.PI * 10) / 10,
      paletteIndex: palIdx,
      widthPx: Math.round(2 * r), heightPx: Math.round(1.82 * r),
    });
    if (recentTexts.length > 40) recentTexts.shift();

    spawnTapHeartAccent(x, y - 12, r, pal);
    playTapGlass();
    wakeLoop();
    return true;
  }

  // 修长饱满的圆润爱心路径：半宽 r，总宽约 2r、高约 1.82r，比例优雅
  function tracePrettyHeart(c, x, y, r, rot) {
    c.save();
    c.translate(x, y);
    if (rot) c.rotate(rot);
    c.beginPath();
    c.moveTo(0, 0.88 * r);
    c.bezierCurveTo(-0.18 * r, 0.58 * r, -1.0 * r, 0.16 * r, -1.0 * r, -0.32 * r);
    c.bezierCurveTo(-1.0 * r, -0.78 * r, -0.52 * r, -1.02 * r, -0.2 * r, -0.82 * r);
    c.bezierCurveTo(-0.08 * r, -0.74 * r, -0.02 * r, -0.62 * r, 0, -0.56 * r);
    c.bezierCurveTo(0.02 * r, -0.62 * r, 0.08 * r, -0.74 * r, 0.2 * r, -0.82 * r);
    c.bezierCurveTo(0.52 * r, -1.02 * r, 1.0 * r, -0.78 * r, 1.0 * r, -0.32 * r);
    c.bezierCurveTo(1.0 * r, 0.16 * r, 0.18 * r, 0.58 * r, 0, 0.88 * r);
    c.closePath();
    c.restore();
  }

  function drawTapHeart(h, overrideAge) {
    const age = overrideAge != null ? overrideAge : (performance.now() - h.bornAt) / 1000;
    if (age > h.life) return false;
    if (age < 0) return true;

    const t = age / h.life;
    const pop = springPop(age);
    const beat = 1 + 0.055 * Math.pow(Math.max(0, Math.sin(Math.max(0, age - 0.18) * 9)), 6);
    const fadePhase = t > 0.62 ? (t - 0.62) / 0.38 : 0;
    const fadeScale = 1 - 0.32 * Math.pow(fadePhase, 1.3);
    const sc = Math.max(0.001, pop * beat * fadeScale);
    let alpha = clamp(age / 0.05, 0, 1);
    if (fadePhase > 0) alpha *= clamp(1 - fadePhase, 0, 1);
    if (alpha <= 0.01) return true;

    const gy = h.y - easeOutCubic(clamp(t, 0, 1)) * 17;
    const gx = h.x + Math.sin(age * 4.5) * 2.4;
    const rot = h.rot + Math.sin(age * 3.6) * 0.045;
    const r = h.r;
    const pal = h.pal;

    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(rot);
    ctx.scale(sc, sc);
    ctx.globalAlpha = alpha;

    // 1. 背后柔柔的粉光晕（径向渐变，无硬边）
    const halo = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.65);
    halo.addColorStop(0, "rgba(255,120,180,0.34)");
    halo.addColorStop(0.6, "rgba(255,110,175,0.14)");
    halo.addColorStop(1, "rgba(255,110,175,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.65, 0, Math.PI * 2);
    ctx.fill();

    // 2. 糖果渐变本体 + 柔光外发光
    tracePrettyHeart(ctx, 0, 0, r, 0);
    ctx.shadowColor = pal.glow;
    ctx.shadowBlur = 15;
    const grad = ctx.createLinearGradient(-r * 0.55, -r * 0.95, r * 0.45, r * 0.9);
    grad.addColorStop(0, pal.top);
    grad.addColorStop(0.32, pal.mid);
    grad.addColorStop(1, pal.bot);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowBlur = 0;

    // 3. 高光与反光（裁剪在爱心内部，绝不溢出去）
    ctx.save();
    ctx.clip();
    // 左上圆瓣玻璃月牙高光
    ctx.save();
    ctx.translate(-0.44 * r, -0.46 * r);
    ctx.rotate(-0.58);
    ctx.fillStyle = "rgba(255,255,255,0.62)";
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.27, r * 0.115, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // 左中一颗小圆亮点
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.beginPath();
    ctx.arc(-0.63 * r, -0.16 * r, r * 0.055, 0, Math.PI * 2);
    ctx.fill();
    // 右上圆瓣一点柔高光
    ctx.fillStyle = "rgba(255,255,255,0.42)";
    ctx.beginPath();
    ctx.ellipse(0.46 * r, -0.5 * r, r * 0.13, r * 0.07, 0.5, 0, Math.PI * 2);
    ctx.fill();
    // 底部尖角内侧一点暖粉内反光
    const inner = ctx.createRadialGradient(0, r * 0.42, 0, 0, r * 0.42, r * 0.52);
    inner.addColorStop(0, "rgba(255,210,230,0.32)");
    inner.addColorStop(1, "rgba(255,210,230,0)");
    ctx.fillStyle = inner;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
    ctx.restore();

    // 4. 奶油亮粉细描边，轮廓干净清透
    tracePrettyHeart(ctx, 0, 0, r, 0);
    ctx.lineWidth = 1.15;
    ctx.strokeStyle = "rgba(255,248,252,0.95)";
    ctx.stroke();

    // 5. 右上角一闪一闪的小星芒点缀
    const tw = 0.55 + 0.45 * Math.sin(age * 14);
    drawSparkle(ctx, 0.58 * r, -0.62 * r, r * 0.22 * tw, age * 1.6, "#ffffff", 0.92);

    ctx.restore();
    return true;
  }

  function drawTextGroup(g) {
    const age = (performance.now() - g.bornAt) / 1000;
    if (age > g.life) return false;

    const t = age / g.life;
    const rise = easeOutCubic(clamp(t, 0, 1));
    const gx = g.x + Math.sin(age * 3.1) * 4;
    const gy = g.y - 26 * rise;
    const angle = g.baseAngle + Math.sin(age * 4.2) * 0.035;

    let alpha = clamp(age / 0.05, 0, 1);
    if (t > 0.56) alpha *= clamp(1 - (t - 0.56) / 0.44, 0, 1);
    const groupScale = 0.9 + 0.1 * clamp(alpha * 1.2, 0, 1);

    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(angle);
    ctx.scale(groupScale, groupScale);
    ctx.globalAlpha = alpha;

    ctx.font = `700 ${g.size}px "PingFang SC","Hiragino Sans GB","Yuanti SC","YouYuan","Microsoft YaHei","Noto Sans SC",sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";

    for (let i = 0; i < g.glyphs.length; i++) {
      const gl = g.glyphs[i];
      const la = age - gl.delay;
      if (la < 0) continue;
      const sc = springPop(la);
      const lift = (1 - clamp(la / 0.22, 0, 1)) * 10;
      const danceY = Math.sin(age * 9.5 + i * 1.05) * g.size * 0.14;
      const wiggleRot = gl.rot0 + Math.sin(age * 8 + i * 1.3) * 0.085;

      ctx.save();
      ctx.translate(gl.dx, gl.baseDy + danceY + lift);
      ctx.rotate(wiggleRot);
      ctx.scale(sc, sc);

      // 糖果外发光 + 奶油白圆润描边
      ctx.shadowColor = g.pal.glow;
      ctx.shadowBlur = 11;
      ctx.lineWidth = Math.max(2.2, g.size * 0.23);
      ctx.strokeStyle = "rgba(255,250,253,0.97)";
      ctx.strokeText(gl.ch, 0, 0);
      ctx.shadowBlur = 0;

      // 每个字自己的鲜亮糖果色渐变（带轻微流光偏移）
      const flow = Math.sin(age * 5 + i) * g.size * 0.08;
      const grad = ctx.createLinearGradient(0, -g.size * 0.52 + flow, 0, g.size * 0.52 + flow);
      grad.addColorStop(0, gl.top);
      grad.addColorStop(1, gl.bot);
      ctx.fillStyle = grad;
      ctx.fillText(gl.ch, 0, 0);
      ctx.restore();
    }

    // 末尾小爱心（小巧、轻轻跳动、左右微晃）
    const hLa = age - g.heartDelay;
    if (hLa >= 0) {
      const hPop = springPop(hLa);
      const beat = 1 + 0.1 * Math.pow(Math.max(0, Math.sin(hLa * 8)), 4);
      const hs = g.heartSizeParam * hPop * beat;
      const hRot = 0.14 + Math.sin(hLa * 6) * 0.14;
      const hy = Math.sin(age * 9.5 + 5 * 1.05) * g.size * 0.1 - g.size * 0.02;
      ctx.save();
      ctx.shadowColor = g.pal.glow;
      ctx.shadowBlur = 9;
      traceHeartPath(ctx, g.heartDx, hy, hs, hRot);
      const hg = ctx.createLinearGradient(g.heartDx, hy - hs * 0.7, g.heartDx, hy + hs * 0.7);
      hg.addColorStop(0, "#ffe6f0");
      hg.addColorStop(0.38, g.pal.heart);
      hg.addColorStop(1, "#ff2e7e");
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = "rgba(255,248,252,0.96)";
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
    return true;
  }

  function drawParticleAnalytic(p) {
    const now = performance.now();
    const t = (now - p.bornAt) / 1000;
    if (t < 0) return true;
    const life = p.life || 1;
    if (t > life) return false;

    const k = p.k || 2.5, g = p.grav || 80;
    const damp = (1 - Math.exp(-k * t)) / k;
    const x = (p.ox || 0) + (p.vx0 || 0) * damp;
    const y = (p.oy || 0) + (g / k) * t + ((p.vy0 || 0) - g / k) * damp;
    const rot = (p.rot0 || 0) + (p.vr || 0) * Math.min(t, 1.5);
    const alpha = clamp(t / 0.07, 0, 1) * clamp((life - t) / 0.42, 0, 1);
    if (alpha <= 0.01) return true;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (p.type === "sparkle") {
      const tw = 0.65 + 0.35 * Math.sin(t * 22 + (p.rot0 || 0));
      drawSparkle(ctx, x, y, p.size * tw, rot, p.color, 1);
    } else {
      drawHeartSolid(ctx, x, y, p.size, rot, p.color);
    }
    ctx.restore();
    return true;
  }

  function updateRings() {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      const age = (performance.now() - r.bornAt) / 1000;
      const t = age / r.life;
      if (t >= 1) { rings.splice(i, 1); continue; }
      if (t < 0) continue;
      const rad = r.r0 + easeOutCubic(t) * (r.rMax || 40);
      ctx.save();
      ctx.strokeStyle = `${r.color}${(0.42 * (1 - t)).toFixed(3)})`;
      ctx.lineWidth = 1.4 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawSceneFrame() {
    if (!ctx) return;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.clearRect(0, 0, W, H);

    // 大图/情书等弹层打开时绝不在上面乱画
    if (isOverlayBusy()) {
      texts.length = 0;
      tapHearts.length = 0;
      particles.length = 0;
      rings.length = 0;
      return;
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      let keep = false;
      try { keep = drawParticleAnalytic(particles[i]); } catch (e) { keep = false; }
      if (!keep) particles.splice(i, 1);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
    }

    try { updateRings(); } catch (e) {}
    ctx.globalAlpha = 1;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    // 弹字永远在最上层，清晰无遮挡
    for (let i = texts.length - 1; i >= 0; i--) {
      let keep = false;
      try { keep = drawTextGroup(texts[i]); } catch (e) { window.__fxLastError = String(e && e.stack || e); }
      if (!keep) texts.splice(i, 1);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }

    // 指尖小爱心画在最上层
    for (let i = tapHearts.length - 1; i >= 0; i--) {
      let keep = false;
      try { keep = drawTapHeart(tapHearts[i]); } catch (e) { window.__fxLastError = String(e && e.stack || e); }
      if (!keep) tapHearts.splice(i, 1);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
  }

  // ---------------- 5. 主循环（空闲自动休眠省电） ----------------
  let rafId = null;
  function frame() {
    rafId = null;
    if (!ctx) return;
    drawSceneFrame();
    try { window.__fxFrameCount = (window.__fxFrameCount || 0) + 1; } catch (e) {}
    if (texts.length || tapHearts.length || particles.length || rings.length) {
      rafId = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, W, H);
    }
  }

  function wakeLoop() {
    if (!ctx || rafId != null) return;
    rafId = requestAnimationFrame(frame);
  }

  // ---------------- 5.5 温柔比心反馈：一小簇精致迷你粉心绕树飘升 + 轻脆水晶音（绝不铺大爱心墙） ----------------
  function playHeartFeedback(customX, customY) {
    if (!ctx || isOverlayBusy()) return false;
    const now = performance.now();
    const cx = Number.isFinite(customX) ? customX : W * 0.5;
    const cy = Number.isFinite(customY) ? customY : H * 0.44;
    const isMob = W < 640;
    const rx = isMob ? Math.min(W * 0.34, 125) : Math.min(W * 0.22, 175);
    const ry = isMob ? 105 : 135;
    const cols = ["#ff5ea2", "#ff86bb", "#ffb3d4", "#ff3d8b", "#ffd0e5", "#f7a8ff"];
    // 外圈散布 20 颗小巧粉心（实际心高约 8~13px），向外上方柔柔飘升
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + rand(-0.12, 0.12);
      const ox = cx + Math.cos(ang) * rx * rand(0.75, 1.12);
      const oy = cy + Math.sin(ang) * ry * rand(0.7, 1.1);
      const outSp = rand(18, 52);
      particles.push({
        kind: "spark",
        ox, oy,
        vx0: Math.cos(ang) * outSp,
        vy0: rand(-105, -58) + Math.sin(ang) * 12,
        k: 1.5, grav: 20,
        size: rand(4.2, 7.0),
        rot0: rand(-0.35, 0.35), vr: rand(-0.9, 0.9),
        bornAt: now + rand(0, 340),
        life: rand(1.8, 2.7),
        color: cols[i % cols.length], type: "heart",
      });
    }
    // 配 16 颗细碎星芒
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2 + rand(-0.2, 0.2);
      particles.push({
        kind: "spark",
        ox: cx + Math.cos(ang) * rx * 0.9,
        oy: cy + Math.sin(ang) * ry * 0.9,
        vx0: Math.cos(ang) * rand(20, 60), vy0: rand(-80, -30),
        k: 2.0, grav: 30,
        size: rand(2.4, 4.2),
        rot0: rand(0, 3.14), vr: rand(-3, 3),
        bornAt: now + rand(0, 300), life: rand(1.0, 1.6),
        color: i % 2 ? "#fff3fa" : "#ffe2a8", type: "sparkle",
      });
    }
    // 轻脆水晶音
    playSfx("chime", 1.5, 0.15, 0);
    playSfx("chime", 1.887, 0.13, 0.085);
    playSfx("sparkle", 1.25, 0.2, 0.16);
    heartFeedbackCount++;
    wakeLoop();
    return true;
  }

  // ---------------- 6. 粉色情书：只由告白小卡点开，秒开、不放大爱心秀、树保持亮着 ----------------
  function openLetter() {
    if (!letterModal) return;
    texts.length = 0;
    tapHearts.length = 0;
    particles.length = 0;
    rings.length = 0;
    if (ctx) ctx.clearRect(0, 0, W, H);
    letterModal.classList.add("is-open");
    letterModal.setAttribute("aria-hidden", "false");
    if (getMusic()) getMusic().syncUI && getMusic().syncUI();
    playLetterOpenSound();
  }

  function closeLetter() {
    if (!letterModal) return;
    letterModal.classList.remove("is-open");
    letterModal.setAttribute("aria-hidden", "true");
    playSfx("chime", 1.3, 0.12);
  }

  if (noteEntry) {
    noteEntry.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openLetter();
    });
  }
  if (letterClose) {
    letterClose.addEventListener("click", (e) => {
      e.stopPropagation();
      closeLetter();
    });
  }
  if (letterDone) {
    letterDone.addEventListener("click", (e) => {
      e.stopPropagation();
      closeLetter();
    });
  }
  if (letterModal) {
    letterModal.addEventListener("click", (e) => {
      if (e.target === letterModal) closeLetter();
    });
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && letterModal && letterModal.classList.contains("is-open")) {
      closeLetter();
    }
  });

  // ---------------- 7. 点屏幕触发（pointerup 同步出字+响玻璃声；click 兜底并去重） ----------------
  function isEntered() {
    return !!(expRoot && expRoot.classList.contains("is-entered"));
  }

  function isViewerOpen() {
    const v = $("photo-viewer");
    return !!(v && (v.classList.contains("is-open") || document.documentElement.classList.contains("viewer-open")));
  }

  function isOverlayBusy() {
    if (letterModal && letterModal.classList.contains("is-open")) return true;
    if (isViewerOpen()) return true;
    const memPanel = $("memory-panel");
    if (memPanel && (memPanel.classList.contains("is-open") || memPanel.classList.contains("open"))) return true;
    const dedEditor = $("dedication-editor") || document.querySelector(".dedication-editor");
    if (dedEditor && (dedEditor.classList.contains("is-open") || dedEditor.classList.contains("is-visible"))) return true;
    return false;
  }

  function isExcludedTarget(target) {
    if (!target || typeof target.closest !== "function") return false;
    return !!target.closest("button, a, input, textarea, select, label, .top-actions, #music-tap-hint, #love-note-entry, #blessing-card, #dedication, .love-letter-modal, .photo-viewer, .memory-panel, #memory-panel, .panel-scrim, #intro, .dedication-editor");
  }

  let lastSpawnAt = -9999;
  function trySpawnAt(x, y, fromEvent, target) {
    if (!isEntered() || isOverlayBusy()) return false;
    if (isExcludedTarget(target)) return false;
    const now = performance.now();
    if (now - lastSpawnAt < 360) return false; // pointerup + click 去重：一次轻点绝不出两次
    lastSpawnAt = now;
    spawnTapLove(x, y);
    return true;
  }

  let downX = 0, downY = 0, downT = 0, tracking = false;

  window.addEventListener("pointerdown", (e) => {
    downX = e.clientX; downY = e.clientY; downT = performance.now();
    tracking = true;
    if (getMusic() && getMusic().isOn() && getMusic().audio.paused) playBgmNow();
    // 首次按下后空闲时把其余小音效加载好（此时歌曲早已开始下载）
    if (!sfxSecondaryLoaded) setTimeout(loadSecondarySfx, 1200);
  }, true);

  window.addEventListener("pointercancel", () => { tracking = false; }, true);

  window.addEventListener("pointerup", (e) => {
    if (!tracking) return;
    tracking = false;
    if (e.button !== undefined && e.button !== 0 && e.pointerType !== "touch") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const x = e.clientX || downX, y = e.clientY || downY;
    const moved = Math.hypot(x - downX, y - downY);
    if (moved > 24) return; // 拖动转树不弹
    trySpawnAt(x, y, true, e.target);
  }, true);

  // 兜底 click：兼容没有 PointerEvent 的老浏览器或辅助点击
  window.addEventListener("click", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!isEntered() || isOverlayBusy()) return;
    const x = e.clientX || downX;
    const y = e.clientY || downY;
    if (downT && Math.hypot(x - downX, y - downY) > 24) return;
    if (performance.now() - lastSpawnAt < 380) return;
    // 给业务 click 60ms 时间：若点开大图则交给 drawSceneFrame 的 isOverlayBusy 立即清掉
    trySpawnAt(x, y, false, e.target);
  }, true);

  // 定时保底清理：任何弹层一打开立刻擦掉残留弹字
  setInterval(() => {
    if (isOverlayBusy() && (texts.length || tapHearts.length || particles.length || rings.length)) {
      texts.length = 0; tapHearts.length = 0; particles.length = 0; rings.length = 0;
      if (ctx) ctx.clearRect(0, 0, W, H);
    }
  }, 120);

  // ---------------- 8. 自检接口 ----------------
  window.__loveFx = {
    flush: () => { drawSceneFrame(); return texts.length; },
    renderPreview: (mode, ageSec = 0.45, points = []) => {
      const now = performance.now();
      texts.length = 0; tapHearts.length = 0; particles.length = 0; rings.length = 0;
      ctx.clearRect(0, 0, W, H);
      if (mode === "tap") {
        const pts = points.length ? points : [[W * 0.5, H * 0.45]];
        pts.forEach(([x, y], i) => {
          lastSpawnAt = -9999;
          const before = tapHearts.length;
          spawnTapLove(x, y);
          // 把生成的爱心平移到精确坐标并固定到指定时间点，方便预览真实形态
          for (let k = tapHearts.length; k > before; k--) {
            const h = tapHearts[k - 1];
            h.x = x; h.y = y - 12;
            h.bornAt = now - ageSec * 1000;
          }
        });
        for (const p of particles) p.bornAt = now - Math.min(ageSec * 0.45, 0.2) * 1000;
        for (const r of rings) r.bornAt = now - Math.min(ageSec * 0.45, 0.16) * 1000;
        // 手动按固定时间点渲染一遍（不走实时时钟，保证预览帧清晰停在盛开姿态）
        ctx.clearRect(0, 0, W, H);
        for (const r of rings) {
          const t = Math.min(1, Math.max(0, ageSec * 0.45 / r.life));
          const rad = r.r0 + easeOutCubic(t) * (r.rMax || 40);
          ctx.save();
          ctx.strokeStyle = `${r.color}${(0.4 * (1 - t)).toFixed(3)})`;
          ctx.lineWidth = 1.3;
          ctx.beginPath(); ctx.arc(r.x, r.y, rad, 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
        for (const p of particles) {
          const t = Math.min(ageSec * 0.45, 0.35);
          if (t < 0 || t > p.life) continue;
          const damp = (1 - Math.exp(-p.k * t)) / p.k;
          const px = p.ox + p.vx0 * damp, py = p.oy + (p.grav / p.k) * t + (p.vy0 - p.grav / p.k) * damp;
          ctx.save(); ctx.globalAlpha = 0.85 * (1 - t / p.life);
          if (p.type === "sparkle") drawSparkle(ctx, px, py, p.size, p.rot0, p.color, 1);
          else drawHeartSolid(ctx, px, py, p.size, p.rot0, p.color);
          ctx.restore();
        }
        for (const h of tapHearts) drawTapHeart(h, ageSec);
        // 保留数组并让主循环从当前时间点继续播，方便截屏预览不会下一帧立刻清掉
        for (const p of particles) p.bornAt = now - Math.min(ageSec * 0.45, 0.2) * 1000;
        for (const r of rings) r.bornAt = now - Math.min(ageSec * 0.45, 0.16) * 1000;
        wakeLoop();
      }
      return { texts: texts.length, hearts: tapHearts.length, particles: particles.length, err: window.__fxLastError || null };
    },
    spawnTapLove: (x, y) => spawnTapLove(x, y),
    playHeartFeedback: (x, y) => playHeartFeedback(x, y),
    openLetter: () => openLetter(),
    closeLetter: () => closeLetter(),
    toggleMusic: () => toggleMusic(),
    getState: () => {
      const m = getMusic();
      const a = m ? m.audio : $("glass-bgm");
      return {
        musicOn: m ? m.isOn() : true,
        bgmPaused: a ? a.paused : true,
        bgmTime: a ? Math.round(a.currentTime * 100) / 100 : 0,
        bgmDuration: a ? (a.duration || 0) : 0,
        bgmVolume: a ? Math.round(a.volume * 100) / 100 : 0,
        bgmReadyState: a ? a.readyState : 0,
        bgmLoop: a ? a.loop : true,
        bgmSrc: a ? a.getAttribute("src") : null,
        sfxPoolKeys: Object.keys(sfxPool),
        sfxPlayCount,
        lastSfxChannel,
        activeTexts: texts.length,
        activeHearts: tapHearts.length,
        totalTapSpawns,
        recentTexts: recentTexts.slice(-8),
        heartShows: 0,
        heartFeedbacks: heartFeedbackCount,
        letterOpen: !!(letterModal && letterModal.classList.contains("is-open")),
        particles: particles.length,
        frameCount: window.__fxFrameCount || 0,
        lastError: window.__fxLastError || null,
      };
    },
  };
})();
