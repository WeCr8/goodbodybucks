/**
 * tx.js — Pure write builders for every GB$ action.
 *
 * No Firebase and no DOM here: each builder checks the business rules and
 * returns a list of writes ({ op, path, data }). store.js applies them with
 * the Firebase SDK inside a transaction; the rules tests apply the exact same
 * writes to the Firestore emulator over REST. firestore.rules re-checks every
 * write server-side, so these checks are for friendly errors, not security.
 *
 * op: 'create' (must not exist) | 'set' (overwrite) | 'update' (merge listed
 * top-level fields, doc must exist) | 'delete'.
 * SERVER_TS marks a field the backend fills with request time.
 */

import { CATALOG_VERSION, defaultCatalog, buildCatalog, toCents } from './catalog-defaults.js';

export const SERVER_TS = Object.freeze({ __serverTs: true });
export const MAX_BALANCE_CENTS = 100000000; // GB$ 1,000,000.00
export const MAX_MINUTES = 100000;
export const SESSION_MODES = ['tablet', 'game', 'screen', 'tv'];
export const NAME_MAX = 40;

/* ---- paths -------------------------------------------------- */
export const famPath      = fid       => `families/${fid}`;
export const memberPath   = (fid, u)  => `families/${fid}/members/${u}`;
export const walletPath   = (fid, u)  => `families/${fid}/wallets/${u}`;
export const sessionPath  = (fid, u)  => `families/${fid}/sessions/${u}`;
export const purchasePath = (fid, id) => `families/${fid}/purchases/${id}`;
export const ledgerPath   = (fid, id) => `families/${fid}/ledger/${id}`;
export const joinPath     = (fid, u)  => `families/${fid}/joinRequests/${u}`;
export const userPath     = u         => `users/${u}`;

/* ---- helpers ------------------------------------------------ */
export class TxError extends Error {}
const fail = msg => { throw new TxError(msg); };

export function cleanName(name) {
  const n = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!n) fail('Name required');
  return n.slice(0, NAME_MAX);
}

/** Kid sign-in email used for parent-created kid accounts. */
export function kidEmail(name, familyId) {
  const slug = String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!slug) fail('Name must contain letters or numbers');
  return `${slug}.${String(familyId).toLowerCase()}@gbucks.local`;
}

/** Charge per started minute (matches math.ceil in firestore.rules). */
export function elapsedMinutes(startMs, nowMs) {
  if (!startMs) return 0;
  return Math.max(0, Math.ceil((nowMs - startMs) / 60000));
}

/** Minutes left right now: stored minutes minus the running session. */
export function remainingMinutes(wallet, session, nowMs) {
  const m = Math.trunc(wallet?.minutes || 0);
  if (!session?.active || !session.startMs) return m;
  return Math.max(0, m - elapsedMinutes(session.startMs, nowMs));
}

export function isNormalizedWallet(w) {
  if (!w) return false;
  const allowed = ['balanceCents', 'minutes', 'locked', 'updatedTs', 'lastTxId'];
  return Number.isInteger(w.balanceCents) && Number.isInteger(w.minutes) && typeof w.locked === 'boolean'
    && Object.keys(w).every(k => allowed.includes(k));
}

const clampBalance = c => Math.min(MAX_BALANCE_CENTS, Math.max(0, Math.round(c)));
const clampMinutes = m => Math.min(MAX_MINUTES, Math.max(0, Math.trunc(m)));

export const newWallet = () => ({ balanceCents: 0, minutes: 0, locked: false, updatedTs: SERVER_TS });
export const idleSession = () => ({ active: false, mode: null, startTs: null, endTs: null, updatedTs: SERVER_TS });

export function ledgerWrite(fid, id, actorUid, targetUid, type, payload = {}) {
  return { op: 'create', path: ledgerPath(fid, id), data: { actorUid, targetUid: targetUid || '', type, payload, ts: SERVER_TS } };
}

/* ---- family ------------------------------------------------- */

export function createFamilyWrites({ fid, uid, familyName, displayName }) {
  return [
    { op: 'create', path: famPath(fid), data: { name: cleanName(familyName).slice(0, 60), ownerUid: uid, createdTs: SERVER_TS, catalog: defaultCatalog(), catalogVersion: CATALOG_VERSION } },
    { op: 'create', path: memberPath(fid, uid), data: { uid, name: cleanName(displayName || 'Parent'), role: 'admin', createdTs: SERVER_TS } },
    { op: 'set', path: userPath(uid), data: { familyId: fid, updatedTs: SERVER_TS } },
  ];
}

/** One-time upgrade of an older family doc (legacy `config` lists) to the cents catalog. */
export function ensureCatalogWrites({ fid, family }) {
  if (family?.catalogVersion === CATALOG_VERSION && family.catalog) return [];
  return [{ op: 'update', path: famPath(fid), data: { catalog: buildCatalog(family?.config || {}), catalogVersion: CATALOG_VERSION, updatedTs: SERVER_TS } }];
}

