import { Advance, type Rect } from './advance'
import {
  clamp,
  type Camera,
  type Moment,
  type Options,
  type Replay,
  type Selection,
  type Snapshot,
} from './data'
import { fields, maxima } from './style'
import { visibleRects } from './damage'
import fragment from './atlas.frag?raw'

const vertex = `#version 300 es
void main(){
  vec2 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  gl_Position=vec4(uv*2.-1.,0,1);
}`
// Static hillshade and depth contours are shared by all lenses and all dates.
export function relief(repo: Replay) {
  const { w, ids, height: h, rivers: r } = repo.raster,
    size = ids.length
  const land = Uint8Array.from({ length: repo.prov.length }, (_, i) => (repo.prov[i]?.[5] ? 1 : 0))
  const out = new Uint8Array(size * 3)
  for (let i = 0; i < size; i++) {
    const j = 3 * i,
      m = land[ids[i]],
      b = i >= w ? i - w : i,
      l = i ? i - 1 : i
    const edge = m !== land[ids[l]] || m !== land[ids[b]]
    out[j + 2] = edge
      ? 0
      : Math.min(
          255,
          i ? out[j - 1] + 8 : 255,
          i >= w ? out[3 * b + 2] + 8 : 255,
          i > w ? out[3 * b - 1] + 11 : 255,
        )
    let light = 128
    if (h && m && i > w + 1 && i + w + 2 < size) {
      const nw = h[i - w - 1] + h[l] + h[b],
        se = h[i + w + 1] + h[i + 1] + h[i + w]
      light = clamp(130 + (se - nw) * 3 + (h[i] - 108) * 0.44, 19, 237)
    }
    out[j] = light
    const river = r?.[i] ?? 255
    out[j + 1] = river <= 12 ? (river > 2 ? 125 + 10 * river : 96) : 0
  }
  for (let i = size - 1; i >= 0; i--) {
    const j = 3 * i + 2,
      m = land[ids[i]]
    out[j] =
      (i + 1 < size && m !== land[ids[i + 1]]) || (i + w < size && m !== land[ids[i + w]])
        ? 0
        : Math.min(
            out[j],
            i + 1 < size ? out[j + 3] + 8 : 255,
            i + w < size ? out[j + 3 * w] + 8 : 255,
            i + w + 1 < size ? out[j + 3 * w + 3] + 11 : 255,
          )
  }
  return out
}
function program(gl: WebGL2RenderingContext) {
  const p = gl.createProgram()!
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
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
export function selectionId(s: Selection) {
  return s.kind === 'country' ? s.code : s.kind === 'province' ? s.id : -1
}
export const worldX = (x: number, w: number) => ((x % w) + w) % w
// Match the cubic province coverage in atlas.frag, including the map seam.
function kernel(x: number) {
  const y = 1 - x
  return [0.14 * y ** 3, 0.72 + x * x * (0.74 * x - 1.32), 0.72 + y * y * (0.74 * y - 1.32), 0.14 * x ** 3]
}
export function hit(base: Ground, t: number, cam: Camera, w: number, h: number, x: number, y: number) {
  const r = base.repo.raster,
    u = worldX(cam.x + (x - w / 2) / cam.scale, r.w) - 0.5,
    v = cam.y + (y - h / 2) / cam.scale - 0.5
  if (v < -0.5 || v >= r.h - 0.5) return -1
  const a = Math.floor(u),
    b = Math.floor(v),
    wx = kernel(u - a),
    wy = kernel(v - b)
  const sample = (i: number, j: number) => {
    const index = clamp(b + j, 0, r.h - 1) * r.w + worldX(a + i, r.w)
    const id = r.ids[index]
    const owner = base.pal[id * 4 + (t * 255 >= base.movement.pixels[index] ? 2 : 0)] & 65535
    return { id, owner }
  }
  const candidates = [sample(0, 0), sample(1, 0), sample(0, 1), sample(1, 1)].map((cell) => ({
    ...cell,
    total: 0,
    mass: 0,
  }))
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 4; i++) {
      const { id, owner } = sample(i - 1, j - 1)
      for (const c of candidates)
        if (c.owner === owner) {
          c.total += wx[i] * wy[j]
          if (c.id === id) c.mass += wx[i] * wy[j]
        }
    }
  return candidates.sort((a, b) => b.total - a.total || b.mass - a.mass)[0].id
}
export class Ground {
  gl: WebGL2RenderingContext
  p: WebGLProgram
  readonly movement: Advance
  loc: Record<string, WebGLUniformLocation | null> = {}
  textures: WebGLTexture[] = []
  frames: WeakMap<Snapshot, ReturnType<typeof fields>> = new WeakMap()
  key = ''
  left?: Snapshot
  right?: Snapshot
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
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    if (!gl) throw Error('Браузер не смог включить WebGL 2. Проверьте аппаратное ускорение в его настройках.')
    this.gl = gl
    this.p = program(gl)
    const { ids, w, h } = repo.raster
    if (Math.max(w, h) > gl.getParameter(gl.MAX_TEXTURE_SIZE))
      throw Error('Размер этой карты превышает возможности видеокарты.')
    this.movement = new Advance(ids, w, h)
    const rows = (this.rows = Math.ceil(repo.prov.length / 256)),
      n = repo.codes.length
    this.pal = new Uint32Array(256 * rows * 4)
    this.war = new Uint8Array(n * n * 2)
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
      smooth = false,
    ) => {
      const unit = this.textures.length,
        t = gl.createTexture()!
      this.textures.push(t)
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, k, smooth ? gl.LINEAR : gl.NEAREST)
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
    tex('ground', w, h, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, relief(repo), true)
    tex('states', 256, rows, gl.R32UI, gl.RED_INTEGER, gl.UNSIGNED_INT, states)
    tex('palette', 256, rows, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null)
    tex('change', w, h, gl.R8, gl.RED, gl.UNSIGNED_BYTE, null)
    tex('enemies', n, n, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, null)
    for (const k of ['world', 'view', 'show', 't', 'selected', 'dpr', 'heatmap', 'paper'])
      this.loc[k] = gl.getUniformLocation(this.p, k)
    gl.uniform2f(this.loc.world, w, h)
  }
  dispose() {
    for (const t of this.textures) this.gl.deleteTexture(t)
    this.gl.deleteProgram(this.p)
  }
  #prepare(m: Moment, o: Options, sel: Selection) {
    const { left: l, right: r } = m,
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
    if (!reset && this.left === l && this.right === r) {
      this.#changed = this.#next
      return
    }
    if (reset) {
      this.key = key
      this.frames = new WeakMap()
    }
    if (l !== r && (l !== this.left || r !== this.right)) {
      gl.activeTexture(gl.TEXTURE4)
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, w)
      for (const [x, y, width, height] of movement.update(l.controller, r.controller)) {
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
    if (changed) movement.changedBorders(l.controller, changes, n, dirty, moving)
    this.#changed = movement.affected(dirty)
    this.#next = movement.affected(moving)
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
    sel: Selection,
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
    this.#prepare(m, o, sel)
    gl.uniform4f(loc.view, cam.x - (w * 0.5) / cam.scale, cam.y - (h * 0.5) / cam.scale, cam.scale * dpr, ht)
    gl.uniform4f(loc.show, +o.relief, +o.borders, +o.contacts, +o.grid)
    gl.uniform1i(loc.paper, +(o.theme === 'paper'))
    gl.uniform2f(loc.selected, sel.kind === 'province' ? sel.id : -1, hover)
    gl.uniform1f(loc.t, m.t)
    gl.uniform1f(loc.dpr, dpr)
    gl.uniform1f(loc.heatmap, maxima[o.lens] ? 1 : 0)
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
    const rects = force ? null : visibleRects(this.#changed, this.repo.raster.w, cam, w, h, dpr)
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
