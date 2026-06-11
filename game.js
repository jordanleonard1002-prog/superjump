const STORAGE_KEY = "superjump_courses";
const DISPLAY_KEY = "superjump_display";

const GRAVITY = 0.5;
const JUMP_FORCE = -10.5;
const MOVE_SPEED = 3.8;
const CANNON_SPEED = 14;
const MAX_HEALTH = 100;
const VIEW_W = 960;
const VIEW_H = 540;
const WORLD_W = 1920;
const WORLD_H = 1080;
const LAVA_DAMAGE = 10;
const LAVA_COOLDOWN = 45;

const SHAPE_TYPES = ["platform", "square", "circle", "triangle"];
const HAZARD_TYPES = ["lava", "cannon", "bomb"];
const MOVABLE_TYPES = ["platform", "square", "circle", "triangle"];

const DEFAULTS = {
  platform: { w: 120, h: 24 },
  square: { w: 48, h: 48 },
  circle: { w: 56, h: 56 },
  triangle: { w: 56, h: 56 },
  lava: { w: 96, h: 28 },
  cannon: { w: 44, h: 44 },
  bomb: { w: 36, h: 36 },
  start: { w: 48, h: 48 },
  finish: { w: 48, h: 48 },
};

let nextId = 1;
const uid = () => `obj_${nextId++}`;

function syncNextId() {
  let max = 0;
  for (const o of state.objects) {
    const n = parseInt(o.id?.replace("obj_", ""), 10);
    if (!isNaN(n)) max = Math.max(max, n);
  }
  nextId = max + 1;
}

const state = {
  screen: "home",
  mode: "edit",
  courseName: "Untitled Course",
  objects: [],
  placeTool: null,
  placeMovable: false,
  selectedId: null,
  keys: {},
  jumpPressed: false,
  player: null,
  health: MAX_HEALTH,
  won: false,
  died: false,
  animFrame: 0,
  lavaCooldown: 0,
  playSnapshot: null,
  openDropdown: null,
  editDrag: null,
  editSubMode: null,
  camera: { x: 0, y: 0 },
  touchKeys: { left: false, right: false, up: false },
  displayFrame: null,
  displayResizeDrag: null,
};

// ── Storage ─────────────────────────────────────────────────────────

function getCourses() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]"); }
  catch { return []; }
}

function saveCourse(name, objects) {
  const courses = getCourses();
  const i = courses.findIndex((c) => c.name === name);
  const entry = { name, objects, savedAt: Date.now() };
  if (i >= 0) courses[i] = entry;
  else courses.push(entry);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(courses));
}

function deleteCourse(name) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(getCourses().filter((c) => c.name !== name)));
}

