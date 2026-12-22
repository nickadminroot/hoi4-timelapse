import { msg } from './i18n'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ButtonHTMLAttributes, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ChevronDown, Search, Shield, X } from 'lucide-react'
import { actors, usePlayer } from './player'
import { faction, matches } from './data'
import { color } from './style'
import { signs, type Sign } from './symbols'
import type { Player } from './player'
export const vars = (props: Record<string, string | number | undefined>) => props as CSSProperties
export function Button({
  tip,
  icon: Icon,
  size = 17,
  lit,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tip: string
  icon?: LucideIcon
  size?: number
  lit?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={tip}
      title={tip}
      className={`ctrl ${children ? 'with' : ''} ${className} ${lit ? 'lit' : ''}`}
      {...rest}
    >
      {Icon && <Icon size={size} />}
      {children}
    </button>
  )
}
export function Unit({ type, size = 18 }: { type: Sign; size?: number }) {
  return (
    <svg viewBox="0 0 24 20" width={size} height={(size * 20) / 24} fill="currentColor" aria-hidden="true">
      <path d={signs[type]} fillRule="evenodd" />
    </svg>
  )
}
export function Flag({ code, p, dim = 21 }: { p: Player; code: string; dim?: number }) {
  const src = p.repo.flag(code, p.s),
    col = color(p.repo, code, p.s)
  return src ? (
    <img src={src} width={dim} className="flag" alt="" />
  ) : (
    <span className="emblem" style={{ width: dim, color: col }}>
      {faction(code) ? <Shield fill={col + '31'} size={dim * 0.88} /> : <i className="dot" />}
    </span>
  )
}
export const short = (s: string) =>
  s
    .replace(msg.greaterEastAsianCoProsperitySphere, msg.coProsperitySphere)
    .replace(msg.chineseUnitedFront, msg.chineseFront)
    .replace(msg.unionOfSovietSocialistRepublics, msg.ussr)
    .replace(msg.unitedKingdom, msg.britain)
export function Actor({
  p,
  code,
  compact = true,
  dim = 21,
  plain = false,
}: {
  p: Player
  code: string
  compact?: boolean
  dim?: number
  plain?: boolean
}) {
  const name = p.repo.name(code, p.s)
  return (
    <span className="actor" title={`${name} · ${code}`}>
      {!plain && <Flag p={p} code={code} dim={dim} />}
      <span>{compact ? short(name) : name}</span>
    </span>
  )
}
export function usePopup() {
  const [panel, set] = useState(''),
    ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!panel) return
    const close = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) set('')
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        set('')
      }
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', esc, true)
    }
  }, [panel])
  return { ref, panel, toggle: (v: string) => set(panel === v ? '' : v), close: () => set('') }
}
export function Field({
  q,
  set,
  hint = msg.search,
  auto = false,
}: {
  q: string
  set: (s: string) => void
  hint?: string
  auto?: boolean
}) {
  return (
    <div className="findline">
      <Search size={16} />
      <input
        autoFocus={auto}
        type="text"
        aria-label={hint}
        placeholder={hint}
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      {!!q && <Button size={14} icon={X} tip={msg.clearSearch} onClick={() => set('')} />}
    </div>
  )
}
export function ActorList({
  onSelect,
  skip = [],
  all = false,
  children,
  focus = true,
}: {
  onSelect: (k: string) => void
  skip?: string[]
  all?: boolean
  children?: ReactNode
  focus?: boolean
}) {
  const p = usePlayer(),
    [q, set] = useState('')
  const keys = actors(p.repo, p.m, !all).filter(
    (k) => !skip.includes(k) && matches(k + ' ' + p.repo.name(k, p.s), q),
  )
  return (
    <div className="actorlist">
      <Field q={q} set={set} hint={msg.countryFactionOrTag} auto={focus} />
      <div className="actoritems">
        {!q && children}
        {keys.map((k) => (
          <button key={k} onClick={() => onSelect(k)}>
            <Actor code={k} p={p} />
            <small>{k}</small>
          </button>
        ))}
        {!keys.length && <p className="muted">{msg.noMatches}</p>}
      </div>
    </div>
  )
}
export function SelectActor({
  code = '',
  onSelect,
  label = msg.selectCountry,
  all = false,
  skip,
  children,
}: {
  code?: string
  onSelect: (k: string) => void
  label?: string
  all?: boolean
  skip?: string[]
  children?: ReactNode
}) {
  const p = usePlayer(),
    a = usePopup()
  return (
    <div className="select-actor" ref={a.ref}>
      <Button tip={label} aria-expanded={!!a.panel} className="box" onClick={() => a.toggle('list')}>
        {code ? <Actor code={code} p={p} /> : label}
        <ChevronDown size={14} />
      </Button>
      {a.panel && (
        <div className="flyout">
          <ActorList
            skip={skip}
            all={all}
            onSelect={(k) => {
              a.close()
              onSelect(k)
            }}
          >
            {children}
          </ActorList>
        </div>
      )}
    </div>
  )
}
