# Changelog

I keep the changes for each Tradebook release here.

To update, open Obsidian's Settings → Community plugins, check for updates and update Tradebook. Back up your vault before updating.

## [1.1.4] - 2026-12-20

### Improved

- Privacy turns every dollar amount into four dots, on every page: Home and its calendar, the trade log
  and its ledger, the trade page, the accounts and the dialogs. It is a mask now, not a blur, because a
  blurred figure can be recovered and it came back the moment the pointer passed over it. Points, R,
  prices, contracts and counts stay readable, and the eye at the foot of the sidebar turns it on in one
  click.
- NinjaTrader Web imports work end to end: the orders export and the account's cost history are both
  read, and I checked it against a real export.
- The export is the page you reviewed, not a card: your figures across the top, Execution & Risk, your
  review with its coloured psychology and mistake tags, the prints you tick, and every fill in its own
  card at the foot. One quality, no size switch, and money stays masked in the picture unless you tick
  it.
- Escape now closes every panel it should: the Add account wizard, the account settings page and the
  linked accounts list each answered only to their small ✕ before. On a trade, the back thumb button on
  a mouse returns to the trade log, the date picker keeps your place after you pick a day, and the left
  and right arrows no longer flip a trade page you cannot see.

### Fixed

- One cost, counted once. Commission and fees are one bill and the product now says so, and the Costs
  card on Home shows one ring and one line. A trade with either one recorded is costed, not missing
  fees, and the warning only appears when nothing is recorded. It says best case, never floor, which
  was backwards.
- Two fills in the same second are two fees. An imported cash history stamps four lines per fill with
  the same second, and the second fill's lines used to be read as the first one seen again, so costs
  came out short.
- Clearing the Print Queue can no longer take a print a trade still uses. It used to decide ownership
  from a list that came back empty whenever the journal folder was not readable yet, and an empty list
  read as "no trade needs this". On 18 December that emptied 120 files, 54 of them still named by
  trades. Now the check refuses to run at all when it cannot read the journal, a cleared print is moved
  into the journal's own set-aside folder instead of being destroyed, and a copy of the notes is taken
  before anything leaves the queue.

## [1.1.3] - 2026-12-08

### Added

- Update Notes: every update now opens a page that says what changed, over the vault, once. It stays
  reachable in Settings → Advanced and in the command palette, and an update that changes a result
  you may already have imported opens it by itself — this one does, because 1.1.2 skipped Replay
  trades that carried a commission.
- If you skipped several versions, the older release notes sit behind one "Previous versions" line
  instead of being left out.

### Changed

- Home: the calendar shows a neighbouring month's day when it traded — faded, with its
  result, a hover card and a click through to that day — and the week column totals the
  whole row, so the week that crosses a month boundary reads one number in both months.
  The week column now numbers the week of the year (49, 50…) instead of counting weeks
  inside the month, so the same week is not "week 5" in one month and "week 1" in the next.
  An empty day now answers "No trades" instead of nothing, and a day cell opens from the
  keyboard with its date and result read out.

- Settings opens as six cards — you, your journal, new trades, look, copies and advanced — all closed
  when the page opens, one open at a time, and the one you open sits in the middle of the pane.
- Settings, tidied: **Open Home on startup**
  and **Open pages in** moved to Look, where you look for how the app opens; the default contract is one
  picker with **Off** first instead of a switch that made a second row appear; re-entry sits with
  **New trades**; the mistake chips and psychology tags fold behind one **Review vocabulary** line
  (every tag in the library, counted); the import tools are one heading and the repair tools another, and diagnostics is a row
  instead of a paragraph.
- Advanced: the **Broker account names** screen is gone. An import already binds the name in the file to
  the account of the same name, so the screen was a repair for a problem most traders never meet.
- Copies: the two blocks of explanation are two sentences now — a snapshot dies with the vault, a backup
  file is the copy you keep elsewhere and it carries no chart images.
- Copies: the journal now keeps a snapshot of itself inside the vault — one a day, taken when Obsidian
  opens, and one before an update replaces the settings file. Up to 7 daily, 4 weekly and 6 monthly
  are kept inside a size budget, and the two newest are never deleted.
- The actions that remove or replace something ask in the plugin's own window, with the safe choice
  first and focused and Escape cancelling, instead of the system's own confirm box.

### Fixed

- Replay import records the commission the report states, and checks its Net P&L against the
  gross before saving. A trade whose commission cannot be read is left out and counted in the
  receipt instead of being dropped without a word.
