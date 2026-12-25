import { ObyteMcpError } from "../../src/errors.js";
import type { LedgerSource } from "../../src/wallet/ledgerReader.js";

/** Builds a tiny in-memory ledger with the hub's response shapes, for wallet analysis tests. */
export class FakeLedger implements LedgerSource {
  private readonly units: Array<Record<string, any>> = [];
  private readonly definitions = new Map<string, unknown>();
  readonly tooLarge = new Set<string>();
  readonly calls: string[] = [];

  /** Adds a unit at the next main chain index. Outputs are [address, amount, asset?]. */
  send(
    unit: string,
    authors: string[],
    outputs: Array<[string, number, string?]>,
    options: { commission?: string; agent?: boolean; data?: boolean } = {}
  ): this {
    const byAsset = new Map<string | undefined, Array<{ address: string; amount: number }>>();
    for (const [address, amount, asset] of outputs) byAsset.set(asset, [...(byAsset.get(asset) ?? []), { address, amount }]);
    this.units.push({
      unit,
      main_chain_index: this.units.length + 1,
      timestamp: 1_700_000_000 + this.units.length,
      authors: authors.map((address) => (options.agent ? { address } : { address, authentifiers: { r: "sig" } })),
      messages: [
        ...(options.data ? [{ app: "data", payload: { a: 1 } }] : []),
        ...[...byAsset].map(([asset, list]) => ({ app: "payment", payload: { ...(asset ? { asset } : {}), inputs: [], outputs: list } }))
      ],
      ...(options.commission ? { earned_headers_commission_recipients: [{ address: options.commission, earned_headers_commission_share: 100 }] } : {})
    });
    for (const author of authors) if (!this.definitions.has(author)) this.define(author, ["sig", { pubkey: `key-${author}` }]);
    return this;
  }

  define(address: string, definition: unknown): this {
    this.definitions.set(address, definition);
    return this;
  }

  async getWitnesses(): Promise<unknown> {
    return [];
  }

  async getJoint(hash: string): Promise<unknown> {
    this.calls.push(`joint ${hash}`);
    const unit = this.units.find((candidate) => candidate.unit === hash);
    return unit ? { unit } : null;
  }

  async getHistory([address]: string[]): Promise<unknown> {
    this.calls.push(`history ${address}`);
    if (this.tooLarge.has(address!)) throw new ObyteMcpError("HUB_ERROR", "your history is too large, consider switching to a full client");
    const joints = this.units
      .filter(
        (unit) =>
          unit.authors.some((author: any) => author.address === address) ||
          unit.messages.some((message: any) => message.payload?.outputs?.some((output: any) => output.address === address))
      )
      .map((unit) => ({ unit }));
    return joints.length > 0 ? { joints } : {};
  }

  async getDefinition(address: string): Promise<unknown> {
    this.calls.push(`definition ${address}`);
    return this.definitions.get(address) ?? null;
  }
}
