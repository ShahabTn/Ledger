# Ledger XAU — complete command reference

**Current:** app `Ledger XAU` (final, K3) · EA `1.38`

Everything you need for Windows and Mac. Each block is **complete on its own** —
none depends on having run another first, each picks the newest file in
Downloads by itself, and each handles the failures we have actually hit
(locked files, failed `cd`, bad arguments, Gatekeeper) **inside the command**
rather than in a note afterwards.

Copy a whole block. Never a part of one.

---

## Contents

| | Windows | Mac |
|---|---|---|
| Run the app without installing | **W1** | **M1** |
| Install the app properly | **W2** | **M2** · one line: **M2q** |
| Install the EA into MetaTrader | **W3** | **M3** |
| See what the EA actually wrote | **W4** | **M4** |
| Start completely clean | **W5** | **M5** |

Then: [compiling and attaching the EA](#compiling-and-attaching-the-ea) ·
[reading the EA log](#reading-the-ea-log) · [EA settings](#ea-settings) ·
[troubleshooting](#troubleshooting)

**After every app install, open Settings and check the build stamp.** If it is
not the build you just installed, the install did not take and nothing else you
see means anything.

---

# Windows

## W1 · Run the app without installing

Nothing is installed. Closing the window ends it. Good for trying a build fast.
This one runs from Downloads safely — it never copies the OCR data anywhere,
which is the step that fails there.

```powershell
$ErrorActionPreference = 'Stop'
$dl  = "$env:USERPROFILE\Downloads"
$zip = Get-ChildItem "$dl\*.zip" -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(ledger-electron|Ledger-XAU)' } |
       Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $zip) { throw "No ledger-electron*.zip or Ledger-XAU*.zip in $dl" }
Write-Host "USING: $($zip.Name)  $($zip.LastWriteTime)" -ForegroundColor Cyan

Get-Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and $_.Path -like "$dl\LedgerApp\*" } |
  Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

Remove-Item -Recurse -Force "$dl\LedgerApp" -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$dl\LedgerApp" | Out-Null
Expand-Archive -LiteralPath $zip.FullName -DestinationPath "$dl\LedgerApp" -Force
Set-Location "$dl\LedgerApp\ledger-electron"
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
npx electron .
```

## W2 · Install the app properly

Builds `Ledger XAU Setup.exe` and leaves it in **Downloads**.

The build itself happens in `%TEMP%\LedgerBuild`, outside Downloads, and that
is deliberate. Building **inside** Downloads fails every time on this machine
with `EBUSY: resource busy or locked` while copying the 12.8 MB
`resources\tessdata\eng.traineddata.gz`. Retrying does not help — the lock is
not transient. Building in `%TEMP%` works first time, every time.

What is holding the file in Downloads was never pinned down: it is not
Defender (no detections, and the file is never quarantined) and the file
extracts and survives perfectly well in `%TEMP%`. Something indexes or syncs
that folder. Rather than keep hunting it, the build simply happens elsewhere.
The temporary folder is deleted afterwards and the installer lands in
Downloads, which is all that matters.

```powershell
$ErrorActionPreference = 'Stop'
$dl    = "$env:USERPROFILE\Downloads"
$stage = "$env:TEMP\LedgerBuild"
$zip = Get-ChildItem "$dl\*.zip" -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(ledger-electron|Ledger-XAU)' } |
       Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $zip) { throw "No ledger-electron*.zip or Ledger-XAU*.zip in $dl" }
Write-Host "USING: $($zip.Name)  $($zip.LastWriteTime)" -ForegroundColor Cyan

Get-Process -Name "Ledger XAU" -ErrorAction SilentlyContinue |
  Stop-Process -Force -ErrorAction SilentlyContinue

Set-Location $dl
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $stage | Out-Null
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $stage -Force

$app = "$stage\ledger-electron"
Set-Location $app
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }

$ok = $false
foreach ($try in 1..2) {
  Write-Host "BUILD ATTEMPT $try" -ForegroundColor Cyan
  npx electron-builder --win nsis "--config.npmRebuild=false"
  if ($LASTEXITCODE -eq 0) { $ok = $true; break }
  Start-Sleep -Seconds 5
}
if (-not $ok) { Set-Location $dl; throw "Build failed. See TROUBLESHOOTING: EBUSY" }

$setup = Get-ChildItem "$app\dist\*.exe" |
         Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $setup) { Set-Location $dl; throw "No installer was produced" }
Copy-Item $setup.FullName "$dl\$($setup.Name)" -Force
Set-Location $dl
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
Write-Host "INSTALLER: $dl\$($setup.Name)" -ForegroundColor Green
explorer $dl
```

Then run the `Ledger XAU Setup` file it highlights in Downloads.

## W3 · Install the EA into MetaTrader

Copies to **every** MT5 installation. Updating only one is how a second account
ends up looking broken while the first is perfect.

```powershell
$ErrorActionPreference = 'Stop'
$mq = Get-ChildItem "$env:USERPROFILE\Downloads\Analyser_CampaignExport*.mq5" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $mq) { throw "No Analyser_CampaignExport*.mq5 in Downloads. Get it from the app: EA FILE (.MQ5)" }
Write-Host "SOURCE: $($mq.Name)  $($mq.LastWriteTime)" -ForegroundColor Cyan
Select-String -Path $mq.FullName -Pattern '#define EA_VERSION' | Select-Object -First 1

$terms = Get-ChildItem "$env:APPDATA\MetaQuotes\Terminal" -Directory -ErrorAction SilentlyContinue |
         Where-Object { Test-Path "$($_.FullName)\MQL5\Experts" }
if (-not $terms) { throw "No MT5 terminal found. Open MT5 once, then run this again." }
Write-Host "FOUND $($terms.Count) TERMINAL(S)" -ForegroundColor Yellow
foreach ($t in $terms) {
  $dst = "$($t.FullName)\MQL5\Experts"
  Copy-Item $mq.FullName $dst -Force
  Write-Host "  copied -> $dst" -ForegroundColor Green
}
Write-Host "NOW: in each MT5 press F4, open the file, press F7, then re-attach the EA" -ForegroundColor Cyan
```

## W4 · See what the EA actually wrote

Run this **before** reporting that something is missing. It shows every export
file, its account, and whether shapes, tails and timestamps are really there.

```powershell
Get-ChildItem "$env:APPDATA\MetaQuotes\Terminal\*\MQL5\Files\analyser_export*.json" -ErrorAction SilentlyContinue |
  ForEach-Object {
    $j = Get-Content $_.FullName -Raw
    $login = [regex]::Match($j,'"login":(\d+)').Groups[1].Value
    $camps = [regex]::Matches($j,'"id":"C-').Count
    $paths = [regex]::Matches($j,'"path":\{').Count
    $tails = [regex]::Matches($j,'"tail":\{').Count
    Write-Host ("login #{0,-9} campaigns={1,-5} paths={2,-5} tails={3,-5}  {4}" -f `
      $login, $camps, $paths, $tails, $_.FullName)
    if ($j -match '"open_time":"[^"]*[-+](1[5-9]|[2-9]\d):') {
      Write-Host "   WARNING: invalid UTC offset in this file - EA older than 1.36" -ForegroundColor Yellow
    }
  }
```

## W5 · Start completely clean

If a build is behaving strangely and you want nothing left over.

```powershell
$ErrorActionPreference = 'Continue'
$dl = "$env:USERPROFILE\Downloads"
Get-Process -Name "Ledger XAU" -ErrorAction SilentlyContinue | Stop-Process -Force
Get-Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and $_.Path -like "$dl\LedgerApp\*" } | Stop-Process -Force
Start-Sleep -Seconds 2
Remove-Item -Recurse -Force "$dl\LedgerApp" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:TEMP\LedgerBuild" -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force "$env:TEMP\LedgerProbe" -ErrorAction SilentlyContinue
Write-Host "Removed the build folders. Your trade data and archive are untouched." -ForegroundColor Green
```

Your journal, archive and MT5 data are **not** in that folder and are not
affected.

---

# Mac

> **Mac blocks run inside their own `bash`.** Terminal uses zsh, and zsh aborts
> a command outright when a `*.zip` pattern matches nothing. A failure inside a
> block also can no longer close your Terminal window (that is what
> `set -e` did in zsh). Paste the whole block, including the first and last
> line.

## M1 · Run the app without installing

Works in `~/Developer/LedgerApp` (that is `/Users/shahab/Developer/LedgerApp`).
The zip itself can be in Downloads or in Developer.

```bash
bash -c "$(cat <<'LEDGER_SH'
set -e
DEV="$HOME/Developer"
mkdir -p "$DEV"
ZIP=$(ls -t "$HOME/Downloads"/ledger-electron*.zip "$HOME/Downloads"/Ledger-XAU*.zip "$DEV"/ledger-electron*.zip "$DEV"/Ledger-XAU*.zip 2>/dev/null | head -1)
[ -n "$ZIP" ] || { echo "No ledger-electron*.zip or Ledger-XAU*.zip in ~/Downloads or ~/Developer"; exit 1; }
echo "USING: $ZIP"
pkill -f "LedgerApp/ledger-electron" 2>/dev/null || true
cd "$DEV"
rm -rf LedgerApp && mkdir LedgerApp
unzip -q "$ZIP" -d LedgerApp
cd LedgerApp/ledger-electron
npm install --no-audit --no-fund
npx electron .
LEDGER_SH
)"
```

## M2 · Install the app properly

The same as M2q, written out step by step so each line can be read and changed.
It builds **both** the `.dmg` (which stays in `dist` as a file) and the ready
`Ledger XAU.app`, and installs the app into **`/Applications`** from the build
folder. The image is never mounted, so nothing appears on the desktop.

```bash
bash -c "$(cat <<'LEDGER_SH'
set -e
DEV="$HOME/Developer/LedgerApp"
ZIP="$HOME/Downloads/Ledger-XAU.zip"
[ -f "$ZIP" ] || { echo "No Ledger-XAU.zip in ~/Downloads"; exit 1; }
[ "$(uname -m)" = "arm64" ] || echo "WARNING: this build targets Apple Silicon (arm64); you are on $(uname -m)"

