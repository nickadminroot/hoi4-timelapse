import type { Replay } from '../src/data'
import { combineHistories, type History } from './frontHistory'
import { positions } from './staticFrontData'
import { tr } from './pageArt'

type Footprint = {
  row: History
  opponents: string
  provinces: Set<number>
  regions: Map<number, number>
}

// Count each contact province once. A long standstill and a dense recording
// must not outweigh the rest of the advance. Ignore geometry outside PvP.
function footprint(row: History, repo: Replay): Footprint {
  const provinces = new Set<number>()
  const regions = new Map<number, number>()
  const { a, b, opponents = [a, b] } = repo.series.fronts[row.track]
  const codes = row.samples[0].codes
  const stable = row.samples.every((s) => s.codes.every((k) => codes.includes(k)))
  if (stable) {
    for (const { edges } of positions(row, repo))
      for (const [, left, right] of edges) {
        provinces.add(left)
        provinces.add(right)
      }
    for (const id of provinces) {
      const region = repo.labels?.zone?.[id] || -repo.prov?.[id]?.[3]
      if (region) regions.set(region, (regions.get(region) ?? 0) + 1)
    }
  }
  return { row, opponents: JSON.stringify([[...opponents].sort(), [...codes].sort()]), provinces, regions }
}

// A small landing can be part of a much larger theatre. Measure the shared
// part against the smaller footprint, capping each region at its smaller count.
function overlap(a: Footprint, b: Footprint) {
  if (a.opponents !== b.opponents || !a.regions.size || !b.regions.size) return 0
  let common = 0
  for (const [id, count] of a.regions) common += Math.min(count, b.regions.get(id) ?? 0)
  return common / Math.min(a.provinces.size, b.provinces.size)
}

// Names only. Membership uses the imported map, never translated strings,
// campaign-specific track numbers or vanilla province/region IDs.
const headings: [RegExp, string][] = [
  [/Иберия$|Iberia$/, tr('Пиренейский полуостров', 'Iberian Peninsula')],
  [/Финляндия$|Finland$/, tr('Финляндия', 'Finland')],
  [/Франция$|France$|^Бенилюкс|^Benelux/, tr('Западный фронт', 'Western Front')],
  [
    /Польша$|Poland$|Украина$|Ukraine$|Беларусь|Belarus|Прибалтика|Baltic States|Россия$|Russia$|Московская область|Moscow Region/,
    tr('Восточный фронт', 'Eastern Front'),
  ],
  [
    /Эфиопское нагорье|Ethiopian Highlands|Огаден|Ogaden|Данакиль|Danakil|Верхний Нил|Upper Nile|Озеро Виктория|Lake Victoria/,
    tr('Восточная Африка', 'East Africa'),
  ],
  [
    /Бенгалия|Bengal|Бирма|Burma|Шан$|Shan States|Тенассерим|Tenasserim|Мандалай|Mandalay|Рангун|Rangoon/,
    tr('Бирма и Бенгалия', 'Burma and Bengal'),
  ],
  [/Магриб$|Maghreb$|Триполи$|Tripoli$|Северная Африка|North Africa/, tr('Северная Африка', 'North Africa')],
]
function title(group: Footprint[], repo: Replay) {
  const provinces = new Set(group.flatMap((f) => [...f.provinces]))
  const counts = new Map<string, number>()
  for (const id of provinces) {
    const name = repo.labels?.regions?.[repo.labels.zone?.[id] ?? 0]
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const names = [...counts].sort((a, b) => b[1] - a[1])
  const main = names.slice(0, 2).map(([name]) => name)
  if (
    main.some((name) => /^(Египет|Egypt)$/.test(name)) &&
    main.some((name) => /^(Левант|Levant)$/.test(name))
  )
    return tr('Египет и Левант', 'Egypt and the Levant')
  for (const [pattern, heading] of headings) {
    const total = names.reduce((sum, [name, n]) => sum + (pattern.test(name) ? n : 0), 0)
    if (total > provinces.size / 2) return heading
  }
  return main.join(' · ') || undefined
}

export function quickTheatres(rows: History[], repo: Replay, end: number): History[] {
  const sectors = rows.map((row) => footprint(row, repo))
  const groups = new Map(sectors.map((f) => [f, [f]]))
  const links: { a: Footprint; b: Footprint; score: number }[] = []
  for (const [i, a] of sectors.entries())
    for (const b of sectors.slice(i + 1)) {
      const score = overlap(a, b)
      if (score >= 0.2) links.push({ a, b, score })
    }
  // Strongest matches first. A chain of bordering sectors must not merge
  // distant campaigns. Every member must share a district with the group.
  for (const { a, b } of links.sort((x, y) => y.score - x.score)) {
    const left = groups.get(a)!,
      right = groups.get(b)!
    if (left === right) continue
    const group = [...left, ...right]
    if (![...a.regions.keys()].some((id) => group.every((f) => f.regions.has(id)))) continue
    for (const f of group) groups.set(f, group)
  }
  return [...new Set(groups.values())]
    .map((group) => {
      if (group.length === 1) return group[0].row
      const members = group.map((f) => f.row).sort((a, b) => a.first - b.first || a.track - b.track)
      const row = combineHistories(members, repo.clock, end)
      row.title = title(group, repo)
      return row
    })
    .sort((a, b) => a.last - b.last || a.track - b.track)
}
