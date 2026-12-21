# Feature status — Growza Gym

Audit date: 2026-12-18. Commit audited: `b15632f`. Updated after Phase 2 on 2026-12-19 (items marked **(P2)** are in the new admin at `/app`) and Phase 3A on 2026-12-20 (**(P3)**).

Legend: ✅ Done (works) · 🟡 Partial (what is missing is written next to it) · ❌ Not started

## What exists today (short)

| Item | Current state |
|---|---|
| Stack | **Vanilla JavaScript**, no framework, no build step, no npm dependencies, no TypeScript. HTML pages: `index.html` (admin), `gate.html` (scanner), `m.html` (member card). |
| Server | Vercel serverless functions in `api/` (`admin`, `gate`, `member`, `ping`). Region `bom1`. |
| Database | Firestore through the **REST API** (`api/_lib/fs.js`). The server signs in as **one** Firebase Auth user. Browsers never talk to Firestore directly. |
| Security rules | `firebase/firestore.rules`: only the server user can read or write (everything else is denied). |
| Auth | **No staff accounts.** The owner signs in with `ADMIN_PIN` (env). The gate tablet signs in with a 6-digit gate PIN the owner generates. Members have no login: they use a secret card link (`m.html#k=TOKEN`). |
| Firebase Storage / Cloud Functions | Not used. Blaze plan: **unknown** (the Firebase CLI on this laptop is signed in to a different Google account, so I could not check). |
| Shared code | `js/core.js` + `js/actions.js` run on the server **and** in the browser demo. |
| Demo mode | Runs in the browser (`localStorage`) when the server has no env, or with `?demo`. 28 sample members. |
| Tests | Unit (50) and browser (43) tests exist in the Claude scratchpad, not in the repo. |
| Deployments | `growza-gym.vercel.app` (demo, no env) and `growza-gym-live.vercel.app` (live, Firebase project `growza-gym-live`). |
| i18n | ❌ All text is hard-coded English / Roman Urdu. |
| Lint / build | No `npm run build` or lint exists (nothing to build). |

---

## 1. Structure & markets
- 🟡 Two sites (Admin + Customer): one app with an admin page, a gate page and a member card page. No marketing website, no member portal.
- ✅ Shared code in one place (`js/core.js`, `js/actions.js`).
- 🟡 Configurable currency / timezone / locale: Pakistan and India presets only (currency, phone code, time zone, payment methods). No Europe, no free choice of currency or time zone, no tax/VAT, no language setting.

## 2. Payments
- ✅ **(P2)** Method chip buttons from the gym's own method list; reference / transaction ID, notes, received-by, branch, invoice on every payment; partial payments go to dues; payments report with any date range, totals by method and CSV; pending verification queue (approve / reject with a reason); refunds (owner + manager). ❌ Member-side "I paid" form and proof screenshot upload (Phase 3, member portal).
- 🟡 Record a payment with method **chip buttons**: done. Methods come from the country preset, not an editable "enabled methods" list.
- ❌ Transaction reference / ID, proof screenshot, notes, receivedBy, branch on a payment.
- ❌ Partial payments → dues.
- 🟡 Collection by payment method: the monthly report shows totals per method; no date-range report.
- ❌ Member-submitted payment flow + Pending Verifications queue.

## 3. Roles & permissions
- 🟡 Owner / Manager / Receptionist / Trainer roles with one permission table (`packages/shared/src/roles.ts`), checked by the server on every `/api/app` call and used by the new admin to hide menus and buttons (Phase 1). ❌ Member role (Phase 3). The classic screens still use the owner PIN and the gate PIN.
- ❌ `users/{uid}` docs, custom claims, staff invites.
- 🟡 Enforcement: the server checks the owner session or gate session on every call, and the rules deny all direct access. There are no per-role rules because there are no roles yet.
- ❌ Audit log.

## 4. Data model
- 🟡 See `docs/DATA_MODEL.md`. Collections today: `config`, `members`, `payments`, `checkins`, `alerts`, `secure`, `limits`. Most suggested collections do not exist yet.

