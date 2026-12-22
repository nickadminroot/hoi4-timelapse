import { arrivalCurve, arrival, type momentum } from './flow'
type Momentum = ReturnType<typeof momentum>
export type Rect = [x: number, y: number, width: number, height: number]

type Run = {
  start: number
  end: number // exclusive, in world raster order
  parent: number
  offset: number // start in the component's padded distance field
}

function root(runs: Run[], i: number) {
  while (runs[i].parent !== i) {
    runs[i].parent = runs[runs[i].parent].parent
    i = runs[i].parent
  }
  return i
}

// Four-connected components of a single controller transfer. A pair can have
// many independent fronts, even on different islands of the same province.
function components(runs: Run[], w: number) {
  let above = 0
  let rowStart = 0
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i]
    const x = r.start % w
    r.parent = i
    if (i === 0 || runs[i - 1].end <= r.start - x) rowStart = i

    // Horizontal runs are already merged except across the date line.
    if (r.end % w === 0 && runs[rowStart].start === r.start - x) {
      runs[root(runs, rowStart)].parent = i
    }
    // Join all intervals overlapping this one in the previous row.
    while (runs[above].end <= r.start - w) above++
    for (let j = above; runs[j].start < r.end - w; j++) {
      runs[root(runs, j)].parent = i
    }
  }
  const groups = new Map<number, Run[]>()
  for (let i = 0; i < runs.length; i++) {
    const key = root(runs, i)
    const group = groups.get(key)
    if (group) group.push(runs[i])
    else groups.set(key, [runs[i]])
  }
  return groups.values()
}

// Chamfer distances in tenths of a pixel. Start halfway across the cell at
// each contact, so a one-pixel strip between parallel fronts switches at 50%.
const HALF = 5
const FAR = 0x30000000
const WALL = 0x3fffffff

// Alternate raster directions until distances have travelled around bends.
// A diagonal is valid only when at least one of the two cardinal paths exists.
function sweep(d: Int32Array, runs: Run[], stride: number, step: number) {
  let changed = false
  const row = stride * step
  for (let j = step > 0 ? 0 : runs.length - 1; j >= 0 && j < runs.length; j += step) {
    const r = runs[j]
    const count = r.end - r.start
    let i = step > 0 ? r.offset : r.offset + count - 1
    for (let k = 0; k < count; k++, i += step) {
      const side = d[i - step]
      const up = d[i - row]
      let best = Math.min(side, up) + 10
      if (up !== WALL) {
        best = Math.min(best, Math.min(d[i - row - step], d[i - row + step]) + 14)
      } else {
        if (side !== WALL) best = Math.min(best, d[i - row - step] + 14)
        if (d[i + step] !== WALL) best = Math.min(best, d[i - row + step] + 14)
      }
      if (best < d[i]) {
        d[i] = best
        changed = true
      }
    }
  }
  return changed
}

function propagate(d: Int32Array, runs: Run[], stride: number, size: number, wrap: boolean) {
  // Each sweep closes all paths in its scan direction. Once both directions
  // have run, an unchanged sweep is enough, except when another pass could
  // transmit changes through the periodic halo.
  let mayStop = false
  for (let step = 1; ; step = -step) {
    if (wrap) {
      for (let i = stride; i < size - stride; i += stride) {
        d[i] = d[i + stride - 2]
        d[i + stride - 1] = d[i + 1]
      }
    }
    const changed = sweep(d, runs, stride, step)
    if (!changed && mayStop) return
    mayStop = !wrap || !changed
  }
}

// A component crossing the date line may occupy only a few columns on
// either side. Unroll it across that line to keep scratch space and uploads
// local. Its projection onto the longitude axis has at most one gap.
function bounds(runs: Run[], w: number, rects: Rect[]) {
  let left = w,
    right = 0
  const top = Math.floor(runs[0].start / w)
  const bottom = Math.floor(runs[runs.length - 1].start / w)
  const height = bottom - top + 1
  for (const r of runs) {
    left = Math.min(left, r.start % w)
    right = Math.max(right, ((r.end - 1) % w) + 1)
  }
  if (right - left === w) {
    const columns = new Uint8Array(w)
    for (const r of runs) columns.fill(1, r.start % w, ((r.end - 1) % w) + 1)
    const gap = columns.indexOf(0)
    if (gap >= 0) {
      left = columns.indexOf(1, gap)
      right = w + gap
      rects.push([0, top, gap, height])
    }
  }
  rects.push([left, top, Math.min(w, right) - left, height])
  return { left, top, height, width: right - left }
}

