<p align="center"><img src="brand/png/ledger-xau-rounded-256.png" width="128" alt="Ledger XAU"></p>

# Ledger XAU — Desktop App (Electron)

Trading journal for XAUUSD with an MT5 analyser. Build, install and EA
setup commands for Windows and Mac are in **[COMMANDS.md](COMMANDS.md)**;
version notes are in [VERSION.md](VERSION.md).

## Install or update on Mac (one command, straight from GitHub)

Paste into iTerm. It fetches the newest `main`, builds, installs into
`/Applications` and opens the app. `INSTALLED OK` on the last line means it
worked. (Same command as **M2q** in [COMMANDS.md](COMMANDS.md).)

```bash
B=main D=~/Developer/LedgerApp/ledger-electron; osascript -e 'quit app "Ledger XAU"' 2>/dev/null; sleep 2; pkill -9 -f "Ledger XAU.app" 2>/dev/null; mkdir -p ~/Developer/LedgerApp; if [ -d "$D/.git" ]; then cd "$D" && git remote set-url origin https://github.com/ShahabTn/Ledger.git && git fetch -q origin && git checkout -q -B "$B" "origin/$B" && git reset --hard -q "origin/$B"; else rm -rf "$D"; git clone -q -b "$B" https://github.com/ShahabTn/Ledger.git "$D" && cd "$D"; fi && echo "GOT: $B  $(git log -1 --format='%h %s')" && npm install --no-audit --no-fund && rm -rf dist && npx electron-builder --mac dmg dir "--config.npmRebuild=false" && APP="$(find dist -maxdepth 2 -name "Ledger XAU.app" -print -quit)" && [ -n "$APP" ] && rm -rf "/Applications/Ledger XAU.app" && cp -R "$APP" /Applications/ && xattr -cr "/Applications/Ledger XAU.app" && open "/Applications/Ledger XAU.app" && echo "INSTALLED OK"
```

## Versions

| Name | Where | What |
|---|---|---|
| **Ledger XAU** | branch `main` (this page) | Current version: Poppins everywhere, trade chart with candles (EA 1.38), dot keys, same boxes on every tab, calendar strip in Trades |
| **Ledger XAU (old)** | branch [`ledger-old`](../../tree/ledger-old) | The version before the family look (old Dark theme, ⚡ switches) |
| **Ledger XAU (before K3)** | branch [`before-k3`](../../tree/before-k3) | The state of `main` just before this version, kept as a safety copy |

## Screenshots

*Made-up demo trades, not a real account.*

**Calendar** — daily P&L for the month, with the MT5 columns alongside.

![Calendar](docs/screenshots/calendar.png)

**Day overview** — equity through the day, the best and worst point you actually saw, and net per lot.

![Day overview](docs/screenshots/day-overview.png)

**Single position** — the path of one position, with an optional dotted line for what happened after the close (Off / 5 / 15 / 60 min).

![Position graph](docs/screenshots/position-graph.png)

**MT5 analyser** — EA setup buttons and the campaign list with a mini graph per row.

![MT5 campaigns](docs/screenshots/mt5-campaigns.png)

<details><summary>Light theme</summary>

![Day overview, light](docs/screenshots/day-overview-light.png)

</details>

This folder turns your XAUUSD journal into a real installable Mac app
(.dmg) and, optionally, a Windows installer (.exe). You'll run a couple
of one-line commands once on your own Mac to produce the final .dmg —
I can't compile a Mac binary from where I'm working, so this last step
has to happen on your machine.

## Building for Windows (.exe)

Build this on an actual Windows machine — same project, no changes needed:
```
cd ledger-electron
npm install
npm run build:win
```
Output: `dist\Ledger XAU Setup 1.0.0.exe`. No icon-conversion step needed
here (unlike the Mac .icns step) since the .ico is already included.
First run will likely trigger a Windows SmartScreen warning since this
isn't code-signed — click "More info" → "Run anyway" once.

## What's new in this version

- **Opportunity Log tab** — log missed setups during your daily review
  (would-be entry/SL/TP, why you missed it, screenshots), then work
  through a filterable Weekend Review Queue to study them in batches.
- **Real screenshot folder storage** — in Backup → Screenshot Storage
  Folder, choose a real folder on disk. From then on, every screenshot
  you paste or upload is written there as an actual file instead of
  being held in browser storage — no more size ceiling for screenshots.
  Point it at a OneDrive-synced folder and uploads happen automatically.

If you're rebuilding after a previous version of this app, see
"Updating from a previous build" near the bottom before you build.

## Sent to tutor

The **Tutor** tab (earlier "Sent to tutor") shows what Snap sent to your tutor; the Questions tab is back as before. The Snap app sends chart pictures
(with the Persian note written on them) to the tutor on Telegram and leaves a copy of
each in a folder. Ledger reads that folder and keeps every picture as an entry.

- Folder: `~/Documents/Snap/sent/` by default. Change it in **Settings → Snap** or with
  *Change…* on the tab. Ledger only reads it; it never edits, moves or deletes Snap's files.