function formatDate(ts) {
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ── Objects ─────────────────────────────────────────────────────────

function createObject(type, x, y, movable = false) {
  const d = DEFAULTS[type] || { w: 48, h: 48 };
  return {
    id: uid(),
    type,
    x, y,
    w: d.w,
    h: d.h,
    rotation: 0,
    movable: movable && MOVABLE_TYPES.includes(type),
    cannonAngle: type === "cannon" ? 0 : undefined,
    exploded: false,
  };
}

function isSolid(obj) {
  return SHAPE_TYPES.includes(obj.type) || (obj.movable && MOVABLE_TYPES.includes(obj.type));
}

function isCheckpoint(obj) {
  return obj.type === "start" || obj.type === "finish";
}

function getObjectsByType(type) {
  return state.objects.filter((o) => o.type === type);
}

function removeCheckpoints(type) {
  state.objects = state.objects.filter((o) => o.type !== type);
}

// ── Geometry ────────────────────────────────────────────────────────

function rotPoint(x, y, cx, cy, angle) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = x - cx, dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function getRectCorners(obj) {
  const hw = obj.w / 2, hh = obj.h / 2;
  const corners = [
    { x: obj.x - hw, y: obj.y - hh },
    { x: obj.x + hw, y: obj.y - hh },
    { x: obj.x + hw, y: obj.y + hh },
    { x: obj.x - hw, y: obj.y + hh },
  ];
  return corners.map((c) => rotPoint(c.x, c.y, obj.x, obj.y, obj.rotation));
}

function getTriangleVerts(obj) {
  const hw = obj.w / 2, hh = obj.h / 2;
  const local = [
    { x: obj.x, y: obj.y - hh },
    { x: obj.x + hw, y: obj.y + hh },
    { x: obj.x - hw, y: obj.y + hh },
  ];
  return local.map((c) => rotPoint(c.x, c.y, obj.x, obj.y, obj.rotation));
}

function pointInPoly(px, py, verts) {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i].x, yi = verts[i].y;
    const xj = verts[j].x, yj = verts[j].y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function circleRectOverlap(cx, cy, r, rx, ry, rw, rh) {
  const closestX = Math.max(rx, Math.min(cx, rx + rw));
  const closestY = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - closestX, dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

function playerRect(p) {
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function playerOverlapsObject(p, obj) {
  const pr = playerRect(p);
  if (obj.type === "circle") {
    const r = obj.w / 2;
    return circleRectOverlap(obj.x, obj.y, r, pr.x, pr.y, pr.w, pr.h);
  }
  if (obj.type === "triangle") {
    const cx = pr.x + pr.w / 2, cy = pr.y + pr.h / 2;
    if (pointInPoly(cx, cy, getTriangleVerts(obj))) return true;
    const verts = getTriangleVerts(obj);
    for (const v of verts) {
      if (v.x >= pr.x && v.x <= pr.x + pr.w && v.y >= pr.y && v.y <= pr.y + pr.h) return true;
    }
    return false;
  }
  const corners = getRectCorners(obj);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
  }
  return rectsOverlap(pr, { x: minX, y: minY, w: maxX - minX, h: maxY - minY });
}

function resolvePlayerSolid(p, obj, axis, delta) {
  const hw = obj.w / 2, hh = obj.h / 2;
  const local = { x: 0, y: 0 };
  const cx = p.x + p.w / 2, cy = p.y + p.h / 2;

  if (obj.type === "circle") {
    const r = obj.w / 2;
    const dx = cx - obj.x, dy = cy - obj.y;
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
    const overlap = r + Math.max(p.w, p.h) / 2 - dist;
    if (overlap <= 0) return false;
    const nx = dx / dist, ny = dy / dist;
    if (axis === "x") {
      p.x += nx * overlap;
      if (obj.movable) obj.x -= nx * overlap * 0.3;
    } else {
      p.y += ny * overlap;
      if (delta > 0 && ny < 0) { p.vy = 0; p.grounded = true; }
      else if (delta < 0 && ny > 0) p.vy = 0;
      if (obj.movable) obj.y -= ny * overlap * 0.25;
    }
    return true;
  }

  if (obj.type === "triangle") {
    if (!playerOverlapsObject(p, obj)) return false;
    const push = axis === "x" ? (delta > 0 ? -3 : 3) : (delta > 0 ? -3 : 3);
    if (axis === "x") p.x += push;
    else {
      p.y += push;
      if (delta > 0) { p.vy = 0; p.grounded = true; }
      else p.vy = 0;
      if (obj.movable) obj[axis] -= push * 0.25;
    }
    return true;
  }

  const cos = Math.cos(-obj.rotation), sin = Math.sin(-obj.rotation);
  const pcx = cx - obj.x, pcy = cy - obj.y;
  const lx = pcx * cos - pcy * sin;
  const ly = pcx * sin + pcy * cos;
  const plx = p.w / 2, ply = p.h / 2;
  const ox = hw + plx, oy = hh + ply;

  if (Math.abs(lx) > ox || Math.abs(ly) > oy) return false;

  const overlapX = ox - Math.abs(lx);
  const overlapY = oy - Math.abs(ly);

  if (axis === "x" && overlapX < overlapY) {
    const sign = lx > 0 ? 1 : -1;
    const wx = sign * overlapX;
    p.x += wx * Math.cos(obj.rotation);
    p.y += wx * Math.sin(obj.rotation);
    if (obj.movable) {
      obj.x -= wx * Math.cos(obj.rotation) * 0.3;
      obj.y -= wx * Math.sin(obj.rotation) * 0.3;
    }
    return true;
  }
  if (axis === "y") {
    const sign = ly > 0 ? 1 : -1;
    const wy = sign * overlapY;
    p.x -= wy * Math.sin(obj.rotation);
    p.y += wy * Math.cos(obj.rotation);
    if (delta > 0 && ly < 0) { p.vy = 0; p.grounded = true; }
    else if (delta < 0 && ly > 0) p.vy = 0;
    if (obj.movable) {
      obj.x += wy * Math.sin(obj.rotation) * 0.25;
      obj.y -= wy * Math.cos(obj.rotation) * 0.25;
    }
    return true;
  }
  return false;
}

function checkGrounded(p) {
  const foot = { x: p.x + 1, y: p.y + p.h - 2, w: p.w - 2, h: 8 };
  for (const obj of state.objects) {
    if (!isSolid(obj)) continue;
    if (playerOverlapsObject(foot, obj)) return true;
  }
  return false;
}

function hitTestObject(mx, my) {
  for (let i = state.objects.length - 1; i >= 0; i--) {
    const obj = state.objects[i];
    if (obj.type === "circle") {
      const r = obj.w / 2;
      if ((mx - obj.x) ** 2 + (my - obj.y) ** 2 <= r * r) return obj;
    } else if (obj.type === "triangle") {
      if (pointInPoly(mx, my, getTriangleVerts(obj))) return obj;
    } else {
      const corners = getRectCorners(obj);
      if (pointInPoly(mx, my, corners)) return obj;
    }
  }
  return null;
}

function getHandlePositions(obj) {
  const corners = getRectCorners(obj);
  const pivot = { x: obj.x, y: obj.y };
  const rotate = rotPoint(obj.x, obj.y - obj.h / 2 - 36, obj.x, obj.y, obj.rotation);
  return { corners, rotate, pivot };
}

function hitTestHandle(mx, my, obj) {
  const { corners, rotate, pivot } = getHandlePositions(obj);
  const hitR = 100;
  if (state.editSubMode === "resize") {
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i];
      if ((mx - c.x) ** 2 + (my - c.y) ** 2 < hitR) return { kind: "resize", corner: i };
    }
  }
  if (state.editSubMode === "rotate") {
    if ((mx - rotate.x) ** 2 + (my - rotate.y) ** 2 < hitR) return { kind: "rotate" };
    if ((mx - pivot.x) ** 2 + (my - pivot.y) ** 2 < hitR) return { kind: "pivot" };
  }
  return null;
}

function clampCamera() {
  state.camera.x = Math.max(0, Math.min(WORLD_W - VIEW_W, state.camera.x));
  state.camera.y = Math.max(0, Math.min(WORLD_H - VIEW_H, state.camera.y));
}

function updatePlayCamera() {
  const p = state.player;
  if (!p) return;
  state.camera.x = p.x + p.w / 2 - VIEW_W / 2;
  state.camera.y = p.y + p.h / 2 - VIEW_H / 2;
  clampCamera();
}

function maybeScaleLoadedObjects(objects) {
  if (!objects?.length) return [];
  let maxX = 0, maxY = 0;
  for (const o of objects) {
    maxX = Math.max(maxX, o.x + (o.w || 0));
    maxY = Math.max(maxY, o.y + (o.h || 0));
  }
  if (maxX <= 1000 && maxY <= 580) {
    return objects.map((o) => ({ ...o, x: o.x * 2, y: o.y * 2 }));
  }
  return objects;
}

// ── UI ──────────────────────────────────────────────────────────────

const app = document.getElementById("app");
let loopId = null;
let canvasEl = null;
let flashTimer = null;

function flash(msg) {
  let el = document.getElementById("flash");
  if (!el) {
    el = document.createElement("div");
    el.id = "flash";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { el.style.display = "none"; }, 2200);
}

function loadDisplayFrame() {
  try {
    const saved = JSON.parse(localStorage.getItem(DISPLAY_KEY) || "null");
    if (saved && saved.wPct > 0 && saved.hPct > 0) return saved;
  } catch {}
  return { xPct: 0.025, yPct: 0.08, wPct: 0.95, hPct: 0.72 };
}

function saveDisplayFrame() {
  localStorage.setItem(DISPLAY_KEY, JSON.stringify(state.displayFrame));
}

function applyDisplaySize() {
  const wrap = document.querySelector(".canvas-wrap");
  const area = document.querySelector(".game-area");
  if (!wrap || !area || !state.displayFrame) return;
  const f = state.displayFrame;
  const w = area.clientWidth;
  const h = area.clientHeight;
  wrap.style.position = "absolute";
  wrap.style.left = `${f.xPct * w}px`;
  wrap.style.top = `${f.yPct * h}px`;
  wrap.style.width = `${f.wPct * w}px`;
  wrap.style.height = `${f.hPct * h}px`;
  wrap.style.maxWidth = "none";
  wrap.style.maxHeight = "none";
}

function isTouchDevice() {
  return "ontouchstart" in window || navigator.maxTouchPoints > 0;
}

