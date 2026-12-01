# Architectural Decisions Log

## 2026-11-29 — Core Hosting & Sync Architecture
- **Decision:** Run Circe on the 2019 iMac via Docker/OrbStack, exposed privately over HTTPS using Tailscale Serve (`tailscale serve --bg 3000`).
- **Why:** Keeps all household data self-hosted, avoids public port-forwarding, and unlocks mobile camera barcode/receipt scanning and web push notifications over valid TLS.

## 2026-11-29 — Single Source of Truth for AI Agents
- **Decision:** Store shared instructions in `AGENTS.md`, import via `@AGENTS.md` in `CLAUDE.md`, store durable decisions in `.agent-memory/decisions.md`, session state in `HANDOVER.md`, and UI/branding rules in `.agents/skills/ui-design-system/SKILL.md`.
- **Why:** Allows Codex, Claude Code, and Antigravity to collaborate without instruction drift.

## 2026-11-29 — Apple Liquid Glass UI & Circe Icon Pack v1.0
- **Decision:** Adopt Apple Liquid Glass strictly on floating control layers (never content layers, never glass-on-glass) with a reduced-transparency fallback for the Galaxy Tab A kiosk. Lock Circe Icon Pack v1.0 as official branding without AI regeneration.
- **Why:** Delivers a cohesive, modern feel across iOS, Android, and desktop while keeping lists legible and preserving approved brand artwork.

## 2026-11-29 — Liquid Glass implementation shape
- **Decision:** Glass lives in `client/src/design/liquid-glass.css` as CSS variables plus role classes (`glass-bar`, `glass-tabbar`, `glass-dock`, `glass-button`, `glass-sheet`). Reduced transparency is driven by the OS media query, `:root[data-transparency='reduced']` (set per device via `?transparency=reduced`, stored in `localStorage`), `.glass-solid`, or missing `backdrop-filter` support. Scrims under glass sheets never blur.
- **Why:** One switch flips every glass surface to solid for the Galaxy Tab A kiosk without a settings UI, and role classes keep glass off content layers.

## 2026-11-30 — Celestial Liquid Glass theme (supersedes "solid content layer")
- **Decision:** Circe is **dark by default** (midnight `#0B122E` / `#141F4D` canvas) with a **light inverse** (moonlit lavender `#F3F5FC` / `#E6EAF8`, navy `#0E1638` text). The palette comes from the approved icon: hearth gold `#F7B538` / `#FFD166` for active states, primary CTAs, focus and section icons (deep indigo `#3B2F94` and amber in light mode), luminous violet `#8E7CE0` as the secondary accent, `#F5F7FF` text. All OpenFamily cream and crimson/coral tokens are gone from the client theme.
- **Decision:** Content cards are now **colour-tinted transparent Liquid Glass** (translucent blue/purple or white-indigo, blur + saturation, specular top edge), sitting on a fixed ambient canvas of purple and gold radial glows so the blur has colour to refract. Floating controls (top bar, dock/tab bar, rail, Kiosk header pills, sheets, popovers) stay a distinct, higher-elevation glass tier with stronger blur and specular highlights. Glass never nests inside glass: nested cards lose their blur automatically.
- **Decision:** The theme choice moved to `localStorage` key `circe_theme`. The old `theme` key was written as `system` on every load, so it is only honoured when it holds an explicit `light` or `dark`.
- **Decision:** Reduced transparency (`?transparency=reduced`, OS setting, `.glass-solid`, no `backdrop-filter`) makes cards and controls opaque with no blur; the ambient gradient remains.
- **Why:** Dave asked for the UI to match the icon pack's midnight, celestial purple and hearth gold, with real Liquid Glass on cards instead of opaque cream. A single canvas plus two glass tiers keeps the look cohesive while controls stay visibly above content, and the solid fallback keeps the SM-T510 kiosk smooth.

