import { camps } from '../src/camps'
import { fmt, type Dict } from '../src/data'
import { msg } from '../src/i18n'
import { face } from './sidebar'
import type { Side } from './finaleData'
import type { NavalCount, NavalData, NavalMetric } from './navalData'
import type { Sheet } from './sheets'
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
  output: tr('Построено кораблей и конвоев', 'Ships and convoys built'),
  owned: tr('Корабли к концу партии', 'Ships at game end'),
  lost: tr('Потери кораблей', 'Ships lost'),
}
const measure = ['output', 'owned', 'lost'] as const
function amount(row?: NavalCount, p = 1) {
  if (row?.units == null) return '—'
  return fmt(row.units * p)
}

function classCount(row: NavalMetric, key: string) {
  return (
    row.classUnits?.[key] ??
    (row.classUnits && row.units != null && !row.unitsLower && row.classes[key] == null
      ? { units: 0 }
      : undefined)
  )
}

function total(counts: (NavalCount | undefined)[]) {
  if (!counts.length) return '—'
  const units = counts.reduce((sum, n) => sum + (n?.units ?? 0), 0)
  const unitsLower = counts.some((n) => n?.units == null || n.unitsLower)
  return unitsLower && !units
    ? '—'
    : amount({
        units,
        unitsLower,
        unitsEstimated: counts.some((n) => n?.unitsEstimated),
      })
}

function byCost(a: PageArt, y: number) {
  a.label(
    tr('Длина полосы отражает стоимость', 'Bar length shows cost'),
    rightEdge,
    y,
    25,
    600,
    'right',
    muted,
    440,
  )
}

function precision(a: PageArt, rows: NavalCount[], work = false) {
  const note = rows.some((row) => row.unitsLower)
    ? tr('Часть сведений о кораблях отсутствует.', 'Some vessel records are missing.')
    : rows.some((row) => row.unitsEstimated)
      ? tr(
          'Часть кораблей подсчитана по изменениям состава флота.',
          'Some counts estimated from changes in the fleet.',
        )
      : work
        ? tr('Доли работ рассчитаны по наблюдаемым заказам.', 'Work shares estimated from observed orders.')
        : ''
  if (note) a.label(note, 960, 1036, 21, 540, 'center', muted, 1600)
}

// Rank each ledger independently. A fleet built before the game and sunk
// this year need not appear in the ranking of current shipyards.
export function shipyards(a: PageArt, side: Side, time: number) {
  const data = a.stats.naval![side],
    color = a.accent[side]
  a.headingText(tr('Флот по странам', 'Fleets by country'), leftEdge, 170)
  byCost(a, 170)
  precision(
    a,
    measure.map((k) => data[k]),
  )
  for (const [i, k] of measure.entries()) {
    const row = data[k],
      x = leftEdge + i * 587,
      w = 530,
      elapsed = time - 0.18 * i
    const ranks = Object.entries(row.countries)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
    // A missing quote prevents ranking a country, not counting its ships.
    // Show those totals after priced countries, without drawing a cost bar.
    const unpriced = Object.keys(row.countryUnits ?? {}).filter(
      (tag) => row.countries[tag] == null && (row.countryUnits![tag].units ?? 0) > 0,
    )
    const entries = [...ranks, ...unpriced.map((tag) => [tag, null] as const)]
    const top = entries.slice(0, 8)
    if (entries.length > 8) {
      const rest = ranks.slice(7)
      top[7] = ['', rest.length ? rest.reduce((sum, [, n]) => sum + n, 0) : null]
    }
    const max = Math.max(0, ...top.map(([, n]) => n ?? 0)) || 1
    const q = enter(elapsed, 0, 0.6)
    a.layer(q, 0, 12 * (1 - q), () => {
      a.small(headings[k], x, 283, 'left', muted, w)
      a.label(amount(row, ease(elapsed / 1.6)), x, 355, 62, 780, 'left', color, w, face, -1)
      a.line(x, 412, x + w, 412)
      if (row.value == null && row.units == null) a.label(msg.finale.noData, x, 478, 29, 600, 'left', muted)
    })
    for (const [j, [tag, n]] of top.entries()) {
      const y = 463 + 69 * j,
        p = enter(elapsed, 0.46 + 0.105 * j, 0.53),
        bar = ease((elapsed - 0.34 - 0.105 * j) / 1.6)
      a.layer(p, 0, 12 * (1 - p), () => {
        if (tag) a.country(tag, side, x, y, 304, 29)
        else a.label(msg.finale.otherCountries, x, y, 29, 620, 'left', muted, 304)
        a.label(
          tag
            ? amount(row.countryUnits?.[tag])
            : total(entries.slice(7).map(([key]) => row.countryUnits?.[key])),
          x + w,
          y,
          31,
          700,
          'right',
          ink,
          190,
        )
        if (n != null) {
          a.bar(x, y + 25, w, 5, '#20314114')
          a.bar(x, y + 25, (w * bar * n) / max, 5, color)
        }
      })
    }
  }
}

