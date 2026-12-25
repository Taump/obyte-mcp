import type { McpServer } from "@modelcontextprotocol/server";
import { isNetwork } from "../config.js";
import { envelopeConfig, executeEnvelope } from "../envelope.js";
import { sortMapLike } from "../jsonUtils.js";
import type { HubClients } from "../obyteClient.js";
import { assertNoSecrets } from "../secretGuard.js";
import type { RuntimeConfig } from "../types.js";
import type { ToolDefinition } from "./define.js";

const AMOUNTS_DESCRIPTION_NOTE =
  'Amounts: raw ledger amounts in this output are integers in the asset\'s smallest units (base is GBYTE with 9 decimals). Never show raw integers to users: prefer display_total fields when present, otherwise resolve decimals with obyte_resolve_asset or obyte_get_decimals_by_symbol_or_asset and divide by 10^decimals.';

function networkNote(config: RuntimeConfig): string {
  return `Network: this server serves both Obyte networks at once. Pass "network":"mainnet" or "network":"testnet" to choose; when omitted it defaults to ${config.defaultNetwork}. If the user has not made the network explicit, confirm which network they mean before calling.`;
}

function toolDescription(tool: ToolDefinition, config: RuntimeConfig): string {
  const parts = [tool.description, networkNote(config)];
  if (tool.amounts) parts.push(AMOUNTS_DESCRIPTION_NOTE);
  return parts.join("\n\n");
}

/**
 * Registers one tool with the MCP server. Every call goes through the same
 * pipeline: resolve the network, reject secret-like input, run the handler,
 * and wrap the result or error in the JSON envelope.
 */
export function registerTool(server: McpServer, clients: HubClients, config: RuntimeConfig, tool: ToolDefinition): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: toolDescription(tool, config),
      inputSchema: tool.schema as any,
      annotations: {
        title: tool.title,
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
        ...(tool.dryRun ? {} : { idempotentHint: true })
      }
    },
    async (args: unknown) => {
      const requested = (args as { network?: unknown } | null | undefined)?.network;
      const network = isNetwork(requested) ? requested : config.defaultNetwork;
      const client = clients[network];
      const text = await executeEnvelope(envelopeConfig(config, network), tool.name, () => client.retryCount, async () => {
        assertNoSecrets(args);
        const data = await tool.handler(args ?? {}, { client, network: config.networks[network], config, clients });
        return tool.sortOutput ? sortMapLike(data) : data;
      });
      return { content: [{ type: "text" as const, text }] };
    }
  );
}
