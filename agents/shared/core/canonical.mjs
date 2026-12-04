// Deterministic JSON serialization and hashing used by evidence bundles and attestations.
// Rules (documented in docs/EVIDENCE_SCHEMA.md):
//  - object keys sorted by UTF-16 code unit order, recursively
//  - arrays keep their order
//  - no whitespace
//  - undefined, NaN, Infinity and functions are rejected (they have no stable JSON form)
import { createHash } from 'node:crypto';

export const HASH_ALGORITHM = 'sha256-canonical-json-v1';

export function canonicalize(value) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return JSON.stringify(value);
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('canonicalize: non-finite number');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => {
      if (item === undefined) throw new Error('canonicalize: undefined array item');
      return canonicalize(item);
    }).join(',')}]`;
  }
  if (type === 'object') {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      const item = value[key];
      if (item === undefined) {
        throw new Error(`canonicalize: undefined value at key "${key}"`);
      }
      parts.push(`${JSON.stringify(key)}:${canonicalize(item)}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new Error(`canonicalize: unsupported type ${type}`);
}

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Returns "sha256:<hex>" over the canonical form.
export function hashCanonical(value) {
  return `sha256:${sha256Hex(canonicalize(value))}`;
}

// Hash produced by the pre-ETHGlobal code path: JSON.stringify in insertion order.
export function hashLegacy(value) {
  return `sha256:${sha256Hex(JSON.stringify(value))}`;
}

export function hashToBytes32(hash) {
  const hex = String(hash || '').replace(/^sha256:/, '');
  if (!/^[0-9a-f]{64}$/.test(hex)) {
    throw new Error(`hashToBytes32: invalid sha256 hash "${hash}"`);
  }
  return `0x${hex}`;
}
