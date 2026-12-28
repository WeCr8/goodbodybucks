/**
 * store.js — Firestore data layer (replaces the old /api Flask server).
 *
 * Every action reads what it needs inside a Firestore transaction, builds its
 * writes with tx.js, and commits them. firestore.rules enforces who may do
 * what, so a modified client still cannot move money it should not.
 * Depends on: firebase compat SDK (CDN), config.js, state.js, tx.js, catalog-defaults.js
 */

import { state } from './state.js';
import { auth, firebaseConfig, useEmulators } from './config.js';
import * as tx from './tx.js';
import { catalogToConfig, centsToGb, toCents } from './catalog-defaults.js';

const db = () => firebase.firestore();
const ref = path => db().doc(path);
const newId = coll => db().collection(coll).doc().id;
const fid = () => { if (!state.familyId) throw new Error('No family selected'); return state.familyId; };
const uid = () => { const u = auth.currentUser; if (!u) throw new Error('Please sign in'); return u.uid; };

const tsMillis = v => (v && typeof v.toMillis === 'function') ? v.toMillis() : null;
const isTs = v => !!v && typeof v.toMillis === 'function';

/** Turn tx.js write descriptors into SDK calls (in a transaction or batch). */
function apply(t, writes) {
  const conv = data => {
    const out = {};
    for (const [k, v] of Object.entries(data)) out[k] = v === tx.SERVER_TS ? firebase.firestore.FieldValue.serverTimestamp() : v;
    return out;
  };
  for (const w of writes) {
    const r = ref(w.path);
    if (w.op === 'delete') t.delete(r);
    else if (w.op === 'update') t.update(r, conv(w.data));
    else t.set(r, conv(w.data)); // 'create' and 'set'
  }
}

async function commitBatch(writes) {
  if (!writes.length) return;
  const b = db().batch();
  apply(b, writes);
  await b.commit();
}

/** Run read-modify-write; `build(get)` returns the writes. */
function runTx(build) {
  return db().runTransaction(async t => {
    const get = async path => { const s = await t.get(ref(path)); return s.exists ? s.data() : null; };
    const writes = await build(get);
    apply(t, writes);
    return writes;
  });
}

const sessionView = s => ({ ...(s || {}), startMs: tsMillis(s?.startTs) });

export function friendlyError(e) {
  if (e instanceof tx.TxError) return e.message;
  if (e?.code === 'permission-denied') return 'Not allowed (permission denied)';
  if (e?.code === 'unavailable') return 'Offline. Check your connection and try again.';
  return e?.message || String(e);
}

/* ---- family resolution / setup ------------------------------ */

/** Find the family this user belongs to. Returns { familyId, role, name } or null. */
export async function resolveMembership(user, hintFamilyId = '') {
  const candidates = [];
  if (hintFamilyId) candidates.push(hintFamilyId);
  try {
    const p = await ref(tx.userPath(user.uid)).get();
    if (p.exists && p.data().familyId && !candidates.includes(p.data().familyId)) candidates.push(p.data().familyId);
  } catch (_) { /* no pointer */ }
  for (const f of candidates) {
    try {
      const m = await ref(tx.memberPath(f, user.uid)).get();
      if (m.exists) return { familyId: f, role: m.data().role, name: m.data().name };
    } catch (_) { /* not a member of this one */ }
  }
  return null;
}

export async function rememberFamily(user, familyId) {
  try { await commitBatch([tx.userPointerWrite(user.uid, familyId)]); } catch (_) { /* non-fatal */ }
}

export async function createFamily(user, familyName) {
  const familyId = newId('families');
  await commitBatch(tx.createFamilyWrites({
    fid: familyId, uid: user.uid, familyName,
    displayName: user.displayName || user.email?.split('@')[0] || 'Parent',
  }));
  return familyId;
}

export async function requestToJoin(user, familyId, name) {
  try {
    await commitBatch([tx.joinRequestWrite({ fid: familyId, uid: user.uid, name: name || user.displayName || user.email?.split('@')[0] || 'Member', email: user.email || '' })]);
  } catch (e) {
    // Already asked? (create on an existing request is denied) — check before reporting.
    const r = await ref(tx.joinPath(familyId, user.uid)).get().catch(() => null);
    if (r?.exists) return 'already';
    throw e;
  }
  return 'sent';
}

