import { describe, expect, it } from "vitest";
import { fundingSources, walletType } from "../src/wallet/addressProfile.js";
import { clusterWallet } from "../src/wallet/clusterWallet.js";
import { LedgerReader } from "../src/wallet/ledgerReader.js";
import { traceOrigin } from "../src/wallet/traceOrigin.js";
import { FakeLedger } from "./helpers/ledger.js";

const G = 1_000_000_000;

/** BANK (single-address) funds MAIN; MAIN pays SHOP, and its change travels T1 -> T2 -> T3. */
function chain(): FakeLedger {
  return new FakeLedger()
    .send("genesis", ["GENESIS"], [["BANK", 1000 * G], ["SHOP", G]])
    .send("fund", ["BANK"], [["MAIN", 100 * G], ["BANK", 899 * G + 7]])
    .send("pay1", ["MAIN"], [["SHOP", 10 * G], ["T1", 89 * G + 123]])
    .send("pay2", ["T1"], [["SHOP", 10 * G], ["T2", 78 * G + 456]])
    .send("pay3", ["T2"], [["SHOP", 10 * G], ["T3", 67 * G + 789]]);
}

const reader = (ledger: FakeLedger, maxRequests = 300, deadlineMs = 5000) => new LedgerReader(ledger, { maxRequests, deadlineMs });

describe("traceOrigin", () => {
  it("follows a chain of change addresses back to the permanent address", async () => {
    const trace = await traceOrigin(reader(chain()), "T3", 25);
    expect(trace).toMatchObject({ origin_address: "MAIN", complete: true, confidence: "strong", hops: 3, stop_reason: "not_change" });
    expect(trace.path.map((hop) => [hop.address, hop.change_of_unit, hop.sent_by])).toEqual([
      ["T3", "pay3", "T2"],
      ["T2", "pay2", "T1"],
      ["T1", "pay1", "MAIN"]
    ]);
  });

  it("does not cross from a wallet into the wallet that funded it", async () => {
    expect(await traceOrigin(reader(chain()), "MAIN", 25)).toMatchObject({ origin_address: "MAIN", confidence: "direct", hops: 0 });
  });

  it("continues from the oldest signer when several addresses paid together", async () => {
    const ledger = chain()
      .send("topup", ["BANK"], [["OTHER", 5 * G], ["BANK", 890 * G + 1]])
      .send("joint", ["OTHER", "T3"], [["SHOP", 70 * G], ["T4", G + 11]], { commission: "T4" });
    const trace = await traceOrigin(reader(ledger), "T4", 25);
    expect(trace.path[0]).toMatchObject({ sent_by: "T3", co_signers: ["OTHER"], evidence: ["headers_commission_recipient"] });
    expect(trace.origin_address).toBe("MAIN");
  });

  it("returns the partial path when it runs out of hops, requests, or time", async () => {
    expect(await traceOrigin(reader(chain()), "T3", 1)).toMatchObject({ origin_address: "T2", complete: false, stop_reason: "max_hops", hops: 1 });
    expect(await traceOrigin(reader(chain(), 3), "T3", 25)).toMatchObject({ complete: false, stop_reason: "request_budget" });
    const stalled = chain();
    stalled.getHistory = () => new Promise(() => {});
    expect(await traceOrigin(reader(stalled, 300, 20), "T3", 25)).toMatchObject({ complete: false, stop_reason: "time_budget" });
  });

  it("stops at addresses it cannot or must not see through", async () => {
    const busy = chain();
    busy.tooLarge.add("T2");
    expect(await traceOrigin(reader(busy), "T3", 25)).toMatchObject({ origin_address: "T2", complete: false, stop_reason: "history_too_large" });

    const shared = chain().define("T2", ["and", [["address", "X"], ["address", "Y"]]]);
    expect(await traceOrigin(reader(shared), "T2", 25)).toMatchObject({ stop_reason: "shared_address", complete: false });

    const agent = new FakeLedger().send("trigger", ["USER"], [["AGENT", 10_000], ["USER", 5]]).send("response", ["AGENT"], [["USER", 9]], { agent: true });
    expect(await traceOrigin(reader(agent), "AGENT", 25)).toMatchObject({ stop_reason: "autonomous_agent", complete: false });
  });

  it("reports ambiguity instead of picking a side", async () => {
    const ledger = new FakeLedger().send("u", ["MAIN"], [["X", G + 1], ["Y", G + 2]]);
    expect(await traceOrigin(reader(ledger), "X", 25)).toMatchObject({ origin_address: "X", complete: false, confidence: null, stop_reason: "ambiguous_change" });
  });

  it("surfaces hub failures instead of presenting them as an answer", async () => {
    const broken = chain();
    broken.getHistory = async () => {
      throw new Error("hub down");
    };
    await expect(traceOrigin(reader(broken), "T3", 25)).rejects.toThrow("hub down");
  });
});

