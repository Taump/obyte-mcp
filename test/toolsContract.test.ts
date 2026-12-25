import { describe, expect, it, vi } from "vitest";
import { buildRuntimeConfig } from "../src/config.js";
import { describeTools, registerTools } from "./helpers/harness.js";

/**
 * Characterisation of the public tool contract. The snapshot pins every tool's
 * name, order, title, description, annotations and input JSON schema: a diff
 * here is a change that MCP clients can observe.
 */

const neverFetch = vi.fn(async () => {
  throw new Error("network must not be used");
}) as unknown as typeof fetch;

function schemaOf(name: string, config = buildRuntimeConfig({}, {})) {
  const tool = registerTools(config, neverFetch).tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`tool ${name} not registered`);
  return tool.meta.inputSchema;
}

describe("tool contract", () => {
  it("registers the same tools with the same metadata and input schemas", () => {
    const { tools } = registerTools(buildRuntimeConfig({}, {}), neverFetch);
    expect(describeTools(tools)).toMatchSnapshot();
  });

  it("registers 33 uniquely named obyte_ tools", () => {
    const names = registerTools(buildRuntimeConfig({}, {}), neverFetch).tools.map((tool) => tool.name);
    expect(names).toHaveLength(33);
    expect(new Set(names).size).toBe(33);
    expect(names.every((name) => name.startsWith("obyte_"))).toBe(true);
  });

  it("names the configured default network in every description", () => {
    const { tools } = registerTools(buildRuntimeConfig({}, { network: "testnet" }), neverFetch);
    for (const tool of tools) expect(tool.meta.description).toContain("when omitted it defaults to testnet.");
  });

  it("marks only the dry-run tools as non-idempotent", () => {
    const { tools } = registerTools(buildRuntimeConfig({}, {}), neverFetch);
    const nonIdempotent = tools.filter((tool) => tool.meta.annotations.idempotentHint !== true).map((tool) => tool.name);
    expect(nonIdempotent).toEqual(["obyte_prepare_aa_dry_run", "obyte_dry_run_aa"]);
    for (const tool of tools) {
      expect(tool.meta.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: true });
    }
  });

  it("applies input defaults", () => {
    expect(schemaOf("obyte_analyze_address").parse({ address: "A" })).toEqual({
      address: "A",
      include_history: false,
      include_definition: true,
      include_attestations: true
    });
    expect(schemaOf("obyte_analyze_unit").parse({ unit: "U" })).toEqual({ unit: "U", include_aa_response_chain: true });
    expect(schemaOf("obyte_analyze_aa").parse({ address: "A" })).toEqual({ address: "A", include_balances: true, include_responses: false });
    expect(schemaOf("obyte_get_asset_holders").parse({ asset_or_symbol: "OUSD" })).toEqual({ asset_or_symbol: "OUSD", limit: 20 });
    expect(schemaOf("obyte_get_portfolio_summary").parse({ addresses: ["A"] })).toEqual({ addresses: ["A"], resolve_symbols: true });
    expect(schemaOf("obyte_get_witnesses").parse({})).toEqual({ update: false });
    expect(schemaOf("obyte_get_history").parse({ addresses: ["A"] })).toEqual({ addresses: ["A"], update_witnesses: false });
  });

  it("rejects unknown keys and unknown networks on every tool", () => {
    const { tools } = registerTools(buildRuntimeConfig({}, {}), neverFetch);
    for (const tool of tools) {
      expect(tool.meta.inputSchema.safeParse({ network: "othernet" }).success, tool.name).toBe(false);
      expect(tool.meta.inputSchema.safeParse({ definitely_not_a_field: 1 }).success, tool.name).toBe(false);
    }
  });

  it("requires exactly one of the single/plural AA fields", () => {
    const responses = schemaOf("obyte_get_aa_responses");
    expect(responses.safeParse({ aa: "A" }).success).toBe(true);
    expect(responses.safeParse({ aas: ["A", "B"] }).success).toBe(true);
    expect(responses.safeParse({}).success).toBe(false);
    expect(responses.safeParse({ aa: "A", aas: ["B"] }).success).toBe(false);

    const baseAas = schemaOf("obyte_get_aas_by_base_aas");
    expect(baseAas.safeParse({ base_aa: "A" }).success).toBe(true);
    expect(baseAas.safeParse({ base_aas: ["A"] }).success).toBe(true);
    expect(baseAas.safeParse({}).success).toBe(false);
    expect(baseAas.safeParse({ base_aa: "A", base_aas: ["B"] }).success).toBe(false);
  });

  it("bounds list sizes and JSON payloads", () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => `A${index}`);
    expect(schemaOf("obyte_get_balances").safeParse({ addresses: many(20) }).success).toBe(true);
    expect(schemaOf("obyte_get_balances").safeParse({ addresses: many(21) }).success).toBe(false);
    expect(schemaOf("obyte_get_balances").safeParse({ addresses: [] }).success).toBe(false);
    expect(schemaOf("obyte_get_data_feed").safeParse({ oracles: many(11), feed_name: "F" }).success).toBe(false);
    expect(schemaOf("obyte_get_asset_holders").safeParse({ asset_or_symbol: "X", limit: 101 }).success).toBe(false);
    expect(schemaOf("obyte_get_aa_state_vars").safeParse({ address: "A", var_prefix: "p".repeat(129) }).success).toBe(false);

    const dryRun = schemaOf("obyte_dry_run_aa");
    expect(dryRun.safeParse({ address: "A", trigger: { data: "x".repeat(64 * 1024) } }).success).toBe(false);
    expect(dryRun.safeParse({ address: "A", trigger: { data: "x".repeat(1024) } }).success).toBe(true);
    expect(schemaOf("obyte_prepare_aa_dry_run").safeParse({ address: "A", trigger: { data: "x".repeat(64 * 1024) } }).success).toBe(false);
    expect(schemaOf("obyte_execute_getter").safeParse({ address: "A", getter: "g" }).success).toBe(true);
    expect(schemaOf("obyte_get_symbol_by_asset").safeParse({ asset: null }).success).toBe(true);
  });
});
