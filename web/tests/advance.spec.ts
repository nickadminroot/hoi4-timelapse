import { expect, test } from '@playwright/test'
import { Advance } from '../src/advance'

// A dot is water. Give every cell its own province unless a test explicitly
// supplies a multi-pixel province. Country codes need not fit in 16 bits.
function scenario(before: string[], after: string[]) {
  const w = before[0].length,
    h = before.length
  const ids = Uint16Array.from({ length: w * h }, (_, i) => i + 1)
  function controls(rows: string[]) {
    return Uint32Array.from('X' + rows.join(''), (c) => (c === '.' ? 0 : 0xffffff00 + c.charCodeAt(0)))
  }
  const from = controls(before),
    to = controls(after)
  const field = new Advance(ids, w, h)
  const rects = field.update(from, to)
  const at = (x: number, y: number) => field.pixels[y * w + x]
  const covered = new Uint8Array(w * h)
  for (const [x, y, width, height] of rects) {
    expect(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= w && y + height <= h).toBe(true)
    for (let j = y; j < y + height; j++) covered.fill(1, j * w + x, j * w + x + width)
  }
  for (let i = 0; i < ids.length; i++) {
    if (from[ids[i]] === to[ids[i]]) continue
    if (!covered[i] || field.pixels[i] < 1 || field.pixels[i] > 254)
      throw Error(`Missing transition at ${i % w},${Math.floor(i / w)}`)
  }
  return { at, field, from, to, rects }
}

function increasing(values: number[]) {
  for (let i = 1; i < values.length; i++) expect(values[i], values.join(', ')).toBeGreaterThan(values[i - 1])
}

test('a province is crossed gradually, continuing through the next province', () => {
  const ids = Uint32Array.of(1, 70000, 70000, 70000, 3, 3, 3, 4)
  const from = new Uint32Array(70001)
  from[1] = 0xffffffff
  from[3] = from[4] = from[70000] = 0x7fffffff
  const to = from.slice()
  to[3] = to[70000] = from[1]
  const field = new Advance(ids, 8, 1)
  const data = field.pixels
  expect(field.update(from, from)).toEqual([])
  expect(field.update(from, to)).toEqual([[1, 0, 6, 1]])
  expect([...data.slice(1, 7)]).toEqual([21, 64, 106, 149, 191, 234])
  expect(field.update(to, from)).toEqual([[1, 0, 6, 1]])
  expect([...data.slice(1, 7)]).toEqual([234, 191, 149, 106, 64, 21])
  expect(field.update(to, to)).toEqual([])
  expect(field.pixels).toBe(data)
})

test('the wave follows a winding land corridor instead of cutting across the sea', () => {
  const { at } = scenario(
    ['.BAAA.', '....A.', '.AAAA.', '.A....', '.AAAAA'],
    ['.BBBB.', '....B.', '.BBBB.', '.B....', '.BBBBA'],
  )
  increasing([
    at(2, 0),
    at(3, 0),
    at(4, 0),
    at(4, 1),
    at(4, 2),
    at(3, 2),
    at(2, 2),
    at(1, 2),
    at(1, 3),
    at(1, 4),
    at(2, 4),
    at(3, 4),
    at(4, 4),
  ])
})

test('unrelated controllers, water and opposite directions stay separate', () => {
  const { at } = scenario(
    ['CCCCCCC', 'BAAAAAA', 'AAAAAAD', '.......'],
    ['CCCCCCC', 'BBBBBBA', 'ADDDDDD', '.......'],
  )
  const xs = [1, 2, 3, 4, 5]
  expect(xs.map((x) => at(x, 1))).toEqual([26, 77, 128, 179, 230])
  expect(xs.map((x) => at(x, 2))).toEqual([230, 179, 128, 77, 26])
})

