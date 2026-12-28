import { AbstractPlayer } from '../players/abstract-player.ts';
import { CONTEST_PROFILE, ammoRefillInterval } from '../rules.ts';
import type { Decision, PlayerContext } from '../players/types.ts';
import type { BotContext } from './types.ts';
import type { Point, Tank, BulletObservation, ReadonlyGameMap } from '../types.ts';
import { sweepTank } from '../geometry.ts';

const PI = Math.PI;
const DT = 1 / 120, TURN = 3.9 * DT;
const MUZZLE = 27.75, BULLET = 140;
const { sin, cos, abs, min, max, sqrt, atan2 } = Math;
const sq = (x: number) => x * x;
function norm(x: number, y: number) { return sqrt(x * x + y * y); }
function dist(a: Point, b: Point) { return norm(a.x - b.x, a.y - b.y); }
function angle(a: Point, b: Point) { return atan2(b.y - a.y, b.x - a.x); }
function wrap(a: number) { return a - (2 * PI) * Math.round(a / (2 * PI)); }
function clamp(a: number, lim = 1) { return min(lim, max(-lim, a)); }
function dot(x: number, y: number, a: number) { return x * cos(a) + y * sin(a); }
function ready(t: Tank) {
  if (t.charging) return t.charging.left + .46;
  if (t.power === 'mine') return min(t.powerTime, t.cooldown + .46 * t.powerShots);
  if (t.ammo || t.powerShots) return t.cooldown;
  return max(t.cooldown, (1 - t.ammoProgress) * 1.3);
}
function protectedFor(t: Tank) { return max(t.aegis || 0, t.magnet || 0); }
function guard(t: Tank) { return t.kit?.type === 'aegis' || t.kit?.type === 'magnet'; }

interface Pose extends Point {
  a: number; c: number; s: number;
}

// A shell moves between grid crossings. Straight sides and the exposed circular
// ends of the wall segments have different normals, especially at T junctions.
class Maze {
  w: number;
  h: number;
  edges: number[] = [];
  post: number[] = [];
  centers: Point[] = [];
  space: number[] = [];
  adj: number[][] = [];
  distances: Uint16Array[] = [];
  nx = 0;
  ny = 0;
  constructor(map: ReadonlyGameMap) {
    this.w = map.cols;
    this.h = map.rows;
    const w = this.w, stride = w + 1;
    const posts = new Uint8Array(stride * (this.h + 1));
    for (const v of map.walls) {
      posts[(v.x1 >> 6) + (v.y1 >> 6) * stride] = 1;
      posts[(v.x2 >> 6) + (v.y2 >> 6) * stride] = 1;
    }
    for (const t of map.cells) {
      const k = t.x + t.y * stride;
      this.post.push(posts[k] | posts[k + 1] << 1 | posts[k + stride] << 2 | posts[k + stride + 1] << 3);
      let mask = 0;
      const adj: number[] = [];
      for (let i = 0; i < 4; i++) {
        if (t.walls[i]) mask |= 1 << i;
        else adj.push(t.id + [-w, 1, w, -1][i]);
      }
      this.edges.push(mask);
      this.adj.push(adj);
      this.centers.push({ x: t.x * 64 + 32, y: t.y * 64 + 32 });
    }
    this.link();
    for (let id = 0; id < this.edges.length; id++) {
      const branches = this.adj[id].length, mask = this.edges[id];
      let value = branches === 1 ? -2.4 : branches === 2 ? ((mask & 5) === 5 || (mask & 10) === 10 ? -.85 : -.18) : branches === 3 ? .78 : 1.24;
      for (const i of this.adj[id]) value += (this.adj[i].length - 2.5) * .23;
      this.space.push(value);
    }
  }

  cell(x: number, y: number) {
    return max(0, min(this.w - 1, x >> 6)) + max(0, min(this.h - 1, y >> 6)) * this.w;
  }
  costs(to: number) {
    let d = this.distances[to];
    if (d) return d;
    const n = this.edges.length, q = new Uint16Array(n);
    d = this.distances[to] = new Uint16Array(n).fill(60000);
    d[to] = 0; q[0] = to;
    let end = 1;
    for (let i = 0; i < end; i++) {
      const a = q[i], v = this.adj[a];
      for (let j = 0; j < v.length; j++) if (d[v[j]] > d[a] + 1) {
        d[v[j]] = d[a] + 1;
        q[end++] = v[j];
      }
    }
    return d;
  }

  // Direction is normalized. No contact returns a distance larger than the limit.
  cast(x: number, y: number, u: number, v: number, limit: number, r = 5.7) {
    let ix = x >> 6, iy = y >> 6, best = limit + .0001;
    const sx = u > 0 ? 1 : -1, sy = v > 0 ? 1 : -1;
    const hu = u > 0 ? 2 : 8, hv = v > 0 ? 4 : 1;
    const tx = abs(u) > 1e-10 ? 1 / u : sx * 1e15, ty = abs(v) > 1e-10 ? 1 / v : sy * 1e15;
    for (let step = 0; step < 40; step++) {
      if (ix < 0 || iy < 0 || ix >= this.w || iy >= this.h) break;
      const id = ix + iy * this.w, mask = this.edges[id], posts = this.post[id];
      const ax = ix * 64 - x, ay = iy * 64 - y;
      const dx = (sx > 0 ? ax + 64 : ax), dy = (sy > 0 ? ay + 64 : ay);
      const cx = dx * tx, cy = dy * ty;
      if (mask & hu) {
        const t = (dx - sx * r) * tx;
        if (t >= -1e-7 && t < best && t * v >= ay && t * v <= ay + 64) {
          best = max(0, t); this.nx = -sx; this.ny = 0;
        }
      }
      if (mask & hv) {
        const t = (dy - sy * r) * ty;
        if (t >= -1e-7 && t < best && t * u >= ax && t * u <= ax + 64) {
          best = max(0, t); this.nx = 0; this.ny = -sy;
        }
      }
      for (let j = 0; j < 4; j++) {
        if (!(posts & (1 << j))) continue;
        const px = ax + ((j & 1) << 6), py = ay + ((j & 2) << 5);
        const perp = px * v - py * u;
        if (abs(perp) >= r) continue;
        const proj = px * u + py * v;
        if (proj < 0 || proj > best + r) continue;
        const t = proj - sqrt(r * r - perp * perp);
        if (t >= -1e-7 && t < best) {
          best = max(0, t); this.nx = (t * u - px) / r; this.ny = (t * v - py) / r;
        }
      }
      if (best <= cx && best <= cy) break;
      if (cx < cy) ix += sx;
      else iy += sy;
    }
    return best;
  }

  clear(x: number, y: number, bx: number, by: number, r = 5.7) {
    const dx = bx - x, dy = by - y, d = norm(dx, dy);
    return d < .001 || this.cast(x, y, dx / d, dy / d, d, r) > d;
  }

  // Each track, the hull, and the barrel have a rectangular core.
  // Keep the surface fulcrum as well as the overlap, since driving a
  // single track against a wall induces yaw.
  private depth = 0;
  private mask = 0;
  private px = 0;
  private py = 0;
  private cx = 0;
  private cy = 0;

  private sides: number[] = [];
  link() {
    const w = this.w, b = this.edges;
    for (let i = 0; i < b.length; i++) {
      const prev = ((b[i - w] || 0) & 10) | (i % w ? b[i - 1] & 5 : 0);
      const next = ((b[i + w] || 0) & 10) | (i % w < w - 1 ? b[i + 1] & 5 : 0);
      this.sides.push(b[i] | (prev << 4) | (next << 8));
    }
  }

  private plane(p: Pose, nx: number, ny: number, h: number, along: number, mask: number) {
    const c = p.c, s = p.s;
    const u = nx * c + ny * s, v = ny * c - nx * s;
    const track = u < 0 ? 13 : -14;
    for (let k = 0; k < 4; k++) {
      const a = k < 2 ? track : k === 2 ? (u < 0 ? 10 : -10) : (u < 0 ? 23.7 : 1.3);
      const b = k === 0 ? (v < 0 ? -9 : -12) : k === 1 ? (v < 0 ? 12 : 9) : k === 2 ? (v < 0 ? 6 : -6) : (v < 0 ? 1.7 : -1.7);
      const r = k < 2 ? 5 : k === 2 ? 6 : 4.3;
      const pen = r - h - a * u - b * v;
      if (pen < 1e-8 || pen > r) continue;
      const tangent = nx !== 0 ? a * s + b * c : a * c - b * s;
      if (!(mask & (along + tangent < 0 ? 16 : along + tangent > 64 ? 256 : 1))) continue;
      this.mask |= 1 << k;
      if (pen > this.depth) {
        this.depth = pen;
        this.px = nx; this.py = ny;
        this.cx = p.x + nx * (3 - h) + (ny ? tangent : 0);
        this.cy = p.y + ny * (3 - h) + (nx ? tangent : 0);
      }
    }
  }

