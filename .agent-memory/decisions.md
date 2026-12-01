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

## 2026-12-01 — Receipt OCR and Smart Restock
- **Decision:** Receipts are read by Google Gemini through the existing REST client (`services/ai/gemini.ts`, extended with inline file parts) with a strict JSON schema; no `@google/genai` dependency. Model `GEMINI_RECEIPT_MODEL` (default `gemini-3.5-flash-lite`), key `GEMINI_API_KEY` with the family's saved Gemini key as fallback. Nothing is saved until the family confirms the review sheet; one transaction then fills Pantry, ticks Shopping and adds one Budget expense.
- **Decision:** Smart Restock is deterministic arithmetic over a purchase history table (`pantry_purchase_history`), never an AI call: two separate purchases give a cadence, purchases under 2 days apart are one shop, suggestions cover due within 3 days or overdue. Snooze and dismiss mark the product's latest purchase, so the next purchase starts afresh.
- **Decision:** Circe's own migrations live in `server/src/migrations/circe.ts` (`circe/` namespace) after the upstream `core/` list, so upstream OpenFamily migrations never collide with ours.
- **Decision:** Wire types shared by server and client live in `shared/src/types.ts` and are imported with `import type` only (erased at build), so no runtime dependency on the shared package is added.
- **Why:** Dave asked for a 3-in-1 receipt sync and pattern-based restock learning that extend the existing modules, keep the Gemini key server-side, and avoid extra AI calls for restock.

## 2026-11-30 — Mythic section emblems (game-icons.net)
- **Decision:** Section icons (More grid, home cards, Kiosk headings) are mythic silhouettes from game-icons.net (cauldron, crystal ball, astrolabe, amphora, quill…) in a hearth-gold gradient with a glow. Only the chosen icons' path data is vendored (`client/src/design/emblemPaths.ts`), no icon-library dependency; credited in `README.md` (CC BY 3.0). Navigation and utility icons stay Lucide.
- **Why:** Dave asked for a new icon pack for the section tiles "with a touch of magic". Filled silhouettes in gold match the icon's laurel and glow; line icons remain clearer at small sizes.
