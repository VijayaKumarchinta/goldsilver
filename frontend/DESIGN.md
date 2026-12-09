# Frontend design

The dashboard is a single read-only page (`frontend/`) that shows converted gold
and silver prices in rupees. This document is the design and UI contract for that
page: layout, tokens, typography, components, controls, copy, states and
accessibility. It describes what is in the code today.

Related documents:

- `README.md` - setup, commands, environment variables and deployment.
- `ARCHITECTURE.md` - Worker schedule, data model, HTTP surface, and the original
  build plan (section 9 is historical; this file is the current UI contract).
- `frontend/src/style.css` - the token source of truth. If a value here and a
  value there disagree, the CSS wins and this document is the bug.

---

## 1. Experience model

| Item | Current answer |
| --- | --- |
| Audience | Indian retail buyers checking a landed price, Telegram subscribers, people verifying a forwarded price |
| Job | Read today's price for a purity and a weight, confirm when it was captured, trust the number |
| Interaction | Read-only. No accounts, no forms that change server state, no navigation |
| Devices | Phone first (works at 320 px), then tablet and desktop up to 1180 px content width |
| Themes | Light and dark, chosen by system preference or the header toggle |

Reading order, top to bottom. Every visible section exists for one of the three
jobs above; nothing on the page is promotional except the Telegram panel.

| # | Section | Owner |
| --- | --- | --- |
| 1 | Sticky header: brand, short status word, theme toggle | `src/components/HeaderBar.vue` |
| 2 | Intro: eyebrow, h1, lede, StatusCard | `src/App.vue` + `src/components/StatusCard.vue` |
| 3 | Feed error banner (conditional) | `src/App.vue` |
| 4 | Market context strip: USD/INR, gold USD/oz, silver USD/oz, source | `src/components/MarketContext.vue` |
| 5 | Gold and silver KPI cards (or skeletons) | `src/components/QuoteCard.vue` |
| 6 | Price history panel: PanelHead, range switch, chart, legend, data table | `src/App.vue` + `src/components/PriceChart.vue` + `src/components/PanelHead.vue` |
| 7 | Telegram call to action | `src/components/TelegramCta.vue` |
| 8 | Collapsed calculation and disclaimer | `src/App.vue` + `src/components/CalcSection.vue` |
| 9 | Footer: capture time, source, USD/INR, disclaimer | `src/App.vue` |

---

## 2. Page template

```
+------------------------------------------------------------------+
| [mark] Bullion Desk   ● Live    [Dark·aria-pressed]             |  sticky, 68px
|        INDIA                                                     |
+------------------------------------------------------------------+
| PRECIOUS METALS · INDIA                   +--------------------+ |
| Gold & silver prices in India             | ● Live             | |  intro row
| International spot converted to INR ·     |   Updated 10:40 IST | |
| All timestamps in IST.                    +--------------------+ |
| +-------------------------+ +------------------------------+ |
| | [3px gold top border]   | | [3px silver top border]      | |
| | Gold        24K  10:40  | | Silver       999  10:40     | |
| | ₹ 1,08,513.28 per 10 g | | ₹ 1,287.03 per 10 g         | |  KPI grid
| | Unit  per g | per 10 g  | | Unit  per g | per 10 g       | |  2 up >= 760px
| | Weight [10] grams       | | Weight [10] grams            | |
| | ▲ 0.52% today           | | ▲ 0.52% today                | |
| | Spot (ex-GST) ...       | | Spot (ex-GST) ...            | |
| | Duty + GST ...          | | Duty + GST ...               | |
| | Estimated landed ...    | | Estimated landed ...         | |
| | Per gram / Today's range| | Per gram / Today's range     | |
| | [24K][22K][18K]        | |                              | |
| | Landed includes...      | | Landed includes...           | |
| +-------------------------+ +------------------------------+ |
| +----------------------------------------------------------------+
| | PRICE HISTORY                        [1D][7D][30D]           |
| | Saved gold and silver prices                                |
| | Each point is a saved reading, not a live quote.             |
| |                     (chart, ~340px)                          |
| | Gold (₹ per 10 g)            Silver (₹ per g)                |
| | v View these readings as a table                             |
| +----------------------------------------------------------------+
| +----------------------------------------------------------------+
| | TELEGRAM                                    [Open bot →]     |  CTA
| | Get prices on Telegram                                       |
| +----------------------------------------------------------------+
| > How these prices are worked out                                |  collapsed
+------------------------------------------------------------------+
| Last update ... IST   source · USD/INR ...   Indicative...      |  footer
+------------------------------------------------------------------+
```

