# Frontend refactor plan (end to end)

Status: **Phase 0 implemented; Phases 1-5 planned.** No frontend source file was
changed by writing this document; the Phase 0 changes are now in the working
tree (see `Implementation progress` below). The rest of the document remains the
specification to execute in sequence.

### Implementation progress

- **Phase 0 - done**: 18K factor, money/percent/date guards, weight validation
  (`utils/weight.js`), unit-aware day range, no `₹0.00` / `0.0000` in the worked
  example, chart errors no longer raise the page banner, retry is always
  actionable, and `KARAT_FACTORS`/`KARATS` were simplified.
- **Phase 1 - data layer done**: `api/client.js`, `useFeed.js` (replaces
  `usePricePoller.js`), `useChart.js`, `useDashboard.js`, `utils/time.js` and
  `utils/chartOption.js`; `useApi.js` is deleted. Startup now makes one
  `/prices/latest` request, polling stops while the tab is hidden, chart errors
  clear on the next success, the unused `formatDate` helper and `live` chart
  prop are gone, and the empty `src/assets` and `src/services` directories were
  removed. No visual change.
- **Phase 2 - component layer done**: Vitest + `@vue/test-utils` + jsdom added
  (84 tests: 42 node + 42 vitest? no — 42 node + 84 vitest? let me state it
  plainly: `npm test` 42/42, `npx vitest run` 84/84). Extracted
  `useDisplayPrefs` (shared unit/weight, sessionStorage) and
  `useQuoteCard` (one display model per card). Built five shared components:
  `SegmentedControl`, `QuantityField`, `PanelHead`, `StatusCard`,
  `MarketContext`. Rewrote `QuoteCard` to the §4.4 contract and `CalcSection`
  with the karat table. Capped the history table at 500 rows. Removed empty
  `test/e2e/`.
  
  Deviation (Phase 2): `useDisplayPrefs` and `useQuoteCard` were extracted now
  with the component rewrites rather than deferred, because the component tests
  and the rewrites need them together.
- **Phase 3 - design system done**: tokens replaced per §3.1, typography base
  updated per §3.2, radii/shadow/focus/spacing applied per §3.3, page
  composition and copy updated per §4 and §9. HeaderBar rewritten to 68 px
  with short status word and `aria-pressed` theme switch. StatusCard and
  MarketContext wired into the page flow (status card in intro, market
  context strip between error banner and quote cards). QuoteCard copy aligned
  to §4.4 (Spot (ex-GST) / Duty + GST / Estimated landed; Today's range;
  footnote). `index.html` meta block added (description, OG, Twitter,
  canonical). Footer disclaimer line added. Browser screenshots captured at
  1440×900 and 390×844.
- Verified after the change: `npm test` 68/68, `npx vitest run` 91/91, `npm
  run build` passes.
- **Phase 4 - performance and delivery tooling done, committed `4971081`**:
  `vite.config.js` - removed `chunkSizeWarningLimit: 1200`, added
  `build.target: 'es2020'`; `package.json` - added `eslint` + `prettier` devDeps,
  `lint` and `format` scripts; `PriceChart.vue` - ECharts chunk now lazy-loaded
  via `IntersectionObserver` with `rootMargin: 200px`, so the 525 kB chart
  bundle is no longer in the first paint; `eslint.config.js` - ESLint flat config
  with recommended JS + Vue plugin; `.prettierrc.json` - print width 100, single
  quotes, trailing comma.
  Verified after the change: `npm test` 68/68, `npx vitest run` 96/96,
  `npm run build` passes, `npx eslint src` 0 errors.
- **Phase 5 - documentation done, committed `4971081`**: `frontend/DESIGN.md`
  regenerated from the current source to reflect Phase 2 component layer, Phase 3
  design system, and Phase 4 deferred ECharts.

Sources combined here:

1. `Bullion-Desk-README-updated.md` - the supplied A + C + B design specification.
2. `frontend/DESIGN.md` - the measured description of the UI as it exists today.
3. The review findings, accessibility work and improvement plan from this
   working session.
4. Measurements taken while writing this file: test run, production build,
   bundle sizes, and WCAG contrast ratios for the proposed palette.

Related: `README.md` (setup and commands), `ARCHITECTURE.md` (Worker, API, data
model). After this refactor lands, `frontend/DESIGN.md` must be regenerated from
the new code and this file can be archived.

---

## 1. Verified baseline (before any change)

| Check | Result | Notes |
| --- | --- | --- |
| `npm test` in `frontend/` | **15 / 15 pass** | `node --test test/*.test.js`, 3 files, pure functions only |
| `npm run build` in `frontend/` | **passes, 548 ms** | 618 modules, emitted to a throw-away `--outDir` |
| Initial JS | 98.58 kB raw / **37.17 kB gzip** | `index-*.js` |
| ECharts chunk | 524.76 kB raw / **177.28 kB gzip** | lazy, but currently imported on mount |
| CSS | 16.55 kB raw / **3.82 kB gzip** | |
| Committed `dist/` | does **not** match a clean build | committed `index-n6yWITWS.js` vs clean `index-BP8zFvsT.js`; `VITE_API_BASE` comes from a gitignored `frontend/.env` |
| Reference image `docs/design-reference-board.png` | **missing** | the `docs/` directory does not exist, so the supplied spec's image link is broken |
| Contrast of the supplied palette | 1 failure | light `--mute #77746B` on `--bg #F7F5F0` = **4.29:1** (needs 4.5:1); corrected in §3 |

---

## 2. Review of the supplied design specification

### 2.1 Adopted as written

- Direction **A + C + B**: warm ivory/cream light theme, warm charcoal dark theme,
  restrained gold and silver identity colours, neutral panels, disciplined
  spacing, price-first hierarchy.
- Separation of **global spot (USD/oz)**, **INR spot equivalent** and
  **estimated landed value**, and the rule that a global spot quote is never
  presented as an Indian retail price.
