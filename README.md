# MHS Athletics Hub

Weight room timers, daily workouts and schedules for the MHS athletics department.

- **Coaches** sign in with a username and password. Each team's workout for the day is entered as a list of timer
  blocks. A block has a name you type (Get ready, Station 1, Rest...), a length, and any number of exercises with reps.
  Each exercise is for the **left side**, the **right side**, or **N/A (both sides)**. Everything is encrypted in the
  database.
- **The gym TV** is a paired screen (like a kiosk). It shows a huge countdown, the exercises and reps in large type
  (side by side when the two sides do different work), what is next, and beeps at 10 seconds and on each of the last 5
  seconds. When nothing is running it shows the clock, today's workouts and the quotes you picked for that TV.
  Every TV has its own settings (see "TV settings").
- **Phones** control the same timer (start, pause, skip, +/-30s). The TV can also be controlled from the TV itself.
- **Groups and coaches:** a workout can be split into named groups (Group A, Group B...) with one or several coaches in
  charge of each. A **Switch groups** button on the phone Remote flashes the TV, sounds a loud alarm there, and sends an
  urgent notification to the coaches of that workout's groups, and to nobody else. A **1 minute warning** button above it
  sends those same coaches a heads-up first, without touching the TV. Coaches are chosen with **Coaches on Site** on the
  Schedule page, where saved coach presets fill them in for you. See "Groups and Switch groups".
- **Notifications, your choice** (email through Resend, push through OneSignal): every person chooses, for each kind of
  message, push, email, both or neither (Settings, Notifications). Workout changes, the morning schedule, being put in a
  group, the urgent switch alert, TVs, people, quotes and password notices are all on the list. See "Notifications".

Stack: Next.js (App Router) + TypeScript + Tailwind, Supabase (Postgres), Vercel, Resend.

## How the pieces work

