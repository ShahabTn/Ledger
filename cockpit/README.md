# Trading Cockpit

A small always-on-top window that fires market orders straight at MetaTrader 5,
opened from the ⇅ switch in Ledger's header (below the TP Manager switch).

    F13   market BUY
    F14   market SELL
    F15   close every position on the symbol that is in profit

The keys are global — they fire while MT5 is the front window — and they are
live **only while the cockpit is ARMED**. Arming is a deliberate click, and the
keys are released the moment it is disarmed, the window is closed, or Ledger
quits. The three buttons in the window work whether or not it is armed.

While armed, the ⇅ in Ledger's header turns red, so an armed cockpit is visible
even when its window is behind something else.

## One engine, two tools

The cockpit has no MT5 session of its own. Orders go through the TP Manager's
Python engine (`tp/python/engine.py`, owned by `tp/tp-main.js`), which means:

* one `mt5.initialize()` against the terminal, not two;
* one connection state, and one mock setting, shared with the TP Manager;
* the engine starts on first use and stops when Ledger quits.

Two commands were added to that engine for this tool:

| command        | what it does                                                        |
|----------------|---------------------------------------------------------------------|
| `market_order` | opens a position at market, optional SL/TP in points, magic `990099` |
| `close_wins`   | closes every position in profit, for one symbol or the account       |

Both resolve the symbol's allowed filling modes the way the existing
`close_market` does, and retry on requotes, so a broker that rejects IOC or FOK
is handled rather than reported as a failure.

Orders carry the comment `cockpit` and magic number `990099`, so campaigns
opened this way can be told apart afterwards in the MT5 analyser.

## Requirements

Same as the TP Manager: the `MetaTrader5` Python package, which is
Windows-only. On a Mac it runs through the Wine Python set up by
`tp/scripts/setup-mac-wine.sh`. Without either, the engine answers with the
reason and the cockpit shows it in its activity log.

## Files

    cockpit-main.js        window, arming, hotkeys, IPC
    preload.js             the window's only route to the main process
    renderer/index.html    the panel
    renderer/renderer.js   drives it; holds no state of its own
    renderer/styles.css    same palette as the TP Manager window
