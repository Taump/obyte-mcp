import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRuntimeConfig } from "../src/config.js";
import { registerTools } from "./helpers/harness.js";

/**
 * Characterisation of what each tool does on the wire and what it returns:
 * the hub endpoint and JSON body it posts, and the envelope it produces from a
 * canned hub. Nothing here touches the network.
 */

const ASSET = "A".repeat(43) + "=";
const UNREGISTERED = "Zz+9".repeat(10) + "abc=";

const REGISTRY_VARS: Record<string, unknown> = {
  [`a2s_${ASSET}`]: "TKN",
  s2a_TKN: ASSET,
  [`current_desc_${ASSET}`]: "DESCHASH",
  decimals_DESCHASH: 2
};

function hubData(path: string, body: Record<string, any>): unknown {
  switch (path) {
    case "get_witnesses":
      return ["W1", "W2"];
    case "get_balances":
      return { ZADDR: { base: { stable: 1, pending: 2 } }, ADDR: { [ASSET]: { stable: 500, pending: 0 }, base: { stable: 10, pending: 0 } } };
    case "get_aa_state_vars": {
      const prefix = body.var_prefix as string | undefined;
      if (prefix !== undefined && prefix in REGISTRY_VARS) return { [prefix]: REGISTRY_VARS[prefix] };
      if (prefix !== undefined && /^(a2s_|s2a_|current_desc_|decimals_)/.test(prefix)) return {};
      return { zeta: 1, alpha: { b: 2, a: 1 } };
    }
    case "get_joint":
      return { joint: { unit: { unit: body.unit, messages: [] } } };
    case "execute_getter":
      return { result: 42 };
    case "get_aa_balances":
      return { balances: { [ASSET]: 1234, base: 5 } };
    default:
      return { echo: path };
  }
}