  private contact(p: Pose) {
    const ix = p.x >> 6, iy = p.y >> 6, id = ix + iy * this.w;
    const l = p.x - ix * 64, t = p.y - iy * 64;
    this.mask = 0; this.depth = 0;
    const m = this.sides[id];
    if ((m & 2184) && l < 28.1) this.plane(p, 1, 0, l, t, m >> 3);
    if ((m & 546) && l > 35.9) this.plane(p, -1, 0, 64 - l, t, m >> 1);
    if ((m & 273) && t < 28.1) this.plane(p, 0, 1, t, l, m >> 0);
    if ((m & 1092) && t > 35.9) this.plane(p, 0, -1, 64 - t, l, m >> 2);
    const x = l > 32 ? 64 - l : -l, y = t > 32 ? 64 - t : -t;
    const z = x * x + y * y;
    if (z < 794 && (this.post[id] & (1 << ((l > 32 ? 1 : 0) + (t > 32 ? 2 : 0))))) {
      const a = x * p.c + y * p.s, b = y * p.c - x * p.s;
      for (let k = 0; k < 4; k++) {
        const da = (k < 2 ? max(-14, min(13, a)) : k === 2 ? min(10, max(-10, a)) : min(23.7, max(1.3, a))) - a;
        const db = (k === 0 ? min(-9, max(-12, b)) : k === 1 ? min(12, max(9, b)) : k === 2 ? min(6, max(-6, b)) : min(1.7, max(-1.7, b))) - b;
        const r = k < 2 ? 5 : k === 2 ? 6 : 4.3;
        const d2 = da * da + db * db;
        if (d2 >= r * r - 1e-8 || d2 < 1e-10) continue;
        this.mask |= 1 << k;
        const d = sqrt(d2);
        if (r - d > this.depth) {
          this.depth = r - d;
          this.px = (da * p.c - db * p.s) / d;
          this.py = (da * p.s + db * p.c) / d;
          this.cx = p.x + x + 3 * this.px;
          this.cy = p.y + y + 3 * this.py;
        }
      }
    }
    return this.mask;
  }

  private separate(p: Pose, cap: number) {
    const x = p.x, y = p.y;
    for (let k = 0; k < 5; k++) {
      if (!this.contact(p)) return true;
      p.x += this.px * (this.depth + .001); p.y += this.py * (this.depth + .001);
      if ((p.x - x) ** 2 + (p.y - y) ** 2 > cap * cap) break;
    }
    return false;
  }

  advance(p: Pose, steer: number, drive: number) {
    const da = steer * .0325;
    if (da) {
      const x = p.x, y = p.y, c = p.c, s = p.s;
      p.a += da; p.c = cos(p.a); p.s = sin(p.a);
      if (!this.separate(p, 52 * abs(da) + .01)) {
        p.a -= da; p.c = c; p.s = s; p.x = x; p.y = y;
      }
    }
    if (!drive) return;
    const steps = abs(drive) > .888888889 ? 2 : 1;
    const f = .9 * drive / steps;
    for (let k = 0; k < steps; k++) {
      const x = p.x, y = p.y, a = p.a, c = p.c, s = p.s;
      p.x = x + c * f; p.y = y + s * f;
      const m = this.contact(p);
      if (!m) continue;
      if (m === 1 || m === 2) {
        const turn = m === 1 ? -f / 21 : f / 21;
        const co = cos(turn), si = sin(turn), dx = x - this.cx, dy = y - this.cy;
        p.x = this.cx + dx * co - dy * si; p.y = this.cy + dx * si + dy * co;
        p.a = a + turn; p.c = cos(p.a); p.s = sin(p.a);
        if (this.separate(p, abs(f) * .5 + .001)) continue;
        p.a = a; p.c = c; p.s = s;
      }
      p.x = x + c * f; p.y = y;
      if (this.contact(p)) p.x = x;
      p.y = y + s * f;
      if (this.contact(p)) p.y = y;
    }
  }

  arc(p: Pose, steer: number, drive: number, near: boolean) {
    if (!steer && !drive) return;
    const x = p.x, y = p.y, a = p.a, c = p.c, s = p.s;
    const delta = .13 * steer;
    if (delta) {
      p.a += delta; p.c = cos(p.a); p.s = sin(p.a);
      const step = 3.6 * drive * (1 - .00066016 * steer * steer);
      p.x += step * cos(a + .625 * delta);
      p.y += step * sin(a + .625 * delta);
    } else {
      p.x += 3.6 * drive * c; p.y += 3.6 * drive * s;
    }
    if (!this.contact(p)) return;
    if (!near) {
      p.x += (this.depth + .001) * this.px; p.y += (this.depth + .001) * this.py;
      if (this.separate(p, 4)) return;
    }
    p.x = x; p.y = y; p.a = a; p.c = c; p.s = s;
    for (let q = 0; q < 4; q++) this.advance(p, steer, drive);
  }
}

// One time slice is four physics steps. Sort threats by time, not by owner.
// All candidate drives can share this forecast.
const N = 70, HZ = 30;
interface Danger extends Point {
  weight: number;
  radius: number;
  id: number;
  mx: number; my: number;
}
interface Beam {
  tick: number;
  path: readonly Readonly<Point>[];
  r: number;
}
interface Enemy {
  t: Tank;
  range: number;
  route: number;
  loaded: number;
  shield: number;
  visible: boolean;
  closing: number;
  score: number;
}
interface Aim {
  a: number;
  quality: number;
  merit: number;
  range: number;
  eta: number;
  target: number;
}
interface Order {
  steer: number;
  throttle: number;
  ticks: number;
}
interface State extends Pose {
  danger: number;
  loss: number;
  hit: number;
  used: number;
  motion: number;
  score: number;
  rank: number;
  safety: number;
  steer: number;
  throttle: number;
  firstSteer: number;
  firstDrive: number;
  parent?: State;
  step: number;
}

function nearTank(dx: number, dy: number, c: number, s: number) {
  const x = dx * c + dy * s, y = abs(dy * c - dx * s);
  // Work with the cores of the track, hull and barrel separately. Expanding
  // each by its rounding radius plus 2.7 gives its shell contact surface.
  const tx = max(0, x - 13, -14 - x), ty = max(0, y - 12, 9 - y);
  const hx = max(0, abs(x) - 10), hy = max(0, y - 6);
  let margin = min(sqrt(tx * tx + ty * ty) - 4.7, sqrt(hx * hx + hy * hy) - 5.7);
  if (x > 0) {
    const bx = max(0, 1.3 - x, x - 23.7), by = max(0, y - 1.7);
    margin = min(margin, sqrt(bx * bx + by * by) - 4);
  }
  return margin;
}

export class ContestantBot extends AbstractPlayer {
  constructor() { super(CONTEST_PROFILE); }
  private grid!: Maze;
  private ctx!: BotContext;
  private me!: Tank;
  private rivals: Enemy[] = [];
  private friends: Tank[] = [];
  private bodies: Tank[] = [];
  private dangers: Danger[][] = Array.from({ length: N + 1 }, () => []);
  private rays: Beam[] = [];
  private minDanger = 99;
  private nearby = 9999;
  private focus?: Enemy;
  private target = -1;
  private solo = false;
  private pressed = false;
  private crowd = 0;
  private opening = -1;
  private reverseTime = new Float64Array(6);
  private movingTime = new Float64Array(6);
  private waypoint: Point = { x: 0, y: 0 };
  private waypoint2?: Point;
  private pickup = false;
  private fleeing = false;
  private aim: Aim = { a: 0, quality: 0, merit: 0, range: 0, eta: 0, target: -1 };
  private shot = false;
  private fireSteer = 0;
  private time = 0;
  private cooling = 0;
  private invuln = 0;
  private loaded = 0;
  private frag?: BulletObservation;
  private until = 0;
  private lastTick = 0;
  private escape: Order[] = [];
  private prevAngle = 0;
  private prevFire = -5;
  private nearMine = false;
  private threats = 0;
  private tick = 0;
  private closingTime = 0;
  private landmark: Point = { x: 0, y: 0 };
  private lastMove = 0;
  private restless = 0;

  private add(i: number, x: number, y: number, id: number, weight = 1, radius = 0, mx = x, my = y) {
    const d2 = sq(this.me.x - x) + sq(this.me.y - y);
    if (d2 > sq(50 + 3.8 * i + radius)) return;
    this.dangers[i].push({ x, y, weight, radius, id, mx, my });
    if (weight === 1) {
      this.threats++;
      if (d2 < sq(36 + 3.6 * i + radius)) this.minDanger = min(this.minDanger, i);
    }
  }

  private forecast(x: number, y: number, u: number, v: number, speed: number, life: number,
    owner: number, bounces: number, id: number, grace = 0, homing = 10, fuse = 10, start = 0, weight = 1) {
    const m = this.me, g = this.grid;
    const end = min(N, start + Math.ceil(life * HZ));
    const home = homing < 2;
    let length = 0, nx = 0, ny = 0, follow: Tank | undefined, dest: Point | undefined;
    for (let i = start + 1; i <= end; i++) {
      const t = (i - start) / HZ;
      if (t >= fuse - .00001) {
        if (dist(m, { x, y }) < 90 + 3.6 * i) {
          for (let j = 0; j < 12; j++) {
            const a = j * PI / 6;
            this.forecast(x, y, cos(a), sin(a), 190, .9, owner, 1, id * 20 + 50 + j, 0, 10, 10, i, weight);
          }
        }
        break;
      }
      if (home && t >= homing) {
        if (!dest || i % 3 === 1) {
          let close = 1e8;
          for (const tank of this.ctx.tanks) {
            if (!tank.alive || tank.team === this.ctx.tanks[owner]?.team || tank.camo) continue;
            const d2 = sq(tank.x - x) + sq(tank.y - y);
            if (d2 < close) { close = d2; follow = tank; }
          }
          if (follow) {
            const a = g.cell(x, y), b = g.cell(follow.x, follow.y);
            const ds = g.costs(b);
            dest = ds[a] < 2 ? follow : g.centers[g.adj[a].find(n => ds[n] < ds[a]) ?? b];
          }
        }
        if (dest) {
          const head = atan2(v, u);
          const turn = clamp(wrap(atan2(dest.y - y, dest.x - x) - head), 3.5 / HZ);
          const a = head + turn;
          u = cos(a); v = sin(a); length = 0;
        }
      }
      const bx = x, by = y;
      const live = owner !== m.id || bounces > 0;
      let left = speed / HZ;
      for (let k = 0; k < 4 && left > .00001; k++) {
        if (length <= 0) {
          const cap = home && t >= homing ? left : speed * (end - i + 2) / HZ;
          length = g.cast(x, y, u, v, cap);
          nx = g.nx; ny = g.ny;
        }
        const dd = min(length, left);
        x += dd * u; y += dd * v; left -= dd; length -= dd;
        if (length <= 0) {
          x += nx * .02; y += ny * .02;
          const z = 2 * (u * nx + v * ny);
          u -= z * nx; v -= z * ny;
          if (++bounces > 18) return;
        }
      }
      if (owner !== m.id || (bounces && t + .001 >= grace)) {
        const fuzz = home && t > homing ? min(7, 1 + t * 4) : 0;
        this.add(i, x, y, id, weight, fuzz, live ? bx : x, live ? by : y);
      }
    }
  }

