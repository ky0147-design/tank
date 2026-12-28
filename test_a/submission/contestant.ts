// 迷宫坦克。距离用 px，时间用秒。短期运动规划的一个采样间隔是 4 个物理帧。
import { AbstractPlayer } from '../players/abstract-player.ts';
import { CONTEST_PROFILE, WEAPONS } from '../rules.ts';
import type { Decision, DecisionSegment, PlayerContext } from '../players/types.ts';
import type { BotContext } from './types.ts';
import type { Point, ReadonlyGameMap, TankPose, PowerupType } from '../types.ts';

type Tank = BotContext['self'];
type Shell = BotContext['bullets'][number];
const PI = Math.PI, TAU = 2 * PI;
const { abs, min, max, sqrt, atan2, sin, cos, floor, round } = Math;
const INF = 1e6, R = 5.7, MUZZLE = 27.75;
const DT = 1 / 30, ROT = CONTEST_PROFILE.turn * DT, STEP = CONTEST_PROFILE.speed * DT;
const H = 54;
const TURN1 = sin(WEAPONS.homing.turn / 120), COS1 = cos(WEAPONS.homing.turn / 120);
const TURN2 = sin(WEAPONS.homing.turn / 60), COS2 = cos(WEAPONS.homing.turn / 60);
const TURN4 = sin(WEAPONS.homing.turn / 30), COS4 = cos(WEAPONS.homing.turn / 30);
function clamp(v: number, l: number, h: number) { return v < l ? l : v > h ? h : v; }
function norm(x: number, y: number) { return sqrt(x * x + y * y); }
function dist(a: Point, b: Point) { return norm(a.x - b.x, a.y - b.y); }
function wrap(a: number) { return a - TAU * round(a / TAU); }
function angle(a: Point, b: Point) { return atan2(b.y - a.y, b.x - a.x); }
function sq(a: number) { return a * a; }

interface Pose extends TankPose {
  c: number;
  s: number;
}
function pose(t: TankPose): Pose {
  return { x: t.x, y: t.y, angle: t.angle, c: cos(t.angle), s: sin(t.angle) };
}
function copy(p: Pose, t: Pose) {
  p.x = t.x; p.y = t.y; p.angle = t.angle; p.c = t.c; p.s = t.s;
}

const partX = [-0.5, -0.5, 0, 12.5], partY = [-10.5, 10.5, 0, 0];
const halfX = [13.5, 13.5, 10, 11.2], halfY = [1.5, 1.5, 6, 1.7], rounding = [2, 2, 3, 1.3];

// 两车贴近时先按四个投影轴排除不可能的接触，圆角部分再查顶点距离。
export function touches(x: number, y: number, c: number, s: number, b: Pose) {
  const dx = b.x - x, dy = b.y - y;
  if (dx * dx + dy * dy > 2704) return false;
  const u = c * dx + s * dy, v = c * dy - s * dx;
  const m = c * b.c + s * b.s, n = c * b.s - s * b.c;
  const ac = abs(m), as = abs(n);
  for (let i = 0; i < 4; i++) {
    const hx = halfX[i], hy = halfY[i];
    const ex = u - partX[i], ey = v - partY[i];
    const wx = hx * ac + hy * as, wy = hx * as + hy * ac;
    for (let j = 0; j < 4; j++) {
      const r = rounding[i] + rounding[j], w = halfX[j], h = halfY[j];
      const X = ex + m * partX[j] - n * partY[j], Y = ey + n * partX[j] + m * partY[j];
      const da = max(abs(X) - hx - ac * w - as * h, abs(Y) - hy - as * w - ac * h);
      if (da >= r) continue;
      const U = -X * m - Y * n, V = X * n - Y * m;
      const db = max(abs(U) - w - wx, abs(V) - h - wy);
      if (db >= r) continue;
      if (da <= 0 && db <= 0) return true;
      for (let k = 0; k < 4; k++) {
        const p = k & 1 ? 1 : -1, q = k & 2 ? 1 : -1;
        const ax = abs(X + m * p * w - n * q * h) - hx, ay = abs(Y + n * p * w + m * q * h) - hy;
        if (sq(max(0, ax)) + sq(max(0, ay)) < r * r - 1e-8) return true;
        const bx = abs(U + m * p * hx + n * q * hy) - w, by = abs(V - n * p * hx + m * q * hy) - h;
        if (sq(max(0, bx)) + sq(max(0, by)) < r * r - 1e-8) return true;
      }
    }
  }
  return false;
}

// 行走和弹道使用同一张墙端点表。每个格点的低四位分别代表向北东南西伸出的墙。
export class Arena {
  cols: number;
  rows: number;
  n: number;
  stride: number;
  edges: Uint8Array;
  vertices: Uint8Array;
  next: number[][] = [];
  cx: Float64Array;
  cy: Float64Array;
  queue: Int32Array;
  // 最近一次求交的法线
  nx = 0;
  ny = 0;
  private depth = 0;
  private px = 0;
  private py = 0;
  private best = 0;
  // 追踪弹从所在格沿最短路去目标格。对同一起点的所有终点复用第一步。
  private hops: Int16Array[] = [];
  homingStep(start: number, to: number) {
    let first = this.hops[start];
    if (!first) {
      first = this.hops[start] = new Int16Array(this.n);
      first.fill(-1);
      const q = this.queue;
      q[0] = start;
      first[start] = start;
      for (let i = 0, n = 1; i < n; i++) {
        const cur = q[i], next = this.next[cur];
        for (let j = 0; j < next.length; j++) {
          const k = next[j];
          if (first[k] < 0) {
            first[k] = i === 0 ? k : first[cur];
            q[n++] = k;
          }
        }
      }
    }
    return first[to] === to ? -1 : first[to];
  }
  constructor(map: ReadonlyGameMap) {
    this.cols = map.cols;
    this.rows = map.rows;
    const n = this.n = this.cols * this.rows;
    const w = this.stride = this.cols + 1;
    const v = this.vertices = new Uint8Array(w * (this.rows + 1));
    this.edges = new Uint8Array(n);
    this.cx = new Float64Array(n);
    this.cy = new Float64Array(n);
    this.queue = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const cell = map.cells[i], k = i + cell.y, wall = cell.walls;
      this.cx[i] = 32 + 64 * cell.x;
      this.cy[i] = 32 + 64 * cell.y;
      const list: number[] = [];
      let mask = 0;
      if (wall[0]) { mask |= 1; v[k] |= 2; v[k + 1] |= 8; } else list.push(i - this.cols);
      if (wall[1]) { mask |= 2; v[k + 1] |= 4; v[k + 1 + w] |= 1; } else list.push(i + 1);
      if (wall[2]) { mask |= 4; v[k + w] |= 2; v[k + w + 1] |= 8; } else list.push(i + this.cols);
      if (wall[3]) { mask |= 8; v[k] |= 4; v[k + w] |= 1; } else list.push(i - 1);
      this.edges[i] = mask;
      this.next.push(list);
    }
  }
  // 通道两侧都有墙时，横向躲弹很难。临近格线时混入相邻可通行格的出口数，
  // 降低车身跨过格线时评价的突变。
  openness(x: number, y: number) {
    const k = this.cell(x, y), wall = this.edges[k];
    const dx = x - this.cx[k], dy = y - this.cy[k];
    const center = this.next[k].length;
    let exits = center;
    if (!(wall & (dx > 0 ? 2 : 8))) exits += (this.next[k + (dx > 0 ? 1 : -1)].length - center) * abs(dx) / 64;
    if (!(wall & (dy > 0 ? 4 : 1))) exits += (this.next[k + (dy > 0 ? this.cols : -this.cols)].length - center) * abs(dy) / 64;
    return exits - 3;
  }
  cell(x: number, y: number) {
    return clamp(floor(y / 64), 0, this.rows - 1) * this.cols + clamp(floor(x / 64), 0, this.cols - 1);
  }
  // 每次从终点灌回，沿着下降方向走。另有地雷时阻止路线穿过雷区。
  flood(to: number, d: Int16Array, blocked?: Uint8Array) {
    const q = this.queue;
    d.fill(999);
    d[to] = 0;
    q[0] = to;
    for (let i = 0, n = 1; i < n; i++) {
      const a = q[i], around = this.next[a];
      for (let k = 0; k < around.length; k++) {
        const b = around[k];
        if (d[b] === 999 && !blocked?.[b]) {
          d[b] = d[a] + 1;
          q[n++] = b;
        }
      }
    }
  }
  // 射线方向为单位向量。格点圆帽必须单独检测，否则擦角后的弹道会完全不同。
  private cap(x: number, y: number, c: number, s: number, r: number) {
    const along = x * c + y * s;
    if (along < -1e-7 || along > this.best + r) return;
    const across = x * s - y * c;
    const z = r * r - across * across;
    if (z <= 0) return;
    const t = along - sqrt(z);
    if (t >= -1e-7 && t < this.best) {
      this.best = max(0, t);
      this.nx = (c * t - x) / r;
      this.ny = (s * t - y) / r;
    }
  }
  ray(x: number, y: number, c: number, s: number, limit: number, r = R): number {
    const w = this.cols, v = this.vertices;
    let i = floor(x / 64), j = floor(y / 64);
    const di = c >= 0 ? 1 : -1, dj = s >= 0 ? 1 : -1;
    const ix = abs(c) < 1e-11 ? INF * 100 : 1 / c, iy = abs(s) < 1e-11 ? INF * 100 : 1 / s;
    const ex = di === 1 ? 2 : 8, ey = dj === 1 ? 4 : 1;
    this.best = limit + 1e-7;
    while (i >= 0 && i < w && j >= 0 && j < this.rows) {
      const id = j * w + i, k = id + j, m = this.edges[id];
      const x0 = i * 64 - x, y0 = j * 64 - y;
      const tx = abs(c) < 1e-11 ? INF : (di === 1 ? x0 + 64 : x0) * ix;
      const ty = abs(s) < 1e-11 ? INF : (dj === 1 ? y0 + 64 : y0) * iy;
      if (m & ex && tx < INF) {
        const t = tx - r * abs(ix);
        if (t >= -1e-7 && t < this.best && s * t >= y0 && s * t <= y0 + 64) {
          this.best = max(0, t); this.nx = -di; this.ny = 0;
        }
      }
      if (m & ey && ty < INF) {
        const t = ty - r * abs(iy);
        if (t >= -1e-7 && t < this.best && c * t >= x0 && c * t <= x0 + 64) {
          this.best = max(0, t); this.nx = 0; this.ny = -dj;
        }
      }
      if (v[k]) this.cap(x0, y0, c, s, r);
      if (v[k + 1]) this.cap(x0 + 64, y0, c, s, r);
      if (v[k + w + 1]) this.cap(x0, y0 + 64, c, s, r);
      if (v[k + w + 2]) this.cap(x0 + 64, y0 + 64, c, s, r);
      if (this.best <= min(tx, ty)) break;
      if (tx < ty) i += di; else j += dj;
    }
    return this.best <= limit ? this.best : INF;
  }
  clear(x: number, y: number, tx: number, ty: number, r = R) {
    const dx = tx - x, dy = ty - y, d = norm(dx, dy);
    return d < 0.001 || this.ray(x, y, dx / d, dy / d, d, r) === INF;
  }
  // 车身外接圆小于半格。附近至多一条水平墙和一条竖直墙，或一个端点。
  // 以四个圆角矩形的内核做支撑点测试，记录接触的部件和支点。
  obstacle?: Pose;
  private pivotX = 0;
  private pivotY = 0;
  private contact(x: number, y: number, c: number, s: number) {
    if (this.obstacle && touches(x, y, c, s, this.obstacle)) {
      this.depth = 100; this.px = 1; this.py = 0;
      return 16;
    }
    const ix = round(x / 64), iy = round(y / 64);
    const m = this.vertices[iy * this.stride + ix];
    if (!m) return 0;
    const dx = x - ix * 64, dy = y - iy * 64, ax = abs(dx), ay = abs(dy);
    if (ax > 28.2 && ay > 28.2) return 0;
    const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1;
    const ac = abs(c), as = abs(s);
    const vertical = (m & 5) && ax < max(5 + (sx * c < 0 ? 13 : 14) * ac + 12 * as, 4.3 - 23.7 * sx * c + 1.7 * as);
    const horizontal = (m & 10) && ay < max(5 + (sy * s < 0 ? 13 : 14) * as + 12 * ac, 4.3 - 23.7 * sy * s + 1.7 * ac);
    if (!vertical && !horizontal) return 0;
    const end = m !== 5 && m !== 10 && m !== 15 && ax * ax + ay * ay < 800;
    const u = -dx * c - dy * s, v = dx * s - dy * c;
    let parts = 0, best = 1e-8, nx = 0, ny = 0, px = 0, py = 0;
    for (let j = 0; j < 4; j++) {
      const left = j < 2 ? -14 : j === 2 ? -10 : 1.3, right = j < 2 ? 13 : j === 2 ? 10 : 23.7;
      const low = j === 0 ? -12 : j === 1 ? 9 : j === 2 ? -6 : -1.7;
      const high = j === 0 ? -9 : j === 1 ? 12 : j === 2 ? 6 : 1.7;
      const r = j < 2 ? 5 : j === 2 ? 6 : 4.3;
      if (vertical) {
        const l = c * sx < 0 ? right : left, b = s * sx < 0 ? low : high;
        const depth = r - ax - sx * (c * l - s * b);
        if (depth > 1e-8) {
          const yy = s * l + c * b;
          if (m & (dy + yy < 0 ? 1 : 4)) {
            parts |= 1 << j;
            if (depth > best) { best = depth; nx = sx; ny = 0; px = x - dx + 3 * sx; py = y + yy; }
          }
        }
      }
      if (horizontal) {
        const l = s * sy < 0 ? right : left, b = c * sy < 0 ? high : low;
        const depth = r - ay - sy * (s * l + c * b);
        if (depth > 1e-8) {
          const xx = c * l - s * b;
          if (m & (dx + xx < 0 ? 8 : 2)) {
            parts |= 1 << j;
            if (depth > best) { best = depth; nx = 0; ny = sy; px = x + xx; py = y - dy + 3 * sy; }
          }
        }
      }
      if (end) {
        const ox = clamp(u, left, right) - u, oy = clamp(v, low, high) - v;
        const d = ox * ox + oy * oy;
        if (d < r * r - 1e-7) {
          parts |= 1 << j;
          const gap = sqrt(d);
          if (r - gap > best) {
            best = r - gap;
            if (gap < 1e-6) { nx = sx; ny = 0; }
            else { nx = (ox * c - oy * s) / gap; ny = (ox * s + oy * c) / gap; }
            px = x - dx + nx * 3; py = y - dy + ny * 3;
          }
        }
      }
    }
    if (!parts) return 0;
    this.depth = best; this.px = nx; this.py = ny;
    this.pivotX = px; this.pivotY = py;
    return parts;
  }
  // 单履带碰墙时转动支点会改变朝向。只在触墙附近拆成物理帧和半步，使大量空地候选足够便宜。
  private pivot(p: Pose, turn: number, limit: number) {
    const c = cos(turn), s = sin(turn);
    const rx = p.x - this.pivotX, ry = p.y - this.pivotY;
    const x = this.pivotX + rx * c - ry * s, y = this.pivotY + ry * c + rx * s;
    const u = p.c * c - p.s * s, v = p.s * c + p.c * s;
    let tx = x, ty = y;
    for (let i = 0; i < 5; i++) {
      if (!this.contact(tx, ty, u, v)) {
        p.x = tx; p.y = ty; p.angle += turn; p.c = u; p.s = v;
        return true;
      }
      tx += this.px * (this.depth + 0.001); ty += this.py * (this.depth + 0.001);
      if (sq(tx - x) + sq(ty - y) > limit * limit) break;
    }
    return false;
  }
  private exact(p: Pose, turn: number, h: number, n: number) {
    for (let j = 0; j < n; j++) {
      if (turn) {
        const angle = p.angle + turn, c = cos(angle), s = sin(angle);
        let x = p.x, y = p.y;
        for (let i = 0; i < 5; i++) {
          if (!this.contact(x, y, c, s)) {
            p.x = x; p.y = y; p.angle = angle; p.c = c; p.s = s;
            break;
          }
          x += this.px * (this.depth + 0.001); y += this.py * (this.depth + 0.001);
          if (sq(x - p.x) + sq(y - p.y) > sq(52 * abs(turn) + 0.01)) break;
        }
      }
      if (!h) continue;
      const x = p.x + p.c * h, y = p.y + p.s * h;
      if (!this.contact(x, y, p.c, p.s)) { p.x = x; p.y = y; continue; }
      const steps = abs(h) > 0.8 ? 2 : 1, l = h / steps;
      for (let i = 0; i < steps; i++) {
        const x = p.x + p.c * l, y = p.y + p.s * l;
        const mask = this.contact(x, y, p.c, p.s);
        if (!mask) { p.x = x; p.y = y; continue; }
        if ((mask === 1 || mask === 2) && this.pivot(p, (mask === 1 ? -l : l) / 21, abs(l) * 0.5 + 0.001)) continue;
        if (!this.contact(x, p.y, p.c, p.s)) p.x = x;
        if (!this.contact(p.x, y, p.c, p.s)) p.y = y;
      }
    }
  }
  advance(p: Pose, steer: number, gas: number, unit = 1, exact = true) {
    if (!steer && !gas) return;
    const angle = p.angle + ROT * steer * unit;
    const c = steer ? cos(angle) : p.c, s = steer ? sin(angle) : p.s;
    const h = gas * STEP * unit;
    let x = p.x, y = p.y;
    if (steer && unit === 1 && gas) {
      // 四次离散积分相对末帧的正弦、余弦之和，误差小于百万分之一像素。
      const a = steer * 0.0325, b = a * a;
      const f = h * (1 + b * (-1.75 + b * 1.02083333333333)), l = h * a * (1.5 + b * (-1.5 + b * 0.575));
      x += c * f + s * l; y += s * f - c * l;
    } else { x += c * h; y += s * h; }
    if (!this.contact(x, y, c, s) && !(steer && gas && this.contact(p.x, p.y, c, s))) {
      p.angle = angle; p.c = c; p.s = s; p.x = x; p.y = y;
      return;
    }
    if (exact) {
      this.exact(p, steer * 0.0325, gas * 0.9, round(unit * 4));
    } else {
      p.angle = angle; p.c = c; p.s = s;
      for (let i = 0; i < 3 && this.contact(x, y, c, s); i++) {
        x += this.px * (this.depth + 0.001); y += this.py * (this.depth + 0.001);
      }
      p.x = x; p.y = y;
    }
  }
}

