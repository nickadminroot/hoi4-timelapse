import { expect, test } from '@playwright/test'
import { countryHistory, findVersion, segments, type History, type Version } from '../src/designTimeline'

function version(revision: number, tag = 'A') {
  return {
    id: String(revision),
    tag,
    revision,
    kind: 'division',
    name: 'Infantry',
    title: 'Infantry',
    line: [{ type: 'foot', label: 'Rifles', count: 4 }],
    support: revision === 2 ? [{ type: 'eng', label: 'Engineer', count: 1 }] : [],
    modules: [],
    samples: [[6], [7], [9], [10]],
  } as Version
}
const replay = {
  first: 6,
  frames: [
    [6, '', 12],
    [7, '', 36],
    [8, '', 60],
    [9, '', 108],
    [10, '', 108],
  ],
  versions: Object.fromEntries(
    [version(1), version(2), version(3), version(4), version(5, 'B')].map((v) => [v.id, v]),
  ),
  paths: [['1', '2', '3'], ['1', '2', '4'], ['5']],
  fieldPaths: [['1', '2'], ['3'], ['4'], ['5']],
  players: { periods: { A: [[6, 10]], C: [[7, 8]] } },
  movie: { picks: [{ id: 'one', stages: [['1'], ['3']], seconds: 12 }] },
} as History

test('the shortlist marks one fork without multiplying its common ancestors', () => {
  const country = countryHistory(replay, 'A')
  expect(country.rows).toHaveLength(4)
  expect(country.filmCount).toBe(1)
  expect(country.paths.map((p) => p.featured)).toEqual([true, false])
  expect(country.paths.map((p) => p.versions.map((v) => v.revision))).toEqual([
    [1, 2, 3],
    [1, 2, 4],
  ])
  expect(countryHistory(replay, 'A', true).paths).toHaveLength(3)
  expect(country.countries).toEqual(new Set(['A', 'B', 'C']))
  expect(countryHistory(replay, 'C').paths).toEqual([])
})
test('search reaches an intermediate edition by component or exact revision', () => {
  const [path] = countryHistory(replay, 'A').paths
  expect(findVersion(path, 'engineer')?.id).toBe('2')
  expect(findVersion(path, '№2')?.id).toBe('2')
  expect(findVersion(path, '#1')?.id).toBe('1')
  expect(findVersion(path, '')?.id).toBe('3')
  expect(findVersion(path, 'tank')).toBeUndefined()
})
test('bars separate gaps, share the branch clock and preserve same-hour saves', () => {
  expect(segments(replay, version(1))).toEqual([
    { left: 0, width: 25 },
    { left: 100, width: 0 },
  ])
})
