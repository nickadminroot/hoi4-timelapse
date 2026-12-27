import { layout } from '../src/designData'
export { layout } from '../src/designData'
import { facts, statGroups, type StatGroup } from '../src/designStats'
export { facts, statGroups } from '../src/designStats'
import { dateLabel, fmt } from '../src/data'
import { msg } from '../src/i18n'
import { blueprint } from './blueprints'
import type { DesignData, DesignSeries, DesignStage, DesignUnit, FormationGroup } from '../src/designData'
import { mark } from './designIcons'
import { type PageArt, type Section, ink, muted, mix, enter, repoName, tr } from './pageArt'
import type { Sheet } from './sheets'
import { face } from './sidebar'

const labels = {
  division: tr('Шаблоны дивизий', 'Division templates'),
  tank: tr('Танки', 'Tanks'),
  air: tr('Авиация', 'Aircraft'),
  ship: tr('Корабли', 'Ships'),
}
const green = '#0b7063',
  rust = '#a04531',
  paper = '#f5f5e9'
const left = 108,
  width = 1016,
  right = 1184,
  edge = 1812,
  stride = width + 60,
  rowHeight = 1080,
  singleWidth = edge + left

export function selectedSeries(data: DesignData, ids = data.picks, quick = data.quick === true) {
  if (new Set(ids).size !== ids.length) throw Error('Duplicate design series')
  return ids.map((id) => {
    const row = data.series.find((item) => item.id === id)
    if (!row?.stages.length || (!quick && row.stages.length > 3)) throw Error('Check design series ' + id)
    return row
  })
}
function duration(s: DesignSeries) {
  return 6 + 3 * s.stages.length
}
function countryName(a: PageArt, s: DesignSeries) {
  return repoName(a.repo, s.tag, a.stats.sides[s.side ?? 'F:A']?.flags[s.tag]?.[1])
}
function title(
  a: PageArt,
  s: DesignSeries,
  print?: { first: number; last: number; color: string },
  active = 0,
) {
  const flag = a.flag(s.tag, s.side ?? 'F:A'),
    country = countryName(a, s)
  if (flag) a.flagMark(flag, left, 99, 99)
  const x = flag ? 236 : left,
    name = country + ' · ' + s.title
  if (!print) {
    a.headingText(name, x, 98, 1450 - x)
    const total = s.stages.length
    a.small(labels[s.kind], edge, total > 3 ? 77 : 100, 'right', muted, 346)
    if (total > 3)
      a.label(
        tr(`Версия ${active + 1} из ${total}`, `Version ${active + 1} of ${total}`),
        edge,
        116,
        28,
        690,
        'right',
        s.side ? a.accent[s.side] : ink,
        346,
      )
    return
  }
  const { first, last, color } = print,
    end = edge + (last - first) * stride,
    total = s.stages.length,
    count = s.kind === 'division' ? s.battles : s.produced,
    metricWidth = 372,
    gap = 32,
    room = end - x - 380 - (count != null ? metricWidth + gap : 0)
  a.headingText(name, x, 98, room)
  if (count != null) {
    const metric =
      s.kind === 'division'
        ? msg.battles + ' · ' + fmt(count)
        : tr('Выпуск', 'Output') + ' · ' + fmt(count) + ' ' + tr('шт.', count === 1 ? 'unit' : 'units')
    const at = x + Math.min(room, a.c.measureText(name).width) + gap
    a.label(metric, at, 100, 38, 740, 'left', color, metricWidth)
    if (s.kind !== 'division' && s.stages.some((d) => d.estimatedProduction))
      a.label(tr('Оценка по сейвам', 'Estimated from saves'), at, 134, 21, 550, 'left', muted, metricWidth)
  }
  a.small(labels[s.kind], end, total > 3 ? 77 : 100, 'right', muted, 346)
  if (total > 3) {
    const range = first === last ? String(last) : `${first}–${last}`
    const part = first === 1 ? tr('Версии', 'Versions') : tr('Продолжение', 'Continued')
    a.label(part + ' · ' + range + tr(' из ', ' of ') + total, end, 116, 28, 690, 'right', color, 360)
  }
}
function interval(d: DesignStage) {
  return (
    dateLabel(d.from, 'short') +
    (d.to.slice(0, 10) !== d.from.slice(0, 10) ? ' – ' + dateLabel(d.to, 'short') : '')
  )
}
// Keep every comparison column in view while stepping through the original
// arrangements. Dates may overlap where several models remain in production.
function timeline(a: PageArt, s: DesignSeries, active: number, t: number, color: string) {
  const dx = (width + 22) / s.stages.length
  for (const [i, d] of s.stages.entries()) {
    const x = left + i * dx,
      chosen = i === active,
      w = dx - 22
    a.bar(x, 212, w, 3, color + '48')
    if (chosen) a.bar(x, 211, w * enter(t, 0, 0.33), 5, color)
    a.label(
      interval(d),
      x,
      181,
      s.stages.length === 3 ? 26 : 30,
      chosen ? 780 : 555,
      'left',
      chosen ? color : muted,
      w,
      face,
      -0.55,
    )
  }
}
function battle(d: DesignStage) {
  const stats = d.effects?.battle
  if (!stats) return []
  const lines: string[] = []
  const sign = (v: number) => (v > 0 ? '+' : '') + fmt(v * 100, 1) + '%'
  for (const [key, name] of [
    ['army', tr('Армия', 'Army')],
    ['army_infantry', tr('Пехота', 'Infantry')],
    ['army_artillery', tr('Артиллерия', 'Artillery')],
    ['army_armor', tr('Бронетехника', 'Armour')],
    ['army_cavalry', tr('Кавалерия', 'Cavalry')],
    ['special_forces', tr('Спецназ', 'Special forces')],
  ]) {
    const atk = stats[key + '_attack_factor'],
      def = stats[key + '_defence_factor']
    if (atk && atk === def) lines.push(name + tr(' · атака и оборона ', ' · attack and defence ') + sign(atk))
    else if (atk || def)
      lines.push(
        name +
          ' · ' +
          [atk && tr('атака ', 'attack ') + sign(atk), def && tr('оборона ', 'defence ') + sign(def)]
            .filter(Boolean)
            .join(', '),
      )
  }
  if (stats.breakthrough_factor) lines.push(tr('Прорыв ', 'Breakthrough ') + sign(stats.breakthrough_factor))
  return lines
}
function impact(a: PageArt, s: DesignSeries, d: DesignStage, color: string, print?: { battles?: number }) {
  const battles = print?.battles
  const rows = facts(s, d)
  const factsWidth = battles != null && rows.length === 2 ? 510 : 400
  a.line(left, 928, left + width, 928, color + '72', 1.8)
  const bonuses = s.kind === 'division' ? battle(d) : []
  if (bonuses.length) {
    const x = left + factsWidth + 22
    const pair = [bonuses[0], bonuses[1]]
    if (bonuses.length > 2) {
      if (bonuses.length > 3) pair[0] += '   /   ' + bonuses[3]
      pair[1] += '   /   ' + bonuses[2]
    }
    a.line(x - 25, 945, x - 25, 1016, color + '72')
    for (const [i, line] of pair.entries())
      if (line)
        a.label(line, x, bonuses.length === 1 ? 980 : 960 + i * 38, 27, 625, 'left', ink, left + width - x)
    if (rows[1]) rows[1][0] = tr('Сменили состав', 'Changed template')
  }
  if (print && rows.some(([, value]) => /^[≈≥≤]/.test(value)))
    a.label(
      d.estimatedProduction
        ? tr('Стоимость и выпуск восстановлены по сейвам.', 'Cost and output estimated from saves.')
        : tr('Стоимость восстановлена по сейвам.', 'Cost estimated from saves.'),
      left,
      1049,
      20,
      540,
      'left',
      muted,
      width,
    )
  if (battles != null) rows.push([msg.battles, fmt(battles)])
  const step = bonuses.length ? factsWidth / Math.max(2, rows.length) : Math.min(width / rows.length, 465)
  for (const [i, [label, value]] of rows.entries()) {
    const x = left + i * step
    a.label(label, x, 960, 26, 595, 'left', muted, step - 15)
    a.label(value.replace(/^[≈≥≤]\s*/, ''), x, 1000, 37, 750, 'left', color, step - 15)
  }
}

