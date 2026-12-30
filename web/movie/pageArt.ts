// Shared type, ink, national flags and vector silhouettes for the closing chapters.
import { clamp, lerp, type Dict, type Replay } from '../src/data'
import { language } from '../src/i18n'
import { smooth, W, type Scene } from './scene'
import type { Sheet } from './sheets'
import { face, sans } from './sidebar'
import type { Side, Totals } from './finaleData'

export const tr = (ru: string, en: string) => (language === 'ru' ? ru : en)
export const leftEdge = 108,
  rightEdge = W - leftEdge,
  ink = '#162630',
  muted = '#4d6068',
  hair = '#2d435539'
export const ease = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 4
export const enter = (time: number, at: number, length: number) => smooth((time - at) / length)
export const mix = (a: string, b: string, t: number) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), t))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
export const repoName = (repo: Replay, code: string, original?: string) =>
  repo.labels.countries[code] || (original ? repo.name(original) : code)
const symbol: Dict<Path2D> = {}
// Centred inks on a 100 × 60 grid, reused in the chart and its key.
const shapes: Dict<string> = {
  unknown: 'M30 19C30 -2 70 -4 70 17C70 32 55 30 55 40H44C44 24 59 25 59 17C59 9 41 9 41 19ZM44 45H55V56H44Z',
  capitalShip:
    'M2 35H12V31H22V27H13V25H28V31H33V21H38V9H40V21H48V15H55V21H58V12H60V5H62V12H66V21H69V27H81V25H94V27H83V31H72V35H99L90 48H10Z',
  carrier: 'M1 26H56V19H60V9H62V19H65V15H68V24H75V26H99V30H90L85 46H13L7 30H1Z',
  cruiser: 'M2 36H16V31H9V29H22V36H31V19H37V28H43V18H49V27H54V10H56V21H65V32H71V29H89V31H79V34H98L88 46H12Z',
  escort: 'M2 35H19V31H13V29H25V35H39V23H46V32H53V28H57V9H59V22H65V30H71V33H98L89 44H15Z',
  submarine: 'M2 37H16L26 33H38V22H45V13H49V16H47V22H56V32L85 35Q100 36 96 41L89 44H23L6 40Z',
  convoy: 'M4 34H14V23H17V32H20V26H32V32H35V17H42V12H48V20H52V32H57V24H68V32H71V19H74V26H85V32H97L90 47H11Z',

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
  battleship: 'capitalShip',
  battle_cruiser: 'capitalShip',
  light_cruiser: 'cruiser',
  heavy_cruiser: 'cruiser',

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
const aircraft = new Set([
  'air',
  'fighter',
  'heavy_fighter',
  'cas',
  'bomber',
  'nav_bomber',
  'tac_bomber',
  'transport_plane',
])
const ships = new Set(['carrier', 'capitalShip', 'cruiser', 'escort', 'submarine', 'convoy'])

// Leave a light gutter between the two stacks, even for a subpixel first year.
export const lossGap = 6
export function lossAxis(a: PageArt, left: number, y: number, right: number) {
  a.line(left, y, right, y, '#fffef8', lossGap * 2)
  a.line(left, y, right, y, '#203642', 6)
}

function icon(key: string) {
  const id = aliases[key] ?? key
  return (symbol[id] ??= new Path2D(shapes[id] ?? shapes.other))
}
export type Section = {
  seconds: number
  draw: (time: number) => void
  panels?: (() => void)[]
  sheets?: (title: string) => Sheet[]
}
export class PageArt {
  readonly accent: Record<string, string>
  readonly names: Record<string, string>
  constructor(
    readonly c: CanvasRenderingContext2D,
    readonly repo: Replay,
    readonly stats: Totals,
    readonly images: Map<string, HTMLImageElement>,
    scene: Scene,
    paint: (code: string) => string,
  ) {
    this.accent = {}
    this.names = {}
    for (const code of Object.keys(stats.sides)) {
      this.accent[code] = mix(paint(code), ink, code === 'F:B' ? 0.35 : 0.22)
      this.names[code] = scene.legend[code] || repo.name(code)
    }
  }
  flag(code: string, k: string) {
    const info = this.stats.sides[k]?.flags[code] ??
      Object.values(this.stats.sides).find((side) => side.flags[code])?.flags[code] ?? ['', '', '']
    return this.images.get(this.repo.nationalFlag(code, ...info) ?? '')
  }
  layer(alpha: number, dx: number, dy: number, draw: () => void) {
    if (alpha <= 0) return
    const c = this.c
    c.save()
    c.globalAlpha *= alpha
    c.translate(dx, dy)
    draw()
    c.restore()
  }
  label(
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
  small(label: string, x: number, y: number, align: CanvasTextAlign = 'left', color = muted, max = W) {
    this.label(label.toUpperCase(), x, y, 22, 700, align, color, max, sans, 2)
  }
  line(x: number, y: number, x2: number, y2: number, color = hair, width = 1) {
    const c = this.c
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.stroke()
  }
  bar(x: number, y: number, w: number, h: number, color: string) {
    const c = this.c
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  flagMark(image: HTMLImageElement, x: number, y: number, width: number) {
    const c = this.c,
      h = width * 0.634
    this.bar(x - 1, y - h / 2 - 1, width + 2, h + 2, '#16253233')
    c.drawImage(image, x, y - h / 2, width, h)
  }
  glyph(key: string, x: number, y: number, size: number, color: string, lost = false) {
    const c = this.c
    c.save()
    c.translate(x - size / 2, y - 0.3 * size)
    c.scale(size / 100, size / 100)
    c.fillStyle = color
    if (lost) {
      const id = aliases[key] ?? key
      c.save()
      c.translate(40, 29)
      // Diving aircraft and sinking hulls retain their class silhouette.
      if (aircraft.has(id)) c.rotate(Math.PI * 0.87)
      else if (ships.has(id)) c.rotate(0.29)
      c.scale(0.86, 0.86)
      c.translate(-50, -30)
      c.fill(icon(key), 'evenodd')
      c.restore()
      // A white keyline keeps the mark distinct on both red and pale bands.
      c.translate(80, 40)
      c.beginPath()
      c.arc(0, 0, 19.5, 0, Math.PI * 2)
      c.fillStyle = '#b52d21'
      c.fill()
      c.strokeStyle = '#fffdf3'
      c.lineWidth = 4
      c.stroke()
      c.beginPath()
      c.moveTo(-9, -9)
      c.lineTo(9, 9)
      c.moveTo(-9, 9)
      c.lineTo(9, -9)
      c.lineWidth = 6.5
      c.stroke()
    } else c.fill(icon(key), 'evenodd')
    c.restore()
  }
  comparisonTitle(k: Side, x: number, y: number, align: 'left' | 'right', value?: string) {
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

  headingText(title: string, x = leftEdge, y = 118, width = W - leftEdge * 2) {
    this.label(title, x, y, 60, 800, 'left', ink, width, face, -1.55)
  }
  country(tag: string, side: Side, x: number, y: number, max: number, size = 29) {
    const flag = this.flag(tag, side),
      w = size * 1.65
    if (flag) this.flagMark(flag, x, y, w)
    const dx = flag ? w + size * 0.55 : 0
    this.label(
      repoName(this.repo, tag, this.stats.sides[side].flags[tag]?.[1]),
      x + dx,
      y,
      size,
      650,
      'left',
      ink,
      max - dx,
    )
  }
}
