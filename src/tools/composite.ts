import { summarizeBalanceAmounts } from "../amounts.js";
import { fetchAssetHolders } from "../explorerClient.js";
import { assetExplorerUrl } from "../explorerUrls.js";
import * as schemas from "../schemas.js";
import { resolveAsset } from "../symbols.js";
import { defineTool, registryOptions } from "./define.js";
import type { ToolDefinition } from "./define.js";

/** Recommended, agent-facing tools: each combines several reads into one decimals-aware answer. */
export const compositeTools: ToolDefinition[] = [
  defineTool({
    name: "obyte_analyze_address",
    title: "Analyze Obyte Address",
    schema: schemas.analyzeAddressSchema,
    amounts: true,
    description:
      "Recommended first tool whenever the user pastes an Obyte address (a 32-character base32 string) or asks about an Obyte wallet, balance, or account. Returns balances with a decimals-aware balance_summary (symbols, decimals, display totals), plus optional definition, profile units, attestations, and bounded history. Use this instead of several raw calls. Output is a stable JSON envelope and may be truncated.",
    handler: async (args, { client, network }) => {
      const [balances, profileUnits, definition, attestations, history] = await Promise.all([
        client.getBalances([args.address]),
        client.getProfileUnits([args.address]),
        args.include_definition ? client.getDefinition(args.address).catch((error) => ({ error: String(error) })) : undefined,
        args.include_attestations ? client.getAttestations(args.address).catch((error) => ({ error: String(error) })) : undefined,
        args.include_history ? client.getHistory([args.address]).catch((error) => ({ error: String(error) })) : undefined
      ]);
      const balanceSummary = await summarizeBalanceAmounts(client, balances, { ...registryOptions(network), network: network.network });
      return {
        address: args.address,
        balances,
        balance_summary: balanceSummary,
        profile_units: profileUnits,
        definition,
        attestations,
        history
      };
    }
  }),
  defineTool({
    name: "obyte_analyze_unit",
    title: "Analyze Obyte Unit",
    schema: schemas.analyzeUnitSchema,
    amounts: true,
    description:
      "Recommended tool whenever the user pastes an Obyte unit hash (a 44-character base64 string, usually ending in \"=\") or asks about an Obyte transaction. Fetches the joint and, when requested, follows the AA response chain for trigger units. Payment output amounts are raw smallest units. Output is hub data wrapped in a stable JSON envelope.",
    handler: async (args, { client }) => ({
      unit: args.unit,
      joint: await client.getJoint(args.unit),
      aa_response_chain: args.include_aa_response_chain ? await client.getAaResponseChain(args.unit).catch(() => null) : undefined
    })
  }),
  defineTool({
    name: "obyte_analyze_aa",
    title: "Analyze Autonomous Agent",
    schema: schemas.analyzeAaSchema,
    amounts: true,
    description:
      "Recommended tool for summarizing an Obyte autonomous agent (AA). Returns AA balances with a decimals-aware balance_summary, selected state vars by prefix, and optional AA responses. Use for AA debugging or state inspection. State var amounts are raw smallest units. State vars are sorted by key and output may be truncated.",
    handler: async (args, { client, network }) => {
      const balances = args.include_balances ? await client.getAaBalances(args.address) : undefined;
      const [balanceSummary, stateVars, aaResponses] = await Promise.all([
        balances !== undefined
          ? summarizeBalanceAmounts(client, balances, { ...registryOptions(network), network: network.network })
          : undefined,
        args.state_var_prefix ? client.getAaStateVars(args.address, args.state_var_prefix) : undefined,
        args.include_responses ? client.getAaResponses(args.address) : undefined
      ]);
      return {
        address: args.address,
        balances,
        balance_summary: balanceSummary,
        state_vars: stateVars,
        aa_responses: aaResponses
      };
    }
  }),
  defineTool({
    name: "obyte_resolve_asset",
    title: "Resolve Obyte Asset",
    schema: schemas.resolveAssetSchema,
    description:
      "Recommended tool for resolving an Obyte asset id (44-character base64 string) or token symbol (like GBYTE or OUSD) in the selected network's registry. Symbols are uppercased before lookup, so \"ousd\" and \"OUSD\" both work; asset ids stay case-sensitive. Returns asset, symbol, and decimals when available, or asset/symbol null with a note when the symbol is not registered. Always call this (or obyte_get_decimals_by_symbol_or_asset) before presenting amounts of unknown assets to users. Registry mappings are convenience metadata, not proof of legitimacy.",
    handler: async (args, { client, network }) => {
      const result = await resolveAsset(client, args.value, registryOptions(network, args.token_registry_address));
      // An unresolved symbol has no explorer page; linking one would 404.
      if (result.asset === null && result.symbol === null) return result;
      const urlTarget = result.symbol ?? args.value;
      return {
        ...result,
        explorer_asset_url: assetExplorerUrl(network.network, urlTarget),
        holders_hint:
          "Open explorer_asset_url to see the asset description and current holders. Explorer amounts are already in display units - do not divide them by 10^decimals again."
      };
    }
  }),
  defineTool({
    name: "obyte_get_asset_holders",
    title: "Get Asset Holders",
    schema: schemas.assetHoldersSchema,
    amounts: true,
    description:
      'Recommended tool whenever the user asks who holds an Obyte asset, wants a top-holders list, or asks about distribution/concentration of a token. Accepts a token symbol (like GBYTE or OUSD) or a 44-character asset id and returns holders sorted by balance descending with raw and display amounts, plus total supply. Data comes from the Obyte explorer (a centralized convenience service), not the hub, and may lag slightly. Up to 100 holders per call.',
    handler: async (args, { network, config }) =>
      fetchAssetHolders({
        network: network.network,
        value: args.asset_or_symbol,
        // The schema defaults this to 20; the fallback covers callers that bypass schema parsing.
        limit: args.limit ?? 20,
        timeoutMs: config.timeoutMs
      })
  }),
  defineTool({
    name: "obyte_prepare_aa_dry_run",
    title: "Prepare AA Dry Run",
    schema: schemas.prepareAaDryRunSchema,
    dryRun: true,
    amounts: true,
    description:
      "Recommended tool for simulating an Obyte autonomous-agent trigger through the selected network's hub. Trigger and response amounts are raw smallest units (1 GBYTE = 1e9 bytes) - convert user-facing amounts before building the trigger. This does not sign, broadcast, or mutate local state. Dry-run tools are not marked idempotent and are not retried by default.",
    handler: async (args, { client }) => ({ address: args.address, dry_run: await client.dryRunAa(args.address, args.trigger) })
  }),
  defineTool({
    name: "obyte_get_portfolio_summary",
    title: "Get Portfolio Summary",
    schema: schemas.portfolioSummarySchema,
    amounts: true,
    sortOutput: true,
    description:
      "Recommended tool for summarizing balances for up to 20 addresses. Returns raw balances plus totals_by_asset with symbols, decimals, and display totals already divided by 10^decimals (resolve_symbols controls registry lookups). Use for user-facing balance explanations rather than raw get_balances.",
    handler: async (args, { client, network }) => {
      const balances = await client.getBalances(args.addresses);
      const summary = await summarizeBalanceAmounts(client, balances, {
        ...registryOptions(network, args.token_registry_address),
        resolve: args.resolve_symbols,
        maxResolvedAssets: 20,
        network: network.network
      });
      return { addresses: args.addresses, balances, ...summary };
    }
  })
];
