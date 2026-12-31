import type { Occurrence, Replay } from './data'
import { msg } from './i18n'
import type { Sign } from './symbols'

export type Raid = {
  id: number
  hours: number
  province: number
  sourceProvince?: number
  sourceTag?: string
  sourceType?: string
  raidType: string
  result: 'success' | 'limited_success' | 'critical_success' | 'failure'
}

export function raidPlace(r: Replay, e: Occurrence) {
  if (e.raid?.province && r.prov[e.raid.province]) return r.city(e.raid.province)
  return e.state ? r.state(e.state) : ''
}
export function raidOutcome(result: Raid['result']) {
  return {
    success: msg.raidSuccess,
    failure: msg.raidFailure,
    limited_success: msg.raidLimited,
    critical_success: msg.raidCritical,
  }[result]
}
export function raidIcon(kind: string): Sign {
  return kind.includes('nuclear') ? 'radiation' : 'raid'
}
export function raidLabel(r: Replay, raid: Raid, compact = false) {
  const name = r.labels.terms?.['raid_type_' + raid.raidType]
  const short: Record<string, string> = {
    nuclear_strike: msg.raidNuclear,
    oilfield_raid: msg.raidOil,
    JAP_pearl_harbor_strike: msg.raidPearl,
    CHI_great_wall_raid_land: msg.raidWall,
    PRC_probe_border_defenses_raid: msg.raidBorder,
  }
  if (compact && short[raid.raidType]) return short[raid.raidType]
  return name || short[raid.raidType] || msg.raid
}
