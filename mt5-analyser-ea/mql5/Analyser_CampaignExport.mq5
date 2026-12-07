//+------------------------------------------------------------------+
//|                                      Analyser_CampaignExport.mq5 |
//|                                                                    |
//| Lives on your XAUUSD chart. Tracks each scale-in "campaign"        |
//| (basket) live, records real-time MAE/MFE as it happens -- both     |
//| for the basket as a whole AND for each individual leg -- and keeps |
//| rewriting a shared JSON file that the Analyser desktop app reads.  |
//|                                                                    |
//| PER-LEG MAE/MFE (added after the first version):                   |
//|  - Going forward: tracked tick-by-tick per open position, same     |
//|    idea as the existing basket-level tracking, just keyed by       |
//|    ticket instead of summed. If the EA or terminal restarts while  |
//|    a leg is still open, that leg's live tracking is lost -- it     |
//|    falls back to the bar-approximation method below instead.       |
//|  - Historical/backfilled legs (including ones from BEFORE this     |
//|    update, already sitting in your saved history): approximated    |
//|    from 1-minute bar highs/lows over that leg's own open/close     |
//|    window, same best-effort method already used for whole-basket   |
//|    backfill. Runs once per leg automatically the next time the EA  |
//|    loads -- no action needed on your end beyond updating the EA.   |
//|                                                                    |
//| MULTI-ACCOUNT SUPPORT (added after that): each account writes its  |
//| own export + history file, tagged with its account login number   |
//| (e.g. analyser_export_12345.json), so running this same EA file on |
//| several accounts -- even across separate MT5 installs -- never has |
//| one account's data collide with or overwrite another's. The app    |
//| finds and lists all of them automatically. If this account already |
//| had history saved under the old, unsuffixed filename, it's copied  |
//| over automatically the first time this version runs, so nothing    |
//| is lost.                                                            |
//|                                                                    |
//| ASSUMPTIONS -- please review/adjust before relying on this:        |
//|  1. A "campaign" = the period from flat (0 open positions on the   |
//|     symbol/magic) to flat again. First leg opens it, last leg      |
//|     closing ends it. This matches a single-direction scale-in.     |
//|     If you ever run two unrelated baskets on the same symbol at    |
//|     once, they'll get merged into one campaign -- use distinct     |
//|     Magic Numbers per campaign type if that's a concern.           |
//|  2. Requires a HEDGING account (multiple simultaneous positions on |
//|     the same symbol). Netting accounts can't hold separate legs.   |
//|  3. "Planned risk" (the R in MAE/R, MFE/R) has no native MT5        |
//|     concept -- it's set via a Global Variable                      |
//|     "Analyser_PlannedRiskUSD" that you set before opening the      |
//|     first leg (Toolbox > Global Variables, or a one-line script).  |
//|     Falls back to InpDefaultPlannedRiskUSD if not set.             |
//|  4. Writes to this terminal's own local sandbox folder             |
//|     (MQL5\Files, inside this terminal's data folder) rather than    |
//|     the shared "Common" folder -- some MT5 installs (portable /    |
//|     Wine/CrossOver ones especially) don't have a writable Common   |
//|     folder, which causes error 5004 (ERR_CANNOT_OPEN_FILE). The    |
//|     desktop app finds the file by searching your filesystem for    |
//|     its name, so it doesn't need a fixed shared path anyway.       |
//|  5. InpSymbol defaults to blank (= whichever chart it's on), but   |
//|     set it explicitly to your exact XAUUSD symbol name if you've   |
//|     ever accidentally attached this to the wrong chart before --   |
//|     that guarantees it always tracks gold regardless of which      |
//|     chart it ends up on.                                           |
//+------------------------------------------------------------------+
#property copyright "Shahab"
#property version   "1.38"
// Printed on every start so the Experts tab says, with no ambiguity, which
// build of this file MT5 actually compiled and is running.
#define EA_VERSION "1.38"
#property strict

input string InpSymbol               = "";     // Symbol to track (blank = chart symbol)
input long   InpMagicNumber          = 0;      // Magic filter (0 = any magic on this symbol)
input double InpDefaultPlannedRiskUSD = 100.0; // Used if the Global Variable below isn't set
input int    InpExportIntervalSec    = 2;      // How often to rewrite the export file
input string InpExportFileName       = "analyser_export.json";
input int    InpMaxLegsPerCampaign   = 500;    // Safety cap (a scale-in basket can run to 80+ legs)
input bool   InpEnableBackfill       = true;   // Reconstruct past campaigns from account history on first run
input int    InpBackfillDays         = 90;     // How far back to look for missed/gap trades, every startup
input int    InpRebuildDays          = 0;      // One-off repair: rebuild the last N days from scratch (0 = off)
// OFF by default. With this at 0 the EA behaves exactly as 1.25 did, which
// ran for weeks without trouble. Turn it on only once you have seen this
// version start and stay up, so a crash can be attributed to one thing.
input int    InpPathDays             = 45;     // Basket shapes: reconstruct the last N days (0 = off)
input int    InpPathPoints           = 60;     // How many points per basket (fewer = smaller file)
input int    InpPathPerPass          = 4;      // How many baskets to reconstruct per export (keeps the terminal responsive)

// Candles for the chart view in Ledger. Read from the same one-minute history
// as the shapes above (no extra requests), written beside "path" as a NEW
// field "candles"; nothing already in the file changes. 0 = off.
input int    InpCandleBars           = 400;    // Chart candles per basket, at most (0 = off; longer baskets are merged into fewer bars)
input int    InpCandlePadMin         = 45;     // M1: minutes of context to add before the first entry and after the exit
input int    InpCandleContext        = 40;     // M5/M15/M30/H1: bars of context before the entry and after the exit (0 = only M1)

// What happened AFTER you were out. Captured wide on purpose: the app shows
// 15 minutes by default but can show 5 or 60 without the EA being touched or
// anything being resynced -- and once the history is gone, a tail that was
// never captured can never be recovered.
input int    InpTailMinutes          = 60;     // After the close: capture N minutes of what happened next (0 = off)
input int    InpTailPoints           = 40;     // How many points per tail

#define GV_PLANNED_RISK "Analyser_PlannedRiskUSD"

// Sentinel for "per-leg MAE/MFE not computed yet" -- distinguishes a leg
// that legitimately never moved (0.0) from one loaded from an old save file
// that predates these fields, or a fresh leg not yet processed. Never a
// value real MAE/MFE/price-distance could plausibly take.
#define LEG_MAE_MFE_UNSET -999999999.0

//--- one child leg (a single filled position within the basket)
struct SLeg
{
   ulong    ticket;
   int      posType;     // POSITION_TYPE_BUY / POSITION_TYPE_SELL
   double   volume;
   double   entryPrice;
   double   closePrice;
   datetime openTime;
   datetime closeTime;
   double   pl;
   double   maeUsd;       // worst floating P/L (this leg only) while it was open
   double   mfeUsd;       // best floating P/L (this leg only) while it was open
   double   maePrice;     // worst price move against entry, signed (negative = adverse)
   double   mfePrice;     // best price move in favor of entry, signed (positive = favorable)
   double   commission;   // kept apart as well as folded into pl, so the app can show costs
   double   swap;
};

//--- byte-for-byte copy of the ORIGINAL SLeg (before per-leg MAE/MFE
//--- existed), used only to read history files saved by an older version
//--- of this EA. FileReadStruct copies raw memory, so this has to stay an
//--- exact match of that old field list forever, even though nothing else
//--- in the EA uses this shape anymore -- it's what lets the compiler (not
//--- a guess on my part about padding/alignment) reconstruct old files
//--- correctly.
struct SLegV1
{
   ulong    ticket;
   int      posType;
   double   volume;
   double   entryPrice;
   double   closePrice;
   datetime openTime;
   datetime closeTime;
   double   pl;
};

//--- running per-ticket MAE/MFE while a leg is still open. Separate from
//--- SLeg because it only exists in memory for currently-open positions;
//--- it's copied into the matching SLeg once that leg closes.
struct SLiveLegTrack
{
   ulong  ticket;
   double maeUsd;
   double mfeUsd;
   double maePrice;
   double mfePrice;
};

//--- fixed-layout metadata only (no dynamic array) -- this is what actually
//--- gets written to disk via FileWriteStruct; legs are written separately.
/* Version 2 of the on-disk campaign record -- the shape every EA up to 1.24
   wrote. Two doubles were added to SCampaignMeta in 1.25 and the reader was
   never taught about it, so a store file written by 1.24 was read sixteen
   bytes too long per record: everything after the first campaign came out
   misaligned, legCount became nonsense, and the EA died with "array out of
   range" before doing any work. Like SLegV1 below, this must stay an exact
   copy of that old field list for ever. */
struct SCampaignMetaV2
{
   int       id;
   int       direction;
   double    volume;
   double    realizedPl;
   double    maeUsd;
   double    mfeUsd;
   double    plannedRiskUsd;
   double    startingBalance;
   datetime  openTime;
   datetime  closeTime;
   int       legCount;
};

/* Version 2 of a leg: commission and swap were added to SLeg in 1.25. */
struct SLegV2
{
   ulong    ticket;
   int      posType;
   double   volume;
   double   entryPrice;
   double   closePrice;
   datetime openTime;
   datetime closeTime;
   double   pl;
   double   maeUsd;
   double   mfeUsd;
   double   maePrice;
   double   mfePrice;
};

struct SCampaignMeta
{
   int       id;
   int       direction;   // POSITION_TYPE_BUY / POSITION_TYPE_SELL of the first leg
   double    volume;
   double    realizedPl;
   double    maeUsd;
   double    mfeUsd;
   double    plannedRiskUsd;
   double    startingBalance;
   datetime  openTime;
   datetime  closeTime;
   int       legCount;
   // The account's own equity, at its lowest and highest while this basket
   // was open. Not derivable from the legs: floating P/L of several
   // positions at once is what the terminal actually showed you.
   double    equityLow;
   double    equityHigh;
};

//--- one finished campaign (basket). Contains a dynamic array, so this
//--- struct itself must NEVER be passed to FileWriteStruct/FileReadStruct --
//--- only SCampaignMeta and individual SLeg entries are disk-serializable.
struct SCampaign
{
   int       id;
   int       direction;
   double    volume;
   double    realizedPl;
   double    maeUsd;
   double    mfeUsd;
   double    plannedRiskUsd;
   double    startingBalance;
   datetime  openTime;
   datetime  closeTime;
   int       legCount;
   double    equityLow;
   double    equityHigh;
   SLeg      legs[];
};