// 带圆角的履带、车体、炮管到弹心的有符号间距。在局部坐标中计算，保留炮管两侧空隙。
function boxGap(x: number, y: number) {
  return x > 0 && y > 0 ? sqrt(x * x + y * y) : max(x, y);
}
function shellGap(p: Pose, dx: number, dy: number) {
  const u = dx * p.c + dy * p.s, v = abs(dy * p.c - dx * p.s);
  let gap = boxGap(max(-14 - u, u - 13), max(9 - v, v - 12)) - 4.7;
  if (v < 12) gap = min(gap, boxGap(abs(u) - 10, v - 6) - 5.7);
  if (u > 10) gap = min(gap, boxGap(u - 23.7, v - 1.7) - 4);
  return gap;
}

// 光束与车体相交只需真假。车体内核和线段若相离，最近点必有一端是顶点。
// 先查端点落入圆角矩形，再查中心线穿越和四个顶点到线段的距离。
export function beamHits(x: number, y: number, dx: number, dy: number, p: TankPose, r = 2.7) {
  x -= p.x; y -= p.y;
  const l = dx * dx + dy * dy;
  const near = l ? clamp(-(x * dx + y * dy) / l, 0, 1) : 0;
  const d = sq(x + dx * near) + sq(y + dy * near);
  if (d > sq(26 + r)) return false;
  if (d < sq(9 + r)) return true;
  const c = cos(p.angle), s = sin(p.angle);
  const u = x * c + y * s, v = y * c - x * s, a = dx * c + dy * s, b = dy * c - dx * s;
  for (let i = 0; i < 4; i++) {
    const xx = i < 2 ? u + 0.5 : i === 2 ? u : u - 12.5;
    const yy = i === 0 ? v + 10.5 : i === 1 ? v - 10.5 : v;
    const w = i < 2 ? 13.5 : i === 2 ? 10 : 11.2, h = i < 2 ? 1.5 : i === 2 ? 6 : 1.7;
    const z = r + (i < 2 ? 2 : i === 2 ? 3 : 1.3);
    const tx = xx + a, ty = yy + b;
    if (min(xx, tx) > w + z || max(xx, tx) < -w - z || min(yy, ty) > h + z || max(yy, ty) < -h - z) continue;
    if (boxGap(abs(xx) - w, abs(yy) - h) <= z || boxGap(abs(tx) - w, abs(ty) - h) <= z) return true;
    if (!l) continue;
    const side = abs(xx * b - yy * a) - abs(a) * h - abs(b) * w;
    if (side > 0 && side * side > l * z * z) continue;
    if (side <= 0 && min(xx, tx) <= w && max(xx, tx) >= -w && min(yy, ty) <= h && max(yy, ty) >= -h) return true;
    for (let j = 0; j < 4; j++) {
      const ex = xx + (j & 1 ? w : -w), ey = yy + (j & 2 ? h : -h);
      const t = -(ex * a + ey * b);
      if (t > 0 && t < l && sq(ex * b - ey * a) <= l * z * z) return true;
    }
  }
  return false;
}

// 每个时间片只保存能接近本车的弹丸。近处再存每帧增量，供逐帧碰撞检查。
const STRIDE = 100, FINE = 5;
class Danger {
  count = new Uint8Array(H + 1);
  fine = new Uint8Array(FINE + 1);
  mx = new Float32Array(STRIDE * (FINE + 1));
  my = new Float32Array(STRIDE * (FINE + 1));
  x = new Float64Array(STRIDE * (H + 1));
  y = new Float64Array(STRIDE * (H + 1));
  pad = new Float64Array(STRIDE * (H + 1));
  id = new Int16Array(STRIDE * (H + 1));
  soft = new Float64Array(STRIDE * (H + 1));
  beams: Tank[] = [];
  who!: Tank;
  ctx!: BotContext;
  arena!: Arena;
  nextId = 1;
  active = false;
  urgency = INF;
  near = INF;
  protectedUntil = 0;
  mineFreeUntil = 0;
  frag: Shell | undefined;
  burst = false;
  // 引爆会占用一次开火。让弹头先靠近目标，越过最近点或即将错过时再引爆。
  private shouldBurst(f: Shell) {
    const me = this.who, a = this.arena, ctx = this.ctx;
    if (!f.primed || me.cooldown > 1 / 120 || !ctx.enemies.length) return false;
    const range = dist(me, f), protectedMe = protection(me) > 0.45;
    if (!protectedMe && range < 66 && a.clear(f.x, f.y, me.x, me.y, 3)) return false;
    let close = false, fire = false;
    for (const t of ctx.tanks) if (t.alive && t.id !== me.id) {
      const d = dist(t, f);
      if (t.team === me.team) {
        if (d < 126 && protection(t) < 0.6 && a.clear(f.x, f.y, t.x, t.y, 3)) return false;
        continue;
      }
      if (dist(t, me) < 126 && !t.camo) close = true;
      if (d > 102 || t.camo || protection(t) > d / 190 || !a.clear(f.x, f.y, t.x, t.y, 4)) continue;
      const dx = t.x - f.x, dy = t.y - f.y;
      const approach = ((f.vx - t.vx) * dx + (f.vy - t.vy) * dy) / max(1, d);
      const hitTime = max(0, (d - 16) / WEAPONS.frag.shardSpeed);
      const targetGap = norm(dx + leadShot(hitTime) * t.vx, dy + leadShot(hitTime) * t.vy);
      if (approach > 48 && d > 40 && (f.fuse || 0) > 0.07) continue;
      if (d < 60 || targetGap < 64 || (d < 86 && approach < 0)) fire = true;
    }
    if (fire) return true;
    // 弹头已远离交战点，提前解除武器占用。
    return close && range > 171 && (f.fuse || 0) > 0.58;
  }

