# Building Ledger XAU

Everything needed is inside `ledger-electron.zip`. The separate `main.js`,
`preload.js` and `index.html` files that come alongside it are only there for
replacing one file at a time — for a fresh build you do not need them.

## On a Mac

### Once per machine

Node.js must be installed. Check with:

```
node --version
```

If that prints nothing, install it from https://nodejs.org (the LTS version).

## Building

Unzip `ledger-electron.zip` into your Downloads folder, then paste this as a
single line into iTerm:

```
cd ~/Downloads/ledger-electron && npm install && rm -rf dist && npx electron-builder --mac --arm64 -c.npmRebuild=false && open dist
```

When it finishes, a Finder window opens with `Ledger XAU-1.0.0-arm64.dmg`.
Open it and drag the app to Applications.

On an Intel Mac, replace `--arm64` with `--x64`.

## Replacing an existing installation

If a previous copy is already there, keep it until the new one works:

```
rm -rf ~/Downloads/ledger-electron-old
mv ~/Downloads/ledger-electron ~/Downloads/ledger-electron-old
```

Then unzip the new one into `~/Downloads` and run the build command above.

## Checking that the new code really arrived

Before building, this should print a number greater than zero:

```
grep -c "attempts.join" ~/Downloads/ledger-electron/main.js
```

If it prints `0`, the old files are still in place — unzip again before
building, otherwise you will build the previous version without noticing.

## Your settings are not in the app

Folders, the kDrive token and the OneDrive connection live in the app's own
settings file outside this folder. Rebuilding never touches them, and they are
not carried over to a different machine — on a new Mac you enter them once in
the Settings tab.


## On Windows

Node.js must be installed — check with `node --version` in `cmd`. If nothing
prints, install the LTS version from https://nodejs.org.

Unzip `ledger-electron.zip` into Downloads, then paste this into `cmd` as a
single line:

```
cd /d "%USERPROFILE%\Downloads\ledger-electron" && npm install && rmdir /s /q dist 2>nul & npx electron-builder --win --x64 -c.npmRebuild=false && explorer dist
```

It takes a few minutes the first time, because Electron itself is downloaded.
When it finishes, Explorer opens on the `dist` folder with two things in it:

* `Ledger XAU Setup 1.0.0.exe` — the installer. Run it, pick a folder, and
  Ledger lands in the Start menu like any other program.
* `win-unpacked\Ledger XAU.exe` — the same app without installing. It runs
  straight from that folder, so it can live on a USB stick.

Either one runs on its own: no `cmd` window stays open behind it, and closing
a terminal no longer closes the app. That only happens with `npm start`, which
runs the app from source and keeps it tied to that window.

### Python for the MT5 tools

The TP Manager and the Trading Cockpit need the `MetaTrader5` Python package,
which only exists on Windows:

```
pip install MetaTrader5
```

The installed app looks for the Python already on the machine. If you would
rather bundle one, run `npm run build:engine` (needs `pyinstaller`) before the
build command and `engine.exe` is included automatically.