- Each send is two files with the same name: `<stem>.png|jpg` and `<stem>.json`. The json is
  written last, so a pair is picked up only when both exist. Checked at start and every 2 seconds.
- Each id is imported once. Broken json is skipped. A card deleted in Ledger stays deleted.
- The picture is copied into Ledger's own screenshot folder (year / month / day), so the
  existing screenshot backup covers it.
- Every entry is linked to its day, and to the nearest position that day when the send fell
  inside it or within 30 minutes. It then shows in the day and position panels as *Sent to tutor*.
- The tab shows newest first, with filters (All / This month / destination) and search. A
  small badge on the tab marks new, unseen entries.

Try it: make a folder, put `test.png` and a `test.json` in it with
`{"app":"snap","version":1,"id":"t1","sentAt":"2026-11-30T10:00:00Z","localDate":"2026-11-30","localTime":"11:00:00","image":"test.png","text":"سلام","destination":"Daily review","layout":"single"}`,
and point Settings → Snap at it. Unit tests: `npm test`.

## What you need before starting

- A Mac (the .dmg must be built on macOS)
- Node.js installed — if you don't have it: https://nodejs.org (get the
  "LTS" version, just click through the installer)
- About 10 minutes and ~400MB of free disk space (Electron itself is a
  full Chromium browser bundled in, so the build tooling is sizeable
  even though your actual app is tiny)

## Step-by-step

1. **Unzip this project** somewhere convenient, e.g. your Desktop.

2. **Open Terminal** (Cmd+Space, type "Terminal", Enter) and navigate into
   the unzipped folder:
   ```
   cd ~/Desktop/ledger-electron
   ```
   (adjust the path if you unzipped it somewhere else)

3. **Install dependencies** (downloads Electron + the packaging tool —
   only needed once):
   ```
   npm install
   ```

4. **Build the macOS icon** (converts the provided icon.iconset folder
   into the .icns format macOS apps need — this conversion tool only
   exists on macOS, which is why it's a separate step):
   ```
   iconutil -c icns build/icon.iconset -o build/icon.icns
   ```

5. **(Optional) Try it first without packaging**, to confirm everything
   loads correctly:
   ```
   npm start
   ```
   A window should open showing your journal. Close it when you're done
   checking.

6. **Build the real .dmg**:
   ```
   npm run build:mac
   ```
   This takes a minute or two. When it finishes, look inside the new
   `dist` folder — you'll find `Ledger XAU-1.0.0.dmg` (or similar).

7. **Install it**: double-click the .dmg, drag "Ledger XAU" into the
   Applications folder shown in the window that pops up, eject the
   .dmg, then open Ledger XAU from Applications or Spotlight like any
   other app.

## First-launch security prompt

Since this app isn't signed with an Apple Developer certificate (that
costs $99/year and isn't necessary for an app just for yourself), macOS
Gatekeeper will likely show a warning the first time you open it —
something like "Ledger XAU can't be opened because it is from an
unidentified developer."

To get past this **once**: right-click (or Control-click) the app in
Applications → Open → confirm "Open" in the dialog. Every launch after
that works with a normal double-click, no further prompts.

## Your data

Trade and Opportunity Log *data* (prices, tags, notes, review status)
is stored using the same browser-storage mechanism as before, but
scoped privately to this one app — completely separate from any
browser's storage. This means:
- Opening the old HTML file in a browser will NOT show trades you log
  inside this app, and vice versa. They're two separate data stores.
- If you were already using the HTML version, export a JSON backup from
  there first (Backup tab → Export Full Backup), then open this app and
  use Backup → Import Backup to bring your existing trades across.
- Keep exporting JSON backups periodically regardless — this .json
  backup only contains text data and old-style embedded screenshots,
  not files in your chosen screenshot folder (see below).

**Screenshots specifically**: once you choose a screenshot folder
(Backup tab → Screenshot Storage Folder → Choose Folder), every new
screenshot is written there as a real file — organized into
`Trades/year/month/day/` and `Opportunities/year/month/day/`
subfolders — and is no longer part of the JSON backup at all. Back up
that chosen folder itself (e.g. via OneDrive sync, or your own manual
copy) separately from the JSON export. If the folder ever goes missing
(deleted, drive disconnected), the app will warn you in the Backup tab
and let you choose a new folder or reconnect the original one.

## Updating from a previous build

If you already built and installed an earlier version of this app:
1. Replace `src/index.html`, `main.js`, and `preload.js` in this
   project folder with the updated versions (all three changed in this
   update — the screenshot folder feature needed changes in all of
   them).
2. Re-run step 6 below (`npm run build:mac`) to produce a new .dmg.
3. Install the new .dmg the same way as before — it will replace the
   old version in Applications, and your existing trade/opportunity
   data carries over automatically since it's stored separately from
   the app itself.
4. Your previously chosen screenshot folder (if you'd set one) will
   still be remembered — no need to re-choose it.

## Building a Windows version too (optional)

If you also want a Windows installer, you can build it from the same
project on a Windows machine (cross-building Windows installers from
Mac is possible but fiddly, so doing it natively on Windows is more
reliable):
```
npm install
npm run build:win
```
The output `.exe` installer will appear in the same `dist` folder.
