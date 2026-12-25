import { jsonByteLength } from "./jsonUtils.js";

/**
 * A value that fits a byte budget, carried together with its serialized size so
 * callers never have to re-serialize it. Sizing every candidate from scratch is
 * what made truncation quadratic: a 300KB state-var map cost seconds of CPU.
 */
export interface FittedValue {
  value: unknown;
  bytes: number;
}

/** Smallest budget worth handing to a child before giving up on it. */
const MIN_CHILD_BUDGET = 128;
/** Room kept for the `__truncated__` / `__truncated_keys__` marker. */
const MARKER_RESERVE_BYTES = 128;
/** Omitted keys are summarized, never listed in full: the list itself can be huge. */
const MAX_LISTED_OMITTED_KEYS = 10;

/**
 * Shrinks a JSON value to roughly `budgetBytes` of compact JSON: long strings
 * are cut with a "...[truncated]" suffix, arrays and objects keep as many
 * leading entries as fit and end with a marker describing what was omitted.
 * Pure and deterministic; the input is never mutated.
 */
export function fitValue(value: unknown, budgetBytes: number): FittedValue {
  const bytes = jsonByteLength(value);
  if (bytes <= budgetBytes) return { value, bytes };
  if (typeof value === "string") {
    // truncateString budgets raw UTF-8 bytes; serialization adds quotes and may
    // escape characters, so shrink until the serialized form really fits.
    let allowance = Math.max(0, budgetBytes - 2);
    let shortened = truncateString(value, allowance);
    let shortenedBytes = jsonByteLength(shortened);
    while (shortenedBytes > budgetBytes && allowance > 16) {
      allowance = Math.floor(allowance / 2);
      shortened = truncateString(value, allowance);
      shortenedBytes = jsonByteLength(shortened);
    }
    return { value: shortened, bytes: shortenedBytes };
  }
  if (Array.isArray(value)) return fitArray(value, budgetBytes);
  if (value !== null && typeof value === "object") return fitObject(value as Record<string, unknown>, budgetBytes);
  // Numbers, booleans and null are already minimal.
  return { value, bytes };
}

function fitArray(value: unknown[], budgetBytes: number): FittedValue {
  const result: unknown[] = [];
  let used = 2; // []

  for (let index = 0; index < value.length; index += 1) {
    const separator = result.length > 0 ? 1 : 0;
    const available = budgetBytes - used - separator - MARKER_RESERVE_BYTES;
    const share = Math.floor((budgetBytes - used) / (value.length - index));
    const childBudget = Math.min(available, Math.max(MIN_CHILD_BUDGET, share));
    if (childBudget < MIN_CHILD_BUDGET) return withOmittedItems(result, used, value.length - index);

    const child = fitValue(value[index], childBudget);
    if (used + separator + child.bytes > budgetBytes - MARKER_RESERVE_BYTES) {
      return withOmittedItems(result, used, value.length - index);
    }
    result.push(child.value);
    used += separator + child.bytes;
  }
  return { value: result, bytes: used };
}

function withOmittedItems(result: unknown[], used: number, omitted: number): FittedValue {
  const marker = { __truncated__: true, omitted_items: omitted };
  const separator = result.length > 0 ? 1 : 0;
  result.push(marker);
  return { value: result, bytes: used + separator + jsonByteLength(marker) };
}

function fitObject(value: Record<string, unknown>, budgetBytes: number): FittedValue {
  const entries = Object.entries(value).filter(([, child]) => JSON.stringify(child) !== undefined);
  const result: Record<string, unknown> = {};
  let used = 2; // {}
  let kept = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const [key, child] = entries[index]!;
    // "key": plus a separating comma for every entry after the first.
    const keyCost = jsonByteLength(key) + 1 + (kept > 0 ? 1 : 0);
    const available = budgetBytes - used - keyCost - MARKER_RESERVE_BYTES;
    const share = Math.floor((budgetBytes - used) / (entries.length - index));
    const childBudget = Math.min(available, Math.max(MIN_CHILD_BUDGET, share));
    if (childBudget < MIN_CHILD_BUDGET) return withOmittedKeys(result, used, entries.slice(index), kept);

    const fitted = fitValue(child, childBudget);
    if (used + keyCost + fitted.bytes > budgetBytes - MARKER_RESERVE_BYTES) {
      return withOmittedKeys(result, used, entries.slice(index), kept);
    }
    result[key] = fitted.value;
    used += keyCost + fitted.bytes;
    kept += 1;
  }
  return { value: result, bytes: used };
}

function withOmittedKeys(result: Record<string, unknown>, used: number, omitted: Array<[string, unknown]>, kept: number): FittedValue {
  const marker = {
    omitted_keys: omitted.length,
    first_omitted_keys: omitted.slice(0, MAX_LISTED_OMITTED_KEYS).map(([key]) => key)
  };
  result.__truncated_keys__ = marker;
  const keyCost = jsonByteLength("__truncated_keys__") + 1 + (kept > 0 ? 1 : 0);
  return { value: result, bytes: used + keyCost + jsonByteLength(marker) };
}

function truncateString(value: string, budgetBytes: number): string {
  const suffix = "...[truncated]";
  if (Buffer.byteLength(value, "utf8") <= budgetBytes) return value;
  const target = Math.max(0, budgetBytes - Buffer.byteLength(suffix, "utf8"));
  let current = "";
  for (const char of value) {
    if (Buffer.byteLength(current + char, "utf8") > target) break;
    current += char;
  }
  return current + suffix;
}