## 5. Admin site
### 5.1 Auth
- 🟡 Classic screens: owner PIN login with a 14-day session and a wrong-PIN lock (5 wrong → 15 min).
- ✅ New admin (`/app`, Phase 1): staff email + password login (Firebase Auth), first owner set up with the owner PIN, forgot password by email, staff invites by email, HttpOnly session cookie (12 h idle, 7 days max), "sign out everywhere" when an account is switched off, limits on wrong tries.
### 5.2 Owner dashboard
- ✅ **(P2)** KPI tiles (today, this month, dues, payments to check, active, new, expired, frozen, check-ins, inside now), 12-month collection, new vs lost, method split, busy-hours heatmap (each chart has a hover tooltip and a table view), fees due in 7 days, dues, not coming lately, birthdays, new alerts, branch filter. ❌ lead follow-ups (Phase 4).
- 🟡 Cards for today's check-ins, fees due, this month's collection and unpaid scans today, plus alert bar. ❌ live occupancy, frozen, pending verifications, charts (12-month revenue, method split, new vs lost, peak-hours heatmap), birthdays, lead follow-ups, branch filter.
- ✅ Members with dues (Fees due list) and "Gayab" (at-risk: no check-in for N days, configurable, default 10).
### 5.3 Member management
- ✅ **(P2)** Full member form (photo, email, gender, DOB, address, emergency contact, health notes, goal, source, trainer, tags, waiver, WhatsApp consent, branch), member number `GYM-0001`, list with search, status / plan / tag / dues / soon / gayab filters, pages of 25, CSV import and export, profile with tabs (overview, payments & invoices, attendance calendar, freezes), renew, upgrade/downgrade with pro-rated credit, freeze / unfreeze, cancel / restore, new QR, printable ID card, WhatsApp. ❌ bulk message (Phase 4), transfer branch button (edit the branch in the form for now).
- 🟡 Add / edit / delete member (name, phone, plan, fee, join date, fee date, note, left). ❌ photo, email, gender, DOB, address, emergency contact, health notes, goal, source, trainer, referral, tags, waiver, consent.
- 🟡 List with search and filters (status chips) and "show more". ❌ filters by plan / trainer / branch / tags, proper pagination.
- ❌ Member profile page with tabs.
- 🟡 Classic screens: renew (Take fee), WhatsApp, print card with QR, new QR. The rest is in the new admin (above).
- 🟡 Bulk: ✅ import from a pasted list (300 at a time). ❌ CSV/Excel file import, export members CSV, bulk message.
### 5.4 Plans
- ✅ **(P2)** Plans by months or days, price, admission fee, type, hours, description, show on website, on/off, order. Promo codes (% or amount off, last day, most uses, only for some plans). Plans are mirrored back to `config/plans` so the classic screens keep working.
- 🟡 Plans with name, months and price (Settings). ❌ admission fee, plan types, discounts / promo codes, "show on website".
### 5.5 Payments & billing
- ✅ **(P2)** Partial payments, invoices `INV-00001` with tax (inclusive / exclusive), discount and promo, printable receipt / invoice page (print or save as PDF), WhatsApp receipt, dues list with ageing buckets (0-7, 8-30, 30+), verifications, refunds.
- 🟡 Record payment with method chips + WhatsApp receipt. ❌ partial payments, invoices, PDF receipt, pending verifications, dues aging buckets, refunds.
### 5.6 Check-in / attendance
- ✅ **(P2b)** Check-in is a **separate page, `/checkin`**, outside the admin. It opens with its own 6-digit check-in PIN (made by the owner/manager in Admin → Check-in screen, same PIN as the classic `/gate`), and the server lets it call only the check-in actions: no money, fees owed, sales, reports, members list or settings. A new PIN or "Turn off" signs every tablet out. 5 wrong PINs lock it for 15 minutes.
- ✅ **(P2)** Desk check-in view: camera scan, search by name / number / last 4 phone digits, today's list with "left" (check-out) and live inside count, any past day. Full-screen kiosk (`/app/kiosk`) with big green / yellow / red, photo, days left, sound, screen kept awake. Frozen and cancelled members are stopped. Rotating QR codes (30 s) are ready on the server; a setting turns printed cards off once the member app shows the live code (Phase 3). Adapter interface `CheckinDevice` for biometric / RFID. Security alerts page.
- ✅ Camera QR scanner page (BarcodeDetector, falls back to the bundled jsQR), works on a phone or tablet; screen stays awake.
- ✅ Big green / yellow / red result screen with sound. 🟡 Not a separate locked kiosk mode; no "days left" in the welcome text.
- ✅ Manual check-in by name or last phone digits.
- 🟡 Expired members are blocked (red) and the attempt creates a **security alert**. Grace period is configurable. ❌ frozen status.
- ✅ Signed QR (HMAC token; only its hash is stored; "New QR" revokes the old card). 🟡 Not rotating: a screenshot works until the owner makes a new QR.
- 🟡 Attendance per day (Attendance tab, pick a day). ❌ per-member calendar, check-out / live occupancy.
- ❌ Adapter interface for biometric / RFID.
### 5.7 Leads CRM — 🟡
- ✅ **(P3)** Trial requests from the website (Admin → Trial requests): WhatsApp / call buttons, stages New → Contacted → Came for trial → Joined / Not interested, a note, delete, and "Add as member" (fills the member form, marks the request Joined). ❌ Walk-in leads, follow-up reminders, sources report.
### 5.8 Personal training — ❌
### 5.9 Classes & scheduling — ❌
### 5.10 Workout & diet plans — ❌
### 5.11 Staff & payroll
- ✅ Staff accounts: add by email, role, branches, switch off / on, resend password link (Phase 1). ❌ shifts, payroll, commission.
### 5.12 Expenses & P/L — ❌
### 5.13 Shop / POS — ❌
### 5.14 Equipment — ❌
### 5.15 Communications
- 🟡 Templates with variables (`{name} {gym} {due} {amount} {days} {link} {method}`) for 4 messages: reminder, receipt, "gayab", welcome. Editable in Settings.
- 🟡 Sending through `wa.me` click-to-chat ✅; "reminded 2 days ago" is saved on the member. ❌ reminder queue page, message logs, the other default templates, MessagingProvider interface, announcements.
### 5.16 Referrals — ❌
### 5.17 Reports & export
- 🟡 Monthly fees report with totals by method and CSV download. ❌ all other reports, date ranges, PDF.
### 5.18 Settings
- 🟡 Gym name, city, phone, country (PK/IN), reminder days, grace days, gayab days, message templates, plans, gate PIN. ❌ logo/colours, branches, free currency/time zone/language, tax, invoice prefix, payment method list, freeze/no-show/commission rules, waiver, staff, GDPR tools.
- ✅ New admin (Phase 1): gym profile, contacts, region presets (PK / IN / EU / other), free currency, number/date format, time zone, calling code, default language, tax %, tax name, tax-inclusive, payment method list, invoice prefix, reminder / grace / gayab / freeze days, brand colour, opening hours, waiver text. Branches (add, edit, close, open again). Saved in `settings/gym` and `branches/*`. The classic screens still read `config/main` until Phase 2.
### 5.19 Audit log
- ✅ Every settings, branch and staff change and the first setup is logged in `auditLogs` with who, when and before → after. Owner-only screen with date, type and person filters (Phase 1). Member, payment and check-in actions get logged when those move over in Phase 2.

