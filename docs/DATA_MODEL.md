# Data model — Growza Gym

Audit date: 2026-12-18. Source of truth: `api/_lib/core.js` (store) and `js/actions.js`.

## How data is accessed
- Browsers **never** read Firestore. All reads and writes go through `/api/*`.
- The server signs in as one Firebase Auth user (`SERVER_EMAIL` / `SERVER_PASSWORD`). The rules allow only that UID.
- Dates are plain `YYYY-MM-DD` strings in the gym's time zone (`settings.tz`, minutes from UTC). Times are `Date.now()` milliseconds.
- Money is a whole number in the gym's currency (no decimals).

## Current collections

### `config/main` — gym settings (one doc)
| Field | Type | Notes |
|---|---|---|
| name, city, phone | string | |
| country | `'pk'` \| `'in'` | picks currency, phone code, time zone and payment methods from `G.COUNTRIES` |
| tz | number | minutes from UTC (300 = PK, 330 = IN) |
| soonDays, graceDays, gayabDays | number | 3 / 3 / 10 by default |
| tpl | map | WhatsApp templates: `remind`, `receipt`, `gayab`, `welcome` |

### `config/plans` — plans (one doc)
`{ list: [{ id, name, months, price }] }`, at most 20 plans.

### `members/{id}` — id: 10 random lowercase chars
| Field | Type | Notes |
|---|---|---|
| id, name, phone | string | phone stored as typed (not E.164) |
| planId | string | → `config/plans.list[].id` |
| fee | number | the member's usual fee |
| joined | date string | |
| dueDate | date string | **next fee date**; status is computed from it |
| note | string | |
| left | bool | owner marked "left the gym" |
| visits | number | check-in count |
| recent | string[] | last 62 check-in days |
| lastIn | ms | last check-in time |
| keyV | number | card version ("New QR" bumps it) |
| keyHash | string | sha256 of the card token; the token itself is never stored |
| remindedAt, remindKind | ms, string | last WhatsApp reminder |
| created | ms | |

Status is **not stored**. `G.status()` works it out from `dueDate`, `soonDays`, `graceDays` and `left`: ok / soon / grace / expired / left.

### `payments/{id}` — id: 12 random chars
`{ id, memberId, name, amount, method, plan, months, from, to, at, day, month, first? }`
Queried by `month` (`YYYY-MM`).

### `checkins/{day}_{memberId}` — one per member per day
`{ id, memberId, name, day, at, color, key, how: 'qr' | 'desk' | 'owner' }`
Queried by `day`. Red (denied) scans are written here too, with `color: 'red'`.

### `alerts/{day}_{memberId}` — security alerts (unpaid member scanned or let in)
`{ id, memberId, name, phone, day, at, firstAt, count, color, key, text, fee, how, seen, seenAt?, paid, paidAt? }`
Queried by `day >=`, `seen ==`, `memberId ==`.

### `secure/gate` — gate tablet PIN
`{ pin, v, at }`. `v` goes up on every new PIN or "off", which signs the gate tablet out.

### `limits/ip_{hash}` — wrong-PIN counter per network + role
`{ windowStartMs, count, blockedUntilMs }`

## Added in Phase 2 (2026-12-19) — nothing renamed or deleted

All written only by the server (`/api/app`). Classic code ignores the new fields.

### New fields on old collections
- `members`: `code` (GYM-0001), `branchId`, `phoneE164`, `email`, `gender`, `dob`, `address`, `emergencyName/Phone`, `health`, `goal`, `source`, `trainerId`, `tags[]`, `dueAmount` + `dueSince` (part-paid fee), `periodFrom`, `freeze {from,to,reason}`, `freezeHistory[]`, `cancelledAt`, `cancelReason`, `waiverSigned`, `consentWhatsapp`, `hasPhoto`, `updatedAt`. `dueDate` stays the fee date; a freeze moves it forward by the frozen days.
- `payments`: `kind` (membership / admission / dues / upgrade / refund), `status` (completed / pending_verification / rejected), `planId`, `reference`, `notes`, `receivedBy`, `receivedByName`, `branchId`, `invoiceId`, `invoiceNo`, `dueAfter`, `rejectReason`, `verifiedBy/At`, `refundOf`. Old payments without `status` count as completed. A refund is a payment with a negative amount.
- `checkins`: `allowed`, `denyReason`, `branchId`, `by`, `checkoutAt`; `how` can also be `kiosk` or `desk`.
- `settings/gym`: `memberPrefix` (default GYM-), `staticCards` (default on: printed QR cards work).

### New collections
- `plans/{id}` — `{ id, name, months | days, price, admissionFee, type, hours, description, visibleOnWebsite, active, order }`. Filled from `config/plans` on the first save; every save is copied back to `config/plans` (day plans are rounded to months there).
- `promos/{CODE}` — `{ code, kind: percent | flat, value, active, validTo, maxUses, uses, planIds[], createdAt, updatedAt }`.
- `invoices/{id}` — `{ id, number INV-00001, memberId, memberName, memberCode, branchId, day, at, items[{label, amount}], subtotal, discount, discountLabel, tax, taxPercent, taxLabel, taxInclusive, total, paid, due, paymentIds[], by, byName }`. A later payment on the same member first pays off open invoices.
- `memberPhotos/{memberId}` — `{ dataUrl }`, a JPEG of at most 360 px (about 30 KB). Kept apart so the member list stays small.
- `counters/{member|invoice}` — `{ n }`, next number.
- `stats/m-YYYY-MM` (`mmonth`, collection per month) and `stats/d-YYYY-MM-DD` (`dday`, check-ins per weekday/hour) — cached sums for the dashboard; past months and days are written once, the current ones are always counted fresh.

