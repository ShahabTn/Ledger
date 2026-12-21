"""
Simulated MetaTrader5 module, used with --mock.
Lets you test the app without a running terminal or a real account.
Implements only the functions the engine uses.
"""
import random
import threading
import time
from types import SimpleNamespace

POSITION_TYPE_BUY = 0
POSITION_TYPE_SELL = 1
TRADE_ACTION_SLTP = 6
TRADE_ACTION_DEAL = 1
TIMEFRAME_M1 = 1
ORDER_TYPE_BUY = 0
ORDER_TYPE_SELL = 1
ORDER_FILLING_FOK = 0
ORDER_FILLING_IOC = 1
ORDER_FILLING_RETURN = 2
ORDER_TIME_GTC = 0
ACCOUNT_MARGIN_MODE_RETAIL_NETTING = 0
ACCOUNT_MARGIN_MODE_EXCHANGE = 1
ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2

_lock = threading.RLock()
_rnd = random.Random()

_SYMBOLS = {
    "EURUSD": dict(digits=5, point=0.00001, stops=10, freeze=0, price=1.08500, step=8, spread=12, contract=100000),
    "GBPUSD": dict(digits=5, point=0.00001, stops=10, freeze=0, price=1.26800, step=10, spread=15, contract=100000),
    "USDJPY": dict(digits=3, point=0.001, stops=10, freeze=0, price=151.200, step=8, spread=12, contract=100000),
    "XAUUSD": dict(digits=2, point=0.01, stops=5, freeze=0, price=4100.00, step=40, spread=25, contract=100,
                   filling=2),
}

_prices = {}
_positions = []
_last_move = 0.0
_initialized = False
_error = (1, "Success")


def _setup():
    global _initialized
    seed = random.Random(42)
    _prices.clear()
    _positions.clear()
    for s, d in _SYMBOLS.items():
        _prices[s] = d["price"]
    ticket = 50000001
    plan = [("EURUSD", 0, 8), ("EURUSD", 1, 3), ("XAUUSD", 0, 5), ("GBPUSD", 1, 4), ("USDJPY", 0, 2)]
    for sym, typ, n in plan:
        d = _SYMBOLS[sym]
        for _ in range(n):
            open_price = round(d["price"] + seed.uniform(-400, 400) * d["point"], d["digits"])
            sl = 0.0
            if seed.random() < 0.3:
                off = 1500 * d["point"]
                sl = round(open_price - off if typ == 0 else open_price + off, d["digits"])
            _positions.append(dict(ticket=ticket, symbol=sym, type=typ,
                                   volume=seed.choice([0.01, 0.02, 0.03, 0.05]),
                                   price_open=open_price, sl=sl, tp=0.0, magic=0,
                                   comment="", time=int(time.time()) - seed.randint(600, 86400)))
            ticket += 1
    _initialized = True


def _bid_ask(sym):
    d = _SYMBOLS[sym]
    bid = _prices[sym]
    return bid, round(bid + d["spread"] * d["point"], d["digits"])


def _move():
    """Random-walk prices and close positions whose TP/SL was hit."""
    global _last_move
    now = time.time()
    if now - _last_move < 0.5:
        return
    _last_move = now
    for s, d in _SYMBOLS.items():
        _prices[s] = round(_prices[s] + _rnd.uniform(-d["step"], d["step"]) * d["point"], d["digits"])
    for p in list(_positions):
        bid, ask = _bid_ask(p["symbol"])
        if p["type"] == 0:
            hit = (p["tp"] and bid >= p["tp"]) or (p["sl"] and bid <= p["sl"])
        else:
            hit = (p["tp"] and ask <= p["tp"]) or (p["sl"] and ask >= p["sl"])
        if hit:
            _positions.remove(p)


def _profit(p):
    d = _SYMBOLS[p["symbol"]]
    bid, ask = _bid_ask(p["symbol"])
    cur = bid if p["type"] == 0 else ask
    diff = (cur - p["price_open"]) if p["type"] == 0 else (p["price_open"] - cur)
    profit = diff * p["volume"] * d["contract"]
    if p["symbol"].startswith("USD"):
        profit /= cur
    return cur, round(profit, 2)


# --- public API (subset of MetaTrader5) -----------------------------------
def initialize(*_args, **_kwargs):
    with _lock:
        if not _initialized:
            _setup()
    return True


def shutdown():
    return True


def last_error():
    return _error


def account_info():
    with _lock:
        _move()
        profit = round(sum(_profit(p)[1] for p in _positions), 2)
    return SimpleNamespace(login=12345678, server="MockBroker-Demo", name="Demo Trader",
                           company="Mock Broker Ltd", currency="USD", balance=10000.0,
                           equity=round(10000.0 + profit, 2), profit=profit,
                           margin_mode=ACCOUNT_MARGIN_MODE_RETAIL_HEDGING, trade_expert=True)


def terminal_info():
    return SimpleNamespace(trade_allowed=True, connected=True, name="Mock MetaTrader 5")


def symbol_select(symbol, _enable=True):
    return symbol in _SYMBOLS


def symbol_info(symbol):
    d = _SYMBOLS.get(symbol)
    if d is None:
        return None
    return SimpleNamespace(name=symbol, digits=d["digits"], point=d["point"],
                           volume_min=d.get("vmin", 0.01), volume_step=d.get("vstep", 0.01),
                           volume_max=d.get("vmax", 100.0),
                           trade_stops_level=d["stops"], trade_freeze_level=d["freeze"], visible=True,
                           filling_mode=d.get("filling", 1),
                           trade_tick_size=d["point"],
                           trade_tick_value=d.get("tick_value", 1.0),
                           trade_contract_size=d.get("contract", 100000.0))


