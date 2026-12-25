// ============================================================
// app.js — MediaPipe 手势识别 + 全部 UI 交互
// ============================================================
import { bootScene, addPhoto, removePhoto, getScreenPhotos, highlightPhoto, pulsePhoto, setPortrait } from "./main.js?v=20261226a";
let HandLandmarker = null;
let FilesetResolver = null;
let modelProgressText = "";
function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("TIMEOUT_" + (label || "op") + "_" + ms)), ms); })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}
// 包裹超时后迟到的实例自动销毁，避免迟到实例泄漏占用 WebGL/内存
function createLandmarkerTracked(promise, timeoutMs, label) {
  let settled = false;
  return Promise.race([
    promise.then(inst => {
      if (settled) { try { inst && inst.close && inst.close(); } catch (_) {} return null; }
      settled = true;
      return inst;
    }, err => { settled = true; throw err; }),
    new Promise((_, rej) => {
      setTimeout(() => { settled = true; rej(new Error("TIMEOUT_" + label)); }, timeoutMs);
    })
  ]);
}
async function loadVisionBundle() {
  if (HandLandmarker && FilesetResolver) return true;
  const cdnBase = "https://cdn.jsdelivr.net/gh/yanglingyun520/yanglingyun520.github.io@main";
  const candidates = [
    "./vendor/mediapipe/vision_bundle.mjs",
    "./vendor/mediapipe/vision_bundle.mjs?r=" + Date.now(),
    cdnBase + "/vendor/mediapipe/vision_bundle.mjs",
  ];
  for (let i = 0; i < candidates.length; i++) {
    try {
      modelProgressText = "加载手势组件…";
      const mod = await withTimeout(import(candidates[i]), 14000, "vision_bundle");
      HandLandmarker = mod.HandLandmarker || null;
      FilesetResolver = mod.FilesetResolver || null;
      if (HandLandmarker && FilesetResolver) return true;
    } catch (e) {
      console.warn("vision_bundle 尝试失败", i, e && e.message ? e.message : e);
    }
  }
  return false;
}
import { gesture, photos, bus } from "./store.js";
import { recognize, applyTakeover, updateTrainer, initTrainer, showTrainer, resetRecognition, setPreviewMode, togglePreviewMode, config as learnConfig } from "./gesture-learn.js";

console.log("✅ app.js loaded");

/* --------------------- DOM --------------------- */
const $ = (id) => document.getElementById(id);
const root = $("experience");
const els = {
  intro: $("intro"),
  startCamera: $("start-camera"),
  startLabel: $("start-camera-label"),
  startDemo: $("start-demo"),
  loadStatus: $("load-status"),
  loadStatusText: $("load-status-text"),
  cameraPanel: $("camera-panel"),
  cameraClose: $("camera-close"),
  cameraToggle: $("camera-toggle"),
  webcam: $("webcam"),
  overlay: $("hand-overlay"),
  handCount: $("hand-count"),
  tracking: $("camera-tracking"),
  videoPlaceholder: $("video-placeholder"),
  gesturePill: $("gesture-pill"),
  gestureTitle: $("gesture-title"),
  gestureSub: $("gesture-sub"),
  gestureMeter: $("gesture-meter"),
  gestureDock: $("gesture-dock"),
  trail: $("trail-canvas"),
  fullscreen: $("fullscreen-btn"),
  memoryBtn: $("memory-btn"),
  memoryPanel: $("memory-panel"),
  memoryScrim: $("panel-scrim"),
  memoryClose: $("memory-close"),
  memoryList: $("memory-list"),
  memoryCount: $("memory-count"),
  dropzone: $("dropzone"),
  fileInput: $("memory-file"),
  textInput: $("memory-text"),
  textAdd: $("memory-add-text"),
  viewer: $("photo-viewer"),
  viewerCard: $("viewer-card"),
  viewerImage: $("focus-image"),
  viewerTitle: $("viewer-title"),
  viewerDesc: $("viewer-desc"),
  viewerClose: $("viewer-close"),
  toast: $("toast"),
  toastText: $("toast-text"),
  toastStar: $("toast-star"),
  dedicationName: $("dedication-name"),
  dedicationFoot: $("dedication-foot"),
  dedicationEdit: $("dedication-edit"),
  dedicationEditor: $("dedication-editor"),
  dedicationEditorScrim: $("dedication-editor-scrim"),
  dedicationEditorClose: $("dedication-editor-close"),
  dedicationEditorSave: $("dedication-editor-save"),
  dedicationInput: $("dedication-input"),
  dedicationCount: $("dedication-count"),
  dedicationPreviewName: $("dedication-preview-name"),
  wishQuote: $("wish-quote"),
  wishQuoteText: $("wish-quote-text"),
  wishQuoteEn: $("wish-quote-en"),
  cinemaBtn: $("cinema-btn"),
  cinemaExit: $("cinema-exit"),
  welcomeCard: $("welcome-card"),
  welcomeClose: $("welcome-close"),
};

/* --------------------- 状态 --------------------- */
let handLandmarker = null;
let modelPromise = null;
let modelOk = false;
let modelFailed = false;
let cachedModelBytes = null;
let modelBytesPromise = null;
function ensureModel() {
  if (modelOk && handLandmarker) return Promise.resolve(true);
  if (!modelPromise) {
    modelPromise = loadHandModel()
      .then(ok => { if (!ok || !handLandmarker) modelPromise = null; return !!(modelOk && handLandmarker); })
      .catch(e => { console.warn("ensureModel fail", e); modelOk = false; modelPromise = null; return false; });
  }
  return modelPromise;
}
let stream = null;
let loopRunning = false;
let lastVideoTime = -1;
let overlayCtx = els.overlay.getContext("2d");
let trailCtx = els.trail.getContext("2d");
const pinchStates = [false, false];
const fistStates = [false, false];
const fistSince = [0, 0];
const pointStates = [false, false];   // 指向迟滞状态，防止边界抖动
const okStates = [false, false];      // OK 迟滞状态
const heartStates = [false, false];   // 单手比心迟滞状态
// 迟滞「宽松保持」的最长时长：超过就强制过期清零。
// 根因：宽松保持条件让旧手势赖着不走，以前只有「手移出画面」的无手分支才清零，
// 所以切换手势必须把手移出去。现在超时自动过期，切换无需再移手。
const HYST_HOLD_MS = 140;
const pinchSince = [0, 0];
const pointSince = [0, 0];
const okSince = [0, 0];
const heartSince = [0, 0];
let viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: null };
let viewerAutoCloseTimer = null;

// OK 文案展示状态
let wishAnimating = false;
let lastWishIndex = -1;

// 手势平滑 / 手掌旋转追踪
let smoothOpenness = 0;
let smoothScale = 1;
let lastPalmAngle = null;
let lastPalmAngleTime = 0;
let smoothSpin = 0;
let okPrev = false;          // 上一帧 OK 状态，用于边沿触发
let okCooldownUntil = 0;     // OK 触发冷却
let heartPrev = false;         // 上一帧比心状态（边沿触发）
let heartCooldownUntil = 0;    // 比心触发冷却
let heartHoldUntil = 0;        // 比心短暂迟滞保持
let gentleHeartActive = false;
let heartMoteAt = 0;
let lastHeartQuoteIdx = -1;
let currentLandmarks = [];  // 当前帧手部关键点，供全屏追踪可视化使用
let leadHandIdx = 0;        // 主导手索引（做「9」手势检测用）
let trackingVisible = true; // 全屏追踪可视化开关（V 键切换）

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const now = () => performance.now();

/**
 * 一键重置所有手势识别状态。
 * 快速切换手势时，迟滞状态 / 冷却 / 边沿检测可能卡在旧手势上，
 * 以前只能把手移出摄像头框再放进来触发「无手分支」来清零。
 * 现在按 R 直接瞬时清干净，下一帧立刻按新手势重新判定。
 */
function resetGestureState() {
  fistStates[0] = fistStates[1] = false;
  fistSince[0] = fistSince[1] = 0;
  pinchStates[0] = pinchStates[1] = false;
  pointStates[0] = pointStates[1] = false;
  okStates[0] = okStates[1] = false;
  heartStates[0] = heartStates[1] = false;
  pinchSince[0] = pinchSince[1] = 0;
  pointSince[0] = pointSince[1] = 0;
  okSince[0] = okSince[1] = 0;
  heartSince[0] = heartSince[1] = 0;
  heartPrev = false;
  heartHoldUntil = 0;
  okPrev = false;
  okCooldownUntil = 0;
  lastPalmAngle = null;
  lastPalmAngleTime = 0;
  smoothSpin = 0;
  smoothOpenness = 0;
  resetRecognition();           // 清 ML 侧预测/保持/边沿
  showToast("识别状态已重置 · 请重新摆手势", 1500);
}

/* --------------------- 手势调试面板（按 D 键显示/隐藏） --------------------- */
let debugOn = false;
let debugPanel = null;
function ensureDebugPanel() {
  if (debugPanel) return debugPanel;
  debugPanel = document.createElement("div");
  Object.assign(debugPanel.style, {
    position: "fixed", right: "14px", bottom: "14px", zIndex: "99999",
    background: "rgba(8,14,26,.9)", color: "#dfe9ff", padding: "11px 13px",
    borderRadius: "12px", font: "11.5px/1.65 ui-monospace, Menlo, Consolas, monospace",
    border: "1px solid rgba(160,200,255,.28)", backdropFilter: "blur(10px)",
    pointerEvents: "none", minWidth: "250px", whiteSpace: "pre-wrap",
    boxShadow: "0 10px 40px rgba(0,0,0,.45)",
  });
  document.body.appendChild(debugPanel);
  return debugPanel;
}
window.addEventListener("keydown", (e) => {
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === "d" || e.key === "D") {
    debugOn = !debugOn;
    const p = ensureDebugPanel();
    p.style.display = debugOn ? "block" : "none";
    if (debugOn) showToast("手势调试面板已开启（再按 D 关闭）", 2200);
  }
  if (e.key === "v" || e.key === "V") {
    trackingVisible = !trackingVisible;
    showToast(trackingVisible ? "手势追踪可视化已开启" : "手势追踪可视化已关闭", 1800);
  }
  if (e.key === "r" || e.key === "R") {
    resetGestureState();
  }
  if (e.key === "p" || e.key === "P") {
    const on = togglePreviewMode();
    showToast(on ? "净屏观赏 · 树仍随手而动（点右上「退出观赏」或按 P 返回）" : "已退出净屏观赏", 2000);
  }
});

