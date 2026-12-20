import * as THREE from "./vendor/three.module.min.js";

const canvas = document.getElementById("game");
const titleScreen = document.getElementById("title-screen");
const overScreen = document.getElementById("over-screen");
const hud = document.getElementById("hud");
const scoreEl = document.getElementById("score");
const bestEl = document.getElementById("best");
const titleBestEl = document.getElementById("title-best");
const finalScoreEl = document.getElementById("final-score");
const overBestEl = document.getElementById("over-best");
const overReasonEl = document.getElementById("over-reason");
const chaseFill = document.getElementById("chase-fill");
const chaseMeter = document.getElementById("chase-meter");
const dangerVignette = document.getElementById("danger-vignette");
const pauseScreen = document.getElementById("pause-screen");
const touchLayer = document.getElementById("touch-layer");
const hapticDrag = document.getElementById("haptic-drag");
const muteBtn = document.getElementById("btn-mute");
const pauseBtn = document.getElementById("btn-pause");
const turnPrompt = document.getElementById("turn-prompt");
const roomLabel = document.getElementById("room-name");

const BEST_KEY = "pounce-gap-best";
const MUTE_KEY = "pounce-gap-mute";
const LANE_W = 1.42;
const LANES = [-LANE_W, 0, LANE_W];
const SEG_LEN = 4;
const SEG_AHEAD = 16;
const SEG_BEHIND = 4;
const BASE_SPEED = 8.4;
const MAX_SPEED = 15.2;
const JUMP_TIME = 0.64;
const JUMP_HEIGHT = 1.15;
const ROLL_TIME = 0.62;
const LANE_BLEND = 14;
const CAT_GAP = 3.3;
const FACE_FORWARD = Math.PI / 2;
const TURN_LEAD = 1.35;
const TURN_COMMIT_PAST = 1.9;
const TURN_MISS_PAST = 2.05;
const ROOM_ORDER = ["hallway", "kitchen", "living", "bedroom", "bathroom", "dining"];
const DIRS = [
  { dx: 0, dz: -1, yaw: Math.PI / 2 },
  { dx: 1, dz: 0, yaw: 0 },
  { dx: 0, dz: 1, yaw: -Math.PI / 2 },
  { dx: -1, dz: 0, yaw: Math.PI },
];
const query = new URLSearchParams(location.search);
const autoTurn = query.has("autoturn");
const autoAssistOn = autoTurn || query.has("assist");
let viewW = 0;
let viewH = 0;
let muted = localStorage.getItem(MUTE_KEY) === "1";
let audioCtx = null;
const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
const isMobileLike = coarsePointer || Math.min(window.innerWidth, window.innerHeight) <= 820;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const state = {
  mode: "title",
  score: 0,
  best: Number(localStorage.getItem(BEST_KEY) || 0),
  mouse: null,
  cat: null,
  segments: new Map(),
  path: [],
  gen: null,
  room: "hallway",
  camYaw: FACE_FORWARD,
  particles: [],
  shake: 0,
  time: 0,
  reason: "",
  closeness: 0,
  paused: false,
  speed: BASE_SPEED,
};

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.28;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xfff1dc);
scene.fog = new THREE.Fog(0xffe4c4, 20, 52);

const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 120);
const camTarget = new THREE.Vector3();
const lookTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();

const hemi = new THREE.HemisphereLight(0xfff7ea, 0x8a5a32, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d2, 1.55);
sun.position.set(-6, 14, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 36;
sun.shadow.camera.left = -10;
sun.shadow.camera.right = 10;
sun.shadow.camera.top = 12;
sun.shadow.camera.bottom = -8;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.02;
scene.add(sun);
scene.add(sun.target);
const fill = new THREE.DirectionalLight(0xffd2a0, 0.38);
fill.position.set(8, 5, -6);
scene.add(fill);
const lampLight = new THREE.PointLight(0xffd7a0, 1.15, 16, 1.6);
lampLight.position.set(0, 5.4, 0);
scene.add(lampLight);

const geos = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 22, 16),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 16),
  cone: new THREE.ConeGeometry(0.5, 1, 14),
  disc: new THREE.CircleGeometry(0.5, 20),
};
const matCache = new Map();
const particleMeshes = [];
const lightGroup = new THREE.Group();
scene.add(lightGroup);
const ceiling = new THREE.Mesh(
  new THREE.PlaneGeometry(16, 48),
  new THREE.MeshStandardMaterial({ color: 0xf7efe4, roughness: 0.92, metalness: 0 })
);
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = 7.4;
scene.add(ceiling);

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function randInt(min, max) {
  return Math.floor(rand(min, max + 1));
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function angleDelta(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function forwardOf(yaw) {
  return { x: Math.cos(yaw), z: -Math.sin(yaw) };
}

function rightOf(yaw) {
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}

function hash2(a, b) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function makeToonGradient() {
  const data = new Uint8Array([
    70, 62, 78, 255,
    150, 142, 156, 255,
    214, 208, 216, 255,
    255, 255, 255, 255,
  ]);
  const texture = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

const toonGradient = makeToonGradient();
const outlineMat = new THREE.MeshBasicMaterial({ color: 0x2a1830, side: THREE.BackSide });

function mat(color, opts = {}) {
  const key = `toon|${color}|${opts.emissive ?? 0}|${opts.eInt ?? 0}`;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshToonMaterial({
      color,
      gradientMap: toonGradient,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.eInt ?? 0,
    }));
  }
  return matCache.get(key);
}

function addOutline(part, inflate = 1.08) {
  const outline = new THREE.Mesh(part.geometry, outlineMat);
  outline.scale.setScalar(inflate);
  outline.castShadow = false;
  outline.receiveShadow = false;
  part.add(outline);
  return outline;
}

function paintNoise(ctx, size, color, count, alpha, span = 2) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * span, 1 + Math.random() * span);
  }
  ctx.globalAlpha = 1;
}

function makeTexture(draw, size = 256) {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = size;
  draw(sheet.getContext("2d"), size);
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

const textures = {
  floor: makeTexture((ctx, size) => {
    ctx.fillStyle = "#c9844a";
    ctx.fillRect(0, 0, size, size);
    const plank = size / 8;
    for (let y = 0; y < size; y += plank) {
      const shade = (y / plank) % 2 === 0 ? "#b56d38" : "#d49258";
      ctx.fillStyle = shade;
      ctx.fillRect(0, y, size, plank - 1);
      ctx.strokeStyle = "rgba(92, 48, 18, 0.42)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 214, 160, 0.18)";
      for (let x = 8; x < size; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, y + 4);
        ctx.bezierCurveTo(x + 10, y + plank * 0.4, x - 6, y + plank * 0.7, x + 8, y + plank - 4);
        ctx.stroke();
      }
    }
    paintNoise(ctx, size, "#8a4e24", 180, 0.12, 2);
  }, 512),
  wood: makeTexture((ctx, size) => {
    ctx.fillStyle = "#b56a32";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 5) {
      ctx.fillStyle = y % 10 === 0 ? "rgba(92, 48, 18, 0.28)" : "rgba(232, 176, 104, 0.2)";
      ctx.fillRect(0, y, size, 2);
    }
    paintNoise(ctx, size, "#7a431c", 220, 0.16, 2);
  }),
  wall: makeTexture((ctx, size) => {
    ctx.fillStyle = "#f4e4cc";
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += 32) {
      ctx.fillStyle = x % 64 === 0 ? "rgba(214, 122, 92, 0.16)" : "rgba(255, 248, 236, 0.35)";
      ctx.fillRect(x, 0, 16, size);
    }
    ctx.strokeStyle = "rgba(196, 140, 96, 0.18)";
    for (let y = 16; y < size; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    paintNoise(ctx, size, "#e2c8a4", 120, 0.14, 2);
  }),
  tile: makeTexture((ctx, size) => {
    const cell = size / 8;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#f4f7fb" : "#d5dee8";
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    ctx.strokeStyle = "rgba(120, 140, 160, 0.35)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(i * cell, 0);
      ctx.lineTo(i * cell, size);
      ctx.moveTo(0, i * cell);
      ctx.lineTo(size, i * cell);
      ctx.stroke();
    }
    paintNoise(ctx, size, "#9aa8b8", 80, 0.08, 2);
  }, 512),
  carpet: makeTexture((ctx, size) => {
    ctx.fillStyle = "#c45c4a";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#a33f38";
    for (let y = 0; y < size; y += 16) ctx.fillRect(0, y, size, 3);
    ctx.strokeStyle = "rgba(255, 214, 170, 0.28)";
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, size - 36, size - 36);
    paintNoise(ctx, size, "#7a2e28", 260, 0.16, 2);
  }, 512),
  bath: makeTexture((ctx, size) => {
    const cell = size / 6;
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#e7f6ff" : "#8ecae6";
        ctx.fillRect(x * cell, y * cell, cell - 1, cell - 1);
      }
    }
    paintNoise(ctx, size, "#5aa0c4", 70, 0.1, 2);
  }, 512),
  fabric: makeTexture((ctx, size) => {
    ctx.fillStyle = "#c45c4a";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(90, 28, 24, 0.18)";
    for (let i = 0; i < size; i += 4) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    paintNoise(ctx, size, "#7a2e28", 160, 0.12, 2);
  }),
};
textures.floor.repeat.set(1.4, 1.4);
textures.wall.repeat.set(1.2, 1.6);
textures.fabric.repeat.set(2, 2);
textures.tile.repeat.set(1.6, 1.6);
textures.carpet.repeat.set(1.3, 1.3);
textures.bath.repeat.set(1.5, 1.5);

const floorMat = new THREE.MeshToonMaterial({ map: textures.floor, gradientMap: toonGradient, color: 0xffe0b0 });
const wallMat = new THREE.MeshToonMaterial({ map: textures.wall, gradientMap: toonGradient, color: 0xfff4e4 });
const woodMat = new THREE.MeshToonMaterial({ map: textures.wood, gradientMap: toonGradient, color: 0xffd2a0 });
const fabricMat = new THREE.MeshToonMaterial({ map: textures.fabric, gradientMap: toonGradient, color: 0xff8d7a });
const tileMat = new THREE.MeshToonMaterial({ map: textures.tile, gradientMap: toonGradient, color: 0xffffff });
const carpetMat = new THREE.MeshToonMaterial({ map: textures.carpet, gradientMap: toonGradient, color: 0xffd0c4 });
const bathMat = new THREE.MeshToonMaterial({ map: textures.bath, gradientMap: toonGradient, color: 0xffffff });
const bedroomFloorMat = new THREE.MeshToonMaterial({ map: textures.carpet, gradientMap: toonGradient, color: 0xe9d5ff });

