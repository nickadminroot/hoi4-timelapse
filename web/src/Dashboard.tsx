import { msg } from './i18n'
import { useMemo, useState, type ReactNode } from 'react'
import { ChartLine, Check, ChevronDown, Expand, LayoutGrid, Maximize2, RotateCcw, X } from 'lucide-react'
import { abbreviated, dateLabel, fmt, matches, type Dict } from './data'
import { readLocal, usePlayer, writeLocal, type Subject } from './player'
import { Button, Field, short, usePopup, vars } from './common'
import { chartWindow } from './chartWindow'
import { ChartScaleControl } from './ChartScaleControl'
import { Graph } from './Graph'
import { current, label, metrics, origin, places, series, unit } from './metrics'
import { useSize } from './Timeline'
import { paletteKey } from './style'
import { mainCurves as main, navalCoverage, weeklyRows } from './losses'
import './dashboard.css'

const presets: [string, string[]][] = [
  [msg.core, main],
  [msg.losses, main.slice(main.indexOf('observed_casualties'))],
  [msg.weekly, [...weeklyRows, 'week_naval_ic']],
]
const compactNames: Dict<string> = {
  est_mil_ic: msg.cumulativeMilitaryOutputIc,
  soldiers: msg.manpower,
  owned_ground_ic: msg.allEquipmentIc,
  owned_aircraft: msg.aircraft,
  owned_naval_ic: msg.fleetIc,
  loss_naval_ic: msg.fleetLostIc,
  week_naval_ic: msg.fleetIc7D,
  loss_aircraft: msg.aircraftLost,
  week_aircraft: msg.aircraftLost7D,
  owned_air_ic: msg.allAircraftIc,
  observed_casualties: msg.dashboardCasualties,
  loss_ground_ic: msg.equipmentLostIc,
  loss_air_ic: msg.aircraftLostIc,
  week_casualties: msg.casualties7D,
  week_ground_ic: msg.armyIc7D,
  week_air_ic: msg.airIc7D,
}
const titles: Dict<string> = {
  est_mil_ic: compactNames.est_mil_ic,
  soldiers: msg.divisionManpower,
  owned_ground_ic: msg.groundEquipmentTotalIc,
  owned_air_ic: msg.aircraftTotalIc,
  owned_naval_ic: msg.fleetTotalIc,
  loss_naval_ic: msg.cumulativeFleetLossesIc,
  observed_casualties: msg.cumulativeCasualties,
  loss_ground_ic: msg.cumulativeEquipmentLossesIc,
  loss_air_ic: msg.cumulativeAircraftLossesIc,
}
const title = (key: string) => titles[key] || label(key)
function choose(keys: string[], available: string[]) {
  return [...new Set(keys.filter((k) => available.includes(k)))]
}
function Choices({
  keys,
  available,
  change,
}: {
  keys: string[]
  available: string[]
  change: (keys: string[]) => void
}) {
  const { ref, panel, toggle, close } = usePopup(),
    [q, search] = useState('')
  const all = panel
    ? [...new Set([...keys, ...presets.flatMap(([, set]) => set), ...available])].filter(
        (k) => available.includes(k) && matches(title(k) + ' ' + label(k), q),
      )
    : []
  return (
    <div className="dash-picker" ref={ref}>
      <button
        className="row"
        aria-label={msg.selectCharts}
        aria-expanded={!!panel}
        onClick={() => {
          toggle('fields')
          search('')
        }}
      >
        <LayoutGrid size={15} className="mint" />
        {msg.charts}
        {keys.length}
        <ChevronDown size={13} />
      </button>
      {panel && (
        <div className="dash-menu flyout">
          <div className="row">
            <Field q={q} set={search} hint={msg.addMetric} />
            <Button tip={msg.closeSelection} icon={X} onClick={close} />
          </div>
          <div className="dash-presets">
            {presets.map(([name, items]) => {
              const active = choose(items, available)
              return (
                !!active.length &&
                (items === main || active.length >= 3) && (
                  <button
                    key={name}
                    aria-pressed={active.join() === keys.join()}
                    onClick={() => {
                      change(active)
                      close()
                    }}
                  >
                    {name}
                  </button>
                )
              )
            })}
          </div>
          <div className="dash-options">
            {all.map((k) => {
              const active = keys.includes(k)
              return (
                <div className="row" key={k}>
                  <button
                    aria-pressed={active}
                    disabled={active && keys.length === 1}
                    onClick={() => change(active ? keys.filter((key) => key !== k) : [...keys, k])}
                  >
                    <i>{active && <Check size={12} />}</i>
                    <span>{title(k)}</span>
                  </button>
                  <Button
                    tip={msg.onlyThisChart + title(k)}
                    icon={Expand}
                    size={13}
                    onClick={() => {
                      change([k])
                      close()
                    }}
                  />
                </div>
              )
            })}
            {!all.length && <span className="muted">{msg.noMatches}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

type Props = { codes: string[]; place: 'map' | 'board' | 'report'; children?: ReactNode }
export function Dashboard({ codes, place, children }: Props) {
  const p = usePlayer(),
    map = place === 'map',
    slot = map ? 'analysis' : 'detail',
    scale = p.scales[slot]
  const storage = map ? 'map-graphs' : 'country-graphs'
  const [saved, set] = useState<string[]>(() => {
    const selection = readLocal<string[] | { keys: string[]; version?: number }>(storage, main)
    const keys = Array.isArray(selection) ? selection : (selection?.keys ?? main)
    if (!Array.isArray(keys)) return main
    if (!Array.isArray(selection) && selection?.version) return keys
    // Only migrate complete presets. Save the new version so custom choices
    // that happen to match an earlier preset still survive a reload.
    for (const [, preset] of presets) {
      const previous = preset.filter((k) => !k.endsWith('_naval_ic'))
      const legacy = previous.map((key) => key.replace(/_aircraft$/, '_air_ic'))
      if (keys.join() === previous.join() || (Array.isArray(selection) && keys.join() === legacy.join()))
        return preset
    }
    return keys
  })
  const scope: Subject = { kind: 'world', codes }
  const available = metrics(p.repo, scope),
    selected = choose(Array.isArray(saved) ? saved : [], available),
    defaults = choose(main, available)
  const keys = selected.length ? selected : defaults
  function change(next: string[]) {
    set(next)
    writeLocal(storage, { keys: next, version: 2 })
  }
  // Selection and order, not the clock, determine the time series. Fit all
  // charts to one shared interval even if some countries enter the war later.
  const palette = paletteKey(p.repo, p.s, codes)
  const plots = useMemo(() => keys.map((k) => ({ k, rows: series(p, scope, k) })), [p, palette, keys.join()])
  const range = chartWindow(
    p.repo.clock,
    plots.flatMap((plot) => plot.rows),
    scale,
    p.m.clock,
  )
  const { ref, w, h } = useSize()
  const count = plots.length,
    across =
      count === main.length && w >= 332 ? 4 : w >= 335 && count >= 3 && count !== 4 && count !== 5 ? 3 : 2
  const columns = count <= 1 || w < 228 ? 1 : count === 3 && w < 705 ? 2 : across
  const lines = Math.ceil(count / columns),
    lead = columns * lines - count + 1
  const compact = (place !== 'report' && w < 720) || h / lines < 147
  const start = dateLabel(p.repo.date(range.a), 'short'),
    end = dateLabel(p.date, 'short')
  return (
    <div className={'dashboard dash-' + place + (compact ? ' dash-small' : '')}>
      <div className="dash-tools row">
        <Choices keys={keys} available={available} change={change} />
        {keys.join() !== defaults.join() && (
          <Button tip={msg.restoreCoreCharts} icon={RotateCcw} size={14} onClick={() => change(defaults)} />
        )}
        <ChartScaleControl slot={slot} compact={place !== 'report' || w < 620} />
        {children}
      </div>
      {map && (
        <div className="dash-legend">
          {plots[0]?.rows.map((row) => (
            <span className="row" key={row.key} title={row.name}>
              <i className="square" style={{ color: row.color }} />
              <span className="ellipsis">{short(row.name)}</span>
            </span>
          ))}
        </div>
      )}
      <div
        ref={ref}
        className="dash-matrix"
        style={vars({
          '--columns': columns,
          '--lines': lines,
          '--lead': lead,
          '--series': Math.min(2, codes.length),
        })}
      >
        {plots.map(({ k, rows }, i) => {
          const wide = i === 0 ? lead : 1,
            width = (w * wide) / columns
          const axes = width >= 240 && h / lines >= (compact ? 115 : 138)
          const full = width > (compact ? 260 : 299)
          const text = full ? title(k) : compactNames[k] || title(k)
          const coverage = navalCoverage(k)
          const hint = title(k) + ' · ' + origin(k, scope)
          return (
            <div key={k} className={width < 120 ? 'dash-cell dash-narrow' : 'dash-cell'} data-field={k}>
              <div className="row dash-caption">
                <button
                  aria-label={msg.expand + title(k)}
                  title={hint}
                  onClick={() => {
                    if (!map) p.setScale('analysis', scale)
                    p.plot(k, scope)
                  }}
                >
                  <span className="ellipsis">{text}</span>
                  <Maximize2 size={11} />
                </button>
                {count > 1 && (
                  <Button
                    tip={msg.showOnlyThisChart + title(k)}
                    size={12}
                    icon={Expand}
                    onClick={() => change([k])}
                  />
                )}
              </div>
              <Graph
                mini
                spark={!axes}
                label={title(k)}
                range={range}
                rows={rows}
                scale={scale}
                places={places(k)}
                unit={unit(k)}
              />
              <div
                className="dash-values"
                style={vars({
                  '--items': width >= 280 ? Math.min(rows.length, 4) : Math.min(rows.length, 2),
                })}
              >
                {rows.map((row) => {
                  const value = current(p, row),
                    prefix =
                      value == null || !coverage ? '' : p.repo.value(p.m, row.code, coverage) ? '≥' : '≈',
                    number = prefix + fmt(value, places(k))
                  return (
                    <b
                      className="num"
                      key={row.key}
                      title={`${row.name} · ${number} ${unit(k)}`}
                      style={{ color: row.color }}
                    >
                      {value == null
                        ? '—'
                        : width / rows.length >= 113
                          ? number
                          : prefix + abbreviated(value)}
                    </b>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      <div className="dash-dates row between">
        <span>{start}</span>
        {keys.some((k) => k.endsWith('_ic')) && (
          <span title={msg.costDependsOnAvailableModelPrices}>
            {p.repo.losses.missingQueue ? msg.icExclQueue : msg.icEstimate}
          </span>
        )}
        <span>{end}</span>
      </div>
    </div>
  )
}
export function MapMode() {
  const p = usePlayer()
  return (
    <Button
      tip={p.overview ? msg.showAnalysisChart : msg.showChartOverview}
      icon={p.overview ? ChartLine : LayoutGrid}
      size={15}
      onClick={() => {
        p.overview = !p.overview
        p.emit()
      }}
    />
  )
}
