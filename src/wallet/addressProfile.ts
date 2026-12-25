import { baseOutputs, outputAddresses, pays } from "./unit.js";
import type { LedgerUnit } from "./unit.js";

/** Descriptions of one address derived from its history alone. Pure: no I/O. */

export type WalletType = "single_address" | "multi_address" | "mixed" | "unknown";

/** Judges change behaviour: single-address wallets return change to the sending address. */
export function walletType(history: LedgerUnit[], address: string): WalletType {
  let returned = 0;
  let elsewhere = 0;
  for (const unit of history) {
    if (!unit.signed || !unit.authors.includes(address) || outputAddresses(unit).length < 2) continue;
    if (outputAddresses(unit).some((output) => unit.authors.includes(output))) returned += 1;
    else elsewhere += 1;
  }
  if (returned === 0 && elsewhere === 0) return "unknown";
  if (elsewhere === 0) return "single_address";
  // Occasional self-payments and consolidations are normal for multi-address wallets.
  if (returned <= elsewhere * 0.1) return "multi_address";
  return "mixed";
}

export interface FundingSource {
  address: string;
  autonomous_agent: boolean;
  payments: number;
  raw_bytes_received: number;
}

/** Who paid an address, most frequent first, excluding units it signed itself. */
export function fundingSources(history: LedgerUnit[], address: string): FundingSource[] {
  const sources = new Map<string, FundingSource>();
  for (const unit of history) {
    const sender = unit.authors[0];
    if (sender === undefined || unit.authors.includes(address) || !pays(unit, address)) continue;
    const source = sources.get(sender) ?? { address: sender, autonomous_agent: !unit.signed, payments: 0, raw_bytes_received: 0 };
    source.payments += 1;
    for (const output of baseOutputs(unit)) if (output.address === address) source.raw_bytes_received += output.amount;
    sources.set(sender, source);
  }
  return [...sources.values()].sort((a, b) => b.payments - a.payments || b.raw_bytes_received - a.raw_bytes_received);
}
