// End-to-end test of public/js/store.js with the real Firebase JS SDK against
// the Firestore emulator + firestore.rules (no browser, no Auth emulator: each
// test user gets its own SDK instance with an emulator mock token).
//   npm i            (installs the firebase devDependency)
//   npm run test:sdk
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import { loadRules, clearData, HOST, PROJECT } from '../rules/emu.mjs';

const [EMU_HOST, EMU_PORT] = HOST.split(':');

// ---- browser shims for the app modules ----
let currentUid = null;
globalThis.window = { location: { hostname: 'test', search: '', origin: '' } };
globalThis.document = { getElementById: () => null, hidden: false };
const origFirestore = firebase.firestore;
const dbs = {};
function dbFor(uid) {
  if (!dbs[uid]) {
    const app = firebase.initializeApp({ projectId: PROJECT, apiKey: 'test' }, `u_${uid}`);
    const db = app.firestore();
    db.useEmulator(EMU_HOST, Number(EMU_PORT), { mockUserToken: { user_id: uid, sub: uid } });
    dbs[uid] = db;
  }
  return dbs[uid];
}
const shim = () => dbFor(currentUid || 'anon');
Object.assign(shim, origFirestore);
firebase.firestore = shim;
firebase.auth = () => ({ get currentUser() { return currentUid ? { uid: currentUid } : null; }, onAuthStateChanged: () => () => {}, useEmulator() {} });
globalThis.firebase = firebase;

const { state } = await import('../../public/js/state.js');
const store = await import('../../public/js/store.js');

function as(uid, role) { currentUid = uid; state.currentUser = { uid, role }; state.kidsCache = null; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

before(async () => {
  await loadRules(fileURLToPath(new URL('../../firestore.rules', import.meta.url)));
  await clearData();
});

after(async () => { await Promise.all(firebase.apps.map(a => a.delete())); });

test('full family flow through store.js', async () => {
  // Parent creates a family and adds a kid.
  as('sdkParent', 'admin');
  const fid = await store.createFamily({ uid: 'sdkParent', displayName: 'Pat', email: 'pat@example.com' }, 'Testers');
  state.familyId = fid;
  await store.ensureFamilyReady();
  const cfg = await store.loadCatalogConfig();
  assert.ok(cfg.screen.length > 0 && state.catalogMap);
  await store.addMemberByUid('sdkKid', 'Kim', 'kid');
  await assert.rejects(store.addMemberByUid('sdkKid', 'Kim', 'kid'), /already/);
  let st = await store.loadState();
  assert.equal(st.kids.length, 1);
  const r = await store.dailyAllotment({ Kim: 5, Nobody: 3 });
  assert.deepEqual(r.skipped, ['Nobody']);
  await store.reward('kim', 'math_hard'); // +1.00, name match is case-insensitive
  st = await store.loadState();
  assert.equal(st.kids[0].balance_cents, 600);

  // Kid resolves their family, buys screen time, runs and stops a session.
  as('sdkKid', 'kid');
  const m = await store.resolveMembership({ uid: 'sdkKid' }, fid);
  assert.equal(m.role, 'kid');
  await store.loadCatalogConfig();
  await store.purchase('screen', 'tab30');
  await store.purchase('food', 'l_coke');
  st = await store.loadState();
  assert.equal(st.kids[0].balance_cents, 600 - 150 - 100);
  assert.equal(st.kids[0].minutes, 30);
  await assert.rejects(store.purchase('food', 'd_spaghetti'), /Not enough/);
  await store.startSession('tablet');
  await sleep(1200);
  await store.stopOwnSession();
  st = await store.loadState();
  assert.equal(st.kids[0].minutes, 29);
  assert.equal(st.kids[0].session.active, false);
  const hist = await store.loadHistory('sdkKid');
  assert.ok(hist.some(h => h.type === 'screen') && hist.some(h => h.type === 'REWARD'));

  // Kid cannot use parent powers.
  state.catalogMap = state.catalogMap || {};
  state.kidsCache = [{ kid_user_id: 'sdkKid', name: 'Kim' }];
  await assert.rejects(store.reward('Kim', 'math_hard'), e => e.code === 'permission-denied');

  // Parent: consequences, stop a running session, reset.
  as('sdkKid', 'kid'); await store.startSession('game');
  as('sdkParent', 'admin');
  await store.loadCatalogConfig();
  await store.timeConsequence('Kim', 'minus5');
  await store.moneyConsequence('Kim', 'deduct50');
  st = await store.loadState();
  assert.ok(st.kids[0].stored_minutes <= 24);
  assert.equal(st.kids[0].balance_cents, 300);
  assert.equal(st.kids[0].session.active, true);
  await store.parentStopSession('sdkKid');
  await store.timeConsequence('Kim', 'lock_day');
  st = await store.loadState();
  assert.equal(st.kids[0].locked, true);
  as('sdkKid', 'kid');
  await assert.rejects(store.purchase('screen', 'tab10'), /locked/);
  as('sdkParent', 'admin');
  await store.resetKid('Kim', { balanceGb: 2.5, minutes: 10 });
  st = await store.loadState();
  assert.deepEqual([st.kids[0].balance_cents, st.kids[0].minutes, st.kids[0].locked], [250, 10, false]);

  // Join request from a co-parent, approved; then the original kid is removed.
  as('sdkCoParent', null);
  assert.equal(await store.resolveMembership({ uid: 'sdkCoParent' }, fid), null);
  assert.equal(await store.requestToJoin({ uid: 'sdkCoParent', displayName: 'Sam', email: 'sam@example.com' }, fid), 'sent');
  assert.equal(await store.requestToJoin({ uid: 'sdkCoParent', displayName: 'Sam', email: 'sam@example.com' }, fid), 'already');
  as('sdkParent', 'admin');
  const reqs = await store.loadJoinRequests();
  assert.equal(reqs.length, 1);
  await store.approveJoin(reqs[0], 'admin');
  as('sdkCoParent', 'admin');
  assert.equal((await store.resolveMembership({ uid: 'sdkCoParent' })).role, 'admin'); // found via users/{uid} pointer
  await store.loadState();
  await store.removeMember('Kim');
  st = await store.loadState();
  assert.equal(st.kids.length, 0);
  await assert.rejects(store.removeMember('sdkParent'), /owner/);
});
