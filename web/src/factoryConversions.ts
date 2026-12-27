import { fmt, type Moment, type Point, type Replay } from './data'
import { drawBadge, layoutBadge, type Badge } from './eventBadge'
import { eventHours, eventPulse, type Box, type Pulse } from './eventPulse'
import { msg } from './i18n'
import type { Overlay } from './overlay'

export type FilmTime = {
  now: number
  from: number
  second: (frame: number) => number
  flag: (code: string) => HTMLImageElement | undefined
}
type Conversion = { total: number; pulse: Pulse }

// Counts step at the confirming save. Use the shot clock for the reading
// time in a movie and the replay clock in the player, including on a seek.
export function conversionEvents(repo: Replay, m: Moment, film?: FilmTime) {
  const events = new Map<string, Conversion>()
  const frame = m.left.i + 1
  for (const { tag, points, end } of repo.conversions ?? []) {
    const start = points[0][0]
    if (frame < start || (film && end < film.from)) continue
    if (repo.meta.frames[end - 1].run !== m.left.stamp.run) continue
    const elapsed = (n: number) =>
      film ? film.now - film.second(n) : (m.clock - repo.clock[n - 1]) / eventHours
    const closing = elapsed(end)
    const remaining = 3.5 - closing
    if (remaining <= 0) continue
    const total = points.findLast(([at]) => at <= frame)![1]
    events.set(tag, { total, pulse: eventPulse(elapsed(start), remaining, closing, film ? 2.75 : undefined) })
  }
  return events
}

export function conversionSite(view: Overlay, p: Point) {
  const site = { ...p, w: 30, h: 30 }
  return view.fits(site, 2) ? site : undefined
}
export function separated(a: Box, b: Box, gap: number) {
  return Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + gap || Math.abs(a.y - b.y) >= (a.h + b.h) / 2 + gap
}

// Reserve the preferred industry box first. If the surrounding map is
// full, retry without that reservation and let the figures move aside.
export function drawConversion(
  view: Overlay,
  m: Moment,
  code: string,
  site: Box,
  { total, pulse }: Conversion,
  figures?: Box,
  film?: FilmTime,
) {
  const { ctx } = view
  const flag = { flags: [code] }
  const change: Badge['small'] = [fmt(total), { icon: 'civilianFactory' }, '→', { icon: 'armsFactory' }]
  const small = [flag, ...change]
  const badge: Badge = {
    title: '',
    icon: 'armsFactory',
    rows: [pulse.expand ? [flag, msg.factoryConversion, ...change] : small],
    small,
  }
  for (const reserved of figures ? [figures, undefined] : [undefined]) {
    const fits = (box: Box) =>
      view.fits(box, 9) && separated(site, box, 2) && (!reserved || separated(reserved, box, 9))
    for (const scale of [1, 0.86]) {
      const label = layoutBadge(ctx, site, badge, pulse, scale, view.w, fits, 0)
      if (!label) continue
      // Keep the opening burst out of the figures and the caption, even
      // on the first frame when its radius exceeds the stationary pin.
      let radius = pulse.radius
      for (const box of [figures, label.box]) {
        if (!box) continue
        const dx = Math.max(0, Math.abs(box.x - site.x) - box.w / 2)
        const dy = Math.max(0, Math.abs(box.y - site.y) - box.h / 2)
        radius = Math.min(radius, (Math.hypot(dx, dy) - 2) / scale)
      }
      const flagAt = film?.flag ?? ((tag: string) => view.flag(tag, m.left))
      drawBadge(ctx, site, badge.icon, { ...pulse, radius }, scale, flagAt, label)
      view.marks.push(site, { ...label.box, type: 'conversion', tag: code, sel: { kind: 'country', code } })
      return label.box
    }
  }
}