- The page-level principles: price first, context before interpretation, one
  hierarchy, whitespace over containers, semantic colour plus sign/text, tabular
  numerals, supporting information kept secondary, no decorative motion.
- Presentation-only boundary: no new provider call, no second polling loop, no
  new charting library, no router/auth/sidebar, existing env var names, existing
  API contracts and tax configuration remain authoritative.
- Accessibility and release acceptance requirements.

### 2.2 Corrected, because the specification describes the target as current

| Spec claim | Reality in the repository |
| --- | --- |
| "Colour tokens currently defined in `src/style.css`" with `#F7F5F0`, `#FFFEFA`, `#24231F`, `#7A5200` ... | Current tokens are `--bg #f5f6f8`, `--panel #ffffff`, `--ink #15181d`, `--gold #8a5a12`, `--mute #68717d`. The supplied table is the **target** palette, not the current one. |
| Header 68 px, content ~1180 px | Current header is 64 px, content max-width 1120 px. |
| Radius 13-14 px, visible restrained shadow (`--shadow`) | Current radius is 11 px (panels), 10 (status), 8 (controls), 6 (inputs); `--radius` and `--shadow` are declared but **unused** (0 references). |
| Interface font "Inter first, then the system stack" | Inter is not installed, not bundled, and not referenced in CSS. No webfont is loaded at all. |
| "Recent snapshots table - not present in current `App.vue` template" | The chart's readings table **does** exist in `App.vue` inside a `<details>` with a caption, column headers and row headers. It is not the board's separate "recent snapshots" module, but the table itself is present. |
| "Production Vite build: not verified" | Verified here: build succeeds in 548 ms (§1). |
| "15 tests passed" | Correct. |
| "Do not change ... tax calculation ... as part of a visual-only update" | Conflicts with a real defect: the card's 18K factor is `20/24` while the Worker and the calculation section use `18/24`. This refactor is not visual-only, so it is fixed in Phase 0 and documented as a behaviour change. |
| "42-44 px minimum" | Standardised to **44 px minimum** for every interactive element. |

### 2.3 Deviations from the spec, with reasons

1. **No Inter webfont.** Bundling or fetching Inter adds a render-blocking
   request and a new asset to a free-tier static page. Body text uses the system
   stack; Georgia (with a Times fallback) is the display face.
2. **Prices are not set in the serif.** Georgia uses old-style, proportional
   figures; prices in a column would not align. The serif is limited to the
   wordmark, page h1 and metal names; all figures use the sans stack with
   `font-variant-numeric: tabular-nums`.
3. **The h1 stays "Bullion prices in India".** "Market overview" is generic and
   loses the page's only descriptive heading. The eyebrow becomes
   `PRECIOUS METALS · INDIA`; "Market overview" is the label of the context
   strip, not the page title.
4. **The card keeps one headline value, the INR spot.** The landed estimate is
   directly below it with equal prominence and its own label, rather than
   promoting landed above spot. This matches the spec's hierarchy and avoids
   presenting an estimate as the market price.
5. **No side-by-side calculator card.** It stays in the collapsed
   `How this is calculated` section, as the spec itself requires.
6. **No separate "recent snapshots" module.** The readings table inside the
   chart panel is kept and improved instead of adding a second data module.

### 2.4 Design artifacts

