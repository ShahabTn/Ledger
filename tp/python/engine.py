#!/usr/bin/env python3
"""
MT5 TP Manager - Python engine.

Talks to the Electron app with one JSON object per line:
  in  (stdin):  {"id": 1, "cmd": "get_positions", "params": {...}}
  out (stdout): {"id": 1, "ok": true, "data": ...}          reply to a request
                {"event": "positions_update", "data": ...}  event pushed by the engine
Diagnostics go to stderr. Nothing else may be printed to stdout.

Run with --mock (or env MT5TP_MOCK=1) to use a simulated terminal.
"""
import json
import math
import os
import sys
import threading
import time
import traceback

# The portable Windows Python (used on Mac via Wine) doesn't add the script folder to sys.path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

MOCK = "--mock" in sys.argv or os.environ.get("MT5TP_MOCK") == "1"

if MOCK:
    import mock_mt5 as mt5
else:
    try:
        import MetaTrader5 as mt5
    except ImportError:
        mt5 = None

try:
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

# --- Trade server return codes -------------------------------------------
# Orders sent by the Trading Cockpit carry this magic number, so they can be
# told apart from anything else on the account afterwards.
COCKPIT_MAGIC = 990099

RET_DONE = 10009
RET_NO_CHANGES = 10025
# Transient rejections where the server definitively did NOT execute the order.
RETRYABLE = {10004, 10020, 10021, 10024}
# Timeout / lost connection: execution outcome is unknown (NEVER resend DEALs).
AMBIGUOUS = {10012, 10031}
# Idempotent SL/TP modifications can safely retry on both sets.
RETRYABLE_SLTP = RETRYABLE | AMBIGUOUS
RET_TEXT = {
    10004: "Requote",
    10006: "Request rejected",
    10007: "Request canceled by trader",
    10009: "Done",
    10010: "Done partially",
    10011: "Request processing error",
    10012: "Request timed out",
    10013: "Invalid request",
    10015: "Invalid price",
    10016: "Invalid stops (TP too close to price or on the wrong side)",
    10017: "Trading disabled",
    10018: "Market closed",
    10020: "Prices changed",
    10021: "No quotes",
    10024: "Too many requests",
    10025: "No changes",
    10026: "Autotrading disabled by server",
    10027: "Autotrading disabled in terminal (press 'Algo Trading' in MT5)",
    10028: "Request locked for processing",
    10029: "Position frozen (too close to market price)",
    10030: "Unsupported filling mode",
    10031: "No connection to trade server",
    10036: "Position already closed",
}

MODES = {"price", "pips", "points", "clear"}

_out_lock = threading.Lock()


def emit(obj):
    line = json.dumps(obj, default=str)
    with _out_lock:
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def log(msg):
    sys.stderr.write(f"[engine] {msg}\n")
    sys.stderr.flush()


class EngineError(Exception):
    pass


def pip_size(digits, point):
    """1 pip = 10 points for 5/3-digit forex and 2-digit gold (XAUUSD: 1 pip = 0.10)."""
    return point * 10 if digits in (2, 3, 5) else point


def find_terminals():
    """All terminal64.exe files in the usual Windows install folders."""
    found = []
    bases = [os.environ.get("ProgramFiles", ""), r"C:\Program Files", r"C:\Program Files (x86)"]
    for base in bases:
        if not base or not os.path.isdir(base):
            continue
        try:
            names = os.listdir(base)
        except OSError:
            continue
        for name in names:
            exe = os.path.join(base, name, "terminal64.exe")
            if os.path.isfile(exe) and exe.lower() not in (f.lower() for f in found):
                found.append(exe)
    return found


