// main.js — the hand on the glass, and the little that is drawn.

import { AudioEngine } from './audio.js';
import { LINES } from './lines.js';
import { LANDMARKS } from './world.js';
import { Game, PHASE } from './game.js';

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const startBtn = document.getElementById('start');
const audio = new AudioEngine();
let game = null;
let booted = false;
let loading = false;
let ended = false;
let flash = 0;
const stick = { active: false, id: null, ox: 0, oy: 0, dx: 0, dy: 0 };
const turners = new Map();   // two fingers, for turning
let turnDx = 0;
const press = { id: null, t: 0, holding: false };

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  canvas.style.width = window.innerWidth + 'px';
  canvas.style.height = window.innerHeight + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

async function boot() {
  if (loading || booted) return;
  loading = true;
  startBtn.style.display = 'none';
  await audio.init();
  await audio.loadVoices(LINES);
  audio.startAmbience(LANDMARKS);
  game = new Game(audio, {
    onPhase: (p) => { if (p === PHASE.WIN || p === PHASE.DEAD || p === PHASE.DAWN) ended = true; },
  });
  game.start();
  booted = true;
  window.__game = game;
  window.__audio = audio;
  try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {}); } catch (e) {}
}

startBtn.addEventListener('click', boot);

// ---------- touch ----------
const halfW = () => window.innerWidth / 2;

function onStart(e) {
  if (!booted) return;
  if (e.touches.length >= 2) {
    // two fingers: turn on the spot, the old way, for whoever wants it
    stick.active = false; stick.id = null;
    turners.clear();
    for (const t of e.touches) turners.set(t.identifier, t.clientX);
    turnDx = 0;
    game.setMove(0, 0, 0);
    e.preventDefault();
    return;
  }
  for (const t of e.changedTouches) {
    const x = t.clientX, y = t.clientY;
    if (x < halfW()) {
      if (!stick.active) {
        stick.active = true; stick.id = t.identifier;
        stick.ox = x; stick.oy = y; stick.dx = 0; stick.dy = 0;
      }
    } else {
      press.id = t.identifier; press.t = performance.now(); press.holding = false;
    }
  }
  e.preventDefault();
}

function onMove(e) {
  if (!booted) return;
  if (e.touches.length >= 2) {
    // average horizontal drift of the two fingers turns him
    let sum = 0, n = 0;
    for (const t of e.touches) {
      const prev = turners.get(t.identifier);
      if (prev != null) { sum += (t.clientX - prev); n++; }
      turners.set(t.identifier, t.clientX);
    }
    if (n) {
      turnDx += sum / n;
      const turn = Math.max(-1, Math.min(1, turnDx / 55));
      game.setMove(0, 0, turn);
    }
    e.preventDefault();
    return;
  }
  for (const t of e.changedTouches) {
    if (stick.active && t.identifier === stick.id) {
      stick.dx = t.clientX - stick.ox;
      stick.dy = t.clientY - stick.oy;
      const max = 70;
      const fwd = Math.max(-1, Math.min(1, -stick.dy / max));
      const side = Math.max(-1, Math.min(1, stick.dx / max));
      game.setMove(Math.abs(fwd) < 0.12 ? 0 : fwd, Math.abs(side) < 0.15 ? 0 : side, 0);
    }
  }
  e.preventDefault();
}

function pressEnd() {
  if (press.id === null) return;
  const held = performance.now() - press.t;
  if (press.holding || held > 180) game.setGuard(false);
  else game.tap();
  press.id = null; press.holding = false;
}

function onEnd(e) {
  if (!booted) return;
  for (const t of e.changedTouches) {
    turners.delete(t.identifier);
    if (stick.active && t.identifier === stick.id) {
      stick.active = false; stick.id = null;
      game.setMove(0, 0, 0);
    }
    if (press.id === t.identifier) pressEnd();
  }
  if (!turners.size) { turnDx = 0; if (!stick.active) game.setMove(0, 0, 0); }
  e.preventDefault();
}

setInterval(() => {
  if (!booted) return;
  if (press.id !== null && !press.holding && performance.now() - press.t > 180) {
    press.holding = true;
    game.setGuard(true);
  }
}, 40);

canvas.addEventListener('touchstart', onStart, { passive: false });
canvas.addEventListener('touchmove', onMove, { passive: false });
canvas.addEventListener('touchend', onEnd, { passive: false });
canvas.addEventListener('touchcancel', onEnd, { passive: false });

