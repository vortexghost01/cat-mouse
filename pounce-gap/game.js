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
  const chaseMeter = document.getElementById("chase-meter");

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

  function hash2(a, b) {
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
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
    state.closeness = 0;
    chaseMeter.classList.remove("danger");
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
      facing: 1,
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
    const prevLane = laneAt(m.row);
    if (prevLane && prevLane.kind === LANES.WATER) {
      spawnSplash(visualCol, m.row, 6);
    } else {
      spawnPuff(visualCol, m.row, 5, "#f7f3e8");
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
      if (toward !== 0) cat.facing = toward;
      if (toward !== 0 && Math.random() < 0.7) targetCol = cat.col + toward;
      targetCol = clamp(targetCol, 0, COLS - 1);
      if (blocked(targetCol, targetRow)) targetCol = cat.col;
      spawnPuff(cat.col, cat.row, 4, "#ffe2b0");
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
    const isWater = typeof reason === "string" && (reason.includes("stream") || reason.includes("current"));
    spawnBurst(isWater);
    if (state.score > state.best) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
    }
    showOver();
  }

  function spawnPuff(col, row, count, color) {
    const s = worldToScreen(col, row);
    for (let i = 0; i < count; i++) {
      state.particles.push({
        x: s.x + rand(-8, 8),
        y: s.y + rand(0, 6),
        vx: rand(-42, 42),
        vy: rand(-28, 12),
        life: rand(0.18, 0.34),
        maxLife: 0.34,
        r: rand(3, 5.5),
        grow: 10,
        gravity: -20,
        color,
        kind: "circle",
      });
    }
  }

  function spawnSplash(col, row, count) {
    const s = worldToScreen(col, row);
    const palette = ["#e6fbff", "#7ce8ff", "#24c6f5", "#ffffff"];
    for (let i = 0; i < count; i++) {
      const life = rand(0.24, 0.48);
      state.particles.push({
        x: s.x + rand(-10, 10),
        y: s.y + rand(-2, 6),
        vx: rand(-70, 70),
        vy: rand(-115, -35),
        life,
        maxLife: life,
        r: rand(2.5, 4.8),
        grow: -2,
        gravity: 340,
        color: palette[randInt(0, palette.length - 1)],
        kind: "circle",
      });
    }
  }

  function spawnSparkle(col, row) {
    const s = worldToScreen(col, row);
    const palette = ["#ffe44d", "#ffae00", "#00f0ff", "#ffffff"];
    for (let i = 0; i < 6; i++) {
      const life = rand(0.3, 0.55);
      state.particles.push({
        x: s.x + rand(-12, 12),
        y: s.y - rand(10, 24),
        vx: rand(-55, 55),
        vy: rand(-90, -25),
        life,
        maxLife: life,
        r: rand(3.5, 6),
        grow: -3,
        gravity: 90,
        color: palette[i % palette.length],
        kind: "star",
      });
    }
  }

  function spawnBurst(isWater = false) {
    const p = mouseDrawPos();
    const s = worldToScreen(p.col, p.row);
    const palette = isWater
      ? ["#ffffff", "#a8f3ff", "#2bd4ff", "#0099e6"]
      : ["#ffe44d", "#ff4d6d", "#00e5ff", "#ff9f1c", "#ffffff"];
    for (let i = 0; i < 24; i++) {
      const life = rand(0.4, 0.82);
      state.particles.push({
        x: s.x,
        y: s.y - 4,
        vx: rand(-140, 140),
        vy: rand(-180, -30),
        life,
        maxLife: life,
        r: rand(3.5, 6.5),
        grow: isWater ? -2 : 0,
        gravity: isWater ? 340 : 280,
        color: palette[i % palette.length],
        kind: !isWater && i % 3 === 0 ? "star" : "circle",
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
      p.vy += (p.gravity ?? 220) * dt;
      if (p.grow) p.r = Math.max(0.5, (p.r || 3) + p.grow * dt);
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
    state.closeness = closeness;
    chaseFill.style.width = `${Math.round(closeness * 100)}%`;
    chaseMeter.classList.toggle("danger", closeness >= 0.65);
  }

  const OUTLINE = "#191c2b";
  const CAR_STYLES = [
    { body: "#ff3b5c", dark: "#b81d3a", roof: "#ff758f", stripe: "#ffe44d", kind: "sport" },
    { body: "#ffbe0b", dark: "#c48400", roof: "#ffe169", stripe: "#191c2b", kind: "taxi" },
    { body: "#2563eb", dark: "#163b96", roof: "#60a5fa", stripe: "#00f0ff", kind: "coupe" },
    { body: "#d946ef", dark: "#86198f", roof: "#f0abfc", stripe: "#ffffff", kind: "van" },
    { body: "#2dd4bf", dark: "#0f766e", roof: "#99f6e4", stripe: "#ffe44d", kind: "coupe" },
  ];
  const TRAIN_ACCENTS = [
    { stripe: "#00d4ff", tag: "#ff3b8d", tag2: "#ffe44d" },
    { stripe: "#ff6b2b", tag: "#00f5d4", tag2: "#9b5de5" },
    { stripe: "#22c55e", tag: "#ffbe0b", tag2: "#ff3b5c" },
    { stripe: "#a855f7", tag: "#38bdf8", tag2: "#facc15" },
  ];

  function laneKindAt(row) {
    return state.lanes.get(row)?.kind || LANES.GRASS;
  }

  function boardMetrics() {
    const rowH = tile * 0.78;
    const boardW = COLS * tile;
    const boardLeft = viewW / 2 - boardW / 2;
    const boardRight = boardLeft + boardW;
    return { rowH, boardW, boardLeft, boardRight };
  }

  function drawLaneStrip(row, lane) {
    const kind = lane ? lane.kind : LANES.GRASS;
    const aboveKind = laneKindAt(row + 1);
    const belowKind = laneKindAt(row - 1);
    const p = worldToScreen(0, row);
    const { rowH, boardLeft, boardRight, boardW } = boardMetrics();
    const top = p.y - rowH / 2;
    const h = rowH + 1;
    const leftX = -48;
    const fullW = viewW + 96;
    const s = tile / 48;

    if (kind === LANES.GRASS) {
      // Shaded urban park margins
      ctx.fillStyle = row % 2 === 0 ? "#247d3b" : "#1f7034";
      ctx.fillRect(leftX, top, fullW, h);

      // Vibrant sunlit playable turf
      ctx.fillStyle = row % 2 === 0 ? "#48cf4e" : "#3bc043";
      ctx.fillRect(boardLeft, top, boardW, h);

      // Subtle crisp checker shading for instant column readability
      for (let col = 0; col < COLS; col++) {
        const cx = boardLeft + col * tile;
        if ((row + col) % 2 === 0) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
          ctx.fillRect(cx, top, tile, h);
        }
        // Subtle grass tufts & tiny bright park flowers
        const r1 = hash2(col * 3 + 1, row * 7 + 2);
        const hasTree = lane && lane.trees && lane.trees.includes(col);
        if (!hasTree && r1 < 0.28) {
          const gx = cx + (0.2 + hash2(col, row + 11) * 0.6) * tile;
          const gy = top + (0.25 + hash2(col + 5, row) * 0.52) * rowH;
          ctx.fillStyle = "#2b9633";
          ctx.beginPath();
          ctx.moveTo(gx - 3 * s, gy + 2 * s);
          ctx.lineTo(gx - 1 * s, gy - 3 * s);
          ctx.lineTo(gx + 1 * s, gy + 2 * s);
          ctx.lineTo(gx + 3 * s, gy - 2 * s);
          ctx.lineTo(gx + 4 * s, gy + 2 * s);
          ctx.fill();
        } else if (!hasTree && r1 > 0.89) {
          const fx = cx + (0.22 + hash2(col + 13, row) * 0.56) * tile;
          const fy = top + (0.25 + hash2(col, row + 17) * 0.5) * rowH;
          const fColors = ["#ffe44d", "#ff66b2", "#ffffff", "#7ce8ff"];
          ctx.fillStyle = fColors[Math.floor(hash2(col + 9, row + 4) * fColors.length)];
          ctx.beginPath();
          ctx.arc(fx, fy, 2.3 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Crisp concrete sidewalk curb framing the playable alley
      const curbW = Math.max(4, 6 * s);
      ctx.fillStyle = "#d9e2ec";
      ctx.fillRect(boardLeft - curbW, top, curbW, h);
      ctx.fillRect(boardRight, top, curbW, h);
      ctx.fillStyle = "#9fb3c8";
      ctx.fillRect(boardLeft - curbW, top + h - 3 * s, curbW, 3 * s);
      ctx.fillRect(boardRight, top + h - 3 * s, curbW, 3 * s);

      // Sunlit top bevel / extruded front curb lip
      if (aboveKind !== LANES.GRASS) {
        ctx.fillStyle = "rgba(255, 255, 210, 0.28)";
        ctx.fillRect(boardLeft, top, boardW, Math.max(2, 3 * s));
      }
      if (belowKind !== LANES.GRASS) {
        const lip = Math.max(4, 6 * s);
        ctx.fillStyle = "#22782c";
        ctx.fillRect(boardLeft, top + h - lip, boardW, lip);
        ctx.fillStyle = "#cbd5e1";
        ctx.fillRect(boardLeft, top + h - lip, boardW, Math.max(2, 2.2 * s));
        ctx.fillStyle = "#165220";
        ctx.fillRect(leftX, top + h - lip, boardLeft - leftX, lip);
        ctx.fillRect(boardRight, top + h - lip, leftX + fullW - boardRight, lip);
      }
      return;
    }

    if (kind === LANES.ROAD) {
      // Shaded off-board asphalt
      ctx.fillStyle = row % 2 === 0 ? "#1f2536" : "#1b2130";
      ctx.fillRect(leftX, top, fullW, h);

      // Rich glossy blue-charcoal playable asphalt
      ctx.fillStyle = row % 2 === 0 ? "#303a52" : "#2b344a";
      ctx.fillRect(boardLeft, top, boardW, h);

      // Subtle deterministic asphalt speckles
      for (let col = 0; col < COLS; col++) {
        const cx = boardLeft + col * tile;
        for (let k = 0; k < 2; k++) {
          const sx = cx + hash2(col * 11 + k, row * 5) * tile;
          const sy = top + hash2(col * 3, row * 13 + k) * rowH;
          ctx.fillStyle = k === 0 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.14)";
          ctx.fillRect(sx, sy, 2.2 * s, 1.5 * s);
        }
      }

      // Solid crisp boundary lines marking playable width
      const lineW = Math.max(2, 3 * s);
      ctx.fillStyle = "rgba(255, 255, 255, 0.55)";
      ctx.fillRect(boardLeft, top, lineW, h);
      ctx.fillRect(boardRight - lineW, top, lineW, h);

      // Dashed bold golden lane divider between adjacent roads
      if (aboveKind === LANES.ROAD) {
        const dashW = tile * 0.42;
        const dashGap = tile * 0.36;
        const dashH = Math.max(2.5, 3.6 * s);
        for (let x = boardLeft + 6; x < boardRight - 4; x += dashW + dashGap) {
          const w = Math.min(dashW, boardRight - x - 4);
          ctx.fillStyle = "#ffcf33";
          ctx.fillRect(x, top - dashH / 2, w, dashH);
        }
        ctx.fillStyle = "rgba(255, 207, 51, 0.25)";
        ctx.fillRect(leftX, top - 1, boardLeft - leftX, 2);
        ctx.fillRect(boardRight, top - 1, leftX + fullW - boardRight, 2);
      } else {
        // Subtle shadow cast by upper curb onto road
        ctx.fillStyle = "rgba(10, 14, 26, 0.34)";
        ctx.fillRect(leftX, top, fullW, Math.max(3, 5 * s));
      }

      // Faint directional road arrow stencil (subtly telegraphs traffic direction)
      if (lane && row % 2 === 0) {
        const dir = lane.dir;
        for (const c of [1.5, 4.5, 7.5]) {
          const ax = boardLeft + c * tile;
          const ay = p.y;
          ctx.save();
          ctx.translate(ax, ay);
          ctx.scale(dir * s, s);
          ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
          ctx.beginPath();
          ctx.moveTo(-10, -2.5);
          ctx.lineTo(2, -2.5);
          ctx.lineTo(2, -6.5);
          ctx.lineTo(11, 0);
          ctx.lineTo(2, 6.5);
          ctx.lineTo(2, 2.5);
          ctx.lineTo(-10, 2.5);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }

      if (belowKind !== LANES.ROAD) {
        ctx.fillStyle = "#181d2b";
        ctx.fillRect(leftX, top + h - Math.max(2, 3 * s), fullW, Math.max(2, 3 * s));
      }
      return;
    }

    if (kind === LANES.WATER) {
      // Darker off-board canal
      ctx.fillStyle = "#085d87";
      ctx.fillRect(leftX, top, fullW, h);

      // Vibrant sunlit turquoise-cerulean urban canal
      const grad = ctx.createLinearGradient(0, top, 0, top + h);
      grad.addColorStop(0, "#0284c7");
      grad.addColorStop(0.5, "#06b6d4");
      grad.addColorStop(1, "#0ea5e9");
      ctx.fillStyle = grad;
      ctx.fillRect(boardLeft, top, boardW, h);

      // Recessed concrete embankment wall at top edge when bordering land
      if (aboveKind !== LANES.WATER) {
        const wallH = Math.max(6, 9 * s);
        ctx.fillStyle = "#64748b";
        ctx.fillRect(boardLeft, top, boardW, wallH);
        ctx.fillStyle = "#475569";
        ctx.fillRect(leftX, top, boardLeft - leftX, wallH);
        ctx.fillRect(boardRight, top, leftX + fullW - boardRight, wallH);
        ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
        ctx.fillRect(leftX, top + wallH - 2 * s, fullW, 2 * s);
        // Subtle vertical stone seams
        ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
        for (let col = 0; col <= COLS; col++) {
          ctx.fillRect(boardLeft + col * tile, top, 1.5, wallH);
        }
        // Soft animated shoreline foam
        const foamY = top + wallH + 2 * s;
        ctx.strokeStyle = "rgba(224, 249, 255, 0.55)";
        ctx.lineWidth = Math.max(1.5, 2 * s);
        ctx.beginPath();
        for (let x = boardLeft; x <= boardRight; x += 14 * s) {
          const wy = foamY + Math.sin(x * 0.08 + state.time * 4 + row) * 1.3 * s;
          if (x === boardLeft) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }

      // Animated drifting water shimmer lines showing current direction
      const dir = lane ? lane.dir : 1;
      const spd = lane ? lane.speed : 1.1;
      const offset = (state.time * spd * 24 * dir) % (tile * 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(boardLeft, top, boardW, h);
      ctx.clip();
      for (let i = -2; i < COLS + 3; i++) {
        const rx = boardLeft + i * tile * 1.15 + offset;
        const ry = top + (0.28 + hash2(i + 7, row * 3) * 0.5) * rowH;
        const rw = (14 + hash2(i, row + 19) * 14) * s;
        ctx.fillStyle = i % 2 === 0 ? "rgba(255, 255, 255, 0.34)" : "rgba(165, 243, 252, 0.28)";
        roundRect(rx, ry, rw, Math.max(2, 2.8 * s), 2);
        ctx.fill();
      }
      ctx.restore();

      // Concrete canal side curbs
      const curbW = Math.max(4, 6 * s);
      ctx.fillStyle = "#94a3b8";
      ctx.fillRect(boardLeft - curbW, top, curbW, h);
      ctx.fillRect(boardRight, top, curbW, h);

      if (belowKind !== LANES.WATER) {
        ctx.fillStyle = "#475569";
        ctx.fillRect(leftX, top + h - Math.max(3, 4 * s), fullW, Math.max(3, 4 * s));
      }
      return;
    }

    // RAIL — Subway yard ballast, beveled ties & gleaming steel rails
    ctx.fillStyle = "#483f3a";
    ctx.fillRect(leftX, top, fullW, h);
    ctx.fillStyle = "#706258";
    ctx.fillRect(boardLeft, top, boardW, h);

    // Deterministic crushed-stone ballast specks
    for (let col = 0; col < COLS; col++) {
      const cx = boardLeft + col * tile;
      for (let k = 0; k < 3; k++) {
        const gx = cx + hash2(col * 7 + k, row * 11) * tile;
        const gy = top + hash2(col * 5, row * 17 + k) * rowH;
        ctx.fillStyle = k === 0 ? "rgba(255,245,235,0.16)" : "rgba(25,20,16,0.24)";
        ctx.fillRect(gx, gy, 2.5 * s, 2 * s);
      }
    }

    // Chunky beveled wooden/concrete railroad ties
    const tieStep = tile * 0.42;
    const tieW = Math.max(4, 6 * s);
    const tieH = rowH * 0.66;
    const tieY = p.y - tieH / 2;
    for (let x = leftX + (tieStep / 2); x < leftX + fullW; x += tieStep) {
      const onBoard = x >= boardLeft && x <= boardRight;
      ctx.fillStyle = onBoard ? "#4e3422" : "#362418";
      ctx.fillRect(x - tieW / 2, tieY, tieW, tieH);
      ctx.fillStyle = onBoard ? "#6d4a31" : "#4a3322";
      ctx.fillRect(x - tieW / 2, tieY, tieW, tieH * 0.35);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(x - tieW / 2, tieY + tieH, tieW, 2 * s);
    }

    // Dual gleaming steel rails
    const railOff = rowH * 0.19;
    const railH = Math.max(3, 4.2 * s);
    for (const ry of [p.y - railOff, p.y + railOff]) {
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(leftX, ry + 1.5 * s, fullW, railH);
      ctx.fillStyle = "#b8c7d9";
      ctx.fillRect(leftX, ry - railH / 2, fullW, railH);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillRect(leftX, ry - railH / 2, fullW, Math.max(1.2, railH * 0.42));
    }

    // Electric pulsing rail warning glow when train approaches
    if (lane && lane.warn && !lane.trainActive) {
      const pulse = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(state.time * 22));
      ctx.fillStyle = `rgba(255, 59, 92, ${pulse.toFixed(2)})`;
      ctx.fillRect(boardLeft, p.y - railOff - 2 * s, boardW, railOff * 2 + 4 * s);
    }

    if (belowKind !== LANES.RAIL) {
      ctx.fillStyle = "#3a322d";
      ctx.fillRect(leftX, top + h - Math.max(3, 4 * s), fullW, Math.max(3, 4 * s));
    }
  }

  function drawBorderProp(side, row, lane) {
    const col = side < 0 ? -0.78 : COLS - 0.22;
    const p = worldToScreen(col, row);
    const s = tile / 48;
    const kind = lane ? lane.kind : LANES.GRASS;

    if (kind === LANES.RAIL) {
      // Iconic Subway Surfers yellow/black striped crossing post with glowing lights
      ctx.save();
      ctx.translate(p.x, p.y + 4 * s);
      // Ground shadow
      ctx.fillStyle = "rgba(15, 20, 35, 0.32)";
      ctx.beginPath();
      ctx.ellipse(3 * s, 2 * s, 9 * s, 4 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      // Striped pole
      const pw = 6 * s;
      const ph = 30 * s;
      ctx.fillStyle = "#ffbe0b";
      ctx.fillRect(-pw / 2, -ph, pw, ph);
      ctx.fillStyle = OUTLINE;
      for (let y = -ph + 4 * s; y < -2 * s; y += 8 * s) {
        ctx.fillRect(-pw / 2, y, pw, 4 * s);
      }
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(1.2, 1.6 * s);
      ctx.strokeRect(-pw / 2, -ph, pw, ph);
      // Signal box housing
      const bw = 18 * s;
      const bh = 10 * s;
      ctx.fillStyle = "#222738";
      roundRect(-bw / 2, -ph - bh + 2 * s, bw, bh, 3 * s);
      ctx.fill();
      ctx.stroke();
      // Twin warning lamps
      const active = lane && (lane.warn || lane.trainActive);
      const flash = Math.sin(state.time * 22) > 0;
      for (let i = 0; i < 2; i++) {
        const lx = (i === 0 ? -4.2 : 4.2) * s;
        const ly = -ph - bh / 2 + 2 * s;
        const lit = active && (i === 0 ? flash : !flash);
        if (lit) {
          const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, 15 * s);
          glow.addColorStop(0, "rgba(255, 70, 95, 0.95)");
          glow.addColorStop(0.5, "rgba(255, 59, 92, 0.35)");
          glow.addColorStop(1, "rgba(255, 59, 92, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(lx, ly, 15 * s, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = lit ? "#ff4d6d" : "#4a2530";
        ctx.beginPath();
        ctx.arc(lx, ly, 2.8 * s, 0, Math.PI * 2);
        ctx.fill();
        if (lit) {
          ctx.fillStyle = "#fff1f2";
          ctx.beginPath();
          ctx.arc(lx - 0.8 * s, ly - 0.8 * s, 1 * s, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      return;
    }

    if (kind === LANES.ROAD && Math.abs(row) % 2 === 1) {
      // Sleek yellow/black urban street bollard
      ctx.save();
      ctx.translate(p.x, p.y + 4 * s);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.ellipse(2 * s, 1 * s, 6 * s, 2.6 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffbe0b";
      roundRect(-3.5 * s, -12 * s, 7 * s, 13 * s, 2.5 * s);
      ctx.fill();
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(-3.5 * s, -8 * s, 7 * s, 3 * s);
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(1, 1.4 * s);
      roundRect(-3.5 * s, -12 * s, 7 * s, 13 * s, 2.5 * s);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (kind === LANES.GRASS && hash2(side + 3, row) < 0.52) {
      // Chunky vibrant park hedge shrub framing the lane
      ctx.save();
      ctx.translate(p.x, p.y + 3 * s);
      ctx.fillStyle = "rgba(10, 30, 15, 0.28)";
      ctx.beginPath();
      ctx.ellipse(2 * s, 3 * s, 13 * s, 5 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1c8c3a";
      ctx.beginPath();
      ctx.ellipse(0, -4 * s, 12 * s, 9 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(1.2, 1.8 * s);
      ctx.stroke();
      ctx.fillStyle = "#34c759";
      ctx.beginPath();
      ctx.ellipse(-2 * s, -7 * s, 8 * s, 5.5 * s, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#86efac";
      ctx.beginPath();
      ctx.ellipse(-4 * s, -9 * s, 3.5 * s, 2 * s, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawTree(col, row) {
    const p = worldToScreen(col, row);
    const s = tile / 48;
    const variant = hash2(col + 2, row * 3);
    ctx.save();
    ctx.translate(p.x, p.y + 4 * s);

    // Angled cool drop shadow
    ctx.fillStyle = "rgba(15, 45, 25, 0.3)";
    ctx.beginPath();
    ctx.ellipse(5 * s, 2 * s, 15 * s, 6.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Trunk with warm sunlit side & crisp outline
    ctx.fillStyle = "#7c4724";
    roundRect(-4.5 * s, -12 * s, 9 * s, 14 * s, 2 * s);
    ctx.fill();
    ctx.fillStyle = "#a36234";
    ctx.fillRect(-3.5 * s, -11 * s, 3 * s, 12 * s);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(1.2, 1.8 * s);
    roundRect(-4.5 * s, -12 * s, 9 * s, 14 * s, 2 * s);
    ctx.stroke();

    // Layered glossy stylized 3-lobe canopy
    const baseY = -20 * s;
    const lobes = variant < 0.5
      ? [[-9, 3, 10, 8.5], [9, 3, 10, 8.5], [0, -5, 13.5, 11.5]]
      : [[-7, 1, 11, 9], [8, 2, 10, 8], [1, -7, 12.5, 11]];

    // Deep outline silhouette
    ctx.fillStyle = "#168036";
    ctx.beginPath();
    for (const [lx, ly, rx, ry] of lobes) {
      ctx.moveTo(lx * s + rx * s, baseY + ly * s);
      ctx.ellipse(lx * s, baseY + ly * s, rx * s, ry * s, 0, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(1.5, 2.2 * s);
    ctx.stroke();

    // Inner bright emerald fill (hides interior stroke overlap)
    ctx.fillStyle = "#1ea845";
    ctx.beginPath();
    for (const [lx, ly, rx, ry] of lobes) {
      ctx.moveTo(lx * s + (rx - 0.8) * s, baseY + (ly - 0.5) * s);
      ctx.ellipse(lx * s, baseY + (ly - 0.5) * s, (rx - 0.8) * s, (ry - 0.8) * s, 0, 0, Math.PI * 2);
    }
    ctx.fill();

    // Sunlit lime mid-highlight
    ctx.fillStyle = "#52e05c";
    ctx.beginPath();
    ctx.ellipse(-3.5 * s, baseY - 7 * s, 9.5 * s, 7 * s, -0.25, 0, Math.PI * 2);
    ctx.ellipse(-8.5 * s, baseY + 0.5 * s, 5.5 * s, 4 * s, -0.2, 0, Math.PI * 2);
    ctx.fill();

    // Glossy sunlit top rim pop
    ctx.fillStyle = "#bef264";
    ctx.beginPath();
    ctx.ellipse(-5 * s, baseY - 11 * s, 4.8 * s, 2.5 * s, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawCar(lane, item) {
    const p = worldToScreen(item.col + item.w / 2 - 0.5, lane.row);
    const s = tile / 48;
    const style = CAR_STYLES[item.hue % CAR_STYLES.length];
    const dir = lane.dir;
    const w = tile * item.w * 0.84;
    const h = tile * 0.42;
    const bounce = Math.sin(state.time * 18 + item.col * 2.7) * 0.65 * s;

    ctx.save();
    ctx.translate(p.x, p.y - 2 * s);

    // Soft angled ground shadow
    ctx.fillStyle = "rgba(10, 14, 28, 0.42)";
    roundRect(-w * 0.5, 4 * s, w * 1.02, 10 * s, 5 * s);
    ctx.fill();

    // Flip horizontally to align with travel direction
    ctx.scale(dir, 1);
    ctx.translate(0, bounce);

    // Headlight glow cone projecting forward
    const cone = ctx.createLinearGradient(w * 0.48, 0, w * 0.48 + 30 * s, 0);
    cone.addColorStop(0, "rgba(255, 248, 185, 0.42)");
    cone.addColorStop(1, "rgba(255, 248, 185, 0)");
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(w * 0.46, -h * 0.12);
    ctx.lineTo(w * 0.46 + 30 * s, -h * 0.55);
    ctx.lineTo(w * 0.46 + 30 * s, h * 0.65);
    ctx.lineTo(w * 0.46, h * 0.32);
    ctx.closePath();
    ctx.fill();

    // Lower dark chassis/bumper base
    ctx.fillStyle = style.dark;
    roundRect(-w / 2, -h * 0.25, w, h * 0.68, 6 * s);
    ctx.fill();

    // Main vibrant extruded body
    ctx.fillStyle = style.body;
    roundRect(-w / 2, -h * 0.48, w, h * 0.62, 6 * s);
    ctx.fill();

    // Taxi checker stripe or glossy racing accent
    if (style.kind === "taxi") {
      const sq = 4 * s;
      for (let x = -w * 0.36; x < w * 0.34; x += sq * 2) {
        ctx.fillStyle = "#191c2b";
        ctx.fillRect(x, -h * 0.08, sq, sq * 0.75);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + sq, -h * 0.08, sq, sq * 0.75);
      }
    } else {
      ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
      roundRect(-w * 0.44, -h * 0.4, w * 0.88, h * 0.12, 3 * s);
      ctx.fill();
    }

    // Body outline
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(1.5, 2.2 * s);
    roundRect(-w / 2, -h * 0.48, w, h * 0.91, 6 * s);
    ctx.stroke();

    // Upper cabin / roof
    const isVan = style.kind === "van";
    const cabW = isVan ? w * 0.68 : w * 0.52;
    const cabX = isVan ? -w * 0.34 : -w * 0.28;
    const cabH = h * 0.54;
    const cabY = -h * 0.92;
    ctx.fillStyle = style.roof;
    roundRect(cabX, cabY, cabW, cabH, 5 * s);
    ctx.fill();
    ctx.stroke();

    // Tinted glossy cyan-blue windshield & side window
    ctx.fillStyle = "#1e3a5f";
    roundRect(cabX + 3 * s, cabY + 4 * s, cabW - 6 * s, cabH * 0.62, 3 * s);
    ctx.fill();
    ctx.fillStyle = "#7dd3fc";
    roundRect(cabX + cabW * 0.54, cabY + 5 * s, cabW * 0.38, cabH * 0.52, 2 * s);
    ctx.fill();
    // Diagonal white specular shine on windshield
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.beginPath();
    ctx.moveTo(cabX + cabW * 0.62, cabY + 5 * s);
    ctx.lineTo(cabX + cabW * 0.72, cabY + 5 * s);
    ctx.lineTo(cabX + cabW * 0.64, cabY + 5 * s + cabH * 0.52);
    ctx.lineTo(cabX + cabW * 0.56, cabY + 5 * s + cabH * 0.52);
    ctx.closePath();
    ctx.fill();

    // Taxi glowing roof sign
    if (style.kind === "taxi") {
      ctx.fillStyle = "#fff8dc";
      roundRect(-7 * s, cabY - 4.5 * s, 14 * s, 5 * s, 2 * s);
      ctx.fill();
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(1, 1.3 * s);
      ctx.stroke();
    }

    // Glowing front headlight & rear taillight
    ctx.fillStyle = "#fff9c4";
    roundRect(w / 2 - 4.5 * s, -h * 0.24, 4.5 * s, h * 0.32, 2 * s);
    ctx.fill();
    ctx.fillStyle = "#ff2e4c";
    roundRect(-w / 2, -h * 0.24, 4 * s, h * 0.3, 2 * s);
    ctx.fill();

    // Chunky wheels with bright alloy rims
    const wr = 5.6 * s;
    for (const wx of [-w * 0.3, w * 0.3]) {
      ctx.fillStyle = "#141722";
      ctx.beginPath();
      ctx.arc(wx, h * 0.42, wr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#cbd5e1";
      ctx.beginPath();
      ctx.arc(wx, h * 0.42, wr * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function drawLog(lane, item) {
    const p = worldToScreen(item.col + item.w / 2 - 0.5, lane.row);
    const s = tile / 48;
    const w = tile * item.w * 0.86;
    const h = 19 * s;
    const bob = Math.sin(state.time * 4.2 + item.col * 2 + lane.row) * 1.1 * s;
    const dir = lane.dir;

    ctx.save();
    ctx.translate(p.x, p.y - 1 * s + bob);

    // Gentle animated water ripple halo & trailing wake
    ctx.strokeStyle = "rgba(224, 252, 255, 0.52)";
    ctx.lineWidth = Math.max(1.2, 2 * s);
    roundRect(-w / 2 - 3 * s, -h / 2 + 2 * s, w + 6 * s, h + 2 * s, h * 0.55);
    ctx.stroke();
    const wakeX = dir > 0 ? -w / 2 - 10 * s : w / 2 + 2 * s;
    ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    roundRect(wakeX, -3 * s, 8 * s, 2.5 * s, 1.5 * s);
    ctx.fill();
    roundRect(wakeX - dir * 3 * s, 2 * s, 6 * s, 2 * s, 1 * s);
    ctx.fill();

    // Submerged shadow in water
    ctx.fillStyle = "rgba(3, 55, 92, 0.45)";
    roundRect(-w / 2, -h / 2 + 4 * s, w, h, h * 0.48);
    ctx.fill();

    // Warm glossy cedar log body
    const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    grad.addColorStop(0, "#c8864b");
    grad.addColorStop(0.45, "#9e6231");
    grad.addColorStop(1, "#6b3e1b");
    ctx.fillStyle = grad;
    roundRect(-w / 2, -h / 2, w, h, h * 0.48);
    ctx.fill();

    // Cut end-grain highlight oval
    const endX = dir > 0 ? w / 2 - 5 * s : -w / 2 + 5 * s;
    ctx.fillStyle = "#e6b885";
    ctx.beginPath();
    ctx.ellipse(endX, 0, 4.2 * s, h * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#8a5328";
    ctx.lineWidth = Math.max(1, 1.2 * s);
    ctx.beginPath();
    ctx.ellipse(endX, 0, 2 * s, h * 0.16, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Bark grain & sunlit top highlight
    ctx.strokeStyle = "rgba(70, 38, 16, 0.55)";
    ctx.lineWidth = Math.max(1, 1.4 * s);
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 12 * s, -2.5 * s);
    ctx.lineTo(w / 2 - 12 * s, -2.5 * s);
    ctx.moveTo(-w / 2 + 18 * s, 3 * s);
    ctx.lineTo(w / 2 - 16 * s, 3 * s);
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 232, 200, 0.35)";
    roundRect(-w / 2 + 10 * s, -h / 2 + 2.2 * s, w - 20 * s, 3 * s, 2 * s);
    ctx.fill();

    // Bright yellow/cream rope lashing straps for crisp pop against turquoise water
    for (const sx of [-w * 0.28, w * 0.28]) {
      ctx.fillStyle = "#ffd166";
      ctx.fillRect(sx - 2.2 * s, -h / 2 + 0.5 * s, 4.4 * s, h - 1 * s);
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(0.8, 1.1 * s);
      ctx.strokeRect(sx - 2.2 * s, -h / 2 + 0.5 * s, 4.4 * s, h - 1 * s);
    }

    // Outer cartoon-3D outline
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = Math.max(1.3, 1.9 * s);
    roundRect(-w / 2, -h / 2, w, h, h * 0.48);
    ctx.stroke();

    ctx.restore();
  }

  function drawTrain(lane) {
    if (!lane.trainActive) return;
    const s = tile / 48;
    const dir = lane.dir;
    const frontIdx = dir > 0 ? 3 : 0;
    const accent = TRAIN_ACCENTS[Math.abs(lane.row) % TRAIN_ACCENTS.length];
    const carW = tile * 0.96;
    const carH = tile * 0.56;
    const roofH = tile * 0.14;

    // Dramatic headlight beam ahead of the lead subway car
    const leadP = worldToScreen(lane.trainX + frontIdx * 1.05, lane.row);
    ctx.save();
    ctx.translate(leadP.x, leadP.y - 4 * s);
    const beamStart = dir * (carW * 0.48);
    const beamEnd = dir * (carW * 0.48 + 75 * s);
    const beam = ctx.createLinearGradient(beamStart, 0, beamEnd, 0);
    beam.addColorStop(0, "rgba(255, 250, 200, 0.6)");
    beam.addColorStop(1, "rgba(255, 250, 200, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(beamStart, -10 * s);
    ctx.lineTo(beamEnd, -26 * s);
    ctx.lineTo(beamEnd, 22 * s);
    ctx.lineTo(beamStart, 10 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Draw dark couplings between cars first
    for (let i = 0; i < 3; i++) {
      const cp = worldToScreen(lane.trainX + (i + 0.5) * 1.05, lane.row);
      ctx.fillStyle = "#1e2230";
      ctx.fillRect(cp.x - 5 * s, cp.y - carH * 0.72, 10 * s, carH * 0.85);
    }

    // Draw 4 chunky glossy Subway Surfers metro cars
    for (let i = 0; i < 4; i++) {
      const p = worldToScreen(lane.trainX + i * 1.05, lane.row);
      const isFront = i === frontIdx;
      ctx.save();
      ctx.translate(p.x, p.y - 2 * s);

      // Ground shadow
      ctx.fillStyle = "rgba(10, 12, 24, 0.46)";
      roundRect(-carW * 0.48, 4 * s, carW * 0.98, 9 * s, 3 * s);
      ctx.fill();

      // Main metallic subway car body
      const bodyGrad = ctx.createLinearGradient(0, -carH, 0, 4 * s);
      bodyGrad.addColorStop(0, isFront ? "#f8fafc" : "#e2e8f0");
      bodyGrad.addColorStop(0.55, isFront ? "#cbd5e1" : "#b8c4d4");
      bodyGrad.addColorStop(1, "#64748b");
      ctx.fillStyle = bodyGrad;
      roundRect(-carW / 2, -carH, carW, carH + 4 * s, 5 * s);
      ctx.fill();

      // Vibrant electric horizontal transit stripe
      ctx.fillStyle = accent.stripe;
      ctx.fillRect(-carW / 2 + 1, -carH * 0.36, carW - 2, 7 * s);

      // Playful geometric graffiti tag splashes on side panels (deterministic per car!)
      if (!isFront && hash2(lane.row, i + 5) > 0.25) {
        ctx.save();
        roundRect(-carW / 2 + 1, -carH + 1, carW - 2, carH + 2 * s, 4 * s);
        ctx.clip();
        ctx.fillStyle = accent.tag;
        ctx.beginPath();
        ctx.moveTo(-carW * 0.3, -carH * 0.05);
        ctx.lineTo(-carW * 0.08, -carH * 0.44);
        ctx.lineTo(carW * 0.14, -carH * 0.12);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = accent.tag2;
        ctx.beginPath();
        ctx.arc(carW * 0.18, -carH * 0.22, 6 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Glossy metallic roof cap + AC vent pod
      ctx.fillStyle = "#f1f5f9";
      roundRect(-carW / 2 + 1, -carH - roofH * 0.35, carW - 2, roofH, 4 * s);
      ctx.fill();
      ctx.fillStyle = "#94a3b8";
      roundRect(-carW * 0.22, -carH - roofH * 0.2, carW * 0.44, roofH * 0.55, 2 * s);
      ctx.fill();

      // Glossy dark tinted passenger windows with diagonal glare
      const winY = -carH * 0.78;
      const winH = carH * 0.32;
      if (isFront) {
        const cabWinX = dir > 0 ? carW * 0.04 : -carW * 0.4;
        const sideWinX = dir > 0 ? -carW * 0.36 : carW * 0.08;
        ctx.fillStyle = "#0f172a";
        roundRect(cabWinX, winY, carW * 0.36, winH * 1.1, 3 * s);
        ctx.fill();
        roundRect(sideWinX, winY, carW * 0.28, winH, 2.5 * s);
        ctx.fill();
        // Cyan glare on front cab windshield
        ctx.fillStyle = "rgba(125, 211, 252, 0.55)";
        roundRect(cabWinX + 2 * s, winY + 1.5 * s, carW * 0.18, winH * 0.85, 2 * s);
        ctx.fill();
        // Glowing yellow/red destination LED strip
        ctx.fillStyle = "#ffe44d";
        ctx.fillRect(dir > 0 ? carW * 0.14 : -carW * 0.34, -carH + 2 * s, carW * 0.2, 2.6 * s);
        // Bright front headlights
        const hx = dir > 0 ? carW / 2 - 5 * s : -carW / 2;
        ctx.fillStyle = "#fff9c4";
        roundRect(hx, -carH * 0.24, 5 * s, 7 * s, 2 * s);
        ctx.fill();
      } else {
        for (const wx of [-carW * 0.34, 0 - carW * 0.1, carW * 0.14]) {
          ctx.fillStyle = "#1e293b";
          roundRect(wx, winY, carW * 0.2, winH, 2.5 * s);
          ctx.fill();
          ctx.fillStyle = "rgba(186, 230, 253, 0.42)";
          ctx.fillRect(wx + 2 * s, winY + 1.5 * s, carW * 0.06, winH - 3 * s);
        }
      }

      // Bold dark cartoon-3D outline
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = Math.max(1.6, 2.3 * s);
      roundRect(-carW / 2, -carH - roofH * 0.2, carW, carH + roofH * 0.2 + 4 * s, 5 * s);
      ctx.stroke();

      ctx.restore();
    }
  }

  function drawMouse(pos) {
    const p = worldToScreen(pos.col, pos.row);
    const s = tile / 48;
    const hopPx = pos.hop * tile * 0.28;
    const idle = state.mouse.hopT >= 1 ? Math.sin(state.time * 6.5) * 0.035 : 0;
    const stretchY = 1 + pos.hop * 0.16 + idle;
    const squashX = 1 / Math.sqrt(stretchY);
    const tailWag = Math.sin(state.time * 10 + pos.col) * 3.5;

    // Grounded shadow drawn BEFORE vertical hop offset (no double-scaling drift)
    ctx.save();
    ctx.translate(p.x, p.y + 5 * s);
    const shScale = clamp(1 - pos.hop * 0.34, 0.55, 1);
    ctx.fillStyle = `rgba(12, 18, 32, ${(0.34 * shScale).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 12.5 * s * shScale, 5 * s * shScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(p.x, p.y - 6 * s - hopPx);
    ctx.scale((state.mouse.facing < 0 ? -1 : 1) * s * squashX, s * stretchY);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Animated pink curling tail
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    ctx.moveTo(-10, 2);
    ctx.quadraticCurveTo(-20, 6 + tailWag, -16, -2 + tailWag * 0.6);
    ctx.stroke();
    ctx.strokeStyle = "#f9a8d4";
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Back little red/white street sneaker
    ctx.fillStyle = "#ff3b5c";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(-4, 8 - pos.hop * 2, 4.2, 2.8, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rounded cool-gray body with glossy shading & crisp outline
    ctx.fillStyle = "#cbd5e1";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(-1, 0, 11.5, 8.8, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Soft light belly highlight
    ctx.fillStyle = "#f1f5f9";
    ctx.beginPath();
    ctx.ellipse(1, 2.5, 6.8, 4.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Front street sneaker
    ctx.fillStyle = "#ff3b5c";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(5, 8.2 - pos.hop * 3, 4.6, 2.9, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(3.2, 9.2 - pos.hop * 3, 4.2, 1.4);

    // Back ear
    ctx.fillStyle = "#94a3b8";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(10.5, -10.5, 4.6, 5.2, 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.ellipse(10.7, -10.2, 2.4, 2.9, 0.35, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = "#e2e8f0";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(7.5, -2.5, 7.6, 6.4, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Front ear (slightly behind cap)
    ctx.fillStyle = "#cbd5e1";
    ctx.beginPath();
    ctx.ellipse(2.8, -10.5, 4.8, 5.4, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.ellipse(3.1, -10.1, 2.6, 3.1, -0.35, 0, Math.PI * 2);
    ctx.fill();

    // Vibrant cyan & gold street-runner backwards cap
    ctx.fillStyle = "#00b4d8";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(6.8, -6.8, 6.2, Math.PI * 0.95, Math.PI * 1.98);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Cap backwards brim
    ctx.fillStyle = "#ffbe0b";
    ctx.beginPath();
    ctx.ellipse(0.2, -6.8, 4.5, 2.1, -0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Bright expressive eye with white catchlight
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(10.2, -3.4, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(10.8, -4.1, 0.8, 0, Math.PI * 2);
    ctx.fill();

    // Cute bright pink nose & crisp whiskers
    ctx.fillStyle = "#ff4d6d";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(15.2, -1.6, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = "rgba(25, 28, 43, 0.7)";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(13.5, 0.2);
    ctx.lineTo(18.5, -0.8);
    ctx.moveTo(13.2, 1.4);
    ctx.lineTo(18.2, 2.2);
    ctx.stroke();

    ctx.restore();
  }

  function drawCat(pos) {
    const p = worldToScreen(pos.col, pos.row);
    const s = tile / 48;
    const hopPx = pos.hop * tile * 0.24;
    const idle = state.cat.hopT >= 1 ? Math.sin(state.time * 5.2 + 1) * 0.035 : 0;
    const stretchY = 1 + pos.hop * 0.14 + idle;
    const squashX = 1 / Math.sqrt(stretchY);
    const tailSwish = Math.sin(state.time * 8) * 4;
    const facing = state.cat.facing < 0 ? -1 : 1;

    // Grounded shadow drawn BEFORE vertical hop offset
    ctx.save();
    ctx.translate(p.x, p.y + 6 * s);
    const shScale = clamp(1 - pos.hop * 0.3, 0.6, 1);
    ctx.fillStyle = `rgba(12, 18, 32, ${(0.38 * shScale).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, 16 * s * shScale, 6.2 * s * shScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(p.x, p.y - 8 * s - hopPx);
    ctx.scale(facing * s * squashX, s * stretchY);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Energetic curling striped tail
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 7.4;
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.quadraticCurveTo(-24, -8 + tailSwish, -18, -16 + tailSwish * 0.5);
    ctx.stroke();
    ctx.strokeStyle = "#ff8c1a";
    ctx.lineWidth = 3.8;
    ctx.stroke();
    ctx.strokeStyle = "#c2410c";
    ctx.lineWidth = 3.2;
    ctx.setLineDash([3, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Chunky paws
    ctx.fillStyle = "#fff7ed";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(-6, 9 - pos.hop * 2, 4.8, 3.2, 0, 0, Math.PI * 2);
    ctx.ellipse(6, 9.5 - pos.hop * 3, 5, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rich orange tabby body
    ctx.fillStyle = "#ff8c1a";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 14.5, 11, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Soft curved tabby stripes clipped to body
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, 13.4, 9.8, -0.05, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "#c85200";
    for (const sx of [-8, -2, 4]) {
      ctx.beginPath();
      ctx.ellipse(sx, -6, 2.2, 8.5, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#ffedd5";
    ctx.beginPath();
    ctx.ellipse(3, 5, 8.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Glossy red collar + gold badge tag
    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(4, -5);
    ctx.lineTo(10, 4);
    ctx.stroke();
    ctx.fillStyle = "#ffe44d";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(10.5, 3.5, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Pointed triangular ears
    ctx.fillStyle = "#ff8c1a";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(2.5, -10);
    ctx.lineTo(4.5, -19.5);
    ctx.lineTo(9.5, -10.5);
    ctx.closePath();
    ctx.moveTo(10.5, -10);
    ctx.lineTo(15.5, -19.5);
    ctx.lineTo(17.5, -9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#fda4af";
    ctx.beginPath();
    ctx.moveTo(4.4, -11.2);
    ctx.lineTo(5.4, -16);
    ctx.lineTo(8, -11.4);
    ctx.closePath();
    ctx.moveTo(12, -10.8);
    ctx.lineTo(15, -16);
    ctx.lineTo(16, -10.2);
    ctx.closePath();
    ctx.fill();

    // Head
    ctx.fillStyle = "#ff9f2e";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(10, -4.5, 9.2, 8.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Playful navy-blue inspector cap with tiny shiny gold badge
    ctx.fillStyle = "#1d4ed8";
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.arc(9.8, -11.4, 7.6, Math.PI * 0.96, Math.PI * 2.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#3b82f6";
    ctx.beginPath();
    ctx.ellipse(8.2, -15.4, 3.4, 1.5, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.ellipse(15.2, -11.2, 5.2, 1.9, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffe44d";
    ctx.beginPath();
    ctx.arc(11.8, -14.2, 1.9, 0, Math.PI * 2);
    ctx.fill();

    // Cream muzzle
    ctx.fillStyle = "#fff7ed";
    ctx.beginPath();
    ctx.ellipse(13.2, -1.6, 5.4, 3.6, 0, 0, Math.PI * 2);
    ctx.fill();

    // Expressive determined eyes with bright amber-green glow & glint
    for (const ex of [9.8, 15.2]) {
      ctx.fillStyle = "#a3e635";
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(ex, -5.2, 2.2, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#0f172a";
      ctx.beginPath();
      ctx.ellipse(ex + 0.5, -5.2, 1, 1.7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(ex - 0.3, -6, 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    // Mischievous furrowed brow
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(7.4, -7.8);
    ctx.lineTo(11.4, -6.9);
    ctx.moveTo(17.4, -7.8);
    ctx.lineTo(13.6, -6.9);
    ctx.stroke();

    // Pink triangle nose
    ctx.fillStyle = "#fb7185";
    ctx.beginPath();
    ctx.moveTo(11.8, -2.5);
    ctx.lineTo(15.2, -2.5);
    ctx.lineTo(13.5, -0.8);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawStar(x, y, r) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r : r * 0.4;
      const sx = x + Math.cos(ang) * rad;
      const sy = y + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawWorld() {
    ctx.clearRect(0, 0, viewW, viewH);
    const sky = ctx.createLinearGradient(0, 0, 0, viewH);
    sky.addColorStop(0, "#1d9bf0");
    sky.addColorStop(0.4, "#38bdf8");
    sky.addColorStop(1, "#1e6b3a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    if (state.shake) {
      ctx.translate(rand(-state.shake, state.shake), rand(-state.shake, state.shake));
    }

    const minRow = Math.floor(state.cameraRow) - 7;
    const maxRow = Math.floor(state.cameraRow) + VIEW_ROWS + 2;

    // 1. Draw seamless lane strips back-to-front (higher row = farther away)
    for (let row = maxRow; row >= minRow; row--) {
      const lane = state.lanes.get(row) || (row < 0 ? { kind: LANES.GRASS, trees: [] } : null);
      drawLaneStrip(row, lane);
      if (lane && lane.kind === LANES.WATER) {
        for (const item of lane.items) drawLog(lane, item);
      }
    }

    // 2. Collect all 3D-extruded props, vehicles & characters and sort back-to-front
    const drawables = [];
    for (let row = minRow; row <= maxRow; row++) {
      const lane = state.lanes.get(row) || (row < 0 ? { kind: LANES.GRASS, trees: [] } : null);
      if (!lane) continue;
      drawables.push({ row: row + 0.005, kind: "border", side: -1, rowIdx: row, lane });
      drawables.push({ row: row + 0.005, kind: "border", side: 1, rowIdx: row, lane });
      if (lane.kind === LANES.GRASS) {
        for (const col of lane.trees) drawables.push({ row: row - 0.01, kind: "tree", col, rowIdx: row });
      }
      if (lane.kind === LANES.ROAD) {
        for (const item of lane.items) drawables.push({ row: row - 0.02, kind: "car", lane, item });
      }
      if (lane.kind === LANES.RAIL && lane.trainActive) {
        drawables.push({ row: row - 0.03, kind: "train", lane });
      }
    }
    if (state.cat) drawables.push({ row: catDrawPos().row - 0.04, kind: "cat" });
    if (state.mouse) drawables.push({ row: mouseDrawPos().row - 0.05, kind: "mouse" });
    drawables.sort((a, b) => b.row - a.row);

    for (const d of drawables) {
      if (d.kind === "border") drawBorderProp(d.side, d.rowIdx, d.lane);
      else if (d.kind === "tree") drawTree(d.col, d.rowIdx);
      else if (d.kind === "car") drawCar(d.lane, d.item);
      else if (d.kind === "train") drawTrain(d.lane);
      else if (d.kind === "cat") drawCat(catDrawPos());
      else if (d.kind === "mouse") drawMouse(mouseDrawPos());
    }

    // 3. Draw lively dust puffs, water splashes & arcade sparkle particles
    for (const p of state.particles) {
      const alpha = clamp(p.life / (p.maxLife || 0.6), 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.kind === "star") {
        drawStar(p.x, p.y, p.r || 4.5);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r || 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // 4. Warm sunny top-left atmosphere glow & subtle side framing vignette
    const sun = ctx.createRadialGradient(viewW * 0.14, viewH * 0.06, 10, viewW * 0.14, viewH * 0.06, Math.max(viewW, viewH) * 0.6);
    sun.addColorStop(0, "rgba(255, 248, 200, 0.18)");
    sun.addColorStop(0.5, "rgba(255, 238, 170, 0.05)");
    sun.addColorStop(1, "rgba(255, 238, 170, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, viewW, viewH);

    // Subtle pulsing crimson edge vignette when the cat is closing in
    if (state.mode === "play" && state.closeness >= 0.6) {
      const intensity = (state.closeness - 0.6) / 0.4;
      const pulse = 0.55 + 0.45 * Math.sin(state.time * 12);
      const alpha = clamp(intensity * pulse * 0.36, 0, 0.36);
      const vig = ctx.createRadialGradient(
        viewW / 2,
        viewH / 2,
        Math.min(viewW, viewH) * 0.28,
        viewW / 2,
        viewH / 2,
        Math.max(viewW, viewH) * 0.72
      );
      vig.addColorStop(0, "rgba(255, 30, 66, 0)");
      vig.addColorStop(1, `rgba(255, 30, 66, ${alpha.toFixed(2)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    if (state.mode === "title") {
      ctx.fillStyle = "rgba(15, 23, 52, 0.24)";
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
