import "./style.css";

const W = 1280;
const H = 720;
const CX = 640;
const CY = 360;
const DT = 1 / 120;
const MU = 4_500_000;
const CORE_R = 30;
const SHIP_R = 14;
const SAUCER_R = 18;
const TAU = Math.PI * 2;

type Screen = "title" | "howto" | "playing" | "paused" | "gameover";
type RockSize = "large" | "medium" | "small";

interface Ship {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  thrusting: boolean;
}

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  trail: { x: number; y: number }[];
  enemy?: boolean;
}

interface Rock {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: RockSize;
  radius: number;
  spin: number;
  angle: number;
  shape: number[];
}

interface Saucer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  distance: number;
  weaveTimer: number;
  fireTimer: number;
}

class Rng {
  private state: number;
  constructor(seed = 0x51a77e) {
    this.state = seed >>> 0 || 1;
  }
  next() {
    this.state = (1664525 * this.state + 1013904223) >>> 0;
    return this.state / 0x100000000;
  }
  range(min: number, max: number) {
    return min + (max - min) * this.next();
  }
  int(max: number) {
    return Math.floor(this.next() * max);
  }
  pick<T>(items: T[]) {
    return items[this.int(items.length)];
  }
}

class AudioBus {
  muted = false;
  private ctx: AudioContext | null = null;
  private thrust: OscillatorNode | null = null;
  private thrustGain: GainNode | null = null;

  unlock() {
    if (this.ctx) return;
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
    } catch {
      this.ctx = null;
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.muted) this.stopThrust();
  }

  blip(kind: "fire" | "rock" | "death" | "saucer" | "extra") {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    const table = {
      fire: [760, 0.055, "square"],
      rock: [150, 0.16, "sawtooth"],
      death: [80, 0.55, "triangle"],
      saucer: [430, 0.42, "sine"],
      extra: [920, 0.22, "triangle"],
    } as const;
    const [freq, len, type] = table[kind];
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.35), now + len);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(kind === "death" ? 0.16 : 0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + len);
    osc.start(now);
    osc.stop(now + len + 0.02);
  }

  setThrust(on: boolean) {
    if (this.muted || !on) {
      this.stopThrust();
      return;
    }
    this.unlock();
    if (!this.ctx || this.thrust) return;
    const now = this.ctx.currentTime;
    this.thrust = this.ctx.createOscillator();
    this.thrustGain = this.ctx.createGain();
    this.thrust.type = "sawtooth";
    this.thrust.frequency.setValueAtTime(72, now);
    this.thrustGain.gain.setValueAtTime(0.0001, now);
    this.thrustGain.gain.exponentialRampToValueAtTime(0.055, now + 0.04);
    this.thrust.connect(this.thrustGain);
    this.thrustGain.connect(this.ctx.destination);
    this.thrust.start(now);
  }

  stopThrust() {
    if (!this.ctx || !this.thrust || !this.thrustGain) return;
    const now = this.ctx.currentTime;
    this.thrustGain.gain.cancelScheduledValues(now);
    this.thrustGain.gain.setValueAtTime(this.thrustGain.gain.value || 0.001, now);
    this.thrustGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
    this.thrust.stop(now + 0.06);
    this.thrust = null;
    this.thrustGain = null;
  }
}

const radiusBySize: Record<RockSize, number> = { large: 46, medium: 26, small: 14 };
const scoreBySize: Record<RockSize, number> = { large: 20, medium: 50, small: 100 };
const speedBySize: Record<RockSize, [number, number]> = { large: [60, 110], medium: [90, 150], small: [130, 210] };

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { alpha: false })!;
const audio = new AudioBus();

let screen: Screen = "title";
let menuIndex = 0;
let pauseIndex = 0;
let gameOverIndex = 0;
let score = 0;
let lives = 3;
let wave = 0;
let nextExtra = 10000;
let simTime = 0;
let fireCooldown = 0;
let invuln = 0;
let waveBanner = false;
let waveBannerTime = 0;
let pendingWave = 0;
let saucerTimer = 18;
let extraText = 0;
let autoStep = true;
let debug = false;
let lastNow = performance.now();
let accumulator = 0;
let rng = new Rng();

const keys = new Set<string>();
const ship: Ship = { x: 640, y: 560, vx: 0, vy: 0, angle: Math.PI * 1.5, thrusting: false };
let bullets: Bullet[] = [];
let enemyBullets: Bullet[] = [];
let rocks: Rock[] = [];
let saucer: Saucer | null = null;