const ROOMS = {
  hallway: { floor: floorMat, wall: 0xfff4e4, trim: 0xf7f1e6, stripe: 0xffb703, door: 0x7c3aed },
  kitchen: { floor: tileMat, wall: 0xf4f8fc, trim: 0xe7eef5, stripe: 0xff6b6b, door: 0xf97316 },
  living: { floor: carpetMat, wall: 0xffe6cc, trim: 0xf6d7b0, stripe: 0xffb703, door: 0xb45309 },
  bedroom: { floor: bedroomFloorMat, wall: 0xf6eeff, trim: 0xeadcff, stripe: 0xc4b5fd, door: 0x7c3aed },
  bathroom: { floor: bathMat, wall: 0xeaf7ff, trim: 0xd7eefb, stripe: 0x38bdf8, door: 0x0284c7 },
  dining: { floor: floorMat, wall: 0xffe8cf, trim: 0xf3d2a8, stripe: 0xd97706, door: 0x9a3412 },
};

function roomLook(name) {
  return ROOMS[name] || ROOMS.hallway;
}

const wallMats = new Map();
function wallMaterial(look) {
  if (!wallMats.has(look.wall)) {
    wallMats.set(look.wall, new THREE.MeshToonMaterial({
      map: textures.wall,
      gradientMap: toonGradient,
      color: look.wall,
    }));
  }
  return wallMats.get(look.wall);
}

function mesh(geo, color, opts = {}) {
  const m = new THREE.Mesh(geo, mat(color, opts));
  m.castShadow = opts.cast !== false;
  m.receiveShadow = opts.receive !== false;
  return m;
}

function addBox(parent, color, sx, sy, sz, x, y, z, opts = {}) {
  const m = mesh(geos.box, color, opts);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  parent.add(m);
  if (opts.outline) addOutline(m, opts.outline === true ? 1.08 : opts.outline);
  return m;
}

function addSphere(parent, color, r, x, y, z, opts = {}) {
  const m = mesh(geos.sphere, color, opts);
  m.scale.setScalar(r * 2);
  m.position.set(x, y, z);
  parent.add(m);
  if (opts.outline) addOutline(m, opts.outline === true ? 1.1 : opts.outline);
  return m;
}

function addCyl(parent, color, r, h, x, y, z, opts = {}) {
  const m = mesh(geos.cyl, color, opts);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y, z);
  parent.add(m);
  if (opts.outline) addOutline(m, opts.outline === true ? 1.1 : opts.outline);
  return m;
}

function makeLeg(parent, color, shoe, x, z, len = 0.16) {
  const leg = new THREE.Group();
  leg.position.set(x, 0.18, z);
  addCyl(leg, color, 0.042, len, 0, -len * 0.42, 0, { outline: true });
  const foot = addSphere(leg, shoe, 0.055, 0.02, -len * 0.92, 0.01, { outline: true });
  foot.scale.set(0.14, 0.08, 0.1);
  parent.add(leg);
  return leg;
}

function makeArm(parent, color, x, z) {
  const arm = new THREE.Group();
  arm.position.set(x, 0.3, z);
  addCyl(arm, color, 0.038, 0.16, 0, -0.07, 0, { outline: true });
  addSphere(arm, 0xffe7d2, 0.045, 0, -0.16, 0, { outline: true });
  parent.add(arm);
  return arm;
}

