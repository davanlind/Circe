# Circe Session Handover

## Current Status
- **Phase 0 (Complete):** Forked `NexaFlowFrance/OpenFamily` to `davanlind/Circe`, running live on iMac via OrbStack Docker (`openfamily-db`, `openfamily-server`, `openfamily-client`) and accessible over Tailscale Serve HTTPS from Pixel 8 Pro.
- **Phase 1 (Active):** Scaffolding done. Circe Icon Pack v1.0 is wired into Web/PWA and Android (merged in PR #1). The first **Celestial Liquid Glass** pass (commit `e52ea75`) is on `main`. The follow-up (hearth-gold card illumination, Cinzel + Alegreya Sans typography, core principle) is on `feat/circe-celestial-glass-theme`, pushed, no PR yet. Device verification (checklist below) is outstanding.
- **Core design principle (Dave, 2026-11-30): magic, glowing, mythical.** Circe is named after the enchantress; the app is the household's spellbook. See `.agents/skills/ui-design-system/SKILL.md` §0 before any UI work.
- **First custom vertical slice (2026-12-01):** AI Receipt OCR (3-in-1 Pantry + Shopping + Budget) and Smart Restock on `feat/pantry-receipt-ocr-restock`, merged into `main` (`44d52bf`).
- **Circe Spells + Next Good Beach Day (2026-12-01):** on `feat/circe-spells-beach-rules`, now on `main` (`d18502b`). Device testing (checklist below) is outstanding.
- **Circe Receipt Scanner (2026-12-02):** the staged successor of that receipt flow on `feat/circe-receipt-scanner`, now on `main` (`a50457c`). Device testing (checklist below) is outstanding.
- **Cast a Spell (2026-12-02):** the voice and text command centre on `feat/circe-cast-a-spell`, now on `main` (`27bd4b1`). Not yet run against the live Gemini API or real devices (checklist below).
- **Smart Home Hub (2026-12-03):** live Home Assistant controls on `feat/circe-smart-home-hub`, now on `main` (`54012ff`). Not yet run against a real Home Assistant, PostgreSQL or real devices (checklist below).
- **Cast a Spell hardening and Smart Home tools (2026-12-03):** on `feat/circe-spell-smart-home`, now on `main` (`7a8a859`). Not yet run against the live Gemini API, a real Home Assistant, PostgreSQL or real devices (checklist below).
- **Beach Day live conditions (2026-12-03):** on `feat/circe-beach-live-conditions`, now on `main` (`9847a8f`). Open-Meteo and OpenStreetMap were checked live; the live Gemini API, PostgreSQL and real devices were not (checklists below).
- **Morning Briefing (2026-12-04):** Kiosk card, daily Web Push, `/briefing` page, Settings section and the Cast a Spell tool `get_morning_briefing` on `feat/circe-morning-briefing` (from `main` 9847a8f), pushed, no PR. Not yet run against PostgreSQL, the live Gemini API, a real push service or real devices (checklists below).
- **Shared Notes, Pinned Notes and polish (2026-12-04):** D / M badges, Kiosk Pinned Notes, Cast a Spell note tools, the Gemini explainer in Settings, the OpenFamily → Circe sweep and the Tab A / phone layout audit on `feat/circe-notes-and-polish`, now on `main` (`fe82553`, with the Morning Briefing). Not yet run against PostgreSQL, the live Gemini API or real devices (checklists below).
- **AI assistant settings save fix (2026-12-04):** on `fix/ai-assistant-settings-save`, now on `main` (`e85c948`). Not yet run against PostgreSQL, the live Gemini API or the iMac (checklist below).
- **Cast a Spell timeouts (2026-12-04):** on `fix/cast-a-spell-timeout` (from `main` e85c948), pushed, no PR. Not yet run against the live Gemini API or the iMac (checklist below).
- **Daily Routines, Pet Care & Bin Night Tracker (2026-12-06):** 100% local (zero AI calls) check-in tiles, 7-day history strips, council bin rotation tracker, Kiosk card, and Morning Briefing integration on `feat/circe-daily-routines` (from `main` `076a6e1`). Not yet run against PostgreSQL or real devices (checklist below).

## Last Session (2026-12-06, branch `feat/circe-daily-routines`, from `origin/main` 076a6e1): Circe Daily Routines, Pet Care & Bin Night Tracker
A 100% local household tracker for daily/twice-daily/weekly routines, pet care check-ins, and council bin night rotations—zero Gemini/AI calls and zero new `.env` variables. One new `circe/` migration (`circe/0009-daily-routines-and-bins`), leaving `core/` migrations untouched.

### What changed
- **Schema & API (`shared/src/routines.ts`, `server/src/migrations/circe.ts`, `server/src/services/routines/`, `server/src/routes/routines.ts`):**
  - `circe/0009-daily-routines-and-bins`: creates `circe_routines`, `circe_routine_logs` (unique `(routine_id, slot_key, local_date)`), `circe_bin_schedules` (with `CHECK (cadence = 'weekly' OR anchor_date IS NOT NULL)`), and `circe_bin_logs` (unique `(user_id, collection_date)`). All four tables and actor FKs are registered in `lib/familyData.ts` for ownership transfer.
  - Endpoints under `/api/circe/routines`: `GET /`, `POST /`, `PUT /reorder`, `POST /presets`, `PUT /:id`, `DELETE /:id`, `POST /:id/check-in`, `DELETE /:id/check-in`, `POST /bins`, `PUT /bins/reorder`, `PUT /bins/out`, `PUT /bins/:binId`, `DELETE /bins/:binId`. Strict Zod v4 validation; parents manage routines/bins (`requireParent`), any household member checks in, undoes, or toggles Bins Out.
  - Timezone & DST math (`services/routines/schedule.ts`): resolves household `TZ` (`users.timezone` > `process.env.TZ` > `Australia/Melbourne`); computes midnight daily resets, ISO-week Monday weekly keys, `twice_daily` AM/PM slots with optional due-by cutoffs, and pure UTC civil-date fortnightly bin alternation immune to DST transitions.
  - Real-time WebSocket sync: broadcasts `routines` on check-ins, undos, bins-out toggles, and edits (only when state actually changes; never sent to external webhooks).
- **Routines page & Kiosk (`client/src/pages/Routines.tsx`, `client/src/components/routines/`, `client/src/pages/Kiosk.tsx`):**
  - New `/routines` page (`hourglass` emblem in `emblemComposed.tsx`) with Celestial Liquid Glass check-in tiles, D/M `MemberBadge` + local time (`7:14 AM`), one-tap check-in & quick undo, 7-day dot history strip, amber highlight past `dueByTime`, Bin Night banner (escalating to hearth-gold **Tonight** emphasis from 4 PM the evening before collection day), create/edit/archive/reorder dialogs, and optional starter presets (Pet Morning/Evening Feed, Pet Feed AM/PM, Litter Tray, Fresh Water Bowl, Lock Up Doors, Run Dishwasher, Council 3-bin rotation).
  - Kiosk **Daily Routines & Bins** card (`KioskRoutinesCard.tsx`), wired into `Settings > Kiosk display` (`KioskCard` `routines`, on by default) and respecting Night Quiet Hours and `?transparency=reduced`.
- **Morning Briefing (`server/src/services/briefing/`, `client/src/components/briefing/MorningBriefingView.tsx`):**
  - Feeds tonight's/tomorrow's/today's bin night and pending pinned routines into `MorningBriefing` (`briefing.routines`), plain summary, 140-char daily push, Cast a Spell `get_morning_briefing`, and `MorningBriefingView`.
- **i18n & Demo:** `routines.json`, `nav.json`, `household.json`, and `briefing.json` updated across all 8 complete languages; static demo handlers in `client/src/demo/routines.ts`.

### Set it up (iMac)
1. Deploy and rebuild the server and client containers. The server applies `circe/0009-daily-routines-and-bins` automatically on start. No new `.env` variables.
2. Confirm the household timezone in Settings (or `TZ=Australia/Melbourne` in `.env`).
3. Open **Routines** from the sidebar / More grid and pick starter presets (or add custom routines and council bin rotations).

### Checklist: Kiosk & mobile (Pixel 8 Pro, iPhone 15, Galaxy Tab A `?transparency=reduced`)
1. **First setup & presets:** Open `/routines` on a phone; tick Pet Morning Feed, Pet Evening Feed, Litter Tray, and Council Bins (pick collection day + "Recycling goes out this week"); tap **Add selected**. Both the Bin Night banner and routine tiles appear at once.
2. **One-tap check-in, D/M badge & live sync:** Keep `/kiosk?transparency=reduced` open on the Tab A and `/routines` on Pixel 8 Pro / iPhone 15. Tap **Feed Poppy (AM)** on the phone: the D/M badge and local time appear on both the phone and the Kiosk within ~1 s without refreshing. Tap **Undo** on the Kiosk (or toast): both revert cleanly.
3. **AM/PM & amber overdue:** Create or edit a routine with `dueByTime` a few minutes earlier: the tile and AM/PM slot highlight in amber (`Past ...`) until checked off, then turn green.
4. **Bin Night emphasis & Bins Out:** Set a bin's collection day to tomorrow; after 4:00 PM local time, the Bin Night card displays the **Tonight** hearth-gold emphasis and coloured lid badges (`red`/`yellow`/`green`/`purple`). Tap **Bins Out**: shows who put them out and syncs to Kiosk & Morning Briefing.
5. **Kiosk visibility, quiet hours & reduced transparency:** In `Settings > Kiosk display`, toggle **Daily Routines & Bins** off and on (card collapses/returns live). Enable Night Quiet Hours covering now: glows turn off while buttons remain tappable. On Tab A `?transparency=reduced`, verify zero `backdrop-filter` blur, solid cards, and crisp text in both dark and light modes.
6. **Morning Briefing:** Open `/briefing` (or Kiosk briefing card): tonight's/tomorrow's bins and pending pinned routines appear; marking Bins Out clears the bin reminder from the briefing summary.
7. **Child account:** Sign in as a child: check-in, undo, and Bins Out work; add/edit/reorder/presets controls are hidden/forbidden (403).

### Verification
- `npm.cmd run build` passes (`shared` `tsc`, `server` `tsc`, `client` `check:i18n` across 9 languages / 34 namespaces, `client` `tsc`, `vite build`, PWA SW) and `VITE_DEMO=true` client build passes.
- Database-free server Vitest suites pass: 16 files, 428 tests (`routines.test.ts` (16 tests) covers timezone midnight rollover in AEDT/AEST/Perth/NY, weekly Monday rollover, AM/PM slot keys & cutoffs, fortnightly bin rotation across Melbourne autumn/spring DST transitions, idempotent check-in/undo/bins-out, Zod validation, parent/child permissions, WS broadcasts, and `circe/0009` + `familyData.ts` integrity; `morningBriefing.test.ts` and `householdPreferences.test.ts` updated).
- **Not tested:** PostgreSQL migration/queries (no local PostgreSQL on this PC; CI runs them) and real device UI testing on iMac / phones / Tab A.

## Previous Session (2026-12-04, branch `fix/cast-a-spell-timeout`, from `origin/main` e85c948): Cast a Spell no longer hangs for 60 s
Questions failed with a 502 after a minute: "Le fournisseur IA n'a pas répondu en 60 s". That was Circe's own per-request limit (60 s) running out on `gemini-4-hydrogen`, which thought at MEDIUM on every step, with no fallback for a timeout. Pushed to `davanlind/Circe`, no PR. No migration; one new optional `.env` variable, `GEMINI_SPELL_THINKING_LEVEL`.

### What changed
- **Thinking level LOW by default.** Every Cast a Spell request, on both models, sends `thinkingConfig.thinkingLevel` (never `thinking_budget`, never `MINIMAL`). `GEMINI_SPELL_THINKING_LEVEL` takes `LOW` (default) or `MEDIUM`; anything else is `LOW`. Outside Cast a Spell, any one-shot Gemini request to a Gemini 4 model (the assistant, receipts, beach suggestions, briefing summary when a `.env` model names one) now gets `LOW` explicitly too (`geminiGenerationConfig` in `services/ai/gemini.ts`); older models keep their own default as before. Google's thinking guide (checked today) says Gemini 4 requires the level to be set; it lists medium as the default where it names one, so the old "silently HIGH" may not hold, but being explicit covers both.
- **28 s per request, 90 s per question.** `STEP_TIMEOUT_MS` 28 s, `TURN_TIMEOUT_MS` 90 s (was 60 s and 150 s), counted from when the question arrived.
- **The fallback now covers slowness.** The turn restarts on `GEMINI_SPELL_FALLBACK_MODEL` (`gemini-3.8-flash`) on a timeout of one request (`AiTimeoutError`), HTTP 503 or 504, as well as 429, when at least 8 s of the 90 are left. HTTP 500 and 400 still do not fall back. The log line is now `cast_spell.fallback` (was `cast_spell.rate_limited`) with `reason` `rate_limited | timeout | unavailable`.
- **`suggest_beaches`:** the Gemini sub-call stays on `GEMINI_BEACH_MODEL` (default `gemini-3.5-flash-lite`) with its own 20 s limit (was 45 s); Circe's own list answers if it is slow. Each Open-Meteo request (weather, marine) has an explicit 8 s limit (`BEACH_CONDITIONS_TIMEOUT_MS`, body included) and they run side by side with `Promise.all`. `loadSpellContext` now asks the forecast at home and the favourites' conditions at the same time (they were one after the other), which also speeds up the Spells page and the scheduler.
- **Diagnostics:** `cast_spell.chat_failed` now carries `model`, `thinkingLevel`, `step` (`setup`, `primary_turn`, `tool_execution`, `fallback_turn`), `request` (1 to 6), `tool` and `fallbackReason`, plus `timeoutMs` for a timeout. The drawer's technical detail names the model of the step that failed.
- **English error text:** the fetch wrapper's messages (`describeFetchFailure` in `services/ai/index.ts`, also seen by Settings > AI assistant > Test connection) and Gemini's own messages in `services/ai/gemini.ts` are English now. Other upstream French strings (Ollama, OpenAI, Anthropic, integrations) are left for later.
- **A new failure, `AI_TIMEOUT` (HTTP 504):** "Google Gemini took too long to answer. Try again in a moment, or ask something shorter." in the 8 complete languages. It replaces "could not be reached" for a slow Gemini.
- **Headroom:** the drawer now waits 100 s for an answer (`CHAT_TIMEOUT_MS` in `CastSpellContext.tsx`; it never had a limit, so a dropped connection could spin forever) and then shows the same timeout words. The route answers 504 `AI_TIMEOUT` by itself at 95 s if somehow nothing was sent (`CHAT_RESPONSE_GUARD_MS`). nginx's `/api` was already `proxy_read_timeout 300s`, not the 60 s default; it is kept, with `proxy_send_timeout 300s` and a comment. Node/Express has no response timeout of its own (`server.timeout` is 0); nothing there needed raising.

### Set it up (iMac)
1. Deploy and rebuild the server and client containers. No migration.
2. Optional: `GEMINI_SPELL_THINKING_LEVEL=MEDIUM` in `.env` for more careful answers (slower). `docker-compose.yml` passes it, `LOW` by default.

### Checklist: Cast a Spell timing (phone, then the Tab A)
1. "What's on the shopping list?" answers in a few seconds. `docker logs openfamily-server | grep cast_spell.answered` shows the model and `durationMs`.
2. "Suggest a quiet beach for Saturday": an answer well under 30 s, with conditions for each beach.
3. Unplug the iMac's internet while a question is asked: an amber note, usually at once (unreachable) and at most 90 s later (too slow), never an endless spinner.
4. If a question does time out: the note says Gemini took too long; **Technical detail** names the model; `grep <reference>` in the log shows `model`, `thinkingLevel` and `step`.
5. When the main model is slow or busy, the answer says "Answered by gemini-3.8-flash" and the log has `cast_spell.fallback` with the reason.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- 410 database-free server tests pass (the PostgreSQL suites cannot run on Dave's PC; CI runs them). New in `castSpell.test.ts`: LOW by default and MEDIUM from `.env` (nothing else accepted), each request at most 28 s and the turn 90 s, the fallback on a timeout (also half way through a turn after a tool), on 503 and 504 but not 500 or 400, 504 `AI_TIMEOUT` in English when both are slow, and `cast_spell.chat_failed` with model, thinking level, step and request; Gemini 4 always gets a level outside Cast a Spell. New in `castSpellBeaches.test.ts`: `GEMINI_BEACH_MODEL` with 20 s, the Open-Meteo requests overlapping (home forecast with the favourites, weather with sea), and a hung marine request ended by its own 8 s limit while the weather stands. `aiConnection.test.ts` (English messages, `AiTimeoutError`) needs PostgreSQL to run; its fetch-failure cases were checked by hand with `tsx`.
- **Not tested:** the live Gemini API (whether LOW is quick enough and still good at tool calls), the iMac, real devices.

### Follow-ups
- If LOW turns out too terse with the Smart Home or beach tools, set `GEMINI_SPELL_THINKING_LEVEL=MEDIUM`; the 28 s limit and the fallback still keep a question under 90 s.
- The remaining French strings of the upstream AI providers (Ollama, OpenAI-compatible, Anthropic) and integrations.
## Previous Session (2026-12-04, branch `fix/ai-assistant-settings-save`, from `origin/main` fe82553): Settings > AI assistant saves again
Settings > AI assistant would not save. Pushed to `davanlind/Circe`, no PR. No migration and no new `.env` variable, but an empty `GEMINI_SPELL_MODEL` now means "the card decides" (below).

### Why it would not save
- **The outbound rate limit covered all of `/api/ai`** (30 requests per 15 minutes per address), in one bucket with `/api/integrations` (the Kiosk's Immich photo every 2 minutes) and the beach lookups. Behind Tailscale Serve and the client's nginx every device has the same address, and every page load reads `GET /api/ai/settings`. Once it was used up the card could not read its settings (it then showed Ollama with an empty model, without a word) nor save them (429). Now only `/api/ai/test`, `/parse`, `/suggest-meals` and `/refine-recipe` count (`AI_OUTBOUND_PATHS` in `routes/ai.ts`). This is the likely cause, not a confirmed one: the iMac's log was not read (`docker logs openfamily-server | grep "/api/ai"` shows any 429).
- **Save was greyed out while the Model field was empty**, which it is on a card never saved, or after a failed read. Save is now only off while saving.
- A response without `success` did nothing, and a failed read left a blank form.

### What it does now
- **API key left empty keeps the stored key.** The client sends no `api_key`; the server keeps the key for a missing, empty or blank one (`null` still clears it). With Google Gemini and `GEMINI_API_KEY` on the server, the field reads "Server key in use (GEMINI_API_KEY)" with a line saying it can stay empty.
- **The assistant itself uses the server's `GEMINI_API_KEY`** with Google Gemini (first, as Circe's other Gemini features do), so a household with only the `.env` key has a working assistant and **Test connection**. A key typed on the card is tested before it is saved.
- **Assistant model left empty** saves the model shown in grey: for Gemini, the model Cast a Spell uses right now (so saving changes nothing for it); otherwise the old placeholders.
- **Cast a Spell follows the Assistant model:** `GEMINI_SPELL_MODEL` first, then the card's model when the provider is Google Gemini and the assistant is enabled (the rule of the saved key), then `gemini-4-hydrogen`. `docker-compose.yml` used to fill an empty `GEMINI_SPELL_MODEL` with `gemini-4-hydrogen`, so the card could never decide; it now passes it empty, and `.env.example` leaves it empty.
- **Which `.env` variable decides is on the card.** When `GEMINI_SPELL_MODEL` overrides a different model typed in the field, an amber line under it names the model and the variable. Under each feature's model the Gemini panel says "Set by GEMINI_RECEIPT_MODEL in the server's .env", "The Assistant model above" or "Circe's default; GEMINI_BEACH_MODEL in the server's .env changes it" (the exact variable: the beach and briefing models fall back on `GEMINI_RECEIPT_MODEL`, which is then named). `GET /api/ai/gemini` has a new `origins` field; older clients ignore it.
- **Never silent.** Every save ends in a toast (saved, with the model; or why not) and a line on the card. A save that leaves a cloud provider without any key says so in amber. A failed read says so, with **Retry**. Refusals are codes with words in the 8 complete languages (`AI_PROVIDER_INVALID`, `AI_MODEL_REQUIRED`, `AI_SETTINGS_SAVE_FAILED`). The server logs `ai.settings_saved` (provider, model, enabled, key kept / replaced / cleared, never the key) and `ai.settings_save_error`.
- **Fixed in passing:** the "Using the server's GEMINI_API_KEY" line was drawn at body size, because `cn()` (tailwind-merge) takes `text-micro` for a colour and drops it when a text colour follows. Any `cn('text-micro …', 'text-success')` elsewhere has the same problem.

### Set it up (iMac)
1. Deploy and rebuild the server and client containers. No migration.
2. If the iMac `.env` has `GEMINI_SPELL_MODEL=gemini-4-hydrogen` (from the old `.env.example`), it still decides Cast a Spell's model, and the card now says so. To let the card decide, empty that line, then `docker compose up -d openfamily-server`.

### Checklist: Settings > AI assistant (phone, then the Tab A)
1. Google Gemini, key empty, model empty: **Save** is on. Tap it: a toast "Settings saved." with the model, and a green line. Reload: the key is still kept ("••• (kept)", or the server key line).
2. Type a model and save. With `GEMINI_SPELL_MODEL` empty, the panel says Cast a Spell uses "The Assistant model above", and a spell's technical detail or the log names that model. With it set to another model, the amber line names it.
3. Untick **Assistant enabled** and save: Cast a Spell is back on "Circe's default".
4. Open Settings many times in a row with the Kiosk showing photos: the card always loads and saves. (**Test connection** can still answer "Too many requests" after 30 tests in 15 minutes.)
5. Stop the server and tap Save: a toast and a red line with the reason.
6. OpenAI-compatible with no key: saved, with the amber "no API key yet" line.
7. Light mode, and the Tab A with `?transparency=reduced`: solid, readable, no sideways scrolling.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- 396 database-free server tests pass. New: `aiSettings.test.ts` (19, against the real `app` with a fake PostgreSQL: an empty, blank or missing key keeps the saved key and the upsert never writes one; the server key with nothing saved; a typed key replaces, `null` clears; refusals with codes; parents only; no key in any response; the connection test's key order; `GET /api/ai/gemini` origins for the card, a `.env` override, the assistant off and each variable chain; with the outbound limit used up, the card still reads 40 times and saves while `/api/ai/test` answers 429) and 4 in `castSpell.test.ts` (the model order, Google asked for the saved model, `GEMINI_SPELL_MODEL` wins without reading Settings, the default).
- Demo build in Edge with Playwright: phone 393×852 dark, Tab A 800×1280 `?transparency=reduced`, desktop 1280×900 light. Save on with both fields empty, the toast and lines, the override line (with the demo answer edited for the shot), the panel stacked on a phone. No sideways scrolling, no page errors.
- **Not tested:** the upsert against PostgreSQL (CI runs those suites), the live Gemini API, the iMac.

### Follow-ups
- The outbound limiter is still one bucket for every device behind the proxy: the Kiosk's Immich photos count against AI tests and integration syncs. Keying it by signed-in family, or a higher limit, would fix that.
- `cn()` and the theme's custom font sizes (above): `extendTailwindMerge` with `text-micro`, `text-caption`… would fix it everywhere.

## Previous Session (2026-12-04, branch `feat/circe-notes-and-polish`, from `feat/circe-morning-briefing` 3fc765f, merged): Shared Notes, Kiosk Pinned Notes, branding sweep and Tab A audit
Four things: who wrote a note is shown the household's way (a D / M badge), any note can be pinned to the wall Kiosk, Cast a Spell can read and leave notes, and a polish pass (Circe instead of OpenFamily on screen, the Gemini key explained once, and a layout audit on the phones and the Tab A). One migration (`circe/0008-pinned-notes`), no new `.env` variable. Pushed to `davanlind/Circe`, no PR.

### What it does
- **D / M badges (Posts page, Dashboard, Kiosk):** every note is signed with the first letter of its author's name on a round seal in the member's colour from the Family page (white or midnight letter, whichever reads better on that colour), with their photo instead when they have one and the initial as a small corner seal. Accounts with no member card get a hearth-gold seal.
- **Pin to Kiosk:** any member pins any family note, or takes it down, with one tap on the Posts page (optimistic, put back with an error if the server refuses). The composer has a **Pin to Kiosk** switch, so a note can go up as it is posted. A pinned note shows **On the Kiosk** (or **On the Kiosk, pinned by Sam** when someone else pinned it). Pinning one already pinned keeps its place and who pinned it.
- **Kiosk: Pinned Notes card:** after Quick Controls, full width, most recently pinned first, at most 6 ("More pinned on the Posts page: N"). Each note shows its words (italic, up to six lines), photo or link, the badge, the author, how long ago and who pinned it. **Take down** has five seconds of **Undo**, like the Kiosk's other taps. The card folds away when nothing is pinned, follows every screen live (the `posts` broadcast), has its own switch in **Settings > Kiosk display** (on by default), and stays up in the night quiet hours with its glow turned down. The existing **Family notes** card (the sticky notes) is unchanged.
- **Cast a Spell:** `get_notes` runs by itself (the family's notes, newest first, up to 30: who, initial, how long ago, on the Kiosk or not, who saw it; photos are never sent to Gemini). `propose_create_note` is a card: "Leave a note for Sam that the parcel is on the bench, pin it to the Kiosk". The card's words can be edited (1000 characters at most), it says the note is signed with your initial, and has a **Pin to Kiosk** tick. **Cast** saves it as whoever tapped, marks it seen by them and tells every screen. Ten read tools and nine write tools now.
- **Settings > AI assistant:** the model field is now **Assistant model** (the chat assistant's own model), with a line saying so. A new panel explains that one Gemini key serves Cast a Spell, the Receipt Scanner, AI Beach Suggestions and the Morning Briefing summary: the server's `GEMINI_API_KEY` first, else a Gemini key saved here with the assistant switched on. It shows which one is in use right now and each feature's model as the server reads it (`GET /api/ai/gemini`, no key ever sent to the browser). No field was duplicated.

### Branding sweep (OpenFamily → Circe)
- **Changed:** every user-facing string in the 9 languages (118 strings over auth, calendar, common, integrations, meals, server, settings, setup; `appName` is "Circe"), `index.html` (`lang="en"`, description, Open Graph / Twitter title and site name; the openfamily.fr preview image is gone, so link previews show the title only), the calendar download (`circe.ics`) and the feed's calendar name (`X-WR-CALNAME:Circe`), the data export file (`circe-export-….json`), the display page title and footer, Settings > Sign-in. The PWA manifest already said Circe.
- **Kept on purpose:** the upstream attribution (Login footer "Circe · OpenFamily © NexaFlow", Settings > **Support OpenFamily**, now saying Circe is built on it, AGPL-3.0), links to the upstream repository and docs, Import accepting "a Circe or OpenFamily portable export", internal code comments, the `@openfamily/shared` package name, the `openfamily://` app scheme, Docker service names and `OpenFamily.png` (the installer and READMEs use it).
- **Left for later (server, seen by few):** the e-mails (`server/src/lib/mailer.ts`, password reset and invitations), the native app return page (`nativeReturn.ts`, "Open OpenFamily", covered by `oidcNative.test.ts`), webhook sample text (`webhooks.ts`), the invite fallback "Un membre OpenFamily" (`familyInvites`) and the outgoing User-Agent strings.

### Tab A and phone audit (demo build, Edge via Playwright)
iPhone 15 (393×852), Pixel 8 Pro (448×998), Galaxy Tab A portrait (800×1280) and landscape (1280×800), each in dark, light and `?transparency=reduced`, over the Kiosk, Posts, Dashboard, Flights, Spells, Pantry (Receipt Scanner), Smart Home, Briefing, Settings and the Cast a Spell drawer with a note card.
- **Blur:** in reduced mode no element (nor its `::before` / `::after`) has a `backdrop-filter`, on any page. The new `.member-badge` and `.pinned-note` have reduced and quiet overrides.
- **Overflow:** no page scrolls sideways at any size. (The off-canvas side rail sits at x = -288 while closed; it is fixed and does not widen the page.)
- **Fixed: Smart Home slider over the switch.** A dimmable light's brightness slider was pulled 8 px up into its on/off button (`-mt-2`), and its 44 px hit box covered the bottom of the button: a tap there set the brightness instead of switching the light. It now sits below (`DeviceTile.tsx`), the tile is 8 px taller.
- **Fixed: small switches.** The 28 px switches (Settings cards, Flights, Kiosk display settings) keep their look but get a 44 px touch area from a `::before`.
- **Checked, left as is:** the floating stack (Quick actions, Cast a Spell) and the bottom nav lie over content only until it is scrolled: at the bottom of every page nothing is left under them (`pb-28` on the Kiosk). The Cast drawer covers the floating button while open. The flyover plane and its tag are one target. Small targets remain in upstream parts (Dashboard "All" and Day / Week filters at 24-28 px, the demo banner links).

### Checklist: Posts and the Kiosk (iMac deploy, then the phones and the Tab A)
1. Deploy: the server applies `circe/0008-pinned-notes`. Existing notes stay unpinned.
2. Phone, Posts: each note has the author's badge in their Family-page colour (a member with a photo shows the photo with a small initial). D for Dave, M for the other parent.
3. Tap the pin on a note: **On the Kiosk** appears at once; the Tab A shows it within a couple of seconds, without a reload. Tap again: it goes from both.
4. Pin a note the other parent wrote: it reads **On the Kiosk, pinned by …** on both phones.
5. Post a note with **Pin to Kiosk** on: it is on the Kiosk straight away.
6. Tab A, `?transparency=reduced`: the Pinned Notes card is solid, no blur, the words readable across the room, the coloured edge and badge on each note. **Take down**: the Undo bar for five seconds, then gone everywhere; **Undo** keeps it.
7. Pin seven notes: six show, with "More pinned on the Posts page: 1".
8. Inside the night quiet hours the card stays with its glow off. **Settings > Kiosk display > Pinned Notes** off: the card goes, the rest reflows.
9. Light and dark mode, both phones: no sideways scrolling on Posts; the pin button and **Mark seen** are easy to hit (44 px).

### Checklist: Cast a Spell notes
1. "Leave a note for the family that the parcel is on the bench" → a **Leave a note** card, nothing saved yet. Change the words, tick **Pin to Kiosk**, **Cast**: the note is on Posts, signed with your initial, seen by you, and on the Kiosk.
2. "Pin a note on the wall saying the bins go out tonight" → the card arrives with **Pin to Kiosk** ticked.
3. "What notes are on the Kiosk?" and "Did anyone leave a note about the parcel?" answer from `get_notes`, no card.
4. Dismiss a card: nothing is saved.

### Checklist: Settings and branding
1. **Settings > AI assistant**: with `GEMINI_API_KEY` in `.env`, the panel says the server key is in use and lists each feature's model; without it and with a saved Gemini key, it says the saved key; with neither, it says what to add.
2. Browser tab, Home Screen name, a shared link preview and the downloaded calendar all say Circe. The Login footer keeps the OpenFamily / NexaFlow credit.

### Server
- `circe/0008-pinned-notes`: `family_posts.pinned_to_kiosk`, `pinned_at` (TIMESTAMPTZ), `pinned_by` (users, set null on delete), a check that pinned and `pinned_at` go together, a partial index `(user_id, pinned_at DESC) WHERE pinned_to_kiosk`. `core/` migrations untouched.
- `lib/sharedNotes.ts`: `selectPinnedNotes` (the Kiosk's filtering and order, plain and tested), `noteAuthor` / `initialOf` / `isMemberColor`, `loadPinnedNotes`, `setNotePinned`. `routes/posts.ts`: `author_initial`, `author_color`, the pin fields on every post, `GET /api/posts/pinned`, `PUT /api/posts/:id/pin` `{ pinned }` (Zod strict, broadcasts `posts`), `pinned_to_kiosk` on create.
- Cast a Spell: `services/castSpell/notes.ts` (`readNotes`, `agoText`, `proposeCreateNote`), `CreateNoteArgs` / `NotesArgs` and the strict `create_note` action in `schemas.ts`, `createNote` in `execute.ts` (one transaction, `posts` broadcast after commit), a line in `prompt.ts`.
- `routes/ai.ts` `GET /api/ai/gemini` (`GeminiStatus` in `shared/src/gemini.ts`); `beachModel()` in `services/ai/beaches.ts`.

### Client
- `components/notes/MemberBadge.tsx`, `components/notes/KioskPinnedNotes.tsx` (`usePinnedNotes`, `hasPinnedNotes`), `lib/sharedNotes.ts` (`badgeInk`, `fetchPinnedNotes`, `pinNote`); `.member-badge` and `.pinned-note` in `liquid-glass.css`. Posts, Dashboard, Kiosk, `KioskPreferencesCard` and `units.ts` (`pinnedNotes` card) changed. Cast a Spell: the `create_note` card in `CastCard.tsx`, `lib/castSpell.ts`, a "Leave a note" example in the drawer.
- Words in all 8 complete languages (`castSpell`, `nav` posts, `kiosk` pinned, `household` card, `ai` Gemini panel). The demo has pinned notes, pin / unpin and the note card.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- 373 database-free server tests pass. New: `sharedNotes.test.ts` (the badge and colour checks; pinned-only, nothing-to-show, order, limit, total and pinned-by; the pin SQL; `PUT /api/posts/:id/pin` refusals, 404, and the broadcast) and in `castSpell.test.ts` (the note tool arguments and the strict execute payload, the card reading nothing, `get_notes` and its ages, the save in one transaction with the broadcast). The suites that need PostgreSQL were not run (none on Dave's PC); CI runs them.
- Demo build in Edge with Playwright: the audit above, and screenshots of Pinned Notes, Posts and the note card in each mode.
- **Not tested:** PostgreSQL (the migration and the real queries), the live Gemini API with the new tools, real devices.

### Follow-ups
- The server-side OpenFamily strings listed above (e-mails first).
- Page titles still say "Family Posts" (the upstream name); renaming the page to "Shared Notes" everywhere was left for Dave to decide.
- A pinned note never expires; an "until" date (like a fridge note that comes down after the event) would need one more column.

## Previous Session (2026-12-04, branch `feat/circe-morning-briefing`, from `origin/main` 9847a8f): Circe Morning Briefing
The day at a glance, in three places: a card on the Kiosk, one Web Push per household per day, and Cast a Spell ("Give me my morning briefing", "What does today look like?"). A tap on the push opens the new `/briefing` page. One migration (`circe/0007-morning-briefing`), one optional `.env` variable (`GEMINI_BRIEFING_MODEL`). Pushed to `davanlind/Circe`, no PR.

### What it does
- **What it reads:** today's events (all-day first, then by time), to-dos due today or overdue (overdue first), pantry items that run out of date today, tomorrow or the day after, today's weather at home, and the Next Good Beach Day with the best wind-sheltered favourite beach. Each part can be left out in Settings; a list shows 8 and "and N more". The pantry part is off while the Pantry module is.
- **The summary:** one or two sentences. Plain and instant by default; with **Gemini summary** on, Gemini writes it (facts only, Australian English). Gemini never holds a screen up: the Kiosk and the page wait at most 1.2 s and then show the plain one, and swap when Gemini's answer lands (a `briefing` broadcast). The daily push waits up to 15 s, the test push 8 s. Without a key, offline, rate limited (15 min rest) or a bad answer (5 min rest), the plain one stands. The answer is kept per day and per set of facts, so it is asked again only when something changed.
- **The summary is English only.** Screens in another language hide it and show the translated parts below.
- **Kiosk card:** first on the Kiosk, full width. Hidden during the night quiet hours, while the briefing is switched off, and while it cannot be read. **Dismiss for today** hides it for the whole family until tomorrow, with five seconds to **Undo** (as the Kiosk's other taps). Empty parts say so in a line ("Nothing on the calendar today.").
- **The push:** at **Push time** (default 07:00, household time zone, else Australia/Melbourne), once a day, to every device of the family that turned notifications on. Title at most 30 characters ("Morning briefing · Sat 5 Dec"), body at most 140, cut on a word with "…". Tag `circe-briefing-<date>`, TTL 3 hours. A tap opens `/briefing`: an open Circe window moves there without reloading, otherwise one opens.
- **Never twice a day:** the day is claimed in the database (`last_sent_date`, one atomic `UPDATE ... WHERE last_sent_date < today`) before anything is sent. A restart, a second server process or a slow pass cannot send it again. A server that was down at Push time catches up within 2 hours; later than that, that day's push is skipped. A briefing that could not be built does not claim the day, so the next minute tries again.
- **Settings > Morning Briefing** (parents change it, everyone can preview and test): on/off, Push time, Daily push, Gemini summary, the five parts, **Preview today's briefing** (the briefing and the push text as the phone shows it), **Send test push** (to this device only; it never counts as the day's push), **Open the briefing**, and the last day it was sent. Kiosk card visibility is also in **Kiosk display** with the other cards.
- **Push notifications** card: a line for iPhone and iPad (Share → Add to Home Screen first).
- **Cast a Spell:** `get_morning_briefing` runs by itself (read-only connection, no card). It says which parts the household left out.

### Set it up (iMac)
1. VAPID keys in the iMac `.env` (they may already be there for appointment reminders): `npx web-push generate-vapid-keys`, then `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:...`. Without them the briefing still shows everywhere; only the push is off, and **Send test push** says so.
2. Optional: `GEMINI_BRIEFING_MODEL` (empty = the receipt model). The key is the same `GEMINI_API_KEY`, or the family's Gemini key from Settings > AI assistant.
3. Deploy. The server applies `circe/0007-morning-briefing` and starts the briefing check (every minute, first pass 30 s after start). There is no row until somebody saves a setting: the defaults are on, 07:00, all parts, push on, Gemini off.
4. The Tailscale Serve HTTPS address is what makes push work on the phones (push needs HTTPS).

### iPhone 15: push from the Home Screen app
Web Push on iPhone only reaches a site added to the Home Screen (iOS 16.4 or later), never a Safari tab.
1. Open the Circe HTTPS address in **Safari** and sign in.
2. Tap **Share** → **Add to Home Screen**. On iOS 26, leave **Open as Web App** on. Tap **Add**.
3. Open Circe **from the Home Screen icon** and sign in again there (it has its own storage).
4. **Settings > Push notifications > Enable notifications**, then **Allow**. If **Don't Allow** was tapped, iOS will not ask again: remove the icon (that also removes its subscription) and start over, or allow it in iOS Settings > Notifications > Circe.
5. **Settings > Morning Briefing > Send test push**: the notification arrives on this iPhone only. Tap it: Circe opens on the briefing.

### Checklist: push (iMac deploy, then the phones)
1. Pixel 8 Pro (Chrome, installed PWA or tab) and iPhone 15 (Home Screen app): enable notifications, then **Send test push** on each. Each gets its own, and the text matches **Preview today's briefing**.
2. Tap the notification with Circe open on another page: it moves to the briefing without reloading. With Circe closed: it opens on the briefing.
3. Set **Push time** two minutes ahead: one push arrives on every enabled device within a minute of that time. **Last daily push** shows today.
4. `docker compose restart openfamily-server` right after: no second push. Set Push time a few minutes ahead again the same day: still none (one a day).
5. Next morning at 07:00: one push. Turn **Daily push** off: none the morning after, the Kiosk card stays.
6. A device that turned notifications off gets nothing.
7. Without VAPID keys, **Send test push** says push is not set up; without a subscription on this device, it says to enable notifications first.

### Checklist: Kiosk (Galaxy Tab A, `?transparency=reduced`)
1. The card is first and full width, solid with no blur, the dawn emblem in gold, numbers readable from across the room.
2. **Dismiss for today**: the Undo bar for five seconds, then gone, and gone on the phones' Kiosk view too. **Show it again** on the briefing page brings it back. Next day it is back by itself.
3. Inside the night quiet hours the card is hidden; it comes back after.
4. Turn the card off in **Kiosk display**: the rest of the Kiosk reflows.
5. Add an event for today, tick a to-do, change a pantry date: the card follows within a couple of seconds.
6. Switch every part off: the card says so instead of an empty card.

### Checklist: Settings, page and Cast a Spell
1. A child account sees the settings but cannot change them; preview and test push work.
2. Change Push time, untick parts: the preview and the Kiosk follow at once on another device.
3. Gemini summary on, with a key: a sparkle beside the summary on the page and the Kiosk. Without a key: the plain one, no error.
4. Language other than English: no summary line, the parts are translated.
5. Units: °F and mph in Household units: the briefing and the push follow.
6. Cast a Spell: "Give me my morning briefing" and "What does today look like?" answer from the briefing, no card. With the pantry part off, Circe says it is left out.
7. Light and dark mode, phone width: no sideways scrolling.

### Server
- `circe/0007-morning-briefing`: `morning_briefing_settings` (one row per family: `enabled`, `send_time`, the five `include_*`, `push_enabled`, `ai_summary_enabled`, `last_sent_date`, `dismissed_date`, `dismissed_by`, `updated_by`).
- `services/briefing/`: `build.ts` (reads each part with a 10 s limit, never throws; a part that fails is "unavailable" and the rest stands), `text.ts` (plain summary, push title and body, grapheme-safe cut), `aiSummary.ts` (Gemini, cache, rest after failures), `settings.ts` (Zod, upsert, the daily claim), `scheduler.ts` (the minute check).
- `routes/briefing.ts` at `/api/circe/briefing`: `GET /today`, `GET /settings`, `PUT /settings` (parents, Zod strict, at least one field), `POST /dismiss`, `POST /undismiss`, `POST /test-push` `{ endpoint }` (5 a minute; 404 when this device has no subscription, 503 without VAPID, 502 when the push service refused). API tokens cannot send a test push.
- `lib/pushService.ts`: `deliverPush` (TTL, urgency, topic, one endpoint) shared with the reminders.
- Cast a Spell: `services/castSpell/briefing.ts`, the tool in `schemas.ts`, a line in `prompt.ts`. Nine read tools now.

### Client
- `components/briefing/`: `MorningBriefingView` (plain content, given its glass by whoever shows it), `KioskMorningBriefing`, `MorningBriefingSettingsCard`. `pages/Briefing.tsx` at `/briefing`, in the sidebar and More. `lib/briefing.ts` (API and `useMorningBriefing`, which reloads on broadcasts and every 10 minutes). `hooks/useNotificationNavigation.ts` and `sw.js` (the tap opens the page in the open window). The `dawn` emblem (`design/emblemComposed.tsx`) and `.briefing-card` (`liquid-glass.css`).
- Words in all 8 complete languages (`briefing.json`, `nav.items.briefing`, `settings.notif.iosHint`). The demo builds a briefing from its own calendar, to-dos, pantry and week.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- 343 database-free server tests pass. New: `morningBriefing.test.ts` (37: every part empty, off or unavailable; caps; title ≤ 30 and body ≤ 140 including emoji; the daily claim across a restart, two processes, the catch-up window and a failed build; Gemini fallbacks and cache; the endpoints; the Cast a Spell tool on the read-only connection). `morningBriefingApi.test.ts` (settings, today with real to-dos and pantry, dismiss, two claims at once) **needs PostgreSQL and was not run** (none on Dave's PC); CI runs it.
- Demo build in Edge with Playwright: Kiosk dark, light and `?transparency=reduced`; briefing page and Settings on a 393×852 phone in dark and light; the preview, the test push, Dismiss with Undo and **Show it again**. No page errors.
- **Not tested:** PostgreSQL, the live Gemini API, a real push to a phone, the Tab A.

### Follow-ups
- The summary is English only; a translated one would need a Gemini call per language.
- The push goes to every device of the family. A per-person choice would need a column on `push_subscriptions`.
- The in-app iPhone line does not name iOS 26's **Open as Web App** switch (it is on by default); the steps above do.

## Previous Session (2026-12-03, branch `feat/circe-beach-live-conditions`, from `origin/main` 7a8a859, merged): Beach Day live conditions and Cast a Spell beach tools
Every favourite beach now has its own weather and sea, Circe suggests beaches with the same readings, and Cast a Spell can look up, suggest, save and remove beaches. `origin/main` already held `feat/circe-spells-beach-rules`, `feat/circe-cast-a-spell` and `feat/circe-spell-smart-home`, so nothing was merged. Pushed to `davanlind/Circe`, no PR. One migration, no new `.env` variable.

### What it does
- **Spells page:** two sections, **Beaches** (opens first) and **Rules** (`?tab=rules`).
- **Favourite Beaches (Live Conditions):** a **Today / Next good day** switch. Each beach shows its verdict (Great for a swim / Good / Fair / Give it a miss, with the reasons), wind shelter, expected crowd, temperature, wind, chance of rain and 48-hour rain, UV, waves, swell, water temperature, the EPA and Google Maps links. Best first: shelter from its own wind, then verdict, then the quietest. **Refresh Conditions** asks again (at most once a minute); the page also reloads every 15 minutes.
- **From 5 PM at home, today is over**: the next good beach day, the beach rule's banner and to-do, and the default view skip it. **Today** can still be opened by hand.
- **Add Favourite Beach:** type the name, tap **Find Beach**, pick the facing direction, vibe and tier, save. Latitude and longitude can be typed, or pasted as "lat, lon" from Google Maps.
- **AI Suggested Beaches:** 3 or 4 beaches not yet saved, from a wish or from nothing at all (the favourites and the forecast wind), each with its live conditions and **Add to Favourites**. Without a working Gemini key it says why and uses Circe's own list.
- **Beaches saved before this branch have no location.** They keep home's forecast and show **Find its location**, one tap each.

### Checklist: beach lookup (iMac deploy, then a phone)
1. Deploy. The server applies `circe/0006-beach-coordinates`. Existing beaches are still there, each with **Find its location**.
2. Tap it on Half Moon Bay, then **Find Beach**: found on the map, at Black Rock. Tap **Check the pin on the map**, then save. Its own conditions appear at once.
3. **Add Favourite Beach**, type "Sunnyside North", tap **Find Beach**: Sunnyside North Beach, Mount Eliza (about -38.196, 145.066). Nothing is looked up while typing.
4. A name that exists twice offers a choice. A made-up name says "Not found" and the latitude and longitude can be typed. Saving one of the two without the other is refused.
5. Save without a facing direction: the form asks for it.
6. Compare two beaches with BOM or Willy Weather: temperature, wind and waves are close (it is a model, not a buoy).
7. Rosebud or Sorrento front beach: no wave readings ("usual for a sheltered bay spot"), and not called rough. Point Leo, Torquay and Lorne do show waves and swell.
8. After rain at one beach and not at another, only the wet one has **48-hour post-rain caution**.
9. Before 5 PM the page opens on Today. After 5 PM it opens on the next good day, which is never today. Tap **Today**: today's conditions still show, with a line that it is past 5 pm when it was a good day.
10. Tap **Refresh Conditions** repeatedly: the time under it moves at most once a minute.
11. Household units: switch to °F and mph or knots in Settings. Beaches follow; waves are in feet when distances are in miles.
12. Unplug the iMac's internet for a moment: the last readings stay (up to 3 hours) or home's forecast stands in, with a line that says so.

### Checklist: Cast a Spell beach tools
1. "How are my beaches today?": live conditions per beach, matching the Spells page. No card.
2. "Suggest a good quiet beach for Saturday": 3 or 4 beaches that are not saved, with Saturday's forecast. No card, nothing saved.
3. "Save Sunnyside North Beach as a favourite": a card with name, region, location, direction, tier and vibe, all editable. **Cast stays off until a direction is picked** when Circe did not know it. Nothing is saved before **Cast**.
4. Cast it: it appears on the Spells page of the other phone at once.
5. Ask to save it again: Circe says it is already a favourite. Save it from two open cards: the second says so and saves nothing.
6. "Save the first one you suggested": the card carries over what the suggestion said.
7. "Remove Half Moon Bay from my beaches": a card that names it. Dismiss: still there. Again, and cast: gone.
8. A date more than a week away: Circe says the forecast does not reach that far.
9. Without `GEMINI_API_KEY`, the Spells page still works; the drawer says Gemini is not set up.

### Checklist: looks
1. Galaxy Tab A with `?transparency=reduced`: solid cards, no blur, readable numbers.
2. iPhone and Pixel: no sideways scrolling, the compass rose is easy to tap, **AI Suggested Beaches** button near the top jumps to that section.
3. Dark and light mode.

### Server
- `circe/0006-beach-coordinates`: `favourite_beaches.latitude` and `longitude` (nullable doubles, both or neither).
- `POST /api/circe/beaches/lookup` `{ name, region? }` (`routes/beachLookup.ts`, `lib/beachLookup.ts`): OpenStreetMap Nominatim with a Circe User-Agent that names the app and nothing about the household, one request per 1.1 s for the whole server, answers kept 24 h (10 min when nothing was found), then Open-Meteo geocoding (towns only, so marked approximate). Victoria unless the region names another state. Sits behind the outbound rate limit.
- `lib/beachConditions.ts`: two Open-Meteo calls for any number of beaches (forecast, and marine with `cell_selection=sea`), comma-separated coordinates, one object or an array back. 15 minutes of memory per beach, stale readings up to 3 h, 2 minutes of rest after a failure.
- `lib/portPhillip.ts`: the marine model's cells are about 8 km wide. For Rosebud and Sorrento front beach the nearest sea cell is **in Bass Strait**, with 1.7 m waves the bay never has. A beach that looks out on Port Phillip only takes readings from a cell inside it; otherwise the sea is "no readings". Western Port has no such check.
- `lib/beachDay.ts`: verdicts, per-beach 48-hour rain, 5 PM cutoff (`BEACH_CUTOFF_HOUR`), ranking. Today uses the wind right now; later days use the day's forecast.
- `lib/knownBeaches.ts`: Circe's own list of Victorian beaches with facing direction and location. It fills in the direction when the lookup finds one of them (within a few kilometres). The coordinates of Sorrento Front, Point Leo, Shoreham and Portarlington are approximate.
- `GET /api/spells/beach-day?refresh=1`; `POST /api/spells/beaches/suggest` `{ vibe?, date?, language? }` (`services/beachSuggestions.ts`, shared by the page and by Cast a Spell).
- Cast a Spell (`services/castSpell/beaches.ts`, Zod in `schemas.ts`): `get_spells_and_beach_day` (now per beach) and `suggest_beaches` run by themselves; `propose_save_favourite_beach` and `propose_remove_favourite_beach` only make cards. `POST /api/circe/spells/execute` checks again and saves.
- `suggest_beaches` makes a Gemini request of its own, so one such question uses one more of the free tier's requests.

### Client
- `components/spells/`: `BeachDayPanel`, `BeachCard`, `BeachForm`, and new `BeachOutlookDetails`, `BeachSuggestions`, `BeachLocation`, `CompassRose`. `components/castSpell/`: `BeachFields` and `fields` are new.
- Words in all 8 complete languages. The demo build has make-believe conditions, lookup, suggestions and chat answers.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- 304 database-free server tests pass. New: `beachConditions.test.ts` (one beach or an array, null sea values, the bay check, 48-hour rain, the 5 PM cutoff, lookup throttling, cache and fallback) and `castSpellBeaches.test.ts` (nothing is saved without a confirmed cast). **The suites that need PostgreSQL were not run**: there is none on Dave's PC. So the migration and the new SQL have not run anywhere yet.
- Live Open-Meteo and OpenStreetMap, with the real code: weather and sea for 15 beaches in two calls, and two lookups. That is how the Bass Strait waves and a region of "Victoria" were found; both are fixed and tested with the sea cells of that day.
- Demo build in Edge with Playwright: desktop dark, light, phone 393×852, `?transparency=reduced`, the form, the Cast a Spell drawer. No page errors.
- **Not tested:** the live Gemini API, PostgreSQL, real phones and the Tab A.

### Follow-ups
- Western Port and the Gippsland Lakes have no shoreline check like Port Phillip's.
- Beaches are still not in the family export/import nor in the OpenAPI document.

## Previous Session (2026-12-03, branch `feat/circe-spell-smart-home`, from `origin/main` 54012ff, merged): Cast a Spell hardening and Smart Home tools
Circe can look at the house and offer to use it, and a spell that fails now says why. `origin/main` already held both `feat/circe-cast-a-spell` and `feat/circe-smart-home-hub`, so nothing was merged or cherry-picked. Pushed to `davanlind/Circe`, no PR. No migration, no new `.env` variable.

### Smart Home spells to try
| Say or type | What happens |
| --- | --- |
| "Which lights are on?" | Answered at once from the live states, by room. No card |
| "Is the front door locked? How warm is the lounge?" | Same |
| "Turn off the lounge lights" | One card, one line per light, each can be unticked. **Cast** sends them |
| "Dim the lounge lamps to 20%" | Card with the brightness in a field that can be changed |
| "Set the lounge to 24" | Card "22° → Set to 24 °C". Cast stays off outside the device's own range |
| "Movie night" | The scene, or the script, if it is one of the chosen devices |
| "Switch off the kettle" | Card "On → Turn off" |
| "Lock up" / "Unlock the front door" | A card of its own with a red or amber rim, a **Security check** badge saying what will happen, and **Confirm lock** / **Confirm unlock** instead of Cast |

- **Nothing moves during the conversation.** The chat code has no way to send a command: `propose_smart_home_action` returns a card, and only `POST /api/circe/spells/execute` sends it after a tap.
- **Only the devices chosen in Settings > Smart Home exist for Circe.** Any other gets the same refusal whether or not the house has it. The list is checked when the card is made and again when it is cast.
- **A lock always has a card of its own.** A card with a lock beside anything else is refused, also when the request says it was confirmed.
- **A switch is flipped, not set**, so the card remembers the state it was made for. If someone flipped it meanwhile, nothing is sent and the line says so (409 `device_changed`).
- **Several devices on a card:** everything is checked before the first command. Then they are asked one by one; if some do not respond, the card says "Cast: sent to the house" and "Did not respond: Shed lamp".
- The Smart Home page and the Kiosk light up from Home Assistant's own `state_changed`, exactly as after a tap on a tile.
- Every member can cast, as on the Smart Home page. **API tokens cannot** see or use devices through Cast a Spell (they were already barred from `/api/smart-home`; without this a token could have unlocked the door through the back).

### When a spell fails: what the drawer says
Each message has a collapsible **Technical detail** (Google's status, reason and model, or the kind of Circe error, never a key, address, project number or SQL) and a reference of 8 characters. Find it with `docker logs openfamily-server | grep <reference>`: the line `cast_spell.chat_failed` has the full status and message.

| Code | HTTP | Drawer | What to do |
| --- | --- | --- | --- |
| `SPELL_AI_NOT_CONFIGURED` | 400 | Gemini is not set up | Set `GEMINI_API_KEY` in `.env` and restart the server |
| `AI_UNAUTHORIZED` | 502 | Google refused the key | Check or replace the key |
| `AI_MODEL_NOT_FOUND` | 502 | The model does not exist | Check `GEMINI_SPELL_MODEL` |
| `AI_RATE_LIMITED` | 429 | Wait so many seconds, or come back tomorrow | Both models were busy |
| `AI_REQUEST_REFUSED` | 502 | Google did not accept the request (its HTTP 400) | Read the detail. It is a code or setting problem, not a passing one |
| `AI_OVERLOADED`, `AI_PROVIDER_ERROR` | 502 | Gemini is having trouble | Try again in a minute |
| `AI_UNREACHABLE`, `AI_CONNECTION_DROPPED` | 502 | Gemini could not be reached | The iMac's internet or DNS |
| `AI_BLOCKED` | 502 | Google declined this question | Ask it another way |
| `AI_TRUNCATED` | 502 | The answer was cut off | A shorter question |
| `AI_INVALID_RESPONSE` | 502 | Gemini answered with nothing | Try again |
| `SPELL_INTERNAL` | 500 | Something went wrong on Circe's server | Look up the reference in the log |

- **Home Assistant not set up, offline or refusing its token is not a failure of the spell.** `get_smart_home_devices` returns `home_assistant: unconfigured | connecting | offline | auth_failed` with a note and the last known states, and Circe explains it. If it goes offline between the card and the tap, the card says so (503 `home_assistant_offline`) and can be cast again.

### The Gemini 4 Hydrogen audit
- Already right: `thinkingLevel: "MEDIUM"`; no `thinking_budget`, `MINIMAL`, temperature, topP, topK or output cap; the model's thoughts and signatures sent back untouched; answers to parallel calls together, with their ids.
- Now enforced: the settings are written in one place (`geminiChatBody` in `services/ai/gemini.ts`) and callers can only choose the thinking level, so nobody can add a refused setting by accident.
- Fixed: a propose tool that threw ended the question with a 500 (now Gemini is told and answers around it). `get_spells_and_beach_day` failed whole when one half did (now each half stands alone, with a note for no beaches, no forecast or no spells). Google's own status and reason were dropped. Blocked, cut-off and empty answers looked the same. A call Gemini wrote badly (`MALFORMED_FUNCTION_CALL`) is asked again, within the six requests a turn may make.

### Code
- Server: `services/castSpell/{smartHome,smartHomeExecute,failure,compact}.ts` and `services/smartHome/{command,entities}.ts` are new. `command.ts` is the one gate (chosen devices, lock confirmation, temperature range) that the Smart Home page and Cast a Spell share.
- Client: `CastCard.tsx` (`DeviceLine`, security badge), `CastSpellDrawer.tsx` (failure texts, detail), `lib/castSpell.ts`, `.spell-security` and `.spell-detail` in `liquid-glass.css`, texts in the 8 complete languages, scripted house answers in `demo/castSpell.ts`.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- `castSpell`, `castSpellSmartHome` (new), `smartHome`, `smartHomeCommand`, `receiptScanner` and `spells` tests: 214, no database, all pass. The new file covers the Gemini settings on every step and on the fallback model, untouched signatures, failing tools, the failure codes and what they hide, the allowlist when reading, proposing and casting, and that a proposal sends nothing, against stand-ins for PostgreSQL, Google and Home Assistant.
- Demo build driven with Playwright (Edge): phone 393×852 dark and light, Kiosk 1280×800 with `?transparency=reduced` (`backdrop-filter: none` on the drawer, card and badge), desktop 1440×900 in German. Lights list, several devices, one that does not respond, lock and unlock, an out-of-range temperature, the failure messages. No page errors.
- **Not tested:** the live Gemini API (including the `"MEDIUM"` spelling), a real Home Assistant, PostgreSQL, and real phones and the Tab A.

### Test checklist
1. Deploy, then ask "Which lights are on?". Compare with the house. Ask about a device that is **not** in Settings > Smart Home: Circe does not know it.
2. "Turn off the lounge lights": nothing changes until **Cast**. Then the Kiosk and the other phone follow at once.
3. "Unlock the front door": Security check badge, red rim, **Confirm unlock**. Dismiss: nothing moves. Again, and confirm: the bolt turns, and the log has `smart_home.lock_command` with who did it.
4. Make a card for a switch, flip the switch at the wall, then Cast: nothing is sent and the line says why. Make a fresh card.
5. Stop Home Assistant and ask about the lights: Circe says it is not answering. Start it again.
6. Put a wrong `GEMINI_SPELL_MODEL` in `.env`, restart, ask anything: "model not found", with the detail. Look up the reference in the log. Put it back.
7. Galaxy Tab A, `?transparency=reduced`: the lock card and the open technical detail are readable and solid.

### Follow-ups
- Colour and colour temperature of lights, climate modes, covers and fans have no tool, as on the Smart Home page.
- OpenAPI (`lib/openapi.ts`, `API.md`) still lists neither the Cast a Spell nor the Smart Home endpoints.

## Previous Session (2026-12-03, branch `feat/circe-smart-home-hub`, from `origin/main` 27bd4b1, merged): Smart Home Hub and Kiosk Quick Controls
The server keeps one WebSocket open to Home Assistant and Circe's pages control the household's devices through it. A tap shows at once, and a light switched at the wall changes on the Kiosk and phones without polling. Pushed to `davanlind/Circe`, no PR.

### Set it up (a few minutes)
1. Deploy the branch on the iMac and rebuild the server and client containers. The migration `circe/0005-smart-home-entities` runs by itself. No new `.env` variables.
2. **Integrations > Home Assistant:** the address and long-lived access token already saved there are the ones used. Nothing to enter twice. If it is not connected yet: Home Assistant > your profile > Security > Long-lived access tokens, then paste it with the address (for example `http://192.168.1.20:8123`). The iMac's Docker container must be able to reach that address.
3. **Settings > Smart Home** (parents): tab **All devices**, search or pick a kind, type a room in "Room for the devices you add next", and switch on what Circe should show. Then **Pin to Kiosk** for the few you want on the wall. "Name and room" renames a device in Circe only; the arrows set the order of rooms and devices.
4. The Kiosk card is a switch among the other Kiosk cards (Settings > Kiosk display > **Quick Controls**), on by default.

### What it does
- **Smart Home page** (`/smart-home`, in the sidebar and under More; oil lamp emblem): devices by room. Lights and switches are tiles that glow with hearth gold when on; dimmable lights have a brightness slider; a climate tile has − and + for the target; scenes and scripts are one-tap pills; locks, doors, doorbell, motion and cameras are compact badges.
- **Kiosk Quick Controls:** the pinned devices in one glass card above the schedule. During night quiet hours the glows go out and the display dims as before, but the controls still work.
- **Optimistic:** the tile changes at the tap, then follows Home Assistant's own `state_changed`. If the command fails it goes back and a message says why. If Home Assistant says yes but the device never changes, the tile goes back to the live state after 3 s (15 s for a lock).
- **Locks always ask.** Both locking and unlocking need a yes in a dialog. The server checks too: without `confirmed: true` it answers 428 and nothing is sent. A door that moves while the dialog is open cannot turn "Lock" into "Unlock".
- **Who:** every member can use the devices; parents choose them. API tokens can do neither, and their WebSockets get no device states.
- **Not connected:** an unconfigured Circe says so, links to Integrations, and has a **Show demo devices** button: a labelled make-believe house that sends nothing and goes away on reload or as soon as Home Assistant is connected. Offline or with a refused token, the last known states stay on show, the controls are disabled, and parents get **Try again**. The demo build always shows the make-believe house ("Shed lamp" always fails, to show a tile going back).

### WebSocket details (`server/src/services/smartHome/`)
- `haSocket.ts`, one connection per family: `http://` becomes `ws://`, `https://` becomes `wss://`, plus `/api/websocket`. Order: `auth` → `get_config` (for °C or °F) → `subscribe_events` `state_changed` → `get_states` → online. Subscribing comes before reading, so no change is missed.
- **Keepalive:** `ping` every 30 s; no answer in 10 s counts as lost. **Reconnect:** 1 s, 2 s, 4 s… up to 60 s, each up to a quarter shorter at random, back to 1 s after a good heartbeat. Every new connection signs in, subscribes and reads all states again, which covers Home Assistant restarts. A **refused token is not retried** (Home Assistant can ban an address that keeps failing): save the integration again or press Try again.
- `familyHub.ts` keeps the states in memory and pushes only chosen devices, and only when something Circe shows changed, as `{type: 'smart-home', event: 'state' | 'removed' | 'status'}` on Circe's own `/ws`. `hubs.ts` starts a hub for each family with Home Assistant at boot, follows changes to the integration at once, and checks the database every 5 minutes.
- `mapper.ts`: what a state looks like in Circe, and which service a command calls: `light/turn_on` (with `brightness_pct`), `light/turn_off`, `switch/toggle`, `scene/turn_on`, `script/turn_on`, `climate/set_temperature`, `lock/lock`, `lock/unlock`. Nothing else can be called, and only on chosen devices.
- **Routes** (`/api/smart-home`): `GET /`, `POST /command` (300 a minute), and for parents `GET /discover`, `PUT` and `DELETE /entities/:entityId`, `PUT /order`, `POST /reconnect`. Zod checks every payload.
- The address and token are read with `lib/homeAssistantLink.ts`, now shared with the flight tracker. They never leave the server.
- Log lines: `smart_home.connected`, `smart_home.connection_lost` (once per outage), `smart_home.auth_failed`, `smart_home.command_failed`, `smart_home.lock_command` (who moved which lock).

### Client
- `lib/smartHome.ts` (`useSmartHome`: snapshot, live pushes, optimistic `send`), `lib/smartHomeState.ts` (the pure rules), `components/smartHome/` (tiles, badges, lock dialog, Kiosk card, Settings card), `pages/SmartHome.tsx`, styles at the end of `liquid-glass.css`, text in `smartHome.json` for the eight complete languages.
- The brightness slider follows the finger, sends at most one command every 220 ms and never a second one before the first is answered, and always sends where it stopped. Taps on − and + are gathered for 0.7 s, so a split system gets one new target.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- `server/test/smartHome.test.ts` and `smartHomeCommand.test.ts`: 35 tests, no database, all pass. They cover the state and service mapper, the handshake, heartbeat, backoff, re-subscribing after a restart, a refused token, the lock guard in the mapper and the route, and the real route and `ws` client against a stand-in Home Assistant. Household preferences, Home Assistant flights, Spells and Cast a Spell tests still pass (129 in all).
- `server/test/smartHomeEntities.test.ts` needs PostgreSQL, so it has **only been written, not run**: CI runs it on a pull request to `main`.
- Driven with Playwright (Edge): the demo build at 1366×900, 1280×800, 800×1280, 412 and 390 wide, dark, light and `?transparency=reduced`; tap, failure and message, slider, climate, lock dialog, scenes, Settings picker, Kiosk switch and quiet hours. The real client against a stand-in Circe server: unconfigured, preview, live pushes, a refused command, offline, refused token, a child's Settings. No page errors from the new code.
- **Not tested:** a real Home Assistant, the migration and SQL on PostgreSQL (none on Dave's PC), and real phones and the Tab A.

### Test checklist: first connection
1. `docker logs openfamily-server` shows `smart_home.connected` with the number of entities. Settings > Smart Home says "Connected to Home Assistant, live".
2. Add one light, one switch, one scene, one script, the lock, the doorbell or a motion sensor, a camera and the split system. Give them rooms; pin four or five.
3. **Restart Home Assistant.** The page says it is not answering, then recovers by itself within about a minute. Switch a light at the wall: Circe shows it.
4. Save a wrong token in Integrations: "Home Assistant refused the token", and no repeated attempts in the Home Assistant log. Save the right one: connected at once.
5. Browser developer tools on the iMac, Network: the Home Assistant address and token appear in no answer from Circe.

### Test checklist: Kiosk (Galaxy Tab A, `?transparency=reduced`)
1. Quick Controls sits above the schedule with the pinned devices only. Tap a light: the tile lights up at once, and the lamp follows with no noticeable wait.
2. Drag a brightness slider quickly from end to end and let go: the lamp ends at the same place, and the slider does not jump back. Swipe up and down starting on a slider: the page scrolls.
3. Tap the lock: the question appears. Cancel: nothing moves. Confirm: "Unlocking…", then "Unlocked" once the bolt has turned. Same for locking.
4. Press the doorbell and walk past a motion sensor: the badges light up (the pulse is off in reduced transparency).
5. Night quiet hours on: the display dims, the glows are out, a tap still works. Screensaver: the first touch only wakes it.
6. Settings > Kiosk display: switch Quick Controls off and on; the card leaves and returns without a reload.

### Test checklist: phones (Pixel 8 Pro and iPhone 15, over Tailscale HTTPS)
1. Open Smart Home on both and the Kiosk. Switch a light on one: the other two follow at once.
2. Lock the phone for five minutes, switch a light at the wall, unlock the phone: the page is right within a second or two.
3. Unplug a smart plug that Circe shows: it fades and says "Unreachable". Switch something Home Assistant cannot do: the tile goes back with a message.
4. Split system: tap + three times quickly; it beeps once, with the right target. Check the target against the remote.
5. Light theme, and the iPhone in Safari as well as the home-screen app. Child account: can switch a light, cannot change Settings > Smart Home.

### Good to know
- **Scenes and scripts can contain anything**, also unlocking a door. Circe cannot see inside them, so it runs them without asking. Leave out those that unlock something. Settings says so too.
- A lock that needs a code in Home Assistant is refused ("could not do it"): set a default code for it there.
- Cameras show a status badge only, no picture.
- A climate device set to a range (low to high) is read-only, and its mode (heat, cool, off) is changed in Home Assistant.
- Rooms are Circe's own. Home Assistant's areas are not read.

### Follow-ups
- Read Home Assistant's areas to suggest rooms, and group `cover`, `fan` and `media_player` next.
- A camera snapshot when the doorbell rings, through the server.

## Previous Session (2026-12-02, branch `feat/circe-cast-a-spell`, from `origin/main` a50457c, merged): Cast a Spell, the voice and text command centre
A floating button on every page opens a conversation with Circe. It looks things up by itself and offers changes as cards; nothing is saved until someone taps **Cast**. Pushed to `davanlind/Circe`, no PR.

### What it does
- **Floating stack, bottom right:** **Cast a Spell** (60px glass button with a hearth-gold glow, Circe's rod) where Quick Actions used to be, on every page, on phone, desktop and Kiosk. **Quick Actions** (48px) sits directly above it and keeps its old visibility (hidden on the More grid and beside the wide sidebar). It went from solid gold to quiet glass so that the primary button is clear. Both stay clear of the tab bar, the dock and the safe areas; pages got more room at the end, and the shopping total leaves space for the button.
- **Kiosk:** the button is under the night quiet-hours dim. Opening the drawer lifts the dim and holds the screensaver off; the drawer closes by itself after 3 minutes without a touch.
- **Drawer:** slide-over from 640px up, bottom sheet on a phone. The conversation is kept for the session (per person, per tab, also across a reload); **New Spell** clears it. Four example questions when empty.
- **Type or speak:** Enter sends, Shift+Enter makes a new line. The microphone uses the browser's speech recognition (`en-AU`, `continuous = false`), shows the words as they are heard with a pulsing gold ring, and sends when the person stops. No speech support: the microphone is disabled with an explanation, typing still works.
- **Speak replies aloud:** switch in the header, off by default, `window.speechSynthesis` in `en-AU`. It stops when the microphone opens.
- **Cast cards:** shopping items, pantry changes ("6 → 0", Used up / Running low / New), a calendar event (the day spelled out first), a new to-do, a to-do to complete. Every line can be unticked or edited. After Cast the card shrinks to one line with a View link. Stock or a to-do that changed in the meantime: nothing is saved, the line says why, and **Make a fresh card** asks Circe again.

### Tools Gemini has
| Tool | Kind | What it does |
| --- | --- | --- |
| `get_pantry_items` | read, runs at once | Stock, quantities, places, use-by dates |
| `get_shopping_list` | read | Current items |
| `get_recipes` | read | Saved recipes and their ingredients |
| `get_calendar_events` | read | Events in a date range |
| `get_tasks` | read | Pending or completed to-dos |
| `get_spells_and_beach_day` | read | Spell rules, what is cast, the next good beach day |
| `propose_add_shopping_items` | write, card only | Items for the list; what is already on it starts unticked |
| `propose_update_pantry` | write, card only | Add items, or set what is left of one (used, used up, low, restocked) |
| `propose_create_calendar_event` | write, card only | Title, start and end, all day, place, notes |
| `propose_create_task` | write, card only | Title, due date, priority, notes |
| `propose_complete_task` | write, card only | Matches a to-do by id or title |

Budget has no tool, on purpose.

### Server
- `POST /api/circe/spells/chat` (auth; 60 per 15 min): `{ messages, cards?, language? }` → `{ reply, proposals, toolsUsed, model, fallbackUsed, sources }`. Changes nothing. Errors: see the table of the 2026-12-03 session above.
- `POST /api/circe/spells/execute` (auth): `{ proposalId, action }` → `{ kind, saved, ids, pendingApproval }`. One transaction, WebSocket update after the commit. `invalid_request` 400 with field paths, `cast_conflict` 409 with `conflicts[]`. The same `proposalId` is saved once.
- Files: `services/castSpell/{schemas,readTools,proposals,prompt,chat,execute}.ts`, `routes/castSpell.ts`, `shared/src/castSpell.ts`. `services/ai/gemini.ts` gained `geminiChat` (tools, thought signatures returned unchanged) and `AiRateLimitError`. Limits per turn: 6 requests to Gemini, 24 tool calls, 6 cards, 150 s. No database migration.
- The chat's database handle accepts only `SELECT`. Event notes and to-do descriptions get "Cast by D".

### Config (`.env`, passed through `docker-compose.yml`)
| Variable | Default | Meaning |
| --- | --- | --- |
| `GEMINI_API_KEY` | (already set on the iMac) | Same key as the receipt scanner, server only. Without it, the family's saved Gemini key |
| `GEMINI_SPELL_MODEL` | empty | The model that answers. Empty = the Assistant model saved in Settings (Google Gemini, assistant on), else `gemini-4-hydrogen` (since `fix/ai-assistant-settings-save`) |
| `GEMINI_SPELL_FALLBACK_MODEL` | `gemini-3.8-flash` | Used when the first answers HTTP 429. Empty = no fallback |
| `GEMINI_ENABLE_SEARCH_GROUNDING` | `false` | Google Search in the answers. Not part of the free tier: leave it off with a free key |

### Client
- `components/castSpell/{CastSpellButton,CastSpellDrawer,CastCard,SpellText}.tsx`, `contexts/CastSpellContext.tsx`, `hooks/useSpeech.ts`, `lib/castSpell.ts`, the `.spell-*` block at the end of `design/liquid-glass.css`, `circeRod` in `design/emblemComposed.tsx`. Wiring: `App.tsx` (provider and drawer around both the Kiosk and the Layout), `Layout.tsx`, `Kiosk.tsx`, `ShoppingList.tsx` (one class).
- i18n: new `castSpell` namespace in the 8 complete languages (ja falls back to English). Speech recognition stays `en-AU` in every language.
- Demo: `demo/castSpell.ts` (scripted answers, real cards).

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- `server/test/castSpell.test.ts`: 54 tests, no database, all pass. Tool and execute schemas; proposals never touch the database (a spy fails on anything but `SELECT`, and the read-only handle refuses writes); execute commits, rolls back on a conflict and broadcasts only after the commit, through a fake PostgreSQL client; 429 restarts on the fallback model, no fallback when it is empty, both models busy; the request carries `thinkingLevel: "MEDIUM"` and no temperature, topP, topK or output cap. The scanner's 45 tests still pass.
- Demo build driven with Playwright (Edge) at 393×760, 780×340, 834×900, 1280×800 and 1440×900: the stack with every navigation style, drawer, cards, Cast, reload, New Spell, Kiosk with quiet hours, listening and spoken replies (with a stand-in for the browser's speech), light theme, `?transparency=reduced` (`backdrop-filter: none` on the button, drawer and card). No page errors.
- **Not tested:** a real Gemini answer (including the `"MEDIUM"` spelling, which Google's own pages write in lower case, and search grounding), the SQL against PostgreSQL (none on Dave's PC), and real microphones, voices and phones.

### Test checklist: phones (over Tailscale HTTPS; speech needs HTTPS)
1. Deploy: pull the branch on the iMac, check `GEMINI_API_KEY` in `.env`, rebuild the server and client containers. Close and reopen Circe on each phone so the new version loads.
2. Pixel 8 Pro and iPhone 15: the gold button is at the bottom right above the tab bar, Quick Actions right above it. Tap each one ten times quickly: never the wrong one. On the iPhone nothing touches the home indicator.
3. Ask "What else do we need to make butter chicken?": Circe names what is in the pantry and what is missing, and asks. **Check the shopping list: nothing was added.** Answer "yes, add them": a card appears. Untick one, change a quantity, **Cast**. The list updates on the other phone by itself.
4. "Add dinner with Mum on Saturday at 7 PM": the card spells out the right Saturday, 7:00 PM. Cast, then check the Calendar; the notes say "Cast by D" (or M).
5. "We used the last of the milk": the pantry card shows 1 → 0. Before casting, change the milk on the other phone, then Cast: nothing is saved and the line says the pantry changed. Make a fresh card.
6. "Remind me to call the plumber tomorrow", then "I called the plumber": a new to-do, then a card that completes it. "When is the next good beach day?" matches the Spells page.
7. **iPhone, Safari tab:** tap the microphone, allow the microphone and speech recognition, say "What should we use up this week?" and stop. The words appear while you speak, and are sent once, whole, a moment after you stop. Repeat five times, also with a long sentence and a pause.
8. **iPhone, home-screen app:** do the same. iOS has not always offered speech there; if it does not work, Circe says to open it in Safari, and typing still works.
9. iPhone: refuse the microphone once (Settings > Apps > Safari > Microphone) and check the message. Say nothing: "I did not hear anything". Lock the phone while it listens: the microphone is off afterwards.
10. Turn on **Speak replies aloud**: the next answer is read in an Australian voice, also on the iPhone (silent switch off). Tap the microphone while it talks: it stops talking first.
11. Keyboard: the input bar stays visible above the on-screen keyboard on both phones, and the page does not zoom.
12. Close and reopen the drawer: the conversation is still there. **New Spell** clears it.

### Test checklist: desktop and Kiosk
1. iMac, Safari and Chrome: the drawer slides in from the right; Esc closes it; Tab stays inside; Enter sends. Try dock, dock-left, dock-right and sidebar (Settings > Appearance), dark and light.
2. Galaxy Tab A Kiosk with `?transparency=reduced`: solid drawer and cards, no lag while typing or listening. Use Chrome for speech.
3. Kiosk during quiet hours: the button is dimmed with the rest. Opening it brightens the screen; leave it alone for 3 minutes and it closes and dims again.
4. Child account: completing a chore worth points says it waits for a parent.
5. Fallback: set `GEMINI_SPELL_FALLBACK_MODEL=` (empty) and ask quickly until the limit: the message says how long to wait. Put it back: the answer says the fallback model answered. `docker logs openfamily-server` shows `cast_spell.rate_limited`.
6. If every answer fails with a 502, open **Technical detail** in the drawer, or look for `cast_spell.chat_failed` in the server log: the reason is Google's own. If it complains about `thinking_level`, change `'MEDIUM'` in `services/castSpell/chat.ts`.

### Privacy
- The Gemini key stays on the server. What people type, and the pantry, list, recipes, calendar and to-dos that a question needs, go to Google. On the free tier Google may use them to improve its products.
- Speech is turned into text by the browser's own service (Apple on the iPhone, Google in Chrome). Circe receives only the text. The server logs tool names and timings, never the words.

### Sources checked
- Models and free tier: https://aistudio.google.com/docs/models/gemini-4-hydrogen , https://aistudio.google.com/docs/whats-new-gemini-4-hydrogen , https://aistudio.google.com/docs/pricing , https://ai.google.dev/gemini-api/docs/generate-content/whats-new-gemini-3.8
- Function calling, thought signatures, search beside functions: https://aistudio.google.com/docs/function-calling?generate-content=true , https://aistudio.google.com/docs/thought-signatures?generate-content=true , https://aistudio.google.com/docs/tool-combination?generate-content=true

### Follow-ups
- OpenAPI (`lib/openapi.ts`, `API.md`) does not list the two endpoints.
- The replay guard is in memory: a server restart between a lost answer and the retry could save a card twice.
- An integration test of `/execute` against PostgreSQL for CI.

## Previous Session (2026-12-02, branch `feat/circe-receipt-scanner`, from `origin/main` 44d52bf, merged): Circe Receipt Scanner (Pantry & Budget Stager)
Built in its own worktree (`.worktrees/circe-receipt-scanner`). `main` already had the receipt OCR flow below, so this is its successor rather than a second scanner: the Pantry page's **Scan receipt / Upload receipt** buttons now open the new staging sheet, and it reuses that flow's Gemini key and model resolution, file sniffing, name matching (`lib/itemNames`), Smart Restock history and shopping-list matching. The old `ReceiptScanner.tsx` and `/api/pantry/receipts/scan|apply` stay in place (unused by the UI) so phones still on the previous PWA bundle keep working; delete them once the new scanner is verified on the phones.

### What it does
- **Capture:** rear camera straight away (`accept="image/*" capture="environment"`), or a photo/PDF from the library (JPEG, PNG, WebP, HEIC, PDF). Photos are redrawn upright (EXIF honoured) to at most 3072 px / 6 MP as a JPEG of about 1.5 MB or less (`components/receiptScanner/compressReceiptImage.ts`, PNG transparency painted white); a PDF, or a HEIC the browser cannot draw (Chrome), goes as it is. Limit 14 MB so Gemini's 20 MB inline request is never exceeded after base64.
- **Reading state:** the receipt itself in a hearth-lit frame with a slow band of gold light passing over it (`receiptScanner.css`; static under reduced motion, no glow or blend under `?transparency=reduced`); "Long receipts take a little longer" after 12 s; Cancel drops the answer when it arrives.
- **Staging sheet** (one `.glass-sheet`, plain rows inside): store, date and total (editable); a reconciliation banner (rows vs total, see below); **Into the pantry** rows; a collapsed **Not for the pantry** group (bags, cleaning, fees, discounts; tick one to put it in the pantry anyway); matched **Shopping list** items to tick off; **Budget** toggle (parents only) to log the receipt total as one grocery expense in the family's grocery category; sticky **Confirm & Commit** footer with "3 new · 2 topped up".
- **Each row:** include toggle, name, line price (discounts in green), "Printed as …", quantity + metric unit (each/g/kg/ml/L; an imperial kitchen sees "About 1.9 lb"), fridge/freezer/cupboard/other, use-by date, category (the pantry's 14 receipt categories). Low confidence: amber edge + "Check this"; repaired fields are listed ("Quantity × price does not give the line total"…); a row that would explain a total mismatch says so. "Only rows to check" filters to them.
- **Pantry matching:** each pantry row offers **Add to <existing item>** (with "In the pantry: 1 kg → 2 kg", a picker when there are up to 3 candidates) or **New item**. Matches are case-insensitive and fuzzy (brands, sizes, plurals; "milk" is not "milk chocolate"); add-to is disabled when units cannot be added (kg onto a count). The starting choice follows the old FIFO rule: add to it when surely the same and either side is undated or the pantry had run out; dated pack next to dated pack stays a new row.
- **Commit:** one transaction: increments (still in stock keeps the earlier date, a product that ran out takes the new one; quantity converted to the row's unit), new rows, shopping ticks (this family's only), one `budget_entries` expense, and purchase history for Smart Restock (`recorded_by` = who confirmed; bags/fees/discounts are not learnt). If any row cannot be applied (the matched pantry item was deleted meanwhile, or its unit changed) nothing is written: 409 with every conflicting row; the sheet turns those rows into new items with a note and asks to confirm again.

### Server
- `POST /api/pantry/receipt-scanner/parse` (auth; own rate limiter, 30 / 15 min / IP): multipart, field `receipt`, type checked from the bytes. Returns `ReceiptScanResponse` (`shared/src/receiptScanner.ts`): `receipt` (merchant, purchaseDate, purchaseDateRead, currency, total, items), `reconciliation`, `shoppingMatches`, `suggestedExpenseCategory`, `warnings`, `model`. Errors: `RECEIPT_AI_NOT_CONFIGURED` 400, `unsupported_file` 415, `receipt_too_large` 413, `no_items` 422, Gemini `AI_*` 502. Nothing is written.
- `POST /api/pantry/receipt-scanner/commit` (auth): `ReceiptCommitRequest`, validated with **Zod** (`invalid_request` 400 with `issues[]` naming each field path); `expense` needs a parent (403 `parents_only`); 409 `commit_conflict` with `conflicts[{ ref, reason: pantry_item_missing | unit_mismatch }]`.
- **Gemini** (`services/receiptScanner/read.ts`, `schema.ts`): `generationConfig: { responseMimeType: "application/json", responseSchema }` with the explicit OpenAPI-subset schema `RECEIPT_RESPONSE_SCHEMA` (merchant, purchaseDate, currency, total nullable; items: rawName, normalizedName, quantity, unit, unitPrice, lineTotal, category, estimatedShelfLifeDays, storage, isPantryItem, confidence). Field guidance lives in the schema's descriptions; the prompt holds only reading rules (Australian day-first dates, quantity rows belong to the product above, discounts as their own negative rows, skip totals/payments). `services/ai/gemini.ts` gained `geminiGenerateText` (raw text + finishReason); the old `responseJsonSchema` path is unchanged. Same key/model as before: `GEMINI_API_KEY` (else the family's saved Gemini key) and `GEMINI_RECEIPT_MODEL` (default `gemini-3.5-flash-lite`).
- **Checking the answer:** a lenient Zod reader (`GeminiReceiptSchema`, every field with a fallback, "$3.10"/"1.20-"/"true"/"Dairy Eggs" understood, unknown fields stripped) then `sanitizeReceipt`: cut-off JSON is repaired at the last complete row (`response_repaired`), non-rows dropped (`items_dropped`), max 200 rows, day-first dates read, future or >2-year-old dates become today, currency defaults to the household's (`users.household_prefs`), missing line totals computed from unit price, discounts never go in the pantry, shelf life/place default by category, and each repair adds a flag. A missing name, quantity or price, or a quantity × price that does not give the line total, also caps the row's confidence at medium; a computed line total, a guessed category and a default shelf life are flagged only.
- **Reconciliation** (`reconcile.ts`): sum of line totals (discounts negative) vs total, tolerance max(5 c, 1 %); `balanced | mismatch | incomplete | no_total`, plus suspect rows (one read twice, or a discount read as a charge). The client recomputes it when the total is edited.
- Files: `routes/receiptScanner.ts` (mounted in `app.ts`: one import, one line), `services/receiptScanner/{schema,read,reconcile,pantryMatch,commit,units}.ts`. `services/ai/receipt.ts` now exports `DEFAULT_SHELF_LIFE` / `DEFAULT_LOCATION`. New dependency: `zod` ^4.6.7 (server workspace; lockfile updated, Docker `npm ci` picks it up).

### Client
- `components/receiptScanner/CirceReceiptScanner.tsx` (buttons, inputs, sheet), `StagedItemRow.tsx`, `stagingModel.ts` (staged rows, commit body, conflicts, client reconciliation), `compressReceiptImage.ts`, `receiptScanner.css`. Wiring: `pages/Pantry.tsx` (import + one line). `lib/api.ts`: `ApiError` now carries the response `body` (for the 409 conflicts).
- i18n: new `receiptScanner` namespace in the 8 complete languages (ja falls back to English); errors and the retry button reuse `receipts`.
- Demo: `demo/receiptScanner.ts` (a Woolworths receipt matched against the demo pantry, 2.2 s "reading", commit updates the store), hooked into `demo/mockApi.ts`.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite).
- `server/test/receiptScanner.test.ts` (45 tests, no database, passes locally): the responseSchema (every field, OpenAPI types, nullable fields, the pantry categories, same keys as the Zod reader, not repeated in the prompt), the Gemini client request (responseMimeType + responseSchema, photo first, key in the header only, refused key, empty answer, the old flow still sends responseJsonSchema), well-formed / partial / malformed answers, truncated JSON repair, reconciliation, fuzzy pantry matching and unit conversion, commit validation, and the commit run through the real `withTransaction` over a fake PostgreSQL client (BEGIN … COMMIT; ROLLBACK with nothing announced on a conflict or a failing insert). With the other database-free suites: 90 tests pass.
- `server/test/receiptScannerApi.test.ts` (parse and commit against PostgreSQL, Gemini stubbed: matches, nothing written on parse, commit of everything, 409 rollback, 400 with field paths, another family's rows untouched) is written for CI and was **not run locally** (no PostgreSQL on Dave's PC).
- Demo build screenshotted with Playwright (Edge channel) at iPhone 15 width (393×852) and 1280×860: reading state, staging rows (low-confidence row, add-to-existing with conversion preview, unit mismatch), bottom sections, commit toast; desktop dark, light, and `?transparency=reduced` (sheet `backdrop-filter: none`, no glows on the frame or flagged rows). No page errors.
- Not yet run against the real Gemini API. Google's docs now mark `responseSchema` (and `responseJsonSchema`) as deprecated in favour of `generationConfig.responseFormat`; both are still listed, but neither was tried live. Moving over is more than one line: `responseFormat` takes standard JSON Schema, so `RECEIPT_RESPONSE_SCHEMA` (uppercase types, `nullable`) needs converting as well as the call in `geminiGenerateText`.

### Mobile test checklist (Pixel 8 Pro / iPhone 15 over Tailscale HTTPS)
1. Deploy (the server image installs `zod`); keep `GEMINI_API_KEY` in the iMac `.env`.
2. Pantry: put "Milk" (no date) and "Rice" in the pantry, "Bananas" on the shopping list.
3. **Scan receipt**: the rear camera opens. Photograph a long Woolworths/Coles receipt. The photo shows in the gold frame while Circe reads.
4. Review: store, DD/MM date, total; the banner says the rows add up (or how far apart and which rows to check); weighed produce in kg; Milk offers "Add to Milk"; the bag fee and any "Price reduced" sit under Not for the pantry; Bananas ticked under Shopping list.
5. Change one quantity to 0: the footer says a row needs a quantity and Confirm is disabled. Fix it, Confirm & Commit: toast summary; Milk's quantity went up; new rows have their dates; Budget shows one expense on the receipt day.
6. Conflict: scan again, then delete the matched pantry item on another device before confirming: "Nothing was saved", the row becomes a new item; confirm again.
7. Upload a PDF e-receipt and an iPhone HEIC photo. Child account: Budget shows "Only parents can add expenses".
8. Settings > Household units > United States: quantities show "About 1.9 lb" hints.

### Follow-ups
- Delete the superseded `components/pantry/ReceiptScanner.tsx`, `routes/pantryReceipts.ts` and `test/pantryReceipts.test.ts` (keep `receiptFile.ts` only if still used) once the phones have the new bundle.
- OpenAPI (`lib/openapi.ts`, `API.md`) does not list the scanner endpoints.
- `pantry_items` has no category column: the staged category goes to the purchase history only.

## Previous Session (2026-12-01, branch `feat/circe-spells-beach-rules`, merged): Circe Spells (weather & pantry rules) + Next Good Beach Day
Built in its own worktree (`.worktrees/circe-spells-beach-rules`). Extends the existing Pantry, Tasks, Kiosk, household preferences, flight-tracker home and Gemini client; nothing upstream (`core/`) touched.

### What it does
- **Spells page** (`/spells`, sidebar/More grid "Spells", emblem `spellbook`; tabs **Spells** and **Beach Day**, `?tab=beach` deep link). Header shows the forecast location (the flight tracker's home).
  - **Starter spells**, one tap each: Next Good Beach Day, Rain & Laundry Alert, Hot Day Reminder, Use-It-Up Pantry Nudge. Name, to-do title written in the reader's language when added.
  - **Rule cards**: on/off switch, what the rule sees right now ("65% chance of rain today · 4.2 mm"), status badge (Would cast now / Watching / Resting until … / Forecast unavailable), sliders in household units (°C/°F, km/h/kt/mph; stored as °C and km/h), preferred days for the beach, action (Kiosk banner / Banner + to-do / To-do only), to-do title, cooldown (none, 6 h … 7 days), last cast and the author's initial (D / M), **Test Rule Now**, delete. Saves by itself (sliders after 0.6 s); read-only for children.
  - Triggers also available through the API (no starter): **cold snap** (forecast min ≤ threshold) and **high wind** (max wind ≥ threshold).
- **Beach Day panel**: the next good beach day (Cinzel date, "In 3 days", temperature, rain chance, wind arrow + direction, UV), the water badge for that day (**48-hour post-rain caution** when the two days before had more than the threshold, default 2 mm, else **Dry spell: check EPA before swimming**, with the mm), the week at a glance (good days lit gold), the criteria line with "Tune the criteria" (jumps to the beach rule card) or "Cast the beach day spell" when there is none (default criteria meanwhile).
  - **Favourite beaches ranked for that day**: sheltered from the day's wind first (offshore = sheltered, onshore = exposed, under 12 km/h = light wind), then the quietest. Each card: rank, name, region, author initial, Faces X, shelter badge, **Expected crowd** (Quiet / Moderate / Busy / Packed), the quiet window ("Quietest before 10 AM or after 4 PM", any time when quiet), vibe notes, **EPA Beach Report** (the beach's own EPA page when its link is on epa.vic.gov.au, else `https://www.epa.vic.gov.au/check-air-and-water-quality?tab=map`), **Check live on Google Maps** (`https://www.google.com/maps/search/?api=1&query=<name region>`), an extra button for any other https link, and the EPA site name. Post-rain caution is repeated on each card; the dry-spell note only at the top. Add/edit in a sheet (compass-rose picker for the facing direction, tier, vibe, EPA site, link).
  - **Suggest Similar Beaches**: 3 suggestions with shelter, tier, reason and vibe, each with **Save to Favourites**. Gemini when a key exists; otherwise (or when Gemini fails) Circe's own list of 15 well-known Victorian beaches, ranked by shelter and shared vibe words, with a note saying so.
- **Kiosk spell banner** (`components/spells/SpellBanner.tsx`, top of the Kiosk grid): one slim hearth-gold glass card per cast spell (at most 2, "+n more"), rule name in Cinzel, one line of facts, × dismisses for the whole family. Nothing shows when nothing is cast. Hidden during night quiet hours (a test banner still shows). Kiosk card **Spell banners** in Settings > Kiosk display (on by default). `?transparency=reduced`: solid, `backdrop-filter: none` (checked).

### Server
- `server/src/lib/spells.ts`: config parsing/validation per trigger, pure `evaluateSpell` and `planCast` (once per occurrence, cooldown, link an open to-do instead of adding one), `castExpiry` (end of the day it is about at home, a day for the pantry, at least an hour), DB casting in a transaction (`INSERT … ON CONFLICT (rule_id, occurrence_key) WHERE is_test = false DO NOTHING` is the claim), stale banners taken down when the forecast changes, test casts, active banners, dismiss, Beach Day overview, scheduler (`*/30 * * * *`, first pass a minute after start; prune casts older than 60 days at 03:41). Started in `index.ts`.
- `server/src/lib/weather.ts`: Open-Meteo daily forecast (max/min, rain sum and max chance, wind max/gust/dominant direction, UV, sunshine), `past_days=2`, `timezone=auto`; cached 30 min per home (5 min rest after a failure); today is the home's date. CSP unchanged (server-side fetch).
- `server/src/lib/beachDay.ts`: wind shelter, crowd estimate + quiet window, 48-hour rain, day assessment with reasons (too cool / too hot / rain / wind / day), links, ranking.
- `server/src/services/ai/beaches.ts`: Gemini prompt + strict schema, validation (real compass points and tiers only, no beach already saved, at most 3), built-in fallback list. `resolveGeminiAi` factored out of `receipt.ts`.
- Routes (`server/src/routes/spells.ts`, mounted at `/api/spells`): `GET/POST /rules`, `PUT/DELETE /rules/:id`, `POST /rules/:id/test` (parents for writes and tests); `GET /banners`, `POST /banners/:id/dismiss` (any member); `GET /forecast`, `GET /beach-day`; `GET/POST /beaches`, `PUT/DELETE /beaches/:id` (any member); `POST /beaches/suggest` `{ language }` (outbound rate limit). Errors name the field (`invalid_thresholdPct`, `invalid_temperature_range`, `invalid_customLink`…). WebSocket entity `spells` (not sent to webhooks); casting a to-do also broadcasts `tasks`.
- To-dos are plain household tasks (`tasks`, due the day the spell is about), titled with the family's text (pantry: "Use it up: Milk, Spinach, Eggs +2"), description "<rule name> (Circe Spells)".

### Database (`circe/0004-spells-and-beaches` in `server/src/migrations/circe.ts`)
- `spell_rules`: `user_id` (family), `enabled`, `name`, `trigger_type` (rain/heat/cold/wind/pantry_expiring/beach_day), `config` JSONB (°C, km/h, %, days ahead, beach criteria, `taskTitle`), `action_type` (banner/task/banner_and_task), `cooldown_hours` (0–720), `last_triggered_at`, `created_by`.
- `spell_casts`: one row per cast: `rule_id`, `rule_name`, `trigger_type`, `occurrence_key` (unique per rule for real casts), `day`, `details` JSONB (metric facts the client words), `show_banner`, `is_test`, `task_id`, `cast_at`, `expires_at`, `dismissed_at`, `dismissed_by`.
- `favourite_beaches`: `name`, `region`, `facing_direction` (N…NW, where the beach looks out to sea), `vibe_notes`, `popularity_tier` (hidden_gem/local_favourite/popular_hub), `epa_site_slug`, `custom_link` (https only), `created_by`.
- All three in `FAMILY_TABLES`; `created_by` / `dismissed_by` in `ACCOUNT_REFERENCES` (ownership transfer).
- Household preferences: new Kiosk card `spells` (shared type, server list, client defaults, Settings switch).

### Config
- `GEMINI_BEACH_MODEL` (optional; empty = `GEMINI_RECEIPT_MODEL`, then `gemini-3.5-flash-lite`) added to `docker-compose.yml` and `.env.example`; same `GEMINI_API_KEY`.

### Verification
- `npm run build` passes (shared, server, i18n check, client `tsc`, Vite). New namespace `spells` in all 8 complete languages; `nav.items.spells` in all nine.
- `cd server; npx vitest run test/spells.test.ts` passes: 28 tests (rule evaluation for every trigger, cooldown and once-per-occurrence casting, open to-do linking, banner expiry at home, to-do titles, config and beach validation, wind-shelter ranking, crowd levels and quiet windows, the 48-hour rain sum, Open-Meteo parsing, Gemini answer validation and the built-in fallback). With the other database-free suites: 73 tests. The casting SQL (claim, retraction, scheduler) is **not** run locally (no PostgreSQL on Dave's PC).
- Demo build (`VITE_DEMO=true`, `client/src/demo/spells.ts`: four spells, a week with a good Friday, four beaches, a beach banner) screenshotted with Playwright (Edge): Spells tab, Beach Day (dark, light, phone 390 px), suggestions, the beach sheet, Kiosk dark with the beach banner, Kiosk after Test Rule Now (TEST chip), Kiosk light + `?transparency=reduced`. No page errors.
- Not yet run against the live Open-Meteo or Gemini APIs.

### Testing checklist (iMac deploy, then phones and the Tab A)
1. Deploy the branch; the server applies `circe/0004-spells-and-beaches` and logs `spells.scheduler_started`.
2. Open **Spells** on a phone: the header reads "Forecast for home · -37.97, 145.18" (or the home set on the Flights page). Tap the four starter spells; each card shows what it sees right now.
3. Rain & Laundry Alert: drag the chance down to 10% so it matches, choose Banner + to-do; within a second the Kiosk shows the banner and Tasks has "Bring the washing in before the rain" due that day. Drag it again (no second to-do: the same day is cast once, and the rule rests 12 h).
4. **Test Rule Now** on Hot Day Reminder: the Kiosk shows a TEST banner for 10 minutes (it says "not cast now" when it would not cast); no to-do is added.
5. Dismiss a banner on the Kiosk with ×: it disappears on every screen.
6. Settings > Kiosk display: switch off **Spell banners**; the banner goes. Set quiet hours to cover now: real banners hide, a test banner still shows.
7. **Beach Day** tab: add Mordialloc (SW), Half Moon Bay (W), Mills Beach (NW), Portarlington (N); on a day with an easterly the west-facing beaches rank first as Sheltered (offshore). Check the EPA and Google Maps buttons open the right pages on the iPhone and the Pixel.
8. After a wet day, the badge reads **48-hour post-rain caution** on the panel and on each beach.
9. **Suggest Similar Beaches** with `GEMINI_API_KEY` set: three Victorian beaches not already saved, Save to Favourites adds one. Without a key: Circe's own list and a note saying how to add a key.
10. Galaxy Tab A with `?transparency=reduced`: banner solid, legible from across the room, no animation jank.
11. Child account: Spells read-only (no starters, sliders disabled, no Test button); beaches still editable.

### Follow-ups
- The spells, casts and beaches are not in the family export/import (`dataTransfer.ts`) nor in the OpenAPI document.
- Weather location = flight tracker home. (Beaches have their own since 2026-12-03, `feat/circe-beach-live-conditions`.)
- Victorian public holidays are not counted in the crowd estimate (weekends and the summer school holidays are).
- Push notifications for a cast spell (the reminder scheduler's `sendPushToUser`) would be a small addition.

## Previous Session (2026-12-01, branch `feat/pantry-receipt-ocr-restock`, merged): Receipt OCR and Smart Restock
Extends the existing Pantry, Shopping, Budget and AI modules (no duplicate pages or tables).

### What it does
- **Scan receipt** (Pantry page header, gold glowing button, plus **Upload receipt** for the photo library or a PDF): the phone camera opens straight away (`accept="image/*" capture="environment"`). Large JPEG/PNG/WebP photos are redrawn client-side to at most 8 MP / 4096 px long edge (`client/src/components/pantry/receiptFile.ts`); PDF and HEIC go as they are. Gemini reads the receipt, then a **review sheet** (one glass sheet, plain rows inside, no glass on glass) shows store, date, total, a Budget toggle with the family's budget category, the matching shopping-list items to tick off, and every line with include checkbox, clean name, quantity, fridge/freezer/cupboard toggle and estimated use-by date. **Apply receipt** does it all in one transaction.
- **Smart Restock** card on the Pantry page: "Usually bought every 6 days · due in 1 day" with **Add to Shopping**, **Snooze 7 days** and a dismiss (until it is bought again). Empty state explains the learning until a product has two purchases.
- **Kiosk "Restock due" strip** (top of the Kiosk grid, `components/pantry/RestockDueStrip.tsx`): only rendered when something is due within 3 days or overdue; glass card, so `?transparency=reduced` makes it solid (checked: `backdrop-filter: none`). It is a Kiosk card of the household preferences (`KioskCard` `restock`, on by default, listed in Settings > Kiosk as "Restock due" while the Pantry module is on). Kiosk.tsx only gained one import and one line.
- **Money** in the review sheet (line prices, the total field's symbol, the budget amount and the toast) goes through the household formatter (`formatMoney` + `useUnits()` from `lib/units.ts`), so it follows Settings > Household units like the Budget page.

### Merges (2026-12-01, at Dave's request)
- `origin/main` (flight tracker PR #2) merged in: `circe.ts` now holds `circe/0001-flight-tracker` and this branch's migration; docs conflicts kept both sides.
- The household currency/units formatter and the latest Kiosk settings were **not on `main` yet**: they live on `feat/kiosk-flight-settings-units` (commit `cdae5ae`), so that branch is merged in too. Merging this branch into `main` therefore also brings that one; merging it first is simplest.

### Server
- `POST /api/pantry/receipts/scan` (auth, outbound rate limit): multipart, field `receipt` (JPEG, PNG, WebP, HEIC/HEIF or PDF, max 15 MB, type checked from the file's bytes). Parsed with Node's own `FormData` after the auth check, no new dependency, nothing stored. Returns `ReceiptScanResult` (store, purchaseDate, total, lines, fuzzy `shoppingMatches`, `suggestedBudgetCategory`, model). Errors: `RECEIPT_AI_NOT_CONFIGURED` (400), `unsupported_file` (415), `receipt_too_large` (413), Gemini `AI_*` codes (502).
- `POST /api/pantry/receipts/apply` (auth): JSON `ReceiptApplyRequest`; in one transaction (a) inserts pantry rows, topping up a same-name/same-place product that has no date or had run out, otherwise a new row with its own date, (b) ticks the chosen unchecked shopping items (this family's only), (c) optionally one `budget_entries` expense for the total (parents only, 403 otherwise), (d) records every purchased line in the history. Household lines not put in the pantry are sent as `otherPurchases` and still learnt.
- `GET /api/pantry/restock-suggestions` → `RestockOverview`; `POST /api/pantry/restock-suggestions/add-to-shopping | snooze | dismiss` with `{ key }` (snooze takes optional `days`, 1 to 60, default 7).
- Gemini: the existing REST client (`services/ai/gemini.ts`) gained `geminiCompleteWithFiles` (inline base64 parts); the official SDK was not needed. Receipt prompt, strict JSON schema, validation and AU defaults: `services/ai/receipt.ts`. Model `GEMINI_RECEIPT_MODEL` (default `gemini-3.5-flash-lite`), key `GEMINI_API_KEY`, else the family's saved Gemini key (Settings > AI assistant, provider Gemini, enabled). The key never reaches the client.
- History is also recorded when a product is added to the pantry, when a pantry quantity goes up (restock) or to 0 (`consumed`), and when a shopping item is ticked off (unticking, e.g. the Kiosk's Undo, takes that purchase back). Repeats of the same product within 12 h from these sources count once.
- Cadence (`server/src/lib/restock.ts`, no AI): purchases less than 2 days apart are one shop; from 2 separate purchases, mean of the last 6 gaps = `avgIntervalDays`, next due = last + mean. Suggested when due within 3 days or overdue, not on the active shopping list (fuzzy match), not snoozed, not dismissed since the last purchase, and not stale (overdue by more than twice the interval and 14 days). Name matching (`lib/itemNames.ts`): normalised names (no store brands, sizes, plurals), head-noun aware ("milk" matches "full cream milk", not "milk chocolate"); a new name close to a known product joins its history.

### Database
- `server/src/migrations/circe.ts` (`circe/` namespace, after the flight tracker's `circe/0001`): `circe/0003-pantry-purchase-history` creates `pantry_purchase_history` (family `user_id`, `normalized_name`, `display_name`, `category`, `location`, `quantity`, `unit`, `unit_price`, `store`, `event` purchased/consumed, `source` receipt/pantry/shopping, `occurred_at`, `snoozed_until`, `dismissed_at`, `recorded_by` for D/M attribution). Registered in `lib/familyData.ts` (ownership transfer).
- **Merge note:** `circe/0002-household-preferences` belongs to `feat/kiosk-flight-settings-units` (merged into this branch, see below); 0003 was left after it on purpose. Ids are what count, so the order the branches reach `main` does not matter.

### Config
- `docker-compose.yml` passes `GEMINI_API_KEY` and `GEMINI_RECEIPT_MODEL` to the server; `.env.example` documents them (empty placeholders only). On the iMac: add `GEMINI_API_KEY=...` to `.env`, then rebuild/restart `openfamily-server`.

### Verification
- `npm run build` passes after both merges (shared, server, client tsc + i18n check + Vite). New strings in `receipts.json` and `restock.json` for all 8 complete languages (ja falls back to English).
- `server/test/restockLearning.test.ts` (22 tests: names, matching, cadence, receipt validation, file sniffing) passes locally, together with the merged branches' database-free suites (`householdPreferences`, `flightTracker`, `homeAssistantFlights`): 45 tests. `server/test/pantryReceipts.test.ts` (scan/apply/restock against PostgreSQL, Gemini stubbed) is written for CI but was **not run locally**: no PostgreSQL on Dave's PC.
- Demo build (`VITE_DEMO=true`, sample receipt and suggestions in `demo/mockApi.ts`) screenshotted with Playwright (Edge channel; the bundled Chromium is not installed on Dave's PC): Pantry desktop dark/light, phone, review sheet (phone and desktop, prices as `$3.10` from the household formatter), apply toast, Kiosk normal and `?transparency=reduced` with the flyover aircraft over it. No page errors.
- Not yet run against the real Gemini API: `gemini-3.5-flash-lite` is the requested default; if Google answers "model not found", set `GEMINI_RECEIPT_MODEL` to an available Flash-Lite model.

### Mobile test checklist (Pixel 8 Pro / iPhone 15 over Tailscale HTTPS)
1. Set `GEMINI_API_KEY` in the iMac `.env`, rebuild the server container, open Pantry.
2. Add "Milk" and "Bananas" to the shopping list first.
3. Tap **Scan receipt**: the rear camera opens directly. Photograph a long Woolworths or Coles receipt flat, in good light.
4. The reading state shows, then the review sheet: store, date (DD/MM read correctly), total in AUD, lines with clean names, kg for weighed produce, fridge/freezer/cupboard guesses, use-by dates.
5. Milk and Bananas appear under Shopping list, ticked. Household items (detergent) are unticked under the pantry list.
6. Budget toggle on, category Groceries (Alimentation); edit the total if needed. Apply.
7. Toast summarises; pantry shows the new rows; shopping items are ticked; Budget shows one expense dated the receipt day.
8. **Upload receipt** with a PDF e-receipt (Everyday Rewards / Flybuys email) and with an iPhone HEIC photo.
9. Smart Restock: after a product has two purchases a few days apart, the card shows its rhythm; try Add to Shopping (it leaves the card and joins the list), Snooze 7 days and dismiss.
10. Kiosk on the Galaxy Tab A with `?transparency=reduced`: the Restock due strip appears only when something is due, solid, legible from across the room; Undo on a ticked shopping item takes the purchase back.
11. Child account: the Budget toggle is replaced by "Only parents can add expenses".

### Follow-ups
- Export/import (`routes/dataTransfer.ts`) does not include `pantry_purchase_history` yet.
- Show `recorded_by` (D / M) on purchase history once a history view exists.
- OpenAPI (`lib/openapi.ts`, `API.md`) does not list the new endpoints yet.

## Last Session (2026-12-01, branch `feat/kiosk-flight-settings-units`, from `origin/main` 6ac8c10 which already holds the flyover PR #2): Kiosk flyover settings, clear glass flight card, household units, Kiosk cards and quiet hours
Pushed, no PR. Built in its own worktree (`.worktrees/kiosk-flight-settings-units`) because the pantry/receipt thread uses another. `npm run build` passes (shared, server, i18n check, client `tsc`, Vite). `cd server; npx vitest run test/flightTracker.test.ts test/homeAssistantFlights.test.ts test/householdPreferences.test.ts` passes (23 tests, no database). Checked in the demo build at 1280×800 in the in-app browser: Settings cards and both previews, Kiosk with a test flyover (compact bar, large card, Local / private badge on the Cessna), hidden cards reflowing, quiet hours dimming, light + `?transparency=reduced` (solid card, `backdrop-filter: none`, no SVG filter).

### Settings schema
- **Flight overlay** (`FlightTrackerSettings.overlay`, `shared/src/flights.ts`), stored in the existing `users.flight_tracker` JSON, so it reaches the Kiosk inside every `/api/flights` answer and over the `flights` WebSocket event. `PUT /api/flights/settings { overlay: {...} }` merges; errors `invalid_aircraft_scale`, `invalid_aircraft_opacity`, `invalid_min_altitude`, `invalid_show_callsign`, `invalid_card_size`, `invalid_card_display`, `invalid_card_duration`. Fields and defaults: `aircraftScale` 1 (0.5–4, step 0.1; 1 = Dave's 3× size), `aircraftOpacity` 1 (0.2–1, also scales the glow), `minAltitudeFt` 500 (0–10,000), `showCallsign` true, `cardSize` `compact` | `medium` | `large`, `cardDisplay` `peek` (5 s) | `timed` (`cardDurationSec` 3–60, default 10, draining hairline) | `overhead` (while in the alert zone) | `dismiss` | `tap` (no automatic card). Client mirror: `client/src/lib/flightOverlay.ts`.
- **Household preferences** (`shared/src/household.ts`): new column `users.household_prefs` (TEXT JSON on the owner's row) by migration **`circe/0002-household-preferences`**; follows an ownership transfer (`FAMILY_USER_COLUMNS`). `GET /api/household/preferences` (any member), `PUT` (parents, partial merge, strict validation naming the field, e.g. `invalid_currency`), WebSocket entity `household` (not sent to webhooks). The PUT also writes `users.currency` on the owner's row so pocket money and the export stay in step. Server logic: `server/src/lib/householdPreferences.ts`, route `server/src/routes/household.ts`.
  - `units`: `currency` AUD/USD/EUR/GBP/NZD/CAD/JPY, `currencyDisplay` `narrowSymbol` | `symbol`, `temperature` celsius/fahrenheit, `altitude` ft/m/both, `speed` kmh/kt/mph/both, `distance` km/mi/nm, `clock` 12h/24h, `dateOrder` DMY/MDY/YMD, `kitchen` metric/imperial. Defaults = the Australia preset (AUD `$`, °C, ft, km/h, km, 12 h, DD/MM/YYYY, metric).
  - `kiosk.cards`: schedule, meals, whereabouts, tasks, shopping, notes (all on). `kiosk.quietHours`: `enabled` false, `start` 23:00, `end` 06:30 (an end before the start runs past midnight), `dimLevel` 0.6 (0–0.9), `pauseFlyover` true.

### Units formatter (`client/src/lib/units.ts`)
- Regional presets `REGION_PRESETS` (AU, US, GB, EU; `matchingRegion` tells which one the units still match, else "Custom"), `formatMoney` / `currencySymbol` (Intl.NumberFormat, falls back to `symbol` where `narrowSymbol` is missing), `toTemperature` / `formatTemperature`, `formatAltitude`, `formatSpeed`, `formatDistance`, `formatNumericDate`, `kitchenQuantity` / `formatKitchenQuantity` (g/kg/ml/cl/dl/L ↔ oz/lb/fl oz; cups, cans and cloves are left alone) and `convertIngredientLine` (the leading "200 g" of a recipe line).
- `HouseholdPreferencesProvider` (`contexts/HouseholdPreferencesContext.tsx`, inside `WebSocketProvider` in `main.tsx`) loads the preferences, caches them in `localStorage` `circe_household_prefs` (the Kiosk wakes in the right units), and calls `setActiveUnits` during render, which also feeds `applyClockAndDate` in `i18n/format.ts`: **`formatTime`, `formatDateTime`, the new `formatHour` and `datePattern` follow the household clock and date order everywhere** (Chinese/Japanese keep their year-first patterns). `formatCurrency` (`lib/utils.ts`) now defaults to the household currency and symbol style. Hooks: `useHouseholdPreferences()`, `useUnits()`.
- Applied: Budget, Kakeibo, Calendar budget field, Dashboard spend, Shopping prices and quantities, Rewards, Pantry quantities, Recipe ingredient lines, Kiosk weather (°C/°F, forecast hours) and shopping quantities, Flights page (altitudes, distances, radius pickers and hints), flight card. The old per-member currency card in Settings is gone (`PUT /api/auth/currency` still exists, unused by the UI) and the Kiosk's per-device °C/°F toggle moved to the household setting (an old `temperatureUnit` in `openfamily.kioskSettings` is ignored).

### Flight card: clear refractive Liquid Glass (`FlightCard.tsx`, `.flight-glass` in `liquid-glass.css`)
- The alert-zone banner is gone: one card does both jobs. It opens by itself when an aircraft enters the alert zone (one aircraft at a time; each announced once per pass) unless the mode is `tap`, and a tap on an aircraft or tag opens it in any mode, with the same timing. `FlightOverlay.tsx` holds the logic; the veil still glows while anything is in the zone.
- Sizes: **compact** (default, a one-line glass capsule: aircraft, airline, flight number, route or badge, altitude, speed, ×), **medium** (30 rem card, route codes + destination, three figures), **large** (the full `FlightDetails`). A flight with no route shows a small muted **Local / private flight** badge (`LocalFlightBadge`, key `flights:localFlight`) instead of a "Route unknown" headline; the title falls back to callsign, registration, then type.
- Material: 22 % midnight tint (white frost in light mode), 1 px specular bevel on the top and left edges, hearth-gold rim and outer glow, soft drop shadow, text shadow for legibility over anything. `backdrop-filter: blur(2px) saturate(140%)` everywhere; **Chromium only** (`@supports (backdrop-filter: url(#…)) and (not (font: -apple-system-body)) and (not (-moz-appearance: none))`) adds `url(#circe-glass-refraction)`: an inline `aria-hidden` SVG (`GlassRefractionFilter`) with smoothed `feTurbulence` into `feDisplacementMap` scale 7, so the schedule beneath bends slightly. Opacity and transform animate on the card element itself (no wrapper: an ancestor with opacity would cut its backdrop off). Reduced transparency: 88–92 % tint, no backdrop-filter, no SVG filter rendered.
- **Gotcha:** Tailwind v3 hoists `@layer components` rules to the `@tailwind components` position, i.e. after unlayered rules in `liquid-glass.css`. An override written outside the layer at the same specificity loses; the glass overrides therefore use `:root .flight-glass` / `html:root .flight-glass`.

### Kiosk
- Hidden cards collapse; the side column becomes a full-width grid (2 or 3 columns) when the schedule is off, the schedule takes the full width when every side card is off, and a message says so when everything is off. Pinned notes follow the `notes` switch and the Notes module.
- Quiet hours (`lib/quietHours.ts`, checked with the 15 s clock): a fixed `.kiosk-quiet-dim` layer (z 62, above the screensaver, below the flyover; opacity only) fades in to the chosen level, lifted while the display settings sheet is open; with `pauseFlyover` there is no veil and no automatic card, and the aircraft dim with the screen.

### Settings (`pages/Settings.tsx`)
- **Household units and currency** (`components/app/HouseholdUnitsCard.tsx`): presets, every unit on its own, a "Reads as" sample line. **Kiosk display** (`KioskPreferencesCard.tsx`): card switches, quiet hours (switch, start/end time, dim slider, pause flyover). **Kiosk flyover** (`components/flights/FlightOverlaySettingsCard.tsx`): size, glow, altitude floor (shown in the household's altitude unit), tag switch, card size, display mode and duration, with two live previews (`FlyoverPreview.tsx`: a 1280×800 dark Celestial miniature of the Kiosk scaled to the box, real outlines and the real card). Shared controls in `components/app/SettingsControls.tsx`. All save by themselves (sliders after 0.5 s); read-only for children. New i18n namespace `household` in the 8 complete languages; `flights.json` distance strings now take formatted values (`{{radius}}` includes its unit).

### Testing checklist
1. Deploy; the server applies `circe/0002-household-preferences` on start. Settings shows the three new cards (Kiosk cards only with the Kiosk module on).
2. Settings > Household units: tap United States, then Australia; Budget, Shopping and Dashboard amounts switch currency, the Kiosk clock and Calendar times switch 12/24 h, a recipe with "200 g" reads "7.05 oz" in imperial.
3. Settings > Kiosk flyover: drag the size slider; both previews follow. Pick Large + Custom duration 20 s, start a test flyover on the Flights page, and watch the Galaxy Tab A (`/kiosk?transparency=reduced`) and a desktop Chrome Kiosk: the card opens by itself, the hairline drains, the card fades after 20 s. Tap the Cessna preset for the Local / private badge.
4. Turn off Today's meals and Who's where: the Kiosk reflows with no gap within a second (WebSocket).
5. Set quiet hours to cover now: the Kiosk dims, a test flyover draws dimmed aircraft with no veil or card; open the display settings and the dim lifts.
6. Tab A frame rate with the card open (no SVG filter there by design); iPhone Safari keeps the plain blur.

### Follow-ups
- Household preferences and flight settings are not in the family export/import (`dataTransfer.ts`), nor in the OpenAPI document.
- `/display` pages (server-rendered display links) still format with the server's defaults, not the household's units.
- The kitchen conversion is display-only; editing a quantity still edits the stored unit.

## Previous Session (2026-12-01, branch `claude/project-thread-wo4zl7`, built on `feat/overhead-flight-tracker`, merged as PR #2): Flightradar24 via Home Assistant + flyover overlay
Dave asked for a full-screen overhead aircraft overlay fed by Home Assistant's Flightradar24 integration (`AlexandrErohin/home-assistant-flightradar24`). It is built on top of the adsb.fi tracker below rather than beside it. Pushed, no PR. `npm run build` passes; `cd server; npx vitest run test/flightTracker.test.ts test/homeAssistantFlights.test.ts` passes (17 tests, no database). Dave's message was cut off at "Tapping an aircraft opens a dismiss…", so the card holds the listed fields; ask him whether anything else was meant.

### Server
- **Source order:** when the family has connected Home Assistant on the Integrations page (existing `integrations` row, `type = 'homeassistant'`, base URL + encrypted long-lived token), `GET /api/flights` reads `GET <ha>/api/states/sensor.flightradar24_current_in_area` first and takes its `flights` attribute (`server/src/lib/homeAssistantFlights.ts` parses it: latitude, longitude, heading, altitude ft, ground_speed kn, on_ground, vertical_speed, flight_number, callsign, aircraft_model, aircraft_code, registration, ICAO 24-bit, airline_short/airline, airport_origin_*/airport_destination_*). Those aircraft need no hexdb.io lookup. Positions are dated from the state's `last_updated`.
- **Fallback:** a missing sensor (404) or refused token (401/403) rests Home Assistant for 5 minutes; an unreachable HA, a bad payload or a sensor whose last update is over 150 s old while it lists aircraft rests it 30 s; meanwhile the adsb.fi → adsb.one → adsb.lol chain answers. `source` in the snapshot is `Flightradar24 (Home Assistant)` while HA answers. Logs: `flights.home_assistant_failed` / `flights.home_assistant_recovered` (the token is never logged). The HA base URL passes `assertSafeIntegrationUrl` on every read, and the request refuses redirects.
- The HA integration's own radius and point decide what Flightradar24 lists; Circe still measures distance from its own home coordinates. If HA's radius is under 8 km, the overlay shows only what HA reports.
- Shared types: `FlightAircraft.flightNumber` (Flightradar24 and the test presets; null from ADS-B), `AircraftCategory` gains `unknown` (no type code and no emitter category, or A0), `FlightTrackerSettings.overlayRadiusKm` (default 8, 1–25 km; `PUT /api/flights/settings` accepts it, error `invalid_overlay_radius`). Stored in the same `users.flight_tracker` JSON, so no migration.

### Client: the flyover overlay (Kiosk)
- `FlightOverlay.tsx` now composes three layers: **`FlyoverSky.tsx`** (aircraft), the veil and banner (alert zone, unchanged) and **`FlightCard.tsx`** (tap card). The Kiosk polls `zone=browse` now, so the sky gets everything within 25 km and the veil/banner filter `inAlertZone` themselves.
- **Aircraft:** at most 4, closest first, airborne at or above 500 ft, within `overlayRadiusKm` (8 km), mapped with home at the screen centre, north up, the radius reaching the nearer screen edge (`lib/flyoverMotion.ts`). Each is a **stroke-only outline** (`AircraftOutline.tsx`, `fill="none"`, 2.2 px hearth stroke over a soft dark casing, gold drop-shadow glow in dark mode). At Dave's request (2026-12-01) the outlines are 3× their first size: a jet is `clamp(8.25rem, 18vmin, 12rem)`, a heavy up to 14.25rem (sizes in `FlyoverSky.tsx`); the tap target is the middle 55% of the outline (at least 44 px), so the Kiosk around a big aircraft stays tappable. Outlines:: twin jet, four-engine heavy, light prop, helicopter (rotor turns slowly) and a plain arrowhead for `unknown`. Jets and heavies trail an animated contrail from each engine. Rotated to the live heading (turning the short way round), with a small tag (flight number, else callsign, else registration).
- **Motion:** a `requestAnimationFrame` loop dead-reckons each aircraft from its last report (track + ground speed, `positionAgeSec` on the device clock, up to 90 s) and writes only `transform`/`opacity` on its own elements; React renders only when the set of aircraft changes. A new report never makes an aircraft jump: the gap becomes a correction that decays over about a second (a gap over 2.5 km is a jump on purpose). Fades in/out over 1.2 s, and near the edge of the radius. In reduced transparency mode the loop draws at about 30 fps.
- **Click-through:** `.flyover-sky` is `pointer-events: none`; only `.flyover-hit` (the outline, at least 44 px) and `.flyover-tag` take taps. Tapping either opens the **card** (`FlightDetails` card variant: eyebrow Overhead / Passing nearby / Test flight / Out of range now, airline, model · flight number (callsign) · registration, route codes and airport names, altitude, speed, **heading** and distance). It replaces the banner while open, follows the aircraft live, and closes with its × button, Escape, tapping the same aircraft again, or 12 s after the aircraft has gone.
- **Settings:** Flights page "Kiosk sky radius" (3–25 km) plus a hint about the Home Assistant source. i18n keys `flyover.*`, `labels.heading`, `settings.overlayRadius*`, `settings.homeAssistantHint` in the 8 complete languages.
- CSS in `liquid-glass.css` (`.flyover-*`, `.flight-card-wrap`; the old `.flight-sky`/`.flight-glider` rules are gone). Gotcha: the global `svg { max-width: 100% }` squashes an SVG inside a zero-size box, so `.flyover-contrail` and `.flyover-outline` set `max-width: none`; and a gradient stroke does not survive `vector-effect: non-scaling-stroke` in Chromium, so contrail widths are in SVG units.
- Demo mode (`client/src/demo/flights.ts`): the background sky now moves (a Jetstar A320, a Cessna, a police H135 and an unidentified aircraft on looping passes), so every outline can be seen without a backend.
- Checked in the demo build at 1280×800: dark (four aircraft with tags, contrails, banner, tapped card) and light + `?transparency=reduced` (solid card, no glow filters).

### How to switch it on at home
1. In Home Assistant, install the Flightradar24 integration (HACS) and check `sensor.flightradar24_current_in_area` exists; give it a radius of at least 8 km around home.
2. In Circe, **Integrations → Home Assistant**: base URL (for example `http://homeassistant.local:8123`) and a long-lived access token. The shopping-list sync there stays manual; connecting it does not import anything by itself.
3. Open the Kiosk: within 10 s the Flights page status line reads "… · Flightradar24 (Home Assistant)". Without HA, or if the sensor is missing, it says adsb.fi as before.

### Follow-ups
- Not run on the real devices yet (Tab A frame rate with four aircraft, contrails and the veil).
- The overlay is mounted on the Kiosk only; mounting `<FlightOverlay>` in `Layout.tsx` would float it over every page on phones too.
- The entity id is fixed to `sensor.flightradar24_current_in_area` (a second Flightradar24 config entry would be `_2`).

## Previous Session (2026-12-01, branch `feat/overhead-flight-tracker`): Live Overhead Flight Tracker
Pushed, no PR. `npm run build` passes (shared, server, client `tsc`, i18n check, Vite); `cd server; npx vitest run test/flightTracker.test.ts` passes (8 tests, no database needed).

### Server
- `server/src/lib/flightTracker.ts`: provider chain **adsb.fi v3** (`/api/v3/lat/{lat}/lon/{lon}/dist/{nm}`) → **adsb.one v2** (`/v2/point/...`) → **adsb.lol v2** (same format). adsb.one answered 403 from Dave's PC on 2026-11-30, so adsb.lol was added as a third keyless fallback. A 429 rests that provider 15–30 s (or its `Retry-After`, up to 2 min); any other failure rests it 20 s; requests to one provider are at least 1.1 s apart. The km radius becomes nautical miles rounded up, then results are filtered by real distance. Airport vehicles (category C*, type GND/TWR) and positions older than 60 s are dropped.
- **Polling is viewer-driven:** each `GET /api/flights` marks the home's watch as viewed; the watch polls every 10 s and pauses itself 30 s after the last request (`flights.polling_started` / `flights.polling_paused` in the logs). The Kiosk and the Flights page ask every 10 s only while visible, so a closed page or hidden tab stops all upstream traffic. One watch serves every viewer of the same home.
- **hexdb.io v2** lookups (`/aircraft/{hex}`, `/routes/{callsign}`, `/airports/{code}` when a route gives only a code), cached in memory (aircraft 7 days, routes 12 h, airports 30 days, misses shorter, errors 10 min); at most 8 new aircraft per poll, closest first; aircraft in the alert zone get up to 2.5 s so the Kiosk banner is complete. Routes only for airline callsigns (3 letters + digits); private callsigns never show an owner.
- `server/src/lib/flightData.ts`: airline names by ICAO prefix, friendly type names, category (heavy / narrowbody / light / helicopter) from the ADS-B emitter category, then the type code.
- **Endpoints** (`server/src/routes/flights.ts`, normal session or API token, readable by every member like the Kiosk's schedule): `GET /api/flights?zone=alert|browse` (settings, aircraft within 25 km sorted by distance or only the alert zone, `status` ok/stale/unavailable/disabled, `source`, `pollSeconds`, simulation, presets); `GET /api/flights/settings`; `PUT /api/flights/settings` (parents; `{ enabled?, latitude?, longitude?, radiusKm? }`, radius 0.5–20 km); `POST /api/flights/simulate` (`{ preset? }`: `qantas-738` QFA401 MEL→SYD at 4,200 ft, `emirates-a388`, `cessna-172`, `helicopter`); `DELETE /api/flights/simulate`. Settings changes and test flyovers broadcast WebSocket entity `flights` (never sent to webhooks).
- **Settings:** `users.flight_tracker` (TEXT JSON on the family owner's row; follows an ownership transfer via `FAMILY_USER_COLUMNS`). Defaults: enabled, Noble Park `-37.9667, 145.1833`, alert radius 3 km; the browse radius is a fixed 25 km. Added by the first **Circe-namespaced migration**, `circe/0001-flight-tracker` in `server/src/migrations/circe.ts`, run after upstream's `core/` list (see decisions log).
- Contract types: `shared/src/flights.ts`, imported with `import type` only (shared builds as ESM, the server is CommonJS).

### Client
- `client/src/lib/flights.ts`: `useFlights(zone)` (polls every `pollSeconds` while the tab is visible and there is something to follow; refetches on the `flights` WebSocket event), formatting (ft · m, kn · km/h), dead reckoning, session sightings (`sessionStorage` `circe_flight_sightings`).
- **Kiosk overlay** (`components/flights/FlightOverlay.tsx`, mounted at the end of `pages/Kiosk.tsx`, above the screensaver; the gliders described here were replaced by the flyover layer in the session above): `.flight-veil` warm hearth-gold veil; one `.flight-glider` per aircraft in the zone, a filled silhouette by category (`AircraftSilhouette.tsx`) rotated to its track and moved by one linear CSS transform transition toward its dead-reckoned position 14 s ahead (the alert circle fills the screen's shorter side); `.flight-banner` control-tier glass card (`FlightDetails.tsx`: airline in Cinzel, type · callsign · registration, route codes and airport names, altitude, speed, distance and compass point, `+N more overhead`). The closest aircraft leads, others glide at half opacity; everything fades out over 1.6 s. Reduced transparency: solid banner, no backdrop-filter, no glow filters, veil without its inner shadow. `prefers-reduced-motion`: silhouettes step between positions instead of gliding.
- **Flights page** (`pages/Flights.tsx`, route `/flights`, nav entry after Family with Lucide `Plane`; the More grid and page header use the new **`wingedCompass`** emblem drawn in `design/emblemComposed.tsx`): Overhead now, Nearby skies (`SkyRadar.tsx`: astrolabe-style radar on a square-root scale with the gold alert ring, plus a list), Test overhead flyover with a preset picker, Seen overhead this session, Tracker settings (switch, latitude/longitude, "use this device's location", alert radius 1–20 km; read-only for children).
- i18n: new `flights` namespace in en, ca, de, es, fr, pt, ru, zh; `nav.items.flights` in all nine locales. Demo mode: `client/src/demo/flights.ts` (two background aircraft and the same test flyovers).
- Checked in the demo build (`VITE_DEMO=true VITE_DEMO_BASE=/`): Flights page in dark, the emblem enlarged, a Kiosk test flyover in dark (veil, 737 gliding on 52°, banner) and in light + `?transparency=reduced` (solid banner, `backdrop-filter: none`, no glow filter).

### How to test on the iMac
1. Deploy the branch; the server applies `circe/0001-flight-tracker` on start.
2. Open **Flights** (More grid on a phone): the status line reads "Live · updated n s ago · adsb.fi" and lists aircraft within 25 km.
3. With the Kiosk open on the Galaxy Tab A (`/kiosk?transparency=reduced` once), press **Start test flyover**: within a second the Kiosk glows, the 737 glides north-east and the banner shows QANTAS, MEL → SYD, 4,200 ft · 1,280 m, 210 kn · 389 km/h; it fades out after about a minute. The A380, Cessna and helicopter presets show the other silhouettes.
4. The server log shows `flights.polling_paused` about 30 s after both pages are closed.

### Follow-ups
- Not yet run on the real devices (Tab A smoothness, iPhone/Pixel layout of the Flights page).
- `/api/flights` is not in the OpenAPI document (`server/src/lib/openapi.ts`), and flight settings are not part of the family data export.
- ~~The Home Assistant Flightradar24 provider planned in another thread~~ Done in the session above (first source, ahead of the ADS-B chain).

## Last Session, part 2 (2026-11-30, branch `feat/circe-celestial-glass-theme`): magic glow and Roman type
Dave's feedback on part 1: soft golden glow like the icon under each card, card edges slightly lit, text slightly illuminated; a more Roman font, clean with a slight flourish, not the Claude-like one; "magic, glowing, mythical" as the keypoint.
- **Principle recorded** in `SKILL.md` (§0 Core principle, §0.1 Typography), `.agent-memory/decisions.md` and `AGENTS.md` (Branding rules).
- **Hearth illumination on every glass card** (`liquid-glass.css`, tokens `--card-glow`, `--card-glass-rim`, `--card-edge-glow`, `--card-halo`, `--card-under`, `--card-text-glow`): golden light rising inside the card from its lower edge, a golden rim with a lit lower edge, a faint golden halo, a pool of gold light beneath the card, and a faint warm glow on its text (dark mode). Hover brightens halo and under-glow. Section tiles share the lit edge. Control-glass borders (bars, dock, rail, sheets) are a gold hairline now. Nested cards get none of it. Reduced transparency keeps rim + under-glow, drops text glow and halo.
- **Typography:** Cinzel (`@fontsource-variable/cinzel`, Roman inscriptional capitals) is `font-serif`/`font-display`: all h1/h2, card titles, big numbers, Kiosk clock, the "Circe" wordmark (sidebar, Kiosk badge, Login). Alegreya Sans (`@fontsource/alegreya-sans` 400/500/700/800 + italic) is `font-sans` for all text; family notes use its italic. Imported in `client/src/main.tsx`, bundled by Vite (no CDN). Fraunces/Instrument Sans `@font-face` rules removed; their files stay in `client/public/fonts` for `scripts/screenshots.mjs`. Headings get `letter-spacing: 0.02em` and a soft gold glow (`--heading-glow`); `.text-glow-hearth` for display text (Kiosk clock, the highlighted word of the Dashboard title, which no longer slants since Cinzel has no italic).
- **Glow clipping fix:** `.truncate` now clips with `overflow: clip; overflow-clip-margin: 0.6em`, and truncated headings get padding/negative margin, so a glowing title is never cut off in a visible box (Safari lacks `overflow-clip-margin`; the heading padding still covers titles there).
- Kiosk appointment time column widened to `9.5rem` + `nowrap` (Cinzel is wider; "3:00 PM" no longer wraps).
- No stars or sparkles were added: the approved icon deliberately dropped its star, so the "mythical" feel comes from light, the night palette and Roman lettering.
- `npm run build` passes. Checked with Playwright screenshots of the demo build: Dashboard dark/light, Kiosk normal/reduced, More on a phone, Login dark/light.

## Last Session, part 3 (2026-11-30, same branch): magical section emblems
- Dave asked to change the More-page section icons to a new pack "with a touch of magic".
- New `<Emblem />` (`client/src/components/ui/Emblem.tsx`) renders game-icons.net silhouettes (CC BY 3.0, credited in `README.md` Credits) filled with a hearth-gold gradient (`#circe-emblem-gold`, amber `#circe-emblem-amber` in light mode, defined once by `<EmblemDefs />` in `main.tsx`; CSS `.emblem` / `--emblem-fill` falls back to solid gold if the gradient is missing).
- Path data for the 18 emblems in use is vendored in `client/src/design/emblemPaths.ts` (no new dependency); the route-to-emblem map is `client/src/design/sectionEmblems.ts` (listed in SKILL.md §0.2).
- Applied to the More grid tiles, Dashboard home-card chips (tasks, meals, shopping, birthdays, eat-soon) and Kiosk panel headings. At Dave's request the shopping list ("To buy") is an old written scroll (`scroll-quill`) instead of a basket, and "To eat soon" is a feast platter: a chicken leg with a bite-mark hole lying on a plate (`feastPlatter`, drawn for Circe in `client/src/design/emblemComposed.tsx`; Pantry on the More grid stays the amphora). Dock, sidebar, rail and buttons keep Lucide line icons (silhouettes get muddy below ~20px); easy to extend if wanted.

## Last Session, part 1 (2026-11-30, merged to `main` as `e52ea75`)
### Design rules
- `.agents/skills/ui-design-system/SKILL.md` rewritten for the Celestial theme; `.agent-memory/decisions.md` logs it (it supersedes the old "solid content layer" rule); the Liquid Glass line in `AGENTS.md` now matches.

### Palette and themes
- `client/src/design/tokens.css`: `.dark` (default) is midnight `#0B122E` / `#141F4D`, `#F5F7FF` text, hearth gold `#F7B538` primary (hover `#FFD166`, midnight text on it), violet `#8E7CE0` secondary. `:root` alone is the light inverse: lavender `#F3F5FC` / `#E6EAF8`, navy `#0E1638` text, deep indigo `#3B2F94` primary, amber hearth. New tokens `--hearth`, `--hearth-glow`, `--celestial`, `--moon`, `--background-2`; Tailwind `hearth`, `celestial`, `moon`, `circe.*` (midnight, purple, violet, gold, gold-glow, starlight…). `peach` / `plum` are kept as names only (now moon blue / violet). Contrast checked: body text 15:1 (dark) and 15:1 (light) on cards, muted text and accents ≥ 4.5:1 on cards.
- No OpenFamily cream (`#F7F2E9`/`#FAF6F0`) or crimson/coral (`#DC4A60`) left in client theme code. Accent picker default is **Hearth** (`coral` removed; a saved `coral` falls back to hearth; labels in all 9 locales). New people and appointments default to violet `#8E7CE0` (`DEFAULT_FAMILY_COLOR`, `DEFAULT_EVENT_COLOR`); saved colours untouched.
- **Dark by default:** `ThemeContext` stores the choice in `localStorage` `circe_theme` only when someone picks; the old `theme` key is honoured only if it says `light`/`dark` (it held `system` on every device). An inline script in `index.html` applies the theme before first paint; `theme-color` meta and the PWA manifest (`theme_color`/`background_color`) are midnight. `system` now follows OS changes live.

### Liquid Glass (`client/src/design/liquid-glass.css`)
- **Ambient canvas:** `body::before`, fixed, purple/violet/gold radial glows over the midnight (or lavender) gradient. Page roots (`Layout`, `Login`, `Kiosk`, `ResetPassword`, `ServerSetup`, `SsoCallback`, `App` loader) no longer paint `bg-background`.
- **Content tier:** `.glass-card`, `.card-nexus` (the `Card` component), `.surface-panel` and every `.rounded-card.bg-card` element render as tinted glass (gradient, `blur(16px) saturate(160%)`, violet rim, specular top edge). A card nested in any glass loses its blur automatically. `--card` stays a solid colour for the fallback and small inner surfaces.
- **Control tier:** `.glass-bar`, `.glass-tabbar`, `.glass-dock`, `.glass-rail` (new, sidebar + rail), `.glass-button`, `.glass-sheet`, `.glass-badge` (new, glowing brand pill): denser tint, `blur(24px) saturate(180%)`, brighter specular edge, deeper shadow. Moved to glass: sidebar, rail, quick-actions popover, notification dropdown, toasts, ShoppingList sticky total bar, Budget sheets, Integrations connect modal, Kiosk settings sheet (scrims no longer blur). FAB is solid gold with `.glow-hearth`. Active nav icons and section icons use `.icon-glow` (dark only).
- **Reduced transparency** now sets `backdrop-filter: none` (not just blur 0) and opaque alphas for cards and controls; the ambient gradient stays. `?transparency=reduced` verified in the browser: cards, dock and badge solid, no backdrop-filter.
- **Kiosk:** Circe mark + wordmark in a glowing `.glass-badge`, separated from a `.glass-dock` pill holding settings / fullscreen / exit; section icons in hearth gold; panels are glass cards (over the dimmed Immich photo too).
- **Login:** title is now "Circe" (OpenFamily/NexaFlow footer credit kept), glowing mark, glass theme toggle; the language switcher no longer runs under the toggle on phones.
- **More page / Dashboard:** section tiles and card header chips use `.section-tile` (violet-tinted glass, hearth icon) instead of the per-section rainbow tints.

### Assets and splash screens
- `client/assets/`: `icon-only.png` = `Master/Circe_Approved_1024.png`, `icon-foreground.png` / `icon-background.png` = `Android/Adaptive_Source/{Foreground,Background}_1024.png` (byte-for-byte copies). `splash.png` and `splash-dark.png` (2732²) = the Glass Tile master, scaled only, centred on the midnight canvas with soft purple/gold glows. Both splashes are midnight because the app is dark by default.
- Android `drawable*/splash.png` (26 files, same sizes as before) regenerated the same way. Launcher icons (`mipmap-*`, `ic_launcher_*`) and the master pack are untouched (`git status` clean under `packaging/branding/circe-icon-pack-v1.0/`).
- Regenerate with `powershell -ExecutionPolicy Bypass -File packaging/branding/generate-circe-splash.ps1` (Windows, System.Drawing). Still never run `npx capacitor-assets generate` for Android icons.

### Verification
- `npm run build` passes (shared, server, client `tsc`, i18n check, Vite). Checked in a browser with the demo build (`VITE_DEMO=true`): Dashboard dark and light, Kiosk normal and reduced transparency, More grid on a phone width, Login dark.

### Not changed (follow-ups)
- Server-side colours still OpenFamily crimson/cream: email templates (`server/src/lib/mailer.ts`), native return page (`server/src/lib/nativeReturn.ts`), DB/route defaults for appointment/budget/member colours (`#DC4A60`, `#FF4466`).
- Scattered Tailwind palette utilities used for meaning (red delete icons, notes colours, Family emergency box, MealPlanning gradients) were left as they are.
- `index.html` Open Graph tags still describe OpenFamily (`openfamily.fr` image).

## Earlier Session (2026-11-29, branch `claude/project-thread-wnfgm9`, merged)
### Icon Pack v1.0
- Master pack committed unmodified at `packaging/branding/circe-icon-pack-v1.0/Circe_Icon_Pack/` (its README is `Circe_Icon_Pack/README.md`). The earlier `Circe_Icon_Preview.png` contact sheet stays beside it.
- **Web/PWA** (`client/public/`), each a high-quality downscale of a pack master, no other edits:
  - `apple-touch-icon.png` 180, `icon-192.png`, `icon-512.png` (`purpose: any`) ← `Master/Circe_Approved_1024.png` (opaque, as iOS requires).
  - `icon-maskable-512.png` (`purpose: maskable`) ← `Master/Circe_Full_Bleed_1024.png` (no baked frame, so the launcher mask does not add a second one).
  - `favicon-16x16.png`, `favicon-32x32.png`, `circe-icon.png` (256, in-app brand mark) ← `Master/Circe_Transparent_Glass_Tile_1024.png`.
  - `Login.tsx`, `Layout.tsx` (sidebar + rail), `Kiosk.tsx`, `WelcomeSetup.tsx` now use `circe-icon.png`. Manifest `name`/`short_name` `Circe`, `theme_color` `#182359`; `index.html` title, theme colour, `apple-mobile-web-app-title`, `application-name`; service-worker notification fallback title `Circe`.
  - `OpenFamily.png` is kept in `client/public/` because the Windows installer and upstream READMEs still reference it.
- **Android** (`client/android/app/src/main/res/`): pack `Android/res/` merged byte-for-byte (hash-checked): `drawable-*dpi/ic_launcher_{background,foreground,monochrome}.png`, `mipmap-*dpi/ic_launcher{,_round}.png`, `mipmap-anydpi-v26` (two-layer) and `mipmap-anydpi-v33` (adds monochrome themed icon). Removed the conflicting OpenFamily `drawable/ic_launcher_background.xml`, `drawable-v24/ic_launcher_foreground.xml`, the old `mipmap-*/ic_launcher_{background,foreground}.png`, and `mipmap-ldpi/` (the pack has no ldpi; Android scales down). Manifest already points at `@mipmap/ic_launcher` / `ic_launcher_round`; compileSdk is 36. App label (`strings.xml` `app_name`, `capacitor.config.ts` `appName`) is now `Circe`; `appId` unchanged. `gradlew :app:processDebugResources` passed; no device build was run.
- `client/assets/` and the Android splash drawables were replaced on 2026-11-30 (see above). Do not run `npx capacitor-assets generate` for Android icons, or it will overwrite the pack's launcher icons.

### iOS (ios/ is gitignored)
- `ios/` is in `.gitignore`, so no native iOS target is committed. The iOS assets stay in the pack, unmodified:
  - `Circe_Icon_Pack/iOS/Assets.xcassets/AppIcon.appiconset/` (1024 opaque PNG + `Contents.json`), PNG fallback route.
  - `Circe_Icon_Pack/iOS/Alternative_No_Outer_Rim_1024.png` (optional no-rim variant, rename to `AppIcon-1024.png` if chosen).
  - `Circe_Icon_Pack/iOS/IconComposer/` with `Layers/01_Crescent.png`, `02_Circe_Profile.png`, `03_Home.png`, `Circe_Combined_Foreground.png`, `Background_Reference.png`, `Flat_Preview.png` for Apple Icon Composer.
- To wire them (macOS, Xcode 26+): `cd client && npx cap add ios`; copy the pack's `AppIcon.appiconset` over `ios/App/App/Assets.xcassets/AppIcon.appiconset`; then for native Liquid Glass open Icon Composer, set a navy background (start `#0E142F`), import the three layers bottom to top (or the combined foreground, never both), keep extra specular effects restrained, save `Circe.icon`, add it to the App target and select it as the app icon. Verify on an iPhone 15 in default, dark, clear and tinted appearances. The pack ships layers, not a validated `.icon` file.

### Liquid Glass tokens (first pass; superseded by the Celestial theme above)
- `client/src/design/liquid-glass.css` (imported from `client/src/index.css`):
  - Circe accents: indigo `#182359` / `#24347A`, moon silver `#E4E7F2`, hearth gold (now `#F7B538` / `#FFD166`). Tailwind `circe.indigo`, `circe.indigo-deep`, `circe.silver`, `circe.gold`, `circe.gold-glow`.
  - Control-layer classes: `.glass-bar` (top bar), `.glass-tabbar` (phone bottom bar), `.glass-dock` + `.glass-dock-item` (floating dock, concentric), `.glass-button` (floating round control), `.glass-sheet` (sheets/modals, near-opaque for forms). Helpers `.btn-circe-gold`, `.focus-circe-gold`.
  - Concentric radii: `--glass-radius-outer` 28px, `--glass-padding` 8px, `--glass-radius-inner` = outer − padding; Tailwind `rounded-glass-outer` / `rounded-glass-inner`.
  - Fallbacks: `@media (prefers-reduced-transparency: reduce)`, `:root[data-transparency='reduced']`, `.glass-solid`, and `@supports not (backdrop-filter)` all make glass solid with no blur.
  - **Galaxy Tab A kiosk:** open the app once with `?transparency=reduced` (e.g. `https://<host>/kiosk?transparency=reduced`); the device remembers it in `localStorage` (`circe_transparency`). `?transparency=full` undoes it. Wired in `client/src/main.tsx`.
- Applied to the top bar and bottom tab bar / floating dock (`Layout.tsx`) and to `ui/Dialog.tsx` sheets. Scrims under the sidebar and dialogs no longer blur (no glass on glass). Content surfaces unchanged (solid). The quick-add FAB stays a solid accent button. Page-level sticky bars and ad-hoc modals (Budget, ShoppingList, Integrations, Kiosk) still use their own blur classes and can move to the glass classes later.
- `npm run build` passes. The glass has not yet been checked visually in a running app.

## Verification Checklist
| Area | Check |
| --- | --- |
| iMac (Safari/Chrome) | Favicon in tab; PWA install icon; sidebar, rail and login brand icon sharp at Retina |
| Pixel 8 Pro (PWA) | Home-screen icon uses the maskable full-bleed art, no double frame |
| Pixel 8 Pro (native) | Launcher shapes: circle, squircle, rounded square, teardrop; crest, laurel and house not clipped; themed icons on (monochrome crescent/home) and off |
| iPhone 15 | Add to Home Screen uses the 180 `apple-touch-icon`; native target (when built) in default, dark, clear, tinted |
| Galaxy Tab A SM-T510 | Kiosk with `?transparency=reduced` shows solid cards, bars, dock and badge, no blur, smooth scrolling; legacy launcher icon if the native app is installed |
| Appearance modes | Dark (default) and light: glass cards legible over the ambient glows; dialog forms high-contrast; OS "Reduce transparency" (iOS/macOS) makes glass solid; a fresh device opens dark |
| Glass rules | No glass inside glass; nested cards lose blur; controls read as above cards |
| Scrolling performance | Pixel 8 Pro / iPhone 15: Dashboard and Calendar scroll smoothly with many blurred cards |
| Native splash | Android app launch shows the Circe tile on midnight (portrait and landscape) |

## Up Next
1. Review `feat/circe-notes-and-polish` (it holds `feat/circe-morning-briefing`, which holds `main`). Deploy it, set the VAPID keys, add Circe to the iPhone's Home Screen, and run the checklists above: Posts and the Kiosk, Cast a Spell notes, Settings and branding, then the Morning Briefing ones (push, Kiosk, Settings and Cast a Spell).
2. Run the beach live conditions checklists above, then connect the real Home Assistant and run the Cast a Spell and Smart Home checklists.
3. Run the Receipt Scanner mobile test checklist above (it is on `main` and supersedes the first receipt sheet).
4. Run the Kiosk flight settings, Smart Restock and Circe Spells / Beach Day checklists above on the Galaxy Tab A Kiosk and a phone (all are on `main`).
5. Run the verification checklist on each device (check scrolling smoothness with the card glows on the Pixel and iPhone, and the kiosk in reduced mode).
6. Re-skin and rebrand the server-rendered pieces (emails, native return page: they still say OpenFamily) and the server colour defaults in the Celestial palette.
7. Decide whether "Family Posts" becomes "Shared Notes" in the page title and navigation.

## Open Notes / Constraints
- Do not modify `POSTGRES_PASSWORD` on the iMac `.env` without resetting the Postgres volume.
- Preserve all master assets in `packaging/branding/circe-icon-pack-v1.0/` untouched.
- Keep the upstream OpenFamily/NexaFlow credit in the login footer (AGPL-3.0 attribution).
