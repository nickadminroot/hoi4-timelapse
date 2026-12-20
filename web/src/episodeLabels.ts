import type { Sign } from './symbols'
import { color } from './style'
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
  const body = `630 ${Math.round((paper ? 15 : 14) * scale)}px "Roboto Condensed Variable", sans-serif`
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
    const { e, id, province, next, t, opacity, intro, finished } = v
    const p = view.project(province),
      to = view.project(next)
    const x = lerp(p.x, to.x, t),
      y = lerp(p.y, to.y, t)
    if (!view.contains(x, y, 4)) continue
    const naval = e.episode!.type === 'naval',
      accent = naval ? '#85dfff' : finished ? '#ffce84' : '#ff9980'
    const { parties, sign, values } = v
    const flagW = Math.round(24 * scale),
      flagH = Math.round(15 * scale),
      icon = Math.round(17 * scale)
    const groups = parties.map((tags) => {
      const flags = tags.slice(0, 3)
      const extra = tags.length - flags.length
      const width = flagW + (flags.length - 1) * (flagW - 4) + (extra ? 20 : 0)
      return { flags, extra, width }
    })
    const header = groups.reduce((w, g) => w + g.width + 6, icon)
    c.font = body
    let row = 0
    const stats = values.map(({ sign, value }, i) => {
      if (i) row += 10 * scale
      const x = row + icon / 2,
        tx = row + icon + 4
      row = tx + c.measureText(value).width
      return { sign, value, x, tx }
    })
    const w = Math.ceil(Math.max(row, header)) + (paper ? 8 : 20),
      h = Math.round((paper ? 42 : 51) * scale)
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
      const halo = paper ? 3 : 0,
        outline = '#281e16bf',
        ink = paper ? '#fffdf1' : accent
      function symbol(k: Sign, x: number, y: number) {
        const tint =
          k === 'lost' || k === 'sunk' ? (paper ? '#ffb49e' : '#ff9284') : k === 'escaped' ? '#a4ffe8' : ink
        view.icon(k, x, y, icon, tint, halo, outline)
      }
      const top = cy - h * 0.2,
        bottom = cy + h * 0.22
      if (paper) {
        c.shadowBlur = 3
        c.shadowColor = '#2119108a'
      }
      let left = cx - header / 2
      for (const [i, group] of groups.entries()) {
        if (i) {
          symbol(sign, left + icon / 2, top)
          left += icon + 6
        }
        let fx = left
        for (const tag of group.flags) {
          const im = view.flag(tag, m.left),
            px = Math.round(fx),
            py = Math.round(top - flagH / 2)
          if (im) {
            c.fillStyle = '#15202bd9'
            c.fillRect(px - 1, py - 1, flagW + 2, flagH + 2)
            c.drawImage(im, px, py, flagW, flagH)
            c.lineWidth = 1
            c.strokeStyle = '#fff9e568'
            c.strokeRect(px + 0.5, py + 0.5, flagW - 1, flagH - 1)
          } else view.icon('shield', fx + flagW / 2, top, icon, color(r, tag), 2, '#11141eb0')
          fx += flagW - 4
        }
        if (group.extra) view.text('+' + group.extra, fx + 7, top, body, ink, 'left', halo, 0, outline)
        left += group.width + 6
      }
      if (!naval) symbol(sign, left + icon / 2, top)
      for (const item of stats) {
        symbol(item.sign, cx - row / 2 + item.x, bottom)
        view.text(
          item.value,
          cx - row / 2 + item.tx,
          bottom + 0.5,
          body,
          paper ? '#fffdf1' : '#f1f5f8',
          'left',
          halo,
          0,
          outline,
        )
      }
      c.restore()
    })
  }
  return draw
}
