# docs/ CHANGELOG

## 2026-12-28 — serverless

### Changed
- App runs with no server: all former `/api` features (wallet, rewards, allotment, purchases, timers, history, consequences, add/remove/reset members, add child) are direct Firestore calls (`public/js/store.js`, `tx.js`), enforced by a rewritten `firestore.rules`.
- Money stored as integer cents; family catalog stored on the family doc. Older families/wallets are upgraded automatically when a parent signs in.
- Kids sign in with name + PIN; co-parents and kids with their own accounts send join requests a parent approves.
- `/api/**` rewrite and `functions` config removed; Flask server archived in `archive/flask-api/`.
- Service worker: network-first for JS/CSS so releases load right away (cache v3).

### Added
- Parent dashboard "Grow it for real" card linking trumpaccounts.gov (not affiliated).
- Rules tests, store.js SDK test and unit tests (`tests/`), emulator config.


## 2026-06-08

### Added
- `MARKETING_LAYOUT.md` — complete layout spec for `public/index.html#landingSection`: all 5 sections, components, CSS classes, image inventory, OG meta todo, responsive breakpoints
- `APP_VIEWS.md` — all authenticated app views documented: auth wizard (all 6 steps), Kid Hub (5 tabs), Parent Hub (5 tabs), global components, API endpoints table, Realtime DB data model, design goals
- `README.md` — directory index

### Why
User requested design documentation for the marketing layout and app views to guide future development, image placement, and onboarding.
