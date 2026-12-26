import { expect, test } from '@playwright/test'
import { Replay, type Campaign } from '../src/data'

// Only the first branch is in the initial frame window. All battle markers
// must already be available, even for an uncached save after a rollback.
async function load(clashes: Response) {
  const frames = [100, 124, 124, 360, 100, 124].map((hours, i) => ({
    frame: i + 1,
    hours,
    run: i < 4 ? 1 : 2,
  }))
  const c = { id: 'example', featured: 1, count: frames.length, events: 0 } as Campaign
  const resources = new Map([
    ['meta?events=0', Response.json({ frames, tags: [] })],
    ['labels?lang=ru&countries=2', Response.json({ cities: {} })],
    ['atlas', Response.json({ provinces: [] })],
    ['series', Response.json({ fields: [], postings: [], fronts: {} })],
    ['raster', new Response(new Uint32Array([0, 0, 2, 0]))],
    ['flags', Response.json({})],
    ['clashes', clashes],
  ])
  const original = globalThis.fetch,
    location = Object.getOwnPropertyDescriptor(globalThis, 'location')
  let requests = 0
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { hash: '' } })
  globalThis.fetch = async (url) => {
    const path = String(url)
      .slice(`/api/${c.id}/`.length)
      .replace(/\?(combat|palette|display)=\d+(&industry=\d+)?$/, '')
    if (path === 'clashes') requests++
    if (path.startsWith('frame/'))
      return Response.json({
        frame: Number(path.slice(6)),
        fronts: [],
        stacks: [],
        areas: [],
        changes: [],
        nations: {},
      })
    return resources.get(path)!
  }
  try {
    const repo = await Replay.load(c, new AbortController().signal)
    expect(requests).toBe(1)
    return repo
  } finally {
    globalThis.fetch = original
    if (location) Object.defineProperty(globalThis, 'location', location)
    else Reflect.deleteProperty(globalThis, 'location')
  }
}

test('battle hours use the playback clock across pauses, sparse saves and rollbacks', async () => {
  const repo = await load(
    Response.json([
      [2, 7, 1],
      [2, 8, 24],
      [4, 7, 1],
      [4, 7, 236],
      [6, 7, 1],
    ]),
  )
  expect(repo.clock).toEqual([0, 24, 25, 261, 285, 309])
  expect(repo.has(5)).toBe(false)
  expect(repo.clashesAt(5)).toEqual([[7, 286]])
  expect(repo.clashesAt(3)).toEqual([
    [7, 26],
    [7, 261],
  ])
  expect(repo.clashesAt(1)).toEqual([
    [7, 1],
    [8, 24],
  ])
  for (const i of [-1, 0, 2, 4, 6]) expect(repo.clashesAt(i)).toEqual([])
})

test('old servers without the optional journal still load', async () => {
  for (const response of [new Response('missing', { status: 404 }), Response.json({})]) {
    const repo = await load(response)
    expect(repo.has(0)).toBe(true)
    expect(repo.clashesAt(1)).toEqual([])
  }
})
