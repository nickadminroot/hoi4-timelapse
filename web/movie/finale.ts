// All motion is a function of chapter time. Seeking a proof frame and encoding
// the same frame in sequence must produce the same page, including the grain.
import { camps } from '../src/camps'
import { clamp, fmt, lerp, type Dict, type Replay } from '../src/data'
import { msg } from '../src/i18n'
import { comparisons, H, smooth, W, type Plan } from './scene'
import { face, sans } from './sidebar'
import { frontHistories, historyAt, secondsPerFront, type History } from './frontHistory'
import { honoursPages, drawHonours, type HonourPage } from './honours'
import { drawFrontPage, type FrontFrame } from './frontPage'
import {
  equipmentName,
  comparison,
  families,
  type Column,
  type Comparison,
  fronts,
  groups,
  grouped,
  outputYears,
  producerBands,
  type Band,
  rank,
  register,
  subtypes,
  total,
  type Pair,
  type Side,
  type Slice,
  type Totals,
} from './finaleData'
export type { Totals } from './finaleData'

const text = msg.finale,
  ink = '#162630',
  muted = '#4d6068',
  hair = '#2d435539',
  mono = '"IBM Plex Mono",monospace'
const tau = 2 * Math.PI,
  cx = 467,
  cy = 603,
  margin = 108,
  right = W - margin,
  list = 891
const ease = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 4
const enter = (time: number, at: number, length: number) => smooth((time - at) / length)
const share = (value: number) => (value > 0 && value < 0.001 ? `<${fmt(0.1, 1)}%` : fmt(value * 100, 1) + '%')
const fixed = (value: number) => fmt(value, value > 0 && value < 100 ? 2 : 0)
const mix = (a: string, b: string, t: number) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
const contrast = (color: string, threshold = 158) =>
  [1, 3, 5].reduce((v, i, j) => v + parseInt(color.slice(i, i + 2), 16) * [0.26, 0.64, 0.1][j], 0) > threshold
    ? ink
    : '#fffef9'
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
type Item = Slice & {
  color: string
  name: string
  image?: HTMLImageElement
  producers?: Band[]
}
type Spread = {
  title: string
  rows: Item[]
  kind: 'countries' | 'years' | 'groups' | 'detail' | 'inflicted' | 'lost'
  unit: string
  group?: Item
}
const subtypeColor = (base: string, i: number) =>
  i ? pigments[(i - 1 + (base === '#327e80' ? 1 : 0)) % pigments.length] : base
type Page = { time: number; spread: Spread }
const repoName = (repo: Replay, code: string, original?: string) =>
  repo.labels.countries[code] || (original ? repo.name(original) : code)
const titles = {
  production: msg.movieProduction,
  casualties: msg.dashboardCasualties,
  equipment: msg.movieGroundLoss,
  aircraft: msg.aircraftLost,
}
// Every family has a fixed tint, even when an earlier band has zero mass.
// Never replace a camp's hue with a category colour during the transition.
const tint: Dict<number> = {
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
  ...groups,
  infantry: msg.lossesInfantryWeapons,
  guns: msg.companiesGuns,
  support: msg.supportEquipment,
  armor: msg.lossesArmour,
  transport: msg.transport,
  other: msg.other,
  fighter: msg.lossesFighters,
  cas: msg.closeAirSupport,
  bomber: msg.bombers,
  misc_air: msg.other,
  rest: text.otherCountries,
}
const reading = ({ value, lower }: { value: number | null; lower: boolean }, progress: number) =>
  value == null ? '—' : (lower ? '≥ ' : '') + fmt(value * progress)