const titleRocks: Rock[] = [
  makeRock("large", { x: 180, y: 150, vx: 12, vy: 8 }),
  makeRock("medium", { x: 1080, y: 520, vx: -16, vy: -6 }),
  makeRock("small", { x: 980, y: 160, vx: -8, vy: 12 }),
];

function wrap(v: number, max: number) {
  return ((v % max) + max) % max;
}

function clampSpeed(body: { vx: number; vy: number }, max: number) {
  const s = Math.hypot(body.vx, body.vy);
  if (s > max) {
    body.vx = (body.vx / s) * max;
    body.vy = (body.vy / s) * max;
  }
}

function shortest(a: number, b: number, max: number) {
  let d = a - b;
  if (d > max / 2) d -= max;
  if (d < -max / 2) d += max;
  return d;
}

function distWrap(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(shortest(a.x, b.x, W), shortest(a.y, b.y, H));
}

function applyGravity(body: { x: number; y: number; vx: number; vy: number }) {
  const dx = CX - body.x;
  const dy = CY - body.y;
  const d = Math.hypot(dx, dy) || 1;
  const eff = Math.max(d, 90);
  const a = MU / (eff * eff);
  body.vx += (dx / d) * a * DT;
  body.vy += (dy / d) * a * DT;
}

function randShape(size: RockSize) {
  const points = size === "large" ? 13 : size === "medium" ? 11 : 9;
  const out: number[] = [];
  for (let i = 0; i < points; i++) out.push(0.72 + rng.next() * 0.5);
  return out;
}

function makeRock(size: RockSize, state: Partial<Rock> = {}): Rock {
  return {
    x: state.x ?? 0,
    y: state.y ?? 0,
    vx: state.vx ?? 0,
    vy: state.vy ?? 0,
    size,
    radius: radiusBySize[size],
    spin: state.spin ?? rng.range(-1.2, 1.2),
    angle: state.angle ?? rng.range(0, TAU),
    shape: state.shape ?? randShape(size),
  };
}

function resetShip(withInvuln: boolean) {
  ship.x = 640;
  ship.y = 560;
  ship.vx = 0;
  ship.vy = 0;
  ship.angle = Math.PI * 1.5;
  ship.thrusting = false;
  invuln = withInvuln ? 2.5 : 0;
}

function resetAll(seed = 0x51a77e) {
  rng = new Rng(seed);
  screen = "title";
  menuIndex = 0;
  pauseIndex = 0;
  gameOverIndex = 0;
  score = 0;
  lives = 3;
  wave = 0;
  nextExtra = 10000;
  simTime = 0;
  fireCooldown = 0;
  waveBanner = false;
  waveBannerTime = 0;
  pendingWave = 0;
  saucerTimer = 18;
  extraText = 0;
  bullets = [];
  enemyBullets = [];
  rocks = [];
  saucer = null;
  keys.clear();
  resetShip(false);
}

function startGame() {
  screen = "playing";
  score = 0;
  lives = 3;
  wave = 0;
  nextExtra = 10000;
  simTime = 0;
  bullets = [];
  enemyBullets = [];
  rocks = [];
  saucer = null;
  saucerTimer = 18;
  fireCooldown = 0;
  resetShip(false);
  beginWave(1, false);
}

function beginWave(n: number, banner: boolean) {
  pendingWave = n;
  if (banner) {
    waveBanner = true;
    waveBannerTime = 1.5;
  } else {
    spawnWave(n);
  }
}

function spawnWave(n: number) {
  wave = n;
  waveBanner = false;
  waveBannerTime = 0;
  rocks = [];
  const count = 3 + n;
  const scale = 1 + Math.min(0.4, 0.04 * (n - 1));
  for (let i = 0; i < count; i++) rocks.push(spawnRock("large", scale));
}

function spawnRock(size: RockSize, scale = 1) {
  let x = 0;
  let y = 0;
  for (let i = 0; i < 500; i++) {
    x = rng.range(0, W);
    y = rng.range(0, H);
    if (Math.hypot(x - ship.x, y - ship.y) >= 300 && Math.hypot(x - CX, y - CY) >= 200) break;
  }
  const [min, max] = speedBySize[size];
  const sp = rng.range(min, max) * scale;
  const a = rng.range(0, TAU);
  return makeRock(size, { x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp });
}

