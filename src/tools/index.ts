import type { McpServer } from "@modelcontextprotocol/server";
import type { HubClients } from "../obyteClient.js";
import type { RuntimeConfig } from "../types.js";
import { compositeTools } from "./composite.js";
import type { ToolDefinition } from "./define.js";
import { hubTools } from "./hub.js";
import { registerTool } from "./register.js";
import { symbolTools } from "./symbols.js";
import { walletTools } from "./wallet.js";

/**
 * Every tool the server exposes, in the order clients see them in tools/list.
 * To add a tool family, define its tools with `defineTool` in a new module
 * under src/tools/ and append the array here.
 */
export const obyteTools: readonly ToolDefinition[] = [...compositeTools, ...walletTools, ...hubTools, ...symbolTools];

export function registerObyteTools(server: McpServer, clients: HubClients, config: RuntimeConfig): void {
  for (const tool of obyteTools) registerTool(server, clients, config, tool);
}
