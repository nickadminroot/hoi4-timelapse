// All motion is a function of chapter time. Seeking a proof frame and encoding
// the same frame in sequence must produce the same page, including the grain.
import {
  PageArt,
  type Section,
  ink,
  muted,
  hair,
  lossAxis,
  lossGap,
  mix,
  enter,
  ease,
  repoName,
  tr,
} from './pageArt'
import { barLabel } from './barNumber'
import { contributions, type ContributionItem as Item, type Spread, type Trends } from './contributions'
import { drawContribution, yearTick } from './contributionPage'
import { countryCount, quantityText, rowQuantities, subtypeQuantities } from './quantities'
import { contrast } from './sectorLabel'
import { annualBalance, annualGeometry, balanceText, reading, signed, type Annual } from './annualBalance'
import { annualGuide, bandHeight, bandLabel, callout, type Component, type LabelBox } from './bandLabels'
import { panels, type Sheet } from './sheets'
import { designSheets, designSection } from './designPage'
import { campSheets } from './campPage'
import { campYearSheets } from './campYears'
import { campIndustrySheets } from './industryPage'
import { campResourceSheets } from './resourcePage'
import { campEconomySheets, economySection } from './economyPage'
import { campNavalSheets, navalSection, shipyards } from './navalPage'
import { camps } from '../src/camps'
import { fmt, type Dict, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import { comparisons, productionCharts, H, W, type Plan } from './scene'
import { face, sans } from './sidebar'
import { frontHistories, historyAt, secondsPerFront, type History } from './frontHistory'
import { honoursPages, drawHonours, type HonourPage } from './honours'
import { drawFrontPage, type FrontFrame } from './frontPage'
import {
  equipmentName,
  families,
  isDetailed,
  type Column,
  type Comparison,
  fronts,
  groups,
  grouped,
  outputYears,
  rank,
  register,
  subtypes,
  subtypeName,
  type Pair,
  type Side,
  type Slice,
  type Totals,
} from './finaleData'
export type { Totals } from './finaleData'

const text = msg.finale
const margin = 108,
  right = W - margin
const pieces = tr('шт.', 'units')
const pigments = [
  '#397671',
  '#b77547',
  '#566a90',
  '#9c5454',
  '#ae964c',
  '#576364',
  '#829e99',
  '#674e6b',
  '#748448',
  '#508ca3',
  '#a46c7e',
  '#735940',
  '#8790ae',
  '#506a74',
  '#65754e',
  '#b69876',
]
const subtypeColor = (base: string, i: number) =>
  i ? pigments[(i - 1 + (base === '#327e80' ? 1 : 0)) % pigments.length] : base
type Page = { time: number; spread: Spread; trend?: Trends }
const titles = {
  production: msg.movieProduction,
  aircraftProduction: tr('Выпуск самолётов', 'Aircraft built'),
  tankProduction: tr('Выпуск танков', 'Tanks built'),
  equipmentProduction: tr('Прочее снаряжение', 'Other equipment built'),
  navalProduction: tr('Корабли и конвои', 'Ships and convoys'),
  navalLoss: tr('Потери кораблей', 'Ships lost'),
  casualties: msg.dashboardCasualties,
  equipment: tr('Потери снаряжения', 'Equipment lost'),
  aircraft: msg.aircraftLost,
}
// Every family has a fixed tint, even when an earlier band has zero mass.
// Never replace a camp's hue with a category colour during the transition.
const tint: Dict<number> = {
  capitalShip: 0,
  cruiser: 0.2,
  escort: 0.37,
  submarine: 0.52,
  convoy: 0.67,
  general: 0,
  air: 0.36,
  tanks: 0.68,
  infantry: 0,
  guns: 0.19,
  support: 0.36,
  armor: 0.52,
  transport: 0.66,
  other: 0.8,
  fighter: 0,
  cas: 0.36,
  bomber: 0.66,
  misc_air: 0.8,
  rest: 0.79,
}
const keyNames: Dict<string> = {
  ...equipmentName,
  ...groups,
  capitalShip: tr('Крупные корабли', 'Capital ships'),
  cruiser: tr('Крейсеры', 'Cruisers'),
  escort: tr('Эсминцы', 'Destroyers'),
  submarine: tr('Подлодки', 'Submarines'),
  convoy: tr('Конвои', 'Convoys'),
  infantry: msg.lossesInfantryWeapons,
  guns: msg.companiesGuns,
  support: msg.supportEquipment,
  armor: msg.lossesArmour,
  transport: msg.transport,
  other: msg.other,
  fighter: msg.lossesFighters,
  cas: msg.closeAirSupport,
  bomber: msg.bombers,
  misc_air: tr('Другие роли', 'Other roles'),
  rest: text.otherCountries,
}

function activeSides(repo: Replay, { from, to }: Plan['scene']) {
  const plan = repo.plan
  if (!plan?.groups) return
  const active = new Set<string>()
  for (const tag of plan.actors)
    for (const [a, b, side] of plan.spans[tag] ?? []) if (a <= to && b >= from) active.add(side)
  return plan.groups
    .map((g) => g.code)
    .filter((code): code is Side => active.has(code) && code.startsWith('F:'))
}

function background(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d')!,
    data = c.createImageData(w, h)
  let seed = 302
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0
      const edge = ((x - w * 0.5) / w) ** 2 + ((y - h * 0.5) / h) ** 2
      const n =
        (seed / 0x80000000) * 5.5 - edge * 24 + 1.3 * Math.sin(((x * W) / w) * 0.013 + ((y * H) / h) * 0.006)
      data.data[i++] = 246 + n
      data.data[i++] = 246 + n
      data.data[i++] = 239 + n
      data.data[i++] = 255
    }
  c.putImageData(data, 0, 0)
  return canvas
}
export class Finale extends PageArt {
  private section?: Section
  private campPages?: Sheet[]
  private readonly multiSides?: Side[]
  private readonly paper?: HTMLCanvasElement
  private pages: Page[] = []
  private members: ReturnType<typeof register> = []
  private histories: History[] = []
  private honours: HonourPage[] = []
  private get duration() {
    if (this.section) return this.section.seconds
    if (this.honours.length) return this.honours.length * 10
    if (this.histories.length) return secondsPerFront * this.histories.length
    return this.focus
      ? 56 + (this.stats.naval ? 10 : 0) + Math.ceil(this.members.length / 22) * 7
      : this.annualCharts.length * 14 + (this.frontRows.length ? 9 : 0)
  }
  private readonly countries = new Map<string, string>()
  private index = 0
  private focus?: Side
  private readonly ticks: string[]
  private frontRows: Pair[] = []
  private annualCharts: Annual[] = []
  private readonly annualSides: readonly Side[]
  constructor(
    c: CanvasRenderingContext2D,
    repo: Replay,
    private plan: Plan,
    stats: Totals,
    images: Map<string, HTMLImageElement>,
    private map: ImageBitmap | undefined,
    paint: (code: string) => string,
  ) {
    super(c, repo, stats, images, plan.scene, paint)
    const { scene } = plan
    if (map) this.paper = background(c.canvas.width, c.canvas.height)
    // The branch plan omits camps that only fight in another run. The full
    // statistics still contain them, so use the chapter order on every sheet.
    else if (plan.finale?.some((part) => !part.side && part.compare === 'camps'))
      this.multiSides = plan.finale.flatMap((part) => (part.side ? [part.side] : []))
    // Comparisons in a movie use the participating alliances in the same
    // order as the report. A multi-camp movie has no F:A or F:B records.
    this.annualSides = this.multiSides ?? activeSides(repo, scene) ?? camps
    const { frames } = repo.meta
    this.ticks = outputYears(stats, frames[scene.from - 1].date, frames[scene.to - 1].date)
  }
  chapter(index: number) {
    const part = this.plan.finale![index],
      side = part.side
    this.index = index
    this.focus = side
    this.pages = []
    this.frontRows = []
    this.annualCharts = []
    this.histories = []
    this.honours = []
    this.section = undefined
    this.campPages = undefined
    if (!side) {
      const metric = part.compare
      if (this.multiSides) {
        const sides = this.multiSides,
          title = part.title
        if (metric === 'camps') this.campPages = campSheets(this, sides, title, this.plan.scene)
        else if (!metric) this.campPages = campYearSheets(this, sides, title, this.plan.scene)
        else if (metric === 'naval') this.campPages = campNavalSheets(this, sides, title)
        else if (metric === 'industry') this.campPages = campIndustrySheets(this, sides, title)
        else if (metric === 'construction' || metric === 'resources' || metric === 'fuel') {
          this.campPages = campEconomySheets(this, sides, metric, title)
          if (metric === 'resources') this.campPages.push(...campResourceSheets(this, sides))
        }
        if (this.campPages) return
      }
      if (metric === 'camps') {
        let time = 0
        const sheets = campSheets(this, [...this.annualSides], part.title, this.plan.scene, () => time)
        this.section = {
          seconds: 11 * sheets.length,
          draw: (t) => {
            const sheet = sheets[Math.floor(t / 11)]
            time = t % 11
            this.layer(
              enter(time, 0, 0.44) * enter(11 - time, 0, 0.44),
              0,
              (H - sheet.height) / 2,
              sheet.draw,
            )
          },
        }
        return
      }
      if (metric === 'industry' || metric === 'construction' || metric === 'fuel' || metric === 'resources') {
        this.section = economySection(this, metric, this.annualSides)
        return
      }
      if (metric === 'designs') {
        if (this.map) this.section = designSection(this, part.series, this.plan.quick)
        return
      }
      if (metric === 'naval') {
        this.section = navalSection(this, this.annualSides)
        return
      }
      if (metric === 'honours') {
        const h = this.stats.honours
        if (!h) throw Error('Missing combat statistics')
        this.honours = honoursPages(
          h,
          this.stats.years,
          (tag) => {
            const info = h.flags[tag] ?? ['', '', '']
            return {
              name: repoName(this.repo, tag, info[1]),
              image: this.images.get(this.repo.nationalFlag(tag, ...info) ?? ''),
            }
          },
          this.map ? 10 : 14,
        )
        return
      }
      if (metric === 'frontHistory') {
        this.histories = frontHistories(
          this.repo,
          this.plan.scene,
          part.fronts,
          this.stats.frontStock,
          this.stats.playerFronts ?? this.plan.playerFronts,
          this.stats.playerFronts != null,
          this.stats.frontDamage,
          this.stats.frontCounts,
        )
        if (!this.histories.length && this.map) throw Error('No major fronts in the selected scene')
        return
      }
      if (metric == null || metric === 'fronts')
        this.frontRows = fronts(this.repo, this.plan.scene, part.fronts ?? [], this.plan.playerFronts)
      if (
        part.category != null &&
        (metric !== 'production' || !Object.hasOwn(productionCharts, part.category))
      )
        throw Error('Expected production category all, air, tanks or general')
      const requested: Annual['metric'][] =
        metric === 'production'
          ? part.category
            ? [productionCharts[part.category]]
            : Object.values(productionCharts)
          : // Compatibility with individual sections in older director plans.
            metric === 'equipment'
            ? ['tankProduction', 'equipmentProduction']
            : metric === 'aircraft'
              ? ['aircraftProduction']
              : metric === 'navalLoss'
                ? ['navalProduction']
                : metric == null
                  ? [...comparisons]
                  : comparisons.filter((k) => metric === k)
      this.annualCharts = requested.map((key) =>
        annualBalance(this.repo, this.plan.scene, this.stats, key, this.annualSides),
      )
      if (!this.duration) throw Error('Missing or invalid comparison: ' + metric)
      return
    }
    const data = this.stats.sides[side],
      colors = new Map<string, string>()
    this.members = register(data)
    const labels = this.members.map(({ id }) => repoName(this.repo, id, data.flags[id]?.[1]))
    this.members.forEach(({ id }, i) => {
      const name = labels[i]
      this.countries.set(id, labels.indexOf(name) === labels.lastIndexOf(name) ? name : `${name} · ${id}`)
    })
    const country = (row: Slice): Item => {
      const k = row.key
      if (k === 'rest') return { ...row, name: text.otherCountries, color: '#acb5b6' }
      if (!colors.has(k))
        colors.set(k, colors.size === 0 ? this.accent[side] : pigments[(colors.size - 1) % pigments.length])
      return {
        ...row,
        name: this.countries.get(k)!,
        color: colors.get(k)!,
        image: this.flag(k, side),
      }
    }
    const add = (time: number, spread: Spread) => this.pages.push({ time, spread })
    const output = rank(grouped(data.output, data.visible), 14).map(country)
    add(0, {
      rows: output,
      unit: 'IC',
      kind: 'countries',
      title: text.byCountry,
    })
    add(7.6, { rows: output, unit: 'IC', kind: 'years', title: text.byYear })
    const groupColor: Dict<string> = {
      general: this.accent[side],
      air: '#327e80',
      tanks: '#b26c43',
    }
    const unit = pieces,
      units = data.units,
      families = rank(data.equipment),
      quantities = rowQuantities(families, data.equipment, units, 'equipment'),
      equipment = families.map((row, i) => ({
        ...row,
        units: quantities[i],
        name: groups[row.key],
        color: groupColor[row.key],
      }))
    add(15, { rows: equipment, unit, kind: 'groups', title: text.byType })
    let at = 20
    const weight = (item: Item) => 3.25 + 0.42 * subtypes(item).length
    const duration = equipment.reduce((s, item) => s + weight(item), 0)
    for (const group of equipment) {
      const split = subtypes(group, data.producers[group.key]),
        counts = subtypeQuantities(split, group, units, subtypeName),
        rows = split.map((row, i) => ({
          ...row,
          units: counts[i],
          color: subtypeColor(group.color, i),
          name: equipmentName[row.key] ?? msg.other,
        }))
      add(at, { group, rows, unit, kind: 'detail', title: group.name })
      at += (17 * weight(group)) / duration
    }
    add(37, {
      rows: rank(grouped(data.inflicted, data.visible), 14).map(country),
      unit: msg.metricsTroops,
      kind: 'inflicted',
      title: text.inflicted,
    })
    add(46.5, {
      rows: rank(grouped(data.lost, data.visible), 14).map(country),
      unit: msg.metricsTroops,
      kind: 'lost',
      title: text.lost,
    })
  }
  private page(time: number, tone: string) {
    const c = this.c
    c.drawImage(this.paper!, 0, 0, W, H)
    const wash = c.createLinearGradient(-120, 160, 1740, 1060)
    wash.addColorStop(0, tone + '29')
    wash.addColorStop(0.45, tone + '04')
    wash.addColorStop(1, tone + '11')
    c.fillStyle = wash
    c.fillRect(0, 0, W, H)
    // Fine engraving in the margins. Keep the data area quiet.
    const phase = Math.sin(time * 0.21) * 23
    for (let j = 0; j < 2; j++) {
      c.save()
      if (j) {
        c.translate(W, H)
        c.rotate(Math.PI)
      }
      c.lineWidth = 1
      c.strokeStyle = tone + '17'
      for (let i = 0; i < 19; i++) {
        c.beginPath()
        c.moveTo(-30, 625 + phase - i * 16)
        c.bezierCurveTo(139 - i * 7, 434 - i * 13, -129 + i * 4, 117 + i * 3, 342 + phase - i * 13, -25)
        c.stroke()
      }
      c.restore()
    }
  }
  private heading(t: number, side: Side) {
    const main = this.accent[side],
      w = ease(t / 1.35)
    this.layer(enter(t, 0, 0.55), 0, 14 * (1 - w), () => {
      this.bar(margin, 78, 65 * w, 9, main)
      this.label(
        this.names[side].toUpperCase(),
        margin + 86,
        83,
        30,
        800,
        'left',
        main,
        W - 2 * margin - 86,
        face,
        3.2,
      )
    })
  }
  private title(title: string, p: number) {
    this.layer(p, 0, 29 * (1 - p), () =>
      this.label(
        title,
        margin,
        this.focus ? 170 : 144,
        60,
        800,
        'left',
        ink,
        this.focus ? 1380 : W - 2 * margin,
        face,
        -1.55,
      ),
    )
  }
  private contribution(page: Page, progress: number) {
    const side = this.focus!,
      data = this.stats.sides[side]
    if (!page.trend) {
      const { from, to } = this.plan.scene
      if (!data.deliveries || !data.battles) throw Error('Missing dated statistics for ' + side)
      page.trend = contributions(
        { deliveries: data.deliveries, battles: data.battles },
        this.repo.meta.frames.slice(from - 1, to).map((f) => f.hours),
        page.spread,
      )
    }
    drawContribution(this, side, page.spread, page.trend, progress, this.ticks)
  }
  private report(t: number) {
    if (t >= 56) {
      const elapsed = t - 56
      if (this.stats.naval && elapsed < 10) {
        const q = enter(elapsed, 0, 0.6) * enter(10 - elapsed, 0, 0.55)
        this.layer(q, 0, 14 * (1 - q), () => shipyards(this, this.focus!, elapsed))
      } else this.roll(elapsed - (this.stats.naval ? 10 : 0))
      return
    }
    for (const [i, page] of this.pages.entries()) {
      const end = this.pages[i + 1]?.time ?? 56,
        elapsed = t - page.time
      if (elapsed < 0 || t >= end) continue
      const show = enter(elapsed, 0, 0.35) * enter(end - t, 0, 0.38)
      // Constant speed in game hours; leave the full distribution on screen
      // long enough to read. No animation state is carried across seeks.
      const progress = Math.max(0, Math.min(1, (elapsed - 0.2) / (end - page.time - 1.36)))
      this.title(page.spread.title, show)
      this.layer(show, 0, 0, () => this.contribution(page, progress))
    }
  }
  // All players have a row, even when the chart has no room for a flag.
  // Split at a fixed row count so small nations are as legible as large ones.
  private roll(t: number) {
    const from = Math.floor(t / 7) * 22,
      elapsed = t % 7,
      last = from + 22 >= this.members.length,
      alpha = enter(elapsed, 0, 0.53) * (last ? 1 : enter(7 - elapsed, 0, 0.46)),
      rows = this.members.slice(from, from + 22),
      height = 59,
      color = this.accent[this.focus!]
    this.title(text.allCountries, alpha)
    this.layer(alpha, 0, 0, () => {
      const split = rows.length > 1 ? Math.ceil(rows.length / 2) : 1
      if (rows.length > 1) this.line(W / 2, 255, W / 2, 962)
      for (let j = 0; j < Math.min(rows.length, 2); j++) {
        const x = margin + j * 886
        this.small(tr('Выпуск, шт.', 'Units built'), x + 466, 269, 'right', muted, 148)
        this.small(text.columns, x + 649, 269, 'right', muted, 155)
        this.small(text.own, x + 818, 269, 'right', muted, 146)
        this.line(x, 302, x + 818, 302)
      }
      for (const [i, row] of rows.entries()) {
        const x = margin + (i < split ? 0 : 886),
          y = 348 + (i % split) * height,
          show = enter(elapsed, 0.057 * (i % split) + (i < split ? 0 : 0.23), 0.52)
        this.layer(show, 0, 12 * (1 - show), () => {
          const image = this.flag(row.id, this.focus!)
          if (image) this.flagMark(image, x, y, 44)
          this.label(this.countries.get(row.id)!, x + 61, y, 28, 640, 'left', ink, 181)
          const max = Math.max(...Object.values(row.years), 1),
            w = 68 / this.stats.years.length
          for (const [h, year] of this.stats.years.entries()) {
            const v = (row.years[year] ?? 0) / max
            this.bar(x + 256 + h * w, y + 15, w * 0.76, -32 * v * show, color)
          }
          const units = this.stats.sides[this.focus!].units,
            output = countryCount(row.years, units, row.id)
          for (const [j, value] of [
            quantityText(output),
            ...[row.inflicted, row.lost].map((n) => (n ? fmt(n) : '—')),
          ].entries())
            this.label(
              value,
              x + [466, 649, 818][j],
              y,
              29,
              j === 0 ? 720 : 550,
              'right',
              j === 0 ? ink : muted,
              j === 0 ? 132 : 153,
            )
        })
      }
    })
  }
  private shade(side: Side, amount: number) {
    return mix(this.accent[side], '#f3f5ef', amount)
  }
  private keyTone(chart: Annual, key: string) {
    if (!isDetailed(chart.metric)) return tint[key]
    const keys = this.legendKeys(chart)
    return (0.8 * keys.indexOf(key)) / Math.max(1, keys.length - 1)
  }
  private legendKeys(chart: Annual) {
    return families(chart.metric).filter((k) =>
      [...chart.columns, ...(chart.losses?.columns ?? [])].some((pair) =>
        pair.some((row) => row.bands.some((b) => b.key === k)),
      ),
    )
  }
  private colorKey(chart: Annual, t: number) {
    const sides = this.annualSides,
      keys = this.legendKeys(chart),
      c = this.c,
      size = keys.length > 4 ? 25 : 28,
      chip = chart.metric === 'casualties' ? 30 : keys.length > 4 ? 48 : 61
    c.font = `610 ${size}px ${sans}`
    c.letterSpacing = '0px'
    const name = (key: string) =>
      isDetailed(chart.metric) ? (equipmentName[key] ?? keyNames[key]) : keyNames[key]
    const widths = keys.map((key) => c.measureText(name(key)).width + chip + 35)
    const space = isDetailed(chart.metric) ? 985 : 1030
    const rowCount = widths.reduce((a, b) => a + b, 0) > space * 1.1 ? 2 : 1
    const rowLength = Math.ceil(keys.length / rowCount)
    for (let row = 0; row < rowCount; row++) {
      const start = row * rowLength
      const span = widths.slice(start, start + rowLength).reduce((a, b) => a + b, 0) - 24
      if (span <= 0) continue
      const scale = Math.min(1, space / span)
      this.layer(enter(t, 3.23, 0.65), right - span * scale, 93 + (row - (rowCount - 1) / 2) * 52, () => {
        c.scale(scale, 1)
        let x = 0
        for (const [i, key] of keys.slice(start, start + rowLength).entries()) {
          const h = key === 'rest' ? 24 : chip * 0.69
          const tone = this.keyTone(chart, key)
          for (const [j, side] of sides.entries())
            this.bar(x + (j * chip) / sides.length, -h / 2, chip / sides.length, h, this.shade(side, tone))
          if (key !== 'rest') {
            const middle = this.shade(sides[Math.floor(sides.length / 2)], tone)
            this.glyph(key, x + chip / 2, 0, chip * 0.87, contrast(middle, 135))
          }
          this.label(name(key), x + chip + 11, 0, size, 610)
          x += widths[start + i]
        }
      })
    }
  }
  // Direction is geometric, not a negative scale on the context: flags,
  // glyphs and text in the lower half must stay right side up.
  private stack(
    row: Column,
    side: Side,
    x: number,
    w: number,
    base: number,
    height: number,
    split: number,
    chart: Annual,
    down: boolean,
    labels: Component[],
    balance = false,
  ) {
    const dir = down ? 1 : -1
    if (!split || !row.bands.length) {
      this.bar(x - w / 2, base, w, dir * height, this.accent[side])
      return
    }
    const sum = row.bands.reduce((n, b) => n + b.amount, 0)
    let y = base
    for (const [i, { key, amount, units }] of row.bands.entries()) {
      const country = chart.metric === 'casualties' && key !== 'rest'
      const fraction = amount / sum,
        h = height * fraction,
        gap = i ? Math.min((down && !balance ? 2.5 : 1.6) * split, h * 0.1) : 0
      const center = y + (dir * (h + gap)) / 2
      const tone = country ? i * 0.155 : this.keyTone(chart, key)
      const color = this.shade(side, tone * split)
      this.bar(x - w / 2, y + dir * gap, w, dir * (h - gap), color)
      y += dir * h
      const available = h - gap
      if (available < 4) continue
      const amountText =
        chart.metric === 'casualties'
          ? fmt(amount)
          : balance
            ? signed(units?.value ?? null)
            : units
              ? quantityText(units)
              : '—'
      const hasIcon = key !== 'rest'
      const inside = amountText !== '—' && available >= (hasIcon ? bandHeight : 24) && w >= 37
      const { iconY, textY, size } = bandLabel(center, available)
      const icon = Math.min(w - 4, inside ? size : Math.min(40, available * 1.25))
      this.layer(enter(split, 0.22, 0.78), 0, 0, () => {
        const foreground = contrast(color, 135)
        if (hasIcon && available >= 16 && icon > 0) {
          const cy = inside ? iconY : center
          if (country) {
            const image = this.flag(key, side)
            if (image) this.flagMark(image, x - icon / 2, cy, icon)
            else this.label(key, x, cy, 17, 730, 'center', foreground, icon)
          } else this.glyph(key, x, cy, icon, foreground, down && !balance)
        }
        if (inside)
          barLabel(this, amountText, x, hasIcon ? textY : center, 22, 710, 'center', foreground, w - 6)
        else if (amountText !== '—' && split === 1) {
          const dir = side === this.annualSides[0] ? -1 : 1
          labels.push({
            edge: x + (dir * w) / 2,
            direction: dir,
            center,
            side,
            text: amountText,
            size: available,
            lost: down && !balance,
            icon: available < 16 && !country && hasIcon ? key : undefined,
          })
        }
      })
    }
  }
  private components(t: number, labels: Component[], blocked: LabelBox[]) {
    this.layer(enter(t, 7.05, 0.42), 0, 0, () => {
      const c = this.c
      c.font = `670 20px ${sans}`
      c.letterSpacing = '0px'
      for (const label of labels.sort((a, b) => b.size - a.size)) {
        const width = c.measureText(label.text).width
        const at = callout(label, label.icon ? Math.max(32, width) : width, blocked, 32, W - 32)
        if (!at) continue
        const color = mix(this.accent[label.side], ink, 0.25)
        this.line(label.edge, label.center, at.line, label.center, color, 1.65)
        if (label.icon) this.glyph(label.icon, at.x, label.center - 10, 30, color, label.lost)
        this.label(label.text, at.x, label.center + (label.icon ? 11 : 0), 20, 670, 'center', color)
      }
    })
  }
  private balances(
    t: number,
    chart: Annual,
    center: (i: number, j: number) => number,
    barW: number,
    layout: ReturnType<typeof annualGeometry>,
    step: number,
  ) {
    const { columns, losses, metric } = chart
    if (!losses) return
    const { changes, scale, balanceBase: base, divider } = layout
    this.layer(enter(t, 6.33, 0.52), 0, 0, () => {
      for (const sign of [-1, 1])
        for (let y = base + sign * step; y > divider + 183 && y < layout.bottom + 2; y += sign * step)
          this.line(margin, y, right, y, hair, 1)
      this.line(margin, base, right, base, '#263d47c9', 2.1)
      this.label('0', margin - 14, base, 22, 670, 'right', muted)
      this.label(
        tr('Баланс · выпуск − потери', 'Balance · output − losses'),
        margin,
        divider + 128,
        30,
        730,
        'left',
        ink,
        665,
      )
    })
    const labels: Component[] = [],
      blocked: LabelBox[] = [
        { left: 0, right: W, top: base - 2, bottom: base + 2 },
        { left: 0, right: margin - 9, top: base - 15, bottom: base + 15 },
      ]
    for (const [i, pair] of columns.entries()) {
      for (const [j, side] of this.annualSides.entries()) {
        const x = center(i, j),
          { net, gain, deficit } = changes[i][j]
        const elapsed = t - 6.6 - (i / columns.length) * 2 - 0.07 * j
        const progress = enter(elapsed, 0, 1.1),
          split = enter(elapsed, 0.45, 0.84)
        const up = gain.value! * scale,
          down = deficit.value! * scale
        const label = balanceText(reading(pair[j], metric), reading(losses.columns[i][j], metric))
        const negative = (net ?? 0) < 0
        // The net occupies one end. The other can carry a small, isolated
        // countervailing component that would be invisible inside the bar.
        const other = negative ? gain : deficit,
          h = negative ? up : down
        const tip =
          h > 0 && h < 14 && barW > 45 && other.bands.length === 1 && other.bands[0].units?.value != null
            ? other.bands[0]
            : undefined
        blocked.push({
          left: x - barW / 2,
          right: x + barW / 2,
          top: base - up - (negative ? (tip ? 45 : 0) : 40),
          bottom: base + down + (!negative ? (tip ? 45 : 0) : 40),
        })
        this.stack(
          gain,
          side,
          x,
          barW,
          base,
          up * progress,
          split,
          chart,
          false,
          tip && negative ? [] : labels,
          true,
        )
        this.stack(
          deficit,
          side,
          x,
          barW,
          base,
          down * progress,
          split,
          chart,
          true,
          tip && !negative ? [] : labels,
          true,
        )
        if (tip)
          this.layer(enter(split, 0.5, 0.5), 0, 0, () => {
            const y = base + (negative ? -1 : 1) * (h + 23),
              color = mix(this.accent[side], ink, 0.23)
            this.glyph(tip.key, x, y - 10, 29, color)
            barLabel(this, signed(tip.units!.value), x, y + 11, 20, 670, 'center', color, barW - 3)
          })
        this.layer(enter(progress, 0.18, 0.64), 0, 0, () => {
          barLabel(
            this,
            label,
            x,
            base + (negative ? down * progress + 21 : -up * progress - 21),
            25,
            760,
            'center',
            mix(this.accent[side], ink, 0.14),
            barW - 3,
          )
          // A small tick marks the combined IC result on mixed columns.
          if (Math.min(up, down) > 10) {
            const y = base - net! * scale * progress,
              edge = x + ((j ? 1 : -1) * barW) / 2,
              end = edge + (j ? 5 : -5)
            this.line(edge, y, end, y, '#fffef9', 6)
            this.line(edge, y, end, y, ink, 3)
            blocked.push({
              left: Math.min(edge, end) - 1,
              right: Math.max(edge, end) + 1,
              top: y - 4,
              bottom: y + 4,
            })
          }
        })
      }
    }
    this.components(t - 2.72, labels, blocked)
  }
  private compareYears(t: number, chart: Annual, extra = 0) {
    const { columns, totals, metric, losses } = chart
    const sides = this.annualSides,
      n = sides.length
    const span = right - margin,
      space = span / columns.length
    const pitch = Math.min(105, (space * (n === 2 ? 0.79 : 0.9)) / n),
      barW = pitch - Math.min(8, pitch * 0.1)
    const center = (i: number, j: number) => margin + space * (i + 0.5) + (j - (n - 1) / 2) * pitch
    const top = 318
    const layout = annualGeometry(chart, top, losses ? 957 + extra : 905, 199)
    const { divider: bottom, scale, base } = layout
    const blocked: LabelBox[] = [],
      labels: Component[] = []
    const val = (row: Omit<Column, 'bands'>) => reading(row, metric)
    this.colorKey(chart, t)
    const slot = span / n
    for (const [j, k] of sides.entries()) {
      const x = margin + slot * j,
        left = x + 26
      if (j) this.line(x, 175, x, 250)
      this.bar(left, 180, 43, 22, this.accent[k])
      this.label(this.names[k], left + 59, 191, 31, 800, 'left', ink, slot - 110, face)
      const total = quantityText(val(totals[j]))
      const summary = losses
        ? `↑ ${total}     ↓ ${quantityText(val(losses.totals[j]))}     Δ ${balanceText(val(totals[j]), val(losses.totals[j]))}`
        : total
      this.layer(enter(t, 0.4, 0.65), 0, 0, () =>
        barLabel(this, summary, left, 235, 27, 720, 'left', this.accent[k], slot - 52),
      )
    }
    for (let i = 0; i < columns.length; i++) {
      const x = margin + i * space
      if (i % 2 === 0)
        this.bar(x, top - 45, space, (losses ? 1000 + extra : bottom + 45) - top + 45, '#22354008')
      yearTick(this, this.ticks, i, x + space / 2, bottom + 68, space)
    }
    const gutter = losses ? lossGap : 0
    if (losses) this.bar(margin, base + gutter, right - margin, bottom - base + 35, '#9c32220b')
    const step = Math.max(48, (bottom - top) / 5)
    for (const sign of [-1, 1])
      for (let y = base + sign * (step + gutter); y >= top && y <= bottom; y += sign * step)
        this.line(margin, y, right, y, hair, 1)
    for (const [i, pair] of columns.entries()) {
      const start = i / columns.length
      for (const [j, side] of sides.entries()) {
        const cx = center(i, j),
          color = mix(this.accent[side], ink, 0.12)
        const draw = (row: Column, down: boolean) => {
          const progress = enter(t, (down ? 3.4 : 0.26) + 2.1 * start + j * 0.069, 1.15)
          const h = (row.value ?? 0) * scale * progress
          const split = enter(t, (down ? 5.1 : 2.25) + start, 0.92)
          const origin = base + (down ? gutter : -gutter)
          this.stack(row, side, cx, barW, origin, h, split, chart, down, labels)
          const extent = (row.value ?? 0) * scale + 41
          blocked.push({
            left: cx - barW / 2,
            right: cx + barW / 2,
            top: down ? base : origin - extent,
            bottom: down ? origin + extent : base,
          })
          this.layer(enter(progress, 0.13, 0.74), 0, 0, () => {
            barLabel(
              this,
              quantityText(val(row), progress),
              cx,
              origin + (down ? 1 : -1) * (h + 24),
              25,
              730,
              'center',
              color,
              barW + 1,
            )
          })
        }
        draw(pair[j], false)
        if (losses) draw(losses.columns[i][j], true)
      }
    }
    if (losses) lossAxis(this, margin, base, right)
    else this.line(margin, base, right, base, '#263d47c9', 2.3)
    this.label('0', margin - 14, base, 22, 670, 'right', muted)
    blocked.push(
      { left: 0, right: W, top: base - 2, bottom: base + 2 },
      { left: 0, right: margin - 9, top: base - 15, bottom: base + 15 },
    )
    this.components(t, labels, blocked)
    if (losses) {
      this.balances(t, chart, center, barW, layout, step)
      this.layer(enter(t, 9.45, 0.8), 0, 0, () => {
        this.line(margin, 1008 + extra, right, 1008 + extra)
        const partial = (r: Omit<Column, 'bands'>) => r.lower || r.units?.lower
        const note = totals.some(partial)
          ? tr(
              'Данные о выпуске или ценах неполны. Баланс оценочный.',
              'Some output or price records are missing. The balance is an estimate.',
            )
          : losses.totals.some(partial)
            ? tr(
                'Потери учтены не полностью. Баланс может быть завышен.',
                'Incomplete loss records may overstate the balance.',
              )
            : ''
        const estimate =
          metric === 'production'
            ? tr('Стоимость рассчитана по сейвам.', 'Cost estimated from saves.')
            : totals.some((r) => r.units?.estimated)
              ? tr('Часть выпуска восстановлена по сейвам.', 'Some deliveries estimated from saves.')
              : ''
        this.label(
          [estimate, note].filter(Boolean).join(' '),
          W / 2,
          1040 + extra,
          21,
          535,
          'center',
          muted,
          right - margin,
        )
      })
    }
  }
  private compareRows(t: number, rows: Pair[]) {
    this.comparisonTitle('F:A', margin, 284, 'left')
    this.comparisonTitle('F:B', right, 284, 'right')
    this.line(margin, 326, right, 326)
    if (rows.some((r) => r.estimated?.some(Boolean)))
      this.label(
        tr(
          'Часть потерь восстановлена по наблюдениям за боями.',
          'Some losses estimated from combat observations.',
        ),
        W / 2,
        1031,
        21,
        535,
        'center',
        muted,
      )
    const max = Math.max(1, ...rows.flatMap((r) => r.values.map((v) => v ?? 0))),
      step = Math.min(129, 594 / rows.length)
    for (const [i, row] of rows.entries()) {
      const y = 632 + step * (i - (rows.length - 1) * 0.5)
      const show = enter(t, i * 0.17, 0.58),
        grow = ease((t - i * 0.17) / 1.88)
      this.layer(show, 0, 15 * (1 - show), () => {
        this.label(row.name, W / 2, y, 34, 650, 'center', ink, 330)
        for (const [j, k] of camps.entries()) {
          const v = row.values[j],
            sign = j === 0 ? -1 : 1,
            x = W / 2 + sign * 194
          this.bar(x, y - 13, sign * 463, 26, '#20314111')
          this.bar(x, y - 13, (sign * 463 * grow * (v ?? 0)) / max, 26, this.accent[k])
          this.label(
            fmt(v == null ? null : v * grow),
            j === 0 ? margin : right,
            y,
            37,
            720,
            j === 0 ? 'left' : 'right',
            ink,
            178,
          )
        }
      })
    }
  }
  private compare(t: number) {
    const index = Math.floor(t / 14),
      chart = this.annualCharts[index],
      elapsed = t - index * 14
    const last = (index + 1) * 14 >= this.duration
    const q = enter(elapsed, 0, 0.72) * (last ? 1 : enter(14 - elapsed, 0, 0.57))
    if (chart) this.layer(q, 0, 29 * (1 - q), () => this.annualTitle(chart))
    else this.title(this.plan.playerFronts ? text.byPlayerFront : text.byFront, q)
    this.layer(q, 0, 17 * (1 - q), () => {
      if (chart) this.compareYears(elapsed, chart)
      else this.compareRows(elapsed, this.frontRows)
    })
  }
  // Use settled panels. The chapter clock would discard intermediate views,
  // fade out the last page and keep the moving wheel's selected year.
  sheets(front: (row: History) => Sheet): Sheet[] {
    const part = this.plan.finale![this.index],
      { title } = part
    if (part.side) {
      const side = part.side
      const full = (draw: () => void) => () => {
        this.heading(Infinity, side)
        draw()
      }
      const cells = this.pages.map((page) =>
        full(() => {
          this.title(page.spread.title, 1)
          this.contribution(page, 1)
        }),
      )
      if (this.stats.naval) cells.push(full(() => shipyards(this, side, Infinity)))
      for (let page = 0; page * 22 < this.members.length; page++)
        cells.push(full(() => this.roll(page * 7 + 5)))
      return [panels(this, 'camp-' + side.slice(2).toLowerCase(), this.names[side] || title, cells, 2)]
    }
    const { compare } = part
    if (this.campPages) return this.campPages
    if (compare === 'designs') return designSheets(this, part.series, title)
    if (this.histories.length || (compare === 'frontHistory' && this.stats.playerFronts))
      return this.histories.map(front)
    if (compare === 'frontHistory')
      return [
        panels(this, 'fronts', title, [
          () => {
            this.title(title, 1)
            this.label(text.noData, W / 2, H / 2, 42, 650, 'center')
          },
        ]),
      ]
    if (this.honours.length) {
      const pages = this.honours.flatMap((page) => {
        const count = page.mode === 'impact' ? Math.max(1, Math.ceil(page.rows.length / 17)) : 1
        return Array.from({ length: count }, (_, i) => () => drawHonours(this.c, page, 10, i))
      })
      return [panels(this, 'honours', title, pages, pages.length >= 4 ? 2 : 1)]
    }
    if (this.section?.sheets) return this.section.sheets(title)
    if (this.section?.panels && compare) return [panels(this, compare, title, this.section.panels)]
    const sheets = this.annualCharts.map((chart) => this.annualSheet(chart))
    if (this.frontRows.length || compare === 'fronts')
      sheets.push(
        panels(this, 'fronts', title, [
          () => {
            this.title(this.plan.playerFronts ? text.byPlayerFront : text.byFront, 1)
            this.compareRows(Infinity, this.frontRows)
          },
        ]),
      )
    return sheets
  }
  private annualTitle(chart: Comparison) {
    const guide = annualGuide(chart.metric)
    const line =
      chart.metric === 'casualties'
        ? guide
        : tr('↑ Выпуск    ↓ Потери     ', '↑ Output    ↓ Losses     ') + guide
    this.label(line, margin, 129, 24, 620, 'left', muted, 680)
    this.label(
      titles[chart.metric],
      margin,
      74,
      60,
      800,
      'left',
      ink,
      isDetailed(chart.metric) ? 690 : 650,
      face,
      -1.55,
    )
  }
  private annualSheet(chart: Annual): Sheet {
    const extra = chart.losses ? 560 : 0
    return {
      key: chart.metric.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()),
      title: titles[chart.metric],
      width: W,
      height: H + extra,
      draw: () => {
        this.annualTitle(chart)
        this.compareYears(Infinity, chart, extra)
      },
    }
  }
  frontAt(fraction: number) {
    if (this.histories.length) return historyAt(this.histories, fraction * this.duration)
  }
  draw(fraction: number, front?: FrontFrame) {
    const t = Math.min(this.duration - 1e-6, fraction * this.duration),
      first = !this.index,
      last = this.index === this.plan.finale!.length - 1
    const fade = enter(t, first ? 0.56 : 0, 0.68) * (1 - enter(t, this.duration - 0.85, 0.75))
    const paper = '#4e7084'
    const hue = this.focus ? this.accent[this.focus] : paper
    this.page(t, mix(paper, hue, enter(t, 0, 1.2) * enter(this.duration - t, 0, 1.2)))
    this.layer(fade, 0, 0, () => {
      if (this.section) this.section.draw(t)
      else if (this.honours.length) {
        const page = this.honours[Math.floor(t / 10)],
          u = t % 10
        const show = enter(u, 0, 0.52) * (page === this.honours.at(-1) ? 1 : enter(10 - u, 0, 0.48))
        this.layer(show, 0, 12 * (1 - show), () => drawHonours(this.c, page, u))
      } else if (front) drawFrontPage(this.c, this.repo, front)
      else if (this.focus) {
        this.heading(t, this.focus)
        this.report(first ? Math.max(0, t - 0.78 * (1 - enter(t, 4, 3.5))) : t)
      } else this.compare(t)
    })
    if (first && t < 1.1)
      this.layer(1 - enter(t, 0, 1.1), 0, 0, () => this.c.drawImage(this.map!, 0, 0, W, H))
    if (last) this.layer(enter(t, this.duration - 1.05, 1), 0, 0, () => this.bar(0, 0, W, H, ink))
  }
}
