# GestureVoice

A web app that lets a person communicate using physical gestures when they cannot speak. The phone's accelerometer and gyroscope detect movement; a k-nearest-neighbour classifier identifies which phrase was intended; the browser speaks it aloud. A caregiver screen shows a timestamped alert history and lets the caregiver acknowledge each message, with the acknowledgement reflected back on the patient screen in real time.

> **This is a prototype, not a medical device.** It has not been clinically validated, is not CE or FDA cleared, and must not be used as the sole means of communication in any safety-critical or medical setting.

---

## Live demo

**[https://preview-bcry--gesturevoice.amplify.app](https://preview-bcry--gesturevoice.amplify.app)**

A "Try demo" button on the sign-in screen runs the classifier against pre-recorded sample movements with no account required.

---

## Features

**Patient screen**
- Record up to 20 motion samples per gesture using the phone's accelerometer and gyroscope.
- Special gestures: **Wake** (activates the listener) and **Idle** (baseline / no intent). Neither is spoken.
- **Start listening** — continuous background detection. The device sleeps until a Wake gesture is recognised, then accepts phrases for 30 seconds. Each recognised phrase resets the window.
- Keeps the screen on with the [Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) while listening.
- Speaks each recognised phrase via `speechSynthesis`.
- **Correct / Wrong feedback buttons** appear for 10 seconds after each recognition. Tapping Correct adds the recording to that phrase's training data. Tapping Wrong lets the user pick the right label instead. The classifier improves from real-world corrections.
- Saves each spoken phrase as an **alert** in the database.
- Shows "Caregiver has seen it" once the caregiver acknowledges the latest alert.
- **Test gesture** — one-shot recording that shows and speaks the classifier's prediction.
- **Check my gestures** — leave-one-out quality check that flags pairs of phrases whose recordings are too similar or labels whose recordings are too inconsistent for reliable classification.
- **Export samples** — downloads all gesture recordings as JSON (no personal data) in the same format as the demo data file.

**Caregiver screen**
- Lists all alerts for the signed-in account, newest first, with relative timestamps.
- Unacknowledged urgent alerts are highlighted in red with a count banner.
- **Acknowledge** button sets `acknowledged_at` on the row.
- Refreshes every 3 seconds while the browser tab is visible; pauses when the tab is hidden.
- **Enable sound** — plays a two-tone beep for each new unacknowledged urgent alert (requires a tap to unlock audio on iOS).

**Demo mode**
- Pre-recorded motion samples for Help and Water gestures (plus Idle and Wake as training-only labels).
- Each sample card shows a waveform of the accelerometer channels and a Play button that runs `features()` → `classify()` → `speechSynthesis`.
- Labelled clearly as recorded data, not live sensor input.

---

## How it works

```
DeviceMotion events → resample to 100 rows × 6 channels (ax, ay, az, α, β, γ)
                    → features(): 30 numbers (mean, std, min, max, RMS per channel)
                    → classify(): k-NN (k = 3) with per-feature z-score normalisation
                                  + spread-based rejection for unrecognised gestures
                    → speechSynthesis.speak()
                    → backend.from('alerts').insert()
```

**`motion.ts`** — `record()` collects raw sensor events for 2 seconds and resamples them to a fixed 100-frame grid so recordings from different devices are comparable. `features()` extracts five statistics per channel (30 numbers total). `allowMotion()` calls `DeviceMotionEvent.requestPermission()` on iOS.

**`listen.ts`** — attaches a persistent `devicemotion` listener, buffers the last 2 seconds of data, detects movement onset when acceleration change crosses a threshold, and fires `onGesture(recording)` approximately every 1.7 seconds of active movement with a 1.5-second quiet period after each gesture.

**`knn.ts`** — scaled k-NN: z-score normalises every feature dimension from the training set, then finds the 3 nearest neighbours by Euclidean distance. Returns `null` if fewer than 2 neighbours agree or if the query point is farther from the nearest same-label example than `spread × 1.5`, rejecting gestures that don't resemble anything trained.

**`quality.ts`** — leave-one-out cross-validation over all saved examples. Reports label pairs that misclassify into each other (≥ 2 mutual errors) and labels whose examples return `null` too often (≥ 3 unrecognised), indicating inconsistent recordings.

---

## AWS services used

| Service | Role |
|---|---|
| **AWS Amplify Gen 3** | Hosting (CDN, HTTPS, CI/CD from Git), backend orchestration |
| **Amazon Aurora Serverless (Postgres)** | Stores `gestures` (phrase definitions + motion samples) and `alerts` (spoken events + acknowledgements) |
| **Amplify Auth** | Email/password sign-up and sign-in; session JWT used as the Data API bearer token |
| **Amplify Data API** | PostgREST-compatible REST layer over Postgres, row-level security enforced per request |
| **AWS WAF** | Managed firewall on every Amplify Gen 3 deployment |
| **Amazon CloudWatch** | Access and application logs |

Row-level security policies ensure every database query is scoped to the signed-in user's own rows. No server-side code runs outside the managed backend.

---

## Local setup

**Prerequisites**

- Node.js 22.12 or newer
- Docker (for the local backend stack)
- An AWS account with the Amplify Gen 3 CLI: `npm install -g @aws/amplify-backend-cli`

**Steps**

```bash
git clone <repo>
cd gesturevoice
npm install

# Start the local backend (Postgres + auth + Data API + Mailpit)
aws amplifygen3 local run
```

`local run` applies the database migration, starts the backend on `http://localhost:3001`, and launches the Vite dev server. Open the URL it prints (default `http://localhost:5173`).

Verification email links during sign-up go to Mailpit at `http://localhost:8025`.

**Demo data**

`src/demo-data.json` contains synthetic recordings used by the demo screen. To replace it with real recordings:

1. Sign in, record ≥ 3 samples for each gesture including Idle and Wake.
2. Click **Export samples** in the header.
3. Rename the downloaded file to `demo-data.json` and replace `src/demo-data.json`.
4. Rebuild (`npm run build`) or let the dev server pick it up.

---

## Limitations

- **Device requirement** — the classifier needs a phone or tablet with a working `DeviceMotion` API. Desktop browsers receive no sensor data and show "No motion data. Use a phone."
- **iOS permission** — `DeviceMotionEvent.requestPermission()` must be called from a user-gesture handler. Buttons that start recording or listening call it synchronously before any `await`.
- **Classifier accuracy** — k-NN with 30 hand-crafted features works well for clearly distinct gestures recorded consistently in similar conditions. It degrades when gestures are physically similar, recordings are noisy, or the phone is held at a different angle than during training.
- **Training data is per-account** — recordings are not shared between users. A new account starts with zero samples.
- **Same-device caregiver view** — there is no separate caregiver account. The Patient and Caregiver tabs are both accessible to whoever is signed in. A production system would add role-based access control.
- **Speech language** — `speechSynthesis` uses the browser's default voice and language. Phrase text must match the installed voice's language for intelligible output.
- **Offline** — the app requires an internet connection to authenticate and to read/write the database. Gesture recording and classification work locally, but alerts are not saved when offline.
- **Wake Lock** — `navigator.wakeLock` is not supported in all browsers. The app falls back to screen-off silently if the API is unavailable.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript 7, Vite 8 |
| Classifier | k-NN (vanilla TypeScript, no ML library) |
| Sensor | Web DeviceMotion API |
| Speech | Web Speech Synthesis API |
| Screen | Screen Wake Lock API |
| Backend | AWS Amplify Gen 3 (managed Postgres + auth + Data API) |
| Linter | Oxlint |

---

## License

MIT — see [LICENSE](LICENSE).
