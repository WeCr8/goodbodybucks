// Firestore rules tests for GB$ (allowed + denied cases).
// Run with the emulator up:  FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node --test tests/rules/
// or via:                    npm run test:rules   (uses firebase emulators:exec)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { commit, getDoc, query, loadRules, clearData } from './emu.mjs';
import * as tx from '../../public/js/tx.js';
import { defaultCatalog } from '../../public/js/catalog-defaults.js';

const RULES = fileURLToPath(new URL('../../firestore.rules', import.meta.url));
const F = 'famA', G = 'famB';
const P = 'parentA', P2 = 'parentA2', K = 'kidA', K2 = 'kidA2', Q = 'parentB', QK = 'kidB', X = 'stranger';
let n = 0;
const id = p => `${p}${Date.now()}${n++}`;

async function walletOf(fid, uid) { return (await getDoc('owner', tx.walletPath(fid, uid))).data; }
async function sessionOf(fid, uid) {
  const s = (await getDoc('owner', tx.sessionPath(fid, uid))).data;
  return { ...s, startMs: s?.startTs?.toMillis ? s.startTs.toMillis() : null };
}
const allow = async (p, msg) => { const r = await p; assert.equal(r.ok, true, `${msg} should be ALLOWED: ${r.status} ${r.error}`); return r; };
const deny = async (p, msg) => { const r = await p; assert.equal(r.ok, false, `${msg} should be DENIED`); return r; };
const catalog = defaultCatalog();

before(async () => {
  await loadRules(RULES);
  await clearData();
  // Family A: built through the app's own write builders.
  await allow(commit(P, tx.createFamilyWrites({ fid: F, uid: P, familyName: 'Alpha', displayName: 'Pat' })), 'owner creates family');
  await allow(commit(P, tx.addMemberWrites({ fid: F, actorUid: P, uid: K, name: 'Kim', role: 'kid', ledgerId: id('l') })), 'parent adds kid');
  await allow(commit(P, tx.addMemberWrites({ fid: F, actorUid: P, uid: K2, name: 'Lee', role: 'kid', ledgerId: id('l') })), 'parent adds second kid');
  // Family B
  await allow(commit(Q, tx.createFamilyWrites({ fid: G, uid: Q, familyName: 'Beta', displayName: 'Quinn' })), 'other owner creates family');
  await allow(commit(Q, tx.addMemberWrites({ fid: G, actorUid: Q, uid: QK, name: 'Bo', role: 'kid', ledgerId: id('l') })), 'other parent adds kid');
});

test('family creation is owner-only and cannot claim a family for someone else', async () => {
  await deny(commit(X, [{ op: 'create', path: tx.famPath('famX'), data: { name: 'X', ownerUid: P, createdTs: tx.SERVER_TS, catalog: {} } }]), 'family with someone else as owner');
  await deny(commit(X, [{ op: 'create', path: tx.memberPath(F, X), data: { uid: X, name: 'Sneaky', role: 'admin', createdTs: tx.SERVER_TS } }]), 'stranger makes self parent of existing family');
  await deny(commit(null, tx.createFamilyWrites({ fid: 'famAnon', uid: 'anon', familyName: 'Anon', displayName: 'A' })), 'signed-out family create');
});

