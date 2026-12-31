import { fmt } from '../src/data'
import { raidIcon, raidLabel, type Raid } from '../src/raids'
import { damage, keys, silhouette, historyPage, type IndustryHistory } from './bombingHistory'
import { enter, hair, ink, mix, muted, tr, type PageArt, type Section } from './pageArt'
import { face } from './sidebar'

type Operation = Raid & { a: string; b: string }
type Link = [string, string, number]
export type Bombing = {
  history?: IndustryHistory[]
  raids: Operation[]
  flows: Link[]
  types: number[]
  regions: [number, number][]
}
const palette = ['#225d7e', '#bb572d', '#708b81', '#826196', '#ac8232', '#727e87']
const paints = ['#237361', '#bf8928', '#b63a32']
const other = '*'
const unknown = '?'

// Reduce each bank independently. Small flows remain in the diagram, including
// mixed-source intervals where the journal does not identify one attacker.
export function bombingFlows(flows: Link[]) {
  const total = flows.reduce((n, f) => n + f[2], 0)
  function rankBank(column: 0 | 1) {
    const byTag = new Map<string, number>()
    for (const flow of flows) {
      const tag = flow[column] || unknown
      byTag.set(tag, (byTag.get(tag) ?? 0) + flow[2])
    }
    const rank = [...byTag].sort((a, b) => b[1] - a[1])
    const named = rank
      .filter(([tag, v]) => tag !== unknown && v >= total * 0.01)
      .slice(0, byTag.has(unknown) ? 4 : 5)
    if (rank.length > named.length + (byTag.has(unknown) ? 1 : 0))
      named.push([other, total - named.reduce((s, p) => s + p[1], 0) - (byTag.get(unknown) ?? 0)])
    if (byTag.has(unknown)) named.push([unknown, byTag.get(unknown)!])
    return named
  }
  const ranks = [rankBank(0), rankBank(1)]
  // Use one scale for both ends of every ribbon, including the residual group.
  const h = 372,
    heightBudget = h - 54 * (Math.max(1, ...ranks.map((r) => r.length)) - 1)
  const scale = total ? heightBudget / total : 0
  function bank(named: [string, number][]) {
    const spacing = named.length > 1 ? (h - heightBudget) / (named.length - 1) : 0
    let y = 207 + (named.length === 1 ? (h - heightBudget) / 2 : 0)
    return named.map(([tag, value], i) => {
      const height = scale * value
      const node = { tag, value, y, height, scale, at: y, color: palette[i] }
      y += height + spacing
      return node
    })
  }
  const source = bank(ranks[0]),
    target = bank(ranks[1])
  const index = (bank: typeof source, tag: string) =>
    bank.find((n) => n.tag === (tag || unknown)) ?? bank.find((n) => n.tag === other)!
  const links = []
  for (const a of source)
    for (const b of target) {
      const value = flows.reduce(
        (n, [s, t, v]) => (index(source, s) === a && index(target, t) === b ? n + v : n),
        0,
      )
      if (!value) continue
      links.push({
        from: a.at,
        to: b.at,
        left: a.scale * value,
        right: b.scale * value,
        color: a.color,
        value,
      })
      a.at += a.scale * value
      b.at += b.scale * value
    }
  return { total, source, target, links }
}

function compact(value: number) {
  return value >= 1e6
    ? (value / 1e6).toFixed(2).replace('.', tr(',', '.')) + tr(' млн', 'M')
    : value >= 10000
      ? fmt(Math.round(value / 1000)) + tr(' тыс.', 'k')
      : fmt(Math.round(value))
}
function outcome(r: Operation) {
  return r.result === 'failure' ? 2 : r.result === 'limited_success' ? 1 : 0
}

