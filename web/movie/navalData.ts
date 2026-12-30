import type { Dict } from '../src/data'

// Quantity coverage is independent of the availability of an IC price.
export type NavalCount = {
  units?: number
  unitsEstimated?: boolean
  unitsLower?: boolean
}

// Sparse IC breakdown. Country keys are tags, class keys are shared by all charts.
type NavalTotal = NavalCount & {
  value: number | null
  estimated: boolean
  lower: boolean
  classUnits?: Dict<NavalCount>
  countryUnits?: Dict<NavalCount>
  unpriced?: number
  classes: Dict<number>
  countries: Dict<number>
}
export type NavalMetric = NavalTotal & {
  byCountry: Dict<Dict<number>> // tag -> class -> IC
  annual: Dict<NavalTotal> // by calendar year, empty for final snapshots
}
export type NavalData = Record<
  import('./finaleData').Side,
  {
    fleet?: Fleet
    output: NavalMetric // new construction including convoys, excluding repairs and refits
    owned: NavalMetric // active and reserve ships on the final save, no convoys
    lost: NavalMetric // confirmed ship losses, no convoys
    repairs: NavalMetric
    refits: NavalMetric
    convoyStart?: number | null
    convoyLost: NavalMetric
    convoyOwned: NavalMetric
  }
>

// Only a reconciled journal can identify losses from the opening and built cohorts.
export type Fleet = {
  matched: boolean
  arrivals: Dict<number>
  classes: Dict<{
    start: number
    extra: number
    sunk?: number
    lostIC?: number | null
    liveIC?: number | null
  }>
}
