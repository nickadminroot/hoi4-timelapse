import { clamp, dateLabel, fmt, type Replay } from '../src/data'
import { results } from '../src/episodes'
import { language, msg } from '../src/i18n'
import type { History } from './frontHistory'
import type { FrontFrame } from './frontPage'
import { drawSummary, summaryHeight } from './staticFrontSummary'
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
  // The geographic frame stays fixed. Let the thumbnails occupy two rows
  // when a single row would make a winding border hard to follow.
  const side = !wide && mapHeight - keyHeight >= 580 && steps.length <= 4
  const across =
    !side && (steps.length <= 4 || mapWidth / mapHeight < 0.82) ? steps.length : Math.ceil(steps.length / 2)
  const rowsOfMaps = previews ? Math.ceil(steps.length / across) : 0
  const thumbnailHeight =
    clamp(Math.ceil(((inside / Math.max(1, across)) * mapHeight) / mapWidth), 210, 408) + 65
  const previewHeight = previews && !side ? rowsOfMaps * thumbnailHeight + 18 : 0
  return {
    steps,
    events,
    bounds,
    mapWidth,
    mapHeight,
    columns,
    wide,
    extra:
      !wide && (!previews || !side) && mapHeight - keyHeight >= 445
        ? {
            x: margin + mapWidth + 40,
            y: mapY + keyHeight + 48,
            w: inside - mapWidth - 40,
            h: mapHeight - keyHeight - 48,
          }
        : undefined,
    preview: previews
      ? {
          x: side ? margin + mapWidth + 40 : margin,
          y: mapY + (side ? keyHeight + 20 : main + 52),
          columns: across,
          height: side ? Math.floor((mapHeight - keyHeight - 20) / rowsOfMaps) : thumbnailHeight,
        }
      : undefined,
    statsY: mapY + main + previewHeight + 52,
  }
}
export function staticFrontSize(row: History, repo: HistorySource): [number, number] {
  return [width, layout(row, repo).statsY + summaryHeight]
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
  const { page } = frame,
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
  c.fillRect(0, 0, width, statsY + summaryHeight)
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
    c.beginPath()
    c.rect(-1, -1, mapWidth + 2, mapHeight + 2)
    c.clip()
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
        const top = y + Math.floor(i / columns) * height,
          pad = (columns - Math.min(columns, steps.length - Math.floor(i / columns) * columns)) / 2,
          left = x + ((i % columns) + pad) * (w + gap),
          h = height - 65,
          scale = Math.min(w / mapWidth, h / mapHeight),
          edge = left + (w - scale * mapWidth) / 2
        const snapshot =
          i === 0
            ? ground
            : await baseMap(
                row.hours[s.i],
                [map.view[0], map.view[1], map.view[2] * scale],
                Math.round(mapWidth * scale),
                Math.round(mapHeight * scale),
              )
        miniature(c, snapshot, map, paths[i], colors[i], left, top, w, h)
        const start = Math.max(left, Math.min(edge, left + w - 234))
        swatch(start, top + h + 28, i, 46)
        label(date(s.n), start + 61, top + h + 29, 26, 720, ink, w - 65)
      }
    }
    const note = [tr('Фон обзора на', 'Overview as of') + ' ' + date(mapStep.n)]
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
  drawSummary(
    c,
    repo,
    frame,
    steps,
    colors,
    date,
    sheet.extra && { ...sheet.extra, y: sheet.extra.y - statsY },
  )
  c.restore()
}
