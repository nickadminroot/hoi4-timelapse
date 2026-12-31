import { msg } from './i18n'
import { useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Aperture,
  ChevronDown,
  ChevronsLeft,
  Check,
  Factory,
  Filter,
  Flag,
  Globe2,
  House,
  Locate,
  MapPin,
  Maximize,
  Minimize,
  Minus,
  Mountain,
  Plane,
  Plus,
  RadioTower,
  Route,
  ScrollText,
  Shield,
  Ship,
  SlidersHorizontal,
  Swords,
  Truck,
  Users,
  Waypoints,
  X,
} from 'lucide-react'
import { abbreviated, clamp, dateLabel, faction, fmt, lerp, nearest, urlParams } from './data'
import type { Camera, Front, Lens, Point, Selection, Options } from './data'
import { label as metricName } from './metrics'
import { usePlayer, type Player, type Target } from './player'
import { forces, Layers, toggleLayer } from './MapLayers'
import { showStrength, counterSign, DIVISION_ZOOM } from './frontStats'
import { drawIndustry } from './industry'
import { Ground, hit, worldX } from './renderer'
import { atProvince, frontCenter, Overlay, pathPos, regionName, type Mark } from './overlay'
import { belligerentsOnly, landscapes, lenses, maxima, heatStops, hex, pigment } from './style'
import { stage } from './episodes'
import { loadFonts } from './fonts'
import { Actor, ActorList, Button, Unit, short, usePopup } from './common'

