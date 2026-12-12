# Scheduler — AI Handoff

You are picking up an in-flight personal habit/scheduling PWA built for Cameron Thomas. Read this entire file before touching anything. Cameron iterates fast and expects you to bias toward action — don't ask him to clarify trivial calls; pick the obvious interpretation and ship.

---

## 1. What this thing is

**Scheduler** (formerly "Compass") is an offline-first Progressive Web App. Cameron installs it on his iPhone via Safari → "Add to Home Screen." It tracks daily habits across pillars (Prerequisite, Spiritual, Health, Strategy, Expansion, Enjoyment), produces a Daily Score with momentum analytics, plays binaural beats, and ships monthly award badges.

- **Live URL:** https://kamrynme.github.io/compass/
- **Admin dashboard:** https://kamrynme.github.io/compass/admin.html (Supabase Auth email + password login; credentials are NOT in the repo, ask Cameron)
- **GitHub repo:** https://github.com/KamrynMe/compass (`main` branch only; GH Pages serves it directly)
- **Local working copy on disk:** `C:/Users/cthom/Downloads/Claude Many/Claude (compass app)/compass-project/`

Cameron is one of ~5 users at most, but the app is built to scale gracefully. He's the only admin.

---

## 2. Stack — these are non-negotiable

- **Vanilla HTML / CSS / JS.** No React, no bundler, no `npm install`, no Tailwind. All scripts are plain `<script src="…">`.
- **Inter font** from Google Fonts. Body text ≥ 16px. **Never italicize body text.**
- **44 × 44 px minimum tap targets** (iOS guideline).
- **IndexedDB** is the local source of truth (database name: `CompassDB`, stores: `days`, `settings`).
- **Supabase** is admin-only mirror + feedback table. Public anon key only — never check in a service-role key.
- **Chart.js** loaded from CDN for charts. No other libraries.
- **Service worker** at `/service-worker.js` with a `CACHE` version constant. **Bump it on every push** or Cameron's iPhone won't pick up the new bundle.
- **GitHub Pages** is the only deploy target. No build step. Push to `main`, wait ~1 minute, it's live.

---

## 3. File map (relative to repo root)

```
admin.html               Admin feedback dashboard (separate single-file page)
index.html               Main app shell — script tags + tabbar layout
manifest.json            PWA manifest
service-worker.js        Cache version + asset list (BUMP CACHE every push)
supabase-feedback.sql    SQL migrations for the feedback table (run by hand in Supabase)
AI-HANDOFF.md            ← you are here
README.md                User-facing readme (rarely touched)
css/
  styles.css             ALL styles — dark mode vars + light mode vars at top
js/
  questions.js           ORIGINAL_QUESTIONS + custom goals + pillars + score multiplier
  storage.js             IndexedDB wrapper, getDay / saveDay / exportAll / importAll
  today.js               Today view — momentum tile, score row, habit sliders, weather
  calendar.js            Calendar grid, day modal, swipe between months, top correlations
  analytics.js           All charts: Daily Score, slider trends, pillar %, scatter, ranking
  correlations.js        buildVariableCatalog (incl. 7d/30d avg variants) + Pearson r
  achievements.js        Awards/tier badges (SVG), streak, monthly ledger
  beats.js               Binaural beats engine + Circadian auto-mode + custom songs
  settings.js            All settings cards (Theme, Wake, Location, Reminder, Goals,
                           Circadian, Inbox, Feedback, Advanced, About, Storage)
  sync.js                Supabase cloud sync + admin login + submitFeedback
  feedback.js            (sound effects + flashCheck for habit slider toggles)
  app.js                 Router + navigate() + tab double-tap + wake-prompt
icons/                   Apple-touch-icon + PWA icons
```

---

## 4. The data model

### `days` store (IndexedDB)
Each day record:
```js
{
  date: "2026-05-20",           // YYYY-MM-DD, primary key
  createdAt: ISO,
  lastEditedAt: ISO,
  sliders: { circumstances, mood, productivity, strength },  // 0..100 each
  weather: { temp6am, temp3pm, realFeel3pm, precipitation, fetchedAt },
  questions: {
    q8: { value: 0..100, note: '', firstSetAt: ISO|null },
    q1: { value, note, firstSetAt },
    // …
  },
  intentions: '',
  images: [ { id, dataUrl, takenAt } ],
  overallScorePct, pillarScorePct: { … }  // cached on save
}
```

