export type DesignKind = 'division' | 'tank' | 'air' | 'ship'
export type DesignUnit = { type: string; label: string; count: number }
export type DesignModule = { slot: string; slotLabel: string; type: string; label: string }
export type FormationGroup = {
  width: number | null
  height: number | null
  cells: { x: number; y: number; type: string; label: string }[]
}
export type Formation = {
  frame: number
  date: string
  divisions: number
  grid: { line: FormationGroup; support: FormationGroup; regimental: FormationGroup | null } | null
  stats: Record<
    | 'width'
    | 'hp'
    | 'manpower'
    | 'supply'
    | 'people'
    | 'strength'
    | 'organisation'
    | 'softAttack'
    | 'hardAttack'
    | 'airAttack'
    | 'defense'
    | 'breakthrough'
    | 'ic',
    number | null
  > & { maxOrganisation?: number | null }
}
export type DesignSlot = {
  slot: string
  slotLabel: string
  row: number
  col: number
  required: boolean
  type: string | null
  label: string | null
}
export type DesignStat = {
  key: string
  label: string
  value: number
  unit: string
  source: 'line' | 'base' | 'adjusted'
}
export type DesignStage = {
  effects?: { frame: number; battle?: Record<string, number> }
  formation?: Formation
  slots?: DesignSlot[]
  upgrades?: { type: string; label: string; level: number }[]
  stats?: DesignStat[]
  revision: number
  model: number
  creator: string | null
  name: string
  first: number
  last: number
  from: string
  to: string
  line: DesignUnit[]
  support: DesignUnit[]
  modules: DesignModule[]
  // Distinct divisions/ships observed in combat or peak equipment with fighting units.
  combat: number | null
  // Distinct divisions seen in combat in both this and the preceding stage.
  shared: number | null
  // IC integrated over observed intervals, peak occupied factories or dockyards.
  ic: number | null
  // Completed items over the same period. A null split on legacy exports
  // means new builds and conversions could not be distinguished.
  produced: number | null
  converted: number | null
  estimatedProduction: boolean
  factories: number | null
  // New hulls first seen during this interval, excluding refits.
  hulls: number | null
}
export type DesignSeries = {
  id: string
  kind: DesignKind
  tag: string
  side: 'F:A' | 'F:B' | null
  title: string
  stages: DesignStage[]
}
export type DesignData = { series: DesignSeries[]; picks: string[]; art?: Record<string, string> }
