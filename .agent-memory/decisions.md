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
