import type { Dict } from '../src/data'

// Sparse IC breakdown. Country keys are tags, class keys are shared by all charts.
type NavalTotal = {
  value: number | null
  estimated: boolean
  lower: boolean
  units?: number // physical count, including vessels with no price
  unpriced?: number
  classes: Dict<number>
  countries: Dict<number>
}
export type NavalMetric = NavalTotal & {
  byCountry: Dict<Dict<number>> // tag -> class -> IC
  annual: Dict<NavalTotal> // by calendar year, empty for final snapshots
}
export type NavalData = Record<
  'F:A' | 'F:B',
  {
    output: NavalMetric // new construction including convoys, excluding repairs and refits
    owned: NavalMetric // active and reserve ships on the final save, no convoys
    lost: NavalMetric // confirmed ship losses, no convoys
    repairs: NavalMetric
    refits: NavalMetric
    convoyLost: NavalMetric
    convoyOwned: NavalMetric
  }
>
