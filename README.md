# Growza Gym

Simple gym software for Pakistan and India. No app to install: everything runs in the phone browser.

**Pages**

| Page | Who uses it | What it does |
|---|---|---|
| `/` (index.html) | Owner | Left sidebar: Dashboard, Security alerts, Members, Fees due, Gayab members, Attendance, Settings |
| `/gate.html` | Phone or tablet at the entrance | Scans the member card QR: green (come in), yellow (come in, fees due), red (stop, fees due) |
| `/m.html#k=…` | Member | Their own card: QR, fee date, visits this month |

**Features**

1. QR check-in
2. Red screen when the fees are over
3. List of fees due
4. WhatsApp reminder in one click (opens the owner's own WhatsApp, so there is no API or cost)
5. Fee record with a WhatsApp receipt (moves the fee date forward)
6. Owner dashboard
7. "Gayab" list of paid-up members who stopped coming
8. **Security alerts**: when a member with unpaid fees scans their QR (or is let in at the desk), the admin shows an alert with a sound and a badge.
   - Red = stopped at the gate. Yellow = came in during the extra days.
   - The admin checks every 20 seconds (every 60 in a background tab).
   - Taking the fee closes the alert.

## Demo mode

If no server settings exist, or the site is opened as a file, it runs as a **demo**:

- It uses a sample gym called "Iron Fit Gym" with 28 members.
- The data stays in that browser only.
- The owner PIN is **1234**.

The demo is good for Instagram reels and for showing clients. `?demo` on any page forces demo mode.

## Going live for a gym (about 20 minutes)

1. **Firebase:** create a new project and turn on **Firestore** (production mode, region `asia-south1`).
2. **Server user:** in Authentication → Sign-in method, turn on Email/Password. Then go to Users → Add user, for example `server@<gym>.app` with a long random password. Copy that user's **UID**.
3. **Rules:** in `firebase/firestore.rules`, replace `SERVER_UID` with that UID. Then run:
   `firebase deploy --only firestore:rules --project <project-id>`
4. **Vercel:** import this folder as a new project. In Settings → Environment Variables add:

| Name | Value |
|---|---|
| `FIREBASE_PROJECT_ID` | the Firebase project id |
| `FIREBASE_WEB_API_KEY` | Project settings → Web API key |
| `SERVER_EMAIL` | the server user's email |
| `SERVER_PASSWORD` | the server user's password |
| `ADMIN_PIN` | the owner's PIN (4–8 digits) |
| `SESSION_SECRET` | 32+ random characters |
| `QR_SECRET` | 32+ random characters. Never change it later, or every member card stops working. |

5. **Check the connection** before going live: copy `.env.example` to `.env.local`, fill it in (or run `vercel env pull .env.local`), then run `node scripts/check-setup.mjs`. It tests the settings, the server sign-in and a Firestore write/read, and never prints a secret.
6. Deploy with `vercel --prod`. `/api/ping` now answers `{"live":true}`.
7. Open the site, log in with the owner PIN, and go to **Settings**:
   - Fill in the gym name, phone and country.
   - Set up the plans.
   - Press **Make gate PIN**.
8. Import the old register: **Members → Import list**. Then send each member their card on WhatsApp.

Never commit secrets: `.env*` files are in `.gitignore`.

## Changing the Firebase project

Everything about Firebase is in the Vercel environment variables plus `firebase/firestore.rules`. To move a gym to another Firebase account:

1. Repeat steps 1–3 above in the new project.
2. Change the four `FIREBASE_*` / `SERVER_*` values in Vercel.
3. Redeploy.

Keep `QR_SECRET` the same, so member cards keep working. The data does not move by itself: a new project starts empty. Download a backup first and restore it there.

## Backup and restore

The owner downloads a backup in Admin → **Backup**. To put one back:

1. Make a file with the settings of the gym to restore into (same names as `.env.example`), for example `.env.restore`. It is ignored by git; delete it afterwards.
2. Compare, which changes nothing: `npx tsx scripts/restore.ts <backup.json> --env .env.restore`
3. Check the project name it prints. Add `--write` to put missing records back, and `--overwrite` as well to replace records that differ.

Afterwards make new check-in and counter PINs. In a new Firebase project, staff and members also need new logins, because passwords are not in the file.

## How it works

- `js/core.js` holds the shared rules: dates, status, phone numbers and WhatsApp. They run in the browser and on the server.
- `js/actions.js` holds what each screen may do. The server (Firestore) and the demo (localStorage) use the same code.
- `api/*` are Vercel functions. The server signs in as the one Firebase user, and the rules allow only that user.
- **Member card:** the card code is an HMAC of `QR_SECRET` plus the member and the card version. Only its hash is stored. "New QR" makes a new code, and the old card stops working.
- **Wrong PINs:** after 5 wrong tries the network is locked for 15 minutes (owner and gate counted separately).
- **Gate scanning:** uses the phone's own QR reader where available, otherwise the bundled jsQR.
- **Libraries** are kept in `js/vendor/`, with no CDN:
  - qrcode-generator (MIT)
  - jsQR (Apache-2.0, see `jsQR-LICENSE.txt`)
