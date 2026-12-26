import { clamp, dateLabel, fmt, type Replay } from '../src/data'
import { results } from '../src/episodes'
import { language, msg } from '../src/i18n'
import type { History } from './frontHistory'
import { drawFrontPage, type FrontFrame } from './frontPage'
import { type View } from './scene'
import { face, sans } from './sidebar'
import { badge, colorsFor, hair, ink, mapArt, miniature, muted, paper } from './staticFrontArt'
import { incidents, keyPositions, positions, type HistorySource, type Incident } from './staticFrontData'
import { extent, projection, shifts } from './staticFrontMap'

const ru = language === 'ru'
const width = 1920,
  margin = 76,
  right = width - margin,
  inside = right - margin
const mapY = 222,
  eventHeight = 104,
  eventHead = 104
const tr = (russian: string, english: string) => (ru ? russian : english)
const source = (hour: string) =>
  dateLabel(hour, 'numbers') + (hour.slice(11, 16) === '00:00' ? '' : ' ' + hour.slice(11, 16))

function layout(row: History, repo: HistorySource) {
  const all = positions(row, repo)
  const steps = keyPositions(row, all)
  const events = incidents(repo, row, all)
  const bounds = extent(repo, steps, events)
  const ratio = bounds ? bounds.w / Math.max(1, bounds.h) : 1
  const wide = ratio > 1.4 || !events.length || events.length > 15
  const columns = wide ? 2 : 1
  const mapWidth = wide ? inside : 1128
  const rows = Math.ceil(events.length / columns)
  const keyHeight = rows ? eventHead + eventHeight * rows : 0
  const ideal = Math.round((mapWidth - 148) / ratio + 144)
  const mapHeight = wide ? clamp(ideal, 624, 1230) : clamp(Math.max(ideal, keyHeight), 824, 1460)
  const main = wide && rows ? mapHeight + 46 + keyHeight : Math.max(keyHeight, mapHeight)
  const previews = steps.length > 1 && steps.some((s) => s.edges !== steps[0].edges)
  const side = !wide && mapHeight - keyHeight >= 456
  const previewHeight = previews && !side ? 300 : 0
  return {
    steps,
    events,
    bounds,
    mapWidth,
    mapHeight,
    columns,
    wide,
    preview: previews
      ? {
          x: side ? margin + mapWidth + 40 : margin,
          y: mapY + (side ? keyHeight + 20 : main + 52),
          columns: side ? Math.ceil(steps.length / 2) : steps.length,
          height: side ? Math.floor((mapHeight - keyHeight - 20) / 2) : previewHeight - 20,
        }
      : undefined,
    statsY: mapY + main + previewHeight + 52,
  }
}
export function staticFrontSize(row: History, repo: HistorySource): [number, number] {
  return [width, layout(row, repo).statsY + 1074]
}

type BaseMap = (hour: number, view: View, width: number, height: number) => Promise<HTMLCanvasElement>

function outcome(e: Incident) {
  if (e.reason === 'ongoing') return tr('Ещё в изоляции', 'Still isolated')
  if (e.reason === 'cut') return tr('Конец периода', 'End of period')
  if (e.type === 'inferred') {
    if (e.reason === 'destroyed') return tr('Вероятное уничтожение группы', 'Group likely destroyed')
    if (e.reason === 'escaped') return tr('Вероятный выход к своим', 'Likely breakout')
  }
  if (e.type !== 'ring') {
    if (e.reason === 'destroyed') return msg.groupDestroyed
    if (e.reason === 'escaped') return msg.groupRejoinedFriendlyForces
    if (e.reason === 'relieved') return msg.landConnectionRestored
  }
  return results[e.reason] ?? results.uncertain
}

