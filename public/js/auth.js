/**
 * auth.js — 2-tab sign-in (Parent / Kid) with no server.
 *
 * After Firebase Auth sign-in we look up the user's family membership in
 * Firestore (localStorage hint, then users/{uid} pointer). Parents with no
 * family create one or ask to join an existing one; kids who are not yet
 * members send a join request that a parent approves.
 * Depends on: state.js, config.js, api.js, logger.js, store.js, catalog.js, wallet.js
 */

import { state }                        from './state.js';
import { auth }                         from './config.js';
import { setStatus }                    from './api.js';
import { logEvent, logClick, logError } from './logger.js';
import * as store                       from './store.js';
import { refreshCatalog }               from './catalog.js';
import { refreshState, startAutoRefresh, stopAutoRefresh } from './wallet.js';
import { kidEmail }                     from './tx.js';

/* ── localStorage helpers ─────────────────────────────────── */
const LS_FAM_KEY = 'gbucks_fam';
function saveFamilyId(id) { try { localStorage.setItem(LS_FAM_KEY, id); } catch (_) {} }
function loadFamilyId()   { try { return localStorage.getItem(LS_FAM_KEY) || ''; } catch (_) { return ''; } }

let _pendingUser = null;
let _enteringUid = null;

/* ── Tab switching ────────────────────────────────────────── */

export function switchAuthTab(tab) {
  document.getElementById('tabParent')?.classList.toggle('active', tab === 'parent');
  document.getElementById('tabKid')?.classList.toggle('active', tab === 'kid');
  document.getElementById('authParentPanel')?.classList.toggle('hidden', tab !== 'parent');
  document.getElementById('authKidPanel')?.classList.toggle('hidden', tab !== 'kid');
  document.getElementById('authFamilySetup')?.classList.add('hidden');
  setStatus('');
  if (tab === 'kid') {
    document.getElementById('kidFamilyIdRow')?.classList.toggle('hidden', !!loadFamilyId());
  }
}

/* ── Shared entry point after any sign-in ─────────────────── */

async function _enter(user, tab, familyHint = '') {
  if (_enteringUid === user.uid) return;
  _enteringUid = user.uid;
  try { await _enterInner(user, tab, familyHint); } finally { _enteringUid = null; }
}

/** On page load: if Firebase restored a session, go straight to the right hub. */
export function resumeIfSignedIn() {
  const unsub = auth.onAuthStateChanged(user => {
    unsub();
    if (user && !state.currentUser) _enter(user, 'parent').catch(e => logError('resume', e));
  });
}

async function _enterInner(user, tab, familyHint) {
  setStatus('Loading your family…');
  const m = await store.resolveMembership(user, familyHint || loadFamilyId());
  if (m) {
    state.familyId    = m.familyId;
    state.currentUser = { uid: user.uid, email: user.email, role: m.role, name: m.name };
    saveFamilyId(m.familyId);
    store.rememberFamily(user, m.familyId);
    logEvent('login_success', { uid: user.uid, familyId: m.familyId, role: m.role });
    if (m.role === 'admin') {
      try { await store.ensureFamilyReady(); } catch (e) { logError('ensureFamilyReady', e); }
    }
    try { await refreshCatalog(); } catch (_) {}
    showHub(m.role === 'admin' ? 'parent' : 'kid');
    await refreshState();
    startAutoRefresh();
    setStatus('');
    return;
  }

  // Not a member of any family yet.
  state.currentUser = { uid: user.uid, email: user.email, role: null };
  if (tab === 'kid') {
    const famId = familyHint || loadFamilyId();
    if (!famId) {
      document.getElementById('kidFamilyIdRow')?.classList.remove('hidden');
      setStatus('Enter your Family ID (ask your parent), then sign in again.');
      return;
    }
    try {
      const r = await store.requestToJoin(user, famId, user.displayName);
      saveFamilyId(famId);
      setStatus(r === 'already'
        ? 'Still waiting for a parent to approve you. Ask them to check the Family tab.'
        : 'Request sent! Ask your parent to approve you in the Family tab, then sign in again.');
    } catch (e) {
      logError('requestToJoin', e);
      setStatus('Could not find that family. Check the Family ID with your parent.');
    }
    return;
  }
  _pendingUser = user;
  _showFamilySetup();
}

/* ── Google sign-in (popup → redirect fallback) ───────────── */

const REDIRECT_TAB_KEY = 'gbucks_redirect_tab';

