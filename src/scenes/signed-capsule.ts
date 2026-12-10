/**
 * Signed capsule verification — `lsdp-signed-capsule/1`.
 *
 * Format spec: `docs/contracts/signed-capsule-1.md` (mirrored in the LSDP
 * native server and Vision). A detached `capsule.json` travels next to the
 * payload bytes (`scene.lsml`, sibling inside the LSMLZ archive). It
 * carries the SHA-256 of those exact bytes and an Ed25519 signature over
 * the canonical header
 * `{"alg":"Ed25519","format":"lsdp-signed-capsule/1","key_id":"…",
 * "payload_sha256":"…"}`. The signature is verified against a local trust
 * store (`lsdp-trust-roots/1`) that the bundle never supplies itself.
 *
 * Verification is fail-closed: any malformed field, hash mismatch, unknown
 * / revoked / out-of-window key, or bad signature refuses admission.
 * Verification uses WebCrypto (`globalThis.crypto.subtle`), so this module
 * runs in Node and in the browser with no new dependency. Nothing here
 * signs: signing belongs to the producer (ZabCanvas), offline. No
 * production key is ever generated or stored by this code; tests use
 * ephemeral WebCrypto keypairs generated in-process.
 */

import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/** Capsule format identifier (`capsule.json` field `format`). */
export const CAPSULE_FORMAT = "lsdp-signed-capsule/1";
/** Trust-store format identifier. */
export const TRUST_FORMAT = "lsdp-trust-roots/1";
/** Maximum accepted capsule size (a capsule is a few hundred bytes). */
export const MAX_CAPSULE_BYTES = 4_096;
/** Maximum accepted payload size (same bound as LSML admission). */
export const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

export type CapsuleErrorCode =
  | "MALFORMED_CAPSULE"
  | "HASH_MISMATCH"
  | "UNKNOWN_KEY"
  | "REVOKED_KEY"
  | "KEY_NOT_VALID"
  | "BAD_SIGNATURE";

/** Capsule refusal. Carries no key or signature material. */
export class SignedCapsuleError extends Error {
  readonly code: CapsuleErrorCode;
  constructor(code: CapsuleErrorCode, message: string) {
    super(message);
    this.name = "SignedCapsuleError";
    this.code = code;
  }
}

export type KeyStatus = "active" | "retiring" | "revoked";

export interface TrustKey {
  key_id: string;
  /** Raw Ed25519 public key (32 bytes), standard base64. */
  public_key_b64: string;
  role: string;
  status: KeyStatus;
  valid_from?: string | null;
  valid_until?: string | null;
}

export interface TrustStore {
  format: string;
  keys: TrustKey[];
  revoked_key_ids: string[];
}

const KEY_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const HEX64_PATTERN = /^[a-f0-9]{64}$/;
const B64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CAPSULE_FIELDS = new Set([
  "format",
  "alg",
  "key_id",
  "payload_sha256",
  "issued_at",
  "signature",
]);

function malformed(message: string): SignedCapsuleError {
  return new SignedCapsuleError("MALFORMED_CAPSULE", message);
}