string   g_symbol;
// Declared up here with the other globals: MQL5 needs a global defined before
// the first function that reads it, and RequestM1History() sits well above the
// basket-shape code that also checks it.
bool     g_m1Ready = false;      // true once the terminal's M1 series is synchronised
int      g_m1Asks  = 0;
long     g_accountLogin;
string   g_accountBroker;
string   g_exportFileName;
string   g_storeFileName;
bool     g_accountMismatch = false; // set once a live account switch is detected; see OnTick
SCampaign g_history[];        // all finalized campaigns this session (rebuilt on init)
bool      g_active = false;
SCampaign g_current;          // in-progress campaign
SLiveLegTrack g_liveLegs[];   // running per-leg MAE/MFE for currently-open positions

//+------------------------------------------------------------------+
int OnInit()
{
   Print("=====================================================");
   Print("Analyser: VERSION ", EA_VERSION, " starting");
   Print("Analyser: basket shapes -> InpPathDays=", InpPathDays,
         "  InpPathPerPass=", InpPathPerPass, "  InpPathPoints=", InpPathPoints);
   Print("Analyser: after-close tail -> InpTailMinutes=", InpTailMinutes,
         "  InpTailPoints=", InpTailPoints,
         (InpTailMinutes <= 0 ? "  (OFF)" : ""));
   Print("=====================================================");
   g_symbol = (InpSymbol == "") ? _Symbol : InpSymbol;

   // Loud, unmissable confirmation of which symbol this instance is
   // actually tracking -- check this in the Experts tab after attaching.
   Print("Analyser: tracking symbol \"", g_symbol, "\" (chart symbol is \"", _Symbol, "\", InpSymbol input is \"", InpSymbol, "\")");
   if(g_symbol != "XAUUSD" && StringFind(g_symbol, "XAU") < 0)
      Print("Analyser: WARNING -- \"", g_symbol, "\" doesn't look like gold. If this is wrong, set InpSymbol explicitly on the Inputs tab.");

   // Multi-account support: every account gets its own export + history
   // file, tagged with its login number, so running this EA on several
   // accounts (even across entirely separate MT5 installs) never has one
   // account's file collide with or overwrite another's. Only auto-tags
   // the export filename if InpExportFileName was left at its default --
   // an explicitly customized name is respected as-is.
   g_accountLogin  = AccountInfoInteger(ACCOUNT_LOGIN);
   g_accountBroker = AccountInfoString(ACCOUNT_COMPANY);
   g_exportFileName = (InpExportFileName == "analyser_export.json")
                       ? StringFormat("analyser_export_%I64d.json", g_accountLogin)
                       : InpExportFileName;
   g_storeFileName = StringFormat("analyser_campaigns_%I64d.bin", g_accountLogin);
   Print("Analyser: account #", g_accountLogin, " (", g_accountBroker, ") -- exporting to \"", g_exportFileName, "\"");

   // One-time migration: if this account doesn't have its own history file
   // yet, but an old, unsuffixed one exists in this same terminal's Files
   // folder (saved before multi-account support existed), adopt a copy of
   // it instead of starting this account's history over from scratch.
   if(!FileIsExist(g_storeFileName) && FileIsExist("analyser_campaigns.bin"))
   {
      if(FileCopy("analyser_campaigns.bin", 0, g_storeFileName, FILE_REWRITE))
         Print("Analyser: adopted existing history from analyser_campaigns.bin for this account.");
      else
         Print("Analyser: found an old analyser_campaigns.bin but couldn't copy it (error ", GetLastError(), ") -- starting fresh for this account.");
   }

   LoadHistoryFromDisk();

   // Runs every time the EA starts (not just the very first time): scans
   // the last InpBackfillDays of broker history and fills in any closed
   // campaign that isn't in the saved store yet. This is what catches you
   // up after a gap -- MT5 was closed overnight, the computer was off, the
   // EA got removed and reattached, etc. -- so trades that happened while
   // this EA wasn't running still show up once it's back. Safe to re-run:
   // IsPositionAlreadyRecorded() skips anything already saved, so nothing
   // gets duplicated.
   if(InpRebuildDays > 0)
   {
      datetime cutoff = TimeCurrent() - (datetime)(InpRebuildDays * 86400);
      int kept = 0;
      for(int i = 0; i < ArraySize(g_history); i++)
      {
         datetime when = g_history[i].closeTime > 0 ? g_history[i].closeTime : g_history[i].openTime;
         if(when < cutoff)
         {
            if(kept != i) g_history[kept] = g_history[i];
            kept++;
         }
      }
      int dropped = ArraySize(g_history) - kept;
      ArrayResize(g_history, kept);
      Print("Analyser: REBUILD -- dropped ", dropped, " campaign(s) from the last ",
            InpRebuildDays, " day(s); they are rebuilt from broker history below.");
   }

   int beforeCount = ArraySize(g_history);
   if(InpEnableBackfill)
   {
      BackfillHistoricalCampaigns(InpBackfillDays);
      int added = ArraySize(g_history) - beforeCount;
      if(added > 0)
      {
         Print("Analyser: caught up ", added, " campaign(s) that happened while this EA wasn't running (from the last ", InpBackfillDays, " day(s)).");
         SaveHistoryToDisk();
      }
   }

   // Fill in per-leg MAE/MFE for any leg that doesn't have it yet -- either
   // because it was saved by a version of this EA from before this field
   // existed, or (rarer) because live tracking was interrupted. Cheap no-op
   // once everything's been computed once.
   if(MigrateOldLegMaeMfe()) SaveHistoryToDisk();

   EventSetTimer(MathMax(1, InpExportIntervalSec));
   RequestM1History();   // start the download now, not on the first timer beat
   ExportJson(); // write immediately so the app has something on first connect
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   Print("Analyser: VERSION ", EA_VERSION, " stopping, reason=", reason);
   EventKillTimer();
}

//+------------------------------------------------------------------+
//| Sum of floating profit across every matching open position       |
//+------------------------------------------------------------------+
double FloatingBasketPL(int &openCount, double &openVolume, int &firstType)
{
   double sum = 0;
   openCount = 0;
   openVolume = 0;
   firstType = -1;

   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if(InpMagicNumber != 0 && (long)PositionGetInteger(POSITION_MAGIC) != InpMagicNumber) continue;

      sum += PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      openVolume += PositionGetDouble(POSITION_VOLUME);
      if(firstType == -1) firstType = (int)PositionGetInteger(POSITION_TYPE);
      openCount++;
   }
   return sum;
}

//+------------------------------------------------------------------+
int FindLiveLegIndex(ulong ticket)
{
   for(int i = 0; i < ArraySize(g_liveLegs); i++)
      if(g_liveLegs[i].ticket == ticket) return i;
   return -1;
}

//+------------------------------------------------------------------+
//| Per-leg MAE/MFE, live -- one entry per currently-open position.   |
//| Mirrors FloatingBasketPL's loop but keys by ticket instead of      |
//| summing, and also tracks the raw price distance from entry (not   |
//| just the $ P/L), signed so negative always means "against you"    |
//| regardless of BUY/SELL.                                            |
//+------------------------------------------------------------------+
void UpdateLiveLegTracking()
{
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(!PositionSelectByTicket(ticket)) continue;
      if(PositionGetString(POSITION_SYMBOL) != g_symbol) continue;
      if(InpMagicNumber != 0 && (long)PositionGetInteger(POSITION_MAGIC) != InpMagicNumber) continue;

      double profit  = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      double entry   = PositionGetDouble(POSITION_PRICE_OPEN);
      double current = PositionGetDouble(POSITION_PRICE_CURRENT);
      int    posType = (int)PositionGetInteger(POSITION_TYPE);
      double sign    = (posType == POSITION_TYPE_BUY) ? 1.0 : -1.0;
      double dist    = sign * (current - entry);

      int idx = FindLiveLegIndex(ticket);
      if(idx < 0)
      {
         int n = ArraySize(g_liveLegs);
         ArrayResize(g_liveLegs, n + 1);
         g_liveLegs[n].ticket   = ticket;
         g_liveLegs[n].maeUsd   = profit;
         g_liveLegs[n].mfeUsd   = profit;
         g_liveLegs[n].maePrice = dist;
         g_liveLegs[n].mfePrice = dist;
      }
      else
      {
         if(profit < g_liveLegs[idx].maeUsd) g_liveLegs[idx].maeUsd = profit;
         if(profit > g_liveLegs[idx].mfeUsd) g_liveLegs[idx].mfeUsd = profit;
         if(dist   < g_liveLegs[idx].maePrice) g_liveLegs[idx].maePrice = dist;
         if(dist   > g_liveLegs[idx].mfePrice) g_liveLegs[idx].mfePrice = dist;
      }
   }
}

//+------------------------------------------------------------------+
void OnTick()
{
   // g_accountLogin (and the filenames derived from it) were fixed once,
   // back in OnInit, and never refresh automatically. If the terminal has
   // since been logged into a DIFFERENT account on this same chart --
   // without the EA being removed and reattached -- every write from here
   // on would silently get filed under the WRONG account's identity,
   // mixing two accounts' history together. Refuse to do that: warn once,
   // loudly, and pause until you remove + reattach (which re-runs OnInit
   // fresh against whichever account is actually logged in then).
   // Both sides must be a real, known login (never 0) before this can even
   // fire -- a momentary unset/stale read must never be mistaken for an
   // actual account switch and pause tracking by mistake.
   long currentLogin = AccountInfoInteger(ACCOUNT_LOGIN);
   if(!g_accountMismatch && g_accountLogin != 0 && currentLogin != 0 && currentLogin != g_accountLogin)
   {
      g_accountMismatch = true;
      Print("Analyser: ACCOUNT SWITCHED on this chart from #", g_accountLogin, " to #", currentLogin,
            " without the EA being reattached. PAUSED to avoid mixing the two accounts' data into one file -- ",
            "remove this EA from the chart and drag it back on to resume tracking (it will then correctly pick up account #",
            currentLogin, ").");
   }
   if(g_accountMismatch) return;

   int    openCount, firstType;
   double openVolume;
   double floatingPL = FloatingBasketPL(openCount, openVolume, firstType);
   UpdateLiveLegTracking();

   if(openCount > 0 && !g_active)
   {
      // Flat -> non-flat: a new campaign just started.
      g_active = true;
      ZeroMemory(g_current);
      ArrayResize(g_current.legs, 0);
      ArrayResize(g_liveLegs, 0); // safety reset -- should already be empty here
      g_current.id              = ArraySize(g_history) + 1;
      g_current.direction       = firstType;
      g_current.openTime        = TimeCurrent();
      g_current.startingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
      g_current.plannedRiskUsd  = GlobalVariableCheck(GV_PLANNED_RISK)
                                    ? GlobalVariableGet(GV_PLANNED_RISK)
                                    : InpDefaultPlannedRiskUSD;
      g_current.maeUsd = floatingPL;
      g_current.mfeUsd = floatingPL;
      // The account's real equity, from the moment the basket opened. This
      // is the number the terminal shows, floating positions included.
      g_current.equityLow  = AccountInfoDouble(ACCOUNT_EQUITY);
      g_current.equityHigh = g_current.equityLow;
   }
   else if(openCount > 0 && g_active)
   {
      // Still running: update the running MAE/MFE extremes.
      if(floatingPL < g_current.maeUsd) g_current.maeUsd = floatingPL;
      if(floatingPL > g_current.mfeUsd) g_current.mfeUsd = floatingPL;
      double eq = AccountInfoDouble(ACCOUNT_EQUITY);
      if(eq < g_current.equityLow)  g_current.equityLow  = eq;
      if(eq > g_current.equityHigh) g_current.equityHigh = eq;
      g_current.volume = openVolume;
   }
   else if(openCount == 0 && g_active)
   {
      // Non-flat -> flat: campaign just finished. Finalize and store it.
      g_active = false;
      g_current.closeTime = TimeCurrent();
      BuildLegsFromHistory(g_current);

      double realized = 0;
      for(int i = 0; i < g_current.legCount; i++) realized += g_current.legs[i].pl;
      g_current.realizedPl = realized;

      int n = ArraySize(g_history);
      ArrayResize(g_history, n + 1);
      g_history[n] = g_current;

      ArrayResize(g_liveLegs, 0); // campaign fully closed -- nothing left to track live

      SaveHistoryToDisk();
      ExportJson();
   }
}

