import { clamp, type Moment, type Replay, type Snapshot } from './data'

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

// The fitted axis is modulo π. Read steep lines from north to south on
// *both* sides of the vertical, including a modest lean to the west.
export function readingAngle(angle: number) {
  return angle < -Math.PI / 3 ? angle + Math.PI : angle
}

const median = (a: number, b: number, c: number) => clamp(b, Math.min(a, c), Math.max(a, c))

// Apply each change gradually over the surrounding five intervals. Their
// cubic ramps overlap and have zero slope at the limits of the window.
// Game hours matter here: two saves an hour apart must not speed up a
// movement that takes several days. A three-point median rejects one-save
// detours when a pocket briefly changes the principal section.
export function trajectory(samples: (Pose | undefined)[], clock: number[], m: Moment, world: number): Pose {
  let first = samples[3] ? 3 : 4,
    last = first
  while (first > 0 && samples[first - 1]) first--
  while (last < 7 && samples[last + 1]) last++
  const at = (j: number) => samples[clamp(j, first, last)]!
  const anchor = at(3).x
  const x = (v: number) => v - world * Math.round((v - anchor) / world)
  // The end ramps need one additional timestamp (metadata only). Clamping
  // them to the decoded window would retime a ramp as the window slides.
  const time = (j: number) => clock[clamp(m.left.i + j - 3, 0, clock.length - 1)]
  const now = clamp(m.clock, time(first), time(last))
  const result: Pose = { x: 0, y: 0, size: 0, angle: 0, stretch: 0 }
  let rest = 1,
    secondMoment = 0,
    normal = 0
  for (let j = 1; j <= 6; j++) {
    const start = time(j - 2),
      end = time(j + 3)
    const t = j === 6 || end <= start ? 0 : clamp((now - start) / (end - start), 0, 1)
    const next = t * t * (3 - 2 * t)
    const w = rest - next
    rest = next
    if (!w) continue
    const a = at(j - 1),
      b = at(j),
      c = at(j + 1)
    const px = median(x(a.x), x(b.x), x(c.x)),
      py = median(a.y, b.y, c.y)
    result.x += w * px
    result.y += w * py
    secondMoment += w * (px * px + py * py)
    normal += w * (b.normal ?? 0)
    result.angle += w * median(a.angle, b.angle, c.angle)
    result.size += w * median(a.size, b.size, c.size)
    result.stretch += w * median(a.stretch, b.stretch, c.stretch)
  }
  // A split can move the main contact by several text widths. Bow the
  // path into friendly territory instead of cutting across the salient.
  // Spread is measured after outlier rejection and varies continuously.
  const spread = Math.sqrt(Math.max(0, secondMoment - result.x ** 2 - result.y ** 2))
  const offset = normal * clamp((spread - 1.5 * result.size) * 0.6, 0, 1.8 * result.size)
  result.x -= Math.sin(result.angle) * offset
  result.y += Math.cos(result.angle) * offset
  return result
}