function makeMouse() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.62);
  const torso = addSphere(body, 0xf2f6fb, 0.2, -0.02, 0.28, 0, { outline: true });
  torso.scale.set(0.5, 0.42, 0.4);
  addSphere(body, 0xffffff, 0.12, 0.04, 0.24, 0);
  addBox(body, 0x2f7dff, 0.34, 0.22, 0.34, 0.0, 0.3, 0, { outline: true });
  addBox(body, 0xfff4c8, 0.16, 0.16, 0.28, 0.12, 0.3, 0);
  addBox(body, 0xff4d8d, 0.18, 0.16, 0.14, -0.12, 0.34, 0, { outline: true });
  addSphere(body, 0xfff7fb, 0.17, 0.16, 0.4, 0, { outline: true });
  addSphere(body, 0xffe8f0, 0.09, 0.28, 0.34, 0, { outline: true });
  const earL = addSphere(body, 0xf7fbff, 0.11, 0.1, 0.56, -0.12, { outline: true });
  const earR = addSphere(body, 0xf7fbff, 0.11, 0.1, 0.56, 0.12, { outline: true });
  earL.scale.set(0.16, 0.24, 0.08);
  earR.scale.set(0.16, 0.24, 0.08);
  addSphere(earL, 0xff7aa2, 0.06, 0.01, 0, 0.01, { cast: false });
  addSphere(earR, 0xff7aa2, 0.06, 0.01, 0, 0.01, { cast: false });
  addSphere(body, 0xffffff, 0.055, 0.28, 0.43, -0.06, { cast: false });
  addSphere(body, 0xffffff, 0.055, 0.28, 0.43, 0.06, { cast: false });
  addSphere(body, 0x1b1430, 0.032, 0.32, 0.43, -0.06, { cast: false });
  addSphere(body, 0x1b1430, 0.032, 0.32, 0.43, 0.06, { cast: false });
  addSphere(body, 0xffffff, 0.012, 0.34, 0.445, -0.05, { cast: false });
  addSphere(body, 0xffffff, 0.012, 0.34, 0.445, 0.07, { cast: false });
  addSphere(body, 0xff5d7a, 0.03, 0.36, 0.33, 0, { cast: false });
  addSphere(body, 0xffb3c4, 0.028, 0.3, 0.36, -0.1, { cast: false });
  addSphere(body, 0xffb3c4, 0.028, 0.3, 0.36, 0.1, { cast: false });
  addBox(body, 0xffd23f, 0.08, 0.05, 0.22, 0.02, 0.48, 0);
  const legs = [
    makeLeg(body, 0x2f7dff, 0xff4d6d, 0.08, -0.09, 0.16),
    makeLeg(body, 0x2f7dff, 0xff4d6d, 0.08, 0.09, 0.16),
    makeLeg(body, 0x2f7dff, 0xff4d6d, -0.1, -0.09, 0.16),
    makeLeg(body, 0x2f7dff, 0xff4d6d, -0.1, 0.09, 0.16),
  ];
  const arms = [
    makeArm(body, 0x2f7dff, 0.02, -0.18),
    makeArm(body, 0x2f7dff, 0.02, 0.18),
  ];
  const tail = new THREE.Group();
  tail.position.set(-0.22, 0.24, 0);
  addCyl(tail, 0xff9ec4, 0.028, 0.24, -0.08, 0.04, 0, { outline: true }).rotation.z = 1.05;
  addCyl(tail, 0xff9ec4, 0.02, 0.18, -0.2, 0.14, 0, { outline: true }).rotation.z = 0.35;
  addSphere(tail, 0xff7aa2, 0.035, -0.28, 0.2, 0, { outline: true });
  body.add(tail);
  const shadow = new THREE.Mesh(geos.disc, new THREE.MeshBasicMaterial({ color: 0x3b2414, transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  shadow.scale.set(0.78, 0.5, 1);
  root.add(shadow);
  return { root, body, tail, legs, arms, shadow };
}

function makeCat() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.72);
  const torso = addSphere(body, 0xff9a2e, 0.26, -0.02, 0.34, 0, { outline: true });
  torso.scale.set(0.68, 0.52, 0.5);
  addSphere(body, 0xfff1d6, 0.16, 0.08, 0.26, 0);
  addBox(body, 0xff7a1a, 0.08, 0.04, 0.42, -0.02, 0.46, 0);
  addSphere(body, 0xffb14a, 0.2, 0.22, 0.48, 0, { outline: true });
  addSphere(body, 0xfff4e4, 0.1, 0.36, 0.4, 0, { outline: true });
  const earL = mesh(geos.cone, 0xff9a2e);
  earL.scale.set(0.13, 0.24, 0.09);
  earL.position.set(0.16, 0.68, -0.1);
  body.add(earL);
  addOutline(earL, 1.12);
  const earR = earL.clone();
  earR.position.z = 0.1;
  body.add(earR);
  addOutline(earR, 1.12);
  addSphere(body, 0xffffff, 0.055, 0.36, 0.5, -0.07, { cast: false });
  addSphere(body, 0xffffff, 0.055, 0.36, 0.5, 0.07, { cast: false });
  addSphere(body, 0x1a8f3c, 0.034, 0.4, 0.5, -0.07, { cast: false });
  addSphere(body, 0x1a8f3c, 0.034, 0.4, 0.5, 0.07, { cast: false });
  addSphere(body, 0x142018, 0.018, 0.42, 0.5, -0.07, { cast: false });
  addSphere(body, 0x142018, 0.018, 0.42, 0.5, 0.07, { cast: false });
  addSphere(body, 0xff6b8a, 0.03, 0.44, 0.39, 0, { cast: false });
  addBox(body, 0x3b82f6, 0.24, 0.08, 0.3, 0.12, 0.58, 0, { outline: true });
  addBox(body, 0x1e3a8a, 0.18, 0.035, 0.22, 0.28, 0.56, 0);
  addBox(body, 0xff3b5c, 0.24, 0.06, 0.32, 0.02, 0.32, 0, { outline: true });
  addSphere(body, 0xffe14a, 0.04, 0.16, 0.28, 0.12, { emissive: 0xffc107, eInt: 0.35 });
  const legs = [
    makeLeg(body, 0xff9a2e, 0xfff4e4, 0.12, -0.11, 0.22),
    makeLeg(body, 0xff9a2e, 0xfff4e4, 0.12, 0.11, 0.22),
    makeLeg(body, 0xff9a2e, 0xfff4e4, -0.12, -0.11, 0.22),
    makeLeg(body, 0xff9a2e, 0xfff4e4, -0.12, 0.11, 0.22),
  ];
  const arms = [
    makeArm(body, 0xff9a2e, 0.04, -0.22),
    makeArm(body, 0xff9a2e, 0.04, 0.22),
  ];
  const tail = new THREE.Group();
  tail.position.set(-0.3, 0.36, 0);
  const tailA = addCyl(tail, 0xff9a2e, 0.04, 0.3, -0.1, 0.05, 0, { outline: true });
  tailA.rotation.z = 0.85;
  const tailB = addCyl(tail, 0xff7a1a, 0.032, 0.24, -0.26, 0.18, 0, { outline: true });
  tailB.rotation.z = 0.2;
  addSphere(tail, 0xfff4e4, 0.04, -0.36, 0.24, 0, { outline: true });
  body.add(tail);
  const shadow = new THREE.Mesh(geos.disc, new THREE.MeshBasicMaterial({ color: 0x3b2414, transparent: true, opacity: 0.3, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  shadow.scale.set(1.02, 0.66, 1);
  root.add(shadow);
  return { root, body, tail, legs, arms, shadow };
}

const mouseRig = makeMouse();
const catRig = makeCat();
scene.add(mouseRig.root);
scene.add(catRig.root);

function makePlant() {
  const g = new THREE.Group();
  addCyl(g, 0xc46a3a, 0.15, 0.2, 0, 0.1, 0, { rough: 0.72 });
  addCyl(g, 0xa85a32, 0.12, 0.04, 0, 0.2, 0, { rough: 0.7 });
  addSphere(g, 0x22c55e, 0.22, 0, 0.38, 0, { outline: true });
  addSphere(g, 0x86efac, 0.14, -0.1, 0.5, 0.05, { outline: true });
  addSphere(g, 0x16a34a, 0.13, 0.1, 0.46, -0.06, { outline: true });
  addSphere(g, 0xbbf7d0, 0.08, 0.02, 0.58, 0.02);
  return g;
}

function makeChair() {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(geos.box, woodMat);
  seat.scale.set(0.5, 0.07, 0.48);
  seat.position.set(0, 0.36, 0);
  seat.castShadow = true;
  g.add(seat);
  addBox(g, 0xc9844a, 0.46, 0.04, 0.42, 0, 0.41, 0.01, { rough: 0.7 });
  for (const [x, z] of [[-0.16, -0.15], [0.16, -0.15], [-0.16, 0.15], [0.16, 0.15]]) {
    addCyl(g, 0x8a4e24, 0.028, 0.34, x, 0.17, z);
  }
  addBox(g, 0xa85a2c, 0.5, 0.38, 0.06, 0, 0.58, -0.2);
  addBox(g, 0xd7a066, 0.4, 0.06, 0.04, 0, 0.62, -0.17);
  return g;
}

function makeBooks() {
  const g = new THREE.Group();
  addBox(g, 0xff3b5c, 0.72, 0.09, 0.48, 0, 0.06, 0, { outline: true });
  addBox(g, 0xfff7ed, 0.66, 0.02, 0.42, 0.01, 0.11, 0.01, { cast: false });
  addBox(g, 0x3b82f6, 0.64, 0.08, 0.42, 0.02, 0.17, 0.02, { outline: true });
  addBox(g, 0xffd23f, 0.56, 0.07, 0.38, -0.02, 0.25, -0.01, { outline: true });
  addBox(g, 0x22c55e, 0.5, 0.06, 0.34, 0.01, 0.32, 0, { outline: true });
  return g;
}

function makeTable() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(geos.box, woodMat);
  top.scale.set(1.18, 0.07, 0.8);
  top.position.set(0, 0.72, 0);
  top.castShadow = true;
  g.add(top);
  addBox(g, 0x8a4e24, 1.08, 0.08, 0.7, 0, 0.64, 0);
  for (const [x, z] of [[-0.44, -0.28], [0.44, -0.28], [-0.44, 0.28], [0.44, 0.28]]) {
    addCyl(g, 0x7a431c, 0.035, 0.64, x, 0.32, z);
  }
  return g;
}

function makeSofa() {
  const g = new THREE.Group();
  const base = new THREE.Mesh(geos.box, fabricMat);
  base.scale.set(1.22, 0.28, 0.72);
  base.position.set(0, 0.26, 0);
  base.castShadow = true;
  g.add(base);
  const back = new THREE.Mesh(geos.box, fabricMat);
  back.scale.set(1.22, 0.46, 0.16);
  back.position.set(0, 0.56, -0.28);
  back.castShadow = true;
  g.add(back);
  addBox(g, 0xff6b6b, 0.16, 0.32, 0.72, -0.58, 0.44, 0, { outline: true });
  addBox(g, 0xff6b6b, 0.16, 0.32, 0.72, 0.58, 0.44, 0, { outline: true });
  addBox(g, 0xfff4d6, 0.42, 0.12, 0.32, -0.22, 0.46, 0.04, { outline: true });
  addBox(g, 0x7dd3fc, 0.38, 0.12, 0.3, 0.24, 0.46, 0.02, { outline: true });
  addCyl(g, 0x6b4428, 0.035, 0.12, -0.46, 0.06, 0.22);
  addCyl(g, 0x6b4428, 0.035, 0.12, 0.46, 0.06, 0.22);
  return g;
}

function makeCabinet() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(geos.box, woodMat);
  body.scale.set(1.08, 1.38, 0.64);
  body.position.set(0, 0.72, 0);
  body.castShadow = true;
  g.add(body);
  addBox(g, 0x8a4e24, 1.12, 0.06, 0.68, 0, 1.42, 0);
  addBox(g, 0xc9844a, 0.02, 1.2, 0.02, 0, 0.72, 0.33, { cast: false });
  addBox(g, 0xf6efe4, 0.46, 1.05, 0.03, -0.26, 0.72, 0.33, { rough: 0.55 });
  addBox(g, 0xf6efe4, 0.46, 1.05, 0.03, 0.26, 0.72, 0.33, { rough: 0.55 });
  addSphere(g, 0xd6b25e, 0.03, -0.08, 0.72, 0.36, { metal: 0.55, rough: 0.3 });
  addSphere(g, 0xd6b25e, 0.03, 0.08, 0.72, 0.36, { metal: 0.55, rough: 0.3 });
  return g;
}

function makeLight(z) {
  const g = new THREE.Group();
  addCyl(g, 0xf4efe6, 0.025, 0.42, 0, 0.16, 0, { cast: false });
  addCyl(g, 0xffe2a8, 0.24, 0.08, 0, -0.08, 0, { emissive: 0xffc978, eInt: 0.7, cast: false });
  addSphere(g, 0xfff1c2, 0.06, 0, -0.14, 0, { emissive: 0xffe2a0, eInt: 0.8, cast: false });
  g.position.set(0, 6.55, z);
  return g;
}

function makeFrame(side) {
  const g = new THREE.Group();
  addBox(g, 0x8a4e24, 0.06, 0.62, 0.48, 0, 0, 0);
  addBox(g, 0xf7efe2, 0.02, 0.5, 0.36, side * 0.03, 0, 0, { cast: false });
  addBox(g, 0x7aa0b8, 0.015, 0.28, 0.22, side * 0.04, -0.02, 0, { cast: false });
  addBox(g, 0xd9896a, 0.015, 0.12, 0.16, side * 0.045, 0.08, 0.04, { cast: false });
  return g;
}

function seedLights() {
  lightGroup.clear();
}

function laneX(lane) {
  return LANES[lane];
}

function cellKey(gx, gz) {
  return gx + "," + gz;
}

function obstacleMesh(kind, room) {
  if (kind === "jump") {
    if (room === "kitchen") return makeChair();
    if (room === "bedroom") return makeBooks();
    return Math.random() < 0.5 ? makeBooks() : makeChair();
  }
  if (kind === "roll") return makeTable();
  if (kind === "block") {
    if (room === "kitchen" || room === "bathroom") return makeCabinet();
    if (room === "living" || room === "bedroom") return makeSofa();
    return Math.random() < 0.55 ? makeSofa() : makeCabinet();
  }
  const pit = new THREE.Group();
  addBox(pit, 0x2a2118, 1.15, 0.08, 1.7, 0, -0.02, 0, { cast: false });
  addBox(pit, 0x1a140f, 1.02, 0.2, 1.55, 0, -0.16, 0, { cast: false });
  return pit;
}

function addFloor(group, material, sx, sz, x, z) {
  const floor = new THREE.Mesh(geos.box, material);
  floor.scale.set(sx, 0.16, sz);
  floor.position.set(x, -0.08, z);
  floor.receiveShadow = true;
  group.add(floor);
  return floor;
}

function addPathFloor(group, material, width, length, x, z, yaw, y) {
  const floor = new THREE.Mesh(geos.box, material);
  floor.scale.set(width, 0.16, length);
  floor.position.set(x, y, z);
  floor.rotation.y = yaw - Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  return floor;
}

function addWallRun(group, look, x, z, sx, sz) {
  const wall = new THREE.Mesh(geos.box, wallMaterial(look));
  wall.scale.set(sx, 4.6, sz);
  wall.position.set(x, 2.2, z);
  wall.receiveShadow = true;
  group.add(wall);
  const alongZ = sz >= sx;
  addBox(group, look.trim, alongZ ? 0.36 : sx, 0.18, alongZ ? sz : 0.36, x, 0.09, z, { cast: false });
  addBox(group, look.trim, alongZ ? 0.34 : sx * 0.96, 0.1, alongZ ? sz : 0.34, x, 4.42, z, { cast: false });
}

function addLaneMarks(group, look, length, z = 0) {
  for (const x of [-2.35, 2.35]) addBox(group, look.stripe, 0.1, 0.05, length, x, 0.025, z, { cast: false });
  for (const x of [-LANE_W / 2, LANE_W / 2]) addBox(group, 0xfff1c9, 0.05, 0.025, length * 0.92, x, 0.025, z, { cast: false });
}

function addRoomDecor(group, room, index, side) {
  const x = side * 2.55;
  if (room === "kitchen") {
    addBox(group, 0xf8fafc, 0.7, 0.92, 1.5, side * 2.62, 0.46, 0.2, { outline: true });
    addBox(group, 0xcbd5e1, 0.74, 0.08, 1.54, side * 2.62, 0.94, 0.2);
    if (hash2(index, side + 4) > 0.45) addBox(group, 0xe2e8f0, 0.62, 1.7, 0.7, side * 2.58, 0.85, -0.9, { outline: true });
    return;
  }
  if (room === "living") {
    addBox(group, 0x1f2937, 0.12, 0.7, 1.15, side * 2.95, 1.35, 0, { outline: true });
    addBox(group, 0x38bdf8, 0.04, 0.52, 0.92, side * 2.88, 1.35, 0, { cast: false });
    const plant = makePlant();
    plant.position.set(x, 0, 0.85);
    plant.scale.setScalar(0.85);
    group.add(plant);
    return;
  }
  if (room === "bedroom") {
    addBox(group, 0xf8fafc, 0.85, 0.28, 1.45, side * 2.5, 0.28, 0.15, { outline: true });
    addBox(group, 0xc4b5fd, 0.78, 0.1, 1.2, side * 2.5, 0.46, 0.2);
    addBox(group, 0xfde68a, 0.34, 0.12, 0.28, side * 2.42, 0.52, 0.62);
    return;
  }
  if (room === "bathroom") {
    addBox(group, 0xf8fafc, 0.78, 0.42, 1.35, side * 2.52, 0.28, 0.1, { outline: true });
    addBox(group, 0x7dd3fc, 0.62, 0.08, 1.15, side * 2.52, 0.5, 0.1, { cast: false });
    addCyl(group, 0xe2e8f0, 0.16, 0.42, side * 2.55, 0.28, -0.95);
    return;
  }
  if (room === "dining") {
    addBox(group, 0x92400e, 0.7, 0.08, 1.2, side * 2.5, 0.78, 0);
    addCyl(group, 0x7c2d12, 0.04, 0.74, side * 2.5, 0.37, 0.4);
    addCyl(group, 0x7c2d12, 0.04, 0.74, side * 2.5, 0.37, -0.4);
    return;
  }
  if (hash2(index, side + 3) > 0.62) {
    addBox(group, roomLook(room).door, 0.08, 1.7, 0.78, side * 2.98, 0.95, 0);
    addBox(group, 0xc4b5fd, 0.03, 1.5, 0.62, side * 2.93, 0.95, 0);
    addSphere(group, 0xd6b25e, 0.025, side * 2.9, 0.95, 0.22);
  } else if (hash2(index, side + 8) > 0.48) {
    const plant = makePlant();
    plant.position.set(x, 0, 0.6);
    plant.scale.setScalar(0.9);
    group.add(plant);
  }
  if (hash2(index, side + 14) > 0.55) {
    const frame = makeFrame(side);
    frame.position.set(side * 2.98, 2.15, -0.4);
    group.add(frame);
  }
}

function addChevron(group, dir, z) {
  const sign = dir === "left" ? 1 : -1;
  for (let i = 0; i < 3; i++) {
    const mark = addBox(group, 0xffe14a, 0.42, 0.05, 0.16, sign * (0.15 + i * 0.28), 0.04, z + i * 0.22, { cast: false });
    mark.rotation.y = sign * 0.7;
  }
}

function patternFor(chunk) {
  const dist = chunk.s0;
  const difficulty = clamp((dist - 20) / 220, 0, 1);
  const safe = randInt(0, 2);
  const specs = [];
  const s = chunk.s0 + SEG_LEN * 0.5;
  const kinds = ["jump", "roll", "block", "gap"];

  const place = (lane, kind) => {
    if (lane === safe && kind === "block") kind = difficulty > 0.35 && Math.random() < 0.55 ? "jump" : "roll";
    if (lane === safe && kind === "gap" && difficulty < 0.25) return;
    specs.push({ lane, kind, s });
  };

  if (Math.random() < 0.42 + difficulty * 0.25) place(safe, kinds[randInt(0, difficulty > 0.4 ? 3 : 1)]);
  for (let lane = 0; lane < 3; lane++) {
    if (lane === safe) continue;
    if (Math.random() < 0.55 + difficulty * 0.3) place(lane, kinds[randInt(0, 3)]);
  }
  if (!specs.length) place((safe + 1) % 3, "jump");
  return specs;
}

function buildStraight(chunk) {
  const group = new THREE.Group();
  const look = roomLook(chunk.room);
  group.position.set(chunk.cx, 0, chunk.cz);
  group.rotation.y = chunk.yaw - Math.PI / 2;
  addFloor(group, look.floor, 5.2, SEG_LEN, 0, 0);
  addLaneMarks(group, look, SEG_LEN);
  for (const side of [-1, 1]) {
      addWallRun(group, look, side * 3.15, 0, 0.28, SEG_LEN);
    addRoomDecor(group, chunk.room, chunk.index, side);
  }
  const lamp = makeLight(0);
  lamp.position.set(0, 6.55, 0);
  group.add(lamp);

  const obstacles = [];
  for (const spec of chunk.specs) {
    const meshObj = obstacleMesh(spec.kind, chunk.room);
    const localZ = -(spec.s - (chunk.s0 + SEG_LEN / 2));
    meshObj.position.set(laneX(spec.lane), 0, localZ);
    group.add(meshObj);
    obstacles.push({
      kind: spec.kind,
      lane: spec.lane,
      s: spec.s,
      depth: spec.kind === "gap" ? 1.7 : spec.kind === "roll" ? 1.05 : 0.85,
      hit: false,
    });
  }
  scene.add(group);
  return { index: chunk.index, group, obstacles };
}

function addWorldWall(group, look, x, z, yaw, length, thickness = 0.34) {
  const wall = new THREE.Mesh(geos.box, wallMaterial(look));
  wall.scale.set(thickness, 4.6, length);
  wall.position.set(x, 2.2, z);
  wall.rotation.y = yaw - Math.PI / 2;
  wall.receiveShadow = true;
  group.add(wall);
  const base = addBox(group, look.trim, thickness + 0.05, 0.18, length, x, 0.09, z, { cast: false });
  base.rotation.y = yaw - Math.PI / 2;
  const cap = addBox(group, look.trim, thickness + 0.02, 0.1, length * 0.96, x, 4.42, z, { cast: false });
  cap.rotation.y = yaw - Math.PI / 2;
}

function turnSide(chunk) {
  return chunk.turn === "right" ? 1 : -1;
}

function turnArc(chunk) {
  const radius = SEG_LEN * 0.5;
  const f0 = forwardOf(chunk.yaw);
  const enter = { x: chunk.cx - f0.x * radius, z: chunk.cz - f0.z * radius };
  const side = turnSide(chunk);
  const r0 = rightOf(chunk.yaw);
  return {
    radius,
    side,
    center: { x: enter.x + r0.x * radius * side, z: enter.z + r0.z * radius * side },
  };
}

function sampleTurn(chunk, local) {
  const t = clamp(local / SEG_LEN, 0, 1);
  const arc = turnArc(chunk);
  const yaw = chunk.yaw + angleDelta(chunk.yaw, chunk.yawOut) * t;
  const side = rightOf(yaw);
  return {
    x: arc.center.x - side.x * arc.radius * arc.side,
    z: arc.center.z - side.z * arc.radius * arc.side,
    yaw,
    room: t < 0.38 ? chunk.room : chunk.roomOut,
    chunk,
  };
}

function buildTurn(chunk) {
  const group = new THREE.Group();
  const incoming = roomLook(chunk.room);
  const outgoing = roomLook(chunk.roomOut);
  const arc = turnArc(chunk);
  const exit = forwardOf(chunk.yawOut);
  const enter = forwardOf(chunk.yaw);
  const half = SEG_LEN * 0.5;
  // Keep each arm inside its cell so neighboring room floors do not z-fight.
  addPathFloor(
    group,
    incoming.floor,
    6.35,
    half + 0.12,
    chunk.cx - enter.x * half * 0.5,
    chunk.cz - enter.z * half * 0.5,
    chunk.yaw,
    -0.074,
  );
  addPathFloor(
    group,
    outgoing.floor,
    6.35,
    half + 0.12,
    chunk.cx + exit.x * half * 0.5,
    chunk.cz + exit.z * half * 0.5,
    chunk.yawOut,
    -0.07,
  );
  addPathFloor(group, outgoing.floor, 3.4, 3.4, chunk.cx, chunk.cz, chunk.yawOut, -0.066);

  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const a = sampleTurn(chunk, (i / steps) * SEG_LEN);
    const b = sampleTurn(chunk, ((i + 1) / steps) * SEG_LEN);
    const yaw = a.yaw + angleDelta(a.yaw, b.yaw) * 0.5;
    const side = rightOf(yaw);
    const mx = (a.x + b.x) * 0.5;
    const mz = (a.z + b.z) * 0.5;
    const outer = -arc.side * 3.15;
    const inner = arc.side * 1.58;
    const outerLen = Math.hypot(b.x - a.x, b.z - a.z) * (1 + 3.15 / arc.radius) + 0.16;
    const innerLen = Math.hypot(b.x - a.x, b.z - a.z) * Math.max(0.35, 1 - 1.58 / arc.radius) + 0.16;
    const look = i < steps * 0.55 ? incoming : outgoing;
    addWorldWall(group, look, mx + side.x * outer, mz + side.z * outer, yaw, outerLen);
    addWorldWall(group, look, mx + side.x * inner, mz + side.z * inner, yaw, innerLen, 0.3);
  }

  const fill = addBox(group, incoming.wall, 1.05, 4.6, 1.05, arc.center.x, 2.2, arc.center.z, { cast: true });
  fill.material = wallMaterial(incoming);

  const ahead = forwardOf(chunk.yaw);
  addWorldWall(
    group,
    incoming,
    chunk.cx + ahead.x * 2.2,
    chunk.cz + ahead.z * 2.2,
    chunk.yaw - Math.PI / 2,
    5.3,
  );

  for (let i = 0; i < 3; i++) {
    const pose = sampleTurn(chunk, 0.35 + i * 0.32);
    const side = rightOf(pose.yaw);
    const mark = addBox(
      group,
      0xffe14a,
      0.16,
      0.05,
      0.4,
      pose.x + side.x * arc.side * 0.2,
      0.04,
      pose.z + side.z * arc.side * 0.2,
      { cast: false },
    );
    mark.rotation.y = pose.yaw - Math.PI / 2 + arc.side * 0.65;
  }

  const exitSide = rightOf(chunk.yawOut);
  addBox(group, outgoing.door, 0.2, 2.4, 0.2, chunk.cx + exit.x * 1.7 + exitSide.x * 2.15, 1.2, chunk.cz + exit.z * 1.7 + exitSide.z * 2.15, { outline: true });
  addBox(group, outgoing.door, 0.2, 2.4, 0.2, chunk.cx + exit.x * 1.7 - exitSide.x * 2.15, 1.2, chunk.cz + exit.z * 1.7 - exitSide.z * 2.15, { outline: true });

  const lamp = makeLight(0);
  lamp.position.set(chunk.cx, 6.55, chunk.cz);
  group.add(lamp);
  scene.add(group);
  return { index: chunk.index, group, obstacles: [] };
}