- Replay import reads the Signal column for the exit reason and the entry type, so a bracket
  stop and a limit entry are labelled as the report labels them.
- Print: both print surfaces resolve the same way and give the same message when a note cannot
  be found. With two prints where the first is missing, the trade pop-up now shows the one that
  exists instead of reporting "Print not found" for a trade Trade Detail displays.
- Home: a saved tile whose old name needed two renames is no longer dropped when the page
  loads.
- Home: the Payouts card follows the account selection on the page instead of showing every
  account while the rest of the page is filtered.
- Home: the Payouts card headlines what was **paid**. A payout still marked "requested" used to be
  counted in that figure as if the money had arrived; it is now reported beside it as requested,
  not received.
- Manual Trade: a trade with two or more exits is held to the same contract rule as a single-exit
  trade. It used to be saved with no P&L at all — still in the ledger, missing from Home, search and
  every total.
- Manual Trade: a contract the journal cannot price is refused with the reason. It used to be
  saved without a P&L and then disappear from Home, search and every total.
- Streaks and tilt: a decision copied to several accounts counts once, not once per account.
- Accounts: the tag badge keeps its contrast in light mode.
- R shows on every trade that has a risk, in the same place and the same shape everywhere: no
  markers, no messages, one look. A stop that came from the risk rule still defines the risk the row
  shows, and the ratio is worked out the same way as any other. The ledger and every average keep
  counting only stops a trade records.
- The account card and Home read one financial population, so the same journal no longer shows
  two different Net, win rate or profit factor figures. A decision copied to several accounts
  counts once as a decision, and each account's own money still adds up in the total.
- A trade closed in part counts the money it realized, on every surface, instead of being left
  out of Net while it sits in the table.
- "Why did I close?" offers short answers — Stop hit, Target hit, Breakeven, Trailing stop, Thesis
  invalid, Session ended, News / context, Risk changed, Forced close, Mixed, Other — instead of
  long compound names. What your notes store does not change.
- A tag that contains a comma or a quote keeps its text when the note is saved and read
  back, instead of being split into two tags or losing the quotes.
- A stop you type in Trade Detail is recorded as yours, not as a stop the broker filed.
- A cost the broker confirmed as zero stays confirmed when the vault is reopened, instead of
  reading as a missing cost.
- Correcting an execution that closes after midnight moves the trade's exit date with it, so the
  note no longer says one day while its own timestamp says another.
- The calendar no longer shows "-1", "0" or "32" in the cells that belong to the neighbouring
  month.
- Home: with weekends hidden, a week that starts on Sunday no longer loses its Friday — the day is
  drawn with its result, and the week column counts it.
- Replay import: a trade whose reported Net sits one cent away from the journal's arithmetic is
  imported instead of held. That gap comes from rounding a sub-cent tick (ZN, ZF, ZT), not from a
  wrong trade; a real mismatch is still held.
- Import: a renamed file dropped into a batch that also holds a readable file is named in the
  preview, instead of silently contributing nothing.
- Light mode reaches the trade modal and the confirm dialogs. They mount outside the app shell,
  so they were still painted with the dark palette's greys on a white panel.
- A new account with no ratio yet reads a dash for profit factor on its card and on its page,
  instead of reading as a perfect record on one of them.
- The Trade Log session filter no longer offers RTH, which matched nothing, and its off-hours
  option is named for the window it actually filters.
- Import: a TradingView Replay file whose name no longer says which market it is now says exactly
  that, and offers a contract picker. TradingView writes the contract only into the generated
  filename, so a renamed file is valid but anonymous — it is no longer reported as "no trades
  recognised".
- Import: a position still open at the end of the file is counted in contracts, not in rows. One
  unmatched 3-contract fill reads "3 contracts still open" instead of "1 fill not paired"; two accounts
  holding three each read six. The trade stays open and is finished in the execution editor.
- Only contracts this journal prices can be imported or added by hand. A trade on any other
  symbol is refused and named, instead of being recorded with a risk and P&L worked out from a
  $1-a-point stand-in. Ask for a contract and it can be added.
- Keyboard: the main navigation rail shows a focus ring, so Tab always tells you which page
  you are on, in both light and dark mode.
- Keyboard: the menus that open from a click — Columns, Filters, the account Group-by, the colour
  palette, the sidebar search scope — now take the keyboard when they open, close on Escape, hand it
  back to the button that opened them, and report whether they are open.
