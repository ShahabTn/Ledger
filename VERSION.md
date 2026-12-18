# Ledger XAU — version marker

## NEW TAB "Anti-Martingel-Claude" + 3 Dashboard cards (branch ledger_2 ONLY, not on Ledger&SS or main)
- Plan against reality with a risk ladder. Files: src/antimart.js, src/antimart.css, wiring in src/index.html, three cards in src/dashboard.js (above the KPI strip (ledger_2 has no Guardrail yet)).
- Soll = the daily targets of Calendar & Plan (Compound Simulator). Nothing is typed in twice; the tab only reads them. Needs a plan start day there.
- Ist = what you typed for the day in the calendar, otherwise your MT5 campaigns. Day = close date of the campaign (same rule as the calendar). The account picker on the MT5 tab applies.
- Ladder: start risk 0.2 %, +0.2 % after a win, loss rule (one step down / back to start / two steps down / house money), max 1.5 %, reward 1:2. A day ends at its target or at the Compound Simulator's daily max loss. The last trade is shrunk so a win lands on the target. A missed day never raises the next target or risk. Settings are saved in ledger_antimart_v1.
- Ladder check per trade compares the LOTS you used with the lots the ladder allowed, using your usual stop (the Compound Simulator's stop, or its automatic one). Risk in $ is an estimate (lots x 100 x stop), not the stop you really set. Tolerance default 15 % of the lot. "At ladder size" is the same entries and exits with the size scaled, an estimate.
- Tab: settings strip, 5 boxes (Soll balance, Ist balance, gap, days at target, ladder followed), Soll-vs-Ist chart with hover, day table, per-day ladder vs real trades, next trade card (risk %, $, lot, what is left to target and to the daily limit). KPIs compare balances as of the last finished day.
- Dashboard: Today ladder (profit vs target, next trade), Ladder followed (last 10 trades), Plan record (days at target, gap to plan). Clicking a card opens the tab.
- Texts in en / de / fa (fa is right-to-left; numbers are kept left-to-right inside Persian text). Skins via the usual variables.
- Tested only in the browser stub with 12 made-up campaigns on 4 days (numbers checked by hand against the mockup), the ladder maths against an independent Python version (4 loss rules x 5 sequences, 0 mismatches), dark and light skin, de and fa. NOT tested in real Electron, not against real MT5 data, not with several accounts.
- Not done: per-day target override beyond what Calendar & Plan already allows; Friday-double days use the plan's own target; multi-account balances are the plan's single account size.

## Q&A tab: a question no longer shows twice (branch Ledger&SS)
- Bug: one saved question could be drawn two (or more) times. The list drawer waits for each screenshot to load, and several parts of the app call it at the same moment (start, tab switch, sync); each one cleared the list and then added the card. The counter ("1 shown") was right, the list was not.
- Fix: cards are built off-screen and only the newest run puts them on the page.
- Tested: the real function in a browser with a slow screenshot loader, 3 calls at once: old code 3 cards, new code 1 card. Not tested in the full app or Electron. Other tabs may have the same pattern; not checked.

## MT5 tab: hidden positions no longer squished (branch Ledger&SS)
- Bug: with the eye switched on, hidden positions showed as tiny crushed rows ("C 14 F S 0 $"). Two different things shared the CSS class `mtAnHiddenRow` (the table row and the "hidden legs" bar), so the row became a flex box. The table row now has its own class `mtAnHidRow` (dimmed, normal table layout).
- Tested only by rendering the real CSS rule in a browser (row stays `display:table-row`), not in the full app and not in Electron.

## NEW TAB "Exit Str." (branch ledger_2 ONLY, not on Ledger&SS or main)
- New tab after MT5. Idea and first draft from Gemini (MaeMfeXRayTab.tsx, React), rebuilt in plain JS
  in our own style: src/exitstr.js, src/exitstr.css, wiring in src/index.html.
- Question it answers: what would your real MT5 campaigns have made with a stop cap, a fixed
  take-profit and a move to breakeven? Toolbar ($|R, tag, session), 4 comparison boxes, MAE-vs-MFE
  map, exit rule simulator (+ computed sweet spot), equity curve actual vs simulated (+ missed setups
  on their own days), audit table, slide-over with the real run and the hour after the close.
- Real data, not Gemini's samples: 1R of that day, real minute path (order of heat and profit is
  read from it), real after-close hour, journal tags, the app's own session rule. The rules are
  replayed minute by minute along the real path. Campaigns without a path fall back on an assumed
  order (the tab says how many).
- NOT ported from Gemini: the random fake candle replay, and the even spread of missed setups.
- Honest limits: minute samples only; the sweet spot is fitted on the same campaigns it is graded
  on (the tab says so); the simulation ignores slippage, spread and commission.
- Tested only in the browser stub with 22 made-up campaigns (net numbers re-checked in Python to
  within rounding). Never against your real MT5 data or in real Electron.

## MT5 account picker wider (branch Ledger&SS)
- The account dropdown on the MT5 tab is now 270-360px wide with 13px text, so "Fusion Markets Pty Ltd · #335160" shows in full when closed. Height unchanged (28px) to stay level with Day and the tag filter.

## Cockpit: profit shown when you type a TP (branch Ledger&SS)
- Set-for-all bar: under it a line "At TP 4010: +$35.00 · 3 positions" (turns red and says how many
  positions have the TP on the wrong side). Per row: typing a TP shows "-> +$6.00" next to the TP text.
