# Frontend Design — Bullion Desk Dashboard

This is the design document for the web dashboard (`frontend/`, Vue 3 + Vite + ECharts).
It records what the current UI is, what it is trying to be, and what should change — in that
order. It is a review and a plan, not a redesign proposal for a different product.

**Status:** the current implementation is already close to its own intent. Most of what follows
is *resolving conflicts between what the code promises and what it delivers*, not starting from
a blank page. The one genuine gap is that the calculator is an explanation, not a calculator.

**Relationship to other documents**

- `PLAN.md` §5 sets the colour direction and three rules (gold = metal, amber/red = attention,
  blue = interaction; contrast measured, not assumed). **This doc follows §5 and does not
  re-litigate it.** Where this doc proposes a token, it is an implementation of §5.
- `REVIEW.md` B6 records the frontend defects (WebSocket label, hardcoded tax, dead CSS).
  Those were fixed in the source; §7 below records what the fix changed.
- `.superdesign/init/` holds the machine-readable repo context Superdesign uses to generate
  drafts. This doc is the human-facing counterpart.

---

## 1. What the product is, and who uses it

**Product.** A single page showing live India gold and silver spot (INR, duty + GST included),
a history chart, a purity/silver rate table, a Telegram-delivery status panel, and an
explainer of how the prices are computed.

**Users.**

1. **The operator** (primary, and the majority of the traffic) — watches the dashboard to
   confirm the bot is healthy: is the feed live, did the last send land, when is the next one.
   They care about *status and cadence*, not pretty charts.
2. **The curious customer** (secondary) — looks at the quote cards and the chart, and maybe the
   calculator. They care about *the number and its basis* (per gram vs per 10 g, with or without
   tax).
3. **Nobody else.** There is no routing, no accounts, no forms. That shapes every decision
   below: one screen, high scanability, dense but legible, no navigation chrome.

**Operating environment.** A Cloudflare Pages static build talking to a Worker API. Loaded on a
desktop first, opened on mobile by people who check prices on the go. Two themes
(system/persisted). The page polls rather than pushes, so it must be honest about being *saved
data* while the feed is down — that honesty is the core design tension of this screen.

**Primary tasks, in order.**

