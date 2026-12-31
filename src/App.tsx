import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { backend } from './backend'
import { allowMotion, record, features } from './motion'
import { listen } from './listen'
import { classify } from './knn'
import { checkGestures } from './quality'
import DemoScreen from './DemoScreen'
import MotionWave from './MotionWave'
import Icon from './Icon'
import Landing from './Landing'
import type { Example } from './knn'
import type { Gesture, Alert } from './types'
import type { Recording } from './motion'
import './home.css'
import './App.css'
import './theme.css'

// ─── constants ────────────────────────────────────────────────────────────────

const SAMPLES_NEEDED    = 10
const MAX_SAMPLES       = 20
const IDLE_PHRASE       = 'Idle'
const WAKE_PHRASE       = 'Wake'
const COUNTDOWN_SECS    = 3
const AWAKE_SECS        = 30
const FEEDBACK_SECS     = 10
const CAREGIVER_POLL_MS = 3000

// ─── types ────────────────────────────────────────────────────────────────────

type User = { id: string; email?: string; name?: string }

type RecPhase =
  | { kind: 'idle' }
  | { kind: 'countdown'; tick: number }
  | { kind: 'recording' }
  | { kind: 'saving' }

type TestPhase =
  | { kind: 'idle' }
  | { kind: 'countdown'; tick: number }
  | { kind: 'recording' }
  | { kind: 'classifying' }
  | { kind: 'result'; phrase: string | null }

type ListenMode = 'off' | 'asleep' | 'awake'
type LastAlert  = { id: number; phrase: string; acknowledged: boolean }
type AppView    = 'home' | 'speak' | 'caregiver' | 'setup' | 'howto'

type FeedbackState =
  | { kind: 'none' }
  | { kind: 'pending'; rec: Recording; predicted: string; secsLeft: number }
  | { kind: 'picking'; rec: Recording; predicted: string }
  | { kind: 'saving';  targetPhrase: string }
  | { kind: 'saved';   targetPhrase: string }
  | { kind: 'error';   message: string }

type State =
  | { screen: 'loading' }
  | { screen: 'demo' }
  | { screen: 'auth'; mode: 'signin' | 'signup'; error: string }
  | {
      screen:  'phrases'
      view:    AppView
      user:    User
      gestures: Gesture[]
      globalBusy: boolean
      error:   string
      recPhase: Record<number, RecPhase>
      testPhase: TestPhase
      lastAlert: LastAlert | null
      alertSaveError: string
    }

type Action =
  | { type: 'LOADED_SIGNED_OUT' }
  | { type: 'LOADED_SIGNED_IN'; user: User; gestures: Gesture[] }
  | { type: 'SWITCH_MODE'; mode: 'signin' | 'signup' }
  | { type: 'AUTH_ERROR'; message: string }
  | { type: 'GO_DEMO' }
  | { type: 'SIGNED_IN'; user: User; gestures: Gesture[] }
  | { type: 'SIGNED_OUT' }
  | { type: 'GO_VIEW'; view: AppView }
  | { type: 'SET_GESTURES'; gestures: Gesture[] }
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'DATA_ERROR'; message: string }
  | { type: 'REC_PHASE'; id: number; phase: RecPhase }
  | { type: 'TEST_PHASE'; phase: TestPhase }
  | { type: 'SET_LAST_ALERT'; alert: LastAlert | null }
  | { type: 'SET_ALERT_SAVE_ERROR'; message: string }

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'LOADED_SIGNED_OUT':
      return { screen: 'auth', mode: 'signin', error: '' }
    case 'GO_DEMO':
      return { screen: 'demo' }
    case 'LOADED_SIGNED_IN':
      return {
        screen: 'phrases', view: 'home',
        user: action.user, gestures: action.gestures,
        globalBusy: false, error: '', recPhase: {}, testPhase: { kind: 'idle' },
        lastAlert: null, alertSaveError: '',
      }
    case 'SWITCH_MODE':
      return { screen: 'auth', mode: action.mode, error: '' }
    case 'AUTH_ERROR':
      return state.screen === 'auth' ? { ...state, error: action.message } : state
    case 'SIGNED_IN':
      return {
        screen: 'phrases', view: 'home',
        user: action.user, gestures: action.gestures,
        globalBusy: false, error: '', recPhase: {}, testPhase: { kind: 'idle' },
        lastAlert: null, alertSaveError: '',
      }
    case 'SIGNED_OUT':
      return { screen: 'auth', mode: 'signin', error: '' }
    case 'GO_VIEW':
      return state.screen === 'phrases' ? { ...state, view: action.view } : state
    case 'SET_GESTURES':
      return state.screen === 'phrases' ? { ...state, gestures: action.gestures } : state
    case 'SET_BUSY':
      return state.screen === 'phrases' ? { ...state, globalBusy: action.busy } : state
    case 'DATA_ERROR':
      return state.screen === 'phrases' ? { ...state, error: action.message, globalBusy: false } : state
    case 'REC_PHASE':
      return state.screen === 'phrases'
        ? { ...state, recPhase: { ...state.recPhase, [action.id]: action.phase } }
        : state
    case 'TEST_PHASE':
      return state.screen === 'phrases' ? { ...state, testPhase: action.phase } : state
    case 'SET_LAST_ALERT':
      return state.screen === 'phrases' ? { ...state, lastAlert: action.alert } : state
    case 'SET_ALERT_SAVE_ERROR':
      return state.screen === 'phrases' ? { ...state, alertSaveError: action.message } : state
  }
}

// ─── module-level helpers ─────────────────────────────────────────────────────

async function fetchGestures(): Promise<Gesture[]> {
  const { data, error } = await backend
    .from('gestures').select('*').order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as Gesture[]
}

async function fetchAlerts(): Promise<Alert[]> {
  const { data, error } = await backend
    .from('alerts').select('*').order('created_at', { ascending: false })
  if (error) throw new Error(error.message)
  return (data ?? []) as Alert[]
}

async function saveSample(
  gestureId: number,
  rec: Recording,
  currentGestures: Gesture[],
): Promise<Gesture[]> {
  const target = currentGestures.find(g => g.id === gestureId)
  if (!target) throw new Error('Gesture not found')
  const updated = [...target.samples, rec].slice(-MAX_SAMPLES)
  const { error } = await backend
    .from('gestures').update({ samples: updated }).eq('id', gestureId)
  if (error) throw new Error(error.message)
  return fetchGestures()
}

function startCountdown(onTick: (t: number) => void, onDone: () => void): () => void {
  let cancelled = false
  let remaining = COUNTDOWN_SECS
  onTick(remaining)
  const id = setInterval(() => {
    if (cancelled) return
    remaining -= 1
    if (remaining <= 0) { clearInterval(id); if (!cancelled) onDone() }
    else onTick(remaining)
  }, 1000)
  return () => { cancelled = true; clearInterval(id) }
}

function buildTrainingSet(gestures: Gesture[]): Example[] {
  return gestures.flatMap(g =>
    g.samples.map((s: Recording) => ({ label: g.phrase, x: features(s) })),
  )
}

