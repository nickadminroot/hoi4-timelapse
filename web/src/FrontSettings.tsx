import { msg } from './i18n'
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
      p.message(msg.settingsCopiedForTheFrontBlock)
    } catch {
      p.message(msg.browserBlockedCopying)
    }
  }
  return (
    <section className="b-layout" aria-label={msg.frontMetrics}>
      <div className="row between">
        <b>{msg.frontMetrics}</b>
        <Button
          tip={msg.restoreDefaultMetrics}
          icon={RotateCcw}
          size={14}
          onClick={() => update(frontDisplay(p.repo.series))}
        />
      </div>
      <div className="eyebrow">{msg.largeNumber}</div>
      {picker(msg.mainMetric, primary, 0)}
      <div className="eyebrow">{msg.comparisonRows}</div>
      {rows.map((k, i) => (
        <div className="row" key={i}>
          {picker(msg.rowNumber(i + 1), k, i + 1)}
          <Button
            tip={msg.moveRowUp(label(k))}
            icon={ChevronUp}
            size={15}
            disabled={i === 0}
            onClick={() => choose(i, k)}
          />
          <Button
            tip={msg.moveRowDown(label(k))}
            icon={ChevronDown}
            size={15}
            disabled={i === rows.length - 1}
            onClick={() => choose(i + 2, k)}
          />
          <Button
            tip={msg.removeItem(label(k))}
            icon={X}
            size={14}
            onClick={() => update({ rows: rows.filter((x) => x !== k) })}
          />
        </div>
      ))}
      {rows.length < maxRows && (
        <div className="row b-add">
          <Plus size={15} />
          {msg.addRow}
          <select
            aria-label={msg.frontSettingsAddRow}
            value=""
            onChange={(e) => update({ rows: [...rows, e.target.value] })}
          >
            <option value="" disabled>
              {msg.frontSettingsAddRow}
            </option>
            <FieldOptions keys={available.filter((k) => k !== primary && !rows.includes(k))} />
          </select>
        </div>
      )}
      <div className="eyebrow">{msg.frontSettingsChart}</div>
      {picker(msg.frontChart, chart, -1)}
      <small className="subtext">
        <b>{chartLabel(chart)}.</b> {origin(chart, p.subject())}
      </small>
      <div className="row between">
        <Button tip={msg.copyComparisonSettingsForVideo} icon={Copy} onClick={copy} size={14}>
          {msg.forVideo}
        </Button>
        <button className="action" onClick={close}>
          {msg.done}
        </button>
      </div>
    </section>
  )
}