function compare(a: PageArt, s: DesignSeries, groups: StatGroup[], active: number, t: number, color: string) {
  const form = s.kind === 'division',
    n = s.stages.length,
    dx = Math.min(174, 377 / n),
    w = edge - right - n * dx,
    count = groups.reduce((total, g) => total + g.rows.length + 1, 0),
    step = Math.min(70, 786 / count)
  a.line(1154, 161, 1154, 1013)
  a.small(
    form ? tr('Дата расчёта', 'Stats as of') : tr('Впервые', 'First seen'),
    right,
    181,
    'left',
    muted,
    w - 12,
  )
  for (const [i, d] of s.stages.entries()) {
    const x = edge - (n - i) * dx,
      date = form ? d.formation?.date : d.from
    a.label(
      date ? dateLabel(date, 'numbers') : '—',
      x + dx - 5,
      181,
      24,
      i === active ? 770 : 570,
      'right',
      i === active ? color : muted,
      dx - 10,
    )
    if (i === active) {
      a.bar(x + 5, 211, dx - 5, 5, color)
      a.bar(x + 5, 216, dx - 5, Math.min(797, count * step + 10), color + '14')
    }
  }
  if (!count) a.label(msg.finale.noData, right, 292, 29)
  let k = 0
  for (const g of groups) {
    const header = 222 + step * (k++ + 0.53)
    a.small(g.heading, right, header, 'left', muted, edge - right - 5)
    a.line(right, header + step * 0.42, edge, header + step * 0.42, color + '89', 1.7)
    for (const r of g.rows) {
      const q = enter(t, 0.05 + 0.035 * k, 0.42),
        y = 222 + step * (k++ + 0.52)
      a.layer(q, 0, 10 * (1 - q), () => {
        a.label(r.label, right, y, Math.min(31, step * 0.55), 625, 'left', ink, w - 10)
        for (const [i, v] of r.values.entries()) {
          const highlighted = i === active
          a.label(
            v,
            edge - (n - i - 1) * dx - 8,
            y,
            Math.min(34, step * 0.62),
            highlighted ? 775 : 570,
            'right',
            highlighted ? color : muted,
            dx - 20,
          )
        }
      })
    }
  }
}