`Rs` in the sketch stands for `₹`; the real output always uses the symbol.

Responsive rules, as implemented:

| Breakpoint | Change |
| --- | --- |
| Above 760 px | Cards two-up; chart header and CTA stay horizontal; page gutters 24 px; content max 1180 px |
| 760 px and below | Cards stack; chart header and CTA stack; main padding `20px 14px 24px`; footer gutters 14 px |
| 640 px and below | Header status word hidden; header gutters 16 px; brand 16 px; table cell padding 12 px; brand small hidden |
| 400 px and below | Header gutters 12 px, tighter header gap, brand allowed to shrink, icon-btn full width |
| 480 px and below | Market context grid collapses to single column |

---

## 3. Visual language

- **Quiet terminal.** Warm ivory/cream light theme, warm charcoal dark theme,
  neutral panels, hairlines and weight carry the hierarchy. Colour is reserved for
  direction (up/down), metal identity (gold or silver) and failure.
- **Numbers first.** Prices are the largest text on the page; chrome stays at
  10-13 px. There is one display size per context, no decorative type.
- **Hairline, not shadow.** Surfaces are separated by 1 px borders. The only
  shadow is a restrained lift on cards (`--shadow`).
- **No imagery.** Brand mark and chart icons are inline SVG; there are no photos,
  illustrations or icon fonts.
- **Status is never colour alone.** Every state also has a word or a glyph.

---

## 4. Design tokens

Tokens live in `frontend/src/style.css` on `:root` (light) and
`[data-theme="dark"]`. Components must use them rather than literal colours; the
chart series reads tokens via `chartLineColors()` in `utils/chartOption.js`.

### Colour

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--bg` | `#F7F5F0` | `#0E0C09` | Page background, inactive control surface |
| `--panel` | `#FFFEFA` | `#17140F` | Cards, panels, header, active toggle surface |
| `--ink` | `#24231F` | `#F1EEE7` | Headings, prices, primary text |
| `--ink-2` | `#55534C` | `#C7C0B4` | Secondary text, facts values, body copy in panels |
| `--mute` | `#736F66` | `#A39B8D` | Captions, labels, eyebrows that are not accented |
| `--line` | `#E8E3D8` | `#332D22` | Hairlines and dividers |
| `--line-strong` | `#8D877A` | `#716653` | Form-control borders, 3:1 against their surface |
| `--chip` | `#F1EDE3` | `#211B14` | Inline code chips, skeleton bars |
| `--gold` | `#7A5200` | `#E3B445` | Gold accent text, eyebrows, gold card border, stale pill |
| `--gold-soft` | `#F5ECD9` | `#302719` | Brand mark wash, stale pill background |
| `--silver` | `#566572` | `#B7C0CB` | Silver card border |
| `--silver-soft` | `#E9EDF0` | `#242B32` | Silver-tinted wash |
| `--up` | `#0E6B47` | `#4FC08A` | Positive change, live status dot |
| `--up-bg` | `#E8F3EC` | `#172C22` | Positive wash |
| `--down` | `#B3342E` | `#EF7D74` | Negative change, error banner text and border |
| `--down-bg` | `#F8E9E6` | `#33201E` | Error banner surface |
| `--accent` | `#2456A8` | `#8EAFF0` | Focus ring |
| `--accent-bg` | `#EAF0FB` | `#202B40` | Table row hover |

Every text pair above clears 4.5:1 on its own surface (verified in `test/tokens.test.js`);
`--line-strong` exists because `--line` is too faint for a 3:1 control boundary.

### Shape

| Token / rule | Value |
| --- | --- |
| Card radius | 14 px (`border-radius: 14px`) |
| Panel radius | 11 px |
| Status card, error banner | 10 px |
| Button, toggle group, MarketContext | 8 px |
| Input, small chip button, QuantityField preset | 6 px |
| Segmented option inside its track | 5 px |
| Pills (`Delayed`) | 999 px |
| Card metal edge | 3 px top border, gold or silver |
| Hairline | 1 px `--line`; 1.5 px on the header bottom and table rows |
| Focus ring | 2 px `--accent`, offset 2 px (inset -2 px inside scroll regions) |

