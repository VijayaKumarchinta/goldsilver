# Bullion Desk — UI/UX Prototype Design Specification

> **Design direction:** A + C + B  
> **Theme:** Light and Dark  
> **Information density:** Balanced  
> **Scope:** Frontend visual prototype only  
> **Product:** Bullion Desk — precious-metals pricing dashboard for India  
> **Document version:** v2.1  
> **Status:** Draft — for review  
> **Owner:** _[fill in]_  
> **Last updated:** _[fill in]_

---

## Document Status and Changelog

| Version | Date | Change | Author |
| --- | --- | --- | --- |
| v1 | — | Initial specification | — |
| v2 | — | Live redesign: live-only state, INR-only, motion, fonts, glow/grid, cards, chart, calculator, motion safety | — |
| v2.1 | — | Reconciled v2 overrides with body text; added live-data contract, calculator precision rules, accessibility mechanics; rewrote acceptance checklist; added dark focus/muted tokens | — |

### v2 Override Index

The following v2 decisions override earlier v1 text. Where a section conflicts with this table, this table wins.

| # | v2 decision | Supersedes |
| --- | --- | --- |
| 1 | Live state only; demo state switching removed from the preview (production still handles Delayed/Closed/Unavailable/Loading) | §5.2, §17 demo requirements |
| 2 | INR only — no USD prices or USD/INR rate anywhere in the UI | §6.2 framing |
| 3 | Live motion: WebSocket refresh, flash on change, "Live · Xs ago" pill, ticker | — |
| 4 | Typography: Instrument Serif / Geist / Geist Mono via Google Fonts | §12.1, §12.2, §12.3, §20 |
| 5 | Background: drifting gold/silver glow, faint grid, frosted-glass panels | §11.3 "avoid gradients" |
| 6 | Cards: sparkline, estimated landed, today's range bar | §7.1 |
| 7 | Chart: Live/1D/7D/30D, one series at a time, latest-price tag, crosshair | §8 |
| 8 | Calculator: "Weigh & calculate" with large landed total | §10.2 |
| 9 | Motion safety: all animation stops under `prefers-reduced-motion` | §20.1 |
| 10 | Content ownership: each control/value has exactly one home | §7.10 (promoted to its own section) |

---

## Table of Contents

