import type { Counts } from './data'

// Same order as Series.postings. Repeated pairs in a posting are stored once.
export type SupplyData = { runs?: number[][] }
export const supplyKey = 'supply_ratio'
export function addSupply(n: Counts, run: number[] | undefined, frame: number) {
  if (!run) return
  const i = run.length === 2 ? 0 : frame * 2
  const need = run[i],
    met = run[i + 1]
  if (!(need >= 0 && met >= 0 && met <= need * 100000)) {
    n.supply_gap = 1
    return
  }
  n.supply_need = (n.supply_need || 0) + need
  n.supply_met = (n.supply_met || 0) + met / 100000
}
export function supplyRatio(n: Partial<Counts>): number | null {
  const { supply_gap, supply_met, supply_need } = n
  return supply_gap || supply_met == null || !supply_need
    ? null
    : Math.min(100, (100 * supply_met) / supply_need)
}
export function mixSupply(a: Partial<Counts>, b: Partial<Counts>, t: number) {
  if (!t || t >= 1) return supplyRatio(t ? b : a)
  if (supplyRatio(a) == null || supplyRatio(b) == null) return null
  return supplyRatio({
    supply_need: a.supply_need! * (1 - t) + b.supply_need! * t,
    supply_met: a.supply_met! * (1 - t) + b.supply_met! * t,
  })
}