- Keyboard: picking a value in a menu no longer drops the keyboard on the page when the view
  redraws underneath it; focus returns to the menu or to the control the caller names.
- Keyboard: a trade row, an account tile and the import drop zone open with Enter or Space, not
  only with a click.
- Trade Detail: the arrow keys no longer jump to another trade while you are typing a review or
  the annotation box, and no longer fight a modifier shortcut such as Ctrl+←. Inside a row of tag
  chips they walk the chips and stop at the ends, instead of leaving the trade.
- Trade Detail's headline points are labelled "Max points". The number is the furthest exit, as
  designed, but beside the ledger's realized total it read as a contradiction.
- Import: a file whose every trade is on a contract this journal does not price says exactly that,
  names the contracts, and writes nothing — instead of reporting "no trades recognised" over a
  file that was read perfectly well.
- Print queue: "Clear previous days" can no longer delete a print that a trade note still
  references, even when the print-group sidecars are missing (as they are after a restore).
- Snapshots: the check no longer adds the journal folder twice, so images that were in the vault are
  no longer reported as missing.
- Snapshots: an older copy that named a print without its folder finds the file when one file has
  that name, instead of saying the image is gone.
- Startup: a settings file that cannot be read no longer stops the journal from opening. It starts
  from defaults, keeps the damaged file beside it and says where, so the accounts can be recovered
  from it instead of from an error message.
- Updates keep the settings file they replace: before a new version changes it, the previous
  `data.json` is copied to `data.pre-update-<version>.json`.
- Backup: the file is written to a temporary name, read back, then renamed, so a failed write can
  no longer leave a truncated file under the good name; a second export on the same day no longer
  replaces the first, and the older exports are pruned by count.
- Restore: the whole backup file is checked before anything is applied — the notes list, every path
  inside your journal folder, and duplicates. A corrupt or partial file can no longer replace your
  accounts and payouts and then report that the restore failed, and a note that cannot be written
  leaves your settings exactly as they were.
- Backup: an export stops and names the file if any note cannot be read or comes back empty, and the
  written file is read back before it is kept — so a backup that says it holds your journal does.
- Notes: a tag list that Obsidian's own Properties pane wrote one-per-line is replaced whole, and a
  tag containing a comma, a quote or a line break survives the save and the reload.
- Restore: if you ticked "Put my settings back too" and the restore stopped before the last note,
  the result now says your settings were left alone, instead of dropping that half of the request.
- Copies: when the newest snapshot cannot be opened, the Settings row says it is damaged and dates
  the copy the restore screen will actually open, instead of naming a file nobody uses.
- The trade pop-up reads the same money as Trade Detail: "Net P&L" when costs are recorded and
  "Gross P&L" with a line saying so when they are not, instead of a bare "P&L" over a gross figure.
  Its Costs chip reads a dash rather than $0.00 when nothing was recorded, and its Qty chip reads a
  dash rather than "NaN" on a note with no quantity.
- The trade pop-up saves what you typed before it closes — cross, Escape or a click outside — and
  Escape now closes it at all. It announces itself as a dialog, and rating a trade keeps the focus on
  the star you pressed.
- Add Trade keeps your place: picking an account, a contract or a strategy rebuilds the form below
  it, and that used to drop focus to the page — naming an account meant Tabbing back in from the top.
- Trade Log: opening a trade and coming back leaves you on the row you clicked, at the offset you
  were reading, instead of at the top of the list.
- Copy trading: "delete copies" keeps a reconstructed leg that was already merged into the broker's
  fill. It is the only record of what the journal modelled before the fill arrived.
- Copy trading: a reconstructed leg carrying "not reviewed" no longer adds a line claiming the review
  came from it, and accepting a corrected match now updates the copy ratio instead of keeping the
  first one.
- Copy trading: accepting a matched copier fill merges the reconstructed copy into the real note as
  the note stands at that moment, in one write. A note edited while the merge ran — by sync, another
  pane, the trade pop-up — used to have its sentence, tag or print replaced by the older text, with
  no warning.
- Home: the grid re-fits when the pane narrows instead of pushing its right-hand cards past the
  edge with nothing to scroll.
- Light mode: the quiet grey text reaches AA contrast, the calendar arrows are legible, and the
  tooltips, date picker and price editor get the page's own ramp instead of the host's washed-out one.
- Period chips, the Breakdown and Psychology tabs, and the Trade Log search field are 33px tall, so
  they can be hit on a trackpad and on a tablet.
