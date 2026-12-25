import { isSharedTemplate } from "./changeDetection.js";
import type { Confidence, Evidence } from "./changeDetection.js";
import { BudgetExceededError } from "./ledgerReader.js";
import type { LedgerReader } from "./ledgerReader.js";
import { compareUnits, firstFunding } from "./unit.js";
import type { LedgerUnit } from "./unit.js";

export interface ClusterMember {
  address: string;
  /** How the address was linked: signed the same unit, received its change, or sent the change that created another member. */
  link: "start" | "co_signer" | "change" | "change_sender";
  linked_from: string | null;
  via_unit: string | null;
  confidence: Confidence | null;
  evidence: Evidence[];
}

export interface WalletCluster {
  start_address: string;
  members: ClusterMember[];
  /** True only when every member was fully explored; otherwise the wallet may have more addresses. */
  complete: boolean;
  stop_reason: "explored" | "max_addresses" | "request_budget" | "time_budget";
  /** Members whose links were not (fully) followed, and why. */
  unexplored: Array<{ address: string; reason: "not_reached" | "history_too_large" | "shared_address" }>;
  /** Units whose change could not be identified with enough confidence; their change addresses are missing here. */
  ambiguous_units: number;
}

/** Upcoming lookups started ahead of time; the hub client caps real concurrency. */
const READ_AHEAD = 8;

export interface ClusterOptions {
  maxAddresses: number;
  minConfidence: Confidence;
}

/**
 * Collects the addresses linked to one address, breadth first. Every link can
 * only be as good as its evidence, and one wrong link pulls in a stranger's
 * whole wallet, so callers should keep minConfidence at "strong" by default.
 */
export async function clusterWallet(reader: LedgerReader, startAddress: string, options: ClusterOptions): Promise<WalletCluster> {
  const members = new Map<string, ClusterMember>();
  const queue: string[] = [];
  const unexplored: WalletCluster["unexplored"] = [];
  const ambiguous = new Set<string>();
  const examined = new Set<string>();
  let current: string | undefined;
  let stop: WalletCluster["stop_reason"] = "explored";

  const add = (member: ClusterMember): void => {
    if (members.has(member.address)) return;
    if (members.size >= options.maxAddresses) {
      stop = "max_addresses";
      return;
    }
    members.set(member.address, member);
    queue.push(member.address);
  };

  /** Warms the reader's cache. Failures are ignored here and surface when the value is actually used. */
  const readAhead = (lookups: Array<Promise<unknown>>): void => void Promise.allSettled(lookups);

  /** Links everything one unit reveals. `from` is a member that signed the unit or was created by it. */
  const link = async (unit: LedgerUnit, from: string): Promise<void> => {
    if (examined.has(unit.unit)) return;
    const change = await reader.detectChange(unit);
    const signedByMember = unit.authors.includes(from);
    const accepted =
      change.status === "new_change_address" && (change.confidence === "strong" || options.minConfidence === "likely");
    // A unit that merely paid a member says nothing about its signers.
    if (!signedByMember && !(accepted && change.change_address === from)) return;
    examined.add(unit.unit);

    const templates = await Promise.all(unit.authors.map((author) => reader.template(author)));
    if (templates.some(isSharedTemplate)) return;

    const via = { linked_from: from, via_unit: unit.unit };
    for (const address of unit.authors) {
      if (address === from) continue;
      add(
        signedByMember
          ? { address, link: "co_signer", ...via, confidence: "strong", evidence: [] }
          : { address, link: "change_sender", ...via, confidence: change.confidence, evidence: change.evidence }
      );
    }
    if (accepted && change.change_address !== null) {
      add({ address: change.change_address, link: "change", ...via, confidence: change.confidence, evidence: change.evidence });
    } else if (change.status === "ambiguous" || change.status === "new_change_address") {
      ambiguous.add(unit.unit);
    }
  };

  add({ address: startAddress, link: "start", linked_from: null, via_unit: null, confidence: null, evidence: [] });
  try {
    while (stop === "explored" && (current = queue.shift()) !== undefined) {
      const address = current;
      readAhead([address, ...queue.slice(0, READ_AHEAD)].flatMap((next) => [reader.template(next), reader.history(next)]));
      if (isSharedTemplate(await reader.template(address))) {
        unexplored.push({ address, reason: "shared_address" });
        continue;
      }
      const history = await reader.history(address);
      if (history === null) {
        unexplored.push({ address, reason: "history_too_large" });
        continue;
      }
      const funding = firstFunding(history, address);
      if (funding && funding.signed) await link(funding, address);
      // Newest first: if the budget runs out, the addresses most likely to hold funds are already in.
      const sent = history.filter((unit) => unit.signed && unit.authors.includes(address)).sort((a, b) => compareUnits(b, a));
      for (let index = 0; index < sent.length && stop === "explored"; index += 1) {
        if (index % READ_AHEAD === 0) readAhead(sent.slice(index, index + READ_AHEAD).map((unit) => reader.detectChange(unit)));
        await link(sent[index]!, address);
      }
      if (stop !== "explored") unexplored.push({ address, reason: "not_reached" });
    }
  } catch (error) {
    if (!(error instanceof BudgetExceededError)) throw error;
    stop = error.reason;
    if (current !== undefined) unexplored.push({ address: current, reason: "not_reached" });
  }
  unexplored.push(...queue.map((address) => ({ address, reason: "not_reached" as const })));

  return {
    start_address: startAddress,
    members: [...members.values()],
    complete: stop === "explored" && unexplored.length === 0,
    stop_reason: stop,
    unexplored,
    ambiguous_units: ambiguous.size
  };
}
