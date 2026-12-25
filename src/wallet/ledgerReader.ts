import { ObyteMcpError } from "../errors.js";
import { isPlainObject } from "../jsonUtils.js";
import type { ObyteHttpClient } from "../obyteClient.js";
import { definitionTemplate, detectChangeFromUnit, scoreChange } from "./changeDetection.js";
import type { AddressFacts, ChangeDetection } from "./changeDetection.js";
import { compareUnits, outputAddresses, parseUnit } from "./unit.js";
import type { LedgerUnit } from "./unit.js";

export type LedgerSource = Pick<ObyteHttpClient, "getHistory" | "getJoint" | "getDefinition" | "getWitnesses">;

export interface ReadBudget {
  maxRequests: number;
  deadlineMs: number;
}

/** Thrown when an analysis must stop early; callers turn it into a partial result. */
export class BudgetExceededError extends Error {
  constructor(readonly reason: "request_budget" | "time_budget") {
    super(`Wallet analysis stopped: ${reason}`);
    this.name = "BudgetExceededError";
  }
}

/** null: the hub refuses to serve this address because its history is too large. */
export type AddressHistory = LedgerUnit[] | null;

/**
 * Reads the ledger for one wallet analysis: caches every lookup, since address
 * graphs revisit the same addresses, and enforces a request and time budget.
 */
export class LedgerReader {
  private readonly histories = new Map<string, Promise<AddressHistory>>();
  private readonly templates = new Map<string, Promise<string | null>>();
  private readonly expiresAt: number;
  requests = 0;

  constructor(
    private readonly source: LedgerSource,
    private readonly budget: ReadBudget
  ) {
    this.expiresAt = Date.now() + budget.deadlineMs;
  }

  async unit(hash: string): Promise<LedgerUnit> {
    const joint = await this.spend(() => this.source.getJoint(hash));
    const unit = parseUnit(isPlainObject(joint) ? joint.unit : undefined);
    if (!unit) throw new ObyteMcpError("HUB_ERROR", "The hub returned no unit for this hash", { unit: hash });
    return unit;
  }

  history(address: string): Promise<AddressHistory> {
    return memoize(this.histories, address, async () => {
      try {
        // Cached by the client; fetched first so parallel history calls do not each request it.
        await this.source.getWitnesses();
        return parseHistory(await this.spend(() => this.source.getHistory([address])));
      } catch (error) {
        if (error instanceof ObyteMcpError && /history is too large/i.test(error.message)) return null;
        throw error;
      }
    });
  }

  /** Definition template of an address; null until the address has disclosed its definition by spending. */
  template(address: string): Promise<string | null> {
    return memoize(this.templates, address, async () => definitionTemplate(await this.spend(() => this.source.getDefinition(address))));
  }

  /** Finds the change output of a unit, reading output histories only when the unit alone does not settle it. */
  async detectChange(unit: LedgerUnit): Promise<ChangeDetection> {
    const settled = detectChangeFromUnit(unit);
    if (settled) return settled;

    const [senderTemplate, facts] = await Promise.all([
      this.template(unit.authors[0]!),
      Promise.all(outputAddresses(unit).map(async (address) => [address, await this.facts(address, unit)] as const))
    ]);
    return scoreChange(unit, senderTemplate, new Map(facts));
  }

  private async facts(address: string, unit: LedgerUnit): Promise<AddressFacts> {
    const [usedBefore, template] = await Promise.all([
      this.history(address).then(
        (history) => history === null || history.some((other) => other.unit !== unit.unit && compareUnits(other, unit) < 0),
        unknownUnlessOverBudget
      ),
      this.template(address).catch(unknownUnlessOverBudget)
    ]);
    return { usedBefore, template };
  }

  private async spend<T>(request: () => Promise<T>): Promise<T> {
    if (this.requests >= this.budget.maxRequests) throw new BudgetExceededError("request_budget");
    const remaining = this.expiresAt - Date.now();
    if (remaining <= 0) throw new BudgetExceededError("time_budget");
    this.requests += 1;

    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new BudgetExceededError("time_budget")), remaining);
    });
    try {
      return await Promise.race([request(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** One unreadable output only weakens the evidence, but running out of budget must end the analysis. */
function unknownUnlessOverBudget(error: unknown): null {
  if (error instanceof BudgetExceededError) throw error;
  return null;
}

function parseHistory(value: unknown): LedgerUnit[] {
  const joints = isPlainObject(value) && Array.isArray(value.joints) ? value.joints : [];
  return joints.flatMap((joint) => parseUnit(isPlainObject(joint) ? joint.unit : undefined) ?? []);
}

function memoize<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let entry = cache.get(key);
  if (!entry) {
    entry = load();
    cache.set(key, entry);
  }
  return entry;
}
