// world.js — geometry, surfaces and landmarks of the sect at night.
// Coordinates in metres: x east, y north. Angle 0 faces east, PI/2 faces north.

export const WALLS = [
  // courtyard boundary
  { x: -12, y: -12.5, w: 24, h: 0.5 },   // south wall (the shut gate is set in it)
  { x: -12.5, y: -12, w: 0.5, h: 24 },   // west
  { x: 12, y: -12, w: 0.5, h: 13 },      // east wall, south of the wing door
  { x: 12, y: 4, w: 0.5, h: 8 },         // east wall, north of the wing door
  // the east wing: dormitory and kitchen
  { x: 12.5, y: 10, w: 11.5, h: 0.5 },
  { x: 24, y: -4, w: 0.5, h: 14.5 },
  { x: 12.5, y: -4.5, w: 11.5, h: 0.5 },
  { x: -12, y: 11.5, w: 9.5, h: 0.5 },   // north, left of the corridor mouth
  { x: 2.5, y: 11.5, w: 9.5, h: 0.5 },   // north, right of the corridor mouth
  // corridor to the hall
  { x: -3, y: 12, w: 0.5, h: 12 },
  { x: 2.5, y: 12, w: 0.5, h: 12 },
  // antechamber
  { x: -7, y: 23.5, w: 4.5, h: 0.5 },
  { x: 2.5, y: 23.5, w: 4.5, h: 0.5 },
  { x: -7.5, y: 24, w: 0.5, h: 10 },
  { x: 7, y: 24, w: 0.5, h: 10 },
  { x: -9, y: 33.5, w: 7.5, h: 0.5 },
  { x: 1.5, y: 33.5, w: 7.5, h: 0.5 },
  // hall
  { x: -9.5, y: 34, w: 0.5, h: 12 },
  { x: 9, y: 34, w: 0.5, h: 12 },
  { x: -9.5, y: 45.5, w: 19, h: 0.5 },
];

// a gate that can be shut: the corridor mouth while it is locked
export const GATES = [];

// round obstacles: water basin, training posts, bell frame
export const ROUND = [
  { x: -8, y: 2, r: 1.6, kind: 'basin' },
  { x: 7, y: -4, r: 0.3, kind: 'post' },
  { x: 7, y: -1, r: 0.3, kind: 'post' },
  { x: 7, y: 2, r: 0.3, kind: 'post' },
  { x: 7, y: 5, r: 0.3, kind: 'post' },
  { x: 0, y: -10.3, r: 0.5, kind: 'bell' },
];

export const LANDMARKS = {
  wingDoor: { x: 12.4, y: 2.5 },
  lamp: { x: 19, y: 3 },
  cook: { x: 20.5, y: 6.5 },
  sleeper: { x: 16.5, y: 0.5 },
  bell: { x: 0, y: -10.3 },
  water: { x: -8, y: 2 },
  torchA: { x: -2.2, y: 12.6 },
  torchB: { x: 2.2, y: 12.6 },
  sword: { x: 0, y: 42 },
  hallDoor: { x: 0, y: 34 },
  hallMouth: { x: 0, y: 12 },
};

export const START = { x: 0, y: -8, angle: Math.PI / 2 };

export function surfaceAt(x, y) {
  if (x > 12.5) return 'wood';
  if (y >= 34) return 'marble';
  if (y >= 12 && y < 24) return 'wood';
  if (y >= 24) return 'stone';
  return 'stone';
}

export function zoneAt(x, y) {
  if (y >= 34) return 'hall';
  if (y >= 24) return 'antechamber';
  if (y >= 12) return 'corridor';
  return 'courtyard';
}

export function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

// Push a circle out of every wall and round obstacle it overlaps.
// Returns { x, y, hitWall, hitKind }.
export function resolveCollision(x, y, r, extra) {
  let hitWall = false;
  let hitKind = null;
  for (let iter = 0; iter < 3; iter++) {
    for (const b of WALLS.concat(GATES)) {
      const cx = Math.max(b.x, Math.min(x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(y, b.y + b.h));
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d < r) {
        hitWall = true;
        if (d > 1e-6) {
          x = cx + (dx / d) * r;
          y = cy + (dy / d) * r;
        } else {
          // centre inside the box: push out along the shortest side
          const left = x - b.x;
          const right = b.x + b.w - x;
          const bottom = y - b.y;
          const top = b.y + b.h - y;
          const m = Math.min(left, right, bottom, top);
          if (m === left) x = b.x - r;
          else if (m === right) x = b.x + b.w + r;
          else if (m === bottom) y = b.y - r;
          else y = b.y + b.h + r;
        }
      }
    }
    for (const o of ROUND) {
      const dx = x - o.x;
      const dy = y - o.y;
      const d = Math.hypot(dx, dy);
      const min = r + o.r;
      if (d < min) {
        hitWall = true;
        hitKind = o.kind;
        if (d > 1e-6) {
          x = o.x + (dx / d) * min;
          y = o.y + (dy / d) * min;
        } else {
          x = o.x + min;
        }
      }
    }
    if (extra) {
      for (const o of extra) {
        const dx = x - o.x;
        const dy = y - o.y;
        const d = Math.hypot(dx, dy);
        const min = r + o.r;
        if (d < min) {
          hitWall = true;
          hitKind = o.kind || 'body';
          if (d > 1e-6) {
            x = o.x + (dx / d) * min;
            y = o.y + (dy / d) * min;
          } else {
            x = o.x + min;
          }
        }
      }
    }
  }
  return { x, y, hitWall, hitKind };
}

// How far the room is, straight ahead. Used for the hand, not the ear.
export function rayAhead(x, y, angle, maxDist, extra) {
  const step = 0.12;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  for (let d = 0; d <= maxDist; d += step) {
    const px = x + dx * d, py = y + dy * d;
    for (const b of WALLS.concat(GATES)) {
      if (px > b.x && px < b.x + b.w && py > b.y && py < b.y + b.h) return d;
    }
    for (const o of ROUND) {
      if (Math.hypot(px - o.x, py - o.y) < o.r) return d;
    }
    if (extra) {
      for (const o of extra) {
        if (Math.hypot(px - o.x, py - o.y) < (o.r || 0.45)) return d;
      }
    }
  }
  return maxDist;
}
