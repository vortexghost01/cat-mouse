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

const BEST_KEY = "pounce-gap-best";
const MUTE_KEY = "pounce-gap-mute";
const COLS = 9;
const START_ROW = 0;
const HOP_MS = 120;
const CAT_START_GAP = 4;
const STALL_LIMIT = 1.35;
const VIEW_ROWS = 14;
const CENTER_X = (COLS - 1) / 2;

const LANES = {
  GRASS: "grass",
  ROAD: "road",
  WATER: "water",
  RAIL: "rail",
};

const CAR_STYLES = [
  { body: 0xff3b5c, roof: 0xff758f, kind: "sport" },
  { body: 0xffbe0b, roof: 0xffe169, kind: "taxi" },
  { body: 0x2563eb, roof: 0x60a5fa, kind: "coupe" },
  { body: 0xd946ef, roof: 0xf0abfc, kind: "van" },
  { body: 0x2dd4bf, roof: 0x99f6e4, kind: "coupe" },
];
const TRAIN_ACCENTS = [0x00d4ff, 0xff6b2b, 0x22c55e, 0xa855f7];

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
  lanes: new Map(),
  mouse: null,
  cat: null,
  cameraRow: 0,
  stall: 0,
  lastAdvance: 0,
  hopQueue: [],
  particles: [],
  shake: 0,
  time: 0,
  reason: "",
  generatedUntil: 0,
  closeness: 0,
  paused: false,
};

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: !isMobileLike,
  alpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileLike ? 1.5 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = isMobileLike ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.16;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf3e4cf);
scene.fog = new THREE.Fog(0xead7c0, 14, 34);

const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120);
const camTarget = new THREE.Vector3();
const lookTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();

const hemi = new THREE.HemisphereLight(0xfff1dc, 0x8a6238, 0.88);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe2b0, 1.2);
sun.position.set(-8, 16, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobileLike ? 512 : 1024, isMobileLike ? 512 : 1024);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 40;
sun.shadow.camera.left = -16;
sun.shadow.camera.right = 16;
sun.shadow.camera.top = 16;
sun.shadow.camera.bottom = -16;
sun.shadow.bias = -0.0008;
scene.add(sun);
scene.add(sun.target);
const fill = new THREE.DirectionalLight(0xffd7a8, 0.32);
fill.position.set(10, 6, -8);
scene.add(fill);

const geos = {
  box: new THREE.BoxGeometry(1, 1, 1),
  sphere: new THREE.SphereGeometry(0.5, 14, 12),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  cone: new THREE.ConeGeometry(0.5, 1, 10),
  torus: new THREE.TorusGeometry(0.5, 0.16, 8, 16),
};
const matCache = new Map();
const laneViews = new Map();
const particleMeshes = [];
const cloudGroup = new THREE.Group();
scene.add(cloudGroup);
const ceiling = new THREE.Mesh(
  new THREE.PlaneGeometry(18, 36),
  new THREE.MeshStandardMaterial({ color: 0xf7efe4, roughness: 0.92, metalness: 0 })
);
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = 8.8;
scene.add(ceiling);

const mouseRig = makeMouse();
const catRig = makeCat();
scene.add(mouseRig.root);
scene.add(catRig.root);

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

function hash2(a, b) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function worldX(col) {
  return col;
}

function worldZ(row) {
  return -row;
}

function mat(color, opts = {}) {
  const key = `${color}|${opts.rough ?? 0.55}|${opts.metal ?? 0.04}|${opts.emissive ?? 0}|${opts.eInt ?? 0}|${opts.trans ?? 0}|${opts.opacity ?? 1}`;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.55,
      metalness: opts.metal ?? 0.04,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.eInt ?? 0,
      transparent: !!opts.trans,
      opacity: opts.opacity ?? 1,
    }));
  }
  return matCache.get(key);
}

function paintNoise(ctx, size, color, count, alpha, span = 2) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    ctx.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * span, 1 + Math.random() * span);
  }
  ctx.globalAlpha = 1;
}

function makeTexture(draw, size = 128) {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = size;
  draw(sheet.getContext("2d"), size);
  const texture = new THREE.CanvasTexture(sheet);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

const textures = {
  grass: makeTexture((ctx, size) => {
    ctx.fillStyle = "#c9844a";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? "#b56d38" : "#d49258";
      ctx.fillRect(0, y, size, 15);
      ctx.strokeStyle = "rgba(92, 48, 18, 0.35)";
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    paintNoise(ctx, size, "#8a4e24", 50, 0.16, 2);
  }),
  road: makeTexture((ctx, size) => {
    ctx.fillStyle = "#8d5a3a";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 16) {
      ctx.fillStyle = y % 32 === 0 ? "#7a4a2e" : "#9a6644";
      ctx.fillRect(0, y, size, 15);
    }
    ctx.fillStyle = "rgba(168, 42, 58, 0.55)";
    ctx.fillRect(18, 0, size - 36, size);
    paintNoise(ctx, size, "#6d2a34", 40, 0.18, 2);
  }),
  water: makeTexture((ctx, size) => {
    const gradient = ctx.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, "#7ec8e8");
    gradient.addColorStop(1, "#4aa4cc");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 2;
    for (let y = 8; y < size; y += 14) {
      ctx.beginPath();
      for (let x = 0; x <= size; x += 8) {
        const wave = y + Math.sin((x + y) * 0.18) * 3;
        if (x === 0) ctx.moveTo(x, wave);
        else ctx.lineTo(x, wave);
      }
      ctx.stroke();
    }
  }),
  rail: makeTexture((ctx, size) => {
    ctx.fillStyle = "#c9844a";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 16) {
      ctx.fillStyle = "#b56d38";
      ctx.fillRect(0, y, size, 15);
    }
    paintNoise(ctx, size, "#8a4e24", 40, 0.14, 2);
  }),
  wood: makeTexture((ctx, size) => {
    ctx.fillStyle = "#b56a32";
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? "rgba(92, 48, 18, 0.28)" : "rgba(232, 176, 104, 0.18)";
      ctx.fillRect(0, y, size, 3);
    }
    paintNoise(ctx, size, "#7a431c", 70, 0.2, 2);
  }),
  wall: makeTexture((ctx, size) => {
    ctx.fillStyle = "#f6e7cf";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "rgba(214, 122, 92, 0.18)";
    for (let x = 0; x < size; x += 16) ctx.fillRect(x, 0, 8, size);
    paintNoise(ctx, size, "#e2c8a4", 40, 0.2, 2);
  }),
};

