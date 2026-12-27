import { clamp } from '../src/data'
import { drawContribution } from './contributionPage'
import { contributions, type ContributionItem, type ContributionLog, type Spread } from './contributions'
import type { Side } from './finaleData'
import { leftEdge, muted, tr, type PageArt } from './pageArt'
import { H, W, type Scene } from './scene'
import type { Sheet } from './sheets'

const perPage = 12

export function campSheets(
  a: PageArt,
  sides: Side[],
  title: string,
  scene: Pick<Scene, 'from' | 'to'>,
  time = () => Infinity,
): Sheet[] {
  const clock = a.repo.meta.frames.slice(scene.from - 1, scene.to).map((f) => f.hours)
  const deliveries: ContributionLog['deliveries'] = []
  const rows: ContributionItem[] = sides.map((side) => {
    const leader = a.repo.meta.factions[side]?.leader
    const ledger = a.stats.sides[side].deliveries
    if (!ledger) throw Error('Missing dated production for ' + side)
    // Pool every country and equipment type before the contribution chart ranks the alliances.
    const costs = new Float64Array(clock.length)
    for (const [i, , , , ic] of ledger) costs[i] += ic
    costs.forEach((ic, i) => {
      if (ic) deliveries.push([i, side, '', '', ic, 0, 0])
    })
    return {
      key: side,
      name: a.names[side],
      color: a.accent[side],
      image: leader ? a.flag(leader, side) : undefined,
      value: 0,
      parts: {},
    }
  })
  const pages = Math.ceil(rows.length / perPage)
  return Array.from({ length: pages }, (_, i) => {
    const page = rows.slice(i * perPage, (i + 1) * perPage)
    const label = pages === 1 ? title : `${title} · ${i + 1}/${pages}`
    const spread: Spread = { kind: 'camps', title: label, unit: 'IC', rows: [...page] }
    // The shared ledger pools off-page alliances into rest, preserving the total on every sheet.
    if (pages > 1)
      spread.rows.push({
        key: 'rest',
        name: tr('Остальные', 'Others'),
        color: '#87979e',
        value: 0,
        parts: {},
      })
    const trend = contributions({ deliveries, battles: [] }, clock, spread)
    return {
      key: i ? `camps-${i + 1}` : 'camps',
      title: label,
      camps: page.map((row) => row.name),
      width: W,
      height: H,
      draw: () => {
        a.headingText(label, leftEdge, 110, 1500)
        a.label(tr('Военный выпуск, IC', 'Military output, IC'), leftEdge, 171, 31, 650, 'left', muted)
        drawContribution(a, undefined, spread, trend, clamp((time() - 0.45) / 8, 0, 1), [])
      },
    }
  })
}
