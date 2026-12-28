# Archived: Flask `/api` server (retired 2026-12-28)

This folder keeps the old Python/Flask backend for reference only. **It is not
deployed and nothing in the app calls it.**

- `app.py` was the Cloud Function `api` behind the `/api/**` hosting rewrite.
  Live it answered 403 (the function was blocked from public invoke / not
  deployed), so most of the app was broken.
- Every endpoint the frontend used is now a direct Firestore call in
  `public/js/store.js` (write shapes in `public/js/tx.js`), guarded by
  `firestore.rules`. The `/api/**` rewrite and the `functions` block were
  removed from `firebase.json`.
- `Dockerfile` expected a `serviceAccountKey.json` next to it; no key was ever
  committed. `conftest.py` only booted this server for E2E tests (none existed).

| Old endpoint | Replacement (store.js) |
|---|---|
| `POST /api/setup_family`, `/api/bootstrap` | `createFamily`, `resolveMembership`, join requests |
| `GET /api/catalog` | `loadCatalogConfig` (catalog on the family doc, cents) |
| `GET /api/state` | `loadState` |
| `GET /api/purchase_history` | `loadHistory` |
| `POST /api/purchase_screen`, `/api/purchase_food` | `purchase` |
| `POST /api/session/start`, `/api/session/stop` | `startSession`, `stopOwnSession`, `parentStopSession` |
| `POST /api/daily_allotment`, `/api/reward` | `dailyAllotment`, `reward` |
| `POST /api/consequence_time`, `/api/consequence_money` | `timeConsequence`, `moneyConsequence` |
| `POST /api/admin/create_kid` | `createKid` (second Firebase app instance; parent stays signed in) |
| `POST /api/admin/add_member`, `remove_member`, `reset_kid` | `addMemberByUid`, `removeMember`, `resetKid` |

Safe to delete once the serverless version has been live for a while.