const surfaceMats = {
  grass: new THREE.MeshStandardMaterial({ map: textures.grass, roughness: 0.62, metalness: 0.04 }),
  grassAlt: new THREE.MeshStandardMaterial({ map: textures.grass, color: 0xf0d2b0, roughness: 0.62, metalness: 0.04 }),
  grassEdge: new THREE.MeshStandardMaterial({ map: textures.grass, color: 0xc4a07a, roughness: 0.7, metalness: 0.03 }),
  road: new THREE.MeshStandardMaterial({ map: textures.road, roughness: 0.7, metalness: 0.03 }),
  roadEdge: new THREE.MeshStandardMaterial({ map: textures.road, color: 0xd7b496, roughness: 0.74, metalness: 0.03 }),
  water: new THREE.MeshStandardMaterial({ map: textures.water, roughness: 0.14, metalness: 0.22, transparent: true, opacity: 0.9 }),
  waterEdge: new THREE.MeshStandardMaterial({ map: textures.water, color: 0xc5e4f2, roughness: 0.18, metalness: 0.18, transparent: true, opacity: 0.88 }),
  rail: new THREE.MeshStandardMaterial({ map: textures.rail, roughness: 0.66, metalness: 0.04 }),
  railEdge: new THREE.MeshStandardMaterial({ map: textures.rail, color: 0xc4a07a, roughness: 0.72, metalness: 0.03 }),
};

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
  return m;
}

function addSphere(parent, color, r, x, y, z, opts = {}) {
  const m = mesh(geos.sphere, color, opts);
  m.scale.setScalar(r * 2);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function addCyl(parent, color, r, h, x, y, z, opts = {}) {
  const m = mesh(geos.cyl, color, opts);
  m.scale.set(r * 2, h, r * 2);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function makeMouse() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.45);
  addSphere(body, 0xd8dee8, 0.22, 0, 0.22, 0);
  addSphere(body, 0xeef2f7, 0.16, 0.16, 0.26, 0.04);
  const earL = addSphere(body, 0xc5ced8, 0.09, 0.05, 0.4, -0.1);
  const earR = addSphere(body, 0xc5ced8, 0.09, 0.05, 0.4, 0.1);
  addSphere(earL, 0xfb7185, 0.05, 0, 0, 0, { cast: false });
  addSphere(earR, 0xfb7185, 0.05, 0, 0, 0, { cast: false });
  addSphere(body, 0x0f172a, 0.035, 0.28, 0.3, 0.05, { cast: false });
  addSphere(body, 0xffffff, 0.012, 0.3, 0.32, 0.07, { cast: false });
  addSphere(body, 0xff4d6d, 0.035, 0.34, 0.24, 0.02, { cast: false });
  addBox(body, 0x00b4d8, 0.18, 0.08, 0.22, 0.1, 0.42, 0, { rough: 0.35 });
  addBox(body, 0xffbe0b, 0.12, 0.04, 0.16, -0.02, 0.4, 0, { rough: 0.4 });
  addBox(body, 0xff3b5c, 0.12, 0.05, 0.08, 0.08, 0.03, -0.1, { rough: 0.4 });
  addBox(body, 0xff3b5c, 0.12, 0.05, 0.08, 0.08, 0.03, 0.1, { rough: 0.4 });
  const tail = addCyl(body, 0xf9a8d4, 0.025, 0.28, -0.22, 0.18, 0, { rough: 0.45 });
  tail.rotation.z = 0.9;
  return { root, body, tail };
}

function makeCat() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.45);
  addSphere(body, 0xff8c1a, 0.28, 0, 0.26, 0);
  addSphere(body, 0xffedd5, 0.16, 0.08, 0.18, 0);
  addSphere(body, 0xff9f2e, 0.2, 0.2, 0.34, 0);
  const earL = mesh(geos.cone, 0xff8c1a);
  earL.scale.set(0.12, 0.18, 0.12);
  earL.position.set(0.16, 0.52, -0.1);
  body.add(earL);
  const earR = mesh(geos.cone, 0xff8c1a);
  earR.scale.set(0.12, 0.18, 0.12);
  earR.position.set(0.16, 0.52, 0.1);
  body.add(earR);
  addSphere(body, 0xa3e635, 0.045, 0.36, 0.36, -0.07, { emissive: 0x65a30d, eInt: 0.35, cast: false });
  addSphere(body, 0xa3e635, 0.045, 0.36, 0.36, 0.07, { emissive: 0x65a30d, eInt: 0.35, cast: false });
  addSphere(body, 0x0f172a, 0.02, 0.39, 0.36, -0.07, { cast: false });
  addSphere(body, 0x0f172a, 0.02, 0.39, 0.36, 0.07, { cast: false });
  addSphere(body, 0xfb7185, 0.03, 0.4, 0.3, 0, { cast: false });
  addBox(body, 0x1d4ed8, 0.2, 0.08, 0.24, 0.16, 0.5, 0, { rough: 0.35 });
  addBox(body, 0x1e293b, 0.14, 0.03, 0.18, 0.28, 0.48, 0);
  addSphere(body, 0xffe44d, 0.03, 0.2, 0.52, 0, { metal: 0.4, rough: 0.25, cast: false });
  addBox(body, 0xdc2626, 0.18, 0.04, 0.22, 0.06, 0.28, 0);
  addSphere(body, 0xffe44d, 0.035, 0.16, 0.24, 0.1, { metal: 0.3, rough: 0.3 });
  const tail = addCyl(body, 0xff8c1a, 0.04, 0.42, -0.28, 0.28, 0);
  tail.rotation.z = 0.7;
  addBox(body, 0xfff7ed, 0.1, 0.05, 0.08, -0.08, 0.03, -0.1);
  addBox(body, 0xfff7ed, 0.1, 0.05, 0.08, 0.1, 0.03, 0.1);
  return { root, body, tail };
}

function makeTree(variant) {
  const g = new THREE.Group();
  if (variant < 0.45) {
    addCyl(g, 0xc46a3a, 0.16, 0.18, 0, 0.1, 0, { rough: 0.7 });
    addSphere(g, 0x3f9a48, 0.2, 0, 0.28, 0);
    addSphere(g, 0x62c45a, 0.14, -0.08, 0.36, 0.04);
    addSphere(g, 0x2f7d3a, 0.12, 0.08, 0.32, -0.05);
  } else {
    const seat = new THREE.Mesh(geos.box, new THREE.MeshStandardMaterial({ map: textures.wood, roughness: 0.68 }));
    seat.scale.set(0.42, 0.08, 0.42);
    seat.position.set(0, 0.34, 0);
    seat.castShadow = true;
    g.add(seat);
    for (const [x, z] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]]) {
      addBox(g, 0x8a4e24, 0.06, 0.32, 0.06, x, 0.16, z);
    }
    addBox(g, 0xa85a2c, 0.42, 0.28, 0.06, 0, 0.52, -0.18);
  }
  return g;
}