- Maths: (TP - entry) x lots x 100 for buys, reversed for sells; in pts mode 1 pt = $0.01 of price.
  XAU symbols only. Estimate is price-to-price, it ignores spread, swap and commission.
- Tested only against the browser mock (figures checked by hand), never live.

## Cockpit TP/SL unit now defaults to Price (branch Ledger&SS)
- The pts/Price switch starts on Price (was pts). Placeholders read "TP price / SL price".

## Cockpit: position rows more compact (branch Ledger&SS)
- Each position row in the TP Manager box 90px → 74px (tighter padding, 24px inputs, smaller gaps). CSS only.

## Hotkey assignment: a key for each action (branch Ledger&SS)
- Cockpit tab: "Keys" button in the HOTKEYS group opens a list (Buy, Sell, Close all winners,
  Close 50% + trail, Lock profit, Apply my TP/SL to all, Clear all TP/SL, Stop trailing).
  Assign / Change / x clears. The same list is in the TP Manager window's settings.
- One setting in the main process (cockpit-settings.json, "keys"); the Lock profit key is the
  TP Manager's existing shortcut, so changing it in either place changes both.
- Defaults unchanged: F13 buy, F14 sell, F15 close wins, F20 lock profit. New actions start empty.
- Rules: an F-key, or Ctrl/Alt/Cmd plus a key (bare letters would hijack typing everywhere);
  the same key twice is refused; a key another app holds is refused and the old key stays.
- Keys act only while Hotkeys is On. Exception, as before: the Lock profit key. If the TP Manager
  window is closed it now still works while Hotkeys is On.
- "Apply my TP/SL to all" key uses the values in the Set-for-all bar and skips the confirm dialog
  (preview result goes to the log). "Clear all" the same.
- Tested ONLY with a fake Electron (registration logic) and browser mocks. Never with real global
  keys, real MT5, or real Electron. Cockpit's small separate window still says F13/F14/F15 in its
  own text.

## Cockpit tab: set TP / SL on open positions (branch Ledger&SS)
- TP Manager box: "Set for all open positions" bar (unit pts-from-entry or Price, TP, SL, Apply),
  TP / SL fields and a Set button on every position row, and "Clear all TP/SL" at the bottom.
- Uses the same engine commands as the TP Manager window (preview_tp, then apply_tp). A preview
  summary and a confirm dialog come before anything is sent. Empty field = leave as is.
- Typing is not wiped by the 2-second refresh (the list is not redrawn while a field is focused).
- Tested ONLY against a mock engine in the browser stub. Never run against real MT5.
- No $ unit: the engine has points, pips, price and clear only.

## Review chart text no longer squeezed (branch Ledger&SS)
- The profit chart ("2026 · +$1,156 over 52 trades", Review > Analytics) was drawn on a fixed
  1000-wide canvas and stretched to the box, so figures and month names were squeezed whenever
  the box was not 1000 px wide. It now draws at the box's real width (1:1) and redraws on window
  resize. Checked in the browser stub at two window widths (scale 1.00). Same fix covers the
  bar, line and window variants of that chart.

## Dashboard spacing (branch Ledger&SS)
- Space above the "Today / Week / Month" row now equals the space below it (14 px both).
- All six KPI labels sit on one line (Win Rate's label was lower; Net P&L's switch made its row
  taller). The $ | R switch is a little slimmer. KPI row 3 px taller. Browser stub only.

## Trade Setup Efficiency: bigger donut (branch Ledger&SS)
- Donut is 150 px (was 96), centred on top with the number of setups inside; the legend sits
  below it, one line each, long names cut with a tooltip. en, de, fa. Browser stub only.

## Compound Sim: growth curve and table boxes same height (branch Ledger&SS)
- The two boxes now stretch to the same height; the chart uses the spare room. Browser stub only.

## Playbook tab, nicer header and empty state (branch Ledger&SS)
- Header: title with the description under it, "+ New setup" on the right.
- Empty state: icon, "Start your first setup", three steps (name it, link tags, write rules),
  your own tags as chips, and a New setup button. en, de, fa. Browser stub only.

## Compound Simulator, new layout (branch Ledger&SS)
- Results strip (final balance, profit, growth, multiple, ends on) on top; below it three cards:
  Capital and time, Risk and size, Targets (daily gain, per-month switch, month rates); the
  "What it means" line under them. Same fields, same ids, same saved data and same maths.
- New texts in en, de, fa. Browser stub only (changing risk recalculates; per-month switch works).

## Bottom row: equal titles, centred content (branch Ledger&SS)
- The three titles (Session Performance, Streak & Discipline, Trade Setup Efficiency) have the
  same size. Content of Session Performance and Trade Setup Efficiency sits in the middle of its
  box. Nothing else changed. Browser stub only.

## Size gauge bigger inside the same box (branch Ledger&SS)
- Same box size. The gauge now fills the middle of the box (about 1.6 x bigger); the lot text sits
  bottom-left and "1u = unit" bottom-right, both inside the box. Browser stub only.

## Size gauge as the sixth small KPI box (branch Ledger&SS)
- The big gauge card is gone. "Size vs your unit" is now a small sixth box at the end of the KPI
  row (latest MT5 position in entry units, 0-3u; label under it: lot and your unit). Row height
  unchanged. Still draggable (key `sizegauge`, now in the KPI group).
- Net P&L footer in R mode shortened so it fits with six boxes.
- Not tested in real Electron; browser stub only.