  private hazards() {
    const m = this.me;
    this.minDanger = 99;
    this.threats = 0;
    this.rays.length = 0;
    this.frag = undefined;
    this.nearMine = this.ctx.mines.some(p => dist(m, p) < 220);
    for (const row of this.dangers) row.length = 0;
    let id = 0;
    for (const b of this.ctx.bullets) {
      id++;
      const d = dist(m, b);
      if (b.kind === 'frag' && b.owner === m.id && b.primed) this.frag = b;
      if (d > 683 || b.held === m.id) continue;
      const speed = norm(b.vx, b.vy);
      if (speed < .1) continue;
      if (b.held != null) {
        if (d < 135) for (let i = 1; i <= 10; i++) this.add(i, b.x + b.vx * i / HZ, b.y + b.vy * i / HZ, id, i < 4 ? 1 : .65, i * .75);
        continue;
      }
      this.forecast(b.x, b.y, b.vx / speed, b.vy / speed, speed, b.life, b.owner, b.bounces, id,
        b.grace || 0, b.kind === 'homing' ? .9 - b.age : 10, b.fuse ?? 10);
      if (b.kind === 'frag' && b.owner !== m.id && b.primed && d < 152) {
        const delay = this.ctx.tanks[b.owner]?.cooldown || 0;
        for (let i = 1; i <= 14; i++) if (i / HZ > delay)
          this.add(i, b.x + b.vx * i / HZ, b.y + b.vy * i / HZ, id, .8, 38);
      }
    }
    for (const t of this.ctx.tanks) {
      if (!t.charging || !t.alive || t.id === m.id) continue;
      const ch = t.charging;
      this.rays.push({ tick: max(1, Math.round(ch.left * HZ)), path: ch.path, r: ch.radius || 2.7 });
      this.minDanger = min(this.minDanger, Math.ceil(ch.left * HZ));
    }
    // Soft forecasts of imminent muzzle fire. Don't rely on dodging after the fact.
    for (const e of this.rivals) {
      const o = e.t;
      if (e.loaded > .23 || e.range > 176 || m.camo || o.camo || o.charging) continue;
      const ahead = abs(wrap(angle(o, m) - o.angle));
      if (ahead > .59 + e.loaded * 3.9) continue;
      const start = Math.ceil(e.loaded * HZ);
      const a = o.angle + clamp(wrap(angle(o, m) - o.angle), e.loaded * 3.9 + .025);
      const u = cos(a), v = sin(a);
      if (this.grid.cast(o.x, o.y, u, v, MUZZLE) < MUZZLE) continue;
      this.forecast(o.x + u * MUZZLE, o.y + v * MUZZLE, u, v, BULLET, .78, o.id, 0, ++id, 0, 10, 10, start,
        (ahead < .23 ? .62 : .35) * (e.loaded < .06 ? 1 : .66));
    }
  }

  private opponents() {
    const m = this.me, g = this.grid, here = g.cell(m.x, m.y);
    const cost = g.costs(here);
    this.friends = []; this.rivals = []; this.bodies = [];
    this.nearby = 9999;
    this.crowd = 0;
    const elapsed = min(.12, (this.tick - this.lastTick) * DT);
    for (const t of this.ctx.tanks) {
      if (!t.alive || t.id === m.id) continue;
      const range = dist(m, t);
      if (range < 246 && !t.camo) this.bodies.push(t);
      if (t.team === m.team) { this.friends.push(t); continue; }
      this.nearby = min(this.nearby, range);
      const route = cost[g.cell(t.x, t.y)] * 64;
      if (!t.camo) {
        if (t.throttle < 0) this.reverseTime[t.id] += elapsed;
        if (t.throttle) this.movingTime[t.id] += elapsed;
      }
      const visible = range < 640 && g.clear(m.x, m.y, t.x, t.y);
      const loaded = ready(t), shield = protectedFor(t);
      const closing = dot(t.vx, t.vy, angle(t, m));
      if (visible && range < 340 || route < 305) this.crowd++;
      let score = .68 * route + .32 * range;
      if (visible) score = range - 82;
      if (t.id === this.target) score -= 62;
      score += abs(wrap(angle(m, t) - m.angle)) * 20;
      if (range < 122 && visible) score -= 100;
      if (t.power === 'rail' || t.power === 'laser') score -= 36;
      if (t.shield) score += 105;
      if (this.movingTime[t.id] > 2.2 && this.reverseTime[t.id] < .13 * this.movingTime[t.id]) score -= 88;
      if (abs(wrap(angle(t, m) - t.angle)) > 1.75 && range < 200) score -= 54;
      if (t.camo) score += 175;
      if (shield > .35 || guard(t)) score += 280;
      if (t.charging || t.power === 'mine' || !t.ammo) score -= 70;
      if (this.friends.some(f => dist(f, t) < 240)) score -= 70;
      this.rivals.push({ t, range, route, loaded, shield, visible, closing, score });
    }
    this.solo = this.friends.length === 0 && this.rivals.length > 1 &&
      this.rivals.every(o => o.t.team === this.rivals[0].t.team);
    this.pressed = this.crowd > 1 && (this.solo || !this.friends.length && this.rivals.length >= 3);
    if (this.solo) {
      for (const a of this.rivals) {
        if (a.visible && a.range < 150) continue;
        let partner = 650;
        for (const b of this.rivals) if (a !== b) partner = min(partner, dist(a.t, b.t));
        a.score += max(0, 370 - partner) * .51;
      }
    }
    this.rivals.sort((a, b) => a.score - b.score);
    this.focus = this.rivals[0];
    this.target = this.focus?.t.id ?? -1;
    this.closingTime = max(0, min(1, (this.time - 86) / 26));
  }