/** Parent-only upkeep on entry: upgrade the catalog of older family docs. */
export async function ensureFamilyReady() {
  await runTx(async get => tx.ensureCatalogWrites({ fid: fid(), family: await get(tx.famPath(fid())) }));
}

/* ---- reads -------------------------------------------------- */

export async function loadCatalogConfig() {
  const snap = await ref(tx.famPath(fid())).get();
  const fam = snap.exists ? snap.data() : {};
  state.family = { name: fam.name, ownerUid: fam.ownerUid || '' };
  state.catalogMap = fam.catalogVersion === 2 && fam.catalog ? fam.catalog : null;
  return catalogToConfig(state.catalogMap || undefined);
}

function kidView(id, member, wallet, session, now) {
  const s = sessionView(session);
  const w = wallet || {};
  const cents = Number.isInteger(w.balanceCents) ? w.balanceCents : toCents(w.balanceGb ?? 0);
  return {
    kid_user_id: id,
    name: member?.name || id,
    balance_cents: cents,
    balance_gb: centsToGb(cents),
    minutes: tx.remainingMinutes(w, s, now),
    stored_minutes: Math.trunc(w.minutes || 0),
    locked: !!w.locked,
    session: { active: !!s.active, mode: s.mode || null, start_ts: s.startMs ? Math.floor(s.startMs / 1000) : null },
    _wallet: w, _session: s,
  };
}

/**
 * Same shape the old GET /api/state returned: { kids: [...] }.
 * Parents get every kid (and legacy docs are normalized on the way);
 * kids get only themselves.
 */
export async function loadState() {
  const f = fid(); const me = uid(); const now = Date.now();
  if (state.currentUser?.role === 'kid') {
    const [m, w, s] = await Promise.all([tx.memberPath(f, me), tx.walletPath(f, me), tx.sessionPath(f, me)].map(p => ref(p).get()));
    return { kids: m.exists ? [kidView(me, m.data(), w.data(), s.data(), now)] : [] };
  }
  const members = await db().collection(`families/${f}/members`).where('role', '==', 'kid').get();
  const kids = await Promise.all(members.docs.map(async d => {
    const [w, s] = await Promise.all([ref(tx.walletPath(f, d.id)).get(), ref(tx.sessionPath(f, d.id)).get()]);
    let wallet = w.data(); let session = s.data();
    const sessionValid = !!session && (!session.active || isTs(session.startTs)) && Object.keys(session).every(k => ['active', 'mode', 'startTs', 'endTs', 'updatedTs'].includes(k));
    const fixes = tx.normalizeKidWrites({ fid: f, kidUid: d.id, wallet, session, sessionValid });
    if (fixes.length) {
      try {
        await commitBatch(fixes);
        [wallet, session] = await Promise.all([ref(tx.walletPath(f, d.id)).get(), ref(tx.sessionPath(f, d.id)).get()]).then(r => r.map(x => x.data()));
      } catch (_) { /* show as-is */ }
    }
    return kidView(d.id, d.data(), wallet, session, now);
  }));
  kids.sort((a, b) => a.name.localeCompare(b.name));
  state.kidsCache = kids;
  return { kids };
}

export async function loadJoinRequests() {
  const q = await db().collection(`families/${fid()}/joinRequests`).get();
  return q.docs.map(d => d.data());
}

/** Purchases + earnings/penalties for one kid, newest first. */
export async function loadHistory(kidUid) {
  const f = fid();
  const [p, l] = await Promise.all([
    db().collection(`families/${f}/purchases`).where('kidUid', '==', kidUid).get(),
    db().collection(`families/${f}/ledger`).where('targetUid', '==', kidUid).get().catch(() => ({ docs: [] })),
  ]);
  const rows = [
    ...p.docs.map(d => { const x = d.data(); return { ms: tsMillis(x.ts) ?? (x.ts * 1000 || 0), label: x.label, amount_gb: -centsToGb(x.costCents ?? toCents(x.costGb)), type: x.type }; }),
    ...l.docs.map(d => { const x = d.data(); const dc = x.payload?.delta_cents; return { ms: tsMillis(x.ts) ?? (x.ts * 1000 || 0), label: x.payload?.label || x.type, amount_gb: Number.isInteger(dc) ? centsToGb(dc) : null, type: x.type }; }),
  ];
  return rows.sort((a, b) => b.ms - a.ms).slice(0, 100);
}