function fakeHub() {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: unknown, init: any) => {
    const text = String(url);
    const path = text.slice(text.lastIndexOf("/") + 1);
    calls.push(`${text} ${init.body}`);
    return new Response(JSON.stringify({ data: hubData(path, JSON.parse(init.body)) }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function harness(env: NodeJS.ProcessEnv = {}) {
  const hub = fakeHub();
  return { ...registerTools(buildRuntimeConfig(env, {}), hub.fetchImpl), hubCalls: hub.calls };
}

beforeEach(() => {
  vi.stubEnv("OBYTE_NO_UPDATE_CHECK", "1");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const RAW_CALLS: Array<[string, Record<string, unknown>]> = [
  ["obyte_get_last_mci", {}],
  ["obyte_get_peers", { network: "testnet" }],
  ["obyte_get_witnesses", {}],
  ["obyte_get_witnesses", { update: true }],
  ["obyte_get_joint", { unit: "UNIT" }],
  ["obyte_get_balances", { addresses: ["ZADDR", "ADDR"] }],
  ["obyte_get_profile_units", { addresses: ["ADDR"] }],
  ["obyte_get_definition", { address: "ADDR" }],
  ["obyte_get_data_feed", { oracles: ["ORACLE"], feed_name: "GBYTE_USD" }],
  ["obyte_get_data_feed", { oracles: ["ORACLE"], feed_name: "GBYTE_USD", ifnone: null }],
  ["obyte_get_history", { addresses: ["ADDR"] }],
  ["obyte_get_history", { addresses: ["ADDR"], witnesses: ["MYW"] }],
  ["obyte_get_history", { addresses: ["ADDR"], update_witnesses: true }],
  ["obyte_get_attestation", { attestor_address: "ATT", field: "email", value: "a@b.c" }],
  ["obyte_get_attestations", { address: "ADDR" }],
  ["obyte_get_aa_response_chain", { trigger_unit: "TRIGGER" }],
  ["obyte_get_aa_responses", { aa: "AA1" }],
  ["obyte_get_aa_responses", { aas: ["AA1", "AA2"] }],
  ["obyte_get_aas_by_base_aas", { base_aa: "BASE1" }],
  ["obyte_get_aas_by_base_aas", { base_aas: ["BASE1", "BASE2"] }],
  ["obyte_dry_run_aa", { address: "AA1", trigger: { outputs: { base: 10000 }, data: { x: 1 } } }],
  ["obyte_execute_getter", { address: "AA1", getter: "get_price" }],
  ["obyte_execute_getter", { address: "AA1", getter: "get_price", args: [1, "two"] }],
  ["obyte_get_aa_balances", { address: "AA1" }],
  ["obyte_get_aa_state_vars", { address: "AA1" }],
  ["obyte_get_aa_state_vars", { address: "AA1", var_prefix: "p", var_prefix_from: "a", var_prefix_to: "z" }]
];

const COMPOSITE_CALLS: Array<[string, Record<string, unknown>]> = [
  ["obyte_analyze_address", { address: "ADDR" }],
  ["obyte_analyze_address", { address: "ADDR", include_history: true, include_definition: false, include_attestations: false, network: "testnet" }],
  ["obyte_analyze_unit", { unit: "UNIT" }],
  ["obyte_analyze_unit", { unit: "UNIT", include_aa_response_chain: false }],
  ["obyte_analyze_aa", { address: "AA1" }],
  ["obyte_analyze_aa", { address: "AA1", state_var_prefix: "pool_", include_balances: false, include_responses: true }],
  ["obyte_resolve_asset", { value: "gbyte" }],
  ["obyte_resolve_asset", { value: "tkn" }],
  ["obyte_resolve_asset", { value: ASSET }],
  ["obyte_resolve_asset", { value: UNREGISTERED }],
  ["obyte_resolve_asset", { value: "NOPE" }],
  ["obyte_resolve_asset", { value: "TKN", network: "testnet" }],
  ["obyte_resolve_asset", { value: "TKN", network: "testnet", token_registry_address: "CUSTOMREG" }],
  ["obyte_prepare_aa_dry_run", { address: "AA1", trigger: { outputs: { base: 10000 } } }],
  ["obyte_get_portfolio_summary", { addresses: ["ZADDR", "ADDR"] }],
  ["obyte_get_portfolio_summary", { addresses: ["ADDR"], resolve_symbols: false }],
  ["obyte_get_portfolio_summary", { addresses: ["ADDR"], network: "testnet" }],
  ["obyte_get_network_info", {}],
  ["obyte_get_network_info", { network: "testnet" }]
];

const SYMBOL_CALLS: Array<[string, Record<string, unknown>]> = [
  ["obyte_get_official_token_registry_address", {}],
  ["obyte_get_official_token_registry_address", { network: "testnet" }],
  ["obyte_get_official_token_registry_address", { network: "testnet", token_registry_address: "CUSTOMREG" }],
  ["obyte_get_symbol_by_asset", { asset: null }],
  ["obyte_get_symbol_by_asset", { asset: ASSET }],
  ["obyte_get_symbol_by_asset", { asset: UNREGISTERED }],
  ["obyte_get_symbol_by_asset", { asset: ASSET, network: "testnet" }],
  ["obyte_get_asset_by_symbol", { symbol: "kbyte" }],
  ["obyte_get_asset_by_symbol", { symbol: "tkn" }],
  ["obyte_get_asset_by_symbol", { symbol: "NOPE", token_registry_address: "CUSTOMREG" }],
  ["obyte_get_decimals_by_symbol_or_asset", { symbol_or_asset: "MBYTE" }],
  ["obyte_get_decimals_by_symbol_or_asset", { symbol_or_asset: "tkn" }],
  ["obyte_get_decimals_by_symbol_or_asset", { symbol_or_asset: ASSET }],
  ["obyte_get_decimals_by_symbol_or_asset", { symbol_or_asset: "NOPE" }],
  ["obyte_get_decimals_by_symbol_or_asset", { symbol_or_asset: UNREGISTERED }]
];

describe("tool wire behaviour", () => {
  it.each([
    ["raw hub tools", RAW_CALLS],
    ["composite tools", COMPOSITE_CALLS],
    ["symbol tools", SYMBOL_CALLS]
  ])("%s post the same hub requests and return the same envelopes", async (_family, calls) => {
    const transcript = [];
    for (const [name, args] of calls) {
      // A fresh harness per call keeps the witnesses cache from leaking between cases.
      const { callText, hubCalls } = harness();
      const envelope = (await callText(name, args)).split("\n");
      transcript.push({ tool: name, args, hubCalls, envelope });
    }
    expect(transcript).toMatchSnapshot();
  });

  it("exercises every registered tool except those with dedicated tests", () => {
    const covered = new Set([...RAW_CALLS, ...COMPOSITE_CALLS, ...SYMBOL_CALLS].map(([name]) => name));
    const registered = harness().tools.map((tool) => tool.name);
    expect(registered.filter((name) => !covered.has(name))).toEqual([
      "obyte_get_asset_holders",
      "obyte_detect_change",
      "obyte_trace_origin",
      "obyte_cluster_wallet"
    ]);
  });

  it("reuses cached witnesses across history calls on the same network only", async () => {
    const { call, hubCalls } = harness();
    await call("obyte_get_history", { addresses: ["A"] });
    await call("obyte_get_history", { addresses: ["B"] });
    await call("obyte_get_history", { addresses: ["C"], network: "testnet" });
    expect(hubCalls.map((entry) => entry.split(" ")[0])).toEqual([
      "https://obyte.org/api/get_witnesses",
      "https://obyte.org/api/get_history",
      "https://obyte.org/api/get_history",
      "https://testnet.obyte.org/api/get_witnesses",
      "https://testnet.obyte.org/api/get_history"
    ]);
    const info = await call("obyte_get_network_info", {});
    expect(info.data.witnesses_cache.mainnet).toMatchObject({ hasValue: true, ttlMs: 600_000 });
    expect(info.data.witnesses_cache.testnet).toMatchObject({ hasValue: true, ttlMs: 600_000 });
  });

  it("sorts map-like output for the four map tools and leaves other tools untouched", async () => {
    const { call } = harness();
    const stateVars = await call("obyte_get_aa_state_vars", { address: "AA1" });
    expect(JSON.stringify(stateVars.data)).toBe('{"alpha":{"a":1,"b":2},"zeta":1}');
    const balances = await call("obyte_get_balances", { addresses: ["ZADDR", "ADDR"] });
    expect(Object.keys(balances.data)).toEqual(["ADDR", "ZADDR"]);
    const aaBalances = await call("obyte_get_aa_balances", { address: "AA1" });
    expect(Object.keys(aaBalances.data)).toEqual([ASSET, "base"]);
    const portfolio = await call("obyte_get_portfolio_summary", { addresses: ["ZADDR", "ADDR"] });
    expect(Object.keys(portfolio.data)).toEqual(["addresses", "amounts_note", "balances", "totals_by_asset"]);

    const analyzed = await call("obyte_analyze_aa", { address: "AA1", state_var_prefix: "x" });
    expect(JSON.stringify(analyzed.data.state_vars)).toBe('{"zeta":1,"alpha":{"b":2,"a":1}}');
    expect(Object.keys(analyzed.data)).toEqual(["address", "balances", "balance_summary", "state_vars"]);
  });

  it("falls back to the default network when the handler sees an unknown network", async () => {
    const { call, hubCalls } = harness({ OBYTE_NETWORK: "testnet" });
    const result = await call("obyte_get_last_mci", { network: "othernet" }, { validate: false });
    expect(result.meta.network).toBe("testnet");
    expect(hubCalls).toEqual(["https://testnet.obyte.org/api/get_last_mci {}"]);
  });

  it("tolerates missing arguments", async () => {
    const { call } = harness();
    const result = await call("obyte_get_last_mci", undefined, { validate: false });
    expect(result).toMatchObject({ ok: true, data: { echo: "get_last_mci" } });
  });
});

describe("tool envelopes", () => {
  it("rejects secret-like input before any hub request", async () => {
    const { call, hubCalls } = harness();
    const result = await call("obyte_dry_run_aa", { address: "AA1", trigger: { data: { private_key: "abc" } } });
    expect(result).toEqual({
      ok: false,
      meta: {
        network: "mainnet",
        hub: "https://obyte.org/api",
        tool: "obyte_dry_run_aa",
        request_id: "<request_id>",
        duration_ms: 0,
        retry_count: 0,
        truncated: false
      },
      error: {
        code: "SECRET_INPUT_REJECTED",
        message: "Secret-like input was rejected. This MCP server never needs private keys, seeds, mnemonics, xprv values, or passphrases.",
        details: { path: ["trigger", "data", "private_key"], reason: "secret-like field name" }
      }
    });
    expect(hubCalls).toEqual([]);
  });

  it("applies the secret guard to every tool, including ones that ignore the field", async () => {
    const { tools, call, hubCalls } = harness();
    for (const tool of tools) {
      const result = await call(tool.name, { mnemonic: "x" }, { validate: false });
      expect(result.error?.code, tool.name).toBe("SECRET_INPUT_REJECTED");
    }
    expect(hubCalls).toEqual([]);
  });

  it("reports hub errors with the hub's message and no retry", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "unit not found" }), { status: 400 })) as unknown as typeof fetch;
    const { call } = registerTools(buildRuntimeConfig({}, {}), fetchImpl);
    const result = await call("obyte_get_joint", { unit: "UNIT" });
    expect(result.ok).toBe(false);
    expect(result.error).toEqual({ code: "HUB_ERROR", message: "unit not found", details: { status: 400, path: "get_joint" } });
    expect(result.meta.retry_count).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports hub errors delivered with HTTP 200", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "bad address" }), { status: 200 })) as unknown as typeof fetch;
    const { call } = registerTools(buildRuntimeConfig({}, {}), fetchImpl);
    const result = await call("obyte_get_definition", { address: "X" });
    expect(result.error).toEqual({ code: "HUB_ERROR", message: "bad address", details: { path: "get_definition" } });
  });

  it("counts a successful retry in meta.retry_count", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("oops", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: 7 }), { status: 200 })) as unknown as typeof fetch;
    const { call } = registerTools(buildRuntimeConfig({}, {}), fetchImpl);
    const result = await call("obyte_get_last_mci", {});
    expect(result).toMatchObject({ ok: true, data: 7, meta: { retry_count: 1 } });
  });

  it("maps transport failures to NETWORK_ERROR after one retry", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const { call } = registerTools(buildRuntimeConfig({}, {}), fetchImpl);
    const result = await call("obyte_get_peers", {});
    expect(result.error).toEqual({ code: "NETWORK_ERROR", message: "fetch failed", details: { path: "get_peers" } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("degrades optional sections of analyze tools instead of failing the call", async () => {
    const fetchImpl = vi.fn(async (url: unknown) => {
      const path = String(url).split("/").pop();
      if (path === "get_definition" || path === "get_attestations" || path === "get_aa_response_chain") {
        return new Response(JSON.stringify({ error: `no ${path}` }), { status: 400 });
      }
      if (path === "get_joint") return new Response(JSON.stringify({ data: { joint: { unit: {} } } }), { status: 200 });
      return new Response(JSON.stringify({ data: {} }), { status: 200 });
    }) as unknown as typeof fetch;
    const { call } = registerTools(buildRuntimeConfig({}, {}), fetchImpl);

    const address = await call("obyte_analyze_address", { address: "ADDR" });
    expect(address.ok).toBe(true);
    expect(address.data.definition).toEqual({ error: "ObyteMcpError: no get_definition" });
    expect(address.data.attestations).toEqual({ error: "ObyteMcpError: no get_attestations" });

    const unit = await call("obyte_analyze_unit", { unit: "UNIT" });
    expect(unit.data).toEqual({ unit: "UNIT", joint: { unit: {} }, aa_response_chain: null });
  });

  it("truncates oversized tool output to the configured limit", async () => {
    const fetchImpl = vi.fn(
      async () => new Response(JSON.stringify({ data: { blob: "x".repeat(100_000) } }), { status: 200 })
    ) as unknown as typeof fetch;
    const tools = registerTools(buildRuntimeConfig({ OBYTE_MAX_OUTPUT_BYTES: "16384" }, {}), fetchImpl);
    const tool = tools.tools.find((candidate) => candidate.name === "obyte_get_joint")!;
    const text = (await tool.handler({ unit: "UNIT" })).content[0]!.text;
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(16_384);
    const parsed = JSON.parse(text);
    expect(parsed.meta.truncated).toBe(true);
    expect(parsed.meta.truncation_reason).toBe("response exceeded OBYTE_MAX_OUTPUT_BYTES");
    expect(parsed.data.blob.endsWith("...[truncated]")).toBe(true);
  });

  it("returns a single text content block", async () => {
    const { tools } = harness();
    const result = await tools.find((tool) => tool.name === "obyte_get_last_mci")!.handler({});
    expect(Object.keys(result)).toEqual(["content"]);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]!.type).toBe("text");
    // Pretty-printed with two-space indentation.
    expect(result.content[0]!.text.startsWith('{\n  "ok": true,\n  "meta": {\n    "network": "mainnet",')).toBe(true);
  });
});

