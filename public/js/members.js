/**
 * members.js — Add, remove, and reset family members (Firestore-direct).
 * Depends on: api.js, logger.js, wallet.js, store.js
 */

import { state }                        from './state.js';
import { setStatus }                    from './api.js';
import { logEvent, logClick, logError } from './logger.js';
import { refreshState }                 from './wallet.js';
import * as store                       from './store.js';

const val = id => document.getElementById(id)?.value?.trim() || '';
const clear = (...ids) => ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });

/**
 * Quick Add Child — creates the kid's sign-in (name + PIN) and family membership.
 * The parent stays signed in (a second Firebase app instance makes the account).
 */
export async function addKid() {
  logClick('addKid', 'admin_add_kid');
  const name = val("quickKidName");
  const pin  = document.getElementById("quickKidPin")?.value.trim() || '';
  if (!name) { setStatus("Child's name is required"); return; }
  if (pin.length < 6) { setStatus("PIN must be at least 6 characters"); return; }
  setStatus("Creating account for " + name + "…");
  try {
    const r = await store.createKid(name, pin);
    logEvent('add_kid_success', { uid: r.uid });
    const login = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    setStatus(r.existed
      ? `${r.name} is already in your family.`
      : `✅ ${r.name} added! On the Kid tab they type "${login}" and their PIN (Family ID: ${state.familyId}).`);
    clear("quickKidName", "quickKidPin");
    await refreshState(true);
  } catch (e) {
    logError('addKid', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function addMember() {
  logClick('addMember', 'admin_add_member');
  const name = val("addMemberName"), role = val("addMemberRole"), uid = val("addMemberUid");
  if (!name) { setStatus("Error: Name required"); return; }
  if (!uid)  { setStatus("Error: User ID required"); return; }
  try {
    await store.addMemberByUid(uid, name, role);
    logEvent('member_add_success', { role });
    await refreshState(true);
    setStatus(`Member ${name} added as ${role === 'admin' ? 'parent' : 'kid'}`);
    clear("addMemberName", "addMemberUid");
  } catch (e) {
    logError('addMember', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function removeMember() {
  logClick('removeMember', 'admin_remove_member');
  const input = val("removeMemberUid");
  if (!input) { setStatus("Error: Name or user ID required"); return; }
  if (!confirm(`Remove "${input}"? This deletes their membership, wallet and timer (history stays). Their sign-in still exists but can't see your family.`)) return;
  try {
    await store.loadState();
    await store.removeMember(input);
    logEvent('member_remove_success');
    await refreshState(true);
    setStatus("Member removed");
    clear("removeMemberUid");
  } catch (e) {
    logError('removeMember', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function resetKid() {
  logClick('resetKid', 'admin_reset_kid');
  const input = val("resetKidUid");
  if (!input) { setStatus("Error: Name or user ID required"); return; }
  const balance = parseFloat(document.getElementById("resetBalance").value) || 0;
  const minutes = parseInt(document.getElementById("resetMinutes").value, 10) || 0;
  const locked  = document.getElementById("resetLocked").checked;
  if (!confirm(`Reset ${input} to GB$${balance.toFixed(2)}, ${minutes} min, ${locked ? 'locked' : 'unlocked'}?`)) return;
  try {
    const k = await store.resetKid(input, { balanceGb: balance, minutes, locked });
    logEvent('kid_reset_success', { balance, minutes, locked });
    await refreshState(true);
    setStatus(`${k.name} reset: GB$${balance.toFixed(2)}, ${minutes} min, ${locked ? 'locked' : 'unlocked'}`);
    clear("resetKidUid", "resetBalance", "resetMinutes");
    document.getElementById("resetLocked").checked = false;
  } catch (e) {
    logError('resetKid', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}

export async function quickResetKid(uid) {
  logClick('quickResetKid', 'admin_quick_reset', { uid });
  const k = (state.kidsCache || []).find(x => x.kid_user_id === uid);
  const name = k?.name || 'this kid';
  if (!confirm(`Reset ${name} to GB$0, 0 minutes, unlocked?`)) return;
  try {
    await store.resetKid(uid, { balanceGb: 0, minutes: 0, locked: false });
    await refreshState(true);
    setStatus(`${name} reset to zero`);
  } catch (e) {
    logError('quickResetKid', e);
    setStatus("Error: " + store.friendlyError(e));
  }
}
