import { clamp, type Front, type Moment, type Replay, type Snapshot } from './data'

export type Pose = { x: number; y: number; angle: number; size: number; stretch: number; normal?: number }

// The player loads three saves on either side of a transfer. Never consume
// additional frames that happen to be cached after watching or seeking.
export function motionWindow(repo: Replay, m: Moment) {
  const i = m.left.i
  const frames: (Snapshot | undefined)[] = Array(8).fill(undefined)
  frames[3] = m.left
  for (const step of [-1, 1]) {
    for (let k = 3 + step; k >= 0 && k < frames.length; k += step) {
      const j = i + k - 3
      if (repo.meta.frames[j]?.run !== m.left.stamp.run) break
      const s = k === 4 && m.t ? m.right : repo.at(repo.clock[j])?.left
      if (!s) break
      frames[k] = s
    }
  }
  return frames
}

// A line has no preferred direction, but a number does. Choose readable
// tilts for a whole uninterrupted contact before smoothing its motion. The
// fit error is periodic over a half turn, the cost of rotating text isn't.
// This lets a steep front pass through vertical without flipping either label.
// Dynamic programming on a 2° grid, from −88° to +88°. Each row of
// parents keeps the cheapest preceding tilt within 8° of each candidate.
const step = Math.PI / 90
const limit = 44
const tilts = Array.from({ length: 2 * limit + 1 }, (_, i) => (i - limit) * step)
const turn = 4
const turnCost = Array.from({ length: turn + 1 }, (_, d) => 8 * (d * step) ** 2)
export function planTilts(axes: number[]) {
  const n = tilts.length
  let previous = new Float64Array(n),
    next = new Float64Array(n)
  const parents = new Uint8Array(n * axes.length)
  for (let i = 0; i < axes.length; i++) {
    for (let j = 0; j < n; j++) {
      const end = Math.min(n - 1, j + turn)
      let cost = Infinity,
        best = j
      for (let k = Math.max(0, j - turn); k <= end; k++) {
        const penalty = previous[k] + turnCost[Math.abs(j - k)]
        if (penalty < cost) {
          cost = penalty
          best = k
        }
      }
      parents[i * n + j] = best
      next[j] = cost + Math.sin(axes[i] - tilts[j]) ** 2
    }
    const swap = previous
    previous = next
    next = swap
  }
  let best = 0
  for (let j = 1; j < n; j++) if (previous[j] <= previous[best]) best = j
  const path: number[] = []
  for (let i = axes.length - 1; i >= 0; i--) {
    path[i] = tilts[best]
    best = parents[i * n + best]
  }
  return path
}

export function trackTilts(repo: Replay, track: number, axis: (edges: Front['edges']) => number) {
  const lines = repo.frontLines?.[track],
    points = repo.series.fronts[track]?.points
  const result = new Map<number, number>()
  if (!lines?.length || !points) return result
  let cursor = -1,
    angle = 0
  for (let i = 0; i < points.length;) {
    const first = points[i][0],
      run = repo.meta.frames[first - 1].run
    const axes: number[] = []
    while (i < points.length) {
      const frame = points[i][0]
      if (frame !== first + axes.length || repo.meta.frames[frame - 1].run !== run) break
      while (cursor + 1 < lines.length && lines[cursor + 1][0] <= frame) {
        const edges = lines[++cursor][1]
        angle = edges.length ? axis(edges) : 0
      }
      axes.push(angle)
      i++
    }
    planTilts(axes).forEach((tilt, j) => result.set(first - 1 + j, tilt))
  }
  return result
}

const median = (a: number, b: number, c: number) => clamp(b, Math.min(a, c), Math.max(a, c))

// Apply each change gradually over the surrounding five intervals. Their
// cubic ramps overlap and have zero slope at the limits of the window.
// Game hours matter here: two saves an hour apart must not speed up a
// movement that takes several days. A three-point median rejects one-save
// detours when a pocket briefly changes the principal section.
function blend<T>(
  samples: (T | undefined)[],
  clock: number[],
  m: Moment,
  add: (w: number, a: T, b: T, c: T) => void,
) {
  let first = samples[3] != null ? 3 : 4,
    last = first
  while (first > 0 && samples[first - 1] != null) first--
  while (last < 7 && samples[last + 1] != null) last++
  const at = (j: number) => samples[clamp(j, first, last)]!
  // The end ramps need one additional timestamp (metadata only). Clamping
  // them to the decoded window would retime a ramp as the window slides.
  const time = (j: number) => clock[clamp(m.left.i + j - 3, 0, clock.length - 1)]
  const now = clamp(m.clock, time(first), time(last))
  let rest = 1
  for (let j = 1; j <= 6; j++) {
    const start = time(j - 2),
      end = time(j + 3)
    const t = j === 6 || end <= start ? 0 : clamp((now - start) / (end - start), 0, 1)
    const next = t * t * (3 - 2 * t)
    const w = rest - next
    rest = next
    if (w) add(w, at(j - 1), at(j), at(j + 1))
  }
}

// The direction belongs to the contact. A collision or an absent garrison
// can interrupt a position on one side without resetting the tilt of either.
export function tiltAt(
  path: Map<number, number>,
  window: (Snapshot | undefined)[],
  clock: number[],
  m: Moment,
) {
  const samples = window.map((s) => s && path.get(s.i))
  if (samples[3] == null && samples[4] == null) return
  let angle = 0
  blend(samples, clock, m, (w, a, b, c) => {
    angle += w * median(a, b, c)
  })
  return angle
}

export function trajectory(
  samples: (Pose | undefined)[],
  clock: number[],
  m: Moment,
  world: number,
  tilt?: number,
): Pose {
  const anchor = (samples[3] ?? samples[4]!).x
  const x = (v: number) => v - world * Math.round((v - anchor) / world)
  const result: Pose = { x: 0, y: 0, size: 0, angle: tilt ?? 0, stretch: 0 }
  let secondMoment = 0,
    normal = 0
  blend(samples, clock, m, (w, a, b, c) => {
    const px = median(x(a.x), x(b.x), x(c.x)),
      py = median(a.y, b.y, c.y)
    result.x += w * px
    result.y += w * py
    secondMoment += w * (px * px + py * py)
    normal += w * (b.normal ?? 0)
    if (tilt == null) result.angle += w * median(a.angle, b.angle, c.angle)
    result.size += w * median(a.size, b.size, c.size)
    result.stretch += w * median(a.stretch, b.stretch, c.stretch)
  })
  // A split can move the main contact by several text widths. Bow the
  // path into friendly territory instead of cutting across the salient.
  // Spread is measured after outlier rejection and varies continuously.
  const spread = Math.sqrt(Math.max(0, secondMoment - result.x ** 2 - result.y ** 2))
  const offset = normal * clamp((spread - 1.5 * result.size) * 0.6, 0, 1.8 * result.size)
  result.x -= Math.sin(result.angle) * offset
  result.y += Math.cos(result.angle) * offset
  return result
}