function makeFurniture(width, hue) {
  const g = new THREE.Group();
  const w = Math.max(0.82, width * 0.92);
  const fabric = [0xc45c4a, 0x3f6f8f, 0xd4a24a, 0x6b8f71][hue % 4];
  if (width < 1.4) {
    const top = new THREE.Mesh(geos.box, new THREE.MeshStandardMaterial({ map: textures.wood, roughness: 0.62 }));
    top.scale.set(w, 0.08, 0.62);
    top.position.set(0, 0.42, 0);
    top.castShadow = true;
    g.add(top);
    for (const [x, z] of [[-w * 0.32, -0.2], [w * 0.32, -0.2], [-w * 0.32, 0.2], [w * 0.32, 0.2]]) {
      addBox(g, 0x8a4e24, 0.07, 0.4, 0.07, x, 0.2, z);
    }
  } else {
    addBox(g, fabric, w, 0.28, 0.62, 0, 0.28, 0, { rough: 0.78 });
    addBox(g, fabric, w, 0.32, 0.16, 0, 0.52, -0.24, { rough: 0.78 });
    addBox(g, 0xf4efe6, w * 0.42, 0.1, 0.28, -w * 0.18, 0.46, 0.02, { rough: 0.8 });
    addBox(g, 0x6b4428, 0.08, 0.12, 0.08, -w * 0.38, 0.08, 0.2);
    addBox(g, 0x6b4428, 0.08, 0.12, 0.08, w * 0.38, 0.08, 0.2);
  }
  return g;
}

function makeCushion(width) {
  const g = new THREE.Group();
  const fabric = width > 1.8 ? 0xd7a15a : 0xc96b5a;
  addBox(g, fabric, width * 0.88, 0.16, 0.62, 0, 0.16, 0, { rough: 0.82 });
  addBox(g, 0xf6efe4, width * 0.7, 0.04, 0.46, 0, 0.25, 0, { rough: 0.86 });
  return g;
}

function makeTrainCar(front, accent) {
  const g = new THREE.Group();
  addBox(g, front ? 0xf8fafc : 0xe2e8f0, 1.02, 0.62, 0.72, 0, 0.46, 0, { rough: 0.28, metal: 0.22 });
  addBox(g, accent, 1.04, 0.1, 0.74, 0, 0.4, 0, { rough: 0.35, metal: 0.12 });
  addBox(g, 0xf1f5f9, 0.96, 0.1, 0.66, 0, 0.8, 0, { rough: 0.3, metal: 0.18 });
  addBox(g, 0x0f172a, front ? 0.28 : 0.22, 0.2, 0.5, front ? 0.28 : 0, 0.58, 0, { rough: 0.15, metal: 0.4 });
  if (front) {
    addBox(g, 0xfff9c4, 0.08, 0.1, 0.14, 0.5, 0.32, -0.2, { emissive: 0xfff4b0, eInt: 0.9, cast: false });
    addBox(g, 0xfff9c4, 0.08, 0.1, 0.14, 0.5, 0.32, 0.2, { emissive: 0xfff4b0, eInt: 0.9, cast: false });
    addBox(g, 0xffe44d, 0.04, 0.05, 0.28, 0.5, 0.68, 0, { emissive: 0xffe44d, eInt: 0.5, cast: false });
  } else {
    addBox(g, 0x1e293b, 0.18, 0.18, 0.52, -0.22, 0.58, 0, { rough: 0.15, metal: 0.35 });
    addBox(g, 0x1e293b, 0.18, 0.18, 0.52, 0.22, 0.58, 0, { rough: 0.15, metal: 0.35 });
  }
  return g;
}

function makeCrossingPost() {
  const g = new THREE.Group();
  addBox(g, 0xffbe0b, 0.12, 0.85, 0.12, 0, 0.5, 0);
  addBox(g, 0x191c2b, 0.13, 0.1, 0.13, 0, 0.28, 0);
  addBox(g, 0x191c2b, 0.13, 0.1, 0.13, 0, 0.52, 0);
  addBox(g, 0x222738, 0.42, 0.22, 0.16, 0, 0.98, 0);
  const left = addSphere(g, 0x4a2530, 0.06, -0.1, 0.98, 0.08, { emissive: 0xff3b5c, eInt: 0.05, cast: false });
  const right = addSphere(g, 0x4a2530, 0.06, 0.1, 0.98, 0.08, { emissive: 0xff3b5c, eInt: 0.05, cast: false });
  g.userData.lamps = [left, right];
  return g;
}

function makeBuilding(row, side) {
  const g = new THREE.Group();
  const h = 3.8;
  const wall = new THREE.Mesh(geos.box, new THREE.MeshStandardMaterial({ map: textures.wall, roughness: 0.78, metalness: 0.02 }));
  wall.scale.set(1.4, h, 1.05);
  wall.position.set(0, h / 2, 0);
  wall.castShadow = true;
  wall.receiveShadow = true;
  g.add(wall);
  addBox(g, 0xf4efe6, 1.46, 0.16, 1.1, 0, 0.08, 0, { cast: false });
  if (hash2(row, side + 4) > 0.55) {
    addBox(g, 0x8a4e24, 0.08, 1.5, 0.7, side < 0 ? 0.72 : -0.72, 0.85, 0);
    addBox(g, 0xfff4c2, 0.28, 0.34, 0.04, side < 0 ? 0.74 : -0.74, 1.7, 0.2, { emissive: 0xffd56a, eInt: 0.25, cast: false });
  } else {
    addBox(g, 0xd7b07a, 0.04, 0.42, 0.5, side < 0 ? 0.72 : -0.72, 1.8, 0);
  }
  return g;
}

function makeCloud(x, y, z, s) {
  const g = new THREE.Group();
  addCyl(g, 0xf4efe6, 0.03, 0.5 * s, 0, 0.2, 0, { cast: false });
  addCyl(g, 0xffe2a8, 0.22 * s, 0.12, 0, -0.08, 0, { emissive: 0xffc978, eInt: 0.45, cast: false });
  g.position.set(x, y, z);
  return g;
}

function seedClouds() {
  cloudGroup.clear();
  for (let i = 0; i < 7; i++) {
    cloudGroup.add(makeCloud(-4.5 + i * 1.5, 8.15, -8 - i * 2.2, 0.9 + (i % 3) * 0.12));
  }
}

function laneTop(kind) {
  if (kind === LANES.WATER) return 0.02;
  if (kind === LANES.ROAD) return 0.12;
  if (kind === LANES.RAIL) return 0.14;
  return 0.18;
}