function render() {
  closeDropdowns();
  if (!state.displayFrame) state.displayFrame = loadDisplayFrame();
  if (state.screen === "home") renderHome();
  else if (state.screen === "screenResize") renderScreenResize();
  else renderGame();
}

function renderHome() {
  app.innerHTML = `
    <div class="home">
      <h1>Superjump</h1>
      <p class="subtitle">Build obstacle courses. Jump through them.</p>
      <div class="menu">
        <button class="btn-primary" id="btn-new">New Course</button>
        <button class="btn-secondary" id="btn-save">Save</button>
        <button class="btn-secondary" id="btn-load">Load</button>
        <button class="btn-secondary" id="btn-controls">Controls</button>
        <button class="btn-secondary" id="btn-screen-resize">Screen Resize</button>
      </div>
    </div>`;

  document.getElementById("btn-screen-resize").onclick = () => {
    state.screen = "screenResize";
    render();
  };
  document.getElementById("btn-new").onclick = () => {
    state.screen = "game";
    state.mode = "edit";
    state.courseName = "Untitled Course";
    state.objects = [];
    state.selectedId = null;
    state.placeTool = null;
    state.editSubMode = null;
    state.camera = { x: 0, y: 0 };
    resetPlayState();
    render();
    startLoop();
  };
  document.getElementById("btn-save").onclick = () => showSaveModal();
  document.getElementById("btn-load").onclick = () => showLoadModal(() => {
    state.screen = "game";
    state.mode = "edit";
    render();
    startLoop();
  });
  document.getElementById("btn-controls").onclick = () => showControlsModal();
}

function renderScreenResize() {
  const f = state.displayFrame;
  app.innerHTML = `
    <div class="screen-resize-screen">
      <div class="screen-resize-header">
        <h2>Screen Resize</h2>
        <p>Drag the corner squares so the game display fits your screen.</p>
      </div>
      <div class="screen-resize-stage" id="resize-stage">
        <div class="display-frame" id="display-frame"
          style="left:${f.xPct * 100}%;top:${f.yPct * 100}%;width:${f.wPct * 100}%;height:${f.hPct * 100}%">
          <div class="display-frame-inner">
            <span class="display-frame-label">Game display</span>
          </div>
          <div class="frame-handle frame-nw" data-corner="nw"></div>
          <div class="frame-handle frame-ne" data-corner="ne"></div>
          <div class="frame-handle frame-sw" data-corner="sw"></div>
          <div class="frame-handle frame-se" data-corner="se"></div>
        </div>
      </div>
      <div class="screen-resize-actions">
        <button type="button" class="btn-secondary" id="btn-resize-reset">Reset</button>
        <button type="button" class="btn-primary" id="btn-resize-done">Done</button>
      </div>
    </div>`;

  const stage = document.getElementById("resize-stage");
  const frame = document.getElementById("display-frame");

  stage.querySelectorAll(".frame-handle").forEach((handle) => {
    handle.onpointerdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      const rect = stage.getBoundingClientRect();
      state.displayResizeDrag = {
        corner: handle.dataset.corner,
        stageRect: rect,
        startFrame: { ...state.displayFrame },
        startX: e.clientX,
        startY: e.clientY,
      };
    };
    handle.onpointermove = (e) => {
      if (!state.displayResizeDrag || state.displayResizeDrag.corner !== handle.dataset.corner) return;
      onDisplayFrameDrag(e);
    };
    handle.onpointerup = () => { state.displayResizeDrag = null; };
  });

  document.getElementById("btn-resize-reset").onclick = () => {
    state.displayFrame = { xPct: 0.025, yPct: 0.08, wPct: 0.95, hPct: 0.72 };
    render();
  };
  document.getElementById("btn-resize-done").onclick = () => {
    saveDisplayFrame();
    state.screen = "home";
    render();
    flash("Screen size saved!");
  };
}

function onDisplayFrameDrag(e) {
  const d = state.displayResizeDrag;
  if (!d) return;
  const dx = (e.clientX - d.startX) / d.stageRect.width;
  const dy = (e.clientY - d.startY) / d.stageRect.height;
  const minW = 0.25, minH = 0.2;
  const s = d.startFrame;
  let x = s.xPct, y = s.yPct, w = s.wPct, h = s.hPct;

  if (d.corner === "se") {
    w = Math.max(minW, s.wPct + dx);
    h = Math.max(minH, s.hPct + dy);
  } else if (d.corner === "sw") {
    w = Math.max(minW, s.wPct - dx);
    h = Math.max(minH, s.hPct + dy);
    x = s.xPct + s.wPct - w;
  } else if (d.corner === "ne") {
    w = Math.max(minW, s.wPct + dx);
    h = Math.max(minH, s.hPct - dy);
    y = s.yPct + s.hPct - h;
  } else if (d.corner === "nw") {
    w = Math.max(minW, s.wPct - dx);
    h = Math.max(minH, s.hPct - dy);
    x = s.xPct + s.wPct - w;
    y = s.yPct + s.hPct - h;
  }

  x = Math.max(0, Math.min(1 - w, x));
  y = Math.max(0, Math.min(1 - h, y));
  w = Math.min(1 - x, w);
  h = Math.min(1 - y, h);

  state.displayFrame = { xPct: x, yPct: y, wPct: w, hPct: h };
  const frame = document.getElementById("display-frame");
  if (frame) {
    frame.style.left = `${x * 100}%`;
    frame.style.top = `${y * 100}%`;
    frame.style.width = `${w * 100}%`;
    frame.style.height = `${h * 100}%`;
  }
}

function setupMobileControls() {
  const bind = (id, key, jumpToo) => {
    const el = document.getElementById(id);
    if (!el) return;
    const on = (e) => {
      e.preventDefault();
      state.touchKeys[key] = true;
      if (jumpToo && state.player) state.player.jumpBuffer = 12;
    };
    const off = (e) => {
      e.preventDefault();
      state.touchKeys[key] = false;
    };
    el.onpointerdown = on;
    el.onpointerup = off;
    el.onpointerleave = off;
    el.onpointercancel = off;
  };
  bind("dpad-left", "left");
  bind("dpad-right", "right");
  bind("dpad-up", "up", true);
}

function dropdownHtml(id, label, items, activeVal) {
  return `
    <div class="dropdown" id="dd-${id}">
      <button type="button">${label} ▾</button>
      <div class="dropdown-menu">
        ${items.map(([val, text]) =>
          `<button type="button" data-place="${val}" class="${activeVal === val ? "active" : ""}">${text}</button>`
        ).join("")}
      </div>
    </div>`;
}

