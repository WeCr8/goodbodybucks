/**
 * admin.js — Parent actions: daily allotment, rewards, consequences (Firestore-direct).
 * Depends on: api.js, logger.js, wallet.js, store.js
 */

import { setStatus }                          from './api.js';
import { logClick, logError, logTransaction } from './logger.js';
import { refreshState }                       from './wallet.js';
import * as store                             from './store.js';

const val = id => document.getElementById(id)?.value?.trim() || '';

async function run(label, fn, done) {
  try {
    const out = await fn();
    await refreshState(true);
    setStatus(typeof done === 'function' ? done(out) : done);
  } catch (e) {
    logError(label, e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function dailyAllotment() {
  logClick('dailyAllotment', 'admin_allotment');
  let amounts;
  try { amounts = JSON.parse(document.getElementById("allotment").value); }
  catch (_) { setStatus('Error: allotment must be JSON like { "Kid": 12 }'); return; }
  logTransaction('daily_allotment', { amounts });
  await run('dailyAllotment', () => store.dailyAllotment(amounts), r =>
    `Allotment applied to ${r.applied.map(a => `${a.kid} (+${a.amount.toFixed(2)})`).join(', ') || 'nobody'}`
    + (r.skipped.length ? `. Skipped: ${r.skipped.join(', ')}` : ''));
}

export async function rewardKid() {
  logClick('rewardKid', 'admin_reward');
  const kidName = val("rewardKid"), actionId = val("rewardAction");
  logTransaction('reward', { kidName, actionId });
  await run('rewardKid', () => store.reward(kidName, actionId), `Reward applied to ${kidName}`);
}

export async function timePunish() {
  logClick('timePunish', 'admin_consequence_time');
  const kidName = val("timeKid"), consequenceId = val("timeConsequence");
  logTransaction('consequence_time', { kidName, consequenceId });
  await run('timePunish', () => store.timeConsequence(kidName, consequenceId), `Time consequence applied to ${kidName}`);
}

export async function moneyPunish() {
  logClick('moneyPunish', 'admin_consequence_money');
  const kidName = val("moneyKid"), consequenceId = val("moneyConsequence");
  logTransaction('consequence_money', { kidName, consequenceId });
  await run('moneyPunish', () => store.moneyConsequence(kidName, consequenceId), `Money consequence applied to ${kidName}`);
}

export async function parentStopSession(kidUid) {
  logClick('parentStopSession', 'admin_stop_session', { kidUid });
  await run('parentStopSession', () => store.parentStopSession(kidUid), 'Timer stopped');
}

export async function approveJoin(requestUid, role) {
  await run('approveJoin', async () => {
    const reqs = await store.loadJoinRequests();
    const r = reqs.find(x => x.uid === requestUid);
    if (!r) throw new Error('Request not found');
    await store.approveJoin(r, role);
    return r;
  }, r => `${r.name} joined as ${role === 'admin' ? 'parent' : 'kid'}`);
}

export async function denyJoin(requestUid) {
  if (!confirm('Deny this request?')) return;
  await run('denyJoin', () => store.denyJoin(requestUid), 'Request removed');
}

// ---------------------------------------------------------------------------
// Admin visual menu view (mirrors toggleMenuView / showFoodMenu etc for the
// admin-side menu reference cards in index.html)
// ---------------------------------------------------------------------------

export function toggleAdminMenuView() {
  const visual   = document.getElementById('adminVisualMenus');
  const dropdown = document.getElementById('adminDropdownMenus');
  const btn      = document.getElementById('adminMenuViewToggle');
  if (!visual || !dropdown) return;
  const isVisual = !visual.classList.contains('hidden');
  visual.classList.toggle('hidden', isVisual);
  dropdown.classList.toggle('hidden', !isVisual);
  if (btn) btn.textContent = isVisual ? '🖼️ Visual View' : '📋 List View';
}

export function showAdminFoodMenu() {
  _showAdminMenu('adminFoodMenuGrid', 'food');
}

export function showAdminScreenMenu() {
  _showAdminMenu('adminScreenMenuGrid', 'screen');
}

export function showAdminLearningMenu() {
  _showAdminMenu('adminLearningMenuGrid', 'learning');
}

function _showAdminMenu(activeId, type) {
  const grids = ['adminFoodMenuGrid', 'adminScreenMenuGrid', 'adminLearningMenuGrid'];
  grids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', id !== activeId);
  });
  logClick('showAdminMenu', type);
}