//+------------------------------------------------------------------+
//| Live periodic rewrite -- keeps in-progress campaigns visible too  |
//+------------------------------------------------------------------+
/* Ask the terminal for the one-minute bars this EA needs.

   CopyRates on a period the terminal has not got yet returns nothing and
   starts a background download. So the way to "load the history" is simply
   to keep asking: no scrolling the chart, no pressing Home. This runs on a
   slow beat until the series reports itself synchronised, then stops. */
void RequestM1History()
{
   if(g_m1Ready || InpPathDays <= 0) return;
   g_m1Asks++;
   datetime from = TimeCurrent() - (long)InpPathDays * 86400;
   datetime times[];
   CopyTime(g_symbol, PERIOD_M1, from, TimeCurrent(), times);   // kicks off the fetch
   long synced = 0;
   if(SeriesInfoInteger(g_symbol, PERIOD_M1, SERIES_SYNCHRONIZED, synced) && synced)
   {
      long bars = 0;
      SeriesInfoInteger(g_symbol, PERIOD_M1, SERIES_BARS_COUNT, bars);
      g_m1Ready = true;
      Print("Analyser: one-minute history ready (", bars, " bars) -- building basket shapes now");
   }
   else if(g_m1Asks == 1 || g_m1Asks % 15 == 0)
   {
      Print("Analyser: asking the terminal for one-minute history... (attempt ", g_m1Asks,
            ", this downloads by itself, nothing to do)");
   }
}

void OnTimer()
{
   RequestM1History();
   ExportJson();
}

//+------------------------------------------------------------------+
//| Pull the individual filled legs for the just-closed campaign from |
//| trade history, grouped by MT5 position id.                        |
//+------------------------------------------------------------------+
void BuildLegsFromHistory(SCampaign &camp)
{
   ArrayResize(camp.legs, 0);
   camp.legCount = 0;

   if(!HistorySelect(camp.openTime - 1, camp.closeTime + 1)) return;

   ulong seenPositionIds[];
   int total = HistoryDealsTotal();

   for(int i = 0; i < total && camp.legCount < InpMaxLegsPerCampaign; i++)
   {
      ulong dealTicket = HistoryDealGetTicket(i);
      if(dealTicket == 0) continue;
      if(HistoryDealGetString(dealTicket, DEAL_SYMBOL) != g_symbol) continue;
      if(InpMagicNumber != 0 && (long)HistoryDealGetInteger(dealTicket, DEAL_MAGIC) != InpMagicNumber) continue;
      if(HistoryDealGetInteger(dealTicket, DEAL_ENTRY) != DEAL_ENTRY_OUT) continue; // only closing deals

      ulong posId = HistoryDealGetInteger(dealTicket, DEAL_POSITION_ID);

      // Skip if we've already built this position's leg.
      bool seen = false;
      for(int j = 0; j < ArraySize(seenPositionIds); j++)
         if(seenPositionIds[j] == posId) { seen = true; break; }
      if(seen) continue;

      int n = ArraySize(seenPositionIds);
      ArrayResize(seenPositionIds, n + 1);
      seenPositionIds[n] = posId;

      SLeg leg;
      ZeroMemory(leg);
      leg.ticket     = posId;
      leg.closePrice = HistoryDealGetDouble(dealTicket, DEAL_PRICE);
      leg.closeTime  = (datetime)HistoryDealGetInteger(dealTicket, DEAL_TIME);
      leg.volume     = HistoryDealGetDouble(dealTicket, DEAL_VOLUME);
      leg.pl         = HistoryDealGetDouble(dealTicket, DEAL_PROFIT)
                      + HistoryDealGetDouble(dealTicket, DEAL_SWAP)
                      + HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
      // Kept apart as well, so the app can show what the trading cost,
      // instead of it disappearing inside the result.
      leg.commission = HistoryDealGetDouble(dealTicket, DEAL_COMMISSION);
      leg.swap       = HistoryDealGetDouble(dealTicket, DEAL_SWAP);
      // The opening deal carries its own commission; counting only the closing
      // one left the EA's figures flattering by about half the day's costs.
      // DEAL_ENTRY_OUT's own type is the closing side; the leg's original
      // direction is the opposite (a BUY position is closed by a SELL deal).
      long dealType = HistoryDealGetInteger(dealTicket, DEAL_TYPE);
      leg.posType   = (dealType == DEAL_TYPE_SELL) ? POSITION_TYPE_BUY : POSITION_TYPE_SELL;

      // Find the matching opening deal for entry price/time.
      bool foundOpen = false;
      for(int k = 0; k < total; k++)
      {
         ulong openDealTicket = HistoryDealGetTicket(k);
         if(openDealTicket == 0) continue;
         if(HistoryDealGetInteger(openDealTicket, DEAL_POSITION_ID) != posId) continue;
         if(HistoryDealGetInteger(openDealTicket, DEAL_ENTRY) != DEAL_ENTRY_IN) continue;
         leg.entryPrice = HistoryDealGetDouble(openDealTicket, DEAL_PRICE);
         leg.openTime   = (datetime)HistoryDealGetInteger(openDealTicket, DEAL_TIME);
         leg.pl        += HistoryDealGetDouble(openDealTicket, DEAL_COMMISSION)
                         + HistoryDealGetDouble(openDealTicket, DEAL_SWAP);
         leg.commission += HistoryDealGetDouble(openDealTicket, DEAL_COMMISSION);
         leg.swap       += HistoryDealGetDouble(openDealTicket, DEAL_SWAP);
         foundOpen = true;
         break;
      }
      // No opening deal inside this campaign's window means the position was
      // opened during an EARLIER campaign, so this closing deal is not ours.
      // Adding it anyway produced a phantom leg with entry price 0 whose
      // profit was then counted twice -- once here and once where it belongs.
      if(!foundOpen) continue;

      // Per-leg MAE/MFE: use what was tracked live while it was open. Only
      // missing if the EA/terminal restarted mid-trade -- fall back to the
      // same bar-approximation used for backfilled history in that case.
      int liveIdx = FindLiveLegIndex(posId);
      if(liveIdx >= 0)
      {
         leg.maeUsd   = g_liveLegs[liveIdx].maeUsd;
         leg.mfeUsd   = g_liveLegs[liveIdx].mfeUsd;
         leg.maePrice = g_liveLegs[liveIdx].maePrice;
         leg.mfePrice = g_liveLegs[liveIdx].mfePrice;
      }
      else
      {
         ApproxLegMaeMfeFromBars(leg, g_symbol, leg.maeUsd, leg.mfeUsd, leg.maePrice, leg.mfePrice);
      }

      int m = ArraySize(camp.legs);
      ArrayResize(camp.legs, m + 1);
      camp.legs[m] = leg;
      camp.legCount = m + 1;
   }
}

//+------------------------------------------------------------------+
//| ONE-TIME HISTORICAL BACKFILL                                      |
//|                                                                    |
//| Reconstructs past campaigns from account history so "previous     |
//| results" show up immediately, not just trades from now on.        |
//|                                                                    |
//| Exact for backfilled campaigns: legs, realized P/L, volume,        |
//| direction, open/close times -- pulled straight from your deal     |
//| history.                                                           |
//| Approximate for backfilled campaigns:                              |
//|  - MAE/MFE: nothing recorded your floating P/L in real time back   |
//|    then, so this is reconstructed from 1-minute bar highs/lows     |
//|    during each trade's lifetime. Close, but not exact tick data --|
//|    can differ from what a live-tracked campaign would show.        |
//|    Left at 0 if your broker's M1 history doesn't reach that far    |
//|    back.                                                            |
//|  - Planned risk: unknowable retroactively (no record existed) --  |
//|    every backfilled campaign uses InpDefaultPlannedRiskUSD.        |
//|  - Starting balance: uses your CURRENT account balance rather      |
//|    than the balance at that historical point in time (computing    |
//|    the true historical balance would require replaying the full    |
//|    deposit/withdrawal/trade history from account inception).       |
//|                                                                    |
//| Assumes each leg (position) has exactly one opening and one        |
//| closing deal -- i.e. you don't partially close individual legs.    |
//+------------------------------------------------------------------+
void BuildLegsFromPositionIds(const ulong &posIds[], datetime rangeStart, datetime rangeEnd, SCampaign &camp)
{
   ArrayResize(camp.legs, 0);
   camp.legCount = 0;
   if(!HistorySelect(rangeStart - 1, rangeEnd + 1)) return;
   int total = HistoryDealsTotal();

   for(int p = 0; p < ArraySize(posIds) && camp.legCount < InpMaxLegsPerCampaign; p++)
   {
      ulong posId = posIds[p];
      SLeg leg;
      ZeroMemory(leg);
      leg.ticket = posId;
      bool haveIn = false;

      for(int i = 0; i < total; i++)
      {
         ulong dt = HistoryDealGetTicket(i);
         if(dt == 0) continue;
         if((ulong)HistoryDealGetInteger(dt, DEAL_POSITION_ID) != posId) continue;
         long entryFlag = HistoryDealGetInteger(dt, DEAL_ENTRY);

         if(entryFlag == DEAL_ENTRY_IN)
         {
            leg.entryPrice = HistoryDealGetDouble(dt, DEAL_PRICE);
            leg.openTime   = (datetime)HistoryDealGetInteger(dt, DEAL_TIME);
            leg.volume     = HistoryDealGetDouble(dt, DEAL_VOLUME);
            long dealType  = HistoryDealGetInteger(dt, DEAL_TYPE);
            leg.posType    = (dealType == DEAL_TYPE_BUY) ? POSITION_TYPE_BUY : POSITION_TYPE_SELL;
            // Entry commission counts too -- it is charged on both sides.
            leg.pl        += HistoryDealGetDouble(dt, DEAL_COMMISSION)
                            + HistoryDealGetDouble(dt, DEAL_SWAP);
            leg.commission += HistoryDealGetDouble(dt, DEAL_COMMISSION);
            leg.swap       += HistoryDealGetDouble(dt, DEAL_SWAP);
            haveIn = true;
         }
         else if(entryFlag == DEAL_ENTRY_OUT || entryFlag == DEAL_ENTRY_OUT_BY)
         {
            leg.closePrice = HistoryDealGetDouble(dt, DEAL_PRICE);
            leg.closeTime  = (datetime)HistoryDealGetInteger(dt, DEAL_TIME);
            leg.pl        += HistoryDealGetDouble(dt, DEAL_PROFIT)
                            + HistoryDealGetDouble(dt, DEAL_SWAP)
                            + HistoryDealGetDouble(dt, DEAL_COMMISSION);
            leg.commission += HistoryDealGetDouble(dt, DEAL_COMMISSION);
            leg.swap       += HistoryDealGetDouble(dt, DEAL_SWAP);
         }
      }

      if(haveIn)
      {
         ApproxLegMaeMfeFromBars(leg, g_symbol, leg.maeUsd, leg.mfeUsd, leg.maePrice, leg.mfePrice);
         int m = ArraySize(camp.legs);
         ArrayResize(camp.legs, m + 1);
         camp.legs[m] = leg;
         camp.legCount = m + 1;
      }
   }
}