// Empty slots must be backed by the designer rules. With unknown boundaries
// place the observed cells alone, leaving unconfirmed positions transparent.
function sprite(a: PageArt, name: string, x: number, y: number, w: number, h: number, stretch = false) {
  const icon = a.images.get('designer/' + name)
  if (!icon) return false
  const scale = Math.min(w / icon.naturalWidth, h / icon.naturalHeight)
  const dx = stretch ? w : scale * icon.naturalWidth,
    dy = stretch ? h : scale * icon.naturalHeight
  a.c.drawImage(icon, x - dx / 2, y - dy / 2, dx, dy)
  return true
}
function metal(a: PageArt, x: number, y: number, w: number, h: number, changed = false) {
  const c = a.c
  const tint = c.createLinearGradient(x, y, x + w * 0.23, y + h)
  tint.addColorStop(0, changed ? '#586253' : '#4e554e')
  tint.addColorStop(0.55, changed ? '#435849' : '#373f3b')
  tint.addColorStop(1, changed ? '#384e40' : '#292f2f')
  a.bar(x, y, w, h, '#171e1f')
  c.fillStyle = tint
  c.fillRect(x + 2, y + 2, w - 4, h - 5)
  a.bar(x + 2, y + 2, w - 4, 2, changed ? '#ffe098' : '#e1e6d64d')
  a.bar(x + 2, y + 4, 2, h - 8, '#d2d5bd21')
  a.bar(x + w - 4, y + 3, 2, h - 6, '#0b111339')
}
function schematic(a: PageArt, s: DesignSeries, d: DesignStage) {
  const key = 'model:' + d.revision
  if (!a.images.has('designer/' + key)) return false
  const x = left + width / 2
  a.bar(left, 414, width, 316, '#101918')
  a.bar(left + 3, 416, width - 6, 311, '#35475a')
  sprite(a, 'bg:' + s.kind, x, 571, width - 6, 311, true)
  a.bar(left + 3, 416, width - 6, 311, '#0f1e2d40')
  a.line(left + 6, 418, left + width - 6, 418, '#e6ead24f')
  a.line(left + 6, 724, left + width - 6, 724, '#131f2e8a', 2)
  a.label(d.name, x, 448, 30, 660, 'center', '#fdf4d8', width - 44, face)
  sprite(a, key, x, 592, width - 106, s.kind === 'ship' ? 253 : 224)
  return true
}
function plus(a: PageArt, x: number, y: number, size: number, color: string) {
  a.bar(x - size, y - size * 0.15, size * 2, size * 0.3, color)
  a.bar(x - size * 0.15, y - size, size * 0.3, size * 2, color)
}
function square(a: PageArt, x: number, y: number, w: number, h: number, tone: string, filled: boolean) {
  if (filled) {
    a.bar(x, y, w, h, mix(tone, ink, 0.55))
    a.bar(x + 2, y + 2, w - 4, h - 6, tone)
    a.bar(x + 3, y + 3, w - 6, 2, '#ffffff40')
  } else {
    a.bar(x, y, w, h, tone + '68')
    a.bar(x + 2, y + 2, w - 4, h - 4, mix(tone, paper, 0.88))
  }
}
function grid(
  a: PageArt,
  g: FormationGroup,
  prev: FormationGroup | null | undefined,
  x: number,
  y: number,
  dx: number,
  dy: number,
  color: string,
  t: number,
) {
  for (const { x: i, y: j, unit, visible } of layout(g).cells) {
    if (!visible) continue
    const before = prev?.cells.find((c) => c.x === i && c.y === j),
      changed = prev && unit?.type !== before?.type
    const w = dx - 6,
      h = dy - 6,
      cx = x + dx * i + w / 2,
      cy = y + dy * j + h / 2
    const tone = changed ? (unit ? green : rust) : color
    const q = prev && !changed ? 1 : enter(t, 0.026 * (i + j), 0.27)
    a.layer(q, 0, 8 * (1 - q), () => {
      if (!sprite(a, 'cell', cx, cy, w + 4, h + 4, true))
        square(a, cx - w / 2, cy - h / 2, w, h, tone, !!unit)
      if (unit) {
        if (!sprite(a, 'unit:' + unit.type, cx, cy, w * 1.09, h * 0.99))
          mark(a, unit.type, cx, cy, Math.min(w * 0.84, h * 1.18), paper)
      } else if (!sprite(a, 'new', cx, cy, w * 0.96, h * 0.92))
        plus(a, cx, cy, Math.min(w, h) * 0.16, tone + 'a8')
      if (changed) a.bar(cx - w / 2 + 6, cy + h / 2 - 8, w - 12, 3, unit ? '#e2bb68' : '#ce7659')
    })
  }
}
function grouped(cells: FormationGroup['cells']): DesignUnit[] {
  const units = new Map<string, DesignUnit>()
  for (const c of cells) {
    const found = units.get(c.type)
    if (found) found.count++
    else units.set(c.type, { type: c.type, label: c.label, count: 1 })
  }
  return [...units.values()]
}
function divideText(text: string, lines: number) {
  const words = text
      .trim()
      .replace(/(\d) (?=\d{3}\b)/g, '$1\u202f')
      .replace(/\/(?=\d)/g, '/ ')
      .split(/ +/),
    rows: string[] = []
  while (words.length && rows.length < lines - 1) {
    const target = words.join(' ').length / (lines - rows.length)
    let row = words.shift()!
    while (words.length > 1 && row.length + (words[0].length + 1) / 2 <= target) row += ' ' + words.shift()
    rows.push(row)
  }
  if (words.length) rows.push(words.join(' '))
  return rows
}
function divisions(a: PageArt, d: DesignStage, prev: DesignStage | undefined, color: string, t: number) {
  const g = d.formation?.grid,
    old = prev?.formation?.grid,
    reg = g?.regimental
  const x = g ? 795 : left,
    w = left + width - x
  if (g) {
    const cols = Math.max(1, layout(g.line).w, reg ? layout(reg).w : 0),
      side = Math.max(1, layout(g.support).w)
    const dx = 642 / (cols + side),
      h = reg ? 444 : 542,
      dy = h / Math.max(1, layout(g.line).h),
      supportX = left + cols * dx + 14
    a.small(tr('Боевые батальоны', 'Combat battalions'), left, 270, 'left', muted, cols * dx - 10)
    a.small(tr('Поддержка', 'Support'), supportX, 270, 'left', muted, side * dx - 4)
    grid(a, g.line, old?.line, left, 307, dx, dy, color, t)
    grid(a, g.support, old?.support, supportX, 307, dx, h / Math.max(1, layout(g.support).h), color, t)
    if (reg) {
      grid(a, reg, old?.regimental, left, 774, dx, 82 / Math.max(1, layout(reg).h), color, t)
      a.small(tr('Полковая поддержка', 'Regimental support'), left, 886, 'left', muted, dx * cols - 8)
    }
  }
  const units = (type: 'line' | 'support') => (g ? grouped(g[type].cells) : d[type])
  const sections = [
    { label: tr('Батальоны', 'Battalions'), rows: units('line') },
    {
      label: tr('Роты поддержки', 'Support companies'),
      rows: units('support'),
    },
    ...(reg?.cells.length ? [{ label: tr('В полках', 'Regiments'), rows: grouped(reg.cells) }] : []),
  ]
  const step = Math.min(73, 657 / sections.reduce((n, r) => n + 1 + r.rows.length, 0))
  let y = 270
  for (const group of sections) {
    a.small(group.label, x, y, 'left', muted, w)
    a.line(x, y + step * 0.42, x + w, y + step * 0.42, color + '76', 1.4)
    y += step
    for (const r of group.rows) {
      if (!sprite(a, 'unit:' + r.type, x + 24, y, 66, step * 0.94))
        mark(a, r.type, x + 24, y, Math.min(53, step * 0.94), color)
      const lines = divideText(r.label, r.label.length > 21 && w < 510 ? 2 : 1)
      for (const [i, line] of lines.entries())
        a.label(
          line,
          x + 61,
          y + (i - (lines.length - 1) / 2) * step * 0.39,
          Math.min(27, step * (lines.length === 1 ? 0.54 : 0.41)),
          635,
          'left',
          ink,
          w - 102,
        )
      a.label(fmt(r.count), x + w, y, Math.min(31, step * 0.62), 770, 'right', color, 38)
      y += step
    }
  }
}
function equipment(
  a: PageArt,
  s: DesignSeries,
  d: DesignStage,
  prev: DesignStage | undefined,
  color: string,
  t: number,
) {
  if (!d.slots?.length) {
    // A legacy save can identify installed modules without describing the
    // chassis slots. Show icons, but don't invent socket positions or capacity.
    a.label(d.name, left, 272, 35, 715, 'left', ink, width)
    if (!schematic(a, s, d)) blueprint(a.c, s.kind, d, left + 223, 384, 570, color, t)
    const n = Math.max(1, d.modules.length),
      cols = Math.max(6, Math.ceil(n / 2))
    const w = width / cols,
      h = 208 / Math.ceil(n / cols)
    for (const [i, m] of d.modules.entries()) {
      const x = left + w * (i % cols),
        y = 700 + Math.floor(i / cols) * h,
        cx = x + w / 2
      metal(a, x, y, w, h)
      const key = 'module:' + (d.creator || s.tag).toLowerCase() + ':' + m.type
      if (!sprite(a, key, cx, y + h * 0.31, w - 10, h * 0.55))
        mark(a, m.type, cx, y + h * 0.31, h * 0.46, paper)
      const labels = divideText(m.label, 2)
      for (const [j, line] of labels.entries())
        a.label(
          line,
          cx,
          y + h * (0.77 + (j - (labels.length - 1) / 2) * 0.18),
          Math.min(h * 0.17, 23),
          650,
          'center',
          paper,
          w - 8,
        )
    }
    a.label(
      tr('Слоты корпуса неизвестны', 'Chassis layout unavailable'),
      left + width,
      322,
      23,
      550,
      'right',
      muted,
      width,
    )
    return
  }
  const columns = Math.max(4, ...s.stages.flatMap((r) => r.slots?.map((m) => 1 + m.col) ?? []))
  const dx = width / columns,
    w = dx,
    h = 173,
    lower = 730
  const tag = (d.creator || s.tag).toLowerCase()
  for (const y of [241, lower]) metal(a, left, y, width, h)
  for (const m of d.slots) {
    const before = prev?.slots?.find((v) => v.slot === m.slot)
    const changed = prev?.slots && m.type !== (before?.type ?? null),
      tone = changed ? (m.type ? green : rust) : color
    const x = left + m.col * dx,
      y = m.row ? lower : 241
    const q = before && !changed ? 1 : enter(t, 0.028 * m.col, 0.28)
    a.layer(q, 0, (m.row ? 1 : -1) * 9 * (1 - q), () => {
      const cx = x + w / 2
      metal(a, x, y, w, h, !!changed)
      if (!sprite(a, 'slot', cx, y + 49, w - 9, 90, true)) square(a, x + 6, y + 6, w - 12, 88, tone, true)
      if (m.type) {
        if (!sprite(a, 'module:' + tag + ':' + m.type, cx, y + 49, w - 16, 82))
          mark(a, m.type, cx, y + 49, 84, paper)
      } else if (!sprite(a, 'empty', cx, y + 49, w - 10, 79)) plus(a, cx, y + 49, 15, paper)
      const fg = changed ? '#ffe19c' : m.type ? paper : '#afbba7'
      const text = (m.label || m.type || m.slotLabel)
        .replace(/^Вспомогательные орудия$/, 'Вспом. орудия')
        .replace(/^(Одно|Двух|Трех|Трёх)местное орудие$/, '$1местная башня')
      const rows = divideText(
        text,
        text.length > 26 || (w < 150 && text.length > 21) ? 3 : text.length > 12 ? 2 : 1,
      )
      for (const [i, line] of rows.entries())
        a.label(
          line,
          cx,
          y + 131 + (i - (rows.length - 1) / 2) * 23.5,
          rows.length === 3 ? 22 : 24,
          650,
          'center',
          fg,
          w - 14,
          face,
        )
    })
  }
  if (!schematic(a, s, d)) {
    a.label(d.name, left + width / 2, 455, 32, 710, 'center', ink, width)
    blueprint(a.c, s.kind, d, left + (width - 570) / 2, 485, 570, color, prev ? 1.3 : t * 1.5)
  }
  const up = d.upgrades ?? []
  if (up.length) {
    const start = left + dx * Math.max(0, ...d.slots.filter((m) => m.row === 1).map((m) => m.col + 1)),
      span = (left + width - start) / up.length
    if (span > 0)
      for (const [i, u] of up.entries()) {
        const x = start + i * span + span / 2,
          before = prev?.upgrades?.find((o) => o.type === u.type)?.level
        const changed = before != null && before !== u.level
        metal(a, x - span / 2, lower, span, h, changed)
        a.label(u.label, x, lower + 50, 29, 690, 'center', paper, span - 15, face)
        const offset = Math.min(62, span * 0.3)
        sprite(a, 'less', x - offset, lower + 105, 48, 48)
        sprite(a, 'more', x + offset, lower + 105, 48, 48)
        a.label(
          fmt(u.level),
          x,
          lower + 105,
          44,
          760,
          'center',
          changed ? '#ffde8a' : paper,
          offset - 1,
          face,
        )
      }
  }
}
// Leave the previous two models beside a new one, keeping the uncut
// sequence for the time step, module changes and production totals.
export function designWindow(s: DesignSeries, active: number) {
  const first = Math.max(0, active - 2)
  const part = s.stages.length > 3 ? { ...s, stages: s.stages.slice(first, first + 3) } : s
  return { part, index: active - first }
}
export function designSection(a: PageArt, ids?: string[], quick = false): Section {
  const data = a.stats.designs
  if (!data) throw Error('Missing design catalogue')
  const series = selectedSeries(data, ids, quick && data.quick === true)
  if (!series.length) throw Error('No qualifying designs for this chapter')
  let seconds = 0
  const pages = series.map((s) => {
    const start = seconds
    seconds += duration(s)
    const windows = s.stages.map((_, i) => {
      const { part, index } = designWindow(s, i)
      return { part, index, groups: statGroups(part, true) }
    })
    return {
      s,
      start,
      end: seconds,
      step: duration(s) / s.stages.length,
      windows,
    }
  })
  return {
    seconds,
    draw: (t) => {
      const { s, start, end, step, windows } = pages.findLast((p) => t >= p.start) ?? pages[0]
      const u = t - start,
        q = enter(u, 0, 0.43) * (end === seconds ? 1 : enter(end - t, 0, 0.43))
      const active = Math.min(s.stages.length - 1, Math.max(0, Math.floor(u / step))),
        local = u - active * step
      const d = s.stages[active],
        prev = s.stages[active - 1],
        color = s.side ? a.accent[s.side] : muted
      a.layer(q, 0, 13 * (1 - q), () => {
        const { part, index, groups } = windows[active]
        title(a, s, undefined, active)
        timeline(a, part, index, local, color)
        compare(a, part, groups, index, u, color)
        if (s.kind === 'division') divisions(a, d, prev, color, local)
        else equipment(a, s, d, prev, color, local)
        impact(a, s, d, color)
      })
    },
  }
}