function renderGame() {
  const inEdit = state.mode === "edit";
  const touchClass = !inEdit && isTouchDevice() ? " has-touch-controls" : "";
  app.innerHTML = `
    <div class="game-screen${touchClass}">
      <div class="top-bar">
        <span class="mode-label ${inEdit ? "mode-edit" : "mode-play"}">${inEdit ? "Edit" : "Play"}</span>
        ${inEdit ? `
          ${dropdownHtml("shapes", "Shapes", [["platform", "Platform"], ["square", "Square"], ["circle", "Circle"], ["triangle", "Triangle"]], state.placeTool && !state.placeMovable ? state.placeTool : null)}
          ${dropdownHtml("hazards", "Hazards", [["lava", "Lava"], ["cannon", "Cannon"], ["bomb", "Bomb"]], state.placeTool)}
          ${dropdownHtml("movable", "Movable", [["platform", "Platform"], ["square", "Square"], ["circle", "Circle"], ["triangle", "Triangle"]], state.placeTool && state.placeMovable ? state.placeTool : null)}
          <button type="button" class="btn-checkpoint-start" id="btn-start">Start</button>
          <button type="button" class="btn-checkpoint-finish" id="btn-finish">Finish</button>
          <button type="button" class="btn-erase ${state.placeTool === "erase" ? "active" : ""}" id="btn-erase">Erase</button>
          <button type="button" class="btn-edit-tools ${state.editSubMode ? "active" : ""}" id="btn-edit-tools">Edit</button>
        ` : ""}
        <span class="spacer"></span>
        <input type="text" id="course-name" value="${escapeHtml(state.courseName)}">
        <button type="button" id="btn-save-game">Save</button>
        <button type="button" id="btn-home">Home</button>
      </div>
      <div class="game-area">
        <div class="canvas-wrap">
          <canvas id="canvas" width="${VIEW_W}" height="${VIEW_H}"></canvas>
          ${!inEdit ? `
            <div class="health-bar-wrap">
              <div class="label">Health</div>
              <div class="health-bar"><div class="health-fill" id="health-fill" style="width:100%"></div></div>
            </div>
          ` : ""}
        </div>
        ${inEdit ? `<button type="button" class="play-btn-tick" id="btn-play" title="Play course">✓</button>` : `
          <div class="mobile-controls" id="mobile-controls">
            <div class="dpad">
              <button type="button" class="dpad-btn dpad-up" id="dpad-up" aria-label="Jump">▲</button>
              <div class="dpad-row">
                <button type="button" class="dpad-btn dpad-left" id="dpad-left" aria-label="Move left">◀</button>
                <button type="button" class="dpad-btn dpad-center" disabled></button>
                <button type="button" class="dpad-btn dpad-right" id="dpad-right" aria-label="Move right">▶</button>
              </div>
            </div>
          </div>
          <button type="button" class="play-btn-jump" id="btn-jump">JUMP</button>
          <button type="button" class="btn-edit-floating" id="btn-back-edit">✎ Build</button>
        `}
      </div>
      <div class="hint-bar" id="hint">${hintText()}</div>
    </div>`;

  canvasEl = document.getElementById("canvas");
  setupCanvas(canvasEl);
  requestAnimationFrame(() => applyDisplaySize());
  window.onresize = applyDisplaySize;

  document.getElementById("course-name").onchange = (e) => {
    state.courseName = e.target.value.trim() || "Untitled Course";
  };

  if (inEdit) {
    setupDropdown("shapes", (val) => { setPlaceTool(val, false); });
    setupDropdown("hazards", (val) => { setPlaceTool(val, false); });
    setupDropdown("movable", (val) => { setPlaceTool(val, true); });
    document.getElementById("btn-start").onclick = () => { setPlaceTool("start", false); flash("Click canvas to place Start checkpoint"); };
    document.getElementById("btn-finish").onclick = () => { setPlaceTool("finish", false); flash("Click canvas to place Finish checkpoint"); };
    document.getElementById("btn-erase").onclick = () => {
      if (state.placeTool === "erase") setPlaceTool(null, false);
      else {
        state.placeTool = "erase";
        state.placeMovable = false;
        state.selectedId = null;
        updateEraseButton();
        updateEditToolsButton();
        updatePlaceButtons();
        flash("Erase mode — tap any object to delete it");
      }
    };
    document.getElementById("btn-play").onclick = () => enterPlayMode();
    document.getElementById("btn-edit-tools").onclick = () => showEditToolsModal();
  } else {
    setupMobileControls();
    const jumpBtn = document.getElementById("btn-jump");
    jumpBtn.onpointerdown = (e) => {
      e.preventDefault();
      state.jumpPressed = true;
      if (state.player) state.player.jumpBuffer = 12;
    };
    jumpBtn.onpointerup = (e) => { e.preventDefault(); state.jumpPressed = false; };
    jumpBtn.onpointerleave = () => { state.jumpPressed = false; };
    document.getElementById("btn-back-edit").onclick = () => exitPlayMode();
  }

  document.getElementById("btn-save-game").onclick = () => {
    state.courseName = document.getElementById("course-name").value.trim() || "Untitled Course";
    saveCourse(state.courseName, state.objects);
    flash("Course saved!");
  };
  document.getElementById("btn-home").onclick = () => {
    state.screen = "home";
    state.player = null;
    cancelAnimationFrame(loopId);
    render();
  };
}

function setupDropdown(id, onPick) {
  const dd = document.getElementById(`dd-${id}`);
  dd.querySelector("button").onclick = (e) => {
    e.stopPropagation();
    const wasOpen = dd.classList.contains("open");
    closeDropdowns();
    if (!wasOpen) { dd.classList.add("open"); state.openDropdown = id; }
  };
  dd.querySelectorAll("[data-place]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      onPick(btn.dataset.place);
      closeDropdowns();
      flash(`Placing: ${btn.textContent}`);
    };
  });
}

function closeDropdowns() {
  document.querySelectorAll(".dropdown.open").forEach((d) => d.classList.remove("open"));
  state.openDropdown = null;
}

function setPlaceTool(tool, movable) {
  state.placeTool = tool;
  state.placeMovable = movable;
  state.selectedId = null;
  state.editSubMode = null;
  updateEraseButton();
  updateEditToolsButton();
  updatePlaceButtons();
}

function updateEditToolsButton() {
  const btn = document.getElementById("btn-edit-tools");
  if (btn) btn.classList.toggle("active", !!state.editSubMode);
}

function updateEraseButton() {
  const btn = document.getElementById("btn-erase");
  if (btn) btn.classList.toggle("active", state.placeTool === "erase");
}

