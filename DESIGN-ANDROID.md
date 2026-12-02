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