## Size gauge in its own box (branch Ledger&SS)
- "Size vs your unit" gauge is now its own card under Missed Opportunities (the Positions Inbox
  spans both). Shows your latest MT5 position in entry units, 0 to 3u. The five KPI boxes are
  unchanged and the TODAY info is back to text only in the toolbar row.
- The card takes part in the dashboard drag-and-drop layout (key `sizegauge`).
- Not tested in real Electron; browser stub only.

## TODAY info moved into the toolbar row + size gauge + guide update (branch Ledger&SS)
- The TODAY info (1R, target, stop-out, size for 1R) now sits on the right of the
  "Today / This Week / This Month" row, in line with it; it wraps under it on narrow windows.
- Small half-circle gauge at its end: size of your latest MT5 position in entry units (0-3u;
  blue small, green normal, orange and red oversized).
- The guide that opens from the logo describes the TODAY line, gauge, $ | R switch, discipline
  heatmap, Playbook tab, and R / unit terms (en, de, fa).
- Not tested in real Electron. Guide window opened only as text check in the stub.

## R from your real balance + Today line + $/R switches + discipline heatmap (branch Ledger&SS)
- **1R is no longer a fixed $100.** 1R of a day = Risk % (Compound Simulator) x the balance at
  that day's first MT5 campaign. Days without a balance use the nearest earlier known day, then
  the EA value. R of a trade = P&L / 1R of its day. MAE/MFE R, session R and totals follow.
- Compound Simulator: new fields **Entry size (1 unit, lot)** and **Usual stop ($)**; shows
  "0.03 lot at a $13.33 stop = 1R".
- Dashboard: slim **TODAY** line (1R, target, stop-out, size for 1R); **1.3u** size chips in the
  Positions Inbox; small **$ | R** switch on the Net P&L tile and the Mini Calendar (key
  `ledger_xau_dash_unit_v1`); small 13-week **Discipline heatmap** in Streak & Discipline
  (journal "followed plan" per day; grey = traded, not reviewed).
- Not tested in real Electron or live MT5, only the browser stub with the real export file.
- Unchanged: Followed default stays "yes"; no Edge Score card; no per-day lot override yet.

## MT5 account picker (branch Ledger&SS)
- A small picker beside **Day** in the MT5 tab: **All active MT5** (default),
  each connected account, **Removed MT5**, each removed account, and
  **All MT5 incl. removed**.
- Removed accounts keep their positions in `Ledger-archive`; they are now
  left out of the analyses unless picked here.
- The choice applies to every analysis in the app (MT5 tab, Dashboard,
  Review calendar, stats sections, account totals); Review's own account
  picker offers the same choices and follows it. Remembered and synced with
  the other screen settings.
- With no MT5 account connected at all (a new laptop) the saved history is
  shown, so nothing looks lost.
- Test: `test/autosave/t9_mt5scope.js`.

## SnapShot inside Ledger (branch Ledger&SS)
- Two new tabs at the right end of the top bar: **SnapShot** and **Settings**
  (SnapShot's own settings, shown as a page). In the sidebar layout they
  sit at the end of the list.
- SnapShot's page is unchanged (`src/snapshot/`: index.html, app.js,
  styles.css, logo) and runs in an iframe in the SnapShot tab. `bridge.js`
  gives it the same `window.snap` it had in the separate app; Ledger passes
  the calls to the main process (`window.ledgerFS.snapApp`, channels `snap:*`).
- Main side in `snapshot-app/main/` (Telegram as you, TradingView watcher,
  Vira receiver on 127.0.0.1:47831, copy for the Tutor tab, kDrive backup),
  started from `main.js` after the window opens.
- Settings: `~/Library/Application Support/Ledger XAU/snapshot-config.json`.
  On first start the plain settings of the separate SnapShot app (API ID,
  places, folders) are carried over; the API hash, Telegram login and
  kDrive token are entered once more (they are locked to the other app's
  keychain entry).
- Sent pictures still go to `~/Documents/SnapShot/sent`, so the Tutor tab
  keeps working; after each send Ledger reads them in at once.
- Vira text switches Ledger to the SnapShot tab. Close the separate SnapShot
  app, or the Vira port is taken by it.
- New dependencies: `telegram`, `big-integer` (run `npm install` before
  building). SnapShot's tests: `test/snapshot-app/`, part of `npm test`.

## Everything saved automatically (S1)

### Screen preferences sync too
- Theme, language, calendar options, clocks and time zone, session/period
  settings, chart layout, analyser filters, folds, sidebar, Fast Log card and
  similar settings are gathered as one group (`prefs.ui`) in `ledger_U.json`
  and travel with kDrive / Google Drive like everything else.
- Any change is noticed automatically (one watch on app storage) and saved
  about 2 seconds later. Newest change wins.
- Not included: journal data (synced on its own), sync status, caches and
  "already seen" markers that only make sense on one computer.
- A new laptop (no journal yet) takes the settings from the folder and opens
  the page once more at start so they show; it never pushes its defaults.
  Settings that arrive while the app is running apply at next start.
- Test: `test/autosave/t8_screenprefs.js`.
Visible: a small chip right after the OCR pill in the top bar — "Synced 00:05  KD ●  GD ●": the newest good sync,
then one dot per service in use (KD = kDrive, GD = Google Drive), green when that service carries the folder (its
desktop app, or the automatic sync with nothing waiting over 20 min), red when not. With no service in use: "Not
synced" and a red dot. Hover for each service's reason. The automatic-copy box in Backup is gone (boxes renumbered 1–3). Everything else is
background.
- **Folder:** if no Ledger folder was ever chosen, one is made at start — `kDrive/Ledger XAU` when the kDrive desktop
  app is on this computer, otherwise `Documents/Ledger XAU`. Choosing a folder by hand works as before.