function updatePlaceButtons() {
  document.querySelectorAll("[data-place]").forEach((btn) => {
    const val = btn.dataset.place;
    const active = state.placeTool === val && (
      (state.placeMovable && MOVABLE_TYPES.includes(val)) ||
      (!state.placeMovable && (SHAPE_TYPES.includes(val) || HAZARD_TYPES.includes(val) || val === "start" || val === "finish"))
    );
    btn.classList.toggle("active", active);
  });
}

function showEditToolsModal() {
  if (!state.selectedId) {
    flash("Select an object first, then press Edit");
    return;
  }
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal">
      <h2>Edit Object</h2>
      <p style="color:#a0a0c0;margin-bottom:1rem;font-size:0.9rem">Choose how to adjust the selected item:</p>
      <div class="edit-tools-grid">
        <button type="button" class="edit-tool-btn" id="pick-resize">
          <span class="edit-tool-icon">⬜</span>
          <span class="edit-tool-label">Resize</span>
          <span class="edit-tool-desc">Drag corner squares to resize</span>
        </button>
        <button type="button" class="edit-tool-btn" id="pick-rotate">
          <span class="edit-tool-icon">↻</span>
          <span class="edit-tool-label">Rotate</span>
          <span class="edit-tool-desc">Drag the handle to spin around the center axis</span>
        </button>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn-secondary" id="modal-close">Close</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#pick-resize").onclick = () => {
    state.editSubMode = "resize";
    state.placeTool = null;
    updateEraseButton();
    updateEditToolsButton();
    overlay.remove();
    flash("Resize mode — drag the white corner squares");
  };
  overlay.querySelector("#pick-rotate").onclick = () => {
    state.editSubMode = "rotate";
    state.placeTool = null;
    updateEraseButton();
    updateEditToolsButton();
    overlay.remove();
    flash("Rotate mode — drag the handle around the center axis");
  };
  overlay.querySelector("#modal-close").onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}

function hintText() {
  if (state.mode === "edit") return "Place objects · Select one · Edit button for Resize or Rotate · Drag empty space to pan · Erase to delete · ✓ to play";
  if (state.won) return "Course complete!";
  return "Move: ← → or A D · Jump: button, Space, W, or ↑ · 100 damage restarts the course";
}

function showControlsModal() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal">
      <h2>Controls</h2>
      <ul>
        <li><span class="key">←</span> <span class="key">→</span> / <span class="key">A</span> <span class="key">D</span> — Move</li>
        <li><span class="key">Space</span> / <span class="key">W</span> / Jump button — Jump</li>
        <li>Lava — 10 damage · Fall off map — 100 damage</li>
        <li>100 total damage — restart course</li>
      </ul>
      <h2 style="margin-top:1rem">Editor</h2>
      <ul>
        <li>Use Shapes, Hazards, Movable menus to place objects</li>
        <li>Select an object · drag to move · corner handles resize · top handle rotates</li>
        <li>Erase button — tap objects to delete them</li>
        <li>Start & Finish buttons for checkpoints</li>
        <li>Press ✓ (bottom right) to play</li>
      </ul>
      <div class="modal-actions"><button class="btn-secondary" id="modal-close">Close</button></div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.querySelector("#modal-close").onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}

