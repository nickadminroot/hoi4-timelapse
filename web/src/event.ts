import { raidLabel, raidPlace, raidOutcome } from './raids'
import { msg } from './i18n'
import type { Occurrence } from './data'
import { short } from './common'
import type { Player } from './player'
export const eventTypes: Record<string, string> = {
  raid: msg.raid,
  overrun: msg.overrun,
  loss: msg.battleLoss,
  pocket_siege: msg.pocket,
  naval_battle: msg.eventNavalBattle,
  camp_change: msg.campSwitch,
  faction_join: msg.joinedFaction,
  faction_leave: msg.leftFaction,
  war_start: msg.hostilitiesBegan,
  war_end: msg.hostilitiesEnded,
  capital_lost: msg.capitalStateLost,
  capital_return: msg.capitalRetaken,
  capital_control: msg.capitalChangedHands,
  capital_move: msg.capitalRelocated,
  territory_gain: msg.territoryChangedHands,
  territory_return: msg.territoryRetaken,
  front_open: msg.newFront,
  front_close: msg.frontClosed,
  front_peak: msg.peakFrontStrength,
}
export function eventName(p: Player, e: Occurrence) {
  if (e.raid)
    return [raidLabel(p.repo, e.raid), raidPlace(p.repo, e), raidOutcome(e.raid.result)]
      .filter(Boolean)
      .join(' · ')
  const name = (k: string) => short(p.repo.name(k))
  return `${eventTypes[e.kind] || e.kind} · ${e.state ? p.repo.state(e.state) : [name(e.a), e.b && name(e.b)].filter(Boolean).join(e.kind.includes('faction') || e.kind === 'camp_change' ? ' → ' : ' × ')}`
}