// Two consecutive transfers share actual border pixels. Both intervals
// must find the same crossing in the middle of that edge, regardless of
// which other frames are in memory. Never join by centroid across water.
type Crossings = Map<string, number[]>
function crossing(edges: Crossings, local: number, neighbor: number, i: number) {
  const key = `${local}/${neighbor}`
  const list = edges.get(key)
  if (list) list.push(i)
  else edges.set(key, [i])
}

// Propagate from the path of the leading column as well as from the old
// line. An equal-time contour of the former is a tapered wedge. Later the
// slower, broad advance catches it from behind. Both stay inside the same
// connected land transfer, including around lakes and neutral enclaves.
function columns({
  runs,
  stride,
  start,
  end,
  lead,
  axis,
  width,
  height,
  entry,
  exit,
  incoming,
  outgoing,
}: {
  runs: Run[]
  stride: number
  start: Int32Array
  end: Int32Array
  lead: Int32Array
  axis: Int32Array
  width: number
  height: number
  entry: number
  exit: number
  incoming: Crossings
  outgoing: Crossings
}) {
  const size = stride * (height + 2)
  const middle = (width + 1) / 2 + Math.floor((height + 1) / 2) * stride
  const sq = (a: number, b: number) =>
    ((a % stride) - (b % stride)) ** 2 + (Math.floor(a / stride) - Math.floor(b / stride)) ** 2
  const centers = (edges: Crossings) => {
    const points = new Set<number>()
    for (const list of edges.values()) {
      let x = 0,
        y = 0
      for (const i of list) {
        x += i % stride
        y += Math.floor(i / stride)
      }
      x /= list.length
      y /= list.length
      const dist = (i: number) => ((i % stride) - x) ** 2 + (Math.floor(i / stride) - y) ** 2
      points.add(list.reduce((best, i) => (dist(i) < dist(best) ? i : best)))
    }
    return points
  }
  const sources = centers(incoming),
    through = centers(outgoing)
  const targets: { i: number; score: number }[] = []
  lead.fill(WALL, 0, size)
  axis.fill(WALL, 0, size)
  for (const run of runs) {
    for (let i = run.offset; i < run.offset + run.end - run.start; i++) {
      lead[i] = FAR
      // A recent approach gets a head start of about half a province.
      // Distant sectors can still launch from their own existing line.
      axis[i] = sources.has(i) ? HALF : start[i] === HALF ? HALF + 66 : FAR
      if (end[i] !== HALF || (!through.has(i) && start[i] < 45)) continue
      const central = 1 / (1 + sq(i, middle) / 90)
      targets.push({ i, score: start[i] + (through.has(i) ? 122 : 0) + 23 * central })
    }
  }
  if (!targets.length) return 0
  if (sources.size) propagate(axis, runs, stride, size, false)
  else axis = start
  targets.sort((a, b) => b.score - a.score)
  const tips: number[] = []
  const steps = [1, -1, stride, -stride, stride - 1, stride + 1, -stride - 1, -stride + 1]
  // Time per pixel of lateral expansion. Narrower along a continuing axis.
  const lateral = 0.183 + 0.041 * exit
  for (const { i: tip } of targets) {
    const spacing = Math.min(36, 14 + start[tip] * 0.055)
    if (!through.has(tip) && tips.some((k) => sq(k, tip) < spacing * spacing)) continue
    tips.push(tip)
    // Descend the incoming geodesic. Prefer a straight continuation
    // through the interior when several routes have similar lengths.
    const path = [tip]
    let previous = 0,
      i = tip
    while (axis[i] > HALF) {
      let next = i,
        best = -Infinity
      for (const delta of steps) {
        const j = i + delta
        if (axis[j] >= axis[i]) continue
        const diag = Math.abs(delta) !== 1 && Math.abs(delta) !== stride
        if (
          diag &&
          axis[i + Math.sign(delta) * stride] === WALL &&
          axis[i + delta - Math.sign(delta) * stride] === WALL
        )
          continue
        const alignment = previous === delta ? 1 : 0
        const descent = (axis[i] - axis[j]) / (diag ? 14 : 10)
        const score = descent + Math.min(40, end[j]) * 0.009 + 0.1 * alignment
        if (score > best) {
          next = j
          best = score
        }
      }
      if (next === i) break
      previous = next - i
      i = next
      path.push(i)
    }
    const launch = sources.has(i) ? -0.248 : -0.075 - 0.09 * entry
    const reach = through.has(tip) ? 0.565 : 0.5 - 0.075 * exit
    const depth = axis[tip] - axis[i] + HALF
    for (const p of path) {
      const t = (axis[p] - axis[i] + HALF) / depth
      const time = launch + (reach - launch) * t
      lead[p] = Math.min(lead[p], Math.round(((time + 1) * 10) / lateral))
    }
  }
  propagate(lead, runs, stride, size, false)
  return lateral / 10
}

