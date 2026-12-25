import { formatAmount } from "./amounts.js";
import { BASE_DECIMALS } from "./constants.js";
import { ObyteMcpError } from "./errors.js";
import { assetExplorerUrl } from "./explorerUrls.js";
import { isAbortError, withTimeout } from "./http.js";
import { isPlainObject } from "./jsonUtils.js";
import type { Network } from "./types.js";

/**
 * Reads top asset holders from the Nuxt data embedded in the Obyte explorer's
 * asset page (/asset/<symbol|asset>). The standalone _payload.json endpoint is
 * gone: it now answers 200 with the app shell. The explorer is a centralized
 * convenience service separate from the hub; treat its data accordingly.
 */

export interface AssetHolder {
  address: string;
  raw_balance: number;
  display_balance: string | null;
}

export interface AssetHoldersResult {
  input: string;
  network: Network;
  asset: string | null;
  name: string | null;
  decimals: number | null;
  supply_raw: number | null;
  supply_display: string | null;
  holders: AssetHolder[];
  holders_returned: number;
  more_holders_available: boolean;
  explorer_asset_url: string;
  source_note: string;
}

const SOURCE_NOTE =
  "Data from the Obyte explorer (a centralized convenience service, not the hub), sorted by balance descending and may lag the ledger slightly. raw amounts are smallest units; display values are already divided by 10^decimals.";