  private navigate() {
    const g = this.grid, m = this.me, e = this.focus;
    const here = g.cell(m.x, m.y);
    let dest: Point = e?.t ?? m;
    this.fleeing = false;
    this.pickup = false;
    let value = 0;
    const dc = g.costs(here);
    for (const p of this.ctx.powerups) {
      const id = g.cell(p.x, p.y);
      const d = dc[id] * 64;
      if (d > min(p.life, 119 - this.time) * 92 + 54) continue;
      const ds = g.costs(id);
      let other = 2000;
      for (const t of this.ctx.tanks) if (t.alive && t.id !== m.id) {
        const their = ds[g.cell(t.x, t.y)] * 64;
        other = min(other, their + (t.team === m.team ? -50 : 20));
      }
      let v = ({
        magnet: 1040, aegis: 940, shield: m.shield ? 160 : 920, rail: 800, camo: 840, homing: 650,
        laser: 355, rapid: 500, scatter: 520, frag: 700, mine: -50
      })[p.type];
      if (m.power === 'mine' && p.type !== 'mine') v += 180;
      if ((guard(m) || this.invuln > 1) && e && e.route < 400) v -= 330;
      if (e && (e.visible || e.range < 130) && e.route < 225) v -= 110;
      if (this.solo && !m.shield && !guard(m) && v > 440) v += 130;
      if (d > other + 50) v -= min(630, (d - other) * 1.75);
      if (p.type !== 'mine' && d < other + 38 && v > 450) v += 115;
      if (dist(m, p) < 53) v += 200;
      if (v - d > value) {
        value = v - d;
        this.pickup = true;
        dest = p;
      }
    }
    const bad = this.rivals.filter(o => o.route < 350 &&
      (o.shield > max(.5, this.invuln) || guard(o.t) || (o.t.camo && o.t.camo.left > 1)));
    if (!this.pickup && e && (bad.length || m.power === 'mine' || this.loaded > .65 && this.invuln < .2)) {
      const threat = bad[0] ?? e;
      if (threat.route < 400 && !guard(m) && this.invuln < .4) {
        const danger = g.costs(g.cell(threat.t.x, threat.t.y));
        let best = -1e5;
        for (let i = 0; i < g.centers.length; i++) {
          if (dc[i] < 2 || dc[i] > 6) continue;
          const v = min(danger[i], 9) * 71 - dc[i] * 39 + 18 * g.adj[i].length;
          if (v > best) { best = v; dest = g.centers[i]; }
        }
        this.fleeing = true;
      }
    }
    // With several opponents and no ally, the first pickup matters more
    // than an early head-on approach through a long tunnel.
    if (this.solo && e && !this.pickup && this.time < 8.12 && !this.fleeing && !m.shield) {
      if (this.opening < 0) {
        const others = this.rivals.map(o => g.costs(g.cell(o.t.x, o.t.y)));
        let best = -1e6;
        for (let i = 0; i < g.centers.length; i++) {
          if (dc[i] > 9 || g.space[i] < .1) continue;
          const c = g.centers[i];
          let nearest = 30;
          for (const ds of others) nearest = min(nearest, ds[i]);
          let value = min(9, nearest - dc[i] * .4) * 27 + g.space[i] * 35 -
            abs(c.x - 640) * .17 - abs(c.y - 320) * .18 - abs(dc[i] - 6) * 10;
          for (const nb of g.adj[i]) value += g.space[nb] * 6;
          if (value > best) { best = value; this.opening = i; }
        }
      }
      if (this.opening >= 0 && !(e.visible && e.range < 130 && e.loaded > .14)) {
        dest = g.centers[this.opening]; this.pickup = true;
      }
    }
    if (this.solo && e && !this.pickup && !this.fleeing && !guard(m) && !m.shield && !m.camo && this.invuln < .42) {
      const close = this.rivals.some(o => o.range < 115 && o.visible && (o.loaded > .18 ||
        abs(wrap(angle(o.t, m) - o.t.angle)) > 1.36) && this.loaded < .2);
      const lowSpace = g.space[here] < -.52;
      const enemies = this.rivals.map(o => g.costs(g.cell(o.t.x, o.t.y)));
      if (!close && (this.pressed || lowSpace && this.nearby < 218 || this.nearby < 170 && this.loaded > .36)) {
        // Move along the edge of the group. Compare the two nearest
        // approach routes so that increasing one gap cannot hide a flank.
        let best = -1e6;
        for (let id = 0; id < g.centers.length; id++) {
          const steps = dc[id];
          if (steps < 2 || steps > 6) continue;
          let first = 50, second = 50;
          for (const ds of enemies) {
            const d = ds[id];
            if (d < first) { second = first; first = d; }
            else second = min(second, d);
          }
          const c = g.centers[id];
          const value = 33 * min(7, first) + 26 * min(9, second) - steps * 19 + 34 * g.space[id] -
            abs(wrap(angle(m, c) - m.angle)) * 5 - abs(c.x - 640) * .03 - abs(c.y - 320) * .03;
          if (value > best) { best = value; dest = c; }
        }
        this.fleeing = true;
      }
    }
    let last = here;
    const end = g.cell(dest.x, dest.y), cost = g.costs(end);
    this.waypoint2 = undefined;
    if (end === here) { this.waypoint = dest; return; }
    let next = g.centers[here], stop = false;
    for (let step = 0; step < 6 && last !== end; step++) {
      let k = last, v = Infinity;
      for (const candidate of g.adj[last]) {
        if (cost[candidate] >= cost[last]) continue;
        const c = g.centers[candidate];
        let n = dist(c, dest) + abs(wrap(angle(m, c) - m.angle)) * 6 - 18 * g.space[candidate];
        if (this.pressed || this.fleeing) {
          for (const q of this.rivals) if (q.range < 320) n += max(0, 214 - dist(q.t, c)) * .86;
        }
        for (const mine of this.ctx.mines) if (dist(c, mine) < 35 && !m.aegis) n += 300;
        if (n < v) { v = n; k = candidate; }
      }
      const p = k === end ? dest : g.centers[k];
      const ok = g.clear(m.x, m.y, p.x, p.y, 23.2);
      if (stop || (!ok && step > 0)) {
        this.waypoint2 = p; break;
      }
      if (!ok && step === 0) {
        const center = g.centers[here];
        if (dist(m, center) > 15) {
          next = { x: center.x * .87 + p.x * .13, y: center.y * .87 + p.y * .13 };
          this.waypoint2 = p; break;
        }
        stop = true;
      }
      next = p; last = k;
    }
    this.waypoint = next;
  }

  // Seek a shot which covers a section of corridor, or crosses several likely
  // target positions. The cost of turning depends on when the gun is ready.
  private rayScore(a: number, save: Aim, immediate: boolean) {
    const m = this.me, g = this.grid, rail = m.power === 'rail', laser = m.power === 'laser';
    const u0 = cos(a), v0 = sin(a);
    if (!rail && g.cast(m.x, m.y, u0, v0, MUZZLE) <= MUZZLE) return;
    let x = m.x + MUZZLE * u0, y = m.y + MUZZLE * v0, u = u0, v = v0, travel = 0;
    const delay = max(this.loaded, abs(wrap(a - m.angle)) / 3.9);
    const limit = rail ? 1500 : laser ? 1400 : 490;
    let score = 0, range = 0, target = -1, eta = 0, unsafe = 0;
    for (let j = 0; j <= (rail ? 0 : laser ? 6 : 4); j++) {
      const l = rail ? limit : g.cast(x, y, u, v, limit - travel);
      const nx = g.nx, ny = g.ny;
      if (j > 0) {
        const dx = m.x - x, dy = m.y - y;
        const h = clamp(dx * u + dy * v - l * .5, l * .5) + l * .5;
        const d = sq(dx - h * u) + sq(dy - h * v);
        if (d < 625 && (laser || travel + h < 180) && this.invuln < (travel + h) / 140 + .1) {
          if (laser && d < 540) unsafe = 2;
          else if (!laser && travel + h < 85) unsafe = max(unsafe, 1.4);
          else if (!laser && travel + h < 154) unsafe = max(unsafe, .24);
        }
      }
      for (const f of this.friends) {
        const dx = f.x - x, dy = f.y - y, proj = dx * u + dy * v;
        const h = max(0, min(proj, l));
        const d2 = sq(dx - h * u) + sq(dy - h * v);
        if (d2 < sq(rail ? 42 : 26) && (rail || laser || travel + h < 230)) unsafe = max(unsafe, rail || laser || travel + h < 100 ? 2 : .68);
      }
      for (const e of this.rivals) {
        const o = e.t;
        if (o.camo && o.camo.left < 4.7) continue;
        const dx = o.x - x, dy = o.y - y;
        const proj = dx * u + dy * v;
        if (proj < -55 || proj > l + 55 || abs(dx * v - dy * u) > 65) continue;
        const hit = max(0, min(l, proj)), len = travel + hit;
        const tt = rail ? .45 : laser ? .35 : max(0, (len - 18) / (m.power === 'homing' ? 161 : 140));
        const t = delay + tt;
        if (!rail && !laser && o.magnet && o.magnet > t - .15) continue;
        if ((o.aegis || 0) > t + .04) continue;
        const reach = rail ? 29 : 20;
        const mult = min(.31, .62 * t);
        const diff = abs(dx * v - dy * u);
        const past = abs(proj - hit);
        const ex = dx + o.vx * mult, ey = dy + o.vy * mult, eh = max(0, min(l, ex * u + ey * v));
        const lead = norm(ex - u * eh, ey - v * eh);
        const raw = norm(diff, past);
        const offset = min(raw, lead + 3, .45 * (lead + raw));
        if (offset > reach + 19) continue;
        const center = max(0, 1 - sq(offset / (reach + 19)));
        let quality = .58 * center + .27 * max(0, 1 - sq(raw / (reach + 6))) + .15 * max(0, 1 - sq(lead / (reach + 6)));
        if (quality < .12) continue;
        const across = abs(cos(o.angle) * v - sin(o.angle) * u);
        if (!rail && !laser) {
          quality *= 1 / (1 + tt * .65);
          if (tt < .3) quality *= 1.18 + .9 * (.3 - tt);
          if (tt < .18 && raw < 16) quality += .55;
          if (tt < .52 && across < .45 && raw < 14) quality += .25;
          if (j > 0) quality *= .9;
          if (quality > .15 && !j && diff < 19 && (abs(u) < .28 || abs(v) < .28)) {
            const hcell = g.cell(o.x, o.y), mask = g.edges[hcell];
            const closed = abs(u) > .8 ? (mask & 5) === 5 : (mask & 10) === 10;
            const c = g.centers[hcell];
            const da = abs((c.x - x) * v - (c.y - y) * u);
            if (closed && da < 12) quality += .32 * (1 - da / 13);
          }
          if (o.kit?.type === 'magnet') quality *= .38;
          if (guard(o)) quality *= .8;
          if (m.power === 'frag' && len > 70 && len < 325) quality *= 1.38;
        } else {
          quality *= 1.1 - .27 * across;
          if (raw < reach - 6 && across < .38) quality += .3;
        }
        if (quality > score) {
          score = quality; range = len; target = o.id; eta = tt;
        }
      }
      if (l + travel >= limit) break;
      travel += l;
      x += l * u + nx * (laser ? .03 : .02); y += l * v + ny * (laser ? .03 : .02);
      const n = 2 * (nx * u + ny * v);
      u -= nx * n; v -= ny * n;
    }
    score -= unsafe;
    if (score <= 0) return;
    const change = abs(wrap(a - m.angle));
    const merit = immediate ? score - .015 * change / TURN : score / (1 + .98 * delay) - .022 * change;
    if (merit > save.merit) {
      save.a = a; save.merit = merit; save.quality = score;
      save.range = range; save.eta = eta; save.target = target;
    }
  }