1. "Is it live or saved, and what is the number right now?" (top of screen, 2 seconds)
2. "How did it move today?" (change vs the day's first reading)
3. "How has it behaved this week / month?" (chart + range)
4. "Did the bot actually send my Telegram message?" (delivery column)
5. "Where does this price come from?" (calculator explainer)

The layout should make 1–3 the first screen and 4–5 reachable without scrolling past noise.

---

## 2. Information hierarchy

The current page is correct but not ordered by those tasks: the delivery panel and the calculator
sit at roughly the same visual weight as the price cards, and the chart is inside a two-column
grid beside the purity table. Recommended hierarchy:

| Priority | Region | Why here | Change |
| --- | --- | --- | --- |
| 1 | Feed status + the two quote cards | Answers "live or saved, what now" | Keep; make the stale state unmissable |
| 2 | Market strip (source, USD/INR, spot status) | Context for the numbers, not the headline | Keep, but visually subordinate (it already is) |
| 3 | History chart + range switch | Task 3; the chart is the "wow" but not the "now" | Keep full width, not half of a split |
| 4 | Delivery status | Operator task 4; low frequency of interest | Move to a compact status band, not a tall sidebar |
| 5 | Purity/silver table | Reference data | Keep, collapsible or below the fold |
| 6 | Calculator explainer | Task 5; long prose | **Convert to a modal/on-demand panel** (see §6) |

The current `.analysis-grid` puts the chart and the purity table side by side at 1.65fr / 0.85fr
and the delivery aside beside them. That is defensible on a wide screen, but it makes the
delivery panel — a secondary status — as tall as the chart. The smallest improvement that
respects the plan is to let the delivery panel become a **full-width band under the quote
cards** and let the chart own its row, rather than compressing the chart to make room.

---

## 3. Visual direction

### 3.1 Current direction (and why it works)

Warm-neutral, flat, editorial. White cards on a cool-grey page, a warm gold accent for the gold
metal and a neutral silver for silver, blue reserved for interaction. Borders instead of
shadows (`--shadow` is applied to the delivery card only). This is the right direction for a
market tool: it is calm, it reads well at a glance, and it does not compete with the numbers.

**Do not drift away from it.** In particular, do not add gradients, glassmorphism, glow, or
decorative blobs. The page's credibility comes from being a precise instrument, not a landing
page.

### 3.2 The metal-as-colour rule (PLAN §5, carried forward)

- **Gold is the metal.** `--gold` on the gold card's top border and in eyebrow text.
- **Silver is the metal.** `--silver` on the silver card.
- **Amber/red is attention.** `--up` / `--down` only for change, never for identity.
- **Blue is interaction.** `--accent` for focus rings and interactive affordances.
- **Staleness is neutral, not gold.** The current stale chip is gold-on-gold-soft, which reads as
  "gold price". Per PLAN §5 it needs a neutral `--stale` token so "not live" is not confused
  with "gold". This is the single most important colour fix on the page.

### 3.3 Typography

One sans stack (`--font-sans`). `--font-serif` is declared but unused — either use it for the
`h1` (an editorial, bulletin feel) or delete the token. Recommendation: **delete it**; the page
is an instrument, and an unused token invites a future designer to reach for a serif that the
rest of the system does not use.

Scale actually in use, and what it should be:

| Role | Now | Should be |
| --- | --- | --- |
| Eyebrow / label | 10–11px, 800, `.12em` tracking, uppercase | Keep — excellent |
| Body / secondary | 12–13px | Keep |
| Panel title | 17px, 750 | Keep |
| Page title | clamp(26, 3vw, 36), 720 | Keep |
| Quote value | clamp(34, 4vw, 46), 700, `-.045em` | Keep — this is the hero number |
| Chart/table metadata | 10.5–11px | Keep, but confirm ≥ 4.5:1 in both themes |

The hierarchy is already strong: the quote value is unambiguously the largest thing, labels are
small and tracked, and metadata is quiet. The risk is the opposite — too many sizes at 10–13px
in dense regions (market strip, delivery facts, chart table). Keep the label tier at 11px and
nothing smaller, ever.

### 3.4 Spacing, radius, elevation

- Card padding 17–22px, gaps 14–18px, page padding 30/32px desktop → 20/14px mobile. Consistent.
- Radii: `--radius: 14px` is the token, but most cards use 10–11px. Pick one radius family:
  either 10px for data cards and 14px for the page shell, or unify on 12px. Mixed radii across
  nearly-identical cards reads as accident.
- Elevation: flat by default, one shadowed card. That is correct. Do not add elevation to the
  quote cards to "lift" them; their importance is carried by the number, not the shadow.

### 3.5 Density and the two audiences

The operator needs density; the customer needs legibility. They conflict on the same page.
Resolution: keep the dashboard dense for the operator, but make the *numbers* large and the
*supporting data* quiet and visually subordinate (which is already the case). Do not add a
separate "customer mode" — that is scope the plan does not fund.

---

## 4. Layout and responsive behaviour

Current breakpoints: 1000px (tighter analysis grid), 760px (single column), 460px (feed summary
wraps, smaller quote value), plus 640px in `HeaderBar.vue` for the market status.

Recommended adjustments:

1. **Chart full width.** At ≥ 1000px the chart is in a 1.65fr column beside the purity table.
   A time-series chart needs horizontal room; consider chart-first, purity below it once the
   viewport passes ~1100px, or keep the split but cap the purity column's height with its own
   scroll (it already scrolls internally).
2. **Delivery band.** Move the aside below the quote grid as a full-width row of three facts
   (Last sent / Next send / Sends every) plus the log list, rather than a sidebar of equal height.
   This also fixes the height mismatch on medium screens.
3. **Quote cards** must stay equal height (`grid-auto-rows: 1fr`, already set) and the change
   footer pinned to the bottom (`margin-top: auto`, already set). Good — do not break this.
4. **360–400px:** the quote value drops to 36px; verify `₹1,12,446` (10 chars) still fits without
   wrapping. If it does not, allow the value to shrink to 32px rather than wrapping the number.
5. **Landscape phone / short height:** the chart's fixed 340px height plus the table scroll is
   fine, but the intro block (h1 + lede + feed summary) can dominate. Consider collapsing the
   lede to one line under ~640px.

There is no horizontal overflow risk today because the grids use `minmax(0, 1fr)` and the data
regions have `overflow: auto`. Keep that pattern.

---

## 5. Components

### 5.1 Quote card (Gold / Silver)

Anatomy: symbol eyebrow → name → live/stale pill → **large 10 g value** → per-g + incl.-tax detail
→ change footer (pinned bottom).

Strengths: the number is the hero; the basis (10 g) is stated once; the tax detail is present
but quiet; the change is a separate labelled row, not just a coloured number.

Gaps and fixes:

- **Stale state.** The pill is gold-tinted when not live (see §3.2). Use a neutral `--stale`
  treatment (neutral background, neutral text, and the word "Stale"/"Unavailable" — never colour
  alone; the text is already there, which is correct).
- **The `incl. tax` figure** should be visually distinct from the per-g figure, currently both
  are plain text in a wrapping row. A subtle separator or a second, quieter line is enough.
- **No basis confusion.** The card says "Indian spot price, including import duty and GST" — good.
  Keep that hint on both cards; it is the sentence that prevents the most common misreading.
- **Change label** currently reads "Change today … since the first reading today". That is
  accurate but wordy in a 11px footer. Consider "vs today's open" with the same meaning; verify
  against what `open` actually is (first reading of the day) before changing the words.

### 5.2 Chart panel

Anatomy: eyebrow + title + caption → range switch (1D/7D/30D, `aria-pressed`) → chart → optional
data table (`<details>`).

Strengths: the range switch is a proper segmented control with state exposed to AT; the chart has
a `role="img"` label and a real table fallback; the table is collapsed by default; a real time
axis keeps gaps proportional.

Gaps and fixes:

- **Empty state** is good ("No saved readings in this range" + why). Keep.
- **400 handling.** The plan (§9.6) will make the backend return 400 for an unsupported range.
  The frontend must then show a message, not a blank chart. This is a required state to design
  now, even though the backend change is later: a "That range is not available yet" empty state.
- **Loading** is currently just the global "Connecting…" while `prices` is null. The chart has no
  skeleton. A 340px neutral block with the range switch still interactive (or disabled) is enough.
- **The summary announcement** now includes latest values and units (fixed). Keep the table
  collapsed so the visual chart stays primary.

### 5.3 Purity / silver table

A real table with `<th scope>`, an `sr-only` caption, and a scroll region with `tabindex="0"`.
Correct. The only design note: it sits beside the chart at desktop and below it at mobile, and
its header currently carries no visual "panel" treatment beyond the global `.panel` class. Give it
the same heading treatment as the chart (eyebrow + title) so two adjacent panels read as a pair
rather than one being a chart and the other being a raw table.

### 5.4 Delivery panel

Anatomy: eyebrow "AUTOMATION" + title + status dot → state label → optional error → `<dl>` of
three facts → note → `NotificationLogs`.

Strengths: the dot and the label always agree; there is an explicit error line; the facts are a
definition list; the note sets expectations ("missed intervals are not replayed") — that sentence
is genuinely useful and should stay.

Gaps and fixes:

- **Height mismatch** with the chart (§4.2) — resolve by moving to a band, per §4.
- **Status mapping** is good but the dot has no text label adjacent inside the same element
  (the label is in `.delivery-state`, separate). Fine for AT because the text is present, but
  consider `aria-hidden="true"` on the dot so it is not announced as a stray graphic.
- **Log list** shows event, time, note, error, destination (once, if shared) and a status pill.
  The `last_error` text can be long and internal; the plan says failure notices must not leak
  internal detail. For an operator-facing dashboard, internal detail is acceptable — but it should
  be visually secondary (it is: `.log-meta`) and the panel should have a way to distinguish
  "our bug" from "Telegram blocked the chat".

### 5.5 Calculator explainer

This is the current state: a prose section, not a calculator. It explains USD/oz → INR → duty →
GST, prints the constant (1 troy oz = 31.1034768 g), and gives a worked gold example using the
live rates and the backend's effective tax rate.

**Recommendation: turn it into an on-demand panel (modal or `<details>`/"How is this computed?"),
not a permanently visible section.** Reasons: it is reference material, it is the longest text on
the page, and it competes with the numbers for attention. When opened, it should offer the actual
calculation (metal, quantity, unit, purity, making %, GST) and use the same `market/calc.ts` the
bot will use — that is the plan's §9.4 and the real feature. Until then, keep the explainer but
make it collapsible so the page stays about prices.

If a modal is used: it needs a focus trap, `Esc` to close, `role="dialog"` + `aria-labelledby`,
and it must return focus to the trigger. Those are non-negotiable; the existing a11y surface is
good enough that a modal should not regress it.

---

## 6. States to design (and whether they exist)

| State | Exists today? | Notes |
| --- | --- | --- |
| Loading | Partial | Global "Connecting…" only; chart has no skeleton |
| Empty | Yes | Chart empty state; "No sends yet" |
| Error | Yes | `role="alert"` banner; per-fetch `error` |
| Partial (some data, some failed) | Yes | `allSettled` keeps last-good per endpoint; the banner is page-wide, not per-region |
| Stale feed | Yes | Banner + pill + delivery "paused" |
| Success / fresh | Yes | "Live prices" + live dot |
| Disabled / blocked | N/A on this page | Operator action is a later panel (P2) |
| Modal open (future) | No | Must implement focus trap, Esc, return focus if added |
| Unsupported range (future) | No | Needed for the §9.6 400 handling |

The one that is *missing by design today* is per-region partial failure: if `/logs` fails but
prices are fine, the page shows a page-level error and the delivery panel goes stale-looking.
That is acceptable at two consumers, but the panel should render its own "unavailable" state
rather than inheriting the page error.

---

## 7. Accessibility

Verified good (do not regress): skip link to `#main`; one `<main tabindex="-1">`; labelled
regions; real tables with `scope` and captions; `aria-live` regions for feed/delivery/data;
`aria-pressed` on the range switch; `:focus-visible` outlines; `prefers-reduced-motion`; the chart
is a labelled `role="img"` with a table fallback; the theme toggle has a dynamic accessible name.

Required, and currently partly missing:

1. **The chart is `role="img"` with a static label.** That is correct for a snapshot, but a
   screen-reader user cannot explore points. The `<details>` table covers it — the only gap is
   that the table is collapsed and the summary text does not promise data. Change the summary to
   "View these readings as a table (N rows)" so the content is discoverable.
2. **Colour-only status** is avoided in the quote cards (text "Live"/"Stale" is present). Keep it
   that way in the delivery panel too — the dot must never be the only signal.
3. **The `aria-live` regions** are three separate polite regions. That is fine, but rapid feed
   updates should not spam them; the current implementation only announces on *change of state*
   (live/saved/stale), which is the right behaviour. Preserve it when refactoring.
4. **Touch targets.** Range-switch buttons are 40px min-width with ~5px padding — small. At
   mobile, raise to at least 44px height. The theme toggle is an icon button with text; confirm
   its rendered height is ≥ 44px on mobile.
5. **Contrast** must be measured in both themes, not assumed from hex values (PLAN §5). The
   source comments claim ≥ 4.5:1 for the text-safe pairs; verify, especially `--mute` on
   `--panel` in dark mode and the `--gold` eyebrow on `--gold-soft`.

---

## 8. Interaction and motion

- The only transition is a 0.2s background/color fade on `body` for the theme change. That is
  appropriate. Keep it and respect `prefers-reduced-motion` (already global).
- No hover-only affordances exist; every control works on touch. Good.
- The theme toggle should announce its effect; it has an `aria-label` that describes the *action*
  ("Switch to dark mode"), which is correct.
- Chart interactions: ECharts tooltip/legend are present. There is no crosshair/highlight custom
  behaviour; that is fine — do not add animations that delay reading a price.

---

## 9. Design debt and recommended sequence

Ordered by impact per unit of work; each is independently shippable.

1. **Stale-state token (neutral, not gold)** — one token + the pill/dot classes. Highest
   information-value fix: it prevents "not live" being read as "gold".
2. **Calculator as an on-demand panel** — collapse the explainer; implement the real calculator
   behind it when §9.4 lands. Removes the page's longest text from the primary view.
3. **Delivery panel as a band** — improves hierarchy and fixes the height mismatch; no data change.
4. **Chart 400 + loading states** — required by the §9.6 backend change; design the empty states
   first so the backend change cannot leave a blank chart.
5. **Radius + type-token cleanup** — unify card radii; delete the unused `--font-serif` or use it
   deliberately. Cosmetic, cheap, reduces future drift.
6. **Touch target bumps** at 460px (range switch, theme toggle).
7. **Extract `PriceChart` and `HeaderBar`** as Superdesign components (see
   `.superdesign/init/extractable-components.md`) once the second consumer of either exists —
   not before. Extracting for a single page is speculative.
8. **`App.vue` split** — only as part of P5/5.3, and only after the above, so the split is
   structural rather than a move of the same monolith.

---

## 9b. Refinement pass (Superdesign draft, completed)

Draft: project f00f9ba1-c474-479e-9693-63f21165895a, draft 55863da3-cd07-464e-8233-9a071eec3a4d

A design draft was generated from the real page (single render branch, template at
`App.vue:323-557`, real components and the light-theme token block) and then refined
in place. The first pass faithfully reproduced the layout but invented five things the
real UI does not have; each was corrected and verified by re-reading the generated HTML.

| Defect in the first pass | Fix |
| --- | --- |
| Telegram Delivery as a **dark inverted panel** (`bg-[#15181d] text-white`) | Now a normal light `.panel` card, same treatment as the quote cards |
| Status dot with a **green glow** shadow; header dot with `animate-pulse` | Both removed — static indicator, no glow, no pulse |
| Invented source text **"Bullion Desk Pro"** | Real provider naming, plain label |
| `₹61,245.00 incl. tax` — an unrelated number under `Per g ₹7,245.00` | Now `₹72,450.00 per 10g incl. tax`, a coherent 10× relationship |
| Silver row's last cell read **`₹91,200.00 / kg`** in a "Per 10 g" column | Now `₹912.00`, consistent with the column |
| Chart risk: added series/gradients/annotations | Kept as a plain two-series line chart (gold `#8a5a12`, silver `#69717d`), 08:00–18:00 |

The one dark tile that remains is the header **brand mark**, which matches the real app
(`bg-[#15181d]` rounded square with the cross icon). That was checked and deliberately kept.

**Verified:** no `animate-pulse`, no glow, no "Pro", no `/ kg`, and exactly one dark
element (the brand tile). The draft is the design target; the actual repo changes are
§9's sequence, and none of them is applied to `frontend/src` by this step.

---

## 10. Acceptance for any design change

- `vite build` exits 0; no visual diff in the quote cards and chart for the unchanged states.
- Both themes inspected at 1440, 768 and 390px; no horizontal overflow; numbers do not wrap.
- Contrast re-measured in both themes for every text/background pair in use.
- Keyboard-only pass: skip link → header toggle → range switch → table → logs, with visible focus
  throughout and no lost focus.
- Screen-reader pass: the page still announces feed state changes once (not per update), the chart
  table is reachable, and the delivery status is readable without the dot.