## 6. Customer site
- 🟡 6.1 **(P3)** Public website at `/` (server-rendered, fast on phones): home (hero picture, facilities, about, plans, trainers, reviews, gallery, contact), `/plans` (only active plans marked "show on website"), `/gallery`, `/tools` (BMI + daily calories), `/contact`, `/join` (free-trial form → Trial requests, then a WhatsApp button), WhatsApp button on every page, Google Maps link, SEO (title, description, Open Graph, schema.org ExerciseGym, `/sitemap.xml`, `/robots.txt`). Language and brand colour from Gym profile, Urdu right-to-left. Content in Admin → Website (owner + manager). ❌ Class timetable (comes with classes).
- 🟡 6.2 Member portal: the member card page shows the QR, plan, fee date, status and a 35-day attendance grid. ❌ login, payments, invoices, renew/freeze requests, classes, PT, plans, progress, streaks/badges, referral, notifications, profile, waiver, PWA.

## 7. Automation / scheduled jobs
- 🟡 Status (ok / soon / grace / expired) is **computed** from the fee date every time, so nothing needs a nightly "mark expired" job. ❌ reminder queue builder, churn score, other daily jobs. No Cloud Functions.

## 8. AI features — ❌

## 9. Non-functional
- 🟡 i18n: new admin in English / Urdu (RTL) / Hindi ✅. Classic screens English only until Phase 2.
- 🟡 Currency and date formatting: `Intl` with the gym's own currency, locale and time zone in the new admin ✅; classic screens still use PK/IN helpers.
- ✅ Responsive: phone-first admin with a drawer menu, tablet/desktop sidebar.
- ✅ Empty states, toasts, confirm dialogs. Loading skeletons and error boundaries in the new admin.
- 🟡 Server-side input cleaning on every action ✅ (no zod). ❌ E.164 phone storage (phones are stored as typed; converted for WhatsApp only).
- 🟡 Reads: whole member list is read per admin load (fine up to the 3,000-member cap). ❌ pagination, counters.
- 🟡 Dark/light toggle in the new admin ✅ (saved per staff account). Classic screens dark only.
- ✅ Accessibility basics (labels, aria-pressed chips, keyboard, reduced motion).
- 🟡 Demo data: the browser demo has 28 members. ❌ separate seed script with branches, leads, etc.
- ✅ Security headers: strict CSP, no inline scripts, X-Frame-Options DENY, camera only on own site.

