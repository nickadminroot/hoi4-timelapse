import { dateLabel, fmt, lerp, type Replay } from '../src/data'
import { advantage, supplyText } from '../src/frontDisplay'
import { tr } from './pageArt'
import { msg } from '../src/i18n'
import { signs, type Sign } from '../src/symbols'
import { face, sans } from './sidebar'
import {
  chartKey,
  lossRows,
  damage,
  forces,
  mapWidth,
  mapHeight,
  finish,
  type FrontPage,
  type Reading,
} from './frontHistory'
import { smooth } from './scene'

export type FrontFrame = {
  contacts?: import('./frontContacts').Contacts
  page: FrontPage
  map: HTMLCanvasElement
  title: string
  sides: { name: string; color: string; flags: { image: HTMLImageElement; first: number }[] }[]
}
const ink = '#162630',
  muted = '#4d6068',
  hair = '#2d435539',
  paper = '#f5f5ed'
const margin = 76,
  mapRight = margin + mapWidth,
  left = 814,
  right = 1920 - margin,
  middle = (left + right) / 2
const text = msg.finale
const lossIcons: Record<string, Sign> = { people: 'soldier', ground: 'crate', air: 'plane' }
export const rows: Record<string, [Sign, string]> = {
  soldiers: ['soldier', msg.manpower],
  issued_ic: ['crate', msg.equipmentIc],
  field_artillery: ['gun', msg.companiesGuns],
  tanks: ['tank', msg.lossesArmour],
  planes: ['plane', msg.aircraft],
  org_damage: ['battle', text.toOrg],
  str_damage: ['shield', text.toStrength],
}
for (const { key, title, cost } of lossRows)
  rows[key] = [lossIcons[key], cost ? title + ' · ' + msg.lossesUnits : title]
export const byCost = tr('по IC', 'by IC')
export const equipmentNote = tr(
  'Техника и её потери в IC. Орудия, бронетехника и самолёты в штуках. Сравнение по IC.',
  'Equipment and its losses in IC. Guns, armoured vehicles and aircraft in units. Comparisons by IC.',
)
export function amount({ value, sign }: Reading, digits = 0) {
  if (value == null) return '—'
  if (value > 0 && value < 0.00001) return '—'
  const places = value > 0 && value < 1 ? Math.max(2, -Math.floor(Math.log10(value))) : digits
  return fmt(sign === '≥' ? Math.floor(value * 10 ** places) / 10 ** places : value, places)
}

// Some aircraft and ground losses are allocated across several fronts.
// Round the final value once, after combining all intervals.
export function lossTotal(row: Reading) {
  return amount(row)
}

// Both values always refer to the column's own side. The longer bar favours
// the stronger army, higher inflicted damage or lower weekly losses.
function fraction(key: string, [a, b]: Reading[]) {
  if (a.sign === '≥' || b.sign === '≥' || (!a.value && !b.value)) return null
  return advantage(key, a.value, b.value)
}

