# Circe Session Handover

## Current Status
- **Phase 0 (Complete):** Forked `NexaFlowFrance/OpenFamily` to `davanlind/Circe`, running live on iMac via OrbStack Docker (`openfamily-db`, `openfamily-server`, `openfamily-client`) and accessible over Tailscale Serve HTTPS from Pixel 8 Pro.
- **Phase 1 (Active):** Scaffolding done. Circe Icon Pack v1.0 is wired into Web/PWA and Android (merged in PR #1). The first **Celestial Liquid Glass** pass (commit `e52ea75`) is on `main`. The follow-up (hearth-gold card illumination, Cinzel + Alegreya Sans typography, core principle) is on `feat/circe-celestial-glass-theme`, pushed, no PR yet. Device verification (checklist below) is outstanding.
- **Core design principle (Dave, 2026-11-30): magic, glowing, mythical.** Circe is named after the enchantress; the app is the household's spellbook. See `.agents/skills/ui-design-system/SKILL.md` §0 before any UI work.
- **First custom vertical slice (2026-12-01):** AI Receipt OCR (3-in-1 Pantry + Shopping + Budget) and Smart Restock on `feat/pantry-receipt-ocr-restock`, pushed, no PR yet. Device testing (checklist below) is outstanding.

## Last Session (2026-12-01, branch `feat/pantry-receipt-ocr-restock`): Receipt OCR and Smart Restock
Extends the existing Pantry, Shopping, Budget and AI modules (no duplicate pages or tables).

### What it does
- **Scan receipt** (Pantry page header, gold glowing button, plus **Upload receipt** for the photo library or a PDF): the phone camera opens straight away (`accept="image/*" capture="environment"`). Large JPEG/PNG/WebP photos are redrawn client-side to at most 8 MP / 4096 px long edge (`client/src/components/pantry/receiptFile.ts`); PDF and HEIC go as they are. Gemini reads the receipt, then a **review sheet** (one glass sheet, plain rows inside, no glass on glass) shows store, date, total, a Budget toggle with the family's budget category, the matching shopping-list items to tick off, and every line with include checkbox, clean name, quantity, fridge/freezer/cupboard toggle and estimated use-by date. **Apply receipt** does it all in one transaction.
- **Smart Restock** card on the Pantry page: "Usually bought every 6 days · due in 1 day" with **Add to Shopping**, **Snooze 7 days** and a dismiss (until it is bought again). Empty state explains the learning until a product has two purchases.
- **Kiosk "Restock due" strip** (top of the Kiosk grid, `components/pantry/RestockDueStrip.tsx`): only rendered when something is due within 3 days or overdue; glass card, so `?transparency=reduced` makes it solid (checked: `backdrop-filter: none`). Kiosk.tsx only gained one import and one line.

### Server
- `POST /api/pantry/receipts/scan` (auth, outbound rate limit): multipart, field `receipt` (JPEG, PNG, WebP, HEIC/HEIF or PDF, max 15 MB, type checked from the file's bytes). Parsed with Node's own `FormData` after the auth check, no new dependency, nothing stored. Returns `ReceiptScanResult` (store, purchaseDate, total, lines, fuzzy `shoppingMatches`, `suggestedBudgetCategory`, model). Errors: `RECEIPT_AI_NOT_CONFIGURED` (400), `unsupported_file` (415), `receipt_too_large` (413), Gemini `AI_*` codes (502).
- `POST /api/pantry/receipts/apply` (auth): JSON `ReceiptApplyRequest`; in one transaction (a) inserts pantry rows, topping up a same-name/same-place product that has no date or had run out, otherwise a new row with its own date, (b) ticks the chosen unchecked shopping items (this family's only), (c) optionally one `budget_entries` expense for the total (parents only, 403 otherwise), (d) records every purchased line in the history. Household lines not put in the pantry are sent as `otherPurchases` and still learnt.
- `GET /api/pantry/restock-suggestions` → `RestockOverview`; `POST /api/pantry/restock-suggestions/add-to-shopping | snooze | dismiss` with `{ key }` (snooze takes optional `days`, 1 to 60, default 7).
- Gemini: the existing REST client (`services/ai/gemini.ts`) gained `geminiCompleteWithFiles` (inline base64 parts); the official SDK was not needed. Receipt prompt, strict JSON schema, validation and AU defaults: `services/ai/receipt.ts`. Model `GEMINI_RECEIPT_MODEL` (default `gemini-3.5-flash-lite`), key `GEMINI_API_KEY`, else the family's saved Gemini key (Settings > AI assistant, provider Gemini, enabled). The key never reaches the client.
- History is also recorded when a product is added to the pantry, when a pantry quantity goes up (restock) or to 0 (`consumed`), and when a shopping item is ticked off (unticking, e.g. the Kiosk's Undo, takes that purchase back). Repeats of the same product within 12 h from these sources count once.
- Cadence (`server/src/lib/restock.ts`, no AI): purchases less than 2 days apart are one shop; from 2 separate purchases, mean of the last 6 gaps = `avgIntervalDays`, next due = last + mean. Suggested when due within 3 days or overdue, not on the active shopping list (fuzzy match), not snoozed, not dismissed since the last purchase, and not stale (overdue by more than twice the interval and 14 days). Name matching (`lib/itemNames.ts`): normalised names (no store brands, sizes, plurals), head-noun aware ("milk" matches "full cream milk", not "milk chocolate"); a new name close to a known product joins its history.

### Database
- New `server/src/migrations/circe.ts` (`circe/` namespace, run after the upstream `core/` list in `db.ts`): `circe/0002-pantry-purchase-history` creates `pantry_purchase_history` (family `user_id`, `normalized_name`, `display_name`, `category`, `location`, `quantity`, `unit`, `unit_price`, `store`, `event` purchased/consumed, `source` receipt/pantry/shopping, `occurred_at`, `snoozed_until`, `dismissed_at`, `recorded_by` for D/M attribution). Registered in `lib/familyData.ts` (ownership transfer).
- **Merge note:** the flight-tracker branch (`claude/project-thread-wo4zl7`) also creates `server/src/migrations/circe.ts` with `circe/0001-flight-tracker` and makes the identical `db.ts` change. Whichever merges second: keep both entries in the one array (0001 then 0002); the `db.ts` hunks are identical.

### Config
- `docker-compose.yml` passes `GEMINI_API_KEY` and `GEMINI_RECEIPT_MODEL` to the server; `.env.example` documents them (empty placeholders only). On the iMac: add `GEMINI_API_KEY=...` to `.env`, then rebuild/restart `openfamily-server`.

### Verification
- `npm run build` passes (shared, server, client tsc + i18n check + Vite). New strings in `receipts.json` and `restock.json` for all 8 complete languages (ja falls back to English).
- `server/test/restockLearning.test.ts` (22 tests: names, matching, cadence, receipt validation, file sniffing) passes locally. `server/test/pantryReceipts.test.ts` (scan/apply/restock against PostgreSQL, Gemini stubbed) is written for CI but was **not run locally**: no PostgreSQL on Dave's PC.
- Demo build (`VITE_DEMO=true`, sample receipt and suggestions in `demo/mockApi.ts`) screenshotted with Playwright: Pantry desktop dark/light, phone, review sheet (phone and desktop), apply toast, Kiosk normal and `?transparency=reduced`. No page errors.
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
1. Review and merge the glow/typography follow-up on `feat/circe-celestial-glass-theme`, then run the verification checklist on each device (check scrolling smoothness with the card glows on the Pixel and iPhone, and the kiosk in reduced mode).
2. Re-skin the server-rendered pieces (emails, native return page) and the server colour defaults in the Celestial palette.
3. Configure AU locale / AUD currency, test built-in Gemini assistant & barcode scanner. Then review `feat/pantry-receipt-ocr-restock` (Receipt OCR + Smart Restock) and run its mobile checklist above; next slice: Shared Notes with `D`/`M` author badges.

## Open Notes / Constraints
- Do not modify `POSTGRES_PASSWORD` on the iMac `.env` without resetting the Postgres volume.
- Preserve all master assets in `packaging/branding/circe-icon-pack-v1.0/` untouched.
- Keep the upstream OpenFamily/NexaFlow credit in the login footer (AGPL-3.0 attribution).
