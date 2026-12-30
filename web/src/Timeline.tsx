import { msg } from './i18n'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import {
  Bookmark,
  CalendarDays,
  ChevronDown,
  Download,
  Minus,
  Pause,
  Play,
  Plus,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Check,
} from 'lucide-react'
import { api, clamp, dateLabel, fmt, nearest, parts, type Occurrence, type Replay } from './data'
import { usePlayer, type Player, speeds } from './player'
import { Button, usePopup, vars } from './common'
import { eventClock } from './episodes'
import { eventName } from './event'
import './timeline.css'
export function DownloadLink({
  p,
  frame = p.closest + 1,
  compact = false,
}: {
  p: Player
  frame?: number
  compact?: boolean
}) {
  const a = p.repo.meta.frames[frame - 1],
    title = msg.downloadSaveTitle(frame, dateLabel(a.date), a.date.slice(11), fmt(a.bytes / 1048576, 1))
  return (
    <a
      className={'download ' + (compact ? 'ctrl' : 'action')}
      aria-label={title}
      title={title}
      href={api(p.repo.c, `save/${frame}`)}
      download
    >
      <Download size={compact ? 16 : 17} />
      {!compact && <span>{msg.downloadSave}</span>}
    </a>
  )
}
function Speed({ p }: { p: Player }) {
  const a = usePopup()
  return (
    <div className="rate" ref={a.ref}>
      <Button
        tip={msg.playbackSpeed}
        className="box"
        onClick={() => a.toggle('speed')}
        aria-expanded={!!a.panel}
      >
        <span>
          {fmt(p.speed, 2)}
          {msg.dS}
        </span>
        <ChevronDown size={14} />
      </Button>
      {a.panel && (
        <div className="flyout">
          <div className="eyebrow">{msg.daysPerSecond}</div>
          <div className="speedlist">
            {speeds.map((v) => (
              <button
                key={v}
                aria-pressed={p.speed === v}
                onClick={() => {
                  p.speedTo(v)
                  a.close()
                }}
              >
                {fmt(v, 2)}
                {p.speed === v && <Check size={14} />}
              </button>
            ))}
          </div>
          <small>{msg.speedInGameTime}</small>
        </div>
      )}
    </div>
  )
}
export function useSize() {
  const ref = useRef<HTMLDivElement>(null),
    [size, set] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const ob = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight }))
    ob.observe(el)
    set({ w: el.clientWidth, h: el.clientHeight })
    return () => ob.disconnect()
  }, [])
  return { ref, ...size }
}
const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
export function ticks(repo: Replay, a: number, b: number, w: number, spacing = 95) {
  const range = b - a,
    days = range / 24,
    ds = (days * spacing) / Math.max(1, w)
  const step =
    [1 / 24, 1 / 8, 0.25, 0.5, 1, 2, 5, 10, 15, 31, 62, 93, 186, 365, 730, 1825, 3650, 7300].find(
      (v) => v >= ds,
    ) || 36500
  const out: { x: number; label: string; time: number }[] = []
  for (let t = a, n = 0; t < b + 0.1 && n < 5000; n++) {
    const day = repo.date(t),
      v = parts(day)
    let next = 24 * step
    if (step >= 365)
      next =
        24 *
          (365 -
            monthLengths.slice(0, v.m - 1).reduce((s, a) => s + a, 0) -
            v.d +
            1 +
            365 * (step / 365 - 1)) -
        v.h
    else if (step >= 31) {
      next = -v.h + 24 * (1 - v.d)
      for (let i = 0; i < step / 31; i++) next += 24 * monthLengths[(v.m + i - 1) % 12]
    }
    let label =
      step >= 365
        ? String(v.y)
        : step >= 31
          ? dateLabel(day, 'month')
          : step >= 1
            ? dateLabel(day, 'mini')
            : day.slice(11)
    if (n === 0 || (range > 24 * 365 && step >= 31 && v.m === 1))
      label =
        step >= 365 && n > 0
          ? String(v.y)
          : dateLabel(day, days < 1 ? 'mini' : 'short') + (days < 1 ? ' ' + day.slice(11) : '')
    const x = (w * (t - a)) / (range || 1)
    if (!out.length || (x - out.at(-1)!.x >= spacing * 0.75 && x < w - 32)) out.push({ x, label, time: t })
    t += Math.max(1, next)
  }
  return out
}
type Pin = { x: number; frame: number; label?: string; e?: Occurrence; count: number; kind: string }
function scaleMarks(r: Replay, a: number, b: number, w: number, marks: Player['bookmarks']) {
  const tracks: Pin[] = []
  let last = -40
  const candidates: Pin[] = []
  for (const e of r.meta.events) {
    if (
      e.importance < 3 &&
      !['front_open', 'front_peak', 'capital_lost'].includes(e.kind) &&
      b - a > 24 * 120
    )
      continue
    const t = eventClock(r, e)
    if (t < a || t > b) continue
    candidates.push({ x: ((t - a) / (b - a)) * w, e, count: 1, frame: e.frame, kind: e.kind.split('_')[0] })
  }
  for (const m of marks) {
    const t = r.clock[m.frame - 1]
    if (t < a || t > b) continue
    candidates.push({ x: ((t - a) / (b - a)) * w, frame: m.frame, label: m.note, count: 1, kind: 'bookmark' })
  }
  for (const s of r.meta.frames)
    if (
      s.frame !== 1 &&
      s.run !== r.meta.frames[s.frame - 2].run &&
      r.clock[s.frame - 1] >= a &&
      r.clock[s.frame - 1] <= b
    )
      candidates.push({
        x: ((r.clock[s.frame - 1] - a) / (b - a)) * w,
        frame: s.frame,
        count: 1,
        kind: 'run',
        label: msg.newBranch(s.run),
      })
  for (const v of candidates.sort((a, b) => a.x - b.x)) {
    if (v.x - last < 15) {
      const old = tracks.at(-1)!
      old.count++
      if (
        (v.label && !old.label) ||
        (v.e && old.e && (v.e.importance > old.e.importance || v.kind === 'front'))
      ) {
        tracks[tracks.length - 1] = { ...v, count: old.count }
        last = v.x
      }
    } else {
      tracks.push(v)
      last = v.x
    }
  }
  const labels = ticks(r, a, b, w, 106),
    dots = []
  for (const clock of r.clock) {
    if (clock < a || clock > b) continue
    const x = ((clock - a) / (b - a)) * w
    if (!dots.length || x - dots.at(-1)! > 3) dots.push(x)
  }
  return { tracks, labels, dots: dots.map((x) => `M${x.toFixed(1)} 0v7`).join('') }
}
function Trackbar({ p }: { p: Player }) {
  const r = p.repo,
    full = Math.max(1, r.duration),
    pos = p.requested ?? p.m.clock,
    { ref, w } = useSize(),
    [range, set] = useState<[number, number]>([0, full])
  const [hover, show] = useState<{ x: number; at: number; pin?: Pin }>(),
    drag = useRef(false)
  const [a, b] = range,
    span = b - a,
    hot = clamp((pos - a) / span, 0, 1) * w
  const marks = useMemo(() => scaleMarks(r, a, b, w, p.bookmarks), [r, a, b, w, p.bookmarks])
  function zoom(k: number, at = pos) {
    const target = clamp(span * k, Math.min(24, full), full),
      left = clamp(at - target * clamp((at - a) / span, 0, 1), 0, full - target)
    set([left, left + target])
    show(undefined)
  }
  useEffect(() => {
    if (!drag.current && (pos < a || pos > b)) {
      const left = clamp(pos - 0.35 * span, 0, full - span)
      set([left, left + span])
    }
  }, [pos, a, b, span, full])
  useEffect(() => {
    const el = ref.current!,
      wheel = (e: WheelEvent) => {
        e.preventDefault()
        const c = (e.clientX - el.getBoundingClientRect().left) / w
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          const x = clamp(a + ((e.deltaX || e.deltaY) * span) / w, 0, full - span)
          set([x, x + span])
          show(undefined)
          return
        }
        zoom(e.deltaY > 0 ? 1.55 : 1 / 1.55, a + c * span)
      }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [a, b, span, full, w])
  function project(e: PointerEvent<HTMLDivElement>, press: boolean) {
    const el = e.currentTarget,
      rect = el.getBoundingClientRect(),
      u = clamp(e.clientX - rect.left, 0, w),
      y = e.clientY - rect.top
    const pin =
      ((!drag.current || press) && y < 19 && marks.tracks.find((pt) => Math.abs(pt.x - u) < 7)) || undefined
    const t = pin?.e ? eventClock(r, pin.e) : pin ? r.clock[pin.frame - 1] : a + (u / Math.max(1, w)) * span,
      i = pin ? pin.frame - 1 : nearest(r.clock, t),
      x = pin?.x ?? clamp((r.clock[i] - a) / span, 0, 1) * w
    show({ x, at: i, pin })
    if (press && pin?.e && t !== r.clock[i] && p.page === 'map' && !e.shiftKey) p.seek(t)
    else if (press) p.jump(i + 1)
    else if (drag.current) p.seek(t, p.page === 'reports' || e.shiftKey)
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    drag.current = true
    ref.current!.setPointerCapture(e.pointerId)
    project(e, true)
  }
  const at = hover && r.meta.frames[hover.at],
    date = hover?.pin?.e ? r.date(eventClock(r, hover.pin.e)) : at?.date,
    label = hover?.pin?.label || (hover?.pin?.e ? eventName(p, hover.pin.e) : '')
  return (
    <div className="barline">
      <div
        className="seekline"
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={msg.timeline}
        aria-valuemin={1}
        aria-valuemax={r.c.count}
        aria-valuenow={p.closest + 1}
        aria-valuetext={p.date}
        onPointerDown={down}
        onPointerMove={(e) => project(e, false)}
        onPointerUp={() => {
          drag.current = false
        }}
        onLostPointerCapture={() => {
          drag.current = false
        }}
        onPointerLeave={() => {
          if (!drag.current) show(undefined)
        }}
      >
        {marks.labels.map((v, i) => (
          <i key={v.time} className={'tick ' + (i ? '' : 'first')} style={{ left: v.x }}>
            {v.label}
          </i>
        ))}
        <div className="line">
          <div className="fill" style={{ width: hot }} />
          <svg className="notches" width={w} height={7}>
            <path d={marks.dots} stroke="currentColor" />
          </svg>
        </div>
        {marks.tracks.map((v, i) => (
          <i className={'pin ' + v.kind} key={i} style={{ left: v.x }}>
            {v.kind === 'bookmark' && <Bookmark size={11} fill="currentColor" />}
          </i>
        ))}
        <i className="now" style={{ left: hot }} />
        {hover && at && date && (
          <>
            <i className="under" style={{ left: hover.x }} />
            <div className="seek-tip" style={vars({ left: clamp(hover.x - 99, -10, w - 188) })}>
              <div className="row between">
                <b>{dateLabel(date, 'short')}</b>
                <span className="mono">№{at.frame}</span>
              </div>
              <small>
                {date.slice(11)}
                {date === at.date
                  ? msg.timelineFronts + at.fronts
                  : ' · ' + dateLabel(at.date, 'numbers')}
                {date === at.date && at.delta_hours && at.delta_hours > 24 ? msg.gapInDays(fmt(at.delta_hours / 24, 1)) : ''}
              </small>
              {label && (
                <p>
                  {label}
                  {hover.pin && hover.pin.count > 1 ? msg.moreCount(hover.pin.count - 1) : ''}
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <div className="time-zoom">
        <Button
          tip={msg.zoomOutOnTimeline}
          icon={Minus}
          size={14}
          disabled={span >= full}
          onClick={() => zoom(1.75)}
        />
        <Button tip={msg.entireCampaign} onClick={() => set([0, full])}>
          {span >= full ? msg.reportsAll : span > 24 ? msg.dayCount(fmt(span / 24)) : msg.hours(fmt(span))}
        </Button>
        <Button
          tip={msg.zoomInOnTimeline}
          icon={Plus}
          size={14}
          disabled={span <= 24}
          onClick={() => zoom(1 / 1.75)}
        />
      </div>
    </div>
  )
}
export function Timeline() {
  const p = usePlayer(),
    c = p.repo.c,
    frame = p.closest + 1,
    has = p.bookmarks.some((m) => m.frame === frame)
  return (
    <footer className="timeline">
      <Trackbar p={p} />
      <div className="transport">
        <div className="readout">
          <Button tip={msg.selectDateOrSaveNumberG} onClick={() => p.popup('calendar')}>
            <CalendarDays size={19} />
            <span>
              {p.approximate ? '≈ ' : ''}
              {dateLabel(p.date)}
            </span>
            <small>{p.date.slice(11)}</small>
            <ChevronDown size={14} />
          </Button>
          <button
            className="frame"
            title={p.approximate ? msg.goToNearestSave : msg.openSaveList}
            onClick={() => (p.approximate ? p.exact() : p.popup('calendar'))}
          >
            {p.approximate ? (
              <>
                <span className="live">
                  №{p.i + 1} → {p.i + 2}
                </span>
                <span className="timegap">
                  {fmt((p.m.right.stamp.hours - p.s.stamp.hours) / 24, 1)}
                  {msg.d}
                </span>
              </>
            ) : (
              <>
                <span>{msg.reportsSave}</span>
                {frame}
                <span> / {c.count}</span>
              </>
            )}
          </button>
        </div>
        <div className="controls">
          <Button
            tip={msg.firstSaveHome}
            className="ends"
            icon={SkipBack}
            size={17}
            onClick={() => p.jump(1)}
          />
          <Button tip={msg.previousSave} icon={StepBack} size={21} onClick={() => p.step(-1)} />
          <Button
            className="play"
            tip={p.playing ? msg.pauseSpace : msg.playSpace}
            icon={p.playing ? Pause : Play}
            size={21}
            disabled={c.count < 2}
            onClick={() => p.toggle()}
          />
          <Button tip={msg.nextSave} icon={StepForward} size={21} onClick={() => p.step(1)} />
          <Button
            tip={msg.lastSaveEnd}
            className="ends"
            icon={SkipForward}
            size={17}
            onClick={() => p.jump(c.count)}
          />
          <Speed p={p} />
        </div>
        <div className="extras">
          <Button
            icon={Bookmark}
            size={18}
            lit={has}
            tip={msg.bookmarksB}
            onClick={() => p.popup('bookmark')}
          />
          <DownloadLink p={p} />
        </div>
      </div>
    </footer>
  )
}