function buildLaneView(row, lane) {
  const group = new THREE.Group();
  group.position.set(0, 0, worldZ(row));
  const kind = lane.kind;
  const even = row % 2 === 0;

  for (let col = -3; col < COLS + 3; col++) {
    const onBoard = col >= 0 && col < COLS;
    let material = surfaceMats.grass;
    let h = 0.18;
    if (kind === LANES.GRASS) {
      material = onBoard ? ((row + col) % 2 === 0 ? surfaceMats.grass : surfaceMats.grassAlt) : surfaceMats.grassEdge;
      h = 0.18;
    } else if (kind === LANES.ROAD) {
      material = onBoard ? surfaceMats.grass : surfaceMats.grassEdge;
      h = 0.18;
    } else if (kind === LANES.WATER) {
      material = onBoard ? surfaceMats.waterEdge : surfaceMats.grassEdge;
      h = 0.06;
    } else {
      material = onBoard ? surfaceMats.rail : surfaceMats.railEdge;
      h = 0.14;
    }
    const y = kind === LANES.WATER ? -0.08 : h / 2;
    const tile = new THREE.Mesh(geos.box, material);
    tile.scale.set(0.98, h, 0.98);
    tile.position.set(worldX(col), y, 0);
    tile.receiveShadow = true;
    group.add(tile);
  }

  addBox(group, 0xf4efe6, 0.12, 0.18, 0.98, -0.56, 0.09, 0, { cast: false });
  addBox(group, 0xf4efe6, 0.12, 0.18, 0.98, COLS - 0.44, 0.09, 0, { cast: false });

  if (kind === LANES.WATER) {
    addBox(group, 0x3a2a22, COLS - 0.2, 0.04, 0.86, CENTER_X, -0.12, 0, { cast: false, rough: 0.9 });
  }

  if (kind === LANES.RAIL) {
    for (let x = -2.5; x < COLS + 2.5; x += 0.42) {
      addBox(group, 0x4e3422, 0.12, 0.06, 0.72, x, 0.16, 0, { cast: false });
    }
    addBox(group, 0xdbe7f5, COLS + 6, 0.05, 0.06, CENTER_X, 0.2, -0.18, { metal: 0.55, rough: 0.25, cast: false });
    addBox(group, 0xdbe7f5, COLS + 6, 0.05, 0.06, CENTER_X, 0.2, 0.18, { metal: 0.55, rough: 0.25, cast: false });
    const leftPost = makeCrossingPost();
    leftPost.position.set(-0.7, 0, 0);
    group.add(leftPost);
    const rightPost = makeCrossingPost();
    rightPost.position.set(COLS - 0.3, 0, 0);
    group.add(rightPost);
    group.userData.posts = [leftPost, rightPost];
  }

  if (kind === LANES.GRASS) {
    for (const col of lane.trees) {
      const tree = makeTree(hash2(col, row));
      tree.position.set(worldX(col), laneTop(kind), 0);
      group.add(tree);
    }
    if (hash2(row, 4) < 0.55) {
      addCyl(group, 0xc46a3a, 0.14, 0.16, -1.35, 0.1, 0);
      addSphere(group, 0x3f9a48, 0.16, -1.35, 0.28, 0);
    }
  }

  const actors = new THREE.Group();
  group.add(actors);
  group.userData.actors = actors;
  group.userData.kind = kind;

  if (kind === LANES.ROAD) {
    group.userData.cars = lane.items.map((item) => {
      const piece = makeFurniture(item.w, item.hue);
      piece.position.set(item.col + item.w / 2 - 0.5, 0.18, 0);
      actors.add(piece);
      return piece;
    });
  }
  if (kind === LANES.WATER) {
    group.userData.logs = lane.items.map((item) => {
      const cushion = makeCushion(item.w);
      cushion.position.set(item.col + item.w / 2 - 0.5, 0.02, 0);
      actors.add(cushion);
      return cushion;
    });
  }
  if (kind === LANES.RAIL) {
    const train = new THREE.Group();
    const accent = TRAIN_ACCENTS[Math.abs(row) % TRAIN_ACCENTS.length];
    const cars = [];
    for (let i = 0; i < 4; i++) {
      const car = makeTrainCar(false, accent);
      train.add(car);
      cars.push(car);
    }
    actors.add(train);
    group.userData.train = train;
    group.userData.trainCars = cars;
  }

  const left = makeBuilding(row, -1);
  left.position.set(-1.55, 0, 0);
  group.add(left);
  const right = makeBuilding(row, 1);
  right.position.set(COLS + 0.55, 0, 0);
  group.add(right);

  scene.add(group);
  return group;
}

function disposeObject(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      child.geometry = null;
    }
  });
}

function clearLaneViews() {
  for (const view of laneViews.values()) {
    scene.remove(view);
    disposeObject(view);
  }
  laneViews.clear();
}

function syncLaneViews() {
  const minRow = Math.floor(state.cameraRow) - 8;
  const maxRow = Math.floor(state.cameraRow) + VIEW_ROWS + 4;
  for (let row = minRow; row <= maxRow; row++) {
    const lane = state.lanes.get(row) || (row < 0 ? { kind: LANES.GRASS, trees: [], items: [], warn: 0, trainActive: false, dir: 1 } : null);
    if (!lane) continue;
    let view = laneViews.get(row);
    if (!view || view.userData.kind !== lane.kind) {
      if (view) {
        scene.remove(view);
        disposeObject(view);
      }
      view = buildLaneView(row, lane);
      laneViews.set(row, view);
    }
    updateLaneView(view, lane, row);
  }
  for (const [row, view] of laneViews) {
    if (row < minRow || row > maxRow) {
      scene.remove(view);
      disposeObject(view);
      laneViews.delete(row);
    }
  }
}

function updateLaneView(view, lane, row) {
  if (lane.kind === LANES.ROAD && view.userData.cars) {
    lane.items.forEach((item, i) => {
      const piece = view.userData.cars[i];
      if (!piece) return;
      piece.position.set(item.col + item.w / 2 - 0.5, 0.18, 0);
    });
  }
  if (lane.kind === LANES.WATER && view.userData.logs) {
    lane.items.forEach((item, i) => {
      const cushion = view.userData.logs[i];
      if (!cushion) return;
      cushion.position.set(item.col + item.w / 2 - 0.5, 0.02, 0);
    });
  }
  if (lane.kind === LANES.RAIL) {
    const flash = Math.sin(state.time * 22) > 0;
    const active = lane.warn || lane.trainActive;
    for (const post of view.userData.posts || []) {
      post.userData.lamps.forEach((lamp, i) => {
        const lit = active && (i === 0 ? flash : !flash);
        lamp.material = mat(lit ? 0xff4d6d : 0x4a2530, { emissive: 0xff3b5c, eInt: lit ? 1.2 : 0.05 });
      });
    }
    const train = view.userData.train;
    if (train) {
      train.visible = !!lane.trainActive;
      if (lane.trainActive) {
        const frontIdx = lane.dir > 0 ? 3 : 0;
        view.userData.trainCars.forEach((car, i) => {
          const isFront = i === frontIdx;
          car.position.set(lane.trainX + i * 1.05, 0.02, 0);
          car.rotation.y = lane.dir > 0 ? 0 : Math.PI;
          car.userData.front = isFront;
        });
      }
    }
  }
}

