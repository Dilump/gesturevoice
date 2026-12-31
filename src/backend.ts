import { createClient } from '@aws-amplifygen3/backend-client-js'

// AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY are injected as
// compile-time constants by vite.config.ts:
//   - On a cloud build, Amplify sets them in the build environment.
//   - In local dev, vite.config.ts reads them from amplify.local.json.
const url = import.meta.env.AMPLIFY_BACKEND_URL as string | undefined
const key = import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY as string | undefined

if (!url) {
  console.warn(
    'AMPLIFY_BACKEND_URL is not set. ' +
    'Locally: start the stack with `aws amplifygen3 local run`. ' +
    'Deployed: ensure the app has a backend in amplify.jsonc.',
  )
}

export const backend = createClient(url ?? '', key ?? '')
