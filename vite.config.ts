import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { readFileSync, existsSync } from 'node:fs'

// Resolve the backend URL and publishable key for the browser bundle.
//
// Priority order:
//   1. Cloud build: Amplify injects AMPLIFY_BACKEND_URL and
//      AMPLIFY_BACKEND_PUBLISHABLE_KEY into the build environment for every
//      deployment of an app that has a backend.  Use them as-is.
//   2. Local dev: `aws amplifygen3 local run` writes the endpoint into
//      amplify.local.json.  Read it from there so the port is always current
//      (it moves when the default port is taken).
//
// Both values are safe to ship to the browser — the publishable key grants
// only anon/authenticated access; row-level security protects the data.
function amplifyDefines(): Record<string, string> {
  const cloudUrl = process.env.AMPLIFY_BACKEND_URL
  const cloudKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY

  if (cloudUrl && cloudKey) {
    // Running in the Amplify build environment.
    return {
      'import.meta.env.AMPLIFY_BACKEND_URL': JSON.stringify(cloudUrl),
      'import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(cloudKey),
    }
  }

  // Local dev fallback: read amplify.local.json written by `local run`.
  const localJsonPath = new URL('amplify.local.json', import.meta.url).pathname
  if (existsSync(localJsonPath)) {
    try {
      const local = JSON.parse(readFileSync(localJsonPath, 'utf-8'))
      const url = local?.local?.endpoint ?? ''
      const key = 'hpk_v1.local'
      if (url) {
        return {
          'import.meta.env.AMPLIFY_BACKEND_URL': JSON.stringify(url),
          'import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY': JSON.stringify(key),
        }
      }
    } catch {
      // amplify.local.json is malformed; leave defines empty and let
      // backend.ts warn at runtime.
    }
  }

  return {}
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: amplifyDefines(),
})