  // Compare the immediate firing angles against a set of fast evasions.
  // The least constrained escape and the number of safe replies both matter.
  private duel(victim: Enemy, now: Aim) {
    const m = this.me, o = victim.t, g = this.grid;
    const d = victim.range;
    if (!victim.visible || d > 139 || o.camo || victim.shield > .08 || o.kit?.type === 'magnet' || m.power === 'scatter' ||
      m.power === 'laser' || m.power === 'rail' || this.friends.some(f => dist(m, f) < d + 12)) return;
    const center = angle(m, o);
    const offset = wrap(center - m.angle);
    if (abs(offset) > .13 + 30 / d) return;
    const horizon = d < 84 ? 16 : 22;
    const control = clamp(offset / TURN);
    const choices = [control, -1, 1, 0];
    const speed = m.power === 'homing' ? 161 : BULLET;
    const opponentReady = max(victim.loaded, (abs(wrap(center + PI - o.angle)) - .24) / 3.9);
    const protectedNow = this.invuln > .32 || m.shield || guard(m) || !!m.camo;
    const aggressive = protectedNow || opponentReady > .16;
    let best = -1e4, aim = 0, forced = 0, escape = 0;
    const px = this.futureX, py = this.futureY;
    const path = { x: o.x, y: o.y, a: o.angle, c: cos(o.angle), s: sin(o.angle) };
    for (let k = 0; k < 9; k++) {
      path.x = o.x; path.y = o.y; path.a = o.angle; path.c = cos(path.a); path.s = sin(path.a);
      const turn = (k % 3) - 1, drive = k < 3 ? 1 : k < 6 ? -1 : 0;
      for (let i = 0; i < horizon; i++) {
        if (!o.charging || o.charging.left < i / HZ) {
          if (i === 0) {
            g.advance(path, o.steer, o.throttle);
            for (let q = 1; q < 4; q++) g.advance(path, turn, drive);
          } else g.arc(path, turn, drive, i < 7);
        }
        const j = k * 24 + i;
        px[j] = path.x; py[j] = path.y; this.futureC[j] = path.c; this.futureS[j] = path.s;
      }
    }
    for (let k = 0; k < 4; k++) {
      if (k > 0 && abs(choices[k] - control) < .02) continue;
      const a = m.angle + choices[k] * TURN;
      const u = cos(a), v = sin(a);
      const length = g.cast(m.x, m.y, u, v, d + 75);
      if (length < MUZZLE + .38) continue;
      let hits = 0, nearest = -100, total = 0;
      for (let j = 0; j < 9; j++) {
        let gap = 80;
        for (let i = 0; i < horizon; i++) {
          const s = min(length, MUZZLE + speed * (i + 1) / HZ);
          const c = j * 24 + i;
          const dx = m.x + u * s - px[c], dy = m.y + v * s - py[c];
          if (abs(dx) + abs(dy) < 66) gap = min(gap, nearTank(dx, dy, this.futureC[c], this.futureS[c]));
          if (gap < -5 || s === length) break;
        }
        if (gap < -.32) hits++;
        total += clamp((4 - gap) / 8);
        nearest = max(nearest, gap);
      }
      const score = hits * 3 + total * .85 - min(26, nearest) * .21 - abs(wrap(center - a)) * 1.2;
      if (score > best) { best = score; aim = a; forced = hits; escape = nearest; }
    }
    if (best < -1e3) return;
    const gunOn = forced >= 8 || forced >= 6 && escape < 4 || d < 65 && forced >= 4;
    const closing = victim.closing + dot(m.vx, m.vy, center);
    if (gunOn) {
      this.shot = true; now.a = aim;
      now.quality = 1.5; now.eta = max(0, (d - 46) / speed); now.range = d - 28; now.target = o.id;
      return;
    }
    if (now.target === o.id && now.range < d + 25 && forced >= 3) now.a = aim;
    if (!aggressive && d < 91 && forced >= 5 && !m.camo) { this.shot = true; now.a = aim; }
    if (this.shot && now.target === o.id && now.range < d + 30) {
      const chase = aggressive && (closing > 12 || d < 105 || protectedNow);
      if (chase && d > 66 && forced < 8 && (closing > 20 || opponentReady > .29 || protectedNow)) this.shot = false;
      if (!chase && d >= 88 && forced < 5 && closing > 42 && opponentReady > .09) this.shot = false;
      if (forced < 2 && d > 85) this.shot = false;
    }
    if (!this.shot && aggressive && d < 125) {
      this.aim.a = center; this.aim.quality = max(.94, this.aim.quality);
      this.aim.target = o.id;
    }
  }

  private futureX = new Float64Array(216);
  private futureY = new Float64Array(216);
  private futureC = new Float64Array(216);
  private futureS = new Float64Array(216);

  private gun() {
    const m = this.me, g = this.grid;
    const e = this.focus;
    this.aim = { a: angle(m, this.waypoint), quality: 0, merit: 0, range: 0, eta: 0, target: -1 };
    this.shot = false;
    this.fireSteer = 0;
    this.cooling = this.loaded;
    if (!e || m.charging) return;
    if (this.frag && m.cooldown <= DT) {
      const f = this.frag;
      const d = dist(f, m);
      const direct = g.clear(f.x, f.y, m.x, m.y);
      const safe = d > 113 || this.invuln > .72 || (!direct && d > 73);
      let close = false, coming = false;
      for (const en of this.rivals) {
        const t = en.t;
        const sep = dist(f, t);
        if (en.shield > .22 || t.camo || sep > 202) continue;
        const approach = dot(f.vx, f.vy, angle(f, t)) + dot(t.vx, t.vy, angle(t, f));
        if (approach > 28 && g.clear(f.x, f.y, t.x, t.y)) coming = true;
        if (sep < (approach > 65 ? 51 : 74) && g.clear(f.x, f.y, t.x, t.y, 4)) close = true;
      }
      const ally = this.friends.some(t => dist(t, f) < 89 && g.clear(t.x, t.y, f.x, f.y, 4));
      this.shot = !ally && safe && (close || (!coming && d > 175 && this.nearby < 248) || (f.fuse ?? 0) < .17);
      if (this.shot) {
        this.cooling = .46;
        if (d < 236 && this.invuln < 1) {
          for (let j = 0; j < 12; j++)
            this.forecast(f.x, f.y, cos(j * PI / 6), sin(j * PI / 6), 190, .9, m.id, 1, -21 - j);
        }
      }
      return;
    }
    if (m.power === 'mine') {
      this.shot = m.cooldown <= DT && !m.camo && !this.friends.some(f => dist(f, m) < 74);
      return;
    }
    const beam = m.power === 'laser' || m.power === 'rail';
    if (this.nearby > 480 && !beam) return;
    if (this.loaded > .39 && !beam && this.nearby > 165) return;
    let direct = false;
    for (const o of this.rivals) {
      if (o.t.camo || o.range > 480 && !beam) continue;
      const t = o.t;
      const a = angle(m, t);
      if (o.visible || m.power === 'rail') {
        direct = true;
        if (o === e) this.aim.a = a;
        this.rayScore(a, this.aim, false);
        const dt = beam ? .25 : min(.38, o.range * .004);
        this.rayScore(atan2(t.y + t.vy * dt - m.y, t.x + t.vx * dt - m.x), this.aim, false);
        this.rayScore(a - .09, this.aim, false); this.rayScore(a + .09, this.aim, false);
      }
      if (o === e && m.power !== 'rail') {
        const cx = (t.x >> 6) * 64, cy = (t.y >> 6) * 64;
        this.rayScore(atan2(cy + 32 - m.y, cx + 32 - m.x), this.aim, false);
        for (let k = -1; k <= 2; k++) {
          this.rayScore(atan2(t.y - m.y, 2 * (cx + 64 * k) - t.x - m.x), this.aim, false);
          this.rayScore(atan2(2 * (cy + 64 * k) - t.y - m.y, t.x - m.x), this.aim, false);
        }
      }
    }
    if (m.power !== 'rail' && this.loaded < .32 && this.nearby < 366 && performance.now() < this.until - 1) {
      const n = direct && this.aim.quality > .55 ? 8 : 15;
      for (let j = -n; j <= n; j++) this.rayScore(m.angle + j * .082, this.aim, false);
    }
    if (this.loaded > DT + .000001) return;
    const now: Aim = { a: m.angle, quality: 0, merit: 0, range: 0, eta: 0, target: -1 };
    this.rayScore(m.angle, now, true);
    this.rayScore(m.angle - TURN, now, true);
    this.rayScore(m.angle + TURN, now, true);
    if (abs(wrap(this.aim.a - m.angle)) < TURN) this.rayScore(this.aim.a, now, true);
    // At long range, the opponent usually has time to dodge the first
    // shell. Keep the gun loaded to punish a close turn or a missed shot.
    const reserve = m.ammo + (this.time >= 60 ? 4 : this.time >= 40 ? 2 : this.time >= 20 ? .7 : 0);
    let threshold = .355 + max(0, 9 - reserve) * .058;
    if (now.range > 180) threshold += .034;
    if (now.range > 290) threshold += .05;
    if (m.power === 'scatter') {
      threshold += .045 + max(0, 7 - reserve) * .063;
      if (m.ammo <= 3 && now.range > 84 && this.time < 60) threshold += .28;
    }
    if (now.eta < .36) threshold -= .13;
    if (this.time >= 69.99) threshold = .29 - this.closingTime * .063;
    if (m.powerShots || m.power === 'rapid') threshold = .225;
    if (m.ammo <= 2 && this.time < 52 && !m.powerShots) threshold += .10;
    if (beam) threshold = m.powerTime > 1 ? .77 : .29;
    if (m.camo && m.camo.left > .32) threshold = max(threshold, 1.15);
    const q = now.quality;
    const prefer = q >= this.aim.merit * .92 || q > .86 || (q > .45 && abs(wrap(this.aim.a - m.angle)) > .7);
    this.shot = q >= threshold && prefer;
    if (this.shot && m.power === 'laser' && now.eta && this.invuln <= .45 && this.minDanger <= 17) this.shot = false;
    if (this.shot && !m.powerShots && m.power !== 'rapid' && now.target >= 0) {
      const victim = this.ctx.tanks[now.target];
      const facing = abs(wrap(angle(victim, m) - victim.angle));
      const d = dist(victim, m);
      const edge = max(victim.cooldown, (facing - .22) / 3.9);
      const closing = dot(victim.vx, victim.vy, angle(victim, m)) + dot(m.vx, m.vy, angle(m, victim));
      if (d > 76 && d < 155 && now.range < 160 && now.eta > .18 && edge > .23 && closing > 55 &&
        !victim.shield && !m.shield && this.minDanger > 6) this.shot = false;
      if (now.range > 150 && this.time - this.prevFire < .74 && abs(wrap(now.a - this.prevAngle)) < .138 &&
        reserve < 9 && q < .82) this.shot = false;
    }
    if (this.nearby < 140 && performance.now() < this.until - .62) {
      for (const rival of this.rivals) {
        if (rival.range >= 140 || !rival.visible || abs(wrap(angle(m, rival.t) - m.angle)) > .75) continue;
        this.duel(rival, now); break;
      }
    }
    if (m.power === 'homing' && !this.shot && !m.camo && abs(wrap(m.angle - angle(m, this.waypoint))) < .26 &&
      g.cast(m.x, m.y, cos(m.angle), sin(m.angle), 113) > 111 && e.shield < 1) this.shot = true;
    if (beam && (this.minDanger < 16 && this.invuln < .6 && !m.shield || this.nearby < 95 && e.loaded < .3 && e.visible)) this.shot = false;
    if (!this.shot) return;
    this.cooling = beam ? (m.power === 'laser' ? .81 : .91) : m.power === 'rapid' ? .13 : .46;
    this.fireSteer = clamp(wrap(now.a - m.angle) / TURN);
    if (beam) return;
    const a = m.angle + this.fireSteer * TURN;
    const x = m.x + MUZZLE * cos(a), y = m.y + MUZZLE * sin(a);
    const volley = m.power === 'scatter' ? min(3, m.ammo) : 1;
    for (let j = 0; j < volley; j++) {
      const dir = a + (m.power === 'scatter' ? (j - 1) * .17 : 0);
      this.forecast(x, y, cos(dir), sin(dir), m.power === 'homing' ? 161 : 140, 2, m.id, 0, -1 - j, 0,
        m.power === 'homing' ? .9 : 10);
    }
  }