function syncActors() {
  if (state.mouse) {
    const p = mouseDrawPos();
    const hop = p.hop * 0.38;
    const idle = state.mouse.hopT >= 1 ? Math.sin(state.time * 6.5) * 0.02 : 0;
    mouseRig.root.position.set(worldX(p.col), standY(p.row, p.col) + hop + idle, worldZ(p.row));
    mouseRig.root.rotation.y = state.mouse.facing < 0 ? Math.PI : 0;
    const rolling = state.mouse.moveKind === "roll" && state.mouse.hopT < 1;
    const stretch = rolling ? 0.72 : 1 + p.hop * 0.12;
    mouseRig.body.scale.set(rolling ? 1.15 : 1 / Math.sqrt(stretch), stretch, rolling ? 1.15 : 1 / Math.sqrt(stretch));
    mouseRig.tail.rotation.y = Math.sin(state.time * 10) * 0.35;
  }
  if (state.cat) {
    const p = catDrawPos();
    const hop = p.hop * 0.32;
    const idle = state.cat.hopT >= 1 ? Math.sin(state.time * 5.2) * 0.018 : 0;
    catRig.root.position.set(worldX(p.col), standY(p.row, p.col) + hop + idle, worldZ(p.row));
    catRig.root.rotation.y = state.cat.facing < 0 ? Math.PI : 0;
    const stretch = 1 + p.hop * 0.1;
    catRig.body.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
    catRig.tail.rotation.y = Math.sin(state.time * 8) * 0.4;
  }
}

function ensureParticleMesh(i) {
  while (particleMeshes.length <= i) {
    const m = new THREE.Mesh(geos.sphere, new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0.02,
      transparent: true,
      opacity: 0.95,
      emissive: 0xffffff,
      emissiveIntensity: 0.25,
    }));
    m.castShadow = false;
    m.receiveShadow = false;
    scene.add(m);
    particleMeshes.push(m);
  }
  return particleMeshes[i];
}

function syncParticles() {
  for (let i = 0; i < particleMeshes.length; i++) particleMeshes[i].visible = false;
  state.particles.forEach((p, i) => {
    const m = ensureParticleMesh(i);
    m.visible = true;
    m.position.set(p.x, p.y, p.z);
    const alpha = clamp(p.life / (p.maxLife || 0.4), 0, 1);
    m.scale.setScalar(Math.max(0.04, p.size * (0.55 + alpha * 0.45)));
    m.material.color.setHex(p.color);
    m.material.emissive.setHex(p.color);
    m.material.opacity = alpha;
  });
}

function updateCamera(dt) {
  const follow = state.mouse ? mouseDrawPos() : { col: CENTER_X, row: 0, hop: 0 };
  const focusRow = state.mode === "title" ? state.cameraRow : follow.row;
  camTarget.set(worldX(follow.col), 0.55 + follow.hop * 0.2, worldZ(focusRow));

  if (state.mode === "title") {
    const orbit = state.time * 0.18;
    camPos.set(
      camTarget.x + Math.sin(orbit) * 7.6,
      7.6,
      camTarget.z + 7.2 - Math.cos(orbit) * 1.2
    );
    lookTarget.set(camTarget.x, 0.7, camTarget.z - 1.4);
  } else {
    camPos.set(camTarget.x + 0.14, 7.0, camTarget.z + 9.3);
    lookTarget.set(camTarget.x, 0.52, camTarget.z - 0.85);
  }

  if (state.shake > 0) {
    camPos.x += rand(-state.shake, state.shake) * 0.03;
    camPos.y += rand(-state.shake, state.shake) * 0.02;
  }

  const k = 1 - Math.pow(0.0008, dt);
  camera.position.lerp(camPos, k);
  lookTarget.lerp(lookTarget, 1);
  camera.lookAt(lookTarget);

  sun.position.set(camTarget.x - 8, 16, camTarget.z - 6);
  sun.target.position.copy(camTarget);
  sun.target.updateMatrixWorld();
  ceiling.position.x = camTarget.x;
  ceiling.position.z = camTarget.z - 6;
}

function resize() {
  const vv = window.visualViewport;
  viewW = Math.round(vv?.width || window.innerWidth);
  viewH = Math.round(vv?.height || window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileLike ? 1.5 : 2));
  renderer.setSize(viewW, viewH, false);
  camera.aspect = viewW / Math.max(viewH, 1);
  const playFov = state.mode === "play";
  camera.fov = viewW / viewH < 0.75 ? (playFov ? 44 : 50) : viewW / viewH > 1.35 ? (playFov ? 38 : 40) : (playFov ? 42 : 44);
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
  else if (kind === "score") beep(760, 0.09, "triangle", 0.04);
  else if (kind === "splash") beep(240, 0.16, "sine", 0.045);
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
  state.hopQueue = [];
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

function makeLane(row, kind) {
  const lane = {
    row,
    kind,
    dir: Math.random() < 0.5 ? -1 : 1,
    speed: 0,
    items: [],
    trees: [],
    warn: 0,
    trainX: -20,
    trainActive: false,
    trainTimer: rand(1.6, 3.4),
  };

  if (kind === LANES.GRASS) {
    if (row > 1) {
      const blocked = new Set();
      const count = row < 4 ? randInt(0, 1) : randInt(0, 3);
      while (blocked.size < count) {
        const c = randInt(0, COLS - 1);
        if (c !== Math.floor(COLS / 2) || row > 3) blocked.add(c);
      }
      lane.trees = [...blocked];
    }
  } else if (kind === LANES.ROAD) {
    const open = randInt(1, COLS - 2);
    for (let col = 0; col < COLS; ) {
      if (col === open || Math.random() < 0.28) {
        col += 1;
        continue;
      }
      const w = col < COLS - 1 && col + 1 !== open && Math.random() < 0.45 ? 2 : 1;
      lane.items.push({ col, w, hue: randInt(0, 3), low: w === 1 });
      col += w;
    }
  } else if (kind === LANES.WATER) {
    const n = 3;
    const gap = COLS / n;
    for (let i = 0; i < n; i++) {
      lane.items.push({
        col: i * gap + 0.35,
        w: 1.55,
      });
    }
  } else if (kind === LANES.RAIL) {
    lane.dir = Math.random() < 0.5 ? -1 : 1;
  }
  return lane;
}

function pickKind(row) {
  if (row <= 4) return LANES.GRASS;
  if (row <= 6) return Math.random() < 0.45 ? LANES.GRASS : LANES.ROAD;
  const prev = state.lanes.get(row - 1)?.kind;
  const roll = Math.random();
  if (prev === LANES.ROAD && roll < 0.35) return LANES.ROAD;
  if (prev === LANES.WATER && roll < 0.25) return LANES.WATER;
  if (prev === LANES.RAIL || prev === LANES.WATER) return LANES.GRASS;
  if (roll < 0.46) return LANES.GRASS;
  if (roll < 0.78) return LANES.ROAD;
  return LANES.WATER;
}

function ensureLanes(untilRow) {
  while (state.generatedUntil <= untilRow) {
    const row = state.generatedUntil;
    state.lanes.set(row, makeLane(row, pickKind(row)));
    state.generatedUntil += 1;
  }
  const minKeep = Math.floor(state.cameraRow) - 8;
  for (const key of state.lanes.keys()) {
    if (key < minKeep) state.lanes.delete(key);
  }
}

