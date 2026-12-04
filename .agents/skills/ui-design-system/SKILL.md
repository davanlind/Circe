---
name: ui-design-system
description: Circe visual identity (core principle "magic, glowing, mythical"; Celestial Liquid Glass with hearth-gold illumination; Cinzel + Alegreya Sans typography), dark-by-default theme with a light inverse, Apple Liquid Glass CSS/Tailwind rules, and Circe Icon Pack v1.0 branding constraints. Use when editing any UI component, theme, layout, CSS token, icon, splash screen, PWA manifest, or mobile asset.
---

# Circe UI Design System & Branding Rules

## 0. Core principle: magic, glowing, mythical
**This is the keypoint for every UI decision.** Circe is named after the enchantress of Greek myth, and the app is the household's spellbook: the place where the home's small spells (lists, plans, reminders) are bound together. Every screen should feel **magic, glowing and mythical**, never like a generic productivity app or a chat UI.
- **Glowing:** light comes from the hearth. Cards are lit by a soft golden glow from beneath, their edges catch the light, and their text is faintly illuminated, exactly like the glowing doorway and laurel of the icon.
- **Mythical:** Roman inscriptional lettering for headings, the night sky of the icon (midnight, celestial purple), gold laurel accents. Classical, not cartoonish: no clip-art stars, sparkles, wands or emoji magic. (The approved icon itself dropped its star.) One exception, at Dave's request: **Circe's rod** (`circeRod`), the mark of Cast a Spell and of nothing else.
- **Magic, with restraint:** the enchantment is in light and material, not in motion. Keep animation rare and gentle, honour reduced motion and reduced transparency, and never trade legibility for effect.
- When unsure, ask: "does this feel like it belongs to the icon?"

Circe's look comes from the approved icon: a luminous crescent and Circe's profile in frosted indigo glass, a golden laurel, and a glowing home. The UI should feel like that icon: midnight sky, celestial purple light, warm hearth gold.

Code lives in `client/src/design/tokens.css` (colour tokens), `client/src/design/liquid-glass.css` (glass materials, hearth illumination, ambient canvas, role classes), `client/tailwind.config.js` and the font imports in `client/src/main.tsx`.

## 0.1 Typography
- **Cinzel** (Roman inscriptional capitals, variable 400–900, `font-serif` / `font-display`): page and card headings, big numbers, the Kiosk clock and the "Circe" wordmark. Headings get letter-spacing `0.02em` and a faint hearth glow (`--heading-glow`).
- **Alegreya Sans** (clean humanist sans with a calligraphic touch, 400/500/700/800 + italic, `font-sans`): all body and UI text. Its italic is used for handwritten-feel text such as family notes (Cinzel has no italic and is all capitals, so never use it for long text or italics).
- Both are bundled from `@fontsource` packages, never loaded from a font CDN. Fraunces and Instrument Sans are retired (their files stay in `client/public/fonts` only for `scripts/screenshots.mjs`).
- Highlighted words in a title glow instead of slanting: `text-glow-hearth not-italic text-primary`.
- The text sizes (`text-micro`, `text-caption`…) are Circe's own: `cn()` (tailwind-merge) mistakes them for colours and drops them when a text colour (`text-success`) follows in the same call. Keep the size in a plain `className` string, outside `cn()`.

