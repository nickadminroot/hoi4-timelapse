// Logical coordinates are independent of film resolution, duration and clock.
import { H, W } from './scene'
import type { PageArt } from './pageArt'

export type Sheet = {
  key: string
  title: string
  camps?: string[]
  width: number
  height: number
  draw: () => void | Promise<void>
}

// Dense chapters may have dozens of panels. Keep one backing store under
// 192 MiB, including in software Chromium. Never stretch just one dimension.
export function paperSize({ width, height }: Pick<Sheet, 'width' | 'height'>, density: number) {
  const scale = Math.min(density, Math.sqrt(48_000_000 / (width * height)), 16000 / Math.max(width, height))
  return { width: Math.ceil(width * scale), height: Math.ceil(height * scale), scale }
}

export function panels(a: PageArt, key: string, title: string, cells: (() => void)[], columns = 1): Sheet {
  const rows = Math.ceil(cells.length / columns)
  return {
    key,
    title,
    width: columns * W,
    height: rows * H,
    draw: () => {
      for (const [i, draw] of cells.entries()) {
        const row = Math.floor(i / columns),
          count = Math.min(columns, cells.length - row * columns),
          x = ((i % columns) + (columns - count) / 2) * W
        a.layer(1, x, row * H, () => {
          if (i % columns) a.line(0, 74, 0, H - 74)
          draw()
        })
        if (row && i % columns === 0) a.line(100, row * H, columns * W - 100, row * H)
      }
    },
  }
}
