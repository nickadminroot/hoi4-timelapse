import { msg } from './i18n'
import { useId, useMemo, useState, type PointerEvent } from 'react'
import { clamp, dateLabel, fmt, type Replay } from './data'
import { usePlayer } from './player'
import { useSize } from './Timeline'
import { current, type Row } from './metrics'
import {
  chartAxis,
  chartIndex,
  chartLines,
  valueTicks,
  type ChartScale,
  type ChartWindow,
} from './chartWindow'
import { short } from './common'
import './graph.css'

const round = (x: number) => Math.round(x * 10) / 10

// Anchor interior ticks to game hours and fade them near the two date labels.
function timeTicks(repo: Replay, { a, b }: ChartWindow, x: (t: number) => number, mini: boolean) {
  const start = repo.date(a),
    end = repo.date(b)
  const hours = b - a <= 48
  const label = (date: string) =>
    dateLabel(date, mini && start.slice(0, 4) === end.slice(0, 4) ? 'mini' : 'short') +
    (hours ? ' ' + date.slice(11) : '')
  const labels: { x: number; text: string; anchor: 'start' | 'middle' | 'end'; opacity: number }[] = [
    { x: x(a), text: label(start), anchor: 'start', opacity: 1 },
  ]
  const spacing = mini ? 64 : 99
  const w = x(b) - x(a)
  if (w < spacing * 2 || start === end) return labels
  const ideal = ((b - a) * spacing) / w
  const step =
    [1, 3, 6, 12, 24, 48, 120, 240, 360, 720, 1440, 2160, 4380, 8760, 17520, 43800, 87600].find(
      (k) => k >= ideal,
    ) ?? 876000
  const edge = spacing * (hours || start.slice(0, 4) !== end.slice(0, 4) ? 1.43 : 1.1)
  for (let t = Math.ceil(a / step) * step; t < b; t += step) {
    const margin = Math.min(x(t) - x(a), x(b) - x(t))
    if (margin < edge) continue
    const date = repo.date(t)
    const text = hours ? date.slice(11) : dateLabel(date, b - a >= 8760 ? 'short' : 'mini')
    labels.push({ x: x(t), text, anchor: 'middle', opacity: clamp((margin - edge) / 16, 0, 1) })
  }
  labels.push({ x: x(b), text: label(end), anchor: 'end', opacity: 1 })
  return labels
}

