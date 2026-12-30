import { msg } from './i18n'
import { dateLabel, fmt, type Occurrence } from './data'
import type { Player } from './player'
import { battleDate, overrunTotals, forces, lastFrame, navalLosses, results, type Episode } from './episodes'
import { short } from './common'

const states: Record<string, string> = {
  inside: msg.internal,
  lost: msg.destroyed,
  out: msg.escaped,
  unknown: msg.unknown,
}
function record(ep: Episode, n: number) {
  if (ep.type === 'naval')
    return [forces(ep.samples[n].count), msg.hours(ep.samples[n].duration), navalLosses(ep.samples[n].lost)]
  const s = ep.samples[n]
  return [msg.divisionCount(s.count), fmt(s.people), s.lost ? `≈${s.lost}` : '0']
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
  if (ep.type === 'overrun' || ep.type === 'loss') {
    const { direct, area } = overrunTotals(ep)
    const when = (hours: number) => {
      const stamp = battleDate(hours)
      return `${dateLabel(stamp, 'numbers')} · ${stamp.slice(11)}`
    }
    const rows = (units: typeof ep.roster, label: string) =>
      units.length > 0 && (
        <details>
          <summary>
            {label} · {units.length}
          </summary>
          {units.map((u) => (
            <button
              key={u.id}
              className="episode-unit"
              title={msg.goToSaveNumber(u.first)}
              onClick={() => jump(u.first, u.province)}
            >
              <span>
                {u.tag} · №{u.id}
                {u.tank ? ` · ${msg.overrunTank}` : ''}
              </span>
              <b>
                {date(u.first)} · {fmt(u.people)}
              </b>
            </button>
          ))}
        </details>
      )
    return (
      <section className="episode-history">
        <div>
          {e.members?.map(tag).join(', ')}
          {msg.enemyName(tag(e.b))}
        </div>
        <div className="episode-result">
          <b>{when(ep.hours)}</b> · {direct}
        </div>
        {ep.type === 'overrun' && (
          <div>
            {msg.battlePeople} · {fmt(ep.samples[0].people)}
          </div>
        )}
        {!!ep.inPocket && <div>{msg.overrunOverlap(ep.inPocket)}</div>}
        {rows(ep.roster, ep.type === 'loss' ? msg.battleIds : msg.overrun)}
        <p>{ep.type === 'loss' ? msg.battleLossNote : msg.overrunNote}</p>
        {area && (
          <>
            <div className="episode-result">
              <b>{area}</b>
            </div>
            {rows(ep.nearby, msg.overrunNearby)}
            <p>{msg.overrunNearbyNote}</p>
          </>
        )}
        {ep.battles?.length && (
          <details open={ep.type === 'loss'}>
            <summary>
              {msg.battleReports} · {ep.battles.length}
            </summary>
            {ep.battles.map((b) => {
              const own = b.tags.join(' + '),
                other = b.enemy.join(' + ')
              return (
                <div key={`${b.hours}-${b.ids[0]}`} className="combat-report">
                  <b>
                    {when(b.hours)} · {r.city(b.province)}
                  </b>
                  <div>{msg.saveNumber(b.frame)}</div>
                  <div>{b.attacker ? `${own} → ${other}` : `${other} → ${own}`}</div>
                  <div>
                    {msg.battlePeople} · {own} {fmt(b.people)} / {other} {fmt(b.opposing)}
                  </div>
                  <div>{msg.battleMatch(fmt(b.before), b.group, b.stockMatch)}</div>
                  <div>
                    {msg.battleIds} · {b.ids.map((id) => `№${id}`).join(', ')}
                  </div>
                </div>
              )
            })}
          </details>
        )}
      </section>
    )
  }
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
    : [msg.divisionCount(ep.roster.length), String(ep.out), `${ep.lost ? '≈' : ''}${ep.lost}`]
  const headers = resolved
    ? sea
      ? [msg.start, msg.totalInBattle, msg.sunk]
      : [msg.totalInPocket, msg.episodeHistoryEscaped, msg.episodeHistoryDestroyed]
    : sea
      ? [msg.participated, msg.inBattle, msg.sunk]
      : [msg.encircled, msg.episodeHistoryTroops, msg.episodeHistoryDestroyed]
  const members = sea
    ? ep.parties.map((t) => t.map(tag).join(', ')).join(' × ')
    : e.members?.map(tag).join(', ')
  return (
    <section className="episode-history">
      <div>
        {members}
        {sea ? msg.battleId(ep.number) : msg.enemyName(tag(e.b))}
      </div>
      <div className="episode-ends">
        <button
          aria-pressed={current === e.frame}
          onClick={() => goto(e.frame)}
          title={msg.firstAvailableSnapshot}
        >
          <span>{remaining ? msg.start : msg.firstLoss}</span>
          <b>{date(e.frame)}</b>
        </button>
        <button
          aria-pressed={current === end}
          onClick={() => goto(end)}
          title={ep.end ? msg.goToOutcome : msg.lastAvailableSnapshot}
        >
          <span>{ep.end ? msg.episodeHistoryOutcome : msg.latestSnapshot}</span>
          <b>{date(end)}</b>
        </button>
      </div>
      {remaining && (
        <>
          <div className="episode-bar" aria-label={msg.observationsBySave}>
            {ep.samples.map((s, i) => {
              const [n, v, l] = record(ep, i)
              return (
                <button
                  key={s.frame}
                  aria-label={msg.snapshotLosses(date(s.frame), n, v, l)}
                  aria-pressed={current === s.frame}
                  title={msg.snapshotLosses(date(s.frame), n, v, l)}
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
        {resolved ? msg.episodeHistoryOutcome : msg.snapshot} · {date(current)} · №{current}
      </div>
      {resolved && (
        <div className="episode-result">
          <b>{results[ep.reason]}</b>
          {!sea && ep.unknown > 0 ? msg.fateUnknownForDiv(ep.unknown) : ''}
        </div>
      )}
      {sea ? (
        <>
          {remaining && (
            <details>
              <summary>
                {msg.allBattleParticipants}
                {forces(ep.samples.at(-1)!.count)}
              </summary>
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
              <summary>
                {msg.shipsSunk}
                {ep.sunk.length}
              </summary>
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
            {remaining ? msg.navalForcesHint : msg.noSaveCapturedTheBattleIn}{' '}
            {msg.lossesFromTheSinkingLogExcluding}
          </p>
        </>
      ) : (
        <>
          <details>
            <summary>
              {msg.fateOfDivisions}
              {ep.roster.length}
            </summary>
            {ep.roster.map((u) => (
              <button
                key={u.id}
                className="episode-unit"
                title={msg.saveInterval(u.first, u.until ?? end)}
                onClick={() => goto(u.until ?? u.first)}
              >
                <span>
                  {u.tag} · №{u.id}
                </span>
                <b>{states[u.status]}</b>
              </button>
            ))}
          </details>
          <p>{msg.isolationHint}</p>
        </>
      )}
    </section>
  )
}