class Engine:
    def __init__(self):
        self.lock = threading.RLock()        # MT5 calls are serialized
        self.connected = False
        self.poll_stop = threading.Event()
        self.poll_thread = None
        self.poll_interval = 1.5
        self.cancel_event = threading.Event()
        # lock profit / trailing
        self.lock_running = False
        self.deviation = 100                  # max slippage for market closes, in points
        self.trail = {}                       # ticket -> {symbol, buy, dist, step}
        self.trail_lock = threading.Lock()
        self.trail_thread = None
        self.trail_interval = 0.25
        self.lim_cache = {}                   # symbol -> (time, limits)
        self.apply_running = False
        self.digits_cache = {}
        self.selected = set()                 # symbols already added to Market Watch
        self.last_path = None                 # terminal path used by the last connect
        # Retry / reconciliation timing (overridable in unit tests; always slept outside self.lock)
        self.retry_delay = 0.15
        self.reconcile_delay = 0.3
        self.reconcile_attempts = 3

    # --- helpers ---------------------------------------------------------
    def last_error(self):
        try:
            return mt5.last_error()
        except Exception:
            return None

    def require_connected(self):
        if not self.connected:
            raise EngineError("Not connected to MetaTrader 5")

    def symbol_info(self, symbol):
        with self.lock:
            info = mt5.symbol_info(symbol)
            if info is None:
                mt5.symbol_select(symbol, True)
                info = mt5.symbol_info(symbol)
        if info is not None:
            self.digits_cache[symbol] = info.digits
        return info

    # What this position would be worth if the level were hit. MT5 does the
    # conversion into the account's own currency, including the cross rate for
    # a symbol not quoted in it, so its answer is used whenever it gives one.
    # The fallback is the plain tick arithmetic, which is right for a symbol
    # quoted in the account currency and close enough to be worth showing.
    def money_at(self, pos, level, info=None):
        if not level:
            return None
        try:
            order_type = mt5.ORDER_TYPE_BUY if pos.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
            calc = getattr(mt5, "order_calc_profit", None)
            if calc:
                v = calc(order_type, pos.symbol, pos.volume, pos.price_open, level)
                if v is not None:
                    return round(float(v), 2)
        except Exception:
            pass
        try:
            info = info or self.symbol_info(pos.symbol)
            tick_size = getattr(info, "trade_tick_size", 0) or getattr(info, "point", 0)
            tick_value = getattr(info, "trade_tick_value", 0)
            if not tick_size or not tick_value:
                return None
            diff = level - pos.price_open
            if pos.type != mt5.POSITION_TYPE_BUY:
                diff = -diff
            return round(diff / tick_size * tick_value * pos.volume, 2)
        except Exception:
            return None

    def digits(self, symbol):
        if symbol not in self.digits_cache:
            self.symbol_info(symbol)
        return self.digits_cache.get(symbol, 5)

    def pos_dict(self, p):
        return {
            "ticket": int(p.ticket),
            "symbol": p.symbol,
            "type": "buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
            "volume": p.volume,
            "price_open": p.price_open,
            "price_current": p.price_current,
            "sl": p.sl,
            "tp": p.tp,
            "profit": p.profit,
            "swap": p.swap,
            "magic": p.magic,
            "comment": p.comment,
            "time": int(p.time),
            "digits": self.digits(p.symbol),
        }

    def positions(self):
        with self.lock:
            ps = mt5.positions_get()
        if ps is None:
            raise EngineError(f"positions_get failed: {self.last_error()}")
        return [self.pos_dict(p) for p in ps]

    def account(self):
        with self.lock:
            a = mt5.account_info()
            t = mt5.terminal_info()
        if a is None:
            raise EngineError(f"account_info failed: {self.last_error()}")
        return {
            "login": a.login,
            "server": a.server,
            "name": a.name,
            "company": a.company,
            "currency": a.currency,
            "balance": a.balance,
            "equity": a.equity,
            "profit": a.profit,
            "hedging": a.margin_mode == mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING,
            "trade_allowed": bool(t.trade_allowed) if t is not None else False,
        }

    # --- background polling ---------------------------------------------
    def start_polling(self):
        self.stop_polling()
        self.poll_stop.clear()
        self.poll_thread = threading.Thread(target=self._poll, daemon=True)
        self.poll_thread.start()

    def stop_polling(self):
        self.poll_stop.set()
        if self.poll_thread and self.poll_thread is not threading.current_thread():
            self.poll_thread.join(timeout=3)
        self.poll_thread = None

    def _poll(self):
        while not self.poll_stop.wait(self.poll_interval):
            if not self.connected:
                continue
            try:
                emit({"event": "positions_update",
                      "data": {"positions": self.positions(), "account": self.account()}})
            except Exception as e:
                log(f"poll error: {e}")
                emit({"event": "poll_error", "data": {"message": str(e)}})

    # --- TP / SL planning ------------------------------------------------
    # Both levels are set the same way and differ only in which side of the
    # price they have to sit on, so one planner serves both. target is "tp" or
    # "sl"; everything downstream reads item["target"] rather than assuming.
    def build_plan(self, params):
        tickets = params.get("tickets") or []
        mode = params.get("mode")
        target = (params.get("target") or "tp").lower()
        if target not in ("tp", "sl"):
            raise EngineError(f"Unknown target: {target}")
        label = target.upper()
        if mode not in MODES:
            raise EngineError(f"Unknown {label} mode: {mode}")
        if not tickets:
            raise EngineError("No positions selected")
        value = 0.0
        if mode != "clear":
            try:
                value = float(params.get("value"))
            except (TypeError, ValueError):
                raise EngineError(f"{label} value must be a number")
            if value <= 0:
                raise EngineError(f"{label} value must be greater than 0")

        items = []
        for t in tickets:
            items.append(self.plan_one(int(t), mode, value, target))
        money = [i["est_money"] for i in items if i.get("ok") and i.get("est_money") is not None]
        summary = {
            "target": target,
            "est_money": round(sum(money), 2) if money else None,
            "est_money_count": len(money),
            "total": len(items),
            "ready": sum(1 for i in items if i["ok"] and not i["unchanged"]),
            "unchanged": sum(1 for i in items if i["ok"] and i["unchanged"]),
            "invalid": sum(1 for i in items if not i["ok"]),
        }
        return {"target": target, "items": items, "summary": summary}

    def plan_one(self, ticket, mode, value, target="tp"):
        item = {"ticket": ticket, "target": target, "ok": False, "unchanged": False, "reason": ""}
        with self.lock:
            ps = mt5.positions_get(ticket=ticket)
        if not ps:
            item["reason"] = "Position not found (closed?)"
            return item
        p = ps[0]
        info = self.symbol_info(p.symbol)
        with self.lock:
            tick = mt5.symbol_info_tick(p.symbol)
        if info is None or tick is None:
            item["reason"] = f"No symbol data for {p.symbol}"
            return item

        is_buy = p.type == mt5.POSITION_TYPE_BUY
        digits, point = info.digits, info.point
        is_sl = target == "sl"
        label = "SL" if is_sl else "TP"
        old = p.sl if is_sl else p.tp
        item.update({"symbol": p.symbol, "type": "buy" if is_buy else "sell",
                     "old_tp": p.tp, "old_sl": p.sl, "tp": p.tp, "sl": p.sl,
                     "old_level": old, "digits": digits})

        if mode == "clear":
            level = 0.0
        elif mode == "price":
            level = value
        else:
            if mode == "pips":
                dist = value * pip_size(digits, point)
            else:  # points
                dist = value * point
            # A TP sits where the trade is going, an SL where it came from, so
            # the distance from entry runs the other way for a stop.
            if is_buy:
                level = p.price_open - dist if is_sl else p.price_open + dist
            else:
                level = p.price_open + dist if is_sl else p.price_open - dist
        level = round(level, digits)
        item["new_level"] = level
        item["new_tp"] = p.tp if is_sl else level
        item["new_sl"] = level if is_sl else p.sl

        if level != 0:
            if level < 0:
                item["reason"] = f"{label} would be below zero"
                return item
            min_dist = max(info.trade_stops_level, info.trade_freeze_level) * point
            # A stop must sit on the losing side of the market, a target on the
            # winning side — which flips both the comparison and the quote used.
            if is_buy:
                if is_sl:
                    limit = round(tick.bid - min_dist, digits)
                    if level >= limit:
                        item["reason"] = f"Buy SL must be below {limit:.{digits}f} (bid {tick.bid:.{digits}f})"
                        return item
                else:
                    limit = round(tick.bid + min_dist, digits)
                    if level <= limit:
                        item["reason"] = f"Buy TP must be above {limit:.{digits}f} (bid {tick.bid:.{digits}f})"
                        return item
            else:
                if is_sl:
                    limit = round(tick.ask + min_dist, digits)
                    if level <= limit:
                        item["reason"] = f"Sell SL must be above {limit:.{digits}f} (ask {tick.ask:.{digits}f})"
                        return item
                else:
                    limit = round(tick.ask - min_dist, digits)
                    if level >= limit:
                        item["reason"] = f"Sell TP must be below {limit:.{digits}f} (ask {tick.ask:.{digits}f})"
                        return item

        # Freeze level: a position whose SL/TP is very close to price cannot be modified
        freeze = info.trade_freeze_level * point
        if freeze > 0:
            price = tick.bid if is_buy else tick.ask
            for existing in (p.tp, p.sl):
                if existing and abs(price - existing) <= freeze:
                    item["reason"] = "Position frozen (existing SL/TP too close to price)"
                    return item

        item["ok"] = True
        item["unchanged"] = abs(level - old) < point / 2
        item["est_money"] = self.money_at(p, level, info)
        item["est_money_now"] = self.money_at(p, old, info) if old else None
        return item

    def modify(self, item):
        # Whichever level is not being set is sent back unchanged, so one of
        # them is never wiped by setting the other.
        req = {
            "action": mt5.TRADE_ACTION_SLTP,
            "position": item["ticket"],
            "symbol": item["symbol"],
            "sl": item.get("new_sl", item.get("sl", 0.0)),
            "tp": item.get("new_tp", item.get("tp", 0.0)),
        }
        message, code = "", None
        for attempt in (1, 2):
            with self.lock:
                r = mt5.order_send(req)
            if r is None:
                code = None
                message = f"order_send failed: {self.last_error()}"
            else:
                code = r.retcode
                if code in (RET_DONE, RET_NO_CHANGES):
                    return {**item, "status": "ok", "message": RET_TEXT.get(code, "Done"), "retcode": code}
                message = f"{RET_TEXT.get(code, 'Error')} ({code})"
                if getattr(r, "comment", ""):
                    message += f" - {r.comment}"
            if attempt == 1 and (code is None or code in RETRYABLE_SLTP):
                delay = (0.5 if self.retry_delay > 0 else 0.0)
                if delay > 0:
                    time.sleep(delay)
                continue
            break
        return {**item, "status": "failed", "message": message, "retcode": code}

    # --- commands --------------------------------------------------------
    def cmd_ping(self, _p):
        return {"mock": MOCK, "mt5_available": mt5 is not None, "platform": sys.platform,
                "wine": os.environ.get("MT5TP_UNDER_WINE") == "1",
                "python": sys.version.split()[0], "connected": self.connected}

    def cmd_connect(self, p):
        if mt5 is None:
            if os.environ.get("MT5TP_UNDER_WINE") == "1":
                raise EngineError("MetaTrader5 package missing in the Wine Python. Run: bash scripts/setup-mac-wine.sh")
            if sys.platform != "win32":
                raise EngineError("Real MT5 connection needs Windows (the MetaTrader5 Python package "
                                  "only runs there). Turn on Mock mode in Connection settings to test.")
            raise EngineError("Python package 'MetaTrader5' is not installed. Run: pip install MetaTrader5")
        kwargs = {}
        if p.get("login"):
            kwargs = {"login": int(p["login"]), "password": p.get("password", ""),
                      "server": p.get("server", "")}
        path = (p.get("path") or "").strip()
        # Without a path MT5 sometimes can't find the terminal (always under Wine on Mac),
        # so fall back to every terminal64.exe found in Program Files.
        attempts = [path] if path else [None] + find_terminals()
        ok, errors, ok_path = False, [], None
        for attempt in attempts:
            with self.lock:
                ok = mt5.initialize(attempt, **kwargs) if attempt else mt5.initialize(**kwargs)
            if ok:
                ok_path = attempt
                log(f"connected via {attempt or 'auto-detect'}")
                break
            errors.append(f"{attempt or 'auto-detect'}: {self.last_error()}")
        if not ok:
            raise EngineError("Could not connect to MT5. Is the terminal running and logged in? "
                              + " | ".join(errors))
        self.connected = True
        self.last_path = ok_path
        self.selected.clear()
        self.digits_cache.clear()
        data = {"account": self.account(), "positions": self.positions()}
        self.start_polling()
        return data

    def cmd_disconnect(self, _p):
        with self.trail_lock:
            self.trail.clear()
        self.stop_polling()
        if self.connected:
            with self.lock:
                mt5.shutdown()
        self.connected = False
        return {}

    def cmd_get_positions(self, _p):
        self.require_connected()
        return {"positions": self.positions(), "account": self.account()}

    def cmd_get_candles(self, p):
        """Last N one-minute candles for the live chart on the Dashboard.
        Read-only. Picks the gold symbol from open positions when none is given
        (brokers add suffixes such as XAUUSD.m), else falls back to XAUUSD."""
        self.require_connected()
        symbol = (p.get("symbol") or "").strip()
        if not symbol:
            with self.lock:
                ps = mt5.positions_get() or []
            for x in ps:
                if "XAU" in x.symbol.upper():
                    symbol = x.symbol
                    break
            symbol = symbol or "XAUUSD"
        count = max(2, min(int(p.get("count") or 60), 500))
        if symbol not in self.selected:
            with self.lock:
                mt5.symbol_select(symbol, True)
            self.selected.add(symbol)
        rates = None
        # The terminal link can hiccup ("IPC send failed", code -10001), most often
        # under Wine on a Mac. Retry briefly, and re-attach once, before giving up.
        for attempt in range(3):
            with self.lock:
                rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M1, 0, count)
            if rates is not None and len(rates) > 0:
                break
            err = self.last_error()
            if attempt == 1 and err and err[0] == -10001 and self.last_path is not None:
                with self.lock:
                    mt5.initialize(self.last_path) if self.last_path else mt5.initialize()
            time.sleep(0.25)
        with self.lock:
            tick = mt5.symbol_info_tick(symbol)
        if rates is None or len(rates) == 0:
            raise EngineError(f"no candles for {symbol}: {self.last_error()}")
        candles = []
        for r in rates:
            o, h, l, c = float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])
            if min(o, h, l, c) > 0 and h >= l:        # drop broken bars
                candles.append({"t": int(r["time"]), "o": o, "h": h, "l": l, "c": c})
        if not candles:
            raise EngineError(f"no usable candles for {symbol}")
        bid = float(tick.bid) if tick is not None and tick.bid > 0 else candles[-1]["c"]
        return {"symbol": symbol, "candles": candles, "bid": bid,
                "digits": self.digits(symbol)}

    def cmd_preview_tp(self, p):
        self.require_connected()
        return self.build_plan(p)

    def cmd_apply_tp(self, p):
        self.require_connected()
        if self.apply_running:
            raise EngineError("An apply is already running")
        self.apply_running = True
        self.cancel_event.clear()
        try:
            if not self.account()["trade_allowed"]:
                raise EngineError("Algo Trading is off in MT5. Click the 'Algo Trading' button in the MT5 toolbar.")
            plan = self.build_plan(p)
            delay = max(0.0, float(p.get("delay_ms", 150))) / 1000.0
            items = plan["items"]
            results = []
            for i, item in enumerate(items, 1):
                if self.cancel_event.is_set():
                    res = {**item, "status": "cancelled", "message": "Cancelled"}
                elif not item["ok"]:
                    res = {**item, "status": "skipped", "message": item["reason"]}
                elif item["unchanged"]:
                    res = {**item, "status": "ok", "message": "Already set"}
                else:
                    res = self.modify(item)
                    if i < len(items):
                        time.sleep(delay)
                results.append(res)
                emit({"event": "apply_progress", "data": {"done": i, "total": len(items), "result": res}})
            summary = {s: sum(1 for r in results if r["status"] == s)
                       for s in ("ok", "failed", "skipped", "cancelled")}
            summary["total"] = len(results)
            return {"results": results, "summary": summary}
        finally:
            self.apply_running = False

    def cmd_cancel_apply(self, _p):
        self.cancel_event.set()
        return {"was_running": self.apply_running}

    # --- lock profit -----------------------------------------------------
    def limits(self, symbol, max_age=10.0):
        cached = self.lim_cache.get(symbol)
        if cached and time.time() - cached[0] < max_age:
            return cached[1]
        info = self.symbol_info(symbol)
        if info is None:
            return None
        lvl = max(info.trade_stops_level, info.trade_freeze_level)
        lim = {
            "symbol": symbol,
            "digits": info.digits,
            "point": info.point,
            "stops_level": info.trade_stops_level,
            "freeze_level": info.trade_freeze_level,
            # +1 point of margin so we never sit exactly on the broker's limit
            "min_dist": round((lvl + 1) * info.point, info.digits) if lvl > 0 else 0.0,
            "filling_mode": int(getattr(info, "filling_mode", 0) or 0),
        }
        self.lim_cache[symbol] = (time.time(), lim)
        return lim

    def cmd_symbol_limits(self, p):
        self.require_connected()
        syms = p.get("symbols") or sorted({x["symbol"] for x in self.positions()})
        out = {}
        for s_ in syms:
            lim = self.limits(s_, max_age=0)
            if lim:
                out[s_] = lim
        return out

    # --- cockpit: market execution ---------------------------------------
    # The Trading Cockpit sends orders through this same engine, so one MT5
    # session serves both tools. Filling modes are resolved the way
    # close_market does it: the symbol's own allowed modes first, then the
    # rest, because brokers disagree about which one a market order needs.
    def filling_modes(self, lim):
        fm = lim["filling_mode"] if lim else 0
        fills = []
        if fm & 1:
            fills.append(mt5.ORDER_FILLING_FOK)
        if fm & 2:
            fills.append(mt5.ORDER_FILLING_IOC)
        fills.append(mt5.ORDER_FILLING_RETURN)
        for f in (mt5.ORDER_FILLING_FOK, mt5.ORDER_FILLING_IOC):
            if f not in fills:
                fills.append(f)
        return fills

    def _is_netting_mode(self, margin_mode):
        netting_modes = (
            getattr(mt5, "ACCOUNT_MARGIN_MODE_RETAIL_NETTING", 0),
            getattr(mt5, "ACCOUNT_MARGIN_MODE_EXCHANGE", 1),
        )
        return margin_mode is not None and margin_mode in netting_modes

    def _market_open_result(self, side, symbol, filled_vol, requested_vol, price, ticket,
                            retcode, digits, reconciled=False, fill_mode=None):
        partial = (retcode == 10010) or (filled_vol < requested_vol - 1e-9)
        price_str = f" at {price:.{digits}f}" if price and price > 0 else ""
        if partial:
            msg = f"{side.upper()} {filled_vol:g}/{requested_vol:g} {symbol} (partial){price_str}"
            if fill_mode == getattr(mt5, "ORDER_FILLING_RETURN", 2):
                msg += " — unfilled remainder may stay pending"
        else:
            msg = f"{side.upper()} {filled_vol:g} {symbol}{price_str}"
        if reconciled:
            msg += " (confirmed after timeout)"
        return {
            "side": side,
            "symbol": symbol,
            "volume": filled_vol,
            "requested_volume": requested_vol,
            "partial": partial,
            "reconciled": reconciled,
            "price": price,
            "ticket": int(ticket or 0),
            "retcode": int(retcode),
            "message": msg,
        }

    def _reconcile_market_open(self, symbol, side, volume, digits, margin_mode,
                               pre_positions, order_ticket, send_server_time):
        want_pos_type = mt5.POSITION_TYPE_BUY if side == "buy" else mt5.POSITION_TYPE_SELL
        is_netting = self._is_netting_mode(margin_mode)
        attempts = max(1, int(self.reconcile_attempts))
        for _ in range(attempts):
            if self.reconcile_delay > 0:
                time.sleep(self.reconcile_delay)
            # 1. Direct lookup by order ticket (hedging position id == opening order ticket)
            if order_ticket > 0:
                with self.lock:
                    by_ticket = mt5.positions_get(ticket=order_ticket)
                if by_ticket:
                    p = by_ticket[0]
                    filled_vol = float(p.volume)
                    if pre_positions is not None and int(p.ticket) in pre_positions:
                        old_type, old_vol = pre_positions[int(p.ticket)]
                        if old_type == p.type and filled_vol > old_vol + 1e-9:
                            filled_vol = round(filled_vol - old_vol, 8)
                    return self._market_open_result(
                        side, symbol, filled_vol, volume, float(p.price_open),
                        int(p.ticket), RET_DONE, digits, reconciled=True,
                    )
            # 2. Position snapshot diff (only when pre-send snapshot succeeded)
            if pre_positions is not None:
                with self.lock:
                    cur_list = mt5.positions_get(symbol=symbol)
                if cur_list is not None:
                    if is_netting:
                        cur_map = {int(x.ticket): x for x in cur_list}
                        for t, x in cur_map.items():
                            if t not in pre_positions and x.type == want_pos_type and 0 < float(x.volume) <= volume + 1e-9:
                                return self._market_open_result(
                                    side, symbol, float(x.volume), volume, float(x.price_open),
                                    t, RET_DONE, digits, reconciled=True,
                                )
                        for t, x in cur_map.items():
                            if t not in pre_positions:
                                continue
                            old_type, old_vol = pre_positions[t]
                            cur_vol = float(x.volume)
                            if old_type == want_pos_type and x.type == want_pos_type and cur_vol > old_vol + 1e-9:
                                delta = round(cur_vol - old_vol, 8)
                                if delta <= volume + 1e-9:
                                    return self._market_open_result(
                                        side, symbol, delta, volume, float(x.price_open),
                                        t, RET_DONE, digits, reconciled=True,
                                    )
                            elif old_type != want_pos_type and x.type == old_type and cur_vol < old_vol - 1e-9:
                                delta = round(old_vol - cur_vol, 8)
                                if delta <= volume + 1e-9:
                                    return self._market_open_result(
                                        side, symbol, delta, volume, float(getattr(x, "price_current", 0.0) or 0.0),
                                        t, RET_DONE, digits, reconciled=True,
                                    )
                        if len(pre_positions) == 1 and len(cur_map) == 0:
                            old_t, (old_type, old_vol) = next(iter(pre_positions.items()))
                            if old_type != want_pos_type and abs(old_vol - volume) < 1e-9:
                                return self._market_open_result(
                                    side, symbol, volume, volume, 0.0,
                                    old_t, RET_DONE, digits, reconciled=True,
                                )
                    else:
                        for x in cur_list:
                            t = int(x.ticket)
                            if t in pre_positions:
                                continue
                            if (x.type == want_pos_type
                                    and int(getattr(x, "magic", 0) or 0) == COCKPIT_MAGIC
                                    and 0 < float(x.volume) <= volume + 1e-9):
                                return self._market_open_result(
                                    side, symbol, float(x.volume), volume, float(x.price_open),
                                    t, RET_DONE, digits, reconciled=True,
                                )
            # 3. Deal history fallback (e.g. filled and immediately stopped out)
            deals_fn = getattr(mt5, "history_deals_get", None)
            if callable(deals_fn):
                deals = None
                try:
                    if order_ticket > 0:
                        with self.lock:
                            deals = deals_fn(position=order_ticket)
                    elif send_server_time > 0:
                        with self.lock:
                            deals = deals_fn(send_server_time - 10, send_server_time + 120)
                except Exception:
                    deals = None
                if deals:
                    want_deal_type = mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL
                    for d in deals:
                        if getattr(d, "symbol", None) != symbol:
                            continue
                        if int(getattr(d, "magic", 0) or 0) != COCKPIT_MAGIC:
                            continue
                        d_type = getattr(d, "type", None)
                        if d_type is not None and int(d_type) != want_deal_type:
                            continue
                        if send_server_time > 0 and int(getattr(d, "time", 0) or 0) < send_server_time - 2:
                            continue
                        d_vol = float(getattr(d, "volume", 0) or 0)
                        if 0 < d_vol <= volume + 1e-9:
                            d_ticket = int(getattr(d, "position_id", 0) or getattr(d, "order", 0) or order_ticket)
                            d_price = float(getattr(d, "price", 0) or 0)
                            return self._market_open_result(
                                side, symbol, d_vol, volume, d_price,
                                d_ticket, RET_DONE, digits, reconciled=True,
                            )
        return None

    def cmd_market_order(self, p):
        self.require_connected()
        side = str(p.get("side", "")).lower()
        if side not in ("buy", "sell"):
            raise EngineError("side must be buy or sell")
        symbol = (p.get("symbol") or "").strip().upper()
        if not symbol:
            raise EngineError("No symbol given")
        info = self.symbol_info(symbol)
        if info is None:
            raise EngineError(f"{symbol} is unknown to the terminal — add it to Market Watch")
        volume = float(p.get("volume") or 0)
        if volume <= 0:
            raise EngineError("Lot size must be more than zero")
        vmin = float(getattr(info, "volume_min", 0) or 0)
        vmax = float(getattr(info, "volume_max", 0) or 0)
        if vmin and volume < vmin:
            raise EngineError(f"Lot size below the broker's minimum of {vmin}")
        if vmax and volume > vmax:
            raise EngineError(f"Lot size above the broker's maximum of {vmax}")

        lim = self.limits(symbol)
        digits = lim["digits"] if lim else info.digits
        point = lim["point"] if lim else info.point
        is_buy = side == "buy"
        deviation = int(p.get("deviation") or 20)
        sl_pts = p.get("sl_points")
        tp_pts = p.get("tp_points")
        fills = self.filling_modes(lim)

        # Snapshot account mode and open positions BEFORE sending so timeout
        # reconciliation can tell whether the order filled without resending.
        with self.lock:
            acc = mt5.account_info()
            pre_ps = mt5.positions_get(symbol=symbol)
        margin_mode = getattr(acc, "margin_mode", None) if acc is not None else None
        pre_positions = (
            {int(x.ticket): (x.type, float(x.volume)) for x in pre_ps}
            if pre_ps is not None else None
        )

        fi, retries, max_retries, last = 0, 0, 3, "Order failed"
        while fi < len(fills):
            with self.lock:
                tick = mt5.symbol_info_tick(symbol)
            if tick is None:
                raise EngineError(f"No price for {symbol} — is it in Market Watch?")
            send_server_time = int(getattr(tick, "time", 0) or 0)
            price = tick.ask if is_buy else tick.bid
            req = {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": symbol,
                "volume": volume,
                "type": mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL,
                "price": price,
                "deviation": deviation,
                "magic": COCKPIT_MAGIC,
                "comment": "cockpit",
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": fills[fi],
            }
            if sl_pts:
                off = float(sl_pts) * point
                req["sl"] = round(price - off if is_buy else price + off, digits)
            if tp_pts:
                off = float(tp_pts) * point
                req["tp"] = round(price + off if is_buy else price - off, digits)
            with self.lock:
                r = mt5.order_send(req)
            if r is None or r.retcode in AMBIGUOUS:
                if r is None:
                    last = f"order_send failed: {self.last_error()}"
                    order_ticket = 0
                else:
                    last = f"{RET_TEXT.get(r.retcode, 'Error')} ({r.retcode})"
                    if getattr(r, "comment", ""):
                        last += f" - {r.comment}"
                    order_ticket = int(getattr(r, "order", 0) or 0)
                rec = self._reconcile_market_open(
                    symbol, side, volume, digits, margin_mode,
                    pre_positions, order_ticket, send_server_time,
                )
                if rec is not None:
                    return rec
                raise EngineError(
                    f"{last} — status unknown, order was NOT resent to prevent duplicates. "
                    "Check MT5 positions before retrying."
                )
            if r.retcode in (RET_DONE, 10010):
                filled = getattr(r, "price", 0) or price
                order_ticket = int(getattr(r, "order", 0) or 0)
                if r.retcode == 10010:
                    filled_vol = float(getattr(r, "volume", 0) or 0)
                    if filled_vol <= 0:
                        filled_vol = volume
                    return self._market_open_result(
                        side, symbol, filled_vol, volume, filled, order_ticket,
                        10010, digits, reconciled=False, fill_mode=fills[fi],
                    )
                return self._market_open_result(
                    side, symbol, volume, volume, filled, order_ticket,
                    RET_DONE, digits, reconciled=False, fill_mode=fills[fi],
                )
            last = f"{RET_TEXT.get(r.retcode, 'Error')} ({r.retcode})"
            if getattr(r, "comment", ""):
                last += f" - {r.comment}"
            if r.retcode == 10030:              # filling mode not supported -> next one
                fi += 1
                retries = 0
                continue
            if r.retcode in RETRYABLE:
                if retries < max_retries:
                    retries += 1
                    delay = self.retry_delay * 3 if r.retcode == 10024 else self.retry_delay
                    if delay > 0:
                        time.sleep(delay)
                    continue
                break
            break
        raise EngineError(last)

    def cmd_close_wins(self, p):
        """Close every position that is in profit — the whole account, or one
        symbol when one is given."""
        self.require_connected()
        symbol = (p.get("symbol") or "").strip().upper() or None
        floor = float(p.get("min_profit") or 0.0)
        with self.lock:
            ps = mt5.positions_get(symbol=symbol) if symbol else mt5.positions_get()
        if ps is None:
            raise EngineError(f"positions_get failed: {self.last_error()}")
        winners = [x for x in ps if (x.profit + x.swap) > floor]
        results = []
        for pos in winners:
            lim = self.limits(pos.symbol)
            res = self.close_market(pos, lim)
            results.append({"ticket": int(pos.ticket), "symbol": pos.symbol,
                            "volume": pos.volume, "profit": round(pos.profit + pos.swap, 2),
                            "ok": bool(res["ok"]), "partial": bool(res["partial"]),
                            "closed_volume": res["closed_volume"], "message": res["message"]})
        return {"checked": len(ps), "winners": len(winners), "results": results}

    def cmd_close_half_wins(self, p):
        """Take half off every winner and trail what is left standing.

        Half the volume of each position in profit is closed at market; the
        remainder keeps its ticket, so the stop can then be pulled up behind it
        exactly as the TP Manager's lock does. Positions in loss are not touched,
        and neither is one too small to halve — the broker's minimum lot makes
        half of a one-step position impossible, and closing it whole is not what
        was asked for."""
        self.require_connected()
        symbol = (p.get("symbol") or "").strip().upper() or None
        floor = float(p.get("min_profit") or 0.0)
        distance = float(p.get("distance_points", 2) or 2)
        step_points = max(0.0, float(p.get("trail_step_points", 5) or 0))
        too_close = p.get("too_close") or "minimum"
        do_trail = p.get("trail") is not False

        with self.lock:
            ps = mt5.positions_get(symbol=symbol) if symbol else mt5.positions_get()
        if ps is None:
            raise EngineError(f"positions_get failed: {self.last_error()}")
        winners = [x for x in ps if (x.profit + x.swap) > floor]

        results = []
        for pos in winners:
            lim = self.limits(pos.symbol)
            info = self.symbol_info(pos.symbol)
            vmin = float(getattr(info, "volume_min", 0.01) or 0.01)
            vstep = float(getattr(info, "volume_step", 0.01) or 0.01)
            row = {"ticket": int(pos.ticket), "symbol": pos.symbol,
                   "volume": pos.volume, "profit": round(pos.profit + pos.swap, 2)}
            # Rounded DOWN to a whole step, so the half closed can never exceed
            # the half kept and what remains is always a tradeable size.
            half = round(math.floor((pos.volume / 2.0) / vstep + 1e-9) * vstep, 8)
            if half < vmin - 1e-9 or round(pos.volume - half, 8) < vmin - 1e-9:
                row.update({"ok": False, "skipped": True,
                            "message": f"{pos.volume:g} lots cannot be halved (minimum {vmin:g})"})
                results.append(row)
                continue
            res = self.close_market(pos, lim, volume=half)
            closed_vol = float(res["closed_volume"] or 0.0)
            msg = res["message"]
            row.update({"ok": bool(res["ok"]), "closed": closed_vol,
                        "partial": bool(res["partial"]), "message": msg})
            if closed_vol > 1e-9 and do_trail:
                with self.lock:
                    left = mt5.positions_get(ticket=int(pos.ticket))
                rest = left[0] if left else None
                if rest is None:
                    row["message"] = msg + " - nothing left to trail"
                else:
                    lock_res = self.lock_one(rest, distance, too_close, lim)
                    row["lock"] = lock_res["status"]
                    if lock_res["status"] == "locked":
                        self.trail_add(rest, lock_res["dist"], round(step_points * lim["point"], lim["digits"]))
                        row["message"] = msg + f" - trailing {rest.volume:g}"
                    else:
                        row["message"] = msg + f" - {lock_res.get('message', lock_res['status'])}"
            results.append(row)
        return {"checked": len(ps), "winners": len(winners),
                "halved": sum(1 for r in results if r.get("ok")),
                "skipped": sum(1 for r in results if r.get("skipped")),
                "results": results, "trailing": self.trail_tickets()}

    def send_sl(self, pos, sl):
        req = {"action": mt5.TRADE_ACTION_SLTP, "position": int(pos.ticket),
               "symbol": pos.symbol, "sl": sl, "tp": pos.tp}   # keep the TP as it is
        with self.lock:
            r = mt5.order_send(req)
        if r is None:
            return None, f"order_send failed: {self.last_error()}"
        text = f"{RET_TEXT.get(r.retcode, 'Error')} ({r.retcode})"
        if getattr(r, "comment", ""):
            text += f" - {r.comment}"
        return r.retcode, text

    def _reconcile_close(self, ticket, pre_vol, want, is_partial_req, last, last_code):
        attempts = max(1, int(self.reconcile_attempts))
        last_seen_vol = None
        for _ in range(attempts):
            if self.reconcile_delay > 0:
                time.sleep(self.reconcile_delay)
            with self.lock:
                cur = mt5.positions_get(ticket=ticket)
            if cur is None:
                continue
            if len(cur) == 0:
                return {
                    "ok": True,
                    "partial": False,
                    "reconciled": True,
                    "closed_volume": pre_vol,
                    "remaining_volume": 0.0,
                    "message": "Position no longer open (closed here or elsewhere after timeout)",
                    "retcode": last_code,
                }
            rest_vol = float(cur[0].volume)
            last_seen_vol = rest_vol
            if rest_vol < pre_vol - 1e-9:
                actually_closed = round(pre_vol - rest_vol, 8)
                if is_partial_req:
                    is_part = actually_closed < want - 1e-9
                    msg = (f"Partially closed {actually_closed:g}/{want:g} (confirmed after timeout)"
                           if is_part else f"Closed {actually_closed:g} (confirmed after timeout)")
                    return {
                        "ok": True,
                        "partial": is_part,
                        "reconciled": True,
                        "closed_volume": actually_closed,
                        "remaining_volume": rest_vol,
                        "message": msg,
                        "retcode": last_code,
                    }
                return {
                    "ok": False,
                    "partial": True,
                    "reconciled": True,
                    "closed_volume": actually_closed,
                    "remaining_volume": rest_vol,
                    "message": f"Partially closed {actually_closed:g}/{pre_vol:g} after timeout — {rest_vol:g} lots still open",
                    "retcode": last_code,
                }
        return {
            "ok": False,
            "partial": False,
            "reconciled": False,
            "closed_volume": 0.0,
            "remaining_volume": last_seen_vol,
            "message": f"{last} — status unknown, not resent; check MT5 position",
            "retcode": last_code,
        }

    def close_market(self, pos, lim, volume=None):
        """Close a position at market, all of it or just the volume given. Tries
        the symbol's allowed filling modes, never resending on ambiguous timeouts."""
        is_buy = pos.type == mt5.POSITION_TYPE_BUY
        fills = self.filling_modes(lim)
        pre_vol = float(pos.volume)
        is_partial_req = volume is not None
        want = float(volume if volume else pos.volume)
        digits = lim["digits"] if lim else 2

        fi, retries, max_retries, last, last_code = 0, 0, 3, "Close failed", None
        while fi < len(fills):
            with self.lock:
                tick = mt5.symbol_info_tick(pos.symbol)
            if tick is None:
                return {"ok": False, "partial": False, "reconciled": False,
                        "closed_volume": 0.0, "remaining_volume": pre_vol,
                        "message": f"No price for {pos.symbol}", "retcode": None}
            req = {
                "action": mt5.TRADE_ACTION_DEAL,
                "position": int(pos.ticket),
                "symbol": pos.symbol,
                "volume": want,
                "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY,
                "price": tick.bid if is_buy else tick.ask,
                "deviation": self.deviation,
                "magic": pos.magic,
                "comment": "TPM lock close",
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": fills[fi],
            }
            with self.lock:
                r = mt5.order_send(req)
            if r is None or r.retcode in AMBIGUOUS:
                if r is None:
                    last = f"order_send failed: {self.last_error()}"
                    last_code = None
                else:
                    last_code = int(r.retcode)
                    last = f"{RET_TEXT.get(r.retcode, 'Error')} ({r.retcode})"
                    if getattr(r, "comment", ""):
                        last += f" - {r.comment}"
                return self._reconcile_close(
                    int(pos.ticket), pre_vol, want, is_partial_req, last, last_code,
                )
            if r.retcode == RET_DONE:
                price = getattr(r, "price", 0) or req["price"]
                rem = round(max(0.0, pre_vol - want), 8)
                return {"ok": True, "partial": False, "reconciled": False,
                        "closed_volume": want, "remaining_volume": rem,
                        "message": f"Closed at {price:.{digits}f}", "retcode": RET_DONE}
            if r.retcode == 10010:
                price = getattr(r, "price", 0) or req["price"]
                r_vol = float(getattr(r, "volume", 0) or 0)
                with self.lock:
                    cur = mt5.positions_get(ticket=int(pos.ticket))
                if cur is not None:
                    if len(cur) == 0:
                        rem = 0.0
                        closed_vol = r_vol if r_vol > 0 else pre_vol
                    else:
                        rem = float(cur[0].volume)
                        delta = round(max(0.0, pre_vol - rem), 8)
                        closed_vol = r_vol if r_vol > 0 else delta
                else:
                    closed_vol = r_vol if r_vol > 0 else 0.0
                    rem = round(max(0.0, pre_vol - closed_vol), 8) if closed_vol > 0 else None
                note = " (remainder may stay pending)" if fills[fi] == getattr(mt5, "ORDER_FILLING_RETURN", 2) else ""
                if is_partial_req:
                    ok = closed_vol > 1e-9
                    is_part = closed_vol < want - 1e-9
                    msg = (f"Partially closed {closed_vol:g}/{want:g} at {price:.{digits}f}{note}"
                           if is_part else f"Closed {closed_vol:g} at {price:.{digits}f}")
                    return {"ok": ok, "partial": is_part, "reconciled": False,
                            "closed_volume": closed_vol, "remaining_volume": rem,
                            "message": msg, "retcode": 10010}
                if rem is not None and rem <= 1e-9:
                    return {"ok": True, "partial": False, "reconciled": False,
                            "closed_volume": closed_vol, "remaining_volume": 0.0,
                            "message": f"Closed at {price:.{digits}f}", "retcode": 10010}
                rem_txt = f"{rem:g}" if rem is not None else "unknown"
                return {"ok": False, "partial": True, "reconciled": False,
                        "closed_volume": closed_vol, "remaining_volume": rem,
                        "message": f"Partially closed {closed_vol:g}/{pre_vol:g} at {price:.{digits}f} — {rem_txt} lots still open{note}",
                        "retcode": 10010}
            last_code = int(r.retcode)
            last = f"{RET_TEXT.get(r.retcode, 'Error')} ({r.retcode})"
            if getattr(r, "comment", ""):
                last += f" - {r.comment}"
            if r.retcode == 10030:              # filling mode not supported -> next one
                fi += 1
                retries = 0
                continue
            if r.retcode in RETRYABLE:
                if retries < max_retries:
                    retries += 1
                    delay = self.retry_delay * 3 if r.retcode == 10024 else self.retry_delay
                    if delay > 0:
                        time.sleep(delay)
                    continue
                break
            break
        return {"ok": False, "partial": False, "reconciled": False,
                "closed_volume": 0.0, "remaining_volume": pre_vol,
                "message": last, "retcode": last_code}

    def lock_one(self, pos, distance_points, too_close, lim):
        is_buy = pos.type == mt5.POSITION_TYPE_BUY
        base = {"ticket": int(pos.ticket), "symbol": pos.symbol, "type": "buy" if is_buy else "sell",
                "volume": pos.volume}
        if lim is None:
            return {**base, "status": "failed", "message": f"No symbol data for {pos.symbol}"}
        digits, point = lim["digits"], lim["point"]
        dist = round(distance_points * point, digits)
        if lim["min_dist"] > dist + point / 2:
            if too_close == "close":
                res = self.close_market(pos, lim)
                return {**base, "status": "closed" if res["ok"] else "failed", "message": res["message"]}
            dist = lim["min_dist"]

        for attempt in (1, 2):
            with self.lock:
                tick = mt5.symbol_info_tick(pos.symbol)
            if tick is None:
                return {**base, "status": "failed", "message": f"No price for {pos.symbol}"}
            sl = round(tick.bid - dist if is_buy else tick.ask + dist, digits)
            code, text = self.send_sl(pos, sl)
            if code in (RET_DONE, RET_NO_CHANGES):
                return {**base, "status": "locked", "message": f"SL {sl:.{digits}f}", "sl": sl, "dist": dist}
            if code in (10016, 10029):
                # price already moved past the SL level (or too close to it): close now
                res = self.close_market(pos, lim)
                ok = res["ok"]
                return {**base, "status": "closed" if ok else "failed",
                        "message": ("Price passed SL. " if ok else f"{text}. Close: ") + res["message"]}
            if attempt == 1 and (code is None or code in RETRYABLE_SLTP):
                delay = self.retry_delay * 3 if code == 10024 else self.retry_delay
                if delay > 0:
                    time.sleep(delay)
                continue
            return {**base, "status": "failed", "message": text}
        return {**base, "status": "failed", "message": "Could not set SL"}

    def cmd_lock_profit(self, p):
        self.require_connected()
        if self.lock_running:
            raise EngineError("Lock is already running")
        self.lock_running = True
        self.cancel_event.set()                  # an emergency lock stops a running TP apply
        try:
            distance = float(p.get("distance_points", 2))      # in points: 2 points = 0.02 on gold
            if distance <= 0:
                raise EngineError("Lock distance must be greater than 0")
            too_close = p.get("too_close") or "minimum"
            exempt = {int(t) for t in (p.get("exempt") or [])}
            trail = bool(p.get("trail"))
            step_points = max(0.0, float(p.get("trail_step_points", 5)))

            with self.lock:
                ps = mt5.positions_get()
            if ps is None:
                raise EngineError(f"positions_get failed: {self.last_error()}")
            targets = sorted((x for x in ps if x.profit > 0 and int(x.ticket) not in exempt),
                             key=lambda x: -x.volume)          # biggest lot first
            results = []
            lims = {}
            for i, x in enumerate(targets, 1):
                if x.symbol not in lims:
                    lims[x.symbol] = self.limits(x.symbol)
                res = self.lock_one(x, distance, too_close, lims[x.symbol])
                results.append(res)
                emit({"event": "lock_progress", "data": {"done": i, "total": len(targets), "result": res}})
                if trail and res["status"] == "locked":
                    lim = lims[x.symbol]
                    self.trail_add(x, res["dist"], round(step_points * lim["point"], lim["digits"]))
            summary = {k: sum(1 for r in results if r["status"] == k) for k in ("locked", "closed", "failed")}
            summary["total"] = len(results)
            summary["skipped_loss"] = sum(1 for x in ps if x.profit <= 0 and int(x.ticket) not in exempt)
            return {"results": results, "summary": summary, "trailing": self.trail_tickets()}
        finally:
            self.lock_running = False

    # --- trailing --------------------------------------------------------
    def trail_tickets(self):
        with self.trail_lock:
            return sorted(self.trail)

    def emit_trail(self):
        emit({"event": "trail_update", "data": {"tickets": self.trail_tickets()}})

    def trail_add(self, pos, dist, step):
        with self.trail_lock:
            self.trail[int(pos.ticket)] = {"symbol": pos.symbol, "buy": pos.type == mt5.POSITION_TYPE_BUY,
                                           "dist": dist, "step": step}
            running = self.trail_thread is not None and self.trail_thread.is_alive()
            if not running:
                self.trail_thread = threading.Thread(target=self._trail_loop, daemon=True)
                self.trail_thread.start()
        self.emit_trail()

    def cmd_trail_stop(self, _p):
        with self.trail_lock:
            n = len(self.trail)
            self.trail.clear()
        self.emit_trail()
        return {"stopped": n}

    def _trail_loop(self):
        while True:
            time.sleep(self.trail_interval)
            with self.trail_lock:
                if not self.trail or not self.connected:
                    self.trail_thread = None
                    return
                items = dict(self.trail)
            try:
                with self.lock:
                    ps = mt5.positions_get()
                if ps is None:
                    continue
                alive = {int(x.ticket): x for x in ps}
                gone = [t for t in items if t not in alive]
                if gone:
                    with self.trail_lock:
                        for t in gone:
                            self.trail.pop(t, None)
                    self.emit_trail()
                ticks = {}
                order = sorted((t for t in items if t in alive), key=lambda t: -alive[t].volume)
                for t in order:
                    x, cfg = alive[t], items[t]
                    lim = self.limits(x.symbol)
                    if lim is None:
                        continue
                    if x.symbol not in ticks:
                        with self.lock:
                            ticks[x.symbol] = mt5.symbol_info_tick(x.symbol)
                    tick = ticks[x.symbol]
                    if tick is None:
                        continue
                    d, pt = lim["digits"], lim["point"]
                    dist = max(cfg["dist"], lim["min_dist"])
                    step = max(cfg["step"], pt)
                    if cfg["buy"]:
                        target = round(tick.bid - dist, d)
                        better = x.sl == 0 or target - x.sl >= step - pt / 2
                    else:
                        target = round(tick.ask + dist, d)
                        better = x.sl == 0 or x.sl - target >= step - pt / 2
                    if better:
                        code, text = self.send_sl(x, target)
                        if code not in (RET_DONE, RET_NO_CHANGES, 10016, 10029, None):
                            log(f"trail #{t}: {text}")
            except Exception as e:
                log(f"trail error: {e}")

    def shutdown(self):
        try:
            self.cmd_disconnect({})
        except Exception:
            pass