osascript -e 'quit app "Ledger XAU"' 2>/dev/null || true
pkill -9 -f "Ledger XAU.app" 2>/dev/null || true
sleep 1

mkdir -p "$DEV"
cd "$DEV"
unzip -oq "$ZIP"
cd ledger-electron
[ -d node_modules ] || npm install --no-audit --no-fund
rm -rf dist
npx electron-builder --mac dmg dir "--config.npmRebuild=false"

APP="$(find dist -maxdepth 2 -name "Ledger XAU.app" -print -quit)"
[ -n "$APP" ] || { echo "Build produced no app"; exit 1; }
rm -rf "/Applications/Ledger XAU.app"
cp -R "$APP" /Applications/
xattr -cr "/Applications/Ledger XAU.app"

# If electron-builder left its image mounted, eject it by device, not by path:
# with -nobrowse it is not under /Volumes, so only hdiutil info can find it.
hdiutil info | awk '/^=====/{f=0} /^image-path/{f=(index($0,"Ledger")>0)} f && /\/dev\/disk/{print $1}' \
  | sort -ru | while read D; do hdiutil detach "$D" -force >/dev/null 2>&1 || true; done

echo "INSTALLED: /Applications/Ledger XAU.app"
ls -1 dist | grep "[.]dmg$" | sed "s|^|DMG: $PWD/dist/|"
open "/Applications/Ledger XAU.app"
LEDGER_SH
)"
```

The `xattr -cr` line is required, not optional. The build is unsigned, so
without it macOS says *"Ledger XAU is damaged and can't be opened"* on first
launch. The app is not damaged — that is Gatekeeper refusing an unsigned app.

Never install by opening the `.dmg` and launching the app from inside it: the
image then stays busy and cannot be ejected ("is in use by Ledger XAU"). Use the
copy in `/Applications`; the `.dmg` is only there to pass the app on to someone
else.

## M2q · Install the app in one line (quick update)

Same result as M2, as a single line, and it installs the app for you. It quits a running Ledger XAU,
unzips `~/Downloads/Ledger-XAU.zip` into `~/Developer/LedgerApp`, builds **both** the `.dmg` (it stays in
`dist` as a file) and the ready `Ledger XAU.app`, copies the app into **/Applications**, ejects any
Ledger disk image that is still mounted, and starts the app. Nothing is ever mounted on the desktop,
because the app is taken from the build folder and not from the `.dmg`.

Never open that `.dmg` by hand to install from it: an app started from a mounted image keeps the image
busy, which is what the "is in use and cannot be ejected" message means.

```bash
osascript -e 'quit app "Ledger XAU"' 2>/dev/null; sleep 2; pkill -9 -f "Ledger XAU.app" 2>/dev/null; mkdir -p ~/Developer/LedgerApp && cd ~/Developer/LedgerApp && unzip -oq ~/Downloads/Ledger-XAU.zip && cd ledger-electron && { [ -d node_modules ] || npm install; } && rm -rf dist && npx electron-builder --mac dmg dir "--config.npmRebuild=false" && APP="$(find dist -maxdepth 2 -name "Ledger XAU.app" -print -quit)" && [ -n "$APP" ] && rm -rf "/Applications/Ledger XAU.app" && cp -R "$APP" /Applications/ && xattr -cr "/Applications/Ledger XAU.app"; hdiutil info | awk '/^=====/{f=0} /^image-path/{f=(index($0,"Ledger")>0)} f && /\/dev\/disk/{print $1}' | sort -ru | while read D; do hdiutil detach "$D" -force >/dev/null 2>&1; done; open "/Applications/Ledger XAU.app"; echo "FERTIG — App: /Applications/Ledger XAU.app"; ls -1 dist | grep "[.]dmg$" | sed "s|^|DMG: $PWD/dist/|"
```

## M3 · Install the EA into MetaTrader

On a Mac, MT5 runs inside a Wine wrapper, so the Experts folder sits deep in a
prefix whose path depends on the wrapper. This searches all of them.

```bash
bash -c "$(cat <<'LEDGER_SH'
cd ~/Downloads
# Safari sometimes saves the file as .txt
for f in Analyser_CampaignExport*.txt; do [ -e "$f" ] && mv "$f" "${f%.txt}"; done
MQ=$(ls -t "$HOME/Downloads/"Analyser_CampaignExport*.mq5 2>/dev/null | head -1)
if [ -z "$MQ" ]; then
  echo "No Analyser_CampaignExport*.mq5 in Downloads. Get it from the app: EA FILE (.MQ5)"
