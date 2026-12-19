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

## Documents

- [COMMANDS.md](COMMANDS.md): every build, install and EA command for Mac and Windows
- [VERSION.md](VERSION.md): version history
- [WHAT-THIS-APP-DOES.md](WHAT-THIS-APP-DOES.md): what each tab does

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

Trades, notes and review status are stored privately inside this app, separate
from any browser. Export a JSON backup now and then (Backup tab → Export Full
Backup) and restore it with Backup → Import Backup.

**Screenshots:** once you choose a screenshot folder (Backup tab → Screenshot
Storage Folder → Choose Folder), every new screenshot is written there as a real
file, in `Trades/year/month/day/` and `Opportunities/year/month/day/`, and is no
longer part of the JSON backup. Back that folder up separately (for example with
OneDrive sync). If the folder goes missing, the app warns you in the Backup tab
and lets you choose a new one.
