"""Regression tests for P0 Live Trading Safety (C1 & C2 Option A) in tp/python/engine.py.

Runs completely offline with a deterministic FakeMT5 stub — never connects to a live
MetaTrader 5 terminal and requires zero third-party packages.

Run with:
    python3 -m unittest discover -s test -p 'test_*.py' -v
"""
import os
import sys
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tp", "python"))

import engine  # noqa: E402


def make_pos(ticket=1001, symbol="XAUUSD", ptype=0, volume=0.10, price_open=4100.00,
             price_current=4105.00, sl=0.0, tp=0.0, profit=50.0, swap=0.0,
             magic=0, comment="", ts=1700000000):
    return SimpleNamespace(
        ticket=ticket, symbol=symbol, type=ptype, volume=volume,
        price_open=price_open, price_current=price_current,
        sl=sl, tp=tp, profit=profit, swap=swap,
        magic=magic, comment=comment, time=ts,
    )


def make_res(retcode, price=0.0, order=0, deal=0, volume=0.0, comment=""):
    return SimpleNamespace(
        retcode=retcode, price=price, order=order, deal=deal,
        volume=volume, comment=comment,
    )


class FakeMT5:
    POSITION_TYPE_BUY = 0
    POSITION_TYPE_SELL = 1
    TRADE_ACTION_SLTP = 6
    TRADE_ACTION_DEAL = 1
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1
    ORDER_FILLING_FOK = 0
    ORDER_FILLING_IOC = 1
    ORDER_FILLING_RETURN = 2
    ORDER_TIME_GTC = 0
    ACCOUNT_MARGIN_MODE_RETAIL_NETTING = 0
    ACCOUNT_MARGIN_MODE_EXCHANGE = 1
    ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2

    def __init__(self, *, freeze_level=0, stops_level=5, filling_mode=3,
                 margin_mode=None, bid=4105.00, ask=4105.25, tick_time=1700000100):
        self.margin_mode = (
            self.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING if margin_mode is None else margin_mode
        )
        self.freeze_level = freeze_level
        self.stops_level = stops_level
        self.filling_mode = filling_mode
        self.bid = bid
        self.ask = ask
        self.tick_time = tick_time
        self.positions = []
        self.deals = []
        self.sent_requests = []
        self.order_send_script = []
        self.positions_get_hook = None
        self.positions_get_calls = 0
        self.last_err = (-1, "Fake error")

    def last_error(self):
        return self.last_err

    def account_info(self):
        return SimpleNamespace(
            login=99999, server="FakeBroker", name="Test", company="Fake",
            currency="USD", balance=10000.0, equity=10050.0, profit=50.0,
            margin_mode=self.margin_mode, trade_expert=True,
        )

    def terminal_info(self):
        return SimpleNamespace(trade_allowed=True, connected=True, name="Fake MT5")

    def symbol_select(self, _symbol, _enable=True):
        return True

    def symbol_info(self, symbol):
        return SimpleNamespace(
            name=symbol, digits=2, point=0.01,
            volume_min=0.01, volume_step=0.01, volume_max=100.0,
            trade_stops_level=self.stops_level,
            trade_freeze_level=self.freeze_level,
            visible=True,
            filling_mode=self.filling_mode,
            trade_tick_size=0.01,
            trade_tick_value=1.0,
            trade_contract_size=100.0,
        )

    def order_calc_profit(self, order_type, _symbol, volume, price_open, price_close):
        diff = price_close - price_open
        if order_type != self.ORDER_TYPE_BUY:
            diff = -diff
        return round(diff / 0.01 * 1.0 * volume, 2)

    def symbol_info_tick(self, _symbol):
        return SimpleNamespace(bid=self.bid, ask=self.ask, time=self.tick_time)

    def positions_get(self, symbol=None, ticket=None):
        self.positions_get_calls += 1
        if self.positions_get_hook is not None:
            hook_res = self.positions_get_hook(self.positions_get_calls, symbol=symbol, ticket=ticket)
            if hook_res is not False:
                return hook_res
        out = []
        for p in self.positions:
            if symbol is not None and p.symbol != symbol:
                continue
            if ticket is not None and int(p.ticket) != int(ticket):
                continue
            out.append(p)
        return tuple(out)

    def history_deals_get(self, *args, **kwargs):
        pos = kwargs.get("position")
        if pos is not None:
            return tuple(d for d in self.deals if int(getattr(d, "position_id", 0)) == int(pos))
        if len(args) == 2:
            t0, t1 = args
            return tuple(d for d in self.deals if t0 <= int(getattr(d, "time", 0)) <= t1)
        return tuple(self.deals)

    def order_send(self, req):
        self.sent_requests.append(dict(req))
        if self.order_send_script:
            step = self.order_send_script.pop(0)
            if callable(step):
                return step(req)
            return step
        return make_res(engine.RET_DONE, price=req.get("price", 0.0), order=2001, volume=req.get("volume", 0.0))