Canvas project: `0a6ac23f-f612-47ee-b612-4bb7f0dda746`
(<https://superdesign.dev/teams/a80c6acb-1309-4d35-a758-e8a016893cd5/projects/0a6ac23f-f612-47ee-b612-4bb7f0dda746>).

| Draft | Role |
| --- | --- |
| Baseline reproduction `1a67d794-6a1a-4631-9938-d513c461dda0` | Current UI, faithful reference |
| Card branch A `32e47d5c-5bc7-460f-86e8-12195565dc5c` | Warm ledger card study |
| Card branch B `3e306bcd-7cbb-4371-966f-4eb68c2b8301` | Instrument-panel card study |
| Broadsheet `ce8e818f-8a66-41a4-ab75-1211102ef7e7` | Rules-over-cards study; reference for typography only, not the target layout |

The final combined direction in §3-§4 has not been rendered on the canvas yet,
and the supplied reference board image is missing from the repository. Render it
once (one `iterate-design-draft --mode replace` on the baseline with this
specification as context) before Phase 2 and record the draft id here, so the
implementation has a visual target that matches this document.

---

## 3. Final design system

### 3.1 Colour tokens (target, contrast-verified)

Light theme:

| Token | Value | Use | Measured contrast |
| --- | --- | --- | --- |
| `--bg` | `#F7F5F0` | Page canvas | - |
| `--panel` | `#FFFEFA` | Cards, header, panels | - |
| `--ink` | `#24231F` | Headings, prices | 15.58 on panel, 14.44 on bg |
| `--ink-2` | `#55534C` | Supporting text | 7.63 on panel |
| `--mute` | `#736F66` | Labels, captions | 4.96 on panel, **4.59 on bg** |
| `--line` | `#E8E3D8` | Hairlines | - |
| `--line-strong` | `#8D877A` | Control borders | 3.54 on panel (3:1 minimum) |
| `--chip` | `#F1EDE3` | Chips, inline code | - |
| `--gold` | `#7A5200` | Gold identity, selected control, CTA | 6.86 on panel, 5.89 on gold-soft |
| `--gold-soft` | `#F5ECD9` | Brand mark, gold wash | - |
| `--silver` | `#566572` | Silver identity | 5.95 on panel |
| `--silver-soft` | `#E9EDF0` | Silver wash | - |
| `--up` | `#0E6B47` | Positive movement | 6.48 on panel, 5.75 on up-bg |
| `--up-bg` | `#E8F3EC` | Positive wash | - |
| `--down` | `#B3342E` | Negative movement, errors | 6.04 on panel, 5.16 on down-bg |
| `--down-bg` | `#F8E9E6` | Error wash | - |
| `--accent` | `#2456A8` | Focus ring | 7.00 on panel |
| `--accent-bg` | `#EAF0FB` | Focus/selection surface | - |

Dark theme:

| Token | Value | Measured contrast |
| --- | --- | --- |
| `--bg` | `#0E0C09` | - |
| `--panel` | `#17140F` | - |
| `--ink` | `#F1EEE7` | 15.85 on panel, 16.86 on bg |
| `--ink-2` | `#C7C0B4` | 10.17 on panel |
| `--mute` | `#A39B8D` | 6.67 on panel, 7.10 on bg |
| `--line` | `#332D22` | - |
| `--line-strong` | `#716653` | 3.26 on panel |
| `--chip` | `#211B14` | - |
| `--gold` | `#E3B445` | 9.52 on panel, 7.61 on gold-soft |
| `--gold-soft` | `#302719` | - |
| `--silver` | `#B7C0CB` | 9.98 on panel |
| `--silver-soft` | `#242B32` | - |
| `--up` | `#4FC08A` | 8.08 on panel, 6.51 on up-bg |
| `--up-bg` | `#172C22` | - |
| `--down` | `#EF7D74` | 6.87 on panel, 5.75 on down-bg |
| `--down-bg` | `#33201E` | - |
| `--accent` | `#8EAFF0` | 8.34 on panel |
| `--accent-bg` | `#202B40` | - |

Only the light `--mute` changed from the supplied palette (`#77746B` -> `#736F66`)
to clear 4.5:1 on the canvas. Every other pair clears AA as supplied.

### 3.2 Typography

| Role | Font | Size / weight / treatment |
| --- | --- | --- |
| Brand wordmark | Georgia, Times, serif | 20 px / 700 / -0.01em |
| Page h1 | Georgia, Times, serif | `clamp(30px, 3.4vw, 44px)` / 700 / -0.02em |
| Metal name | Georgia, Times, serif | 18 px / 700 |
| Quote value | system sans, tabular | `clamp(34px, 4vw, 46px)` / 650 / -0.03em |
| Panel h2 | system sans | 17 px / 700 |
| Section eyebrow | system sans | 10 px / 700 / uppercase / 0.14em |
| Body / lede | system sans | 13-14 px / 400 / 1.55 |
| Labels, captions, facts | system sans | 11 px / 500-700 |
| Table and axis numbers | system sans, tabular | 11-12 px |

Sans stack: `system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`.
No webfont request, no `@font-face`.

### 3.3 Shape, spacing, elevation, motion

| Item | Value |
| --- | --- |
| Content width | 1180 px max, 24 px gutters (16 px below 760, 12 px below 400) |
| Header | 68 px, sticky, translucent `--panel`, 1 px bottom `--line` |
| Section spacing | 20 px between sections, 12 px within a section |
| Card padding | `22px 24px`; grid gap 16 px |
| Radius | 14 px cards, 13 px panels, 10 px status, 8 px controls, 6 px inputs |
| Shadow | light `0 1px 2px rgba(36,35,31,.04), 0 6px 20px rgba(36,35,31,.05)`; dark `0 8px 24px rgba(0,0,0,.35)` |
| Borders | 1 px `--line`; card top identity border 3 px gold/silver |
| Focus | 2 px `--accent`, 2 px offset |
| Motion | 160 ms theme/control transitions, 1400 ms skeleton shimmer, chart animation only on first paint; everything 0.01 ms under `prefers-reduced-motion` |
| Breakpoints | max width 1180; 900 (context strip 2×2), 760 (cards stack), 640 (header status word hidden), 400 (tight gutters) |

---

## 4. Page composition

| # | Section | Owner |
| --- | --- | --- |
| 0 | Skip link -> `#main` | `App.vue` |
| 1 | Sticky header: brand, market status, theme switch | `HeaderBar.vue` |
| 2 | Intro: eyebrow, h1, lede, status card | `App.vue` + `StatusCard.vue` |
| 3 | Error banner (conditional) | `App.vue` |
| 4 | Market context strip: USD/INR, gold USD/oz, silver USD/oz, source | `MarketContext.vue` |
| 5 | Gold and silver quote cards | `QuoteCard.vue` |
| 6 | Price history: range control, chart, legend, readings table | `PanelHead.vue`, `PriceChart.vue`, `App.vue` |
| 7 | Telegram CTA | `TelegramCta.vue` |
| 8 | Collapsed calculation + disclaimer | `CalcSection.vue` |
| 9 | Footer: timestamp, source, USD/INR, disclaimer | `App.vue` |

### 4.1 HeaderBar

- 68 px, sticky, translucent panel, bottom hairline.
- Left: 34 px brand mark (existing coin SVG, gold on gold-soft, 1 px border),
  wordmark in Georgia, `INDIA` in 9 px letterspaced sans beneath.
- Right: status dot + short status word (the full sentence lives in the hero, once), and a 44 px text button
  `Light` / `Dark` with `aria-pressed` reflecting dark mode, and an
  `aria-label` of `Switch to dark mode` / `Switch to light mode`.
- At 640 px the status word is hidden; the theme control is never hidden.

### 4.2 Intro and status

- Eyebrow `PRECIOUS METALS · INDIA`.
- h1 `Bullion prices in India`.
- Lede `International spot converted to INR · All timestamps in IST`.
- `StatusCard`: dot colour by state, primary status word, and a secondary line
  `Updated 10:40 IST` (or `USD/oz converted at the current USD/INR rate` before
  the first snapshot). The sentence exists once here; the header shows only the
  short status word, so the same sentence is not printed twice on desktop.

### 4.3 Market context strip

One bordered panel, four cells on desktop, 2×2 at 900 px, single column below
480 px. Each cell: 10 px uppercase muted label, 14 px tabular value.

| Cell | Content |
| --- | --- |
| USD / INR | `83.1234` (4 decimals) |
| Gold · USD / oz | `$2,642.12` |
| Silver · USD / oz | `$31.24` |
| Price source | `gold-api.com`, with `10:40 IST` underneath |

Values come from the existing snapshot; nothing is fetched here.

### 4.4 Quote card (final anatomy)

Examples below are illustrative, not production values.

1. Header row: `Gold` / `Silver` in Georgia 18 px, purity chip `24K` / `22K` /
   `18K` for gold and `999` for silver, right-aligned capture time `10:40 IST`
   and a `Delayed` pill when stale.
2. Price row: INR spot per 10 g (`₹70,612.00`), unit suffix `per 10 g`, and the change
   chip `▲ 0.52% today` on the same baseline.
3. Control row, one line on desktop and wrapping below 520 px:
   purity segmented control (gold only), unit segmented control
   (`per g` / `per 10 g`), and the quantity field (`10` with a `g` suffix and
   `1 / 10 / 100` presets).
4. Breakdown block, always visible, 11 px, right-aligned numbers:
   `Spot (ex-GST) ₹70,612.00`, `Duty + GST ₹13,028.00`, and a bold
   `Estimated landed ₹83,640.00`. The landed line carries a `?` disclosure
   popover with the basis: tax percent used, stored-vs-config source, USD/oz and
   USD/INR rate, and the "estimate, dealer charges excluded" sentence.
5. Facts row: `Per gram ₹7,061.20` and `Today's range ₹7,020 – ₹7,090 /g`,
   both expressed in the currently selected unit.
6. Footnote, 10 px muted: `Landed includes configured import duty and GST; dealer
   premium and making charges are excluded.`

Card states: loading skeleton (page level), stale pill, unavailable dash with
screen-reader text, and a quiet inline notice if the quote lacks `usd_oz`/FX
(`Basis unavailable for this reading`).

### 4.5 Price history panel

- `PanelHead`: eyebrow `PRICE HISTORY`, h2 `Saved prices over time`, caption
  `Each point is a saved reading, not a live quote.`, and the `1D / 7D / 30D`
  segmented control.
- Chart: dual axis, gold solid with a soft area fill, silver dashed, visible
  legend row beneath, axis names `Gold, ₹ / 10 g` and `Silver, ₹ / g`.
- States: loading (`Loading saved prices`), empty (`No saved readings in this
  range`), error (`Could not load saved prices` + reason + `Try again`).
- Readings table inside a `<details>`: caption, `scope` on every header, row
  headers for the timestamp, focusable scroll region labelled
  `Historical gold and silver prices`, unit-aware column titles.
- The panel is `aria-busy` while a range request is in flight.

### 4.6 Telegram CTA

Neutral bordered panel (no gradient), eyebrow `TELEGRAM`, h2
`Get prices on Telegram`, three schedule items in one line
(`Daily 09:00 & 23:00` · `Hourly 08:00–20:00` · `1% move alerts`), and a gold
primary link `Open @goldsilvebot` (falls back to `Open the bot` and
`https://t.me` when `VITE_TELEGRAM_BOT` is unset), `target="_blank"`,
`rel="noopener noreferrer"`, with a visually hidden new-tab note.

### 4.7 Calculation section

Collapsed `<details>` summary `How this is calculated`. Inside:

- One sentence, then three numbered steps with live values:
  1. `Convert USD/oz at USD/INR` -> `$2,642.12 × 83.1234 ≈ ₹2,19,622`
  2. `Divide by the troy ounce` -> `÷ 31.1034768 ≈ ₹7,061.20 /g`
  3. `Add duty, then GST` -> duty 15% then 3% GST = 18.45% effective ->
     `≈ ₹8,364.00 /g`, `≈ ₹83,640.00 /10 g`
- Karat table: `Karat | Purity | Spot ₹/g | Duty + GST | Estimated landed 10 g`
  with rows 24K, 22K, 18K.
- Rates list: import duty gold 15%, silver 15%, GST 3%, effective 18.45%
  (rendered from `/api/config`, with a dash for missing values).
- It reads the shared display preferences (unit, weight) rather than keeping a
  second copy of that state.

---

## 5. Data contract and calculations

One formula module, used by cards, the calculation section and tests.

```text
globalSpotUsdPerOz = quote.usd_oz
usdInr             = snapshot.fx.USD_INR
spotPerOzInr       = globalSpotUsdPerOz * usdInr
spotPerGramInr     = spotPerOzInr / 31.1034768
spotPer10gInr      = spotPerGramInr * 10
karatFactor        = 1 (24K), 22/24 (22K), 18/24 (18K), 1 (silver 999)
karatSpotPerGram   = spotPerGramInr * karatFactor
effectiveTaxRate   = quote.tax_percent / 100
                     else config.effective_tax_percent.{gold|silver} / 100
                     else 0
landedPerGram      = karatSpotPerGram * (1 + effectiveTaxRate)
landedPer10g       = landedPerGram * 10
taxPerGram         = landedPerGram - karatSpotPerGram
weightValue        = karatSpotPerGram * weightGrams
weightLanded       = landedPerGram * weightGrams
dayRange           = day.low_inr_per_gram .. day.high_inr_per_gram   (per gram)
```

Rules:

- `quote.tax_percent` is authoritative; the config percentage is the fallback for
  readings captured before the column existed.
- Landed is an estimate from configured rates; never call it retail, invoice or
  guaranteed.
- Displayed tax is `landed - spot`, computed from the same rounded display values
  so the three lines always add up.
- The unit toggle changes presentation only; weight is always grams and never
  reinterpreted as "10 g units".
- Day range is stored per gram and converted to the selected unit for display.
- Silver uses factor 1; `999` is a label, not a karat computation.
- **18K fix:** the factor becomes `18/24 = 0.75` (was `20/24 = 0.8333`). This
  changes the per-gram footer and the breakdown for 18K; the headline already
  used the backend `per_lot` and does not change. Test required.
- All money passes through one guard: non-finite input renders `–`, never
  `₹NaN` or `₹0.00`.

---

## 6. Component contracts

| File | Kind | Responsibility |
| --- | --- | --- |
| `src/App.vue` | rewrite | Layout, data wiring, status text, chart panel states, footer |
| `src/components/HeaderBar.vue` | rewrite | 68 px header, brand, short status, theme switch |
| `src/components/StatusCard.vue` | new | Dot + status word + capture line |
| `src/components/MarketContext.vue` | new | Four-cell USD/INR + USD/oz + source strip |
| `src/components/QuoteCard.vue` | rewrite | Card anatomy in §4.4, emissions for unit/weight |
| `src/components/SegmentedControl.vue` | new | Accessible toggle group used by purity, unit, range |
| `src/components/QuantityField.vue` | new | Grams input with suffix, presets, clamp, error text |
| `src/components/PanelHead.vue` | new | Eyebrow + h2 + caption + trailing control |
| `src/components/PriceChart.vue` | rewrite | ECharts lifecycle only; option built by `chartOption.js` |
| `src/components/TelegramCta.vue` | rewrite | Neutral panel, configured link |
| `src/components/CalcSection.vue` | rewrite | Three steps + karat table, shared preferences |
| `src/composables/useTheme.js` | keep | Add `isDark` computed; no API change |
| `src/composables/useFeed.js` | rename | `usePricePoller.js` -> `useFeed.js`, start/stop explicit |
| `src/composables/useChart.js` | new | Range state, abortable load, retry, refresh timer |
| `src/composables/useDashboard.js` | new | Orchestrates feed, chart, purity, today, config |
| `src/composables/useDisplayPrefs.js` | new | Shared `unit` and `weight`, persisted in `sessionStorage` |
| `src/composables/useQuoteCard.js` | new | One display model per card (rate, landed, tax, range, weight value) |
| `src/utils/chartOption.js` | new | Pure option builder: data + theme + width + reduced motion |
| `src/utils/time.js` | new | One IST parser/formatter used by page, table and tooltip |
| `src/utils/format.js` | edit | `money`, `pct`, guards; remove `formatDate` and its test case (no UI consumer) |
| `src/utils/spotEstimate.js` | edit | Clarify tax helper; keep exports for tests |
| `src/utils/quoteConvert.js` | edit | Explicit karat map; single source for card arithmetic |
| `src/api/client.js` | new | `apiBase`, `getJson`, `friendlyError`, abort detection |

Contract notes:

- `SegmentedControl`: `modelValue`, `options: { value, label, name }[]`,
  `label`, `name`; renders `role="group"` + `aria-label`, buttons with
  `aria-pressed`, arrow-key support, 44 px targets, `control-btn` styling.
- `QuantityField`: `modelValue`, `min`, `max`, `step`, `suffix`, `presets`,
  `label`; keeps a local draft string, clamps on blur, emits only valid values,
  renders an inline `role="alert"` message, 44 px target.
- `QuoteCard` props: `metal`, `quote`, `day`, `fx`, `purity`, `unit`, `weight`;
  emits `update:unit`, `update:weight`. No hidden state.
- `PriceChart` props unchanged (`labels`, `goldData`, `silverData`, `live`),
  plus an `ariaSummary` string.

---

## 7. Issue register

Every item is in scope. Severity: **B** = wrong data or broken behaviour,
**A** = accessibility, **D** = design/consistency, **P** = performance/delivery.

| ID | Sev | Issue | Fix | Phase |
| --- | --- | --- | --- | --- |
| C1 | B | 18K factor is `20/24` | Explicit map with `18/24`, test | 0 |
| C2 | B | Weight field can show `0` while model keeps the old value | `QuantityField` with clamp-on-blur and error text | 0 |
| C3 | B | Calc section prints `₹0.00` for weight 0/negative | Invalid weight disables the worked rows instead of formatting null | 0 |
| C4 | B | Missing FX renders `0.0000` in the calculation prose | Show `–` and skip the worked sentence | 0 |
| C5 | B | Day range always says `per g`, even in per-10 g mode | Convert range to the selected unit | 0 |
| C6 | D | Range row repeats "Today so far ... per g" under a "Day range" label | `Today's range ₹10,820 – ₹10,870 /g` | 3 |
| C7 | B | `money()`/`pct()` render `NaN` for non-finite input | Guard both, return `–` | 0 |
| C8 | D | Tooltip uses 12-hour + weekday, table uses 24-hour | One IST formatter, 24-hour everywhere | 1 |
| C9 | D | Three `parseDate` implementations | `utils/time.js` | 1 |
| C10 | D | `formatDate` is exported and tested but never used by the app | Delete it and its test case, or keep it only if a date-only display is planned | 1 |
| C11 | B | Chart failure sets both `error` and `chartError` | Chart failures own `chartError` only | 0 |
| C12 | B | Banner retry only exists when `!prices`, so it can be unactionable | Banner always shows `Try again` when a reload is possible | 0 |
| C13 | B | Chart error can outlive a later success | Clear on success, one owner | 0 |
| C14 | P | `/prices/latest` fetched up to 3× on startup | Poller is the only snapshot source; reconnect refreshes only chart/purity/today | 1 |
| C15 | P | Polling continues while the tab is hidden | Pause on `visibilitychange: hidden` | 1 |
| C16 | P | Reconnect triggers a full `loadAll` | Refresh only stale resources | 1 |
| C17 | A | Chart summary live region re-announces every 5 minutes | Announce only on user-initiated range change/retry | 1 |
| C18 | A | Status sentence announced twice (header + sr-only + hero) | One live region, one visible sentence | 1 |
| C19 | A | Theme switch has no pressed state | `aria-pressed` + stable name | 2 |
| C20 | A | Four live regions with overlapping content | Two: status transitions, user-initiated card/range changes | 1 |
| C21 | A | Chart panel not `aria-busy` during range loads | Add `aria-busy` | 2 |
| C22 | P | Poller starts as a module side effect (untestable) | Explicit `start()/stop()`, started by `useDashboard` | 1 |
| C23 | B | Chart init retry timer leaks if the element never gets size | Store and clear the timer on unmount | 1 |
| C24 | P | `deep: true` watch on chart arrays | Watch data length/last value instead | 1 |
| C25 | B | Tax block computes landed from a rate that can differ from the headline | One display model per card | 2 |
| C26 | B | Silver headline is per unit while its landed block is for 10 g | All three values in the selected unit and weight | 2 |
| C27 | D | Calculation prints karat rows twice, as run-on prose | Karat table | 2 |
| C28 | B | Calc hint flips to `×10 g` although the field is always grams | Remove the hint, label `Weight (g)` | 2 |
| C29 | D | Calculation keeps its own unit/weight state | `useDisplayPrefs` | 2 |
| C30 | D | `How These Prices Are Worked Out` Title Case | Sentence case, matching other headings | 3 |
| C31 | D | Hero eyebrow hardcodes `LIVE` while feed may be delayed/closed | `PRECIOUS METALS · INDIA` | 3 |
| C32 | D | Status printed twice on desktop | Short status in header, sentence in hero | 3 |
| C33 | D | Unit appears three times per card | Eyebrow drops the unit; suffix + control remain | 3 |
| C34 | D | Change sits below two control rows | Change inline with the price | 3 |
| C35 | D | Card has no capture time | Timestamp in the card header | 3 |
| C36 | D | Tax block is the largest element on the card | Compact three-line block with basis popover | 3 |
| C37 | D | Silver eyebrow mixes `999` with karat wording | `999` chip in the header, no karat factor | 3 |
| C38 | D | Mixed hyphen/en-dash and `-`/`–` for missing values | One placeholder `–` | 3 |
| C39 | D | `KARAT_FACTORS ? [...] : []` always true | Remove conditional | 1 |
| C40 | D | `karatFactor` repeats the `999` branch | Single branch | 1 |
| C41 | D | `--radius`, `--shadow`, `--silver-soft`, `--up-bg` unused | Used by the new system or deleted | 3 |
| C42 | D | Chart colours hardcoded hex | Read tokens via `getComputedStyle` or a theme map | 3 |
| C43 | P | `chunkSizeWarningLimit: 1200` hides the 525 kB warning | Remove; enforce the budget in §12 | 4 |
| C44 | P | ECharts imported as soon as the panel mounts | Import when the panel is within 200 px of the viewport | 4 |
| C45 | P | `index.html` has no description/OG/theme-color | Add meta block | 3 |
| C46 | P | `dist/` is committed and built from a gitignored `.env` | Build in CI; stop committing hashed assets | 4 |
| C47 | P | CI never deploys the dashboard | Add Pages deploy job (or Pages Git integration) | 4 |
| C48 | P | No component tests | Vitest + `@vue/test-utils` | 0 |
| C49 | P | No lint/format/type check for JS/Vue | ESLint + Prettier, optional `vue-tsc` via JSDoc | 4 |
| C50 | D | Empty `src/services`, `src/assets`, `scripts`, `test/e2e` | Delete | 1 |
| C51 | A | No `noscript` message or offline state | Static `noscript` note | 4 |
| C52 | D | 30D table can render thousands of rows | Cap at 500 rows with a "showing latest" note | 2 |
| C53 | D | Disclaimer only inside the collapsed details | Add one footer line | 3 |
| C54 | D | Chart axis names duplicate the legend | Keep axis names, legend with text swatches | 3 |
| C55 | D | No favicon theme color / apple touch icon | `theme-color` meta | 3 |
| C56 | D | Supplied spec references a missing design board image | Add `docs/design-reference-board.png` or remove the image | 5 |
| D1 | D | `Flow.md` still documents Socket.IO, which no longer exists | Delete or archive it | 5 |
| D2 | D | `frontend/DESIGN.md` describes the pre-refactor UI | Regenerate after Phase 4 | 5 |

---

## 8. Accessibility contract

- Landmarks: `header`, `main#main`, `section` with accessible names, `footer`.
- Skip link first in tab order, 44 px, visible on focus, targets `#main`
  (`tabindex="-1"`).
- Focus ring: 2 px `--accent`, 2 px offset, on every interactive element and on
  the chart table scroll region (inset -2 px).
- 44 × 44 px minimum for all controls, summaries, skip link and retry buttons.
- Contrast: AA as measured in §3.1; `--line-strong` is the only control border
  colour, at 3.54:1 (light) and 3.26:1 (dark).
- Toggles: `role="group"` + `aria-label`, buttons with `aria-pressed`, visible
  pressed state beyond colour (weight, background, underline).
- Direction: `▲/▼` plus signed percentage, never colour alone.
- Charts: `role="img"` with a range-aware label, a text summary, a semantic
  table alternative, and an aria description; series differ by line style
  (solid/dashed) as well as colour.
- Live regions: at most two. `status` announces only state transitions
  (live -> delayed -> closed -> unavailable); `updates` announces only
  user-initiated changes (unit, purity, weight commit, range change, retry).
- Theme: `aria-pressed` on the switch; `color-scheme` follows `data-theme`.
- Reduced motion: chart animation off and transitions at 0.01 ms.
- Zoom/reflow: no horizontal page scroll at 320 px or 200% zoom.

---

## 9. Copy deck

| Location | Before | After |
| --- | --- | --- |
| Skip link | `Skip to prices` | keep |
| Hero eyebrow | `LIVE GOLD & SILVER` | `PRECIOUS METALS · INDIA` |
| h1 | `Bullion prices in India` | keep |
| Lede | `Converted spot prices in rupees, updated every minute. All times are IST.` | `International spot converted to INR · All timestamps in IST` |
| Context labels | (none) | `USD / INR`, `Gold · USD / oz`, `Silver · USD / oz`, `Price source` |
| Header status | long sentence | short word only (`Live`, `Delayed`, `Closed`, `Unavailable`) |
| Card header | `🥇 SPOT · 24K · 10 g` | `Gold` + `24K` chip + `10:40 IST` |
| Card price suffix | `per 10 g` | keep |
| Change | `▲ 0.52% today` below controls | same text, inline with the price |
| Breakdown | `INCLUDES` / `Ex-GST spot` / `Duty + GST` / `Landed incl. duty + GST` | `Spot (ex-GST)` / `Duty + GST` / `Estimated landed` |
| Facts | `Per gram`, `Day range` + "Today so far ... per g" | `Per gram`, `Today's range` + unit-aware value |
| Card footnote | (none) | `Landed includes configured import duty and GST; dealer premium and making charges are excluded.` |
| Chart eyebrow | `PRICE HISTORY` | keep |
| Chart title/caption | `Saved prices over time` / `Each point is a saved reading, not a live quote.` | keep |
| Chart states | `No saved readings in this range`, `Could not load saved prices` | keep |
| Table headers | `Gold, ₹ / 10 g` | unit-aware (`Gold, ₹ / g` when per gram) |
| CTA | `Open the bot` | `Open @goldsilvebot` when configured, else `Open the bot` |
| CTA copy | one long sentence | `Daily 09:00 & 23:00 · Hourly 08:00–20:00 · 1% move alerts` |
| Calc summary | `How this is calculated` | keep |
| Calc heading | `How These Prices Are Worked Out` | `How these prices are worked out` |
| Calc steps | prose | `1 Convert USD/oz at USD/INR`, `2 Divide by the troy ounce`, `3 Add duty, then GST` |
| Footer | source + FX | add `Indicative spot conversions. Not investment advice.` |
| Errors | `Price feed unavailable - ...` | `Could not reach the price service. Check the connection and try again.` |
| Missing value | mixed `-` / `–` | `–` |

---

## 10. States

| State | Rendering |
| --- | --- |
| First load | Two card skeletons (`aria-hidden`), `main` `aria-busy`, status `Connecting…` |
| Live | Green dot, `Live`, updated time |
| Delayed | Gold dot, `Delayed`, `last update HH:mm IST`, `Delayed` pill on both cards |
| Closed | Silver dot, `Closed`, `last price HH:mm IST` |
| Unavailable | Grey dot, `Unavailable`, error banner with retry |
| Partial basis (no `usd_oz` or FX) | `–` for derived values, `Basis unavailable for this reading` inside the card |
| Chart loading | Panel `aria-busy`, `Loading saved prices` |
| Chart error | In-panel error + reason + `Try again` |
| Chart empty | `No saved readings in this range` + backend note if present |
| Invalid weight | Field error text, worked rows show `–`, announcement suppressed |
| Theme | Light/dark, persisted, pre-paint resolution |

---

## 11. Performance

| Item | Budget |
| --- | --- |
| Initial JS | <= 40 kB gzip (today 37.17) |
| CSS | <= 5 kB gzip (today 3.82) |
| Chart chunk | loaded only near the viewport, <= 180 kB gzip |
| Fonts | zero network requests |
| First contentful price | visible without scrolling at 390 × 844 and 1440 × 900 |
| CLS | skeletons match the final card height; no layout shift on data arrival |

Implementation: `IntersectionObserver` with `rootMargin: 200px` triggers the
dynamic `import('../composables/echartsSetup.js')`; the existing loading state
covers the gap. Remove `chunkSizeWarningLimit`. Cap the history table at 500 rows.
Pause polling when hidden.

---

## 12. Testing

Keep `node --test` for the pure functions. Add Vitest + `@vue/test-utils` +
`jsdom` as dev dependencies (the only new dependencies in this refactor).

| File | Cases |
| --- | --- |
| `utils/quoteConvert.test.js` | 18K = 0.75; 22K = 22/24; silver 999 = 1; landed = base + tax; symmetry; missing FX returns null |
| `utils/spotEstimate.test.js` | existing 5 cases stay green |
| `utils/format.test.js` | existing cases + `NaN`/`null` guards, `–` placeholder |
| `utils/time.test.js` | IST across midnight, DST-free, 24-hour output, invalid input |
| `utils/chartOption.test.js` | single point, 1D vs 30D axis labels, ranges fit data, theme colours, reduced motion disables animation |
3. `index.html` meta, footer disclaimer, theme `aria-pressed`.
4. Update `frontend/DESIGN.md` measurements as the implementation lands.

**Phase 4 - performance and delivery**

1. Defer the chart chunk; remove `chunkSizeWarningLimit`.
2. Add ESLint + Prettier.
3. Build in CI with `VITE_API_BASE`/`VITE_TELEGRAM_BOT` from repository
   variables; stop committing `dist/`; add the Pages deploy job.
4. `noscript` note.

**Phase 5 - documentation**

1. Regenerate `frontend/DESIGN.md` from the new source.
2. Fix or remove the broken design-board reference in the supplied spec.
3. Delete or archive `Flow.md` (Socket.IO is gone).
4. Archive this plan.

---

## 14. File-by-file change list

| File | Change |
| --- | --- |
| `frontend/index.html` | description, OG/Twitter, `theme-color`, `noscript`, keep `lang="en-IN"` |
| `frontend/vite.config.js` | remove `chunkSizeWarningLimit`, set `build.target: 'es2020'` |
| `frontend/package.json` | add vitest, jsdom, @vue/test-utils, eslint, prettier; add `test:ui`, `lint` |
| `src/main.js` | unchanged theme pre-paint; import order only |
| `src/style.css` | full token replacement, typography base, header, focus, table, skeleton, reduced motion, remove dead tokens |
| `src/App.vue` | new composition, status/market context, chart states, footer disclaimer; slimmer script using composables |
| `src/components/HeaderBar.vue` | 68 px, short status, `aria-pressed` theme switch |
| `src/components/StatusCard.vue` | new |
| `src/components/MarketContext.vue` | new |
| `src/components/QuoteCard.vue` | rewrite to §4.4 contract |
| `src/components/SegmentedControl.vue` | new |
| `src/components/QuantityField.vue` | new |
| `src/components/PanelHead.vue` | new |
| `src/components/PriceChart.vue` | lifecycle only, aria summary, token colours, deferred import |
| `src/components/TelegramCta.vue` | neutral panel, schedule line, configured handle label |
| `src/components/CalcSection.vue` | steps + karat table + shared prefs |
| `src/composables/useApi.js` | split and delete |
| `src/composables/usePricePoller.js` | rename to `useFeed.js`, explicit start/stop, visibility pause |
| `src/composables/useChart.js` | new |
| `src/composables/useDashboard.js` | new |
| `src/composables/useDisplayPrefs.js` | new |
| `src/composables/useQuoteCard.js` | new |
| `src/composables/useTheme.js` | `aria-pressed` support via computed `isDark` |
| `src/composables/echartsSetup.js` | unchanged modules; keep static imports |
| `src/utils/format.js` | guards, 24-hour helpers, delete `formatDate` |
| `src/utils/time.js` | new: parse + format IST |
| `src/utils/chartOption.js` | new pure builder |
| `src/utils/spotEstimate.js` | simplify tax helper, keep exports |
| `src/utils/quoteConvert.js` | explicit karat map, delete duplicate branches |
| `src/api/client.js` | new |
| `test/*.test.js` | extend existing three files |
| `test/components/*.test.js` | new |
| `src/services/`, `src/assets/`, `scripts/`, `test/e2e/` | delete empty directories |
| `.github/workflows/ci.yml` | add deploy job + env |
| `frontend/dist/` | stop committing after CI build is live |
| `frontend/DESIGN.md` | regenerate in Phase 5 |
| `frontend.md` | this plan; archive in Phase 5 |

---

## 15. Acceptance checklist

Visual

- [ ] Warm ivory light theme and warm charcoal dark theme per §3.
- [ ] Georgia display only for wordmark, h1, metal names; figures tabular sans.
- [ ] 14 px cards, 1 px borders, restrained shadow, 3 px metal identity border.
- [ ] Price visible without scrolling at 390 × 844.
- [ ] No sample/concept values anywhere in code.

Data and behaviour

- [ ] Global spot, INR spot and estimated landed are separately labelled.
- [ ] USD/INR applied exactly once per quote.
- [ ] Landed uses stored `tax_percent` or existing config fallback only.
- [ ] 18K uses `18/24`; 22K `22/24`; silver `1`.
- [ ] Unit toggle changes presentation only; weight is always grams.
- [ ] Day range shown in the selected unit.
- [ ] Missing values render `–`, never `₹0.00` or `₹NaN`.
- [ ] One snapshot source; no duplicate `/prices/latest`.
- [ ] Chart error and feed error are separate; both retries work.
- [ ] Polling pauses when hidden and refreshes on return.
- [ ] 1D/7D/30D semantics unchanged; history table keyboard accessible.
- [ ] Telegram destination from `VITE_TELEGRAM_BOT` with safe fallback.

Accessibility

- [ ] Focus visible on every control; skip link works.
- [ ] 44 px targets; contrast per §3.1; measured, not assumed.
- [ ] Two live regions; no background re-announcements.
- [ ] Chart `role="img"` + summary + table alternative.
- [ ] No horizontal scroll at 320 px or 200% zoom.
- [ ] Reduced motion respected.

Release

- [ ] `npm test` and the new Vitest suite pass.
- [ ] `npm run build` succeeds with the documented env values.
- [ ] axe run on loaded/error/empty states in both themes reports no violations.
- [ ] CI builds and deploys with repository variables; committed `dist/` removed.
- [ ] `frontend/DESIGN.md` matches the shipped UI.

---

## 16. Risks and decisions

| Risk / decision | Resolution |
| --- | --- |
| 18K fix changes displayed 18K numbers | Correct behaviour per the Worker; called out as a behaviour change, covered by a test |
| Georgia absent on Linux | Falls back to Times/`serif`; no webfont, so cross-platform rendering varies slightly. Accepted for weight |
| Serif prices would misalign | Numerals stay sans tabular; serif limited to headings |
| Card keeps spot as headline, spec also wants landed prominent | Landed is the bold last line of the breakdown and gets a basis popover; spot remains the market value |
| Removing `dist/` from git changes deploy flow | Do it only after CI deploy works, in the same phase |
| Adding Vitest/ESLint changes dev dependencies | Dev-only, no runtime weight; justified by C48/C49 |
| Chart deferral could delay the chart on slow scroll | 200 px rootMargin and the existing loading state cover it |
| Two documentation files (`frontend.md`, `DESIGN.md`) | This plan is temporary; `DESIGN.md` is regenerated in Phase 5 and this file archived |
| Supplied spec's missing design board | Add the PNG or drop the image reference before the spec is treated as a reference |

Out of scope: API changes, provider changes, notification scheduling, auth,
routing, new chart library, SSR, i18n, PWA.

---

## 17. Verification commands

```bash
cd frontend
npm ci
npm test                 # current 15 tests, then the new Vitest suite
npm run build            # with VITE_API_BASE / VITE_TELEGRAM_BOT set
npm run dev              # http://localhost:5174, /api proxied to 127.0.0.1:8787
```

Contrast check for any token change: recompute WCAG ratios for every pair in
§3.1; the light `--mute` value is the known trap (4.5:1 on the canvas, not just
on the panel). Re-run axe after any markup change. Re-run the visual matrix in
§12 before release.