/* ---- kid actions -------------------------------------------- */

export async function purchase(type, itemId) {
  const f = fid(); const me = uid();
  const purchaseId = newId(`families/${f}/purchases`);
  await runTx(async get => {
    const fam = await get(tx.famPath(f));
    if (!(fam?.catalogVersion === 2 && fam.catalog)) throw new tx.TxError('Menus need a quick update. Ask a parent to open GB$ once.');
    return tx.purchaseWrites({ fid: f, kidUid: me, wallet: await get(tx.walletPath(f, me)), catalog: fam.catalog, type, itemId, purchaseId });
  });
}

export async function startSession(mode) {
  const f = fid(); const me = uid();
  await runTx(async get => tx.startSessionWrites({ fid: f, kidUid: me, wallet: await get(tx.walletPath(f, me)), session: sessionView(await get(tx.sessionPath(f, me))), mode }));
}

/** Kid stops own session. Retries with one extra minute (max twice) if this device's clock runs behind. */
export async function stopOwnSession() {
  const f = fid(); const me = uid();
  for (let extra = 0; extra <= 2; extra++) {
    try {
      await runTx(async get => tx.stopSessionWrites({ fid: f, kidUid: me, wallet: await get(tx.walletPath(f, me)), session: sessionView(await get(tx.sessionPath(f, me))), nowMs: Date.now(), extraMinutes: extra }));
      return;
    } catch (e) {
      if (e?.code !== 'permission-denied' || extra === 2) throw e;
    }
  }
}

/* ---- parent actions ----------------------------------------- */

const ledgerId = () => newId(`families/${fid()}/ledger`);

export function kidByName(name) {
  const n = String(name || '').trim().toLowerCase();
  return (state.kidsCache || []).find(k => k.name.toLowerCase() === n || k.kid_user_id === String(name || '').trim()) || null;
}

async function requireKid(nameOrUid) {
  if (!state.kidsCache) await loadState();
  const k = kidByName(nameOrUid);
  if (!k) throw new tx.TxError(`No kid named "${nameOrUid}" in this family`);
  return k;
}

export async function adjustBalance(kidUid, deltaCents, type, payload = {}) {
  const f = fid(); const me = uid();
  await runTx(async get => tx.adjustBalanceWrites({ fid: f, actorUid: me, kidUid, wallet: await get(tx.walletPath(f, kidUid)), deltaCents, type, payload, ledgerId: ledgerId() }));
}

export async function reward(kidName, actionId) {
  const k = await requireKid(kidName);
  const item = state.catalogMap?.rewards?.[actionId];
  if (!item) throw new tx.TxError('Unknown reward');
  await adjustBalance(k.kid_user_id, item.deltaCents, 'REWARD', { action_id: actionId, label: item.label });
}

export async function moneyConsequence(kidName, consequenceId, note = '') {
  const k = await requireKid(kidName);
  const item = state.catalogMap?.money_consequences?.[consequenceId];
  if (!item) throw new tx.TxError('Unknown money consequence');
  await adjustBalance(k.kid_user_id, item.deltaCents, 'CONSEQUENCE_MONEY', { consequence_id: consequenceId, label: item.label, note: String(note).slice(0, 120) });
}

/** amounts: { "Kid name": GB$ amount } — positive amounts only (same as the old API). */
export async function dailyAllotment(amounts) {
  if (!amounts || typeof amounts !== 'object' || Array.isArray(amounts)) throw new tx.TxError('Allotment must be a JSON object like { "Kid": 12 }');
  await loadState();
  const applied = []; const skipped = [];
  for (const [name, amt] of Object.entries(amounts)) {
    const cents = toCents(amt);
    const k = kidByName(name);
    if (!k || cents <= 0) { skipped.push(name); continue; }
    await adjustBalance(k.kid_user_id, cents, 'DAILY_ALLOTMENT', { label: 'Daily allotment' });
    applied.push({ kid: k.name, amount: centsToGb(cents) });
  }
  return { applied, skipped };
}