class EngineSafetyTestBase(unittest.TestCase):
    def setUp(self):
        self.orig_mt5 = engine.mt5
        self.orig_emit = engine.emit
        self.events = []
        engine.emit = lambda obj: self.events.append(obj)

    def tearDown(self):
        engine.mt5 = self.orig_mt5
        engine.emit = self.orig_emit

    def make_engine(self, fake):
        engine.mt5 = fake
        eng = engine.Engine()
        eng.connected = True
        eng.retry_delay = 0.0
        eng.reconcile_delay = 0.0
        eng.reconcile_attempts = 3
        return eng


class TestC1PlanOneFreezeLevel(EngineSafetyTestBase):
    def test_01_freeze_level_sl_change_is_not_shadowed_and_applies(self):
        fake = FakeMT5(freeze_level=10, stops_level=5, bid=4105.00, ask=4105.25)
        fake.positions = [make_pos(ticket=101, ptype=0, volume=0.10, price_open=4100.00, sl=4095.00, tp=0.0)]
        eng = self.make_engine(fake)

        item = eng.plan_one(101, "price", 4102.00, target="sl")
        self.assertTrue(item["ok"], item)
        self.assertFalse(item["unchanged"])
        self.assertEqual(item["new_sl"], 4102.00)
        # +2.00 move on 0.10 lot = +20.00
        self.assertEqual(item["est_money"], 20.0)

        out = eng.cmd_apply_tp({"tickets": [101], "mode": "price", "value": 4102.00, "target": "sl", "delay_ms": 0})
        self.assertEqual(len(fake.sent_requests), 1)
        self.assertEqual(fake.sent_requests[0]["sl"], 4102.00)
        self.assertEqual(out["summary"]["ok"], 1)

    def test_02_freeze_level_tp_on_bare_position_not_skipped(self):
        fake = FakeMT5(freeze_level=10, stops_level=5, bid=4105.00, ask=4105.25)
        fake.positions = [make_pos(ticket=102, ptype=0, volume=0.10, price_open=4100.00, sl=0.0, tp=0.0)]
        eng = self.make_engine(fake)

        item = eng.plan_one(102, "price", 4120.00, target="tp")
        self.assertTrue(item["ok"], item)
        self.assertFalse(item["unchanged"])
        self.assertEqual(item["new_tp"], 4120.00)
        self.assertEqual(item["est_money"], 200.0)

    def test_03_freeze_level_tp_with_existing_sl_estimates_new_tp_and_detects_unchanged(self):
        fake = FakeMT5(freeze_level=10, stops_level=5, bid=4105.00, ask=4105.25)
        fake.positions = [make_pos(ticket=103, ptype=0, volume=0.10, price_open=4100.00, sl=4090.00, tp=4115.00)]
        eng = self.make_engine(fake)

        same = eng.plan_one(103, "price", 4115.00, target="tp")
        self.assertTrue(same["ok"])
        self.assertTrue(same["unchanged"])
        self.assertEqual(same["est_money"], 150.0)

        moved = eng.plan_one(103, "price", 4125.00, target="tp")
        self.assertTrue(moved["ok"])
        self.assertFalse(moved["unchanged"])
        # Must reflect +250.00 at TP 4125.00, NOT -100.00 at SL 4090.00
        self.assertEqual(moved["est_money"], 250.0)

    def test_04_freeze_level_still_blocks_truly_frozen_position(self):
        fake = FakeMT5(freeze_level=10, stops_level=5, bid=4105.00, ask=4105.25)
        # SL at 4104.95 is 0.05 away from bid 4105.00 <= freeze 0.10
        fake.positions = [make_pos(ticket=104, ptype=0, volume=0.10, price_open=4100.00, sl=4104.95, tp=0.0)]
        eng = self.make_engine(fake)

        item = eng.plan_one(104, "price", 4102.00, target="sl")
        self.assertFalse(item["ok"])
        self.assertIn("frozen", item["reason"].lower())


