import type { Camera, Raster, Replay } from './data'
import { weights, wrap } from './contours'

// Follow each undirected river edge once. A diagonal is a link only when
// there is no orthogonal junction in between. Only forks break the curve.
const dx = [1, 1, 0, -1, -1, -1, 0, 1],
  dy = [0, 1, 1, 1, 0, -1, -1, -1]
export function channels({ w, h, rivers }: Raster, emit: (points: number[], widths: number[]) => void) {
  if (!rivers) return
  const edges = new Uint8Array(rivers.length),
    ends = new Uint8Array(rivers.length)
  const neighbour = (p: number, d: number) => (Math.floor(p / w) + dy[d]) * w + wrap((p % w) + dx[d], w)
  const size = (p: number) => (rivers[p] < 5 ? 0 : rivers[p] < 8 ? 1 : 2)
  const nodes: number[] = []
  for (let p = 0; p < w * h; p++)
    if (rivers[p] <= 12) {
      nodes.push(p)
      let degree = 0
      for (let d = 0; d < 8; d++) {
        const q = neighbour(p, d)
        if (!(rivers[q] <= 12)) continue
        if (d % 2 && (rivers[neighbour(p, d - 1)] <= 12 || rivers[neighbour(p, (d + 1) % 8)] <= 12)) continue
        edges[p] |= 1 << d
        degree++
      }
      if (degree !== 2) ends[p] = 1
    }
  for (const fork of [1, 0])
    for (const start of nodes)
      if (ends[start] === fork) {
        while (edges[start]) {
          let p = start,
            x = (p % w) + 0.5
          const line = [x, Math.floor(p / w) + 0.5],
            widths = [size(p)]
          do {
            const d = 31 - Math.clz32(edges[p])
            edges[p] ^= 1 << d
            p = neighbour(p, d)
            edges[p] &= ~(1 << ((d + 4) % 8))
            x += dx[d]
            line.push(x, Math.floor(p / w) + 0.5)
            widths.push(size(p))
          } while (!ends[p] && edges[p])
          emit(line, widths)
        }
      }
}

// A river pixel usually belongs to one bank. Its centre can be almost a
// world unit away from the actual province boundary. Trace the shared
// contour across the normal of a smoothed channel. Ignore short crossings,
// mouths and tracts inside one province. This geometry is independent of
// the occupants: when troops cross the river, its bed doesn't follow them.
export function alignBanks({ raster: r, prov }: Pick<Replay, 'raster' | 'prov'>, points: number[]) {
  const { ids, w, h } = r,
    n = points.length / 2
  const bank = (x: number, y: number) => ids[Math.floor(y) * w + wrap(Math.floor(x), w)]
  const shift = new Float32Array(n),
    normal = new Float32Array(2 * n)
  for (let j = 1; j < n - 1; j++) {
    const i = 2 * j,
      x = points[i],
      y = points[i + 1]
    const a = Math.max(0, i - 4),
      b = Math.min(points.length - 2, i + 4)
    const u = points[b + 1] - points[a + 1],
      v = points[a] - points[b],
      length = Math.hypot(u, v)
    if (length < 0.4) continue
    const nx = u / length,
      ny = v / length
    const l = bank(x - 1.95 * nx, y - 1.95 * ny),
      right = bank(x + 1.95 * nx, y + 1.95 * ny)
    if (l === right || !prov[l]?.[5] || !prov[right]?.[5]) continue
    // The same six cubic weights as in atlas.frag. A low derivative along
    // the normal identifies a crossing rather than a parallel bank.
    const value = (d: number) => {
      const px = x + nx * d - 0.5,
        py = y + ny * d - 0.5,
        base = Math.floor(px) - 2,
        top = Math.floor(py) - 2
      const wx = weights(px - Math.floor(px)),
        wy = weights(py - Math.floor(py))
      let f = 0
      for (let row = 0; row < 6; row++) {
        const k = Math.max(0, Math.min(h - 1, top + row)) * w
        let margin = 0
        for (let col = 0; col < 6; col++) {
          const id = ids[k + wrap(base + col, w)]
          if (id === right) margin += wx[col]
          else if (id === l) margin -= wx[col]
        }
        f += margin * wy[row]
      }
      return f
    }
    let lo = -1.65,
      hi = 1.65
    if (value(lo) > -0.18 || value(hi) < 0.18) continue
    for (let k = 0; k < 9; k++) {
      const mid = (lo + hi) / 2
      if (value(mid) < 0) lo = mid
      else hi = mid
    }
    const d = (lo + hi) / 2
    if (value(d + 0.45) - value(d - 0.45) < 0.44) continue
    shift[j] = d
    normal[i] = nx
    normal[i + 1] = ny
  }
  for (let j = 1; j < n - 1; j++) {
    const i = j * 2
    let support = 0
    for (let k = Math.max(1, j - 3); k <= Math.min(n - 2, j + 3); k++) {
      if (
        normal[2 * k] * normal[i] + normal[2 * k + 1] * normal[i + 1] > 0.48 &&
        Math.abs(shift[k] - shift[j]) < 1.35
      )
        support++
    }
    const pull = shift[j] * Math.min(1, Math.max(0, (support - 2) / 3), Math.min(j, n - 1 - j) * 0.5)
    points[i] += normal[i] * pull
    points[i + 1] += normal[i + 1] * pull
  }
}