//+------------------------------------------------------------------+
//| Approximate MAE/MFE for a backfilled campaign using M1 bars.      |
//| For each bar, sums the worst/best possible floating P/L across    |
//| every leg that was open during that bar (bar Low/High as the      |
//| adverse/favorable extreme, per the campaign's direction).         |
//+------------------------------------------------------------------+
void ApproxMaeMfeFromBars(const SCampaign &camp, double &outMae, double &outMfe)
{
   outMae = 0;
   outMfe = 0;

   double tickValue = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_VALUE);
   double tickSize  = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tickSize <= 0) tickSize = _Point;
   double perPointPerLot = (tickSize > 0) ? tickValue / tickSize : 0;

   MqlRates rates[];
   int copied = CopyRates(g_symbol, PERIOD_M1, camp.openTime, camp.closeTime, rates);
   if(copied <= 0)
   {
      Print("Analyser: no M1 history available to approximate MAE/MFE for backfilled campaign C-", camp.id);
      return;
   }

   for(int i = 0; i < copied; i++)
   {
      datetime barTime = rates[i].time;
      double worstThisBar = 0, bestThisBar = 0;
      bool anyOpen = false;

      for(int j = 0; j < camp.legCount; j++)
      {
         bool openDuringBar = camp.legs[j].openTime <= barTime &&
                               (camp.legs[j].closeTime == 0 || camp.legs[j].closeTime > barTime);
         if(!openDuringBar) continue;

         anyOpen = true;
         double vol   = camp.legs[j].volume;
         double entry = camp.legs[j].entryPrice;
         double sign  = (camp.legs[j].posType == POSITION_TYPE_BUY) ? 1.0 : -1.0;
         double worstPrice = (sign > 0) ? rates[i].low  : rates[i].high;
         double bestPrice  = (sign > 0) ? rates[i].high : rates[i].low;
         worstThisBar += sign * (worstPrice - entry) * vol * perPointPerLot;
         bestThisBar  += sign * (bestPrice  - entry) * vol * perPointPerLot;
      }

      if(anyOpen)
      {
         if(worstThisBar < outMae) outMae = worstThisBar;
         if(bestThisBar  > outMfe) outMfe = bestThisBar;
      }
   }
}

//+------------------------------------------------------------------+
//| Same idea as ApproxMaeMfeFromBars above, but for a single leg      |
//| rather than a whole basket -- used for backfilled legs, and as a   |
//| fallback for a live leg whose real-time tracking was interrupted.  |
//| Also returns the raw price-distance extremes (not just $), signed  |
//| so negative always means "against you".                            |
//+------------------------------------------------------------------+
void ApproxLegMaeMfeFromBars(const SLeg &leg, string symbol, double &outMaeUsd, double &outMfeUsd, double &outMaePrice, double &outMfePrice)
{
   outMaeUsd = 0; outMfeUsd = 0; outMaePrice = 0; outMfePrice = 0;
   if(leg.closeTime <= leg.openTime) return;

   double tickValue = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
   double tickSize  = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_SIZE);
   if(tickSize <= 0) tickSize = _Point;
   double perPointPerLot = (tickSize > 0) ? tickValue / tickSize : 0;

   MqlRates rates[];
   int copied = CopyRates(symbol, PERIOD_M1, leg.openTime, leg.closeTime, rates);
   if(copied <= 0)
   {
      Print("Analyser: no M1 history available to approximate MAE/MFE for leg #", leg.ticket);
      return;
   }

   double sign = (leg.posType == POSITION_TYPE_BUY) ? 1.0 : -1.0;
   bool   first = true;

   for(int i = 0; i < copied; i++)
   {
      double worstPrice = (sign > 0) ? rates[i].low  : rates[i].high;
      double bestPrice  = (sign > 0) ? rates[i].high : rates[i].low;
      double worstDist  = sign * (worstPrice - leg.entryPrice);
      double bestDist   = sign * (bestPrice  - leg.entryPrice);
      double worstPl    = worstDist * leg.volume * perPointPerLot;
      double bestPl     = bestDist  * leg.volume * perPointPerLot;

      if(first)
      {
         outMaeUsd = worstPl;   outMfeUsd = bestPl;
         outMaePrice = worstDist; outMfePrice = bestDist;
         first = false;
      }
      else
      {
         if(worstPl   < outMaeUsd)   outMaeUsd   = worstPl;
         if(bestPl    > outMfeUsd)   outMfeUsd   = bestPl;
         if(worstDist < outMaePrice) outMaePrice = worstDist;
         if(bestDist  > outMfePrice) outMfePrice = bestDist;
      }
   }
}

//+------------------------------------------------------------------+
//| Runs once at startup (cheap no-op after the first time): fills in  |
//| per-leg MAE/MFE for any leg that doesn't have it yet -- covers     |
//| legs saved by an older version of this EA, before these fields     |
//| existed. Returns true if anything was actually (re)computed, so    |
//| the caller knows whether it's worth re-saving to disk.             |
//+------------------------------------------------------------------+
bool MigrateOldLegMaeMfe()
{
   bool changed = false;
   for(int c = 0; c < ArraySize(g_history); c++)
   {
      for(int l = 0; l < g_history[c].legCount; l++)
      {
         if(g_history[c].legs[l].maeUsd != LEG_MAE_MFE_UNSET) continue;
         ApproxLegMaeMfeFromBars(g_history[c].legs[l], g_symbol,
                                  g_history[c].legs[l].maeUsd, g_history[c].legs[l].mfeUsd,
                                  g_history[c].legs[l].maePrice, g_history[c].legs[l].mfePrice);
         changed = true;
      }
   }
   if(changed) Print("Analyser: filled in per-leg MAE/MFE for legs from before this feature existed.");
   return changed;
}

// Has this position already been recorded in history? Position IDs are
// assigned by the broker and never reused, so this is a reliable way to
// tell "already know about this one" from "genuinely new" when catching
// up after a gap (EA/terminal/computer was off, or the EA wasn't attached
// for a while) -- without it, re-running the backfill scan on every
// startup would just keep re-adding the same campaigns as duplicates.
bool IsPositionAlreadyRecorded(ulong posId)
{
   for(int c = 0; c < ArraySize(g_history); c++)
      for(int l = 0; l < g_history[c].legCount; l++)
         if(g_history[c].legs[l].ticket == posId) return true;
   return false;
}

void FinalizeBackfilledCampaign(datetime campStart, datetime campEnd, const ulong &posIds[])
{
   if(ArraySize(posIds) == 0) return;
   if(IsPositionAlreadyRecorded(posIds[0])) return; // already have this one -- skip, don't duplicate

   SCampaign c;
   ZeroMemory(c);
   ArrayResize(c.legs, 0);
   c.id = ArraySize(g_history) + 1;
   c.openTime  = campStart;
   c.closeTime = campEnd;

   BuildLegsFromPositionIds(posIds, campStart, campEnd, c);
   if(c.legCount == 0) return; // nothing usable -- skip

   c.direction = c.legs[0].posType;

   double realized = 0, totalVol = 0;
   for(int i = 0; i < c.legCount; i++) { realized += c.legs[i].pl; totalVol += c.legs[i].volume; }
   c.realizedPl = realized;
   c.volume     = totalVol;

   // Approximate/placeholder fields -- see the comment block above.
   c.plannedRiskUsd  = InpDefaultPlannedRiskUSD;
   c.startingBalance = AccountInfoDouble(ACCOUNT_BALANCE);
   ApproxMaeMfeFromBars(c, c.maeUsd, c.mfeUsd);

   int n = ArraySize(g_history);
   ArrayResize(g_history, n + 1);
   g_history[n] = c;
}

