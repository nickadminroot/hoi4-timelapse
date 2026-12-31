import { addHours, clamp, dateLabel, fmt, locate } from '../src/data'
import { language } from '../src/i18n'
import {
  balance,
  minimumMissing,
  stack,
  shortageBands,
  shortageColor,
  resourceColor,
  resourceOrder,
  type Curve,
  type TradeHistory,
} from '../src/trade'
import { absoluteAxis, yearTicks } from './absoluteAxis'
import type { Side } from './finaleData'
import { hair, ink, muted, tr, type PageArt, type Section } from './pageArt'
import { resourcePath } from './resourcePage'
import { H, W } from './scene'
import { face } from './sidebar'

// Each rate lasts until the next save. Duplicate timestamps add no duration.
export function meanRate(hours: number[], values: Curve) {
  let total = 0,
    span = 0
  for (let i = 0; i < hours.length - 1; i++) {
    const v = values[i],
      dt = hours[i + 1] - hours[i]
    if (v != null && dt > 0) {
      total += v * dt
      span += dt
    }
  }
  return span ? total / span : null
}

function number(v: number | null, sign = false) {
  if (v == null) return '—'
  const n = Math.abs(v)
  if (n < 0.000005) return '0'
  const places = n < 1 ? Math.min(5, Math.ceil(-Math.log10(n)) + 1) : n < 1000 ? 1 : 0
  return (v < 0 ? '−' : sign ? '+' : '') + fmt(n, places)
}

const surplus = '#14725a',
  deficit = '#ae382a'

export function tradeRows(data: TradeHistory, side: Side) {
  const s = data.sides[side]
  return resourceOrder(Object.keys(data.labels)).map((key, i) => ({
    name: data.labels[key][language],
    color: resourceColor(key, i),
    used: s.lines[key]?.used,
    trade: s.trade[key],
  }))
}
type Rows = ReturnType<typeof tradeRows>

// One linear scale for all materials in this alliance, fixed during playback.
function axis(curves: Curve[], symmetric = false) {
  let high = 0,
    low = 0
  for (const curve of curves)
    for (const value of curve) {
      high = Math.max(high, value ?? 0)
      low = Math.min(low, value ?? 0)
    }
  if (symmetric) {
    high = Math.max(high, -low, 1)
    low = -high
  }
  const step = absoluteAxis(high - low).ticks[1]
  const min = Math.floor(low / step),
    max = Math.max(min + 1, Math.ceil(high / step))
  return {
    min: min * step,
    max: max * step,
    ticks: Array.from({ length: max - min + 1 }, (_, i) => (min + i) * step),
  }
}

type Axis = ReturnType<typeof axis>

// The three panels share one horizontal transform and reveal the same interval.
function panel(
  a: PageArt,
  years: ReturnType<typeof yearTicks>,
  left: number,
  width: number,
  top: number,
  bottom: number,
  { min, max, ticks }: Axis,
  sheet: boolean,
) {
  const right = left + width,
    c = a.c,
    y = (n: number) => bottom - ((bottom - top) * (n - min)) / (max - min)
  function draw(f: number, paint: (cursor: number) => void, underlay?: (cursor: number) => void) {
    const cursor = left + f * width
    underlay?.(cursor)
    for (const t of ticks) {
      a.line(left, y(t), right, y(t), t === 0 ? '#77868d' : hair, t === 0 ? 1.6 : 1)
      a.label(fmt(t), left - 8, y(t), 18, t === 0 ? 760 : 580, 'right', t === 0 ? ink : muted, 49)
    }
    for (const tick of years) {
      const px = left + width * tick.x
      a.line(px, top, px, bottom, hair)
      a.label(
        tick.label,
        px,
        bottom + 20,
        17,
        620,
        tick.x === 1 ? 'right' : tick.x === 0 && years.length === 2 ? 'left' : 'center',
        muted,
      )
    }
    c.save()
    c.beginPath()
    c.rect(left - 1, top - 2, cursor - left + 1, bottom - top + 4)
    c.clip()
    c.lineJoin = 'round'
    paint(cursor)
    c.restore()
    if (!sheet) a.line(cursor, top - 2, cursor, bottom + 2, '#233d4e8c', 1.5)
  }
  return { y, draw }
}

