import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { Replay, Snapshot, empty, type Frame, type Campaign, type Raster } from '../src/data'

// Use the browser's actual regrouping and series lookups, including cached
// frames. This test reads published campaign files only. No Steam dependency.
const folder = process.env.REPLAY_INDEX
test.skip(!folder, 'Set REPLAY_INDEX to a compiled campaign directory')
for (const km of [1000, 1, 50000])
  test(`all dates and both indexes conserve ground forces at ${km} km`, () => {
    test.setTimeout(240000)
    const source = (key: string) =>
      JSON.parse(gunzipSync(readFileSync(join(folder!, key + '.gz'))).toString())
    const c = JSON.parse(readFileSync(join(folder!, 'campaign.json'), 'utf8')) as Campaign
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { hash: `#km=${km}` } })
    const r = new Replay(
      c,
      source('meta'),
      source('atlas'),
      source('labels'),
      source('series'),
      {} as Raster,
      {},
      source('frames/1'),
    )
    const baseKeys = ['divisions', 'soldiers', 'required', 'tanks', 'field_artillery']
    const keys = baseKeys.concat(r.series.groundKeys || [])
    let all = 0
    for (let i = 0; i < c.count; i++) {
      const data = source('frames/' + (i + 1)) as Frame
      const snap = new Snapshot(data, r)
      const map = new Map<string, number[]>()
      const wings = new Map<string, number[]>()
      let front = 0,
        stationary = 0,
        declared = 0
      for (const u of snap.origin) {
        if (u[9] && u[3]) {
          const id = `f${u[3]}/${u[2]}`
          const row = wings.get(id) || r.series.airKeys!.map(() => 0)
          if (!u[15]) throw Error(`aircraft by mission missing in ${i + 1}`)
          for (let j = 0; j < row.length; j++) row[j] += u[15][j]
          wings.set(id, row)
        }
        declared += u[4]
        if (!u[4]) continue
        const af = u[3] && u[13] <= km ? u[3] : 0
        const id = af ? `f${af}/${u[2]}` : `g${r.district(u[0])}/${u[2]}`
        let row = map.get(id)
        if (!row) {
          row = keys.map(() => 0)
          map.set(id, row)
        }
        for (let j = 0; j < 5; j++) row[j] += u[4 + j] as number
        if (u[14]) for (let j = 0; j < u[14].length; j++) row[j + 5] += u[14][j]
      }
      const check = (id: string, values: typeof empty, graph: (k: string) => number | null) => {
        const row = map.get(id)
        for (let j = 0; j < keys.length; j++) {
          const key = keys[j],
            expected = row?.[j] || 0,
            actual = graph(key)
          if (
            actual === null ||
            Math.abs(actual - expected) > 1e-5 ||
            Math.abs((values[key] ?? 0) - expected) > 1e-5
          )
            throw Error(
              `save ${i + 1}, ${id}, ${key}: expected ${expected}, series ${actual}, map ${values[key]}`,
            )
        }
        map.delete(id)
      }
      for (const f of snap.tracks.values())
        for (const side of [f.a, f.b]) {
          const totals = f.totals[side]
          front += totals.divisions
          check(`f${f.id}/${side}`, totals, (k) => r.atIndex(side, k, i, f.track))
          const id = `f${f.id}/${side}`
          for (const [j, k] of r.series.airKeys!.entries()) {
            const actual = r.atIndex(side, k, i, f.track),
              expected = wings.get(id)?.[j] || 0
            if (
              actual === null ||
              Math.abs(actual - expected) > 1e-5 ||
              Math.abs((totals[k] ?? 0) - expected) > 1e-5
            )
              throw Error(
                `save ${i + 1}, ${id}, ${k}: expected ${expected}, series ${actual}, map ${totals[k]}`,
              )
          }
          wings.delete(id)
          if (totals.planes !== r.atIndex(side, 'planes', i, f.track)) throw Error(`air totals at ${i + 1}`)
        }
      for (const { code, district, n } of snap.garrisons.values()) {
        stationary += n.divisions
        check(`g${district}/${code}`, n, (k) => r.garrison(code, district, k, i))
      }
      if (map.size || wings.size || front + stationary !== declared)
        throw Error(
          `save ${i + 1}: ${front} + ${stationary} != ${declared}, unmatched ${Array.from(map.keys())}`,
        )
      const countries = Object.keys(r.series.values).reduce(
        (n, k) => n + (k.startsWith('F:') ? 0 : r.atIndex(k, 'divisions', i) || 0),
        0,
      )
      if (declared !== countries)
        throw Error(`save ${i + 1}: country series ${countries} vs. all groups ${declared}`)
      all += declared
    }
    expect(all).toBeGreaterThan(0)
    console.log(`${c.id}: checked ${all} divisions across ${c.count} saves at ${km} km`)
  })
