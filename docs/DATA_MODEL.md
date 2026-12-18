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

## Indexes
Every query uses one field only, so Firestore's automatic single-field indexes are enough. There is no `firestore.indexes.json` yet.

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