  // Check the silhouette in local coordinates. Remember an absorbed shell so a
  // single bullet cannot cost the same shield twice during one rollout.
  private hit(p: State, i: number, id: number) {
    if (i / HZ + 1e-6 < this.invuln && id !== -9) return;
    if (id === -9 && (this.me.aegis || 0) > i / HZ + .00001) return;
    if (p.used === id) return;
    if (this.me.shield && p.used === 0) {
      p.used = id;
      p.loss += (this.nearby < 115 && this.loaded < .13 ? 158 : 302) * (62 - i) / 62;
      return;
    }
    p.hit = i;
    p.loss += 18000 - 175 * i;
  }

  private check(p: State, i: number, ox: number, oy: number, oa: number) {
    const x = p.x, y = p.y, c = p.c, s = p.s;
    if (this.nearMine) for (const mine of this.ctx.mines) {
      if (mine.armIn > i / HZ || mine.life < i / HZ) continue;
      const d = sq(x - mine.x) + sq(y - mine.y);
      if (d < sq(22.4)) this.hit(p, i, -9);
      else if (d < sq(29)) p.danger += .62;
    }
    for (const beam of this.rays) if (i === beam.tick) {
      for (let j = 1; j < beam.path.length; j++) {
        const a = beam.path[j - 1], b = beam.path[j];
        if (sweepTank(a.x, a.y, b.x - a.x, b.y - a.y, { x, y, angle: p.a }, beam.r + .55) !== null) {
          this.hit(p, i, -9); break;
        }
      }
    }
    if (this.invuln > i / HZ + .00001) return;
    const row = this.dangers[i];
    let pressure = 0;
    for (let n = 0; n < row.length; n++) {
      const b = row[n];
      const dx = b.x - x, dy = b.y - y, d2 = dx * dx + dy * dy;
      if (d2 > sq(46 + b.radius) || p.used === b.id) continue;
      let margin = nearTank(dx, dy, c, s) - b.radius;
      if (i <= 5 && margin < 9 && b.weight === 1) {
        const theta = oa + .5 * (p.a - oa);
        const ddx = (dx + b.mx - ox) * .5, ddy = (dy + b.my - oy) * .5;
        margin = min(margin, nearTank(ddx, ddy, cos(theta), sin(theta)) - b.radius,
          nearTank(dx + (b.mx - b.x) * .25, dy + (b.my - b.y) * .25, c, s) - b.radius);
      }
      if (b.weight < 1) {
        if (margin < 10) pressure += b.weight * (margin < 0 ? 2.5 + (min(-margin, 14) * .29) : (10 - margin) * .21);
        continue;
      }
      if (margin <= .44 + 1e-8) {
        this.hit(p, i, b.id);
        if (p.hit) break;
      } else if (margin < 18) {
        pressure += margin < 1.5 ? 14 - 5 * margin : margin < 5 ? (5 - margin) * 1.25 + .76 : (18 - margin) * .059;
      }
    }
    p.danger += pressure * (1 - .014 * i);
  }

  private move(p: State, steer: number, drive: number, end: number, lock: boolean) {
    const g = this.grid;
    let before = p.step;
    const startX = p.x, startY = p.y;
    for (let i = before + 1; i <= end; i++) {
      const x = p.x, y = p.y, a = p.a;
      if (i === 1 && this.shot && !this.frag && this.me.power !== 'mine') {
        g.advance(p, this.fireSteer, drive);
        for (let q = 1; q < 4; q++) g.advance(p, steer, drive);
      } else if (i < 3 && this.minDanger < 5) {
        for (let q = 0; q < 4; q++) g.advance(p, steer, drive);
      } else g.arc(p, steer, drive, i <= 9);
      if (this.bodies.length) for (const t of this.bodies) {
        const dx = p.x - t.x, dy = p.y - t.y;
        if (dx * dx + dy * dy > 2500) continue;
        const d = norm(dx, dy);
        const r = max(33, max(0, (-dx * p.c - dy * p.s) / d) * 24 + max(10, dot(dx, dy, t.angle) * 24 / d));
        if (d < r && d < norm(x - t.x, y - t.y)) { p.x = x; p.y = y; break; }
      }
      this.check(p, i, x, y, a);
      if (p.hit) break;
    }
    p.step = end;
    p.steer = steer; p.throttle = drive;
    if (!lock && drive && dist(p, { x: startX, y: startY }) < 1.3 * abs(drive) * (end - before)) p.motion += 2.4;
  }