// 训练面板的「重置识别」按钮 → 清规则层迟滞状态（ML 侧已由面板清）
bus.on("ui:reset-gesture", () => {
  fistStates[0] = fistStates[1] = false;
  fistSince[0] = fistSince[1] = 0;
  pinchStates[0] = pinchStates[1] = false;
  pointStates[0] = pointStates[1] = false;
  okStates[0] = okStates[1] = false;
  pinchSince[0] = pinchSince[1] = 0;
  pointSince[0] = pointSince[1] = 0;
  okSince[0] = okSince[1] = 0;
  okPrev = false;
  okCooldownUntil = 0;
  lastPalmAngle = null;
  lastPalmAngleTime = 0;
  smoothSpin = 0;
});
function renderDebug(text) {
  if (!debugOn) return;
  ensureDebugPanel().textContent = text;
}

/* ============================================================
   一、Toast
   ============================================================ */
let toastTimer = null;
function showToast(msg, dur = 2600) {
  els.toastText.textContent = msg;
  els.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("is-visible"), dur);
}
bus.on("ui:toast", ({ msg, dur }) => showToast(msg, dur));

/* ============================================================
   一·五、题字（To: xxx）—— 编辑 / 自适应字号 / 本地保存
   ============================================================ */
const DEDICATION_KEY = "xmas-dedication-v1";
let dedicationText = "亲爱的小咩";

// 依据字数与中文占比计算合适的字号，保证长文本不会撑破容器或遮挡圣诞树
function fitName(el, text) {
  const chars = [...(text || "")];
  const n = chars.length;
  // 中文/全角按 1 个宽字符计，英文数字按 0.58 计，得到「视觉宽度」
  const width = chars.reduce((s, c) => s + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(c) ? 1 : 0.58), 0) || 1;
  const isNarrow = window.innerWidth <= 720;
  const maxFont = isNarrow ? 28 : 44;
  const minFont = isNarrow ? 15 : 16;
  // 单行能容纳的视觉字符数（随屏宽变化）；超出后按行数与宽度综合缩小
  const maxLineWidth = isNarrow ? 7 : 9;
  let size = maxFont;
  if (width > maxLineWidth) {
    // 目标：控制在约 3 行内，同时字号不低于 minFont
    size = (maxFont * maxLineWidth * 3) / (width * 2.0);
  }
  size = Math.max(minFont, Math.min(maxFont, Math.round(size)));
  el.style.setProperty("--name-size", size + "px");
  // 长文本改为左对齐更整齐，短文本保持自然
  el.style.letterSpacing = n > 24 ? "0.01em" : "0.03em";
}

function applyDedication(text) {
  dedicationText = (text ?? "").trim();
  els.dedicationName.textContent = dedicationText;
  els.dedicationPreviewName.textContent = dedicationText;
  fitName(els.dedicationName, dedicationText);
  fitName(els.dedicationPreviewName, dedicationText);
}

function saveDedication() {
  const value = els.dedicationInput.value.trim();
  applyDedication(value);
  try { localStorage.setItem(DEDICATION_KEY, dedicationText); } catch (e) { /* 隐私模式下忽略 */ }
  closeDedicationEditor();
  showToast(value ? "这份心意，已刻上这棵树 ✦" : "已清空题字", 2600);
}

function openDedicationEditor() {
  els.dedicationInput.value = dedicationText;
  updateDedicationCount();
  fitName(els.dedicationPreviewName, dedicationText);
  els.dedicationEditor.classList.add("is-open");
  root.classList.add("panel-open");
  setTimeout(() => { els.dedicationInput.focus(); els.dedicationInput.setSelectionRange(999, 999); }, 260);
}
function closeDedicationEditor() {
  els.dedicationEditor.classList.remove("is-open");
  root.classList.remove("panel-open");
}
function updateDedicationCount() {
  const n = els.dedicationInput.value.length;
  els.dedicationCount.textContent = n + " 字";
}

els.dedicationEdit.addEventListener("click", (e) => { e.stopPropagation(); openDedicationEditor(); });
els.dedicationEditorClose.addEventListener("click", closeDedicationEditor);
els.dedicationEditorScrim.addEventListener("click", closeDedicationEditor);
els.dedicationEditorSave.addEventListener("click", saveDedication);
els.dedicationInput.addEventListener("input", () => {
  updateDedicationCount();
  fitName(els.dedicationPreviewName, els.dedicationInput.value);
  els.dedicationPreviewName.textContent = els.dedicationInput.value;
});
els.dedicationInput.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); saveDedication(); }
});
window.addEventListener("resize", () => {
  fitName(els.dedicationName, dedicationText);
  if (els.dedicationEditor.classList.contains("is-open")) fitName(els.dedicationPreviewName, els.dedicationInput.value);
});

// 初始化：读取本地保存的题字
(() => {
  let saved = "亲爱的小咩";
  try { saved = localStorage.getItem(DEDICATION_KEY) ?? "亲爱的小咩"; } catch (e) { /* 忽略 */ }
  applyDedication(saved);
})();

/* ============================================================
   二、加载手部模型
   ============================================================ */
function setStatus(text, kind = "") {
  els.loadStatusText.textContent = text;
  els.loadStatus.classList.toggle("is-ready", kind === "ready");
  els.loadStatus.classList.toggle("is-error", kind === "error");
}

async function fetchModelBytesFrom(url, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(); } catch (_) {} }, timeoutMs);
  try {
    const resp = await fetch(url, { signal: ac.signal, cache: "default" });
    if (!resp || !resp.ok) throw new Error("HTTP_" + (resp && resp.status));
    const total = Number(resp.headers.get("content-length")) || 7819105;
    if (!resp.body || !resp.body.getReader) {
      const b = new Uint8Array(await resp.arrayBuffer());
      if (b.length < 5000000) throw new Error("BAD_SIZE");
      return b;
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let loaded = 0;
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      chunks.push(r.value);
      loaded += r.value.length;
      const ratio = Math.min(1, loaded / total);
      modelProgressText = "下载手势模型 " + Math.round(ratio * 100) + "%";
    }
    const out = new Uint8Array(loaded);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    if (out.length < 5000000) throw new Error("BAD_SIZE");
    return out;
  } finally {
    clearTimeout(timer);
  }
}
function getModelBytes() {
  if (cachedModelBytes && cachedModelBytes.length > 5000000) return Promise.resolve(cachedModelBytes);
  if (!modelBytesPromise) {
    modelBytesPromise = (async () => {
      const cdn = "https://cdn.jsdelivr.net/gh/yanglingyun520/yanglingyun520.github.io@main/hand_landmarker.task";
      try {
        const b = await fetchModelBytesFrom(cdn, 18000);
        cachedModelBytes = b;
        return b;
      } catch (e) {
        console.warn("CDN 模型下载未完成，切同源", e && e.message);
        modelProgressText = "切换线路下载手势模型…";
        const b2 = await fetchModelBytesFrom("./hand_landmarker.task", 30000);
        cachedModelBytes = b2;
        return b2;
      }
    })().catch(e => { modelBytesPromise = null; throw e; });
  }
  return modelBytesPromise;
}

async function createHlWithTimeout(vision, bytes, delegate, ms) {
  const opts = {
    baseOptions: { modelAssetBuffer: bytes, delegate },
    numHands: 2,
    runningMode: "VIDEO",
    minHandDetectionConfidence: 0.25,
    minHandPresenceConfidence: 0.3,
    minTrackingConfidence: 0.35,
  };
  return createLandmarkerTracked(HandLandmarker.createFromOptions(vision, opts), ms, "create_" + delegate);
}

async function loadHandModel() {
  modelOk = false;
  modelProgressText = "准备手势组件…";
  const bundleOk = await loadVisionBundle();
  if (!bundleOk) {
    modelProgressText = "";
    setStatus("手势组件加载失败 · 点「手势」重试", "error");
    return false;
  }
  let bytes;
  try {
    bytes = await getModelBytes();
  } catch (e) {
    modelProgressText = "";
    setStatus("模型下载失败 · 点「手势」重试", "error");
    return false;
  }
  const cdnWasm = "https://cdn.jsdelivr.net/gh/yanglingyun520/yanglingyun520.github.io@main/vendor/mediapipe/wasm";
  // CDN 优先：GitHub Pages 对大 wasm 文件偶发 503 限流，jsDelivr 实测 2.5~4 秒下完
  const wasmBases = [cdnWasm, "./vendor/mediapipe/wasm"];
  modelFailed = false;
  for (let i = 0; i < wasmBases.length; i++) {
    const base = wasmBases[i];
    try {
      modelProgressText = "引擎加载中…";
      const vision = await withTimeout(FilesetResolver.forVisionTasks(base), 18000, "wasm_resolve");
      try {
        modelProgressText = "手势启动中…";
        handLandmarker = await createHlWithTimeout(vision, bytes, "GPU", 20000);
      } catch (eg) {
        if (!handLandmarker) {
          console.warn("GPU 引擎初始化失败/超时，回退 CPU", eg && eg.message);
          modelProgressText = "兼容模式启动…";
          const visionCpu = await withTimeout(FilesetResolver.forVisionTasks(base), 18000, "wasm_resolve_cpu");
          handLandmarker = await createHlWithTimeout(visionCpu, bytes, "CPU", 20000);
        }
      }
      if (handLandmarker) {
        modelOk = true;
        modelProgressText = "";
        setStatus("手势识别已就绪", "ready");
        return true;
      }
    } catch (err) {
      handLandmarker = null;
      console.warn("WASM 源加载失败，换下一个源", base, err && err.message);
      modelProgressText = "切换线路重试…";
    }
  }
  modelProgressText = "";
  modelOk = false;
  modelFailed = true;
  setStatus("手势模型加载失败 · 点「手势」可重试", "error");
  return false;
}
// 页面空闲时悄悄把 CDN 上的模型与 WASM 文件拉进浏览器 HTTP 缓存（不跑推理、不占 GPU），点进去时加载快一倍
(function warmVisionHttpCache() {
  setTimeout(() => {
    const base = "https://cdn.jsdelivr.net/gh/yanglingyun520/yanglingyun520.github.io@main";
    const urls = [
      base + "/hand_landmarker.task",
      base + "/vendor/mediapipe/wasm/vision_wasm_internal.wasm",
      base + "/vendor/mediapipe/wasm/vision_wasm_nosimd_internal.wasm",
    ];
    urls.forEach((u) => {
      try {
        fetch(u, { cache: "force-cache", mode: "cors" }).then(r => { if (r && r.ok) return r.arrayBuffer(); return null; }).catch(() => {});
      } catch (_) {}
    });
  }, 3000);
})();
setStatus("星光已就绪 · 只为你点亮", "ready");