### `settings` store
Key-value pairs. Notable keys:
- `wakeTime` (e.g. "09:00"), `winddownTime`
- `userGoals` (full QUESTIONS array — user-editable, can be reset to ORIGINAL_QUESTIONS)
- `customPillars` (user-added pillar definitions)
- `themeMode` ("dark" / "light" / "system" — default dark)
- `syncConfig` (presence indicates admin is logged in)
- `deviceId` (UUID)
- `circadianTransitions`, `circadianVolumeNodes`, `beatSongs`
- `debugMomentum` (off by default)

### Supabase tables

**`scheduler_state`** — admin-only mirror of `exportAll()` blob (RLS: signed-in admin only).
```
device_id uuid primary key
data jsonb
updated_at timestamptz
```

**`feedback`** — user-submitted feedback (anon insert; select/update/delete only for the signed-in admin, see `supabase-admin-auth.sql`).
```
id uuid primary key
device_id uuid
body text
user_agent text
app_version text
sender_role text         -- 'admin' | 'user' (added v1.0.2)
images jsonb             -- array of base64 dataUrls (added v1.0.2)
created_at timestamptz
snoozed_at timestamptz
completed_at timestamptz
admin_note text
queued_at timestamptz
```

SQL migrations live in `supabase-feedback.sql` and `supabase-admin-auth.sql`. Run by hand via the Supabase SQL editor (or via Chrome MCP if available). The project URL and publishable key are in `js/admin-auth.js`; they are public. Admin access comes from a Supabase Auth sign-in, and the `public.admins` table lists which auth users count as admin.

**Admin login:** `js/admin-auth.js` signs in with Supabase Auth (`/auth/v1/token?grant_type=password`), keeps the session in `localStorage` (`compass_admin_session`), refreshes the token, and is used by both `admin.html` and the in-app Settings → Advanced → Admin login. Never hardcode a password anywhere in this repo or this file.

---

## 5. Scoring model (the math Cameron cares about)

- **Per-habit points** = `value × multiplier` where multiplier ramps from 5× at wake → 1× at wind-down. Outside the waking window: multiplier = 1.
- **Daily Score** = sum of `Math.round(per-habit points)` across all habits. Per-habit rounding matters: badges shown on each row must sum to the displayed Daily Score.
- **Momentum %** = `(avg score over last N days, N≤6) ÷ top2-of-past-N avg) × ((today + yesterday)/2 ÷ top2-avg) × 100`. Falls back gracefully if <2 days of data.
- **Score to Beat** = avg of top 5 of last 7 days (excluding today), floor 99.
- **Best** = max of every day's score, *including today* (so it goes up live when you beat it).
- **Streak** = walk back from today; +1 per active day, −4 per missed day, stops at 0 or end of history. (NOT a hard reset on a miss.)
- **Targets per pillar**: enjoyment 50%, others 75%. Used by overall completion % calc.
- **Unlock rule**: removed in v1.0. Every habit is always unlocked. The `n/30 days >50%` badge stays purely as a visual record. `anchor: true` marks **Essentials**.

---

## 6. Visual conventions

- **Dark mode is default.** Light mode is a toggle. Inline script in `<head>` of `index.html` sets `data-theme="dark"` before CSS loads to prevent flash.
- **Pillar colors**: prereq=gold, spiritual=red, health=blue, strategy=brown, expansion=purple, enjoyment=green.
- **Tabbar** is bottom-fixed, 5 tabs: Today · Calendar · Analytics · Awards · Beats · Settings. Use monochrome unicode glyphs (`⚙︎` etc.) — NOT colored emoji.
- **Settings cards** are tap-to-open full-screen menus (except About, which stays inline). Implementation in `menuizeSettingsCards()` — wraps each card body in `.card-menu-body` so inline `display:flex` on inner content can't override the hide rule.
- **Habit row** = number, emoji, text, slider, value, streak badge, points badge, note button, optional goal image.
- **Momentum tile** has a gradient color (brown→orange→yellow→green) by percentage and a green glow when ≥100%. Background is transparent; text-shadow does the glow.