test('encirclement collapses from every side and reverses into an expanding foothold', () => {
  const pocket = ['BBBBBBB', ...Array(5).fill('BAAAAAB'), 'BBBBBBB']
  const full = Array(7).fill('BBBBBBB')
  const close = scenario(pocket, full),
    open = scenario(full, pocket)
  increasing([close.at(1, 3), close.at(2, 3), close.at(3, 3)])
  increasing([open.at(3, 3), open.at(3, 4), open.at(3, 5)])
  for (let y = 1; y <= 5; y++)
    for (let x = 1; x <= 5; x++) {
      expect(close.at(x, y)).toEqual(close.at(6 - x, 6 - y))
      expect(Math.abs(close.at(x, y) + open.at(x, y) - 255)).toBeLessThanOrEqual(1)
    }
})

test('an isolated coastal landing grows inland, without joining neighbouring islands', () => {
  const { at } = scenario(
    ['.......', '.AAA...', '.AAA...', '.AAA...', '.AAA...', '....AA.', '....AA.', '....AA.'],
    ['.......', '.BBB...', '.BBB...', '.BBB...', '.AAA...', '....AA.', '....BB.', '....BB.'],
  )
  increasing([at(2, 1), at(2, 2), at(2, 3)])
  increasing([at(5, 7), at(5, 6)])
  expect(at(2, 1)).toBeLessThan(50)
  expect(at(5, 7)).toBeLessThan(70)
})

test('a province split across islands has independent local distances, even at a diagonal contact', () => {
  const ids = Uint16Array.of(2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 3, 0)
  const field = new Advance(ids, 8, 2)
  const rects = field.update(Uint32Array.of(0, 1, 2, 1), Uint32Array.of(0, 2, 2, 1))
  expect(rects).toEqual([
    [1, 0, 3, 1],
    [4, 1, 2, 1],
  ])
  expect([...field.pixels.slice(1, 4)]).toEqual([43, 128, 213])
  expect([...field.pixels.slice(12, 14)]).toEqual([64, 191])
})

test('the date line wraps horizontally while the poles remain disconnected', () => {
  const { at, rects } = scenario(['AAA..BAA', '........', 'BBB.....'], ['BBA..BBB', '........', 'BBB.....'])
  expect(rects).toEqual([
    [0, 0, 2, 1],
    [6, 0, 2, 1],
  ])
  expect([at(6, 0), at(7, 0), at(0, 0), at(1, 0)]).toEqual([32, 96, 159, 223])
})

test('a tag change with no surviving frontier expands from inside the land mass', () => {
  const { at, field, from, to } = scenario(
    ['.......', '.AAAAA.', '.AA.AA.', '.AAAAA.', '.......'],
    ['.......', '.BBBBB.', '.BB.BB.', '.BBBBB.', '.......'],
  )
  const local = [...field.pixels]
  expect(new Set(local).size).toBeGreaterThan(4)
  expect(at(3, 1)).toBeLessThan(at(1, 3))
  field.update(to, from)
  field.update(from, to)
  expect([...field.pixels]).toEqual(local)
})

test('long advances reserve both endpoints and a one-pixel front changes halfway', () => {
  const { at } = scenario(['B' + 'A'.repeat(1025)], ['B'.repeat(1025) + 'A'])
  expect(at(1, 0)).toBe(1)
  expect(at(1024, 0)).toBe(254)
  expect(scenario(['BAA'], ['BBA']).at(1, 0)).toBe(128)
})

test('two countries swapping places move away from their shared frontier', () => {
  const { at } = scenario(['.AAABBB.'], ['.BBBAAA.'])
  increasing([at(3, 0), at(2, 0), at(1, 0)])
  increasing([at(4, 0), at(5, 0), at(6, 0)])
})

test('a full-width band accepts contacts and distances across the seam', () => {
  const { at } = scenario(['B.......', 'AAAAAAAA', '....A...'], ['B.......', 'BBBBBBBB', '....A...'])
  expect([at(0, 1), at(1, 1), at(2, 1), at(3, 1), at(4, 1)]).toEqual([26, 77, 128, 179, 230])
  expect(at(7, 1)).toBe(at(1, 1))
  expect(at(5, 1)).toBe(at(3, 1))
})
