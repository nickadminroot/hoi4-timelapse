import { fmt } from '../src/data'
import type { Pocket } from '../src/episodes'
import { language, plural } from '../src/i18n'

type Estimate = { people: number | null; ic: number | null; partial?: boolean }
type Fact = { tank: boolean | null; lost?: Estimate; drop?: Estimate }
export type PocketUnits = Record<number, Record<number, Fact>>

export function pocketLosses(
  units: PocketUnits,
  ep: Pocket,
  roster: Pocket['roster'],
  frame: number,
  start: number,
  end: number,
  lost: number,
  inferred: boolean,
) {
  const sighting = (id: number, n: number) => units[n]?.[id]
  const tanks = roster.filter((u) => sighting(u.id, inferred ? frame - 1 : frame)?.tank).length
  let destroyed = 0,
    lostTanks = 0,
    people = 0,
    ic = 0,
    peopleGap = false,
    priceGap = false,
    samples = 0
  const add = (v?: Estimate) => {
    samples++
    peopleGap ||= v?.people == null
    priceGap ||= v?.ic == null || !!v.partial
    people += v?.people ?? 0
    ic += v?.ic ?? 0
  }
  for (const u of ep.roster) {
    // Count declines only while inside, through the first observation back
    // with friendly forces. Never infer a wipeout from the end of a clip.
    const last = Math.min(end, u.until == null ? end : u.until - (u.status === 'out' ? 0 : 1))
    for (let n = Math.max(u.first, start); n < last; n++) add(sighting(u.id, n)?.drop)
    if (!lost || u.status !== 'lost' || u.until == null || u.until > end || u.until < start) continue
    const final = sighting(u.id, u.until - 1)
    if (final?.tank) lostTanks++
    destroyed++
    add(final?.lost)
  }
  if (lost !== destroyed) add()
  const observed = (v: number, gap: boolean) => (!samples || (gap && !v) ? null : v)
  return {
    tanks,
    lostTanks,
    people: observed(people, peopleGap),
    ic: observed(ic, priceGap),
    peopleGap,
    priceGap,
  }
}

export function divisionCount(n: number, tanks: number) {
  if (language !== 'ru')
    return `${fmt(n)} ${n === 1 ? 'division' : 'divisions'}` + (tanks ? ` (${fmt(tanks)} armored)` : '')
  const form = (v: number, one: string, few: string, many: string) =>
    plural.select(v) === 'one' ? one : plural.select(v) === 'few' ? few : many
  const count = `${fmt(n)} ${form(n, 'дивизия', 'дивизии', 'дивизий')}`
  return tanks ? `${count} (${fmt(tanks)} ${form(tanks, 'танковая', 'танковые', 'танковых')})` : count
}

export function lossText(estimate: ReturnType<typeof pocketLosses>) {
  const { people, ic, peopleGap, priceGap } = estimate
  if (people == null && ic == null) return language === 'ru' ? 'Потери неизвестны' : 'Losses unknown'
  const n = (v: number | null, gap: boolean) => (gap && v != null ? '≥' : '') + fmt(v)
  return `${language === 'ru' ? 'Потери' : 'Losses'} ≈ ${n(people, peopleGap)} ${language === 'ru' ? 'чел.' : 'men'}  ·  ${n(ic, priceGap)} IC`
}
