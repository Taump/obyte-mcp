import { randomUUID } from "node:crypto";
import { toObyteMcpError } from "./errors.js";
import { fitValue } from "./truncation.js";
import type { ErrorCode, Network, RuntimeConfig } from "./types.js";

/** Minimal per-call view used when building the response envelope. */
export interface EnvelopeConfig {
  network: Network;
  hubAddress: string;
  maxOutputBytes: number;
}

/** Narrows the full runtime config to the fields the response envelope needs for one network. */
export function envelopeConfig(config: RuntimeConfig, network: Network): EnvelopeConfig {
  return { network, hubAddress: config.networks[network].hubAddress, maxOutputBytes: config.maxOutputBytes };
}

export interface ToolMeta {
  network: Network;
  hub: string;
  tool: string;
  request_id: string;
  duration_ms: number;
  retry_count: number;
  truncated: boolean;
  output_bytes_before_truncation?: number;
  output_bytes_after_truncation?: number;
  truncation_reason?: string;
}

export interface SuccessEnvelope {
  ok: true;
  meta: ToolMeta;
  data: unknown;
}

export interface ErrorEnvelope {
  ok: false;
  meta: ToolMeta;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
}

export type ToolEnvelope = SuccessEnvelope | ErrorEnvelope;

export interface ToolExecutionContext {
  config: EnvelopeConfig;
  requestId: string;
  toolName: string;
  startedAt: number;
  retryCount: number;
}

export function createToolContext(config: EnvelopeConfig, toolName: string): ToolExecutionContext {
  return {
    config,
    requestId: randomUUID(),
    toolName,
    startedAt: Date.now(),
    retryCount: 0
  };
}

function metaFor(context: ToolExecutionContext): ToolMeta {
  return {
    network: context.config.network,
    hub: context.config.hubAddress,
    tool: context.toolName,
    request_id: context.requestId,
    duration_ms: Date.now() - context.startedAt,
    retry_count: context.retryCount,
    truncated: false
  };
}

export function successEnvelope(context: ToolExecutionContext, data: unknown): ToolEnvelope {
  return { ok: true, meta: metaFor(context), data };
}

export function errorEnvelope(context: ToolExecutionContext, error: unknown): ToolEnvelope {
  const normalized = toObyteMcpError(error);
  return {
    ok: false,
    meta: metaFor(context),
    error: {
      code: normalized.code,
      message: normalized.message,
      details: normalized.details
    }
  };
}

/** Attempts to fit `data` into the limit, halving the budget each round. */
const MAX_TRUNCATION_ATTEMPTS = 8;
/** Slack for the `output_bytes_after_truncation` field added after measuring. */
const META_SLACK_BYTES = 128;

/** Serializes an envelope as indented JSON, truncating `data` so the text stays within `maxOutputBytes`. */
export function envelopeToText(envelope: ToolEnvelope, maxOutputBytes: number): string {
  const serialized = JSON.stringify(envelope, null, 2);
  const initialBytes = Buffer.byteLength(serialized, "utf8");
  if (initialBytes <= maxOutputBytes) return serialized;

  if (!envelope.ok) {
    return JSON.stringify(outputTooLargeEnvelope(envelope, initialBytes, maxOutputBytes), null, 2);
  }

  const truncated: SuccessEnvelope = {
    ok: true,
    meta: {
      ...envelope.meta,
      truncated: true,
      output_bytes_before_truncation: initialBytes,
      output_bytes_after_truncation: initialBytes,
      truncation_reason: "response exceeded OBYTE_MAX_OUTPUT_BYTES"
    },
    data: null
  };

  // Budgets are measured on compact JSON while the envelope is emitted with
  // 2-space indentation, so each round retries from the original data with a
  // halved budget instead of re-truncating an already truncated value.
  let budget = Math.max(1024, Math.floor(maxOutputBytes * 0.7));
  let bytes = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < MAX_TRUNCATION_ATTEMPTS; attempt += 1) {
    truncated.data = fitValue(envelope.data, budget).value;
    bytes = Buffer.byteLength(JSON.stringify(truncated, null, 2), "utf8");
    if (bytes <= maxOutputBytes - META_SLACK_BYTES) break;
    budget = Math.floor(budget / 2);
    if (budget < 256) break;
  }

  if (bytes > maxOutputBytes - META_SLACK_BYTES) {
    return JSON.stringify(outputTooLargeEnvelope(envelope, initialBytes, maxOutputBytes), null, 2);
  }

  truncated.meta.output_bytes_after_truncation = bytes;
  return JSON.stringify(truncated, null, 2);
}

function outputTooLargeEnvelope(original: ToolEnvelope, initialBytes: number, maxOutputBytes: number): ToolEnvelope {
  return {
    ok: false,
    meta: {
      ...original.meta,
      truncated: false,
      output_bytes_before_truncation: initialBytes,
      truncation_reason: "response exceeded OBYTE_MAX_OUTPUT_BYTES and could not be safely truncated"
    },
    error: {
      code: "OUTPUT_TOO_LARGE",
      message: "Tool response exceeded configured output limit",
      details: { initialBytes, maxOutputBytes }
    }
  };
}

/**
 * Runs a tool handler and renders its result, or the error it threw, as
 * envelope text. `retryCounter` reads the hub client's running retry total so
 * the retries made during this call can be reported in `meta.retry_count`.
 */
export async function executeEnvelope<T>(
  config: EnvelopeConfig,
  toolName: string,
  retryCounter: () => number,
  handler: (context: ToolExecutionContext) => Promise<T>
): Promise<string> {
  const beforeRetries = retryCounter();
  const context = createToolContext(config, toolName);
  try {
    const data = await handler(context);
    context.retryCount = retryCounter() - beforeRetries;
    return envelopeToText(successEnvelope(context, data), config.maxOutputBytes);
  } catch (error) {
    context.retryCount = retryCounter() - beforeRetries;
    return envelopeToText(errorEnvelope(context, error), config.maxOutputBytes);
  }
}
