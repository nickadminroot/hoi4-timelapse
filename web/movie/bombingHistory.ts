import { addHours, dateLabel, fmt, type Replay } from '../src/data'
import { yearTicks } from './absoluteAxis'
import { hair, ink, muted, tr, type PageArt } from './pageArt'
import { face } from './sidebar'
import type { Bombing } from './bombingPage'
import { signs, type Sign } from '../src/symbols'

// One row per save, in the same order as the industry strip. The first
// three entries are installed levels. The next three are inactive levels.
export type IndustryHistory = {
  tag: string
  start: number
  points: ((number | null)[] | null)[]
}
export const damage = ['#22748a', '#b74123', '#b28222']
export const keys = ['civilianFactory', 'armsFactory', 'dockyard'] as const
export function silhouette(
  a: PageArt,
  key: Sign,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  const c = a.c
  c.save()
  c.translate(x - size / 2, y - (size * 10) / 24)
  c.scale(size / 24, size / 24)
  c.fillStyle = color
  c.fill(new Path2D(signs[key]), 'evenodd')
  c.restore()
}

export function offlineSeries(
  row: IndustryHistory,
  frames: Pick<Replay['meta']['frames'][number], 'hours'>[],
  k: number,
) {
  return row.points.map((point, j) => {
    const total = point?.[k],
      down = point?.[k + 3]
    if (!total || down == null || down < 0 || down > total) return null
    const index = row.start - 1 + j
    return {
      hours: frames[index].hours,
      total,
      down,
      percent: (100 * down) / total,
    }
  })
}