## 2026-11-30 — Core principle: magic, glowing, mythical
- **Decision:** "Magic, glowing, mythical" is Circe's core design principle and the first test for any UI change. Circe is named after the enchantress; the app is the household's spellbook. The magic lives in light and material (hearth-gold illumination, the icon's night sky, Roman lettering), with restraint: no clip-art stars or sparkles, little motion, legibility first.
- **Decision:** Every glass card is lit like the icon: a soft golden glow rising from its lower edge, a golden rim and lit lower edge, a faint golden halo, a pool of light beneath it, and a barely-there glow on its text (dark mode). Reduced transparency keeps the rim and under-glow but drops text glows and the halo.
- **Decision:** Typography moves from Fraunces + Instrument Sans (too close to Claude's own look) to **Cinzel** (Roman inscriptional capitals) for headings, numbers and the wordmark, and **Alegreya Sans** (clean, with a calligraphic flourish) for text. Both are bundled via `@fontsource`, never a font CDN.
- **Why:** Dave's feedback on the first Celestial pass: he wants the soft golden glow of the icon under and around each card, a more Roman font that is clean with a slight flourish, and the app to feel magic, glowing and mythical, "keep this as a keypoint".

## 2026-12-01 — Live overhead flight tracker
- **Decision:** Aircraft positions come from free keyless ADS-B aggregators (adsb.fi first, then adsb.one, then adsb.lol), described with hexdb.io, all fetched by the server and cached in memory. Polling is driven by viewers: the server polls every 10 s only while the Kiosk or the Flights page keeps asking, and stops 30 s after the last request; a 429 rests a provider 15–30 s.
- **Decision:** Circe's own schema changes go in a separate migration list, `server/src/migrations/circe.ts`, with ids `circe/NNNN-…`, run after upstream's `core/` list. Never add Circe migrations to `registry.ts`.
- **Decision (superseded the same day, see below):** The Kiosk flyover animates only opacity and transform (one linear CSS transition per poll, dead-reckoned 14 s ahead), never per-frame script, so it runs on the Galaxy Tab A.
- **Why:** Dave wants planes over Noble Park to light up the wall display without API keys or a constant background load; keeping fork migrations apart avoids id clashes when upstream OpenFamily is merged.

## 2026-12-01 — Flightradar24 through Home Assistant; flyover overlay (supersedes the CSS-transition gliders)
- **Decision:** When the family has connected Home Assistant (Integrations page), the tracker reads Flightradar24 from HA's `sensor.flightradar24_current_in_area` first, server-side with the stored token, and falls back to the ADS-B chain while HA cannot answer (missing sensor or refused token: 5 min rest; other failures: 30 s). The browser never sees the HA token. One feed, one set of shared types: no second tracker.
- **Decision:** The Kiosk's aircraft are a full-screen, click-through layer (`pointer-events: none`, only the aircraft and its tag tappable) of stroke-only outlines (`fill="none"`, jets with a contrail), at most 4, closest first, above 500 ft, within an overlay radius (default 8 km, separate from the 3 km alert zone that still drives the veil and banner). They move by `requestAnimationFrame` dead reckoning with a decaying correction on each new report, writing only transform and opacity (about 30 fps in reduced transparency). This replaces the earlier rule of one CSS transition per poll: Dave asked for continuous rAF interpolation, and four small layers stay cheap on the Tab A.
- **Decision:** These outline aircraft are the one place where Circe draws line art in hearth gold instead of the filled emblem silhouettes; keep them unfilled.
- **Why:** Dave already runs the Flightradar24 integration in Home Assistant, which gives airline, model, flight number and route without lookups, and he specified the overlay's behaviour (outlines, contrails, tags, tap card, no blocking of the Kiosk).

## 2026-12-01 — Household preferences, units formatter, clear glass flight card
- **Decision:** Currency, units (temperature, flight altitude/speed/distance, clock, date order, kitchen) and the Kiosk's cards and night quiet hours are **one family-wide set** (`users.household_prefs` on the owner's row, migration `circe/0002`, `GET/PUT /api/household/preferences`, parents edit). Australia is the default. The old per-member currency and the Kiosk's per-device °C/°F give way to it; `users.currency` on the owner's row is kept in step for the server's own uses.
- **Decision:** One client formatter, `client/src/lib/units.ts` (Intl.NumberFormat in the reader's language, units from the household). The provider sets the active units during render so existing helpers (`formatCurrency`, `formatTime`, `datePattern`) follow them without touching every call site. Shared holds types only, as before.
- **Decision:** The flyover's look and the flight card's size and timing live in the flight tracker's settings (`FlightTrackerSettings.overlay`), so the Kiosk gets them with every flight answer. The alert-zone banner and the tap card became one card (compact / medium / large; peek, timed, while overhead, until dismissed, tap only), compact by default so it no longer covers Today's schedule.
- **Decision:** The flight card is the one **clear glass** surface in Circe: a sheer tint you can read the Kiosk through, a specular bevel and gold rim, light blur, and in Chromium only an SVG displacement (`backdrop-filter: url(#circe-glass-refraction)`) behind a `@supports` guard that excludes Safari and Firefox. Reduced transparency gets a near-opaque pane with no filter. The card element itself animates (never a wrapper), so its backdrop is the page.
- **Why:** Dave asked for synced flyover settings with live previews, a sleeker card that does not hide the schedule, a refractive "pane of glass" look, app-wide currency/units with regional presets, and Kiosk card switches with night quiet hours.

## 2026-12-01 — Receipt OCR and Smart Restock
- **Decision:** Receipts are read by Google Gemini through the existing REST client (`services/ai/gemini.ts`, extended with inline file parts) with a strict JSON schema; no `@google/genai` dependency. Model `GEMINI_RECEIPT_MODEL` (default `gemini-3.5-flash-lite`), key `GEMINI_API_KEY` with the family's saved Gemini key as fallback. Nothing is saved until the family confirms the review sheet; one transaction then fills Pantry, ticks Shopping and adds one Budget expense.
- **Decision:** Smart Restock is deterministic arithmetic over a purchase history table (`pantry_purchase_history`), never an AI call: two separate purchases give a cadence, purchases under 2 days apart are one shop, suggestions cover due within 3 days or overdue. Snooze and dismiss mark the product's latest purchase, so the next purchase starts afresh.
- **Decision:** Wire types shared by server and client live in `shared/src/types.ts` and are imported with `import type` only (erased at build), so no runtime dependency on the shared package is added.
- **Why:** Dave asked for a 3-in-1 receipt sync and pattern-based restock learning that extend the existing modules, keep the Gemini key server-side, and avoid extra AI calls for restock.

## 2026-11-30 — Mythic section emblems (game-icons.net)
- **Decision:** Section icons (More grid, home cards, Kiosk headings) are mythic silhouettes from game-icons.net (cauldron, crystal ball, astrolabe, amphora, quill…) in a hearth-gold gradient with a glow. Only the chosen icons' path data is vendored (`client/src/design/emblemPaths.ts`), no icon-library dependency; credited in `README.md` (CC BY 3.0). Navigation and utility icons stay Lucide.
- **Why:** Dave asked for a new icon pack for the section tiles "with a touch of magic". Filled silhouettes in gold match the icon's laurel and glow; line icons remain clearer at small sizes.
