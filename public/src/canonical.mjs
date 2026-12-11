/**
 * Deterministic canonical JSON serialization and SHA-256 hashing.
 * Works identically in Node.js (v20+) and modern browsers via Web Crypto API.
 */

export function canonicalizeValue(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('Non-finite numbers cannot be canonicalized');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const sorted = {};
  const keys = Object.keys(value).sort();
  for (const key of keys) {
    if (value[key] === undefined) continue;
    sorted[key] = canonicalizeValue(value[key]);
  }
  return sorted;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalizeValue(value));
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Canonical(value) {
  return `sha256:${await sha256Hex(canonicalJson(value))}`;
}