  // 最近的一枚敌方追踪弹随候选路线单独积分。更远的弹共用初步估计。
  guided?: Shell;
  guideId = 0;
  otherTargets: Tank[] = [];
  age = 0; life = 0;
  aimX = 0; aimY = 0;
  private lastTick = -100;
  private pastX = new Float64Array(32);
  private pastY = new Float64Array(32);
  private identify(ctx: BotContext) {
    const me = this.who, now = round(ctx.match.elapsed * 120);
    const steps = now - this.lastTick;
    if (steps > 0 && steps < 24) {
      const old = this.lastTick & 31;
      for (let i = 1; i < steps; i++) {
        const j = (this.lastTick + i) & 31;
        this.pastX[j] = this.pastX[old] + (me.x - this.pastX[old]) * i / steps;
        this.pastY[j] = this.pastY[old] + (me.y - this.pastY[old]) * i / steps;
      }
    } else {
      this.pastX.fill(me.x); this.pastY.fill(me.y);
    }
    this.lastTick = now; this.pastX[now & 31] = me.x; this.pastY[now & 31] = me.y;
    this.guided = undefined; this.guideId = 0;
    if (this.protectedUntil > 1.2 || (me.camo?.left || 0) > 0.65) return;
    let best = 264;
    for (const b of ctx.bullets) {
      if (b.kind !== 'homing' || b.held !== undefined || b.age < 0.28 || ctx.tanks[b.owner]?.team === me.team) continue;
      const d = dist(me, b);
      if (d >= best || b.life * 270 + 37 < d) continue;
      best = d;
      this.guided = b;
    }
    const b = this.guided;
    if (!b) return;
    this.active = true;
    this.near = min(this.near, max(0, (best - 83) / 185));
    const age = this.age = round(b.age * 120);
    this.life = round(b.life * 120);
    // 按引擎每帧扣减的节奏推算上次定点。观测里没有记录弹头的旧路点。
    const past = age >= 109 ? (age - 109) % 13 : 0;
    const a = this.arena;
    const x = this.pastX[(now - past) & 31], y = this.pastY[(now - past) & 31];
    const bx = b.x - b.vx * past / 120, by = b.y - b.vy * past / 120;
    const from = a.cell(bx, by);
    let tx = x, ty = y, sep = sq(x - bx) + sq(y - by);
    // 混战中别的车也可能是这颗弹的目标。只排除发射方阵营和开了迷彩的车。
    this.otherTargets.length = 0;
    for (const q of ctx.tanks) {
      if (q.id === me.id || q.camo || !q.alive || q.team === ctx.tanks[b.owner]?.team) continue;
      this.otherTargets.push(q);
      const px = q.x - q.vx * past / 120, py = q.y - q.vy * past / 120;
      const range = sq(px - bx) + sq(py - by);
      if (range < sep) { sep = range; tx = px; ty = py; }
    }
    const next = a.homingStep(from, a.cell(tx, ty));
    this.aimX = next < 0 ? tx : a.cx[next];
    this.aimY = next < 0 ? ty : a.cy[next];
  }

  start(ctx: BotContext, arena: Arena) {
    this.count.fill(0);
    this.fine.fill(0);
    this.arena = arena; this.ctx = ctx;
    const me = this.who = ctx.self;
    this.urgency = this.near = INF;
    this.active = false;
    this.beams.length = 0;
    this.nextId = 1;
    this.frag = undefined; this.burst = false;
    this.protectedUntil = max(me.aegis || 0, me.magnet || 0);
    this.mineFreeUntil = me.aegis || 0;
    this.identify(ctx);
    for (const t of ctx.tanks) if (t.id !== me.id && t.alive && t.charging) {
      this.beams.push(t);
      const beam = t.charging;
      for (let i = 1; i < beam.path.length; i++) {
        const a = beam.path[i - 1], b = beam.path[i];
        if (beamHits(a.x, a.y, b.x - a.x, b.y - a.y, me, beam.radius)) {
          this.urgency = min(this.urgency, beam.left);
        }
      }
      this.active = true;
    }
    for (let i = 0; i < ctx.bullets.length; i++) {
      const b = ctx.bullets[i];
      const mine = b.owner === me.id;
      if (mine && b.kind === 'frag') {
        this.frag = b;
        if (this.shouldBurst(b)) {
          this.burst = true;
          this.shards(b.x, b.y, 0);
          continue;
        }
      }
      if (b.held === me.id || (mine && (b.grace || 0) > H * DT)) continue;
      if (dist(me, b) > 555 || this.protectedUntil > H * DT) continue;
      const seeking = b.kind === 'homing';
      if (b === this.guided) this.guideId = this.nextId;
      const fuse = b.fuse ?? INF;
      const manual = !mine && b.kind === 'frag' && b.primed && ctx.tanks[b.owner]?.alive;
      const arm = manual ? ctx.tanks[b.owner].cooldown : INF;
      const grace = mine ? b.grace || 0 : 0;
      this.trace(b.x, b.y, b.vx, b.vy, mine && b.bounces === 0, b.bounces,
        min(b.life, fuse), grace, 0, 0, 0, seeking ? b : undefined, arm, fuse, b.held, b.spin);
    }
    for (const m of ctx.mines) {
      if (dist(m, me) > 225) continue;
      const id = this.nextId++;
      for (let k = max(1, Math.ceil(m.armIn / DT)); k <= H && k * DT <= m.life; k++) {
        this.add(k, m.x, m.y, -1, id, 0);
      }
    }
  }
  private add(k: number, x: number, y: number, pad: number, id: number, soft: number, mx = 0, my = 0) {
    const me = this.who;
    const dx = x - me.x, dy = y - me.y;
    const d2 = dx * dx + dy * dy;
    if (d2 > sq(4.3 * k + 58) || this.count[k] >= STRIDE) return;
    const i = STRIDE * k + this.count[k]++;
    this.x[i] = x; this.y[i] = y; this.pad[i] = pad; this.id[i] = id; this.soft[i] = soft;
    if (k * DT < (pad < 0 ? this.mineFreeUntil : this.protectedUntil) - 0.00001) return;
    this.active = true;
    if (k <= FINE) {
      this.mx[i] = mx * 0.25; this.my[i] = my * 0.25;
      if (pad >= 0 && id !== this.guideId && d2 < sq(4.3 * k + 36 + pad)) this.fine[k] = 1;
    }
    if (d2 < sq(50 + max(0, pad))) this.near = min(this.near, k * DT);
    if (d2 < sq(29 + max(0, pad))) this.urgency = min(this.urgency, k * DT);
  }
  // 预测弹道时不假定别的车一定能替我挡弹。普通弹一段只求一次与墙面的交点。
  trace(x: number, y: number, vx: number, vy: number, unarmed: boolean, bounces: number,
    life: number, grace: number, start: number, pad: number, soft: number, homing?: Shell,
    arm = INF, fuse = INF, held?: number, spin = 1) {
    const speed = norm(vx, vy), h = speed * DT;
    if (speed < 1) return;
    const a = this.arena;
    let c = vx / speed, s = vy / speed;
    let toWall = 0, nx = 0, ny = 0;
    const id = this.nextId++;
    const steps = min(H - start, max(1, Math.ceil(life / DT)));
    let cx = x, cy = y, seek = false;
    const owner = homing && this.ctx.tanks[homing.owner];
    const field = held === undefined ? undefined : this.ctx.tanks[held];
    for (let j = 1; j <= steps; j++) {
      const time = j * DT, k = j + start, oldX = x, oldY = y;
      let change = false;
      if (field && (field.magnet || 0) > time) {
        const dx = x - field.x, dy = y - field.y, d = norm(dx, dy) || 1;
        const lean = (34 - d) * 1.6 / 34;
        const delta = clamp(wrap(atan2(dx * spin + dy * lean, -dy * spin + dx * lean) - atan2(s, c)), -0.30, 0.30);
        const old = c;
        c = c * cos(delta) - s * sin(delta); s = s * cos(delta) + old * sin(delta);
        change = true;
      } else if (homing && homing.age + time >= 0.9) {
        if (j === 1 || (j % 3 === 1) || homing.age + time - DT < 0.9) {
          let best = INF * INF;
          for (const t of this.ctx.tanks) if (t.alive && t.team !== owner?.team && !t.camo) {
            const d = sq(t.x - x) + sq(t.y - y);
            if (d < best) { best = d; cx = t.x; cy = t.y; }
          }
          seek = best < INF * INF;
          if (seek) {
            const next = a.homingStep(a.cell(x, y), a.cell(cx, cy));
            if (next >= 0) { cx = a.cx[next]; cy = a.cy[next]; }
          }
        }
        if (seek) {
          const delta = clamp(wrap(atan2(cy - y, cx - x) - atan2(s, c)), -3.5 * DT, 3.5 * DT);
          const old = c;
          c = c * cos(delta) - s * sin(delta); s = s * cos(delta) + old * sin(delta);
          change = true;
        }
      }
      let left = h;
      if (change) toWall = 0;
      for (let it = 0; it < 4; it++) {
        if (toWall <= 0) {
          toWall = a.ray(x, y, c, s, change ? h + 1 : (steps - j + 1) * h + 2);
          nx = a.nx; ny = a.ny;
        }
        if (toWall > left) {
          x += c * left; y += s * left; toWall -= left;
          break;
        }
        x += c * toWall + 0.02 * nx; y += s * toWall + 0.02 * ny;
        left -= toWall; toWall = 0;
        const q = 2 * (c * nx + s * ny);
        c -= q * nx; s -= q * ny;
        if (++bounces > 18) return;
        unarmed = false;
      }
      if (!unarmed && time + 0.0001 >= grace) {
        const widen = change ? min(9, 2 + time * 6) : 0;
        this.add(k, x, y, pad + widen, id, soft, x - oldX, y - oldY);
        if (time >= arm) this.add(k, x, y, 32, id, 0.7);
      }
    }
    if (fuse <= steps * DT && start + steps < H - 1) this.shards(x, y, start + steps);
  }
  shards(x: number, y: number, start: number) {
    for (let i = 0; i < 12; i++) {
      const a = i * PI / 6;
      this.trace(x, y, 190 * cos(a), 190 * sin(a), false, 1, 0.9, 0, start, 0, 0);
    }
  }
  // 预扫下一小段，防止搜索在躲开第一颗弹后立刻选进第二颗弹的死角。
  future(p: Pose, k: number) {
    let v = 0;
    for (let j = k + 2; j <= min(H, k + 12); j += 3) {
      if (j * DT < this.protectedUntil) continue;
      const offset = j * STRIDE, end = offset + this.count[j];
      for (let i = offset; i < end; i++) {
        const dx = this.x[i] - p.x, dy = this.y[i] - p.y;
        if (dx * dx + dy * dy > 2000 || this.id[i] === this.guideId) continue;
        const gap = shellGap(p, dx, dy) - max(0, this.pad[i]);
        if (gap < 11) v += min(24, 11 - gap) * (15 + k - j) * 0.22;
      }
    }
    return v;
  }
}

const pickupValue: Record<PowerupType, number> = {
  shield: 18, magnet: 17, aegis: 15, camo: 14, rail: 16,
  homing: 10, frag: 6, rapid: 5, scatter: 4, laser: 3, mine: -12,
};
function protection(t: Tank) {
  return max(t.aegis || 0, t.magnet || 0, t.kit?.type === 'magnet' ? 4 : t.kit?.type === 'aegis' ? 2.5 : 0);
}
function ready(t: Tank, ctx: BotContext) {
  if (t.charging) return t.charging.left + 0.46;
  if (t.power === 'mine') return t.cooldown + 0.46 * t.powerShots;
  if (t.ammo || t.powerShots || ctx.match.elapsed >= 70) return t.cooldown;
  const reload = max(0.5, 2 - 0.5 * floor(ctx.match.elapsed / 20));
  return max(t.cooldown, (1 - t.ammoProgress) * reload);
}