function buildSegment(index) {
  const chunk = state.path[index];
  if (!chunk) return { index, group: new THREE.Group(), obstacles: [] };
  return chunk.kind === "turn" ? buildTurn(chunk) : buildStraight(chunk);
}

function cellCenter(gx, gz) {
  return { x: gx * SEG_LEN, z: gz * SEG_LEN };
}

function openCell(gx, gz) {
  return !state.gen.occupied.has(cellKey(gx, gz));
}

function chooseStep() {
  const gen = state.gen;
  const leftDir = (gen.dir + 3) % 4;
  const rightDir = (gen.dir + 1) % 4;
  const ahead = DIRS[gen.dir];
  const left = DIRS[leftDir];
  const right = DIRS[rightDir];
  const canStraight = openCell(gen.gx + ahead.dx, gen.gz + ahead.dz);
  const canLeft = openCell(gen.gx + left.dx, gen.gz + left.dz);
  const canRight = openCell(gen.gx + right.dx, gen.gz + right.dz);
  const wantTurn = gen.index >= 5 && gen.sinceTurn >= 3 && (gen.sinceTurn >= 6 || Math.random() < 0.5);
  if (wantTurn && (canLeft || canRight)) {
    if (canLeft && canRight) return Math.random() < 0.5 ? "left" : "right";
    return canLeft ? "left" : "right";
  }
  if (canStraight) return "straight";
  if (canLeft || canRight) {
    if (canLeft && canRight) return Math.random() < 0.5 ? "left" : "right";
    return canLeft ? "left" : "right";
  }
  return "straight";
}