export interface FetchHoldersOptions {
  network: Network;
  value: string;
  limit: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export async function fetchAssetHolders(options: FetchHoldersOptions): Promise<AssetHoldersResult> {
  const value = normalizeAlias(options.value);
  const url = assetExplorerUrl(options.network, value);
  const fetchImpl = options.fetchImpl ?? fetch;

  let html: string;
  try {
    // Reading the body is part of the deadline, so a stalled response cannot hang the tool.
    html = await withTimeout(options.timeoutMs, async (signal) => {
      const response = await fetchImpl(url, { headers: { Accept: "text/html" }, signal });
      if (!response.ok) throw new ObyteMcpError("NETWORK_ERROR", `Explorer responded with HTTP ${response.status}`, { url });
      return response.text();
    });
  } catch (error) {
    if (error instanceof ObyteMcpError) throw error;
    if (isAbortError(error)) {
      throw new ObyteMcpError("TIMEOUT", `Explorer request timed out after ${options.timeoutMs}ms`, { url });
    }
    throw new ObyteMcpError("NETWORK_ERROR", "Explorer request failed", { url });
  }

  const payload = extractNuxtData(html);
  if (payload === undefined) {
    throw new ObyteMcpError("NETWORK_ERROR", "Explorer page did not contain readable asset data", { url });
  }
  const entry = extractAssetEntry(decodeNuxtPayload(payload), value);
  if (entry.notFound === true) {
    throw new ObyteMcpError("HUB_ERROR", `Asset "${options.value}" was not found on the ${options.network} explorer`, { url });
  }
  return summarizeHolders(entry, value, options);
}

/** Parses the page's <script id="__NUXT_DATA__"> JSON; undefined when it is missing or malformed. */
function extractNuxtData(html: string): unknown {
  const json = /<script\b[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (json === undefined) return undefined;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
}

/** Shapes one decoded explorer asset entry into the tool result. Pure: no I/O. */
function summarizeHolders(
  entry: Record<string, unknown>,
  value: string,
  options: Pick<FetchHoldersOptions, "network" | "value" | "limit">
): AssetHoldersResult {
  const holdersRaw = Array.isArray(entry.holders) ? entry.holders : [];
  const isBase = entry.assetUnit === "bytes" || value === "GBYTE";
  const decimals = isBase ? BASE_DECIMALS : typeof entry.decimals === "number" ? entry.decimals : null;
  const name = isBase ? "GBYTE" : typeof entry.name === "string" ? entry.name : null;
  const supplyRaw = typeof entry.supply === "number" ? entry.supply : null;

  const holders: AssetHolder[] = [];
  let assetId: string | null = null;
  for (const item of holdersRaw.slice(0, options.limit)) {
    if (!isPlainObject(item) || typeof item.address !== "string" || typeof item.balance !== "number") continue;
    if (assetId === null && typeof item.asset === "string") assetId = item.asset === "bytes" ? "base" : item.asset;
    holders.push({
      address: item.address,
      raw_balance: item.balance,
      display_balance: decimals === null ? null : formatAmount(item.balance, decimals)
    });
  }

  return {
    input: options.value,
    network: options.network,
    asset: assetId,
    name,
    decimals,
    supply_raw: supplyRaw,
    supply_display: supplyRaw !== null && decimals !== null ? formatAmount(supplyRaw, decimals) : null,
    holders,
    holders_returned: holders.length,
    more_holders_available: entry.endHolders === false || holdersRaw.length > holders.length,
    explorer_asset_url: assetExplorerUrl(options.network, value),
    source_note: SOURCE_NOTE
  };
}

function normalizeAlias(value: string): string {
  const trimmed = value.trim();
  return trimmed === "base" || trimmed === "bytes" ? "GBYTE" : trimmed;
}

const ASSET_KEY_PREFIX = "asset:";

/**
 * Picks the payload entry for the asset that was requested. The explorer may
 * normalize the key (symbol case, resolved asset id), so an exact miss falls
 * back to a case-insensitive match and then to a lone asset entry. Returning
 * an arbitrary entry would silently answer with a different asset's holders.
 */
function extractAssetEntry(decoded: unknown, value: string): Record<string, unknown> {
  const data = isPlainObject(decoded) ? decoded.data : undefined;
  if (!isPlainObject(data)) {
    throw new ObyteMcpError("INTERNAL_ERROR", "Unexpected explorer payload shape", { value });
  }

  const exact = data[`${ASSET_KEY_PREFIX}${value}`];
  if (isPlainObject(exact)) return exact;

  const assetEntries = Object.entries(data).filter(
    (entry): entry is [string, Record<string, unknown>] => entry[0].startsWith(ASSET_KEY_PREFIX) && isPlainObject(entry[1])
  );

  const wanted = value.toLowerCase();
  const insensitive = assetEntries.find(([key]) => key.slice(ASSET_KEY_PREFIX.length).toLowerCase() === wanted);
  if (insensitive) return insensitive[1];

  if (assetEntries.length === 1) return assetEntries[0]![1];

  throw new ObyteMcpError("INTERNAL_ERROR", "Explorer payload did not contain the requested asset", {
    value,
    payload_asset_keys: assetEntries.slice(0, 10).map(([key]) => key)
  });
}

/**
 * Resolves Nuxt's devalue payload: a flat array where object values and array
 * items are indices into the same array. Known reactive wrappers are unwrapped;
 * devalue's negative sentinels map to undefined.
 */
export function decodeNuxtPayload(payload: unknown): unknown {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new ObyteMcpError("INTERNAL_ERROR", "Explorer payload is not a Nuxt data array");
  }
  const wrappers = new Set(["ShallowReactive", "Reactive", "Ref", "ShallowRef"]);

  const resolve = (index: number, depth: number): unknown => {
    if (depth > 16 || index < 0 || index >= payload.length) return undefined;
    const value = payload[index];
    if (isPlainObject(value)) {
      const result: Record<string, unknown> = {};
      for (const [key, ref] of Object.entries(value)) {
        result[key] = typeof ref === "number" ? resolve(ref, depth + 1) : ref;
      }
      return result;
    }
    if (Array.isArray(value)) {
      if (value.length === 2 && typeof value[0] === "string" && wrappers.has(value[0]) && typeof value[1] === "number") {
        return resolve(value[1], depth + 1);
      }
      return value.map((ref) => (typeof ref === "number" ? resolve(ref, depth + 1) : ref));
    }
    return value;
  };

  return resolve(0, 0);
}