export function bombingSection(a: PageArt, data?: Bombing): Section {
  if (!data || (!data.raids.length && !data.flows.length && !data.history?.length))
    return { seconds: 0, draw: () => {}, sheets: () => [] }
  const { total, source, target, links } = bombingFlows(data.flows)
  const { raids, regions, types } = data
  const counts = [0, 0, 0]
  for (const r of raids) counts[outcome(r)]++
  const group = new Map<string, Operation[]>()
  for (const r of raids) {
    if (!group.has(r.raidType)) group.set(r.raidType, [])
    group.get(r.raidType)!.push(r)
  }
  const ranked = [...group.values()].sort((l, r) => r.length - l.length)
  const groups = ranked.length > 5 ? [...ranked.slice(0, 4), ranked.slice(4).flat()] : ranked
  const title = tr('Стратегические бомбардировки и налёты', 'Strategic bombing and raids')
  function draw(t: number) {
    const c = a.c
    a.label(title, 76, 73, 57, 800, 'left', ink, 1110, face, -1.6)
    if (total) {
      a.label(
        tr('Потери прочности в ценах строительства', 'Industrial health lost at construction cost'),
        1836,
        44,
        23,
        600,
        'right',
        muted,
      )
      a.label(
        fmt(Math.round(total)) + ' ' + tr('строит. IC', 'construction IC'),
        1836,
        88,
        42,
        770,
        'right',
        ink,
        580,
        face,
      )
      a.line(76, 127, 1840, 127)
      a.small(tr('Кто нанёс удар', 'Attackers'), 85, 164)
      a.small(tr('Цели', 'Targets'), 1088, 164, 'right')
      a.small(tr('Воздушные регионы', 'Air regions'), 1179, 164)
      const reveal = enter(t, 0.35, 2.2)
      c.save()
      c.beginPath()
      c.rect(320, 197, 538 * reveal, 405)
      c.clip()
      for (const l of links) {
        const x = 331,
          r = 847
        c.beginPath()
        c.moveTo(x, l.from)
        c.bezierCurveTo(593, l.from, 585, l.to, r, l.to)
        c.lineTo(r, l.to + l.right)
        c.bezierCurveTo(585, l.to + l.right, 593, l.from + l.left, x, l.from + l.left)
        c.closePath()
        c.fillStyle = l.color + 'ac'
        c.fill()
        if (l.left > 3) {
          c.strokeStyle = '#fffdfbaf'
          c.lineWidth = 1
          c.stroke()
        }
      }
      c.restore()
      for (const [j, nodes] of [source, target].entries())
        for (const node of nodes) {
          const left = !j,
            align = left ? 'left' : 'right',
            x = left ? 85 : 1088,
            y = node.y + node.height / 2
          const tag = node.tag,
            flag = tag !== other && tag !== unknown && a.flag(tag, '')
          const name =
            tag === other
              ? tr('Остальные', 'Others')
              : tag === unknown
                ? tr('Без разбивки', 'Unattributed')
                : a.repo.name(tag)
          a.layer(enter(t, left ? 0.13 : 1.48, 0.63), 0, 0, () => {
            a.bar(left ? 320 : 847, node.y, 11, Math.max(1, node.height), left ? node.color : ink)
            if (flag) a.flagMark(flag, left ? x : x - 41, y - 12, 41)
            a.label(
              name,
              x + (flag ? (left ? 51 : -51) : 0),
              y - 12,
              24,
              680,
              align,
              ink,
              flag ? 170 : 220,
            )
            a.label(compact(node.value), x, y + 16, 25, 760, align, left ? node.color : muted)
          })
        }
      a.line(1132, 155, 1132, 600)
      const top = regions.slice(0, 6)
      for (const [i, [region, v]] of top.entries()) {
        const y = 207 + i * 70,
          h = 14
        a.label(
          a.repo.labels.regions?.[region] ?? String(region),
          1180,
          y,
          26,
          640,
          'left',
          ink,
          482,
        )
        a.label(compact(v), 1836, y, 26, 750, 'right')
        a.bar(1181, y + 21, 654, h, hair)
        a.bar(
          1181,
          y + 21,
          ((654 * v) / top[0][1]) * enter(t, 1.6 + i * 0.16, 1.4),
          h,
          mix('#ad4228', '#d69c51', i / 6),
        )
      }
      const names = [
        tr('Фабрики', 'Civilian factories'),
        tr('Военные заводы', 'Military factories'),
        tr('Верфи', 'Dockyards'),
      ]
      let cursor = 80
      for (const [i, value] of types.entries()) {
        const w = (value / total) * 1756
        a.bar(cursor, 642, w * enter(t, 1.7 + i * 0.18, 1.45), 22, damage[i])
        cursor += w
        const x = [91, 706, 1442][i]
        silhouette(a, keys[i], x + 12, 695, 31, damage[i])
        a.label(
          `${names[i]}   ${compact(value)}   ·   ${fmt((value / total) * 100, 1)}%`,
          x + 40,
          696,
          26,
          690,
          'left',
          ink,
          i === 2 ? 337 : 560,
        )
      }
    }
    if (!raids.length) return
    a.layer(enter(t, 2.35, 1), 0, total ? 0 : -310, () => {
      a.line(76, 739, 1840, 739)
      const cx = 203,
        cy = 896,
        radius = 100
      let angle = -Math.PI / 2
      const outcomes = [
        tr('Успешных', 'Successful'),
        tr('Частично', 'Partial'),
        tr('Неудачных', 'Failed'),
      ]
      for (const [i, n] of counts.entries()) {
        const sweep = (n / raids.length) * 2 * Math.PI
        if (sweep) {
          c.beginPath()
          c.arc(cx, cy, radius, angle, angle + sweep * enter(t, 2.55, 1.8))
          c.strokeStyle = paints[i]
          c.lineWidth = 24
          c.stroke()
          angle += sweep
        }
        const y = 837 + i * 58
        a.bar(375, y - 12, 9, 24, paints[i])
        a.label(String(n), 409, y, 32, 750, 'left', paints[i])
        a.label(outcomes[i], 482, y, 26, 600, 'left', ink, 165)
      }
      a.label(fmt(raids.length), cx, cy - 15, 61, 800, 'center', ink, 145, face)
      a.label(tr('налётов', 'raids'), cx, cy + 34, 25, 670, 'center')
      const height = Math.min(74, 270 / groups.length)
      a.line(665, 785, 665, 1017)
      for (const [i, items] of groups.entries()) {
        const op = items[0],
          y = 895 + height * (i - (groups.length - 1) / 2),
          key = raidIcon(op.raidType)
        const mixed = items.some((r) => r.raidType !== op.raidType)
        const flag = !mixed && items.every((r) => r.a === op.a) && a.flag(op.a, '')
        if (flag) a.flagMark(flag, 703, y, 49)
        const name = mixed ? tr('Остальные', 'Others') : raidLabel(a.repo, op, true)
        a.label(name, 770, y, 26, 700, 'left', ink, 292)
        a.label(fmt(items.length), 1121, y, 27, 750, 'right')
        const pitch = Math.min(52, 677 / items.length)
        if (pitch >= 19) {
          items.forEach((item, j) =>
            a.layer(enter(t, 2.85 + i * 0.18 + (1.9 * j) / items.length, 0.5), 0, 0, () =>
              silhouette(
                a,
                mixed ? 'raid' : key,
                1152 + pitch * (j + 0.5),
                y,
                Math.min(pitch * 0.8, 37),
                paints[outcome(item)],
              ),
            ),
          )
        } else {
          let x = 1152
          for (const [j, color] of paints.entries()) {
            const n = items.filter((r) => outcome(r) === j).length
            a.bar(x, y - 9, pitch * n * enter(t, 3, 0.9), 18, color)
            x += pitch * n
          }
        }
      }
    })
  }
  const history = data.history?.length ? historyPage(a, data.history, raids) : undefined
  const first = total || raids.length ? 18 : 0
  return {
    seconds: first + (history ? 20 : 0),
    draw(t) {
      if (!history) draw(t)
      else if (t < first) a.layer(enter(first - t, 0, 0.52), 0, 0, () => draw(t))
      else a.layer(enter(t - first, 0, 0.52), 0, 0, () => history.draw(t - first))
    },
    sheets: () => [
      ...(first
        ? [
            {
              title,
              width: 1920,
              height: 1080,
              key: 'bombing',
              draw: () => draw(Infinity),
            },
          ]
        : []),
      ...(history
        ? [
            {
              title: history.title,
              width: 1920,
              height: 1080,
              key: 'bombing-history',
              draw: () => history.draw(Infinity),
            },
          ]
        : []),
    ],
  }
}
