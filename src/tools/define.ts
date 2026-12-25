import type { z } from "zod/v4";
import type { HubClients, ObyteHttpClient } from "../obyteClient.js";
import type { SymbolOptions } from "../symbols.js";
import type { NetworkConfig, RuntimeConfig } from "../types.js";

/** What a tool handler gets for one call, after the request's `network` has been resolved. */
export interface ToolContext {
  /** Hub client of the resolved network. */
  client: ObyteHttpClient;
  /** Config of the resolved network. */
  network: NetworkConfig;
  /** Full runtime config, for the few tools that report on or span both networks. */
  config: RuntimeConfig;
  clients: HubClients;
}

interface ToolOptions {
  name: string;
  title: string;
  description: string;
  /** Dry-run tools are not marked idempotent. */
  dryRun?: boolean;
  /** Set on tools whose output contains raw smallest-unit amounts; appends the amounts note to the description. */
  amounts?: boolean;
  /** Set on tools whose output is a key/value map: keys are emitted sorted so output is stable. */
  sortOutput?: boolean;
}

/** A tool with its argument type erased, as stored in the registry. */
export interface ToolDefinition extends ToolOptions {
  schema: z.ZodType;
  handler: (args: any, context: ToolContext) => Promise<unknown>;
}

/**
 * Declares a tool. The handler's `args` are typed from the input schema, so a
 * handler cannot read a field its schema does not declare.
 */
export function defineTool<Schema extends z.ZodType>(
  tool: ToolOptions & {
    schema: Schema;
    handler: (args: z.output<Schema>, context: ToolContext) => Promise<unknown>;
  }
): ToolDefinition {
  return tool;
}

/** Registry lookup options for a call: the network's configured registry, optionally overridden per call. */
export function registryOptions(network: NetworkConfig, tokenRegistryAddress?: string): SymbolOptions {
  return { configuredRegistryAddress: network.tokenRegistryAddress, tokenRegistryAddress };
}