function column(
  a: PageArt,
  data: TradeHistory,
  code: Side,
  x: number,
  w: number,
  sheet: boolean,
  factoryAxis: Axis,
) {
  const c = a.c,
    side = data.sides[code],
    rows = tradeRows(data, code),
    { hours } = data,
    start = hours[0],
    span = hours.at(-1)! - start,
    left = x + 55,
    width = w - 66,
    xs = hours.map((h) => left + (width * (h - start)) / span),
    years = yearTicks(start, start + span, 44 / width)
  if (years.length < 2) {
    const first = a.repo.meta.frames[data.first - 1].date
    years.splice(
      0,
      years.length,
      { x: 0, label: dateLabel(first, 'short') },
      { x: 1, label: dateLabel(addHours(first, span), 'short') },
    )
  }
  const plot = (t: number, b: number, ax: Axis) => panel(a, years, left, width, t, b, ax, sheet)
  const supplies = rows.flatMap((row) => (row.used ? [{ color: row.color, curve: row.used }] : [])),
    top = sheet ? 138 : 124,
    bottom = sheet ? 435 : 337,
    inputs = plot(top, bottom, axis(supplies.map((r) => r.curve))),
    lines = supplies.map((r) => ({ ...r, path: resourcePath(r.curve, xs, inputs.y).path })),
    bands = shortageBands(Object.values(side.lines)).map(({ from, to, color }) => ({
      start: xs[from],
      end: xs[to],
      color,
    })),
    exports = stack(rows, 'sold'),
    imports = stack(rows, 'bought'),
    flowTop = sheet ? 555 : 447,
    flowBottom = sheet ? 814 : 643,
    flows = plot(flowTop, flowBottom, axis([exports[0]?.values ?? [], imports[0]?.values ?? []])),
    layers = [...exports, ...imports].map((r) => ({
      color: r.color,
      fill: resourcePath(r.values, xs, flows.y).fill,
    })),
    upper = sheet ? 939 : 754,
    lower = sheet ? 1248 : 995,
    factories = plot(upper, lower, factoryAxis),
    cash = side.factories,
    values = cash && [cash.sold, cash.bought, balance(cash)],
    means = sheet && values?.map((v) => meanRate(hours, v)),
    net = values && resourcePath(values[2], xs, factories.y)

  // Only the reveal edge moves. Rasterise the overlapping fills once at the
  // output resolution instead of tessellating thousands of intervals per frame.
  function paintTrade(ctx: CanvasRenderingContext2D) {
    for (const layer of layers) {
      ctx.fillStyle = layer.color
      ctx.fill(layer.fill)
    }
  }
  let tile: HTMLCanvasElement | undefined
  function paintLayers() {
    if (sheet || typeof document === 'undefined') return paintTrade(c)
    const scale = c.getTransform().a,
      x = Math.floor(left),
      y = flowTop,
      w = Math.ceil(left + width) - x,
      h = flowBottom - y
    if (!tile) {
      tile = document.createElement('canvas')
      tile.width = w * scale
      tile.height = h * scale
      const ctx = tile.getContext('2d', { willReadFrequently: true })!
      ctx.scale(scale, scale)
      ctx.translate(-x, -y)
      paintTrade(ctx)
    }
    c.drawImage(tile, x, y, w, h)
  }

  return (at: number, f: number) => {
    a.bar(x, sheet ? 76 : 65, w, 5, a.accent[code])
    a.label(a.names[code], x + w / 2, sheet ? 105 : 94, 29, 800, 'center', ink, w, face)
    if (lines.length)
      inputs.draw(
        f,
        () => {
          for (const line of lines) {
            c.strokeStyle = line.color
            c.lineWidth = 3.2
            c.stroke(line.path)
          }
        },
        (cursor) => {
          a.bar(left, top, width, bottom - top, '#ffffff')
          for (const b of bands) {
            if (b.start >= cursor) break
            const size = Math.min(cursor, b.end) - b.start
            c.save()
            c.globalAlpha *= 0.4
            a.bar(b.start, top, size, bottom - top, b.color)
            c.restore()
            a.bar(b.start, top, size, 5, b.color)
          }
        },
      )
    if (layers.length)
      flows.draw(f, (cursor) => {
        paintLayers()
        const zero = flows.y(0)
        a.line(left, zero, cursor, zero, ink, 1.8)
      })
    if (!values || !net) return
    const zero = factories.y(0)
    factories.draw(f, (cursor) => {
      for (const [y, h, color] of [
        [upper, zero - upper, '#8fceb4'],
        [zero, lower - zero, '#f1a18e'],
      ] as const) {
        c.save()
        c.beginPath()
        c.rect(left, y, width, h)
        c.clip()
        c.fillStyle = color
        c.fill(net.fill)
        c.restore()
      }
      a.line(left, zero, cursor, zero, '#647581', 1.6)
      c.strokeStyle = ink
      c.lineWidth = 2.6
      c.stroke(net.path)
    })
    const [received, paid, total] = means || values.map((v) => v[at]),
      y = sheet ? 1319 : 1050,
      mid = x + w / 2
    a.label(number(received), mid - 91, y, 30, 740, 'right', surplus, 92)
    a.label('−', mid - 65, y, 26, 700, 'center', muted)
    a.label(number(paid), mid - 4, y, 30, 740, 'center', deficit, 80)
    a.label('=', mid + 57, y, 26, 700, 'center', muted)
    a.label(
      number(total, true),
      mid + 79,
      y,
      36,
      830,
      'left',
      total ? (total > 0 ? surplus : deficit) : ink,
      108,
    )
  }
}