function showSaveModal() {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `
    <div class="modal">
      <h2>Save Course</h2>
      <input type="text" id="save-name" value="${escapeHtml(state.courseName)}" style="width:100%;margin:0.75rem 0;padding:0.6rem;border-radius:8px;border:1px solid #2e2e48;background:#12121f;color:#e0e0f0;">
      <div class="modal-actions">
        <button class="btn-secondary" id="modal-cancel">Cancel</button>
        <button class="btn-primary" id="modal-save">Save</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  const input = overlay.querySelector("#save-name");
  input.focus(); input.select();
  overlay.querySelector("#modal-cancel").onclick = () => overlay.remove();
  overlay.querySelector("#modal-save").onclick = () => {
    const name = input.value.trim() || "Untitled Course";
    saveCourse(name, state.objects);
    state.courseName = name;
    overlay.remove();
    flash("Course saved!");
  };
}

function showLoadModal(onLoad) {
  const courses = getCourses().sort((a, b) => b.savedAt - a.savedAt);
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  const listHtml = courses.length
    ? courses.map((c) => `
        <div class="course-item" data-name="${escapeHtml(c.name)}">
          <div><div class="name">${escapeHtml(c.name)}</div><div class="date">${formatDate(c.savedAt)}</div></div>
          <div class="actions"><button class="load-btn">Load</button><button class="delete">Delete</button></div>
        </div>`).join("")
    : `<div class="empty-state">No saved courses yet.</div>`;
  overlay.innerHTML = `<div class="modal"><h2>Load Course</h2><div class="course-list">${listHtml}</div>
    <div class="modal-actions"><button class="btn-secondary" id="modal-close">Close</button></div></div>`;
  document.body.appendChild(overlay);

  overlay.querySelectorAll(".course-item").forEach((item, idx) => {
    item.querySelector(".load-btn").onclick = (e) => {
      e.stopPropagation();
      const course = courses[idx];
      if (!course) return;
      state.objects = maybeScaleLoadedObjects(course.objects?.length ? course.objects : migrateGrid(course.grid));
      syncNextId();
      state.courseName = course.name;
      resetPlayState();
      overlay.remove();
      if (onLoad) onLoad();
      else { state.screen = "game"; state.mode = "edit"; render(); startLoop(); }
    };
    item.querySelector(".delete").onclick = (e) => {
      e.stopPropagation();
      deleteCourse(courses[idx].name);
      overlay.remove();
      showLoadModal(onLoad);
    };
  });
  overlay.querySelector("#modal-close").onclick = () => overlay.remove();
}

function migrateGrid(grid) {
  if (!grid) return [];
  const objs = [];
  const TILE = 32;
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid[r].length; c++) {
      const t = grid[r][c];
      if (!t) continue;
      const map = { platform: "platform", spike: "bomb", start: "start", finish: "finish" };
      const type = map[t];
      if (type) objs.push(createObject(type, c * TILE + TILE / 2, r * TILE + TILE / 2));
    }
  }
  return objs;
}

// ── Canvas input ────────────────────────────────────────────────────

function canvasPos(e) {
  const rect = canvasEl.getBoundingClientRect();
  const scaleX = VIEW_W / rect.width;
  const scaleY = VIEW_H / rect.height;
  return {
    x: state.camera.x + (e.clientX - rect.left) * scaleX,
    y: state.camera.y + (e.clientY - rect.top) * scaleY,
  };
}

function setupCanvas(canvas) {
  canvas.onpointerdown = (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    onPointerDown(e);
  };
  canvas.onpointermove = (e) => onPointerMove(e);
  canvas.onpointerup = (e) => {
    state.editDrag = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch {}
  };
  canvas.onpointercancel = () => { state.editDrag = null; };
  canvas.oncontextmenu = (e) => {
    e.preventDefault();
    if (state.mode !== "edit") return;
    const pos = canvasPos(e);
    const hit = hitTestObject(pos.x, pos.y);
    if (hit) {
      state.objects = state.objects.filter((o) => o.id !== hit.id);
      if (state.selectedId === hit.id) state.selectedId = null;
    }
  };
}

function deleteObjectAt(pos) {
  const hit = hitTestObject(pos.x, pos.y);
  if (!hit) return false;
  state.objects = state.objects.filter((o) => o.id !== hit.id);
  if (state.selectedId === hit.id) state.selectedId = null;
  return true;
}

function onPointerDown(e) {
  if (state.mode !== "edit") return;
  const pos = canvasPos(e);

  if (state.placeTool === "erase") {
    deleteObjectAt(pos);
    return;
  }

  if (state.placeTool) {
    if (state.placeTool === "start" || state.placeTool === "finish") removeCheckpoints(state.placeTool);
    const obj = createObject(state.placeTool, pos.x, pos.y, state.placeMovable);
    state.objects.push(obj);
    state.selectedId = obj.id;
  } else {
    const sel = state.objects.find((o) => o.id === state.selectedId);
    if (sel && state.editSubMode) {
      const handle = hitTestHandle(pos.x, pos.y, sel);
      if (handle && handle.kind !== "pivot") {
        state.editDrag = { kind: handle.kind, corner: handle.corner, orig: { ...sel, w: sel.w, h: sel.h, rotation: sel.rotation } };
        return;
      }
    }
    const hit = hitTestObject(pos.x, pos.y);
    if (hit) {
      state.selectedId = hit.id;
      if (!state.editSubMode) {
        state.editDrag = { kind: "move", offsetX: pos.x - hit.x, offsetY: pos.y - hit.y };
      }
    } else {
      state.selectedId = null;
      state.editSubMode = null;
      const rect = canvasEl.getBoundingClientRect();
      state.editDrag = {
        kind: "pan",
        camX0: state.camera.x,
        camY0: state.camera.y,
        screenX0: e.clientX,
        screenY0: e.clientY,
        scaleX: VIEW_W / rect.width,
        scaleY: VIEW_H / rect.height,
      };
    }
  }
}

function onPointerMove(e) {
  if (state.mode !== "edit" || !state.editDrag) return;

  if (state.editDrag.kind === "pan") {
    const d = state.editDrag;
    state.camera.x = d.camX0 - (e.clientX - d.screenX0) * d.scaleX;
    state.camera.y = d.camY0 - (e.clientY - d.screenY0) * d.scaleY;
    clampCamera();
    return;
  }

  const pos = canvasPos(e);
  const obj = state.objects.find((o) => o.id === state.selectedId);
  if (!obj) return;

  if (state.editDrag.kind === "move") {
    obj.x = pos.x - state.editDrag.offsetX;
    obj.y = pos.y - state.editDrag.offsetY;
  } else if (state.editDrag.kind === "rotate") {
    obj.rotation = Math.atan2(pos.y - obj.y, pos.x - obj.x) + Math.PI / 2;
    if (obj.type === "cannon") obj.cannonAngle = obj.rotation;
  } else if (state.editDrag.kind === "resize") {
    const o = state.editDrag.orig;
    const dx = pos.x - o.x, dy = pos.y - o.y;
    const cos = Math.cos(-o.rotation), sin = Math.sin(-o.rotation);
    const lx = dx * cos - dy * sin;
    const ly = dx * sin + dy * cos;
    const newW = Math.max(20, Math.abs(lx) * 2);
    const newH = Math.max(16, Math.abs(ly) * 2);
    if (obj.type === "circle") {
      const size = Math.max(newW, newH);
      obj.w = size;
      obj.h = size;
    } else {
      obj.w = newW;
      obj.h = newH;
    }
  }
}

function settlePlayerOnGround(p) {
  for (let i = 0; i < 40; i++) {
    p.vy = 2;
    movePlayerAxis(p, "y", p.vy);
    if (checkGrounded(p)) {
      p.grounded = true;
      p.vy = 0;
      return;
    }
  }
}

document.addEventListener("keydown", (e) => {
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
    e.preventDefault();
  }
  state.keys[e.code] = true;
  if ((e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") && state.player) {
    state.player.jumpBuffer = 10;
  }
  if (e.code === "Escape" && state.screen === "game") {
    if (state.mode === "play") exitPlayMode();
    else { state.screen = "home"; cancelAnimationFrame(loopId); render(); }
  }
  if (state.mode === "edit" && (e.code === "Delete" || e.code === "Backspace") && state.selectedId) {
    state.objects = state.objects.filter((o) => o.id !== state.selectedId);
    state.selectedId = null;
  }
});

document.addEventListener("keyup", (e) => { state.keys[e.code] = false; });

document.addEventListener("click", () => closeDropdowns());

// ── Play mode ───────────────────────────────────────────────────────

function resetPlayState() {
  state.won = false;
  state.died = false;
  state.health = MAX_HEALTH;
  state.player = null;
  state.lavaCooldown = 0;
  state.playSnapshot = null;
}

function enterPlayMode() {
  if (!getObjectsByType("start").length || !getObjectsByType("finish").length) {
    flash("Place Start and Finish checkpoints first!");
    return;
  }
  state.playSnapshot = JSON.parse(JSON.stringify(state.objects));
  state.mode = "play";
  state.placeTool = null;
  state.selectedId = null;
  state.won = false;
  state.died = false;
  state.health = MAX_HEALTH;
  state.lavaCooldown = 0;
  spawnPlayer();
  updatePlayCamera();
  render();
  startLoop();
}

function exitPlayMode() {
  if (state.playSnapshot) state.objects = JSON.parse(JSON.stringify(state.playSnapshot));
  state.mode = "edit";
  state.player = null;
  state.won = false;
  state.died = false;
  render();
  startLoop();
}

function spawnPlayer() {
  const start = getObjectsByType("start")[0];
  if (!start) return;
  state.player = {
    x: start.x - 7,
    y: start.y - 21,
    w: 14,
    h: 42,
    vx: 0,
    vy: 0,
    grounded: false,
    facing: 1,
    launched: false,
    launchVx: 0,
    launchVy: 0,
    walkPhase: 0,
    coyote: 0,
    jumpBuffer: 0,
  };
  settlePlayerOnGround(state.player);
}

function restartCourse() {
  if (state.playSnapshot) state.objects = JSON.parse(JSON.stringify(state.playSnapshot));
  state.health = MAX_HEALTH;
  state.won = false;
  state.died = false;
  state.lavaCooldown = 0;
  spawnPlayer();
  updateHealthUI();
  flash("Course restarted!");
}

function takeDamage(amount) {
  state.health -= amount;
  updateHealthUI();
  if (state.health <= 0) restartCourse();
}

function updateHealthUI() {
  const el = document.getElementById("health-fill");
  if (!el) return;
  const pct = Math.max(0, state.health);
  el.style.width = `${pct}%`;
  el.classList.toggle("ok", pct > 40);
}

function startLoop() {
  cancelAnimationFrame(loopId);
  loopId = requestAnimationFrame(tick);
}

function tick() {
  if (state.screen !== "game") return;
  state.animFrame++;
  if (state.mode === "play" && state.player && !state.won) {
    updatePlayer();
    updatePlayCamera();
  }
  draw();
  loopId = requestAnimationFrame(tick);
}

function updatePlayer() {
  const p = state.player;
  if (state.died) return;

  if (p.y > WORLD_H + 20 || p.y < -60 || p.x < -60 || p.x > WORLD_W + 60) {
    takeDamage(100);
    return;
  }

  if (p.launched) {
    const prevX = p.x, prevY = p.y;
    p.x += p.launchVx;
    p.y += p.launchVy;
    let hit = false;
    for (const obj of state.objects) {
      if (!isSolid(obj)) continue;
      if (playerOverlapsObject(p, obj)) {
        hit = true;
        p.x = prevX; p.y = prevY;
        break;
      }
    }
    if (hit) {
      p.launched = false;
      p.vx = p.launchVx * 0.3;
      p.vy = p.launchVy * 0.3;
    }
    checkHazards(p);
    if (p.facing !== Math.sign(p.launchVx || 1)) p.facing = Math.sign(p.launchVx || 1);
    return;
  }

  const left = state.keys["ArrowLeft"] || state.keys["KeyA"] || state.touchKeys.left;
  const right = state.keys["ArrowRight"] || state.keys["KeyD"] || state.touchKeys.right;
  const jumpInput = state.keys["ArrowUp"] || state.keys["KeyW"] || state.keys["Space"] || state.jumpPressed || state.touchKeys.up;

  if (jumpInput) p.jumpBuffer = 10;
  if (p.jumpBuffer > 0) p.jumpBuffer--;
  if (p.coyote > 0) p.coyote--;

  p.vx = 0;
  if (left) { p.vx = -MOVE_SPEED; p.facing = -1; }
  if (right) { p.vx = MOVE_SPEED; p.facing = 1; }

  const canJump = p.grounded || p.coyote > 0;
  if (p.jumpBuffer > 0 && canJump) {
    p.vy = JUMP_FORCE;
    p.grounded = false;
    p.coyote = 0;
    p.jumpBuffer = 0;
  }

  p.vy += GRAVITY;
  p.vy = Math.min(p.vy, 16);

  p.grounded = false;
  movePlayerAxis(p, "x", p.vx);
  movePlayerAxis(p, "y", p.vy);
  if (checkGrounded(p)) {
    p.grounded = true;
    p.coyote = 8;
    if (p.vy > 0) p.vy = 0;
  }

  if (Math.abs(p.vx) > 0.1 && p.grounded) p.walkPhase += 0.2;

  checkHazards(p);

  const finish = getObjectsByType("finish")[0];
  if (finish && playerOverlapsObject(p, finish)) {
    state.won = true;
  }
}

function movePlayerAxis(p, axis, delta) {
  if (delta === 0) return;
  p[axis === "x" ? "x" : "y"] += delta;
  const solids = state.objects.filter((o) => isSolid(o));
  for (let iter = 0; iter < 3; iter++) {
    for (const obj of solids) {
      if (playerOverlapsObject(p, obj)) resolvePlayerSolid(p, obj, axis, delta);
    }
  }
}

function checkHazards(p) {
  for (const obj of state.objects) {
    if (obj.type === "lava" && playerOverlapsObject(p, obj)) {
      if (state.lavaCooldown <= 0) {
        takeDamage(LAVA_DAMAGE);
        state.lavaCooldown = LAVA_COOLDOWN;
      }
    }
    if (obj.type === "bomb" && !obj.exploded && playerOverlapsObject(p, obj)) {
      obj.exploded = true;
      takeDamage(100);
    }
    if (obj.type === "cannon" && playerOverlapsObject(p, obj) && !p.launched) {
      const angle = obj.cannonAngle ?? obj.rotation;
      p.launched = true;
      p.launchVx = Math.cos(angle) * CANNON_SPEED;
      p.launchVy = Math.sin(angle) * CANNON_SPEED;
      p.grounded = false;
      p.vy = 0;
      p.vx = 0;
    }
  }
  if (state.lavaCooldown > 0) state.lavaCooldown--;
}

// ── Drawing ─────────────────────────────────────────────────────────

function draw() {
  const canvas = document.getElementById("canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0a0a14";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  ctx.save();
  ctx.translate(-state.camera.x, -state.camera.y);

  ctx.fillStyle = "#12121f";
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);

  drawGrid(ctx);

  for (const obj of state.objects) drawObject(ctx, obj);

  if (state.mode === "edit" && state.selectedId && state.editSubMode) {
    const sel = state.objects.find((o) => o.id === state.selectedId);
    if (sel) drawSelection(ctx, sel);
  } else if (state.mode === "edit" && state.selectedId) {
    const sel = state.objects.find((o) => o.id === state.selectedId);
    if (sel) drawSelectionOutline(ctx, sel);
  }

  if (state.mode === "play" && state.player) drawStickman(ctx, state.player);

  if (state.won) drawWorldOverlay(ctx, "Course Complete!", "#34d399");

  ctx.restore();
}

function drawGrid(ctx) {
  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= WORLD_W; x += 32) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, WORLD_H); ctx.stroke();
  }
  for (let y = 0; y <= WORLD_H; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(WORLD_W, y); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(99,102,241,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, WORLD_W - 2, WORLD_H - 2);
}

function drawObject(ctx, obj) {
  ctx.save();
  ctx.translate(obj.x, obj.y);
  ctx.rotate(obj.rotation);

  if (obj.type === "platform") {
    ctx.fillStyle = "#3d4f6f";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    ctx.fillStyle = "#5a6f8f";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, 5);
  } else if (obj.type === "square") {
    ctx.fillStyle = obj.movable ? "#5a67d8" : "#4a5568";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    ctx.strokeStyle = "#7f8caa";
    ctx.strokeRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
  } else if (obj.type === "circle") {
    ctx.fillStyle = obj.movable ? "#6b46c1" : "#553c9a";
    ctx.beginPath();
    ctx.arc(0, 0, obj.w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#9f7aea";
    ctx.stroke();
  } else if (obj.type === "triangle") {
    ctx.fillStyle = obj.movable ? "#2c7a7b" : "#285e61";
    ctx.beginPath();
    ctx.moveTo(0, -obj.h / 2);
    ctx.lineTo(obj.w / 2, obj.h / 2);
    ctx.lineTo(-obj.w / 2, obj.h / 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#4fd1c5";
    ctx.stroke();
  } else if (obj.type === "lava") {
    const pulse = Math.sin(state.animFrame * 0.08) * 0.15 + 0.85;
    ctx.fillStyle = `rgba(229, 62, 62, ${pulse})`;
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    ctx.fillStyle = "#f6ad55";
    for (let i = -obj.w / 2; i < obj.w / 2; i += 12) {
      const h = 4 + Math.sin(state.animFrame * 0.1 + i) * 3;
      ctx.fillRect(i, -obj.h / 2 - h, 6, h);
    }
  } else if (obj.type === "cannon") {
    ctx.fillStyle = "#2d3748";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    const angle = obj.cannonAngle ?? 0;
    ctx.rotate(angle - obj.rotation);
    ctx.fillStyle = "#1a202c";
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#718096";
    ctx.fillRect(0, -5, 28, 10);
    ctx.fillStyle = "#e53e3e";
    ctx.beginPath();
    ctx.moveTo(28, 0);
    ctx.lineTo(20, -6);
    ctx.lineTo(20, 6);
    ctx.fill();
  } else if (obj.type === "bomb") {
    if (obj.exploded) {
      ctx.fillStyle = "rgba(246, 173, 85, 0.6)";
      ctx.beginPath();
      ctx.arc(0, 0, obj.w, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#1a1a2e";
      ctx.beginPath();
      ctx.arc(0, 0, obj.w / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e53e3e";
      ctx.fillRect(-3, -obj.h / 2 - 8, 6, 10);
      ctx.fillStyle = "#f6ad55";
      ctx.beginPath();
      ctx.arc(0, -obj.h / 2 - 10, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (obj.type === "start") {
    ctx.fillStyle = "rgba(56,161,105,0.3)";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    ctx.fillStyle = "#38a169";
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("START", 0, 4);
  } else if (obj.type === "finish") {
    ctx.fillStyle = "rgba(214,158,46,0.3)";
    ctx.fillRect(-obj.w / 2, -obj.h / 2, obj.w, obj.h);
    ctx.fillStyle = "#d69e2e";
    ctx.fillRect(-2, -obj.h / 2 + 4, 4, obj.h - 8);
    ctx.fillStyle = "#f6e05e";
    ctx.beginPath();
    ctx.moveTo(2, -obj.h / 2 + 6);
    ctx.lineTo(22, -2);
    ctx.lineTo(2, 4);
    ctx.fill();
  }

  if (obj.movable && SHAPE_TYPES.includes(obj.type)) {
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = "9px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("PUSH", 0, obj.h / 2 + 12);
  }

  ctx.restore();
}

function drawSelectionOutline(ctx, obj) {
  const { corners } = getHandlePositions(obj);
  ctx.strokeStyle = "#6366f1";
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  if (obj.type === "circle") {
    ctx.arc(obj.x, obj.y, obj.w / 2 + 4, 0, Math.PI * 2);
  } else if (obj.type === "triangle") {
    const v = getTriangleVerts(obj);
    ctx.moveTo(v[0].x, v[0].y);
    v.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.closePath();
  } else {
    ctx.moveTo(corners[0].x, corners[0].y);
    corners.forEach((c) => ctx.lineTo(c.x, c.y));
    ctx.closePath();
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawSelection(ctx, obj) {
  drawSelectionOutline(ctx, obj);
  const { corners, rotate, pivot } = getHandlePositions(obj);

  if (state.editSubMode === "resize") {
    for (const c of corners) {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#6366f1";
      ctx.lineWidth = 1.5;
      ctx.fillRect(c.x - 6, c.y - 6, 12, 12);
      ctx.strokeRect(c.x - 6, c.y - 6, 12, 12);
    }
  }

  if (state.editSubMode === "rotate") {
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pivot.x, pivot.y);
    ctx.lineTo(rotate.x, rotate.y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#6366f1";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pivot.x, pivot.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(rotate.x - 6, rotate.y - 6, 12, 12);
    ctx.strokeRect(rotate.x - 6, rotate.y - 6, 12, 12);
  }
}

function drawStickman(ctx, p) {
  const cx = p.x + p.w / 2;
  const headY = p.y + 8;
  const bodyTop = p.y + 14;
  const bodyBot = p.y + 30;
  const phase = p.walkPhase;

  ctx.strokeStyle = "#e8e8f0";
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";

  ctx.beginPath();
  ctx.arc(cx, headY, 7, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx, bodyTop);
  ctx.lineTo(cx, bodyBot);
  ctx.stroke();

  const armSwing = p.grounded ? Math.sin(phase) * 8 : -6;
  ctx.beginPath();
  ctx.moveTo(cx, bodyTop + 4);
  ctx.lineTo(cx - 10 + armSwing * p.facing, bodyTop + 14);
  ctx.moveTo(cx, bodyTop + 4);
  ctx.lineTo(cx + 10 - armSwing * p.facing, bodyTop + 14);
  ctx.stroke();

  const legSwing = p.grounded ? Math.sin(phase) * 10 : 5;
  ctx.beginPath();
  ctx.moveTo(cx, bodyBot);
  ctx.lineTo(cx - 8 + legSwing * p.facing, p.y + p.h - 2);
  ctx.moveTo(cx, bodyBot);
  ctx.lineTo(cx + 8 - legSwing * p.facing, p.y + p.h - 2);
  ctx.stroke();
}

function drawWorldOverlay(ctx, text, color) {
  const cx = state.camera.x + VIEW_W / 2;
  const cy = state.camera.y + VIEW_H / 2;
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(state.camera.x, state.camera.y, VIEW_W, VIEW_H);
  ctx.fillStyle = color;
  ctx.font = "bold 2rem sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(text, cx, cy);
}

render();