---

## 7. Admin workflow (Cameron's main loop)

1. Cameron submits feedback via the in-app **Feedback** card. It posts to `feedback` table with `sender_role: 'admin'|'user'` and optional attached images.
2. Cameron triages at `/admin.html`:
   - Filter tabs: Uncompleted, Unqueued, Queue, Completed, All
   - Per-row actions: Copy, Add/Edit note, Queue/Unqueue, Snooze, Completed/Reopen, Delete
   - Identical bodies are auto-deduped into one visible row with `×N times` pill; actions fan out across the group
3. Cameron invokes `/update-app` skill (lives at `~/.claude/skills/update-app/SKILL.md`) — this triggers the queue processor.

### The `/update-app` skill — read it before running

The skill is on Cameron's machine at `C:/Users/cthom/.claude/skills/update-app/SKILL.md`. Open it directly with `notepad %USERPROFILE%\.claude\skills\update-app\SKILL.md`. It's the authoritative process. Key rules:

- **Never blanket-PATCH** queued + uncompleted to mark complete. That sweep eats skipped/partial items. Maintain explicit `SHIPPED_IDS` and `SKIPPED_IDS` lists from Phase 2.
- **Skipped items** stay queued with a new `admin_note` explaining why. The remaining-queue count after Phase 6 must equal `len(SKIPPED_IDS)` exactly.
- **Bump CACHE in service-worker.js** every push. Always.
- **Bump version in `js/settings.js` About card** — `Scheduler · <strong>vMAJOR.MINOR.PATCH</strong> · Updated MONTH DAY, YEAR`.
- **Bump `app_version`** sent with feedback in `js/sync.js` `submitFeedback`.
- **SQL migrations**: append to `supabase-feedback.sql` AND run them via Chrome MCP (or ask Cameron to run if Chrome is offline). The `submitFeedback` function has a graceful fallback for unknown columns, so the app keeps working pre-migration.

---

## 8. Common edits — by request type

### Add a default habit
Append to `ORIGINAL_QUESTIONS` in `js/questions.js`. Use the next unused `qN` id. Set `pillar` and `anchor` correctly. `displayNum` is auto-generated.

### Move / rename / re-emoji a habit
Just edit the entry. Saved user data keys off `id`, not text or position. Display number recomputes from array order. To put a habit in a different pillar, change `pillar`.

### Add an Essential
Set `anchor: true`. Up-Next will prefer essentials, weakest-essential view picks from these, monthly ledger splits ess vs non-ess.

### Change scoring formula
Edit `scoreMultiplierFor`, `pointsForCheck`, `scoreForRecord` in `js/questions.js`. Keep `Math.round` per-habit then sum so badge sums = Daily Score.

### Add a correlation variable
Push into `vars` inside `buildVariableCatalog` (`js/correlations.js`). 7d-avg and 30d-avg variants get auto-generated at the bottom of that function for every base var. The variant's name appends `(7d avg)` / `(30d avg)`.

### New chart card on Analytics
Inside `renderAnalyticsView`, append a card built via `card('Title')`, give the canvas an id, register a draw function, push the chart instance into `_charts`, and call it from the `setTimeout` deferred block.

### Tab double-tap behavior
Edit `handleTabDoubleTap` in `js/app.js`. Each tab can toggle between two states.

### New admin action
Edit `admin.html` directly. Use `wrap(patch, label)` for any DB change. Add new buttons to the action row. For fan-out across deduped groups, the `targetIds` array is already built.

### Per-row visual state in admin
Add a new `cls` value and pill, plus a CSS rule on `.fb-row.<class>`.

---

## 9. Supabase access

**Project**: `https://llvqfneoelymvkigltqa.supabase.co`
**Anon key** (public, safe to ship): `sb_publishable_klbrY4121TC85eO-jJUwvg_ecZAXqgW`
**Service role**: NEVER use client-side.