- **On disk at once:** at start and after choosing a folder, the journal is written to `ledger_U.json` straight away,
  and pictures still held inside entries are moved out into real files.
- **TradingView captures** are copied into `Captures/<year>/<month>/<day>/` the moment they arrive, before Save. The
  original in TradingView's folder is never touched. Once a capture is logged, its Captures copy is removed (here and,
  through the sync, in the clouds); captures never logged stay.
- **Automatic kDrive and Google Drive sync** (API; OneDrive stays manual): once soon after start, every 15 min, and 3 min after a real change — only while the
  window has had no click or key for 2 min and no dialog is open. No overlay; a click during it brings up the usual
  sync overlay until it ends. Each only when it is set up in Backup and the folder is not already inside its desktop
  folder (that app syncs it itself). One sync at a time.
- **MT5 history without MT5:** the analyser reads `Ledger-archive/` even with no MT5 account connected (new laptop,
  account removed), and waits for the folder before reading it. Finding MT5 accounts on its own is on by default.
- **Auto-link** keeps the same full MT5 copy as a hand-made link, with the real login. Older thin links are filled
  out whenever their campaign is found (live or in the archive).
- **Settings travel with the journal:** custom tags, hidden MT5 campaigns (now also keyed by MT5 login) and the
  compound settings are in `ledger_U.json`; the newer change wins on merge.
- **No automatic daily `.zip` and no automatic month archive**: kDrive and Google Drive are the two copies, and the
  daily zip repeated every picture each day. The manual Backup and Close Month buttons stay.
- **MT5 history** (`Ledger-archive/`) is written without indentation — same data, about a third smaller.
- Checks: `npm run test:autosave` (real main + preload + page in jsdom against temp folders).

## Chart candles on the light skin (K7)
- Blue candles have a thin black outline on the light skin; their wicks stay blue.
- The two ⚡ dots in the header are plain solid circles when on (the blurred glow around them is gone), in every skin.
- Candles in the trade chart use bullish blue #4B9FE0 and bearish black #2A2620 on the light skin. The dark skins and every
  profit/loss figure keep their colours.
