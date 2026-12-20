import type { Mark, Overlay } from './overlay'
import { clamp, lerp, type Options, type Moment, type Occurrence } from './data'
import { stage } from './episodes'

// Reserve screen space before laying out counters, but ink the labels last.
// Neither the callouts nor their timing depend on the current frame rate.
export function episodeLabels(view: Overlay, m: Moment, o: Options, selected?: Occurrence) {
  const { repo: r, ctx: c } = view,
    paper = o.theme === 'paper',
    draw: (() => void)[] = []
  if (!o.episodes) return draw
  const scale = clamp(0.94 + Math.log2(view.cam.scale) * 0.08, 0.86, 1.15)
  const head = `760 ${Math.round((paper ? 15 : 13) * scale)}px "Manrope Variable", sans-serif`,
    body = `630 ${Math.round((paper ? 15 : 14) * scale)}px "Roboto Condensed Variable", sans-serif`
  const episodes = r.meta.events
    .flatMap((e, id) => {
      if (
        !e.episode ||
        (o.filter &&
          ![e.a, e.b, ...(e.members || [])].includes(o.filter) &&
          !e.members?.some((tag) => m.left.data.nations[tag]?.[0] === o.filter))
      )
        return []
      const value = stage(r, m, e)
      return value && r.prov[value.province] ? [{ e, id, ...value }] : []
    })
    .sort(
      (a, b) =>
        Number(b.e === selected) - Number(a.e === selected) ||
        Number(a.finished) - Number(b.finished) ||
        b.e.importance - a.e.importance ||
        a.e.frame - b.e.frame,
    )
  for (const v of episodes) {
    const { e, id, province, next, t, title, detail, opacity, intro, finished } = v
    const p = view.project(province),
      to = view.project(next)
    const x = lerp(p.x, to.x, t),
      y = lerp(p.y, to.y, t)
    if (!view.contains(x, y, 4)) continue
    const naval = e.episode!.type === 'naval',
      accent = naval ? '#85dfff' : finished ? '#ffce84' : '#ff9980'
    c.save()
    c.font = head
    const u = c.measureText(title).width
    c.font = body
    const d = c.measureText(detail).width
    c.restore()
    const w = Math.min(view.w - 12, Math.ceil(Math.max(u, d)) + (paper ? 6 : 26)),
      h = Math.round((paper ? 40 : 51) * scale)
    const mark: Mark = { x, y, w, h, type: 'episode', episode: id, sel: { kind: 'province', id: province } }
    let fit = false
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [1, -0.7],
      [-1, -0.7],
      [1, 0.7],
      [-1, 0.7],
      [0, -2],
      [0, 2],
      [1, -2],
      [-1, -2],
      [1, 2],
      [-1, 2],
    ]) {
      mark.x = clamp(x + dx * (w * 0.55 + 12), w / 2 + 5, view.w - w / 2 - 5)
      mark.y = y + dy * (h / 2 + (paper ? 18 : 23))
      if (view.fits(mark, 4)) {
        fit = true
        break
      }
    }
    if (!fit) continue
    // Reserve the pin as well: a unit counter must not obscure its target,
    // and both the text and the pin must open the same observation.
    view.marks.push(mark, { ...mark, x, y, w: 14, h: 14 })
    draw.unshift(() => {
      c.save()
      c.globalAlpha = opacity
      const cx = mark.x,
        cy = mark.y + Math.sign(y - mark.y) * (1 - intro) * 7
      const ax = clamp(x, cx - w / 2 + 10, cx + w / 2 - 10),
        ay = clamp(y, cy - h / 2, cy + h / 2)
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(ax, ay)
      c.lineWidth = 2.8
      c.strokeStyle = '#10121a87'
      c.stroke()
      c.lineWidth = 1.15
      c.strokeStyle = paper ? '#fff7dc' : accent
      c.stroke()
      c.beginPath()
      c.arc(x, y, 4 + (1 - intro) * 6, 0, Math.PI * 2)
      c.fillStyle = paper ? '#6a382aca' : '#0b141c'
      c.fill()
      c.lineWidth = 1.6
      c.stroke()
      if (!paper) {
        view.panel({ ...mark, y: cy }, '#09141ff2', accent + '85', 6)
        c.fillStyle = accent
        c.fillRect(cx - w / 2 + 1, cy - 11, 2, 22)
      }
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.lineJoin = 'round'
      for (const [text, font, offset, col] of [
        [title, head, -0.185, accent],
        [detail, body, 0.205, '#f1f5f8'],
      ] as const) {
        c.font = font
        const ty = cy + h * offset
        if (paper) {
          c.shadowBlur = 4
          c.shadowColor = '#191811a8'
          c.lineWidth = 3
          c.strokeStyle = '#251f18a8'
          c.strokeText(text, cx, ty, w - 5)
          c.shadowBlur = 0
        }
        c.fillStyle = paper ? '#fffdf1' : col
        c.fillText(text, cx, ty, w - 5)
      }
      c.restore()
    })
  }
  return draw
}