// World coordinates are map pixels, CSS pixels are used for camera controls.
// The backing canvases alone have a device-pixel scale.
function viewport(
  p: Player,
  box: HTMLDivElement,
  canvas: HTMLCanvasElement,
  above: HTMLCanvasElement,
  update: (value: number) => void,
  tooltip: (v?: Mark) => void,
) {
  const r = p.repo,
    { w: W, h: H } = r.raster,
    base = new Ground(canvas, r),
    layer = new Overlay(above, r, () => {
      dirty = true
      paint()
    })
  let w = box.clientWidth || 1,
    h = box.clientHeight || 1,
    alive = true,
    raf = 0,
    zoom = -1,
    hover = -1,
    timer = 0,
    tween = 0
  const home = () => ({
    x: (3045 / 5632) * W,
    y: (510 / 2048) * H,
    scale: Math.max(0.22, Math.min(w / ((900 * W) / 5632), h / ((555 * H) / 2048))),
  })
  const world = () => ({ x: W * 0.52, y: H * 0.49, scale: Math.min(w / W, h / H) })
  function fix(c: Camera) {
    const scale = clamp(c.scale, Math.min(w / W, h / H), 38),
      k = Math.min((h * 0.27) / scale, H / 2)
    return { x: worldX(c.x, W), y: clamp(c.y, k, H - k), scale }
  }
  const q = urlParams(),
    link = ['x', 'y', 'z'].map((v) => Number(q.get(v)))
  // Preserve the wide European framing when it already covers the chosen
  // front. An Asian, African or American opening should start over that front.
  function initialCamera() {
    if (p.camera) return p.camera
    if (link.every(Number.isFinite) && link[2] > 0) return { x: link[0], y: link[1], scale: link[2] }
    const view = home()
    if (p.front) {
      const g = frontCenter(r, p.front)
      const dx = g.x - view.x - W * Math.round((g.x - view.x) / W)
      if (Math.abs(dx) * view.scale > w * 0.33 || Math.abs(g.y - view.y) * view.scale > h * 0.32) {
        const scale = clamp((0.52 * Math.min(w, h)) / Math.max(1, g.span), view.scale * 0.65, view.scale * 2)
        return { x: g.x, y: g.y, scale }
      }
    }
    if (p.sel.kind === 'province' && r.prov[p.sel.id]) {
      const [, x, y] = r.prov[p.sel.id]
      return { x, y, scale: p.episode ? 2 : 10 }
    }
    return view
  }
  let cam = (p.camera = fix(initialCamera()))
  let chart: Mark | undefined
  p.reserveChart = (bounds) => {
    chart = bounds
    dirty = true
    paint()
  }
  let hidden = false,
    dirty = true,
    prev = '',
    lastM = p.m,
    lastO = p.options,
    lastSel = p.sel,
    lastPath = p.path,
    lastEpisode = p.episode
  function draw() {
    raf = 0
    if (!alive || !box.clientWidth || !box.clientHeight) {
      hidden = true
      return
    }
    if (p.follow && p.path) {
      const a = pathPos(r, p.m, p.path)
      if (a) cam = p.camera = fix({ ...a, scale: cam.scale })
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2),
      pads: Mark[] = []
    const key = [cam.x, cam.y, cam.scale, w, h, dpr, p.immersive].join('/')
    if (
      !hidden &&
      !dirty &&
      prev === key &&
      lastM === p.m &&
      lastSel === p.sel &&
      lastO === p.options &&
      lastPath === p.path &&
      lastEpisode === p.episode
    )
      return
    hidden = false
    dirty = false
    prev = key
    lastM = p.m
    lastSel = p.sel
    lastO = p.options
    lastPath = p.path
    lastEpisode = p.episode
    if (!p.immersive) {
      if (chart && p.page === 'map') pads.push(chart)
      pads.push(
        { x: 174, y: 27, w: 348, h: 58 },
        { x: w - 98, y: 27, w: 196, h: 58 },
        { x: w - 33, y: h / 2, w: 66, h: 215 },
        { x: w / 2, y: h - 20, w, h: 40 },
      )
    }
    if (!p.immersive && p.options.filter)
      pads.push({ x: 93, y: p.options.theme === 'paper' ? 157 : 81, w: 194, h: 40 })
    if (p.immersive || p.options.theme === 'paper')
      pads.push({ x: 86, y: p.immersive ? 35 : 88, w: 176, h: 67 })
    base.paint(p.m, cam, w, h, p.options, p.sel, hover, dpr)
    layer.paint(p.m, cam, w, h, p.options, p.sel, dpr, pads, p.path, p.episode)
    drawIndustry(layer, base, p.m, p.options)
    if (zoom !== cam.scale) {
      zoom = cam.scale
      update(zoom)
    }
  }
  function paint() {
    if (!raf && alive) raf = requestAnimationFrame(draw)
  }
  function hide() {
    clearTimeout(timer)
    tooltip()
    if (hover !== -1) {
      hover = -1
      dirty = true
      paint()
    }
  }
  function move(next: Camera) {
    cam = p.camera = fix(next)
    paint()
    p.persist()
  }
  function stop() {
    if (tween) cancelAnimationFrame(tween)
    tween = 0
  }
  function fly(dest: Camera) {
    stop()
    hide()
    const a = cam,
      b = fix(dest),
      dx = b.x - a.x - W * Math.round((b.x - a.x) / W)
    const start = performance.now(),
      dt = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 420,
      dist = Math.hypot(dx, b.y - a.y)
    function go(now: number) {
      const t = clamp((now - start) / dt, 0, 1),
        u = t * t * (3 - 2 * t)
      const scale =
        Math.exp(lerp(Math.log(a.scale), Math.log(b.scale), u)) /
        (1 + Math.sin(Math.PI * t) * Math.min(4, ((dist * a.scale) / w) * 0.65))
      move({ x: a.x + u * dx, y: lerp(a.y, b.y, u), scale })
      if (t < 1) tween = requestAnimationFrame(go)
      else tween = 0
    }
    tween = requestAnimationFrame(go)
  }
  function zoomTo(pos: Point, factor: number) {
    const z = fix({ ...cam, scale: cam.scale * factor }).scale,
      k = 1 / cam.scale - 1 / z
    return { scale: z, x: cam.x + (pos.x - w / 2) * k, y: cam.y + (pos.y - h / 2) * k }
  }
  function place(id: number, scale: number) {
    const pr = r.prov[id]
    if (pr) fly({ x: pr[1], y: pr[2], scale })
  }
  function target(v: Target) {
    if ('cam' in v) {
      fly(v.cam)
      return
    }
    if (v.kind === 'home') fly(home())
    if (v.kind === 'world') fly(world())
    if (v.kind === 'in' || v.kind === 'out')
      fly(zoomTo({ x: w / 2, y: h / 2 }, v.kind === 'in' ? 1.55 : 1 / 1.55))
    if (v.kind === 'province') place(v.id, Math.max(cam.scale, 9))
    if (v.kind === 'front') {
      const f = p.s.tracks.get(v.track)
      if (f) {
        const g = frontCenter(r, f)
        fly({ x: g.x, y: g.y, scale: clamp((0.43 * Math.min(w, h)) / Math.max(1, g.span), 0.44, 4.7) })
      } else {
        const track = r.series.fronts[v.track]
        if (track) {
          const first = track.points[0][0],
            last = track.points.at(-1)![0],
            at = p.i + 1 < first ? first : last
          p.jump(at)
          void r
            .fetch(at - 1)
            .then(() => {
              if (alive && p.s.tracks.has(v.track)) target(v)
            })
            .catch(() => {})
        }
      }
    }
    if (v.kind === 'country') {
      const list = faction(v.code)
        ? Object.keys(p.s.data.nations)
            .filter((k) => p.s.data.nations[k][0] === v.code)
            .sort((a, b) => (r.value(p.m, b, 'soldiers') || 0) - (r.value(p.m, a, 'soldiers') || 0))
        : [v.code]
      for (const k of list) {
        const id =
          [...p.s.capitals].find((z) => z[1] === k)?.[0] ||
          r.stateCities[p.s.data.nations[k]?.[3]]?.[0] ||
          r.cities.find((id) => p.s.controller[id] === r.index[k]) ||
          p.s.data.stacks.find((u) => u[1] === k)?.[0]
        if (id) {
          place(id, Math.max(1, Math.min(w / 560, h / 375)))
          return
        }
      }
      p.message(msg.noPositionOnThisDate)
    }
    if (v.kind === 'garrison') {
      const g = p.s.garrisons.get(`${v.code}/${v.district}`)
      if (g && r.prov[g.center]) place(g.center, 3.6)
      else p.message(msg.noPositionForThisGarrison)
    }
    if (v.kind === 'route' && p.path) {
      const pt = pathPos(r, p.m, p.path)
      if (pt) fly({ ...pt, scale: clamp(cam.scale, 2, 8) })
    }
  }
  p.fly = target
  const local = (e: MouseEvent) => {
    const b = box.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  function onWheel(e: WheelEvent) {
    e.preventDefault()
    stop()
    hide()
    p.follow = false
    move(zoomTo(local(e), Math.exp(clamp(-e.deltaY * (e.deltaMode === 1 ? 0.041 : 0.0019), -0.6, 0.6))))
  }
  const fingers = new Map<number, Point>()
  let dragged = false,
    start = { x: 0, y: 0 }
  function down(e: PointerEvent) {
    if (e.button > 2) return
    stop()
    hide()
    above.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId, local(e))
    dragged = fingers.size > 1
    start = local(e)
    above.classList.add('grabbing')
  }
  function choose(at: Point, force = false): Mark | undefined {
    const { x, y } = at,
      m = force ? undefined : layer.find(x, y)
    if (m) return m
    const track = !force && p.options.contacts && layer.frontAt(p.m, x, y)
    if (track) return { ...at, w: 0, h: 0, sel: { kind: 'front', track } }
    const id = hit(base, cam, w, h, x, y)
    if (r.prov[id]) return { ...at, w: 0, h: 0, sel: { kind: 'province', id } }
  }
  function pointer(e: PointerEvent) {
    const pt = local(e),
      old = fingers.get(e.pointerId)
    if (old) {
      if (!dragged && Math.hypot(pt.x - start.x, pt.y - start.y) < 4) return
      dragged = true
      fingers.set(e.pointerId, pt)
      p.follow = false
      const second = [...fingers].find(([k]) => k !== e.pointerId)?.[1]
      const [a, b] = second
        ? [old, pt].map((v) => ({ x: (v.x + second.x) / 2, y: (v.y + second.y) / 2 }))
        : [old, pt]
      const z = second
        ? zoomTo(
            a,
            Math.max(2, Math.hypot(pt.x - second.x, pt.y - second.y)) /
              Math.max(2, Math.hypot(old.x - second.x, old.y - second.y)),
          )
        : cam
      move({ x: z.x + (a.x - b.x) / z.scale, y: z.y + (a.y - b.y) / z.scale, scale: z.scale })
      return
    }
    if (e.pointerType === 'touch' || fingers.size) return
    const item = choose(pt, e.altKey),
      sel = item?.sel,
      idx = sel?.kind === 'province' ? sel.id : -1
    above.style.cursor = sel?.kind === 'province' && !item?.w ? 'grab' : 'pointer'
    if (hover !== idx) {
      hover = idx
      dirty = true
      paint()
    }
    clearTimeout(timer)
    tooltip()
    if (item) timer = window.setTimeout(() => tooltip({ ...item, ...pt }), 230)
  }
  function up(e: PointerEvent) {
    if (!fingers.has(e.pointerId)) return
    fingers.delete(e.pointerId)
    if (fingers.size) return
    above.classList.remove('grabbing')
    if (dragged || e.type === 'pointercancel') return
    const at = local(e),
      m = choose(at, e.altKey || e.button === 2),
      k = m?.sel
    if (!k) return
    if (m.episode !== undefined) {
      hide()
      p.pause()
      const evt = r.meta.events[m.episode]
      const end = evt.raid ? evt.frame : evt.episode?.end
      if (p.m.clock < r.clock[evt.frame - 1]) p.jump(evt.frame)
      else if (end && p.m.clock > r.clock[end - 1]) p.jump(end)
      p.story = 'e' + m.episode
      p.open('events')
      if (k.kind === 'province') place(k.id, cam.scale)
      return
    }
    if (k.kind === 'province' && !e.altKey) {
      const tag = r.codes[p.s.controller[k.id]]
      if (tag && (e.button === 2 || e.shiftKey)) {
        p.show(e.shiftKey ? p.s.data.nations[tag]?.[0] || tag : tag)
        return
      }
    }
    p.select(k)
    if (m.tag) p.side = m.tag
  }
  function leave() {
    if (!fingers.size) hide()
  }
  function dbl(e: MouseEvent) {
    e.preventDefault()
    p.follow = false
    const pt = local(e),
      dest = zoomTo(pt, 2.3)
    fly({ ...dest, x: cam.x + (pt.x - w / 2) / cam.scale, y: cam.y + (pt.y - h / 2) / cam.scale })
  }
  const ac = new AbortController(),
    signal = ac.signal
  above.addEventListener('wheel', onWheel, { passive: false, signal })
  above.addEventListener('pointerdown', down, { signal })
  above.addEventListener('pointermove', pointer, { signal })
  above.addEventListener('pointerup', up, { signal })
  above.addEventListener('pointercancel', up, { signal })
  above.addEventListener('pointerleave', leave, { signal })
  above.addEventListener('dblclick', dbl, { signal })
  above.addEventListener('contextmenu', (e) => e.preventDefault(), { signal })
  const size = new ResizeObserver(() => {
    if (!box.clientWidth || !box.clientHeight) return
    w = box.clientWidth
    h = box.clientHeight
    cam = p.camera = fix(cam)
    dirty = true
    paint()
  })
  size.observe(box)
  const unsub = p.subscribe(() => {
    if (p.modal || p.playing || p.page !== 'map' || p.options !== lastO || p.m !== lastM) hide()
    if (!tween && p.m !== lastM && !raf) draw()
    else paint()
  })
  draw()
  void loadFonts().then(() => {
    dirty = true
    paint()
  })
  return () => {
    alive = false
    stop()
    clearTimeout(timer)
    ac.abort()
    cancelAnimationFrame(raf)
    size.disconnect()
    unsub()
    p.fly = undefined
    p.reserveChart = undefined
    base.dispose()
  }
}
const lensIcon: Record<Lens, LucideIcon> = {
  fronts: Swords,
  political: Flag,
  alliances: Shield,
  ownership: MapPin,
  occupation: Waypoints,
  density: Users,
  armor: Truck,
  air: Plane,
  navy: Ship,
  industry: Factory,
  victory: Aperture,
  terrain: Mountain,
}
export function Theme({ p }: { p: Player }) {
  return (
    <div className="theme switcher">
      {(['neon', 'paper'] as Options['theme'][]).map((k, i) => (
        <button
          key={k}
          aria-pressed={p.options.theme === k}
          onClick={() => p.theme(k)}
          title={i ? msg.filmMapStyle : msg.digitalMap}
        >
          {i ? <ScrollText size={15} /> : <RadioTower size={15} />}
          <span>{i ? msg.worldChronicle : msg.neon}</span>
        </button>
      ))}
    </div>
  )
}
export function LocateButton({ p, here = p.sel }: { p: Player; here?: Selection }) {
  return (
    <Button
      tip={msg.showOnMap}
      icon={Locate}
      onClick={() => {
        p.open('map')
        p.follow = false
        p.fly?.(here)
      }}
    />
  )
}
function Toolbar({ p, scale }: { p: Player; scale: number }) {
  const a = usePopup(),
    o = p.options,
    paper = o.theme === 'paper'
  const open = (k: string) => {
    a.toggle(k)
  }
  const filter = (k: string) => {
    p.adjust({ filter: k })
    a.close()
  }
  return (
    <>
      <div ref={a.ref} className="toolhost">
        <div className="maptools floatbar">
          <Button
            tip={msg.mapLens}
            icon={lensIcon[o.lens]}
            lit={a.panel === 'lens'}
            onClick={() => open('lens')}
          >
            <b>{lenses[o.lens][0]}</b>
            <ChevronDown size={14} />
          </Button>
          <hr />
          {forces.map(([k, title, sign]) => (
            <Button
              key={k}
              tip={k === 'army' ? msg.layerZoom(title, DIVISION_ZOOM) : title}
              aria-pressed={o[k]}
              className={'layer ' + (o[k] ? 'enabled' : '')}
              onClick={() => toggleLayer(p, k)}
            >
              <Unit type={sign} />
            </Button>
          ))}
          <hr />
          <Button
            tip={msg.configureLayers}
            icon={SlidersHorizontal}
            onClick={() => open('layers')}
            lit={a.panel === 'layers'}
          />
          <Button
            tip={msg.filterForces}
            icon={Filter}
            onClick={() => open('filter')}
            lit={!!o.filter || a.panel === 'filter'}
          />
        </div>
        {o.filter && !a.panel && (
          <button
            className={'filter-chip floatbar ' + (paper ? 'onpaper' : '')}
            onClick={() => filter('')}
            title={msg.resetMapFilter}
          >
            <Actor p={p} code={o.filter} />
            <X size={15} />
          </button>
        )}
        {a.panel && (
          <div className="flyout layerlist">
            {a.panel === 'filter' ? (
              <ActorList onSelect={filter}>
                <button onClick={() => filter('')}>
                  <Globe2 size={16} />
                  {msg.allForces}
                </button>
              </ActorList>
            ) : a.panel === 'layers' ? (
              <Layers p={p}>
                <button className="action" onClick={() => p.popup('settings')}>
                  {msg.frontAssignmentRules}
                </button>
              </Layers>
            ) : (
              <div className="lensgrid">
                {(Object.keys(lenses) as Lens[]).map((k) => {
                  const [title, description] = lenses[k],
                    hint = p.repo.plan && k === 'alliances' ? msg.campWarColors : description,
                    Icon = lensIcon[k]
                  return (
                    <button
                      key={k}
                      title={hint}
                      aria-pressed={o.lens === k}
                      onClick={() => {
                        p.adjust({
                          lens: k,
                          ...(k === 'air' ? { air: true } : k === 'navy' ? { fleet: true } : {}),
                        })
                        a.close()
                      }}
                    >
                      <Icon size={19} />
                      <div>
                        <b>{title}</b>
                        <small>{hint}</small>
                      </div>
                      {o.lens === k && <Check size={15} />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </div>
      <Theme p={p} />
      <div className="mapzoom floatbar">
        <span className="zoom-level" title={msg.mapZoom(DIVISION_ZOOM)}>
          {fmt(Math.floor(scale * 100) / 100, scale >= 10 ? 1 : 2)}×
        </span>
        {(
          [
            ['in', msg.zoomIn, Plus],
            ['out', msg.zoomOut, Minus],
            ['home', msg.europeH, House],
            ['world', msg.world0, Globe2],
          ] as const
        ).map(([kind, tip, icon]) => (
          <Button
            tip={tip}
            key={kind}
            icon={icon}
            onClick={() => {
              p.follow = false
              p.fly?.({ kind })
            }}
          />
        ))}
        <hr />
        <Button
          tip={msg.hideInterfaceF}
          icon={Maximize}
          onClick={() => {
            p.immersive = true
            p.emit()
          }}
        />
      </div>
      {!p.panel && (
        <Button
          className="floatbar reveal"
          tip={msg.showOverviewI}
          icon={ChevronsLeft}
          onClick={() => {
            p.panel = true
            p.emit()
          }}
        >
          {msg.overview}
        </Button>
      )}
    </>
  )
}
function LocalWars({ p }: { p: Player }) {
  const menu = usePopup()
  const entries = new Map<string, { tag: string; front?: Front }>()
  for (const [tag, side] of p.s.localSides!) if (!entries.has(side)) entries.set(side, { tag })
  for (const front of p.s.data.fronts) {
    for (const side of [front.a, front.b]) {
      const entry = entries.get(side)
      if (entry && (!entry.front || entry.front.length < front.length)) entry.front = front
    }
  }
  const buttons = [...entries].map(([side, { tag, front }]) => {
    const name = short(p.repo.name(side, p.s))
    return (
      <button
        key={side}
        title={front ? msg.showFrontTitle(p.repo.title(front, p.s)) : msg.locateOnMap(name)}
        onClick={() => {
          menu.close()
          if (front) p.select({ kind: 'front', track: front.track }, true)
          else p.show(tag, true)
        }}
      >
        <i className="square" style={{ background: hex(pigment(p.repo, side, p.s)) }} />
        {name}
      </button>
    )
  })
  return (
    <div className="local-wars" ref={menu.ref}>
      <Swords size={13} aria-label={msg.worldSeparateWars} />
      {buttons.slice(0, 3)}
      {buttons.length > 3 && (
        <button aria-expanded={!!menu.panel} onClick={() => menu.toggle('wars')}>
          {msg.more}
          {buttons.length - 3}
        </button>
      )}
      {menu.panel && buttons.length > 3 && <div className="flyout">{buttons.slice(3)}</div>}
    </div>
  )
}
function Legend({ p, scale }: { p: Player; scale: number }) {
  const r = p.repo,
    o = p.options,
    lens = o.lens,
    v = (92 / scale) * r.c.scale,
    k = Math.pow(10, Math.floor(Math.log10(v))),
    value = k * (v / k >= 5 ? 5 : v / k >= 2 ? 2 : 1),
    heat = maxima[lens],
    warOnly = belligerentsOnly(r, o),
    paper = o.theme === 'paper'
  const sides = Object.keys(p.s.data.coalitions)
    .filter(
      (k) =>
        p.s.data.coalitions[k] &&
        Object.values(p.s.data.nations).some((n) => n[0] === k && (!warOnly || n[1])),
    )
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 3)
  return (
    <>
      <div className="legend">
        {heat ? (
          <>
            <span>{lenses[lens][0]}</span>
            <span>0</span>
            <i
              className="gradient"
              style={{ background: `linear-gradient(to right,${heatStops.map(hex).join(',')})` }}
            />
            <span>{fmt(heat)}+</span>
          </>
        ) : lens === 'terrain' ? (
          Object.values(landscapes)
            .slice(2)
            .map(([name, ink]) => (
              <span key={name}>
                <i className="square" style={{ background: ink }} />
                {name}
              </span>
            ))
        ) : lens === 'fronts' || lens === 'alliances' ? (
          <>
            {sides.map((k) => (
              <button key={k} onClick={() => p.show(k)}>
                <i className="square" style={{ background: hex(pigment(r, k, p.s)) }} />
                {short(r.name(k, p.s))}
              </button>
            ))}
            {!!p.s.localSides?.size && <LocalWars p={p} />}
            {warOnly && (
              <span>
                <i className="square" style={{ background: paper ? '#eeeece' : '#828f9f' }} />
                {msg.worldNeutral}
              </span>
            )}
          </>
        ) : (
          <span>{lenses[lens][1]}</span>
        )}
        {showStrength(o, scale) ? (
          <span className="contact-key">
            <Unit type={counterSign(o.counter)} size={15} />
            {metricName(o.counter)}
          </span>
        ) : (
          o.contacts && (
            <span className="contact-key">
              <Swords size={13} />
              {msg.worldFrontLine}
            </span>
          )
        )}
      </div>
      <span className="ruler" style={{ minWidth: Math.max(44, (value * scale) / r.c.scale) }}>
        {fmt(value)}
        {msg.km}
      </span>
    </>
  )
}
function Hint({ p, mark: m, size }: { p: Player; mark: Mark; size: HTMLDivElement }) {
  const { repo: r, s } = p,
    k = m.sel!,
    event =
      m.episode !== undefined
        ? stage(r, p.m, r.meta.events[m.episode], undefined, p.episode === r.meta.events[m.episode])
        : undefined,
    tag = k.kind === 'province' ? r.codes[s.controller[k.id]] : '',
    n = k.kind === 'province' ? atProvince(p.m, k.id, p.options.filter) : undefined
  const title = event?.title ?? (k.kind === 'province' ? r.city(k.id) : p.title(k)),
    a = k.kind === 'province' ? r.prov[k.id] : undefined
  const info = a
    ? [landscapes[a[8]]?.[0] || r.term(a[8]), regionName(r, a[0]) || r.state(a[3])].join(' · ')
    : k.kind === 'front'
      ? p
          .codes(k)
          .map((v) => short(r.name(v, s)))
          .join(' × ')
      : k.kind === 'garrison'
        ? msg.worldGarrison + r.name(k.code, s)
        : msg.clickForDetails
  return (
    <div
      className={'map-hint' + (m.stats ? ' stats-tip' : '')}
      style={{
        left: clamp(m.x + 18, 6, size.clientWidth - (m.stats ? 292 : 243)),
        top: m.y > size.clientHeight - 218 ? Math.max(m.y - 200, 4) : m.y + 22,
      }}
    >
      <div className="row">
        <b>{title}</b>
        {a && <small className="num">#{a[0]}</small>}
      </div>
      {event ? (
        <>
          <div className="event-parties">
            {event.parties.map((tags, i) => (
              <div key={i}>
                {tags.map((code) => (
                  <Actor key={code} p={p} code={code} dim={18} />
                ))}
              </div>
            ))}
          </div>
          <div className="event-detail">{event.detail}</div>
          <small>{msg.clickToOpenEvent}</small>
        </>
      ) : (
        <>
          <small>{info}</small>
          {tag && <Actor p={p} code={tag} />}
        </>
      )}
      {m.stats && (
        <div className="hint-stats">
          {m.tag && k.kind !== 'country' && <Actor p={p} code={p.options.filter || m.tag} />}
          {m.stats.map(({ key, sign, exact }) => (
            <div key={key}>
              <Unit type={sign} size={15} />
              {metricName(key)}{' '}
              <b className="num">
                {p.m.t || m.type === 'industry' ? '≈ ' : ''}
                {exact}
              </b>
            </div>
          ))}
        </div>
      )}
      {!event && n && !!(n.divisions + n.planes + n.ships) && (
        <div className="hintcounts">
          {(
            [
              ['division', n.divisions],
              ['soldier', n.soldiers],
              ['tank', n.tanks],
              ['gun', n.field_artillery],
              ['plane', n.planes],
              ['ship', n.ships],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <span key={k}>
                <Unit type={k} size={14} />
                {abbreviated(v)}
              </span>
            ))}
        </div>
      )}
    </div>
  )
}
function Track({ p }: { p: Player }) {
  const path = p.path!,
    idx = p.i + 1 - path.first,
    point = path.points[idx],
    v = path.points
      .map((v, i) => ({ v, i }))
      .filter(({ v, i }) => v && v.province !== path.points[i - 1]?.province)
  const current = nearest(
    v.map((x) => x.i),
    idx,
  )
  return (
    <div className="route-panel floatbar">
      <Route size={18} />
      <div>
        <b>{path.name}</b>
        <small>
          {point ? p.repo.city(point.province) : msg.outsideInterval} · {v.length}
          {msg.positions}
        </small>
      </div>
      <Button tip={msg.startOfRoute} size={14} onClick={() => p.jump(path.first)}>
        #{path.first}
      </Button>
      <Button
        tip={msg.nextPositionChange}
        onClick={() => p.jump(v.find((x) => x.i > idx)?.v.frame ?? v[current].v.frame)}
      >
        {msg.next}
      </Button>
      <Button tip={msg.endOfRoute} onClick={() => p.jump(path.last)}>
        #{path.last}
      </Button>
      <Button
        tip={msg.followUnit}
        icon={Locate}
        lit={p.follow}
        onClick={() => {
          p.follow = !p.follow
          p.emit()
        }}
      />
      <Button
        tip={msg.hideRoute}
        icon={X}
        onClick={() => {
          p.path = undefined
          p.follow = false
          p.emit()
        }}
      />
    </div>
  )
}
export function World({ mapFoot }: { mapFoot: (node: HTMLDivElement | null) => void }) {
  const p = usePlayer(),
    box = useRef<HTMLDivElement>(null),
    base = useRef<HTMLCanvasElement>(null),
    over = useRef<HTMLCanvasElement>(null)
  const [scale, set] = useState(1),
    [hint, show] = useState<Mark>(),
    [error, fail] = useState(''),
    [epoch, retry] = useState(0)
  useEffect(() => {
    try {
      return viewport(p, box.current!, base.current!, over.current!, set, show)
    } catch (error) {
      fail(String(error))
    }
  }, [p, epoch])
  const paper = p.options.theme === 'paper'
  return (
    <div ref={box} className={'world' + (paper ? ' ispaper' : '')}>
      <canvas ref={base} />
      <canvas ref={over} aria-label={msg.interactiveWorldMap} />
      {error ? (
        <div className="gpu-error">
          {error}
          <Button
            tip={msg.retry}
            onClick={() => {
              fail('')
              retry((x) => x + 1)
            }}
          >
            {msg.retry}
          </Button>
        </div>
      ) : (
        <>
          {!p.immersive ? (
            <>
              <Toolbar p={p} scale={scale} />
              <div className="mapfoot" ref={mapFoot}>
                <Legend p={p} scale={scale} />
              </div>
            </>
          ) : (
            <Button
              tip={msg.restoreInterfaceF}
              className="floatbar restore"
              icon={Minimize}
              onClick={() => {
                p.immersive = false
                p.emit()
              }}
            />
          )}
          {(paper || p.immersive) && (
            <div className="atlas-date">
              {dateLabel(p.date)}
              <small>
                {p.date.slice(11)} {p.approximate ? '≈' : ''}
              </small>
              {showStrength(p.options, scale) && p.options.counter !== 'soldiers' && (
                <span>{metricName(p.options.counter)}</span>
              )}
            </div>
          )}
          {p.path && <Track p={p} />}
          {hint && box.current && !p.playing && !p.modal && <Hint p={p} mark={hint} size={box.current} />}
        </>
      )}
    </div>
  )
}