// Two columns can meet behind a small ridge of late arrival times. The
// ridge would turn into a spurious pocket between observations. Flood
// *backwards* from all surviving defenders, in decreasing time order.
// Cap each knot by the latest escape route through an adjacent land cell.
// A pocket in the save has its own seed, even if only one province remains.
function retreat(runs: Run[], stride: number, end: Int32Array, time: Int32Array, next: Int32Array) {
  const heads = new Int32Array(256)
  const enqueue = (i: number, t: number) => {
    next[i] = heads[t]
    heads[t] = i
    time[i] = -t
  }
  for (const run of runs) {
    for (let i = run.offset; i < run.offset + run.end - run.start; i++)
      if (end[i] === HALF) enqueue(i, time[i])
  }
  const neighbors = [1, -1, stride, -stride]
  for (let t = 255; t > 0; t--) {
    while (heads[t]) {
      const i = heads[t]
      heads[t] = next[i]
      for (const step of neighbors) {
        const j = i + step
        if (end[j] !== WALL && time[j] > 0) enqueue(j, Math.min(time[j], Math.max(1, t - 3)))
      }
    }
  }
}

/** Estimate the time the front crosses each changed land pixel between two saves. */
export class Advance {
  /** R8 time. With momentum the range is extended to [-0.45, 1.45]. */
  readonly pixels: Uint8Array
  private readonly ids: Uint16Array | Uint32Array
  private readonly w: number
  private readonly provinces: Uint32Array
  private readonly spans: number[][]
  private readonly starts: Uint32Array
  private readonly boxes: Rect[]
  private incoming = new Int32Array(0)
  private leading = new Int32Array(0)
  private axes = new Int32Array(0)
  private outgoing = new Int32Array(0)