### Get an admin token (required since v1.0.3)
The anon key alone can no longer read or change feedback. Sign in as the admin
first. Keep the email and password in environment variables on Cameron's
machine (`COMPASS_ADMIN_EMAIL`, `COMPASS_ADMIN_PASSWORD`), never in this repo.
If they aren't set, ask Cameron.
```bash
BASE='https://llvqfneoelymvkigltqa.supabase.co/rest/v1/feedback'
KEY='sb_publishable_klbrY4121TC85eO-jJUwvg_ecZAXqgW'
TOKEN=$(curl -sS "https://llvqfneoelymvkigltqa.supabase.co/auth/v1/token?grant_type=password" \
  -H "apikey: $KEY" -H "Content-Type: application/json" \
  -d "$(python -c 'import json,os;print(json.dumps({"email":os.environ["COMPASS_ADMIN_EMAIL"],"password":os.environ["COMPASS_ADMIN_PASSWORD"]}))')" \
  | python -c 'import json,sys;print(json.load(sys.stdin)["access_token"])')
```
The token lasts about an hour. Use `Authorization: Bearer $TOKEN` (not the key) on every feedback read/PATCH.

### Read all queued feedback
```bash
curl -sS "$BASE?select=*&queued_at=not.is.null&completed_at=is.null&order=queued_at.asc" \
  -H "apikey: $KEY" \
  -H "Authorization: Bearer $TOKEN" \
  | python -m json.tool
```

### PATCH with prose containing apostrophes — use heredoc files
PostgREST chokes on inline `-d` strings with embedded `'`s (PGRST102). Always do:
```bash
cat > /tmp/p.json <<'EOF'
{"admin_note":"Use single-quote heredocs so 'apostrophes' work."}
EOF
curl -sS -X PATCH "$BASE?id=eq.<uuid>" \
  -H "apikey: $KEY" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -H "Prefer: return=minimal" \
  --data-binary @/tmp/p.json
```

### Run SQL via Chrome MCP
```
mcp__Claude_in_Chrome__tabs_context_mcp({ createIfEmpty: true })
mcp__Claude_in_Chrome__browser_batch with sequence: navigate → wait 6s → click into editor (800,200) → ctrl+a → Backspace → type SQL → click Run (1492,427).
```
A confirmation dialog appears on destructive SQL (drop policy, etc.); click "Run this query" (around 1035, 495) to confirm.

---

## 10. Cameron's preferences

- **Ship the change. Don't ask.** If queued feedback is ambiguous, pick the simplest interpretation he'd most likely mean and proceed.
- **Plain-English language at sixth-grade reading level.** No "delta," no jargon.
- **Dark mode default**, gold accent (`#c9a84c`), green for positive milestones (`#1ec45a`).
- **No italic body text. Ever.**
- **Inter font everywhere.**
- **Don't add framework dependencies.** If something needs React, you're solving the wrong problem.
- **Cache bumps matter** — every push needs a `CACHE = 'compass-vN+1'` in service-worker.js.
- **About card version label** matters — Cameron checks it to confirm he's on the latest.

---

## 11. Current state (as of v1.0.2, last commit `4e6c941`)

- App version: **v1.0.3** · Updated Dec 12, 2026 (real admin login via Supabase Auth)
- Service worker cache: **compass-v36**
- Open feedback queue: **2 skipped items**
  - `781cb99b` — screen time of selected apps (IMPOSSIBLE in PWA; needs native iOS app)
  - `20583841` — duplicate Today section glitch (couldn't reproduce; SW cache bump may resolve)
- Schema includes `sender_role` + `images` columns on `feedback` table.

---

## 12. When you run `/update-app`

1. Read this file.
2. Read `~/.claude/skills/update-app/SKILL.md` for the canonical process.
3. Fetch the queue.
4. Group items by file. Read those files before editing.
5. Implement. Maintain `SHIPPED_IDS` and `SKIPPED_IDS` explicitly.
6. Bump version in `js/settings.js` and `CACHE` in `service-worker.js`.
7. Bump `app_version` string in `js/sync.js` `submitFeedback`.
8. Run any SQL via Chrome MCP if needed.
9. `node --check js/*.js` then commit + push.
10. PATCH only `SHIPPED_IDS` with `completed_at`. PATCH `SKIPPED_IDS` with a new `admin_note` only (no `completed_at`). Verify count.
11. Report headline changes, the new version, and the commit hash.

Don't skip the verification — it's the safety net against silent completions.

---

End of handoff. Get to work.
