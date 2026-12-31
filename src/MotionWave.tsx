import { useEffect, useRef } from 'react'

// Sound-wave bars. While listening, the bars grow with the phone's movement.
export default function MotionWave({ active }: { active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    let level = 0
    let prev: number[] | null = null
    let frame = 0

    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity
      if (a?.x == null) return
      const now = [a.x, a.y!, a.z!]
      if (prev) level = Math.max(level, Math.min(1, Math.hypot(...now.map((v, i) => v - prev![i])) / 6))
      prev = now
    }
    if (active) window.addEventListener('devicemotion', onMotion)

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const draw = (t: number) => {
      const w = (canvas.width = canvas.clientWidth * devicePixelRatio)
      const h = (canvas.height = canvas.clientHeight * devicePixelRatio)
      const step = 9 * devicePixelRatio
      const bar = 4 * devicePixelRatio
      const count = Math.floor(Math.min(w, 560 * devicePixelRatio) / step)
      const left = (w - count * step) / 2
      level *= 0.93

      const gradient = ctx.createLinearGradient(left, 0, left + count * step, 0)
      gradient.addColorStop(0, '#8b7bff')
      gradient.addColorStop(0.5, '#3ee0ff')
      gradient.addColorStop(1, '#ff6ad5')
      ctx.fillStyle = gradient

      for (let i = 0; i < count; i++) {
        const envelope = Math.sin(((i + 0.5) / count) * Math.PI) ** 1.5
        const beat = Math.abs(Math.sin(i * 0.55 + t / 260) * Math.sin(i * 0.21 - t / 410))
        const size = Math.max(bar, h * envelope * beat * Math.min(1, (active ? 0.45 : 0.7) + level))
        ctx.beginPath()
        ctx.roundRect(left + i * step, (h - size) / 2, bar, size, bar / 2)
        ctx.fill()
      }
      if (!still) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('devicemotion', onMotion)
    }
  }, [active])

  return <canvas ref={ref} className="gv-wave" aria-hidden="true" />
}
