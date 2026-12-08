# Roadmap

My first priority is making Tradebook reliable and comfortable to use every day. I want to keep improving the parts people already use, while leaving room to adjust as issues and feedback come in.

This page explains the direction. The [changelog](CHANGELOG.md) records the changes for each version.

## What I'm focusing on

- Fixing bugs and UI issues found during everyday use.
- Making keyboard and mouse navigation easier across the main screens.
- Improving light mode.
- Telling you what changed: every release opens a short Update Notes page, and a new feature is introduced there with a picture.
- Adding a first-run guide and help where it's needed.
- Tidying up interactions and lightweight animations.
- Making layouts and navigation more comfortable on phones and tablets.
- Improving trade and account analysis where the available data supports it.

Some of these changes are small; others need more development and testing. I haven't set delivery dates or a fixed release order.

## Further strategy and review work

Once the core workflow is more settled, I want to spend more time on the strategy and review side of Tradebook. The plans include:

- **Strategy Tabs:** dedicated spaces for reviewing individual strategies.
- **Strategy Lab:** a space for exploring and testing strategies.
- **Missing Trades:** a way to record setups you identified but didn't take.
- Review templates tailored to each strategy.
- Improvements to psychology and behavioural review.

These are plans for later work, not features I'm claiming are ready now.

## Ideas I'm considering

I may explore these too, but they aren't committed features. Some may never become part of Tradebook.

- Custom keyboard shortcuts.
- Optional visual themes.
- External bookmarks or sidebar links that open in your browser.
- Offline voice notes.
- Export/import of settings and account configurations.
- More chart types and visualisations in Home.

## Imports

Tradebook currently supports **Tradovate Orders, Fills and Cash History**, the **TradeSea orders export**, and the **TradingView Replay trade list**. The [import limitations](KNOWN-LIMITATIONS.md#import-formats) explain what those imports cover.

I'll use reported issues and anonymized export samples to guide further import work. Before listing another format as supported, its account information, timestamps, trades and costs need to be checked against real exports. Documentation alone isn't enough to confirm that it works.

If you'd like another format supported, [open an issue](https://github.com/yamihugo/Tradebook/issues) with the platform and export type. Please remove personal and account identifiers before sharing a sample.

## Prop firm & platform support (planned)

I'm gathering export samples and documentation for additional prop firms and platforms. Each new format needs:

1. Verified export format (orders, fills, cash history)
2. Account information, timestamps, trades and costs structure
3. Real export samples tested against the importer

Platforms I'm looking at include (not a commitment, just areas of active research):

- **Topstep** — export formats and API
- **Earn2Trade** / **Gauntlet Mini** — export formats
- **The Funded Trader (TFT)** / **FTMO** — export formats
- **Apex Trader Funding** — export formats
- **Rithmic / NinjaTrader** — export formats
- **Interactive Brokers (IBKR)** — flex queries / activity statements

If you use one of these and can share an anonymized export sample, [open an issue](https://github.com/yamihugo/Tradebook/issues). That helps me understand the format and build proper support.