function appendChunk() {
  const gen = state.gen;
  const step = chooseStep();
  const dir = DIRS[gen.dir];
  const center = cellCenter(gen.gx, gen.gz);
  const index = gen.index;
  const s0 = index * SEG_LEN;
  const chunk = {
    index,
    kind: step === "straight" ? "straight" : "turn",
    turn: step === "straight" ? null : step,
    room: ROOM_ORDER[gen.room],
    roomOut: ROOM_ORDER[gen.room],
    gx: gen.gx,
    gz: gen.gz,
    cx: center.x,
    cz: center.z,
    yaw: dir.yaw,
    yawOut: dir.yaw,
    s0,
    s1: s0 + SEG_LEN,
    sCorner: s0 + (step === "straight" ? SEG_LEN * 0.5 : 1.15),
    specs: [],
  };
  gen.occupied.add(cellKey(gen.gx, gen.gz));
  if (chunk.kind === "straight") {
    const prev = state.path[index - 1];
    const safeStraight = index >= 6 && (!prev || prev.kind !== "turn");
    if (safeStraight) chunk.specs = patternFor(chunk);
    gen.gx += dir.dx;
    gen.gz += dir.dz;
    gen.sinceTurn += 1;
  } else {
    // Keep the approach clear so a turn swipe is not also a lane change.
    for (let back = 1; back <= 3; back++) {
      const prev = state.path[index - back];
      if (!prev || prev.kind !== "straight" || !prev.specs.length) continue;
      prev.specs = [];
      const built = state.segments.get(prev.index);
      if (built) {
        scene.remove(built.group);
        state.segments.delete(prev.index);
      }
    }
    const nextRoom = (gen.room + 1) % ROOM_ORDER.length;
    chunk.roomOut = ROOM_ORDER[nextRoom];
    const nextDir = step === "left" ? (gen.dir + 3) % 4 : (gen.dir + 1) % 4;
    const out = DIRS[nextDir];
    chunk.yawOut = out.yaw;
    gen.dir = nextDir;
    gen.gx += out.dx;
    gen.gz += out.dz;
    gen.room = nextRoom;
    gen.sinceTurn = 0;
  }
  gen.index += 1;
  state.path.push(chunk);
}

function resetPath() {
  state.path = [];
  state.gen = {
    gx: 0,
    gz: 0,
    dir: 0,
    room: 0,
    index: 0,
    sinceTurn: 0,
    occupied: new Set(),
  };
  state.room = "hallway";
  ensurePath(SEG_AHEAD * SEG_LEN);
}

function ensurePath(distance) {
  if (!state.gen) resetPath();
  const need = Math.floor(distance / SEG_LEN) + SEG_AHEAD + 2;
  while (state.path.length <= need) appendChunk();
}

function chunkAt(distance) {
  ensurePath(Math.max(0, distance) + SEG_LEN);
  if (distance < 0) return state.path[0];
  const index = Math.min(state.path.length - 1, Math.floor(distance / SEG_LEN));
  return state.path[index];
}

function samplePath(distance, missedYaw) {
  const chunk = chunkAt(distance);
  const local = distance - chunk.s0;
  const along = local - SEG_LEN * 0.5;
  // A missed turn keeps the runner on the incoming straight, including the
  // look-ahead that would otherwise sample the next, already-turned chunk.
  if (missedYaw && state.mouse) {
    const miss = openMissedTurn();
    if (miss && distance >= miss.s0) {
      const f = forwardOf(miss.yaw);
      const straight = distance - miss.s0 - SEG_LEN * 0.5;
      return {
        x: miss.cx + f.x * straight,
        z: miss.cz + f.z * straight,
        yaw: miss.yaw,
        room: miss.room,
        chunk: miss,
      };
    }
  }
  if (chunk.kind === "turn" && chunk.taken) return sampleTurn(chunk, local);
  const f = forwardOf(chunk.yaw);
  return {
    x: chunk.cx + f.x * along,
    z: chunk.cz + f.z * along,
    yaw: chunk.yaw,
    room: chunk.room,
    chunk,
  };
}

function worldPose(distance, lateral, missed) {
  const sample = samplePath(distance, missed);
  const side = rightOf(sample.yaw);
  const local = distance - sample.chunk.s0;
  const onTurn = sample.chunk.kind === "turn" && local > 0.05 && local < SEG_LEN - 0.05 && !missed;
  const lat = onTurn ? lateral * 0.2 : lateral;
  return {
    x: sample.x + side.x * lat,
    z: sample.z + side.z * lat,
    yaw: sample.yaw,
    room: sample.room,
    chunk: sample.chunk,
  };
}

function clearSegments() {
  for (const segment of state.segments.values()) scene.remove(segment.group);
  state.segments.clear();
}

function ensureSegments(distance) {
  ensurePath(distance + SEG_AHEAD * SEG_LEN);
  const here = Math.max(0, Math.floor(distance / SEG_LEN));
  const min = Math.max(0, here - SEG_BEHIND);
  const max = here + SEG_AHEAD;
  for (let i = min; i <= max; i++) {
    if (!state.segments.has(i)) state.segments.set(i, buildSegment(i));
  }
  for (const [index, segment] of state.segments) {
    if (index < min || index > max) {
      scene.remove(segment.group);
      state.segments.delete(index);
    }
  }
}

function resetRun() {
  clearSegments();
  state.score = 0;
  state.reason = "";
  state.speed = BASE_SPEED;
  state.shake = 0;
  state.particles = [];
  state.camYaw = FACE_FORWARD;
  resetPath();
  state.mouse = {
    lane: 1,
    x: 0,
    s: 0,
    y: 0,
    yaw: FACE_FORWARD,
    committed: -1,
    jumping: false,
    jumpT: 0,
    rolling: false,
    rollT: 0,
    invuln: 0,
    stumble: 0,
  };
  state.cat = { x: 0, s: -CAT_GAP, gap: CAT_GAP, yaw: FACE_FORWARD };
  ensureSegments(0);
  hideTurnPrompt();
  if (roomLabel) roomLabel.textContent = "Hallway";
  updateHud();
}

function canAct() {
  return state.mode === "play" && !state.paused && state.mouse;
}

function hideTurnPrompt() {
  if (turnPrompt) turnPrompt.classList.add("hidden");
}

function turnWindow() {
  return Math.min(13.2, Math.max(11.8, state.speed * TURN_LEAD));
}

function activeTurn() {
  const m = state.mouse;
  if (!m || state.mode !== "play") return null;
  ensurePath(m.s + turnWindow() + SEG_LEN);
  const here = Math.max(0, Math.floor(m.s / SEG_LEN));
  const span = Math.ceil(turnWindow() / SEG_LEN) + 2;
  for (let i = here; i <= here + span; i++) {
    const chunk = state.path[i];
    if (!chunk || chunk.kind !== "turn") continue;
    if (m.s > chunk.sCorner + TURN_COMMIT_PAST) continue;
    if (chunk.sCorner - m.s <= turnWindow()) return chunk;
  }
  return null;
}

function showTurnPrompt(turn) {
  if (!turnPrompt) return;
  if (!turn || (state.mouse && state.mouse.committed === turn.index)) {
    turnPrompt.classList.add("hidden");
    return;
  }
  turnPrompt.textContent = turn.turn === "left" ? "Swipe left to turn" : "Swipe right to turn";
  turnPrompt.classList.remove("hidden");
}

function commitTurn(turn) {
  const m = state.mouse;
  if (!m || !turn || m.committed === turn.index) return;
  m.committed = turn.index;
  turn.taken = true;
  sfx("hop");
  haptic("hop");
  hideTurnPrompt();
}

function shiftLane(dir) {
  if (!canAct()) return;
  const next = clamp(state.mouse.lane + dir, 0, 2);
  if (next === state.mouse.lane) return;
  state.mouse.lane = next;
  sfx("hop");
  haptic("hop");
}