1. [Purpose](#1-purpose)
2. [Design Direction](#2-design-direction)
3. [Complete Dashboard Composition](#3-complete-dashboard-composition)
4. [Header](#4-header)
5. [Intro and Market Status](#5-intro-and-market-status)
6. [Market Overview Strip](#6-market-overview-strip)
7. [Gold and Silver Quote Cards](#7-gold-and-silver-quote-cards)
8. [Saved-Price History](#8-saved-price-history)
9. [Telegram Section](#9-telegram-section)
10. [Calculation Disclosure, Weight Calculator, Footer](#10-calculation-disclosure-weight-calculator-footer)
11. [Colour System](#11-colour-system)
12. [Typography System](#12-typography-system)
13. [Layout and Spacing System](#13-layout-and-spacing-system)
14. [Responsive Design](#14-responsive-design)
15. [Component Architecture](#15-component-architecture)
16. [Interaction Specification](#16-interaction-specification)
17. [Required UI States](#17-required-ui-states)
18. [Live Data Contract (v2.1)](#18-live-data-contract-v21)
19. [Content Ownership (No-Duplication Rules)](#19-content-ownership-no-duplication-rules)
20. [Implementation Plan](#20-implementation-plan)
21. [Suggested File-Level Scope](#21-suggested-file-level-scope)
22. [Prototype Fixtures (v2.1)](#22-prototype-fixtures-v21)
23. [Performance and Accessibility Requirements](#23-performance-and-accessibility-requirements)
24. [Explicit Non-Goals](#24-explicit-non-goals)
25. [Prototype Acceptance Checklist (v2.1)](#25-prototype-acceptance-checklist-v21)
26. [Final Design Recommendation](#26-final-design-recommendation)
27. [Implementation Handoff Instruction](#27-implementation-handoff-instruction)

- [Summary of v2.1 Changes](#summary-of-v21-changes)

---

## 1. Purpose

This document defines the complete visual and interaction specification for the Bullion Desk frontend prototype. It covers page composition, every visible section, component responsibilities, typography, colours, responsive behaviour, interaction states, accessibility, implementation phases, and acceptance criteria.

The design combines three directions:

- **A — Bullion Journal:** editorial, premium, warm, price-focused.
- **C — Fintech Atlas:** structured financial information, clear hierarchy, practical controls.
- **B — Market Terminal:** precise numerical presentation, compact market context, analytical chart treatment.

Intended balance: approximately **50% A, 30% C, 20% B**. Testable indicators of the balance:

- **A (identity):** the serif display face appears in exactly three places — brand wordmark, page heading, metal names. Warm ivory/charcoal dominates; no cool greys on primary surfaces.
- **C (structure):** every panel has a title row (`PanelHead`); every value has a persistent label; grid gaps and radii match §13 exactly.
- **B (analysis):** at most two movement colours (positive/negative) plus neutral; figures are tabular; timestamps and units are explicit on every quote.

The product should feel like a professional bullion-pricing service — not a generic fintech template, not an overloaded trading terminal.

### 1.1 Prototype Objective

Create a reviewable Vue frontend prototype demonstrating the proposed visual system and primary interactions before approved design changes merge into the live frontend. The prototype must make three things immediately clear:

1. What is the current international spot price and its INR equivalent?
2. How does spot differ from the estimated landed value?
3. How can a user inspect the price history and understand the calculation?

### 1.2 Scope Boundaries

This is a **frontend prototype**. It must preserve all existing backend and business logic. The prototype must not change:

- Backend application, workers, or services.
- Existing API endpoints, payloads, or response contracts.
- Gold-API.com or any configured price provider.
- USD/INR conversion logic.
- Gold and silver price calculations.
- Gold purity and silver purity calculations.
- Import duty, GST, or tax configuration.
- Polling, refresh, or historical data retrieval.
- Telegram scheduling, notification thresholds, or delivery.
- Production environment variables or deployment configuration.

Prototype-only values may be used to demonstrate visual states. They must be isolated in prototype fixtures (see §22), labelled as illustrative, and never silently substituted into production data flows.

---

## 2. Design Direction

### 2.1 Direction A — Bullion Journal

**Role:** Primary visual identity.

- Warm ivory and cream backgrounds.
- Editorial serif display typography.
- Refined gold and silver accents.
- Strong price-first hierarchy.
- Generous whitespace.
- Thin borders and restrained elevation.
- Minimal decorative elements.

Used for the brand, page heading, metal names, and overall visual character.

### 2.2 Direction C — Fintech Atlas

**Role:** Information architecture.

- Structured information grids.
- Consistent card anatomy.
- Compact market-context strip.
- Clearly grouped financial values.
- Practical form controls.
- Predictable spacing and alignment.
- Readable supporting labels.

Used for market overview, quote-card structure, calculation breakdowns, and responsive layout.

### 2.3 Direction B — Market Terminal

**Role:** Analytical detail and dark theme.

- Warm charcoal surfaces (not pure black).
- Tabular numerical typography.
- Compact market-state indicators.
- Restrained positive/negative movement colours.
- Clear chart controls and data labels.
- Precise timestamp and unit presentation.

Used for dark mode, numerical alignment, market movement, and historical presentation.

### 2.4 Overall Visual Balance

| Direction | Contribution | Responsibility |
| --- | --- | --- |
| Bullion Journal (A) | 50% | Brand identity and visual tone |
| Fintech Atlas (C) | 30% | Information architecture and components |
| Market Terminal (B) | 20% | Analytical precision and dark theme |

Percentages are design guidance, not implementation constraints. Use the testable indicators in §1.

---

## 3. Complete Dashboard Composition

Page order:

1. Header and brand.
2. Introductory heading and market status (status lives in the header pill — see §4.4 and §19).
3. Market overview strip.
4. Gold and silver quote cards.
5. Saved-price history chart.
6. Telegram call-to-action.
7. Calculation disclosure (collapsed) containing the weight calculator.
8. Footer and pricing disclaimer.

First screen prioritises: market status (header pill), market context, and the two metal prices.

---

## 4. Header

### 4.1 Layout

- Left: Bullion Desk brand mark and wordmark.
- Supporting descriptor: `INDIA · PRECIOUS METALS` (middle dot `U+00B7`, single space either side).
- Right: market status pill and light/dark theme control.
- Sticky header with a subtle bottom border.
- No full navigation bar, sidebar, or additional menu items.

### 4.2 Brand Mark

Compact square mark with a simple bullion/coin visual, muted gold on warm neutral surface. Legible in both themes.

### 4.3 Header Text

- Brand: `Bullion Desk`
- Descriptor: `INDIA · PRECIOUS METALS`

### 4.4 Header Controls

- **Market status pill** — the single home for feed state and last-update timestamp (see §5.2 and §19).
- **Theme switch** — `role="switch"` or button with `aria-pressed`, accessible name `"Dark theme"`; visible keyboard focus.
- Minimum interactive target `44 × 44 px`.
- Do not duplicate the complete market-status sentence elsewhere on the page.

---

## 5. Intro and Market Status

### 5.1 Intro Content

- Eyebrow: `PRECIOUS METALS · INDIA`
- Main heading: `Bullion prices in India`
- Supporting line: `International spot converted to INR · All timestamps in IST`

### 5.2 Status Pill (Header Only)

The pill carries feed state and last-update timestamp. It is the **only** home for this information. Exact text formats:

| State | Pill text | Visual |
| --- | --- | --- |
| Live | `● Live · 3 s ago` | Pulsing dot (motion-safe variant in §23.1), positive token |
| Delayed | `● Delayed · 2 m ago` | Static dot, warning-adjacent treatment using text + icon (not colour alone) |
| Closed | `● Closed · updated 18:04 IST` | Static ring icon, muted ink |
| Unavailable | `● Unavailable · Retry` | Icon + text; `Retry` is an interactive control |

Rules:

- Text label always present; colour is never the sole signal.
- The ticking `"Xs ago"` node is `aria-live="off"`; a separate summary node (updated at most every 30 s) is `aria-live="polite"` — see §23.2.
- In the **prototype preview**, only the Live state is demonstrated (per v2 override #1). Production still renders Delayed, Closed, Unavailable, and Loading.
- A stale quote must be visually distinguishable from a current quote.
- Provider/feed errors must not break unrelated sections.

---

## 6. Market Overview Strip

### 6.1 Purpose

Show INR pricing context before the user reads the quote cards.

### 6.2 Required Fields (INR Only)

| Field | Display |
| --- | --- |
| Gold 24K · per 10 g | INR spot, converted by the backend |
| Gold 22K · per 10 g | INR spot, converted by the backend |
| Silver 999 · per kg | INR spot, converted by the backend |
| Price source | Existing provider name |

No USD prices or USD/INR rate appear anywhere in the UI. Conversion stays in existing backend logic.

### 6.3 Layout

- Desktop: four columns.
- Tablet: `2 × 2` grid.
- Mobile: one column, or compact two-column where readable.
- Neutral panel, thin border, compact labels.
- Tabular numerals for all rates and prices.

### 6.4 Data Rules

- Reuse the existing market snapshot and application state.
- Do not add a new market-data request for the prototype.
- Show units explicitly.
- Display the relevant timestamp where available (in the pill, not repeated here).
- Do not imply a saved historical value is a live quote.

---

## 7. Gold and Silver Quote Cards

The two cards are the primary content. They share one component structure and hierarchy.

### 7.1 Card Anatomy (v2.1 — Controls Removed)

Each card contains **only**:

1. Metal name.
2. Purity label or selector.
3. Main INR spot price.
4. Unit label (follows the shared unit toggle in §7.6).
5. Price movement (value, arrow glyph, and sign — see §7.5).
6. Sparkline of recent readings.
7. Estimated landed value **per unit** (large, but clearly labelled `"Estimated landed"`).
8. Today's range bar with low/high labels.
9. A **"Calculate for any weight"** button that opens the calculator preset to this metal and purity.

Quantity fields, presets, sliders, and spot/duty/GST rows **do not** appear on the card — they live only in the weight calculator (§10.2). See §19.

### 7.2 Gold Card

- Metal name: `Gold`
- Purity choices: `24K`, `22K`, `18K`
- Main spot price with explicit unit.
- Daily movement (if supplied by existing data).
- Sparkline, estimated landed per unit, today's range.
- `"Calculate for any weight"` button.

### 7.3 Silver Card

- Metal name: `Silver`
- Purity label: `999`
- Main spot price with explicit unit.
- Daily movement (if supplied by existing data).
- Sparkline, estimated landed per unit, today's range.
- `"Calculate for any weight"` button.

### 7.4 Visual Hierarchy

Make this distinction unmistakable:

- **Spot price** — market price before landed-cost additions.
- **Estimated landed value** — result of the existing configured calculation.

Landed value may be prominent, but it must never be labelled or visually framed as the international market spot price.

### 7.5 Price Presentation

- Main price: `34–46 px` (`46 px` at `≥1180 px`, `34 px` at `<480 px`).
- Tabular numerals.
- Indian currency formatting: `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })`. Large values use `0` fraction digits; `₹/g` and `₹/10 g` use `2`.
- Unit visible beside or below the price.
- Movement uses **arrow glyph (`▲`/`▼`), sign (`+`/`−`), and colour**. Never colour alone.
- Do not clip or shrink prices excessively on mobile.

### 7.6 Shared Unit Toggle (v2.1)

- A single `SegmentedControl` sits **above** the quote grid: `per gram` / `per 10 g`.
- Gold and silver both follow the toggle. Per-metal defaults: gold `per 10 g`, silver `per kg` in the market strip, but the quote cards follow the shared toggle once the user changes it.
- The toggle has a persistent `aria-label="Price unit"`.

### 7.7 Price Breakdown — Moved

The three-row breakdown (`Spot ex-GST` / `Duty + GST` / `Estimated landed`) lives **only** in the weight calculator (§10.2). Cards show only the estimated landed _value_, not the breakdown.

### 7.8 Today's Range

- Show low/high for **today in IST** (calendar day, `00:00–24:00 IST`).
- Include units.
- Use existing source data.
- If unavailable, show a neutral `"Range unavailable"` state — never fabricate values.

### 7.9 Card Footnotes

Concise note clarifying the estimate and its basis, linking to the calculation disclosure. Making charges and local premiums are excluded.

### 7.10 "Calculate for Any Weight" Behaviour

- Opens the calculator (§10.2) with metal and purity preset.
- Moves keyboard focus into the calculator's quantity field.
- Scrolls the calculator into view.
- If the calculator is already expanded, it is re-preset without re-animating.

---

## 8. Saved-Price History

### 8.1 Section Heading

`Saved prices over time`

### 8.2 Range Controls

- `Live` (default, scrolling last ~60 readings)
- `1D`
- `7D`
- `30D`

### 8.3 Metal and Purity Selector

A segmented control selects the one series shown. Each option carries a swatch so it doubles as the legend. No `"All metals"` overlay.

| Option | Series | Unit | Line style | Swatch — light | Swatch — dark |
| --- | --- | --- | --- | --- | --- |
| 24K | Gold 24K (99.9%) | ₹ / 10 g | Solid, gold | `#7A5200` | `#E3B445` |
| 22K | Gold 22K (91.6%) | ₹ / 10 g | Dashed, light gold | `#A67C1A` | `#F0CC70` |
| 18K | Gold 18K (75%) | ₹ / 10 g | Dotted, bronze | `#8A6B33` | `#C9A46A` |
| 999 | Silver 999 (99.9%) | ₹ / kg | Solid, silver | `#566572` | `#B7C0CB` |

- Default: `24K`.
- Area fill: `12–18%` opacity of the series colour (verify `3:1` contrast of line against both canvases).
- Purity series use the existing karat table; the UI does not recalculate purity.

#### 8.3.1 Chart Presentation

- Restrained dashed gridlines with `₹` axis labels.
- Consistent series colours across themes (table above).
- Tooltip values with timestamp and price in production.
- Downsample the `30D` series if it exceeds `120` points (existing chart library's decimation only — no new library).

#### 8.3.2 Price Indicator

- **Latest-price tag:** pinned to the right edge at the latest reading's height, in series colour, showing the `₹` value; moves on every live update. If it would collide with the crosshair tooltip or an axis label, it shifts vertically by one line height.
- **Pulsing dot** at the latest reading (static ring under reduced motion).
- **Crosshair:** on hover, touch, or keyboard, a dashed vertical line and ringed dot snap to the nearest reading.
  - Keyboard bindings: `←`/`→` move one reading, `Shift+←`/`Shift+→` move ten, `Home`/`End` jump to ends, `Escape` dismisses.
  - Chart is `tabindex="0"` with a visible focus ring.
  - Touch: tap to place, drag to scrub, tap outside to dismiss. Chart container uses `touch-action: pan-y` so vertical page scroll still works.
- **Tooltip:** series name, `₹` value, relative time (`"12 s ago"`, `"4 h ago"`), and `%` change versus latest.
- **Anchoring under live updates:** the crosshair anchors to the reading's **timestamp**, not its index. If the anchored reading falls outside the visible window after a live push, the crosshair hides and a small `"Reading is outside the current window"` note appears in the tooltip area for `2 s`.
- Overlays are HTML layers above the SVG so dot and text never stretch with the chart.
- Hides when the pointer leaves or the chart loses focus.

### 8.4 Data Rules

- Display saved readings from the existing history source.
- Do not describe saved readings as a live feed.
- The selected range uses existing history logic.
- Do not add another chart library.
- Preserve existing lazy loading.

### 8.5 Alternative and Error States

- Loading state (skeleton with stable dimensions).
- Empty history state: `"No saved prices for this range yet."`
- Chart-specific error state: `"Price history couldn't load. Prices above are unaffected."` + Retry.
- Accessible historical readings table (visually hidden `<table>` behind a `"View as table"` disclosure) with columns: `timestamp (IST)`, `series`, `price`, `unit`, `% change`.

A chart failure must not look like a failure of the entire price feed.

---

## 9. Telegram Section

### 9.1 Heading

`Get prices on Telegram`

### 9.2 Supporting Information

Compact metadata listing only notification types actually supported by the existing bot (e.g., daily updates, hourly updates, price-movement alerts).

### 9.3 Visual Treatment

Neutral bordered panel, no large gradient CTA, one clear primary action, short copy, no repeated promotional text.

### 9.4 Link Behaviour

- Use the existing configured Telegram bot destination (`VITE_TELEGRAM_BOT`) and fallback behaviour.
- Do not hardcode a new production bot URL.
- If a prototype destination is required, label it as prototype-only.

### 9.5 Business-Logic Protection

Do not change Telegram scheduling, delivery, notification thresholds, market windows, or price-change gates as part of this visual prototype.

---

## 10. Calculation Disclosure, Weight Calculator, Footer

### 10.1 Calculation Section

Collapsed by default. Label: `How this is calculated`.

When expanded, the section shows the **weight calculator** (§10.2) followed by a one-paragraph `"Assumptions"` note covering:

- International USD/oz price and troy-ounce conversion (described, not displayed).
- USD/INR conversion (described, not displayed).
- Applicable import duty and GST (configured rates named).
- Gold karat/purity treatment; silver purity treatment.
- Making charges and local premiums excluded.

The disclosure prose describes backend logic only; **no USD figure or USD/INR rate is displayed** (v2 override #2).

### 10.2 Weight Calculator

Interactive calculator using the same existing calculation functions as production. It is not a second calculation engine.

#### Controls

| Control | Behaviour |
| --- | --- |
| Metal / purity | Gold 24K (99.9%), 22K (91.6%), 18K (75%), Silver 999 |
| Unit | gram, 10 grams, tola, sovereign (pavan), troy ounce, kg |
| Quantity field | Number in the chosen unit, suffix shown |
| Weight slider | Drag to change quantity (range below) |
| Common measures | One-tap presets: 1 g, 1 sovereign, 10 g, 1 tola, 1 troy oz, 100 g, 1 kg |

#### Slider Ranges (v2.1)

| Unit | Slider range | Step |
| --- | --- | --- |
| gram | `0.1 – 1000` | `0.1` |
| 10 grams | `0.1 – 100` | `0.1` |
| tola | `0.1 – 100` | `0.1` |
| sovereign (8 g) | `0.1 – 100` | `0.1` |
| troy ounce | `0.1 – 100` | `0.1` |
| kg | `0.01 – 100` | `0.01` |

Ranges are chosen so each unit's slider has useful resolution at the low end. The quantity field accepts any value within the same range.

#### Common Indian Measures

| Unit | Grams |
| --- | --- |
| 1 gram | `1 g` |
| 10 grams | `10 g` |
| 1 sovereign/pavan | `8 g` (standard) |
| 1 tola | `11.6638 g` |
| 1 troy ounce | `31.1035 g` |
| 1 kilogram | `1,000 g` |

#### Preset & Sync Rules

- **Preset behaviour:** tapping a preset switches the unit to match the preset (e.g., `"1 tola"` sets `unit = tola`, `quantity = 1`) rather than converting into the current unit. The converted-grams line updates immediately.
- **Slider ↔ field sync:** both represent the same physical quantity. When the user types, the slider snaps to the nearest step. When the user drags, the field shows the stepped value. Invalid or zero input blanks the result rows and shows the inline message `"Enter a weight greater than 0."` Numeric overflow beyond the slider range shows `"Maximum for this unit is {max} {unit}."`

#### Worked Steps (Each Row Shows Its Unit)

1. Spot, pure metal — `₹ / g` (already INR from backend; `"pure"` = 24K/99.9%)
2. `×` purity — `₹ / g` at selected purity (`24K ×1.000`, `22K ×0.916`, `18K ×0.750`, `Silver 999 ×0.999`)
3. `×` total weight in grams — `₹` spot value (ex-GST)
4. `+` import duty (existing configured rate) — `₹`
5. `+` GST on `(spot + duty)` — `₹`; GST is **not** applied to making charges
6. Estimated landed value — `₹` (large display)

#### Rounding & Precision

- Intermediate steps are computed at full precision and rounded for display only.
- Display precision: `₹/g` and `₹/10 g` to `2 dp`; duty, GST, and landed total to `0 dp`.
- Use `Intl.NumberFormat('en-IN')` throughout (lakh/crore grouping).

#### Calculator Rules

- Section collapsed by default.
- Converted total weight in grams shown below the controls.
- Slider and presets meet `44 × 44 px` and work by keyboard. Slider uses `aria-valuetext` in the chosen unit (e.g., `"8.5 grams"`).
- Presets use a radio-group pattern with `aria-checked`.
- Making charges and local premiums excluded and stated as such.
- Preserve the existing karat table and configured rates. Do not modify tax configuration.

### 10.3 Footer

- Concise pricing disclaimer (visible without expanding the calculator).
- Data-source context where appropriate.
- Timestamp context in IST.
- Link or disclosure to calculation details.

---

## 11. Colour System

Semantic CSS variables; the same components work in both themes.

### 11.1 Light Theme — Warm Ivory

| Token | Colour | Usage |
| --- | --- | --- |
| Canvas | `#F7F5F0` | Page background |
| Panel | `#FFFEFA` | Cards and panels |
| Primary ink | `#24231F` | Main text |
| Gold | `#7A5200` | Gold identity and emphasis |
| Silver | `#566572` | Silver identity |
| Positive | `#0E6B47` | Positive movement |
| Negative | `#B3342E` | Negative movement |
| Focus | `#2456A8` | Keyboard focus |
| Border | `#E8E3D8` | Dividers and card borders |
| Muted text | `#736F66` | Supporting labels |

### 11.2 Dark Theme — Warm Charcoal

| Token | Colour | Usage |
| --- | --- | --- |
| Canvas | `#0E0C09` | Page background |
| Panel | `#17140F` | Cards and panels |
| Primary ink | `#F1EEE7` | Main text |
| Gold | `#E3B445` | Gold identity and emphasis |
| Silver | `#B7C0CB` | Silver identity |
| Positive | `#4FC08A` | Positive movement |
| Negative | `#EF7D74` | Negative movement |
| **Focus** | **`#7FB0FF`** | Keyboard focus (dark) |
| Border | `#332D22` | Dividers and card borders |
| **Muted text** | **`#A39C8E`** | Supporting labels (dark) |

### 11.3 Colour Usage Rules

- Gold and silver are identity colours, not generic card backgrounds.
- Green and red indicate market movement or state only.
- Do not use colour alone to convey status — pair with text and icon.
- Keep borders subtle.
- The v2 background glow and grid are permitted (they replace the v1 `"avoid gradients"` rule). Constrain the glow to page edges or `≤15%` opacity behind text so body text maintains AA contrast.
- Maintain accessible contrast in both themes.
- Visible focus treatment in both themes (light `#2456A8`, dark `#7FB0FF`, `2 px` ring with `1 px` offset).

---

## 12. Typography System

### 12.1 Font Roles (v2 Override)

| Role | Typeface | Treatment |
| --- | --- | --- |
| Brand / page heading | Instrument Serif | Editorial |
| Gold / silver titles | Instrument Serif | ~18 px, weight 600 |
| Main price | Geist | 34–46 px, tabular |
| Section headings | Geist | ~17 px, 600 |
| Supporting text | Geist | 13–14 px |
| Data labels | Geist | 11–12 px |
| All figures, FX, timestamps | Geist Mono | Tabular |

### 12.2 Font Stacks

```css
:root {
  --font-display: "Instrument Serif", Georgia, "Times New Roman", serif;
  --font-ui: "Geist", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
  --font-data: "Geist Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}
```

Fonts loaded via Google Fonts with `<link rel="preconnect">` to `fonts.googleapis.com` and `fonts.gstatic.com`, and `&display=swap` on the font URL. System fallbacks cover slow or blocked network.

### 12.3 Typography Rules

- `Instrument Serif` for identity and editorial headings only (three placements; see §1).
- `Geist` for controls, labels, and body.
- `Geist Mono` for prices, percentages, timestamps, FX rates, and table values; tabular numerals everywhere figures align.
- Labels compact but readable.
- No additional font dependency beyond the three above.

---

## 13. Layout and Spacing System

| Property | Specification |
| --- | --- |
| Maximum content width | `1,180 px` |
| Desktop page gutters | `24 px` |
| Mobile page gutters | `16 px` |
| Narrow mobile gutters | `12 px` below `400 px` |
| Header height | `68 px` |
| Card radius | `14 px` |
| Panel radius | `13 px` |
| Control radius | `8 px` |
| Card padding | `22–24 px` |
| Grid gap | `16 px` |
| Section spacing | `20 px` |
| Minimum interactive target | `44 × 44 px` |
| Focus ring | `2 px`, theme-aware (see §11.3) |

Prefer whitespace, typography, and thin borders over shadows or nested cards. Frosted-glass panels (v2) use `backdrop-filter: blur(8px)` with the panel token at `85%` opacity.

---

## 14. Responsive Design

Same information architecture adapts to screen size. No separate mobile experience.

| Viewport | Behaviour |
| --- | --- |
| `≥ 1440 px` | Two cards side by side; four-column market strip |
| `900–1180 px` | Narrower cards; market strip `2 × 2` |
| `760–899 px` | Cards stack; chart full width |
| `480–759 px` | Single-column; controls wrap |
| `< 480 px` | Market strip one column or compact readable layout; main price `34 px` |
| `320 px` | No horizontal page scroll; prices readable |

### 14.1 Desktop

Center content at `1,180 px` max; cards side by side; market strip four columns; chart full width.

### 14.2 Tablet

Compact market-context grid; stack cards when needed; chart controls aligned.

### 14.3 Mobile

Single-column; price before controls; controls wrap; unit labels visible; prices not below `34 px`; chart labels/tooltips usable; no horizontal scroll.

---

## 15. Component Architecture

Reuse the current Vue architecture; refine existing components.

| Component | Responsibility |
| --- | --- |
| `HeaderBar.vue` | Brand, status pill, theme switch |
| `MarketContext.vue` | INR prices, source |
| `QuoteCard.vue` | Shared gold/silver quote presentation |
| `SegmentedControl.vue` | Purity, units, history range |
| `PanelHead.vue` | Consistent section heading and controls |
| `PriceChart.vue` | Historical price visualisation |
| `TelegramCta.vue` | Telegram link and schedule |
| `CalcSection.vue` | Weight calculator, disclosure, footer link |
| `StatusPill.vue` | Feed state + timestamp (header) |
| `Sparkline.vue` | Card sparkline |

`StatusCard.vue` is removed (v2 override #1).

### 15.1 Component Tree

```text
App.vue
├── HeaderBar.vue
│   └── StatusPill.vue
├── main
│   ├── IntroSection
│   ├── MarketContext.vue
│   ├── UnitToggle (SegmentedControl)
│   ├── QuoteGrid
│   │   ├── QuoteCard.vue (Gold) → Sparkline.vue
│   │   └── QuoteCard.vue (Silver) → Sparkline.vue
│   ├── PriceHistory
│   │   ├── PanelHead.vue
│   │   └── PriceChart.vue
│   ├── TelegramCta.vue
│   └── CalcSection.vue
└── Footer
```

### 15.2 Composables

| Composable | Responsibility |
| --- | --- |
| `useDashboard.js` | Existing dashboard data orchestration |
| `useFeed.js` | Existing price-feed lifecycle |
| `useChart.js` | History data and range handling |
| `useDisplayPrefs.js` | Shared unit, quantity, display preferences |
| `useQuoteCard.js` | Quote display model |
| `useTheme.js` | Theme selection and persistence |

`useTheme.js` persistence: read `localStorage.bullion-theme`; fall back to `prefers-color-scheme`; write on change. No duplicate polling composables; no per-component theme implementations.

---

## 16. Interaction Specification

| Interaction | Expected behaviour |
| --- | --- |
| Theme switch | Switches complete light/dark token sets; persists |
| Gold purity | Updates prototype display using isolated demo model |
| Shared unit toggle | Changes `per gram` / `per 10 g` across both cards |
| History range | Switches between illustrative `1D`, `7D`, `30D`, `Live` |
| Chart crosshair | Mouse, touch, keyboard (see §8.3.2) |
| `"Calculate for any weight"` | Opens calculator preset to card's metal/purity |
| Calculator metal/unit/quantity | Updates all worked steps live |
| Calculator slider/presets | Sync with quantity field |
| Disclosure accordion | Opens/closes the calculator |
| Telegram link | Uses configured destination |
| Theme preference | Demonstrates intended persistence |

### 16.1 Input Validation

Inline messages near the control:

| Input | Message |
| --- | --- |
| Empty | `Enter a weight greater than 0.` |
| Zero | `Enter a weight greater than 0.` |
| Negative | `Enter a weight greater than 0.` |
| Non-numeric | `Enter a number.` |
| Above max | `Maximum for this unit is {max} {unit}.` |
| Valid | _(no message)_ |

Invalid input blanks the result rows.

### 16.2 Prototype Data

Demonstration values live in `frontend/src/prototype/` fixtures, marked illustrative, never wired into production API state.

---

## 17. Required UI States

| State | Presentation |
| --- | --- |
| Live | Normal quote and `"Live · Xs ago"` pill |
| Delayed | Pill shows `"Delayed · Xm ago"` + icon |
| Closed | Pill shows `"Closed · updated HH:MM IST"` |
| Unavailable | Pill shows `"Unavailable · Retry"` |
| Loading | Skeletons with stable card dimensions |
| Empty chart | `"No saved prices for this range yet."` |
| Chart error | `"Price history couldn't load. Prices above are unaffected."` + Retry |
| Data unavailable | Explicit unavailable state in affected panel only |
| Invalid quantity | Inline message (§16.1) |

Prototype preview demonstrates Live only (v2 override #1). Production renders all states; this section defines them for implementation.

Status indicators always include text.

---

## 18. Live Data Contract (v2.1)

Engineering-critical behaviour for the live experience.

| Topic | Rule |
| --- | --- |
| Transport | Existing WebSocket feed (no new polling) |
| Cadence | Server push; typical interval few seconds. UI does not poll. |
| `"Xs ago"` source | Time since last message received, updated at `1 s` granularity |
| Staleness | Live → Delayed at `> 30 s`; Delayed → Unavailable at `> 2 min` |
| Flash | Brief green/red background tint on the changed value only, `600 ms ease-out`. Fires only when the value changes, not on every message. Disabled under reduced motion (static `600 ms` tint with no transition — see §23.1) |
| Fields that flash | Main spot price, estimated landed, movement, sparkline tip, latest-price tag |
| Ticker | Scrolling strip under header: `metal · purity · price · movement`. `30 s` loop. Pauses on hover and focus. `aria-hidden="true"`; real values live in the cards |
| Crosshair under live updates | Anchored by timestamp; hides if the anchored reading leaves the visible window (§8.3.2) |
| Live buffer | Last `~60` readings, held client-side; define the same in `useChart.js` |
| Reduced motion | All of the above degrade per §23.1 |

---

## 19. Content Ownership (No-Duplication Rules)

Each control and value appears in exactly one place. Promoted from v1 §7.10.

| Item | Single home |
| --- | --- |
| Feed state + last update | Header status pill only |
| Timestamp | Header pill only |
| Unit (`per g` / `per 10 g`) | One shared toggle above the quote cards |
| Quantity, presets, slider | Weight calculator only |
| Spot / duty / GST rows | Weight calculator only |
| Making-charge disclaimer | Calculator note + footer |
| Metal/purity selector (chart) | Chart section only |

Quote cards keep: metal, purity, spot price, movement, estimated landed per unit, sparkline, today's range, and `"Calculate for any weight"`. Anything not on that list lives elsewhere.

---

## 20. Implementation Plan

Use a separate prototype branch or isolated route. Do not replace the deployed page before review.

### Phase 1 — Prototype Baseline

- Create branch `feature/bullion-desk-ui-prototype`.
- Inventory current `App.vue`, components, styles, composables, tokens — record exists/reuse/refine/new.
- Record current API response shapes and display behaviour.
- Baseline screenshots at `1440 × 900`, `900 × 900`, `390 × 844`, and `320 × 844`.
- Verify which design-system work already exists.
- **Deliverable:** baseline, component inventory, baseline screenshots.

### Phase 2 — Design Tokens and Themes

- Light/dark CSS variables (§11), typography (§12), spacing (§13), focus rings.
- Theme switching via `useTheme.js`; persistence per §15.2.
- Contrast validation in both themes.
- **Deliverable:** reusable visual foundation.

### Phase 3 — Dashboard Shell

- Header, status pill, intro, market context.
- Two quote cards (with sparkline, landed, range bar).
- Responsive grid and spacing.
- Skeleton / delayed / unavailable presentations.
- **Deliverable:** complete first-screen dashboard.

### Phase 4 — Supporting Modules

- History chart with range/purity controls and crosshair.
- Telegram CTA.
- Weight calculator with units, presets, slider, worked steps.
- Footer.
- Isolated fixtures for chart and calculator states.
- **Deliverable:** complete interactive prototype.

### Phase 5 — Review and Acceptance

- Desktop, tablet, mobile layouts compared.
- Both themes and all demonstration states.
- Keyboard navigation, focus visibility, accessible labels.
- Live-data behaviour per §18.
- Reduced-motion path per §23.1.
- Existing tests and production build.
- Record visual differences vs current production.
- Confirm no backend or business-logic changes.
- **Deliverable:** review-ready prototype, handoff, screenshot comparison.

---

## 21. Suggested File-Level Scope

Concentrate changes in the frontend; verify paths against the current repo before implementing.

| Area | Action |
| --- | --- |
| `frontend/src/style.css` | Tokens, typography, layout, responsive |
| `frontend/src/App.vue` | Compose the proposed dashboard |
| `frontend/src/components/` | Reuse and refine existing |
| `frontend/src/composables/` | Reuse existing state and display logic |
| `frontend/src/utils/` | Reuse existing formatters and calculation utilities |
| `frontend/src/prototype/` | Isolated demo fixtures (§22) |
| `frontend/DESIGN.md` | Document tokens and component rules |
| `docs/` | Desktop/mobile screenshots and comparisons |

Do not create duplicate files where equivalents exist.

---

## 22. Prototype Fixtures (v2.1)

Fixtures live in `frontend/src/prototype/` and mirror the production API response shape exactly. They are gated behind a build flag or an isolated prototype route so they cannot reach production.

| File | Content |
| --- | --- |
| `fixtures/quotes.js` | Illustrative INR spot, movement, sparkline, range |
| `fixtures/history.js` | `1D` / `7D` / `30D` series for each metal/purity |
| `fixtures/feed.js` | Simulated live push stream for the preview (Live only) |
| `fixtures/README.md` | States the rule: fixtures never substitute production data |

A prototype fixture must never be imported by a production code path. Add an ESLint rule or an `import/no-restricted-paths` guard.

---

## 23. Performance and Accessibility Requirements

| Area | Acceptance |
| --- | --- |
| Initial rendering | Main price cards visible without scrolling at `390 × 844` |
| JavaScript | Preserve existing initial bundle budget (`~40 kB` gzip) |
| CSS | Target `≤ 5 kB` gzip |
| Chart | Preserve lazy loading and existing chart library |
| Fonts | Google Fonts with `preconnect` + `display=swap`; system fallbacks; no additional font dependency |
| Motion | Subtle transitions; respect `prefers-reduced-motion` |
| Contrast | WCAG AA text; `3:1` non-text; verify over glow/grid |
| Controls | `44 × 44 px` minimum |
| Keyboard | Every control reachable and usable |
| Screen readers | Semantic headings, persistent labels, live status, chart table |
| Reflow | No horizontal page scroll at `320 px` or `200%` zoom |

### 23.1 Reduced Motion (v2.1)

Under `prefers-reduced-motion: reduce`:

- Flash becomes a `600 ms` static background tint with no transition.
- Pulsing dot becomes a static ring.
- Ticker does not scroll; it renders as a static row.
- Background glow/grid do not drift (static gradient).
- Sparkline and chart transitions are disabled; values update instantly.
- Theme-switch transitions are disabled.

### 23.2 Accessibility Mechanics (v2.1)

- **Live region strategy:** the header `"Xs ago"` node is `aria-live="off"`. A separate visually hidden summary node updated at most every `30 s` is `aria-live="polite"` and reads e.g. `"Gold 24K ₹X, Silver ₹Y, updated N seconds ago."` Flashing values are not announced individually.
- **Movement:** always arrow glyph + sign + colour (see §7.5).
- **Chart table:** the visually hidden table (§8.5) is referenced from the chart's `aria-describedby`.
- **Focus order:** status pill is non-focusable unless it contains the Retry action; theme switch is one tab stop; chart container is one tab stop.
- **Calculator slider:** `aria-valuetext` in the chosen unit; presets are a radio group.
- **Theme switch:** `role="switch"` with accessible name `"Dark theme"` and `aria-checked`.

---

## 24. Explicit Non-Goals

Do not add:

- Sidebar navigation.
- Watchlists.
- News feed.
- Trading indicators.
- Multiple dashboards.
- User authentication.
- New routing architecture unless an isolated prototype route requires it.
- New charting library.
- New API endpoints.
- New backend services.
- Redis, Kafka, Celery, or other infrastructure.
- New market-data polling.
- New Telegram scheduling or alert logic.
- Tax or pricing formula changes.

The goal is a focused redesign of the existing bullion dashboard, not a product expansion.

---

## 25. Prototype Acceptance Checklist (v2.1)

### Visual System

- [ ] Light theme uses warm ivory and restrained metal accents.
- [ ] Dark theme uses warm charcoal, not pure black.
- [ ] Instrument Serif appears only in brand, page heading, and metal names.
- [ ] Geist and Geist Mono are used for UI and figures respectively; tabular numerals everywhere figures align.
- [ ] Gold and silver cards share one component structure.
- [ ] Borders and shadows restrained.
- [ ] Focus states visible in both themes (light `#2456A8`, dark `#7FB0FF`).
- [ ] Background glow/grid respects §11.3 contrast rule.

### Dashboard Content

- [ ] Header includes brand, status pill, theme switch.
- [ ] Status pill is the only place showing feed state and last update.
- [ ] Intro includes heading and IST context.
- [ ] Market strip shows Gold 24K/22K per 10 g, Silver per kg (₹), and source.
- [ ] Only INR values; no USD figures anywhere.
- [ ] Gold card: purity, spot, unit, movement, sparkline, landed, range, `"Calculate for any weight"`.
- [ ] Silver card: same structure with 999 purity.
- [ ] Spot and estimated landed clearly distinguished.
- [ ] Today's range displayed where data exists; neutral when not.
- [ ] History supports Live, 1D, 7D, 30D.
- [ ] Chart selector shows 24K, 22K, 18K, Silver 999 (no `"All"`).
- [ ] Latest-price tag moves on live updates.
- [ ] Crosshair works by mouse, touch, keyboard; anchors by timestamp; hides if out of window.
- [ ] Telegram section uses configured destination.
- [ ] Calculation disclosure collapsed by default.
- [ ] Weight calculator supports all units, common measures, slider, and worked steps.
- [ ] No control or value duplicated (see §19).
- [ ] Footer disclaimer visible without expanding the calculator.

### Interactions and States

- [ ] Theme switch works and persists.
- [ ] Gold purity selector works in prototype mode.
- [ ] Shared unit toggle works across both cards.
- [ ] Quantity validation works for empty, zero, negative, non-numeric, and above-max.
- [ ] History range selector works.
- [ ] Calculation accordion opens/closes.
- [ ] Calculator slider, presets, and unit switch update every step and the grams line.
- [ ] Live-only preview state demonstrates the live experience.
- [ ] Delayed / Closed / Unavailable are defined (§17) and implemented in production code paths.
- [ ] Empty chart and chart-error states demonstrated.
- [ ] Loading skeleton state demonstrated.
- [ ] Data-unavailable state demonstrated.

### Live Behaviour (per §18)

- [ ] `"Xs ago"` updates at 1 s granularity; staleness transitions at 30 s and 2 min.
- [ ] Flash fires only on value change, 600 ms ease-out.
- [ ] Ticker scrolls, pauses on hover/focus, is `aria-hidden`.
- [ ] Crosshair survives live updates as specified.
- [ ] Live buffer holds ~60 readings.

### Responsive and Quality

- [ ] Desktop layout reviewed (`≥1440`).
- [ ] Tablet layout reviewed (`900–1180`, `760–899`).
- [ ] Mobile layout reviewed (`480–759`, `<480`).
- [ ] `320 px` width has no horizontal page scroll.
- [ ] Keyboard navigation works.
- [ ] Focus states visible.
- [ ] Existing tests pass.
- [ ] Production build passes.
- [ ] Reduced-motion path verified per §23.1.

### Business-Logic Protection

- [ ] No backend code changed.
- [ ] No API contracts changed.
- [ ] No price provider changed.
- [ ] No USD/INR conversion logic changed.
- [ ] No purity or landed-price calculations changed.
- [ ] No tax configuration changed.
- [ ] No polling or history retrieval logic changed.
- [ ] No Telegram scheduling or delivery logic changed.
- [ ] Prototype fixtures cannot overwrite production data (§22).

---

## 26. Final Design Recommendation

Build in this priority order:

1. **First screen:** brand, status pill, market context, gold/silver prices.
2. **Second priority:** unit toggle, landed explanation, price history.
3. **Supporting information:** Telegram, calculator, disclaimers.

Evaluate the prototype on:

- How quickly users understand the actual market price.
- How clearly they distinguish international spot, INR spot equivalent, and estimated landed value.
- How comfortably the dashboard works on mobile.
- Whether both themes preserve hierarchy and readability.
- Whether the redesign preserves existing application behaviour.

Do not merge until visual review, responsive checks, accessibility checks, tests, and production build are complete.

---

## 27. Implementation Handoff Instruction

Use this document as the source of truth.

Before changing code:

1. Inspect the current repository and identify existing components, composables, styles, and calculations.
2. Reuse completed design-system and data-layer work.
3. Implement in an isolated branch or route.
4. Keep prototype fixtures separate from production data (§22).
5. Preserve every existing backend contract and business rule.
6. Capture screenshots at desktop, tablet, and mobile sizes per Phase 1.
7. Run the existing test suite and production build.
8. Present the prototype for review before merging.

Expected result: a polished, responsive Bullion Desk prototype combining the editorial warmth of Bullion Journal, the structured clarity of Fintech Atlas, and the numerical precision of Market Terminal — without changing the existing backend or business logic.

---

## Summary of v2.1 Changes

- **§0 replaced** with a version header + explicit override index, so v2 decisions are traceable to the sections they supersede.
- **Table of contents added.**
- **§7 rewritten** to match §0 (cards no longer carry quantity/breakdown; only the calculator does). §7.10 promoted to a full **§19 "Content ownership."**
- **§5.2 / §17 / §22 (now §25)** — status-card duplication and demo-state requirements removed; new Live-only preview rule stated; new state table maps to the pill.
- **§11** — dark theme gains the missing **Focus** and **Muted text** tokens; §11.3 gradient rule reconciled with v2.
- **§12** — Instrument Serif / Geist / Geist Mono replace Georgia and the system stacks; font loading rules added.
- **§8** — series swatch colours for both themes; keyboard bindings; touch model; crosshair anchoring rule; downsample rule; table alternative placed.
- **§10.2** — per-unit slider ranges, preset unit-switch rule, sync rule, rounding, GST order, `aria-valuetext`/radio-group, exact validation copy.
- **New §18 "Live data contract"** — cadence, staleness thresholds, flash rules, ticker, crosshair-under-live, buffer size.
- **New §22 "Prototype fixtures"** — file names, gate rule, guard suggestion.
- **§23** — performance table updated (Google Fonts); new §23.1 reduced-motion replacements; new §23.2 accessibility mechanics (live region, chart table, focus order, switch role).
- **§25 checklist** rewritten — removed stale Georgia/no-font/demo-state items; added live-behaviour, reduced-motion, and calculator-preset checks.
- **Small fixes** — §10.2 GST order, sovereign `"8 g (standard)"`, `Intl.NumberFormat` spec, IST calendar day for `"today"`, `"Calculate for any weight"` behaviour, `useTheme.js` persistence, §19 table, missing dark tokens.
