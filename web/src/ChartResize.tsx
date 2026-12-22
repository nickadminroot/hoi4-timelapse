import { useRef, type RefObject, type PointerEvent } from 'react'
import { MoveDiagonal } from 'lucide-react'
import { clamp } from './data'
import { readLocal, writeLocal } from './player'

const key = 'map-chart-size'
export function chartSize() {
  const s = readLocal<{ width: number; height: number } | null>(key, null)
  if (s && Number.isFinite(s.width) && Number.isFinite(s.height)) return s
}
// The chart sits against the lower left corner of the map. Let CSS enforce
// the current viewport limits without saving a smaller size on window resize.
export function ChartResize({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const drag = useRef<{ x: number; y: number; width: number; height: number }>(null)
  const resize = (e: PointerEvent, edge: string) => {
    const start = drag.current,
      el = panel.current
    if (!start || !el) return
    const width = clamp(start.width + e.clientX - start.x, 300, el.parentElement!.clientWidth - 74)
    const height = clamp(
      start.height - e.clientY + start.y,
      190,
      Number.parseFloat(el.style.maxHeight) || innerHeight,
    )
    if (edge !== 'top') el.style.width = width + 'px'
    if (edge !== 'right') el.style.height = height + 'px'
  }
  return (
    <>
      {['top', 'right', 'corner'].map((edge) => (
        <div
          key={edge}
          className={'resize-chart resize-' + edge}
          title="Потяните для изменения размера. Двойной щелчок восстанавливает исходный размер"
          onDoubleClick={() => {
            const s = panel.current!.style
            s.removeProperty('height')
            s.removeProperty('width')
            writeLocal(key, null)
          }}
          onPointerDown={(e) => {
            if (e.button) return
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            const { offsetWidth: width, offsetHeight: height } = panel.current!
            drag.current = { x: e.clientX, y: e.clientY, width, height }
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e, edge)
          }}
          onLostPointerCapture={() => {
            drag.current = null
            const el = panel.current
            if (el) writeLocal(key, { width: el.offsetWidth, height: el.offsetHeight })
          }}
        >
          {edge === 'corner' && <MoveDiagonal size={12} />}
        </div>
      ))}
    </>
  )
}