export async function drawStaticFront(
  c: CanvasRenderingContext2D,
  repo: Replay,
  frame: FrontFrame,
  baseMap: BaseMap,
): Promise<void> {
  const { page, sides } = frame,
    { row } = page
  const sheet = layout(row, repo)
  const { steps, events, bounds, mapWidth, mapHeight, wide, columns, statsY } = sheet
  const colors = colorsFor(steps)
  const date = (n: number) => source(repo.meta.frames[n - 1].date)
  const label = (
    s: string,
    x: number,
    y: number,
    size: number,
    weight = 650,
    color = ink,
    max = inside,
    align: CanvasTextAlign = 'left',
    font = sans,
  ) => {
    c.font = `${weight} ${size}px ${font}`
    c.textAlign = align
    c.textBaseline = 'middle'
    c.fillStyle = color
    c.fillText(s, x, y, max)
  }
  const line = (x: number, y: number, w: number, color = hair, h = 1.5) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  const swatch = (x: number, y: number, index: number, w = 53) => {
    line(x, y - 3, w, colors[index], 6)
    c.fillStyle = colors[index]
    c.beginPath()
    c.arc(x + w / 2, y, 15, 0, 2 * Math.PI)
    c.fill()
    label(String(index + 1), x + w / 2, y + 1, 21, 810, '#fff', 25, 'center')
  }
  const last = date(row.last)
  const first = date(row.first)
  const mapStep = steps[0]
  const status = row.cut
    ? tr('Конец периода', 'End of period')
    : row.active
      ? msg.finale.ongoing
      : msg.finale.closed
  c.save()
  c.fillStyle = paper
  c.fillRect(0, 0, width, statsY + 1074)
  label(frame.title, margin, 71, 59, 810, ink, 1030, 'left', face)
  const interval = row.first === row.last ? last : `${first}  —  ${last}`
  label(interval, right, 61, 36, 770, ink, 685, 'right')
  const battles = page.battles == null ? '' : `   ·   ${msg.battles}   ${fmt(page.battles)}`
  label(status + battles, right, 101, 25, 615, muted, 685, 'right')
  line(margin, 130, inside)
  const stepWidth = inside / Math.max(1, steps.length)
  for (const [i, s] of steps.entries()) {
    const start = margin + stepWidth * i
    swatch(start, 176, i, 69)
    label(date(s.n), start + 83, 177, 30, 730, ink, stepWidth - 100)
  }
  if (bounds && mapStep) {
    const map = projection(repo, bounds, mapWidth, mapHeight)
    const arrows = await shifts(repo, row, map, steps)
    // The first selected save supplies geographic context. No final-state
    // contact layer is inherited from the video frame.
    const ground = await baseMap(row.hours[mapStep.i], map.view, mapWidth, mapHeight)
    c.save()
    c.translate(margin, mapY)
    c.drawImage(ground, 0, 0, mapWidth, mapHeight)
    c.fillStyle = '#faf9ef57'
    c.fillRect(0, 0, mapWidth, mapHeight)
    const paths = mapArt(c, repo, map, steps, events, arrows)
    c.restore()
    // Small multiples give each line an unobstructed reading, even when
    // several saves share the same border or the reader cannot use colour.
    if (sheet.preview) {
      const { x, y, columns, height } = sheet.preview
      const gap = 16,
        w = (right - x + gap) / columns - gap
      for (const [i, s] of steps.entries()) {
        const left = x + (i % columns) * (w + gap),
          top = y + Math.floor(i / columns) * height
        miniature(c, ground, map, paths[i], colors[i], left, top, w, height - 52)
        swatch(left, top + height - 27, i, 39)
        label(date(s.n), left + 48, top + height - 26, 22, 650, ink, w - 50)
      }
    }
    const note = [tr('Фон всех карт', 'All base maps') + ' ' + date(mapStep.n)]
    if (arrows.length) note.push(tr('Цвет стрелки — дата новой линии', 'Arrow colour — date of new line'))
    if (steps.length > 1)
      note.push(tr('Чередование цветов — совпадение линий', 'Alternating colours — shared line'))
    label(note.join('   ·   '), margin, mapY + mapHeight + 21, 21, 570, muted, mapWidth)
  } else
    label(
      tr('Геометрия фронта недоступна', 'No front geometry available'),
      margin + mapWidth / 2,
      mapY + mapHeight / 2,
      32,
      630,
      muted,
      mapWidth,
      'center',
    )

  if (events.length) {
    const keyX = wide ? margin : margin + mapWidth + 40
    const keyY = wide ? mapY + mapHeight + 46 : mapY
    const keyWidth = right - keyX
    const colWidth = (keyWidth - (columns - 1) * 48) / columns
    label(
      tr('Окружения и отсечения', 'Encirclements and cut-offs'),
      keyX,
      keyY + 18,
      32,
      790,
      ink,
      keyWidth,
      'left',
      face,
    )
    label(
      tr(
        'Номер  /  дивизий на дату   ·   потери оценочные',
        'Number  /  divisions on date   ·   losses estimated',
      ),
      keyX,
      keyY + 56,
      23,
      620,
      muted,
      keyWidth,
    )
    label(
      tr(
        '○ Котёл     ■ Отсечены по суше     ◆ Между сейвами',
        '○ Pocket     ■ Cut off by land     ◆ Between saves',
      ),
      keyX,
      keyY + 84,
      21,
      570,
      muted,
      keyWidth,
    )
    for (const [i, e] of events.entries()) {
      const x = keyX + (i % columns) * (colWidth + 48),
        y = keyY + eventHead + Math.floor(i / columns) * eventHeight
      line(x, y, colWidth)
      badge(c, e, i, x + 43, y + 29)
      const p = repo.prov[e.sample.province]
      const place =
        repo.labels.cities[e.sample.province] ?? (p && repo.labels.states[p[3]]) ?? `#${e.sample.province}`
      const symbol = { ring: '○', land: '■', inferred: '◆' }[e.type]
      label(`${symbol}  ${place}`, x + 100, y + 29, 26, 755, ink, colWidth - 300)
      label(date(e.sample.frame), x + colWidth, y + 29, 24, 710, ink, 187, 'right')
      label(e.tags.join(' · '), x, y + 60, 21, 720, muted, 148)
      const end = e.end === e.sample.frame ? '' : `  ·  ${date(e.end)}`
      label(outcome(e) + end, x + colWidth, y + 60, 21, 660, muted, colWidth - 163, 'right')
      const detail = []
      if (e.parent) detail.push(tr(`часть №${e.parent}`, `part of #${e.parent}`))
      if (e.total && e.total !== e.count) detail.push(tr(`всего ${fmt(e.total)}`, `${fmt(e.total)} in all`))
      if (e.lost) detail.push(tr(`${e.lost} уничтожено`, `${e.lost} destroyed`))
      if (e.out) detail.push(msg.escapedCount(e.out))
      if (e.unknown) detail.push(msg.unknownCount(e.unknown))
      if (!e.total && e.remaining != null)
        detail.push(
          tr(
            `В последнем сейве группы — ${fmt(e.remaining)} див.`,
            `Last observation · ${fmt(e.remaining)} div.`,
          ),
        )
      if (!detail.length)
        detail.push(
          e.reason === 'uncertain' ? tr('Нет данных о потерях', 'No loss data') : msg.noLossesDetected,
        )
      label(detail.join('   ·   '), x, y + 87, 21, 540, muted, colWidth)
    }
  }
  line(margin, statsY, inside, ink, 2.5)
  c.translate(0, statsY)
  drawFrontPage(c, repo, frame, () => {
    label(tr('Численность войск', 'Troop strength'), margin, 65, 36, 790, ink, 670, 'left', face)
    line(margin, 100, 670)
    label(tr('Дата', 'Date'), margin, 132, 23, 600, muted)
    for (const [j, side] of sides.entries())
      label(side.name, margin + 454 + 216 * j, 132, 23, 730, side.color, 188, 'right')
    for (const [i, step] of steps.entries()) {
      const y = 181 + 52 * i
      swatch(margin, y, i)
      label(date(step.n), margin + 69, y + 1, 24, 640, ink, 180)
      const sample = row.samples[step.i]
      for (const [j, s] of sides.entries()) {
        const { value } = sample.values.soldiers[j]
        label(fmt(value), margin + 454 + 216 * j, y + 1, 29, 750, s.color, 197, 'right')
      }
      line(margin, y + 26, 670)
    }
    const note = tr('Показатели на', 'Figures as of') + ' ' + last
    label(note, margin, 531, 25, 670, muted, 670)
  })
  c.restore()
}
