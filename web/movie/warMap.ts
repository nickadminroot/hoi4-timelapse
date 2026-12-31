import { campCodes, type CampPlan } from '../src/camps'
import type { Dict, Snapshot } from '../src/data'

// The chart legend is a selection, not the list of belligerents. Include
// every camp so the ground renderer can also colour neighbouring snapshots.
// It applies the war / peace test separately for each country and date.
export function mapPalette(
  plan: CampPlan | undefined,
  legend: Dict<string>,
  snap: Snapshot,
  ink: (code: string, snap: Snapshot) => number,
) {
  const colors: Dict<number> = { '*': 0xecebdc }
  const codes = new Set(Object.keys(legend))
  if (plan) for (const code of campCodes(plan)) codes.add(code)
  for (const code of snap.localSides?.values() ?? []) codes.add(code)
  for (const code of codes) colors[code] = ink(code, snap)
  return colors
}

// A side outside the charts may be a separate camp or a local alliance
// that never joined any camp. Give each visible opponent one flag.
export function localFlags(
  plan: CampPlan | undefined,
  legend: Dict<string>,
  snap: Snapshot,
  visible: (province: number) => boolean,
) {
  const tags = new Map<string, string>()
  for (const { code, leader } of plan?.groups ?? []) tags.set(code, leader)
  for (const [tag, code] of snap.localSides ?? []) if (!tags.has(code)) tags.set(code, tag)
  const shown = new Map<string, string>()
  for (const { a, b, edges } of snap.data.fronts) {
    const sides = [a, b].filter((code) => !legend[code] && !shown.has(code) && tags.has(code))
    if (sides.length && edges.some(([, p, q]) => visible(p) || visible(q)))
      for (const code of sides) shown.set(code, tags.get(code)!)
  }
  return shown
}