void BackfillHistoricalCampaigns(int days)
{
   datetime rangeStart = (datetime)(TimeCurrent() - (long)days * 86400);
   datetime rangeEnd   = TimeCurrent();
   if(!HistorySelect(rangeStart, rangeEnd)) return;

   int total = HistoryDealsTotal();
   if(total <= 0) return;

   // Collect matching IN/OUT deals only, then sort chronologically.
   ulong    dTicket[]; datetime dTime[]; long dEntry[]; ulong dPosId[]; double dVol[];
   ArrayResize(dTicket, 0); ArrayResize(dTime, 0); ArrayResize(dEntry, 0);
   ArrayResize(dPosId, 0);  ArrayResize(dVol, 0);

   for(int i = 0; i < total; i++)
   {
      ulong dt = HistoryDealGetTicket(i);
      if(dt == 0) continue;
      if(HistoryDealGetString(dt, DEAL_SYMBOL) != g_symbol) continue;
      if(InpMagicNumber != 0 && (long)HistoryDealGetInteger(dt, DEAL_MAGIC) != InpMagicNumber) continue;
      long entryFlag = HistoryDealGetInteger(dt, DEAL_ENTRY);
      if(entryFlag != DEAL_ENTRY_IN && entryFlag != DEAL_ENTRY_OUT && entryFlag != DEAL_ENTRY_OUT_BY) continue;

      int n = ArraySize(dTicket);
      ArrayResize(dTicket, n + 1); ArrayResize(dTime, n + 1);
      ArrayResize(dEntry, n + 1);  ArrayResize(dPosId, n + 1); ArrayResize(dVol, n + 1);
      dTicket[n] = dt;
      dTime[n]   = (datetime)HistoryDealGetInteger(dt, DEAL_TIME);
      dEntry[n]  = entryFlag;
      dPosId[n]  = HistoryDealGetInteger(dt, DEAL_POSITION_ID);
      dVol[n]    = HistoryDealGetDouble(dt, DEAL_VOLUME);
   }

   int n = ArraySize(dTicket);
   if(n == 0) return;

   // Insertion sort by time (n is small enough per typical scalper history).
   for(int i = 1; i < n; i++)
   {
      ulong    tTicket = dTicket[i]; datetime tTime = dTime[i]; long tEntry = dEntry[i];
      ulong    tPos    = dPosId[i];   double   tVol  = dVol[i];
      int j = i - 1;
      while(j >= 0 && dTime[j] > tTime)
      {
         dTicket[j+1] = dTicket[j]; dTime[j+1] = dTime[j];
         dEntry[j+1]  = dEntry[j];  dPosId[j+1] = dPosId[j]; dVol[j+1] = dVol[j];
         j--;
      }
      dTicket[j+1] = tTicket; dTime[j+1] = tTime; dEntry[j+1] = tEntry;
      dPosId[j+1]  = tPos;    dVol[j+1]  = tVol;
   }

   // Walk chronologically, tracking which positions are currently open AND how
   // much volume each still has. A partial close emits a closing deal while the
   // position lives on; treating that as "closed" ended the campaign early and
   // left every later deal of that position outside its window, uncounted.
   ulong  openPosSet[]; ArrayResize(openPosSet, 0);
   double openPosVol[]; ArrayResize(openPosVol, 0);
   ulong campPosIds[]; ArrayResize(campPosIds, 0);
   datetime campStart = 0;

   for(int i = 0; i < n; i++)
   {
      ulong posId = dPosId[i];

      if(dEntry[i] == DEAL_ENTRY_IN)
      {
         if(ArraySize(openPosSet) == 0)
         {
            campStart = dTime[i];
            ArrayResize(campPosIds, 0);
         }
         bool present = false;
         for(int k = 0; k < ArraySize(openPosSet); k++)
            if(openPosSet[k] == posId) { openPosVol[k] += dVol[i]; present = true; break; }
         if(!present)
         {
            int m = ArraySize(openPosSet);
            ArrayResize(openPosSet, m + 1);
            ArrayResize(openPosVol, m + 1);
            openPosSet[m] = posId;
            openPosVol[m] = dVol[i];
         }
         bool inCamp = false;
         for(int k = 0; k < ArraySize(campPosIds); k++) if(campPosIds[k] == posId) { inCamp = true; break; }
         if(!inCamp)
         {
            int m = ArraySize(campPosIds);
            ArrayResize(campPosIds, m + 1);
            campPosIds[m] = posId;
         }
      }
      else // OUT or OUT_BY
      {
         for(int k = 0; k < ArraySize(openPosSet); k++)
         {
            if(openPosSet[k] == posId)
            {
               openPosVol[k] -= dVol[i];
               if(openPosVol[k] > 0.0000001) break;   // partial close: still open
               for(int s = k; s < ArraySize(openPosSet) - 1; s++)
               {
                  openPosSet[s] = openPosSet[s+1];
                  openPosVol[s] = openPosVol[s+1];
               }
               ArrayResize(openPosSet, ArraySize(openPosSet) - 1);
               ArrayResize(openPosVol, ArraySize(openPosVol) - 1);
               break;
            }
         }
         if(ArraySize(openPosSet) == 0)
         {
            FinalizeBackfilledCampaign(campStart, dTime[i], campPosIds);
         }
      }
   }

   Print("Analyser: history scan complete -- ", ArraySize(g_history), " campaign(s) in the store now.");
}

//+------------------------------------------------------------------+
//| Binary persistent store -- internal, not read by the desktop app. |
//| Rewritten in full on every finalize (cheap; campaign counts stay  |
//| small). Keeps history across EA restarts/terminal reboots.        |
//+------------------------------------------------------------------+
SCampaignMeta ToMeta(const SCampaign &c)
{
   SCampaignMeta m;
   m.id = c.id; m.direction = c.direction; m.volume = c.volume;
   m.realizedPl = c.realizedPl; m.maeUsd = c.maeUsd; m.mfeUsd = c.mfeUsd;
   m.plannedRiskUsd = c.plannedRiskUsd; m.startingBalance = c.startingBalance;
   m.openTime = c.openTime; m.closeTime = c.closeTime; m.legCount = c.legCount;
   // These two were added to both structs but never copied across, so every
   // restart silently dropped them and the app's equity rows went back to
   // dashes for anything already on disk.
   m.equityLow = c.equityLow; m.equityHigh = c.equityHigh;
   return m;
}

// Magic marker + version for the on-disk store. Written as the very first
// int in the file. A plain campaign count (what earlier versions of this
// EA wrote there instead) is always >= 0, so a negative value here is an
// unambiguous "this is the new, versioned format" signal -- old files
// (written before per-leg MAE/MFE existed) are still read correctly via
// the fallback path below, just without those fields, which then get
// backfilled by MigrateOldLegMaeMfe() at startup.
#define STORE_MAGIC   -20260922
#define STORE_VERSION 3

// Reads one leg written by the ORIGINAL EA (before per-leg MAE/MFE
// existed) and upgrades it to the current SLeg shape, with the new fields
// left at the "unset" sentinel for MigrateOldLegMaeMfe() to fill in.
// Reading into SLegV1 -- an exact copy of that old, smaller struct -- lets
// the compiler reconstruct the old byte layout correctly, rather than me
// having to know/guess what padding it used.
SLeg ReadLegV2(int handle)
{
   SLegV2 old;
   ZeroMemory(old);
   FileReadStruct(handle, old);
   SLeg leg;
   ZeroMemory(leg);
   leg.ticket = old.ticket; leg.posType = old.posType; leg.volume = old.volume;
   leg.entryPrice = old.entryPrice; leg.closePrice = old.closePrice;
   leg.openTime = old.openTime; leg.closeTime = old.closeTime; leg.pl = old.pl;
   leg.maeUsd = old.maeUsd; leg.mfeUsd = old.mfeUsd;
   leg.maePrice = old.maePrice; leg.mfePrice = old.mfePrice;
   leg.commission = 0; leg.swap = 0;      // not recorded back then
   return leg;
}

SLeg ReadLegV1(int handle)
{
   SLegV1 old;
   ZeroMemory(old);
   FileReadStruct(handle, old);

   SLeg leg;
   ZeroMemory(leg);
   leg.ticket     = old.ticket;
   leg.posType    = old.posType;
   leg.volume     = old.volume;
   leg.entryPrice = old.entryPrice;
   leg.closePrice = old.closePrice;
   leg.openTime   = old.openTime;
   leg.closeTime  = old.closeTime;
   leg.pl         = old.pl;
   leg.maeUsd     = LEG_MAE_MFE_UNSET;
   leg.mfeUsd     = LEG_MAE_MFE_UNSET;
   leg.maePrice   = LEG_MAE_MFE_UNSET;
   leg.mfePrice   = LEG_MAE_MFE_UNSET;
   return leg;
}

void SaveHistoryToDisk()
{
   int handle = FileOpen(g_storeFileName, FILE_WRITE | FILE_BIN);
   if(handle == INVALID_HANDLE) { Print("Analyser: failed to open store for writing: ", GetLastError()); return; }

   // The magic/version pair are written as plain ints (FileWriteInteger),
   // not part of any struct, so there's no layout ambiguity about them --
   // only the *legs* changed shape, which is what STORE_VERSION is for.
   FileWriteInteger(handle, STORE_MAGIC);
   FileWriteInteger(handle, STORE_VERSION);

   int n = ArraySize(g_history);
   FileWriteInteger(handle, n);
   for(int i = 0; i < n; i++)
   {
      SCampaignMeta meta = ToMeta(g_history[i]);
      FileWriteStruct(handle, meta);           // fixed fields only -- no dynamic array
      for(int j = 0; j < g_history[i].legCount; j++)
         FileWriteStruct(handle, g_history[i].legs[j]); // current (12-field) SLeg -- no strings/arrays -- safe
   }
   FileClose(handle);
}

void LoadHistoryFromDisk()
{
   ArrayResize(g_history, 0);
   if(!FileIsExist(g_storeFileName)) return;

   int handle = FileOpen(g_storeFileName, FILE_READ | FILE_BIN);
   if(handle == INVALID_HANDLE) return;

   // A plain campaign count (all earlier versions of this EA wrote that as
   // the very first int) is always >= 0. STORE_MAGIC is a specific large
   // negative number, so seeing it here unambiguously means "this file has
   // the version header" -- SCampaignMeta's shape hasn't changed, only
   // SLeg's has, so that's the only thing version-branching matters for.
   int firstInt = FileReadInteger(handle);
   bool versioned = (firstInt == STORE_MAGIC);
   int ver = 0;                 // 0 = the oldest, unversioned files
   int n;
   if(versioned)
   {
      ver = FileReadInteger(handle);   // NOT spare: the record shapes changed
      n   = FileReadInteger(handle);   // in 1.25, so this decides how to read
   }
   else
   {
      n = firstInt; // old, unversioned file -- this int IS the campaign count
   }

   ArrayResize(g_history, n);
   for(int i = 0; i < n; i++)
   {
      SCampaignMeta meta;
      ZeroMemory(meta);
      if(ver >= 3)
      {
         FileReadStruct(handle, meta);
      }
      else
      {
         // written before equity low/high existed: read the old shape and
         // leave those two at zero, which the app already reads as "unknown"
         SCampaignMetaV2 old;
         ZeroMemory(old);
         FileReadStruct(handle, old);
         meta.id = old.id; meta.direction = old.direction; meta.volume = old.volume;
         meta.realizedPl = old.realizedPl; meta.maeUsd = old.maeUsd; meta.mfeUsd = old.mfeUsd;
         meta.plannedRiskUsd = old.plannedRiskUsd; meta.startingBalance = old.startingBalance;
         meta.openTime = old.openTime; meta.closeTime = old.closeTime;
         meta.legCount = old.legCount;
         meta.equityLow = 0; meta.equityHigh = 0;
      }

      SCampaign c;
      ZeroMemory(c);
      c.id = meta.id; c.direction = meta.direction; c.volume = meta.volume;
      c.realizedPl = meta.realizedPl; c.maeUsd = meta.maeUsd; c.mfeUsd = meta.mfeUsd;
      c.plannedRiskUsd = meta.plannedRiskUsd; c.startingBalance = meta.startingBalance;
      c.openTime = meta.openTime; c.closeTime = meta.closeTime; c.legCount = meta.legCount;
      c.equityLow = meta.equityLow; c.equityHigh = meta.equityHigh;

      // A misread record must never reach ArrayResize: an absurd count is
      // exactly how this crashed, and stopping early keeps what did load.
      if(c.legCount < 0 || c.legCount > InpMaxLegsPerCampaign * 4)
      {
         Print("Analyser: store looks damaged at campaign ", i, " (legCount=", c.legCount,
               ") -- stopping there and keeping the ", i, " campaigns already read.");
         ArrayResize(g_history, i);
         FileClose(handle);
         return;
      }
      ArrayResize(c.legs, c.legCount);
      for(int j = 0; j < c.legCount; j++)
      {
         if(ver >= 3)       FileReadStruct(handle, c.legs[j]);  // current 14-field SLeg
         else if(versioned) c.legs[j] = ReadLegV2(handle);      // 12-field, upgraded
         else               c.legs[j] = ReadLegV1(handle);      // 8-field, upgraded
      }
      g_history[i] = c;
   }
   FileClose(handle);
}

