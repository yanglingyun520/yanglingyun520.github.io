// ============================================================
// love-fx.js — 《玻璃》循环配乐 + 玻璃动效音 + 指尖彩色弹字 + 比心大爱心秀与粉色情书
// ============================================================
import { gesture } from "./store.js";

(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const expRoot = $("experience");
  const letterModal = $("love-letter-modal");
  const letterClose = $("love-letter-close");
  const musicBtn = $("music-toggle");

  const BGM_URL = "./audio/glass-song.mp3";
  const SFX_URLS = {
    tap: "./audio/glass-tap.mp3",
    chime: "./audio/glass-chime.mp3",
    wind: "./audio/glass-windchime.mp3",
    sparkle: "./audio/glass-sparkle.mp3",
  };
  const BGM_TARGET_VOL = 0.55;

  // ---------------- 1. 《玻璃》歌曲循环播放 ----------------
  const bgm = new Audio();
  bgm.src = BGM_URL;
  bgm.loop = true;
  bgm.preload = "auto";
  bgm.volume = BGM_TARGET_VOL;

  let musicOn = true;
  let bgmStarted = false;
  let bgmPlayPending = false;

  function tryStartBgm() {
    if (!musicOn) return;
    if (!bgm.paused && bgmStarted) { bgm.volume = BGM_TARGET_VOL; updateMusicBtn(); return; }
    if (bgmPlayPending) return;
    bgmPlayPending = true;
    bgm.volume = BGM_TARGET_VOL;
    let p;
    try { p = bgm.play(); } catch (e) { bgmPlayPending = false; return; }
    if (p && typeof p.then === "function") {
      p.then(() => {
        bgmPlayPending = false;
        if (!musicOn) { bgm.pause(); updateMusicBtn(); return; }
        bgmStarted = true;
        bgm.volume = BGM_TARGET_VOL;
        updateMusicBtn();
      }).catch(() => {
        bgmPlayPending = false;
      });
    } else {
      bgmPlayPending = false;
      bgmStarted = true;
      bgm.volume = BGM_TARGET_VOL;
      updateMusicBtn();
    }
  }

  function stopBgm() {
    bgm.pause();
  }

  function updateMusicBtn() {
    if (!musicBtn) return;
    musicBtn.classList.toggle("is-playing", musicOn && bgmStarted && !bgm.paused);
    musicBtn.classList.toggle("is-muted", !musicOn);
    musicBtn.setAttribute("aria-pressed", musicOn ? "true" : "false");
    musicBtn.title = musicOn ? "音乐播放中：《玻璃》（点击暂停）" : "音乐已暂停（点击播放《玻璃》）";
  }

  function toggleMusic() {
    musicOn = !musicOn;
    if (musicOn) {
      tryStartBgm();
      playBuf("chime", 1.25, 0.16);
    } else {
      stopBgm();
    }
    updateMusicBtn();
  }
  if (musicBtn) musicBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleMusic();
  });
  bgm.addEventListener("play", updateMusicBtn);
  bgm.addEventListener("pause", updateMusicBtn);
  try { bgm.load(); } catch (e) {}

  // ---------------- 2. 动效音（双通道：Web Audio 优先 + HTMLAudio 池兜底，变调玻璃音阶） ----------------
  let sfxCtx = null;
  const sfxBuf = {};
  let sfxLoading = false;
  const sfxPool = {};
  const sfxPoolCursor = {};
  const sfxHtmlReady = {};
  let sfxPlayCount = 0;
  let lastSfxChannel = "none";
  const PENTA = [0.89, 1.0, 1.122, 1.26, 1.335, 1.5, 1.682, 2.0];
  let tapNoteIdx = 2;

  // 预建 HTMLAudio 池（只 preload，不自动播放，用户点屏幕/比心才发声）
  Object.entries(SFX_URLS).forEach(([key, url]) => {
    const arr = [];
    for (let i = 0; i < 3; i++) {
      const a = new Audio();
      a.preload = "auto";
      a.src = url;
      try { a.preservesPitch = false; a.webkitPreservesPitch = false; a.mozPreservesPitch = false; } catch (e) {}
      a.addEventListener("canplay", () => { sfxHtmlReady[key] = true; });
      a.addEventListener("loadeddata", () => { sfxHtmlReady[key] = true; });
      a.addEventListener("playing", () => { sfxHtmlReady[key] = true; });
      try { a.load(); } catch (e) {}
      arr.push(a);
    }
    sfxPool[key] = arr;
    sfxPoolCursor[key] = 0;
  });

  function ensureSfxCtx() {
    try {
      if (!sfxCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) sfxCtx = new AC();
      }
      if (sfxCtx && sfxCtx.state === "suspended") {
        const r = sfxCtx.resume();
        if (r && r.catch) r.catch(() => {});
      }
    } catch (e) {}
    return sfxCtx;
  }

  function decodeAudio(ctx, arrayBuffer) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      try {
        const r = ctx.decodeAudioData(arrayBuffer, (buf) => finish(buf), () => finish(null));
        if (r && typeof r.then === "function") r.then((b) => finish(b)).catch(() => finish(null));
        setTimeout(() => finish(null), 8000);
      } catch (e) { finish(null); }
    });
  }

  function loadSfxBuffers() {
    if (sfxLoading) return;
    const ctx = ensureSfxCtx();
    if (!ctx) return;
    sfxLoading = true;
    Promise.all(Object.entries(SFX_URLS).map(([key, url]) => {
      if (sfxBuf[key]) return Promise.resolve(true);
      return fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((ab) => decodeAudio(ctx, ab))
        .then((buf) => { if (buf) sfxBuf[key] = buf; return !!buf; })
        .catch(() => false);
    })).then(() => { sfxLoading = false; });
  }

  function playFromHtmlPool(key, rate, vol, delay) {
    const run = () => {
      const pool = sfxPool[key];
      if (!pool || !pool.length) return;
      try {
        let a = pool.find((x) => x.paused || x.ended);
        if (!a) {
          sfxPoolCursor[key] = ((sfxPoolCursor[key] || 0) + 1) % pool.length;
          a = pool[sfxPoolCursor[key]];
        }
        try { a.pause(); } catch (e) {}
        try { if (a.readyState >= 1) a.currentTime = 0; } catch (e) {}
        try { a.preservesPitch = false; a.webkitPreservesPitch = false; a.mozPreservesPitch = false; } catch (e) {}
        a.playbackRate = rate;
        a.volume = Math.max(0, Math.min(1, vol * 1.4));
        const p = a.play();
        if (p && typeof p.catch === "function") p.catch(() => {});
        lastSfxChannel = "htmlaudio";
        sfxPlayCount++;
      } catch (e) {}
    };
    if (delay > 0.01) setTimeout(run, Math.round(delay * 1000));
    else run();
  }

  function playBuf(key, rate = 1, vol = 0.2, delay = 0) {
    // 通道 A：Web Audio（仅当 running 且 buffer 已就绪，绝不与 HTMLAudio 叠播）
    if (sfxCtx && sfxCtx.state === "running" && sfxBuf[key]) {
      const exec = () => {
        try {
          if (!sfxCtx || sfxCtx.state !== "running" || !sfxBuf[key]) return false;
          const src = sfxCtx.createBufferSource();
          src.buffer = sfxBuf[key];
          src.playbackRate.value = rate;
          const g = sfxCtx.createGain();
          g.gain.value = vol;
          src.connect(g);
          g.connect(sfxCtx.destination);
          src.start(sfxCtx.currentTime);
          src.onended = () => { try { src.disconnect(); g.disconnect(); } catch (e) {} };
          lastSfxChannel = "webaudio";
          sfxPlayCount++;
          return true;
        } catch (e) { return false; }
      };
      if (delay > 0.01) {
        setTimeout(() => { if (!exec()) playFromHtmlPool(key, rate, vol, 0); }, Math.round(delay * 1000));
        return;
      }
      if (exec()) return;
    }
    // 通道 B：HTMLAudio 池（无需 AudioContext running，任何手机浏览器都能响）
    playFromHtmlPool(key, rate, vol, delay);
  }

  function playTapGlass() {
    const step = [-2, -1, 1, 1, 2][Math.floor(Math.random() * 5)];
    tapNoteIdx = Math.max(0, Math.min(PENTA.length - 1, tapNoteIdx + step));
    const r = PENTA[tapNoteIdx];
    playBuf("tap", r, 0.24);
    playBuf("chime", r * 1.5, 0.045, 0.01);
  }

  function playHeartShowSound() {
    playBuf("wind", 1.0, 0.18);
    const arp = [1.0, 1.25, 1.5, 1.667, 2.0, 2.5];
    arp.forEach((r, i) => playBuf("chime", r, 0.12, 0.06 + i * 0.105));
    playBuf("chime", 0.75, 0.24, 1.24);
    playBuf("tap", 0.78, 0.2, 1.24);
    playBuf("chime", 0.92, 0.26, 1.66);
    playBuf("tap", 0.92, 0.22, 1.66);
    playBuf("sparkle", 1.0, 0.3, 2.15);
    const popArp = [1.5, 1.68, 2.0, 2.5, 3.0];
    popArp.forEach((r, i) => playBuf("chime", r, 0.1, 2.16 + i * 0.055));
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
  function easeOutBack(t) {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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

  function drawHeartSolid(c, x, y, s, rot, color, strokeColor) {
    traceHeartPath(c, x, y, s, rot);
    c.fillStyle = color;
    c.fill();
    if (strokeColor) {
      c.lineWidth = Math.max(1, s * 0.13);
      c.strokeStyle = strokeColor;
      c.lineJoin = "round";
      c.stroke();
    }
  }

  function drawSparkle(c, x, y, r, rot, color, alpha) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.globalAlpha *= alpha;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, -r);
    c.quadraticCurveTo(r * 0.16, -r * 0.16, r, 0);
    c.quadraticCurveTo(r * 0.16, r * 0.16, 0, r);
    c.quadraticCurveTo(-r * 0.16, r * 0.16, -r, 0);
    c.quadraticCurveTo(-r * 0.16, -r * 0.16, 0, -r);
    c.closePath();
    c.fill();
    c.restore();
  }

  // ---------------- 4. 指尖弹字「小咩我爱你 + 小爱心」 ----------------
  const TAP_PALETTES = [
    { top: "#ffe0ee", bot: "#ff3d8c", glow: "rgba(255,80,155,0.85)", heart: "#ff4d94" },   // 樱花桃粉
    { top: "#ffd0e4", bot: "#ff2e63", glow: "rgba(255,60,110,0.85)", heart: "#ff3366" },   // 玫红热恋
    { top: "#f0d6ff", bot: "#b565ff", glow: "rgba(180,100,255,0.85)", heart: "#c06bff" },  // 梦幻星黛紫
    { top: "#ffe6d1", bot: "#ff7b54", glow: "rgba(255,120,80,0.85)", heart: "#ff7a59" },   // 蜜桃橘粉
    { top: "#d8ecff", bot: "#ff6bb3", glow: "rgba(255,110,180,0.85)", heart: "#ff6bb3" },  // 冰蓝粉糖
    { top: "#ffe3f0", bot: "#ff66b8", glow: "rgba(255,100,185,0.85)", heart: "#ff66b8" },  // 甜心芭比粉
    { top: "#fff3c9", bot: "#ff5c8a", glow: "rgba(255,100,140,0.85)", heart: "#ff5c8a" },  // 奶金草莓粉
  ];

  const texts = [];
  const particles = [];
  const rings = [];
  const recentTexts = [];
  let totalTapSpawns = 0;

  function spawnBurstParticles(x, y, palette, count, power) {
    const colors = [palette.heart, palette.top, "#ffd6e8", "#ffffff"];
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      // Mostly spray upward and outward from the group edges, avoiding the text core
      const ang = -Math.PI * 0.5 + rand(-1.35, 1.35);
      const sp = rand(90, power || 200);
      particles.push({
        kind: "burst", ox: x + rand(-70, 70), oy: y + rand(-6, 6),
        vx0: Math.cos(ang) * sp, vy0: Math.sin(ang) * sp - 20,
        k: 3.4, grav: 330,
        size: rand(3.8, 7.5),
        rot0: rand(0, Math.PI * 2), vr: rand(-4, 4),
        bornAt: now, life: rand(0.7, 1.15),
        color: colors[i % colors.length],
        type: i % 5 === 0 ? "sparkle" : "heart",
      });
    }
  }

  let lastPaletteIdx = -1;
  let lastAngleSign = 0;
  function spawnTapLove(x, y) {
    let palIdx = Math.floor(Math.random() * TAP_PALETTES.length);
    if (palIdx === lastPaletteIdx) palIdx = (palIdx + 1 + Math.floor(Math.random() * (TAP_PALETTES.length - 1))) % TAP_PALETTES.length;
    lastPaletteIdx = palIdx;
    const pal = TAP_PALETTES[palIdx];
    // Alternate tilt direction with random jitter: left-slant -> right-slant -> random
    let baseAngle;
    if (lastAngleSign === 0) baseAngle = rand(-0.38, 0.38);
    else if (lastAngleSign > 0) baseAngle = rand(-0.38, -0.12);
    else baseAngle = rand(0.12, 0.38);
    lastAngleSign = baseAngle >= 0 ? 1 : -1;
    const size = W < 600 ? rand(25, 32) : rand(30, 38);
    const chars = ["小", "咩", "我", "爱", "你"];
    const step = size * 1.13;
    const totalW = step * (chars.length - 1) + size * 1.55;
    const startX = -totalW / 2 + step / 2;
    const glyphs = chars.map((ch, i) => ({
      ch,
      dx: startX + i * step,
      dy: Math.sin(i * 1.3 + baseAngle * 4) * size * 0.13,
      rot: rand(-0.13, 0.13),
      delay: i * 0.042,
    }));
    const heartDx = startX + (chars.length - 1) * step + size * 1.38;
    const heartDelay = chars.length * 0.042 + 0.03;

    const group = {
      x, y: y - 6,
      baseAngle,
      angle: baseAngle,
      rotVel: rand(-0.16, 0.16),
      size,
      pal,
      glyphs,
      heartDx,
      heartDelay,
      age: 0,
      bornAt: performance.now(),
      life: rand(1.75, 2.2),
      driftX: rand(-28, 28),
      driftY: -rand(58, 95),
      paletteIndex: TAP_PALETTES.indexOf(pal),
    };
    texts.push(group);
    if (texts.length > 24) texts.shift();
    totalTapSpawns++;
    recentTexts.push({
      x: Math.round(x), y: Math.round(y),
      angleDeg: Math.round((baseAngle * 180) / Math.PI * 10) / 10,
      paletteIndex: group.paletteIndex,
      size: Math.round(size * 10) / 10,
      text: "小咩我爱你",
      hasHeart: true,
    });
    if (recentTexts.length > 40) recentTexts.shift();

    spawnBurstParticles(x, y, pal, 14, rand(170, 230));
    playTapGlass();
    wakeLoop();
  }

  function drawTextGroup(g) {
    g.age = (performance.now() - g.bornAt) / 1000;
    if (g.age > g.life) return false;

    const t = g.age / g.life;
    const riseT = Math.max(0, t - 0.22) / 0.78;
    const gx = g.x + g.driftX * easeOutCubic(riseT);
    const gy = g.y + g.driftY * riseT * riseT;
    g.angle = g.baseAngle + g.rotVel * g.age;

    let alpha = 1;
    if (g.age < 0.08) alpha = g.age / 0.08;
    if (t > 0.64) alpha *= clamp(1 - (t - 0.64) / 0.36, 0, 1);

    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(g.angle);
    ctx.globalAlpha = alpha;

    for (let i = 0; i < g.glyphs.length; i++) {
      const gl = g.glyphs[i];
      const la = g.age - gl.delay;
      if (la < 0) continue;
      const popT = clamp(la / 0.3, 0, 1);
      const sc = la < 0.3 ? easeOutBack(popT) : 1;
      const lift = (1 - easeOutCubic(popT)) * 18;
      const wob = Math.sin(g.age * 6 + i * 1.1) * 0.045;

      ctx.save();
      ctx.translate(gl.dx, gl.dy + lift);
      ctx.rotate(gl.rot + wob);
      ctx.scale(Math.max(0.01, sc), Math.max(0.01, sc));
      ctx.font = `800 ${g.size}px "PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";

      // 外发光 + 白亮描边 + 糖果渐变填充（任何背景上都清晰）
      ctx.shadowColor = g.pal.glow;
      ctx.shadowBlur = 20;
      ctx.lineWidth = Math.max(3, g.size * 0.2);
      ctx.strokeStyle = "rgba(255,246,250,0.96)";
      ctx.strokeText(gl.ch, 0, 0);
      ctx.shadowBlur = 0;

      const grad = ctx.createLinearGradient(0, -g.size * 0.55, 0, g.size * 0.55);
      grad.addColorStop(0, g.pal.top);
      grad.addColorStop(1, g.pal.bot);
      ctx.fillStyle = grad;
      ctx.fillText(gl.ch, 0, 0);
      ctx.restore();
    }

    // 小爱心（后面跟着，扑通跳动）
    const hLa = g.age - g.heartDelay;
    if (hLa >= 0) {
      const hPop = hLa < 0.32 ? easeOutBack(clamp(hLa / 0.32, 0, 1)) : 1;
      const beat = 1 + 0.22 * Math.pow(Math.max(0, Math.sin(hLa * 8.5)), 4);
      const hs = g.size * 0.62 * hPop * beat;
      traceHeartPath(ctx, g.heartDx, -g.size * 0.06, hs, 0.18);
      const hg = ctx.createLinearGradient(g.heartDx, -g.size * 0.06 - hs, g.heartDx, -g.size * 0.06 + hs);
      hg.addColorStop(0, "#ffe3ee");
      hg.addColorStop(0.35, g.pal.heart);
      hg.addColorStop(1, g.pal.bot);
      ctx.shadowColor = g.pal.glow;
      ctx.shadowBlur = 18;
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255,245,250,0.95)";
      ctx.stroke();
    }
    ctx.restore();
    return true;
  }

  // ---------------- 5. 比心爱的告白大秀：汇聚成心 → 扑通心跳 → 漫天绽放（解析轨迹，掉帧不漂移） ----------------
  let activeShow = null;
  let heartShowCount = 0;
  let letterTimer = null;

  function heartPoint(t) {
    const x = 16 * Math.pow(Math.sin(t), 3);
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    return [x, y];
  }

  function buildHeartShow() {
    const arr = [];
    const isMobile = W < 720;
    const targetWidth = isMobile ? W * 0.9 : Math.min(W * 0.36, 720);
    const S = targetWidth / 32;
    const cx = W * 0.5;
    const cy = isMobile ? H * 0.39 : H * 0.43;

    const pushP = (lx, ly, pr, colors, withStroke, baseAlpha) => {
      const ang = Math.random() * Math.PI * 2;
      const R = Math.hypot(W, H) * rand(0.62, 0.95);
      const sx = cx + Math.cos(ang) * R;
      const sy = cy + Math.sin(ang) * R;
      const tx = lx * S, ty = ly * S;
      const mx = (sx + cx + tx) * 0.5 + rand(-130, 130);
      const my = (sy + cy + ty) * 0.5 + rand(-130, 130);
      arr.push({
        sx, sy, mx, my, lx, ly, tx, ty,
        pr,
        color: colors[Math.floor(Math.random() * colors.length)],
        withStroke: !!withStroke,
        baseAlpha: baseAlpha || 1,
        delay: rand(0, 0.32),
        phase: rand(0, Math.PI * 2),
        // burst analytic params
        ox: 0, oy: 0,
        vx0: 0, vy0: 0,
        life: rand(4.4, 6.4),
        sparkle: Math.random() < 0.1,
      });
    };

    // 外层主轮廓：艳粉/玫红大爱心粒子（粗轮廓，一眼看出巨型爱心）
    const outerN = 380;
    const outerColors = ["#ff3d88", "#ff5ea3", "#ff2b78", "#ff7ab5", "#ff4f96"];
    for (let i = 0; i < outerN; i++) {
      const [hx, hy] = heartPoint((i / outerN) * Math.PI * 2);
      pushP(hx + rand(-0.28, 0.28), hy + rand(-0.28, 0.28), rand(6.2, 9.8), outerColors, true, 1);
    }
    // 内层镶边：浅粉/樱花粉小爱心，提亮轮廓层次
    const innerN = 170;
    const innerColors = ["#ffc2dc", "#ff9ec7", "#ffdbe9", "#ffb2d2"];
    for (let i = 0; i < innerN; i++) {
      const [hx, hy] = heartPoint((i / innerN) * Math.PI * 2);
      pushP(hx * 0.8, hy * 0.8, rand(4.5, 7.0), innerColors, true, 0.96);
    }
    // 内部晶莹柔光填充
    for (let i = 0; i < 170; i++) {
      const [hx, hy] = heartPoint(rand(0, Math.PI * 2));
      const r = Math.sqrt(Math.random()) * 0.72;
      pushP(hx * r, hy * r, rand(3.4, 5.6), ["#ff6ea9", "#ff8cbe", "#ffb3d2", "#ffd166"], false, 0.78);
    }
    return { age: 0, bornAt: performance.now(), exploded: false, beat1: false, beat2: false, cx, cy, S, parts: arr, freeParts: [] };
  }

  function spawnLoveRain(explodeWallTime) {
    const colors = ["#ff5c9e", "#ff85b8", "#ffc2dc", "#ff3d7e", "#ffd166", "#ffe6f0"];
    for (let i = 0; i < 135; i++) {
      const vy = rand(110, 230);
      const delay = rand(0, 1.6);
      const bornAt = explodeWallTime + delay * 1000;
      particles.push({
        kind: "rain",
        ox: rand(0, W), oy: rand(-H * 0.35, -30),
        vy, sway: rand(0, Math.PI * 2), swayAmp: rand(16, 46), freq: rand(1.4, 2.6),
        size: rand(7, 17),
        rot0: rand(-0.4, 0.4), vr: rand(-1.2, 1.2),
        bornAt, life: (H * 1.4) / vy + delay + 1.2,
        color: colors[Math.floor(Math.random() * colors.length)],
        type: Math.random() < 0.14 ? "sparkle" : "heart",
        fall: true,
      });
    }
    // 绽放中心放射星芒
    for (let i = 0; i < 85; i++) {
      const ang = rand(0, Math.PI * 2);
      const sp = rand(260, 760);
      particles.push({
        kind: "spark",
        ox: W * 0.5, oy: W < 720 ? H * 0.39 : H * 0.43,
        vx0: Math.cos(ang) * sp, vy0: Math.sin(ang) * sp,
        k: 2.6, grav: 220,
        size: rand(8, 17),
        rot0: rand(0, Math.PI), vr: rand(-2.5, 2.5),
        bornAt: explodeWallTime, life: rand(1.4, 2.6),
        color: Math.random() < 0.5 ? "#fff3d6" : "#ffb9da",
        type: "sparkle",
      });
    }
  }

  function explodeShow(explodeWallTime) {
    const s = activeShow;
    if (!s || s.exploded) return;
    s.exploded = true;
    for (const p of s.parts) {
      const px = s.cx + p.tx, py = s.cy + p.ty;
      const dx = px - s.cx, dy = py - s.cy;
      const dist = Math.max(20, Math.hypot(dx, dy));
      const sp = rand(220, 480) + (dist / (s.S * 16)) * rand(90, 240);
      p.ox = px; p.oy = py;
      p.vx0 = (dx / dist) * sp + rand(-80, 80);
      p.vy0 = (dy / dist) * sp * 0.8 + rand(-140, 30);
      p.k = 2.0; p.grav = 95;
      p.size = p.pr * 1.08;
      p.rot0 = 0; p.vr = rand(-2.2, 2.2);
      p.bornAt = explodeWallTime;
      p.free = true;
      s.freeParts.push(p);
    }
    spawnLoveRain(explodeWallTime);
  }

  function playHeartShow() {
    heartShowCount++;
    // 若上一场还在，清理未弹出的情书定时器（旧粒子自然消散，新一轮覆盖主舞台）
    activeShow = buildHeartShow();
    playHeartShowSound();
    openLoveLetterDelayed();
    wakeLoop();
  }

  function openLoveLetterDelayed() {
    if (letterTimer) clearTimeout(letterTimer);
    letterTimer = setTimeout(() => {
      letterTimer = null;
      openLetter();
    }, 2750);
  }

  function openLetter() {
    if (!letterModal) return;
    if (letterTimer) { clearTimeout(letterTimer); letterTimer = null; }
    gesture.wishActive = false; // 保持圣诞树不消失
    letterModal.classList.add("is-open");
    letterModal.setAttribute("aria-hidden", "false");
  }

  function closeLetter() {
    if (!letterModal) return;
    if (letterTimer) { clearTimeout(letterTimer); letterTimer = null; }
    letterModal.classList.remove("is-open");
    letterModal.setAttribute("aria-hidden", "true");
  }

  if (letterClose) {
    letterClose.addEventListener("click", (e) => {
      e.stopPropagation();
      closeLetter();
      playBuf("chime", 1.3, 0.1);
    });
  }
  if (letterModal) {
    letterModal.addEventListener("click", (e) => {
      if (e.target === letterModal) {
        closeLetter();
        playBuf("chime", 1.4, 0.09);
      }
    });
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && letterModal && letterModal.classList.contains("is-open")) {
      closeLetter();
    }
  });

  function updateShow() {
    if (!activeShow) return;
    const s = activeShow;
    s.age = (performance.now() - s.bornAt) / 1000;

    if (s.age < 2.15) {
      const hb = 1 + 0.16 * Math.exp(-Math.pow((s.age - 1.26) / 0.07, 2)) + 0.25 * Math.exp(-Math.pow((s.age - 1.68) / 0.09, 2));

      if (!s.beat1 && s.age >= 1.24) {
        s.beat1 = true;
        rings.push({ x: s.cx, y: s.cy, bornAt: s.bornAt + 1240, life: 0.9, r0: s.S * 16, color: "rgba(255,115,178," });
      }
      if (!s.beat2 && s.age >= 1.66) {
        s.beat2 = true;
        rings.push({ x: s.cx, y: s.cy, bornAt: s.bornAt + 1660, life: 1.0, r0: s.S * 17, color: "rgba(255,175,212," });
      }

      const rawAlpha = s.age < 1.15 ? (s.age / 1.15) * 0.24 : 0.24 + 0.18 * (hb - 1) / 0.2;
      const innerAlpha = Number.isFinite(rawAlpha) ? Math.max(0.01, Math.min(0.6, rawAlpha)) : 0.2;
      ctx.save();
      traceHeartPath(ctx, s.cx, s.cy, s.S * 15.4 * hb, 0);
      const ig = ctx.createRadialGradient(s.cx, s.cy, s.S * 1.5, s.cx, s.cy, s.S * 17);
      ig.addColorStop(0, `rgba(255,85,150,${Math.min(0.7, innerAlpha * 1.35).toFixed(3)})`);
      ig.addColorStop(0.65, `rgba(255,60,135,${Math.max(0.01, innerAlpha).toFixed(3)})`);
      ig.addColorStop(1, "rgba(255,60,135,0)");
      ctx.fillStyle = ig;
      ctx.fill();
      ctx.restore();

      for (const p of s.parts) {
        const dur = 0.85 + p.delay;
        const u = clamp(s.age / dur, 0, 1);
        const e = easeOutCubic(u);
        const inv = 1 - e;
        const bend = Math.sin(u * Math.PI) * 0.55;
        const px = inv * inv * p.sx + 2 * inv * u * p.mx + u * u * (s.cx + p.tx) + bend * (p.mx - s.cx) * 0.3 * inv;
        const py = inv * inv * p.sy + 2 * inv * u * p.my + u * u * (s.cy + p.ty) + bend * (p.my - s.cy) * 0.3 * inv;
        p.x = s.cx + (px - s.cx) * hb;
        p.y = s.cy + (py - s.cy) * hb;
        const a = clamp(s.age / 0.2, 0, 1) * (0.86 + 0.14 * Math.sin(s.age * 9 + p.phase)) * p.baseAlpha;
        const r = p.pr * (s.age > 1.15 ? 0.96 + (hb - 1) * 1.5 : 0.95 + 0.08 * Math.sin(s.age * 8 + p.phase));
        ctx.save();
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.shadowColor = "rgba(255,80,160,0.7)";
        ctx.shadowBlur = p.sparkle ? 14 : 8;
        if (p.sparkle && s.age > 0.85 && Math.sin(s.age * 14 + p.phase) > 0.55) {
          drawSparkle(ctx, p.x, p.y, r * 1.5, p.rot || 0, "#fff5fa", 1);
        } else {
          drawHeartSolid(ctx, p.x, p.y, r, 0, p.color, p.withStroke ? "rgba(255,238,246,0.88)" : null);
        }
        ctx.restore();
      }
      ctx.lineWidth = 1;
    } else if (!s.exploded) {
      explodeShow(s.bornAt + 2150);
    }
  }

  function drawParticleAnalytic(p) {
    const now = performance.now();
    const t = (now - p.bornAt) / 1000;
    if (t < 0) return true;
    const life = p.life || 3;
    if (t > life) return false;

    let x = p.ox || 0, y = p.oy || 0;
    let size = p.size || 8;
    let rot = p.rot0 || 0;
    let alpha = 1;

    if (p.kind === "rain") {
      y = p.oy + p.vy * t;
      x = p.ox + Math.sin(t * (p.freq || 2) + (p.sway || 0)) * (p.swayAmp || 28);
      rot = (p.rot0 || 0) + Math.sin(t * 2.2 + (p.sway || 0)) * 0.35;
      if (y > H + 40) return false;
      alpha = clamp(t / 0.25, 0, 1) * clamp((H + 30 - y) / 90, 0, 1);
    } else {
      const k = p.k || 2.5, g = p.grav || 100;
      const damp = (1 - Math.exp(-k * t)) / k;
      x = (p.ox || 0) + (p.vx0 || 0) * damp;
      y = (p.oy || 0) + (g / k) * t + ((p.vy0 || 0) - g / k) * damp;
      rot = (p.rot0 || 0) + (p.vr || 0) * Math.min(t, 2.5);
      alpha = clamp(t / 0.1, 0, 1) * clamp((life - t) / (p.fall ? 1.2 : 0.65), 0, 1);
    }
    if (alpha <= 0.01) return true;
    if (y < -80 || y > H + 80 || x < -80 || x > W + 80) return true;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (p.type === "sparkle") {
      const tw = 0.7 + 0.3 * Math.sin(t * 16 + (p.rot0 || 0));
      drawSparkle(ctx, x, y, size * tw, rot, p.color, 1);
    } else {
      drawHeartSolid(ctx, x, y, size, rot, p.color, null);
    }
    ctx.restore();
    return true;
  }

  function updateRings() {
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      if (r.bornAt == null) r.bornAt = performance.now();
      const age = (performance.now() - r.bornAt) / 1000;
      const t = age / r.life;
      if (t >= 1) { rings.splice(i, 1); continue; }
      if (t < 0) continue;
      const e = easeOutCubic(t);
      const rad = r.r0 + e * Math.max(W, H) * 0.46;
      ctx.save();
      ctx.strokeStyle = `${r.color}${(0.55 * (1 - t)).toFixed(3)})`;
      ctx.lineWidth = 3.2 * (1 - t) + 0.7;
      ctx.shadowColor = "rgba(255,110,175,0.85)";
      ctx.shadowBlur = 18;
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
    try { updateShow(); } catch (e) { window.__fxLastError = String(e && e.stack || e); }
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;

    for (let i = particles.length - 1; i >= 0; i--) {
      let keep = false;
      try { keep = drawParticleAnalytic(particles[i]); } catch (e) { keep = false; }
      if (!keep) particles.splice(i, 1);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    }
    if (activeShow && activeShow.exploded && activeShow.freeParts.length) {
      for (let i = activeShow.freeParts.length - 1; i >= 0; i--) {
        let keep = false;
        try { keep = drawParticleAnalytic(activeShow.freeParts[i]); } catch (e) { keep = false; }
        if (!keep) activeShow.freeParts.splice(i, 1);
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      }
    }
    try { updateRings(); } catch (e) {}
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    // 文字与小爱心永远画在最上层，清晰可读不被任何粒子遮挡
    for (let i = texts.length - 1; i >= 0; i--) {
      let keep = false;
      try { keep = drawTextGroup(texts[i]); } catch (e) { window.__fxLastError = String(e && e.stack || e); }
      if (!keep) texts.splice(i, 1);
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
  }

  // ---------------- 6. 主循环（空闲自动休眠省电） ----------------
  let rafId = null;
  let lastFrameT = 0;

  function frame(now) {
    rafId = null;
    if (!ctx) return;
    lastFrameT = now;
    drawSceneFrame();
    try { window.__fxFrameCount = (window.__fxFrameCount || 0) + 1; } catch (e) {}

    const nowMs = performance.now();
    const showBusy = activeShow && (nowMs - activeShow.bornAt < 9000 || activeShow.freeParts.length > 0 || activeShow.age < 2.2);
    const rainAlive = particles.length > 0;
    if (texts.length || rainAlive || rings.length || showBusy) {
      rafId = requestAnimationFrame(frame);
    } else {
      activeShow = null;
      ctx.clearRect(0, 0, W, H);
    }
  }

  function wakeLoop() {
    if (!ctx) return;
    if (rafId == null) {
      lastFrameT = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  // ---------------- 7. 监听比心信号 & 屏幕点按 ----------------
  let lastHeartPulse = gesture.heartPulse || 0;
  setInterval(() => {
    const hp = gesture.heartPulse || 0;
    if (hp !== lastHeartPulse) {
      lastHeartPulse = hp;
      // 点屏幕比心弹字与情书不打架：关掉一闪而过的旧短句，直接上情书大秀
      playHeartShow();
    }
  }, 70);

  function isEntered() {
    return !!(expRoot && expRoot.classList.contains("is-entered"));
  }
  function isViewerOpen() {
    const v = $("photo-viewer");
    return !!(v && v.classList.contains("is-open"));
  }

  let downX = 0, downY = 0, downT = 0, tracking = false;

  // 首次触摸/点击：解锁动效音 + 在真实用户手势里启动《玻璃》循环播放
  function unlockAllAudio() {
    try { ensureSfxCtx(); } catch (err) {}
    try { loadSfxBuffers(); } catch (err) {}
    try { if (musicOn && (bgm.paused || !bgmStarted)) tryStartBgm(); } catch (err) {}
  }
  document.addEventListener("pointerdown", (e) => {
    downX = e.clientX; downY = e.clientY; downT = performance.now();
    tracking = true;
    unlockAllAudio();
  }, true);
  document.addEventListener("pointercancel", () => { tracking = false; }, true);

  document.addEventListener("touchend", () => { unlockAllAudio(); }, true);
  document.addEventListener("click", () => { unlockAllAudio(); }, false);

  function isOverlayBusy() {
    if (letterModal && letterModal.classList.contains("is-open")) return true;
    if (isViewerOpen()) return true;
    const memPanel = $("memory-panel");
    if (memPanel && (memPanel.classList.contains("is-open") || memPanel.classList.contains("open"))) return true;
    const dedEditor = $("dedication-editor") || document.querySelector(".dedication-editor");
    if (dedEditor && (dedEditor.classList.contains("is-open") || dedEditor.classList.contains("is-visible"))) return true;
    return false;
  }

  // 用 capture 阶段的 click 触发弹字：不受画布 pointer capture / 手势取消影响，点一下就出一组
  window.addEventListener("click", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!isEntered() || isOverlayBusy()) return;

    const target = e.target;
    if (target && typeof target.closest === "function") {
      if (target.closest("button, a, input, textarea, select, label, .top-actions, .love-letter-modal, .photo-viewer, .memory-panel, #memory-panel, .panel-scrim, #intro, .dedication-editor")) {
        return;
      }
    }

    const x = e.clientX || downX;
    const y = e.clientY || downY;
    if (e.detail > 0 && downT) {
      const moved = Math.hypot(x - downX, y - downY);
      if (moved > 26) return; // 手指拖动转圣诞树不弹；轻点或稍按久一点都会弹
    }

    // 延迟 90ms 让业务 click 先跑完：若点中了 3D 照片打开大图/或打开情书，则只安静展示内容不叠弹字
    setTimeout(() => {
      if (!isEntered() || isOverlayBusy()) return;
      spawnTapLove(x, y);
    }, 90);
  }, true);

  // 调试/自检接口（不影响页面视觉）
  window.__loveFx = {
    flush: () => { drawSceneFrame(); return texts.length; },
    renderPreview: (mode, ageSec = 0.45, points = []) => {
      if (letterTimer) { clearTimeout(letterTimer); letterTimer = null; }
      const now = performance.now();
      texts.length = 0; particles.length = 0; rings.length = 0;
      activeShow = null;
      ctx.clearRect(0, 0, W, H);
      if (mode === "tap") {
        const pts = points.length ? points : [[W * 0.5, H * 0.45]];
        pts.forEach(([x, y], i) => {
          spawnTapLove(x, y);
          const g = texts[texts.length - 1];
          g.bornAt = now - (ageSec + i * 0.04) * 1000;
        });
        // Keep burst particles in their early pretty moment too
        for (const p of particles) p.bornAt = now - Math.min(ageSec * 0.5, 0.3) * 1000;
        drawSceneFrame();
      } else {
        activeShow = buildHeartShow();
        activeShow.bornAt = now - ageSec * 1000;
        activeShow.age = ageSec;
        if (ageSec >= 2.15) {
          explodeShow(now - (ageSec - 2.15) * 1000);
          // Beats also shown as faint past rings removed
          rings.length = 0;
        } else {
          // Compute beat flags / rings if inside heartbeat window
          if (ageSec >= 1.24) { activeShow.beat1 = true; rings.push({ x: activeShow.cx, y: activeShow.cy, bornAt: activeShow.bornAt + 1240, life: 0.9, r0: activeShow.S * 16, color: "rgba(255,115,178," }); }
          if (ageSec >= 1.66) { activeShow.beat2 = true; rings.push({ x: activeShow.cx, y: activeShow.cy, bornAt: activeShow.bornAt + 1660, life: 1.0, r0: activeShow.S * 17, color: "rgba(255,175,212," }); }
        }
        drawSceneFrame();
      }
      return { texts: texts.length, particles: particles.length, free: activeShow ? activeShow.freeParts.length : 0, err: window.__fxLastError || null };
    },
    spawnTapLove: (x, y) => spawnTapLove(x, y),
    playHeart: () => playHeartShow(),
    openLetter: () => openLetter(),
    closeLetter: () => closeLetter(),
    toggleMusic: () => toggleMusic(),
    getState: () => ({
      musicOn,
      bgmPaused: bgm.paused,
      bgmStarted,
      bgmTime: Math.round(bgm.currentTime * 100) / 100,
      bgmDuration: bgm.duration || 0,
      bgmVolume: Math.round(bgm.volume * 100) / 100,
      bgmLoop: bgm.loop,
      bgmSrc: bgm.getAttribute("src"),
      sfxLoaded: Object.keys(SFX_URLS).filter((k) => sfxBuf[k] || sfxHtmlReady[k]).length,
      sfxDecoded: Object.keys(sfxBuf).filter((k) => !!sfxBuf[k]).length,
      sfxState: sfxCtx ? sfxCtx.state : "none",
      sfxPlayCount,
      lastSfxChannel,
      activeTexts: texts.length,
      totalTapSpawns,
      recentTexts: recentTexts.slice(-8),
      heartShows: heartShowCount,
      letterOpen: !!(letterModal && letterModal.classList.contains("is-open")),
      particles: particles.length + (activeShow ? activeShow.freeParts.length : 0),
      showAge: activeShow ? Math.round((performance.now() - activeShow.bornAt)) / 1000 : null,
      frameCount: window.__fxFrameCount || 0,
      lastError: window.__fxLastError || null,
    }),
  };
})();