export async function timeConsequence(kidName, consequenceId, note = '') {
  const k = await requireKid(kidName);
  const item = state.catalogMap?.time_consequences?.[consequenceId];
  if (!item) throw new tx.TxError('Unknown time consequence');
  const f = fid(); const me = uid();
  await runTx(async get => tx.timeConsequenceWrites({
    fid: f, actorUid: me, kidUid: k.kid_user_id,
    wallet: await get(tx.walletPath(f, k.kid_user_id)), session: sessionView(await get(tx.sessionPath(f, k.kid_user_id))),
    consequence: { id: consequenceId, ...item }, nowMs: Date.now(), note, ledgerId: ledgerId(),
  }));
}

export async function parentStopSession(kidUid) {
  const f = fid(); const me = uid();
  await runTx(async get => tx.parentStopWrites({ fid: f, actorUid: me, kidUid, wallet: await get(tx.walletPath(f, kidUid)), session: sessionView(await get(tx.sessionPath(f, kidUid))), nowMs: Date.now(), ledgerId: ledgerId() }));
}

export async function resetKid(nameOrUid, { balanceGb = 0, minutes = 0, locked = false } = {}) {
  const k = await requireKid(nameOrUid);
  await commitBatch(tx.resetKidWrites({ fid: fid(), actorUid: uid(), kidUid: k.kid_user_id, name: k.name, balanceCents: toCents(balanceGb), minutes, locked, ledgerId: ledgerId() }));
  return k;
}

export async function removeMember(nameOrUid) {
  const f = fid(); const me = uid();
  const target = kidByName(nameOrUid)?.kid_user_id || String(nameOrUid).trim();
  await runTx(async get => tx.removeMemberWrites({ fid: f, actorUid: me, uid: target, member: await get(tx.memberPath(f, target)), ownerUid: (await get(tx.famPath(f)))?.ownerUid || '', ledgerId: ledgerId() }));
}

export async function addMemberByUid(memberUid, name, role) {
  const f = fid();
  const existing = await ref(tx.memberPath(f, memberUid)).get();
  if (existing.exists) throw new tx.TxError('That person is already in this family');
  await commitBatch(tx.addMemberWrites({ fid: f, actorUid: uid(), uid: memberUid, name, role, ledgerId: ledgerId() }));
}

export async function approveJoin(request, role) {
  await commitBatch(tx.approveJoinWrites({ fid: fid(), actorUid: uid(), request, role, ledgerId: ledgerId() }));
}

export async function denyJoin(requestUid) {
  await ref(tx.joinPath(fid(), requestUid)).delete();
}

/**
 * Create a kid sign-in (name + PIN) without signing the parent out:
 * a second Firebase app instance creates the account, then the parent
 * writes the membership. Returns { uid, email, name, existed }.
 */
export async function createKid(name, pin) {
  const f = fid();
  const cleanName = tx.cleanName(name);
  const email = tx.kidEmail(cleanName, f);
  if (!pin || String(pin).length < 6) throw new tx.TxError('PIN must be at least 6 characters');

  const app2 = firebase.apps.find(a => a.name === 'gbKidCreator') || firebase.initializeApp(firebaseConfig, 'gbKidCreator');
  const a2 = app2.auth();
  if (useEmulators && !a2.emulatorConfig) a2.useEmulator('http://127.0.0.1:9099');
  await a2.setPersistence(firebase.auth.Auth.Persistence.NONE);
  let cred;
  try {
    cred = await a2.createUserWithEmailAndPassword(email, String(pin));
    try { await cred.user.updateProfile({ displayName: cleanName }); } catch (_) {}
  } catch (e) {
    if (e.code !== 'auth/email-already-in-use') throw e;
    try { cred = await a2.signInWithEmailAndPassword(email, String(pin)); }
    catch (_) { throw new tx.TxError(`An account for "${cleanName}" already exists with a different PIN.`); }
  }
  const kidUid = cred.user.uid;
  await a2.signOut();

  const existing = await ref(tx.memberPath(f, kidUid)).get();
  if (existing.exists) return { uid: kidUid, email, name: cleanName, existed: true };
  await commitBatch(tx.addMemberWrites({ fid: f, actorUid: uid(), uid: kidUid, name: cleanName, role: 'kid', ledgerId: ledgerId() }));
  return { uid: kidUid, email, name: cleanName, existed: false };
}