- Money reads one way across a widget: the calendar cell and its own tooltip agree, a treemap tile
  no longer rounds to "$2.3K" while the row beside it shows the figure, and break-even reads
  "+$0.00" everywhere.
- Trade Log: the search field can be clicked again. A transparent hit-area pad was painted over it
  and swallowed every click.
- Trade Log: a short search word now looks at the contract, the account and the strategy — not at the
  prose of every note. Typing "ES" returns MES and ES instead of a Nasdaq trade whose review happened
  to contain the letters.
- Trade Log: the table is one Tab stop and the arrow keys walk it — ↑ ↓, Home and End, Enter
  opens — instead of Tab stopping on every row and every button inside it.
- Command palette: the commands are named with the words you would search for — "Add trade",
  "Go to trade…", "Open account…", "Import trades (CSV or XLSX)" — so a keyboard path can be found
  on Ctrl+P and bound to a key of your own. No default hotkeys are assigned.

## [1.1.2] - 2026-11-27

This update adds a second import source, corrections for recorded executions, and a review
pass across Home, Trade Detail and the trade card.

### Added

- TradingView Replay import. Bring in a Replay trade list, check the preview and then save it. Replay trades carry the TradingView Replay account label and stay separate from your live and broker records. The file's commission and net P&L are held for review rather than applied, and a group that is not one entry and one exit is left out and counted instead of being guessed at.
- Execution editing in Trade Detail. Correct the recorded executions of a trade that is not a copied leg and not a reconstructed model, with a manual editor for each price and time. The executions that were replaced are kept in the note as the original record, so a recorded fact is amended rather than overwritten.
- R (MAX) beside the realized R on Trade Detail and on the trade card: the furthest executed exit measured against that trade's own recorded initial risk. When a trade records no initial risk, both R values read as a dash rather than a number derived from an assumed stop.
- Keyboard and screen-reader support in Home and Focus. Metric and Focus elements are reachable with Tab and describe themselves, and the Focus card keeps its gap rows usable on a short card.

### Improved

- Home labels say what they count. The metric labels no longer carry their (decision) suffixes, and the Without stop tooltip matches the row it belongs to.
- A Replay time that cannot be resolved to an instant is no longer given a date, hour or session it does not have. Those trades stay out of the day, hour and session figures instead of landing on a plausible one.
- Renaming keeps a print family together, for the legacy single screenshot field and for the structured screenshot list.
- Light mode. Text, status colours and backgrounds are corrected across Home, Trade Detail, the trade add and time pickers, accounts and the import screens, so the same information stays readable on a light background.

### Fixed

- Notes written by an earlier version keep their reflection text, their own frontmatter keys, their screenshots and their links when the trade is edited, corrected or renamed.
- A save whose write reports an error after the file has already landed is confirmed instead of reported as failed, so a retry cannot leave a duplicate note beside it.
- A screenshot block written as blank-separated entries is read back correctly, so the screenshots after the first are no longer dropped on the next save.
- Screenshot lookup uses one shared resolver in Trade Detail, the trade card and the trade table, so a legacy link and a structured entry resolve the same way.

## [1.1.1] - 2026-11-06

### Fixed

- Keep the Trade Detail review position after a refresh.
- Lay out Trade Review screenshots without crowding or overlap.
- Update screenshot references when the matching files are renamed, including structured screenshot lists.
- Display Trade Detail dates using the selected Settings format. The stored trade date is unchanged.

## [1.1.0] - 2026-11-06

This update focuses on collecting screenshots, recording trades and reviewing them afterwards.

### Added

- Print Queue: collect chart screenshots in saved groups, then attach them to the matching trade in Trade Detail. You can capture charts during the session even if you haven't added or imported the trade yet.
- Per Trade Review: review each trade with reflection fields, strategy selection and a self-rating. Review status can follow the review checklist, or you can mark a trade as reviewed manually.
- Multiple exits for manual trades: record each partial exit with its own contract quantity, price and time. Tradebook calculates the weighted totals from the recorded fills and labels exits as TP, SL or BE automatically.

### Improved

- Trade Log: filter by strategy and review status, search reflection text and select trades from the current view.
- Deletion preview: see which generated copies will be removed when deleting a base trade. Separately imported actual fills are not removed with those copies.
- Getting started: updated the README with clearer instructions and a link to the walkthrough video.

### Fixed