//+------------------------------------------------------------------+
//| JSON export -- schema matches the Analyser desktop app.           |
//+------------------------------------------------------------------+
string DirLabel(int posType) { return (posType == POSITION_TYPE_BUY) ? "LONG" : "SHORT"; }
string TypeLabel(int posType) { return (posType == POSITION_TYPE_BUY) ? "BUY" : "SELL"; }

// ISO 8601 with the server's offset from UTC on the end, e.g.
// 2026-09-10T08:15:00+02:00. Without the offset the app had to read these
// as its own local time, which moved every stamp by an hour and quietly
// filed trades in the wrong session.
string TimeIso(datetime t)
{
   if(t <= 0) return "";
   string s = TimeToString(t, TIME_DATE | TIME_SECONDS);   // YYYY.MM.DD HH:MM:SS
   StringReplace(s, ".", "-");
   StringReplace(s, " ", "T");
   /* The server's offset from UTC -- but only if it is a real one.

      Under Wine, TimeGMT() can be wildly wrong: on a Mac it came back about
      43 hours out, so every record was stamped "...T10:48:03-43:36". No UTC
      offset is outside -12:00..+14:00, so Date.parse rejected the entire
      string and the app lost every clock-based figure -- the day curve, worst
      and best point, average hold -- while the date grouping kept working,
      because that compares text. A bad offset is worse than none: written
      without one, the stamp still parses and still says the right local time,
      which is what everything here is actually measured in. */
   int offSec = (int)(TimeCurrent() - TimeGMT());
   if(offSec < -12 * 3600 || offSec > 14 * 3600) return s;   // no offset at all
   string sign = (offSec < 0) ? "-" : "+";
   int a = MathAbs(offSec);
   return s + StringFormat("%s%02d:%02d", sign, a / 3600, (a % 3600) / 60);
}

// Minimal JSON string escaping -- broker/company names are normally plain
// text, but this guards against the rare one with a quote or backslash in
// it (or in a symbol/account field down the line) producing invalid JSON.
string JsonEscapeStr(string s)
{
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\n", "\\n");
   StringReplace(s, "\r", "");
   return s;
}

/* ===================== THE SHAPE OF A BASKET =====================
   MAE and MFE say how far a basket went each way, but not in which order --
   and "up fifty then down a hundred" is a different trade from "down a
   hundred then up fifty", however identical the two numbers look.

   This walks the one-minute bars between the basket opening and closing and
   works out what the floating P/L was at each of them, which is the line the
   terminal would have drawn. It runs once, when the basket is exported; the
   app stores the result for good, because a broker's one-minute history does
   not stay available for ever. */
/* The export file is rewritten every couple of seconds. Reading the
   one-minute history for every basket each time meant hundreds of CopyRates
   calls a second, which is what brought the terminal down -- each one can
   kick off a history download. So each basket is reconstructed once, the
   result is kept, and only a few new ones are attempted per export. */
int    g_pathCacheId[];
string g_pathCacheJson[];
int    g_pathBuilt = 0, g_pathPending = 0, g_pathThisPass = 0;
int    g_pathInRange = 0, g_pathTooOld = 0, g_pathNoShape = 0;

/* The after-close tail, cached beside the shape. Separate arrays rather than a
   second string on the path cache, because the two settle on different terms:
   a shape is final the moment it is built, but a tail for a basket that closed
   ten minutes ago is still growing. Caching a partial tail as though it were
   finished would freeze it at ten minutes for ever. */
int    g_tailCacheId[];
string g_tailCacheJson[];
int    g_tailBuilt = 0, g_tailPartial = 0, g_tailThisPass = 0;
int    g_tailPending = 0, g_tailGaveUp = 0;

/* How many times each basket has been asked for and come back empty-handed.
   Retrying a missing window is right -- the download needs a moment -- but
   retrying for ever is the jam that stalled 1.33 at "21 of 56": a handful of
   impossible baskets ate the whole per-export budget and everything behind
   them never got a turn. Ten tries is minutes of patience, then it settles. */
#define TAIL_MAX_TRIES 10
int g_tailTryId[];
int g_tailTryN[];

int TailTryBump(int id)
{
   for(int i = ArraySize(g_tailTryId) - 1; i >= 0; i--)
      if(g_tailTryId[i] == id) return ++g_tailTryN[i];
   int n = ArraySize(g_tailTryId);
   ArrayResize(g_tailTryId, n + 1);
   ArrayResize(g_tailTryN,  n + 1);
   g_tailTryId[n] = id;
   g_tailTryN[n]  = 1;
   return 1;
}

int TailCacheFind(int id)
{
   for(int i = ArraySize(g_tailCacheId) - 1; i >= 0; i--)
      if(g_tailCacheId[i] == id) return i;
   return -1;
}
void TailCachePut(int id, string json)
{
   int n = ArraySize(g_tailCacheId);
   ArrayResize(g_tailCacheId, n + 1);
   ArrayResize(g_tailCacheJson, n + 1);
   g_tailCacheId[n] = id;
   g_tailCacheJson[n] = json;
}

// Candles of a basket, built from the same CopyRates as its path. Kept in
// memory beside the path cache, filled while the path is reconstructed.
int    g_candCacheId[];
string g_candCacheJson[];
string g_lastCandles = "";

int CandCacheFind(int id)
{
   for(int i = ArraySize(g_candCacheId) - 1; i >= 0; i--)
      if(g_candCacheId[i] == id) return i;
   return -1;
}
void CandCachePut(int id, string json)
{
   int at = CandCacheFind(id);
   if(at >= 0){ g_candCacheJson[at] = json; return; }
   int n = ArraySize(g_candCacheId);
   ArrayResize(g_candCacheId, n + 1);
   ArrayResize(g_candCacheJson, n + 1);
   g_candCacheId[n] = id;
   g_candCacheJson[n] = json;
}

/* {"step_sec":60,"t0":"<iso>","bars":[[dt,o,h,l,c],...]}
   dt is seconds after t0, so weekend gaps need no special case. A basket
   longer than InpCandleBars minutes is merged into fewer, wider bars (first
   open, highest high, lowest low, last close) so the file stays small. */
string BarsJson(const MqlRates &rates[], int got, int k, int baseSec)
{
   int digits = (int)SymbolInfoInteger(g_symbol, SYMBOL_DIGITS);
   if(digits < 0 || digits > 8) digits = 2;
   datetime t0 = rates[0].time;
   string s = StringFormat("{\"step_sec\":%d,\"t0\":\"%s\",\"bars\":[", baseSec * k, TimeIso(t0));
   bool first = true;
   for(int i = 0; i < got; i += k)
   {
      int last = MathMin(got, i + k) - 1;
      double hi = rates[i].high, lo = rates[i].low;
      for(int j = i + 1; j <= last; j++)
      {
         if(rates[j].high > hi) hi = rates[j].high;
         if(rates[j].low  < lo) lo = rates[j].low;
      }
      if(!first) s += ",";
      first = false;
      s += StringFormat("[%d,%s,%s,%s,%s]", (int)(rates[i].time - t0),
            DoubleToString(rates[i].open, digits), DoubleToString(hi, digits),
            DoubleToString(lo, digits), DoubleToString(rates[last].close, digits));
   }
   s += "]}";
   return s;
}

string CandlesJson(const MqlRates &rates[], int got)
{
   if(InpCandleBars <= 0 || got < 2) return "";
   int k = (got + InpCandleBars - 1) / InpCandleBars;
   if(k < 1) k = 1;
   return BarsJson(rates, got, k, 60);
}

/* The other timeframes, read from MT5 itself rather than rebuilt from the
   minute bars, each with InpCandleContext bars of lead-in and lead-out, so
   M5 ... H1 in Ledger look like the same chart in MT5. A timeframe whose
   window would need more than InpCandleBars bars is left out. Written as
   "tf":{"5":{...},"15":{...}} inside the same "candles" object. */
string TfCandlesJson(const SCampaign &c)
{
   if(InpCandleBars <= 0 || InpCandleContext <= 0) return "";
   ENUM_TIMEFRAMES tfs[4] = {PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1};
   int mins[4] = {5, 15, 30, 60};
   string out = "";
   for(int q = 0; q < 4; q++)
   {
      int sec = mins[q] * 60;
      datetime from = (datetime)((long)c.openTime  - (long)InpCandleContext * sec);
      datetime to   = (datetime)((long)c.closeTime + (long)InpCandleContext * sec);
      MqlRates r[];
      ArraySetAsSeries(r, false);
      int got = CopyRates(g_symbol, tfs[q], from, to, r);
      if(got < 2 || got > InpCandleBars) continue;
      if(out != "") out += ",";
      out += StringFormat("\"%d\":", mins[q]) + BarsJson(r, got, 1, sec);
   }
   return (out == "") ? "" : ",\"tf\":{" + out + "}";
}

int PathCacheFind(int id)
{
   for(int i = ArraySize(g_pathCacheId) - 1; i >= 0; i--)
      if(g_pathCacheId[i] == id) return i;
   return -1;
}
void PathCachePut(int id, string json)
{
   int n = ArraySize(g_pathCacheId);
   ArrayResize(g_pathCacheId, n + 1);
   ArrayResize(g_pathCacheJson, n + 1);
   g_pathCacheId[n] = id;
   g_pathCacheJson[n] = json;
}


