# The Questions tab — set aside, not deleted

Replaced by the **TP Manager** tab on 14 November 2026.

**Your questions were not deleted.** They are still saved, still written to the
ledger file, and still synced between your computers exactly as before. Only the
tab that showed them is gone. Nothing needs to be recovered — turning the tab
back on makes them all visible again.

## What is still in the app

All of this is untouched inside `src/index.html`:

- the `questions` array, `saveQuestions()`, and the entry in `ledgerPayload()`
  that writes them to the ledger file
- the merge and tombstone handling, so syncing keeps working
- `renderQuestions()`, `editQuestion()`, `openQuestionModal()` and the
  arrow-key navigation
- all thirteen text labels (`qTitle`, `qSaveBtn`, …) in English, German and
  Persian
- the question styling

`renderQuestions()` now returns immediately when it cannot find its list on the
page, so nothing breaks while the tab is away.

## What was taken out

| File here | Was in `src/index.html` |
|---|---|
| `tab-button.html` | the tab button, in the row at the top |
| `panel-markup.html` | the whole panel, between the Forecast and Calendar panels |

## Turning it back on

1. Put the line from `tab-button.html` back into the tab row in
   `src/index.html`, next to the other tabs.
2. Put the contents of `panel-markup.html` back between the Forecast panel
   (`panel-forecast`) and the Calendar panel (`panel-calendar`).
3. In the tab-switch handler, add back:
   `if(tb.dataset.tab==='questions') renderQuestions();`

Nothing else is needed. The functions, the labels and the data are all still
there.

If you would rather have both tabs, keep the TP Manager tab as it is and simply
add these back alongside it — they do not collide.