/* ============================================================
   三、手势分类
   ============================================================ */
const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16],
  [13,17],[17,18],[18,19],[19,20],[0,17],
];

function d3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
}
function angleAt(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y, v1z = (a.z || 0) - (b.z || 0);
  const v2x = c.x - b.x, v2y = c.y - b.y, v2z = (c.z || 0) - (b.z || 0);
  const m = (Math.hypot(v1x, v1y, v1z) * Math.hypot(v2x, v2y, v2z)) || 1e-6;
  return Math.acos(clamp((v1x * v2x + v1y * v2y + v1z * v2z) / m, -1, 1)) * 180 / Math.PI;
}

function classifyHand(lm, handIdx) {
  const wrist = lm[0];
  const scale = Math.max(d3(wrist, lm[9]), 0.03);
  const fingers = [[5,6,7,8], [9,10,11,12], [13,14,15,16], [17,18,19,20]];
  const exts = [];
  const wristRatios = [];
  let total = 0;
  for (const [mcp, pip, dip, tip] of fingers) {
    // 纯三维长度比，天然免疫手掌朝向与二维透视旋转
    const lenBone = d3(lm[mcp], lm[pip]) + d3(lm[pip], lm[dip]) + d3(lm[dip], lm[tip]);
    const straight = lenBone > 1e-5 ? d3(lm[mcp], lm[tip]) / lenBone : 0;
    const strExt = clamp((straight - 0.52) / 0.36);
    const rW = d3(lm[tip], wrist) / Math.max(d3(lm[mcp], wrist), 1e-4);
    wristRatios.push(rW);
    const wrExt = clamp((rW - 1.02) / 0.62);
    const e = clamp(strExt * 0.5 + wrExt * 0.5);
    exts.push(e);
    total += e;
  }
  const openness = total / 4;
  const idx = exts[0];
  const othersAvg = (exts[1] + exts[2] + exts[3]) / 3;
  const indexBend = angleAt(lm[5], lm[6], lm[8]);
  const tipD = [8, 12, 16, 20].map((i) => d3(lm[i], wrist));
  const indexReach = tipD[0] / ((tipD[1] + tipD[2] + tipD[3]) / 3 + 1e-6);
  const thumbOpen = (d3(lm[4], lm[17]) / scale) > 0.9;
  const pinchRatio = d3(lm[4], lm[8]) / scale;
  const tHand = performance.now();

  // ① 握拳铁律：食指尖离手腕很近（rW < 1.06）且中指也未充分伸出（rW < 1.35）→ 一定是握拳/收拳
  const fistRaw = wristRatios[0] < 1.06 && wristRatios[1] < 1.36;
  const wasFist = !!fistStates[handIdx];
  let fist = wasFist ? (wristRatios[0] < 1.12 && wristRatios[1] < 1.42) : fistRaw;
  if (fistRaw) fistSince[handIdx] = tHand;
  else if (wasFist && tHand - fistSince[handIdx] > 200) fist = false;
  fistStates[handIdx] = fist;

  // ② OK：拇指食指尖贴拢 + 中无小三指伸出 + 食指未蜷回手腕
  const okStrict = !fist && pinchRatio < 0.42 && exts[1] > 0.66 && exts[2] > 0.66 && exts[3] > 0.62 && wristRatios[0] > 1.12;
  const okLoose = !fist && pinchRatio < 0.56 && exts[1] > 0.56 && exts[2] > 0.56 && exts[3] > 0.52 && wristRatios[0] > 1.1;
  const wasOk = okStates[handIdx];
  let ok = wasOk ? okLoose : okStrict;
  if (okStrict) okSince[handIdx] = tHand;
  else if (wasOk && tHand - okSince[handIdx] > HYST_HOLD_MS) ok = false;
  okStates[handIdx] = ok;

  // ③ 手指比心 🫰：拇指食指尖靠近交叉（pr<0.62 掌长）+ 食指抬起（rW>1.28）+ 中无小收拢（rW均值<1.4）
  const midRingAvgR = (wristRatios[1] + wristRatios[2]) / 2;
  const heartStrict = !fist && !ok && pinchRatio < 0.62 && wristRatios[0] > 1.28 && midRingAvgR < 1.42 && wristRatios[2] < 1.38;
  const heartLoose = !fist && !ok && pinchRatio < 0.74 && wristRatios[0] > 1.22 && midRingAvgR < 1.55;
  const wasHeart = heartStates[handIdx];
  let heart = wasHeart ? heartLoose : heartStrict;
  if (heartStrict) heartSince[handIdx] = tHand;
  else if (wasHeart && tHand - heartSince[handIdx] > 320) heart = false;
  heartStates[handIdx] = heart;

  // ④ 伸食指：食指充分伸直（rW>1.45 & str 高）且明显比其余三指伸出，且拇指未贴近食指尖（排除比心）
  const pointOk = !fist && !ok && !heart && indexBend > 138 && wristRatios[0] > 1.45 && indexReach > 1.26 && pinchRatio > 0.66;
  const pointKeep = !fist && !ok && !heart && indexBend > 126 && wristRatios[0] > 1.38 && indexReach > 1.16 && pinchRatio > 0.6;
  const wasPoint = pointStates[handIdx];
  let point = wasPoint ? pointKeep : pointOk;
  if (pointOk) pointSince[handIdx] = tHand;
  else if (wasPoint && tHand - pointSince[handIdx] > HYST_HOLD_MS) point = false;
  pointStates[handIdx] = point;

  // ⑤ 捏合：拇指食指尖贴近（非握拳非OK非比心）
  const pinchStrict = !fist && !ok && !heart && pinchRatio < 0.36 && wristRatios[0] > 1.15 && wristRatios[1] > 1.25;
  const wasPinch = pinchStates[handIdx];
  let pinch = wasPinch ? (pinchRatio < 0.5 && !fist && !ok && !heart && wristRatios[0] > 1.12) : pinchStrict;
  if (pinchStrict) pinchSince[handIdx] = tHand;
  else if (wasPinch && tHand - pinchSince[handIdx] > HYST_HOLD_MS) pinch = false;
  pinchStates[handIdx] = pinch;

  if (fist) { ok = false; point = false; pinch = false; heart = false; }
  if (heart) { ok = false; point = false; pinch = false; }
  if (ok) { point = false; pinch = false; heart = false; }
  okStates[handIdx] = ok;
  heartStates[handIdx] = heart;

  const cx = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
  const cy = (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5;
  const ax = lm[17].x - lm[5].x, ay = lm[17].y - lm[5].y;
  const bx = lm[9].x - lm[0].x, by = lm[9].y - lm[0].y;
  const angleH = Math.atan2(ay, ax);
  const angleL = Math.atan2(by, bx) - Math.PI / 2;
  let diff = angleL - angleH;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const palmAngle = angleH + diff * 0.5;

  return {
    openness, pinch, point, ok, heart, fist, indexBend, indexReach, palmAngle, exts, thumbOpen, pinchRatio,
    palm: { x: cx, y: cy },
    pinchPoint: { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 },
    index: { x: lm[8].x, y: lm[8].y },
    pip8: lm[6], mcp8: lm[5], dip8: lm[7], thumbTip: lm[4],
  };
}

function updateGesture(results) {
  const list = results.landmarks || [];
  currentLandmarks = list;
  gesture.handCount = list.length;
  gesture.handPresent = list.length > 0;

  if (list.length === 0) {
    smoothOpenness += (0 - smoothOpenness) * 0.2;
    smoothScale += (1 - smoothScale) * 0.15;
    smoothSpin += (0 - smoothSpin) * 0.2;
    gesture.openness = smoothOpenness;
    gesture.fist = false;
    gesture.pinch = false;
    gesture.point = false;
    gesture.scale = smoothScale;
    gesture.spin = smoothSpin;
    gesture.spinActive = false;
    gesture.ok = false;
    gesture.heart = false;
    okPrev = false;
    heartPrev = false;
    heartHoldUntil = 0;
    lastPalmAngle = null;
    pointStates[0] = pointStates[1] = false;
    pinchStates[0] = pinchStates[1] = false;
    fistStates[0] = fistStates[1] = false;
    okStates[0] = okStates[1] = false;
    heartStates[0] = heartStates[1] = false;
    heartSince[0] = heartSince[1] = 0;
    pointSince[0] = pointSince[1] = 0;
    pinchSince[0] = pinchSince[1] = 0;
    okSince[0] = okSince[1] = 0;
    gesture.pathActive = false;
    gesture.mode = "idle";
    renderDebug("未检测到手\n把手伸到摄像头前试试");
    return list;
  }

  const hs = list.map((lm, i) => classifyHand(lm, i));
  for (let i = hs.length; i < 2; i++) { pinchStates[i] = false; pointStates[i] = false; okStates[i] = false; heartStates[i] = false; fistStates[i] = false; }

  // 平滑张合度与缩放，消除识别抖动；握拳时快速收拢到聚树区间，张开时顺畅绽放
  const fistNow = hs.some(h => h.fist);
  gesture.fist = fistNow;
  const rawOpenness = fistNow ? Math.min(0.06, hs.reduce((s, h) => s + h.openness, 0) / hs.length) : hs.reduce((s, h) => s + h.openness, 0) / hs.length;
  smoothOpenness += (rawOpenness - smoothOpenness) * (fistNow ? 0.55 : 0.34);
  gesture.openness = smoothOpenness;
  const okNow = hs.some(h => h.ok);
  // 双手比心 🫶：两拇指尖相碰、两食指尖相碰、两腕分开（在上围出爱心轮廓）
  let twoHandHeart = false;
  if (list.length >= 2) {
    const A = list[0], B = list[1];
    const sc = (Math.max(dist2(A[0], A[9]), 0.02) + Math.max(dist2(B[0], B[9]), 0.02)) / 2;
    const thumbGap = dist2(A[4], B[4]) / sc;
    const idxGap = dist2(A[8], B[8]) / sc;
    const wristGap = dist2(A[0], B[0]) / sc;
    const palmGap = dist2(hs[0].palm, hs[1].palm) / sc;
    twoHandHeart = thumbGap < 0.62 && idxGap < 0.75 && wristGap > 0.75 && palmGap < 2.6;
  }
  const tHeartNow = now();
  const oneHandHeart = hs.some(h => h.heart);
  const heartCandidate = oneHandHeart || twoHandHeart;
  if (heartCandidate) heartHoldUntil = tHeartNow + 260;
  const heartNow = heartCandidate || (gentleHeartActive && tHeartNow < heartHoldUntil);
  gentleHeartActive = heartNow;

  // 温柔比心：只给树形微拢 + 小情话 + 一小簇迷你粉心，绝不累加 heartPulse（不触发3D大爱心爆发）、绝不自动弹情书
  gesture.pinch = hs.some(h => h.pinch) && !okNow && !heartNow;
  gesture.point = hs.some(h => h.point) && !okNow && !heartNow;
  gesture.ok = okNow && !heartNow;
  gesture.heart = heartNow;

  const heartEdge = heartNow && !heartPrev;
  heartPrev = heartNow;
  if (heartEdge) {
    const lmModalOpen = !!(document.getElementById("love-letter-modal") && document.getElementById("love-letter-modal").classList.contains("is-open"));
    const vOpen = !!(els.viewer && (els.viewer.classList.contains("is-open") || els.viewer.classList.contains("is-visible")));
    if (!lmModalOpen && !vOpen) {
      if (tHeartNow - heartMoteAt > 2100) {
        heartMoteAt = tHeartNow;
        try { window.__loveFx && window.__loveFx.playHeartFeedback && window.__loveFx.playHeartFeedback(); } catch (e) {}
      }
      if (tHeartNow > heartCooldownUntil) {
        heartCooldownUntil = tHeartNow + 6800;
        let qi = Math.floor(Math.random() * HEART_QUOTES.length);
        if (qi === lastHeartQuoteIdx) qi = (qi + 1) % HEART_QUOTES.length;
        lastHeartQuoteIdx = qi;
        try { showWishQuote(HEART_QUOTES[qi], true); } catch (e) {}
      }
    }
  }

  // OK 手势：从无到有时发一次脉冲（带冷却，避免持续触发）
  // 接管模式下交给 ML 层的边沿触发，这里跳过，避免同一手势触发两次文案
  const tOk = now();
  const mlDriving = learnConfig.takeover && !learnConfig.previewMode;
  if (okNow && !okPrev && tOk > okCooldownUntil && !mlDriving) {
    gesture.okPulse++;
    okCooldownUntil = tOk + 2600;
  }
  okPrev = okNow;

  // 主导手：优先正在指向的，其次捏合的
  let pointerIdx = hs.findIndex(h => h.point);
  if (pointerIdx < 0) pointerIdx = hs.findIndex(h => h.pinch);
  if (pointerIdx < 0) pointerIdx = 0;
  leadHandIdx = pointerIdx;
  const pointer = hs[pointerIdx] || hs[0];
  const pincer = hs.find(h => h.pinch) || pointer;
  const okHand = hs.find(h => h.ok) || pointer;

  // —— 手掌顺/逆时针旋转 → 角速度 ——
  // 用「手腕(0)→中指根(9)」主轴与「食指根(5)→小指根(17)」横轴的组合角，
  // 比单用横轴更稳定；逐帧差分（处理 ±π 跨界）后做对称增益与快速平滑。
  const tNow = now();
  const pa = pointer.palmAngle;
  let spinActive = false;
  const gapMs = tNow - lastPalmAngleTime;
  if (lastPalmAngle !== null && gapMs > 0 && gapMs < 300 && Number.isFinite(pa) && Number.isFinite(lastPalmAngle)) {
    let d = pa - lastPalmAngle;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) > 0.012) {
      const dtSec = clamp(gapMs / 1000, 0.016, 0.28);
      const SPIN_GAIN = 2.1;
      let rawSpin = clamp((d / dtSec) * SPIN_GAIN, -3.2, 3.2);
      if (Math.abs(rawSpin) < 0.22) rawSpin = 0;
      // 镜像：屏幕左右翻转，旋转方向反向符合直觉
      smoothSpin += (-rawSpin - smoothSpin) * 0.55;
      spinActive = Math.abs(rawSpin) > 0;
    } else {
      smoothSpin *= 0.84;
    }
  } else if (gapMs >= 300) {
    smoothSpin *= 0.8;
  }
  if (!Number.isFinite(smoothSpin)) smoothSpin = 0;
  // 旋转与「食指主导」手势互斥：
  //   伸食指 / 捏合 / OK 时，掌心角度的变化不该被当成「旋掌」，
  //   避免「明明是伸食指却被识别成向右旋转」。
  const pointSteerOn = gesture.point && !gesture.ok && !gesture.heart;
  const indexLeading = (gesture.point || gesture.pinch || gesture.ok || gesture.heart);
  if (gesture.pinch || gesture.ok || gesture.heart) { smoothSpin = 0; spinActive = false; }
  else if (!spinActive && !pointSteerOn) { smoothSpin *= 0.94; }
  lastPalmAngle = pa;
  lastPalmAngleTime = tNow;

  // 镜像到用户看到的画面（mx 同时兼容坐标对象和纯数字，杜绝 NaN）
  const mx = (p) => 1 - (p && typeof p === "object" ? p.x : p);
  gesture.indexX = mx(pointer.index);
  gesture.indexY = Number.isFinite(pointer.index.y) ? pointer.index.y : 0.5;
  gesture.pointX = mx(pointer.index);
  gesture.pointY = gesture.indexY;
  gesture.pinchX = mx(pincer.pinchPoint);
  gesture.pinchY = Number.isFinite(pincer.pinchPoint && pincer.pinchPoint.y) ? pincer.pinchPoint.y : 0.5;
  gesture.palmX = mx(pointer.palm);
  gesture.palmY = Number.isFinite(pointer.palm && pointer.palm.y) ? pointer.palm.y : 0.5;

  // 指尖牵引：伸食指时指尖偏左/偏右温柔带动树转动
  if (pointSteerOn && !spinActive) {
    const steer = clamp((0.5 - gesture.pointX) * 2.8, -1.4, 1.4);
    smoothSpin += (steer - smoothSpin) * 0.35;
  }
  if (!Number.isFinite(smoothSpin)) smoothSpin = 0;
  gesture.spin = smoothSpin;
  gesture.spinActive = (Math.abs(smoothSpin) > 0.1 && !indexLeading) || pointSteerOn;
  if (!gesture.spinActive) gesture.spin = 0;

  // 双手：手掌间距 → 整体缩放；单手：张合度 → 轻微缩放（均平滑）
  let rawScale;
  if (hs.length >= 2) {
    const span = dist2(hs[0].palm, hs[1].palm);
    rawScale = lerp(0.72, 1.62, smoothstep(0.12, 0.68, span));
  } else {
    rawScale = 0.82 + 0.36 * gesture.openness;
  }
  if (heartNow) rawScale = 1.0;   // 比心时双手靠近，不触发树缩小
  smoothScale += (rawScale - smoothScale) * 0.18;
  gesture.scale = smoothScale;

  // 手掌运动路径
  if (Number.isFinite(gesture.palmX) && Number.isFinite(gesture.palmY)) {
    gesture.palmPath.push({ x: gesture.palmX, y: gesture.palmY, t: now() });
  }
  const cutoff = now() - 1400;
  while (gesture.palmPath.length && gesture.palmPath[0].t < cutoff) gesture.palmPath.shift();
  if (gesture.palmPath.length > 48) gesture.palmPath.shift();
  gesture.pathActive = gesture.palmPath.length > 3;

  // 模式优先级：比心 > OK > 指向 > 捏合 > 旋转 > 握拳/张开
  gesture.mode = gesture.heart ? "heart"
    : gesture.ok ? "ok"
    : gesture.point ? "point"
    : gesture.pinch ? "pinch"
    : gesture.spinActive ? "spin"
    : (gesture.fist || gesture.openness < 0.26) ? "fist"
    : "open";

  if (debugOn) {
    const fmt = (h, i) => `手${i} 指[${h.exts.map(e => e.toFixed(2)).join(" ")}] ` +
      `弯${h.indexBend.toFixed(0)}° 伸距${(h.indexReach || 0).toFixed(2)} ` +
      `圈${h.pinchRatio.toFixed(2)} ` +
      `${h.point ? "●指" : "○"}${h.pinch ? "捏" : ""}${h.ok ? "OK" : ""}${h.heart ? "♥心" : ""} 张${h.openness.toFixed(2)}`;
    const lines = hs.map(fmt);
    lines.push(`→ 模式 ${gesture.mode}  指${gesture.point ? "✓" : "✗"} OK${gesture.ok ? "✓" : "✗"} 心${gesture.heart ? "✓" : "✗"} 旋${gesture.spin.toFixed(2)}`);
    lines.push(`OK: 中无小三指>0.52 + 拇指食指成圈`);
    lines.push(`指: 弯>145° 伸距>1.22`);
    renderDebug(lines.join("\n"));
  }

  return list;
}