  constructor(ids: Uint16Array | Uint32Array, w: number, h: number) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w * h !== ids.length)
      throw new RangeError('Invalid raster dimensions')
    this.ids = ids
    this.w = w
    this.pixels = new Uint8Array(ids.length)
    // Keep only horizontal span starts, in raster order. The next start is
    // the exclusive end. Province IDs can be sparse or wider than 16 bits.
    const index = new Map<number, number[]>()
    const starts: number[] = []
    for (let row = 0; row < ids.length; row += w) {
      for (let i = row; i < row + w;) {
        const start = i
        const id = ids[i++]
        while (i < row + w && ids[i] === id) i++
        const spans = index.get(id)
        if (spans) spans.push(starts.length)
        else index.set(id, [starts.length])
        starts.push(start)
      }
    }
    starts.push(ids.length)
    this.starts = Uint32Array.from(starts)
    this.provinces = Uint32Array.from(index.keys())
    this.spans = Array.from(index.values())
    this.boxes = this.spans.map((lines) => {
      let x = w,
        right = 0
      const y = Math.floor(starts[lines[0]] / w)
      for (const line of lines) {
        x = Math.min(x, starts[line] % w)
        right = Math.max(right, ((starts[line + 1] - 1) % w) + 1)
      }
      return [x, y, right - x, Math.floor(starts[lines[lines.length - 1]] / w) + 1 - y]
    })
  }

  /**
   * A diplomatic change only affects hostile edges. Include diagonal
   * neighbours and the wrap at the date line. For two
   * neighboring row spans the rightmost of the two starts touches the other
   * span at x or x−1. Visiting both neighboring rows captures both orders.
   * Already moving provinces (and their contour margins) invalidate the
   * entire transition independently of this pass.
   */
  changedBorders(
    controllers: Uint32Array,
    changes: Uint8Array,
    countries: number,
    dirty: Uint8Array,
    moving: Uint8Array,
  ) {
    const { ids, starts, w } = this
    for (let i = 0; i < starts.length - 1; i++) {
      const x = starts[i],
        id = ids[x],
        code = controllers[id]
      if (!code || moving[id]) continue
      const l = x % w === 0 ? x + w - 1 : x - 1,
        off = code * countries
      let flags = changes[off + controllers[ids[l]]]
      if (x >= w) flags |= changes[off + controllers[ids[x - w]]] | changes[off + controllers[ids[l - w]]]
      if (x + w < ids.length)
        flags |= changes[off + controllers[ids[x + w]]] | changes[off + controllers[ids[l + w]]]
      if (flags) dirty[id] = 1
      if (flags & 2) moving[id] = 1
    }
  }

  /** The entire province can change color, including detached islands. */
  affected(changed: Uint8Array): Rect[] {
    const result: Rect[] = []
    for (let i = 0; i < this.provinces.length; i++) {
      if (changed[this.provinces[i]]) result.push(this.boxes[i])
    }
    return result
  }

  /** Supply controller codes by province ID, zero for all water in both
   * snapshots. Only upload the returned rectangles. Unchanged pixels are
   * unspecified, including inside a rectangle enclosing a lake or island. */
  update(
    from: Uint32Array,
    to: Uint32Array,
    skip?: (a: number, b: number) => boolean,
    tempo?: Momentum,
  ): Rect[] {
    const pairs = new Map<string, number[]>()
    for (let i = 0; i < this.provinces.length; i++) {
      const id = this.provinces[i]
      const a = from[id],
        b = to[id]
      if (a === b || !a || !b || skip?.(a, b)) continue
      const spans = this.spans[i]
      const key = `${a}/${b}`
      let runs = pairs.get(key)
      if (!runs) pairs.set(key, (runs = []))
      for (const span of spans) runs.push(span)
    }
    const rects: Rect[] = []
    // Keep transfers between different countries independent even if their
    // fronts touch. Sort only the spans that actually change hands.
    for (const pair of pairs.values()) {
      const runs: Run[] = []
      for (const i of Uint32Array.from(pair).sort()) {
        const start = this.starts[i],
          end = this.starts[i + 1]
        const last = runs[runs.length - 1]
        if (last && last.end === start && start % this.w !== 0) last.end = end
        else runs.push({ start, end, parent: 0, offset: 0 })
      }
      const id = this.ids[runs[0].start]
      const links = tempo?.links(from[id], to[id])
      for (const group of components(runs, this.w)) this.solve(group, from, to, rects, tempo, links)
    }
    return rects
  }

  private solve(
    runs: Run[],
    from: Uint32Array,
    to: Uint32Array,
    rects: Rect[],
    tempo?: Momentum,
    links?: ReturnType<Momentum['links']>,
  ) {
    const { w, ids, pixels } = this
    const id = ids[runs[0].start]
    const a = from[id],
      b = to[id]
    const { left, top, width, height } = bounds(runs, w, rects)
    const stride = width + 2
    const size = stride * (height + 2)
    if (this.incoming.length < size) {
      const capacity = Math.max(size, this.incoming.length * 2)
      this.incoming = new Int32Array(capacity)
      this.outgoing = new Int32Array(capacity)
      this.leading = new Int32Array(capacity)
      this.axes = new Int32Array(capacity)
    }
    const start = this.incoming,
      end = this.outgoing
    start.fill(WALL, 0, size)
    end.fill(WALL, 0, size)
    // A -> B. Start on the previous border of B and finish on the new
    // border of A. Neither water nor a third country supplies a front.
    let hasStart = false,
      hasEnd = false,
      separate = false
    const incoming: Crossings = new Map(),
      outgoing: Crossings = new Map()
    function contact(i: number, neighbour: number, cell: number) {
      const oldFront = from[neighbour] === b,
        newFront = to[neighbour] === a
      if (oldFront) {
        if (links?.previous.has(neighbour)) crossing(incoming, cell, neighbour, i)
        start[i] = HALF
        hasStart = true
      }
      if (newFront) {
        if (links?.following.has(neighbour)) crossing(outgoing, cell, neighbour, i)
        end[i] = HALF
        hasEnd = true
      }
      if (oldFront !== newFront) separate = true
    }
    for (const r of runs) {
      const x = r.start % w
      const column = (x < left ? x + w : x) - left
      r.offset = (Math.floor(r.start / w) - top + 1) * stride + column + 1

      const west = ids[x === 0 ? r.start + w - 1 : r.start - 1]
      const east = ids[r.end % w === 0 ? r.end - w : r.end]
      const first = r.offset,
        last = first + r.end - r.start - 1
      for (let i = first, p = r.start; p < r.end; p++, i++) {
        const localId = ids[p]
        const north = p >= w ? ids[p - w] : localId
        const south = p < ids.length - w ? ids[p + w] : localId
        start[i] = end[i] = FAR
        if (north !== localId) contact(i, north, localId)
        if (south !== localId) contact(i, south, localId)
      }
      contact(first, west, ids[r.start])
      contact(last, east, ids[r.end - 1])
    }
    // Two territories can trade places. With only a shared border, both
    // distance fields would be identical, switching everything halfway.
    if (hasStart && !separate) hasEnd = false
    // A sweep must visit the unrolled runs in local raster order.
    if (left + width > w) runs.sort((a, b) => a.offset - b.offset)
    // An annexation or tag change may have neither reference front. Expand
    // from the land pixel closest to the centre, even on concave shapes.
    if (!hasStart && !hasEnd) {
      const cx = (width + 1) / 2,
        cy = (height + 1) / 2
      let best = Infinity,
        seed = 0
      for (const r of runs) {
        const first = r.offset % stride
        const x = Math.max(first, Math.min(Math.round(cx), first + r.end - r.start - 1))
        const cost = (x - cx) ** 2 + (Math.floor(r.offset / stride) - cy) ** 2
        if (cost < best) {
          best = cost
          seed = r.offset + x - first
        }
      }
      start[seed] = HALF
      hasStart = true
    }
    const wrap = width === w
    if (hasStart) propagate(start, runs, stride, size, wrap)
    if (hasEnd) propagate(end, runs, stride, size, wrap)
    // If a pocket vanishes or a beachhead appears, measure depth from the
    // only known front. Each component has its own last (or first) contact.
    let depth = 0
    if (!hasStart || !hasEnd) {
      const field = hasStart ? start : end
      for (const r of runs) {
        for (let i = r.offset; i < r.offset + r.end - r.start; i++) depth = Math.max(depth, field[i])
      }
      depth += HALF
    }
    const [entry, exit] = tempo?.(a, b, left, top, width, height) ?? [0, 0]
    const curve = tempo && arrivalCurve(entry, exit)
    // Encircled pockets and landings only have one observed line. The
    // geodesic solution also handles a component covering every longitude.
    const lead =
      tempo && hasStart && hasEnd && !wrap
        ? columns({
            runs,
            stride,
            start,
            end,
            lead: this.leading,
            axis: this.axes,
            width,
            height,
            entry,
            exit,
            incoming,
            outgoing,
          })
        : 0
    // The ratio d_old / (d_old + d_new) follows the local thickness of
    // the front, so a narrow tip can advance alongside a deep breakthrough.
    for (const r of runs) {
      let i = r.offset
      for (let p = r.start; p < r.end; p++, i++) {
        const d = hasStart ? start[i] : depth - end[i]
        const total = depth || d + end[i]
        const f = d / total
        let time = f
        if (curve) {
          time = arrival(curve, f, p % w, Math.floor(p / w), w, total / 10)
          if (lead) {
            const spear = this.leading[i] * lead - 1
            const flank = 0.275 + 0.98 * time
            // Smooth minimum where the flanks join the column.
            const gap = Math.max(0, 0.22 - Math.abs(spear - flank))
            time = Math.min(flank, spear) - (gap * gap) / 0.88
          }
          time = (time + 0.45) / 1.9
        }
        const encoded = Math.max(1, Math.min(254, Math.round(255 * time)))
        if (lead) this.leading[i] = encoded
        else pixels[p] = encoded
      }
    }
    if (lead) {
      retreat(runs, stride, end, this.leading, this.axes)
      for (const r of runs) {
        for (let i = r.offset, p = r.start; p < r.end; p++, i++) pixels[p] = -this.leading[i]
      }
    }
  }
}