function composition(a: PageArt, data: TradeHistory, codes: readonly Side[], sheet: boolean) {
  const width = sheet ? Math.max(W, codes.length * 608) : W,
    height = sheet ? 1360 : H,
    pad = 34,
    gap = 38,
    pitch = (width - 2 * pad + gap) / codes.length,
    rows = tradeRows(data, codes[0]),
    factoryAxis = axis(
      codes.flatMap((code) => {
        const pair = data.sides[code].factories
        return pair ? [balance(pair)] : []
      }),
      true,
    ),
    charts = codes.map((code, i) => column(a, data, code, pad + i * pitch, pitch - gap, sheet, factoryAxis)),
    first = a.repo.meta.frames[data.first - 1].date,
    { hours } = data,
    start = hours[0],
    span = hours.at(-1)! - start
  const legend = (list: Rows, y: number, x: number, end: number, solid = false) => {
    if (!list.length) return
    const cell = (end - x) / list.length
    list.forEach((r, i) => {
      const u = x + i * cell
      a.bar(u, y - (solid ? 8 : 2.5), 21, solid ? 16 : 5, r.color)
      a.label(r.name, u + 29, y, 22, 690, 'left', ink, cell - 37)
    })
  }
  const draw = (f: number) => {
    const at = locate(hours, start + span * f),
      day = dateLabel(addHours(first, span * f), 'short'),
      tradeY = sheet ? 509 : 404,
      factoryY = sheet ? 889 : 712
    a.label(tr('Потребление на линиях', 'Production inputs'), pad, 34, 36, 820, 'left', ink, 458, face)
    legend(
      rows.filter((r) => r.used),
      34,
      526,
      width - (sheet ? 490 : 660),
    )
    const x = width - (sheet ? 400 : 570)
    a.label(
      tr(`Дефицит от ${minimumMissing} ед.`, `Shortage of ${minimumMissing}+ units`),
      x - 75,
      34,
      22,
      700,
      'left',
      muted,
      172,
    )
    a.label('10%', x + 145, 34, 21, 670, 'right', ink)
    for (let i = 0; i < 50; i++) a.bar(x + 157 + i * 1.8, 25, 2.3, 18, shortageColor(0.1 + (0.2 * i) / 49))
    a.label('30%+', x + 260, 34, 21, 670)
    if (!sheet) a.label(day, width - pad, 34, 28, 740, 'right', ink, 260, face)
    a.line(pad, tradeY - 31, width - pad, tradeY - 31)
    a.label(tr('Внешняя торговля', 'External trade'), pad, tradeY, 35, 820, 'left', ink, 353, face)
    a.label(tr('↑ Продажи    ↓ Закупки', '↑ Exports    ↓ Imports'), 408, tradeY, 24, 710, 'left', muted, 251)
    legend(
      rows.filter((r) => r.trade),
      tradeY,
      693,
      width - pad,
      true,
    )
    a.line(pad, factoryY - 31, width - pad, factoryY - 31)
    a.label(tr('Баланс фабрик', 'Factory balance'), pad, factoryY, 36, 820, 'left', ink, 360, face)
    a.label(tr('Получено за экспорт', 'Earned from exports'), 439, factoryY, 25, 740, 'left', surplus, 303)
    a.label('−', 763, factoryY, 26, 740, 'center', muted)
    a.label(tr('Отдано за импорт', 'Spent on imports'), 805, factoryY, 25, 740, 'left', deficit, 275)
    a.label('=', 1100, factoryY, 26, 740, 'center', muted)
    a.label(tr('Сальдо', 'Net'), 1145, factoryY, 26, 820)
    if (sheet)
      a.label(tr('Среднее за период', 'Period average'), width - pad, factoryY, 25, 720, 'right', muted)
    for (const plot of charts) plot(at, f)
  }
  return { width, height, draw }
}

export function tradeSection(a: PageArt, codes: readonly Side[]): Section {
  const data = a.stats.trade!,
    seconds = 20
  const movie: ReturnType<typeof composition>[] = []
  return {
    seconds: Math.ceil(codes.length / 4) * seconds,
    draw(time) {
      const i = Math.min(Math.floor(time / seconds), Math.ceil(codes.length / 4) - 1)
      movie[i] ??= composition(a, data, codes.slice(i * 4, i * 4 + 4), false)
      movie[i].draw(clamp((time - i * seconds - 1) / (seconds - 4), 0, 1))
    },
    sheets(title) {
      if (!Object.keys(data.labels).length && !data.sides[codes[0]].factories) return []
      const count = Math.ceil(codes.length / 4)
      return Array.from({ length: count }, (_, i) => {
        const group = codes.slice(i * 4, i * 4 + 4)
        const { width, height, draw } = composition(a, data, group, true)
        return {
          key: i ? `trade-${i + 1}` : 'trade',
          title: count > 1 ? `${title} · ${i + 1}/${count}` : title,
          camps: group.map((code) => a.names[code]),
          width,
          height,
          draw: () => draw(1),
        }
      })
    },
  }
}