type QualityResult = ReturnType<typeof checkGestures>

function runQualityCheck(gestures: Gesture[]): QualityResult {
  return checkGestures(buildTrainingSet(gestures))
}

function beep(freq = 880, durationMs = 150, volume = 0.4): void {
  try {
    const ctx  = new AudioContext()
    const osc  = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain); gain.connect(ctx.destination)
    osc.frequency.value = freq
    gain.gain.setValueAtTime(volume, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000)
    osc.start(ctx.currentTime); osc.stop(ctx.currentTime + durationMs / 1000)
    osc.onended = () => ctx.close()
  } catch { /* AudioContext unavailable */ }
}

function alertBeep(): void {
  beep(660, 120, 0.5)
  setTimeout(() => beep(880, 180, 0.5), 140)
}

// First name from user object, falling back to the email local-part
function greeting(user: User): string {
  if (user.name) {
    const first = user.name.trim().split(/\s+/)[0]
    if (first) return first
  }
  if (user.email) return user.email.split('@')[0]
  return 'there'
}

// ─── App root ─────────────────────────────────────────────────────────────────

export default function App() {
  const [state, dispatch] = useReducer(reducer, { screen: 'loading' })
  const [showLanding, setShowLanding] = useState(true)

  // Browser Back button support: each GO_VIEW pushes a history entry.
  // The popstate listener navigates back toward 'home'.
  useEffect(() => {
    const onPop = () => {
      dispatch({ type: 'GO_VIEW', view: 'home' })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    backend.auth.getSession().then(({ data }) => {
      if (data?.session?.user) {
        const u = data.session.user
        fetchGestures()
          .then(gs => dispatch({ type: 'LOADED_SIGNED_IN', user: u, gestures: gs }))
          .catch(() => dispatch({ type: 'LOADED_SIGNED_IN', user: u, gestures: [] }))
      } else {
        dispatch({ type: 'LOADED_SIGNED_OUT' })
      }
    })
  }, [])

  if (state.screen === 'loading') return <div className="gv-center"><p>Loading…</p></div>
  if (state.screen === 'demo')    return <DemoScreen onBack={() => dispatch({ type: 'LOADED_SIGNED_OUT' })} />
  if (state.screen === 'auth' && showLanding) return (
    <Landing
      onSignIn={() => { dispatch({ type: 'SWITCH_MODE', mode: 'signin' }); setShowLanding(false) }}
      onSignUp={() => { dispatch({ type: 'SWITCH_MODE', mode: 'signup' }); setShowLanding(false) }}
      onDemo={() => dispatch({ type: 'GO_DEMO' })}
    />
  )
  if (state.screen === 'auth')    return <><button type="button" className="gv-to-landing" onClick={() => setShowLanding(true)}>← Back</button><AuthScreen state={state} dispatch={dispatch} /></>
  return <AppShell state={state} dispatch={dispatch} />
}

// ─── AuthScreen ───────────────────────────────────────────────────────────────

function AuthScreen({
  state, dispatch,
}: {
  state: Extract<State, { screen: 'auth' }>
  dispatch: React.Dispatch<Action>
}) {
  const emailRef    = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const nameRef     = useRef<HTMLInputElement>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const email    = emailRef.current!.value.trim()
    const password = passwordRef.current!.value

    if (state.mode === 'signup') {
      const name = nameRef.current!.value.trim()
      const { data, error } = await backend.auth.signUp.email({ email, password, name })
      if (error) { dispatch({ type: 'AUTH_ERROR', message: error.message }); return }
      if (data?.session?.user) {
        const u = data.session.user
        const gestures = await fetchGestures().catch(() => [])
        dispatch({ type: 'SIGNED_IN', user: u, gestures })
      } else {
        dispatch({ type: 'AUTH_ERROR', message: 'Check your email to verify your account, then sign in.' })
        dispatch({ type: 'SWITCH_MODE', mode: 'signin' })
      }
    } else {
      const { data, error } = await backend.auth.signIn.email({ email, password })
      if (error) { dispatch({ type: 'AUTH_ERROR', message: error.message }); return }
      const u = data!.session!.user
      const gestures = await fetchGestures().catch(() => [])
      dispatch({ type: 'SIGNED_IN', user: u, gestures })
    }
  }

  return (
    <div className="gv-center">
      <div className="gv-card">
        <h1 className="gv-title">GestureVoice</h1>
        <div className="gv-tabs">
          <button type="button" className={state.mode === 'signin' ? 'active' : ''}
            onClick={() => dispatch({ type: 'SWITCH_MODE', mode: 'signin' })}>Sign in</button>
          <button type="button" className={state.mode === 'signup' ? 'active' : ''}
            onClick={() => dispatch({ type: 'SWITCH_MODE', mode: 'signup' })}>Sign up</button>
        </div>
        <form onSubmit={handleSubmit} className="gv-form">
          {state.mode === 'signup' && (
            <label>Name<input ref={nameRef} type="text" required autoComplete="name" /></label>
          )}
          <label>Email<input ref={emailRef} type="email" required autoComplete="email" /></label>
          <label>
            Password
            <input ref={passwordRef} type="password" required
              autoComplete={state.mode === 'signup' ? 'new-password' : 'current-password'} />
          </label>
          {state.error && <p className="gv-error">{state.error}</p>}
          <button type="submit" className="gv-btn-primary">
            {state.mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        <div className="gv-demo-entry">
          <span className="gv-demo-entry-sep">or</span>
          <button type="button" className="gv-btn-demo-entry"
            onClick={() => dispatch({ type: 'GO_DEMO' })}>
            Try demo — no account needed
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── AppShell — routes between home and sub-screens ───────────────────────────

function AppShell({
  state, dispatch,
}: {
  state: Extract<State, { screen: 'phrases' }>
  dispatch: React.Dispatch<Action>
}) {
  // Push a history entry each time the view changes so the browser Back button
  // fires popstate (handled in App root, which dispatches GO_VIEW home).
  useEffect(() => {
    if (state.view !== 'home') {
      history.pushState({ view: state.view }, '')
    }
  }, [state.view])

  const seeded = useRef(false)
  useEffect(() => {
    if (seeded.current) return
    seeded.current = true
    void (async () => {
      const current = await fetchGestures()
      const missing = [IDLE_PHRASE, WAKE_PHRASE].filter(p => !current.some(g => g.phrase === p))
      if (missing.length === 0) return
      await Promise.all(missing.map(phrase => backend.from('gestures').insert({ phrase, is_urgent: false })))
      dispatch({ type: 'SET_GESTURES', gestures: await fetchGestures() })
    })().catch(() => dispatch({ type: 'DATA_ERROR', message: 'Could not set up Idle and Wake. Reload the page.' }))
  }, [dispatch])

  function navigate(view: AppView) {
    dispatch({ type: 'GO_VIEW', view })
  }

  switch (state.view) {
    case 'home':
      return <HomeScreen state={state} dispatch={dispatch} onNavigate={navigate} />
    case 'speak':
      return <SpeakScreen state={state} dispatch={dispatch} onNavigate={navigate} />
    case 'caregiver':
      return <CaregiverScreen state={state} dispatch={dispatch} onNavigate={navigate} />
    case 'setup':
      return <SetupScreen state={state} dispatch={dispatch} onNavigate={navigate} />
    case 'howto':
      return <HowToScreen state={state} onNavigate={navigate} />
  }
}

// ─── Shared sub-screen header ─────────────────────────────────────────────────

function SubHeader({
  title,
  onBack,
  right,
}: {
  title: string
  onBack: () => void
  right?: React.ReactNode
}) {
  return (
    <header className="gv-header">
      <button type="button" className="gv-btn-back" onClick={onBack}>
        ← Home
      </button>
      <span className="gv-subheader-title">{title}</span>
      {right}
    </header>
  )
}

// ─── HomeScreen ───────────────────────────────────────────────────────────────

function HomeScreen({
  state, dispatch, onNavigate,
}: {
  state: Extract<State, { screen: 'phrases' }>
  dispatch: React.Dispatch<Action>
  onNavigate: (view: AppView) => void
}) {
  // Gestures that need more recordings
  const incomplete = state.gestures.filter(g => g.samples.length < SAMPLES_NEEDED)
  const hasIncomplete = incomplete.length > 0

  // "Start listening" is only ready when every gesture has SAMPLES_NEEDED samples
  // and there is at least one speakable phrase beyond Idle and Wake.
  const hasIdle      = state.gestures.some(g => g.phrase === IDLE_PHRASE && g.samples.length >= SAMPLES_NEEDED)
  const hasWake      = state.gestures.some(g => g.phrase === WAKE_PHRASE && g.samples.length >= SAMPLES_NEEDED)
  const speakable    = state.gestures.filter(g => g.phrase !== IDLE_PHRASE && g.phrase !== WAKE_PHRASE)
  const speakableReady = speakable.filter(g => g.samples.length >= SAMPLES_NEEDED)
  const readyToSpeak = hasIdle && hasWake && speakableReady.length > 0

  async function handleSignOut() {
    await backend.auth.signOut()
    dispatch({ type: 'SIGNED_OUT' })
  }

  return (
    <div className="gv-layout">
      <header className="gv-home-header">
        <div className="gv-home-header-top">
          <span className="gv-home-logo">GestureVoice</span>
          <div className="gv-home-header-actions">
            <button type="button" className="gv-btn-ghost" onClick={handleSignOut}>
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="gv-home-main">
        <div className="gv-home-greeting">
          <p className="gv-home-hi">Hi, {greeting(state.user)}.</p>
          <h1 className="gv-home-heading">GestureVoice</h1>
          <p className="gv-home-tagline">Speak with a movement.</p>
        </div>

        {/* ── setup progress card ─────────────────────────────────────── */}
        {hasIncomplete && (
          <div className="gv-home-progress-card" role="status">
            <span className="gv-home-progress-title">Setup in progress</span>
            <ul className="gv-home-progress-list">
              {incomplete.map(g => (
                <li key={g.id}>
                  <span className="gv-home-progress-name">{g.phrase}</span>
                  <span className="gv-home-progress-count">
                    {g.samples.length}/{SAMPLES_NEEDED} recordings
                  </span>
                </li>
              ))}
            </ul>
            <button type="button" className="gv-home-progress-cta"
              onClick={() => onNavigate('setup')}>
              Continue setup →
            </button>
          </div>
        )}

        {/* ── primary role cards ──────────────────────────────────────── */}
        <div className="gv-home-role-cards">
          <button
            type="button"
            className={`gv-role-card gv-role-speak${!readyToSpeak ? ' gv-role-card-locked' : ''}`}
            onClick={() => onNavigate('speak')}
            disabled={!readyToSpeak}
            aria-describedby={!readyToSpeak ? 'speak-locked-hint' : undefined}
          >
            <span className="gv-role-icon" aria-hidden="true"><Icon name="speak" /></span>
            <span className="gv-role-label">I want to speak</span>
            {!readyToSpeak && (
              <span className="gv-role-locked-hint" id="speak-locked-hint">
                {!hasWake || !hasIdle
                  ? `Record ${SAMPLES_NEEDED} samples for ${!hasWake ? 'Wake' : 'Idle'} first`
                  : `Record ${SAMPLES_NEEDED} samples for at least one phrase first`}
              </span>
            )}
          </button>

          <button
            type="button"
            className="gv-role-card gv-role-caregiver"
            onClick={() => onNavigate('caregiver')}
          >
            <span className="gv-role-icon" aria-hidden="true"><Icon name="care" /></span>
            <span className="gv-role-label">I'm a caregiver</span>
          </button>
        </div>

        {/* ── secondary cards ─────────────────────────────────────────── */}
        <div className="gv-home-sec-cards">
          <button type="button" className="gv-sec-card" onClick={() => onNavigate('setup')}>
            <span className="gv-sec-icon" aria-hidden="true"><Icon name="record" /></span>
            <div>
              <span className="gv-sec-label">Set up gestures</span>
              <span className="gv-sec-desc">Record movements and check quality</span>
            </div>
          </button>

          <button type="button" className="gv-sec-card" onClick={() => onNavigate('howto')}>
            <span className="gv-sec-icon" aria-hidden="true"><Icon name="guide" /></span>
            <div>
              <span className="gv-sec-label">How to use</span>
              <span className="gv-sec-desc">4 steps to get started</span>
            </div>
          </button>
        </div>
      </main>
    </div>
  )
}

// ─── SpeakScreen (was PatientTab) ─────────────────────────────────────────────

function SpeakScreen({
  state, dispatch, onNavigate,
}: {
  state: Extract<State, { screen: 'phrases' }>
  dispatch: React.Dispatch<Action>
  onNavigate: (view: AppView) => void
}) {
  const [listenMode, setListenMode]       = useState<ListenMode>('off')
  const [lastSpoken, setLastSpoken]       = useState<string | null>(null)
  const [awakeSecsLeft, setAwakeSecsLeft] = useState(0)
  const [feedback, setFeedback]           = useState<FeedbackState>({ kind: 'none' })

  const stopListenRef  = useRef<(() => void) | null>(null)
  const wakeLockRef    = useRef<WakeLockSentinel | null>(null)
  const listenModeRef  = useRef<ListenMode>('off')
  const awakeUntilRef  = useRef<number>(0)
  const awakeTimerRef  = useRef<ReturnType<typeof setTimeout> | null>(null)
  const awakeTickRef   = useRef<ReturnType<typeof setInterval> | null>(null)
  const gesturesRef    = useRef<Gesture[]>(state.gestures)
  const dispatchRef    = useRef(dispatch)
  const setFeedbackRef = useRef(setFeedback)

  useEffect(() => { gesturesRef.current    = state.gestures }, [state.gestures])
  useEffect(() => { dispatchRef.current    = dispatch },       [dispatch])
  useEffect(() => { setFeedbackRef.current = setFeedback },    [setFeedback])

  // Stop listening and release wake lock when navigating away
  useEffect(() => {
    return () => {
      stopListen()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function clearTimers() {
    if (awakeTimerRef.current) { clearTimeout(awakeTimerRef.current);  awakeTimerRef.current = null }
    if (awakeTickRef.current)  { clearInterval(awakeTickRef.current);  awakeTickRef.current  = null }
  }

  // ── derived ────────────────────────────────────────────────────────────────
  const anyRecording =
    Object.values(state.recPhase).some(
      p => p.kind === 'countdown' || p.kind === 'recording' || p.kind === 'saving',
    ) || (state.testPhase.kind !== 'idle' && state.testPhase.kind !== 'result')

  const isListening  = listenMode !== 'off'
  const totalSamples = state.gestures.reduce((n, g) => n + g.samples.length, 0)
  const canTest      = totalSamples >= 3

  // For the "Start listening" readiness check on this screen
  const speakable        = state.gestures.filter(g => g.phrase !== IDLE_PHRASE && g.phrase !== WAKE_PHRASE)
  const speakableReady   = speakable.filter(g => g.samples.length >= SAMPLES_NEEDED)
  const idleReady        = state.gestures.some(g => g.phrase === IDLE_PHRASE && g.samples.length >= SAMPLES_NEEDED)
  const wakeReady        = state.gestures.some(g => g.phrase === WAKE_PHRASE && g.samples.length >= SAMPLES_NEEDED)
  const readyToListen    = idleReady && wakeReady && speakableReady.length > 0

  // Describe what's missing for the disabled Start listening button
  const missingForListen: string[] = []
  if (!idleReady)  missingForListen.push(`Idle (${state.gestures.find(g => g.phrase === IDLE_PHRASE)?.samples.length ?? 0}/${SAMPLES_NEEDED})`)
  if (!wakeReady)  missingForListen.push(`Wake (${state.gestures.find(g => g.phrase === WAKE_PHRASE)?.samples.length ?? 0}/${SAMPLES_NEEDED})`)
  speakable
    .filter(g => g.samples.length < SAMPLES_NEEDED)
    .forEach(g => missingForListen.push(`${g.phrase} (${g.samples.length}/${SAMPLES_NEEDED})`))

  // ── listen helpers ─────────────────────────────────────────────────────────
  function goAsleep() {
    listenModeRef.current = 'asleep'
    setListenMode('asleep')
    setAwakeSecsLeft(0)
    if (awakeTimerRef.current) { clearTimeout(awakeTimerRef.current);  awakeTimerRef.current = null }
    if (awakeTickRef.current)  { clearInterval(awakeTickRef.current);  awakeTickRef.current  = null }
  }

  function goAwake() {
    listenModeRef.current = 'awake'
    setListenMode('awake')
    awakeUntilRef.current = performance.now() + AWAKE_SECS * 1000

    setAwakeSecsLeft(AWAKE_SECS)
    if (awakeTickRef.current) clearInterval(awakeTickRef.current)
    awakeTickRef.current = setInterval(() => {
      const left = Math.max(0, Math.ceil((awakeUntilRef.current - performance.now()) / 1000))
      setAwakeSecsLeft(left)
      if (left <= 0 && awakeTickRef.current) { clearInterval(awakeTickRef.current); awakeTickRef.current = null }
    }, 250)

    if (awakeTimerRef.current) clearTimeout(awakeTimerRef.current)
    awakeTimerRef.current = setTimeout(() => {
      if (listenModeRef.current === 'awake') goAsleep()
    }, AWAKE_SECS * 1000)
  }

  function onGesture(rec: Recording) {
    const train = buildTrainingSet(gesturesRef.current)
    const label = classify(train, features(rec))
    if (!label) return

    if (listenModeRef.current === 'asleep') {
      if (label === WAKE_PHRASE) { beep(880, 150); goAwake() }
      return
    }

    if (label === WAKE_PHRASE) { beep(880, 150); goAwake(); return }
    if (label === IDLE_PHRASE) return

    setLastSpoken(label)
    speechSynthesis.speak(new SpeechSynthesisUtterance(label))
    goAwake()

    const gesture  = gesturesRef.current.find(g => g.phrase === label)
    const isUrgent = gesture?.is_urgent ?? false

    setFeedbackRef.current({ kind: 'pending', rec, predicted: label, secsLeft: FEEDBACK_SECS })

    backend.from('alerts')
      .insert({ phrase: label, is_urgent: isUrgent })
      .select('id, phrase, acknowledged_at')
      .single()
      .then(({ data, error }) => {
        if (error || !data) {
          dispatchRef.current({ type: 'SET_ALERT_SAVE_ERROR', message: `Couldn't save alert: ${error?.message ?? 'unknown error'}` })
          return
        }
        const a = data as { id: number; phrase: string; acknowledged_at: string | null }
        dispatchRef.current({ type: 'SET_LAST_ALERT', alert: { id: a.id, phrase: a.phrase, acknowledged: a.acknowledged_at !== null } })
        dispatchRef.current({ type: 'SET_ALERT_SAVE_ERROR', message: '' })
      })
  }

  function handleListen() {
    const motionPromise = allowMotion()
    const unlock = new SpeechSynthesisUtterance(''); unlock.volume = 0
    speechSynthesis.speak(unlock)

    void (async () => {
      const granted = await motionPromise
      if (!granted) { dispatch({ type: 'DATA_ERROR', message: 'Motion permission denied. Grant it in Settings.' }); return }

      try {
        wakeLockRef.current = await navigator.wakeLock.request('screen')
        const reacquire = async () => {
          if (listenModeRef.current !== 'off' && document.visibilityState === 'visible') {
            try { wakeLockRef.current = await navigator.wakeLock.request('screen') } catch { /* ok */ }
          }
        }
        document.addEventListener('visibilitychange', reacquire)
        const prev = stopListenRef.current
        stopListenRef.current = () => { prev?.(); document.removeEventListener('visibilitychange', reacquire) }
      } catch { /* Wake Lock unsupported */ }

      const stopFn   = listen(onGesture)
      const existing = stopListenRef.current
      stopListenRef.current = () => { existing?.(); stopFn() }

      setLastSpoken(null); goAsleep()
    })()
  }

  function stopListen() {
    stopListenRef.current?.(); stopListenRef.current = null
    wakeLockRef.current?.release().catch(() => {}); wakeLockRef.current = null
    clearTimers()
    listenModeRef.current = 'off'
    setListenMode('off'); setAwakeSecsLeft(0)
  }

  // ── feedback countdown ─────────────────────────────────────────────────────
  useEffect(() => {
    if (feedback.kind !== 'pending') return
    if (feedback.secsLeft <= 0) { setFeedback({ kind: 'none' }); return }
    const id = setTimeout(
      () => setFeedback(prev =>
        prev.kind === 'pending'
          ? prev.secsLeft <= 1 ? { kind: 'none' } : { ...prev, secsLeft: prev.secsLeft - 1 }
          : prev,
      ),
      1000,
    )
    return () => clearTimeout(id)
  }, [feedback])

  // ── feedback handlers ──────────────────────────────────────────────────────
  async function handleCorrect() {
    if (feedback.kind !== 'pending') return
    const { rec, predicted } = feedback
    setFeedback({ kind: 'saving', targetPhrase: predicted })
    const target = gesturesRef.current.find(g => g.phrase === predicted)
    if (!target) { setFeedback({ kind: 'error', message: `No gesture found for "${predicted}".` }); return }
    try {
      const gestures = await saveSample(target.id, rec, gesturesRef.current)
      dispatchRef.current({ type: 'SET_GESTURES', gestures })
      setFeedback({ kind: 'saved', targetPhrase: predicted })
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Save failed.' })
    }
  }

  function handleWrong() {
    if (feedback.kind !== 'pending') return
    setFeedback({ kind: 'picking', rec: feedback.rec, predicted: feedback.predicted })
  }

  async function handlePickLabel(phrase: string) {
    if (feedback.kind !== 'picking') return
    const { rec } = feedback
    setFeedback({ kind: 'saving', targetPhrase: phrase })
    const target = gesturesRef.current.find(g => g.phrase === phrase)
    if (!target) { setFeedback({ kind: 'error', message: `No gesture found for "${phrase}".` }); return }
    try {
      const gestures = await saveSample(target.id, rec, gesturesRef.current)
      dispatchRef.current({ type: 'SET_GESTURES', gestures })
      setFeedback({ kind: 'saved', targetPhrase: phrase })
    } catch (err) {
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'Save failed.' })
    }
  }

  // ── poll last alert's acknowledgement while listening ──────────────────────
  const lastAlertIdRef = useRef<number | null>(null)
  useEffect(() => { lastAlertIdRef.current = state.lastAlert?.id ?? null }, [state.lastAlert])

  useEffect(() => {
    if (!isListening) return
    const id = setInterval(async () => {
      const alertId = lastAlertIdRef.current
      if (alertId == null) return
      const { data } = await backend
        .from('alerts').select('id, phrase, acknowledged_at').eq('id', alertId).single()
      if (!data) return
      const a = data as { id: number; phrase: string; acknowledged_at: string | null }
      dispatch({ type: 'SET_LAST_ALERT', alert: { id: a.id, phrase: a.phrase, acknowledged: a.acknowledged_at !== null } })
    }, CAREGIVER_POLL_MS)
    return () => clearInterval(id)
  }, [isListening])  // eslint-disable-line react-hooks/exhaustive-deps

  function handleTest() {
    const motionPromise = allowMotion()
    const unlock = new SpeechSynthesisUtterance(''); unlock.volume = 0
    speechSynthesis.speak(unlock)

    void (async () => {
      const granted = await motionPromise
      if (!granted) { dispatch({ type: 'DATA_ERROR', message: 'Motion permission denied.' }); dispatch({ type: 'TEST_PHASE', phase: { kind: 'idle' } }); return }

      await new Promise<void>(resolve => {
        startCountdown(tick => dispatch({ type: 'TEST_PHASE', phase: { kind: 'countdown', tick } }), resolve)
      })

      dispatch({ type: 'TEST_PHASE', phase: { kind: 'recording' } })
      let sample: Recording
      try { sample = await record(2000) }
      catch (err) {
        dispatch({ type: 'DATA_ERROR', message: err instanceof Error ? err.message : 'Recording failed.' })
        dispatch({ type: 'TEST_PHASE', phase: { kind: 'idle' } }); return
      }

      dispatch({ type: 'TEST_PHASE', phase: { kind: 'classifying' } })
      const train = buildTrainingSet(gesturesRef.current)
      const label = classify(train, features(sample))
      dispatch({ type: 'TEST_PHASE', phase: { kind: 'result', phrase: label } })

      if (label && label !== IDLE_PHRASE && label !== WAKE_PHRASE) {
        speechSynthesis.speak(new SpeechSynthesisUtterance(label))
      }
    })()
  }

  return (
    <div className="gv-layout">
      <SubHeader
        title="Speak"
        onBack={() => { stopListen(); onNavigate('home') }}
      />

      <main className="gv-main gv-speak">

        {/* ── listen panel ──────────────────────────────────────────── */}
        <div className={`gv-listen-panel${isListening ? ` gv-listen-${listenMode}` : ''}`}>
          <div className={`gv-orb gv-orb-${listenMode}`} aria-hidden="true"><span /></div>
          <MotionWave active={isListening} />
          <div className="gv-listen-status">
            {listenMode === 'off' && <span className="gv-listen-label">Listening off</span>}
            {listenMode === 'asleep' && (
              <span className="gv-listen-label">
                <span className="gv-listen-dot gv-dot-asleep" aria-hidden="true" />
                Sleeping — waiting for Wake gesture
              </span>
            )}
            {listenMode === 'awake' && (
              <span className="gv-listen-label gv-listen-label-awake">
                <span className="gv-listen-dot gv-dot-awake" aria-hidden="true" />
                Awake — listening for phrases
                <span className="gv-awake-countdown">{awakeSecsLeft}s</span>
              </span>
            )}
            {lastSpoken && isListening && (
              <span className="gv-last-spoken" role="status">
                "{lastSpoken}"
                {state.lastAlert?.phrase === lastSpoken && state.lastAlert.acknowledged && (
                  <span className="gv-acked-badge">Caregiver has seen it</span>
                )}
              </span>
            )}
            {state.alertSaveError && (
              <span className="gv-alert-save-error" role="alert">{state.alertSaveError}</span>
            )}
            {isListening && feedback.kind !== 'none' && (
              <FeedbackWidget
                feedback={feedback}
                allGestures={state.gestures}
                onCorrect={handleCorrect}
                onWrong={handleWrong}
                onPickLabel={handlePickLabel}
                onDismiss={() => setFeedback({ kind: 'none' })}
              />
            )}
          </div>
          <div className="gv-listen-buttons">
            {!isListening ? (
              <div className="gv-listen-start-wrap">
                <button type="button" className="gv-btn-listen"
                  onClick={handleListen}
                  disabled={anyRecording || !readyToListen}
                >
                  Start listening
                </button>
                {!readyToListen && missingForListen.length > 0 && (
                  <p className="gv-listen-missing">
                    Still needs: {missingForListen.join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <button type="button" className="gv-btn-stop" onClick={stopListen}>Stop</button>
            )}
          </div>
        </div>

        {/* ── test + check ──────────────────────────────────────────── */}
        <div className="gv-test-row">
          <button type="button" className="gv-btn-test" onClick={handleTest}
            disabled={anyRecording || isListening || !canTest}
            title={canTest ? 'Record a gesture and hear the phrase' : 'Add at least 3 samples first'}>
            {state.testPhase.kind === 'countdown' ? `Get ready… ${state.testPhase.tick}`
              : state.testPhase.kind === 'recording' ? 'Recording…'
              : state.testPhase.kind === 'classifying' ? 'Thinking…'
              : 'Test gesture'}
          </button>

          {state.testPhase.kind === 'result' && (
            <div className={`gv-result${state.testPhase.phrase ? '' : ' gv-result-unknown'}`} role="status">
              {state.testPhase.phrase
                ? (state.testPhase.phrase === IDLE_PHRASE || state.testPhase.phrase === WAKE_PHRASE)
                  ? `(${state.testPhase.phrase.toLowerCase()} — nothing spoken)`
                  : `"${state.testPhase.phrase}"`
                : 'Unrecognised gesture'}
              <button type="button" className="gv-result-dismiss"
                onClick={() => dispatch({ type: 'TEST_PHASE', phase: { kind: 'idle' } })}
                aria-label="Dismiss result">✕</button>
            </div>
          )}
        </div>

        {state.error && <p className="gv-error">{state.error}</p>}
        <aside className="gv-side">
          <h2>Your phrases</h2>
          {speakable.length === 0 && <p className="gv-empty">Add a phrase in Set up gestures.</p>}
          {speakable.map(g => (
            <div key={g.id} className={`gv-side-row${lastSpoken === g.phrase && isListening ? ' active' : ''}`}>
              <span>{g.phrase}</span>
              <small>{g.samples.length >= SAMPLES_NEEDED ? 'Ready' : `${g.samples.length}/${SAMPLES_NEEDED}`}</small>
            </div>
          ))}
        </aside>
      </main>
    </div>
  )
}

// ─── SetupScreen ──────────────────────────────────────────────────────────────

function SetupScreen({
  state, dispatch, onNavigate,
}: {
  state: Extract<State, { screen: 'phrases' }>
  dispatch: React.Dispatch<Action>
  onNavigate: (view: AppView) => void
}) {
  const [qualityResult, setQualityResult] = useState<QualityResult | null>(null)
  const gesturesRef = useRef<Gesture[]>(state.gestures)
  useEffect(() => { gesturesRef.current = state.gestures }, [state.gestures])

  const phraseRef = useRef<HTMLInputElement>(null)
  const urgentRef = useRef<HTMLInputElement>(null)

  const anyRecording = Object.values(state.recPhase).some(
    p => p.kind === 'countdown' || p.kind === 'recording' || p.kind === 'saving',
  )
  const canCheck = state.gestures.reduce((n, g) => n + g.samples.length, 0) >= 4

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    const phrase = phraseRef.current!.value.trim()
    if (!phrase) return
    dispatch({ type: 'SET_BUSY', busy: true })
    const { error } = await backend.from('gestures').insert({ phrase, is_urgent: urgentRef.current!.checked })
    if (error) { dispatch({ type: 'DATA_ERROR', message: error.message }); return }
    phraseRef.current!.value = ''; urgentRef.current!.checked = false
    const gestures = await fetchGestures().catch(() => state.gestures)
    dispatch({ type: 'SET_GESTURES', gestures }); dispatch({ type: 'SET_BUSY', busy: false })
  }

  async function handleDelete(id: number) {
    if (!window.confirm('Delete this phrase and its recordings?')) return
    dispatch({ type: 'SET_BUSY', busy: true })
    const { error } = await backend.from('gestures').delete().eq('id', id)
    if (error) { dispatch({ type: 'DATA_ERROR', message: error.message }); return }
    const gestures = await fetchGestures().catch(() => state.gestures)
    dispatch({ type: 'SET_GESTURES', gestures }); dispatch({ type: 'SET_BUSY', busy: false })
  }

  const handleRecord = useCallback((gestureId: number) => {
    const motionPromise = allowMotion()
    void (async () => {
      const granted = await motionPromise
      if (!granted) { dispatch({ type: 'DATA_ERROR', message: 'Motion permission denied.' }); return }

      await new Promise<void>(resolve => {
        startCountdown(
          tick => dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'countdown', tick } }),
          resolve,
        )
      })

      dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'recording' } })
      let newSample: Recording
      try { newSample = await record(2000) }
      catch (err) {
        dispatch({ type: 'DATA_ERROR', message: err instanceof Error ? err.message : 'Recording failed.' })
        dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'idle' } }); return
      }

      dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'saving' } })
      const target = gesturesRef.current.find(g => g.id === gestureId)
      if (!target) { dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'idle' } }); return }

      const updated = [...target.samples, newSample].slice(-MAX_SAMPLES)
      const { error } = await backend.from('gestures').update({ samples: updated }).eq('id', gestureId)

      dispatch({ type: 'REC_PHASE', id: gestureId, phase: { kind: 'idle' } })
      if (error) { dispatch({ type: 'DATA_ERROR', message: error.message }); return }
      const gestures = await fetchGestures().catch(() => gesturesRef.current)
      dispatch({ type: 'SET_GESTURES', gestures })

      const saved = gestures.find(g => g.id === gestureId)
      if (saved && saved.samples.length >= SAMPLES_NEEDED) {
        setQualityResult(runQualityCheck(gestures))
      }
    })()
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const idle      = state.gestures.find(g => g.phrase === IDLE_PHRASE)
  const wake      = state.gestures.find(g => g.phrase === WAKE_PHRASE)
  const speakable = state.gestures.filter(g => g.phrase !== IDLE_PHRASE && g.phrase !== WAKE_PHRASE)

  return (
    <div className="gv-layout">
      <SubHeader
        title="Set up gestures"
        onBack={() => onNavigate('home')}
        right={
          <button type="button" className="gv-btn-check"
            onClick={() => setQualityResult(runQualityCheck(gesturesRef.current))}
            disabled={anyRecording || !canCheck}
            title={canCheck ? 'Check how well your recordings can be told apart' : 'Add at least 4 samples first'}>
            Check my gestures
          </button>
        }
      />

      <main className="gv-main">
        {qualityResult && (
          <QualityPanel result={qualityResult} onDismiss={() => setQualityResult(null)} />
        )}

        <form onSubmit={handleAdd} className="gv-add-form">
          <input ref={phraseRef} type="text" placeholder="New phrase…" required
            className="gv-phrase-input" disabled={anyRecording} />
          <label className="gv-urgent-label">
            <input ref={urgentRef} type="checkbox" disabled={anyRecording} />
            Urgent
          </label>
          <button type="submit" className="gv-btn-primary" disabled={state.globalBusy || anyRecording}>
            Add
          </button>
        </form>

        {state.error && <p className="gv-error">{state.error}</p>}

        {wake && <div className="gv-section-label">Wake (never spoken)</div>}
        {wake && (
          <GestureRow gesture={wake} isSpecial
            phase={state.recPhase[wake.id] ?? { kind: 'idle' }}
            anyRecording={anyRecording}
            onRecord={handleRecord} onDelete={handleDelete} />
        )}

        {idle && <div className="gv-section-label">Idle (never spoken)</div>}
        {idle && (
          <GestureRow gesture={idle} isSpecial
            phase={state.recPhase[idle.id] ?? { kind: 'idle' }}
            anyRecording={anyRecording}
            onRecord={handleRecord} onDelete={handleDelete} />
        )}

        {speakable.length > 0 && <div className="gv-section-label">Phrases</div>}
        {speakable.length === 0 && !idle && !wake
          ? <p className="gv-empty">No phrases yet. Add one above.</p>
          : (
            <ul className="gv-list">
              {speakable.map(g => (
                <GestureRow key={g.id} gesture={g} isSpecial={false}
                  phase={state.recPhase[g.id] ?? { kind: 'idle' }}
                  anyRecording={anyRecording}
                  onRecord={handleRecord} onDelete={handleDelete} />
              ))}
            </ul>
          )
        }
      </main>
    </div>
  )
}