/* ============================================================
   四、2D 绘制：手部骨架 + 手掌轨迹
   ============================================================ */
function drawOverlay(landmarksList) {
  const w = els.overlay.width, h = els.overlay.height;
  overlayCtx.clearRect(0, 0, w, h);
  const accent = gesture.pinch ? "#ffe6a8" : gesture.point ? "#bfe9d3" : "#f0d9a6";

  landmarksList.forEach((lm, hi) => {
    overlayCtx.strokeStyle = accent;
    overlayCtx.globalAlpha = 0.85;
    overlayCtx.lineWidth = Math.max(2, w / 420);
    overlayCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      overlayCtx.beginPath();
      overlayCtx.moveTo(lm[a].x * w, lm[a].y * h);
      overlayCtx.lineTo(lm[b].x * w, lm[b].y * h);
      overlayCtx.stroke();
    }
    for (const p of lm) {
      overlayCtx.beginPath();
      overlayCtx.arc(p.x * w, p.y * h, Math.max(2.4, w / 340), 0, Math.PI * 2);
      overlayCtx.fillStyle = "rgba(255,232,184,0.9)";
      overlayCtx.fill();
    }
    // 捏合高亮圈
    if (pinchStates[hi]) {
      const x = (lm[4].x + lm[8].x) / 2 * w;
      const y = (lm[4].y + lm[8].y) / 2 * h;
      overlayCtx.beginPath();
      overlayCtx.arc(x, y, 18, 0, Math.PI * 2);
      overlayCtx.strokeStyle = "rgba(255,226,160,0.9)";
      overlayCtx.lineWidth = 2;
      overlayCtx.stroke();
    }
    overlayCtx.globalAlpha = 1;
  });
}

