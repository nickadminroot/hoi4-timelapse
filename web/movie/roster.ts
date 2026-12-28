import { language } from '../src/i18n'
import { column, H, insetSlots, smooth, type InsetSlot } from './scene'
import { face, sans } from './sidebar'

export type Roster = {
  start: number
  end: number
  title?: string
  countries: { tag: string; name: string; player: string; generals: string[] }[]
}

// Use the ocean beside the chart column during introductions. Explicit credits
// belong to the film plan, never to an inferred lobby or the public replay.
const x = column.x + column.width + 36
const width = 194
const row = 31
const header = 117
export function rosterPages(
  entries: Roster[],
  duration: number,
  insets: { start: number; until: number; spec: { slot?: InsetSlot } }[],
) {
  let last = 0
  return entries.map(({ start, end, title, countries }) => {
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      !(start >= last && end > start && end <= duration)
    )
      throw Error('Invalid roster timing')
    last = end
    if (!countries.length) throw Error('Empty roster')
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || /[\r\n]/.test(title)))
      throw Error('Invalid roster title')
    let y = title ? 72 : 16
    const groups = countries.map(({ tag, name, player, generals }) => {
      if (
        !Array.isArray(generals) ||
        [tag, name, player, ...generals].some((s) => typeof s !== 'string' || !s.trim() || /[\r\n]/.test(s))
      )
        throw Error('Invalid roster entry')
      // Break a long handle only after its own separator, retaining every character.
      const split = player.length > 17 ? player.match(/^.{5,13}[_-](?=.{5,}$)/u)?.[0].length : undefined
      const names = split ? [player.slice(0, split), player.slice(split)] : [player]
      const group = { y, tag, name, player, names, generals }
      if (split) y += row
      y += generals.length ? header + row * generals.length : 84
      return group
    })
    if (y > H - 20) throw Error('Split the roster over more pages')
    for (const cut of insets) {
      if (end <= cut.start || start >= cut.until) continue
      if (cut.spec.slot === 'upperLeft' || (cut.spec.slot === 'lowerLeft' && y > insetSlots.lowerLeft.y))
        throw Error('Roster overlaps an inset')
    }
    const box = { x: x + width / 2, y: y / 2, w: width + 32, h: y }
    return { start, end, title, groups, box }
  })
}

type Page = ReturnType<typeof rosterPages>[number]
export function drawRoster(
  ctx: CanvasRenderingContext2D,
  page: Page,
  sec: number,
  flag: (tag: string) => HTMLImageElement | undefined,
) {
  ctx.save()
  ctx.globalAlpha *= smooth(Math.min(sec - page.start, page.end - sec) / 0.36)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const ink = '#101820',
    muted = '#385466'
  if (page.title) {
    ctx.fillStyle = muted
    ctx.font = `810 26px ${face}`
    ctx.fillText(page.title, x, 29, width)
    ctx.fillStyle = '#236656'
    ctx.fillRect(x, 53, 72, 4)
  }
  for (const { y, tag, name, names, generals } of page.groups) {
    const image = flag(tag)
    const shift = image ? 46 : 0
    if (image) ctx.drawImage(image, x, y + 2, 36, 23)
    ctx.fillStyle = ink
    ctx.font = `800 23px ${face}`
    ctx.fillText(name, x + shift, y + 13, width - shift)
    const base = y + (names.length - 1) * row
    ctx.font = names.length === 1 ? `800 27px ${face}` : `760 25px ${sans}`
    for (const [i, line] of names.entries()) ctx.fillText(line, x, y + 49 + i * row, width)
    if (!generals.length) continue
    ctx.fillStyle = '#38546660'
    ctx.fillRect(x, base + 70, width, 1.5)
    ctx.fillStyle = muted
    ctx.font = `720 19px ${sans}`
    ctx.letterSpacing = '1.5px'
    ctx.fillText(
      language === 'ru'
        ? generals.length > 1
          ? 'ГЕНЕРАЛЫ'
          : 'ГЕНЕРАЛ'
        : generals.length > 1
          ? 'GENERALS'
          : 'GENERAL',
      x,
      base + 89,
      width,
    )
    ctx.letterSpacing = '0px'
    ctx.font = `650 24px ${sans}`
    ctx.fillStyle = ink
    for (const [i, nickname] of generals.entries()) ctx.fillText(nickname, x, base + header + i * row, width)
  }
  ctx.restore()
}