### `secure/gate` (existing doc, now also used by the new check-in screen)
`{ pin, v, at }` — the 6-digit check-in PIN. The classic `/gate` and the new `/checkin` share it. `v` goes up on every new PIN or switch-off, which signs every tablet out. Only the server reads it; the owner/manager sees the PIN in Admin → Check-in screen.

### Migration
- `members.migrate` (button on the Members page, owner/manager): gives older members a member number, `branchId: main`, `phoneE164` and `dueAmount: 0`, 300 at a time. Safe to run again. Nothing is deleted.

## Added in Phase 3A (2026-12-20) — nothing renamed or deleted
- `website/main` — `{ heroTitle, heroText, about, facilities[], testimonials[{name, text}], trainers[{name, title, bio, imageId}], logoImageId, heroImageId, galleryIds[], mapUrl, metaDescription, trialOn, updatedAt }`. Missing doc = empty website (defaults).
- Later on 2026-12-20, `website/main` also got `kicker`, `stats[{value, label}]` (≤ 4) and `programs[{title, text, imageId}]` (≤ 6); old docs read them as empty.
- Later on 2026-12-20: `website/main.privacyText` (string, ≤ 12000; empty = standard text). `alerts/{day}_{memberId}.share` (optional boolean): the card was scanned again while its member was inside. No migration needed (missing = empty/false).
- Phase 3B (2026-12-20): new collection `memberLogins/{uid}` `{ uid, memberId, email, sv, active, language?, theme?, invitedAt, invitedBy, lastLoginAt }` (one Firebase login per member; sv + 1 signs out). `settings/gym.payInfo` (string ≤ 600). Member-app payments reuse `payments/{id}` with `status: pending_verification`, `receivedByName: "Member app"`. No migration needed.
- `website/images` — `{ list[{id, at}] }`, the index of uploaded pictures (at most 80). A picture taken off the website is deleted on the next save; one uploaded but never saved is deleted a day later.
- `siteImages/{id}` — `{ id, dataUrl, at }`, a JPEG data URL under 480 KB; id is 12 random chars and never reused.
- `leads/{id}` — `{ id, name, phone, email, interest, message, source: website, stage: new|contacted|trial|joined|lost, note, createdAt, updatedAt, updatedBy }`.
- `limits/…` — also used for the trial form (`lead|ip`, `lead|all`).

## Indexes
Every query (Phase 2 included) filters on one field only, so Firestore's automatic single-field indexes are enough. There is no `firestore.indexes.json` yet.

## Mapping to the suggested model (prompt section 4)

| Suggested | Today | Plan (nothing is renamed or deleted) |
|---|---|---|
| `settings/gym` | `config/main` + `config/plans` | Keep `config/main`; add the new fields to it (currency, timezone, locale, tax, enabled methods, branding…). A one-time migration is only needed if we move to `settings/gym`. |
| `branches` | — | New. Existing data gets `branchId: 'main'` (migration script). |
| `users` | — (PIN login) | New. Owner/staff accounts with roles. |
| `members` | `members` | Keep. Add fields (memberCode `GYM-0001`, email, photo, gender, DOB, emergency contact, trainer, tags, status override for frozen/cancelled, consent). `dueDate` stays as the fee date. |
| `plans` | `config/plans.list` | Keep in place, or move to a `plans` collection with a migration (needed for admission fee, type, "show on website"). |
| `memberships` | folded into `members.dueDate` + `payments.from/to` | New collection only if freeze history, upgrades and partial dues are built. Old payments can be converted by a script. |
| `payments` | `payments` | Keep. Add `status`, `reference`, `proofPath`, `notes`, `receivedBy`, `branchId`, `invoiceId`, `due`. |
| `invoices` | — | New. |
| `checkins` | `checkins` | Keep. Map `how` → `method`; `allowed` = `color !== 'red'`; `denyReason` = `key`. |
| security alerts | `alerts` | Not in the prompt. Keep (the user asked for it). |
| `leads`, `pt*`, `classes`, `classSessions`, `bookings`, `workoutPlans`, `dietPlans`, `progressLogs`, `staffAttendance`, `payroll`, `expenses`, `products`, `sales`, `equipment`, `maintenanceLogs`, `referrals`, `announcements`, `notifications`, `messageTemplates`, `messageLogs`, `auditLogs` | — | New, phase by phase. Templates live in `config/main.tpl` today. |

### Website v3 note (2026-12-20)
- No new collections or fields. While `website/main.updatedAt` is 0 (never saved) the website renders `sampleWebsite()` from @gym/shared, whose picture ids are `s:<name>` → `/site/sample/<name>.jpg` (never stored).

### Counter screen (2026-12-20)
- `secure/desks` `{ list: [{ uid, pin, v, at }] }`: each counter person's 6-digit PIN (unique), `v` raised on every new PIN. Server-only; the owner reads it through `desk.pins`.
- `users/{uid}` may now have `email: ''` for a PIN-only counter person (uid `desk…`, role `receptionist`). Nothing renamed or removed.
- Cookie `gym_desk_reception` (signed, separate from the admin's `gym_staff`): `{ uid, sv, pv, screen, start, iat }`.

### Member app requests (2026-12-21)
- New `memberRequests/{id}`: `{ id, memberId, name, code, branchId, kind: freeze | profile, status: pending | approved | rejected | withdrawn, at, note, from, days, changes, before, reason, decidedAt, decidedByName }`. Server-only. Nothing renamed or removed.

### Money mark (2026-12-21)
- New `stats/money` `{ mark }`: changes with every payment; the dashboard rebuilds when it differs. Nothing renamed or removed.

### Backup note (2026-12-21)
- New `backups/last` `{ at, by, docs, full }`: when the owner last downloaded a backup. New collections must be added to `BACKUP_COLLECTIONS` (`packages/shared/src/backup.ts`).