function resizeTrail() {
  const dpr = 1; // 全屏轨迹层用 1x 分辨率绘制，省去 3/4 的透明画布清理开销
  els.trail.width = Math.floor(window.innerWidth * dpr);
  els.trail.height = Math.floor(window.innerHeight * dpr);
  els.trail.style.width = window.innerWidth + "px";
  els.trail.style.height = window.innerHeight + "px";
  trailCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resizeTrail);
resizeTrail();

// 全屏视觉：手掌轨迹 + 手部骨架 + 食指指尖准星（镜像坐标，与用户视角一致）
function drawTrail() {
  const W = window.innerWidth, H = window.innerHeight;
  trailCtx.clearRect(0, 0, W, H);

  // —— 手掌运动轨迹 ——
  const path = gesture.palmPath;
  if (path.length >= 3) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const age = clamp((now() - b.t) / 1400);
      const alpha = (1 - age) * 0.5;
      if (alpha <= 0) continue;
      if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
      trailCtx.beginPath();
      trailCtx.moveTo(a.x * W, a.y * H);
      trailCtx.lineTo(b.x * W, b.y * H);
      trailCtx.strokeStyle = `rgba(255,220,150,${alpha})`;
      trailCtx.lineWidth = (1 - age) * 5 + 1;
      trailCtx.lineCap = "round";
      trailCtx.stroke();
    }
    const last = path[path.length - 1];
    if (last && Number.isFinite(last.x) && Number.isFinite(last.y)) {
      const g = trailCtx.createRadialGradient(last.x * W, last.y * H, 0, last.x * W, last.y * H, 26);
      g.addColorStop(0, "rgba(255,232,180,0.42)");
      g.addColorStop(1, "rgba(255,200,120,0)");
      trailCtx.fillStyle = g;
      trailCtx.beginPath();
      trailCtx.arc(last.x * W, last.y * H, 26, 0, Math.PI * 2);
      trailCtx.fill();
    }
  }

  if (!trackingVisible || !currentLandmarks.length) return;

  // media landmark 是摄像头原始坐标（未镜像）；屏幕坐标需 x → 1-x
  const sx = (p) => (1 - p.x) * W;
  const sy = (p) => p.y * H;
  const isPoint = gesture.point;
  const line = isPoint ? "rgba(150,240,205," : "rgba(196,224,255,";
  const dot = isPoint ? "rgba(170,255,220," : "rgba(232,240,255,";

  currentLandmarks.forEach((lm) => {
    // 骨架连线（低透明度，不喧宾夺主）
    trailCtx.strokeStyle = line + "0.32)";
    trailCtx.lineWidth = 2;
    trailCtx.lineCap = "round";
    for (const [a, b] of CONNECTIONS) {
      trailCtx.beginPath();
      trailCtx.moveTo(sx(lm[a]), sy(lm[a]));
      trailCtx.lineTo(sx(lm[b]), sy(lm[b]));
      trailCtx.stroke();
    }
    // 关节小点
    trailCtx.fillStyle = dot + "0.55)";
    for (let i = 0; i < lm.length; i++) {
      trailCtx.beginPath();
      trailCtx.arc(sx(lm[i]), sy(lm[i]), i === 8 ? 3.4 : 2, 0, Math.PI * 2);
      trailCtx.fill();
    }
  });

  // —— 主导手的食指指尖准星 + 指向射线 ——
  const lead = currentLandmarks[0];
  if (lead && lead[8] && lead[0] && Number.isFinite(sx(lead[8])) && Number.isFinite(sy(lead[8]))) {
    const ix = sx(lead[8]), iy = sy(lead[8]);
    const pip = lead[6];
    // 指向射线：从手腕→指尖方向继续延伸（镜像后的方向）
    const wx = sx(lead[0]), wy = sy(lead[0]);
    let dx = ix - wx, dy = iy - wy;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const rayLen = 120;
    const ex = ix + dx * rayLen, ey = iy + dy * rayLen;
    const grad = trailCtx.createLinearGradient(ix, iy, ex, ey);
    grad.addColorStop(0, isPoint ? "rgba(150,240,205,0.55)" : "rgba(196,224,255,0.28)");
    grad.addColorStop(1, "rgba(196,224,255,0)");
    trailCtx.strokeStyle = grad;
    trailCtx.lineWidth = isPoint ? 2.4 : 1.4;
    trailCtx.setLineDash([7, 7]);
    trailCtx.beginPath();
    trailCtx.moveTo(ix, iy);
    trailCtx.lineTo(ex, ey);
    trailCtx.stroke();
    trailCtx.setLineDash([]);

    // 准星呼吸圆环
    const pulse = 0.5 + 0.5 * Math.sin(now() / 240);
    const baseR = isPoint ? 20 : 15;
    const ringColor = isPoint ? "rgba(150,255,215," : "rgba(255,226,170,";
    trailCtx.strokeStyle = ringColor + (0.45 + pulse * 0.4) + ")";
    trailCtx.lineWidth = 2;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, baseR + pulse * 4, 0, Math.PI * 2);
    trailCtx.stroke();
    // 十字刻度
    trailCtx.strokeStyle = ringColor + "0.8)";
    trailCtx.lineWidth = 1.6;
    for (const [x1, y1, x2, y2] of [
      [ix - baseR - 9, iy, ix - baseR + 1, iy],
      [ix + baseR - 1, iy, ix + baseR + 9, iy],
      [ix, iy - baseR - 9, ix, iy - baseR + 1],
      [ix, iy + baseR - 1, ix, iy + baseR + 9],
    ]) {
      trailCtx.beginPath();
      trailCtx.moveTo(x1, y1);
      trailCtx.lineTo(x2, y2);
      trailCtx.stroke();
    }
    // 中心光点
    const cg = trailCtx.createRadialGradient(ix, iy, 0, ix, iy, 10);
    cg.addColorStop(0, isPoint ? "rgba(210,255,235,0.95)" : "rgba(255,240,205,0.9)");
    cg.addColorStop(1, "rgba(255,255,255,0)");
    trailCtx.fillStyle = cg;
    trailCtx.beginPath();
    trailCtx.arc(ix, iy, 10, 0, Math.PI * 2);
    trailCtx.fill();
  }
}

/* ============================================================
   五、UI 状态更新
   ============================================================ */
const trackingLabelEl = document.getElementById("tracking-label");
function updateHUD() {
  if (stream && !handLandmarker) {
    els.gestureTitle.textContent = "摄像头已开 · 手势准备中";
    els.gestureSub.textContent = modelProgressText || "正在准备手势引擎，镜头画面已正常";
    if (trackingLabelEl) trackingLabelEl.textContent = modelFailed ? "点右上「手势」重试" : ("准备中·" + (modelProgressText || "加载…"));
    if (els.handCount) els.handCount.textContent = "--";
    els.cameraPanel.classList.remove("is-tracking");
    if (els.videoPlaceholder) els.videoPlaceholder.style.opacity = "0";
    return;
  }
  if (trackingLabelEl) {
    if (!gesture.handPresent) trackingLabelEl.textContent = "伸手进镜头试试";
    else {
      const map = { fist: "已识别·握拳", open: "已识别·张开", ok: "已识别·OK", heart: "已识别·比心", point: "已识别·指尖", pinch: "已识别·捏合", spin: "已识别·旋掌", idle: "已识别·跟手" };
      trackingLabelEl.textContent = map[gesture.mode] || "已识别·跟手";
    }
  }
  const label = {
    idle: ["等待手势", "张开手掌，让树在光里舒展", 0.15],
    fist: ["握拳 · 聚合", "星光收拢，化作一棵圣诞树", 1 - gesture.openness],
    open: ["张开 · 绽放", "双手开合，缩放并扩散这棵树", gesture.openness],
    pinch: ["捏合 · 悬浮", "星光悬停散开，看着这棵树", 0.9],
    spin: ["旋掌 · 转动", "顺 / 逆时针转动手掌，让树旋转", 0.7],
    point: ["指尖 · 牵引", "食指牵引星光，让光随笔尖流动", 1],
    ok: ["OK · 心愿", "星光四散，一句只给你的话", 1],
    heart: ["比心 · 爱你", "收到小咩的爱心啦，送你一句悄悄话", 1],
  }[gesture.mode] || ["等待手势", "", 0.2];

  if (els.gestureTitle.textContent !== label[0]) els.gestureTitle.textContent = label[0];
  if (els.gestureSub.textContent !== label[1]) els.gestureSub.textContent = label[1];
  const meterVal = Math.round(clamp(label[2], 0.08, 1) * 20) / 20;
  if (updateHUD._lastMeter !== meterVal) {
    updateHUD._lastMeter = meterVal;
    els.gestureMeter.style.transform = `scaleX(${meterVal})`;
  }

  const dockMode = gesture.mode === "pinch" ? "open" : (gesture.mode === "point" ? "spin" : gesture.mode);
  if (updateHUD._lastDockMode !== dockMode) {
    updateHUD._lastDockMode = dockMode;
    els.gestureDock.querySelectorAll(".gesture-item").forEach(item => {
      item.classList.toggle("is-active", item.dataset.gesture === dockMode);
    });
  }

  const hcText = gesture.handCount + " / 2";
  if (els.handCount.textContent !== hcText) els.handCount.textContent = hcText;
  els.cameraPanel.classList.toggle("is-tracking", gesture.handPresent);
  if (els.videoPlaceholder) els.videoPlaceholder.style.opacity = (stream && els.webcam.classList.contains("is-playing")) ? "0" : (gesture.handPresent ? "0" : "1");
}