## 10. Decisions (2026-12-18, by the owner)
- **Scope:** build phases 0–3 first (security, foundation, core, customer site), then start selling. Phases 4–6 only when clients ask.
- **Stack:** move to a **React + Vite + TypeScript monorepo**: `apps/admin`, `apps/customer`, `packages/shared`. The current logic (status, QR tokens, alerts, server API) moves into `packages/shared` and `api/`. Firestore data and collections stay as they are.
- **Files & jobs:** stay on the free Firebase plan. Use **Vercel Blob** for photos and payment screenshots, and **Vercel Cron** for daily jobs.
- **Data access:** keep the current server-gatekeeper model (browsers never touch Firestore; roles are checked in `/api`; rules allow only the server user). Not yet confirmed with the owner.

## Phase 0 — Security (done 2026-12-18)
- ✅ New `SESSION_SECRET` and `QR_SECRET` (random, set by Claude, never shown). Every old login is signed out.
- ✅ New `ADMIN_PIN` (set by the owner).
- ✅ New Firebase server user with a new email and password (set by the owner). The old server user was deleted.
- ✅ Live Firestore rules updated to the new server UID (deploy copy `growza-gym-live-deploy/firebase/firestore.rules`, published by the owner in the console).
- ✅ Live site redeployed. Checked: `/api/ping` → live; a fake card → 404 and gate login → "no PIN yet", which means Firestore reads work with the new user.
- 🟡 Firestore **writes** are confirmed once the owner signs in and saves Settings.
- ✅ Leftover Vercel temp env file deleted.
- Not rotated: `FIREBASE_WEB_API_KEY` (a public project identifier, not a secret) and `FIREBASE_PROJECT_ID`.