async function _googleSignIn(tab) {
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await auth.signInWithPopup(provider);
    await _enter(result.user, tab, tab === 'kid' ? _getKidFamilyId() : '');
  } catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/popup-cancelled-by-user') {
      setStatus('Redirecting to Google...');
      try { sessionStorage.setItem(REDIRECT_TAB_KEY, tab); await auth.signInWithRedirect(provider); }
      catch (re) { setStatus('Error: ' + re.message); }
    } else if (e.code !== 'auth/popup-closed-by-user') {
      logError('googleSignIn', e);
      setStatus('Google sign-in error: ' + store.friendlyError(e));
    } else {
      setStatus('');
    }
  }
}

export async function loginWithGoogle() {
  logClick('loginWithGoogle', 'google_signin');
  setStatus('Signing in with Google...');
  await _googleSignIn('parent');
}

export async function loginKidWithGoogle() {
  logClick('loginKidWithGoogle', 'kid_google_signin');
  setStatus('Signing in with Google...');
  await _googleSignIn('kid');
}

/** Called on page load to complete a Google redirect sign-in. */
export async function handleRedirectResult() {
  try {
    const result = await auth.getRedirectResult();
    if (result?.user) {
      let tab = 'parent';
      try { tab = sessionStorage.getItem(REDIRECT_TAB_KEY) || 'parent'; sessionStorage.removeItem(REDIRECT_TAB_KEY); } catch (_) {}
      await _enter(result.user, tab, tab === 'kid' ? _getKidFamilyId() : '');
    }
  } catch (e) {
    if (e.code) logError('handleRedirectResult', e);
  }
}

/* ── Apple sign-in ────────────────────────────────────────── */

export async function loginWithApple() {
  logClick('loginWithApple', 'apple_signin');
  try {
    const provider = new firebase.auth.OAuthProvider('apple.com');
    provider.addScope('email');
    provider.addScope('name');
    setStatus('Opening Apple sign-in...');
    const result = await auth.signInWithPopup(provider);
    await _enter(result.user, 'parent');
  } catch (e) {
    if (e.code === 'auth/operation-not-allowed') {
      setStatus('Apple sign-in not yet configured. Use Google or email.');
    } else if (e.code && e.code !== 'auth/popup-closed-by-user') {
      logError('loginWithApple', e);
      setStatus('Apple sign-in error: ' + e.message);
    } else {
      setStatus('');
    }
  }
}

/* ── Email/password (signs in, or creates the account if new) ── */

async function _emailSignIn(email, pass, allowCreate) {
  try {
    return await auth.signInWithEmailAndPassword(email, pass);
  } catch (e) {
    const code = e.code || '';
    const notFound = code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/invalid-login-credentials';
    if (!notFound || !allowCreate) throw e;
    try {
      const cred = await auth.createUserWithEmailAndPassword(email, pass);
      logEvent('account_created', { email });
      return cred;
    } catch (ce) {
      if (ce.code === 'auth/email-already-in-use') throw new Error('Wrong password. Try again.');
      throw ce;
    }
  }
}

export async function loginAdmin() {
  logClick('loginAdmin', 'admin_login_attempt');
  const email = document.getElementById('adminEmail')?.value.trim();
  const pass  = document.getElementById('adminPass')?.value;
  if (!email || !pass) { setStatus('Email and password required'); return; }
  if (pass.length < 6) { setStatus('Password must be at least 6 characters'); return; }
  setStatus('Signing in...');
  try {
    const cred = await _emailSignIn(email, pass, true);
    await _enter(cred.user, 'parent');
  } catch (e) {
    logError('loginAdmin', e);
    setStatus('Error: ' + store.friendlyError(e));
  }
}

/* ── Family setup (first-time parents) ───────────────────── */

function _showFamilySetup() {
  document.getElementById('authParentPanel')?.classList.add('hidden');
  document.getElementById('authKidPanel')?.classList.add('hidden');
  document.getElementById('authFamilySetup')?.classList.remove('hidden');
  setStatus('');
}

export async function finishFamilySetup() {
  const name = document.getElementById('setupFamilyName')?.value.trim();
  if (!name) { setStatus('Enter a family name'); return; }
  const user = _pendingUser || auth.currentUser;
  if (!user) { setStatus('Please sign in first'); return; }
  setStatus('Creating your family...');
  try {
    const familyId = await store.createFamily(user, name);
    saveFamilyId(familyId);
    _showFamilyIdBanner(familyId);
    logEvent('family_created', { familyId, familyName: name });
    _pendingUser = null;
    await _enter(user, 'parent', familyId);
  } catch (e) {
    logError('finishFamilySetup', e);
    setStatus('Error: ' + store.friendlyError(e));
  }
}