function graphModel(
  repo: Replay,
  rows: Row[],
  range: ChartWindow,
  scale: ChartScale,
  width: number,
  height: number,
  mini: boolean,
  spark: boolean,
  stacked: boolean,
) {
  const w = Math.max(mini ? 80 : 155, width),
    h = Math.max(spark ? 45 : 72, height)
  const l = spark ? 4 : mini ? 57 : w > 420 ? 86 : 60,
    r = w - (mini ? 6 : 15),
    top = mini ? 9 : 19,
    bottom = h - (spark ? 7 : mini ? 22 : 30)
  const axis = chartAxis(range, l, r)
  const x = (t: number) => round(axis.x(t))
  // Area layers must include their zero baseline even in a scrolling window.
  const { lines, lo, hi, marks, none } = chartLines(
    repo,
    rows,
    stacked ? { ...scale, mode: 'absolute' } : scale,
    range,
  )
  const y = (v: number) => round(bottom - ((v - lo) / (hi - lo)) * (bottom - top))
  const count = clamp((bottom - top) / (mini ? 30 : 52), 2, 9)
  const horizontal = valueTicks(lo, hi, count).map(({ value, label }) => ({ y: y(value), val: label }))
  const vertical = spark ? [] : timeTicks(repo, range, x, mini)
  const showDots = range.last - range.first + 1 < Math.max(2, (r - l) / (mini ? 20 : 10))
  const baseline = stacked ? y(0) : bottom
  const paths = lines.map(({ segments }, i) => {
    let path = '',
      shade = ''
    const dots: [number, number][] = []
    for (const segment of segments) {
      const d = segment
        .map(([time, v], j) => {
          const u = x(time),
            t = y(v)
          if (
            segment.length === 1 ||
            (showDots && time >= repo.clock[range.first] && time <= repo.clock[range.last])
          )
            dots.push([u, t])
          return `${j ? 'L' : 'M'}${u} ${t}`
        })
        .join('')
      path += d
      if (stacked || lines.length <= 3)
        shade += `${d}L${x(segment.at(-1)![0])} ${baseline}L${x(segment[0][0])} ${baseline}Z`
    }
    return { d: path, area: shade, dots, key: rows[i].key, color: rows[i].color }
  })
  return { l, r, top, bottom, paths, horizontal, vertical, marks: marks.map(x), x, y, time: axis.time, none }
}
export type GraphProps = {
  rows: Row[]
  range: ChartWindow
  scale: ChartScale
  bands?: { from: number; to: number; color: string }[]
  // Signed area layers are cumulative boundaries, in back-to-front order.
  stacked?: boolean
  splitFill?: [string, string]
  readings?: Row[]
  mini?: boolean
  spark?: boolean
  places?: number
  unit?: string
  label?: string
  base?: number
  onBase?: (i: number) => void
}
export function Graph({
  rows,
  range,
  scale,
  mini = false,
  spark = false,
  places = 0,
  unit = '',
  label = msg.overTime,
  base,
  onBase,
  bands,
  stacked = false,
  splitFill,
  readings = rows,
}: GraphProps) {
  const p = usePlayer(),
    r = p.repo,
    { ref, w, h } = useSize(),
    uid = 'plot' + useId().replace(/[^a-z0-9]/gi, '')
  // Freeze the time mapping for the duration of a drag. Otherwise each seek
  // moves the window under the pointer and the next event seeks even further.
  const [held, hold] = useState<ChartWindow>(),
    [pointer, mark] = useState<number>(),
    view = held ?? range
  const model = useMemo(
    () => graphModel(r, rows, view, scale, w, h, mini, spark, stacked),
    [r, rows, view, scale, w, h, mini, spark, stacked],
  )
  const { l, x, y, top, bottom, paths, horizontal, vertical, marks, none } = model
  function seek(e: PointerEvent<HTMLDivElement>, start = false) {
    const u = e.clientX - e.currentTarget.getBoundingClientRect().left
    const time = model.time(u)
    const idx = chartIndex(r.clock, view, time)
    mark(u)
    if (start && e.shiftKey && onBase) {
      if (idx != null) onBase(idx)
      return
    }
    if (start) {
      hold(view)
      e.currentTarget.setPointerCapture(e.pointerId)
    }
    if (start || held) p.seek(start && idx != null ? r.clock[idx] : time)
  }
  function release() {
    hold(undefined)
    mark(undefined)
  }
  const cursor = pointer == null ? undefined : chartIndex(r.clock, view, model.time(pointer))
  const date = cursor != null ? r.meta.frames[cursor] : null,
    pos = x(p.m.clock),
    cx = cursor != null ? x(r.clock[cursor]) : 0
  const baseX = base != null && r.clock[base] >= view.a && r.clock[base] <= view.b ? x(r.clock[base]) : -1
  return (
    <div
      ref={ref}
      className={'graph' + (mini ? ' small' : '')}
      role="group"
      aria-label={label}
      onPointerMove={(e) => seek(e)}
      onPointerDown={(e) => {
        if (!e.button) seek(e, true)
      }}
      onPointerUp={release}
      onLostPointerCapture={release}
      onPointerLeave={() => {
        if (!held) mark(undefined)
      }}
    >
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <clipPath id={uid}>
            <rect x={l - 4} width={model.r - l + 8} y={top - 5} height={bottom - top + 10} />
          </clipPath>
          {paths.map((row) => (
            <linearGradient x1="0" y1="0" x2="0" y2="1" id={uid + row.key} key={row.key}>
              <stop offset="0" stopColor={row.color} stopOpacity={mini ? 0.16 : 0.12} />
              <stop offset="1" stopColor={row.color} stopOpacity={0.008} />
            </linearGradient>
          ))}
          {splitFill && (
            <linearGradient
              id={uid + 'net'}
              gradientUnits="userSpaceOnUse"
              x1="0"
              x2="0"
              y1={top}
              y2={bottom}
            >
              <stop offset={clamp((y(0) - top) / (bottom - top), 0, 1)} stopColor={splitFill[0]} />
              <stop offset={clamp((y(0) - top) / (bottom - top), 0, 1)} stopColor={splitFill[1]} />
            </linearGradient>
          )}
        </defs>
        {bands?.map(({ from, to, color }) => {
          const start = Math.max(view.a, r.clock[from]),
            end = Math.min(view.b, r.clock[to])
          if (end <= start) return null
          return (
            <g key={from} fill={color}>
              <rect x={x(start)} y={top} width={x(end) - x(start)} height={bottom - top} opacity={0.26} />
              <rect x={x(start)} y={top} width={x(end) - x(start)} height={3} />
            </g>
          )
        })}
        {horizontal.map((g) => (
          <g key={g.y}>
            <line
              x1={l}
              x2={model.r}
              y1={g.y}
              y2={g.y}
              stroke="#2a394a"
              strokeDasharray={g.y === bottom ? '' : '3 3'}
            />
            {!spark && (
              <text
                textAnchor="end"
                x={l - 7}
                y={g.y + 3.3}
                textLength={g.val.length * (mini ? 5.6 : 6.7) > l - 6 ? l - 6 : undefined}
                lengthAdjust="spacingAndGlyphs"
              >
                {g.val}
              </text>
            )}
          </g>
        ))}
        {vertical.map((g, i) => (
          <g key={i} opacity={g.opacity}>
            <text textAnchor={g.anchor} y={bottom + (mini ? 17 : 22)} x={g.x}>
              {g.text}
            </text>
            {!mini && <line x1={g.x} x2={g.x} y1={top} y2={bottom} stroke="#213142" strokeDasharray="3 4" />}
          </g>
        ))}
        <g clipPath={`url(#${uid})`}>
          {marks.map((v) => (
            <line key={v} stroke="#ffbd62" strokeDasharray="2 3" x1={v} x2={v} y1={top} y2={bottom} />
          ))}
          {stacked ? (
            <>
              {paths.map((row) => (
                <path key={row.key} d={row.area} fill={splitFill ? `url(#${uid}net)` : row.color} />
              ))}
              <line x1={l} x2={model.r} y1={y(0)} y2={y(0)} stroke="#c4d9f0" />
              {splitFill &&
                paths.map((row) => (
                  <path key={row.key} d={row.d} stroke={row.color} strokeWidth="1.8" fill="none" />
                ))}
            </>
          ) : (
            paths.map((row) => (
              <g key={row.key}>
                {paths.length <= 3 && row.area && <path d={row.area} fill={`url(#${uid + row.key})`} />}
                <path
                  d={row.d}
                  stroke={row.color}
                  strokeWidth={mini ? 1.8 : 2.2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  fill="none"
                />
                {row.dots.map(([u, v], i) => (
                  <circle key={i} fill={row.color} r={mini ? 1.9 : 2.7} cx={u} cy={v} />
                ))}
              </g>
            ))
          )}
          {baseX >= l && (
            <line x1={baseX} x2={baseX} y1={top} y2={bottom} stroke="#fbc477" strokeDasharray="3 3" />
          )}
          {pos >= l && pos <= model.r && (
            <>
              <line stroke="#c4d9f0" strokeOpacity={0.77} x1={pos} x2={pos} y1={top - 3} y2={bottom} />
              {!stacked &&
                rows.map((row) => {
                  const v = current(p, row)
                  if (v == null) return null
                  return (
                    <circle
                      key={row.key}
                      r={mini ? 3.4 : 4.4}
                      cx={pos}
                      cy={y(v)}
                      fill={row.color}
                      stroke="#0b1520"
                      strokeWidth="1.5"
                    />
                  )
                })}
            </>
          )}
          {cursor != null && (
            <>
              <line stroke="#99abc2" x1={cx} x2={cx} y1={top} y2={bottom} strokeDasharray="4 3" />
              {!stacked &&
                rows.map((row) => {
                  const v = row.values[cursor]
                  return v == null ? null : (
                    <circle
                      key={row.key}
                      fill="#081627"
                      stroke={row.color}
                      strokeWidth={2}
                      r={mini ? 2.6 : 4}
                      cx={cx}
                      cy={y(v)}
                    />
                  )
                })}
            </>
          )}
        </g>
      </svg>
      {cursor != null && date ? (
        <div
          className="graph-hint"
          style={{
            left: clamp(
              cx + (cx > w * 0.52 ? -(mini ? 180 : 248) : 12),
              2,
              Math.max(2, w - (mini ? 170 : 239)),
            ),
          }}
        >
          <small>
            {dateLabel(date.date, 'short')} · {date.date.slice(11)} · №{date.frame}
          </small>
          {readings.map((row) => (
            <div className="row" key={row.key}>
              <span className="square" style={{ color: row.color }} />
              <span className="ellipsis">{short(row.nameAt?.(cursor) ?? row.name)}</span>
              <b className="num">
                {fmt(row.values[cursor], places)}
                {unit && !mini ? ' ' + unit : ''}
              </b>
            </div>
          ))}
        </div>
      ) : (
        none && <div className="graph-empty">{msg.noDataForTheSelectedDates}</div>
      )}
    </div>
  )
}
