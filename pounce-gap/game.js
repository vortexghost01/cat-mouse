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
renderer.toneMappingExposure = 1.22;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf6ead8);
scene.fog = new THREE.Fog(0xf0dcc4, 18, 48);

const camera = new THREE.PerspectiveCamera(52, 1, 0.1, 120);
const camTarget = new THREE.Vector3();
const lookTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();

const hemi = new THREE.HemisphereLight(0xfff4e4, 0x7a5434, 0.72);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe6bc, 1.35);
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

function hash2(a, b) {
  let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function mat(color, opts = {}) {
  const key = `${color}|${opts.rough ?? 0.55}|${opts.metal ?? 0.04}|${opts.emissive ?? 0}|${opts.eInt ?? 0}`;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.55,
      metalness: opts.metal ?? 0.04,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.eInt ?? 0,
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

const floorMat = new THREE.MeshStandardMaterial({ map: textures.floor, roughness: 0.48, metalness: 0.06 });
const wallMat = new THREE.MeshStandardMaterial({ map: textures.wall, roughness: 0.82, metalness: 0.02 });
const woodMat = new THREE.MeshStandardMaterial({ map: textures.wood, roughness: 0.5, metalness: 0.04 });
const fabricMat = new THREE.MeshStandardMaterial({ map: textures.fabric, roughness: 0.86, metalness: 0.01 });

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

function makeLeg(parent, color, x, z, len = 0.16) {
  const leg = new THREE.Group();
  leg.position.set(x, 0.16, z);
  const limb = addCyl(leg, color, 0.035, len, 0, -len * 0.45, 0, { rough: 0.55 });
  addSphere(leg, color, 0.04, 0, -len * 0.9, 0.01);
  parent.add(leg);
  return leg;
}

function makeMouse() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.42);
  const torso = addSphere(body, 0xd5dde8, 0.2, -0.02, 0.24, 0);
  torso.scale.set(0.52, 0.4, 0.36);
  addSphere(body, 0xf4f7fb, 0.13, 0.06, 0.2, 0);
  addSphere(body, 0xe7edf4, 0.15, 0.16, 0.3, 0);
  addSphere(body, 0xf7fafc, 0.08, 0.28, 0.26, 0);
  const earL = addSphere(body, 0xc5ced8, 0.1, 0.1, 0.44, -0.1);
  const earR = addSphere(body, 0xc5ced8, 0.1, 0.1, 0.44, 0.1);
  earL.scale.set(0.16, 0.22, 0.08);
  earR.scale.set(0.16, 0.22, 0.08);
  addSphere(earL, 0xfb7185, 0.055, 0, 0, 0.01, { cast: false });
  addSphere(earR, 0xfb7185, 0.055, 0, 0, 0.01, { cast: false });
  addSphere(body, 0x0f172a, 0.028, 0.28, 0.32, -0.05, { cast: false });
  addSphere(body, 0x0f172a, 0.028, 0.28, 0.32, 0.05, { cast: false });
  addSphere(body, 0xffffff, 0.01, 0.3, 0.33, -0.04, { cast: false });
  addSphere(body, 0xffffff, 0.01, 0.3, 0.33, 0.06, { cast: false });
  addSphere(body, 0xff6b81, 0.028, 0.35, 0.25, 0, { cast: false });
  addBox(body, 0x1d9bf0, 0.2, 0.07, 0.26, 0.08, 0.4, 0, { rough: 0.42 });
  addBox(body, 0xffc53d, 0.16, 0.035, 0.2, -0.02, 0.43, 0, { rough: 0.45 });
  const legs = [
    makeLeg(body, 0xc5ced8, 0.08, -0.08, 0.15),
    makeLeg(body, 0xc5ced8, 0.08, 0.08, 0.15),
    makeLeg(body, 0xc5ced8, -0.1, -0.08, 0.15),
    makeLeg(body, 0xc5ced8, -0.1, 0.08, 0.15),
  ];
  const tail = new THREE.Group();
  tail.position.set(-0.2, 0.2, 0);
  addCyl(tail, 0xf9a8d4, 0.022, 0.22, -0.08, 0.02, 0, { rough: 0.4 }).rotation.z = 1.15;
  addCyl(tail, 0xf9a8d4, 0.016, 0.18, -0.2, 0.12, 0, { rough: 0.4 }).rotation.z = 0.45;
  body.add(tail);
  const shadow = new THREE.Mesh(geos.disc, new THREE.MeshBasicMaterial({ color: 0x3b2414, transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  shadow.scale.set(0.7, 0.46, 1);
  root.add(shadow);
  return { root, body, tail, legs, shadow };
}

function makeCat() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  root.scale.setScalar(1.55);
  const torso = addSphere(body, 0xff8c1a, 0.26, -0.02, 0.3, 0);
  torso.scale.set(0.7, 0.5, 0.46);
  addSphere(body, 0xffedd5, 0.16, 0.08, 0.22, 0);
  addSphere(body, 0xff9f2e, 0.18, 0.22, 0.4, 0);
  addSphere(body, 0xffe0b8, 0.08, 0.36, 0.34, 0);
  const earL = mesh(geos.cone, 0xff8c1a);
  earL.scale.set(0.11, 0.2, 0.08);
  earL.position.set(0.16, 0.56, -0.09);
  body.add(earL);
  const earR = earL.clone();
  earR.position.z = 0.09;
  body.add(earR);
  addSphere(body, 0xa3e635, 0.04, 0.34, 0.42, -0.06, { emissive: 0x65a30d, eInt: 0.4, cast: false });
  addSphere(body, 0xa3e635, 0.04, 0.34, 0.42, 0.06, { emissive: 0x65a30d, eInt: 0.4, cast: false });
  addSphere(body, 0x0f172a, 0.016, 0.37, 0.42, -0.06, { cast: false });
  addSphere(body, 0x0f172a, 0.016, 0.37, 0.42, 0.06, { cast: false });
  addSphere(body, 0xfb7185, 0.026, 0.42, 0.34, 0, { cast: false });
  addBox(body, 0x1d4ed8, 0.22, 0.07, 0.28, 0.14, 0.52, 0, { rough: 0.4 });
  addBox(body, 0x1e293b, 0.16, 0.03, 0.2, 0.28, 0.5, 0);
  addBox(body, 0xdc2626, 0.2, 0.045, 0.26, 0.04, 0.3, 0, { rough: 0.55 });
  addSphere(body, 0xffe44d, 0.032, 0.16, 0.26, 0.1, { metal: 0.45, rough: 0.25 });
  const legs = [
    makeLeg(body, 0xff8c1a, 0.12, -0.1, 0.2),
    makeLeg(body, 0xff8c1a, 0.12, 0.1, 0.2),
    makeLeg(body, 0xff8c1a, -0.12, -0.1, 0.2),
    makeLeg(body, 0xff8c1a, -0.12, 0.1, 0.2),
  ];
  const tail = new THREE.Group();
  tail.position.set(-0.28, 0.32, 0);
  const tailA = addCyl(tail, 0xff8c1a, 0.035, 0.28, -0.1, 0.04, 0);
  tailA.rotation.z = 0.9;
  const tailB = addCyl(tail, 0xe87412, 0.028, 0.22, -0.24, 0.16, 0);
  tailB.rotation.z = 0.25;
  body.add(tail);
  const shadow = new THREE.Mesh(geos.disc, new THREE.MeshBasicMaterial({ color: 0x3b2414, transparent: true, opacity: 0.3, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  shadow.scale.set(0.95, 0.62, 1);
  root.add(shadow);
  return { root, body, tail, legs, shadow };
}

const mouseRig = makeMouse();
const catRig = makeCat();
scene.add(mouseRig.root);
scene.add(catRig.root);

function makePlant() {
  const g = new THREE.Group();
  addCyl(g, 0xc46a3a, 0.15, 0.2, 0, 0.1, 0, { rough: 0.72 });
  addCyl(g, 0xa85a32, 0.12, 0.04, 0, 0.2, 0, { rough: 0.7 });
  addSphere(g, 0x2f8a3c, 0.2, 0, 0.36, 0);
  addSphere(g, 0x62c45a, 0.13, -0.1, 0.46, 0.05);
  addSphere(g, 0x246b32, 0.12, 0.1, 0.42, -0.06);
  addSphere(g, 0x7dcf62, 0.08, 0.02, 0.52, 0.02);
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
  addBox(g, 0xb91c1c, 0.72, 0.09, 0.48, 0, 0.06, 0, { rough: 0.62 });
  addBox(g, 0xf8fafc, 0.66, 0.02, 0.42, 0.01, 0.11, 0.01, { cast: false });
  addBox(g, 0x1d4ed8, 0.64, 0.08, 0.42, 0.02, 0.17, 0.02, { rough: 0.6 });
  addBox(g, 0xf59e0b, 0.56, 0.07, 0.38, -0.02, 0.25, -0.01, { rough: 0.58 });
  addBox(g, 0x166534, 0.5, 0.06, 0.34, 0.01, 0.32, 0, { rough: 0.58 });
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
  addBox(g, 0xb45348, 0.14, 0.28, 0.7, -0.56, 0.42, 0, { rough: 0.84 });
  addBox(g, 0xb45348, 0.14, 0.28, 0.7, 0.56, 0.42, 0, { rough: 0.84 });
  addBox(g, 0xf6efe4, 0.42, 0.1, 0.32, -0.22, 0.44, 0.04, { rough: 0.88 });
  addBox(g, 0xf3e0c8, 0.38, 0.1, 0.3, 0.24, 0.44, 0.02, { rough: 0.88 });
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
  for (let i = 0; i < 8; i++) lightGroup.add(makeLight(-4 - i * 5));
}

function laneX(lane) {
  return LANES[lane];
}

function worldZ(distance) {
  return -distance;
}

function obstacleMesh(kind) {
  if (kind === "jump") return Math.random() < 0.5 ? makeBooks() : makeChair();
  if (kind === "roll") return makeTable();
  if (kind === "block") return Math.random() < 0.55 ? makeSofa() : makeCabinet();
  const pit = new THREE.Group();
  addBox(pit, 0x2a2118, 1.15, 0.08, 1.7, 0, -0.02, 0, { cast: false });
  addBox(pit, 0x1a140f, 1.02, 0.2, 1.55, 0, -0.16, 0, { cast: false });
  return pit;
}

function buildSegment(index) {
  const group = new THREE.Group();
  const z0 = index * SEG_LEN;
  group.position.z = worldZ(z0 + SEG_LEN / 2);

  const floor = new THREE.Mesh(geos.box, floorMat);
  floor.scale.set(5.2, 0.16, SEG_LEN);
  floor.position.y = -0.08;
  floor.receiveShadow = true;
  group.add(floor);

  for (const x of [-2.35, 2.35]) {
    addBox(group, 0x8a5a32, 0.08, 0.04, SEG_LEN, x, 0.02, 0, { cast: false });
  }
  for (const x of [-LANE_W / 2, LANE_W / 2]) {
    addBox(group, 0xe8c39a, 0.04, 0.02, SEG_LEN * 0.92, x, 0.02, 0, { cast: false, rough: 0.8 });
  }

  for (const side of [-1, 1]) {
    const wall = new THREE.Mesh(geos.box, wallMat);
    wall.scale.set(0.28, 4.6, SEG_LEN);
    wall.position.set(side * 3.15, 2.2, 0);
    wall.receiveShadow = true;
    group.add(wall);
    addBox(group, 0xf7f1e6, 0.36, 0.18, SEG_LEN, side * 3.12, 0.09, 0, { cast: false });
    addBox(group, 0xf7f1e6, 0.34, 0.1, SEG_LEN, side * 3.12, 4.42, 0, { cast: false });
    if (hash2(index, side + 3) > 0.62) {
      addBox(group, 0x6f4324, 0.08, 1.7, 0.78, side * 2.98, 0.95, 0);
      addBox(group, 0xc9844a, 0.03, 1.5, 0.62, side * 2.93, 0.95, 0);
      addSphere(group, 0xd6b25e, 0.025, side * 2.9, 0.95, 0.22, { metal: 0.5, rough: 0.3 });
    } else if (hash2(index, side + 8) > 0.48) {
      const plant = makePlant();
      plant.position.set(side * 2.55, 0, 0.6);
      plant.scale.setScalar(0.9);
      group.add(plant);
    }
    if (hash2(index, side + 14) > 0.55) {
      const frame = makeFrame(side);
      frame.position.set(side * 2.98, 2.15, -0.4);
      group.add(frame);
    }
  }

  const obstacles = [];
  if (index >= 5) {
    const specs = patternFor(index);
    for (const spec of specs) {
      const meshObj = obstacleMesh(spec.kind);
      const localZ = spec.z - (z0 + SEG_LEN / 2);
      meshObj.position.set(laneX(spec.lane), spec.kind === "gap" ? 0 : 0, -localZ);
      group.add(meshObj);
      obstacles.push({
        kind: spec.kind,
        lane: spec.lane,
        z: spec.z,
        depth: spec.kind === "gap" ? 1.7 : spec.kind === "roll" ? 1.05 : 0.85,
        hit: false,
      });
    }
  }

  scene.add(group);
  return { index, group, obstacles };
}

function patternFor(index) {
  const dist = index * SEG_LEN;
  const difficulty = clamp((dist - 20) / 220, 0, 1);
  const safe = randInt(0, 2);
  const specs = [];
  const z = index * SEG_LEN + SEG_LEN * 0.5;
  const kinds = ["jump", "roll", "block", "gap"];

  const place = (lane, kind) => {
    if (lane === safe && kind === "block") kind = difficulty > 0.35 && Math.random() < 0.55 ? "jump" : "roll";
    if (lane === safe && kind === "gap" && difficulty < 0.25) return;
    specs.push({ lane, kind, z });
  };

  if (Math.random() < 0.42 + difficulty * 0.25) place(safe, kinds[randInt(0, difficulty > 0.4 ? 3 : 1)]);
  for (let lane = 0; lane < 3; lane++) {
    if (lane === safe) continue;
    if (Math.random() < 0.55 + difficulty * 0.3) place(lane, kinds[randInt(0, 3)]);
  }
  if (!specs.length) place((safe + 1) % 3, "jump");
  return specs;
}

function clearSegments() {
  for (const segment of state.segments.values()) scene.remove(segment.group);
  state.segments.clear();
}

function ensureSegments(distance) {
  const here = Math.floor(distance / SEG_LEN);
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
  state.mouse = {
    lane: 1,
    x: 0,
    z: 0,
    y: 0,
    jumping: false,
    jumpT: 0,
    rolling: false,
    rollT: 0,
    invuln: 0,
    stumble: 0,
  };
  state.cat = { x: 0, z: -CAT_GAP, gap: CAT_GAP };
  ensureSegments(0);
  updateHud();
}

function canAct() {
  return state.mode === "play" && !state.paused && state.mouse;
}

function shiftLane(dir) {
  if (!canAct()) return;
  const next = clamp(state.mouse.lane + dir, 0, 2);
  if (next === state.mouse.lane) return;
  state.mouse.lane = next;
  sfx("hop");
  haptic("hop");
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
  const here = Math.floor(m.z / SEG_LEN);
  for (let i = here - 1; i <= here + 1; i++) {
    const segment = state.segments.get(i);
    if (!segment) continue;
    for (const obstacle of segment.obstacles) found.push(obstacle);
  }
  return found;
}

function checkHazards() {
  const m = state.mouse;
  if (!m || state.mode !== "play") return;
  for (const obstacle of nearbyObstacles()) {
    if (obstacle.hit) continue;
    if (Math.abs(m.z - obstacle.z) > obstacle.depth * 0.5) continue;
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
  state.speed = Math.min(MAX_SPEED, BASE_SPEED + m.z * 0.012);
  const pace = m.invuln > 0 ? state.speed * 0.72 : state.speed;
  m.z += pace * dt;
  m.x = lerp(m.x, laneX(m.lane), 1 - Math.pow(0.0008, dt * LANE_BLEND));
  if (m.invuln > 0) m.invuln -= dt;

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
  state.cat.gap -= dt * (0.05 + m.z * 0.00035);
  state.cat.x = lerp(state.cat.x, m.x, 1 - Math.pow(0.02, dt));
  state.cat.z = m.z - state.cat.gap;

  const score = Math.floor(m.z);
  if (score > state.score) {
    state.score = score;
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
    }
    updateHud();
  }

  ensureSegments(m.z);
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
}

function syncActors() {
  const m = state.mouse;
  if (m) {
    const running = state.mode === "play" && !m.jumping && !m.rolling;
    const runBob = running ? Math.abs(Math.sin(state.time * 14)) * 0.05 : 0;
    mouseRig.root.position.set(m.x, m.y + runBob, worldZ(m.z));
    mouseRig.root.rotation.y = FACE_FORWARD;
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
      swingLegs(mouseRig, state.time, m.jumping ? 0.15 : 0.55);
    }
    mouseRig.tail.rotation.y = Math.sin(state.time * 12) * 0.45;
    mouseRig.tail.rotation.z = Math.sin(state.time * 9) * 0.2;
  }
  if (state.cat) {
    const bob = Math.abs(Math.sin(state.time * 12)) * 0.045;
    catRig.root.position.set(state.cat.x, bob, worldZ(state.cat.z));
    catRig.root.rotation.y = FACE_FORWARD;
    swingLegs(catRig, state.time + 0.4, 0.48);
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

function updateCamera(dt) {
  const m = state.mouse || { x: 0, z: 0, y: 0 };
  if (state.mode === "title") {
    const orbit = state.time * 0.22;
    camPos.set(Math.sin(orbit) * 4.8, 3.4, 6.5);
    lookTarget.set(0, 0.8, -4);
  } else {
    camPos.set(m.x * 0.34, 3.25 + m.y * 0.2, worldZ(m.z) + 6.15);
    lookTarget.set(m.x * 0.46, 0.78 + m.y * 0.12, worldZ(m.z) - 4.8);
  }
  if (state.shake > 0) {
    camPos.x += rand(-state.shake, state.shake) * 0.03;
    camPos.y += rand(-state.shake, state.shake) * 0.02;
  }
  const k = 1 - Math.pow(0.0008, dt);
  camera.position.lerp(camPos, state.mode === "play" ? Math.min(1, k * 1.4) : k);
  camera.lookAt(lookTarget);
  camTarget.set(m.x, 0.6, worldZ(m.z));
  sun.position.set(camTarget.x - 5, 12, camTarget.z + 3);
  sun.target.position.copy(camTarget);
  sun.target.updateMatrixWorld();
  lampLight.position.set(camTarget.x, 5.3, camTarget.z - 1.5);
  ceiling.position.z = camTarget.z - 8;
  lightGroup.position.z = Math.floor((-camTarget.z) / 5) * -5;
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
  const m = state.mouse || { x: 0, z: 0 };
  const palette = [0xffe44d, 0xff4d6d, 0x00e5ff, 0xff9f1c, 0xffffff];
  for (let i = 0; i < 24; i++) {
    const life = rand(0.4, 0.82);
    state.particles.push({
      x: m.x,
      y: 0.4,
      z: worldZ(m.z),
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
    state.mouse.z = (state.time * 1.4) % 18;
    ensureSegments(state.mouse.z + 8);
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
  camera.position.set(0, 3.25, 6.15);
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
  if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") shiftLane(-1);
  else if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") shiftLane(1);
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
  if (Math.abs(dx) > Math.abs(dy)) shiftLane(dx > 0 ? 1 : -1);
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

function endGesture(id, x, y, cancelled) {
  if (!gesture || gesture.id !== id) return;
  const dx = x - gesture.x;
  const dy = y - gesture.y;
  const dt = performance.now() - gesture.t;
  const acted = gesture.acted;
  gesture = null;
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
  el.addEventListener("click", (e) => {
    const now = performance.now();
    if (now - lastClick < 400) return;
    lastClick = now;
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
      mouse: state.mouse && {
        lane: state.mouse.lane,
        x: state.mouse.x,
        z: state.mouse.z,
        y: state.mouse.y,
        jumping: state.mouse.jumping,
        rolling: state.mouse.rolling,
      },
      cat: state.cat && { gap: state.cat.gap, z: state.cat.z },
      reason: state.reason,
      paused: state.paused,
      speed: state.speed,
    };
  },
  startPlay,
  shiftLane,
  jump,
  roll,
  die,
  pauseGame,
  resumeGame,
  obstacles() {
    const list = [];
    for (const segment of state.segments.values()) {
      for (const obstacle of segment.obstacles) list.push({ ...obstacle });
    }
    return list.sort((a, b) => a.z - b.z);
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
camera.position.set(0, 3.4, 6.5);
requestAnimationFrame(frame);