int PathFor(const SCampaign &c, double &out[])
{
   ArrayResize(out, 0);
   if(InpPathDays <= 0) return 0;
   if(c.openTime <= 0 || c.closeTime <= c.openTime) return 0;
   if(c.closeTime < TimeCurrent() - (long)InpPathDays * 86400) return 0;

   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   // The first CopyRates on a period the terminal has not downloaded yet
   // returns nothing and starts fetching in the background, so one failure
   // means "not yet", not "never". The next export picks it up.
   // Wider than the path needs only when candles are on: PathPoints keeps
   // just the minutes between open and close, so the path is unchanged.
   int pad = (InpCandleBars > 0) ? MathMax(60, InpCandlePadMin * 60) : 60;
   g_lastCandles = "";
   int got = CopyRates(g_symbol, PERIOD_M1, c.openTime - pad, c.closeTime + pad, rates);
   if(got < 2)
   {
      g_pathPending++;
      return 0;
   }
   g_lastCandles = CandlesJson(rates, got);
   if(g_lastCandles != "")
   {
      string tfPart = TfCandlesJson(c);
      if(tfPart != "") g_lastCandles = StringSubstr(g_lastCandles, 0, StringLen(g_lastCandles) - 1) + tfPart + "}";
   }
   g_pathBuilt++;
   return PathPoints(c, rates, got, out);
}

// split out so the counters above stay readable
int PathPoints(const SCampaign &c, const MqlRates &rates[], int got, double &out[])
{

   double contract = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_CONTRACT_SIZE);
   if(contract <= 0) contract = 100.0;

   double raw[];
   ArrayResize(raw, got);
   int n = 0;
   for(int i = 0; i < got; i++)
   {
      datetime t = rates[i].time;
      if(t < c.openTime || t > c.closeTime) continue;
      double pl = 0;
      // legCount is a stored field and the array is rebuilt from it; if the
      // two ever disagree, reading past the end takes the terminal down with
      // "Abnormal termination" and no other clue, so trust the array.
      int legs = MathMin(c.legCount, ArraySize(c.legs));
      for(int L = 0; L < legs; L++)
      {
         if(c.legs[L].openTime > t) continue;                 // not opened yet
         if(c.legs[L].closeTime <= t)
         {
            pl += c.legs[L].pl;                               // already banked
            continue;
         }
         double dir = (c.legs[L].posType == POSITION_TYPE_BUY) ? 1.0 : -1.0;
         pl += dir * (rates[i].close - c.legs[L].entryPrice) * c.legs[L].volume * contract;
      }
      raw[n++] = pl;
   }
   if(n < 2) return 0;
   // If every point is the same the reconstruction found nothing usable --
   // usually the one-minute history is not on this machine yet. A straight
   // line would look like a real, calm trade, which is worse than no line.
   double lo = raw[0], hi = raw[0];
   for(int i = 1; i < n; i++){ if(raw[i] < lo) lo = raw[i]; if(raw[i] > hi) hi = raw[i]; }
   if(hi - lo < 0.01) return 0;

   // thin it down to at most InpPathPoints, keeping the first and the last
   int want = (InpPathPoints < 8) ? 8 : InpPathPoints;
   if(n <= want)
   {
      ArrayResize(out, n);
      for(int i = 0; i < n; i++) out[i] = raw[i];
      return n;
   }
   ArrayResize(out, want);
   for(int i = 0; i < want; i++)
   {
      // the extreme of each slice, so a spike is never thinned away
      int from = (int)((double)i * n / want);
      int to   = (int)((double)(i + 1) * n / want);
      if(to <= from) to = from + 1;
      if(to > n) to = n;
      double worst = raw[from], best = raw[from];
      for(int k = from; k < to; k++){ if(raw[k] < worst) worst = raw[k]; if(raw[k] > best) best = raw[k]; }
      out[i] = (MathAbs(worst) > MathAbs(best)) ? worst : best;
   }
   return want;
}

/* What the basket WOULD have been worth had it stayed open.

   At the close every leg is flat, so continuing the ordinary walk would draw a
   straight line. The counterfactual is built instead: a leg that closed WITH
   the basket is carried forward at market, a leg that was closed earlier --
   deliberately, as part of the campaign -- keeps the money it banked. So the
   tail answers one question and only one: if you had not closed when you did,
   where would this have gone.

   Returns 0 points when the one-minute history is not here yet, which is a
   "try again later", not a "never". */
int TailFor(const SCampaign &c, double &out[], bool &complete)
{
   ArrayResize(out, 0);
   complete = false;
   if(InpTailMinutes <= 0) return 0;
   if(c.closeTime <= 0) return 0;

   datetime until = c.closeTime + (datetime)((long)InpTailMinutes * 60);
   // A basket that closed minutes ago has only part of its tail in existence.
   // Draw what there is, but do not let it settle as though it were finished.
   complete = (TimeCurrent() >= until);

   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int got = CopyRates(g_symbol, PERIOD_M1, c.closeTime, until, rates);
   /* -1 means "the minutes after this basket are not on this machine yet", and
      is NOT the same as "this basket cannot have a tail". CopyRates returns
      nothing and starts a download in the background the first time it is
      asked for a window the terminal has not fetched -- and the hour AFTER a
      basket is exactly the sort of window that is missing, because nothing
      else ever asked for it. Settling that as a permanent "no tail" is what
      left baskets with a chart and no dotted line, scattered at random
      through the history depending on what happened to be cached. */
   if(got < 2) return -1;

   double contract = SymbolInfoDouble(g_symbol, SYMBOL_TRADE_CONTRACT_SIZE);
   if(contract <= 0) contract = 100.0;

   double raw[];
   ArrayResize(raw, got);
   int n = 0;
   // legCount is a stored field and the array is rebuilt from it; trusting the
   // field over the array is what took the terminal down with "Abnormal
   // termination" and no other clue, so trust the array.
   int legs = MathMin(c.legCount, ArraySize(c.legs));
   for(int i = 0; i < got; i++)
   {
      datetime t = rates[i].time;
      if(t < c.closeTime || t > until) continue;
      double pl = 0;
      for(int L = 0; L < legs; L++)
      {
         if(c.legs[L].closeTime < c.closeTime)
         {
            pl += c.legs[L].pl;               // closed earlier, on purpose
            continue;
         }
         double dir = (c.legs[L].posType == POSITION_TYPE_BUY) ? 1.0 : -1.0;
         pl += dir * (rates[i].close - c.legs[L].entryPrice) * c.legs[L].volume * contract;
      }
      raw[n++] = pl;
   }
   if(n < 2) return 0;

   int want = (InpTailPoints < 8) ? 8 : InpTailPoints;
   if(n <= want)
   {
      ArrayResize(out, n);
      for(int i = 0; i < n; i++) out[i] = raw[i];
      return n;
   }
   ArrayResize(out, want);
   for(int i = 0; i < want; i++)
   {
      // the extreme of each slice, so the spike that hunted your stop and came
      // back is never the thing that gets thinned away
      int from = (int)((double)i * n / want);
      int to   = (int)((double)(i + 1) * n / want);
      if(to <= from) to = from + 1;
      if(to > n) to = n;
      double worst = raw[from], best = raw[from];
      for(int k = from; k < to; k++){ if(raw[k] < worst) worst = raw[k]; if(raw[k] > best) best = raw[k]; }
      out[i] = (MathAbs(worst) > MathAbs(best)) ? worst : best;
   }
   return want;
}

string TailJson(const SCampaign &c)
{
   if(InpTailMinutes <= 0) return "null";
   int at = TailCacheFind(c.id);
   if(at >= 0) return g_tailCacheJson[at];        // settled, never redone

   // Only baskets whose shape was worth building get a tail, and only inside
   // the same window: outside it the one-minute history is gone anyway.
   if(c.closeTime <= 0) return "null";
   if(InpPathDays > 0 && c.closeTime < TimeCurrent() - (long)InpPathDays * 86400)
   {
      TailCachePut(c.id, "null");
      return "null";
   }

   /* A few per export and no more. Every uncached basket here costs a
      CopyRates, and CopyRates can kick off a history download: doing it for
      every basket on every two-second export is the storm that brought the
      terminal down at 1.27. The sweep finishes a minute later instead, and
      the terminal stays usable throughout. */
   if(g_tailThisPass >= MathMax(1, InpPathPerPass)) return "null";
   g_tailThisPass++;

   double pts[];
   bool complete = false;
   int n = TailFor(c, pts, complete);
   if(n < 0)
   {
      // The minutes after this basket are still being fetched. Ask again next
      // export; do NOT remember a refusal, or it becomes permanent -- but do
      // stop asking eventually, so one unfetchable window cannot hold up the
      // whole sweep.
      if(TailTryBump(c.id) >= TAIL_MAX_TRIES){ g_tailGaveUp++; TailCachePut(c.id, "null"); }
      else                                     g_tailPending++;
      return "null";
   }
   if(n < 2)
   {
      // History here, but nothing drawable: this basket can never have a tail.
      if(g_m1Ready && complete) TailCachePut(c.id, "null");
      return "null";
   }

   double seconds = (double)(InpTailMinutes * 60);
   string s = StringFormat("{\"step_sec\":%.1f,\"minutes\":%d,\"pl\":[",
                           seconds / (n - 1), InpTailMinutes);
   for(int i = 0; i < n; i++)
   {
      if(i > 0) s += ",";
      s += StringFormat("%.2f", pts[i]);
   }
   s += "]}";

   if(complete){ g_tailBuilt++; TailCachePut(c.id, s); }
   else           g_tailPartial++;    // still growing: redo it next time
   return s;
}

string PathJson(const SCampaign &c)
{
   // Counted for every basket, cached or not, so the progress line reads
   // "21 of 77" and the total stops moving. Counting only the ones still
   // waiting made the denominator shrink as work got done, which looked
   // like the job going backwards.
   bool inWindow = (InpPathDays > 0 && c.closeTime > 0
                    && c.closeTime >= TimeCurrent() - (long)InpPathDays * 86400);
   if(inWindow) g_pathInRange++; else g_pathTooOld++;

   int at = PathCacheFind(c.id);
   if(at >= 0)
   {
      if(inWindow && g_pathCacheJson[at] == "null") g_pathNoShape++;
      return g_pathCacheJson[at];                 // already settled, never redo it
   }
   if(!inWindow){ PathCachePut(c.id, "null"); return "null"; }

   // only a few attempts per export, so a sweep of hundreds of baskets is
   // spread over a minute or two instead of stalling the terminal
   if(g_pathThisPass >= MathMax(1, InpPathPerPass)) return "null";
   g_pathThisPass++;

   double pts[];
   int n = PathFor(c, pts);
   if(g_lastCandles != "") CandCachePut(c.id, g_lastCandles);
   if(n < 2)
   {
      /* Nothing usable. Two very different reasons:
         - the one-minute history is not here yet, so try again later
         - the history IS here and this basket simply cannot make a line:
           it opened and closed inside one minute, or never moved.
         Not telling these apart is what jammed the queue: a handful of
         impossible baskets were retried for ever and used up the whole
         per-export budget, so everything behind them never got a turn. */
      if(g_m1Ready){ g_pathNoShape++; PathCachePut(c.id, "null"); }
      return "null";
   }
   double seconds = (double)(c.closeTime - c.openTime);
   string s = StringFormat("{\"step_sec\":%.1f,\"pl\":[", seconds / (n - 1));
   for(int i = 0; i < n; i++)
   {
      if(i > 0) s += ",";
      s += StringFormat("%.2f", pts[i]);
   }
   s += "]}";
   PathCachePut(c.id, s);
   return s;
}

