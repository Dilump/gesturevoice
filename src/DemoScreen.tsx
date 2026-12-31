import { useEffect, useRef, useState } from 'react'
import demo from './demo-data.json'
import { features, allowMotion, record, type Recording } from './motion'
import { classify, type Example } from './knn'
import './demo.css'

type Phrase = { label: string; train: Recording[]; test: Recording[] }
const phrases = (demo as unknown as { phrases: Phrase[] }).phrases
const train: Example[] = phrases.flatMap(p => p.train.map(r => ({ label: p.label, x: features(r) })))
const choices = phrases.filter(p => p.label !== 'Wake' && p.test.length > 0)

// A wave is a strong movement that changes direction several times.
// Columns 0-2 are acceleration, 3-5 are rotation.
function isWave(rec: Recording): boolean {
  return [0, 1, 2, 3, 4, 5].some(c => {
    const x = rec.map(r => r[c])
    const mean = x.reduce((sum, v) => sum + v, 0) / x.length
    const limit = c < 3 ? 2 : 40
    let side = 0, turns = 0
    for (const v of x) {
      const now = v - mean > limit ? 1 : v - mean < -limit ? -1 : 0
      if (now && now !== side) { if (side) turns++; side = now }
    }
    return turns >= 3
  })
}

export default function DemoScreen({ onBack }: { onBack: () => void }) {
  const [played, setPlayed] = useState<{ name: string; result: string | null } | null>(null)
  const [done, setDone] = useState(false)
  const [turn, setTurn] = useState<Record<string, number>>({})
  const timer = useRef<number | undefined>(undefined)

  const [step, setStep] = useState('')
  const [problem, setProblem] = useState('')
  const alive = useRef(true)
  const hasSensor = window.matchMedia('(pointer: coarse)').matches

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; clearTimeout(timer.current); speechSynthesis.cancel() }
  }, [])

  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  async function usePhone() {
    clearTimeout(timer.current)
    speechSynthesis.cancel()
    // Both must start during the tap so phones allow them
    const permission = allowMotion()
    const silent = new SpeechSynthesisUtterance(''); silent.volume = 0
    speechSynthesis.speak(silent)
    setPlayed(null); setProblem(''); setStep('Get ready')

    try {
      if (!await permission) throw new Error('Allow motion access to use your phone.')
      for (const tick of ['3', '2', '1']) {
        if (!alive.current) return
        setStep(tick); await wait(800)
      }
      setStep('Move now')
      const sample = await record(2000)
      if (!alive.current) return
      const result = isWave(sample) ? 'Bye' : null
      setPlayed({ name: '', result }); setDone(true)
      if (result) speechSynthesis.speak(new SpeechSynthesisUtterance(result))
    } catch (err) {
      if (alive.current) setProblem(err instanceof Error ? err.message : 'Could not read the movement.')
    }
    if (alive.current) setStep('')
  }

  function play(p: Phrase) {
    clearTimeout(timer.current)
    speechSynthesis.cancel()
    const n = turn[p.label] ?? 0
    const result = classify(train, features(p.test[n % p.test.length]))
    setTurn({ ...turn, [p.label]: n + 1 })
    setPlayed({ name: p.label, result })
    setDone(false)

    // Speech is queued during the tap so phones allow it
    const silent = new SpeechSynthesisUtterance(''); silent.volume = 0
    speechSynthesis.speak(silent)
    timer.current = window.setTimeout(() => {
      setDone(true)
      if (result && result !== 'Idle' && result !== 'Wake') speechSynthesis.speak(new SpeechSynthesisUtterance(result))
    }, 900)
  }

  const spoken = played?.result && played.result !== 'Idle' && played.result !== 'Wake' ? played.result : null

  return (
    <div className="dm">
      <button type="button" className="dm-back" onClick={onBack}>← Back</button>
      <h1>Try it</h1>
      {hasSensor && (
        <>
          <div className="dm-guide">
            <div className="dm-wave" aria-hidden="true"><i /></div>
            <p><b>Wave to say “Bye”</b>Hold your phone upright and wave it side to side.</p>
          </div>
          <button type="button" className="dm-phone" disabled={!!step} onClick={usePhone}>
            <span aria-live="assertive">{step || 'Start'}</span>
          </button>
          {problem && <p className="dm-muted" role="alert">{problem}</p>}
        </>
      )}
      <p className="dm-muted">{hasSensor ? 'Or play a recorded gesture' : 'Play a recorded gesture. Open on a phone to move it yourself.'}</p>

      <div className="dm-list">
        {choices.map(p => (
          <button type="button" key={p.label} disabled={!!step} className={played?.name === p.label ? 'on' : ''} onClick={() => play(p)}>
            <span>{p.label === 'Idle' ? 'Normal movement' : p.label}</span>
            <em>{played?.name === p.label ? (done ? 'Played' : 'Reading…') : 'Play'}</em>
          </button>
        ))}
      </div>

      {played && done && (
        <div role="status">
          {spoken ? (
            <>
              <p className="dm-muted dm-label">The phone said</p>
              <p className="dm-said">{spoken}</p>
            </>
          ) : (
            <p className="dm-muted dm-label">{played.result ? 'Nothing was said.' : played.name ? 'Not recognised.' : 'Try again.'}</p>
          )}
          <div className="dm-care">
            <span>{spoken ? 'Sent to caregiver (simulated)' : 'No alert sent'}</span>
            {spoken && <b>✓</b>}
          </div>
        </div>
      )}
    </div>
  )
}