// 把全局寻路和短程驾驶分开。先选连通的格子，临近目标时按车身宽度抄近路。
class Route {
  costs: Int16Array;
  steps: Int16Array;
  blocked: Uint8Array;
  arena: Arena;
  focus?: Tank;
  goal = 0;
  gx = 0; gy = 0;
  x = 0; y = 0;
  distance = 0;
  value = 0;
  pickup = false;
  visible = false;
  retreat = false;
  stall = 0;
  lastX = 0; lastY = 0; lastTime = 0;
  previous = -1;
  fromCell = -1;
  firstStep = -1;
  destination = -1;
  rescueUntil = -1;
  recovering = false;
  constructor(a: Arena) {
    this.arena = a;
    this.costs = new Int16Array(a.n);
    this.steps = new Int16Array(a.n);
    this.blocked = new Uint8Array(a.n);
  }
  update(ctx: BotContext) {
    const a = this.arena, me = ctx.self, start = a.cell(me.x, me.y), time = ctx.match.elapsed;
    if (time - this.lastTime > 0.45) {
      this.stall = norm(me.x - this.lastX, me.y - this.lastY) < 15 ? this.stall + 1 : 0;
      if (this.stall >= 2 || me.stuck > 0.49) this.rescueUntil = time + 0.9;
      this.lastX = me.x; this.lastY = me.y; this.lastTime = time;
    }
    this.blocked.fill(0);
    for (const m of ctx.mines) {
      const k = a.cell(m.x, m.y);
      if (norm(a.cx[k] - m.x, a.cy[k] - m.y) < 29 && k !== start && !(me.shield || me.aegis)) this.blocked[k] = 1;
    }
    a.flood(start, this.costs, this.blocked);
    if (ctx.mines.length && ctx.enemies.every(t => this.costs[a.cell(t.x, t.y)] >= 999))
      a.flood(start, this.costs);
    let best = INF;
    const old = this.focus;
    this.focus = undefined;
    this.visible = false;
    this.retreat = false;
    this.pickup = false;
    this.value = 0;
    const advantage = protection(me);
    for (const e of ctx.enemies) {
      const k = a.cell(e.x, e.y);
      const d = dist(e, me);
      const visible = d < 420 && a.clear(me.x, me.y, e.x, e.y);
      const bonus = ready(e, ctx) > 0.22 || e.charging ? 25 : 0;
      const cloaked = e.camo && e.camo.left < 4.4;
      let cost = this.costs[k] * 43 + d * 0.42 - (e.id === old?.id ? 44 : 0) - bonus;
      if (visible) cost -= 65;
      if (e.shield) cost += 50;
      if (protection(e) > d / 125) cost += 350;
      if (cloaked) cost += 255;
      if (cost < best) { best = cost; this.focus = e; this.visible = visible; }
    }
    const target = this.focus;
    this.goal = start;
    this.gx = a.cx[start]; this.gy = a.cy[start];
    if (target) {
      this.goal = a.cell(target.x, target.y); this.gx = target.x; this.gy = target.y;
      this.retreat = (protection(target) > 0.3 && protection(target) > advantage && dist(me, target) < 315) ||
        (!me.ammo && !me.powerShots && advantage < 0.2 && !me.shield && ready(me, ctx) > 0.45 &&
          dist(me, target) < 185 && ready(target, ctx) < 0.36);
    }
    const close = target && dist(me, target) < 175 && this.visible;
    this.recovering = time < this.rescueUntil && !close;
    let utility = 0;
    for (const item of ctx.powerups) {
      const val = pickupValue[item.type], k = a.cell(item.x, item.y);
      if (val < 0 || (item.type === 'shield' && me.shield)) continue;
      const steps = this.costs[k];
      if (steps > item.life * 1.55 + 1) continue;
      if (me.powerShots > 0 && me.power !== 'mine' && val < 12) continue;
      const travel = max(dist(me, item) / 64, steps * 0.91);
      const far = travel > 1.5;
      let price = val - 1.15 * travel - (k === this.previous ? -2.6 : 0);
      if (far && close && !this.retreat) price -= 13;
      if (far && (advantage > 1 || me.camo || me.power === 'rail')) price -= 16;
      if (far && target && !this.retreat) price -= max(0, 6 - best / 60);
      if (price > utility) {
        a.flood(k, this.steps);
        for (const other of ctx.tanks) if (other.id !== me.id && other.alive) {
          const gap = this.steps[a.cell(other.x, other.y)] - travel;
          if (gap < -0.6) price -= other.team === me.team ? 15 : 5;
          if (gap < -2) price -= 3;
        }
      }
      if (price > utility) {
        this.goal = k; this.gx = item.x; this.gy = item.y;
        this.value = val; utility = price;
      }
    }
    if (utility > 0) {
      this.pickup = true; this.previous = this.goal;
      if (this.value >= 10 || !close) this.retreat = false;
    } else this.previous = -1;
    if (this.retreat && target) {
      a.flood(a.cell(target.x, target.y), this.steps);
      let score = -INF;
      for (let i = 0; i < a.n; i++) {
        if (this.costs[i] > 5 || a.next[i].length < 2) continue;
        const s = this.steps[i] * 60 + norm(target.x - a.cx[i], target.y - a.cy[i]) * 0.4 +
          a.next[i].length * 21 - this.costs[i] * 24;
        if (s > score) { score = s; this.goal = i; }
      }
      this.gx = a.cx[this.goal]; this.gy = a.cy[this.goal];
    }
    a.flood(this.goal, this.steps, this.blocked);
    if (this.steps[start] === 999) a.flood(this.goal, this.steps);
    this.x = a.cx[start]; this.y = a.cy[start];
    if (this.fromCell !== start || this.destination !== this.goal || this.stall >= 6) {
      this.firstStep = -1;
      this.fromCell = start; this.destination = this.goal;
    }
    let cur = start;
    let dir = me.angle;
    for (let j = 0; j < 4 && cur !== this.goal; j++) {
      let best = -INF, chosen = cur;
      for (const id of a.next[cur]) if (this.steps[id] < this.steps[cur]) {
        const c = cos(atan2(a.cy[id] - a.cy[cur], a.cx[id] - a.cx[cur]) - dir);
        const score = (id === this.firstStep ? 28 : 0) + (j === 0 ? 0.72 * abs(c) + 0.28 * c : c) * 16 + a.next[id].length * 5 -
          norm(a.cx[id] - this.gx, a.cy[id] - this.gy) * 0.07;
        if (score > best) { best = score; chosen = id; }
      }
      if (chosen === cur) break;
      if (j === 0) this.firstStep = chosen;
      const x = a.cx[chosen], y = a.cy[chosen];
      if (!a.clear(me.x, me.y, x, y, j === 0 ? 20.8 : 23.5)) {
        if (j === 0) {
          const d = norm(this.x - me.x, this.y - me.y);
          const ramp = clamp((36 - d) / 38, 0, 0.64);
          this.x += ramp * (x - this.x); this.y += ramp * (y - this.y);
        }
        break;
      }
      dir = atan2(y - a.cy[cur], x - a.cx[cur]);
      cur = chosen;
      this.x = x; this.y = y;
    }
    if (cur === this.goal && (start === this.goal || a.clear(me.x, me.y, this.gx, this.gy, 21))) {
      this.x = this.gx; this.y = this.gy;
    }
    this.distance = norm(this.x - me.x, this.y - me.y);
  }
}

interface Enemy {
  t: Tank;
  d: number;
  angle: number;
  vx: number;
  vy: number;
  cooldown: number;
  protected: number;
  escape?: Pose[];
  trapped?: number;
  visible: boolean;
}
function hitWeight(d: number) {
  return d < 3 ? 1 - 0.012 * d : d < 17 ? 1.06 - 0.032 * d : max(0, 1.2 - 0.04 * d);
}
function leadShot(t: number) {
  return t * (0.91 / (1 + 2.8 * t));
}
function lead(t: number) {
  return t < 0.18 ? t : 0.18 + 0.21 * (t - 0.18) / (0.21 + t - 0.18);
}

