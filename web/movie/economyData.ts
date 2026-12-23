// One entry per save at first + index. Null means unknown or outside membership.
export type EconomyCurve = (number | null)[]
export type ResourceSeries = {
  demand: EconomyCurve
  supplied: EconomyCurve
  missing: EconomyCurve
  // Active military factories and dockyards on lines short of this input.
  mil: EconomyCurve
  dock: EconomyCurve
  totals: Record<'demand' | 'supplied' | 'missing' | 'mil' | 'dock', number | null>
}
export type EconomySeries = {
  civ: EconomyCurve
  mil: EconomyCurve
  dock: EconomyCurve
  // IC per day and cumulative IC. Repairs are separate from construction.
  buildRate: EconomyCurve
  repairRate: EconomyCurve
  built: EconomyCurve
  repaired: EconomyCurve
  // Stock, capacity, and last 24 hours of recorded production and consumption.
  fuel: EconomyCurve
  maxFuel: EconomyCurve
  gain: EconomyCurve
  use: EconomyCurve
  // Deduplicate lines short of more than one input.
  shortMil: EconomyCurve
  shortDock: EconomyCurve
  resources: Record<string, ResourceSeries>
  // Integrals over the selected interval, in days times the snapshot unit.
  totals: Record<
    'civ' | 'mil' | 'dock' | 'built' | 'repaired' | 'gain' | 'use' | 'shortMil' | 'shortDock',
    number | null
  >
}
export type EconomySide = EconomySeries & {
  countries: Record<string, EconomySeries>
  leaders: Record<'industry' | 'construction' | 'fuel' | 'shortages', string[]>
}
export type EconomyData = {
  first: number
  hours: number[]
  resources: Record<string, { ru: string; en: string; energy: boolean }>
  sides: Record<'F:A' | 'F:B', EconomySide>
}
