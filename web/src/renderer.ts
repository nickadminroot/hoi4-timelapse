import { msg } from './i18n'
import { controlNet, provinceAt, wrap } from './contours'
import {
  timeline,
  windows,
  phaseTime,
  handover,
  momentum,
  activeReports,
  battleLight,
  type MotionSource,
} from './flow'
import { Advance, type Rect } from './advance'
import { type Camera, type Moment, type Options, type Replay, type Snapshot } from './data'
import { excursion, pressureSites } from './frontPressure'
import { fields, maxima, type MapSelection } from './style'
import { visibleRects } from './damage'
import fragment from './atlas.frag?raw'

const vertex = `#version 300 es
void main(){
  vec2 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(uv*2.-1.,0,1);
}`
export function screenProgram(gl: WebGL2RenderingContext, fragmentSource: string) {
  const p = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, source.trim())
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(String(gl.getShaderInfoLog(s)))
    gl.attachShader(p, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(String(gl.getProgramInfoLog(p)))
  gl.useProgram(p)
  return p
}
export function selectionId(s: MapSelection) {
  return s.kind === 'country' ? s.code : s.kind === 'province' ? s.id : -1
}
export const worldX = wrap
export function hit(base: Ground, cam: Camera, w: number, h: number, x: number, y: number) {
  return provinceAt(
    base.repo.raster,
    base.repo.prov,
    base.net,
    cam.x + (x - w / 2) / cam.scale,
    cam.y + (y - h / 2) / cam.scale,
  )
}
export class Ground {
  gl: WebGL2RenderingContext
  p: WebGLProgram
  readonly movement: Advance
  readonly net: Uint8Array
  readonly outer: Uint32Array
  #before?: Snapshot
  #after?: Snapshot
  #intervals = new Map<number, Snapshot>()
  #reports: [number, number][] = []
  #fights: ReturnType<typeof pressureSites> = []
  #shapes: Float32Array
  #light: Uint8Array
  #lit = false
  #previousMotion: Rect[] = []
  #hours = [1, 1, 1]
  loc: Record<string, WebGLUniformLocation | null> = {}
  textures: WebGLTexture[] = []
  frames: WeakMap<Snapshot, ReturnType<typeof fields>> = new WeakMap()
  key = ''
  left?: Snapshot
  right?: Snapshot
  painted?: Moment
  pal: Uint32Array
  rows: number
  war: Uint8Array
  #lastView = ''
  #full = true
  #changed: Rect[] = []
  #next: Rect[] = []
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly repo: Replay,
    film = false,
    readonly motion: MotionSource = repo,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw Error(msg.webglError)
    this.gl = gl
    this.p = screenProgram(gl, fragment)
    const { ids, w, h } = repo.raster
    if (Math.max(w, h) > gl.getParameter(gl.MAX_TEXTURE_SIZE)) throw Error(msg.mapSizeError)
    this.movement = new Advance(ids, w, h)
    const rows = (this.rows = Math.ceil(repo.prov.length / 256)),
      n = repo.codes.length
    this.pal = new Uint32Array(256 * rows * 4)
    this.outer = new Uint32Array(this.pal.length)
    this.war = new Uint8Array(n * n * 2)
    this.#shapes = new Float32Array(this.pal.length)
    this.#light = new Uint8Array(rows * 256 * 4)
    const states = Uint32Array.from({ length: 256 * rows }, (_, i) => repo.prov[i]?.[3] || 0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    const tex = (
      name: string,
      width: number,
      height: number,
      internal: number,
      format: number,
      type: number,
      data: ArrayBufferView | null,
    ) => {
      const unit = this.textures.length,
        t = gl.createTexture()!
      this.textures.push(t)
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data)
      gl.uniform1i(gl.getUniformLocation(this.p, name), unit)
    }
    const small = ids.BYTES_PER_ELEMENT === 2
    tex(
      'provinces',
      w,
      h,
      small ? gl.R16UI : gl.R32UI,
      gl.RED_INTEGER,
      small ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
      ids,
    )
    this.net = controlNet(repo.raster, repo.prov)
    tex('ground', w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.net)
    tex('states', 256, rows, gl.R32UI, gl.RED_INTEGER, gl.UNSIGNED_INT, states)
    tex('palette', 256, rows, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null)
    tex('change', w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, null)
    tex('enemies', n, n, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, null)
    tex('before', w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, null)
    tex('after', w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, null)
    tex('outerPalette', 256, rows, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null)
    tex('fighting', 256, rows, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null)
    tex('footprint', 256, rows, gl.RGBA32F, gl.RGBA, gl.FLOAT, null)
    for (const k of [
      'before',
      'change',
      'after',
      'phaseTime',
      'hours',
      'world',
      'view',
      'show',
      't',
      'selected',
      'dpr',
      'heatmap',
      'paper',
    ])
      this.loc[k] = gl.getUniformLocation(this.p, k)
    gl.uniform2f(this.loc.world, w, h)
    gl.uniform1i(gl.getUniformLocation(this.p, 'film'), +film)
  }
  dispose() {
    for (const t of this.textures) this.gl.deleteTexture(t)
    this.gl.deleteProgram(this.p)
  }
  #prepare(m: Moment, o: Options, sel: MapSelection) {
    const [a, l, r, b] = timeline(this.motion, m),
      { gl, repo, pal, war, movement } = this,
      { w } = repo.raster
    const key = [
      o.theme,
      o.paperColors ? JSON.stringify(o.paperColors) : '',
      o.theme === 'paper' && o.relief,
      o.lens,
      o.filter,
      sel.kind === 'country' ? sel.code : sel.kind === 'front' ? sel.track : '',
    ].join('/')
    const reset = key !== this.key
    this.#full = reset
    if (!reset && this.left === l && this.right === r && this.#before === a && this.#after === b) {
      this.#changed = this.#next
      return
    }
    if (reset) {
      this.key = key
      this.frames = new WeakMap()
    }
    this.#before = a
    this.#after = b
    const samples = [a, l, r, b]
    const peaceful = [l, r, b].map((v) => handover(repo, v))
    this.#hours = windows(this.motion.clock, samples)
    // Rotate textures instead of solving all three geodesic transfers on
    // every autosave. Values outside transferred provinces are never read.
    const active = new Set(samples.slice(0, -1).filter((s, k) => s !== samples[k + 1]))
    const units = [4, 6, 7]
    for (const [k, uniform] of ['before', 'change', 'after'].entries()) {
      const from = samples[k],
        to = samples[k + 1]
      if (from === to) continue
      let unit = units.find((u) => this.#intervals.get(u) === from)
      if (unit === undefined) {
        unit = units.find((u) => !active.has(this.#intervals.get(u)!))!
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, w)
        for (const [x, y, width, height] of movement.update(
          from.controller,
          to.controller,
          peaceful[k],
          momentum(this.motion, from),
        )) {
          gl.texSubImage2D(
            gl.TEXTURE_2D,
            0,
            x,
            y,
            width,
            height,
            gl.RED,
            gl.UNSIGNED_BYTE,
            movement.pixels,
            y * w + x,
          )
        }
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
        this.#intervals.set(unit, from)
      }
      gl.uniform1i(this.loc[uniform], unit)
    }
    const n = repo.codes.length
    const prevWar = war.slice(),
      dirty = new Uint8Array(repo.prov.length),
      moving = dirty.slice()
    war.fill(0)
    for (const [k, s] of [l, r].entries()) {
      if (!this.frames.has(s)) this.frames.set(s, fields(repo, s, o, sel))
      const { attrs, shades } = this.frames.get(s)!
      for (let i = 0, j = k * 2; i < attrs.length; i++, j += 4) {
        if (pal[j] !== attrs[i] || pal[j + 1] !== shades[i]) dirty[i] = 1
        pal[j] = attrs[i]
        pal[j + 1] = shades[i]
        if (k === 1 && (pal[j - 2] !== attrs[i] || pal[j - 1] !== shades[i])) dirty[i] = moving[i] = 1
      }
      for (const [a, b] of s.data.wars) {
        const x = repo.index[a],
          y = repo.index[b]
        if (x && y) {
          war[(x + y * n) * 2 + k] = 255
          war[(y + x * n) * 2 + k] = 255
        }
      }
    }
    const changes = new Uint8Array(n * n)
    let changed = false
    for (let i = 0; i < changes.length; i++) {
      const j = 2 * i
      if (war[j] !== war[j + 1]) changes[i] = 2
      else if (war[j] !== prevWar[j] || war[j + 1] !== prevWar[j + 1]) changes[i] = 1
      if (changes[i]) changed = true
    }
    for (const [k, s] of [a, b].entries()) {
      if (!this.frames.has(s)) this.frames.set(s, fields(repo, s, o, sel))
      const { attrs, shades } = this.frames.get(s)!
      for (let i = 0, j = k * 2; i < attrs.length; i++, j += 4) {
        this.outer[j] = attrs[i]
        this.outer[j + 1] = shades[i]
        if ((attrs[i] & 65535) !== (pal[j] & 65535)) dirty[i] = moving[i] = 1
      }
    }
    // The spare upper bits in the auxiliary colours describe which of
    // the three transfers actually have an opposing army on the other side.
    for (let id = 0, j = 0; id < dirty.length; id++, j += 4) {
      const p = a.controller[id],
        q = l.controller[id],
        u = r.controller[id],
        v = b.controller[id]
      const flags =
        (p !== q && peaceful[0](p, q) ? 1 : 0) |
        (q !== u && peaceful[1](q, u) ? 2 : 0) |
        (u !== v && peaceful[2](u, v) ? 4 : 0)
      this.outer[j + 1] = (this.outer[j + 1] & 0x3fffffff) | ((flags & 3) << 30)
      this.outer[j + 3] = (this.outer[j + 3] & 0x3fffffff) | ((flags & 4) << 28)
    }
    gl.activeTexture(gl.TEXTURE8)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, this.rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, this.outer)
    if (changed) movement.changedBorders(l.controller, changes, n, dirty, moving)
    this.#reports = activeReports(this.motion, l, r)
    for (const [id] of this.#reports) moving[id] = dirty[id] = 1
    this.#fights = pressureSites(this.motion, l, r, this.#shapes)
    if (this.#fights.length) {
      // Only the two active banks read these parameters. Both must be
      // repainted on the return, even if only one side reported the fight.
      for (const { a, b } of this.#fights) moving[a] = moving[b] = dirty[a] = dirty[b] = 1
      gl.activeTexture(gl.TEXTURE10)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, this.rows, gl.RGBA, gl.FLOAT, this.#shapes)
    }
    this.#changed = movement.affected(dirty).concat(this.#previousMotion)
    this.#next = movement.affected(moving)
    this.#previousMotion = this.#next
    this.left = l
    this.right = r
    gl.activeTexture(gl.TEXTURE3)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, this.rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, pal)
    gl.activeTexture(gl.TEXTURE5)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RG, gl.UNSIGNED_BYTE, war)
  }
  paint(
    m: Moment,
    cam: Camera,
    w: number,
    h: number,
    o: Options,
    sel: MapSelection,
    hover: number,
    dpr: number,
  ) {
    const { canvas, gl, loc } = this,
      wt = Math.round(w * dpr),
      ht = Math.round(h * dpr)
    if (canvas.width !== wt || canvas.height !== ht) {
      canvas.width = wt
      canvas.height = ht
    }
    gl.viewport(0, 0, wt, ht)
    if (this.motion !== this.repo) m = this.motion.at(m.clock)!
    this.painted = m
    this.#prepare(m, o, sel)
    if (this.#lit || this.#reports.length) {
      battleLight(this.#reports, m.clock, this.#light, 4)
      const first = this.motion.clock[this.left!.i],
        last = this.motion.clock[this.right!.i]
      for (const { a, b, peaks, counter } of this.#fights) {
        this.#light[4 * a + 1] = this.#light[4 * b + 1] = Math.round(
          255 * excursion(peaks, m.clock, first, last),
        )
        this.#light[4 * a + 2] = this.#light[4 * b + 2] = Math.round(
          255 * excursion(counter, m.clock, first, last),
        )
      }
      gl.activeTexture(gl.TEXTURE9)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, this.rows, gl.RGBA, gl.UNSIGNED_BYTE, this.#light)
      this.#lit = !!this.#reports.length
    }
    gl.uniform4f(loc.view, cam.x - (w * 0.5) / cam.scale, cam.y - (h * 0.5) / cam.scale, cam.scale * dpr, ht)
    gl.uniform4f(loc.show, +o.relief, +o.borders, +o.contacts, +o.grid)
    gl.uniform1i(loc.paper, +(o.theme === 'paper'))
    gl.uniform3f(loc.selected, sel.kind === 'province' ? sel.id : -1, hover, +(sel.kind === 'front'))
    gl.uniform3fv(loc.hours, this.#hours)
    gl.uniform3fv(loc.phaseTime, phaseTime(this.#hours, m.t))
    gl.uniform1f(loc.t, m.t)
    gl.uniform1f(loc.dpr, dpr)
    gl.uniform1f(loc.heatmap, maxima[o.lens] || o.lens === 'ownership' || o.lens === 'terrain' ? 1 : 0)
    const key = [
      wt,
      ht,
      cam.x,
      cam.y,
      cam.scale,
      w,
      h,
      dpr,
      selectionId(sel),
      hover,
      +o.relief,
      +o.borders,
      +o.contacts,
      +o.grid,
    ].join('/')
    const force = this.#full || key !== this.#lastView
    this.#lastView = key
    const rects = force ? null : visibleRects(this.#changed, this.repo.raster.w, cam, w, h, dpr, 3)
    if (!rects) {
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      return
    }
    if (!rects.length) return
    gl.enable(gl.SCISSOR_TEST)
    for (const [x, y, bw, bh] of rects) {
      gl.scissor(x, ht - y - bh, bw, bh)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.disable(gl.SCISSOR_TEST)
  }
}