type Fleet = NavalData[Side]

function workShare(data: Fleet, key: 'repairs' | 'refits') {
  const value = data[key].value
  if (value == null || data.output.value == null) return '—'
  // Only explicitly recorded queues are present. This is the share of
  // observed work, not a completed-ship count or a lower bound on the ratio.
  const total = data.output.value + (data.repairs.value ?? 0) + (data.refits.value ?? 0)
  return total > 0 ? fmt((100 * value) / total, 1) + '%' : '—'
}

const extra = {
  repairs: tr('Ремонт', 'Repairs'),
  refits: tr('Модернизация', 'Refits'),
  convoyOwned: classes.convoy,
  convoyLost: tr('Потери конвоев', 'Convoys lost'),
}
const splitLabels = [tr('На корабли', 'Warship share'), tr('На конвои', 'Convoy share')]
function constructionShares(m: NavalMetric) {
  if (m.lower || m.value == null || m.value <= 0) return []
  const convoys = (m.classes.convoy ?? 0) / m.value
  return [1 - convoys, convoys].map((n) => fmt(n * 100, 1) + '%')
}

export function navalSection(a: PageArt, sides: readonly Side[] = camps): Section {
  if (sides.some((side) => !camps.some((code) => code === side))) return allianceFleets(a, sides)
  const data = a.stats.naval
  if (!data) throw Error('Missing naval report')
  const draw = (k: (typeof measure)[number], t: number) => {
    const ranks = Object.keys(classes).filter((key) =>
      camps.some(
        (side) => data[side][k].classes[key] > 0 || (data[side][k].classUnits?.[key]?.units ?? 0) > 0,
      ),
    )
    const max = Math.max(1, ...camps.flatMap((side) => Object.values(data[side][k].classes)))
    ranks.sort((x, y) =>
      camps.reduce((d, side) => d + (data[side][k].classes[y] ?? 0) - (data[side][k].classes[x] ?? 0), 0),
    )
    const height = Math.min(109, 529 / Math.max(1, ranks.length)),
      rise = t === Infinity ? 1 : enter(t, 0, 0.58) * (k === 'lost' ? 1 : enter(10 - t, 0, 0.6))
    a.layer(rise, 0, 18 * (1 - rise), () => {
      a.headingText(headings[k], leftEdge, 118, 1230)
      byCost(a, 118)
      precision(
        a,
        camps.flatMap((s) => [
          data[s][k],
          ...(k === 'lost' ? [data[s].convoyLost] : k === 'owned' ? [data[s].convoyOwned] : []),
        ]),
        k === 'output',
      )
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
            value = m.classes[key],
            count = classCount(m, key)
          a.layer(enter(progress, 0, 0.49), 0, 0, () => {
            if (!j) {
              a.glyph(key === 'destroyer' ? 'escort' : key, 790, y, Math.min(82, height * 1.44), muted)
              a.label(classes[key], 844, y, Math.min(31, height * 0.56), 670, 'left', ink, 315)
            }
            const h = Math.min(26, height * 0.49)
            if (value != null || count?.units === 0) {
              a.bar(x, y - h / 2, sign * 420, h, '#20314110')
              if (value != null)
                a.bar(x, y - h / 2, sign * 420 * (value / max) * ease(progress / 1.76), h, a.accent[side])
            }
            a.label(amount(count), edge, y, 32, 710, j ? 'right' : 'left', ink, 186)
          })
        }
        a.layer(enter(t, 2.35, 0.76), 0, 0, () => {
          const x = j ? 1014 : leftEdge
          const entries: [string, string][] = []
          if (k === 'output') {
            for (const part of ['repairs', 'refits'] as const)
              if (camps.some((k) => data[k][part].value != null))
                entries.push([extra[part], workShare(data[side], part)])
            if (!entries.length)
              for (const [i, value] of constructionShares(m).entries()) entries.push([splitLabels[i], value])
          } else {
            const key = k === 'owned' ? 'convoyOwned' : 'convoyLost'
            entries.push([extra[key], amount(data[side][key])])
          }
          for (const [i, [label, value]] of entries.entries()) {
            const x0 = x + i * 405,
              width = entries.length === 1 ? 798 : 375
            a.line(x0, 881, x0 + width, 881)
            a.label(label, x0, 936, 27, 600, 'left', muted, width - 160)
            a.label(value, x0 + width, 936, 31, 740, 'right', a.accent[side], 149)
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
  }
  return {
    seconds: measure.length * 10,
    draw: (time) => draw(measure[Math.floor(time / 10)], time % 10),
    panels: measure.map((k) => () => draw(k, Infinity)),
  }
}

// Keep the totals compact even for camps with no navy. Only camps with
// observed costs or vessels need a column in the detailed class tables.
const ledgers = [...measure, 'convoyOwned', 'convoyLost'] as const
type NavalRow = {
  label: string
  glyph?: string
  cell: (fleet: Fleet) => {
    cost?: number | null
    count?: NavalCount
    share?: string
  }
}
const perPage = 4,
  rowHeight = 60,
  nameWidth = 425,
  columnWidth = 380

function summaryRows(fleets: Fleet[]): NavalRow[] {
  const titles = {
    ...headings,
    convoyOwned: tr('Конвои к концу партии', 'Convoys at game end'),
    convoyLost: extra.convoyLost,
  }
  const rows: NavalRow[] = ledgers.map((k) => ({
    label: titles[k],
    cell: (fleet) => ({ cost: fleet[k].value, count: fleet[k] }),
  }))
  const work = (['repairs', 'refits'] as const).filter((k) => fleets.some((f) => f[k].value != null))
  for (const k of work) rows.push({ label: extra[k], cell: (f) => ({ share: workShare(f, k) }) })
  if (!work.length && fleets.some((f) => constructionShares(f.output).length))
    for (const [i, label] of splitLabels.entries())
      rows.push({
        label,
        cell: (f) => ({ share: constructionShares(f.output)[i] ?? '—' }),
      })
  return rows
}

function classRows(fleets: Fleet[], k: (typeof measure)[number]): NavalRow[] {
  const keys = new Set(
    fleets.flatMap((f) => [...Object.keys(f[k].classes), ...Object.keys(f[k].classUnits ?? {})]),
  )
  const cost = (key: string) => fleets.reduce((sum, f) => sum + (f[k].classes[key] ?? 0), 0)
  return [...keys]
    .sort((x, y) => cost(y) - cost(x))
    .map((key) => ({
      label: classes[key] ?? key,
      glyph: key === 'destroyer' ? 'escort' : key,
      cell: (f) => ({ cost: f[k].classes[key], count: classCount(f[k], key) }),
    }))
}

function navalNotes(fleets: Fleet[]) {
  const metrics = fleets.flatMap((f) => ledgers.map((k) => f[k]))
  const notes: string[] = []
  if (metrics.some((m) => m.estimated && (m.value ?? 0) > 0))
    notes.push(
      tr(
        'Затраты верфей оценены по заказам, стоимость кораблей — по ценам их моделей.',
        'Dockyard work is estimated from orders and vessels are valued at their design costs.',
      ),
    )
  if (metrics.some((m) => m.unitsLower))
    notes.push(tr('Сведения о числе кораблей неполны.', 'Some vessel records are missing.'))
  if (metrics.some((m) => m.unitsEstimated))
    notes.push(
      tr(
        'Часть кораблей подсчитана по изменениям состава флота.',
        'Some counts are estimated from changes in the fleet.',
      ),
    )
  if (metrics.some((m) => m.unpriced))
    notes.push(
      tr(
        'Корабли без известной цены учтены только в штуках.',
        'Unpriced vessels are included in counts only.',
      ),
    )
  if (fleets.some((f) => f.repairs.value != null || f.refits.value != null))
    notes.push(
      tr('Доли работ рассчитаны по наблюдаемым заказам.', 'Work shares are estimated from observed orders.'),
    )
  return notes
}

function navalTables(a: PageArt, sides: readonly Side[]) {
  const data = a.stats.naval
  if (!data) throw Error('Missing naval report')
  const fleets = sides.map((s) => data[s]).filter(Boolean)
  // Rank and scale each ledger over the entire selection, including other pages.
  const tables = [
    { name: tr('Итоги', 'Totals'), rows: summaryRows(fleets) },
    ...measure.map((k) => ({ name: headings[k], rows: classRows(fleets, k) })),
  ].map((t) => ({
    ...t,
    max: Math.max(1, ...t.rows.flatMap((r) => fleets.map((f) => r.cell(f).cost ?? 0))),
  }))
  const present = (s: Side, row: NavalRow) => {
    if (!data[s]) return false
    const { cost, count } = row.cell(data[s])
    return (cost ?? 0) > 0 || (count?.units ?? 0) > 0
  }
  return { data, tables, present }
}

// Keep the same ledgers, pricing, ranks and scales as the quick export.
// A video frame holds one ledger, with one column per alliance.
function allianceFleets(a: PageArt, sides: readonly Side[]): Section {
  const { data, tables, present } = navalTables(a, sides)
  const pages: ((typeof tables)[number] & { group: readonly Side[]; index: number })[] = []
  for (let offset = 0; offset < sides.length; offset += perPage) {
    const group = sides.slice(offset, offset + perPage)
    for (const [index, table] of tables.entries()) {
      const rows = index ? table.rows.filter((row) => group.some((s) => present(s, row))) : table.rows
      if (rows.length) pages.push({ ...table, rows, group, index })
    }
  }
  return {
    seconds: 10 * pages.length,
    draw(time) {
      const { rows, name, max, group, index } = pages[Math.floor(time / 10)]
      const t = time % 10,
        rise = enter(t, 0, 0.55) * enter(10 - t, 0, 0.45)
      const step = Math.min(104, 694 / rows.length)
      const pitch = (rightEdge - leftEdge - nameWidth) / group.length
      a.layer(rise, 0, 14 * (1 - rise), () => {
        a.headingText(index ? name : tr('Флот и конвои', 'Fleets and convoys'), leftEdge, 105, 1150)
        a.label(
          tr('Полосы показывают стоимость в морском IC', 'Bars show naval IC'),
          rightEdge,
          108,
          25,
          600,
          'right',
          muted,
          545,
        )
        a.small(index ? tr('Класс', 'Class') : name, leftEdge, 219)
        a.line(leftEdge, 262, rightEdge, 262, muted, 1.7)
        for (const [j, side] of group.entries()) {
          const x = leftEdge + nameWidth + j * pitch + 35
          a.bar(x, 204, 10, 30, a.accent[side])
          a.label(a.names[side], x + 30, 219, 34, 790, 'left', a.accent[side], pitch - 65)
        }
        for (const [i, row] of rows.entries()) {
          const y = 268 + step * (i + 0.5),
            elapsed = t - 0.1 * i
          a.layer(enter(elapsed, 0, 0.5), 0, 0, () => {
            if (i) a.line(leftEdge, y - step / 2, rightEdge, y - step / 2)
            if (row.glyph) a.glyph(row.glyph, leftEdge + 38, y, 76, muted)
            const dx = row.glyph ? 93 : 0
            a.label(row.label, leftEdge + dx, y, 31, 670, 'left', ink, nameWidth - dx)
            for (const [j, side] of group.entries()) {
              const { cost, count, share } = row.cell(data[side])
              const x = leftEdge + nameWidth + j * pitch + 35,
                edge = x + pitch - 35
              const w = edge - x - 116
              if (cost != null) {
                a.bar(x, y - 11, w, 22, '#20314110')
                a.bar(x, y - 11, w * (cost / max) * ease(elapsed / 1.75), 22, a.accent[side])
              }
              a.label(share ?? amount(count), edge, y, 33, 720, 'right', share ? a.accent[side] : ink, 112)
            }
          })
        }
        const notes = navalNotes(group.map((s) => data[s]))
        a.label(notes.join('  '), 960, 1017, 22, 550, 'center', muted, rightEdge - leftEdge)
      })
    },
  }
}

export function campNavalSheets(a: PageArt, sides: Side[], title: string): Sheet[] {
  const { data, tables, present } = navalTables(a, sides)
  const pages = Math.ceil(sides.length / perPage)
  return Array.from({ length: pages }, (_, i) => {
    const page = sides.slice(i * perPage, (i + 1) * perPage),
      width = 2 * leftEdge + nameWidth + page.length * columnWidth,
      right = width - leftEdge,
      label = pages === 1 ? title : `${title} · ${i + 1}/${pages}`
    const sections = tables.flatMap(({ name, rows, max }, j) => {
      const columns = j ? page.filter((s) => rows.some((row) => present(s, row))) : page
      if (!columns.length) return []
      const shown = j ? rows.filter((row) => columns.some((s) => present(s, row))) : rows
      return [{ name, columns, rows: shown, max }]
    })
    const notes = navalNotes(page.map((s) => data[s]).filter(Boolean))
    const sectionHeight = (n: number) => 126 + n * rowHeight
    return {
      key: i ? `naval-${i + 1}` : 'naval',
      title: label,
      camps: page.map((side) => a.names[side]),
      width,
      height: 250 + sections.reduce((h, t) => h + sectionHeight(t.rows.length), 0) + notes.length * 34,
      draw: () => {
        a.headingText(label, leftEdge, 86, right - leftEdge)
        a.label(
          tr(
            'Полосы показывают стоимость в морском IC. В каждой таблице своя шкала. Прочерк означает отсутствие данных.',
            'Bars show naval IC. Each table has its own scale. A dash means no data.',
          ),
          leftEdge,
          152,
          25,
          570,
          'left',
          muted,
          right - leftEdge,
        )
        let top = 237
        for (const { name, rows, columns, max } of sections) {
          // A continuation uses exactly the same IC to pixel ratio as page one.
          const pitch = pages > 1 ? columnWidth : (right - leftEdge - nameWidth) / columns.length
          const inset = (right - leftEdge - nameWidth - columns.length * pitch) / 2
          const left = leftEdge + inset
          a.label(name, left, top, 34, 790, 'left', ink, nameWidth - 36, face)
          a.line(left, top + 37, right - inset, top + 37, muted, 1.5)
          const center = (j: number) => top + 37 + (j + 0.5) * rowHeight
          for (const [j, row] of rows.entries()) {
            const y = center(j)
            if (j) a.line(left, y - rowHeight / 2, right - inset, y - rowHeight / 2)
            if (row.glyph) a.glyph(row.glyph, left + 34, y, 68, muted)
            const dx = row.glyph ? 90 : 0
            a.label(row.label, left + dx, y, 29, 650, 'left', ink, nameWidth - dx - 28)
          }
          for (const [index, side] of columns.entries()) {
            const x = left + nameWidth + index * pitch + 30,
              edge = x + pitch - 30,
              barWidth = edge - x - 140,
              color = a.accent[side]
            a.bar(x, top - 12, 9, 24, color)
            a.label(a.names[side], x + 22, top, 29, 780, 'left', color, edge - x - 22)
            for (const [j, row] of rows.entries()) {
              const { cost, count, share } = data[side] ? row.cell(data[side]) : {}
              const y = center(j)
              if (cost != null) {
                a.bar(x, y - 9, barWidth, 18, '#20314110')
                if (cost > 0) a.bar(x, y - 9, (barWidth * cost) / max, 18, color)
              }
              const text = share ?? (count?.units == null ? '—' : `${amount(count)} ${msg.lossesUnits}`)
              a.label(text, edge, y, 29, 710, 'right', share ? color : ink, 128)
            }
          }
          top += sectionHeight(rows.length)
        }
        for (const [j, note] of notes.entries())
          a.label(note, leftEdge, top - 28 + j * 34, 22, 540, 'left', muted, right - leftEdge)
      },
    }
  })
}