// 比较直射、提前量和反弹。转向允许小数，在实际开火的那一帧确定炮口位置和角度。
class Gunnery {
  arena!: Arena;
  ctx!: BotContext;
  me!: Tank;
  enemies: Enemy[] = [];
  friends: Tank[] = [];
  speed = 140;
  laser = false;
  rail = false;
  frag = false;
  home = false;
  cooldown = 0;
  bearing = 0;
  quality = 0;
  best = -INF;
  mark = -1;
  hit = -1;
  arrival = INF;
  eta = INF;
  lastAngle = 0;
  lastTick = -100;
  risk = 0;
  range = 0;
  closest = INF;
  danger = INF;
  offset = 0;
  prepare(ctx: BotContext, a: Arena) {
    this.ctx = ctx; this.arena = a;
    const me = this.me = ctx.self;
    this.cooldown = ready(me, ctx);
    this.home = me.power === 'homing';
    this.frag = me.power === 'frag';
    this.laser = me.power === 'laser';
    this.rail = me.power === 'rail';
    this.speed = this.home ? WEAPONS.homing.speed : 140;
    this.offset = me.power === 'scatter' && me.ammo === 1 ? -0.17 : 0;
    this.range = this.laser ? 1400 : this.rail ? 1500 : this.home ? 350 : 570;
    this.quality = 0; this.best = 0; this.mark = -1; this.eta = INF;
    this.closest = this.danger = INF;
    this.bearing = me.angle;
    this.enemies.length = 0; this.friends.length = 0;
    for (const t of ctx.tanks) if (t.alive && t.id !== me.id) {
      if (t.team === me.team) { this.friends.push(t); continue; }
      const d = dist(t, me);
      const phi = angle(me, t), visible = d < 460 && a.clear(me.x, me.y, t.x, t.y);
      const v = max(1, norm(t.vx, t.vy) / 108);
      const cooldown = ready(t, ctx);
      this.closest = min(d, this.closest);
      if (visible && d < 200) {
        const eta = max(cooldown, (abs(wrap(phi + PI - t.angle)) - 22 / d) / 3.9) + max(0, d - 50) / 170;
        this.danger = min(eta, this.danger);
      }
      this.enemies.push({ t, d, angle: phi, vx: t.vx / v, vy: t.vy / v, cooldown, protected: protection(t), visible });
    }
  }
  rate(x: number, y: number, bearing: number, error: number, delay: number) {
    const a = this.arena, me = this.me;
    let c = cos(bearing), s = sin(bearing);
    this.hit = -1; this.arrival = INF; this.risk = 0;
    if (!this.rail && a.ray(x, y, c, s, MUZZLE) !== INF) return -INF;
    let ox = x + MUZZLE * c, oy = y + MUZZLE * s;
    if (error) { c = cos(bearing + error); s = sin(bearing + error); }
    let travel = 0, score = 0, friendly = 0, self = 0;
    let selfTime = INF, friendlyTime = INF;
    const beam = this.laser || this.rail;
    const speed = this.speed;
    for (let b = 0; b <= (this.rail ? 0 : this.laser ? 6 : 5) && travel < this.range; b++) {
      const wall = this.rail ? INF : a.ray(ox, oy, c, s, this.range - travel);
      const nx = a.nx, ny = a.ny;
      const length = min(this.range - travel, wall);
      if (b) {
        const dx = x - ox, dy = y - oy;
        const t = clamp(dx * c + dy * s, 0, length);
        const d = norm(dx - c * t, dy - s * t);
        if (d < 36) {
          const tm = (travel + t - 19) / speed;
          if (this.laser) {
            if (d < 28 && beamHits(ox, oy, c * length, s * length, { x, y, angle: bearing })) return -INF;
          } else if (tm < 1.8 && tm >= max(me.aegis || 0, me.magnet || 0) - 0.15) {
            const value = clamp((34 - d) / 14, 0, 1) * (tm < 0.2 ? 310 : 49 / (0.18 + tm));
            if (value > self) { self = value; selfTime = tm; }
          }
        }
      }
      for (let i = 0; i < this.friends.length; i++) {
        const f = this.friends[i], dx = f.x - ox, dy = f.y - oy;
        const t = clamp(dx * c + dy * s, 0, length);
        const tm = beam ? (this.rail ? 0.45 : 0.35) : (travel + t) / speed;
        const l = lead(tm + delay);
        const d = min(norm(dx - t * c, dy - t * s), norm(dx + l * f.vx - t * c, dy + l * f.vy - t * s));
        if (d < (this.rail ? 43 : 35) && (f.aegis || 0) <= tm + delay) {
          const v = beam ? 300 : max(0, 41 - d) * 3.8 / (0.28 + tm);
          if (v > friendly) { friendly = v; friendlyTime = tm; }
        }
      }
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i], t = e.t;
        if (e.d > travel + length + 117 || (t.camo && t.camo.left < 4.55)) continue;
        const dx = t.x - ox, dy = t.y - oy;
        const along = dx * c + dy * s;
        if (along < -60 || along > length + 61 || abs(dx * s - dy * c) > 78) continue;
        const u = clamp(along, 0, length);
        let tm = beam ? (this.rail ? 0.45 : 0.35) : max(0, (travel + u - 18) / speed);
        if ((beam ? (t.aegis || 0) : e.protected) > tm + delay + 0.02) continue;
        // 近身可瞬间倒车。瞄准点取两种移动方向都难闪开的车身中部。
        const l = beam ? lead(tm + delay) : min(lead(tm + delay), 0.025 + max(0, tm + delay - 0.1) * 0.52);
        const rx = dx + l * e.vx, ry = dy + l * e.vy;
        const v = clamp(rx * c + ry * s, 0, length);
        const moving = norm(rx - c * v, ry - s * v), still = norm(dx - c * u, dy - s * u);
        if (min(moving, still) > 36 && !this.frag) continue;
        if (!beam && moving < still) tm = max(0, (travel + v - 18) / speed);
        const extra = this.rail ? 8 : 0;
        const hit = hitWeight(max(0, moving - extra)), frozen = hitWeight(max(0, still - extra));
        const trust = beam ? 0.42 : 0.43 + 0.13 * clamp(1 - (tm + delay) / 0.58, 0, 1);
        let chance = trust * hit + (1 - trust) * frozen;
        if (this.frag && tm > 0.36 && tm < 2.8) chance = max(chance, 0.75 * clamp((66 - min(moving, still)) / 40, 0, 1));
        if (chance <= 0) continue;
        let value = beam ? 110 * chance / (1 + (travel + u) * 0.00035) :
          98 * chance / (1 + tm * 0.96 + b * 0.075);
        if (tm < 0.4 && !beam) value *= 1 + 1.3 * sq(1 - tm / 0.4);
        if (beam && e.escape) {
          const covered = this.coverage(e, ox, oy, c * length, s * length);
          const pressure = me.powerTime > 2 && this.closest > 150 && this.rail;
          value *= 0.34 + covered * 0.77 + (covered > 0.99 ? 0.63 : 0);
          if (pressure && covered < 0.78 && delay < 0.09) value *= 0.48;
        }
        if (t.charging && t.charging.left > tm + delay - 0.12) value *= 1.32;
        if (this.home && tm > 0.9) value *= 0.6;
        // 直道里，贴墙的目标可以突然换到另一侧。把它退一个车身之后的断面也纳入瞄准。
        if (!beam && !this.home && !this.frag && b === 0 && tm > 0.12 && tm < 1.35 &&
          min(abs(c), abs(s)) < 0.19 && along < length + 5) {
          const horizontal = abs(c) > abs(s), id = a.cell(t.x, t.y), mask = horizontal ? 5 : 10;
          if ((a.edges[id] & mask) === mask) {
            const slope = horizontal ? s : c;
            const cross = horizontal ? oy + u * s - a.cy[id] : ox + u * c - a.cx[id];
            const front = abs(cross - slope * 11);
            const back = abs(cross + slope * min(55, tm * 115));
            const precision = 0.59 * max(0, 1 - front / 10) + 0.41 * max(0, 1 - back / 11);
            const press = 141 * precision / (1 + tm * 0.9);
            value = max(value, press);
          }
        }
        if (!beam && tm > 0.4 && min(abs(c), abs(s)) < 0.065) {
          const center = abs(c) > abs(s) ? t.y : t.x;
          const axis = abs(c) > abs(s) ? oy + u * s : ox + u * c;
          const id = a.cell(t.x, t.y), mask = abs(c) > abs(s) ? 5 : 10;
          if ((a.edges[id] & mask) === mask && abs(axis - (floor(center / 64) * 64 + 32)) < 7) value *= 1.45;
        }
        if (value > score) { score = value; this.hit = t.id; this.arrival = tm; }
      }
      if (wall === INF) break;
      travel += length;
      ox += length * c + nx * (this.laser ? 0.03 : 0.02);
      oy += length * s + ny * (this.laser ? 0.03 : 0.02);
      const v = 2 * (c * nx + s * ny); c -= v * nx; s -= v * ny;
    }
    if (selfTime > this.arrival + 0.14 && score > 41) self *= 0.26;
    if (friendlyTime > this.arrival + 0.3 && score > 53 && !beam) friendly *= 0.22;
    if (me.kit?.type === 'magnet' || me.kit?.type === 'aegis') self *= 0.18;
    this.risk = self + friendly;
    return score - self - friendly;
  }
  // 蓄力期间敌人可以倒车或转向。按墙和履带的真实约束，采样几组极端操作，
  // 同时对准不动的车和多种规避动作。目标正在蓄力的时间不允许移动。
  private reach(e: Enemy) {
    const ticks = this.rail ? 54 : 42;
    const locked = round((e.t.charging?.left || 0) * 120);
    const steps = max(0, ticks - locked);
    const turn: Pose[] = [];
    const a = this.arena;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const pt = pose(e.t);
      for (let left = steps; left > 0; left -= 4) a.advance(pt, i, j, min(1, left * 0.25));
      turn.push(pt);
    }
    e.escape = turn;
    // 取法线方向可达范围的中点，避免贴墙目标一倒车就离开光路。
    const c = cos(e.angle), s = sin(e.angle);
    let lo = 0, hi = 0;
    for (const p of turn) {
      const dx = p.x - e.t.x, dy = p.y - e.t.y;
      const side = c * dy - s * dx;
      lo = min(lo, side); hi = max(hi, side);
    }
    return e.angle + atan2((hi + lo) * 0.5, e.d);
  }
  private coverage(e: Enemy, x: number, y: number, dx: number, dy: number) {
    if (!e.escape) return 0;
    const r = this.rail ? 10.8 : 2.7;
    let count = 0;
    for (const p of e.escape) if (beamHits(x, y, dx, dy, p, r)) count++;
    return count / e.escape.length;
  }
  private option(bearing: number) {
    const m = this.me;
    const d = abs(wrap(bearing - m.angle));
    const delay = max(d / 3.9, this.cooldown);
    const raw = this.rate(m.x, m.y, bearing, this.offset, delay);
    const score = raw / (1 + max(0, delay - this.cooldown) * 1.8) - d * 2;
    if (score > this.best) {
      this.best = score; this.quality = raw; this.bearing = bearing; this.mark = this.hit; this.eta = this.arrival;
    }
  }
  aim(tick: number, stop: number) {
    const m = this.me;
    if (!this.enemies.length || m.charging || m.power === 'mine') return;
    if (this.closest > 610 && !this.rail && !this.laser) return;
    if (this.laser || this.rail) {
      for (const e of this.enemies) {
        if (performance.now() >= stop || e.t.camo || this.laser && e.d > 750) continue;
        e.trapped = this.reach(e);
      }
    }
    if (tick - this.lastTick < 20) this.option(this.lastAngle);
    this.option(m.angle);
    for (const e of this.enemies) {
      if (e.d > 560 && !this.rail && !this.laser) continue;
      if (e.t.camo && e.t.camo.left < 4.55) continue;
      const tm = this.rail ? 0.45 : this.laser ? 0.35 : max(0, (e.d - 46) / this.speed);
      const at = tm + max(this.cooldown, abs(wrap(e.angle - m.angle)) / 3.9);
      const l = this.laser || this.rail ? lead(at) : min(lead(at), 0.025 + max(0, at - 0.1) * 0.52);
      const phi = atan2(e.t.y - m.y + l * e.vy, e.t.x - m.x + l * e.vx);
      const offset = this.offset * max(0, 1 - MUZZLE / e.d);
      if (e.trapped !== undefined) this.option(e.trapped);
      this.option(e.angle - offset);
      this.option(phi - offset);
      this.option(e.angle + 0.5 * wrap(phi - e.angle) - offset);
      if (e.visible && !this.rail) {
        const a = this.arena;
        const xx = round((e.t.x - 32) / 64) * 64 + 32, yy = round((e.t.y - 32) / 64) * 64 + 32;
        if (!this.laser && !this.home && !this.frag && e.d > 66 && e.d < 252) {
          const id = a.cell(e.t.x, e.t.y), walls = a.edges[id];
          const dx = e.t.x - m.x, dy = e.t.y - m.y;
          if ((walls & 5) === 5 && abs(m.y - yy) < 23) {
            this.option(atan2(yy - m.y, dx + (dx > 0 ? 24 : -24)) - offset);
            if (abs(m.y - yy) < 3) this.option((dx > 0 ? 0 : PI) - offset);
          }
          if ((walls & 10) === 10 && abs(m.x - xx) < 23) {
            this.option(atan2(dy + (dy > 0 ? 24 : -24), xx - m.x) - offset);
            if (abs(m.x - xx) < 3) this.option((dy > 0 ? PI / 2 : -PI / 2) - offset);
          }
        }
        if (abs(m.x - xx) < 22) this.option(atan2(e.t.y - m.y, xx - m.x) - offset);
        if (abs(m.y - yy) < 22) this.option(atan2(yy - m.y, e.t.x - m.x) - offset);
      }
    }
    if (!this.rail && this.cooldown < 0.34 && performance.now() < stop) {
      const count = this.closest < 310 ? 34 : 21;
      const step = this.closest < 185 ? 0.074 : 0.096;
      for (let i = 1; i <= count; i++) {
        this.option(m.angle + i * step);
        this.option(m.angle - i * step);
        if (i % 6 === 0 && performance.now() >= stop) break;
      }
      if (this.quality > 8) {
        for (let d = 0.036; d > 0.006; d *= 0.5) {
          const center = this.bearing;
          this.option(center - d);
          this.option(center + d);
        }
      }
    }
    if (this.best > 5) { this.lastTick = tick; this.lastAngle = this.bearing; }
  }
  minScore() {
    const t = this.me;
    if (t.camo && t.camo.left > 0.36 && !this.laser && !this.rail) return 118;
    if (this.laser || this.rail) return t.powerTime > 1 ? 53 : 24;
    if (this.home) return 14;
    if (this.frag) return 19;
    const time = this.ctx.match.elapsed;
    if (time > 69.6) return 24;
    const extra = time > 60 ? 4 : time > 40 ? 2 : time > 20 ? 1 : 0;
    const reserve = t.ammo - (t.power === 'scatter' ? 2 : 0) + extra;
    if (reserve <= 1) return 147;
    if (reserve <= 2) return 118;
    if (reserve <= 3) return 92;
    if (reserve <= 4) return 68;
    if (reserve <= 5) return 54;
    if (reserve <= 6) return 46;
    if (reserve <= 7) return 38;
    if (reserve <= 8) return 33;
    if (reserve <= 9) return 28;
    return 22;
  }
}

// 搜索节点。用父指针复原完整动作，另存第一次转向和油门供本轮执行。
class State implements Pose {
  slot = -1;
  x = 0; y = 0; c = 1; s = 0; angle = 0;
  firstTurn = 0; firstGas = 0;
  spent = 0; used = 0; death = 0;
  cost = 0;
  loss = 0;
  value = 0;
  safety = 0;
  bestAim = 0;
  reward = 0;
  stuck = 0;
  steer = 0;
  gas = 0;
  previous: State | null = null;
  end = 0;
  key = 0;
  bx = 0; by = 0; bc = 1; bs = 0;
  targetX = 0; targetY = 0;
  reflections = 0;
  carry(p: State) {
    this.bx = p.bx; this.by = p.by; this.bc = p.bc; this.bs = p.bs;
    this.targetX = p.targetX; this.targetY = p.targetY;
    this.reflections = p.reflections;
  }
  start(p: Pose) {
    copy(this, p);
    this.spent = this.used = this.death = this.cost = this.loss = this.bestAim = this.reward = this.stuck = 0;
    this.previous = null; this.end = 0; this.value = 0; this.steer = this.gas = 0;
  }
  inherit(p: State, steer: number, gas: number) {
    copy(this, p);
    this.spent = p.spent; this.used = p.used; this.death = p.death;
    this.cost = p.cost; this.loss = p.loss; this.bestAim = p.bestAim;
    this.reward = p.reward; this.stuck = p.stuck;
    this.steer = steer; this.gas = gas;
    this.previous = p;
    this.firstTurn = p.end ? p.firstTurn : steer;
    this.firstGas = p.end ? p.firstGas : gas;
  }
}