/** A parent who already belongs to a family elsewhere (co-parent) asks to join it. */
export async function joinExistingFamily() {
  const famId = document.getElementById('joinFamilyId')?.value.trim();
  const user = _pendingUser || auth.currentUser;
  if (!user) { setStatus('Please sign in first'); return; }
  if (!famId) { setStatus('Paste the Family ID from the other parent'); return; }
  try {
    const r = await store.requestToJoin(user, famId, user.displayName);
    saveFamilyId(famId);
    setStatus(r === 'already'
      ? 'Request already sent. Ask the other parent to approve you in the Family tab.'
      : 'Request sent! Ask the other parent to approve you (Family tab), then sign in again.');
  } catch (e) {
    logError('joinExistingFamily', e);
    setStatus('Could not find that family. Check the Family ID.');
  }
}

/* ── Kid sign-in ──────────────────────────────────────────── */

function _getKidFamilyId() {
  return document.getElementById('kidFamilyId')?.value.trim() || loadFamilyId() || '';
}

/** Kids can type just their name (accounts made by a parent) or a full email. */
export async function loginKid() {
  const login = document.getElementById('kidEmail')?.value.trim();
  const pass  = document.getElementById('kidPass')?.value;
  if (!login) { setStatus('Enter your name or email'); return; }
  if (!pass || pass.length < 6) { setStatus('PIN/password must be at least 6 characters'); return; }

  const famId = _getKidFamilyId();
  let email = login;
  if (!login.includes('@')) {
    if (!famId) {
      document.getElementById('kidFamilyIdRow')?.classList.remove('hidden');
      setStatus('Enter your Family ID (ask your parent)');
      return;
    }
    try { email = kidEmail(login, famId); } catch (e) { setStatus(e.message); return; }
  }

  setStatus('Signing in...');
  try {
    // Only real email addresses may self-register; name logins are made by a parent.
    const cred = await _emailSignIn(email, pass, login.includes('@'));
    await _enter(cred.user, 'kid', famId);
  } catch (e) {
    logError('loginKid', e);
    const code = e.code || '';
    setStatus(code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/invalid-login-credentials'
      ? 'Name or PIN not right. Check with your parent.'
      : 'Error: ' + store.friendlyError(e));
  }
}

/* ── Internal helpers ─────────────────────────────────────── */

function _showFamilyIdBanner(familyId) {
  const banner = document.getElementById('familyIdBanner');
  if (!banner) return;
  const codeEl = document.getElementById('bannerFamilyId');
  if (codeEl) codeEl.textContent = familyId;
  banner.classList.remove('hidden');
}

/* ── Hub switching + sign-out ─────────────────────────────── */

export function showHub(role) {
  document.getElementById('loginCard')?.classList.add('hidden');
  document.getElementById('kidHub')?.classList.toggle('hidden', role !== 'kid');
  document.getElementById('parentHub')?.classList.toggle('hidden', role !== 'parent');
  const userBar = document.getElementById('userBar');
  if (userBar) {
    userBar.classList.remove('hidden');
    const emailEl = document.getElementById('userBarEmail');
    if (emailEl && state.currentUser) {
      emailEl.textContent = state.currentUser.name || state.currentUser.email || 'Signed in';
    }
  }
  const famDisplay = document.getElementById('userBarFamilyId');
  if (famDisplay && state.familyId) famDisplay.textContent = state.familyId;
}

export async function signOut() {
  logEvent('sign_out', {});
  stopAutoRefresh();
  try { await auth.signOut(); } catch (e) { logError('signOut', e); }
  Object.assign(state, { currentUser: null, familyId: '', catalogData: null, catalogMap: null, family: null, kidsCache: null });
  _pendingUser = null;
  ['kidHub', 'parentHub', 'userBar'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
  const loginCard = document.getElementById('loginCard');
  if (loginCard) {
    loginCard.classList.remove('hidden');
    switchAuthTab('parent');
  }
  setStatus('');
  document.getElementById('landingSection')?.classList.remove('hidden');
  document.getElementById('appSection')?.classList.add('hidden');
}

/* ── Backward-compat stubs ────────────────────────────────── */
export const showAuthStep           = () => {};
export const resetPicker            = () => switchAuthTab('parent');
export const showAdmin              = () => {};
export const showKid                = () => switchAuthTab('kid');
export const familyIdInput          = () => document.getElementById('familyId')?.value.trim() || '';
export const setupFamily            = () => {};
export const createFamilyAndLogin   = () => {};
export const createFamilyWithGoogle = () => {};
export const linkGoogleToFamily     = () => {};
