import { clamp, faction, lerp } from './data'
import type { Dict, Options, Replay, Snapshot, Selection, Lens } from './data'

export const coalitions: Dict<string> = {
  faction_template_axis: '#4af0cc',
  faction_template_allies: '#649dff',
  faction_template_comintern: '#ff6b73',
  faction_template_usa_commonwealth: '#ac97ff',
  faction_template_chinese_united_front: '#ffbd62',
  faction_template_co_prosperity_sphere: '#ed8eee',
}
const colors: Dict<string> = {
  GER: '#50ebcf',
  SOV: '#ff727b',
  JAP: '#ed8eee',
  ENG: '#649dff',
  USA: '#ab94ff',
  FRA: '#65cfff',
  ITA: '#a3df6d',
  POL: '#ff9fad',
  FIN: '#a3ccff',
  CHI: '#ffbd62',
  ROM: '#f4d96e',
  HUN: '#f39059',
  BUL: '#ffb387',
  CAN: '#c1a5ff',
  YUG: '#9c9cef',
  SPR: '#ffb356',
  D01: '#ff6b73',
  AUS: '#abd6e6',
  ETH: '#f4ca58',
  D04: '#c1b0fa',
  MAN: '#a4d768',
  TUR: '#ff8c51',
  RAJ: '#ffe07c',
  BRA: '#93d46b',
  NOR: '#6bd4fb',
  GRE: '#599fef',
  SWE: '#94e8ff',
  MEX: '#57e7bd',
  AST: '#70eee8',
  HOL: '#ffa85d',
}
export const accent = '#51edc7'
export const seriesColors = [
  accent,
  '#ff7479',
  '#78abff',
  '#fac368',
  '#c19dff',
  '#f58bca',
  '#c8ed69',
  '#68e5fa',
]
export const neutral = '#828f9f'
export const rgb = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255]
export const pack = (r: number, g: number, b: number) =>
  (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
export const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`
export const value = (s: string) => parseInt(s.slice(1), 16)
export const tint = (a: number, b: number, t: number) => {
  const [r, g, f] = rgb(a),
    [R, G, F] = rgb(b)
  return pack(lerp(r, R, t), lerp(g, G, t), lerp(f, F, t))
}
const hash = (s: string) => {
  let h = 17
  for (const c of s) h = (h * 47 + c.charCodeAt(0)) % 65521
  return h
}
function uniqueColor(code: string, rgbCode?: number) {
  if (rgbCode) {
    const v = rgb(rgbCode),
      m = Math.max(...v),
      lo = Math.min(...v)
    if (m - lo > 16) {
      const [r, g, b] = v.map((c) => Math.round(96 + ((c - lo) / (m - lo)) * 142))
      return hex(pack(r, g, b))
    }
  }
  return [
    '#e1b36a',
    '#78d9c5',
    '#98a4fd',
    '#e97eb2',
    '#fab472',
    '#a4c578',
    '#65baf4',
    '#dd8df2',
    '#ff8989',
    '#89d4f5',
    '#fcb646',
  ][hash(code) % 11]
}
export function color(repo: Replay, code: string) {
  if (code === 'F:A') return '#4af0cc'
  if (code === 'F:B') return '#ff5274'
  const f = repo.meta.factions[code]
  if (f)
    return coalitions[f.name] || (f.name.includes('сопроцветания') ? '#ee8fe7' : uniqueColor(code, f.color))
  return colors[code] || uniqueColor(code, repo.atlas.colors[code])
}
export function mapColor(repo: Replay, s: Snapshot, tag: string, lens: Lens) {
  const n = s.data.nations[tag]
  if (!n) return neutral
  if (repo.plan && (lens === 'fronts' || lens === 'alliances'))
    return faction(n[0]) ? color(repo, n[0]) : neutral
  if (lens === 'fronts' && !n[1]) return neutral
  return color(repo, ['fronts', 'alliances'].includes(lens) ? n[0] : tag)
}
// Цвета печатной карты привязаны к шаблону альянса. Идентификаторы F:…
// выдаются заново при каждом импорте, а в модах бывают свои альянсы.
const pigments: Dict<number> = {
  faction_template_axis: 0x747c60,
  faction_template_allies: 0x789bd0,
  faction_template_comintern: 0xbb806a,
  faction_template_usa_commonwealth: 0x8a83ab,
  faction_template_chinese_united_front: 0xd2ac61,
  faction_template_co_prosperity_sphere: 0xab6672,
}
const countries: Dict<number> = {
  GER: 0x747c60,
  SOV: 0xbb806a,
  ENG: 0x789bd0,
  FRA: 0x759fc5,
  ITA: 0x92a675,
  USA: 0x8a83ab,
  CHI: 0xd2ac61,
  JAP: 0xab6672,
  FIN: 0x80a5a7,
}
const ivory = 0xf2ebd5
export function pigment(repo: Replay, code: string) {
  if (code === 'F:A') return 0x539987
  if (code === 'F:B') return 0xc36976
  const f = repo.meta.factions[code]
  if (f) {
    if (pigments[f.name]) return pigments[f.name]
    if (f.name.includes('сопроцветания')) return pigments.faction_template_co_prosperity_sphere
    // A renamed faction can retain the source colour of its template. Only
    // inherit the print palette when this campaign gives an unambiguous match.
    const matches = Object.values(repo.meta.factions).filter(
      (other) => other.color === f.color && pigments[other.name] !== undefined,
    )
    if (f.color && matches.length === 1) return pigments[matches[0].name]
  } else if (countries[code]) return countries[code]
  const original = f?.color || repo.atlas.colors[code] || value(color(repo, code))
  const [r, g, b] = rgb(original),
    gray = 0.27 * r + 0.62 * g + 0.11 * b
  // Keep unfamiliar countries legible, including very dark or fluorescent mod colours.
  const mid = lerp(153, gray, 0.44),
    channel = (x: number) => clamp(mid + (x - gray) * 0.56, 59, 223)
  return pack(channel(r) + 5, channel(g) + 2, channel(b))
}
export function frontColors(repo: Replay, track: number) {
  const sides = [...new Set(repo.frontIdentities(track).values())]
  const colors = plotColors(
    repo,
    sides.map((aliases) => aliases[0]),
  )
  for (const [first, ...others] of sides) for (const c of others) colors[c] = colors[first]
  return colors
}
export function plotColors(repo: Replay, codes: string[]) {
  const used: string[] = [],
    map: Dict<string> = {}
  const distance = (c: string) => {
    const [r, g, b] = rgb(value(c))
    return Math.min(
      ...used.map((t) => {
        const [u, v, w] = rgb(value(t))
        return Math.hypot(r - u, g - v, b - w)
      }),
    )
  }
  for (const tag of codes) {
    const c = color(repo, tag)
    map[tag] = distance(c) < 64 ? [...seriesColors].sort((a, b) => distance(b) - distance(a))[0] : c
    used.push(map[tag])
  }
  return map
}
export const landscapes: Dict<[string, string]> = {
  ocean: ['Море', '#3474ac'],
  lakes: ['Озеро', '#559bd4'],
  urban: ['Город', '#e7ac98'],
  plains: ['Равнины', '#aabf7c'],
  forest: ['Лес', '#458f73'],
  hills: ['Холмы', '#e1ac5d'],
  desert: ['Пустыня', '#ffe299'],
  mountain: ['Горы', '#a99da5'],
  jungle: ['Джунгли', '#237857'],
  marsh: ['Болото', '#65cdbf'],
}
export const lenses: Record<Lens, [string, string]> = {
  fronts: ['Фронты', 'Воюющие альянсы и нейтральные страны'],
  political: ['Страны', 'Фактический контроль провинций'],
  alliances: ['Альянсы', 'Все участники альянсов, включая нейтральных'],
  ownership: ['Владение', 'Юридический владелец региона'],
  occupation: ['Оккупация', 'Штриховка захваченных территорий'],
  density: ['Личный состав', 'Бойцы в дивизиях по провинциям'],
  armor: ['Бронетехника', 'Танки в строю по провинциям'],
  air: ['Авиация', 'Самолёты на базах'],
  navy: ['Флот', 'Корабли в портах и на море'],
  industry: ['Промышленность', 'Постройки в каждом регионе'],
  victory: ['Победные очки', 'Ценность населённых пунктов'],
  terrain: ['Рельеф', 'Тип местности из файлов карты'],
}
export const maxima: Partial<Record<Lens, number>> = {
  density: 150000,
  armor: 400,
  air: 1000,
  navy: 50,
  victory: 50,
  industry: 22,
}
export const heatStops = [0x434e64, 0x367d9d, 0x43cec2, 0xd1e683, 0xffbb55, 0xff646e]
export function heat(score: number) {
  const t = clamp(score, 0, 1) * 5,
    i = Math.min(4, Math.floor(t))
  return tint(heatStops[i], heatStops[i + 1], t - i)
}
export function include(filter: string, tag: string, side: string) {
  return !filter || filter === tag || filter === side
}
export function fields(repo: Replay, s: Snapshot, o: Options, selected: Selection) {
  const n = repo.prov.length,
    attrs = new Uint32Array(n),
    shades = new Uint32Array(n),
    tones: number[] = [],
    groups: number[] = []
  const paper = o.theme === 'paper',
    lens = o.lens,
    limit = maxima[lens],
    values = new Float32Array(n)
  if (limit)
    for (const u of s.data.stacks)
      if (include(o.filter, u[1], u[2]))
        values[u[0]] += lens === 'density' ? u[5] : lens === 'armor' ? u[7] : lens === 'navy' ? u[11] : u[10]
  for (let i = 0; i < repo.codes.length; i++) {
    const tag = repo.codes[i],
      a = s.data.nations[tag],
      side = a?.[0] || tag
    const mixed = ['fronts', 'alliances'].includes(lens)
    const group = mixed && faction(side) && (repo.plan || a?.[1] || lens !== 'fronts') ? side : tag
    groups[i] = repo.index[group] || i
    const matches = include(o.filter, tag, side)
    if (paper) {
      const inactive = !a || (repo.plan && mixed ? !faction(side) : lens === 'fronts' && !a[1])
      let c = inactive ? tint(ivory, 0xcad9bb, (hash(tag) % 14) / 28) : pigment(repo, mixed ? side : tag)
      if (o.paperColors) c = o.paperColors[mixed ? side : tag] ?? o.paperColors['*'] ?? c
      if (lens === 'occupation') c = tint(c, ivory, 0.57)
      if (!matches && !limit) c = tint(c, 0xdfdbcc, 0.83)
      tones[i] = c
      continue
    }
    let c = value(mapColor(repo, s, tag, lens))
    if (c === value(neutral)) c = tint(c, 0x475363, (hash(tag) % 15) / 48)
    if (lens === 'occupation') c = tint(c, 0x6d758b, 0.57)
    if (!matches && !limit) c = tint(c, 0x454d61, 0.81)
    tones[i] = c
  }
  const idx = selected.kind === 'country' ? selected.code : ''
  for (const [id, , , state, , land, block, , terrain] of repo.atlas.provinces) {
    const ctrl = s.controller[id],
      own = s.owner[id],
      who = lens === 'ownership' ? own : ctrl,
      tag = repo.codes[who]
    let c = tones[who] || (paper ? ivory : 0x67788b),
      bits = 0
    if (limit) {
      const a = s.areas[state]
      const score =
        lens === 'victory'
          ? repo.labels.vp[id]
          : lens === 'industry'
            ? a
              ? a[3] + a[4] + a[5]
              : 0
            : values[id]
      c = heat(Math.sqrt((score || 0) / limit))
      if (!land && score && lens === 'navy') bits |= 16
    } else if (lens === 'terrain') c = value(landscapes[terrain]?.[1] || neutral)
    else if (lens === 'occupation' && ctrl && own && ctrl !== own) {
      bits |= 1
      c = paper ? pigment(repo, tag) : value(color(repo, tag))
    }
    if (block) bits |= 2
    if (idx && (tag === idx || s.data.nations[tag]?.[0] === idx)) bits |= 4
    if (land) bits |= 8
    attrs[id] = (ctrl & 65535) | (groups[who] << 16)
    shades[id] = c | (bits << 24)
  }
  if (selected.kind === 'front') {
    const front = s.tracks.get(selected.track)
    if (front)
      for (const [, a, b] of front.edges) {
        shades[a] |= 32 << 24
        shades[b] |= 32 << 24
      }
  }
  return { attrs, shades }
}
