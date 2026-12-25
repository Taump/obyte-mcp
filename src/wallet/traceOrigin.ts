import { isSharedTemplate } from "./changeDetection.js";
import type { Confidence, Evidence } from "./changeDetection.js";
import { BudgetExceededError } from "./ledgerReader.js";
import type { LedgerReader } from "./ledgerReader.js";
import { compareUnits, firstFunding } from "./unit.js";
import type { LedgerUnit } from "./unit.js";

/** Why the walk ended. Only `not_change` means that a permanent address was reached. */
export type TraceStop =
  | "not_change"
  | "ambiguous_change"
  | "autonomous_agent"
  | "shared_address"
  | "history_too_large"
  | "no_funding_found"
  | "max_hops"
  | "request_budget"
  | "time_budget";

export interface TraceHop {
  /** Temporary address that was found to be change. */
  address: string;
  /** Unit that created it as change. */
  change_of_unit: string;
  /** Address of the same wallet that the walk continues from. */
  sent_by: string;
  /** Other addresses that signed the same unit, so belong to the same wallet. */
  co_signers: string[];
  confidence: Confidence;
  evidence: Evidence[];
}

export interface OriginTrace {
  start_address: string;
  origin_address: string;
  /** False when the walk was cut short: origin_address is then only the earliest address reached. */
  complete: boolean;
  /** Weakest link of the path; "direct" when the start address is itself the origin; null when nothing was established. */
  confidence: Confidence | "direct" | null;
  hops: number;
  path: TraceHop[];
  stop_reason: TraceStop;
}

/**
 * Walks from a possibly temporary address back to the wallet's permanent one:
 * while the unit that first funded an address created it as change, the unit's
 * signers are the same wallet one step earlier.
 */
export async function traceOrigin(reader: LedgerReader, startAddress: string, maxHops: number): Promise<OriginTrace> {
  const path: TraceHop[] = [];
  const visited = new Set([startAddress]);
  let address = startAddress;

  const finish = (stop_reason: TraceStop): OriginTrace => ({
    start_address: startAddress,
    origin_address: address,
    complete: stop_reason === "not_change",
    confidence: path.length === 0 ? (stop_reason === "not_change" ? "direct" : null) : path.some((hop) => hop.confidence === "likely") ? "likely" : "strong",
    hops: path.length,
    path,
    stop_reason
  });

  try {
    for (;;) {
      if (isSharedTemplate(await reader.template(address))) return finish("shared_address");
      const history = await reader.history(address);
      if (history === null) return finish("history_too_large");
      const funding = firstFunding(history, address);
      if (!funding) return finish("no_funding_found");

      const change = await reader.detectChange(funding);
      // Being paid by an agent is ordinary external funding; being an agent means there is no wallet to find.
      if (history.some((unit) => !unit.signed && unit.authors.includes(address))) return finish("autonomous_agent");
      if (change.status === "ambiguous" && change.candidates.some((candidate) => candidate.address === address)) return finish("ambiguous_change");
      if (change.status !== "new_change_address" || change.change_address !== address) return finish("not_change");
      if (path.length >= maxHops) return finish("max_hops");

      const signers = await signersOldestFirst(reader, funding);
      if (signers === "shared") return finish("shared_address");
      const next = signers.find((signer) => !visited.has(signer));
      if (next === undefined) return finish("not_change");

      path.push({
        address,
        change_of_unit: funding.unit,
        sent_by: next,
        co_signers: signers.filter((signer) => signer !== next),
        confidence: change.confidence ?? "likely",
        evidence: change.evidence
      });
      visited.add(next);
      address = next;
    }
  } catch (error) {
    if (error instanceof BudgetExceededError) return finish(error.reason);
    throw error;
  }
}

/** Signers of a unit, longest-lived first: the oldest address is the closest to the wallet's origin. */
async function signersOldestFirst(reader: LedgerReader, unit: LedgerUnit): Promise<string[] | "shared"> {
  const templates = await Promise.all(unit.authors.map((author) => reader.template(author)));
  if (templates.some(isSharedTemplate)) return "shared";
  if (unit.authors.length === 1) return unit.authors;

  const aged = await Promise.all(
    unit.authors.map(async (address) => {
      const history = await reader.history(address);
      // An address too busy for the hub to serve is certainly not a one-off change address.
      return { address, first: history === null ? undefined : [...history].sort(compareUnits)[0], busy: history === null };
    })
  );
  return aged
    .sort((a, b) => {
      if (a.busy !== b.busy) return a.busy ? -1 : 1;
      return a.first && b.first ? compareUnits(a.first, b.first) : 0;
    })
    .map((entry) => entry.address);
}