function steer(dir) {
  if (!canAct()) return;
  const turn = activeTurn();
  if (turn) {
    if (state.mouse.committed === turn.index) return;
    const want = turn.turn === "left" ? -1 : 1;
    if (dir === want) commitTurn(turn);
    else die("The mouse turned the wrong way.");
    return;
  }
  shiftLane(dir);
}

function jump() {
  if (!canAct()) return;
  const m = state.mouse;
  if (m.jumping) return;
  m.rolling = false;
  m.rollT = 0;
  m.jumping = true;
  m.jumpT = 0;
  sfx("hop");
  haptic("hop");
}

function roll() {
  if (!canAct()) return;
  const m = state.mouse;
  m.jumping = false;
  m.jumpT = 0;
  m.y = 0;
  m.rolling = true;
  m.rollT = 0;
  sfx("hop");
  haptic("hop");
}

function stumble(reason) {
  const m = state.mouse;
  if (m.invuln > 0) return;
  m.invuln = 0.85;
  m.stumble += 1;
  state.cat.gap = Math.max(0.4, state.cat.gap - 1.7);
  state.shake = 7;
  sfx("bump");
  haptic("bump");
  if (m.stumble >= 2 || state.cat.gap <= 1.15) die(reason);
}

function nearbyObstacles() {
  const m = state.mouse;
  const found = [];
  const here = Math.floor(m.s / SEG_LEN);
  for (let i = here - 1; i <= here + 1; i++) {
    const segment = state.segments.get(i);
    if (!segment) continue;
    for (const obstacle of segment.obstacles) found.push(obstacle);
  }
  return found;
}

function obstacleThreatens(obstacle, m) {
  return obstacle.lane === m.lane || Math.abs(m.x - laneX(obstacle.lane)) < 0.72;
}

function laneBusy(lane, m, within) {
  for (const obstacle of nearbyObstacles()) {
    if (obstacle.hit || obstacle.lane !== lane) continue;
    const ahead = obstacle.s - m.s;
    if (ahead > -0.4 && ahead < within) return true;
  }
  return false;
}

function openLane(m, within) {
  const options = [m.lane - 1, m.lane + 1, m.lane - 2, m.lane + 2];
  for (const lane of options) {
    if (lane < 0 || lane > 2 || lane === m.lane) continue;
    if (!laneBusy(lane, m, within)) return lane;
  }
  return null;
}

function autoAssist() {
  const m = state.mouse;
  if (!m) return;
  let next = null;
  for (const obstacle of nearbyObstacles()) {
    if (obstacle.hit) continue;
    const ahead = obstacle.s - m.s;
    if (ahead < -0.15 || ahead > 5.2) continue;
    if (!obstacleThreatens(obstacle, m)) continue;
    if (!next || ahead < next.s - m.s) next = obstacle;
  }
  if (!next) return;
  const ahead = next.s - m.s;
  const hitIn = ahead / Math.max(state.speed, 1);
  if (next.kind === "block") {
    const lane = openLane(m, 3.4);
    if (lane != null) shiftLane(lane - m.lane);
    return;
  }
  if (next.kind === "jump" || next.kind === "gap") {
    // A late lane change can put a gap under the mouse before a jump can clear it.
    if (!m.jumping && ahead < 1.15) {
      const lane = openLane(m, 2.6);
      if (lane != null) {
        shiftLane(lane - m.lane);
        return;
      }
    }
    if (!m.jumping && hitIn < JUMP_TIME * 0.72) jump();
    return;
  }
  if (next.kind === "roll" && !m.rolling && !m.jumping && hitIn < ROLL_TIME * 0.8) roll();
}

function openMissedTurn() {
  const m = state.mouse;
  if (!m) return null;
  const chunk = chunkAt(m.s);
  if (chunk.kind === "turn" && !chunk.taken && m.s > chunk.sCorner + TURN_MISS_PAST) return chunk;
  const prev = state.path[chunk.index - 1];
  // A skipped frame can carry the mouse into the next chunk. That chunk was
  // generated for the turn, so an untaken corner still has to end the run.
  if (prev && prev.kind === "turn" && !prev.taken) return prev;
  return null;
}

function missedTurn() {
  return Boolean(openMissedTurn());
}

function checkHazards() {
  const m = state.mouse;
  if (!m || state.mode !== "play") return;
  const missed = openMissedTurn();
  if (missed && (m.s >= missed.s1 || m.s > missed.s0 + 3.78)) {
    die("The mouse missed the turn.");
    return;
  }
  for (const obstacle of nearbyObstacles()) {
    if (obstacle.hit) continue;
    if (Math.abs(m.s - obstacle.s) > obstacle.depth * 0.5) continue;
    if (Math.abs(m.x - laneX(obstacle.lane)) > 0.62) continue;
    let safe = false;
    if (obstacle.kind === "jump" || obstacle.kind === "gap") safe = m.jumping && m.y > (obstacle.kind === "gap" ? 0.28 : 0.38);
    else if (obstacle.kind === "roll") safe = m.rolling;
    if (safe) {
      obstacle.hit = true;
      continue;
    }
    obstacle.hit = true;
    if (obstacle.kind === "gap") {
      die("The mouse fell through the floor.");
      return;
    }
    stumble("The mouse ran into the furniture.");
    return;
  }
  if (state.cat.gap <= 0.85) die("The cat caught the mouse.");
}

function updateRunner(dt) {
  const m = state.mouse;
  state.speed = Math.min(MAX_SPEED, BASE_SPEED + m.s * 0.012);
  const pace = m.invuln > 0 ? state.speed * 0.72 : state.speed;
  m.s += pace * dt;
  m.x = lerp(m.x, laneX(m.lane), 1 - Math.pow(0.0008, dt * LANE_BLEND));
  if (m.invuln > 0) m.invuln -= dt;
  const turn = activeTurn();
  if (autoTurn && turn) commitTurn(turn);
  if (autoAssistOn) autoAssist();
  showTurnPrompt(turn);

  if (m.jumping) {
    m.jumpT += dt;
    const t = clamp(m.jumpT / JUMP_TIME, 0, 1);
    m.y = Math.sin(t * Math.PI) * JUMP_HEIGHT;
    if (t >= 1) {
      m.jumping = false;
      m.y = 0;
    }
  } else if (!m.rolling) {
    m.y = 0;
  }

  if (m.rolling) {
    m.rollT += dt;
    if (m.rollT >= ROLL_TIME) {
      m.rolling = false;
      m.rollT = 0;
    }
  }

  state.cat.gap = Math.min(CAT_GAP + 0.4, state.cat.gap + dt * 0.18);
  state.cat.gap -= dt * (0.05 + m.s * 0.00035);
  state.cat.x = lerp(state.cat.x, m.x, 1 - Math.pow(0.02, dt));
  state.cat.s = m.s - state.cat.gap;

  const pose = worldPose(m.s, m.x, missedTurn());
  m.yaw = Math.abs(angleDelta(m.yaw, pose.yaw)) > 0.35 ? pose.yaw : lerpAngle(m.yaw, pose.yaw, 1 - Math.pow(0.00001, dt));
  if (pose.room !== state.room) {
    state.room = pose.room;
    if (roomLabel) roomLabel.textContent = pose.room;
  }

  const score = Math.floor(m.s);
  if (score > state.score) {
    state.score = score;
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
    }
    updateHud();
  }

  ensureSegments(m.s);
  checkHazards();

  const closeness = clamp(1 - state.cat.gap / (CAT_GAP + 1.2), 0.08, 1);
  state.closeness = closeness;
  chaseFill.style.width = `${Math.round(closeness * 100)}%`;
  chaseMeter.classList.toggle("danger", closeness >= 0.62);
  if (dangerVignette) {
    const pulse = 0.55 + 0.45 * Math.sin(state.time * 12);
    const intensity = closeness >= 0.58 ? ((closeness - 0.58) / 0.42) * pulse : 0;
    dangerVignette.style.opacity = String(clamp(intensity * 0.85, 0, 0.85));
  }
}

function swingLegs(rig, time, amount) {
  rig.legs.forEach((leg, i) => {
    leg.rotation.z = Math.sin(time * 16 + (i % 2) * Math.PI) * amount;
  });
  if (rig.arms) {
    rig.arms.forEach((arm, i) => {
      arm.rotation.z = Math.sin(time * 16 + i * Math.PI) * amount * 0.85;
    });
  }
}

function syncActors() {
  const m = state.mouse;
  if (m) {
    const running = state.mode === "play" && !m.jumping && !m.rolling;
    const runBob = running ? Math.abs(Math.sin(state.time * 15)) * 0.08 : 0;
    const pose = worldPose(m.s, m.x, missedTurn());
    mouseRig.root.position.set(pose.x, m.y + runBob, pose.z);
    mouseRig.root.rotation.y = m.yaw;
    mouseRig.root.rotation.z = clamp((laneX(m.lane) - m.x) * 0.35, -0.28, 0.28);
    mouseRig.shadow.position.y = (0.02 - mouseRig.root.position.y) / mouseRig.root.scale.y;
    mouseRig.shadow.scale.set(0.7 + m.y * 0.15, 0.46 + m.y * 0.1, 1);
    mouseRig.shadow.material.opacity = m.y > 0.05 ? 0.16 : 0.28;
    if (m.rolling) {
      mouseRig.body.scale.set(1.2, 0.62, 1.15);
      mouseRig.body.rotation.x = Math.sin((m.rollT / ROLL_TIME) * Math.PI) * 0.8;
      swingLegs(mouseRig, state.time, 0.1);
    } else {
      const stretch = m.jumping ? 1.12 : 1;
      mouseRig.body.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
      mouseRig.body.rotation.x = m.jumping ? -0.18 : 0;
      swingLegs(mouseRig, state.time, m.jumping ? 0.2 : 0.72);
      mouseRig.body.rotation.z = running ? Math.sin(state.time * 15) * 0.06 : 0;
    }
    mouseRig.tail.rotation.y = Math.sin(state.time * 12) * 0.45;
    mouseRig.tail.rotation.z = Math.sin(state.time * 9) * 0.2;
  }
  if (state.cat) {
    const bob = Math.abs(Math.sin(state.time * 12)) * 0.045;
    const catPose = worldPose(state.cat.s, state.cat.x, false);
    state.cat.yaw = lerpAngle(state.cat.yaw, catPose.yaw, 0.2);
    catRig.root.position.set(catPose.x, bob, catPose.z);
    catRig.root.rotation.y = state.cat.yaw;
    swingLegs(catRig, state.time + 0.4, 0.62);
    catRig.body.rotation.z = Math.sin(state.time * 12) * 0.05;
    catRig.tail.rotation.y = Math.sin(state.time * 8) * 0.5;
    catRig.tail.rotation.z = 0.15 + Math.sin(state.time * 6) * 0.18;
  }
}