  private utility(p: State) {
    const m = this.me, e = this.focus, t = p.step / HZ;
    const x = p.x, y = p.y;
    let val = 0;
    const dest = this.waypoint;
    const goal = dist(p, dest);
    const progress = dist(m, dest) - goal;
    const nav = angle(p, dest);
    const navError = abs(wrap(nav - p.a));
    const err = min(navError, PI - navError);
    const readyIn = max(0, this.cooling - t);
    const good = this.invuln > t + .23 || guard(m);
    const aim = this.aim;
    const hunting = this.pickup || this.fleeing;
    let walk = hunting ? 1.08 : 1;
    let aimBonus = 0;
    if (e) {
      const fighting = e.visible || aim.quality > .24 || e.range < 145 && e.route < 186;
      if (!hunting && fighting) walk = good || m.camo || m.shield ? .65 : .37;
      if (this.fleeing && e.visible && this.invuln < .1 && m.power !== 'mine') walk = this.pressed ? 1.12 : .78;
      const attack = e.t;
      const toward = angle(p, attack);
      let look = toward;
      if (aim.quality > .08 && t < .57 && !this.shot) {
        const foe = this.ctx.tanks[aim.target];
        look = aim.a;
        if (foe && abs(wrap(look - angle(m, foe))) < .37)
          look += wrap(angle(p, foe) - angle(m, foe));
      }
      const turn = abs(wrap(p.a - look));
      const attackTime = readyIn < .18 ? 1 : .54;
      if (fighting || m.power === 'rail') {
        const wantAim = (hunting ? .59 : 1) * (m.power === 'mine' ? .09 : 1) * attackTime;
        aimBonus = wantAim * ((1.52 - min(2.65, turn)) * 14 + 10 * max(0, 1 - turn * 2.8));
        if (aim.quality > .25 && !this.shot && t < .55)
          aimBonus += min(1.12, aim.quality) * max(0, 1 - turn * 6) * 13 * attackTime;
      } else if (!hunting && e.route < 300) aimBonus = 6 * cos(p.a - toward);
    }
    if (!e) walk = 0;
    else if (!hunting && this.closingTime > 0) {
      walk += this.closingTime * (e.range > 120 ? .54 : .25);
      if (!e.visible && e.range > 105) aimBonus *= 1 - this.closingTime * .5;
    }
    if (this.restless && !this.fleeing) walk += .76 * this.restless;
    val += walk * (progress - min(1, goal / 28) * err * 14);
    if (e && !this.fleeing && !this.pickup && (e.route < 305 || e.visible) && !m.camo) {
      const facing = cos(wrap(angle(p, e.t) - p.a));
      val += facing * (e.range < 195 ? 16 : 11);
      if (facing < 0 && e.range < 200 && !good && !m.shield)
        val += facing * max(0, 217 - dist(p, e.t)) * .27;
    }
    if (!p.firstDrive && abs(p.firstSteer) < .04)
      val -= 2.4 + this.restless * (this.fleeing ? 3 : 12);
    if (this.restless && (!e?.visible || this.pickup)) val += min(36, dist(m, p)) * .45 * this.restless;
    if (this.waypoint2 && goal < 49) {
      val += walk * .75 * (dist(dest, this.waypoint2) - dist(p, this.waypoint2));
    }
    if (this.pickup && !this.waypoint2 && goal < 25) val += 42;
    if (e && e.route > 225 && !this.fleeing && !this.pickup && !e.visible) {
      val += .075 * progress + 7 * cos(wrap(nav - p.a));
    }
    val += aimBonus;
    if (e && !good && !m.camo && !m.shield && this.nearby < 295) {
      const here = this.grid.cell(x, y);
      const room = this.grid.space[here];
      val += room * (this.pressed ? 13 : this.solo ? 8 : 3.5) * (this.pickup ? .4 : 1);
      if (this.pressed && !hunting) {
        for (const z of this.rivals) if (e !== z && z.range < 340) val -= max(0, 252 - dist(z.t, p)) * .42;
      }
    }
    if (e && !good && e.range < 245 && !m.camo && e.route < 390) {
      const g = this.grid;
      const cell = g.cell(x, y);
      const edges = g.edges[cell];
      let freedom = 0;
      if (edges) {
        const l = x - 64 * (x >> 6), t = y - 64 * (y >> 6);
        const lowX = (edges & 8) ? l : 70, highX = (edges & 2) ? 64 - l : 70;
        const lowY = (edges & 1) ? t : 70, highY = (edges & 4) ? 64 - t : 70;
        const xRoom = min(lowX, highX), yRoom = min(lowY, highY);
        const corner = max(0, 48 - xRoom) * max(0, 48 - yRoom) / 25;
        const narrow = (edges & 5) === 5 || (edges & 10) === 10;
        freedom -= corner * .83;
        if (narrow) freedom -= 8;
        if (g.adj[cell].length === 1) freedom -= 26;
        const rx = p.c > 0 ? lowX : highX, ry = p.s > 0 ? lowY : highY;
        const back = max(0, 44 - rx) * abs(p.c) + max(0, 44 - ry) * abs(p.s);
        if (e.loaded < t + .18) freedom -= back * .48;
      }
      const closing = max(0, 1 - e.range / 265);
      val += freedom * (.45 + .78 * closing) * (hunting ? .6 : 1);
    }
    for (const en of this.rivals) {
      if (en.range > 340 || en.t.camo && en.t.camo.left < 4) continue;
      const o = en.t;
      const dx = o.x - x, dy = o.y - y, d = norm(dx, dy);
      if (d > 225) continue;
      const face = atan2(dy, dx);
      const myTurn = abs(wrap(face - p.a));
      const hisTurn = abs(wrap(face + PI - o.angle));
      const exposed = this.grid.clear(x, y, o.x, o.y, 5.65);
      const theirSafe = en.shield > t + .12 || guard(o);
      const advantage = good && !theirSafe || m.shield && !o.shield && !theirSafe || !!m.camo && !theirSafe;
      const enemyTime = max(0, en.loaded - t, (hisTurn - .14) / 3.9 - min(.25, t * .5));
      const ourTime = max(readyIn, (myTurn - .12) / 3.9);
      const margin = enemyTime - ourTime;
      if (exposed) {
        const vulnerability = advantage ? .12 : m.shield ? .6 : 1;
        let threat = max(0, 170 - d) * .25 + max(0, 127 - d) * .65 + max(0, 85 - d) * 1.28;
        threat *= max(.14, 1 - enemyTime * 2.1);
        if (en.loaded < t + .12 && hisTurn < .55 && d < 135) threat += max(0, 135 - d) * .49;
        if (theirSafe || this.fleeing) threat += max(0, 205 - d) * .54;
        const winnable = margin > .04 && ourTime < .23 && !theirSafe;
        if (myTurn > 1.2 && d < 154 && en.loaded < t + .23) threat += .38 * (154 - d);
        if (winnable) threat *= .4;
        // A tank aiming at us is particularly dangerous when a wall
        // prevents reversing and our tracks run parallel to the shot.
        if (!advantage && en.loaded < t + .16 && hisTurn < .84 && d < 160) {
          const aligned = abs(cos(myTurn));
          const blocked = this.grid.cast(x, y, -p.c, -p.s, 78, 19);
          const cutoff = max(0, 78 - blocked);
          const center = max(0, 1 - hisTurn / .84);
          threat += center * max(0, 160 - d) * .76 * (.32 + aligned * .68) * (winnable ? .42 : 1);
          if (myTurn < 1.2) threat += center * aligned * cutoff * .88;
          if (readyIn > .10 && aligned > .7) threat += 33 * (aligned - .7) * center;
        }
        val -= vulnerability * threat;
        if (!theirSafe && !this.fleeing && m.power !== 'mine' && myTurn < 1.3) {
          const aligned = max(0, 1 - myTurn * 1.45);
          const chase = (advantage ? 1.92 : winnable ? 1.44 : .32) + .23 * this.closingTime;
          val += aligned * (10 + max(0, 159 - d) * chase) * max(.25, 1 - readyIn * 1.5);
          if (d < 88 && ourTime < .06 && enemyTime > .05) val += 35;
          if ((advantage || winnable) && ourTime < .1 && d < 105) val += max(0, 105 - d) * .84;
        }
      } else if (!advantage && d < 95 && hisTurn < .8 && ourTime > enemyTime) val -= (95 - d) * .28;
    }
    for (const f of this.friends) {
      if (dist(p, f) < 95) val -= (95 - dist(p, f)) * .42;
    }
    return val;
  }

  // Reuse search nodes between observations. Ancestry is needed only until
  // the controls of the winning branch have been copied out.
  private pool: State[] = [];
  private usedNodes = 0;
  private branch(s: State, steer: number, drive: number) {
    let p = this.pool[this.usedNodes++];
    if (!p) {
      p = {
        x: 0, y: 0, a: 0, c: 0, s: 0, danger: 0, hit: 0, loss: 0, used: 0, motion: 0, score: 0, rank: 0, safety: 0,
        firstSteer: 0, firstDrive: 0, steer: 0, throttle: 0, step: 0, parent: s
      };
      this.pool.push(p);
    }
    p.x = s.x; p.y = s.y; p.a = s.a; p.c = s.c; p.s = s.s;
    p.danger = s.danger; p.hit = 0; p.loss = s.loss; p.used = s.used;
    p.motion = s.motion; p.score = s.score; p.rank = 0; p.safety = 0;
    p.firstSteer = s.step ? s.firstSteer : steer;
    p.firstDrive = s.step ? s.firstDrive : drive;
    p.steer = steer; p.throttle = drive; p.step = s.step; p.parent = s;
    return p;
  }

  private next(s: State, steer: number, drive: number, end: number) {
    const p = this.branch(s, steer, drive);
    this.move(p, steer, drive, end, false);
    if (s.throttle * drive < 0) p.motion += s.step ? 1.15 : 1.8;
    if (s.steer * steer < 0) p.motion += .65;
    if (!p.hit) {
      const value = this.utility(p);
      const w = 1 / (1 + end * .092);
      p.score += w * value;
      p.rank = p.score * .42 + value * (.4 + w) - p.motion - p.danger * 6.0 - p.loss;
      p.safety = p.danger * 2.2 + p.loss - .08 * dist(p, this.me) + p.motion * .18;
      if (this.threats && end < 36 && this.invuln < end / HZ + .2) {
        let exposure = 0;
        for (let i = end + 3; i <= end + 12; i += 3) {
          const row = this.dangers[i];
          for (let k = 0; k < row.length; k++) {
            const b = row[k];
            const d2 = sq(p.x - b.x) + sq(p.y - b.y);
            if (d2 < 1296 && b.id !== p.used) exposure += (36 - sqrt(d2)) * b.weight * (.52 - .031 * (i - end));
          }
        }
        p.rank -= exposure;
        p.safety += exposure * .64;
      }
    } else p.rank = s.score * .01 - p.loss;
    return p;
  }

  // When all tactically attractive drives intersect a shell, widen the
  // search in pose space. This pass cares about a route out, not the target.
  private rescue(start: State, best: State) {
    const goal = min(48, max(21, (best.hit || 13) + 10));
    let beam = [start];
    for (let end = 2; end <= goal;) {
      const next: State[] = [];
      let partial = false;
      for (const s of beam) {
        for (let k = 0; k < 9; k++) {
          const steer = (k % 3) - 1, drive = k < 3 ? 1 : k < 6 ? -1 : 0;
          const p = this.branch(s, steer, drive);
          this.move(p, steer, drive, end, true);
          if (p.hit) {
            if (best.hit && p.hit > best.hit) best = p;
            continue;
          }
          let danger = p.danger;
          for (let i = end + 2; i <= min(N, end + 15); i += 3) {
            const items = this.dangers[i];
            for (let j = 0; j < items.length; j++) {
              const b = items[j];
              const d = sq(p.x - b.x) + sq(p.y - b.y);
              if (d < 2116 && p.used !== b.id) danger += (46 - sqrt(d)) * b.weight / (i - end + 2.5);
            }
          }
          p.rank = -danger - p.loss + dist(p, start) * .03;
          next.push(p);
        }
        if (performance.now() > this.until + .24) { partial = true; break; }
      }
      if (!next.length) break;
      next.sort((a, b) => b.rank - a.rank);
      const pick = next[0];
      if (end > (best.hit || best.step) && (best.hit || pick.loss <= best.loss)) best = pick;
      if (partial || end === goal) break;
      beam = [];
      const radius = end < 5 ? 17 : end < 11 ? 48 : end < 20 ? 89 : 155;
      for (const p of next) {
        let fresh = true;
        for (const b of beam) if (sq(p.x - b.x) + sq(p.y - b.y) + sq((p.a - b.a) * 18) < radius) { fresh = false; break; }
        if (fresh) beam.push(p);
        if (beam.length >= 21) break;
      }
      end = min(goal, end + (end < 8 ? 3 : end < 18 ? 4 : 6));
    }
    return best;
  }