// ─── CaregiverScreen ──────────────────────────────────────────────────────────

function CaregiverScreen({
  onNavigate,
}: {
  state: Extract<State, { screen: 'phrases' }>
  dispatch: React.Dispatch<Action>
  onNavigate: (view: AppView) => void
}) {
  const [alerts, setAlerts]             = useState<Alert[]>([])
  const [loadError, setLoadError]       = useState('')
  const [saveError, setSaveError]       = useState('')
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [ackingId, setAckingId]         = useState<number | null>(null)
  const beepedRef      = useRef<Set<number>>(new Set())
  const soundEnabledRef = useRef(false)
  soundEnabledRef.current = soundEnabled

  async function load() {
    try {
      const rows = await fetchAlerts()
      setAlerts(rows); setLoadError('')
      if (soundEnabledRef.current) {
        for (const a of rows) {
          if (a.is_urgent && !a.acknowledged_at && !beepedRef.current.has(a.id)) {
            beepedRef.current.add(a.id); alertBeep()
          }
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load alerts. Check your connection.')
    }
  }

  useEffect(() => {
    void load()
    let intervalId: ReturnType<typeof setInterval> | null = null
    function startPolling() { if (intervalId) return; intervalId = setInterval(() => { void load() }, CAREGIVER_POLL_MS) }
    function stopPolling()  { if (intervalId) { clearInterval(intervalId); intervalId = null } }
    function onVisibility() {
      if (document.visibilityState === 'visible') { void load(); startPolling() }
      else stopPolling()
    }
    if (document.visibilityState === 'visible') startPolling()
    document.addEventListener('visibilitychange', onVisibility)
    return () => { stopPolling(); document.removeEventListener('visibilitychange', onVisibility) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleAcknowledge(id: number) {
    setAckingId(id); setSaveError('')
    const { error } = await backend.from('alerts').update({ acknowledged_at: new Date().toISOString() }).eq('id', id)
    setAckingId(null)
    if (error) { setSaveError(`Couldn't acknowledge alert: ${error.message}`); return }
    setAlerts(prev => prev.map(a => a.id === id ? { ...a, acknowledged_at: new Date().toISOString() } : a))
  }

  function handleEnableSound() { beep(1, 1, 0); setSoundEnabled(true) }

  const unackedUrgent = alerts.filter(a => a.is_urgent && !a.acknowledged_at)

  return (
    <div className="gv-layout">
      <SubHeader
        title="Caregiver"
        onBack={() => onNavigate('home')}
        right={
          !soundEnabled
            ? <button type="button" className="gv-btn-ghost" onClick={handleEnableSound}>Enable sound</button>
            : <span className="gv-cg-sound-on">Sound on</span>
        }
      />

      <main className="gv-main">
        {loadError && (
          <div className="gv-cg-error" role="alert"><strong>Could not load alerts.</strong> {loadError}</div>
        )}
        {saveError && (
          <div className="gv-cg-error" role="alert"><strong>Could not save.</strong> {saveError}</div>
        )}
        {unackedUrgent.length > 0 && (
          <div className="gv-cg-urgent-banner" role="alert">
            {unackedUrgent.length === 1 ? '1 urgent unacknowledged alert' : `${unackedUrgent.length} urgent unacknowledged alerts`}
          </div>
        )}
        {!loadError && alerts.length === 0 && <p className="gv-empty">No alerts yet.</p>}
        {alerts.length > 0 && (
          <ul className="gv-cg-list">
            {alerts.map(a => {
              const acked  = a.acknowledged_at !== null
              const urgent = a.is_urgent && !acked
              return (
                <li key={a.id} className={`gv-cg-item${urgent ? ' gv-cg-urgent' : ''}${acked ? ' gv-cg-acked' : ''}`}>
                  <div className="gv-cg-item-main">
                    <span className="gv-cg-phrase">
                      {a.phrase}
                      {a.is_urgent && <span className="gv-badge">urgent</span>}
                    </span>
                    <span className="gv-cg-time">{formatTime(a.created_at)}</span>
                  </div>
                  <div className="gv-cg-item-actions">
                    {acked
                      ? <span className="gv-cg-acked-label">Acknowledged {formatTime(a.acknowledged_at!)}</span>
                      : <button type="button" className="gv-btn-ack"
                          onClick={() => handleAcknowledge(a.id)} disabled={ackingId === a.id}>
                          {ackingId === a.id ? 'Saving…' : 'Acknowledge'}
                        </button>
                    }
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </main>
    </div>
  )
}

// ─── HowToScreen ──────────────────────────────────────────────────────────────

function HowToScreen({
  state: _state,
  onNavigate,
}: {
  state: Extract<State, { screen: 'phrases' }>
  onNavigate: (view: AppView) => void
}) {
  return (
    <div className="gv-layout">
      <SubHeader title="How to use" onBack={() => onNavigate('home')} />

      <main className="gv-main">
        <ol className="gv-howto-list">
          <li>
            <span className="gv-howto-num">1</span>
            <div>
              <strong>Set up gestures.</strong> Go to "Set up gestures" and record 10 samples each for Wake, Idle, and every phrase you want to speak. Wake wakes the listener; Idle is a neutral movement the app learns to ignore.
            </div>
          </li>
          <li>
            <span className="gv-howto-num">2</span>
            <div>
              <strong>Start listening.</strong> On the Speak screen, tap "Start listening". Do your Wake gesture. The app beeps and listens for phrases for 30 seconds.
            </div>
          </li>
          <li>
            <span className="gv-howto-num">3</span>
            <div>
              <strong>Make a phrase gesture.</strong> The app recognises it, speaks it aloud, and sends an alert to the Caregiver screen.
            </div>
          </li>
          <li>
            <span className="gv-howto-num">4</span>
            <div>
              <strong>Improve over time.</strong> After each recognition, tap Correct or Wrong to add the recording to your training data. The classifier improves with every correction.
            </div>
          </li>
        </ol>

        <div className="gv-howto-safety" role="note">
          <strong>Prototype, not a medical device.</strong> GestureVoice has not been clinically validated and must not be used as the sole means of communication in any safety-critical or emergency situation.
        </div>
      </main>
    </div>
  )
}

// ─── FeedbackWidget ───────────────────────────────────────────────────────────

function FeedbackWidget({
  feedback, allGestures, onCorrect, onWrong, onPickLabel, onDismiss,
}: {
  feedback: FeedbackState
  allGestures: Gesture[]
  onCorrect: () => void
  onWrong: () => void
  onPickLabel: (phrase: string) => void
  onDismiss: () => void
}) {
  const assignable = allGestures.filter(g => g.phrase !== WAKE_PHRASE)

  if (feedback.kind === 'pending') {
    return (
      <div className="gv-feedback" role="status">
        <span className="gv-feedback-label">Was that <strong>"{feedback.predicted}"</strong>?</span>
        <div className="gv-feedback-actions">
          <button type="button" className="gv-btn-correct" onClick={onCorrect}>✓ Correct</button>
          <button type="button" className="gv-btn-wrong" onClick={onWrong}>✗ Wrong</button>
          <span className="gv-feedback-countdown">{feedback.secsLeft}s</span>
          <button type="button" className="gv-feedback-skip" onClick={onDismiss} aria-label="Skip feedback">Skip</button>
        </div>
      </div>
    )
  }
  if (feedback.kind === 'picking') {
    return (
      <div className="gv-feedback gv-feedback-picking" role="status">
        <span className="gv-feedback-label">Which gesture was it?</span>
        <div className="gv-feedback-pick-list">
          {assignable.map(g => (
            <button key={g.id} type="button"
              className={`gv-btn-pick${g.phrase === feedback.predicted ? ' gv-btn-pick-predicted' : ''}`}
              onClick={() => onPickLabel(g.phrase)}>{g.phrase}</button>
          ))}
          <button type="button" className="gv-feedback-skip" onClick={onDismiss}>Cancel</button>
        </div>
      </div>
    )
  }
  if (feedback.kind === 'saving')  return <div className="gv-feedback" role="status"><span className="gv-feedback-label">Saving to "{feedback.targetPhrase}"…</span></div>
  if (feedback.kind === 'saved')   return <div className="gv-feedback gv-feedback-saved" role="status"><span className="gv-feedback-label">✓ Added to <strong>"{feedback.targetPhrase}"</strong></span><button type="button" className="gv-feedback-skip" onClick={onDismiss} aria-label="Dismiss">✕</button></div>
  if (feedback.kind === 'error')   return <div className="gv-feedback gv-feedback-error" role="alert"><span className="gv-feedback-label">{feedback.message}</span><button type="button" className="gv-feedback-skip" onClick={onDismiss} aria-label="Dismiss">✕</button></div>
  return null
}

// ─── QualityPanel ─────────────────────────────────────────────────────────────

function QualityPanel({ result, onDismiss }: { result: QualityResult; onDismiss: () => void }) {
  const { similar, inconsistent, accuracy } = result
  const allGood = similar.length === 0 && inconsistent.length === 0
  const pct = Math.round(accuracy * 100)

  return (
    <div className={`gv-quality-panel${allGood ? ' gv-quality-good' : ' gv-quality-warn'}`} role="status">
      <div className="gv-quality-header">
        <span className="gv-quality-title">{allGood ? '✓ Gestures look good' : 'Gesture quality issues'}</span>
        <span className="gv-quality-accuracy">{pct}% accuracy</span>
        <button type="button" className="gv-result-dismiss" onClick={onDismiss} aria-label="Dismiss quality report">✕</button>
      </div>
      {allGood && <p className="gv-quality-body">All your gestures are distinct and consistent. You're ready to use them.</p>}
      {similar.map(pair => {
        const [a, b] = pair.split(' and ')
        return (
          <div key={pair} className="gv-quality-issue">
            <span className="gv-quality-issue-icon" aria-hidden="true">⚠</span>
            <div className="gv-quality-issue-text">
              <strong>"{a}"</strong> and <strong>"{b}"</strong> are too similar. Re-record one of them with a different movement.
            </div>
          </div>
        )
      })}
      {inconsistent.map(label => (
        <div key={label} className="gv-quality-issue">
          <span className="gv-quality-issue-icon" aria-hidden="true">↻</span>
          <div className="gv-quality-issue-text">
            <strong>"{label}"</strong> recordings are inconsistent. Re-record them more consistently — try to make the same movement each time.
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── GestureRow ───────────────────────────────────────────────────────────────

function GestureRow({
  gesture, isSpecial, phase, anyRecording, onRecord, onDelete,
}: {
  gesture: Gesture
  isSpecial: boolean
  phase: RecPhase
  anyRecording: boolean
  onRecord: (id: number) => void
  onDelete: (id: number) => void
}) {
  const count = gesture.samples.length
  const full  = count >= SAMPLES_NEEDED
  const busy  = phase.kind === 'countdown' || phase.kind === 'recording' || phase.kind === 'saving'

  let recLabel: string
  if      (phase.kind === 'countdown') recLabel = `${phase.tick}…`
  else if (phase.kind === 'recording') recLabel = 'Recording…'
  else if (phase.kind === 'saving')    recLabel = 'Saving…'
  else if (full)                       recLabel = 'Re-record'
  else                                 recLabel = `Record (${count}/${SAMPLES_NEEDED})`

  return (
    <li className={`gv-item${gesture.is_urgent ? ' gv-urgent' : ''}${busy ? ' gv-item-recording' : ''}`}>
      <div className="gv-item-top">
        <span className="gv-phrase">{gesture.phrase}</span>
        {gesture.is_urgent && <span className="gv-badge">urgent</span>}
        {!isSpecial && <span className="gv-date">{new Date(gesture.created_at).toLocaleDateString()}</span>}
        {!isSpecial && (
          <button type="button" className="gv-btn-delete" disabled={anyRecording}
            onClick={() => onDelete(gesture.id)} aria-label={`Delete "${gesture.phrase}"`}>✕</button>
        )}
      </div>
      <div className="gv-item-bottom">
        <div className="gv-pips" aria-label={`${count} of ${SAMPLES_NEEDED} samples`}>
          {Array.from({ length: SAMPLES_NEEDED }, (_, i) => (
            <span key={i} className={`gv-pip${i < count ? ' gv-pip-filled' : ''}`} />
          ))}
        </div>
        <button type="button"
          className={`gv-btn-record${busy ? ' gv-btn-record-active' : ''}`}
          disabled={anyRecording && !busy}
          onClick={() => onRecord(gesture.id)} aria-live="polite">
          {recLabel}
        </button>
      </div>
    </li>
  )
}

// ─── utilities ────────────────────────────────────────────────────────────────

function formatTime(iso: string): string {
  const d       = new Date(iso)
  const now     = new Date()
  const diffMs  = now.getTime() - d.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1)  return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  const diffHrs = Math.floor(diffMins / 60)
  if (diffHrs < 24)  return `${diffHrs}h ago`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}