/* ============================================================
   六、照片查看器常量
   ============================================================ */
const VIEWER_SHOW_MS = 3000;   // 大图展示多久后自动关闭

/* ============================================================
   六·五、OK 手势 —— 粒子四散 + 中央随机文案
   ============================================================ */
// 小众、简洁、克制的高级短句（中文 + 一句英文落款）
const WISHES = [
  ["小咩，圣诞快乐，我爱你", "merry christmas"],
  ["想一直陪你不是情话，是实话", "always with you"],
  ["以后的每个圣诞，都想和你一起过", "every christmas with you"],
  ["和你在一起不是一阵子，是一辈子", "not a while, a lifetime"],
  ["小狗不会说漂亮话，小狗只知道爱你", "puppy loves you"],
  ["如果你愿意，我可以永远是你的圣诞老人", "your santa forever"],
  ["其实我哪懂圣诞节，我只是想找个理由见你", "just want to see you"],
  ["把麋鹿挂在圣诞树上，把你放在我心上", "keep you in my heart"],
  ["世界上哪有圣诞老人，礼物都是来自爱你的人", "love makes gifts"],
  ["这个圣诞没等到雪，但希望能等到你", "wishing for you"],
];

const HEART_QUOTES = [
  ["小咩，我也爱你", "love you more"],
  ["收到小咩的爱心啦", "got your heart"],
  ["做你一辈子的小狗狗", "your puppy forever"],
  ["好想现在就抱抱你", "wish I could hold you now"],
  ["我爱你，不止今天", "love you every day"],
  ["你比个心，我能开心一整天", "smiling all day"],
  ["我的心早就是你的啦", "my heart is yours"],
];

function showWishQuote(customQuote = null, keepTree = false) {
  if (wishAnimating) return;
  const pool = customQuote ? [customQuote] : WISHES;
  let i = Math.floor(Math.random() * pool.length);
  if (!customQuote && i === lastWishIndex) i = (i + 1) % pool.length;
  lastWishIndex = i;
  const [zh, en] = pool[i];
  els.wishQuoteText.textContent = zh;
  els.wishQuoteEn.textContent = en;
  wishAnimating = true;
  gesture.wishActive = !keepTree;     // OK 文案让粒子隐去；比心保留树与爱心一起闪耀
  els.wishQuote.classList.toggle("is-heart", !!keepTree);

  const q = els.wishQuote;
  const text = els.wishQuoteText;
  const enEl = els.wishQuoteEn;
  const orn = q.querySelector(".wish-quote__ornament");
  [q, text, enEl, orn].forEach(el => { el.getAnimations().forEach(a => a.cancel()); });

  q.classList.add("is-visible");
  const ease = "cubic-bezier(0.16,1,0.3,1)";
  q.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: ease, fill: "forwards" });
  orn.animate([
    { opacity: 0, transform: "scaleX(0.4)" },
    { opacity: 1, transform: "scaleX(1)" },
  ], { duration: 900, delay: 120, easing: ease, fill: "forwards" });
  text.animate([
    { opacity: 0, transform: "translateY(22px)", filter: "blur(12px)", letterSpacing: "0.32em" },
    { opacity: 1, transform: "translateY(0)", filter: "blur(0)", letterSpacing: "0.16em" },
  ], { duration: 1100, delay: 180, easing: ease, fill: "forwards" });
  enEl.animate([
    { opacity: 0, transform: "translateY(10px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 560, easing: ease, fill: "forwards" });

  setTimeout(() => {
    q.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: "ease-in", fill: "forwards" });
    text.animate([
      { opacity: 1, transform: "translateY(0)", filter: "blur(0)" },
      { opacity: 0, transform: "translateY(-18px)", filter: "blur(10px)" },
    ], { duration: 900, easing: "ease-in", fill: "forwards" });
    setTimeout(() => {
      q.classList.remove("is-visible");
      q.classList.remove("is-heart");
      wishAnimating = false;
      gesture.wishActive = false;    // 文案收起，粒子平滑恢复
    }, 900);
  }, 3600);
}

let lastOkPulse = 0;
function watchOkPulse() {
  if (gesture.okPulse !== lastOkPulse) {
    lastOkPulse = gesture.okPulse;
    showWishQuote();
  }
}
// 不开摄像头时（如点小卡片触发爱心）也能弹出甜甜短句；函数按计数差幂等执行，不会重复触发
setInterval(watchOkPulse, 160);

/* ============================================================
   七、大图查看器（每张照片不同的过渡动效）
   ============================================================ */
const VIEWER_ENTRANCES = [
  (el) => el.animate([
    { opacity: 0, transform: "translateY(60px) scale(0.6) rotate(-8deg)", filter: "blur(14px)" },
    { opacity: 1, transform: "translateY(0) scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 900, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateY(90deg) scale(0.8)" },
    { opacity: 1, transform: "perspective(1200px) rotateY(0) scale(1)" },
  ], { duration: 950, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "scale(0.2) rotate(180deg)", filter: "blur(8px)" },
    { opacity: 1, transform: "scale(1) rotate(0)", filter: "blur(0)" },
  ], { duration: 1000, easing: "cubic-bezier(0.34,1.56,0.64,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateX(-120px) rotate(-12deg)" },
    { opacity: 1, transform: "translateX(0) rotate(0)" },
  ], { duration: 850, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "translateY(-70px) scale(1.25)", filter: "blur(10px)" },
    { opacity: 1, transform: "translateY(0) scale(1)", filter: "blur(0)" },
  ], { duration: 880, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" }),
  (el) => el.animate([
    { opacity: 0, transform: "perspective(1200px) rotateX(-85deg) scale(0.7)" },
    { opacity: 1, transform: "perspective(1200px) rotateX(0) scale(1)" },
  ], { duration: 980, easing: "cubic-bezier(0.22,1,0.36,1)", fill: "forwards" }),
];

function openViewer(rec) {
  if (!rec) return;
  if (viewerState.open && viewerState.id === rec.id) return;
  closeViewer(true);

  els.viewerImage.src = rec.src;
  els.viewerTitle.textContent = rec.caption || "圣诞回忆";
  els.viewerDesc.textContent = rec.desc || (rec.isPortrait ? "我女朋友怎么这么好看，看不够。" : "想和你一直这样好好的。");
  els.viewer.classList.add("is-open");
  root.classList.add("viewer-open");

  const style = rec.id % VIEWER_ENTRANCES.length;
  viewerState.closeAnim?.cancel?.();
  viewerState = { open: true, id: rec.id, anim: null, capAnim: null, closeAnim: null };
  viewerState.anim = VIEWER_ENTRANCES[style](els.viewerCard);
  viewerState.capAnim = els.viewerCard.parentElement.querySelector(".photo-viewer__caption").animate([
    { opacity: 0, transform: "translateY(16px)" },
    { opacity: 1, transform: "translateY(0)" },
  ], { duration: 800, delay: 260, easing: "cubic-bezier(0.16,1,0.3,1)", fill: "forwards" });

  highlightPhoto(rec.id, true);

  // 用户主动点开查看时保持展示，由用户轻点关闭
  clearTimeout(viewerAutoCloseTimer);
}

bus.on("photo:open", (rec) => openViewer(rec));

function closeViewer(silent = false) {
  clearTimeout(viewerAutoCloseTimer);
  if (viewerState.open && !silent) {
    viewerState.closeAnim = els.viewerCard.animate([
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.86)", filter: "blur(6px)" },
    ], { duration: 420, easing: "cubic-bezier(0.4,0,1,1)", fill: "forwards" });
  }
  viewerState.anim?.cancel?.();
  viewerState.capAnim?.cancel?.();
  els.viewerCard.style.opacity = "";
  els.viewerCard.style.transform = "";
  if (viewerState.id !== null) highlightPhoto(viewerState.id, false);
  const keepCloseAnim = viewerState.closeAnim;
  viewerState = { open: false, id: null, anim: null, capAnim: null, closeAnim: keepCloseAnim };
  els.viewer.classList.remove("is-open");
  root.classList.remove("viewer-open");
}

// 手动关闭入口（键盘/无障碍），展示后也会自动关闭
els.viewerClose.addEventListener("click", () => closeViewer());
els.viewer.querySelector(".photo-viewer__backdrop").addEventListener("click", () => closeViewer());

/* ============================================================
   八、回忆面板（照片墙）
   ============================================================ */