else
  echo "SOURCE: $MQ"
  grep -m1 'EA_VERSION "' "$MQ"
  n=0
  while IFS= read -r d; do
    cp "$MQ" "$d/" && { echo "  copied -> $d"; n=$((n+1)); }
  done < <(find "$HOME/Library" "$HOME/.wine" "$HOME/.PlayOnMac" \
                -type d -path "*/MQL5/Experts" -not -path "*Trash*" 2>/dev/null)
  echo "COPIED TO $n TERMINAL(S)"
  [ "$n" -gt 0 ] || echo "None found. Use MT5: File > Open Data Folder > MQL5 > Experts, and drag it in."
fi
LEDGER_SH
)"
```

Then in each MT5: **F4**, open the file, **F7**, re-attach the EA.

## M4 · See what the EA actually wrote

This is the command that found the `-43:36` timestamp bug. Run it before
reporting anything missing.

```bash
bash -c "$(cat <<'LEDGER_SH'
cat > /tmp/probe.js <<'EOF'
const fs=require("fs");
const f=process.argv[2], day=process.argv[3];
let j; try{ j=JSON.parse(fs.readFileSync(f,"utf8")); }
catch(e){ console.log("  UNREADABLE ("+e.message.slice(0,40)+")"); process.exit(0); }
const arr=j.campaigns||[];
const on=day?arr.filter(c=>String(c.close_time||"").startsWith(day)):arr;
const bad=on.filter(c=>c.close_time&&isNaN(Date.parse(c.close_time))).length;
console.log("  login #"+(j.account&&j.account.login)+"  campaigns "+arr.length+
            (day?("  on "+day+": "+on.length):""));