## Phase 1 — Foundation (done 2026-12-18, live since 2026-12-19)
- ✅ Monorepo: npm workspaces, TypeScript strict, ESLint, Vitest. `packages/shared` (types, roles, zod rules, Intl formatting, en/ur/hi texts, API contract), `server/` (Firestore REST store, Firebase Auth, sessions, actions), `api/app.ts` (one endpoint), `apps/admin` (React + Vite, served at `/app`).
- ✅ Pages: sign in, first owner setup, forgot password, dashboard, gym settings, branches, staff & roles, audit log, my profile. Phone drawer menu, dark/light, Urdu right-to-left.
- ✅ Checks: `npm run typecheck`, `npm run lint`, 26 tests (`npm test`), `npm run build`. Local run with in-memory data (`npm run dev:api`): setup, wrong PIN, invite, branch, audit, header check, screenshots on desktop, phone and Urdu.
- ✅ Classic screens (`/`, `/gate`, `/m.html`, `/api/*.js`) unchanged; the build copies them into `dist/` next to `dist/app`.
- ⏳ Not deployed. Before the live site: a preview deploy to check that Vercel builds `api/app.ts`, then the owner's manual steps below.
- **Owner's manual steps before the live switch:** Firebase → Authentication → Sign-in method: Email/Password on (already on for the server user). Firebase → Authentication → Settings → Authorized domains: add the live domain (for the reset-password emails). Then open `/app` once and create the owner account with the owner PIN.
- Deferred to Phase 2: `apps/customer` (Phase 3), moving the classic screens onto the new data (`config/main` → `settings/gym`), Vercel Blob logo upload.

## Phase 2 — Core operations (done and live 2026-12-19)
- ✅ Server: members, plans, promos, sales / upgrades / dues / refunds / verifications, invoices, receipts, check-in (QR, kiosk, desk), check-out, alerts, dashboard. All on `/api/app` with role checks and audit logs. New permissions `plans.manage` and `payments.refund` (owner + manager).
- ✅ Admin pages: Dashboard, Check-in, Kiosk, Members, Member profile, Payments, Dues, Payment checks, Security alerts, Plans & offers, Receipt. Settings got `memberPrefix` and `staticCards`. English / Urdu / Hindi.
- ✅ Same data as the classic screens: members, payments, checkins and alerts are shared, so the PIN panel and `/gate` keep working side by side. Settings and plans saved in the new admin are copied back to `config/main` and `config/plans`.
- ✅ Checks: `npm run typecheck`, `npm run lint`, 45 tests, `npm run build` (pages load on demand; jsQR only when the camera needs it). Local run with in-memory data: seeded plans, members, sales and check-ins; screenshots of every page on desktop, phone, light mode and Urdu; no browser errors.
- ✅ Deployed to growza-gym-live on 2026-12-19 (pages, API guard, on-demand page files and camera policy checked). **Owner's steps:** open `/app` → Members → press **"Give them numbers"** on the yellow note once (older members get `GYM-0001…` and the main branch). Check the plans in Plans & offers (they are copied from the classic plans on first save).
- Decision: member photos are small JPEGs (about 30 KB) stored in `memberPhotos/{id}` in Firestore, not Vercel Blob, so no new service or token is needed. Payment screenshots (Phase 3) will need Blob.
- Known: during a freeze the classic `/gate` still shows green (the fee date was moved forward). The new check-in and kiosk show "frozen".