describe("clusterWallet", () => {
  it("finds the same wallet from any of its addresses and nothing else", async () => {
    for (const start of ["MAIN", "T1", "T3"]) {
      const cluster = await clusterWallet(reader(chain()), start, { maxAddresses: 50, minConfidence: "strong" });
      expect(cluster.members.map((member) => member.address).sort(), start).toEqual(["MAIN", "T1", "T2", "T3"]);
      expect(cluster).toMatchObject({ complete: true, stop_reason: "explored", unexplored: [], ambiguous_units: 0 });
    }
  });

  it("adds likely links only when asked to", async () => {
    // Both outputs are new single-key addresses, so the change is only likely.
    const ledger = new FakeLedger().send("u", ["MAIN"], [["FRIEND", 5 * G], ["CHANGE", G + 1]]);
    const strong = await clusterWallet(reader(ledger), "MAIN", { maxAddresses: 50, minConfidence: "strong" });
    expect(strong.members.map((member) => member.address)).toEqual(["MAIN"]);
    expect(strong.ambiguous_units).toBe(1);
    const likely = await clusterWallet(reader(ledger), "MAIN", { maxAddresses: 50, minConfidence: "likely" });
    expect(likely.members.map((member) => member.address)).toEqual(["MAIN", "CHANGE"]);
  });

  it("does not merge the parties of a shared address", async () => {
    const ledger = new FakeLedger()
      .define("SHARED", ["and", [["address", "ALICE"], ["address", "BOB"]]])
      .send("u", ["SHARED", "ALICE", "BOB"], [["SHOP", 5 * G], ["C", G + 1]], { commission: "C" });
    const cluster = await clusterWallet(reader(ledger), "ALICE", { maxAddresses: 50, minConfidence: "strong" });
    expect(cluster.members.map((member) => member.address)).toEqual(["ALICE"]);
  });

  it("marks truncated results as incomplete", async () => {
    const full = await clusterWallet(reader(chain()), "T3", { maxAddresses: 2, minConfidence: "strong" });
    expect(full).toMatchObject({ complete: false, stop_reason: "max_addresses" });
    expect(full.members).toHaveLength(2);
    expect(full.unexplored.length).toBeGreaterThan(0);
    expect(await clusterWallet(reader(chain(), 4), "T3", { maxAddresses: 50, minConfidence: "strong" })).toMatchObject({
      complete: false,
      stop_reason: "request_budget"
    });
  });
});

describe("LedgerReader", () => {
  it("looks every address up once", async () => {
    const ledger = chain();
    const shared = reader(ledger);
    await traceOrigin(shared, "T3", 25);
    await clusterWallet(shared, "T3", { maxAddresses: 50, minConfidence: "strong" });
    expect(new Set(ledger.calls).size).toBe(ledger.calls.length);
  });
});

describe("address profile", () => {
  it("tells wallet types apart and lists who funds an address", async () => {
    const shared = reader(chain());
    const main = (await shared.history("MAIN"))!;
    expect(walletType(main, "MAIN")).toBe("multi_address");
    expect(walletType((await shared.history("BANK"))!, "BANK")).toBe("single_address");
    expect(walletType((await shared.history("SHOP"))!, "SHOP")).toBe("unknown");
    expect(fundingSources(main, "MAIN")).toEqual([{ address: "BANK", autonomous_agent: false, payments: 1, raw_bytes_received: 100 * G }]);
  });
});
