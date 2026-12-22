import { useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { clamp, dateLabel, fmt, nearest, type Replay } from './data'
import { usePlayer, windowFor, type Player, type WindowSize } from './player'
import { ticks, useSize } from './Timeline'
import { current, type Row } from './metrics'
import { short } from './common'
import './graph.css'

const round = (x: number) => Math.round(x * 10) / 10
function axis(v: number, prec = 1) {
  const n = Math.abs(v)
  if (n >= 1e9) return fmt(v / 1e9, 2) + ' млрд'
  if (n >= 1e6) return fmt(v / 1e6, 2) + ' млн'
  if (n >= 10000) return fmt(v / 1000, 1) + ' к'
  return fmt(v, prec)
}
export const ranges: { key: WindowSize; label: string }[] = [
  { key: 'week', label: '7 дн.' },
  { key: 'month', label: '30 дн.' },
  { key: 'quarter', label: '90 дн.' },
  { key: 'year', label: 'Год' },
  { key: 'life', label: 'Фронт' },
  { key: 'all', label: 'Всё' },
]
export function useInterval(p: Player, span: WindowSize, track = 0): [number, number] {
  const pos = p.requested ?? p.m.clock
  const ref = useRef({ span, track, a: -1, b: -1 })
  const v = ref.current
  if (v.span !== span || v.track !== track || pos < v.a || pos > v.b || v.a < 0) {
    const [a, b] = windowFor(p, span, track, pos)
    ref.current = { span, track, a, b: Math.max(a + 1, b) }
  }
  return [ref.current.a, ref.current.b]
}
function graphModel(
  repo: Replay,
  rows: Row[],
  a: number,
  b: number,
  width: number,
  height: number,
  zero: boolean,
  mini: boolean,
) {
  const w = Math.max(mini ? 80 : 155, width),
    h = Math.max(72, height)
  const l = mini ? 46 : w > 420 ? 76 : 52,
    r = w - (mini ? 8 : 15),
    top = mini ? 9 : 19,
    bottom = h - (mini ? 22 : 30)
  const x = (c: number) => round(l + ((r - l) * (c - a)) / Math.max(1, b - a)),
    clock = repo.clock
  let min = Infinity,
    max = -Infinity,
    n = 0
  const points: number[] = [],
    marks: number[] = []
  for (let i = 0; i < clock.length; i++) {
    if (clock[i] < a || clock[i] > b) continue
    points.push(i)
    if (i && repo.meta.frames[i - 1].run !== repo.meta.frames[i].run) marks.push(x(clock[i]))
    for (const row of rows) {
      const y = row.values[i]
      if (y != null) {
        min = Math.min(min, y)
        max = Math.max(max, y)
        n++
      }
    }
  }
  const left = nearest(clock, a),
    right = nearest(clock, b),
    from = Math.max(0, left - 1),
    until = Math.min(clock.length - 1, right + 1)
  if (!n) {
    for (const row of rows)
      for (let i = from; i <= until; i++) {
        const v = row.values[i]
        if (v != null) {
          min = Math.min(min, v)
          max = Math.max(max, v)
          n++
        }
      }
  }
  if (!n) {
    min = 0
    max = 1
  }
  if (zero) {
    min = Math.min(min, 0)
    max = Math.max(max, 0)
  }
  if (min === max) {
    min -= Math.abs(min) * 0.08 || 0
    max += Math.abs(max) * 0.08 || 1
  }
  const step = (max - min) / Math.max(2, Math.min(8, Math.floor((bottom - top) / (mini ? 32 : 55)))),
    scale = Math.pow(10, Math.floor(Math.log10(step)))
  const unit = ([1, 2, 2.5, 5, 10].find((k) => k * scale >= step) || 10) * scale
  const lo = Math.floor(min / unit) * unit,
    hi = Math.ceil(max / unit) * unit
  const y = (v: number) => round(bottom - ((v - lo) / (hi - lo)) * (bottom - top))
  const horizontal = []
  const precision = clamp(1 - Math.floor(Math.log10(unit)), 0, 5)
  for (let k = 0; k <= Math.round((hi - lo) / unit); k++) {
    const val = lo + k * unit
    horizontal.push({ y: y(val), val: axis(Math.abs(val) < unit * 1e-7 ? 0 : val, precision) })
  }
  const vertical = ticks(repo, a, b, r - l, mini ? 78 : 114)
  const paths = rows.map((row) => {
    let path = '',
      shade = '',
      startX: number | undefined,
      endX = 0
    const dots = [] as [number, number][]
    function close() {
      if (startX !== undefined) {
        shade += `L${endX} ${bottom}L${startX} ${bottom}Z`
        startX = undefined
      }
    }
    for (let i = from; i <= until; i++) {
      const v = row.values[i]
      if (v == null) {
        close()
        continue
      }
      if (i && repo.meta.frames[i - 1].run !== repo.meta.frames[i].run) close()
      const u = x(clock[i]),
        t = y(v),
        cmd = `${startX === undefined ? 'M' : 'L'}${u} ${t}`
      path += cmd
      shade += cmd
      if (
        points.length < Math.max(2, (r - l) / (mini ? 20 : 10)) ||
        (startX === undefined && row.values[i + 1] == null)
      )
        dots.push([u, t])
      startX ??= u
      endX = u
    }
    close()
    return { d: path, area: shade, dots, key: row.key, color: row.color }
  })
  return { l, r, top, bottom, paths, horizontal, vertical, w, h, marks, x, y, none: !n }
}
export type GraphProps = {
  rows: Row[]
  a: number
  b: number
  mini?: boolean
  zero?: boolean
  places?: number
  unit?: string
  label?: string
  base?: number
  onBase?: (i: number) => void
}
export function Graph({
  rows,
  a,
  b,
  mini = false,
  zero = false,
  places = 0,
  unit = '',
  label = 'Динамика',
  base,
  onBase,
}: GraphProps) {
  const p = usePlayer(),
    r = p.repo,
    { ref, w, h } = useSize(),
    uid = 'plot' + useId().replace(/[^a-z0-9]/gi, '')
  const model = useMemo(() => graphModel(r, rows, a, b, w, h, zero, mini), [r, rows, a, b, w, h, zero, mini])
  const [cursor, mark] = useState<number | undefined>(),
    drag = useRef(false)
  const { l, x, y, top, bottom, paths, horizontal, vertical, marks, none } = model
  function seek(e: PointerEvent<HTMLDivElement>, start = false) {
    const clock =
      a +
      clamp((e.clientX - e.currentTarget.getBoundingClientRect().left - l) / (model.r - l), 0, 1) * (b - a)
    const idx = nearest(r.clock, clock)
    mark(idx)
    if (e.shiftKey && onBase && start) {
      onBase(idx)
      return
    }
    if (start || drag.current) p.seek(clock, start)
  }
  const date = cursor != null ? r.meta.frames[cursor] : null,
    pos = x(p.m.clock),
    cx = cursor != null ? x(r.clock[cursor]) : 0
  const baseX = base != null ? x(r.clock[base]) : -1
  return (
    <div
      ref={ref}
      className={'graph' + (mini ? ' small' : '')}
      role="group"
      aria-label={label}
      onPointerMove={(e) => seek(e)}
      onPointerDown={(e) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = !(e.shiftKey && onBase)
        seek(e, true)
      }}
      onPointerUp={(e) => {
        drag.current = false
        if (e.pointerType === 'touch') mark(undefined)
      }}
      onLostPointerCapture={() => {
        drag.current = false
      }}
      onPointerLeave={() => {
        if (!drag.current) mark(undefined)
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
        </defs>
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
            <text textAnchor="end" x={l - 7} y={g.y + 3.3}>
              {g.val}
            </text>
          </g>
        ))}
        {vertical.map((g, i) => (
          <g key={i}>
            <text textAnchor={i ? 'middle' : 'start'} y={bottom + (mini ? 17 : 22)} x={l + g.x}>
              {mini && b - a < 365 * 24 ? dateLabel(r.date(g.time), 'mini') : g.label}
            </text>
            {!mini && (
              <line x1={l + g.x} x2={l + g.x} y1={top} y2={bottom} stroke="#213142" strokeDasharray="3 4" />
            )}
          </g>
        ))}
        <g clipPath={`url(#${uid})`}>
          {marks.map((v) => (
            <line key={v} stroke="#ffbd62" strokeDasharray="2 3" x1={v} x2={v} y1={top} y2={bottom} />
          ))}
          {paths.map((row) => (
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
          ))}
          {baseX >= l && (
            <line x1={baseX} x2={baseX} y1={top} y2={bottom} stroke="#fbc477" strokeDasharray="3 3" />
          )}
          {pos >= l && pos <= model.r && (
            <>
              <line stroke="#c4d9f0" strokeOpacity={0.77} x1={pos} x2={pos} y1={top - 3} y2={bottom} />
              {rows.map((row) => {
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
              {rows.map((row) => {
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
          {rows.map((row) => (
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
        none && <div className="graph-empty">Нет данных на выбранных датах</div>
      )}
    </div>
  )
}
