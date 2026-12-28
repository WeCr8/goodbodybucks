/**
 * session.js — Screen-time session start/stop (Firestore-direct).
 * Depends on: api.js, logger.js, wallet.js, store.js
 */

import { setStatus }                    from './api.js';
import { logEvent, logClick, logError } from './logger.js';
import { refreshState }                 from './wallet.js';
import * as store                       from './store.js';

export async function startSession() {
  logClick('startSession', 'timer_start');
  try {
    const mode = document.getElementById("mode").value;
    await store.startSession(mode);
    logEvent('session_start_success', { mode });
    await refreshState(true);
    setStatus("Session started");
  } catch (e) {
    logError('startSession', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function stopSession() {
  logClick('stopSession', 'timer_stop');
  try {
    await store.stopOwnSession();
    logEvent('session_stop_success');
    await refreshState(true);
    setStatus("Session stopped");
  } catch (e) {
    logError('stopSession', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}
