import type { Rect } from './advance'
import type { Camera } from './data'

// Return physical pixel rectangles for the land surface pass only. Overlay
// symbols and counters move every frame. Null requests an unrestricted draw.
export function visibleRects(
  changed: Rect[],
  worldWidth: number,
  cam: Camera,
  w: number,
  h: number,
  dpr: number,
): Rect[] | null {
  const result: Rect[] = [],
    scale = cam.scale * dpr,
    wrap = scale * worldWidth
  const width = Math.round(w * dpr),
    height = Math.round(h * dpr)
  // The atlas shader samples four neighbors per pixel. Cover a full neighboring
  // texel on either side and a physical pixel of coordinate rounding.
  for (const [x, y, a, b] of changed) {
    const y0 = Math.max(0, Math.floor((y - 1 - cam.y) * scale + (h * dpr) / 2) - 1)
    const y1 = Math.min(height, Math.ceil((y + b + 1 - cam.y) * scale + (h * dpr) / 2) + 1)
    if (y1 <= y0) continue
    const start = (x - 1 - cam.x) * scale + (w * dpr) / 2 - 1,
      span = (a + 2) * scale + 2
    for (let left = start - Math.ceil((start + span) / wrap - 1) * wrap; left < width; left += wrap) {
      let x0 = Math.max(0, Math.floor(left)),
        x1 = Math.min(width, Math.ceil(left + span)),
        top = y0,
        bottom = y1
      if (x1 <= x0) continue
      // Merge neighboring provinces to keep draw-call overhead low.
      for (let j = result.length - 1; j >= 0; j--) {
        const [u, v, s, t] = result[j]
        if (u > x1 + 12 || v > bottom + 12 || u + s < x0 - 12 || v + t < top - 12) continue
        x0 = Math.min(x0, u)
        x1 = Math.max(x1, u + s)
        top = Math.min(top, v)
        bottom = Math.max(bottom, v + t)
        result.splice(j, 1)
      }
      result.push([x0, top, x1 - x0, bottom - top])
      if (result.length > 50) return null
    }
  }
  return result.reduce((sum, r) => sum + r[2] * r[3], 0) > width * height * 0.7 ? null : result
}
