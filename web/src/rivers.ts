import type { Camera, Raster, Replay } from './data'
import { wrap } from './contours'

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
        ctx.globalAlpha = Math.min(1, (z - 0.65) * 0.55) * (0.35 + 0.085 * k)
        ctx.lineWidth = (0.83 + 0.35 * k) / z + 0.044 + 0.028 * k
        ctx.stroke(tile.paths[k])
      }
      ctx.restore()
    }
  }
  ctx.restore()
}
