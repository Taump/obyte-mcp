import { z } from "zod/v4";
import { PACKAGE_VERSION } from "../../src/constants.js";
import { createHubClients } from "../../src/obyteClient.js";
import { registerObytePrompts } from "../../src/prompts.js";
import { registerObyteResources } from "../../src/resources.js";
import { registerObyteTools } from "../../src/tools/index.js";
import type { RuntimeConfig } from "../../src/types.js";

/**
 * Captures everything the server registers with the MCP SDK so tests can pin
 * the public contract (names, schemas, descriptions, annotations) and drive
 * handlers without a transport or network.
 */

export interface RegisteredTool {
  name: string;
  meta: { title: string; description: string; inputSchema: z.ZodType; annotations: Record<string, unknown> };
  handler: (args: unknown) => Promise<{ content: Array<{ type: string; text: string }> }>;
}

export function registerTools(config: RuntimeConfig, fetchImpl: typeof fetch) {
  const tools: RegisteredTool[] = [];
  const server = {
    registerTool: (name: string, meta: RegisteredTool["meta"], handler: RegisteredTool["handler"]) => {
      tools.push({ name, meta, handler });
    }
  } as any;
  const clients = createHubClients(config, fetchImpl);
  registerObyteTools(server, clients, config);

  /** Calls a tool the way the SDK does: validate with the input schema, then run the handler. */
  async function call(name: string, args: unknown, options: { validate?: boolean } = {}): Promise<any> {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    const input = options.validate === false ? args : tool.meta.inputSchema.parse(args);
    const result = await tool.handler(input);
    return scrub(JSON.parse(result.content[0]!.text));
  }

  /** Same as `call`, but returns the exact text the client receives (key order included). */
  async function callText(name: string, args: unknown): Promise<string> {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    const result = await tool.handler(tool.meta.inputSchema.parse(args));
    return result.content[0]!.text
      .replace(/"request_id": "[^"]+"/, '"request_id": "<request_id>"')
      .replace(/"duration_ms": \d+/, '"duration_ms": 0')
      // Keeps snapshots valid across releases.
      .replaceAll(`"current": "${PACKAGE_VERSION}"`, '"current": "<version>"');
  }

  return { tools, clients, call, callText };
}

/** Replaces the per-call volatile meta fields so envelopes can be compared. */
export function scrub<T>(envelope: T): T {
  const meta = (envelope as any)?.meta;
  if (meta) {
    meta.request_id = "<request_id>";
    meta.duration_ms = 0;
  }
  return envelope;
}

export function describeTools(tools: RegisteredTool[]) {
  return tools.map((tool) => ({
    name: tool.name,
    title: tool.meta.title,
    description: tool.meta.description,
    annotations: tool.meta.annotations,
    inputSchema: z.toJSONSchema(tool.meta.inputSchema, { io: "input" })
  }));
}

export interface RegisteredPrompt {
  name: string;
  meta: { title: string; description: string; argsSchema: z.ZodType };
  render: (args: any) => unknown;
}

export function registerPrompts(): RegisteredPrompt[] {
  const prompts: RegisteredPrompt[] = [];
  const server = {
    registerPrompt: (name: string, meta: RegisteredPrompt["meta"], render: RegisteredPrompt["render"]) => {
      prompts.push({ name, meta, render });
    }
  } as any;
  registerObytePrompts(server);
  return prompts;
}

export interface RegisteredResource {
  name: string;
  uri: string;
  meta: Record<string, unknown>;
  read: (uri: URL) => Promise<unknown>;
}

export function registerResources(config: RuntimeConfig): RegisteredResource[] {
  const resources: RegisteredResource[] = [];
  const server = {
    registerResource: (name: string, uri: string, meta: Record<string, unknown>, read: RegisteredResource["read"]) => {
      resources.push({ name, uri, meta, read });
    }
  } as any;
  registerObyteResources(server, config);
  return resources;
}
