# Working on Tradebook

A short page for anyone — human or agent — who opens this repository. It is a plugin for Obsidian:
a futures trading journal that keeps its data in the vault as plain notes, plus a `data.json` for
settings and accounts.

## Read this first

`docs/UI-CONVENTIONS.md` holds the rules every change is measured against: Obsidian's plugin
guidelines, WCAG 2.2 AA, and the interaction rules this product keeps (one page, one question; every
sentence true of the code; "backup" means a file kept outside the vault). If a change breaks one of
those rules, it is a defect.

## What you need

- **Node 22** (the release workflow uses it; older versions may work but are not tested)
- Git

## Run it locally

```bash
npm ci                # install exactly what the lockfile pins
npm run build         # type-check, then bundle main.js with esbuild
```

`npm run build` runs `tsc --noEmit --skipLibCheck` first, so a type error stops the build.

To try it in Obsidian: put `main.js`, `manifest.json` and `styles.css` into
`<vault>/.obsidian/plugins/tradebook/`, then enable the plugin in Settings → Community plugins.
`deploy/` holds the scripts this project uses for its own test vaults; they refuse any path that is
not a `vault-dev` or `vault-test/*` folder on purpose.

## Tests

```bash
npm test              # the whole suite — about a minute, ~1,200 checks
npm run lint          # eslint over src/
```

Two things worth knowing:

- The suite bundles `src/**/*.ts` at run time and drives the real views in jsdom, so it needs
  `npm ci` first — you cannot run it from the release zip.
- **Five tests are browser-only** and skip when no Chromium is available. They cover contrast and hit
  areas measured in a real engine. Set `CHROMIUM_BIN=/path/to/chrome` to run them.

## How this repository is organised

| Path | What lives there |
|---|---|
| `src/` | the plugin: views, storage, importers, pure rules in `src/lib/` |
| `tests/` | node:test suites; most drive the real code, not a mock of it |
| `versions/` | one page per released version, written at ship time |
| `decisions/` | settled product decisions, with the evidence that settled them |
| `plans/` | designs and research, including the backup rebuild |
| `audit/` | findings from scheduled code audits, with file:line |
| `inventory/` | the idea inventory behind the board |

## Adding a change

1. One concern per commit, and a message that says **why**, not just what.
2. A fix comes with a test that **fails on the old code**. A test that passes either way proves
   nothing.
3. Nothing that works today may break. If a behaviour has to change, the test that pins it is
   updated in the same commit, with a comment saying why.
4. The release workflow runs `tsc`, `npm test` and `eslint` before it builds, so a red suite cannot
   be published.