export function userPointerWrite(uid, fid) {
  return { op: 'set', path: userPath(uid), data: { familyId: fid, updatedTs: SERVER_TS } };
}

/** Normalize a legacy wallet/session (balanceGb floats, int timestamps) so rules can check it. */
export function normalizeKidWrites({ fid, kidUid, wallet, session, sessionValid }) {
  const out = [];
  if (!isNormalizedWallet(wallet)) {
    const cents = Number.isInteger(wallet?.balanceCents) ? wallet.balanceCents : toCents(wallet?.balanceGb ?? 0);
    out.push({ op: 'set', path: walletPath(fid, kidUid), data: { balanceCents: clampBalance(cents), minutes: clampMinutes(Number(wallet?.minutes) || 0), locked: !!wallet?.locked, updatedTs: SERVER_TS } });
  }
  if (!sessionValid) out.push({ op: 'set', path: sessionPath(fid, kidUid), data: idleSession() });
  return out;
}

/* ---- members ------------------------------------------------ */

export function addMemberWrites({ fid, actorUid, uid, name, role, ledgerId }) {
  if (!uid || !/^[A-Za-z0-9_-]{1,128}$/.test(uid)) fail('Valid user ID required');
  if (!['admin', 'kid'].includes(role)) fail('Role must be kid or admin');
  const n = cleanName(name);
  const writes = [{ op: 'set', path: memberPath(fid, uid), data: { uid, name: n, role, createdTs: SERVER_TS } }];
  if (role === 'kid') {
    writes.push({ op: 'set', path: walletPath(fid, uid), data: newWallet() });
    writes.push({ op: 'set', path: sessionPath(fid, uid), data: idleSession() });
  }
  writes.push(userPointerWrite(uid, fid));
  writes.push(ledgerWrite(fid, ledgerId, actorUid, uid, role === 'kid' ? 'ADD_KID' : 'ADD_PARENT', { name: n, role }));
  return writes;
}

export function joinRequestWrite({ fid, uid, name, email }) {
  return { op: 'create', path: joinPath(fid, uid), data: { uid, name: cleanName(name), email: String(email || '').slice(0, 200), ts: SERVER_TS } };
}

export function approveJoinWrites({ fid, actorUid, request, role, ledgerId }) {
  return [
    ...addMemberWrites({ fid, actorUid, uid: request.uid, name: request.name, role, ledgerId }),
    { op: 'delete', path: joinPath(fid, request.uid) },
  ];
}

export function removeMemberWrites({ fid, actorUid, uid, member, ownerUid, ledgerId }) {
  if (!member) fail('Member not found');
  if (uid === ownerUid) fail('The family owner cannot be removed');
  if (uid === actorUid) fail('You cannot remove yourself');
  return [
    { op: 'delete', path: memberPath(fid, uid) },
    { op: 'delete', path: walletPath(fid, uid) },
    { op: 'delete', path: sessionPath(fid, uid) },
    ledgerWrite(fid, ledgerId, actorUid, uid, 'REMOVE_MEMBER', { name: member.name || uid, role: member.role || 'unknown' }),
  ];
}

/* ---- kid actions -------------------------------------------- */

export function purchaseWrites({ fid, kidUid, wallet, catalog, type, itemId, purchaseId }) {
  if (!['screen', 'food'].includes(type)) fail('Unknown purchase type');
  const item = catalog?.[type]?.[itemId];
  if (!item) fail(type === 'screen' ? 'Unknown package' : 'Unknown food item');
  if (!isNormalizedWallet(wallet)) fail('Wallet needs a quick update. Ask a parent to open GB$ once.');
  if (type === 'screen' && wallet.locked) fail('Screens locked for today');
  const cost = item.costCents;
  if (!Number.isInteger(cost) || cost <= 0) fail('Item has no valid price');
  if (wallet.balanceCents < cost) fail('Not enough GB$');
  const minutes = type === 'screen' ? Math.trunc(item.minutes || 0) : 0;
  if (wallet.minutes + minutes > MAX_MINUTES) fail('Too many minutes saved up');
  return [
    { op: 'create', path: purchasePath(fid, purchaseId), data: { kidUid, type, itemId, label: item.label, category: item.category || '', costCents: cost, minutes, ts: SERVER_TS } },
    { op: 'update', path: walletPath(fid, kidUid), data: { balanceCents: wallet.balanceCents - cost, minutes: wallet.minutes + minutes, lastTxId: purchaseId, updatedTs: SERVER_TS } },
  ];
}