function resetRun() {
  clearLaneViews();
  state.lanes.clear();
  state.generatedUntil = -6;
  state.paused = false;
  state.score = 0;
  state.cameraRow = 0;
  state.stall = 0;
  state.lastAdvance = 0;
  state.hopQueue = [];
  state.particles = [];
  state.shake = 0;
  state.closeness = 0;
  chaseMeter.classList.remove("danger");
  if (dangerVignette) dangerVignette.style.opacity = "0";
  state.reason = "";
  state.mouse = {
    col: Math.floor(COLS / 2),
    row: START_ROW,
    fromCol: Math.floor(COLS / 2),
    fromRow: START_ROW,
    hopT: 1,
    hopMs: HOP_MS,
    moveKind: "hop",
    facing: 1,
    ride: 0,
  };
  state.cat = {
    col: Math.floor(COLS / 2),
    row: START_ROW - CAT_START_GAP,
    fromCol: Math.floor(COLS / 2),
    fromRow: START_ROW - CAT_START_GAP,
    hopT: 1,
    wait: 0.4,
    facing: 1,
  };
  ensureLanes(VIEW_ROWS + 8);
  updateHud();
}

function blocked(col, row) {
  if (col < 0 || col >= COLS) return true;
  const lane = state.lanes.get(row);
  if (!lane) return false;
  if (lane.kind === LANES.GRASS && lane.trees.includes(col)) return true;
  if (lane.kind === LANES.ROAD) {
    return lane.items.some((item) => col >= item.col && col < item.col + item.w);
  }
  return false;
}

function queueHop(dc, dr, kind = "hop") {
  if (state.mode !== "play" || state.paused) return;
  if (state.hopQueue.length > 1) return;
  state.hopQueue.push({ dc, dr, kind });
  tryStartHop();
}

function furnitureAt(col, row) {
  const lane = state.lanes.get(row);
  if (!lane || lane.kind !== LANES.ROAD) return null;
  return lane.items.find((item) => col >= item.col && col < item.col + item.w) || null;
}

function lowObstacle(col, row) {
  const lane = state.lanes.get(row);
  if (!lane || col < 0 || col >= COLS) return false;
  if (lane.kind === LANES.GRASS && lane.trees.includes(col)) return true;
  const item = furnitureAt(col, row);
  if (item && item.low) return true;
  if (lane.kind === LANES.WATER && !onLog(lane, col)) return true;
  return false;
}

function resolveMove(kind, dc, dr, col, row) {
  if (kind === "leap") {
    const nc = col + dc * 2;
    const nr = row + dr * 2;
    if (blocked(nc, nr)) return null;
    return { col: nc, row: nr, hopMs: 240 };
  }
  if (kind === "jump" || kind === "roll") {
    let nc = col + dc;
    let nr = row + dr;
    const under = furnitureAt(nc, nr)?.low || (laneAt(nr)?.kind === LANES.GRASS && laneAt(nr).trees.includes(nc));
    const canPass = kind === "roll" ? under : lowObstacle(nc, nr);
    if (canPass) {
      nc += dc;
      nr += dr;
    }
    if (blocked(nc, nr)) return null;
    return { col: nc, row: nr, hopMs: kind === "roll" ? 90 : 180 };
  }
  const nc = col + dc;
  const nr = row + dr;
  if (blocked(nc, nr)) return null;
  return { col: nc, row: nr, hopMs: HOP_MS };
}

function tryStartHop() {
  const m = state.mouse;
  if (!m || m.hopT < 1 || !state.hopQueue.length) return;
  const move = state.hopQueue.shift();
  const dc = move.dc;
  const dr = move.dr;
  const kind = move.kind || "hop";
  const visualCol = m.col + m.ride;
  const startCol = Math.round(visualCol);
  const landed = resolveMove(kind, dc, dr, startCol, m.row);
  if (!landed) {
    bump();
    sfx("bump");
    haptic("bump");
    return;
  }
  const nc = landed.col;
  const nr = landed.row;
  const prevLane = laneAt(m.row);
  if (prevLane && prevLane.kind === LANES.WATER) {
    spawnPuff(visualCol, m.row, 5, 0xf4efe6);
    sfx("hop");
  } else {
    spawnPuff(visualCol, m.row, 5, 0xf7f3e8);
    sfx("hop");
  }
  m.fromCol = visualCol;
  m.fromRow = m.row;
  m.col = nc;
  m.row = nr;
  m.hopT = 0;
  m.hopMs = landed.hopMs;
  m.moveKind = kind;
  m.ride = 0;
  if (dc !== 0) m.facing = dc;
  haptic("hop");
  if (dr > 0) {
    state.stall = 0;
  } else {
    state.stall += 0.25;
  }
    if (nr > state.score) {
    state.score = nr;
    sfx("score");
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
      spawnSparkle(nc, nr);
    }
    updateHud();
    scoreEl.classList.remove("pop");
    void scoreEl.offsetWidth;
    scoreEl.classList.add("pop");
  }
}

function bump() {
  state.shake = 4;
}

function laneAt(row) {
  return state.lanes.get(Math.round(row));
}

function standY(row, col) {
  const lane = laneAt(row);
  if (lane && lane.kind === LANES.WATER && onLog(lane, col)) return 0.28;
  return laneTop(lane?.kind);
}

function onLog(lane, col) {
  return lane.items.some((item) => col + 0.5 > item.col - 0.18 && col + 0.5 < item.col + item.w + 0.18);
}

function wrapItem(item, lane) {
  const span = COLS + 4;
  if (lane.dir > 0 && item.col > COLS + 2) item.col -= span;
  if (lane.dir < 0 && item.col + item.w < -2) item.col += span;
}

function updateLane(lane, dt) {
  if (lane.kind === LANES.RAIL) {
    if (lane.trainActive) {
      lane.trainX += lane.dir * 14 * dt;
      if ((lane.dir > 0 && lane.trainX > COLS + 6) || (lane.dir < 0 && lane.trainX < -8)) {
        lane.trainActive = false;
        lane.trainTimer = rand(2.2, 4.2);
        lane.warn = 0;
      }
    } else {
      lane.trainTimer -= dt;
      lane.warn = lane.trainTimer < 0.9 ? 1 : 0;
      if (lane.trainTimer <= 0) {
        lane.trainActive = true;
        lane.trainX = lane.dir > 0 ? -6 : COLS + 2;
      }
    }
  }
}

function mouseDrawPos() {
  const m = state.mouse;
  const t = m.hopT;
  const col = lerp(m.fromCol, m.col, t) + m.ride;
  const row = lerp(m.fromRow, m.row, t);
  const lift = m.moveKind === "leap" ? 1.7 : m.moveKind === "jump" ? 1.35 : m.moveKind === "roll" ? 0.2 : 1;
  return { col, row, hop: Math.sin(Math.min(1, t) * Math.PI) * lift };
}

