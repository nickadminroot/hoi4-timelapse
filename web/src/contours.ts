import { clamp, type Province, type Raster } from './data'

// Cubic B-spline composed with one symmetric binomial subdivision. The
// contour is an implicit piecewise polynomial, evaluated in world space. Its
// zero set (and not a filtered colour texture) separates adjacent polygons.
export function weights(t: number) {
  const u = 1 - t
  const a = u ** 3 / 6,
    b = (4 - 6 * t * t + 3 * t ** 3) / 6,
    c = (4 - 6 * u * u + 3 * u ** 3) / 6,
    d = t ** 3 / 6
  return [a, 2 * a + b, a + 2 * b + c, b + 2 * c + d, c + 2 * d, d].map((v) => v / 4)
}
export const wrap = (x: number, w: number) => ((x % w) + w) % w

// Choose a real sample even if the given centroid lies in a lake, another
// province, or beyond the seam of a disjoint archipelago. Tie break by index.
export function anchors({ w, ids }: Raster, provinces: Province[]) {
  const points = new Int32Array(provinces.length).fill(-1)
  const best = new Float64Array(provinces.length).fill(Infinity)
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i],
      p = provinces[id]
    if (!p?.[5]) continue
    const dx = Math.abs((i % w) + 0.5 - p[1]),
      dy = Math.floor(i / w) + 0.5 - p[2]
    const d = Math.min(dx, w - dx) ** 2 + dy * dy
    if (d < best[id]) {
      points[id] = i
      best[id] = d
    }
  }
  return points
}

// A knot stores elevation, distance to the waterline, a boundary hint and
// anchor weight. Do not shade the input bitmap: the fragment shader takes
// derivatives and draws isolines on the continuous elevation surface.
export function controlNet(r: Raster, provinces: Province[]) {
  const { w, ids, height } = r,
    n = ids.length,
    data = new Uint8Array(4 * n)
  const land = Uint8Array.from({ length: provinces.length }, (_, i) => (provinces[i]?.[5] ? 1 : 0))
  const points = anchors(r, provinces)
  for (let i = 0; i < n; i++) {
    const j = 4 * i,
      id = ids[i],
      l = i % w ? i - 1 : i + w - 1,
      b = i >= w ? i - w : i
    data[j] = height?.[i] ?? 100
    // Low alpha codes mark a river, 255 is reserved for a tiny island.
    if (r.rivers && r.rivers[i] <= 12) data[j + 3] = 88 + 10 * r.rivers[i]
    data[j + 1] = land[id] !== land[ids[l]] || land[id] !== land[ids[b]] ? 0 : 255
    // Seed both cells touching each edge, including north-south and wrap.
    if (id !== ids[l]) data[j + 2] = data[4 * l + 2] = 255
    if (id !== ids[b]) data[j + 2] = data[4 * b + 2] = 255
  }
  // The normal support already preserves an interior point of any province
  // with a 3x3 core. Only rescue genuinely tiny or very narrow polygons.
  // A regular grid of high-weight knots would dimple a travelling contour.
  const core = new Uint8Array(provinces.length)
  for (let i = 0; i < n; i++) if (!data[4 * i + 2]) core[ids[i]] = 1
  for (const i of points) if (i >= 0 && !core[ids[i]]) data[4 * i + 3] = 255
  // Two chamfer sweeps on a cylinder. Extend the pass at the seam to
  // include the complete extent of both distance bands.
  for (const dir of [1, -1]) {
    for (let row = dir > 0 ? 0 : n - w; row >= 0 && row < n; row += dir * w) {
      for (let k = -Math.min(32, w); k < w; k++) {
        const x = (dir > 0 ? k + w : 2 * w - 1 - k) % w,
          j = 4 * (row + x)
        const l = j + 4 * (x === (dir > 0 ? 0 : w - 1) ? (w - 1) * dir : -dir),
          b = j - 4 * dir * w
        data[j + 1] = Math.min(data[j + 1], data[l + 1] + 8)
        data[j + 2] = Math.max(data[j + 2], data[l + 2] - 60)
        if (b >= 0 && b < 4 * n) {
          const a = b + (l - j),
            c = b + 4 * (x === (dir > 0 ? w - 1 : 0) ? -(w - 1) * dir : dir)
          data[j + 1] = Math.min(data[j + 1], data[b + 1] + 8, Math.min(data[a + 1], data[c + 1]) + 11)
          data[j + 2] = Math.max(data[j + 2], Math.max(data[b + 2], data[a + 2], data[c + 2]) - 60)
        }
      }
    }
  }
  return data
}

// A strong cardinal basis at one interior knot protects very small countries
// and one-pixel islands. The same basis is used for province picking in GLSL.
export function provinceAt(r: Raster, provinces: Province[], data: Uint8Array, x: number, y: number) {
  const { w, h, ids } = r
  if (y < 0 || y >= h) return -1
  const u = Math.floor(x - 0.5),
    v = Math.floor(y - 0.5),
    wx = weights(x - 0.5 - u),
    wy = weights(y - 0.5 - v)
  const votes = new Map<number, number>()
  let dry = 0
  for (let j = 0; j < 6; j++)
    for (let i = 0; i < 6; i++) {
      const index = clamp(v + j - 2, 0, h - 1) * w + wrap(u + i - 2, w),
        id = ids[index]
      const weight = wx[i] * wy[j] * (data[4 * index + 3] === 255 ? 8 : 1)
      dry += provinces[id]?.[5] ? weight : -weight
      votes.set(id, (votes.get(id) || 0) + weight)
    }
  const land = dry >= 0
  let best = -1,
    score = -1
  for (const [id, weight] of votes)
    if (Boolean(provinces[id]?.[5]) === land && weight > score) {
      best = id
      score = weight
    }
  return best
}