test('no cross-family access', async () => {
  await deny(getDoc(X, tx.famPath(F)), 'stranger reads family');
  await deny(getDoc(X, tx.walletPath(F, K)), 'stranger reads wallet');
  await deny(getDoc(Q, tx.walletPath(F, K)), 'other family parent reads wallet');
  await deny(query(Q, tx.famPath(F), 'members'), 'other family parent lists members');
  const w = await walletOf(F, K);
  await deny(commit(Q, tx.adjustBalanceWrites({ fid: F, actorUid: Q, kidUid: K, wallet: w, deltaCents: 5000, type: 'REWARD', ledgerId: id('l') })), 'other family parent rewards kid');
  await deny(commit(QK, tx.purchaseWrites({ fid: F, kidUid: QK, wallet: { ...w, balanceCents: 5000 }, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') })), 'kid of other family buys in family A');
  await allow(getDoc(P, tx.famPath(F)), 'parent reads own family');
});

test('parent rewards, allotments and consequences', async () => {
  let w = await walletOf(F, K);
  await allow(commit(P, tx.adjustBalanceWrites({ fid: F, actorUid: P, kidUid: K, wallet: w, deltaCents: 1000, type: 'REWARD', ledgerId: id('l') })), 'parent reward');
  w = await walletOf(F, K);
  assert.equal(w.balanceCents, 1000);
  await deny(commit(P, [{ op: 'update', path: tx.walletPath(F, K), data: { balanceCents: -5, updatedTs: tx.SERVER_TS } }]), 'negative balance');
  await deny(commit(P, [{ op: 'update', path: tx.walletPath(F, K), data: { balanceCents: 10.5, updatedTs: tx.SERVER_TS } }]), 'fractional cents');
  await deny(commit(P, [{ op: 'update', path: tx.walletPath(F, K), data: { balanceCents: 200000000, updatedTs: tx.SERVER_TS } }]), 'balance over cap');
  await deny(commit(P, [{ op: 'update', path: tx.walletPath(F, K), data: { hacked: true, updatedTs: tx.SERVER_TS } }]), 'unknown wallet field');
  const s = await sessionOf(F, K);
  const c = catalog.time_consequences.minus5;
  await allow(commit(P, tx.timeConsequenceWrites({ fid: F, actorUid: P, kidUid: K, wallet: w, session: s, consequence: { id: 'minus5', ...c }, nowMs: Date.now(), ledgerId: id('l') })), 'time consequence');
  await allow(commit(P, tx.resetKidWrites({ fid: F, actorUid: P, kidUid: K, name: 'Kim', balanceCents: 2000, minutes: 0, ledgerId: id('l') })), 'reset kid');
  assert.equal((await walletOf(F, K)).balanceCents, 2000);
});

test('kid reads only their own wallet, session and history', async () => {
  await allow(getDoc(K, tx.walletPath(F, K)), 'kid reads own wallet');
  await allow(getDoc(K, tx.sessionPath(F, K)), 'kid reads own session');
  await deny(getDoc(K, tx.walletPath(F, K2)), 'kid reads sibling wallet');
  await deny(query(K, tx.famPath(F), 'wallets'), 'kid lists all wallets');
  await allow(query(K, tx.famPath(F), 'purchases', { kidUid: K }), 'kid queries own purchases');
  await deny(query(K, tx.famPath(F), 'purchases'), 'kid queries all purchases');
  await deny(query(K, tx.famPath(F), 'purchases', { kidUid: K2 }), 'kid queries sibling purchases');
  await allow(query(K, tx.famPath(F), 'ledger', { targetUid: K }), 'kid queries own ledger');
  await deny(query(K, tx.famPath(F), 'ledger'), 'kid queries whole ledger');
  await allow(getDoc(K, tx.famPath(F)), 'kid reads family catalog');
});

test('kid purchases: exact catalog price, enough balance, no tampering', async () => {
  await allow(commit(P, tx.resetKidWrites({ fid: F, actorUid: P, kidUid: K, balanceCents: 1000, minutes: 0, ledgerId: id('l') })), 'seed balance');
  let w = await walletOf(F, K);
  const pid = id('p');
  await allow(commit(K, tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog, type: 'screen', itemId: 'tab20', purchaseId: pid })), 'buy screen time');
  w = await walletOf(F, K);
  assert.equal(w.balanceCents, 900); assert.equal(w.minutes, 20);

  // replay the same purchase id
  const replay = tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog, type: 'screen', itemId: 'tab20', purchaseId: pid });
  await deny(commit(K, [replay[1]]), 'wallet change reusing old purchase id');

  // wrong price
  const cheap = { ...catalog, food: { ...catalog.food, d_spaghetti: { ...catalog.food.d_spaghetti, costCents: 1 } } };
  await deny(commit(K, tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog: cheap, type: 'food', itemId: 'd_spaghetti', purchaseId: id('p') })), 'purchase at a fake price');

  // wallet deducted less than the purchase
  const ok = tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') });
  ok[1] = { ...ok[1], data: { ...ok[1].data, balanceCents: w.balanceCents } };
  await deny(commit(K, ok), 'purchase without paying');

  // kid edits own balance or minutes directly
  await deny(commit(K, [{ op: 'update', path: tx.walletPath(F, K), data: { balanceCents: 99999, updatedTs: tx.SERVER_TS } }]), 'kid sets own balance');
  await deny(commit(K, [{ op: 'update', path: tx.walletPath(F, K), data: { locked: true, minutes: 500, updatedTs: tx.SERVER_TS } }]), 'kid sets own minutes');
  await deny(commit(K, [{ op: 'update', path: tx.walletPath(F, K2), data: { balanceCents: 0, updatedTs: tx.SERVER_TS } }]), 'kid edits sibling wallet');

  // purchase recorded against sibling
  const sib = tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') });
  sib[0] = { ...sib[0], data: { ...sib[0].data, kidUid: K2 } };
  await deny(commit(K, sib), 'purchase charged to sibling record');

  // insufficient funds (force past the client-side check)
  const big = tx.purchaseWrites({ fid: F, kidUid: K, wallet: { ...w, balanceCents: 100000 }, catalog, type: 'food', itemId: 'd_spaghetti', purchaseId: id('p') });
  await deny(commit(K, big), 'purchase with insufficient funds');

  // valid food purchase
  await allow(commit(K, tx.purchaseWrites({ fid: F, kidUid: K, wallet: w, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') })), 'buy food');
  assert.equal((await walletOf(F, K)).balanceCents, 800);

  // parents cannot fake a kid purchase record; kids cannot delete history
  await deny(commit(P, tx.purchaseWrites({ fid: F, kidUid: P, wallet: w, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') })), 'parent creates purchase as kid');
  await deny(commit(K, [{ op: 'delete', path: tx.purchasePath(F, pid) }]), 'kid deletes purchase');
});

test('locked screens block screen purchases and sessions, not food', async () => {
  await allow(commit(P, tx.resetKidWrites({ fid: F, actorUid: P, kidUid: K2, balanceCents: 1000, minutes: 30, locked: true, ledgerId: id('l') })), 'lock kid2');
  const w = await walletOf(F, K2);
  const s = await sessionOf(F, K2);
  await deny(commit(K2, tx.purchaseWrites({ fid: F, kidUid: K2, wallet: { ...w, locked: false }, catalog, type: 'screen', itemId: 'tab10', purchaseId: id('p') })), 'screen purchase while locked');
  await deny(commit(K2, tx.startSessionWrites({ fid: F, kidUid: K2, wallet: { ...w, locked: false }, session: s, mode: 'tablet' })), 'start session while locked');
  await allow(commit(K2, tx.purchaseWrites({ fid: F, kidUid: K2, wallet: w, catalog, type: 'food', itemId: 'l_coke', purchaseId: id('p') })), 'food purchase while locked');
});

test('screen sessions: start needs minutes, stop must charge time used', async () => {
  await allow(commit(P, tx.resetKidWrites({ fid: F, actorUid: P, kidUid: K, balanceCents: 0, minutes: 0, ledgerId: id('l') })), 'zero minutes');
  let w = await walletOf(F, K); let s = await sessionOf(F, K);
  await deny(commit(K, tx.startSessionWrites({ fid: F, kidUid: K, wallet: { ...w, minutes: 10 }, session: s, mode: 'tablet' })), 'start with no minutes');

  await allow(commit(P, tx.resetKidWrites({ fid: F, actorUid: P, kidUid: K, balanceCents: 0, minutes: 10, ledgerId: id('l') })), 'give minutes');
  w = await walletOf(F, K); s = await sessionOf(F, K);
  await deny(commit(K, [{ op: 'update', path: tx.sessionPath(F, K), data: { active: true, mode: 'tablet', startTs: new Date(Date.now() + 3600e3), endTs: null, updatedTs: tx.SERVER_TS } }]), 'start with a fake future start time');
  await deny(commit(K, tx.startSessionWrites({ fid: F, kidUid: K, wallet: w, session: s, mode: 'tablet' }).map(x => ({ ...x, data: { ...x.data, mode: 'hacking' } }))), 'unknown mode');
  await allow(commit(K, tx.startSessionWrites({ fid: F, kidUid: K, wallet: w, session: s, mode: 'tablet' })), 'start session');
  s = await sessionOf(F, K);
  assert.equal(s.active, true);

  // Stop without charging anything (minutes unchanged) once any time has passed.
  await new Promise(r => setTimeout(r, 1100));
  await deny(commit(K, [{ op: 'update', path: tx.sessionPath(F, K), data: { active: false, endTs: tx.SERVER_TS, updatedTs: tx.SERVER_TS } }]), 'stop without wallet charge');
  await deny(commit(K, tx.stopSessionWrites({ fid: F, kidUid: K, wallet: { ...w, minutes: 11 }, session: s, nowMs: Date.now() })), 'stop that adds minutes');
  // Wallet minute change without actually stopping
  await deny(commit(K, [tx.stopSessionWrites({ fid: F, kidUid: K, wallet: w, session: s, nowMs: Date.now() })[1]]), 'wallet minutes change without stopping');
  await allow(commit(K, tx.stopSessionWrites({ fid: F, kidUid: K, wallet: w, session: s, nowMs: Date.now() })), 'stop session with charge');
  w = await walletOf(F, K);
  assert.equal(w.minutes, 9, 'charged one started minute');
  assert.equal((await sessionOf(F, K)).active, false);

  // Parent can stop a running session for a kid
  s = await sessionOf(F, K);
  await allow(commit(K, tx.startSessionWrites({ fid: F, kidUid: K, wallet: w, session: s, mode: 'game' })), 'start again');
  s = await sessionOf(F, K);
  await allow(commit(P, tx.parentStopWrites({ fid: F, actorUid: P, kidUid: K, wallet: w, session: s, nowMs: Date.now(), ledgerId: id('l') })), 'parent stops session');
});

test('members: kids cannot escalate, owner cannot be removed', async () => {
  await deny(commit(K, [{ op: 'update', path: tx.memberPath(F, K), data: { role: 'admin' } }]), 'kid promotes self');
  await deny(commit(K, tx.addMemberWrites({ fid: F, actorUid: K, uid: 'newkid', name: 'N', role: 'kid', ledgerId: id('l') })), 'kid adds a member');
  await deny(commit(P, [{ op: 'update', path: tx.memberPath(F, K), data: { role: 'admin' } }]), 'role change via update');
  await deny(commit(P, [{ op: 'delete', path: tx.memberPath(F, P) }]), 'parent removes self/owner');
  await allow(commit(P, tx.addMemberWrites({ fid: F, actorUid: P, uid: P2, name: 'Sam', role: 'admin', ledgerId: id('l') })), 'parent adds co-parent');
  await deny(commit(P2, [{ op: 'delete', path: tx.memberPath(F, P) }]), 'co-parent removes owner');
  await deny(commit(K, [tx.ledgerWrite(F, id('l'), K, K2, 'REWARD', { delta_cents: 100 })]), 'kid writes ledger about sibling');
  await deny(commit(K, [tx.ledgerWrite(F, id('l'), P, K, 'REWARD', { delta_cents: 100 })]), 'kid forges parent ledger entry');
});

test('join requests: stranger asks, parent approves, then has access', async () => {
  const J = 'joiner';
  await deny(getDoc(J, tx.famPath(F)), 'joiner reads family before approval');
  await allow(commit(J, [tx.joinRequestWrite({ fid: F, uid: J, name: 'Jo', email: 'jo@example.com' })]), 'join request');
  await deny(commit(J, [tx.joinRequestWrite({ fid: 'nope', uid: J, name: 'Jo', email: '' })]), 'join request for missing family');
  await deny(commit(X, [tx.joinRequestWrite({ fid: F, uid: J, name: 'Jo', email: '' })]), 'join request for someone else');
  await deny(query(K, tx.famPath(F), 'joinRequests'), 'kid lists join requests');
  await allow(query(P, tx.famPath(F), 'joinRequests'), 'parent lists join requests');
  await allow(commit(P, tx.approveJoinWrites({ fid: F, actorUid: P, request: { uid: J, name: 'Jo' }, role: 'kid', ledgerId: id('l') })), 'parent approves as kid');
  await allow(getDoc(J, tx.walletPath(F, J)), 'joined kid reads own wallet');
  assert.equal((await getDoc(J, tx.userPath(J))).data.familyId, F);
});

test('users pointer: self or a parent of the family only', async () => {
  await allow(commit(X, [tx.userPointerWrite(X, G)]), 'self pointer write');
  await deny(commit(X, [tx.userPointerWrite(K, G)]), 'stranger rewrites another user pointer');
  await deny(commit(Q, [tx.userPointerWrite(K, G)]), 'parent points non-member at own family');
  await deny(getDoc(X, tx.userPath(K)), 'read another user pointer');
});

test('legacy wallets: parent normalizes, kid purchase blocked until then', async () => {
  await allow(commit('owner', [
    { op: 'set', path: tx.memberPath(F, 'legacyKid'), data: { uid: 'legacyKid', name: 'Old', role: 'kid', createdTs: 1700000000 } },
    { op: 'set', path: tx.walletPath(F, 'legacyKid'), data: { balanceGb: 12.34, minutes: 15, locked: false, updatedTs: 1700000000 } },
    { op: 'set', path: tx.sessionPath(F, 'legacyKid'), data: { active: true, mode: 'tablet', startTs: 1700000000, endTs: null, updatedTs: 1700000000 } },
  ]), 'seed legacy docs (admin)');
  const w = await walletOf(F, 'legacyKid');
  await deny(commit('legacyKid', [
    { op: 'create', path: tx.purchasePath(F, 'lp1'), data: { kidUid: 'legacyKid', type: 'food', itemId: 'l_coke', label: 'Coke (Can)', category: 'Lunch', costCents: 100, minutes: 0, ts: tx.SERVER_TS } },
    { op: 'update', path: tx.walletPath(F, 'legacyKid'), data: { balanceGb: 11.34, lastTxId: 'lp1', updatedTs: tx.SERVER_TS } },
  ]), 'kid purchase on legacy float wallet');
  await allow(commit(P, tx.normalizeKidWrites({ fid: F, kidUid: 'legacyKid', wallet: w, session: {}, sessionValid: false })), 'parent normalizes');
  const w2 = await walletOf(F, 'legacyKid');
  assert.equal(w2.balanceCents, 1234); assert.equal(w2.balanceGb, undefined);
});

test('legacy family docs get the cents catalog from the parent', async () => {
  await allow(commit('owner', [{ op: 'set', path: tx.famPath('famOld'), data: { name: 'Old', createdTs: 1700000000, config: { food: [{ id: 'pizza', label: 'Pizza', category: 'Dinner', cost_gb: 4.5 }] } } },
    { op: 'set', path: tx.memberPath('famOld', 'oldParent'), data: { uid: 'oldParent', name: 'Dad', role: 'admin', createdTs: 1700000000 } }]), 'seed legacy family');
  const fam = (await getDoc('owner', tx.famPath('famOld'))).data;
  await allow(commit('oldParent', tx.ensureCatalogWrites({ fid: 'famOld', family: fam })), 'parent upgrades catalog');
  const up = (await getDoc('oldParent', tx.famPath('famOld'))).data;
  assert.equal(up.catalog.food.pizza.costCents, 450);
  assert.equal(up.catalog.food.l_coke.costCents, 100);
  await deny(commit(X, tx.ensureCatalogWrites({ fid: 'famOld', family: fam })), 'stranger edits catalog');
});
