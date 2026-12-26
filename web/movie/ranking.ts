import { smooth } from './scene'

type Change = { at: number; a: number; b: number; step: number }
export function crossings(curves: Float64Array[], x: number[], rest: number, dated = true) {
  // Locate the crossing of each pair of linear segments. Interpolate only
  // the row's position after a pass, never its value or the pie angle. This
  // also makes seeking backwards independent of the previous rendered frame.
  const changes: Change[] = []
  for (let a = 0; a < curves.length; a++) {
    for (let b = a + 1; b < curves.length; b++) {
      if (b === rest) continue
      let gap = 0
      for (let j = 0; j < x.length; j++) {
        const next = curves[b][j] - curves[a][j]
        const movedAhead = next > 0
        if (movedAhead !== gap > 0) {
          const at = dated && j ? x[j - 1] + ((x[j] - x[j - 1]) * gap) / (gap - next) : x[j]
          changes.push({ at, a, b, step: movedAhead ? 1 : -1 })
        }
        gap = next
      }
    }
  }
  return changes
}

export function ranksAt(count: number, changes: Change[], elapsed: number) {
  const ranks = Array.from({ length: count }, (_, index) => index)
  for (const { at, a, b, step } of changes) {
    if (elapsed <= at) continue
    const offset = step * smooth((elapsed - at) / 0.026)
    ranks[a] += offset
    ranks[b] -= offset
  }
  return ranks
}

export function rowOpacity(i: number, ranks: number[], values: number[]) {
  // At a crossing keep the advancing row legible rather than drawing
  // two names through one another. The colour and the flag travel together.
  let opacity = 1
  for (const [j, rank] of ranks.entries()) {
    const ahead = values[j] > values[i] || (values[j] === values[i] && j < i)
    if (ahead) {
      const distance = Math.abs(rank - ranks[i])
      opacity = Math.min(opacity, smooth((distance - 0.7) / 0.3))
    }
  }
  return opacity
}