class TestC2MarketOrderSafety(EngineSafetyTestBase):
    def test_05_market_open_timeout_reconciles_hedging_fill_without_resending(self):
        fake = FakeMT5(bid=4105.00, ask=4105.25)
        fake.order_send_script = [make_res(10012, order=0, comment="Timeout")]

        # Pre-send call is #1; reconcile poll #1 is call #2 (not yet visible), poll #2 is call #3 (filled)
        def hook(call_num, symbol=None, ticket=None):
            if call_num >= 3 and symbol == "XAUUSD":
                return (make_pos(ticket=7001, symbol="XAUUSD", ptype=0, volume=0.05,
                                 price_open=4105.25, magic=engine.COCKPIT_MAGIC),)
            return ()

        fake.positions_get_hook = hook
        eng = self.make_engine(fake)

        res = eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(len(fake.sent_requests), 1)
        self.assertTrue(res["reconciled"])
        self.assertEqual(res["ticket"], 7001)
        self.assertEqual(res["volume"], 0.05)
        self.assertIn("confirmed after timeout", res["message"].lower())

    def test_06_market_open_timeout_and_no_connection_never_resend_when_unconfirmed(self):
        for code in (10012, 10031):
            with self.subTest(retcode=code):
                fake = FakeMT5()
                fake.order_send_script = [
                    make_res(code, comment="Ambiguous"),
                    make_res(engine.RET_DONE, price=4105.25, order=9999),
                ]
                eng = self.make_engine(fake)
                with self.assertRaises(engine.EngineError) as ctx:
                    eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
                self.assertEqual(len(fake.sent_requests), 1)
                self.assertIn("not resent", str(ctx.exception).lower())
                self.assertIn("check mt5", str(ctx.exception).lower())

    def test_07_market_open_none_result_never_advances_filling_mode_or_resends(self):
        fake = FakeMT5(filling_mode=3)
        fake.order_send_script = [None, make_res(engine.RET_DONE, price=4105.25, order=8888)]
        eng = self.make_engine(fake)

        with self.assertRaises(engine.EngineError) as ctx:
            eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(len(fake.sent_requests), 1)
        self.assertIn("not resent", str(ctx.exception).lower())

    def test_08_market_open_timeout_with_failed_presend_snapshot_does_not_false_match(self):
        fake = FakeMT5()
        existing = make_pos(ticket=6001, symbol="XAUUSD", ptype=0, volume=0.05,
                            price_open=4100.00, magic=engine.COCKPIT_MAGIC)
        fake.order_send_script = [make_res(10012)]

        # Pre-send snapshot (#1) returns None; later calls return the pre-existing cockpit position
        def hook(call_num, symbol=None, ticket=None):
            if call_num == 1:
                return None
            return (existing,)

        fake.positions_get_hook = hook
        eng = self.make_engine(fake)

        with self.assertRaises(engine.EngineError) as ctx:
            eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(len(fake.sent_requests), 1)
        self.assertIn("not resent", str(ctx.exception).lower())

    def test_09_market_open_timeout_reconciles_netting_and_exchange_volume_increase(self):
        for mode in (FakeMT5.ACCOUNT_MARGIN_MODE_RETAIL_NETTING, FakeMT5.ACCOUNT_MARGIN_MODE_EXCHANGE):
            with self.subTest(margin_mode=mode):
                fake = FakeMT5(margin_mode=mode)
                # Existing same-side position opened manually (magic=0, NOT COCKPIT_MAGIC)
                before = make_pos(ticket=3001, symbol="XAUUSD", ptype=0, volume=0.10, price_open=4100.00, magic=0)
                after = make_pos(ticket=3001, symbol="XAUUSD", ptype=0, volume=0.15, price_open=4101.75, magic=0)
                fake.order_send_script = [make_res(10012)]

                def hook(call_num, symbol=None, ticket=None, b=before, a=after):
                    return (b,) if call_num == 1 else (a,)

                fake.positions_get_hook = hook
                eng = self.make_engine(fake)

                res = eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
                self.assertEqual(len(fake.sent_requests), 1)
                self.assertTrue(res["reconciled"])
                self.assertEqual(res["ticket"], 3001)
                self.assertAlmostEqual(res["volume"], 0.05)

    def test_10_market_open_timeout_reconciles_via_deal_history_using_server_time(self):
        fake = FakeMT5(tick_time=1700005000)
        fake.order_send_script = [make_res(10012)]
        fake.deals = [SimpleNamespace(
            symbol="XAUUSD", magic=engine.COCKPIT_MAGIC, time=1700005001,
            volume=0.05, price=4105.25, position_id=7777, order=7777,
        )]
        eng = self.make_engine(fake)

        res = eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(len(fake.sent_requests), 1)
        self.assertTrue(res["reconciled"])
        self.assertEqual(res["ticket"], 7777)
        self.assertEqual(res["volume"], 0.05)

    def test_11_market_open_partial_fill_10010_reports_actual_volume_and_return_note(self):
        fake = FakeMT5(filling_mode=0)  # forces ORDER_FILLING_RETURN first
        fake.order_send_script = [make_res(10010, price=4105.25, order=5555, volume=0.03)]
        eng = self.make_engine(fake)

        res = eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(res["volume"], 0.03)
        self.assertEqual(res["requested_volume"], 0.05)
        self.assertTrue(res["partial"])
        self.assertEqual(res["retcode"], 10010)
        self.assertIn("0.03/0.05", res["message"])
        self.assertIn("pending", res["message"].lower())

    def test_12_filling_fallback_and_requote_counters_are_separate_and_10024_capped(self):
        fake = FakeMT5(filling_mode=3)  # order: FOK, IOC, RETURN
        fake.order_send_script = [
            make_res(10030),  # FOK unsupported -> IOC
            make_res(10004),  # IOC requote 1
            make_res(10004),  # IOC requote 2
            make_res(10030),  # IOC unsupported -> RETURN
            make_res(engine.RET_DONE, price=4105.25, order=4444, volume=0.05),
        ]
        eng = self.make_engine(fake)
        res = eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(res["ticket"], 4444)
        self.assertEqual(fake.sent_requests[-1]["type_filling"], FakeMT5.ORDER_FILLING_RETURN)

        # Verify 10024 rate limit caps retries cleanly (1 initial + 3 retries = 4 sends)
        fake2 = FakeMT5(filling_mode=1)
        fake2.order_send_script = [make_res(10024)] * 10
        eng2 = self.make_engine(fake2)
        with self.assertRaises(engine.EngineError) as ctx:
            eng2.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})
        self.assertEqual(len(fake2.sent_requests), 4)
        self.assertIn("10024", str(ctx.exception))


