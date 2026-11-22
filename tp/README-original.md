# MT5 TP Manager (v0.1)

Set one take-profit on many MetaTrader 5 positions at once, and exempt the ones you choose.

```
Electron UI  ⇄  Electron main  ⇄  Python engine (MetaTrader5 package)  ⇄  MT5 terminal
```

## Requirements (Windows)

- MetaTrader 5 desktop terminal, logged in to your account
- Node.js 18+ — https://nodejs.org
- Python 3.10+ (64-bit) — https://python.org (tick "Add Python to PATH")

## Setup

Open a terminal in this folder:

```bat
pip install -r python\requirements.txt
npm install
```

## Run

**1. Try it first without MT5 (simulated positions, no real trades):**

```bat
npm run mock
```

**2. With your real MT5:**

1. Open MT5 and log in (use a **demo account** first).
2. In MT5: *Tools → Options → Expert Advisors → Allow algorithmic trading* ✔
3. Make sure the **Algo Trading** button in the toolbar is green.
4. Run:

```bat
npm start
```

5. Press **Connect**.

If you have several MT5 installations, put the path to the right `terminal64.exe` in *Connection settings*.
If Python isn't found, set `MT5TP_PYTHON` to the full path of `python.exe`.

## Real MT5 on a Mac

MT5 for Mac runs inside Wine, and the MetaTrader5 Python package is Windows-only.
So the app runs its engine with a **Windows Python inside MT5's own Wine folder**.

One-time setup (MetaTrader 5 must be installed in /Applications and opened at least once):

```bash
bash scripts/setup-mac-wine.sh
```

The script downloads Python for Windows, installs it into
`~/Library/Application Support/net.metaquotes.wine.metatrader5`, installs the MetaTrader5 package
there, and tests the connection. Then, in the app: *Connection settings* → untick **Mock mode** → **Connect**.

If detection fails you can set `MT5TP_WINE` (path to MT5's wine binary), `MT5TP_WINEPREFIX`
and `MT5TP_WINE_PYTHON` (path to python.exe) before starting the app.

## The window

- Small window (about 380 × 600) you can park in a screen corner; it reopens where you left it.
- Pin button (top right): keep the window above MT5. Also in the menu bar icon's menu.
- Menu bar icon: show/hide the window, always-on-top, quit.
- One card per symbol + direction (e.g. *EURUSD Buy ×8*) with total P/L and current TP.
  Click a card → choose Price / Points / Remove → type the value → **Set** → **Confirm**.
  Untick a position to exempt it. ↑/↓ in the TP box moves the price by 1 pip (Shift = 10 pips).

## LOCK PROFIT (emergency button)

Red button at the top, or the shortcut key (default **F20**, works while MT5 is in front;
QMK: `KC_F20`). One press:

1. Takes every **profitable** position (MT5 profit > 0, commission ignored) that is **not exempt**.
2. Biggest lot first, puts an SL **2 points** behind the price (0.02 on XAUUSD):
   buys below the bid, sells above the ask. Existing SLs are replaced; the TP is kept.
3. If the broker needs a bigger distance, the app uses the broker minimum or closes at market
   (asked once, changeable in Settings).
4. If the price already passed the SL while sending, that position is closed at market.
5. With **trailing** on, the app then moves those SLs along with the price
   (every 5 points by default, never backwards) while the app is running.

All of these numbers are in Settings (gear icon).

## How to use (details)

1. **Filter**: pick a Symbol (and Buy/Sell).
2. **Exempt**: tick the *Exempt* box on the positions to leave alone. This is remembered between sessions.
3. **TP mode**:
   - *Exact price* — the same TP price for all (needs one symbol + one direction)
   - *Points from entry* — each position gets its own TP = entry ± distance (gold: 100 points = 1.00)
   - *Remove TP* — clears the TP
4. **Preview**: shows the new TP and whether each position is valid.
5. **Apply**: confirms, then modifies positions one by one. Each existing **SL is kept**.
   Failed ones are shown in red with the broker's reason. *Cancel* stops midway.


## Build an installer (optional)

Windows (bundles a Python-free `engine.exe`):

```bat
pip install pyinstaller
npm run dist:win
```

macOS (mock mode only for now; uses the Mac's own python3):

```bash
npm run dist:mac
```

The result in `dist\` contains the app plus a bundled `engine.exe`, so the target PC does not need Python
(it still needs MT5).

## Files

| File | Purpose |
|---|---|
| `main.js` | Electron main: starts the Python engine, relays messages, stores settings |
| `preload.js` | Safe bridge between UI and main process |
| `renderer/` | The UI (HTML/CSS/JS, no framework) |
| `python/engine.py` | Talks to MT5: reads positions, checks and sends TP changes |
| `python/mock_mt5.py` | Fake MT5 used by `npm run mock` |

Settings and exemptions are saved in `%APPDATA%\mt5-tp-manager\settings.json`.