/** Strict standard-base64 decode (rejects base64url, whitespace, bad padding). */
export function decodeBase64Strict(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length % 4 !== 0 || !B64_PATTERN.test(value))
    return null;
  try {
    const binary = atob(value);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function parseRfc3339(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Parse a `lsdp-trust-roots/1` document. Unknown top-level fields are
 * ignored (local operator config may annotate); malformed keys are
 * dropped, never trusted — a trust store that parses to zero usable keys
 * verifies nothing.
 */
export function parseTrustStore(value: unknown): TrustStore {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw malformed("trust store must be a JSON object");
  const root = value as Record<string, unknown>;
  if (root.format !== TRUST_FORMAT)
    throw malformed("trust store format must be lsdp-trust-roots/1");
  const keys: TrustKey[] = [];
  if (Array.isArray(root.keys)) {
    for (const entry of root.keys) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const candidate = entry as Record<string, unknown>;
      const keyId = candidate.key_id;
      const publicKey = candidate.public_key_b64;
      if (typeof keyId !== "string" || !KEY_ID_PATTERN.test(keyId)) continue;
      if (typeof publicKey !== "string") continue;
      const raw = decodeBase64Strict(publicKey);
      if (!raw || raw.length !== 32) continue;
      const status = candidate.status;
      if (
        status !== undefined &&
        status !== "active" &&
        status !== "retiring" &&
        status !== "revoked"
      )
        continue;
      const validFrom = candidate.valid_from;
      const validUntil = candidate.valid_until;
      if (
        (validFrom !== undefined &&
          validFrom !== null &&
          parseRfc3339(validFrom) === null) ||
        (validUntil !== undefined &&
          validUntil !== null &&
          parseRfc3339(validUntil) === null)
      )
        continue;
      keys.push({
        key_id: keyId,
        public_key_b64: publicKey,
        role: typeof candidate.role === "string" ? candidate.role : "",
        status: (status ?? "active") as KeyStatus,
        valid_from:
          typeof validFrom === "string" ? validFrom : undefined,
        valid_until:
          typeof validUntil === "string" ? validUntil : undefined,
      });
    }
  }
  const revoked_key_ids: string[] = [];
  if (Array.isArray(root.revoked_key_ids)) {
    for (const id of root.revoked_key_ids)
      if (typeof id === "string") revoked_key_ids.push(id);
  }
  return { format: TRUST_FORMAT, keys, revoked_key_ids };
}

/** Exact signing-input bytes for (`key_id`, `payload_sha256` hex). */
export function signingInput(keyId: string, payloadSha256Hex: string): string {
  return `{"alg":"Ed25519","format":"${CAPSULE_FORMAT}","key_id":"${keyId}","payload_sha256":"${payloadSha256Hex}"}`;
}

function lookupKey(trustStore: TrustStore, keyId: string): TrustKey {
  if (trustStore.revoked_key_ids.includes(keyId))
    throw new SignedCapsuleError("REVOKED_KEY", "capsule key revoked");
  const key = trustStore.keys.find((entry) => entry.key_id === keyId);
  if (!key)
    throw new SignedCapsuleError("UNKNOWN_KEY", "capsule key not in trust store");
  if (key.status === "revoked")
    throw new SignedCapsuleError("REVOKED_KEY", "capsule key revoked");
  if (key.status !== "active" && key.status !== "retiring")
    throw new SignedCapsuleError(
      "KEY_NOT_VALID",
      "capsule key outside validity window",
    );
  const now = Date.now();
  if (key.valid_from && parseRfc3339(key.valid_from)! > now)
    throw new SignedCapsuleError(
      "KEY_NOT_VALID",
      "capsule key outside validity window",
    );
  if (key.valid_until && parseRfc3339(key.valid_until)! < now)
    throw new SignedCapsuleError(
      "KEY_NOT_VALID",
      "capsule key outside validity window",
    );
  return key;
}

async function importPublicKey(raw: Uint8Array): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle)
    throw new SignedCapsuleError(
      "MALFORMED_CAPSULE",
      "WebCrypto is unavailable in this runtime",
    );
  const base64url = btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return subtle.importKey(
    "jwk",
    { kty: "OKP", crv: "Ed25519", x: base64url },
    { name: "Ed25519" },
    false,
    ["verify"],
  );
}

/**
 * Verify a detached capsule against the payload bytes and trust store.
 * Returns the verifying `key_id` on success, throws `SignedCapsuleError`
 * on any refusal.
 */
export async function verifySignedCapsule(
  payload: Uint8Array,
  capsuleJson: Uint8Array | string,
  trustStore: TrustStore,
): Promise<string> {
  const bytes =
    typeof capsuleJson === "string"
      ? new TextEncoder().encode(capsuleJson)
      : capsuleJson;
  if (payload.byteLength > MAX_PAYLOAD_BYTES || bytes.byteLength > MAX_CAPSULE_BYTES)
    throw malformed("capsule or payload exceeds size bound");
  let capsule: unknown;
  try {
    capsule = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw malformed("capsule is not valid JSON");
  }
  if (!capsule || typeof capsule !== "object" || Array.isArray(capsule))
    throw malformed("capsule must be a JSON object");
  const record = capsule as Record<string, unknown>;
  for (const field of Object.keys(record))
    if (!CAPSULE_FIELDS.has(field))
      throw malformed(`capsule has unknown field ${field}`);
  if (record.format !== CAPSULE_FORMAT || record.alg !== "Ed25519")
    throw malformed("capsule format or alg mismatch");
  const keyId = record.key_id;
  if (typeof keyId !== "string" || !KEY_ID_PATTERN.test(keyId))
    throw malformed("capsule key_id is malformed");
  const payloadSha256 = record.payload_sha256;
  if (typeof payloadSha256 !== "string" || !HEX64_PATTERN.test(payloadSha256))
    throw malformed("capsule payload_sha256 is malformed");
  if (record.issued_at !== undefined && parseRfc3339(record.issued_at) === null)
    throw malformed("capsule issued_at is malformed");
  const signature = decodeBase64Strict(record.signature);
  if (!signature || signature.length !== 64)
    throw malformed("capsule signature is malformed");

  const computed = bytesToHex(sha256(payload));
  if (computed !== payloadSha256)
    throw new SignedCapsuleError(
      "HASH_MISMATCH",
      "capsule payload hash does not match payload bytes",
    );

  const key = lookupKey(trustStore, keyId);
  const raw = decodeBase64Strict(key.public_key_b64);
  if (!raw || raw.length !== 32)
    throw new SignedCapsuleError("UNKNOWN_KEY", "capsule key not in trust store");
  const publicKey = await importPublicKey(raw);
  const ok = await globalThis.crypto.subtle.verify(
    { name: "Ed25519" },
    publicKey,
    signature as unknown as BufferSource,
    new TextEncoder().encode(signingInput(keyId, payloadSha256)) as unknown as BufferSource,
  );
  if (!ok)
    throw new SignedCapsuleError("BAD_SIGNATURE", "capsule signature invalid");
  return keyId;
}
