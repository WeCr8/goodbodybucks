# 🎮 GB$ (Goodbody Bucks) - Family Economy System

A Firebase-backed family economy and learning rewards system that teaches kids financial literacy, time management, and academic skills through a fun, interactive game.

[![Firebase](https://img.shields.io/badge/Firebase-Hosting-orange)](https://goodbodybucks.web.app)
[![Firestore](https://img.shields.io/badge/Firestore-serverless-yellow)](https://firebase.google.com/docs/firestore)

## 🌐 Live Demo

**Frontend (Firebase Hosting)**: https://goodbodybucks.web.app

## 📖 What Is GB$?

GB$ is a family economy system where:
- **Kids earn virtual currency (GB$)** by completing educational activities
- **Kids spend GB$** on food and screen time
- **Parents manage** rewards, consequences, and daily allotments
- **Timer system** tracks screen time usage in real-time
- **Purchase history** teaches financial record-keeping

Think of it as a **real-world economy simulator** for your family!

## ✨ Features

### For Kids
- 💰 **Wallet Display** - View GB$ balance and available screen time
- 🎓 **Earn Rewards** - Complete math, reading, spelling, writing tasks
- 🍕 **Buy Food** - Spend GB$ on food items
- 📱 **Buy Screen Time** - Purchase minutes for gaming/tablet time
- ⏱️ **Timer System** - Track active screen time sessions
- 📊 **Purchase History** - View past purchases and spending patterns

### For Parents (Admins)
- 👨‍👩‍👧‍👦 **Member Management** - Add/remove family members, reset accounts
- 💵 **Daily Allotments** - Give kids their daily GB$ allowance
- 🎁 **Rewards** - Award GB$ for completed learning activities
- ⚠️ **Consequences** - Apply time or money penalties when needed
- 🔒 **Screen Locks** - Lock/unlock screen time access
- 📈 **Visual Menus** - Manage food, screen time, and learning catalogs
- 🎓 **Summer Academy Hub** - Open copied Academy printables, plans, tracker workbook, kickoff deck, and platform docs from inside the app

### System Features
- 🔐 **Firebase Authentication** - Secure email/password login
- 💾 **Firestore Database** - Real-time data synchronization
- 📝 **Audit Ledger** - Hash-chained transaction history
- 🖼️ **Visual Menus** - Image-based item selection
- ✅ **Purchase Confirmation** - Modal with preview before buying
- 📱 **Responsive Design** - Works on desktop, tablet, and mobile

## 🎓 Summer Academy Package

The downloaded package from `C:\Users\zach\Downloads\Goodbody_Summer_Academy_COMPLETE_v2\final_package` is copied into `public/academy/package` and served by the current app under `/academy/package/...`.

Key app links:
- `/academy/package/0_START_HERE/START_HERE.md`
- `/academy/package/7_PRINTABLES/fridge_menus.pdf`
- `/academy/package/9_TRACKING_SHEETS/summer_tracker.xlsx`
- `/academy/package/6_PPTX_KICKOFF/summer_kickoff_deck.pptx`
- `/academy/academy-data.json`

The default reward catalog (`public/js/catalog-defaults.js`) includes Summer Academy actions such as lesson completion, video watched, writing page, sports goals, project milestones, and perfect week bonus. Older family catalogs are upgraded to it (custom entries kept) the first time a parent opens the app.

## 🧱 How it works (serverless, Dec 2026)

There is **no server**. The site is static files on Firebase Hosting; the
browser talks straight to Firebase Auth and Firestore, and `firestore.rules`
decides what each person may do. The old Flask `/api` server is archived in
`archive/flask-api/` (it returned 403 live and is no longer used).

- `public/js/store.js` — every action (wallet, rewards, purchases, timers, history, members)
- `public/js/tx.js` — pure write builders shared by the app and the tests
- `public/js/catalog-defaults.js` — default menus/rewards, stored as integer cents
- `firestore.rules` — who can do what (see below)

### Data
```
families/{familyId}            name, ownerUid, catalog (cents), catalogVersion
  ├── members/{uid}            name, role: admin (parent) | kid
  ├── wallets/{uid}            balanceCents, minutes, locked, lastTxId
  ├── sessions/{uid}           active, mode, startTs, endTs
  ├── purchases/{id}           kid purchases (screen / food)
  ├── ledger/{id}              parent actions (append-only)
  └── joinRequests/{uid}       "let me in" requests a parent approves
users/{uid}                    familyId pointer (so sign-in finds your family)
```

### Rules in one paragraph
Parents of a family manage that family. Kids read only their own wallet,
timer and history, and can only: buy a catalog item at its exact price
(purchase doc + matching wallet change in one atomic write), start a timer
when they have minutes and screens are not locked, and stop a timer (charged
at least one minute per started minute). Money is whole cents, never
negative, capped. Nobody can read or write another family. Ledger and
purchases cannot be edited. The family owner cannot be removed.

### Accounts
- **Parents** sign in with Google or email. New parents create a family, or
  paste a partner's Family ID to ask to join (the partner approves).
- **Kids** made on the Family tab ("Add Child") sign in on the Kid tab with
  their name + PIN (the Family ID is remembered on the device). Kids with their
  own Google/email account sign in and send a join request instead.

## 🧪 Local testing (no cloud, no cost)
```bash
npm i                      # firebase-tools needed globally: npm i -g firebase-tools
npm run test:unit          # pure logic
npm run test:rules         # rules allow/deny cases on the Firestore emulator
npm run test:sdk           # store.js end-to-end with the real SDK on the emulator
npm run serve:emulators    # then open http://localhost:5000/?emulators=1
```

## 📦 Deploy (when approved)
```bash
firebase deploy --only hosting,firestore:rules --project goodbodybucks
```
Deploy rules and hosting together: the new app needs the new rules, and the
new rules lock out the old `/api`-era client code. No Cloud Functions are
used any more; an old `api` function, if one exists in the project, can be
deleted with `firebase functions:delete api --region us-central1 --project goodbodybucks`.

## 🔒 Security
- No service-account keys or other secrets are in the repo or its history
  (the Firebase web API key in `config.js` is public by design).
- `serviceAccountKey.json` / admin SDK keys stay ignored via `.gitignore`.
- Anyone can create a family, but each family is sandboxed by the rules.

## 🐛 Known limits
- Removing a member does not delete their Firebase Auth sign-in (that needs
  an admin server); they simply lose access to the family.
- Timer minutes are settled when the timer stops (or when a kid's app sees 0
  minutes left), not by a background job.

## 🤝 Contributing

Contributions are welcome! Please:
1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📝 License

This project is private and proprietary.

## 👨‍💻 Author

**WeCr8**
- GitHub: [@WeCr8](https://github.com/WeCr8)
- Email: zach@wecr8.info

## 🎯 Roadmap

- [ ] Real-time timer updates (WebSockets/Firebase Realtime)
- [ ] Push notifications for rewards/consequences
- [ ] Parent mobile app
- [ ] Multi-language support
- [ ] Custom reward/consequence templates
- [ ] Data export/reporting

## 🙏 Acknowledgments

Built with ❤️ for the Goodbody family and other families who want to teach their kids valuable life skills through gamification.

---

**Live App**: https://goodbodybucks.web.app  
**Repository**: https://github.com/WeCr8/goodbodybucks  
**Firebase Console**: https://console.firebase.google.com/project/goodbodybucks