// 按时间分层搜索。先比较能否活下来，再评估阵位、瞄准、推进和道具收益。
class Driver {
  arena!: Arena;
  ctx!: BotContext;
  me!: Tank;
  route!: Route;
  gun!: Gunnery;
  danger!: Danger;
  private root = new State();
  private pool: State[] = [];
  private count = 0;
  private live: State[] = [];
  private next: State[] = [];
  private options: State[] = [];
  private optionCount = 0;
  private armor = false;
  private kit = false;
  private invul = false;
  private aim = 0;
  private power = 0;
  private active = false;
  private advancing = 0;
  private heading = 0;
  private goalAngle = 0;
  private focusDist = 0;
  private corridor = false;
  private escaping = false;
  private desperate = false;
  private armed = 0;
  private endgame = false;
  private throttle = 0;
  private turn = 0;
  private dangerLevel = 0;
  private safe = false;
  private room = 0;
  private bodies: Pose[] = [];
  private crowded = false;
  private prevGas = new Float64Array(H + 1);
  private prevTurn = new Float64Array(H + 1);
  private prevEnd = 0;
  private prevTick = -1;
  private cached: State | null = null;
  private tick = 0;
  private get() {
    const i = this.count++;
    if (this.pool[i]) return this.pool[i];
    const s = this.pool[i] = new State();
    s.slot = i;
    return s;
  }
  // 保留上层父节点、复用路线和选中的子节点。其余候选在下一层直接重用。
  // 只交换池中的引用，父指针仍指向同一个节点。
  private keep(mark: number) {
    for (let i = 0; i < this.next.length; i++) {
      const s = this.next[i], j = s.slot;
      if (j < mark) continue;
      const other = this.pool[mark];
      this.pool[j] = other; other.slot = j;
      this.pool[mark] = s; s.slot = mark++;
    }
    this.count = mark;
  }
  init(ctx: BotContext, route: Route, gun: Gunnery, danger: Danger, tick: number) {
    this.arena = route.arena; this.ctx = ctx; this.route = route;
    this.gun = gun; this.danger = danger; this.tick = tick;
    const me = this.me = ctx.self;
    this.armor = me.shield;
    this.kit = me.kit?.type === 'aegis' || me.kit?.type === 'magnet';
    this.invul = me.kit?.type === 'aegis';
    this.safe = this.kit || this.armor || danger.protectedUntil > 0.6;
    this.active = danger.active;
    this.aim = gun.bearing;
    this.armed = gun.cooldown;
    const effective = gun.quality >= gun.minScore() && gun.cooldown < 0.42 &&
      (!route.recovering || gun.quality > 60);
    this.power = effective ? min(1.6, 0.32 + gun.quality / 62) : 0;
    // 压低远距离反弹射击的瞄准奖励，避免频繁停车而错失接近敌人的机会。
    if (!me.powerShots && gun.eta > 0.62)
      this.power *= clamp(1.54 - 1.24 * gun.eta, 0.12, 0.87);
    this.endgame = !ctx.enemies.length;
    this.focusDist = route.focus ? dist(me, route.focus) : INF;
    this.advancing = route.pickup || route.retreat ? 1.12 : route.visible && this.focusDist < 190 ? 0.65 : 1;
    if (this.endgame) this.advancing = 0;
    this.room = 0;
    // 二打二时，过早闯进死角容易成为全队第一辆被击毁的车。
    // 只要仍有两辆敌车，就防备交叉火力。敌方只剩一辆时恢复追击。
    if (!this.safe && !me.camo && !route.recovering && gun.closest < 332 && ctx.tanks.length === 4 &&
      ctx.enemies.length === 2 && ctx.tanks.some(t => t.id !== me.id && t.team === me.team)) {
      const rangeWeight = clamp((332 - gun.closest) / 125, 0, 1);
      const gain = route.pickup || route.retreat ? 0.37 : gun.closest < 89 && gun.quality > 92 ? 0.31 : 1;
      this.room = rangeWeight * gain * (danger.active ? 38 : 22);
    }
    const gx = route.x - me.x, gy = route.y - me.y;
    this.heading = atan2(gy, gx);
    const backward = abs(wrap(this.heading - me.angle)) > PI / 2;
    const push = !route.recovering && route.focus && (this.focusDist < 330 || route.visible ||
      route.steps[this.arena.cell(me.x, me.y)] < 7) && !route.pickup && !route.retreat && !route.focus.camo;
    this.goalAngle = this.heading + (backward && !push ? PI : 0);
    if (route.visible && push) this.goalAngle = angle(me, route.focus!);
    const walls = this.arena.edges[this.arena.cell(me.x, me.y)];
    this.corridor = (walls & 5) === 5 || (walls & 10) === 10;
    this.dangerLevel = danger.urgency < 0.7 || danger.near < 0.43 ? 2 : danger.near < 1.55 || gun.danger < 0.7 ? 1 : 0;
    this.count = 0;
    this.root.start(pose(me));
    this.crowded = false;
    let near = 69;
    let blocker: Tank | undefined;
    for (const t of ctx.tanks) if (t.alive && t.id !== me.id && !(t.camo && t.team !== me.team)) {
      const d = dist(t, me);
      if (d < near) { blocker = t; near = d; }
    }
    if (blocker) {
      this.crowded = true;
      const p = pose(blocker);
      this.bodies[0] = pose(p);
      // 贴身时对方也受我方车身阻挡。不能因预估的下一步重叠，就当面前没有车。
      const motion = min(1, norm(blocker.vx, blocker.vy) / 90);
      this.arena.obstacle = this.root;
      for (let k = 1; k <= 5; k++) {
        this.arena.advance(p, blocker.steer * 0.49, blocker.throttle * motion * 0.62);
        this.bodies[k] = this.bodies[k] || pose(p);
        copy(this.bodies[k], p);
      }
      this.arena.obstacle = undefined;
    }
    if (danger.guided) {
      const b = danger.guided, r = this.root;
      r.bx = b.x; r.by = b.y; r.bc = b.vx / WEAPONS.homing.speed; r.bs = b.vy / WEAPONS.homing.speed;
      r.targetX = danger.aimX; r.targetY = danger.aimY; r.reflections = b.bounces;
    }
  }
  private hit(p: State, k: number, id: number, heavy: boolean) {
    if (p.spent === id) return;
    if (this.kit && (!heavy || this.invul)) {
      if (!p.used) {
        p.cost += max(5, 26 - k * 0.5);
        p.used = k;
      }
    } else if (this.armor && !p.spent) {
      p.spent = id;
      p.cost += max(82, 260 - k * 4);
    } else {
      p.death = k;
      p.loss = 25000 - k * 380;
    }
  }
  // 光束在发射者自己的物理帧生效。编号靠前的车先行动，计入我方少走的一帧。
  private beam(p: State, k: number, x: number, y: number, angle: number) {
    const d = this.danger;
    for (const q of d.beams) {
      const b = q.charging!;
      const ticks = round(b.left * 120), radius = b.radius ?? 2.7;
      if (ticks > 4 * k || ticks <= 4 * (k - 1) || ticks / 120 < d.mineFreeUntil - 0.00001) continue;
      const f = (ticks - 4 * (k - 1) - (q.id < this.me.id ? 1 : 0)) * 0.25;
      const at = { x: x + (p.x - x) * f, y: y + (p.y - y) * f, angle: angle + (p.angle - angle) * f };
      for (let i = 1; i < b.path.length; i++) {
        const a = b.path[i - 1], v = b.path[i], dx = v.x - a.x, dy = v.y - a.y;
        if (!beamHits(a.x, a.y, dx, dy, at, radius + 7)) continue;
        if (beamHits(a.x, a.y, dx, dy, at, radius + (this.desperate ? 0.1 : 1.1))) {
          this.hit(p, k, -q.id - 1, true);
          break;
        }
        p.cost += beamHits(a.x, a.y, dx, dy, at, radius + 3.5) ? 58 : 13;
      }
    }
  }
  // 追踪弹采用滚动的目标点。靠近时拆细时间步，转弯率受规则上限约束。
  private guided(p: State, k: number, oldX: number, oldY: number) {
    const d = this.danger, a = this.arena;
    const base = 4 * k - 4;
    if (p.reflections > 18 || base >= d.life || p.spent === d.guideId) return;
    let x = p.bx, y = p.by, c = p.bc, s = p.bs;
    const gap2 = sq(p.x - x) + sq(p.y - y);
    const size = gap2 < 83 * 83 ? 1 : gap2 < 143 * 143 ? 2 : 4;
    for (let j = 0; j < 4; j += size) {
      const frame = d.age + base + j;
      if (frame + size >= 109) {
        const mark = (frame + size - 109) % 13;
        if (mark < size) {
          const part = (j + size - mark) * 0.25;
          let tx = oldX + (p.x - oldX) * part, ty = oldY + (p.y - oldY) * part;
          let best = sq(tx - x) + sq(ty - y);
          for (const other of d.otherTargets) {
            const t = lead(k * DT);
            const ax = other.x + t * other.vx, ay = other.y + t * other.vy;
            const r = sq(ax - x) + sq(ay - y);
            if (r < best) { tx = ax; ty = ay; best = r; }
          }
          const next = a.homingStep(a.cell(x, y), a.cell(tx, ty));
          p.targetX = next < 0 ? tx : a.cx[next]; p.targetY = next < 0 ? ty : a.cy[next];
        }
        const dx = p.targetX - x, dy = p.targetY - y;
        const cross = c * dy - s * dx, dot = c * dx + s * dy;
        const len = norm(dx, dy) || 0.001;
        const sn = size === 1 ? TURN1 : size === 2 ? TURN2 : TURN4, cs = size === 1 ? COS1 : size === 2 ? COS2 : COS4;
        if (dot > 0 && abs(cross) <= len * sn) {
          c = dx / len; s = dy / len;
        } else {
          const turn = cross > 0 ? sn : -sn, u = c;
          c = c * cs - s * turn; s = s * cs + u * turn;
        }
      }
      let left = size * (WEAPONS.homing.speed / 120);
      for (let i = 0; i < 3 && left > 0.0001; i++) {
        const v = a.ray(x, y, c, s, left);
        if (v === INF) { x += left * c; y += left * s; break; }
        if (++p.reflections > 18) return;
        x += c * v + 0.02 * a.nx; y += s * v + 0.02 * a.ny;
        const dot = 2 * (a.nx * c + a.ny * s);
        c -= dot * a.nx; s -= dot * a.ny;
        left -= v;
      }
    }
    p.bx = x; p.by = y; p.bc = c; p.bs = s;
    if (k * DT < d.protectedUntil || gap2 > sq(56)) return;
    const gap = shellGap(p, x - p.x, y - p.y);
    const pad = this.desperate ? 0.54 : min(5, 1.22 + k * 0.105);
    if (gap < pad) {
      this.hit(p, k, d.guideId, false);
    } else if (gap < 13 + pad && !p.used) {
      p.cost += sq(13 + pad - gap) * 0.082;
    }
  }
  private pursuitRisk(p: State) {
    const dx = p.x - p.bx, dy = p.y - p.by, along = dx * p.bc + dy * p.bs;
    if (along < 0 || along > 94 || p.reflections > 18) return 0;
    const cross = abs(dx * p.bs - dy * p.bc);
    return max(0, 29 + along * 0.28 - cross) * (94 - along) * 0.039;
  }
  private harm(p: State, k: number, sub = 0) {
    const d = this.danger, t = DT * (sub ? k - 1 + sub * 0.25 : k);
    const weight = sub ? 0.25 : 1, offset = sub ? 4.5 - sub : 0;
    const n = k * STRIDE, end = n + d.count[k];
    for (let i = n; i < end; i++) {
      const dx = d.x[i] - p.x - (sub ? offset * d.mx[i] : 0), dy = d.y[i] - p.y - (sub ? offset * d.my[i] : 0);
      const pad = d.pad[i];
      if (dx * dx + dy * dy > sq(39 + pad) || d.id[i] === d.guideId) continue;
      if (pad < 0) {
        if (t >= d.mineFreeUntil && dx * dx + dy * dy < sq(23.4)) this.hit(p, k, d.id[i], true);
        else if (dx * dx + dy * dy < sq(28)) p.cost += 0.4;
        continue;
      }
      if (t < d.protectedUntil - 0.001 || p.spent === d.id[i]) continue;
      const gap = shellGap(p, dx, dy) - pad;
      if (gap >= 9) continue;
      if (d.soft[i]) {
        p.cost += weight * d.soft[i] * max(0, 9 - gap) * (1.2 - t * 0.45);
        continue;
      }
      if (gap < (sub ? (this.desperate ? 0.27 : 0.82) : (this.desperate ? 0.48 : 1.38))) {
        this.hit(p, k, d.id[i], false);
        if (p.death) return;
      } else if (!p.used) {
        p.cost += weight * sq(9 - gap) * 0.084 * (1.4 - 0.55 * t);
      }
    }
  }
  // 危险不仅来自已经飞出的炮弹，也来自敌人在下一个转角能否先把炮口转过来。
  private posture(p: State, k: number) {
    const u = k * DT;
    const gun = this.gun;
    const me = this.me;
    let score = 0;
    for (let i = 0; i < gun.enemies.length; i++) {
      const e = gun.enemies[i], target = e.t;
      if (e.d > 410 || (target.camo && target.camo.left < 4.4)) continue;
      const t = lead(u), x = target.x + t * e.vx, y = target.y + t * e.vy;
      const dx = x - p.x, dy = y - p.y;
      const d = norm(dx, dy);
      if (d > 225) continue;
      if (d < 38) score -= 65 + (38 - d) * 4;
      if (!this.arena.clear(p.x, p.y, x, y, 4.5)) {
        if (d < 116 && !this.route.retreat && !this.route.pickup) {
          const a = abs(wrap(atan2(dy, dx) - p.angle));
          score -= max(0, a - 0.44) * min(18, (116 - d) * 0.38);
        }
        continue;
      }
      const bearing = atan2(dy, dx);
      const ours = abs(wrap(bearing - p.angle));
      const them = abs(wrap(bearing + PI - target.angle - target.steer * min(0.13, u) * 2.5));
      const margin = min(0.5, 19 / max(d, 1));
      const readyUs = max(this.armed - u, (ours - margin * 0.51) / 3.9, 0);
      const readyEnemy = max(e.cooldown - u, (them - margin - 0.95 * u) / 3.9, 0);
      const weight = clamp((202 - d) / 115, 0, 1.28);
      const attack = clamp((160 - d) / 82, 0, 1.25);
      const immune = e.protected > u + max(0, d - 48) / 150;
      const concealed = me.camo && me.camo.left > u;
      const protectedUs = this.danger.protectedUntil > u + max(0, d - 52) / 150;
      let value = 0;
      if (!immune || gun.rail || gun.laser) {
        value += weight * max(0, 30 - ours * 16);
        value += attack * max(0, 75 - readyUs * 245) * clamp(1 + (readyEnemy - readyUs) * 3, 0.25, 1.65);
        if (readyEnemy > 0.21 || this.safe || concealed) value += max(0, 145 - d) * 0.58;
        if (readyUs < 0.14 && (readyEnemy > 0.14 || protectedUs || concealed || this.armor)) {
          value += max(0, 115 - d) * clamp((0.14 - readyUs) * 9, 0, 1) * 1.15;
        }
      } else value -= max(0, 194 - d) * 0.68;
      if (!protectedUs && !concealed) {
        const eta = readyEnemy + max(0, d - 52) / 158;
        const factor = this.kit ? 0.1 : this.armor ? 0.36 : 1;
        let threat = 160 * max(0, 0.98 - eta) * max(0.15, 1 - 1.8 * readyEnemy);
        threat += max(0, 103 - d) * clamp((0.35 - readyEnemy) * 6, 0, 1) * 2.6;
        if (readyUs + max(0, d - 49) / 157 < readyEnemy - 0.05 && !immune && !target.shield) threat *= 0.18;
        if (immune) threat += max(0, 145 - d);
        if (readyUs > 0.12 && readyEnemy < 0.18) threat += max(0, 135 - d) * 1.1;
        if (readyUs > 0.25 && d < 98) threat += max(0, 98 - d) * 1.4;
        if (this.corridor && them < 0.3) threat += max(0, 175 - d) * 0.35;
        value -= factor * threat;
      }
      score += value;
    }
    for (const f of gun.friends) {
      const d = dist(f, p);
      if (d < 73) score -= (73 - d) * 1.1;
      if (d < 145 && f.cooldown < 0.25 && abs(wrap(angle(f, p) - f.angle)) < 0.22)
        score -= (145 - d) * 0.65;
    }
    return score;
  }
  private evaluate(p: State, k: number, from: number) {
    p.end = k;
    if (p.death) {
      p.value = -p.loss - min(500, p.cost) * 0.18 + p.bestAim;
      return;
    }
    const u = k * DT, r = this.route;
    const dt = (k - from) * DT;
    const dx = r.x - p.x, dy = r.y - p.y;
    const distance = norm(dx, dy);
    let heading = abs(wrap(p.angle - this.goalAngle));
    const progress = clamp(r.distance - distance, -85, 105) * this.advancing;
    if (r.distance < 48 && !r.recovering) heading *= 0.55;
    const headingValue = this.endgame ? 0 : -heading * (r.visible && this.focusDist < 195 ? 28 : 17);
    const body = this.escaping ? 0 : this.posture(p, k) * (r.recovering && !r.visible ? 0.1 : 1);
    const room = this.room && !this.escaping ? this.room * this.arena.openness(p.x, p.y) : 0;
    const advance = r.recovering ? progress * 1.6 + headingValue * 1.4 : progress + headingValue + room;
    let aim = 0;
    if (this.power && u < 0.65) {
      const error = abs(wrap(p.angle - this.aim));
      aim = this.power * max(0, 60 - 62 * error - 36 * min(1, error * 6) - max(0, u - this.armed) * 79);
      p.bestAim = max(p.bestAim, aim);
    }
    let bonus = 0;
    if (r.pickup && norm(p.x - r.gx, p.y - r.gy) < 25.8) bonus = r.value * 4;
    for (const z of this.ctx.powerups) if (z.type === 'mine' && dist(z, p) < 28) bonus -= 100;
    p.reward += (advance * 0.46 + body * 0.92 + bonus) * dt * (1.5 - u * 0.75);
    const closeness = from === 0 ? 1 : 1 / (1 + u * 1.6);
    let danger = this.active && !p.used ? this.danger.future(p, k) : 0;
    if (this.danger.guideId && !p.used && p.spent !== this.danger.guideId &&
      this.danger.life > k * 4 && this.danger.protectedUntil < k * DT + 0.15)
      danger += this.pursuitRisk(p);
    p.value = p.reward + advance * 0.72 + body * closeness + aim * 0.22 + p.bestAim + bonus * 0.9 -
      p.cost - p.stuck - danger * 0.72;
    p.safety = -p.cost - danger * 0.88 - p.stuck * 0.42 + min(20, dist(p, this.me)) * 0.22;
    if (this.escaping) {
      p.value = -p.cost - danger * (this.desperate ? 0.5 : 1.4) - p.stuck * 0.6 +
        dist(p, this.me) * 0.18 + progress * 0.05;
    }
    if (p.firstGas === this.throttle) p.value += 1.65;
    if (p.firstTurn === this.turn) p.value += 0.72;
    if (p.firstGas === 0 && !this.endgame) p.value -= 1.4;
    if (this.endgame) p.value -= dist(p, this.me) * 0.24;
    // 对位置和方向分桶，让前冲、刹车和倒车都保有后续分支。
    const grid = this.escaping ? (k <= 6 ? 4 : k < 13 ? 7 : 11) : k < 5 ? 4 : k < 12 ? 8 : 13;
    p.key = ((round(p.x / grid) * 512 + round(p.y / grid)) * 128 + round(p.angle / (k < 6 ? 0.23 : 0.4)));
  }
  private run(p: State, from: number, end: number) {
    const a = this.arena;
    if (this.danger.guideId) p.carry(p.previous!);
    for (let k = from + 1; k <= end; k++) {
      const x = p.x, y = p.y, angle = p.angle;
      // 单履带支点会使炮管在四帧内扫过来弹。仅近距离时逐物理帧积分。
      if (this.crowded && k <= 5) {
        const body = this.bodies[k];
        if (!touches(x, y, p.c, p.s, body)) a.obstacle = body;
        else if (!touches(x, y, p.c, p.s, this.bodies[0])) a.obstacle = this.bodies[0];
      }
      const fine = k <= FINE && this.danger.fine[k] !== 0;
      if (fine) {
        for (let t = 1; t <= 4; t++) {
          a.advance(p, p.steer, p.gas, 0.25);
          this.harm(p, k, t);
          if (p.death) break;
        }
        if (p.death) { a.obstacle = undefined; break; }
      } else a.advance(p, p.steer, p.gas);
      if (this.crowded) a.obstacle = undefined;
      if (p.gas && sq(p.x - x) + sq(p.y - y) < 0.7) p.stuck += this.route.recovering ? 5 : 1.25;
      if (this.danger.guideId) this.guided(p, k, x, y);
      if (this.danger.beams.length && !p.death) this.beam(p, k, x, y, angle);
      if (this.active && !fine && !p.death) this.harm(p, k);
      if (p.death) break;
    }
    this.evaluate(p, end, from);
  }
  private drive(p: State, steer: number, gas: number, end: number) {
    const q = this.get();
    q.inherit(p, steer, gas);
    this.run(q, p.end, end);
    this.options[this.optionCount++] = q;
  }
  private expand(p: State, end: number, full: boolean) {
    const start = p.end;
    const count = end - start;
    const goal = this.power && start < 10 ? this.aim : this.goalAngle;
    const error = wrap(goal - p.angle);
    const snap = clamp(error / (ROT * count), -1, 1);
    for (let i = -1; i <= 1; i++) {
      this.drive(p, i, 1, end);
      this.drive(p, i, -1, end);
      if (full || i === 0) this.drive(p, i, 0, end);
    }
    if (abs(snap) < 0.977 && abs(snap) > 0.035) {
      this.drive(p, snap, 1, end);
      this.drive(p, snap, -1, end);
      if (full) this.drive(p, snap, 0, end);
    }
  }
  private prior(from: number, end: number) {
    if (!this.cached || !this.active) return;
    const offset = round((this.tick - this.prevTick) / 4);
    if (offset < 0 || offset + from >= this.prevEnd) { this.cached = null; return; }
    let p = this.cached;
    const stop = min(end, this.prevEnd - offset);
    while (from < stop) {
      let until = from + 1;
      while (until < stop && this.prevGas[offset + until] === this.prevGas[offset + from] &&
        this.prevTurn[offset + until] === this.prevTurn[offset + from]) until++;
      const q = this.get();
      q.inherit(p, this.prevTurn[offset + from], this.prevGas[offset + from]);
      this.run(q, from, until);
      if (q.death) { this.cached = null; return; }
      from = until; p = q;
    }
    if (stop < end) {
      this.expand(p, end, false);
      this.cached = null;
    } else {
      this.options[this.optionCount++] = p;
      this.cached = p;
    }
  }
  // 大量相似的追击路线容易挤掉唯一能逃生的分支。保留一小部分名额，
  // 只比较弹道余量，并鼓励它们和已经选中的路线在空间上分离。
  private diversity(width: number, k: number) {
    const out = this.next, list = this.options;
    const maxD = min(30, 3.7 * k);
    while (out.length < width) {
      let best = -INF, chosen: State | undefined;
      for (let i = 0; i < this.optionCount; i++) {
        const p = list[i];
        if (p.death) continue;
        if (p.safety + maxD < best) continue;
        let d2 = maxD * maxD;
        for (let j = 0; j < out.length; j++) {
          const other = out[j];
          if (other.key === p.key) { d2 = 0; break; }
          d2 = min(d2, sq(p.x - other.x) + sq(p.y - other.y) + 64 * sq(p.angle - other.angle));
        }
        if (!d2) continue;
        const merit = p.safety + sqrt(d2);
        if (merit > best || merit === best && chosen && p.value > chosen.value) { best = merit; chosen = p; }
      }
      if (!chosen) break;
      out.push(chosen);
    }
  }
  search(budget: number) {
    this.escaping = false; this.desperate = false;
    let best = this.plan(budget);
    // 常规搜索的靠前分支若都遇险，暂时撤掉进攻奖励，给远离目标的退路一次完整搜索。
    if (best.death && performance.now() < budget - 0.18) {
      this.escaping = true;
      const alternative = this.plan(budget);
      if ((!alternative.death && alternative.end >= best.death) ||
        alternative.death > best.death) best = alternative;
      if (best.death && performance.now() < budget - 0.18) {
        this.desperate = true;
        const squeeze = this.plan(budget);
        if ((!squeeze.death && squeeze.end >= best.death) ||
          squeeze.death > best.death) best = squeeze;
      }
      this.escaping = false;
    }
    return best;
  }
  // 后续只会扩展少数路线。直接维护按分值排序、每个位置和角度桶至多一条的短表。
  private select(limit: number) {
    let winner = this.options[0];
    const list = this.next;
    list.length = 0;
    for (let i = 0; i < this.optionCount; i++) {
      const p = this.options[i];
      if (p.value > winner.value) winner = p;
      const n = list.length;
      if (p.death || n === limit && p.value <= list[n - 1].value) continue;
      let j = 0;
      while (j < n && list[j].key !== p.key) j++;
      if (j < n && list[j].value >= p.value) continue;
      if (j === limit) j--;
      while (j > 0 && list[j - 1].value < p.value) {
        list[j] = list[j - 1]; j--;
      }
      list[j] = p;
    }
    return list[0] || winner;
  }
  private plan(budget: number) {
    const severe = this.dangerLevel === 2, active = this.active;
    const maxStep = this.escaping || this.dangerLevel > 0 ? H : active ? 39 : 15;
    const width = this.escaping ? 16 : severe ? 10 : this.dangerLevel ? 8 : active ? 6 : 4;
    this.live.length = 1; this.live[0] = this.root;
    this.cached = this.root;
    let winner = this.root;
    for (let k = 0; k < maxStep;) {
      const step = this.escaping && k === 0 ? (this.desperate ? 1 : 3) :
        k === 0 ? (this.dangerLevel > 0 || this.power ? 2 : 3) : k < 8 ? 3 : k < 20 ? 4 : 6;
      const end = min(maxStep, k + step);
      this.optionCount = 0;
      this.prior(k, end);
      const mark = this.count;
      for (let j = 0; j < this.live.length; j++) {
        this.expand(this.live[j], end, k < 8 || severe);
        if ((j & 1) === 0 && performance.now() >= budget) break;
      }
      const spare = active && end < maxStep && (this.dangerLevel || this.escaping) ?
        (this.escaping ? 4 : severe ? 3 : 2) : 0;
      winner = this.select(width - spare);
      if (winner.death || performance.now() >= budget) break;
      if (spare) this.diversity(width, end);
      if (this.next.length === 0) break;
      this.keep(mark);
      const old = this.live; this.live = this.next; this.next = old;
      k = end;
    }
    return winner;
  }
  save(p: State) {
    this.prevEnd = p.end; this.prevTick = this.tick;
    this.turn = p.firstTurn; this.throttle = p.firstGas;
    while (p.previous) {
      for (let k = p.previous.end; k < p.end; k++) {
        this.prevGas[k] = p.gas; this.prevTurn[k] = p.steer;
      }
      p = p.previous;
    }
  }
}