function recycleRock(r: Rock) {
  const edge = rng.int(4);
  const margin = r.radius + 4;
  if (edge === 0) {
    r.x = -margin;
    r.y = rng.range(0, H);
  } else if (edge === 1) {
    r.x = W + margin;
    r.y = rng.range(0, H);
  } else if (edge === 2) {
    r.x = rng.range(0, W);
    r.y = -margin;
  } else {
    r.x = rng.range(0, W);
    r.y = H + margin;
  }
  const tx = rng.range(W * 0.25, W * 0.75);
  const ty = rng.range(H * 0.25, H * 0.75);
  const a = Math.atan2(ty - r.y, tx - r.x);
  const [min, max] = speedBySize[r.size];
  const sp = rng.range(min, max);
  r.vx = Math.cos(a) * sp;
  r.vy = Math.sin(a) * sp;
  r.x = wrap(r.x, W);
  r.y = wrap(r.y, H);
}

function fireShip() {
  if (screen !== "playing" || bullets.length >= 4 || fireCooldown > 0) return;
  const nx = Math.cos(ship.angle);
  const ny = Math.sin(ship.angle);
  bullets.push({
    x: wrap(ship.x + nx * 22, W),
    y: wrap(ship.y + ny * 22, H),
    vx: ship.vx + nx * 520,
    vy: ship.vy + ny * 520,
    life: 1.5,
    trail: [],
  });
  fireCooldown = 22;
  audio.blip("fire");
}

function spawnSaucer() {
  if (saucer) return;
  const left = rng.next() < 0.5;
  const y = rng.range(70, H - 70);
  saucer = {
    x: left ? 0 : W,
    y,
    vx: left ? 140 : -140,
    vy: rng.pick([-70, 70]),
    age: 0,
    distance: 0,
    weaveTimer: 1,
    fireTimer: 0.7,
  };
  audio.blip("saucer");
}

function fireSaucer() {
  if (!saucer) return;
  const aim = Math.atan2(ship.y - saucer.y, ship.x - saucer.x) + rng.range(-10, 10) * Math.PI / 180;
  enemyBullets.push({
    x: saucer.x,
    y: saucer.y,
    vx: saucer.vx + Math.cos(aim) * 300,
    vy: saucer.vy + Math.sin(aim) * 300,
    life: 1.4,
    trail: [],
    enemy: true,
  });
}

function destroyShip() {
  if (invuln > 0 || screen !== "playing") return;
  lives -= 1;
  bullets = [];
  enemyBullets = [];
  audio.blip("death");
  if (lives <= 0) {
    lives = 0;
    screen = "gameover";
    gameOverIndex = 0;
    audio.stopThrust();
  } else {
    resetShip(true);
  }
}

function addScore(n: number) {
  score += n;
  while (score >= nextExtra) {
    lives += 1;
    nextExtra += 10000;
    extraText = 1.8;
    audio.blip("extra");
  }
}

function splitRock(r: Rock, b: Bullet) {
  addScore(scoreBySize[r.size]);
  audio.blip("rock");
  const next: RockSize | null = r.size === "large" ? "medium" : r.size === "medium" ? "small" : null;
  if (!next) return [];
  const sp = Math.hypot(b.vx, b.vy) || 1;
  const px = -b.vy / sp;
  const py = b.vx / sp;
  return [-1, 1].map((side) =>
    makeRock(next, {
      x: r.x,
      y: r.y,
      vx: r.vx + px * 90 * side,
      vy: r.vy + py * 90 * side,
    }),
  );
}