// Each printed block has one designer per stage and a shared comparison table.
// Keep the original series for change markers across row and page boundaries.
type PrintBlock = { series: DesignSeries; first: number; width: number }
function printRows(series: DesignSeries[], quick: boolean) {
  const rows: PrintBlock[][] = []
  for (const s of series) {
    for (let first = 0; first < s.stages.length; first += 3) {
      const count = Math.min(3, s.stages.length - first)
      const block = {
        series: s,
        first,
        width: singleWidth + (count - 1) * stride,
      }
      const prev = rows.at(-1)
      if (quick && count === 1 && prev?.length === 1 && prev[0].width === singleWidth) prev.push(block)
      else rows.push([block])
    }
  }
  return rows
}
function printBlock(a: PageArt, { series: s, first }: PrintBlock, quick: boolean) {
  const stages = s.stages.slice(first, first + 3),
    color = s.side ? a.accent[s.side] : green
  title(a, s, quick ? { first: first + 1, last: first + stages.length, color } : undefined)
  for (const [k, d] of stages.entries()) {
    a.layer(1, k * stride, 0, () => {
      const before = s.stages[first + k - 1]
      a.label(d.name, left, 178, 34, 730, 'left', color, 648, face)
      a.label(interval(d), left + width, 178, 28, 630, 'right', muted, 345)
      a.bar(left, 212, width, 4, color)
      if (s.kind === 'division') divisions(a, d, before, color, 10)
      else equipment(a, s, d, before, color, 10)
      impact(a, s, d, color, { battles: quick && s.kind === 'division' ? d.battles : undefined })
    })
  }
  const part = { ...s, stages }
  a.layer(1, (stages.length - 1) * stride, 0, () => compare(a, part, statGroups(part), -1, 10, color))
}
function printSheets(a: PageArt, series: DesignSeries[], heading: string, quick: boolean) {
  const rows = printRows(series, quick),
    result: Sheet[] = []
  for (let i = 0; i < rows.length; i += 4) {
    const page = rows.slice(i, i + 4)
    const widths = page.map((row) => row.reduce((sum, block) => sum + block.width, 0))
    const span = Math.max(...widths)
    result.push({
      key: 'designs-' + page[0][0].series.kind + (i ? '-' + (1 + i / 4) : ''),
      title: quick
        ? labels[page[0][0].series.kind] +
          ' · ' +
          [...new Set(page.flat().map(({ series }) => countryName(a, series)))].join(', ')
        : heading,
      width: span,
      height: page.length * rowHeight,
      draw: () =>
        page.forEach((row, j) => {
          const y = j * rowHeight
          let x = (span - widths[j]) / 2
          for (const block of row) {
            a.layer(1, x, y, () => printBlock(a, block, quick))
            x += block.width
          }
          if (row.length === 2) a.line(span / 2, y + 60, span / 2, y + rowHeight - 60)
          if (j) a.line(left, y, span - left, y)
        }),
    })
  }
  return result
}

export function designSheets(a: PageArt, ids: string[] | undefined, heading: string): Sheet[] {
  const data = a.stats.designs!,
    selected = selectedSeries(data, ids)
  if (data.quick === true) {
    const kinds = new Set(selected.map((s) => s.kind))
    return [...kinds].flatMap((kind) => {
      const series = selected.filter((s) => s.kind === kind)
      return printSheets(a, series, heading, true)
    })
  }
  const result = printSheets(a, selected, heading, false)
  if (!result.length)
    result.push({
      key: 'designs',
      title: heading,
      width: 1920,
      height: 1080,
      draw: () => {
        a.headingText(heading)
        a.label(tr('Нет данных', 'No data'), 960, 540, 42, 650, 'center')
      },
    })
  return result
}
