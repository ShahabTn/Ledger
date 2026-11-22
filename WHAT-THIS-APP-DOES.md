# Ledger XAU — what this application does

A personal trading journal for gold (XAUUSD). It records the user's own
trades, chart screenshots and notes, and keeps them in sync between the
user's own two computers via the user's own private cloud storage.

This document exists so that anyone inspecting network traffic or installed
software can see, without having to ask, exactly what the application reads,
what it sends, and where.

---

## Network destinations

The application contacts exactly three hosts. There are no others anywhere in
its source code.

| Host | Purpose | Direction |
|---|---|---|
| `api.infomaniak.com` | The user's private kDrive storage — uploads and downloads the journal files | both |
| `nfs.faireconomy.media` | Public economic calendar (news release times) | download only |
| `cdn-nfs.faireconomy.media` | Same, content delivery mirror | download only |

The two `faireconomy.media` hosts serve a public, freely available economic
calendar. Nothing is ever sent to them; the application only reads.

All traffic is ordinary HTTPS on port 443.

## What is transferred

Only these, and only to the user's own kDrive account:

- `ledger_W.json` / `ledger_M.json` / `ledger_U.json` — the journal itself:
  trade dates, entry and exit prices, profit and loss, tags, personal notes
- Chart screenshots the user captured from TradingView (`.png`, `.jpg`)
- Monthly archive copies of the above

Nothing else. No documents, no e-mail, no address books, no browser data, no
system information, no telemetry, no analytics, no crash reporting.

## What the application can read on disk

The user picks one folder. The application reads and writes **only inside
that folder**, plus one or two folders the user explicitly selects as the
place where TradingView saves its screenshots.

This is enforced in code, not merely by convention: every file path is
resolved and checked against the chosen folder, and any path that would lead
outside it is refused. The same check rejects relative paths such as
`../../Documents`.

The application has no file browser, no disk scan, no search function and no
way to reach a path the user has not selected.

## Transfer log

Every single outbound transfer is appended to `transfer-log.txt` inside the
user's chosen folder, in plain text:

```
2026-08-08 11:10:29  UPLOAD  ledger_W_2026-08-07_1030.zip  4096 bytes  -> kDrive 1935380/dir 34208
2026-08-08 11:12:04  DOWNLOAD  file id 34255  318402 bytes  <- kDrive
2026-08-08 11:12:06  DELETE  file id 34240  in kDrive
```

The log is never transmitted anywhere. It exists so the complete history of
what left the machine can be produced on request.

## Credentials

Access to the user's kDrive uses a personal API token issued by the user's
own Infomaniak account. It is stored locally in the application's settings
file and is sent only to `api.infomaniak.com`.

## Source code

The application is a local Electron program. Its entire source is three
readable text files — `main.js`, `preload.js` and `src/index.html` — and can
be inspected in full at any time.
