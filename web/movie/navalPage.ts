import { fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import type { Side } from './finaleData'
import type { NavalData, NavalMetric } from './navalData'
import { enter, hair, ink, mix, muted, tr, type PageArt, type Section } from './pageArt'
import { H, W, type NavalSides } from './scene'
import { face, sans } from './sidebar'
import { profile } from './shipProfiles'

const classes: Dict<string> = {
  destroyer: tr('Эсминцы', 'Destroyers'),
  light_cruiser: tr('Лёгкие крейсеры', 'Light cruisers'),
  cruiser: tr('Крейсеры', 'Cruisers'),
  heavy_cruiser: tr('Тяжёлые крейсеры', 'Heavy cruisers'),
  battle_cruiser: tr('Линейные крейсеры', 'Battlecruisers'),
  battleship: tr('Линкоры', 'Battleships'),
  carrier: tr('Авианосцы', 'Carriers'),
  other: msg.other,
  submarine: tr('Подводные лодки', 'Submarines'),
  convoy: tr('Конвои', 'Convoys'),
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
// the replay. A third selection shares the right column with the second.
export function navalPair(a: PageArt, sides: readonly Side[], pair?: NavalSides) {
  if (pair) {
    if (
      ![2, 3].includes(pair.length) ||
      new Set(pair).size !== pair.length ||
      !pair.every((side) => sides.includes(side))
    )
      throw Error('navalSides requires two or three distinct participating camps')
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
export function fleetRows(data: Navy, kinds: string[], matched: boolean, triple = false) {
  // An incomplete log cannot assign a loss to a particular cohort. Use all
  // observed live and sunk ships for both the bars and counts in that case.
  const full = !matched
  const cost = (metric: NavalMetric, kind: string) =>
    metric.classes[kind] ?? (quantity(metric, kind) === 0 ? 0 : null)
  const rows = kinds.map((key) => {
    if (key === 'convoy') {
      // Convoys are a pool. They cannot be matched to individual hulls.
      const start = data.convoyStart ?? null
      const made = quantity(data.output, key)
      const live = data.convoyOwned,
        lost = data.convoyLost
      return {
        start,
        extra: 0,
        remaining: live.units ?? null,
        made,
        total: sum([start, made]),
        sunk: lost.units ?? null,
        liveIC: live.value,
        lostIC: lost.value,
        pricedIC: (live.value ?? 0) + (lost.value ?? 0),
        partialLostIC: lost.value == null || !!lost.lower,
        partialIC: live.value == null || lost.value == null || live.lower || lost.lower,
        lower: !!(data.output.classUnits?.convoy?.unitsLower || live.unitsLower || lost.unitsLower),
        estimated: false,
      }
    }
    const stock = data.fleet?.classes[key]
    const start = data.fleet ? (stock?.start ?? 0) : null
    const count = data.output.classUnits?.[key]
    // Missing convoy counts can flag the entire output metric. With a hull
    // ledger, keep zero observed deliveries of unrelated classes distinct
    // from an order with a missing delivery count.
    const zero = triple && data.fleet && data.output.classUnits && !count && !data.output.classes[key]
    const made = zero ? 0 : quantity(data.output, key)
    const remaining = quantity(data.owned, key)
    const sunk = matched ? (stock?.sunk ?? 0) : quantity(data.lost, key)
    const cohort = (field: 'liveIC' | 'lostIC') => {
      if (!matched) return null
      return stock ? (stock[field] ?? null) : 0
    }
    const liveIC = full ? cost(data.owned, key) : cohort('liveIC')
    const lostIC = full ? cost(data.lost, key) : cohort('lostIC')
    return {
      start,
      extra: stock?.extra ?? 0,
      remaining,
      made,
      total: sum([start, made]),
      sunk,
      liveIC,
      lostIC,
      pricedIC: (liveIC ?? 0) + (lostIC ?? 0),
      partialLostIC: lostIC == null || (full && !!data.lost.lower),
      partialIC: liveIC == null || lostIC == null || (full && (data.owned.lower || data.lost.lower)),
      lower: !!count?.unitsLower,
      estimated: !!count?.unitsEstimated,
    }
  })
  const totals = {
    start: sum(rows.map((r) => r.start)),
    extra: rows.reduce((n, row) => n + row.extra, 0),
    remaining: sum(rows.map((r) => r.remaining)),
    made: sum(rows.map((r) => r.made)),
    total: sum(rows.map((r) => r.total)),
    sunk: sum(rows.map((r) => r.sunk)),
    liveIC: sum(rows.map((r) => r.liveIC)),
    lostIC: sum(rows.map((r) => r.lostIC)),
    // Keep priced losses from other classes even if one class lacks a cost.
    pricedLostIC: rows.reduce((n, row) => n + (row.lostIC ?? 0), 0),
    partialLostIC: rows.some((r) => r.partialLostIC),
    partialIC: rows.some((r) => r.partialIC),
    pricedIC: rows.reduce((n, r) => n + r.pricedIC, 0),
    lower: rows.some((r) => r.lower),
    estimated: rows.some((r) => r.estimated),
  }
  return { rows, totals }
}
type Row = ReturnType<typeof fleetRows>['rows'][number]
type FleetTotals = ReturnType<typeof fleetRows>['totals']

function hatch(a: PageArt, left: number, y: number, width: number, height: number, stripe = '#ffffff77') {
  a.bar(left, y, width, height, red)
  const c = a.c
  c.save()
  c.beginPath()
  c.rect(left, y, width, height)
  c.clip()
  for (let i = 0; i < width + height; i += 8)
    a.line(left + i - height, y + height, left + i, y, stripe, 2)
  c.restore()
}

// The first fleet faces the combined right side. Splitting the latter by
// fleet keeps the same IC scale and leaves the midpoint fixed at 50%.
function fleetScale(a: PageArt, columns: { tone: string; totals: FleetTotals }[], print: boolean) {
  const start = axis - span,
    width = W - 2 * start,
    y = 839,
    height = 31
  const total = columns.reduce((n, c) => n + c.totals.pricedIC, 0)
  const triple = columns.length === 3
  a.label(tr('Все классы', 'All classes'), center, 818, 25, 780, 'center', paper, 166, face, -0.6)
  let x = start
  for (const [i, { tone, totals }] of columns.entries()) {
    const cost = totals.pricedIC
    const lower = print && totals.partialIC
    const text = !cost && totals.partialIC ? '—' : (lower ? '≥ ' : '') + fmt(cost) + ' IC'
    const slot = triple && i ? 155 : 248
    const mirror = !triple && i > 0
    const left = i === 0 ? start : W - start - (columns.length - i) * slot
    const swatch = mirror ? W - start - 16 : left
    a.bar(swatch, 810, 16, 16, tone)
    a.label(text, mirror ? swatch - 7 : swatch + 23, 818, 25, 690, mirror ? 'right' : 'left', paper, slot - 32)
    if (!cost) continue
    const lost = totals.pricedLostIC
    const share = (width * cost) / total,
      sunk = (width * lost) / total
    // Match the class bars: losses are on the outside of each fleet.
    const lossX = i === 0 ? x : x + share - sunk
    a.bar(x, y, share, height, tone)
    if (sunk) {
      hatch(a, lossX, y + 4, sunk, height - 4, '#ffffff42')
      const value = (print && totals.partialLostIC ? '≥ ' : '') + fmt(lost) + ' IC'
      if (sunk >= value.length * 7 + 10)
        a.label(value, lossX + sunk / 2, y + height / 2 + 2, 21, 750, 'center', paper, sunk - 9)
    }
    if (x > start) a.line(x, y, x, y + height, i === 1 ? paper : ink, 3)
    x += share
  }
  if (total) {
    a.line(center, y - 5, center, y + 4, paper, 2)
    a.line(center, y + height - 4, center, y + height + 5, paper, 2)
  }
}

function sideArt(
  a: PageArt,
  side: Side,
  index: number,
  matched: boolean,
  triple: boolean,
  rowOffset: number,
  convoys: boolean,
) {
  const fullLedger = !matched
  const right = index !== 0
  const paired = triple && right
  const shift = index === 1 ? -1 : 1
  const data = a.stats.naval![side],
    tone = a.accent[side]
  const color = mix(tone, ink, 0.18)
  const dir = right ? -1 : 1,
    x = (n: number) => (right ? W - n : n)
  const align = right ? 'right' : 'left'
  const inside = right ? 'left' : 'right'
  const active = data.owned.countryUnits ?? {}
  const ships = Object.keys(active).length ? active : (data.lost.countryUnits ?? {})
  const flags = Object.keys(ships)
    .sort((a, b) => (ships[b].units ?? 0) - (ships[a].units ?? 0))
    .flatMap((k) => a.flag(k, side) ?? [])
    .slice(0, 7)
  function title(t: number) {
    const width = Math.min(58, 262 / Math.max(1, flags.length) - 6)
    const size = width + 6
    const q = enter(t, 0, 0.62)
    if (paired) {
      const y = index === 1 ? 57 : 109
      a.bar(x(edge), y - 17, -7, 34, tone)
      a.label(a.names[side], x(edge + 23), y, 36, 820, 'right', color, 286, face, -0.7)
      flags.forEach((image, j) => a.flagMark(image, x(690 - j * size), y, width))
      if (index === 2) return
    } else {
      a.bar(x(edge), 39, 616 * dir * q, 6, tone)
      a.label(a.names[side], x(edge), 87, 55, 820, align, color, 587 - size * flags.length, face, -1.5)
      flags.forEach((image, j) =>
        a.layer(enter(t, 0.08 + 0.055 * j, 0.47), 0, 0, () => {
          const at = x(690 - j * size)
          a.flagMark(image, right ? at : at - width, 89, width)
        }),
      )
    }
    const headers: [string, number, number, string][] = [
      [tr('Старт', 'Start'), 122, 94, muted],
      [tr('Построено', 'Built'), 251, 110, muted],
      [tr('Всего', 'Total'), 384, 105, color],
      [matched || triple ? tr('Потоплено', 'Sunk') : tr('Все потери', 'All sunk'), 498, 111, red],
      [tr('Морской IC', 'Naval IC'), axis - span / 2, span, muted],
    ]
    for (const [text, pos, w, paint] of headers)
      a.label(text.toUpperCase(), x(pos), 163, 21, 720, 'center', paint, w, sans, 0.8)
  }
  function numbers(row: Row, y: number, summary: boolean) {
    const regular = summary ? paper : paired ? color : ink
    if (paired) {
      y += shift * (summary ? 19 : rowOffset)
      a.bar(x(edge), y - 10, -6, 20, tone)
    }
    const display = (value: number | null, pos: number, size: number, color: string, weight: number) => {
      const tint = !summary && !value ? '#879393' : color
      a.label(
        fmt(value),
        x(pos),
        y,
        paired ? Math.min(size - 7, summary ? 31 : 29) : size + (summary ? 5 : 0),
        weight,
        'center',
        tint,
        102,
      )
    }
    // Outside arrivals are excluded from the Start + Built subtotal. A
    // separate annotation also explains losses in a zero-start class.
    if (!paired && fullLedger && !summary && row.extra)
      a.label(
        tr('Извне +', 'Other +') + fmt(row.extra),
        x(384),
        y + Math.min(30, 1.46 * rowOffset),
        20,
        650,
        'center',
        color,
        125,
      )
    display(row.start, 122, 32, regular, 570)
    display(row.made, 251, 34, regular, 670)
    display(row.total, 384, 43, summary ? paper : color, 820)
    display(row.sunk, 498, 38, summary ? '#ffab93' : red, 760)
    for (const [i, mark] of ['+', '='].entries())
      a.label(mark, x(182 + 134 * i), y, 26, 550, 'center', summary ? '#ffffffa8' : '#5a6d767f', 26)
  }
  function bar(row: Row, y: number, max: number, progress: number) {
    if (paired) y += shift * rowOffset
    if (!row.pricedIC && row.partialIC) {
      a.label('—', x(axis - span / 2), y, 24, 670, 'center', muted)
      return
    }
    const unit = (span / max) * progress
    const live = (row.liveIC ?? 0) * unit,
      lost = (row.lostIC ?? 0) * unit
    const h = paired ? 19 : 28
    a.bar(x(axis), y - h / 2, -dir * span, h, tone + '10')
    a.bar(x(axis), y - h / 2, -dir * live, h, tone)
    if (lost > 0) hatch(a, x(axis - live) - (right ? 0 : lost), y - h / 2, lost, h)
  }
  function extra(row: Row) {
    const arrivals = Object.entries(data.fleet?.arrivals ?? {}),
      added = arrivals.reduce((n, [, v]) => n + v, 0)
    const remaining = sum([data.owned.units, convoys ? data.convoyOwned.units : 0])
    const losses = sum([data.lost.units, convoys ? data.convoyLost.units : 0])
    const sunk = row.sunk == null || losses == null ? null : losses - row.sunk
    if (triple) {
      const y = right ? 939 + shift * 26 : 939
      a.bar(x(edge), y - 13, dir * 6, 26, tone)
      a.label(a.names[side], x(edge + 19), y, 25, 770, align, color, 160)
      const change =
        row.remaining != null && row.total != null && row.sunk != null && !matched
          ? row.remaining + row.sunk - row.total - added
          : 0
      const adjustments = []
      if (added)
        adjustments.push(tr('Извне +', 'Other +') + fmt(added) + (matched && sunk ? '  −' + fmt(sunk) : ''))
      if (change)
        adjustments.push(tr('Разница ', 'Balance ') + (change > 0 ? '+' : '−') + fmt(Math.abs(change)))
      a.label(adjustments.join(' · '), x(330), y, 23, 650, 'center', ink, 211)
      a.label(tr('В строю', 'In service'), x(498), y, 22, 590, 'center', muted, 100)
      a.label(fmt(remaining), x(578), y, 29, 800, 'center', color, 70)
      a.label(tr('Потоплено', 'Sunk'), x(670), y, 22, 590, 'center', muted, 113)
      a.label(fmt(losses), x(769), y, 29, 800, 'center', red, 76)
      return
    }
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
    a.label(fmt(remaining), x(355), 967, 35, 800, align, color, 100)
    a.label(tr('Всего потоплено', 'All sunk'), x(500), 967, 26, 620, align, muted, 186)
    a.label(fmt(losses), x(axis - 14), 967, 35, 800, inside, red, 100)
  }
  return { title, numbers, bar, extra, tone }
}

export function navalSection(a: PageArt, sides: readonly Side[], pair?: NavalSides): Section {
  const selected = navalPair(a, sides, pair)
  const fleets = selected.every((side) => a.stats.naval?.[side])
    ? selected.map((side) => a.stats.naval![side])
    : []
  const matched = fleets.every((data) => data.fleet?.matched)
  // Use the same class order for every campaign, independent of cost.
  const kinds = Object.keys(classes).filter((key) =>
    fleets.some(
      (data) =>
        (key === 'convoy' && (data.convoyStart || data.convoyOwned.units || data.convoyLost.units)) ||
        data.fleet?.classes[key] ||
        [data.output, data.owned, data.lost].some(
          (metric) => metric.classUnits?.[key]?.units || metric.classes[key],
        ),
    ),
  )
  const height = 608 / Math.max(1, kinds.length)
  const triple = selected.length === 3
  const columns = fleets.map((data, i) => ({
    ...fleetRows(data, kinds, matched, triple),
    ...sideArt(a, selected[i], i, matched, triple, Math.min(21, height * 0.238), kinds.includes('convoy')),
  }))
  const max = Math.max(1, ...columns.flatMap((c) => c.rows.map((row) => row.pricedIC)))
  const partial = columns.some((col) => col.totals.estimated || col.totals.lower)
  const additions = matched && fleets.some((f) => Object.keys(f.fleet!.arrivals).length)
  function draw(t: number, print = false) {
    a.label(heading, center, 68, 52, 820, 'center', ink, 501, face, -1.7)
    a.label(tr('За всю партию · шт.', 'Entire game · ships'), center, 115, 26, 570, 'center', muted, 470)
    if (!kinds.length || columns.length < 2) {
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
      for (const col of columns) col.numbers(col.totals, 839, true)
      fleetScale(a, columns, print)
    })
    a.layer(enter(t, 1.45, 0.7), 0, 0, () => {
      if (triple) {
        a.label(tr('Итог', 'Final'), center, 939, 28, 720, 'center', ink)
      } else {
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
      }
      for (const col of columns) col.extra(col.totals)
      a.line(edge, 999, W - edge, 999, hair, 1.7)
      a.label(
        print && columns.some((col) => col.totals.partialIC)
          ? tr('≥ Учтена только известная стоимость', '≥ Priced ships only')
          : print && partial
            ? tr('Часть выпуска восстановлена по сейвам', 'Some builds inferred from saves')
            : tr('Без переоборудований', 'Excludes refits'),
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
      const swatch = 52 / columns.length
      columns.forEach((col, i) => a.bar(1194 + i * swatch, 1022, swatch, 18, col.tone))
      a.label(tr('Уцелели', 'Survived'), 1260, 1032, 24, 620, 'left', muted, 164)
      hatch(a, 1492, 1022, 52, 18)
      a.label(tr('Потоплены', 'Sunk'), 1559, 1032, 24, 620, 'left', muted, 200)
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