| Piece | Where |
| --- | --- |
| Timer engine (pure, fully unit tested) | `lib/timer/engine.ts` |
| TV and phone live view | `components/useTvFeed.ts`, `components/tv/*`, `app/tv/*` |
| Field encryption (AES-256-GCM) | `lib/crypto.ts` |
| Sessions, passwords, rate limits | `lib/session-token.ts`, `lib/password.ts`, `lib/rate-limit.ts`, `lib/client-ip.ts` (which visitor a request came from, behind Cloudflare) |
| Secured API wrapper (CSRF, auth, validation) | `lib/http.ts` |
| Database schema | `supabase/schema.sql` |
| Daily email | `app/api/cron/digest/route.ts`, `vercel.json` |
| Who gets which message (push and email) | `lib/notify.ts`, `lib/notify-prefs.ts` (the list of events and each person's choices), `lib/push-messages.ts` (the wording) |
| Push transport (OneSignal) | `lib/push.ts`, `app/api/push/test/route.ts`, `components/push.ts`, `components/PushCard.tsx`, `public/OneSignalSDKWorker.js` |
| Notification choices screen | `components/NotificationsCard.tsx`, `app/api/me/notifications/route.ts`, `app/api/me/test-email/route.ts` |
| Groups, Switch groups, 1 minute warning | `components/GroupsEditor.tsx`, `app/api/tvs/[id]/switch-groups/route.ts`, `app/api/tvs/[id]/switch-warning/route.ts` |
| Coaches on Site and coach presets | `components/CoachesOnSiteModal.tsx`, `components/useGroupPresets.ts`, `lib/group-preset-model.ts`, `lib/group-presets.ts`, `app/api/group-presets/`, `app/api/sessions/[id]/groups/route.ts` |
| Schedule month view | `lib/calendar.ts` (month grid and labels), `app/dashboard/schedule/ScheduleClient.tsx` |
| Workout presets and folders (and their order) | `lib/preset-model.ts` (the rules, shared with the browser), `lib/presets.ts` (encrypted storage), `app/api/presets/*`, `app/api/preset-folders/*`, `components/PresetsPanel.tsx`, `components/PresetModals.tsx`, `components/usePresets.ts` |
| TV updates itself after a release | `next.config.mjs` (build id and header), `lib/build-id.ts`, `lib/build-watch.ts` (the rules), `components/useAutoUpdate.ts`, `components/api.ts` (notes the id), `app/api/version/route.ts` |
| TV next-block animation | `components/tv/ExerciseStage.tsx` (the three layers), `lib/tv-stage.ts` (where they sit), `components/tv/TimerView.tsx`, `app/globals.css` |
| "Check this device" for push | `lib/push-diagnosis.ts` (the rules), `app/api/push/devices/route.ts`, `components/PushCard.tsx` |

**Sync model.** The server stores each TV's timer as an anchor (which block, and when it began on the *server* clock).
Every screen works out the exact position from that, so phones and the TV never drift. Screens poll every second while a
workout runs and every 2 seconds when idle (5 seconds while the tab is hidden). Each TV also reports in every 5 seconds
and counts as offline after 15 seconds of silence; the TVs page and the Today page refresh every 3 seconds.

## Sign-in model

- Everyone signs in with **username + password**. Email is only used for notifications.
- Every person is a full admin. They can add people, reset passwords and manage everything.
- When adding a person (or resetting a password) you choose: **issue a temporary password** (generated for you) or **type a
  custom one**; whether they **must choose their own** at first sign-in; an optional **note** shown on that screen; and
  whether to **email them the login and password**. The password is shown once on screen either way.
- Anyone can change their own name and notification email under **Settings**.
- A TV is paired once with a one-time 8-digit PIN (valid 24 hours). After that it stays connected; it never signs out.
  Anyone at the TV can control that TV's timer (by design); nothing else.

## Environments and databases

| | Production | Preview and local |
| --- | --- | --- |
| Chosen by | `VERCEL_ENV === 'production'` | everything else (including `npm run dev`) |
| Database | `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | `PREVIEW_SUPABASE_URL` / `PREVIEW_SUPABASE_SECRET_KEY` |
| Git branch | `main` | `preview` |

Local and preview can never reach the production database (the code refuses). The preview database is shared with
JacketOps, so **every table here is prefixed `ath_`**.

Never push straight to `main`. Push to `preview`, check the preview deployment, then run the
**Promote Preview to Production** workflow (GitHub → Actions). It fast-forwards `main` to `preview` and fails loudly
instead of overwriting anything.

## Setup

```bash
npm install
cp .env.example .env.local        # then fill it in (see below)
npm run dev                       # http://localhost:3000
```

1. Run `supabase/schema.sql` in the Supabase SQL editor of each database (safe to run more than once). Run it again on
   **production before promoting** whenever the app gains new columns (the notification and groups update adds
   `ath_users.notify_prefs_enc` and `ath_team_sessions.groups_enc`). Until then the site still loads, but saving a workout or
   notification choices will fail.
2. Create the first admin (prints a temporary password once):
   ```bash
   npm run create-admin -- --username=admin --name="Your Name" --email=you@example.com
   # production needs both flags:  --prod --yes-production
   ```
3. Sign in, choose your password, then add people under **People**, add a TV under **TVs**, and open
   `/tv` on the TV and type the PIN.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | production database (server only) |
| `PREVIEW_SUPABASE_URL`, `PREVIEW_SUPABASE_SECRET_KEY` | preview / local database |
| `SESSION_SECRET` | signs sign-in cookies (64 hex chars, different per environment) |
| `ENCRYPTION_KEY`, `BLIND_INDEX_SECRET` | field encryption (64 hex chars, different per environment) |
| `RESEND_API_KEY`, `RESEND_FROM` | email |
| `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY` | push notifications (optional; a separate OneSignal app for production and for preview) |
| `CRON_SECRET` | authorises the daily email route (Vercel sends it as a Bearer token) |
| `NEXT_PUBLIC_APP_URL` | public address used in emails (production) |

Generate a secret with `openssl rand -hex 32`.

> **Back up `ENCRYPTION_KEY` and `BLIND_INDEX_SECRET` for production.** If they are lost, the encrypted data
> cannot be read again. Vercel stores them write-only, so keep a copy in a password manager.

## Testing

```bash
npm test                 # unit tests: timer engine, encryption, sessions, passwords
npm run typecheck && npm run lint && npm run build
RESEND_API_KEY= npm run dev -- -p 3100     # terminal 1 (email off so no real mail is sent)
npm run test:e2e                           # terminal 2: 210+ checks against the preview database, cleans up after itself
npx playwright install chromium            # once
npm run test:browser                       # real browser: typing in every box, editor, TV screen, full screen, sign out
```

The push notification checks need the app started with a **fake OneSignal** (nothing real is contacted or sent):

```bash
ONESIGNAL_API_URL=http://127.0.0.1:3199 ONESIGNAL_APP_ID=00000000-0000-4000-8000-0000000000aa \
ONESIGNAL_REST_API_KEY=e2e-test-key RESEND_API_KEY= npm run dev -- -p 3100     # terminal 1
PUSH_MOCK_PORT=3199 npm run test:e2e       # terminal 2: 260+ checks, including 9b and 9c (every trigger, who is told, groups, Switch groups)
npm run test:push-browser                  # real browser: the Settings card, OneSignal under the security policy, the service worker
```

Without those variables, `npm run test:e2e` only checks that everything behaves when push is not set up, and
`PUSH_EXPECT=off npm run test:push-browser` checks the "not set up" screen.

The end-to-end test drives the real app (sign-in, forced password change, people, workouts, TV pairing, timer commands,
concurrency, encryption at rest, rate limits, CSRF) and refuses to run against production. The browser test types with
real key presses (set `ENGINE=webkit` to use Safari's engine) and also refuses to run against production. Run the
WebKit pass against `npm run dev`, not a production build: the production security policy tells browsers to upgrade
every request to HTTPS, WebKit applies that to `http://localhost` too, nothing loads, and the page never becomes
interactive. (That is a limit of testing on localhost, not a problem on the real HTTPS site.) CI runs lint, the type
check, the unit tests and a production build on every push.

## Security notes

- Passwords: bcrypt (cost 12), never stored or logged. The department rule is simple: any password with 4 or more
  characters (up to 72 bytes). Because short passwords are easier to guess, sign-in is rate limited per username and per
  visitor (5 wrong tries per username and 20 per visitor in 15 minutes). The site is served through Cloudflare, so the
  "visitor" is the real address Cloudflare reports (`cf-connecting-ip`), believed only when the connection really comes from
  Cloudflare's published ranges (a forged header is ignored), and an IPv6 visitor is counted by their whole /64 range.
- Sessions: signed, HttpOnly, SameSite=Lax cookies that last 24 hours. Changing or resetting a password signs the
  person out everywhere. Deactivating someone takes effect immediately. `proxy.ts` only checks a cookie's signature; the
  database check happens in the page. For that reason the sign-in page never redirects on the signature alone (it did once,
  and a cookie the database no longer accepted bounced between `/dashboard` and `/login` until the browser said "too many
  redirects"). `tests/proxy.test.ts` and the stale-cookie checks in the end-to-end test guard this.
- Every `/api` route validates input (unknown fields are rejected), checks the request came from our own site (CSRF),
  and never returns internal error details.
- Database: row-level security is on for every table with no policies, and `anon` is revoked. Only the server key works.
- Content-Security-Policy with a per-request nonce, HSTS, no framing, no sniffing.
- Encrypted columns (`*_enc`) bind the column name into the ciphertext, so values cannot be swapped between columns.
  Missing or wrong keys cause an error, never a silent fallback to plaintext.

## TV settings

On the **TVs** page, press **Customize** on a TV. Settings are saved (encrypted) per TV and apply within a couple of
seconds:

- **Side**: show both sides side by side, or only the left or right side (and rename them, e.g. "North wall").
- **Layout, text size, background** and **colors** (accent, work, rest, get ready).
- **What shows on the timer**: team, title, set/round counters, progress bar, up next, notes, block count, clock.
- **Last seconds**: when the timer turns red and whether it pulses.
- **Next block preview**: a set time before a block ends (15 seconds by default, 5 to 60), this block's exercises glide up and
  get a little smaller, a thin line draws in under them, and the next block (a small "NEXT · Row · 0:30" label, then its exercises
  and reps) rises into view underneath. When the block changes, that same next block glides into the main spot and grows to full
  size while the old one fades away: nothing is rebuilt or cut. Everything moves with transforms only (`components/tv/ExerciseStage.tsx`,
  the positions are worked out in `lib/tv-stage.ts`), so it stays smooth on a slow TV. Per TV, and it can be switched off.
- **When a workout finishes**: "Workout complete" stays on screen for a set time (15 seconds by default, 5 to 120), with
  a small countdown, then the TV goes back to its idle screen.
- **Updates itself after a release**: every deployment has its own id (Vercel's deployment id), stamped into the page and into an
  `x-build-id` header on every API answer. A TV asks the server for its state every second or two, so it notices a release within
  seconds and reloads itself onto the new version. It only does that at a quiet moment: **never while a workout is running or
  paused** (it waits for the workout to end), and not within 20 seconds of anyone touching the screen. A TV at the PIN screen asks
  `GET /api/version` once a minute instead. It tries a given version only once every ten minutes, so a stuck cache can never make it
  reload in a loop. The code is `components/useAutoUpdate.ts` (the rules are `lib/build-watch.ts`). **A TV that is already open runs
  the old code, so it needs one manual refresh after the first release that contains this; from then on it is automatic.** After a
  reload the browser may lock sound again until a key is pressed on the TV (unless the browser allows autoplay; the "sound is off"
  banner shows meanwhile). Do not run commands (such as `git`) inside `next.config.mjs`: in `next dev` it makes the page reload forever.
- **Sound**: nothing beeps by itself. Unlocking audio on the first key press or tap is silent (it used to play a loud tick, which
  sounded like a random beep on the PIN screen and on an idle TV). The only beeps are the timer's (10 seconds, last five, block end),
  one at the new level when a coach changes the volume, the Switch groups alarm, and the Test sound button.
- **Animations ignore "reduce motion"**: the fades and glides on the TV (next-block preview, "Workout complete", quotes) stay on even if
  the computer or TV browser has that accessibility setting on, because it is a wall display and honouring it made the exercises pop in
  instantly. Only the repeating pulses and flashes (last seconds, Switch groups banner, full-screen button glow) respect it.
- **Sound**: on/off, the 10-second beep, the last-5-seconds ticks, the end tone, volume (with a **Test sound** button).
  The beeps are loud square-wave tones; **100% is the loudest the TV's speakers can go** (also turn up the TV's own
  volume). The phone **Remote** page has a **TV volume** slider too: the TV beeps once at the new level so you can hear it.
- **Idle screen**: clock (12/24 hour), date, logo, today's workouts, a modest **countdown to the next workout** (for
  workouts with a start time), and **quotes**. Every quote you add under **Quotes** shows on every TV by itself, with
  nothing to tick: the TV checks for new ones every 10 seconds and shows a brand-new quote straight away. To keep one off
  a particular TV, untick it in that TV's Customize box. There is no built-in quote.
- **Controls**: whether the TV itself can start/pause/skip, how fast its control bar hides, the big **Full screen**
  button (large, centred at the top and gently glowing so nobody misses it; it disappears once the TV is full screen),
  and keeping the screen awake.

## Groups and Switch groups

Optional. In **Schedule**, every workout card has a **Coaches on Site** button (next to **Preset**). It opens a window with the
groups on the right: add groups (Group A, Group B...), name them and tap the coaches in charge of each, then press **Save
changes**. That is all it takes: **no preset is needed**. Several coaches can share a group, and one coach can be in several
groups. Groups are kept when you copy a day or duplicate a workout, and are stored encrypted. The TV is never told which coach
is in which group.

- **Coach presets** (the list on the left of Coaches on Site): press **Save as preset**, give the set of groups and coaches a
  name, and it is kept for every workout (shared by everyone who signs in). **Apply** on a preset fills the groups in; nothing
  is kept on the workout until you press **Save changes**, and a coach who is no longer active is left out (it tells you).
  Typing the name of an existing preset offers **Replace preset**; the trash can deletes one (workouts that used it keep
  their coaches). Making a preset never saves the workout. Names are unique (capitals and extra spaces do not count), up to 50
  presets. They are encrypted in the table `ath_group_presets`, which needs the "Round 8" block of `supabase/schema.sql` run on
  each database first; until then the left side says so plainly and everything else (choosing coaches, Save changes) still works.
- **Editing a workout never touches its coaches.** The Add/Edit workout form has no groups in it any more; saving a new title
  or exercises leaves who is in charge exactly as it is (so it cannot undo someone else's change). Coaches on Site saves only
  the groups, with its own call (`PUT /api/sessions/:id/groups`); coaches newly put in charge are told, and nobody gets a
  "workout updated" message for it. A duplicate still starts with the original's groups.

- **Switch groups** (a big button on the phone **Remote** while a workout runs): the TV flashes SWITCH GROUPS and sounds a loud
  three-part alarm, and an **urgent** notification (top priority, and it expires after 2 minutes so an old one never arrives
  late) goes to the coaches in charge of that workout's groups, each told about their own group(s). Nobody else is messaged.
  With no groups set up it only flashes the TV. A TV accepts up to 10 presses a minute.
- **1 minute warning** (the button just above Switch groups, also while a workout runs): the heads-up before a switch. It
  sends an **urgent** notification ("1 MINUTE TO SWITCH · team") to exactly the same coaches as Switch groups, each told
  about their own group(s), so they can get ready. It leaves the TV alone: no banner and no alarm in front of the athletes.
  Each coach has their own switch for it in Settings, Notifications (push only, on to start with), separate from the Switch
  groups alert, so one can be turned off without the other. If the dashboard is open on a coach's phone it also plays the
  short double beep and one buzz (the Switch groups alarm is longer and louder, so the two cannot be confused). It has its
  own limit of 10 presses a minute per TV and is recorded in the audit log as `timer.switch_warning`.
- **Being put in a group** sends that coach a message (one message per coach, even for several workouts), for workouts from
  today up to two weeks ahead. Renaming a group, or saving again, sends nothing.
- **Sound.** A web notification cannot carry its own sound file, so a coach's phone plays its normal notification sound. To
  make the alert hard to miss, the TV sounds the alarm in the room, and when the app is open on a coach's phone it plays the
  same loud alarm and vibrates (Android). How loud notifications are on the phone itself is a phone setting.

## Schedule: Week and Month view, and workout presets

The **Schedule** page has a **Week | Month** switch at the top. Week is the seven-day strip; Month shows the whole month at a
glance (team names on a wide screen, dots on a phone). Either way, press a day to see and edit its workouts below. The arrows and
**Today** move by a week or a month, and the view you picked is remembered in that browser.

On the left is the **Presets** panel (on a phone it folds away until you tap it).

- **Make a preset:** press **Preset** on any workout. It keeps the workout's blocks, exercises, notes, start time, team and
  group *names*, but not the date or which coach is in each group (those change from day to day). Pick a folder, or make a
  new one right there. The server reads the saved workout itself, so a preset can never contain anything the workout didn't.
- **Folders:** make, rename and delete folders (**Folder** button, or the pencil and bin beside a folder). Deleting a folder keeps
  its presets: they just have no folder. Drag a preset onto a folder to move it (computers), or use **Edit** (rename and move).
  With more than six presets a search box appears.
- **Put them in your order:** drag a preset to the spot you want, in the main list or inside a folder (a line shows where it will
  land: top half of a preset drops it above, bottom half below; drop on a folder to put it at the end). On a phone, or without a
  mouse, use the small up and down arrows on each preset. The order is shared by every coach. New presets go to the end of their
  folder. Until someone reorders, presets stay A to Z. Keeping an order needs one database line, run it once on each database:
  `alter table ath_presets add column if not exists sort_order integer not null default 0;` (it is the "Round 6b" line in
  `supabase/schema.sql`). Without it, moving presets between folders still works; only the custom order cannot be saved, and the
  panel says so.
- **Apply to days:** press **Apply** on a preset, tick any days on the calendar (or **Mon to Fri this month**), optionally change
  the team or start time, and **Add to N days**. Each day gets its own copy of the workout, with the groups but nobody in charge
  yet. A day that already has the same team's workout with the same title is skipped and reported, so a double tap can't
  double-book a day. Up to 31 days at a time. Coaches are told about new workouts for today or tomorrow the same way as when a
  day is copied (one message per day).
- **Changing what is inside a preset:** apply it to a day, edit that workout, save it as a new preset and delete the old one.
- **Stored** encrypted in `ath_presets` and `ath_preset_folders` (names, team, title, notes, blocks and groups). Run
  `supabase/schema.sql` on each database first: until you do, the panel says so plainly and the rest of Schedule keeps working.

## Notifications

In **Settings** every person has a list of everything they can be told about, each with a **Push** and an **Email** switch:
a workout added, changed or removed, a whole day copied, the morning schedule, being put in a group, the 1 minute switch warning and the Switch groups alert
(both push only), a workout started on a TV, a TV connected or removed, people added or removed, quotes added or removed, and their
own password changing. **Everything**, **Just the essentials** and **Nothing** set the whole list in one tap, and
**Only workouts I'm in charge of** limits the workout messages and the morning schedule to workouts where that person is in a group.

- **Defaults:** push for workout changes, group messages and security notices; push and email for the morning schedule;
  everything else off until someone turns it on. The person who made a change is never told about their own change.
- **Email** uses the same words as the push message, with a button to open the Hub and a line naming the Settings option that
  turns it off. Addresses that are only placeholders (like `...@athletics.invalid`) are skipped. **Send me a test email**
  on the same page proves email works end to end for that person.
- **Stored** as encrypted `notify_prefs_enc` on the person, keeping only what they changed. The older daily-email switch is the
  morning email, so the two can never disagree.
- Everything is best effort: a notification that cannot be sent never stops a save or the morning job.

## Push notifications

Optional. Without the two OneSignal variables everything below is off and nothing else changes.

- **What people get:** a notification when a workout for **today or tomorrow** is added, changed, moved away or removed
  (never for the person who made the change; saving without changing anything sends nothing), one message when a whole day is
  copied onto today or tomorrow, and the **morning schedule**, sent by the same daily job as the email, after it.
- **Turning it on:** each person opens **Settings → Notifications** on each device and presses **Turn on notifications**. They can
  send themselves a test, or turn it off for that device. iPhones and iPads must first add the app to the Home Screen
  (Share → Add to Home Screen) and open it from there (iOS or iPadOS 16.4 or newer).
- **"It says On but nothing arrives"** (seen on a Samsung phone): "On" only shows when this device really has an id from OneSignal
  (a browser can allow notifications and still never finish signing up). If it didn't, the card says **Not working yet** and
  offers **Fix this device**. **Check this device** compares the phone with what OneSignal has for that person (never showing
  push addresses) and says which step failed. If every check passes, the phone itself is holding the message back, and the card
  lists what to change: the browser's notification category set to "Silent", Do Not Disturb, and on Samsung phones **Battery,
  Background usage limits** (turn off "Put unused apps to sleep" and take Chrome or Samsung Internet out of Sleeping and Deep
  sleeping apps, then set the browser to Unrestricted). Chrome is more reliable than Samsung Internet for notifications.
  School networks that block Google's push service (TCP ports 5228 to 5230) also stop Android phones; try mobile data.
- **How phones are found:** after sign-in the browser tells OneSignal "this device belongs to user X" (our user id, nothing
  else), and the server sends to users, so no device information is stored in our database. Signing out unlinks the device.
  Deactivated people are no longer sent anything.
- **Setting it up (once per environment):** in OneSignal create a **Web** app whose site address is exactly the site's address
  (production: `https://athletics.meridianmediadepartment.com`; the preview address needs its own OneSignal app, because web push
  is tied to the address). Keep the default service worker file name; the file is already in `public/`. Then add
  `ONESIGNAL_APP_ID` and `ONESIGNAL_REST_API_KEY` in Vercel (Production for the production app, Preview for the preview app) and redeploy.
- **Privacy:** a notification contains the team name, day, time and workout title, nothing else. The REST key stays on the server.
- **Security policy:** only `/dashboard` pages may talk to OneSignal (the login page and the gym TV never do), `worker-src 'self'`
  is allowed, and `OneSignalSDKWorker.js` is left out of the nonce policy in `proxy.ts` so it can load OneSignal's code.
- **Which messages each person gets** is their own choice, per kind of message (see "Notifications" above).

## Gym TV notes (ChromeOS)

- Open `https://<your-domain>/tv` in Chrome, pair it once, then press the **Full screen** button (top right; it disappears
  while full screen, and **Esc** leaves full screen). With TV controls turned on, the **F** key does the same.
- Browsers keep sound locked until someone presses a key or clicks once after the page loads. For an unattended TV, IT can
  allow autoplay for the site with the Chrome policy `AutoplayAllowlist`.
- The screen is kept awake while the page is open (Chrome 84+). If the TV still sleeps, change the device's power settings.
- The TV keeps counting from its last known state if the network drops, and shows an **Offline** badge.

## Hosting limits to know about

- Vercel **Hobby** includes 1,000,000 function calls a month. The faster refresh means one TV that is on 12 hours a day uses
  roughly 650,000 while idle, and running timers and phones add more. With several screens, move to the Pro plan.
- Supabase **free** projects pause after about a week without activity and have no automatic backups. Use a paid plan
  for production.

## Not built yet

Powerlifting meets (events, athletes, attempts, scoreboard) are planned as a later module.