export function historyPage(a: PageArt, rows: IndustryHistory[], raids: Bombing['raids']) {
  const { frames } = a.repo.meta
  const first = frames[Math.min(...rows.map((r) => r.start)) - 1]
  const last = frames[Math.max(...rows.map((r) => r.start + r.points.length)) - 2]
  const span = Math.max(1, last.hours - first.hours)
  const panels = rows.map((r) => ({
    tag: r.tag,
    series: keys.map((_, i) => offlineSeries(r, frames, i)),
    hits: raids.filter(
      (op) =>
        op.b === r.tag &&
        op.raidType.startsWith('nuclear_') &&
        ['success', 'critical_success'].includes(op.result) &&
        op.hours >= first.hours &&
        op.hours <= last.hours,
    ),
  }))
  const peak = Math.max(
    ...panels.map((p) =>
      Math.max(
        ...p.series.map((line) => line.reduce((v, sample) => Math.max(v, sample?.percent ?? 0), 0)),
      ),
    ),
  )
  const step = [1, 2, 5, 10, 15, 20, 25].find((n) => n * 4 >= peak) ?? 25
  const top = step * 4
  const ticks = yearTicks(first.hours, last.hours, 0.14)
  const title = tr('Простой промышленности', 'Industrial downtime')
  const order = [1, 0, 2]
  const names = [
    tr('Фабрики', 'Civilian factories'),
    tr('Военные заводы', 'Military factories'),
    tr('Верфи', 'Dockyards'),
  ]
  const nuclear = panels.some((p) => p.hits.length)
  function draw(t: number) {
    const c = a.c
    const hours =
      first.hours +
      Math.floor(Math.min(1, Math.max(0, (t - 0.45) / 10)) * (last.hours - first.hours))
    a.label(title, 76, 63, 55, 800, 'left', ink, 905, face, -1.5)
    a.label(
      tr(
        'Доля повреждённых предприятий на подконтрольной территории',
        'Share of each type of facility offline in controlled territory',
      ),
      78,
      118,
      26,
      580,
      'left',
      muted,
      871,
    )
    a.label(
      dateLabel(addHours(first.date, hours - first.hours), 'short'),
      1840,
      64,
      40,
      740,
      'right',
      ink,
      500,
      face,
    )
    for (const [i, k] of order.entries()) {
      const x = [1090, 1396, 1600][i] - (nuclear ? 100 : 0)
      silhouette(a, keys[k], x, 119, 30, damage[k])
      a.label(names[k], x + 25, 119, 25, 700, 'left', damage[k], i === 0 ? 245 : 156)
    }
    if (nuclear) {
      silhouette(a, 'radiation', 1630, 118, 25, ink)
      a.label(tr('Ядерный удар', 'Nuclear strike'), 1654, 119, 24, 670, 'left', ink, 189)
    }
    a.line(76, 153, 1842, 153)
    const cols = rows.length === 1 ? 1 : 2,
      count = Math.ceil(rows.length / cols)
    const cellWidth = 1810 / cols,
      cellHeight = 883 / count
    for (const [i, p] of panels.entries()) {
      const x = 77 + (i % cols) * cellWidth,
        y = 173 + Math.floor(i / cols) * cellHeight
      const left = x + 59,
        right = x + cellWidth - 283,
        bottom = y + cellHeight - 55,
        height = cellHeight - 136
      const pos = (h: number) => left + ((h - first.hours) * (right - left)) / span
      const py = (n: number) => bottom - (n * height) / top
      if (i >= cols) a.line(x, y - 15, x + cellWidth - 45, y - 15)
      const flag = a.flag(p.tag, '')
      if (flag) a.flagMark(flag, x + 4, y + 22, 49)
      a.label(
        a.repo.name(p.tag),
        x + (flag ? 68 : 0),
        y + 23,
        32,
        740,
        'left',
        ink,
        right - x - 96,
        face,
        -0.65,
      )
      a.small(tr('Пик простоя', 'Peak offline'), x + cellWidth - 153, y + 23, 'center', muted, 206)
      for (let n = 0; n <= top; n += step) {
        a.line(left, py(n), right, py(n), n ? hair : '#83959b', n ? 1 : 1.6)
        if (n % (step * 2) === 0) a.label(n + '%', left - 9, py(n), 20, 560, 'right', muted)
      }
      for (const tick of ticks) {
        const tx = left + tick.x * (right - left)
        a.line(tx, py(top), tx, bottom, hair)
        a.label(tick.label, tx, bottom + 23, 20, 580, 'center', muted)
      }
      for (const hit of p.hits) {
        if (hit.hours > hours) continue
        const tx = pos(hit.hours)
        c.save()
        c.setLineDash([4, 4])
        a.line(tx, py(top) - 5, tx, bottom, '#32465396', 1.7)
        c.restore()
        silhouette(a, 'radiation', tx, py(top) - 16, 21, ink)
      }
      if (hours < last.hours) a.line(pos(hours), py(top), pos(hours), bottom, '#1a394d80', 2)
      // Separate subpaths prevent a fall to zero when the last site was lost.
      for (const k of [2, 0, 1]) {
        const color = damage[k],
          line = p.series[k]
        let best = null,
          started = false
        c.beginPath()
        for (const s of line) {
          if (!s) {
            started = false
            continue
          }
          if (s.hours > hours) break
          const tx = pos(s.hours),
            ty = py(s.percent)
          if (!best || s.percent > best.percent) best = s
          if (started) c.lineTo(tx, ty)
          else c.moveTo(tx, ty)
          started = true
        }
        c.lineWidth = k === 1 ? 3.7 : 2.9
        c.strokeStyle = color
        c.lineJoin = 'round'
        c.stroke()
        const ny = py(top) + ((order.indexOf(k) + 0.5) * (height + 21)) / 3 - 20
        silhouette(a, keys[k], right + 36, ny, 25, color)
        if (!best) {
          a.label('—', right + 131, ny, 26, 630, 'right', muted)
          continue
        }
        if (best.percent) {
          c.beginPath()
          c.arc(pos(best.hours), py(best.percent), 5.8, 0, Math.PI * 2)
          c.fillStyle = color
          c.fill()
          c.strokeStyle = '#faf8ef'
          c.lineWidth = 1.7
          c.stroke()
        }
        if (best.percent)
          a.label(
            dateLabel(addHours(first.date, best.hours - first.hours), 'short'),
            right + 55,
            ny + 23,
            19,
            550,
            'left',
            muted,
            177,
          )
        a.label(fmt(best.percent, 1) + '%', right + 135, ny, 26, 790, 'right', color, 85)
        a.label(
          `${fmt(best.down)} / ${fmt(best.total)}`,
          right + 237,
          ny,
          21,
          650,
          'right',
          ink,
          92,
        )
      }
    }
  }
  return { title, draw }
}
