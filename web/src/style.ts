import { msg } from './i18n'
import { clamp, faction, lerp } from './data'
import type { Dict, Options, Replay, Snapshot, Selection, Lens } from './data'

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
// Exact game colours for territories and swatches. Cosmetic tags override
// temporary civil-war tags. Old recordings may lack both palettes and leaders.
const ivory = 0xf2eece
// Only borrow the country's colour. Its membership and the camp leader stay unchanged.
export function campColorTag(repo: Replay, anchor: string, side: string) {
  if (anchor === 'multi' ? !/^F:M[1-9]\d*$/.test(side) : side !== 'F:A' && side !== 'F:B') return
  const tag = repo.c.campColors?.[anchor]?.[side]
  if (typeof tag === 'string' && repo.atlas.colors[tag] != null) return tag
}
function colorSource(repo: Replay, code: string, s?: Snapshot) {
  if (!faction(code)) return code
  const override = repo.plan && campColorTag(repo, repo.plan.anchor, code)
  if (override) return override
  const history = repo.atlas.leaders?.[code]
  const frame = s?.data.frame
  const tag = frame ? history?.findLast(([at]) => at <= frame)?.[1] : history?.[0]?.[1]
  return repo.meta.factions[code]?.leader ?? tag
}
export function pigment(repo: Replay, code: string, s?: Snapshot) {
  const tag = colorSource(repo, code, s),
    palette = repo.atlas.colors
  if (tag) {
    const nation = s?.data.nations[tag]
    if (nation?.[4] && palette[nation[4]] != null) return palette[nation[4]]
    if (palette[tag] != null) return palette[tag]
    if (nation?.[5] && palette[nation[5]] != null) return palette[nation[5]]
    if (nation?.[2] != null && nation[2] !== 0xb8b8b8) return nation[2]
  }
  // Match the leader's fallback hue in older recordings without a palette.
  const fallback = tag && repo.plan?.groups && repo.meta.factions[code]?.leader ? tag : code
  return repo.meta.factions[fallback]?.color ?? value(seriesColors[hash(fallback) % seriesColors.length])
}
// Lighten dark inks for thin strokes and text on navy. Never substitute
// another hue to increase the distance from a neighbouring series.
export function color(repo: Replay, code: string, s?: Snapshot) {
  const ink = pigment(repo, code, s),
    [r, g, b] = rgb(ink)
  const luma = 0.25 * r + 0.65 * g + 0.1 * b
  return hex(luma < 162 ? tint(ink, 0xffffff, (162 - luma) / (255 - luma)) : ink)
}
export function frontColors(repo: Replay, track: number, s?: Snapshot) {
  const result: Dict<string> = {}
  const active = s?.tracks.get(track)
  for (const aliases of new Set(repo.frontIdentities(track).values())) {
    const current = aliases.find((code) => active?.a === code || active?.b === code) ?? aliases[0]
    const ink = color(repo, current, s)
    for (const code of aliases) result[code] = ink
  }
  return result
}
export function plotColors(repo: Replay, codes: string[], s?: Snapshot) {
  return Object.fromEntries(codes.map((tag) => [tag, color(repo, tag, s)]))
}
// Keep expensive series cached during playback until a displayed side changes.
export function paletteKey(repo: Replay, s: Snapshot, codes: string[]) {
  return codes.map((code) => `${code}:${pigment(repo, code, s)}`).join('/')
}
export const landscapes: Dict<[string, string]> = {
  ocean: [msg.sea, '#3474ac'],
  lakes: [msg.lake, '#559bd4'],
  urban: [msg.urban, '#e7ac98'],
  plains: [msg.plains, '#aabf7c'],
  forest: [msg.forest, '#458f73'],
  hills: [msg.hills, '#e1ac5d'],
  desert: [msg.desert, '#ffe299'],
  mountain: [msg.mountains, '#a99da5'],
  jungle: [msg.jungle, '#237857'],
  marsh: [msg.marsh, '#65cdbf'],
}
export const lenses: Record<Lens, [string, string]> = {
  fronts: [msg.fronts, msg.warringFactionsAndNeutralCountries],
  political: [msg.countries, msg.actualProvinceControl],
  alliances: [msg.factions, msg.allFactionMembersIncludingNeutrals],
  ownership: [msg.ownership, msg.legalOwnerOfTheState],
  occupation: [msg.occupation, msg.hatchingOnCapturedTerritory],
  density: [msg.manpower, msg.divisionManpowerByProvince],
  armor: [msg.lossesArmour, msg.deployedTanksByProvince],
  air: [msg.airForce, msg.aircraftAtBases],
  navy: [msg.navy, msg.shipsInPortAndAtSea],
  industry: [msg.industry, msg.buildingsInEachState],
  victory: [msg.victoryPoints, msg.valueOfSettlements],
  terrain: [msg.terrain, msg.terrainTypeFromMapFiles],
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
// The studio keeps national borders with the political lens, but uses the
// camp palette for its map and insets. Membership alone never implies war.
export function belligerentsOnly(repo: Replay, o: Options) {
  return o.lens === 'fronts' || (!!repo.plan && (o.lens === 'alliances' || !!o.paperColors))
}
// The film can highlight several tracks. Player selections remain single-track.
export type MapSelection = Selection | { kind: 'front'; track: number[] }
export function fields(repo: Replay, s: Snapshot, o: Options, selected: MapSelection) {
  const n = repo.prov.length,
    attrs = new Uint32Array(n),
    shades = new Uint32Array(n),
    tones: number[] = [],
    groups: number[] = []
  const paper = o.theme === 'paper',
    lens = o.lens,
    mixed = lens === 'fronts' || lens === 'alliances',
    warOnly = belligerentsOnly(repo, o),
    limit = maxima[lens],
    values = new Float32Array(n)
  if (limit)
    for (const u of s.data.stacks)
      if (include(o.filter, u[1], u[2]))
        values[u[0]] += lens === 'density' ? u[5] : lens === 'armor' ? u[7] : lens === 'navy' ? u[11] : u[10]
  for (let i = 0; i < repo.codes.length; i++) {
    const tag = repo.codes[i],
      a = s.data.nations[tag],
      side = a?.[0] || tag,
      local = s.localSides?.get(tag),
      group = mixed ? (local ?? side) : tag
    const inactive = !a || (warOnly && !a[1])
    groups[i] = inactive ? i : repo.index[group] || i
    const matches = include(o.filter, tag, side)
    if (paper) {
      let c: number
      if (inactive) c = tint(ivory, 0xcad9bb, (hash(tag) % 14) / 28)
      else c = pigment(repo, o.paperColors ? (local ?? group) : group, s)
      // In the studio an explicit ink wins, but the default background for
      // unnamed countries should not hide an independent war.
      if (o.paperColors && warOnly && inactive) c = o.paperColors['*'] ?? c
      else if (o.paperColors) {
        const chosen = o.paperColors[group] ?? o.paperColors[local ?? side]
        c = chosen ?? (local ? c : (o.paperColors['*'] ?? c))
      }
      if (lens === 'occupation') c = tint(c, ivory, 0.57)
      if (!matches && !limit) c = tint(c, 0xdfdbcc, 0.83)
      tones[i] = c
      continue
    }
    let c = inactive ? value(neutral) : pigment(repo, group, s)
    if (inactive) c = tint(c, 0x475363, (hash(tag) % 15) / 48)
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
    let c = tones[who] ?? (paper ? ivory : 0x67788b),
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
      c = pigment(repo, tag, s)
    }
    if (block) bits |= 2
    if (idx && (tag === idx || s.data.nations[tag]?.[0] === idx)) bits |= 4
    if (land) bits |= 8
    attrs[id] = (ctrl & 65535) | (groups[who] << 16)
    shades[id] = c | (bits << 24)
  }
  if (selected.kind === 'front') {
    for (const id of [selected.track].flat())
      for (const [, a, b] of s.tracks.get(id)?.edges ?? []) {
        shades[a] |= 32 << 24
        shades[b] |= 32 << 24
      }
  }
  return { attrs, shades }
}