// 驾驶器给出第一段动作后，逐帧选择实际开火和启用防御的时刻。
export class ContestantBot extends AbstractPlayer {
  private terrain?: Arena;
  private route?: Route;
  private danger = new Danger();
  private guns = new Gunnery();
  private driver = new Driver();
  private last = -1;
  constructor() { super(CONTEST_PROFILE); }

  // 试射后追到炮弹寿命结束，评价弹跳是否会把退路和我方半场反复封住。
  // 先用驾驶方案检查近期交叉，再用各车附近的路径长度估算以后的风险。
  private trail(x: number, y: number, bearing: number, error: number, fire: number, plan: State) {
    const a = this.terrain!, g = this.guns, m = g.me;
    let c = cos(bearing + error), s = sin(bearing + error);
    let ox = x + MUZZLE * cos(bearing), oy = y + MUZZLE * sin(bearing);
    let t = 0, own = 0, side = 0, enemy = 0, cross = 0;
    for (let b = 0; b <= 18 && t < 1050; b++) {
      const wall = a.ray(ox, oy, c, s, 1050 - t);
      const nx = a.nx, ny = a.ny, len = min(wall, 1050 - t);
      const weight = min(1, len / 107) / (1 + t * 0.0013);
      if (b) {
        const dx = x - ox, dy = y - oy, u = clamp(dx * c + dy * s, 0, len);
        const d = norm(dx - u * c, dy - u * s);
        if (d < 111 && (t + u) / 140 >= max(m.magnet || 0, m.aegis || 0)) {
          own += weight * sq(1 - d / 111) * (d < 39 ? 1.4 : 1);
        }
        if (t < 260) {
          let q = plan;
          while (q.previous) {
            const v = (q.end * 4 - fire + 1) * 140 / 120 - t;
            if (v < -8) break;
            if (v <= len + 8) {
              const gap = shellGap(q, ox + c * clamp(v, 0, len) - q.x, oy + s * clamp(v, 0, len) - q.y);
              if (gap < 18 && q.end * DT >= max(m.magnet || 0, m.aegis || 0)) {
                cross = max(cross, (18 - gap) * 2 / (0.53 + q.end * 0.035));
              }
            }
            q = q.previous;
          }
        }
      }
      for (const f of g.friends) {
        const dx = f.x - ox, dy = f.y - oy, u = clamp(dx * c + dy * s, 0, len);
        const d = norm(dx - u * c, dy - u * s);
        if (d < 106 && (f.aegis || 0) < (t + u) / 140) side += weight * sq(1 - d / 106);
      }
      for (const e of g.enemies) {
        const dx = e.t.x - ox, dy = e.t.y - oy, u = clamp(dx * c + dy * s, 0, len);
        const d = norm(dx - u * c, dy - u * s);
        if (d < 110 && b && e.protected < (t + u) / 140)
          enemy += weight * sq(1 - d / 110);
        if (d < 70 && (e.t.magnet || 0) > (t + u) / 140 && a.clear(ox + u * c, oy + u * s, e.t.x, e.t.y, 3))
          side += 5;
      }
      if (wall === INF) break;
      t += len;
      ox += len * c + 0.02 * nx; oy += len * s + 0.02 * ny;
      const v = 2 * (c * nx + s * ny); c -= v * nx; s -= v * ny;
    }
    const protectedUs = m.kit?.type === 'aegis' || m.kit?.type === 'magnet';
    return max(0, min(58, own * 19 + cross) * (protectedUs ? 0.3 : m.shield ? 0.7 : 1) +
      min(60, side * 21) - min(13, enemy * 5));
  }