string CampaignToJson(const SCampaign &c, bool inProgress)
{
   string s = "{";
   s += StringFormat("\"id\":\"C-%d\",", c.id);
   s += StringFormat("\"direction\":\"%s\",", DirLabel(c.direction));
   s += StringFormat("\"volume\":%.2f,", c.volume);
   s += StringFormat("\"realized_pl_usd\":%.2f,", c.realizedPl);
   s += StringFormat("\"planned_risk_r_usd\":%.2f,", c.plannedRiskUsd);
   s += StringFormat("\"basket_mae_usd\":%.2f,", c.maeUsd);
   s += StringFormat("\"basket_mfe_usd\":%.2f,", c.mfeUsd);
   s += StringFormat("\"starting_balance\":%.2f,", c.startingBalance);
   // Zero means a campaign saved before this EA recorded equity; null keeps
   // the app from drawing a drawdown down to nothing.
   s += StringFormat("\"equity_low_usd\":%s,",
         (c.equityLow  > 0) ? StringFormat("%.2f", c.equityLow)  : "null");
   s += StringFormat("\"equity_high_usd\":%s,",
         (c.equityHigh > 0) ? StringFormat("%.2f", c.equityHigh) : "null");
   // The basket's own path, minute by minute, thinned to a handful of points.
   s += StringFormat("\"path\":%s,", inProgress ? "null" : PathJson(c));
   // The candles around the basket, for the chart view (new in 1.37)
   {
      int ci = inProgress ? -1 : CandCacheFind(c.id);
      s += StringFormat("\"candles\":%s,", ci >= 0 ? g_candCacheJson[ci] : "null");
   }
   // ... and what the market did for an hour after you were out of it
   s += StringFormat("\"tail\":%s,", inProgress ? "null" : TailJson(c));
   s += StringFormat("\"open_time\":\"%s\",", TimeIso(c.openTime));
   s += StringFormat("\"close_time\":\"%s\",", inProgress ? "" : TimeIso(c.closeTime));
   s += "\"legs\":[";
   for(int i = 0; i < c.legCount; i++)
   {
      if(i > 0) s += ",";
      s += "{";
      s += StringFormat("\"ticket\":%I64u,", c.legs[i].ticket);
      s += StringFormat("\"type\":\"%s\",", TypeLabel(c.legs[i].posType));
      s += StringFormat("\"volume\":%.2f,", c.legs[i].volume);
      s += StringFormat("\"entry_price\":%.2f,", c.legs[i].entryPrice);
      s += StringFormat("\"close_price\":%.2f,", c.legs[i].closePrice);
      s += StringFormat("\"open_time\":\"%s\",", TimeIso(c.legs[i].openTime));
      s += StringFormat("\"close_time\":\"%s\",", TimeIso(c.legs[i].closeTime));
      s += StringFormat("\"pl_usd\":%.2f,", c.legs[i].pl);
      // Per-leg MAE/MFE -- omitted (not 0) if genuinely never computed, so
      // the app can tell "no data" apart from "never moved".
      bool legMaeMfeKnown = (c.legs[i].maeUsd != LEG_MAE_MFE_UNSET);
      s += StringFormat("\"mae_usd\":%s,",   legMaeMfeKnown ? StringFormat("%.2f", c.legs[i].maeUsd)   : "null");
      s += StringFormat("\"mfe_usd\":%s,",   legMaeMfeKnown ? StringFormat("%.2f", c.legs[i].mfeUsd)   : "null");
      s += StringFormat("\"mae_price\":%s,", legMaeMfeKnown ? StringFormat("%.2f", c.legs[i].maePrice) : "null");
      s += StringFormat("\"mfe_price\":%s,", legMaeMfeKnown ? StringFormat("%.2f", c.legs[i].mfePrice) : "null");
      s += StringFormat("\"commission_usd\":%.2f,", c.legs[i].commission);
      s += StringFormat("\"swap_usd\":%.2f",        c.legs[i].swap);
      s += "}";
   }
   s += "]}";
   return s;
}

// Every deposit and withdrawal on the account, newest history first. These
// are balance deals -- they belong to no campaign, which is why they were
// skipped until now, and why "return" could never be measured properly.
string BalanceOpsJson()
{
   if(!HistorySelect(0, TimeCurrent())) return "[]";
   string s = "[";
   int total = HistoryDealsTotal(), written = 0;
   for(int i = 0; i < total; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0) continue;
      long type = HistoryDealGetInteger(ticket, DEAL_TYPE);
      if(type != DEAL_TYPE_BALANCE && type != DEAL_TYPE_CREDIT) continue;
      double amount = HistoryDealGetDouble(ticket, DEAL_PROFIT);
      if(amount == 0) continue;
      datetime when = (datetime)HistoryDealGetInteger(ticket, DEAL_TIME);
      if(written > 0) s += ",";
      s += StringFormat("{\"time\":\"%s\",\"amount_usd\":%.2f,\"kind\":\"%s\"}",
            TimeIso(when), amount,
            (type == DEAL_TYPE_CREDIT) ? "credit" : (amount > 0 ? "deposit" : "withdrawal"));
      written++;
   }
   s += "]";
   return s;
}

void ExportJson()
{
   g_pathThisPass = 0;                      // this export's budget
   g_tailThisPass = 0;                      // the tail has its own, same size
   g_pathBuilt = 0; g_pathPending = 0;      // counted fresh for this export
   g_pathInRange = 0; g_pathTooOld = 0; g_pathNoShape = 0;
   string json = "{";
   json += StringFormat("\"account\":{\"starting_balance\":%.2f,\"currency\":\"USD\",\"login\":%I64d,\"broker\":\"%s\",",
                         AccountInfoDouble(ACCOUNT_BALANCE), g_accountLogin, JsonEscapeStr(g_accountBroker));
   json += StringFormat("\"equity\":%.2f,\"balance\":%.2f,\"server_utc_offset_sec\":%d},",
                         AccountInfoDouble(ACCOUNT_EQUITY), AccountInfoDouble(ACCOUNT_BALANCE),
                         (int)(TimeCurrent() - TimeGMT()));
   json += StringFormat("\"balance_ops\":%s,", BalanceOpsJson());
   json += "\"campaigns\":[";

   int n = ArraySize(g_history);
   for(int i = 0; i < n; i++)
   {
      if(i > 0) json += ",";
      json += CampaignToJson(g_history[i], false);
   }

   if(g_active)
   {
      if(n > 0) json += ",";
      // For an in-progress campaign, "realized" isn't known yet -- report
      // the current floating P/L so the app has something sensible to show.
      SCampaign live = g_current;
      int oc; double ov; int ft;
      live.realizedPl = FloatingBasketPL(oc, ov, ft);
      json += CampaignToJson(live, true);
   }

   // How the shape reconstruction went this round, so the app can say whether
   // it is waiting on the terminal's one-minute history rather than leaving
   // the user to guess why no curve has appeared.
   int done = 0;
   for(int i = 0; i < ArraySize(g_pathCacheJson); i++)
      if(g_pathCacheJson[i] != "null") done++;
   int tailDone = 0;
   for(int i = 0; i < ArraySize(g_tailCacheJson); i++)
      if(g_tailCacheJson[i] != "null") tailDone++;
   json += StringFormat("],\"paths\":{\"built\":%d,\"pending\":%d,\"days\":%d,\"done\":%d,"
                        "\"tail_minutes\":%d,\"tail_done\":%d}}",
                        g_pathBuilt, g_pathPending, InpPathDays, done,
                        InpTailMinutes, tailDone);

   // Say enough to tell the four possible reasons apart: switched off, every
   // basket older than the window, the terminal still fetching its one-minute
   // history, or genuinely finished. Printed when the number moves, and once
   // every thirty seconds while there is still work left to do.
   static int lastDone = -1, quiet = 0;
   int total = ArraySize(g_history);
   bool work = (g_pathInRange > 0) && (done < g_pathInRange);
   quiet++;
   if(done != lastDone || (work && quiet >= 15))
   {
      lastDone = done; quiet = 0;
      if(InpPathDays <= 0)
         Print("Analyser: basket shapes are OFF (InpPathDays=0) -- set it to 45 to switch them on");
      else if(g_pathInRange == 0)
         Print("Analyser: basket shapes -- none of the ", total, " baskets closed in the last ",
               InpPathDays, " days, so there is nothing to reconstruct. Raise InpPathDays.");
      else if(done + g_pathNoShape >= g_pathInRange)
         Print("Analyser: basket shapes DONE -- ", done, " of ", g_pathInRange,
               " baskets in the last ", InpPathDays, " days",
               (g_pathNoShape > 0 ? StringFormat(" (%d too short to draw)", g_pathNoShape) : ""),
               " · ", g_pathTooOld, " older, not needed");
      else
         Print("Analyser: basket shapes ", done, " of ", g_pathInRange,
               " ... (", g_pathTooOld, " older than ", InpPathDays, " days)");

      // The tail on its own line: it is the new thing, and a number that moves
      // is the only way to tell "working" from "silently doing nothing".
      if(InpTailMinutes <= 0)
         Print("Analyser: after-close tails are OFF (InpTailMinutes=0)");
      else
         Print("Analyser: after-close tails ", tailDone, " of ", g_pathInRange,
               " · ", InpTailMinutes, " min each",
               (g_tailPartial > 0
                  ? StringFormat(" (%d still too fresh to finish)", g_tailPartial)
                  : ""),
               (g_tailPending > 0
                  ? StringFormat(" (%d waiting on history)", g_tailPending)
                  : ""),
               (g_tailGaveUp > 0
                  ? StringFormat(" (%d gave up, no history for those minutes)", g_tailGaveUp)
                  : ""));
      g_tailPartial = 0; g_tailPending = 0;   // counted per report, not for ever
   }

   int handle = FileOpen(g_exportFileName, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(handle == INVALID_HANDLE) { Print("Analyser: failed to write export file: ", GetLastError()); return; }
   FileWriteString(handle, json);
   FileClose(handle);
}
//+------------------------------------------------------------------+