def order_calc_profit(order_type, symbol, volume, price_open, price_close):
    d = _SYMBOLS.get(symbol)
    if d is None:
        return None
    diff = price_close - price_open
    if order_type != ORDER_TYPE_BUY:
        diff = -diff
    return round(diff / d["point"] * d.get("tick_value", 1.0) * volume, 2)


def symbol_info_tick(symbol):
    if symbol not in _SYMBOLS:
        return None
    with _lock:
        _move()
        bid, ask = _bid_ask(symbol)
    return SimpleNamespace(bid=bid, ask=ask, time=int(time.time()))


def copy_rates_from_pos(symbol, _timeframe, _start, count):
    """Fake one-minute candles ending at the current price (seeded per minute)."""
    if symbol not in _SYMBOLS:
        return None
    d = _SYMBOLS[symbol]
    with _lock:
        _move()
        cur = _prices[symbol]
    minute = int(time.time()) // 60
    out = []
    price = cur
    for i in range(count):
        m = minute - i
        r = random.Random(m)
        step = d["step"] * d["point"] * 3
        c = price
        o = c - r.uniform(-step, step)
        h = max(o, c) + r.uniform(0, step / 2)
        l = min(o, c) - r.uniform(0, step / 2)
        out.append({"time": m * 60, "open": o, "high": h, "low": l, "close": c})
        price = o
    out.reverse()
    return out


def positions_get(symbol=None, group=None, ticket=None):
    with _lock:
        _move()
        out = []
        for p in _positions:
            if symbol and p["symbol"] != symbol:
                continue
            if ticket and p["ticket"] != ticket:
                continue
            cur, profit = _profit(p)
            out.append(SimpleNamespace(**p, price_current=cur, profit=profit, swap=0.0))
        return tuple(out)


def order_send(request):
    def res(code, comment, price=0.0):
        return SimpleNamespace(retcode=code, comment=comment, order=0, deal=0, price=price)

    time.sleep(0.03)  # simulate network latency
    with _lock:
        # A DEAL without a position opens one — this is how the cockpit's
        # market orders arrive.
        if request.get("action") == TRADE_ACTION_DEAL and not request.get("position"):
            sym = request.get("symbol")
            d = _SYMBOLS.get(sym)
            if d is None:
                return res(10013, "Unknown symbol")
            allowed = d.get("filling", 1)
            ft = request.get("type_filling")
            if (ft == ORDER_FILLING_FOK and not allowed & 1) or (ft == ORDER_FILLING_IOC and not allowed & 2):
                return res(10030, "Unsupported filling mode")
            bid, ask = _bid_ask(sym)
            is_buy = request.get("type") == ORDER_TYPE_BUY
            price = ask if is_buy else bid
            ticket = max([p["ticket"] for p in _positions] + [50000000]) + 1
            _positions.append(dict(ticket=ticket, symbol=sym, type=0 if is_buy else 1,
                                   volume=float(request.get("volume", 0.01)),
                                   price_open=price, sl=float(request.get("sl", 0.0) or 0.0),
                                   tp=float(request.get("tp", 0.0) or 0.0),
                                   magic=int(request.get("magic", 0) or 0),
                                   comment=request.get("comment", ""), time=int(time.time())))
            out = res(10009, "Request executed", price)
            out.order = ticket
            out.deal = ticket
            return out
        if request.get("action") == TRADE_ACTION_DEAL:
            pos = next((p for p in _positions if p["ticket"] == request.get("position")), None)
            if pos is None:
                return res(10036, "Position closed")
            d = _SYMBOLS[pos["symbol"]]
            allowed = d.get("filling", 1)
            ft = request.get("type_filling")
            if (ft == ORDER_FILLING_FOK and not allowed & 1) or (ft == ORDER_FILLING_IOC and not allowed & 2):
                return res(10030, "Unsupported filling mode")
            bid, ask = _bid_ask(pos["symbol"])
            price = bid if pos["type"] == 0 else ask
            want = float(request.get("volume", 0) or 0)
            # A partial close leaves the position open with less volume, keeping
            # its ticket — which is what makes trailing the remainder possible.
            if 0 < want < pos["volume"] - 1e-9:
                pos["volume"] = round(pos["volume"] - want, 2)
                return res(10009, "Request executed", price)
            _positions.remove(pos)
            return res(10009, "Request executed", price)
        if request.get("action") != TRADE_ACTION_SLTP:
            return res(10013, "Invalid request")
        pos = next((p for p in _positions if p["ticket"] == request.get("position")), None)
        if pos is None:
            return res(10036, "Position closed")
        if _rnd.random() < 0.05:
            return res(10004, "Requote")
        d = _SYMBOLS[pos["symbol"]]
        bid, ask = _bid_ask(pos["symbol"])
        tp = float(request.get("tp", 0.0))
        sl = float(request.get("sl", 0.0))
        min_dist = d["stops"] * d["point"]
        if sl:
            if pos["type"] == 0 and sl >= bid - min_dist:
                return res(10016, "Invalid stops")
            if pos["type"] == 1 and sl <= ask + min_dist:
                return res(10016, "Invalid stops")
        if tp:
            if pos["type"] == 0 and tp <= bid + min_dist:
                return res(10016, "Invalid stops")
            if pos["type"] == 1 and tp >= ask - min_dist:
                return res(10016, "Invalid stops")
        if tp == pos["tp"] and sl == pos["sl"]:
            return res(10025, "No changes")
        pos["tp"], pos["sl"] = tp, sl
        return res(10009, "Request executed")
