# HSW Orders on Android: how the shell is designed

The HSW design system (web `DESIGN.md`, `src/tokens.css`) is unchanged: paper, ink, hairlines, the teal as a fill with ink on it, the web's sizes and radii. This note covers how the native shell applies it, and which design principles it follows and where. Code references are under `app/src/main/java/au/com/hsw/orders/`.

## Direction
- **Product:** the shop-floor app HSW staff use to price, order, count, label and quote. **Character:** steady, practical, warm. **World:** a storage shop: paper, shelves, the teal shelf-label strip.
- **The moment:** opening an area from Home. The tile grows into the area's screen, and shrinks back into it on back (`Modifier.areaBounds`, `ui/theme/Motion.kt`; used on the tiles in `ui/screens/HomeScreen.kt` and on `AreaPage` in `ui/Chrome.kt`).
- **The signature:** the shelf strip, a 4 dp teal band along the bottom edge (`Modifier.shelfStrip`, `ui/components/Hsw.kt`). It marks only the current thing: the "Continue in …" tile on Home and the chosen tab of an area's own tab strip (`Segmented(shelf = true)`, `AreaTabs(shelf = true)`). Filters and other segmented choices never get it.
- **Type:** Source Sans 3, the web's face (Myriad Pro's stand-in), bundled as Google Fonts' official variable font (`res/font/source_sans_3.ttf`, SIL OFL 1.1 in `licenses/SourceSans3-OFL.txt`). Hierarchy comes from size and colour; Light is used only for the large page title (`displaySmall`), negative tracking only on the large titles (`ui/theme/Type.kt`).

## Material Design 3
| Principle | Where and how |
|---|---|
| Top app bars | `HomeTopBar` and `AreaTopBar` (`ui/Chrome.kt`) are Material `TopAppBar`s, 64 dp. Home: the wordmark at the left, the bell and the account on the right. An area: a back arrow, the area's name, the bell and the account. |
| Scroll-aware bars | Both use `TopAppBarDefaults.pinnedScrollBehavior()` through `nestedScroll` on the page: at rest the bar is the page's paper with no rule; once content scrolls under it the bar takes paper-2 and a hairline (`underRule`). On Home the large title (the store) and the date sit at the top of the page and fold into the bar as they scroll under it (`HomePage`). No area code changed for this: nested scroll comes from the areas' own lists. |
| Navigation | Back from an area always goes Home, as before. The account and its actions moved into a `ModalBottomSheet` (`AccountSheet`), the usual Android place for them. |
| 48 dp targets | `HswNative.touch` (`ui/theme/Theme.kt`): `HswButton` is at least 48 dp tall; bar actions are `IconButton`s (48 dp); the sheet's rows are 56 dp; the support link on sign-in is 48 dp. |
| Edge to edge | `MainActivity` draws under the system bars with dark status-bar icons on paper (light-only app, even in system dark mode) and a paper scrim behind three-button navigation. Bars and pages take their insets (`TopAppBar` window insets, `Scaffold`, `safeDrawingPadding` on sign-in). |
| Predictive back | `android:enableOnBackInvokedCallback="true"`; the shell's `PredictiveBackHandler` (`ui/App.kt`) seeks the Home/area transition with the swipe (`SeekableTransitionState`), so the area shrinks toward its tile as you swipe; letting go goes Home, cancelling settles back. Areas' own back handlers (sheets, George, the tour) still come first. |
| Motion | One easing family, the web's `--ease-out`, `--ease-in`, `--ease-in-out` (`ShellMotion`), with durations from `HswDuration`, nothing over 400 ms, transform and alpha only. Under Reduce Motion every one becomes a plain 150 ms fade and the container transform is off. |
| Colour roles | Material's surface roles (dialogs, sheets, menus, date pickers) are mapped to the paper tokens and its extra-large shape to the entry radius (`ui/theme/Theme.kt`), so no Material default tint or 28 dp corner shows through. |