describe("obyte_get_asset_holders", () => {
  const page = (data: unknown): string => `<html><script type="application/json" id="__NUXT_DATA__">${JSON.stringify(data)}</script></html>`;
  // Nuxt devalue payload: every object value / array item is an index into the same array.
  const payload = [
    { data: 1 },
    { "asset:TKN": 2 },
    { holders: 3, decimals: 4, name: 5, supply: 6, endHolders: 7 },
    [8, 12],
    2,
    "TKN",
    100000,
    false,
    { address: 9, balance: 10, asset: 11 },
    "HOLDER1",
    50000,
    ASSET,
    { address: 13, balance: 14, asset: 11 },
    "HOLDER2",
    2550
  ];

  it("reads holders from the explorer of the selected network using the configured timeout", async () => {
    const explorerFetch = vi.fn(async () => new Response(page(payload), { status: 200 }));
    vi.stubGlobal("fetch", explorerFetch);
    const { call, hubCalls } = harness();

    const result = await call("obyte_get_asset_holders", { asset_or_symbol: "TKN", network: "testnet" });
    expect(explorerFetch.mock.calls.map((entry: any[]) => entry[0])).toEqual(["https://testnetexplorer.obyte.org/asset/TKN"]);
    expect(hubCalls).toEqual([]);
    expect(result).toEqual({
      ok: true,
      meta: {
        network: "testnet",
        hub: "https://testnet.obyte.org/api",
        tool: "obyte_get_asset_holders",
        request_id: "<request_id>",
        duration_ms: 0,
        retry_count: 0,
        truncated: false
      },
      data: {
        input: "TKN",
        network: "testnet",
        asset: ASSET,
        name: "TKN",
        decimals: 2,
        supply_raw: 100000,
        supply_display: "1000",
        holders: [
          { address: "HOLDER1", raw_balance: 50000, display_balance: "500" },
          { address: "HOLDER2", raw_balance: 2550, display_balance: "25.5" }
        ],
        holders_returned: 2,
        more_holders_available: true,
        explorer_asset_url: "https://testnetexplorer.obyte.org/asset/TKN",
        source_note:
          "Data from the Obyte explorer (a centralized convenience service, not the hub), sorted by balance descending and may lag the ledger slightly. raw amounts are smallest units; display values are already divided by 10^decimals."
      }
    });
    expect(Object.keys(result.data)).toEqual([
      "input",
      "network",
      "asset",
      "name",
      "decimals",
      "supply_raw",
      "supply_display",
      "holders",
      "holders_returned",
      "more_holders_available",
      "explorer_asset_url",
      "source_note"
    ]);

    const limited = await call("obyte_get_asset_holders", { asset_or_symbol: "TKN", limit: 1 });
    expect(explorerFetch.mock.calls.at(-1)![0]).toBe("https://explorer.obyte.org/asset/TKN");
    expect(limited.data.holders).toEqual([{ address: "HOLDER1", raw_balance: 50000, display_balance: "500" }]);
    expect(limited.data.more_holders_available).toBe(true);
  });

  it("defaults to 20 holders when the handler receives no limit", async () => {
    const many = [{ data: 1 }, { "asset:TKN": 2 }, { holders: 3 }, Array.from({ length: 30 }, (_, index) => 4 + index * 3)] as unknown[];
    for (let index = 0; index < 30; index += 1) many.push({ address: 5 + index * 3, balance: 6 + index * 3 }, `H${index}`, 1000 - index);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(page(many), { status: 200 })));
    const { call } = harness();
    const result = await call("obyte_get_asset_holders", { asset_or_symbol: "TKN" }, { validate: false });
    expect(result.data.holders_returned).toBe(20);
  });
});
