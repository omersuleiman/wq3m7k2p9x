// game.js — the world, the night, and what the player does in it.
// Pure logic: it reaches the sound through a small interface, so a test harness
// can drive a whole night with no audio at all.

import { LANDMARKS, START, GATES, dist, resolveCollision, surfaceAt, rayAhead } from './world.js';

export const PHASE = {
  INTRO: 'intro',
  ARRIVAL: 'arrival',
  CHOICE: 'choice',
  TRIAL: 'trial',
  FIGHT1: 'fight1',
  TEACH: 'teach',
  STEALTH: 'stealth',
  FINAL: 'final',
  WIN: 'win',
  DEAD: 'dead',
  DAWN: 'dawn',
};

const SPEED = 2.2;
const TURN = 2.6;
const PLAYER_R = 0.35;
const MAX_HP = 6;
const DAWN_AT = 18 * 60;

export class Game {
  constructor(audio, opts) {
    this.audio = audio;
    this.opts = opts || {};
    this.onPhase = this.opts.onPhase || function () {};
    this.rng = this.opts.rng || Math.random;
    this.reset();
  }

  reset() {
    this.px = START.x;
    this.py = START.y;
    this.angle = START.angle;
    this.inFwd = 0;
    this.inStrafe = 0;
    this.inTurn = 0;
    this.assistT = 0;
    this.assistOn = false;
    this.assistTarget = null;
    this.guarding = false;
    this.hp = MAX_HP;
    this.time = 0;
    this.phase = PHASE.INTRO;
    this.over = false;
    this.choice = null;
    this.queue = [];
    this.speaking = false;
    this.waitUntil = 0;
    this.flags = {};
    this.enemies = [];
    this.playerRecover = 0;
    this.stepAcc = 0;
    this.noise = 0;
    this.caughtCool = 0;
    this.bellTimer = 6;
    this.rashed = { x: 0, y: 9.5, r: 0.55, kind: 'body' };
    this.salma = { x: -9, y: 4 };
    this.blindGuard = { x: 0, y: 29, r: 0.6, kind: 'body' };
    this.events = [];
    this.awaitingSword = false;
    this.keyChoice = false;
    this.choiceSet = 'rashed';
    this.snoreT = 0;
    this.gateDown = false;
    this.task = 'intro';
    this.callTimer = 0;
    this.dawnWarned = false;
    this.allyTimer = null;
    this.finalIntroTimer = null;
    this._heartLevel = -1;
  }

  pos() { return { x: this.px, y: this.py }; }
  logEvent(name, data) { this.events.push({ t: +this.time.toFixed(2), name, data: data == null ? null : data }); }

  setPhase(p) {
    if (this.phase === p) return;
    this.phase = p;
    this.logEvent('phase', p);
    this.onPhase(p);
  }

  // ---------- dialogue ----------
  say(id, pos, gap) { this.queue.push({ id, pos: pos || null, gap: gap || 0 }); }
  afterLines(fn) { this.queue.push({ fn }); }
  repeatInstruction() {
    if (this.over) return;
    this.queue.length = 0;
    this.say('s13');
  }

  updateDialogue() {
    if (this.speaking) {
      if (this.time < this.speakingUntil) return;
      this.speaking = false;
      this.waitUntil = this.time + 0.4 + (this.speakingGap || 0);
      this.logEvent('line', this.speakingId);
      return;
    }
    if (!this.queue.length) return;
    const head = this.queue[0];
    if (this.time < this.waitUntil) return;
    this.queue.shift();
    if (head.fn) { head.fn(); return; }
    this.speaking = true;
    this.speakingId = head.id;
    this.speakingGap = head.gap || 0;
    const dur = this.audio.voiceDuration ? this.audio.voiceDuration(head.id) : 0;
    this.speakingUntil = this.time + Math.max(0.7, dur) + 0.05;
    const d = head.pos ? dist(this.px, this.py, head.pos.x, head.pos.y) : 0;
    const gain = head.pos ? Math.min(4.5, 1 + d * 0.16) : 1;
    this.audio.playVoice(head.id, head.pos, { gain });
  }

  // ---------- start ----------
  start() {
    this.logEvent('start');
    this.say('s01');
    this.say('s02');
    this.say('s03');
    this.say('s04');
    this.say('s05');
    this.say('s06');
    this.say('s07');
    this.say('s19', LANDMARKS.hallDoor);
    this.task = 'water';
    this.callTimer = 0.5;
    this.setPhase(PHASE.ARRIVAL);
  }