type Tile = { x: number; y: number; paths: Path2D[] }
const cache = new WeakMap<Raster, Tile[]>()
function paths(repo: Replay) {
  const r = repo.raster
  const water = (x: number, y: number) =>
    !repo.prov[r.ids[Math.floor(y) * r.w + wrap(Math.floor(x), r.w)]]?.[5]
  const tiles = new Map<string, Tile>()
  channels(r, (p, widths) => {
    // Smooth the whole reach before splitting it into pen widths or tiles.
    // Keep confluences fixed. Bends and tangents stay continuous across cuts.
    const end = p.length - 2
    for (let pass = 0; pass < 5; pass++) {
      const old = p.slice()
      for (let j = 2; j < end; j++) p[j] = (old[j - 2] + 2 * old[j] + old[j + 2]) * 0.25
    }
    alignBanks(repo, p)
    const mid = (i: number) => (i < 2 ? p[i] : i > end + 1 ? p[i - 2] : (p[i - 2] + p[i]) * 0.5)
    let pen: Path2D | undefined
    for (let i = 0; i <= end; i += 2) {
      if (water(p[i], p[i + 1])) {
        pen = undefined
        continue
      }
      const x = Math.floor(p[i] / 128) * 128,
        y = Math.floor(p[i + 1] / 128) * 128,
        key = `${x}/${y}`
      if (!tiles.has(key)) tiles.set(key, { x, y, paths: [new Path2D(), new Path2D(), new Path2D()] })
      const j = i / 2,
        k = [widths[j - 1] ?? widths[j], widths[j], widths[j + 1] ?? widths[j]].sort()[1]
      const path = tiles.get(key)!.paths[k]
      if (pen !== path) path.moveTo(mid(i), mid(i + 1))
      path.quadraticCurveTo(p[i], p[i + 1], mid(i + 2), mid(i + 3))
      pen = path
    }
  })
  return [...tiles.values()]
}
export function drawRivers(
  ctx: CanvasRenderingContext2D,
  repo: Replay,
  cam: Camera,
  w: number,
  h: number,
  paper: boolean,
) {
  const z = cam.scale,
    r = repo.raster
  if (!r.rivers || z < 0.65) return
  if (!cache.has(r)) cache.set(r, paths(repo))
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.scale(z, z)
  ctx.translate(-cam.x, -cam.y)
  ctx.strokeStyle = paper ? '#234f66' : '#72c7e9'
  ctx.lineCap = ctx.lineJoin = 'round'
  const left = cam.x - w / (2 * z),
    right = cam.x + w / (2 * z)
  for (const tile of cache.get(r)!) {
    if (Math.abs(tile.y + 64 - cam.y) > h / (2 * z) + 68) continue
    const first = Math.ceil((left - tile.x - 132) / r.w)
    for (let offset = first * r.w; tile.x + offset < right + 4; offset += r.w) {
      ctx.save()
      ctx.translate(offset, 0)
      for (let k = 0; k < 3; k++) {
        ctx.globalAlpha = Math.min(1, (z - 0.65) * 0.55) * (0.43 + 0.1 * k)
        ctx.lineWidth = (0.85 + 0.31 * k) / z + 0.04 + 0.023 * k
        ctx.stroke(tile.paths[k])
      }
      ctx.restore()
    }
  }
  ctx.restore()
}