function catDrawPos() {
  const c = state.cat;
  const t = c.hopT;
  return {
    col: lerp(c.fromCol, c.col, t),
    row: lerp(c.fromRow, c.row, t),
    hop: Math.sin(Math.min(1, t) * Math.PI),
  };
}

function rideWater() {
  const m = state.mouse;
  if (m.hopT < 1) return;
  const lane = laneAt(m.row);
  if (!lane || lane.kind !== LANES.WATER) {
    m.ride = 0;
    return;
  }
  if (!onLog(lane, m.col + m.ride)) {
    die("The mouse fell into the gap between the furniture.");
  }
}

function checkHazards() {
  const m = state.mouse;
  const pos = mouseDrawPos();
  const lane = laneAt(Math.round(pos.row));
  if (!lane) return;
  if (lane.kind === LANES.RAIL && lane.trainActive) {
    const tx = lane.trainX;
    if (pos.col + 0.4 > tx && pos.col < tx + 4.2) {
      die("A toy train caught the mouse.");
      return;
    }
  }
  if (m.hopT >= 1) {
    const here = laneAt(m.row);
    if (here && here.kind === LANES.WATER) {
      const col = m.col + m.ride;
      if (!onLog(here, col)) die("The mouse fell into the gap between the furniture.");
    }
  }
}

function updateCat(dt) {
  const cat = state.cat;
  const mouse = state.mouse;
  cat.hopT = Math.min(1, cat.hopT + dt / 0.16);

  const gap = mouse.row - cat.row;
  const stalling = state.stall > STALL_LIMIT;
  const tooFar = gap > CAT_START_GAP + 1;
  cat.wait -= dt;

  if (cat.hopT >= 1 && cat.wait <= 0) {
    let targetRow = cat.row;
    let targetCol = cat.col;
    if (stalling || tooFar || gap <= 2) {
      targetRow = cat.row + 1;
    } else if (Math.random() < 0.35) {
      targetRow = cat.row + 1;
    }
    const toward = Math.sign((mouse.col + mouse.ride) - cat.col);
    if (toward !== 0) cat.facing = toward;
    if (toward !== 0 && Math.random() < 0.7) targetCol = cat.col + toward;
    targetCol = clamp(targetCol, 0, COLS - 1);
    if (blocked(targetCol, targetRow)) targetCol = cat.col;
    spawnPuff(cat.col, cat.row, 4, 0xffe2b0);
    cat.fromCol = cat.col;
    cat.fromRow = cat.row;
    cat.col = targetCol;
    cat.row = targetRow;
    cat.hopT = 0;
    cat.wait = stalling ? 0.18 : rand(0.28, 0.55);
  }

  if (cat.row >= mouse.row && cat.hopT > 0.55 && Math.abs((mouse.col + mouse.ride) - cat.col) < 1.15) {
    die("The cat caught the mouse.");
  } else if (cat.row > mouse.row + 0.2) {
    die("The cat caught the mouse.");
  }
}

function die(reason) {
  if (state.mode !== "play") return;
  state.mode = "over";
  state.reason = reason;
  state.shake = 10;
  state.paused = false;
  const isWater = typeof reason === "string" && (reason.includes("gap") || reason.includes("spill") || reason.includes("stream") || reason.includes("current"));
  spawnBurst(isWater);
  sfx(isWater ? "splash" : "die");
  haptic("die");
  if (state.score > state.best) {
    state.best = state.score;
    localStorage.setItem(BEST_KEY, String(state.best));
  }
  showOver();
}

function pushParticle(p) {
  state.particles.push(p);
}

function spawnPuff(col, row, count, color) {
  for (let i = 0; i < count; i++) {
    pushParticle({
      x: worldX(col) + rand(-0.12, 0.12),
      y: 0.18 + rand(0, 0.08),
      z: worldZ(row) + rand(-0.08, 0.08),
      vx: rand(-0.5, 0.5),
      vy: rand(0.3, 0.8),
      vz: rand(-0.4, 0.4),
      life: rand(0.18, 0.34),
      maxLife: 0.34,
      size: rand(0.08, 0.14),
      grow: 0.18,
      gravity: 0.4,
      color,
    });
  }
}

function spawnSplash(col, row, count) {
  const palette = [0xe6fbff, 0x7ce8ff, 0x24c6f5, 0xffffff];
  for (let i = 0; i < count; i++) {
    const life = rand(0.24, 0.48);
    pushParticle({
      x: worldX(col) + rand(-0.16, 0.16),
      y: 0.16,
      z: worldZ(row) + rand(-0.1, 0.1),
      vx: rand(-1.1, 1.1),
      vy: rand(1.2, 2.4),
      vz: rand(-0.8, 0.8),
      life,
      maxLife: life,
      size: rand(0.07, 0.12),
      grow: -0.04,
      gravity: 4.2,
      color: palette[randInt(0, palette.length - 1)],
    });
  }
}

function spawnSparkle(col, row) {
  const palette = [0xffe44d, 0xffae00, 0x00f0ff, 0xffffff];
  for (let i = 0; i < 6; i++) {
    const life = rand(0.3, 0.55);
    pushParticle({
      x: worldX(col) + rand(-0.2, 0.2),
      y: 0.55 + rand(0, 0.2),
      z: worldZ(row) + rand(-0.2, 0.2),
      vx: rand(-0.8, 0.8),
      vy: rand(0.6, 1.6),
      vz: rand(-0.8, 0.8),
      life,
      maxLife: life,
      size: rand(0.08, 0.13),
      grow: -0.05,
      gravity: 1.4,
      color: palette[i % palette.length],
    });
  }
}