class TestC2CloseAndLockSafety(EngineSafetyTestBase):
    def test_13_half_close_timeout_reconciles_reduced_volume_and_trails_remainder(self):
        fake = FakeMT5(bid=4105.00, ask=4105.25)
        orig = make_pos(ticket=201, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)
        rem = make_pos(ticket=201, symbol="XAUUSD", ptype=0, volume=0.05, profit=25.0)
        fake.positions = [orig]
        # 1st send = partial close -> 10012 timeout; 2nd send = lock_one send_sl -> 10009
        fake.order_send_script = [
            make_res(10012, comment="Timeout"),
            make_res(engine.RET_DONE),
        ]

        # Call 1: cmd_close_half_wins initial positions_get -> orig
        # Call 2: reconcile poll #1 -> still orig
        # Call 3+: reconcile poll #2 + post-close rest lookup -> rem
        def hook(call_num, symbol=None, ticket=None):
            if call_num <= 2:
                return (orig,)
            return (rem,)

        fake.positions_get_hook = hook
        eng = self.make_engine(fake)
        trailed = []
        eng.trail_add = lambda pos, dist, step: trailed.append((int(pos.ticket), pos.volume))

        out = eng.cmd_close_half_wins({"symbol": "XAUUSD", "trail": True})
        deal_sends = [r for r in fake.sent_requests if r["action"] == FakeMT5.TRADE_ACTION_DEAL]
        sl_sends = [r for r in fake.sent_requests if r["action"] == FakeMT5.TRADE_ACTION_SLTP]
        self.assertEqual(len(deal_sends), 1)
        self.assertEqual(len(sl_sends), 1)
        row = out["results"][0]
        self.assertTrue(row["ok"])
        self.assertEqual(row["closed"], 0.05)
        self.assertEqual(trailed, [(201, 0.05)])

    def test_14_half_close_timeout_unchanged_never_resends_or_closes_100_percent(self):
        fake = FakeMT5(bid=4105.00, ask=4105.25)
        fake.positions = [make_pos(ticket=202, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)]
        fake.order_send_script = [make_res(10012), make_res(engine.RET_DONE)]
        eng = self.make_engine(fake)

        out = eng.cmd_close_half_wins({"symbol": "XAUUSD", "trail": True})
        self.assertEqual(len(fake.sent_requests), 1)
        row = out["results"][0]
        self.assertFalse(row["ok"])
        self.assertEqual(row["closed"], 0.0)
        self.assertIn("status unknown", row["message"].lower())
        self.assertIn("check mt5", row["message"].lower())

    def test_15_half_close_partial_10010_reports_actual_closed_and_still_trails_rest(self):
        fake = FakeMT5(bid=4105.00, ask=4105.25)
        orig = make_pos(ticket=203, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)
        rem = make_pos(ticket=203, symbol="XAUUSD", ptype=0, volume=0.08, profit=40.0)
        fake.positions = [orig]

        def on_close(req):
            fake.positions = [rem]
            return make_res(10010, price=4105.00, volume=0.02)

        fake.order_send_script = [on_close, make_res(engine.RET_DONE)]
        eng = self.make_engine(fake)
        trailed = []
        eng.trail_add = lambda pos, dist, step: trailed.append((int(pos.ticket), pos.volume))

        out = eng.cmd_close_half_wins({"symbol": "XAUUSD", "trail": True})
        row = out["results"][0]
        self.assertTrue(row["ok"])
        self.assertTrue(row["partial"])
        self.assertEqual(row["closed"], 0.02)
        self.assertEqual(trailed, [(203, 0.08)])

    def test_16_full_close_timeout_gone_unchanged_and_partial_10010(self):
        # (a) 10012 + position gone -> ok=True, no fabricated fill price
        fake_gone = FakeMT5(bid=4105.00, ask=4105.25)
        pos_a = make_pos(ticket=301, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)
        fake_gone.positions = [pos_a]

        def on_timeout_gone(_req):
            fake_gone.positions = []
            return make_res(10012)

        fake_gone.order_send_script = [on_timeout_gone]
        eng_a = self.make_engine(fake_gone)
        res_a = eng_a.cmd_close_wins({"symbol": "XAUUSD"})["results"][0]
        self.assertEqual(len(fake_gone.sent_requests), 1)
        self.assertTrue(res_a["ok"])
        self.assertNotIn("4105.00", res_a["message"])
        self.assertIn("no longer open", res_a["message"].lower())

        # (b) Option A: 10012 + still open -> called ONCE, ok=False, not resent
        fake_stay = FakeMT5(bid=4105.00, ask=4105.25)
        fake_stay.positions = [make_pos(ticket=302, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)]
        fake_stay.order_send_script = [make_res(10012), make_res(engine.RET_DONE)]
        eng_b = self.make_engine(fake_stay)
        res_b = eng_b.cmd_close_wins({"symbol": "XAUUSD"})["results"][0]
        self.assertEqual(len(fake_stay.sent_requests), 1)
        self.assertFalse(res_b["ok"])
        self.assertIn("not resent", res_b["message"].lower())

        # (c) 10010 partial full close -> close_wins ok=False; lock_one status="failed" citing remainder
        fake_part = FakeMT5(bid=4105.00, ask=4105.25, stops_level=20)
        pos_c = make_pos(ticket=303, symbol="XAUUSD", ptype=0, volume=0.10, profit=50.0)
        rem_c = make_pos(ticket=303, symbol="XAUUSD", ptype=0, volume=0.06, profit=30.0)
        fake_part.positions = [pos_c]

        def on_partial(_req):
            fake_part.positions = [rem_c]
            return make_res(10010, price=4105.00, volume=0.04)

        fake_part.order_send_script = [on_partial]
        eng_c = self.make_engine(fake_part)
        res_cw = eng_c.cmd_close_wins({"symbol": "XAUUSD"})["results"][0]
        self.assertFalse(res_cw["ok"])
        self.assertIn("0.06", res_cw["message"])

        fake_part.positions = [pos_c]
        fake_part.order_send_script = [on_partial]
        lim = eng_c.limits("XAUUSD")
        lock_res = eng_c.lock_one(pos_c, distance_points=2, too_close="close", lim=lim)
        self.assertEqual(lock_res["status"], "failed")
        self.assertIn("0.06", lock_res["message"])

    def test_17_sltp_still_retries_on_10012_and_sleep_never_holds_engine_lock(self):
        fake = FakeMT5(bid=4105.00, ask=4105.25)
        pos = make_pos(ticket=401, symbol="XAUUSD", ptype=0, volume=0.10, price_open=4100.00, profit=50.0)
        fake.positions = [pos]
        eng = self.make_engine(fake)
        eng.retry_delay = 0.01
        eng.reconcile_delay = 0.01

        lock_held_during_sleep = []

        def check_sleep(_sec):
            # Probe from another thread: RLock is re-entrant on the SAME thread,
            # so only a separate thread proves self.lock is truly unheld!
            acquired = []

            def probe():
                got = eng.lock.acquire(blocking=False)
                acquired.append(got)
                if got:
                    eng.lock.release()

            t = threading.Thread(target=probe)
            t.start()
            t.join()
            if not acquired[0]:
                lock_held_during_sleep.append(True)

        with patch.object(engine.time, "sleep", side_effect=check_sleep) as mock_sleep:
            # 1. modify() retries once on 10012
            fake.order_send_script = [make_res(10012), make_res(engine.RET_DONE)]
            mod = eng.modify({"ticket": 401, "symbol": "XAUUSD", "new_sl": 4101.00, "new_tp": 0.0})
            self.assertEqual(mod["status"], "ok")
            self.assertEqual(len(fake.sent_requests), 2)

            # 2. lock_one() retries once on 10012
            fake.sent_requests.clear()
            fake.order_send_script = [make_res(10012), make_res(engine.RET_DONE)]
            lim = eng.limits("XAUUSD")
            lk = eng.lock_one(pos, distance_points=2, too_close="minimum", lim=lim)
            self.assertEqual(lk["status"], "locked")
            self.assertEqual(len(fake.sent_requests), 2)

            # 3. cmd_market_order sleeps on 10004 retry AND on 10012 reconcile
            fake.sent_requests.clear()
            fake.order_send_script = [make_res(10004), make_res(10012)]
            with self.assertRaises(engine.EngineError):
                eng.cmd_market_order({"side": "buy", "symbol": "XAUUSD", "volume": 0.05})

            self.assertGreaterEqual(mock_sleep.call_count, 5)
            self.assertEqual(lock_held_during_sleep, [], "engine.lock was held during time.sleep!")


if __name__ == "__main__":
    unittest.main()