### Spacing

| Context | Value |
| --- | --- |
| Page max width | 1180 px |
| Main padding | `28px 24px 40px`; `20px 14px 24px` at 760 px |
| Vertical rhythm | 16 px between sections (14 px on mobile) |
| Card padding | `22px 24px`, 12 px internal gap |
| Panel head | `17px 18px 13px` |
| Header height | 68 px |
| Minimum target | 44 x 44 px for every control, summary and skip link |

### Motion

| Element | Timing |
| --- | --- |
| Body background/colour | 160 ms ease |
| Icon button hover | 160 ms |
| Skeleton shimmer | 1400 ms, opacity 0.65 to 1 |
| Chart first paint | ECharts animation, disabled when `prefers-reduced-motion: reduce` |
| Global reduced motion | All animations and transitions reduced to 0.01 ms |

---

## 5. Typography

- Family: `system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`
  (`--font-sans`). No webfont is loaded; the chart repeats the same stack inline.
- Display face: `Georgia, "Times New Roman", serif` for the wordmark, page h1,
  and metal names in cards. All figures use the sans stack with
  `font-variant-numeric: tabular-nums`.
- Weights: 600, 650, 700, 750, 800. No italics except the tabular treatment
  inside chart axis names.

| Role | Size / weight / tracking |
| --- | --- |
| Brand wordmark | Georgia 20 px / 700 / -0.01em |
| Page h1 | Georgia `clamp(25px, 3vw, 34px)` / 720 / -0.04em |
| Metal name (card) | Georgia 18 px / 700 / -0.01em |
| KPI value (card) | `clamp(36px, 4.2vw, 48px)` / 650 / -0.03em |
| Panel h2 (chart) | 17 px / 750 / -0.02em |
| CTA h2 | 19 px / 750 / -0.02em |
| Lede | 13 px / 400, `--mute` |
| Body and control labels | 12-13 px / 400-650 |
| Facts labels, captions | 11 px / 400-750 |
| Eyebrow, table head | 11 px / 700-800, uppercase, 0.12em tracking |
| Context labels | 10 px / 700, uppercase, 0.1em tracking |

Number formats: `money()` renders `₹` with `en-IN` grouping and two decimals
(`₹1,08,513.28`); chart axis labels drop decimals; `pct()` renders
`▲ 0.52%` / `▼ 0.31%` with the arrow carrying direction.

---

## 6. Components

| Component | File | Role | Props |
| --- | --- | --- | --- |
| App shell | `src/App.vue` | Page layout, data wiring, status copy, chart panel, footer | none (calls `useDashboard()` + `useChart()`) |
| HeaderBar | `src/components/HeaderBar.vue` | Sticky brand bar, short status word, `aria-pressed` theme toggle | `marketStatus` (String, required) |
| StatusCard | `src/components/StatusCard.vue` | Dot + status word + capture time / fallback | `status`, `tone`, `capturedAt` |
| MarketContext | `src/components/MarketContext.vue` | Four-cell USD/INR + USD/oz + source strip | `usdInr`, `goldUsdOz`, `silverUsdOz`, `source`, `capturedAt` |
| QuoteCard | `src/components/QuoteCard.vue` | Metal KPI card with controls and tax breakdown | `metal`, `quote`, `day`, `fx`, `purity`, `capturedAt` |
| PriceChart | `src/components/PriceChart.vue` | Dual-axis ECharts line chart, legend, empty state | `labels`, `goldData`, `silverData` |
| TelegramCta | `src/components/TelegramCta.vue` | Bot promotion and outbound link | none; reads `VITE_TELEGRAM_BOT` |
| CalcSection | `src/components/CalcSection.vue` | Worked-example explainer with its own controls | `gold`, `fx`, `goldTaxPercent`, `config` |
| PanelHead | `src/components/PanelHead.vue` | Eyebrow + h2 + caption + trailing control slot | `eyebrow`, `title`, `caption` |
| SegmentedControl | `src/components/SegmentedControl.vue` | Accessible toggle group (purity, unit, range) | `modelValue`, `options`, `label`, `name` |
| QuantityField | `src/components/QuantityField.vue` | Grams input with suffix, presets, clamp, error | `modelValue`, `min`, `max`, `step`, `suffix`, `presets`, `label` |