## 0.2 Section emblems (the icon pack)
- Sections are marked by **mythic emblems** from [game-icons.net](https://game-icons.net) (CC BY 3.0, credited in `README.md`), rendered by `<Emblem name="…" />` (`client/src/components/ui/Emblem.tsx`) as filled silhouettes in a **hearth-gold gradient** (amber in light mode) with `.icon-glow`, usually inside a `.section-tile`.
- Mapping (`client/src/design/sectionEmblems.ts`): Today `house`, Shopping `scrollQuill` (an old written scroll), Tasks `scrollUnfurled`, Posts `quillInk`, Pocket money `shinyPurse`, Calendar `calendar`, Planning `astrolabe`, Recipes `cauldron`, Meals `hotMeal`, Pantry `amphora`, Budget `coins`, Family `familyHouse`, Flights `wingedCompass` (a compass rose in a ring on two raised wings, drawn for Circe in `emblemComposed.tsx`), Integrations `linkedRings`, Settings `cog`, Kiosk `crystalBall`. Extra: Kiosk schedule `sundial`, who's where `compass`, birthdays `cakeSlice`, "To eat soon" `feastPlatter` (a bitten chicken leg lying on a plate, drawn for Circe in `client/src/design/emblemComposed.tsx`), Smart Restock card `sundial` (the household's rhythm), Kiosk "Restock due" strip `amphora`, receipt being read `scrollUnfurled` (gently pulsing; still under reduced motion). Circe Spells (`/spells`) `spellbook` (an open book under the icon's crescent, drawn for Circe), Next Good Beach Day `sunOverWaves` (a sun over two waves, drawn for Circe), the pantry spell `amphora`; the weather spells keep the Kiosk weather card's Lucide icons (CloudRain, Thermometer, Snowflake, Wind) in hearth gold (`components/spells/SpellIcon.tsx`). The sidebar entry for Spells is Lucide `BookOpen` (never a wand or sparkles). Cast a Spell `circeRod` (the rod Circe carries in the Odyssey with a glint of starlight, drawn for Circe in `emblemComposed.tsx`): its floating button, drawer and cast cards only. Smart Home (`/smart-home`, Kiosk Quick Controls) `oilLamp` (a lit Roman oil lamp, drawn for Circe in `emblemComposed.tsx`); its sidebar entry is Lucide `Lightbulb`. Morning Briefing (`/briefing`, the Kiosk card, the page) `dawn` (a half sun rising over three horizon bars with a morning star, drawn for Circe in `emblemComposed.tsx`); its sidebar entry and Settings tile are Lucide `Sunrise`.
- When no game-icons.net icon fits, draw one in `emblemComposed.tsx` in the same filled-silhouette style (masks for holes, a thin gap where shapes overlap). If it adapts a pack icon, note that in README credits.
- Used on the More grid, Dashboard home cards and Kiosk panel headings (24px and up). Small navigation and utility icons (dock, sidebar, rail, buttons, toolbars) stay Lucide line icons: silhouettes turn muddy below ~20px.
- Exception: the aircraft on the Kiosk flyover overlay (`components/flights/AircraftOutline.tsx`) are deliberately **stroke-only outlines** (`fill="none"`, hairline hearth stroke over a dark casing, jets with a contrail), as Dave specified. Keep them unfilled; the filled `AircraftSilhouette` stays for tiles and lists.
- To add one: copy the path data of a game-icons.net icon into `client/src/design/emblemPaths.ts` (keep the source name in the comment). Pick classical/mythic subjects over cartoon ones; never recolour or redraw the Circe app icon itself.

## 1. Themes: dark by default, light as the inverse

- **Dark mode is the default** on every device until someone picks otherwise (Settings > Appearance, the sun/moon toggle in the top bar, sidebar, More page or Login). The choice is kept per device in `localStorage` (`circe_theme`: `dark` | `light` | `system`). `index.html` applies it before first paint so there is no flash.
- **Light mode is the inverse**, not a different brand: moonlit lavender canvas, frosted white-indigo glass, midnight navy text, deep indigo and amber accents.

### Palette (source of truth: `tokens.css`)
| Role | Dark (default) | Light (inverse) |
| --- | --- | --- |
| Canvas | Midnight `#0B122E` → `#141F4D` | Moonlit lavender `#F3F5FC` → `#E6EAF8` |
| Ambient light behind glass | Celestial purple `#5B4B9E`, violet `#8E7CE0`, warm gold `#F7B538` radial glows | The same hues, much softer |
| Glass cards | Translucent deep blue/purple, blur + saturation, specular top edge | Translucent white-indigo frost |
| Text | `#F5F7FF`, muted `#AAB3D9` | Midnight navy `#0E1638`, muted `#525C85` |
| Primary (buttons, links, active states, focus) | Hearth gold `#F7B538`, hover glow `#FFD166`, navy text on gold | Deep indigo `#3B2F94`, white text |
| Hearth highlight (section icons, active glow, Kiosk headings) | `#FFD166` / `#F7B538` | Amber `#8A5A0E` (text-safe) |
| Secondary accent | Luminous violet `#8E7CE0` (`#A898F0` for text) | Celestial purple `#5B4B9E` |
| Status | success `#5FD3A6`, warning `#FFA552`, danger `#FF7B88` | success `#1B7653`, warning `#98560C`, danger `#B4233A` |

- Tailwind: `primary`, `hearth`, `celestial`, `moon` plus the `circe.*` brand constants (`circe.midnight`, `circe.indigo`, `circe.purple`, `circe.violet`, `circe.gold`, `circe.gold-glow`, `circe.silver`).
- **No inherited OpenFamily cream (`#FAF6F0` / `#F7F2E9`) or crimson/coral (`#DC4A60`, `#FF4466`) anywhere in the client theme.** Member colours chosen by a family (calendar dots, people) are user data and may be any colour.
- The Appearance accent picker defaults to **Hearth** (gold in dark, indigo in light). Other accents (blue, green, violet, orange, slate) only replace `--primary`.
- Keep text contrast at WCAG AA (4.5:1 body, 3:1 large text/icons) against the glass as it renders over the brightest ambient glow, in both themes.

## 2. Liquid Glass: two tiers

Glass needs colour behind it to refract, so every page sits on the **ambient canvas** (`body::before` in `liquid-glass.css`: fixed radial glows of purple, violet and gold over the midnight gradient). Page roots must not paint an opaque `bg-background` over it.

### Content tier: tinted glass cards, lit by the hearth
- Cards (`Card` / `.card-nexus`, `.surface-panel`, `.glass-card`, and any `rounded-card` element with `bg-card`) render as **colour-tinted transparent Liquid Glass**: translucent deep blue/purple (dark) or white-indigo (light) gradient, `backdrop-filter: blur(16px) saturate(160%)`, a subtle **specular top border** (`inset 0 1px 0`), and soft depth shadow.
- **Hearth illumination (every card):** a soft golden glow rises inside the card from its lower edge (`--card-glow`), a golden rim and lit lower edge (`--card-glass-rim`, `--card-edge-glow`), a faint golden halo around the edges (`--card-halo`), a pool of golden light beneath the card (`--card-under`), and a barely-there warm glow on the text (`--card-text-glow`, dark mode). Hover brightens the halo and the light beneath. Keep these soft: the card should look lit, not outlined in neon.
- Text on cards stays high-contrast (`foreground` / `muted-foreground` tokens). Inputs inside cards stay solid wells (`bg-background`), so typing is always crisp.
- **Kiosk spell banner** (`.spell-banner` on a `.glass-card`, `components/spells/SpellBanner.tsx`): the same content glass, only lit more by the hearth (gold rim, stronger under-glow) with a glowing gold hairline down its left edge like a bookmark. It changes the card's light variables only, so reduced transparency still makes it solid; it fades in once and never blinks. Rows inside the Beach Day and Spells cards are plain bordered fills (`bg-surface-2/30`), never glass.
- **Beaches** (`components/spells/`): one glass card per section (the day, Favourite Beaches, AI Suggested Beaches), each beach a plain bordered row. Every beach, saved or suggested, uses `BeachOutlookDetails`: verdict badge first, then shelter, crowd and caution, then small solid fact tiles (icon and arrow in hearth gold, tabular numbers, household units). An arrow points where the wind or swell **goes**. A value that is not known is left out, never shown as 0 or a dash. The facing direction is picked on `CompassRose`. Suggestions use the same look as favourites, with no sparkle or wand.
- **Smart Home controls** (`.smart-tile`, `.smart-scene`, `.smart-badge`, `components/smartHome/`): on the Smart Home page a device tile is its own glass card; in the Kiosk's Quick Controls (already glass) tiles are plain inset fills (`data-inset='true'`). On means lit: a gold rim, light rising from below and a gold icon niche, never a gold slab. Off is quiet, unreachable is faded. Red is only for an alarm, water, a low battery or a jammed bolt. Targets are at least 44px, sliders keep vertical scrolling (`touch-action: pan-y`). Reduced transparency swaps the glow for a tight gold rim; `.smart-quiet` (night quiet hours) turns the glows off and leaves the controls working. A lock always opens a dialog first.
- **Morning Briefing** (`.briefing-card` on a `.glass-card`, `components/briefing/`): the same content glass with a dawn light rising from its top edge (a soft gold radial, fainter under reduced transparency) and a gold rim; it fades in once like the spell banner. `MorningBriefingView` is plain content: the Kiosk card and the `/briefing` page give it its glass, the Settings preview puts it straight in the `.glass-sheet` (never a card inside the sheet). Sections are small-caps headings with a hearth-gold Lucide icon, lists are plain rows, the temperature is Cinzel. The Kiosk size reads from across the room (`size="kiosk"`). "Dismiss for today" is a quiet text button, never gold; its Undo bar is the Kiosk's usual success row.
- **Shared Notes** (`components/notes/`): who wrote a note is a **member badge** (`.member-badge`, `MemberBadge.tsx`): a round seal in the member's Family-page colour with their initial in Cinzel (white or midnight letter, whichever has the better contrast on that colour), a faint glow of the same colour, or their photo with the initial as a small corner seal. No member colour: a hearth-gold seal. Always beside the name, never instead of it. On the Kiosk, **Pinned Notes** is one `.glass-card`; each note inside is a plain inset row (`.pinned-note`) with a hairline ribbon in the author's colour down its left edge and the words in italic, never a card or a sticky note. Reduced transparency makes the rows solid and drops the badge and ribbon glows; quiet hours drop the glows too. Pin and Take down buttons are 44px.
- **No glass inside glass:** a card nested in a card, sheet or bar drops its blur and becomes a quiet inset fill automatically (rules in `liquid-glass.css`). Do not add `backdrop-blur-*` utilities to anything inside a glass surface.
- An element with `backdrop-filter` becomes the containing block for `position: fixed` children. Never render a fixed overlay (modal, sheet, menu) inside a card: portal it or render it at the page root.

### Control tier: floating glass (higher elevation)
- Floating controls use the role classes: `.glass-bar` (top bar), `.glass-tabbar` (phone bottom bar), `.glass-dock` + `.glass-dock-item` (floating dock, Kiosk header pills), `.glass-rail` (sidebar / medium-width rail), `.glass-button` (floating round control), `.glass-sheet` (modals, sheets, popovers, toasts, near-opaque for forms), `.glass-badge` (glowing brand pill, e.g. the Kiosk logo).
- Controls are visibly differentiated from cards: stronger blur (24px) and saturation, a brighter specular top highlight, a denser tint, and a deeper elevation shadow.
- Controls may float over content glass (that is what a bar does), but never put a glass control inside another glass control: buttons inside bars and docks are plain or tinted, not `.glass-button`.
- Scrims under sheets and the mobile sidebar are plain `bg-black/40`, never blurred.
- **Receipt Scanner sheet** (`components/receiptScanner/`): one `.glass-sheet`; rows inside are plain bordered fills. While Gemini reads, the photo itself sits in a hearth-lit frame with a slow band of gold light passing over it (`receiptScanner.css`; static under reduced motion, no glow or blending under reduced transparency); the `scrollUnfurled` emblem stands in when there is no preview. Rows Circe is unsure of are edged in warm amber (`.receipt-row-check`), never red; a balanced total gets a glowing gold check.
- **The floating stack (bottom right, `Layout.tsx`):** one column, `gap-3`, so two touch targets can never overlap. **Cast a Spell** (`.spell-fab`, 60px, glass with a hearth-gold rim and glow, `circeRod`) is at the bottom, on every page and width; **Quick Actions** (`.glass-button`, 48px, no glow) sits directly above it and opens its popover above the stack. Offsets: above the phone's tab bar plus `env(safe-area-inset-bottom)`; level with the dock; beside a dock on the right. On the Kiosk only Cast a Spell shows, at `z-40`, so the night quiet-hours dim (`z 62`) covers it; the dim lifts while the drawer is open. Anything sticky along the bottom right must leave `pr-20` for it (see the shopping total), and a page needs enough bottom padding for its last row to scroll clear.
- **Cast a Spell drawer** (`.spell-drawer`, `components/castSpell/`): control-tier glass, near-opaque. A slide-over from the right from 640px up, a bottom sheet on a phone that follows the on-screen keyboard (`visualViewport`). Inside it nothing is glass: the person's words are a quiet violet bubble, Circe's are plain text with small gold diamonds for lists, fields are solid wells (`.spell-well`, 16px so iPhones do not zoom).
- **Cast cards** (`.spell-card`): a tinted fill with a gold rim, no blur of its own. Every line can be unticked or edited. One gold **Cast** button (Cinzel), a plain Dismiss. Once cast or dismissed it shrinks to one line. Gold means "this will be saved": never use a gold button in the drawer for anything that does not send, listen or cast. **Locks** (`.spell-card[data-door]`): the rim turns amber (lock) or red (unlock), with a `.spell-security` badge (ShieldAlert and what will happen) and a button that names the action (Confirm unlock). Nothing else may use that look. A **failure** is an amber note with its technical detail folded away (`.spell-detail`).
- **Listening:** the microphone turns solid gold with a pulsing gold ring and the input well gets a gold rim. Under reduced motion the ring is still; under reduced transparency there is no blur and no glow.
- Hearth gold is for active states, primary CTAs, focus rings, section icons and the brand badge glow. Do not use it for large fills or body text.

### Clear glass: the flight card only
- The Kiosk flight card (`.flight-glass`, `components/flights/FlightCard.tsx`) is deliberately **clear**, not tinted: a 22 % midnight (or white) wash, `blur(2px) saturate(140%)`, a 1px top/left specular bevel, a hearth-gold rim, and text shadows so it reads over anything. In Chromium only it also bends the backdrop through the inline SVG filter `#circe-glass-refraction`, behind `@supports (backdrop-filter: url(#…)) and (not (font: -apple-system-body)) and (not (-moz-appearance: none))`. Reduced transparency: near-opaque, no filter.
- Animate opacity/transform on the glass element itself, never on a wrapper: an ancestor with opacity or a filter becomes the backdrop root and the blur loses the page behind it.
- Tailwind v3 moves `@layer components` rules after the file's unlayered rules: an override outside the layer needs more specificity (`:root .flight-glass`).
- Do not spread this clear material to other cards; content cards stay tinted glass.

### Concentric radii
`innerRadius = outerRadius - padding` (`--glass-radius-outer` 28px, `--glass-padding` 8px). Tailwind `rounded-glass-outer` / `rounded-glass-inner`.

## 3. Reduced transparency (Galaxy Tab A kiosk and accessibility)
Every glass surface, card and control alike, turns into an opaque surface with **no blur** when any of these hold:
- `@media (prefers-reduced-transparency: reduce)` (iOS/macOS "Reduce transparency").
- `:root[data-transparency='reduced']`, set per device by opening the app once with `?transparency=reduced` (remembered in `localStorage` `circe_transparency`; `?transparency=full` undoes it). Use this on the Samsung Galaxy Tab A SM-T510 wall kiosk.
- An ancestor with `.glass-solid`.
- The browser lacks `backdrop-filter`.
The ambient gradient and the cards' golden edge and under-glow stay (they cost little), so the solid fallback still looks like Circe; text glows and the edge halo switch off for crisp text. Test every new surface in this mode.

**Touch targets:** 44px on phones and the Tab A. A control drawn smaller (the 28px switch pill) gets its 44px from a transparent `::before` (`before:absolute before:-inset-y-2 before:-inset-x-1`), not by growing. Two targets never overlap: a slider sits below the button it belongs to, never pulled into it with a negative margin. The 2026-12-04 audit (iPhone 15, Pixel 8 Pro, Tab A portrait and landscape; dark, light, reduced) found no page overflow and no blur in reduced mode; repeat it for every new surface.

## 4. Circe Icon Pack v1.0 Preservation Rules
- **Source of truth:** the unmodified master pack in `packaging/branding/circe-icon-pack-v1.0/Circe_Icon_Pack/` and its `README.md`.
- **Do not alter artwork:** never regenerate, re-trace, recolor, or redesign the Circe crest, moon, laurel, or glowing home silhouette. Resizing a master, or placing it unmodified on a plain or gradient canvas (splash screens, badges), is allowed; editing its pixels is not.
- **Platform mapping:**
  - **Android:** the pack's adaptive launcher resources (foreground/background), legacy icons, and monochrome themed icon live in `client/android/app/src/main/res/`. Never overwrite them with generated assets. Splash drawables (`drawable*/splash.png`) are the Glass Tile master centred on the midnight canvas.
  - **Capacitor Assets sources (`client/assets/`):** `icon-only.png` = `Master/Circe_Approved_1024.png`, `icon-foreground.png` / `icon-background.png` = `Android/Adaptive_Source/*_1024.png`, `splash.png` / `splash-dark.png` = Glass Tile on the midnight canvas. Do not run `npx capacitor-assets generate` for Android icons: it would replace the pack's hand-tuned launcher resources.
  - **iOS:** the supplied Xcode asset catalogue, and the unmasked transparent layers for native Liquid Glass via Apple Icon Composer.
  - **Web / PWA:** manifest, favicon, `apple-touch-icon`, and the in-app brand mark `circe-icon.png` (Glass Tile).
- **Verification checklist:** rendering in dark and light, reduced transparency, Android adaptive shapes (circle, squircle, rounded square), monochrome themed icons, PWA home-screen install, and high-DPI displays.