function ensureParticleMesh(i) {
  while (particleMeshes.length <= i) {
    const p = new THREE.Mesh(geos.sphere, new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0.02,
      transparent: true,
      opacity: 0.95,
      emissive: 0xffffff,
      emissiveIntensity: 0.25,
    }));
    p.castShadow = false;
    p.receiveShadow = false;
    scene.add(p);
    particleMeshes.push(p);
  }
  return particleMeshes[i];
}

function syncParticles() {
  for (let i = 0; i < particleMeshes.length; i++) particleMeshes[i].visible = false;
  state.particles.forEach((p, i) => {
    const meshObj = ensureParticleMesh(i);
    meshObj.visible = true;
    meshObj.position.set(p.x, p.y, p.z);
    const alpha = clamp(p.life / (p.maxLife || 0.4), 0, 1);
    meshObj.scale.setScalar(Math.max(0.04, p.size * (0.55 + alpha * 0.45)));
    meshObj.material.color.setHex(p.color);
    meshObj.material.emissive.setHex(p.color);
    meshObj.material.opacity = alpha;
  });
}

const chaseRay = new THREE.Raycaster();
const chaseFocus = new THREE.Vector3();

function actorHit(object) {
  let node = object;
  while (node) {
    if (node === mouseRig.root || node === catRig.root) return true;
    node = node.parent;
  }
  return false;
}

function chaseBlocked(from, to) {
  const dir = to.clone().sub(from);
  const dist = dir.length();
  if (dist < 0.25) return false;
  chaseRay.set(from, dir.normalize());
  chaseRay.near = 0.06;
  chaseRay.far = Math.max(0.08, dist - 0.18);
  return chaseRay.intersectObjects(scene.children, true).some((hit) => hit.point.y > 0.42 && !actorHit(hit.object));
}

function placeChaseCamera(m, missed) {
  const mousePose = worldPose(m.s || 0, (m.x || 0) * 0.4, missed);
  chaseFocus.set(mousePose.x, 0.92 + (m.y || 0) * 0.28, mousePose.z);
  let back = 3.05;
  for (let step = 0; step < 6; step++) {
    const camPose = worldPose((m.s || 0) - back, 0, missed);
    camPos.set(camPose.x, 2.78 + (m.y || 0) * 0.12, camPose.z);
    const ahead = forwardOf(camPose.yaw);
    const nearWall = chaseBlocked(camPos, new THREE.Vector3(camPos.x + ahead.x * 0.55, camPos.y, camPos.z + ahead.z * 0.55));
    if (!chaseBlocked(camPos, chaseFocus) && !nearWall) break;
    back -= 0.32;
    if (back < 1.45) break;
  }
  // Keep the mouse in frame and let the raised camera show the corridor ahead.
  lookTarget.copy(chaseFocus);
  state.camYaw = mousePose.yaw;
  state.camSnap = true;
}

function updateCamera(dt) {
  const m = state.mouse || { x: 0, s: 0, y: 0, yaw: FACE_FORWARD };
  const missed = state.mouse ? missedTurn() : false;
  const pose = worldPose(m.s || 0, 0, missed);
  if (state.mode === "title") {
    const orbit = state.time * 0.22;
    camPos.set(pose.x + Math.sin(orbit) * 4.8, 3.4, pose.z + 6.2 + Math.cos(orbit) * 1.2);
    lookTarget.set(pose.x, 0.8, pose.z - 4);
    state.camYaw = pose.yaw;
  } else {
    placeChaseCamera(m, missed);
  }
  if (state.shake > 0) {
    camPos.x += rand(-state.shake, state.shake) * 0.03;
    camPos.y += rand(-state.shake, state.shake) * 0.02;
  }
  const k = 1 - Math.pow(0.0008, dt);
  camera.position.lerp(camPos, state.mode === "play" ? (state.camSnap ? 1 : Math.min(1, k * 2.4)) : k);
  state.camSnap = false;
  camera.lookAt(lookTarget);
  camTarget.set(pose.x, 0.6, pose.z);
  sun.position.set(camTarget.x - 5, 12, camTarget.z + 3);
  sun.target.position.copy(camTarget);
  sun.target.updateMatrixWorld();
  const ahead = forwardOf(pose.yaw);
  lampLight.position.set(camTarget.x + ahead.x * 1.5, 5.3, camTarget.z + ahead.z * 1.5);
  ceiling.position.x = camTarget.x;
  ceiling.position.z = camTarget.z;
}

function resize() {
  const vv = window.visualViewport;
  viewW = Math.round(vv?.width || window.innerWidth);
  viewH = Math.round(vv?.height || window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewW, viewH, false);
  camera.aspect = viewW / Math.max(viewH, 1);
  const playFov = state.mode === "play";
  camera.fov = viewW / viewH < 0.75 ? (playFov ? 54 : 50) : viewW / viewH > 1.35 ? (playFov ? 46 : 42) : (playFov ? 50 : 46);
  camera.updateProjectionMatrix();
}

function unlockAudio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
}

function beep(freq, dur, type = "square", gain = 0.04) {
  if (muted || !audioCtx) return;
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const amp = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  amp.gain.setValueAtTime(gain, t);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(amp);
  amp.connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + dur);
}

function sfx(kind) {
  unlockAudio();
  if (kind === "hop") beep(520, 0.07, "triangle", 0.035);
  else if (kind === "bump") beep(160, 0.08, "square", 0.03);
  else if (kind === "die") {
    beep(180, 0.18, "sawtooth", 0.04);
    setTimeout(() => beep(110, 0.22, "sawtooth", 0.035), 90);
  }
}

function setMuted(next) {
  muted = next;
  localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  if (muteBtn) muteBtn.textContent = muted ? "×" : "♪";
}

function setPlayChrome(visible) {
  if (touchLayer) touchLayer.classList.toggle("hidden", !visible);
  if (pauseBtn) pauseBtn.classList.toggle("hidden", !visible);
}

function pauseGame() {
  if (state.mode !== "play" || state.paused) return;
  state.paused = true;
  hideTurnPrompt();
  hud.classList.add("hidden");
  setPlayChrome(false);
  pauseScreen.classList.remove("hidden");
}

function resumeGame() {
  if (!state.paused) return;
  state.paused = false;
  pauseScreen.classList.add("hidden");
  hud.classList.remove("hidden");
  setPlayChrome(true);
  last = performance.now();
}

function die(reason) {
  if (state.mode !== "play") return;
  state.mode = "over";
  state.reason = reason;
  state.shake = 10;
  hideTurnPrompt();
  state.paused = false;
  spawnBurst();
  sfx("die");
  haptic("die");
  if (state.score > state.best) {
    state.best = state.score;
    localStorage.setItem(BEST_KEY, String(state.best));
  }
  showOver();
}

function spawnBurst() {
  const m = state.mouse || { x: 0, s: 0 };
  const pose = worldPose(m.s || 0, m.x || 0, false);
  const palette = [0xffe44d, 0xff4d6d, 0x00e5ff, 0xff9f1c, 0xffffff];
  for (let i = 0; i < 24; i++) {
    const life = rand(0.4, 0.82);
    state.particles.push({
      x: pose.x,
      y: 0.4,
      z: pose.z,
      vx: rand(-2.4, 2.4),
      vy: rand(1.2, 3.4),
      vz: rand(-2.4, 2.4),
      life,
      maxLife: life,
      size: rand(0.08, 0.16),
      grow: 0,
      gravity: 4.4,
      color: palette[i % palette.length],
    });
  }
}

function update(dt) {
  state.time += dt;
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 18);
  for (const p of state.particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.vy -= (p.gravity ?? 4) * dt;
  }
  state.particles = state.particles.filter((p) => p.life > 0 && p.y > -0.4);
  if (state.mode === "title" && state.mouse) {
    state.mouse.s = (state.time * 1.4) % 18;
    state.mouse.yaw = worldPose(state.mouse.s, 0, false).yaw;
    ensureSegments(state.mouse.s + 8);
  }
  if (state.mode !== "play" || state.paused) return;
  updateRunner(dt);
}

function drawWorld() {
  syncActors();
  syncParticles();
  renderer.render(scene, camera);
}

function updateHud() {
  scoreEl.textContent = String(state.score);
  bestEl.textContent = String(state.best);
  titleBestEl.textContent = "Best: " + state.best;
  overBestEl.textContent = "Best: " + state.best;
  finalScoreEl.textContent = String(state.score);
}

function showTitle() {
  state.mode = "title";
  state.paused = false;
  hideTurnPrompt();
  titleScreen.classList.add("visible");
  titleScreen.classList.remove("hidden");
  overScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  hud.classList.add("hidden");
  setPlayChrome(false);
  updateHud();
  resize();
}

function startPlay() {
  unlockAudio();
  resetRun();
  state.mode = "play";
  state.paused = false;
  titleScreen.classList.add("hidden");
  titleScreen.classList.remove("visible");
  overScreen.classList.add("hidden");
  pauseScreen.classList.add("hidden");
  hud.classList.remove("hidden");
  setPlayChrome(true);
  updateHud();
  resize();
  const pose = worldPose(0, 0, false);
  const back = forwardOf(pose.yaw);
  camera.position.set(pose.x - back.x * 3.05, 2.78, pose.z - back.z * 3.05);
  state.camYaw = pose.yaw;
}