  // 激光在转向、移动之后才锁定。小角度误差在碰到墙端点时可能被放大，
  // 最终确认用开火时的车姿，检查多组误差下所有折返段。
  private safeLaser(x: number, y: number, bearing: number, stop: number) {
    const a = this.terrain!, g = this.guns;
    const pose = { x, y, angle: bearing };
    const px = x + MUZZLE * cos(bearing), py = y + MUZZLE * sin(bearing);
    for (let j = -24; j <= 24; j++) {
      if ((j & 7) === 0 && performance.now() >= stop) return false;
      const dir = bearing + CONTEST_PROFILE.error * j / 24;
      let c = cos(dir), s = sin(dir), ox = px, oy = py;
      let left = WEAPONS.laser.range, corners = 0;
      for (let b = 0; b <= WEAPONS.laser.bounces && left > 0; b++) {
        const t = a.ray(ox, oy, c, s, left), len = min(t, left);
        if (b && beamHits(ox, oy, c * len, s * len, pose, 3.35)) return false;
        for (const ally of g.friends)
          if ((ally.aegis || 0) < 0.43 && beamHits(ox, oy, c * len, s * len, ally, 6)) return false;
        if (t === INF) break;
        const nx = a.nx, ny = a.ny, v = 2 * (c * nx + s * ny);
        // 连续经过圆角时，邻近光线可能完全分散。换一个开火姿态再试。
        if (b < WEAPONS.laser.bounces && abs(nx * ny) > 0.0001 && ++corners > 1) return false;
        ox += t * c + 0.03 * nx; oy += t * s + 0.03 * ny;
        c -= v * nx; s -= v * ny; left -= t;
      }
    }
    return true;
  }

  private fireTime(ctx: BotContext, p: State, ticks: number, limit: number) {
    const m = ctx.self, g = this.guns, d = this.danger, a = this.terrain!;
    const first = max(1, Math.ceil(m.cooldown * 120 - 0.00001));
    if (first > ticks || !ctx.enemies.length) return 0;
    if (d.frag) return d.burst && (!p.death || m.shield || m.aegis || m.magnet) ? 1 : 0;
    if (m.power === 'mine') {
      if (!m.camo && p.firstGas > 0 && (p.firstTurn === 0 || this.route!.distance > 32) &&
        g.friends.every(t => dist(t, m) > 100)) return first;
      return 0;
    }
    if (!m.ammo && !m.powerShots) return 0;
    if ((g.laser || g.rail) && !m.shield && !m.aegis &&
      (d.urgency < 0.62 && !m.magnet || g.danger < 0.5)) return 0;
    if (g.closest > 680 && !g.rail && !g.laser && !g.home) return 0;
    const s = pose(m);
    let best = 0, when = 0, bx = 0, by = 0, ba = 0, points = 0;
    const threshold = (p.death && p.death <= 7 && !g.laser && !g.rail) ? 11 : g.minScore();
    for (let i = 1; i <= ticks; i++) {
      a.advance(s, p.firstTurn, p.firstGas, 0.25);
      if (i < first) continue;
      const raw = g.rate(s.x, s.y, s.angle, g.offset, 0);
      if (raw < threshold && !(g.home && raw > -2 && g.closest < 510 && abs(wrap(s.angle - this.driverHeading(m))) < 0.18)) continue;
      if (raw < best && when) continue;
      const arrival = g.arrival;
      if (arrival > 0.75 && !m.powerShots && !p.death && ctx.match.elapsed < 68) {
        const floor = m.ammo === 10 ? 28 : m.ammo >= 8 ? 36 : 43;
        if (raw < floor && g.closest > 135) continue;
      }
      const enemy = ctx.tanks[g.hit];
      if (enemy && arrival < 0.7 && !g.home && !g.frag && !g.rail && !g.laser && !p.death) {
        const dx = enemy.x - s.x, dy = enemy.y - s.y, range = norm(dx, dy);
        const aim = wrap(atan2(dy, dx) - s.angle - g.offset * (1 - MUZZLE / range));
        const direct = range < 139 && a.clear(s.x, s.y, enemy.x, enemy.y);
        if (direct && arrival < 0.47 && abs(aim) < 0.53 && m.power !== 'scatter') {
          const off = abs(aim) * range;
          const closing = 108 * p.firstGas * cos(aim) - (dx * enemy.vx + dy * enemy.vy) / range;
          const canClose = max(0, range - 64) / max(1, closing);
          const threat = max(enemy.cooldown, abs(wrap(atan2(-dy, -dx) - enemy.angle)) / 3.9 - 0.06);
          // 有先手时把射击留到贴身。大角度擦边弹若能在数帧内校正，也不急着打。
          if (off > 9.5 && range > 54 && p.firstTurn * aim > 0.004 && threat > 0.025 && raw < 140) continue;
          if (range > 67 && canClose < 0.24 && (threat > canClose - 0.035 || m.shield || m.camo ||
            m.magnet || m.aegis) && arrival > 0.1 && m.power !== 'rapid') continue;
        }
      }
      if (!g.home && raw < g.quality * 0.85 && raw < 129 && arrival > 0.16 &&
        abs(wrap(g.bearing - m.angle)) < 1.2 && !p.death) continue;
      let robust = raw;
      if (m.power === 'scatter' && m.ammo >= 2) {
        const l = g.rate(s.x, s.y, s.angle, -0.17, 0);
        const r = m.ammo > 2 ? g.rate(s.x, s.y, s.angle, 0.17, 0) : 0;
        robust += min(0, l) + min(0, r) + max(0, l, r) * 0.12;
      } else {
        const l = g.rate(s.x, s.y, s.angle, g.offset - 0.011, 0);
        const r = g.rate(s.x, s.y, s.angle, g.offset + 0.011, 0);
        robust = 0.54 * raw + 0.23 * (l + r);
        if ((g.laser || g.rail) && min(l, r) < -25) continue;
      }
      if (g.home && robust > -1 && !m.camo) robust = max(robust, threshold + 2);
      const score = robust - i * (raw > 80 ? 1.5 : 0.22);
      if (robust >= threshold * 0.86 && score > best) {
        best = score; when = i; bx = s.x; by = s.y; ba = s.angle; points = robust;
      }
      if ((i & 3) === 0 && performance.now() > limit) break;
    }
    if (when && g.laser && !this.safeLaser(bx, by, ba, limit)) return 0;
    if (when && !p.death && !m.powerShots && points < 126 && performance.now() < limit) {
      const risk = 0.5 * this.trail(bx, by, ba, g.offset, when, p) +
        0.25 * (this.trail(bx, by, ba, g.offset - 0.01, when, p) + this.trail(bx, by, ba, g.offset + 0.01, when, p));
      if (points - risk < threshold * 0.86) return 0;
    }
    return when;
  }
  private driverHeading(m: Tank) {
    return atan2(this.route!.y - m.y, this.route!.x - m.x);
  }
  private use(ctx: BotContext, p: State, ticks: number, fire: number) {
    const m = ctx.self;
    if (!m.kit) return false;
    const g = this.guns, d = this.danger;
    if (ctx.powerups.some(t => dist(t, m) < 36 && (t.type === 'aegis' || t.type === 'magnet' || t.type === 'camo')))
      return true;
    if (m.kit.type === 'camo') {
      return !fire && (g.closest < 275 || m.kit.left < 0.45 || ctx.bullets.some(b =>
        b.kind === 'homing' && b.owner !== m.id && dist(m, b) < 155));
    }
    const dt = ticks / 120 + 0.055;
    if ((p?.used && p.used * DT <= dt) || (p?.death && p.death * DT <= dt)) return true;
    if (d.urgency < dt || (g.danger < dt + 0.02 && g.closest < 86)) return true;
    if (m.kit.type === 'magnet' && (d.near < 0.18 || g.danger < 0.22)) return true;
    return false;
  }
  override decide(context: PlayerContext): Decision {
    const start = performance.now();
    const ctx = context.observe(), m = ctx.self, tick = context.tick;
    const a = this.terrain ??= new Arena(ctx.map);
    const route = this.route ??= new Route(a);
    const d = this.danger, g = this.guns, driver = this.driver;
    route.update(ctx);
    g.prepare(ctx, a);
    if (this.last < 0 && tick === 0) {
      this.last = tick;
      const diff = wrap(this.driverHeading(m) - m.angle);
      const reverse = abs(diff) > PI * 0.55;
      return {
        segments: [{
          ticks: 8, steer: clamp(wrap(diff + (reverse ? PI : 0)) / 0.26, -1, 1),
          throttle: abs(sin(diff)) < 0.79 ? (reverse ? -1 : 1) : 0
        }]
      };
    }
    d.start(ctx, a);
    if (m.charging) {
      return {
        segments: [{
          ticks: min(6, max(1, round(m.charging.left * 120))),
          ...(m.kit && d.urgency < 0.13 ? { use: 'once' as const } : {})
        }]
      };
    }
    if (d.frag?.primed) g.cooldown = max(g.cooldown, min(d.frag.fuse || 0, g.cooldown + 0.46));
    // 各阶段共用同一个起点，给最终弹道核验和返回计划留出时间余量。
    if (!d.frag && performance.now() - start < 2.95) g.aim(tick, start + 2.75);
    driver.init(ctx, route, g, d, tick);
    const p = driver.search(start + 4.32);
    let ticks = (g.closest < 85 && d.near > 0.27 || p.death && p.death <= 4 || m.kit && d.urgency < 0.08) ? 2 :
      g.closest < 240 || d.active || g.quality > 10 ? 4 : route.distance < 62 ? 6 : 9;
    const fire = performance.now() - start < 5.15 ? this.fireTime(ctx, p, ticks, start + 5.65) : 0;
    if (fire && g.closest < 142 && !g.laser && !g.rail) ticks = fire;
    const use = this.use(ctx, p, ticks, fire);
    driver.save(p);
    this.last = tick;
    const first: DecisionSegment = { ticks: fire > 1 ? fire - 1 : ticks, steer: p.firstTurn, throttle: p.firstGas };
    if (use) first.use = 'once';
    if (fire === 1) first.fire = 'once';
    if (fire > 1) return { segments: [first, { ticks: ticks - fire + 1, steer: p.firstTurn, throttle: p.firstGas, fire: 'once' }] };
    return { segments: [first] };
  }
}