## Phase 2b — Check-in screen moved out of the admin (2026-12-19, owner's request)
- Why: the admin holds money and sales; the entrance tablet should not. Same idea as the staff screens of the café app (each screen has its own PIN and can do only its own job).
- `/checkin`: separate page (its own bundle), PIN sign-in, desk view (camera, search, today's list, check-out) and kiosk view. Cookie `gym_gate` (HttpOnly, 90 days, ends when the PIN changes). The amount a member owes is hidden on this screen; it says "fees due, pay at the desk".
- Admin: the Check-in and Kiosk pages are gone from the menu; new **Check-in screen** page (owner + manager) shows the PIN, makes a new PIN, turns it off, and shows the address with a QR code. Security alerts and attendance stay in the admin.
- Server: actions `gate.status / login / logout / info / newPin / off`; check-in actions are marked `gate: true`. 5 new tests (50 in all).

## Phase 3A — Public website + trial requests (2026-12-20)
- Addresses: `/` is now the website. The classic PIN admin moved from `/` to **`/admin`** (same page, same PIN). `/app`, `/checkin`, `/gate` and the member card link `/m.html#k=…` are unchanged.
- Owner decisions: member login will be email + password; no payment screenshot upload — the member sends amount, method and transaction ID, and the rest of the talk (screenshot, trial booking) happens on the gym's WhatsApp Business.
- How it works: `api/site.ts` renders the pages (vercel.json rewrites `/`, `/plans`, … to it); Vercel's CDN keeps each page 2 minutes, so edits show within about 2 minutes. No inline styles or scripts (CSP unchanged): `/site/site.css`, `/site/site.js`, `/theme.css`. Pictures are shrunk to JPEG in the browser and served from `/img/{id}.jpg` with a 1-year cache.
- Trial form protection: hidden bot field, "too fast" check, 5 requests per network per 15 minutes, 60 per 15 minutes in all.
- Tests: 7 new (57 in all).

## Phase 3A+ — Premium website design (2026-12-20, owner's request)
- New look: dark + brand-colour gradient (the admin's factory lime is replaced by orange on the website only), Anton display font (self-hosted), 3D tilting hero picture with floating number cards, moving words band, count-up numbers, programs cards, 3-step "how to start", plans as a swipeable 3D carousel, trainers carousel, swipeable review cards, gallery, big call-to-action, premium trial form (floating labels, plan cards, success animation). Scroll reveals and parallax; everything still shows without JavaScript and stays still for people who ask for less motion.
- New website fields (additive): `kicker`, `stats[]`, `programs[]`.
- Admin → Website: **Fill with sample content** button (sample texts + pictures from `site/sample/`: free Pexels/Unsplash gym photos and AI-generated trainer faces, see `site/sample/CREDITS.txt`). Sample reviews are named "Sample review" on purpose: replace them with real member reviews, and the trainers and numbers with real ones, before sharing the site.

## 11. Security follow-ups found during this audit
- ⚠️ The laptop had malware from 4 to 16 December 2026. The live env (`SERVER_PASSWORD`, `ADMIN_PIN`, `FIREBASE_WEB_API_KEY`) was entered on 12 December, and the Vercel CLI login is from then too. **Rotate these before any real gym data goes in.**
- `D:\growza-gym\.env.8253f30b772c.tmp.local` is a leftover Vercel CLI file (holds only a `VERCEL_OIDC_TOKEN`). It is git-ignored. Delete it after the Vercel re-login.

## Phase 3A++ — Website v3 (2026-12-20, owner's request)
- Hero like the owner's reference: kicker, 3-line headline, longer text, two buttons, trainer faces + member count, cut-out bodybuilder photo on a glowing ring, floating glass cards (coaches, "Burned today" kcal bars, free trial chip) and a stats bar with icons.
- Plans and trainers carousels now always swipe (side padding lets the first and last card reach the middle), also when only 3 plans exist.
- Trial form is on the home page (section `#join`). `/join` now answers 301 → `/#join` (keeps `?plan=`), and is out of the sitemap. Plan buttons pick that plan in the form.
- Footer: menu, contact, hours and a Google Map (search for address + city, or gym name + city). CSP gained `frame-src https://www.google.com` for the map only.
- Until the owner saves Admin → Website for the first time, the site shows the sample content (pictures from `/site/sample/`); the admin page says so. Sample reviews stay named "Sample review".
- Hero photo: free Pexels stock photo (AI image sites block automatic downloads); trainer faces are AI-generated.

## Website + leads touch-ups (2026-12-20, owner's request)
- Hero photo now sits in a clean arch frame with a brand ring (no see-through blending), whole upper body visible on desktop and phone.
- Trial form: new first choice **Free trial** (picked by default), then the plans, then "Not sure yet".
- Admin: "Trial requests" renamed **Leads from website** (same `/app/leads` address, same `leads` data). Each card shows name, date, WhatsApp/phone number (big), email, package and their note in labelled boxes, with WhatsApp, Call and Delete. Status chips, notes and "Add as member" were taken off the card at the owner's request; the `stage`/`note` fields stay in the data, untouched.

## Counter screen /reception (2026-12-20, owner's request)
- Two ways in: the **owner** uses the full admin at `/app` (email + password). The **counter** (receptionist / cashier, one role: receptionist) uses `/reception`, a page of its own for the reception PC or tablet.
- Every counter person has their **own 6-digit PIN**, made by the owner in Admin → **Counter screen** (`/app/settings/desks`). People can be added there with only a name (no email); a receptionist who already has an email login can also get a PIN. New PIN / Remove PIN signs that screen out; switching the person off in Staff & roles does too. Only the owner sees PINs.
- On the counter: Dashboard (no money totals), Members (add, edit, take fees, receipts; no import/export), Dues, Leads from website. Not on the counter: reports, money totals, refunds, payment checks, plans, website, settings, staff, audit, PINs. The server enforces this (screen allow-list + receptionist rights), not just the menu.
- Each payment still records who took it (the PIN person's name).
- 5 wrong PINs from one network lock the counter screen for 15 minutes. The screen signs out after 12 hours unused, and after 7 days at most.
- A manager screen and a separate cashier role were considered and dropped at the owner's request (most gyms have an owner + counter staff only).

## ID card, scanner-only tablet, Attendance (2026-12-20, owner's request)
- **ID card**: vertical, card size (54 × 86 mm when printed), gym name on top, a big QR in the middle, name + member no. below, "Scan at the entrance". The long link is no longer printed.
- **Check-in tablet `/checkin`**: only the full-screen scanner now. A member shows their QR, the screen says who came, or why not (fee not paid, expired, frozen…), then clears. The desk mode (search, today's list) moved out.
- **Attendance** page (new, `/attendance` in the admin and on the counter):
  - Counter (`/reception/attendance`): Today, This week, This month (server allows at most the last 31 days), check in by name for a forgotten card, mark "Left".
  - Owner / manager (`/app/attendance`): also Last month and any dates (up to a year), visits per day chart, visits per member, full list, search by name.
  - Member profile → "Attendance" link shows one member's visits.
- New action `checkin.range` (perm `checkin.use`, not for the tablet). No new data.
- 2026-12-20: **Security alerts** (unpaid member scanned or let in) are now on the counter screen too (`/reception/alerts`): `alerts.list` / `alerts.seen` need `members.view` instead of `reports.view` (owner, manager, receptionist; not trainers or the check-in tablet).
- 2026-12-20: **Admin sidebar in sections** (owner asked: less crowded): Dashboard; People (Members, Attendance, Leads); Money (Payments, Dues, Payment checks, Security alerts); Gym setup (Plans & offers, Website, Gym profile, Branches); Staff & screens (Staff & roles, Counter screen, Check-in screen, Audit log, classic admin). Sections fold open/closed (remembered on the device; Gym setup and Staff & screens start closed; the section of the open page always shows). My profile moved under the name at the bottom.

## Security + look pass (2026-12-20, owner's request)
- **Card sharing blocked:** if a member's card is scanned again more than 90 s after they came in and they are still inside (not checked out, < 3 h), the gate shows yellow "card already used at …, see the desk", keeps the first entry time, and raises a security alert marked "Card used twice". The desk's "Let in" is never flagged. Tested (`ops.test.ts`).
- QR audit, no change needed: card tokens are 128-bit HMACs (only a hash is stored), live codes are signed and expire in ~90 s, "New card" revokes the old one, printed cards can be switched off, scan input is capped at 300 chars, the gate needs its PIN. Member numbers come from a transactional counter; new member docs are create-only.
- **Counter screen sound:** `alerts.since` (reads only new alerts, no member list) polled every 20 s while visible; a new alert plays a soft 3-note chime once and shows a corner card for 15 s.
- **Check-in tablet:** camera sleeps after 10 s without a card; a big centred "Scan your entry" button wakes it. Gate sounds are now soft sine/triangle notes (no buzzer).
- **Look:** admin accent = the website brand colour (`/theme.css`, orange by default) in dark and light; light/dark switch in the admin top bar (saved to the profile) and on the website header (saved on the device, `site/theme.js` applies it before paint). Emoji menu icons replaced by line icons; +/− on section headings removed.
- **Privacy policy:** Admin → Website → Privacy policy (empty = standard text). Shown at `/privacy`, linked in the footer, in the sitemap.

## Phase 3B — Member app /me (2026-12-20)
- ✅ Member sign-in with email + password at `/me` (own endpoint `POST /api/portal`, own cookie `gym_member`; staff and member logins can never be used for each other). 5 wrong passwords lock the email for 15 minutes.
- ✅ Staff invite: Member profile → Member app → "Invite to member app" (needs the member's email; refuses staff emails and emails another member uses). Firebase emails a "set your password" link; "Tell them on WhatsApp" sends the /me link. "Turn off" signs the member out at once.
- ✅ My card: live entry QR (changes every 30 s; a screenshot stops working), status, fee date, visits.
- ✅ Pay: renew (same or another plan) or pay dues; shows the gym's account details (Gym settings → "Where members send money"); member enters the transaction ID → a `pending_verification` payment that counts nowhere until staff approve it in **Payment checks** (approval works exactly like a desk payment, with invoice). Max 3 waiting; the same transaction ID can't be sent twice; cash is not offered; a waiting payment can be taken back. Then "Send screenshot on WhatsApp".
- ✅ History: last 35 days attendance, payments with status (paid / being checked / not accepted + reason). Profile: details (read-only), language, light/dark, change password by email, sign out.
- Tested: `server/test/portal.test.ts` (8 tests).

## Phase 3C — Member app requests (2026-12-21)
- ✅ Member app → Profile: **Freeze my membership** (first day, days, reason) and **Change my details** (name, phone, address, emergency contact; the email is the login, so that stays with the desk). One waiting request of each kind, can be taken back; the answer and the reason show under "My requests".
- ✅ Admin → **Member app** (`/app/requests`) and the counter (`/reception/requests`): approve or not accept (with a reason). The menu shows how many wait. Nothing changes until approval. Freeze approval uses the same rules as the desk freeze (`server/freeze.ts`); approved after the asked day = starts today. If the change is refused, the request waits again.
- ✅ Admin only: **Who has the app** (using it / invited, not opened / no app), search, invite or send the link again.
- Fixed: the counter's member profile showed the Member app card, whose buttons the counter may not use. It is hidden there now.
- Tested: `server/test/requests.test.ts` (6 tests) and the whole flow in a real browser (member, owner, counter).

## Fees: "Take fee" did not show in the admin (2026-12-21)
- Most likely cause of the owner's report: the **Record payment** button was below the screen (laptop and phone), so the form was closed without saving. Save buttons of long forms now stay in sight, the form says "Not saved until you press Record payment", closing it says the fee was NOT recorded, and an error scrolls into view.
- Real bug fixed: the member's new fee date was saved before the payment, so a failure in between left a paid member without a payment. Member, payment, invoice, audit line are now one commit (`updateMemberWith`, `Change.also`). Same for dues, refunds and approvals.
- Dashboard: any money change is seen at once (`stats/money.mark`), not after up to 60 s. A member payment approved in a later month is added to its own month. Payments and Dashboard reload when you come back to the tab; Payments left open overnight includes today.
- Tested: `server/test/fees.test.ts` and the owner's steps in a real browser.

## Backup (2026-12-21)
- ✅ Admin → **Backup** (`/app/settings/backup`, owner only): one JSON file with all data. Normal = last 90 days of attendance, alerts and audit log; a tick box takes all history. The dashboard reminds the owner after 7 days. Each download is in the audit log.
- Not in the file: PINs (`secure/*`), passwords (Firebase Authentication), Vercel settings (`QR_SECRET` and the others).
- ✅ Restore: `scripts/restore.ts` (see README). Compares first; adds only missing records unless `--overwrite`; never deletes.
- ❌ Automatic daily backup: needs Firebase's paid plan (Blaze) or a storage service. Not decided.
- Tested: `server/test/backup.test.ts` (7 tests, one fails when a new collection is not in the backup) and a real download put into a pretend database. Not yet tried against a real Firebase project.