  private plan(): Order {
    this.usedNodes = 0;
    const m = this.me;
    let ticks = this.nearby < 93 && m.cooldown < .06 || this.minDanger <= 2 ? 2 : this.nearby < 255 || this.minDanger < 23 || this.rays.length ? 4 : 8;
    if (this.cooling > DT && this.cooling < ticks / 120) ticks = max(1, Math.ceil(this.cooling * 120 - .0001) - 1);
    if (this.shot && !this.frag && (m.power === 'laser' || m.power === 'rail')) return { ticks: 5, steer: this.fireSteer, throttle: 0 };
    const e = this.focus;
    if (m.charging) return { ticks: max(1, min(6, Math.round(m.charging.left * 120))), steer: 0, throttle: 0 };
    const nav = wrap(angle(m, this.waypoint) - m.angle);
    const clearRoad = this.restless > .7 && (!e?.visible || this.pickup) && e && e.range > 115 && !this.fleeing && this.aim.quality < .56;
    if (this.minDanger > 33 && !this.nearMine && (clearRoad || (this.nearby > 270 && this.aim.quality < .12)) && !this.shot && m.stuck < .16) {
      let reverse = abs(nav) > (this.nearby < 350 && !this.pickup ? 2.55 : 1.91);
      const turn = reverse ? wrap(nav - PI) : nav;
      if (dist(m, this.waypoint) < 45) ticks = 5;
      const steer = clamp(turn / (TURN * ticks));
      const throttle = (reverse ? -1 : 1) * (abs(turn) > 1.12 ? 0 : 1);
      this.escape.length = 0;
      return { ticks, steer, throttle };
    }
    const fresh: State = {
      x: m.x, y: m.y, a: m.angle, c: cos(m.angle), s: sin(m.angle),
      danger: 0, loss: 0, hit: 0, used: 0, motion: 0, score: 0, rank: 0, safety: 0,
      firstSteer: 0, firstDrive: 0, steer: m.steer, throttle: m.throttle, step: 0
    };
    let beam = [fresh], winner = fresh;
    let count = 0;
    const urgent = this.minDanger < 24 || this.rays.length > 0;
    const depths = urgent ? [3, 7, 12, 18, 25, 33, 42, 52, 64] : [3, 8, 14, 21, 30, 39, 50, 62];
    const width = urgent ? 10 : this.minDanger < 45 ? 6 : 4;
    let survival = fresh;
    // Replay the best escape from last time. A narrow safe path can disappear
    // when nearby alternatives look more attractive at the first fork.
    let elapsed = this.tick - this.lastTick;
    for (const cmd of this.escape) {
      if (elapsed >= cmd.ticks) { elapsed -= cmd.ticks; continue; }
      const end = survival.step + Math.round((cmd.ticks - elapsed) / 4);
      elapsed = 0;
      if (end > survival.step && end <= N) survival = this.next(survival, cmd.steer, cmd.throttle, end);
      if (survival.hit) break;
    }
    for (let depth = 0; depth < depths.length; depth++) {
      const end = depths[depth];
      if (depth >= 3 && this.minDanger > 70 && !this.nearMine) break;
      if (depth >= 5 && this.minDanger > 55 && this.threats < 12 && !this.nearMine) break;
      if (depth >= 4 && this.minDanger < 16 && end > 41 && this.threats < 30) break;
      if (depth >= 6 && !this.nearMine && this.threats < 50 && !this.rays.length) break;
      const options: State[] = [];
      let done = false;
      for (const s of beam) {
        const dt = .13 * (end - s.step);
        const nav = wrap(angle(s, this.waypoint) - s.a);
        const dir = abs(nav) > 1.69 ? -1 : 1;
        const turn = clamp(wrap(nav + (dir < 0 ? PI : 0)) / dt);
        let goalAngle = this.aim.a;
        if (this.aim.target >= 0 && !this.shot && this.aim.range < 155) {
          const aimAt = this.ctx.tanks[this.aim.target];
          if (aimAt && abs(wrap(angle(m, aimAt) - goalAngle)) < .25) {
            const lead = min(.145, end / HZ * .79);
            goalAngle = atan2(aimAt.y - s.y + lead * aimAt.vy, aimAt.x - s.x + lead * aimAt.vx);
          }
        }
        const aiming = clamp(wrap(goalAngle - s.a) / dt);
        options.push(this.next(s, turn, dir, end));
        for (let k = 0; k < 3; k++) {
          const drive = k === 0 ? 1 : k === 1 ? -1 : 0;
          for (let u = -1; u <= 1; u++) {
            if (drive === dir && abs(turn - u) < .05) continue;
            if (!drive && u !== 0 && depth > 0 && !urgent) continue;
            options.push(this.next(s, u, drive, end));
          }
          if (e && depth < 3 && this.aim.quality > .1 && abs(aiming) > .06 && abs(aiming) < .95)
            options.push(this.next(s, aiming, drive, end));
        }
        count++;
        if ((count & 1) === 0 && performance.now() > this.until) { done = true; break; }
      }
      options.sort((a, b) => b.rank - a.rank);
      if (!options.length) break;
      winner = options[0];
      if (winner.hit || done) break;
      beam = [];
      const separation = depth === 0 ? 32 : depth < 3 ? 110 : 210;
      for (const op of options) {
        if (op.hit) break;
        let different = true;
        for (const other of beam) {
          if (sq(op.x - other.x) + sq(op.y - other.y) + sq(19 * (op.a - other.a)) < separation) {
            different = false; break;
          }
        }
        if (different) beam.push(op);
        if (beam.length >= (urgent && depth > 0 ? width - 2 : width)) break;
      }
      if (urgent && depth > 0 && depth < depths.length - 1 && beam.length) {
        // Keep routes with space for lateral movement, even if they require
        // turning away from the current target for a moment.
        for (let n = 0; n < 2; n++) {
          let best: State | undefined, low = Infinity;
          for (const p of options) {
            if (p.hit || p.safety >= low) continue;
            let similar = false;
            for (const b of beam) {
              if (sq(p.x - b.x) + sq(p.y - b.y) + sq((p.a - b.a) * 16) < separation * .61) {
                similar = true; break;
              }
            }
            if (!similar) { best = p; low = p.safety; }
          }
          if (!best) break;
          beam.push(best);
        }
      }
    }
    if ((winner.hit && (!survival.hit && survival.step >= winner.hit || survival.hit > winner.hit)) ||
      (winner.loss > survival.loss + 100 && survival.step >= winner.step && winner.step > 1)) winner = survival;
    if (!survival.hit && survival.step >= max(13, winner.step - 4) && survival.loss <= winner.loss &&
      (winner.danger > 6 && survival.danger < winner.danger * .55 && survival.rank > winner.rank - 45)) winner = survival;
    if (winner.hit && performance.now() < this.until - .10) winner = this.rescue(fresh, winner);
    if (winner.hit && this.shot && !this.frag && this.aim.quality < .92 && this.nearby > 91) this.shot = false;
    this.escape = [];
    for (let s: State | undefined = winner; s?.parent; s = s.parent)
      this.escape.unshift({ steer: s.steer, throttle: s.throttle, ticks: 4 * (s.step - s.parent.step) });
    return { ticks, steer: winner.firstSteer, throttle: winner.firstDrive };
  }

  private activate() {
    const m = this.me, k = m.kit;
    if (!k) return false;
    if (this.ctx.powerups.some(p => dist(p, m) < 34 && ['magnet', 'aegis', 'camo'].includes(p.type))) return true;
    if (k.type === 'camo') {
      return !this.shot && (this.nearby < 285 || (this.focus?.route ?? 999) < 375 ||
        this.ctx.bullets.some(b => b.kind === 'homing' && b.owner !== m.id && dist(m, b) < 230));
    }
    if (k.type === 'aegis' && (this.rays.some(b => b.tick < 5) || this.ctx.mines.some(p => dist(m, p) < 33))) return true;
    if (this.invuln > .21) return false;
    if (k.type === 'magnet' && this.ctx.bullets.some(b => dist(m, b) < 56 && (b.owner !== m.id || b.bounces))) return true;
    return this.minDanger < 4 || this.rivals.some(e => e.visible && e.range < 86 && e.loaded < .17);
  }

  override decide(context: PlayerContext): Decision {
    const start = performance.now();
    this.until = start + 2.03;
    this.ctx = context.observe();
    this.me = this.ctx.self;
    this.tick = context.tick;
    this.time = this.ctx.match.elapsed;
    if (dist(this.landmark, this.me) > 29) {
      this.landmark = this.me;
      this.lastMove = this.time;
    }
    this.restless = min(1, max(0, (this.time - this.lastMove - .69) * 1.4));
    if (!this.grid) this.grid = new Maze(this.ctx.map);
    const m = this.me;
    this.invuln = protectedFor(m);
    this.loaded = m.ammo || m.powerShots || this.time >= 70 ? m.cooldown :
      max(m.cooldown, (1 - m.ammoProgress) * ammoRefillInterval(this.time));
    this.opponents();
    this.hazards();
    this.navigate();
    this.gun();
    const cmd = this.plan();
    const use = this.activate() ? 'once' as const : undefined;
    this.lastTick = this.tick;
    if (this.shot) {
      this.prevAngle = m.angle + this.fireSteer * TURN; this.prevFire = this.time;
      if (this.frag || m.power === 'mine') return { segments: [{ ...cmd, fire: 'once', use }] };
      if (cmd.ticks > 1 && cmd.steer !== this.fireSteer)
        return {
          segments: [{ ticks: 1, steer: this.fireSteer, throttle: cmd.throttle, fire: 'once', use },
          { ticks: cmd.ticks - 1, steer: cmd.steer, throttle: cmd.throttle }]
        };
      return { segments: [{ ...cmd, steer: this.fireSteer, fire: 'once', use }] };
    }
    return { segments: [{ ...cmd, use }] };
  }
}