  // ---------- input ----------
  setMove(fwd, strafe, turn) {
    this.inFwd = Math.max(-1, Math.min(1, fwd || 0));
    this.inStrafe = Math.max(-1, Math.min(1, strafe || 0));
    this.inTurn = Math.max(-1, Math.min(1, turn || 0));
  }

  // the sound he is walking at, if it is in front of him
  beacon() {
    const list = [];
    const push = (id, p) => { if (p) list.push({ id, x: p.x, y: p.y }); };
    if (this.phase === PHASE.ARRIVAL) {
      if (!this.flags.salma) push('salma', this.salma);
      else if (!this.flags.postsDone) push('posts', { x: 9, y: 2 });
      else if (!this.flags.key) push('key', LANDMARKS.sleeper);
      else push('rashed', this.rashed);
    }
    if (this.phase === PHASE.CHOICE) push('rashed', this.rashed);
    if (this.phase === PHASE.TRIAL && !this.flags.key) push('key', LANDMARKS.sleeper);
    else if (this.phase === PHASE.TRIAL) push('mouth', LANDMARKS.hallMouth);
    if (this.phase === PHASE.STEALTH) push('door', { x: 0, y: 33.4 });
    if (this.phase === PHASE.FINAL && this.enemies.length) push('enemy', this.enemies[0]);
    if (this.awaitingSword) push('sword', LANDMARKS.sword);
    if (this.phase === PHASE.WIN) push('sword', LANDMARKS.sword);
    let best = null, bd = 1e9;
    for (const b of list) {
      const d = dist(this.px, this.py, b.x, b.y);
      if (d < 0.8) continue;
      let a = Math.atan2(b.y - this.py, b.x - this.px) - this.angle;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      if (Math.abs(a) > 1.35) continue;      // behind him: he has to turn
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // how much room is in front of his chest, for the hand
  hazardDistance() {
    const extra = [];
    if (this.phase === PHASE.ARRIVAL || this.phase === PHASE.CHOICE) extra.push(this.rashed);
    if (this.phase === PHASE.STEALTH) extra.push(this.blindGuard);

    for (const e of this.enemies) if (e.state !== 'down') extra.push({ x: e.x, y: e.y, r: 0.4 });
    return rayAhead(this.px, this.py, this.angle, 3.0, extra);
  }

  setGuard(on) {
    if (this.over) return;
    if (!!on !== this.guarding) this.logEvent(on ? 'guard' : 'unguard');
    this.guarding = !!on;
  }

  tap() {
    if (this.over) return;
    if (this.choiceSet === 'key' && this.currentOption) { this.chooseKey(this.currentOption); return; }
    if (this.phase === PHASE.CHOICE && this.currentOption) { this.choose(this.currentOption); return; }
    if (this.playerRecover > 0) { this.audio.whiff(null); return; }
    const e = this.nearestEnemy();
    if (!e) { this.audio.whiff(null); this.playerRecover = 0.3; return; }
    const d = dist(this.px, this.py, e.x, e.y);
    if (e.state === 'windup' && d < 3.0) {
      this.audio.parry({ x: e.x, y: e.y });
      e.hp -= 1; e.state = 'stagger'; e.t = 1.1;
      this.pushEnemy(e, 1.0);
      this.logEvent('parry', e.id);
      this.playerRecover = 0.25;
    } else if (d < 2.4) {
      this.audio.hit({ x: e.x, y: e.y }, 1, 'blade');
      e.hp -= 1;
      this.logEvent('hit', e.id);
      // he answers every blow he takes: only a strike into his breath leaves him open
      e.state = 'windup';
      e.t = 0.4;
      this.playerRecover = 0.5;
    } else {
      this.audio.whiff(null);
      this.playerRecover = 0.35;
      this.logEvent('whiff');
    }
    if (e.hp <= 0) this.downEnemy(e);
  }

  nearestEnemy() {
    let best = null, bd = 1e9;
    for (const e of this.enemies) {
      if (e.state === 'down') continue;
      const d = dist(this.px, this.py, e.x, e.y);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  pushEnemy(e, amount) {
    const dx = e.x - this.px, dy = e.y - this.py;
    const d = Math.hypot(dx, dy) || 1;
    e.x += (dx / d) * amount;
    e.y += (dy / d) * amount;
  }

  // ---------- movement ----------
  updateGates() {
    // the corridor mouth is barred until the key is in his hand
    const shut = this.phase === PHASE.TRIAL && !this.flags.key;
    if (shut && !GATES.length) GATES.push({ x: -2.6, y: 11.6, w: 5.2, h: 0.9 });
    if (!shut && GATES.length) GATES.length = 0;
  }

  updateMovement(dt) {
    // the follow assist: hold forward and he walks himself toward the sound he faces
    // any touch on the turn or the side breaks the assist; it only walks when he lets go
    const holding = this.inFwd > 0.5 && this.inStrafe === 0 && this.inTurn === 0;
    if (holding && !this.guarding) this.assistT += dt; else this.assistT = 0;
    const b = this.assistT > 0.6 ? this.beacon() : null;
    this.assistTarget = b ? b.id : null;
    this.assistOn = !!b;
    if (b) {
      let want = Math.atan2(b.y - this.py, b.x - this.px);
      // if the way is closed, walk round it rather than into it
      if (this.hazardDistance() < 1.1) {
        const left = rayAhead(this.px, this.py, want + 0.85, 4.0, null);
        const right = rayAhead(this.px, this.py, want - 0.85, 4.0, null);
        want += left >= right ? 0.85 : -0.85;
      }
      let d = want - this.angle;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const rate = 1.7 * Math.min(1, Math.abs(d) / 0.25);
      this.angle += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    } else {
      this.angle += this.inTurn * TURN * dt;
    }
    const fwd = this.inFwd * SPEED * (this.inFwd > 0 ? 1 : 0.6);
    const side = this.inStrafe * SPEED * 0.8;
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const nx = this.px + (ca * fwd - sa * side) * dt;
    const ny = this.py + (sa * fwd + ca * side) * dt;
    const extra = [];
    if (this.phase === PHASE.ARRIVAL || this.phase === PHASE.CHOICE) extra.push(this.rashed);
    if (this.phase === PHASE.STEALTH) extra.push(this.blindGuard);
    const res = resolveCollision(nx, ny, PLAYER_R, extra);
    const moved = Math.hypot(res.x - this.px, res.y - this.py);
    this.px = res.x;
    this.py = res.y;
    if (res.hitWall && moved < 0.001 && (Math.abs(fwd) > 0.2 || Math.abs(side) > 0.2)) {
      if (!this._bumpCool || this.time > this._bumpCool) {
        this.audio.bump(res.hitKind);
        if (res.hitKind === 'post') this.flags.postBump = true;
        this._bumpCool = this.time + 0.35;
      }
    }
    this.speed = moved / Math.max(dt, 1e-6);
    this.stepAcc += moved;
    if (this.stepAcc > 0.62) {
      this.stepAcc = 0;
      this.audio.step(surfaceAt(this.px, this.py), Math.max(0.35, this.speed));
    }
  }

  // ---------- triggers ----------
  updateTriggers() {
    if (this.phase === PHASE.ARRIVAL) {
      if (!this.flags.salma) {
        this.callTimer -= 0.016;
        if (this.callTimer <= 0) { this.callTimer = 7.5; this.audio.playVoice('l14', this.salma, { gain: 1.6 }); }
        if (dist(this.px, this.py, this.salma.x, this.salma.y) < 3.0) {
          this.flags.salma = true;
          this.say('l09', this.salma);
          this.say('l10', this.salma);
          this.say('r14', this.rashed, 0.4);
          this.say('l11', this.salma, 0.3);
          this.say('l12', this.salma, 0.3);
          this.afterLines(() => this.say('s16', LANDMARKS.hallDoor));
        }
      } else {
        if (!this.flags.postsDone && this.px > 8.2) {
          this.flags.postsDone = true;
          this.say('s17', LANDMARKS.hallDoor);
        }
        if (this.flags.postBump && !this.flags.postTaunt) {
          this.flags.postTaunt = true;
          this.say('r15', this.rashed);
        }
        if (!this.flags.confrontation && dist(this.px, this.py, this.rashed.x, this.rashed.y) < 3.2) {
          this.startConfrontation();
        }
      }
    }
    if (this.phase === PHASE.TRIAL && !this.flags.key && this.py > 10.4 && this.py < 13.2 && !this.flags.doorTold) {
      this.flags.doorTold = true;
      this.say('s20', LANDMARKS.hallDoor);
      this.say('s21', LANDMARKS.hallDoor, 0.4);
    }
    if ((this.phase === PHASE.TRIAL || this.phase === PHASE.ARRIVAL) && this.flags.salma) {
      if (this.px > 12.6 && !this.flags.wingSeen) {
        this.flags.wingSeen = true;
        this.say('a01', LANDMARKS.cook);
        this.say('a02', LANDMARKS.cook);
        this.afterLines(() => { this.say('a03', LANDMARKS.cook); this.say('a04', LANDMARKS.cook); this.say('a05', LANDMARKS.cook); });
      }
      if (this.flags.wingSeen && !this.flags.key && !this.keyChoice && dist(this.px, this.py, LANDMARKS.sleeper.x, LANDMARKS.sleeper.y) < 2.8) {
        this.startKeyChoice();
      }
    }
    if (this.phase === PHASE.TRIAL && this.py > 13.5 && !this.flags.fight1 && this.flags.key) this.startFight1();
    if (this.phase === PHASE.STEALTH) {
      if (!this.flags.blindIntro && this.py > 25) {
        this.flags.blindIntro = true;
        this.say('b01', this.blindGuard);
        this.say('b02', this.blindGuard);
      }
      if (this.py > 33.2 && !this.flags.blindPassed) {
        this.flags.blindPassed = true;
        this.say('b04', this.blindGuard);
        this.setPhase(PHASE.FINAL);
        this.finalIntroTimer = 3.0;
      }
    }
  }

  // ---------- act two ----------
  startConfrontation() {
    this.choiceSet = 'rashed';
    this.keyChoice = false;
    this.flags.confrontation = true;
    this.setPhase(PHASE.CHOICE);
    this.say('r01', this.rashed);
    this.say('r02', this.rashed);
    this.say('l02');
    this.say('r03', this.rashed);
    this.choiceArmed = false;
    this.currentOption = null;
  }

  startKeyChoice() {
    this.keyChoice = true;
    this.choiceSet = 'key';
    this.choiceArmed = false;
    this.currentOption = null;
    this.say('n01', LANDMARKS.sleeper);
    this.say('n02', LANDMARKS.sleeper);
  }

  updateKeyChoices(dt) {
    if (!this.keyChoice || this.flags.key) return;
    if (!this.choiceArmed) {
      if (this.speaking || this.queue.length || this.time < this.waitUntil) return;
      this.choiceArmed = true;
      this.choiceTimer = 0;
      this.choiceIndex = 0;
    }
    this.choiceTimer -= dt;
    if (this.choiceTimer > 0) return;
    const options = [
      { key: 'ask', line: 'n03', pos: LANDMARKS.sleeper, freq: 560 },
      { key: 'steal', line: 'a05', pos: LANDMARKS.cook, freq: 760 },
    ];
    const o = options[this.choiceIndex % options.length];
    this.choiceIndex++;
    this.currentOption = o.key;
    this.audio.chime(o.freq);
    this.audio.playVoice(o.line, o.pos, { gain: 1.4 });
    this.choiceTimer = 3.0;
    this.logEvent('option', o.key);
  }

  chooseKey(key) {
    if (this.flags.key) return;
    this.currentOption = null;
    this.keyChoice = false;
    this.choiceArmed = false;
    this.logEvent('key', key);
    if (key === 'ask') {
      this.flags.key = 'ask';
      this.say('n04', LANDMARKS.sleeper);
      this.say('a06', LANDMARKS.cook, 0.4);
      this.say('s23', LANDMARKS.hallDoor, 0.5);
    } else if (this.noise > 0.35) {
      this.flags.key = 'steal';
      this.flags.caughtStealing = true;
      this.say('n06', LANDMARKS.sleeper);
      this.afterLines(() => this.gateFight());
    } else {
      this.flags.key = 'steal';
      this.say('a07', LANDMARKS.cook);
      this.say('s24', LANDMARKS.hallDoor, 0.4);
    }
  }

  gateFight() {
    this.gateReturn = this.phase;
    this.setPhase(PHASE.FIGHT1);
    const gate = this.makeEnemy('gate', LANDMARKS.sleeper.x, LANDMARKS.sleeper.y, 5, 2.4, 1);
    this.enemies = [gate];
    this.logEvent('fight', 'gate');
  }

  updateChoices(dt) {
    if (this.choiceSet === 'key') { this.updateKeyChoices(dt); return; }
    if (this.phase !== PHASE.CHOICE || this.choice) return;
    if (!this.choiceArmed) {
      if (this.speaking || this.queue.length || this.time < this.waitUntil) return;
      this.choiceArmed = true;
      this.choiceTimer = 0;
      this.choiceIndex = 0;
    }
    this.choiceTimer -= dt;
    if (this.choiceTimer > 0) return;
    const options = [
      { key: 'strike', line: 'r04', freq: 520 },
      { key: 'yield', line: 'r05', freq: 660 },
      { key: 'expose', line: 'r06', freq: 830 },
    ];
    const o = options[this.choiceIndex % options.length];
    this.choiceIndex++;
    this.currentOption = o.key;
    this.audio.chime(o.freq);
    this.audio.playVoice(o.line, this.rashed, { gain: 1 });
    this.choiceTimer = 2.8;
    this.logEvent('option', o.key);
  }

  choose(key) {
    if (this.choice) return;
    this.choice = key;
    this.currentOption = null;
    this.choiceArmed = false;
    this.logEvent('choice', key);
    const rp = { x: this.rashed.x, y: this.rashed.y };
    if (key === 'strike') {
      this.audio.hit(rp, 1.3, 'blade');
      this.audio.grunt(rp, false);
      this.rashed.y -= 1.6;
      this.say('s08', LANDMARKS.hallDoor);
    } else if (key === 'yield') {
      this.say('r08', this.rashed);
      this.say('s08', LANDMARKS.hallDoor);
    } else {
      this.say('l04');
      this.say('r09', this.rashed);
      this.say('s08', LANDMARKS.hallDoor);
    }
    this.say('s09', LANDMARKS.hallDoor, 1.0);
    this.afterLines(() => {
      this.audio.bell(LANDMARKS.bell, 9);
      this.setPhase(PHASE.TRIAL);
    });
  }

  // ---------- act three ----------
  makeEnemy(id, x, y, hp, speed, dmg) {
    return {
      id, x, y, hp, maxHp: hp, speed, dmg,
      state: 'idle', t: 1.2 + this.rng() * 1.0,
      stepT: 0, breatheT: 0.6,
    };
  }

  startFight1() {
    this.flags.fight1 = true;
    this.setPhase(PHASE.FIGHT1);
    const guard = this.makeEnemy('guard', 0, 17.5, 8, 2.3, 1);
    this.enemies = [guard];
    this.say('g01', guard);
    this.say('g02', guard);
    this.logEvent('fight', 'guard');
  }

  secondGuard() {
    const g2 = this.makeEnemy('guard2', 0, 20.5, 7, 2.5, 1);
    this.enemies = [g2];
    this.say('g04', g2);
    this.say('g05', g2);
    this.logEvent('fight', 'guard2');
  }

  updateCombat(dt) {
    if (this.playerRecover > 0) this.playerRecover -= dt;
    for (const e of this.enemies) {
      if (e.state === 'down') continue;
      const d = dist(this.px, this.py, e.x, e.y);
      e.t -= dt;
      e.breatheT -= dt;
      if (e.breatheT <= 0) {
        e.breatheT = 2.0 + this.rng() * 1.4;
        if (d < 9) this.audio.inhale({ x: e.x, y: e.y });
      }
      if (e.state === 'idle') {
        e.stepT -= dt;
        if (e.stepT <= 0) { e.stepT = 1.2; if (d < 9) this.audio.grunt({ x: e.x, y: e.y }, true); }
        if (e.t <= 0) { e.state = 'approach'; e.t = 4.0; }
      } else if (e.state === 'approach') {
        const dx = this.px - e.x, dy = this.py - e.y;
        const len = Math.hypot(dx, dy) || 1;
        e.x += (dx / len) * e.speed * dt;
        e.y += (dy / len) * e.speed * dt;
        e.stepT -= dt;
        if (e.stepT <= 0) { e.stepT = 0.34; if (d < 10) this.audio.grunt({ x: e.x, y: e.y }, true); }
        if (d < 1.75) { e.state = 'windup'; e.t = 0.42; this.audio.inhale({ x: e.x, y: e.y }); }
        else if (e.t <= 0) { e.state = 'recover'; e.t = 0.6; }
      } else if (e.state === 'windup') {
        if (e.t <= 0) {
          const dd = dist(this.px, this.py, e.x, e.y);
          if (dd < 2.3) {
            if (this.guarding) { this.audio.block({ x: e.x, y: e.y }); this.logEvent('blocked', e.id); }
            else this.hurt(e.dmg, e);
          } else {
            this.audio.whiff({ x: e.x, y: e.y });
            this.logEvent('dodged', e.id);
          }
          e.state = 'recover';
          e.t = 0.95 + this.rng() * 0.5;
        }
      } else if (e.state === 'recover') {
        if (e.t <= 0) { e.state = 'idle'; e.t = 1.7 + this.rng() * 1.6; }
      } else if (e.state === 'stagger') {
        if (e.t <= 0) { e.state = 'recover'; e.t = 0.4; }
      }
    }
    if (this.allyTimer != null) {
      this.allyTimer -= dt;
      if (this.allyTimer <= 0) {
        this.allyTimer = 5.0;
        const e = this.enemies.find((x) => x.state !== 'down');
        if (e) {
          e.hp -= 1;
          this.audio.hit({ x: e.x, y: e.y }, 0.9, 'blade');
          this.logEvent('allyHit', e.id);
          if (e.hp <= 0) this.downEnemy(e);
        }
      }
    }
  }

  hurt(dmg, from) {
    const taken = this.guarding ? dmg * 0.25 : dmg;
    this.hp -= taken;
    this.audio.hit(null, 1.3);
    this.audio.grunt(null, true);
    this.logEvent('hurt', +taken.toFixed(2));
    if (this.hp <= 0) this.die(from);
  }

  downEnemy(e) {
    e.state = 'down';
    this.audio.fall({ x: e.x, y: e.y });
    this.logEvent('down', e.id);
    if (e.id === 'gate') {
      this.gateDown = true;
      this.enemies = [];
      this.say('s24', LANDMARKS.hallDoor, 0.4);
      this.afterLines(() => this.setPhase(this.gateReturn || PHASE.ARRIVAL));
    } else if (e.id === 'guard') {
      this.say('g03', e, 0.5);
      this.afterLines(() => { this.enemies = []; this.secondGuard(); });
    } else if (e.id === 'guard2') {
      this.say('g06', e, 0.6);
      this.afterLines(() => {
        this.enemies = [];
        this.setPhase(PHASE.TEACH);
        this.say('s10', LANDMARKS.hallDoor);
        this.say('l06', null, 0.6);
        this.afterLines(() => this.setPhase(PHASE.STEALTH));
      });
    } else if (e.id === 'final') {
      this.enemies = this.enemies.filter((x) => x.state !== 'down');
      this.say('f03', null, 0.6);
      this.afterLines(() => { this.awaitingSword = true; this.logEvent('swordOpen'); });
      if (this.allyTimer != null) this.allyTimer = null;
    }
  }

  // ---------- act four ----------
  updateStealth(dt) {
    if (this.phase !== PHASE.STEALTH) return;
    const g = this.blindGuard;
    g.breatheT = (g.breatheT || 0) - dt;
    if (g.breatheT <= 0) { g.breatheT = 2.4; this.audio.inhale({ x: g.x, y: g.y }); }
    const loud = this.speed > 1.05;
    if (loud) this.noise += (this.speed - 1.05) * 0.95 * dt;
    this.noise = Math.max(0, this.noise - this.noise * 1.3 * dt);
    if (this.caughtCool > 0) this.caughtCool -= dt;
    const d = dist(this.px, this.py, g.x, g.y);
    if (this.noise > 1.0 && d < 8 && !(this.caughtCool > 0)) {
      this.noise = 0;
      this.caughtCool = 2.5;
      this.say('b03', g);
      this.audio.hit(null, 1.0);
      this.hp -= 1;
      this.logEvent('caught');
      this.py = Math.max(24.8, this.py - 3.0);
      if (this.hp <= 0) this.die(g);
    }
  }

  startFinal() {
    this.setPhase(PHASE.FINAL);
    const boss = this.makeEnemy('final', 0, 38.5, 12, 2.5, 1);
    this.enemies = [boss];
    this.say('f01', boss);
    this.say('f02', boss);
    if (this.choice === 'strike') {
      const r = this.makeEnemy('rashed', 1.6, 36.5, 3, 2.8, 1);
      this.enemies.push(r);
      this.say('r12', r);
    }
    if (this.flags.key === 'ask') {
      this.allyTimer = 4.0;
      this.say('n07', null, 0.4);
    } else if (this.flags.key === 'steal') {
      const g2 = this.makeEnemy('gate2', -1.8, 36.5, 4, 2.5, 1);
      this.enemies.push(g2);
      this.say('n06', g2, 0.3);
    }
    if (this.choice === 'expose') {
      this.allyTimer = 4.0;
      this.say('l07', null);
      this.say('r11', null, 0.4);
    }
    this.logEvent('fight', 'final');
  }

  win() {
    if (this.over) return;
    this.over = true;
    this.setPhase(PHASE.WIN);
    this.enemies = [];
    this.audio.bell(LANDMARKS.bell, 1);
    this.say('s11', LANDMARKS.hallDoor, 0.8);
    this.logEvent('win');
  }

  die(from) {
    if (this.over) return;
    this.over = true;
    this.hp = 0;
    this.setPhase(PHASE.DEAD);
    this.audio.fall(null);
    this.audio.setHeart(0);
    const pos = from ? { x: from.x, y: from.y } : null;
    if (from && from.id === 'final') this.say('f04', pos, 0.4);
    else if (from && from.id === 'rashed') this.say('r13', pos, 0.4);
    else this.say('r13', null, 0.4);
    this.say('l08', null, 0.5);
    this.say('s12', LANDMARKS.hallDoor, 0.8);
    this.logEvent('dead');
  }

  dawnFail() {
    if (this.over) return;
    this.over = true;
    this.setPhase(PHASE.DAWN);
    this.audio.bell(LANDMARKS.bell, 2);
    this.say('s12', LANDMARKS.hallDoor, 0.5);
    this.logEvent('dawn');
  }

  // ---------- one tick ----------
  update(dt) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    if (!this.over) {
      this.updateGates();
      this.updateMovement(dt);
      this.updateTriggers();
      this.updateChoices(dt);
      this.updateCombat(dt);
      this.updateStealth(dt);
      if (this.phase === PHASE.ARRIVAL && !this.flags.key) {
        if (this.speed > 1.05) this.noise += (this.speed - 1.05) * 0.8 * dt;
        this.noise = Math.max(0, this.noise - this.noise * 1.2 * dt);
      }
      if (this.finalIntroTimer != null) {
        this.finalIntroTimer -= dt;
        if (this.finalIntroTimer <= 0) { this.finalIntroTimer = null; this.startFinal(); }
      }
      if (this.awaitingSword && dist(this.px, this.py, LANDMARKS.sword.x, LANDMARKS.sword.y) < 1.9) {
        this.awaitingSword = false;
    this.task = 'intro';
    this.callTimer = 0;
    this.dawnWarned = false;
        this.win();
      }
      this.bellTimer -= dt;
      if (this.bellTimer <= 0) {
        this.bellTimer = 7.5;
        if (this.py < 13) this.audio.bell(LANDMARKS.bell, 1);
      }
      if (!this.flags.key && !this.gateDown) {
        const dsl = dist(this.px, this.py, LANDMARKS.sleeper.x, LANDMARKS.sleeper.y);
        if (dsl < 12) {
          this.snoreT -= dt;
          if (this.snoreT <= 0) { this.snoreT = 3.2 + Math.random() * 1.2; this.audio.snore(LANDMARKS.sleeper); }
        }
      }
      const ds = dist(this.px, this.py, LANDMARKS.sword.x, LANDMARKS.sword.y);
      this.audio.setHum(Math.max(0.04, Math.min(1, 1 - ds / 46)));
      const beat = Math.max(0, Math.min(1, (1 - this.hp / MAX_HP) * 0.9 + (this.enemies.length ? 0.12 : 0)));
      if (Math.abs(this._heartLevel - beat) > 0.02) { this._heartLevel = beat; this.audio.setHeart(beat); }
      if (!this.dawnWarned && this.time > DAWN_AT - 240) {
        this.dawnWarned = true;
        this.say('s18', LANDMARKS.hallDoor);
      }
      if (this.time > DAWN_AT) this.dawnFail();
    }
    this.updateDialogue();
  }
}
