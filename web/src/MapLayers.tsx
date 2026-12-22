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
  ['army', 'Дивизии', 'division'],
  ['air', 'Авиация', 'plane'],
  ['fleet', 'Флот', 'ship'],
  ['garrisons', 'Гарнизоны', 'shield'],
] as const

type Layer = (typeof layerKeys)[number]
export function toggleLayer(p: Player, key: Layer) {
  const enabled = !p.options[key]
  p.adjust({ [key]: enabled })
  if (key === 'army' && enabled && (p.camera?.scale ?? 0) < DIVISION_ZOOM)
    p.message(`Дивизии появятся при приближении до ${DIVISION_ZOOM}×`)
}
const presets: [string, Sign, string[]][] = [
  ['Обзор', 'soldier', ['soldiers', 'tanks', 'field_artillery', 'planes']],
  ['Армия', 'division', ['soldiers', 'divisions', 'required', 'fill']],
  ['Броня', 'tank', ['tanks', 'light_tanks', 'medium_tanks', 'heavy_tanks']],
  ['Артиллерия', 'gun', ['field_artillery', 'field_guns', 'field_spg', 'field_rockets']],
  ['Оснащение', 'crate', ['field_infantry', 'field_support', 'field_motorized', 'field_mechanized']],
  ['Авиация', 'plane', ['planes', 'fighters', 'cas', 'bombers']],
]
function hint(p: Player) {
  const o = p.options
  if (!o.strength) return 'Силы сторон скрыты. Выбор показателя вернёт подписи.'
  if (!frontLenses.includes(o.lens)) return 'Выберите линзу «Фронты» или «Страны», чтобы увидеть подписи.'
  if ((p.camera?.scale || 0) >= DIVISION_ZOOM)
    return `Отдалите карту до масштаба меньше ${DIVISION_ZOOM}×, чтобы увидеть подписи фронтов.`
  if (o.frontScope === 'selected' && p.sel.kind !== 'front') return 'Выберите фронт на карте или в сводке.'
  return 'На коротких участках остаётся главное число. Наведите курсор на подпись, чтобы увидеть точные значения.'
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
    const name = index ? `Дополнительный показатель ${index}` : 'Число на фронте'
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
              Добавить показатель
            </option>
          )}
          {groups.map(
            ([title, keys]) =>
              keys.length > 0 && (
                <optgroup key={title} label={title}>
                  {keys.map((k) => (
                    <option key={k} value={k} disabled={!key && selected.includes(k)}>
                      {k === 'divisions' ? 'Число дивизий' : label(k)}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </select>
        <ChevronDown size={14} />
        {!!index && key && (
          <Button
            tip={'Убрать · ' + label(key)}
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
          <div className="layer-title">Наборы показателей</div>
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
        <span>Главное число</span>
        {slot(0)}
      </div>
      {expanded && (
        <>
          <div className="layer-title">
            Вторая строка · {o.extra.length} / 3{' '}
            {o.extra.length > 0 && (
              <button className="icon-link" onClick={() => choose([o.counter])}>
                Только главное
              </button>
            )}
          </div>
          <div className="stat-extras">
            {o.extra.map((_, i) => slot(i + 1))}
            {o.extra.length < 3 && slot(selected.length)}
          </div>
          <div className="layer-title">Какие фронты подписывать</div>
          <div className="stat-segments">
            {(['all', 'major', 'selected'] as const).map((frontScope, i) => (
              <button
                key={frontScope}
                aria-pressed={frontScope === o.frontScope}
                onClick={() => p.adjust({ frontScope, strength: true })}
              >
                {['Все', 'Крупные', 'Выбранный'][i]}
              </button>
            ))}
          </div>
          <div className="layer-title">Формат главного числа</div>
          <div className="stat-segments">
            {[false, true].map((compact) => (
              <button
                key={Number(compact)}
                aria-pressed={o.compact === compact}
                onClick={() => p.adjust({ compact, strength: true })}
              >
                {compact ? 'Кратко · 1,24М' : 'Полностью · 1 243 150'}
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
  const toggle = (key: Layer, title: string, icon: ReactNode) => (
    <label key={key} className="layer-check">
      <input type="checkbox" checked={o[key]} aria-label={title} onChange={() => toggleLayer(p, key)} />
      {icon}
      <span>
        {title}
        {key === 'army' && <small>от {DIVISION_ZOOM}×</small>}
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
            <ArrowLeft size={17} /> Подписи фронтов
          </button>
          <button
            className="icon-link"
            onClick={() => {
              const { counter, extra, compact, frontScope, strength } = DEFAULT_OPTIONS
              p.adjust({ counter, extra, compact, frontScope, strength })
            }}
          >
            <RotateCcw size={13} />
            Сбросить
          </button>
        </div>
        <Numbers p={p} expanded />
      </div>
    )
  return (
    <div className="map-layers">
      <div className="layer-title">Фронты</div>
      <div className="layer-grid">
        {toggle('contacts', 'Линии фронта', <Swords size={16} />)}
        {toggle('strength', 'Силы сторон', <Unit type="soldier" size={16} />)}
      </div>
      <Numbers p={p} expanded={false} />
      <button className="stat-open" onClick={() => expand(true)}>
        Настроить подписи{' '}
        <span>
          {o.extra.map((k) => (
            <i key={k} title={label(k)}>
              <Unit type={counterSign(k)} size={16} />
            </i>
          ))}
        </span>
        <ChevronRight size={16} />
      </button>
      <div className="layer-title">Значки на карте</div>
      <div className="layer-grid">
        {forces.map(([k, title, sign]) => toggle(k, title, <Unit type={sign} size={16} />))}
        {toggle(
          'episodes',
          p.options.theme === 'paper' ? 'Котлы, бои и взятие городов' : 'Котлы и морские бои',
          <Unit type="ring" size={16} />,
        )}
      </div>
      <div className="layer-title">География</div>
      <div className="layer-grid">
        {toggle('labels', 'Названия стран', <Type size={16} />)}
        {toggle('cities', 'Города и столицы', <MapPin size={16} />)}
        {toggle('borders', 'Границы провинций', <LandPlot size={16} />)}
        {toggle('relief', 'Рельеф и реки', <Mountain size={16} />)}
        {toggle('grid', 'Координатная сетка', <Grid2X2 size={16} />)}
      </div>
      {children}
    </div>
  )
}
