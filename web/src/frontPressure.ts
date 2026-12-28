import type { Raster, Snapshot } from './data'
import type { MotionSource } from './flow'
import { wrap } from './contours'

// A combat log names a province, not an axis or a distance. Fit one local
// movement to the widest clear part of an observed two-sided contact.
type Site = { x: number; y: number; nx: number; ny: number; radius: number }
type Fight = { a: number; b: number; peaks: number[]; counter?: number[] }

function site({ ids, w, h }: Raster, border: number[], a: number, b: number) {
  const at = (x: number, y: number) => ids[Math.floor(y) * w + wrap(Math.floor(x), w)]
  let best: Site | undefined
  function consider(x: number, y: number) {
    // Stop the footprint at any other province, including water. Measuring
    // to cell faces keeps the two lookups identical across the shared edge.
    let r = Math.min(12, w / 2, y, h - y),
      nx = 0,
      ny = 0
    const minimum = best?.radius ?? 1.5
    for (let j = Math.floor(y - r); j < y + r; j++) {
      const v = j + 0.5 - y
      for (let i = Math.floor(x - r); i < x + r; i++) {
        const u = i + 0.5 - x,
          id = at(i, j)
        if (id !== a && id !== b) {
          r = Math.min(r, Math.hypot(Math.max(0, Math.abs(u) - 0.5), Math.max(0, Math.abs(v) - 0.5)))
          if (r <= minimum) return
        } else {
          // Estimate the inward normal across several pixels of the stepped
          // raster edge. A single horizontal/vertical step is a poor guide.
          const weight = Math.max(0, 12 - u * u - v * v) * (id === a ? 1 : -1)
          nx += weight * u
          ny += weight * v
        }
      }
    }
    const length = Math.hypot(nx, ny)
    if (!length) return
    nx /= length
    ny /= length
    // In a narrow salient the same opponent can also be on the far bank.
    // Leave that bank still, even when no third province limits the disk.
    for (let d = 0.5; d < r; d += 0.5) {
      if (at(x + nx * d, y + ny * d) !== a || at(x - nx * d, y - ny * d) !== b) {
        r = d - 0.5
        break
      }
    }
    if (r > minimum) best = { x, y, nx, ny, radius: r }
  }
  for (let k = 0; k + 3 < border.length; k += 4) {
    const x = border[k],
      y = border[k + 1],
      dx = border[k + 2] - x,
      dy = border[k + 3] - y
    const n = Math.max(Math.abs(dx), Math.abs(dy))
    for (let i = 0.5; i < n; i++) {
      consider(x + (dx * i) / n, y + (dy * i) / n)
      if (best?.radius === 12) return best
    }
  }
  return best
}

export function pressureSites(repo: MotionSource, left: Snapshot, right: Snapshot, shapes: Float32Array) {
  const fights: Fight[] = []
  if (right.i !== left.i + 1 || left.stamp.run !== right.stamp.run) return fights
  const reports = repo.clashesAt?.(right.i)
  if (!reports?.length) return fights
  const first = repo.clock[left.i],
    last = repo.clock[right.i]
  const peaks = new Map<number, number[]>()
  // Even a log entry exactly on a save gets a smooth approach and return
  // within this interval. Long intervals still have a short local pulse.
  const margin = Math.min(8, (last - first) * 0.25)
  const easeEnd = (d: number) => margin * Math.max(0, 1 - d / (2 * margin)) ** 2
  for (const [id, time] of reports) {
    if (time <= first || time > last) continue
    if (!peaks.has(id)) peaks.set(id, [])
    peaks.get(id)!.push(time + easeEnd(time - first) - easeEnd(last - time))
  }
  const still = new Set<number>()
  for (const f of right.data.fronts) for (const [e] of f.edges) still.add(e)
  const candidates = []
  for (const f of left.data.fronts)
    for (const [e, i, j] of f.edges) {
      if ((!peaks.has(i) && !peaks.has(j)) || !still.has(e)) continue
      const p = left.controller[i],
        q = left.controller[j]
      if (!p || !q || p === q || p !== right.controller[i] || q !== right.controller[j]) continue
      const [a, b] = peaks.has(i) ? [i, j] : [j, i]
      const border = repo.atlas.borders[e]
      const s = border && site(repo.raster, border, a, b)
      if (s) candidates.push({ a, b, s })
    }
  // A point on either bank needs the same displacement, including at a
  // three-way junction. Prefer a broad, legible contact over several ticks.
  const used = new Set<number>()
  for (const { a, b, s } of candidates.sort((u, v) => v.s.radius - u.s.radius)) {
    if (used.has(a) || used.has(b)) continue
    const shape = [s.x, s.y, s.nx * s.radius, s.ny * s.radius]
    for (const id of [a, b]) {
      used.add(id)
      shapes.set(shape, 4 * id)
    }
    fights.push({ a, b, peaks: peaks.get(a)!, counter: peaks.get(b) })
  }
  return fights
}

export function excursion(peaks: number[] | undefined, clock: number, first: number, last: number) {
  if (!peaks || clock <= first || clock >= last) return 0
  let power = 0
  for (const peak of peaks) {
    const span = Math.min(21, clock < peak ? peak - first : last - peak)
    const t = Math.max(0, 1 - Math.abs(clock - peak) / span)
    // Merge close reports smoothly. Taking the larger pulse would make
    // the line turn abruptly at the midpoint between two reports.
    power += (1 - power) * t * t * (3 - 2 * t)
  }
  // Scale down very short saves so an hour-long interval cannot flash.
  return power * Math.min(1, (last - first) / 12)
}
