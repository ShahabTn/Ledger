# MT5 Analyser — EA & sample data

The "MT5 Analyser" section inside the app's Stats tab reads a JSON file
(`analyser_export.json`) that an EA running on your MT5 chart keeps
rewriting. This folder has what that EA needs:

- `mql5/Analyser_CampaignExport.mq5` — the EA. Copy into your `MQL5/Experts`
  folder (or open directly in MetaEditor and hit Compile), then drag it onto
  your live XAUUSD chart. Requires a hedging account. Full setup notes are
  in the comments at the top of the file.
- `mql5/SetPlannedRisk_ExampleScript.mq5` — optional script to record a
  campaign's planned risk (its "1R") right before opening the first leg.
- `sample-campaigns.json` — a static example file. In the app, click
  "Connect to MT5 Export" → Change File and point at this file to try the
  section before wiring up MT5.

In the app itself: click "Connect to MT5 Export" in the Stats tab. It
searches your machine for `analyser_export.json` automatically; if it can't
find it, it'll ask you to pick the file by hand. After that, "Sync" re-reads
it, and it also refreshes on its own whenever the EA rewrites the file.

## Catching up after a gap

Every time the EA starts (not just the very first time), it re-scans the
last `InpBackfillDays` of your broker's own trade history and fills in
any closed campaign that isn't in its saved store yet -- so if MT5 was
closed overnight, your computer restarted, or the EA got detached for a
while, whatever happened in that gap still shows up once it's running
again. Safe to run every time: it never re-adds a campaign it's already
recorded, so nothing gets duplicated. If a trade genuinely still doesn't
appear, it's almost always because the gap was longer than
`InpBackfillDays` (default 90) -- raise that input if you need it to look
further back.

## What's new versus the original standalone Analyser app

## Multi-account support

Each account's EA now writes its own uniquely-named file (tagged with that
account's login, e.g. `analyser_export_12345.json`), so you can run this
same EA on several accounts — even across completely separate MT5
installs — without one account's data ever colliding with or overwriting
another's. In the app, "Find my MT5 accounts" (Stats tab → MT5 Analyser →
Your MT5 Accounts) searches your machine and adds every account it finds
in one click; a pill switcher above the Campaigns table lets you view one
account at a time or all of them combined, each campaign tagged with
which account it came from. If you already had history saved under the
old, unsuffixed filename, it's copied over automatically the first time
this version of the EA runs — nothing is lost, no action needed.

A "Show in Finder" button next to each connected account jumps straight
to its real file on disk — useful if it's buried inside a Wine/CrossOver
bottle Spotlight doesn't index.

The app can also save you a fresh copy of the EA's `.mq5` file directly —
Stats tab → MT5 Analyser → "Download EA file" — so you never need to come
back here for it.


- **Left on Table**: a campaign is flagged "Gave back" when it reached a
  floating profit (MFE) and gave back at least 40% of that peak by the
  time it closed — e.g. price gave you +$30 and, holding out for more, it
  was only closed at +$10. The KPI row totals how much was given back
  across all flagged campaigns and how many campaigns out of those that
  ever went green were flagged this way. (The 40% cutoff is set in
  `src/index.html`, in `MTAN_GIVEBACK_PCT_THRESHOLD` — change it there if
  you want it stricter or looser.)
- **Per-leg MAE/MFE**: the Child Legs table (click a campaign to open it)
  now has MAE and MFE columns for each individual position, not just the
  campaign as a whole — how far price went against it, and how far it went
  in your favor, while that specific leg was open. Shown as both a $
  amount and the raw price distance (e.g. "-$9.09 / -6.20"). Legs closed
  going forward are tracked live, tick by tick; legs that already closed
  before you update the EA (or any leg where live tracking was interrupted
  by a terminal/EA restart) get it filled in automatically the next time
  the EA starts, approximated from 1-minute bar history the same way
  backfilled campaigns already are — no action needed on your end beyond
  recompiling and reattaching the updated EA. This is a best-effort
  approximation for historical legs, not exact tick data, same caveat as
  the existing campaign-level MAE/MFE backfill.
- **Hide**: any campaign can be hidden from the table and from every KPI
  above it (e.g. a risk-free trade you don't want skewing the numbers).
  Hidden campaigns aren't deleted — a "Show hidden (N)" switch on the
  Campaigns card brings them back into view, greyed out, with an Unhide
  button, and the choice is remembered between launches.
