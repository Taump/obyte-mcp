import { isPlainObject } from "../jsonUtils.js";

/** The parts of a ledger unit that wallet analysis needs, parsed from untrusted hub JSON. */
export interface LedgerUnit {
  unit: string;
  /** null while the unit is not yet stable enough to have a main chain index. */
  mci: number | null;
  timestamp: number;
  authors: string[];
  /** False for units emitted by autonomous agents, which carry no signatures. */
  signed: boolean;
  payments: Payment[];
  /** True when the unit only moves money (no data, AA trigger, vote, ... messages). */
  paymentOnly: boolean;
  /** Set when exactly one address earns this unit's headers commission. */
  commissionRecipient: string | null;
}

export interface Payment {
  asset: string;
  outputs: Array<{ address: string; amount: number }>;
}

/** Parses a hub unit object; undefined when it does not look like a unit. */
export function parseUnit(value: unknown): LedgerUnit | undefined {
  if (!isPlainObject(value) || typeof value.unit !== "string" || !Array.isArray(value.authors)) return undefined;
  const authors = value.authors.filter(isPlainObject);
  const messages = Array.isArray(value.messages) ? value.messages.filter(isPlainObject) : [];
  const recipients = Array.isArray(value.earned_headers_commission_recipients)
    ? value.earned_headers_commission_recipients.filter(isPlainObject)
    : [];
  const recipient = recipients.length === 1 ? recipients[0]!.address : undefined;

  return {
    unit: value.unit,
    mci: typeof value.main_chain_index === "number" ? value.main_chain_index : null,
    timestamp: typeof value.timestamp === "number" ? value.timestamp : 0,
    authors: authors.flatMap((author) => (typeof author.address === "string" ? [author.address] : [])),
    signed: authors.some((author) => isPlainObject(author.authentifiers)),
    payments: messages.filter((message) => message.app === "payment").map(parsePayment),
    paymentOnly: messages.every((message) => message.app === "payment"),
    commissionRecipient: typeof recipient === "string" ? recipient : null
  };
}

function parsePayment(message: Record<string, unknown>): Payment {
  // Private payments publish only a payload hash: the asset and outputs stay unknown.
  if (!isPlainObject(message.payload)) return { asset: "private", outputs: [] };
  const { asset, outputs } = message.payload;
  return {
    asset: typeof asset === "string" ? asset : "base",
    outputs: (Array.isArray(outputs) ? outputs : []).flatMap((output) =>
      isPlainObject(output) && typeof output.address === "string" && typeof output.amount === "number"
        ? [{ address: output.address, amount: output.amount }]
        : []
    )
  };
}

/** Ledger order. The hub does not return `level`, so ties on the main chain index fall back to the timestamp. */
export function compareUnits(a: LedgerUnit, b: LedgerUnit): number {
  const left = a.mci ?? Number.MAX_SAFE_INTEGER;
  const right = b.mci ?? Number.MAX_SAFE_INTEGER;
  return left - right || a.timestamp - b.timestamp;
}

export function outputAddresses(unit: LedgerUnit): string[] {
  return [...new Set(unit.payments.flatMap((payment) => payment.outputs.map((output) => output.address)))];
}

export function baseOutputs(unit: LedgerUnit): Payment["outputs"] {
  return unit.payments.filter((payment) => payment.asset === "base").flatMap((payment) => payment.outputs);
}

export function pays(unit: LedgerUnit, address: string): boolean {
  return unit.payments.some((payment) => payment.outputs.some((output) => output.address === address));
}

/** The first unit that ever paid `address`. */
export function firstFunding(history: LedgerUnit[], address: string): LedgerUnit | undefined {
  return history.filter((unit) => pays(unit, address)).sort(compareUnits)[0];
}
