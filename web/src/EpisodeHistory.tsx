import { dateLabel, fmt, type Occurrence } from './data'
import type { Player } from './player'
import { forces, lastFrame, navalLosses, results, type Episode } from './episodes'
import { short } from './common'

const states: Record<string, string> = {
  inside: 'Внутри',
  lost: 'Уничтожена ≈',
  out: 'Вышла',
  unknown: 'Неизвестно',
}
function record(ep: Episode, n: number) {
  if (ep.type === 'naval')
    return [forces(ep.samples[n].count), `${ep.samples[n].duration} ч`, navalLosses(ep.samples[n].lost)]
  const s = ep.samples[n]
  return [`${s.count} див.`, fmt(s.people), s.lost ? `≈${s.lost}` : '0']
}
export function EpisodeHistory({
  e,
  p,
  jump,
}: {
  e: Occurrence
  p: Player
  jump: (frame: number, province: number) => void
}) {
  const ep = e.episode!,
    end = lastFrame(e),
    last = ep.samples.at(-1)?.province ?? e.province!,
    sea = ep.type === 'naval',
    r = p.repo,
    date = (i: number) => dateLabel(r.meta.frames[i - 1].date, 'numbers'),
    tag = (t: string) => short(r.name(t)),
    current = p.i + 1
  const goto = (frame: number) => jump(frame, ep.samples.find((s) => s.frame === frame)?.province ?? last)
  const remaining = ep.samples.length > 0
  const now = ep.samples.findIndex((s) => s.frame === current)
  const resolved = current === ep.end
  const totals = sea
    ? [
        ep.samples.length ? forces(ep.samples[0].count) : '—',
        ep.samples.length ? forces(ep.samples.at(-1)!.count) : '—',
        navalLosses(ep.lost),
      ]
    : [`${ep.roster.length} див.`, String(ep.out), `${ep.lost ? '≈' : ''}${ep.lost}`]
  const headers = resolved
    ? sea
      ? ['Начало', 'Всего в бою', 'Потоплено']
      : ['Всего в котле', 'Вышло', 'Уничтожено']
    : sea
      ? ['Участвовало', 'В бою', 'Потоплено']
      : ['В кольце', 'Человек', 'Уничтожено']
  const members = sea
    ? ep.parties.map((t) => t.map(tag).join(', ')).join(' × ')
    : e.members?.map(tag).join(', ')
  return (
    <section className="episode-history">
      <div>
        {members}
        {sea ? ` · Бой №${ep.number}` : ` · Противник — ${tag(e.b)}`}
      </div>
      <div className="episode-ends">
        <button
          aria-pressed={current === e.frame}
          onClick={() => goto(e.frame)}
          title="Первый доступный снимок"
        >
          <span>{remaining ? 'Начало' : 'Первая потеря'}</span>
          <b>{date(e.frame)}</b>
        </button>
        <button
          aria-pressed={current === end}
          onClick={() => goto(end)}
          title={ep.end ? 'Перейти к исходу' : 'Последний доступный снимок'}
        >
          <span>{ep.end ? 'Итог' : 'Последний снимок'}</span>
          <b>{date(end)}</b>
        </button>
      </div>
      {remaining && (
        <>
          <div className="episode-bar" aria-label="Наблюдения по сейвам">
            {ep.samples.map((s, i) => {
              const [n, v, l] = record(ep, i)
              return (
                <button
                  key={s.frame}
                  aria-label={`${date(s.frame)} · ${n} · ${v} · потери ${l}`}
                  aria-pressed={current === s.frame}
                  title={`${date(s.frame)} · ${n} · ${v} · потери ${l}`}
                  onClick={() => goto(s.frame)}
                />
              )
            })}
          </div>
        </>
      )}
      {(resolved || now >= 0) && (
        <div className="episode-counts">
          {headers.map((t, i) => (
            <span key={t}>
              {t}
              <b>{(resolved ? totals : record(ep, now))[i]}</b>
            </span>
          ))}
        </div>
      )}
      <div>
        {resolved ? 'Итог' : 'Снимок'} · {date(current)} · №{current}
      </div>
      {resolved && (
        <div className="episode-result">
          <b>{results[ep.reason]}</b>
          {!sea && ep.unknown > 0 ? ` · Судьба неясна у ${ep.unknown} див.` : ''}
        </div>
      )}
      {sea ? (
        <>
          {remaining && (
            <details>
              <summary>Участники за весь бой · {forces(ep.samples.at(-1)!.count)}</summary>
              {ep.classes.map((group, i) => (
                <div key={i}>
                  <b>{ep.parties[i].map(tag).join(', ')}</b>
                  {Object.entries(group).map(([k, v]) => (
                    <div className="row between" key={k}>
                      <span>{r.term(k)}</span>
                      <b>{v}</b>
                    </div>
                  ))}
                </div>
              ))}
            </details>
          )}
          {ep.sunk.length > 0 && (
            <details>
              <summary>Потопленные корабли · {ep.sunk.length}</summary>
              {ep.sunk.map((s, i) => (
                <button className="episode-unit" key={i} onClick={() => goto(s.frame)} title={date(s.frame)}>
                  <span>
                    №{s.frame} · {s.tag}
                  </span>
                  <b>{s.name || r.term(s.kind)}</b>
                </button>
              ))}
            </details>
          )}
          <p>
            {remaining
              ? 'Силы по первому снимку, затем все замеченные участники с учётом подкреплений. Прочерк означает, что корабли стороны ещё не зафиксированы.'
              : 'Активный бой не попал в сейвы. Начальные силы неизвестны.'}{' '}
            Потери по журналу потоплений, без конвоев.
          </p>
        </>
      ) : (
        <>
          <details>
            <summary>Судьба дивизий · {ep.roster.length}</summary>
            {ep.roster.map((u) => (
              <button
                key={u.id}
                className="episode-unit"
                title={`Сейв №${u.first} → №${u.until ?? end}`}
                onClick={() => goto(u.until ?? u.first)}
              >
                <span>
                  {u.tag} · №{u.id}
                </span>
                <b>{states[u.status]}</b>
              </button>
            ))}
          </details>
          <p>
            Изоляция по суше. Снабжение морем возможно. ≈ — дивизия исчезла из армии в окружении. Роспуск и
            уничтожение не всегда различимы.
          </p>
        </>
      )}
    </section>
  )
}
