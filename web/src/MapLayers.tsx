import { msg } from './i18n'
import { useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Check,
  Grid2X2,
  LandPlot,
  MapPin,
  Mountain,
  Plus,
  RotateCcw,
  Swords,
  Type,
  X,
} from 'lucide-react'
import { Unit, Button } from './common'
import { DEFAULT_OPTIONS } from './data'
import { DIVISION_ZOOM, counterGroups, counterSign, frontLenses } from './frontStats'
import { label } from './metrics'
import { layerKeys, type Player } from './player'
import type { Sign } from './symbols'

export const forces = [
  ['army', msg.divisions, 'division'],
  ['air', msg.airForce, 'plane'],
  ['fleet', msg.navy, 'ship'],
  ['garrisons', msg.garrisons, 'shield'],
] as const

type Layer = (typeof layerKeys)[number]
export function toggleLayer(p: Player, key: Layer) {
  const enabled = !p.options[key]
  p.adjust({ [key]: enabled })
  if (key === 'army' && enabled && (p.camera?.scale ?? 0) < DIVISION_ZOOM)
    p.message(msg.divisionZoom(DIVISION_ZOOM))
}
const presets: [string, Sign, string[]][] = [
  [msg.mapLayersOverview, 'soldier', ['soldiers', 'tanks', 'field_artillery', 'planes']],
  [msg.army, 'division', ['soldiers', 'divisions', 'required', 'fill']],
  [msg.armour, 'tank', ['tanks', 'light_tanks', 'medium_tanks', 'heavy_tanks']],
  [msg.artillery, 'gun', ['field_artillery', 'field_guns', 'field_spg', 'field_rockets']],
  [msg.support, 'crate', ['field_infantry', 'field_support', 'field_motorized', 'field_mechanized']],
  [msg.airForce, 'plane', ['planes', 'fighters', 'cas', 'bombers']],
]
function hint(p: Player) {
  const o = p.options
  if (!o.strength) return msg.sideStrengthIsHiddenChooseA
  if (!frontLenses.includes(o.lens)) return msg.selectTheFrontsOrCountriesLens
  if ((p.camera?.scale || 0) >= DIVISION_ZOOM) return msg.frontZoom(DIVISION_ZOOM)
  if (o.frontScope === 'selected' && p.sel.kind !== 'front') return msg.selectAFrontOnTheMap
  return msg.shortSectionsShowOnlyTheMain
}
function Numbers({ p, expanded }: { p: Player; expanded: boolean }) {
  const o = p.options
  const groups = counterGroups(p.repo.series)
  const available = new Set(groups.flatMap(([, keys]) => keys))
  const selected = [o.counter, ...o.extra]
  function choose(keys: string[]) {
    const [counter, ...extra] = keys
    p.adjust({ counter, extra, strength: true })
  }
  function slot(index: number) {
    const key = selected[index]
    const name = index ? msg.extraMetric(index) : msg.mapLayersFrontNumber
    return (
      <div className={'stat-slot' + (key ? '' : ' vacant')} key={index}>
        <span>{key ? <Unit type={counterSign(key)} /> : <Plus size={16} />}</span>
        <select
          aria-label={name}
          value={key || ''}
          onChange={(e) => {
            const next = e.target.value,
              before = selected.indexOf(next)
            const keys = [...selected]
            if (before >= 0) keys[before] = key
            keys[index] = next
            choose(keys)
          }}
        >
          {!key && (
            <option value="" disabled>
              {msg.addMetric}
            </option>
          )}
          {groups.map(
            ([title, keys]) =>
              keys.length > 0 && (
                <optgroup key={title} label={title}>
                  {keys.map((k) => (
                    <option key={k} value={k} disabled={!key && selected.includes(k)}>
                      {k === 'divisions' ? msg.mapLayersDivisionCount : label(k)}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </select>
        <ChevronDown size={14} />
        {!!index && key && (
          <Button
            tip={msg.mapLayersRemove + label(key)}
            size={15}
            icon={X}
            onClick={() => choose(selected.filter((k) => k !== key))}
          />
        )}
      </div>
    )
  }
  return (
    <>
      {expanded && (
        <>
          <div className="layer-title">{msg.metricPresets}</div>
          <div className="stat-presets">
            {presets.map(
              ([title, sign, keys]) =>
                keys.every((k) => available.has(k)) && (
                  <button
                    key={title}
                    aria-pressed={keys.join() === selected.join()}
                    onClick={() => choose(keys)}
                  >
                    <Unit type={sign} size={20} />
                    {title}
                  </button>
                ),
            )}
          </div>
        </>
      )}
      <div className={expanded ? 'stat-primary' : 'stat-main'}>
        <span>{msg.mainNumber}</span>
        {slot(0)}
      </div>
      {expanded && (
        <>
          <div className="layer-title">
            {msg.secondRow}
            {o.extra.length} / 3{' '}
            {o.extra.length > 0 && (
              <button className="icon-link" onClick={() => choose([o.counter])}>
                {msg.mainOnly}
              </button>
            )}
          </div>
          <div className="stat-extras">
            {o.extra.map((_, i) => slot(i + 1))}
            {o.extra.length < 3 && slot(selected.length)}
          </div>
          <div className="layer-title">{msg.frontsToLabel}</div>
          <div className="stat-segments">
            {(['all', 'major', 'selected'] as const).map((frontScope, i) => (
              <button
                key={frontScope}
                aria-pressed={frontScope === o.frontScope}
                onClick={() => p.adjust({ frontScope, strength: true })}
              >
                {[msg.all, msg.major, msg.mapLayersSelected][i]}
              </button>
            ))}
          </div>
          <div className="layer-title">{msg.mainNumberFormat}</div>
          <div className="stat-segments">
            {[false, true].map((compact) => (
              <button
                key={Number(compact)}
                aria-pressed={o.compact === compact}
                onClick={() => p.adjust({ compact, strength: true })}
              >
                {compact ? msg.compactExample : msg.fullExample}
              </button>
            ))}
          </div>
          <div className="stat-hint">{hint(p)}</div>
        </>
      )}
    </>
  )
}
export function Layers({ p, children }: { p: Player; children?: ReactNode }) {
  const [expanded, expand] = useState(false),
    o = p.options
  const capacityMissing = p.repo.fields.capacity_civ == null
  const toggle = (key: Layer, title: string, icon: ReactNode) => (
    <label
      key={key}
      className="layer-check"
      title={
        key === 'industry' ? (capacityMissing ? msg.industryUnavailable : msg.industryLabelsHint) : undefined
      }
    >
      <input type="checkbox" checked={o[key]} aria-label={title} onChange={() => toggleLayer(p, key)} />
      {icon}
      <span>
        {title}
        {key === 'industry' && capacityMissing && <small>{msg.industryMissing}</small>}
        {key === 'army' && (
          <small>
            {msg.mapLayersFrom}
            {DIVISION_ZOOM}×
          </small>
        )}
      </span>
      <i>
        <Check size={12} strokeWidth={3} />
      </i>
    </label>
  )
  if (expanded)
    return (
      <div className="map-layers">
        <div className="layer-head">
          <button onClick={() => expand(false)}>
            <ArrowLeft size={17} />
            {msg.frontLabels}
          </button>
          <button
            className="icon-link"
            onClick={() => {
              const { counter, extra, compact, frontScope, strength } = DEFAULT_OPTIONS
              p.adjust({ counter, extra, compact, frontScope, strength })
            }}
          >
            <RotateCcw size={13} />
            {msg.reset}
          </button>
        </div>
        <Numbers p={p} expanded />
      </div>
    )
  return (
    <div className="map-layers">
      <div className="layer-title">{msg.fronts}</div>
      <div className="layer-grid">
        {toggle('contacts', msg.frontLines, <Swords size={16} />)}
        {toggle('strength', msg.sideStrength, <Unit type="soldier" size={16} />)}
      </div>
      <Numbers p={p} expanded={false} />
      <button className="stat-open" onClick={() => expand(true)}>
        {msg.configureLabels}{' '}
        <span>
          {o.extra.map((k) => (
            <i key={k} title={label(k)}>
              <Unit type={counterSign(k)} size={16} />
            </i>
          ))}
        </span>
        <ChevronRight size={16} />
      </button>
      <div className="layer-title">{msg.mapIcons}</div>
      <div className="layer-grid">
        {forces.map(([k, title, sign]) => toggle(k, title, <Unit type={sign} size={16} />))}
        {toggle(
          'episodes',
          p.options.theme === 'paper' ? msg.pocketsBattlesAndCityCaptures : msg.pocketsAndNavalBattles,
          <Unit type="ring" size={16} />,
        )}
      </div>
      <div className="layer-title">{msg.geography}</div>
      <div className="layer-grid">
        {toggle('labels', msg.countryNames, <Type size={16} />)}
        {toggle('industry', msg.industry, <Unit type="industry" size={16} />)}
        {toggle('cities', msg.citiesAndCapitals, <MapPin size={16} />)}
        {toggle('borders', msg.provinceBorders, <LandPlot size={16} />)}
        {toggle('relief', msg.terrainAndRivers, <Mountain size={16} />)}
        {toggle('grid', msg.grid, <Grid2X2 size={16} />)}
      </div>
      {children}
    </div>
  )
}