function stepOne() {
  if (screen !== "playing") return;
  simTime += DT;
  if (fireCooldown > 0) fireCooldown -= 1;
  if (invuln > 0) invuln = Math.max(0, invuln - DT);
  if (extraText > 0) extraText = Math.max(0, extraText - DT);

  if (waveBanner) {
    waveBannerTime -= DT;
    if (waveBannerTime <= 0) spawnWave(pendingWave);
  }

  const left = keys.has("ArrowLeft") || keys.has("KeyA");
  const right = keys.has("ArrowRight") || keys.has("KeyD");
  const thrust = keys.has("ArrowUp") || keys.has("KeyW");
  if (left) ship.angle -= (300 * Math.PI / 180) * DT;
  if (right) ship.angle += (300 * Math.PI / 180) * DT;
  ship.angle = ((ship.angle % TAU) + TAU) % TAU;
  ship.thrusting = thrust;
  audio.setThrust(thrust && screen === "playing");
  if (thrust) {
    ship.vx += Math.cos(ship.angle) * 480 * DT;
    ship.vy += Math.sin(ship.angle) * 480 * DT;
  }
  const drag = Math.pow(0.5, DT / 3);
  ship.vx *= drag;
  ship.vy *= drag;
  clampSpeed(ship, 680);
  ship.x = wrap(ship.x + ship.vx * DT, W);
  ship.y = wrap(ship.y + ship.vy * DT, H);
  resolveShipStar();

  for (const b of [...bullets, ...enemyBullets]) {
    b.trail.push({ x: b.x, y: b.y });
    if (b.trail.length > 18) b.trail.shift();
    applyGravity(b);
    b.x = wrap(b.x + b.vx * DT, W);
    b.y = wrap(b.y + b.vy * DT, H);
    b.life -= DT;
  }

  bullets = bullets.filter((b) => b.life > 0 && Math.hypot(b.x - CX, b.y - CY) > CORE_R + 3);
  enemyBullets = enemyBullets.filter((b) => b.life > 0 && Math.hypot(b.x - CX, b.y - CY) > CORE_R + 3);

  for (const r of rocks) {
    applyGravity(r);
    r.x = wrap(r.x + r.vx * DT, W);
    r.y = wrap(r.y + r.vy * DT, H);
    r.angle += r.spin * DT;
    if (Math.hypot(r.x - CX, r.y - CY) <= CORE_R + r.radius) recycleRock(r);
  }

  updateSaucer();
  collide();
  if (!waveBanner && rocks.length === 0 && screen === "playing") beginWave(wave + 1, true);
}

function resolveShipStar() {
  const dx = ship.x - CX;
  const dy = ship.y - CY;
  const d = Math.hypot(dx, dy);
  const minD = CORE_R + SHIP_R;
  if (d >= minD) return;
  const nx = d ? dx / d : 0;
  const ny = d ? dy / d : 1;
  ship.x = CX + nx * minD;
  ship.y = CY + ny * minD;
  const inward = ship.vx * nx + ship.vy * ny;
  if (inward < 0) {
    ship.vx -= inward * nx;
    ship.vy -= inward * ny;
  }
}

function updateSaucer() {
  if (!saucer) {
    saucerTimer -= DT;
    if (saucerTimer <= 0 && lives > 0) spawnSaucer();
    return;
  }
  saucer.age += DT;
  saucer.weaveTimer -= DT;
  saucer.fireTimer -= DT;
  if (saucer.weaveTimer <= 0) {
    saucer.vy = rng.pick([-85, -55, 55, 85]);
    saucer.weaveTimer = rng.range(0.7, 1.25);
  }
  const dx = saucer.x - CX;
  const dy = saucer.y - CY;
  const d = Math.hypot(dx, dy);
  if (d < 120) saucer.vy += (dy >= 0 ? 1 : -1) * 220 * DT;
  saucer.x = wrap(saucer.x + saucer.vx * DT, W);
  saucer.y = wrap(saucer.y + saucer.vy * DT, H);
  saucer.distance += Math.abs(saucer.vx) * DT;
  if (d < CORE_R + SAUCER_R + 8) saucer.y = CY + Math.sign(dy || 1) * (CORE_R + SAUCER_R + 8);
  if (saucer.fireTimer <= 0) {
    fireSaucer();
    saucer.fireTimer = 1.6;
  }
  if (saucer.age > 12 || saucer.distance > W * 1.5) {
    saucer = null;
    saucerTimer = rng.range(25, 35);
  }
}

function collide() {
  const newRocks: Rock[] = [];
  const deadRocks = new Set<Rock>();
  const deadBullets = new Set<Bullet>();
  for (const b of bullets) {
    for (const r of rocks) {
      if (deadRocks.has(r) || distWrap(b, r) > r.radius + 3) continue;
      deadRocks.add(r);
      deadBullets.add(b);
      newRocks.push(...splitRock(r, b));
      break;
    }
    if (saucer && distWrap(b, saucer) <= SAUCER_R + 3) {
      deadBullets.add(b);
      saucer = null;
      saucerTimer = rng.range(25, 35);
      addScore(200);
      audio.blip("rock");
    }
  }
  rocks = rocks.filter((r) => !deadRocks.has(r)).concat(newRocks);
  bullets = bullets.filter((b) => !deadBullets.has(b));

  if (invuln <= 0) {
    for (const r of rocks) if (distWrap(ship, r) <= SHIP_R + r.radius) return destroyShip();
    if (saucer && distWrap(ship, saucer) <= SHIP_R + SAUCER_R) return destroyShip();
    for (const b of enemyBullets) if (distWrap(ship, b) <= SHIP_R + 3) return destroyShip();
  }
}