const symbol: Dict<Path2D> = {}
// Centred inks on a 100 × 60 grid, reused in the chart and its key.
const shapes: Dict<string> = {
  general:
    'M4 38 L20 29 L51 24 L55 26 L63 22 L85 19 L85 15 L88 15 L89 18 L99 17 L99 21 L58 29 L55 32 L59 40 L49 42 L44 34 L30 36 L22 38 L9 49 L5 49 Z M27 34 Q34 50 40 33 L37 34 Q33 42 30 34 Z',
  air: 'M49 1 Q52 -2 55 8 L56 19 L93 32 L93 36 L55 32 L53 49 L64 54 L64 57 L50 55 L36 57 L36 54 L47 49 L45 32 L7 36 L7 32 L44 19 L45 8 Q46 3 49 1Z',
  tanks:
    'M6 33 L11 26 L25 26 L30 16 L39 16 L39 12 L50 12 L51 16 L57 16 L62 21 L94 21 L94 24 L62 25 L62 28 L70 28 L81 35 L81 38 L5 38Z M10 40 H78 L72 50 L65 52 H20 L13 49Z',
  guns: 'M5 50L33 35L35 23L43 18L48 21L83 3L88 10L62 24Q57 20 49 21Q34 22 32 42L9 56Z M66 40A15 15 0 1 1 36 40A15 15 0 1 1 66 40Z M58 40A7 7 0 1 0 44 40A7 7 0 1 0 58 40Z',
  support: 'M16 16H37V6H63V16H84V28H16Z M43 12V16H57V12Z M16 32H30V53H16Z M35 32H65V53H35Z M70 32H84V53H70Z',
  transport:
    'M5 9H57V38H5Z M61 16H78L92 33V46H84A10 10 0 0 0 64 46H37A10 10 0 0 0 17 46H5V41H61Z M67 22V32H84L76 22Z M35 47A8 8 0 1 1 19 47A8 8 0 1 1 35 47Z M82 47A8 8 0 1 1 66 47A8 8 0 1 1 82 47Z',
  fighter:
    'M50 1Q56 3 56 15L87 31V37L55 30L53 47L64 54V58L50 56L36 58V54L47 47L45 30L13 37V31L44 15Q44 4 50 1Z',
  cas: 'M45 6Q50 0 55 6L57 19L71 17L73 10H78L79 16L92 14L93 22L78 27L76 35H72L71 28L55 31L54 46L69 49V55L50 54L31 55V49L46 46L45 31L29 28L28 35H24L22 27L7 22L8 14L21 16L22 10H27L29 17L43 19Z',
  bomber:
    'M43 17L46 5Q50 -1 54 5L57 17L62 17L64 9H70L71 18L78 19L80 12H85L87 20L98 23V29L86 29L84 36H80L78 29H70L68 36H64L62 29H56L54 47L72 48V55H54L50 59L46 55H28V48L46 47L44 29H38L36 36H32L30 29H22L20 36H16L14 29L2 29V23L13 20L15 12H20L22 19L29 18L30 9H36L38 17Z',
  anti_air: 'M12 49H30L40 34H48L61 11L66 14L55 34H59L76 4L81 7L63 39L79 49H90V55H12Z M36 18H45V31H36Z',
  anti_tank:
    'M4 50L35 32V13H46V21L96 15V20L46 27V34H56L63 39L34 40L7 56Z M64 42A13 13 0 1 1 38 42A13 13 0 0 1 64 42M57 42A6 6 0 1 0 45 42A6 6 0 1 0 57 42',
  train:
    'M4 7H39V12H35V22H49V17H58V22H70L66 8H83L79 22H85V38H90L97 49H85L80 38H6V13H4Z M13 14V25H26V14Z M31 47a9 9 0 1 1-18 0a9 9 0 1 1 18 0M56 47a9 9 0 1 1-18 0a9 9 0 1 1 18 0M80 47a9 9 0 1 1-18 0a9 9 0 1 1 18 0',
  mechanized:
    'M4 13H55L61 21H78L93 34V44H86A11 11 0 0 0 64 44H59V35H6Z M64 25V33H84L76 25Z M10 38H55V47L48 53H17L10 47Z M83 46a8 8 0 1 1-16 0a8 8 0 1 1 16 0',
  armored:
    'M5 36L13 24H31L36 14H53L58 19H78V22H58V25H68L91 33V42H5Z M30 48a8 8 0 1 1-16 0a8 8 0 1 1 16 0M54 48a8 8 0 1 1-16 0a8 8 0 1 1 16 0M81 48a8 8 0 1 1-16 0a8 8 0 1 1 16 0',
  helicopter:
    'M28 5H94V8H63V15H73L91 30Q96 41 83 43H51L40 33L9 27L3 13H10L15 21L43 24L50 15H59V8H28Z M70 20V31H85L74 20Z M51 45H56V50H77V45H82V50H89L93 47L95 50L90 54H43V50H51Z',
  light: 'M13 32L21 26H31V16H49L56 21H84V24H56V28H64L75 36H13Z M14 39H75L66 50H23Z',
  heavy:
    'M3 29H18L24 12H30V8H44V12H56L63 17H95V23H63V29H74L84 36H3Z M4 39H83L72 53H14Z M15 43L19 48H67L71 43Z',
  flame:
    'M6 28H23L29 15H52L58 20H72V25H57V28H65L74 36H6Z M9 39H73L64 50H18Z M74 23Q78 9 97 7L90 15L100 17Q98 36 74 23Z',
  destroyer: 'M4 35L13 23H29L36 11H55L64 22L99 20V24L65 27L80 35Z M6 39H79L69 51H15Z',
  spg: 'M6 16H43L52 30H72L80 36H6Z M9 39H80L69 51H17Z M47 18L85 2L89 8L51 24Z',
  aa: 'M7 29H24V19H48L56 29H68L78 37H7Z M10 40H78L69 51H19Z M49 18L72 2L75 6L52 22Z M55 23L83 6L86 10L58 27Z',
  heavy_fighter:
    'M46 6Q50 0 54 6L57 18L66 21L67 10H73L75 24L95 31V37L73 32L72 39H67L66 31L55 29L54 47L69 52V56L50 54L31 56V52L46 47L45 29L34 31L33 39H28L27 32L5 37V31L25 24L27 10H33L34 21L43 18Z',
  tac_bomber:
    'M45 7Q50 -2 55 7L57 19L68 17L69 10H75L77 17L97 17V26L76 29L74 37H69L68 30L56 32L54 46L69 48V55H31V48L46 46L44 32L32 30L31 37H26L24 29L3 26V17L23 17L25 10H31L32 17L43 19Z',
  nav_bomber:
    'M44 10L46 4H54L56 10V18L88 20L95 25L88 30H56L54 47L68 51V56L50 54L32 56V51L46 47L44 30H12L5 25L12 20L44 18Z M25 32H32V43L28 48L25 43Z M68 32H75V43L72 48L68 43Z',
  transport_plane:
    'M43 9Q50 -5 57 9L58 20H68V13H76V20H94V30H76V36H68V30H58L54 46H70V54H30V46H46L42 30H32V36H24V30H6V20H24V13H32V20H42Z',
  other: 'M18 23H32V37H18Z M43 23H57V37H43Z M68 23H82V37H68Z',
}
const aliases: Dict<string> = {
  infantry: 'general',
  artillery: 'guns',
  motorized: 'transport',
  armor: 'tanks',
  medium: 'tanks',
  super_heavy: 'heavy',
  modern: 'tanks',
  amphibious: 'light',
  strat_bomber: 'bomber',
  small: 'fighter',
  medium_air: 'tac_bomber',
  large: 'bomber',
  misc_air: 'other',
  rest: 'other',
}
function icon(key: string) {
  const id = aliases[key] ?? key
  return (symbol[id] ??= new Path2D(shapes[id] ?? shapes.other))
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
export class Finale {
  private readonly paper: HTMLCanvasElement
  private pages: Page[] = []
  private members: ReturnType<typeof register> = []
  private histories: History[] = []
  private honours: HonourPage[] = []
  private get duration() {
    if (this.honours.length) return this.honours.length * 10
    if (this.histories.length) return secondsPerFront * this.histories.length
    return this.focus
      ? 56 + Math.ceil(this.members.length / 22) * 7
      : this.annualCharts.length * 14 + (this.frontRows.length ? 9 : 0)
  }
  private readonly countries = new Map<string, string>()
  private index = 0
  private focus?: Side
  private readonly accent: Record<Side, string>
  private readonly names: Record<Side, string>
  private readonly ticks: string[]
  private readonly columns: number[][]
  private frontRows: Pair[] = []
  private annualCharts: Comparison[] = []
  constructor(
    private c: CanvasRenderingContext2D,
    private repo: Replay,
    private plan: Plan,
    private stats: Totals,
    private images: Map<string, HTMLImageElement>,
    private map: ImageBitmap,
    paint: (code: string) => string,
  ) {
    const { scene } = plan
    this.paper = background(c.canvas.width, c.canvas.height)
    this.accent = { 'F:A': mix(paint('F:A'), ink, 0.22), 'F:B': mix(paint('F:B'), ink, 0.35) }
    this.names = {
      'F:A': scene.legend['F:A'] || repo.name('F:A'),
      'F:B': scene.legend['F:B'] || repo.name('F:B'),
    }
    const { frames } = repo.meta
    this.ticks = outputYears(stats, frames[scene.from - 1].date, frames[scene.to - 1].date)
    this.columns = stats.years.map((y) =>
      camps.map((k) => Object.values(stats.sides[k].output).reduce((n, a) => n + (a[y] ?? 0), 0)),
    )
  }
  private flag(code: string, k: Side) {
    const info = this.stats.sides[k].flags[code] ??
      this.stats.sides[k === 'F:A' ? 'F:B' : 'F:A'].flags[code] ?? ['', '', '']
    return this.images.get(this.repo.nationalFlag(code, ...info) ?? '')
  }
  chapter(index: number) {
    const part = this.plan.finale![index],
      side = part.side
    this.index = index
    this.focus = side
    this.pages = []
    this.frontRows = []
    this.histories = []
    this.honours = []
    if (!side) {
      const metric = part.compare
      if (metric === 'honours') {
        const h = this.stats.honours
        if (!h) throw Error('Missing combat statistics')
        this.honours = honoursPages(h, this.stats.years, (tag) => {
          const info = h.flags[tag] ?? ['', '', '']
          return {
            name: repoName(this.repo, tag, info[1]),
            image: this.images.get(this.repo.nationalFlag(tag, ...info) ?? ''),
          }
        })
        return
      }
      if (metric === 'frontHistory') {
        this.histories = frontHistories(
          this.repo,
          this.plan.scene,
          part.fronts,
          this.stats.frontStock,
          this.plan.playerFronts,
        )
        if (!this.histories.length) throw Error('No major fronts in the selected scene')
        return
      }
      if (metric == null || metric === 'fronts')
        this.frontRows = fronts(this.repo, this.plan.scene, part.fronts ?? [], this.plan.playerFronts)
      const requested = metric == null ? comparisons : comparisons.filter((k) => metric === k)
      this.annualCharts = requested.map((key) => comparison(this.repo, this.plan.scene, this.stats, key))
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
    const output = rank(grouped(data.output, data.visible), 14).map(country),
      unit = 'IC'
    add(0, { rows: output, unit, kind: 'countries', title: text.byCountry })
    add(7.6, { rows: output, unit, kind: 'years', title: text.byYear })
    const groupColor: Dict<string> = {
      general: this.accent[side],
      air: '#327e80',
      tanks: '#b26c43',
    }
    const equipment = rank(data.equipment).map((row) => ({
      ...row,
      name: groups[row.key],
      color: groupColor[row.key],
    }))
    add(15, { rows: equipment, unit, kind: 'groups', title: text.byType })
    let at = 20
    const weight = (item: Item) => 3.25 + 0.42 * subtypes(item).length
    const duration = equipment.reduce((s, item) => s + weight(item), 0)
    for (const group of equipment) {
      const rows = subtypes(group, data.producers[group.key]).map((row, i) => ({
        ...row,
        producers: producerBands(row.parts, group.value, data.visible),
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
  private layer(alpha: number, dx: number, dy: number, draw: () => void) {
    if (alpha <= 0) return
    const c = this.c
    c.save()
    c.globalAlpha *= alpha
    c.translate(dx, dy)
    draw()
    c.restore()
  }
  private label(
    label: string,
    x: number,
    y: number,
    size: number,
    weight = 620,
    align: CanvasTextAlign = 'left',
    color = ink,
    max = W,
    family = sans,
    space = 0,
  ) {
    const c = this.c
    c.font = `${weight} ${size}px ${family}`
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    c.letterSpacing = `${space}px`
    c.fillText(label, x, y, max)
  }
  private small(
    label: string,
    x: number,
    y: number,
    align: CanvasTextAlign = 'left',
    color = muted,
    max = W,
  ) {
    this.label(label.toUpperCase(), x, y, 22, 700, align, color, max, sans, 2)
  }
  private line(x: number, y: number, x2: number, y2: number, color = hair, width = 1) {
    const c = this.c
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
  }
  private bar(x: number, y: number, w: number, h: number, color: string) {
    const c = this.c
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  private page(time: number, tone: string) {
    const c = this.c
    c.drawImage(this.paper, 0, 0, W, H)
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
      this.label(title, margin, this.focus ? 170 : 144, 60, 800, 'left', ink, W - 2 * margin, face, -1.55),
    )
  }
  private segment(from: number, to: number, inner: number, outer: number, color: string, gap = 2.5) {
    if (to - from < 0.00001 || outer <= inner) return
    const c = this.c,
      pad = Math.min(gap / (2 * inner), 0.17 * (to - from)),
      a = from + pad,
      b = to - pad
    c.fillStyle = color
    c.beginPath()
    c.arc(cx, cy, outer, a, b)
    c.arc(cx, cy, inner, b, a, true)
    c.closePath()
    c.fill()
  }
  private dial(t: number, alpha: number) {
    const p = ease(t / 1.62)
    this.layer(alpha, 0, 0, () => {
      for (let i = 0; i < 120; i++) {
        const a = (tau * i) / 120 - Math.PI / 2,
          c = Math.cos(a),
          s = Math.sin(a)
        const r = 336 + 16 * (1 - p),
          r2 = r + (i % 10 === 0 ? 15 : i % 5 === 0 ? 10 : 5)
        this.line(
          cx + r * c,
          cy + r * s,
          cx + r2 * c,
          cy + r2 * s,
          i % 5 === 0 ? '#44545388' : '#44545344',
          i % 10 === 0 ? 2 : 1,
        )
      }
    })
  }
  private flagMark(image: HTMLImageElement, x: number, y: number, width: number) {
    const c = this.c,
      h = width * 0.634
    this.bar(x - 1, y - h / 2 - 1, width + 2, h + 2, '#16253233')
    c.drawImage(image, x, y - h / 2, width, h)
  }
  private glyph(key: string, x: number, y: number, size: number, color: string) {
    const c = this.c
    c.save()
    c.translate(x - size / 2, y - 0.3 * size)
    c.scale(size / 100, size / 100)
    c.fillStyle = color
    c.fill(icon(key), 'evenodd')
    c.restore()
  }
  private yearColor(i: number) {
    return mix('#c4d2ce', '#203a4b', (i + 0.12) / this.stats.years.length)
  }
  private outer(page: Spread, row: Item, a: number, b: number, p: number, year: number, zoom = 0) {
    const annual = page.kind === 'years',
      parts = annual
        ? this.stats.years.map((y, i) => ({
            value: row.parts[y] ?? 0,
            color: this.yearColor(i),
          }))
        : subtypes(row).map((r, i) => ({
            value: r.value,
            color: subtypeColor(row.color, i),
          }))
    let from = a
    for (const [i, part] of parts.entries()) {
      const to = from + ((b - a) * part.value) / row.value,
        boost = annual ? Math.max(0, 1 - Math.abs(year - i)) : 0
      this.segment(from, to, 282 + 35 * zoom, 282 + (40 + boost * 9) * p - 6 * zoom, part.color, 1.7)
      from = to
    }
  }
  private producers(row: Item, bands: Band[], start: number, end: number, open: number) {
    const inner = 322 - 63 * open,
      r = (inner + 322) / 2
    let a = start
    for (const [i, { key, amount }] of bands.entries()) {
      const b = a + ((end - start) * amount) / row.value,
        angle = (a + b) / 2,
        color = mix(row.color, '#fcfcf4', key === 'rest' ? 0.73 : i % 2 ? 0.44 : 0.19)
      this.segment(a, b, inner, 322, color, 1.6)
      if (key !== 'rest') {
        // Account for the projection of an upright flag on the arc. Near
        // the sides there is more space along the tangent than at the top.
        const projection = Math.abs(Math.sin(angle)) + 0.634 * Math.abs(Math.cos(angle)),
          size = Math.min(48, ((b - a) * r - 3) / projection),
          x = cx + r * Math.cos(angle),
          y = cy + r * Math.sin(angle),
          flag = this.flag(key, this.focus!)
        this.layer(enter(open, 0.78, 0.22), 0, 0, () => {
          if (flag) this.flagMark(flag, x - size / 2, y, size)
          else this.label(key, x, y, 21, 750, 'center', contrast(color), size)
        })
      }
      a = b
    }
  }
  private marker(row: Item, equipment: boolean, ratio: number, radius: number, angle: number, alpha: number) {
    if (ratio < (equipment ? 0.026 : 0.032) || !alpha) return
    const x = cx + radius * Math.cos(angle),
      y = cy + radius * Math.sin(angle),
      color = contrast(row.color),
      shareVisible = ratio >= (row.image || equipment ? 0.08 : 0.06),
      markY = y - (shareVisible ? 17 : 0),
      width = Math.min(equipment ? 58 : 50, ratio * radius * 4.3)
    this.layer(alpha, 0, 0, () => {
      if (row.image) this.flagMark(row.image, x - width / 2, markY, width)
      else if (equipment) this.glyph(row.key, x, markY, width, color)
      if (shareVisible)
        this.label(share(ratio), x, y + (row.image || equipment ? 19 : 0), 27, 760, 'center', color, 80)
    })
  }
  private wheel(page: Spread, t: number, detail: number, year: number, zoom: number, exit: number) {
    const { rows, group, kind } = page,
      sum = total(rows),
      annual = kind === 'years',
      expand = annual || kind === 'groups',
      p = annual ? 1 : enter(t, 0, 1.52),
      settle = annual ? 1 : ease(t / 1.48)
    const open = group ? detail : 0,
      outer = group ? 277 + 39 * zoom - 62 * open : 316 - 39 * detail,
      inner = 182 - 24 * open
    this.segment(0, tau, inner - 11, inner - 9.7, hair, 0)
    this.segment(-Math.PI / 2, Math.PI * 1.5, inner, outer, '#344c5d0b', 0)
    let start = -Math.PI / 2
    const parent = this.pages.find((x) => x.spread.kind === 'groups')!.spread.rows
    const grand = total(parent)
    // As the lens opens, the siblings must give up exactly as much angle
    // as the selected group gains. Closing it restores the same overview.
    const extent = group ? lerp(group.value / grand, 1, zoom) : p
    if (group && zoom < 1) {
      let a = start
      for (const item of parent) {
        const b = a + tau * (group === item ? extent : ((1 - zoom) * item.value) / grand)
        if (group !== item) {
          this.segment(a, b, inner, 277, item.color)
          this.outer(page, item, a, b, 1, -1)
        } else start = a
        a = b
      }
      this.outer(page, group, start, start + tau * extent, 1, -1, zoom)
    }
    for (const row of rows) {
      const ratio = row.value / sum,
        end = start + tau * ratio * extent,
        angle = (start + end) / 2
      const color = group ? mix(group.color, row.color, zoom) : row.color
      this.segment(start, end, inner, outer, color, group ? zoom * 2.5 : 2.5)
      if (open > 0 && row.producers) this.producers(row, row.producers, start, end, open)
      if (expand && detail > 0) this.outer(page, row, start, end, detail, year)
      if ((kind === 'inflicted' || kind === 'lost') && detail > 0 && row.key !== 'rest') {
        const angle = ((end - start) * Math.max(...Object.values(row.parts))) / row.value
        this.segment(start, end, outer + 5, outer + 5 + 37 * detail, color + '28')
        this.segment(start, start + angle * detail, outer + 5, outer + 5 + 37 * detail, color)
      }
      start = end
      const visible = group ? enter(zoom, 0.62, 0.38) : enter(extent, 0.64, 0.36)
      this.marker(
        row,
        kind === 'groups' || kind === 'detail',
        ratio,
        (inner + outer) / 2,
        angle,
        visible * exit,
      )
    }
    const final = group ? ease(t / 1.35) : settle
    this.layer(enter(t, 0, 0.65) * exit, 0, 7 * (1 - final), () => {
      this.label(
        sum ? fixed(sum * final) : '—',
        cx,
        cy - 16,
        60,
        800,
        'center',
        ink,
        302 - 40 * open,
        face,
        -1.1,
      )
      this.label(page.unit, cx, cy + 41, 28, 700, 'center', muted, 230, face, 1)
    })
  }
  private yearTick(i: number, x: number, y: number, space: number) {
    const tick = this.ticks[i],
      partial = this.stats.partial.includes(this.stats.years[i])
    this.label(tick, x, y, partial ? 26 : 29, 500, 'center', muted, space - 8, partial ? sans : mono)
  }
  private annual(page: Spread, t: number) {
    const { years } = this.stats,
      side = camps.indexOf(this.focus!),
      series = this.columns.map((y) => y[side])
    const n = years.length,
      space = (right - list) / n,
      max = Math.max(...series, 1),
      base = 858,
      width = 0.68 * space
    for (let j = 0; j <= 4; j++)
      this.line(list, base - 128 * j, right, base - 128 * j, hair, j === 0 ? 1.7 : 1)
    for (const [i, y] of years.entries()) {
      const x = list + (i + 0.5) * space,
        amount = series[i],
        q = enter(t, 0.12 + (i / n) * 3.3, 0.98)
      let top = base
      for (const row of page.rows) {
        const v = row.parts[y] ?? 0,
          h = (v / max) * 512 * q
        top -= h
        this.bar(x - width / 2, top, width, Math.max(h - 1, 0), row.color)
        if (row.image && width > 39)
          this.layer(enter(h, 35, 13), 0, 0, () => this.flagMark(row.image!, x - 19, top + h / 2, 38))
      }
      this.layer(enter(q, 0.2, 0.7), 0, 0, () =>
        this.label(fmt(amount * q), x, top - 26, 28, 720, 'center', ink, space - 9),
      )
      this.bar(x - width / 2, base + 16, width, 9, this.yearColor(i))
      this.yearTick(i, x, base + 56, space)
    }
  }
  private ranking(page: Spread, t: number, opponents: number) {
    const { rows, kind } = page,
      n = rows.length,
      sum = total(rows),
      countries = kind === 'countries' || kind === 'inflicted' || kind === 'lost'
    const max = Math.max(...rows.map((r) => r.value), 1),
      xVal = 1643,
      rowH = Math.min(161, 646 / n),
      y0 = cy - (n - 1) * 0.5 * rowH
    const barStart = countries ? 1227 : kind === 'detail' ? 1320 : 1302,
      width = 1459 - barStart
    if (!n) {
      this.label(text.noData, list, cy, 33)
      return
    }
    this.layer(opponents, 0, 0, () => {
      this.small(text.mainOpponent, barStart, y0 - 59, 'left', muted, width + 8)
      this.small(text.total, xVal, y0 - 59, 'right')
    })
    for (const [i, row] of rows.entries()) {
      const elapsed = t - 0.072 * i,
        y = y0 + i * rowH,
        p = enter(elapsed, 0, 0.55),
        growth = ease(elapsed / 1.56),
        isMain = kind === 'groups',
        size = n > 6 ? 31 : n > 3 ? 35 : 40
      this.layer(p, (1 - p) * 26, 0, () => {
        this.bar(list, y - 17, 7, 34, row.color)
        if (row.image) this.flagMark(row.image, list + 25, y, 52)
        if (isMain || kind === 'detail') this.glyph(row.key, list + 58, y, isMain ? 71 : 57, row.color)
        const nameStart = list + (isMain ? 110 : row.image || kind === 'detail' ? 94 : 22)
        this.label(
          row.name,
          nameStart,
          y,
          kind === 'detail' ? Math.min(size, 32) : isMain ? 35 : size,
          640,
          'left',
          ink,
          barStart - nameStart - 24,
        )
        const chosen =
          opponents > 0 && row.key !== 'rest'
            ? Object.entries(row.parts).sort((a, b) => b[1] - a[1])[0]
            : undefined
        const q = opponents
        this.layer(1 - q, 0, -13 * q, () => {
          const h = isMain ? 28 : 17
          this.bar(barStart, y - h / 2, width, h, '#1a314313')
          this.bar(barStart, y - h / 2, ((width * row.value) / max) * growth, h, row.color)
        })
        if (q && !chosen)
          this.layer(q, 0, 0, () => this.label('—', barStart + width / 2, y, 25, 580, 'center', muted))
        if (chosen) {
          const [key, value] = chosen,
            flag = this.flag(key, this.focus === 'F:A' ? 'F:B' : 'F:A')
          this.layer(q, 0, 11 * (1 - q), () => {
            if (flag) this.flagMark(flag, barStart, y - 5, 42)
            else this.label(key, barStart, y - 5, 21)
            this.label(fmt(value), barStart + width, y - 5, 28, 640, 'right', muted, 155)
            this.bar(barStart, y + 18, width, 4, '#1a31431f')
            this.bar(barStart, y + 18, ((width * value) / row.value) * q, 4, row.color)
          })
        }
        this.label(fixed(row.value * growth), xVal, y, size, 720, 'right', ink, 165)
        this.label(share(row.value / sum), right, y, size - 2, 570, 'right', muted, 130)
      })
    }
  }
  private report(t: number) {
    if (t >= 56) {
      this.roll(t - 56)
      return
    }
    this.dial(t, enter(t, 0, 1.1) * enter(56 - t, 0, 0.55))
    for (const [i, { time, spread }] of this.pages.entries()) {
      const next = this.pages[i + 1],
        elapsed = t - time,
        remaining = (next?.time ?? 56) - t
      if (elapsed < 0 || remaining <= 0) continue
      const years = spread.kind === 'years',
        exit = enter(remaining, 0.01, 0.55),
        entry = enter(elapsed, 0, 0.52),
        show = entry * exit
      const pairs = spread.kind === 'inflicted' || spread.kind === 'lost',
        phase = pairs ? enter(elapsed, 4.45, 0.86) : 0
      this.title(spread.title, show)
      // Keep the chart on screen across connected pages. Country sectors
      // stay locked when their outer band opens to reveal the annual mix.
      const drill = next?.spread.kind === 'detail'
      // Wait until the subtype occupies the wheel before opening the national
      // band. Collapse in reverse order only when returning to the overview.
      const zoom = enter(elapsed, 0, 1) * (drill ? enter(remaining, 0, 0.75) : 1)
      let split = phase
      if (years) split = enter(elapsed, 0, 0.93)
      if (spread.kind === 'groups') split = enter(elapsed, 1.1, 0.9)
      if (spread.group) split = enter(elapsed, 1, 0.66) * (drill ? enter(remaining, 0.75, 0.58) : 1)
      const selected = ((elapsed - 0.45) / 3.3) * this.stats.years.length
      const keep = spread.kind === 'countries' || drill
      const opening = years || spread.group ? 1 : entry
      this.layer((keep ? 1 : exit) * opening, 0, 0, () => {
        this.wheel(
          spread,
          years ? elapsed + time : elapsed,
          split,
          selected,
          zoom,
          drill ? enter(remaining, 0.08, 0.55) : 1,
        )
      })
      this.layer(show, -19 * (1 - exit), 0, () => {
        if (years) this.annual(spread, elapsed)
        else this.ranking(spread, elapsed, phase)
      })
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
        this.small('IC', x + 466, 269, 'right')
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
          for (const [j, n] of [row.output, row.inflicted, row.lost].entries())
            this.label(
              n ? fmt(n) : '—',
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
  private comparisonTitle(k: Side, x: number, y: number, align: 'left' | 'right', value?: string) {
    const swatch = this.accent[k],
      d = align === 'left' ? 1 : -1
    this.bar(x, y - 11, d * 53, 21, swatch)
    const nameWidth = value == null ? 690 : 390
    this.label(this.names[k], x + 70 * d, y, 35, 800, align, swatch, nameWidth, face)
    if (value != null) {
      const width = Math.min(nameWidth, this.c.measureText(this.names[k]).width)
      this.label(value, x + (107 + width) * d, y, 36, 680, align, ink, 345)
    }
  }
  private shade(side: Side, amount: number) {
    return mix(this.accent[side], '#f3f5ef', amount)
  }
  private colorKey(chart: Comparison, t: number) {
    const keys = families(chart.metric).filter((k) =>
      chart.columns.some((pair) => pair.some((row) => row.bands.some((b) => b.key === k))),
    )
    const c = this.c,
      size = keys.length > 4 ? 25 : 28,
      chip = chart.metric === 'casualties' ? 30 : keys.length > 4 ? 48 : 61
    c.font = `610 ${size}px ${sans}`
    c.letterSpacing = '0px'
    const widths = keys.map((key) => c.measureText(keyNames[key]).width + chip + 35)
    const span = widths.reduce((a, b) => a + b, 0) - 24
    const scale = Math.min(1, 1050 / Math.max(1, span))
    this.layer(enter(t, 3.23, 0.65), right - span * scale, 144, () => {
      c.scale(scale, 1)
      let x = 0
      for (const [i, key] of keys.entries()) {
        const h = key === 'rest' ? 24 : chip * 0.69
        for (const [j, side] of camps.entries()) {
          this.bar(x + (j * chip) / 2, -h / 2, chip / 2, h, this.shade(side, tint[key]))
        }
        if (key !== 'rest') {
          const middle = mix(this.shade('F:A', tint[key]), this.shade('F:B', tint[key]), 0.5)
          this.glyph(key, x + chip / 2, 0, chip * 0.87, contrast(middle, 135))
        }
        this.label(keyNames[key], x + chip + 11, 0, size, 610)
        x += widths[i]
      }
    })
  }
  private stack(
    row: Column,
    side: Side,
    x: number,
    w: number,
    base: number,
    height: number,
    absolute: number,
    split: number,
    labels: number,
    countries: boolean,
  ) {
    // Use one rectangle until the stack opens, avoiding seams on the way up.
    if (!split || !row.bands.length) {
      this.bar(x - w / 2, base - height, w, height, this.accent[side])
      return
    }
    const sum = row.bands.reduce((n, b) => n + b.amount, 0)
    let y = base
    for (const [i, band] of row.bands.entries()) {
      const key = band.key,
        country = countries && key !== 'rest',
        fraction = band.amount / sum,
        h = height * fraction,
        gap = i ? Math.min(1.8 * split, h * 0.12) : 0,
        center = y - (h + gap) / 2,
        tone = country ? 0.155 * i : tint[key],
        color = this.shade(side, tone * split)
      this.bar(x - w / 2, y - h, w, h - gap, color)
      y -= h
      // A small band can gain room during expansion. Fade in only once,
      // and keep its true height even if it cannot hold a symbol.
      if (h < 19) continue
      const visible = fraction * absolute >= 23 ? enter(split, 0.22, 0.78) : labels
      this.layer(visible, 0, 0, () => {
        const hasMark = key !== 'rest',
          both = hasMark && w >= 86 && h >= 21,
          fx = x - (both ? 0.207 * w * labels : 0),
          size = Math.min(65, w * (both ? 0.55 - 0.15 * labels : 0.72), (h - gap) * 1.34),
          foreground = contrast(this.shade(side, tone), 135)
        if (country) {
          const image = this.flag(key, side),
            width = Math.min(45, size)
          if (image) this.flagMark(image, fx - width / 2, center, width)
          else this.label(key, fx, center, 20, 730, 'center', foreground, width)
        } else if (hasMark) this.glyph(key, fx, center, size, foreground)
        if (labels && (!hasMark || both) && h >= 21) {
          const pct = fraction < 1 && fraction >= 0.995 ? '>99%' : Math.round(fraction * 100) + '%'
          this.layer(labels, 0, 0, () =>
            this.label(
              pct,
              x + (both ? w * 0.205 : 0),
              center,
              Math.min(25, (h - gap) * 0.87),
              720,
              'center',
              foreground,
              w * (both ? 0.47 : 0.9),
            ),
          )
        }
      })
    }
  }
  private compareYears(t: number, chart: Comparison) {
    const { columns, totals, metric } = chart,
      n = columns.length,
      space = (right - margin) / n,
      barW = Math.min(172, 0.417 * space),
      max = Math.max(1, ...columns.flat().map((row) => row.value ?? 0)),
      base = 818,
      plotHeight = 444,
      relative = enter(t, 7, 1.45),
      labels = enter(t, 8, 0.72)
    this.colorKey(chart, t)
    for (const [j, k] of camps.entries()) {
      this.comparisonTitle(
        k,
        j ? right : margin,
        255,
        j ? 'right' : 'left',
        reading(totals[j], ease(t / 1.6)),
      )
    }
    for (let j = 0; j <= 4; j++) {
      const y = base - (plotHeight * j) / 4
      this.line(margin, y, right, y, hair, j ? 1 : 1.7)
      this.layer(labels, 0, 0, () => this.label(j * 25 + '%', margin - 12, y, 22, 600, 'right', muted, 80))
    }
    for (const [i, pair] of columns.entries()) {
      const x = margin + space * (i + 0.5),
        start = i / n
      for (const [j, k] of camps.entries()) {
        const row = pair[j],
          value = row.value ?? 0,
          q = enter(t, 0.26 + 2.38 * start + j * 0.069, 1.15),
          split = enter(t, 3.4 + start * 1.06, 0.98),
          absolute = (plotHeight * value) / max,
          height = q * lerp(absolute, value ? plotHeight : 0, relative),
          center = x + (j - 0.5) * (barW + 6)
        this.stack(row, k, center, barW, base, height, absolute, split, labels, metric === 'casualties')
        this.layer(enter(q, 0.12, 0.79), 0, 0, () => {
          this.label(
            reading(row, q),
            center,
            base - height - 26,
            28,
            740,
            'center',
            mix(this.accent[k], ink, 0.13),
            barW - 1,
          )
        })
      }
      this.yearTick(i, x, 866, space)
      const [left, rightBar] = pair
      if (left.value == null || rightBar.value == null || left.lower || rightBar.lower) continue
      const diff = Math.round(left.value) - Math.round(rightBar.value)
      if (!diff) continue
      const lead = this.accent[diff > 0 ? 'F:A' : 'F:B'],
        reveal = enter(t, 3.4 + 1.06 * start, 0.64) * (1 - enter(t, 6.7, 0.65))
      this.layer(reveal, 0, 9 * (1 - reveal), () => {
        this.bar(x - 26 * reveal, 901, 52 * reveal, 4, lead)
        this.label(`+${fmt(Math.abs(diff))}`, x, 937, 26, 750, 'center', lead, space - 5)
      })
    }
  }
  private compareRows(t: number, rows: Pair[]) {
    this.comparisonTitle('F:A', margin, 284, 'left')
    this.comparisonTitle('F:B', right, 284, 'right')
    this.line(margin, 326, right, 326)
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
            (row.estimated?.[j] ? '≈ ' : '') + fmt(v == null ? null : v * grow),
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
    this.title(chart ? titles[chart.metric] : this.plan.playerFronts ? text.byPlayerFront : text.byFront, q)
    this.layer(q, 0, 17 * (1 - q), () => {
      if (chart) this.compareYears(elapsed, chart)
      else this.compareRows(elapsed, this.frontRows)
    })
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
      if (this.honours.length) {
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
    if (first && t < 1.1) this.layer(1 - enter(t, 0, 1.1), 0, 0, () => this.c.drawImage(this.map, 0, 0, W, H))
    if (last) this.layer(enter(t, this.duration - 1.05, 1), 0, 0, () => this.bar(0, 0, W, H, ink))
  }
}