function renderMemory() {
  els.memoryList.innerHTML = "";
  photos.forEach((rec, i) => {
    const card = document.createElement("div");
    card.className = "memory-card";
    card.tabIndex = 0;

    const img = document.createElement("img");
    img.src = rec.src;
    img.alt = rec.caption;
    card.appendChild(img);

    const idx = document.createElement("span");
    idx.className = "memory-card__index";
    idx.textContent = String(i + 1).padStart(2, "0");
    card.appendChild(idx);

    const title = document.createElement("span");
    title.className = "memory-card__title";
    title.textContent = rec.caption;
    card.appendChild(title);

    const del = document.createElement("button");
    del.className = "memory-card__remove";
    del.setAttribute("aria-label", "删除照片");
    del.textContent = "×";
    del.addEventListener("click", (e) => { e.stopPropagation(); removePhoto(rec.id); });
    card.appendChild(del);

    const open = () => { closeMemory(); openViewer(rec); };
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    els.memoryList.appendChild(card);
  });
  els.memoryCount.textContent = String(photos.length).padStart(2, "0");
}
bus.on("photo:added", renderMemory);
bus.on("photo:removed", renderMemory);
renderMemory();

function openMemory() {
  els.memoryPanel.classList.add("is-open");
  els.memoryScrim.classList.add("is-open");
  root.classList.add("panel-open");
}
function closeMemory() {
  els.memoryPanel.classList.remove("is-open");
  els.memoryScrim.classList.remove("is-open");
  root.classList.remove("panel-open");
}
els.memoryBtn.addEventListener("click", openMemory);
els.memoryClose.addEventListener("click", closeMemory);
els.memoryScrim.addEventListener("click", closeMemory);

/** 批量添加图片文件 */
function addFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const reader = new FileReader();
    reader.onload = (e) => {
      addPhoto(e.target.result, f.name.replace(/\.[^.]+$/, ""));
      n++;
      if (n === 1) showToast("回忆已落在树上 ✦");
    };
    reader.readAsDataURL(f);
  }
  if (![...files].some(f => f.type.startsWith("image/"))) showToast("请选择图片文件");
}

els.dropzone.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
["dragenter", "dragover"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.add("is-dragging");
}));
["dragleave", "drop"].forEach(ev => els.dropzone.addEventListener(ev, (e) => {
  e.preventDefault(); els.dropzone.classList.remove("is-dragging");
}));
els.dropzone.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

/** 通过“文档”批量插入：每行一个图片链接 / data:image / 本地图片路径 */
els.textAdd.addEventListener("click", () => {
  const text = els.textInput.value.trim();
  if (!text) { showToast("先粘贴图片链接或路径"); return; }
  const tokens = text.split(/[\s,，、;；]+/).filter(Boolean);
  const valid = tokens.filter(t =>
    /^https?:\/\//i.test(t) || /^data:image\//i.test(t) || /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(t)
  );
  if (!valid.length) { showToast("没识别到图片链接，请检查格式"); return; }
  valid.forEach((url, i) => {
    const name = decodeURIComponent(url.split("/").pop() || "").replace(/\?.*/, "").replace(/\.[^.]+$/, "") || `回忆 ${i + 1}`;
    addPhoto(url, name.slice(0, 12));
  });
  els.textInput.value = "";
  showToast(`已从文档插入 ${valid.length} 张照片 ✦`);
});

/* ============================================================
   九、开场 / 摄像头 / 全屏
   ============================================================ */
function hideIntro() { els.intro.classList.add("is-leaving"); }

// 自动把项目根目录里的图片挂到树上（服务器 /api/photos 扫描）。
// 只加载一次；用 url 去重，避免和用户通过面板上传的同名图重复。
let localPhotosLoaded = false;
async function loadLocalPhotos() {
  if (localPhotosLoaded) return;
  localPhotosLoaded = true;
  try {
    const res = await fetch("./photos/manifest.json");
    if (res.ok) {
      const data = await res.json();
      if (data && data.portrait) {
        const p = data.portrait;
        const url = typeof p === "string" ? p : p.url;
        const cap = (typeof p === "object" && p.caption) ? p.caption : "亲爱的小咩";
        if (url) setPortrait(url, cap);
      }
      const list = Array.isArray(data.photos) ? data.photos : [];
      const existing = new Set(photos.map(p => p.src));
      for (const item of list) {
        if (!item || !item.url || existing.has(item.url)) continue;
        const rec = addPhoto(item.url, item.name || "圣诞回忆");
        if (item.desc) rec.desc = item.desc;
        existing.add(item.url);
      }
      return;
    }
  } catch (e) { /* 清单不存在时尝试本地服务 */ }
  try {
    const res = await fetch("./api/photos");
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data.photos) ? data.photos : [];
    if (!list.length) return;
    const existing = new Set(photos.map(p => p.src));
    for (const item of list) {
      if (!item.url || existing.has(item.url)) continue;
      addPhoto(item.url, item.name || "圣诞回忆");
      existing.add(item.url);
    }
  } catch (e) { /* 静默忽略 */ }
}

/* ---- 首次进入引导卡：让新用户一眼学会核心手势 + 找到净屏观赏入口 ---- */
const WELCOME_SEEN_KEY = "xmas-welcome-seen-v1";
let welcomeTimer = null;
function showWelcomeOnce() { /* 专属礼物页不弹教学卡，画面无遮挡 */ }
function dismissWelcome() {
  if (welcomeTimer) { clearTimeout(welcomeTimer); welcomeTimer = null; }
  if (!els.welcomeCard) return;
  els.welcomeCard.classList.remove("is-visible");
  try { localStorage.setItem(WELCOME_SEEN_KEY, "1"); } catch (e) { /* 忽略 */ }
}
if (els.welcomeClose) els.welcomeClose.addEventListener("click", dismissWelcome);

let __giftEntered = false;
let __modelPreloadTimer = null;
let startingCamera = false;
function enterExperience(withCamera) {
  // 点进去的第一时间（同步用户手势内）立刻播放《玻璃》
  try { if (window.__glassMusic) window.__glassMusic.playNow(); } catch (err) {}
  if (__giftEntered && !withCamera) return;
  __giftEntered = true;
  root.classList.add("is-entered");
  els.intro.style.pointerEvents = "none";
  hideIntro();
  els.intro.style.display = "none";
  root.classList.toggle("is-live", withCamera);
  els.cameraPanel.classList.toggle("is-visible", withCamera);
  els.cameraPanel.classList.toggle("is-collapsed", !withCamera);
  // 先让开场瞬间隐藏，再异步初始化3D，避免场景构建阻塞开场导致“卡在封面”
  // 延后 220ms 建 3D：先让 touchend / click 干净派发并启动歌曲播放，避免 WebGL 编译占满主线程把首次播放吞掉
  setTimeout(() => {
    try { bootScene(); } catch (e) { console.warn("bootScene", e); }
    try { loadLocalPhotos(); } catch (e) { console.warn("loadLocalPhotos", e); }
  }, 220);
  showWelcomeOnce();
  // 进入圣诞树后后台静默备好手势模型（不弹摄像头权限、不打扰看树），让她之后点「手势」秒开
  if (!__modelPreloadTimer) {
    __modelPreloadTimer = setTimeout(() => {
      // 进树后后台提前把 CDN 模型与 WASM 引擎完整备好（不申请摄像头权限、不弹窗），她再开摄像头时一抬手就能玩
      if (!modelOk && !stream) ensureModel().then(ok => {
        if (ok && !stream && trackingLabelEl) trackingLabelEl.textContent = "手势引擎已就绪";
      }).catch(() => {});
    }, 1200);
  }
}

async function requestCameraStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("NO_GETUSERMEDIA");
  }
  const gum = (c) => withTimeout(navigator.mediaDevices.getUserMedia(c), 22000, "gum");
  try {
    return await gum({ video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 } }, audio: false });
  } catch (e) {
    if (e && (e.name === "NotAllowedError" || e.name === "SecurityError" || String(e.message || "").startsWith("TIMEOUT_gum"))) throw e;
    return await gum({ video: true, audio: false });
  }
}

function bindStreamLifecycle(s) {
  try {
    s.getVideoTracks().forEach(tr => {
      tr.addEventListener("ended", () => {
        if (stream !== s) return;
        try { s.getTracks().forEach(t => t.stop()); } catch (_) {}
        stream = null;
        root.classList.remove("is-live");
        els.cameraPanel.classList.remove("is-visible", "is-tracking", "is-live");
        els.cameraPanel.classList.add("is-collapsed");
        els.webcam.classList.remove("is-playing");
        try { els.webcam.srcObject = null; } catch (_) {}
        syncCamToggleUI();
        showToast("摄像头已关闭 · 想玩手势再点「手势」", 2600);
      });
    });
  } catch (_) {}
}

