/**
 * Build-time cloud configuration gate.
 *
 * The Firebase web config and the Google OAuth client id are public client
 * identifiers that Vite embeds from `.env.local` at build time (they are not
 * secrets; see firebaseClient.js). A build made in a clean checkout without
 * `.env.local` therefore silently produced a cloudless extension in 1.12.14:
 * it installed normally, previously signed-in users saw a signed-out cloud
 * panel, and sign-in failed with `firebase_not_configured`. Their persisted
 * Firebase session was not touched by that build, so a corrected build with
 * the original values restores it silently — which is why the packaging
 * scripts refuse cloudless builds instead of letting one ship again.
 *
 * `firebaseConfigured` mirrors `isFirebaseConfigured()` in firebaseClient.js
 * exactly (apiKey + projectId + appId). `googleOAuthConfigured` is the extra
 * value `isGoogleSignInConfigured()` in authService.js requires before the
 * Google sign-in flow can run.
 */
const FIREBASE_REQUIRED_ENV = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
]

const GOOGLE_OAUTH_REQUIRED_ENV = [
  'VITE_GOOGLE_OAUTH_CLIENT_ID',
]

export function evaluateCloudBuildConfig(env = {}) {
  const isPresent = name => Boolean(String(env?.[name] ?? '').trim())
  const missingFirebase = FIREBASE_REQUIRED_ENV.filter(name => !isPresent(name))
  const missingGoogle = GOOGLE_OAUTH_REQUIRED_ENV.filter(name => !isPresent(name))
  return {
    firebaseConfigured: missingFirebase.length === 0,
    googleOAuthConfigured: missingGoogle.length === 0,
    missing: [...missingFirebase, ...missingGoogle],
  }
}
