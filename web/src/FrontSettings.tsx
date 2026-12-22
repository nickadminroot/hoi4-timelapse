import { ChevronDown, ChevronUp, Copy, Plus, RotateCcw, X } from 'lucide-react'
import { Button } from './common'
import { frontDisplay, frontGroups, maxRows, chartLabel, type FrontDisplay } from './frontDisplay'
import { frontFields, label, origin } from './metrics'
import type { Player } from './player'
import { chartOptions } from './losses'

export function FieldOptions({ keys }: { keys: string[] }) {
  return frontGroups(keys).map(([name, group]) => (
    <optgroup key={name} label={name}>
      {group.map((k) => (
        <option key={k} value={k}>
          {label(k)}
        </option>
      ))}
    </optgroup>
  ))
}

export function FrontSettings({ p, close }: { p: Player; close: () => void }) {
  const { primary, rows, chart } = p.frontLayout
  const fields = frontFields(p.repo.series)
  const available = fields.filter((k) => k !== 'length')
  const update = (patch: Partial<FrontDisplay>) => {
    p.setFrontLayout({ ...p.frontLayout, ...patch })
    p.emit()
  }
  function choose(index: number, key: string) {
    const list = [primary, ...rows]
    const old = list.indexOf(key)
    if (old >= 0) list[old] = list[index]
    list[index] = key
    update({ primary: list[0], rows: list.slice(1) })
  }
  function picker(title: string, key: string, index: number) {
    return (
      <select
        aria-label={title}
        value={key}
        title={origin(key, p.subject())}
        onChange={(e) => (index < 0 ? update({ chart: e.target.value }) : choose(index, e.target.value))}
      >
        <FieldOptions keys={index < 0 ? chartOptions(fields) : available} />
      </select>
    )
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ ...p.frontLayout, chartScale: p.scales.detail }, null, 2),
      )
      p.message('Настройки для блока front скопированы')
    } catch {
      p.message('Браузер не разрешил копирование')
    }
  }
  return (
    <section className="b-layout" aria-label="Показатели фронта">
      <div className="row between">
        <b>Показатели фронта</b>
        <Button
          tip="Вернуть исходные показатели"
          icon={RotateCcw}
          size={14}
          onClick={() => update(frontDisplay(p.repo.series))}
        />
      </div>
      <div className="eyebrow">Крупное число</div>
      {picker('Главный показатель', primary, 0)}
      <div className="eyebrow">Строки сравнения</div>
      {rows.map((k, i) => (
        <div className="row" key={i}>
          {picker(`Строка ${i + 1}`, k, i + 1)}
          <Button
            tip={`Выше · ${label(k)}`}
            icon={ChevronUp}
            size={15}
            disabled={i === 0}
            onClick={() => choose(i, k)}
          />
          <Button
            tip={`Ниже · ${label(k)}`}
            icon={ChevronDown}
            size={15}
            disabled={i === rows.length - 1}
            onClick={() => choose(i + 2, k)}
          />
          <Button
            tip={`Убрать · ${label(k)}`}
            icon={X}
            size={14}
            onClick={() => update({ rows: rows.filter((x) => x !== k) })}
          />
        </div>
      ))}
      {rows.length < maxRows && (
        <div className="row b-add">
          <Plus size={15} /> Добавить строку
          <select
            aria-label="Добавить строку"
            value=""
            onChange={(e) => update({ rows: [...rows, e.target.value] })}
          >
            <option value="" disabled>
              Добавить строку
            </option>
            <FieldOptions keys={available.filter((k) => k !== primary && !rows.includes(k))} />
          </select>
        </div>
      )}
      <div className="eyebrow">График</div>
      {picker('График фронта', chart, -1)}
      <small className="subtext">
        <b>{chartLabel(chart)}.</b> {origin(chart, p.subject())}
      </small>
      <div className="row between">
        <Button tip="Скопировать настройки сравнения для видео" icon={Copy} onClick={copy} size={14}>
          Для видео
        </Button>
        <button className="action" onClick={close}>
          Готово
        </button>
      </div>
    </section>
  )
}
