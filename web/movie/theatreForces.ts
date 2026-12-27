import { empty, type Counts } from '../src/data'
import type { FrontTheatre } from './scene'

// Ground, guns, armour, aircraft (IC / unpriced pairs), then quantities.
export type Inventory = [number, number, number, number, number, number, number, number, number, number]
type Posting = {
  soldiers: number
  divisions: number
  supply_need: number
  supply_met: number
  supply_gap: number
  stock: [...Inventory, issued: number, aircraft: number]
  tags: Record<string, number>
}
type Locations = Record<number, Record<string, Posting>>
export type Deployments = Record<number, { lines: Locations; areas: Locations }>

// An area holds only the reserves. Its eligible lines remain individually
// addressable, even on days when two lines are open at once.
export function deployment(
  data: Deployments | undefined,
  n: number,
  codes: string[],
  tracks: number[],
  area?: FrontTheatre,
) {
  const frame = data?.[n]
  if (!frame && area == null) return
  const sources = tracks.map((id) => frame?.lines[id])
  if (area) {
    sources.push(frame?.areas[area.tracks[0]])
    for (const id of area.tracks) {
      const line = frame?.lines[id]
      if (line && !tracks.includes(id) && codes.every((code) => line[code])) sources.push(line)
    }
  }
  const tags = codes.map(() => new Map<string, number>())
  const inventory = codes.map(() => Array(12).fill(0) as Posting['stock'])
  const sides = codes.map((code, j) => {
    const side: Counts = { ...empty, supply_need: 0, supply_met: 0, supply_gap: 0 }
    const items = inventory[j]
    for (const source of sources) {
      const row = source?.[code]
      if (!row) throw Error(`Missing deployment for ${code} at frame ${n}`)
      for (const field of ['soldiers', 'divisions', 'supply_need', 'supply_met', 'supply_gap'] as const)
        side[field] += row[field]
      row.stock.forEach((value, i) => (items[i] += value))
      for (const [tag, men] of Object.entries(row.tags)) tags[j].set(tag, (tags[j].get(tag) ?? 0) + men)
    }
    ;[side.field_artillery, side.tanks, side.issued_units, side.planes] = items.slice(8)
    return side
  })
  return { sides, inventory, tags }
}
