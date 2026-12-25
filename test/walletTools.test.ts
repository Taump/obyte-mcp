import { describe, expect, it } from "vitest";
import { buildRuntimeConfig } from "../src/config.js";
import { registerTools } from "./helpers/harness.js";
import { FakeLedger } from "./helpers/ledger.js";

const G = 1_000_000_000;

function harness() {
  const ledger = new FakeLedger()
    .send("fund", ["BANK"], [["MAIN", 100 * G], ["SHOP", G], ["BANK", 899 * G + 7]])
    .send("pay", ["MAIN"], [["SHOP", 10 * G], ["T1", 89 * G + 123]])
    .send("agent-unit", ["AGENT"], [["SHOP", 5]], { agent: true });
  const fetchImpl = (async (url: unknown, init: any) => {
    const body = JSON.parse(init.body);
    const path = String(url).split("/").at(-1);
    const data =
      path === "get_joint"
        ? { joint: await ledger.getJoint(body.unit) }
        : path === "get_history"
          ? await ledger.getHistory(body.addresses)
          : path === "get_definition"
            ? await ledger.getDefinition(body.address)
            : path === "get_balances"
              ? { T1: { base: { stable: 89 * G + 123, pending: 0 } } }
              : [];
    return new Response(JSON.stringify({ data }), { status: 200 });
  }) as unknown as typeof fetch;
  return registerTools(buildRuntimeConfig({}, {}), fetchImpl);
}

describe("wallet tools", () => {
  it("obyte_detect_change labels every output", async () => {
    const { data } = await harness().call("obyte_detect_change", { unit: "pay" });
    expect(data).toMatchObject({ senders: ["MAIN"], change_address: "T1", confidence: "strong" });
    expect(data.outputs).toEqual([
      { address: "SHOP", asset: "base", raw_amount: 10 * G, display_amount: "10 GBYTE", role: "payment" },
      { address: "T1", asset: "base", raw_amount: 89 * G + 123, display_amount: "89.000000123 GBYTE", role: "change" }
    ]);
  });

  it("obyte_trace_origin accepts a unit or an address", async () => {
    const { call } = harness();
    expect((await call("obyte_trace_origin", { address: "T1" })).data).toMatchObject({ origin_address: "MAIN", hops: 1, wallet_type: "multi_address" });
    expect((await call("obyte_trace_origin", { unit: "pay" })).data).toMatchObject({
      unit: "pay",
      senders: ["MAIN"],
      origin_address: "MAIN",
      hops: 0,
      funding_sources: [{ address: "BANK", autonomous_agent: false, payments: 1, display_received: "100 GBYTE" }]
    });
    await expect(call("obyte_trace_origin", {})).rejects.toThrow(/exactly one of unit or address/);
    await expect(call("obyte_trace_origin", { unit: "pay", address: "T1" })).rejects.toThrow(/exactly one of unit or address/);
  });

  it("explains units it cannot trace", async () => {
    const { call } = harness();
    expect((await call("obyte_trace_origin", { unit: "agent-unit" })).error).toMatchObject({ code: "VALIDATION_ERROR" });
    expect((await call("obyte_detect_change", { unit: "missing" })).error).toMatchObject({ code: "HUB_ERROR" });
  });

  it("obyte_cluster_wallet sums the balance of the linked addresses", async () => {
    const { data } = await harness().call("obyte_cluster_wallet", { address: "MAIN" });
    expect(data.members.map((member: any) => member.address)).toEqual(["MAIN", "T1"]);
    expect(data.complete).toBe(true);
    expect(data.balance_summary.totals_by_asset.base.display_total).toBe("89.000000123");
  });
});