console.log("     paths "+on.filter(c=>c.path&&c.path.pl&&c.path.pl.length>1).length+
            " / tails "+on.filter(c=>c.tail&&c.tail.pl).length+
            " / unparseable timestamps "+bad);
if(bad) console.log("     -> EA older than 1.36: bad UTC offset. App graphs-26+ copes anyway.");
if(on[0]) console.log("     sample "+JSON.stringify({id:on[0].id,
   open:on[0].open_time, close:on[0].close_time,
   path:on[0].path?{pts:on[0].path.pl.length,step:on[0].path.step_sec}:null,
   tail:on[0].tail?on[0].tail.pl.length:null}));
EOF
find ~/Library -name "analyser_export*.json" -not -path "*Trash*" 2>/dev/null | while IFS= read -r f; do
  echo "$f"; node /tmp/probe.js "$f"
done
LEDGER_SH
)"
```

Add a date to look at one day: `node /tmp/probe.js "$f" 2026-11-03`.

## M5 · Start completely clean

```bash
bash -c "$(cat <<'LEDGER_SH'
osascript -e 'quit app "Ledger XAU"' 2>/dev/null || true
pkill -f "LedgerApp/ledger-electron" 2>/dev/null || true
rm -rf ~/Developer/LedgerApp
rm -rf ~/Developer/"Ledger XAU.app" "/Applications/Ledger XAU.app"
echo "Removed the build folder and the installed app. Trade data and archive untouched."
LEDGER_SH
)"
```

---

# Compiling and attaching the EA

Copying the file is only half of it. In **each** MetaTrader:

1. **F4** — MetaEditor opens.
2. In the Navigator on the left, open **Experts**, double-click
   `Analyser_CampaignExport`.
3. **F7**. The bottom must say **`0 errors, 0 warnings`**. Until you compile,
   MetaTrader does not know the expert exists.
4. Back in MT5, open a **XAUUSD** chart. Any timeframe — the EA reads
   one-minute data itself.
5. **Ctrl+N** for the Navigator → **Expert Advisors** → drag
   `Analyser_CampaignExport` onto the chart → **OK**. Change nothing.
6. The **Algo Trading** button in the toolbar must be on. A sad face in the
   chart's top-right corner means it is off.
7. **Ctrl+T** → **Experts** tab → you should see `VERSION 1.36 starting`.

Re-attaching clears the EA's memory and restarts both sweeps from zero. On a
large history the first pass takes a few minutes.

---

# Reading the EA log

**Toolbox** (`Ctrl`+`T`) → **Experts** tab.

```
Analyser: VERSION 1.36 starting
Analyser: basket shapes DONE -- 163 of 181 baskets in the last 45 days (18 too short to draw) · 105 older, not needed
Analyser: after-close tails 181 of 181 · 60 min each
```

| Line | Meaning |
|---|---|
| `basket shapes N of M` | minute-by-minute shapes being rebuilt; climbs as it works |
| `too short to draw` | baskets opened and closed inside a minute — normal, no chart possible |
| `older, not needed` | outside `InpPathDays`, correctly skipped |
| `after-close tails N of M` | the hour after each close, for the dotted line |
| `waiting on history` | MT5 is still downloading one-minute bars; it continues on its own |
| `gave up` | no one-minute history exists for those minutes |
| `Abnormal termination` | should not happen on 1.30+; send me the full log |

---

# EA settings

You can leave all of these alone.

| Setting | What it does |
|---|---|
| `InpPathDays` | how far back to rebuild basket shapes (45) |
| `InpTailMinutes` | minutes captured after each close (60) |
| `InpTailPoints` | points per tail (40) |
| `InpPathPerPass` | baskets worked per export — low so MT5 stays responsive (4) |
| `InpExportIntervalSec` | how often the file is rewritten (2) |
| `InpSymbol` | blank = the chart's symbol; set it only if the EA was once attached to the wrong chart |

The app shows **15 minutes** of tail by default and can switch to 5 or 60
without touching the EA, because 60 is always captured. A tail that was never
captured cannot be recovered once the one-minute history is gone — so capture
wide now, choose later.

---

# Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `EBUSY: resource busy or locked` | Building **inside Downloads** locks `resources\tessdata\eng.traineddata.gz` and no retry clears it. Not Defender — it records no detection and the file is never removed. **W2** builds in `%TEMP%\LedgerBuild` instead and works first time. If you ever see it there too: `Add-MpPreference -ExclusionPath "$env:TEMP\LedgerBuild"` in an Administrator PowerShell. |
| Error mentioning `C:\Windows\System32` | A block was pasted whose first line failed, and PowerShell carried on in the wrong folder. Nothing is broken. Re-run the whole block from the top. |
| `ENOENT ... open '.npmRebuild=false'` | The flag was written unquoted. Use `"--config.npmRebuild=false"` exactly as in **W2** / **M2**. |
| `Cannot find path ... LedgerApp` | An old command that assumed a previous step. Every block here is self-contained; use **W2**. |
| *"Ledger XAU is damaged and can't be opened"* | Gatekeeper, because the build is unsigned. `xattr -cr "$HOME/Developer/Ledger XAU.app"` — already inside **M2**. |
| Settings shows an old build | The install did not take. Run **W5** / **M5**, then **W2** / **M2**. |
| App finds no MT5 account | The EA has not written its file yet. Wait for the first lines in the Experts tab, then press **Find MT5 accounts**. |
| Charts but no dotted line after the close | That account's EA is older than 1.34. The app names the account in the message. Run **W3** / **M3** and re-attach on that terminal. |
| No day or period curve, dashes for worst/best point | EA older than 1.36 wrote invalid UTC offsets. App `graphs-26`+ copes with existing files; update the EA to stop new ones. Confirm with **W4** / **M4**. |
| `Compilation failed` in MetaEditor | The file landed in the wrong folder or copied partially. Re-run **W3** / **M3**. |
| Numbers stop climbing before the end | MT5 is still downloading one-minute history. Leave it; it continues. |

---

# Where things live

| | Windows | Mac |
|---|---|---|
| Build folder, installer (**W2**) | `%TEMP%\LedgerBuild`, deleted after | — |
| Build folder, portable (**W1**/**M1**) | `%USERPROFILE%\Downloads\LedgerApp` | `~/Developer/LedgerApp` |
| Finished installer | `%USERPROFILE%\Downloads\Ledger XAU Setup*.exe` | `~/Developer/LedgerApp/ledger-electron/dist/*.dmg` |
| Installed app | wherever Setup.exe put it | `/Users/shahab/Developer/Ledger XAU.app` |
| MT5 Experts folder | `%APPDATA%\MetaQuotes\Terminal\<id>\MQL5\Experts` | inside the Wine prefix — reach it via **File → Open Data Folder** |
| EA export file | `...\MQL5\Files\analyser_export*.json` | same, inside the prefix |

Deleting the build folder never touches your journal, your archive or MT5.

## M3 — install straight from GitHub (no zip)

Always builds the current state of branch `Ledger&SS`. Prints which commit it
got, so there is never any doubt about which version is installed.

```bash
B="Ledger&SS"; D=~/Developer/LedgerApp/ledger-electron; osascript -e 'quit app "Ledger XAU"' 2>/dev/null; sleep 2; pkill -9 -f "Ledger XAU.app" 2>/dev/null; mkdir -p ~/Developer/LedgerApp; if [ -d "$D/.git" ]; then cd "$D" && git fetch -q origin && git checkout -q "$B" && git reset --hard -q "origin/$B"; else rm -rf "$D"; git clone -q -b "$B" https://github.com/ShahabTn/Ledger_XAU.git "$D" && cd "$D"; fi && echo "GOT: $(git log -1 --format='%h %s')" && { [ -d node_modules ] || npm install; } && rm -rf dist && npx electron-builder --mac dmg dir "--config.npmRebuild=false" && APP="$(find dist -maxdepth 2 -name "Ledger XAU.app" -print -quit)" && [ -n "$APP" ] && rm -rf "/Applications/Ledger XAU.app" && cp -R "$APP" /Applications/ && xattr -cr "/Applications/Ledger XAU.app"; hdiutil info | awk '/^=====/{f=0} /^image-path/{f=(index($0,"Ledger")>0)} f && /\/dev\/disk/{print $1}' | sort -ru | while read DK; do hdiutil detach "$DK" -force >/dev/null 2>&1; done; open "/Applications/Ledger XAU.app"; echo "FERTIG"
```

The first run clones the repo and installs node_modules, so it takes a few
minutes. Every run after that only fetches what changed.
