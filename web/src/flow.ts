import type { Moment, Replay, Snapshot } from './data'

// The film can insert visual keyframes without adding game observations to Replay.
export type MotionSource = Pick<
  Replay,
  'clock' | 'at' | 'clashesAt' | 'index' | 'codes' | 'prov' | 'raster' | 'atlas'
> & { meta: { frames: { run: number }[] } }

// Four controller palettes span three waves. Momentum for their arrival
// fields is computed over an eight-save window within the same run.
// Replay.at intentionally returns left===right on a save for the inspector.
// Only the drawing layer looks past it. Never borrow from a different run.
export function timeline(repo: MotionSource, m: Moment) {
  const l = m.left,
    i = l.i
  const near = (n: number, fallback: Snapshot) =>
    repo.meta.frames[n]?.run === l.stamp.run ? (repo.at(repo.clock[n])?.left ?? fallback) : fallback
  const right = m.right === l ? near(i + 1, l) : m.right
  return [near(i - 1, l), l, right, right === l ? l : near(i + 2, right)] as const
}

// Unit-time kernels would jump in velocity at infrequent autosaves. Use a
// common physical duration at each join, bounded by the shorter interval.
export function windows(clock: number[], frames: readonly Snapshot[]) {
  const times = frames.map((s) => clock[s.i])
  const [a, b, c] = times.slice(1).map((t, i) => t - times[i])
  return [a || b || 1, b || 1, c || b || 1]
}

// Hermite time warp. At each shared knot choose the smaller of the two
// physical speeds, even when the next autosave is a month away. The outer
// waves saturate within one adjacent interval, avoiding a jump on eviction.
export function phaseTime([past, span, next]: number[], t: number) {
  const u = 1 - t,
    start = Math.min(1, span / past),
    end = Math.min(1, span / next)
  return [
    1 + t * (start + (1 - start) * t),
    t * t * (3 - 2 * t) + t * u * (u * start - t * end),
    -u * (end + (1 - end) * u),
  ]
}

// A transfer between non-belligerents (annexation, peace settlement,
// change of tag) has no military front to propagate out of a province.
// Use the war list of the receiving save, including newly declared wars.
export function handover(repo: MotionSource, to: Snapshot) {
  const n = repo.codes.length,
    wars = new Set<number>()
  for (const [left, right] of to.data.wars) {
    const x = repo.index[left],
      y = repo.index[right]
    if (x && y) {
      wars.add(x * n + y)
      wars.add(y * n + x)
    }
  }
  return (x: number, y: number) => !wars.has(x * n + y)
}

// Index recent gains by direction. Only transfers near this component of
// this pair count: two armies can fight on opposite sides of the world.
type Gain = [number, number, number]
type Gains = Map<number, Gain[]>
const cache = new WeakMap<Snapshot, Gains>()
function gains(repo: MotionSource, n: number, run: number) {
  const prev = repo.meta.frames[n - 1],
    curr = repo.meta.frames[n]
  if (prev?.run !== run || curr?.run !== run) return
  const a = repo.at(repo.clock[n - 1])?.left,
    b = repo.at(repo.clock[n])?.left
  if (!a || !b) return
  let saved = cache.get(b)
  if (saved) return saved
  saved = new Map()
  const skip = handover(repo, b)
  for (let id = 0; id < a.controller.length; id++) {
    const x = a.controller[id],
      y = b.controller[id]
    if (!x || !y || x === y || skip(x, y)) continue
    const key = x * repo.codes.length + y
    let local = saved.get(key)
    if (!local) saved.set(key, (local = []))
    local.push([repo.prov[id][1], repo.prov[id][2], id])
  }
  cache.set(b, saved)
  return saved
}