### HeaderBar

- Left: 34 px rounded brand mark (inline coin SVG with the crosshair) and the
  wordmark `Bullion Desk` with `India` in 9 px letterspaced caps beneath.
- Right: a short status pill (dot + word) showing `Live`, `Delayed`, `Closed`,
  `Connecting…` or `Unavailable` — never the full sentence — and a 44 px
  bordered button showing a sun or moon icon plus `Light` / `Dark`.
- The theme button has `aria-pressed` reflecting the current theme and an
  `aria-label` of `Switch to light mode` / `Switch to dark mode`.
- The header is sticky, 68 px tall, translucent `--panel` with a 14 px blur and a
  1 px bottom hairline. The status pill is hidden at 640 px.

### StatusCard

- A 200 px min-width status card with a dot (colour by tone: green = live,
  gold = delayed, silver = closed, muted = unknown), the full status sentence
  (bold 12 px), and a secondary line with the capture time or the fallback
  `USD/oz converted at the current rate`.
- The sentence here is the one visible sentence; the header shows only the short
  word, so the same sentence is not printed twice on desktop.

### MarketContext

- A four-cell bordered strip: USD/INR (4 decimals), Gold · USD/oz (`$` + grouping),
  Silver · USD/oz (`$` + grouping), and Price source with capture time underneath.
- 2×2 grid at 900 px, single column below 480 px.

### QuoteCard

