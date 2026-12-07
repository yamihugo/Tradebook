# The house rules

Every change to Tradebook — code, wording, colour, keyboard, layout — is measured against
this page. Where a rule comes from a published standard it is cited; where it is ours it
says so. A change that breaks one of these is a defect, not a preference.

**Sources we follow**

| Source | What we take from it |
|---|---|
| [Obsidian plugin guidelines](https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines) | How a plugin behaves inside Obsidian: text, DOM, storage, styling, resources |
| [Obsidian developer policies](https://docs.obsidian.md/community-directory/developer-policies) and [submission requirements](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins) | What may be shipped to the Community directory at all |
| [WCAG 2.2, Level AA](https://www.w3.org/TR/WCAG22/) | Contrast, target size, focus, labels, error messages |
| [Apple HIG](https://developer.apple.com/design/human-interface-guidelines/) · [Material 3](https://m3.material.io/) | Confirmation of destructive actions, dialogue sizing, spacing rhythm |
| [Nielsen's ten heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/) | Status visible, user control and undo, error prevention, recognition over recall |

---

## 1. Obsidian's rules (we are a guest in their app)

1. **Sentence case in every label, button, heading and sentence.** "Save a backup file", not "Save A Backup File".
2. **No "settings" in a settings heading.** "Advanced", not "Advanced settings".
3. **Headings come from the API**, `new Setting(el).setName(...).setHeading()`, never `<h1>`/`<h2>` — plugins that hand-roll headings do not match the theme.
4. **Vault API for notes; Adapter API only for our own files.** `vault.process` for a background note, the editor API for the note that is open, `FileManager.processFrontMatter` for frontmatter. The adapter is fine for `data.json`, snapshots and our backup folder.
5. **No hard-coded colours or inline styles.** Classes in `styles.css` and Obsidian's CSS variables (`--text-normal`, `--background-primary`, `--interactive-accent`…), so themes and snippets can restyle us.
6. **No `innerHTML`.** Build with `createEl`/`createDiv`/`createSpan`; clear with `empty()`.
7. **No default hotkeys.** A shortcut we invent collides with one the user already set — and can be untypeable on their keyboard (the `/` lesson).
8. **No global `app`; no Node or Electron on mobile**; no network, no telemetry, `isDesktopOnly: false` must stay honest.
9. **Register everything** — `registerEvent`, `registerDomEvent`, `addCommand` — so unload leaves nothing behind.

## 2. Accessibility (WCAG 2.2 AA — the floor, not the goal)

1. **Text contrast 4.5:1, UI and focus rings 3:1** (1.4.3, 1.4.11). Measured, not eyeballed: a colour pair is a number in a test.
2. **Targets at least 24×24 CSS px** (2.5.8). If a control is smaller, it needs the spacing exception — and that is not a licence for a 12 px button.
3. **Focus is always visible, and it returns where it came from** (2.4.7, 2.4.3) — a dialogue that closes leaves focus on the button that opened it.
4. **Every control has a name, role and value** (4.1.2): a `<button>` is a button; a list of buttons is not a `role="list"` with no items.
5. **Errors name the thing and say what to do** (3.3.1): "1 note could not be written — its folder is read-only", never "An error occurred".
6. **Nothing depends on colour alone** (1.4.1): a difference in money, state or risk carries a word or a shape too.

## 3. Interaction (what a trader expects)

1. **One page, one question.** Settings → Backup answers "where are my copies"; Settings → Advanced answers "something looks wrong". A page that answers two questions is two pages.
2. **Destructive actions confirm, and offer undo where the undo is real.** A restore shows what it will change before it changes it; an undo that cannot exist is not promised.
3. **Every sentence on screen must be true of the code behind it.** "Saved as a safety copy" must fail the operation when the copy cannot be written.
4. **Status is visible without a click** (heuristic 1): the last run, its time, and whether it verified, on the row itself.
5. **Words carry the meaning.** "Backup" is only a file kept outside the vault; the in-vault copies are "snapshots". See `decisions/2026-12-02-backup-naming.md`.
6. **No dead ends.** A screen with nothing to do says why and offers the one useful action.

## 4. Code

1. **No commit with a red suite, and no commit without tsc and lint in the same run.** A green run afterwards is not the same as a green run then.
2. **Tests assert behaviour or copy, never source text** — a regex over `main.ts` cannot fail when the behaviour changes.
3. **A fix ships with the test that would have caught it.** If the test passes against the old code, it is a description, not a test.
4. **Reading and writing user data is one atomic operation** (`vault.process`, `rewriteTradeNote`), so a concurrent edit cannot be overwritten by a stale snapshot.
5. **Nothing outside the vault, nothing without the user asking**, and the personal vault is never written by an agent.

## 5. How these are checked

- Copy and behaviour: the test suite (1,300+ checks); wording changes update the test that pins the sentence.
- Contrast and target size: measured values in tests (`tests/*contrast*`, `tests/*target*`), not opinions.
- Layout: a visual pass at 1024, 1440 and 1920 px and in a split pane, light and dark.
- Obsidian compliance: the checklist in §1, read before any release; the plugin must still load with `isDesktopOnly: false`.

_When a rule here turns out to be wrong, change it in this file with the source that changed it — do not quietly break it in one screen._
