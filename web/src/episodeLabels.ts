import { recentCaptures } from './captures'
import type { Sign } from './symbols'
import { color } from './style'
import type { Mark, Overlay } from './overlay'
import { clamp, lerp, type Options, type Moment, type Occurrence } from './data'
import { eventCaption, stage } from './episodes'
import { drawEvent, eventHold, eventHours, eventPulse, placeEvent, type Placement } from './eventPulse'

const positions = new WeakMap<Overlay, Map<Occurrence | number, Placement>>()

// Reserve screen space before laying out counters, but ink the labels last.
// Neither the callouts nor their timing depend on the current frame rate.
export function episodeLabels(view: Overlay, m: Moment, o: Options, selected?: Occurrence) {
  const { repo: r, ctx: c } = view,
    paper = o.theme === 'paper',
    draw: (() => void)[] = []
  if (!o.episodes) return draw
  const episodes = r.meta.events
    .flatMap((e, id) => {
      if (
        !e.episode ||
        (o.filter &&
          ![e.a, e.b, ...(e.members || [])].includes(o.filter) &&
          !e.members?.some((tag) => m.left.data.nations[tag]?.[0] === o.filter))
      )
        return []
      const value = stage(r, m, e, paper ? eventHold * eventHours : 60)
      return value && r.prov[value.province] ? [{ e, id, ...value }] : []
    })
    .sort(
      (a, b) =>
        Number(b.e === selected) - Number(a.e === selected) ||
        Number(a.finished) - Number(b.finished) ||
        b.e.importance - a.e.importance ||
        a.e.frame - b.e.frame,
    )
  if (paper) {
    const scale = clamp(view.h / 992, 0.88, 1.15)
    // All battle sites take precedence over captions, including simultaneous
    // engagements. The clickable area stays put as the spokes contract.
    const sites = episodes.flatMap(({ e, id, province, next, t, age, closing }) => {
      const p = view.project(province),
        to = view.project(next)
      const x = lerp(p.x, to.x, t),
        y = lerp(p.y, to.y, t)
      if (!view.contains(x, y, 0)) return []
      const w = 32 * scale
      const pin: Mark = {
        x,
        y,
        w,
        h: w,
        type: 'episode',
        episode: id,
        sel: { kind: 'province', id: province },
      }
      const pulse = eventPulse(age / eventHours, eventHold - closing / eventHours, closing / eventHours)
      return [{ e, pin, pulse, caption: eventCaption(e.episode!, m.left.i + 1) }]
    })
    // Several successive actions in one sea zone can have precisely the same
    // site. Its one pin selects the active battle. The separate captions
    // remain clickable for as long as their respective results are visible.
    const pins: Mark[] = []
    for (const { pin } of sites) {
      if (!pins.some((b) => Math.abs(b.x - pin.x) < 1 && Math.abs(b.y - pin.y) < 1)) pins.push(pin)
    }
    // At overview zoom a neighbouring ring can cover a second centre.
    // Give each centre its own hit area ahead of the full ring footprints.
    const centres = pins.flatMap((a) => {
      const distance = Math.min(
        ...pins.filter((b) => a !== b).map((b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))),
      )
      return distance < a.w / 2 + 1 ? [{ ...a, w: distance, h: distance }] : []
    })
    view.marks.unshift(...centres, ...pins)
    const last = positions.get(view),
      placed = new Map<Occurrence | number, Placement>()
    positions.set(view, placed)
    // Place unchanged captions first, so a new encounter or result does
    // not displace text that was already visible on the previous frame.
    const staying = (s: (typeof sites)[number]) => Number(last?.get(s.e)?.text === s.caption)
    sites.sort((a, b) => staying(b) - staying(a))
    for (const { e, pin, pulse, caption } of sites) {
      const label = pulse.reserve
        ? placeEvent(
            c,
            pin,
            [caption],
            scale,
            view.w,
            (b) => view.fits(b, 4),
            m.clock / eventHours,
            last?.get(e),
          )
        : undefined
      if (label) {
        placed.set(e, label.placement)
        view.marks.push(pulse.text > 0.05 ? { ...pin, ...label.box } : label.box)
      }
      if (!pins.includes(pin)) pulse.ring = 0
      draw.unshift(() => drawEvent(c, pin, [caption], scale, pulse, label?.box))
    }
    for (const { id, label, age, left } of recentCaptures(r, m, o.filter)) {
      const p = view.project(id)
      if (!view.contains(p.x, p.y, 0)) continue
      const w = 32 * scale,
        pin: Mark = { ...p, w, h: w, type: 'city', sel: { kind: 'province', id } }
      if (pins.some((b) => Math.hypot(b.x - p.x, b.y - p.y) < w)) continue
      const pulse = eventPulse(age, left, -Infinity)
      view.marks.push(pin)
      const text = placeEvent(
        c,
        p,
        [label],
        scale,
        view.w,
        (b) => view.fits(b, 4),
        m.clock / eventHours,
        last?.get(id),
      )
      if (text) {
        view.marks.push(pulse.text > 0.05 ? { ...pin, ...text.box } : text.box)
        placed.set(id, text.placement)
      }
      draw.unshift(() => drawEvent(c, p, [label], scale, pulse, text?.box))
    }
    return draw
  }
  const scale = clamp(0.94 + Math.log2(view.cam.scale) * 0.08, 0.86, 1.15)
  const body = `630 ${Math.round(14 * scale)}px "Roboto Condensed Variable", sans-serif`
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
    const w = Math.ceil(Math.max(row, header)) + 20,
      h = Math.round(51 * scale)
    const mark: Mark = {
      x,
      y,
      w,
      h,
      type: 'episode',
      episode: id,
      sel: { kind: 'province', id: province },
    }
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
      mark.y = y + dy * (h / 2 + 23)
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
      c.strokeStyle = accent
      c.stroke()
      c.beginPath()
      c.arc(x, y, 4 + (1 - intro) * 6, 0, Math.PI * 2)
      c.fillStyle = '#0b141c'
      c.fill()
      c.lineWidth = 1.6
      c.stroke()
      view.panel({ ...mark, y: cy }, '#09141ff2', accent + '85', 6)
      c.fillStyle = accent
      c.fillRect(cx - w / 2 + 1, cy - 11, 2, 22)
      function symbol(k: Sign, x: number, y: number) {
        const tint = k === 'lost' || k === 'sunk' ? '#ff9284' : k === 'escaped' ? '#a4ffe8' : accent
        view.icon(k, x, y, icon, tint)
      }
      const top = cy - h * 0.2,
        bottom = cy + h * 0.22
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
        if (group.extra) view.text('+' + group.extra, fx + 7, top, body, accent, 'left', 0)
        left += group.width + 6
      }
      if (!naval) symbol(sign, left + icon / 2, top)
      for (const item of stats) {
        symbol(item.sign, cx - row / 2 + item.x, bottom)
        view.text(item.value, cx - row / 2 + item.tx, bottom + 0.5, body, '#f1f5f8', 'left', 0)
      }
      c.restore()
    })
  }
  return draw
}