- Clock bar: only the two clock times are bold; the news line and the session pill are regular weight. Its blue is the
  same as the active Log tab (the skin's own blue / gold).

## One entry layout (K6)
- Log and Fast-Log share the same two top rows (the Fast-Log keeps its captured-screenshots box above them). Row 1: Type (half width), Date + Time, Plan + Conviction.
  Row 2: Direction, Result, Now, Clear All, Traded TF, Search.
- Log: the row with "add tag", Followed Plan, Emotion and Conviction is gone; Plan and Conviction sit in row 1, Clear All is new
  (it also drops an entry that was opened for editing, so the next Save cannot overwrite it). Session is worked out from the
  time and shown at the bottom left, as in the Fast-Log. Emotion has no box any more; old entries keep their value, new ones save "calm".
- "Add tag" moved to Settings: the Tags card is a single compact line: joined input + button, then three equal slots with one switch each (the lock switch now reads "Allow tag deletion").
- Opportunity and Forecast extras (miss reason, forecast result and target) are unchanged.

## Filter dots, Traded TF list (K5)
- The three filter dots now fill the free area right of the boxes in three equal slots (same positions on Trades, Opps,
  Forecast and Tutor; Forecast has one dot, in the first slot). Left and right margin are equal.
- The lamp on Trades reads "Show available Opps & Tips" (it shows what is available, it is not the Opps & Tips list).
- Traded TF is a fixed list (1m, 3m, 5m, 15m, 30m, 1H, 4H, D) in Log and Fast-Log. The "custom" entry is removed; a value
  saved earlier (e.g. `7m`) still shows when that trade is edited.
- Install command (COMMANDS.md M2q / M2): builds the app and copies it to /Applications; the installer image is never mounted.

## Traded TF + final sweep (K4)
- **Traded TF** in the Fast-Log, in place of the add-tag boxes; the tag search sits to its right (a custom entry existed
  here for a short time and was removed again in K5).
- **Chart** shows "Traded on 15m" in its header, taken from the Traded TF of the trade the campaign is linked to.
- Checked end to end afterwards; what that found and fixed:
  - A broken or unknown language value in storage no longer blanks the interface (`t()` falls back to English).
  - `0m` was accepted as a custom timeframe; zero is rejected now.
  - Forecast counted "1 trades", Questions said "shown / open" in English in every language; both read right now.
  - Four status lines (MT5 accounts, both watcher folders, the daily .zip) kept the old wording after a language
    switch; the language pass redraws them.
  - The chart's long/short label now also reads a direction written in lower case.

## Final version (K3)
- **One typeface** for the whole app: Poppins, bundled in `src/fonts`.
- **Trade chart** (candles, entry, exit, planned stop, best price; M1 to H1) with EA 1.38; the EA is bundled in the app.
- **Trades**: calendar strip of trading days, folded away behind a triangle; same table position as Opps.
- **Filter rows**: same boxes (160 x 34) at the same place on Trades, Opps, Forecast, Tutor, Questions; the keys are dots with a tooltip, on the same spots on every tab.
- **Lists**: one weight, Conv. centred; tab order Trades, Opps, Forecast, Tutor, Questions, Review.
- **Windows**: the page behind a position window or the chart no longer scrolls; smaller unframed pictures.
- **Cards**: a card without text is not saved.

## Family look + new icon (graphs-26)
- **Dark** theme now uses the colours of the app family (SmarTag, SnapShot, Vira): charcoal, one gold accent, green profit, coral loss. Light and the blue Midnight skin are unchanged.
- **New app icon** (axes, wave, two gold points) in the installer, Dock/taskbar and the header tile. Source image in `brand/source/`.
- The two ⚡ switches are replaced by two glowing gold dots: upper = watch folder 1, lower = folder 2, bright = on. Same 70 x 50 px footprint, same click behaviour.


## Logo (brand pack)
New icon "One line, one gold point" (ivory line + gold dot on ink). Replaced `build/icon.png`, `build/icon.ico` and the macOS `build/icon.iconset/`; small sizes (16/32) use the thicker-line variant. Brand files are in `brand/`.
In the app header the one-line wordmark is now tile + stacked LEDGER / XAU▾ (same clickable buttons; the old wordmark stays as an invisible spacer so no switch or box moves).


## graphs-26  (current)  ·  EA 1.36

The real reason the Mac showed no day or period curves.

- MetaTrader under Wine reported TimeGMT() about 43 hours out, so the EA
  stamped every record "2026-11-03T10:48:03-43:36". No UTC offset exists
  outside -12:00..+14:00, so Date.parse refused the whole string and every
  clock-based figure went blank -- day curve, worst and best point, average
  hold. The date grouping kept working because it compares text, which is why
  the popup still said "15 campaigns" over an empty chart.
- The app now reads trade times through one tolerant parser: if a stamp will
  not parse, it is read without its offset, as local time. Existing history
  works immediately, with no resync and no EA update.
- EA 1.36 validates the offset before writing it. Outside the real range it
  writes no offset at all -- a stamp with none still parses and still says the
  right local time, which is what every figure here is measured in.
- Two tests: a day built entirely from "-43:36" stamps, and a static check
  that TimeIso range-checks the offset.

## graphs-25  ·  EA 1.35

- Days and periods where the baskets have no open time drew no curve at all,
  and "worst point", "best point" and average hold all showed a dash -- while
  every basket's OWN chart drew perfectly, which is what made it baffling.
  A basket with no span was treated as an instant, and an instant cannot carry
  a shape, so every shaped basket was dropped from the curve.
- The span now comes from the shape when the timestamps cannot give it: the EA
  sets step_sec to the basket's span over the points it kept, so step x
  (points - 1) is that span again. Same fix as the campaign chart, which is
  exactly why that one kept working while these did not.
- Average hold time falls back to the same source instead of a dash.

## graphs-24  ·  EA 1.35

- A fifth button in the MT5 row: "EA guide (PDF)". It saves a bundled
  six-page guide and opens it. English first, then the same guide in Persian:
  written for someone who has never put an expert on a chart, with the data
  folder, F7, Algo Trading and the Experts log all named, plus the settings
  and a troubleshooting table.
- The row is a five-column grid instead of four, so the fifth box sits on the
  same line rather than wrapping onto one of its own. Two labels were
  shortened to fit: "Find MT5 accounts" and "EA file (.mq5)", the latter now
  pairing with "EA guide (PDF)". Drops to three per line under 1150px.
- The guide ships in resources/, which package.json already packs, so it is
  in the installer as well as the dev build.
- A test checks that the shipped EA is byte-identical to the source tree and
  matches the version the app expects, that the PDF holds both alphabets, and
  that the five buttons are wired from renderer through preload to main.

## graphs-23  ·  EA 1.35

- "Net per lot" in the day popup, in the slot that was empty: the day's result
  divided by the lots traded, so a $400 day on 2.5 lots and a $400 day on 0.4
  lots stop reading as the same day. Amber, and a fixed hex rather than
  var(--gold) -- under the midnight skin --gold resolves to the same blue as a
  winning figure, which is what this row must not be.
- For gold the figure does double duty: contract size 100 means $160 a lot is
  a $1.60 move, which is 160 pips at the usual $0.01 pip.

## graphs-22  ·  EA 1.35

- The day popup is one type size throughout -- 15.5px for the title, labels,
  balances, stat tiles, every row, the chart's value labels and the hour
  marks. The day's net figure is the single exception and stays at 27px: the
  card answers "what did this day make" first.
- The popup is 700px wide, up from 640. Type size and card width are not
  independent: at 15.5px the longest labels no longer fit beside their numbers
  in half of 640 and wrapped to a second line. The chart gains the same 60px.
  A test now fails if any row wraps.
- An "Off" box on the campaign chart, left of 5 min: the basket alone, with
  no counterfactual after it, using the full width. Remembered between
  sessions.
- Two instances of the same bug found while adding it: `Number(x) || 15`
  turns a stored "off" back into fifteen minutes, because 0 is falsy -- and
  `Number(null)` is 0, so a plain numeric read of an absent setting lands on
  "off" and would have shipped the feature switched off for everybody.

## graphs-21  ·  EA 1.35

- The "no after-close data" line now names the ACCOUNT whose EA is old. With
  two terminals, one updated and one not, every basket from the second looks
  broken while the first is perfect -- and a message that only said "update
  the EA" sent you back to the terminal you had already updated.

## graphs-20  ·  EA 1.35

- "No after-close data -- update the EA" was being said for all four possible
  reasons, including to someone already running the newest EA, which is worse
  than saying nothing. The export carries the EA's own tally, so the app now
  reads the real reason off it: capture switched off, sweep not finished, a
  genuine gap for this basket while the EA reports N others, or a record that
  came out of the archive from before capture existed. The gap message names
  the file it read, which is what distinguishes a stale second export from a
  real gap -- the app connects every analyser_export*.json it finds.

## graphs-19  ·  EA 1.35

EA 1.35: baskets that had a chart but no dotted tail.

- CopyRates returns nothing and starts a download the first time it is asked
  for a window the terminal has not fetched. The hour AFTER a basket is
  exactly such a window -- nothing else ever asks for it -- so the first
  attempt often came back empty. 1.34 read that as "this basket can never
  have a tail" and remembered the refusal for good. Which baskets it hit
  depended on what happened to be cached, which is why it looked random.
- An empty fetch is now a retry, not a refusal, capped at ten attempts per
  basket so one unfetchable window cannot starve the sweep -- that cap is
  what the 1.33 jam at "21 of 56" taught.
- The Experts line now reports both states: waiting on history, and gave up.

## graphs-18  ·  EA 1.34

Campaigns whose timestamps never reached the archive drew a broken chart.

- The whole basket collapsed onto the left edge of the chart, and the header
  read "Invalid Date". One cause: the split between the basket and its tail
  was worked out from the timestamps, and Math.max(1, NaN) is NaN rather than
  1 -- then an SVG attribute of NaN is silently read as 0, so every x became
  the left edge. No error anywhere; just a wrong picture.
- Duration now comes from the timestamps when they parse and from the SHAPE
  when they do not: the EA sets step_sec to the basket's span over the points
  it kept, so step x (points - 1) is that span again. "Held" is filled in for
  these campaigns too, where it used to be a dash.
- Any date is parsed through a helper that returns null rather than an
  Invalid Date, and the header prints only the parts that are known -- a blank
  reads as "not recorded", "Invalid Date" reads as a broken app.

## graphs-17  ·  EA 1.34

The campaign graph.

- A Graph column in the campaign table: a 46x18 shape per row, every one the
  same size so a column of them can be compared at a glance. Blank where the
  EA built no shape, so an empty cell means "unknown" and never "flat".
- Click a shape and the campaign chart opens: the basket's own line, then
  dotted, what the market did after you were out. Dotted and never solid,
  because that half is a counterfactual and not something that happened to
  the account.
- 5 / 15 / 60 minute windows, remembered between sessions. The EA always
  captures 60, so switching costs nothing and needs no resync.
- The split between the two halves is time-proportional, clamped to 45-80%:
  without the clamp a two-minute scalp against a sixty-minute tail would
  squeeze the part you actually traded into nothing.
- "Leaving early cost" is the tail's end against what you banked. Positive
  means holding would have paid more; negative means the exit saved you.
- MAE % is gone from the table -- the same event as MAE/R in a second unit.
  MAE/R, MFE/R and Left on Table stay, because a picture cannot be sorted and
  those are how you find the bad ones among two hundred.
- The archive now backfills 'tail' as it already did 'path', so campaigns
  stored before EA 1.34 gain theirs on the next sync.

## graphs-16  ·  EA 1.34

EA 1.34 captures what happened AFTER each basket closed.

- Two new inputs: InpTailMinutes = 60 and InpTailPoints = 40. Sixty minutes is
  captured whatever the app ends up showing, because a tail that was never
  captured cannot be recovered once the one-minute history is gone.
- The tail is the counterfactual: legs that closed WITH the basket are carried
  forward at market, legs closed earlier keep what they banked. So it answers
  one question -- if you had not closed when you did, where would this have
  gone.
- NOTHING CHANGES ON DISK. Shapes were never in the FileWriteStruct history
  file and neither is the tail: both are built from M1 history, cached in
  memory and written into the JSON export. STORE_VERSION stays 3, the structs
  are untouched, and the 1.25 "array out of range" cannot repeat here.
- The tail has its own per-export budget, the same size as the shape budget.
  Without it, every in-window basket would call CopyRates on every two-second
  export -- the storm that brought the terminal down at 1.27.
- A tail for a basket that closed minutes ago is still growing, so it is drawn
  but not cached; only a tail whose whole window is in the past settles.
- The Experts log reports tails on their own line, with a count that moves.

The app does not draw tails yet -- that is the next step.

## graphs-15

- The figures on the day curve and its hour labels are a step larger again.

## graphs-14

The equity curve now covers weeks and months, not only days.

- A curve in Period performance, under the strip. Pick a week or a month box
  and it becomes that window; pick nothing and it is the whole span. Weekday
  names along the bottom for a week, dates for a month, months for a long span
  -- always on a real boundary, never on an even fraction of the span.
- The curve is sampled eight times finer than it is drawn and then thinned by
  MIN/MAX DECIMATION: each slice keeps its lowest and highest value, in the
  order they happened. Without this a 70-minute hole falls between two samples
  of a three-week chart and vanishes -- a week that went $1,310 under water
  would have been drawn as though it never passed $800. The day chart gets the
  same treatment, so its spikes are exact too.
- Four rows removed from the period panel: Sharpe/Sortino (daily-return
  statistics on a few dozen discretionary days), Current drawdown (identical to
  Max drawdown whenever the account sits at its low), Equity (an unfilled EA
  field showing the starting balance while Balance showed something else), and
  Commissions / swaps (reading $0.00 / $0.00, which says trading is free).

## graphs-13

- The figures on the day curve and the hour labels are a step larger again,
  and the percentage pill beside the headline is larger still.

## graphs-12

Readability pass on the day popup.

- Rough hours along the bottom of the curve, on the hour itself rather than at
  even fractions of the span, with the step growing on longer days so the
  labels never crowd. A band is kept clear for them, and a value label flips to
  the other side of its dot rather than landing in it.
- Every figure in the panel is a step larger.
- Whole dollars, no cents: $220, not $220.02. Lots and R keep their decimals,
  being different units. Rounded for reading only -- the stored figures are
  untouched, and the rest of the app still shows cents.

## graphs-11

- Baskets opened and closed inside the same second are on the day line again.
  They were being dropped for having no duration, and their money went with
  them: 17 November ended at +$314 on a day that made +$422.33. A scalp is an
  instant, so it is now drawn as an instant -- a step at the moment it closed.
- The line's end is taken over the whole day rather than over the baskets that
  made it onto the clock, so a basket with an unreadable open time can no
  longer go missing from the total.
- The coverage note counts every basket of the day.

## graphs-10

The day popup's numbers and its picture now come from the same place.

- Every basket of the day is on the curve, not only the ones the EA drew a
  shape for. A shapeless basket used to contribute nothing at all -- not even
  the money it banked -- so the line finished where the day never finished:
  -$85 on 9 November, a day that made +$47.74. The line now ends on the day's
  net by arithmetic.
- "Max drawdown in the day" is gone. It walked the realized staircase leg by
  leg, which on a hedged account measures nothing real: the losing leg of a
  pair banks first, so the staircase dives and recovers on money that never
  left the account. It read $862 on a day the equity never went below -$344.
- In its place, two rows read straight off the curve: "Worst point in the day"
  and "Best point in the day" -- the reddest and the bluest figure the terminal
  showed. Baskets open at the same minute stack; baskets that merely follow
  each other do not. The MAE/MFE rows are gone, being the same two numbers.
- When some baskets of a day carry no shape, a line under the chart says so:
  the worst point may have been deeper than the one drawn.
- Marks are painted after the curve, so a sharp peak no longer draws the line
  through its own label.

EA unchanged at 1.33.

## graphs-9

- Day popup is 640px wide instead of 352: the chart is 606x190 rather than a
  thin strip, and the statistics sit in two columns instead of one long list.
- The day's best, worst and closing points are marked and labelled, in three
  colours that stay distinct in every skin.
- Green above where the day started, red below, split on the zero line.

## graphs-8

- EA 1.33: loads its own one-minute history, basket shapes on by default,
  and a basket that cannot make a line is settled instead of retried for
  ever (which had jammed the queue at 21 of 56).
- Confirmed working: 68 of 77 baskets in the last 45 days, 9 too short to draw.

## graphs-6

- EA 1.31: the Experts log now says why no shape was built -- switched off,
  every basket older than the window, still waiting on the one-minute
  history, or finished -- and repeats every 30s while work remains.

## graphs-5

- EA 1.30 fixes the real crash: "array out of range" on start-up. Adding two
  fields to the stored campaign record in 1.25 changed its on-disk size, but
  the reader ignored the version int and kept reading the new, larger shape
  from an old file. Old files are now read with their own shapes and upgraded,
  and a damaged record stops the read instead of crashing.

## graphs-4

- EA 1.29 prints its version loudly on start and on stop, so the Experts tab
  says which build MT5 actually compiled.
- Basket shapes are OFF by default (InpPathDays = 0). With it off the EA does
  exactly what the stable 1.25 did. Turn it on once the EA is seen running.
- The MT5 tab tells "EA too old" and "feature switched off" apart.

## graphs-3

- EA 1.28: basket shapes are reconstructed once and cached, a few per export.
  1.26/1.27 rebuilt all of them every two seconds, which crashed the terminal.
- EA 1.28 also persists equity low/high across restarts and bounds the legs read.
- Settings shows which build is running and which EA it expects.

## graphs-1

First step of the trade-path work:

- EA 1.26 reconstructs each basket's shape from the one-minute chart
  (`InpPathDays`, default 45 days back; `InpPathPoints`, default 60)
- The app stores that path permanently in the monthly archive and in the
  snapshot that travels inside the ledger file
- The day popup now draws the real equity line, floating P/L included,
  with the day's deepest point marked and a tick per basket closed
- 21 test suites passing

To go back, use the stable zip below.

## stable-2026-11-22  (pre-graph baseline)

This is the last build before the trade-path / excursion-graph work began.
Everything in it is tested and working:

- EA 1.25: per-campaign equity low/high, commission and swap kept apart,
  deposits and withdrawals, timestamps with the server's UTC offset
- Period performance follows week/month selection; hold-time chart follows it too
- Setup tags in two columns, costing money / making money
- World map popup on the New York clock, identical in all three skins
- All five Review folds closed by default
- 18 test suites passing

Keep this file. If the graph work turns out not to help, this is the build to
come back to.

## graphs-26 + Sent to tutor  (2026-11-30)

- Flash dots follow the skin colour; icon tile pure black; session "now" line yellow
- Questions tab became "Sent to tutor": reads Snap's folder, imports each id once,
  links to day / position, filters, badge, shown in day and position panels
- New file snap-reader.js (read-only folder reader) with 8 unit tests
- Previous version stays on GitHub branches `ledger-old` and `ledger`

## ledger – tabs  (2026-12-02)

- Tab bar as pills: [ + Log | Fast-Log ]  [ Trades · Opps and Tips · Forecast · Questions · Tutor · Review ]  …  [ MT5 | gear ]
- Green dot on Fast-Log (watcher running) and on MT5 (account connected); no lightning symbol
- Questions tab is back as it was; "Sent to tutor" is now the Tutor tab
- Light/dark switch removed from the header (logic kept); the two MT5 switches and two dots sit left of the clock box
- "Today" chip (net P&L and R of today) where the switch was
- Previous version: branch `ledger_old`

## ledger – trade popup  (2026-12-02)

- Trade popup compact: notes + MT5 account side by side, one combined legs bar, slim legs table (3 shown, rest on "Show all"), screenshots as small thumbnails in one row, bigger readable type; long "Synced with this trade" text removed

- Opportunity, Tip, Forecast and Tutor popups use the same compact layout (two-column facts, chips, notes box, small screenshot row)

## v2-fixes (on top of Ledger&SS)
- Background Google Drive / kDrive sync no longer blocks the app: a small corner chip shows progress, and the full-screen overlay appears only for a sync you started yourself or for the few seconds of the ledger merge.
- MT5 campaigns table: new Date column after ID (sortable; tooltip shows the full open -> close range). The open-campaign panel spans every column, so Child Legs and Price Range line up with the row above.
- Chart screenshots: reorder by dragging — the captured-screenshot cards sideways (drag the picture), and the slot rows by their grip. A plain click still opens the editor.
- MT5: campaigns with no legs and no realised result are ignored (a second EA instance on another chart writes these, making one trade appear twice). Still-open baskets are kept.
- SnapShot Settings tab inside Ledger: one page, no Telegram / More / Advanced categories. Telegram on the left, Folders & Links plus kDrive backup on the right. The stand-alone SnapShot popup keeps its tabs.
- Dashboard MT5 inbox: new Link button beside Chart and Journal, to attach a position to a trade that was already logged (same mt5Link as the Trades side).
- Trade modal, Execution & Legs: the action buttons moved out of the scrolling area into a footer, and RESULT now carries the captured % so five columns fit. A one-leg trade shows no scrollbars at all; the vertical one still appears for a long campaign, the horizontal one no longer appears.
- Persian font: Vazirmatn (Non-Latin cut, SIL OFL) bundled in src/fonts and added behind Poppins in every stack, so all Persian text in the app and in SnapShot uses it while Latin text stays Poppins. 66 KB for three weights.

## Pinned header
- The header strip (logo, TODAY, OCR, sync, news, clocks) now stays at the top while scrolling (`.masthead` sticky, z-index 45, below modals).
- Left tab bar sticks just under it (`--mast-h`, set from JS, follows window resizes).
- Tested in the Playwright stub only (header at y=0 and tabs at y=63 after scrolling 600px); not tested in real Electron.

## Side bar: line-icon style
- Left tab bar redesigned from the user's pictures: uppercase label left, one line icon right, divider per row, gold glow on the active row.
- Compact mode: icons only, active tab is a gold tile, name shown in a `[ Name ]` tooltip on hover. Compact toggle icon flips direction.
- One icon per tab (the red-boxed extras in the mockup are not built). SnapShot Settings shows its full name in the side bar only. Top-tabs layout is unchanged.
- Tested in the Playwright stub in dark and light, expanded and compact, not in real Electron.

## Side bar: smaller icons and font, no vertical jump
- Icons 24px to 20px, labels 12px to 11px.
- Expanded and compact bars now have identical top, height and row positions (measured: rows at y=70, 114, 158 ... 598 in both), so only the width changes when toggling.
- Not tested in real Electron.

## Side bar: tighter rows, icons 22px
- Rows 44px to 36px (sidebar 632px to 516px tall), same in compact mode so nothing jumps. Icons 22px (half step below 24). Font stays 11px.
- Stub-tested only.

## Compound Simulator: risk inputs and dollar columns
- New inputs `Risk / trade (%)` (default 1) and `Daily max loss (%)` (default 2), saved with the other simulator settings.
- New table columns `Risk` and `Max loss` in dollars = row starting balance x the percentage. A double Friday doubles the gain target only, not the risk.
- Reading line next to the inputs: `Needs +N R / day` (daily gain / risk), `Stop after N losing trades` (max loss / risk), and how Risk $ is worked out. With per-month rates it shows a range.
- en / de / fa texts added. Calendar & Plan is unchanged (it does not read these two fields yet).
- Stub-tested only (values, language switch, table fit at 1500px; at 1280px the table scrolls sideways).

## Playbook tab and Review Notebook
- New tab `Playbook` between Q&A and Review (both layouts, book icon in the side bar). Setups = name, description, linked Log tags, numbered rules (edit in place, move, remove, add with Enter), plus New / Edit / Duplicate / Delete.
- A trade belongs to a setup when it carries all of the setup's tags (case-insensitive). Each card shows Trades, Win %, Net $, Profit factor, Expectancy ($ per trade) and Followed plan % (from the trade's existing Followed field). `View trades` opens the Trades tab filtered by those tags.
- Not built: "rule most broken" cost line (needs per-rule tracking), R-based stats (R is still wrong until the EA captures the real stop).
- New Review sub-tab `5. Notebook`: note list on the left, title and text on the right, saved as you type, dates dd.mm.yyyy.
- Both store in localStorage keys `ledger_xau_playbook_v1` and `ledger_xau_notebook_v1`; the existing `ledger_` settings sync carries them (the sync itself is not tested here). en / de / fa texts.
- Stub-tested only: create setup, rules, stats from sample trades, view trades, notes create / edit / list; not in real Electron.
