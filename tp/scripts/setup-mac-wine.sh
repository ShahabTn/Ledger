#!/bin/bash
# One-time setup so MT5 TP Manager can talk to the real MetaTrader 5 on macOS.
#
# MT5 for Mac runs inside a 64-bit-only Wine. The official MetaTrader5 Python package
# only works on Windows, so this puts a portable 64-bit Windows Python (the "embeddable"
# zip - no installer needed) inside MT5's Wine folder and adds the MetaTrader5 package.
# Nothing is installed into macOS itself.
#
# Usage:  bash scripts/setup-mac-wine.sh
# Options (env vars): WINEPREFIX=...  MT5TP_WINE=/path/to/wine  PYVER=3.11.9

set -euo pipefail

APP="/Applications/MetaTrader 5.app"
PREFIX="${WINEPREFIX:-$HOME/Library/Application Support/net.metaquotes.wine.metatrader5}"
PYVER="${PYVER:-3.11.9}"
PYMM=$(echo "$PYVER" | cut -d. -f1,2)          # 3.11
PYTAG=$(echo "$PYMM" | tr -d .)                  # 311
PYDIR_UNIX="$PREFIX/drive_c/Python$PYTAG"
PYEXE_WIN="C:\\Python$PYTAG\\python.exe"
SITE="$PYDIR_UNIX/Lib/site-packages"
TMP="$(mktemp -d /tmp/mt5tp.XXXXXX)"
trap 'rm -rf "$TMP"' EXIT

say()  { printf "\n\033[1;34m==> %s\033[0m\n" "$*"; }
ok()   { printf "\033[1;32m✔ %s\033[0m\n" "$*"; }
fail() { printf "\033[1;31m✘ %s\033[0m\n" "$*"; exit 1; }

# 1. Find MT5's own Wine (must be the same Wine that runs the terminal)
say "Looking for MetaTrader 5 and its Wine"
[ -d "$APP" ] || fail "MetaTrader 5 not found in /Applications. Install it from metatrader5.com first."
[ -d "$PREFIX" ] || fail "MT5 Wine folder not found: $PREFIX. Start MetaTrader 5 once, then run this again."

WINE="${MT5TP_WINE:-}"
if [ -z "$WINE" ]; then
  for name in wine64 wine; do
    WINE=$(find "$APP/Contents" \( -type f -o -type l \) -path "*/bin/$name" 2>/dev/null | head -1)
    [ -n "$WINE" ] && break
  done
fi
[ -n "$WINE" ] || fail "Could not find Wine inside $APP. Set MT5TP_WINE=/path/to/wine and retry."
ok "Wine:   $WINE"
ok "Prefix: $PREFIX"

export WINEPREFIX="$PREFIX"
export WINEDEBUG=-all

command -v python3 >/dev/null || fail "python3 not found on this Mac. Run: xcode-select --install"
command -v unzip   >/dev/null || fail "unzip not found."

# 2. Portable 64-bit Windows Python (no installer, just unzip)
if [ -f "$PYDIR_UNIX/python.exe" ]; then
  ok "Windows Python already present: $PYDIR_UNIX"
else
  rm -rf "$PYDIR_UNIX"                               # leftovers from an earlier failed attempt
  say "Downloading portable Python $PYVER for Windows (64-bit)"
  curl -fL --progress-bar -o "$TMP/py.zip" \
    "https://www.python.org/ftp/python/$PYVER/python-$PYVER-embed-amd64.zip"
  mkdir -p "$PYDIR_UNIX"
  unzip -q "$TMP/py.zip" -d "$PYDIR_UNIX"
  ok "Python unpacked to $PYDIR_UNIX"
fi

# Let this Python find packages in Lib\site-packages
mkdir -p "$SITE"
printf 'python%s.zip\r\n.\r\nLib\\site-packages\r\nimport site\r\n' "$PYTAG" > "$PYDIR_UNIX/python$PYTAG._pth"

# 3. MetaTrader5 package: download the Windows wheels with the Mac's python3, then unpack them.
#    (No pip needed inside Wine.)
say "Downloading the MetaTrader5 package (Windows version) and its dependencies"
python3 -m pip download --disable-pip-version-check -q \
  --only-binary=:all: --platform win_amd64 --implementation cp --python-version "$PYMM" \
  -d "$TMP/wheels" MetaTrader5
for whl in "$TMP"/wheels/*.whl; do
  echo "   unpacking $(basename "$whl")"
  unzip -oq "$whl" -d "$SITE"
done
ok "MetaTrader5 package installed"

# 4. Check Python runs inside Wine
say "Checking that Python starts inside Wine"
"$WINE" "$PYEXE_WIN" -c "import sys, MetaTrader5; print('Python', sys.version.split()[0], '/ MetaTrader5', MetaTrader5.__version__)" \
  || fail "Python could not start inside Wine. Please send this whole output."

# 5. Test the connection (MT5 must be running and logged in)
say "Testing connection to MT5 (MetaTrader 5 must be OPEN and logged in)"
"$WINE" "$PYEXE_WIN" -c "
import MetaTrader5 as mt5
ok = mt5.initialize() or mt5.initialize(r'C:\\Program Files\\MetaTrader 5\\terminal64.exe')
if not ok:
    print('NOT CONNECTED:', mt5.last_error())
    print('Open MetaTrader 5, log in, then run this script again (it skips the downloads).')
else:
    a = mt5.account_info()
    print('CONNECTED: account', a.login, 'on', a.server, '- open positions:', mt5.positions_total())
    mt5.shutdown()
"

say "Done. In MT5 TP Manager: Connection settings -> untick 'Mock mode', then press Connect."
