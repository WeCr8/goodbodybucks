/**
 * wallet.js — Balance display, join requests and history (Firestore-direct).
 * Depends on: state.js, api.js, logger.js, store.js
 */

import { state }                        from './state.js';
import { setStatus, esc }               from './api.js';
import { logEvent, logClick, logError } from './logger.js';
import * as store                       from './store.js';

let _timer = null;
let _autoStopping = false;

/** Re-check every 30 s so remaining minutes stay current (and kid sessions end at 0). */
export function startAutoRefresh() {
  stopAutoRefresh();
  _timer = setInterval(() => { if (state.currentUser?.role && !document.hidden) refreshState(true); }, 30000);
}
export function stopAutoRefresh() { if (_timer) clearInterval(_timer); _timer = null; }

/* ---- Refresh wallet/kids state ----------------------------- */

export async function refreshState(quiet = false) {
  if (!quiet) logClick('refreshState', 'state_refresh');
  try {
    const data = await store.loadState();
    logEvent('state_refresh_success', { kidsCount: data.kids.length });

    const isKid      = state.currentUser?.role === 'kid';
    const currentKid = isKid ? data.kids.find(k => k.kid_user_id === state.currentUser.uid) : null;

    // Kid: session ran out of minutes → stop it (charges the time used).
    if (currentKid?.session.active && currentKid.minutes === 0 && !_autoStopping) {
      _autoStopping = true;
      try { await store.stopOwnSession(); setStatus("Time's up! Session ended."); return refreshState(true); }
      catch (e) { logError('autoStop', e); }
      finally { _autoStopping = false; }
    }

    let html = '';
    if (currentKid) {
      const k = currentKid;
      html += `
        <div class="wallet ${k.locked ? 'wallet-locked' : k.session.active ? 'wallet-active' : ''}">
          <img class="wallet-logo" src="/images/gbucks-coin.png" alt="GB$ Logo" onerror="this.style.display='none';"/>
          <div class="wallet-title">${esc(k.name)}'s Wallet</div>
          <div class="wallet-balance">GB$ ${k.balance_gb.toFixed(2)}</div>
          <div class="wallet-label">Goodbody Bucks</div>
          <div class="wallet-minutes">${k.minutes} min</div>
          <div class="wallet-label">Screen Time Available</div>
          <div class="wallet-status">
            ${k.locked ? '<span class="bad">🔒 SCREENS LOCKED</span>' : ''}
            ${k.session.active
              ? `<span class="ok">▶️ ${esc(k.session.mode)} session running (${k.minutes} min left)</span>`
              : '<span style="color:#8aa0b6;">⏸️ No active session</span>'}
          </div>
          <div style="margin-top:8px;"><button onclick="viewHistory('${esc(k.kid_user_id)}')" style="padding:6px 12px; font-size:11px;">History</button></div>
        </div>`;
    }

    if (!isKid) {
      html += data.kids.length ? data.kids.map(k => `
          <div class="kid">
            <b>${esc(k.name)}</b><br/>
            <div style="margin-top:8px;">
              <span style="color:#34d399; font-size:18px; font-weight:600;">GB$ ${k.balance_gb.toFixed(2)}</span>
              <span style="color:#60a5fa; font-size:16px; margin-left:12px;">${k.minutes} min</span>
            </div>
            ${k.locked ? "<span class='bad' style='display:inline-block; margin-top:4px;'>🔒 LOCKED</span>" : ""}
            ${k.session.active ? `<span class='ok' style='display:inline-block; margin-top:4px;'>▶️ ${esc(k.session.mode)} running</span>` : ""}
            <div style="margin-top:8px;">
              <button onclick="viewHistory('${esc(k.kid_user_id)}')" style="padding:6px 12px; font-size:11px; margin-right:4px;">History</button>
              ${k.session.active ? `<button onclick="parentStopSession('${esc(k.kid_user_id)}')" style="padding:6px 12px; font-size:11px; margin-right:4px;">Stop timer</button>` : ''}
              <button onclick="quickResetKid('${esc(k.kid_user_id)}')" style="padding:6px 12px; font-size:11px; background:#fb7185; border-color:#fb7185; color:white;">Reset</button>
            </div>
          </div>`).join("")
        : '<p class="hub-panel-hint">No kids yet. Add one on the Family tab.</p>';
      _fillKidNameLists(data.kids);
      refreshJoinRequests();
    }

    const target = document.getElementById(isKid ? "walletDisplay" : "kids");
    if (target) target.innerHTML = html;
  } catch (e) {
    logError('refreshState', e);
    if (!quiet) setStatus("Error loading wallet: " + store.friendlyError(e));
  }
}

/** Suggest kid names in the parent's name inputs. */
function _fillKidNameLists(kids) {
  const dl = document.getElementById('kidNameList');
  if (dl) dl.innerHTML = kids.map(k => `<option value="${esc(k.name)}"></option>`).join('');
}

/* ---- Join requests (parents) -------------------------------- */

export async function refreshJoinRequests() {
  const box = document.getElementById('joinRequests');
  const card = document.getElementById('joinRequestsCard');
  if (!box) return;
  try {
    const reqs = await store.loadJoinRequests();
    state.joinRequests = reqs;
    card?.classList.toggle('hidden', reqs.length === 0);
    box.innerHTML = reqs.map(r => `
      <div class="kid">
        <b>${esc(r.name)}</b> <span style="font-size:11px; color:#8aa0b6;">${esc(r.email)}</span>
        <div style="margin-top:8px;">
          <button onclick="approveJoin('${esc(r.uid)}', 'kid')" style="padding:6px 12px; font-size:11px; margin-right:4px;">Approve as kid</button>
          <button onclick="approveJoin('${esc(r.uid)}', 'admin')" style="padding:6px 12px; font-size:11px; margin-right:4px;">Approve as parent</button>
          <button onclick="denyJoin('${esc(r.uid)}')" style="padding:6px 12px; font-size:11px; background:#fb7185; border-color:#fb7185; color:white;">Deny</button>
        </div>
      </div>`).join('');
  } catch (e) {
    logError('refreshJoinRequests', e);
  }
}

/* ---- Purchase history -------------------------------------- */

export async function viewHistory(kidUid) {
  logClick('viewHistory', 'purchase_history_view', { kidUid });
  try {
    const history = await store.loadHistory(kidUid);
    logEvent('history_load_success', { kidUid, historyCount: history.length });
    const histHtml = history.map(h => {
      const date = h.ms ? new Date(h.ms).toLocaleString() : '';
      const amt = h.amount_gb === null ? '' : ` ${h.amount_gb > 0 ? '+' : ''}${h.amount_gb.toFixed(2)} GB$`;
      return `<div style="font-size:11px; padding:4px; border-bottom:1px solid #223146;">
        ${esc(date)}: ${esc(h.label)}${amt} (${esc(String(h.type).toLowerCase())})
      </div>`;
    }).join("");
    const view = document.getElementById(state.currentUser?.role === 'kid' ? "historyView" : "parentHistoryView");
    if (!view) return;
    view.innerHTML = `<h3>History</h3>${histHtml || "Nothing yet"}`;
    view.classList.remove("hidden");
    view.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    logError('viewHistory', e);
    setStatus("Error loading history: " + store.friendlyError(e));
  }
}
