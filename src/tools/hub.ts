import * as schemas from "../schemas.js";
import { checkForUpdate } from "../updateCheck.js";
import { defineTool } from "./define.js";
import type { ToolDefinition } from "./define.js";

/** Server diagnostics plus one thin tool per hub endpoint, returning the hub's data as-is. */
export const hubTools: ToolDefinition[] = [
  defineTool({
    name: "obyte_get_network_info",
    title: "Get Obyte Network Info",
    schema: schemas.networkInfoSchema,
    description:
      "Returns the effective MCP runtime configuration for both networks: default network, per-network hub URL and token registry, config precedence, limits, witnesses cache metadata, and whether a newer obyte-mcp version is published (mention it to the user when update_available is true). Use before other calls when network selection matters.",
    handler: async (_args, { config, clients }) => ({
      default_network: config.defaultNetwork,
      default_network_source: config.defaultNetworkSource,
      networks: config.networks,
      limits: {
        timeout_ms: config.timeoutMs,
        max_concurrency: config.maxConcurrency,
        max_output_bytes: config.maxOutputBytes,
        source: config.limitsSource
      },
      witnesses_cache: {
        mainnet: clients.mainnet.getWitnessesCacheInfo(),
        testnet: clients.testnet.getWitnessesCacheInfo()
      },
      update: await checkForUpdate()
    })
  }),
  defineTool({
    name: "obyte_get_last_mci",
    title: "Get Last MCI",
    schema: schemas.networkOnlySchema,
    description: "Raw hub read. Returns the last main chain index known by the selected Obyte hub.",
    handler: async (_args, { client }) => client.getLastMci()
  }),
  defineTool({
    name: "obyte_get_peers",
    title: "Get Hub Peers",
    schema: schemas.networkOnlySchema,
    description: "Raw hub read. Returns peers known by the selected Obyte hub. Use for network diagnostics, not address analysis.",
    handler: async (_args, { client }) => client.getPeers()
  }),
  defineTool({
    name: "obyte_get_witnesses",
    title: "Get Witnesses",
    schema: schemas.getWitnessesSchema,
    description:
      "Raw hub read. Returns witnesses for the selected network. Results are cached in memory for 10 minutes per network+hub unless update is true.",
    handler: async (args, { client }) => client.getWitnesses(args.update)
  }),
  defineTool({
    name: "obyte_get_joint",
    title: "Get Joint",
    schema: schemas.getJointSchema,
    description: "Raw hub read. Fetches the joint for one unit hash from the selected hub.",
    handler: async (args, { client }) => client.getJoint(args.unit)
  }),
  defineTool({
    name: "obyte_get_balances",
    title: "Get Balances",
    schema: schemas.addressesSchema,
    amounts: true,
    sortOutput: true,
    description: "Raw hub read. Fetches balances for 1 to 20 addresses. Use obyte_get_portfolio_summary for agent-friendly summaries with decimals-adjusted display totals.",
    handler: async (args, { client }) => client.getBalances(args.addresses)
  }),
  defineTool({
    name: "obyte_get_profile_units",
    title: "Get Profile Units",
    schema: schemas.addressesSchema,
    description: "Raw hub read. Returns profile units for 1 to 20 addresses when available.",
    handler: async (args, { client }) => client.getProfileUnits(args.addresses)
  }),
  defineTool({
    name: "obyte_get_definition",
    title: "Get Address Definition",
    schema: schemas.getDefinitionSchema,
    description: "Raw hub read. Returns the definition of one Obyte address.",
    handler: async (args, { client }) => client.getDefinition(args.address)
  }),
  defineTool({
    name: "obyte_get_data_feed",
    title: "Get Data Feed",
    schema: schemas.getDataFeedSchema,
    description: "Raw hub read. Reads a data feed by oracle addresses and feed name. Oracle arrays are limited to 10 entries.",
    handler: async (args, { client }) => client.getDataFeed(args.oracles, args.feed_name, args.ifnone)
  }),
  defineTool({
    name: "obyte_get_history",
    title: "Get Address History",
    schema: schemas.getHistorySchema,
    amounts: true,
    description:
      "Raw hub read. Returns history for 1 to 20 addresses. If witnesses are omitted, the server uses the 10-minute witnesses cache or fetches witnesses from the hub.",
    handler: async (args, { client }) => client.getHistory(args.addresses, args.witnesses, args.update_witnesses)
  }),
  defineTool({
    name: "obyte_get_attestation",
    title: "Get Attestation",
    schema: schemas.getAttestationSchema,
    description: "Raw hub read. Looks up one attestation by attestor address, field, and value.",
    handler: async (args, { client }) => client.getAttestation(args.attestor_address, args.field, args.value)
  }),
  defineTool({
    name: "obyte_get_attestations",
    title: "Get Address Attestations",
    schema: schemas.getAttestationsSchema,
    description: "Raw hub read. Returns attestations associated with one address.",
    handler: async (args, { client }) => client.getAttestations(args.address)
  }),
  defineTool({
    name: "obyte_get_aa_response_chain",
    title: "Get AA Response Chain",
    schema: schemas.triggerUnitSchema,
    amounts: true,
    description: "Raw hub read. Returns the autonomous-agent response chain for a trigger unit.",
    handler: async (args, { client }) => client.getAaResponseChain(args.trigger_unit)
  }),
  defineTool({
    name: "obyte_get_aa_responses",
    title: "Get AA Responses",
    schema: schemas.aaOrAasSchema,
    amounts: true,
    description: "Raw hub read. Returns AA responses for one AA address or up to 20 AA addresses.",
    handler: async (args, { client }) => client.getAaResponses(args.aa ?? args.aas!)
  }),
  defineTool({
    name: "obyte_get_aas_by_base_aas",
    title: "Get AAs By Base AAs",
    schema: schemas.baseAaOrAasSchema,
    description: "Raw hub read. Returns AAs derived from one base AA or up to 20 base AAs.",
    handler: async (args, { client }) => client.getAasByBaseAas(args.base_aa ?? args.base_aas!)
  }),
  defineTool({
    name: "obyte_dry_run_aa",
    title: "Dry Run AA",
    schema: schemas.dryRunAaSchema,
    dryRun: true,
    amounts: true,
    description:
      "Raw hub dry run. Simulates triggering an autonomous agent with a JSON trigger payload. It does not sign or broadcast. Not retried by default and not marked idempotent.",
    handler: async (args, { client }) => client.dryRunAa(args.address, args.trigger)
  }),
  defineTool({
    name: "obyte_execute_getter",
    title: "Execute AA Getter",
    schema: schemas.executeGetterSchema,
    description: "Raw hub read. Executes an autonomous-agent getter with optional JSON args and returns the getter result.",
    handler: async (args, { client }) => client.executeGetter(args.address, args.getter, args.args)
  }),
  defineTool({
    name: "obyte_get_aa_balances",
    title: "Get AA Balances",
    schema: schemas.aaAddressSchema,
    amounts: true,
    sortOutput: true,
    description: "Raw hub read. Returns balances held by one autonomous agent address. Use obyte_analyze_aa for a decimals-aware summary.",
    handler: async (args, { client }) => client.getAaBalances(args.address)
  }),
  defineTool({
    name: "obyte_get_aa_state_vars",
    title: "Get AA State Vars",
    schema: schemas.getAaStateVarsSchema,
    amounts: true,
    sortOutput: true,
    description:
      "Raw hub read. Returns autonomous-agent state variables, optionally bounded by prefix/range. State vars holding amounts are raw smallest units. Prefix length is limited to 128 characters. Map-like output is sorted by key.",
    handler: async (args, { client }) => client.getAaStateVars(args.address, args.var_prefix, args.var_prefix_from, args.var_prefix_to)
  })
];
