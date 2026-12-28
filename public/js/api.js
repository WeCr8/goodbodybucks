/**
 * api.js — UI status helper and shared constants.
 *
 * The app no longer calls a server: the old /api Flask endpoints were
 * replaced by direct Firestore calls in store.js (see firestore.rules).
 */

export const API_BASE = window.location.origin; // used only to build image URLs

/** Write a short message to the #status element. */
export function setStatus(msg) {
  const el = document.getElementById("status");
  if (el) el.textContent = msg;
  const hubEl = document.getElementById("hubStatus");
  if (hubEl) { hubEl.textContent = msg; hubEl.classList.toggle('hidden', !msg); }
}

/** Escape text for safe use inside innerHTML. */
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
