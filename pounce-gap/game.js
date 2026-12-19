(() => {
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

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

  const BEST_KEY = "pounce-gap-best";
  const COLS = 9;
  const START_ROW = 0;
  const HOP_MS = 120;
  const CAT_START_GAP = 4;
  const STALL_LIMIT = 1.35;
  const VIEW_ROWS = 14;

  const LANES = {
    GRASS: "grass",
    ROAD: "road",
    WATER: "water",
    RAIL: "rail",
  };

  let dpr = 1;
  let viewW = 0;
  let viewH = 0;
  let tile = 48;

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
  };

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

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    canvas.style.width = viewW + "px";
    canvas.style.height = viewH + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tile = Math.floor(Math.min(viewW / (COLS + 0.35), viewH / 10.8));
    tile = clamp(tile, 26, 96);
  }

  function worldToScreen(col, row) {
    const originX = viewW / 2;
    const tall = viewH / Math.max(viewW, 1) > 1.35;
    const originY = viewH * (tall ? 0.58 : 0.46);
    const isoX = (col - (COLS - 1) / 2) * tile;
    const isoY = (row - state.cameraRow) * tile * 0.78;
    return {
      x: originX + isoX,
      y: originY - isoY + (col % 2) * 0,
    };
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
      lane.speed = rand(1.4, 2.6) + Math.min(row, 40) * 0.025;
      const n = row < 6 ? 2 : randInt(2, 3);
      const gap = COLS / n;
      for (let i = 0; i < n; i++) {
        lane.items.push({
          col: i * gap + rand(0, 0.6),
          w: rand(1.15, 1.55),
          hue: randInt(0, 4),
        });
      }
    } else if (kind === LANES.WATER) {
      lane.speed = rand(0.9, 1.7) + Math.min(row, 40) * 0.015;
      const n = randInt(2, 3);
      const gap = COLS / n;
      for (let i = 0; i < n; i++) {
        lane.items.push({
          col: i * gap + rand(0, 0.25),
          w: rand(2.0, 2.7),
        });
      }
    } else if (kind === LANES.RAIL) {
      lane.dir = Math.random() < 0.5 ? -1 : 1;
    }
    return lane;
  }

  function pickKind(row) {
    if (row <= 4) return LANES.GRASS;
    if (row <= 6) return Math.random() < 0.35 ? LANES.GRASS : LANES.ROAD;
    const prev = state.lanes.get(row - 1)?.kind;
    const roll = Math.random();
    if (prev === LANES.ROAD && roll < 0.4) return LANES.ROAD;
    if (prev === LANES.WATER && roll < 0.3) return LANES.WATER;
    if (prev === LANES.RAIL) return LANES.GRASS;
    if (roll < 0.34) return LANES.GRASS;
    if (roll < 0.68) return LANES.ROAD;
    if (roll < 0.88) return LANES.WATER;
    return LANES.RAIL;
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
    state.lanes.clear();
    state.generatedUntil = -6;
    state.score = 0;
    state.cameraRow = 0;
    state.stall = 0;
    state.lastAdvance = 0;
    state.hopQueue = [];
    state.particles = [];
    state.shake = 0;
    state.reason = "";
    state.mouse = {
      col: Math.floor(COLS / 2),
      row: START_ROW,
      fromCol: Math.floor(COLS / 2),
      fromRow: START_ROW,
      hopT: 1,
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
    };
    ensureLanes(VIEW_ROWS + 8);
    updateHud();
  }

  function blocked(col, row) {
    if (col < 0 || col >= COLS) return true;
    const lane = state.lanes.get(row);
    if (!lane) return false;
    return lane.kind === LANES.GRASS && lane.trees.includes(col);
  }

  function queueHop(dc, dr) {
    if (state.mode !== "play") return;
    if (state.hopQueue.length > 1) return;
    state.hopQueue.push({ dc, dr });
  }

  function tryStartHop() {
    const m = state.mouse;
    if (!m || m.hopT < 1 || !state.hopQueue.length) return;
    const { dc, dr } = state.hopQueue.shift();
    const visualCol = m.col + m.ride;
    const nc = Math.round(visualCol) + dc;
    const nr = m.row + dr;
    if (blocked(nc, nr)) {
      bump();
      return;
    }
    m.fromCol = visualCol;
    m.fromRow = m.row;
    m.col = nc;
    m.row = nr;
    m.hopT = 0;
    m.ride = 0;
    if (dc !== 0) m.facing = dc;
    if (dr > 0) {
      state.stall = 0;
    } else {
      state.stall += 0.25;
    }
    if (nr > state.score) {
      state.score = nr;
      if (state.score > state.best) {
        state.best = state.score;
        localStorage.setItem(BEST_KEY, String(state.best));
      }
      updateHud();
    }
  }

  function bump() {
    state.shake = 4;
  }

  function laneAt(row) {
    return state.lanes.get(Math.round(row));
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
    if (lane.kind === LANES.ROAD || lane.kind === LANES.WATER) {
      for (const item of lane.items) {
        item.col += lane.dir * lane.speed * dt;
        wrapItem(item, lane);
      }
    }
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
    return { col, row, hop: Math.sin(Math.min(1, t) * Math.PI) };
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

  function rideWater(dt) {
    const m = state.mouse;
    if (m.hopT < 1) return;
    const lane = laneAt(m.row);
    if (!lane || lane.kind !== LANES.WATER) {
      m.ride = 0;
      return;
    }
    const pos = m.col + m.ride;
    if (!onLog(lane, pos)) {
      die("The mouse slipped into the stream.");
      return;
    }
    m.ride += lane.dir * lane.speed * dt;
    const worldCol = m.col + m.ride;
    if (worldCol < -0.4 || worldCol > COLS - 0.6) {
      die("The current carried the mouse away.");
    }
  }

  function checkHazards() {
    const m = state.mouse;
    const pos = mouseDrawPos();
    const lane = laneAt(Math.round(pos.row));
    if (!lane) return;
    if (lane.kind === LANES.ROAD) {
      for (const car of lane.items) {
        if (pos.col + 0.5 > car.col + 0.08 && pos.col + 0.5 < car.col + car.w - 0.08) {
          die("A car hit the mouse.");
          return;
        }
      }
    }
    if (lane.kind === LANES.RAIL && lane.trainActive) {
      const tx = lane.trainX;
      if (pos.col + 0.4 > tx && pos.col < tx + 4.2) {
        die("A train caught the mouse.");
        return;
      }
    }
    if (m.hopT >= 1) {
      const here = laneAt(m.row);
      if (here && here.kind === LANES.WATER) {
        const col = m.col + m.ride;
        if (!onLog(here, col)) die("The mouse slipped into the stream.");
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
      if (toward !== 0 && Math.random() < 0.7) targetCol = cat.col + toward;
      targetCol = clamp(targetCol, 0, COLS - 1);
      if (blocked(targetCol, targetRow)) targetCol = cat.col;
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
    spawnBurst();
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
    }
    showOver();
  }

  function spawnBurst() {
    const p = mouseDrawPos();
    const s = worldToScreen(p.col, p.row);
    for (let i = 0; i < 18; i++) {
      state.particles.push({
        x: s.x,
        y: s.y,
        vx: rand(-90, 90),
        vy: rand(-120, -20),
        life: rand(0.4, 0.8),
        color: Math.random() < 0.5 ? "#f4efe4" : "#f0b429",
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
      p.vy += 220 * dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    if (state.mode !== "play") return;

    ensureLanes(state.mouse.row + VIEW_ROWS + 6);
    for (const lane of state.lanes.values()) updateLane(lane, dt);

    const m = state.mouse;
    if (m.hopT < 1) m.hopT = Math.min(1, m.hopT + dt / (HOP_MS / 1000));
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

    rideWater(dt);
    state.stall += dt;
    checkHazards();
    if (state.mode === "play") updateCat(dt);

    const targetCam = state.mouse.row - 0.35;
    state.cameraRow = lerp(state.cameraRow, targetCam, 1 - Math.pow(0.001, dt));

    const gap = Math.max(0, state.mouse.row - state.cat.row);
    const closeness = clamp(1 - gap / (CAT_START_GAP + 2), 0.08, 1);
    chaseFill.style.width = `${Math.round(closeness * 100)}%`;
  }

  function drawTile(col, row, lane) {
    const p = worldToScreen(col, row);
    const w = tile * 0.96;
    const h = tile * 0.7;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.lineTo(w / 2, 0);
    ctx.lineTo(0, h / 2);
    ctx.lineTo(-w / 2, 0);
    ctx.closePath();

    if (!lane || lane.kind === LANES.GRASS) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#6fbf63" : "#63b058";
    } else if (lane.kind === LANES.ROAD) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#4d5560" : "#454c56";
    } else if (lane.kind === LANES.WATER) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#3d8ec9" : "#347eb6";
    } else {
      ctx.fillStyle = "#6a5a4a";
    }
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.stroke();

    if (lane && lane.kind === LANES.ROAD && col === Math.floor(COLS / 2)) {
      ctx.fillStyle = "rgba(240, 220, 120, 0.55)";
      ctx.fillRect(-tile * 0.08, -2, tile * 0.16, 4);
    }
    if (lane && lane.kind === LANES.RAIL) {
      ctx.strokeStyle = "#cfc6b8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-w / 2 + 6, -3);
      ctx.lineTo(w / 2 - 6, -3);
      ctx.moveTo(-w / 2 + 6, 3);
      ctx.lineTo(w / 2 - 6, 3);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTree(col, row) {
    const p = worldToScreen(col, row);
    ctx.save();
    ctx.translate(p.x, p.y - tile * 0.18);
    ctx.fillStyle = "#6b4226";
    ctx.fillRect(-3, 2, 6, 12);
    ctx.fillStyle = "#2f7d3a";
    ctx.beginPath();
    ctx.ellipse(0, -6, tile * 0.22, tile * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3d9a48";
    ctx.beginPath();
    ctx.ellipse(-4, -10, tile * 0.14, tile * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCar(lane, item) {
    const p = worldToScreen(item.col + item.w / 2 - 0.5, lane.row);
    const colors = ["#e85d4c", "#f0b429", "#4f8fe8", "#d67ad2", "#f2f0ea"];
    ctx.save();
    ctx.translate(p.x, p.y - 6);
    const w = tile * item.w * 0.78;
    const h = tile * 0.34;
    ctx.fillStyle = colors[item.hue];
    roundRect(-w / 2, -h / 2, w, h, 6);
    ctx.fill();
    ctx.fillStyle = "rgba(180, 220, 240, 0.85)";
    roundRect(-w * 0.18, -h * 0.42, w * 0.36, h * 0.42, 3);
    ctx.fill();
    ctx.fillStyle = "#1c1c1c";
    ctx.beginPath();
    ctx.arc(-w * 0.28, h * 0.42, 4, 0, Math.PI * 2);
    ctx.arc(w * 0.28, h * 0.42, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawLog(lane, item) {
    const p = worldToScreen(item.col + item.w / 2 - 0.5, lane.row);
    ctx.save();
    ctx.translate(p.x, p.y - 2);
    const w = tile * item.w * 0.82;
    ctx.fillStyle = "#8a5a32";
    roundRect(-w / 2, -8, w, 16, 8);
    ctx.fill();
    ctx.strokeStyle = "#6a4122";
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 8, 0);
    ctx.lineTo(w / 2 - 8, 0);
    ctx.stroke();
    ctx.restore();
  }

  function drawTrain(lane) {
    if (!lane.warn && !lane.trainActive) return;
    if (lane.warn && !lane.trainActive) {
      const left = worldToScreen(-0.2, lane.row);
      const right = worldToScreen(COLS - 0.8, lane.row);
      const flash = Math.sin(state.time * 18) > 0;
      ctx.fillStyle = flash ? "#e85d4c" : "#f0b429";
      ctx.beginPath();
      ctx.arc(left.x, left.y - 16, 5, 0, Math.PI * 2);
      ctx.arc(right.x, right.y - 16, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (lane.trainActive) {
      for (let i = 0; i < 4; i++) {
        const p = worldToScreen(lane.trainX + i * 1.05, lane.row);
        ctx.save();
        ctx.translate(p.x, p.y - 8);
        ctx.fillStyle = i === 0 ? "#d9dde3" : "#b7c0c9";
        roundRect(-tile * 0.42, -tile * 0.2, tile * 0.84, tile * 0.36, 4);
        ctx.fill();
        ctx.fillStyle = "#2c333a";
        ctx.fillRect(-tile * 0.18, -tile * 0.12, tile * 0.36, tile * 0.14);
        ctx.restore();
      }
    }
  }

  function drawMouse(pos) {
    const p = worldToScreen(pos.col, pos.row);
    const hop = pos.hop * tile * 0.22;
    ctx.save();
    ctx.translate(p.x, p.y - 8 - hop);
    const s = tile / 48;
    ctx.scale((state.mouse.facing < 0 ? -1 : 1) * s, s);
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath();
    ctx.ellipse(0, 10 + hop, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c8c2b8";
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d9d3c9";
    ctx.beginPath();
    ctx.ellipse(7, -2, 6, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e8a0a8";
    ctx.beginPath();
    ctx.ellipse(4, -8, 3.2, 4.2, -0.3, 0, Math.PI * 2);
    ctx.ellipse(9, -7, 3.2, 4.2, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(9, -3, 1.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#c8c2b8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-10, 2);
    ctx.quadraticCurveTo(-18, 8, -14, 12);
    ctx.stroke();
    ctx.restore();
  }

  function drawCat(pos) {
    const p = worldToScreen(pos.col, pos.row);
    const hop = pos.hop * tile * 0.18;
    ctx.save();
    ctx.translate(p.x, p.y - 10 - hop);
    const s = tile / 48;
    ctx.scale(s, s);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath();
    ctx.ellipse(0, 12 + hop, 13, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e08a2c";
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#c46d1c";
    ctx.fillRect(-8, -2, 3, 8);
    ctx.fillRect(-2, -3, 3, 9);
    ctx.fillRect(4, -2, 3, 8);
    ctx.fillStyle = "#f0a14a";
    ctx.beginPath();
    ctx.ellipse(9, -3, 8, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e08a2c";
    ctx.beginPath();
    ctx.moveTo(4, -8);
    ctx.lineTo(6, -16);
    ctx.lineTo(10, -8);
    ctx.moveTo(11, -8);
    ctx.lineTo(15, -16);
    ctx.lineTo(16, -7);
    ctx.fill();
    ctx.fillStyle = "#f4efe4";
    ctx.beginPath();
    ctx.ellipse(12, -2, 4, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath();
    ctx.arc(11, -4, 1.4, 0, Math.PI * 2);
    ctx.arc(15, -4, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#e08a2c";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-13, 0);
    ctx.quadraticCurveTo(-22, -10, -16, -14);
    ctx.stroke();
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawWorld() {
    ctx.clearRect(0, 0, viewW, viewH);
    const sky = ctx.createLinearGradient(0, 0, 0, viewH);
    sky.addColorStop(0, "#8ec8e8");
    sky.addColorStop(0.45, "#b7d98a");
    sky.addColorStop(1, "#3f7a45");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    if (state.shake) {
      ctx.translate(rand(-state.shake, state.shake), rand(-state.shake, state.shake));
    }

    const minRow = Math.floor(state.cameraRow) - 6;
    const maxRow = Math.floor(state.cameraRow) + VIEW_ROWS;
    for (let row = minRow; row <= maxRow; row++) {
      const lane = state.lanes.get(row) || (row < 0 ? { kind: LANES.GRASS, trees: [] } : null);
      for (let col = -4; col < COLS + 4; col++) {
        const onBoard = col >= 0 && col < COLS;
        drawTile(col, row, onBoard ? lane : { kind: LANES.GRASS, trees: [] });
      }
      if (lane && lane.kind === LANES.WATER) {
        for (const item of lane.items) drawLog(lane, item);
      }
    }

    const drawables = [];
    for (let row = minRow; row <= maxRow; row++) {
      const lane = state.lanes.get(row);
      if (!lane) continue;
      if (lane.kind === LANES.GRASS) {
        for (const col of lane.trees) drawables.push({ row, kind: "tree", col });
      }
      if (lane.kind === LANES.ROAD) {
        for (const item of lane.items) drawables.push({ row: row + 0.01, kind: "car", lane, item });
      }
      if (lane.kind === LANES.RAIL) drawables.push({ row: row + 0.02, kind: "train", lane });
    }
    if (state.cat) drawables.push({ row: catDrawPos().row + 0.03, kind: "cat" });
    if (state.mouse) drawables.push({ row: mouseDrawPos().row + 0.04, kind: "mouse" });
    drawables.sort((a, b) => a.row - b.row);
    for (const d of drawables) {
      if (d.kind === "tree") drawTree(d.col, d.row);
      if (d.kind === "car") drawCar(d.lane, d.item);
      if (d.kind === "train") drawTrain(d.lane);
      if (d.kind === "cat") drawCat(catDrawPos());
      if (d.kind === "mouse") drawMouse(mouseDrawPos());
    }

    for (const p of state.particles) {
      ctx.globalAlpha = clamp(p.life * 1.6, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    if (state.mode === "title") {
      ctx.fillStyle = "rgba(10, 22, 16, 0.18)";
      ctx.fillRect(0, 0, viewW, viewH);
    }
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
    titleScreen.classList.add("visible");
    titleScreen.classList.remove("hidden");
    overScreen.classList.add("hidden");
    hud.classList.add("hidden");
    updateHud();
  }

  function startPlay() {
    resetRun();
    state.mode = "play";
    titleScreen.classList.add("hidden");
    titleScreen.classList.remove("visible");
    overScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    updateHud();
  }

  function showOver() {
    overReasonEl.textContent = state.reason;
    updateHud();
    hud.classList.add("hidden");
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

  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      if (state.mode === "title") startPlay();
      else if (state.mode === "over") startPlay();
      e.preventDefault();
      return;
    }
    const hop = keyMap[e.key];
    if (hop) {
      queueHop(hop[0], hop[1]);
      e.preventDefault();
    }
  });

  let touch = null;
  function beginSwipe(x, y) {
    touch = { x, y };
  }
  function endSwipe(x, y) {
    if (!touch) return;
    const dx = x - touch.x;
    const dy = y - touch.y;
    touch = null;
    if (state.mode !== "play") return;
    if (Math.hypot(dx, dy) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) queueHop(dx > 0 ? 1 : -1, 0);
    else queueHop(0, dy < 0 ? 1 : -1);
  }
  canvas.addEventListener("pointerdown", (e) => beginSwipe(e.clientX, e.clientY));
  canvas.addEventListener("pointerup", (e) => endSwipe(e.clientX, e.clientY));
  canvas.addEventListener("touchstart", (e) => {
    const t = e.changedTouches[0];
    beginSwipe(t.clientX, t.clientY);
  }, { passive: true });
  canvas.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0];
    endSwipe(t.clientX, t.clientY);
  }, { passive: true });

  document.getElementById("btn-play").addEventListener("click", startPlay);
  document.getElementById("btn-restart").addEventListener("click", startPlay);
  document.getElementById("btn-menu").addEventListener("click", () => {
    resetRun();
    showTitle();
  });

  window.addEventListener("resize", resize);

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
      };
    },
    startPlay,
    queueHop,
    die,
  };

  resize();
  resetRun();
  showTitle();
  updateHud();
  requestAnimationFrame(frame);
})();
