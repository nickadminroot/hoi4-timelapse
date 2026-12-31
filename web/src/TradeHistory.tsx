import { useEffect, useMemo, useState } from 'react'
import { ChartNoAxesCombined, ChevronDown } from 'lucide-react'
import { ChartScaleControl } from './ChartScaleControl'
import { Graph, type GraphProps } from './Graph'
import { chartWindow } from './chartWindow'
import { api, fmt, request } from './data'
import { language, msg } from './i18n'
import { current, type Row } from './metrics'
import { usePlayer } from './player'
import {
  balance,
  minimumMissing,
  resourceColor,
  resourceOrder,
  shortageBands,
  stack,
  type Curve,
  type TradeHistory,
} from './trade'

function Plot({
  title,
  rows,
  readings = rows,
  ...options
}: Pick<GraphProps, 'rows' | 'readings' | 'stacked' | 'bands' | 'splitFill'> & { title: string }) {
  const p = usePlayer(),
    scale = p.scales.detail
  if (!rows.length) return null
  const range = chartWindow(p.repo.clock, rows, scale, p.m.clock)
  return (
    <div className="eco-history-plot">
      <div className="eco-tools">
        <h3>{title}</h3>
        {readings.map((row) => (
          <span key={row.key} style={{ color: row.color }}>
            {row.name} <b>{fmt(current(p, row), 1)}</b>
          </span>
        ))}
      </div>
      <Graph
        {...options}
        readings={readings}
        rows={rows}
        range={range}
        scale={scale}
        places={1}
        label={title}
      />
    </div>
  )
}
function Comparison({ data, code }: { data: TradeHistory; code: string }) {
  const [resource, setResource] = useState('')
  const side = data.sides[code],
    keys = resourceOrder(Object.keys(data.labels)),
    names = (key: string) => data.labels[key][language]
  const { inputs, trade, layers, bands, factories } = useMemo(() => {
    // Graph indexes refer to the entire replay. Keep other runs empty.
    let id = 0
    function row(name: string, curve: Curve, color: string): Row {
      return {
        key: `trade-${id++}`,
        name,
        code,
        color,
        values: Array(data.first - 1)
          .fill(null)
          .concat(curve),
      }
    }
    const all = resourceOrder(Object.keys(data.labels)),
      colors = (key: string) => resourceColor(key, all.indexOf(key), true),
      line = side.lines[resource],
      pair = side.trade[resource]
    const inputs =
      resource && !line
        ? []
        : line
          ? [
              row(msg.consumption, line.used, colors(resource)),
              row(msg.economyShortage, line.missing, '#ff917e'),
            ]
          : all
              .filter((k) => side.lines[k])
              .map((k) => row(data.labels[k][language], side.lines[k].used, colors(k)))
    const trade = pair
      ? [
          row(msg.tradeNet, balance(pair), '#77b9ff'),
          row(msg.tradeSales, pair.sold, '#61d7b4'),
          row(
            msg.tradePurchases,
            pair.bought.map((v) => (v == null ? null : -v)),
            '#ffac62',
          ),
        ]
      : all
          .filter((k) => side.trade[k])
          .map((k) => row(data.labels[k][language], balance(side.trade[k]), colors(k)))
    const materials = all
      .filter((k) => side.trade[k])
      .map((k) => ({ color: colors(k), trade: side.trade[k] }))
    const layers = resource
      ? []
      : [...stack(materials, 'sold'), ...stack(materials, 'bought')].map((item) =>
          row('', item.values, item.color),
        )
    const bands = shortageBands(line ? [line] : Object.values(side.lines)).map(({ from, to, color }) => ({
      from: from + data.first - 1,
      to: to + data.first - 1,
      color,
    }))
    const cash = side.factories
    const factories = cash
      ? [
          row(msg.tradeEarned, cash.sold, '#61d7b4'),
          row(msg.tradePaid, cash.bought, '#ff917e'),
          row(msg.tradeNet, balance(cash), '#afccff'),
        ]
      : []
    return { inputs, trade, layers, bands, factories }
  }, [data, side, resource, code])
  if (!inputs.length && !trade.length && !side.factories)
    return <p className="eco-note">{msg.noDataForThisPeriod}</p>
  return (
    <>
      <div className="eco-tools">
        <select aria-label={msg.resource} value={resource} onChange={(e) => setResource(e.target.value)}>
          <option value="">{msg.allResources}</option>
          {keys.map((key) => (
            <option key={key} value={key}>
              {names(key)}
            </option>
          ))}
        </select>
        <ChartScaleControl slot="detail" compact />
        {inputs.length > 0 && (
          <span className="eco-heat" title={msg.shortageHint(minimumMissing)}>
            {msg.shortageVolume(minimumMissing)} 10% <i /> 30%+
          </span>
        )}
      </div>
      {resource && !side.lines[resource] ? (
        <span className="eco-note">{msg.noLineConsumption(names(resource))}</span>
      ) : (
        <Plot title={msg.lineConsumption} rows={inputs} bands={bands} />
      )}
      <Plot
        title={resource ? `${msg.externalTrade} · ${names(resource)}` : msg.tradeFlows}
        rows={layers.length ? layers : trade}
        readings={trade}
        stacked={!!layers.length}
      />
      <Plot
        title={msg.factoryBalance}
        rows={factories.slice(-1)}
        readings={factories}
        stacked
        splitFill={['#297b67', '#a74c43']}
      />
    </>
  )
}

function History({ url, code }: { url: string; code: string }) {
  const [result, setResult] = useState<TradeHistory>()
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request<TradeHistory>(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult(data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : msg.loadingError)
      })
    return () => controller.abort()
  }, [url, attempt])
  if (error)
    return (
      <div className="eco-tools" role="alert">
        {error}
        <button
          className="eco-link"
          onClick={() => {
            setError('')
            retry((i) => i + 1)
          }}
        >
          {msg.retry}
        </button>
      </div>
    )
  return result ? (
    <Comparison code={code} data={result} />
  ) : (
    <p className="eco-note" role="status">
      {msg.loadingEconomy}
    </p>
  )
}

export function TradePanel({ code }: { code: string }) {
  const p = usePlayer(),
    [open, setOpen] = useState(false)
  const url = api(p.repo.c, `trade-history/${p.runFirst}?code=${encodeURIComponent(code)}`)
  return (
    <details className="eco-section" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChartNoAxesCombined size={16} />
        <h3>{msg.tradeHistory}</h3>
        <span />
        <ChevronDown size={16} />
      </summary>
      {open && (
        <div className="eco-body">
          <History key={url} url={url} code={code} />
        </div>
      )}
    </details>
  )
}