def run_request(engine, rid, fn, params):
    try:
        emit({"id": rid, "ok": True, "data": fn(params)})
    except EngineError as e:
        emit({"id": rid, "ok": False, "error": str(e)})
    except Exception as e:
        log(traceback.format_exc())
        emit({"id": rid, "ok": False, "error": f"Internal error: {e}"})


def main():
    engine = Engine()
    handlers = {
        "ping": engine.cmd_ping,
        "connect": engine.cmd_connect,
        "disconnect": engine.cmd_disconnect,
        "get_positions": engine.cmd_get_positions,
        "get_candles": engine.cmd_get_candles,
        "preview_tp": engine.cmd_preview_tp,
        "apply_tp": engine.cmd_apply_tp,
        "lock_profit": engine.cmd_lock_profit,
        "symbol_limits": engine.cmd_symbol_limits,
        "trail_stop": engine.cmd_trail_stop,
        "market_order": engine.cmd_market_order,
        "close_wins": engine.cmd_close_wins,
        "close_half_wins": engine.cmd_close_half_wins,
        "cancel_apply": engine.cmd_cancel_apply,
    }
    emit({"event": "ready", "data": engine.cmd_ping({})})

    while True:
        raw = sys.stdin.readline()
        if not raw:          # Electron closed the pipe
            break
        raw = raw.strip()
        if not raw:
            continue
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            log(f"bad JSON: {raw[:200]}")
            continue
        rid, cmd, params = msg.get("id"), msg.get("cmd"), msg.get("params") or {}
        if cmd == "shutdown":
            break
        fn = handlers.get(cmd)
        if fn is None:
            emit({"id": rid, "ok": False, "error": f"Unknown command: {cmd}"})
        elif cmd in ("apply_tp", "lock_profit"):
            # run in background so 'cancel_apply' can still be received
            threading.Thread(target=run_request, args=(engine, rid, fn, params), daemon=True).start()
        else:
            run_request(engine, rid, fn, params)

    engine.shutdown()


if __name__ == "__main__":
    main()
