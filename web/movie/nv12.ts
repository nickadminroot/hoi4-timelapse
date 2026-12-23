import { screenProgram } from '../src/renderer'
import shader from './nv12.frag?raw'

// The first `height` rows contain Y, the remaining half interleaved Cb/Cr.
// The texture upload and readPixels both start at row zero, so no flip is needed.
export function nv12Reader(width: number, height: number) {
  const target = document.createElement('canvas')
  target.width = width / 4
  target.height = (height * 3) / 2
  const gl = target.getContext('webgl2', { antialias: false, depth: false, premultipliedAlpha: false })
  if (!gl) throw Error('WebGL2 is required for 4K video conversion')
  screenProgram(gl, shader)
  gl.disable(gl.DITHER)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height)
  const pixels = new Uint8Array(target.width * target.height * 4)
  return (source: HTMLCanvasElement) => {
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Failed to convert frame to NV12')
    return new Blob([pixels])
  }
}