function spawnBurst(isWater = false) {
  const p = mouseDrawPos();
  const palette = isWater
    ? [0xffffff, 0xa8f3ff, 0x2bd4ff, 0x0099e6]
    : [0xffe44d, 0xff4d6d, 0x00e5ff, 0xff9f1c, 0xffffff];
  for (let i = 0; i < 24; i++) {
    const life = rand(0.4, 0.82);
    pushParticle({
      x: worldX(p.col),
      y: 0.4,
      z: worldZ(p.row),
      vx: rand(-2.4, 2.4),
      vy: rand(1.2, 3.4),
      vz: rand(-2.4, 2.4),
      life,
      maxLife: life,
      size: rand(0.08, 0.16),
      grow: isWater ? -0.04 : 0,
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
    if (p.grow) p.size = Math.max(0.03, p.size + p.grow * dt);
  }
  state.particles = state.particles.filter((p) => p.life > 0 && p.y > -0.4);

  cloudGroup.position.x = Math.sin(state.time * 0.05) * 1.2;
  cloudGroup.position.z = -state.cameraRow * 0.15;
  textures.water.offset.x = (state.time * 0.035) % 1;
  textures.water.offset.y = (state.time * 0.06) % 1;

  if (state.mode !== "play" || state.paused) return;

  ensureLanes(state.mouse.row + VIEW_ROWS + 6);
  for (const lane of state.lanes.values()) updateLane(lane, dt);

  const m = state.mouse;
  if (m.hopT < 1) m.hopT = Math.min(1, m.hopT + dt / ((m.hopMs || HOP_MS) / 1000));
  tryStartHop();

  if (m.hopT >= 1) {
    const snapped = Math.round(m.col + m.ride);
    if (laneAt(m.row)?.kind !== LANES.WATER) {
      m.col = clamp(snapped, 0, COLS - 1);
      m.ride = 0;
    } else {
      const here = laneAt(m.row);
      const visual = m.col + m.ride;
      if (!onLog(here, visual)) {
        const nearest = here.items
          .map((item) => ({ item, mid: item.col + item.w / 2 - 0.5 }))
          .sort((a, b) => Math.abs(a.mid - visual) - Math.abs(b.mid - visual))[0];
        if (nearest && Math.abs(nearest.mid - visual) < 0.55) {
          m.col = visual;
          m.ride = nearest.mid - visual;
        }
      }
    }
  }

  rideWater();
  state.stall += dt;
  checkHazards();
  if (state.mode === "play") updateCat(dt);

  const targetCam = state.mouse.row - 0.35;
  state.cameraRow = lerp(state.cameraRow, targetCam, 1 - Math.pow(0.001, dt));

  const gap = Math.max(0, state.mouse.row - state.cat.row);
  const closeness = clamp(1 - gap / (CAT_START_GAP + 2), 0.08, 1);
  state.closeness = closeness;
  chaseFill.style.width = `${Math.round(closeness * 100)}%`;
  chaseMeter.classList.toggle("danger", closeness >= 0.65);
  if (dangerVignette) {
    const pulse = 0.55 + 0.45 * Math.sin(state.time * 12);
    const intensity = closeness >= 0.6 ? ((closeness - 0.6) / 0.4) * pulse : 0;
    dangerVignette.style.opacity = String(clamp(intensity * 0.85, 0, 0.85));
  }
}

function drawWorld() {
  ensureLanes(Math.floor(state.cameraRow) + VIEW_ROWS + 8);
  syncLaneViews();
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
  if (state.mode === "title" && state.lanes.size === 0) {
    resetRun();
    state.mode = "title";
  }
  if (state.mode === "title") {
    for (const lane of state.lanes.values()) updateLane(lane, dt);
    state.cameraRow = 0.4 + Math.sin(state.time * 0.3) * 0.35;
  }
  update(dt);
  updateCamera(dt);
  drawWorld();
  requestAnimationFrame(frame);
}

const keyMap = {
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  w: [0, 1],
  a: [-1, 0],
  s: [0, -1],
  d: [1, 0],
  W: [0, 1],
  A: [-1, 0],
  S: [0, -1],
  D: [1, 0],
};

let spaceHeldAt = 0;

window.addEventListener("keydown", (e) => {
  if (e.key === " " && state.mode === "play" && !state.paused) {
    if (!e.repeat) spaceHeldAt = performance.now();
    e.preventDefault();
    return;
  }
  if (e.key === "Enter" || e.key === " ") {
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
  if (e.key === "ArrowDown" || e.key === "s" || e.key === "S" || e.key === "r" || e.key === "R") {
    queueHop(0, 1, "roll");
    e.preventDefault();
    return;
  }
  if (e.key === "j" || e.key === "J") {
    queueHop(0, 1, "jump");
    e.preventDefault();
    return;
  }
  const hop = keyMap[e.key];
  if (hop) {
    queueHop(hop[0], hop[1]);
    e.preventDefault();
  }
});

window.addEventListener("keyup", (e) => {
  if (e.key !== " " || !spaceHeldAt) return;
  const held = performance.now() - spaceHeldAt;
  spaceHeldAt = 0;
  if (state.mode === "play" && !state.paused) queueHop(0, 1, held >= 220 ? "leap" : "jump");
  e.preventDefault();
});

const SWIPE_MIN = 28;
const TAP_MAX = 18;
const TAP_MS = 320;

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

function hopFromSwipe(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) queueHop(dx > 0 ? 1 : -1, 0);
  else if (dy < 0) queueHop(0, 1, "jump");
  else queueHop(0, 1, "roll");
}

function beginGesture(id, x, y) {
  gesture = { id, x, y, t: performance.now(), hopped: false };
  unlockAudio();
  beginDragHaptic();
}

function moveGesture(id, x, y) {
  if (!gesture || gesture.id !== id || gesture.hopped) return;
  if (state.mode !== "play" || state.paused) return;
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  if (Math.hypot(dx, dy) < SWIPE_MIN) return;
  gesture.hopped = true;
  hopFromSwipe(dx, dy);
}

function endGesture(id, x, y, cancelled) {
  if (!gesture || gesture.id !== id) return;
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  const dt = performance.now() - gesture.t;
  const hopped = gesture.hopped;
  gesture = null;
  endDragHaptic(cancelled);
  if (cancelled || hopped) return;
  if (state.mode !== "play" || state.paused) return;
  const dist = Math.hypot(dx, dy);
  if (dist <= TAP_MAX && dt >= 260) queueHop(0, 1, "leap");
  else if (dist <= TAP_MAX && dt <= TAP_MS) queueHop(0, 1);
  else if (dist >= SWIPE_MIN) hopFromSwipe(dx, dy);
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
  let last = 0;
  el.addEventListener("click", (e) => {
    const now = performance.now();
    if (now - last < 400) return;
    last = now;
    handler(e);
  });
}

const controlSurface = hapticDrag || canvas;

controlSurface.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (e.pointerType === "touch" && gesture) return;
  beginGesture(e.pointerId, e.clientX, e.clientY);
  try { controlSurface.setPointerCapture(e.pointerId); } catch (_) {}
});
controlSurface.addEventListener("pointermove", (e) => {
  moveGesture(e.pointerId, e.clientX, e.clientY);
});
controlSurface.addEventListener("pointerup", (e) => {
  endGesture(e.pointerId, e.clientX, e.clientY, false);
});
controlSurface.addEventListener("pointercancel", (e) => {
  endGesture(e.pointerId, e.clientX, e.clientY, true);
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
onControlClick(pauseBtn, pauseGame);
onControlClick(muteBtn, () => setMuted(!muted));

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
      mouse: state.mouse && { col: state.mouse.col, row: state.mouse.row },
      cat: state.cat && { col: state.cat.col, row: state.cat.row },
      stall: state.stall,
      reason: state.reason,
      paused: state.paused,
    };
  },
  startPlay,
  queueHop,
  die,
  pauseGame,
  resumeGame,
};

const installHint = document.querySelector(".install-hint");
if (installHint && (window.navigator.standalone || window.matchMedia("(display-mode: standalone)").matches)) {
  installHint.hidden = true;
}

seedClouds();
setMuted(muted);
resize();
resetRun();
showTitle();
updateHud();
camera.position.set(10, 9, 10);
requestAnimationFrame(frame);