export function startSessionWrites({ fid, kidUid, wallet, session, mode }) {
  if (!SESSION_MODES.includes(mode)) fail('Unknown mode');
  if (wallet?.locked) fail('Screens locked for today');
  if (!(wallet?.minutes > 0)) fail('No minutes available');
  if (session?.active) fail('Session already running');
  return [{ op: 'update', path: sessionPath(fid, kidUid), data: { active: true, mode, startTs: SERVER_TS, endTs: null, updatedTs: SERVER_TS } }];
}

/**
 * Stop a running session and charge the minutes used.
 * `extraMinutes` lets the client charge one more minute when its clock runs
 * behind the server (rules reject an under-charge).
 */
export function stopSessionWrites({ fid, kidUid, wallet, session, nowMs, extraMinutes = 0 }) {
  if (!session?.active) fail('No active session');
  const used = elapsedMinutes(session.startMs, nowMs) + extraMinutes;
  return [
    { op: 'update', path: sessionPath(fid, kidUid), data: { active: false, endTs: SERVER_TS, updatedTs: SERVER_TS } },
    { op: 'update', path: walletPath(fid, kidUid), data: { minutes: Math.max(0, Math.trunc(wallet?.minutes || 0) - used), updatedTs: SERVER_TS } },
  ];
}

/* ---- parent actions ----------------------------------------- */

/** Add or remove GB$ (reward, allotment, money consequence). Balance never goes below 0. */
export function adjustBalanceWrites({ fid, actorUid, kidUid, wallet, deltaCents, type, payload = {}, ledgerId }) {
  if (!Number.isInteger(deltaCents)) fail('Amount must be in whole cents');
  if (!isNormalizedWallet(wallet)) fail('Wallet not ready');
  const next = clampBalance(wallet.balanceCents + deltaCents);
  return [
    { op: 'update', path: walletPath(fid, kidUid), data: { balanceCents: next, updatedTs: SERVER_TS } },
    ledgerWrite(fid, ledgerId, actorUid, kidUid, type, { ...payload, delta_cents: deltaCents }),
  ];
}

export function timeConsequenceWrites({ fid, actorUid, kidUid, wallet, session, consequence, nowMs, note = '', ledgerId }) {
  const c = consequence;
  if (!c) fail('Unknown time consequence');
  let minutes = remainingMinutes(wallet, session, nowMs);
  let locked = !!wallet?.locked;
  if ('delta_minutes' in c) minutes = minutes + Math.trunc(c.delta_minutes);
  if ('set_minutes' in c) minutes = Math.trunc(c.set_minutes);
  if ('lock' in c) locked = !!c.lock;
  minutes = clampMinutes(minutes);

  const writes = [{ op: 'update', path: walletPath(fid, kidUid), data: { minutes, locked, updatedTs: SERVER_TS } }];
  if (session?.active) {
    const end = c.id === 'end_session' || c.id === 'lock_day' || locked || minutes === 0;
    writes.push(end
      ? { op: 'update', path: sessionPath(fid, kidUid), data: { active: false, endTs: SERVER_TS, updatedTs: SERVER_TS } }
      // Keep running, but restart the clock: wallet minutes now already reflect time used.
      : { op: 'update', path: sessionPath(fid, kidUid), data: { startTs: SERVER_TS, updatedTs: SERVER_TS } });
  }
  writes.push(ledgerWrite(fid, ledgerId, actorUid, kidUid, 'CONSEQUENCE_TIME', { consequence_id: c.id, label: c.label || '', note: String(note).slice(0, 120) }));
  return writes;
}

export function resetKidWrites({ fid, actorUid, kidUid, name, balanceCents = 0, minutes = 0, locked = false, ledgerId }) {
  const bal = clampBalance(Math.round(Number(balanceCents) || 0));
  const min = clampMinutes(Number(minutes) || 0);
  return [
    { op: 'set', path: walletPath(fid, kidUid), data: { balanceCents: bal, minutes: min, locked: !!locked, updatedTs: SERVER_TS } },
    { op: 'set', path: sessionPath(fid, kidUid), data: idleSession() },
    ledgerWrite(fid, ledgerId, actorUid, kidUid, 'RESET_KID', { name: name || '', balance_cents: bal, minutes: min, locked: !!locked }),
  ];
}

/** Parent stops a kid's session, charging the time used so far. */
export function parentStopWrites({ fid, actorUid, kidUid, wallet, session, nowMs, ledgerId }) {
  if (!session?.active) fail('No active session');
  return [
    { op: 'update', path: sessionPath(fid, kidUid), data: { active: false, endTs: SERVER_TS, updatedTs: SERVER_TS } },
    { op: 'update', path: walletPath(fid, kidUid), data: { minutes: remainingMinutes(wallet, session, nowMs), updatedTs: SERVER_TS } },
    ledgerWrite(fid, ledgerId, actorUid, kidUid, 'SESSION_STOP', { stopped_by: actorUid }),
  ];
}