Anatomy, in DOM order: header (metal name in Georgia, purity chip, capture time,
stale pill), price row (headline value + unit suffix + change inline), control row
(purity segmented control for gold, unit segmented control, quantity field), tax
block (three lines: Spot (ex-GST), Duty + GST, Estimated landed), facts row (Per
gram, Today's range), and footnote.

- Header: `Gold` / `Silver` in Georgia 18 px, purity chip `24K` / `22K` / `18K`
  for gold and `999` for silver, right-aligned capture time `10:40 IST` and a
  `Delayed` pill when stale.
- Price: INR spot per the selected unit (`₹70,612.00`), unit suffix `per 10 g` or
  `per g`, and the change chip `▲ 0.52% today` on the same baseline.
- Control row, one line on desktop and wrapping below 520 px:
  purity segmented control (gold only), unit segmented control
  (`per g` / `per 10 g`), and the quantity field (`10` with a `g` suffix and
  `1 / 10 / 100` presets).
- Tax block, always visible, 11 px, right-aligned numbers:
  `Spot (ex-GST) ₹70,612.00`, `Duty + GST ₹13,028.00`, and a bold
  `Estimated landed ₹83,640.00`. The landed line is separated by a dashed hairline.
- Facts row: `Per gram ₹7,061.20` and `Today's range ₹7,020 – ₹7,090 /g`,
  both expressed in the currently selected unit.
- Footnote, 10 px muted: `Landed includes configured import duty and GST; dealer
  premium and making charges are excluded.`

Card states: loading skeleton (page level), stale pill, unavailable dash with
screen-reader text, and a quiet inline notice if the quote lacks `usd_oz`/FX
(`Basis unavailable for this reading`).

### PriceChart

- Loaded only when a chart exists AND the chart is within 200 px of the viewport
  (IntersectionObserver). The ECharts module is imported dynamically so the 525 KB
  (177 KB gzip) chart bundle stays out of the first paint.
- Dual y-axis: gold in rupees per 10 g on the left with a soft area gradient,
  silver in rupees per g on the right as a dashed line. Series and axis colours
  are read from tokens via `chartLineColors()`.
- Time x-axis shows `HH:mm` for spans up to 36 hours and `DD Mmm` beyond that;
  dashed split lines, no split lines on the x-axis.
- Symbol dots appear only when a series has 15 points or fewer.
- Axis insets: rebuilt on resize to keep the plot area usable on phones.
- Legend: a visible row under the plot (`Gold (₹ per 10 g)` solid swatch,
  `Silver (₹ per g)` dashed swatch), not ECharts' own legend.
- Empty state: chart icon plus `No historical data yet`.
- Tooltip: light/dark styled panel, `{weekday}, {DD} {Mon}, {HH:mm} IST` heading,
  gold and silver values with thousands separators.

### TelegramCta

- Neutral bordered panel (no gradient), eyebrow `TELEGRAM`, h2 `Get prices on Telegram`,
  one line with schedule (`Daily 09:00 & 23:00 · Hourly 08:00–20:00 · 1% move alerts`),
  and a dark filled 44 px button `Open the bot →`.
- Link: `https://t.me/{VITE_TELEGRAM_BOT}?start=web`, `target="_blank"`,
  `rel="noopener noreferrer"`, with a visually hidden new-tab note. Falls back to
  `https://t.me` when the username is unset.

### CalcSection

- Lives inside the page-level `<details>` summary `How these prices are worked out`.
- Contains the step-by-step worked example (three numbered steps with live values),
  a gold karat table (24K/22K/18K with purity, spot, duty+GST, landed 10g),
  a current-rates note, and shared prefs via SegmentedControl + QuantityField.

---

## 7. Controls and fields

| Control | Behaviour | Accessibility |
| --- | --- | --- |
| Unit toggle (card) | Switches the displayed rate between per gram and per 10 g; does not change the stored weight | Named group, `aria-pressed`, 44 px, announcement on click |
| Karat switch (gold card) | Switches gold between 24K, 22K, 18K; 24K is the converted spot | Named group, `aria-pressed`, 44 px minimum |
| Weight input (card) | Grams, `min=0.1`, `step=0.1`, default 10; updates the tax block and the announcement | `<label for>`, `aria-describedby` hint, 44 px, error text with `role="alert"` |
| Range switch (chart) | `1D`, `7D`, `30D`; refetches the range and rebuilds the chart | Named group, `aria-pressed`, each button has an extra visually hidden name |
| Unit radios (calculation) | Per gram / per 10 g for the worked example only | Native fieldset and legend, real `<label for>` |
| Weight input (calculation) | Grams for the worked example | `<label for>`, 44 px |
| Theme toggle | Light/dark, persisted, `aria-pressed` | `aria-label` changes with state |
| Details summaries | Chart table and calculation; 44 px rows | Native `<details>`/`<summary>`, no custom keyboard handling |

Fields share one visual recipe: `--line-strong` 1 px border, 6 px radius,
44 px minimum height, `--bg` surface, `--ink` text, and the global focus ring.

---

## 8. Content and copy

### Rules

- Rupees only, `en-IN` grouping, two decimals, always the `₹` symbol.
- Times are IST. Body and table copy use 24-hour (`formatDateTime`,
  `formatTime`); the chart tooltip is the one 12-hour exception.
- Say "spot", "saved reading" and "landed". Never call a saved reading "live",
  and never call the converted spot price "landed".
- Always show the capture time next to a price.
- No predictions, no recommendations, no "buy now" framing, no urgency copy.
- Numbers are described as indicative; dealer premiums and making charges are
  explicitly out of scope.

### Status wording (`statusText` in `src/App.vue`)

| Condition | Text |
| --- | --- |
| No snapshot yet, request in flight | `Connecting…` |
| No snapshot, request finished | `Prices unavailable` |
| Feed stale | `Delayed · last update {HH:mm} IST` |
| Market open, feed fresh | `Live` |
| Market closed, feed fresh | `Market closed · last price {HH:mm} IST` |

The full sentence lives in the StatusCard; the header shows only the short word.

### Fixed strings

| Location | Text |
| --- | --- |
| Skip link | `Skip to prices` |
| Intro eyebrow | `PRECIOUS METALS · INDIA` |
| h1 | `Gold & silver prices in India` |
| Lede | `International spot converted to INR · All timestamps in IST.` |
| Status card detail | `Updated {HH:mm} IST`, or `USD/oz converted at the current rate` before data |
| Error banner action | `Try again` |
| Chart eyebrow / title / caption | `PRICE HISTORY` / `Saved gold and silver prices` / `Each point is a saved reading, not a live quote.` |
| Chart error | `Could not load saved prices` + service message + `Try again` |
| Chart empty | `No saved readings in this range` + note or `Readings appear once the backend records them.` |
| Chart table | `View these readings as a table`; columns `Date and time (IST)`, `Gold, ₹ / 10 g`, `Silver, ₹ / g` |
| Telegram | `TELEGRAM` / `Get prices on Telegram` / `Open the bot` |
| Calculation summary | `How these prices are worked out` |
| Disclaimer (calc) | `Prices are indicative spot conversions. Dealer premiums, making charges and local taxes vary. They are information, not investment advice.` |
| Footer | `Last update {date} IST`, `Waiting for the price feed`, `{source} · USD/INR {rate}`, `Indicative spot conversions. Not investment advice.` |

---

## 9. States

| State | Rendering |
| --- | --- |
| Initial load | Two `quote-card skeleton` placeholders with shimmer bars, `aria-hidden`; `main` gets `aria-busy="true"` until the first snapshot |
| Loaded | Two `QuoteCard`s |
| Feed error, no data | `role="alert"` banner with the message and a `Try again` button |
| Feed error, stale data kept | Banner without a button; card prices remain with a `Delayed` pill |
| Chart loading | `Loading saved prices` in the chart area plus the chart summary text |
| Chart error | In-panel error block with `Try again`; the last good chart is not redrawn |
| Chart empty | Empty state with the backend note when present |
| Missing quote on a card | Dash with a screen-reader-only "price unavailable" |
| Theme | `data-theme` on `<html>`, resolved before mount |

---

## 10. Accessibility contract

- Skip link is first in the tab order and targets `#main`, which has
  `tabindex="-1"`.
- One global focus style: 2 px `--accent` outline, 2 px offset, on links,
  buttons, summaries, inputs and `[tabindex]`. Never suppressed.
- 44 x 44 px minimum for every control, summary, skip link and retry button.
- 3:1 minimum for control borders (`--line-strong`), 4.5:1 for all text (verified
  in `test/tokens.test.js`).
- Toggles are buttons with `aria-pressed` inside groups labelled by
  `role="group"` + `aria-label`; the pressed option also has a raised surface.
- The chart is exposed as `role="img"` with a range-aware label, and the same
  data is available as a real table with caption, `scope="col"` and row headers.
  The table scroll container is a labelled, focusable `role="region"`.
- Live regions are polite: one for the feed status, one for the chart summary,
  and one per card for user-initiated changes. Background ticks must not be
  announced; price changes are only spoken after a control interaction.
- Motion respects `prefers-reduced-motion`.
- Do not remove the emoji's `aria-hidden` wrapper; emoji are decoration and the
  metal name is already in the accessible text.

---

## 11. Theme

Order of resolution, implemented in `composables/useTheme.js`:

1. `data-theme` already on `<html>` (written before mount by `main.js`).
2. `localStorage["bullion-theme"]` when it is `light` or `dark`.
3. `prefers-color-scheme: dark`.

`color-scheme` is set to `light` / `dark` with the theme so native scrollbars,
form controls and the canvas background follow. Storage being blocked (private
mode) only loses persistence for that session; the theme still applies. The
palette swaps entirely through tokens - no component has a dark-mode branch
except the chart, which picks series and tooltip colours from a computed flag.

---

## 12. File map

| Path | Responsibility |
| --- | --- |
| `index.html` | Title `Bullion Desk India`, `lang="en-IN"`, meta block (description, OG, Twitter, canonical), favicon, app mount point |
| `src/main.js` | Resolves the theme before first paint, mounts `App` |
| `src/App.vue` | Page shell, all page state, status and chart-panel markup, footer |
| `src/style.css` | Tokens, reset, header, focus ring, skip link, table, error banner, reduced motion |
| `src/components/*.vue` | The UI components above, each with scoped CSS |
| `src/composables/useApi.js` | (deleted in Phase 1) |
| `src/composables/useFeed.js` | One-minute `/prices/latest` poll shared by the page |
| `src/composables/useChart.js` | Chart range state, abortable load, retry, refresh timer |
| `src/composables/useDashboard.js` | Orchestrates feed, chart, purity, today, config |
| `src/composables/useDisplayPrefs.js` | Shared `unit` and `weight`, persisted in `sessionStorage` |
| `src/composables/useQuoteCard.js` | One display model per card (rate, landed, tax, range, weight value) |
| `src/composables/useTheme.js` | Theme resolution, persistence, toggle |
| `src/composables/echartsSetup.js` | ECharts modules actually registered (line, grid, tooltip, legend, canvas) |
| `src/utils/format.js` | `money`, `pct`, IST date and time formatting |
| `src/utils/time.js` | One IST parser/formatter used by page, table and tooltip |
| `src/utils/chartOption.js` | Pure option builder: data + theme + width + reduced motion |
| `src/utils/spotEstimate.js` | USD/oz to rupees, troy ounce conversion, tax rate |
| `src/utils/quoteConvert.js` | Karat factors, per-weight landed breakdown for the cards |
| `src/api/client.js` | `apiBase`, `getJson`, `friendlyError`, abort detection |
| `test/*.test.js` | Node test runner coverage for pure functions + token contrast |
| `test/components/*.test.js` | Vitest component tests (SegmentedControl, QuantityField, PanelHead, StatusCard, MarketContext, HeaderBar, QuoteCard, CalcSection, App, PriceChart) |
| `test/composables/*.test.js` | Vitest composable tests (useDisplayPrefs, useQuoteCard) |
| `test/vitest-setup.js` | Vitest setup: mock restore, `stubFetch`, `silenceConsole` |
| `vitest.config.js` | Vitest config: jsdom, Vue plugin, globals, includes |
| `vite.config.js` | Port 5174, `/api` proxy to the local Worker on 8787, build target es2020 |
| `eslint.config.js` | ESLint flat config: recommended JS + Vue plugin |
| `.prettierrc.json` | Prettier config: print width 100, single quotes, trailing comma |
| `public/favicon.svg` | Static brand favicon |

Commands and environment variables are documented in the root `README.md`; they
are not repeated here.

---

## 13. Known design and UI limitations

These are real in the current code and should be resolved before the design is
treated as final:

1. The gold card's 18K factor is computed as `20/24` instead of `18/24`, so the
   per-gram footer and the duty breakdown disagree with the headline and the
   Worker for 18K. (Fixed in Phase 0; the DESIGN.md previously documented this as
   a known limitation.)
2. The weight field can display an invalid value (for example `0`) while the card
   keeps the previous weight, and the announcement then reads the old number.
3. The unit appears three times per card: eyebrow, price suffix and toggle.
4. The tax breakdown is always open, which is the largest block on each card and
   competes with the price on phones.
5. The hero eyebrow says `LIVE GOLD & SILVER` even when the feed is delayed or
   the market is closed, and the status sentence is printed twice on desktop.
   (Fixed in Phase 3: eyebrow → `PRECIOUS METALS · INDIA`, sentence lives in
   StatusCard only.)
6. The calculation section prints the karat rows twice as a run-on sentence and
   keeps its own unit/weight state, separate from the cards. (Fixed in Phase 2:
   karat table, shared prefs.)
7. The chart table and the tooltip format times differently (24-hour vs 12-hour).
8. Chart colours are hardcoded hex values rather than tokens; `--radius` and
   `--shadow` are declared but unused. (Fixed in Phase 3: tokens used,
   `--radius` and `--shadow` now used.)
9. There is no `meta description` or social preview metadata in `index.html`.
   (Fixed in Phase 3: meta block added.)
10. Live regions are not yet limited to user-initiated changes: the chart summary
    re-announces on every background refresh.

---

## 14. Verifying UI changes

From `frontend/`:

```bash
npm test          # pure-function tests: formatting, quote conversion, spot estimate, token contrast
npm run build     # production build into dist/
npm run dev       # http://localhost:5174, /api proxied to 127.0.0.1:8787
npx vitest run    # component and composable tests
npx eslint src    # lint check
npx prettier --check src    # format check
```

When reviewing a change, check:

- 320 px and 390 px wide, both themes, no horizontal overflow.
- Keyboard only: skip link appears on first Tab, focus ring is visible on every
  control, toggles announce pressed state, `<details>` opens with Enter/Space.
- Light and dark: no hardcoded colour stands out, borders remain visible, text
  contrast holds in the facts, tax rows and table.
- Loading, error and empty states: skeletons, error banner, chart retry and chart
  empty message all render without layout shift.
- The rupee figure and the chart table agree with the values shown by
  `/api/prices/latest` and `/api/prices/chart/{range}`.
