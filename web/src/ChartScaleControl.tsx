import { msg } from './i18n'
import { useLayoutEffect, useRef } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { clamp } from './data'
import { usePlayer, type Player } from './player'
import { usePopup } from './common'
import { defaultDays, type ChartScale } from './chartWindow'

const presets = [7, 30, 90, defaultDays, 365]
const modes = [
  ['relative', msg.relative, msg.fitValuesWithinTheSelectedPeriod],
  ['absolute', msg.absolute, msg.fromCampaignStartToTheCurrent],
] as const

type Props = { slot: keyof Player['scales']; compact?: boolean }
export function ChartScaleControl({ slot, compact }: Props) {
  const p = usePlayer()
  const { mode, days } = p.scales[slot]
  const { ref, panel, toggle, close } = usePopup()
  const flyout = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const active = mode === 'relative'
  const summary = active ? msg.chartDays(days) : msg.fromStart
  const title = msg.chartScaleTitle(active ? msg.relative : msg.absolute, summary)
  function apply(mode: ChartScale['mode'], n = days) {
    p.setScale(slot, { mode, days: n })
    close()
    trigger.current?.focus({ preventScroll: true })
  }
  // The inspector and the map both have clipped scrolling containers.
  useLayoutEffect(() => {
    const box = flyout.current,
      anchor = trigger.current
    if (!box || !anchor) return
    box.showPopover?.()
    const position = () => {
      const { right, top, bottom } = anchor.getBoundingClientRect()
      const { offsetWidth: w, offsetHeight: h } = box
      const y = bottom + h + 12 > innerHeight ? top - h - 6 : bottom + 6
      box.style.left = clamp(right - w, 8, innerWidth - w - 8) + 'px'
      box.style.top = clamp(y, 8, innerHeight - h - 8) + 'px'
    }
    position()
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('scroll', position, true)
      window.removeEventListener('resize', position)
    }
  }, [panel])
  const buttons = (
    <div className="switcher" role="group" aria-label={msg.chartMode}>
      {modes.map(([key, name, hint]) => (
        <button key={key} title={hint} aria-pressed={mode === key} onClick={() => apply(key)}>
          {name}
        </button>
      ))}
    </div>
  )
  return (
    <div ref={ref} className={'chart-scale row' + (compact ? ' compact' : '')}>
      {!compact && buttons}
      <button
        ref={trigger}
        className="scale-summary"
        title={title}
        aria-label={title}
        aria-expanded={!!panel}
        onClick={() => toggle('scale')}
      >
        {summary} <ChevronDown size={12} />
      </button>
      {panel && (
        <div className="scale-menu flyout" popover="manual" ref={flyout}>
          {compact && buttons}
          <div className="scale-description">{modes[active ? 0 : 1][2]}</div>
          <div className="scale-presets" role="group" aria-label={msg.periodInDays}>
            {presets.map((n) => (
              <button key={n} aria-pressed={active && days === n} onClick={() => apply('relative', n)}>
                {n}
                {msg.d}
              </button>
            ))}
          </div>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault()
              apply('relative', Number(new FormData(e.currentTarget).get('days')))
            }}
          >
            <label className="row">
              {msg.customPeriod}
              <input
                name="days"
                type="number"
                min={1}
                required
                defaultValue={days}
                aria-label={msg.daysOnChart}
              />
              {msg.chartScaleControlD}
            </label>
            <button title={msg.applyPeriod} aria-label={msg.applyPeriod}>
              <Check size={16} />
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
