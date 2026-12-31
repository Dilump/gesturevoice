import MotionWave from './MotionWave'
import './landing.css'

type Props = { onSignIn: () => void; onSignUp: () => void; onDemo: () => void }

const steps = [
  ['Teach it your movements', 'Record each gesture 10 times with your phone and give it a phrase.'],
  ['Wake it and move', 'Make your wake gesture, then the movement. The phone speaks the phrase.'],
  ['Your caregiver sees it', 'The message appears on their screen, and they can acknowledge it.'],
]

export default function Landing({ onSignIn, onSignUp, onDemo }: Props) {
  return (
    <div className="lp">
      <header className="lp-nav">
        <strong>GestureVoice</strong>
        <button type="button" onClick={onSignIn}>Sign in</button>
      </header>

      <section className="lp-hero">
        <h1>Speak with a movement.</h1>
        <p>For people who find it hard to speak or type: turn your own gestures into spoken phrases, using only a phone.</p>
        <div className="lp-actions">
          <button type="button" className="lp-primary" onClick={onSignUp}>Get started</button>
          <button type="button" onClick={onDemo}>Try demo, no account needed</button>
        </div>
      </section>

      <MotionWave active={false} />

      <section className="lp-steps">
        {steps.map(([title, text], i) => (
          <article key={title}>
            <span>{i + 1}</span>
            <h2>{title}</h2>
            <p>{text}</p>
          </article>
        ))}
      </section>

      <p className="lp-note">GestureVoice is a prototype, not a medical or emergency device.</p>
    </div>
  )
}
