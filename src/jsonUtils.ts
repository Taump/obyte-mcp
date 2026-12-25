/** UTF-8 size of a value's compact JSON form; 0 for values JSON omits (undefined, functions). */
export function jsonByteLength(value: unknown): number {
  const text = JSON.stringify(value);
  return text === undefined ? 0 : Buffer.byteLength(text, "utf8");
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

/** Recursively rebuilds plain objects with their keys in sorted order, for stable map-like output. */
export function sortMapLike(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortMapLike);
  if (!isPlainObject(value)) return value;

  const sorted: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
    sorted[key] = sortMapLike(child);
  }
  return sorted;
}