function showOver() {
  overReasonEl.textContent = state.reason;
  updateHud();
  hud.classList.add("hidden");
  setPlayChrome(false);
  overScreen.classList.remove("hidden");
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  update(dt);
  updateCamera(dt);
  drawWorld();
  requestAnimationFrame(frame);
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || (e.key === " " && state.mode !== "play")) {
    if (state.mode === "title") startPlay();
    else if (state.paused) resumeGame();
    else if (state.mode === "over") startPlay();
    e.preventDefault();
    return;
  }
  if (e.key === "Escape" || e.key === "p" || e.key === "P") {
    if (state.paused) resumeGame();
    else pauseGame();
    e.preventDefault();
    return;
  }
  if (state.mode !== "play" || state.paused) return;
  if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") steer(-1);
  else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") steer(1);
  else if (e.key === "ArrowUp" || e.key === "w" || e.key === "W" || e.key === " " || e.key === "j" || e.key === "J") jump();
  else if (e.key === "ArrowDown" || e.key === "s" || e.key === "S" || e.key === "r" || e.key === "R") roll();
  else return;
  e.preventDefault();
});

const SWIPE_MIN = 28;
const TAP_MAX = 18;
const TAP_MS = 280;

let gesture = null;
let dragHaptic = {
  active: false,
  started: 0,
  side: false,
  flipped: false,
  timer: 0,
};

function vibrateAndroid(pattern) {
  if (isIOS || typeof navigator.vibrate !== "function") return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try { navigator.vibrate(pattern); } catch (_) {}
}

function haptic(kind) {
  if (kind === "bump") vibrateAndroid([16, 28, 16]);
  else if (kind === "die") vibrateAndroid([22, 40, 22, 40, 28]);
  else vibrateAndroid(12);
  if (kind !== "hop") return;
  requestDragHaptic();
}

function setDragSide(right) {
  if (!hapticDrag) return;
  dragHaptic.side = right;
  hapticDrag.style.left = right ? "-286%" : "-14%";
}

function beginDragHaptic() {
  if (!hapticDrag || !isIOS) return;
  hapticDrag.removeAttribute("switch");
  hapticDrag.setAttribute("switch", "");
  setDragSide(hapticDrag.checked);
  dragHaptic.active = true;
  dragHaptic.started = performance.now();
  dragHaptic.flipped = false;
}

function flipDragHaptic() {
  dragHaptic.timer = 0;
  if (!dragHaptic.active || !hapticDrag) return;
  setDragSide(!dragHaptic.side);
  hapticDrag.getBoundingClientRect();
  dragHaptic.flipped = true;
}

function requestDragHaptic() {
  if (!isIOS || !dragHaptic.active || dragHaptic.timer) return;
  const wait = 225 - (performance.now() - dragHaptic.started);
  if (wait > 0) dragHaptic.timer = window.setTimeout(flipDragHaptic, wait);
  else flipDragHaptic();
}

function endDragHaptic(cancelled) {
  if (dragHaptic.timer) {
    clearTimeout(dragHaptic.timer);
    dragHaptic.timer = 0;
  }
  const flipped = dragHaptic.flipped;
  dragHaptic.active = false;
  if (!hapticDrag || !isIOS) return;
  if (!flipped || cancelled) hapticDrag.removeAttribute("switch");
  requestAnimationFrame(() => {
    if (!hapticDrag) return;
    hapticDrag.setAttribute("switch", "");
    setDragSide(hapticDrag.checked);
  });
}

function actFromSwipe(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) steer(dx > 0 ? 1 : -1);
  else if (dy < 0) jump();
  else roll();
}

function beginGesture(id, x, y) {
  gesture = { id, x, y, t: performance.now(), acted: false };
  unlockAudio();
  beginDragHaptic();
}

function moveGesture(id, x, y) {
  if (!gesture || gesture.id !== id || gesture.acted) return;
  if (state.mode !== "play" || state.paused) return;
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  if (Math.hypot(dx, dy) < SWIPE_MIN) return;
  gesture.acted = true;
  actFromSwipe(dx, dy);
}

function releasePointer(id) {
  if (!controlSurface || id == null) return;
  try {
    if (controlSurface.hasPointerCapture?.(id)) controlSurface.releasePointerCapture(id);
  } catch (_) {}
}

function endGesture(id, x, y, cancelled) {
  if (!gesture || gesture.id !== id) return;
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  const dt = performance.now() - gesture.t;
  const acted = gesture.acted;
  gesture = null;
  releasePointer(id);
  endDragHaptic(cancelled);
  if (cancelled || acted) return;
  if (state.mode !== "play" || state.paused) return;
  const dist = Math.hypot(dx, dy);
  if (dist <= TAP_MAX && dt <= TAP_MS) jump();
  else if (dist >= SWIPE_MIN) actFromSwipe(dx, dy);
}

function attachTapHaptic(el) {
  if (!el || !isIOS || el.querySelector(":scope > .haptic-tap")) return;
  const label = document.createElement("label");
  label.className = "haptic-tap";
  label.setAttribute("aria-hidden", "true");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  label.appendChild(input);
  el.appendChild(label);
}

function onControlClick(el, handler) {
  if (!el) return;
  let lastClick = 0;
  const run = (e) => {
    const now = performance.now();
    if (now - lastClick < 400) return;
    lastClick = now;
    handler(e);
  };
  el.addEventListener("click", run);
  return run;
}

function onControlPress(el, handler) {
  if (!el) return;
  let lastAction = 0;
  let lastPointer = 0;
  const run = (e) => {
    const now = performance.now();
    if (now - lastAction < 400) return;
    lastAction = now;
    handler(e);
  };
  // iOS can drop the click that follows a swipe, including the click on the
  // haptic switch inside Pause and mute. The pointer release still arrives.
  // A delayed click after that release must not run the action twice.
  el.addEventListener("pointerup", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    lastPointer = performance.now();
    run(e);
  });
  el.addEventListener("click", (e) => {
    if (performance.now() - lastPointer < 800) return;
    run(e);
  });
}

const controlSurface = hapticDrag || canvas;

function hudButtonAt(x, y) {
  if (state.mode !== "play" || !hud || hud.classList.contains("hidden")) return null;
  for (const el of [pauseBtn, muteBtn]) {
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return el;
  }
  return null;
}

controlSurface.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  // A swipe can keep pointer capture, so the next tap is delivered here
  // instead of the Pause or mute button. Honor those buttons by position.
  const hudButton = hudButtonAt(e.clientX, e.clientY);
  if (hudButton) {
    if (gesture) endGesture(gesture.id, gesture.x, gesture.y, true);
    if (hudButton === pauseBtn) pauseGame();
    else setMuted(!muted);
    return;
  }
  if (gesture) endGesture(gesture.id, gesture.x, gesture.y, true);
  beginGesture(e.pointerId, e.clientX, e.clientY);
  try { controlSurface.setPointerCapture(e.pointerId); } catch (_) {}
});
controlSurface.addEventListener("pointermove", (e) => {
  moveGesture(e.pointerId, e.clientX, e.clientY);
});
controlSurface.addEventListener("pointerup", (e) => {
  endGesture(e.pointerId, e.clientX, e.clientY, false);
  releasePointer(e.pointerId);
});
controlSurface.addEventListener("pointercancel", (e) => {
  endGesture(e.pointerId, e.clientX, e.clientY, true);
  releasePointer(e.pointerId);
});
controlSurface.addEventListener("lostpointercapture", (e) => {
  if (gesture && gesture.id === e.pointerId) endGesture(e.pointerId, e.clientX, e.clientY, true);
});
controlSurface.addEventListener("touchmove", (e) => {
  if (state.mode === "play" && !state.paused) e.preventDefault();
}, { passive: false });
if (hapticDrag) {
  hapticDrag.addEventListener("click", (e) => e.stopPropagation());
}
document.addEventListener("gesturestart", (e) => e.preventDefault());

onControlClick(document.getElementById("btn-play"), startPlay);
onControlClick(document.getElementById("btn-restart"), startPlay);
onControlClick(document.getElementById("btn-resume"), resumeGame);
onControlClick(document.getElementById("btn-pause-menu"), () => {
  resetRun();
  showTitle();
});
onControlClick(document.getElementById("btn-menu"), () => {
  resetRun();
  showTitle();
});
onControlPress(pauseBtn, pauseGame);
onControlPress(muteBtn, () => setMuted(!muted));

[
  "btn-play",
  "btn-restart",
  "btn-resume",
  "btn-pause-menu",
  "btn-menu",
  "btn-pause",
  "btn-mute",
].forEach((id) => attachTapHaptic(document.getElementById(id)));

window.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => setTimeout(resize, 250));
window.visualViewport?.addEventListener("resize", resize);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseGame();
});

window.PounceGap = {
  getState() {
    return {
      mode: state.mode,
      score: state.score,
      best: state.best,
      mouse: state.mouse && {
        lane: state.mouse.lane,
        x: state.mouse.x,
        s: state.mouse.s,
        z: state.mouse.s,
        y: state.mouse.y,
        yaw: state.mouse.yaw,
        committed: state.mouse.committed,
        jumping: state.mouse.jumping,
        rolling: state.mouse.rolling,
      },
      cat: state.cat && { gap: state.cat.gap, s: state.cat.s, z: state.cat.s },
      room: state.room,
      turn: activeTurn() && { index: activeTurn().index, turn: activeTurn().turn, sCorner: activeTurn().sCorner },
      reason: state.reason,
      paused: state.paused,
      speed: state.speed,
    };
  },
  startPlay,
  shiftLane,
  steer,
  jump,
  roll,
  die,
  pauseGame,
  resumeGame,
  obstacles() {
    const list = [];
    for (const segment of state.segments.values()) {
      for (const obstacle of segment.obstacles) list.push({ ...obstacle, z: obstacle.s });
    }
    return list.sort((a, b) => a.s - b.s);
  },
  path() {
    return state.path.map((chunk) => ({
      index: chunk.index,
      kind: chunk.kind,
      turn: chunk.turn,
      room: chunk.room,
      roomOut: chunk.roomOut,
      sCorner: chunk.sCorner,
    }));
  },
};

const installHint = document.querySelector(".install-hint");
if (installHint && (window.navigator.standalone || window.matchMedia("(display-mode: standalone)").matches)) {
  installHint.hidden = true;
}

seedLights();
setMuted(muted);
resize();
resetRun();
showTitle();
updateHud();
camera.position.set(0, 3.4, 8.2);
requestAnimationFrame(frame);
