import type { Moment, Replay, Snapshot } from './data'
import { handover } from './flow'
import { eventHold, eventHours } from './eventPulse'

// Use confirmed changes of control at the city itself, not an event about
// its state or a move of the national capital. Rank by this map's VP scale.
const major = new WeakMap<Replay, number[]>()
function cities(repo: Replay) {
  let ids = major.get(repo)
  if (!ids) {
    const vp = repo.labels.vp,
      highest = vp[repo.cities[0]] || 0
    ids = repo.cities.filter((id) => vp[id] > 0 && vp[id] >= 0.3 * highest)
    major.set(repo, ids)
  }
  return ids
}
export function captures(repo: Replay, from: Snapshot, to: Snapshot, ids = cities(repo)) {
  if (from.stamp.run !== to.stamp.run) return []
  const peace = handover(repo, to)
  return ids.filter((id) => {
    const a = from.controller[id],
      b = to.controller[id]
    return a && b && a !== b && !peace(a, b)
  })
}

// Three previous saves are guaranteed to be loaded even after a seek.
// When saves are unusually close, fit the fade into this known window.
export function recentCaptures(repo: Replay, m: Moment, filter: string) {
  const changes: { id: number; label: string; age: number; left: number }[] = []
  const seen = new Set<number>()
  for (let i = m.left.i; i > 0 && i > m.left.i - 3; i--) {
    const age = (m.clock - repo.clock[i]) / eventHours
    if (age >= eventHold || repo.meta.frames[i - 1].run !== m.left.stamp.run) break
    const a = repo.at(repo.clock[i - 1])?.left,
      b = repo.at(repo.clock[i])?.left
    if (!a || !b) break
    const hold = Math.min(eventHold, ((repo.clock[i + 3] ?? Infinity) - repo.clock[i]) / eventHours)
    for (const id of captures(repo, a, b)) {
      if (seen.has(id) || b.controller[id] !== m.left.controller[id]) continue
      seen.add(id)
      const tag = repo.codes[b.controller[id]],
        from = repo.codes[a.controller[id]]
      if (filter && ![tag, from, b.data.nations[tag]?.[0], a.data.nations[from]?.[0]].includes(filter))
        continue
      changes.push({ id, label: `${repo.city(id)} → ${repo.name(tag, b)}`, age, left: hold - age })
    }
  }
  return changes
}
