import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  CircleHelp,
  CornerDownLeft,
  Crosshair,
  FlagTriangleRight,
  Landmark,
  LibraryBig,
  MapPin,
  Search,
  Settings2,
  ShieldHalf,
  Swords,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { dateLabel, faction, fmt, matches, norm, type Selection } from './data'
import { Button, Actor, Field, short } from './common'
import { actors, usePlayer, type Player } from './player'
import { Theme } from './World'
import { Layers } from './MapLayers'
import { DownloadLink } from './Timeline'
import { metric } from './metrics'
import { CampSettings } from './CampSettings'
import './dialogs.css'

export function Dialog({
  title,
  icon: Icon,
  close,
  children,
  style,
  tools,
}: {
  title: string
  icon: LucideIcon
  close?: () => void
  children: ReactNode
  style: string
  tools?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!,
      before = document.activeElement
    if (!el.contains(before)) el.focus()
    function key(e: KeyboardEvent) {
      if (e.code !== 'Tab') return
      const items = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select,textarea,summary,[tabindex="0"]',
        ),
      ).filter((t) => t.getClientRects().length)
      const i = items.indexOf(document.activeElement as HTMLElement)
      if ((e.shiftKey && i <= 0) || (!e.shiftKey && (i === -1 || i === items.length - 1))) {
        e.preventDefault()
        items[e.shiftKey ? items.length - 1 : 0]?.focus()
      }
    }
    el.addEventListener('keydown', key)
    return () => {
      el.removeEventListener('keydown', key)
      if (before instanceof HTMLElement && before.isConnected && !el.contains(before)) before.focus()
    }
  }, [])
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      className={'dialog ' + style}
      ref={ref}
    >
      <header className="row between">
        <h2 className="row">
          <Icon size={19} />
          {title}
        </h2>
        <div className="row">
          {tools}
          {close && <Button icon={X} tip="Закрыть окно" onClick={close} />}
        </div>
      </header>
      {children}
    </div>
  )
}
function FramePicker({ p, close }: { p: Player; close: () => void }) {
  const r = p.repo,
    frames = r.meta.frames,
    [q, search] = useState(''),
    [filter, year] = useState(''),
    [active, point] = useState(p.closest + 1)
  const chosen = frames[active - 1],
    list = useRef<HTMLDivElement>(null),
    years = Array.from(new Set(frames.map((s) => s.date.slice(0, 4))))
  const rows = useMemo(
    () =>
      frames.filter(
        (x) =>
          (!filter || x.date.startsWith(filter)) &&
          (!q.trim() ||
            matches(
              [x.date, dateLabel(x.date), dateLabel(x.date, 'numbers'), x.source, x.sha256].join(' '),
              q,
            ) ||
            String(x.frame) === q.replace(/^[#№]/, '')),
      ),
    [frames, q, filter],
  )
  const focus = () => {
    const index = Number(q.replace(/^[#№]/, ''))
    if (rows.length) point(rows.find((z) => z.frame === index)?.frame || rows[0].frame)
  }
  useEffect(() => {
    if (q || filter) focus()
  }, [q, filter])
  useLayoutEffect(() => {
    const el = list.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (el) el.scrollIntoView({ block: 'center' })
  }, [q, filter])
  const go = (num: number) => {
    p.jump(num)
    close()
  }
  return (
    <>
      <div className="row d-tabs">
        <div className="switcher">
          <button aria-pressed={!filter} onClick={() => year('')}>
            Все
          </button>
          {years.map((y) => (
            <button key={y} aria-pressed={y === filter} onClick={() => year(y)}>
              {y}
            </button>
          ))}
        </div>
        <span className="muted">
          {rows.length} из {frames.length}
        </span>
      </div>
      <div
        className="d-filter"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && rows.length) go(active)
        }}
      >
        <Field auto q={q} set={search} hint="Номер, дата, имя файла или SHA-256" />
      </div>
      <div className="save-titles">
        <span>№</span>
        <span>Дата сейва</span>
        <span>Шаг</span>
        <span>Фронты</span>
      </div>
      <div className="save-list" ref={list}>
        {rows.map(({ frame, date, run, fronts, delta_hours }, i) => {
          const h = delta_hours || 0
          return (
            <div className="save-item" key={frame}>
              {r.c.runs > 1 && rows[i - 1]?.run !== run && <div className="run-sep eyebrow">Ветка {run}</div>}
              <button
                className="save-row"
                onClick={() => point(frame)}
                onDoubleClick={() => go(frame)}
                aria-pressed={frame === active}
              >
                <span>{frame}</span>
                <span>
                  <b>{dateLabel(date, 'short')}</b>
                  <small>{date.slice(11)}</small>
                </span>
                <span>{!h || h < 0 ? '—' : h < 24 ? `+${h} ч` : `+${fmt(h / 24, 2)} дн.`}</span>
                <span>{fronts}</span>
                <span>{frame === p.closest + 1 ? 'сейчас' : ''}</span>
              </button>
              <DownloadLink p={p} frame={frame} compact />
            </div>
          )
        })}
        {!rows.length && <p className="empty-result">Таких сохранений нет</p>}
      </div>
      <div className="save-info">
        <div className="row between">
          <div>
            <h3>
              {dateLabel(chosen.date)} <span className="muted">{chosen.date.slice(11)}</span>
            </h3>
            <p className="subtext">
              {chosen.source} · {fmt(chosen.bytes / 1048576, 1)} МБ
            </p>
          </div>
          <button className="action primary" onClick={() => go(active)}>
            К сейву №{active}
            <CornerDownLeft size={14} />
          </button>
        </div>
        <div className="sum mono" title="SHA-256 исходного файла">
          {chosen.sha256}
        </div>
      </div>
    </>
  )
}
function Notes({ p }: { p: Player }) {
  const frame = p.closest + 1,
    ex = p.bookmarks.find((m) => m.frame === frame),
    [note, write] = useState(ex?.note || '')
  return (
    <div className="d-body">
      <form
        className="d-note"
        onSubmit={(e) => {
          e.preventDefault()
          p.remember(note)
        }}
      >
        <b className="row">
          <Bookmark size={17} />
          {dateLabel(p.stamp.date)} · {p.stamp.date.slice(11)} <span className="dim">№{frame}</span>
        </b>
        <input
          type="text"
          autoFocus
          placeholder={'Заметка · ' + p.title()}
          aria-label="Заметка к сейву"
          value={note}
          maxLength={260}
          onChange={(e) => write(e.target.value)}
        />
        <div className="row between">
          <p className="subtext">Сохраним сейв, выбор и положение камеры в этом браузере.</p>
          <button className="action primary">
            <Check size={15} />
            {ex ? 'Обновить' : 'Запомнить'}
          </button>
        </div>
      </form>
      <div className="eyebrow d-line">Мои закладки · {p.bookmarks.length}</div>
      {p.bookmarks.map((b) => (
        <div key={b.frame} className="d-book row">
          <button onClick={() => p.restore(b)}>
            <b>{b.note}</b>
            <small>
              {dateLabel(p.repo.meta.frames[b.frame - 1].date)} · №{b.frame}
            </small>
          </button>
          <DownloadLink p={p} frame={b.frame} compact />
          <Button
            tip="Удалить закладку"
            icon={Trash2}
            size={16}
            onClick={() => {
              p.removeBookmark(b.frame)
              if (b.frame === frame) write('')
            }}
          />
        </div>
      ))}
      {!p.bookmarks.length && (
        <p className="subtext">Закладки появятся здесь, на шкале и в разделе «События».</p>
      )}
    </div>
  )
}

type Result = {
  group: string
  title: string
  sub: string
  sel?: Selection
  field?: string
  icon?: LucideIcon
  words: string
}
function candidates(p: Player) {
  const items: Result[] = [],
    r = p.repo
  for (const f of p.s.data.fronts) {
    const title = r.title(f, p.s),
      sub = [f.a, f.b].map((k) => short(r.name(k, p.s))).join(' × ')
    items.push({
      group: 'Фронты',
      title,
      sub: `№${f.track} · ${sub}`,
      sel: { kind: 'front', track: f.track },
      icon: Swords,
      words: `фронт ${f.track} ${f.a} ${f.b}`,
    })
  }
  for (const code of actors(r, p.m, true))
    items.push({
      group: faction(code) ? 'Альянсы' : 'Страны',
      title: short(r.name(code, p.s)),
      sub: code,
      sel: { kind: 'country', code },
      words: r.name(code, p.s),
    })
  for (const id of r.cities) {
    const pr = r.prov[id],
      tag = r.codes[p.s.controller[id]],
      where = r.state(pr[3])
    items.push({
      group: 'Города',
      title: r.city(id),
      sub: `${where} · #${id}`,
      sel: { kind: 'province', id },
      icon: MapPin,
      words: tag,
    })
  }
  const byState = new Map<number, number>()
  for (const [id, , , state] of r.atlas.provinces)
    if (state && !byState.has(state)) byState.set(state, r.stateCities[state]?.[0] || id)
  for (const [state, id] of byState) {
    items.push({
      group: 'Регионы',
      title: r.state(state),
      sub: `Регион ${state}`,
      sel: { kind: 'province', id },
      icon: Landmark,
      words: '',
    })
  }
  for (const k of [...r.series.fields, ...r.losses.keys]) {
    const m = metric(k)
    items.push({
      title: m.name,
      sub: m.group,
      group: 'Графики',
      field: k,
      words: k,
      icon: ChartNoAxesCombined,
    })
  }
  return items
}
function Finder({ p }: { p: Player }) {
  const r = p.repo,
    [q, search] = useState(''),
    [focus, point] = useState(0),
    list = useRef<HTMLDivElement>(null),
    needle = norm(q.trim())
  const raw = useMemo(() => candidates(p), [p, p.s])
  const all = useMemo(() => {
    const results = raw.filter(
      (item) => !needle || matches([item.title, item.sub, item.words].join(' '), needle),
    )
    const id = Number(needle.replace(/^#/, '').trim()),
      pr = r.prov[id]
    if (needle) {
      const score = (it: Result) =>
        norm(it.title) === needle || norm(it.sub) === needle
          ? 4
          : norm(it.title).startsWith(needle)
            ? 3
            : matches(it.title, needle)
              ? 2
              : 1
      results.sort((a, b) => score(b) - score(a))
    }
    if (id && pr)
      results.unshift({
        group: 'Провинции',
        title: r.city(id),
        sub: `Провинция #${id}`,
        sel: { kind: 'province', id },
        words: '',
        icon: Crosshair,
      })
    return results.slice(0, 150)
  }, [r, raw, needle])
  function go(v: Result) {
    if (v.sel) p.select(v.sel, true)
    else if (v.field) {
      const codes = p.codes()
      p.plot(v.field, { kind: 'world', codes: codes.length ? codes : p.compare })
    }
  }
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [focus, q])
  return (
    <>
      <div
        className="d-filter"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && all[focus]) go(all[focus])
          if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault()
            point(all.length ? (focus + (e.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length : 0)
          }
        }}
      >
        <Field
          q={q}
          set={(v) => {
            search(v)
            point(0)
          }}
          auto
          hint="Страна, тег, фронт, город, #провинция или показатель"
        />
      </div>
      <div ref={list} role="listbox" className="d-finder">
        {all.map(({ group, title, sub, sel, icon: Icon }, i) => (
          <div key={i}>
            {all[i - 1]?.group !== group && <div className="eyebrow">{group}</div>}
            <button aria-selected={i === focus} role="option" onClick={() => go(all[i])} className="row">
              {Icon && <Icon size={17} />}
              {sel?.kind === 'country' ? <Actor p={p} code={sel.code} /> : <span>{title}</span>}
              <small className="ellipsis">{sub}</small>
              <ChevronRight size={14} />
            </button>
          </div>
        ))}
        {!all.length && <p className="empty-result">Нет совпадений на эту дату</p>}
      </div>
      <footer className="row">
        <kbd>
          <ArrowUp size={12} />
        </kbd>
        <kbd>
          <ArrowDown size={12} />
        </kbd>{' '}
        Выбрать <kbd>Enter</kbd> Открыть <kbd>Esc</kbd> Закрыть
      </footer>
    </>
  )
}
export const landLabels: Record<string, string> = {
  both: 'Общая суша и континент',
  landmass: 'Общая суша',
  continent: 'Один континент',
}
function Settings({ p }: { p: Player }) {
  const r = p.repo,
    c = r.c,
    [km, set] = useState(String(r.radius)),
    a = [...p.s.garrisons.values()].reduce((n, g) => n + g.n.divisions, 0)
  function update(n: number) {
    set(String(n))
    p.radius(n)
  }
  return (
    <div className="d-body settings">
      <div className="row between">
        <div className="eyebrow">Стиль карты</div>
        <Theme p={p} />
      </div>
      <Layers p={p} />
      <div className="d-line row between">
        <h3 className="row">
          <ShieldHalf size={18} />
          Привязка дивизий
        </h3>
        <button className="icon-link" onClick={() => update(1000)}>
          Сбросить
        </button>
      </div>
      <p className="subtext">
        Расстояние до ближайшей точки допустимого фронта. Более далёкие части попадут в гарнизоны районов.
        Авиакрылья привязаны по базе без ограничения дальности.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          update(+km)
        }}
      >
        <input
          type="range"
          aria-label="Радиус привязки"
          min={1}
          max={Math.max(3000, Math.min(50000, +km || 0))}
          step="1"
          value={km}
          onChange={(e) => set(e.target.value)}
        />
        <input
          type="number"
          aria-label="Предел в игровых километрах"
          min={1}
          max={50000}
          required
          value={km}
          onChange={(e) => set(e.target.value)}
        />{' '}
        км{' '}
        <button disabled={r.radius === +km} className="action">
          Применить
        </button>
      </form>
      <div className="radius-value">
        <b>{fmt(r.radius)} км</b>
        <span>
          Вне фронтов <b>{fmt(a)}</b> див.
        </span>
        <span>{fmt(p.s.garrisons.size)} групп</span>
      </div>
      <h3 className="d-line">Правила записи</h3>
      <dl>
        <dt>Суша</dt>
        <dd>{landLabels[c.land]}</dd>
        <dt>Масштаб карты</dt>
        <dd>{fmt(c.scale, 4)} км/пиксель</dd>
        <dt>Площадь котла до</dt>
        <dd>{fmt(c.pocketArea)} км²</dd>
        <dt>До крупной линии</dt>
        <dd>{fmt(c.pocketDistance)} км</dd>
      </dl>
      <p className="subtext">
        Пороги для котлов, полостей и разрывов задаются при импорте. Они влияют на геометрию, события и
        историю фронтов. Вехи численности рассчитаны при 1 000 км.
      </p>
      <button className="action quiet" onClick={() => p.popup('library')}>
        <LibraryBig size={15} />
        Библиотека и игровые файлы
      </button>
    </div>
  )
}
const hotkeys = [
  ['Пробел', 'Пуск или пауза'],
  ['← →', 'Предыдущий и следующий сейв'],
  ['Home End', 'Первый и последний сейв'],
  ['[ ]', 'Скорость'],
  ['1 2 3 4', 'Карта, графики, события и досье'],
  ['/', 'Поиск'],
  ['G', 'Все сейвы и загрузка'],
  ['B', 'Закладки'],
  ['I', 'Боковая панель'],
  ['T', 'Стиль карты'],
  ['F', 'Скрыть интерфейс'],
  ['H 0', 'Европа и весь мир'],
  ['− +', 'Масштаб карты'],
  ['Esc', 'Назад или закрыть'],
  ['?', 'Справка'],
]
function Help({ p }: { p: Player }) {
  const [show, tab] = useState(0)
  return (
    <div className="d-body">
      <div className="switcher">
        {['Управление', 'Реплей', 'Фронты', 'Данные'].map((s, i) => (
          <button key={i} onClick={() => tab(i)} aria-pressed={show === i}>
            {s}
          </button>
        ))}
      </div>
      {show === 0 ? (
        <div className="d-help">
          {hotkeys.map(([combo, title]) => (
            <div className="row between" key={combo}>
              <span>{title}</span>
              <div className="row">
                {combo.split(' ').map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="d-text">
          {show === 1 ? (
            <>
              <h3>Одна шкала времени</h3>
              <p>
                Щелчок по шкале или графику открывает ближайший сейв. Ведите мышь с зажатой кнопкой, чтобы
                видеть движение между точками. Удерживайте Shift на шкале для перемотки строго по сейвам.
                Колесо меняет масштаб времени, Shift с колесом сдвигает видимый интервал.
              </p>
              <h3>Между снимками</h3>
              <p>
                Знак ≈ обозначает реконструкцию. Числа меняются пропорционально игровому времени, карта
                показывает возможное продвижение, а сводные обозначения и очертания переходят между снимками.
                Траектории внутри интервала неизвестны. В досье и по кнопке загрузки доступен ближайший
                настоящий сейв.
              </p>
              <h3>Карта и графики</h3>
              <p>
                Перемещайте карту мышью и приближайте колесом. Нажмите на фронт, его цифры, значок войск или
                провинцию. В сводке фронта видны потери людей, техники и авиации за семь суток. Под ними рядом
                показаны накопленные потери. Щёлкните по заголовку нужного графика, чтобы развернуть его.
              </p>
              <p>
                В левом нижнем углу карты и в обзоре досье откройте «Графики» с числом выбранных показателей.
                Можно оставить один график или собрать несколько. Потяните панель на карте за верхний или
                правый край. Двойной щелчок по краю вернёт исходный размер.
              </p>
              <p>
                Общая стоимость снаряжения включает склады, дивизии и технику, уже выданную в очередь
                развёртывания. Для авиации складываются самолёты на складах и в крыльях.
              </p>
              <p>
                Нажмите «180 дн.», чтобы выбрать свой период или перейти к абсолютному масштабу от начала
                партии. Графики слева и справа запоминают период отдельно. Shift и щелчок по графику задают
                точку А для сравнения.
              </p>
            </>
          ) : show === 2 ? (
            <>
              <h3>Линия соприкосновения</h3>
              <p>
                Проверяем, какие страны контролируют провинции по обе стороны границы и ведут ли они войну
                друг с другом. Участников группируем по альянсам. Между одними сторонами может быть несколько
                фронтов. Номер сохраняется по перекрытию и близости линии.
              </p>
              <h3>Котлы и побережье</h3>
              <p>
                Площадь замкнутого контура, соседство моря и нейтралов, доступность и расстояние до крупной
                линии влияют на объединение. Порог площади в партии составляет {fmt(p.repo.c.pocketArea)} км²,
                расстояния — {fmt(p.repo.c.pocketDistance)} км. Разверните «Участки линии» в сводке для
                проверки решения.
              </p>
              <h3>Подписи на карте</h3>
              <p>
                В «Настроить слои» выберите «Настроить подписи». Главное число и вторая строка общие для обоих
                стилей. «Силы сторон» скрывают подписи фронтов. «Дивизии» включают значки в провинциях от 6×.
                Чтобы увидеть точные числа или узнать исход события, наведите курсор на подпись.
              </p>
              <h3>Дивизии и авиакрылья</h3>
              <p>
                Дивизию учитываем один раз на ближайшем допустимом фронте своей стороны в радиусе{' '}
                {fmt(p.repo.radius)} км. Удалённые силы считаем по районам. Авиацию относим по базе к
                ближайшему фронту без ограничения по суше или дальности. Близость к фронту сама по себе не
                означает участие в сражении.
              </p>
              <button className="action" onClick={() => p.popup('settings')}>
                Настройки привязки
              </button>
            </>
          ) : (
            <>
              <h3>Что означает число</h3>
              <p>
                Тире означает отсутствие данных. Состав альянса берётся на дату сейва. При сравнении страны и
                её альянса одни и те же войска попадут в оба ряда. Единичные дивизии, производства и сражения
                можно проверить в досье.
              </p>
              <h3>Мощность и производство</h3>
              <p>
                IC в сутки берётся из скоростей производственных линий. Суммарная оценка IC применяет скорость
                предыдущего сохранения до следующего снимка. Выпущенные изделия считаются по отдельным игровым
                счётчикам. Промежуточные изменения и кратковременные потери могут отсутствовать в записи.
              </p>
              <h3>Проверка и обмен</h3>
              <p>
                В библиотеке открыт сохранённый профиль игры и модов. Для сверки скачайте исходный .hoi4,
                откройте в той же версии игры с теми же модами. Кнопка ссылки сохраняет вид карты и ближайший
                сейв. Ссылка работает при доступе к этой локальной библиотеке.
              </p>
              <button className="action" onClick={() => p.popup('library')}>
                Открыть профили
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
export function Dialogs() {
  const p = usePlayer(),
    close = () => p.popup(''),
    id = p.modal
  const views: Record<string, [string, LucideIcon, ReactNode]> = {
    search: ['Быстрый поиск', Search, <Finder p={p} />],
    calendar: ['Сохранения', CalendarDays, <FramePicker p={p} close={close} />],
    bookmark: ['Закладки', Bookmark, <Notes p={p} />],
    camps: ['Альянсы', FlagTriangleRight, <CampSettings p={p} />],
    settings: ['Параметры плеера', Settings2, <Settings p={p} />],
    help: ['Справка', CircleHelp, <Help p={p} />],
  }
  if (!views[id]) return null
  const [title, icon, body] = views[id]
  return (
    <div
      className="cover"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <Dialog title={title} style={'d-' + id} close={close} icon={icon}>
        {body}
      </Dialog>
    </div>
  )
}
