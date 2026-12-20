import type { Front } from './data'

// A front can split or be renumbered without a single pixel changing hands.
// Compare actual contact edges across the whole map. Each shared edge gets
// one full-opacity stroke even halfway through an interval between saves.
export function contacts(left: Front[], right: Front[]) {
  const before = new Set(left.flatMap((f) => f.edges.map(([edge]) => edge)))
  const after = new Set(right.flatMap((f) => f.edges.map(([edge]) => edge)))
  function parts(frames: Front[], ids: Set<number>, common: boolean) {
    return frames.flatMap((f) => {
      const edges = f.edges.filter(([edge]) => ids.has(edge) === common)
      if (edges.length === 0) return []
      return edges.length === f.edges.length ? [f] : [{ ...f, edges }]
    })
  }
  return {
    fixed: parts(left, after, true),
    leaving: parts(left, after, false),
    arriving: parts(right, before, false),
  }
}
