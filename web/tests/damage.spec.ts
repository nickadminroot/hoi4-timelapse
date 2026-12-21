import { expect, test } from '@playwright/test'
import { visibleRects } from '../src/damage'
import type { Rect } from '../src/advance'

test('offscreen changes, high density displays and full redraw thresholds', () => {
  const view = { x: 100, y: 100, scale: 1 }
  expect(visibleRects([[20, 20, 2, 5]], 256, view, 100, 80, 2)).toEqual([])
  expect(visibleRects([[94, 95, 4, 10]], 256, view, 100, 80, 2)).toEqual([[83, 65, 18, 30]])
  expect(visibleRects([[50, 60, 90, 80]], 256, view, 100, 80, 2)).toBeNull()
})

test('every changed texel and its neighbors are redrawn through the date line', () => {
  const rects: Rect[] = [
    [0, 32, 2, 3],
    [240, 29, 16, 3],
    [110, 43, 6, 13],
    [43, 27, 5, 4],
  ]
  for (const x of [-33, 0, 33, 99, 251, 300])
    for (const scale of [0.5, 1.3, 3.1])
      for (const dpr of [1, 1.25, 2]) {
        const view = { x, y: 35, scale },
          w = 320,
          h = 198
        const result = visibleRects(rects, 256, view, w, h, dpr)
        if (!result) continue
        for (const [u, v, a, b] of result) {
          if (u < 0 || v < 0 || u + a > Math.round(w * dpr) || v + b > Math.round(h * dpr))
            throw Error('Redraw outside the framebuffer')
        }
        for (const [u, v, a, b] of rects)
          for (let repeat = -2; repeat <= 3; repeat++) {
            for (let i = u - 2; i <= u + a + 1; i++)
              for (let j = v - 2; j <= v + b + 1; j++) {
                const dx = Math.floor(((i + repeat * 256 + 0.5 - x) * scale + w / 2) * dpr),
                  dy = Math.floor(((j + 0.5 - view.y) * scale + h / 2) * dpr)
                if (dx < 0 || dy < 0 || dx >= Math.round(w * dpr) || dy >= Math.round(h * dpr)) continue
                if (!result.some(([xx, yy, ww, hh]) => xx <= dx && dx < xx + ww && yy <= dy && dy < yy + hh))
                  throw Error(`Missed ${dx},${dy} at ${x}/${scale}/${dpr}`)
              }
          }
      }
})
