// Minimal Firestore emulator client over REST (no npm deps; Node 18+).
// Applies the same write lists that public/js/tx.js builds for the app.
import { readFileSync } from 'node:fs';
import { SERVER_TS } from '../../public/js/tx.js';

export const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
export const PROJECT = process.env.GCLOUD_PROJECT || 'demo-goodbodybucks';
const BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
const NAME = p => `projects/${PROJECT}/databases/(default)/documents/${p}`;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Unsigned ID token the emulator accepts. uid null = unauthenticated; 'owner' = admin bypass. */
export function authHeader(uid) {
  if (uid === 'owner') return { Authorization: 'Bearer owner' };
  if (!uid) return {};
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, auth_time: now, iat: now, exp: now + 3600,
    sub: uid, user_id: uid, email: `${uid}@example.com`, firebase: { sign_in_provider: 'password', identities: {} },
  };
  return { Authorization: `Bearer ${b64({ alg: 'none', typ: 'JWT' })}.${b64(payload)}.` };
}

function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
}

function dec(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return { ts: v.timestampValue, toMillis: () => Date.parse(v.timestampValue) };
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, dec(x)]));
  return v;
}

function toRestWrite(w) {
  if (w.op === 'delete') return { delete: NAME(w.path) };
  const fields = {}; const transforms = [];
  for (const [k, v] of Object.entries(w.data)) {
    if (v === SERVER_TS) transforms.push({ fieldPath: k, setToServerValue: 'REQUEST_TIME' });
    else fields[k] = enc(v);
  }
  const out = { update: { name: NAME(w.path), fields } };
  if (transforms.length) out.updateTransforms = transforms;
  if (w.op === 'update') {
    out.updateMask = { fieldPaths: Object.keys(fields) };
    out.currentDocument = { exists: true };
  } else if (w.op === 'create') {
    out.currentDocument = { exists: false };
  }
  return out;
}

/** Commit writes atomically as `uid`. Resolves { ok, status, error }. */
export async function commit(uid, writes) {
  const res = await fetch(`${BASE}:commit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader(uid) },
    body: JSON.stringify({ writes: writes.map(toRestWrite) }),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, error: body.error?.message };
}

export async function getDoc(uid, path) {
  const res = await fetch(`${BASE}/${path}`, { headers: authHeader(uid) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, exists: false };
  return { ok: true, exists: true, data: dec({ mapValue: { fields: body.fields || {} } }) };
}

/** Collection query with equality filters, e.g. where = { kidUid: 'k1' }. */
export async function query(uid, parentPath, collectionId, where = {}) {
  const filters = Object.entries(where).map(([f, v]) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: enc(v) } }));
  const structuredQuery = { from: [{ collectionId }] };
  if (filters.length === 1) structuredQuery.where = filters[0];
  if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters } };
  const url = parentPath ? `${BASE}/${parentPath}:runQuery` : `${BASE}:runQuery`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeader(uid) }, body: JSON.stringify({ structuredQuery }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, docs: [] };
  return { ok: true, docs: body.filter(r => r.document).map(r => dec({ mapValue: { fields: r.document.fields || {} } })) };
}

export async function loadRules(path) {
  const content = readFileSync(path, 'utf8');
  const res = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }),
  });
  if (!res.ok) throw new Error(`rules load failed: ${res.status} ${await res.text()}`);
}

export async function clearData() {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
}