## Laws of UX
| Law | Where and how |
|---|---|
| Fitts | On Home the most likely next step, "Continue in …", is the biggest target, first and full width. Sign-in's button is full width and directly under the fields. The account's actions are in a bottom sheet, in thumb reach, rather than small buttons at the top. |
| Hick | The top bar went from five controls (Home, bell, ?, Sign out, logo) to two actions plus back. The tour, sign out of every device and sign out are together in one sheet. One primary button per screen (two-step set-up's "Open in my authenticator app" is now secondary under "Turn on"). |
| Jakob | It behaves like other Android apps: a back arrow at the top left, the account behind the avatar at the top right, a bottom sheet, predictive back, password managers fill the sign-in (`contentType` autofill hints), IME Next moves between fields and Done submits. |
| Proximity and common region | Each tile is one region: icon, name and the whole blurb together, icons all in one column, pairs of tiles the same height. The sheet groups who you are (name, email, role) above a divider and what you can do below it. |
| Doherty (under 400 ms) | Every press scales down on touch-down (`pressFeedback`) and shows a ripple; the bar's surface and hairline answer to scroll at once; the container transform completes in 400 ms. |
| Peak-end | The peak is the tile growing into the area; the end of each visit is the area settling back into its tile, so Home is where you left it. |

## Apple HIG ideas, applied the Android way
- **Clarity:** Home's title says where you are (the store, or "All stores") and the date; no greeting or instruction copy. Short labels have no trailing full stops.
- **Deference:** the bar is the page's own paper until content scrolls under it; teal is reserved for the shelf strip, the primary button and the tile icon's soft square.
- **Depth:** the area grows out of its tile and returns to it, so where you are in the app is shown by motion, not by more chrome.

## Rules for new screens
- Use `AreaPage`'s bar; do not draw another top bar inside an area.
- Use `Segmented(shelf = true)` only for an area's own top-level tabs.
- Lists with stable keys: `animatedItems(list, key = …)` in place of `items(…)`.
- First-time entrances: `Modifier.riseIn(index, enabled)`, once per screen region.
- Check it at 390 dp and add it to `ShellScreenshotTest` if it is part of the shell.

## Inside an area
Settled on Order, Customer order, Price check and Labels, then Stock take, Stock transfers, Sales, Admin, George, the bell and the tour; any new screen follows the same rules. The pieces live in `ui/components/Area.kt` (plus `HswButton(icon = …)` in `Hsw.kt`).
- **No second title.** The bar already names the area, so a screen opens with `ScreenLead`: one line that says what this screen is for or where it is (the store, the sync time, a count), with an optional muted detail line and a trailing chip. The Builder is the one exception: it keeps the document's own name as a `titleLarge` heading, because that changes (quote, invoice, measurements).
- **One card.** `HswCard`: paper-2, a 1 dp rule edge, the card radius, `spaceMd` padding, `spaceXs` between rows (`selected = true` swaps in the 2 dp teal edge for a line already on the order). Never a card inside a card: inside one, separate parts with `Rule()` and spacing. `OrderCard` and `Block` are now `HswCard`.
- **Headings.** `SectionTitle(text, count = …)` heads a list section (`titleLarge`, a muted tabular count beside it). Card titles are `titleMedium` or `titleLarge`, never `displaySmall` except for the one big figure a screen is about (Price check's price).
- **Figures.** Every amount, quantity, code and date uses `.tabular()`. A label with its value on one line is `ValueRow` (label muted on the left, value on the right, 28 dp tall); three or four figures side by side are `StatGrid` (equal columns, label `bodySmall` muted above a `titleMedium` value). `FactRow` and `LedgerRow` are `ValueRow`.
- **One primary.** One teal button per screen, the thing most people came to do: Copy for NAV, Save, Print, Order this item. Per-card actions are secondary; destructive ones are `DangerButton` (now the same height, padding, press and focus ring as `HswButton`). In a dialog the actions are end-aligned with the primary last.
- **Bottom bars.** `BottomBar`: paper-2 with a hairline on top, its colour drawn on under the navigation bar so it reaches the edge, at least 72 dp, the figure on the left and the primary on the right (thumb reach). Give the list `BottomBarRoom` of bottom padding so the last row clears it.
- **Filters.** An area's own tabs and two or three way switches are `Segmented`. A filter with more choices is `FilterChips`: chips that wrap, never scroll sideways, 40 dp to see and 48 dp to touch.
- **Show and hide.** `Disclosure` (48 dp, the chevron turns 180° in `durShort`, snaps under reduced motion). `aside = true` for help text (link colour), `false` for a section heading (ink).
- **Icons.** Only the 24 dp `LineIcon` set (chevron down and right, close, plus, minus, check, up, down, flag, calendar, scan, chart, document, print, and the shell's). No text glyphs as icons (▾ ✕ ⚑ × − +). Icon-only buttons are `HswIconButton` (48 dp, outlined, focus ring) with a description.
- **States.** Loading inside a screen is `LoadingBlock(height)`, sized near what it replaces so nothing jumps. Empty and failed use `StateBlock`/`MessageState` as before. No trailing full stop on a one-line label, heading or chip; full sentences keep theirs.
- **Lists.** One row height per kind: a search result is at least 56 dp (name over code, price at the end); a menu item `bodyLarge`.
- **Secondary actions and back.** When a card has one primary and several other things to do, the others are a grouped list of `ActionRow`s (52 dp, a line icon, `bodyLarge`, a chevron) between `Rule()`s under the primary, not a stack of outlined buttons. Going back inside a screen (a detail back to its list) is a quiet `BackLink` (48 dp, the back arrow and a link-coloured label) at the top, never a full-width button.
- **Type weights.** Only 400 and 600: `labelMedium` is 600 like the web's labels and chips, and nothing uses Bold (700) or Medium (500).
- **Charts.** One main chart per screen (Week by week on My store, Units sold on Scan item, Each day on Analytics) at the full height; the others are a step smaller (176 dp). Grid lines are muted and only at 0, a half and the top; axis text is muted and tabular. The accent goes on the one series that matters (this year, this store); last year and averages are a neutral step (`field`). A selected column is shaded `paper3`, and in a bar list the rows not chosen fall back to the neutral. Up and down are `ICON_UP`/`ICON_DOWN`, not ▲▼.
- **Testing.** Split a screen into `XScreen` (effects, launchers, dialogs) and `internal fun XBody(…)` that draws from state, so a Roborazzi test can draw it without a server (see `AreaFakes`).

## Motion and interaction
A staff tool used all day: motion says what happened and where things went, and stays out of the way. Sources were read as reference only: Emil Kowalski's skills (`emilkowalski/skills`: `emil-design-eng`, `animate`, `mobile-native`), wshobson's `mobile-android-design`, `pbakaus/impeccable`, `Leonxlnx/taste-skill`, `nextlevelbuilder/ui-ux-pro-max-skill`, `Dammyjay93/interface-design` and `shadcn-ui/ui`.

| Rule | Source | Where |
|---|---|---|
| Animate by how often it happens: the things done hundreds of times a day (typing, keypad digits, scanning) do not move; tabs and buttons get small, quick motion; popups and first arrivals get the fuller motion. | Emil (`animate`: frequency tiers) | Everything below |
| Press feedback on touch-down, not release: scale 0.97 in 100 ms ease-out, back with a no-bounce spring; Material's ripple is the darken. | Emil (`emil-design-eng`, `mobile-native`: 0.95–0.98, 100–160 ms, react on pointer-down) | `pressFeedback` (`ui/theme/Motion.kt`) on `HswButton`, `HswIconButton`, `DangerButton`, filter chips, Home tiles |
| Enter with ease-out, never ease-in; leave quicker than you arrive; nothing over 400 ms except a sheet. | Emil (`emil-design-eng`: easing table, exit faster than enter) | `ShellMotion.enter`/`exit` everywhere |
| Never from nothing: popups grow from 96 % with a fade, from their centre; counts from 60 %, checks from 80 %. | Emil (`animate`: never `scale(0)`; modals keep a centre origin) | `dialogEnter` on `HswDialog`, `ConfirmDialog`; the bell's count; the button check |
| Springs without bounce for UI; a little bounce only for a confirmation, never on a payment or a delete. | Emil (`animate`: bounce 0.1–0.3, most UI none) | `Motion.snap` for the tab mark, `Motion.pop` only for the bell count and the copy check |
| Interruptible: a moving thing retargets from where it is (the tab mark, a counting figure). | Emil (`emil-design-eng`: transitions retarget, keyframes restart) | `slidingSelection`, `RollingFigure` |
| Stagger 30–80 ms and only on first arrival; it never blocks a tap. | Emil (`emil-design-eng`: stagger) | `riseIn` (32 ms); `animatedItems(entrance = rememberListEntrance())` on Orders, Documents, Stock counts, Stock transfers; Home once per sign-in |
| Reduce Motion means fewer and gentler, not none: movement goes, opacity stays. | Emil (`animate`); ui-ux-pro-max (respect reduced motion) | Every helper reads `rememberReducedMotion()` (system animator scale 0) and falls back to `Motion.reducedFade` or a snap |
| Every control has its states: pressed, focused (the focus ring), disabled (eased, not snapped), busy and done; a busy button keeps its width. | shadcn/ui (accessible components with states); interface-design (missing states read as generated); impeccable (`harden`) | `HswButton(busy =, done =)` with `rememberDone()` |
| Loading shows the shape of what is coming, still: no shimmer, no pulse, and nothing at all for a load under 120 ms. | taste-skill (no holes while loading); impeccable and ui-ux-pro-max (no harsh or decorative motion) | `Skeleton`, `LoadingBlock`, `LoadingState` (`ui/components`) |
| Data people read does not move for style: a figure only moves when its value changes (or a screen's few headline figures as they arrive), in tabular figures so digits do not shuffle. | Emil (`animate`: data users act on should not move for style) | `RollingFigure` (`ui/components/Figures.kt`) in `StatGrid`, `ValueRow`, `StatTile`, the Order and Builder totals |
| Haptics are small and mean something: a tick on a primary press and a tab change, a reject on a refused sign-in. | mobile-android-design (Material components and touch); Android's own `HapticFeedbackType` | `HswButton`, `Segmented`, `AreaTabs`, sign-in |
| 48 dp targets and a description on icon-only buttons stay as they were. | mobile-android-design (48 dp, `contentDescription`) | unchanged |
| One consistent system: the same few springs and curves everywhere, no new colours or radii. | interface-design ("consistency beats perfection") | `Motion`, `ShellMotion` |

The pieces, so new screens use them rather than their own:
- **Tabs.** `Segmented` and `AreaTabs` draw the chosen tab's paper-3, ink edge and shelf strip as one mark that slides to the new tab (`slidingSelection`); an area's content follows from the side of the new tab (`TabContent`).
- **Show and hide.** `Reveal(open)` under a `Disclosure`: the height grows with the reflow spring and the rows fade in.
- **Figures.** `RollingFigure(text, style)` for a figure that changes on screen; `countUp = true` only for a screen's headline tiles.
- **Feedback.** `Modifier.shake(trigger)` for a refusal (translation only, 320 ms); `Modifier.popOnChange(value)` for a count; snackbars rise as they fade in; lists that already reload through a loading state offer pull to refresh (`RefreshBox`, the paper disc and the link-teal ring: Orders, Stock counts, Stock transfers).
- **Codes never count.** `RollingFigure` moves only amounts, counts and percentages; a date, a barcode or an item number (five or more plain digits, or a leading zero) just changes.

## The staff keypad (store devices)
`ui/screens/StaffLock.kt`. It sits where the sign-in page sits: paper, the logo, the store's name in `displaySmall`, one muted prompt line. No system keyboard: a 3 by 4 keypad of 64 dp keys (paper-2, the card radius, a hairline edge, `pressFeedback` at 0.94, the teal focus ring), `headlineMedium` tabular digits, delete as a quiet key with a line icon. Dots show the digits entered (16 dp; a hairline ring, filled ink with the `pop` spring, snapped under reduced motion). The ID step moves on at 4 digits without saying whether the ID exists; on the passcode step the ID is a quiet link back. A wrong passcode shakes the dots (translationX only, 320 ms; under reduced motion only the message) with a reject haptic; each key gives a keyboard-tap haptic. The message line keeps its height so the keys never move, and is a polite live region. "Sign out of this device" is a quiet link under the keys, confirmed first.