export function drawFrontPage(c: CanvasRenderingContext2D, repo: Replay, frame: FrontFrame) {
  const { page, map, title, sides } = frame
  const { row, progress, hour, values } = page
  const first = row.hours[0],
    last = row.hours.at(-1)!
  const line = (x: number, y: number, a: number, b: number, color = hair, width = 1) => {
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(a, b)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  const bar = (x: number, y: number, w: number, h: number, color: string) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const label = (
    str: string,
    x: number,
    y: number,
    size: number,
    weight: number,
    color = ink,
    align: CanvasTextAlign = 'center',
    max = 800,
    font = sans,
  ) => {
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.font = `${weight} ${size}px ${font}`
    c.fillText(str, x, y, max)
  }
  const icon = (key: Sign, x: number, y: number, size: number, color = muted) => {
    c.save()
    c.translate(x, y)
    c.scale(size / 24, size / 24)
    c.translate(-12, -10)
    c.fillStyle = color
    c.fill(new Path2D(signs[key]), 'evenodd')
    c.restore()
  }
  const caption = (key: string, x: number, y: number, size: number) => {
    const [glyph, name] = rows[key]
    c.font = `660 ${size}px ${sans}`
    const width = Math.min(6.7 * size, c.measureText(name).width)
    icon(glyph, x - width / 2 - 6, y, size + 1)
    label(name, x + size * 0.5 + 6, y, size, 660, ink, 'center', width)
  }
  // All plots share the same game clock. Compare magnitudes on a fixed
  // scale for the two sides, including the two weekly profiles further apart.
  const trend = (metric: string, x: number, top: number, w: number, h: number, side?: number) => {
    const bottom = top + h,
      cursor = x + w * progress
    const max = Math.max(1, row.maxima[metric])
    const weekly = side != null
    const cumulative = lossRows.some(({ plot }) => plot.total === metric)
    if (!weekly) {
      for (let i = 0; i <= 4; i++) line(x + (w * i) / 4, top, x + (w * i) / 4, bottom, '#26384920')
      line(x, top, x + w, top, '#26384920')
      if (cumulative) line(x, top + h / 2, x + w, top + h / 2, '#26384920')
    }
    line(x, bottom, x + w, bottom, '#26384958', 1.5)
    if (last !== first) line(cursor, top - 2, cursor, bottom + 3, '#31495a70', 1.5)
    c.save()
    c.lineJoin = 'round'
    c.lineCap = 'round'
    for (const [j, { color }] of sides.entries()) {
      if (weekly && side !== j) continue
      const path = new Path2D(),
        fill = new Path2D()
      let down = false,
        end = x,
        y = 0
      const close = () => {
        if (!down) return
        fill.lineTo(end, bottom)
        fill.closePath()
        down = false
      }
      const add = (pos: number, pair: Reading[]) => {
        const value = pair[j].value
        if (value == null) {
          close()
          return
        }
        y = bottom - (value / max) * h
        if (!down) {
          path.moveTo(pos, y)
          fill.moveTo(pos, bottom)
        } else path.lineTo(pos, y)
        fill.lineTo(pos, y)
        down = true
        end = pos
      }
      for (let n = 0; n <= page.i && last !== first; n++) {
        if (n && (row.samples[n].gap || row.samples[n].period !== row.samples[n - 1].period)) close()
        add(x + (w * (row.hours[n] - first)) / (last - first), row.samples[n].values[metric])
      }
      add(cursor, values[metric])
      const dot = down
      close()
      const wash = c.createLinearGradient(0, top, 0, bottom)
      wash.addColorStop(0, color + (weekly ? '98' : '41'))
      wash.addColorStop(1, color + (weekly ? '37' : '09'))
      c.fillStyle = wash
      c.fill(fill)
      c.strokeStyle = color
      c.lineWidth = weekly ? 2.5 : cumulative ? 4.5 : 3.5
      c.stroke(path)
      if (dot) {
        c.save()
        c.translate(cursor, y)
        if (j) c.rotate(Math.PI / 4)
        const r = weekly ? 4 : 7
        bar(-r, -r, r * 2, r * 2, paper)
        bar(1.5 - r, 1.5 - r, r * 2 - 3, r * 2 - 3, color)
        c.restore()
      }
    }
    c.restore()
  }
  c.save()
  c.globalAlpha *= page.fade
  c.translate(0, 10 * (1 - page.fade))
  const date = (h: number) => dateLabel(repo.date(h), 'numbers')
  const final = row.first === row.last ? 1 : smooth((page.elapsed - finish) / 0.4)
  {
    label(title, margin, frame.contacts ? 29 : 65, frame.contacts ? 40 : 51, 810, ink, 'left', mapWidth, face)
    if (frame.contacts) {
      const { line, rings, cutOff, overruns, losses } = frame.contacts
      // Keep the paired counts and the incident totals in disjoint columns.
      // The longer overrun label fits below the contact count.
      const y = 65,
        bottom = 93,
        column = 285,
        room = mapWidth - column - 24
      if (line) {
        label(tr('На линии, див.', 'In contact, div.'), margin, y, 22, 620, muted, 'left', 151)
        label(fmt(line[0]), margin + 209, y, 24, 750, sides[0].color, 'right', 52)
        label('∶', margin + 221, y, 21, 650, muted)
        label(fmt(line[1]), margin + 233, y, 24, 750, sides[1].color, 'left', 52)
      } else
        label(tr('Нет сухопутного контакта', 'No ground contact'), margin, y, 22, 620, muted, 'left', column)
      const totals = tr(`Котлы ${rings}  ·  Отсечения ${cutOff}`, `Pockets ${rings}  ·  Cut-offs ${cutOff}`)
      label(totals, mapRight, y, 22, 650, ink, 'right', room)
      label(`${msg.overruns} ${overruns}`, margin, bottom, 22, 620, muted, 'left', column)
      if (losses) {
        const journal = tr(`По журналу ${losses} див.`, `Journal ${losses} div.`)
        label(journal, mapRight, bottom, 22, 650, ink, 'right', room)
      }
    }
    c.drawImage(map, margin, 113, mapWidth, mapHeight)
    label(date(hour), margin, 536, 32, 740, ink, 'left')
    if (page.battles != null) {
      icon('battle', mapRight - 163, 536, 29)
      label(msg.battles, mapRight - 139, 536, 25, 620, muted, 'left', 62)
      label(fmt(page.battles), mapRight, 536, 30, 740, ink, 'right', 80)
    }
    if (final && !row.cut) {
      c.save()
      c.globalAlpha *= final
      label(row.active ? text.ongoing : text.closed, (mapRight + margin) / 2, 536, 26, 650, muted)
      c.restore()
    }
  }
  // Keep the flags on the inner edge of the name to leave both value
  // columns stationary when a new contributor joins the line.
  for (const [j, { name, color, flags }] of sides.entries()) {
    const x = j ? right : left,
      dir = j ? -1 : 1
    const room = 344 - flags.length * 51
    label(name, x, 67, 37, 770, color, j ? 'right' : 'left', room, face)
    const width = Math.min(room, c.measureText(name).width)
    for (const [n, { image, first: entry }] of flags.entries()) {
      c.save()
      c.globalAlpha *= entry <= first ? 1 : smooth((hour - entry) / Math.max(1, 0.035 * (last - first)))
      const fx = x + dir * (width + 41 + 51 * n) - 22
      c.drawImage(image, fx, 52, 44, 29)
      c.strokeStyle = '#17263550'
      c.lineWidth = 1
      c.strokeRect(fx, 52, 44, 29)
      c.restore()
    }
  }
  label(
    row.area ? tr('Силы на ТВД', 'Theatre forces') : text.strength,
    middle,
    67,
    31,
    750,
    ink,
    'center',
    285,
    face,
  )
  line(left, 100, right, 100)
  caption('soldiers', middle, 133, 28)
  const men = values.soldiers,
    share = fraction('soldiers', men)
  for (let j = 0; j < 2; j++) {
    const x = j ? right : left,
      align = j ? 'right' : 'left'
    // Compare whole formations on the same save as the map's contact count.
    const total = row.samples[page.i].values.divisions?.[j].value
    if (total != null && frame.contacts)
      label(
        fmt(total) + tr(' див.', ' div.'),
        middle + (j ? 178 : -178),
        133,
        23,
        680,
        sides[j].color,
        'center',
        95,
      )
    label(amount(men[j]), x, 147, 54, 790, sides[j].color, align, 272)
    label(
      share == null ? '—' : fmt(100 * (j ? 1 - share : share), 1) + '%',
      x,
      202,
      34,
      710,
      sides[j].color,
      align,
    )
    // A front often closes after one army has already withdrawn. Show
    // its earlier high-water mark only once the clock has reached the end.
    if (final && row.first !== row.last && row.peakMen[j] > 0) {
      c.save()
      c.globalAlpha *= final
      label(
        `${text.peak} ${fmt(row.peakMen[j])}`,
        j ? middle + 239 : middle - 239,
        204,
        24,
        580,
        muted,
        j ? 'left' : 'right',
        155,
      )
      c.restore()
    }
  }
  trend('soldiers', middle - 211, 163, 422, 62)
  const split = (x: number, y: number, w: number, h: number, q: number | null) => {
    if (q == null) {
      bar(x, y, w, h, '#2d435514')
      return
    }
    if (q) bar(x, y, w * q, h, sides[0].color)
    if (q < 1) bar(x + w * q, y, w * (1 - q), h, sides[1].color)
    if (q && q < 1) bar(x + w * q - 1.5, y, 3, h, paper)
  }
  split(left, 244, right - left, 11, share)
  function compare(key: string, y: number, x = left, end = right) {
    const pair = values[chartKey(key)],
      small = x === margin,
      q = fraction(key, pair),
      mid = (x + end) / 2
    const gap = small ? 108 : 126,
      span = small ? 107 : 207
    caption(key, mid, y, small ? 23 : 27)
    for (const j of [0, 1]) {
      const color = sides[j].color,
        dir = j ? 1 : -1,
        edge = mid + dir * gap
      const part = q == null ? 0 : (j ? 1 - q : q) / Math.max(q, 1 - q)
      bar(edge, y - 13, dir * span, 26, '#374b5816')
      if (part) bar(edge, y - 13, dir * span * part, 26, color)
      const ratio = pair[0].value && pair[1].value ? pair[j].value! / pair[1 - j].value! : 1
      if (part === 1 && ratio >= 1.005)
        label(
          '×' + fmt(ratio, ratio < 10 ? 2 : 1),
          edge + (dir * span) / 2,
          y + 1,
          22,
          720,
          paper,
          'center',
          span - 8,
        )
      label(
        amount(values[key][j], small ? 1 : 0),
        j ? end : x,
        y + 1,
        small ? 28 : 32,
        730,
        color,
        j ? 'right' : 'left',
        small ? 110 : 164,
      )
    }
  }
  forces.slice(1).forEach((key, i) => compare(key, 282 + 43 * i))
  // A stop freezes the same cross-section of divisions as the final point.
  const supply = values.supply_ratio.map((v) => v.value)
  const ySupply = 473
  line(left, 438, right, 438)
  for (const [j, value] of supply.entries()) {
    const x = j ? middle + 144 : left + 163
    const w = 208,
      h = 46
    label(
      supplyText(value).replace(/^≥/, ''),
      j ? right : left,
      ySupply,
      32,
      730,
      sides[j].color,
      j ? 'right' : 'left',
      150,
    )
    line(x, ySupply - h / 2, x + w, ySupply - h / 2, '#26384938')
    trend('supply_ratio', x, ySupply - h / 2, w, h, j)
  }
  label(msg.supply, middle, ySupply - 11, 27, 705, ink, 'center', 245)
  label(text.supplyCurrent, middle, ySupply + 15, 22, 585, muted, 'center', 248)
  const heading = (str: string, x: number, end: number, y: number) => {
    const mid = (x + end) / 2
    label(str, mid, y, 29, 760, ink, 'center', end - x - 62, face)
    const gap = Math.min((end - x - 62) / 2, c.measureText(str).width / 2) + 25
    line(x, y, mid - gap, y)
    line(mid + gap, y, end, y)
  }
  heading(text.inflictedDamage, margin, mapRight, 592)
  damage.forEach((key, i) => compare(key, 645 + 53 * i, margin, mapRight))
  heading(text.recentLosses, left, right, 536)
  lossRows.forEach(({ key, week, plot }, i) => {
    const y = 591 + 54 * i,
      pair = values[plot.week]
    for (const j of [0, 1]) {
      label(
        lossTotal(values[week][j]),
        j ? right : left,
        y + 1,
        32,
        730,
        sides[j].color,
        j ? 'right' : 'left',
        150,
      )
      trend(plot.week, j ? middle + 144 : left + 163, y - 19, 208, 35, j)
    }
    caption(key, middle, y - 7, 26)
    split(middle - 111, y + 12, 222, 8, fraction(plot.week, pair))
  })
  heading(row.samples[0].period ? text.periodLosses : text.frontLosses, margin, right, 765)
  const width = 540
  for (const [i, { key, total, plot, priced }] of lossRows.entries()) {
    const x = lerp(margin, right - width, i / 2)
    const pair = values[plot.total]
    caption(key, x + width / 2, 819, 27)
    for (const j of [0, 1]) {
      const value = lossTotal(values[total][j])
      label(value, j ? x + width : x, 819, 35, 770, sides[j].color, j ? 'right' : 'left', 166)
    }
    trend(plot.total, x, 859, width, 128)
    const [a, b] = pair.map((v) => v.value)
    if (a && b && Math.min(a, b) >= 0.005 && !pair.some((v) => v.sign === '≥')) {
      const centre = x + width / 2
      label('∶', centre, 1018, 26, 650, muted)
      for (const j of [0, 1]) {
        const ratio = (j ? b : a) / Math.min(a, b)
        label(
          fmt(ratio, ratio < 10 ? 2 : 1),
          centre + (j ? 13 : -13),
          1019,
          29,
          740,
          sides[j].color,
          j ? 'left' : 'right',
          90,
        )
        if (priced && j === 1)
          label(
            byCost,
            centre + 23 + Math.min(90, c.measureText(fmt(ratio, ratio < 10 ? 2 : 1)).width),
            1019,
            20,
            580,
            muted,
            'left',
            53,
          )
      }
    }
    if (first !== last) {
      label(date(first), x, 1018, 22, 550, muted, 'left')
      label(date(last), x + width, 1018, 22, 550, muted, 'right')
    }
  }
  label(equipmentNote, 960, 1057, 19, 520, muted, 'center', 1750)
  c.restore()
}
