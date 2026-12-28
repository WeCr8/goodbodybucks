/**
 * config.js — Firebase configuration and auth instance.
 * Depends on: firebase compat SDK loaded via CDN in index.html.
 *
 * Local testing against the emulators (no cloud, no cost):
 *   npm run serve:emulators   then open http://localhost:5000/?emulators=1
 */

// Web API key: public by design (it identifies the project; access is
// controlled by firestore.rules and Firebase Auth settings).
export const firebaseConfig = {
  apiKey:     "AIzaSyB2I-KBIn2Y1tN9_NmfPdidvRRLyLKmAIg",
  authDomain: "goodbodybucks.firebaseapp.com",
  projectId:  "goodbodybucks",
};

const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
export const useEmulators = isLocal && new URLSearchParams(window.location.search).has('emulators');

if (useEmulators) firebaseConfig.projectId = 'demo-goodbodybucks';

firebase.initializeApp(firebaseConfig);

/** @type {firebase.auth.Auth} */
export const auth = firebase.auth();

if (useEmulators) {
  auth.useEmulator('http://127.0.0.1:9099');
  firebase.firestore().useEmulator('127.0.0.1', 8080);
  console.info('[GB$] Using local Firebase emulators (project demo-goodbodybucks)');
}

// Show app section immediately if user is already signed in; keep landing otherwise.
auth.onAuthStateChanged((user) => {
  const landing = document.getElementById('landingSection');
  const app     = document.getElementById('appSection');
  if (!landing || !app) return;
  if (user) {
    landing.classList.add('hidden');
    app.classList.remove('hidden');
  } else {
    // Only show landing if app section was never manually shown
    if (app.classList.contains('hidden')) {
      landing.classList.remove('hidden');
    }
  }
});