function stepTicks(ticks: number) {
  if (!Number.isInteger(ticks) || ticks < 0) throw new Error("step(ticks) requires a non-negative integer");
  autoStep = false;
  for (let i = 0; i < ticks; i++) stepOne();
}

function keyDown(code: string) {
  audio.unlock();
  if (keys.has(code)) return;
  keys.add(code);
  if (code === "Backquote") debug = !debug;
  if (code === "KeyM") audio.toggle();
  if (screen === "title") {
    if (isUp(code)) menuIndex = (menuIndex + 1) % 2;
    else if (isDown(code)) menuIndex = (menuIndex + 1) % 2;
    else if (isConfirm(code)) menuIndex === 0 ? startGame() : (screen = "howto");
  } else if (screen === "howto") {
    if (code === "Escape" || isConfirm(code)) screen = "title";
  } else if (screen === "playing") {
    if (code === "Space") fireShip();
    if (code === "Escape" || code === "KeyP") {
      screen = "paused";
      pauseIndex = 0;
      audio.stopThrust();
    }
  } else if (screen === "paused") {
    if (isUp(code)) pauseIndex = (pauseIndex + 2) % 3;
    else if (isDown(code)) pauseIndex = (pauseIndex + 1) % 3;
    else if (code === "Escape") screen = "playing";
    else if (isConfirm(code)) {
      if (pauseIndex === 0) screen = "playing";
      if (pauseIndex === 1) startGame();
      if (pauseIndex === 2) {
        screen = "title";
        audio.stopThrust();
      }
    }
  } else if (screen === "gameover") {
    if (isUp(code) || isDown(code)) gameOverIndex = (gameOverIndex + 1) % 2;
    else if (code === "Escape") screen = "title";
    else if (isConfirm(code)) gameOverIndex === 0 ? startGame() : (screen = "title");
  }
}

function keyUp(code: string) {
  keys.delete(code);
  if (!keys.has("ArrowUp") && !keys.has("KeyW")) audio.stopThrust();
}

function isUp(code: string) {
  return code === "ArrowUp" || code === "KeyW";
}
function isDown(code: string) {
  return code === "ArrowDown" || code === "KeyS";
}
function isConfirm(code: string) {
  return code === "Enter" || code === "Space";
}

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  keyDown(e.code);
});
window.addEventListener("keyup", (e) => keyUp(e.code));

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(innerHeight * dpr));
}
window.addEventListener("resize", resize);
resize();

function render() {
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, innerWidth, innerHeight);
  const scale = Math.min(innerWidth / W, innerHeight / H);
  const ox = (innerWidth - W * scale) / 2;
  const oy = (innerHeight - H * scale) / 2;
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  drawField();
  if (screen === "title") drawTitle();
  if (screen === "howto") drawHowto();
  if (screen === "playing" || screen === "paused" || screen === "gameover") drawGame();
  if (screen === "paused") drawPause();
  if (screen === "gameover") drawGameOver();
  if (debug) drawDebug();
  ctx.restore();
}

function drawField() {
  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.globalAlpha = 0.34;
  ctx.strokeStyle = "#132033";
  ctx.lineWidth = 1;
  for (let x = 80; x < W; x += 80) line(x, 0, x, H);
  for (let y = 80; y < H; y += 80) line(0, y, W, y);
  ctx.restore();
  drawStar();
}

