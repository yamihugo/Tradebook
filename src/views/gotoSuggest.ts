import { App, FuzzySuggestModal } from "obsidian";
import type { Trade } from "../types";

/**
 * Two pickers behind the palette.
 *
 * Obsidian plugins must not ship default hotkeys, so the command palette is the
 * only route a user has to discover that a keyboard path exists — and the place
 * they bind their own key. A command that needs a target opens a picker rather
 * than failing or guessing which trade was meant.
 */

export interface AccountChoice {
  id: string;
  name: string;
  size?: number;
}

class TradePicker extends FuzzySuggestModal<Trade> {
  constructor(
    app: App,
    private readonly trades: Trade[],
    private readonly onChoose: (trade: Trade) => void
  ) {
    super(app);
    this.setPlaceholder("Trade: symbol, date or account");
  }

  getItems(): Trade[] {
    // Newest first: the trade being looked for is usually the recent one.
    return [...this.trades].sort((a, b) =>
      `${b.date}${b.entryTime ?? ""}`.localeCompare(`${a.date}${a.entryTime ?? ""}`)
    );
  }

  getItemText(trade: Trade): string {
    const parts = [
      trade.symbol || "—",
      trade.date || "—",
      trade.entryTime || "",
      trade.account || "",
      trade.direction === "long" ? "long" : trade.direction === "short" ? "short" : "",
    ].filter(Boolean);
    return parts.join(" · ");
  }

  onChooseItem(trade: Trade): void {
    this.onChoose(trade);
  }
}

class AccountPicker extends FuzzySuggestModal<AccountChoice> {
  constructor(
    app: App,
    private readonly accounts: AccountChoice[],
    private readonly onChoose: (account: AccountChoice) => void
  ) {
    super(app);
    this.setPlaceholder("Account name");
  }

  getItems(): AccountChoice[] {
    return [...this.accounts].sort((a, b) => a.name.localeCompare(b.name));
  }

  getItemText(account: AccountChoice): string {
    return account.size ? `${account.name} · ${account.size.toLocaleString()}` : account.name;
  }

  onChooseItem(account: AccountChoice): void {
    this.onChoose(account);
  }
}

export function openTradePicker(app: App, trades: Trade[], onChoose: (trade: Trade) => void): void {
  new TradePicker(app, trades, onChoose).open();
}

export function openAccountPicker(
  app: App,
  accounts: AccountChoice[],
  onChoose: (account: AccountChoice) => void
): void {
  new AccountPicker(app, accounts, onChoose).open();
}
