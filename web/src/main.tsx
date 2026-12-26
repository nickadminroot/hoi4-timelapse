import { msg, language } from './i18n'
import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState } from 'react'
import {
  BookMarked,
  ChevronDown,
  ChartNoAxesCombined,
  CircleHelp,
  LibraryBig,
  FlagTriangleRight,
  ListTree,
  Map as MapIcon,
  Search,
  Settings2,
  Share2,
  X,
} from 'lucide-react'
import { getLibrary, playable, Replay, saveParams, urlParams, type Campaign } from './data'
import { Player, PlayerContext, usePlayer, speeds, type Page } from './player'
import { Button } from './common'
import { World } from './World'
import { Board } from './Board'
import { Timeline } from './Timeline'
import './base.css'
import './world.css'

document.documentElement.lang = language
document.title = msg.title

const Analysis = lazy(() => import('./Analysis').then((m) => ({ default: m.Analysis })))
const Reports = lazy(() => import('./Reports').then((m) => ({ default: m.Reports })))
const Journal = lazy(() => import('./Journal').then((m) => ({ default: m.Journal })))
const Library = lazy(() => import('./Library').then((m) => ({ default: m.Library })))
const Dialogs = lazy(() => import('./Dialogs').then((m) => ({ default: m.Dialogs })))
function Pending() {
  return <div role="status" className="loadingline" aria-label={msg.openingSection} />
}
const links = [
  ['map', msg.map, MapIcon],
  ['analysis', msg.dialogsCharts, ChartNoAxesCombined],
  ['events', msg.mainEvents, ListTree],
  ['reports', msg.dossier, BookMarked],
] as const
function switchPage(p: Player, k: Page) {
  if (k === p.page) {
    if (k === 'map') p.boardTo('detail')
    return
  }
  if (k === 'reports') p.report(p.sel.kind === 'country' ? 'overview' : 'units')
  else p.open(k)
}
function Top() {
  const p = usePlayer(),
    c = p.repo.c
  return (
    <header className="top">
      <div className="brand">
        <img src="/mark.svg" alt="" />
        <span>{msg.chronos}</span>
      </div>
      <div className="campaign">
        <Button className="current" tip={msg.libraryAndImport} onClick={() => p.popup('library')}>
          <LibraryBig size={16} />
          <span>{c.title}</span>
          <ChevronDown size={14} />
        </Button>
      </div>
      <nav>
        {links.map(([key, text, Icon], i) => (
          <button
            aria-label={text}
            title={`${text} (${i + 1})`}
            aria-current={p.page === key ? 'page' : undefined}
            key={key}
            onClick={() => switchPage(p, key)}
          >
            <Icon size={17} />
            <span>{text}</span>
          </button>
        ))}
      </nav>
      <div className="head-actions">
        <Button className="topsearch" tip={msg.findACountryCityOrFront} onClick={() => p.popup('search')}>
          <Search size={17} />
          <span>{msg.search}</span>
          <kbd>/</kbd>
        </Button>
        <Button tip={msg.copyLinkToThisSave} className="share" icon={Share2} onClick={() => p.share()} />
        <Button
          tip={msg.controlsAndHelp}
          className="help"
          icon={CircleHelp}
          onClick={() => p.popup('help')}
        />
        <Button
          icon={FlagTriangleRight}
          tip={msg.factionsAndCamps}
          className="camp-mode"
          lit={!!p.repo.plan}
          onClick={() => p.popup('camps')}
        >
          <span>{p.repo.plan?.groups ? msg.multipleCamps : p.repo.plan ? msg.twoCamps : msg.factions}</span>
        </Button>
        <Button tip={msg.playerSettings} icon={Settings2} onClick={() => p.popup('settings')} />
      </div>
    </header>
  )
}
function keys(p: Player) {
  function onKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
    const key = e.code
    if (key === 'Escape') {
      if (p.modal) p.popup('')
      else if (p.immersive) {
        p.immersive = false
        p.emit()
      } else if (p.page !== 'map') p.open('map')
      else if (p.path) {
        p.path = undefined
        p.follow = false
        p.emit()
      } else if (p.board !== 'detail') p.boardTo('detail')
      else {
        p.panel = false
        p.emit()
      }
      return
    }
    if (
      p.modal ||
      (e.target instanceof HTMLElement && e.target.closest('input,select,textarea,[contenteditable=true]'))
    )
      return
    if (e.shiftKey && key !== 'Slash') return
    if (key === 'Space') p.toggle()
    else if (key === 'ArrowRight' || key === 'ArrowLeft') p.step(key === 'ArrowRight' ? 1 : -1)
    else if (key === 'Home' || key === 'End') p.jump(key === 'Home' ? 1 : p.repo.c.count)
    else if (key === 'KeyB') p.popup('bookmark')
    else if (key === 'KeyG') p.popup('calendar')
    else if (key === 'Slash') p.popup(e.shiftKey ? 'help' : 'search')
    else if (key === 'KeyF') {
      p.immersive = !p.immersive
      p.page = 'map'
      p.emit()
    } else if (key === 'KeyI') {
      p.panel = !p.panel
      p.page = 'map'
      p.immersive = false
      p.emit()
    } else if (key === 'KeyT') p.theme(p.options.theme === 'paper' ? 'neon' : 'paper')
    else if (key === 'BracketLeft' || key === 'BracketRight') {
      const i = speeds.indexOf(p.speed) + (key === 'BracketLeft' ? -1 : 1)
      if (speeds[i]) p.speedTo(speeds[i])
    } else if (key.match(/^Digit[1234]$/)) switchPage(p, links[Number(key.at(-1)) - 1][0])
    else if (key === 'KeyH' || key === 'Digit0' || key === 'Equal' || key === 'Minus') {
      p.follow = false
      p.fly?.({ kind: key === 'KeyH' ? 'home' : key === 'Digit0' ? 'world' : key === 'Equal' ? 'in' : 'out' })
    } else return
    e.preventDefault()
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
function Studio({ choose, leave }: { choose: (c: Campaign) => void; leave: () => void }) {
  const p = usePlayer(),
    map = p.page === 'map',
    journal = p.page === 'events',
    detail = map && p.panel && !p.immersive
  const [mapFoot, setMapFoot] = useState<HTMLDivElement | null>(null)
  useEffect(() => keys(p), [p])
  useEffect(() => {
    const stay = () => {
      if (document.hidden) p.pause()
    }
    document.addEventListener('visibilitychange', stay)
    return () => document.removeEventListener('visibilitychange', stay)
  }, [p])
  return (
    <div
      className={`studio ${p.immersive ? 'movie' : ''} page-${p.page} ${detail ? 'showboard' : ''} ${p.split ? 'pair' : ''}`}
    >
      {!p.immersive && <Top />}
      <main className="stage">
        <World mapFoot={setMapFoot} />
        {detail && <Board />}
        <Suspense fallback={<Pending />}>
          {journal && (
            <div className="journal">
              <Journal />
            </div>
          )}
          {/* Keep the same series and comparison save when switching between map and analysis. */}
          <Analysis key={p.plotId} mapFoot={mapFoot} />
          {p.page === 'reports' && <Reports />}
        </Suspense>
      </main>
      {!p.immersive && <Timeline />}
      {p.note && (
        <div role="status" className="toast">
          {p.note}
        </div>
      )}
      {p.error && (
        <div role="alert" className="toast oops">
          {p.error}
          <Button tip={msg.retry} onClick={() => p.seek(p.requested ?? p.m.clock)}>
            {msg.retry}
          </Button>
          <Button tip={msg.mainClose} icon={X} onClick={() => p.seek(p.m.clock)} />
        </div>
      )}
      {p.waiting && <div className="loadingline" />}
      <Suspense fallback={<Pending />}>
        {p.modal &&
          (p.modal === 'library' ? (
            <div
              className="cover"
              onClick={(e) => {
                if (e.target === e.currentTarget) p.popup('')
              }}
            >
              <Library player={p} leave={leave} choose={choose} close={() => p.popup('')} />
            </div>
          ) : (
            <Dialogs key={p.modal} />
          ))}
      </Suspense>
    </div>
  )
}
function App() {
  const [player, set] = useState<Player | null>(null),
    [title, show] = useState(msg.readingLibrary),
    [error, fail] = useState(''),
    [library, browse] = useState(false),
    [version, change] = useState(0)
  function choose(c: Campaign) {
    if (player && player.repo.c.id === c.id && player.repo.c.revision === c.revision) {
      player.popup('')
      return
    }
    location.hash = ''
    saveParams({ id: c.id, frame: c.featured })
    set(null)
    browse(false)
    fail('')
    change((i) => i + 1)
  }
  useEffect(() => {
    if (library) return
    let live = true,
      p: Player | undefined
    const a = new AbortController()
    getLibrary(a.signal)
      .then(async ({ campaigns, job }) => {
        if (!live) return
        const id = urlParams().get('id')
        const c = campaigns.find((c) => c.id === id) ?? campaigns.find((c) => playable(c, job))
        if (!c || !playable(c, job)) {
          browse(true)
          return
        }
        show(c.title + msg.loadingCampaign)
        const mode = id === c.id ? urlParams().get('camps') : null
        const repo = await Replay.load(mode ? { ...c, camps: mode === 'off' ? '' : mode } : c, a.signal, true)
        if (live) {
          const resume = history.state?.resume
          if (!history.state?.draft) history.replaceState(null, '')
          p = new Player(repo)
          void repo.loadSupply(a.signal).then(() => {
            if (live) p?.emit()
          })
          if (resume === 'library' || resume === 'settings') p.popup(resume)
          if (repo.labels.fallback) p.message(msg.savedLanguage)
          set(p)
        }
      })
      .catch((e) => {
        if (live) fail(String(e))
      })
    return () => {
      live = false
      a.abort()
      p?.destroy()
    }
  }, [version, library])
  if (library)
    return (
      <div className="cover">
        <Suspense fallback={<Pending />}>
          <Library choose={choose} />
        </Suspense>
      </div>
    )
  if (player)
    return (
      <PlayerContext.Provider value={player}>
        <Studio
          choose={choose}
          leave={() => {
            set(null)
            browse(true)
          }}
        />
      </PlayerContext.Provider>
    )
  return (
    <div className="splash">
      <div className="brand">
        <img src="/mark.svg" alt="" />
        {msg.chronos}
      </div>
      {error ? (
        <>
          <p>{error}</p>
          <button
            className="action"
            onClick={() => {
              fail('')
              change((v) => v + 1)
            }}
          >
            {msg.retry}
          </button>
          <button className="action" onClick={() => browse(true)}>
            {msg.goToLibrary}
          </button>
        </>
      ) : (
        <>
          <p>{title}</p>
          <div className="loadingline" />
        </>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
