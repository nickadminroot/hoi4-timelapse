import { fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import type { Side } from './finaleData'
import type { NavalData, NavalMetric } from './navalData'
import { enter, hair, ink, mix, muted, tr, type PageArt, type Section } from './pageArt'
import { H, W } from './scene'
import { face, sans } from './sidebar'
import { profile } from './shipProfiles'

const classes: Dict<string> = {
  carrier: tr('Авианосцы', 'Carriers'),
  battleship: tr('Линкоры', 'Battleships'),
  battle_cruiser: tr('Линейные крейсеры', 'Battlecruisers'),
  heavy_cruiser: tr('Тяжёлые крейсеры', 'Heavy cruisers'),
  light_cruiser: tr('Лёгкие крейсеры', 'Light cruisers'),
  cruiser: tr('Крейсеры', 'Cruisers'),
  destroyer: tr('Эсминцы', 'Destroyers'),
  submarine: tr('Подводные лодки', 'Submarines'),
  other: msg.other,
}
const red = '#ae342a',
  paper = '#fbfaf2',
  center = W / 2,
  edge = 74,
  axis = 802,
  span = 245
const heading = tr('Боевые флоты', 'Battle fleets')
type Navy = NavalData[Side]

// Select once for the entire page. The ranking never changes the order in
// the replay. A film author may explicitly choose the two participants.
export function navalPair(a: PageArt, sides: readonly Side[], pair?: [Side, Side]) {
  if (pair) {
    if (pair.length !== 2 || pair[0] === pair[1] || !pair.every((side) => sides.includes(side)))
      throw Error('navalSides requires two distinct participating camps')
    return pair
  }
  if (sides.length <= 2) return sides
  const strength = (side: Side) => {
    const row = a.stats.naval?.[side]
    return (row?.owned.value ?? 0) + (row?.lost.value ?? 0)
  }
  const picked = sides
    .filter((side) => !/^(коминтерн|comintern)$/iu.test(a.names[side].trim()))
    .sort((a, b) => strength(b) - strength(a))
    .slice(0, 2)
  return sides.filter((side) => picked.includes(side))
}

function quantity(metric: NavalMetric, key: string) {
  const count = metric.classUnits?.[key]
  if (count?.units != null) return count.units
  return metric.classUnits && !metric.unitsLower && !metric.classes[key] ? 0 : null
}
function sum(values: (number | null | undefined)[]) {
  let total = 0
  for (const value of values) {
    if (value == null) return null
    total += value
  }
  return total
}
export function fleetRows(data: Navy, kinds: string[], matched: boolean) {
  const rows = kinds.map((key) => {
    const stock = data.fleet?.classes[key]
    const start = data.fleet ? (stock?.start ?? 0) : null
    const made = quantity(data.output, key)
    const count = data.output.classUnits?.[key]
    const remaining = quantity(data.owned, key)
    const sunk = matched ? (stock?.sunk ?? 0) : quantity(data.lost, key)
    const liveIC = !matched ? null : stock ? (stock.liveIC ?? null) : 0
    const lostIC = !matched ? null : stock ? (stock.lostIC ?? null) : 0
    return {
      start,
      remaining,
      made,
      total: sum([start, made]),
      sunk,
      liveIC,
      lostIC,
      lower: !!count?.unitsLower,
      estimated: !!count?.unitsEstimated,
    }
  })
  const totals = {
    start: sum(rows.map((r) => r.start)),
    remaining: sum(rows.map((r) => r.remaining)),
    made: sum(rows.map((r) => r.made)),
    total: sum(rows.map((r) => r.total)),
    sunk: sum(rows.map((r) => r.sunk)),
    liveIC: sum(rows.map((r) => r.liveIC)),
    lostIC: sum(rows.map((r) => r.lostIC)),
    lower: rows.some((r) => r.lower),
    estimated: rows.some((r) => r.estimated),
  }
  return { rows, totals }
}
type Row = ReturnType<typeof fleetRows>['totals']

function hatch(a: PageArt, left: number, y: number, width: number, height: number) {
  a.bar(left, y, width, height, red)
  const c = a.c
  c.save()
  c.beginPath()
  c.rect(left, y, width, height)
  c.clip()
  for (let i = 0; i < width + height; i += 8)
    a.line(left + i - height, y + height, left + i, y, '#ffffff77', 2)
  c.restore()
}

function sideArt(a: PageArt, side: Side, right: boolean, matched: boolean) {
  const data = a.stats.naval![side],
    tone = a.accent[side]
  const color = mix(tone, ink, 0.18)
  const dir = right ? -1 : 1,
    x = (n: number) => (right ? W - n : n)
  const align = right ? 'right' : 'left'
  const inside = right ? 'left' : 'right'
  const ships = data.owned.countryUnits ?? {}
  const flags = Object.keys(ships)
    .sort((a, b) => (ships[b].units ?? 0) - (ships[a].units ?? 0))
    .flatMap((k) => a.flag(k, side) ?? [])
    .slice(0, 7)
  function title(t: number) {
    const width = Math.min(58, 262 / Math.max(1, flags.length) - 6)
    const size = width + 6
    const q = enter(t, 0, 0.62)
    a.bar(x(edge), 39, 616 * dir * q, 6, tone)
    a.label(a.names[side], x(edge), 87, 55, 820, align, color, 587 - size * flags.length, face, -1.5)
    flags.forEach((image, j) =>
      a.layer(enter(t, 0.08 + 0.055 * j, 0.47), 0, 0, () => {
        const at = x(690 - j * size)
        a.flagMark(image, right ? at : at - width, 89, width)
      }),
    )
    const headers: [string, number, number, string][] = [
      [tr('Старт', 'Start'), 122, 94, muted],
      [tr('Построено', 'Built'), 251, 110, muted],
      [tr('Всего', 'Total'), 384, 105, color],
      [matched ? tr('Потоплено', 'Sunk') : tr('Все потери', 'All sunk'), 498, 111, red],
      [tr('Морской IC', 'Naval IC'), axis - span / 2, span, muted],
    ]
    if (!matched) headers[4][0] = tr('К концу партии', 'At game end')
    for (const [text, pos, w, paint] of headers)
      a.label(text.toUpperCase(), x(pos), 163, 21, 720, 'center', paint, w, sans, 0.8)
  }
  function numbers(row: Row, y: number, summary: boolean) {
    const regular = summary ? paper : ink
    const display = (value: number | null, pos: number, size: number, color: string, weight: number) => {
      const tint = !summary && !value ? '#879393' : color
      a.label(fmt(value), x(pos), y, size + (summary ? 5 : 0), weight, 'center', tint, 102)
    }
    display(row.start, 122, 32, regular, 570)
    display(row.made, 251, 34, regular, 670)
    display(row.total, 384, 43, summary ? paper : color, 820)
    display(row.sunk, 498, 38, summary ? '#ffab93' : red, 760)
    for (const [i, mark] of ['+', '='].entries())
      a.label(mark, x(182 + 134 * i), y, 26, 550, 'center', summary ? '#ffffffa8' : '#5a6d767f', 26)
    if (summary) {
      if (!matched) a.label(fmt(row.remaining), x(axis - span / 2), y, 37, 720, 'center', paper, span)
      const cost = sum([row.liveIC, row.lostIC])
      if (cost != null) a.label(fmt(cost) + ' IC', x(axis - 15), y, 29, 670, inside, paper, span - 16)
    }
  }
  function bar(row: Row, y: number, max: number, progress: number) {
    if (!matched) {
      a.label(fmt(row.remaining), x(axis - span / 2), y, 34, 720, 'center', color, span)
      return
    }
    if (row.liveIC == null || row.lostIC == null) {
      a.label('—', x(axis - span / 2), y, 24, 670, 'center', muted)
      return
    }
    const unit = (span / max) * progress
    const live = row.liveIC * unit,
      lost = row.lostIC * unit
    a.bar(x(axis), y - 14, -dir * span, 28, tone + '10')
    a.bar(x(axis), y - 14, -dir * live, 28, tone)
    if (lost > 0) hatch(a, x(axis - live) - (right ? 0 : lost), y - 14, lost, 28)
  }
  function extra(row: Row) {
    const arrivals = Object.entries(data.fleet?.arrivals ?? {}),
      added = arrivals.reduce((n, [, v]) => n + v, 0)
    const sunk = row.sunk == null || data.lost.units == null ? null : data.lost.units - row.sunk
    if (matched && added) {
      const short: Dict<string> = {
        heavy_cruiser: tr('Тяж. крейсеры', 'Hvy cruisers'),
        light_cruiser: tr('Лёгк. крейсеры', 'Lt cruisers'),
        submarine: tr('Подлодки', 'Subs'),
      }
      a.label('+' + fmt(added), x(edge), 918, 36, 800, align, color, 100)
      const detail = Object.entries(data.fleet!.classes).filter(([, row]) => row.extra)
      if (detail.length <= 2 && arrivals.length <= 2) {
        const label = detail
          .map(([kind, row]) =>
            detail.length === 1 ? classes[kind] : (short[kind] ?? classes[kind]) + ' ×' + row.extra,
          )
          .join(' · ')
        const start = arrivals.length === 1 ? 228 : 164 + arrivals.length * 104
        a.label(label, x(start), 918, 24, 620, align, ink, 568 - start)
      }
      arrivals
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .forEach(([tag, n], i) => {
          const pos = x(165 + 104 * i),
            image = a.flag(tag, side)
          if (image) a.flagMark(image, right ? pos - 41 : pos, 917, 41)
          else a.label(tag, pos, 917, 20, 650, align, muted, 41)
          if (arrivals.length > 1) a.label(fmt(n), x(216 + 104 * i), 918, 26, 700, align, ink, 52)
        })
      a.label(
        tr('Из них потоплено ', 'Sunk ') + fmt(sunk),
        x(axis - 14),
        918,
        26,
        670,
        inside,
        sunk ? red : muted,
        192,
      )
    }
    a.label(tr('В строю к концу партии', 'Fleet at game end'), x(edge), 967, 26, 620, align, muted, 263)
    a.label(fmt(data.owned.units), x(355), 967, 35, 800, align, color, 100)
    a.label(tr('Всего потоплено', 'All sunk'), x(500), 967, 26, 620, align, muted, 186)
    a.label(fmt(data.lost.units), x(axis - 14), 967, 35, 800, inside, red, 100)
  }
  return { title, numbers, bar, extra, tone }
}

export function navalSection(a: PageArt, sides: readonly Side[], pair?: [Side, Side]): Section {
  const selected = navalPair(a, sides, pair)
  const fleets = selected.every((side) => a.stats.naval?.[side])
    ? selected.map((side) => a.stats.naval![side])
    : []
  const matched = fleets.every((data) => data.fleet?.matched)
  const kinds = Object.keys(classes).filter((key) =>
    fleets.some(
      (data) =>
        data.fleet?.classes[key] ||
        [data.output, data.owned, data.lost].some(
          (metric) => metric.classUnits?.[key]?.units || metric.classes[key],
        ),
    ),
  )
  // Keep one order and scale across both fleets, even when leaders differ by class.
  const weight = (kind: string) =>
    fleets.reduce((total, data) => {
      const item = data.fleet?.classes[kind]
      return (
        total +
        (matched
          ? (item?.liveIC ?? 0) + (item?.lostIC ?? 0)
          : (data.owned.classes[kind] ?? 0) + (data.lost.classes[kind] ?? 0))
      )
    }, 0)
  kinds.sort((left, right) => weight(right) - weight(left))
  const columns = fleets.map((data, i) => ({
    ...fleetRows(data, kinds, matched),
    ...sideArt(a, selected[i], !!i, matched),
  }))
  const max = Math.max(1, ...columns.flatMap((c) => c.rows.map((row) => sum([row.liveIC, row.lostIC]) ?? 0)))
  const partial = columns.some((col) => col.totals.estimated || col.totals.lower)
  const additions = matched && fleets.some((f) => Object.keys(f.fleet!.arrivals).length)
  const height = 608 / Math.max(1, kinds.length)
  function draw(t: number, print = false) {
    a.label(heading, center, 68, 52, 820, 'center', ink, 501, face, -1.7)
    a.label(tr('За всю партию · шт.', 'Entire game · ships'), center, 115, 26, 570, 'center', muted, 470)
    if (!kinds.length || columns.length !== 2) {
      a.label(msg.finale.noData, center, H / 2, 38, 650, 'center')
      return
    }
    columns.forEach((col) => col.title(t))
    a.small(tr('Класс кораблей', 'Ship class'), center, 163, 'center', muted, 280)
    a.line(edge, 190, W - edge, 190, ink, 2)
    a.bar(axis, 191, W - axis * 2, 607, '#fdfdf77a')
    for (const [i, kind] of kinds.entries()) {
      const top = 190 + i * height,
        y = top + height / 2
      const q = enter(t, 0.16 + 0.12 * i, 0.6)
      if (i % 2 === 1) a.bar(edge, top, W - edge * 2, height, '#182f4110')
      if (i) a.line(edge, top, W - edge, top, hair)
      a.layer(q, 0, 7 * (1 - q), () => {
        if (kind === 'other') a.glyph('other', center, y - 13, 70, ink)
        else profile(a.c, kind, center, y + 1, Math.min(1, (height - 33) / 40))
        a.label(classes[kind], center, y + height * 0.268, 25, 680, 'center', ink, 295, face, -0.6)
        for (const col of columns) {
          col.numbers(col.rows[i], y, false)
          col.bar(col.rows[i], y, max, enter(t, 0.42 + i * 0.12, 1.05))
        }
      })
    }
    for (const x of [axis, W - axis]) a.line(x, 191, x, 798, '#2a455b52', 1.5)
    a.layer(enter(t, 1.04, 0.7), 0, 0, () => {
      a.bar(edge, 798, W - edge * 2, 82, ink)
      a.label(tr('Все классы', 'All classes'), center, 839, 30, 780, 'center', paper, 276, face, -0.6)
      for (const col of columns) col.numbers(col.totals, 839, true)
    })
    a.layer(enter(t, 1.45, 0.7), 0, 0, () => {
      if (additions) a.small(tr('Пополнения', 'Other arrivals'), center, 918, 'center', ink, 278)
      a.label(
        additions ? tr('С пополнениями', 'Including arrivals') : tr('Итог', 'Final'),
        center,
        967,
        24,
        630,
        'center',
        muted,
        270,
      )
      for (const col of columns) col.extra(col.totals)
      a.line(edge, 999, W - edge, 999, hair, 1.7)
      if (matched) {
        a.label(
          print && partial
            ? tr('Часть выпуска восстановлена по сейвам', 'Some builds inferred from saves')
            : tr('Без конвоев и переоборудований', 'Excludes convoys and refits'),
          edge,
          1032,
          24,
          620,
          'left',
          muted,
          415,
        )
        a.label(
          print
            ? tr('Длина полосы — оценка стоимости в морском IC', 'Bar length shows estimated naval IC')
            : tr('Длина полосы — стоимость в морском IC', 'Bar length shows naval IC'),
          550,
          1032,
          24,
          620,
          'left',
          muted,
          538,
        )
        a.bar(1194, 1022, 26, 18, columns[0].tone)
        a.bar(1220, 1022, 26, 18, columns[1].tone)
        a.label(tr('Уцелели', 'Survived'), 1260, 1032, 24, 620, 'left', muted, 164)
        hatch(a, 1492, 1022, 52, 18)
        a.label(tr('Потоплены', 'Sunk'), 1559, 1032, 24, 620, 'left', muted, 200)
      } else if (print)
        a.label(
          tr(
            'Показаны все подтверждённые потери. Часть данных о составе флота недоступна.',
            'Confirmed losses cover all ships. Fleet records are incomplete.',
          ),
          center,
          1032,
          24,
          610,
          'center',
          muted,
        )
    })
  }
  return {
    seconds: 18,
    draw,
    sheets: () => [
      {
        key: 'naval',
        title: heading,
        camps: selected.map((side) => a.names[side]),
        width: W,
        height: H,
        draw: () => draw(Infinity, true),
      },
    ],
  }
}
