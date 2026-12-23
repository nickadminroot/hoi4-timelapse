import { useEffect, useState } from 'react'
import { api, matches, request } from './data'
import { language } from './i18n'
import type { DesignKind, DesignStage } from './designData'
import type { Player } from './player'

type Sample = [
  frame: number,
  fielded: number | null,
  combat: number | null,
  factories: number | null,
  ic: number | null,
  produced: number | null,
  converted: number | null,
  estimated: boolean | null,
]
export type Version = DesignStage & {
  id: string
  kind: DesignKind
  tag: string
  title: string
  side: 'F:A' | 'F:B' | null
  previous: string | null
  fieldPrevious: string | null
  transferred: number | null
  link: 'template' | 'transfer' | 'parent' | 'model' | null
  sameLayout: boolean
  substantial: boolean
  player: boolean
  fielded: number | null
  samples: Sample[]
}
export type History = {
  run: number
  first: number
  last: number
  frames: [number, string, number][]
  versions: Record<string, Version>
  paths: string[][]
  fieldPaths: string[][]
  players: {
    source: 'unknown' | 'lobby' | 'reviewed' | 'countries'
    seats: Record<string, [number, number, number][]>
    periods: Record<string, [number, number][]>
    assignments: { number: number; spans: [number, number, string][] }[]
  }
  movie: { budget: number; seconds: number; picks: { id: string; seconds: number; stages: string[][] }[] }
  detailed?: boolean
  art?: Record<string, string>
}
export type Lineage = { id: string; versions: Version[]; featured: boolean }
export const kinds = ['division', 'tank', 'air', 'ship'] as const

export function countryHistory(report: History, code: string, deployed = false) {
  const players = Object.keys(report.players.periods)
  const countries = new Set([...players, ...Object.values(report.versions).map((d) => d.tag)])
  const featured = new Set(report.movie.picks.flatMap((p) => p.stages.flat()))
  const rows = Object.values(report.versions).filter((d) => d.tag === code)
  const filmCount = report.movie.picks.filter((p) => report.versions[p.stages[0][0]].tag === code).length
  const source = deployed
    ? [...report.fieldPaths, ...report.paths.filter((ids) => report.versions[ids[0]].kind !== 'division')]
    : report.paths
  const paths = source
    .filter((ids) => report.versions[ids[0]].tag === code)
    .map((ids) => {
      const versions = ids.map((id) => report.versions[id])
      const selected = report.movie.picks.some((p) => p.stages.every((group) => ids.includes(group[0])))
      const weight = Math.max(...versions.map((v) => v.combat || 0))
      const cost = versions.reduce((n, v) => n + (v.ic ?? 0), 0)
      const score =
        Math.log1p(cost) + Math.log1p(weight) + Math.log1p(Math.max(...versions.map((v) => v.hulls ?? 0)))
      return { id: ids.at(-1)!, versions, featured: selected, score }
    })
    .sort(
      (a, b) =>
        Number(b.featured) - Number(a.featured) ||
        Number(b.versions.length > 1) - Number(a.versions.length > 1) ||
        b.score - a.score ||
        (b.versions[0].fielded ?? 0) - (a.versions[0].fielded ?? 0),
    )
  return { players, countries, rows, paths, featured, filmCount }
}

// One history per campaign and branch. Changing date, country or type does
// not start a new scan through the tape. Discard a late answer after a rollback.
export function useEvolution(p: Player, active: boolean) {
  const [state, set] = useState<{ url: string; data?: History; error?: string; busy?: boolean }>()
  const anchor = p.repo.plan?.anchor
  const url = active
    ? api(
        p.repo.c,
        `evolution/${p.runFirst}?lang=${language}` + (anchor ? `&camps=${encodeURIComponent(anchor)}` : ''),
      )
    : ''
  const current = state?.url === url ? state : undefined
  function load(details = false) {
    set({ url, data: current?.data, busy: true })
    request<History>(url + `&details=${details ? '1' : 'ready'}`).then(
      (data) => set((old) => (old?.url === url ? { url, data } : old)),
      (error) =>
        set((old) => (old?.url === url ? { url, data: old.data, error: String(error.message) } : old)),
    )
  }
  useEffect(() => {
    if (url && url !== state?.url) load()
  }, [url])
  return { ...current, load, url }
}
export type EvolutionState = ReturnType<typeof useEvolution>

export function findVersion(path: Lineage, q: string) {
  if (!q.trim()) return path.versions.at(-1)
  if (/^[#№]?\d+$/.test(q.trim())) {
    const id = q.trim().replace(/^[#№]/, '')
    return (
      path.versions.find((v) => String(v.revision) === id) ??
      path.versions.find((v) => String(v.revision).startsWith(id))
    )
  }
  return path.versions.findLast((v) =>
    matches(
      [
        v.name,
        v.title,
        ...v.line.map((t) => t.label),
        ...v.support.map((t) => t.label),
        ...v.modules.map((t) => t.label),
      ].join(' '),
      q,
    ),
  )
}

// Occupied segments use game hours. Missing observations leave a gap and
// saves at the same hour do not lengthen an interval.
export function segments(report: History, d: Version) {
  const start = report.frames[0][2],
    span = Math.max(1, report.frames.at(-1)![2] - start)
  const at = (frame: number) => (100 * (report.frames[frame - report.first][2] - start)) / span
  const runs: { first: number; last: number }[] = []
  for (const [frame] of d.samples) {
    const prev = runs.at(-1)
    if (prev && prev.last + 1 === frame) prev.last = frame
    else runs.push({ first: frame, last: frame })
  }
  return runs.map(({ first, last }) => ({ left: at(first), width: at(last) - at(first) }))
}