function drawStar() {
  const g = ctx.createRadialGradient(CX, CY, 10, CX, CY, 125);
  g.addColorStop(0, "rgba(255,210,122,0.95)");
  g.addColorStop(0.28, "rgba(255,123,61,0.35)");
  g.addColorStop(1, "rgba(255,123,61,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(CX, CY, 125, 0, TAU);
  ctx.fill();
  glow("#ffd27a", 18);
  ctx.fillStyle = "#ffd27a";
  ctx.beginPath();
  ctx.arc(CX, CY, CORE_R, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "#ff7b3d";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function drawGame() {
  for (const r of rocks) drawWrapped(r, r.radius + 4, () => drawRock(r, screen === "paused" ? 0.45 : 1));
  for (const b of bullets) drawBullet(b, "#f2f5f7");
  for (const b of enemyBullets) drawBullet(b, "#ff5c8a");
  if (saucer) drawWrapped(saucer, 40, () => drawSaucer(saucer!, screen === "paused" ? 0.5 : 1));
  const showShip = invuln <= 0 || Math.floor(simTime * 12) % 2 === 0 || screen !== "playing";
  if (lives > 0 && showShip) drawWrapped(ship, 34, () => drawShip(ship, 1));
  drawHud();
  if (waveBanner) centerText(`WAVE ${pendingWave}`, 58, 360, "#e6edf3");
  if (extraText > 0) centerText("EXTRA SHIP", 24, 420, "#ffd166");
}

function drawTitle() {
  for (const r of titleRocks) {
    r.x = wrap(r.x + r.vx * 0.004, W);
    r.y = wrap(r.y + r.vy * 0.004, H);
    r.angle += r.spin * 0.004;
    drawWrapped(r, r.radius + 4, () => drawRock(r, 0.22));
  }
  drawWrapped({ ...ship, x: 640, y: 548, angle: Math.PI * 1.5 }, 34, () => drawShip({ ...ship, x: 640, y: 548, angle: Math.PI * 1.5, thrusting: false }, 0.35));
  centerText("SHATTER", 96, 190, "#e6edf3", 20);
  centerText("GRAVITY WELL SHOOTER", 24, 250, "#8a94a6");
  drawMenu(["PLAY", "HOW TO PLAY"], menuIndex, 430);
  centerText("M MUTE   ` DEBUG", 18, 654, "#4a5567");
}

function drawHowto() {
  centerText("HOW TO PLAY", 52, 122, "#e6edf3");
  const lines = [
    "TURN WITH LEFT/RIGHT OR A/D",
    "THRUST WITH UP OR W; MOMENTUM CARRIES YOU",
    "SPACE FIRES ROUND SHOTS THAT BEND AROUND THE STAR",
    "LARGE ROCKS SPLIT TO MEDIUM, MEDIUM TO SMALL",
    "CLEAR EVERY FRAGMENT TO START THE NEXT WAVE",
    "AVOID ROCKS, SAUCER FIRE, AND THE HUNTING SAUCER",
    "ESC RETURNS",
  ];
  textBlock(lines, 238, 24);
}

function drawPause() {
  veil();
  centerText("PAUSED", 58, 190, "#e6edf3");
  drawMenu(["RESUME", "RESTART", "QUIT TO MENU"], pauseIndex, 280);
}

function drawGameOver() {
  veil();
  centerText("GAME OVER", 68, 170, "#e6edf3");
  centerText(`FINAL SCORE ${score.toString().padStart(6, "0")}`, 28, 246, "#8a94a6");
  centerText(`WAVE REACHED ${wave}`, 28, 288, "#8a94a6");
  drawMenu(["PLAY AGAIN", "MENU"], gameOverIndex, 374);
}

function drawHud() {
  ctx.font = "44px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = "#e6edf3";
  ctx.fillText(score.toString().padStart(6, "0"), 40, 66);
  for (let i = 0; i < Math.max(0, lives - 1); i++) {
    ctx.save();
    ctx.translate(54 + i * 32, 104);
    ctx.scale(0.55, 0.55);
    drawShip({ x: 0, y: 0, vx: 0, vy: 0, angle: Math.PI * 1.5, thrusting: false }, 0.9);
    ctx.restore();
  }
  ctx.font = "20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = "#8a94a6";
  ctx.fillText(`WAVE ${wave || pendingWave || 1}`, 1100, 48);
  ctx.fillText(audio.muted ? "MUTE" : "SOUND", 1100, 78);
}

function drawDebug() {
  const s = snapshot();
  ctx.save();
  ctx.fillStyle = "rgba(6,9,16,0.82)";
  ctx.fillRect(18, 130, 390, 230);
  ctx.strokeStyle = "#4a5567";
  ctx.strokeRect(18, 130, 390, 230);
  ctx.font = "15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.fillStyle = "#e6edf3";
  const rows = [
    `screen ${s.screen} score ${s.score} lives ${s.lives} wave ${s.wave}`,
    `ship ${s.ship.x.toFixed(1)},${s.ship.y.toFixed(1)} angle ${s.ship.angle.toFixed(2)}`,
    `vel ${s.ship.vx.toFixed(1)},${s.ship.vy.toFixed(1)} speed ${s.ship.speed.toFixed(1)}`,
    `bullets ${s.bullets.length} rocks ${s.rocks.length} enemy ${s.enemyBullets.length}`,
    `saucer ${s.saucer ? `${s.saucer.x.toFixed(1)},${s.saucer.y.toFixed(1)}` : "none"}`,
    `invuln ${s.invuln.toFixed(2)} sim ${s.simTime.toFixed(2)}`,
  ];
  rows.forEach((row, i) => ctx.fillText(row, 34, 160 + i * 30));
  ctx.restore();
}

function drawMenu(items: string[], selected: number, y: number) {
  ctx.font = "32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  for (let i = 0; i < items.length; i++) {
    ctx.fillStyle = i === selected ? "#6cf0ff" : "#e6edf3";
    ctx.shadowColor = i === selected ? "#6cf0ff" : "transparent";
    ctx.shadowBlur = i === selected ? 16 : 0;
    ctx.fillText(`${i === selected ? "> " : "  "}${items[i]}${i === selected ? " <" : "  "}`, W / 2, y + i * 54);
  }
  ctx.shadowBlur = 0;
  ctx.textAlign = "left";
}

function textBlock(lines: string[], y: number, size: number) {
  ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  lines.forEach((lineText, i) => {
    ctx.fillStyle = i === lines.length - 1 ? "#4a5567" : "#8a94a6";
    ctx.fillText(lineText, W / 2, y + i * 42);
  });
  ctx.textAlign = "left";
}

function centerText(t: string, size: number, y: number, color: string, blur = 12) {
  ctx.save();
  ctx.font = `${size}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.fillStyle = color;
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
  ctx.fillText(t, W / 2, y);
  ctx.restore();
}

function veil() {
  ctx.fillStyle = "rgba(6,9,16,0.68)";
  ctx.fillRect(0, 0, W, H);
}

function drawShip(s: Ship, alpha: number) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(s.x, s.y);
  ctx.rotate(s.angle);
  if (s.thrusting) {
    ctx.fillStyle = "#ffd166";
    ctx.shadowColor = "#ffd166";
    ctx.shadowBlur = 18;
    ctx.beginPath();
    const flicker = 18 + Math.sin(simTime * 70) * 6;
    ctx.moveTo(-17, -7);
    ctx.lineTo(-17 - flicker, 0);
    ctx.lineTo(-17, 7);
    ctx.closePath();
    ctx.fill();
  }
  glow("#6cf0ff", 14);
  ctx.strokeStyle = "#6cf0ff";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(18, 0);
  ctx.lineTo(-16, -13);
  ctx.lineTo(-9, 0);
  ctx.lineTo(-16, 13);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
  ctx.shadowBlur = 0;
}

function drawSaucer(s: Saucer, alpha: number) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(s.x, s.y);
  glow("#ff5c8a", 18);
  ctx.strokeStyle = "#ff5c8a";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(0, 0, 28, 9, 0, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, -6, 13, 8, 0, Math.PI, TAU);
  ctx.stroke();
  ctx.restore();
  ctx.shadowBlur = 0;
}

function drawRock(r: Rock, alpha: number) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(r.x, r.y);
  ctx.rotate(r.angle);
  glow("#9aa7bd", 10);
  ctx.strokeStyle = "#9aa7bd";
  ctx.lineWidth = r.size === "small" ? 2 : 3;
  ctx.beginPath();
  for (let i = 0; i < r.shape.length; i++) {
    const a = (i / r.shape.length) * TAU;
    const rr = r.radius * r.shape[i];
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
  ctx.shadowBlur = 0;
}

function drawBullet(b: Bullet, color: string) {
  const pts = b.trail.concat({ x: b.x, y: b.y });
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const c = pts[i];
    if (Math.abs(a.x - c.x) > W / 2 || Math.abs(a.y - c.y) > H / 2) continue;
    ctx.strokeStyle = color;
    ctx.globalAlpha = (i / pts.length) * 0.58;
    ctx.lineWidth = 1 + (i / pts.length) * 5;
    ctx.lineCap = "round";
    line(a.x, a.y, c.x, c.y);
  }
  ctx.globalAlpha = 1;
  drawWrapped(b, 8, () => {
    glow(color, 14);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 3, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
  });
}

function drawWrapped<T extends { x: number; y: number }>(body: T, margin: number, fn: () => void) {
  const shifts = [{ x: 0, y: 0 }];
  if (body.x < margin) shifts.push({ x: W, y: 0 });
  if (body.x > W - margin) shifts.push({ x: -W, y: 0 });
  if (body.y < margin) shifts.push({ x: 0, y: H });
  if (body.y > H - margin) shifts.push({ x: 0, y: -H });
  const baseX = body.x;
  const baseY = body.y;
  for (const s of shifts) {
    body.x = baseX + s.x;
    body.y = baseY + s.y;
    fn();
  }
  body.x = baseX;
  body.y = baseY;
}

function glow(color: string, blur: number) {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function line(x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function snapshot() {
  const menu = screen === "paused" ? pauseIndex : screen === "gameover" ? gameOverIndex : menuIndex;
  return {
    version: 1,
    screen,
    menuIndex: menu,
    score,
    lives,
    wave,
    waveBanner,
    muted: audio.muted,
    invuln,
    ship: { ...ship, speed: Math.hypot(ship.vx, ship.vy), thrusting: ship.thrusting },
    bullets: bullets.map(({ x, y, vx, vy, life }) => ({ x, y, vx, vy, life })),
    rocks: rocks.map(({ x, y, vx, vy, size, radius }) => ({ x, y, vx, vy, size, radius })),
    saucer: saucer ? { x: saucer.x, y: saucer.y, vx: saucer.vx, vy: saucer.vy } : null,
    enemyBullets: enemyBullets.map(({ x, y, vx, vy, life }) => ({ x, y, vx, vy, life })),
    simTime,
  };
}

declare global {
  interface Window {
    __shatter: {
      version: number;
      reset: (options?: { seed?: number }) => void;
      step: (ticks: number) => void;
      setAutoStep: (enabled: boolean) => void;
      snapshot: typeof snapshot;
      startGame: typeof startGame;
      setScore: (n: number) => void;
      setLives: (n: number) => void;
      setInvuln: (seconds: number) => void;
      setShip: (state: Partial<Ship>) => void;
      clearRocks: () => void;
      addRock: (size: RockSize, state?: Partial<Rock>) => number;
      addBullet: (state?: Partial<Bullet>) => number;
      spawnSaucer: typeof spawnSaucer;
      setSaucer: (state: Partial<Saucer>) => void;
      removeSaucer: () => void;
      keyDown: typeof keyDown;
      keyUp: typeof keyUp;
      press: (code: string) => void;
    };
  }
}

window.__shatter = {
  version: 1,
  reset(options) {
    resetAll(options?.seed);
    autoStep = false;
  },
  step: stepTicks,
  setAutoStep(enabled) {
    autoStep = enabled;
  },
  snapshot,
  startGame,
  setScore(n) {
    score = Math.max(0, Math.floor(n));
    while (nextExtra <= score) nextExtra += 10000;
  },
  setLives(n) {
    lives = Math.max(0, Math.floor(n));
  },
  setInvuln(seconds) {
    invuln = Math.max(0, seconds);
  },
  setShip(state) {
    Object.assign(ship, state);
    ship.x = wrap(ship.x, W);
    ship.y = wrap(ship.y, H);
  },
  clearRocks() {
    rocks = [];
  },
  addRock(size, state = {}) {
    rocks.push(makeRock(size, state));
    return rocks.length - 1;
  },
  addBullet(state = {}) {
    bullets.push({
      x: state.x ?? ship.x,
      y: state.y ?? ship.y,
      vx: state.vx ?? 0,
      vy: state.vy ?? 0,
      life: state.life ?? 1.5,
      trail: [],
    });
    return bullets.length - 1;
  },
  spawnSaucer,
  setSaucer(state) {
    if (saucer) Object.assign(saucer, state);
  },
  removeSaucer() {
    saucer = null;
  },
  keyDown,
  keyUp,
  press(code) {
    keyDown(code);
    keyUp(code);
  },
};

function frame(now: number) {
  const elapsed = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  if (autoStep) {
    accumulator += elapsed;
    while (accumulator >= DT) {
      stepOne();
      accumulator -= DT;
    }
  }
  render();
  requestAnimationFrame(frame);
}

resetAll();
requestAnimationFrame(frame);