// ---------- keyboard ----------
const keys = {};
window.addEventListener('keydown', (e) => {
  keys[e.key] = true;
  if (!booted) { if (e.key === 'Enter' || e.key === ' ') { boot(); e.preventDefault(); } return; }
  if (e.key === ' ') { game.tap(); e.preventDefault(); }
  if (e.key === 'Shift') game.setGuard(true);
  if (e.key === 'h') game.repeatInstruction();
  if (e.key === 'r' && ended) restart();
});
window.addEventListener('keyup', (e) => {
  keys[e.key] = false;
  if (e.key === 'Shift' && game) game.setGuard(false);
});

function keyMove() {
  if (!booted) return;
  const fwd = ((keys['ArrowUp'] || keys['w']) ? 1 : 0) - ((keys['ArrowDown'] || keys['s']) ? 1 : 0);
  const turn = ((keys['ArrowRight'] || keys['d']) ? 1 : 0) - ((keys['ArrowLeft'] || keys['a']) ? 1 : 0);
  const side = ((keys['e']) ? 1 : 0) - ((keys['q']) ? 1 : 0);
  const scale = keys['Shift'] && fwd > 0 ? 0.42 : 1;
  if (!stick.active && !turners.size) game.setMove(fwd * scale, side, turn);
}

canvas.addEventListener('click', () => { if (ended) restart(); });
function restart() {
  ended = false;
  game.reset();
  game.start();
}

// ---------- drawing ----------
function draw() {
  const W = window.innerWidth, H = window.innerHeight;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, W, H);

  const g = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, Math.max(W, H) * 0.7);
  g.addColorStop(0, 'rgba(30,40,52,0.85)');
  g.addColorStop(1, 'rgba(2,3,5,1)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  if (!booted) return;

  const r = Math.min(84, W * 0.16);
  const padY = H - r - 28;
  const padX = r + 26;

  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(235,240,255,0.5)';
  ctx.beginPath(); ctx.arc(padX, padY, r, 0, Math.PI * 2); ctx.stroke();
  const kx = padX + Math.max(-1, Math.min(1, stick.dx / 70)) * r * 0.55;
  const ky = padY + Math.max(-1, Math.min(1, stick.dy / 70)) * r * 0.55;
  ctx.fillStyle = 'rgba(235,240,255,0.55)';
  ctx.beginPath(); ctx.arc(kx, ky, r * 0.22, 0, Math.PI * 2); ctx.fill();

  const ax = W - padX, ay = padY;
  ctx.strokeStyle = press.holding ? 'rgba(255,214,120,0.95)' : 'rgba(235,240,255,0.5)';
  ctx.beginPath(); ctx.arc(ax, ay, r, 0, Math.PI * 2); ctx.stroke();

  if (game) {
    const frac = Math.max(0, game.hp / 6);
    ctx.lineWidth = 9;
    ctx.strokeStyle = frac > 0.55 ? 'rgba(120,220,160,0.9)' : frac > 0.28 ? 'rgba(255,205,90,0.95)' : 'rgba(255,90,90,0.95)';
    ctx.beginPath();
    ctx.arc(ax, ay, r + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    ctx.stroke();
  }

  if (flash > 0.01) {
    ctx.fillStyle = 'rgba(200,30,30,' + flash * 0.45 + ')';
    ctx.fillRect(0, 0, W, H);
    flash *= 0.9;
  }
}

// ---------- the hand ----------
// the room through the palm: quicker the closer the wall or the body
let handAt = 0;
let handGap = 260;
function buzz(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
}
function tickHand() {
  const now = performance.now();
  const d = game.hazardDistance();
  const moving = Math.abs(game.inFwd) > 0.05 || Math.abs(game.inStrafe) > 0.05;
  if (d > 2.2 || !moving) { handGap = 260; handAt = 0; return; }
  handGap = 90 + 420 * (d / 2.2);
  if (now - handAt >= handGap) {
    handAt = now;
    buzz(Math.round(14 + 22 * (1 - d / 2.2)));
  }
}

// ---------- loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (booted) {
    keyMove();
    const hpBefore = game.hp;
    game.update(dt);
    if (game.hp < hpBefore) { flash = 1; buzz([70, 50, 70]); }
    audio.setListener(game.px, game.py, game.angle);
    audio.setFacing(game.angle);
    tickHand();
  }
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
