import { camps } from '../src/camps'
import { fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import { face } from './sidebar'
import type { Side } from './finaleData'
import type { NavalMetric } from './navalData'
import { type PageArt, type Section, ease, enter, tr, ink, muted, leftEdge, rightEdge } from './pageArt'

const classes: Dict<string> = {
  carrier: tr('Авианосцы', 'Carriers'),
  battleship: tr('Линкоры', 'Battleships'),
  battle_cruiser: tr('Линейные крейсеры', 'Battlecruisers'),
  heavy_cruiser: tr('Тяжёлые крейсеры', 'Heavy cruisers'),
  light_cruiser: tr('Лёгкие крейсеры', 'Light cruisers'),
  cruiser: tr('Крейсеры', 'Cruisers'),
  destroyer: tr('Эсминцы', 'Destroyers'),
  submarine: tr('Подводные лодки', 'Submarines'),
  convoy: tr('Конвои', 'Convoys'),
  other: msg.other,
}
const headings = {
  output: tr('Строительство', 'Construction'),
  owned: tr('Флот к концу партии', 'Fleet at the end'),
  lost: tr('Потери кораблей', 'Ships lost'),
}
const measure = ['output', 'owned', 'lost'] as const
function amount(row: NavalMetric, p = 1, n = row.value) {
  if (n == null) return '—'
  return (row.lower ? '≥ ' : row.estimated ? '≈ ' : '') + fmt(n * p)
}
// Rank each ledger independently. A fleet built before the game and sunk
// this year need not appear in the ranking of current shipyards.
export function shipyards(a: PageArt, side: Side, time: number) {
  const data = a.stats.naval![side],
    color = a.accent[side]
  a.headingText(tr('Морской IC', 'Naval IC'), leftEdge, 170)
  for (const [i, k] of measure.entries()) {
    const row = data[k],
      x = leftEdge + i * 587,
      w = 530,
      elapsed = time - 0.18 * i
    const ranks = Object.entries(row.countries)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
    const top = ranks.slice(0, 8)
    if (ranks.length > 8) top.splice(7, 1, ['', ranks.slice(7).reduce((sum, [, n]) => sum + n, 0)])
    const q = enter(elapsed, 0, 0.6)
    a.layer(q, 0, 12 * (1 - q), () => {
      a.small(headings[k], x, 283, 'left', muted, w)
      a.label(amount(row, ease(elapsed / 1.6)), x, 355, 62, 780, 'left', color, w, face, -1)
      a.line(x, 412, x + w, 412)
      if (row.value == null) a.label(msg.finale.noData, x, 478, 29, 600, 'left', muted)
    })
    for (const [j, [tag, n]] of top.entries()) {
      const y = 463 + 69 * j,
        p = enter(elapsed, 0.46 + 0.105 * j, 0.53),
        bar = ease((elapsed - 0.34 - 0.105 * j) / 1.6)
      a.layer(p, 0, 12 * (1 - p), () => {
        if (tag) a.country(tag, side, x, y, 304, 29)
        else a.label(msg.finale.otherCountries, x, y, 29, 620, 'left', muted, 304)
        a.label(fmt(n), x + w, y, 31, 700, 'right', ink, 190)
        a.bar(x, y + 25, w, 5, '#20314114')
        a.bar(x, y + 25, (w * bar * n) / Math.max(...top.map(([, v]) => v)), 5, color)
      })
    }
  }
}

const titles = {
  output: tr('Строительство на верфях', 'New construction'),
  owned: headings.owned,
  lost: headings.lost,
}
const extra = {
  repairs: tr('Ремонт', 'Repairs'),
  refits: tr('Модернизация', 'Refits'),
  convoyOwned: classes.convoy,
  convoyLost: tr('Потери конвоев', 'Convoys lost'),
}
export function navalSection(a: PageArt): Section {
  const data = a.stats.naval
  if (!data) throw Error('Missing naval report')
  return {
    seconds: measure.length * 10,
    draw: (time) => {
      const k = measure[Math.floor(time / 10)],
        t = time % 10
      const ranks = Object.keys(classes).filter((key) => camps.some((side) => data[side][k].classes[key] > 0))
      const max = Math.max(1, ...camps.flatMap((side) => Object.values(data[side][k].classes)))
      ranks.sort((x, y) =>
        camps.reduce((d, side) => d + (data[side][k].classes[y] ?? 0) - (data[side][k].classes[x] ?? 0), 0),
      )
      const height = Math.min(109, 529 / Math.max(1, ranks.length)),
        rise = enter(t, 0, 0.58) * (k === 'lost' ? 1 : enter(10 - t, 0, 0.6))
      a.layer(rise, 0, 18 * (1 - rise), () => {
        a.headingText(titles[k] + ' · ' + tr('морской IC', 'naval IC'))
        for (const [j, side] of camps.entries()) {
          const m = data[side][k],
            sign = j ? 1 : -1,
            edge = j ? rightEdge : leftEdge
          a.comparisonTitle(side, edge, 231, j ? 'right' : 'left', amount(m, ease(t / 1.65)))
          a.line(leftEdge, 283, rightEdge, 283)
          for (const [i, key] of ranks.entries()) {
            const y = 568 + height * (i - (ranks.length - 1) / 2),
              progress = t - 0.18 - 0.115 * i
            const x = 960 + sign * 227,
              value = m.classes[key] ?? (m.value == null || m.lower ? null : 0)
            a.layer(enter(progress, 0, 0.49), 0, 0, () => {
              if (!j) {
                a.glyph(key === 'destroyer' ? 'escort' : key, 790, y, Math.min(82, height * 1.44), muted)
                a.label(classes[key], 844, y, Math.min(31, height * 0.56), 670, 'left', ink, 315)
              }
              const h = Math.min(26, height * 0.49)
              a.bar(x, y - h / 2, sign * 420, h, '#20314110')
              a.bar(
                x,
                y - h / 2,
                sign * 420 * ((value ?? 0) / max) * ease(progress / 1.76),
                h,
                a.accent[side],
              )
              a.label(fmt(value), edge, y, 32, 710, j ? 'right' : 'left', ink, 186)
            })
          }
          a.layer(enter(t, 2.35, 0.76), 0, 0, () => {
            const x = j ? 1014 : leftEdge
            const entries: [string, string][] = []
            if (k === 'output') {
              for (const part of ['repairs', 'refits'] as const)
                if (camps.some((k) => data[k][part].value != null))
                  entries.push([extra[part], amount(data[side][part])])
              if (!entries.length && m.value != null && m.value > 0) {
                const convoys = (m.classes.convoy ?? 0) / m.value
                entries.push(
                  [tr('Боевые корабли', 'Warships'), fmt((1 - convoys) * 100, 1) + '%'],
                  [classes.convoy, fmt(convoys * 100, 1) + '%'],
                )
              }
            } else {
              const key = k === 'owned' ? 'convoyOwned' : 'convoyLost'
              if (m.units != null)
                entries.push([
                  k === 'owned' ? tr('Кораблей', 'Ships') : tr('Потоплено', 'Ships sunk'),
                  fmt(m.units),
                ])
              entries.push([extra[key] + ' · IC', amount(data[side][key])])
            }
            for (const [i, [label, value]] of entries.entries()) {
              const x0 = x + i * 405
              a.line(x0, 881, x0 + 375, 881)
              a.label(label, x0, 936, 27, 600, 'left', muted, 215)
              a.label(value, x0 + 375, 936, 31, 740, 'right', a.accent[side], 149)
            }
          })
        }
        if (!ranks.length)
          a.label(
            camps.every((s) => data[s][k].value === 0)
              ? tr('Нет записей за период', 'No entries in this period')
              : msg.finale.noData,
            960,
            568,
            39,
            680,
            'center',
            muted,
          )
      })
    },
  }
}
