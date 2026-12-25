import { baseOutputs, outputAddresses } from "./unit.js";
import type { LedgerUnit } from "./unit.js";

/**
 * Decides which output of a unit is the sender's change. Pure: no I/O.
 *
 * Nothing on the ledger names a wallet, so this relies on how ocore composes
 * payments (composer.js, divisible_asset.js, wallet_defined_by_keys.js):
 * - a multi-author unit assigns its headers commission to the change address;
 * - bytes change is what remains after fees, so it is rarely a round number;
 * - change goes to a never-used address unless the wallet is single-address;
 * - asset payments and data units pay fees in bytes, so their lone bytes output is change;
 * - all addresses of a wallet share one definition template.
 */

export type Confidence = "strong" | "likely";

export type Evidence =
  | "headers_commission_recipient"
  | "returned_to_sender"
  | "only_bytes_output"
  | "non_round_amount"
  | "new_address"
  | "only_new_address"
  | "same_multi_key_definition";

/** What is known about an address at the time of the unit. null means it could not be determined. */
export interface AddressFacts {
  /** Whether the address already appeared on the ledger before the unit. */
  usedBefore: boolean | null;
  /** Definition template with keys blanked out; null until the address first spends. */
  template: string | null;
}

export type FactsByAddress = ReadonlyMap<string, AddressFacts>;

export type ChangeStatus =
  /** Change went to another address: the sender's wallet is multi-address. */
  | "new_change_address"
  /** Change went back to a signing address, as single-address wallets do. */
  | "returned_to_sender"
  /** The unit has no change output, e.g. it sends the whole balance. */
  | "no_change"
  /** Some output may be change, but the evidence does not single one out. */
  | "ambiguous"
  /** Emitted by an autonomous agent, which has no wallet. */
  | "autonomous_agent";

export interface ChangeCandidate {
  address: string;
  score: number;
  evidence: Evidence[];
}

export interface ChangeDetection {
  status: ChangeStatus;
  change_address: string | null;
  confidence: Confidence | null;
  evidence: Evidence[];
  /** Scored outputs, best first; only filled when scoring was needed. */
  candidates: ChangeCandidate[];
}

const SINGLE_KEY_TEMPLATE = '["sig",{"pubkey":"$"}]';
/** Wallets show at most 9 decimals of GBYTE; users rarely type the last three digits. */
const ROUND_UNIT = 1000;
const LIKELY_SCORE = 3;
const STRONG_SCORE = 5;
const MIN_LEAD = 2;

/** Blanks out public keys so that definitions of one wallet's addresses compare equal. */
export function definitionTemplate(definition: unknown): string | null {
  if (!Array.isArray(definition)) return null;
  return JSON.stringify(definition, (key, value: unknown) => (key === "pubkey" ? "$" : value));
}

/** Shared addresses and contracts reference other addresses, so their co-signers may be different people. */
export function isSharedTemplate(template: string | null): boolean {
  return template !== null && /\["(address|definition template)"/.test(template);
}

/**
 * Settles a unit from its own content where possible. Returns undefined when
 * the outputs have to be scored with `scoreChange`, which needs address facts.
 */
export function detectChangeFromUnit(unit: LedgerUnit): ChangeDetection | undefined {
  if (!unit.signed) return verdict("autonomous_agent");
  const outputs = outputAddresses(unit);
  const authors = new Set(unit.authors);

  const recipient = unit.commissionRecipient;
  // A lone output of a plain payment is a send-all: there the commission goes to the payee.
  const sendsAll = unit.paymentOnly && outputs.length === 1 && unit.payments.length === 1;
  if (unit.authors.length > 1 && recipient !== null && outputs.includes(recipient) && !sendsAll) {
    return authors.has(recipient)
      ? verdict("returned_to_sender", recipient, "strong", ["headers_commission_recipient", "returned_to_sender"])
      : verdict("new_change_address", recipient, "strong", ["headers_commission_recipient"]);
  }

  const returned = outputs.find((address) => authors.has(address));
  if (returned !== undefined) return verdict("returned_to_sender", returned, "strong", ["returned_to_sender"]);
  if (outputs.length === 0 || sendsAll) return verdict("no_change");
  return undefined;
}

/** Scores the outputs of a unit that `detectChangeFromUnit` could not settle. */
export function scoreChange(unit: LedgerUnit, senderTemplate: string | null, facts: FactsByAddress): ChangeDetection {
  const base = baseOutputs(unit);
  const paysFeesOnly = base.length === 1 && (!unit.paymentOnly || unit.payments.some((payment) => payment.asset !== "base"));
  const nonRound = [...new Set(base.filter((output) => output.amount % ROUND_UNIT !== 0).map((output) => output.address))];
  const outputs = outputAddresses(unit);
  const isNew = (address: string): boolean => facts.get(address)?.usedBefore === false;
  const othersUsed = (address: string): boolean =>
    outputs.length > 1 && outputs.every((other) => other === address || facts.get(other)?.usedBefore === true);

  const candidates: ChangeCandidate[] = [];
  // ocore always takes fees from bytes, so change always includes a bytes output.
  for (const address of new Set(base.map((output) => output.address))) {
    const template = facts.get(address)?.template ?? null;
    if (template !== null && senderTemplate !== null && template !== senderTemplate) continue;

    const scored: Array<[Evidence, number]> = [];
    if (paysFeesOnly) scored.push(["only_bytes_output", 4]);
    if (nonRound.length === 1 && nonRound[0] === address && base.length > 1) scored.push(["non_round_amount", 3]);
    if (isNew(address)) scored.push(["new_address", 1]);
    if (isNew(address) && othersUsed(address)) scored.push(["only_new_address", 2]);
    if (template !== null && template === senderTemplate && template !== SINGLE_KEY_TEMPLATE) scored.push(["same_multi_key_definition", 2]);
    candidates.push({
      address,
      score: scored.reduce((sum, [, points]) => sum + points, 0),
      evidence: scored.map(([evidence]) => evidence)
    });
  }
  candidates.sort((a, b) => b.score - a.score);

  const [best, second] = candidates;
  if (!best || best.score < LIKELY_SCORE || best.score - (second?.score ?? 0) < MIN_LEAD) {
    return { ...verdict("ambiguous"), candidates };
  }
  const confidence = best.score >= STRONG_SCORE ? "strong" : "likely";
  return { ...verdict("new_change_address", best.address, confidence, best.evidence), candidates };
}

function verdict(
  status: ChangeStatus,
  change_address: string | null = null,
  confidence: Confidence | null = null,
  evidence: Evidence[] = []
): ChangeDetection {
  return { status, change_address, confidence, evidence, candidates: [] };
}