// Every transfer is keyed by its own two endpoints. Its support is the
// same whether it is currently leading, crossing or trailing the playhead.
export function momentum(repo: MotionSource, from: Snapshot) {
  const n = from.i,
    run = from.stamp.run,
    w = repo.raster.w
  const support = [n - 1, n, n + 2, n + 3].map((i) => gains(repo, i, run))
  const strength = (
    a: number,
    b: number,
    x: number,
    y: number,
    width: number,
    height: number,
  ): [number, number] => {
    const key = a * repo.codes.length + b
    const nearby = (i: number) => {
      let lead = 0
      for (const [u, v] of support[i]?.get(key) ?? []) {
        const dx = Math.abs(u - ((x + width / 2) % w)),
          h = Math.max(0, Math.min(dx, w - dx) - width / 2),
          j = Math.max(0, Math.abs(v - y - height / 2) - height / 2)
        const radius = Math.max(6, w / 240) * (i === 0 || i === 3 ? 2 : 1)
        lead = Math.max(lead, 1 - (h * h + j * j) / (radius * radius))
        if (lead === 1) break
      }
      return lead
    }
    return [0.72 * nearby(1) + 0.28 * nearby(0), 0.72 * nearby(2) + 0.28 * nearby(3)]
  }
  // Keep the spatial samples too. Two sectors with the same amount of
  // activity can have very different directions of penetration.
  return Object.assign(strength, {
    links(a: number, b: number) {
      const k = a * repo.codes.length + b
      const ids = (j: number) => new Set(support[j]?.get(k)?.map((p) => p[2]))
      return { previous: ids(1), following: ids(2) }
    },
  })
}

// Invert the distance curve once per component, not per film frame.
// Isolated gains ease out of rest and back to rest. An ongoing push keeps
// its speed and overlaps the neighbouring saves in the thin boundary band.
export function arrivalCurve(entry: number, exit: number) {
  const table = new Float32Array(257)
  for (let i = 0; i <= 256; i++) {
    let lo = 0,
      hi = 1
    for (let k = 0; k < 14; k++) {
      const t = (lo + hi) * 0.5,
        u = 1 - t
      const d = t * t * (3 - 2 * t) + t * u * (u * (0.08 + 0.92 * entry) - t * (0.08 + 0.92 * exit))
      if (d < i / 256) lo = t
      else hi = t
    }
    table[i] = (lo + hi) * 0.5 * (1 + 0.14 * (entry + exit)) - 0.14 * entry
  }
  return table
}

// A fixed low-frequency perturbation of arrival time, periodic in longitude.
// Amplitude is small and decreases with depth, so the wave cannot reverse
// along a long advance. There is no frame-dependent random state.
export function arrival(table: Float32Array, f: number, x: number, y: number, world: number, depth: number) {
  const j = Math.min(255, Math.floor(f * 256)),
    q = f * 256 - j
  const phase = x * ((2 * Math.PI * Math.max(1, Math.round(world / 73))) / world)
  const variation = Math.sin(phase + y * 0.058) * 0.65 + Math.sin(phase * 2 - y * 0.091 + 1.67) * 0.35
  const amount = Math.min(0.023, 0.56 / Math.max(depth, 1))
  return table[j] * (1 - q) + table[j + 1] * q + amount * variation * f * (1 - f) * 4
}

// Reports give a time and a province, not a duration or a contact point.
// Restrict their light to an existing hostile edge. Search in game hours,
// even across very short saves, and stop at the boundary of this run.
const pulseRadius = 21
export function activeReports(repo: MotionSource, l: Snapshot, r: Snapshot) {
  const marks: [number, number][] = []
  if (!repo.clashesAt) return marks
  const { clock, meta } = repo,
    run = l.stamp.run
  const first = clock[l.i] - pulseRadius,
    last = clock[r.i] + pulseRadius
  let i = l.i
  while (i > 0 && clock[i - 1] >= first && meta.frames[i - 1].run === run) i--
  for (; i < clock.length && meta.frames[i].run === run && (!i || clock[i - 1] <= last); i++) {
    for (const mark of repo.clashesAt(i)) if (mark[1] > first && mark[1] < last) marks.push(mark)
  }
  return marks
}

export function battleLight(
  marks: readonly [number, number][],
  clock: number,
  light: Uint8Array,
  stride = 1,
) {
  light.fill(0)
  for (const [id, hour] of marks) {
    const t = 1 - Math.abs(clock - hour) / pulseRadius
    if (t > 0) light[id * stride] = Math.max(light[id * stride], Math.round(255 * t * t * (3 - 2 * t)))
  }
}