async function startCamera() {
  try { if (window.__glassMusic) window.__glassMusic.playNow(); } catch (e) {}
  if (!__giftEntered) { enterExperience(false); dismissWelcome(); }

  // 已经开着摄像头：把小窗展开；若手势模型还没好，继续加载模型（不用重新开摄像头）
  if (stream) {
    els.cameraPanel.classList.add("is-visible", "is-live");
    els.cameraPanel.classList.remove("is-collapsed");
    root.classList.add("is-live");
    startLoop();
    syncCamToggleUI();
    if (handLandmarker) {
      showToast("摄像头已经开着啦 · 伸手到镜头前试试 ✦", 2600);
    } else {
      showToast("镜头画面已开 · 手势引擎加载中…", 2800);
      ensureModel();
    }
    return;
  }

  if (startingCamera) {
    showToast("摄像头开启中，若弹出权限框请点「允许」…", 2800);
    return;
  }
  startingCamera = true;
  syncCamToggleUI();
  const setDemoBtn = (t) => { if (els.startDemo) els.startDemo.textContent = t; };
  setDemoBtn("正在开启摄像头…");
  setStatus("正在请求摄像头权限…");

  try {
    // 同步（await 之前）发起 getUserMedia：保留浏览器用户手势上下文，权限框必定弹
    const s = await requestCameraStream();
    stream = s;
    els.webcam.muted = true;
    els.webcam.setAttribute("playsinline", "");
    els.webcam.setAttribute("webkit-playsinline", "");
    els.webcam.srcObject = s;
    const pp = els.webcam.play();
    if (pp && pp.catch) pp.catch(() => {});
    els.webcam.classList.add("is-playing");
    els.cameraPanel.classList.add("is-live");
    if (els.videoPlaceholder) els.videoPlaceholder.style.opacity = "0";
    lastVideoTime = -1;
    bindStreamLifecycle(s);

    // 立刻进入手势模式：画面先出、手势栏出现，绝不干等模型下载
    enterExperience(true);
    els.cameraPanel.classList.add("is-visible", "is-live");
    els.cameraPanel.classList.remove("is-collapsed");
    startLoop();
    syncCamToggleUI();

    if (!handLandmarker) {
      modelProgressText = modelProgressText || "准备手势引擎…";
      showToast("摄像头开啦 · 手势引擎加载中，马上就能玩 ✦", 3000);
      setDemoBtn("手势模型加载中…");
      ensureModel().then(ok => {
        setDemoBtn("开启摄像头 · 玩手势");
        if (ok && handLandmarker) {
          showToast("手势好啦 · 握拳聚合 / 张开散开 / OK许愿 / 比心试试 ✦", 3600);
        } else {
          showToast("镜头画面正常，手势引擎没加载好：点右上角「手势」重试", 4600);
        }
        syncCamToggleUI();
      });
    } else {
      setDemoBtn("开启摄像头 · 玩手势");
      showToast("摄像头开啦 · 握拳聚合 / 张开散开 / OK许愿 / 比心试试 ✦", 3800);
    }
  } catch (e) {
    console.warn("startCamera error", e);
    const reason = e && e.name;
    const msg = String(e && e.message || "");
    setDemoBtn("开启摄像头 · 玩手势");
    if (reason === "NotAllowedError" || reason === "SecurityError") {
      showToast("摄像头权限被拒了 · 点浏览器地址栏左侧图标允许摄像头后再点「手势」", 5200);
      setStatus("权限未允许 · 允许后点「手势」");
    } else if (msg.indexOf("TIMEOUT_gum") === 0) {
      showToast("摄像头权限请求超时了 · 点右上角「手势」再试一次", 4200);
      setStatus("权限请求超时 · 点「手势」重试");
    } else if (reason === "NotFoundError" || reason === "OverconstrainedError") {
      showToast("没找到可用摄像头设备，看树和情书不受影响", 4200);
      setStatus("未检测到摄像头");
    } else {
      showToast("摄像头暂时没开成，点右上角「手势」再试一次", 4000);
      setStatus("摄像头未开启 · 点「手势」重试");
    }
    if (!__giftEntered) enterExperience(false);
  } finally {
    startingCamera = false;
    syncCamToggleUI();
  }
}

// 封面主按钮与次按钮：都手动进入并开启摄像头（模型后台加载，画面秒出）
els.startCamera.addEventListener("click", (e) => {
  e.preventDefault();
  startCamera();
});
els.startDemo.addEventListener("click", (e) => {
  e.preventDefault();
  startCamera();
});

function syncCamToggleUI() {
  if (!els.cameraToggle) return;
  const on = !!(stream && els.cameraPanel.classList.contains("is-visible"));
  els.cameraToggle.classList.toggle("is-cam-on", on);
  els.cameraToggle.title = on ? "手势追踪中（点击收起/展开小窗）" : "开启摄像头玩手势";
  const sp = els.cameraToggle.querySelector("span");
  if (sp) sp.textContent = on ? "手势开" : (startingCamera ? "开启中" : "手势");
  const qt = document.getElementById("cam-quick-text");
  if (qt && !stream) qt.textContent = startingCamera ? "正在开启摄像头…" : "📷 开启手势互动";
}
els.cameraToggle.addEventListener("click", () => {
  if (stream) {
    els.cameraPanel.classList.toggle("is-visible");
    setTimeout(syncCamToggleUI, 30);
  } else {
    startCamera();
  }
});
const camQuickBtn = document.getElementById("cam-quick-btn");
if (camQuickBtn) camQuickBtn.addEventListener("click", (e) => { e.preventDefault(); startCamera(); });
setInterval(syncCamToggleUI, 600);
els.cameraClose.addEventListener("click", () => {
  els.cameraPanel.classList.remove("is-visible");
  syncCamToggleUI();
});

// 手势训练师：初始化面板 + 顶栏入口
initTrainer();
$("trainer-btn").addEventListener("click", showTrainer);

// 净屏观赏：顶栏按钮 + 右上角退出按钮（看得见的入口，不必记快捷键）
function enterCinema() {
  dismissWelcome();           // 主动进净屏即视为已了解引导，收起并记住
  setPreviewMode(true);
  showToast("净屏观赏 · 树仍随手而动，点右上「退出观赏」返回", 2400);
}
function exitCinema() {
  setPreviewMode(false);
  showToast("已退出净屏观赏", 1400);
}
els.cinemaBtn.addEventListener("click", () => {
  if (learnConfig.previewMode) exitCinema(); else enterCinema();
});
els.cinemaExit.addEventListener("click", exitCinema);

els.fullscreen.addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch (e) { showToast("全屏切换失败"); }
});
document.addEventListener("fullscreenchange", () => {
  root.classList.toggle("is-fullscreen", !!document.fullscreenElement);
});

/* ============================================================
   十、检测循环
   ============================================================ */
function startLoop() {
  if (loopRunning) return;
  loopRunning = true;
  let lastInferAt = 0;
  let lastInferCost = 24;
  let lastHintAt = 0;
  let lastIdleClearAt = 0;

  function frame(t) {
    requestAnimationFrame(frame);
    if (!stream || els.webcam.readyState < 2) return;
    if (!handLandmarker) {
      if (t - lastHintAt > 300) {
        lastHintAt = t;
        if (els.videoPlaceholder) els.videoPlaceholder.style.opacity = "0";
        if (els.gestureTitle) els.gestureTitle.textContent = "摄像头已开 · 手势准备中";
        if (els.gestureSub) els.gestureSub.textContent = modelProgressText || "正在准备手势引擎，镜头画面已正常";
        if (els.gestureMeter) els.gestureMeter.style.transform = "scaleX(0.5)";
        if (trackingLabelEl) trackingLabelEl.textContent = modelFailed ? "点右上「手势」重试" : ("准备中·" + (modelProgressText || "加载…"));
        if (els.handCount) els.handCount.textContent = "--";
      }
      return;
    }
    // 自适应节流：保证每次推理后留出充足主线程时间给 3D 渲染（识别只占约 1/4 预算，频率约 6~10 次/秒）
    const minInterval = Math.max(95, Math.min(210, lastInferCost * 2.6));
    if (t - lastInferAt < minInterval) {
      // 手离开画面时低频清理一次轨迹，避免每帧全屏透明擦除
      if (gesture.palmPath.length === 0 && t - lastIdleClearAt > 150) {
        lastIdleClearAt = t;
        trailCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
      return;
    }
    if (els.webcam.currentTime === lastVideoTime && (t - lastInferAt) < 350) return;
    lastVideoTime = els.webcam.currentTime;
    lastInferAt = t;

    const inferStart = performance.now();
    let results;
    try {
      results = handLandmarker.detectForVideo(els.webcam, t);
    } catch (e) {
      console.warn("detectForVideo", e);
      return;
    }
    const cost = performance.now() - inferStart;
    lastInferCost = lastInferCost * 0.7 + cost * 0.3;

    let landmarks = [];
    try { landmarks = updateGesture(results) || []; } catch (e) { console.warn("updateGesture", e); }
    // KNN/NN 训练预测只在 ML 接管或训练面板打开时计算，平时完全用轻量 3D 规则
    try {
      const panel = document.getElementById("trainer-panel");
      const needMl = learnConfig.takeover || (panel && !panel.classList.contains("is-hidden"));
      if (needMl) {
        const learnLm = currentLandmarks[leadHandIdx] || currentLandmarks[0];
        recognize(learnLm || null);
        if (learnConfig.takeover) applyTakeover();
      }
    } catch (e) {}
    try { drawOverlay(landmarks); } catch (e) {}
    try { drawTrail(); } catch (e) {}
    try { updateHUD(); } catch (e) {}
    try { watchOkPulse(); } catch (e) {}
    try { updateTrainer(t); } catch (e) {}
  }
  requestAnimationFrame(frame);
}

// 无摄像头时也保持轨迹画布干净
requestAnimationFrame(function idleDraw() {
  if (!loopRunning) drawTrail();
  requestAnimationFrame(idleDraw);
});

// 键盘快捷：Esc 关闭大图 / 面板
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (els.dedicationEditor.classList.contains("is-open")) closeDedicationEditor();
  else if (viewerState.open) closeViewer();
  else if (els.memoryPanel.classList.contains("is-open")) closeMemory();
  else if (learnConfig.previewMode) exitCinema();
});

console.log("✅ 全部交互已绑定");


// 关掉自动开场：只由她亲手点一下才进去，绝不自动跳转
(function () {
  const intro = document.getElementById("intro");
  if (!intro) return;
  const manualEnter = () => { try { enterExperience(false); dismissWelcome(); } catch (e) {} };
  intro.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest("button")) return;
    if (!__giftEntered) manualEnter();
  });
})();

// 祝福小卡片轻交互：点一下换一句祝福（不触发比心爱心动作）
(function () {
  const card = document.getElementById("blessing-card");
  if (!card) return;
  card.addEventListener("click", () => {
    try { window.__nextBlessing && window.__nextBlessing(); } catch (e) {}
  });
})();

// 若她在 app.js 模块下载完成前就点了封面进入，这里补齐 3D 场景初始化
if (!__giftEntered && (window.__earlyEntered || root.classList.contains("is-entered"))) {
  try { enterExperience(false); dismissWelcome(); } catch (e) {}
}
window.__appReady = true;