- Invalid execution numbers are rejected instead of being converted into misleading prices, quantities or results.
- TradeSea imports recognise supported headers regardless of capitalisation.
- Import checks retain the existing symbol, P&L and timestamp protections. TradeSea imports remain limited to one export per batch, and unsupported date or timezone formats are rejected rather than guessed.
- Order text containing quotes or backslashes is saved correctly in trade notes.
- Valid zero entry and exit prices display as `0` instead of appearing missing.
- Execution summaries stay based on actual fills. Imported execution details remain read-only.
- Strategy selection saves and clears consistently. Existing trades with multiple strategy assignments keep those assignments visible until you choose one.
- Home's missing-information checks and automatic review status use consistent strategy and self-rating validation.
- Recorded fees and net P&L refresh after saving. Aggregate costs stay separate from account balance corrections.
- Review text, typing focus and scroll position are preserved during refresh.
- Dropdown positioning now uses Obsidian's supported styling helper.

## [1.0.3] - 2026-10-27

### Fixed

- Updated the plugin description to meet community directory requirements. TradeSea import support is unchanged from 1.0.2.

## [1.0.2] - 2026-10-27

### Added

- TradeSea import: import the checked orders export, review the trades, then save. Use one TradeSea file per import batch. The importer refuses unknown file or timestamp formats rather than guessing. It does not apply the commission shown in the file, so P&L is before costs.

## [1.0.1] - 2026-10-04

Review fixes only. No intentional product or data-format change.

### Fixed

- Obsidian review findings: Home metric slots now use `aria-labelledby`, Settings headings use `Setting.setHeading`, and static style assignments use `setCssStyles`.
- Stylesheet: redundant `!important` overrides and dead rules removed.
- Type safety: selected plugin boundaries now use explicit Obsidian and domain types, with runtime guards where host data can be incomplete.

### Notes

- Minimum Obsidian version unchanged: 1.7.2.
- Remaining lint warnings are tracked as follow-up work; `npm run lint` reports 0 errors.

## [1.0.0] - 2026-10-02

The first stable release. Tradebook 1.0.0 is the baseline everything else builds on: a journal that records what you traded, reports the numbers honestly, and stays entirely inside your vault. It is a stable foundation rather than a finished product. The work continues, and so does the roadmap.

### Added

- Tradovate import: Orders, Fills and Cash History. Fills are paired FIFO, the broker's stops and targets are read from the export where it carries them, and costs come from Cash History. The import runs in three stages, files, review, import, so account mapping, time, costs and the trades themselves are all answered before anything is written.
- Copy Trading: trading groups you configure explicitly, with a leader, copiers, and a per-copier ratio and start date. A generated leg is labelled as the model it is; real broker evidence is authoritative. When a follower's own fill exists, you can reconcile the two yourself: the actual wins and the generated model is kept as history. Nothing is ever discovered from a file.
- Account tracking and historical context: a tracking boundary with a declared opening value, so trades and cash movements from before it stay in your journal and out of your calculated figures. An account with no tracked data reads "—", never a misleading zero.
- Payouts, deposits and account movements: tracked per account, and always reported apart from trading P&L. Money leaving is not a loss.

### Improved

- Deterministic import identity: the same export produces the same trades, and one import can span several broker accounts. Re-running an import skips what already landed instead of duplicating it, and the receipt reports what was detected, assigned, written and left out as four separate numbers.
- Import preselects copiers you already configured: a starting default from your own Trading Group, not a relationship discovered in the CSV. Untick anything, and nothing is generated or written until you press Import.
- Manual Trade correctness: no assumed contract, no derived stop without a priced symbol, and no hidden $/point on an empty one.
- Briefing and analytics correctness: Net P&L, trade count, Win Rate, Net Profit Factor, Expectancy and the cumulative curve all read the same population of closed trades, and an account with no tracked data reads unavailable rather than zero.
- Trade Log, navigation and Settings: stable column geometry, a filter drawer that says how much is tracked, calmer controls, a dedicated Imports page and clearer account settings.

### Fixed

- Superseded reconstructed models are excluded from the canonical portfolio financial population and from the account-scoped money, balance and curve populations. When a real broker fill supersedes a generated model, reconciliation keeps the model in the ledger as history. Deleting a base trade is different: that removes its generated copier legs with it.
- Reported history is display-only context. It never reaches a calculated figure, and a field the journal does not have is not shown as zero.
- Copy configuration is temporal: a leg uses the ratio and start that applied on its day.

### Notes

- Local-first: trades are plain Markdown notes in your vault, with no account, cloud or telemetry. Tradebook is a journal, not a prop firm: it reports, it never imposes.
- Known limitations are listed in [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).
